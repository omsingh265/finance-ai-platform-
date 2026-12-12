# Finance AI Platform: end-to-end interview guide

A complete walkthrough of the application, in the order a request travels through it. Every figure and name in this guide was checked against the code or measured on the running system. Where something is simulated or missing, the guide says so.

## 1. Framing in one page

**The problem.** A finance team receives supplier invoices as files. Someone must read each one, key it in, check it against policy, look for fraud (duplicates, inflated amounts, blocked vendors), find the right approver, pay it, and keep an audit trail. It is slow and error-prone.

**What I built.** An event-driven accounts-payable platform. An invoice is uploaded and its fields are extracted. AI agents automatically review it for fraud and policy problems. A person with the right role approves it. A payment is made against a simulated bank. Every step is written to an immutable audit log and announced to users. Users can also ask questions in a chat assistant ("which approved invoices have no completed payment?").

**Shape of the system.** Seven Java 21 / Spring Boot services connected by Kafka, a Python AI service (FastAPI + LangGraph), a separate MCP tool server, a React dashboard, and five data stores (PostgreSQL, Redis, MinIO, Qdrant, Kafka itself). It runs on one laptop with Docker Compose, a local open-source language model (Qwen3.5 4B through Ollama), and costs nothing.

**What is real and what is simulated.**

| Real | Simulated |
|---|---|
| All services, Kafka, PostgreSQL, Redis, MinIO, Qdrant | The bank (a rule: payments above 50,000 fail) |
| Auth, roles, approvals, audit trail | The ERP (a small in-memory mock, labelled `MOCK_ERP`) |
| Extraction, fraud and compliance rules, RAG, agents | Email (a stored row and a log line, no SMTP) |
| A local language model | Nothing is deployed; no real users |

**Eight numbers worth remembering.**

| Number | Meaning |
|---|---|
| 7 + 2 | Seven Java services; the AI service and the MCP server |
| 8 (+8) | Kafka topics, each with a dead-letter twin |
| 6 / 6 | Six agents / six MCP tools |
| 10,000 / 50,000 | CFO approval threshold / simulated bank payment limit |
| 23 of 23 | Routing accuracy of model + keywords, versus 20 of 23 for keywords alone |
| 745 | Unit tests (195 Java, 264 AI, 184 MCP, 102 frontend), plus a 25-step end-to-end test |
| ~4 s | Time from invoice creation to the stored AI risk score |
| ~35 tokens/s | Local model speed on an Apple M5 (16 GB) |

## 2. The invoice story, end to end

```
 1 Upload          browser -> gateway -> invoice-service
 2 Extract         invoice-service -> MinIO (store file) -> ai-service /ai/extract/invoice (parse)
 3 Save + announce invoice-service saves PENDING, publishes invoice.created (after commit)
 4 AI review       ai-service consumes invoice.created -> fraud + compliance agents (via MCP)
                   -> publishes invoice.analyzed -> invoice-service stores score, flags, summary
 5 Approve         a person approves -> invoice-service publishes invoice.status_changed (APPROVED)
 6 Pay             payment-service consumes it -> simulated bank -> payment.completed | payment.failed
 7 Close the loop  invoice-service consumes payment.completed -> status PAID -> publishes status_changed
 8 Record + tell   audit-service stores every event; notification-service creates notifications
```

Step by step:

