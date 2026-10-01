"""Tests run without real infrastructure: give config the env it requires before app modules import."""
import os

for _k, _v in {
    "POSTGRES_URL": "postgresql://mcp_ro:unused@localhost:5432/finance_platform",
    "MINIO_ENDPOINT": "localhost:9000",
    "MINIO_ACCESS_KEY": "test-access",
    "MINIO_SECRET_KEY": "test-secret",
    "INTERNAL_TOKEN": "test-internal-token",
}.items():
    os.environ.setdefault(_k, _v)
