import asyncio
from contextlib import suppress
from io import BytesIO
import json
import re
from xml.sax.saxutils import escape as xml_escape
from fastapi.responses import StreamingResponse
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.platypus import (
    HRFlowable,
    KeepTogether,
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)


async def heartbeat_stream(events, interval=15):
    iterator = events.__aiter__()
    pending = asyncio.create_task(anext(iterator))
    try:
        while True:
            done, _ = await asyncio.wait({pending}, timeout=interval)
            if not done:
                yield ": keep-alive\n\n"
                continue
            try:
                value = pending.result()
            except StopAsyncIteration:
                break
            yield value
            pending = asyncio.create_task(anext(iterator))
    finally:
        pending.cancel()
        with suppress(asyncio.CancelledError, StopAsyncIteration):
            await pending
        if hasattr(iterator, "aclose"):
            await iterator.aclose()


def sse_response(events):
    return StreamingResponse(heartbeat_stream(events), media_type="text/event-stream", headers={
        "Cache-Control": "no-cache", "Connection": "keep-alive", "X-Accel-Buffering": "no"})


_CHAR_REPLACEMENTS = {
    "\u2018": "'",
    "\u2019": "'",
    "\u201c": '"',
    "\u201d": '"',
    "\u2013": "-",
    "\u2014": "--",
    "\u2022": "*",
    "\u2026": "...",
    "\u00a0": " ",
}


def _clean_text(value: object, *, max_len: int | None = None, collapse_ws: bool = True) -> str:
    text = "" if value is None else str(value)
    for src, dst in _CHAR_REPLACEMENTS.items():
        text = text.replace(src, dst)
    # Strip markdown heading markers / noisy artifacts in web snippets when collapsing prose
    if collapse_ws:
        text = re.sub(r"[#*_`]+(?=\s|$)|^\s*[#>*\-]+\s*", "", text, flags=re.M)
        text = re.sub(r"\s+", " ", text).strip()
    non_latin = sum(1 for ch in text if ord(ch) > 255 and ch not in "\n\t")
    # Replace characters outside Helvetica WinAnsi/Latin-1 range so ReportLab never emits tofu boxes
    text = "".join(ch if 32 <= ord(ch) <= 255 or ch in "\n\t" else " " for ch in text)
    text = re.sub(r" {2,}", " ", text).strip()
    latin_letters = sum(1 for ch in text if ch.isalpha())
    if non_latin >= 4 and (latin_letters < 8 or non_latin > latin_letters):
        return "[Non-Latin script content - inspect source URL directly]"
    if max_len is not None and len(text) > max_len:
        text = text[: max_len - 3].rstrip() + "..."
    return text


def _p(text: object, style: ParagraphStyle, *, max_len: int | None = None, collapse_ws: bool = True) -> Paragraph:
    cleaned = _clean_text(text, max_len=max_len, collapse_ws=collapse_ws)
    if not cleaned:
        cleaned = "N/A"
    return Paragraph(xml_escape(cleaned), style)


def _pmarkup(markup_text: str, style: ParagraphStyle) -> Paragraph:
    return Paragraph(markup_text, style)


def _severity_color(severity: str | None):
    sev = (severity or "").upper()
    if sev in {"CRITICAL", "HIGH"}:
        return colors.HexColor("#DC2626")
    if sev == "MEDIUM":
        return colors.HexColor("#D97706")
    return colors.HexColor("#059669")


