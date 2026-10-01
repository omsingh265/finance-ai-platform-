"""Authentication, CORS, correlation ids, body limits and chat limits at the HTTP layer."""
import asyncio

import pytest
from fastapi.testclient import TestClient

from app import security
from app.config import settings
from app.main import app
from app.routers import chat, health

client = TestClient(app)


@pytest.fixture(autouse=True)
def quiet_health(monkeypatch):
    async def fake():
        return {"status": "ok", "service": "ai-service", "checks": {}}
    monkeypatch.setattr(health, "_compute", fake)
    health._cache.update(at=0.0, body=None)


def test_health_is_open():
    assert client.get("/health").status_code == 200
    assert client.get("/ai/health").status_code == 200


@pytest.mark.parametrize("method,path", [("get", "/ai/agents"), ("get", "/ai/tools"), ("post", "/ai/chat"),
                                         ("post", "/ai/extract/invoice"), ("post", "/ai/rag/search"),
                                         ("post", "/ai/rag/ingest"), ("post", "/ai/analyze/invoice/1"),
                                         ("get", "/"), ("get", "/docs"), ("get", "/openapi.json")])
def test_everything_else_needs_the_token(method, path, auth):
    assert getattr(client, method)(path).status_code == 401
    assert getattr(client, method)(path, headers={"X-Internal-Token": "wrong"}).status_code == 401
    assert getattr(client, method)(path, headers={"X-Internal-Token": ""}).status_code == 401


def test_valid_token_is_accepted(auth):
    r = client.get("/ai/agents", headers=auth)
    assert r.status_code == 200 and len(r.json()) == 6


def test_health_post_is_not_public():
    assert client.post("/health").status_code == 401


def test_token_compare_is_constant_time_and_strict():
    assert security.token_matches("abc", "abc")
    assert not security.token_matches("abd", "abc")
    assert not security.token_matches(None, "abc")
    assert not security.token_matches("abc", "")  # unset server token never matches


def test_startup_fails_without_internal_token(monkeypatch):
    monkeypatch.setattr(settings, "internal_token", "")
    with pytest.raises(RuntimeError, match="INTERNAL_TOKEN"):
        security.validate_startup()


def test_cors_uses_configured_origins_without_credentials():
    ok = client.options("/ai/chat", headers={"Origin": "http://localhost:3000",
                                             "Access-Control-Request-Method": "POST",
                                             "Access-Control-Request-Headers": "x-internal-token,content-type"})
    assert ok.status_code == 200
    assert ok.headers["access-control-allow-origin"] == "http://localhost:3000"
    assert "access-control-allow-credentials" not in ok.headers
    bad = client.options("/ai/chat", headers={"Origin": "http://evil.example",
                                              "Access-Control-Request-Method": "POST"})
    assert "access-control-allow-origin" not in bad.headers
    assert settings.cors_origin_list == ["http://localhost:3000"]


def test_cors_default_and_parsing(monkeypatch):
    monkeypatch.setattr(settings, "cors_origins", " http://a.test , http://b.test ,")
    assert settings.cors_origin_list == ["http://a.test", "http://b.test"]
    assert "*" not in settings.cors_origin_list


def test_correlation_id_echoed_and_sanitised(auth):
    r = client.get("/health", headers={"X-Correlation-Id": "abc-123"})
    assert r.headers["x-correlation-id"] == "abc-123"
    r = client.get("/health", headers={"X-Correlation-Id": "bad id\twith spaces"})
    assert r.headers["x-correlation-id"] != "bad id\twith spaces" and len(r.headers["x-correlation-id"]) == 32
    assert client.get("/health").headers["x-correlation-id"]


def test_correlation_id_reaches_log_records(caplog, auth, monkeypatch):
    import logging
    from app.observability import CorrelationFilter

    seen = []

    async def fake_run_chat(*a, **k):
        rec = logging.LogRecord("t", logging.INFO, "", 0, "m", (), None)
        CorrelationFilter().filter(rec)
        seen.append(rec.correlation_id)
        return {"reply": "x", "session_id": "s", "model": "m", "agent": "supervisor", "agents_used": [],
                "tools_used": [], "trace": [], "tokens_used": None}

    monkeypatch.setattr(chat, "run_chat", fake_run_chat)
    client.post("/ai/chat", json={"message": "hi"}, headers={**auth, "X-Correlation-Id": "cid-9"})
    assert seen == ["cid-9"]


def test_oversized_body_rejected_before_parsing(auth):
    big = b"x" * (11 * 1024 * 1024 + 200_000)
    r = client.post("/ai/extract/invoice", files={"file": ("a.txt", big, "text/plain")}, headers=auth)
    assert r.status_code == 413
    r = client.post("/ai/rag/ingest", files={"file": ("a.txt", b"x" * (2 * 1024 * 1024 + 100_000), "text/plain")},
                    headers=auth)
    assert r.status_code == 413
    assert client.post("/ai/chat", content=b"x" * 2_000_000, headers={**auth, "Content-Type": "application/json"}
                       ).status_code == 413


# ---------- chat limits ----------

def test_chat_message_length_limit(auth):
    assert client.post("/ai/chat", json={"message": "x" * 2001}, headers=auth).status_code == 422
    assert client.post("/ai/chat", json={"message": ""}, headers=auth).status_code == 422


def test_chat_returns_429_when_saturated(auth, monkeypatch):
    monkeypatch.setattr(chat, "_slots", asyncio.Semaphore(0))
    r = client.post("/ai/chat", json={"message": "hello"}, headers=auth)
    assert r.status_code == 429 and r.headers["retry-after"]


def test_chat_slots_are_four():
    assert chat.MAX_CONCURRENT_CHATS == 4


def test_chat_happy_path_releases_slot(auth, monkeypatch):
    async def fake_run_chat(*a, **k):
        return {"reply": "ok", "session_id": "s", "model": "mock:rules", "agent": "supervisor",
                "agents_used": [], "tools_used": [], "trace": [], "tokens_used": None}

    sem = asyncio.Semaphore(1)
    monkeypatch.setattr(chat, "run_chat", fake_run_chat)
    monkeypatch.setattr(chat, "_slots", sem)
    for _ in range(3):
        assert client.post("/ai/chat", json={"message": "hello"}, headers=auth).status_code == 200
    assert not sem.locked()
