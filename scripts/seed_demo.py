#!/usr/bin/env python3
"""Load a realistic demo dataset through the public API (gateway). Safe to re-run: existing vendors are reused and
sample files that were already uploaded (matched by the stored document key) are skipped.

Usage: python3 scripts/seed_demo.py
"""
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
from _api import Api, ApiError  # noqa: E402

SAMPLES = os.path.join(os.path.dirname(__file__), "..", "samples", "invoices")

VENDORS = [
    dict(name="Acme Office Supplies", email="billing@acme-office.example", taxId="US-111111111", category="Office", phone="+1-555-0101"),
    dict(name="Globex Cloud Services", email="ar@globex-cloud.example", taxId="US-222222222", category="IT", phone="+1-555-0102"),
    dict(name="Initech Consulting", email="accounts@initech.example", taxId="US-333333333", category="Consulting", phone="+1-555-0103"),
    dict(name="Umbrella Logistics", email="finance@umbrella-log.example", taxId="US-444444444", category="Logistics", phone="+1-555-0104"),
]

# (file, final action) — order matters: the two small Acme invoices create the history the outlier rule needs.
INVOICES = [
    ("acme_INV-2026-0042.txt", "approve"),
    ("acme_INV-2026-0051.txt", "approve"),
    ("globex_GCS-7781.txt", "approve"),
    ("initech_IC-300.txt", None),
    ("umbrella_UL-9001.txt", None),
    ("shady_SH-001.txt", None),
    ("acme_INV-2026-0042_duplicate.txt", "reject"),
    ("acme_INV-2026-0099.txt", None),
]


def main():
    api = Api()
    api.login()
    print("Logged in as admin")

    ids = {}
    for v in VENDORS:
        try:
            created = api.post("/vendors", v)
            ids[v["name"]] = created["id"]
            print(f"  vendor created: {v['name']} (id {created['id']})")
        except ApiError as e:
            if e.status == 409:
                found = api.get("/vendors?size=100")["content"]
                ids[v["name"]] = next((x["id"] for x in found if x["name"] == v["name"]), None)
                print(f"  vendor exists:  {v['name']}")
            else:
                raise
    umbrella = ids.get("Umbrella Logistics")
    if umbrella:
        api.put(f"/vendors/{umbrella}", {"status": "SUSPENDED"})
        print("  Umbrella Logistics set to SUSPENDED")

    uploaded_keys = [i.get("documentKey") or "" for i in api.get("/invoices?size=200")["content"]]

    for filename, action in INVOICES:
        if any(k.endswith("-" + filename) for k in uploaded_keys):
            print(f"  skip {filename} (already uploaded)")
            continue
        path = os.path.join(SAMPLES, filename)
        vendor_key = next((n for n in ids if n.split()[0].lower() in filename.lower()), None)
        fields = {"vendorId": ids[vendor_key]} if vendor_key and ids.get(vendor_key) else None
        inv = api.upload("/invoices/upload", path, fields)
        print(f"  uploaded {filename:38s} -> #{inv['id']} {inv['invoiceNumber']} {inv['vendorName']} {inv['totalAmount']}")
        try:
            done = api.wait_for(lambda: (lambda d: d if d.get("riskLevel") else None)(api.get(f"/invoices/{inv['id']}")),
                                timeout=60, what=f"AI analysis of invoice {inv['id']}")
            print(f"    AI review: {done['riskLevel']} ({done['riskScore']}) {[f['code'] for f in done.get('riskFlags') or []]}")
        except TimeoutError:
            print("    AI review not received yet (is ai-service up?) — continuing")
        if action == "approve":
            api.post(f"/invoices/{inv['id']}/approve")
            print("    approved")
        elif action == "reject":
            api.post(f"/invoices/{inv['id']}/reject", {"reason": "Duplicate of INV-2026-0042"})
            print("    rejected")

    print("\nDone. Open http://localhost:3000 (admin login: ADMIN_EMAIL / ADMIN_PASSWORD in .env).")
    print("Try: approve the Shady Holdings invoice (75,000) -> payment FAILS -> retry it as admin from the Payments page.")


if __name__ == "__main__":
    try:
        main()
    except (ApiError, TimeoutError) as e:
        print(f"seed failed: {e}")
        sys.exit(1)
