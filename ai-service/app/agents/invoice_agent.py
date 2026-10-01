"""Invoice agent: look up one invoice or list invoices by status / risk / overdue."""
import re

from app.agents.common import AgentState, missing_invoice_message, money, num, resolve_invoice, sql

NAME = "invoice"
DESCRIPTION = "Looks up invoices by id or number, describes line items, and lists pending / approved / high-risk / overdue invoices."
TOOLS = ["sql_query", "calculate"]

LIST_FILTERS = [  # (keyword regex, label, SQL WHERE)
    (r"high[- ]risk|risky", "high-risk invoices", "risk_level = 'HIGH'"),
    (r"overdue|past due|\blate\b", "overdue invoices", "due_date < current_date AND status IN ('PENDING','APPROVED')"),
    (r"pending|awaiting|to approve", "pending invoices", "status = 'PENDING'"),
    (r"approved", "approved invoices", "status = 'APPROVED'"),
    (r"rejected", "rejected invoices", "status = 'REJECTED'"),
    (r"\bpaid\b", "paid invoices", "status = 'PAID'"),
]


def describe(inv: dict) -> str:
    cur = inv.get("currency") or ""
    lines = [
        f"Invoice {inv.get('invoice_number')} (id {inv.get('id')}) from {inv.get('vendor_name')}: "
        f"total {money(inv.get('total_amount'), cur)}, status {inv.get('status')}.",
        f"- Issued {inv.get('issue_date')}, due {inv.get('due_date')}; subtotal {money(inv.get('subtotal'))}, tax {money(inv.get('tax_amount'))}.",
    ]
    if inv.get("risk_level"):
        lines.append(f"- AI risk: {inv['risk_level']} ({inv.get('risk_score')}/100). {inv.get('ai_summary') or ''}".rstrip())
    for item in inv.get("items", []):
        lines.append(f"- Line: {item['description']} x{num(item['quantity']):g} @ {money(item['unit_price'])} = {money(item['line_total'])}")
    return "\n".join(lines)


async def run(state: AgentState) -> dict:
    inv = await resolve_invoice(state)
    if inv is not None:
        return {"summary": describe(inv), "data": {"invoice_id": inv["id"], "status": inv.get("status")}}
    if missing := missing_invoice_message(state):
        return {"summary": missing}

    msg = state["message"].lower()
    label, where = "most recent invoices", "TRUE"
    for pattern, lab, cond in LIST_FILTERS:
        if re.search(pattern, msg):
            label, where = lab, cond
            break
    rows = await sql(
        "SELECT id, invoice_number, vendor_name, total_amount, currency, status, due_date, risk_level "
        f"FROM invoice.invoices WHERE {where} ORDER BY id DESC LIMIT 10"
    )
    if not rows:
        return {"summary": f"No {label} found."}
    lines = [f"{len(rows)} {label} (newest first):"]
    lines += [f"- #{r['id']} {r['invoice_number']} | {r['vendor_name']} | {money(r['total_amount'], r['currency'])} | "
              f"{r['status']} | due {r['due_date']}" + (f" | risk {r['risk_level']}" if r.get("risk_level") else "")
              for r in rows]
    return {"summary": "\n".join(lines), "data": {"count": len(rows)}}
