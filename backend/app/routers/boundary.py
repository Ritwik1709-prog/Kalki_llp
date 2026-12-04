"""Real-time Trust Boundary telemetry and Gemini-powered hypothesis synthesis (/api/boundary)."""
from typing import Literal
from fastapi import APIRouter, Request
from pydantic import Field
from sqlalchemy import func, select

from ..models import (
    credit_ledger,
    engagements,
    eval_runs,
    evidence_items,
    findings,
    policy_monitors,
    utcnow,
)
from ..schemas import Framework, Severity, StrictModel
from ..services.llm_client import LLMError, TrustBoundarySynthesis, _redact_secrets

router = APIRouter(prefix="/api/boundary", tags=["boundary"])


class BoundarySignal(StrictModel):
    engagement_id: str
    vendor_name: str
    framework: Framework | None
    kind: Literal["INJECTION_QUARANTINED", "GEO_CLOAKING", "DRIFT_DETECTED", "CONTRADICTION"]
    control_id: str | None
    severity: Severity
    source_url: str | None
    summary: str
    recorded_at: str


class BoundaryTelemetryResponse(StrictModel):
    total_engagements: int
    pending_partner_review: int
    approved_signed: int
    evidence_items_total: int
    injections_quarantined: int
    contradictions_flagged: int
    geo_cloaking_alerts: int
    monitors_active: int
    drift_alerts: int
    credits_reserved: int
    budget_total: Literal[5000] = 5000
    budget_remaining: int
    olostep_mode: Literal["replay", "record", "live"]
    llm_configured: bool
    llm_model: str
    latest_eval_pass_rate_pct: float | None = None
    latest_eval_injection_immunity_pct: float | None = None
    recent_signals: list[BoundarySignal] = Field(default_factory=list)
    captured_at: str


class BoundaryHypothesisRequest(StrictModel):
    focus_hypothesis: str | None = Field(default=None, max_length=300)


class BoundaryHypothesisResponse(StrictModel):
    telemetry: BoundaryTelemetryResponse
    synthesis: TrustBoundarySynthesis
    llm_mode: Literal["live", "mock", "fallback"]
    model: str
    fallback_reason: str | None = None
    generated_at: str


