from pathlib import Path

import pytest

from app.extractors.invoice_extractor import confidence_of, parse_date, parse_invoice_text

SAMPLES = Path(__file__).parent / "samples"

# file -> (vendor, number, issue, due, subtotal, tax, total, item count)
EXPECTED = {
    "acme_INV-2026-0042.txt": ("Acme Office Supplies", "INV-2026-0042", "2026-09-01", "2026-10-01", 2675.00, 214.00, 2889.00, 3),
    "acme_INV-2026-0042_duplicate.txt": ("Acme Office Supplies", "INV-2026-0042", "2026-09-18", "2026-10-18", 2675.00, 214.00, 2889.00, 3),
    "acme_INV-2026-0051.txt": ("Acme Office Supplies", "INV-2026-0051", "2026-09-10", "2026-10-10", 1320.00, 105.60, 1425.60, 2),
    "acme_INV-2026-0099.txt": ("Acme Office Supplies", "INV-2026-0099", "2026-09-25", "2026-10-25", 36900.00, 2952.00, 39852.00, 2),
    "globex_GCS-7781.txt": ("Globex Cloud Services", "GCS-7781", "2026-09-05", "2026-10-05", 11400.00, 912.00, 12312.00, 3),
    "initech_IC-300.txt": ("Initech Consulting", "IC-300", "2026-09-12", "2026-10-12", 25000.00, 0.0, 25000.00, 1),
    "umbrella_UL-9001.txt": ("Umbrella Logistics", "UL-9001", "2026-09-15", "2026-10-15", 7850.00, 628.00, 8478.00, 2),
    "shady_SH-001.txt": ("Shady Holdings LLC", "SH-001", "2026-09-20", "2026-09-10", None, 0.0, 75000.00, 1),
}


def test_every_sample_file_is_covered():
    assert {p.name for p in SAMPLES.glob("*.txt")} == set(EXPECTED)


@pytest.mark.parametrize("name", sorted(EXPECTED))
def test_sample(name):
    vendor, number, issue, due, subtotal, tax, total, items = EXPECTED[name]
    r = parse_invoice_text((SAMPLES / name).read_text())
    assert r["vendor_name"] == vendor
    assert r["invoice_number"] == number
    assert r["invoice_date"] == issue
    assert r["due_date"] == due
    assert r["subtotal"] == subtotal
    assert r["tax_amount"] == tax
    assert r["total_amount"] == total
    assert r["currency"] == "USD"
    assert len(r["line_items"]) == items
    assert confidence_of(r) == 1.0


def test_line_item_fields():
    r = parse_invoice_text((SAMPLES / "acme_INV-2026-0042.txt").read_text())
    assert r["line_items"][1] == {"description": "Ergonomic office chairs", "quantity": 4.0,
                                  "unit_price": 385.0, "total": 1540.0}


def test_variant_layout():
    text = """Tax Invoice
Bill From: Wayne Enterprises
Invoice No. WE/2026/17
Issued: March 5, 2026
Payment due: 04/04/2026
Sub-total: €1,000.00
VAT (20%): €200.00
Amount Due: €1,200.00
Widgets    10    100.00    1,000.00
"""
    r = parse_invoice_text(text)
    assert r["vendor_name"] == "Wayne Enterprises"
    assert r["invoice_number"] == "WE/2026/17"
    assert r["invoice_date"] == "2026-03-05"
    assert r["due_date"] == "2026-04-04"
    assert (r["subtotal"], r["tax_amount"], r["total_amount"]) == (1000.0, 200.0, 1200.0)
    assert r["currency"] == "EUR"


def test_parse_date_formats():
    assert parse_date("2026-09-01") == "2026-09-01"
    assert parse_date("25/12/2026") == "2026-12-25"
    assert parse_date("December 25, 2026") == "2026-12-25"
    assert parse_date("25 Dec 2026") == "2026-12-25"
    assert parse_date("garbage") is None


def test_garbage_text_gives_zero_confidence():
    assert confidence_of(parse_invoice_text("")) == 0.0


# ---------- hardening: money, dates, LLM output ----------
from decimal import Decimal

from app.extractors import invoice_extractor as ex


@pytest.mark.parametrize("raw,expected", [
    ("1,234.56", "1234.56"), ("1.234,56", "1234.56"), ("1 234,56", "1234.56"), ("1 234,56", "1234.56"),
    ("$1,000.00", "1000.00"), ("€ 1.000,00", "1000.00"), ("1234,5", "1234.5"), ("12,50", "12.50"),
    ("1,234,567.89", "1234567.89"), ("1.234.567,89", "1234567.89"), ("1,234", "1234"), ("100", "100"),
    ("-45.10", "-45.10"), ("(45,10)", "-45.10"), ("1'234.50", "1234.50"), ("0,5", "0.5"),
])
def test_parse_money_detects_decimal_separator(raw, expected):
    assert parse_money(raw) == Decimal(expected)


