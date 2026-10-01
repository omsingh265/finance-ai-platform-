"""Internal-token authentication: every route except /health and /ai/health requires X-Internal-Token."""
import hmac

from fastapi import Header, HTTPException

from app.config import settings


def token_matches(supplied: str | None, expected: str) -> bool:
    if not supplied or not expected:
        return False
    return hmac.compare_digest(supplied.encode(), expected.encode())


async def require_internal_token(x_internal_token: str | None = Header(default=None)) -> None:
    if not token_matches(x_internal_token, settings.internal_token):
        raise HTTPException(status_code=401, detail="Missing or invalid X-Internal-Token")


def validate_startup() -> None:
    if not settings.internal_token:
        raise RuntimeError("INTERNAL_TOKEN is not set; refusing to start without authentication")


PUBLIC_PATHS = {"/health", "/ai/health"}


class InternalTokenMiddleware:
    """Rejects unauthenticated requests BEFORE the body is read or parsed. Only GET /health and GET /ai/health
    are open (CORS preflight is answered by the CORS middleware, which sits outside this one)."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http" and not (scope["method"] == "GET" and scope["path"] in PUBLIC_PATHS):
            supplied = next((v.decode("latin-1") for k, v in scope["headers"] if k == b"x-internal-token"), None)
            if not token_matches(supplied, settings.internal_token):
                body = b'{"detail":"Missing or invalid X-Internal-Token"}'
                await send({"type": "http.response.start", "status": 401,
                            "headers": [(b"content-type", b"application/json"),
                                        (b"content-length", str(len(body)).encode())]})
                await send({"type": "http.response.body", "body": body})
                return
        await self.app(scope, receive, send)
