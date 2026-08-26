// Broaden scan (a): automated contested-term discovery.
// Instead of 12 hand-picked seed terms, tokenize every field API name and
// label, rank tokens by how many DISTINCT OBJECTS they span, and surface
// candidates the seeded scan never looked at. Deterministic; offline.
"use strict";
const fs = require("fs");
const path = require("path");

const EV = path.join(__dirname, "..", "evidence");
const fieldsDoc = JSON.parse(fs.readFileSync(path.join(EV, "fields.json"), "utf8"));
const SEEDS = new Set(["engagement", "donor", "prospect", "activity", "community",
  "water", "geographic", "commitment", "recurring", "transaction", "gift", "fund"]);

// Generic tokens that span objects because they are generic, not contested.
const STOP = new Set([
  "the", "and", "for", "from", "with", "this", "last", "first", "next", "date",
  "time", "datetime", "id", "ids", "name", "type", "text", "number", "num",
  "total", "count", "flag", "code", "url", "link", "info", "value", "values",
  "other", "misc", "notes", "note", "description", "created", "modified",
  "updated", "start", "end", "min", "max", "avg", "sum", "old", "new", "temp",
  "test", "primary", "secondary", "current", "active", "inactive", "is", "has",
  "was", "not", "all", "any", "per", "pre", "post", "non", "auto", "sync",
  "external", "internal", "legacy", "lwis", "kell", "formula", "picklist",
  "checkbox", "lookup", "master", "detail", "record", "records", "field",
  "fields", "object", "level", "line", "item", "items",
]);

const tokenStats = {}; // token -> { objects:Set, fields:[], labels:Set }
for (const f of fieldsDoc.fields) {
  const raw = (f.apiName.replace(/__c$/i, "") + " " + (f.label || ""))
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase();
  const tokens = new Set(raw.split(/[^a-z]+/).filter((t) => t.length >= 4));
  for (const t of tokens) {
    if (STOP.has(t)) continue;
    const s = (tokenStats[t] = tokenStats[t] || { objects: new Set(), fields: 0, samples: [] });
    s.objects.add(f.object);
    s.fields++;
    if (s.samples.length < 6) s.samples.push(f.object + "." + f.apiName);
  }
}

const rows = Object.entries(tokenStats)
  .map(([token, s]) => ({
    token,
    objects: s.objects.size,
    fields: s.fields,
    seeded: SEEDS.has(token),
    objectList: [...s.objects].sort(),
    samples: s.samples,
  }))
  .filter((r) => r.objects >= 3) // a term can only be contested across contexts
  .sort((a, b) => b.objects - a.objects || b.fields - a.fields);

const out = {
  provenance: {
    generated: new Date().toISOString(),
    source: fieldsDoc.provenance.source,
    tool: "extract/term-discovery.js",
    note: "Token frequency across distinct objects; metadata only. Seeded terms marked. Threshold: token in >= 3 objects, length >= 4, stopworded.",
  },
  count: rows.length,
  terms: rows.map((r) => ({ ...r, objectList: r.objectList.slice(0, 12) })),
};
fs.writeFileSync(path.join(EV, "term-discovery.json"), JSON.stringify(out, null, 1));

console.log(`tokens spanning >=3 objects: ${rows.length} (seeded: ${rows.filter((r) => r.seeded).length})`);
console.log("--- top 30 NON-seeded candidates (token | objects | fields | sample) ---");
for (const r of rows.filter((x) => !x.seeded).slice(0, 30)) {
  console.log(`${r.token.padEnd(16)} ${String(r.objects).padStart(3)} obj ${String(r.fields).padStart(4)} flds  e.g. ${r.samples[0]}`);
}
