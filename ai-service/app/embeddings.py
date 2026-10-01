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


def _ollama_embed(text: str) -> list[float]:
    r = httpx.post(
        f"{settings.ollama_base_url}/api/embeddings",
        json={"model": settings.ollama_embed_model, "prompt": text},
        timeout=60,
    )
    r.raise_for_status()
    return r.json()["embedding"]


def _openai_embed(text: str) -> list[float]:
    r = httpx.post(
        "https://api.openai.com/v1/embeddings",
        json={"model": settings.openai_embed_model, "input": text},
        headers={"Authorization": f"Bearer {settings.openai_api_key}"},
        timeout=60,
    )
    r.raise_for_status()
    return r.json()["data"][0]["embedding"]


def embed(text: str) -> list[float]:
    """Raises on provider errors (callers decide how to report them)."""
    provider = settings.embedding_provider
    if provider == "ollama":
        return _ollama_embed(text)
    if provider == "openai" and settings.openai_api_key:
        return _openai_embed(text)
    return _hash_embed(text)


def embedding_label() -> str:
    p = settings.embedding_provider
    if p == "openai" and not settings.openai_api_key:
        return "hash"
    return p
