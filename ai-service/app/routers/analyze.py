import asyncio
import logging

from fastapi import APIRouter, HTTPException

from app.analysis import InvoiceNotFound, analyze_invoice, manual_source, publish_analysis

log = logging.getLogger(__name__)
router = APIRouter(prefix="/ai", tags=["Analysis"])


@router.post("/analyze/invoice/{invoice_id}")
async def analyze(invoice_id: int, publish: bool = True, force: bool = False):
    """Manual analysis. Publishing is idempotent per invoice (eventId = f(invoice, "manual:<id>"), so audit
    dedupes repeats); pass force=true to publish a deliberately distinct event."""
    try:
        result = await analyze_invoice(invoice_id)
    except InvoiceNotFound as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except RuntimeError as exc:
        log.error("Analysis of invoice %s failed: %s", invoice_id, exc)
        raise HTTPException(status_code=503, detail="Analysis unavailable: data tools are not reachable") from exc
    if publish:
        try:
            await asyncio.to_thread(publish_analysis, result, manual_source(invoice_id, force))
        except Exception as exc:
            log.error("Could not publish invoice.analyzed: %s", type(exc).__name__)
            raise HTTPException(status_code=502, detail="Analysis done but the Kafka publish failed") from exc
    return result
