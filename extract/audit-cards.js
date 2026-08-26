// Card audit: generalize the CON-003 diagnosis to every card.
// For term-cluster cards: extract the WORD-FORM containing the term in each
// matching field (fund -> refund/funding/fundraising/funder) — automated
// compound/false-positive detection. For other cards: recompute the evidence
// slices their claims rest on. Output: evidence/card-audit.json + digest.
"use strict";
const fs = require("fs");
const path = require("path");

const EV = path.join(__dirname, "..", "evidence");
const collisions = JSON.parse(fs.readFileSync(path.join(EV, "collisions.json"), "utf8"));
const cardsDoc = JSON.parse(fs.readFileSync(path.join(EV, "..", "cards", "cards.json"), "utf8"));
const logic = JSON.parse(fs.readFileSync(path.join(EV, "logic-scan.json"), "utf8"));
const usage = JSON.parse(fs.readFileSync(path.join(EV, "org-usage.json"), "utf8"));
const reScan = JSON.parse(fs.readFileSync(path.join(EV, "re-field-scan.json"), "utf8"));

// term -> card mapping (mirrors build-graph TERM_MAP)
const TERM_CARD = {
  engagement: "CON-002", donor: "CON-003", prospect: "CON-001", activity: "CON-009",
  recurring: "CON-007", transaction: "CON-008", gift: "CON-010", water: "CON-004",
  community: "CON-006", geographic: "CON-005", fund: "CON-013", commitment: "CON-014",
  trip: "CON-015", project: "CON-016", program: "CON-016", member: "CON-017",
  source: "CON-018", payment: "CON-008", fiscal: "MET-005",
};

const audit = { generated: new Date().toISOString(), cards: {} };

// ---- Term cards: word-form distribution ----
// NOTE: collisions.json caps terms.fields at 80 — recompute from fields.json.
const fieldsDoc = JSON.parse(fs.readFileSync(path.join(EV, "fields.json"), "utf8"));
// KEEP IN SYNC with extract/collisions.js EXCLUDES (duplication debt — extract a shared module if this bites a third time)
const EXCLUDES = { trip: [/stripe/g], source: [/resource/g], member: [/remember/g, /membership[a-z]*/g], donor: [/donor[_ ]?rep(?!ort)[a-z_]*/g, /donor[_ ]?territory[a-z_]*/g], fund: [/fundrais[a-z]*/g, /refund[a-z]*/g], program: [/channelprogram[a-z]*/g], water: [/mywater[a-z]*/g] };
const termHit = (hay, t) => { if (!hay.includes(t)) return false; let x = hay; for (const ex of EXCLUDES[t] || []) x = x.replace(ex, ""); return x.includes(t); };
for (const t of collisions.terms) {
  const cardId = TERM_CARD[t.term];
  if (!cardId) continue;
  const forms = {};
  const fullFields = fieldsDoc.fields.filter((f) => termHit((f.apiName + " " + (f.label || "")).toLowerCase(), t.term));
  for (const f of fullFields) {
    const hay = (f.apiName + " " + (f.label || "")).toLowerCase();
    // find each token containing the term
    for (const tok of hay.split(/[^a-z]+/)) {
      if (tok.includes(t.term)) {
        (forms[tok] = forms[tok] || { n: 0, samples: [] }).n++;
        if (forms[tok].samples.length < 3) forms[tok].samples.push(f.object + "." + f.apiName);
        break; // one form per field is enough
      }
    }
  }
  const rows = Object.entries(forms).map(([form, v]) => ({
    form, fields: v.n,
    plainForm: form === t.term || form === t.term + "s" || form === t.term + "es",
    samples: v.samples,
  })).sort((a, b) => b.fields - a.fields);
  const compoundShare = rows.filter((r) => !r.plainForm).reduce((s2, r) => s2 + r.fields, 0);
  const recount = fullFields.length;
  const entry = (audit.cards[cardId] = audit.cards[cardId] || { termAnalysis: [] });
  entry.termAnalysis.push({
    term: t.term, clusterFields: recount,
    compoundFields: compoundShare,
    compoundPct: Math.round((compoundShare / Math.max(1, recount)) * 100),
    forms: rows,
  });
}

