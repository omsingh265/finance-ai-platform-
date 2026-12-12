#!/usr/bin/env bash
# Generate random local secrets into ./.env (untracked). Safe to re-run: existing values are never overwritten.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="$ROOT/.env"
touch "$ENV_FILE"; chmod 600 "$ENV_FILE"

hex()  { openssl rand -hex "$1"; }
pass() { openssl rand -base64 18 | tr -d '/+=' | cut -c1-20; }

ensure() {  # ensure KEY VALUE-GENERATOR-OUTPUT
  if ! grep -q "^$1=" "$ENV_FILE"; then echo "$1=$2" >>"$ENV_FILE"; echo "  generated $1"; fi
}

ensure DB_PASSWORD        "$(hex 24)"    # owner/migration role "fap"
ensure SVC_DB_PASSWORD    "$(hex 24)"    # runtime roles svc_* (DML only)
ensure MCP_DB_PASSWORD    "$(hex 24)"    # read-only role for the MCP SQL tool
ensure REDIS_PASSWORD     "$(hex 24)"
ensure MINIO_ACCESS_KEY   "fapminio"
ensure MINIO_SECRET_KEY   "$(hex 24)"
ensure QDRANT_API_KEY     "$(hex 24)"
ensure JWT_SECRET         "$(hex 32)"    # >= 256 bit for HS256
ensure INTERNAL_TOKEN     "$(hex 24)"    # service-to-service shared secret (X-Internal-Token)
ensure ADMIN_EMAIL        "admin@financeai.com"
ensure ADMIN_PASSWORD     "$(pass)"      # bootstrap admin login; change it after first sign-in
if command -v ollama >/dev/null 2>&1; then   # free local open-source model when Ollama is installed
  ensure LLM_PROVIDER "ollama"; ensure EMBEDDING_PROVIDER "ollama"
  ensure OLLAMA_MODEL "qwen3.5:4b"; ensure OLLAMA_EMBED_MODEL "nomic-embed-text"
else
  ensure LLM_PROVIDER "mock"; ensure EMBEDDING_PROVIDER "hash"
  echo "  (Ollama not installed: running on the offline rule engine. Run 'make llm' for a real open-source model.)"
fi

echo "Secrets are in $ENV_FILE (never commit it). Admin login: $(grep '^ADMIN_EMAIL=' "$ENV_FILE" | cut -d= -f2) / $(grep '^ADMIN_PASSWORD=' "$ENV_FILE" | cut -d= -f2)"
