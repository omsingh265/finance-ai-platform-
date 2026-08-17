from typing import Optional
from app.config import settings


async def run_finance_agent(message: str, context: Optional[str], session_id: str) -> dict:
    """
    LangGraph finance agent. Falls back to direct OpenAI call if LangGraph graph
    is not yet wired with tools. Expanded with tools in later milestones.
    """
    from langchain_openai import ChatOpenAI
    from langchain_core.messages import HumanMessage, SystemMessage

    llm = ChatOpenAI(
        model=settings.openai_model,
        api_key=settings.openai_api_key,
        temperature=0.2,
    )

    system_prompt = (
        "You are FinanceAI, an expert financial assistant for an enterprise finance automation platform. "
        "You help with invoice analysis, vendor evaluation, payment processing queries, cash flow analysis, "
        "budget forecasting, and financial compliance questions. "
        "Be concise, accurate, and cite figures when provided."
    )

    messages = [SystemMessage(content=system_prompt)]
    if context:
        messages.append(HumanMessage(content=f"Context:\n{context}\n\nQuestion: {message}"))
    else:
        messages.append(HumanMessage(content=message))

    response = await llm.ainvoke(messages)
    usage = getattr(response, "usage_metadata", None)
    tokens = usage.get("total_tokens") if isinstance(usage, dict) else None

    return {"reply": response.content, "tokens_used": tokens}
