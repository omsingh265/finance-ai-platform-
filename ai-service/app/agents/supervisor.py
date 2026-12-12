"""LangGraph supervisor: plan -> run the chosen agents in order -> synthesize an answer.

    supervisor --(next)--> <agent> --(next)--> <agent> ... --> synthesize --> END
"""
import logging
import re
import uuid

from langgraph.graph import END, StateGraph

from app import mcp_client
from app.agents import (audit_agent, compliance_agent, fraud_agent, invoice_agent,
                        reconciliation_agent, reporting_agent)
from app.agents.common import AgentState, find_invoice_ref, sql
from app.config import settings
from app.llm import complete, model_name, parse_json_object
from app.llm_safety import DATA_NOTICE, fence, reply_keeps_codes

log = logging.getLogger(__name__)

AGENTS = {a.NAME: a for a in (invoice_agent, fraud_agent, compliance_agent, audit_agent,
                              reporting_agent, reconciliation_agent)}

# ---------- planning ----------

# Greeting / "what can you do" small talk. It only counts when no keyword agent matched, so "hello, review invoice 5" still works.
GREETING = re.compile(
    r"^\s*(?:(?:hi|hello|hey|good (?:morning|afternoon|evening))\b[^\n]{0,80}|help\b[\s!?.]*|"
    r"(?:what can you do|who are you|what are you)\b[^\n]{0,40})$", re.I)
REVIEW = re.compile(r"\b(review|analy[sz]e|assess|check)\b.*\binvoice\b|\binvoice\b.*\b(review|analy[sz]e|assess)\b", re.I)
RISKIEST = re.compile(r"riskiest|highest[- ]risk|most risky|worst|top risk", re.I)
KEYWORDS = {  # checked in this order; several agents may match
    "fraud": r"fraud|risk|suspicious|duplicate|anomal|outlier",
    "compliance": r"compliance|complian|policy|policies|tax|threshold|allowed|limit|approval",
    "audit": r"audit|history|trail|\bwho\b(?!\s+are\s+you)|\bwhen\b|timeline",
    "reporting": r"report|summary|summari[sz]e|spend|total|\btop\b|by vendor|by month|by status|breakdown",
    "reconciliation": r"reconcil|mismatch|unpaid|missing payment|failed payment|payment.*(fail|missing)|(no|without|not).{0,20}payment|payment.{0,20}(not|never)",
    "invoice": r"invoice|status|pending|list|overdue|approved|rejected|paid",
}


def keyword_plan(message: str, has_invoice: bool) -> list[str]:
    if REVIEW.search(message) and has_invoice:
        return ["fraud", "compliance", "invoice"]
    plan = [name for name, pattern in KEYWORDS.items() if name != "invoice" and re.search(pattern, message, re.I)]
    if not plan and re.search(KEYWORDS["invoice"], message, re.I):
        plan = ["invoice"]
    return plan


AGENT_HELP = {
    "invoice": "look up invoices: status, line items, pending / approved / overdue lists",
    "fraud": "fraud risk, duplicate or suspicious invoices, vendor red flags",
    "compliance": "policy, tax, approval thresholds, payment limits, allowed currencies",
    "audit": "audit trail: who did what and when",
    "reporting": "spend totals and breakdowns by vendor, status or month",
    "reconciliation": "approved invoices without a completed payment, failed payments, amount mismatches",
}
MAX_AGENTS = 3
ROUTE_SCHEMA = {
    "type": "object",
    "properties": {"agents": {"type": "array", "maxItems": MAX_AGENTS, "items": {"type": "string", "enum": list(AGENT_HELP)}}},
    "required": ["agents"],
}


async def llm_plan(message: str) -> list[str] | None:
    """Ask the model which agents are needed. None when no model answered; the keyword plan still applies."""
    answer = await complete(
        "You route finance questions to specialist agents. Agents: "
        + "; ".join(f"{name} = {help_}" for name, help_ in AGENT_HELP.items())
        + f'. Pick the 1 to {MAX_AGENTS} agents needed and reply as JSON: {{"agents": ["name", ...]}}. '
        'Use only the names above. Use an empty list for greetings or off-topic questions. ' + DATA_NOTICE,
        fence({"user_question": message[:2000]}),
        json_format=ROUTE_SCHEMA, max_tokens=60, timeout=settings.llm_routing_timeout_seconds,
    )
    if not answer:
        return None
    data = parse_json_object(answer)
    names = data.get("agents") if data else re.findall(r"[a-z]+", answer.lower())
    chosen = []
    for item in names if isinstance(names, list) else []:
        if isinstance(item, dict):  # small models sometimes answer [{"name": "fraud"}]
            item = item.get("name") or item.get("agent")
        if isinstance(item, str) and item.strip().lower() in AGENTS:
            chosen.append(item.strip().lower())
    return list(dict.fromkeys(chosen)) or None