1. **Upload.** `POST /api/invoices/upload` passes the gateway (JWT checked, rate limited, identity headers added). invoice-service validates the file (size up to 10 MB, content sniffed by magic bytes: PDF, PNG, JPEG or text).
2. **Extract.** The file goes to MinIO (bucket `invoices`). invoice-service then calls the AI service's extractor, which reads text (plain text, PDF through pdfplumber, images through Tesseract) and parses vendor, invoice number, dates, subtotal, tax, total and line items with label-driven rules. The model only fills fields the rules could not find. The response carries a confidence score (share of key fields found). If extraction fails or returns nonsense, the invoice is still created as `UNPARSED-…` so a document is never lost.
3. **Save and announce.** The invoice and its line items are saved as `PENDING` in the `invoice` schema. The `invoice.created` event is published only after the database commit, so no consumer can see data that later rolls back.
4. **Automatic AI review.** The AI service's Kafka consumer receives `invoice.created`. It runs the fraud agent and then the compliance agent, which read data through MCP tools, and publishes `invoice.analyzed`. invoice-service stores the score, level, flags, issues and a summary on the invoice. The UI polls and shows the risk badge a few seconds later (measured: 4.2 s). Creation never waits on the AI.
5. **Approval.** Admin, Finance Manager and CFO can approve or reject. Totals above 10,000.00 need CFO or Admin; otherwise the server answers 403. Allowed transitions are `PENDING → APPROVED | REJECTED` and `APPROVED → PAID`; anything else is a 409.
6. **Payment.** payment-service reacts only to `APPROVED`. It inserts a payment row (unique per invoice, so a redelivered event cannot pay twice), then applies the simulated bank rule: above 50,000.00 the payment fails with "exceeds single-transaction limit"; otherwise it completes. A CFO or Admin can override a failed payment with `POST /payments/{id}/retry`.
7. **Paid.** invoice-service consumes `payment.completed`, moves the invoice to `PAID` only if it is currently `APPROVED`, and publishes the status change.
8. **Audit and notifications.** audit-service writes every event into an append-only table (a database trigger rejects UPDATE and DELETE). notification-service turns events into in-app notifications and simulated emails (high-risk results, payment success and failure).

## 3. Architecture map

<!-- arch-svg -->
```
Browser (React) -> API Gateway :8080  (JWT check, rate limit, strips spoofed headers, adds X-Internal-Token)
                        |
   +--------+-----------+-----------+---------+----------+----------------+
   |        |           |           |         |          |                |
 auth     vendor     invoice     payment    audit   notification      ai-service :8010
 :8081    :8082      :8083       :8084      :8085   :8086               |   (FastAPI + LangGraph)
   |                                                                     v
 Redis                       Kafka (events between all of them)     MCP server :8020/8021
                                                                        |
        PostgreSQL (schema per service) · MinIO (files) · Qdrant (policy vectors) · Ollama (model)
```

| Component | Responsibility | Data it owns |
|---|---|---|
| api-gateway | Single entry point: verify JWT, rate limit, forward trusted identity headers | none (uses Redis for rate limiting) |
| auth-service | Login, refresh, logout; users and roles | `auth` schema; refresh tokens in Redis |
| vendor-service | Vendor master data (reference layout for new services) | `vendor` schema |
| invoice-service | Invoices, line items, approval state machine, document storage | `invoice` schema; MinIO |
| payment-service | Pays approved invoices (simulated bank), retries | `payment` schema |
| audit-service | Immutable event log and queries | `audit` schema |
| notification-service | In-app notifications, simulated email | `notification` schema |
| ai-service | Extraction, RAG, chat agents, automatic review | Qdrant; no relational data of its own |
| mcp-server | The tools agents use to reach data | none (read-only access to other schemas) |

How a browser request travels: the React app calls `/api/...`; the gateway validates the access token (type `access`, with a role), strips any `X-User-*` and `X-Internal-Token` headers the client sent, then adds the real identity headers plus the shared internal token. Each service accepts identity headers only if the internal token matches (constant-time comparison) and applies its own role rules. Every published port is bound to `127.0.0.1`.

## 4. Backend deep dive

### 4.1 Event-driven design
- **One envelope for everything:** `{eventId, eventType, occurredAt, actor, entityType, entityId, data}`, keyed by entity id. Audit can store any topic generically.
- **Topics:** `vendor.created|updated|deleted`, `invoice.created`, `invoice.analyzed`, `invoice.status_changed`, `payment.completed`, `payment.failed`. Each has a `.DLT` twin; topics have 3 partitions and auto-creation is off, so a typo fails loudly.
- **Choreography, not orchestration.** No service drives the whole flow. Each reacts to events, so adding a consumer (a Slack notifier, say) changes no producer.
- **Publish after commit.** Events are emitted from an after-commit hook, so consumers never act on rolled-back data, and the AI agents can already read the invoice row they were told about.
- **Idempotent consumers** (Kafka is at-least-once): audit has `UNIQUE(event_id)`, payment has `UNIQUE(invoice_id)`, invoice uses state checks ("only APPROVED becomes PAID"). The AI service derives a deterministic event id so a redelivered review produces the same id and audit ignores the duplicate.
- **Retry, then dead-letter.** Every Java consumer retries 5 times with exponential backoff (1 s, doubling, capped at 15 s) and then publishes to `<topic>.DLT`. Malformed JSON is not retryable and goes straight there. Nothing is silently skipped and a poison message never blocks a partition. The AI consumer commits offsets manually, only after a message is fully handled or dead-lettered.
- **Loop safety.** `invoice.status_changed(PAID)` is itself an event, but payment-service ignores every status except `APPROVED`.
- **Transactional outbox (invoice, payment, vendor services).** Publishing straight after the commit could lose an event if the process died or Kafka was down. Each service now writes the event to its own `outbox_events` table in the same transaction as the business change (an `INSERT` in a `BEFORE_COMMIT` listener or inside the service transaction, so both commit or neither does). `OutboxRelay` polls unpublished rows every second (`FOR UPDATE SKIP LOCKED`, batch of 50), sends each to Kafka, waits for the broker acknowledgement, then marks it published; it stops at the first failure to keep order. Delivery is at-least-once (a crash between the ack and the commit re-sends), which the idempotent consumers already tolerate. Published rows are purged after 7 days. `scripts/outbox_drill.py` proves it: with Kafka stopped, vendor create, invoice create and approve still succeed and the events wait in the tables; after Kafka restarts, every row drains, the payment runs, the invoice reaches PAID, the AI review arrives and the audit trail is complete. The ai-service producer does not use an outbox: it publishes before committing the Kafka offset, so a failure causes a redelivery and a re-publish.

