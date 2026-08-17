from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from app.routers import health, chat, extract, rag

app = FastAPI(
    title="Finance AI Service",
    description="LangGraph agents, RAG pipelines, and document extraction for Finance AI Platform",
    version="0.2.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(health.router)
app.include_router(chat.router)
app.include_router(extract.router)
app.include_router(rag.router)


@app.get("/")
def root():
    return {
        "service": "Finance AI Service",
        "version": "0.2.0",
        "endpoints": {
            "health": "GET /health",
            "chat": "POST /ai/chat",
            "extract_invoice": "POST /ai/extract/invoice",
            "rag_ingest": "POST /ai/rag/ingest",
            "rag_query": "POST /ai/rag/query",
            "docs": "GET /docs",
        }
    }
