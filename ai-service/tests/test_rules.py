"""Pure scoring logic: no MCP, no database."""
from app.agents.compliance_agent import check_compliance
from app.agents.fraud_agent import interpret_erp, risk_level, score_fraud

ACTIVE = {"id": 1, "name": "Acme", "status": "ACTIVE"}


def inv(**kw):
    base = {"id": 10, "invoice_number": "INV-1", "vendor_name": "Acme", "issue_date": "2026-09-01",
            "due_date": "2026-10-01", "currency": "USD", "subtotal": 1000, "tax_amount": 80,
            "total_amount": 1080}
    return base | kw


def codes(result, key="flags"):
    return {f["code"] for f in result[key]}


def test_clean_invoice_is_low_risk():
    r = score_fraud(inv(), ACTIVE, [], [1000, 1100], "ok")
    assert r == {"riskScore": 0, "riskLevel": "LOW", "flags": []}


def test_duplicate_is_high_40_points():
    r = score_fraud(inv(), ACTIVE, [{"id": 3}], [], "ok")
    assert codes(r) == {"DUPLICATE_INVOICE"}
    assert r["riskScore"] == 40 and r["riskLevel"] == "MEDIUM"


def test_outlier_medium_and_high():
    mid = score_fraud(inv(total_amount=4000), ACTIVE, [], [1000, 1000], "ok")
    assert mid["flags"][0]["severity"] == "MEDIUM" and mid["riskScore"] == 25
    high = score_fraud(inv(total_amount=6500), ACTIVE, [], [1000, 1000], "ok")
    assert high["flags"][0]["severity"] == "HIGH" and high["riskScore"] == 35


def test_outlier_needs_two_previous_invoices():
    assert score_fraud(inv(total_amount=9999), ACTIVE, [], [1000], "ok")["flags"] == []


def test_round_amount():
    assert codes(score_fraud(inv(total_amount=25000), ACTIVE, [], [], "ok")) == {"ROUND_AMOUNT"}
    assert score_fraud(inv(total_amount=4000), ACTIVE, [], [], "ok")["flags"] == []  # below 5000
    assert score_fraud(inv(total_amount=5500), ACTIVE, [], [], "ok")["flags"] == []  # not divisible


def test_unknown_vendor():
    r = score_fraud(inv(), None, [], [], "ok")
    assert codes(r) == {"UNKNOWN_VENDOR"} and r["riskScore"] == 20


def test_suspended_and_inactive_vendor():
    for status in ("SUSPENDED", "INACTIVE"):
        r = score_fraud(inv(), {**ACTIVE, "status": status}, [], [], "ok")
        assert codes(r) == {"VENDOR_NOT_ACTIVE"} and r["riskScore"] == 35


def test_due_before_issue():
    r = score_fraud(inv(issue_date="2026-09-20", due_date="2026-09-10"), ACTIVE, [], [], "ok")
    assert codes(r) == {"DUE_BEFORE_ISSUE"} and r["riskScore"] == 20


def test_erp_flags():
    assert codes(score_fraud(inv(), ACTIVE, [], [], "blocked")) == {"ERP_VENDOR_BLOCKED"}
    assert codes(score_fraud(inv(), ACTIVE, [], [], "not_found")) == {"ERP_VENDOR_NOT_FOUND"}
    assert score_fraud(inv(), ACTIVE, [], [], "unchecked")["flags"] == []


def test_umbrella_scenario_is_high():
    r = score_fraud(inv(total_amount=8478), {**ACTIVE, "status": "SUSPENDED"}, [], [], "blocked")
    assert r["riskScore"] == 60 and r["riskLevel"] == "HIGH"


def test_shady_scenario_is_high_and_capped():
    r = score_fraud(inv(total_amount=75000, issue_date="2026-09-20", due_date="2026-09-10"), None, [], [], "not_found")
    assert codes(r) == {"UNKNOWN_VENDOR", "DUE_BEFORE_ISSUE", "ROUND_AMOUNT", "ERP_VENDOR_NOT_FOUND"}
    assert r["riskScore"] == 60 and r["riskLevel"] == "HIGH"


