from fastapi import APIRouter, UploadFile, File, HTTPException
from pydantic import BaseModel
from typing import Optional
from app.extractors.invoice_extractor import extract_invoice_data

router = APIRouter(prefix="/ai", tags=["Document Extraction"])


class InvoiceExtraction(BaseModel):
    vendor_name: Optional[str] = None
    invoice_number: Optional[str] = None
    invoice_date: Optional[str] = None
    due_date: Optional[str] = None
    total_amount: Optional[float] = None
    currency: Optional[str] = None
    line_items: list[dict] = []
    raw_text_preview: str = ""
    confidence: float = 0.0


@router.post("/extract/invoice", response_model=InvoiceExtraction)
async def extract_invoice(file: UploadFile = File(...)):
    if file.content_type not in ("application/pdf", "image/png", "image/jpeg"):
        raise HTTPException(status_code=400, detail="Only PDF, PNG, JPEG files supported")
    contents = await file.read()
    return await extract_invoice_data(contents, file.content_type)
