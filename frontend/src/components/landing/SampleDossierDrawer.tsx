import { useEffect, useRef } from "react";
import { Lock, X } from "lucide-react";
import { showcaseCases } from "../../data/showcaseCases";

export default function SampleDossierDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (!open) return;
    const element = dialog.current!;
    const trigger = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    element.showModal();
    document.body.style.overflow = "hidden";
    return () => {
      element.close();
      document.body.style.overflow = overflow;
      trigger?.focus();
    };
  }, [open]);

  const residency = showcaseCases[1];

  return (
    <dialog
      ref={dialog}
      className="sample-drawer"
      aria-labelledby="dossier-title"
      aria-describedby="dossier-disclaimer"
      onKeyDown={(event) => {
        if (event.key !== "Tab") return;
        const controls = Array.from(
          event.currentTarget.querySelectorAll<HTMLElement>(
            'button,a[href],input,textarea,select,[tabindex="0"]'
          )
        );
        const first = controls[0],
          last = controls[controls.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        const bounds = event.currentTarget.getBoundingClientRect();
        if (
          event.target === event.currentTarget &&
          (event.clientX < bounds.left ||
            event.clientX > bounds.right ||
            event.clientY < bounds.top ||
            event.clientY > bounds.bottom)
        ) {
          onClose();
        }
      }}
    >
      <div className="modal-top">
        <span className="micro">KALKI LLP · SAMPLE COMPLIANCE DOSSIER</span>
        <button autoFocus className="subtle-button" aria-label="Close sample dossier" onClick={onClose}>
          <X size={18} />
        </button>
      </div>

      <p id="dossier-disclaimer" className="micro drawer-kicker">
        ILLUSTRATIVE SAMPLE REPORT · UNSIGNED DRAFT
      </p>
      <h2 id="dossier-title">Executive Audit Dossier</h2>
      <p className="drawer-subtitle">{residency.vendor} · Cross-Border Privacy &amp; Security Review</p>

      <div className="dossier-risk">
        <div className="risk-row">
          <span>OVERALL RISK RATING</span>
          <span className="partner-pause">
            <Lock size={12} aria-hidden="true" /> AWAITING PARTNER SIGN-OFF
          </span>
        </div>
        <strong>
          84 / 100 <span className="risk">CRITICAL CONFLICT</span>
        </strong>
      </div>

      <h3>Executive Summary</h3>
      <p>
        The vendor&apos;s security questionnaire states that all customer data stays strictly inside
        the European Union. However, Section 4.2 of their published privacy policy allows transfers
        to subprocessors in the United States. Onboarding should remain paused until transfer
        safeguards are added and a Managing Partner signs off.
      </p>

      <h3>Control Checklist</h3>
      <div className="matrix-scroll">
        <table>
          <thead>
            <tr>
              <th>Compliance Area</th>
              <th>What Was Found</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>DPDP · Transfer Disclosures</td>
              <td>Transfer language present; explicit consent notice missing</td>
              <td>UNRESOLVED</td>
            </tr>
            <tr>
              <td>GDPR · International Transfers</td>
              <td>Direct contradiction between questionnaire and privacy policy</td>
              <td className="risk">CRITICAL</td>
            </tr>
            <tr>
              <td>SOC 2 · Independent Assurance</td>
              <td>Current audit certificate not published on public trust page</td>
              <td>UNRESOLVED</td>
            </tr>
          </tbody>
        </table>
      </div>

      <h3>Verified Excerpts</h3>
      <p>
        Every finding pairs the vendor&apos;s original statement with the exact wording found in
        their public documentation.
      </p>

      <section className="dossier-citation">
        <span className="micro">CLAIM · VENDOR QUESTIONNAIRE</span>
        <blockquote>“{residency.claim}”</blockquote>
        <dl>
          <dt>Document</dt>
          <dd>Vendor Security Questionnaire</dd>
        </dl>
      </section>

      <section className="dossier-citation">
        <span className="micro">EVIDENCE · PUBLISHED PRIVACY POLICY</span>
        <blockquote>“{residency.quote}”</blockquote>
        <dl>
          <dt>Source Section</dt>
          <dd>{residency.source}</dd>
        </dl>
      </section>

      <h3>Suggested Contract Amendment</h3>
      <div className="redline">
        <p>
          <del>Transfers permitted at the processor’s discretion.</del>
        </p>
        <p className="addition">
          <ins>{residency.redline}</ins>
        </p>
      </div>

      <h3>Managing Partner Approval</h3>
      <div className="signoff-block">
        <dl>
          <dt>Reviewed Record</dt>
          <dd>Sample Draft v1 · Locked Pending Decision</dd>
          <dt>Assigned Reviewer</dt>
          <dd>Managing Partner (Human Sign-Off Required)</dd>
          <dt>Release Status</dt>
          <dd className="partner-pause">UNSIGNED · REPORT HELD AT PARTNER GATE</dd>
        </dl>
        <p>
          Final dossiers are issued only after an accountable Partner reviews the evidence and
          explicitly approves the exact report version.
        </p>
      </div>
    </dialog>
  );
}
