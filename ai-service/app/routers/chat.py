from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
from typing import Optional
from app.config import settings
from app.agents.finance_agent import run_finance_agent

router = APIRouter(prefix="/ai", tags=["AI Chat"])


class ChatRequest(BaseModel):
    message: str
    context: Optional[str] = None
    session_id: Optional[str] = "default"


class ChatResponse(BaseModel):
    reply: str
    session_id: str
    model: str
    tokens_used: Optional[int] = None


@router.post("/chat", response_model=ChatResponse)
async def chat(req: ChatRequest):
    if not settings.openai_api_key:
        raise HTTPException(
            status_code=503,
            detail="OpenAI API key not configured. Set OPENAI_API_KEY environment variable."
        )
    result = await run_finance_agent(req.message, req.context, req.session_id)
    return ChatResponse(
        reply=result["reply"],
        session_id=req.session_id,
        model=settings.openai_model,
        tokens_used=result.get("tokens_used"),
    )
