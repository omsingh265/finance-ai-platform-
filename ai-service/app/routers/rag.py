from fastapi import APIRouter, HTTPException, UploadFile, File
from pydantic import BaseModel
from typing import Optional
from app.config import settings
from app.rag.pipeline import ingest_document, query_documents

router = APIRouter(prefix="/ai", tags=["RAG"])


class QueryRequest(BaseModel):
    query: str
    top_k: int = 5
    collection: Optional[str] = None


class QueryResult(BaseModel):
    answer: str
    sources: list[dict]
    collection: str


@router.post("/rag/ingest")
async def ingest(file: UploadFile = File(...)):
    contents = await file.read()
    result = await ingest_document(contents, file.filename or "upload", file.content_type or "")
    return {"status": "ok", "chunks_stored": result["chunks"], "collection": result["collection"]}


@router.post("/rag/query", response_model=QueryResult)
async def query(req: QueryRequest):
    if not settings.openai_api_key:
        raise HTTPException(status_code=503, detail="OpenAI API key not configured")
    collection = req.collection or settings.qdrant_collection
    result = await query_documents(req.query, collection, req.top_k)
    return QueryResult(answer=result["answer"], sources=result["sources"], collection=collection)
