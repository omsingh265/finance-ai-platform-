"""send_email: simulated email through notification-service (no SMTP anywhere)."""
import re

import httpx

from app import config

MAX_SUBJECT = 200
MAX_BODY = 5000
_ADDRESS_RE = re.compile(r"^[A-Za-z0-9._%+-]{1,64}@([A-Za-z0-9.-]{1,253})$")


def check_recipient(to: str) -> str | None:
    """None if `to` is a single address on an allowed domain, else a reason."""
    m = _ADDRESS_RE.match(to.strip())
    if not m:
        return "recipient must be a single valid email address"
    if m.group(1).lower() not in config.EMAIL_ALLOWED_DOMAINS:
        return "recipient domain is not on the allow-list"
    return None


def send_email(to: str, subject: str, body: str) -> dict:
    """Queue an email via notification-service (simulated, it only logs). Recipients are restricted
    to an allow-list of domains."""
    try:
        if not all(isinstance(x, str) and x.strip() for x in (to, subject, body)):
            return {"error": "to, subject and body must be non-empty strings"}
        reason = check_recipient(to)
        if reason:
            return {"error": reason}
        if len(subject) > MAX_SUBJECT or len(body) > MAX_BODY:
            return {"error": f"subject (max {MAX_SUBJECT}) or body (max {MAX_BODY}) is too long"}
        if "\n" in subject or "\r" in subject:
            return {"error": "subject must be a single line"}
        try:
            r = httpx.post(f"{config.NOTIFICATION_SERVICE_URL}/notifications/email",
                           json={"to": to.strip(), "subject": subject, "body": body},
                           headers={"X-User-Email": "system@financeai.internal", "X-User-Role": "SYSTEM",
                                    "X-Internal-Token": config.INTERNAL_TOKEN},
                           timeout=15)
        except httpx.HTTPError as e:
            return {"error": f"notification-service unavailable: {type(e).__name__}"}
        if r.status_code >= 400:
            return {"error": f"notification-service returned HTTP {r.status_code}"}
        try:
            nid = r.json().get("id")
        except ValueError:
            nid = None
        return {"status": "queued (simulated, no SMTP)", "notification_id": nid}
    except Exception as e:
        return {"error": f"send_email failed: {type(e).__name__}"}
