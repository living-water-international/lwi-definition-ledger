import cardData from "../../cards/cards.json";
import decisionData from "../../decisions/rulings.json";
import graph from "./explorer-graph.json";
import { groupOf } from "./decision-groups";
import {
  pendingRulings, recordRuling, removeRuling,
  pendingClosures, recordClosure, removeClosure, pendingClosureFor,
  clearAll, reviewerName, setReviewerName, exportPayload,
} from "./ruling-store";

type Card = (typeof cardData.cards)[number];
interface Ruling {
  responseId: string;
  cardId: string;
  team: string;
  ruling: string;
  rationale?: string;
  respondent?: string;
  submitted?: string;
  recordedAt?: string;
  pending?: boolean;
}

const TEAMS: string[] = cardData.schema.teams;
const VERBS: string[] = cardData.schema.rulingVerbs;
const CARD_REF = /\b(CON|FLD|MET)-\d{3}\b/g;

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const cardById: Record<string, Card> = Object.fromEntries(cardData.cards.map((c) => [c.id, c]));

// ---------- enrichment joins (computed, never hand-authored) ----------

const nodesById = Object.fromEntries(graph.nodes.map((n) => [n.id, n]));
const conflictsByCard: Record<string, typeof graph.conflicts> = {};
for (const c of graph.conflicts) {
  if (!c.cardId) continue;
  (conflictsByCard[c.cardId] = conflictsByCard[c.cardId] || []).push(c);
}

function enrich(c: Card) {
  const conflicts = conflictsByCard[c.id] ?? [];
  const entIds = [...new Set(conflicts.flatMap((x) => x.entityIds))];
  const entities = entIds
    .map((id) => nodesById[id])
    .filter(Boolean)
    .map((n) => ({ id: n.id, label: n.label || n.id, recordCount: n.recordCount as number | null }))
    .sort((a, b) => (b.recordCount ?? 0) - (a.recordCount ?? 0));
  const records = entities.reduce((s, e) => s + (e.recordCount ?? 0), 0);
  const fwMap = new Map<string, string>();
  for (const k of c.candidates) {
    if (k.source === "internal") continue;
    const conf = (k as { conformance?: string }).conformance ?? "standard";
    // extension/divergent outranks standard for display
    if (!fwMap.has(k.source) || conf !== "standard") fwMap.set(k.source, conf);
  }
  const frameworks = [...fwMap.entries()].map(([f, conf]) =>
    conf === "extension" ? f + "/LWI" : conf === "divergent" ? f + " (divergent)" : f);
  const text = [c.summary, c.proposal, ...c.evidence.map((e) => e.claim),
    ...c.candidates.map((k) => k.definition + " " + (k.ref ?? ""))].join(" ");
  const related = [...new Set(text.match(CARD_REF) ?? [])].filter((id) => id !== c.id && cardById[id]);
  const g = groupOf(c.id);
  return {
    conflicts, entities, records, frameworks,
    internalOnly: frameworks.length === 0,
    related,
    group: g ? { label: g.label, platforms: g.platforms } : undefined,
  };
}

// ---------- rulings (synced + local pending) ----------

function allRulings(): Ruling[] {
  const synced = (decisionData.rulings as Ruling[]).map((r) => ({ ...r, pending: false }));
  const local = pendingRulings().map((r) => ({ ...r, submitted: r.recordedAt, pending: true }));
  return [...synced, ...local];
}

function rulingsFor(cardId: string): Ruling[] {
  return allRulings().filter((r) => r.cardId === cardId);
}

// ---------- review stage (derived; a pending local closure settles a card) ----------

type Stage = "awaiting" | "in-review" | "ready" | "settled";
const STAGE_META: Record<Stage, { label: string; hint: string }> = {
  "awaiting":  { label: "Awaiting review", hint: "no team has ruled yet" },
  "in-review": { label: "In review", hint: "some invited teams have ruled" },
  "ready":     { label: "Ready to close", hint: "every invited team has ruled — facilitator closes" },
  "settled":   { label: "Settled", hint: "closed or standing decisions — drag a card here to close it" },
};