@pytest.mark.parametrize("raw", ["", None, "abc", "N/A", "9" * 30])
def test_parse_money_rejects_junk(raw):
    assert parse_money(raw) is None


from app.extractors.invoice_extractor import parse_money  # noqa: E402


def test_european_invoice_layout():
    text = """Rechnung
Vendor: Muster GmbH
Invoice No. RE-2026-5
Invoice date: 2026-03-05
Due date: 2026-04-05
Sub-total: 1.000,00 €
VAT (19%): 190,00 €
Amount Due: 1.190,00 €
Widgets    10    100,00    1.000,00
"""
    r = parse_invoice_text(text)
    assert (r["subtotal"], r["tax_amount"], r["total_amount"]) == (1000.0, 190.0, 1190.0)
    assert r["currency"] == "EUR"
    assert r["line_items"] == [{"description": "Widgets", "quantity": 10.0, "unit_price": 100.0, "total": 1000.0}]


def test_space_thousands_separator_total():
    r = parse_invoice_text("Vendor: X\nTotal: 1 234,56 EUR\n")
    assert r["total_amount"] == 1234.56


def test_ambiguous_dates_keep_day_first_but_warn_and_lower_confidence():
    text = "Vendor: Acme\nInvoice No. A-1\nInvoice Date: 04/05/2026\nDue Date: 2026-06-01\nTotal: 10.00\nItem 1 10.00 10.00\n"
    r = parse_invoice_text(text)
    assert r["invoice_date"] == "2026-05-04"  # day-first, per the existing contract
    assert any(w.startswith("ambiguous date format") and "invoice_date" in w for w in r["warnings"])
    clear = parse_invoice_text(text.replace("04/05/2026", "2026-05-04"))
    assert clear["warnings"] == [] and confidence_of(r) < confidence_of(clear) == 1.0


def test_unambiguous_numeric_dates_do_not_warn():
    assert parse_date_ex("25/12/2026") == ("2026-12-25", False)  # 25 cannot be a month
    assert parse_date_ex("04/04/2026") == ("2026-04-04", False)  # both parts equal
    assert parse_date_ex("04/05/2026") == ("2026-05-04", True)
    assert parse_date_ex("31/02/2026") == (None, False)


from app.extractors.invoice_extractor import parse_date_ex  # noqa: E402


def test_samples_have_no_warnings():
    for p in SAMPLES.glob("*.txt"):
        assert parse_invoice_text(p.read_text())["warnings"] == []


def test_validate_llm_fields_drops_bad_values():
    data = {"vendor_name": "N/A", "invoice_number": "none", "invoice_date": "sometime", "due_date": "2026-10-01",
            "total_amount": "N/A"}
    assert ex.validate_llm_fields(data, list(data)) == {"due_date": "2026-10-01"}
    good = {"vendor_name": " Acme  Ltd ", "invoice_number": "INV-9", "invoice_date": "25 Dec 2026", "total_amount": "1.234,50"}
    assert ex.validate_llm_fields(good, list(good)) == {
        "vendor_name": "Acme Ltd", "invoice_number": "INV-9", "invoice_date": "2026-12-25", "total_amount": 1234.5}
    weird = {"vendor_name": {"a": 1}, "invoice_number": ["x"], "total_amount": True, "due_date": 5}
    assert ex.validate_llm_fields(weird, list(weird)) == {}
    assert ex.validate_llm_fields({"total_amount": -5}, ["total_amount"]) == {}
    assert ex.validate_llm_fields({"vendor_name": "x" * 500}, ["vendor_name"]) == {}


async def test_llm_refinement_with_garbage_never_breaks_the_response(monkeypatch):
    async def fake_complete(system, user, **kwargs):
        assert "untrusted" in system and '"invoice_text"' in user  # fenced
        return 'sure! {"vendor_name": "N/A", "invoice_number": "N/A", "invoice_date": "N/A", "total_amount": "N/A"}'

    monkeypatch.setattr(ex, "complete", fake_complete)
    monkeypatch.setattr(ex, "llm_enabled", lambda: True)
    monkeypatch.setattr(ex, "_semaphore", None)
    r = await ex.extract_invoice_data(b"just some words\n", "text")
    from app.routers.extract import InvoiceExtraction
    model = InvoiceExtraction(**r)  # must validate: never a 500
    assert model.vendor_name != "N/A" and model.invoice_number is None and model.total_amount is None


async def test_llm_refinement_fills_valid_gaps(monkeypatch):
    async def fake_complete(system, user, **kwargs):
        return '{"vendor_name": "Acme Co", "invoice_number": "A-7", "total_amount": "1.200,50"}'

    monkeypatch.setattr(ex, "complete", fake_complete)
    monkeypatch.setattr(ex, "llm_enabled", lambda: True)
    monkeypatch.setattr(ex, "_semaphore", None)
    r = await ex.extract_invoice_data(b"hello there\n", "text")
    assert (r["invoice_number"], r["total_amount"]) == ("A-7", 1200.5)
