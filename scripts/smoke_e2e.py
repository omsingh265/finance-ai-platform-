#!/usr/bin/env python3
"""End-to-end smoke test through the API gateway. Exercises every service, Kafka, MinIO and the AI agents.
Leaves a few extra invoices behind (it is a demo DB). Exit code 0 = all checks passed.

Usage: python3 scripts/smoke_e2e.py
"""
import os
import sys
import time

sys.path.insert(0, os.path.dirname(__file__))
from _api import Api, ApiError  # noqa: E402

SAMPLES = os.path.join(os.path.dirname(__file__), "..", "samples", "invoices")
failures = []


def check(name, ok, detail=""):
    print(f"  [{'PASS' if ok else 'FAIL'}] {name}" + (f" — {detail}" if detail and not ok else ""))
    if not ok:
        failures.append(name)
    return ok


def section(title):
    print(f"\n{title}")


def manual_invoice(api, vendor_name, number, amount, vendor_id=None):
    return api.post("/invoices", {
        "invoiceNumber": number, "vendorId": vendor_id, "vendorName": vendor_name,
        "issueDate": time.strftime("%Y-%m-%d"), "dueDate": time.strftime("%Y-%m-%d", time.localtime(time.time() + 30 * 86400)),
        "currency": "USD", "taxAmount": 0,
        "items": [{"description": "Smoke test item", "quantity": 1, "unitPrice": amount}],
    })


def wait_invoice(api, inv_id, pred, what, timeout=60):
    return api.wait_for(lambda: (lambda d: d if pred(d) else None)(api.get(f"/invoices/{inv_id}")), timeout=timeout, what=what)


