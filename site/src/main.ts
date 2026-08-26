import cardData from "../../cards/cards.json";
import decisionData from "../../decisions/rulings.json";
import {
  pendingRulings, recordRuling, removeRuling, clearRulings,
  reviewerName, setReviewerName, exportPayload,
} from "./ruling-store";

type Card = (typeof cardData.cards)[number];
interface SyncedRuling {
  responseId: string;
  cardId: string;
  team: string;
  ruling: string;
  rationale?: string;
  respondent?: string;
  submitted?: string;
}

const SYNCED: SyncedRuling[] = (decisionData.rulings as SyncedRuling[]) ?? [];
const TEAMS: string[] = cardData.schema.teams;
const VERBS: string[] = cardData.schema.rulingVerbs;

const STATUS_LABEL: Record<string, string> = {
  "open": "Open for review",
  "seeded-accepted": "Accepted (standing decision)",
  "closed-unified": "Closed — unified",
  "closed-split": "Closed — context split",
};

const TYPE_LABEL: Record<string, string> = { concept: "Concept", field: "Field", metric: "Metric" };

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function rulingsHtml(cardId: string): string {
  const synced = SYNCED.filter((r) => r.cardId === cardId);
  const pending = pendingRulings().filter((r) => r.cardId === cardId);
  if (!synced.length && !pending.length) return "";
  const syncedItems = synced
    .map((r) => `<li><span class="team">${esc(r.team)}</span>
      <strong>${esc(r.ruling)}</strong>
      ${r.rationale ? `— ${esc(r.rationale)}` : ""}
      <span class="src">${esc(r.respondent ?? "")} ${esc(r.submitted ?? "")}</span></li>`)
    .join("");
  const pendingItems = pending
    .map((r) => `<li class="pending"><span class="team">${esc(r.team)}</span>
      <strong>${esc(r.ruling)}</strong>
      ${r.rationale ? `— ${esc(r.rationale)}` : ""}
      <span class="src">${esc(r.respondent ?? "")} · pending sync</span>
      <button class="rp-undo" data-rid="${r.responseId}" type="button">undo</button></li>`)
    .join("");
  const n = synced.length + pending.length;
  return `<h4>Rulings recorded (${n})</h4><ul class="rulings">${syncedItems}${pendingItems}</ul>`;
}

function rulingPanelHtml(c: Card): string {
  const teamOpts = TEAMS.map((t) =>
    `<option value="${esc(t)}">${esc(t)}${c.invitedTeams.includes(t) ? "" : " (not invited)"}</option>`).join("");
  const verbOpts = VERBS.map((v) => `<option value="${esc(v)}">${esc(v)}</option>`).join("");
  return `
  <div class="rule-panel" data-card="${c.id}">
    <h4>Record your team's ruling</h4>
    <div class="rule-row">
      <label>Team
        <select class="rp-team">${teamOpts}</select>
      </label>
      <label>Ruling
        <select class="rp-verb"><option value="">choose…</option>${verbOpts}</select>
      </label>
    </div>
    <label class="rp-rationale-label">Rationale <span class="rp-req" hidden>(required for this ruling)</span>
      <textarea class="rp-rationale" rows="2" placeholder="Why — one or two sentences. Required on Reject and Amend."></textarea>
    </label>
    <div class="rule-row">
      <button class="rule-btn rp-submit" type="button">Record ruling</button>
      <span class="rp-msg" role="status"></span>
    </div>
  </div>`;
}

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
      <div class="card-rulings">${rulingsHtml(c.id)}</div>
      <div class="footer">
        <span class="invited">Invited: ${teams}</span>
      </div>
      ${c.status === "open" ? rulingPanelHtml(c) : `<p class="frozen">Frozen — later changes supersede.</p>`}
    </div>
  </details>`;
}

function sessionBarHtml(): string {
  const n = pendingRulings().length;
  return `
  <div class="session-bar">
    <label class="sb-name">Your name
      <input class="sb-name-input" type="text" placeholder="stamped on your rulings" value="${esc(reviewerName())}">
    </label>
    <span class="sb-count">${n} ruling${n === 1 ? "" : "s"} recorded this session</span>
    <button class="rule-btn sb-export" type="button" ${n ? "" : "disabled"}>Download rulings file</button>
    <button class="sb-clear" type="button" ${n ? "" : "disabled"}>clear</button>
  </div>`;
}

function render(): void {
  const open = cardData.cards.filter((c) => c.status === "open");
  const settled = cardData.cards.filter((c) => c.status !== "open");

  document.querySelector<HTMLDivElement>("#app")!.innerHTML = `
