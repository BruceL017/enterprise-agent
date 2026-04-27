from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from typing import Any

SECRET_KEY_FRAGMENTS = ("api_key", "apikey", "authorization", "password", "secret", "token")
SECRET_VALUE_PATTERNS = (
    re.compile(r"sk-[A-Za-z0-9_-]{12,}"),
    re.compile(r"ghp_[A-Za-z0-9_]{20,}"),
    re.compile(r"(Bearer\s+)[A-Za-z0-9._~+/=-]{12,}", re.IGNORECASE),
)


def _redact_secret_string(value: str) -> str:
    redacted = value
    for pattern in SECRET_VALUE_PATTERNS:
        redacted = pattern.sub(lambda match: f"{match.group(1)}[redacted]" if match.lastindex else "[redacted]", redacted)
    return redacted


def redact_secrets(value: Any) -> Any:
    if isinstance(value, dict):
        redacted: dict[str, Any] = {}
        for key, item in value.items():
            lowered = str(key).lower()
            if any(fragment in lowered for fragment in SECRET_KEY_FRAGMENTS):
                redacted[key] = "[redacted]"
            else:
                redacted[key] = redact_secrets(item)
        return redacted
    if isinstance(value, list):
        return [redact_secrets(item) for item in value]
    if isinstance(value, str):
        return _redact_secret_string(value)
    return value


def structured_log(
    level: str,
    event: str,
    *,
    task_id: str | None = None,
    session_id: str | None = None,
    tool_call_id: str | None = None,
    trace_id: str | None = None,
    error_category: str | None = None,
    **fields: Any,
) -> None:
    record = {
        "ts": datetime.now(timezone.utc).isoformat(),
        "level": level,
        "event": event,
        "trace_id": trace_id or task_id or session_id,
        "task_id": task_id,
        "session_id": session_id,
        "tool_call_id": tool_call_id,
        "error_category": error_category,
        **redact_secrets(fields),
    }
    print(json.dumps(record, ensure_ascii=False, default=str), flush=True)
