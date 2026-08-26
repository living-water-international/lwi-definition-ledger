# Contract — `site/src/explorer-graph.json`

This file is the single integration point between two independently built
pieces:

- **Producer**: `extract/explorer-graph.js` (data-pipeline agent). Reads
  `evidence/entities.json`, `evidence/edges.json`,
  `evidence/collisions.json`, `evidence/org-usage.json`, and
  `cards/cards.json`; writes `site/src/explorer-graph.json`.
- **Consumer**: the explorer UI (UI agent). Statically imports the file
  (`import graph from "./explorer-graph.json"`), renders it, and performs
  **no validation and no repair** — it may assume every invariant below
  holds, because the producer asserts them all before writing.

If either side needs something not specified here, this document changes
first; neither side infers behavior from the other's code.

Public-site guardrail: the file carries metadata and aggregate counts
only. No record-level data, no names, no dollar amounts, ever.

---

## 1. Serialization

- UTF-8, LF line endings, one trailing newline.
- Emitted with `JSON.stringify(data, null, 1)` (1-space indent — matches
  the house style of the other `evidence/*.json` files).
- All object keys are **camelCase**. No key is ever absent when this
  contract lists it as required; optional keys are **omitted entirely**
  when not applicable (never `null`, except `recordCount`, which uses
  `null` explicitly — see below).
- No additional keys anywhere. The consumer may `Object.keys()` these
  shapes and rely on exact key sets.

### Sort rule (referenced throughout as "sorted")

Ascending by comparing `a.toLowerCase()` to `b.toLowerCase()` as UTF-16
code units (i.e., plain `<` on the lowercased strings — **not**
`localeCompare`, which is locale-dependent); ties broken by comparing the
original strings the same way. Deterministic across machines.

## 2. Top-level shape

Exactly these six keys, in this order:

```ts
interface ExplorerGraph {
  schemaVersion: "1";        // literal string; bump only via this document
  provenance: Provenance;
  domains:   Domain[];       // sorted by id
  nodes:     Node[];         // sorted by id
  edges:     Edge[];         // sorted by from, then to, then field
  conflicts: Conflict[];     // sorted by id
}
```

### Provenance

```ts
interface Provenance {
  generated: string;      // ISO-8601 UTC, e.g. "2026-08-26T15:04:05.000Z"
  derivedFrom: string[];  // repo-relative paths of the inputs actually read,
                          // sorted, e.g. ["cards/cards.json",
                          // "evidence/collisions.json", ...]
  note: "Metadata and aggregate counts only. No record-level data.";
                          // literal string, required verbatim
}
```

## 3. Node

One node per entity in `evidence/entities.json` — **exactly 119** for the
current snapshot (the consumer must not hard-code 119; it must render
whatever conforms).

```ts
interface Node {
  id: string;           // the Salesforce API name VERBATIM, case-sensitive,
                        // e.g. "NEW_Water_System__c", "Account". Unique.
  label: string;        // display label; see label rule below
  apiName: string;      // always identical to id (kept as a separate key so
                        // the UI never renders ids by accident)
  domain: string;       // a Domain.id; every node has exactly one
  recordCount: number | null;
                        // live record count from evidence/org-usage.json
                        // recordCounts; integer >= 0. null when and only
                        // when the object has no entry there (not
                        // queryable / not counted). 0 means "live object,
                        // zero records" and is meaningful — never coerce
                        // null and 0 into each other.
  fieldCount: number;   // integer >= 0, verbatim from entities.json
  inboundRefs: number;  // integer >= 0, verbatim from entities.json
                        // (counts references in the full evidence set,
                        // which may exceed the inbound edges present in
                        // this file — see Edge filtering)
  conflictIds: string[];// sorted; [] when unconflicted (never omitted).
                        // Exactly the ids of every Conflict whose
                        // entityIds contains this node's id (symmetric
                        // closure — see invariant I6).
}
```

**Label rule** (producer): `label` = the entity's `label` from
`entities.json` with XML/HTML entities decoded (`&amp;` → `&`, `&lt;` →
`<`, `&gt;` → `>`, `&quot;` → `"`, `&#39;`/`&apos;` → `'`); when
`entities.json` has no label (standard objects), `label` = the API name
unchanged (e.g. `"OpportunityContactRole"`). The consumer HTML-escapes
labels on render; it must never assume they are entity-encoded.

## 4. Edge

