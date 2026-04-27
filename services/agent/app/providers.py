import asyncio
import json
import os
import time
from dataclasses import dataclass
from typing import Any
from urllib.parse import urlparse

import httpx

from .observability import redact_secrets


@dataclass
class ProviderStatus:
    provider: str
    configured: bool
    default_model: str
    priority: int = 100
    timeout_seconds: int = 60
    retry_attempts: int = 2
    fallback_to: str | None = None
    base_url: str | None = None
    api_key_env: str | None = None
    rate_limit_per_minute: int = 60
    adapter: str = "openai-compatible-chat-completions"


class ProviderAdapterError(Exception):
    def __init__(self, message: str, category: str = "provider_error"):
        super().__init__(message)
        self.category = category


PROVIDERS = {
    "anthropic": ("ANTHROPIC_API_KEY", "claude-3-7-sonnet-latest", 10, "openai", "ANTHROPIC_BASE_URL"),
    "openai": ("OPENAI_API_KEY", "gpt-4.1-mini", 20, "gemini", "OPENAI_BASE_URL"),
    "gemini": ("GEMINI_API_KEY", "gemini-2.0-flash", 30, "deepseek", "GEMINI_BASE_URL"),
    "deepseek": ("DEEPSEEK_API_KEY", "deepseek-chat", 40, "zhipu", "DEEPSEEK_BASE_URL"),
    "zhipu": ("ZHIPU_API_KEY", "glm-4-flash", 50, "kimi", "ZHIPU_BASE_URL"),
    "kimi": ("KIMI_API_KEY", "moonshot-v1-8k", 60, None, "KIMI_BASE_URL"),
}

DEFAULT_CHAT_COMPLETIONS_URL = "https://api.openai.com/v1/chat/completions"
_REQUEST_TIMESTAMPS: list[float] = []


def _env_int(name: str, default: int) -> int:
    try:
        return int(os.getenv(name, str(default)))
    except ValueError:
        return default


def _env_text(name: str, default: str) -> str:
    return os.getenv(name) or default


def _configured_status_from_unified_env() -> ProviderStatus | None:
    if not os.getenv("LLM_API_KEY"):
        return None
    provider = os.getenv("LLM_PROVIDER", "openai-compatible").lower()
    return ProviderStatus(
        provider=provider,
        configured=True,
        default_model=_env_text("LLM_MODEL", "gpt-4.1-mini"),
        priority=1,
        timeout_seconds=_env_int("LLM_TIMEOUT_SECONDS", 45),
        retry_attempts=_env_int("LLM_RETRY_ATTEMPTS", 2),
        fallback_to="deterministic-local",
        base_url=_env_text("LLM_BASE_URL", DEFAULT_CHAT_COMPLETIONS_URL),
        api_key_env="LLM_API_KEY",
        rate_limit_per_minute=_env_int("LLM_RATE_LIMIT_PER_MINUTE", 30),
    )


def _status_from_provider(name: str, config: tuple[str, str, int, str | None, str]) -> ProviderStatus:
    env_key, default_model, priority, fallback_to, base_url_env = config
    model_env = f"{name.upper()}_MODEL"
    return ProviderStatus(
        provider=name,
        configured=bool(os.getenv(env_key)),
        default_model=_env_text(model_env, default_model),
        priority=priority,
        timeout_seconds=_env_int(f"{name.upper()}_TIMEOUT_SECONDS", _env_int("LLM_TIMEOUT_SECONDS", 45)),
        retry_attempts=_env_int(f"{name.upper()}_RETRY_ATTEMPTS", _env_int("LLM_RETRY_ATTEMPTS", 2)),
        fallback_to=fallback_to,
        base_url=_env_text(base_url_env, DEFAULT_CHAT_COMPLETIONS_URL),
        api_key_env=env_key,
        rate_limit_per_minute=_env_int(f"{name.upper()}_RATE_LIMIT_PER_MINUTE", _env_int("LLM_RATE_LIMIT_PER_MINUTE", 30)),
    )


def provider_statuses() -> list[ProviderStatus]:
    statuses = [_status_from_provider(name, config) for name, config in PROVIDERS.items()]
    unified = _configured_status_from_unified_env()
    if unified is not None:
        statuses = [status for status in statuses if status.provider != unified.provider]
        statuses.insert(0, unified)
    return statuses


