"""LLM provider abstraction. `complete()` returns None whenever no model answer is available;
every caller must then fall back to a deterministic template so the demo works offline."""
import asyncio
import logging

import httpx

from app.config import settings

log = logging.getLogger(__name__)


def model_name() -> str:
    p = settings.llm_provider
    if p == "ollama":
        return f"ollama:{settings.ollama_model}"
    if p == "openai" and settings.openai_api_key:
        return f"openai:{settings.openai_model}"
    return "mock:rules"


def llm_enabled() -> bool:
    return not model_name().startswith("mock")


async def complete(system: str, user: str) -> str | None:
    provider = settings.llm_provider
    if provider == "ollama":
        call = _ollama
    elif provider == "openai" and settings.openai_api_key:
        call = _openai
    else:
        return None
    attempts = 1 + max(0, settings.llm_retries)
    for attempt in range(1, attempts + 1):
        try:
            # Hard ceiling on top of the httpx timeout so a stalled provider can never hang a request.
            async with asyncio.timeout(settings.llm_timeout_seconds + 5):
                return await call(system, user)
        except Exception as exc:  # any provider failure => retry, then deterministic fallback
            log.warning("LLM call failed (%s, attempt %d/%d): %s", provider, attempt, attempts, type(exc).__name__)
            if attempt < attempts:
                await asyncio.sleep(0.5 * attempt)
    return None


async def _ollama(system: str, user: str) -> str | None:
    payload = {
        "model": settings.ollama_model,
        "stream": False,
        "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
    }
    async with httpx.AsyncClient(timeout=settings.llm_timeout_seconds) as client:
        r = await client.post(f"{settings.ollama_base_url}/api/chat", json=payload)
        r.raise_for_status()
        return (r.json().get("message", {}).get("content") or "").strip() or None


async def _openai(system: str, user: str) -> str | None:
    payload = {
        "model": settings.openai_model,
        "temperature": 0.2,
        "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
    }
    headers = {"Authorization": f"Bearer {settings.openai_api_key}"}
    async with httpx.AsyncClient(timeout=settings.llm_timeout_seconds) as client:
        r = await client.post("https://api.openai.com/v1/chat/completions", json=payload, headers=headers)
        r.raise_for_status()
        return (r.json()["choices"][0]["message"]["content"] or "").strip() or None