async def _collect_telemetry(request: Request) -> BoundaryTelemetryResponse:
    settings = request.app.state.settings
    llm = request.app.state.orchestrator.llm

    async with request.app.state.engine.connect() as conn:
        total_engagements = int(
            (await conn.execute(select(func.count()).select_from(engagements))).scalar_one()
        )
        pending_partner_review = int(
            (
                await conn.execute(
                    select(func.count())
                    .select_from(engagements)
                    .where(
                        engagements.c.status.in_(
                            ["PENDING_PARTNER_REVIEW", "AWAITING_PARTNER_REVIEW"]
                        )
                    )
                )
            ).scalar_one()
        )
        approved_signed = int(
            (
                await conn.execute(
                    select(func.count())
                    .select_from(engagements)
                    .where(engagements.c.status.in_(["APPROVED", "COMPLETED"]))
                )
            ).scalar_one()
        )
        evidence_items_total = int(
            (await conn.execute(select(func.count()).select_from(evidence_items))).scalar_one()
        )
        injections_quarantined = int(
            (
                await conn.execute(
                    select(func.count())
                    .select_from(evidence_items)
                    .where(evidence_items.c.injection_detected.is_(True))
                )
            ).scalar_one()
        )
        contradictions_flagged = int(
            (
                await conn.execute(
                    select(func.count())
                    .select_from(findings)
                    .where(findings.c.status == "CONTRADICTED")
                )
            ).scalar_one()
        )
        geo_cloaking_alerts = int(
            (
                await conn.execute(
                    select(func.count())
                    .select_from(findings)
                    .where(findings.c.control_id == "GEO-CLOAKING")
                )
            ).scalar_one()
        )
        monitors_active = int(
            (
                await conn.execute(
                    select(func.count())
                    .select_from(policy_monitors)
                    .where(policy_monitors.c.status == "ACTIVE")
                )
            ).scalar_one()
        )
        drift_alerts = int(
            (
                await conn.execute(
                    select(func.count())
                    .select_from(policy_monitors)
                    .where(policy_monitors.c.status == "DRIFT_DETECTED")
                )
            ).scalar_one()
        )
        credits_reserved = int(
            (
                await conn.execute(
                    select(func.coalesce(func.sum(credit_ledger.c.credits_consumed), 0))
                )
            ).scalar_one()
        )

        latest_eval = (
            await conn.execute(
                select(
                    eval_runs.c.cases_passed,
                    eval_runs.c.cases_total,
                    eval_runs.c.injection_immunity_pct,
                )
                .order_by(eval_runs.c.created_at.desc(), eval_runs.c.id.desc())
                .limit(1)
            )
        ).mappings().first()

        finding_rows = (
            await conn.execute(
                select(
                    findings.c.engagement_id,
                    findings.c.control_id,
                    findings.c.severity,
                    findings.c.status,
                    findings.c.source_url,
                    findings.c.claim_text,
                    findings.c.data,
                    engagements.c.vendor_name,
                    engagements.c.framework,
                    engagements.c.updated_at,
                )
                .select_from(findings.join(engagements, findings.c.engagement_id == engagements.c.id))
                .where(
                    (findings.c.control_id.in_(["EVIDENCE-INTEGRITY", "GEO-CLOAKING", "DRIFT-SENTINEL"]))
                    | (findings.c.status == "CONTRADICTED")
                )
                .order_by(engagements.c.updated_at.desc(), findings.c.id.desc())
                .limit(6)
            )
        ).mappings().all()

    eval_pass_pct = None
    eval_inj_pct = None
    if latest_eval and int(latest_eval["cases_total"] or 0) > 0:
        eval_pass_pct = round(
            (int(latest_eval["cases_passed"]) / int(latest_eval["cases_total"])) * 100.0, 2
        )
        eval_inj_pct = float(latest_eval["injection_immunity_pct"])

    signals: list[BoundarySignal] = []
    for row in finding_rows:
        ctrl = row["control_id"]
        if ctrl == "EVIDENCE-INTEGRITY":
            kind: Literal["INJECTION_QUARANTINED", "GEO_CLOAKING", "DRIFT_DETECTED", "CONTRADICTION"] = "INJECTION_QUARANTINED"
        elif ctrl == "GEO-CLOAKING":
            kind = "GEO_CLOAKING"
        elif ctrl == "DRIFT-SENTINEL":
            kind = "DRIFT_DETECTED"
        else:
            kind = "CONTRADICTION"

        rationale = ""
        if isinstance(row["data"], dict):
            rationale = str(row["data"].get("rationale") or "")
        summary = (rationale or str(row["claim_text"] or "Boundary check triggered")).strip()[:220]

        signals.append(
            BoundarySignal(
                engagement_id=str(row["engagement_id"]),
                vendor_name=str(row["vendor_name"] or "Unknown Vendor"),
                framework=row["framework"],
                kind=kind,
                control_id=ctrl,
                severity=row["severity"] or "HIGH",
                source_url=row["source_url"],
                summary=summary,
                recorded_at=str(row["updated_at"]),
            )
        )

    return BoundaryTelemetryResponse(
        total_engagements=total_engagements,
        pending_partner_review=pending_partner_review,
        approved_signed=approved_signed,
        evidence_items_total=evidence_items_total,
        injections_quarantined=injections_quarantined,
        contradictions_flagged=contradictions_flagged,
        geo_cloaking_alerts=geo_cloaking_alerts,
        monitors_active=monitors_active,
        drift_alerts=drift_alerts,
        credits_reserved=credits_reserved,
        budget_remaining=max(0, 5000 - credits_reserved),
        olostep_mode=settings.olostep_mode,
        llm_configured=not llm.mock,
        llm_model=settings.llm_model,
        latest_eval_pass_rate_pct=eval_pass_pct,
        latest_eval_injection_immunity_pct=eval_inj_pct,
        recent_signals=signals,
        captured_at=utcnow(),
    )


@router.get("/telemetry", response_model=BoundaryTelemetryResponse)
async def get_boundary_telemetry(request: Request):
    return await _collect_telemetry(request)


@router.post("/hypothesis", response_model=BoundaryHypothesisResponse)
async def generate_boundary_hypothesis(
    request: Request,
    payload: BoundaryHypothesisRequest | None = None,
):
    telemetry = await _collect_telemetry(request)
    llm = request.app.state.orchestrator.llm
    settings = request.app.state.settings
    focus = payload.focus_hypothesis if payload else None
    telemetry_dict = telemetry.model_dump()

    if llm.mock:
        synthesis = llm.mock_synthesize_trust_boundary(telemetry_dict, focus)
        return BoundaryHypothesisResponse(
            telemetry=telemetry,
            synthesis=synthesis,
            llm_mode="mock",
            model="deterministic-mock",
            generated_at=utcnow(),
        )

    try:
        synthesis = await llm.synthesize_trust_boundary(telemetry_dict, focus)
        return BoundaryHypothesisResponse(
            telemetry=telemetry,
            synthesis=synthesis,
            llm_mode="live",
            model=settings.llm_model,
            generated_at=utcnow(),
        )
    except LLMError as exc:
        diag = _redact_secrets(getattr(exc, "diagnostic", None) or str(exc), settings)[:240]
        synthesis = llm.mock_synthesize_trust_boundary(telemetry_dict, focus)
        return BoundaryHypothesisResponse(
            telemetry=telemetry,
            synthesis=synthesis,
            llm_mode="fallback",
            model=settings.llm_model,
            fallback_reason=diag,
            generated_at=utcnow(),
        )
