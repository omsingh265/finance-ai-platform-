"""Finance AI MCP server: six tools over streamable-http at /mcp (token protected), GET /health (open)."""
import functools

import anyio.to_thread
import uvicorn
from mcp.server.fastmcp import FastMCP
from mcp.server.transport_security import TransportSecuritySettings
from starlette.requests import Request
from starlette.responses import JSONResponse

from app import config
from app.security import InternalTokenMiddleware
from app.tools.calculator_tool import calculate
from app.tools.email_tool import send_email
from app.tools.erp_tool import erp_lookup
from app.tools.extract_tool import extract_invoice_document
from app.tools.rag_tool import rag_search
from app.tools.sql_tool import sql_query

TOOLS = [sql_query, extract_invoice_document, rag_search, send_email, calculate, erp_lookup]


def _offload(fn):
    """FastMCP runs sync tools on the event loop; run them in a worker thread so a slow
    query or HTTP call cannot block /health or other requests."""
    @functools.wraps(fn)
    async def wrapper(*args, **kwargs):
        return await anyio.to_thread.run_sync(functools.partial(fn, *args, **kwargs))
    return wrapper


mcp = FastMCP(
    "finance-tools",
    host="0.0.0.0",
    port=config.PORT,
    streamable_http_path="/mcp",
    # Host-header allow-list (DNS rebinding). allowed_origins stays empty: browsers get 403, no CORS.
    transport_security=TransportSecuritySettings(
        enable_dns_rebinding_protection=True, allowed_hosts=config.ALLOWED_HOSTS, allowed_origins=[]),
)
for _tool in TOOLS:
    mcp.tool(name=_tool.__name__)(_offload(_tool))


@mcp.custom_route("/health", methods=["GET"])
async def health(_: Request) -> JSONResponse:
    return JSONResponse({"status": "ok"})  # shallow on purpose: no tool list, no dependency checks


def build_app():
    app = mcp.streamable_http_app()
    app.add_middleware(InternalTokenMiddleware, token=config.INTERNAL_TOKEN)
    return app


if __name__ == "__main__":
    uvicorn.run(build_app(), host="0.0.0.0", port=config.PORT, log_level="info")
