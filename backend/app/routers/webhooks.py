"""Authenticated Olostep webhooks for continuous Policy Drift Sentinel."""
import hashlib
import hmac
import json
from fastapi import APIRouter, Header, HTTPException, Request
from pydantic import Field
from sqlalchemy import select
from ..models import policy_monitors
from ..schemas import StrictModel
from ..services.drift import apply_policy_drift

router = APIRouter(prefix="/api/webhooks", tags=["webhooks"])


class OlostepDriftPayload(StrictModel):
    monitor_id: str | None = None
    provider_monitor_id: str | None = None
    diff_summary: str = Field(
        default="Material policy modification detected on monitored vendor URL.",
        min_length=3,
        max_length=2000,
    )
    changed_url: str | None = None


def _verify_webhook_signature(secret: str, raw_body: bytes, header_sig: str | None) -> None:
    if not secret:
        raise HTTPException(503, "Olostep webhook secret is not configured")
    if not header_sig:
        raise HTTPException(401, "Missing webhook signature")
    provided = header_sig.strip()
    if provided.startswith("sha256="):
        provided = provided[7:]
    expected = hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(provided.lower(), expected):
        raise HTTPException(401, "Invalid webhook signature")


@router.post("/olostep/drift", name="olostep_drift_webhook")
async def olostep_drift_webhook(
    request: Request,
    x_olostep_signature: str | None = Header(default=None),
):
    raw_body = await request.body()
    secret = request.app.state.settings.olostep_webhook_secret.get_secret_value()
    _verify_webhook_signature(secret, raw_body, x_olostep_signature)

    try:
        payload = OlostepDriftPayload.model_validate(json.loads(raw_body))
    except Exception:
        raise HTTPException(422, "Invalid webhook payload") from None

    if not payload.monitor_id and not payload.provider_monitor_id:
        raise HTTPException(422, "Monitor identifier is required")

    async with request.app.state.engine.begin() as conn:
        if payload.provider_monitor_id:
            stmt = select(policy_monitors).where(
                policy_monitors.c.provider_monitor_id == payload.provider_monitor_id
            )
        else:
            stmt = select(policy_monitors).where(policy_monitors.c.id == payload.monitor_id)
        mon = (await conn.execute(stmt)).mappings().first()
        if mon is None:
            raise HTTPException(404, "Monitor not found")
        outcome = await apply_policy_drift(
            conn,
            dict(mon),
            triggered_by="olostep_webhook",
            diff_summary=payload.diff_summary,
        )

    return {
        "status": "drift_recorded",
        **outcome,
    }
