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

const doc = JSON.parse(fs.readFileSync(TARGET, "utf8"));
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
console.log(`imported ${added} new ruling(s); ${skippedDup} duplicate(s) skipped; total ${doc.rulings.length}`);
if (problems.length) {
  console.log("NEEDS ATTENTION:");
  for (const p of problems) console.log("  - " + p);
}
console.log("Next: rebuild the site (cd site && npm run build) and push so rulings appear for everyone.");
