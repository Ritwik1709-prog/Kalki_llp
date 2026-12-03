import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  ArrowLeft,
  ChevronDown,
  Globe,
  Play,
  Plus,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Trash2,
} from "lucide-react";
import WorkspaceShell from "../components/workspace/WorkspaceShell";
import { ApiError, createEngagement, getPresets } from "../lib/api";
import type {
  ClaimInput,
  CreateEngagementPayload,
  Framework,
  HealthResponse,
  OlostepMode,
  PresetRecord,
} from "../types/kalki";

interface ClaimDraft extends ClaimInput {
  id: string;
  sourceTouched: boolean;
}

const SAMPLE_CLAIMS: Record<Framework, { control_id: string; text: string }[]> = {
  DPDP: [
    {
      control_id: "DPDP-SEC.5",
      text: "Clear, itemized privacy notices are published prior to collecting personal data from users.",
    },
    {
      control_id: "DPDP-SEC.16",
      text: "Personal data is transferred only to approved jurisdictions with explicit contractual safeguards.",
    },
    {
      control_id: "DPDP-SEC.8",
      text: "Reasonable technical safeguards including encryption at rest protect all stored personal data.",
    },
  ],
  GDPR: [
    {
      control_id: "GDPR-ART.13",
      text: "Our privacy policy discloses all processing purposes, retention periods, and data subject rights.",
    },
    {
      control_id: "GDPR-ART.28",
      text: "A current list of authorized subprocessors is published and updated prior to onboarding new processors.",
    },
    {
      control_id: "GDPR-ART.44",
      text: "All customer personal data remains within the European Economic Area with no unapproved transfers.",
    },
  ],
  SOC2: [
    {
      control_id: "SOC2-CC6.1",
      text: "Production databases and backups are encrypted at rest with AES-256 and TLS 1.2+ in transit.",
    },
    {
      control_id: "SOC2-CC6.7",
      text: "Customer inputs are isolated per tenant and are never used to train shared external AI models.",
    },
    {
      control_id: "SOC2-CC7.2",
      text: "Security incidents and material data breaches are disclosed publicly and notified promptly.",
    },
  ],
};

function defaultClaimSource(targetUrl: string): string {
  const trimmed = targetUrl.trim().replace(/\/+$/, "");
  return trimmed ? `${trimmed}/questionnaire` : "https://vendor.example/questionnaire";
}

function isValidHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function makeDraft(index: number, sourceUrl: string, controlId = "", text = ""): ClaimDraft {
  return {
    id: `claim-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 7)}`,
    control_id: controlId,
    text,
    source_url: sourceUrl,
    sourceTouched: false,
  };
}

