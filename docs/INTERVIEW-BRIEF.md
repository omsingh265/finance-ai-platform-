# Finance AI Platform: project brief (read this first)

> Short version. The complete end-to-end walkthrough is in [INTERVIEW-GUIDE.md](INTERVIEW-GUIDE.md) (also rendered as `INTERVIEW-GUIDE.html`).

A personal, local-only project: an **event-driven accounts-payable automation platform** with an **AI review layer**. Payments, ERP and email are simulated; nothing is deployed. Everything below describes the code as built and tested.

## 30-second pitch
An invoice is uploaded, its fields are extracted, and a set of AI agents automatically reviews it for fraud and policy compliance. A person with the right role approves it, a payment is made against a simulated bank, every step lands in an immutable audit log, and users are notified. Seven Spring Boot microservices talk through Kafka; a Python service runs a LangGraph supervisor with six agents that reach data only through an MCP tool server. Risk scores come from explainable rules; a small open-source model (Qwen3.5 4B via Ollama) only routes questions and phrases answers.

## Tech stack
- **Backend:** Java 21, Spring Boot 3.3 (7 services: api-gateway, auth, vendor, invoice, payment, audit, notification), Spring Cloud Gateway, JPA + Flyway.
- **Messaging and data:** Kafka (KRaft, 8 topics each with a dead-letter twin), PostgreSQL (one schema per service), Redis (refresh tokens, rate limits), MinIO (invoice files), Qdrant (policy vectors).
- **AI:** Python 3.12, FastAPI, LangGraph, an MCP server (FastMCP, 6 tools), RAG over 3 policy documents, Ollama (Qwen3.5 4B chat, nomic-embed-text embeddings).
- **Frontend:** React 18, TypeScript, Vite, Tailwind, react-query; light/dark design system, SVG charts.
- **Ops:** Docker Compose, Makefile, GitHub Actions CI, secrets generated into an untracked `.env`.

## Architecture and the invoice lifecycle
```
React → API Gateway (JWT, rate limit) → auth | vendor | invoice | payment | audit | notification | ai-service
                         services talk through Kafka;  ai-service → MCP server → Postgres / MinIO / services
```
1. **Upload:** invoice-service stores the file in MinIO, calls `POST /ai/extract/invoice` (rule-based parsing, model only fills gaps), saves the invoice as PENDING and publishes `invoice.created` after the DB commit.
2. **Automatic AI review:** ai-service's Kafka consumer picks up `invoice.created`, runs the fraud and compliance agents (reading data via MCP tools), and publishes `invoice.analyzed`. invoice-service stores score, flags and summary. Invoice creation never waits on the AI.
3. **Approval:** roles Admin, Finance Manager or CFO may approve or reject; totals above 10,000 need CFO or Admin. State machine: PENDING → APPROVED or REJECTED; APPROVED → PAID only through `payment.completed`.
4. **Payment:** payment-service consumes `invoice.status_changed` (APPROVED only), applies a simulated bank rule (amounts above 50,000 fail, a CFO or Admin can override), and publishes `payment.completed` or `payment.failed`. invoice-service marks the invoice PAID.
5. **Audit and notifications:** audit-service records every event in an append-only table (a database trigger blocks UPDATE and DELETE); notification-service turns events into in-app notifications and simulated emails.

## Event design
One JSON envelope for every topic: `{eventId, eventType, occurredAt, actor, entityType, entityId, data}`. Topics: `vendor.created|updated|deleted`, `invoice.created`, `invoice.analyzed`, `invoice.status_changed`, `payment.completed|failed`.
- Choreography, not orchestration: services react to events; adding a consumer never changes a producer.
- Publish **after commit**, so consumers never see data that later rolls back.
- **Idempotent consumers:** audit `UNIQUE(event_id)`, payment `UNIQUE(invoice_id)`, invoice state checks.
- **Retry with backoff, then a dead-letter topic** (`<topic>.DLT`); malformed messages go straight to the DLT. The AI consumer commits offsets manually only after finishing a message.
- **Optimistic locking** (`@Version`) on invoices and payments: concurrent approve vs reject or two payment retries give exactly one success and one 409.
- **Transactional outbox** in invoice, payment and vendor services: the event row is written in the same transaction as the data and a relay publishes it at-least-once (`SKIP LOCKED`, ordered, stops on first failure). Drilled by stopping Kafka mid-flow: nothing lost, payment and AI review completed after recovery.

