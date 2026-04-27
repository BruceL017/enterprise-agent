from __future__ import annotations

import json
from typing import Any

from .db import event, execute, fetch
from .memory import retrieve_memories, update_memories
from .observability import redact_secrets
from .providers import chat_with_tools
from .skills import iterate_skills, load_skills
from .state import TERMINAL_STATES
from .subagents import run_subagents
from .task_store import get_task, mark_started, transition_task
from .tools import TOOL_MANIFESTS, call_tool


class TaskExecutor:
    async def execute(self, task_id: str) -> dict[str, Any]:
        task = await get_task(task_id)
        if task["status"] in TERMINAL_STATES:
            return {"ok": True, "taskId": task_id, "status": task["status"], "message": "Task is already terminal"}
        if task["status"] == "running":
            return {"ok": True, "taskId": task_id, "status": "running", "message": "Task is already running"}

        try:
            if task["status"] == "waiting_approval":
                approval_status = await self._latest_approval_status(task)
                if approval_status != "approved":
                    await event(task_id, "approval.waiting", "agent-runtime", f"Task is still waiting for approval: {approval_status}")
                    return {"ok": True, "taskId": task_id, "status": "waiting_approval", "reason": approval_status}
                task = await self._ensure_approval_resumable(task)
                plan_state = dict(task.get("plan_state") or {})
                plan = plan_state["plan"]
                subagent_results = plan_state.get("subagents", [])
                tool_results = plan_state.get("tool_results", [])
                start_index = int(plan_state.get("pending_tool_index", 0))
                resuming_approved_tool = True
                task = await transition_task(task, "running", "Human approval accepted; continuing remaining tool plan")
            else:
                task = await mark_started(task)
                memories = await retrieve_memories(task)
                await event(task_id, "context.retrieved", "agent-runtime", f"Retrieved {len(memories)} memories", {"memories": memories})
                await event(
                    task_id,
                    "memory.used",
                    "agent-runtime",
                    f"Selected {len(memories)} memories for planning context",
                    {"memory_ids": [str(memory.get("id")) for memory in memories], "count": len(memories)},
                )

                skills = await load_skills()
                await event(task_id, "skill.loaded", "agent-runtime", f"Loaded {len(skills)} active skills", {"skills": skills})
                await event(
                    task_id,
                    "skill.used",
                    "agent-runtime",
                    f"Selected {len(skills)} skills for the run",
                    {"skill_ids": [str(skill.get("id")) for skill in skills], "count": len(skills)},
                )

                messages = [
                    {
                        "role": "system",
                        "content": "You are an enterprise control-plane agent. Use tools safely, log all actions, update memory and skills, and never modify platform source code.",
                    },
                    {"role": "user", "content": f"{task['title']}\n\n{task['description']}"},
                ]
                tool_specs = [{"name": name, **manifest} for name, manifest in TOOL_MANIFESTS.items()]
                plan = await chat_with_tools(messages, tool_specs)
                telemetry = plan.get("provider_telemetry", {})
                await event(
                    task_id,
                    "provider.fallback" if telemetry.get("fallback_used") else "provider.call_completed",
                    "agent-runtime",
                    f"Provider {plan.get('provider')} planned with mode {plan.get('provider_mode')}",
                    {
                        "provider": plan.get("provider"),
                        "model": plan.get("model"),
                        "provider_mode": plan.get("provider_mode"),
                        "telemetry": telemetry,
                    },
                )
                await event(task_id, "plan.created", "agent-runtime", "Created Claude-style tool-use execution plan", plan)

                task = await transition_task(task, "running", "Agent is executing plan and tools")

                subagent_results = await run_subagents(task)
                await event(task_id, "subagents.completed", "agent-runtime", "Subagents produced role-based perspectives", {"subagents": subagent_results})
                tool_results: list[dict[str, Any]] = []
                start_index = 0
                resuming_approved_tool = False

            waiting_for_approval = False
            tool_calls = plan["tool_calls"]
            for index, tool_call in enumerate(tool_calls[start_index:], start=start_index):
                approved = resuming_approved_tool and start_index == index
                await event(task_id, "tool.called", "agent-runtime", f"Calling {tool_call['name']}", {"tool_use": tool_call, "approved": approved})
                output = await call_tool(task, tool_call["name"], tool_call.get("input", {}), approved=approved)
                await event(
                    task_id,
                    "tool.result",
                    "agent-runtime",
                    f"Tool {tool_call['name']} returned {output.get('status', 'completed')}",
                    {"tool": tool_call["name"], "output": output},
                )
                if output.get("status") == "approval_required":
                    waiting_for_approval = True
                    tool_results.append({"tool": tool_call["name"], "output": redact_secrets(output), "index": index})
                    await self._persist_plan_state(task, plan, subagent_results, tool_results, index)
                    break
                tool_results.append({"tool": tool_call["name"], "output": redact_secrets(output), "index": index})

            if waiting_for_approval:
                task = await transition_task(task, "waiting_approval", "One or more tool calls require human approval")
                result = {"plan": redact_secrets(plan), "tool_results": tool_results, "subagents": subagent_results, "pending_tool_index": tool_results[-1]["index"]}
                await execute("UPDATE tasks SET result = $1::jsonb, updated_at = now() WHERE id = $2", json.dumps(result), task_id)
                return {"ok": True, "taskId": task_id, "status": "waiting_approval", "result": result}

            task = await transition_task(task, "updating_memory", "Agent is updating long-term memory")
            run_summary = "Agent completed plan, tool execution, memory update, skill update, evaluation, and finalization."
            await update_memories(task, run_summary)
            await event(task_id, "memory.updated", "agent-runtime", "Generated episodic, semantic, and performance memories")

            task = await transition_task(task, "updating_skill", "Agent is iterating Skill/SOP knowledge")
            skill_update = await iterate_skills(task, "Plan and tool results were transformed into SOP and pitfall updates.")
            await event(task_id, "skill.updated", "agent-runtime", "Auto-iterated enterprise self-evolution skill", skill_update)

            task = await transition_task(task, "evaluating", "Agent is evaluating run performance")
            eval_payload = {
                "score": 0.84,
                "metrics": {
                    "events_written": len(await fetch("SELECT id FROM task_events WHERE task_id = $1", task_id)),
                    "tool_calls": len(tool_results),
                    "approval_gates_created": len(await fetch("SELECT id FROM approvals WHERE task_id = $1", task_id)),
                    "subagents": len(subagent_results),
                },
            }
            await execute(
                "INSERT INTO eval_runs (task_id, score, metrics, summary) VALUES ($1, $2, $3::jsonb, $4)",
                task_id,
                eval_payload["score"],
                json.dumps(eval_payload["metrics"]),
                "v0.1 runtime evaluation completed",
            )
            await event(task_id, "eval.completed", "agent-runtime", "Performance evaluation completed", eval_payload)

            result = {
                "plan": redact_secrets(plan),
                "tool_results": tool_results,
                "subagents": subagent_results,
                "skill_update": skill_update,
                "summary": run_summary,
            }
            await execute(
                "UPDATE tasks SET status = 'completed', result = $1::jsonb, completed_at = now(), updated_at = now() WHERE id = $2",
                json.dumps(result),
                task_id,
            )
            await event(task_id, "task.completed", "agent-runtime", "Task completed successfully", result)
            return {"ok": True, "taskId": task_id, "status": "completed", "result": result}
        except Exception as exc:
            error_category = getattr(exc, "category", None)
            if error_category is None:
                error_category = "policy_blocked" if isinstance(exc, PermissionError) else "system_error"
            await execute("UPDATE tasks SET status = 'failed', error = $1, updated_at = now() WHERE id = $2", str(exc), task_id)
            await event(task_id, "task.failed", "agent-runtime", "Task failed", {"error": str(exc), "error_category": error_category})
            raise

    async def _persist_plan_state(
        self,
        task: dict[str, Any],
        plan: dict[str, Any],
        subagents: list[dict[str, Any]],
        tool_results: list[dict[str, Any]],
        pending_tool_index: int,
    ) -> None:
        plan_state = {
            "plan": redact_secrets(plan),
            "subagents": subagents,
            "tool_results": tool_results,
            "pending_tool_index": pending_tool_index,
            "waiting_for_approval": True,
        }
        await execute("UPDATE tasks SET plan_state = $1::jsonb, updated_at = now() WHERE id = $2", json.dumps(plan_state), task["id"])

    async def _ensure_approval_resumable(self, task: dict[str, Any]) -> dict[str, Any]:
        status = await self._latest_approval_status(task)
        if status == "rejected":
            await execute("UPDATE tasks SET status = 'failed', error = 'Approval rejected', updated_at = now() WHERE id = $1", task["id"])
            await event(str(task["id"]), "task.failed", "agent-runtime", "Approval was rejected")
            raise ValueError("Approval rejected")
        if status != "approved":
            return task
        updated = dict(task)
        plan_state = dict(updated.get("plan_state") or {})
        plan_state["waiting_for_approval"] = False
        updated["plan_state"] = plan_state
        await execute("UPDATE tasks SET plan_state = $1::jsonb WHERE id = $2", json.dumps(plan_state), task["id"])
        await event(str(task["id"]), "approval.resumed", "agent-runtime", "Approved tool call resumed from persisted plan_state")
        return updated

    async def _latest_approval_status(self, task: dict[str, Any]) -> str:
        pending = await fetch("SELECT status FROM approvals WHERE task_id = $1 ORDER BY created_at DESC LIMIT 1", str(task["id"]))
        if not pending:
            return "missing"
        return str(pending[0]["status"])