def _draw_page_chrome(canvas_obj, doc) -> None:
    canvas_obj.saveState()
    width, height = A4

    # Top running header
    canvas_obj.setFillColor(colors.HexColor("#0F172A"))
    canvas_obj.rect(40, height - 34, width - 80, 18, fill=1, stroke=0)
    canvas_obj.setFillColor(colors.HexColor("#F8FAFC"))
    canvas_obj.setFont("Helvetica-Bold", 8.5)
    canvas_obj.drawString(48, height - 28, "KALKI LLP  |  CONFIDENTIAL VENDOR COMPLIANCE AUDIT DOSSIER")
    canvas_obj.setFont("Helvetica", 8)
    canvas_obj.drawRightString(width - 48, height - 28, "SIGNED LEGAL EVIDENCE RECORD")

    # Bottom footer
    canvas_obj.setStrokeColor(colors.HexColor("#CBD5E1"))
    canvas_obj.setLineWidth(0.6)
    canvas_obj.line(40, 36, width - 40, 36)
    canvas_obj.setFillColor(colors.HexColor("#64748B"))
    canvas_obj.setFont("Helvetica", 8)
    canvas_obj.drawString(40, 24, "KALKI LLP  •  Cryptographically Verified Dossier (No Automated Self-Approval)")
    canvas_obj.drawRightString(width - 40, 24, f"Page {doc.page}")
    canvas_obj.restoreState()