### 4.2 Consistency and concurrency
- Invoices and payments carry a `@Version` column. Two concurrent approvals, an approve racing a reject, and two payment retries each end with exactly one success and one HTTP 409 (this was tested live with parallel requests).
- Updates write only the changed columns, so the AI result being stored can never overwrite a status change made at the same moment.
- Money is `NUMERIC(14,2)` / `BigDecimal`, never floating point. Time is `TIMESTAMPTZ`.
- Approving a zero or negative invoice is rejected; payment-service marks such an amount `FAILED` and never pays it.

### 4.3 Data design
- **One PostgreSQL, one schema per service.** A service touches only its own schema. There are no cross-schema foreign keys: `invoice.vendor_id` and `payment.invoice_id` are soft references, which is the price of independence.
- **Tables:** `auth.users/roles/user_roles`, `vendor.vendors`, `invoice.invoices/invoice_items`, `payment.payments`, `audit.audit_logs` (JSONB payload), `notification.notifications/notification_reads`.
- **Migrations:** Flyway with `ddl-auto: validate`, so SQL, not the ORM, is the source of truth.
- **Duplicate invoice numbers are allowed in the database on purpose.** A duplicate is a business signal for the fraud agent, not a data error.
- **Least-privilege roles:** `fap` owns the schemas and runs Flyway; each service connects as its own `svc_<name>` role with data access on its schema only; the audit role can only INSERT and SELECT; the AI SQL tool uses `mcp_ro`, which is read-only by default, has a 5 s statement timeout and a temp-file cap, and has no access to the `auth` schema.
- **Indexes** match the access patterns (status + created date, vendor + invoice number, trigram indexes for search, audit by entity).

### 4.4 Failure scenarios

| Scenario | What happens | Why it is safe |
|---|---|---|
| Same event delivered twice | Consumers ignore it (unique keys, state checks) | Idempotency |
| A consumer throws (database blip) | Retried with backoff, then the DLT | Nothing lost, partition not blocked |
| Malformed message on a topic | Straight to the `.DLT` topic | Poison messages cannot loop |
| Two people approve at once | One succeeds, the other gets 409 | Optimistic locking |
| Payment above 50,000 | `payment.failed`, notification, invoice stays APPROVED, CFO/Admin can override | Explicit exception path |
| AI service or MCP down | Invoice creation is unaffected; the review is retried, then dead-lettered | AI is decoupled by events |
| Ollama (model) down | Chat and reviews use deterministic templates; policy search uses an offline index; a circuit breaker avoids long waits | Facts never depended on the model |
| Extraction fails | Invoice saved as `UNPARSED-…`, document kept in MinIO | No lost documents |
| Broker down when publishing | Events wait in the outbox table; the relay retries every second | Nothing lost; delivered after recovery (drill-tested) |

## 5. AI deep dive

### 5.1 Two entry points
1. **Automatic review (event-driven).** Kafka `invoice.created` starts it. It runs exactly the fraud and then the compliance agent, plain function calls, and publishes `invoice.analyzed`. LangGraph is not involved here.
2. **Chat (on demand).** `POST /ai/chat` runs the LangGraph supervisor. This also powers the "Ask AI" box on the invoice page.

