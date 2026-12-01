import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Eye,
  FileText,
  Globe,
  Lock,
  Radar,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  X,
  XCircle,
  Zap,
} from "lucide-react";
import WorkspaceShell from "../components/workspace/WorkspaceShell";
import { usePartnerAuth } from "../context/PartnerAuthContext";
import {
  ApiError,
  activateMonitors,
  getEngagementDetail,
  launchEngagementRecheck,
  simulatePolicyDrift,
  streamEngagement,
  submitPartnerDecision,
} from "../lib/api";
import { safeExternalHref, verifyAuditChain, type AuditChainVerification } from "../lib/audit";
import type {
  ClaimInput,
  DetailResponse,
  EngagementStatus,
  FindingRecord,
  RegulatoryIntel,
  StepRecord,
} from "../types/kalki";

const TERMINAL_STATUSES = new Set<EngagementStatus>([
  "AWAITING_PARTNER_REVIEW",
  "PENDING_PARTNER_REVIEW",
  "DELIVERED",
  "APPROVED",
  "REJECTED",
  "RECHECK",
  "FAILED_GRACEFULLY",
]);

const DECISION_ELIGIBLE = new Set<EngagementStatus>([
  "AWAITING_PARTNER_REVIEW",
  "PENDING_PARTNER_REVIEW",
  "DELIVERED",
]);

const PIPELINE_STAGES = [
  { key: "INTAKE", num: "01", label: "INTAKE" },
  { key: "DISCOVERY", num: "02", label: "DISCOVERY" },
  { key: "EVIDENCE_COLLECTION", num: "03", label: "EVIDENCE" },
  { key: "CROSS_EXAMINATION", num: "04", label: "CROSS-EXAM" },
  { key: "REDLINE_DRAFTING", num: "05", label: "REDLINES" },
  { key: "PARTNER_GATE", num: "06", label: "PARTNER GATE" },
] as const;

type InspectorTab = "findings" | "trace" | "evidence" | "geo" | "audit";

function safeImageSrc(src: string | null | undefined, provenance?: string): string | null {
  if (!src) return null;
  if (src.startsWith("data:image/svg+xml;base64,") && provenance === "synthetic") {
    return src;
  }
  return safeExternalHref(src);
}

interface UnresolvedGap {
  control_id?: string;
  source_url?: string;
  reason?: string;
  leads?: { url?: string; title?: string; description?: string }[];
}

function shortHash(value: string | null | undefined): string {
  if (!value) return "—";
  if (value.length <= 16) return value;
  return `${value.slice(0, 8)}…${value.slice(-6)}`;
}

function stageIndexForStatus(status: EngagementStatus): number {
  if (status === "DRAFT" || status === "INTAKE" || status === "INVESTIGATING") return 0;
  if (status === "DISCOVERY") return 1;
  if (status === "EVIDENCE_COLLECTION") return 2;
  if (status === "CROSS_EXAMINATION") return 3;
  if (status === "REDLINE_DRAFTING") return 4;
  return 5;
}

function formatStatusDisplay(status: EngagementStatus, signed: boolean): string {
  if (status === "DELIVERED" && !signed) return "DELIVERED (UNSIGNED)";
  if (status === "APPROVED" && signed) return "APPROVED (SIGNED)";
  return status.replace(/_/g, " ");
}

function riskTierTone(score: number | null): string {
  if (score === null) return "";
  if (score >= 70) return "risk";
  if (score >= 30) return "gate";
  return "safe";
}

function findingStatusTone(status: FindingRecord["status"]): string {
  if (status === "VERIFIED") return "pill-emerald";
  if (status === "CONTRADICTED") return "pill-crimson";
  return "pill-amber";
}

function severityTone(sev: FindingRecord["severity"]): string {
  if (sev === "CRITICAL" || sev === "HIGH") return "pill-crimson";
  if (sev === "MEDIUM") return "pill-amber";
  return "pill-silver";
}

