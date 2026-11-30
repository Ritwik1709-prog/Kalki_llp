import asyncio
from datetime import datetime, timezone
import hashlib
import hmac
import json
from typing import Literal
from fastapi import APIRouter, Depends, Request, HTTPException, Query, Header
from fastapi.responses import JSONResponse
from pydantic import Field, model_validator, field_validator
from sqlalchemy import select, func, update
from ..schemas import StrictModel, Framework, Claim
from ..models import engagements, agent_steps, evidence_items, findings, approval_gates, audit_logs, identifier, utcnow
from ..presets import load_fixtures
from ..services.auth import PartnerIdentity, require_partner
from ..services.dossier import build_dossier_lines, compute_evidence_version, filter_active_findings
from ..services.olostep_gateway import url_host, UnsafeURL
from ..streaming import pdf_response, sse_response
from .responses import CreatedEngagement, QueueResponse, DetailResponse, DecisionResponse

router = APIRouter(prefix="/api/engagements", tags=["engagements"])

_DECISION_ELIGIBLE_STATUSES = {"AWAITING_PARTNER_REVIEW", "PENDING_PARTNER_REVIEW", "DELIVERED", "APPROVED"}


def _validate_claims(claims: list[Claim]) -> None:
    if len({c.control_id for c in claims}) != len(claims):
        raise ValueError("Control IDs must be unique")
    if any(not c.text.strip() or len(c.text) > 10000 or not c.control_id.strip() or len(c.control_id) > 100 for c in claims):
        raise ValueError("Claims must be nonempty and bounded")


def _schedule_orchestration(request: Request, eid: str) -> None:
    task = asyncio.create_task(request.app.state.orchestrator.run(eid))
    request.app.state.tasks.add(task)
    def completed(done_task):
        request.app.state.tasks.discard(done_task)
        if not done_task.cancelled():
            done_task.exception()  # Consume errors without leaking sensitive exceptions.
    task.add_done_callback(completed)


class CreateEngagement(StrictModel):
    preset_id: str | None = None
    vendor_name: str | None = Field(default=None,min_length=1,max_length=150)
    target_url: str | None = Field(default=None,max_length=2048)
    framework: Framework | None = None
    questionnaire: list[Claim] | None = Field(default=None,min_length=1,max_length=30)
    mode_override: Literal["replay","record","live"] | None = None

    @field_validator("framework",mode="before")
    @classmethod
    def normalize_framework(cls,value):
        return value.strip().upper() if isinstance(value,str) else value

    @model_validator(mode="after")
    def selection(self):
        custom = [self.vendor_name,self.target_url,self.framework,self.questionnaire]
        if self.preset_id:
            if any(value is not None for value in custom):
                raise ValueError("Choose a preset OR custom fields")
        elif any(value is None for value in custom):
            raise ValueError("Custom engagement requires all vendor and questionnaire fields")
        if self.questionnaire:
            _validate_claims(self.questionnaire)
        return self


class LaunchRecheckRequest(StrictModel):
    questionnaire: list[Claim] | None = Field(default=None, min_length=1, max_length=30)
    recheck_reason: str = Field(min_length=5, max_length=2000)

    @field_validator("recheck_reason")
    @classmethod
    def validate_recheck_reason(cls, value: str) -> str:
        cleaned = value.strip()
        if not 5 <= len(cleaned) <= 2000:
            raise ValueError("Recheck reason must be between 5 and 2000 characters")
        return cleaned

    @model_validator(mode="after")
    def check_claims(self):
        if self.questionnaire is not None:
            _validate_claims(self.questionnaire)
        return self


class PartnerDecisionRequest(StrictModel):
    decision: Literal["APPROVED", "REJECTED", "RECHECK"]
    rationale: str = Field(min_length=5, max_length=4000)
    reviewed_version: int = Field(ge=1)
    evidence_version: str = Field(pattern=r"^[0-9a-f]{64}$")
    partner_notes: str | None = Field(default=None, max_length=4000)

    @field_validator("rationale")
    @classmethod
    def validate_rationale(cls, value: str) -> str:
        cleaned = value.strip()
        if not 5 <= len(cleaned) <= 4000:
            raise ValueError("Rationale must be between 5 and 4000 characters")
        return cleaned


async def engagement(request,eid):
    async with request.app.state.engine.connect() as conn:
        row = (await conn.execute(select(engagements).where(engagements.c.id==eid))).mappings().first()
    if row is None:
        raise HTTPException(404,"Engagement not found")
    return dict(row)


