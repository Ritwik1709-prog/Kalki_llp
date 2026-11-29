import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  ArrowRight,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
} from "lucide-react";
import WorkspaceShell, { type ConnectionState } from "../components/workspace/WorkspaceShell";
import { ApiError, createEngagement, getFirmMetrics, listEngagements } from "../lib/api";
import type { EngagementStatus, EngagementSummary, FirmMetricsResponse, QueueResponse } from "../types/kalki";

const PAGE_LIMIT = 20;

const NEEDS_REVIEW_STATUSES = new Set<EngagementStatus>([
  "AWAITING_PARTNER_REVIEW",
  "PENDING_PARTNER_REVIEW",
]);

const IN_PROGRESS_STATUSES = new Set<EngagementStatus>([
  "DRAFT",
  "INVESTIGATING",
  "INTAKE",
  "DISCOVERY",
  "EVIDENCE_COLLECTION",
  "CROSS_EXAMINATION",
  "REDLINE_DRAFTING",
  "RECHECK",
]);

const APPROVED_STATUSES = new Set<EngagementStatus>(["APPROVED"]);

const OTHER_STATUSES = new Set<EngagementStatus>([
  "DELIVERED",
  "COMPLETED",
  "REJECTED",
  "FAILED_GRACEFULLY",
]);

type FilterKey = "all" | "review" | "progress" | "approved" | "other";

function countSummary(summary: Record<string, number>, statuses: Set<EngagementStatus>): number {
  let total = 0;
  for (const [status, count] of Object.entries(summary)) {
    if (statuses.has(status as EngagementStatus)) {
      total += count;
    }
  }
  return total;
}

