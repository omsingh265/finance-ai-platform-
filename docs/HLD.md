# Finance AI Platform — High-Level Design (HLD)

> A learning-oriented design document for the demo in this repo. It explains **what** the system does, **how** the pieces fit, and **why** each decision was made, including what was deliberately left out. Read it top to bottom once, then use it as a map while you read the code.
>
> Diagrams are [Mermaid](https://mermaid.js.org/) — they render in VS Code (Markdown Preview Mermaid extension), GitHub and most Markdown viewers.

---

## 1. Purpose and scope

**Problem.** A finance team receives supplier invoices as PDFs, scans and emails. Someone must read each one, key it in, check it against policy, hunt for fraud (duplicates, inflated amounts, blocked vendors), get the right person to approve it, pay it, and leave an audit trail. It is slow, repetitive and error-prone.

**What this platform does (accounts-payable automation):**

| Step | Automated by |
|---|---|
| Ingest an invoice document | Invoice Service + MinIO |
| Read it (OCR / parsing) | AI Service extractor |
| Check it for fraud and policy compliance | Fraud + Compliance agents |
| Route for approval with the right authority | Invoice Service (RBAC + thresholds) |
| Pay it | Payment Service (simulated bank) |
| Record everything immutably | Audit Service |
| Tell people what happened | Notification Service |
| Answer questions ("spend by vendor?", "anything unpaid?") | LangGraph supervisor + agents over MCP tools |

**Goals**
- Show a realistic **event-driven microservice** system end to end, runnable on a laptop.
- Show a realistic **agentic AI** architecture: a supervisor, specialised agents, tools exposed over **MCP**, and **RAG** over policy documents.
- Cost nothing to run: everything is local; the default "LLM" is a deterministic rule engine so no API key or GPU is needed.

**Non-goals** (deliberately out of scope — see §14 for the production checklist)
- Real payment rails, real ERP integration, real email delivery.
- Multi-tenancy, SSO, high availability, horizontal scaling, cloud deployment.
- Best-in-class OCR or LLM quality. The architecture is what matters; model quality is pluggable.

---

## 2. Requirements

### Functional
1. Users authenticate and get role-based access (Employee, Finance Manager, Auditor, CFO, Admin).
2. Vendors can be managed (CRUD); vendor changes emit events.
3. An invoice can be created manually or by uploading a document; fields are extracted automatically.
4. Every new invoice is **automatically reviewed by AI** (fraud risk score + compliance issues) without anyone asking.
5. Invoices are approved/rejected; amounts above **10,000** need CFO/Admin authority.
6. Approved invoices are paid automatically; payments above **50,000** fail the (simulated) bank limit and need a manual CFO/Admin override.
7. Every business event is recorded in an **append-only audit log**.
8. Users get in-app notifications (and simulated emails) for important events.
9. A chat assistant answers natural-language questions about invoices, policy, spend, audit and reconciliation, and shows which agent and tools produced the answer.

### Non-functional
| Quality | Target in this demo | How |
|---|---|---|
| Loose coupling | Services never call each other synchronously for business flow | Kafka events |
| Data ownership | Each service owns its tables | Schema-per-service |
| Auditability | No business event can be lost or edited silently | Audit consumer + DB trigger blocks UPDATE/DELETE |
| Idempotency | Redelivered events are harmless | Unique keys (`event_id`, `invoice_id`) |
| Cost | $0 | Local containers, offline mock LLM, hash embeddings |
| Explainability | The user can see *why* AI said something | Rule codes, tool-call trace, policy citations |
| Safety | AI cannot modify data or read secrets | Agents only use MCP tools; SQL tool is read-only and schema-restricted |

---

## 3. System context and container view

### 3.1 Context (who uses it)

```mermaid
flowchart LR
  user([Finance user / approver / auditor])
  subgraph FAP[Finance AI Platform]
    sys[Web app + microservices + AI]
  end
  erp[(Corporate ERP — mocked)]
  bank[(Bank / payment rail — simulated)]
  mail[(Email — simulated)]
  llm[(Optional LLM: Ollama / OpenAI)]
  user --> sys
  sys -.-> erp
  sys -.-> bank
  sys -.-> mail
  sys -.-> llm
```

Dashed = external integrations that are **stubbed** in the demo. They exist behind clear seams (an MCP tool, a payment rule, a log line, a provider class) so real ones can replace them.

### 3.2 Containers (what runs)

```
                        ┌────────────────────────────┐
                        │   React Dashboard :3000    │
                        └─────────────┬──────────────┘
                                      │  /api/*  (JWT)
                        ┌─────────────▼──────────────┐
                        │   API Gateway :8080        │  validates JWT, adds X-User-* headers
                        └─────────────┬──────────────┘
   ┌────────┬────────┬────────┬───────┴┬────────┬──────────┬─────────────┐
   ▼        ▼        ▼        ▼        ▼        ▼          ▼             ▼
 Auth    Vendor   Invoice  Payment   Audit  Notification  AI Service   (Kafka UI,
 :8081   :8082    :8083    :8084     :8085    :8086        :8010        MinIO console)
   │        │        │        │        │        │            │
   └────────┴────────┴───┬────┴────────┴────────┘            │
                         ▼                                    │
   ═══════════════  Kafka event bus  ════════════════  ◄──────┤ consumes invoice.created
                                                              │ publishes invoice.analyzed
                                                              ▼
                                         LangGraph Supervisor ── Invoice / Fraud / Compliance /
                                                              │    Audit / Reporting / Reconciliation agents
                                                              ▼  (MCP client)
                                                     MCP Server :8020
                                     sql · ocr(extract) · rag_search · email · calculator · erp
                                                              │
                     PostgreSQL :5432 · Redis :6381 · Qdrant :6333 · MinIO :9010
```

```mermaid
flowchart TB
  subgraph Client
    UI[React SPA]
  end
  GW[API Gateway<br/>Spring Cloud Gateway]
  subgraph Java["Java 21 / Spring Boot services"]
    AUTH[auth-service]
    VEN[vendor-service]
    INV[invoice-service]
    PAY[payment-service]
    AUD[audit-service]
    NOT[notification-service]
  end
  subgraph Py["Python 3.12 services (Docker)"]
    AI[ai-service<br/>FastAPI + LangGraph]
    MCP[mcp-server<br/>FastMCP tools]
  end
  K{{Kafka}}
  PG[(PostgreSQL<br/>schema per service)]
  R[(Redis)]
  Q[(Qdrant)]
  S3[(MinIO)]
  UI --> GW
  GW --> AUTH & VEN & INV & PAY & AUD & NOT & AI
  AUTH --- R
  AUTH & VEN & INV & PAY & AUD & NOT --- PG
  INV --- S3
  VEN & INV & PAY -->|publish| K
  K -->|consume| INV & PAY & AUD & NOT & AI
  AI -->|publish invoice.analyzed| K
  AI -->|tool calls over MCP| MCP
  AI --- Q
  MCP --- PG
  MCP --- S3
  MCP -->|HTTP| AI
  MCP -->|HTTP| NOT
```

**Where things run.** Infra + the two Python services run in Docker (`infra/docker-compose.yml`). The Java services and the frontend run as local processes (`scripts/run-services.sh`, `npm run dev`). That mix is purely for fast iteration — section 12 shows how it maps to a real deployment.

---

## 4. Architectural principles

1. **API gateway as the single front door.** The browser only ever talks to `/api/*`. The gateway validates the JWT once and forwards trusted identity headers; services stay simple.
2. **Schema-per-service.** One Postgres instance, six schemas (`auth`, `vendor`, `invoice`, `payment`, `audit`, `notification`). A service only touches its own schema — that keeps the option to split databases later without rewriting services. (The AI tooling gets **read-only** access to four business schemas, see §9.)
3. **Choreography over orchestration for business flow.** No service "drives" the invoice → payment → audit → notification chain. Each reacts to events. Adding a new reaction (e.g. a Slack notifier) means adding a consumer, not changing producers.
4. **Events are facts in the past tense** (`invoice.status_changed`, `payment.completed`) carried in one common envelope (§7).
5. **AI is a peer service, not a layer.** It consumes and publishes events like everyone else, and it reads data only through audited, constrained tools (MCP).
6. **Everything has an offline default.** LLM, embeddings, OCR fallbacks, ERP, bank and email all work with zero external dependencies.

---

## 5. Component design

### 5.1 API Gateway (`services/api-gateway`, :8080)
- Spring Cloud Gateway (reactive). Routes `/api/<x>/**` → service, stripping `/api`.
- `JwtValidationFilter` (global filter): public paths are `/api/auth/login` and `/api/auth/refresh`; everything else needs `Authorization: Bearer <jwt>`. On success it injects `X-User-Id`, `X-User-Email`, `X-User-Role`.
- **Trust model:** downstream services trust those headers. That is safe only because services are not reachable from outside the trusted network — see §10 for what production must add.

### 5.2 Auth Service (`:8081`, schema `auth`, Redis)
- Login → access token (short-lived) + refresh token. Refresh tokens are stored in **Redis** so logout/revocation works without touching Postgres.
- Users/roles in Postgres (`users`, `roles`, `user_roles`); BCrypt password hashes; seeded admin `admin@financeai.com`.
- JWT carries `userId` and `role` claims, signed HS256 with a shared secret (the gateway verifies with the same secret).

### 5.3 Vendor Service (`:8082`, schema `vendor`)
- CRUD with search/filter/paging. Status: `ACTIVE | INACTIVE | SUSPENDED`.
- The **reference implementation** of a service in this repo: layered packages (`domain`, `application`, `infrastructure`), Flyway migrations, ProblemDetail error handling, event publisher. New services copy it.
- Publishes `vendor.created | updated | deleted`.

### 5.4 Invoice Service (`:8083`, schema `invoice`, MinIO)
Core of the domain. Owns invoices and line items.

- **Create** manually (`POST /invoices`) or by **upload** (`POST /invoices/upload`): file → MinIO bucket `invoices` → call AI extractor → persist invoice (`PENDING`, source `UPLOAD`, extraction confidence). If extraction fails it still creates an `UNPARSED-…` invoice so the user never loses the document.
- **State machine:** `PENDING → APPROVED | REJECTED`; `APPROVED → PAID` (only driven by `payment.completed`). `PAID` and `REJECTED` are terminal. Invalid transitions return **409**.
- **Approval authority:** `ADMIN | FINANCE_MANAGER | CFO` may approve/reject; totals **above 10,000 need `CFO | ADMIN`** (403 otherwise).
- **Consumes** `payment.completed` (→ `PAID`) and `invoice.analyzed` (→ stores risk score, level, flags, compliance issues, summary on the invoice so the UI can show them without another hop).
- **Publishes** `invoice.created`, `invoice.status_changed`.
- Duplicate invoice numbers are **allowed by the schema on purpose** — detecting them is the fraud agent's job, not a DB constraint.

### 5.5 Payment Service (`:8084`, schema `payment`)
- Consumes `invoice.status_changed` and reacts **only** to `APPROVED`.
- `UNIQUE(invoice_id)` makes it idempotent: a redelivered event finds the existing row and stops.
- **Simulated bank:** amount > `payment.simulated-limit` (50,000) → `FAILED` (reason "Exceeds single-transaction limit"), otherwise `COMPLETED`. Publishes `payment.completed` / `payment.failed`.
- `POST /payments/{id}/retry` (CFO/Admin): manual override of a `FAILED` payment → `COMPLETED`, recording who overrode it.

### 5.6 Audit Service (`:8085`, schema `audit`)
- A single listener subscribed to **all** business topics; writes one row per event into `audit_logs` (`payload` JSONB).
- **Append-only by construction:** no update/delete API, **and** a database trigger that raises on `UPDATE`/`DELETE`. `event_id` is unique so redelivery is a no-op.
- Tolerant parser: a message that is not a valid envelope is still recorded (as `UNKNOWN`) rather than dropped — for audit, losing data is worse than storing messy data.
- Read API with filters (`entityType`, `entityId`, `eventType`, `actor`, `search`) and stats.

### 5.7 Notification Service (`:8086`, schema `notification`)
- Turns events into human-readable notifications. Channels: `IN_APP` (broadcast to "ALL") and `EMAIL` (simulated — a log line plus a stored row).
- Also exposes `POST /notifications/email`, which the **MCP email tool** calls, so the AI can send mail through the same path as the system.
- Idempotent per event so duplicates don't spam users.

### 5.8 AI Service (`ai-service`, :8010 → container 8000)
Python, FastAPI, LangGraph. Detailed in §8.

### 5.9 MCP Server (`mcp-server`, :8020)
Python, official MCP SDK (FastMCP), streamable-HTTP transport at `/mcp`. The only way agents reach data and side effects. Detailed in §8.4.

### 5.10 Frontend (`frontend`, :3000)
React 18 + Vite + TypeScript + Tailwind + react-query + zustand. Pages: Dashboard (live stats, recent activity, AI chat), Vendors, Invoices, Invoice detail (AI risk panel, approve/reject, audit timeline, ask-AI), Payments, Audit log, Notifications (bell with unread count). The axios client adds the bearer token and transparently refreshes it on a 401.

---

## 6. Data architecture

One PostgreSQL instance, **schema per service**, migrations with **Flyway** (`ddl-auto: validate` — the database schema, not Hibernate, is the source of truth).

```mermaid
erDiagram
  AUTH_USERS ||--o{ AUTH_USER_ROLES : has
  AUTH_ROLES ||--o{ AUTH_USER_ROLES : grants
  VENDOR_VENDORS {
    bigint id PK
    string name
    string email UK
    string tax_id UK
    string status
    string category
  }
  INVOICE_INVOICES ||--|{ INVOICE_ITEMS : contains
  INVOICE_INVOICES {
    bigint id PK
    string invoice_number "NOT unique — duplicates allowed"
    bigint vendor_id "soft reference, nullable"
    string vendor_name
    numeric total_amount
    string status
    string document_key "MinIO object"
    int risk_score
    string risk_level
    text ai_summary
  }
  PAYMENT_PAYMENTS {
    bigint id PK
    bigint invoice_id UK "soft reference"
    numeric amount
    string status
    string reference
    string failure_reason
  }
  AUDIT_LOGS {
    bigint id PK
    string event_id UK
    string event_type
    string entity_type
    string entity_id
    string actor
    jsonb payload
  }
  NOTIFICATION_NOTIFICATIONS {
    bigint id PK
    string channel
    string severity
    string title
    boolean read
  }
```

**No cross-schema foreign keys.** `invoice.vendor_id` and `payment.invoice_id` are *soft references* (just numbers). That is the price of independence: you cannot rely on the database to keep them consistent, so the system relies on events plus tolerant consumers. It is also why `vendorName` is denormalised onto invoices.

**Other stores**

| Store | Used for | Notes |
|---|---|---|
| Redis | Refresh tokens (auth) | TTL-based; fast revocation |
| MinIO (S3 API) | Original invoice documents | Key `yyyy/MM/<uuid>-<filename>`; streamed back through invoice-service so access control stays in one place |
| Qdrant | Vector index of policy documents | Collection `finance-docs`, cosine distance |

**Money** is always `NUMERIC(14,2)` / `BigDecimal` — never floating point. **Time** is `TIMESTAMPTZ` / ISO-8601 strings on the wire.

---

## 7. Event-driven design

### 7.1 Envelope
Every Kafka message (key = entity id) has the same shape, so consumers like Audit can handle any topic generically:

```json
{
  "eventId": "6f0e…-uuid",
  "eventType": "invoice.status_changed",
  "occurredAt": "2026-10-01T10:15:30.123Z",
  "actor": "admin@financeai.com",
  "entityType": "INVOICE",
  "entityId": "42",
  "data": { "invoiceId": 42, "previousStatus": "PENDING", "status": "APPROVED", "totalAmount": 2889.00 }
}
```

### 7.2 Catalogue

| Topic | Producer | Consumers |
|---|---|---|
| `vendor.created / updated / deleted` | vendor-service | audit |
| `invoice.created` | invoice-service | **ai-service**, notification, audit |
| `invoice.analyzed` | **ai-service** | invoice-service, notification, audit |
| `invoice.status_changed` | invoice-service | **payment-service**, notification, audit |
| `payment.completed` | payment-service | **invoice-service**, notification, audit |
| `payment.failed` | payment-service | notification, audit |

### 7.3 Patterns used (and why)
- **Publish after commit.** Events are emitted only once the DB transaction has committed. Otherwise a consumer could react to data that later rolls back (or, worse, look up a row that is not visible yet — the AI agents query the DB for the invoice they just heard about).
- **Idempotent consumers.** Kafka is *at-least-once*. Every consumer tolerates duplicates: Audit via `UNIQUE(event_id)`, Payment via `UNIQUE(invoice_id)`, Invoice via state checks ("only `APPROVED` becomes `PAID`").
- **Consumer groups per service** so each service independently receives every event.
- **String payloads + manual JSON parsing** in consumers. It avoids Spring's type-header coupling between producer and consumer classes — a common source of "works on my machine" deserialisation bugs.
- **Loop safety.** `invoice.status_changed(PAID)` is itself an event, but payment-service ignores everything except `APPROVED`, so the chain terminates.

### 7.4 What is deliberately *not* here
- **Change-data-capture for the outbox.** The outbox itself is implemented (invoice, payment, vendor services: `outbox_events` written in the business transaction, `OutboxRelay` polls and publishes at-least-once; see `scripts/outbox_drill.py`). Polling adds up to ~1 s latency; Debezium/CDC would remove it but needs Kafka Connect. The ai-service producer is not covered (it re-publishes on redelivery).
- **Dead-letter topics / retry backoff.** A poison message is logged, not quarantined.
- **Schema registry / event versioning.** Envelope is unversioned.
- **Ordering guarantees across topics.** Only per-key order within a topic.

---

## 8. AI architecture

### 8.1 Big picture

```mermaid
flowchart LR
  subgraph trigger[Two ways in]
    K1[[Kafka: invoice.created]]
    CHAT[POST /ai/chat]
  end
  K1 --> AN[analysis.py<br/>fraud + compliance]
  CHAT --> SUP
  subgraph LG[LangGraph StateGraph]
    SUP[supervisor<br/>plans agents] --> A1[invoice]
    SUP --> A2[fraud]
    SUP --> A3[compliance]
    SUP --> A4[audit]
    SUP --> A5[reporting]
    SUP --> A6[reconciliation]
    A1 & A2 & A3 & A4 & A5 & A6 --> SYN[synthesize]
  end
  AN --> A2
  AN --> A3
  A1 & A2 & A3 & A4 & A5 & A6 -->|MCP client| MCP[MCP server]
  SYN -->|optional| LLM[(LLM provider)]
  AN -->|publish| K2[[Kafka: invoice.analyzed]]
```

Two entry points share the same agents and tools:
1. **Proactive (event-driven):** `invoice.created` → fraud + compliance → `invoice.analyzed`. Nobody asks; every invoice is reviewed.
2. **Interactive (chat):** the supervisor decides which agents to run for a natural-language question.

### 8.2 LLM provider abstraction (why the demo is free)
`LLM_PROVIDER` ∈ `mock` (default) | `ollama` | `openai`. A provider implements one method: `complete(system, user) → text | None`.

- **`mock`** returns `None`, and **every caller has a deterministic fallback**. So the routing is keyword-based and answers are templated from tool results. The *agents, tools, graph and data flow are all real* — only the prose generation is templated.
- **`ollama`** (free, local) and **`openai`** (paid) just improve the wording of the final answer and the routing, never the facts: numbers and flags always come from tools and rules.

This design is also a **guardrail**: the LLM composes sentences; rules and SQL produce facts. A weak or hallucinating model cannot invent a risk score.

### 8.3 LangGraph supervisor and agents
State carried through the graph: `message`, `invoice_id`, `plan` (ordered agent names), `findings` (per-agent results), `tools_used`, `trace`, `reply`.

```mermaid
stateDiagram-v2
  [*] --> supervisor
  supervisor --> agent: next in plan
  agent --> agent: next in plan
  agent --> synthesize: plan exhausted
  synthesize --> [*]
```

The supervisor builds a **plan** (an ordered list) rather than picking one agent, so "review invoice 12" runs fraud → compliance → invoice details, then one synthesized answer.

| Agent | Answers | Tools it uses |
|---|---|---|
| **Invoice** | status, line items, pending/high-risk/overdue lists | `sql_query` |
| **Fraud** | risk score + flags (rules below) | `sql_query`, `erp_lookup` |
| **Compliance** | policy/tax/threshold issues with policy citations | `sql_query`, `rag_search` |
| **Audit** | "who did what, when" for an entity | `sql_query` (audit schema) |
| **Reporting** | spend by vendor/status/month, totals | `sql_query`, `calculate` |
| **Reconciliation** | approved-but-unpaid, amount mismatches, failed payments | `sql_query` |
| *(fallback)* | policy Q&A | `rag_search` |

**Routing keywords (mock mode)** — fraud/risk/suspicious/duplicate → Fraud; compliance/policy/tax/threshold → Compliance; audit/history/trail → Audit; report/spend/total/top → Reporting; reconcile/mismatch/unpaid/failed payment → Reconciliation; "review/analyze invoice N" → Fraud + Compliance + Invoice; otherwise policy Q&A.

#### Fraud scoring (pure functions, unit-tested)
| Code | Severity | Points | Trigger |
|---|---|---|---|
| `DUPLICATE_INVOICE` | HIGH | +40 | Same invoice number from the same vendor appears on another row |
| `AMOUNT_OUTLIER` | MEDIUM / HIGH | +25 / +35 | Total > 3× (HIGH: >5×) the vendor's average of ≥2 prior invoices |
| `ROUND_AMOUNT` | LOW | +10 | Total ≥ 5,000 and divisible by 1,000 |
| `UNKNOWN_VENDOR` | MEDIUM | +20 | Not in the vendor master |
| `VENDOR_NOT_ACTIVE` | HIGH | +35 | Vendor `SUSPENDED` / `INACTIVE` |
| `DUE_BEFORE_ISSUE` | MEDIUM | +20 | Due date earlier than issue date |
| `ERP_VENDOR_BLOCKED` | HIGH | +25 | ERP says vendor not approved |
| `ERP_VENDOR_NOT_FOUND` | LOW | +10 | Vendor absent from ERP |

Score = min(100, sum). Level: **<30 LOW · 30–59 MEDIUM · ≥60 HIGH.**

#### Compliance checks
`MISSING_FIELDS` (HIGH), `TAX_MISMATCH` (MEDIUM: |subtotal+tax−total| > 0.05), `TAX_RATE_SUSPICIOUS` (LOW: >30%), `CURRENCY_NOT_ALLOWED` (MEDIUM: not USD/EUR/GBP/INR), `PAYMENT_TERMS_EXCEEDED` (LOW: >90 days), and two informational ones — `CFO_APPROVAL_REQUIRED` (>10,000) and `PAYMENT_LIMIT_EXCEEDED` (>50,000). Issues carry a citation retrieved from the policy documents (e.g. "AP-POLICY §3").

### 8.4 MCP: the tool boundary
**MCP (Model Context Protocol)** is an open protocol for exposing tools/resources to AI clients. Here `mcp-server` exposes six tools over streamable HTTP and `ai-service` is the client.

| Tool | What it does | Notes / safety |
|---|---|---|
| `sql_query` | Run a read-only query | SELECT/WITH only, single statement, `auth` schema and `pg_*` blocked, READ ONLY transaction, 5 s timeout, row cap |
| `extract_invoice_document` | "OCR" a stored document | Reads from MinIO, delegates parsing to the AI service |
| `rag_search` | Semantic search over policies | Delegates to the AI service's vector search |
| `send_email` | Send mail (simulated) | Goes through notification-service |
| `calculate` | Arithmetic | AST evaluator, **no `eval`** |
| `erp_lookup` | Vendor / PO lookup | **Mock ERP**, responses labelled `MOCK_ERP` |

**Why route through MCP at all** (instead of agents importing DB code)?
- One audited, constrained place for capabilities — easy to add limits, logging, or remove a tool.
- Agents are decoupled from data sources; the same tools could serve another client (an IDE assistant, Claude Desktop).
- It mirrors how real agent platforms are built, which is the point of a learning project.

*Trade-off:* an extra network hop and a little circularity (the `ocr` and `rag` tools call back into the AI service, which owns that logic). Acceptable here; in production you would likely host shared libraries or make those tools first-class services.

### 8.5 RAG over policy documents
```mermaid
flowchart LR
  MD[policies/*.md] --> CH[chunk by heading/paragraph] --> EMB[embed] --> QD[(Qdrant finance-docs)]
  Q[question] --> QE[embed] --> QD --> TOP[top-k chunks + source] --> ANS[answer + citations]
```
- Three policy documents (AP policy, fraud guide, vendor policy) are auto-ingested at startup with deterministic point ids, so re-ingesting never duplicates.
- **Embeddings** are pluggable: `hash` (default — deterministic bag-of-words + bigram feature hashing, 256-dim, zero dependencies, good enough for keyword-ish retrieval), `ollama` (`nomic-embed-text`), or `openai`. If the embedding dimension changes, the collection is recreated.
- Retrieval returns text + source + score; the answer is either LLM-written from those chunks or an extractive quote with its source.

### 8.6 Document extraction
Pipeline: bytes → text (plain text / `pdfplumber` for PDFs / Tesseract OCR for images when installed) → **rule-based parser** (vendor, invoice number, dates normalised to ISO, subtotal/tax/total, currency, line-item rows) → confidence = share of key fields found. An LLM refinement pass is applied only when a real provider is configured. Confidence is surfaced so humans can decide whether to trust an auto-extracted invoice.

---

## 9. Key flows

### 9.1 Upload → extract → AI review
```mermaid
sequenceDiagram
  actor U as User
  participant GW as Gateway
  participant INV as invoice-service
  participant S3 as MinIO
  participant AI as ai-service
  participant K as Kafka
  participant MCP as mcp-server
  participant DB as Postgres
  U->>GW: POST /api/invoices/upload (file, JWT)
  GW->>INV: + X-User-* headers
  INV->>S3: store document
  INV->>AI: POST /ai/extract/invoice
  AI-->>INV: fields + line items + confidence
  INV->>DB: insert invoice (PENDING)
  INV-->>U: 201 invoice
  INV->>K: invoice.created (after commit)
  K->>AI: consume
  AI->>MCP: sql_query (history, vendor), erp_lookup, rag_search
  MCP->>DB: read-only queries
  AI->>K: invoice.analyzed (score, flags, issues)
  K->>INV: consume → store risk on invoice
  Note over U,INV: UI polls; risk badge appears within seconds
```

### 9.2 Approval → payment → paid
```mermaid
sequenceDiagram
  actor U as Approver
  participant INV as invoice-service
  participant K as Kafka
  participant PAY as payment-service
  participant AUD as audit-service
  participant NOT as notification-service
  U->>INV: POST /invoices/{id}/approve
  INV->>INV: check role + threshold + state
  INV->>K: invoice.status_changed (APPROVED)
  par fan-out
    K->>PAY: consume
    K->>AUD: record
    K->>NOT: notify
  end
  PAY->>PAY: simulated bank rule
  PAY->>K: payment.completed
  par fan-out
    K->>INV: mark PAID
    K->>AUD: record
    K->>NOT: notify + email
  end
  INV->>K: invoice.status_changed (PAID)
```

### 9.3 Payment failure and override
`amount > 50,000` → `payment.failed` → notification (ERROR + email) → the invoice stays `APPROVED` → a CFO/Admin calls `POST /payments/{id}/retry` → `payment.completed` → invoice `PAID`. The reconciliation agent would flag the invoice as "approved, no completed payment" in the meantime — a realistic exception path worth demoing.

### 9.4 Chat question
```mermaid
sequenceDiagram
  actor U as User
  participant AI as ai-service
  participant SUP as supervisor
  participant AG as agents
  participant MCP as mcp-server
  U->>AI: POST /ai/chat "Which approved invoices have no completed payment?"
  AI->>SUP: state{message}
  SUP->>SUP: plan = [reconciliation]
  SUP->>AG: run reconciliation
  AG->>MCP: sql_query (invoices ⟕ payments)
  MCP-->>AG: rows
  AG->>SUP: findings
  SUP->>AI: synthesize (LLM if available, else template)
  AI-->>U: reply + agent + tools_used + trace
```

---

## 10. Security

**Authentication.** Login issues an HS256 JWT (claims: subject email, `userId`, `role`). The gateway verifies signature and expiry. Refresh tokens live in Redis.

**Authorisation (RBAC)**

| Action | Roles |
|---|---|
| Read invoices/vendors/payments/notifications | any authenticated user |
| Approve / reject invoice | ADMIN, FINANCE_MANAGER, CFO |
| Approve invoice **> 10,000** | ADMIN, CFO |
| Retry / override a failed payment | ADMIN, CFO |
| Read audit log | ADMIN, AUDITOR, CFO, FINANCE_MANAGER |
| Send email (API) | ADMIN, FINANCE_MANAGER, CFO, SYSTEM |

**Header trust.** Services trust `X-User-*` set by the gateway and do not re-verify the JWT. Fine for a closed network; in production use mutual TLS / a service mesh, or have each service validate the JWT itself, and make sure the services are not directly reachable.

**AI safety.** Agents cannot write data. Their only capabilities are MCP tools; the SQL tool is read-only, single-statement, schema-restricted, time-limited, and row-capped. Facts in answers come from rules/SQL, not from free-form generation.

**Known demo shortcuts** (see §14): shared JWT secret in `application.yml`, default DB/MinIO credentials, permissive CORS in the AI service, no rate limiting, SQL tool protected by a validator + read-only transaction (in production also give it a dedicated read-only DB role limited to curated views).

---

## 11. Observability and operations

- **Health:** every Java service exposes `/actuator/health`; Python services expose `/health`. `make health` checks everything.
- **Logs:** Java → `.run/logs/<service>.log`; Docker → `make logs`.
- **Kafka UI** (`:8090`) — inspect topics, payloads, consumer lag. The best debugging tool in the project.
- **MinIO console** (`:9011`) — browse stored documents.
- **Swagger UIs** — each Java service at `/swagger-ui.html`; AI service at `:8010/docs`.
- **AI explainability** — every chat response carries the agent(s) used, each tool call (name, args, ok) and a step trace.
- **Not included:** metrics (Prometheus), distributed tracing (OpenTelemetry), log aggregation. Adding a correlation id to the event envelope and HTTP headers is the natural first step.

---

## 12. Deployment view

### Local (what you run)
| Thing | Port | How |
|---|---|---|
| Frontend | 3000 | `npm run dev` |
| Gateway | 8080 | local JVM |
| auth / vendor / invoice / payment / audit / notification | 8081–8086 | local JVMs (`scripts/run-services.sh`) |
| ai-service | 8010 | Docker |
| mcp-server | 8021 (container 8020) | Docker |
| Postgres / Redis / Kafka / MinIO / Qdrant / Kafka UI | 5432 / 6381 / 29092 / 9010 (+9011) / 6333 / 8090 | Docker |

Host ports were chosen to avoid clashing with other common local projects (Redis 6381 instead of 6379, MinIO 9010 instead of 9000, AI 8010 instead of 8000, Kafka host listener 29092 only).

### If you ever productionised it (concept only — nothing here is deployed)
| Demo | Production analogue |
|---|---|
| Docker Compose | Kubernetes (one Deployment per service, HPA on consumer lag) |
| Single Postgres, many schemas | Database per service (managed Postgres) |
| Single Kafka broker | 3+ broker cluster / managed Kafka, replication factor 3 |
| MinIO | S3 / GCS |
| Redis | Managed Redis |
| Qdrant container | Qdrant cluster / managed vector DB |
| Shared secrets in YAML | Secret manager + workload identity |
| `mock` LLM | Hosted or self-hosted model behind the same provider interface |

---

## 13. Design decisions (ADR summary)

| # | Decision | Alternatives considered | Why this, and the cost |
|---|---|---|---|
| 1 | **Kafka events** for business flow | REST calls between services; orchestrator service | Loose coupling, natural audit feed, easy to add consumers. Cost: eventual consistency, harder to trace, at-least-once semantics to handle. |
| 2 | **Schema-per-service** in one Postgres | Shared tables; DB per service | Keeps boundaries honest yet stays cheap to run. Cost: no cross-service FKs or joins (except the read-only AI tooling). |
| 3 | **Flyway + `ddl-auto: validate`** | Hibernate auto-DDL | Migrations are reviewable and repeatable; DB is source of truth. Cost: write SQL by hand. |
| 4 | **Mock LLM by default, pluggable providers** | Require OpenAI | $0 and offline; deterministic tests. Cost: less fluent prose until you plug in a model. |
| 5 | **Rules for facts, LLM for prose** | Let the LLM score risk | Reproducible, explainable, unit-testable, safe from hallucination. Cost: rules need maintenance. |
| 6 | **LangGraph supervisor with a plan** | Single agent with all tools; ad-hoc if/else | Clear specialisation, inspectable steps, multi-agent answers. Cost: more moving parts for a small domain. |
| 7 | **MCP tool server** | Direct DB/HTTP code inside agents | Single constrained capability surface, reusable by other AI clients. Cost: extra hop. |
| 8 | **AI reacts to `invoice.created` (event) instead of being called synchronously by invoice-service** | Synchronous call on create | Invoice creation never waits on or fails because of AI; AI can be down and catch up later. Cost: risk fields appear a few seconds later (UI polls). |
| 9 | **Allow duplicate invoice numbers in the DB** | Unique constraint | Duplicates are a *business signal* to flag, not a data error to reject. Cost: must detect in application logic. |
| 10 | **Trust gateway headers** | Re-validate JWT in every service | Simple services. Cost: network trust assumption (§10). |
| 11 | **Hash embeddings by default** | Require an embedding model | Zero setup; fine for a small keyword-rich corpus. Cost: weaker semantic recall than a real model. |
| 12 | **Audit trigger blocks UPDATE/DELETE** | Only app-level discipline | Enforces immutability even against buggy code. Cost: needs a superuser-ish path for true deletion (intended). |

---

## 14. Limitations and production-hardening checklist

**Correctness / reliability**
- [x] Transactional **outbox** for guaranteed event publication (invoice, payment, vendor)
- [ ] Retry with backoff + **dead-letter topics**; poison-message handling
- [ ] Event **versioning** / schema registry
- [ ] **Saga/compensation** thinking for partial failures (e.g. payment succeeded, invoice update lost)
- [ ] Optimistic locking on invoices (concurrent approve/reject)

**Security**
- [ ] Per-service JWT validation or mTLS; rotate secrets; no secrets in YAML
- [ ] Rate limiting and abuse protection at the gateway
- [ ] Dedicated read-only DB role + curated views for the SQL tool
- [ ] Malware scanning and stricter validation of uploaded files
- [ ] PII handling, encryption at rest, retention policy for audit data

**AI quality**
- [ ] Real OCR / layout-aware extraction for scans and complex PDFs
- [ ] Evaluate agents with a labelled test set; regression suite for rule changes
- [ ] Prompt/response logging with redaction; guardrails for real LLMs
- [ ] Human-in-the-loop queue for low-confidence extractions

**Operations**
- [ ] Metrics, tracing, central logs, alerting on consumer lag
- [ ] CI/CD, container images for the Java services, Kubernetes manifests
- [ ] Backups, HA Postgres/Kafka, load testing

---

## 15. Learning guide

### Suggested reading order
1. `infra/docker-compose.yml` — what infrastructure exists and why.
2. `services/vendor-service` — the cleanest small service (controller → service → repository → event publisher).
3. `services/api-gateway/.../JwtValidationFilter.java` + `services/auth-service` — auth end to end.
4. `services/invoice-service` — state machine, MinIO, consuming events.
5. `services/payment-service` and `audit-service` — idempotent consumers; the audit trigger migration.
6. `ai-service/app/agents/supervisor.py` → individual agents → `app/mcp_client.py`.
7. `mcp-server/app/tools/sql_tool.py` — a worked example of "how do I let an AI run SQL safely?".
8. `scripts/smoke_e2e.py` — the whole system as an executable specification.

### Try it yourself (increasing difficulty)
1. **Watch an event.** Approve an invoice and open Kafka UI — find `invoice.status_changed`, then the resulting `payment.completed`.
2. **Break idempotency on purpose.** Re-produce an old `invoice.status_changed` message with the Kafka console producer. Why is there no second payment?
3. **Add a fraud rule** (e.g. weekend-dated invoices +10). Touch only the pure scoring function and its unit test.
4. **Change the payment limit** in `payment-service/application.yml` and observe the failure path move.
5. **Add a consumer:** a service/listener that posts high-risk invoices somewhere new. Notice that no existing service changes.
6. **Add an MCP tool** (e.g. `currency_convert`) and let the reporting agent use it.
7. **Plug in a real model:** install Ollama, pull `llama3.2` and `nomic-embed-text`, set `LLM_PROVIDER=ollama` and `EMBEDDING_PROVIDER=ollama`. Compare answers; confirm the *facts* did not change.
8. ~~Implement the outbox~~ Done; run `make outbox-drill` to watch it survive a Kafka outage.

### Glossary
- **Choreography** — services react to each other's events; no central conductor.
- **Orchestration** — a central component tells each service what to do (what the LangGraph supervisor does *inside* the AI service).
- **Idempotent** — doing it twice has the same effect as doing it once.
- **At-least-once delivery** — a message may arrive more than once; never zero (if the broker is healthy).
- **Outbox pattern** — write the event to a table in the same DB transaction as the data, relay to the broker afterwards.
- **MCP** — Model Context Protocol; a standard way to expose tools/data to AI clients.
- **RAG** — retrieval-augmented generation: fetch relevant text first, answer from it.
- **Embedding** — a numeric vector representing text meaning; similar text → nearby vectors.
- **LangGraph** — a library for building agent workflows as state graphs (nodes + edges).
- **Schema-per-service** — one logical database schema owned by each service.

---

## Addendum — production-readiness pass (2026-10-01)

This plain-text document predates an independent code review whose findings were then fixed. The authoritative, up-to-date design is **[HLD.html](HLD.html)**. Where this file differs, the HTML wins. Main changes:

- **Gateway/auth:** client `X-User-*`/`X-Internal-Token` headers are stripped; only `typ=access` JWTs with a role are accepted; Redis rate limiting; refresh tokens are single-use, rotated, per-device (`refresh:{email}:{jti}`) with reuse detection; login lockout; admin bootstrapped from environment.
- **Service trust:** identity headers honoured only with the shared `X-Internal-Token`; every Java service listens on loopback; ai-service and mcp-server require the token (health excepted).
- **Data:** per-service runtime DB roles (`svc_*`; audit insert/select only), Flyway as `fap`, `mcp_ro` for the SQL tool (no `auth` schema, read-only, timeouts, temp-file cap); `@Version` on invoices and payments; new indexes; PII removed from vendor events.
- **Messaging:** Kafka auto-topic-creation off with explicit topics plus `.DLT` twins; Java consumers retry with backoff then dead-letter; the AI consumer commits manually and dead-letters to `invoice.created.DLT`; deterministic `invoice.analyzed` event ids. (This supersedes the "no dead-letter topics" item in §7.4; the outbox is still absent.)
- **AI:** bound SQL parameters, bounded/streamed results, fenced prompts, allow-listed email recipients, upload size/magic-byte limits, circuit breaker and long-lived MCP session.
- **Secrets:** generated into an untracked `.env` by `scripts/bootstrap-env.sh`; nothing has a default in code or YAML.
- **Quality:** 632 unit tests, a 25-check end-to-end script, CI workflow, pinned images and lockfiles, non-root Python images.

### Addendum — real open-source model (2026-10-25)

The default language model is no longer the rule-only "mock": the AI service runs **Qwen3.5 4B** (chat) and **nomic-embed-text** (embeddings) through **Ollama** installed natively on the host (`make llm`). Sections 7.2 and 7.5 and ADR D4 above are superseded by HLD.html. Key points: facts still come from rules and SQL, the model only routes and phrases; routing is the union of keyword rules and the model (100% vs 87% accuracy on 23 labelled questions); a circuit breaker, concurrency cap and an offline hash index keep chat, reviews and policy search working if Ollama stops; the mock provider remains as the fallback (`make llm-off`). Measured on an Apple M5 / 16 GB: ~35 tokens/s, ~6 GB RAM while loaded. The MCP server's host port is now 8021 (container 8020).

### Addendum — UI redesign (2026-10-25)

The frontend now has a design system (tokens, light and dark mode, shared primitives, SVG charts), a dark sidebar shell and redesigned pages; see section 5.10 of HLD.html. invoice-service gained `GET /invoices/stats/trend?months=6` and `riskCounts` on `GET /invoices/stats` for the dashboard charts. All pages pass axe-core in light, dark and phone width. Tests: 195 Java, 264 AI, 184 MCP, 102 frontend.

### Addendum — when agents and tools run (2026-11-18)

Agents are started only by the Kafka `invoice.created` event (fraud then compliance) or by the supervisor's plan for a chat question (up to three agents). Each agent's MCP tool calls are fixed in its code; the model never picks tools. `calculate` is used only by the reporting agent, `send_email` only by the supervisor on an explicit request, and `extract_invoice_document` by no built-in agent. The audit agent now answers "could not find invoice N" for a named invoice that does not exist. See section 7.7 of HLD.html and `docs/INTERVIEW-BRIEF.md`.
