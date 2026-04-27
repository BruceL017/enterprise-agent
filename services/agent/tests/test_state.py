import pytest

from app.state import assert_transition, can_transition


def test_valid_state_transitions():
    assert can_transition("created", "planning")
    assert can_transition("planning", "running")
    assert can_transition("running", "updating_memory")
    assert can_transition("updating_memory", "updating_skill")
    assert can_transition("updating_skill", "evaluating")
    assert can_transition("evaluating", "completed")
    assert can_transition("running", "paused")
    assert can_transition("paused", "running")
    assert can_transition("running", "cancelled")
    assert can_transition("failed", "retrying")
    assert can_transition("waiting_approval", "running")


def test_invalid_state_transition_raises():
    with pytest.raises(ValueError):
        assert_transition("completed", "running")


def test_terminal_states_do_not_resume_or_retry_directly():
    assert can_transition("completed", "retrying") is False
    assert can_transition("cancelled", "running") is False
