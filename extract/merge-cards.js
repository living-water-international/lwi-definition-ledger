// Append a batch of cards into cards/cards.json (unique ids enforced).
// Usage: node extract/merge-cards.js cards/batches/batch-a.json
"use strict";
const fs = require("fs");
const path = require("path");
const target = path.join(__dirname, "..", "cards", "cards.json");
const doc = JSON.parse(fs.readFileSync(target, "utf8"));
const batch = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const have = new Set(doc.cards.map((c) => c.id));
let added = 0;
for (const c of batch.cards) {
  if (have.has(c.id)) { console.log(`skip duplicate id ${c.id}`); continue; }
  doc.cards.push(c); have.add(c.id); added++;
}
fs.writeFileSync(target, JSON.stringify(doc, null, 1));
console.log(`added ${added}; total ${doc.cards.length}`);
