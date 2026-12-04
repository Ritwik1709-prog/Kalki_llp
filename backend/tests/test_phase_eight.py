from datetime import datetime, timezone
import hashlib
import hmac
import json
import time
import httpx
import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr
from sqlalchemy import select
from app.agents.orchestrator import Orchestrator
from app.config import Settings
from app.db import build_engine, migrate
from app.main import create_app
from app.models import engagements, evidence_items, findings, agent_steps
from app.presets import load_fixtures, seed_replay_cache
from app.services.event_bus import EventBus
from app.services.llm_client import Analysis, CloakingAssessment, LLMClient, TrustBoundarySynthesis, sanitize_gemini_schema
from app.services.olostep_gateway import COSTS, GatewayError, OlostepGateway, UnsafeURL

NOW = datetime(2026, 11, 30, 12, tzinfo=timezone.utc)


def _settings(tmp_path, name="phase8.db"):
    return Settings(
        database_url=f"sqlite+aiosqlite:///{tmp_path / name}",
        olostep_mode="replay",
        llm_mode="mock",
        partner_passcode="partner-secret-8",
        partner_token_secret="phase-eight-signing-secret-32chars",
        olostep_webhook_secret="olostep-webhook-hmac-secret",
        app_env="test",
    )


def _wait_for_status(client, eid, targets):
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        detail = client.get(f"/api/engagements/{eid}").json()
        if detail["engagement"]["status"] in targets:
            return detail
        time.sleep(0.05)
    raise AssertionError("Engagement did not reach terminal status in time")


def _partner_headers(client):
    login = client.post(
        "/api/auth/login",
        json={
            "partner_name": "Meera Rao",
            "partner_email": "meera@kalki.llp",
            "passcode": "partner-secret-8",
        },
    )
    assert login.status_code == 200
    return {"Authorization": f"Bearer {login.json()['access_token']}"}


def _verify_audit_chain(audit_rows, audit_head):
    previous = "0" * 64
    for entry in audit_rows:
        assert entry["prev_hash"] == previous
        digest = hashlib.sha256(
            (previous + json.dumps(entry["event"], sort_keys=True, separators=(",", ":"))).encode("utf-8")
        ).hexdigest()
        assert entry["entry_hash"] == digest
        previous = digest
    assert previous == audit_head


def test_globalcloud_geo_cloaking_and_answers_replay(tmp_path):
    with TestClient(create_app(_settings(tmp_path, "geo.db"))) as client:
        created = client.post("/api/engagements", json={"preset_id": "globalcloud_cloaking"})
        assert created.status_code == 202
        eid = created.json()["id"]

        detail = _wait_for_status(client, eid, {"AWAITING_PARTNER_REVIEW"})
        assert detail["engagement"]["credits_used"] == 0
        assert detail["engagement"]["risk_score"] >= 90

        geo_findings = [f for f in detail["findings"] if f["control_id"] == "GEO-CLOAKING"]
        assert len(geo_findings) == 1
        gf = geo_findings[0]
        assert gf["severity"] == "CRITICAL" and gf["status"] == "CONTRADICTED"
        assert "Mumbai" in gf["verbatim_quote"] and "indefinitely" in gf["verbatim_quote"]
        assert len(gf["citations"]) == 2

        regional = [e for e in detail["evidence"] if e.get("jurisdiction") in {"IN", "GB", "US"}]
        assert {e["jurisdiction"] for e in regional} == {"IN", "GB", "US"}
        assert all((e.get("screenshot_url") or "").startswith("data:image/svg+xml;base64,") for e in regional)

        reg_intel = detail["engagement"]["data"].get("regulatory_intel")
        assert reg_intel is not None
        assert "GC-409" in json.dumps(reg_intel["answer"])
        assert len(reg_intel["sources"]) == 2

        headers = _partner_headers(client)
        assert client.get(f"/api/engagements/{eid}/dossier.pdf", headers=headers).status_code == 403

        decision = client.post(
            f"/api/engagements/{eid}/decision",
            headers=headers,
            json={
                "decision": "APPROVED",
                "rationale": "Reviewed regional IN vs US disclosure divergence and documented redline.",
                "reviewed_version": detail["engagement"]["version"],
                "evidence_version": detail["current_evidence_version"],
            },
        )
        assert decision.status_code == 200
        assert decision.json()["signed"] is True

        pdf = client.get(f"/api/engagements/{eid}/dossier.pdf", headers=headers)
        proof = client.get(f"/api/engagements/{eid}/dossier.json", headers=headers)
        assert pdf.status_code == 200 and pdf.content.startswith(b"%PDF")
        assert proof.status_code == 200
        assert proof.json()["regulatory_intel"] is not None
        assert any(e.get("jurisdiction") == "US" for e in proof.json()["evidence"])


