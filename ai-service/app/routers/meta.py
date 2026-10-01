from fastapi import APIRouter, HTTPException

from app import mcp_client
from app.agents.supervisor import AGENTS

router = APIRouter(prefix="/ai", tags=["Meta"])


@router.get("/agents")
def agents():
    return [{"name": a.NAME, "description": a.DESCRIPTION, "tools": a.TOOLS} for a in AGENTS.values()]


@router.get("/tools")
async def tools():
    try:
        return await mcp_client.list_tools()
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"MCP server unavailable: {exc}") from exc
