"""Zero-dependency HMAC-SHA256 Managing Partner authentication."""
import base64
import binascii
import hashlib
import hmac
import json
import time
from typing import Literal
from fastapi import Depends, HTTPException, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from ..config import Settings
from ..schemas import StrictModel

_DEV_PASSCODE = "kalki-dev-partner"
_DEV_TOKEN_SECRET = "kalki-local-dev-token-secret"
_bearer = HTTPBearer(auto_error=False)


class PartnerIdentity(StrictModel):
    name: str
    email: str
    role: Literal["managing_partner"] = "managing_partner"


def _b64encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64decode(text: str) -> bytes:
    padding = "=" * (-len(text) % 4)
    return base64.urlsafe_b64decode((text + padding).encode("ascii"))


def _effective_passcode(settings: Settings) -> str | None:
    configured = settings.partner_passcode.get_secret_value()
    if configured:
        return configured
    if settings.is_production:
        return None
    return _DEV_PASSCODE


def _effective_token_secret(settings: Settings) -> str | None:
    configured = settings.partner_token_secret.get_secret_value()
    if configured:
        return configured
    if settings.is_production:
        return None
    return _DEV_TOKEN_SECRET


def verify_passcode(provided: str, settings: Settings) -> None:
    expected = _effective_passcode(settings)
    secret = _effective_token_secret(settings)
    if expected is None or secret is None:
        raise HTTPException(503, "Partner authentication is not configured")
    if not hmac.compare_digest(provided.encode("utf-8"), expected.encode("utf-8")):
        raise HTTPException(401, "Invalid partner credentials")


def issue_partner_token(
    partner_name: str,
    partner_email: str,
    settings: Settings,
    *,
    now: int | None = None,
) -> tuple[str, int]:
    secret = _effective_token_secret(settings)
    if secret is None:
        raise HTTPException(503, "Partner authentication is not configured")
    issued_at = int(time.time()) if now is None else int(now)
    ttl = int(settings.partner_token_ttl_seconds)
    payload = {
        "sub": partner_name,
        "email": partner_email,
        "role": "managing_partner",
        "iat": issued_at,
        "exp": issued_at + ttl,
    }
    payload_bytes = json.dumps(payload, sort_keys=True, separators=(",", ":")).encode("utf-8")
    payload_b64 = _b64encode(payload_bytes)
    signature = hmac.new(
        secret.encode("utf-8"), payload_b64.encode("ascii"), hashlib.sha256
    ).digest()
    return f"{payload_b64}.{_b64encode(signature)}", ttl


def verify_partner_token(
    token: str, settings: Settings, *, now: int | None = None
) -> PartnerIdentity:
    secret = _effective_token_secret(settings)
    if secret is None or not token or "." not in token:
        raise HTTPException(401, "Partner authentication required")
    parts = token.split(".")
    if len(parts) != 2 or not parts[0] or not parts[1]:
        raise HTTPException(401, "Partner authentication required")
    payload_b64, sig_b64 = parts
    expected_sig = hmac.new(
        secret.encode("utf-8"), payload_b64.encode("ascii"), hashlib.sha256
    ).digest()
    try:
        provided_sig = _b64decode(sig_b64)
    except (binascii.Error, UnicodeEncodeError, ValueError):
        raise HTTPException(401, "Partner authentication required") from None
    if not hmac.compare_digest(provided_sig, expected_sig):
        raise HTTPException(401, "Partner authentication required")
    try:
        payload = json.loads(_b64decode(payload_b64).decode("utf-8"))
    except (binascii.Error, UnicodeDecodeError, json.JSONDecodeError, ValueError):
        raise HTTPException(401, "Partner authentication required") from None
    if not isinstance(payload, dict) or payload.get("role") != "managing_partner":
        raise HTTPException(401, "Partner authentication required")
    name = payload.get("sub")
    email = payload.get("email")
    exp = payload.get("exp")
    if (
        not isinstance(name, str)
        or not name.strip()
        or not isinstance(email, str)
        or not email.strip()
        or not isinstance(exp, int)
        or isinstance(exp, bool)
    ):
        raise HTTPException(401, "Partner authentication required")
    current_ts = int(time.time()) if now is None else int(now)
    if exp <= current_ts:
        raise HTTPException(401, "Partner authentication required")
    return PartnerIdentity(name=name, email=email)


def require_partner(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer),
) -> PartnerIdentity:
    if (
        credentials is None
        or credentials.scheme.lower() != "bearer"
        or not credentials.credentials
    ):
        raise HTTPException(401, "Partner authentication required")
    return verify_partner_token(credentials.credentials, request.app.state.settings)