def _build_structured_story(doc_data: dict) -> list:
    base = getSampleStyleSheet()
    title_style = ParagraphStyle(
        "KalkiTitle", parent=base["Title"], fontName="Helvetica-Bold", fontSize=18,
        leading=22, textColor=colors.HexColor("#0F172A"), alignment=0, spaceAfter=4,
    )
    subtitle_style = ParagraphStyle(
        "KalkiSubtitle", parent=base["Normal"], fontName="Helvetica", fontSize=9.5,
        leading=13, textColor=colors.HexColor("#475569"), spaceAfter=10,
    )
    section_style = ParagraphStyle(
        "KalkiSection", parent=base["Heading2"], fontName="Helvetica-Bold", fontSize=11.5,
        leading=15, textColor=colors.HexColor("#0F172A"), spaceBefore=10, spaceAfter=6,
        keepWithNext=True,
    )
    subhead_style = ParagraphStyle(
        "KalkiSubhead", parent=base["Heading3"], fontName="Helvetica-Bold", fontSize=9.5,
        leading=13, textColor=colors.HexColor("#1E293B"), spaceBefore=4, spaceAfter=3,
        keepWithNext=True,
    )
    body_style = ParagraphStyle(
        "KalkiBody", parent=base["Normal"], fontName="Helvetica", fontSize=9.5,
        leading=13.5, textColor=colors.HexColor("#1E293B"),
    )
    muted_style = ParagraphStyle(
        "KalkiMuted", parent=base["Normal"], fontName="Helvetica", fontSize=8.5,
        leading=12, textColor=colors.HexColor("#475569"),
    )
    label_style = ParagraphStyle(
        "KalkiLabel", parent=base["Normal"], fontName="Helvetica-Bold", fontSize=8.5,
        leading=11.5, textColor=colors.HexColor("#334155"),
    )
    mono_style = ParagraphStyle(
        "KalkiMono", parent=base["Normal"], fontName="Courier", fontSize=8,
        leading=11, textColor=colors.HexColor("#0F172A"), wordWrap="CJK",
    )
    url_style = ParagraphStyle(
        "KalkiUrl", parent=base["Normal"], fontName="Helvetica", fontSize=8.5,
        leading=11.5, textColor=colors.HexColor("#0369A1"), wordWrap="CJK",
    )
    quote_style = ParagraphStyle(
        "KalkiQuote", parent=base["Normal"], fontName="Helvetica-Oblique", fontSize=9,
        leading=13, textColor=colors.HexColor("#0F172A"),
    )

    eng = doc_data["engagement"]
    active_findings = doc_data.get("findings") or []
    reg_intel = doc_data.get("regulatory_intel")
    monitors = doc_data.get("monitors") or []
    gap_items = doc_data.get("gap_items") or []
    adverse_leads = doc_data.get("adverse_leads") or []
    signoff = doc_data.get("signoff") or {}

    story: list = []

    # Executive Title
    vendor = _clean_text(eng.get("vendor_name") or "Unknown Vendor")
    code = _clean_text(eng.get("code") or eng.get("id") or "N/A")
    story.append(_p(f"{vendor} - Compliance Audit Dossier", title_style))
    story.append(
        _p(
            f"Engagement {code}  |  Framework: {eng.get('framework') or 'N/A'}  |  Version v{eng.get('version')}",
            subtitle_style,
        )
    )

    # Metadata Overview Table
    risk_val = eng.get("risk_score")
    risk_label = f"{risk_val} / 100" if risk_val is not None else "N/A"
    meta_rows = [
        [_p("ENGAGEMENT CODE", label_style), _p(code, mono_style), _p("STATUS", label_style), _p(f"{eng.get('status')} / SIGNED", body_style)],
        [_p("VENDOR NAME", label_style), _p(vendor, body_style), _p("FRAMEWORK", label_style), _p(eng.get("framework") or "N/A", body_style)],
        [_p("TARGET URL", label_style), _p(eng.get("target_url") or "N/A", url_style), _p("REVIEWED VERSION", label_style), _p(f"v{eng.get('version')}", body_style)],
        [_p("RISK SCORE", label_style), _p(risk_label, label_style), _p("CREDITS LOGGED", label_style), _p(f"{eng.get('credits_used', 0)} CR", body_style)],
    ]
    meta_table = Table(meta_rows, colWidths=[112, 163, 110, 130], hAlign="LEFT")
    meta_table.setStyle(
        TableStyle([
            ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#F8FAFC")),
            ("BACKGROUND", (0, 0), (0, -1), colors.HexColor("#EFF6FF")),
            ("BACKGROUND", (2, 0), (2, -1), colors.HexColor("#EFF6FF")),
            ("BOX", (0, 0), (-1, -1), 0.75, colors.HexColor("#CBD5E1")),
            ("INNERGRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#E2E8F0")),
            ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
            ("TOPPADDING", (0, 0), (-1, -1), 6),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
            ("LEFTPADDING", (0, 0), (-1, -1), 7),
            ("RIGHTPADDING", (0, 0), (-1, -1), 7),
        ])
    )
    story.append(meta_table)
    story.append(Spacer(1, 5))
    story.append(
        _p(
            "Risk Score Formula: Base weight by highest finding severity (LOW=0, MEDIUM=30, HIGH=65, CRITICAL=90) "
            "+ 5 pts per additional elevated finding (capped at 100); minimum floor 30 if unresolved gaps or leads remain.",
            muted_style,
        )
    )
    story.append(Spacer(1, 6))
    story.append(HRFlowable(width="100%", thickness=0.8, color=colors.HexColor("#CBD5E1")))

    # Section 1: Findings & Verbatim Citations
    story.append(_p("1. Control Cross-Examination & Verbatim Findings", section_style))
    if not active_findings:
        empty_box = Table(
            [[_p("No verified or contradicted findings were accepted for this version. Inspect Section 4 for unresolved claims and gaps.", muted_style)]],
            colWidths=[515],
        )
        empty_box.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#F8FAFC")),
            ("BOX", (0, 0), (-1, -1), 0.6, colors.HexColor("#CBD5E1")),
            ("TOPPADDING", (0, 0), (-1, -1), 8),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 8),
            ("LEFTPADDING", (0, 0), (-1, -1), 10),
            ("RIGHTPADDING", (0, 0), (-1, -1), 10),
        ]))
        story.append(empty_box)
    else:
        for idx, f in enumerate(active_findings, start=1):
            sev = str(f.get("severity") or "MEDIUM").upper()
            stripe = _severity_color(sev)
            header_line = (
                f"<b>[{idx}] {xml_escape(_clean_text(f.get('control_id') or 'CONTROL'))}</b>"
                f"  &bull;  Status: <b>{xml_escape(_clean_text(f.get('status') or 'UNVERIFIED'))}</b>"
                f"  &bull;  Severity: <b>{xml_escape(sev)}</b>"
            )
            card_rows = [
                [_pmarkup(header_line, body_style)],
                [_pmarkup(f"<b>Claim:</b> {xml_escape(_clean_text(f.get('claim_text') or 'N/A'))}", body_style)],
                [_pmarkup(f"<b>Verbatim Excerpt:</b> &ldquo;{xml_escape(_clean_text(f.get('verbatim_quote') or 'N/A'))}&rdquo;", quote_style)],
                [_pmarkup(
                    f"<b>Source:</b> {xml_escape(_clean_text(f.get('source_url') or 'N/A'))}<br/>"
                    f"<b>Jurisdiction:</b> {xml_escape(_clean_text(f.get('jurisdiction') or 'GLOBAL'))}  |  "
                    f"<b>Visual Proof:</b> {'ATTACHED' if f.get('has_screenshot') else 'TEXT-ONLY'}  |  "
                    f"<b>Retrieved:</b> {xml_escape(_clean_text(f.get('retrieved_at') or 'N/A'))}<br/>"
                    f"<b>Content SHA-256:</b> {xml_escape(_clean_text(f.get('content_sha256') or 'N/A'))}",
                    muted_style,
                )],
            ]
            if f.get("redline_proposed"):
                card_rows.append([
                    _pmarkup(
                        f"<b>Proposed Remediation Redline:</b> {xml_escape(_clean_text(f.get('redline_proposed')))}",
                        body_style,
                    )
                ])
            card = Table(card_rows, colWidths=[515], hAlign="LEFT")
            card.setStyle(TableStyle([
                ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#F8FAFC")),
                ("BOX", (0, 0), (-1, -1), 0.6, colors.HexColor("#CBD5E1")),
                ("LINEBEFORE", (0, 0), (0, -1), 3.0, stripe),
                ("INNERGRID", (0, 0), (-1, -1), 0.3, colors.HexColor("#E2E8F0")),
                ("TOPPADDING", (0, 0), (-1, -1), 6),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
                ("LEFTPADDING", (0, 0), (-1, -1), 9),
                ("RIGHTPADDING", (0, 0), (-1, -1), 9),
            ]))
            story.append(KeepTogether([card, Spacer(1, 8)]))

    # Section 2: Structured Regulatory Intelligence
    if isinstance(reg_intel, dict) and reg_intel.get("answer") is not None:
        story.append(_p("2. Regulatory & Enforcement Intelligence (Olostep Answers)", section_style))
        story.append(
            _p(
                f"Provenance: {reg_intel.get('provenance') or 'olostep'}  |  Cache SHA-256: {reg_intel.get('cache_key_sha256') or 'N/A'}",
                mono_style,
            )
        )
        story.append(Spacer(1, 4))
        answer = reg_intel.get("answer")
        if isinstance(answer, dict):
            if answer.get("enforcement_summary"):
                story.append(_p("Enforcement Summary", subhead_style))
                story.append(_p(answer["enforcement_summary"], body_style))
                story.append(Spacer(1, 4))
            for key, heading in (
                ("regulatory_fines", "Regulatory Fines"),
                ("data_breaches", "Reported Cyber / Data Incidents"),
            ):
                if key in answer:
                    story.append(_p(heading, subhead_style))
                    items = answer[key]
                    if isinstance(items, list) and items:
                        for entry in items:
                            cleaned_entry = _clean_text(entry) or "N/A"
                            story.append(_pmarkup(f"&bull;&nbsp;{xml_escape(cleaned_entry)}", body_style))
                    else:
                        story.append(_p("None identified in retrieved public sources.", muted_style))
                    story.append(Spacer(1, 3))
            extra_keys = [k for k in answer.keys() if k not in {"enforcement_summary", "regulatory_fines", "data_breaches"}]
            for key in extra_keys:
                story.append(_p(key.replace("_", " ").title(), subhead_style))
                val = answer[key]
                if isinstance(val, list):
                    for entry in val or ["None"]:
                        cleaned_entry = _clean_text(entry) or "N/A"
                        story.append(_pmarkup(f"&bull;&nbsp;{xml_escape(cleaned_entry)}", body_style))
                else:
                    story.append(_p(val if not isinstance(val, dict) else json.dumps(val, ensure_ascii=True), body_style))
        else:
            story.append(_p(answer, body_style))

        sources = reg_intel.get("sources") or []
        if sources:
            story.append(_p("Cited Reference URLs", subhead_style))
            for idx, src in enumerate(sources, start=1):
                story.append(_p(f"{idx}. {src}", url_style))
        story.append(Spacer(1, 6))

    # Section 3: Drift Sentinel Monitors
    story.append(_p("3. Continuous Drift Sentinel Monitors", section_style))
    if not monitors:
        story.append(_p("No continuous policy monitors attached to this engagement.", muted_style))
    else:
        mon_rows = [[
            _p("TARGET ENDPOINT", label_style),
            _p("JURISDICTION", label_style),
            _p("STATUS", label_style),
            _p("NOTES / PROVIDER ID", label_style),
        ]]
        for mon in monitors:
            note = mon.get("drift_summary") or mon.get("provider_monitor_id") or "local"
            mon_rows.append([
                _p(mon.get("source_url") or "N/A", url_style),
                _p(mon.get("jurisdiction") or "GLOBAL", body_style),
                _p(mon.get("status") or "ACTIVE", label_style),
                _p(note, muted_style, max_len=240),
            ])
        mon_table = Table(mon_rows, colWidths=[195, 70, 85, 165], repeatRows=1, hAlign="LEFT")
        mon_table.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#EFF6FF")),
            ("BOX", (0, 0), (-1, -1), 0.6, colors.HexColor("#CBD5E1")),
            ("INNERGRID", (0, 0), (-1, -1), 0.35, colors.HexColor("#E2E8F0")),
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("TOPPADDING", (0, 0), (-1, -1), 5),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
            ("LEFTPADDING", (0, 0), (-1, -1), 6),
            ("RIGHTPADDING", (0, 0), (-1, -1), 6),
        ]))
        story.append(mon_table)
    story.append(Spacer(1, 6))

    # Section 4: Unresolved Evidence Gaps & Adverse-Media Leads
    story.append(_p("4. Unresolved Evidence Gaps & Adverse-Media Leads", section_style))
    if not gap_items and not adverse_leads:
        story.append(_p("None recorded.", muted_style))
    else:
        if gap_items:
            gap_rows = [[
                _p("ITEM / CONTROL", label_style),
                _p("REGION", label_style),
                _p("STATUS / REASON", label_style),
            ]]
            for gap in gap_items:
                target_label = gap.get("control_id") or gap.get("source_url") or "General"
                region_label = gap.get("jurisdiction") or "-"
                reason_label = gap.get("reason") or "Evidence unavailable"
                gap_rows.append([
                    _p(target_label, url_style if str(target_label).startswith("http") else label_style),
                    _p(region_label, body_style),
                    _p(reason_label, body_style),
                ])
            gap_table = Table(gap_rows, colWidths=[230, 60, 225], repeatRows=1, hAlign="LEFT")
            gap_table.setStyle(TableStyle([
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#FEF3C7")),
                ("BOX", (0, 0), (-1, -1), 0.6, colors.HexColor("#CBD5E1")),
                ("INNERGRID", (0, 0), (-1, -1), 0.35, colors.HexColor("#E2E8F0")),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("TOPPADDING", (0, 0), (-1, -1), 5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
                ("LEFTPADDING", (0, 0), (-1, -1), 6),
                ("RIGHTPADDING", (0, 0), (-1, -1), 6),
            ]))
            story.append(gap_table)
            story.append(Spacer(1, 8))

        if adverse_leads:
            story.append(_p("Adverse-Media Search Leads (Requires Human Corroboration)", subhead_style))
            for idx, lead in enumerate(adverse_leads, start=1):
                title = _clean_text(lead.get("title") or lead.get("url") or f"Lead #{idx}", max_len=160)
                lead_url = _clean_text(lead.get("url") or "N/A")
                snippet = _clean_text(lead.get("description") or "No summary snippet returned.", max_len=340)
                lead_card = Table(
                    [
                        [_pmarkup(f"<b>Lead {idx}: {xml_escape(title)}</b>", body_style)],
                        [_p(lead_url, url_style)],
                        [_p(snippet, muted_style)],
                    ],
                    colWidths=[515],
                    hAlign="LEFT",
                )
                lead_card.setStyle(TableStyle([
                    ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#F8FAFC")),
                    ("BOX", (0, 0), (-1, -1), 0.5, colors.HexColor("#CBD5E1")),
                    ("LINEBEFORE", (0, 0), (0, -1), 2.5, colors.HexColor("#0284C7")),
                    ("TOPPADDING", (0, 0), (-1, -1), 4),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                    ("LEFTPADDING", (0, 0), (-1, -1), 8),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 8),
                ]))
                story.append(KeepTogether([lead_card, Spacer(1, 5)]))

    # Section 5: Cryptographic Managing Partner Sign-Off
    story.append(Spacer(1, 4))
    sign_rows = [
        [_p("MANAGING PARTNER", label_style), _p(signoff.get("partner") or "N/A", body_style)],
        [_p("DECIDED AT", label_style), _p(signoff.get("decided_at") or "N/A", mono_style)],
        [_p("DECISION RATIONALE", label_style), _p(signoff.get("rationale") or "N/A", body_style)],
        [_p("REVIEWED VERSION", label_style), _p(f"v{signoff.get('reviewed_version')}", body_style)],
        [_p("EVIDENCE SHA-256", label_style), _p(signoff.get("evidence_version") or "N/A", mono_style)],
        [_p("AUDIT HEAD SHA-256", label_style), _p(signoff.get("audit_head") or "N/A", mono_style)],
        [_p("SIGNATURE SHA-256", label_style), _p(signoff.get("signature_sha256") or "N/A", mono_style)],
    ]
    sign_table = Table(sign_rows, colWidths=[125, 390], hAlign="LEFT")
    sign_table.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#ECFDF5")),
        ("BACKGROUND", (0, 0), (0, -1), colors.HexColor("#D1FAE5")),
        ("BOX", (0, 0), (-1, -1), 0.85, colors.HexColor("#059669")),
        ("INNERGRID", (0, 0), (-1, -1), 0.35, colors.HexColor("#A7F3D0")),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("TOPPADDING", (0, 0), (-1, -1), 5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
        ("LEFTPADDING", (0, 0), (-1, -1), 7),
        ("RIGHTPADDING", (0, 0), (-1, -1), 7),
    ]))
    story.append(
        KeepTogether([
            HRFlowable(width="100%", thickness=0.8, color=colors.HexColor("#0F172A")),
            _p("5. Cryptographic Managing Partner Sign-Off", section_style),
            sign_table,
        ])
    )
    return story


