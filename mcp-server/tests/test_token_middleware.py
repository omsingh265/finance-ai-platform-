import pytest
from starlette.applications import Starlette
from starlette.responses import PlainTextResponse
from starlette.routing import Route
from starlette.testclient import TestClient

from app.security import InternalTokenMiddleware

TOKEN = "s3cret-token"


def _client():
    async def ok(_):
        return PlainTextResponse("ok")
    app = Starlette(routes=[Route("/mcp", ok, methods=["GET", "POST"]), Route("/mcp/x", ok), Route("/health", ok)])
    app.add_middleware(InternalTokenMiddleware, token=TOKEN)
    return TestClient(app)


def test_mcp_requires_token():
    c = _client()
    assert c.post("/mcp").status_code == 401
    assert c.post("/mcp", headers={"X-Internal-Token": "wrong"}).status_code == 401
    assert c.post("/mcp", headers={"X-Internal-Token": ""}).status_code == 401
    assert c.get("/mcp/x").status_code == 401


def test_mcp_with_token_passes():
    assert _client().post("/mcp", headers={"X-Internal-Token": TOKEN}).status_code == 200


def test_health_is_open():
    assert _client().get("/health").status_code == 200


def test_empty_token_refused_at_startup():
    with pytest.raises(ValueError):
        InternalTokenMiddleware(lambda *a: None, token="")


def test_real_app_has_host_protection_and_token():
    from app import server
    app = server.build_app()
    with TestClient(app) as c:  # context manager runs the lifespan the MCP session manager needs
        _check_real_app(c)


def _check_real_app(c):
    assert c.post("/mcp", json={}).status_code == 401
    bad = c.post("/mcp", json={}, headers={"X-Internal-Token": "test-internal-token", "Host": "evil.example:8020",
                                          "Accept": "application/json, text/event-stream"})
    assert bad.status_code == 421
    origin = c.post("/mcp", json={}, headers={"X-Internal-Token": "test-internal-token", "Host": "localhost:8020",
                                              "Origin": "http://evil.example", "Accept": "application/json, text/event-stream"})
    assert origin.status_code == 403
    assert c.get("/health").json() == {"status": "ok"}
