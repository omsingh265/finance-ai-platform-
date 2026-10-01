"""Compliance agent: checks an invoice against AP policy rules, or answers policy questions via RAG."""
import asyncio

from app.agents.common import AgentState, missing_invoice_message, money, num, rag, resolve_invoice, to_date

NAME = "compliance"
DESCRIPTION = "Checks invoices against accounts-payable policy (required fields, tax, currency, terms, approval thresholds) and answers policy questions."
TOOLS = ["sql_query", "rag_search", "calculate"]

ALLOWED_CURRENCIES = {"USD", "EUR", "GBP", "INR"}
CFO_THRESHOLD = 10_000
PAYMENT_LIMIT = 50_000
INFORMATIONAL = {"CFO_APPROVAL_REQUIRED", "PAYMENT_LIMIT_EXCEEDED"}

# Query used to find a policy citation for each issue code.
CITATION_QUERIES = {
    "MISSING_FIELDS": "invoice validation required fields invoice number due date",
    "TAX_MISMATCH": "subtotal plus tax must equal total tolerance",
    "TAX_RATE_SUSPICIOUS": "tax amount above 30 percent of subtotal",
    "CURRENCY_NOT_ALLOWED": "allowed currencies USD EUR GBP INR",
    "PAYMENT_TERMS_EXCEEDED": "payment terms longer than 90 days",
    "CFO_APPROVAL_REQUIRED": "approval thresholds CFO approval above 10,000",
    "PAYMENT_LIMIT_EXCEEDED": "payment limit 50,000 single payment CFO override",
}


def check_compliance(inv: dict) -> dict:
    """Pure rule check on an invoice row. Returns {passed, issues:[{code,severity,message}]}."""
    issues: list[dict] = []

    def add(code: str, severity: str, message: str):
        issues.append({"code": code, "severity": severity, "message": message})

    total, subtotal, tax = num(inv.get("total_amount")), num(inv.get("subtotal")), num(inv.get("tax_amount"))
    missing = []
    if not inv.get("invoice_number"):
        missing.append("invoice number")
    if not inv.get("due_date"):
        missing.append("due date")
    if total <= 0:
        missing.append("a positive total")
    if missing:
        add("MISSING_FIELDS", "HIGH", "Invoice is missing " + ", ".join(missing) + ".")
    if abs(subtotal + tax - total) > 0.05:
        add("TAX_MISMATCH", "MEDIUM",
            f"Subtotal {money(subtotal)} + tax {money(tax)} does not equal total {money(total)}.")
    if subtotal > 0 and tax / subtotal > 0.30:
        add("TAX_RATE_SUSPICIOUS", "LOW", f"Tax is {tax / subtotal:.0%} of the subtotal (above 30%).")
    currency = str(inv.get("currency") or "").upper()
    if currency not in ALLOWED_CURRENCIES:
        add("CURRENCY_NOT_ALLOWED", "MEDIUM", f"Currency '{currency}' is not allowed (USD, EUR, GBP, INR only).")
    issue, due = to_date(inv.get("issue_date")), to_date(inv.get("due_date"))
    if issue and due and (due - issue).days > 90:
        add("PAYMENT_TERMS_EXCEEDED", "LOW", f"Payment terms of {(due - issue).days} days exceed the 90 day maximum.")
    if total > CFO_THRESHOLD:
        add("CFO_APPROVAL_REQUIRED", "MEDIUM", f"Total {money(total)} is above {CFO_THRESHOLD:,}; CFO approval required.")
    if total > PAYMENT_LIMIT:
        add("PAYMENT_LIMIT_EXCEEDED", "MEDIUM",
            f"Total {money(total)} is above the {PAYMENT_LIMIT:,} payment limit; a manual override will be needed.")
    passed = not any(i["severity"] in ("HIGH", "MEDIUM") and i["code"] not in INFORMATIONAL for i in issues)
    return {"passed": passed, "issues": issues}




async def add_citations(issues: list[dict]) -> None:
    """Append the best-matching policy section (from rag_search) to each issue message."""
    results = await asyncio.gather(*(rag(CITATION_QUERIES[i["code"]], top_k=1) for i in issues))
    for issue, hits in zip(issues, results):
        if hits:
            issue["message"] += f" [{hits[0]['source']}]"


async def analyze(inv: dict) -> dict:
    result = check_compliance(inv)
    await add_citations(result["issues"])
    return result


def format_result(inv: dict, result: dict) -> str:
    verdict = "PASSED" if result["passed"] else "FAILED"
    lines = [f"Compliance check for invoice {inv.get('invoice_number')}: {verdict}."]
    lines += [f"- [{i['severity']}] {i['code']}: {i['message']}" for i in result["issues"]]
    if not result["issues"]:
        lines.append("- No policy issues found.")
    return "\n".join(lines)


async def run(state: AgentState) -> dict:
    inv = await resolve_invoice(state)
    if inv is not None:
        result = await analyze(inv)
        return {"summary": format_result(inv, result), "data": result}
    if missing := missing_invoice_message(state):
        return {"summary": missing}
    # No invoice: answer the policy question from the knowledge base.
    hits = await rag(state["message"], top_k=3)
    if not hits:
        return {"summary": "I could not find matching policy text (the policy index may still be loading)."}
    lines = ["Relevant policy guidance:"] + [f"- {h['text']} [{h['source']}]" for h in hits]
    return {"summary": "\n".join(lines), "data": {"sources": [h["source"] for h in hits]}}
