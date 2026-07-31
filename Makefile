.PHONY: up down logs build build-test restart ps health

INFRA_DIR := infra
SERVICES_DIR := services
JAVA_HOME := /opt/homebrew/Cellar/openjdk@21/21.0.11/libexec/openjdk.jdk/Contents/Home
export JAVA_HOME

up:
	docker-compose -f $(INFRA_DIR)/docker-compose.yml up -d

down:
	docker-compose -f $(INFRA_DIR)/docker-compose.yml down

restart:
	docker-compose -f $(INFRA_DIR)/docker-compose.yml restart

logs:
	docker-compose -f $(INFRA_DIR)/docker-compose.yml logs -f

ps:
	docker-compose -f $(INFRA_DIR)/docker-compose.yml ps

build:
	cd $(SERVICES_DIR) && mvn clean install -DskipTests

build-test:
	cd $(SERVICES_DIR) && mvn clean install

health:
	@echo "Checking service health..."
	@curl -sf http://localhost:8080/actuator/health | jq .status || echo "api-gateway: DOWN"
	@curl -sf http://localhost:8081/actuator/health | jq .status || echo "auth-service: DOWN"
	@curl -sf http://localhost:8082/actuator/health | jq .status || echo "vendor-service: DOWN"
	@curl -sf http://localhost:8083/actuator/health | jq .status || echo "invoice-service: DOWN"
	@curl -sf http://localhost:8084/actuator/health | jq .status || echo "payment-service: DOWN"
	@curl -sf http://localhost:8085/actuator/health | jq .status || echo "audit-service: DOWN"
	@curl -sf http://localhost:8086/actuator/health | jq .status || echo "notification-service: DOWN"
	@curl -sf http://localhost:8000/health | jq .status || echo "ai-service: DOWN"
