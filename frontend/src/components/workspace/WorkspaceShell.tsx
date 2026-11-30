import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { Link, useLocation } from "react-router-dom";
import { gsap } from "gsap";
import { useGSAP } from "@gsap/react";
import {
  ArrowLeft,
  FlaskConical,
  Layers,
  LayoutDashboard,
  Lock,
  LogOut,
  PlusCircle,
  RefreshCw,
  Settings2,
  ShieldCheck,
  UserCheck,
  X,
} from "lucide-react";
import { getHealth } from "../../lib/api";
import { usePartnerAuth } from "../../context/PartnerAuthContext";
import type { HealthResponse } from "../../types/kalki";
import type { GlassSettings } from "../ui/adjustable-glass-dashboard";

gsap.registerPlugin(useGSAP);

export type ConnectionState = "connecting" | "waking" | "connected" | "offline";

interface WorkspaceShellProps {
  breadcrumb: string;
  onRefresh?: () => void;
  onHealthUpdate?: (health: HealthResponse | null, state: ConnectionState) => void;
  children: ReactNode;
}

const DEFAULT_GLASS: GlassSettings = {
  blur: 22,
  opacity: 0.34,
  saturation: 1.25,
  tint: "#1b1d2a",
  edge: 0.58,
};

const STORAGE_KEY = "kalki_glass_settings";

const clamp = (value: number, min: number, max: number, fallback: number) =>
  Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;

function normalizeGlass(patch: Partial<GlassSettings>): GlassSettings {
  return {
    blur: clamp(patch.blur ?? DEFAULT_GLASS.blur, 0, 40, DEFAULT_GLASS.blur),
    opacity: clamp(patch.opacity ?? DEFAULT_GLASS.opacity, 0.08, 0.9, DEFAULT_GLASS.opacity),
    saturation: clamp(
      patch.saturation ?? DEFAULT_GLASS.saturation,
      0.5,
      2,
      DEFAULT_GLASS.saturation
    ),
    edge: clamp(patch.edge ?? DEFAULT_GLASS.edge, 0, 1, DEFAULT_GLASS.edge),
    tint: /^#[0-9a-f]{6}$/i.test(patch.tint ?? "") ? patch.tint! : DEFAULT_GLASS.tint,
  };
}

function loadStoredGlass(): GlassSettings {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_GLASS;
    return normalizeGlass(JSON.parse(raw) as Partial<GlassSettings>);
  } catch {
    return DEFAULT_GLASS;
  }
}

const NAV_ITEMS = [
  { to: "/desk", label: "Command Center", icon: LayoutDashboard, match: (p: string) => p === "/desk" || p.startsWith("/engagements") },
  { to: "/desk/new", label: "Commission Audit", icon: PlusCircle, match: (p: string) => p === "/desk/new" },
  { to: "/desk/evals", label: "Evaluation Lab", icon: FlaskConical, match: (p: string) => p === "/desk/evals" },
  { to: "/#boundary", label: "Trust Boundary", icon: ShieldCheck, match: () => false },
  { to: "/", label: "Firm Website", icon: ArrowLeft, match: () => false },
];

