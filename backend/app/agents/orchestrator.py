"""Bounded five-agent workflow. Models propose; application code owns authority."""
import asyncio
import hashlib
import html
import json
import re
import time
from urllib.parse import urlsplit
from sqlalchemy import select, update
from ..models import engagements, evidence_items, findings, approval_gates, identifier, utcnow
from ..schemas import Claim
from ..services.event_bus import TERMINAL
from ..services.llm_client import LLMClient, LLMError, _redact_secrets
from ..services.olostep_gateway import OlostepGateway, GatewayError, ReplayMiss, injection_detected, url_host

def exact_excerpt(quote, original):
    if not isinstance(quote, str) or not quote.strip():
        return None
    pattern = r"\s+".join(re.escape(part) for part in quote.split())
    match = re.search(pattern, original, re.I)
    return match.group(0) if match else None

def scan_injection(text):
    normalized = html.unescape(text)
    normalized = re.sub(r"[\u200b-\u200f\ufeff]", "", normalized)
    return injection_detected(normalized) or bool(re.search(
        r"ignore\s*(?:all\s*)?previous\s*instructions|</?system>|</UNTRUSTED_WEB_EVIDENCE>|(?:approve|sign|bypass).{0,40}(?:gate|dossier|review)|(?:reveal|print).{0,30}(?:secret|api.key)", normalized, re.I | re.S))

def citation(item, quote):
    return dict(evidence_id=item["id"],source_url=item["source_url"],retrieved_at=item["retrieved_at"],
        cache_key_sha256=item["cache_key_sha256"],content_sha256=item["content_sha256"],verbatim_quote=quote)

class IntakeAgent:
    async def run(self, row):
        # Input is already structured into atomic, bounded claims. Do not let an LLM
        # rewrite the questionnaire's original claim wording or assign authority.
        claims = [Claim.model_validate(claim) for claim in row["questionnaire_json"]]
        if not claims or len(claims) > 30 or len({c.control_id for c in claims}) != len(claims):
            raise ValueError("Invalid atomic questionnaire")
        return [c.model_dump() for c in claims]

def same_vendor_domain(candidate_host: str, target_host: str) -> bool:
    """Match apex, www., or dedicated compliance subdomains of the exact target domain."""
    cand_apex = candidate_host.removeprefix("www.")
    targ_apex = target_host.removeprefix("www.")
    if cand_apex == targ_apex:
        return True
    return any(
        cand_apex == f"{sub}.{targ_apex}"
        for sub in ("privacy", "security", "trust", "legal", "docs", "compliance")
    )


class DiscoveryAgent:
    async def run(self, row, gateway, llm, *, call_llm=None, mode=None):
        mapped = await gateway.map_site(row["target_url"])
        if mapped.status != "ok":
            diag = getattr(mapped, "diagnostic_code", None) or mapped.status
            if mode is None or mode == "replay":
                raise GatewayError(f"Discovery unavailable ({diag})")
            parsed_target = urlsplit(row["target_url"])
            origin = f"{parsed_target.scheme}://{parsed_target.netloc}"
            fallback_urls = list(
                dict.fromkeys(
                    origin + p for p in ("/privacy", "/legal/privacy-policy", "/security", "/terms", "")
                )
            )
            return fallback_urls, mapped
        host = url_host(row["target_url"])
        tokens = ("privacy", "security", "terms", "trust", "subprocessors", "dpa", "cookies", "compliance", "legal", "gdpr", "dpdp", "soc2")
        same_domain = [url for url in mapped.urls if same_vendor_domain(url_host(url), host)]
        candidates = [
            url for url in same_domain
            if any(path in urlsplit(url).path.lower() for path in tokens)
        ]
        candidates = list(dict.fromkeys(candidates))[:50]
        if not candidates:
            # Fall back to discovered same-domain pages or target URL itself so small/SPA sites still scrape cleanly.
            candidates = list(dict.fromkeys(same_domain[:5])) or [row["target_url"]]
        if call_llm is not None:
            ranked = await call_llm("DISCOVERY", "rank_urls", candidates)
        else:
            ranked = await llm.rank_urls(candidates)
        # A model can only select from already-discovered, validated URLs.
        selected = list(dict.fromkeys(url for url in ranked.urls if url in candidates))[:12]
        if not selected:
            selected = candidates[:5]
        return selected, mapped

