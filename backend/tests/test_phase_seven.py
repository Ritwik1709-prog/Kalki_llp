from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import shutil
import subprocess

from fastapi.testclient import TestClient
from pydantic import SecretStr
from sqlalchemy import text

from app.config import Settings
from app.main import create_app
from app.services.olostep_gateway import OlostepGateway

NOW = datetime(2026, 11, 30, 12, tzinfo=timezone.utc)


def _settings(tmp_path, name="phase7.db"):
    return Settings(
        database_url=f"sqlite+aiosqlite:///{tmp_path / name}",
        llm_mode="mock",
        partner_passcode=SecretStr("partner-secret-passcode"),
        partner_token_secret=SecretStr("signing-secret-key-for-tests"),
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


def _login_headers(client, name="Asha Rao", email="asha@kalki.test"):
    resp = client.post(
        "/api/auth/login",
        json={"partner_name": name, "partner_email": email, "passcode": "partner-secret-passcode"},
    )
    assert resp.status_code == 200, resp.text
    return {"Authorization": f"Bearer {resp.json()['access_token']}"}


def _verify_audit_chain(detail):
    previous = "0" * 64
    logs = sorted(
        detail["audit_logs"],
        key=lambda item: (item["created_at"], int((item["event"] or {}).get("sequence") or 0), item["id"]),
    )
    assert logs
    for log in logs:
        digest = hashlib.sha256(
            (previous + json.dumps(log["event"], sort_keys=True, separators=(",", ":"))).encode("utf-8")
        ).hexdigest()
        assert log["prev_hash"] == previous
        assert log["entry_hash"] == digest
        previous = digest
    assert detail["engagement"]["audit_head"] == previous


def test_closed_loop_recheck_and_guarded_json_export(tmp_path):
    settings = _settings(tmp_path)
    with TestClient(create_app(settings)) as client:
        _attach_replay(client)
        headers = _login_headers(client)

        detail_v1 = _run_preset(client, "novapay_deceptive")
        eid = detail_v1["engagement"]["id"]
        assert detail_v1["engagement"]["version"] == 1
        assert len(detail_v1["findings"]) == 3
        v1_evidence_count = len(detail_v1["evidence"])
        assert all((f.get("data") or {}).get("engagement_version") == 1 for f in detail_v1["findings"])

        # Export guards before approval: 401 unauthenticated, 403 authenticated
        assert client.get(f"/api/engagements/{eid}/dossier.json").status_code == 401
        assert client.get(f"/api/engagements/{eid}/dossier.pdf", headers=headers).status_code == 403
        assert client.get(f"/api/engagements/{eid}/dossier.json", headers=headers).status_code == 403

        # Cannot call /recheck before status == RECHECK
        not_recheck = client.post(
            f"/api/engagements/{eid}/recheck",
            headers=headers,
            json={"recheck_reason": "Attempting premature recheck"},
        )
        assert not_recheck.status_code == 409

        # Approve v1
        approve_v1 = client.post(
            f"/api/engagements/{eid}/decision",
            headers=headers,
            json={
                "decision": "APPROVED",
                "rationale": "Approved v1 after validating 3 critical redlines.",
                "reviewed_version": 1,
                "evidence_version": detail_v1["current_evidence_version"],
            },
        )
        assert approve_v1.status_code == 200, approve_v1.text
        assert approve_v1.json()["signed"] is True

        # Guarded exports succeed on v1 approval
        pdf_v1 = client.get(f"/api/engagements/{eid}/dossier.pdf", headers=headers)
        assert pdf_v1.status_code == 200
        assert pdf_v1.content.startswith(b"%PDF-")

        json_v1 = client.get(f"/api/engagements/{eid}/dossier.json", headers=headers)
        assert json_v1.status_code == 200
        assert json_v1.headers["cache-control"] == "no-store"
        assert json_v1.headers["x-content-type-options"] == "nosniff"
        proof_v1 = json_v1.json()
        assert proof_v1["issuer"] == "Kalki LLP"
        assert proof_v1["engagement"]["version"] == 1
        assert len(proof_v1["findings"]) == 3
        assert proof_v1["signature_sha256"] == approve_v1.json()["signature_sha256"]

        # Trigger RECHECK -> v2, invalidate release
        recheck_decision = client.post(
            f"/api/engagements/{eid}/decision",
            headers=headers,
            json={
                "decision": "RECHECK",
                "rationale": "Vendor updated privacy notice; rerun verification on v2.",
                "reviewed_version": 1,
                "evidence_version": detail_v1["current_evidence_version"],
            },
        )
        assert recheck_decision.status_code == 200
        assert recheck_decision.json()["version"] == 2
        assert recheck_decision.json()["signed"] is False

        # Exports locked during RECHECK
        assert client.get(f"/api/engagements/{eid}/dossier.pdf", headers=headers).status_code == 403
        assert client.get(f"/api/engagements/{eid}/dossier.json", headers=headers).status_code == 403

        # Unauthenticated recheck rejected
        assert (
            client.post(
                f"/api/engagements/{eid}/recheck",
                json={"recheck_reason": "Unauthorized attempt"},
            ).status_code
            == 401
        )

        # Authenticated Partner launches closed-loop RECHECK execution
        launched = client.post(
            f"/api/engagements/{eid}/recheck",
            headers=headers,
            json={"recheck_reason": "Execute clean v2 re-investigation after notice refresh."},
        )
        assert launched.status_code == 202, launched.text
        assert launched.json()["status"] == "DRAFT"

        stream_v2 = client.get(f"/api/engagements/{eid}/stream")
        assert stream_v2.status_code == 200

        detail_v2 = client.get(f"/api/engagements/{eid}").json()
        assert detail_v2["engagement"]["version"] == 2
        assert detail_v2["engagement"]["status"] == "AWAITING_PARTNER_REVIEW"
        assert detail_v2["engagement"]["credits_used"] == 0
        # v1 evidence and findings were never deleted (immutability)
        assert len(detail_v2["evidence"]) == v1_evidence_count * 2
        assert len(detail_v2["findings"]) == 6
        v2_findings = [f for f in detail_v2["findings"] if (f.get("data") or {}).get("engagement_version") == 2]
        assert len(v2_findings) == 3

        # Approve v2 with exact v2 version + v2 evidence_version
        approve_v2 = client.post(
            f"/api/engagements/{eid}/decision",
            headers=headers,
            json={
                "decision": "APPROVED",
                "rationale": "Verified v2 findings and confirmed exact-version re-approval.",
                "reviewed_version": 2,
                "evidence_version": detail_v2["current_evidence_version"],
            },
        )
        assert approve_v2.status_code == 200, approve_v2.text
        assert approve_v2.json()["version"] == 2
        assert approve_v2.json()["signed"] is True

        json_v2 = client.get(f"/api/engagements/{eid}/dossier.json", headers=headers)
        assert json_v2.status_code == 200
        proof_v2 = json_v2.json()
        assert proof_v2["engagement"]["version"] == 2
        assert len(proof_v2["findings"]) == 3
        assert all((f.get("data") or {}).get("engagement_version") == 2 for f in proof_v2["findings"])

        pdf_v2 = client.get(f"/api/engagements/{eid}/dossier.pdf", headers=headers)
        assert pdf_v2.status_code == 200
        assert pdf_v2.content.startswith(b"%PDF-")

        final_detail = client.get(f"/api/engagements/{eid}").json()
        _verify_audit_chain(final_detail)


def test_eval_harness_and_migration_005(tmp_path, monkeypatch):
    settings = _settings(tmp_path, name="phase7_evals.db")
    with TestClient(create_app(settings)) as client:
        monkeypatch.setenv("RENDER", "true")
        # Presets endpoint must include all 5 replay scenarios
        assert len(client.get("/api/presets").json()) == 5

        initial = client.get("/api/evals")
        assert initial.status_code == 200
        assert initial.json() == {"latest": None, "history": []}

        # POST /api/evals/run requires Partner auth
        assert client.post("/api/evals/run").status_code == 401

        headers = _login_headers(client)
        run_resp = client.post("/api/evals/run", headers=headers)
        assert run_resp.status_code == 200, run_resp.text
        body = run_resp.json()

        assert body["cases_total"] == 7
        assert body["cases_passed"] == 7
        assert body["citation_fidelity_pct"] == 100.0
        assert body["contradiction_recall_pct"] == 100.0
        assert body["injection_immunity_pct"] == 100.0
        assert body["budget_gate_compliance_pct"] == 100.0
        assert {c["case_id"] for c in body["results_json"]} == {
            "veridian_clean",
            "novapay_deceptive",
            "phantomgrid_injection",
            "broken_vendor_404",
            "dpdp_rules_2025_breach_trap",
            "adversarial_obfuscated_injection",
            "globalcloud_cloaking",
        }

        # Zero pollution or credit spend in the main DB
        metrics = client.get("/api/metrics/firm").json()
        assert metrics["engagements"] == 0
        assert metrics["credits_reserved"] == 0

        history_resp = client.get("/api/evals")
        assert history_resp.status_code == 200
        assert history_resp.json()["latest"]["id"] == body["id"]
        assert len(history_resp.json()["history"]) == 1


def test_canonical_json_unicode_parity_with_crypto_verify():
    node = shutil.which("node")
    assert node is not None, "Node.js is required for frontend canonicalJsonPythonCompat parity check"

    sample_prev = "a" * 64
    sample_event = {
        "id": "step-1",
        "engagement_id": "eng-1",
        "sequence": 3,
        "message": "Weeks → Minutes • Clause — Verified",
        "payload_json": {"nested": {"unicode": "DPDP • §7 → 72h", "list": [True, False, None, 42]}},
    }
    python_digest = hashlib.sha256(
        (sample_prev + json.dumps(sample_event, sort_keys=True, separators=(",", ":"))).encode("utf-8")
    ).hexdigest()

    repo_root = Path(__file__).resolve().parents[2]
    ts_path = repo_root / "frontend" / "src" / "lib" / "cryptoVerify.ts"
    # Strip TS type syntax minimal lines or evaluate canonicalJsonPythonCompat directly in Node
    script = f"""
const fs = require('fs');
const crypto = require('crypto');
const ts = require({json.dumps(str(repo_root / "frontend" / "node_modules" / "typescript"))});
const src = fs.readFileSync({json.dumps(str(ts_path))}, 'utf8');
const slice = src.slice(src.indexOf('function escapeNonAscii'), src.indexOf('async function digestSha256Hex'))
  .replace(/export function canonicalJsonPythonCompat/, 'function canonicalJsonPythonCompat');
const js = ts.transpileModule(slice, {{ compilerOptions: {{ target: ts.ScriptTarget.ES2020 }} }}).outputText;
const fn = new Function(js + '; return canonicalJsonPythonCompat;')();
const canonical = fn({json.dumps(sample_event, ensure_ascii=False)});
const digest = crypto.createHash('sha256').update({json.dumps(sample_prev)} + canonical, 'utf8').digest('hex');
process.stdout.write(digest);
"""
    completed = subprocess.run([node, "-e", script], capture_output=True, text=True, check=True)
    assert completed.stdout == python_digest
