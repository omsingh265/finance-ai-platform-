#!/usr/bin/env python3
"""Outage drill for the transactional outbox: stop Kafka, do real work through the gateway, start Kafka again, and check
that nothing was lost (the events were parked in the outbox tables and are relayed on recovery).

Stops and restarts ONLY the `fap-kafka` container. Needs `make demo` running. Usage: python3 scripts/outbox_drill.py
"""
import subprocess
import sys
import time

from _api import Api

DB = ["docker", "exec", "fap-postgres", "psql", "-U", "fap", "-d", "finance_platform", "-At", "-c"]
failures = []


def check(name, ok, detail=""):
    print(f"  [{'PASS' if ok else 'FAIL'}] {name}" + (f"  ({detail})" if detail and not ok else ""))
    if not ok:
        failures.append(name)
    return ok


def pending():
    out = {}
    for schema in ("vendor", "invoice", "payment"):
        r = subprocess.run(DB + [f"select count(*) from {schema}.outbox_events where published_at is null"], capture_output=True, text=True)
        out[schema] = int(r.stdout.strip() or -1)
    return out


def docker(*args):
    subprocess.run(["docker", *args], check=True, capture_output=True)


def audit_types(api, entity_type, entity_id):
    page = api.get(f"/audit?entityType={entity_type}&entityId={entity_id}&size=50")
    return {e["eventType"] for e in (page.get("content") or [])}


def main():
    api = Api()
    api.login()
    run = str(int(time.time()))[-7:]
    base = pending()
    print(f"\nBaseline pending outbox rows: {base}")

    print("\n1. Kafka goes down")
    docker("stop", "fap-kafka")
    try:
        print("\n2. Business actions keep working while the broker is down")
        vendor = api.post("/vendors", {"name": f"Drill Vendor {run}", "email": f"drill{run}@example.test", "taxId": f"DRL-{run}", "category": "Test"})
        check("vendor created with Kafka down", bool(vendor.get("id")))
        inv = api.post("/invoices", {
            "invoiceNumber": f"DRL-{run}", "vendorId": vendor["id"], "vendorName": vendor["name"],
            "issueDate": time.strftime("%Y-%m-%d"), "dueDate": time.strftime("%Y-%m-%d", time.localtime(time.time() + 30 * 86400)),
            "currency": "USD", "taxAmount": 0, "items": [{"description": "Drill item", "quantity": 1, "unitPrice": 750}]})
        check("invoice created with Kafka down", inv["status"] == "PENDING")
        api.post(f"/invoices/{inv['id']}/approve")
        check("invoice approved with Kafka down", api.get(f"/invoices/{inv['id']}")["status"] == "APPROVED")
        time.sleep(4)  # give the relays a few failed attempts
        now = pending()
        check("events are parked in the outbox tables, not lost",
              now["vendor"] > base["vendor"] and now["invoice"] >= base["invoice"] + 2, str(now))
        check("invoice is not paid yet (payment event still waiting)", api.get(f"/invoices/{inv['id']}")["status"] == "APPROVED")
    finally:
        print("\n3. Kafka comes back")
        docker("start", "fap-kafka")

    drained = None
    deadline = time.time() + 150
    while time.time() < deadline:
        drained = pending()
        if all(v == 0 for v in drained.values()):
            break
        time.sleep(3)
    check("all outbox rows relayed after recovery", drained is not None and all(v == 0 for v in drained.values()), str(drained))

    paid = None
    deadline = time.time() + 90
    while time.time() < deadline:
        paid = api.get(f"/invoices/{inv['id']}")
        if paid["status"] == "PAID":
            break
        time.sleep(3)
    check("downstream flow completes: invoice.status_changed -> payment -> payment.completed -> PAID", paid["status"] == "PAID", paid["status"])
    reviewed = None
    deadline = time.time() + 90  # the AI consumer has to reconnect to the restarted broker first
    while time.time() < deadline:
        reviewed = api.get(f"/invoices/{inv['id']}")
        if reviewed.get("riskLevel"):
            break
        time.sleep(3)
    check("AI review still arrives (invoice.created was relayed)", bool(reviewed.get("riskLevel")))
    types = audit_types(api, "INVOICE", inv["id"])
    check("audit trail has every invoice event", {"invoice.created", "invoice.status_changed"} <= types, str(types))
    check("audit trail has the vendor event", "vendor.created" in audit_types(api, "VENDOR", vendor["id"]))

    print()
    if failures:
        print(f"{len(failures)} check(s) failed: {failures}")
        sys.exit(1)
    print("Drill passed: no event was lost.")


if __name__ == "__main__":
    main()