async def _load_evidence_context(conn, eid: str) -> tuple[list[dict], list[dict], list[dict]]:
    finding_rows = [dict(r) for r in (await conn.execute(select(findings).where(findings.c.engagement_id==eid))).mappings()]
    evidence_rows = [dict(r) for r in (await conn.execute(select(evidence_items).where(evidence_items.c.engagement_id==eid).order_by(evidence_items.c.created_at, evidence_items.c.id))).mappings()]
    gate_rows = [dict(r) for r in (await conn.execute(select(approval_gates).where(approval_gates.c.engagement_id==eid))).mappings()]
    return finding_rows, evidence_rows, gate_rows


@router.post("",status_code=202,response_model=CreatedEngagement)
async def create(body: CreateEngagement, request: Request):
    settings = request.app.state.settings
    if body.mode_override is not None and settings.olostep_mode != "live":
        raise HTTPException(403,"Mode override requires server live mode")
    preset = None
    if body.preset_id:
        preset = next((f.preset for f in load_fixtures() if f.preset.id==body.preset_id),None)
        if preset is None:
            raise HTTPException(404,"Preset not found")
        if body.mode_override not in {None,"replay"}:
            raise HTTPException(422,"Synthetic presets require replay mode")
    name,url,framework,claims = (preset.vendor_name,preset.target_url,preset.framework,preset.questionnaire) if preset else (
        body.vendor_name,body.target_url,body.framework,body.questionnaire)
    try:
        url_host(url)
        for claim in claims:
            url_host(claim.source_url)
    except UnsafeURL:
        raise HTTPException(422,"Invalid public vendor or claim URL") from None
    eid = identifier()
    row = dict(id=eid,code=f"KLK-{datetime.now(timezone.utc).year}-{eid[:8].upper()}",vendor_name=name,
        target_url=url,framework=framework,questionnaire_json=[claim.model_dump() for claim in claims],status="DRAFT",
        data={"preset_id":body.preset_id,"synthetic":preset is not None,"mode":"replay" if preset else body.mode_override or settings.olostep_mode,
              "signed":False,"release_authorized":False})
    async with request.app.state.engine.begin() as conn:
        await conn.execute(engagements.insert().values(**row))
    _schedule_orchestration(request, eid)
    return {"id":eid,"code":row["code"],"status":"DRAFT","stream_url":f"/api/engagements/{eid}/stream"}


@router.get("",response_model=QueueResponse)
async def listing(request:Request, limit:int=Query(20,ge=1,le=100),offset:int=Query(0,ge=0)):
    async with request.app.state.engine.connect() as conn:
        count = (await conn.execute(select(func.count()).select_from(engagements))).scalar_one()
        rows = (await conn.execute(select(engagements.c.id,engagements.c.code,engagements.c.vendor_name,
            engagements.c.framework,engagements.c.status,engagements.c.risk_score,engagements.c.credits_used,
            engagements.c.duration_ms,engagements.c.created_at).order_by(engagements.c.created_at.desc(),engagements.c.id).limit(limit).offset(offset))).mappings().all()
        statuses = (await conn.execute(select(engagements.c.status,func.count()).group_by(engagements.c.status))).all()
    return {"items":[dict(row) for row in rows],"total":count,"limit":limit,"offset":offset,"summary":dict(statuses)}


@router.get("/{eid}/stream")
async def stream(eid:str,request:Request,last_event_id:str|None=Header(default=None)):
    row = await engagement(request,eid)
    try:
        after = int(last_event_id) if last_event_id is not None else 0
        if not 0 <= after <= row["event_seq"]:
            raise ValueError
    except ValueError:
        raise HTTPException(422,"Invalid Last-Event-ID") from None
    return sse_response(request.app.state.event_bus.stream(eid,after))


@router.get("/{eid}",response_model=DetailResponse)
async def detail(eid:str,request:Request):
    row = await engagement(request,eid)
    result = {"engagement":row}
    async with request.app.state.engine.connect() as conn:
        for key,table in [("steps",agent_steps),("evidence",evidence_items),("findings",findings),
                          ("approval_gates",approval_gates),("audit_logs",audit_logs)]:
            query = select(table).where(table.c.engagement_id==eid)
            if table is agent_steps:
                query = query.order_by(table.c.sequence)
            elif "created_at" in table.c:
                query = query.order_by(table.c.created_at,table.c.id)
            result[key] = [dict(r) for r in (await conn.execute(query)).mappings()]
    result["approval_gate"] = next((g for g in result["approval_gates"] if g["status"]=="PENDING"),None)
    unresolved = (row.get("data") or {}).get("unresolved") or []
    result["current_evidence_version"] = compute_evidence_version(
        result["findings"], result["evidence"], unresolved, version=row["version"]
    )
    return result


