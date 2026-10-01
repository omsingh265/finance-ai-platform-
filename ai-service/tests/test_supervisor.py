"""Planner unit tests plus an end-to-end graph run against a fake MCP tool client."""
import pytest

from app import mcp_client
from app.agents import supervisor
from app.agents.common import find_invoice_ref
from app.agents.supervisor import keyword_plan


@pytest.mark.parametrize("message,has_invoice,expected", [
    ("analyze invoice 12", True, ["fraud", "compliance", "invoice"]),
    ("Is this invoice suspicious?", True, ["fraud"]),
    ("what is the tax policy?", False, ["compliance"]),
    ("who approved invoice 4 and show the history", True, ["audit"]),
    ("spend by vendor", False, ["reporting"]),
    ("reconcile payments", False, ["reconciliation"]),
    ("Which approved invoices have no completed payment?", False, ["reconciliation"]),
    ("list overdue invoices", False, ["invoice"]),
    ("tell me a joke", False, []),
])
def test_keyword_plan(message, has_invoice, expected):
    assert keyword_plan(message, has_invoice) == expected


def test_find_invoice_ref():
    assert find_invoice_ref("review invoice 12") == (12, None)
    assert find_invoice_ref("Invoice #7 status") == (7, None)
    assert find_invoice_ref("what about INV-2026-0042?") == (None, "INV-2026-0042")
    assert find_invoice_ref("hello") == (None, None)


INVOICE = {"id": 5, "invoice_number": "SH-001", "vendor_id": None, "vendor_name": "Shady Holdings LLC",
           "issue_date": "2026-09-20", "due_date": "2026-09-10", "currency": "USD", "subtotal": 75000,
           "tax_amount": 0, "total_amount": 75000, "status": "PENDING"}


async def fake_call_tool(name, args):
    mcp_client._record(name, args, True)
    if name == "sql_query":
        q = args["query"]
        if "FROM invoice.invoice_items" in q:
            return {"columns": [], "rows": [{"description": "Consulting", "quantity": 1, "unit_price": 75000, "line_total": 75000}]}
        assert "Shady" not in q and "SH-001" not in q, "document values must be bound as parameters"
        if q.startswith("SELECT * FROM invoice.invoices WHERE id = %s"):
            return {"columns": [], "rows": [INVOICE] if args["params"] == [5] else []}
        return {"columns": [], "rows": []}
    if name == "erp_lookup":
        return {"source": "MOCK_ERP", "results": []}
    if name == "rag_search":
        return {"results": [{"text": "Approval thresholds text", "source": "AP-POLICY §3", "score": 0.9}]}
    return {"error": "unexpected"}


@pytest.fixture
def fake_mcp(monkeypatch):
    monkeypatch.setattr(mcp_client, "call_tool", fake_call_tool)


async def test_chat_review_invoice(fake_mcp):
    out = await supervisor.run_chat("please analyze invoice 5")
    assert out["agents_used"] == ["fraud", "compliance", "invoice"]
    assert out["model"] == "mock:rules"
    assert "HIGH" in out["reply"] and "UNKNOWN_VENDOR" in out["reply"] and "AP-POLICY §3" in out["reply"]
    assert {t["tool"] for t in out["tools_used"]} >= {"sql_query", "erp_lookup", "rag_search"}
    assert [t["agent"] for t in out["trace"]] == ["supervisor", "fraud", "compliance", "invoice", "supervisor"]


async def test_chat_greeting_uses_no_tools(fake_mcp):
    out = await supervisor.run_chat("hello")
    assert out["agents_used"] == [] and out["agent"] == "supervisor" and out["tools_used"] == []


async def test_chat_unknown_intent_falls_back_to_policy_qa(fake_mcp):
    out = await supervisor.run_chat("what is the CFO approval threshold?")
    assert "AP-POLICY §3" in out["reply"]


async def test_chat_degrades_when_tools_fail(monkeypatch):
    async def broken(name, args):
        return {"error": "MCP call failed: down"}
    monkeypatch.setattr(mcp_client, "call_tool", broken)
    out = await supervisor.run_chat("analyze invoice 5")
    assert "could not complete" in out["reply"]