def merge_plans(keyword: list[str], llm: list[str] | None) -> list[str]:
    """Keyword agents first (they are deterministic and catch the clear intents), then any extra agent the model
    wants, capped at MAX_AGENTS. The model can add context but can never drop an agent the keywords asked for."""
    plan = list(keyword)
    for agent in llm or []:
        if agent not in plan:
            plan.append(agent)
    return plan[:MAX_AGENTS]


async def riskiest_pending_invoice() -> int | None:
    rows = await sql("SELECT id FROM invoice.invoices WHERE status = 'PENDING' "
                     "ORDER BY COALESCE(risk_score, 0) DESC, id DESC LIMIT 1")
    return int(rows[0]["id"]) if rows else None


async def supervisor_node(state: AgentState) -> dict:
    message = state["message"]
    invoice_id, number = state.get("invoice_id"), None
    if not invoice_id:
        invoice_id, number = find_invoice_ref(message)
    if not invoice_id and not number and RISKIEST.search(message):
        invoice_id = await riskiest_pending_invoice()

    plan, routing = None, "keywords"
    keywords = keyword_plan(message, bool(invoice_id or number))
    if not keywords and GREETING.match(message):
        plan, routing = [], "greeting"
    else:
        from_llm = await llm_plan(message)  # None in mock mode, when the breaker is open, or on any LLM failure
        plan = merge_plans(keywords, from_llm)
        routing = "llm+keywords" if from_llm else "keywords"
    if not plan and routing != "greeting":
        plan, routing = ["compliance"], "fallback"  # unknown intent -> policy Q&A via rag_search

    detail = {"greeting": "Greeting, no agents needed.", "fallback": "No clear intent; answering from the policy knowledge base."}.get(
        routing, f"Routed by {routing} to: {', '.join(plan)}.")
    return {"plan": plan, "routing": routing, "invoice_id": invoice_id, "invoice_number": number,
            "findings": {}, "trace": [{"step": "supervisor", "agent": "supervisor", "detail": detail}]}


def next_step(state: AgentState) -> str:
    done = len(state["findings"])
    return state["plan"][done] if done < len(state["plan"]) else "synthesize"


def make_agent_node(agent):
    async def node(state: AgentState) -> dict:
        try:
            finding = await agent.run(state)
            detail = finding["summary"].splitlines()[0]
        except Exception as exc:  # a failing agent must not break the whole chat
            log.exception("Agent %s failed", agent.NAME)
            finding = {"summary": f"The {agent.NAME} agent could not complete: {exc}", "error": True}
            detail = f"failed: {exc}"
        return {"findings": {**state["findings"], agent.NAME: finding},
                "trace": state["trace"] + [{"step": "agent", "agent": agent.NAME, "detail": detail}]}
    return node


# ---------- synthesis ----------

HELLO = ("Hello! I'm the Finance AI assistant. I can review invoices for fraud and compliance, show audit trails, "
         "build spend reports, reconcile payments and answer accounts-payable policy questions. "
         "Try: 'analyze invoice 1', 'show high-risk invoices', 'reconcile payments' or 'what is the CFO approval threshold?'.")

TITLES = {"invoice": "Invoices", "fraud": "Fraud review", "compliance": "Compliance review",
          "audit": "Audit trail", "reporting": "Report", "reconciliation": "Reconciliation"}


def template_reply(state: AgentState) -> str:
    if state["routing"] == "greeting":
        return HELLO
    findings = state["findings"]
    if len(findings) == 1:
        return next(iter(findings.values()))["summary"]
    return "\n\n".join(f"**{TITLES[name]}**\n{f['summary']}" for name, f in findings.items())


