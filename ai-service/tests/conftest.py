import os

# Must be set before `app.config` is imported by any test module.
os.environ.setdefault("INTERNAL_TOKEN", "test-internal-token")
os.environ.setdefault("CORS_ORIGINS", "http://localhost:3000")
os.environ["LLM_PROVIDER"] = "mock"
os.environ.pop("QDRANT_API_KEY", None)

import pytest  # noqa: E402

TOKEN = os.environ["INTERNAL_TOKEN"]


@pytest.fixture
def auth():
    return {"X-Internal-Token": TOKEN}
