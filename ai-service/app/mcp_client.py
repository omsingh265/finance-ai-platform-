"""Async client for the MCP server. Agents get ALL data through call_tool().

One long-lived streamable-http session is kept open by a background task (the MCP SDK requires the
session's context managers to be entered and exited by the same task). A failed call drops the session
and retries once on a fresh one; a circuit breaker then fails fast while the server is down.
"""
import asyncio
import json
import logging
import re
import time
from contextvars import ContextVar

from mcp import ClientSession
from mcp.client.streamable_http import streamablehttp_client

from app.config import settings

log = logging.getLogger(__name__)
CALL_TIMEOUT_SECONDS = 20
CONNECT_TIMEOUT_SECONDS = 10


class CircuitBreaker:
    """Opens after `threshold` consecutive failures and stays open for `reset_seconds`; then lets one trial through."""

    def __init__(self, threshold: int = 5, reset_seconds: float = 30.0, clock=time.monotonic):
        self.threshold, self.reset_seconds, self.clock = threshold, reset_seconds, clock
        self.failures = 0
        self.opened_at: float | None = None

    def retry_in(self) -> float:
        """Seconds until a call may be attempted again (0 when closed or half-open)."""
        if self.opened_at is None:
            return 0.0
        return max(0.0, self.reset_seconds - (self.clock() - self.opened_at))

    def allow(self) -> bool:
        return self.retry_in() == 0.0

    def success(self) -> None:
        self.failures, self.opened_at = 0, None

    def failure(self) -> None:
        self.failures += 1
        if self.failures >= self.threshold:
            self.opened_at = self.clock()  # (re)open, also after a failed half-open trial


breaker = CircuitBreaker()


class _Connection:
    """Owns the background task that keeps one MCP session open."""

    def __init__(self):
        self._task: asyncio.Task | None = None
        self._session: ClientSession | None = None
        self._ready = asyncio.Event()
        self._closing = asyncio.Event()
        self._error: Exception | None = None
        self._lock = asyncio.Lock()

    async def _run(self) -> None:
        try:
            headers = {"X-Internal-Token": settings.internal_token}
            async with streamablehttp_client(settings.mcp_server_url, headers=headers) as (read, write, _):
                async with ClientSession(read, write) as session:
                    await session.initialize()
                    self._session = session
                    self._ready.set()
                    await self._closing.wait()
        except Exception as exc:
            self._error = exc
        finally:
            self._session = None
            self._ready.set()

    async def session(self) -> ClientSession:
        async with self._lock:
            if self._task is None or self._task.done() or self._session is None:
                await self._close_locked()
                self._ready, self._closing, self._error = asyncio.Event(), asyncio.Event(), None
                self._task = asyncio.create_task(self._run(), name="mcp-session")
                try:
                    await asyncio.wait_for(self._ready.wait(), CONNECT_TIMEOUT_SECONDS)
                except TimeoutError:
                    await self._close_locked()
                    raise ConnectionError("timed out connecting to the MCP server") from None
                if self._session is None:
                    err = self._error
                    await self._close_locked()
                    raise ConnectionError(f"could not connect to the MCP server: {type(err).__name__ if err else 'unknown'}")
            return self._session

    async def invalidate(self, session: ClientSession | None = None) -> None:
        """Drop the session. With `session` given, only if it is still the current one (a concurrent caller
        may already have replaced it)."""
        async with self._lock:
            if session is None or session is self._session:
                await self._close_locked()

    async def _close_locked(self) -> None:
        task, self._task, self._session = self._task, None, None
        if task is None:
            return
        self._closing.set()
        try:
            await asyncio.wait_for(task, 5)
        except BaseException:  # noqa: BLE001 - timeout/cancel/transport errors: just make sure it is gone
            task.cancel()
            try:
                await task
            except BaseException:  # noqa: BLE001
                pass


_conn = _Connection()


async def close() -> None:
    await _conn.invalidate()


# ---------- per-request usage tracking (surfaced as `tools_used`) ----------

_usage: ContextVar[list | None] = ContextVar("tool_usage", default=None)


def start_usage_tracking() -> list:
    usage: list = []
    _usage.set(usage)
    return usage


_TABLE_RE = re.compile(r"\b(?:from|join)\s+([a-z_]+\.[a-z_]+)", re.I)


def summarize_args(tool: str, args: dict) -> dict:
    """Short, redacted description of a tool call. Never includes SQL text or parameter values."""
    if tool == "sql_query":
        tables = sorted({t.lower() for t in _TABLE_RE.findall(str(args.get("query", "")))})
        n = len(args.get("params") or [])
        return {"summary": f"read-only SQL on {', '.join(tables) or 'unknown tables'} ({n} bound parameter{'s' if n != 1 else ''})"}
    if tool == "erp_lookup":
        return {"summary": f"ERP {args.get('entity', '?')} lookup"}
    if tool == "rag_search":
        return {"summary": f"policy search (top_k={args.get('top_k', '?')})"}
    if tool == "calculate":
        return {"summary": "arithmetic expression"}
    if tool == "send_email":
        to = str(args.get("to", ""))
        return {"summary": f"email to a {to.rpartition('@')[2].lower() or 'unknown'} address"}
    return {"summary": f"{tool} call"}


def _record(tool: str, args: dict, ok: bool) -> None:
    usage = _usage.get()
    if usage is not None:
        usage.append({"tool": tool, "args": summarize_args(tool, args), "ok": ok})


def _parse(result) -> dict:
    structured = getattr(result, "structuredContent", None)
    if isinstance(structured, dict):
        if set(structured) == {"result"} and isinstance(structured["result"], dict):
            return structured["result"]
        return structured
    text = "".join(getattr(c, "text", "") for c in result.content)
    try:
        parsed = json.loads(text)
    except ValueError:
        return {"error": text or "empty tool response"}
    return parsed if isinstance(parsed, dict) else {"result": parsed}


async def _with_reconnect(op, count_failures: bool = True):
    """Run `op(session)` under the breaker; on a connection-level failure drop the session and retry once.
    `count_failures=False` (health probes) still fails fast while the breaker is open but never trips it."""
    if not breaker.allow():
        raise ConnectionError(f"MCP circuit breaker open; retry in {breaker.retry_in():.0f}s")
    last: Exception | None = None
    for attempt in (1, 2):
        session = None
        try:
            session = await _conn.session()
            result = await op(session)
            breaker.success()
            return result
        except Exception as exc:  # noqa: BLE001
            last = exc
            await _conn.invalidate(session)
            if attempt == 1:
                log.info("MCP call failed (%s); reconnecting", type(exc).__name__)
    if count_failures:
        breaker.failure()
    raise last  # type: ignore[misc]


async def call_tool(name: str, args: dict) -> dict:
    """Call an MCP tool. Never raises: failures come back as {"error": ...}."""
    try:
        result = await _with_reconnect(
            lambda session: asyncio.wait_for(session.call_tool(name, args), CALL_TIMEOUT_SECONDS))
        data = _parse(result)
        if result.isError and "error" not in data:
            data = {"error": str(data)}
    except Exception as exc:
        log.warning("MCP call %s failed: %s", name, exc)
        data = {"error": f"MCP call failed: {exc}"}
    _record(name, args, "error" not in data)
    return data


async def list_tools() -> list[dict]:
    res = await _with_reconnect(lambda session: asyncio.wait_for(session.list_tools(), CALL_TIMEOUT_SECONDS),
                                count_failures=False)
    return [{"name": t.name, "description": t.description, "input_schema": t.inputSchema} for t in res.tools]
