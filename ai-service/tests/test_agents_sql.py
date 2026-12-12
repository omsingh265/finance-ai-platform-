"""Agents must never interpolate document/user-derived values into SQL: they go through `params`."""
import pytest

from app import mcp_client
from app.agents import audit_agent, compliance_agent, fraud_agent, invoice_agent, reconciliation_agent, reporting_agent
from app.agents.common import fetch_invoice, resolve_invoice

NASTY_VENDOR = 'Cost$Less "Ltd" O\'Brien \\ %s %% ; DROP TABLE invoice.invoices; --'
NASTY_NUMBER = "INV-\"1'\\$2"
INVOICE = {"id": 5, "invoice_number": NASTY_NUMBER, "vendor_id": None, "vendor_name": NASTY_VENDOR,
           "issue_date": "2026-09-01", "due_date": "2026-10-01", "currency": "USD", "subtotal": 100,
           "tax_amount": 0, "total_amount": 100, "status": "PENDING"}


class FakeTools:
    def __init__(self):
        self.calls = []

    async def __call__(self, name, args):
        self.calls.append((name, args))
        if name == "sql_query":
            q = args["query"]
            assert q.count("%s") == len(args.get("params") or []), q
            if "FROM invoice.invoices WHERE id = %s" in q and q.startswith("SELECT *"):
                return {"columns": [], "rows": [INVOICE]}
            return {"columns": [], "rows": []}
        if name == "erp_lookup":
            return {"results": []}
        return {"results": []}

    def queries(self):
        return [a for n, a in self.calls if n == "sql_query"]


@pytest.fixture
def tools(monkeypatch):
    t = FakeTools()
    monkeypatch.setattr(mcp_client, "call_tool", t)
    return t


def assert_clean(tools, *values):
    for args in tools.queries():
        for v in values:
            assert v not in args["query"], f"raw value leaked into SQL: {args['query']}"
        assert '"' not in args["query"] and "$" not in args["query"] and "\\" not in args["query"]


async def test_fraud_analysis_binds_vendor_and_number_as_params(tools):
    result = await fraud_agent.analyze(INVOICE)
    assert result["riskLevel"] in ("LOW", "MEDIUM", "HIGH")  # analysed fine despite " \ $ ' in values
    assert_clean(tools, "Cost", "Less", "Brien", "DROP", "INV-", NASTY_NUMBER)
    bound = [p for a in tools.queries() for p in a.get("params", [])]
    assert "INV-\"1'\\$2".upper() in bound  # normalised number is a bound value
    assert any(isinstance(p, str) and p.startswith("cost%") for p in bound)  # first-word prefix pattern
    # the ERP tool receives the raw name as a structured argument (no SQL involved)
    assert ("erp_lookup", {"entity": "vendor", "query": NASTY_VENDOR}) in tools.calls


async def test_fraud_skips_duplicate_query_without_number_and_erp_without_name(tools):
    inv = {**INVOICE, "invoice_number": None, "vendor_name": "", "vendor_id": None}
    result = await fraud_agent.analyze(inv)
    assert "DUPLICATE_INVOICE" not in {f["code"] for f in result["flags"]}
    assert not any("invoice_number" in a["query"] for a in tools.queries())
    assert not [c for c in tools.calls if c[0] == "erp_lookup"]
    assert {f["code"] for f in result["flags"]} >= {"UNKNOWN_VENDOR"}


async def test_invoice_lookup_by_number_is_parameterised(tools):
    await resolve_invoice({"invoice_number": NASTY_NUMBER})
    (args,) = tools.queries()
    assert args["params"] == [NASTY_NUMBER] and NASTY_NUMBER not in args["query"]
    tools.calls.clear()
    await fetch_invoice(5)
    assert all(a["params"] == [5] for a in tools.queries())


async def test_audit_agent_binds_entity_id(tools):
    await audit_agent.run({"message": "audit trail", "invoice_id": 5})
    audit_q = [a for a in tools.queries() if "audit.audit_logs" in a["query"]][0]
    assert audit_q["params"] == ["5"] and "%s" in audit_q["query"]


@pytest.fixture
def no_invoices(monkeypatch):
    """Fake MCP where nothing exists (no invoices, vendors or audit rows); records every SQL query."""
    queries: list[str] = []

    async def fake(name, args):
        queries.append(args.get("query", ""))
        return {"columns": [], "rows": []}

    monkeypatch.setattr(mcp_client, "call_tool", fake)
    return queries


async def test_audit_agent_reports_a_missing_invoice_instead_of_unrelated_events(no_invoices):
    out = await audit_agent.run({"message": "audit trail for invoice 999", "invoice_id": 999})
    assert out["summary"] == "I could not find invoice 999."
    assert not any("audit.audit_logs" in q for q in no_invoices)


async def test_audit_agent_reports_a_missing_invoice_number(no_invoices):
    out = await audit_agent.run({"message": "history of INV-2026-0042", "invoice_number": "INV-2026-0042"})
    assert out["summary"] == "I could not find invoice INV-2026-0042."
    assert not any("audit.audit_logs" in q for q in no_invoices)


async def test_audit_agent_without_a_named_invoice_still_shows_the_platform_view(no_invoices):
    out = await audit_agent.run({"message": "show recent audit events"})
    assert "No audit events found for the whole platform" in out["summary"]
    assert any("audit.audit_logs" in q for q in no_invoices)


async def test_params_omitted_when_not_needed(tools):
    from app.agents.common import sql
    await sql("SELECT 1 AS x")
    assert "params" not in tools.queries()[0]


async def test_compliance_citations_run_concurrently(monkeypatch):
    import asyncio

    inflight = {"now": 0, "max": 0}

    async def slow_rag(query, top_k=3):
        inflight["now"] += 1
        inflight["max"] = max(inflight["max"], inflight["now"])
        await asyncio.sleep(0.05)
        inflight["now"] -= 1
        return [{"source": "AP-POLICY §1"}]

    monkeypatch.setattr(compliance_agent, "rag", slow_rag)
    issues = [{"code": c, "severity": "LOW", "message": "m"} for c in
              ("MISSING_FIELDS", "TAX_MISMATCH", "CURRENCY_NOT_ALLOWED", "CFO_APPROVAL_REQUIRED")]
    await compliance_agent.add_citations(issues)
    assert inflight["max"] == 4 and all(i["message"].endswith("[AP-POLICY §1]") for i in issues)


# ---------- declared TOOLS metadata (served by GET /ai/agents) must match reality ----------

MCP_TOOLS = {"sql_query", "extract_invoice_document", "rag_search", "send_email", "calculate", "erp_lookup"}
ALL_AGENTS = [invoice_agent, fraud_agent, compliance_agent, audit_agent, reporting_agent, reconciliation_agent]


@pytest.mark.parametrize("agent", ALL_AGENTS, ids=lambda a: a.NAME)
def test_declared_tools_are_real_mcp_tools(agent):
    assert agent.TOOLS and set(agent.TOOLS) <= MCP_TOOLS


async def test_fraud_agent_declares_exactly_the_tools_it_calls(tools):
    await fraud_agent.analyze(INVOICE)
    assert {name for name, _ in tools.calls} == set(fraud_agent.TOOLS)


async def test_audit_agent_only_uses_declared_tools(tools):
    await audit_agent.run({"message": "audit trail", "invoice_id": 5})
    assert {name for name, _ in tools.calls} <= set(audit_agent.TOOLS)

