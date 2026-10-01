import asyncio
import logging

from fastapi import APIRouter, File, HTTPException, UploadFile
from pydantic import BaseModel, Field

from app.extractors.invoice_extractor import ExtractionError
from app.rag import pipeline
from app.uploads import MAX_RAG_BYTES, read_limited, sniff_kind

log = logging.getLogger(__name__)
router = APIRouter(prefix="/ai", tags=["RAG"])


class QueryRequest(BaseModel):
    query: str = Field(min_length=1, max_length=1000)
    top_k: int = Field(default=4, ge=1, le=20)


def _unavailable(exc: Exception) -> HTTPException:
    log.error("RAG backend error: %s", type(exc).__name__)
    return HTTPException(status_code=503, detail="Vector store or embedding provider unavailable")


@router.post("/rag/ingest")
async def ingest(file: UploadFile = File(...)):
    contents = await read_limited(file, MAX_RAG_BYTES)
    kind = sniff_kind(contents)
    if kind not in ("pdf", "text") or not contents:
        raise HTTPException(status_code=415, detail="Only PDF and plain-text/markdown documents can be ingested")
    try:
        result = await asyncio.wait_for(
            asyncio.to_thread(pipeline.ingest_document, contents, file.filename or "upload.txt", kind), 60)
    except TimeoutError as exc:
        raise HTTPException(status_code=504, detail="Ingestion took too long") from exc
    except pipeline.IngestRejected as exc:
        raise HTTPException(status_code=413, detail=str(exc)) from exc
    except ExtractionError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except Exception as exc:
        raise _unavailable(exc) from exc
    return {"status": "ok", "chunks_stored": result["chunks"], "collection": result["collection"]}


@router.post("/rag/search")
async def search(req: QueryRequest):
    try:
        return {"results": await asyncio.to_thread(pipeline.search, req.query, req.top_k)}
    except Exception as exc:
        raise _unavailable(exc) from exc


@router.post("/rag/query")
async def query(req: QueryRequest):
    try:
        return await pipeline.query_documents(req.query, req.top_k)
    except Exception as exc:
        raise _unavailable(exc) from exc
