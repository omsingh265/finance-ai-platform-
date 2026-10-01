"""Correlation id: X-Correlation-Id in/out, and on every log record."""
import logging
import re
import uuid
from contextvars import ContextVar

from starlette.types import ASGIApp, Message, Receive, Scope, Send

HEADER = "x-correlation-id"
_VALID = re.compile(r"^[A-Za-z0-9._-]{1,64}$")
correlation_id: ContextVar[str] = ContextVar("correlation_id", default="-")


def sanitize(value: str | None) -> str:
    """Accept a caller supplied id only if it is short and harmless (no log injection)."""
    return value if value and _VALID.match(value) else uuid.uuid4().hex


class CorrelationFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        record.correlation_id = correlation_id.get()
        return True


def configure_logging() -> None:
    fmt = "%(asctime)s %(levelname)s %(name)s [%(correlation_id)s]: %(message)s"
    logging.basicConfig(level=logging.INFO, format=fmt)
    for handler in logging.getLogger().handlers:
        handler.addFilter(CorrelationFilter())
        handler.setFormatter(logging.Formatter(fmt))
    for noisy in ("httpx", "mcp", "kafka", "httpcore"):
        logging.getLogger(noisy).setLevel(logging.WARNING)


class CorrelationIdMiddleware:
    def __init__(self, app: ASGIApp):
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        headers = {k.decode().lower(): v.decode("latin-1") for k, v in scope["headers"]}
        cid = sanitize(headers.get(HEADER))
        token = correlation_id.set(cid)

        async def send_with_header(message: Message):
            if message["type"] == "http.response.start":
                message.setdefault("headers", []).append((HEADER.encode(), cid.encode()))
            await send(message)

        try:
            await self.app(scope, receive, send_with_header)
        finally:
            correlation_id.reset(token)
