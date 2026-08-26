// LIVE org utilization — READ-ONLY AGGREGATES ONLY (record counts, non-null
// counts, record-type distribution). Never record-level data. Requires the
// sf CLI authenticated with alias `prod`.
"use strict";
const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");

const SF = `"${path.join(process.env.LOCALAPPDATA, "Programs", "nodejs", "sf.cmd")}"`;
const EV = path.join(__dirname, "..", "evidence");
const entitiesDoc = JSON.parse(fs.readFileSync(path.join(EV, "entities.json"), "utf8"));

const run = (cmd) => {
  try { return JSON.parse(execSync(`${SF} ${cmd}`, { encoding: "utf8", maxBuffer: 32 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] })); }
  catch (e) { return { __error: String(e.message || e).slice(0, 300) }; }
};
const soqlCount = (q) => {
  const res = run(`data query --query "${q}" --target-org prod --json`);
  if (res.__error || !res.result) return { error: res.__error || "no result" };
  return res.result.records[0]?.expr0 ?? res.result.totalSize;
};

// 1. Approximate record counts for every mirrored object, chunked.
const names = entitiesDoc.entities.map((e) => e.apiName)
  .filter((n) => !n.endsWith("__mdt") && !n.endsWith("__e"));
const counts = {};
const countErrors = [];
for (let i = 0; i < names.length; i += 40) {
  const chunk = names.slice(i, i + 40);
  const res = run(`api request rest "/services/data/v62.0/limits/recordCount?sObjects=${chunk.join(",")}" --target-org prod`);
  if (res.__error) { countErrors.push({ chunk: i / 40, error: res.__error }); continue; }
  for (const r of res.sObjects || []) counts[r.name] = r.count;
}

// 2. Targeted field population (contested fields). WHERE != null works for
// every field type, including multi-select picklists that COUNT() rejects.
const popQueries = [
  { object: "Account", fields: ["Prospect_Status__c", "Prospect_Classification__c", "Latest_Donor_Lifecycle__c", "Church_Engagement_Level__c", "Engagement_in_WASH__c"] },
  { object: "Contact", fields: ["Prospect_Status__c", "Prospect_Classification__c", "Living_Water_Engagement_Interests__c"] },
];
const population = [];
for (const q of popQueries) {
  const total = soqlCount(`SELECT COUNT(Id) FROM ${q.object}`);
  const fields = [];
  for (const f of q.fields) {
    const n = soqlCount(`SELECT COUNT(Id) FROM ${q.object} WHERE ${f} != null`);
    fields.push({
      field: f,
      populated: n,
      pct: typeof n === "number" && typeof total === "number" && total ? Math.round((n / total) * 1000) / 10 : n,
    });
  }
  population.push({ object: q.object, total, fields });
}

// 3. Opportunity record-type distribution (aggregate counts only).
const rt = run(`data query --query "SELECT RecordType.Name rtName, COUNT(Id) n FROM Opportunity GROUP BY RecordType.Name ORDER BY COUNT(Id) DESC" --target-org prod --json`);
const recordTypeDist = rt.__error || !rt.result ? { error: rt.__error } :
  rt.result.records.map((r) => ({ recordType: r.rtName, records: r.n }));

const out = {
  provenance: {
    generated: new Date().toISOString(),
    source: { org: "prod (00D2E000001FEkYUAW)", access: "read-only aggregates" },
    tool: "extract/org-usage.js",
    note: "Aggregate counts only. No record-level data, no currency sums.",
  },
  recordCounts: counts,
  countErrors,
  fieldPopulation: population,
  opportunityRecordTypes: recordTypeDist,
};
fs.writeFileSync(path.join(EV, "org-usage.json"), JSON.stringify(out, null, 1));

console.log(`record counts: ${Object.keys(counts).length} objects (${countErrors.length} chunk errors)`);
for (const p of population) {
  console.log(`${p.object} total=${p.total}: ` + p.fields.map((f) => `${f.field}=${f.pct}%`).join(" "));
}
if (Array.isArray(recordTypeDist)) console.log("Opportunity record types:", recordTypeDist.map((r) => `${r.recordType}:${r.records}`).join(" "));