function stageOf(c: Card): Stage {
  if (c.status !== "open") return "settled";
  if (pendingClosureFor(c.id)) return "settled";
  const ruledTeams = new Set(rulingsFor(c.id).map((r) => r.team));
  const ruledInvited = c.invitedTeams.filter((t) => ruledTeams.has(t));
  if (ruledInvited.length === 0) return "awaiting";
  if (ruledInvited.length >= c.invitedTeams.length) return "ready";
  return "in-review";
}

// ---------- board rendering ----------

let teamFilter = "All";

function tileHtml(c: Card): string {
  const e = enrich(c);
  const ruledTeams = new Set(rulingsFor(c.id).map((r) => r.team));
  const teamChips = c.invitedTeams
    .map((t) => `<span class="tchip ${ruledTeams.has(t) ? "ruled" : ""}" title="${esc(t)}${ruledTeams.has(t) ? " has ruled" : " — awaiting"}">${esc(t)}</span>`)
    .join("");
  const fw = e.internalOnly
    ? `<span class="fw internal">internal-only</span>`
    : e.frameworks.map((f) => `<span class="fw">${esc(f)}</span>`).join("");
  const pc = pendingClosureFor(c.id);
  const draggable = c.status === "open" && !pc;
  return `
  <button class="tile" data-card="${c.id}" type="button" ${draggable ? `draggable="true"` : ""}>
    <div class="tile-top">
      <span class="tid">${c.id}</span>
      <span class="ttype">${c.type}</span>
      ${e.group ? `<span class="tgroup">${esc(e.group.label)}</span>` : ""}
    </div>
    <div class="ttitle">${esc(c.title)}</div>
    <div class="tteams">${teamChips}</div>
    <div class="tfacts">
      ${e.records ? `<span>${e.records.toLocaleString()} recs</span>` : ""}
      ${e.conflicts.length ? `<span>⚠ ${e.conflicts.length}</span>` : ""}
      ${fw}
      ${pc ? `<span class="fw internal">${pc.outcome === "closed-split" ? "closing: split" : "closing: unified"} · pending sync</span>` : ""}
    </div>
  </button>`;
}

function boardHtml(): string {
  const visible = cardData.cards.filter((c) =>
    teamFilter === "All" || c.invitedTeams.includes(teamFilter));
  const byStage: Record<Stage, Card[]> = { "awaiting": [], "in-review": [], "ready": [], "settled": [] };
  for (const c of visible) byStage[stageOf(c)].push(c);
  // Unfiltered totals so a team filter never hides the size of the whole queue
  const totals: Record<Stage, number> = { "awaiting": 0, "in-review": 0, "ready": 0, "settled": 0 };
  for (const c of cardData.cards) totals[stageOf(c)]++;
  return (Object.keys(STAGE_META) as Stage[]).map((s) => `
    <div class="col col-${s}" data-stage="${s}">
      <div class="col-head">
        <span class="col-title">${STAGE_META[s].label}</span>
        <span class="col-count">${teamFilter === "All" ? byStage[s].length : byStage[s].length + " of " + totals[s]}</span>
        <div class="col-hint">${STAGE_META[s].hint}</div>
      </div>
      ${byStage[s].map(tileHtml).join("") || `<div class="col-empty">—</div>`}
    </div>`).join("");
}

function filterBarHtml(): string {
  return `<div class="filterbar">
    ${["All", ...TEAMS].map((t) =>
      `<button class="fbtn ${teamFilter === t ? "on" : ""}" data-team="${esc(t)}" type="button">${esc(t)}</button>`).join("")}
  </div>`;
}