function formatDuration(ms: number | null): string {
  if (ms === null || ms === undefined) return "—";
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function statusMeta(status: EngagementStatus): { label: string; tone: string; unsigned?: boolean } {
  if (NEEDS_REVIEW_STATUSES.has(status)) {
    return { label: "Partner Review", tone: "pill-amber" };
  }
  if (status === "APPROVED") {
    return { label: "Approved", tone: "pill-emerald" };
  }
  if (status === "DELIVERED" || status === "COMPLETED") {
    return { label: "Delivered", tone: "pill-emerald", unsigned: status === "DELIVERED" };
  }
  if (status === "REJECTED" || status === "FAILED_GRACEFULLY") {
    return { label: status === "REJECTED" ? "Rejected" : "Failed Safely", tone: "pill-crimson" };
  }
  return { label: status.replace(/_/g, " "), tone: "pill-silver" };
}

function matchesFilter(item: EngagementSummary, filter: FilterKey): boolean {
  if (filter === "all") return true;
  if (filter === "review") return NEEDS_REVIEW_STATUSES.has(item.status);
  if (filter === "progress") return IN_PROGRESS_STATUSES.has(item.status);
  if (filter === "approved") return APPROVED_STATUSES.has(item.status);
  return OTHER_STATUSES.has(item.status);
}

export default function Desk() {
  const navigate = useNavigate();

  const [refreshTick, setRefreshTick] = useState(0);
  const [connState, setConnState] = useState<ConnectionState>("connecting");
  const [metrics, setMetrics] = useState<FirmMetricsResponse | null>(null);
  const [queue, setQueue] = useState<QueueResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [offset, setOffset] = useState(0);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<FilterKey>("all");
  const [launchingDemo, setLaunchingDemo] = useState(false);
  const [demoError, setDemoError] = useState<string | null>(null);

  const triggerRefresh = useCallback(() => {
    setRefreshTick((n) => n + 1);
  }, []);

  const handleHealthUpdate = useCallback((_: unknown, state: ConnectionState) => {
    setConnState(state);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setLoading(true);
    setLoadError(null);

    Promise.all([getFirmMetrics(controller.signal), listEngagements(PAGE_LIMIT, offset, controller.signal)])
      .then(([m, q]) => {
        if (!active) return;
        setMetrics(m);
        setQueue(q);
      })
      .catch((err) => {
        if (!active || (err instanceof Error && err.name === "AbortError")) return;
        setLoadError(err instanceof ApiError ? err.message : "Backend unavailable or still waking.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [offset, refreshTick]);

  const summaryCounts = useMemo(() => {
    const s = queue?.summary ?? {};
    return {
      all: queue?.total ?? 0,
      review: countSummary(s, NEEDS_REVIEW_STATUSES),
      progress: countSummary(s, IN_PROGRESS_STATUSES),
      approved: countSummary(s, APPROVED_STATUSES),
      other: countSummary(s, OTHER_STATUSES),
    };
  }, [queue]);

  const filteredItems = useMemo(() => {
    const items = queue?.items ?? [];
    const term = query.trim().toLowerCase();
    return items.filter((item) => {
      if (!matchesFilter(item, filter)) return false;
      if (!term) return true;
      return (
        (item.code ?? "").toLowerCase().includes(term) ||
        (item.vendor_name ?? "").toLowerCase().includes(term)
      );
    });
  }, [queue, filter, query]);

  async function handleQuickReplayDemo() {
    setLaunchingDemo(true);
    setDemoError(null);
    try {
      const created = await createEngagement({ preset_id: "novapay_deceptive" });
      navigate(`/engagements/${created.id}`);
    } catch (err) {
      setDemoError(err instanceof ApiError ? err.message : "Failed to launch replay demo.");
    } finally {
      setLaunchingDemo(false);
    }
  }

  const total = queue?.total ?? 0;
  const showingFrom = total === 0 ? 0 : offset + 1;
  const showingTo = Math.min(offset + (queue?.items.length ?? 0), total);

  return (
    <WorkspaceShell
      breadcrumb="KALKI LLP / COMMAND CENTER"
      onRefresh={triggerRefresh}
      onHealthUpdate={handleHealthUpdate}
    >
      <header className="desk-heading">
        <div>
          <span className="eyebrow">THE HUMAN AUTHORITY LAYER</span>
          <h1>Partner Command Center</h1>
          <p>Live vendor audits, budget telemetry, and Managing Partner review queue.</p>
        </div>
        <Link className="button" to="/desk/new">
          <Plus size={16} />
          <span>Commission Audit</span>
        </Link>
      </header>

      <section className="desk-metrics-4" aria-label="Firm telemetry">
        <div className="metric-card">
          <span className="metric-label">Total Engagements</span>
          <strong>{metrics ? metrics.engagements : "—"}</strong>
          <small>Persisted vendor audits</small>
        </div>
        <div className="metric-card">
          <span className="metric-label">Awaiting Partner Review</span>
          <strong className={metrics && metrics.pending_partner_review > 0 ? "gate" : ""}>
            {metrics ? metrics.pending_partner_review : "—"}
          </strong>
          <small>Paused at human authority gate</small>
        </div>
        <div className="metric-card">
          <span className="metric-label">Cited Findings</span>
          <strong>{metrics ? metrics.findings : "—"}</strong>
          <small>Verbatim evidence records</small>
        </div>
        <div className="metric-card">
          <span className="metric-label">Local Credits Reserved</span>
          <strong>{metrics ? `${metrics.credits_reserved} / 5,000` : "—"}</strong>
          <small>25-credit hard cap per engagement</small>
        </div>
      </section>

      <section className="queue-panel" aria-label="Live engagement queue">
        <div className="queue-controls">
          <label className="search-field queue-search">
            <Search size={15} />
            <input
              aria-label="Search engagements by code or vendor"
              placeholder="Search by KLK code or vendor name..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>

          <div className="filter-pills" role="group" aria-label="Filter by status">
            {(
              [
                ["all", "All", summaryCounts.all],
                ["review", "Needs Review", summaryCounts.review],
                ["progress", "In Progress", summaryCounts.progress],
                ["approved", "Approved", summaryCounts.approved],
                ["other", "Other", summaryCounts.other],
              ] as const
            ).map(([key, label, count]) => (
              <button
                key={key}
                type="button"
                aria-pressed={filter === key}
                className={`filter-pill ${filter === key ? "is-active" : ""}`}
                onClick={() => setFilter(key)}
              >
                <span>{label}</span>
                <span className="pill-count telemetry">{count}</span>
              </button>
            ))}
          </div>
        </div>

        {loading && !queue ? (
          <div className="queue-state-box" role="status">
            <div className="skeleton-line wide" />
            <div className="skeleton-line" />
            <div className="skeleton-line" />
            <p className="micro">
              {connState === "waking"
                ? "Waking backend… Render may take a minute to start."
                : "Loading live engagement queue…"}
            </p>
          </div>
        ) : loadError && !queue ? (
          <div className="queue-state-box" role="alert">
            <h3>Backend Unavailable</h3>
            <p>{loadError}</p>
            <button type="button" className="button small" onClick={triggerRefresh}>
              <RefreshCw size={14} />
              <span>Retry Connection</span>
            </button>
          </div>
        ) : total === 0 ? (
          <div className="queue-empty-box">
            <span className="micro">NO ENGAGEMENTS RECORDED</span>
            <h3>Ready for your first vendor due-diligence audit.</h3>
            <p>
              Launch a zero-credit synthetic replay preset to test the pipeline immediately, or
              commission a custom vendor audit.
            </p>
            {demoError && (
              <p className="risk" role="alert">
                {demoError}
              </p>
            )}
            <div className="empty-actions">
              <Link className="button" to="/desk/new">
                <span>Commission First Audit</span>
                <ArrowUpRight size={16} />
              </Link>
              <button
                type="button"
                className="subtle-button"
                disabled={launchingDemo}
                onClick={handleQuickReplayDemo}
              >
                <Sparkles size={15} />
                <span>{launchingDemo ? "Launching Replay…" : "Quick-Launch Replay Demo"}</span>
              </button>
            </div>
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="queue-state-box">
            <Search size={20} />
            <p>No engagements match the current search or filter.</p>
            <button
              type="button"
              className="subtle-button"
              onClick={() => {
                setQuery("");
                setFilter("all");
              }}
            >
              Reset filters
            </button>
          </div>
        ) : (
          <>
            <div className="queue-table-wrap">
              <table className="queue-table">
                <thead>
                  <tr>
                    <th>Code</th>
                    <th>Vendor &amp; Framework</th>
                    <th>Status</th>
                    <th>Risk Score</th>
                    <th>Credits</th>
                    <th>Duration</th>
                    <th>Created</th>
                    <th aria-label="Action" />
                  </tr>
                </thead>
                <tbody>
                  {filteredItems.map((item) => {
                    const meta = statusMeta(item.status);
                    return (
                      <tr
                        key={item.id}
                        className="queue-row"
                        onClick={() => navigate(`/engagements/${item.id}`)}
                      >
                        <td className="telemetry code-cell" data-label="Code">
                          {item.code ?? item.id.slice(0, 8)}
                        </td>
                        <td data-label="Vendor">
                          <div className="vendor-cell">
                            <strong>{item.vendor_name ?? "Unnamed Vendor"}</strong>
                            {item.framework && (
                              <span className="framework-badge">{item.framework}</span>
                            )}
                          </div>
                        </td>
                        <td data-label="Status">
                          <div className="status-cell">
                            <span className={`status-pill ${meta.tone}`}>{meta.label}</span>
                            {meta.unsigned && <span className="unsigned-tag">UNSIGNED</span>}
                          </div>
                        </td>
                        <td className="telemetry" data-label="Risk Score">
                          {item.risk_score !== null ? `${item.risk_score}/100` : "—"}
                        </td>
                        <td className="telemetry" data-label="Credits">
                          {item.credits_used} / 25
                        </td>
                        <td className="telemetry" data-label="Duration">
                          {formatDuration(item.duration_ms)}
                        </td>
                        <td className="muted-cell" data-label="Created">
                          {formatTimestamp(item.created_at)}
                        </td>
                        <td className="action-cell">
                          <Link
                            to={`/engagements/${item.id}`}
                            className="text-link inspect-link"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <span>Inspect</span>
                            <ArrowRight size={14} />
                          </Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <footer className="queue-pagination">
              <span className="micro">
                Showing {showingFrom}–{showingTo} of {total}
              </span>
              <div className="pagination-buttons">
                <button
                  type="button"
                  className="subtle-button"
                  disabled={offset === 0}
                  onClick={() => setOffset((prev) => Math.max(0, prev - PAGE_LIMIT))}
                >
                  <ChevronLeft size={14} />
                  <span>Previous</span>
                </button>
                <button
                  type="button"
                  className="subtle-button"
                  disabled={offset + PAGE_LIMIT >= total}
                  onClick={() => setOffset((prev) => prev + PAGE_LIMIT)}
                >
                  <span>Next</span>
                  <ChevronRight size={14} />
                </button>
              </div>
            </footer>
          </>
        )}
      </section>
    </WorkspaceShell>
  );
}
