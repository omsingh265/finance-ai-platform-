import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app import kafka_consumer, llm, mcp_client
from app.config import settings
from app.observability import CorrelationIdMiddleware, configure_logging
from app.rag import pipeline
from app.routers import analyze, chat, extract, health, meta, rag
from app.security import InternalTokenMiddleware, require_internal_token, validate_startup
from app.uploads import BodyLimitMiddleware

configure_logging()
log = logging.getLogger(__name__)


async def ingest_policies_with_retry(attempts: int = 10) -> None:
    """Qdrant may still be warming up: retry in the background, never block or crash startup."""
    for attempt in range(1, attempts + 1):
        try:
            count = await asyncio.to_thread(pipeline.ingest_policies)
            log.info("Policy ingestion done (%d chunks)", count)
            return
        except Exception as exc:
            log.warning("Policy ingestion attempt %d/%d failed: %s", attempt, attempts, type(exc).__name__)
            await asyncio.sleep(min(5 * attempt, 30))
    log.error("Policy ingestion gave up; POST /ai/rag/ingest can be used manually")


@asynccontextmanager
async def lifespan(app: FastAPI):
    validate_startup()  # fail fast: no INTERNAL_TOKEN, no service
    ingest_task = asyncio.create_task(ingest_policies_with_retry())
    warmup_task = asyncio.create_task(llm.warm_up())  # load the model now, not on the first user request
    kafka_consumer.start(asyncio.get_running_loop())
    yield
    ingest_task.cancel()
    warmup_task.cancel()
    await asyncio.to_thread(kafka_consumer.stop)  # commits pending offsets, closes consumer + producer
    await mcp_client.close()


# API docs are disabled: /docs and /openapi.json would be unauthenticated.
app = FastAPI(
    title="Finance AI Service",
    version="0.4.0",
    lifespan=lifespan,
    docs_url=None, redoc_url=None, openapi_url=None,
)
# Middleware order (last added runs first): correlation id -> CORS -> token check -> body size limit -> routes.
app.add_middleware(BodyLimitMiddleware)
app.add_middleware(InternalTokenMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type", "X-Internal-Token", "X-Correlation-Id"],
    expose_headers=["X-Correlation-Id"],
)
app.add_middleware(CorrelationIdMiddleware)

app.include_router(health.router)  # the only unauthenticated routes: GET /health, GET /ai/health (see InternalTokenMiddleware)
_protected = [Depends(require_internal_token)]  # defence in depth next to the middleware
for r in (chat.router, extract.router, rag.router, analyze.router, meta.router):
    app.include_router(r, dependencies=_protected)


@app.get("/", dependencies=_protected)
def root():
    return {"service": "Finance AI Service", "version": "0.4.0"}
