import pytest

from app import mcp_client
from app.mcp_client import CircuitBreaker, summarize_args


class Clock:
    def __init__(self): self.t = 0.0
    def __call__(self): return self.t


def test_breaker_opens_after_five_failures_for_thirty_seconds():
    clock = Clock()
    b = CircuitBreaker(5, 30, clock)
    for _ in range(4):
        b.failure()
    assert b.allow()
    b.failure()
    assert not b.allow() and b.retry_in() == 30
    clock.t = 29
    assert not b.allow()
    clock.t = 30.1
    assert b.allow()  # half-open: one trial
    b.failure()       # trial failed: open again for another 30s
    assert not b.allow() and b.retry_in() > 29
    clock.t = 70
    b.success()
    assert b.allow() and b.failures == 0


def test_success_resets_the_failure_streak():
    b = CircuitBreaker(3, 30, Clock())
    b.failure(); b.failure(); b.success(); b.failure(); b.failure()
    assert b.allow()


class FakeSession:
    def __init__(self, behaviour): self.behaviour, self.calls = behaviour, 0

    async def call_tool(self, name, args):
        self.calls += 1
        return await self.behaviour(self)

    async def list_tools(self):
        return await self.behaviour(self)


class FakeConn:
    def __init__(self, sessions): self.sessions, self.invalidated, self.opened = sessions, [], 0

    async def session(self):
        self.opened += 1
        return self.sessions.pop(0)

    async def invalidate(self, session=None): self.invalidated.append(session)


class Result:
    isError = False
    structuredContent = {"rows": [], "columns": []}
    content = []


@pytest.fixture
def fresh(monkeypatch):
    b = CircuitBreaker(5, 30, Clock())
    monkeypatch.setattr(mcp_client, "breaker", b)
    return b


async def test_reconnects_once_after_a_dead_session(monkeypatch, fresh):
    async def dead(s): raise ConnectionError("session terminated")
    async def ok(s): return Result()
    conn = FakeConn([FakeSession(dead), FakeSession(ok)])
    monkeypatch.setattr(mcp_client, "_conn", conn)
    out = await mcp_client.call_tool("sql_query", {"query": "SELECT 1"})
    assert out == {"rows": [], "columns": []} and conn.opened == 2 and len(conn.invalidated) == 1
    assert fresh.failures == 0


async def test_breaker_fails_fast_then_recovers(monkeypatch, fresh):
    async def dead(s): raise ConnectionError("down")
    sessions = [FakeSession(dead) for _ in range(10)]
    conn = FakeConn(sessions)
    monkeypatch.setattr(mcp_client, "_conn", conn)
    for _ in range(5):
        out = await mcp_client.call_tool("calculate", {"expression": "1"})
        assert "error" in out
    opened = conn.opened
    out = await mcp_client.call_tool("calculate", {"expression": "1"})
    assert "circuit breaker open" in out["error"] and conn.opened == opened  # no connection attempt
    fresh.clock.t = 31
    async def ok(s): return Result()
    conn.sessions.append(FakeSession(ok))
    assert "error" not in await mcp_client.call_tool("calculate", {"expression": "1"})
    assert fresh.allow() and fresh.failures == 0


async def test_tool_level_errors_do_not_trip_the_breaker(monkeypatch, fresh):
    class Err(Result):
        isError = True
        structuredContent = None
        content = [type("C", (), {"text": "bad sql"})()]

    async def tool_error(s): return Err()
    conn = FakeConn([FakeSession(tool_error)])
    monkeypatch.setattr(mcp_client, "_conn", conn)
    out = await mcp_client.call_tool("sql_query", {"query": "x"})
    assert "error" in out and fresh.failures == 0 and conn.opened == 1


def test_usage_summary_redacts_sql_and_values():
    args = {"query": "SELECT * FROM invoice.invoices i JOIN vendor.vendors v ON 1=1 WHERE vendor_name = %s",
            "params": ["Secret Vendor", 5], "limit": 10}
    out = summarize_args("sql_query", args)
    text = str(out)
    assert "Secret" not in text and "SELECT" not in text and "WHERE" not in text
    assert "invoice.invoices" in text and "vendor.vendors" in text and "2 bound parameters" in text
    assert "alice" not in str(summarize_args("send_email", {"to": "alice@example.com", "body": "secret"}))
    assert "example.com" in str(summarize_args("send_email", {"to": "alice@example.com"}))
    assert "Acme" not in str(summarize_args("erp_lookup", {"entity": "vendor", "query": "Acme"}))
    assert "2+2" not in str(summarize_args("calculate", {"expression": "2+2"}))


async def test_tools_used_keeps_tool_and_ok_but_not_raw_args(monkeypatch, fresh):
    async def ok(s): return Result()
    monkeypatch.setattr(mcp_client, "_conn", FakeConn([FakeSession(ok)]))
    usage = mcp_client.start_usage_tracking()
    await mcp_client.call_tool("sql_query", {"query": "SELECT 1 FROM invoice.invoices WHERE n = %s", "params": ["TOPSECRET"]})
    assert usage[0]["tool"] == "sql_query" and usage[0]["ok"] is True
    assert "TOPSECRET" not in str(usage) and "SELECT" not in str(usage)


async def test_health_probes_fail_fast_but_never_trip_the_breaker(monkeypatch, fresh):
    async def dead(s): raise ConnectionError("down")
    monkeypatch.setattr(mcp_client, "_conn", FakeConn([FakeSession(dead) for _ in range(20)]))
    for _ in range(8):
        with pytest.raises(ConnectionError):
            await mcp_client.list_tools()
    assert fresh.failures == 0 and fresh.allow()
    for _ in range(5):
        fresh.failure()
    with pytest.raises(ConnectionError, match="circuit breaker"):
        await mcp_client.list_tools()