def select_provider() -> ProviderStatus:
    for status in sorted(provider_statuses(), key=lambda item: item.priority):
        if status.configured:
            return status
    return ProviderStatus(provider="deterministic-local", configured=True, default_model="rule-based-v0", priority=999, fallback_to=None, adapter="deterministic")


def _safe_tool_name(name: str) -> str:
    return name.replace(".", "__")


def _restore_tool_name(name: str, tool_name_map: dict[str, str]) -> str:
    return tool_name_map.get(name, name.replace("__", "."))


def _host(url: str | None) -> str | None:
    if not url:
        return None
    return urlparse(url).netloc


def _estimate_tokens(text: str) -> int:
    return max(1, len(text) // 4)


def _usage(payload: dict[str, Any], prompt_text: str, completion_text: str) -> dict[str, Any]:
    usage = payload.get("usage") if isinstance(payload.get("usage"), dict) else {}
    prompt_tokens = int(usage.get("prompt_tokens") or _estimate_tokens(prompt_text))
    completion_tokens = int(usage.get("completion_tokens") or _estimate_tokens(completion_text))
    total_tokens = int(usage.get("total_tokens") or prompt_tokens + completion_tokens)
    cost_per_1m = float(os.getenv("LLM_COST_PER_1M_TOKENS", "0") or 0)
    return {
        "prompt_tokens": prompt_tokens,
        "completion_tokens": completion_tokens,
        "total_tokens": total_tokens,
        "estimated_cost_usd": round((total_tokens / 1_000_000) * cost_per_1m, 6),
    }


def _check_rate_limit(status: ProviderStatus) -> None:
    if status.rate_limit_per_minute <= 0:
        return
    now = time.monotonic()
    window_start = now - 60
    _REQUEST_TIMESTAMPS[:] = [timestamp for timestamp in _REQUEST_TIMESTAMPS if timestamp >= window_start]
    if len(_REQUEST_TIMESTAMPS) >= status.rate_limit_per_minute:
        raise ProviderAdapterError("provider rate limit exceeded", "provider_rate_limited")
    _REQUEST_TIMESTAMPS.append(now)


def _openai_tools(tools: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], dict[str, str]]:
    tool_name_map: dict[str, str] = {}
    openai_tools: list[dict[str, Any]] = []
    for tool in tools[:64]:
        name = str(tool.get("name"))
        safe_name = _safe_tool_name(name)
        tool_name_map[safe_name] = name
        openai_tools.append(
            {
                "type": "function",
                "function": {
                    "name": safe_name,
                    "description": str(tool.get("description", ""))[:1024],
                    "parameters": tool.get("input_schema") or {"type": "object", "properties": {}},
                },
            }
        )
    return openai_tools, tool_name_map


def _parse_tool_calls(message: dict[str, Any], content: str, tool_name_map: dict[str, str]) -> list[dict[str, Any]]:
    parsed: list[dict[str, Any]] = []
    for index, tool_call in enumerate(message.get("tool_calls") or []):
        function = tool_call.get("function") or {}
        name = _restore_tool_name(str(function.get("name", "")), tool_name_map)
        raw_args = function.get("arguments") or "{}"
        try:
            arguments = json.loads(raw_args) if isinstance(raw_args, str) else raw_args
        except json.JSONDecodeError:
            arguments = {"raw_arguments": raw_args}
        parsed.append(
            {
                "id": str(tool_call.get("id") or f"toolu_real_{index}"),
                "type": "tool_use",
                "name": name,
                "input": arguments if isinstance(arguments, dict) else {"value": arguments},
            }
        )
    if parsed:
        return parsed

    stripped = content.strip()
    if stripped.startswith("{"):
        try:
            payload = json.loads(stripped)
            candidate = payload.get("tool_calls")
            if isinstance(candidate, list):
                return [call for call in candidate if isinstance(call, dict) and call.get("name")]
        except json.JSONDecodeError:
            return []
    return []


