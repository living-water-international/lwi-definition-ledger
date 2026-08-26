// Detect terminology collisions across the harvested evidence:
//  1. contested-term clusters (one word, many implementations)
//  2. duplicate/parallel entity pairs (NEW_/New_ prefixes and known pairs)
//  3. near-duplicate picklist value sets (same concept modeled twice)
//  4. measure names duplicated across dashboards (identical vs divergent DAX)
"use strict";
const fs = require("fs");
const path = require("path");

const EV = path.join(__dirname, "..", "evidence");
const fieldsDoc = JSON.parse(fs.readFileSync(path.join(EV, "fields.json"), "utf8"));
const entitiesDoc = JSON.parse(fs.readFileSync(path.join(EV, "entities.json"), "utf8"));
const measuresDoc = JSON.parse(fs.readFileSync(path.join(EV, "measures.json"), "utf8"));

const provenance = {
  generated: new Date().toISOString(),
  derivedFrom: [fieldsDoc.provenance.source, measuresDoc.provenance.source],
  tool: "extract/collisions.js",
};

const TERMS = ["engagement", "donor", "prospect", "activity", "community",
  "water", "geographic", "commitment", "recurring", "transaction", "gift", "fund",
  "trip", "project", "program", "member", "source", "payment", "fiscal"];
// Substring false-positive guards: a hit is discarded when every occurrence of
// the term sits inside a longer excluded word (e.g. "trip" inside "Stripe").
// Entries may be strings (substring strip) or RegExp (pattern strip).
// 'Donor Rep' / 'Donor Territory' are compound terms of art for the FUNDRAISER
// — lexically inside 'donor', semantically a different word. The negative
// lookahead protects 'Donor_Report' (a genuine donor-sense artifact).
const EXCLUDES = {
  trip: ["stripe"],
  source: ["resource"],
  member: ["remember", /membership[a-z]*/g],
  donor: [/donor[_ ]?rep(?!ort)[a-z_]*/g, /donor[_ ]?territory[a-z_]*/g],
  // 'fundraising/fundraiser' = the solicitation activity, a different word than 'fund'
  fund: [/fundrais[a-z]*/g, /refund[a-z]*/g],
  // 'ChannelProgram*' = Salesforce partner-channel standard fields, not LWI programs
  program: [/channelprogram[a-z]*/g],
  // 'myWater' = the mobile app product, not water infrastructure (CON-012 territory)
  water: [/mywater[a-z]*/g],
};
const termHit = (hay, t) => {
  if (!hay.includes(t)) return false;
  const exes = EXCLUDES[t];
  if (!exes) return true;
  let stripped = hay;
  for (const ex of exes) {
    stripped = ex instanceof RegExp ? stripped.replace(ex, "") : stripped.split(ex).join("");
  }
  return stripped.includes(t);
};

// 1. contested-term clusters
const termClusters = {};
for (const t of TERMS) termClusters[t] = { objects: new Set(), fields: [] };
for (const e of entitiesDoc.entities) {
  const low = e.apiName.toLowerCase();
  for (const t of TERMS) if (termHit(low, t)) termClusters[t].objects.add(e.apiName);
}
for (const f of fieldsDoc.fields) {
  const hay = `${f.apiName} ${f.label || ""}`.toLowerCase();
  for (const t of TERMS) {
    if (termHit(hay, t)) termClusters[t].fields.push({ object: f.object, apiName: f.apiName, label: f.label, srcPath: f.srcPath });
  }
}
const terms = Object.entries(termClusters).map(([term, c]) => {
  // When no OBJECT NAME carries the term (fields only), membership falls back
  // to the objects hosting the most matching fields (>=3 fields, top 8).
  let objects = [...c.objects].sort();
  if (objects.length === 0) {
    const hostCounts = {};
    for (const f of c.fields) hostCounts[f.object] = (hostCounts[f.object] || 0) + 1;
    const ranked = Object.entries(hostCounts).sort((a, b) => b[1] - a[1]);
    objects = ranked
      .filter(([, n]) => n >= 2)
      .slice(0, 8)
      .map(([o]) => o)
      .sort();
    if (objects.length === 0) objects = ranked.slice(0, 5).map(([o]) => o).sort();
  }
  return {
  term,
  objectCount: objects.length,
  objects,
  fieldCount: c.fields.length,
  fields: c.fields,
};}).sort((a, b) => b.fieldCount - a.fieldCount);

