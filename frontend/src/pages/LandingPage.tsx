import { lazy, Suspense, useCallback, useState, type MouseEvent } from "react";
import { Link } from "react-router-dom";
import { ArrowUpRight, FileText, Globe, Lock, Orbit, Scale, ShieldCheck } from "lucide-react";
import EvidenceField from "../components/landing/EvidenceField";
import HeroSection from "../components/landing/HeroSection";
import EconomicsStrip from "../components/landing/EconomicsStrip";
import { Navigation, Wordmark, navItems } from "../components/landing/Navigation";
import Boundary from "../components/landing/Boundary";
import { Lifecycle, Cases } from "../components/landing/Explorers";
import KalkiTitleFilm from "../components/landing/KalkiTitleFilm";

const SampleDossierDrawer = lazy(() => import("../components/landing/SampleDossierDrawer"));

const practiceAreas = [
  {
    code: "01",
    tag: "INDIA PRIVACY",
    title: "DPDP Act Readiness",
    copy: "Review consent notices, data fiduciary disclosures, and cross-border transfer statements against published vendor policies.",
    icon: ShieldCheck,
  },
  {
    code: "02",
    tag: "GLOBAL TRANSFERS",
    title: "GDPR & Subprocessor Audits",
    copy: "Cross-check EU data-residency assurances against live privacy policies and published subprocessor lists.",
    icon: Globe,
  },
  {
    code: "03",
    tag: "SECURITY POSTURE",
    title: "SOC 2 Vendor Due Diligence",
    copy: "Verify self-reported security answers against public trust portals, security pages, and breach disclosures.",
    icon: Lock,
  },
  {
    code: "04",
    tag: "REMEDIATION",
    title: "Contract Redline Drafting",
    copy: "Generate clear, clause-level contract amendments whenever a vendor's public policy contradicts their promise.",
    icon: FileText,
  },
];

export default function LandingPage() {
  const [dossierOpen, setDossierOpen] = useState(false);
  const [showFilm, setShowFilm] = useState(() => {
    if (typeof window === "undefined") return false;
    if (window.location.hash) return false;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return false;
    return true;
  });
  const [pageRevealed, setPageRevealed] = useState(() => !showFilm);
  const [brandDocked, setBrandDocked] = useState(() => !showFilm);

  const handlePageReveal = useCallback(() => setPageRevealed(true), []);
  const handleBrandDocked = useCallback(() => setBrandDocked(true), []);
  const handleFilmComplete = useCallback(() => setShowFilm(false), []);

  function handleCardMove(event: MouseEvent<HTMLElement>) {
    const el = event.currentTarget;
    const rect = el.getBoundingClientRect();
    el.style.setProperty("--mx", `${event.clientX - rect.left}px`);
    el.style.setProperty("--my", `${event.clientY - rect.top}px`);
  }

  return (
    <div className={`landing-page ${pageRevealed ? "is-revealed" : "is-pre-reveal"}`}>
      {showFilm && (
        <KalkiTitleFilm
          onPageReveal={handlePageReveal}
          onBrandDocked={handleBrandDocked}
          onComplete={handleFilmComplete}
        />
      )}
      <EvidenceField active={pageRevealed} />
      <Navigation brandDocked={brandDocked} pageRevealed={pageRevealed} />

      <main>
        <HeroSection onInspectDossier={() => setDossierOpen(true)} />
        <EconomicsStrip />

        <div className="wrap">
          <Lifecycle />
          <Cases onInspect={() => setDossierOpen(true)} drawerOpen={dossierOpen} />

          <section className="section" id="practice" aria-labelledby="practice-title">
            <div className="section-heading">
              <span className="eyebrow">PRACTICE AREAS</span>
              <h2 id="practice-title">
                Focused on the vendor risks
                <br />
                that actually matter.
              </h2>
              <p>
                Built for legal, privacy, and security teams reviewing third-party software vendors
                before onboarding or renewal.
              </p>
            </div>

            <div className="practice-quadrant">
              {practiceAreas.map((item) => {
                const Icon = item.icon;
                return (
                  <article key={item.title} className="practice-card" onMouseMove={handleCardMove}>
                    <div className="practice-card-top">
                      <span className="micro">
                        {item.code} · {item.tag}
                      </span>
                      <span className="practice-icon" aria-hidden="true">
                        <Icon size={16} />
                      </span>
                    </div>
                    <h3>{item.title}</h3>
                    <p>{item.copy}</p>
                  </article>
                );
              })}
            </div>
          </section>

          <Boundary />

          <section className="section walkthrough-portal" id="illustrations" aria-labelledby="walkthrough-title">
            <div className="section-heading">
              <span className="eyebrow">INTERACTIVE WALKTHROUGHS</span>
              <h2 id="walkthrough-title">
                Want to see the live animations
                <br />
                explained step by step?
              </h2>
              <p>
                Open our dedicated visual guide in a new tab to explore the live cross-examination
                card and safeguard boundary model in full detail—without cluttering this overview.
              </p>
            </div>

            <div className="portal-grid">
              <Link
                to="/illustrations#cross-examination"
                target="_blank"
                rel="noopener noreferrer"
                className="portal-card"
                onMouseMove={handleCardMove}
              >
                <div className="portal-card-top">
                  <span className="micro">WALKTHROUGH 01</span>
                  <span className="portal-icon" aria-hidden="true">
                    <Scale size={16} />
                  </span>
                </div>
                <h3>Live Cross-Examination Card</h3>
                <p>
                  Watch how a vendor questionnaire promise is matched against a published privacy
                  policy and paused automatically at the Partner Gate.
                </p>
                <span className="portal-link">
                  <span>Open in New Tab</span>
                  <ArrowUpRight size={15} />
                </span>
              </Link>

              <Link
                to="/illustrations#safeguard-model"
                target="_blank"
                rel="noopener noreferrer"
                className="portal-card"
                onMouseMove={handleCardMove}
              >
                <div className="portal-card-top">
                  <span className="micro">WALKTHROUGH 02</span>
                  <span className="portal-icon" aria-hidden="true">
                    <Orbit size={16} />
                  </span>
                </div>
                <h3>Interactive Safeguard Ring Model</h3>
                <p>
                  Explore the concentric verification simulation showing exact quote checks,
                  quarantined page tricks, and Partner sign-off.
                </p>
                <span className="portal-link">
                  <span>Open in New Tab</span>
                  <ArrowUpRight size={15} />
                </span>
              </Link>
            </div>
          </section>

          <section className="closing">
            <span className="eyebrow">THE NEW STANDARD OF DILIGENCE</span>
            <h2>
              Stop waiting <s className="strike">two weeks</s>
              <br />
              for vendor due diligence.
            </h2>
            <p className="closing-sub">
              Explore sample audits, inspect real policy comparisons, and see how the Managing
              Partner review desk works.
            </p>
            <Link className="button hero-primary-btn" to="/desk">
              <span>Launch Partner Desk</span>
              <ArrowUpRight size={17} />
            </Link>
          </section>
        </div>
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
            {navItems.map(([label, id]) => (
              <a href={`#${id}`} key={id}>
                {label}
              </a>
            ))}
            <Link to="/desk">Partner Desk</Link>
          </nav>
        </div>
        <div className="footer-bottom">
          <span>Kalki LLP · Compliance &amp; Vendor Diligence</span>
          <span>© {new Date().getFullYear()} Kalki LLP</span>
        </div>
      </footer>

      {dossierOpen && (
        <Suspense fallback={null}>
          <SampleDossierDrawer open={dossierOpen} onClose={() => setDossierOpen(false)} />
        </Suspense>
      )}
    </div>
  );
}