async def synthesize_node(state: AgentState) -> dict:
    reply = template_reply(state)
    used_llm = False
    if state["routing"] != "greeting" and state["findings"]:
        facts = {n: f["summary"] for n, f in state["findings"].items()}
        composed = await complete(
            "You are a finance assistant. Format: first line is a direct answer to the question, then at most 4 "
            "bullets with the most relevant facts (invoice numbers, amounts, risk levels, rule codes). "
            "Use ONLY the facts in agent_findings and skip anything that does not help answer the question. "
            "Never invent numbers, names or rule codes. "
            "Keep numbers, flags, rule codes and policy citations exactly as given. "
            "If the findings do not answer the question, say so plainly. "
            "Answer directly: never mention 'findings', 'the data' or 'provided information'. " + DATA_NOTICE,
            fence({"question": state["message"][:2000], "agent_findings": facts}),
            max_tokens=450,
        )
        # An LLM answer is only used if it still carries every rule code the agents reported.
        if composed and reply_keeps_codes(composed, "\n".join(facts.values())):
            reply, used_llm = composed, True
    reply = await maybe_email(state, reply)
    trace = state["trace"] + [{"step": "synthesize", "agent": "supervisor",
                               "detail": "Composed answer with LLM." if used_llm else "Composed answer from templates."}]
    return {"reply": reply, "trace": trace}


_ADDRESS = re.compile(r"[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)")
# "send/email/mail" used as a command: at the start of a clause, after please/can you/and/then.
_EMAIL_COMMAND = re.compile(
    r"(?:^|[.;!?]\s+|\b(?:please|and|then)\s+|\b(?:can|could|would|will) you\s+(?:please\s+)?)"
    r"(?:send|email|e-mail|mail)\b", re.I)
_EMAIL_OBJECT = re.compile(r"\b(it|this|that|these|results?|report|summary|answer|findings|me|us|them)\b", re.I)
DEFAULT_RECIPIENT = "finance-team@example.com"


def email_recipients(message: str) -> list[str] | None:
    """None when the user did not explicitly ask to email something; otherwise the requested addresses."""
    if not _EMAIL_COMMAND.search(message):
        return None
    found = [m.group(0) for m in _ADDRESS.finditer(message)]
    if not found and not _EMAIL_OBJECT.search(message):
        return None
    return list(dict.fromkeys(found)) or [DEFAULT_RECIPIENT]


def recipient_allowed(address: str) -> bool:
    domain = address.rpartition("@")[2].lower()
    return domain in settings.email_domain_list


async def maybe_email(state: AgentState, reply: str) -> str:
    """Only when the user explicitly asks, and only to allow-listed domains (EMAIL_ALLOWED_DOMAINS).
    The decision looks at the user's message only, never at document/DB content."""
    recipients = email_recipients(state["message"])
    if not recipients:
        return reply
    blocked = [r for r in recipients if not recipient_allowed(r)]
    if blocked:
        allowed = ", ".join(sorted(settings.email_domain_list))
        return f"{reply}\n\nNot sent: recipients must be in an allowed domain ({allowed})."
    notes = []
    for to in recipients[:3]:
        res = await mcp_client.call_tool("send_email", {"to": to, "subject": "Finance AI assistant report", "body": reply})
        notes.append(f"Emailed to {to} ({res.get('status', 'queued')})." if "error" not in res
                     else "Could not send email.")
    return f"{reply}\n\n" + " ".join(notes)


# ---------- graph ----------

def build_graph():
    g = StateGraph(AgentState)
    g.add_node("supervisor", supervisor_node)
    g.add_node("synthesize", synthesize_node)
    for name, agent in AGENTS.items():
        g.add_node(name, make_agent_node(agent))
    g.set_entry_point("supervisor")
    targets = {name: name for name in AGENTS} | {"synthesize": "synthesize"}
    for source in ["supervisor", *AGENTS]:
        g.add_conditional_edges(source, next_step, targets)
    g.add_edge("synthesize", END)
    return g.compile()


_graph = None


async def run_chat(message: str, invoice_id: int | None = None, context: str | None = None,
                   session_id: str | None = None) -> dict:
    global _graph
    _graph = _graph or build_graph()
    usage = mcp_client.start_usage_tracking()
    state = await _graph.ainvoke({"message": message, "invoice_id": invoice_id, "context": context,
                                  "findings": {}, "trace": []})
    plan = state["plan"]
    return {
        "reply": state["reply"],
        "session_id": session_id or str(uuid.uuid4()),
        "model": model_name(),
        "agent": plan[0] if plan else "supervisor",
        "agents_used": plan,
        "tools_used": usage,
        "trace": state["trace"],
        "tokens_used": None,
    }