export default function EngagementDetail() {
  const { id } = useParams<{ id: string }>();
  const { partner, token, isAuthenticated, logout, openAuthModal } = usePartnerAuth();

  const [detail, setDetail] = useState<DetailResponse | null>(null);
  const [liveSteps, setLiveSteps] = useState<StepRecord[]>([]);
  const [liveStatus, setLiveStatus] = useState<EngagementStatus | null>(null);
  const [liveCreditsDelta, setLiveCreditsDelta] = useState(0);
  const [streamState, setStreamState] = useState<"idle" | "live" | "reconnecting">("idle");

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  const [activeTab, setActiveTab] = useState<InspectorTab>("findings");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [expandedEvidence, setExpandedEvidence] = useState<Record<string, boolean>>({});
  const [expandedStepPayload, setExpandedStepPayload] = useState<Record<string, boolean>>({});
  const [expandedAuditPayload, setExpandedAuditPayload] = useState<Record<string, boolean>>({});

  const [chainCheck, setChainCheck] = useState<AuditChainVerification>({ status: "empty" });

  // Partner Judgment Gate state
  const [rationale, setRationale] = useState("");
  const [partnerNotes, setPartnerNotes] = useState("");
  const [submittingDecision, setSubmittingDecision] = useState(false);
  const [decisionError, setDecisionError] = useState<string | null>(null);
  const [staleConflict, setStaleConflict] = useState(false);
  const [showRevokePanel, setShowRevokePanel] = useState(false);
  const [recheckReason, setRecheckReason] = useState("");
  const [showClaimsEditor, setShowClaimsEditor] = useState(false);
  const [editedClaims, setEditedClaims] = useState<ClaimInput[]>([]);
  const [launchingRecheck, setLaunchingRecheck] = useState(false);
  const [recheckError, setRecheckError] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<{ src: string; jurisdiction: string; url: string } | null>(null);
  const [activatingMonitors, setActivatingMonitors] = useState(false);
  const [simulatingDriftId, setSimulatingDriftId] = useState<string | null>(null);
  const [monitorError, setMonitorError] = useState<string | null>(null);

  const triggerRefresh = useCallback(() => {
    setRefreshTick((n) => n + 1);
  }, []);

  // Hydrate full detail record
  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    let active = true;
    setLoading(true);
    setError(null);

    getEngagementDetail(id, controller.signal)
      .then((data) => {
        if (!active) return;
        setDetail(data);
        setLiveSteps(data.steps);
        setLiveStatus(data.engagement.status);
        setLiveCreditsDelta(0);
        setStaleConflict(false);
        setEditedClaims(
          Array.isArray(data.engagement.questionnaire_json)
            ? data.engagement.questionnaire_json.map((c) => ({ ...c }))
            : []
        );
      })
      .catch((err) => {
        if (!active || (err instanceof Error && err.name === "AbortError")) return;
        setError(err instanceof ApiError ? err.message : "Failed to load engagement record.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [id, refreshTick]);

  // Verify audit chain client-side whenever audit_logs update
  useEffect(() => {
    if (!detail) return;
    let active = true;
    verifyAuditChain(detail.audit_logs, detail.engagement.audit_head).then((result) => {
      if (active) setChainCheck(result);
    });
    return () => {
      active = false;
    };
  }, [detail]);

  // Durable SSE stream while engagement status is non-terminal
  const hydratedStatus = detail?.engagement.status;
  useEffect(() => {
    if (!id || !hydratedStatus || TERMINAL_STATUSES.has(hydratedStatus)) {
      setStreamState("idle");
      return;
    }

    const es = streamEngagement(id);
    let closed = false;
    setStreamState("live");

    es.onopen = () => {
      if (!closed) setStreamState("live");
    };

    const onAgentStep = (event: MessageEvent<string>) => {
      if (closed) return;
      try {
        const parsed = JSON.parse(event.data) as StepRecord;
        setStreamState("live");
        setLiveSteps((prev) => {
          if (prev.some((s) => s.sequence === parsed.sequence)) return prev;
          return [...prev, parsed].sort((a, b) => a.sequence - b.sequence);
        });
        if (parsed.credits_delta > 0) {
          setLiveCreditsDelta((prev) => prev + parsed.credits_delta);
        }
        if (
          parsed.stage === "INTAKE" ||
          parsed.stage === "DISCOVERY" ||
          parsed.stage === "EVIDENCE_COLLECTION" ||
          parsed.stage === "CROSS_EXAMINATION" ||
          parsed.stage === "REDLINE_DRAFTING"
        ) {
          setLiveStatus(parsed.stage);
        }

        if (
          parsed.event_type === "terminal" ||
          TERMINAL_STATUSES.has(parsed.stage as EngagementStatus)
        ) {
          closed = true;
          es.close();
          setStreamState("idle");
          setRefreshTick((n) => n + 1);
        }
      } catch {
        // Ignore malformed SSE frame safely.
      }
    };

    es.addEventListener("agent_step", onAgentStep as EventListener);
    es.onerror = () => {
      if (!closed) {
        setStreamState("reconnecting");
      }
    };

    return () => {
      closed = true;
      es.removeEventListener("agent_step", onAgentStep as EventListener);
      es.close();
    };
  }, [id, hydratedStatus]);

  const engagement = detail?.engagement;
  const effectiveStatus: EngagementStatus = liveStatus ?? engagement?.status ?? "DRAFT";
  const effectiveData = (engagement?.data ?? {}) as Record<string, unknown>;
  const isSigned = effectiveData.signed === true;
  const isSynthetic = effectiveData.synthetic === true;
  const unresolvedGaps = useMemo(
    () => (Array.isArray(effectiveData.unresolved) ? (effectiveData.unresolved as UnresolvedGap[]) : []),
    [effectiveData.unresolved]
  );

  const hasInjectionQuarantine = useMemo(() => {
    if (!detail) return false;
    return (
      detail.evidence.some((e) => e.injection_detected) ||
      detail.findings.some((f) => f.control_id === "EVIDENCE-INTEGRITY")
    );
  }, [detail]);

  const orderedAuditLogs = useMemo(() => {
    if (!detail) return [];
    return [...detail.audit_logs].sort((a, b) => {
      const t = a.created_at.localeCompare(b.created_at);
      return t !== 0 ? t : a.id.localeCompare(b.id);
    });
  }, [detail]);

  const latestGate = useMemo(() => {
    if (!detail || detail.approval_gates.length === 0) return null;
    return detail.approval_gates[detail.approval_gates.length - 1];
  }, [detail]);

  const { activeFindings, supersededFindings } = useMemo(() => {
    if (!detail || !engagement) {
      return { activeFindings: [] as FindingRecord[], supersededFindings: [] as FindingRecord[] };
    }
    const current: FindingRecord[] = [];
    const older: FindingRecord[] = [];
    for (const f of detail.findings) {
      const rawVer = f.data?.engagement_version;
      const ver = typeof rawVer === "number" ? rawVer : 1;
      if (ver < engagement.version) {
        older.push(f);
      } else {
        current.push(f);
      }
    }
    return { activeFindings: current, supersededFindings: older };
  }, [detail, engagement]);

  async function copyHash(key: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((curr) => (curr === key ? null : curr)), 1600);
    } catch {
      // Clipboard unavailable in restricted browser context.
    }
  }

  async function handleDecision(decision: "APPROVED" | "REJECTED" | "RECHECK") {
    if (!id || !detail || !engagement) return;
    setDecisionError(null);
    setStaleConflict(false);

    if (!isAuthenticated || !token) {
      openAuthModal();
      return;
    }

    const cleanedRationale = rationale.trim();
    if (cleanedRationale.length < 5) {
      setDecisionError("Provide a clear decision rationale (minimum 5 characters).");
      return;
    }

    setSubmittingDecision(true);
    try {
      await submitPartnerDecision(
        id,
        {
          decision,
          rationale: cleanedRationale,
          reviewed_version: engagement.version,
          evidence_version: detail.current_evidence_version,
          partner_notes: partnerNotes.trim() || null,
        },
        token
      );
      setRationale("");
      setPartnerNotes("");
      setShowRevokePanel(false);
      triggerRefresh();
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 401) {
          logout();
          openAuthModal();
          setDecisionError("Your Partner session expired. Please sign in again.");
        } else if (err.status === 409) {
          setStaleConflict(true);
          setDecisionError(
            "Evidence or review version changed on the server. Refresh to inspect the latest record before deciding."
          );
        } else {
          setDecisionError(err.message);
        }
      } else {
        setDecisionError("Unable to submit decision. Check backend connectivity.");
      }
    } finally {
      setSubmittingDecision(false);
    }
  }

  async function handleLaunchRecheck() {
    if (!id || !engagement) return;
    setRecheckError(null);

    if (!isAuthenticated || !token) {
      openAuthModal();
      return;
    }

    const cleanedReason = recheckReason.trim();
    if (cleanedReason.length < 5) {
      setRecheckError("Provide a recheck reason (minimum 5 characters).");
      return;
    }

    let questionnairePayload: ClaimInput[] | null = null;
    if (showClaimsEditor && editedClaims.length > 0) {
      const cleaned = editedClaims.map((c) => ({
        control_id: c.control_id.trim(),
        text: c.text.trim(),
        source_url: c.source_url.trim(),
      }));
      if (cleaned.some((c) => !c.control_id || !c.text || !c.source_url)) {
        setRecheckError("Every edited claim must include control ID, text, and source URL.");
        return;
      }
      if (new Set(cleaned.map((c) => c.control_id)).size !== cleaned.length) {
        setRecheckError("Control IDs must remain unique.");
        return;
      }
      questionnairePayload = cleaned;
    }

    setLaunchingRecheck(true);
    try {
      await launchEngagementRecheck(
        id,
        {
          recheck_reason: cleanedReason,
          questionnaire: questionnairePayload,
        },
        token
      );
      setRecheckReason("");
      setShowClaimsEditor(false);
      setLiveStatus("DRAFT");
      setActiveTab("trace");
      triggerRefresh();
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 401) {
          logout();
          openAuthModal();
          setRecheckError("Your Partner session expired. Please sign in again.");
        } else {
          setRecheckError(err.message);
        }
      } else {
        setRecheckError("Failed to launch version recheck. Check backend connectivity.");
      }
    } finally {
      setLaunchingRecheck(false);
    }
  }

  async function handleActivateMonitors() {
    if (!id) return;
    setMonitorError(null);
    if (!isAuthenticated || !token) {
      openAuthModal();
      return;
    }
    setActivatingMonitors(true);
    try {
      await activateMonitors(id, token, "daily");
      triggerRefresh();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        logout();
        openAuthModal();
      } else {
        setMonitorError(err instanceof ApiError ? err.message : "Failed to activate Drift Sentinel.");
      }
    } finally {
      setActivatingMonitors(false);
    }
  }

  async function handleSimulateDrift(monitorId: string) {
    if (!id) return;
    setMonitorError(null);
    if (!isAuthenticated || !token) {
      openAuthModal();
      return;
    }
    setSimulatingDriftId(monitorId);
    try {
      await simulatePolicyDrift(
        id,
        monitorId,
        token,
        "Simulated live drift: vendor silently altered retention and cross-border subprocessor clause after Partner sign-off."
      );
      triggerRefresh();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        logout();
        openAuthModal();
      } else {
        setMonitorError(err instanceof ApiError ? err.message : "Failed to simulate policy drift.");
      }
    } finally {
      setSimulatingDriftId(null);
    }
  }

  function renderFindingCard(finding: FindingRecord) {
    const webCite = finding.citations[0] ?? {};
    const qCite = finding.citations.find((c) =>
      String(c.evidence_id ?? "").startsWith("questionnaire:")
    );
    const contentSha = String(webCite.content_sha256 ?? "");
    const cacheSha = String(webCite.cache_key_sha256 ?? "");
    const retrievedAt = String(webCite.retrieved_at ?? "");
    const rationaleNote =
      typeof finding.data?.rationale === "string" ? finding.data.rationale : null;
    const citeHref = safeExternalHref(finding.source_url);
    const findingVer =
      typeof finding.data?.engagement_version === "number" ? finding.data.engagement_version : 1;

    return (
      <article key={finding.id} className="finding-card">
        <header className="finding-card-header">
          <div className="finding-id-group">
            <code className="code-chip">{finding.control_id ?? "UNSPECIFIED"}</code>
            <span className={`status-pill ${findingStatusTone(finding.status)}`}>
              {finding.status ?? "UNVERIFIED"}
            </span>
            <span className={`status-pill ${severityTone(finding.severity)}`}>
              {finding.severity}
            </span>
            <span className="framework-badge telemetry">v{findingVer}</span>
          </div>
          <div className="finding-meta-right telemetry">
            {finding.confidence !== null && (
              <span>{Math.round(finding.confidence * 100)}% CONFIDENCE</span>
            )}
            <span>GATE: {finding.partner_status ?? "PENDING"}</span>
          </div>
        </header>

        <div className="finding-comparison-grid">
          <div className="finding-pane">
            <span className="micro">VENDOR QUESTIONNAIRE CLAIM</span>
            <blockquote>{finding.claim_text ?? "No claim text recorded."}</blockquote>
            {qCite && (
              <span className="micro pane-footnote">
                Source: {String(qCite.source_url ?? "Questionnaire")}
              </span>
            )}
          </div>

          <div
            className={`finding-pane ${
              finding.status === "CONTRADICTED" || finding.control_id === "EVIDENCE-INTEGRITY"
                ? "pane-risk"
                : finding.status === "VERIFIED"
                  ? "pane-safe"
                  : ""
            }`}
          >
            <span className="micro">VERBATIM WEB EVIDENCE</span>
            <blockquote>{finding.verbatim_quote ?? "No verbatim excerpt recorded."}</blockquote>
            <div className="citation-meta-list">
              <div>
                <span className="micro">SOURCE URL</span>
                {citeHref ? (
                  <a href={citeHref} target="_blank" rel="noopener noreferrer" className="text-link">
                    <code>{finding.source_url}</code>
                  </a>
                ) : (
                  <code>{finding.source_url ?? "N/A"}</code>
                )}
              </div>
              {retrievedAt && (
                <div>
                  <span className="micro">RETRIEVED AT</span>
                  <code className="telemetry">{retrievedAt}</code>
                </div>
              )}
              {contentSha && (
                <div className="hash-copy-row">
                  <span className="micro">CONTENT SHA-256</span>
                  <code className="telemetry">{shortHash(contentSha)}</code>
                  <button
                    type="button"
                    className="copy-mini-btn"
                    onClick={() => copyHash(`c-${finding.id}`, contentSha)}
                  >
                    {copiedKey === `c-${finding.id}` ? <Check size={12} /> : <Copy size={12} />}
                    <span>{copiedKey === `c-${finding.id}` ? "Copied" : "Copy"}</span>
                  </button>
                </div>
              )}
              {cacheSha && (
                <div className="hash-copy-row">
                  <span className="micro">CACHE KEY SHA-256</span>
                  <code className="telemetry">{shortHash(cacheSha)}</code>
                  <button
                    type="button"
                    className="copy-mini-btn"
                    onClick={() => copyHash(`k-${finding.id}`, cacheSha)}
                  >
                    {copiedKey === `k-${finding.id}` ? <Check size={12} /> : <Copy size={12} />}
                    <span>{copiedKey === `k-${finding.id}` ? "Copied" : "Copy"}</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {rationaleNote && (
          <p className="finding-rationale">
            <strong>Assessment rationale:</strong> {rationaleNote}
          </p>
        )}

        {finding.redline_original && finding.redline_proposed && (
          <div className="finding-redline">
            <span className="micro">DRAFT REMEDIATION • REQUIRES PARTNER APPROVAL</span>
            <p className="redline-del">
              <del>{finding.redline_original}</del>
            </p>
            <p className="redline-ins">
              <ins>{finding.redline_proposed}</ins>
            </p>
          </div>
        )}
      </article>
    );
  }

  const targetHref = safeExternalHref(engagement?.target_url);
  const displayedCredits = (engagement?.credits_used ?? 0) + liveCreditsDelta;
  const activeStageIdx = stageIndexForStatus(effectiveStatus);
  const regionalEvidence = (detail?.evidence ?? []).filter((ev) =>
    ["IN", "GB", "US"].includes(ev.jurisdiction ?? "")
  );
  const geoFinding = activeFindings.find((f) => f.control_id === "GEO-CLOAKING");
  const regulatoryIntel = (effectiveData.regulatory_intel as RegulatoryIntel | undefined) ?? null;
  const autoRevoked = Boolean(effectiveData.auto_revoked);
  const monitors = detail?.monitors ?? [];

  return (
    <WorkspaceShell breadcrumb="KALKI LLP / ENGAGEMENT INSPECTION" onRefresh={triggerRefresh}>
      <div className="back-link-row">
        <Link to="/desk" className="text-link">
          <ArrowLeft size={14} />
          <span>Command Center</span>
        </Link>
      </div>

      {loading && !detail ? (
        <div className="queue-state-box" role="status">
          <div className="skeleton-line wide" />
          <div className="skeleton-line" />
          <p className="micro">Loading forensic investigation record…</p>
        </div>
      ) : error && !detail ? (
        <div className="queue-state-box" role="alert">
          <ShieldAlert size={20} className="risk" />
          <h3>Unable to Load Engagement</h3>
          <p>{error}</p>
          <button type="button" className="button small" onClick={triggerRefresh}>
            <RefreshCw size={14} />
            <span>Retry</span>
          </button>
        </div>
      ) : detail && engagement ? (
        <>
          <header className="desk-heading detail-heading">
            <div>
              <div className="detail-badges">
                <span className="telemetry code-chip">{engagement.code ?? engagement.id}</span>
                {engagement.framework && (
                  <span className="framework-badge">{engagement.framework}</span>
                )}
                {isSynthetic && <span className="synthetic-badge">SYNTHETIC</span>}
                {streamState === "live" && (
                  <span className="stream-pill stream-live">
                    <span className="stream-dot" aria-hidden="true" />
                    LIVE STREAM
                  </span>
                )}
                {streamState === "reconnecting" && (
                  <span className="stream-pill stream-reconnecting">Reconnecting stream…</span>
                )}
              </div>

              <h1>{engagement.vendor_name ?? "Vendor Engagement"}</h1>

              <p className="detail-target-row">
                {targetHref ? (
                  <a href={targetHref} target="_blank" rel="noopener noreferrer" className="text-link">
                    <span>{engagement.target_url}</span>
                  </a>
                ) : (
                  <span>{engagement.target_url ?? "Target URL unavailable"}</span>
                )}
              </p>
            </div>

            <div className="detail-header-actions">
              <Link to={`/engagements/${engagement.id}/dossier`} className="button">
                <FileText size={15} />
                <span>View Compliance Dossier</span>
                <span
                  className={`dossier-btn-tag ${
                    engagement.status === "APPROVED" && isSigned ? "pill-emerald" : "pill-amber"
                  }`}
                >
                  {engagement.status === "APPROVED" && isSigned ? "SIGNED" : "UNSIGNED PREVIEW"}
                </span>
                <ArrowRight size={15} />
              </Link>
            </div>
          </header>

          <section className="desk-metrics-4" aria-label="Engagement telemetry">
            <div className="metric-card">
              <span className="metric-label">Status</span>
              <strong
                className={
                  effectiveStatus === "APPROVED" && isSigned
                    ? "safe"
                    : effectiveStatus.includes("PARTNER_REVIEW") || effectiveStatus === "DELIVERED"
                      ? "gate"
                      : effectiveStatus === "REJECTED" || effectiveStatus === "FAILED_GRACEFULLY"
                        ? "risk"
                        : ""
                }
              >
                {formatStatusDisplay(effectiveStatus, isSigned)}
              </strong>
              <small>
                {effectiveStatus === "DELIVERED" && !isSigned
                  ? "Low-risk findings cleared; Partner sign-off still required"
                  : "Persisted workflow state"}
              </small>
            </div>

            <div className="metric-card">
              <span className="metric-label">Risk Score</span>
              <strong className={riskTierTone(engagement.risk_score)}>
                {engagement.risk_score !== null ? `${engagement.risk_score} / 100` : "—"}
              </strong>
              <small>Deterministic severity assessment</small>
            </div>

            <div className="metric-card">
              <span className="metric-label">Credits Reserved</span>
              <strong>{displayedCredits} CR</strong>
              <small>Uncapped Olostep ledger</small>
            </div>

            <div className="metric-card">
              <span className="metric-label">Review Version</span>
              <strong>v{engagement.version}</strong>
              <small className="telemetry" title={detail.current_evidence_version}>
                SHA {shortHash(detail.current_evidence_version)}
              </small>
            </div>
          </section>

          {/* 6-Stage Horizontal Pipeline Stepper */}
          <nav className="pipeline-stepper" aria-label="Investigation pipeline progress">
            {PIPELINE_STAGES.map((stage, idx) => {
              const isTerminalStage = idx === 5;
              const isCompleted = idx < activeStageIdx || (isTerminalStage && effectiveStatus === "APPROVED" && isSigned);
              const isPausedGate =
                isTerminalStage &&
                (effectiveStatus === "AWAITING_PARTNER_REVIEW" ||
                  effectiveStatus === "PENDING_PARTNER_REVIEW" ||
                  effectiveStatus === "DELIVERED" ||
                  effectiveStatus === "RECHECK");
              const isFailed =
                isTerminalStage &&
                (effectiveStatus === "REJECTED" || effectiveStatus === "FAILED_GRACEFULLY");
              const isActive = idx === activeStageIdx && !isCompleted && !isPausedGate && !isFailed;

              return (
                <div
                  key={stage.key}
                  className={`stepper-node ${isCompleted ? "is-done" : ""} ${
                    isActive ? "is-active" : ""
                  } ${isPausedGate ? "is-paused" : ""} ${isFailed ? "is-failed" : ""}`}
                >
                  <span className="micro">{stage.num}</span>
                  <strong>{stage.label}</strong>
                </div>
              );
            })}
          </nav>

          {/* Security Quarantine Alert Banner */}
          {hasInjectionQuarantine && (
            <div className="quarantine-banner" role="alert">
              <ShieldAlert size={20} />
              <div>
                <strong>SOURCE PROMPT-INJECTION QUARANTINED</strong>
                <p>
                  Hostile embedded instructions were detected in scraped web content, isolated inside{" "}
                  <code>&lt;UNTRUSTED_WEB_EVIDENCE&gt;</code>, preserved verbatim for forensic
                  audit inspection, excluded from model cross-examination authority, and escalated to
                  CRITICAL Partner review.
                </p>
              </div>
            </div>
          )}

          {/* Auto-Revocation Alert Banner */}
          {autoRevoked && (
            <div className="quarantine-banner drift-revoked-banner" role="alert">
              <Radar size={20} />
              <div>
                <strong>PRIOR APPROVAL AUTO-REVOKED BY DRIFT SENTINEL</strong>
                <p>
                  {String(
                    effectiveData.auto_revoke_reason ??
                      "Continuous policy monitoring detected a material modification after Partner sign-off."
                  )}{" "}
                  (Revoked at {String(effectiveData.revoked_at ?? engagement.updated_at)})
                </p>
              </div>
            </div>
          )}

          {/* Main Forensic Grid: Left 5-Tab Workbench + Right Partner Judgment Gate */}
          <div className="detail-workbench-grid">
            <section className="forensic-column" aria-label="Forensic inspection workbench">
              <div className="inspector-tabs detail-tabs" role="tablist">
                {(
                  [
                    ["findings", `Findings & Redlines (${activeFindings.length})`],
                    ["trace", `Live Trace (${liveSteps.length})`],
                    ["evidence", `Evidence Locker (${detail.evidence.length})`],
                    ["geo", `Geo-Cloaking & Proof (${regionalEvidence.length})`],
                    ["audit", `Audit Chain (${orderedAuditLogs.length})`],
                  ] as const
                ).map(([tabKey, label]) => (
                  <button
                    key={tabKey}
                    type="button"
                    role="tab"
                    aria-selected={activeTab === tabKey}
                    className={activeTab === tabKey ? "chosen" : ""}
                    onClick={() => setActiveTab(tabKey)}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {activeTab === "findings" && (
                <div className="tab-panel-stack" role="tabpanel" aria-label="Findings and redlines">
                  {regulatoryIntel && regulatoryIntel.answer && (
                    <section className="intel-card" aria-label="Structured regulatory intelligence">
                      <header className="intel-card-head">
                        <div className="intel-title-row">
                          <Zap size={15} className="accent-ink" />
                          <strong>Structured Regulatory Intelligence</strong>
                          <span className="framework-badge">/v1/answers</span>
                        </div>
                        <span className="micro telemetry">
                          {(regulatoryIntel.provenance ?? "olostep").toUpperCase()}
                        </span>
                      </header>
                      <pre className="safe-pre">
                        {typeof regulatoryIntel.answer === "string"
                          ? regulatoryIntel.answer
                          : JSON.stringify(regulatoryIntel.answer, null, 2)}
                      </pre>
                      {Array.isArray(regulatoryIntel.sources) && regulatoryIntel.sources.length > 0 && (
                        <div className="intel-sources">
                          <span className="micro">SOURCES:</span>
                          {regulatoryIntel.sources.map((src) => {
                            const href = safeExternalHref(src);
                            return href ? (
                              <a
                                key={src}
                                href={href}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-link"
                              >
                                <code>{src}</code>
                              </a>
                            ) : (
                              <code key={src}>{src}</code>
                            );
                          })}
                        </div>
                      )}
                    </section>
                  )}

                  {activeFindings.length === 0 ? (
                    <div className="queue-state-box">
                      <p>
                        {TERMINAL_STATUSES.has(effectiveStatus)
                          ? "No accepted findings were recorded for the active version. Inspect unresolved evidence gaps below."
                          : "Cross-examination is running. Cited findings will appear once verified against original evidence."}
                      </p>
                    </div>
                  ) : (
                    activeFindings.map(renderFindingCard)
                  )}

                  {supersededFindings.length > 0 && (
                    <details className="superseded-panel">
                      <summary>
                        <span>
                          Superseded Prior-Version Findings ({supersededFindings.length})
                        </span>
                        <span className="micro">IMMUTABLE HISTORICAL RECORD</span>
                      </summary>
                      <div className="tab-panel-stack superseded-list">
                        {supersededFindings.map(renderFindingCard)}
                      </div>
                    </details>
                  )}

                  {/* Unresolved Evidence Gaps Panel */}
                  {unresolvedGaps.length > 0 && (
                    <section className="gaps-panel" aria-label="Unresolved evidence gaps">
                      <header className="gaps-header">
                        <AlertTriangle size={16} className="gate" />
                        <div>
                          <strong>Unresolved Evidence Gaps ({unresolvedGaps.length})</strong>
                          <span className="micro">UNRESOLVED / REQUIRES CORROBORATION</span>
                        </div>
                      </header>
                      <ul className="gaps-list">
                        {unresolvedGaps.map((gap, index) => (
                          <li key={`${gap.control_id ?? gap.source_url ?? "gap"}-${index}`}>
                            <div className="gap-row-top">
                              {gap.control_id && <code className="code-chip">{gap.control_id}</code>}
                              {gap.source_url && <code>{gap.source_url}</code>}
                            </div>
                            <p>{gap.reason ?? "Evidence missing or uncorroborated."}</p>
                            {Array.isArray(gap.leads) && gap.leads.length > 0 && (
                              <ul className="leads-sublist">
                                {gap.leads.map((lead, lIdx) => {
                                  const leadHref = safeExternalHref(lead.url);
                                  return (
                                    <li key={lIdx}>
                                      {leadHref ? (
                                        <a href={leadHref} target="_blank" rel="noopener noreferrer">
                                          {lead.title || lead.url}
                                        </a>
                                      ) : (
                                        <span>{lead.title || lead.url}</span>
                                      )}
                                      {lead.description && <small>{lead.description}</small>}
                                    </li>
                                  );
                                })}
                              </ul>
                            )}
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}
                </div>
              )}

              {activeTab === "trace" && (
                <div className="tab-panel-stack" role="tabpanel" aria-label="Live trace">
                  {liveSteps.length === 0 ? (
                    <div className="queue-state-box">
                      <p>No execution steps recorded yet.</p>
                    </div>
                  ) : (
                    <ol className="trace-log-list">
                      {liveSteps.map((step) => {
                        const isSec = step.event_type === "security_alert";
                        const isTerm = step.event_type === "terminal";
                        const expanded = Boolean(expandedStepPayload[step.id]);
                        return (
                          <li key={step.id} className="trace-log-item">
                            <div className="trace-log-row">
                              <span className="telemetry trace-seq">#{step.sequence}</span>
                              <span className="telemetry trace-stage">{step.stage}</span>
                              <span
                                className={`status-pill ${
                                  isSec
                                    ? "pill-crimson"
                                    : isTerm
                                      ? "pill-amber"
                                      : "pill-silver"
                                }`}
                              >
                                {step.event_type}
                              </span>
                              <span className="trace-msg">{step.message}</span>
                              {step.credits_delta > 0 && (
                                <span className="telemetry gate">+{step.credits_delta} cr</span>
                              )}
                              <time className="telemetry muted-cell">
                                {new Date(step.created_at).toLocaleTimeString()}
                              </time>
                            </div>
                            {step.payload_json && Object.keys(step.payload_json).length > 0 && (
                              <div className="expand-payload">
                                <button
                                  type="button"
                                  className="copy-mini-btn"
                                  onClick={() =>
                                    setExpandedStepPayload((p) => ({ ...p, [step.id]: !expanded }))
                                  }
                                >
                                  <ChevronDown
                                    size={12}
                                    className={expanded ? "chevron-open" : ""}
                                  />
                                  <span>{expanded ? "Hide Payload" : "Inspect Payload"}</span>
                                </button>
                                {expanded && (
                                  <pre className="safe-pre">
                                    {JSON.stringify(step.payload_json, null, 2)}
                                  </pre>
                                )}
                              </div>
                            )}
                          </li>
                        );
                      })}
                    </ol>
                  )}
                </div>
              )}

              {activeTab === "evidence" && (
                <div className="tab-panel-stack" role="tabpanel" aria-label="Evidence locker">
                  {detail.evidence.length === 0 ? (
                    <div className="queue-state-box">
                      <p>No immutable web evidence snapshots stored yet.</p>
                    </div>
                  ) : (
                    detail.evidence.map((ev) => {
                      const expanded = Boolean(expandedEvidence[ev.id]);
                      const evHref = safeExternalHref(ev.source_url);
                      return (
                        <article key={ev.id} className="evidence-locker-card">
                          <header className="evidence-locker-head">
                            <div>
                              {evHref ? (
                                <a
                                  href={evHref}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-link"
                                >
                                  <code>{ev.source_url}</code>
                                </a>
                              ) : (
                                <code>{ev.source_url}</code>
                              )}
                              <div className="evidence-badges">
                                <span className="framework-badge">{ev.page_type}</span>
                                {ev.jurisdiction && (
                                  <span className="status-pill pill-sky">{ev.jurisdiction} PROXY</span>
                                )}
                                <span className="framework-badge">{ev.provenance}</span>
                                <span className={`status-pill ${ev.cache_hit ? "pill-emerald" : "pill-amber"}`}>
                                  {ev.cache_hit ? "CACHE HIT • 0 CR" : "LIVE FETCH"}
                                </span>
                                {ev.injection_detected && (
                                  <span className="status-pill pill-crimson">QUARANTINED</span>
                                )}
                              </div>
                            </div>
                            <span className="micro telemetry">{ev.retrieved_at}</span>
                          </header>

                          <div className="evidence-hashes telemetry">
                            <span>CONTENT SHA-256: {ev.content_sha256}</span>
                          </div>

                          <button
                            type="button"
                            className="subtle-button"
                            onClick={() =>
                              setExpandedEvidence((prev) => ({ ...prev, [ev.id]: !expanded }))
                            }
                          >
                            <ChevronDown size={14} className={expanded ? "chevron-open" : ""} />
                            <span>
                              {expanded ? "Hide Stored Original Content" : "View Stored Original Content"}
                            </span>
                          </button>

                          {expanded && <pre className="safe-pre">{ev.markdown_content}</pre>}
                        </article>
                      );
                    })
                  )}
                </div>
              )}

              {activeTab === "geo" && (
                <div className="tab-panel-stack" role="tabpanel" aria-label="Geo-Cloaking and visual proof">
                  {geoFinding && (
                    <div className="quarantine-banner" role="alert">
                      <Globe size={18} />
                      <div>
                        <strong>CRITICAL GEO-CLOAKING CONTRADICTION DETECTED</strong>
                        <p>{String((geoFinding.data as { rationale?: string } | null)?.rationale ?? geoFinding.claim_text)}</p>
                      </div>
                    </div>
                  )}

                  {regionalEvidence.length === 0 ? (
                    <div className="queue-state-box">
                      <p>
                        No regional proxy captures recorded for this engagement. Enable{" "}
                        <strong>Geo-Cloaking Sweep</strong> on intake or launch the{" "}
                        <code>GlobalCloud AI</code> preset to compare IN, GB, and US views side by
                        side.
                      </p>
                    </div>
                  ) : (
                    <div className="geo-compare-grid">
                      {regionalEvidence.map((ev) => {
                        const imgSrc = safeImageSrc(ev.screenshot_url, ev.provenance);
                        const jurLabel = ev.jurisdiction ?? "GLOBAL";
                        return (
                          <article key={ev.id} className="geo-region-card">
                            <header className="geo-region-head">
                              <span className="status-pill pill-sky">{jurLabel} JURISDICTION</span>
                              <span className="micro telemetry">{ev.provenance.toUpperCase()}</span>
                            </header>
                            <code className="geo-url-code">{ev.source_url}</code>
                            {imgSrc ? (
                              <button
                                type="button"
                                className="geo-shot-trigger"
                                onClick={() =>
                                  setLightbox({
                                    src: imgSrc,
                                    jurisdiction: jurLabel,
                                    url: ev.source_url,
                                  })
                                }
                              >
                                <img
                                  src={imgSrc}
                                  alt={`${jurLabel} captured policy proof`}
                                  className="geo-shot-img"
                                />
                                <span className="geo-shot-overlay">
                                  <Eye size={13} />
                                  <span>Inspect Full Screenshot</span>
                                </span>
                              </button>
                            ) : (
                              <div className="geo-no-shot micro">NO SCREENSHOT CAPTURED</div>
                            )}
                            <pre className="safe-pre geo-pre">{ev.markdown_content}</pre>
                          </article>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {activeTab === "audit" && (
                <div className="tab-panel-stack" role="tabpanel" aria-label="Audit chain">
                  <div
                    className={`chain-status-banner ${
                      chainCheck.status === "verified"
                        ? "chain-ok"
                        : chainCheck.status === "mismatch"
                          ? "chain-bad"
                          : ""
                    }`}
                  >
                    {chainCheck.status === "verified" ? (
                      <>
                        <ShieldCheck size={16} className="safe" />
                        <span>
                          CRYPTOGRAPHICALLY VERIFIED • {chainCheck.checkedCount ?? orderedAuditLogs.length}{" "}
                          ENTRIES (
                          {chainCheck.mode === "webcrypto-sha256"
                            ? "WEB CRYPTO SHA-256"
                            : "HASH LINKAGE"}
                          )
                        </span>
                      </>
                    ) : chainCheck.status === "mismatch" ? (
                      <>
                        <ShieldAlert size={16} className="risk" />
                        <span>CHAIN MISMATCH: {chainCheck.reason}</span>
                      </>
                    ) : (
                      <span className="micro">NO AUDIT ENTRIES RECORDED</span>
                    )}
                  </div>

                  <ol className="audit-chain-list">
                    {orderedAuditLogs.map((log, idx) => {
                      const expanded = Boolean(expandedAuditPayload[log.id]);
                      return (
                        <li key={log.id} className="audit-chain-item">
                          <div className="audit-chain-top">
                            <span className="telemetry">#{idx + 1}</span>
                            <strong>{log.actor ?? "system"}</strong>
                            <span className="framework-badge">{log.action ?? "event"}</span>
                            <time className="telemetry muted-cell">{log.created_at}</time>
                          </div>
                          <div className="audit-chain-hashes telemetry">
                            <span>
                              {shortHash(log.prev_hash)} → {shortHash(log.entry_hash)}
                            </span>
                            <button
                              type="button"
                              className="copy-mini-btn"
                              onClick={() =>
                                setExpandedAuditPayload((p) => ({ ...p, [log.id]: !expanded }))
                              }
                            >
                              <ChevronDown size={12} className={expanded ? "chevron-open" : ""} />
                              <span>{expanded ? "Hide Event" : "Inspect Event"}</span>
                            </button>
                          </div>
                          {expanded && (
                            <pre className="safe-pre">{JSON.stringify(log.event, null, 2)}</pre>
                          )}
                        </li>
                      );
                    })}
                  </ol>
                </div>
              )}
            </section>

            {/* Right Authority Column: Managing Partner Judgment Gate */}
            <aside className="partner-gate-column" aria-label="Managing Partner Judgment Gate">
              <div className="gate-panel-card">
                <div className="gate-panel-top">
                  <span className="micro">MANAGING PARTNER JUDGMENT GATE</span>
                  {effectiveStatus === "APPROVED" && isSigned ? (
                    <span className="status-pill pill-emerald">APPROVED &amp; SIGNED</span>
                  ) : DECISION_ELIGIBLE.has(effectiveStatus) ? (
                    <span className="status-pill pill-amber">HUMAN AUTHORITY REQUIRED</span>
                  ) : effectiveStatus === "FAILED_GRACEFULLY" ? (
                    <span className="status-pill pill-crimson">RELEASE BLOCKED</span>
                  ) : (
                    <span className="status-pill pill-silver">{effectiveStatus.replace(/_/g, " ")}</span>
                  )}
                </div>

                {!TERMINAL_STATUSES.has(effectiveStatus) ? (
                  <div className="gate-state-body">
                    <Lock size={18} className="muted-cell" />
                    <h3>Investigation in Progress</h3>
                    <p>
                      Autonomous investigation is still running. The Partner Judgment Gate unlocks
                      automatically once evidence verification completes.
                    </p>
                  </div>
                ) : effectiveStatus === "FAILED_GRACEFULLY" ? (
                  <div className="gate-state-body">
                    <XCircle size={18} className="risk" />
                    <h3>Investigation Incomplete</h3>
                    <p>
                      This engagement ended with {unresolvedGaps.length} unresolved evidence gap(s)
                      and cannot be approved for signed release.
                    </p>
                    <Link to="/desk/new" className="button small">
                      <span>Commission Fresh Audit</span>
                    </Link>
                  </div>
                ) : DECISION_ELIGIBLE.has(effectiveStatus) ? (
                  <div className="gate-decision-body">
                    <h3>Review &amp; Record Decision</h3>
                    <p>
                      Every release requires explicit exact-version sign-off from an authenticated
                      Managing Partner.
                    </p>

                    <div className="binding-box telemetry">
                      <div>
                        <span>Target Version</span>
                        <strong>v{engagement.version}</strong>
                      </div>
                      <div>
                        <span>Evidence SHA-256</span>
                        <strong title={detail.current_evidence_version}>
                          {shortHash(detail.current_evidence_version)}
                        </strong>
                      </div>
                    </div>

                    {!isAuthenticated ? (
                      <div className="gate-signin-box">
                        <p>
                          AI agents cannot self-approve findings or manufacture a Partner signature.
                          Sign in as Managing Partner to record a binding decision.
                        </p>
                        <button type="button" className="button" onClick={openAuthModal}>
                          <Lock size={15} />
                          <span>Sign In as Managing Partner</span>
                        </button>
                      </div>
                    ) : (
                      <div className="gate-form">
                        <div className="signing-as-row">
                          <UserCheck size={15} className="safe" />
                          <span>
                            Signing as <strong>{partner?.name}</strong> ({partner?.email})
                          </span>
                        </div>

                        <div className="form-field">
                          <label htmlFor="decision-rationale">DECISION RATIONALE (REQUIRED)</label>
                          <textarea
                            id="decision-rationale"
                            rows={3}
                            maxLength={4000}
                            placeholder="Document why you approve, reject, or require a recheck of this exact evidence version..."
                            value={rationale}
                            onChange={(e) => setRationale(e.target.value)}
                          />
                        </div>

                        <div className="form-field">
                          <label htmlFor="decision-notes">PARTNER NOTES (OPTIONAL)</label>
                          <textarea
                            id="decision-notes"
                            rows={2}
                            maxLength={4000}
                            placeholder="Optional remediation conditions or follow-up notes..."
                            value={partnerNotes}
                            onChange={(e) => setPartnerNotes(e.target.value)}
                          />
                        </div>

                        {decisionError && (
                          <div
                            className={staleConflict ? "warning-banner" : "form-error-banner"}
                            role="alert"
                          >
                            <AlertTriangle size={15} />
                            <div>
                              <span>{decisionError}</span>
                              {staleConflict && (
                                <button
                                  type="button"
                                  className="subtle-button refresh-conflict-btn"
                                  onClick={triggerRefresh}
                                >
                                  <RefreshCw size={13} />
                                  <span>Refresh Latest Record</span>
                                </button>
                              )}
                            </div>
                          </div>
                        )}

                        <div className="gate-action-stack">
                          <button
                            type="button"
                            className="button gate-approve-btn"
                            disabled={submittingDecision}
                            onClick={() => handleDecision("APPROVED")}
                          >
                            <CheckCircle2 size={15} />
                            <span>
                              {submittingDecision ? "Recording…" : "Approve & Sign Dossier"}
                            </span>
                          </button>

                          <div className="gate-secondary-actions">
                            <button
                              type="button"
                              className="subtle-button gate-recheck-btn"
                              disabled={submittingDecision}
                              onClick={() => handleDecision("RECHECK")}
                            >
                              <RotateCcw size={14} />
                              <span>Request Recheck</span>
                            </button>

                            <button
                              type="button"
                              className="subtle-button gate-reject-btn"
                              disabled={submittingDecision}
                              onClick={() => handleDecision("REJECTED")}
                            >
                              <XCircle size={14} />
                              <span>Reject Vendor</span>
                            </button>
                          </div>
                          <span className="micro">
                            Requesting a recheck increments the version and invalidates prior sign-off.
                          </span>
                        </div>
                      </div>
                    )}
                  </div>
                ) : effectiveStatus === "APPROVED" ? (
                  <div className="gate-decision-body">
                    <div className="approved-seal-box">
                      <CheckCircle2 size={18} className="safe" />
                      <div>
                        <strong>Dossier Approved &amp; Cryptographically Signed</strong>
                        <span className="micro">
                          Authorized for v{String(effectiveData.approved_version ?? engagement.version)}
                        </span>
                      </div>
                    </div>

                    <dl className="gate-meta-dl">
                      <dt>APPROVED BY</dt>
                      <dd>{String(effectiveData.approved_by ?? latestGate?.decided_by ?? "Partner")}</dd>
                      <dt>APPROVED AT</dt>
                      <dd className="telemetry">
                        {String(effectiveData.approved_at ?? latestGate?.decided_at ?? "")}
                      </dd>
                      <dt>SIGNATURE SHA-256</dt>
                      <dd className="telemetry">{String(effectiveData.signature_sha256 ?? "")}</dd>
                      {latestGate?.rationale && (
                        <>
                          <dt>RATIONALE</dt>
                          <dd>{latestGate.rationale}</dd>
                        </>
                      )}
                    </dl>

                    <Link to={`/engagements/${engagement.id}/dossier`} className="button">
                      <span>Open Signed Dossier &amp; Export PDF</span>
                      <ArrowRight size={15} />
                    </Link>

                    <div className="revoke-section">
                      <button
                        type="button"
                        className="subtle-button"
                        onClick={() => setShowRevokePanel((v) => !v)}
                      >
                        <ChevronDown size={14} className={showRevokePanel ? "chevron-open" : ""} />
                        <span>Revoke Approval / Request Recheck</span>
                      </button>

                      {showRevokePanel && (
                        <div className="revoke-panel-inner">
                          {!isAuthenticated ? (
                            <button type="button" className="subtle-button" onClick={openAuthModal}>
                              <Lock size={14} />
                              <span>Sign In to Revoke or Recheck</span>
                            </button>
                          ) : (
                            <>
                              <div className="form-field">
                                <label htmlFor="revoke-rationale">REVOCATION / RECHECK RATIONALE</label>
                                <textarea
                                  id="revoke-rationale"
                                  rows={2}
                                  maxLength={4000}
                                  placeholder="Explain why prior approval is revoked or recheck is required..."
                                  value={rationale}
                                  onChange={(e) => setRationale(e.target.value)}
                                />
                              </div>
                              {decisionError && (
                                <div className="form-error-banner" role="alert">
                                  <AlertTriangle size={14} />
                                  <span>{decisionError}</span>
                                </div>
                              )}
                              <div className="gate-secondary-actions">
                                <button
                                  type="button"
                                  className="subtle-button gate-recheck-btn"
                                  disabled={submittingDecision}
                                  onClick={() => handleDecision("RECHECK")}
                                >
                                  <RotateCcw size={14} />
                                  <span>Request Recheck</span>
                                </button>
                                <button
                                  type="button"
                                  className="subtle-button gate-reject-btn"
                                  disabled={submittingDecision}
                                  onClick={() => handleDecision("REJECTED")}
                                >
                                  <XCircle size={14} />
                                  <span>Reject Vendor</span>
                                </button>
                              </div>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="gate-decision-body">
                    <div className="rejected-seal-box">
                      <AlertTriangle size={18} className="risk" />
                      <div>
                        <strong>
                          {effectiveStatus === "REJECTED"
                            ? "Vendor Rejected"
                            : "Recheck Requested — Approval Invalidated"}
                        </strong>
                        <span className="micro">Version v{engagement.version} • PDF Release Locked</span>
                      </div>
                    </div>

                    {latestGate && (
                      <dl className="gate-meta-dl">
                        <dt>DECIDED BY</dt>
                        <dd>{latestGate.decided_by ?? latestGate.reviewer ?? "Partner"}</dd>
                        <dt>DECIDED AT</dt>
                        <dd className="telemetry">{latestGate.decided_at ?? latestGate.reviewed_at ?? "—"}</dd>
                        <dt>RATIONALE</dt>
                        <dd>{latestGate.rationale ?? "—"}</dd>
                      </dl>
                    )}

                    {effectiveStatus === "RECHECK" && (
                      <div className="recheck-launcher">
                        <div className="recheck-launcher-head">
                          <span className="micro">VERSION RECHECK LAUNCHER</span>
                          <span className="telemetry">
                            Target v{engagement.version} • {engagement.credits_used} CR logged
                          </span>
                        </div>

                        {!isAuthenticated ? (
                          <button type="button" className="button small" onClick={openAuthModal}>
                            <Lock size={14} />
                            <span>Sign In as Partner to Re-Run (v{engagement.version})</span>
                          </button>
                        ) : (
                          <>
                            <div className="form-field">
                              <label htmlFor="launch-recheck-reason">RECHECK REASON (REQUIRED)</label>
                              <textarea
                                id="launch-recheck-reason"
                                rows={2}
                                maxLength={2000}
                                placeholder="Describe updated vendor policy evidence or scope changes for this recheck..."
                                value={recheckReason}
                                onChange={(e) => setRecheckReason(e.target.value)}
                              />
                            </div>

                            <button
                              type="button"
                              className="claims-toggle"
                              aria-expanded={showClaimsEditor}
                              onClick={() => setShowClaimsEditor((v) => !v)}
                            >
                              <span className="micro">
                                EDIT CLAIMS BEFORE RE-RUN ({editedClaims.length})
                              </span>
                              <ChevronDown
                                size={14}
                                className={showClaimsEditor ? "chevron-open" : ""}
                              />
                            </button>

                            {showClaimsEditor && (
                              <div className="claims-editor-stack">
                                {editedClaims.map((claim, idx) => (
                                  <div key={`${claim.control_id}-${idx}`} className="claim-edit-row">
                                    <code className="code-chip-inline">{claim.control_id}</code>
                                    <textarea
                                      rows={2}
                                      value={claim.text}
                                      aria-label={`Claim ${claim.control_id} text`}
                                      onChange={(e) => {
                                        const val = e.target.value;
                                        setEditedClaims((prev) =>
                                          prev.map((item, i) =>
                                            i === idx ? { ...item, text: val } : item
                                          )
                                        );
                                      }}
                                    />
                                  </div>
                                ))}
                              </div>
                            )}

                            {recheckError && (
                              <div className="form-error-banner" role="alert">
                                <AlertTriangle size={15} />
                                <span>{recheckError}</span>
                              </div>
                            )}

                            <button
                              type="button"
                              className="button gate-approve-btn"
                              disabled={launchingRecheck}
                              onClick={handleLaunchRecheck}
                            >
                              <RotateCcw size={15} />
                              <span>
                                {launchingRecheck
                                  ? `Launching v${engagement.version}…`
                                  : `Re-Run Investigation (v${engagement.version})`}
                              </span>
                            </button>
                          </>
                        )}
                      </div>
                    )}

                    {detail.approval_gates.length > 0 && (
                      <div className="gate-history-box">
                        <span className="micro">APPROVAL GATE HISTORY</span>
                        <ul>
                          {detail.approval_gates.map((g) => (
                            <li key={g.id}>
                              <strong>{g.status}</strong> (v{g.reviewed_version ?? "?"}) —{" "}
                              {g.decided_by ?? g.reviewer ?? "Pending"}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}

                {TERMINAL_STATUSES.has(effectiveStatus) && (
                  <div className="sentinel-panel">
                    <div className="sentinel-head">
                      <div className="sentinel-title">
                        <Radar size={15} className="accent-ink" />
                        <span className="micro">DRIFT SENTINEL (/v1/monitors)</span>
                      </div>
                      <span className="telemetry">
                        {monitors.length} {monitors.length === 1 ? "TARGET" : "TARGETS"}
                      </span>
                    </div>

                    {monitorError && (
                      <div className="form-error-banner" role="alert">
                        <AlertTriangle size={14} />
                        <span>{monitorError}</span>
                      </div>
                    )}

                    {monitors.length === 0 ? (
                      <div className="sentinel-empty">
                        <p className="micro">
                          Attach continuous policy monitoring so post-approval vendor edits
                          automatically revoke signed dossiers.
                        </p>
                        <button
                          type="button"
                          className="subtle-button sentinel-btn"
                          disabled={activatingMonitors}
                          onClick={handleActivateMonitors}
                        >
                          <Radar size={14} />
                          <span>
                            {activatingMonitors ? "Activating Sentinel…" : "Activate Daily Drift Sentinel"}
                          </span>
                        </button>
                      </div>
                    ) : (
                      <ul className="sentinel-list">
                        {monitors.map((mon) => (
                          <li key={mon.id} className="sentinel-item">
                            <div className="sentinel-item-top">
                              <span
                                className={`status-pill ${
                                  mon.status === "DRIFT_DETECTED" ? "pill-crimson" : "pill-emerald"
                                }`}
                              >
                                {mon.status}
                              </span>
                              <span className="micro telemetry">{mon.jurisdiction}</span>
                            </div>
                            <code className="sentinel-url">{mon.source_url}</code>
                            {mon.drift_summary && (
                              <p className="sentinel-diff">{mon.drift_summary}</p>
                            )}
                            {mon.status === "ACTIVE" && (
                              <button
                                type="button"
                                className="subtle-button sentinel-drift-btn"
                                disabled={simulatingDriftId === mon.id}
                                onClick={() => handleSimulateDrift(mon.id)}
                              >
                                <AlertTriangle size={13} />
                                <span>
                                  {simulatingDriftId === mon.id
                                    ? "Simulating Drift…"
                                    : "Simulate Policy Drift"}
                                </span>
                              </button>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            </aside>
          </div>

          {lightbox && (
            <dialog open className="shot-lightbox" aria-label="Screenshot proof preview">
              <div className="shot-lightbox-card">
                <header className="shot-lightbox-head">
                  <div>
                    <span className="status-pill pill-sky">{lightbox.jurisdiction} PROXY CAPTURE</span>
                    <code className="micro">{lightbox.url}</code>
                  </div>
                  <button
                    type="button"
                    className="subtle-button"
                    onClick={() => setLightbox(null)}
                    aria-label="Close screenshot preview"
                  >
                    <X size={15} />
                    <span>Close</span>
                  </button>
                </header>
                <div className="shot-lightbox-body">
                  <img src={lightbox.src} alt={`${lightbox.jurisdiction} screenshot proof`} />
                </div>
              </div>
            </dialog>
          )}
        </>
      ) : null}
    </WorkspaceShell>
  );
}