The AI never approves, rejects or pays anything. It advises through scores, flags and answers.

### 5.2 The principle that shapes everything
**Facts come from rules and SQL; the model only routes questions and phrases text.** A risk score is a sum of rule points. Numbers come from queries. Policy text comes from retrieval. The model chooses wording, so a small or wrong model cannot invent a score. Model output is accepted only if it still contains every rule code the agents reported; otherwise a deterministic template is used.

### 5.3 LangGraph supervisor
- **State** carries the message, invoice id, the plan, each agent's findings, tool usage, a trace and the reply.
- **Graph:** a `supervisor` node plans; a conditional edge sends control to the next agent in the plan until it is empty; then `synthesize` produces one answer and the graph ends. There are 8 nodes: supervisor, six agents, synthesize.
- **Planning is a union.** Keyword rules and the model each propose agents; keyword agents come first, the model can add (maximum three) but never remove. Evaluated on 23 labelled questions: 23 of 23 correct versus 20 of 23 for keywords alone; routing takes about 0.8 s median.
- **Greetings run no agent;** unknown questions fall back to policy Q&A; "riskiest pending invoice" is resolved with one SQL lookup first.

### 5.4 The agents

| Agent | Chosen when the message mentions | What it does (via MCP) |
|---|---|---|
| fraud | fraud, risk, suspicious, duplicate, outlier | Scores an invoice with fixed rules; with no invoice named it lists the riskiest invoices and vendors |
| compliance | compliance, policy, tax, threshold, limit, approval; also the fallback | Checks policy rules; attaches policy citations from RAG; answers policy questions |
| audit | audit, history, trail, who, when | Reads the audit log for an invoice, a vendor or the platform; says "could not find invoice N" for an unknown invoice |
| reporting | report, summary, spend, total, top | Spend by status, vendor and month, plus a paid percentage |
| reconciliation | reconcile, mismatch, unpaid, failed payment | Approved-but-unpaid, amount mismatches, failed payments |
| invoice | invoice, status, pending, list, overdue | Looks up one invoice or lists by status, risk or due date |

**Fraud scoring** (capped at 100; LOW below 30, MEDIUM 30-59, HIGH 60 and above):

| Rule | Points |
|---|---|
| Duplicate invoice number from the same vendor | +40 |
| Vendor suspended or inactive | +35 |
| Amount above 3x the vendor's average (HIGH, +35, above 5x) | +25 |
| Vendor blocked in the ERP | +25 |
| Vendor not in the vendor master | +20 |
| Due date before issue date | +20 |
| Round amount (5,000+, divisible by 1,000) | +10 |
| Vendor missing from the ERP | +10 |

Example: the Shady Holdings invoice is unknown to the vendor master (+20), due before issue (+20), round (+10) and absent from the ERP (+10): 60, HIGH.

**Compliance checks:** missing fields, tax mismatch (more than 0.05), suspicious tax rate (above 30%), currency not in USD/EUR/GBP/INR, payment terms above 90 days, plus two informational notes (CFO approval above 10,000; payment limit above 50,000).

### 5.5 MCP: the tool boundary
MCP (Model Context Protocol) is a standard way for an AI app to discover and call tools hosted elsewhere. Here a separate FastMCP server exposes six tools and the AI service is the client.

| Tool | Purpose | Used by |
|---|---|---|
| `sql_query` | Read-only SQL on invoice, payment, vendor and audit data | all agents |
| `rag_search` | Semantic search over policy documents | compliance |
| `erp_lookup` | Vendor and purchase-order lookup (mock) | fraud |
| `calculate` | Safe arithmetic (no `eval`) | reporting |
| `send_email` | Simulated email, allow-listed domains only | supervisor, on explicit request |
| `extract_invoice_document` | Re-parse a stored file | external MCP clients only |

- **Why MCP:** one constrained, auditable surface for everything agents can do, decoupled from data sources, reusable by other AI clients. Cost: an extra network hop (and a mild circularity: `rag_search` calls back into the AI service).
- **The SQL tool is made safe in layers:** a database role with no access to the `auth` schema (the real control), read-only transactions, single statement only, validator for keywords and functions, 5 s timeout, row, cell and payload caps, a small connection pool, and bound parameters for every user or document value.
- **The client** keeps one long-lived session, retries once on failure, has a circuit breaker (5 failures, 30 s), never raises, and sends the internal token. Every call is recorded as `tools_used` with a redacted summary (never the SQL text), which the UI shows.
- **The model does not choose tools.** Each agent's tool calls are fixed in its code.

