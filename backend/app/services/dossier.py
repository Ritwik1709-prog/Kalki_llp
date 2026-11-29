"""Canonical evidence versioning and signed PDF dossier rendering."""
import hashlib
import json


def compute_evidence_version(findings_rows, evidence_rows, unresolved_gaps) -> str:
    """Compute a deterministic SHA-256 digest over persisted findings, evidence, and gaps."""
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
            for f in findings_rows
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


def build_dossier_lines(
    engagement_row: dict,
    findings_rows: list[dict],
    evidence_rows: list[dict],
    gate_row: dict,
    unresolved_gaps: list,
) -> list[str]:
    """Format the approved, exact-version dossier lines for ReportLab PDF output."""
    data = engagement_row.get("data") or {}
    evidence_by_id = {e.get("id"): e for e in evidence_rows}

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

    if not findings_rows:
        lines.append("No findings recorded.")
    for idx, finding in enumerate(findings_rows, start=1):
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
                f"RETRIEVED AT: {retrieved_at} | CONTENT SHA-256: {content_sha}",
            ]
        )
        if finding.get("redline_original") or finding.get("redline_proposed"):
            lines.append(f"REDLINE ORIGINAL: {finding.get('redline_original') or 'N/A'}")
            lines.append(f"REDLINE PROPOSED: {finding.get('redline_proposed') or 'N/A'}")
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
