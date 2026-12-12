# ai-service

FastAPI + LangGraph service. Runs fully offline by default (no paid APIs, no model download).

## Environment variables

| Variable | Default | Meaning |
|---|---|---|
| `LLM_PROVIDER` | `mock` | `mock` (deterministic templates, no LLM), `ollama`, `openai` |
| `EMBEDDING_PROVIDER` | `hash` | `hash` (local feature hashing, dim 256), `ollama`, `openai` |
| `OLLAMA_BASE_URL` / `OLLAMA_MODEL` / `OLLAMA_EMBED_MODEL` | `http://host.docker.internal:11434` / `llama3.2` / `nomic-embed-text` | Ollama settings |
| `OPENAI_API_KEY` / `OPENAI_MODEL` | empty / `gpt-4o-mini` | Optional and **paid**; only used when the provider is `openai` and the key is set |
| `QDRANT_HOST` / `QDRANT_PORT` | `localhost` / `6333` | Vector DB (collection `finance-docs`) |
| `KAFKA_BOOTSTRAP_SERVERS` | `localhost:29092` | Consumes `invoice.created`, publishes `invoice.analyzed` |
| `MCP_SERVER_URL` | `http://localhost:8020/mcp` | All agent data access goes through these MCP tools |
| `INTERNAL_TOKEN` | *(required)* | Sent as `X-Internal-Token` by callers and to the MCP server; every route except `GET /health` and `GET /ai/health` needs it. Startup fails if unset |
| `QDRANT_API_KEY` | empty | Sent to Qdrant as its api key |
| `CORS_ORIGINS` | `http://localhost:3000` | Comma separated allowed browser origins (no credentials) |
| `EMAIL_ALLOWED_DOMAINS` | `example.com,financeai.com` | The chat assistant only emails these recipient domains, and only when asked |

Any LLM error falls back to the deterministic template, so the service never depends on a model.
Changing `EMBEDDING_PROVIDER` changes the vector size; the collection is recreated and policies re-ingested at startup.

### Switching to Ollama (free, local)

```
ollama pull llama3.2 && ollama pull nomic-embed-text
LLM_PROVIDER=ollama EMBEDDING_PROVIDER=ollama
```

## The graph (`app/agents/supervisor.py`)

```
supervisor --> invoice | fraud | compliance | audit | reporting | reconciliation --> ... --> synthesize --> END
```

- `supervisor` plans an ordered list of agents (keyword routing; LLM routing with keyword fallback when a real LLM is configured). Greetings need no agents; unknown intents become policy Q&A via `rag_search`.
- Each agent node runs in plan order (a conditional edge picks the next one) and stores its finding in state.
- `synthesize` turns findings into the reply (LLM if available, otherwise a template).
- Agents only use MCP tools (`sql_query`, `rag_search`, `erp_lookup`, `calculate`, `send_email`) via `app/mcp_client.py`.
- Fraud and compliance scoring are pure functions (`score_fraud`, `check_compliance`) so they are unit-tested without MCP or a database.

## Other pieces

- `app/analysis.py`: fraud + compliance for one invoice, publishes `invoice.analyzed`.
- `app/kafka_consumer.py`: background thread; manual offset commit after each message is handled, exponential-backoff retries, dead-letter topic `invoice.created.DLT` (error in the `x-error` header). `invoice.analyzed` uses a deterministic `eventId` so replays are deduplicated by audit-service.
- `app/rag/pipeline.py` + `policies/*.md`: policy docs are chunked per numbered section and ingested at startup (idempotent ids).
- `app/extractors/invoice_extractor.py`: rule-based parser for txt / PDF / images (OCR via tesseract if present).

## Tests

```
docker build -q --target test -t fap-ai-service-test .
docker run --rm fap-ai-service-test
```

Dependencies are pinned in `requirements.txt` (lockfile); `pyproject.toml` keeps the loose constraints and metadata.


## Model setup (current default)
`make llm` (repo root) installs Ollama and pulls `qwen3.5:4b` + `nomic-embed-text`, then sets `LLM_PROVIDER=ollama`, `EMBEDDING_PROVIDER=ollama` in `.env`.
- Qwen3.5 on Ollama's MLX runner does not support structured output (`format`), so routing asks for JSON in the prompt and parses defensively; the client detects the HTTP 501 once and stops sending `format`.
- `think: false` is sent so the model does not spend tokens on hidden reasoning; `<think>` blocks are stripped if any appear.
- A circuit breaker (3 failures, 60 s) and a concurrency cap of 2 protect the single local GPU; if the model is unreachable every caller falls back to deterministic templates.
- Policy search keeps a second always-offline hash index (`finance-docs-hash`) used automatically when embeddings fail.
- `make llm-eval` compares routing accuracy: keywords alone vs model + keywords.