@router.post("/{eid}/decision", response_model=DecisionResponse)
async def decide(
    eid: str,
    body: PartnerDecisionRequest,
    request: Request,
    partner: PartnerIdentity = Depends(require_partner),
):
    reviewer_label = f"{partner.name} <{partner.email}>"
    notes_clean = body.partner_notes.strip() if body.partner_notes and body.partner_notes.strip() else None

    async with request.app.state.engine.begin() as conn:
        row_mapping = (await conn.execute(select(engagements).where(engagements.c.id==eid))).mappings().first()
        if row_mapping is None:
            raise HTTPException(404, "Engagement not found")
        row = dict(row_mapping)

        if row["status"] not in _DECISION_ELIGIBLE_STATUSES:
            raise HTTPException(409, "Engagement is not in a reviewable state")
        if row["status"] == "APPROVED" and body.decision == "APPROVED":
            raise HTTPException(409, "Engagement is already approved; submit RECHECK or REJECTED to reopen")

        finding_rows, evidence_rows, gate_rows = await _load_evidence_context(conn, eid)
        data = dict(row.get("data") or {})
        unresolved = data.get("unresolved") or []
        live_evidence_version = compute_evidence_version(
            finding_rows, evidence_rows, unresolved, version=row["version"]
        )

        if body.reviewed_version != row["version"] or not hmac.compare_digest(body.evidence_version, live_evidence_version):
            raise HTTPException(409, "Stale review version or modified evidence; refresh before deciding")

        decided_at = utcnow()
        gate_values = {
            "status": body.decision,
            "reviewer": reviewer_label,
            "reviewed_version": row["version"],
            "reviewed_at": decided_at,
            "rationale": body.rationale,
            "partner_notes": notes_clean,
            "decided_by": reviewer_label,
            "decided_at": decided_at,
            "evidence_version": live_evidence_version,
        }

        pending_gate = next((g for g in reversed(gate_rows) if g["status"] == "PENDING"), None)
        if pending_gate is not None:
            await conn.execute(
                update(approval_gates)
                .where(approval_gates.c.id == pending_gate["id"])
                .values(**gate_values)
            )
            gate_record = {**pending_gate, **gate_values}
        else:
            gate_id = identifier()
            gate_record = {"id": gate_id, "engagement_id": eid, **gate_values}
            await conn.execute(approval_gates.insert().values(**gate_record))

        active_finding_ids = [f["id"] for f in filter_active_findings(finding_rows, row["version"])]
        if active_finding_ids:
            await conn.execute(
                update(findings)
                .where(findings.c.id.in_(active_finding_ids))
                .values(partner_status=body.decision)
            )

        new_version = row["version"]
        signature_sha256: str | None = None
        if body.decision == "APPROVED":
            new_status = "APPROVED"
            sig_payload = {
                "engagement_id": eid,
                "version": row["version"],
                "evidence_version": live_evidence_version,
                "reviewer": reviewer_label,
                "decided_at": decided_at,
                "rationale": body.rationale,
            }
            signature_sha256 = hashlib.sha256(
                json.dumps(sig_payload, sort_keys=True, separators=(",", ":")).encode("utf-8")
            ).hexdigest()
            data.update(
                {
                    "signed": True,
                    "release_authorized": True,
                    "delivery_kind": "signed_dossier",
                    "signature_sha256": signature_sha256,
                    "approved_version": row["version"],
                    "approved_evidence_version": live_evidence_version,
                    "approved_by": reviewer_label,
                    "approved_at": decided_at,
                }
            )
        elif body.decision == "REJECTED":
            new_status = "REJECTED"
            data.update(
                {
                    "signed": False,
                    "release_authorized": False,
                    "delivery_kind": "rejected_analysis",
                    "signature_sha256": None,
                    "approved_version": None,
                    "approved_evidence_version": None,
                }
            )
        else:
            new_version = row["version"] + 1
            new_status = "RECHECK"
            data.update(
                {
                    "signed": False,
                    "release_authorized": False,
                    "delivery_kind": "recheck_requested",
                    "signature_sha256": None,
                    "approved_version": None,
                    "approved_evidence_version": None,
                }
            )

        audit_event = {
            "type": "partner_decision",
            "engagement_id": eid,
            "decision": body.decision,
            "reviewer": reviewer_label,
            "reviewed_version": row["version"],
            "evidence_version": live_evidence_version,
            "rationale": body.rationale,
            "decided_at": decided_at,
            "signature_sha256": signature_sha256,
        }
        prev_hash = row["audit_head"] or ("0" * 64)
        entry_hash = hashlib.sha256(
            (prev_hash + json.dumps(audit_event, sort_keys=True, separators=(",", ":"))).encode("utf-8")
        ).hexdigest()

        await conn.execute(
            audit_logs.insert().values(
                id=identifier(),
                engagement_id=eid,
                created_at=decided_at,
                actor=reviewer_label,
                action="partner_decision",
                event=audit_event,
                payload_json=audit_event,
                prev_hash=prev_hash,
                entry_hash=entry_hash,
            )
        )
        await conn.execute(
            update(engagements)
            .where(engagements.c.id == eid)
            .values(
                status=new_status,
                version=new_version,
                data=data,
                audit_head=entry_hash,
                updated_at=decided_at,
            )
        )

    return DecisionResponse(
        engagement_id=eid,
        status=new_status,
        version=new_version,
        signed=bool(data.get("signed")),
        release_authorized=bool(data.get("release_authorized")),
        signature_sha256=signature_sha256,
        gate=gate_record,
        audit_head=entry_hash,
    )


