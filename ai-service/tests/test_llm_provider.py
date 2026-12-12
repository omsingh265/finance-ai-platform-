"""The Ollama-backed LLM layer: request shape, structured-output fallback, breaker, concurrency, routing merge,
embedding batches/prefixes and readiness. A fake httpx transport stands in for Ollama (no model needed)."""
import asyncio
import json

import httpx
import pytest

from app import embeddings, llm
from app.agents import supervisor
from app.config import settings
from app.mcp_client import CircuitBreaker


def ollama_transport(handler):
    return httpx.MockTransport(handler)


@pytest.fixture(autouse=True)
def ollama_env(monkeypatch):
    monkeypatch.setattr(settings, "llm_provider", "ollama")
    monkeypatch.setattr(settings, "embedding_provider", "ollama")
    monkeypatch.setattr(settings, "ollama_model", "qwen3.5:4b")
    monkeypatch.setattr(settings, "ollama_embed_model", "nomic-embed-text")
    monkeypatch.setattr(settings, "llm_retries", 0)
    monkeypatch.setattr(llm, "breaker", CircuitBreaker(threshold=3, reset_seconds=60))
    monkeypatch.setattr(llm, "_structured_output_unsupported", False)


def install(monkeypatch, handler):
    monkeypatch.setattr(llm, "_client", lambda timeout: httpx.AsyncClient(timeout=timeout, transport=ollama_transport(handler)))


def chat_reply(content):
    return httpx.Response(200, json={"message": {"content": content}})


async def test_ollama_request_disables_thinking_and_bounds_generation(monkeypatch):
    seen = {}

    def handler(request):
        seen.update(json.loads(request.content), url=str(request.url))
        return chat_reply("hello")

    install(monkeypatch, handler)
    assert await llm.complete("sys", "user", max_tokens=77) == "hello"
    assert seen["url"].endswith("/api/chat")
    assert seen["model"] == "qwen3.5:4b" and seen["stream"] is False
    assert seen["think"] is False
    assert seen["options"]["num_predict"] == 77 and seen["options"]["temperature"] == settings.llm_temperature
    assert seen["keep_alive"] == settings.ollama_keep_alive
    assert [m["role"] for m in seen["messages"]] == ["system", "user"]
    assert "format" not in seen


async def test_hidden_reasoning_blocks_are_stripped(monkeypatch):
    install(monkeypatch, lambda r: chat_reply("<think>secret plan</think>\nThe answer is 42."))
    assert await llm.complete("s", "u") == "The answer is 42."


async def test_structured_output_501_falls_back_to_prompt_only_json_once(monkeypatch):
    calls = []

    def handler(request):
        body = json.loads(request.content)
        calls.append("format" in body)
        if "format" in body:
            return httpx.Response(501, json={"error": "structured output is unavailable"})
        return chat_reply('{"agents": ["fraud"]}')

    install(monkeypatch, handler)
    assert await llm.complete("s", "u", json_format="json") == '{"agents": ["fraud"]}'
    assert calls == [True, False]           # tried the schema, then retried without it
    await llm.complete("s", "u", json_format="json")
    assert calls == [True, False, False]    # remembered: no further format attempts
    assert llm.breaker.failures == 0        # a 501 for `format` is not an outage


async def test_failures_open_the_breaker_and_callers_fall_back_instantly(monkeypatch):
    attempts = []

    def handler(request):
        attempts.append(1)
        return httpx.Response(500)

    install(monkeypatch, handler)
    for _ in range(3):
        assert await llm.complete("s", "u") is None
    assert len(attempts) == 3 and not llm.breaker.allow()
    assert await llm.complete("s", "u") is None
    assert len(attempts) == 3               # breaker open: no HTTP call was made


async def test_breaker_recovers_after_the_cool_down(monkeypatch):
    now = [0.0]
    monkeypatch.setattr(llm, "breaker", CircuitBreaker(threshold=1, reset_seconds=60, clock=lambda: now[0]))
    state = {"up": False}
    install(monkeypatch, lambda r: chat_reply("fine") if state["up"] else httpx.Response(503))
    assert await llm.complete("s", "u") is None
    now[0] = 61.0
    state["up"] = True
    assert await llm.complete("s", "u") == "fine"
    assert llm.breaker.allow() and llm.breaker.failures == 0


async def test_concurrency_is_capped_for_a_single_local_gpu(monkeypatch):
    monkeypatch.setattr(settings, "llm_concurrency", 1)
    llm._semaphores.clear()
    running = {"now": 0, "max": 0}

    async def slow_call(system, user, json_format, max_tokens, budget):
        running["now"] += 1
        running["max"] = max(running["max"], running["now"])
        await asyncio.sleep(0.02)
        running["now"] -= 1
        return "ok"

    monkeypatch.setattr(llm, "_ollama", slow_call)
    results = await asyncio.gather(*[llm.complete("s", "u") for _ in range(4)])
    assert results == ["ok"] * 4 and running["max"] == 1