### 5.6 RAG (retrieval-augmented generation)
- **Ingestion at startup:** three policy documents (accounts payable, fraud indicators, vendor onboarding) are split by numbered heading into 28 chunks, embedded with `nomic-embed-text` (768 dimensions) in batches with its task prefixes, and stored in Qdrant with deterministic ids so re-ingesting never duplicates.
- **Retrieval:** the compliance agent calls the MCP `rag_search` tool, which calls the AI service's `/ai/rag/search`; the query is embedded and the nearest chunks are returned with a source label like "AP-POLICY §3" and a score. A direct search for "approval threshold" returns §3 first (0.785), then §4.
- **Offline fallback:** every chunk is also stored in a second collection with dependency-free hash embeddings (256 dimensions). If the embedding model is unreachable, search falls back to it automatically.
- **Citations** are attached to compliance issues so every claim points at a policy section.

### 5.7 The language model
- **Ollama on the host** (not in Docker, which cannot use the Mac GPU), model Qwen3.5 4B for chat and nomic-embed-text for embeddings. Measured on an Apple M5 / 16 GB: about 35 tokens/s, full chat answers in 3-10 s, about 6 GB of RAM while loaded, unloaded after 10 idle minutes.
- **Uses of the model:** routing help, the final answer, the invoice summary sentence, filling missing extraction fields, and answering policy questions from retrieved text.
- **Practical lessons built in:** the model's runner has no structured-output mode (HTTP 501), so JSON is requested in the prompt and parsed tolerantly (even accepting `[{"name": "fraud"}]`); `think: false` stops hidden reasoning tokens; a circuit breaker (3 failures, 60 s), a concurrency cap of 2 (one GPU), per-call timeouts and a background warm-up keep latency predictable.
- **Providers:** `ollama` (default), `openai` (opt-in, paid, never default) and `mock` (no model, used for offline tests and as a fallback).

### 5.8 Guardrails and security of the AI layer
- Model text rejected if it drops or contradicts rule codes (summary and chat answers).
- Untrusted text (vendor names, descriptions) is fenced as quoted data in prompts, with an instruction to treat it as data.
- Email only on explicit request and only to allow-listed domains.
- SQL values bound as parameters; the AI endpoints require the internal token; uploads checked by size, magic bytes, page count and pixel count.
- Upload and ingest paths cannot overwrite built-in policy chunks (separate namespaces).

### 5.9 How the AI was evaluated, and what I would improve
- **Evaluated:** a labelled routing evaluation (23 questions, 100% versus 87% for keywords), unit tests of every fraud and compliance rule, outage drills (stop Ollama, stop MCP: answers continue, recover automatically), live traces comparing client and server tool-call counts.
- **Next:** a larger labelled evaluation set for answers, not just routing; skipping the model rewrite for answers that combine three agents (it often drops rule codes and the guard discards it, wasting about 8 s); real OCR and layout-aware extraction for scans; a model-serving setup suitable for production.

## 6. Security model
- **Tokens:** access tokens (15 minutes, `typ=access`, with a role) and refresh tokens (7 days, `typ=refresh`, unique id). Refresh tokens are single-use: each lives as `refresh:{email}:{jti}` in Redis and is deleted on use. Presenting an already-used token revokes all of that user's sessions.
- **Login hardening:** one generic failure message for unknown email, wrong password or disabled account; 5 failures in 10 minutes lock the email for 10 minutes; gateway rate limits of 2 requests/s (burst 10) per IP on login and 50/s (burst 100) per user elsewhere.
- **Service trust:** the gateway strips client identity headers and adds a shared `X-Internal-Token`; services honour identity only with the token. All ports are loopback-only.
- **Roles:** EMPLOYEE, FINANCE_MANAGER, AUDITOR, CFO, ADMIN. Vendor writes: Admin, Finance Manager. Approve/reject: Admin, Finance Manager, CFO (above 10,000: Admin, CFO). Retry payment: Admin, CFO. Audit log: Admin, Auditor, CFO, Finance Manager.
- **Secrets:** generated per install into an untracked `.env`; nothing has a default in code or YAML; services fail fast if one is missing.
- **Data layer:** per-service database roles, append-only audit, bound parameters, no cross-schema writes.
- **Deliberately not done:** mutual TLS (one shared token instead), refresh tokens are in browser local storage (httpOnly cookies would need backend support), account lockout can be abused to lock out a known email for ten minutes.