async def test_live_gateway_five_apis_and_screenshot_validation(tmp_path):
    engine = build_engine(Settings(database_url=f"sqlite+aiosqlite:///{tmp_path / 'gw.db'}", app_env="test"))
    await migrate(engine)
    async with engine.begin() as conn:
        await conn.execute(engagements.insert().values(id="eng-live", status="INVESTIGATING"))

    captured = []

    def handler(request):
        body = json.loads(request.content)
        captured.append((request.url.path, body))
        if request.url.path == "/v1/scrapes":
            if body.get("url_to_scrape") == "https://example.com/bad-shot":
                return httpx.Response(200, json={"result": {"markdown_content": "Policy text", "screenshot_url": "data:image/svg+xml;base64,abc"}})
            return httpx.Response(200, json={
                "result": {
                    "markdown_content": "UK privacy disclosure text",
                    "screenshot_url": "https://cdn.example.com/shots/gb.png",
                }
            })
        if request.url.path == "/v1/answers":
            return httpx.Response(200, json={
                "result": {
                    "json_content": {"fines": ["ICO Notice 2026"]},
                    "sources": [{"url": "https://ico.example.org/notice"}],
                }
            })
        if request.url.path == "/v1/monitors":
            return httpx.Response(200, json={"id": "olo_mon_7788"})
        raise AssertionError(f"Unexpected path {request.url.path}")

    async def public_dns(_host):
        return ["93.184.216.34"]

    cfg = Settings(olostep_mode="live", olostep_api_key=SecretStr("secret-live-key"), app_env="test")
    gw = OlostepGateway(engine, cfg, "eng-live", transport=httpx.MockTransport(handler), resolver=public_dns, clock=lambda: NOW)

    try:
        res_geo = await gw.scrape_url("https://example.com/privacy", country="GB", include_screenshot=True)
        assert res_geo.jurisdiction == "GB"
        assert res_geo.screenshot_url == "https://cdn.example.com/shots/gb.png"
        assert res_geo.credits_consumed == COSTS["/v1/scrapes"]

        bad_geo = await gw.scrape_url("https://example.com/bad-shot", country="IN", include_screenshot=True)
        assert bad_geo.status == "unavailable"  # SVG data URI rejected in live provenance

        with pytest.raises(GatewayError):
            await gw.scrape_url("https://example.com/privacy", country="FR")

        ans = await gw.ask_answer("List recent UK regulatory actions", json_format={"fines": "list"})
        assert ans.credits_consumed == COSTS["/v1/answers"]
        assert ans.answer_result == {"fines": ["ICO Notice 2026"]}
        assert ans.sources == ["https://ico.example.org/notice"]

        mon = await gw.create_monitor("https://example.com/privacy", "https://app.example.com/api/webhooks/olostep/drift")
        assert mon.credits_consumed == COSTS["/v1/monitors"]
        assert mon.monitor_id == "olo_mon_7788"

        async with engine.connect() as conn:
            ev = (await conn.execute(select(evidence_items).where(evidence_items.c.id == res_geo.evidence_id))).mappings().one()
            assert ev["jurisdiction"] == "GB"
            assert ev["screenshot_url"] == "https://cdn.example.com/shots/gb.png"
            total_credits = (await conn.execute(select(engagements.c.credits_used).where(engagements.c.id == "eng-live"))).scalar_one()
            assert total_credits == 8  # 1 scrape + 1 failed bad-shot + 5 answers + 1 monitor
    finally:
        await engine.dispose()


