// Harvest entities, fields, edges, picklists, record types from the SFDX
// mirror (sibling clone). Offline; reads only; emits evidence/*.json with
// provenance (source repo + revision SHA).
"use strict";
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const SRC_REPO = "C:/Users/Daniel Ducharme/Code/salesforce-production-main";
const OBJ_DIR = path.join(SRC_REPO, "force-app/main/default/objects");
const GVS_DIR = path.join(SRC_REPO, "force-app/main/default/globalValueSets");
const OUT_DIR = path.join(__dirname, "..", "evidence");

const sha = execFileSync("git", ["-C", SRC_REPO, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const provenance = {
  generated: new Date().toISOString(),
  source: { repo: "living-water-international/salesforce-production-main", revision: sha },
  tool: "extract/sfdx-objects.js",
  note: "Metadata only. No record-level data.",
};

const tag = (xml, name) => {
  const m = xml.match(new RegExp(`<${name}>([^<]*?)</${name}>`));
  return m ? m[1].trim() : undefined;
};
const tags = (xml, name) => {
  const out = [];
  const re = new RegExp(`<${name}>([^<]*?)</${name}>`, "g");
  let m;
  while ((m = re.exec(xml))) out.push(m[1].trim());
  return out;
};

const entities = [];
const fields = [];
const edges = [];

for (const obj of fs.readdirSync(OBJ_DIR)) {
  const objPath = path.join(OBJ_DIR, obj);
  if (!fs.statSync(objPath).isDirectory()) continue;

  let label;
  const metaFile = path.join(objPath, `${obj}.object-meta.xml`);
  if (fs.existsSync(metaFile)) label = tag(fs.readFileSync(metaFile, "utf8"), "label");

  const rtDir = path.join(objPath, "recordTypes");
  const recordTypes = fs.existsSync(rtDir)
    ? fs.readdirSync(rtDir).map((f) => f.replace(".recordType-meta.xml", ""))
    : [];

  let fieldCount = 0;
  const fldDir = path.join(objPath, "fields");
  if (fs.existsSync(fldDir)) {
    for (const ff of fs.readdirSync(fldDir)) {
      if (!ff.endsWith(".field-meta.xml")) continue;
      fieldCount++;
      const xml = fs.readFileSync(path.join(fldDir, ff), "utf8");
      const apiName = tag(xml, "fullName") || ff.replace(".field-meta.xml", "");
      const type = tag(xml, "type");
      const refs = tags(xml, "referenceTo");
      const rec = {
        object: obj,
        apiName,
        label: tag(xml, "label"),
        type,
        description: tag(xml, "description"),
        help: tag(xml, "inlineHelpText"),
        srcPath: `force-app/main/default/objects/${obj}/fields/${ff}`,
      };
      // Inline picklist values, if any
      const vsXml = xml.match(/<valueSetDefinition>[\s\S]*?<\/valueSetDefinition>/);
      if (vsXml) {
        const values = tags(vsXml[0], "fullName");
        if (values.length) rec.picklistValues = values;
      }
      const gvs = tag(xml, "valueSetName");
      if (gvs) rec.globalValueSet = gvs;
      fields.push(rec);
      for (const to of refs) {
        edges.push({ from: obj, to, field: apiName, type });
      }
    }
  }
  entities.push({ apiName: obj, label, fieldCount, recordTypes });
}

// in/out degree
const inDeg = {}, outDeg = {};
for (const e of edges) {
  outDeg[e.from] = (outDeg[e.from] || 0) + 1;
  inDeg[e.to] = (inDeg[e.to] || 0) + 1;
}
for (const en of entities) {
  en.inboundRefs = inDeg[en.apiName] || 0;
  en.outboundRefs = outDeg[en.apiName] || 0;
}

// global value sets
const valueSets = [];
if (fs.existsSync(GVS_DIR)) {
  for (const f of fs.readdirSync(GVS_DIR)) {
    const xml = fs.readFileSync(path.join(GVS_DIR, f), "utf8");
    valueSets.push({
      name: f.replace(".globalValueSet-meta.xml", ""),
      label: tag(xml, "masterLabel"),
      values: tags(xml, "fullName"),
    });
  }
}

fs.mkdirSync(OUT_DIR, { recursive: true });
const write = (name, data) =>
  fs.writeFileSync(path.join(OUT_DIR, name), JSON.stringify({ provenance, ...data }, null, 1));

write("entities.json", { count: entities.length, entities });
write("fields.json", { count: fields.length, fields });
write("edges.json", { count: edges.length, edges });
write("value-sets.json", { count: valueSets.length, valueSets });

console.log(`entities: ${entities.length}, fields: ${fields.length}, edges: ${edges.length}, globalValueSets: ${valueSets.length}`);
console.log(`source revision: ${sha.slice(0, 10)}`);