function sessionBarHtml(): string {
  const n = pendingRulings().length;
  const m = pendingClosures().length;
  const parts = [`${n} ruling${n === 1 ? "" : "s"}`];
  if (m) parts.push(`${m} closure${m === 1 ? "" : "s"}`);
  const any = n + m > 0;
  return `
  <div class="session-bar">
    <label class="sb-name">Your name
      <input class="sb-name-input" type="text" placeholder="stamped on your rulings" value="${esc(reviewerName())}">
    </label>
    <span class="sb-count">${parts.join(" · ")} recorded this session</span>
    <button class="rule-btn sb-export" type="button" ${any ? "" : "disabled"}>Download rulings file</button>
    <button class="sb-clear" type="button" ${any ? "" : "disabled"}>clear</button>
  </div>`;
}

function render(): void {
  document.querySelector<HTMLDivElement>("#app")!.innerHTML = `
<main class="board-main">
  <header>
    <h1>LWI Definition Ledger</h1>
    <p class="nav-line"><a class="nav-link" href="explorer.html">Explore the data model →</a></p>
    <p class="tagline">Cards move right as invited teams record rulings. Rationale is required on
    Reject and Amend; divergent team rulings are a legitimate outcome, not a failure.
    Rulings save in this browser — download the file and send it to Daniel to make them permanent.</p>
    ${sessionBarHtml()}
    ${filterBarHtml()}
  </header>
  <div class="board">${boardHtml()}</div>
  <footer class="colophon">
    Round one: ${cardData.cards.length} cards — deliberately NOT full coverage (119 objects, 4,708 fields).
    Evidence derives from the salesforce-production-main and pbi-dashboards-production mirrors plus
    read-only live aggregates. Metadata only — no donor or record data.
  </footer>
</main>
<div class="overlay" id="overlay" hidden></div>
<div class="toast" id="toast" hidden></div>`;
}

function toast(msg: string): void {
  const t = document.getElementById("toast")!;
  t.textContent = msg;
  t.hidden = false;
  window.setTimeout(() => { t.hidden = true; }, 3200);
}

// ---------- closure dialog ----------

function closureDialogHtml(c: Card, warn: boolean): string {
  return `
  <div class="sheet closure-sheet" role="dialog" aria-label="Close ${c.id}">
    <button class="close" type="button" aria-label="Cancel">×</button>
    <h2>Close ${c.id}</h2>
    <p class="summary-text">${esc(c.title)}</p>
    ${warn ? `<p class="close-warn">Not every invited team has ruled yet. Closing now is a facilitator override — say why in the note.</p>` : ""}
    <div class="rule-row">
      <label>Outcome
        <select class="cl-outcome">
          <option value="closed-unified">Unified — teams converged on one ruling</option>
          <option value="closed-split">Context split — divergent rulings stand, each in its context</option>
        </select>
      </label>
    </div>
    <label class="rp-rationale-label">Closing note (optional${warn ? ", strongly encouraged" : ""})
      <textarea class="cl-note" rows="2" placeholder="One line on the outcome — it lands in the permanent record."></textarea>
    </label>
    <div class="rule-row">
      <button class="rule-btn cl-confirm" type="button" data-card="${c.id}">Close card — pending sync</button>
      <button class="sb-clear cl-cancel" type="button">cancel</button>
    </div>
  </div>`;
}

function openClosureDialog(cardId: string): void {
  const c = cardById[cardId];
  if (!c) return;
  if (c.status !== "open") { toast(`${cardId} is already settled.`); return; }
  if (pendingClosureFor(cardId)) { toast(`${cardId} already has a pending closure — undo it from the card first.`); return; }
  const warn = stageOf(c) !== "ready";
  const ov = document.getElementById("overlay")!;
  ov.innerHTML = closureDialogHtml(c, warn);
  ov.hidden = false;
}

// ---------- detail overlay ----------

