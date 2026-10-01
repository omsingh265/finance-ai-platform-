import importlib
import os

import pytest

from app import config
from app.tools import email_tool, extract_tool


@pytest.mark.parametrize("to", ["a@example.com", "Finance.Team@FinanceAI.com"])
def test_recipient_allowed(to):
    assert email_tool.check_recipient(to) is None


@pytest.mark.parametrize("to", ["a@evil.com", "a@example.com.evil.com", "a@sub.example.com", "a@example.com, b@evil.com",
                                "not-an-email", "a b@example.com", "a@example.com\nBcc: x@evil.com", "@example.com"])
def test_recipient_rejected(to):
    assert email_tool.check_recipient(to) is not None


def test_email_limits_and_no_network_on_reject(monkeypatch):
    monkeypatch.setattr(email_tool.httpx, "post", lambda *a, **k: pytest.fail("must not send"))
    assert "error" in email_tool.send_email("x@evil.com", "s", "b")
    assert "error" in email_tool.send_email("a@example.com", "s" * 201, "b")
    assert "error" in email_tool.send_email("a@example.com", "s", "b" * 5001)
    assert "error" in email_tool.send_email("a@example.com", "line1\nBcc: x", "b")


def test_email_sends_internal_token(monkeypatch):
    seen = {}

    class R:
        status_code = 201
        def json(self): return {"id": 7}

    def fake_post(url, json=None, headers=None, timeout=None):
        seen.update(url=url, headers=headers, timeout=timeout)
        return R()
    monkeypatch.setattr(email_tool.httpx, "post", fake_post)
    out = email_tool.send_email("a@example.com", "hi", "body")
    assert out["notification_id"] == 7
    assert seen["headers"]["X-Internal-Token"] == config.INTERNAL_TOKEN and seen["timeout"]


@pytest.mark.parametrize("key", ["2026/10/abc-inv.pdf", "a.txt", "dir/sub/file name.png"])
def test_object_key_ok(key):
    assert extract_tool.validate_object_key(key) is None


@pytest.mark.parametrize("key", ["", " ", "../etc/passwd", "a/../b", "/abs/key", "a//b", "./a", "a/.", "a\\b", "a\x00b",
                                 "a\nb", "x" * 513, " lead", None, 5])
def test_object_key_rejected(key):
    assert extract_tool.validate_object_key(key) is not None


def test_extract_rejects_bad_key_without_minio(monkeypatch):
    monkeypatch.setattr(extract_tool, "Minio", lambda *a, **k: pytest.fail("must not connect"))
    assert "error" in extract_tool.extract_invoice_document("../secret")


def test_config_fails_fast_without_secrets(monkeypatch):
    saved = dict(os.environ)
    try:
        monkeypatch.delenv("INTERNAL_TOKEN")
        with pytest.raises(RuntimeError, match="INTERNAL_TOKEN"):
            importlib.reload(config)
    finally:
        os.environ.clear()
        os.environ.update(saved)
        importlib.reload(config)
