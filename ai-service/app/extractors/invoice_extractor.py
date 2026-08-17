import io
import re
from typing import Optional
from app.config import settings


async def extract_invoice_data(contents: bytes, content_type: str) -> dict:
    raw_text = _extract_text(contents, content_type)
    structured = _parse_with_regex(raw_text)

    if settings.openai_api_key and raw_text:
        structured = await _extract_with_llm(raw_text, structured)

    return structured


def _extract_text(contents: bytes, content_type: str) -> str:
    if "pdf" in content_type:
        try:
            import pdfplumber
            with pdfplumber.open(io.BytesIO(contents)) as pdf:
                return "\n".join(p.extract_text() or "" for p in pdf.pages)
        except Exception:
            return ""
    return ""


def _parse_with_regex(text: str) -> dict:
    def find(patterns: list[str]) -> Optional[str]:
        for pat in patterns:
            m = re.search(pat, text, re.IGNORECASE)
            if m:
                return m.group(1).strip()
        return None

    amount_str = find([
        r"total[:\s]+\$?([\d,]+\.?\d*)",
        r"amount due[:\s]+\$?([\d,]+\.?\d*)",
        r"grand total[:\s]+\$?([\d,]+\.?\d*)",
    ])
    try:
        amount = float(amount_str.replace(",", "")) if amount_str else None
    except (ValueError, AttributeError):
        amount = None

    return {
        "vendor_name": find([r"from[:\s]+([A-Za-z][\w\s,\.]+?)(?:\n|invoice)", r"vendor[:\s]+(.+)"]),
        "invoice_number": find([r"invoice\s*#?[:\s]+([A-Z0-9\-]+)", r"inv[:\s]+([A-Z0-9\-]+)"]),
        "invoice_date": find([r"date[:\s]+(\d{1,2}[/\-]\d{1,2}[/\-]\d{2,4})", r"invoice date[:\s]+(.+?)(?:\n|due)"]),
        "due_date": find([r"due\s*date[:\s]+(.+?)(?:\n|$)", r"payment due[:\s]+(.+?)(?:\n|$)"]),
        "total_amount": amount,
        "currency": find([r"\b(USD|EUR|GBP|INR)\b"]) or "USD",
        "line_items": [],
        "raw_text_preview": text[:500],
        "confidence": 0.6 if text else 0.0,
    }


async def _extract_with_llm(text: str, partial: dict) -> dict:
    from langchain_openai import ChatOpenAI
    from langchain_core.messages import HumanMessage
    import json

    llm = ChatOpenAI(model=settings.openai_model, api_key=settings.openai_api_key, temperature=0)
    prompt = f"""Extract invoice fields from the following text and return a JSON object with these keys:
vendor_name, invoice_number, invoice_date, due_date, total_amount (number), currency, line_items (array of {{description, quantity, unit_price, total}}).

Text:
{text[:3000]}

Return only valid JSON."""

    try:
        resp = await llm.ainvoke([HumanMessage(content=prompt)])
        raw = resp.content.strip().strip("```json").strip("```").strip()
        data = json.loads(raw)
        partial.update({k: v for k, v in data.items() if v is not None})
        partial["confidence"] = 0.9
    except Exception:
        pass

    return partial
