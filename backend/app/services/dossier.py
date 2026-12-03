"""Canonical evidence versioning and signed PDF dossier rendering."""
import hashlib
import json


def finding_engagement_version(finding_row: dict) -> int:
    """Return finding engagement version; legacy findings without stamp belong to v1."""
    raw = (finding_row.get("data") or {}).get("engagement_version")
    return int(raw) if raw is not None else 1


def filter_active_findings(findings_rows: list[dict], version: int | None) -> list[dict]:
    """Filter findings to those produced for the target engagement version."""
    if version is None:
        return list(findings_rows)
    return [f for f in findings_rows if finding_engagement_version(f) == version]


def compute_evidence_version(
    findings_rows,
    evidence_rows,
    unresolved_gaps,
    version: int | None = None,
) -> str:
    """Compute a deterministic SHA-256 digest over active findings, evidence, and gaps."""
    scoped_findings = filter_active_findings(list(findings_rows), version)
    normalized_findings = sorted(
        (
            [
                f.get("id"),
                f.get("control_id"),
                f.get("status"),
                f.get("severity"),
                f.get("verbatim_quote"),
                f.get("source_url"),
                f.get("citations") or [],
                f.get("redline_original"),
                f.get("redline_proposed"),
            ]
            for f in scoped_findings
        ),
        key=lambda item: (str(item[0] or ""), str(item[1] or "")),
    )
    normalized_evidence = sorted(
        (
            [
                e.get("id"),
                e.get("source_url"),
                e.get("content_sha256"),
                bool(e.get("injection_detected")),
                e.get("retrieved_at"),
            ]
            for e in evidence_rows
        ),
        key=lambda item: str(item[0] or ""),
    )
    canonical = {
        "findings": normalized_findings,
        "evidence": normalized_evidence,
        "unresolved_gaps": list(unresolved_gaps or []),
    }
    encoded = json.dumps(canonical, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def build_dossier_document(
    engagement_row: dict,
    findings_rows: list[dict],
    evidence_rows: list[dict],
    gate_row: dict,
    unresolved_gaps: list,
    monitor_rows: list[dict] | None = None,
) -> dict:
    """Build structured, human-readable dossier sections for formatted ReportLab PDF output."""
    data = engagement_row.get("data") or {}
    evidence_by_id = {e.get("id"): e for e in evidence_rows}
    active_findings = filter_active_findings(findings_rows, engagement_row.get("version"))

    formatted_findings = []
    for finding in active_findings:
        citations = finding.get("citations") or []
        web_cite = citations[0] if citations else {}
        ev = evidence_by_id.get(web_cite.get("evidence_id"), {})
        formatted_findings.append(
            {
                "control_id": finding.get("control_id") or "N/A",
                "status": finding.get("status") or "UNVERIFIED",
                "severity": finding.get("severity") or "MEDIUM",
                "claim_text": finding.get("claim_text") or "N/A",
                "verbatim_quote": finding.get("verbatim_quote") or "N/A",
                "source_url": finding.get("source_url") or web_cite.get("source_url") or "N/A",
                "jurisdiction": ev.get("jurisdiction") or "GLOBAL",
                "has_screenshot": bool(ev.get("screenshot_url")),
                "retrieved_at": web_cite.get("retrieved_at") or ev.get("retrieved_at") or "N/A",
                "content_sha256": web_cite.get("content_sha256") or ev.get("content_sha256") or "N/A",
                "redline_original": finding.get("redline_original"),
                "redline_proposed": finding.get("redline_proposed"),
            }
        )

    gap_items = []
    adverse_leads = []
    for gap in unresolved_gaps or []:
        if not isinstance(gap, dict):
            gap_items.append({"reason": str(gap)})
            continue
        leads = gap.get("leads")
        if isinstance(leads, list) and leads:
            adverse_leads.extend(lead for lead in leads if isinstance(lead, dict))
        else:
            gap_items.append(gap)

    return {
        "engagement": engagement_row,
        "findings": formatted_findings,
        "regulatory_intel": data.get("regulatory_intel"),
        "monitors": monitor_rows or [],
        "gap_items": gap_items,
        "adverse_leads": adverse_leads,
        "signoff": {
            "partner": gate_row.get("decided_by") or gate_row.get("reviewer"),
            "decided_at": gate_row.get("decided_at") or gate_row.get("reviewed_at"),
            "rationale": gate_row.get("rationale") or "",
            "reviewed_version": gate_row.get("reviewed_version"),
            "evidence_version": gate_row.get("evidence_version"),
            "audit_head": engagement_row.get("audit_head") or "N/A",
            "signature_sha256": data.get("signature_sha256") or "N/A",
        },
    }


def build_dossier_lines(
    engagement_row: dict,
    findings_rows: list[dict],
    evidence_rows: list[dict],
    gate_row: dict,
    unresolved_gaps: list,
    monitor_rows: list[dict] | None = None,
) -> list[str]:
    """Format the approved, exact-version dossier lines for ReportLab PDF output."""
    data = engagement_row.get("data") or {}
    evidence_by_id = {e.get("id"): e for e in evidence_rows}
    active_findings = filter_active_findings(findings_rows, engagement_row.get("version"))

    lines = [
        f"ENGAGEMENT CODE: {engagement_row.get('code') or engagement_row.get('id')}",
        f"VENDOR NAME: {engagement_row.get('vendor_name') or 'Unknown'}",
        f"TARGET URL: {engagement_row.get('target_url') or 'N/A'}",
        f"FRAMEWORK: {engagement_row.get('framework') or 'N/A'}",
        f"STATUS: {engagement_row.get('status')} / SIGNED",
        f"REVIEWED VERSION: v{engagement_row.get('version')}",
        f"RISK SCORE: {engagement_row.get('risk_score') if engagement_row.get('risk_score') is not None else 'N/A'}/100",
        "",
        "=== FINDINGS & VERBATIM CITATIONS ===",
    ]

    if not active_findings:
        lines.append("No findings recorded.")
    for idx, finding in enumerate(active_findings, start=1):
        citations = finding.get("citations") or []
        web_cite = citations[0] if citations else {}
        ev = evidence_by_id.get(web_cite.get("evidence_id"), {})
        retrieved_at = web_cite.get("retrieved_at") or ev.get("retrieved_at") or "N/A"
        content_sha = web_cite.get("content_sha256") or ev.get("content_sha256") or "N/A"
        lines.extend(
            [
                f"[{idx}] CONTROL: {finding.get('control_id') or 'N/A'} | STATUS: {finding.get('status') or 'N/A'} | SEVERITY: {finding.get('severity')}",
                f"CLAIM: {finding.get('claim_text') or 'N/A'}",
                f"VERBATIM QUOTE: {finding.get('verbatim_quote') or 'N/A'}",
                f"SOURCE URL: {finding.get('source_url') or web_cite.get('source_url') or 'N/A'}",
                (
                    f"JURISDICTION: {ev.get('jurisdiction') or 'GLOBAL'} | "
                    f"SCREENSHOT: {'ATTACHED' if ev.get('screenshot_url') else 'TEXT-ONLY'} | "
                    f"RETRIEVED AT: {retrieved_at} | CONTENT SHA-256: {content_sha}"
                ),
            ]
        )
        if finding.get("redline_original") or finding.get("redline_proposed"):
            lines.append(f"REDLINE ORIGINAL: {finding.get('redline_original') or 'N/A'}")
            lines.append(f"REDLINE PROPOSED: {finding.get('redline_proposed') or 'N/A'}")
        lines.append("")

    reg_intel = data.get("regulatory_intel")
    if isinstance(reg_intel, dict) and reg_intel.get("answer") is not None:
        lines.append("=== OLOSTEP ANSWERS REGULATORY INTELLIGENCE ===")
        lines.append(f"PROVENANCE: {reg_intel.get('provenance') or 'olostep'} | CACHE SHA-256: {reg_intel.get('cache_key_sha256') or 'N/A'}")
        lines.append(f"SUMMARY: {json.dumps(reg_intel.get('answer'), sort_keys=True)}")
        if reg_intel.get("sources"):
            lines.append(f"SOURCES: {', '.join(reg_intel['sources'])}")
        lines.append("")

    lines.append("=== DRIFT SENTINEL MONITORS ===")
    if not monitor_rows:
        lines.append("No active continuous policy monitors attached.")
    else:
        for mon in monitor_rows:
            lines.append(
                f"- [{mon.get('status')}] {mon.get('source_url')} ({mon.get('jurisdiction', 'GLOBAL')}) | provider_id={mon.get('provider_monitor_id') or 'local'}"
            )
            if mon.get("drift_summary"):
                lines.append(f"  LAST DRIFT: {mon.get('drift_summary')}")
    lines.append("")

    lines.append("=== UNRESOLVED EVIDENCE GAPS ===")
    if not unresolved_gaps:
        lines.append("None.")
    else:
        for gap in unresolved_gaps:
            lines.append(f"- {json.dumps(gap, sort_keys=True)}")

    lines.extend(
        [
            "",
            "=== CRYPTOGRAPHIC PARTNER SIGN-OFF ===",
            f"MANAGING PARTNER: {gate_row.get('decided_by') or gate_row.get('reviewer')}",
            f"DECIDED AT: {gate_row.get('decided_at') or gate_row.get('reviewed_at')}",
            f"RATIONALE: {gate_row.get('rationale') or ''}",
            f"REVIEWED VERSION: v{gate_row.get('reviewed_version')}",
            f"EVIDENCE VERSION SHA-256: {gate_row.get('evidence_version')}",
            f"AUDIT HEAD SHA-256: {engagement_row.get('audit_head') or 'N/A'}",
            f"SIGNATURE SHA-256: {data.get('signature_sha256') or 'N/A'}",
        ]
    )
    return lines
