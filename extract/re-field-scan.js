// FLD-005 follow-on: population scan of the "RE Field" / "From RE" family
// (Raiser's Edge migration fields documented only by provenance).
// READ-ONLY AGGREGATES against prod. Chunked COUNT(field) aggregates with a
// per-field WHERE fallback for types COUNT() rejects (e.g. multi-selects).
"use strict";
const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");

const SF = `"${path.join(process.env.LOCALAPPDATA, "Programs", "nodejs", "sf.cmd")}"`;
const EV = path.join(__dirname, "..", "evidence");

const run = (q) => {
  try {
    return JSON.parse(execSync(`${SF} data query --query "${q}" --target-org prod --json`,
      { encoding: "utf8", maxBuffer: 32 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] }));
  } catch (e) { return { __error: String(e.message || e).slice(0, 200) }; }
};

const fieldsDoc = JSON.parse(fs.readFileSync(path.join(EV, "fields.json"), "utf8"));
const family = fieldsDoc.fields.filter((x) => /^(RE Field|From RE)$/i.test((x.help || "").trim()));

const byObj = {};
for (const f of family) (byObj[f.object] = byObj[f.object] || []).push(f);

const results = [];
for (const [obj, flds] of Object.entries(byObj)) {
  const totRes = run(`SELECT COUNT(Id) FROM ${obj}`);
  const total = totRes.result?.records?.[0]?.expr0;
  if (total == null) { results.push({ object: obj, error: totRes.__error || "count failed" }); continue; }

  const rows = [];
  for (let i = 0; i < flds.length; i += 15) {
    const chunk = flds.slice(i, i + 15);
    const sel = chunk.map((f, k) => `COUNT(${f.apiName}) c${k}`).join(", ");
    const agg = run(`SELECT ${sel} FROM ${obj}`);
    if (agg.result) {
      const rec = agg.result.records[0];
      chunk.forEach((f, k) => rows.push({ field: f.apiName, label: f.label, type: f.type, populated: rec[`c${k}`] }));
    } else {
      // Fallback: per-field WHERE (handles multi-selects and other aggregate refusals)
      for (const f of chunk) {
        const one = run(`SELECT COUNT(Id) FROM ${obj} WHERE ${f.apiName} != null`);
        rows.push({ field: f.apiName, label: f.label, type: f.type, populated: one.result?.records?.[0]?.expr0 ?? `err: ${one.__error}` });
      }
    }
  }
  for (const r of rows) r.pct = typeof r.populated === "number" && total ? Math.round((r.populated / total) * 1000) / 10 : r.populated;
  results.push({ object: obj, total, fields: rows.sort((a, b) => (b.pct || 0) - (a.pct || 0)) });
}

const out = {
  provenance: {
    generated: new Date().toISOString(),
    source: { org: "prod (00D2E000001FEkYUAW)", access: "read-only aggregates" },
    tool: "extract/re-field-scan.js",
    note: "Aggregate counts only. Population of Raiser's Edge legacy fields.",
  },
  familySize: family.length,
  objects: results,
};
fs.writeFileSync(path.join(EV, "re-field-scan.json"), JSON.stringify(out, null, 1));

for (const r of results) {
  if (r.error) { console.log(`${r.object}: ERROR ${r.error}`); continue; }
  const dead = r.fields.filter((f) => typeof f.pct === "number" && f.pct < 1).length;
  const live = r.fields.length - dead;
  console.log(`${r.object} (total ${r.total}): ${r.fields.length} RE fields — ${live} live (>=1%), ${dead} dead (<1%)`);
}
