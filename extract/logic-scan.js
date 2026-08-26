// Broaden scan (b): find DEFINITION-ENCODING AUTOMATION — flows, formula
// fields, and validation rules whose logic embeds business definitions
// around money/receipting concepts (the SFHD-444 class of conflict that
// name-level scanning cannot see). Deterministic; offline; metadata only.
"use strict";
const fs = require("fs");
const path = require("path");

const SRC = "C:/Users/Daniel Ducharme/Code/salesforce-production-main/force-app/main/default";
const EV = path.join(__dirname, "..", "evidence");
const { execFileSync } = require("child_process");
const sha = execFileSync("git", ["-C", "C:/Users/Daniel Ducharme/Code/salesforce-production-main", "rev-parse", "HEAD"], { encoding: "utf8" }).trim();

// Definitional concepts to hunt for in LOGIC (not names).
const CONCEPTS = {
  "tax-deductible": /deductib/i,
  "receipt": /receipt/i,
  "earned-revenue-exclusion": /earned.?revenue|non.?donation/i,
  "gift-counting-gate": /iswon|closed.?won/i,
  "payment-method": /payment.?method|payment.?type/i,
  "soft-credit": /soft.?credit/i,
  "matching-gift": /match(ing)?.?(gift|donation)/i,
  "anonymous-donor": /anonymous/i,
  "fiscal-year-literal": /fy2[0-9]|fiscal.?year.{0,12}20[0-9][0-9]/i,
};

const findings = {}; // concept -> [{kind, name, path, hits, excerpts}]
for (const k of Object.keys(CONCEPTS)) findings[k] = [];

function scanText(kind, name, relPath, text) {
  for (const [concept, re] of Object.entries(CONCEPTS)) {
    const lines = text.split(/\r?\n/);
    const excerpts = [];
    let hits = 0;
    for (const line of lines) {
      if (re.test(line)) {
        hits++;
        if (excerpts.length < 3) excerpts.push(line.trim().slice(0, 180));
      }
    }
    if (hits) findings[concept].push({ kind, name, path: relPath, hits, excerpts });
  }
}

// 1. Flows (business logic)
const flowDir = path.join(SRC, "flows");
let flowCount = 0;
for (const f of fs.readdirSync(flowDir)) {
  if (!f.endsWith(".flow-meta.xml")) continue;
  flowCount++;
  scanText("flow", f.replace(".flow-meta.xml", ""), "flows/" + f, fs.readFileSync(path.join(flowDir, f), "utf8"));
}

// 2. Formula fields + validation rules per object
const objDir = path.join(SRC, "objects");
let formulaCount = 0, vrCount = 0;
for (const obj of fs.readdirSync(objDir)) {
  const fdir = path.join(objDir, obj, "fields");
  if (fs.existsSync(fdir)) {
    for (const ff of fs.readdirSync(fdir)) {
      const p = path.join(fdir, ff);
      const xml = fs.readFileSync(p, "utf8");
      const m = xml.match(/<formula>([\s\S]*?)<\/formula>/);
      if (!m) continue;
      formulaCount++;
      scanText("formula", obj + "." + ff.replace(".field-meta.xml", ""), `objects/${obj}/fields/${ff}`, m[1]);
    }
  }
  const vdir = path.join(objDir, obj, "validationRules");
  if (fs.existsSync(vdir)) {
    for (const vf of fs.readdirSync(vdir)) {
      vrCount++;
      scanText("validationRule", obj + "." + vf.replace(".validationRule-meta.xml", ""),
        `objects/${obj}/validationRules/${vf}`, fs.readFileSync(path.join(vdir, vf), "utf8"));
    }
  }
}

// 3. Flexipages (display-layer definitions, e.g. hard-coded receipt text)
const fpDir = path.join(SRC, "flexipages");
let fpCount = 0;
if (fs.existsSync(fpDir)) {
  for (const f of fs.readdirSync(fpDir)) {
    if (!f.endsWith(".flexipage-meta.xml")) continue;
    fpCount++;
    scanText("flexipage", f.replace(".flexipage-meta.xml", ""), "flexipages/" + f, fs.readFileSync(path.join(fpDir, f), "utf8"));
  }
}

// 4. Apex classes (code-encoded definitions)
const clsDir = path.join(SRC, "classes");
let clsCount = 0;
if (fs.existsSync(clsDir)) {
  for (const f of fs.readdirSync(clsDir)) {
    if (!f.endsWith(".cls")) continue;
    clsCount++;
    scanText("apex", f.replace(".cls", ""), "classes/" + f, fs.readFileSync(path.join(clsDir, f), "utf8"));
  }
}

const out = {
  provenance: {
    generated: new Date().toISOString(),
    source: { repo: "living-water-international/salesforce-production-main", revision: sha },
    tool: "extract/logic-scan.js",
    note: "Definition-encoding automation: keyword-matched logic in flows, formulas, validation rules. Metadata only; excerpts are logic lines, never record data.",
    scanned: { flows: flowCount, formulaFields: formulaCount, validationRules: vrCount, flexipages: fpCount, apexClasses: clsCount },
  },
  concepts: Object.fromEntries(Object.entries(findings).map(([k, v]) => [k, {
    artifacts: v.length,
    byKind: v.reduce((m, x) => ((m[x.kind] = (m[x.kind] || 0) + 1), m), {}),
    items: v.sort((a, b) => b.hits - a.hits),
  }])),
};
fs.writeFileSync(path.join(EV, "logic-scan.json"), JSON.stringify(out, null, 1));

console.log(`scanned: ${flowCount} flows, ${formulaCount} formula fields, ${vrCount} validation rules, ${fpCount} flexipages, ${clsCount} apex classes`);
console.log("--- concept -> artifacts encoding it (flows/formulas/VRs) ---");
for (const [concept, data] of Object.entries(out.concepts)) {
  const bk = Object.entries(data.byKind).map(([k, n]) => `${n} ${k}`).join(", ");
  console.log(`${concept.padEnd(26)} ${String(data.artifacts).padStart(3)} artifacts (${bk || "none"})`);
}
