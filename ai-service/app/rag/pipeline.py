"""RAG over Qdrant: chunk -> embed -> upsert (idempotent) -> search -> answer."""
import asyncio
import hashlib
import logging
import re
import uuid
import warnings
from pathlib import Path

from qdrant_client import QdrantClient
from qdrant_client.models import Distance, PointStruct, VectorParams

from app.config import settings
from app.embeddings import embed_documents, embed_query, offline_embed
from app.llm import complete
from app.llm_safety import DATA_NOTICE, fence
from app.uploads import safe_filename

log = logging.getLogger(__name__)

_HEADING = re.compile(r"^##\s+(\d+)\.\s+(.*)$")
_TITLE = re.compile(r"^#\s+([A-Z0-9-]+):\s*(.*)$")
_NAMESPACE = uuid.UUID("6f1c1d1e-2b7a-4c53-9a43-3c1d4f8a9e10")


MAX_UPLOAD_CHUNKS = 200


class IngestRejected(ValueError):
    """The uploaded document cannot be ingested (too many chunks, unreadable ...)."""


warnings.filterwarnings("ignore", message="Api key is used with an insecure connection")


def client() -> QdrantClient:
    # https=False is explicit: qdrant-client silently switches to TLS when an api_key is set, but our Qdrant is plain HTTP
    # on the private compose network.
    return QdrantClient(host=settings.qdrant_host, port=settings.qdrant_port, timeout=10, https=False,
                        api_key=settings.qdrant_api_key or None, check_compatibility=False)


# ---------- chunking ----------

def chunk_markdown(text: str, filename: str) -> list[dict]:
    """Policy markdown: one chunk per numbered `## N. Title` section, source 'DOC-ID §N'."""
    doc_id = filename
    sections: list[dict] = []
    current: dict | None = None
    for line in text.splitlines():
        title = _TITLE.match(line)
        if title:
            doc_id = title.group(1)
            continue
        h = _HEADING.match(line)
        if h:
            current = {"source": f"{doc_id} §{h.group(1)}", "lines": [f"{h.group(2)}."]}
            sections.append(current)
        elif current is not None and line.strip():
            current["lines"].append(line.strip())
    if not sections:
        return chunk_paragraphs(text, filename)
    return [{"source": s["source"], "text": " ".join(s["lines"])} for s in sections]


def chunk_paragraphs(text: str, source: str, max_chars: int = 800) -> list[dict]:
    """Generic text: pack paragraphs into chunks of roughly max_chars."""
    chunks, buf = [], ""
    for para in re.split(r"\n\s*\n", text):
        para = " ".join(para.split())
        if not para:
            continue
        if buf and len(buf) + len(para) > max_chars:
            chunks.append(buf)
            buf = ""
        buf = f"{buf} {para}".strip()
    if buf:
        chunks.append(buf)
    return [{"source": f"{source} #{i + 1}", "text": c} for i, c in enumerate(chunks)]


def _read_text(contents: bytes, kind: str) -> str:
    if kind == "pdf":
        from app.extractors.invoice_extractor import pdf_text

        return pdf_text(contents, separator="\n\n")
    return contents.decode("utf-8", errors="replace")


# ---------- collection + ingestion ----------

def fallback_collection() -> str:
    """Second, always-offline index (hash embeddings) so policy search still works when the embedding model is down."""
    return f"{settings.qdrant_collection}-hash"


def ensure_collection(qdrant: QdrantClient, dim: int, name: str | None = None) -> None:
    name = name or settings.qdrant_collection
    if qdrant.collection_exists(name):
        vectors = qdrant.get_collection(name).config.params.vectors
        existing = getattr(vectors, "size", None)
        if existing == dim:
            return
        log.warning("Collection %s has vector size %s, need %s - recreating", name, existing, dim)
        qdrant.delete_collection(name)
    qdrant.create_collection(name, vectors_config=VectorParams(size=dim, distance=Distance.COSINE))
    log.info("Created Qdrant collection %s (dim=%d)", name, dim)