// ---- Picklist cards: recompute group pair counts ----
const PICKLIST_CARDS = { "FLD-003": null, "FLD-010": null, "FLD-011": null, "FLD-012": null, "FLD-013": null };
for (const p of collisions.nearDupPicklists) {
  const key = [p.a.object, p.b.object].sort().join("~");
  const info = { pair: p.a.object + "." + p.a.field + " ~ " + p.b.object + "." + p.b.field, jaccard: p.jaccard };
  // crude routing by object membership
  let card = "FLD-003";
  if (key === "Contact~Lead") card = "FLD-010";
  else if (key.includes("Form_Submission__c")) card = "FLD-011";
  else if (key === "Grant__c~Opportunity") card = "FLD-012";
  else if (key === "LWI_Transactions__c~Opportunity") card = "FLD-013";
  const e = (audit.cards[card] = audit.cards[card] || {});
  (e.picklistPairs = e.picklistPairs || []).push(info);
}

// ---- Numeric claim verification for specific cards ----
const rc = usage.recordCounts;
audit.cards["FLD-001"] = { ...(audit.cards["FLD-001"] || {}), liveCheck: { Trip_Fundingd__c: rc["Trip_Fundingd__c"], Trip_Fundings__c: rc["Trip_Fundings__c"] } };
audit.cards["CON-004"] = { ...(audit.cards["CON-004"] || {}), liveCheck: { Water_System__c: rc["Water_System__c"], NEW_Water_System__c: rc["NEW_Water_System__c"] } };
audit.cards["CON-005"] = { ...(audit.cards["CON-005"] || {}), liveCheck: { Geographic_Area__c: rc["Geographic_Area__c"], New_Geographic_Area__c: rc["New_Geographic_Area__c"] } };
audit.cards["CON-006"] = { ...(audit.cards["CON-006"] || {}), liveCheck: { Community__c: rc["Community__c"], Community_Served__c: rc["Community_Served__c"] } };
audit.cards["CON-012"] = { ...(audit.cards["CON-012"] || {}), liveCheck: { Contact: rc["Contact"], Lead: rc["Lead"], myWater_User__c: rc["myWater_User__c"], Form_Response__c: rc["Form_Response__c"] } };

const zeroObjs = Object.entries(rc).filter(([, n]) => n === 0).map(([k]) => k).sort();
audit.cards["FLD-002"] = { ...(audit.cards["FLD-002"] || {}), zeroRecordObjects: zeroObjs };

// RE-field cards
let dead = 0, live = 0;
for (const o of reScan.objects) {
  if (!o.fields) continue;
  for (const f of o.fields) {
    if (typeof f.pct === "number" && f.pct < 1) dead++; else live++;
  }
}
audit.cards["FLD-007"] = { ...(audit.cards["FLD-007"] || {}), reFields: { dead, live, total: dead + live } };
audit.cards["FLD-008"] = audit.cards["FLD-007"];

// Logic-scan-backed cards
audit.cards["MET-002"] = { ...(audit.cards["MET-002"] || {}), giftGateArtifacts: logic.concepts["gift-counting-gate"].artifacts, receiptArtifacts: logic.concepts["receipt"].artifacts };
audit.cards["MET-006"] = { ...(audit.cards["MET-006"] || {}), softCreditArtifacts: logic.concepts["soft-credit"].artifacts, byKind: logic.concepts["soft-credit"].byKind };
audit.cards["CON-010"] = { ...(audit.cards["CON-010"] || {}), taxDeductibleFlexipages: logic.concepts["tax-deductible"].byKind };
audit.cards["MET-005"] = { ...(audit.cards["MET-005"] || {}), fiscalLiterals: logic.concepts["fiscal-year-literal"].artifacts, termAnalysis: (audit.cards["MET-005"] || {}).termAnalysis };

fs.writeFileSync(path.join(EV, "card-audit.json"), JSON.stringify(audit, null, 1));

// ---- digest ----
console.log("=== TERM CARDS: compound contamination (share of cluster that is a compound word-form) ===");
for (const [cardId, e] of Object.entries(audit.cards)) {
  if (!e.termAnalysis) continue;
  for (const ta of e.termAnalysis) {
    const topForms = ta.forms.map((f) => `${f.form}:${f.fields}${f.plainForm ? "" : "*"}`).slice(0, 7).join(" ");
    console.log(`${cardId} ${ta.term.padEnd(12)} ${String(ta.clusterFields).padStart(3)}f  compounds: ${String(ta.compoundPct).padStart(3)}%  [${topForms}]`);
  }
}
console.log("(* = compound form, not the plain term)");
