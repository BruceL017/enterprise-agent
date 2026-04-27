from __future__ import annotations

from typing import Final

TERMINAL_STATES: Final[set[str]] = {"completed", "failed", "cancelled"}

STATE_TRANSITIONS: Final[dict[str, set[str]]] = {
    "created": {"planning", "cancelled"},
    "planning": {"running", "paused", "failed", "cancelled"},
    "running": {"waiting_approval", "updating_memory", "paused", "retrying", "failed", "cancelled"},
    "waiting_approval": {"running", "cancelled", "failed"},
    "updating_memory": {"updating_skill", "failed", "cancelled"},
    "updating_skill": {"evaluating", "failed", "cancelled"},
    "evaluating": {"completed", "failed", "cancelled"},
    "paused": {"running", "cancelled"},
    "retrying": {"running", "failed", "cancelled"},
    "failed": {"retrying"},
    "completed": set(),
    "cancelled": set(),
}


def can_transition(current: str, target: str) -> bool:
    return target in STATE_TRANSITIONS.get(current, set())


def assert_transition(current: str, target: str) -> None:
    if current == target:
        return
    if not can_transition(current, target):
        raise ValueError(f"Invalid task state transition: {current} -> {target}")