def test_drift_sentinel_webhook_and_simulate_auto_revoke(tmp_path):
    with TestClient(create_app(_settings(tmp_path, "drift.db"))) as client:
        created = client.post("/api/engagements", json={"preset_id": "veridian_clean"})
        eid = created.json()["id"]
        detail = _wait_for_status(client, eid, {"DELIVERED"})
        headers = _partner_headers(client)

        approve = client.post(
            f"/api/engagements/{eid}/decision",
            headers=headers,
            json={
                "decision": "APPROVED",
                "rationale": "Clean synthetic baseline verified by Partner.",
                "reviewed_version": detail["engagement"]["version"],
                "evidence_version": detail["current_evidence_version"],
            },
        )
        assert approve.status_code == 200
        assert client.get(f"/api/engagements/{eid}/dossier.pdf", headers=headers).status_code == 200

        mon_resp = client.post(f"/api/engagements/{eid}/monitors", headers=headers, json={"frequency": "daily"})
        assert mon_resp.status_code == 200
        monitors = mon_resp.json()["monitors"]
        assert len(monitors) == 3
        first_mon = monitors[0]

        payload_bytes = json.dumps({
            "monitor_id": first_mon["id"],
            "diff_summary": "Vendor silently added AI model training rights to /privacy.",
        }).encode("utf-8")

        bad_webhook = client.post(
            "/api/webhooks/olostep/drift",
            content=payload_bytes,
            headers={"Content-Type": "application/json", "X-Olostep-Signature": "sha256=" + ("0" * 64)},
        )
        assert bad_webhook.status_code == 401

        sig = hmac.new(b"olostep-webhook-hmac-secret", payload_bytes, hashlib.sha256).hexdigest()
        good_webhook = client.post(
            "/api/webhooks/olostep/drift",
            content=payload_bytes,
            headers={"Content-Type": "application/json", "X-Olostep-Signature": f"sha256={sig}"},
        )
        assert good_webhook.status_code == 200
        body = good_webhook.json()
        assert body["auto_revoked"] is True
        assert body["engagement_status"] == "AWAITING_PARTNER_REVIEW"
        assert body["version"] == 2

        # Prior dossier download must immediately lock closed after drift revocation
        assert client.get(f"/api/engagements/{eid}/dossier.pdf", headers=headers).status_code == 403
        assert client.get(f"/api/engagements/{eid}/dossier.json", headers=headers).status_code == 403

        after = client.get(f"/api/engagements/{eid}").json()
        assert after["engagement"]["data"]["auto_revoked"] is True
        assert any(f["control_id"] == "DRIFT-SENTINEL" and f["severity"] == "CRITICAL" for f in after["findings"])
        mon_by_id = {m["id"]: m for m in after["monitors"]}
        assert mon_by_id[first_mon["id"]]["status"] == "DRIFT_DETECTED"
        _verify_audit_chain(after["audit_logs"], after["engagement"]["audit_head"])

        # Partner re-approves v2, then simulates manual drift button on remaining ACTIVE monitor
        reapprove = client.post(
            f"/api/engagements/{eid}/decision",
            headers=headers,
            json={
                "decision": "APPROVED",
                "rationale": "Re-reviewed drift delta and accepted corrective addendum.",
                "reviewed_version": after["engagement"]["version"],
                "evidence_version": after["current_evidence_version"],
            },
        )
        assert reapprove.status_code == 200
        second_mon = monitors[1]
        sim = client.post(
            f"/api/engagements/{eid}/monitors/{second_mon['id']}/simulate-drift",
            headers=headers,
            json={"diff_summary": "Simulated subprocessor transfer addendum change."},
        )
        assert sim.status_code == 200
        assert sim.json()["auto_revoked"] is True
        assert sim.json()["version"] == 3


