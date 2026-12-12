"""Embedding providers. `hash` needs no network: deterministic feature hashing of words + bigrams."""
import hashlib
import math
import re

import httpx

from app.config import settings

HASH_DIM = 256
_TOKEN = re.compile(r"[a-z0-9]+")
_STOPWORDS = set("a an the of to in on for and or is are be by with at as it its this that who what which "
                 "must should may can do does any all from than then there if not no".split())


def _tokens(text: str) -> list[str]:
    text = re.sub(r"(?<=\d),(?=\d{3})", "", text.lower())  # 10,000 -> 10000
    out = []
    for t in _TOKEN.findall(text):
        if t in _STOPWORDS:
            continue
        for suffix in ("ing", "ed", "es", "s"):  # crude stemming: approves/approved/approval share "approv"
            if t.endswith(suffix) and len(t) - len(suffix) >= 4:
                t = t[: -len(suffix)]
                break
        out.append(t[:6])
    return out


def _hash_embed(text: str) -> list[float]:
    tokens = _tokens(text)
    features = tokens + [f"{a}_{b}" for a, b in zip(tokens, tokens[1:])]
    vec = [0.0] * HASH_DIM
    for f in features:
        h = int(hashlib.md5(f.encode()).hexdigest(), 16)
        sign = 1.0 if (h >> 64) & 1 else -1.0
        vec[h % HASH_DIM] += sign
    norm = math.sqrt(sum(v * v for v in vec)) or 1.0
    return [v / norm for v in vec]


BATCH = 32


def _doc_prefix(kind: str) -> str:
    """nomic-embed-text was trained with task prefixes; using them clearly improves retrieval."""
    if settings.embedding_provider == "ollama" and settings.ollama_embed_model.startswith("nomic-embed"):
        return "search_document: " if kind == "document" else "search_query: "
    return ""


def _ollama_embed_batch(texts: list[str]) -> list[list[float]]:
    r = httpx.post(
        f"{settings.ollama_base_url}/api/embed",
        json={"model": settings.ollama_embed_model, "input": texts, "keep_alive": settings.ollama_keep_alive},
        timeout=120,
    )
    r.raise_for_status()
    vectors = r.json()["embeddings"]
    if len(vectors) != len(texts):
        raise RuntimeError("embedding service returned a different number of vectors than texts")
    return vectors


def _openai_embed_batch(texts: list[str]) -> list[list[float]]:
    r = httpx.post(
        "https://api.openai.com/v1/embeddings",
        json={"model": settings.openai_embed_model, "input": texts},
        headers={"Authorization": f"Bearer {settings.openai_api_key}"},
        timeout=60,
    )
    r.raise_for_status()
    return [d["embedding"] for d in sorted(r.json()["data"], key=lambda d: d["index"])]


def _embed_many(texts: list[str], kind: str) -> list[list[float]]:
    """Raises on provider errors (callers decide how to report them)."""
    provider = settings.embedding_provider
    if provider == "ollama":
        prefix = _doc_prefix(kind)
        out: list[list[float]] = []
        for i in range(0, len(texts), BATCH):
            out += _ollama_embed_batch([prefix + t for t in texts[i:i + BATCH]])
        return out
    if provider == "openai" and settings.openai_api_key:
        out = []
        for i in range(0, len(texts), 64):
            out += _openai_embed_batch(texts[i:i + 64])
        return out
    return [_hash_embed(t) for t in texts]


def offline_embed(text: str) -> list[float]:
    """Dependency-free embedding used for the always-available fallback index."""
    return _hash_embed(text)


def embed_documents(texts: list[str]) -> list[list[float]]:
    return _embed_many(texts, "document")


def embed_query(text: str) -> list[float]:
    return _embed_many([text], "query")[0]


def embed(text: str) -> list[float]:
    """Single text, treated as a query."""
    return embed_query(text)


def embedding_label() -> str:
    p = settings.embedding_provider
    if p == "openai" and not settings.openai_api_key:
        return "hash"
    return p
