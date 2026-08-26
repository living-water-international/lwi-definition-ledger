import cardData from "../../cards/cards.json";
import { TARGET, rulingUrl } from "./ruling-adapter";

type Card = (typeof cardData.cards)[number];

const STATUS_LABEL: Record<string, string> = {
  "open": "Open for review",
  "seeded-accepted": "Accepted (standing decision)",
  "closed-unified": "Closed — unified",
  "closed-split": "Closed — context split",
};

const TYPE_LABEL: Record<string, string> = { concept: "Concept", field: "Field", metric: "Metric" };

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function cardHtml(c: Card): string {
  const teams = c.invitedTeams.map((t) => `<span class="team">${esc(t)}</span>`).join("");
  const evidence = c.evidence
    .map((e) => `<li>${esc(e.claim)}<div class="src">${esc(e.src)}</div></li>`)
    .join("");
  const candidates = c.candidates
    .map((k) => `<li><span class="cand-src">${esc(k.source)}</span> ${esc(k.definition)}</li>`)
    .join("");
  return `
  <details class="card" id="${c.id}">
    <summary>
      <span class="chip type-${c.type}">${TYPE_LABEL[c.type] ?? c.type}</span>
      <span class="card-title">${esc(c.title)}</span>
      <span class="chip status-${c.status}">${STATUS_LABEL[c.status] ?? c.status}</span>
    </summary>
    <div class="body">
      <p class="summary-text">${esc(c.summary)}</p>
      <h4>Evidence</h4>
      <ul class="evidence">${evidence}</ul>
      <h4>Candidate definitions</h4>
      <ul class="candidates">${candidates}</ul>
      <h4>Proposal</h4>
      <p class="proposal">${esc(c.proposal)}</p>
      <div class="footer">
        <span class="invited">Invited: ${teams}</span>
        ${c.status === "open"
          ? `<a class="rule-btn" href="${rulingUrl(TARGET, c.id)}">Record your team's ruling</a>`
          : `<span class="frozen">Frozen — later changes supersede</span>`}
      </div>
    </div>
  </details>`;
}

const open = cardData.cards.filter((c) => c.status === "open");
const settled = cardData.cards.filter((c) => c.status !== "open");

document.querySelector<HTMLDivElement>("#app")!.innerHTML = `
<main>
  <header>
    <h1>LWI Definition Ledger</h1>
    <p class="tagline">Review the data concepts our platforms use. Record your team's ruling:
    Accept, Amend, Reject, or Escalate — rationale required on Reject and Amend.
    Divergent team rulings are a legitimate outcome, not a failure.</p>
    <p class="coverage">Round-one preview: ${cardData.cards.length} sample cards.
    This is NOT full coverage — the model has 119 objects and 4,708 fields; round one
    deliberately targets the contested and the load-bearing.</p>
  </header>
  <section>
    <h2>Open for review (${open.length})</h2>
    ${open.map(cardHtml).join("")}
  </section>
  <section>
    <h2>Standing decisions (${settled.length})</h2>
    ${settled.map(cardHtml).join("")}
  </section>
  <footer class="colophon">
    Evidence derives from the salesforce-production-main and pbi-dashboards-production
    mirrors plus read-only live aggregates. Metadata only — no donor or record data.
  </footer>
</main>`;
