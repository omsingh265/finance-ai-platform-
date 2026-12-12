.PHONY: help demo bootstrap llm llm-off llm-eval infra up down restart logs ps build build-test services services-stop services-status outbox-drill \
        frontend seed smoke health test

INFRA_DIR    := infra
SERVICES_DIR := services
COMPOSE      := docker compose --env-file .env -f $(INFRA_DIR)/docker-compose.yml

# Java 21 is required. Override with `make JAVA_HOME=/path/to/jdk21 build` if yours lives elsewhere.
JAVA_HOME ?= $(shell /usr/libexec/java_home -v 21 2>/dev/null || ls -d /opt/homebrew/Cellar/openjdk@21/*/libexec/openjdk.jdk/Contents/Home 2>/dev/null | tail -1)
export JAVA_HOME

help:
	@echo "Finance AI Platform — local demo (no cloud, no paid APIs)"
	@echo ""
	@echo "  make demo            build jars, start Docker stack + Java services, seed demo data"
	@echo "  make frontend        run the React dev server on http://localhost:3000"
	@echo "  make smoke           automated end-to-end check through the gateway"
	@echo ""
	@echo "  make up / down       Docker stack only (postgres, redis, kafka, minio, qdrant, mcp-server, ai-service)"
	@echo "  make services        start the Java services (run 'make build' first)"
	@echo "  make services-stop   stop the Java services"
	@echo "  make build           mvn package (skip tests)   |  make test  run Java + AI unit tests"
	@echo "  make llm             install Ollama + open-source models and switch the AI service to them"
	@echo "  make llm-off         switch back to the offline rule engine"
	@echo "  make llm-eval        measure LLM routing accuracy"
	@echo "  make seed            load sample vendors/invoices through the API"
	@echo "  make health          ping every component"
	@echo "  make logs / ps       docker logs / container status (Java logs: .run/logs/*.log)"

# One command to a working demo.
demo: bootstrap infra build up services seed
	@echo ""
	@echo "Demo is up.  UI: run 'make frontend' -> http://localhost:3000  (login: ADMIN_EMAIL / ADMIN_PASSWORD from .env)"
	@echo "Kafka UI http://localhost:8090 · MinIO console http://localhost:9011 · AI docs http://localhost:8010/docs"

# Free open-source LLM: install Ollama, pull the models, switch the AI service over (make llm-off switches back).
llm:
	scripts/setup-ollama.sh

llm-off:
	scripts/setup-ollama.sh --off

# Routing accuracy of LLM+keywords vs keywords only (needs Ollama running; not part of CI).
llm-eval:
	docker build -q --target test -t fap-ai-service-test ai-service
	docker run --rm --add-host host.docker.internal:host-gateway -e LLM_PROVIDER=ollama \
		-e OLLAMA_MODEL=$${OLLAMA_MODEL:-qwen3.5:4b} -e INTERNAL_TOKEN=eval fap-ai-service-test python -m tests.eval.routing_eval

# Generate secrets (.env) and apply least-privilege DB roles. Idempotent.
bootstrap:
	scripts/bootstrap-env.sh
	$(COMPOSE) up -d postgres
	scripts/bootstrap-db.sh

infra:
	scripts/bootstrap-env.sh
	$(COMPOSE) up -d postgres redis kafka kafka-init minio qdrant kafka-ui

up:
	scripts/bootstrap-env.sh
	$(COMPOSE) up -d --build

down:
	$(COMPOSE) down

restart:
	$(COMPOSE) restart

logs:
	$(COMPOSE) logs -f

ps:
	$(COMPOSE) ps

build:
	cd $(SERVICES_DIR) && mvn -q clean install -DskipTests

build-test:
	cd $(SERVICES_DIR) && mvn clean install

test:
	cd $(SERVICES_DIR) && mvn test
	docker build -q --target test -t fap-ai-service-test ai-service
	docker run --rm fap-ai-service-test
	docker build -q --target test -t fap-mcp-server-test mcp-server
	docker run --rm fap-mcp-server-test
	cd frontend && npm run lint && npm run test -- --run

services:
	scripts/run-services.sh start

services-stop:
	scripts/run-services.sh stop

services-status:
	scripts/run-services.sh status

frontend:
	cd frontend && npm install --no-audit --no-fund && npm run dev

seed:
	python3 scripts/seed_demo.py

smoke:
	python3 scripts/smoke_e2e.py

outbox-drill:
	python3 scripts/outbox_drill.py

health:
	@echo "Java services:"; scripts/run-services.sh status
	@echo "Python services:"
	@curl -sf http://localhost:8010/health | jq -c . || echo "  ai-service: DOWN"
	@curl -sf http://localhost:8021/health | jq -c . || echo "  mcp-server: DOWN"
