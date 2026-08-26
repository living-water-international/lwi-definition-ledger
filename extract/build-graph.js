#!/usr/bin/env node
"use strict";
/**
 * build-graph.js — producer for site/src/explorer-graph.json
 *
 * Reads evidence/entities.json, evidence/edges.json, evidence/collisions.json,
 * evidence/org-usage.json, and cards/cards.json; writes the explorer graph per
 * docs/explorer/CONTRACT.md. Zero npm dependencies; deterministic output
 * (the only run-varying value is provenance.generated, which the contract's
 * Provenance shape requires).
 *
 * The consumer validates NOTHING — this script asserts all ten contract
 * invariants (I1–I10) before writing and exits non-zero on any violation.
 *
 * CONTRACT-DEVIATION: CONTRACT.md §"Producer" names this script
 * extract/explorer-graph.js; it was delivered as extract/build-graph.js per
 * the build instruction. Behavior and output are exactly per the contract —
 * only the producer filename differs.
 */

const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const OUT_PATH = path.join(ROOT, "site", "src", "explorer-graph.json");

function fail(msg) {
  console.error("BUILD FAILED: " + msg);
  process.exit(1);
}

function readJson(rel) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, rel), "utf8"));
}

// ---------------------------------------------------------------------------
// Contract §1 sort rule: ascending by lowercased strings compared as UTF-16
// code units (plain <), ties broken by comparing the originals the same way.
// Locale-independent; NOT localeCompare.
// ---------------------------------------------------------------------------
function contractCompare(a, b) {
  const la = a.toLowerCase();
  const lb = b.toLowerCase();
  if (la < lb) return -1;
  if (la > lb) return 1;
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}
function contractSort(arr) {
  return arr.slice().sort(contractCompare);
}