function detailHtml(c: Card): string {
  const e = enrich(c);
  const rows = rulingsFor(c.id);
  const pc = pendingClosureFor(c.id);
  const rulingItems = rows.map((r) => `
    <li class="${r.pending ? "pending" : ""}"><span class="team">${esc(r.team)}</span>
      <strong>${esc(r.ruling)}</strong>
      ${r.rationale ? `— ${esc(r.rationale)}` : ""}
      <span class="src">${esc(r.respondent ?? "")} ${esc((r.submitted ?? "").slice(0, 10))}${r.pending ? " · pending sync" : ""}</span>
      ${r.pending ? `<button class="rp-undo" data-rid="${r.responseId}" type="button">undo</button>` : ""}
    </li>`).join("");
  const evidence = c.evidence.map((x) => `<li>${esc(x.claim)}<div class="src">${esc(x.src)}</div></li>`).join("");
  const candidates = c.candidates.map((k) => `<li><span class="cand-src">${esc(k.source)}</span> ${esc(k.definition)}</li>`).join("");
  const entities = e.entities.slice(0, 8).map((x) =>
    `<div class="entline"><span>${esc(x.label)}</span><span class="n">${x.recordCount == null ? "—" : x.recordCount.toLocaleString()}</span></div>`).join("");
  const conflicts = e.conflicts.map((x) => `<div class="confline">⚠ ${esc(x.title)}</div>`).join("");
  const related = e.related.map((id) => `<button class="rel-chip" data-card="${id}" type="button">${id}</button>`).join("");
  const closureBlock = pc ? `
    <div class="pending-closure">
      Closing as <strong>${pc.outcome === "closed-split" ? "context split" : "unified"}</strong>
      ${pc.note ? `— ${esc(pc.note)}` : ""}
      <span class="src">${esc(pc.closedBy ?? "")} · pending sync</span>
      <button class="rp-undo cl-undo" data-rid="${pc.responseId}" type="button">undo close</button>
    </div>` : "";
  const panel = c.status !== "open" || pc
    ? `<p class="frozen">${pc ? "" : "Frozen — later changes supersede."}</p>`
    : `
    <div class="rule-panel" data-card="${c.id}">
      <h4>Record your team's ruling</h4>
      <div class="rule-row">
        <label>Team <select class="rp-team">${TEAMS.map((t) =>
          `<option value="${esc(t)}">${esc(t)}${c.invitedTeams.includes(t) ? "" : " (not invited)"}</option>`).join("")}</select></label>
        <label>Ruling <select class="rp-verb"><option value="">choose…</option>${VERBS.map((v) =>
          `<option value="${esc(v)}">${esc(v)}</option>`).join("")}</select></label>
      </div>
      <label class="rp-rationale-label">Rationale <span class="rp-req" hidden>(required for this ruling)</span>
        <textarea class="rp-rationale" rows="2" placeholder="Why — one or two sentences. Required on Reject and Amend."></textarea>
      </label>
      <div class="rule-row">
        <button class="rule-btn rp-submit" type="button">Record ruling</button>
        <button class="sb-clear dt-close-card" data-card="${c.id}" type="button">close this card (facilitator)</button>
        <span class="rp-msg" role="status"></span>
      </div>
    </div>`;

  return `
  <div class="sheet" role="dialog" aria-label="${esc(c.title)}">
    <button class="close" type="button" aria-label="Close">×</button>
    <div class="tile-top">
      <span class="tid">${c.id}</span><span class="ttype">${c.type}</span>
      ${e.group ? `<span class="tgroup">${esc(e.group.label)} · ${e.group.platforms.join(" · ")}</span>` : ""}
      <span class="stage">${STAGE_META[stageOf(c)].label}</span>
    </div>
    <h2>${esc(c.title)}</h2>
    <p class="summary-text">${esc(c.summary)}</p>
    <div class="decide-strip">
      ${e.records ? `<div><b>${e.records.toLocaleString()}</b><span>records implicated</span></div>` : ""}
      <div><b>${e.conflicts.length}</b><span>conflicts governed</span></div>
      <div><b>${esc(e.internalOnly ? "internal-only" : e.frameworks.join(", "))}</b><span>framework coverage</span></div>
      <div><b>${c.invitedTeams.length}</b><span>teams invited</span></div>
    </div>
    ${closureBlock}
    ${conflicts ? `<h4>Conflicts this card settles</h4>${conflicts}` : ""}
    <h4>Evidence</h4><ul class="evidence">${evidence}</ul>
    <h4>Candidate definitions</h4><ul class="candidates">${candidates}</ul>
    <h4>Proposal</h4><p class="proposal">${esc(c.proposal)}</p>
    ${entities ? `<h4>Records at stake</h4>${entities}` : ""}
    ${related ? `<h4>Related cards</h4><div>${related}</div>` : ""}
    ${rows.length ? `<h4>Rulings recorded (${rows.length})</h4><ul class="rulings">${rulingItems}</ul>` : ""}
    ${panel}
  </div>`;
}

