"""Invoice analysis = fraud agent + compliance agent, then a short summary. Also publishes invoice.analyzed."""
import json
import logging
import time
import uuid
from datetime import datetime, timezone

from app.agents import compliance_agent, fraud_agent
from app.agents.common import fetch_invoice, money
from app import kafka_bus
from app.llm import complete, model_name
from app.llm_safety import DATA_NOTICE, fence, verify_summary

log = logging.getLogger(__name__)
TOPIC = "invoice.analyzed"


class InvoiceNotFound(Exception):
    pass


def template_summary(inv: dict, fraud: dict, compliance: dict) -> str:
    parts = [f"Risk {fraud['riskLevel']} ({fraud['riskScore']}/100) for {str(inv.get('vendor_name'))[:80]} invoice "
             f"{str(inv.get('invoice_number'))[:60]} of {money(inv.get('total_amount'), inv.get('currency') or '')}."]
    if fraud["flags"]:
        parts.append("Flags: " + ", ".join(f["code"] for f in fraud["flags"]) + ".")
    if compliance["passed"]:
        parts.append("Compliance passed.")
    else:
        parts.append("Compliance issues: " + ", ".join(i["code"] for i in compliance["issues"]
                                                      if i["severity"] in ("HIGH", "MEDIUM")) + ".")
    if any(i["code"] == "CFO_APPROVAL_REQUIRED" for i in compliance["issues"]):
        parts.append("CFO approval required.")
    return " ".join(parts)


async def build_summary(inv: dict, fraud: dict, compliance: dict) -> str:
    """Deterministic template; an LLM rewrite is used only if it stays consistent with the rule output."""
    template = template_summary(inv, fraud, compliance)
    facts = {"vendor_name": str(inv.get("vendor_name"))[:80], "invoice_number": str(inv.get("invoice_number"))[:60],
             "summary": template}
    improved = await complete(
        "Rewrite the `summary` of this invoice risk assessment as 2 short sentences for a finance manager. "
        "Keep the risk level, every rule code and every number exactly as given; never change the verdict. "
        + DATA_NOTICE,
        fence(facts), max_tokens=160)
    if improved and verify_summary(improved, fraud["riskLevel"], fraud["flags"], compliance["issues"],
                                   compliance["passed"]):
        return improved.strip()
    if improved:
        log.info("LLM summary rejected (inconsistent with rule output); using template")
    return template


async def analyze_invoice(invoice_id: int) -> dict:
    """Raises InvoiceNotFound if the invoice row cannot be read through the MCP sql tool.
    Transient tool failures propagate as RuntimeError so the caller can retry."""
    inv = await fetch_invoice(invoice_id)
    if inv is None:
        raise InvoiceNotFound(f"Invoice {invoice_id} not found")

    fraud = await fraud_agent.analyze(inv)
    compliance = await compliance_agent.analyze(inv)
    return {"invoice_id": invoice_id, "riskScore": fraud["riskScore"], "riskLevel": fraud["riskLevel"],
            "flags": fraud["flags"], "compliance": compliance,
            "summary": await build_summary(inv, fraud, compliance), "model": model_name()}


# ---------- Kafka publishing ----------

def event_id(invoice_id: int, source_event_id: str) -> str:
    """Deterministic: a redelivered/reprocessed source event yields the same id, so audit's UNIQUE(event_id) dedupes."""
    return str(uuid.uuid5(uuid.NAMESPACE_URL, f"invoice.analyzed:{invoice_id}:{source_event_id}"))


def manual_source(invoice_id: int, force: bool = False) -> str:
    """Source id for the manual /ai/analyze endpoint. Repeating it is idempotent (same event id, audit dedupes);
    `force` makes the repeat a distinct event on purpose."""
    return f"manual:{invoice_id}" + (f":{uuid.uuid4()}" if force else "")


def envelope(result: dict, source_event_id: str) -> dict:
    return {
        "eventId": event_id(result["invoice_id"], source_event_id),
        "eventType": TOPIC,
        "occurredAt": datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
        "actor": "ai-service",
        "entityType": "INVOICE",
        "entityId": str(result["invoice_id"]),
        "data": {"invoiceId": result["invoice_id"], "riskScore": result["riskScore"],
                 "riskLevel": result["riskLevel"], "flags": result["flags"],
                 "compliance": result["compliance"], "summary": result["summary"], "model": result["model"]},
    }


def publish_analysis(result: dict, source_event_id: str, attempts: int = 3) -> None:
    """Blocking publish with a few quick retries (kafka_bus rebuilds the producer after a failure)."""
    msg = envelope(result, source_event_id)
    for attempt in range(1, attempts + 1):
        try:
            kafka_bus.send_sync(TOPIC, msg["entityId"].encode(), json.dumps(msg).encode())
            log.info("Published %s for invoice %s", TOPIC, msg["entityId"])
            return
        except Exception as exc:
            log.warning("Publish attempt %d/%d failed: %s", attempt, attempts, type(exc).__name__)
            if attempt == attempts:
                raise
            time.sleep(attempt)
