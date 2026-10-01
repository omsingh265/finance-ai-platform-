"""Upload safety: bounded reads, magic-byte sniffing and a request body size limit."""
import re
from pathlib import PurePosixPath

from fastapi import HTTPException, UploadFile
from starlette.types import ASGIApp, Message, Receive, Scope, Send

MAX_EXTRACT_BYTES = 10 * 1024 * 1024
MAX_RAG_BYTES = 2 * 1024 * 1024
MAX_DEFAULT_BYTES = 1024 * 1024
MULTIPART_OVERHEAD = 64 * 1024

# path -> maximum request body in bytes (payload limit + multipart framing)
BODY_LIMITS = {
    "/ai/extract/invoice": MAX_EXTRACT_BYTES + MULTIPART_OVERHEAD,
    "/ai/rag/ingest": MAX_RAG_BYTES + MULTIPART_OVERHEAD,
}

PNG = b"\x89PNG\r\n\x1a\n"


async def read_limited(file: UploadFile, limit: int) -> bytes:
    """Read an upload in chunks and stop with 413 as soon as it exceeds `limit` bytes."""
    chunks, total = [], 0
    while chunk := await file.read(64 * 1024):
        total += len(chunk)
        if total > limit:
            raise HTTPException(status_code=413, detail=f"File too large (max {limit // (1024 * 1024)} MB)")
        chunks.append(chunk)
    return b"".join(chunks)


def sniff_kind(data: bytes) -> str | None:
    """Decide the file type from its content, never from the filename or content type."""
    if data.startswith(b"%PDF-"):
        return "pdf"
    if data.startswith(PNG):
        return "image"
    if data.startswith(b"\xff\xd8\xff"):
        return "image"
    head = data[:4096]
    if b"\x00" in head:
        return None
    try:
        head.decode("utf-8")
    except UnicodeDecodeError as exc:
        if exc.start < len(head) - 4:  # a multibyte char cut at the 4 KB boundary is fine
            return None
    return "text"


def safe_filename(name: str | None, default: str = "upload") -> str:
    base = PurePosixPath((name or "").replace("\\", "/")).name
    base = re.sub(r"[^A-Za-z0-9._ -]", "_", base).strip(" .")[:100]
    return base or default


class BodyLimitMiddleware:
    """Reject oversized request bodies early (Content-Length) and while streaming (chunked)."""

    def __init__(self, app: ASGIApp):
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        limit = BODY_LIMITS.get(scope["path"], MAX_DEFAULT_BYTES)
        headers = {k.decode().lower(): v.decode("latin-1") for k, v in scope["headers"]}
        declared = headers.get("content-length", "")
        if declared.isdigit() and int(declared) > limit:
            return await self._reject(send)

        seen = 0
        rejected = False
        started = False

        async def counting_receive() -> Message:
            nonlocal seen, rejected
            message = await receive()
            if message["type"] == "http.request":
                seen += len(message.get("body", b""))
                if seen > limit:
                    rejected = True
                    if not started:
                        await self._reject(send)
                    return {"type": "http.disconnect"}
            return message

        async def guarded_send(message: Message):
            nonlocal started
            if rejected:
                return
            if message["type"] == "http.response.start":
                started = True
            await send(message)

        await self.app(scope, counting_receive, guarded_send)

    @staticmethod
    async def _reject(send: Send):
        body = b'{"detail":"Request body too large"}'
        await send({"type": "http.response.start", "status": 413,
                    "headers": [(b"content-type", b"application/json"), (b"content-length", str(len(body)).encode())]})
        await send({"type": "http.response.body", "body": body})
