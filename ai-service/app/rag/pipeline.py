import io
import hashlib
from app.config import settings


async def ingest_document(contents: bytes, filename: str, content_type: str) -> dict:
    text = _extract_text(contents, content_type)
    chunks = _chunk_text(text)

    try:
        from qdrant_client import QdrantClient, models
        from langchain_openai import OpenAIEmbeddings

        client = QdrantClient(host=settings.qdrant_host, port=settings.qdrant_port)
        embedder = OpenAIEmbeddings(api_key=settings.openai_api_key) if settings.openai_api_key else None

        _ensure_collection(client, settings.qdrant_collection)

        if embedder and chunks:
            vectors = await embedder.aembed_documents(chunks)
            points = [
                models.PointStruct(
                    id=int(hashlib.md5(f"{filename}:{i}".encode()).hexdigest()[:8], 16),
                    vector=v,
                    payload={"text": chunk, "filename": filename, "chunk_index": i},
                )
                for i, (chunk, v) in enumerate(zip(chunks, vectors))
            ]
            client.upsert(collection_name=settings.qdrant_collection, points=points)
    except Exception:
        pass

    return {"chunks": len(chunks), "collection": settings.qdrant_collection}


async def query_documents(query: str, collection: str, top_k: int) -> dict:
    try:
        from qdrant_client import QdrantClient
        from langchain_openai import OpenAIEmbeddings, ChatOpenAI
        from langchain_core.messages import HumanMessage

        client = QdrantClient(host=settings.qdrant_host, port=settings.qdrant_port)
        embedder = OpenAIEmbeddings(api_key=settings.openai_api_key)

        query_vec = await embedder.aembed_query(query)
        results = client.search(collection_name=collection, query_vector=query_vec, limit=top_k)

        sources = [{"text": r.payload.get("text", ""), "filename": r.payload.get("filename", ""), "score": r.score}
                   for r in results]
        context = "\n\n".join(s["text"] for s in sources)

        llm = ChatOpenAI(model=settings.openai_model, api_key=settings.openai_api_key, temperature=0.1)
        prompt = f"Answer based on these financial documents:\n\n{context}\n\nQuestion: {query}"
        resp = await llm.ainvoke([HumanMessage(content=prompt)])

        return {"answer": resp.content, "sources": sources}
    except Exception as e:
        return {"answer": f"RAG query failed: {str(e)}", "sources": []}


def _extract_text(contents: bytes, content_type: str) -> str:
    if "pdf" in content_type:
        try:
            import pdfplumber
            with pdfplumber.open(io.BytesIO(contents)) as pdf:
                return "\n".join(p.extract_text() or "" for p in pdf.pages)
        except Exception:
            return ""
    return contents.decode("utf-8", errors="ignore")


def _chunk_text(text: str, chunk_size: int = 500, overlap: int = 50) -> list[str]:
    words = text.split()
    chunks, i = [], 0
    while i < len(words):
        chunks.append(" ".join(words[i:i + chunk_size]))
        i += chunk_size - overlap
    return [c for c in chunks if c.strip()]


def _ensure_collection(client, name: str):
    from qdrant_client.models import VectorParams, Distance
    existing = {c.name for c in client.get_collections().collections}
    if name not in existing:
        client.create_collection(name, vectors_config=VectorParams(size=1536, distance=Distance.COSINE))