```ts
interface Edge {
  from: string;   // Node.id of the CHILD — the object that carries the
                  // relationship field
  to: string;     // Node.id of the PARENT — the object pointed at.
                  // Self-references (from === to) are legal and occur.
  field: string;  // API name of the relationship field on `from`,
                  // e.g. "Community__c"
  type: "Lookup" | "MasterDetail";   // exactly these two literals
}
```

**Filtering rule** (producer): start from `evidence/edges.json` and keep
an edge iff **both** `from` and `to` are node ids (this drops the ~44
edges whose target is a managed-package object outside the 119). No
synthesized edges: conflict tethers are the consumer's job, derived from
`conflicts[]`, and are never present here.

**Uniqueness**: `(from, to, field)` is unique. Multiple edges between the
same pair with different fields are expected (e.g. Account has several
lookups to Contact) and must all be preserved.

## 5. Domain

```ts
interface Domain {
  id: string;          // lowercase kebab-case, stable forever
  label: string;       // human name for headers/tooltips
  description: string; // one sentence, plain language, for the domain
                       // tooltip and bottom-sheet
  entityIds: string[]; // sorted; the Node.ids belonging to this domain
}
```

The current snapshot has exactly these eight ids (assignment table in
DESIGN.md §11): `digital`, `giving`, `internal`, `people`, `pipeline`,
`places`, `programs`, `trips`. The producer emits exactly these; the
consumer treats the domain list as data (no hard-coded ids, counts, or
labels).

## 6. Conflict

```ts
interface Conflict {
  id: string;          // "<kind-prefix>:<slug>", see grammar below. Unique.
  kind: "dupe-pair" | "term-cluster" | "picklist-neardup";
  title: string;       // short human title, e.g.
                       // "Duplicate pair: Geographic Area"
  entityIds: string[]; // Node.ids involved; ordering per kind, below
  summary: string;     // ONE sentence, plain language, no file paths
  cardId?: string;     // present iff a ratification card covers this
                       // conflict; matches /^[A-Z]{3}-\d{3}$/ and must
                       // exist in cards/cards.json. The UI links it as
                       // href="index.html#" + cardId
  uncarded?: true;     // present (literal true) iff cardId is absent
}
```

**Exactly one** of `cardId` / `uncarded` is present on every conflict —
never both, never neither.

**Id grammar**: prefix `dupe:` / `term:` / `picklist:` plus a slug.
Slugs are derived from API names by: strip a trailing `__c`/`__mdt`/`__e`,
lowercase, replace `_` runs with `-`. Also strip a leading `new-` for the
dupe slugs so the pair shares one name (`dupe:geographic-area`). For
`picklist:` conflicts involving two different host objects, join the two
slugs with `--` in sorted order (`picklist:contact--lead`); a single host
object uses its slug alone (`picklist:account`). Term slugs are the term
itself (`term:engagement`). The complete expected id list for the current
snapshot is enumerated in DESIGN.md §12; ids are stable across rebuilds.

**entityIds ordering by kind**:

- `dupe-pair`: exactly 2 entries, ordered **[legacy, parallel]** exactly
  as `collisions.json:dupeEntityPairs` names them. NOT sorted — the order
  is meaningful and the UI renders index 0 with a "legacy" tag.
- `term-cluster`: sorted. Producer derives membership as: the term's
  `objects` array ∪ every object hosting ≥ 3 of the term's `fields`
  entries, intersected with node ids. Never empty.
- `picklist-neardup`: sorted; length 1 (same-object pairs) or 2
  (cross-object pairs). The `title` must carry the pair count, e.g.
  "Near-duplicate picklists inside Program Activity (14 pairs)", because
  the pair-level detail is not otherwise in this file.

**Card mapping** is the curated constant specified in DESIGN.md §12; the
producer embeds it as a literal table and fails the build if a mapped
cardId is missing from `cards/cards.json`.

## 7. Cross-file invariants (producer MUST assert before writing)

- **I1** `nodes[].id` unique; `domains[].id` unique; `conflicts[].id`
  unique; edge `(from,to,field)` triples unique.
- **I2** Every `node.domain` is a `domains[].id`.
- **I3** `domains[].entityIds` are pairwise disjoint and their union
  equals the set of `nodes[].id` exactly (a partition). Each node's
  `domain` matches the domain whose `entityIds` contains it.
- **I4** Every `edge.from` and `edge.to` is a `nodes[].id`.
- **I5** Every `conflicts[].entityIds` entry is a `nodes[].id`; no
  conflict has an empty `entityIds`.
