"""Reconciliation agent: finds invoices and payments that do not line up."""
from app.agents.common import AgentState, gather, money, sql

NAME = "reconciliation"
DESCRIPTION = "Reconciles invoices with payments: approved but unpaid, amount mismatches, failed payments, paid without a payment record."
TOOLS = ["sql_query"]

QUERIES = {
    "unpaid": (
        "Approved invoices without a completed payment",
        "SELECT i.id, i.invoice_number, i.vendor_name, i.total_amount, p.status AS payment_status "
        "FROM invoice.invoices i LEFT JOIN payment.payments p ON p.invoice_id = i.id "
        "WHERE i.status = 'APPROVED' AND (p.id IS NULL OR p.status <> 'COMPLETED') ORDER BY i.id",
    ),
    "mismatch": (
        "Payments whose amount differs from the invoice total",
        "SELECT i.id, i.invoice_number, i.vendor_name, i.total_amount, p.amount AS payment_amount "
        "FROM invoice.invoices i JOIN payment.payments p ON p.invoice_id = i.id "
        "WHERE p.amount <> i.total_amount ORDER BY i.id",
    ),
    "failed": (
        "Failed payments",
        "SELECT id, invoice_id, invoice_number, vendor_name, amount, failure_reason "
        "FROM payment.payments WHERE status = 'FAILED' ORDER BY id",
    ),
    "paid_no_payment": (
        "Invoices marked PAID without a payment record",
        "SELECT i.id, i.invoice_number, i.vendor_name, i.total_amount FROM invoice.invoices i "
        "LEFT JOIN payment.payments p ON p.invoice_id = i.id WHERE i.status = 'PAID' AND p.id IS NULL ORDER BY i.id",
    ),
}


def describe_row(kind: str, r: dict) -> str:
    base = f"- invoice #{r.get('invoice_id', r.get('id'))} {r['invoice_number']} ({r['vendor_name']})"
    if kind == "unpaid":
        return f"{base}: {money(r['total_amount'])}, payment {r['payment_status'] or 'not created yet'}"
    if kind == "mismatch":
        return f"{base}: invoice {money(r['total_amount'])} vs payment {money(r['payment_amount'])}"
    if kind == "failed":
        return f"{base}: {money(r['amount'])} - {r['failure_reason']}"
    return f"{base}: {money(r['total_amount'])}"


async def run(state: AgentState) -> dict:
    results = await gather(*(sql(q) for _, q in QUERIES.values()))
    lines, total_issues = [], 0
    for (kind, (title, _)), rows in zip(QUERIES.items(), results):
        total_issues += len(rows)
        lines.append(f"{title}: {len(rows)}")
        lines += [describe_row(kind, r) for r in rows]
    head = "Reconciliation found no discrepancies." if total_issues == 0 else f"Reconciliation found {total_issues} item(s) needing attention."
    return {"summary": "\n".join([head] + lines), "data": {"issues": total_issues}}
