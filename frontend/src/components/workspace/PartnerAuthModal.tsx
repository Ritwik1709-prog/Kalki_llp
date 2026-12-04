import { useEffect, useRef, useState, type FormEvent } from "react";
import { Lock, ShieldAlert, X } from "lucide-react";
import { usePartnerAuth } from "../../context/PartnerAuthContext";
import { ApiError } from "../../lib/api";
import "../../styles/workspace.css";

export default function PartnerAuthModal() {
  const { authModalOpen, closeAuthModal, login } = usePartnerAuth();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);

  const [partnerName, setPartnerName] = useState("");
  const [partnerEmail, setPartnerEmail] = useState("");
  const [passcode, setPasscode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (authModalOpen) {
      const trigger = document.activeElement as HTMLElement | null;
      const overflow = document.body.style.overflow;
      if (!el.open) el.showModal();
      document.body.style.overflow = "hidden";
      nameInputRef.current?.focus();
      return () => {
        if (el.open) el.close();
        document.body.style.overflow = overflow;
        trigger?.focus();
      };
    }
    return undefined;
  }, [authModalOpen]);

  function handleClose() {
    setPasscode("");
    setError(null);
    closeAuthModal();
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);

    const name = partnerName.trim();
    const email = partnerEmail.trim();
    if (name.length < 2) {
      setError("Enter your Managing Partner name (at least 2 characters).");
      return;
    }
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      setError("Enter a valid Partner email address.");
      return;
    }
    if (!passcode) {
      setError("Enter your Partner passcode.");
      return;
    }

    setSubmitting(true);
    try {
      await login({ partner_name: name, partner_email: email, passcode });
      setPasscode("");
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 401) {
          setError("Invalid Partner credentials. Please verify your passcode.");
        } else if (err.status === 503) {
          setError("Partner authentication is not configured on the server.");
        } else {
          setError(err.message);
        }
      } else {
        setError("Unable to reach the authentication service. Check backend status.");
      }
      setPasscode("");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="dossier-modal partner-auth-dialog"
      aria-labelledby="partner-auth-title"
      onCancel={(event) => {
        event.preventDefault();
        handleClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) handleClose();
      }}
    >
      <div className="modal-top">
        <span className="micro">KALKI LLP / HUMAN AUTHORITY LAYER</span>
        <button
          type="button"
          className="subtle-button"
          aria-label="Close Partner sign-in"
          onClick={handleClose}
        >
          <X size={18} />
        </button>
      </div>

      <h2 id="partner-auth-title">Managing Partner Sign-In</h2>
      <p>
        Authenticate to record binding Partner review decisions and export signed compliance
        dossiers.
      </p>

      <form className="auth-form" onSubmit={handleSubmit} noValidate>
        <div className="form-field">
          <label htmlFor="partner-name-input">MANAGING PARTNER NAME</label>
          <input
            ref={nameInputRef}
            id="partner-name-input"
            type="text"
            autoComplete="name"
            placeholder="e.g. Asha Rao"
            value={partnerName}
            onChange={(e) => setPartnerName(e.target.value)}
            required
          />
        </div>

        <div className="form-field">
          <label htmlFor="partner-email-input">PARTNER EMAIL</label>
          <input
            id="partner-email-input"
            type="email"
            autoComplete="email"
            placeholder="partner@firm.com"
            value={partnerEmail}
            onChange={(e) => setPartnerEmail(e.target.value)}
            required
          />
        </div>

        <div className="form-field">
          <label htmlFor="partner-passcode-input">PARTNER PASSCODE</label>
          <input
            id="partner-passcode-input"
            type="password"
            autoComplete="current-password"
            placeholder="Enter Partner passcode"
            value={passcode}
            onChange={(e) => setPasscode(e.target.value)}
            required
          />
        </div>

        {error && (
          <div className="form-error-banner" role="alert">
            <ShieldAlert size={15} />
            <span>{error}</span>
          </div>
        )}

        <div className="auth-actions">
          <button type="button" className="subtle-button" onClick={handleClose}>
            Cancel
          </button>
          <button type="submit" className="button" disabled={submitting}>
            <Lock size={15} />
            <span>{submitting ? "Verifying…" : "Sign In as Partner"}</span>
          </button>
        </div>
      </form>
    </dialog>
  );
}