<main>
  <header>
    <h1>LWI Definition Ledger</h1>
    <p class="nav-line"><a class="nav-link" href="explorer.html">Explore the data model — an interactive map of the objects and their conflicts →</a></p>
    <p class="tagline">Review the data concepts our platforms use and record your team's ruling
    right on the card: Accept, Amend, Reject, or Escalate — rationale required on Reject and Amend.
    Divergent team rulings are a legitimate outcome, not a failure.</p>
    <p class="tagline"><strong>How it works:</strong> rulings save in this browser as you go.
    When you're done, download the rulings file and send it to Daniel — imported rulings become
    part of the permanent record and appear for everyone.</p>
    ${sessionBarHtml()}
    <p class="coverage">Round one: ${cardData.cards.length} cards.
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
}

/** Re-render one card's rulings block and the session bar without collapsing open cards. */
function refresh(cardId?: string): void {
  if (cardId) {
    const el = document.querySelector(`#${cardId} .card-rulings`);
    if (el) el.innerHTML = rulingsHtml(cardId);
  }
  const bar = document.querySelector(".session-bar");
  if (bar) bar.outerHTML = sessionBarHtml();
}

render();

// Rationale requirement follows the chosen verb.
document.addEventListener("change", (ev) => {
  const sel = (ev.target as HTMLElement).closest<HTMLSelectElement>(".rp-verb");
  if (!sel) return;
  const panel = sel.closest<HTMLElement>(".rule-panel")!;
  const needsWhy = ["Reject", "Amend"].includes(sel.value);
  panel.querySelector<HTMLElement>(".rp-req")!.hidden = !needsWhy;
});

// Persist the reviewer name as they type it.
document.addEventListener("input", (ev) => {
  const inp = (ev.target as HTMLElement).closest<HTMLInputElement>(".sb-name-input");
  if (inp) setReviewerName(inp.value.trim());
});

document.addEventListener("click", (ev) => {
  const t = ev.target as HTMLElement;

  const submit = t.closest<HTMLButtonElement>(".rp-submit");
  if (submit) {
    const panel = submit.closest<HTMLElement>(".rule-panel")!;
    const cardId = panel.dataset.card!;
    const team = panel.querySelector<HTMLSelectElement>(".rp-team")!.value;
    const ruling = panel.querySelector<HTMLSelectElement>(".rp-verb")!.value;
    const rationaleEl = panel.querySelector<HTMLTextAreaElement>(".rp-rationale")!;
    const rationale = rationaleEl.value.trim();
    const msg = panel.querySelector<HTMLElement>(".rp-msg")!;

    if (!ruling) { msg.textContent = "Choose a ruling first."; return; }
    if (["Reject", "Amend"].includes(ruling) && !rationale) {
      msg.textContent = `${ruling} needs a rationale — one sentence is fine.`;
      return;
    }
    recordRuling({ cardId, team, ruling, rationale: rationale || undefined, respondent: reviewerName() || undefined });
    panel.querySelector<HTMLSelectElement>(".rp-verb")!.value = "";
    rationaleEl.value = "";
    msg.textContent = "Recorded — pending sync.";
    refresh(cardId);
    return;
  }

  const undo = t.closest<HTMLButtonElement>(".rp-undo");
  if (undo) {
    const rid = undo.dataset.rid!;
    const cardId = undo.closest<HTMLDetailsElement>(".card")!.id;
    removeRuling(rid);
    refresh(cardId);
    return;
  }

  if (t.closest(".sb-export")) {
    const blob = new Blob([exportPayload()], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    const stamp = new Date().toISOString().slice(0, 10);
    const who = (reviewerName() || "anonymous").toLowerCase().replace(/[^a-z0-9]+/g, "-");
    a.download = `rulings-${who}-${stamp}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    return;
  }

  if (t.closest(".sb-clear")) {
    if (confirm("Discard all rulings recorded in this browser? Only do this after your file has been imported.")) {
      clearRulings();
      render();
    }
  }
});