def ingest_chunks(chunks: list[dict], file_label: str, id_prefix: str = "") -> dict:
    """Embed and upsert. Point ids are uuid5(id_prefix + source:chunk) so re-ingesting the same thing overwrites.
    `file_label` is stored in the payload (`policy:<file>` for built-in policies, `upload:<hash>:<file>` for uploads)."""
    if not chunks:
        return {"chunks": 0, "collection": settings.qdrant_collection}
    qdrant = client()

    def upsert(collection: str, vectors: list[list[float]]) -> int:
        ensure_collection(qdrant, len(vectors[0]), collection)
        points = [
            PointStruct(
                id=str(uuid.uuid5(_NAMESPACE, f"{id_prefix}{c['source']}:{i}")),
                vector=v,
                payload={"text": c["text"], "source": c["source"], "file": file_label},
            )
            for i, (c, v) in enumerate(zip(chunks, vectors))
        ]
        qdrant.upsert(collection, points=points)
        return len(points)

    texts = [c["text"] for c in chunks]
    if settings.embedding_provider != "hash":
        # Offline index first: it must exist even if the embedding model is unreachable right now.
        upsert(fallback_collection(), [offline_embed(t) for t in texts])
    count = upsert(settings.qdrant_collection, embed_documents(texts))
    log.info("Ingested %d chunks from %s", count, file_label)
    return {"chunks": count, "collection": settings.qdrant_collection}


def ingest_document(contents: bytes, filename: str, kind: str = "text") -> dict:
    """User upload. Every chunk is stored under `upload:<sha256[:12]>:<filename>`, whatever the document's own
    headings say, so an upload can never overwrite or impersonate the built-in `policy:` points."""
    digest = hashlib.sha256(contents).hexdigest()[:12]
    name = safe_filename(filename, "upload.txt")
    origin = f"upload:{digest}:{name}"
    text = _read_text(contents, kind)
    chunks = [{"source": f"{origin} #{i + 1}", "text": c["text"]}
              for i, c in enumerate(chunk_paragraphs(text, origin))]
    if len(chunks) > MAX_UPLOAD_CHUNKS:
        raise IngestRejected(f"document too large: {len(chunks)} chunks (max {MAX_UPLOAD_CHUNKS})")
    return ingest_chunks(chunks, origin, id_prefix=f"{origin}|")


def ingest_policies() -> int:
    total = 0
    for path in sorted(Path(settings.policies_dir).glob("*.md")):
        chunks = chunk_markdown(path.read_text(encoding="utf-8", errors="replace"), path.name)
        total += ingest_chunks(chunks, f"policy:{path.name}")["chunks"]
    return total


# ---------- retrieval ----------

def _query(qdrant: QdrantClient, collection: str, vector: list[float], top_k: int) -> list[dict]:
    if not qdrant.collection_exists(collection):
        return []
    res = qdrant.query_points(collection, query=vector, limit=top_k, with_payload=True)
    return [
        {"text": p.payload["text"], "source": p.payload["source"], "score": round(p.score, 4)}
        for p in res.points
    ]


def search(query: str, top_k: int = 4) -> list[dict]:
    qdrant = client()
    try:
        return _query(qdrant, settings.qdrant_collection, embed_query(query), top_k)
    except Exception as exc:
        if settings.embedding_provider == "hash":
            raise
        log.warning("Embedding provider failed (%s); searching the offline index instead", type(exc).__name__)
        return _query(qdrant, fallback_collection(), offline_embed(query), top_k)


def extractive_answer(hits: list[dict]) -> str:
    if not hits:
        return "No relevant policy text was found. Try ingesting documents first."
    lines = ["Relevant policy guidance:"]
    lines += [f"- {h['text']} [{h['source']}]" for h in hits[:3]]
    return "\n".join(lines)


async def query_documents(query: str, top_k: int = 4) -> dict:
    hits = await asyncio.to_thread(search, query, top_k)
    answer = None
    if hits:
        context = [{"source": h["source"], "text": h["text"]} for h in hits]
        answer = await complete(
            "You answer finance policy questions using ONLY the provided context. "
            "Be concise and cite sources in square brackets. " + DATA_NOTICE,
            fence({"context": context, "question": query}),
            max_tokens=300,
        )
    return {
        "answer": answer or extractive_answer(hits),
        "sources": hits,
        "collection": settings.qdrant_collection,
    }
