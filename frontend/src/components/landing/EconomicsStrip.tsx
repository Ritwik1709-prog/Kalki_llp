import { type MouseEvent } from "react";

const metrics = [
  {
    figure: "Weeks → Minutes",
    title: "Rapid First-Pass Review",
    detail: "Reads public vendor policies in minutes instead of waiting weeks on email back-and-forth.",
  },
  {
    figure: "Word-for-Word",
    title: "Exact Quote Verification",
    detail: "Every finding cites the exact passage from the vendor's published page — never paraphrased guesses.",
  },
  {
    figure: "Zero Assumptions",
    title: "Openly Marked Gaps",
    detail: "When public documentation is silent or missing, the report flags it as unresolved.",
  },
  {
    figure: "Human Final Say",
    title: "Mandatory Partner Gate",
    detail: "Serious contradictions stop automatically until an accountable human Partner signs off.",
  },
];

export default function EconomicsStrip() {
  function handleMove(event: MouseEvent<HTMLDivElement>) {
    const card = event.currentTarget;
    const rect = card.getBoundingClientRect();
    card.style.setProperty("--mx", `${event.clientX - rect.left}px`);
    card.style.setProperty("--my", `${event.clientY - rect.top}px`);
  }

  return (
    <section className="institutional-economics assurance-strip" aria-labelledby="assurance-strip-title">
      <h2 id="assurance-strip-title" className="sr-only">
        Key practice advantages
      </h2>
      <div className="wrap">
        <div className="economics-grid assurance-grid">
          {metrics.map((item, idx) => (
            <div key={item.figure} className="assurance-cell" onMouseMove={handleMove}>
              <span className="cell-index">0{idx + 1}</span>
              <strong>{item.figure}</strong>
              <h3>{item.title}</h3>
              <p>{item.detail}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