// 2. duplicate / parallel entity pairs
const names = new Set(entitiesDoc.entities.map((e) => e.apiName));
const pairs = [];
for (const n of names) {
  const m = n.match(/^NEW_(.+)$/i);
  if (m && names.has(`${m[1]}`)) pairs.push([m[1], n]);
  const m2 = n.match(/^New_(.+)$/);
  if (m2 && names.has(`${m2[1]}`)) pairs.push([m2[1], n]);
}
for (const known of [["Community__c", "Community_Served__c"], ["Trip_Fundings__c", "Trip_Fundingd__c"]]) {
  if (names.has(known[0]) && names.has(known[1])) pairs.push(known);
}
const seenP = new Set();
const uniqPairs = pairs.filter((p) => { const k = p.join("|"); if (seenP.has(k)) return false; seenP.add(k); return true; });
const dupePairs = uniqPairs.map(([a, b]) => {
  const ea = entitiesDoc.entities.find((e) => e.apiName === a);
  const eb = entitiesDoc.entities.find((e) => e.apiName === b);
  return {
    legacy: { apiName: a, label: ea?.label, inboundRefs: ea?.inboundRefs, fieldCount: ea?.fieldCount },
    parallel: { apiName: b, label: eb?.label, inboundRefs: eb?.inboundRefs, fieldCount: eb?.fieldCount },
  };
});

// 3. near-duplicate picklist value sets (Jaccard >= 0.6, >= 4 values)
const pl = fieldsDoc.fields.filter((f) => f.picklistValues && f.picklistValues.length >= 4);
const nearDupPicklists = [];
for (let i = 0; i < pl.length; i++) {
  const A = new Set(pl[i].picklistValues.map((v) => v.toLowerCase()));
  for (let j = i + 1; j < pl.length; j++) {
    if (pl[i].object === pl[j].object && pl[i].apiName === pl[j].apiName) continue;
    const B = new Set(pl[j].picklistValues.map((v) => v.toLowerCase()));
    let inter = 0;
    for (const v of A) if (B.has(v)) inter++;
    const jac = inter / (A.size + B.size - inter);
    if (jac >= 0.6 && jac < 1.0001 && `${pl[i].object}.${pl[i].apiName}` !== `${pl[j].object}.${pl[j].apiName}`) {
      nearDupPicklists.push({
        a: { object: pl[i].object, field: pl[i].apiName, values: pl[i].picklistValues.length },
        b: { object: pl[j].object, field: pl[j].apiName, values: pl[j].picklistValues.length },
        jaccard: Math.round(jac * 100) / 100,
      });
    }
  }
}
nearDupPicklists.sort((x, y) => y.jaccard - x.jaccard);

// 4. duplicate measure names across dashboards
const norm = (s) => (s || "").toLowerCase().replace(/\s+/g, "");
const byName = {};
for (const m of measuresDoc.measures) {
  (byName[m.name] = byName[m.name] || []).push(m);
}
const dupMeasures = [];
for (const [name, ms] of Object.entries(byName)) {
  const dashes = [...new Set(ms.map((m) => m.dashboard))];
  if (dashes.length < 2) continue;
  const exprs = [...new Set(ms.map((m) => norm(m.dax)))];
  dupMeasures.push({ name, dashboards: dashes, copies: ms.length, divergent: exprs.length > 1 });
}
dupMeasures.sort((a, b) => Number(b.divergent) - Number(a.divergent) || b.copies - a.copies);

const out = {
  provenance,
  terms: terms.map((t) => ({ ...t, fields: t.fields.slice(0, 80) })), // cap payload
  dupeEntityPairs: dupePairs,
  nearDupPicklists: nearDupPicklists.slice(0, 40),
  dupMeasureNames: { total: dupMeasures.length, divergent: dupMeasures.filter((d) => d.divergent).length, rows: dupMeasures.slice(0, 60) },
};
fs.writeFileSync(path.join(EV, "collisions.json"), JSON.stringify(out, null, 1));

console.log("term clusters:", terms.slice(0, 6).map((t) => `${t.term}:${t.fieldCount}f/${t.objectCount}o`).join(" "));
console.log("dupe entity pairs:", dupePairs.length);
console.log("near-dup picklists:", nearDupPicklists.length);
console.log(`dup measure names across dashboards: ${dupMeasures.length} (divergent DAX: ${dupMeasures.filter((d) => d.divergent).length})`);
