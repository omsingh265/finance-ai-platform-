# Finance AI Platform

An event-driven **accounts-payable automation** demo: upload an invoice → it is parsed, reviewed by AI agents for fraud and policy compliance, approved by the right person, paid, audited and notified — all through Kafka-connected microservices.

**100% local and free.** No cloud, no paid APIs. The default "LLM" is a deterministic offline engine; you can optionally plug in a local Ollama model.

- 📐 **Architecture & learning guide:** [docs/HLD.html](docs/HLD.html) (open in a browser: diagrams, light/dark) · plain-text version: [docs/HLD.md](docs/HLD.md)
- 🧠 **Stack:** Java 21 + Spring Boot 3.3 · Kafka · PostgreSQL · Redis · MinIO · Qdrant · Python 3.12 + FastAPI + **LangGraph** · **MCP** tool server · React 18 + Vite + Tailwind

```
React UI → API Gateway → Auth · Vendor · Invoice · Payment · Audit · Notification · AI
                              └──────── Kafka event bus ────────┘
AI Service: LangGraph supervisor → Invoice · Fraud · Compliance · Audit · Reporting · Reconciliation agents
            → MCP server tools: SQL · OCR/extract · RAG search · Email · Calculator · ERP (mock)
```

## Prerequisites
Docker Desktop · Java 21 · Maven (or use `services/mvnw`) · Node 18+ · Python 3 (helper scripts) · `openssl` (secret generation).

## Quick start

```bash
make demo        # generate secrets → DB roles → build jars → Docker stack + Java services → demo data
make frontend    # in a second terminal → http://localhost:3000
```

Login: **admin@financeai.com** with the generated `ADMIN_PASSWORD` in `.env` (created by `make demo`; `grep ADMIN_ .env`).

Verify everything with one command: `make smoke` (end-to-end test through the gateway).

### Step by step (what `make demo` does)
```bash
make build       # mvn package (skip tests)
make up          # postgres, redis, kafka, minio, qdrant, kafka-ui, mcp-server, ai-service
make services    # the 7 Java services as local processes (logs in .run/logs/)
make seed        # vendors + 8 sample invoices uploaded through the API
make health      # check every component
```
Stop: `make services-stop && make down`.

## Demo script (5 minutes)
1. **Invoices** page — the seeded invoices already carry AI risk scores. Open the *Umbrella Logistics* one: flagged **HIGH** (suspended vendor, blocked in the ERP).
2. Open the *duplicate* Acme invoice: flagged `DUPLICATE_INVOICE`; it was rejected in the seed.
3. **Upload** `samples/invoices/acme_INV-2026-0051.txt` again → fields extracted automatically → a few seconds later the risk badge appears (event `invoice.created` → AI → `invoice.analyzed`).
4. Approve the **Initech** invoice (25,000 > 10,000, so only CFO/Admin can) → watch it go **APPROVED → PAID** with no further clicks (Acme and Globex invoices were already approved and paid by the seed).
5. Approve the **Shady Holdings** invoice (75,000) → payment **FAILS** (50,000 bank limit) → on **Payments** click *Retry* (override) → it completes.
6. **Audit** page: every step is there, immutable. **Notifications**: bell icon.
7. **Dashboard chat** — try: *"Review the riskiest pending invoice"*, *"Spend by vendor"*, *"Which approved invoices have no completed payment?"*, *"What is our approval threshold policy?"* — each answer shows which agent and MCP tools were used.

Useful UIs: Kafka UI http://localhost:8090 · MinIO console http://localhost:9011 (`MINIO_ACCESS_KEY` / `MINIO_SECRET_KEY` from `.env`) · AI API docs http://localhost:8010/docs · Swagger per Java service at `:808x/swagger-ui.html`.

## Using a real LLM (optional)
Default is `LLM_PROVIDER=mock`: routing and answers come from rules + tool results (fully offline). To get fluent answers with a **free local model**:
```bash
ollama pull llama3.2 && ollama pull nomic-embed-text
LLM_PROVIDER=ollama EMBEDDING_PROVIDER=ollama make up
```
`openai` is also supported (`OPENAI_API_KEY=…`) but costs money — it is never the default. Facts (scores, flags, numbers) always come from rules and SQL; the model only improves wording and routing.

## Production-readiness highlights
The repo went through an independent code review and the findings were fixed, not just documented (details: [docs/HLD.html](docs/HLD.html) sections 9 and 13).
- **Secrets:** generated per install into an untracked `.env`; nothing has a default in code or YAML; services and compose fail fast if one is missing.
- **Network:** every port is bound to `127.0.0.1`; services accept identity headers only with the shared `X-Internal-Token`; the gateway strips spoofed headers and rate-limits.
- **Auth:** typed access/refresh tokens, single-use rotating refresh tokens with reuse detection, login lockout, admin created from the environment.
- **Data:** least-privilege Postgres roles (per-service runtime roles, append-only audit, read-only role for the AI SQL tool), optimistic locking, indexes.
- **Messaging:** retry with backoff then dead-letter topics, manual-commit AI consumer, deterministic event ids, explicit topics (auto-create off).
- **AI safety:** bound SQL parameters, bounded results, fenced prompts, allow-listed email domains, upload limits.
- **Quality:** 632 unit tests + a 25-check end-to-end run (`make test`, `make smoke`), CI workflow in `.github/workflows/ci.yml`, pinned images and lockfiles.
Not done on purpose: transactional outbox, mutual TLS, metrics/tracing, Kubernetes (see HLD section 13).

## Ports
| Component | Port | | Component | Port |
|---|---|---|---|---|
| Frontend | 3000 | | Postgres | 5432 |
| API Gateway | 8080 | | Redis | 6381 |
| Auth / Vendor | 8081 / 8082 | | Kafka (host) | 29092 |
| Invoice / Payment | 8083 / 8084 | | MinIO API / console | 9010 / 9011 |
| Audit / Notification | 8085 / 8086 | | Qdrant | 6333 |
| AI service / MCP server | 8010 / 8020 | | Kafka UI | 8090 |

Host ports for Redis, MinIO, Kafka and the AI service are deliberately offset so they don't collide with other projects that commonly use 6379 / 9000 / 9092 / 8000.

## Project layout
```
services/      Java microservices (Maven multi-module): api-gateway, auth, vendor, invoice, payment, audit, notification
ai-service/    FastAPI + LangGraph supervisor/agents, RAG, extractor, policy docs (policies/)
mcp-server/    MCP tool server (sql, extract, rag, email, calculator, erp)
frontend/      React dashboard
infra/         docker-compose.yml, postgres init
scripts/       bootstrap-env.sh, bootstrap-db.sh, run-services.sh, seed_demo.py, smoke_e2e.py
.github/       CI workflow
samples/       sample invoice files used by the seed and tests
docs/          HLD.md (design + learning guide)
```

## Troubleshooting
- **On Linux** the MCP container reaches notification-service via the docker bridge; set `SERVER_ADDRESS=0.0.0.0` for that service (it is still protected by the internal token).
- **A Java service "port in use"** — `scripts/run-services.sh` refuses to start on a busy port rather than kill anything; find the owner with `lsof -nP -iTCP:<port> -sTCP:LISTEN`.
- **Risk badge never appears** — check `make health`; the AI path needs Kafka, `ai-service` and `mcp-server`. Logs: `docker logs fap-ai-service`.
- **First AI review after an ai-service restart can take up to ~45 s** (Kafka consumer-group rebalance); later ones are near-instant.
- **Clean slate** — `make services-stop && make down`, then `docker volume rm infra_postgres_data infra_kafka_data` (this deletes demo data) and `make demo` again.
