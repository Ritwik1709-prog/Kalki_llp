import { useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  FileSearch,
  Lock,
  RotateCcw,
  Scale,
} from "lucide-react";

const steps = [
  {
    at: 280,
    label: "Claim Intake",
    detail: "Parsed vendor statement on AI & data handling",
  },
  {
    at: 960,
    label: "Policy Lookup",
    detail: "Retrieved published privacy policy & terms",
  },
  {
    at: 1680,
    label: "Cross-Check",
    detail: "Compared promise against exact policy wording",
  },
  {
    at: 2350,
    label: "Partner Gate",
    detail: "Direct conflict flagged — paused for human decision",
  },
];

export default function HeroCrossExamCard({ onInspectDossier }: { onInspectDossier?: () => void }) {
  const [run, setRun] = useState(0);
  const [visible, setVisible] = useState(0);
  const [focusedStep, setFocusedStep] = useState<number | null>(null);

  useEffect(() => {
    window.dispatchEvent(new CustomEvent("kalki-trace", { detail: 0 }));
    const timers = steps.map((step, index) =>
      window.setTimeout(() => {
        setVisible(index + 1);
        window.dispatchEvent(new CustomEvent("kalki-trace", { detail: index + 1 }));
      }, step.at)
    );
    return () => timers.forEach(window.clearTimeout);
  }, [run]);

  const activeIndex = focusedStep !== null ? focusedStep : Math.max(0, visible - 1);
  const activeStep = steps[activeIndex] ?? steps[0];
  const halted = visible >= 4;

  return (
    <article
      className={`evidence-prism ${halted ? "is-halted" : ""}`}
      aria-label="Interactive evidence cross-examination preview"
    >
      <span className="corner-mark tl" aria-hidden="true" />
      <span className="corner-mark tr" aria-hidden="true" />
      <span className="corner-mark bl" aria-hidden="true" />
      <span className="corner-mark br" aria-hidden="true" />

      <header className="prism-header">
        <div className="prism-title-group">
          <span className="micro">ILLUSTRATIVE CROSS-EXAMINATION</span>
          <strong>Acme Analytics · Privacy &amp; Data Review</strong>
        </div>
        <div className="prism-controls">
          <span className={`prism-status ${halted ? "status-halt" : "status-scan"}`} role="status">
            <span className="status-led" aria-hidden="true" />
            {halted ? "Paused for Partner" : "Checking Record"}
          </span>
          <button
            type="button"
            className="prism-replay"
            onClick={() => {
              setFocusedStep(null);
              setVisible(0);
              setRun((value) => value + 1);
            }}
            aria-label="Replay cross-examination animation"
          >
            <RotateCcw size={13} />
            <span>Replay</span>
          </button>
        </div>
      </header>

      <div className="prism-rail" role="list" aria-label="Verification sequence">
        {steps.map((step, index) => {
          const reached = index < visible;
          const isCurrent = index === activeIndex && reached;
          return (
            <button
              key={step.label}
              type="button"
              role="listitem"
              className={`rail-node ${reached ? "is-reached" : ""} ${isCurrent ? "is-current" : ""} ${
                index === 3 && reached ? "is-gate" : ""
              }`}
              onClick={() => reached && setFocusedStep(index === focusedStep ? null : index)}
              aria-label={`${step.label}: ${step.detail}`}
            >
              <span className="rail-index">0{index + 1}</span>
              <span className="rail-label">{step.label}</span>
            </button>
          );
        })}
      </div>

      <div className="rail-caption">
        <span className="rail-caption-icon" aria-hidden="true">
          {activeIndex === 3 && halted ? (
            <AlertTriangle size={14} className="gate" />
          ) : activeIndex < 2 ? (
            <FileSearch size={14} />
          ) : (
            <Scale size={14} />
          )}
        </span>
        <span>{visible === 0 ? "Starting review…" : activeStep.detail}</span>
      </div>

      <div className="bilateral-sheet">
        <section className={`sheet-block sheet-claim ${visible >= 1 ? "is-lit" : ""}`}>
          <div className="sheet-label">
            <span>VENDOR QUESTIONNAIRE CLAIM</span>
            <span className="sheet-tag">
              <CheckCircle2 size={12} /> Stated Policy
            </span>
          </div>
          <blockquote>
            “Customer inputs are never shared with third-party AI model providers or external
            subprocessors.”
          </blockquote>
        </section>

        <div className={`conflict-bridge ${visible >= 3 ? "is-active" : ""}`} aria-hidden="true">
          <span className="bridge-line" />
          <span className="bridge-pill">
            {visible >= 3 ? "DIRECT CONTRADICTION FOUND" : "COMPARING WORDING"}
          </span>
          <span className="bridge-line" />
        </div>

        <section
          className={`sheet-block sheet-evidence ${visible >= 2 ? "is-lit" : ""} ${
            visible >= 3 ? "is-conflict" : ""
          }`}
        >
          <div className="sheet-label">
            <span>PUBLISHED PRIVACY POLICY · SECTION 4.2</span>
            <span className="sheet-tag risk">Verbatim Excerpt</span>
          </div>
          <blockquote>
            <mark>
              “We may transmit anonymized prompts and metadata to third-party analytics and
              foundation-model subprocessors…”
            </mark>
          </blockquote>
        </section>
      </div>

      <footer className={`prism-gate ${halted ? "is-locked" : ""}`}>
        <div className="gate-icon" aria-hidden="true">
          <Lock size={15} />
        </div>
        <div className="gate-copy">
          <strong>{halted ? "Managing Partner Sign-Off Required" : "Preparing Partner Gate"}</strong>
          <span>
            {halted
              ? "Release blocked automatically until a human Partner reviews the conflict."
              : "High-risk discrepancies never auto-approve."}
          </span>
        </div>
        {onInspectDossier && (
          <button type="button" className="gate-inspect" onClick={onInspectDossier}>
            <span>View Dossier</span>
            <ArrowUpRight size={14} />
          </button>
        )}
      </footer>
    </article>
  );
}