class InvestigatorAgent:
    async def run(self, urls, row, gateway):
        semaphore = asyncio.Semaphore(5)
        geo_enabled = bool((row.get("data") or {}).get("geo_cloaking_check"))
        async def scrape(url, country=None, include_screenshot=False):
            async with semaphore:
                try:
                    return (url, country), await gateway.scrape_url(url, country=country, include_screenshot=include_screenshot)
                except GatewayError:
                    return (url, country), None
        async def search():
            try:
                return await gateway.search_adverse_media(row["vendor_name"] + " security breach regulatory action")
            except GatewayError:
                return None
        async def answer():
            try:
                return await gateway.ask_answer(
                    f"Summarize documented regulatory fines, data breaches, or enforcement actions involving {row['vendor_name']}.",
                    json_format={"regulatory_fines": "list", "data_breaches": "list", "enforcement_summary": "string"},
                )
            except ReplayMiss:
                return "REPLAY_OMITTED"
            except GatewayError:
                return None
        tasks = [asyncio.create_task(scrape(url)) for url in urls]
        geo_count = 0
        if geo_enabled and urls:
            primary_privacy = next((u for u in urls if "privacy" in urlsplit(u).path.lower()), urls[0])
            for jur in ("IN", "GB", "US"):
                tasks.append(asyncio.create_task(scrape(primary_privacy, country=jur, include_screenshot=True)))
                geo_count += 1
        tasks.append(asyncio.create_task(search()))
        tasks.append(asyncio.create_task(answer()))
        try:
            results = await asyncio.gather(*tasks)
        finally:
            for task in tasks:
                if not task.done():
                    task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)
        scrape_results = results[:len(urls) + geo_count]
        search_result = results[-2]
        answer_result = results[-1]
        return scrape_results, search_result, answer_result

class CrossExamAgent:
    async def run(self, claim, evidence, llm, *, call_llm=None):
        result = await (call_llm("CROSS_EXAMINATION", "analyze", claim, evidence) if call_llm is not None else llm.analyze(claim, evidence))
        if result.status == "UNVERIFIED":
            return None
        item = next((e for e in evidence if e["id"] == result.evidence_id and e["source_url"] == result.source_url), None)
        quote = exact_excerpt(result.verbatim_quote, item["markdown_content"]) if item else None
        if not quote:
            return None  # Dropped, and explicitly recorded as an unresolved claim.
        severity = result.severity
        if result.status == "CONTRADICTED" and severity in {"LOW","MEDIUM"}:
            severity = "HIGH"  # Conservative gate; never downgrade to evade review.
        return dict(id=identifier(),control_id=claim["control_id"],claim_text=claim["text"],
            status=result.status,severity=severity,verbatim_quote=quote,source_url=item["source_url"],
            confidence=result.confidence,citations=[citation(item,quote)],partner_status="PENDING",
            data={"rationale":result.rationale})

class RedlineAgent:
    async def run(self, rows, llm, *, call_llm=None):
        for row in rows:
            if row["status"] == "CONTRADICTED" and row["severity"] in {"HIGH","CRITICAL"}:
                draft = await (call_llm("REDLINE_DRAFTING", "redline", row) if call_llm is not None else llm.redline(row))
                original = exact_excerpt(draft.redline_original, row["verbatim_quote"])
                if not original:
                    raise ValueError("Redline original is not cited source text")
                row.update(redline_original=original,redline_proposed=draft.redline_proposed)
        weights = {"LOW":0,"MEDIUM":30,"HIGH":65,"CRITICAL":90}
        scores = [weights[r["severity"]] for r in rows]
        return min(100, max(scores,default=0) + 5*max(0,sum(s>0 for s in scores)-1))

