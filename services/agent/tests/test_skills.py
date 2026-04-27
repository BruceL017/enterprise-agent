import pytest

from app import skills


@pytest.mark.asyncio
async def test_iterate_skills_conflict_updates_source_task_id(monkeypatch):
    class FakeTransaction:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return None

    class FakeConnection:
        def __init__(self):
            self.executed = []

        def transaction(self):
            return FakeTransaction()

        async def fetchrow(self, sql, *args):
            return {"id": "skill-id", "name": "enterprise-agent-self-evolution", "active_version": 2}

        async def execute(self, sql, *args):
            self.executed.append((sql, args))

    class FakeAcquire:
        def __init__(self, connection):
            self.connection = connection

        async def __aenter__(self):
            return self.connection

        async def __aexit__(self, *args):
            return None

    class FakePool:
        def __init__(self, connection):
            self.connection = connection

        def acquire(self):
            return FakeAcquire(self.connection)

    connection = FakeConnection()

    async def fake_get_pool():
        return FakePool(connection)

    monkeypatch.setattr(skills, "get_pool", fake_get_pool)

    result = await skills.iterate_skills({"id": "task-id"}, "events")

    insert_sql = connection.executed[1][0]
    assert result["version"] == 3
    assert result["concurrency_control"] == "pg_advisory_xact_lock"
    assert "pg_advisory_xact_lock" in connection.executed[0][0]
    assert "source_task_id = excluded.source_task_id" in insert_sql
