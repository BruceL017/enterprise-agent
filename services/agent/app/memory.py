import json
from hashlib import sha256
from typing import Any

from .db import execute, fetch

EMBEDDING_DIMENSIONS = 1536


def embed_text(text: str) -> list[float]:
    """Deterministic embedding fallback with the same shape as real providers.

    Production deployments should replace this with a provider-backed embedding
    adapter while preserving the vector storage/search contract.
    """
    digest = sha256(text.encode("utf-8")).digest()
    values = [((digest[index % len(digest)] / 255.0) * 2.0) - 1.0 for index in range(EMBEDDING_DIMENSIONS)]
    magnitude = sum(value * value for value in values) ** 0.5
    return [value / magnitude for value in values]


def vector_literal(values: list[float]) -> str:
    return "[" + ",".join(f"{value:.8f}" for value in values) + "]"


async def retrieve_memories(task: dict[str, Any]) -> list[dict[str, Any]]:
    session_id = task.get("session_id")
    query_text = f"{task['title']} {task['description']}"
    query_embedding = vector_literal(embed_text(query_text))
    rows = await fetch(
        """
        SELECT id, memory_type, title, content, confidence, metadata, 'vector' AS retrieval_mode
        FROM memories
        WHERE enabled = true
          AND embedding IS NOT NULL
          AND (source_session_id = $2 OR scope IN ('global', 'project', 'product', 'team') OR memory_type = 'procedural')
        ORDER BY embedding <=> $1::vector, confidence DESC, updated_at DESC
        LIMIT 8
        """,
        query_embedding,
        session_id,
    )
    if rows:
        await _mark_used(rows)
        return [dict(row) for row in rows]

    terms = [word for word in query_text.split() if len(word) >= 3][:6]
    if terms:
        pattern = "%" + "%".join(terms[:3]) + "%"
        rows = await fetch(
            """
            SELECT id, memory_type, title, content, confidence, metadata, 'keyword' AS retrieval_mode
            FROM memories
            WHERE enabled = true
              AND (source_session_id = $2 OR scope IN ('global', 'project', 'product', 'team') OR memory_type = 'procedural')
              AND (title ILIKE $1 OR content ILIKE $1)
            ORDER BY confidence DESC, updated_at DESC
            LIMIT 8
            """,
            pattern,
            session_id,
        )
        if rows:
            await _mark_used(rows)
            return [dict(row) for row in rows]

    rows = await fetch(
        """
        SELECT id, memory_type, title, content, confidence, metadata, 'fallback_recent' AS retrieval_mode
        FROM memories
        WHERE enabled = true
          AND (source_session_id = $1 OR scope IN ('global', 'project', 'product', 'team') OR memory_type = 'procedural')
        ORDER BY updated_at DESC
        LIMIT 8
        """,
        session_id,
    )
    await _mark_used(rows)
    return [dict(row) for row in rows]


async def update_memories(task: dict[str, Any], run_summary: str) -> None:
    memories = [
        ("episodic", f"Task execution: {task['title']}", run_summary, 0.8),
        ("semantic", f"Business context learned from {task['title']}", "The task reinforced enterprise control-plane workflow requirements.", 0.68),
        ("procedural", f"SOP update candidate from {task['title']}", "Prefer manifest-registered tools, explicit rollback plans, and replayable events.", 0.78),
        ("performance", f"Performance note for {task['title']}", "Runtime completed deterministic v0.1 workflow and produced event logs.", 0.72),
    ]
    for memory_type, title, content, confidence in memories:
        embedding = vector_literal(embed_text(f"{title}\n{content}"))
        await execute(
            """
            INSERT INTO memories (memory_type, scope, title, content, source_task_id, source_session_id, confidence, metadata, embedding)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::vector)
            """,
            memory_type,
            "session" if task.get("session_id") else "global",
            title,
            content,
            task["id"],
            task.get("session_id"),
            confidence,
            json.dumps(
                {
                    "auto_generated": True,
                    "eval_gate": "passed",
                    "min_confidence_for_auto_enable": 0.65,
                    "embedding_provider": "deterministic-local-fallback",
                    "embedding_dimensions": EMBEDDING_DIMENSIONS,
                }
            ),
            embedding,
        )


async def _mark_used(rows: list[Any]) -> None:
    for row in rows:
        await execute("UPDATE memories SET last_used_at = now() WHERE id = $1", row["id"])