def test_score_capped_at_100():
    r = score_fraud(inv(total_amount=75000, issue_date="2026-09-20", due_date="2026-09-10"),
                    {**ACTIVE, "status": "SUSPENDED"}, [{"id": 1}], [100, 100], "blocked")
    assert r["riskScore"] == 100


def test_risk_levels():
    assert [risk_level(s) for s in (0, 29, 30, 59, 60, 100)] == ["LOW", "LOW", "MEDIUM", "MEDIUM", "HIGH", "HIGH"]


def test_interpret_erp():
    assert interpret_erp(None) == "unchecked"
    assert interpret_erp({"error": "x"}) == "unchecked"
    assert interpret_erp({"results": []}) == "not_found"
    assert interpret_erp({"results": [{"approved": False}]}) == "blocked"
    assert interpret_erp({"results": [{"approved": True}]}) == "ok"
    assert interpret_erp({"found": True, "approved": False}) == "blocked"


# ---------- compliance ----------

def test_compliant_invoice_passes():
    r = check_compliance(inv())
    assert r == {"passed": True, "issues": []}


def test_missing_fields_high():
    r = check_compliance(inv(invoice_number="", due_date=None, total_amount=0, subtotal=0, tax_amount=0))
    assert codes(r, "issues") == {"MISSING_FIELDS"} and not r["passed"]


def test_tax_mismatch_and_rate():
    r = check_compliance(inv(total_amount=1500))
    assert "TAX_MISMATCH" in codes(r, "issues") and not r["passed"]
    r = check_compliance(inv(tax_amount=400, total_amount=1400))
    assert codes(r, "issues") == {"TAX_RATE_SUSPICIOUS"} and r["passed"]  # LOW only


def test_currency_not_allowed():
    r = check_compliance(inv(currency="JPY"))
    assert codes(r, "issues") == {"CURRENCY_NOT_ALLOWED"} and not r["passed"]


def test_terms_exceeded_is_low():
    r = check_compliance(inv(due_date="2026-12-31"))
    assert codes(r, "issues") == {"PAYMENT_TERMS_EXCEEDED"} and r["passed"]


def test_cfo_and_payment_limit_are_informational():
    r = check_compliance(inv(subtotal=11400, tax_amount=912, total_amount=12312))
    assert codes(r, "issues") == {"CFO_APPROVAL_REQUIRED"} and r["passed"]
    r = check_compliance(inv(subtotal=75000, tax_amount=0, total_amount=75000))
    assert codes(r, "issues") == {"CFO_APPROVAL_REQUIRED", "PAYMENT_LIMIT_EXCEEDED"} and r["passed"]


def test_thresholds_are_strictly_greater():
    assert check_compliance(inv(subtotal=10000, tax_amount=0, total_amount=10000))["issues"] == []
    assert codes(check_compliance(inv(subtotal=50000, tax_amount=0, total_amount=50000)), "issues") == {"CFO_APPROVAL_REQUIRED"}


# ---------- fraud rule correctness: vendor matching, baselines, duplicate guard ----------
from app.agents.common import normalize_vendor, vendor_prefix_pattern
from app.agents.fraud_agent import match_vendor, normalize_number, same_vendor, select_duplicates, select_previous_totals


def test_normalize_vendor():
    assert normalize_vendor("ACME Office Supplies, Inc.") == "acme office supplies"
    assert normalize_vendor("acme office supplies LLC") == normalize_vendor("Acme  Office-Supplies Ltd.")
    assert normalize_vendor("Inc") == "inc"  # a name that is only a suffix is kept
    assert normalize_vendor(None) == "" and normalize_vendor("  ,. ") == ""
    assert vendor_prefix_pattern("The Acme, Inc") == "the%" and vendor_prefix_pattern("") is None


def test_same_vendor_ignores_case_punctuation_suffix_and_never_matches_empty():
    assert same_vendor({"vendor_name": "Acme Inc."}, {"vendor_name": "ACME, LLC"})
    assert same_vendor({"vendor_id": 4, "vendor_name": "x"}, {"vendor_id": "4", "vendor_name": "y"})
    assert not same_vendor({"vendor_name": ""}, {"vendor_name": ""})
    assert not same_vendor({"vendor_name": None}, {"vendor_name": ""})
    assert not same_vendor({"vendor_name": "Acme"}, {"vendor_name": "Acme Corp Holdings"})