## AI design
- **Supervisor (LangGraph):** builds a plan of up to 3 agents, runs them in order, then synthesises one answer. Agents: invoice, fraud, compliance, audit, reporting, reconciliation.
- **Routing = keyword rules ∪ model suggestion** (keyword agents first, model can add but not remove). On 23 labelled questions: 23/23 correct versus 20/23 for keywords alone; routing takes about 0.8 s.
- **Facts from rules and SQL, prose from the model.** Fraud score is a capped sum of rule points (duplicate invoice +40, suspended vendor +35, amount outlier +25/+35, blocked in ERP +25, unknown vendor +20, due before issue +20, round amount +10, not in ERP +10); level LOW below 30, MEDIUM 30-59, HIGH 60+. Compliance checks tax mismatch, currencies, payment terms, the 10,000 CFO threshold and the 50,000 payment limit, with policy citations from RAG. A model-written summary is accepted only if it still contains every rule code; otherwise a template is used.
- **MCP as the tool boundary:** six tools (`sql_query`, `rag_search`, `erp_lookup`, `calculate`, `send_email`, `extract_invoice_document`). The SQL tool is read-only, single-statement, time and row limited, and runs as a database role with no access to the auth schema. The agents are deterministic code that chooses tools; the model does not pick tools or write SQL.
- **Resilience:** the model client has a circuit breaker and concurrency cap; if Ollama is down, chat, reviews and policy search still work through templates and an offline hash-embedding index, and recover automatically.
- **Measured on an Apple M5 / 16 GB:** about 35 tokens/s, chat answers 3-10 s, the model uses about 6 GB RAM while loaded.

## Security model
JWT access tokens (`typ=access`) and single-use rotating refresh tokens with reuse detection (stored per device in Redis); login lockout; gateway rate limiting; the gateway strips client identity headers and adds a shared `X-Internal-Token` that every service requires; all ports bound to loopback; per-service database roles (the audit role can only insert and read) and a read-only role for the AI SQL tool; no secret has a default (generated into `.env`); bound SQL parameters; upload limits with magic-byte checks; prompts fence untrusted data; email only to allow-listed domains.

## Quality
745 unit tests (195 Java, 264 AI, 184 MCP plus 9 integration tests skipped by default, 102 frontend), a 25-step end-to-end script through the gateway (`make smoke`), CI workflow, axe-core accessibility checks (no serious or critical issues) on every page in light, dark and phone width. An independent code review drove the hardening pass; its findings were fixed, not just documented.

## Honest limitations
Shared internal token instead of mutual TLS; no metrics or tracing (the outbox covers the Java producers only); one Kafka broker and one Postgres instance; simulated bank, ERP and email; a 4B model writes vague answers on broad questions (hence facts stay rule-based); hash embeddings are only a fallback; not deployed anywhere.

## Likely interview questions (short answers)
1. **Why Kafka instead of REST between services?** Loose coupling and a natural audit feed; consumers can be added without touching producers. Cost: eventual consistency and at-least-once handling.
2. **How do you avoid duplicate payments?** `UNIQUE(invoice_id)` on payments, state checks, optimistic locking, and the consumer only reacts to APPROVED.
3. **What if a message can't be processed?** Retries with backoff, then the `.DLT` topic; the partition is never blocked and nothing is silently dropped.
4. **How do you avoid losing events?** Outbox table in the same transaction plus a relay; at-least-once with idempotent consumers; drill-tested with Kafka down.
5. **How do you use the LLM safely in finance?** Facts (scores, numbers) come from rules and SQL; the model routes and phrases. Its text is rejected if it drops a rule code.
6. **Why MCP?** One constrained, auditable tool surface for the agents, decoupled from data sources and reusable by other AI clients. Cost: an extra hop.
7. **How does the AI get triggered?** Automatically from the `invoice.created` event, and on demand from the chat. It never approves or pays.
8. **How is the SQL tool kept safe?** Read-only role with no auth-schema access, validator, single statement, 5 s timeout, row and cell caps, bound parameters.
9. **How does auth work?** JWT at the gateway, rotating single-use refresh tokens with reuse detection, per-service trust through an internal token, role checks and the 10,000 CFO threshold in invoice-service.
10. **What happens if the model server is down?** Template answers, an offline search index and a circuit breaker; it recovers by itself.
11. **How did you test it?** Unit tests per service, a full end-to-end script, a routing accuracy eval, outage drills, and screenshot plus axe checks for the UI.
12. **What would you do next?** Mutual TLS or a service mesh, metrics and tracing, container images and Kubernetes manifests, an evaluation set for the agents, and a real OCR path.