async def test_mock_and_keyless_openai_never_call_out(monkeypatch):
    def boom(request):
        raise AssertionError("no network call expected")

    install(monkeypatch, boom)
    monkeypatch.setattr(settings, "llm_provider", "mock")
    assert await llm.complete("s", "u") is None
    monkeypatch.setattr(settings, "llm_provider", "openai")
    monkeypatch.setattr(settings, "openai_api_key", "")
    assert await llm.complete("s", "u") is None
    assert llm.model_name() == "mock:rules"


@pytest.mark.parametrize("text,expected", [
    ('{"agents": ["a"]}', {"agents": ["a"]}),
    ('```json\n{"agents": []}\n```', {"agents": []}),
    ('Sure! {"agents": ["x"]} hope that helps', {"agents": ["x"]}),
    ("no json here", None), ("[1, 2]", None), ("", None), (None, None),
])
def test_parse_json_object_tolerates_model_chatter(text, expected):
    assert llm.parse_json_object(text) == expected


# ---------- routing ----------

@pytest.mark.parametrize("answer,expected", [
    ('{"agents": ["reconciliation"]}', ["reconciliation"]),
    ('{"agents": [{"name": "reporting"}]}', ["reporting"]),          # object-shaped items seen from a 4B model
    ('{"agents": ["Fraud", "bogus", "fraud", "audit"]}', ["fraud", "audit"]),
    ('{"agents": []}', None),
    ("I would use the fraud agent", ["fraud"]),                      # prose fallback
    (None, None),
])
async def test_llm_plan_parsing(monkeypatch, answer, expected):
    async def fake_complete(system, user, **kwargs):
        assert kwargs["json_format"] == supervisor.ROUTE_SCHEMA and kwargs["max_tokens"] <= 100
        return answer

    monkeypatch.setattr(supervisor, "complete", fake_complete)
    assert await supervisor.llm_plan("anything") == expected


def test_merge_plans_keeps_keyword_agents_first_and_caps_at_three():
    assert supervisor.merge_plans(["reporting"], None) == ["reporting"]
    assert supervisor.merge_plans([], ["fraud"]) == ["fraud"]
    assert supervisor.merge_plans(["fraud"], ["fraud", "audit"]) == ["fraud", "audit"]
    assert supervisor.merge_plans(["fraud", "compliance", "invoice"], ["audit"]) == ["fraud", "compliance", "invoice"]
    assert supervisor.merge_plans(["audit"], ["invoice", "reporting", "fraud"]) == ["audit", "invoice", "reporting"]


async def test_model_can_add_context_but_never_drop_a_keyword_agent(monkeypatch):
    async def fake_llm_plan(message):
        return ["invoice"]  # model forgot the fraud agent for a clearly fraud-related question

    monkeypatch.setattr(supervisor, "llm_plan", fake_llm_plan)
    out = await supervisor.supervisor_node({"message": "is this invoice suspicious?", "invoice_id": 7})
    assert out["plan"][0] == "fraud" and "invoice" in out["plan"]
    assert out["trace"][0]["detail"].startswith("Routed by llm+keywords")


# ---------- embeddings ----------

def test_ollama_embeddings_use_batches_and_nomic_task_prefixes(monkeypatch):
    requests = []

    def fake_post(url, json=None, timeout=None):
        requests.append((url, json))
        return httpx.Response(200, json={"embeddings": [[0.1, 0.2]] * len(json["input"])},
                              request=httpx.Request("POST", url))

    monkeypatch.setattr(embeddings.httpx, "post", fake_post)
    docs = embeddings.embed_documents([f"chunk {i}" for i in range(70)])
    assert len(docs) == 70 and [len(r[1]["input"]) for r in requests] == [32, 32, 6]   # batched, not one call per chunk
    assert all(r[0].endswith("/api/embed") for r in requests)
    assert requests[0][1]["input"][0] == "search_document: chunk 0"
    requests.clear()
    embeddings.embed_query("approval threshold")
    assert requests[0][1]["input"] == ["search_query: approval threshold"]


def test_mismatched_embedding_count_is_an_error(monkeypatch):
    monkeypatch.setattr(embeddings.httpx, "post", lambda url, json=None, timeout=None: httpx.Response(
        200, json={"embeddings": [[0.1]]}, request=httpx.Request("POST", url)))
    with pytest.raises(RuntimeError):
        embeddings.embed_documents(["a", "b"])


def test_hash_embeddings_stay_offline_and_unprefixed(monkeypatch):
    monkeypatch.setattr(settings, "embedding_provider", "hash")
    monkeypatch.setattr(embeddings.httpx, "post", lambda *a, **k: (_ for _ in ()).throw(AssertionError("offline")))
    vecs = embeddings.embed_documents(["approval threshold", "fraud indicators"])
    assert len(vecs) == 2 and len(vecs[0]) == embeddings.HASH_DIM


