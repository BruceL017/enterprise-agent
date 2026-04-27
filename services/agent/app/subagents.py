from typing import Any


async def run_subagents(task: dict[str, Any]) -> list[dict[str, Any]]:
    roles = {
        "operations": "Operational risk: ensure workflow ownership, runbooks, and handoff clarity are explicit.",
        "product": "Product challenge: verify that automation improves user outcomes rather than only internal throughput.",
        "engineering": "Engineering challenge: keep platform contracts stable and isolate self-evolution from source code.",
    }
    return [
        {
            "role": role,
            "status": "completed",
            "perspective": perspective,
            "permissions": ["read_context", "write_analysis"],
        }
        for role, perspective in roles.items()
    ]