def main():
    api = Api()
    run = str(int(time.time()))[-7:]

    section("1. Auth & gateway")
    me = api.login()
    check("login returns token + ADMIN role", bool(me.get("accessToken")) and me["user"]["role"] == "ADMIN")
    check("unauthenticated request is rejected", _expect_status(lambda: Api().get("/invoices"), 401))

    section("2. Vendor -> invoice -> AI review -> approve -> payment -> paid (happy path)")
    vendor = api.post("/vendors", {"name": f"Smoke Vendor {run}", "email": f"smoke{run}@example.test", "taxId": f"SMK-{run}", "category": "Test"})
    check("vendor created", bool(vendor.get("id")))
    inv = manual_invoice(api, vendor["name"], f"SMK-{run}-A", 500, vendor["id"])
    check("manual invoice created as PENDING", inv["status"] == "PENDING" and float(inv["totalAmount"]) == 500.0)
    analyzed = _try(lambda: wait_invoice(api, inv["id"], lambda d: d.get("riskLevel"), "AI analysis"))
    check("AI analysis arrived via Kafka (invoice.created -> ai-service -> invoice.analyzed)", bool(analyzed),
          "is ai-service / mcp-server up?")
    if analyzed:
        check("risk level is LOW for a clean small invoice", analyzed["riskLevel"] == "LOW", f"{analyzed['riskLevel']} {analyzed.get('riskFlags')}")
    api.post(f"/invoices/{inv['id']}/approve")
    paid = _try(lambda: wait_invoice(api, inv["id"], lambda d: d["status"] == "PAID", "invoice PAID"))
    check("invoice becomes PAID after payment-service completes (approve -> payment.completed)", bool(paid))
    pay = _find_payment(api, inv["id"])
    check("payment COMPLETED with reference", bool(pay) and pay["status"] == "COMPLETED" and str(pay.get("reference", "")).startswith("PAY-"))
    events = _try(lambda: api.wait_for(lambda: _audit_types(api, "INVOICE", inv["id"]) >= {"invoice.created", "invoice.status_changed"}
                                        and _audit_types(api, "INVOICE", inv["id"]), timeout=30, what="audit events")) or set()
    check("audit trail has invoice.created + invoice.status_changed", {"invoice.created", "invoice.status_changed"} <= set(events), str(events))
    if pay:
        pay_events = _try(lambda: api.wait_for(lambda: _audit_types(api, "PAYMENT", pay["id"]), timeout=20, what="payment audit")) or set()
        check("audit trail has payment.completed", "payment.completed" in pay_events, str(pay_events))
    notes = api.get("/notifications?size=50")["content"]
    check("notifications were generated for the invoice", any(f"SMK-{run}-A" in (n["title"] + n["message"]) for n in notes))

    section("3. Payment failure -> CFO/admin override")
    big = manual_invoice(api, vendor["name"], f"SMK-{run}-B", 75000, vendor["id"])
    api.post(f"/invoices/{big['id']}/approve")
    failed = _try(lambda: api.wait_for(lambda: (lambda p: p if p and p["status"] == "FAILED" else None)(_find_payment(api, big["id"])), timeout=40, what="payment FAILED"))
    check("payment over the 50,000 limit FAILS", bool(failed), "no FAILED payment found")
    if failed:
        api.post(f"/payments/{failed['id']}/retry")
        done = _try(lambda: wait_invoice(api, big["id"], lambda d: d["status"] == "PAID", "override -> PAID"))
        check("manual retry completes the payment and invoice becomes PAID", bool(done))

    section("4. Reject path & state machine")
    rej = manual_invoice(api, vendor["name"], f"SMK-{run}-C", 120, vendor["id"])
    api.post(f"/invoices/{rej['id']}/reject", {"reason": "smoke test rejection"})
    check("invoice REJECTED", api.get(f"/invoices/{rej['id']}")["status"] == "REJECTED")
    check("approving a rejected invoice returns 409", _expect_status(lambda: api.post(f"/invoices/{rej['id']}/approve"), 409))

    section("5. Document upload -> MinIO -> extraction")
    up = api.upload("/invoices/upload", os.path.join(SAMPLES, "acme_INV-2026-0051.txt"))
    check("extractor parsed invoice number", up["invoiceNumber"] == "INV-2026-0051", up["invoiceNumber"])
    check("extractor parsed vendor", "acme" in up["vendorName"].lower(), up["vendorName"])
    check("extractor parsed total 1425.60", abs(float(up["totalAmount"]) - 1425.60) < 0.01, str(up["totalAmount"]))
    check("extractor parsed 2 line items", len(up.get("items") or []) == 2, str(len(up.get("items") or [])))
    try:
        api.get(f"/invoices/{up['id']}/document")
        check("stored document can be streamed back from MinIO", True)
    except ApiError as e:
        check("stored document can be streamed back from MinIO", False, str(e))
    dup = _try(lambda: wait_invoice(api, up["id"], lambda d: d.get("riskLevel"), "analysis of upload"))
    codes = [f["code"] for f in (dup or {}).get("riskFlags") or []]
    check("re-uploading an existing invoice number is flagged DUPLICATE_INVOICE", "DUPLICATE_INVOICE" in codes or not _has_original(api),
          str(codes))

    section("6. AI agents (LangGraph supervisor -> MCP tools)")
    r = api.post("/ai/chat", {"message": f"Review invoice {inv['id']} for fraud and compliance", "invoice_id": inv["id"]})
    check("'review invoice' plans fraud + compliance", {"fraud", "compliance"} <= set(r.get("agents_used") or []), str(r.get("agents_used")))
    check("agents used MCP tools", len(r.get("tools_used") or []) > 0)
    r = api.post("/ai/chat", {"message": "Show spend by vendor"})
    check("reporting agent answers spend question", "reporting" in (r.get("agents_used") or []) and len(r.get("reply", "")) > 20, str(r.get("agents_used")))
    r = api.post("/ai/chat", {"message": "Which approved invoices have no completed payment?"})
    check("reconciliation agent answers", "reconciliation" in (r.get("agents_used") or []), str(r.get("agents_used")))
    r = api.post("/ai/chat", {"message": "What is our approval threshold policy?"})
    check("policy question answered from RAG (mentions 10,000)", "10,000" in r.get("reply", "") or "10000" in r.get("reply", ""), r.get("reply", "")[:120])
    r = api.post("/ai/chat", {"message": f"Show the audit trail for invoice {inv['id']}", "invoice_id": inv["id"]})
    check("audit agent answers", "audit" in (r.get("agents_used") or []), str(r.get("agents_used")))

    section("7. Stats endpoints")
    check("invoice stats", "total" in api.get("/invoices/stats"))
    check("payment stats", "total" in api.get("/payments/stats"))
    check("audit stats", "total" in api.get("/audit/stats"))
    check("unread notification count", "count" in api.get("/notifications/unread-count"))

    print()
    if failures:
        print(f"{len(failures)} check(s) FAILED:")
        for f in failures:
            print(f"  - {f}")
        return 1
    print("All checks passed.")
    return 0


def _try(fn):
    try:
        return fn()
    except (TimeoutError, ApiError):
        return None


def _expect_status(fn, status):
    try:
        fn()
    except ApiError as e:
        return e.status == status
    return False


def _find_payment(api, invoice_id):
    return next((p for p in api.get("/payments?size=100")["content"] if p["invoiceId"] == invoice_id), None)


def _audit_types(api, entity_type, entity_id):
    page = api.get(f"/audit?entityType={entity_type}&entityId={entity_id}&size=50")
    return {e["eventType"] for e in page["content"]}


def _has_original(api):
    page = api.get("/invoices?search=INV-2026-0051&size=50")
    return page["totalElements"] >= 2


if __name__ == "__main__":
    sys.exit(main())