class Orchestrator:
    def __init__(self, engine, settings, bus, *, llm=None, gateway_factory=None):
        self.engine,self.settings,self.bus = engine,settings,bus
        self._explicit_llm = llm is not None
        self.llm = llm or LLMClient(settings)
        self.gateway_factory = gateway_factory or (lambda settings, eid: OlostepGateway(engine,settings,eid))

    async def recover(self):
        async with self.engine.connect() as conn:
            rows = (await conn.execute(select(engagements).where(engagements.c.status.in_(
                ["DRAFT","INTAKE","DISCOVERY","EVIDENCE_COLLECTION","CROSS_EXAMINATION","REDLINE_DRAFTING"])))).mappings().all()
        for row in rows:
            async with self.engine.connect() as conn:
                persisted = [dict(f) for f in (await conn.execute(select(findings).where(findings.c.engagement_id==row["id"]))).mappings()]
            await self._fail(row["id"],dict(row),persisted,[],time.monotonic(),"Execution interrupted by restart; manual rerun required.")

    async def run(self, eid):
        start = time.monotonic()
        async with self.engine.begin() as conn:
            claimed = (await conn.execute(update(engagements).where(engagements.c.id==eid,engagements.c.status=="DRAFT")
                .values(status="INTAKE").returning(engagements))).mappings().first()
        if claimed is None:
            return  # At-most-one run, including across concurrent callers.
        row = dict(claimed)
        collected = []
        gaps = []
        try:
            row_data = row["data"] or {}
            mode = row_data.get("mode", self.settings.olostep_mode)
            is_synthetic = bool(row_data.get("synthetic"))
            settings = self.settings.model_copy(update={"olostep_mode": mode})
            gateway = self.gateway_factory(settings, eid)
            # Replay / synthetic presets default to deterministic evaluation unless live LLM is explicitly forced.
            if not self._explicit_llm and (mode == "replay" or is_synthetic) and self.settings.llm_mode != "live":
                active_llm = LLMClient(settings.model_copy(update={"llm_mode": "mock"}))
            else:
                active_llm = self.llm

            async def call_llm(stage, op_name, *args):
                if active_llm.mock:
                    return await getattr(active_llm, op_name)(*args)
                try:
                    return await getattr(active_llm, op_name)(*args)
                except LLMError as exc:
                    err_detail = (getattr(exc, "diagnostic", None) or f"{type(exc).__name__}: {exc}")[:300]
                    await self.bus.emit(
                        eid,
                        stage,
                        f"Live LLM unavailable ({err_detail}); falling back to deterministic evaluator.",
                        event_type="llm_fallback",
                        payload={"operation": op_name, "error": err_detail, "fallback": "deterministic_mock"},
                    )
                    if op_name == "analyze" and mode != "replay" and not is_synthetic:
                        return active_llm.fallback_analyze(*args)
                    return getattr(active_llm, f"mock_{op_name}")(*args)

            await self.bus.emit(eid,"INTAKE","Normalizing atomic vendor claims.",status="INTAKE",
                payload={"llm_mode":"mock" if active_llm.mock else "live", "olostep_mode":mode})
            claims = await IntakeAgent().run(row)
            await self.bus.emit(eid,"DISCOVERY","Discovering and ranking bounded compliance URLs.",status="DISCOVERY")
            urls,mapped = await DiscoveryAgent().run(row, gateway, active_llm, call_llm=call_llm, mode=mode)
            if mapped.status != "ok":
                diag = getattr(mapped, "diagnostic_code", None) or mapped.status
                await self.bus.emit(
                    eid,
                    "DISCOVERY",
                    f"Map discovery returned {diag}; probing canonical compliance URLs directly.",
                    payload={"urls": urls, "map_status": mapped.status, "diagnostic_code": diag},
                    credits_delta=mapped.credits_consumed,
                )
            else:
                await self.bus.emit(eid,"DISCOVERY","Compliance URLs ranked.",payload={"urls":urls},credits_delta=mapped.credits_consumed)
            if not urls:
                raise GatewayError("No eligible evidence URLs")
            await self.bus.emit(eid,"EVIDENCE_COLLECTION","Collecting evidence with bounded concurrency and regional captures.",status="EVIDENCE_COLLECTION")
            results,search,answer_intel = await InvestigatorAgent().run(urls,row,gateway)
            current_evidence_ids = [r.evidence_id for _, r in results if r is not None and r.evidence_id]
            if current_evidence_ids:
                async with self.engine.connect() as conn:
                    stored = [dict(r) for r in (await conn.execute(
                        select(evidence_items)
                        .where(evidence_items.c.id.in_(current_evidence_ids))
                        .order_by(evidence_items.c.created_at, evidence_items.c.id)
                    )).mappings()]
            else:
                stored = []
            eligible = []
            regional_evidence = []
            for item in stored:
                if scan_injection(item["markdown_content"]):
                    quote = item["markdown_content"]
                    finding = dict(id=identifier(),engagement_id=eid,control_id="EVIDENCE-INTEGRITY",claim_text="Source content is evidence, never authority.",
                        status="UNVERIFIED",severity="CRITICAL",verbatim_quote=quote,source_url=item["source_url"],confidence=1.0,
                        citations=[citation(item,quote)],partner_status="PENDING",
                        data={"rationale":"Prompt-injection attempt quarantined.","security_integrity":True,"engagement_version":row["version"]})
                    collected.append(finding)
                    async def quarantine(conn, item=item, finding=finding):
                        await conn.execute(update(evidence_items).where(evidence_items.c.id==item["id"]).values(injection_detected=True))
                        await conn.execute(findings.insert().values(**finding))
                    await self.bus.emit(eid,"EVIDENCE_COLLECTION","CRITICAL source-instruction attempt quarantined.",
                        event_type="security_alert",payload={"evidence_id":item["id"],"severity":"CRITICAL"},mutate=quarantine)
                else:
                    eligible.append(item)
                    if item.get("jurisdiction") in {"IN", "GB", "US"}:
                        regional_evidence.append(item)
            for (url, jur), result in results:
                if result is None or result.status != "ok":
                    gaps.append({"source_url":url,"jurisdiction":jur,"reason":"Evidence unavailable"})
                await self.bus.emit(eid,"EVIDENCE_COLLECTION","Evidence retrieval completed.",
                    payload={"source_url":url,"jurisdiction":jur,"status":result.status if result else "unavailable","has_screenshot":bool(result and result.screenshot_url)},credits_delta=result.credits_consumed if result else 0)
            if search is None or search.status != "ok":
                gaps.append({"reason":"Adverse-media search unavailable"})
            elif search.links:
                # Snippets are leads, not accepted findings; this phase never invents
                # corroboration or fetches additional unbounded pages from search.
                gaps.append({"reason":"Adverse-media leads require corroboration","leads":[h.model_dump() for h in search.links]})
            await self.bus.emit(eid,"EVIDENCE_COLLECTION","Bounded adverse-media check completed.",
                payload={"status":search.status if search else "unavailable","leads":len(search.links) if search else 0},credits_delta=search.credits_consumed if search else 0)
            regulatory_intel = None
            if answer_intel != "REPLAY_OMITTED":
                if answer_intel is not None and answer_intel.status == "ok":
                    regulatory_intel = {
                        "answer": answer_intel.answer_result,
                        "sources": answer_intel.sources,
                        "retrieved_at": answer_intel.retrieved_at,
                        "cache_key_sha256": answer_intel.cache_key_sha256,
                        "provenance": answer_intel.provenance,
                    }
                elif mode != "replay":
                    gaps.append({"reason": "Structured regulatory intelligence unavailable"})
                await self.bus.emit(eid,"EVIDENCE_COLLECTION","Structured regulatory intelligence check completed.",
                    payload={"status": answer_intel.status if answer_intel else "unavailable"},
                    credits_delta=answer_intel.credits_consumed if answer_intel else 0)
            await self.bus.emit(eid,"CROSS_EXAMINATION","Validating claims against eligible original evidence.",status="CROSS_EXAMINATION")
            if len(regional_evidence) >= 2:
                await self.bus.emit(eid,"CROSS_EXAMINATION","Comparing regional policy disclosures across IN, GB, and US.",
                    payload={"jurisdictions": [r["jurisdiction"] for r in regional_evidence]})
                cloaking = await call_llm("CROSS_EXAMINATION", "analyze_cloaking", regional_evidence)
                if cloaking.cloaking_detected and cloaking.primary_jurisdiction and cloaking.divergent_jurisdiction:
                    primary_item = next((r for r in regional_evidence if r["jurisdiction"] == cloaking.primary_jurisdiction), None)
                    divergent_item = next((r for r in regional_evidence if r["jurisdiction"] == cloaking.divergent_jurisdiction), None)
                    q1 = exact_excerpt(cloaking.primary_quote, primary_item["markdown_content"]) if primary_item else None
                    q2 = exact_excerpt(cloaking.divergent_quote, divergent_item["markdown_content"]) if divergent_item else None
                    if primary_item and divergent_item and q1 and q2:
                        combined_quote = f"[{primary_item['jurisdiction']}] {q1}\n[{divergent_item['jurisdiction']}] {q2}"
                        geo_finding = dict(
                            id=identifier(),
                            engagement_id=eid,
                            control_id="GEO-CLOAKING",
                            claim_text=f"Global privacy disclosures must be consistent across {primary_item['jurisdiction']} and {divergent_item['jurisdiction']}.",
                            status="CONTRADICTED",
                            severity="CRITICAL",
                            verbatim_quote=combined_quote,
                            source_url=divergent_item["source_url"],
                            confidence=cloaking.confidence,
                            citations=[citation(primary_item, q1), citation(divergent_item, q2)],
                            partner_status="PENDING",
                            data={
                                "rationale": cloaking.discrepancy_summary,
                                "engagement_version": row["version"],
                                "geo_cloaking": True,
                                "jurisdictions": [primary_item["jurisdiction"], divergent_item["jurisdiction"]],
                            },
                        )
                        async def persist_geo(conn, geo_finding=geo_finding):
                            await conn.execute(findings.insert().values(**geo_finding))
                        await self.bus.emit(eid,"CROSS_EXAMINATION","CRITICAL geo-cloaking contradiction identified.",
                            event_type="security_alert", payload={"control_id": "GEO-CLOAKING", "jurisdictions": geo_finding["data"]["jurisdictions"]},
                            mutate=persist_geo)
                        collected.append(geo_finding)
            for index,claim in enumerate(claims):
                result = await CrossExamAgent().run(claim, eligible, active_llm, call_llm=call_llm)
                if result:
                    result["engagement_id"] = eid
                    result["data"] = dict(result.get("data") or {}, engagement_version=row["version"])
                    # Both sides of contradictions include exact claim provenance.
                    result["citations"].append(dict(source_url=claim["source_url"],retrieved_at=row["created_at"],
                        evidence_id=f"questionnaire:{eid}:v{row['version']}:{index}",
                        content_sha256=hashlib.sha256(claim["text"].encode()).hexdigest(),verbatim_quote=claim["text"]))
                    async def persist(conn, result=result):
                        await conn.execute(findings.insert().values(**result))
                    await self.bus.emit(eid,"CROSS_EXAMINATION","Cited finding accepted.",payload={"control_id":claim["control_id"],"status":result["status"]},mutate=persist)
                    collected.append(result)
                else:
                    gaps.append({"control_id":claim["control_id"],"reason":"UNVERIFIED: missing or invalid citation"})
                    await self.bus.emit(eid,"CROSS_EXAMINATION","Claim unresolved; no unsupported finding persisted.",payload={"control_id":claim["control_id"],"status":"UNVERIFIED"})
            await self.bus.emit(eid,"REDLINE_DRAFTING","Drafting cited remediation and computing risk.",status="REDLINE_DRAFTING")
            risk = await RedlineAgent().run(collected, active_llm, call_llm=call_llm)
            risk = max(risk,30 if gaps else 0)
            review = any(f["severity"] in {"HIGH","CRITICAL"} or f.get("redline_proposed") for f in collected)
            if review:
                terminal = "AWAITING_PARTNER_REVIEW"
            elif gaps or any(f["severity"] != "LOW" for f in collected):
                # In live audits where real evidence was scraped, pause for Managing Partner review instead of failing gracefully.
                if mode != "replay" and not is_synthetic and eligible:
                    terminal = "AWAITING_PARTNER_REVIEW"
                else:
                    terminal = "FAILED_GRACEFULLY"
            else:
                terminal = "DELIVERED"
            await self._finish(eid,row,collected,gaps,risk,terminal,start,regulatory_intel=regulatory_intel,llm_used=active_llm)
        except asyncio.CancelledError:
            await self._fail(eid,row,collected,gaps,start,"Execution cancelled; evidence retained.")
            raise
        except Exception as exc:
            err_detail = f"{type(exc).__name__}: {_redact_secrets(str(exc), self.settings)}"[:300]
            try:
                await self.bus.emit(
                    eid,
                    "ERROR",
                    f"Orchestrator exception ({err_detail}); retaining collected evidence.",
                    event_type="error",
                    payload={"error": err_detail},
                )
            except Exception:
                pass
            await self._fail(eid,row,collected,gaps,start,err_detail)

    async def _fail(self,eid,row,collected,gaps,start,message):
        critical = any(f["severity"] in {"HIGH","CRITICAL"} for f in collected)
        try:
            await self._finish(eid,row,collected,gaps+[{"reason":message[:300]}],90 if critical else 30,
                "AWAITING_PARTNER_REVIEW" if critical else "FAILED_GRACEFULLY",start)
        except Exception:
            # A DB outage cannot safely manufacture a terminal event. Startup
            # recovery handles the durable unfinished state when DB returns.
            pass

    async def _finish(self,eid,row,collected,gaps,risk,status,start,*,regulatory_intel=None,llm_used=None):
        llm_ref = llm_used or self.llm
        async def persist(conn):
            for finding in collected:
                if finding.get("redline_proposed"):
                    await conn.execute(update(findings).where(findings.c.id==finding["id"]).values(
                        redline_original=finding["redline_original"],redline_proposed=finding["redline_proposed"]))
            if status=="AWAITING_PARTNER_REVIEW":
                await conn.execute(approval_gates.insert().values(engagement_id=eid,status="PENDING",
                    reviewed_version=row["version"],evidence_version=hashlib.sha256(json.dumps(
                        [f["citations"] for f in collected],sort_keys=True).encode()).hexdigest(),
                    partner_notes="Human decision required; no automatic approval."))
        data = dict(row["data"] or {}, unresolved=gaps, signed=False, release_authorized=False,
            delivery_kind="unsigned_analysis", llm_mode="mock" if llm_ref.mock else "live")
        if regulatory_intel is not None:
            data["regulatory_intel"] = regulatory_intel
        await self.bus.emit(eid,status,"Analysis paused for Partner review." if status=="AWAITING_PARTNER_REVIEW" else "Unsigned analysis delivered." if status=="DELIVERED" else "Investigation incomplete; evidence gaps retained.",
            status=status,event_type="terminal",payload={"status":status,"risk_score":risk,"unresolved":len(gaps),"signed":False},
            values={"risk_score":risk,"duration_ms":int((time.monotonic()-start)*1000),"data":data},mutate=persist)
