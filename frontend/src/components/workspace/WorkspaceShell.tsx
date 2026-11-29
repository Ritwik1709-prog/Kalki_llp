import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  ArrowLeft,
  LayoutDashboard,
  Lock,
  LogOut,
  PlusCircle,
  RefreshCw,
  ShieldCheck,
  UserCheck,
} from "lucide-react";
import { Wordmark } from "../landing/Navigation";
import { getHealth } from "../../lib/api";
import { usePartnerAuth } from "../../context/PartnerAuthContext";
import type { HealthResponse } from "../../types/kalki";

export type ConnectionState = "connecting" | "waking" | "connected" | "offline";

interface WorkspaceShellProps {
  breadcrumb: string;
  onRefresh?: () => void;
  onHealthUpdate?: (health: HealthResponse | null, state: ConnectionState) => void;
  children: ReactNode;
}

export default function WorkspaceShell({
  breadcrumb,
  onRefresh,
  onHealthUpdate,
  children,
}: WorkspaceShellProps) {
  const { pathname } = useLocation();
  const { partner, isAuthenticated, loading: authLoading, logout, openAuthModal } = usePartnerAuth();

  const [connState, setConnState] = useState<ConnectionState>("connecting");
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    setConnState("connecting");
    const controller = new AbortController();
    const wakeTimer = window.setTimeout(() => {
      setConnState("waking");
    }, 3000);
    const deadlineTimer = window.setTimeout(() => {
      controller.abort();
    }, 120000);
    let active = true;

    getHealth(controller.signal)
      .then((data) => {
        if (!active) return;
        setHealth(data);
        setConnState("connected");
        onHealthUpdate?.(data, "connected");
      })
      .catch(() => {
        if (!active) return;
        setHealth(null);
        setConnState("offline");
        onHealthUpdate?.(null, "offline");
      })
      .finally(() => {
        window.clearTimeout(wakeTimer);
        window.clearTimeout(deadlineTimer);
      });

    return () => {
      active = false;
      controller.abort();
      window.clearTimeout(wakeTimer);
      window.clearTimeout(deadlineTimer);
    };
  }, [attempt, onHealthUpdate]);

  const handleRefresh = useCallback(() => {
    setAttempt((n) => n + 1);
    onRefresh?.();
  }, [onRefresh]);

  const budgetTotal = health?.budget_total ?? 5000;
  const budgetRemaining = health?.budget_remaining ?? budgetTotal;
  const budgetPct = Math.max(0, Math.min(100, Math.round((budgetRemaining / budgetTotal) * 100)));

  const statusLabel =
    connState === "connected"
      ? "Backend Connected"
      : connState === "waking"
        ? "Waking backend… Render may take a minute to start."
        : connState === "offline"
          ? "Backend Offline"
          : "Connecting to backend…";

  return (
    <div className="desk-layout">
      <aside className="desk-sidebar">
        <Wordmark />
        <span className="workspace-label">PARTNER WORKSPACE</span>

        <nav className="sidebar-nav" aria-label="Workspace navigation">
          <Link to="/desk" className={pathname === "/desk" ? "sidebar-active" : ""}>
            <LayoutDashboard size={17} />
            <span>Command Center</span>
          </Link>
          <Link to="/desk/new" className={pathname === "/desk/new" ? "sidebar-active" : ""}>
            <PlusCircle size={17} />
            <span>Commission Audit</span>
          </Link>
          <Link to="/#boundary">
            <ShieldCheck size={17} />
            <span>Trust Boundary</span>
          </Link>
          <Link to="/">
            <ArrowLeft size={17} />
            <span>Firm Website</span>
          </Link>
        </nav>

        <div className="sidebar-bottom">
          <div className="sidebar-ledger-block">
            <div className="ledger-row">
              <span className="micro">OLOSTEP MODE</span>
              <span className={`mode-pill mode-${health?.olostep_mode ?? "replay"}`}>
                {(health?.olostep_mode ?? "replay").toUpperCase()}
              </span>
            </div>
            <div className="ledger-row">
              <span className="micro">CREDIT LEDGER</span>
              <strong className="telemetry">
                {budgetRemaining.toLocaleString()} / {budgetTotal.toLocaleString()} CR
              </strong>
            </div>
            <div className="ledger-bar" aria-hidden="true">
              <div className="ledger-bar-fill" style={{ width: `${budgetPct}%` }} />
            </div>
            <span className="ledger-note">Local ledger • not provider balance</span>
          </div>

          <div className="sidebar-auth-block">
            {authLoading ? (
              <span className="micro">Verifying session…</span>
            ) : isAuthenticated && partner ? (
              <div className="partner-session">
                <div className="partner-session-meta">
                  <UserCheck size={15} className="safe" />
                  <div>
                    <span className="micro">SIGNED IN PARTNER</span>
                    <strong>{partner.name}</strong>
                  </div>
                </div>
                <button type="button" className="subtle-button signout-btn" onClick={logout}>
                  <LogOut size={13} />
                  <span>Sign out</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="subtle-button partner-signin-btn"
                onClick={openAuthModal}
              >
                <Lock size={14} />
                <span>Partner Sign In</span>
              </button>
            )}
          </div>
        </div>
      </aside>

      <main className="desk-main">
        <div className="desk-toolbar">
          <span className="micro">{breadcrumb}</span>
          <div className="toolbar-right">
            <span className={`conn-pill conn-${connState}`} role="status">
              <span className="conn-dot" aria-hidden="true" />
              <span>{statusLabel}</span>
            </span>
            <button type="button" className="subtle-button" onClick={handleRefresh}>
              <RefreshCw size={14} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {children}
      </main>
    </div>
  );
}
