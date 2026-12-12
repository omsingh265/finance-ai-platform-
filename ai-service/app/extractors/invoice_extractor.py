"""Invoice extraction: get text out of a file, then parse it with label-driven rules.

The parser works line by line: it looks for "label: value" lines (vendor, invoice number, dates,
subtotal/tax/total) and for table rows shaped like "description  qty  unit_price  amount".
Heavy work (PDF parsing, OCR) is bounded (size, pages, pixels, time) and runs off the event loop.
"""
import asyncio
import io
import json
import logging
import re
from datetime import date
from decimal import Decimal, InvalidOperation

from app.llm import complete, llm_enabled
from app.llm_safety import DATA_NOTICE, fence

log = logging.getLogger(__name__)

MAX_PDF_PAGES = 20
MAX_IMAGE_PIXELS = 25_000_000
MAX_TEXT_CHARS = 200_000
EXTRACT_TIMEOUT_SECONDS = 30
OCR_TIMEOUT_SECONDS = 25
MAX_CONCURRENT_EXTRACTIONS = 2
MAX_ABS_AMOUNT = Decimal("1e12")

NBSP = "  "
MONEY = r"[$€£₹]?\s*\(?(-?\d[\d.,\s" + NBSP + r"']*\d|-?\d)\)?"
MONTHS = {m: i for i, m in enumerate(
    ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"], start=1)}
CURRENCY_SYMBOLS = {"$": "USD", "€": "EUR", "£": "GBP", "₹": "INR"}
AMBIGUOUS_DATE = "ambiguous date format"
NOT_A_VALUE = {"", "n/a", "na", "none", "null", "unknown", "not available", "not found", "-", "?"}

VENDOR_RE = re.compile(r"^\s*(?:vendor|bill\s*from|from|supplier|seller|billed\s*by)\s*(?:name)?\s*[:\-]\s*(.+?)\s*$", re.I)
NUMBER_RE = re.compile(r"invoice\s*(?:#|no\.?|number|num\.?|id)\s*[:#\-]?\s*([A-Z0-9][A-Z0-9\-/_.]*)", re.I)
ISSUE_RE = re.compile(r"^\s*(?:invoice\s*date|issue\s*date|date\s*of\s*issue|issued(?:\s*on)?|date)\s*[:\-]?\s*(.+?)\s*$", re.I)
DUE_RE = re.compile(r"^\s*(?:due\s*date|payment\s*due(?:\s*date)?|due\s*on|due)\s*[:\-]?\s*(.+?)\s*$", re.I)
SUBTOTAL_RE = re.compile(r"^\s*sub[\s-]?total\s*[:\-]?\s*" + MONEY, re.I)
TAX_RE = re.compile(r"^\s*(?:sales\s*tax|tax|vat|gst)(?:\s*\([^)]*\))?\s*[:\-]?\s*" + MONEY, re.I)
TOTAL_RE = re.compile(r"^\s*(grand\s*total|amount\s*due|total\s*due|balance\s*due|total(?:\s*amount)?)\s*[:\-]?\s*(?:[A-Z]{3}\s*)?" + MONEY, re.I)
CURRENCY_LABEL_RE = re.compile(r"currency\s*[:\-]?\s*([A-Z]{3})\b", re.I)
_AMT = r"[$€£₹]?\s*(\d{1,3}(?:[.,'" + NBSP + r"]\d{3})*[.,]\d{2}|\d+[.,]\d{2})"
ITEM_RE = re.compile(r"^\s*(.+?)\s+(\d+(?:[.,]\d+)?)\s+" + _AMT + r"\s*[$€£₹]?\s+" + _AMT + r"\s*[$€£₹]?\s*$")


class ExtractionError(Exception):
    """The file could not be read (corrupt, too large to process ...). Maps to HTTP 422."""


class ExtractionTimeout(ExtractionError):
    """Extraction exceeded its time budget. Maps to HTTP 504."""


# ---------- numbers and dates ----------

def parse_money(raw: str | None) -> Decimal | None:
    """Parse '1,234.56', '1.234,56', '1 234,56', '1234,5', '$ 12' ... by detecting the decimal separator."""
    if raw is None:
        return None
    s = re.sub(r"[^\d.,\s'\-()" + NBSP + "]", "", str(raw))
    negative = "-" in s or ("(" in s and ")" in s)
    s = re.sub(r"[\s'" + NBSP + r"]", "", s.replace("(", "").replace(")", "").replace("-", ""))
    if not s or not re.search(r"\d", s):
        return None
    last_dot, last_comma = s.rfind("."), s.rfind(",")
    if last_dot >= 0 and last_comma >= 0:
        decimal_sep = "." if last_dot > last_comma else ","
    elif last_comma >= 0 or last_dot >= 0:
        sep = "," if last_comma >= 0 else "."
        parts = s.split(sep)
        if len(parts) > 2:
            decimal_sep = None  # 1,234,567 -> thousands separators only
        elif len(parts[1]) == 3 and parts[0] != "0" and sep == ",":
            decimal_sep = None  # 1,234 -> thousands (comma + exactly 3 digits)
        else:
            decimal_sep = sep
    else:
        decimal_sep = None
    if decimal_sep:
        whole, _, frac = s.rpartition(decimal_sep)
        s = re.sub(r"[.,]", "", whole) + "." + frac
    else:
        s = re.sub(r"[.,]", "", s)
    try:
        value = Decimal(s)
    except InvalidOperation:
        return None
    if not value.is_finite() or abs(value) > MAX_ABS_AMOUNT:
        return None
    return -value if negative else value


def _money_float(raw: str | None) -> float | None:
    d = parse_money(raw)
    return float(d) if d is not None else None


def parse_date_ex(raw: str) -> tuple[str | None, bool]:
    """Normalise common date formats to ISO yyyy-MM-dd. Returns (iso_or_None, ambiguous).
    Numeric dd/mm/yyyy is read day-first; it is 'ambiguous' when both parts are <= 12 and differ."""
    raw = raw.strip().rstrip(".")
    ambiguous = False
    if m := re.match(r"(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})", raw):
        y, mo, d = map(int, m.groups())
    elif m := re.match(r"(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})", raw):
        d, mo, y = map(int, m.groups())  # dd/mm/yyyy
        ambiguous = d <= 12 and mo <= 12 and d != mo
    elif m := re.match(r"([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})", raw):
        mo, d, y = MONTHS.get(m.group(1)[:3].lower(), 0), int(m.group(2)), int(m.group(3))
    elif m := re.match(r"(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})\.?,?\s+(\d{4})", raw):
        d, mo, y = int(m.group(1)), MONTHS.get(m.group(2)[:3].lower(), 0), int(m.group(3))
    else:
        return None, False
    try:
        return date(y, mo, d).isoformat(), ambiguous
    except ValueError:
        return None, False


def parse_date(raw: str) -> str | None:
    return parse_date_ex(raw)[0]


# ---------- text parsing ----------

def parse_invoice_text(text: str) -> dict:
    lines = [ln for ln in text.splitlines() if ln.strip()]
    r: dict = {"vendor_name": None, "invoice_number": None, "invoice_date": None, "due_date": None,
               "subtotal": None, "tax_amount": None, "total_amount": None, "currency": None,
               "line_items": [], "warnings": []}

    def set_date(field: str, raw: str) -> None:
        iso, ambiguous = parse_date_ex(raw)
        r[field] = iso
        if ambiguous:
            r["warnings"].append(f"{AMBIGUOUS_DATE}: {field} '{raw.strip()}' read day-first (dd/mm/yyyy)")

    strong_total = False
    for ln in lines:
        if r["vendor_name"] is None and (m := VENDOR_RE.match(ln)):
            r["vendor_name"] = m.group(1)
        if r["invoice_number"] is None and (m := NUMBER_RE.search(ln)):
            r["invoice_number"] = m.group(1).rstrip(".")
        if r["due_date"] is None and (m := DUE_RE.match(ln)):
            set_date("due_date", m.group(1))
        elif r["invoice_date"] is None and (m := ISSUE_RE.match(ln)):
            set_date("invoice_date", m.group(1))
        if r["subtotal"] is None and (m := SUBTOTAL_RE.match(ln)):
            r["subtotal"] = _money_float(m.group(1))
        elif r["tax_amount"] is None and (m := TAX_RE.match(ln)):
            r["tax_amount"] = _money_float(m.group(1))
        elif m := TOTAL_RE.match(ln):
            # "Grand Total"/"Amount Due" beat a plain "Total"
            is_strong = "grand" in m.group(1).lower() or "due" in m.group(1).lower()
            value = _money_float(m.group(2))
            if value is not None and (is_strong or not strong_total):
                r["total_amount"] = value
                strong_total = strong_total or is_strong
        if m := ITEM_RE.match(ln):
            qty, price, amount = (_money_float(m.group(2)), _money_float(m.group(3)), _money_float(m.group(4)))
            if None not in (qty, price, amount):
                r["line_items"].append({"description": m.group(1), "quantity": qty,
                                        "unit_price": price, "total": amount})

    if r["vendor_name"] is None and lines:  # fallback: first line that is not just the word INVOICE
        first = next((ln.strip() for ln in lines if ln.strip().lower() not in ("invoice", "tax invoice")), None)
        if first and not re.search(r"\d{3,}|:", first):
            r["vendor_name"] = first

    if r["total_amount"] is None and r["subtotal"] is not None:
        r["total_amount"] = round(r["subtotal"] + (r["tax_amount"] or 0), 2)
    if r["total_amount"] is None and r["line_items"]:
        r["total_amount"] = round(sum(i["total"] for i in r["line_items"]), 2)
    if r["tax_amount"] is None and r["total_amount"] is not None:
        r["tax_amount"] = 0.0

    if m := CURRENCY_LABEL_RE.search(text):
        r["currency"] = m.group(1).upper()
    elif m := re.search(r"\b(USD|EUR|GBP|INR)\b", text):
        r["currency"] = m.group(1)
    else:
        r["currency"] = next((code for sym, code in CURRENCY_SYMBOLS.items() if sym in text), None)
    return r


def confidence_of(r: dict) -> float:
    found = [r["vendor_name"], r["invoice_number"], r["invoice_date"], r["due_date"],
             r["total_amount"], r["line_items"]]
    base = sum(1 for f in found if f) / len(found)
    if any(str(w).startswith(AMBIGUOUS_DATE) for w in r.get("warnings", [])):
        base -= 0.15  # we had to guess the date order
    return round(max(base, 0.0), 2)


# ---------- text extraction from files (blocking; run via extract_invoice_data) ----------

def kind_of(filename: str, content_type: str) -> str:
    """Legacy helper (filename/content-type based). The API uses magic-byte sniffing instead."""
    name = (filename or "").lower()
    if name.endswith(".pdf") or content_type == "application/pdf":
        return "pdf"
    if name.endswith((".png", ".jpg", ".jpeg")) or content_type in ("image/png", "image/jpeg"):
        return "image"
    return "text"


def pdf_text(contents: bytes, separator: str = "\n") -> str:
    import pdfplumber

    try:
        with pdfplumber.open(io.BytesIO(contents)) as pdf:
            texts = []
            total = 0
            for page in pdf.pages[:MAX_PDF_PAGES]:
                t = page.extract_text() or ""
                texts.append(t)
                total += len(t)
                if total > MAX_TEXT_CHARS:
                    break
            if len(pdf.pages) > MAX_PDF_PAGES:
                log.info("PDF has %d pages; only the first %d were read", len(pdf.pages), MAX_PDF_PAGES)
            return separator.join(texts)[:MAX_TEXT_CHARS]
    except Exception as exc:
        raise ExtractionError(f"unreadable PDF ({type(exc).__name__})") from exc


def image_text(contents: bytes) -> str:
    try:
        import pytesseract
        from PIL import Image

        Image.MAX_IMAGE_PIXELS = MAX_IMAGE_PIXELS
        with Image.open(io.BytesIO(contents)) as img:
            if img.width * img.height > MAX_IMAGE_PIXELS:
                raise ExtractionError("image too large (pixel limit)")
            img.load()
            return pytesseract.image_to_string(img, timeout=OCR_TIMEOUT_SECONDS)[:MAX_TEXT_CHARS]
    except ExtractionError:
        raise
    except Exception as exc:  # tesseract missing/timeout or unreadable/bomb image -> empty result, confidence 0
        log.warning("OCR unavailable or failed: %s", type(exc).__name__)
        return ""


def text_from_file(contents: bytes, kind: str) -> str:
    if kind == "pdf":
        return pdf_text(contents)
    if kind == "image":
        return image_text(contents)
    return contents.decode("utf-8", errors="replace")[:MAX_TEXT_CHARS]


# ---------- LLM refinement (validated before merging) ----------

def _valid_text(v, max_len: int) -> str | None:
    if not isinstance(v, str):
        return None
    v = " ".join(v.split())
    return v if v and v.lower() not in NOT_A_VALUE and len(v) <= max_len else None


def validate_llm_fields(data: dict, wanted: list[str]) -> dict:
    """Keep only well-typed values for the wanted fields: 'N/A', wrong types, bad dates/amounts are dropped."""
    out: dict = {}
    for k in wanted:
        v = data.get(k)
        if k == "vendor_name" and (t := _valid_text(v, 200)):
            out[k] = t
        elif k == "invoice_number" and (t := _valid_text(v, 64)) and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9\-/_.#]*", t):
            out[k] = t
        elif k in ("invoice_date", "due_date") and isinstance(v, str) and (iso := parse_date(v)):
            out[k] = iso
        elif k == "total_amount" and isinstance(v, (int, float, str)) and not isinstance(v, bool):
            d = parse_money(str(v))
            if d is not None and d > 0:
                out[k] = float(d)
    return out


async def _llm_fill_gaps(text: str, r: dict) -> dict:
    """Only when a real LLM is configured: ask it for fields the rules could not find."""
    missing = [k for k in ("vendor_name", "invoice_number", "invoice_date", "due_date", "total_amount")
               if not r[k]]
    if not missing:
        return r
    answer = await complete(
        "Extract invoice fields. Reply with a single JSON object only. Dates as yyyy-MM-dd. " + DATA_NOTICE,
        fence({"fields_wanted": missing, "invoice_text": text[:4000]}),
        json_format="json", max_tokens=300,
    )
    if not answer:
        return r
    try:
        data = json.loads(answer[answer.index("{"): answer.rindex("}") + 1])
    except ValueError:
        log.warning("LLM extraction returned non-JSON, ignoring")
        return r
    if not isinstance(data, dict):
        return r
    r.update(validate_llm_fields(data, missing))
    return r


# ---------- public entry point ----------

_semaphore: asyncio.Semaphore | None = None


async def _run_blocking(fn, *args, timeout: float = EXTRACT_TIMEOUT_SECONDS):
    """Run blocking work in a thread with a time budget and a concurrency cap.
    A timed-out thread cannot be killed, so its semaphore slot is only released when it really finishes."""
    global _semaphore
    _semaphore = _semaphore or asyncio.Semaphore(MAX_CONCURRENT_EXTRACTIONS)
    try:
        await asyncio.wait_for(_semaphore.acquire(), timeout)
    except TimeoutError:
        raise ExtractionTimeout("extraction queue is busy") from None
    future = asyncio.ensure_future(asyncio.to_thread(fn, *args))
    sem = _semaphore

    def _finished(f: asyncio.Future) -> None:
        sem.release()
        if not f.cancelled():
            f.exception()  # mark retrieved: an abandoned (timed-out) job must not log "never retrieved"

    future.add_done_callback(_finished)
    try:
        return await asyncio.wait_for(asyncio.shield(future), timeout)
    except TimeoutError:
        raise ExtractionTimeout(f"extraction exceeded {timeout:.0f}s") from None


async def extract_text(contents: bytes, kind: str, timeout: float = EXTRACT_TIMEOUT_SECONDS) -> str:
    return await _run_blocking(text_from_file, contents, kind, timeout=timeout)


async def extract_invoice_data(contents: bytes, kind: str = "text") -> dict:
    """`kind` is the sniffed type: pdf | image | text. Raises ExtractionError / ExtractionTimeout."""
    text = await extract_text(contents, kind)
    r = parse_invoice_text(text)
    if llm_enabled() and text.strip():
        r = await _llm_fill_gaps(text, r)
    if kind == "pdf" and len(text) >= MAX_TEXT_CHARS:
        r["warnings"].append("document text truncated")
    r["raw_text_preview"] = text[:500]
    r["confidence"] = confidence_of(r)
    return r
