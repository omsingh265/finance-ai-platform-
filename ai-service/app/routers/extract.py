import logging

from fastapi import APIRouter, File, HTTPException, UploadFile
from pydantic import BaseModel

from app.extractors.invoice_extractor import ExtractionError, ExtractionTimeout, extract_invoice_data
from app.uploads import MAX_EXTRACT_BYTES, read_limited, sniff_kind

log = logging.getLogger(__name__)
router = APIRouter(prefix="/ai", tags=["Document Extraction"])


class LineItem(BaseModel):
    description: str
    quantity: float
    unit_price: float
    total: float


class InvoiceExtraction(BaseModel):
    vendor_name: str | None = None
    invoice_number: str | None = None
    invoice_date: str | None = None
    due_date: str | None = None
    subtotal: float | None = None
    tax_amount: float | None = None
    total_amount: float | None = None
    currency: str | None = None
    line_items: list[LineItem] = []
    raw_text_preview: str = ""
    confidence: float = 0.0
    warnings: list[str] = []


@router.post("/extract/invoice", response_model=InvoiceExtraction)
async def extract_invoice(file: UploadFile = File(...)):
    contents = await read_limited(file, MAX_EXTRACT_BYTES)  # 413 as soon as the limit is crossed
    kind = sniff_kind(contents)  # the content decides; filename and content type are not trusted
    if kind is None or not contents:
        raise HTTPException(status_code=415, detail="Only PDF, PNG, JPEG and plain-text files are supported")
    try:
        return await extract_invoice_data(contents, kind)
    except ExtractionTimeout as exc:
        raise HTTPException(status_code=504, detail=str(exc)) from exc
    except ExtractionError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
