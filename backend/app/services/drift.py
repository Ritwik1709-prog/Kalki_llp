"""Continuous Policy Drift Sentinel & automatic Partner approval revocation."""
import hashlib
import json
from sqlalchemy import select, update
from ..models import approval_gates, audit_logs, engagements, evidence_items, findings, identifier, policy_monitors, utcnow
from .dossier import compute_evidence_version


async def apply_policy_drift(
    conn,
    monitor_row: dict,
    *,
    triggered_by: str,
    diff_summary: str | None = None,
    latest_content_sha256: str | None = None,
) -> dict:
    """Record policy drift on a monitor, log immutable SHA-256 audit entry, and revoke APPROVED dossiers."""
    eid = monitor_row["engagement_id"]
    now = utcnow()
    summary = (diff_summary or "Material change detected on monitored compliance endpoint.").strip()
    target_url = monitor_row["source_url"]
    new_hash = latest_content_sha256 or hashlib.sha256(summary.encode("utf-8")).hexdigest()

    await conn.execute(
        update(policy_monitors)
        .where(policy_monitors.c.id == monitor_row["id"])
        .values(
            status="DRIFT_DETECTED",
            latest_content_sha256=new_hash,
            drift_summary=summary,
            last_checked_at=now,
            triggered_at=now,
        )
    )

    eng_row = dict(
        (await conn.execute(select(engagements).where(engagements.c.id == eid))).mappings().one()
    )
    data = dict(eng_row.get("data") or {})
    was_approved = eng_row["status"] == "APPROVED" or bool(data.get("signed")) or bool(data.get("release_authorized"))
    current_version = int(eng_row["version"])
    new_version = current_version + 1 if was_approved else current_version

    audit_event = {
        "type": "policy_drift_revocation" if was_approved else "policy_drift_alert",
        "engagement_id": eid,
        "monitor_id": monitor_row["id"],
        "source_url": target_url,
        "triggered_by": triggered_by,
        "auto_revoked": was_approved,
        "previous_status": eng_row["status"],
        "version": new_version,
        "diff_summary": summary,
        "detected_at": now,
    }
    prev_hash = eng_row.get("audit_head") or ("0" * 64)
    entry_hash = hashlib.sha256(
        (prev_hash + json.dumps(audit_event, sort_keys=True, separators=(",", ":"))).encode("utf-8")
    ).hexdigest()

    await conn.execute(
        audit_logs.insert().values(
            id=identifier(),
            engagement_id=eid,
            created_at=now,
            actor=triggered_by,
            action=audit_event["type"],
            event=audit_event,
            payload_json=audit_event,
            prev_hash=prev_hash,
            entry_hash=entry_hash,
        )
    )

    new_status = "AWAITING_PARTNER_REVIEW" if was_approved else eng_row["status"]
    if was_approved:
        drift_finding = {
            "id": identifier(),
            "engagement_id": eid,
            "control_id": "DRIFT-SENTINEL",
            "claim_text": "Published vendor policies must remain compliant with the Partner-approved baseline.",
            "status": "CONTRADICTED",
            "severity": "CRITICAL",
            "verbatim_quote": summary,
            "source_url": target_url,
            "confidence": 1.0,
            "citations": [
                {
                    "source_url": target_url,
                    "retrieved_at": now,
                    "evidence_id": f"monitor:{monitor_row['id']}",
                    "content_sha256": new_hash,
                    "verbatim_quote": summary,
                }
            ],
            "partner_status": "PENDING",
            "data": {
                "rationale": f"Auto-revoked by Olostep Drift Sentinel ({triggered_by}). Prior signed approval invalidated.",
                "engagement_version": new_version,
                "drift_monitor_id": monitor_row["id"],
            },
        }
        await conn.execute(findings.insert().values(**drift_finding))

        finding_rows = [
            dict(r)
            for r in (await conn.execute(select(findings).where(findings.c.engagement_id == eid))).mappings()
        ]
        evidence_rows = [
            dict(r)
            for r in (await conn.execute(select(evidence_items).where(evidence_items.c.engagement_id == eid))).mappings()
        ]
        unresolved = data.get("unresolved") or []
        evidence_ver = compute_evidence_version(
            finding_rows, evidence_rows, unresolved, version=new_version
        )
        await conn.execute(
            approval_gates.insert().values(
                engagement_id=eid,
                status="PENDING",
                reviewed_version=new_version,
                evidence_version=evidence_ver,
                partner_notes="Prior approval auto-revoked by Drift Sentinel; fresh Managing Partner sign-off required.",
            )
        )
        data.update(
            {
                "signed": False,
                "release_authorized": False,
                "delivery_kind": "auto_revoked_drift",
                "auto_revoked": True,
                "auto_revoke_reason": summary,
                "revoked_at": now,
                "revoked_by": triggered_by,
                "signature_sha256": None,
                "approved_version": None,
                "approved_evidence_version": None,
            }
        )
    else:
        data.update({"drift_alert": summary, "drift_detected_at": now})

    await conn.execute(
        update(engagements)
        .where(engagements.c.id == eid)
        .values(
            status=new_status,
            version=new_version,
            data=data,
            audit_head=entry_hash,
            updated_at=now,
        )
    )

    return {
        "engagement_id": eid,
        "monitor_id": monitor_row["id"],
        "engagement_status": new_status,
        "version": new_version,
        "auto_revoked": was_approved,
        "audit_head": entry_hash,
        "diff_summary": summary,
    }
