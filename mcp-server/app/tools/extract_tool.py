"""extract_invoice_document: MinIO object -> ai-service invoice extractor."""
import mimetypes
import os

import httpx
from minio import Minio
from minio.error import S3Error

from app import config

_TYPES = {".txt": "text/plain", ".pdf": "application/pdf", ".png": "image/png",
          ".jpg": "image/jpeg", ".jpeg": "image/jpeg"}


def _content_type(key: str) -> str:
    ext = os.path.splitext(key)[1].lower()
    return _TYPES.get(ext) or mimetypes.guess_type(key)[0] or "application/octet-stream"


MAX_KEY_LEN = 512
MAX_DOC_BYTES = 10 * 1024 * 1024


def validate_object_key(key) -> str | None:
    """None if the key is acceptable, else a reason (no traversal, no absolute paths)."""
    if not isinstance(key, str) or not key.strip():
        return "object_key must be a non-empty string"
    if len(key) > MAX_KEY_LEN:
        return "object_key is too long"
    if key != key.strip() or key.startswith("/") or "\\" in key or "\x00" in key:
        return "object_key must be a relative key without backslashes"
    if any(part in ("..", ".", "") for part in key.split("/")) or any(ord(c) < 32 for c in key):
        return "object_key contains an invalid path segment"
    return None


def extract_invoice_document(object_key: str) -> dict:
    """Fetch object_key from the MinIO invoices bucket and run the ai-service extractor on it."""
    try:
        reason = validate_object_key(object_key)
        if reason:
            return {"error": reason}
        key = object_key
        client = Minio(config.MINIO_ENDPOINT, access_key=config.MINIO_ACCESS_KEY,
                       secret_key=config.MINIO_SECRET_KEY, secure=False)
        try:
            resp = client.get_object(config.MINIO_BUCKET, key)
            try:
                data = resp.read(MAX_DOC_BYTES + 1)
                if len(data) > MAX_DOC_BYTES:
                    return {"error": "document too large", "object_key": key}
            finally:
                resp.close()
                resp.release_conn()
        except S3Error as e:
            if e.code in ("NoSuchKey", "NoSuchBucket"):
                return {"error": f"object not found: {config.MINIO_BUCKET}/{key}", "object_key": key}
            return {"error": "MinIO error", "object_key": key}

        filename = os.path.basename(key) or "document"
        try:
            r = httpx.post(f"{config.AI_SERVICE_URL}/ai/extract/invoice",
                           files={"file": (filename, data, _content_type(key))},
                           headers={"X-Internal-Token": config.INTERNAL_TOKEN}, timeout=60)
        except httpx.HTTPError as e:
            return {"error": f"ai-service unavailable: {type(e).__name__}", "object_key": key}
        if r.status_code >= 400:
            return {"error": f"ai-service returned HTTP {r.status_code}", "object_key": key}
        return {**r.json(), "object_key": key}
    except Exception as e:
        return {"error": f"extract_invoice_document failed: {type(e).__name__}"}
