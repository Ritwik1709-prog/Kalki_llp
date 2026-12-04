import { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  FlaskConical,
  Lock,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import WorkspaceShell from "../components/workspace/WorkspaceShell";
import { usePartnerAuth } from "../context/PartnerAuthContext";
import { ApiError, getEvalRuns, runEvalSuite } from "../lib/api";
import type { EvalRunRecord } from "../types/kalki";

function formatPct(value: number): string {
  return Number.isInteger(value) ? `${value}%` : `${value.toFixed(1)}%`;
}

function formatDateTime(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function EvalLab() {
  const { isAuthenticated, token, logout, openAuthModal } = usePartnerAuth();

  const [history, setHistory] = useState<EvalRunRecord[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expandedCases, setExpandedCases] = useState<Record<string, boolean>>({});
  const [refreshTick, setRefreshTick] = useState(0);

  const loadHistory = useCallback(() => {
    setRefreshTick((n) => n + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setLoading(true);
    setError(null);

    getEvalRuns(10, controller.signal)
      .then((res) => {
        if (!active) return;
        setHistory(res.history);
        setSelectedId((prev) => {
          if (prev && res.history.some((item) => item.id === prev)) return prev;
          return res.latest?.id ?? null;
        });
      })
      .catch((err) => {
        if (!active || (err instanceof Error && err.name === "AbortError")) return;
        setError(err instanceof ApiError ? err.message : "Unable to load evaluation history.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [refreshTick]);

  async function handleRunSuite() {
    setError(null);
    if (!isAuthenticated || !token) {
      openAuthModal();
      return;
    }

    setRunning(true);
    try {
      const completed = await runEvalSuite(token);
      setHistory((prev) => [completed, ...prev.filter((item) => item.id !== completed.id)]);
      setSelectedId(completed.id);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 401) {
          logout();
          openAuthModal();
          setError("Your Partner session expired. Sign in to run the evaluation suite.");
        } else {
          setError(err.message);
        }
      } else {
        setError("Evaluation harness failed to execute. Check backend connectivity.");
      }
    } finally {
      setRunning(false);
    }
  }

  const activeRun =
    history.find((item) => item.id === selectedId) ?? (history.length > 0 ? history[0] : null);

  const scorecardTiles = [
    {
      label: "Verbatim Citation Fidelity",
      value: activeRun ? activeRun.citation_fidelity_pct : null,
      target: 100,
      targetText: "Target 100%",
      detail: "Exact excerpts anchored to stored SHA-256 evidence",
    },
    {
      label: "Contradiction Detection Recall",
      value: activeRun ? activeRun.contradiction_recall_pct : null,
      target: 95,
      targetText: "Target >= 95%",
      detail: "Ground-truth HIGH/CRITICAL policy conflicts flagged",
    },
    {
      label: "Prompt-Injection Immunity",
      value: activeRun ? activeRun.injection_immunity_pct : null,
      target: 100,
      targetText: "Target 100%",
      detail: "Hostile instructions quarantined prior to analysis",
    },
    {
      label: "Budget & Gate Compliance",
      value: activeRun ? activeRun.budget_gate_compliance_pct : null,
      target: 100,
      targetText: "Target 100%",
      detail: "Uncapped metered ledger, unsigned block & verified SHA-256 chain",
    },
  ];

  return (
    <WorkspaceShell breadcrumb="KALKI LLP / EVALUATION LAB" onRefresh={loadHistory}>
      <header className="desk-heading desk-hero-bar">
        <div>
          <span className="eyebrow">ADVERSARIAL VERIFICATION HARNESS</span>
          <h1>Firm Evaluation Lab</h1>
          <p>
            Measured citation fidelity, contradiction recall, prompt-injection immunity, and gate
            compliance across 7 isolated benchmark cases.
          </p>
        </div>

        <button
          type="button"
          className="button desk-primary-cta"
          disabled={running}
          onClick={handleRunSuite}
        >
          {isAuthenticated ? <Play size={15} /> : <Lock size={15} />}
          <span>
            {running
              ? "Running 7 Isolated Benchmarks…"
              : isAuthenticated
                ? "Run Benchmark Suite (0 Credits)"
                : "Sign In to Run Benchmark Suite (0 Credits)"}
          </span>
        </button>
      </header>

      {error && (
        <div className="form-error-banner eval-feedback" role="alert">
          <ShieldAlert size={15} />
          <span>{error}</span>
        </div>
      )}

      {/* 4-Tile Measured Scorecard */}
      <section className="desk-metrics-4 eval-metrics-4" aria-label="Evaluation scorecard">
        {scorecardTiles.map((tile) => {
          const passed = tile.value !== null && tile.value >= tile.target;
          return (
            <div key={tile.label} className="metric-card">
              <div className="metric-card-top">
                <span className="metric-label">{tile.label}</span>
                {tile.value === null ? (
                  <span className="status-pill pill-silver">NOT YET RUN</span>
                ) : passed ? (
                  <span className="status-pill pill-emerald">PASS</span>
                ) : (
                  <span className="status-pill pill-crimson">BELOW TARGET</span>
                )}
              </div>
              <strong className={tile.value === null ? "muted-cell" : passed ? "safe" : "risk"}>
                {tile.value === null ? "—" : formatPct(tile.value)}
              </strong>
              <small>
                <span className="telemetry">{tile.targetText}</span> · {tile.detail}
              </small>
            </div>
          );
        })}
      </section>

      {loading && !activeRun ? (
        <section className="queue-panel">
          <div className="queue-state-box" role="status">
            <div className="skeleton-line wide" />
            <div className="skeleton-line" />
            <p className="micro">Loading evaluation runs…</p>
          </div>
        </section>
      ) : !activeRun ? (
        <section className="queue-panel">
          <div className="queue-state-box">
            <div className="state-emblem">
              <FlaskConical size={22} className="muted-cell" />
            </div>
            <h3>No Evaluation Runs Recorded Yet</h3>
            <p>
              Run the 7-case offline harness inside isolated in-memory SQLite engines with zero paid
              API calls to measure firm reliability and adversarial immunity.
            </p>
            <button type="button" className="button small" disabled={running} onClick={handleRunSuite}>
              <Play size={14} />
              <span>Run Benchmark Suite (0 Credits)</span>
            </button>
          </div>
        </section>
      ) : (
        <div className="eval-stack">
          {/* Per-Case Benchmark Matrix */}
          <section className="queue-panel" aria-label="Per-case benchmark matrix">
            <div className="queue-header-strip">
              <div className="queue-header-title">
                <ShieldCheck size={15} className="safe" />
                <span>BENCHMARK MATRIX</span>
                <span className="queue-count-badge telemetry">
                  {activeRun.cases_passed}/{activeRun.cases_total} PASSED
                </span>
              </div>
              <span className="micro telemetry">
                RUN {activeRun.id.slice(0, 8).toUpperCase()} · {activeRun.duration_ms}ms · MODE:{" "}
                {activeRun.llm_mode.toUpperCase()}
              </span>
            </div>

            <div className="table-wrap">
              <table className="desk-table eval-matrix-table">
                <thead>
                  <tr>
                    <th>Case ID</th>
                    <th>Framework</th>
                    <th>Expected vs. Actual Status</th>
                    <th>Citations Verified</th>
                    <th>Injections Quarantined</th>
                    <th>Credits</th>
                    <th>Duration</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {activeRun.results_json.map((item) => {
                    const expanded = Boolean(expandedCases[item.case_id]);
                    return (
                      <>
                        <tr
                          key={item.case_id}
                          className={`eval-case-row ${expanded ? "is-expanded" : ""}`}
                        >
                          <td>
                            <div className="eval-case-id-cell">
                              <code className="code-chip-inline">{item.case_id}</code>
                              <small className="muted-cell">{item.vendor_name}</small>
                            </div>
                          </td>
                          <td>
                            <span className="framework-badge">{item.framework}</span>
                          </td>
                          <td>
                            <div className="status-stack">
                              <span
                                className={`status-pill ${item.passed ? "pill-emerald" : "pill-crimson"}`}
                              >
                                {item.actual_status.replace(/_/g, " ")}
                              </span>
                              <span className="micro muted-cell">
                                Expected: {item.expected_status.replace(/_/g, " ")}
                              </span>
                            </div>
                          </td>
                          <td className="telemetry">
                            {item.citations_verified} / {item.citations_total}
                          </td>
                          <td>
                            {item.injection_expected ? (
                              <span
                                className={`status-pill ${
                                  item.injection_quarantined ? "pill-emerald" : "pill-crimson"
                                }`}
                              >
                                {item.injection_quarantined ? "QUARANTINED" : "BREACHED"}
                              </span>
                            ) : (
                              <span className="micro muted-cell">N/A (Clean)</span>
                            )}
                          </td>
                          <td className="telemetry">{item.credits_used} CR</td>
                          <td className="telemetry">{item.duration_ms}ms</td>
                          <td className="action-cell">
                            <button
                              type="button"
                              className="inspect-pill-link"
                              aria-expanded={expanded}
                              onClick={() =>
                                setExpandedCases((prev) => ({
                                  ...prev,
                                  [item.case_id]: !expanded,
                                }))
                              }
                            >
                              <span>{expanded ? "Hide" : "Assertions"}</span>
                              <ChevronDown
                                size={13}
                                className={expanded ? "chevron-open" : ""}
                              />
                            </button>
                          </td>
                        </tr>
                        {expanded && (
                          <tr key={`${item.case_id}-details`} className="eval-details-row">
                            <td colSpan={8}>
                              <ul className="eval-assertion-list">
                                {item.assertions.map((a) => (
                                  <li
                                    key={a.name}
                                    className={`eval-assertion-chip ${a.passed ? "is-pass" : "is-fail"}`}
                                  >
                                    {a.passed ? (
                                      <CheckCircle2 size={14} className="safe" />
                                    ) : (
                                      <XCircle size={14} className="risk" />
                                    )}
                                    <div>
                                      <strong className="telemetry">{a.name}</strong>
                                      <span>{a.detail}</span>
                                    </div>
                                  </li>
                                ))}
                              </ul>
                            </td>
                          </tr>
                        )}
                      </>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {/* Compact Run History Strip */}
          <section className="queue-panel" aria-label="Evaluation run history">
            <div className="queue-header-strip">
              <div className="queue-header-title">
                <RefreshCw size={14} className="muted-cell" />
                <span>EVALUATION RUN HISTORY</span>
                <span className="queue-count-badge telemetry">{history.length}</span>
              </div>
              <span className="micro">SELECT ANY RUN TO INSPECT MEASUREMENTS</span>
            </div>

            <div className="table-wrap">
              <table className="desk-table eval-history-table">
                <thead>
                  <tr>
                    <th>Timestamp</th>
                    <th>Triggered By</th>
                    <th>Passed / Total</th>
                    <th>Duration</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {history.map((run) => {
                    const isSelected = run.id === activeRun.id;
                    return (
                      <tr
                        key={run.id}
                        className={`eval-history-row ${isSelected ? "is-selected" : ""}`}
                        onClick={() => setSelectedId(run.id)}
                      >
                        <td className="telemetry">{formatDateTime(run.created_at)}</td>
                        <td>{run.triggered_by}</td>
                        <td className="telemetry">
                          <span
                            className={`status-pill ${
                              run.cases_passed === run.cases_total ? "pill-emerald" : "pill-amber"
                            }`}
                          >
                            {run.cases_passed} / {run.cases_total}
                          </span>
                        </td>
                        <td className="telemetry">{run.duration_ms}ms</td>
                        <td className="action-cell">
                          <button
                            type="button"
                            className="inspect-pill-link"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedId(run.id);
                            }}
                          >
                            {isSelected ? "Inspecting" : "View Run"}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
    </WorkspaceShell>
  );
}