let openCardId: string | null = null;

function openDetail(id: string): void {
  const c = cardById[id];
  if (!c) return;
  openCardId = id;
  const ov = document.getElementById("overlay")!;
  ov.innerHTML = detailHtml(c);
  ov.hidden = false;
  history.replaceState(null, "", "#" + id);
}

function closeDetail(): void {
  openCardId = null;
  const ov = document.getElementById("overlay")!;
  ov.hidden = true;
  ov.innerHTML = "";
  history.replaceState(null, "", location.pathname);
}

function rerender(): void {
  render();
  if (openCardId) openDetail(openCardId);
}

render();
// Deep links (#CON-005) from the explorer and shared URLs open the overlay.
if (location.hash.length > 1) openDetail(location.hash.slice(1));

// ---------- drag & drop: the only meaningful drag is INTO Settled (= close) ----------

let draggedCard: string | null = null;

document.addEventListener("dragstart", (ev) => {
  const tile = (ev.target as HTMLElement).closest<HTMLElement>(".tile");
  if (!tile) return;
  draggedCard = tile.dataset.card!;
  ev.dataTransfer?.setData("text/plain", draggedCard);
  tile.classList.add("dragging");
  document.querySelector(".col-settled")?.classList.add("drop-ok");
});

document.addEventListener("dragend", (ev) => {
  (ev.target as HTMLElement).closest(".tile")?.classList.remove("dragging");
  document.querySelector(".col-settled")?.classList.remove("drop-ok", "drop-hover");
  draggedCard = null;
});

document.addEventListener("dragover", (ev) => {
  const col = (ev.target as HTMLElement).closest<HTMLElement>(".col");
  if (!col || !draggedCard) return;
  ev.preventDefault(); // allow drop everywhere so we can explain rejections
  if (col.dataset.stage === "settled") col.classList.add("drop-hover");
});

document.addEventListener("dragleave", (ev) => {
  const col = (ev.target as HTMLElement).closest<HTMLElement>(".col");
  if (col?.dataset.stage === "settled") col.classList.remove("drop-hover");
});

document.addEventListener("drop", (ev) => {
  const col = (ev.target as HTMLElement).closest<HTMLElement>(".col");
  if (!col || !draggedCard) return;
  ev.preventDefault();
  const cardId = draggedCard;
  const target = col.dataset.stage as Stage;
  const from = stageOf(cardById[cardId]);
  document.querySelector(".col-settled")?.classList.remove("drop-ok", "drop-hover");
  if (target === "settled") {
    openClosureDialog(cardId);
  } else if (target !== from) {
    toast("Columns are derived from rulings — record a ruling to move this card. Only dropping on Settled (= close) is an action.");
  }
});

// ---------- events ----------

