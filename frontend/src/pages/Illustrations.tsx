import { useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, ArrowUpRight, CheckCircle2, Lock, Quote, ShieldAlert } from "lucide-react";
import EvidenceField from "../components/landing/EvidenceField";
import HeroCrossExamCard from "../components/landing/HeroCrossExamCard";
import SafeguardSimulation from "../components/landing/SafeguardSimulation";
import SampleDossierDrawer from "../components/landing/SampleDossierDrawer";
import { Wordmark } from "../components/landing/Navigation";

export default function Illustrations() {
  const [dossierOpen, setDossierOpen] = useState(false);

  return (
    <div className="landing-page illustrations-page">
      <EvidenceField />

      <header className="navigation arch-nav is-scrolled">
        <div className="nav-inner">
          <Wordmark />
          <nav className="nav-links" aria-label="Walkthrough sections">
            <a href="#cross-examination">Cross-Examination</a>
            <a href="#safeguard-model">Safeguard Model</a>
          </nav>
          <div className="nav-actions">
            <Link to="/" className="desk-link">
              <ArrowLeft size={14} style={{ display: "inline", marginRight: 6 }} />
              Firm Overview
            </Link>
            <Link to="/desk" className="button small nav-cta">
              <span>Partner Desk</span>
              <ArrowUpRight size={14} />
            </Link>
          </div>
        </div>
      </header>

      <main className="wrap illustrations-main">
        <section className="illustrations-hero editorial-hero" aria-labelledby="illus-title">
          <div className="hero-copy">
            <div className="eyebrow-pill">
              <span className="pulse-dot" aria-hidden="true" />
              <span>INTERACTIVE WALKTHROUGHS · ILLUSTRATIVE EXAMPLES</span>
            </div>
            <h1 id="illus-title">
              How Kalki verifies claims
              <br />
              <em>and enforces human judgment.</em>
            </h1>
            <p className="hero-lead">
              Explore the two core mechanisms behind every review in full detail: our live
              side-by-side policy cross-examination and our concentric safeguard boundary.
            </p>
          </div>
        </section>

        <section
          id="cross-examination"
          className="illustrations-showcase"
          aria-labelledby="cross-exam-heading"
        >
          <div className="showcase-explain">
            <span className="eyebrow">ILLUSTRATIVE 01 · EVIDENCE CROSS-EXAMINATION</span>
            <h2 id="cross-exam-heading">
              Side-by-side verification from questionnaire claim to Partner Gate.
            </h2>
            <p>
              Instead of taking a vendor&apos;s security questionnaire at face value, Kalki breaks
              every promise into an individual test, retrieves the matching section from the
              vendor&apos;s public documentation, and flags conflicts automatically.
            </p>

            <div className="explain-steps">
              <div className="explain-step">
                <span className="micro">01 · CLAIM INTAKE</span>
                <strong>Parse the vendor&apos;s stated promise</strong>
                <p>
                  Each statement (such as &ldquo;customer inputs are never shared with third-party AI
                  providers&rdquo;) is isolated as a specific, testable commitment.
                </p>
              </div>
              <div className="explain-step">
                <span className="micro">02 · POLICY LOOKUP</span>
                <strong>Retrieve live public documentation</strong>
                <p>
                  Kalki inspects the vendor&apos;s published privacy policy, security portal, and
                  terms, capturing exact source sections.
                </p>
              </div>
              <div className="explain-step">
                <span className="micro">03 · EXACT CROSS-CHECK</span>
                <strong>Highlight word-for-word contradictions</strong>
                <p>
                  Only verbatim wording from the published document counts as proof. Here, Section
                  4.2 directly contradicts the questionnaire answer.
                </p>
              </div>
              <div className="explain-step">
                <span className="micro">04 · PARTNER GATE</span>
                <strong>Automatic pause for human review</strong>
                <p>
                  Serious contradictions freeze the review automatically so a human Managing Partner
                  can inspect the evidence before any dossier is released.
                </p>
              </div>
            </div>
          </div>

          <div className="showcase-visual">
            <HeroCrossExamCard onInspectDossier={() => setDossierOpen(true)} />
          </div>
        </section>

        <section
          id="safeguard-model"
          className="illustrations-showcase"
          aria-labelledby="safeguard-heading"
        >
          <div className="showcase-explain">
            <span className="eyebrow">ILLUSTRATIVE 02 · THE TRUST BOUNDARY</span>
            <h2 id="safeguard-heading">
              How untrusted web pages are filtered before anything reaches a signed dossier.
            </h2>
            <p>
              External websites can be inaccurate, incomplete, or even contain hidden instructions
              meant to trick automated tools. This model shows how every piece of web text is
              checked layer by layer.
            </p>

            <div className="legend-grid">
              <div className="legend-item">
                <ShieldAlert size={16} className="risk" aria-hidden="true" />
                <div>
                  <strong>Outer Ring · Public Web Pages (Red Sparks)</strong>
                  <span>
                    Hidden directives or misleading commands found on a site are immediately
                    quarantined at the outer wall and never affect risk scores.
                  </span>
                </div>
              </div>
              <div className="legend-item">
                <Quote size={16} className="safe" aria-hidden="true" />
                <div>
                  <strong>Middle Ring · Exact Quote Check (Green Pulses)</strong>
                  <span>
                    Quotes only pass through when they match the saved original document word for
                    word. Unsupported guesses are rejected.
                  </span>
                </div>
              </div>
              <div className="legend-item">
                <Lock size={16} className="gate" aria-hidden="true" />
                <div>
                  <strong>Inner Ring · Partner Gate (Amber Hold)</strong>
                  <span>
                    Serious findings pause on the amber ring while waiting for a named human
                    Managing Partner to review and decide.
                  </span>
                </div>
              </div>
              <div className="legend-item">
                <CheckCircle2 size={16} aria-hidden="true" />
                <div>
                  <strong>Center Core · Signed Dossier</strong>
                  <span>
                    Only after explicit human approval does the reviewed record enter the final
                    signed compliance dossier.
                  </span>
                </div>
              </div>
            </div>
          </div>

          <div className="showcase-visual">
            <SafeguardSimulation />
          </div>
        </section>
      </main>

      <footer className="wrap firm-footer">
        <div className="footer-top">
          <div>
            <Wordmark />
            <p className="footer-tagline">
              Autonomous Vendor Due-Diligence &amp; Compliance Practice.
              <br />
              Evidence first. Human authority, always.
            </p>
          </div>
          <nav className="footer-nav" aria-label="Footer navigation">
            <Link to="/">Firm Overview</Link>
            <Link to="/desk">Partner Desk</Link>
          </nav>
        </div>
        <div className="footer-bottom">
          <span>Kalki LLP · Illustrative Architecture Walkthrough</span>
          <span>© {new Date().getFullYear()} Kalki LLP</span>
        </div>
      </footer>

      <SampleDossierDrawer open={dossierOpen} onClose={() => setDossierOpen(false)} />
    </div>
  );
}
