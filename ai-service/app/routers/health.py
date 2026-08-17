from fastapi import APIRouter
from qdrant_client import QdrantClient
from app.config import settings

router = APIRouter(tags=["health"])


@router.get("/health")
def health():
    checks = {"api": "ok"}

    try:
        client = QdrantClient(host=settings.qdrant_host, port=settings.qdrant_port, timeout=2)
        client.get_collections()
        checks["qdrant"] = "ok"
    except Exception:
        checks["qdrant"] = "unreachable"

    checks["openai_key_set"] = bool(settings.openai_api_key)

    overall = "ok" if all(v in ("ok", True) for v in checks.values()) else "degraded"
    return {"status": overall, "service": "ai-service", "checks": checks}