document.addEventListener("change", (ev) => {
  const sel = (ev.target as HTMLElement).closest<HTMLSelectElement>(".rp-verb");
  if (!sel) return;
  const panel = sel.closest<HTMLElement>(".rule-panel")!;
  panel.querySelector<HTMLElement>(".rp-req")!.hidden = !["Reject", "Amend"].includes(sel.value);
});

document.addEventListener("input", (ev) => {
  const inp = (ev.target as HTMLElement).closest<HTMLInputElement>(".sb-name-input");
  if (inp) setReviewerName(inp.value.trim());
});

document.addEventListener("keydown", (ev) => {
  if (ev.key === "Escape" && !document.getElementById("overlay")!.hidden) closeDetail();
});

document.addEventListener("click", (ev) => {
  const t = ev.target as HTMLElement;

  const tile = t.closest<HTMLButtonElement>(".tile");
  if (tile) { openDetail(tile.dataset.card!); return; }

  const rel = t.closest<HTMLButtonElement>(".rel-chip");
  if (rel) { openDetail(rel.dataset.card!); return; }

  const clConfirm = t.closest<HTMLButtonElement>(".cl-confirm");
  if (clConfirm) {
    const cardId = clConfirm.dataset.card!;
    const sheet = clConfirm.closest<HTMLElement>(".closure-sheet")!;
    const outcome = sheet.querySelector<HTMLSelectElement>(".cl-outcome")!.value as "closed-unified" | "closed-split";
    const note = sheet.querySelector<HTMLTextAreaElement>(".cl-note")!.value.trim();
    recordClosure({ cardId, outcome, note: note || undefined, closedBy: reviewerName() || undefined });
    closeDetail();
    rerender();
    toast(`${cardId} closing as ${outcome === "closed-split" ? "context split" : "unified"} — pending sync. Undo from the card.`);
    return;
  }
  if (t.closest(".cl-cancel")) { closeDetail(); return; }

  const dtClose = t.closest<HTMLButtonElement>(".dt-close-card");
  if (dtClose) { openClosureDialog(dtClose.dataset.card!); return; }

  const clUndo = t.closest<HTMLButtonElement>(".cl-undo");
  if (clUndo) { removeClosure(clUndo.dataset.rid!); rerender(); return; }

  if (t.closest(".close") || (t as HTMLElement).id === "overlay") { closeDetail(); return; }

  const fbtn = t.closest<HTMLButtonElement>(".fbtn");
  if (fbtn) { teamFilter = fbtn.dataset.team!; rerender(); return; }

  const submit = t.closest<HTMLButtonElement>(".rp-submit");
  if (submit) {
    const panel = submit.closest<HTMLElement>(".rule-panel")!;
    const cardId = panel.dataset.card!;
    const team = panel.querySelector<HTMLSelectElement>(".rp-team")!.value;
    const ruling = panel.querySelector<HTMLSelectElement>(".rp-verb")!.value;
    const rationale = panel.querySelector<HTMLTextAreaElement>(".rp-rationale")!.value.trim();
    const msg = panel.querySelector<HTMLElement>(".rp-msg")!;
    if (!ruling) { msg.textContent = "Choose a ruling first."; return; }
    if (["Reject", "Amend"].includes(ruling) && !rationale) {
      msg.textContent = `${ruling} needs a rationale — one sentence is fine.`;
      return;
    }
    recordRuling({ cardId, team, ruling, rationale: rationale || undefined, respondent: reviewerName() || undefined });
    rerender();
    return;
  }

  const undo = t.closest<HTMLButtonElement>(".rp-undo");
  if (undo && !undo.classList.contains("cl-undo")) { removeRuling(undo.dataset.rid!); rerender(); return; }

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

  if (t.closest(".sb-clear") && !t.closest(".cl-cancel") && !t.closest(".dt-close-card")) {
    if (confirm("Discard all rulings AND closures recorded in this browser? Only do this after your file has been imported.")) {
      clearAll();
      rerender();
    }
  }
});