async def call_openai_compatible_chat(messages: list[dict[str, Any]], tools: list[dict[str, Any]], status: ProviderStatus) -> dict[str, Any]:
    if not status.api_key_env or not os.getenv(status.api_key_env):
        raise ProviderAdapterError("provider api key is not configured", "provider_not_configured")
    _check_rate_limit(status)
    openai_tools, tool_name_map = _openai_tools(tools)
    user_text = "\n".join(str(message.get("content", "")) for message in messages if message.get("role") == "user")
    system_prompt = (
        "You are an enterprise control-plane planning model. Use the provided tools when useful. "
        "Return tool calls through the chat-completions tool calling interface. "
        "Prefer a safe plan that starts with mock.analyze and writes an artifact with file.write. "
        "Never include secrets in content or tool arguments."
    )
    provider_messages = [{"role": "system", "content": system_prompt}, *messages]
    prompt_text = json.dumps(redact_secrets({"messages": provider_messages, "tools": [tool.get("function", {}).get("name") for tool in openai_tools]}), ensure_ascii=False)
    request_payload = {
        "model": status.default_model,
        "messages": provider_messages,
        "tools": openai_tools,
        "tool_choice": "auto",
        "temperature": 0.2,
    }
    start = time.monotonic()
    last_error = ""
    attempts = max(1, status.retry_attempts + 1)
    for attempt in range(1, attempts + 1):
        try:
            async with httpx.AsyncClient(timeout=status.timeout_seconds) as client:
                response = await client.post(
                    status.base_url or DEFAULT_CHAT_COMPLETIONS_URL,
                    headers={"Authorization": f"Bearer {os.environ[status.api_key_env]}", "Content-Type": "application/json"},
                    json=request_payload,
                )
                response.raise_for_status()
                payload = response.json()
            choice = (payload.get("choices") or [{}])[0]
            message = choice.get("message") or {}
            content = str(message.get("content") or "")
            tool_calls = _parse_tool_calls(message, content, tool_name_map)
            duration_ms = int((time.monotonic() - start) * 1000)
            return {
                "provider": status.provider,
                "model": status.default_model,
                "fallback_to": status.fallback_to,
                "retry_attempts": status.retry_attempts,
                "provider_mode": "real_openai_compatible",
                "content": content or "Provider returned tool-call planning output.",
                "tool_calls": tool_calls,
                "raw_provider_response_id": payload.get("id"),
                "provider_telemetry": {
                    "adapter": status.adapter,
                    "base_url_host": _host(status.base_url),
                    "attempts": attempt,
                    "duration_ms": duration_ms,
                    "timeout_seconds": status.timeout_seconds,
                    "rate_limit_per_minute": status.rate_limit_per_minute,
                    "usage": _usage(payload, prompt_text, content or user_text),
                    "fallback_used": False,
                },
            }
        except httpx.TimeoutException as exc:
            last_error = f"provider timeout after {status.timeout_seconds}s"
            category = "provider_timeout"
        except httpx.HTTPStatusError as exc:
            last_error = f"provider http error {exc.response.status_code}"
            category = "provider_error"
        except (httpx.TransportError, ValueError, KeyError) as exc:
            last_error = str(exc)
            category = "provider_error"
        if attempt < attempts:
            await asyncio.sleep(min(0.25 * 2 ** (attempt - 1), 2.0))
            continue
        raise ProviderAdapterError(last_error, category)


async def call_openai_responses(messages: list[dict[str, Any]], tools: list[dict[str, Any]], status: ProviderStatus) -> dict[str, Any]:
    return await call_openai_compatible_chat(messages, tools, status)


async def maybe_real_provider_plan(messages: list[dict[str, Any]], tools: list[dict[str, Any]], provider: ProviderStatus) -> dict[str, Any] | None:
    if os.getenv("ENABLE_REAL_PROVIDER_CALLS") != "true" or provider.provider == "deterministic-local":
        return None
    return await call_openai_compatible_chat(messages, tools, provider)