## 7. Frontend and user experience
- React 18, TypeScript, Vite, Tailwind, react-query, zustand. A design system with colour tokens (light and dark), shared components, and dependency-free SVG charts (sparkline, area, donut, gauge, stacked bar) that include hidden data tables for screen readers.
- **Shell:** dark collapsible sidebar (drawer on phones), header with breadcrumb, gateway and AI status pills (the AI pill names the model), theme toggle (no flash on load), notification dropdown.
- **Pages:** dashboard, vendors, invoices (filters, upload dropzone), invoice detail (status stepper, risk gauge, flags, audit timeline, "Ask AI"), payments, audit log, notifications, split-screen sign-in.
- **Auth in the browser:** the access token lives only in memory; the refresh token and user are persisted. Concurrent 401 responses trigger exactly one refresh (single flight), which matters because refresh tokens rotate. Logout revokes the token on the server. The UI hides actions the server would refuse, but the server stays the authority.
- **Quality checks:** screenshot and axe-core accessibility runs on every page in light, dark and phone width; no serious or critical violations.

## 8. Quality and operations
- **Tests:** 195 Java (JUnit, Mockito), 264 AI (pytest), 184 MCP (plus 9 integration tests skipped by default), 102 frontend (Vitest, Testing Library), and a 25-step end-to-end script through the gateway (upload, AI review, approve, pay, failure and override, audit, notifications, chat).
- **Review-driven hardening:** an independent review of the whole codebase produced a ranked list of defects (races, silent message loss, an SQL-tool bypass, header trust, secrets). They were fixed and re-verified, not just documented.
- **CI:** a GitHub Actions workflow builds and tests Java, Python and the frontend and validates the compose file.
- **Developer experience:** `make demo` generates secrets, creates database roles, builds, starts everything and seeds data; `make smoke`, `make test`, `make llm`, `make llm-eval`. Host ports are offset (Redis 6381, MinIO 9010, AI 8010, MCP 8021, Kafka 29092) so they do not collide with other local projects.
- **Observability today:** health endpoints, correlation ids in logs, Kafka UI, MinIO console, the AI trace in every chat answer. No metrics or distributed tracing yet.

## 9. Decisions and trade-offs

| Decision | Alternative | Why this | Cost |
|---|---|---|---|
| Kafka events between services | REST calls or a central orchestrator | Loose coupling, natural audit feed | Eventual consistency, at-least-once handling |
| Schema per service in one Postgres | Shared tables or a database per service | Honest boundaries, cheap to run | No cross-service joins |
| Rules for facts, model for prose | Let the model score risk | Reproducible, explainable, testable | Rules need upkeep |
| LangGraph supervisor with a plan | One agent with every tool | Specialisation, inspectable steps | More moving parts |
| MCP tool server | DB and HTTP code inside agents | One constrained, reusable surface | An extra hop |
| AI reacts to `invoice.created` | Invoice service calls AI synchronously | Creation never waits on the AI | Result arrives seconds later |
| Local open-source model | Paid hosted API | Free, private, offline-capable | 4B model is weaker; about 6 GB RAM |
| Optimistic locking | Pessimistic row locks | Fail fast, no lock waits | Clients handle 409 |
| Retry then dead-letter | Default skip after retries | No silent loss | Someone must watch and replay the DLT |
| Shared internal token | mTLS everywhere | Cheap second factor | One secret for all services |
| Duplicates allowed in the database | Unique constraint | Duplicates are a fraud signal | Detection is in code |

## 10. Honest limitations and what I would do next
- **Limitations:** the outbox covers the Java producers only and uses polling (no change-data-capture); a shared internal token instead of mutual TLS; one Kafka broker and one Postgres instance; no metrics or tracing; bank, ERP and email are simulated; a 4B model writes vague answers on broad questions (so facts stay rule-based); hash embeddings are only a fallback; image OCR depends on Tesseract; not deployed anywhere.
- **Next:** mutual TLS or a service mesh; metrics (Prometheus) and tracing (OpenTelemetry); container images for the Java services and Kubernetes manifests; a labelled evaluation set for agent answers; a production model-serving setup; a real ERP and bank integration behind the same MCP and service seams.

## 11. Question bank (AI/LLM and backend)

