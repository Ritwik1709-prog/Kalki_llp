from datetime import datetime, timezone
import hashlib
import json
import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr
from sqlalchemy import text, update
from app.config import Settings
from app.main import create_app
from app.models import engagements, findings
from app.services.auth import issue_partner_token
from app.services.olostep_gateway import OlostepGateway

NOW = datetime(2026, 11, 30, 12, tzinfo=timezone.utc)


def _settings(tmp_path, name="phase3.db", **extra):
    return Settings(
        database_url=f"sqlite+aiosqlite:///{tmp_path / name}",
        llm_mode="mock",
        partner_passcode=SecretStr("partner-secret-passcode"),
        partner_token_secret=SecretStr("signing-secret-key-for-tests"),
        **extra,
    )


def _attach_replay(client):
    engine = client.app.state.engine
    client.app.state.orchestrator.gateway_factory = (
        lambda settings, eid: OlostepGateway(engine, settings, eid, clock=lambda: NOW)
    )


def _run_preset(client, preset_id):
    created = client.post("/api/engagements", json={"preset_id": preset_id})
    assert created.status_code == 202, created.text
    eid = created.json()["id"]
    stream = client.get(f"/api/engagements/{eid}/stream")
    assert stream.status_code == 200
    return client.get(f"/api/engagements/{eid}").json()