@router.post("/{eid}/recheck", status_code=202, response_model=CreatedEngagement)
async def launch_recheck(
    eid: str,
    body: LaunchRecheckRequest,
    request: Request,
    partner: PartnerIdentity = Depends(require_partner),
):
    if body.questionnaire is not None:
        try:
            for claim in body.questionnaire:
                url_host(claim.source_url)
        except UnsafeURL:
            raise HTTPException(422, "Invalid public vendor or claim URL") from None

    reviewer_label = f"{partner.name} <{partner.email}>"
    launched_at = utcnow()

    async with request.app.state.engine.begin() as conn:
        row_mapping = (await conn.execute(select(engagements).where(engagements.c.id == eid))).mappings().first()
        if row_mapping is None:
            raise HTTPException(404, "Engagement not found")
        row = dict(row_mapping)
        if row["status"] != "RECHECK":
            raise HTTPException(409, "Engagement must be in RECHECK state to re-run investigation")

        data = dict(row.get("data") or {})
        data.update(
            {
                "signed": False,
                "release_authorized": False,
                "delivery_kind": "recheck_in_progress",
                "last_recheck_reason": body.recheck_reason,
                "signature_sha256": None,
                "approved_version": None,
                "approved_evidence_version": None,
            }
        )
        audit_event = {
            "type": "partner_recheck_launched",
            "engagement_id": eid,
            "version": row["version"],
            "reviewer": reviewer_label,
            "recheck_reason": body.recheck_reason,
            "claims_updated": body.questionnaire is not None,
            "launched_at": launched_at,
        }
        prev_hash = row["audit_head"] or ("0" * 64)
        entry_hash = hashlib.sha256(
            (prev_hash + json.dumps(audit_event, sort_keys=True, separators=(",", ":"))).encode("utf-8")
        ).hexdigest()

        await conn.execute(
            audit_logs.insert().values(
                id=identifier(),
                engagement_id=eid,
                created_at=launched_at,
                actor=reviewer_label,
                action="partner_recheck_launched",
                event=audit_event,
                payload_json=audit_event,
                prev_hash=prev_hash,
                entry_hash=entry_hash,
            )
        )
        updates = {
            "status": "DRAFT",
            "data": data,
            "audit_head": entry_hash,
            "updated_at": launched_at,
        }
        if body.questionnaire is not None:
            updates["questionnaire_json"] = [claim.model_dump() for claim in body.questionnaire]

        await conn.execute(update(engagements).where(engagements.c.id == eid).values(**updates))

    _schedule_orchestration(request, eid)
    return {"id": eid, "code": row["code"], "status": "DRAFT", "stream_url": f"/api/engagements/{eid}/stream"}


