# mcp-server

FastMCP server (`mcp` 1.30, Python 3.12) exposing the six finance tools to the AI agents:
`sql_query`, `extract_invoice_document`, `rag_search`, `send_email`, `calculate`, `erp_lookup` (mock ERP).

- MCP endpoint (streamable-http): `http://mcp-server:8020/mcp`. Requires header `X-Internal-Token` (= `INTERNAL_TOKEN`), otherwise 401.
- Host-header allow-list (DNS rebinding): `mcp-server:8020, localhost:8020, 127.0.0.1:8020, host.docker.internal:8020` (env `ALLOWED_HOSTS`). Any `Origin` header is refused (no CORS).
- Health: `GET /health` -> `{"status":"ok"}` (open, shallow).
- Required env (no defaults, startup fails otherwise): `POSTGRES_URL MINIO_ENDPOINT MINIO_ACCESS_KEY MINIO_SECRET_KEY INTERNAL_TOKEN`.
  Optional: `PORT MINIO_BUCKET AI_SERVICE_URL NOTIFICATION_SERVICE_URL EMAIL_ALLOWED_DOMAINS ALLOWED_HOSTS`.
- `sql_query(query, limit=200, params=None)`: bind values with `%s` + `params` (literal percent = `%%` only when params are given).
  Real access control is the `mcp_ro` DB role; the validator is a best-effort hint. Results are bounded (server-side cursor,
  2000 chars/cell, 512 KB total, 4 concurrent queries). DB errors return `{"error":"query failed","error_class":...}` only.
- `send_email` only accepts recipients in `EMAIL_ALLOWED_DOMAINS` (default `example.com,financeai.com`).
- Tools never raise: bad input or a down dependency returns `{"error": "..."}`.
- Image targets: default = runtime (non-root, no pytest); `--target test` adds pytest + tests.
  Unit tests: `docker build -q --target test -t fap-mcp-server-test mcp-server && docker run --rm fap-mcp-server-test`.
  Integration (real DB, role mcp_ro): add `-e MCP_IT_POSTGRES_URL=postgresql://mcp_ro:...@postgres:5432/finance_platform --network fap-network`.
- Dependencies are hash-pinned: edit `requirements.in` / `requirements-dev.in`, recompile with `pip-compile --generate-hashes`.
