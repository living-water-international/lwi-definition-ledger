// Import a rulings file exported from the site ("Download rulings file")
// into decisions/rulings.json. Idempotent by responseId — re-importing the
// same file adds nothing. Append-only by design.
//
// Usage: node sync/import-rulings.js <rulings-name-YYYY-MM-DD.json> [more files...]
"use strict";
const fs = require("fs");
const path = require("path");

const TARGET = path.join(__dirname, "..", "decisions", "rulings.json");
const VALID_VERBS = ["accept", "amend", "reject", "escalate"];
const CARD_ID = /^(CON|FLD|MET|TST)-\d{3}$/;

const files = process.argv.slice(2);
if (!files.length) { console.error("Usage: node sync/import-rulings.js <export.json> [...]"); process.exit(1); }

const CARDS = path.join(__dirname, "..", "cards", "cards.json");
const doc = JSON.parse(fs.readFileSync(TARGET, "utf8"));
const cardsDoc = JSON.parse(fs.readFileSync(CARDS, "utf8"));
const cardById = Object.fromEntries(cardsDoc.cards.map((c) => [c.id, c]));
let cardsChanged = false;
const have = new Set(doc.rulings.map((r) => r.responseId));

let added = 0, skippedDup = 0;
const problems = [];
for (const file of files) {
  let payload;
  try { payload = JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (e) { console.error(`${file}: unreadable (${e.message})`); continue; }
  if (payload.format !== "lwi-definition-ledger-rulings" || !Array.isArray(payload.rulings)) {
    console.error(`${file}: not a ledger rulings export — skipped`);
    continue;
  }
  // v2 payloads carry facilitator closures: apply the status change to cards.json
  for (const cl of payload.closures || []) {
    if (!cl.responseId || have.has(cl.responseId)) { if (cl.responseId) skippedDup++; continue; }
    const card = cardById[String(cl.cardId || "").trim().toUpperCase()];
    if (!card) { problems.push(cl.responseId + ": closure for unknown card " + cl.cardId); continue; }
    if (card.status !== "open") { problems.push(cl.responseId + ": closure for " + card.id + " but it is already " + card.status + " — skipped"); continue; }
    if (!["closed-unified", "closed-split"].includes(cl.outcome)) { problems.push(cl.responseId + ": bad closure outcome " + cl.outcome); continue; }
    card.status = cl.outcome;
    card.closure = { outcome: cl.outcome, note: cl.note || undefined, closedBy: cl.closedBy || undefined, closedAt: cl.recordedAt || "", responseId: cl.responseId };
    doc.rulings.push({ responseId: cl.responseId, cardId: card.id, team: "(facilitator)", ruling: "Close: " + (cl.outcome === "closed-split" ? "context split" : "unified"), rationale: cl.note || undefined, respondent: cl.closedBy || undefined, submitted: cl.recordedAt || "", importedFrom: path.basename(file), kind: "closure" });
    have.add(cl.responseId);
    cardsChanged = true;
    added++;
  }
  for (const r of payload.rulings) {
    if (!r.responseId) continue;
    if (have.has(r.responseId)) { skippedDup++; continue; }
    const rec = {
      responseId: r.responseId,
      cardId: String(r.cardId || "").trim().toUpperCase(),
      team: String(r.team || "").trim(),
      ruling: String(r.ruling || "").trim(),
      rationale: r.rationale ? String(r.rationale).trim() : undefined,
      respondent: r.respondent ? String(r.respondent).trim() : undefined,
      submitted: r.recordedAt || "",
      importedFrom: path.basename(file),
    };
    if (!CARD_ID.test(rec.cardId)) problems.push(`${rec.responseId}: unrecognized card id "${rec.cardId}"`);
    if (!VALID_VERBS.includes(rec.ruling.toLowerCase())) problems.push(`${rec.responseId}: unrecognized ruling "${rec.ruling}"`);
    if (["reject", "amend"].includes(rec.ruling.toLowerCase()) && !rec.rationale)
      problems.push(`${rec.responseId}: ${rec.ruling} without rationale (required)`);
    if (!rec.respondent) problems.push(`${rec.responseId}: no respondent name (allowed, but note it)`);
    doc.rulings.push(rec);
    have.add(rec.responseId);
    added++;
  }
}

fs.writeFileSync(TARGET, JSON.stringify(doc, null, 1));
if (cardsChanged) { fs.writeFileSync(CARDS, JSON.stringify(cardsDoc, null, 1)); console.log("cards.json updated: closure status changes applied"); }
console.log(`imported ${added} new ruling(s); ${skippedDup} duplicate(s) skipped; total ${doc.rulings.length}`);
if (problems.length) {
  console.log("NEEDS ATTENTION:");
  for (const p of problems) console.log("  - " + p);
}
console.log("Next: rebuild the site (cd site && npm run build) and push so rulings appear for everyone.");