async def _authorize_signed_dossier(request: Request, eid: str):
    async with request.app.state.engine.connect() as conn:
        row_mapping = (await conn.execute(select(engagements).where(engagements.c.id == eid))).mappings().first()
        if row_mapping is None:
            raise HTTPException(404, "Engagement not found")
        row = dict(row_mapping)
        finding_rows, evidence_rows, gate_rows = await _load_evidence_context(conn, eid)

    data = row.get("data") or {}
    unresolved = data.get("unresolved") or []
    live_evidence_version = compute_evidence_version(
        finding_rows, evidence_rows, unresolved, version=row["version"]
    )

    approved_gates = [
        g for g in gate_rows
        if g.get("status") == "APPROVED" and g.get("reviewed_version") == row["version"]
    ]
    approved_gates.sort(key=lambda g: g.get("decided_at") or "")
    gate = approved_gates[-1] if approved_gates else None

    if (
        row["status"] != "APPROVED"
        or data.get("signed") is not True
        or data.get("release_authorized") is not True
        or gate is None
        or not gate.get("decided_by")
        or not gate.get("decided_at")
        or gate.get("reviewed_version") != row["version"]
        or data.get("approved_version") != row["version"]
        or not hmac.compare_digest(gate.get("evidence_version") or "", live_evidence_version)
        or not hmac.compare_digest(data.get("approved_evidence_version") or "", live_evidence_version)
    ):
        raise HTTPException(
            403,
            "Signed dossier release requires authenticated exact-version Partner approval",
        )

    active_findings = filter_active_findings(finding_rows, row["version"])
    return row, active_findings, evidence_rows, gate, unresolved, live_evidence_version


@router.get("/{eid}/dossier.pdf")
async def export_dossier(
    eid: str,
    request: Request,
    _partner: PartnerIdentity = Depends(require_partner),
):
    row, active_findings, evidence_rows, gate, unresolved, _ = await _authorize_signed_dossier(request, eid)
    code = (row.get("code") or eid).replace('"', "")
    lines = build_dossier_lines(row, active_findings, evidence_rows, gate, unresolved)
    return pdf_response(lines, filename=f"kalki-{code}-v{row['version']}-signed.pdf")


@router.get("/{eid}/dossier.json")
async def export_dossier_json(
    eid: str,
    request: Request,
    _partner: PartnerIdentity = Depends(require_partner),
):
    row, active_findings, evidence_rows, gate, unresolved, live_evidence_version = await _authorize_signed_dossier(request, eid)
    async with request.app.state.engine.connect() as conn:
        audit_rows = [
            dict(r)
            for r in (
                await conn.execute(
                    select(audit_logs)
                    .where(audit_logs.c.engagement_id == eid)
                    .order_by(audit_logs.c.created_at, audit_logs.c.id)
                )
            ).mappings()
        ]

    data = row.get("data") or {}
    code = (row.get("code") or eid).replace('"', "")
    payload = {
        "issuer": "Kalki LLP",
        "exported_at": utcnow(),
        "engagement": {
            "id": row["id"],
            "code": row.get("code"),
            "vendor_name": row.get("vendor_name"),
            "target_url": row.get("target_url"),
            "framework": row.get("framework"),
            "status": row["status"],
            "version": row["version"],
            "risk_score": row.get("risk_score"),
            "credits_used": row.get("credits_used"),
            "created_at": row.get("created_at"),
            "updated_at": row.get("updated_at"),
        },
        "findings": active_findings,
        "evidence": [
            {
                "id": ev["id"],
                "source_url": ev["source_url"],
                "page_type": ev["page_type"],
                "content_sha256": ev["content_sha256"],
                "cache_key_sha256": ev["cache_key_sha256"],
                "retrieved_at": ev["retrieved_at"],
                "provenance": ev["provenance"],
                "injection_detected": bool(ev["injection_detected"]),
                "cache_hit": bool(ev["cache_hit"]),
                "created_at": ev["created_at"],
            }
            for ev in evidence_rows
        ],
        "unresolved": unresolved,
        "approval_gate": gate,
        "signature_sha256": data.get("signature_sha256"),
        "current_evidence_version": live_evidence_version,
        "audit_head": row.get("audit_head"),
        "audit_logs": audit_rows,
    }
    return JSONResponse(
        content=payload,
        headers={
            "Content-Disposition": f'attachment; filename="kalki-{code}-v{row["version"]}-proof.json"',
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )
