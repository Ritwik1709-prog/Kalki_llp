import { useEffect, useState, type KeyboardEvent } from "react";
import { ArrowLeft, ArrowRight, CheckCircle2, FileText, Lock, Scale, ShieldAlert, Sparkles } from "lucide-react";
import { showcaseCases } from "../../data/showcaseCases";

function tabKeys(event: KeyboardEvent<HTMLDivElement>) {
  const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
  const index = tabs.indexOf(document.activeElement as HTMLButtonElement);
  let next = index;
  if (event.key === "ArrowRight" || event.key === "ArrowDown") next = (index + 1) % tabs.length;
  else if (event.key === "ArrowLeft" || event.key === "ArrowUp") next = (index - 1 + tabs.length) % tabs.length;
  else if (event.key === "Home") next = 0;
  else if (event.key === "End") next = tabs.length - 1;
  else return;
  event.preventDefault();
  tabs[next].focus();
  tabs[next].click();
}

interface StageItem {
  code: string;
  name: string;
  headline: string;
  summary: string;
  checks: string[];
  outputLabel: string;
  outputTitle: string;
  outputLines: [string, string][];
  badgeTone: "neutral" | "safe" | "amber";
  badgeText: string;
}

const stages: StageItem[] = [
  {
    code: "01",
    name: "Claim Intake",
    headline: "Turn vendor answers into clear, testable promises.",
    summary:
      "Every security questionnaire, RFP response, or sales assurance is broken down into individual compliance claims mapped to frameworks like DPDP, GDPR, and SOC 2.",
    checks: [
      "Extracts specific commitments on data location, encryption, and AI training",
      "Separates verifiable facts from vague marketing statements",
      "Assigns each claim a dedicated compliance check before web research begins",
    ],
    outputLabel: "STAGE RECORD",
    outputTitle: "Claim Parsed for Verification",
    outputLines: [
      ["Framework", "GDPR & DPDP"],
      ["Topic", "Data Residency & Transfers"],
      ["Vendor Promise", "Data stays exclusively within the EU"],
    ],
    badgeTone: "neutral",
    badgeText: "Ready for Evidence",
  },
  {
    code: "02",
    name: "Policy Discovery",
    headline: "Find the published policies behind the promise.",
    summary:
      "Kalki locates the vendor's live public compliance pages—privacy policy, security portal, terms of service, and subprocessor lists—and saves timestamped copies for audit review.",
    checks: [
      "Targets official privacy, security, trust, and terms pages directly",
      "Records the exact page address and retrieval time for every source",
      "Keeps downloaded pages strictly separated as read-only reference material",
    ],
    outputLabel: "SOURCES COLLECTED",
    outputTitle: "Public Documentation Indexed",
    outputLines: [
      ["Pages Checked", "Privacy, Security, Terms & Subprocessors"],
      ["Record Mode", "Timestamped exact page snapshots"],
      ["Missing Pages", "Flagged openly if unavailable"],
    ],
    badgeTone: "safe",
    badgeText: "Sources Captured",
  },
  {
    code: "03",
    name: "Cross-Examination",
    headline: "Compare every promise against exact wording.",
    summary:
      "Each vendor claim is tested side-by-side against the retrieved pages. Only findings backed by an exact, word-for-word quotation from the stored document are accepted.",
    checks: [
      "Matches every finding to a verbatim excerpt from the original page",
      "Rejects unsupported conclusions or unverified assumptions automatically",
      "Marks silent or missing policy areas as unresolved gaps",
    ],
    outputLabel: "VERIFICATION CHECK",
    outputTitle: "Exact-Quote Rule Enforced",
    outputLines: [
      ["Evidence Standard", "Word-for-word passage match required"],
      ["If Text Conflicts", "Claim and conflicting excerpt paired"],
      ["If Policy Is Silent", "Marked unresolved — never guessed"],
    ],
    badgeTone: "amber",
    badgeText: "Contradiction Found",
  },
  {
    code: "04",
    name: "Partner Gate",
    headline: "Automation pauses where human judgment begins.",
    summary:
      "Routine verified controls pass cleanly, but any high-risk or critical contradiction freezes the review automatically. Only an accountable human Managing Partner can decide how to proceed.",
    checks: [
      "Presents the vendor claim, exact conflicting quote, and risk rationale together",
      "Prevents automatic approvals or silent severity downgrades",
      "Allows the Partner to approve, reject, or send back for deeper review",
    ],
    outputLabel: "GOVERNANCE HOLD",
    outputTitle: "Awaiting Managing Partner Decision",
    outputLines: [
      ["Trigger", "High or Critical Policy Contradiction"],
      ["Report Release", "Locked until Partner sign-off"],
      ["Authority", "Named human reviewer + written rationale"],
    ],
    badgeTone: "amber",
    badgeText: "Paused for Human",
  },
  {
    code: "05",
    name: "Signed Dossier",
    headline: "Verified evidence becomes an actionable decision record.",
    summary:
      "Once the Managing Partner approves the exact reviewed version, Kalki compiles a clean compliance dossier with the overall risk rating, control matrix, and suggested contract edits.",
    checks: [
      "Executive risk summary with clear rationale for every rating",
      "Control-by-control matrix linking claims to verbatim source quotes",
      "Suggested contract redline clauses to close discovered policy gaps",
    ],
    outputLabel: "FINAL DELIVERABLE",
    outputTitle: "Partner-Approved Compliance Dossier",
    outputLines: [
      ["Includes", "Risk Score, Control Matrix & Redlines"],
      ["Integrity", "Approval bound to exact reviewed version"],
      ["Export", "Clean executive PDF & audit record"],
    ],
    badgeTone: "safe",
    badgeText: "Ready Upon Sign-Off",
  },
];

export function Lifecycle() {
  const [selected, setSelected] = useState(0);
  const stage = stages[selected];

  return (
    <section id="how-it-works" className="section">
      <div className="section-heading">
        <span className="eyebrow">HOW IT WORKS</span>
        <h2>Five clear stages from claim to signed dossier.</h2>
        <p>
          Walk through the full diligence process—from parsing a vendor&apos;s questionnaire answers
          to releasing a Partner-approved report.
        </p>
      </div>

      <div className="folio-shell">
        <div className="folio-rail" role="tablist" onKeyDown={tabKeys} aria-label="Diligence stages">
          {stages.map((item, i) => (
            <button
              key={item.code}
              role="tab"
              aria-selected={i === selected}
              aria-controls="stage-panel"
              id={`stage-${i}`}
              className={`folio-tab ${i === selected ? "is-active" : ""} ${i < selected ? "is-passed" : ""}`}
              onClick={() => setSelected(i)}
            >
              <span className="folio-step-num">{item.code}</span>
              <span className="folio-step-name">{item.name}</span>
            </button>
          ))}
        </div>

        <div
          key={selected}
          className="folio-panel"
          role="tabpanel"
          id="stage-panel"
          aria-labelledby={`stage-${selected}`}
        >
          <div className="folio-main">
            <div className="folio-kicker">
              <span>STAGE {stage.code} OF 05</span>
              <span className={`folio-badge tone-${stage.badgeTone}`}>{stage.badgeText}</span>
            </div>
            <h3>{stage.headline}</h3>
            <p className="folio-summary">{stage.summary}</p>

            <ul className="folio-checks">
              {stage.checks.map((line) => (
                <li key={line}>
                  <CheckCircle2 size={15} aria-hidden="true" />
                  <span>{line}</span>
                </li>
              ))}
            </ul>

            <div className="folio-nav">
              <button
                type="button"
                className="folio-nav-btn"
                disabled={selected === 0}
                onClick={() => setSelected((v) => Math.max(0, v - 1))}
              >
                <ArrowLeft size={14} />
                <span>Previous Stage</span>
              </button>
              <button
                type="button"
                className="folio-nav-btn"
                disabled={selected === stages.length - 1}
                onClick={() => setSelected((v) => Math.min(stages.length - 1, v + 1))}
              >
                <span>Next Stage</span>
                <ArrowRight size={14} />
              </button>
            </div>
          </div>

          <aside className="folio-artifact" aria-label="Stage summary preview">
            <div className="artifact-top">
              <span className="micro">{stage.outputLabel}</span>
              <FileText size={14} aria-hidden="true" />
            </div>
            <h4>{stage.outputTitle}</h4>
            <dl className="artifact-list">
              {stage.outputLines.map(([label, val]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{val}</dd>
                </div>
              ))}
            </dl>
            <span className="artifact-foot">Illustrative workflow overview</span>
          </aside>
        </div>
      </div>
    </section>
  );
}

export function Cases({ onInspect, drawerOpen }: { onInspect: () => void; drawerOpen: boolean }) {
  const [selected, setSelected] = useState(1);

  useEffect(() => {
    const shortcut = (event: globalThis.KeyboardEvent) => {
      const target = event.target;
      if (
        drawerOpen ||
        event.defaultPrevented ||
        event.repeat ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        (target instanceof HTMLElement &&
          (target.isContentEditable || target.closest("input,textarea,select,[role=textbox]")))
      ) {
        return;
      }
      if (["1", "2", "3"].includes(event.key)) {
        event.preventDefault();
        setSelected(Number(event.key) - 1);
      }
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [drawerOpen]);

  const c = showcaseCases[selected];

  return (
    <section id="cases" className="section">
      <div className="section-heading">
        <span className="eyebrow">SAMPLE CASE FILES</span>
        <h2>See how contradictions surface in practice.</h2>
        <p>
          Explore three realistic review scenarios—from a verified control to a hidden policy
          conflict and a misleading webpage.
        </p>
      </div>

      <div className="case-selector" role="tablist" onKeyDown={tabKeys} aria-label="Sample cases">
        {showcaseCases.map((item, i) => (
          <button
            role="tab"
            aria-selected={selected === i}
            aria-controls="case-panel"
            key={item.name}
            onClick={() => setSelected(i)}
            className={`case-tab-card ${selected === i ? "is-active" : ""}`}
          >
            <div className="case-tab-meta">
              <span className="micro">CASE 0{i + 1}</span>
              <span className={`case-dot ${item.tone}`} aria-hidden="true" />
            </div>
            <strong>{item.name}</strong>
            <span className="case-tab-sub">{item.framework}</span>
          </button>
        ))}
      </div>

      <article key={selected} id="case-panel" className="judicial-bench" role="tabpanel" aria-label={c.name}>
        <header className="bench-header">
          <div className="bench-identity">
            <span className="micro">{c.vendor} · {c.control}</span>
            <span className={`bench-status ${c.tone}`}>
              {c.tone === "safe" ? <CheckCircle2 size={14} /> : <ShieldAlert size={14} />}
              {c.status}
            </span>
          </div>
          <p className="bench-finding">{c.finding}</p>
        </header>

        <div className="bench-split">
          <div className="bench-pane">
            <span className="pane-label">WHAT THE VENDOR CLAIMED</span>
            <blockquote>“{c.claim}”</blockquote>
            <span className="pane-note">Submitted in vendor security questionnaire</span>
          </div>

          <div className="bench-divider" aria-hidden="true">
            <span>
              <Scale size={14} />
            </span>
          </div>

          <div className={`bench-pane pane-evidence ${c.tone}`}>
            <span className="pane-label">EXACT QUOTE FOUND ON THEIR SITE</span>
            <blockquote>“{c.quote}”</blockquote>
            <span className="pane-note">Source: {c.source}</span>
          </div>
        </div>

        <div className="bench-resolution">
          <div className="resolution-header">
            <Sparkles size={14} aria-hidden="true" />
            <span>{selected === 1 ? "SUGGESTED CONTRACT FIX" : "RECOMMENDED NEXT STEP"}</span>
          </div>
          {selected === 1 && (
            <p className="redline-removed">
              <del>Transfers permitted at the processor’s discretion.</del>
            </p>
          )}
          <p className={selected === 1 ? "redline-added" : "resolution-text"}>{c.redline}</p>
        </div>

        <footer className="bench-footer">
          <div className="bench-gate-note">
            <Lock size={14} aria-hidden="true" />
            <span>{c.action}</span>
          </div>
          <button type="button" className="text-link bench-cta" onClick={onInspect}>
            <span>Inspect Full Sample Dossier</span>
            <ArrowRight size={15} />
          </button>
        </footer>
      </article>
    </section>
  );
}