- **I6** For every node, `node.conflictIds` equals the sorted set of ids
  of conflicts whose `entityIds` include that node (both directions — no
  orphan membership on either side).
- **I7** Every conflict has exactly one of `cardId` / `uncarded: true`;
  every `cardId` exists in `cards/cards.json`.
- **I8** All declared sort orders hold (domains/nodes/conflicts by id;
  edges by from, to, field; all "sorted" arrays per §1's sort rule;
  the dupe-pair exception per §6).
- **I9** `recordCount`, `fieldCount`, `inboundRefs` are integers (or
  `recordCount: null`); none negative.
- **I10** The serialized file contains no key not defined in this
  document.

The producer exits non-zero (failing the build) on any violation. The
consumer performs none of these checks.

## 8. Worked example

A complete, valid instance (three nodes, two edges, one domain, one
conflict). The two edges are real relationships from
`evidence/edges.json`; counts are the real aggregates. Note
`Water_System__c` shows `conflictIds: []` because the only conflict *in
this file* doesn't reference it — I6 is defined over this file, not over
the full snapshot.

```json
{
 "schemaVersion": "1",
 "provenance": {
  "generated": "2026-08-26T15:00:00.000Z",
  "derivedFrom": [
   "cards/cards.json",
   "evidence/collisions.json",
   "evidence/edges.json",
   "evidence/entities.json",
   "evidence/org-usage.json"
  ],
  "note": "Metadata and aggregate counts only. No record-level data."
 },
 "domains": [
  {
   "id": "places",
   "label": "Geography, Communities & Water Systems",
   "description": "Where we work: geographic hierarchies, the communities in them, and the water systems that serve those communities.",
   "entityIds": [
    "Community__c",
    "Community_Served__c",
    "Water_System__c"
   ]
  }
 ],
 "nodes": [
  {
   "id": "Community__c",
   "label": "Community",
   "apiName": "Community__c",
   "domain": "places",
   "recordCount": 13959,
   "fieldCount": 51,
   "inboundRefs": 7,
   "conflictIds": [
    "dupe:community"
   ]
  },
  {
   "id": "Community_Served__c",
   "label": "Community Served",
   "apiName": "Community_Served__c",
   "domain": "places",
   "recordCount": 48859,
   "fieldCount": 5,
   "inboundRefs": 0,
   "conflictIds": [
    "dupe:community"
   ]
  },
  {
   "id": "Water_System__c",
   "label": "Kell Water System",
   "apiName": "Water_System__c",
   "domain": "places",
   "recordCount": 7255,
   "fieldCount": 12,
   "inboundRefs": 2,
   "conflictIds": []
  }
 ],
 "edges": [
  {
   "from": "Community_Served__c",
   "to": "Community__c",
   "field": "Community__c",
   "type": "MasterDetail"
  },
  {
   "from": "Community_Served__c",
   "to": "Water_System__c",
   "field": "Water_System__c",
   "type": "MasterDetail"
  }
 ],
 "conflicts": [
  {
   "id": "dupe:community",
   "kind": "dupe-pair",
   "title": "Duplicate pair: Community vs Community Served",
   "entityIds": [
    "Community__c",
    "Community_Served__c"
   ],
   "summary": "Two live objects may model the same concept: Community (13,959 records) and Community Served (48,859 records) coexist with no ratified distinction.",
   "cardId": "CON-006"
  }
 ]
}
```

Walkthrough against the invariants: ids unique (I1); the one domain's
`entityIds` exactly partition the three nodes and each node says
`"domain": "places"` (I2, I3); both edges connect existing nodes (I4);
the conflict's two entityIds exist and are ordered [legacy, parallel] =
[`Community__c`, `Community_Served__c`] per `dupeEntityPairs` (I5, §6);
both members list `dupe:community` and Water_System__c lists `[]` (I6);
the conflict carries `cardId` and no `uncarded` (I7); domains, nodes,
conflicts, and edges are in sorted order — note `Community__c` <
`Community_Served__c` because lowercased `community__c` sorts before
`community_served__c` (`_` is U+005F, `s` is U+0073... U+005F < U+0073,
so `community__c` wins) (I8); counts are integers (I9); no extra keys
(I10).

## 9. Change control

Any schema change bumps `schemaVersion` and edits this document in the
same commit. Additive optional keys are still a version bump — the
consumer relies on exact key sets (I10).
