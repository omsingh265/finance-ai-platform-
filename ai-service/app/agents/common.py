"""Shared state type and small helpers used by all agents. Data only ever comes from MCP tools."""
import asyncio
import re
from datetime import date
from typing import TypedDict

from app import mcp_client


class AgentState(TypedDict, total=False):
    message: str
    invoice_id: int | None
    invoice_number: str | None  # when the user referred to an invoice by its number
    context: str | None
    plan: list[str]             # ordered agent names chosen by the supervisor
    findings: dict              # agent name -> {"summary": str, "data": {...}}
    tools_used: list
    trace: list                 # [{step, agent, detail}]
    reply: str
    routing: str                # how the plan was chosen: keywords | llm | fallback | greeting


# ---------- MCP helpers ----------

async def sql(query: str, limit: int = 200, params: list | None = None) -> list[dict]:
    """Run a read-only query via the sql_query MCP tool and return rows as dicts.

    Values that come from documents/users (vendor names, invoice numbers ...) MUST be passed in `params`
    and referenced as `%s` placeholders: they are bound by the database driver, never interpolated.
    (With params, a literal percent sign in the query must be written `%%`.)"""
    args: dict = {"query": query, "limit": limit}
    if params is not None:
        args["params"] = list(params)
    res = await mcp_client.call_tool("sql_query", args)
    if "error" in res:
        raise RuntimeError(res["error"])
    cols, rows = res.get("columns", []), res.get("rows", [])
    return [r if isinstance(r, dict) else dict(zip(cols, r)) for r in rows]


async def rag(query: str, top_k: int = 3) -> list[dict]:
    res = await mcp_client.call_tool("rag_search", {"query": query, "top_k": top_k})
    return res.get("results", []) if "error" not in res else []


async def gather(*coros):
    return await asyncio.gather(*coros)


# ---------- vendor name normalisation ----------

_LEGAL_SUFFIXES = {"inc", "incorporated", "ltd", "limited", "llc", "llp", "lp", "plc", "corp", "corporation",
                   "co", "company", "gmbh", "ag", "sa", "bv", "pvt", "pty", "srl", "sarl", "oy", "ab"}


def normalize_vendor(name) -> str:
    """'ACME Office Supplies, Inc.' -> 'acme office supplies'. Case, punctuation and legal suffixes are ignored."""
    words = re.sub(r"[^a-z0-9]+", " ", str(name or "").casefold()).split()
    while len(words) > 1 and words[-1] in _LEGAL_SUFFIXES:
        words.pop()
    return " ".join(words)


def vendor_prefix_pattern(name) -> str | None:
    """LIKE pattern for an SQL prefilter (first word of the normalised name); None for an empty name."""
    norm = normalize_vendor(name)
    return f"{norm.split()[0]}%" if norm else None


# ---------- value helpers ----------

def num(x) -> float:
    try:
        return float(x)
    except (TypeError, ValueError):
        return 0.0


def money(x, currency: str = "") -> str:
    return f"{num(x):,.2f}{(' ' + currency) if currency else ''}"


def to_date(x) -> date | None:
    try:
        return date.fromisoformat(str(x)[:10])
    except ValueError:
        return None


# ---------- invoice lookup ----------

_ID_RE = re.compile(r"\binvoice\s*(?:id\s*)?#?\s*(\d+)\b", re.I)
_NUMBER_RE = re.compile(r"\b(?!PAY-)([A-Z]{2,5}-(?:[A-Z0-9]+-)*\d+[A-Z0-9]*)\b")


def find_invoice_ref(message: str) -> tuple[int | None, str | None]:
    """'invoice 12' -> (12, None); 'INV-2026-0042' -> (None, 'INV-2026-0042')."""
    if m := _ID_RE.search(message):
        return int(m.group(1)), None
    if m := _NUMBER_RE.search(message):
        return None, m.group(1)
    return None, None


async def fetch_invoice(invoice_id: int) -> dict | None:
    rows = await sql("SELECT * FROM invoice.invoices WHERE id = %s", params=[int(invoice_id)])
    if not rows:
        return None
    inv = rows[0]
    inv["items"] = await sql(
        "SELECT description, quantity, unit_price, line_total FROM invoice.invoice_items "
        "WHERE invoice_id = %s ORDER BY id", params=[int(invoice_id)]
    )
    return inv


async def resolve_invoice(state: AgentState) -> dict | None:
    """Invoice from the request id, or from an invoice number mentioned in the message (newest wins)."""
    if state.get("invoice_id"):
        return await fetch_invoice(state["invoice_id"])
    if state.get("invoice_number"):
        rows = await sql("SELECT id FROM invoice.invoices WHERE invoice_number = %s ORDER BY id DESC LIMIT 1",
                         params=[state["invoice_number"]])
        if rows:
            return await fetch_invoice(int(rows[0]["id"]))
    return None


def invoice_label(inv: dict) -> str:
    return f"invoice {inv.get('invoice_number')} (id {inv.get('id')})"


def missing_invoice_message(state: AgentState) -> str | None:
    """Explain why no invoice was found; None when the user did not refer to a specific invoice."""
    ref = state.get("invoice_id") or state.get("invoice_number")
    return f"I could not find invoice {ref}." if ref else None
