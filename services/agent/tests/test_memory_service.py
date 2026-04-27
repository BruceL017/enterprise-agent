import pytest

from app import memory
from app.memory import update_memories


def test_update_memories_function_exists():
    assert callable(update_memories)


def test_embedding_fallback_has_pgvector_shape():
    embedding = memory.embed_text("enterprise memory")
    literal = memory.vector_literal(embedding)

    assert len(embedding) == memory.EMBEDDING_DIMENSIONS
    assert literal.startswith("[")
    assert literal.endswith("]")


@pytest.mark.asyncio
async def test_retrieve_memories_includes_session_scope_and_marks_used(monkeypatch):
    captured = {"fetch": [], "marked": []}
    rows = [
        {
            "id": "memory-session",
            "memory_type": "episodic",
            "title": "Session launch context",
            "content": "Keep this session-specific context.",
            "confidence": 0.9,
            "metadata": {},
        }
    ]

    async def fake_fetch(sql, *args):
        captured["fetch"].append({"sql": sql, "args": args})
        if "embedding <=>" in sql:
            return []
        return rows

    async def fake_execute(sql, *args):
        captured["marked"].append(args[0])
        return "OK"

    monkeypatch.setattr(memory, "fetch", fake_fetch)
    monkeypatch.setattr(memory, "execute", fake_execute)

    result = await memory.retrieve_memories(
        {
            "id": "task-id",
            "title": "Session launch context",
            "description": "Retrieve matching context",
            "session_id": "session-id",
        }
    )

    assert result[0]["id"] == "memory-session"
    assert "embedding <=>" in captured["fetch"][0]["sql"]
    assert captured["fetch"][1]["args"][1] == "session-id"
    assert captured["marked"] == ["memory-session"]


@pytest.mark.asyncio
async def test_update_memories_writes_all_four_memory_types(monkeypatch):
    inserted_types = []

    async def fake_execute(sql, *args):
        inserted_types.append(args[0])
        assert args[1] == "session"
        assert args[5] == "session-id"
        assert args[8].startswith("[")
        return "OK"

    monkeypatch.setattr(memory, "execute", fake_execute)

    await memory.update_memories({"id": "task-id", "title": "Memory task", "session_id": "session-id"}, "summary")

    assert inserted_types == ["episodic", "semantic", "procedural", "performance"]
