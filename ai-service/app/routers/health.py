import asyncio
import time

from fastapi import APIRouter

from app import kafka_consumer, mcp_client
from app.embeddings import embedding_label
from app.llm import model_name, ollama_status
from app.rag import pipeline

router = APIRouter(tags=["health"])


def _qdrant() -> str:
    try:
        pipeline.client().get_collections()
        return "ok"
    except Exception:
        return "unreachable"


async def _mcp() -> str:
    try:
        await mcp_client.list_tools()
        return "ok"
    except Exception:
        return "unreachable"


_CACHE_SECONDS = 5  # /health is unauthenticated: never let callers turn it into a probe amplifier
_cache: dict = {"at": 0.0, "body": None}


@router.get("/health")
@router.get("/ai/health")
async def health():
    if _cache["body"] is not None and time.monotonic() - _cache["at"] < _CACHE_SECONDS:
        return _cache["body"]
    body = await _compute()
    _cache.update(at=time.monotonic(), body=body)
    return body


async def _compute() -> dict:
    qdrant, mcp, ollama = await asyncio.gather(asyncio.to_thread(_qdrant), _mcp(), ollama_status())
    checks = {
        "qdrant": qdrant,
        "mcp": mcp,
        "kafka": "ok" if kafka_consumer.status["connected"] else "unreachable",
        "llm_provider": model_name(),
        "embedding_provider": embedding_label(),
        **ollama,  # ollama / llm_model / embedding_model, only when Ollama is configured
    }
    needs_ok = ("qdrant", "mcp", "kafka", *(k for k in ("ollama",) if k in checks))
    ready = all(v == "ready" for k, v in checks.items() if k in ("llm_model", "embedding_model"))
    degraded = any(checks[k] != "ok" for k in needs_ok) or not ready
    return {"status": "degraded" if degraded else "ok", "service": "ai-service", "checks": checks}
