#!/usr/bin/env bash
# Apply least-privilege DB roles (infra/postgres/roles.sql). Idempotent. Requires ./.env and a running fap-postgres.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
set -a; . "$ROOT/.env"; set +a

for _ in $(seq 1 30); do
  docker exec fap-postgres pg_isready -U fap -d finance_platform >/dev/null 2>&1 && break
  sleep 2
done
# local socket inside the container is trusted, so this works even before the password has been rotated
docker exec -i fap-postgres psql -q -U fap -d finance_platform \
  -v db_pw="$DB_PASSWORD" -v svc_pw="$SVC_DB_PASSWORD" -v mcp_pw="$MCP_DB_PASSWORD" -f - <"$ROOT/infra/postgres/roles.sql"
echo "database roles ready (fap, svc_*, mcp_ro)"
