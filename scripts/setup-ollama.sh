#!/usr/bin/env bash
# Install Ollama (free, open-source local model runtime), pull the models, and switch the AI service to them.
# Usage: scripts/setup-ollama.sh [chat-model]      (default chat model: qwen3.5:4b, ~3 GB; embeddings: nomic-embed-text)
#        scripts/setup-ollama.sh --off              (switch back to the offline rule engine)
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="$ROOT/.env"
[[ -f "$ENV_FILE" ]] || "$ROOT/scripts/bootstrap-env.sh" >/dev/null

set_kv() {  # set_kv KEY VALUE  (idempotent; leaves every other key alone)
  if grep -q "^$1=" "$ENV_FILE"; then sed -i '' "s|^$1=.*|$1=$2|" "$ENV_FILE"; else echo "$1=$2" >>"$ENV_FILE"; fi
}
restart_ai() { docker compose --env-file "$ENV_FILE" -f "$ROOT/infra/docker-compose.yml" up -d --no-deps ai-service >/dev/null && echo "ai-service restarted"; }

if [[ "${1:-}" == "--off" ]]; then
  set_kv LLM_PROVIDER mock; set_kv EMBEDDING_PROVIDER hash
  restart_ai; echo "AI service is back on the offline rule engine (mock)."; exit 0
fi

CHAT_MODEL="${1:-${OLLAMA_MODEL:-qwen3.5:4b}}"
EMBED_MODEL="${OLLAMA_EMBED_MODEL:-nomic-embed-text}"

if ! command -v ollama >/dev/null 2>&1; then
  command -v brew >/dev/null 2>&1 || { echo "Install Ollama from https://ollama.com/download and re-run."; exit 1; }
  echo "Installing Ollama with Homebrew…"; brew install ollama
fi

if ! curl -sf -m 2 http://localhost:11434/api/tags >/dev/null; then
  echo "Starting the Ollama service (listens on 127.0.0.1:11434 only)…"
  brew services start ollama >/dev/null 2>&1 || (nohup ollama serve >"$ROOT/.run/ollama.log" 2>&1 &)
  for _ in $(seq 1 30); do curl -sf -m 2 http://localhost:11434/api/tags >/dev/null && break; sleep 1; done
fi
curl -sf -m 2 http://localhost:11434/api/tags >/dev/null || { echo "Ollama did not start"; exit 1; }

echo "Pulling $CHAT_MODEL and $EMBED_MODEL (first time only)…"
ollama pull "$CHAT_MODEL"
ollama pull "$EMBED_MODEL"

echo "Sanity check…"
reply=$(curl -s -m 120 http://localhost:11434/api/chat -d "{\"model\":\"$CHAT_MODEL\",\"stream\":false,\"think\":false,\"messages\":[{\"role\":\"user\",\"content\":\"Reply with exactly: OK\"}]}" | python3 -c 'import sys,json;print(json.load(sys.stdin)["message"]["content"].strip())')
echo "  model says: $reply"

set_kv LLM_PROVIDER ollama; set_kv EMBEDDING_PROVIDER ollama
set_kv OLLAMA_MODEL "$CHAT_MODEL"; set_kv OLLAMA_EMBED_MODEL "$EMBED_MODEL"
restart_ai
echo "Done: AI service now uses $CHAT_MODEL (chat) and $EMBED_MODEL (embeddings) via Ollama."