def deterministic_plan(messages: list[dict[str, Any]], provider: ProviderStatus, provider_error: dict[str, Any] | None = None) -> dict[str, Any]:
    user_text = " ".join(str(message.get("content", "")) for message in messages if message.get("role") == "user")
    lower = user_text.lower()
    tool_calls: list[dict[str, Any]] = [
        {
            "id": "toolu_analyze",
            "type": "tool_use",
            "name": "mock.analyze",
            "input": {"goal": user_text[:200], "analysis_mode": "enterprise_control_plane"},
        }
    ]

    if any(keyword in lower for keyword in ["bug", "html", "demo", "演示", "修复"]):
        tool_calls.extend(
            [
                {"id": "toolu_repo_status", "type": "tool_use", "name": "github.get_repo_status", "input": {}},
                {"id": "toolu_branch", "type": "tool_use", "name": "github.create_branch", "input": {"branch": "agent/fix-from-sop", "base": "main"}},
                {"id": "toolu_commit", "type": "tool_use", "name": "github.commit_file", "input": {"path": "demo/fix.html", "message": "agent: generate bugfix demo artifact"}},
                {"id": "toolu_artifact", "type": "tool_use", "name": "file.write", "input": {"artifact_type": "html_demo", "title": "Enterprise Agent Execution Demo"}},
            ]
        )

    if any(keyword in lower for keyword in ["report", "竞品", "调研", "lark", "报告"]):
        tool_calls.append({"id": "toolu_lark_report", "type": "tool_use", "name": "lark.write_doc", "input": {"doc": "mock-lark-doc", "title": "Competitive Research Report"}})

    if any(keyword in lower for keyword in ["sql", "supabase", "data", "数据"]):
        tool_calls.append({"id": "toolu_sql_read", "type": "tool_use", "name": "supabase.read_sql", "input": {"sql": "select count(*) from events"}})
        if any(keyword in lower for keyword in ["production", "生产"]):
            tool_calls.append(
                {
                    "id": "toolu_production_sql_approval",
                    "type": "tool_use",
                    "name": "supabase.request_production_sql_approval",
                    "input": {"sql": "update production_table set reviewed = true", "reason": "production SQL requires approval"},
                }
            )
        if any(keyword in lower for keyword in ["execute", "write", "测试", "test"]):
            tool_calls.append(
                {
                    "id": "toolu_execute_test_sql",
                    "type": "tool_use",
                    "name": "supabase.execute_test_sql",
                    "input": {"sql": "update test_table set flag = true"},
                }
            )
        tool_calls.append({"id": "toolu_reverse_sql", "type": "tool_use", "name": "supabase.generate_reverse_sql", "input": {"sql": "update test_table set flag = true"}})

    if any(keyword in lower for keyword in ["mcp", "互操作", "tool"]):
        tool_calls.extend(
            [
                {"id": "toolu_mcp_list", "type": "tool_use", "name": "mcp.list_tools", "input": {"server": "local-safety-tools"}},
                {"id": "toolu_mcp_call", "type": "tool_use", "name": "mcp.call_tool", "input": {"server": "local-safety-tools", "tool": "risk.scan"}},
            ]
        )

    if not any(tool_call["name"] == "file.write" for tool_call in tool_calls):
        tool_calls.append({"id": "toolu_artifact", "type": "tool_use", "name": "file.write", "input": {"artifact_type": "execution_summary", "title": "Enterprise Agent Execution Summary"}})

    return {
        "provider": provider.provider,
        "model": provider.default_model,
        "fallback_to": provider.fallback_to,
        "retry_attempts": provider.retry_attempts,
        "provider_mode": "deterministic_fallback" if provider.provider == "deterministic-local" else "adapter_fallback",
        "content": "Generated execution plan using available skills, memory, and tool manifests.",
        "tool_calls": tool_calls,
        "provider_telemetry": {
            "adapter": provider.adapter,
            "base_url_host": _host(provider.base_url),
            "fallback_used": provider.provider != "deterministic-local",
            "fallback_reason": provider_error,
        },
    }


async def chat_with_tools(messages: list[dict[str, Any]], tools: list[dict[str, Any]]) -> dict[str, Any]:
    """Provider router with a stable Claude-style tool-use output contract."""
    provider = select_provider()
    try:
        real_plan = await maybe_real_provider_plan(messages, tools, provider)
        if real_plan is not None and real_plan.get("tool_calls"):
            return real_plan
        if real_plan is not None:
            return deterministic_plan(
                messages,
                provider,
                {"category": "provider_no_tool_calls", "message": "real provider returned no tool calls"},
            )
    except ProviderAdapterError as exc:
        if os.getenv("LLM_DISABLE_FALLBACK") == "true":
            raise
        return deterministic_plan(messages, provider, {"category": exc.category, "message": str(exc)})
    return deterministic_plan(messages, provider)