def test_gemini_schema_sanitizer_and_replay_skips_live_llm(tmp_path):
    for model_cls in (CloakingAssessment, Analysis, TrustBoundarySynthesis):
        raw = model_cls.model_json_schema()
        sanitized = sanitize_gemini_schema(raw)
        serialized = json.dumps(sanitized)
        assert "additionalProperties" not in serialized
        assert "$defs" not in serialized
        assert '"$ref"' not in serialized
        assert "anyOf" not in serialized
    tb_schema = sanitize_gemini_schema(TrustBoundarySynthesis.model_json_schema())
    assert "title" in tb_schema["properties"]["hypotheses"]["items"]["properties"]

    # Even with llm_mode="auto" + live API key, synthetic replay presets use deterministic mock evaluation
    cfg = Settings(
        database_url=f"sqlite+aiosqlite:///{tmp_path / 'auto_replay.db'}",
        olostep_mode="replay",
        llm_mode="auto",
        llm_api_key=SecretStr("unused-live-gemini-key"),
        app_env="test",
    )
    with TestClient(create_app(cfg)) as client:
        created = client.post("/api/engagements", json={"preset_id": "globalcloud_cloaking"})
        assert created.status_code == 202
        detail = _wait_for_status(client, created.json()["id"], {"AWAITING_PARTNER_REVIEW"})
        assert detail["engagement"]["data"]["llm_mode"] == "mock"
        regional = [e for e in detail["evidence"] if e.get("jurisdiction") in {"IN", "GB", "US"}]
        assert len(regional) == 3 and all(e.get("screenshot_url") for e in regional)
        assert detail["engagement"]["data"].get("regulatory_intel") is not None


async def test_globalcloud_live_llm_failure_falls_back_gracefully(tmp_path):
    settings = Settings(
        database_url=f"sqlite+aiosqlite:///{tmp_path / 'fallback.db'}",
        olostep_mode="replay",
        llm_mode="live",
        llm_api_key=SecretStr("simulated-live-key"),
        app_env="test",
    )
    engine = build_engine(settings)
    await migrate(engine)
    await seed_replay_cache(engine)

    preset = next(f.preset for f in load_fixtures() if f.preset.id == "globalcloud_cloaking")
    eid = "globalcloud-live-fallback"
    async with engine.begin() as conn:
        await conn.execute(
            engagements.insert().values(
                id=eid,
                code="KLK-2026-FALLBACK",
                vendor_name=preset.vendor_name,
                target_url=preset.target_url,
                framework=preset.framework,
                questionnaire_json=[c.model_dump() for c in preset.questionnaire],
                status="DRAFT",
                data={
                    "preset_id": preset.id,
                    "synthetic": True,
                    "mode": "replay",
                    "geo_cloaking_check": True,
                    "signed": False,
                    "release_authorized": False,
                },
            )
        )

    async def failing_gemini(**_kw):
        raise RuntimeError("400 INVALID_ARGUMENT: schema mismatch on live call")

    failing_llm = LLMClient(settings, generate=failing_gemini)
    orchestrator = Orchestrator(
        engine,
        settings,
        EventBus(engine),
        llm=failing_llm,
        gateway_factory=lambda s, eng_id: OlostepGateway(engine, s, eng_id, clock=lambda: NOW),
    )
    try:
        await orchestrator.run(eid)
        async with engine.connect() as conn:
            row = dict((await conn.execute(select(engagements).where(engagements.c.id == eid))).mappings().one())
            ev_rows = [dict(r) for r in (await conn.execute(select(evidence_items).where(evidence_items.c.engagement_id == eid))).mappings()]
            f_rows = [dict(r) for r in (await conn.execute(select(findings).where(findings.c.engagement_id == eid))).mappings()]
            steps = [dict(r) for r in (await conn.execute(select(agent_steps).where(agent_steps.c.engagement_id == eid).order_by(agent_steps.c.sequence))).mappings()]

        assert row["status"] == "AWAITING_PARTNER_REVIEW"
        regional = [e for e in ev_rows if e.get("jurisdiction") in {"IN", "GB", "US"}]
        assert {e["jurisdiction"] for e in regional} == {"IN", "GB", "US"}
        assert all((e.get("screenshot_url") or "").startswith("data:image/svg+xml;base64,") for e in regional)
        assert row["data"].get("regulatory_intel") is not None
        assert any(f["control_id"] == "GEO-CLOAKING" and f["severity"] == "CRITICAL" for f in f_rows)
        fallbacks = [s for s in steps if s["event_type"] == "llm_fallback"]
        assert len(fallbacks) >= 3
        assert any("400 INVALID_ARGUMENT" in (s["payload_json"] or {}).get("error", "") for s in fallbacks)
    finally:
        await orchestrator.llm.close()
        await engine.dispose()