def test_other_nomic_free_models_get_no_prefix(monkeypatch):
    monkeypatch.setattr(settings, "ollama_embed_model", "bge-m3")
    assert embeddings._doc_prefix("document") == "" and embeddings._doc_prefix("query") == ""


# ---------- readiness ----------

async def test_ollama_status_reports_ready_models(monkeypatch):
    install(monkeypatch, lambda r: httpx.Response(200, json={"models": [{"name": "qwen3.5:4b"}, {"name": "nomic-embed-text:latest"}]}))
    assert await llm.ollama_status() == {"ollama": "ok", "llm_model": "ready", "embedding_model": "ready"}


async def test_ollama_status_flags_unpulled_models(monkeypatch):
    install(monkeypatch, lambda r: httpx.Response(200, json={"models": [{"name": "llama3.2:3b"}]}))
    assert await llm.ollama_status() == {"ollama": "ok", "llm_model": "not pulled", "embedding_model": "not pulled"}


async def test_ollama_status_when_server_is_down(monkeypatch):
    def down(request):
        raise httpx.ConnectError("refused")

    install(monkeypatch, down)
    assert await llm.ollama_status() == {"ollama": "unreachable"}


async def test_ollama_status_is_empty_when_ollama_is_not_used(monkeypatch):
    monkeypatch.setattr(settings, "llm_provider", "mock")
    monkeypatch.setattr(settings, "embedding_provider", "hash")
    assert await llm.ollama_status() == {}


async def test_warm_up_never_raises(monkeypatch):
    def down(request):
        raise httpx.ConnectError("refused")

    install(monkeypatch, down)
    await llm.warm_up()  # swallowed: a missing model must not stop the service from starting


# ---------- greetings ----------

@pytest.mark.parametrize("message", ["Hello, what can you do?", "hi", "Hey there!", "good morning team", "help",
                                     "what can you do", "Who are you?"])
async def test_small_talk_is_a_greeting_and_never_reaches_the_model(monkeypatch, message):
    async def must_not_route(_):
        raise AssertionError("greetings must not be sent to the routing model")

    monkeypatch.setattr(supervisor, "llm_plan", must_not_route)
    out = await supervisor.supervisor_node({"message": message, "invoice_id": None})
    assert out["plan"] == [] and out["trace"][0]["detail"].startswith("Greeting")


@pytest.mark.parametrize("message", ["hello, review invoice 5", "help me find fraud", "hi, what is the tax policy?"])
async def test_greeting_words_do_not_hide_a_real_question(monkeypatch, message):
    async def no_model(_):
        return None

    monkeypatch.setattr(supervisor, "llm_plan", no_model)
    out = await supervisor.supervisor_node({"message": message, "invoice_id": None})
    assert out["plan"], f"expected agents for: {message}"


# ---------- fraud agent portfolio mode (questions that name no invoice) ----------

from app.agents import fraud_agent  # noqa: E402


def test_portfolio_format_lists_risky_invoices_and_vendors():
    text = fraud_agent.format_portfolio(
        [{"id": 10, "invoice_number": "SH-001", "vendor_name": "Shady Holdings LLC", "total_amount": 75000,
          "currency": "USD", "status": "PENDING", "risk_score": 60, "risk_level": "HIGH"}],
        [{"vendor_name": "Shady Holdings LLC", "invoices": 1, "high": 1, "max_score": 60}])
    assert "#10 SH-001 Shady Holdings LLC, 75,000.00 USD [PENDING]: HIGH (60)" in text
    assert "Shady Holdings LLC: 1 invoice(s), 1 HIGH, highest score 60" in text


def test_portfolio_format_when_nothing_is_risky():
    assert "No open invoice" in fraud_agent.format_portfolio([], [])


async def test_fraud_agent_without_an_invoice_answers_at_portfolio_level(monkeypatch):
    seen = []

    async def fake_sql(query, *args, **kwargs):
        seen.append(query)
        return [{"id": 9, "invoice_number": "UL-9001", "vendor_name": "Umbrella Logistics", "total_amount": 8478,
                 "currency": "USD", "status": "PENDING", "risk_score": 60, "risk_level": "HIGH"}] \
            if "FROM invoice.invoices WHERE risk_level" in query else []

    monkeypatch.setattr(fraud_agent, "sql", fake_sql)
    out = await fraud_agent.run({"message": "which vendors look risky?", "invoice_id": None, "invoice_number": None})
    assert "Umbrella Logistics" in out["summary"] and len(seen) == 2


async def test_fraud_agent_still_reports_a_missing_named_invoice(monkeypatch):
    async def not_found(state):
        return None

    monkeypatch.setattr(fraud_agent, "resolve_invoice", not_found)
    out = await fraud_agent.run({"message": "is invoice 999 suspicious?", "invoice_id": 999, "invoice_number": None})
    assert "could not find invoice 999" in out["summary"]
