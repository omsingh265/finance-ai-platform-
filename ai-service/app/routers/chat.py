import asyncio
import logging

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app.agents.supervisor import run_chat

log = logging.getLogger(__name__)
router = APIRouter(prefix="/ai", tags=["AI Chat"])

MAX_CONCURRENT_CHATS = 4
CHAT_TIMEOUT_SECONDS = 120
_slots = asyncio.Semaphore(MAX_CONCURRENT_CHATS)


class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=2000)
    invoice_id: int | None = Field(default=None, ge=1)
    context: str | None = Field(default=None, max_length=4000)
    session_id: str | None = Field(default=None, max_length=64)


class ChatResponse(BaseModel):
    reply: str
    session_id: str
    model: str
    agent: str
    agents_used: list[str]
    tools_used: list[dict]
    trace: list[dict]
    tokens_used: int | None = None


@router.post("/chat", response_model=ChatResponse)
async def chat(req: ChatRequest):
    if _slots.locked():  # all slots busy: shed load instead of queueing LLM work
        raise HTTPException(status_code=429, detail="Too many concurrent chat requests; retry shortly",
                            headers={"Retry-After": "5"})
    async with _slots:
        try:
            async with asyncio.timeout(CHAT_TIMEOUT_SECONDS):
                return await run_chat(req.message, req.invoice_id, req.context, req.session_id)
        except TimeoutError as exc:
            raise HTTPException(status_code=504, detail="The assistant took too long to answer") from exc