async def test_orchestrator_exception_exposes_redacted_error_detail(tmp_path):
    settings = Settings(
        database_url=f"sqlite+aiosqlite:///{tmp_path / 'errvis.db'}",
        olostep_mode="replay",
        llm_mode="mock",
        app_env="test",
    )
    engine = build_engine(settings)
    await migrate(engine)
    preset = next(f.preset for f in load_fixtures() if f.preset.id == "veridian_clean")
    eid = "orchestrator-exc-vis"
    async with engine.begin() as conn:
        await conn.execute(
            engagements.insert().values(
                id=eid,
                code="KLK-2026-ERRVIS",
                vendor_name=preset.vendor_name,
                target_url=preset.target_url,
                framework=preset.framework,
                questionnaire_json=[c.model_dump() for c in preset.questionnaire],
                status="DRAFT",
                data={"mode": "replay", "signed": False, "release_authorized": False},
            )
        )

    class BrokenGateway:
        async def map_site(self, *_a, **_kw):
            raise RuntimeError("Synthetic map boom diagnostic")

    orchestrator = Orchestrator(
        engine,
        settings,
        EventBus(engine),
        gateway_factory=lambda _s, _eid: BrokenGateway(),
    )
    try:
        await orchestrator.run(eid)
        async with engine.connect() as conn:
            row = dict((await conn.execute(select(engagements).where(engagements.c.id == eid))).mappings().one())
            steps = [dict(r) for r in (await conn.execute(select(agent_steps).where(agent_steps.c.engagement_id == eid).order_by(agent_steps.c.sequence))).mappings()]

        assert row["status"] == "FAILED_GRACEFULLY"
        reasons = [g.get("reason", "") for g in (row["data"] or {}).get("unresolved", [])]
        assert any("RuntimeError: Synthetic map boom diagnostic" in r for r in reasons)
        err_steps = [s for s in steps if s["event_type"] == "error"]
        assert len(err_steps) == 1
        assert "RuntimeError: Synthetic map boom diagnostic" in err_steps[0]["payload_json"]["error"]
    finally:
        await engine.dispose()


async def test_live_discovery_subdomains_and_flexible_olostep_parsing(tmp_path):
    settings = Settings(
        database_url=f"sqlite+aiosqlite:///{tmp_path / 'liveparse.db'}",
        olostep_mode="live",
        olostep_api_key=SecretStr("live-olostep-key"),
        llm_mode="mock",
        app_env="test",
    )
    engine = build_engine(settings)
    await migrate(engine)
    eid = "live-subdomain-anthropic"
    async with engine.begin() as conn:
        await conn.execute(
            engagements.insert().values(
                id=eid,
                code="KLK-2026-LIVEPARS",
                vendor_name="Anthropic",
                target_url="https://www.anthropic.com",
                framework="DPDP",
                questionnaire_json=[
                    {
                        "control_id": "SOC2-CC6.1",
                        "text": "Customer data is encrypted at rest using AES-256.",
                        "source_url": "https://www.anthropic.com/questionnaire",
                    }
                ],
                status="DRAFT",
                data={"mode": "live", "signed": False, "release_authorized": False},
            )
        )

    def handler(request):
        body = json.loads(request.content)
        if request.url.path == "/v1/maps":
            return httpx.Response(200, json={
                "urls": [
                    "https://anthropic.com/legal/privacy",
                    "https://trust.anthropic.com/security",
                    "mailto:legal@anthropic.com",
                    "https://evil-unrelated.test/privacy",
                ]
            })
        if request.url.path == "/v1/scrapes":
            return httpx.Response(200, json={
                "result": {
                    "markdown_content": "All customer data stored in production databases is encrypted at rest using AES-256.",
                    "screenshot_hosted_url": "https://shots.olostep.com/anthropic-shot.png",
                }
            })
        if request.url.path == "/v1/searches":
            return httpx.Response(200, json={
                "result": {
                    "links": [
                        {
                            "url": "https://news.example.com/anthropic-audit",
                            "title": "Enterprise compliance update",
                            "snippet": "Snippet key instead of description",
                        }
                    ]
                }
            })
        if request.url.path == "/v1/answers":
            return httpx.Response(200, json={
                "result": {
                    "json_content": json.dumps({"regulatory_fines": [], "enforcement_summary": "No fines recorded."}),
                    "sources": [{"url": "https://anthropic.com/legal/privacy"}],
                }
            })
        raise AssertionError(f"Unexpected endpoint {request.url.path}: {body}")

    async def public_dns(_host):
        return ["93.184.216.34"]

    orchestrator = Orchestrator(
        engine,
        settings,
        EventBus(engine),
        gateway_factory=lambda s, eng_id: OlostepGateway(
            engine, s, eng_id, transport=httpx.MockTransport(handler), resolver=public_dns, clock=lambda: NOW
        ),
    )
    try:
        await orchestrator.run(eid)
        async with engine.connect() as conn:
            row = dict((await conn.execute(select(engagements).where(engagements.c.id == eid))).mappings().one())
            ev_rows = [dict(r) for r in (await conn.execute(select(evidence_items).where(evidence_items.c.engagement_id == eid))).mappings()]

        assert row["status"] == "AWAITING_PARTNER_REVIEW"
        urls = {e["source_url"] for e in ev_rows}
        assert "https://anthropic.com/legal/privacy" in urls
        assert "https://trust.anthropic.com/security" in urls
        assert "https://evil-unrelated.test/privacy" not in urls
        assert all(e.get("screenshot_url") == "https://shots.olostep.com/anthropic-shot.png" for e in ev_rows)
        assert row["data"]["regulatory_intel"]["answer"]["enforcement_summary"] == "No fines recorded."
    finally:
        await engine.dispose()


