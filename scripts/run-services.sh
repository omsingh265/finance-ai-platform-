#!/usr/bin/env bash
# Start/stop the Java microservices as local processes (infra + Python services run in Docker).
# Usage: scripts/run-services.sh start|stop|restart|status [service ...]
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
RUN_DIR="$ROOT/.run"
LOG_DIR="$RUN_DIR/logs"
mkdir -p "$LOG_DIR"

# Secrets/config come from ./.env (see scripts/bootstrap-env.sh). Services fail fast if a required value is missing.
if [[ ! -f "$ROOT/.env" ]]; then echo "missing $ROOT/.env — run scripts/bootstrap-env.sh first"; exit 1; fi
set -a; . "$ROOT/.env"; set +a

# name:port:health-path  (start order matters a little: auth first, gateway last)
ALL_SERVICES=(
  "auth-service:8081:/actuator/health"
  "vendor-service:8082:/actuator/health"
  "invoice-service:8083:/actuator/health"
  "payment-service:8084:/actuator/health"
  "audit-service:8085:/actuator/health"
  "notification-service:8086:/actuator/health"
  "api-gateway:8080:/api/actuator/health"
)

if [[ -z "${JAVA_HOME:-}" ]]; then
  if [[ -x /usr/libexec/java_home ]] && /usr/libexec/java_home -v 21 >/dev/null 2>&1; then
    JAVA_HOME="$(/usr/libexec/java_home -v 21)"
  elif [[ -d /opt/homebrew/Cellar/openjdk@21 ]]; then
    JAVA_HOME="$(ls -d /opt/homebrew/Cellar/openjdk@21/*/libexec/openjdk.jdk/Contents/Home | tail -1)"
  fi
fi
JAVA="${JAVA_HOME:+$JAVA_HOME/bin/}java"

jar_of()  { echo "$ROOT/services/$1/target/$1-0.0.1-SNAPSHOT.jar"; }
pid_of()  { cat "$RUN_DIR/$1.pid" 2>/dev/null; }
alive()   { local p; p="$(pid_of "$1")"; [[ -n "$p" ]] && ps -p "$p" -o command= 2>/dev/null | grep -q "$1-0.0.1-SNAPSHOT.jar"; }

selected() {
  local want=("$@") entry name
  for entry in "${ALL_SERVICES[@]}"; do
    name="${entry%%:*}"
    if [[ ${#want[@]} -eq 0 ]]; then echo "$entry"; continue; fi
    for w in "${want[@]}"; do [[ "$w" == "$name" ]] && echo "$entry"; done
  done
}

start_one() {
  local name="$1" port="$2" health="$3" jar; jar="$(jar_of "$name")"
  if alive "$name"; then echo "  $name already running (pid $(pid_of "$name"))"; return; fi
  if [[ ! -f "$jar" ]]; then echo "  $name: jar missing — run 'make build' first"; return 1; fi
  if lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then
    echo "  $name: port $port is already in use by another process — not starting"; return 1
  fi
  nohup "$JAVA" -Xmx384m -jar "$jar" >"$LOG_DIR/$name.log" 2>&1 &
  echo $! >"$RUN_DIR/$name.pid"
  printf "  %-21s starting (pid %s, port %s) " "$name" "$!" "$port"
  for _ in $(seq 1 60); do
    if curl -sf "http://localhost:$port$health" >/dev/null 2>&1; then echo "UP"; return 0; fi
    if ! alive "$name"; then echo "DIED — see $LOG_DIR/$name.log"; return 1; fi
    sleep 2
  done
  echo "TIMEOUT — see $LOG_DIR/$name.log"; return 1
}

stop_one() {
  local name="$1"
  if alive "$name"; then
    local pid; pid="$(pid_of "$name")"
    kill "$pid"
    for _ in $(seq 1 30); do alive "$name" || break; sleep 1; done   # graceful shutdown (finish in-flight work)
    if alive "$name"; then kill -9 "$pid"; echo "  force-killed $name"; else echo "  stopped $name"; fi
    rm -f "$RUN_DIR/$name.pid"
  else
    echo "  $name not running"; rm -f "$RUN_DIR/$name.pid"
  fi
}

status_one() {
  local name="$1" port="$2" health="$3" state="DOWN"
  alive "$name" && state="running"
  curl -sf "http://localhost:$port$health" >/dev/null 2>&1 && state="UP"
  printf "  %-21s :%-5s %s\n" "$name" "$port" "$state"
}

cmd="${1:-status}"; shift || true
case "$cmd" in
  start)   echo "Starting services…"; rc=0; while IFS=: read -r n p h; do start_one "$n" "$p" "$h" || rc=1; done < <(selected "$@"); exit $rc ;;
  stop)    echo "Stopping services…"; while IFS=: read -r n p h; do stop_one "$n"; done < <(selected "$@" | { command -v tac >/dev/null 2>&1 && tac || tail -r; }) ;;
  restart) "$0" stop "$@"; "$0" start "$@" ;;
  status)  while IFS=: read -r n p h; do status_one "$n" "$p" "$h"; done < <(selected "$@") ;;
  *) echo "usage: $0 start|stop|restart|status [service ...]"; exit 2 ;;
esac
