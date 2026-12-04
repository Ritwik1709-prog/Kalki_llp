import { Link } from "react-router-dom";
import { ArrowUpRight, Menu, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

export const navItems: [string, string][] = [
  ["How It Works", "how-it-works"],
  ["Case Files", "cases"],
  ["Practice", "practice"],
  ["Safeguards", "boundary"],
  ["Walkthroughs", "illustrations"],
];

export interface WordmarkProps {
  to?: string;
  className?: string;
  isBrandAnchor?: boolean;
  docked?: boolean;
}

export function Wordmark({
  to = "/",
  className,
  isBrandAnchor = false,
  docked = true,
}: WordmarkProps) {
  return (
    <Link
      to={to}
      className={`wordmark${className ? ` ${className}` : ""}${
        isBrandAnchor && !docked ? " is-docking-hidden" : ""
      }`}
      data-kalki-brand-anchor={isBrandAnchor ? "true" : undefined}
      aria-hidden={isBrandAnchor && !docked ? true : undefined}
      tabIndex={isBrandAnchor && !docked ? -1 : undefined}
    >
      <svg
        viewBox="16 12 68 76"
        className="wordmark-mark"
        data-kalki-brand-mark={isBrandAnchor ? "true" : undefined}
        aria-hidden="true"
      >
        <polygon points="16,12 31,12 31,88 16,88" fill="currentColor" />
        <polygon points="63,12 84,12 48,48 36,48 36,39" fill="currentColor" />
        <polygon points="36,52 48,52 84,88 63,88 36,61" fill="currentColor" />
      </svg>
      KALKI <span>LLP</span>
    </Link>
  );
}

export interface NavigationProps {
  brandDocked?: boolean;
  pageRevealed?: boolean;
}

export function Navigation({ brandDocked = true, pageRevealed = true }: NavigationProps) {
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const menu = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape" && open) {
        setOpen(false);
        menu.current?.focus();
      }
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [open]);

  return (
    <header
      className={`navigation arch-nav ${scrolled ? "is-scrolled" : ""} ${
        pageRevealed ? "is-revealed" : "is-curtained"
      }`}
    >
      <div className="nav-inner">
        <Wordmark isBrandAnchor docked={brandDocked} />
        <nav className={open ? "nav-links open" : "nav-links"} aria-label="Primary">
          {navItems.map(([label, id]) => (
            <a key={id} href={`/#${id}`} onClick={() => setOpen(false)}>
              {label}
            </a>
          ))}
        </nav>
        <div className="nav-actions">
          <Link to="/desk" className="desk-link">
            Partner Desk
          </Link>
          <Link to="/desk" className="button small nav-cta">
            <span>Open Workspace</span>
            <ArrowUpRight size={14} />
          </Link>
          <button
            ref={menu}
            className="menu"
            aria-label="Toggle navigation"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            {open ? <X size={20} /> : <Menu size={20} />}
          </button>
        </div>
      </div>
    </header>
  );
}