### AI and LLM engineering
1. **Where does the LLM sit, and why not let it decide risk?** It routes questions and phrases text. Scores and numbers come from rules and SQL so they are reproducible and explainable; model text is rejected if it drops a rule code.
2. **Why LangGraph?** Explicit state and a conditional edge give an inspectable plan-and-run loop with a trace, and multi-agent answers (review runs fraud, compliance and invoice together). Cost: more structure than a single agent.
3. **Why MCP instead of direct database access?** One audited, constrained tool surface, no database credentials in agents, reusable by other clients. The SQL tool adds a read-only role, validator, timeouts and caps.
4. **Does the model call the tools?** No. Each agent's tool calls are fixed in code; the model routes and words answers.
5. **How does RAG work here?** Policies are chunked by numbered heading, embedded with nomic-embed-text, stored in Qdrant, retrieved by the compliance agent through an MCP tool, and cited by section.
6. **What if the embedding model or LLM is down?** An offline hash index and deterministic templates keep answers flowing; breakers prevent slow failures; it recovers automatically.
7. **How did you pick and size the model?** Qwen3.5 4B on a 16 GB machine shared with the whole stack; measured 35 tokens/s and about 6 GB; a 9B model would be tight.
8. **How do you handle prompt injection?** Untrusted text is fenced as data, tools are fixed and read-only, SQL is parameterised, email is allow-listed, and model output cannot change scores.
9. **How did you evaluate quality?** A labelled routing set (23 of 23 versus 20 of 23), rule unit tests, outage drills and live traces. A larger answer-quality set is the next step.
10. **What went wrong with the small model?** No structured output on that runner, so tolerant JSON parsing; occasional dropped rule codes on long multi-agent answers, so the guard falls back to templates.
11. **How is the AI triggered?** Automatically from `invoice.created`, and on demand from chat. It never approves or pays.
12. **What would you change for production?** A larger evaluation set, production model serving, real OCR, tracing of agent runs, and a feedback loop from human decisions.

### Backend and microservices
1. **Why Kafka rather than REST between services?** Loose coupling and an audit feed; consumers can be added without touching producers. Cost: eventual consistency.
2. **How do you prevent double payment?** `UNIQUE(invoice_id)`, state checks, optimistic locking, and the payment consumer only acts on APPROVED.
3. **How do you avoid losing an event between the database commit and Kafka?** A transactional outbox: the event is inserted into an `outbox_events` table in the same transaction, and a relay publishes it with retries. It is at-least-once, so consumers dedupe on `eventId`. I drilled it by stopping Kafka mid-flow.
4. **What happens to a message that cannot be processed?** Five retries with backoff, then the `.DLT` topic; malformed ones go there immediately.
5. **How do you handle concurrent approvals?** `@Version` optimistic locking: one succeeds, the other gets 409.
6. **Why a schema per service?** Data ownership and a path to separate databases; cost is no cross-service joins, so ids are soft references.
7. **How does authentication work end to end?** JWT at the gateway, rotating single-use refresh tokens with reuse detection, an internal token between services, role checks in each service.
8. **How do you keep services from trusting spoofed headers?** The gateway strips client identity headers; services require the internal token; ports are loopback-only.
9. **How are database permissions set?** Owner role for migrations, a runtime role per service, append-only audit, and a read-only role for the AI SQL tool with no access to auth data.
10. **How do you test event flows?** Unit tests per consumer and handler, parallel-request tests for races, dead-letter tests with the Kafka console tools, and the 25-step end-to-end script.
11. **How would you scale it?** More consumer instances per group (3 partitions), a database per service, a larger Kafka cluster, and model serving moved off the laptop.
12. **What is the biggest weakness?** A single shared internal token instead of mutual TLS, and no metrics or tracing. Both are documented and have clear fixes.

## 12. Glossary
- **Choreography:** services react to each other's events with no central controller.
- **Idempotent:** doing it twice has the same effect as once.
- **DLT:** dead-letter topic, where messages that cannot be processed are parked.
- **Optimistic locking:** a version column makes a concurrent update fail instead of overwriting.
- **MCP:** Model Context Protocol, a standard for exposing tools to AI clients.
- **RAG:** retrieve relevant text first, then answer from it.
- **Embedding:** a vector representing text meaning; similar text gives nearby vectors.
- **LangGraph:** a library that models an agent workflow as a graph of nodes and edges with shared state.
- **Outbox pattern:** write the event to a table in the same transaction as the data, then relay it to the broker.