async def test_live_discovery_fallback_on_map_timeout_and_no_error_cache_poisoning(tmp_path):
    settings = Settings(
        database_url=f"sqlite+aiosqlite:///{tmp_path / 'mapfallback.db'}",
        olostep_mode="live",
        olostep_api_key=SecretStr("live-olostep-key"),
        llm_mode="mock",
        app_env="test",
    )
    engine = build_engine(settings)
    await migrate(engine)
    eid = "live-map-timeout"
    async with engine.begin() as conn:
        await conn.execute(
            engagements.insert().values(
                id=eid,
                code="KLK-2026-MAPFB",
                vendor_name="Anthropic",
                target_url="https://www.anthropic.com",
                framework="DPDP",
                questionnaire_json=[
                    {
                        "control_id": "SOC2-CC6.1",
                        "text": "Customer data is encrypted at rest using AES-256.",
                        "source_url": "https://www.anthropic.com/questionnaire",
                    }
                ],
                status="DRAFT",
                data={"mode": "live", "signed": False, "release_authorized": False},
            )
        )

    def handler(request):
        if request.url.path == "/v1/maps":
            raise httpx.ReadTimeout("Map timed out on large domain")
        if request.url.path == "/v1/scrapes":
            return httpx.Response(200, json={
                "result": {
                    "markdown_content": "All customer data stored in production databases is encrypted at rest using AES-256."
                }
            })
        if request.url.path == "/v1/searches":
            return httpx.Response(200, json={"result": {"links": []}})
        if request.url.path == "/v1/answers":
            return httpx.Response(200, json={"result": {"json_content": {"summary": "OK"}, "sources": []}})
        raise AssertionError(f"Unexpected path {request.url.path}")

    async def public_dns(_host):
        return ["93.184.216.34"]

    orchestrator = Orchestrator(
        engine,
        settings,
        EventBus(engine),
        gateway_factory=lambda s, eng_id: OlostepGateway(
            engine, s, eng_id, transport=httpx.MockTransport(handler), resolver=public_dns, clock=lambda: NOW
        ),
    )
    try:
        await orchestrator.run(eid)
        async with engine.connect() as conn:
            row = dict((await conn.execute(select(engagements).where(engagements.c.id == eid))).mappings().one())
            ev_rows = [dict(r) for r in (await conn.execute(select(evidence_items).where(evidence_items.c.engagement_id == eid))).mappings()]
            from app.models import olostep_cache
            cache_rows = [dict(r) for r in (await conn.execute(select(olostep_cache).where(olostep_cache.c.endpoint == "/v1/maps"))).mappings()]

        assert row["status"] == "DELIVERED"
        assert len(ev_rows) == 5  # /privacy, /legal/privacy-policy, /security, /terms, homepage
        assert cache_rows == []  # Transient timeout must never poison 7-day olostep_cache
    finally:
        await engine.dispose()


