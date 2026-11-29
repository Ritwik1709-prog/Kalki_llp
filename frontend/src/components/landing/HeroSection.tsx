import { ArrowRight, ArrowUpRight, FileCheck2 } from "lucide-react";
import { Link } from "react-router-dom";

export default function HeroSection({ onInspectDossier }: { onInspectDossier?: () => void }) {
  return (
    <section className="hero editorial-hero wrap" aria-labelledby="hero-title">
      <div className="hero-copy">
        <div className="eyebrow-pill">
          <span className="pulse-dot" aria-hidden="true" />
          <span>AUTONOMOUS DUE DILIGENCE &amp; COMPLIANCE PRACTICE</span>
        </div>

        <h1 id="hero-title">
          Every vendor claim,
          <br />
          tested against
          <br />
          <em>published proof.</em>
        </h1>

        <p className="hero-lead">
          Kalki LLP investigates live privacy policies, security disclosures, and terms of service to
          verify what vendors actually promise. When a serious contradiction appears, work pauses
          automatically for a human Managing Partner to review and sign.
        </p>

        <div className="hero-actions">
          <Link className="button hero-primary-btn" to="/desk">
            <span>Open Partner Desk</span>
            <ArrowRight size={16} />
          </Link>
          <button type="button" className="ghost-action" onClick={() => onInspectDossier?.()}>
            <FileCheck2 size={16} />
            <span>Inspect Sample Dossier</span>
          </button>
          <Link
            to="/illustrations"
            target="_blank"
            rel="noopener noreferrer"
            className="text-link hero-walkthrough-link"
          >
            <span>See Interactive Walkthroughs</span>
            <ArrowUpRight size={15} />
          </Link>
        </div>

        <div className="hero-pillars" aria-label="Core assurances">
          <div>
            <strong>Verbatim proof</strong>
            <span>Exact quotes from live policies</span>
          </div>
          <div>
            <strong>Clear gaps</strong>
            <span>Missing evidence marked openly</span>
          </div>
          <div>
            <strong>Human authority</strong>
            <span>Partner sign-off before release</span>
          </div>
        </div>
      </div>
    </section>
  );
}
