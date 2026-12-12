"""LLM provider abstraction. `complete()` returns None whenever no model answer is available;
every caller must then fall back to a deterministic template so the service keeps working with no model at all.

Providers: ollama (free, local, default for this project) | openai (paid, opt-in) | mock (no model).
Facts such as risk scores and numbers never come from here: the model only routes, phrases and summarises."""
import asyncio
import json
import logging
import re

import httpx

from app.config import settings
from app.mcp_client import CircuitBreaker

log = logging.getLogger(__name__)

# Some Ollama runners (e.g. the MLX runner serving Qwen3.5) answer HTTP 501 "structured output is unavailable".
# We detect that once and stop sending `format`; the prompts already ask for JSON and callers parse defensively.
_structured_output_unsupported = False

breaker = CircuitBreaker(threshold=settings.llm_breaker_threshold, reset_seconds=settings.llm_breaker_reset_seconds)
_THINK_BLOCK = re.compile(r"<think>.*?</think>", re.S | re.I)
_semaphores: dict[int, asyncio.Semaphore] = {}


def model_name() -> str:
    p = settings.llm_provider
    if p == "ollama":
        return f"ollama:{settings.ollama_model}"
    if p == "openai" and settings.openai_api_key:
        return f"openai:{settings.openai_model}"
    return "mock:rules"


def llm_enabled() -> bool:
    return not model_name().startswith("mock")


def _semaphore() -> asyncio.Semaphore:
    """One local GPU: at most `llm_concurrency` generations at a time (the rest wait their turn)."""
    loop_id = id(asyncio.get_running_loop())
    if loop_id not in _semaphores:
        _semaphores.clear()  # a different event loop (tests) invalidates the old semaphore
        _semaphores[loop_id] = asyncio.Semaphore(max(1, settings.llm_concurrency))
    return _semaphores[loop_id]


def _client(timeout: float) -> httpx.AsyncClient:  # separate function so tests can inject a transport
    return httpx.AsyncClient(timeout=timeout)


def clean(text: str | None) -> str | None:
    """Drop hidden-reasoning blocks some models emit even when thinking is switched off."""
    if not text:
        return None
    return _THINK_BLOCK.sub("", text).strip() or None


async def complete(system: str, user: str, *, json_format: dict | str | None = None,
                   max_tokens: int = 400, timeout: float | None = None) -> str | None:
    """`json_format`: a JSON schema dict (or "json") makes the model answer with valid JSON only.
    `timeout`: seconds for one attempt (defaults to llm_timeout_seconds)."""
    provider = settings.llm_provider
    if provider == "ollama":
        call = _ollama
    elif provider == "openai" and settings.openai_api_key:
        call = _openai
    else:
        return None
    if not breaker.allow():
        log.info("LLM circuit breaker open; using fallback for %.0fs", breaker.retry_in())
        return None

    budget = timeout or settings.llm_timeout_seconds
    attempts = 1 + max(0, settings.llm_retries)
    async with _semaphore():
        for attempt in range(1, attempts + 1):
            try:
                # Hard ceiling on top of the httpx timeout so a stalled provider can never hang a request.
                async with asyncio.timeout(budget + 5):
                    answer = await call(system, user, json_format, max_tokens, budget)
                breaker.success()
                return clean(answer)
            except Exception as exc:  # any provider failure => retry, then deterministic fallback
                log.warning("LLM call failed (%s, attempt %d/%d): %s", provider, attempt, attempts, type(exc).__name__)
                if attempt < attempts:
                    await asyncio.sleep(0.5 * attempt)
    breaker.failure()
    return None


async def _ollama(system: str, user: str, json_format, max_tokens: int, budget: float) -> str | None:
    payload = {
        "model": settings.ollama_model,
        "stream": False,
        "think": False,  # Qwen/Gemma "thinking" models would otherwise spend most tokens on hidden reasoning
        "keep_alive": settings.ollama_keep_alive,
        "options": {"temperature": settings.llm_temperature, "num_ctx": settings.ollama_num_ctx,
                    "num_predict": max_tokens},
        "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
    }
    global _structured_output_unsupported
    if json_format and not _structured_output_unsupported:
        payload["format"] = json_format
    async with _client(budget) as client:
        r = await client.post(f"{settings.ollama_base_url}/api/chat", json=payload)
        if r.status_code == 501 and "format" in payload:
            _structured_output_unsupported = True
            log.info("Ollama model %s has no structured output; continuing with prompt-only JSON", settings.ollama_model)
            payload.pop("format")
            r = await client.post(f"{settings.ollama_base_url}/api/chat", json=payload)
        r.raise_for_status()
        return (r.json().get("message", {}).get("content") or "").strip() or None


async def _openai(system: str, user: str, json_format, max_tokens: int, budget: float) -> str | None:
    payload = {
        "model": settings.openai_model,
        "temperature": settings.llm_temperature,
        "max_tokens": max_tokens,
        "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
    }
    if json_format:
        payload["response_format"] = {"type": "json_object"}
    headers = {"Authorization": f"Bearer {settings.openai_api_key}"}
    async with _client(budget) as client:
        r = await client.post("https://api.openai.com/v1/chat/completions", json=payload, headers=headers)
        r.raise_for_status()
        return (r.json()["choices"][0]["message"]["content"] or "").strip() or None


def parse_json_object(text: str | None) -> dict | None:
    """Best-effort: the model was asked for JSON, but tolerate a code fence or surrounding words."""
    if not text:
        return None
    try:
        data = json.loads(text)
    except ValueError:
        start, end = text.find("{"), text.rfind("}")
        if start < 0 or end <= start:
            return None
        try:
            data = json.loads(text[start:end + 1])
        except ValueError:
            return None
    return data if isinstance(data, dict) else None


# ---------- readiness & warm-up (Ollama only) ----------

def _tag_present(wanted: str, installed: list[str]) -> bool:
    return any(n == wanted or (":" not in wanted and n.split(":")[0] == wanted) for n in installed)


async def ollama_status() -> dict:
    """Is the Ollama server reachable and are the configured models pulled? Never raises."""
    if settings.llm_provider != "ollama" and settings.embedding_provider != "ollama":
        return {}
    try:
        async with _client(3) as client:
            r = await client.get(f"{settings.ollama_base_url}/api/tags")
            r.raise_for_status()
        installed = [m.get("name", "") for m in r.json().get("models", [])]
    except Exception:
        return {"ollama": "unreachable"}
    out = {"ollama": "ok"}
    if settings.llm_provider == "ollama":
        out["llm_model"] = "ready" if _tag_present(settings.ollama_model, installed) else "not pulled"
    if settings.embedding_provider == "ollama":
        out["embedding_model"] = "ready" if _tag_present(settings.ollama_embed_model, installed) else "not pulled"
    return out


async def warm_up() -> None:
    """Load the model into memory in the background so the first user request does not pay the cold start."""
    if settings.llm_provider != "ollama" or not settings.llm_warmup:
        return
    try:
        async with _client(180) as client:
            r = await client.post(f"{settings.ollama_base_url}/api/generate",
                                  json={"model": settings.ollama_model, "prompt": "", "stream": False,
                                        "keep_alive": settings.ollama_keep_alive})
            r.raise_for_status()
        log.info("Ollama model %s warmed up", settings.ollama_model)
    except Exception as exc:
        log.warning("Ollama warm-up skipped (%s)", type(exc).__name__)
