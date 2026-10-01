from app.tools.erp_tool import erp_lookup


def test_vendor_fuzzy():
    r = erp_lookup("vendor", "acme office")
    assert r["found"] and r["source"] == "MOCK_ERP" and r["approved"] and r["credit_limit"] == 50000


def test_vendor_typo():
    assert erp_lookup("vendor", "Globex Cloud Servces")["found"]


def test_blocked_vendor():
    r = erp_lookup("vendor", "UMBRELLA LOGISTICS")
    assert r["found"] and r["approved"] is False and "blocked" in r["status"]


def test_unknown_vendor():
    r = erp_lookup("vendor", "Shady Holdings LLC")
    assert r["found"] is False and r["source"] == "MOCK_ERP"


def test_po():
    r = erp_lookup("purchase_order", "po-2001")
    assert r["found"] and r["amount"] == 15000 and r["vendor"] == "Globex Cloud Services"


def test_bad_entity():
    assert "error" in erp_lookup("bogus", "x")
