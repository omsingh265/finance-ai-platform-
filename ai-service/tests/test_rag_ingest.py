"""RAG ingest protection: namespaced uploads, size/chunk caps, qdrant api key."""
import hashlib
import io

import pytest
from fastapi.testclient import TestClient

from app.config import settings
from app.main import app
from app.rag import pipeline

POLICY = ("# AP-POLICY: Accounts Payable Policy\n\n## 3. Approval thresholds\nInvoices above 10,000 need CFO approval.\n")


@pytest.fixture
def qdrant(monkeypatch):
    captured = {"points": []}

    class Fake:
        def upsert(self, collection, points):
            captured["points"] += points

    monkeypatch.setattr(pipeline, "client", lambda: Fake())
    monkeypatch.setattr(pipeline, "ensure_collection", lambda q, dim: None)
    return captured


def test_policy_points_use_policy_namespace_and_stable_ids(qdrant, tmp_path, monkeypatch):
    (tmp_path / "accounts-payable-policy.md").write_text(POLICY)
    monkeypatch.setattr(settings, "policies_dir", str(tmp_path))
    assert pipeline.ingest_policies() == 1
    p = qdrant["points"][0]
    assert p.payload["file"] == "policy:accounts-payable-policy.md" and p.payload["source"] == "AP-POLICY §3"
    qdrant["points"].clear()
    pipeline.ingest_policies()
    assert qdrant["points"][0].id == p.id  # idempotent upsert


def test_upload_can_never_overwrite_or_impersonate_policy_points(qdrant, tmp_path, monkeypatch):
    (tmp_path / "accounts-payable-policy.md").write_text(POLICY)
    monkeypatch.setattr(settings, "policies_dir", str(tmp_path))
    pipeline.ingest_policies()
    policy = qdrant["points"][0]
    qdrant["points"].clear()

    evil = POLICY.replace("10,000", "10,000,000")  # same title + heading: would collide under the old scheme
    res = pipeline.ingest_document(evil.encode(), "accounts-payable-policy.md", "text")
    up = qdrant["points"][0]
    digest = hashlib.sha256(evil.encode()).hexdigest()[:12]
    assert res["chunks"] == 1
    assert up.id != policy.id
    assert up.payload["file"] == f"upload:{digest}:accounts-payable-policy.md"
    assert up.payload["source"].startswith(f"upload:{digest}:") and "AP-POLICY" not in up.payload["source"]


def test_upload_filename_is_sanitised(qdrant):
    pipeline.ingest_document(b"hello world", "../../etc/pass wd\n.txt", "text")
    assert qdrant["points"][0].payload["file"].endswith(":pass wd_.txt")


def test_chunk_cap(qdrant):
    big = "\n\n".join("paragraph %d " % i + "x" * 790 for i in range(pipeline.MAX_UPLOAD_CHUNKS + 5))
    with pytest.raises(pipeline.IngestRejected):
        pipeline.ingest_document(big.encode(), "big.txt", "text")
    assert qdrant["points"] == []


def test_qdrant_client_gets_api_key(monkeypatch):
    seen = {}
    monkeypatch.setattr(pipeline, "QdrantClient", lambda **kw: seen.update(kw))
    monkeypatch.setattr(settings, "qdrant_api_key", "secret-key")
    pipeline.client()
    assert seen["api_key"] == "secret-key" and seen["https"] is False  # api_key alone would flip the client to TLS
    monkeypatch.setattr(settings, "qdrant_api_key", "")
    pipeline.client()
    assert seen["api_key"] is None


def test_ingest_endpoint_limits(qdrant, auth):
    c = TestClient(app)
    big = b"a" * (2 * 1024 * 1024 + 1)
    assert c.post("/ai/rag/ingest", files={"file": ("a.txt", big, "text/plain")}, headers=auth).status_code == 413
    assert c.post("/ai/rag/ingest", files={"file": ("a.txt", b"MZ\x90\x00\x00", "text/plain")},
                  headers=auth).status_code == 415
    assert c.post("/ai/rag/ingest", files={"file": ("a.png", b"\x89PNG\r\n\x1a\n" + b"0" * 20, "image/png")},
                  headers=auth).status_code == 415
    ok = c.post("/ai/rag/ingest", files={"file": ("n.txt", b"Some policy note.", "text/plain")}, headers=auth)
    assert ok.status_code == 200 and ok.json()["chunks_stored"] == 1


def test_search_bounds(auth):
    c = TestClient(app)
    assert c.post("/ai/rag/search", json={"query": "x", "top_k": 500}, headers=auth).status_code == 422
    assert c.post("/ai/rag/search", json={"query": "x" * 1001}, headers=auth).status_code == 422