def test_duplicates_normalise_vendor_and_skip_when_number_missing():
    rows = [{"id": 3, "invoice_number": "inv-1 ", "vendor_name": "ACME inc"},
            {"id": 4, "invoice_number": "INV-1", "vendor_name": "Other"},
            {"id": 10, "invoice_number": "INV-1", "vendor_name": "Acme"}]  # the invoice itself
    me = inv(id=10, vendor_name="Acme, Inc.")
    assert [d["id"] for d in select_duplicates(me, rows)] == [3]
    for missing in (None, "", "  ", "None", "null"):
        nameless = [{"id": 3, "invoice_number": missing, "vendor_name": "Acme"}]
        assert select_duplicates(inv(invoice_number=missing), nameless) == []
    assert normalize_number(None) == "" and normalize_number(" ab-1 ") == "AB-1"


def test_empty_vendor_name_matches_no_duplicates_or_baseline():
    rows = [{"id": 3, "invoice_number": "INV-1", "vendor_name": "", "vendor_id": None, "total_amount": 9,
             "currency": "USD", "status": "PENDING", "issue_date": "2026-08-01"}]
    nameless = inv(vendor_name="", vendor_id=None)
    assert select_duplicates(nameless, rows) == [] and select_previous_totals(nameless, rows) == []
    assert match_vendor(nameless, [{"id": 1, "name": ""}]) is None


def row(id, total, issue, status="PENDING", currency="USD", vendor="Acme"):
    return {"id": id, "vendor_name": vendor, "total_amount": total, "currency": currency, "status": status,
            "issue_date": issue}


def test_baseline_excludes_rejected_other_currency_and_orders_by_issue_date():
    rows = [row(1, 100, "2026-08-01"),
            row(2, 999, "2026-08-02", status="REJECTED"),
            row(3, 888, "2026-08-03", currency="EUR"),
            row(9, 300, "2026-07-01"),   # higher id but OLDER issue date: still a previous invoice
            row(11, 500, "2026-09-15"),  # issued after the invoice under test: not "previous"
            row(4, 200, "2026-08-10", vendor="Somebody Else")]
    me = inv(id=10, issue_date="2026-09-01")
    assert select_previous_totals(me, rows) == [100.0, 300.0]  # newest issue date first; id order ignored


def test_baseline_limit_and_undated_fallback():
    many = [row(i, i, f"2026-0{1 + i % 8}-0{1 + i % 9}") for i in range(1, 40)]
    assert len(select_previous_totals(inv(id=100, issue_date="2026-12-01"), many, limit=5)) == 5
    undated = [row(1, 50, None), row(200, 70, None)]
    assert select_previous_totals(inv(id=100, issue_date=None), undated) == [50.0]  # falls back to id < mine


def test_outlier_uses_filtered_baseline_end_to_end():
    me = inv(id=10, total_amount=4000, issue_date="2026-09-01")
    rows = [row(1, 1000, "2026-08-01"), row(2, 1000, "2026-08-02"), row(3, 100000, "2026-08-03", status="REJECTED"),
            row(4, 100000, "2026-08-04", currency="EUR")]
    r = score_fraud(me, ACTIVE, [], select_previous_totals(me, rows), "ok")
    assert codes(r) == {"AMOUNT_OUTLIER"} and r["riskScore"] == 25


def test_match_vendor_by_id_then_normalised_name():
    rows = [{"id": 1, "name": "Acme Office Supplies", "status": "ACTIVE"}, {"id": 2, "name": "Globex", "status": "X"}]
    assert match_vendor({"vendor_id": 2, "vendor_name": "whatever"}, rows)["id"] == 2
    assert match_vendor({"vendor_id": None, "vendor_name": "ACME OFFICE SUPPLIES, LLC"}, rows)["id"] == 1
    assert match_vendor({"vendor_id": 99, "vendor_name": "Nope"}, rows) is None