export default function WorkspaceShell({
  breadcrumb,
  onRefresh,
  onHealthUpdate,
  children,
}: WorkspaceShellProps) {
  const { pathname } = useLocation();
  const { partner, isAuthenticated, loading: authLoading, logout, openAuthModal } = usePartnerAuth();
  const rootRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const adjustTriggerRef = useRef<HTMLButtonElement>(null);
  const panelId = useId().replace(/:/g, "");

  const [connState, setConnState] = useState<ConnectionState>("connecting");
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [glass, setGlass] = useState<GlassSettings>(() =>
    typeof window !== "undefined" ? loadStoredGlass() : DEFAULT_GLASS
  );
  const [settingsOpen, setSettingsOpen] = useState(false);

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

  useEffect(() => {
    if (settingsOpen) {
      rootRef.current?.querySelector<HTMLButtonElement>(".kw-material button")?.focus();
    }
  }, [settingsOpen]);

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add("(prefers-reduced-motion: no-preference)", () => {
        const targets = contentRef.current?.querySelectorAll(
          ".metric-card, .queue-panel, .preset-card, .intake-panel, .detail-metrics-4 > div, .pipeline-stepper, .forensic-column, .gate-panel-card, .release-bar, .dossier-sheet"
        );
        if (!targets?.length) return;
        gsap.fromTo(
          targets,
          { y: 12, opacity: 0.45 },
          {
            y: 0,
            opacity: 1,
            duration: 0.44,
            stagger: 0.04,
            ease: "power3.out",
            clearProps: "transform,opacity",
          }
        );
      });
      return () => mm.revert();
    },
    { scope: rootRef, dependencies: [pathname], revertOnUpdate: true }
  );

  const updateGlass = useCallback((patch: Partial<GlassSettings>) => {
    setGlass((prev) => {
      const next = normalizeGlass({ ...prev, ...patch });
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage quota / privacy mode errors cleanly.
      }
      return next;
    });
  }, []);

  const closeSettings = useCallback(() => {
    setSettingsOpen(false);
    adjustTriggerRef.current?.focus();
  }, []);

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

  const shortCrumb = breadcrumb.replace(/^KALKI LLP\s*\/\s*/i, "");

  function renderDock(compact: boolean) {
    return (
      <nav
        className={compact ? "kw-rail kw-glass" : "kw-dock kw-glass"}
        aria-label={compact ? "Workspace rail" : "Workspace views"}
      >
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = item.match(pathname);
          return (
            <Link
              key={item.to}
              to={item.to}
              aria-label={compact ? item.label : undefined}
              title={item.label}
              aria-current={active ? "page" : undefined}
              className={active ? "is-active" : undefined}
            >
              <Icon size={compact ? 18 : 15} strokeWidth={1.75} aria-hidden="true" />
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>
    );
  }

  return (
    <div
      ref={rootRef}
      className="kw-root"
      style={
        {
          "--kw-blur": `${glass.blur}px`,
          "--kw-opacity": glass.opacity,
          "--kw-saturation": glass.saturation,
          "--kw-tint": glass.tint,
          "--kw-edge": glass.edge,
        } as CSSProperties
      }
      onKeyDown={(event) => {
        if (event.key === "Escape" && settingsOpen) {
          closeSettings();
        }
      }}
    >
      <div className="kw-backdrop" aria-hidden="true">
        <div className="kw-glow kw-glow-emerald" />
        <div className="kw-glow kw-glow-amber" />
        <div className="kw-grid" />
      </div>

      <div className="kw-workspace">
        <header className="kw-topbar kw-glass">
          <div className="kw-topbar-left">
            <Link to="/desk" className="kw-brand">
              <span className="kw-brand-icon" aria-hidden="true">
                <Layers size={16} strokeWidth={1.8} />
              </span>
              <strong>KALKI</strong>
              <span className="kw-brand-badge">LLP</span>
            </Link>
            <span className="kw-brand-divider" aria-hidden="true" />
            <span className="kw-crumb micro">{shortCrumb}</span>
          </div>

          <div className="kw-toolbar">
            <div
              className="kw-ledger-pill"
              title="Local ledger credit allowance — not Olostep provider balance"
            >
              <span className={`mode-pill ${health?.olostep_mode === "live" ? "mode-live" : ""}`}>
                {(health?.olostep_mode ?? "replay").toUpperCase()}
              </span>
              <span className="kw-ledger-nums telemetry">
                {budgetRemaining.toLocaleString()} / {budgetTotal.toLocaleString()} CR
              </span>
              <span className="kw-ledger-mini-bar" aria-hidden="true">
                <span style={{ width: `${budgetPct}%` }} />
              </span>
            </div>

            <div className={`conn-pill conn-${connState}`} role="status" aria-live="polite">
              <span className="conn-dot" aria-hidden="true" />
              <span>{statusLabel}</span>
            </div>

            <button
              ref={adjustTriggerRef}
              type="button"
              className={`kw-adjust-btn ${settingsOpen ? "is-open" : ""}`}
              aria-expanded={settingsOpen}
              aria-controls={`${panelId}-material`}
              onClick={() => setSettingsOpen((open) => !open)}
            >
              <Settings2 size={15} aria-hidden="true" />
              <span>Adjust glass</span>
            </button>

            <button
              type="button"
              className="kw-icon-btn"
              onClick={handleRefresh}
              aria-label="Refresh workspace telemetry"
              title="Refresh"
            >
              <RefreshCw size={15} aria-hidden="true" />
            </button>

            {authLoading ? (
              <span className="kw-partner-chip micro">Checking…</span>
            ) : isAuthenticated && partner ? (
              <div className="kw-partner-chip">
                <span className="kw-avatar" aria-hidden="true">
                  {partner.name.slice(0, 1).toUpperCase()}
                </span>
                <div className="kw-partner-meta">
                  <span className="kw-partner-name">{partner.name}</span>
                  <span className="micro safe">
                    <UserCheck size={10} aria-hidden="true" /> PARTNER
                  </span>
                </div>
                <button
                  type="button"
                  className="kw-signout-mini"
                  onClick={logout}
                  title="Sign out"
                  aria-label="Sign out"
                >
                  <LogOut size={13} aria-hidden="true" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="kw-signin-pill"
                onClick={openAuthModal}
              >
                <Lock size={13} aria-hidden="true" />
                <span>Partner Sign In</span>
              </button>
            )}
          </div>
        </header>

        <div className="kw-stage">
          {renderDock(true)}

          <main className="kw-main kw-glass">
            <div className="kw-mobile-nav">{renderDock(false)}</div>

            <div ref={contentRef} key={pathname} className="kw-content">
              {children}
            </div>

            <footer className="kw-footer">
              <span>
                <i aria-hidden="true" />
                <span>Kalki LLP · Evidence first. Human authority, always.</span>
              </span>
              <span className="telemetry">LOCAL LEDGER • NOT PROVIDER BALANCE</span>
            </footer>
          </main>
        </div>

        {settingsOpen && (
          <aside
            id={`${panelId}-material`}
            className="kw-material kw-glass"
            aria-label="Glass appearance"
          >
            <div className="kw-material-title">
              <div>
                <Settings2 size={17} aria-hidden="true" />
                <h2>Glass appearance</h2>
              </div>
              <button
                type="button"
                className="kw-icon-btn"
                aria-label="Close glass settings"
                onClick={closeSettings}
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>
            <p>Adjust the optical material across your Partner Desk.</p>

            <div className="kw-material-sample" aria-hidden="true">
              <Layers size={22} strokeWidth={1.3} />
              <span>Live material preview</span>
            </div>

            <div className="kw-presets" role="group" aria-label="Glass presets">
              {[
                { name: "Clear", value: { blur: 10, opacity: 0.14, saturation: 1.15, edge: 0.78 } },
                { name: "Frosted", value: DEFAULT_GLASS },
                { name: "Solid", value: { blur: 32, opacity: 0.82, saturation: 1.05, edge: 0.35 } },
              ].map((preset) => (
                <button
                  key={preset.name}
                  type="button"
                  onClick={() => updateGlass(preset.value)}
                >
                  {preset.name}
                </button>
              ))}
            </div>

            {[
              {
                key: "blur" as const,
                label: "Blur",
                min: 0,
                max: 40,
                step: 1,
                value: `${Math.round(glass.blur)} px`,
              },
              {
                key: "opacity" as const,
                label: "Opacity",
                min: 0.08,
                max: 0.9,
                step: 0.01,
                value: `${Math.round(glass.opacity * 100)}%`,
              },
              {
                key: "saturation" as const,
                label: "Saturation",
                min: 0.5,
                max: 2,
                step: 0.05,
                value: `${Math.round(glass.saturation * 100)}%`,
              },
              {
                key: "edge" as const,
                label: "Edge light",
                min: 0,
                max: 1,
                step: 0.05,
                value: `${Math.round(glass.edge * 100)}%`,
              },
            ].map((control) => (
              <label key={control.key} className="kw-range">
                <span>
                  {control.label}
                  <output className="telemetry">{control.value}</output>
                </span>
                <input
                  type="range"
                  aria-label={control.label}
                  min={control.min}
                  max={control.max}
                  step={control.step}
                  value={glass[control.key]}
                  onChange={(e) => updateGlass({ [control.key]: Number(e.target.value) })}
                />
              </label>
            ))}

            <label className="kw-tint">
              <span>Glass tint</span>
              <input
                type="color"
                aria-label="Glass tint"
                value={glass.tint}
                onChange={(e) => updateGlass({ tint: e.target.value })}
              />
            </label>

            <button
              type="button"
              className="kw-reset"
              onClick={() => updateGlass(DEFAULT_GLASS)}
            >
              Reset appearance
            </button>
          </aside>
        )}
      </div>

      <div className="kw-desktop-dock">{renderDock(false)}</div>
    </div>
  );
}
