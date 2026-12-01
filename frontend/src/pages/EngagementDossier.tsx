import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Download,
  FileJson,
  Lock,
  Printer,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import WorkspaceShell from "../components/workspace/WorkspaceShell";
import { usePartnerAuth } from "../context/PartnerAuthContext";
import {
  ApiError,
  downloadSignedDossierJson,
  downloadSignedDossierPdf,
  getEngagementDetail,
} from "../lib/api";
import { safeExternalHref } from "../lib/audit";
import { verifyAuditChainCrypto, type CryptoAuditVerification } from "../lib/cryptoVerify";
import type { DetailResponse } from "../types/kalki";

interface UnresolvedGap {
  control_id?: string;
  source_url?: string;
  reason?: string;
  leads?: { url?: string; title?: string; description?: string }[];
}

export default function EngagementDossier() {
  const { id } = useParams<{ id: string }>();
  const { token, isAuthenticated, logout, openAuthModal } = usePartnerAuth();

  const [detail, setDetail] = useState<DetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [downloadingJson, setDownloadingJson] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [downloadedFile, setDownloadedFile] = useState<string | null>(null);
  const [cryptoCheck, setCryptoCheck] = useState<CryptoAuditVerification | null>(null);

  const triggerRefresh = useCallback(() => {
    setRefreshTick((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    let active = true;
    setLoading(true);
    setError(null);

    getEngagementDetail(id, controller.signal)
      .then((data) => {
        if (active) setDetail(data);
      })
      .catch((err) => {
        if (!active || (err instanceof Error && err.name === "AbortError")) return;
        setError(err instanceof ApiError ? err.message : "Failed to load compliance dossier.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [id, refreshTick]);

  const engagement = detail?.engagement;
  const data = (engagement?.data ?? {}) as Record<string, unknown>;
  const isSignedAndAuthorized =
    engagement?.status === "APPROVED" &&
    data.signed === true &&
    data.release_authorized === true;

  useEffect(() => {
    if (!detail || !engagement) {
      setCryptoCheck(null);
      return;
    }
    let active = true;
    verifyAuditChainCrypto(detail.audit_logs, engagement.audit_head).then((result) => {
      if (active) setCryptoCheck(result);
    });
    return () => {
      active = false;
    };
  }, [detail, engagement]);

  const activeFindings = useMemo(() => {
    if (!detail || !engagement) return [];
    return detail.findings.filter((f) => {
      const rawVer = f.data?.engagement_version;
      const ver = typeof rawVer === "number" ? rawVer : 1;
      return ver === engagement.version;
    });
  }, [detail, engagement]);

  const latestGate = useMemo(() => {
    if (!detail || detail.approval_gates.length === 0) return null;
    if (isSignedAndAuthorized && engagement) {
      const matchingApproved = detail.approval_gates.filter(
        (g) => g.status === "APPROVED" && g.reviewed_version === engagement.version
      );
      if (matchingApproved.length > 0) {
        return matchingApproved[matchingApproved.length - 1];
      }
    }
    return detail.approval_gates[detail.approval_gates.length - 1];
  }, [detail, isSignedAndAuthorized, engagement]);

  const unresolvedGaps = useMemo(
    () => (Array.isArray(data.unresolved) ? (data.unresolved as UnresolvedGap[]) : []),
    [data.unresolved]
  );

  const redlineFindings = useMemo(
    () => activeFindings.filter((f) => f.redline_original && f.redline_proposed),
    [activeFindings]
  );

  async function handleProtectedDownload(format: "pdf" | "json") {
    if (!id) return;
    setDownloadError(null);
    setDownloadedFile(null);

    if (!isAuthenticated || !token) {
      openAuthModal();
      return;
    }

    const setBusy = format === "pdf" ? setDownloadingPdf : setDownloadingJson;
    setBusy(true);
    try {
      const result =
        format === "pdf"
          ? await downloadSignedDossierPdf(id, token)
          : await downloadSignedDossierJson(id, token);
      setDownloadedFile(result.filename);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 401) {
          logout();
          openAuthModal();
          setDownloadError(`Your Partner session expired. Sign in to download the signed ${format.toUpperCase()}.`);
        } else {
          setDownloadError(err.message);
        }
      } else {
        setDownloadError(`Unable to download signed ${format.toUpperCase()}. Check backend connectivity.`);
      }
    } finally {
      setBusy(false);
    }
  }

  const targetHref = safeExternalHref(engagement?.target_url);

  return (
    <WorkspaceShell breadcrumb="KALKI LLP / COMPLIANCE DOSSIER" onRefresh={triggerRefresh}>
      <div className="back-link-row">
        <Link to={id ? `/engagements/${id}` : "/desk"} className="text-link">
          <ArrowLeft size={14} />
          <span>Back to Partner Desk</span>
        </Link>
      </div>

      {loading && !detail ? (
        <div className="queue-state-box" role="status">
          <div className="skeleton-line wide" />
          <div className="skeleton-line" />
          <p className="micro">Loading executive compliance dossier…</p>
        </div>
      ) : error && !detail ? (
        <div className="queue-state-box" role="alert">
          <ShieldAlert size={20} className="risk" />
          <h3>Unable to Load Dossier</h3>
          <p>{error}</p>
          <button type="button" className="button small" onClick={triggerRefresh}>
            <RefreshCw size={14} />
            <span>Retry</span>
          </button>
        </div>
      ) : detail && engagement ? (
        <>
          {/* Top Release Status & Export Bar */}
          <section
            className={`release-bar ${isSignedAndAuthorized ? "release-ok" : "release-blocked"}`}
            aria-label="Dossier release authorization"
          >
            <div className="release-status-copy">
              {isSignedAndAuthorized ? (
                <>
                  <CheckCircle2 size={20} className="safe" />
                  <div>
                    <strong>
                      SIGNED COMPLIANCE DOSSIER • RELEASE AUTHORIZED (v{engagement.version})
                    </strong>
                    <span>
                      Approved by {String(data.approved_by ?? latestGate?.decided_by ?? "Partner")}.
                    </span>
                  </div>
                </>
              ) : (
                <>
                  <Lock size={20} className="gate" />
                  <div>
                    <strong>
                      {Boolean(data.auto_revoked)
                        ? "AUTO-REVOKED BY DRIFT SENTINEL • RELEASE LOCKED"
                        : "UNSIGNED • RELEASE BLOCKED"}
                    </strong>
                    <span>
                      {Boolean(data.auto_revoked)
                        ? String(data.auto_revoke_reason ?? "Material post-approval policy drift detected; fresh Partner review required.")
                        : "Signed PDF export requires authenticated exact-version Managing Partner approval."}
                    </span>
                  </div>
                </>
              )}
            </div>

            <div className="release-actions">
              {isSignedAndAuthorized ? (
                <>
                  {!isAuthenticated ? (
                    <button type="button" className="button" onClick={openAuthModal}>
                      <Lock size={15} />
                      <span>Sign In to Download Signed Dossier</span>
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="button"
                        disabled={downloadingPdf || downloadingJson}
                        onClick={() => handleProtectedDownload("pdf")}
                      >
                        <Download size={15} />
                        <span>{downloadingPdf ? "Generating PDF…" : "Download Signed PDF"}</span>
                      </button>
                      <button
                        type="button"
                        className="subtle-button"
                        disabled={downloadingPdf || downloadingJson}
                        onClick={() => handleProtectedDownload("json")}
                      >
                        <FileJson size={15} />
                        <span>{downloadingJson ? "Exporting Proof…" : "Download Signed Proof (.json)"}</span>
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    className="subtle-button"
                    onClick={() => window.print()}
                  >
                    <Printer size={14} />
                    <span>Print</span>
                  </button>
                  <Link to={`/engagements/${engagement.id}`} className="subtle-button">
                    <ArrowLeft size={14} />
                    <span>Back to Partner Desk</span>
                  </Link>
                </>
              ) : (
                <>
                  <button type="button" className="subtle-button" disabled>
                    <Lock size={14} />
                    <span>Download Signed PDF (Locked)</span>
                  </button>
                  <button type="button" className="subtle-button" disabled>
                    <Lock size={14} />
                    <span>Download Signed Proof (.json) (Locked)</span>
                  </button>
                  <Link to={`/engagements/${engagement.id}`} className="button">
                    <span>Review at Partner Judgment Gate</span>
                    <ArrowRight size={15} />
                  </Link>
                </>
              )}
            </div>
          </section>

          {downloadError && (
            <div className="form-error-banner dossier-feedback" role="alert">
              <AlertTriangle size={15} />
              <span>{downloadError}</span>
            </div>
          )}

          {downloadedFile && (
            <div className="info-banner dossier-feedback" role="status">
              <CheckCircle2 size={15} className="safe" />
              <span>
                Signed dossier exported as <code>{downloadedFile}</code>.
              </span>
            </div>
          )}

          {/* Executive Dossier Document Sheet */}
          <article className="dossier-sheet" aria-label="Executive compliance dossier">
            <header className="dossier-sheet-header">
              <div className="dossier-sheet-kicker">
                <span className="micro">KALKI LLP • CONFIDENTIAL COMPLIANCE DOSSIER</span>
                <span
                  className={`status-pill ${isSignedAndAuthorized ? "pill-emerald" : "pill-amber"}`}
                >
                  {isSignedAndAuthorized ? "SIGNED" : "UNSIGNED DRAFT"}
                </span>
              </div>

              <h2>{engagement.vendor_name ?? "Vendor Compliance Review"}</h2>

              <dl className="dossier-meta-grid">
                <div>
                  <dt>ENGAGEMENT CODE</dt>
                  <dd className="telemetry">{engagement.code ?? engagement.id}</dd>
                </div>
                <div>
                  <dt>TARGET URL</dt>
                  <dd>
                    {targetHref ? (
                      <a href={targetHref} target="_blank" rel="noopener noreferrer" className="text-link">
                        {engagement.target_url}
                      </a>
                    ) : (
                      engagement.target_url ?? "N/A"
                    )}
                  </dd>
                </div>
                <div>
                  <dt>FRAMEWORK</dt>
                  <dd>{engagement.framework ?? "N/A"}</dd>
                </div>
                <div>
                  <dt>REVIEWED VERSION</dt>
                  <dd className="telemetry">v{engagement.version}</dd>
                </div>
                <div>
                  <dt>CREDITS RESERVED</dt>
                  <dd className="telemetry">{engagement.credits_used} CR</dd>
                </div>
                <div>
                  <dt>RISK SCORE</dt>
                  <dd
                    className={`telemetry ${
                      engagement.risk_score !== null && engagement.risk_score >= 70
                        ? "risk"
                        : engagement.risk_score !== null && engagement.risk_score >= 30
                          ? "gate"
                          : "safe"
                    }`}
                  >
                    {engagement.risk_score !== null ? `${engagement.risk_score} / 100` : "—"}
                  </dd>
                </div>
              </dl>
            </header>

            {/* Control & Findings Matrix */}
            <section className="dossier-section">
              <h3>Control &amp; Findings Matrix</h3>
              {activeFindings.length === 0 ? (
                <p className="muted-cell">No accepted findings recorded for this engagement.</p>
              ) : (
                <div className="matrix-scroll">
                  <table className="dossier-matrix-table">
                    <thead>
                      <tr>
                        <th>Control ID</th>
                        <th>Claim</th>
                        <th>Status</th>
                        <th>Severity</th>
                        <th>Partner Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {activeFindings.map((f) => (
                        <tr key={f.id}>
                          <td className="telemetry">{f.control_id ?? "—"}</td>
                          <td>{f.claim_text ?? "—"}</td>
                          <td>{f.status ?? "UNVERIFIED"}</td>
                          <td
                            className={
                              f.severity === "CRITICAL" || f.severity === "HIGH"
                                ? "risk"
                                : f.severity === "MEDIUM"
                                  ? "gate"
                                  : "safe"
                            }
                          >
                            {f.severity}
                          </td>
                          <td className="telemetry">{f.partner_status ?? "PENDING"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* Verbatim Citations Record */}
            <section className="dossier-section">
              <h3>Verbatim Citations Record</h3>
              {activeFindings.length === 0 ? (
                <p className="muted-cell">No verbatim citations recorded.</p>
              ) : (
                <div className="dossier-citations-stack">
                  {activeFindings.map((f, idx) => {
                    const webCite = f.citations[0] ?? {};
                    const citeHref = safeExternalHref(f.source_url);
                    return (
                      <section key={f.id} className="dossier-citation">
                        <span className="micro">
                          FINDING {idx + 1} • {f.control_id ?? "CONTROL"} • {f.severity}
                        </span>
                        <p className="citation-claim">
                          <strong>Vendor Claim:</strong> {f.claim_text ?? "N/A"}
                        </p>
                        <blockquote>“{f.verbatim_quote ?? "No quotation recorded."}”</blockquote>
                        <dl>
                          <dt>Source URL</dt>
                          <dd>
                            {citeHref ? (
                              <a href={citeHref} target="_blank" rel="noopener noreferrer">
                                <code>{f.source_url}</code>
                              </a>
                            ) : (
                              <code>{f.source_url ?? "N/A"}</code>
                            )}
                          </dd>
                          <dt>Retrieval Timestamp</dt>
                          <dd className="telemetry">{String(webCite.retrieved_at ?? "N/A")}</dd>
                          <dt>Content SHA-256</dt>
                          <dd className="telemetry">{String(webCite.content_sha256 ?? "N/A")}</dd>
                          <dt>Cache Key SHA-256</dt>
                          <dd className="telemetry">{String(webCite.cache_key_sha256 ?? "N/A")}</dd>
                        </dl>
                      </section>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Contract Redlines */}
            <section className="dossier-section">
              <h3>Proposed Contract Redlines</h3>
              {redlineFindings.length === 0 ? (
                <p className="muted-cell">No remediation clauses proposed for this engagement.</p>
              ) : (
                <div className="dossier-redlines-stack">
                  {redlineFindings.map((f) => (
                    <div key={f.id} className="finding-redline">
                      <span className="micro">{f.control_id ?? "CLAUSE REMEDIATION"}</span>
                      <p className="redline-del">
                        <del>{f.redline_original}</del>
                      </p>
                      <p className="redline-ins">
                        <ins>{f.redline_proposed}</ins>
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Unresolved Evidence Gaps */}
            <section className="dossier-section">
              <h3>Unresolved Evidence Gaps</h3>
              {unresolvedGaps.length === 0 ? (
                <p className="muted-cell">No unresolved evidence gaps recorded.</p>
              ) : (
                <ul className="gaps-list">
                  {unresolvedGaps.map((gap, index) => (
                    <li key={index}>
                      <div className="gap-row-top">
                        {gap.control_id && <code className="code-chip">{gap.control_id}</code>}
                        {gap.source_url && <code>{gap.source_url}</code>}
                      </div>
                      <p>{gap.reason ?? "Evidence missing or requires corroboration."}</p>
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
              )}
            </section>

            {/* Continuous Drift Sentinel & Regulatory Intel */}
            {((detail.monitors ?? []).length > 0 || Boolean(data.regulatory_intel)) && (
              <section className="dossier-section">
                <h3>Olostep Intelligence &amp; Drift Sentinel</h3>
                {Boolean(data.regulatory_intel) && (
                  <div className="dossier-intel-box">
                    <strong>Regulatory &amp; Enforcement Intelligence (/v1/answers)</strong>
                    <pre className="safe-pre">
                      {JSON.stringify((data.regulatory_intel as { answer?: unknown }).answer ?? {}, null, 2)}
                    </pre>
                  </div>
                )}
                {(detail.monitors ?? []).length > 0 && (
                  <ul className="gaps-list">
                    {(detail.monitors ?? []).map((mon) => (
                      <li key={mon.id}>
                        <div className="gap-row-top">
                          <span className={`status-pill ${mon.status === "DRIFT_DETECTED" ? "pill-crimson" : "pill-emerald"}`}>
                            {mon.status}
                          </span>
                          <code>{mon.source_url}</code>
                          <span className="micro">{mon.jurisdiction}</span>
                        </div>
                        {mon.drift_summary && <p>{mon.drift_summary}</p>}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}

            {/* Cryptographic Managing Partner Sign-Off Block */}
            <section className="dossier-section">
              <h3>Cryptographic Managing Partner Sign-Off</h3>
              <div className="signoff-block">
                <dl className="signoff-dl">
                  <dt>Reviewed Version</dt>
                  <dd className="telemetry">v{engagement.version}</dd>

                  <dt>Current Evidence SHA-256</dt>
                  <dd className="telemetry">{detail.current_evidence_version}</dd>

                  <dt>Audit Chain Head SHA-256</dt>
                  <dd className="telemetry">{engagement.audit_head ?? "N/A"}</dd>

                  <dt>Client-Side Cryptographic Verification</dt>
                  <dd>
                    {cryptoCheck?.valid ? (
                      <span className="status-pill pill-emerald crypto-verify-pill">
                        <ShieldCheck size={13} />
                        <span>
                          CRYPTOGRAPHICALLY VERIFIED • {cryptoCheck.checkedCount} ENTRIES (
                          {cryptoCheck.mode === "webcrypto-sha256"
                            ? "WEB CRYPTO SHA-256"
                            : "HASH LINKAGE"}
                          )
                        </span>
                      </span>
                    ) : cryptoCheck ? (
                      <span className="status-pill pill-crimson crypto-verify-pill">
                        <ShieldAlert size={13} />
                        <span>CHAIN VERIFICATION FAILED: {cryptoCheck.failureReason}</span>
                      </span>
                    ) : (
                      <span className="micro">Verifying SHA-256 chain…</span>
                    )}
                  </dd>

                  <dt>Authenticated Reviewer</dt>
                  <dd>
                    {isSignedAndAuthorized
                      ? String(data.approved_by ?? latestGate?.decided_by ?? "Partner")
                      : "Awaiting authenticated human review"}
                  </dd>

                  <dt>Decision &amp; Timestamp</dt>
                  <dd className="telemetry">
                    {isSignedAndAuthorized
                      ? `APPROVED • ${String(data.approved_at ?? latestGate?.decided_at ?? "")}`
                      : latestGate
                        ? `${latestGate.status} • ${latestGate.decided_at ?? latestGate.reviewed_at ?? "Not recorded"}`
                        : "Not recorded"}
                  </dd>

                  <dt>Partner Rationale</dt>
                  <dd>{latestGate?.rationale ?? "Not recorded"}</dd>

                  <dt>Cryptographic Signature SHA-256</dt>
                  <dd className={`telemetry ${isSignedAndAuthorized ? "safe" : "partner-pause"}`}>
                    {isSignedAndAuthorized
                      ? String(data.signature_sha256 ?? "N/A")
                      : "UNSIGNED • RELEASE BLOCKED"}
                  </dd>
                </dl>
              </div>
            </section>
          </article>
        </>
      ) : null}
    </WorkspaceShell>
  );
}
