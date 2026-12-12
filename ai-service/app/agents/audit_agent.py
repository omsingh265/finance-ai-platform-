"""Audit agent: reads the append-only audit log (audit.audit_logs) for an invoice, a vendor, or overall."""
import re

from app.agents.common import AgentState, missing_invoice_message, resolve_invoice, sql

NAME = "audit"
DESCRIPTION = "Shows the audit trail (who did what, when) for an invoice or vendor from the audit log."
TOOLS = ["sql_query"]

COLUMNS = "event_type, actor, entity_type, entity_id, occurred_at"


async def _vendor_from_message(message: str) -> dict | None:
    """'vendor 3' or a known vendor name mentioned in the message."""
    if m := re.search(r"\bvendor\s*#?(\d+)\b", message, re.I):
        rows = await sql("SELECT id, name FROM vendor.vendors WHERE id = %s", params=[int(m.group(1))])
        return rows[0] if rows else None
    for v in await sql("SELECT id, name FROM vendor.vendors"):
        if v["name"].lower() in message.lower():
            return v
    return None


async def run(state: AgentState) -> dict:
    inv = await resolve_invoice(state)
    if inv is None and (missing := missing_invoice_message(state)):
        return {"summary": missing}  # the user named an invoice that does not exist: don't answer with unrelated events
    if inv is not None:
        scope, where, params = (f"invoice {inv['invoice_number']} (id {inv['id']})",
                                "entity_type = 'INVOICE' AND entity_id = %s", [str(inv["id"])])
    elif vendor := await _vendor_from_message(state["message"]):
        scope, where, params = f"vendor {vendor['name']}", "entity_type = 'VENDOR' AND entity_id = %s", [str(vendor["id"])]
    else:
        scope, where, params = "the whole platform (latest events)", "TRUE", []

    order = "ASC" if inv is not None else "DESC"
    rows = await sql(f"SELECT {COLUMNS} FROM audit.audit_logs WHERE {where} ORDER BY occurred_at {order} LIMIT 25",
                     params=params or None)
    if not rows:
        return {"summary": f"No audit events found for {scope}."}
    lines = [f"Audit trail for {scope} ({len(rows)} events):"]
    lines += [f"- {str(r['occurred_at'])[:19]} | {r['event_type']} | by {r['actor']}"
              + ("" if inv is not None else f" | {r['entity_type']} {r['entity_id']}") for r in rows]
    return {"summary": "\n".join(lines), "data": {"events": len(rows)}}