def pdf_response(content, filename: str = "kalki-dossier.pdf"):
    """Render an approved audit dossier (or plain fallback lines) into a formatted PDF."""
    buffer = BytesIO()
    document = SimpleDocTemplate(
        buffer,
        pagesize=A4,
        leftMargin=40,
        rightMargin=40,
        topMargin=54,
        bottomMargin=48,
        title="Kalki LLP - Confidential Audit Dossier",
        author="Kalki LLP",
        pageCompression=0,
    )

    if isinstance(content, dict):
        story = _build_structured_story(content)
    else:
        base = getSampleStyleSheet()
        plain_style = ParagraphStyle(
            "KalkiPlain", parent=base["Normal"], fontName="Helvetica", fontSize=10,
            leading=14, textColor=colors.HexColor("#0F172A"), spaceAfter=4,
        )
        story = [_p(line, plain_style) for line in content] or [_p("Empty dossier.", plain_style)]

    document.build(story, onFirstPage=_draw_page_chrome, onLaterPages=_draw_page_chrome)
    buffer.seek(0)

    def chunks():
        try:
            while chunk := buffer.read(65536):
                yield chunk
        finally:
            buffer.close()
    return StreamingResponse(chunks(), media_type="application/pdf", headers={
        "Content-Disposition": f'attachment; filename="{filename}"',
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
    })
