import { Lock, Quote, ShieldCheck } from "lucide-react";

export default function Boundary() {
  return (
    <section className="boundary" id="boundary" aria-labelledby="boundary-title">
      <div className="boundary-copy" id="safeguards">
        <span className="eyebrow">BUILT-IN SAFEGUARDS</span>
        <h2 id="boundary-title">
          Unverified claims never pass.
          <br />
          Serious risks stop for a Partner.
        </h2>
        <p>
          Kalki treats every external web page as untrusted reference text. Only word-for-word
          matched excerpts enter the dossier, and critical discrepancies wait for human authority.
        </p>

        <div className="safeguard-pillars">
          <div className="safeguard-item">
            <Quote size={16} aria-hidden="true" />
            <div>
              <strong>Exact quote verification</strong>
              <span>Findings are accepted only when matched verbatim to the saved source page.</span>
            </div>
          </div>
          <div className="safeguard-item">
            <ShieldCheck size={16} aria-hidden="true" />
            <div>
              <strong>Read-only page isolation</strong>
              <span>
                Misleading instructions hidden inside vendor sites cannot alter scores or decisions.
              </span>
            </div>
          </div>
          <div className="safeguard-item">
            <Lock size={16} aria-hidden="true" />
            <div>
              <strong>Mandatory human approval</strong>
              <span>
                A named Managing Partner must review and approve before any dossier is released.
              </span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
