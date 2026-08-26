// Harvest DAX measures (TMDL) and visual field references (PBIR) from the
// four PBIP dashboards. Offline; reads only. Emits evidence/measures.json
// and evidence/pbi-usage.json with provenance.
"use strict";
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const SRC_REPO = "C:/Users/Daniel Ducharme/Code/pbi-dashboards-production";
const OUT_DIR = path.join(__dirname, "..", "evidence");
const DASHBOARDS = ["Country", "Headquarters", "Programs", "Revenue"];

const sha = execFileSync("git", ["-C", SRC_REPO, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const provenance = {
  generated: new Date().toISOString(),
  source: { repo: "living-water-international/pbi-dashboards-production", revision: sha },
  tool: "extract/pbi-measures.js",
  note: "Model metadata and DAX only. No data values.",
};

const PROP = /^\s+(formatString|lineageTag|displayFolder|annotation|changedProperty|isHidden|dataCategory|sortByColumn|summarizeBy|dataType|sourceColumn|extendedProperty)\b/;
const STRUCT = /^\s*(measure|column|partition|hierarchy|calculationGroup|variation)\s/;

const measures = [];
for (const dash of DASHBOARDS) {
  const tablesDir = path.join(SRC_REPO, `dashboard_${dash}.SemanticModel/definition/tables`);
  if (!fs.existsSync(tablesDir)) continue;
  for (const tf of fs.readdirSync(tablesDir)) {
    if (!tf.endsWith(".tmdl")) continue;
    const table = tf.replace(/\.tmdl$/, "");
    const lines = fs.readFileSync(path.join(tablesDir, tf), "utf8").split(/\r?\n/);
    let doc = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const dm = line.match(/^\s*\/\/\/\s?(.*)/);
      if (dm) { doc.push(dm[1]); continue; }
      const mm = line.match(/^\s*measure\s+(?:'([^']+)'|(\S+))\s*=\s*(.*)$/);
      if (!mm) { if (!/^\s*$/.test(line)) doc = []; continue; }
      const name = mm[1] || mm[2];
      let dax = mm[3] || "";
      // Accumulate continuation lines until a property or next structure
      let j = i + 1;
      while (j < lines.length && !PROP.test(lines[j]) && !STRUCT.test(lines[j]) && !/^\s*\/\/\//.test(lines[j])) {
        if (!/^\s*$/.test(lines[j])) dax += "\n" + lines[j].trim();
        j++;
      }
      measures.push({
        dashboard: dash,
        table,
        name,
        description: doc.length ? doc.join(" ") : undefined,
        dax: dax.replace(/```/g, "").trim(),
        srcPath: `dashboard_${dash}.SemanticModel/definition/tables/${tf}`,
      });
      doc = [];
    }
  }
}

// Visual field references: queryRef strings like "Table.Field"
const usage = {}; // ref -> {dashboard: count}
let visualCount = 0;
for (const dash of DASHBOARDS) {
  const repDir = path.join(SRC_REPO, `dashboard_${dash}.Report/definition/pages`);
  if (!fs.existsSync(repDir)) continue;
  const stack = [repDir];
  while (stack.length) {
    const d = stack.pop();
    for (const f of fs.readdirSync(d)) {
      const p = path.join(d, f);
      if (fs.statSync(p).isDirectory()) { stack.push(p); continue; }
      if (f !== "visual.json") continue;
      visualCount++;
      const txt = fs.readFileSync(p, "utf8");
      const re = /"queryRef"\s*:\s*"([^"]+)"/g;
      let m;
      while ((m = re.exec(txt))) {
        const ref = m[1];
        usage[ref] = usage[ref] || {};
        usage[ref][dash] = (usage[ref][dash] || 0) + 1;
      }
    }
  }
}

const usageRows = Object.entries(usage)
  .map(([ref, byDash]) => ({
    ref,
    dashboards: Object.keys(byDash).length,
    totalRefs: Object.values(byDash).reduce((a, b) => a + b, 0),
    byDashboard: byDash,
  }))
  .sort((a, b) => b.dashboards - a.dashboards || b.totalRefs - a.totalRefs);

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.writeFileSync(path.join(OUT_DIR, "measures.json"),
  JSON.stringify({ provenance, count: measures.length, measures }, null, 1));
fs.writeFileSync(path.join(OUT_DIR, "pbi-usage.json"),
  JSON.stringify({ provenance, visualsScanned: visualCount, refCount: usageRows.length, usage: usageRows }, null, 1));

console.log(`measures: ${measures.length}, visuals scanned: ${visualCount}, distinct field refs: ${usageRows.length}`);
console.log("top refs:", usageRows.slice(0, 5).map(r => `${r.ref} (${r.dashboards} dash, ${r.totalRefs} refs)`).join(" | "));
