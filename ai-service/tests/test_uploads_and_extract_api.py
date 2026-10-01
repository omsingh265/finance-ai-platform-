"""Upload limits, magic-byte sniffing, PDF/image bounds, event-loop responsiveness."""
import asyncio
import io
import time

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app import uploads
from app.extractors import invoice_extractor as ex
from app.main import app

client = TestClient(app)
TEXT = b"Vendor: Acme Office Supplies\nInvoice #: INV-1\nInvoice Date: 2026-09-01\nDue Date: 2026-10-01\nTotal: $100.00\n"


def png_bytes(size=(10, 10)):
    buf = io.BytesIO()
    Image.new("RGB", size, "white").save(buf, "PNG")
    return buf.getvalue()


def post(data, name="x.txt", ctype="text/plain", headers=None):
    return client.post("/ai/extract/invoice", files={"file": (name, data, ctype)}, headers=headers)


# ---------- sniffing ----------

def test_sniff_kinds():
    assert uploads.sniff_kind(b"%PDF-1.7 ...") == "pdf"
    assert uploads.sniff_kind(png_bytes()) == "image"
    assert uploads.sniff_kind(b"\xff\xd8\xff\xe0JFIF") == "image"
    assert uploads.sniff_kind(TEXT) == "text"
    assert uploads.sniff_kind("Rechnung äöü €".encode()) == "text"
    assert uploads.sniff_kind(b"MZ\x90\x00\x03\x00\x00\x00") is None  # executable
    assert uploads.sniff_kind(b"PK\x03\x04\x00\x00") is None  # zip/docx
    assert uploads.sniff_kind(b"\xff\xfe\xfa\xfb\xfc\xfd" * 50) is None  # binary garbage


def test_content_type_and_extension_are_not_trusted(auth):
    r = post(b"MZ\x90\x00\x03\x00", "invoice.pdf", "application/pdf", auth)
    assert r.status_code == 415
    r = post(TEXT, "invoice.exe", "application/octet-stream", auth)  # text content is fine whatever the name
    assert r.status_code == 200 and r.json()["invoice_number"] == "INV-1"
    assert post(b"", "a.txt", "text/plain", auth).status_code == 415


def test_safe_filename():
    assert uploads.safe_filename("../../etc/passwd") == "passwd"
    assert uploads.safe_filename("a\\b\\c d.pdf") == "c d.pdf"
    assert uploads.safe_filename("x\n\x00<script>.txt") == "x___script_.txt"
    assert uploads.safe_filename(None) == "upload" and len(uploads.safe_filename("a" * 500)) == 100


# ---------- size ----------

async def test_read_limited_stops_early():
    from starlette.datastructures import UploadFile
    from fastapi import HTTPException

    f = UploadFile(io.BytesIO(b"x" * 1000), filename="a")
    assert len(await uploads.read_limited(f, 1000)) == 1000
    with pytest.raises(HTTPException) as e:
        await uploads.read_limited(UploadFile(io.BytesIO(b"x" * 1001), filename="a"), 1000)
    assert e.value.status_code == 413


def test_upload_just_under_limit_is_accepted(auth):
    data = TEXT + b"#" * (9 * 1024 * 1024)
    r = post(data, headers=auth)
    assert r.status_code == 200


# ---------- PDFs and images ----------

def test_corrupt_pdf_is_422_not_500(auth):
    assert post(b"%PDF-1.4 garbage garbage", "a.pdf", "application/pdf", auth).status_code == 422


def test_image_only_pdf_gives_empty_result(auth):
    buf = io.BytesIO()
    Image.new("RGB", (50, 50), "white").save(buf, "PDF")
    r = post(buf.getvalue(), "a.pdf", "application/pdf", auth)
    assert r.status_code == 200 and r.json()["confidence"] == 0.0 and r.json()["warnings"] == []


def test_pdf_page_cap(monkeypatch):
    read = []

    class Page:
        def __init__(self, i): self.i = i
        def extract_text(self):
            read.append(self.i)
            return f"page {self.i}"

    class Pdf:
        pages = [Page(i) for i in range(60)]
        def __enter__(self): return self
        def __exit__(self, *a): return False

    import pdfplumber
    monkeypatch.setattr(pdfplumber, "open", lambda f: Pdf())
    text = ex.pdf_text(b"%PDF-")
    assert len(read) == ex.MAX_PDF_PAGES == 20 and text.endswith("page 19")


def test_huge_image_pixels_rejected(auth):
    assert ex.MAX_IMAGE_PIXELS == 25_000_000
    data = png_bytes((6000, 5000))  # 30 MP, tiny on disk
    assert len(data) < 1024 * 1024
    r = post(data, "big.png", "image/png", auth)
    assert r.status_code == 422 and "pixel" in r.json()["detail"]


def test_small_image_without_text_is_graceful(auth):
    r = post(png_bytes(), "a.png", "image/png", auth)
    assert r.status_code == 200 and r.json()["confidence"] == 0.0


# ---------- never blocks the event loop ----------

async def test_blocking_extraction_does_not_block_loop_and_times_out(monkeypatch):
    monkeypatch.setattr(ex, "_semaphore", None)
    monkeypatch.setattr(ex, "text_from_file", lambda c, k: time.sleep(0.6) or "x")
    ticks = 0

    async def ticker():
        nonlocal ticks
        while True:
            await asyncio.sleep(0.02)
            ticks += 1

    t = asyncio.create_task(ticker())
    with pytest.raises(ex.ExtractionTimeout):
        await ex.extract_text(b"data", "text", timeout=0.2)
    t.cancel()
    assert ticks >= 5  # the loop kept running while the worker thread was busy


def test_extract_timeout_maps_to_504(auth, monkeypatch):
    async def slow(contents, kind):
        raise ex.ExtractionTimeout("extraction exceeded 30s")

    from app.routers import extract
    monkeypatch.setattr(extract, "extract_invoice_data", slow)
    assert post(TEXT, headers=auth).status_code == 504


async def test_semaphore_slot_is_held_until_thread_finishes(monkeypatch):
    monkeypatch.setattr(ex, "_semaphore", None)
    monkeypatch.setattr(ex, "MAX_CONCURRENT_EXTRACTIONS", 1)
    monkeypatch.setattr(ex, "text_from_file", lambda c, k: time.sleep(0.4) or "x")
    with pytest.raises(ex.ExtractionTimeout):
        await ex.extract_text(b"a", "text", timeout=0.1)
    with pytest.raises(ex.ExtractionTimeout):  # slot still taken by the abandoned thread
        await ex.extract_text(b"b", "text", timeout=0.1)
    await asyncio.sleep(0.5)
    assert await ex.extract_text(b"c", "text", timeout=1) == "x"