export default function NewEngagement() {
  const navigate = useNavigate();

  const [activeTab, setActiveTab] = useState<"presets" | "custom">("presets");
  const [health, setHealth] = useState<HealthResponse | null>(null);

  // Presets state
  const [presets, setPresets] = useState<PresetRecord[] | null>(null);
  const [presetsLoading, setPresetsLoading] = useState(true);
  const [presetsError, setPresetsError] = useState<string | null>(null);
  const [presetsRefreshTick, setPresetsRefreshTick] = useState(0);
  const [expandedPreset, setExpandedPreset] = useState<string | null>(null);
  const [launchingPresetId, setLaunchingPresetId] = useState<string | null>(null);
  const [presetSubmitError, setPresetSubmitError] = useState<string | null>(null);

  // Custom audit state
  const [vendorName, setVendorName] = useState("");
  const [targetUrl, setTargetUrl] = useState("https://");
  const [framework, setFramework] = useState<Framework>("SOC2");
  const [geoCloakingCheck, setGeoCloakingCheck] = useState(false);
  const [executionMode, setExecutionMode] = useState<OlostepMode>("replay");
  const modeTouchedRef = useRef(false);
  const [claims, setClaims] = useState<ClaimDraft[]>(() => [
    makeDraft(0, defaultClaimSource("https://"), "SOC2-CC6.1", ""),
  ]);
  const [customSubmitting, setCustomSubmitting] = useState(false);
  const [customError, setCustomError] = useState<string | null>(null);

  const handleRefresh = useCallback(() => {
    setPresetsRefreshTick((n) => n + 1);
  }, []);

  const handleHealthUpdate = useCallback((nextHealth: HealthResponse | null) => {
    setHealth(nextHealth);
    if (!modeTouchedRef.current) {
      setExecutionMode(nextHealth?.olostep_mode === "live" ? "live" : "replay");
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setPresetsLoading(true);
    setPresetsError(null);

    getPresets(controller.signal)
      .then((list) => {
        if (!active) return;
        setPresets(list);
      })
      .catch((err) => {
        if (!active || (err instanceof Error && err.name === "AbortError")) return;
        setPresetsError(err instanceof ApiError ? err.message : "Unable to load presets from backend.");
      })
      .finally(() => {
        if (active) setPresetsLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [presetsRefreshTick]);

  async function handleRunPreset(presetId: string) {
    setLaunchingPresetId(presetId);
    setPresetSubmitError(null);
    try {
      const created = await createEngagement({ preset_id: presetId });
      navigate(`/engagements/${created.id}`);
    } catch (err) {
      setPresetSubmitError(
        err instanceof ApiError ? err.message : "Unable to start replay engagement."
      );
      setLaunchingPresetId(null);
    }
  }

  function handleTargetUrlChange(nextUrl: string) {
    setTargetUrl(nextUrl);
    const derived = defaultClaimSource(nextUrl);
    setClaims((prev) =>
      prev.map((c) => (c.sourceTouched ? c : { ...c, source_url: derived }))
    );
  }

  function handleAddClaim() {
    if (claims.length >= 30) return;
    setClaims((prev) => [
      ...prev,
      makeDraft(prev.length, defaultClaimSource(targetUrl), `${framework}-C${prev.length + 1}`, ""),
    ]);
  }

  function handleRemoveClaim(id: string) {
    if (claims.length <= 1) return;
    setClaims((prev) => prev.filter((item) => item.id !== id));
  }

  function handleLoadSampleClaims() {
    const source = defaultClaimSource(targetUrl);
    const template = SAMPLE_CLAIMS[framework];
    setClaims(
      template.map((item, idx) => makeDraft(idx, source, item.control_id, item.text))
    );
    setCustomError(null);
  }

  async function handleCustomSubmit(event: FormEvent) {
    event.preventDefault();
    setCustomError(null);

    const name = vendorName.trim();
    const url = targetUrl.trim();
    if (!name || name.length > 150) {
      setCustomError("Vendor name must be between 1 and 150 characters.");
      return;
    }
    if (!isValidHttpUrl(url) || url.length > 2048) {
      setCustomError("Target Vendor URL must be a valid http:// or https:// public URL.");
      return;
    }

    const seenIds = new Set<string>();
    const preparedClaims: ClaimInput[] = [];
    for (let i = 0; i < claims.length; i++) {
      const row = claims[i];
      const cid = row.control_id.trim();
      const txt = row.text.trim();
      const src = row.source_url.trim();
      if (!cid || cid.length > 100) {
        setCustomError(`Claim #${i + 1}: Control ID is required (max 100 characters).`);
        return;
      }
      if (seenIds.has(cid)) {
        setCustomError(`Duplicate Control ID "${cid}". Control IDs must be unique.`);
        return;
      }
      seenIds.add(cid);
      if (!txt || txt.length > 10000) {
        setCustomError(`Claim #${i + 1}: Vendor claim text is required (max 10,000 characters).`);
        return;
      }
      if (!isValidHttpUrl(src)) {
        setCustomError(`Claim #${i + 1}: Claim Source URL must start with http:// or https://.`);
        return;
      }
      preparedClaims.push({ control_id: cid, text: txt, source_url: src });
    }

    const payload: CreateEngagementPayload = {
      vendor_name: name,
      target_url: url,
      framework,
      questionnaire: preparedClaims,
      geo_cloaking_check: geoCloakingCheck,
      ...(health?.olostep_mode === "live" ? { mode_override: executionMode } : {}),
    };

    setCustomSubmitting(true);
    try {
      const created = await createEngagement(payload);
      navigate(`/engagements/${created.id}`);
    } catch (err) {
      setCustomError(err instanceof ApiError ? err.message : "Failed to commission vendor audit.");
    } finally {
      setCustomSubmitting(false);
    }
  }

  const serverMode = health?.olostep_mode ?? "replay";

  return (
    <WorkspaceShell breadcrumb="KALKI LLP / COMMISSION AUDIT" onRefresh={handleRefresh} onHealthUpdate={handleHealthUpdate}>
      <div className="back-link-row">
        <Link to="/desk" className="text-link">
          <ArrowLeft size={14} />
          <span>Back to Command Center</span>
        </Link>
      </div>

      <header className="desk-heading">
        <div>
          <span className="eyebrow">AUDIT INTAKE &amp; COMMISSIONING</span>
          <h1>Commission Vendor Audit</h1>
          <p>
            Launch a zero-credit synthetic replay preset or configure a custom vendor due-diligence
            engagement.
          </p>
        </div>
      </header>

      <div className="intake-tabs" role="tablist" aria-label="Commissioning mode">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "presets"}
          className={`intake-tab ${activeTab === "presets" ? "is-active" : ""}`}
          onClick={() => setActiveTab("presets")}
        >
          <span>Replay Presets</span>
          <span className="micro">0 Credits • Instant Replay</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "custom"}
          className={`intake-tab ${activeTab === "custom" ? "is-active" : ""}`}
          onClick={() => setActiveTab("custom")}
        >
          <span>Custom Vendor Audit</span>
          <span className="micro">1–30 Atomic Claims</span>
        </button>
      </div>

      {activeTab === "presets" ? (
        <section className="intake-panel" role="tabpanel" aria-label="Replay presets">
          {presetSubmitError && (
            <div className="form-error-banner" role="alert">
              <ShieldAlert size={15} />
              <span>{presetSubmitError}</span>
            </div>
          )}

          {presetsLoading && !presets ? (
            <div className="queue-state-box" role="status">
              <div className="skeleton-line wide" />
              <div className="skeleton-line" />
              <p className="micro">Loading replay presets…</p>
            </div>
          ) : presetsError && !presets ? (
            <div className="queue-state-box" role="alert">
              <h3>Unable to Load Presets</h3>
              <p>{presetsError}</p>
              <button type="button" className="button small" onClick={handleRefresh}>
                <RefreshCw size={14} />
                <span>Retry</span>
              </button>
            </div>
          ) : (
            <div className="presets-grid">
              {(presets ?? []).map((preset) => {
                const isExpanded = expandedPreset === preset.id;
                const isLaunching = launchingPresetId === preset.id;
                const riskTone =
                  preset.expected_risk === "LOW"
                    ? "pill-emerald"
                    : preset.expected_risk === "MEDIUM"
                      ? "pill-amber"
                      : "pill-crimson";
                return (
                  <article key={preset.id} className="preset-card">
                    <div className="preset-card-top">
                      <div className="preset-badges">
                        <span className="framework-badge">{preset.framework}</span>
                        <span className="synthetic-badge">SYNTHETIC REPLAY</span>
                        {preset.geo_cloaking_check && (
                          <span className="status-pill pill-sky">
                            <Globe size={11} />
                            <span>GEO-CLOAKING AUDIT</span>
                          </span>
                        )}
                      </div>
                      <span className={`status-pill ${riskTone}`}>{preset.expected_risk}</span>
                    </div>

                    <h3>{preset.vendor_name}</h3>
                    <code className="preset-url">{preset.target_url}</code>
                    <p className="preset-desc">{preset.description}</p>

                    <div className="preset-claims-box">
                      <button
                        type="button"
                        className="claims-toggle"
                        aria-expanded={isExpanded}
                        onClick={() => setExpandedPreset(isExpanded ? null : preset.id)}
                      >
                        <span className="micro">
                          ATOMIC CLAIMS ({preset.questionnaire.length})
                        </span>
                        <ChevronDown
                          size={14}
                          className={isExpanded ? "chevron-open" : ""}
                        />
                      </button>

                      {isExpanded && (
                        <ul className="preset-claims-list">
                          {preset.questionnaire.map((claim) => (
                            <li key={claim.control_id}>
                              <code>{claim.control_id}</code>
                              <span>{claim.text}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    <div className="preset-card-footer">
                      <span className="micro">Expected: {preset.expected_status.replace(/_/g, " ")}</span>
                      <button
                        type="button"
                        className="button small"
                        disabled={launchingPresetId !== null}
                        onClick={() => handleRunPreset(preset.id)}
                      >
                        <Play size={13} />
                        <span>{isLaunching ? "Starting…" : "Run Replay Audit"}</span>
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      ) : (
        <section className="intake-panel" role="tabpanel" aria-label="Custom vendor audit">
          <form className="custom-audit-form" onSubmit={handleCustomSubmit} noValidate>
            {serverMode !== "live" ? (
              <div className="warning-banner" role="note">
                <AlertTriangle size={16} />
                <span>
                  Backend is currently running in <strong>{serverMode.toUpperCase()}</strong> mode.
                  External live domains will fail with <code>ReplayMiss</code> unless cached; set{" "}
                  <code>OLOSTEP_MODE=live</code> and <code>OLOSTEP_API_KEY</code> on the backend
                  (or Render) to scrape any live website.
                </span>
              </div>
            ) : (
              <div className="live-mode-panel">
                <div className="live-mode-head">
                  <div>
                    <label htmlFor="execution-mode-group">EXECUTION MODE</label>
                    <p className="micro">
                      Live engagements meter every Olostep operation transparently on the local ledger.
                    </p>
                  </div>
                  <div id="execution-mode-group" className="segmented-group" role="group">
                    {(["replay", "live"] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        aria-pressed={executionMode === m}
                        className={`seg-btn ${executionMode === m ? "is-active" : ""}`}
                        onClick={() => {
                          modeTouchedRef.current = true;
                          setExecutionMode(m);
                        }}
                      >
                        {m.toUpperCase()}
                      </button>
                    ))}
                  </div>
                </div>
                {executionMode === "live" && (
                  <div className="warning-banner" role="note">
                    <AlertTriangle size={15} />
                    <span>
                      Live mode dispatches bounded web discovery (up to 12 URLs), structured Answers intel, and optional regional scraping.
                    </span>
                  </div>
                )}
              </div>
            )}

            <div className="form-grid-2">
              <div className="form-field">
                <label htmlFor="vendor-name-input">VENDOR NAME</label>
                <input
                  id="vendor-name-input"
                  type="text"
                  maxLength={150}
                  placeholder="e.g. Acme Cloud Corp"
                  value={vendorName}
                  onChange={(e) => setVendorName(e.target.value)}
                  required
                />
              </div>

              <div className="form-field">
                <label htmlFor="target-url-input">TARGET VENDOR URL (PUBLIC HTTPS)</label>
                <input
                  id="target-url-input"
                  type="url"
                  maxLength={2048}
                  placeholder="https://vendor.example"
                  value={targetUrl}
                  onChange={(e) => handleTargetUrlChange(e.target.value)}
                  required
                />
              </div>
            </div>

            <div className="form-field">
              <label>COMPLIANCE FRAMEWORK</label>
              <div className="segmented-group" role="group" aria-label="Compliance framework">
                {(["DPDP", "GDPR", "SOC2"] as const).map((fw) => (
                  <button
                    key={fw}
                    type="button"
                    aria-pressed={framework === fw}
                    className={`seg-btn ${framework === fw ? "is-active" : ""}`}
                    onClick={() => setFramework(fw)}
                  >
                    {fw}
                  </button>
                ))}
              </div>
            </div>

            <div className="geo-toggle-card">
              <label className="geo-toggle-label">
                <input
                  type="checkbox"
                  checked={geoCloakingCheck}
                  onChange={(e) => setGeoCloakingCheck(e.target.checked)}
                />
                <div>
                  <div className="geo-toggle-title">
                    <Globe size={14} />
                    <span>Geo-Cloaking Sweep (IN / GB / US + Visual Proof)</span>
                  </div>
                  <p className="micro">
                    Scrape the vendor privacy policy from India, United Kingdom, and US residential
                    proxies with visual screenshot captures to detect jurisdictional cloaking.
                  </p>
                </div>
              </label>
            </div>

            <div className="claims-builder">
              <div className="claims-builder-head">
                <div>
                  <span className="micro">ATOMIC VENDOR CLAIMS ({claims.length} / 30)</span>
                  <p>Each questionnaire promise is verified independently against live policies.</p>
                </div>
                <div className="claims-builder-actions">
                  <button
                    type="button"
                    className="subtle-button"
                    onClick={handleLoadSampleClaims}
                  >
                    <Sparkles size={14} />
                    <span>Load Sample Claims</span>
                  </button>
                  <button
                    type="button"
                    className="subtle-button"
                    disabled={claims.length >= 30}
                    onClick={handleAddClaim}
                  >
                    <Plus size={14} />
                    <span>Add Claim</span>
                  </button>
                </div>
              </div>

              <div className="claims-rows">
                {claims.map((claim, idx) => (
                  <div key={claim.id} className="claim-builder-row">
                    <div className="claim-row-top">
                      <span className="micro">CLAIM #{idx + 1}</span>
                      <button
                        type="button"
                        className="remove-claim-btn"
                        disabled={claims.length <= 1}
                        aria-label={`Remove claim ${idx + 1}`}
                        onClick={() => handleRemoveClaim(claim.id)}
                      >
                        <Trash2 size={14} />
                        <span>Remove</span>
                      </button>
                    </div>

                    <div className="form-grid-2">
                      <div className="form-field">
                        <label htmlFor={`cid-${claim.id}`}>CONTROL ID</label>
                        <input
                          id={`cid-${claim.id}`}
                          type="text"
                          maxLength={100}
                          placeholder={`${framework}-CC6.1`}
                          value={claim.control_id}
                          onChange={(e) =>
                            setClaims((prev) =>
                              prev.map((c) =>
                                c.id === claim.id ? { ...c, control_id: e.target.value } : c
                              )
                            )
                          }
                          required
                        />
                      </div>

                      <div className="form-field">
                        <label htmlFor={`src-${claim.id}`}>CLAIM SOURCE URL</label>
                        <input
                          id={`src-${claim.id}`}
                          type="url"
                          maxLength={2048}
                          placeholder="https://vendor.example/questionnaire"
                          value={claim.source_url}
                          onChange={(e) =>
                            setClaims((prev) =>
                              prev.map((c) =>
                                c.id === claim.id
                                  ? { ...c, source_url: e.target.value, sourceTouched: true }
                                  : c
                              )
                            )
                          }
                          required
                        />
                      </div>
                    </div>

                    <div className="form-field">
                      <label htmlFor={`txt-${claim.id}`}>VENDOR SECURITY CLAIM</label>
                      <textarea
                        id={`txt-${claim.id}`}
                        rows={2}
                        maxLength={10000}
                        placeholder="State the exact claim from the vendor questionnaire..."
                        value={claim.text}
                        onChange={(e) =>
                          setClaims((prev) =>
                            prev.map((c) =>
                              c.id === claim.id ? { ...c, text: e.target.value } : c
                            )
                          )
                        }
                        required
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {customError && (
              <div className="form-error-banner" role="alert">
                <ShieldAlert size={15} />
                <span>{customError}</span>
              </div>
            )}

            <div className="custom-submit-row">
              <Link to="/desk" className="subtle-button">
                Cancel
              </Link>
              <button type="submit" className="button" disabled={customSubmitting}>
                <span>{customSubmitting ? "Commissioning…" : "Commission Vendor Audit"}</span>
              </button>
            </div>
          </form>
        </section>
      )}
    </WorkspaceShell>
  );
}
