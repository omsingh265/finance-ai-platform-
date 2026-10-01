"""Environment configuration. Secrets have NO defaults: a missing variable stops startup."""
import os


def _required(name: str) -> str:
    value = os.environ.get(name, "").strip()
    if not value:
        raise RuntimeError(f"Missing required environment variable {name} (see .env / infra/docker-compose.yml)")
    return value


PORT = int(os.getenv("PORT", "8020"))
POSTGRES_URL = _required("POSTGRES_URL")
MINIO_ENDPOINT = _required("MINIO_ENDPOINT")
MINIO_ACCESS_KEY = _required("MINIO_ACCESS_KEY")
MINIO_SECRET_KEY = _required("MINIO_SECRET_KEY")
MINIO_BUCKET = os.getenv("MINIO_BUCKET", "invoices")
INTERNAL_TOKEN = _required("INTERNAL_TOKEN")
AI_SERVICE_URL = os.getenv("AI_SERVICE_URL", "http://localhost:8010").rstrip("/")
NOTIFICATION_SERVICE_URL = os.getenv("NOTIFICATION_SERVICE_URL", "http://localhost:8086").rstrip("/")
EMAIL_ALLOWED_DOMAINS = frozenset(
    d.strip().lower() for d in os.getenv("EMAIL_ALLOWED_DOMAINS", "example.com,financeai.com").split(",") if d.strip()
)
# Host headers accepted on /mcp (DNS-rebinding protection).
ALLOWED_HOSTS = [h.strip() for h in os.getenv(
    "ALLOWED_HOSTS", "mcp-server:8020,localhost:8020,127.0.0.1:8020,host.docker.internal:8020").split(",") if h.strip()]
