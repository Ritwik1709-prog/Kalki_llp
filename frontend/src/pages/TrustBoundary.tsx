import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import {
  Activity,
  ArrowUpRight,
  Cpu,
  Lock,
  Quote,
  Radar,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import WorkspaceShell from "../components/workspace/WorkspaceShell";
import SafeguardSimulation from "../components/landing/SafeguardSimulation";
import { ApiError, generateBoundaryHypothesis, getBoundaryTelemetry } from "../lib/api";
import type {
  BoundaryHypothesisResponse,
  BoundaryLayerCode,
  BoundaryTelemetry,
  Severity,
} from "../types/kalki";

const FOCUS_PRESETS = [
  "Prompt-injection containment across vendor trust pages",
  "Cross-border DPDP & GDPR transfer contradictions",
  "Regional geo-cloaking & continuous policy drift alerts",
  "Managing Partner gate isolation & ledger cap integrity",
];

const LAYER_META: Record<
  BoundaryLayerCode,
  { title: string; code: string; icon: typeof ShieldCheck }
> = {
  UNTRUSTED_INGESTION: {
    title: "Untrusted Web Isolation",
    code: "LAYER 01 · OUTER WALL",
    icon: ShieldAlert,
  },
  VERBATIM_CITATION: {
    title: "Verbatim Quote Verification",
    code: "LAYER 02 · EVIDENCE PROOF",
    icon: Quote,
  },
  PARTNER_GATE: {
    title: "Managing Partner Gate",
    code: "LAYER 03 · HUMAN AUTHORITY",
    icon: Lock,
  },
  CREDIT_LEDGER: {
    title: "OlostepGateway & Ledger",
    code: "LAYER 04 · BUDGET & CACHE",
    icon: Cpu,
  },
};

function severityPillClass(severity: Severity): string {
  if (severity === "CRITICAL" || severity === "HIGH") return "pill-crimson";
  if (severity === "MEDIUM") return "pill-amber";
  return "pill-emerald";
}

function verdictMeta(verdict: "NOMINAL" | "ELEVATED_SCRUTINY" | "CONTAINMENT_ACTIVE"): {
  label: string;
  tone: string;
} {
  if (verdict === "CONTAINMENT_ACTIVE") {
    return { label: "CONTAINMENT ACTIVE", tone: "pill-amber" };
  }
  if (verdict === "ELEVATED_SCRUTINY") {
    return { label: "ELEVATED SCRUTINY", tone: "pill-crimson" };
  }
  return { label: "NOMINAL PERIMETER", tone: "pill-emerald" };
}

function formatTime(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function TrustBoundary() {
  const [focusInput, setFocusInput] = useState("");
  const [activeFocus, setActiveFocus] = useState<string>("");
  const [report, setReport] = useState<BoundaryHypothesisResponse | null>(null);
  const [telemetryFallback, setTelemetryFallback] = useState<BoundaryTelemetry | null>(null);
  const [loading, setLoading] = useState(true);
  const [synthesizing, setSynthesizing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  const runHypothesis = useCallback(async (focus: string, signal?: AbortSignal) => {
    setError(null);
    setSynthesizing(true);
    try {
      const res = await generateBoundaryHypothesis(focus || undefined, signal);
      if (signal?.aborted) return;
      setReport(res);
      setTelemetryFallback(res.telemetry);
    } catch (err) {
      if (signal?.aborted || (err instanceof Error && err.name === "AbortError")) return;
      setError(
        err instanceof ApiError
          ? err.message
          : "Unable to synthesize live Trust Boundary hypothesis. Check backend connectivity."
      );
      try {
        const tel = await getBoundaryTelemetry(signal);
        if (!signal?.aborted) setTelemetryFallback(tel);
      } catch {
        // Keep existing state if telemetry also fails.
      }
    } finally {
      if (!signal?.aborted) {
        setLoading(false);
        setSynthesizing(false);
      }
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    runHypothesis(activeFocus, controller.signal);
    return () => controller.abort();
  }, [activeFocus, refreshTick, runHypothesis]);

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const trimmed = focusInput.trim();
    if (trimmed === activeFocus) {
      setRefreshTick((n) => n + 1);
    } else {
      setActiveFocus(trimmed);
    }
  }

  function handlePresetClick(preset: string) {
    setFocusInput(preset);
    if (preset === activeFocus) {
      setRefreshTick((n) => n + 1);
    } else {
      setActiveFocus(preset);
    }
  }

  const telemetry = report?.telemetry ?? telemetryFallback;
  const synthesis = report?.synthesis ?? null;
  const verdict = synthesis ? verdictMeta(synthesis.posture_verdict) : null;

  return (
    <WorkspaceShell
      breadcrumb="KALKI LLP / TRUST BOUNDARY"
      onRefresh={() => setRefreshTick((n) => n + 1)}
    >
      <header className="desk-heading desk-hero-bar">
        <div>
          <span className="eyebrow">ISOLATION PERIMETER &amp; REAL-TIME HYPOTHESIS ENGINE</span>
          <h1>Trust Boundary</h1>
          <p>
            Live Gemini synthesis over Kalki&apos;s untrusted-evidence quarantine, verbatim
            citation enforcement, Partner Gate locks, and metered gateway ledger.
          </p>
        </div>

        <div className="tb-header-badges">
          {report && (
            <span
              className={`status-pill ${
                report.llm_mode === "live"
                  ? "pill-emerald"
                  : report.llm_mode === "fallback"
                    ? "pill-amber"
                    : "pill-silver"
              }`}
            >
              <Sparkles size={11} aria-hidden="true" />
              <span>
                {report.llm_mode === "live"
                  ? `GEMINI LIVE · ${report.model}`
                  : report.llm_mode === "fallback"
                    ? "DETERMINISTIC FALLBACK"
                    : "MOCK SYNTHESIS"}
              </span>
            </span>
          )}
          <Link to="/desk/evals" className="subtle-button">
            <span>Open Evaluation Lab</span>
            <ArrowUpRight size={14} />
          </Link>
        </div>
      </header>

      {error && (
        <div className="form-error-banner eval-feedback" role="alert">
          <ShieldAlert size={15} />
          <span>{error}</span>
        </div>
      )}

      {report?.fallback_reason && (
        <div className="tb-fallback-note" role="status">
          <ShieldAlert size={14} />
          <span>
            Live Gemini call fell back cleanly to deterministic synthesis ({report.fallback_reason}).
          </span>
        </div>
      )}

      {/* Real-Time Hypothesis Probe Bar */}
      <section className="queue-panel tb-probe-panel" aria-label="Real-time hypothesis generator">
        <form className="tb-hypothesis-form" onSubmit={handleSubmit}>
          <div className="tb-input-wrap">
            <Sparkles size={15} className="muted-cell" aria-hidden="true" />
            <input
              type="text"
              value={focusInput}
              onChange={(e) => setFocusInput(e.target.value)}
              maxLength={300}
              placeholder="Ask Gemini to test a live boundary hypothesis (e.g. DPDP transfer exposure or injection resilience)…"
              aria-label="Hypothesis focus prompt"
            />
          </div>
          <button type="submit" className="button small" disabled={synthesizing}>
            <RefreshCw size={14} className={synthesizing ? "spin" : ""} aria-hidden="true" />
            <span>{synthesizing ? "Synthesizing…" : "Generate Live Hypothesis"}</span>
          </button>
        </form>

        <div className="tb-focus-chips" role="group" aria-label="Preset hypothesis lenses">
          {FOCUS_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              className={`tb-chip ${activeFocus === preset ? "is-active" : ""}`}
              onClick={() => handlePresetClick(preset)}
              disabled={synthesizing}
            >
              {preset}
            </button>
          ))}
        </div>
      </section>

      {/* 4-Tile Live Perimeter Telemetry */}
      <section className="desk-metrics-4 eval-metrics-4" aria-label="Trust boundary telemetry">
        <div className="metric-card">
          <div className="metric-card-top">
            <span className="metric-label">Injections Quarantined</span>
            <span
              className={`status-pill ${
                (telemetry?.injections_quarantined ?? 0) > 0 ? "pill-amber" : "pill-emerald"
              }`}
            >
              {(telemetry?.injections_quarantined ?? 0) > 0 ? "ISOLATED" : "CLEAN"}
            </span>
          </div>
          <strong className="telemetry">
            {telemetry ? telemetry.injections_quarantined.toLocaleString() : "—"}
          </strong>
          <small>
            Across {telemetry ? telemetry.evidence_items_total.toLocaleString() : "—"} stored
            evidence artifacts
          </small>
        </div>

        <div className="metric-card">
          <div className="metric-card-top">
            <span className="metric-label">Contradictions Held</span>
            <span
              className={`status-pill ${
                (telemetry?.pending_partner_review ?? 0) > 0 ? "pill-amber" : "pill-silver"
              }`}
            >
              {telemetry ? `${telemetry.pending_partner_review} AT GATE` : "LOADING"}
            </span>
          </div>
          <strong className="telemetry">
            {telemetry ? telemetry.contradictions_flagged.toLocaleString() : "—"}
          </strong>
          <small>
            {telemetry ? telemetry.approved_signed.toLocaleString() : "—"} engagements Partner-signed
          </small>
        </div>

        <div className="metric-card">
          <div className="metric-card-top">
            <span className="metric-label">Drift &amp; Geo Alerts</span>
            <span
              className={`status-pill ${
                (telemetry?.drift_alerts ?? 0) + (telemetry?.geo_cloaking_alerts ?? 0) > 0
                  ? "pill-crimson"
                  : "pill-emerald"
              }`}
            >
              {telemetry ? `${telemetry.monitors_active} MONITORS` : "LOADING"}
            </span>
          </div>
          <strong className="telemetry">
            {telemetry
              ? (telemetry.drift_alerts + telemetry.geo_cloaking_alerts).toLocaleString()
              : "—"}
          </strong>
          <small>
            {telemetry ? `${telemetry.geo_cloaking_alerts} geo-cloaking · ${telemetry.drift_alerts} policy drift` : "Checking sentinels…"}
          </small>
        </div>

        <div className="metric-card">
          <div className="metric-card-top">
            <span className="metric-label">Gateway Ledger Guard</span>
            <span className="status-pill pill-emerald">
              {telemetry ? telemetry.olostep_mode.toUpperCase() : "REPLAY"}
            </span>
          </div>
          <strong className="telemetry">
            {telemetry ? `${telemetry.budget_remaining.toLocaleString()} CR` : "—"}
          </strong>
          <small>
            {telemetry
              ? `${telemetry.credits_reserved.toLocaleString()} / ${telemetry.budget_total.toLocaleString()} CR reserved`
              : "Atomic pre-dispatch reservation"}
          </small>
        </div>
      </section>

      {loading && !synthesis ? (
        <section className="queue-panel">
          <div className="queue-state-box" role="status">
            <div className="skeleton-line wide" />
            <div className="skeleton-line" />
            <p className="micro">Querying live boundary telemetry and Gemini synthesis…</p>
          </div>
        </section>
      ) : (
        <div className="tb-grid">
          {/* Left Column: LLM Executive Description + 4 Boundary Layers */}
          <div className="tb-col-main">
            {synthesis && (
              <section className="queue-panel tb-exec-card" aria-label="LLM boundary posture description">
                <div className="queue-header-strip">
                  <div className="queue-header-title">
                    <ShieldCheck size={15} className="safe" />
                    <span>LIVE BOUNDARY DESCRIPTION</span>
                    {verdict && <span className={`status-pill ${verdict.tone}`}>{verdict.label}</span>}
                  </div>
                  <span className="micro telemetry">
                    {report ? formatTime(report.generated_at) : ""}
                  </span>
                </div>

                <div className="tb-exec-body">
                  <p className="tb-exec-lead">{synthesis.executive_description}</p>
                  {activeFocus && (
                    <div className="tb-focus-banner micro">
                      <span>ACTIVE LENS:</span>
                      <code>{activeFocus}</code>
                    </div>
                  )}
                </div>
              </section>
            )}

            {synthesis && (
              <section className="tb-layers-grid" aria-label="Four boundary enforcement layers">
                {synthesis.layer_narratives.map((item) => {
                  const meta = LAYER_META[item.layer];
                  const Icon = meta.icon;
                  return (
                    <article key={item.layer} className="queue-panel tb-layer-card">
                      <div className="tb-layer-head">
                        <span className="tb-layer-icon" aria-hidden="true">
                          <Icon size={15} />
                        </span>
                        <div>
                          <span className="micro muted-cell">{meta.code}</span>
                          <h3>{meta.title}</h3>
                        </div>
                        <span className="status-pill pill-silver">{item.status_label}</span>
                      </div>
                      <p>{item.description}</p>
                    </article>
                  );
                })}
              </section>
            )}

            {synthesis && (
              <section className="queue-panel" aria-label="Real-time risk hypotheses">
                <div className="queue-header-strip">
                  <div className="queue-header-title">
                    <Radar size={15} className="gate" />
                    <span>REAL-TIME GEMINI HYPOTHESES</span>
                    <span className="queue-count-badge telemetry">
                      {synthesis.hypotheses.length}
                    </span>
                  </div>
                  <span className="micro">UNTRUSTED TELEMETRY ANALYZED · ZERO TOOL AUTHORITY</span>
                </div>

                <div className="tb-hypothesis-list">
                  {synthesis.hypotheses.map((hyp) => (
                    <article key={hyp.title} className="tb-hypothesis-item">
                      <div className="tb-hypothesis-top">
                        <strong>{hyp.title}</strong>
                        <div className="tb-hypothesis-tags">
                          <span className="framework-badge">{hyp.boundary_layer}</span>
                          <span className={`status-pill ${severityPillClass(hyp.risk_level)}`}>
                            {hyp.risk_level}
                          </span>
                        </div>
                      </div>
                      <p className="tb-hypothesis-body">{hyp.hypothesis}</p>
                      <div className="tb-probe-row">
                        <span className="micro muted-cell">RECOMMENDED PROBE:</span>
                        <span>{hyp.recommended_probe}</span>
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            )}
          </div>

          {/* Right Column: Live Safeguard Ring + Recent Perimeter Signals */}
          <aside className="tb-col-side">
            <SafeguardSimulation />

            <section className="queue-panel tb-signals-panel" aria-label="Recent boundary signals">
              <div className="queue-header-strip">
                <div className="queue-header-title">
                  <Activity size={14} className="muted-cell" />
                  <span>RECENT PERIMETER SIGNALS</span>
                  <span className="queue-count-badge telemetry">
                    {telemetry?.recent_signals.length ?? 0}
                  </span>
                </div>
              </div>

              {!telemetry || telemetry.recent_signals.length === 0 ? (
                <div className="tb-empty-signals">
                  <p className="micro muted-cell">
                    No quarantine, drift, or contradiction signals recorded yet. Commission an audit
                    or run the Evaluation Lab to populate live signals.
                  </p>
                </div>
              ) : (
                <ul className="tb-signals-list">
                  {telemetry.recent_signals.map((sig, idx) => (
                    <li key={`${sig.engagement_id}-${sig.control_id ?? idx}`} className="tb-signal-row">
                      <div className="tb-signal-top">
                        <strong>{sig.vendor_name}</strong>
                        <span className={`status-pill ${severityPillClass(sig.severity)}`}>
                          {sig.severity}
                        </span>
                      </div>
                      <div className="tb-signal-meta micro muted-cell">
                        <span>{sig.kind.replace(/_/g, " ")}</span>
                        {sig.control_id && <span>· {sig.control_id}</span>}
                        {sig.framework && <span>· {sig.framework}</span>}
                      </div>
                      <p>{sig.summary}</p>
                      <Link
                        to={`/engagements/${sig.engagement_id}`}
                        className="inspect-pill-link"
                      >
                        <span>Inspect Engagement</span>
                        <ArrowUpRight size={12} />
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </aside>
        </div>
      )}
    </WorkspaceShell>
  );
}