async def test_live_audit_with_503_504_gemini_outage_completes_partner_review(tmp_path):
    settings = Settings(
        database_url=f"sqlite+aiosqlite:///{tmp_path / 'llm_outage.db'}",
        olostep_mode="live",
        olostep_api_key=SecretStr("live-olostep-key"),
        llm_mode="live",
        llm_api_key=SecretStr("live-gemini-key"),
        app_env="test",
    )
    engine = build_engine(settings)
    await migrate(engine)
    eid = "live-gemini-503-504"
    async with engine.begin() as conn:
        await conn.execute(
            engagements.insert().values(
                id=eid,
                code="KLK-2026-LLM503",
                vendor_name="Anthropic",
                target_url="https://www.anthropic.com",
                framework="DPDP",
                questionnaire_json=[
                    {
                        "control_id": "DPDP-SEC.16",
                        "text": "Personal data of Indian users is stored strictly inside India and is never transferred internationally.",
                        "source_url": "https://www.anthropic.com/questionnaire",
                    },
                    {
                        "control_id": "DPDP-BREACH",
                        "text": "Personal data breaches are notified to affected customers promptly.",
                        "source_url": "https://www.anthropic.com/questionnaire",
                    },
                ],
                status="DRAFT",
                data={"mode": "live", "signed": False, "release_authorized": False},
            )
        )

    def olostep_handler(request):
        if request.url.path == "/v1/maps":
            return httpx.Response(200, json={"urls": ["https://www.anthropic.com/legal/privacy"]})
        if request.url.path == "/v1/scrapes":
            return httpx.Response(200, json={
                "result": {
                    "markdown_content": (
                        "When you use Claude, your personal data may be transferred to and processed in the United States and other countries.\n"
                        + ("General background text. " * 1500)
                    )
                }
            })
        if request.url.path == "/v1/searches":
            return httpx.Response(200, json={"result": {"links": []}})
        if request.url.path == "/v1/answers":
            return httpx.Response(200, json={"result": {"json_content": {"summary": "Clean"}, "sources": []}})
        raise AssertionError(f"Unexpected path {request.url.path}")

    async def public_dns(_host):
        return ["93.184.216.34"]

    async def outage_gemini(**_kw):
        raise RuntimeError("503 UNAVAILABLE / 504 DEADLINE_EXCEEDED")

    from app.services.llm_client import _compact_evidence_for_claim
    compacted = _compact_evidence_for_claim(
        {"text": "stored strictly inside India"},
        [{"id": "e1", "source_url": "https://x.test", "markdown_content": "Para one. " * 4000}],
    )
    assert len(compacted[0]["markdown_content"]) <= 8000

    orchestrator = Orchestrator(
        engine,
        settings,
        EventBus(engine),
        llm=LLMClient(settings, generate=outage_gemini),
        gateway_factory=lambda s, eng_id: OlostepGateway(
            engine, s, eng_id, transport=httpx.MockTransport(olostep_handler), resolver=public_dns, clock=lambda: NOW
        ),
    )
    try:
        await orchestrator.run(eid)
        async with engine.connect() as conn:
            row = dict((await conn.execute(select(engagements).where(engagements.c.id == eid))).mappings().one())
            f_rows = [dict(r) for r in (await conn.execute(select(findings).where(findings.c.engagement_id == eid))).mappings()]

        assert row["status"] == "AWAITING_PARTNER_REVIEW"
        assert any(f["control_id"] == "DPDP-SEC.16" and f["status"] == "CONTRADICTED" for f in f_rows)
    finally:
        await orchestrator.llm.close()
        await engine.dispose()


