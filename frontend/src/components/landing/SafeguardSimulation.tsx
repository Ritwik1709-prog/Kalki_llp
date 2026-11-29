import { useEffect, useRef, useState } from "react";

type Blk = { n: number; kind: string; detail: string; tone: string };
type P = { a: number; r: number; k: "q" | "i" | "c"; st: number; t: number; v: number };
type F = { x: number; y: number; vx: number; vy: number; l: number };

const INITIAL_BLOCKS: Blk[] = [
  { n: 411, kind: "REVIEW INITIALIZED", detail: "Monitoring public pages for evidence", tone: "" },
];

export default function SafeguardSimulation() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [blocks, setBlocks] = useState<Blk[]>(INITIAL_BLOCKS);
  const [stats, setStats] = useState({ q: 0, i: 0, c: 0 });

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const g = cv.getContext("2d");
    if (!g) return;

    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let n = 411,
      S = 0,
      raf = 0,
      on = true,
      last = performance.now(),
      acc = 0;
    const s = { q: 0, i: 0, c: 0 },
      ps: P[] = [],
      fs: F[] = [],
      fl = [0, 0, 0, 0],
      tm = { q: 0.2, i: 2.2, c: 3.5 };

    const add = (kind: string, detail: string, tone: string) => {
      const num = ++n;
      setBlocks((b) => [{ n: num, kind, detail, tone }, ...b].slice(0, 4));
      setStats({ ...s });
    };

    const frame = (now: number, dt: number) => {
      if (S <= 0) return;
      const cx = S / 2,
        R3 = S * 0.45,
        R2 = S * 0.31,
        R1 = S * 0.19,
        RC = S * 0.048;
      if (dt) {
        tm.q -= dt;
        tm.i -= dt;
        tm.c -= dt;
        if (tm.q <= 0) {
          tm.q = 0.5 + Math.random() * 0.4;
          ps.push({ a: Math.random() * 6.283, r: R3 * 1.05, k: "q", st: 0, t: 0, v: 0 });
        }
        if (tm.i <= 0) {
          tm.i = 5.5;
          ps.push({ a: Math.random() * 6.283, r: R3 * 1.05, k: "i", st: 0, t: 0, v: 0 });
        }
        if (tm.c <= 0 && !ps.some((p) => p.k === "c")) {
          tm.c = 9.5;
          ps.push({ a: -1.2 + Math.random() * 0.8, r: R3 * 1.05, k: "c", st: 0, t: 0, v: 0 });
        }
        for (let i = ps.length - 1; i >= 0; i--) {
          const p = ps[i];
          if (p.st === 0) {
            p.r -= S * (p.k === "i" ? 0.16 : 0.09) * dt;
            if (p.k === "i" && p.r <= R3) {
              for (let f = 0; f < 9; f++) {
                const a = p.a + (Math.random() - 0.5) * 1.4,
                  v = 40 + Math.random() * 60;
                fs.push({
                  x: cx + Math.cos(p.a) * R3,
                  y: cx + Math.sin(p.a) * R3,
                  vx: Math.cos(a) * v,
                  vy: Math.sin(a) * v,
                  l: 1,
                });
              }
              fl[0] = 1;
              s.i++;
              add("PAGE INSTRUCTION BLOCKED", "Untrusted web command quarantined", "risk");
              ps.splice(i, 1);
              continue;
            }
            if (p.k !== "i" && !p.v && p.r <= R2) {
              p.v = 1;
              fl[1] = 1;
              if (p.k === "q") s.q++;
            }
            if (p.k !== "i" && p.r <= R1) {
              if (p.k === "q") {
                fl[2] = 0.5;
                ps.splice(i, 1);
                continue;
              }
              p.st = 1;
              p.t = 0;
              p.r = R1;
              s.c++;
              fl[2] = 1;
            }
          } else if (p.st === 1) {
            p.t += dt;
            if (p.t > 3.4) p.st = 2;
          } else {
            p.r -= S * 0.14 * dt;
            if (p.r <= RC) {
              fl[3] = 1;
              add("PARTNER SIGN-OFF RECORDED", "Reviewed dossier approved for release", "safe");
              ps.splice(i, 1);
              continue;
            }
          }
        }
        fs.forEach((f) => {
          f.x += f.vx * dt;
          f.y += f.vy * dt;
          f.l -= dt * 1.2;
        });
        for (let i = fs.length - 1; i >= 0; i--) if (fs[i].l <= 0) fs.splice(i, 1);
        fl.forEach((_, k) => {
          fl[k] = Math.max(0, fl[k] - dt * 1.6);
        });
        acc += dt;
        if (acc > 0.8) {
          acc = 0;
          setStats({ ...s });
        }
      }
      g.clearRect(0, 0, S, S);
      g.lineWidth = 1;
      g.textAlign = "center";
      g.font = "9px 'JetBrains Mono',monospace";
      for (let k = 0; k < 72; k++) {
        const a = k * 0.0873 + now * 3e-5;
        g.strokeStyle = "rgba(255,255,255,.1)";
        g.beginPath();
        g.moveTo(cx + Math.cos(a) * (R3 + 6), cx + Math.sin(a) * (R3 + 6));
        g.lineTo(cx + Math.cos(a) * (R3 + 10), cx + Math.sin(a) * (R3 + 10));
        g.stroke();
      }
      g.setLineDash([3, 6]);
      g.strokeStyle = `rgba(${fl[0] ? "220,38,38" : "255,255,255"},${0.16 + fl[0] * 0.6})`;
      g.beginPath();
      g.arc(cx, cx, R3, 0, 6.283);
      g.stroke();
      g.setLineDash([]);
      g.strokeStyle = `rgba(${fl[1] ? "16,185,129" : "255,255,255"},${0.12 + fl[1] * 0.6})`;
      g.beginPath();
      g.arc(cx, cx, R2, 0, 6.283);
      g.stroke();
      g.strokeStyle = `rgba(217,119,6,${0.4 + fl[2] * 0.5})`;
      g.lineWidth = 1.5;
      g.beginPath();
      g.arc(cx, cx, R1, 0, 6.283);
      g.stroke();
      g.lineWidth = 1;
      g.fillStyle = `rgba(245,245,247,${0.1 + fl[3] * 0.8})`;
      g.beginPath();
      g.arc(cx, cx, RC, 0, 6.283);
      g.fill();
      g.fillStyle = "rgba(182,182,196,.9)";
      g.fillText("PUBLIC WEB PAGES", cx, cx - R3 + 16);
      g.fillText("EXACT QUOTE CHECK", cx, cx - R2 + 16);
      g.fillText("PARTNER GATE", cx, cx - R1 + 16);
      g.fillText("SIGNED DOSSIER", cx, cx + RC + 16);
      ps.forEach((p) => {
        const x = cx + Math.cos(p.a) * p.r,
          y = cx + Math.sin(p.a) * p.r,
          ox = Math.cos(p.a) * 12,
          oy = Math.sin(p.a) * 12;
        const col = p.k === "i" ? "220,38,38" : p.st ? "217,119,6" : p.v ? "16,185,129" : "190,190,200";
        g.strokeStyle = `rgba(${col},.35)`;
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x + ox, y + oy);
        g.stroke();
        g.fillStyle = `rgb(${col})`;
        g.beginPath();
        g.arc(x, y, p.k === "c" ? 3.4 + (p.st === 1 ? Math.sin(now * 0.008) : 0) : 2.2, 0, 6.283);
        g.fill();
        if (p.st === 1) {
          g.strokeStyle = "rgba(217,119,6,.9)";
          g.beginPath();
          g.arc(x, y, 9, -1.571, -1.571 + 6.283 * (p.t / 3.4));
          g.stroke();
        }
      });
      fs.forEach((f) => {
        g.fillStyle = `rgba(220,38,38,${f.l})`;
        g.fillRect(f.x, f.y, 2, 2);
      });
    };

    const size = () => {
      const nextSize = cv.clientWidth;
      if (nextSize <= 0) return;
      const d = Math.min(devicePixelRatio || 1, 2);
      S = nextSize;
      cv.width = S * d;
      cv.height = S * d;
      g.setTransform(d, 0, 0, d, 0, 0);
      if (still) frame(0, 0);
    };

    const loop = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      if (on && !document.hidden) frame(now, dt);
      raf = requestAnimationFrame(loop);
    };

    size();
    const ro = new ResizeObserver(size);
    ro.observe(cv);
    const io = new IntersectionObserver(([e]) => {
      on = e.isIntersecting;
    });
    io.observe(cv);
    if (!still) raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
    };
  }, []);

  return (
    <article className="safeguard-sim-card" aria-label="Interactive safeguard simulation">
      <span className="corner-mark tl" aria-hidden="true" />
      <span className="corner-mark tr" aria-hidden="true" />
      <span className="corner-mark bl" aria-hidden="true" />
      <span className="corner-mark br" aria-hidden="true" />

      <header className="prism-header">
        <div className="prism-title-group">
          <span className="micro">LIVE SAFEGUARD SIMULATION</span>
          <strong>Evidence &amp; Partner Gate Model</strong>
        </div>
        <span className="prism-status status-scan">
          <span className="status-led" aria-hidden="true" />
          Active Flow
        </span>
      </header>

      <div className="safeguard-sim-body">
        <figure className="chamber chamber-inline">
          <canvas
            ref={canvasRef}
            role="img"
            aria-label="Animated diagram showing public web pages passing through exact quote verification, serious findings pausing at the Partner gate, and misleading instructions being blocked."
          />
          <figcaption className="micro chamber-caption">
            CONCENTRIC VERIFICATION RINGS · ILLUSTRATIVE SIMULATION
          </figcaption>
        </figure>

        <div className="boundary-stats telemetry" aria-hidden="true">
          <span>
            <b>{stats.q}</b> quotes matched
          </span>
          <span>
            <b>{stats.i}</b> page tricks blocked
          </span>
          <span>
            <b>{stats.c}</b> held for Partner
          </span>
        </div>

        <ol className="ledger" aria-label="Illustrative governance log">
          {blocks.map((b) => (
            <li key={b.n} className={b.tone}>
              <span>#{b.n}</span>
              <strong>{b.kind}</strong>
              <i>{b.detail}</i>
            </li>
          ))}
        </ol>
      </div>
    </article>
  );
}