def _login_headers(client, passcode="partner-secret-passcode", name="Asha Rao", email="asha@kalki.test"):
    resp = client.post(
        "/api/auth/login",
        json={"partner_name": name, "partner_email": email, "passcode": passcode},
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["token_type"] == "bearer"
    assert body["partner"] == {"name": name, "email": email, "role": "managing_partner"}
    return {"Authorization": f"Bearer {body['access_token']}"}, body


def _verify_audit_chain(detail):
    previous = "0" * 64
    logs = sorted(detail["audit_logs"], key=lambda item: (item["created_at"], item["id"]))
    assert logs, "Expected non-empty audit log chain"
    for log in logs:
        digest = hashlib.sha256(
            (previous + json.dumps(log["event"], sort_keys=True, separators=(",", ":"))).encode("utf-8")
        ).hexdigest()
        assert log["prev_hash"] == previous
        assert log["entry_hash"] == digest
        previous = digest
    assert detail["engagement"]["audit_head"] == previous


def test_partner_auth_and_fail_closed_production(tmp_path):
    settings = _settings(tmp_path)
    with TestClient(create_app(settings)) as client:
        # Valid login + /api/auth/me
        headers, login_body = _login_headers(client)
        me = client.get("/api/auth/me", headers=headers)
        assert me.status_code == 200
        assert me.json() == login_body["partner"]

        # Wrong passcode returns 401 and leaks no secrets
        bad_login = client.post(
            "/api/auth/login",
            json={"partner_name": "Asha Rao", "partner_email": "asha@kalki.test", "passcode": "wrong-pass"},
        )
        assert bad_login.status_code == 401
        assert "wrong-pass" not in bad_login.text
        assert "partner-secret-passcode" not in bad_login.text

        # Missing / malformed / tampered tokens return 401
        assert client.get("/api/auth/me").status_code == 401
        assert client.get("/api/auth/me", headers={"Authorization": "Bearer not-a-token"}).status_code == 401
        payload_b64, sig_b64 = login_body["access_token"].split(".")
        tampered = f"{payload_b64}.{'A' * len(sig_b64)}"
        assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {tampered}"}).status_code == 401

        # Expired token returns 401
        expired_settings = settings.model_copy(update={"partner_token_ttl_seconds": -5})
        expired_token, _ = issue_partner_token("Asha Rao", "asha@kalki.test", expired_settings, now=1000)
        assert (
            client.get("/api/auth/me", headers={"Authorization": f"Bearer {expired_token}"}).status_code == 401
        )

        # CORS exposes Content-Disposition
        cors_resp = client.get("/health", headers={"Origin": "http://localhost:5173"})
        assert "content-disposition" in cors_resp.headers.get("access-control-expose-headers", "").lower()

    # Production mode without configured PARTNER_PASSCODE / PARTNER_TOKEN_SECRET fails closed
    prod_settings = Settings(
        database_url="postgresql+asyncpg://user:pass@localhost:5432/kalki",
        app_env="production",
        render=True,
    )
    prod_app = create_app(prod_settings)
    prod_app.state.settings = prod_settings
    # Test routes directly without triggering real Postgres lifespan connection
    from fastapi.testclient import TestClient as RawClient
    from unittest.mock import patch, AsyncMock

    with patch("app.main.build_engine") as mock_build, patch("app.main.migrate", new=AsyncMock()):
        mock_engine = AsyncMock()
        mock_engine.dispose = AsyncMock()
        mock_engine.connect = AsyncMock()
        mock_build.return_value = mock_engine
        with patch.object(prod_app.state if hasattr(prod_app, "state") else object, "__dict__", {}):
            pass

    client_unconfigured = RawClient(create_app(prod_settings))
    # Initialize app.state.settings without connecting to Postgres by invoking verify endpoints directly
    from fastapi import Request
    from app.routers.auth import login, LoginRequest
    from app.services.auth import verify_partner_token
    from fastapi import HTTPException
    import asyncio

    async def check_prod_fail_closed():
        scope = {"type": "http", "app": client_unconfigured.app, "headers": []}
        client_unconfigured.app.state.settings = prod_settings
        req = Request(scope)
        with pytest.raises(HTTPException) as exc_login:
            await login(
                LoginRequest(partner_name="Asha Rao", partner_email="asha@kalki.test", passcode="kalki-dev-partner"),
                req,
            )
        assert exc_login.value.status_code == 503
        with pytest.raises(HTTPException) as exc_verify:
            verify_partner_token("abc.def", prod_settings)
        assert exc_verify.value.status_code == 401

    asyncio.run(check_prod_fail_closed())


def test_blocked_export_before_approval_and_unauthenticated_guards(tmp_path):
    with TestClient(create_app(_settings(tmp_path))) as client:
        _attach_replay(client)
        headers, _ = _login_headers(client)

        novapay = _run_preset(client, "novapay_deceptive")
        eid = novapay["engagement"]["id"]
        ev_ver = novapay["current_evidence_version"]

        # Unauthenticated decision and export return 401
        assert (
            client.post(
                f"/api/engagements/{eid}/decision",
                json={
                    "decision": "APPROVED",
                    "rationale": "Reviewed all contradictions carefully.",
                    "reviewed_version": 1,
                    "evidence_version": ev_ver,
                },
            ).status_code
            == 401
        )
        assert client.get(f"/api/engagements/{eid}/dossier.pdf").status_code == 401

        # Authenticated export before approval returns 403
        assert client.get(f"/api/engagements/{eid}/dossier.pdf", headers=headers).status_code == 403

        # Clean DELIVERED engagement is unsigned until Partner explicitly approves
        veridian = _run_preset(client, "veridian_clean")
        vid = veridian["engagement"]["id"]
        assert client.get(f"/api/engagements/{vid}/dossier.pdf", headers=headers).status_code == 403

        # FAILED_GRACEFULLY engagement cannot be approved (409) and cannot export (403)
        broken = _run_preset(client, "broken_vendor_404")
        bid = broken["engagement"]["id"]
        assert (
            client.post(
                f"/api/engagements/{bid}/decision",
                headers=headers,
                json={
                    "decision": "APPROVED",
                    "rationale": "Attempting to approve failed investigation.",
                    "reviewed_version": 1,
                    "evidence_version": broken["current_evidence_version"],
                },
            ).status_code
            == 409
        )
        assert client.get(f"/api/engagements/{bid}/dossier.pdf", headers=headers).status_code == 403


def test_exact_version_approval_audit_chain_and_signed_pdf(tmp_path):
    with TestClient(create_app(_settings(tmp_path))) as client:
        _attach_replay(client)
        headers, _ = _login_headers(client, name="Vikram Mehta", email="vikram@kalki.test")

        novapay = _run_preset(client, "novapay_deceptive")
        eid = novapay["engagement"]["id"]
        code = novapay["engagement"]["code"]
        ev_ver = novapay["current_evidence_version"]

        decision_resp = client.post(
            f"/api/engagements/{eid}/decision",
            headers=headers,
            json={
                "decision": "APPROVED",
                "rationale": "Confirmed GDPR Art. 44 transfer gap and approved remediation redlines.",
                "reviewed_version": 1,
                "evidence_version": ev_ver,
                "partner_notes": "Require signed DPA addendum before onboarding.",
            },
        )
        assert decision_resp.status_code == 200, decision_resp.text
        decision_data = decision_resp.json()
        assert decision_data["status"] == "APPROVED"
        assert decision_data["signed"] is True
        assert decision_data["release_authorized"] is True
        assert len(decision_data["signature_sha256"]) == 64
        assert decision_data["gate"]["decided_by"] == "Vikram Mehta <vikram@kalki.test>"
        assert decision_data["gate"]["evidence_version"] == ev_ver

        detail = client.get(f"/api/engagements/{eid}").json()
        assert detail["engagement"]["status"] == "APPROVED"
        assert detail["engagement"]["data"]["signed"] is True
        assert detail["engagement"]["data"]["release_authorized"] is True
        assert detail["engagement"]["data"]["signature_sha256"] == decision_data["signature_sha256"]
        assert all(f["partner_status"] == "APPROVED" for f in detail["findings"])
        _verify_audit_chain(detail)

        pdf_resp = client.get(f"/api/engagements/{eid}/dossier.pdf", headers=headers)
        assert pdf_resp.status_code == 200
        assert pdf_resp.headers["content-type"].startswith("application/pdf")
        assert pdf_resp.headers["cache-control"] == "no-store"
        assert pdf_resp.headers["x-content-type-options"] == "nosniff"
        assert f'kalki-{code}-v1-signed.pdf' in pdf_resp.headers["content-disposition"]
        assert pdf_resp.content.startswith(b"%PDF-")
        assert code.encode("ascii") in pdf_resp.content
        assert b"Vikram Mehta" in pdf_resp.content
        assert decision_data["signature_sha256"].encode("ascii") in pdf_resp.content

        # DELIVERED low-risk engagement can also receive explicit Partner approval for signed release
        veridian = _run_preset(client, "veridian_clean")
        vid = veridian["engagement"]["id"]
        v_decide = client.post(
            f"/api/engagements/{vid}/decision",
            headers=headers,
            json={
                "decision": "APPROVED",
                "rationale": "Verified all SOC 2 controls match public documentation.",
                "reviewed_version": 1,
                "evidence_version": veridian["current_evidence_version"],
            },
        )
        assert v_decide.status_code == 200
        assert client.get(f"/api/engagements/{vid}/dossier.pdf", headers=headers).status_code == 200


def test_stale_version_and_post_approval_tamper_invalidation(tmp_path):
    with TestClient(create_app(_settings(tmp_path))) as client:
        _attach_replay(client)
        headers, _ = _login_headers(client)

        novapay = _run_preset(client, "novapay_deceptive")
        eid = novapay["engagement"]["id"]
        ev_ver = novapay["current_evidence_version"]

        # Stale reviewed_version -> 409
        stale_ver = client.post(
            f"/api/engagements/{eid}/decision",
            headers=headers,
            json={
                "decision": "APPROVED",
                "rationale": "Approving with stale version number.",
                "reviewed_version": 2,
                "evidence_version": ev_ver,
            },
        )
        assert stale_ver.status_code == 409

        # Wrong evidence_version -> 409
        stale_ev = client.post(
            f"/api/engagements/{eid}/decision",
            headers=headers,
            json={
                "decision": "APPROVED",
                "rationale": "Approving with mismatched evidence digest.",
                "reviewed_version": 1,
                "evidence_version": "f" * 64,
            },
        )
        assert stale_ev.status_code == 409

        # Approve cleanly first
        ok = client.post(
            f"/api/engagements/{eid}/decision",
            headers=headers,
            json={
                "decision": "APPROVED",
                "rationale": "Exact-version approval before tamper check.",
                "reviewed_version": 1,
                "evidence_version": ev_ver,
            },
        )
        assert ok.status_code == 200
        assert client.get(f"/api/engagements/{eid}/dossier.pdf", headers=headers).status_code == 200

        # Mutate a finding in DB after approval -> export immediately blocked with 403
        import asyncio

        async def tamper_finding():
            async with client.app.state.engine.begin() as conn:
                await conn.execute(
                    update(findings)
                    .where(findings.c.engagement_id == eid)
                    .values(verbatim_quote="Tampered quotation text")
                )

        asyncio.run(tamper_finding())
        assert client.get(f"/api/engagements/{eid}/dossier.pdf", headers=headers).status_code == 403

    # Also verify incrementing engagements.version after approval blocks PDF export
    with TestClient(create_app(_settings(tmp_path, name="phase3_ver.db"))) as client:
        _attach_replay(client)
        headers, _ = _login_headers(client)
        veridian = _run_preset(client, "veridian_clean")
        vid = veridian["engagement"]["id"]
        assert (
            client.post(
                f"/api/engagements/{vid}/decision",
                headers=headers,
                json={
                    "decision": "APPROVED",
                    "rationale": "Approved v1 cleanly.",
                    "reviewed_version": 1,
                    "evidence_version": veridian["current_evidence_version"],
                },
            ).status_code
            == 200
        )
        import asyncio

        async def bump_version():
            async with client.app.state.engine.begin() as conn:
                await conn.execute(
                    update(engagements).where(engagements.c.id == vid).values(version=2)
                )

        asyncio.run(bump_version())
        assert client.get(f"/api/engagements/{vid}/dossier.pdf", headers=headers).status_code == 403


def test_rejection_and_recheck_invalidation(tmp_path):
    with TestClient(create_app(_settings(tmp_path))) as client:
        _attach_replay(client)
        headers, _ = _login_headers(client)

        # REJECTED path
        phantom = _run_preset(client, "phantomgrid_injection")
        pid = phantom["engagement"]["id"]
        rej = client.post(
            f"/api/engagements/{pid}/decision",
            headers=headers,
            json={
                "decision": "REJECTED",
                "rationale": "Hostile webpage blocked independent verification; vendor rejected.",
                "reviewed_version": 1,
                "evidence_version": phantom["current_evidence_version"],
            },
        )
        assert rej.status_code == 200
        rej_body = rej.json()
        assert rej_body["status"] == "REJECTED"
        assert rej_body["signed"] is False
        assert rej_body["release_authorized"] is False
        assert client.get(f"/api/engagements/{pid}/dossier.pdf", headers=headers).status_code == 403

        # RECHECK on an APPROVED engagement invalidates prior approval and increments version
        novapay = _run_preset(client, "novapay_deceptive")
        nid = novapay["engagement"]["id"]
        ev_ver = novapay["current_evidence_version"]
        assert (
            client.post(
                f"/api/engagements/{nid}/decision",
                headers=headers,
                json={
                    "decision": "APPROVED",
                    "rationale": "Initial approval on v1.",
                    "reviewed_version": 1,
                    "evidence_version": ev_ver,
                },
            ).status_code
            == 200
        )
        assert client.get(f"/api/engagements/{nid}/dossier.pdf", headers=headers).status_code == 200

        recheck = client.post(
            f"/api/engagements/{nid}/decision",
            headers=headers,
            json={
                "decision": "RECHECK",
                "rationale": "New subprocessor disclosure requires fresh verification.",
                "reviewed_version": 1,
                "evidence_version": ev_ver,
            },
        )
        assert recheck.status_code == 200, recheck.text
        recheck_body = recheck.json()
        assert recheck_body["status"] == "RECHECK"
        assert recheck_body["version"] == 2
        assert recheck_body["signed"] is False
        assert recheck_body["release_authorized"] is False
        assert recheck_body["signature_sha256"] is None
        assert client.get(f"/api/engagements/{nid}/dossier.pdf", headers=headers).status_code == 403

        detail = client.get(f"/api/engagements/{nid}").json()
        assert detail["engagement"]["version"] == 2
        assert detail["engagement"]["data"]["signed"] is False
        assert detail["engagement"]["data"]["release_authorized"] is False
        assert all(f["partner_status"] == "RECHECK" for f in detail["findings"])
        _verify_audit_chain(detail)