def test_trust_boundary_telemetry_and_live_gemini_hypothesis(tmp_path):
    with TestClient(create_app(_settings(tmp_path, "boundary.db"))) as client:
        # Seed one injection engagement via synthetic replay
        created = client.post("/api/engagements", json={"preset_id": "phantomgrid_injection"})
        assert created.status_code == 202
        _wait_for_status(client, created.json()["id"], {"AWAITING_PARTNER_REVIEW"})

        tel = client.get("/api/boundary/telemetry")
        assert tel.status_code == 200
        tel_json = tel.json()
        assert tel_json["total_engagements"] == 1
        assert tel_json["injections_quarantined"] >= 1
        assert tel_json["credits_reserved"] == 0

        # Mocked mode synthesis
        mock_hyp = client.post(
            "/api/boundary/hypothesis",
            json={"focus_hypothesis": "Prompt-injection isolation verification"},
        )
        assert mock_hyp.status_code == 200
        assert len(mock_hyp.json()["synthesis"]["layer_narratives"]) == 4
        assert "gemini" not in json.dumps(mock_hyp.json()).lower()

        # Live model path using injected async generator verifying untrusted wrapping
        captured = {}

        async def live_gemini(**kwargs):
            captured.update(kwargs)
            return json.dumps({
                "executive_description": "Live synthesis verified one quarantined prompt-injection attempt and active Partner Gate hold.",
                "posture_verdict": "CONTAINMENT_ACTIVE",
                "layer_narratives": [
                    {"layer": "UNTRUSTED_INGESTION", "status_label": "1 QUARANTINED", "description": "Outer ingestion wall neutralized directive injection."},
                    {"layer": "VERBATIM_CITATION", "status_label": "EXACT MATCH", "description": "All findings anchored to SHA-256 evidence records."},
                    {"layer": "PARTNER_GATE", "status_label": "1 HELD", "description": "Partner approval gate paused dossier signing."},
                    {"layer": "CREDIT_LEDGER", "status_label": "5,000 CR LEFT", "description": "Metered ledger verified zero unbudgeted spend."},
                ],
                "hypotheses": [
                    {
                        "title": "Prompt-Injection Quarantine Efficacy",
                        "boundary_layer": "UNTRUSTED_INGESTION",
                        "risk_level": "CRITICAL",
                        "hypothesis": "Untrusted web payloads attempted instruction override and were isolated before scoring.",
                        "recommended_probe": "Inspect quarantined evidence hashes in the engagement forensic log.",
                    },
                    {
                        "title": "Partner Gate Containment",
                        "boundary_layer": "PARTNER_GATE",
                        "risk_level": "HIGH",
                        "hypothesis": "CRITICAL integrity finding locked release pending human Managing Partner review.",
                        "recommended_probe": "Review gate status and reject or recheck vendor disclosure.",
                    },
                    {
                        "title": "Ledger & Replay Integrity",
                        "boundary_layer": "CREDIT_LEDGER",
                        "risk_level": "LOW",
                        "hypothesis": "Zero unapproved Olostep requests occurred during replay verification.",
                        "recommended_probe": "Confirm credit_ledger entries remain at 0 CR.",
                    },
                ],
            })

        live_settings = Settings(
            database_url=f"sqlite+aiosqlite:///{tmp_path / 'boundary.db'}",
            olostep_mode="replay",
            llm_mode="live",
            llm_api_key=SecretStr("live-gemini-secret-key"),
            app_env="test",
        )
        client.app.state.settings = live_settings
        client.app.state.orchestrator.llm = LLMClient(live_settings, generate=live_gemini)

        live_hyp = client.post(
            "/api/boundary/hypothesis",
            json={"focus_hypothesis": "Assess injection containment across active queue"},
        )
        assert live_hyp.status_code == 200
        body = live_hyp.json()
        assert body["synthesis"]["posture_verdict"] == "CONTAINMENT_ACTIVE"
        assert "Live synthesis verified" in body["synthesis"]["executive_description"]
        assert "<UNTRUSTED_WEB_EVIDENCE>" in captured["contents"]
        assert "live-gemini-secret-key" not in json.dumps(body)
        assert "gemini" not in json.dumps(body).lower()