// Label rule: decode XML/HTML entities. &amp; decoded last to avoid
// double-decoding (e.g. "&amp;lt;" must become "&lt;", not "<").
function decodeEntities(s) {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

// Slug grammar (contract §6): strip trailing __c/__mdt/__e, lowercase,
// replace runs of _ with -.
function slug(apiName) {
  return apiName
    .replace(/__(c|mdt|e)$/i, "")
    .toLowerCase()
    .replace(/_+/g, "-");
}

// Deterministic en-US style thousands grouping (no toLocaleString — locale-
// independent by construction). Used only inside summary/title prose.
function fmtNum(n) {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

// ---------------------------------------------------------------------------
// Domain assignment — DESIGN.md §11, verbatim. 8 domains, 119 entities,
// checksum 11 + 25 + 20 + 14 + 6 + 21 + 14 + 8 = 119.
// ---------------------------------------------------------------------------
const DOMAINS = [
  {
    id: "digital",
    label: "myWater & Digital Giving",
    description:
      "The myWater app's users, social features, and its giving and transaction spine.",
    members: [
      "myWater_User__c", "LWI_Transactions__c", "LWI_Transaction_Allocation__c",
      "LWI_Transaction_Processing__c", "LWI_Recurring__c",
      "LWI_Recurring_Transaction__c", "LWI_Statements__c",
      "LWI_Giving_Intent__c", "LWI_Giving_Intent_Fundings__c", "LWI_Moments__c",
      "LWI_Media__c", "LWI_Follower__c", "LWI_Reactions__c",
      "LWI_Notification__c",
    ],
  },
  {
    id: "giving",
    label: "Fundraising & Revenue",
    description:
      "Gifts, campaigns, revenue goals, and donor-cultivation planning.",
    members: [
      "Opportunity", "OpportunityContactRole", "Campaign", "CampaignMember",
      "npsp__General_Accounting_Unit__c", "Related_Opportunity__c",
      "Gift_Solicitor__c", "Constituent_Solicitor__c", "Legacy_Giving__c",
      "Board_Giving__c", "Earned_Revenue__c", "IDW_Revenue_Goal__c",
      "RevGoalMetadata__mdt", "RevGoalSetting__c", "RevGoals__e",
      "LWI_Engagement_Plan__c", "LWI_Engagement_Plan_Template__c",
      "LWI_Engagement_Plan_Task_Template__c", "AccountPlan",
      "AccountPlanObjective", "AccountPlanObjectiveMeasure",
      "AccountPlanObjMeasRela", "ActionPlan", "ActionPlanItemDependency",
      "ActionPlanTmplItmAssessmentInd",
    ],
  },
  {
    id: "internal",
    label: "Internal Ops & Configuration",
    description: "Help desk and platform plumbing, kept deliberately quiet.",
    members: [
      "Case", "Salesforce_Help_Request__c", "Help_Request_Ticket__c",
      "Admin_Note__c", "Credentials_Share__c", "Cloudinary_API_Setting__mdt",
      "Testing__mdt", "Test_PE__e",
    ],
  },
  {
    id: "people",
    label: "People & Organizations",
    description:
      "Who we know: constituents, organizations, staff, and the data appended to them.",
    members: [
      "Account", "Contact", "Lead", "User", "Contact_Email__c",
      "Account_Assignment__c", "org_org_relationship__c",
      "Third_Party_Data__c", "Tag__c", "Related_Tag__c", "Board_Term__c",
    ],
  },
  {
    id: "pipeline",
    label: "Grants & Funding Pipeline",
    description:
      "Restricted funding: grants, the catalog-to-commitment machinery that connects donor money to field work, and reporting back to funders.",
    members: [
      "Grant__c", "Grant_Approval__c", "Grant_Funder__c", "Grant_Output__c",
      "Grant_Program__c", "Catalog__c", "Catalog_Bundle__c",
      "Catalog_Connector__c", "Commitment__c", "Commitment_Detail__c",
      "Report_Commitment__c", "Donor_Report__c", "Donor_Report_Receipient__c",
      "Special_Request__c", "Kell_Special_Request__c", "Work_Item__c",
      "Work_Item_Dep__c", "Country_Plan__c", "Plan_Item__c",
      "Fundraising_Package__c",
    ],
  },
  {
    id: "places",
    label: "Geography, Communities & Water Systems",
    description:
      "Where we work: geographic hierarchies, the communities in them, and the water systems that serve those communities.",
    members: [
      "Geographic_Area__c", "New_Geographic_Area__c", "Community__c",
      "Community_Served__c", "Water_System__c", "NEW_Water_System__c",
    ],
  },
  {
    id: "programs",
    label: "Programs & Field Data",
    description:
      "What we do in the field, and the survey and form apparatus that measures it.",
    members: [
      "Project__c", "Program__c", "Program_Activity__c",
      "Project_Activity_Association__c", "Activity_Engagement__c",
      "Operations_Maintenance__c", "Associated_Institutions__c",
      "Church_Engagement__c", "Form_Response__c", "Survey__c",
      "Survey_Version__c", "Survey_Response__c", "Survey_Response_Mapping__c",
      "Unprocessed_Survey_Data__c",
    ],
  },
  {
    id: "trips",
    label: "Trips & Events",
    description: "Vision trips, trip logistics, and fundraising events.",
    members: [
      "Trip__c", "Trip_Team__c", "Trip_Team_Members__c",
      "Trip_Team_Settings__c", "Trips_Booking_Request__c", "Trip_Fundings__c",
      "Trip_Fundingd__c", "Trip_Member_Documents__c",
      "Trip_Project_Sponsorship__c", "Trip_Survey__c", "Airport__c",
      "Frequent_Flyer_Number__c", "Hotel_Confirmation_Number__c",
      "Form_Submission__c", "Event_Registration__c", "Event_Guest__c",
      "Event_Expenses__c", "Event_Table__c", "Event_Table_Group__c",
      "Guest_List_Entry__c", "Westfall_Gold__c",
    ],
  },
];

// ---------------------------------------------------------------------------
// Curated conflict → card map — DESIGN.md §12, verbatim. The build fails if a
// mapped cardId is missing from cards/cards.json, if an id here has no
// corresponding evidence, or if the evidence yields a conflict not listed.
// ---------------------------------------------------------------------------

// Dupe pairs, keyed by legacy apiName (ids are curated: note trip-funding is
// singular even though the legacy API name is Trip_Fundings__c).
const DUPE_MAP = {
  Geographic_Area__c: { id: "dupe:geographic-area", cardId: "CON-005" },
  Water_System__c: { id: "dupe:water-system", cardId: "CON-004" },
  Community__c: { id: "dupe:community", cardId: "CON-006" },
  Trip_Fundings__c: { id: "dupe:trip-funding", cardId: "FLD-001" },
};

// Term clusters, keyed by term. null = uncarded.
const TERM_MAP = {
  engagement: "CON-002",
  donor: "CON-003",
  prospect: "CON-001",
  activity: "CON-009",
  recurring: "CON-007",
  transaction: "CON-008",
  gift: "CON-010",
  water: "CON-004",
  community: "CON-006",
  geographic: "CON-005",
  fund: "CON-013",
  commitment: "CON-014",
  trip: "CON-015",
  project: "CON-016",
  program: "CON-016",
  member: "CON-017",
  source: "CON-018",
  payment: "CON-008",
  fiscal: "MET-005",
};

// Picklist near-dup groups, keyed by conflict id. null = uncarded.
// expectedPairs guards against evidence drift.
const PICKLIST_MAP = {
  "picklist:account": { cardId: "FLD-003", expectedPairs: 7 },
  "picklist:program-activity": { cardId: "FLD-003", expectedPairs: 14 },
  "picklist:community": { cardId: "FLD-003", expectedPairs: 1 },
  "picklist:form-response": { cardId: "FLD-003", expectedPairs: 3 },
  "picklist:form-response--new-water-system": { cardId: "FLD-003", expectedPairs: 1 },
  "picklist:form-response--project": { cardId: "FLD-003", expectedPairs: 1 },
  "picklist:new-water-system--project": { cardId: "FLD-003", expectedPairs: 4 },
  "picklist:operations-maintenance--program-activity": { cardId: "FLD-003", expectedPairs: 1 },
  "picklist:program-activity--project": { cardId: "FLD-003", expectedPairs: 1 },
  "picklist:contact--lead": { cardId: "FLD-010", expectedPairs: 3 },
  "picklist:contact--form-submission": { cardId: "FLD-011", expectedPairs: 1 },
  "picklist:form-submission--lead": { cardId: "FLD-011", expectedPairs: 1 },
  "picklist:grant--opportunity": { cardId: "FLD-012", expectedPairs: 1 },
  "picklist:lwi-transactions--opportunity": { cardId: "FLD-013", expectedPairs: 1 },
};

// ---------------------------------------------------------------------------
// Load inputs
// ---------------------------------------------------------------------------
const DERIVED_FROM = [
  "cards/cards.json",
  "evidence/collisions.json",
  "evidence/edges.json",
  "evidence/entities.json",
  "evidence/org-usage.json",
];

const entitiesFile = readJson("evidence/entities.json");
const edgesFile = readJson("evidence/edges.json");
const collisions = readJson("evidence/collisions.json");
const orgUsage = readJson("evidence/org-usage.json");
const cardsFile = readJson("cards/cards.json");

const knownCardIds = new Set(cardsFile.cards.map((c) => c.id));
const recordCounts = orgUsage.recordCounts;

// ---------------------------------------------------------------------------
// Nodes
// ---------------------------------------------------------------------------
const entities = entitiesFile.entities;
const nodeIdSet = new Set(entities.map((e) => e.apiName));
if (nodeIdSet.size !== entities.length) fail("duplicate apiName in entities.json");

// Sanity: the domain table and the entity set must partition-match before we
// even build. (Also enforced later by I3 on the output.)
{
  const assigned = new Set();
  for (const d of DOMAINS) {
    for (const m of d.members) {
      if (assigned.has(m)) fail(`domain table assigns ${m} twice`);
      if (!nodeIdSet.has(m)) fail(`domain table names unknown entity ${m}`);
      assigned.add(m);
    }
  }
  if (assigned.size !== entities.length)
    fail(`domain table covers ${assigned.size} entities, entities.json has ${entities.length}`);
}

const domainOf = {};
for (const d of DOMAINS) for (const m of d.members) domainOf[m] = d.id;

// Display label per node (decoded); used for nodes and for conflict prose.
const labelOf = {};
for (const e of entities) {
  labelOf[e.apiName] = e.label != null ? decodeEntities(e.label) : e.apiName;
}

function recordCountOf(apiName) {
  // null when and only when org-usage.json has no entry (13 entities);
  // 0 is a real "live object, zero records" value — never coerced.
  return Object.prototype.hasOwnProperty.call(recordCounts, apiName)
    ? recordCounts[apiName]
    : null;
}

// conflictIds filled in after conflicts are built.
const nodes = entities.map((e) => ({
  id: e.apiName,
  label: labelOf[e.apiName],
  apiName: e.apiName,
  domain: domainOf[e.apiName],
  recordCount: recordCountOf(e.apiName),
  fieldCount: e.fieldCount, // verbatim
  inboundRefs: e.inboundRefs, // verbatim (full evidence set, pre-filter)
  conflictIds: [],
}));
nodes.sort((a, b) => contractCompare(a.id, b.id));
const nodeByApi = new Map(nodes.map((n) => [n.id, n]));

// ---------------------------------------------------------------------------
// Edges — keep iff both endpoints are node ids (drops managed-package targets)
// ---------------------------------------------------------------------------
const allEdges = edgesFile.edges;
const edges = allEdges
  .filter((e) => nodeIdSet.has(e.from) && nodeIdSet.has(e.to))
  .map((e) => ({ from: e.from, to: e.to, field: e.field, type: e.type }));
const droppedEdges = allEdges.length - edges.length;
edges.sort(
  (a, b) =>
    contractCompare(a.from, b.from) ||
    contractCompare(a.to, b.to) ||
    contractCompare(a.field, b.field)
);

// ---------------------------------------------------------------------------
// Conflicts
// ---------------------------------------------------------------------------
const conflicts = [];

function pushConflict(id, kind, title, entityIds, summary, cardId) {
  const c = { id, kind, title, entityIds, summary };
  if (cardId != null) {
    if (!knownCardIds.has(cardId))
      fail(`conflict ${id} maps to card ${cardId}, missing from cards/cards.json`);
    c.cardId = cardId;
  } else {
    c.uncarded = true;
  }
  conflicts.push(c);
}

function recordsPhrase(apiName) {
  const rc = recordCountOf(apiName);
  if (rc === null) return "no live count";
  return fmtNum(rc) + " record" + (rc === 1 ? "" : "s");
}

// --- Duplicate pairs (4), entityIds ordered [legacy, parallel] verbatim ---
{
  const seen = new Set();
  for (const pair of collisions.dupeEntityPairs) {
    const legacy = pair.legacy.apiName;
    const parallel = pair.parallel.apiName;
    const map = DUPE_MAP[legacy];
    if (!map) fail(`dupe pair with legacy ${legacy} not in curated DUPE_MAP`);
    seen.add(legacy);
    if (!nodeIdSet.has(legacy) || !nodeIdSet.has(parallel))
      fail(`dupe pair ${map.id} references unknown entity`);
    const title = `Duplicate pair: ${labelOf[legacy]} vs ${labelOf[parallel]}`;
    const summary =
      `Two live objects may model the same concept: ${labelOf[legacy]} ` +
      `(${recordsPhrase(legacy)}) and ${labelOf[parallel]} ` +
      `(${recordsPhrase(parallel)}) coexist with no ratified distinction.`;
    pushConflict(map.id, "dupe-pair", title, [legacy, parallel], summary, map.cardId);
  }
  for (const k of Object.keys(DUPE_MAP))
    if (!seen.has(k)) fail(`curated dupe ${k} not found in dupeEntityPairs`);
}

// --- Term clusters (12): objects ∪ hosts of >= 3 matching fields, ∩ nodes ---
{
  const seen = new Set();
  for (const t of collisions.terms) {
    if (!(t.term in TERM_MAP)) fail(`term "${t.term}" not in curated TERM_MAP`);
    seen.add(t.term);
    const perObj = {};
    for (const f of t.fields) perObj[f.object] = (perObj[f.object] || 0) + 1;
    const members = new Set(t.objects.filter((o) => nodeIdSet.has(o)));
    for (const [o, n] of Object.entries(perObj))
      if (n >= 3 && nodeIdSet.has(o)) members.add(o);
    if (members.size === 0) fail(`term cluster "${t.term}" has empty membership`);
    const entityIds = contractSort([...members]);
    const title = `Contested term: ${t.term}`;
    const summary =
      `The word "${t.term}" appears in the names of ${entityIds.length} ` +
      `object${entityIds.length === 1 ? "" : "s"} and ${fmtNum(t.fieldCount)} ` +
      `field${t.fieldCount === 1 ? "" : "s"} with no single ratified meaning.`;
    pushConflict(`term:${t.term}`, "term-cluster", title, entityIds, summary, TERM_MAP[t.term]);
  }
  for (const k of Object.keys(TERM_MAP))
    if (!seen.has(k)) fail(`curated term "${k}" not found in collisions.terms`);
}

// --- Picklist near-dup groups (14): 40 pairs grouped by host-object set ---
{
  const groups = new Map();
  for (const p of collisions.nearDupPicklists) {
    const hosts = contractSort([...new Set([p.a.object, p.b.object])]);
    for (const h of hosts)
      if (!nodeIdSet.has(h)) fail(`picklist pair hosts unknown entity ${h}`);
    const id = "picklist:" + hosts.map(slug).join("--");
    if (!groups.has(id)) groups.set(id, { hosts, pairs: 0 });
    groups.get(id).pairs += 1;
  }
  for (const id of Object.keys(PICKLIST_MAP))
    if (!groups.has(id)) fail(`curated picklist group ${id} not found in evidence`);
  for (const [id, g] of groups) {
    const map = PICKLIST_MAP[id];
    if (!map) fail(`picklist group ${id} derived from evidence but not in curated map`);
    if (g.pairs !== map.expectedPairs)
      fail(`picklist group ${id} has ${g.pairs} pairs, expected ${map.expectedPairs}`);
    const n = g.pairs;
    const pairsWord = `${n} pair${n === 1 ? "" : "s"}`;
    let title, summary;
    if (g.hosts.length === 1) {
      const L = labelOf[g.hosts[0]];
      title = `Near-duplicate picklists inside ${L} (${pairsWord})`;
      summary =
        `${n} near-identical picklist pair${n === 1 ? "" : "s"} inside ` +
        `${L} share${n === 1 ? "s" : ""} most of the same values.`;
    } else {
      const [a, b] = g.hosts;
      title = `Near-duplicate picklists between ${labelOf[a]} and ${labelOf[b]} (${pairsWord})`;
      summary =
        `${n} near-identical picklist pair${n === 1 ? "" : "s"} span` +
        `${n === 1 ? "s" : ""} ${labelOf[a]} and ${labelOf[b]} with most values shared.`;
    }
    pushConflict(id, "picklist-neardup", title, g.hosts, summary, map.cardId);
  }
}

conflicts.sort((a, b) => contractCompare(a.id, b.id));

// --- Node conflictIds: symmetric closure over conflicts[].entityIds (I6) ---
for (const c of conflicts) {
  for (const eid of c.entityIds) {
    const n = nodeByApi.get(eid);
    if (!n) fail(`conflict ${c.id} references unknown entity ${eid}`);
    n.conflictIds.push(c.id);
  }
}
for (const n of nodes) n.conflictIds = contractSort([...new Set(n.conflictIds)]);

// ---------------------------------------------------------------------------
// Domains (output shape)
// ---------------------------------------------------------------------------
const domains = DOMAINS.map((d) => ({
  id: d.id,
  label: d.label,
  description: d.description,
  entityIds: contractSort(d.members),
}));
domains.sort((a, b) => contractCompare(a.id, b.id));

// ---------------------------------------------------------------------------
// Assemble
// ---------------------------------------------------------------------------
const graph = {
  schemaVersion: "1",
  provenance: {
    generated: new Date().toISOString(),
    derivedFrom: contractSort(DERIVED_FROM),
    note: "Metadata and aggregate counts only. No record-level data.",
  },
  domains,
  nodes,
  edges,
  conflicts,
};

// ---------------------------------------------------------------------------
// Invariant assertions (contract §7) — run against the exact payload that is
// about to be serialized. Any failure names its invariant and exits non-zero.
// ---------------------------------------------------------------------------
function assertInvariants(g) {
  const inv = (name, cond, msg) => {
    if (!cond) fail(`invariant ${name} violated: ${msg}`);
  };
  const isSortedBy = (arr, cmp) =>
    arr.every((x, i) => i === 0 || cmp(arr[i - 1], x) < 0);
  const isSortedStrings = (arr) => isSortedBy(arr, contractCompare);

  // I1 — uniqueness
  inv("I1", new Set(g.nodes.map((n) => n.id)).size === g.nodes.length, "node ids not unique");
  inv("I1", new Set(g.domains.map((d) => d.id)).size === g.domains.length, "domain ids not unique");
  inv("I1", new Set(g.conflicts.map((c) => c.id)).size === g.conflicts.length, "conflict ids not unique");
  inv(
    "I1",
    new Set(g.edges.map((e) => JSON.stringify([e.from, e.to, e.field]))).size === g.edges.length,
    "(from,to,field) triples not unique"
  );

  const ids = new Set(g.nodes.map((n) => n.id));
  const domIds = new Set(g.domains.map((d) => d.id));

  // I2 — every node.domain is a domain id
  for (const n of g.nodes)
    inv("I2", domIds.has(n.domain), `node ${n.id} has unknown domain ${n.domain}`);

  // I3 — domains partition the node set; node.domain matches membership
  {
    const seen = new Map();
    for (const d of g.domains)
      for (const eid of d.entityIds) {
        inv("I3", !seen.has(eid), `entity ${eid} in two domains`);
        seen.set(eid, d.id);
      }
    inv("I3", seen.size === g.nodes.length, "domain union != node set (size)");
    for (const n of g.nodes) {
      inv("I3", seen.has(n.id), `node ${n.id} in no domain`);
      inv("I3", seen.get(n.id) === n.domain, `node ${n.id} domain mismatch`);
    }
  }

  // I4 — edge endpoints exist
  for (const e of g.edges) {
    inv("I4", ids.has(e.from), `edge from unknown node ${e.from}`);
    inv("I4", ids.has(e.to), `edge to unknown node ${e.to}`);
  }

  // I5 — conflict entityIds exist and are non-empty
  for (const c of g.conflicts) {
    inv("I5", c.entityIds.length > 0, `conflict ${c.id} has empty entityIds`);
    for (const eid of c.entityIds)
      inv("I5", ids.has(eid), `conflict ${c.id} references unknown node ${eid}`);
  }

  // I6 — node.conflictIds is the exact symmetric closure
  {
    const expect = new Map(g.nodes.map((n) => [n.id, []]));
    for (const c of g.conflicts)
      for (const eid of c.entityIds) expect.get(eid).push(c.id);
    for (const n of g.nodes) {
      const want = contractSort([...new Set(expect.get(n.id))]);
      inv(
        "I6",
        JSON.stringify(n.conflictIds) === JSON.stringify(want),
        `node ${n.id} conflictIds ${JSON.stringify(n.conflictIds)} != ${JSON.stringify(want)}`
      );
    }
  }

  // I7 — exactly one of cardId / uncarded; cardId exists in cards.json
  for (const c of g.conflicts) {
    const hasCard = "cardId" in c;
    const hasUncarded = "uncarded" in c;
    inv("I7", hasCard !== hasUncarded, `conflict ${c.id} has both/neither cardId and uncarded`);
    if (hasCard) {
      inv("I7", /^[A-Z]{3}-\d{3}$/.test(c.cardId), `conflict ${c.id} cardId bad format`);
      inv("I7", knownCardIds.has(c.cardId), `conflict ${c.id} cardId ${c.cardId} not in cards.json`);
    } else {
      inv("I7", c.uncarded === true, `conflict ${c.id} uncarded is not literal true`);
    }
  }

  // I8 — all declared sort orders
  inv("I8", isSortedBy(g.domains, (a, b) => contractCompare(a.id, b.id)), "domains not sorted by id");
  inv("I8", isSortedBy(g.nodes, (a, b) => contractCompare(a.id, b.id)), "nodes not sorted by id");
  inv("I8", isSortedBy(g.conflicts, (a, b) => contractCompare(a.id, b.id)), "conflicts not sorted by id");
  inv(
    "I8",
    isSortedBy(
      g.edges,
      (a, b) =>
        contractCompare(a.from, b.from) ||
        contractCompare(a.to, b.to) ||
        contractCompare(a.field, b.field)
    ),
    "edges not sorted by from,to,field"
  );
  for (const d of g.domains)
    inv("I8", isSortedStrings(d.entityIds), `domain ${d.id} entityIds not sorted`);
  for (const n of g.nodes)
    inv("I8", isSortedStrings(n.conflictIds), `node ${n.id} conflictIds not sorted`);
  inv("I8", isSortedStrings(g.provenance.derivedFrom), "provenance.derivedFrom not sorted");
  for (const c of g.conflicts) {
    if (c.kind === "dupe-pair") {
      // §6 exception: [legacy, parallel] verbatim, NOT sorted
      const pair = collisions.dupeEntityPairs.find(
        (p) => DUPE_MAP[p.legacy.apiName] && DUPE_MAP[p.legacy.apiName].id === c.id
      );
      inv("I8", !!pair, `dupe conflict ${c.id} has no source pair`);
      inv(
        "I8",
        c.entityIds.length === 2 &&
          c.entityIds[0] === pair.legacy.apiName &&
          c.entityIds[1] === pair.parallel.apiName,
        `dupe conflict ${c.id} entityIds not [legacy, parallel]`
      );
    } else {
      inv("I8", isSortedStrings(c.entityIds), `conflict ${c.id} entityIds not sorted`);
      if (c.kind === "picklist-neardup")
        inv(
          "I8",
          c.entityIds.length === 1 || c.entityIds.length === 2,
          `picklist conflict ${c.id} entityIds length ${c.entityIds.length}`
        );
    }
  }

  // I9 — numeric fields are non-negative integers (recordCount may be null)
  for (const n of g.nodes) {
    inv(
      "I9",
      n.recordCount === null || (Number.isInteger(n.recordCount) && n.recordCount >= 0),
      `node ${n.id} recordCount ${n.recordCount}`
    );
    inv("I9", Number.isInteger(n.fieldCount) && n.fieldCount >= 0, `node ${n.id} fieldCount`);
    inv("I9", Number.isInteger(n.inboundRefs) && n.inboundRefs >= 0, `node ${n.id} inboundRefs`);
  }

  // I10 — exact key sets everywhere (no undeclared key, no missing key)
  const exactKeys = (obj, required, optional, where) => {
    const keys = Object.keys(obj);
    for (const k of keys)
      inv("I10", required.includes(k) || optional.includes(k), `undeclared key "${k}" in ${where}`);
    for (const k of required)
      inv("I10", keys.includes(k), `missing key "${k}" in ${where}`);
  };
  exactKeys(g, ["schemaVersion", "provenance", "domains", "nodes", "edges", "conflicts"], [], "top level");
  exactKeys(g.provenance, ["generated", "derivedFrom", "note"], [], "provenance");
  inv(
    "I10",
    g.provenance.note === "Metadata and aggregate counts only. No record-level data.",
    "provenance.note not the literal string"
  );
  inv("I10", g.schemaVersion === "1", "schemaVersion not literal \"1\"");
  for (const d of g.domains)
    exactKeys(d, ["id", "label", "description", "entityIds"], [], `domain ${d.id}`);
  for (const n of g.nodes) {
    exactKeys(
      n,
      ["id", "label", "apiName", "domain", "recordCount", "fieldCount", "inboundRefs", "conflictIds"],
      [],
      `node ${n.id}`
    );
    inv("I10", n.apiName === n.id, `node ${n.id} apiName != id`);
    inv("I10", !/&(amp|lt|gt|quot|#39|apos);/.test(n.label), `node ${n.id} label still entity-encoded`);
  }
  for (const e of g.edges) {
    exactKeys(e, ["from", "to", "field", "type"], [], `edge ${e.from}->${e.to}.${e.field}`);
    inv("I10", e.type === "Lookup" || e.type === "MasterDetail", `edge type ${e.type}`);
  }
  for (const c of g.conflicts) {
    exactKeys(c, ["id", "kind", "title", "entityIds", "summary"], ["cardId", "uncarded"], `conflict ${c.id}`);
    inv(
      "I10",
      ["dupe-pair", "term-cluster", "picklist-neardup"].includes(c.kind),
      `conflict ${c.id} kind ${c.kind}`
    );
  }
}

assertInvariants(graph);

// ---------------------------------------------------------------------------
// Serialize (contract §1): JSON.stringify(data, null, 1), UTF-8, LF line
// endings, one trailing newline.
// ---------------------------------------------------------------------------
const serialized = JSON.stringify(graph, null, 1) + "\n";
if (/\r/.test(serialized)) fail("serialized output contains CR characters");
fs.writeFileSync(OUT_PATH, serialized, "utf8");

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------
console.log(`Wrote ${path.relative(ROOT, OUT_PATH).replace(/\\/g, "/")} (${serialized.length} bytes)`);
console.log(`Nodes: ${graph.nodes.length}`);
// Note: of the dropped edges, 44 target managed-package objects and 1 targets
// the standard "Program" object — all outside the 119-node set, so the
// contract's mechanical filter (both endpoints must be node ids) drops them.
console.log(
  `Edges: ${graph.edges.length} kept of ${allEdges.length} in evidence ` +
    `(${droppedEdges} dropped: targets outside the 119 — managed-package objects plus standard "Program")`
);
const checksum = graph.domains.map((d) => d.entityIds.length).reduce((a, b) => a + b, 0);
console.log(`Domains: ${graph.domains.length}`);
for (const d of graph.domains) console.log(`  ${d.id}: ${d.entityIds.length}`);
console.log(`  checksum: ${graph.domains.map((d) => d.entityIds.length).join(" + ")} = ${checksum}`);
const byKind = {};
for (const c of graph.conflicts) byKind[c.kind] = (byKind[c.kind] || 0) + 1;
console.log(`Conflicts: ${graph.conflicts.length}`);
for (const k of Object.keys(byKind).sort()) console.log(`  ${k}: ${byKind[k]}`);
const uncarded = graph.conflicts.filter((c) => c.uncarded);
console.log(`Uncarded conflicts: ${uncarded.length}`);
for (const c of uncarded) console.log(`  ${c.id} — ${c.title}`);
console.log("All 10 contract invariants (I1-I10) asserted OK.");
