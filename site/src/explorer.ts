/**
 * Model Explorer — a node-based view of the Salesforce data model and its
 * conflicts. Design authority: docs/explorer/DESIGN.md; data contract:
 * docs/explorer/CONTRACT.md (the consumer validates nothing).
 *
 * Rendering: Cytoscape.js (compound nodes) + elkjs (layout). Expand/collapse
 * is implemented by swapping aggregated super-nodes for member nodes in the
 * element set — no plugins. Cytoscape cannot read CSS custom properties, so
 * tokens are read once via getComputedStyle and re-read on scheme change.
 */
import cytoscape from "cytoscape";
import ELK from "elkjs/lib/elk.bundled.js";
import type { ElkNode } from "elkjs/lib/elk.bundled.js";
import graphJson from "./explorer-graph.json";

/* ---------------------------------------------------------------- contract */

type ConflictKind = "dupe-pair" | "term-cluster" | "picklist-neardup";

interface GNode {
  id: string;
  label: string;
  apiName: string;
  domain: string;
  recordCount: number | null;
  fieldCount: number;
  inboundRefs: number;
  conflictIds: string[];
}
interface GEdge { from: string; to: string; field: string; type: "Lookup" | "MasterDetail" }
interface GDomain { id: string; label: string; description: string; entityIds: string[] }
interface GConflict {
  id: string; kind: ConflictKind; title: string; entityIds: string[];
  summary: string; cardId?: string; uncarded?: true;
}
interface ExplorerGraph {
  schemaVersion: "1";
  provenance: { generated: string; derivedFrom: string[]; note: string };
  domains: GDomain[]; nodes: GNode[]; edges: GEdge[]; conflicts: GConflict[];
}

/* ------------------------------------------------------------------- setup */

const app = document.querySelector<HTMLDivElement>("#app")!;
document.body.classList.add("explorer");

let G: ExplorerGraph;
try {
  G = graphJson as unknown as ExplorerGraph;
  if (!G || G.schemaVersion !== "1" || !Array.isArray(G.nodes)) throw new Error("bad graph");
} catch {
  app.innerHTML = `<main><h1>Model Explorer</h1>
    <p>The model snapshot failed to build — the ledger itself is unaffected.</p>
    <p><a href="index.html">Back to the Definition Ledger</a></p></main>`;
  throw new Error("explorer-graph.json missing or malformed");
}

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const fmt = (n: number) => n.toLocaleString("en-US");

/* indexes */
const nodeById = new Map(G.nodes.map((n) => [n.id, n]));
const domainById = new Map(G.domains.map((d) => [d.id, d]));
const conflictById = new Map(G.conflicts.map((c) => [c.id, c]));
const outEdges = new Map<string, GEdge[]>();
const inEdges = new Map<string, GEdge[]>();
for (const e of G.edges) {
  (outEdges.get(e.from) ?? outEdges.set(e.from, []).get(e.from)!).push(e);
  (inEdges.get(e.to) ?? inEdges.set(e.to, []).get(e.to)!).push(e);
}
interface DomStat { members: number; totalRecords: number; conflicts: Set<string> }
const domainStats = new Map<string, DomStat>();
for (const d of G.domains) {
  const st: DomStat = { members: d.entityIds.length, totalRecords: 0, conflicts: new Set() };
  for (const id of d.entityIds) {
    const n = nodeById.get(id)!;
    st.totalRecords += n.recordCount ?? 0;
    n.conflictIds.forEach((c) => st.conflicts.add(c));
  }
  domainStats.set(d.id, st);
}
const provDate = (G.provenance.generated || "").slice(0, 10);

/* platform-plumbing shapes: __mdt / __e / custom-settings objects (DESIGN §4) */
const SETTINGS_OBJECTS = new Set(["RevGoalSetting__c", "Trip_Team_Settings__c"]);
const isPlumbing = (id: string) => /__(mdt|e)$/.test(id) || SETTINGS_OBJECTS.has(id);
const diameter = (rc: number | null) =>
  rc === null || rc === 0 ? 16 : Math.max(16, Math.min(16 + 10 * Math.log10(rc + 1), 64));
const pairCount = (c: GConflict) => {
  const m = /\((\d+) pairs?\)/.exec(c.title);
  return m ? Number(m[1]) : null;
};
const KIND_LABEL: Record<ConflictKind, string> = {
  "dupe-pair": "Duplicate object pairs",
  "term-cluster": "Contested terms",
  "picklist-neardup": "Near-duplicate picklists",
};
const KIND_ICON: Record<ConflictKind, string> = {
  "dupe-pair": "⧉", "term-cluster": "❝", "picklist-neardup": "≈",
};

/* ------------------------------------------------------------------ state */

type View =
  | { kind: "overview" }
  | { kind: "domain"; id: string }
  | { kind: "entity"; id: string }
  | { kind: "conflict"; id: string }
  | { kind: "missing"; msg: string };

let view: View = { kind: "overview" };
let expandedDomains: string[] = [];       // LRU, most recent last
let selectedId: string | null = null;
let conflictsOnly = false;
const activeKinds = new Set<ConflictKind>(["dupe-pair", "term-cluster", "picklist-neardup"]);
let showAllOut = false;
let showAllIn = false;
let renderSeq = 0;
let firstLayoutDone = false;
let neighborCapNote = "";
const posCache = new Map<string, Record<string, { x: number; y: number }>>();

const mqMobile = window.matchMedia("(max-width: 720px)");
const mqDark = window.matchMedia("(prefers-color-scheme: dark)");
const mqHover = window.matchMedia("(hover: hover)");
const isMobile = () => mqMobile.matches;
const expandCap = () => (isMobile() ? 1 : 2);

const activeConflictIds = (n: GNode) =>
  n.conflictIds.filter((cid) => activeKinds.has(conflictById.get(cid)!.kind));
const activeDomainConflicts = (domId: string) =>
  [...domainStats.get(domId)!.conflicts].filter((cid) => activeKinds.has(conflictById.get(cid)!.kind));

/* ------------------------------------------------------------------ shell */

app.innerHTML = `
<div class="x-shell">
  <header class="x-top">
    <span class="x-title">Model Explorer</span>
    <a class="x-back" href="index.html">← Ledger</a>
    <nav class="x-crumb" id="crumb" aria-label="Breadcrumb"></nav>
    <div class="x-search">
      <input id="search" type="search" placeholder="Search objects ( / )"
        autocomplete="off" aria-label="Search objects" />
      <ul id="search-results" class="x-results" hidden></ul>
    </div>
    <button id="reset" class="x-btn" type="button">Reset view</button>
  </header>
  <div class="x-main">
    <aside class="x-rail" id="rail">
      <div class="x-rail-tabs" id="rail-tabs" role="tablist">
        <button data-tab="rail-domains" type="button">Domains</button>
        <button data-tab="rail-conflicts" class="active" type="button">Conflicts</button>
        <button data-tab="rail-legend" type="button">Legend</button>
      </div>
      <section id="rail-domains" class="x-rail-sec" data-off>
        <h3>Domains</h3><div id="domain-list"></div>
      </section>
      <section id="rail-conflicts" class="x-rail-sec">
        <h3>Conflicts (${G.conflicts.length})</h3>
        <div class="x-filters" id="filters"></div>
        <div id="conflict-list"></div>
      </section>
      <section id="rail-legend" class="x-rail-sec" data-off>
        <h3>Legend</h3><div id="legend-mobile"></div>
      </section>
    </aside>
    <div class="x-canvas-wrap" id="wrap">
      <div id="cy" aria-hidden="true"></div>
      <div class="x-badges" id="badges" aria-hidden="true"></div>
      <div class="x-tooltip" id="tooltip" hidden></div>
      <div class="x-notice" id="notice" hidden></div>
      <div class="x-popover" id="popover" hidden></div>
      <div class="x-legend" id="legend"></div>
    </div>
    <aside class="x-panel" id="panel" hidden></aside>
  </div>
</div>`;

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const crumbEl = el<HTMLElement>("crumb");
const noticeEl = el<HTMLDivElement>("notice");
const popEl = el<HTMLDivElement>("popover");
const panelEl = el<HTMLElement>("panel");
const tipEl = el<HTMLDivElement>("tooltip");
const badgesEl = el<HTMLDivElement>("badges");
const wrapEl = el<HTMLDivElement>("wrap");
const searchEl = el<HTMLInputElement>("search");
const resultsEl = el<HTMLUListElement>("search-results");

/* ------------------------------------------------------------------ tokens */

interface Tokens {
  ink: string; soft: string; faint: string; rule: string; ground: string;
  surface: string; accent: string; accentSoft: string; warn: string;
}
function readTokens(): Tokens {
  const cs = getComputedStyle(document.documentElement);
  const v = (n: string) => cs.getPropertyValue(n).trim();
  return {
    ink: v("--ink"), soft: v("--soft"), faint: v("--faint"), rule: v("--rule"),
    ground: v("--ground"), surface: v("--surface"), accent: v("--accent"),
    accentSoft: v("--accent-soft"), warn: v("--warn"),
  };
}

function buildStyle(t: Tokens): cytoscape.StylesheetJson {
  return [
    { selector: "node", style: {
      "background-color": t.surface, "border-width": 1.5, "border-color": t.rule,
      shape: "ellipse", width: "data(w)", height: "data(h)",
      label: "data(label)", color: t.ink, "font-size": 11,
      "text-valign": "bottom", "text-halign": "center", "text-margin-y": 6,
      "text-wrap": "wrap", "text-max-width": "110",
    } },
    { selector: "node[shape='diamond']", style: { shape: "diamond" } },
    { selector: "node[borderStyle='dashed']", style: { "border-style": "dashed" } },
    { selector: "node[type='super']", style: {
      shape: "round-rectangle", "font-size": 12, "font-weight": 600,
      "text-valign": "center", "text-margin-y": 0, "text-max-width": "150",
      "background-color": t.surface, "border-color": t.rule,
    } },
    { selector: "node[type='container']", style: {
      shape: "round-rectangle", "background-color": t.ground, "background-opacity": 1,
      "border-width": 1, "border-color": t.rule, "font-size": 10, color: t.soft,
      "text-valign": "top", "text-halign": "center", "text-margin-y": -8,
      "text-max-width": "400", padding: "18px",
    } },
    { selector: "node.conflicted", style: {
      "outline-width": 2, "outline-color": t.warn, "outline-offset": 2, "outline-opacity": 1,
    } },
    { selector: "node:selected", style: {
      "background-color": t.accentSoft, "border-color": t.accent, "border-width": 2,
    } },
    { selector: "node.hovered", style: { "border-color": t.accent } },
    { selector: "node.glow, node.conflict-member", style: {
      "underlay-color": t.warn, "underlay-opacity": 0.3, "underlay-padding": 8,
    } },
    { selector: "node.dimmed", style: { opacity: 0.25 } },
    { selector: "node.dim35", style: { opacity: 0.35 } },
    { selector: "node.nolabel", style: { "text-opacity": 0 } },
    { selector: "edge", style: {
      "curve-style": "bezier", "line-color": t.faint, width: 1, opacity: 0.6,
      "target-arrow-shape": "triangle", "target-arrow-color": t.faint,
      "arrow-scale": 0.8, "font-size": 9, color: t.soft,
      "text-rotation": "autorotate", "text-background-color": t.ground,
      "text-background-opacity": 0.85, "text-background-padding": "2px",
      "loop-direction": "-45deg", "loop-sweep": "40deg",
    } },
    { selector: "edge[kind='md']", style: { width: 2, opacity: 1 } },
    { selector: "edge[kind='agg']", style: {
      width: "data(w)", opacity: 0.75, label: "data(label)",
    } },
    { selector: "edge.hl", style: {
      "line-color": t.accent, "target-arrow-color": t.accent, opacity: 1,
    } },
    { selector: "edge.tether", style: {
      "line-color": t.warn, "target-arrow-shape": "none", color: t.warn,
      label: "data(label)", opacity: 1,
    } },
    { selector: "edge[tetherKind='dupe-pair']", style: { "line-style": "dashed", width: 2 } },
    { selector: "edge[tetherKind='picklist-neardup']", style: { "line-style": "dotted", width: 1.5 } },
    { selector: "edge.dimmed", style: { opacity: 0.1 } },
    { selector: "edge.nolabel", style: { "text-opacity": 0 } },
    { selector: "edge.kind-off, node.kind-off", style: { display: "none" } },
  ] as unknown as cytoscape.StylesheetJson;
}

/* --------------------------------------------------------------- cytoscape */

const coarse = window.matchMedia("(pointer: coarse)").matches;
const cy = cytoscape({
  container: el("cy"),
  style: buildStyle(readTokens()),
  minZoom: 0.2, maxZoom: 2.5,
  boxSelectionEnabled: false,
  autoungrabify: coarse,
});
const elk = new ELK();

mqDark.addEventListener("change", () => {
  // let the CSS re-evaluate first, then restyle the canvas from fresh tokens
  requestAnimationFrame(() => { cy.style(buildStyle(readTokens())); scheduleBadges(); });
});

/* ------------------------------------------------------------ element build */

interface Built {
  eles: cytoscape.ElementDefinition[];
  elkRoot: ElkNode;
  key: string;
}

function entityNodeDef(n: GNode, parent?: string): cytoscape.ElementDefinition {
  const size = diameter(n.recordCount);
  return { group: "nodes", data: {
    id: n.id, label: n.label, type: "entity", parent,
    w: size, h: size,
    shape: isPlumbing(n.id) ? "diamond" : "ellipse",
    borderStyle: n.recordCount === null || n.recordCount === 0 ? "dashed" : "solid",
  } };
}
function superNodeDef(d: GDomain): cytoscape.ElementDefinition {
  return { group: "nodes", data: {
    id: "dom:" + d.id, label: d.label, type: "super", domId: d.id,
    w: Math.max(120, Math.min(d.label.length * 7.2, 210)), h: 48,
  } };
}
function tetherDefs(visible: Set<string>): cytoscape.ElementDefinition[] {
  const out: cytoscape.ElementDefinition[] = [];
  for (const c of G.conflicts) {
    if (c.kind === "term-cluster") continue; // no permanent canvas marks
    if (c.entityIds.length !== 2) continue;  // same-object picklists get a badge
    const [a, b] = c.entityIds;
    if (!visible.has(a) || !visible.has(b)) continue;
    const n = pairCount(c);
    out.push({ group: "edges", classes: "tether" + (activeKinds.has(c.kind) ? "" : " kind-off"),
      data: {
        id: "tether:" + c.id, source: a, target: b, tetherKind: c.kind, conflictId: c.id,
        label: c.kind === "dupe-pair" ? "duplicate pair" : `≈ picklists${n ? ` (${n})` : ""}`,
      } });
  }
  return out;
}

function buildElements(): Built {
  const eles: cytoscape.ElementDefinition[] = [];
  const elkChildren: ElkNode[] = [];
  const elkEdges: { id: string; sources: string[]; targets: string[] }[] = [];
  neighborCapNote = "";

  if (view.kind === "entity") {
    const focus = nodeById.get(view.id)!;
    const partners = new Set<string>();
    for (const e of outEdges.get(focus.id) ?? []) if (e.to !== focus.id) partners.add(e.to);
    for (const e of inEdges.get(focus.id) ?? []) if (e.from !== focus.id) partners.add(e.from);
    let neigh = [...partners].map((id) => nodeById.get(id)!);
    if (neigh.length > 24) {
      neigh = neigh.sort((a, b) => (b.recordCount ?? -1) - (a.recordCount ?? -1)).slice(0, 24);
      neighborCapNote = `Showing the 24 busiest of ${partners.size} neighbors.`;
    }
    const visible = new Set([focus.id, ...neigh.map((n) => n.id)]);
    for (const id of visible) {
      const n = nodeById.get(id)!;
      eles.push(entityNodeDef(n));
      const size = diameter(n.recordCount);
      elkChildren.push({ id, width: Math.max(size, Math.min(n.label.length * 6.5, 112)), height: size + 26 });
    }
    let i = 0;
    for (const e of G.edges) {
      if (!visible.has(e.from) || !visible.has(e.to)) continue;
      const id = `e${i++}:${e.from}>${e.to}:${e.field}`;
      eles.push({ group: "edges", data: {
        id, source: e.from, target: e.to, field: e.field, relType: e.type,
        kind: e.type === "MasterDetail" ? "md" : "lk",
      } });
      if (e.from !== e.to) elkEdges.push({ id, sources: [e.from], targets: [e.to] });
    }
    eles.push(...tetherDefs(visible));
    return { eles, elkRoot: rootFor(elkChildren, elkEdges), key: "entity:" + view.id };
  }

  const expanded = view.kind === "conflict"
    ? [...new Set(conflictById.get(view.id)!.entityIds.map((id) => nodeById.get(id)!.domain))]
    : view.kind === "domain" ? expandedDomains.slice() : [];
  const expandedSet = new Set(expanded);
  const visibleMembers = new Set<string>();

  for (const d of G.domains) {
    if (expandedSet.has(d.id)) {
      eles.push({ group: "nodes", data: {
        id: "dom:" + d.id, label: d.label.toUpperCase() + "  ⊖", type: "container", domId: d.id,
      } });
      const kids: ElkNode[] = [];
      for (const id of d.entityIds) {
        const n = nodeById.get(id)!;
        visibleMembers.add(id);
        eles.push(entityNodeDef(n, "dom:" + d.id));
        const size = diameter(n.recordCount);
        kids.push({ id, width: Math.max(size, Math.min(n.label.length * 6.5, 112)), height: size + 26 });
      }
      elkChildren.push({ id: "dom:" + d.id, children: kids, layoutOptions: {
        "elk.padding": "[top=46.0,left=22.0,bottom=22.0,right=22.0]",
      } });
    } else {
      const def = superNodeDef(d);
      eles.push(def);
      elkChildren.push({ id: "dom:" + d.id, width: def.data.w as number, height: def.data.h as number });
    }
  }

  // real edges: individual when both endpoints are visible members; otherwise
  // aggregated between the mapped visible elements (super-nodes)
  const agg = new Map<string, { s: string; t: string; count: number }>();
  let i = 0;
  for (const e of G.edges) {
    const s = visibleMembers.has(e.from) ? e.from : "dom:" + nodeById.get(e.from)!.domain;
    const t = visibleMembers.has(e.to) ? e.to : "dom:" + nodeById.get(e.to)!.domain;
    if (visibleMembers.has(e.from) && visibleMembers.has(e.to)) {
      const id = `e${i++}:${e.from}>${e.to}:${e.field}`;
      eles.push({ group: "edges", data: {
        id, source: e.from, target: e.to, field: e.field, relType: e.type,
        kind: e.type === "MasterDetail" ? "md" : "lk",
      } });
      if (e.from !== e.to) elkEdges.push({ id, sources: [e.from], targets: [e.to] });
    } else if (s !== t) {
      const k = s + ">" + t;
      const a = agg.get(k) ?? { s, t, count: 0 };
      a.count++; agg.set(k, a);
    }
  }
  for (const [k, a] of agg) {
    const id = "agg:" + k;
    eles.push({ group: "edges", data: {
      id, source: a.s, target: a.t, kind: "agg", count: a.count,
      w: Math.max(1.5, Math.min(1.5 + 2 * Math.log10(a.count + 1) * 2, 8)),
      label: a.count === 1 ? "1 link" : `${a.count} links`,
    } });
    elkEdges.push({ id, sources: [a.s], targets: [a.t] });
  }
  eles.push(...tetherDefs(visibleMembers));

  const key = view.kind === "conflict"
    ? "conflict:" + view.id
    : (view.kind === "domain" ? "domain:" : "overview:") + expanded.slice().sort().join(",");
  return { eles, elkRoot: rootFor(elkChildren, elkEdges), key };
}

function rootFor(children: ElkNode[], edges: { id: string; sources: string[]; targets: string[] }[]): ElkNode {
  const overview = view.kind === "overview";
  return {
    id: "root",
    layoutOptions: overview
      ? { "elk.algorithm": "org.eclipse.elk.box", "elk.spacing.nodeNode": "34" }
      : {
          "elk.algorithm": "layered", "elk.direction": "RIGHT",
          "elk.hierarchyHandling": "INCLUDE_CHILDREN",
          "elk.spacing.nodeNode": "34",
          "elk.layered.spacing.nodeNodeBetweenLayers": "64",
          "elk.spacing.componentComponent": "46",
          "elk.separateConnectedComponents": "true",
        },
    children,
    edges,
  };
}

/* ---------------------------------------------------------------- notices */

function showNotice(html: string, opts: { quiet?: boolean; pulse?: boolean; dismiss?: boolean } = {}) {
  noticeEl.innerHTML = html + (opts.dismiss
    ? `<button class="x-btn x-dismiss" type="button" onclick="this.parentElement.hidden=true">Dismiss</button>` : "");
  noticeEl.className = "x-notice" + (opts.quiet ? " quiet" : "") + (opts.pulse ? " pulse" : "");
  noticeEl.hidden = false;
}
function hideNotice() { noticeEl.hidden = true; }

/* ----------------------------------------------------------------- render */

async function render() {
  const my = ++renderSeq;
  hideTip();
  renderCrumb();
  renderRail();
  popEl.hidden = true;

  if (view.kind === "missing") {
    cy.elements().remove();
    badgesEl.innerHTML = "";
    showNotice(`<p>${esc(view.msg)}</p><p><a href="#/overview">Back to the overview</a></p>`);
    return;
  }
  hideNotice();
  if (!firstLayoutDone) {
    showNotice(`Laying out ${G.nodes.length} objects…`, { quiet: true, pulse: true });
  }

  const built = buildElements();
  let positions = posCache.get(built.key);
  let layoutFailed = false;
  if (!positions) {
    try {
      const laid = await elk.layout(built.elkRoot);
      if (my !== renderSeq) return; // superseded by a newer navigation
      positions = {};
      const walk = (node: ElkNode, ox: number, oy: number) => {
        for (const c of node.children ?? []) {
          const x = ox + (c.x ?? 0), y = oy + (c.y ?? 0);
          if (c.children?.length) walk(c, x, y);
          else positions![c.id] = { x: x + (c.width ?? 0) / 2, y: y + (c.height ?? 0) / 2 };
        }
      };
      walk(laid, 0, 0);
      posCache.set(built.key, positions);
    } catch {
      layoutFailed = true;
    }
  }
  if (my !== renderSeq) return;

  // remember where retained nodes were, so the transition tweens
  const oldPos = new Map<string, { x: number; y: number }>();
  cy.nodes().forEach((n) => { oldPos.set(n.id(), { ...n.position() }); });

  cy.batch(() => {
    cy.elements().remove();
    const added = cy.add(built.eles);
    added.nodes().forEach((n) => {
      if (n.isParent()) return;
      const prev = oldPos.get(n.id());
      const target = positions?.[n.id()];
      n.position(prev ?? target ?? { x: 0, y: 0 });
    });
  });

  if (layoutFailed || !positions) {
    cy.layout({ name: "grid", fit: true, padding: 40 }).run();
    showNotice(`Automatic layout unavailable — showing a simple grid.`, { dismiss: true });
  } else {
    const pos = positions;
    cy.nodes().filter((n) => !n.isParent()).layout({
      name: "preset",
      positions: (n: cytoscape.NodeSingular) => pos[n.id()] ?? n.position(),
      animate: firstLayoutDone, animationDuration: 300,
      fit: true, padding: 40,
    } as cytoscape.LayoutOptions).run();
  }
  firstLayoutDone = true;
  if (!noticeEl.hidden && noticeEl.classList.contains("pulse")) hideNotice();

  applyStateClasses();
  applyZoomClasses();
  scheduleBadges();

  // restore selection if the node is still on screen
  if (selectedId && cy.getElementById(selectedId).nonempty()) {
    cy.getElementById(selectedId).select();
  } else if (view.kind === "entity") {
    selectedId = view.id;
    cy.getElementById(view.id).select();
    renderPanel(view.id);
  } else if (selectedId) {
    selectedId = null;
    panelEl.hidden = true;
  }

  if (view.kind === "conflict") renderPopover(conflictById.get(view.id)!);

  if (neighborCapNote) showNotice(esc(neighborCapNote), { quiet: true, dismiss: true });

  // "conflicts only" over an unconflicted expanded domain: point at the rail
  if (conflictsOnly && view.kind === "domain") {
    const anyConf = expandedDomains.some((d) => activeDomainConflicts(d).length > 0);
    if (!anyConf) showNotice(
      "No contested objects in this domain — the rail lists where they are.",
      { quiet: true, dismiss: true });
  }
}

/* -------------------------------------------------------- classes / badges */

function applyStateClasses() {
  cy.batch(() => {
    cy.elements().removeClass("dimmed dim35 conflict-member glow conflicted kind-off");
    cy.nodes("[type='entity']").forEach((n) => {
      if (activeConflictIds(nodeById.get(n.id())!).length > 0) n.addClass("conflicted");
    });
    cy.edges("[tetherKind]").forEach((e) => {
      if (!activeKinds.has(e.data("tetherKind") as ConflictKind)) e.addClass("kind-off");
    });
    if (view.kind === "conflict") {
      const c = conflictById.get(view.id)!;
      const members = new Set(c.entityIds);
      cy.nodes().forEach((n) => {
        if (n.isParent()) return;
        if (members.has(n.id())) n.addClass("conflict-member");
        else n.addClass("dimmed");
      });
      cy.edges().forEach((e) => {
        if (e.data("conflictId") === c.id) return;
        e.addClass("dimmed");
      });
    }
    if (conflictsOnly) {
      cy.nodes("[type='entity']").forEach((n) => {
        if (activeConflictIds(nodeById.get(n.id())!).length === 0) n.addClass("dim35");
      });
      cy.nodes("[type='super']").forEach((n) => {
        if (activeDomainConflicts(n.data("domId")).length === 0) n.addClass("dim35");
      });
    }
  });
}

function applyZoomClasses() {
  const z = cy.zoom();
  cy.batch(() => {
    cy.nodes().toggleClass("nolabel", z < 0.5);
    cy.edges().toggleClass("nolabel", z < (isMobile() ? 1.5 : 1.2));
  });
}
cy.on("zoom", applyZoomClasses);

/* HTML badge overlay — Cytoscape has one label per node, so ⚠/≈/0 badges and
   the small text tags are DOM chips repositioned on every canvas render. */
let badgeRaf = 0;
function scheduleBadges() {
  if (badgeRaf) return;
  badgeRaf = requestAnimationFrame(() => { badgeRaf = 0; updateBadges(); });
}
cy.on("render", scheduleBadges);

function badge(cls: string, text: string, x: number, y: number): string {
  return `<span class="x-badge ${cls}" style="left:${x.toFixed(1)}px;top:${y.toFixed(1)}px">${esc(text)}</span>`;
}
function updateBadges() {
  const z = cy.zoom();
  const parts: string[] = [];
  const termConflict = view.kind === "conflict" && conflictById.get(view.id)!.kind === "term-cluster"
    ? conflictById.get(view.id)! : null;
  cy.nodes().forEach((n) => {
    if (n.isParent() || n.removed()) return;
    if (n.hasClass("dimmed")) return;
    const bb = n.renderedBoundingBox({ includeLabels: false });
    if (bb.x2 < 0 || bb.y2 < 0 || bb.x1 > wrapEl.clientWidth || bb.y1 > wrapEl.clientHeight) return;
    const under: string[] = [];
    if (n.data("type") === "super") {
      const cnt = activeDomainConflicts(n.data("domId")).length;
      if (cnt > 0) parts.push(badge("warn", `⚠ ${cnt}`, bb.x2, bb.y1));
    } else {
      const gn = nodeById.get(n.id())!;
      const confs = activeConflictIds(gn).map((cid) => conflictById.get(cid)!);
      const warnCnt = confs.length;
      if (warnCnt > 0) parts.push(badge("warn", `⚠ ${warnCnt}`, bb.x2, bb.y1));
      if (gn.recordCount === 0) parts.push(badge("ghost", "0", bb.x1, bb.y2));
      const samePick = confs.find((c) => c.kind === "picklist-neardup" && c.entityIds.length === 1);
      if (samePick) {
        const pc = pairCount(samePick);
        parts.push(badge("approx", `≈ ${pc ?? ""}`.trim(), bb.x2, bb.y2));
      }
      const legacy = confs.some((c) => c.kind === "dupe-pair" && c.entityIds[0] === gn.id);
      if (legacy && (z >= 0.5 || view.kind === "conflict")) under.push(`<span class="x-badge tag">legacy</span>`);
      if (termConflict && termConflict.entityIds.includes(gn.id)) {
        under.push(`<span class="x-badge term">${esc(termConflict.id.slice(5))}</span>`);
      }
      if (z >= 0.5 && view.kind === "entity" && view.id !== gn.id) {
        under.push(`<span class="x-badge tag">${esc(domainById.get(gn.domain)!.label)}</span>`);
      }
    }
    if (under.length) {
      const lb = n.renderedBoundingBox({ includeLabels: true });
      const cx = (bb.x1 + bb.x2) / 2;
      under.forEach((html, i) => {
        parts.push(html.replace('class="x-badge',
          `style="left:${cx.toFixed(1)}px;top:${(lb.y2 + 9 + i * 15).toFixed(1)}px" class="x-badge`));
      });
    }
  });
  badgesEl.innerHTML = parts.join("");
}

/* ---------------------------------------------------------------- tooltip */

function showTip(html: string, rx: number, ry: number) {
  tipEl.innerHTML = html;
  tipEl.hidden = false;
  const w = wrapEl.clientWidth;
  const x = Math.min(rx + 14, Math.max(8, w - tipEl.offsetWidth - 8));
  const y = Math.max(8, ry - tipEl.offsetHeight - 10);
  tipEl.style.left = x + "px";
  tipEl.style.top = y + "px";
}
function hideTip() { tipEl.hidden = true; }

function nodeTipHtml(id: string): string {
  const n = nodeById.get(id)!;
  const rec = n.recordCount === null ? `<span class="t-soft">no live count</span>`
    : `${fmt(n.recordCount)} records`;
  const conf = n.conflictIds.length
    ? `<div class="t-warn">⚠ ${n.conflictIds.length} conflict${n.conflictIds.length > 1 ? "s" : ""}</div>` : "";
  return `<div class="t-title">${esc(n.label)}</div>
    <div class="t-api">${esc(n.apiName)}</div><div>${rec}</div>${conf}`;
}
function superTipHtml(domId: string): string {
  const d = domainById.get(domId)!;
  const st = domainStats.get(domId)!;
  return `<div class="t-title">${esc(d.label)}</div>
    <div class="t-soft">${esc(d.description)}</div>
    <div>${st.members} objects · ${fmt(st.totalRecords)} records</div>
    ${st.conflicts.size ? `<div class="t-warn">⚠ ${st.conflicts.size} conflict${st.conflicts.size > 1 ? "s" : ""}</div>` : ""}`;
}

if (mqHover.matches) {
  cy.on("mouseover", "node", (evt) => {
    const n = evt.target as cytoscape.NodeSingular;
    if (n.isParent()) return;
    n.addClass("hovered");
    if (n.data("type") === "entity") n.connectedEdges().addClass("hl");
    const p = n.renderedPosition();
    showTip(n.data("type") === "super" ? superTipHtml(n.data("domId")) : nodeTipHtml(n.id()), p.x, p.y);
  });
  cy.on("mouseout", "node", (evt) => {
    (evt.target as cytoscape.NodeSingular).removeClass("hovered");
    (evt.target as cytoscape.NodeSingular).connectedEdges().removeClass("hl");
    hideTip();
  });
  cy.on("mouseover", "edge", (evt) => {
    const e = evt.target as cytoscape.EdgeSingular;
    let html: string;
    if (e.data("kind") === "agg") {
      html = `<div>${e.data("count")} relationship${e.data("count") > 1 ? "s" : ""}</div>`;
    } else if (e.data("tetherKind")) {
      const c = conflictById.get(e.data("conflictId"))!;
      html = `<div class="t-warn">${esc(c.title)}</div><div class="t-soft">Click for detail</div>`;
    } else {
      const src = nodeById.get(e.source().id())!;
      const tgt = nodeById.get(e.target().id())!;
      html = `<div class="t-api">${esc(src.apiName)}.${esc(e.data("field"))}</div>
        <div>→ ${esc(tgt.label)} <span class="t-soft">(${e.data("relType") === "MasterDetail" ? "Master-Detail" : "Lookup"})</span></div>`;
    }
    const p = evt.renderedPosition ?? e.midpoint();
    showTip(html, p.x, p.y);
  });
  cy.on("mouseout", "edge", hideTip);
}

/* -------------------------------------------------------------- navigation */

function setHash(h: string) {
  if (location.hash === h) { onHashChange(); return; }
  location.hash = h;
}
function parseHash(): View {
  const raw = decodeURIComponent(location.hash);
  if (raw === "" || raw === "#" || raw === "#/" || raw === "#/overview") return { kind: "overview" };
  let m = /^#\/domain\/(.+)$/.exec(raw);
  if (m) return domainById.has(m[1]) ? { kind: "domain", id: m[1] }
    : { kind: "missing", msg: `That domain isn't in this snapshot.` };
  m = /^#\/entity\/(.+)$/.exec(raw);
  if (m) return nodeById.has(m[1]) ? { kind: "entity", id: m[1] }
    : { kind: "missing", msg: `That object isn't in this snapshot.` };
  m = /^#\/conflict\/(.+)$/.exec(raw);
  if (m) return conflictById.has(m[1]) ? { kind: "conflict", id: m[1] }
    : { kind: "missing", msg: `That conflict isn't in this snapshot.` };
  return { kind: "missing", msg: "Nothing lives at that address." };
}
function onHashChange() {
  view = parseHash();
  if (view.kind === "overview") expandedDomains = [];
  if (view.kind === "domain") {
    const id = view.id;
    expandedDomains = expandedDomains.filter((d) => d !== id);
    expandedDomains.push(id);
    while (expandedDomains.length > expandCap()) expandedDomains.shift();
  }
  showAllOut = showAllIn = false;
  void render();
}
window.addEventListener("hashchange", onHashChange);

function escapeUp() {
  if (!resultsEl.hidden) { closeResults(); return; }
  if (!popEl.hidden) { popEl.hidden = true; return; }
  // a selection is the only "depth" at overview/domain altitude; elsewhere Esc climbs
  if (selectedId && (view.kind === "overview" || view.kind === "domain")) { deselect(); return; }
  if (view.kind === "entity") { setHash("#/domain/" + nodeById.get(view.id)!.domain); return; }
  if (view.kind === "domain" || view.kind === "conflict" || view.kind === "missing") { setHash("#/overview"); return; }
}

function deselect() {
  selectedId = null;
  cy.$(":selected").unselect();
  panelEl.hidden = true;
}

/* ------------------------------------------------------------- canvas taps */

let lastTapId = "";
let lastTapAt = 0;

cy.on("tap", (evt) => {
  if (evt.target !== cy) return;
  deselect();
});
cy.on("tap", "node", (evt) => {
  const n = evt.target as cytoscape.NodeSingular;
  const type = n.data("type");
  if (type === "super") { setHash("#/domain/" + n.data("domId")); return; }
  if (type === "container") { // header ⊖ — collapse back to a super-node
    if (view.kind === "conflict") return;
    const domId = n.data("domId");
    expandedDomains = expandedDomains.filter((d) => d !== domId);
    setHash(expandedDomains.length
      ? "#/domain/" + expandedDomains[expandedDomains.length - 1]
      : "#/overview");
    return;
  }
  // entity: single tap selects, a second tap within 350 ms focuses
  const now = Date.now();
  if (lastTapId === n.id() && now - lastTapAt < 350) {
    setHash("#/entity/" + n.id());
  } else {
    selectedId = n.id();
    cy.$(":selected").unselect();
    n.select();
    showAllOut = showAllIn = false;
    renderPanel(n.id());
  }
  lastTapId = n.id(); lastTapAt = now;
});
cy.on("tap", "edge[tetherKind]", (evt) => {
  const id = (evt.target as cytoscape.EdgeSingular).data("conflictId");
  setHash("#/conflict/" + id);
});

/* ------------------------------------------------------------- breadcrumb */

function renderCrumb() {
  const seg = (label: string, hash?: string) => hash
    ? `<button type="button" data-nav="${esc(hash)}">${esc(label)}</button>`
    : `<span class="here">${esc(label)}</span>`;
  const sep = `<span class="sep">›</span>`;
  let html = "";
  if (view.kind === "overview" || view.kind === "missing") html = seg("Model");
  else if (view.kind === "domain") html = seg("Model", "#/overview") + sep + seg(domainById.get(view.id)!.label);
  else if (view.kind === "entity") {
    const n = nodeById.get(view.id)!;
    const d = domainById.get(n.domain)!;
    html = seg("Model", "#/overview") + sep +
      seg(d.label, "#/domain/" + d.id) + sep + seg(n.label);
  } else if (view.kind === "conflict") {
    html = seg("Model", "#/overview") + sep + seg("Conflicts") + sep +
      seg(conflictById.get(view.id)!.title);
  }
  crumbEl.innerHTML = html;
}
crumbEl.addEventListener("click", (ev) => {
  const b = (ev.target as HTMLElement).closest<HTMLButtonElement>("[data-nav]");
  if (b) setHash(b.dataset.nav!);
});

/* ------------------------------------------------------------------- rail */

function cardChip(c: GConflict): string {
  return c.cardId
    ? `<a class="x-chip-card" href="index.html#${esc(c.cardId)}">${esc(c.cardId)}</a>`
    : `<span class="x-chip-uncarded">uncarded</span>`;
}

function renderRail() {
  el("filters").innerHTML = `
    <label class="master"><input type="checkbox" id="f-only" ${conflictsOnly ? "checked" : ""}/>
      Conflicts only</label>
    ${(Object.keys(KIND_LABEL) as ConflictKind[]).map((k) => `
      <label><input type="checkbox" data-kind="${k}" ${activeKinds.has(k) ? "checked" : ""}/>
        <span class="x-conf-ico">${KIND_ICON[k]}</span>${esc(KIND_LABEL[k])}</label>`).join("")}`;

  const groups = (Object.keys(KIND_LABEL) as ConflictKind[])
    .filter((k) => activeKinds.has(k))
    .map((k) => {
      const rows = G.conflicts.filter((c) => c.kind === k).map((c) => `
        <button class="x-conf-row${view.kind === "conflict" && view.id === c.id ? " active" : ""}"
          type="button" data-conflict="${esc(c.id)}">
          <span class="x-conf-ico">${KIND_ICON[k]}</span>
          <span class="x-conf-body">
            <span class="x-conf-title">${esc(c.title)}</span>
            <span class="x-conf-meta">
              <span class="x-conf-n">${c.entityIds.length} object${c.entityIds.length > 1 ? "s" : ""}</span>
              ${cardChip(c)}
            </span>
          </span>
        </button>`).join("");
      return rows ? `<div class="x-conf-group"><h3>${esc(KIND_LABEL[k])}</h3>${rows}</div>` : "";
    }).join("");
  el("conflict-list").innerHTML = groups || `<p class="x-none">All conflict kinds are filtered out.</p>`;

  el("domain-list").innerHTML = G.domains.map((d) => {
    const st = domainStats.get(d.id)!;
    return `<button class="x-conf-row" type="button" data-domain="${esc(d.id)}">
      <span class="x-conf-body">
        <span class="x-conf-title">${esc(d.label)}</span>
        <span class="x-conf-meta"><span class="x-conf-n">
          ${st.members} objects · ${fmt(st.totalRecords)} records${st.conflicts.size ? ` · ⚠ ${st.conflicts.size}` : ""}
        </span></span>
      </span></button>`;
  }).join("");
}

el("rail").addEventListener("click", (ev) => {
  const t = ev.target as HTMLElement;
  if (t.closest("a")) return; // card chips navigate to the ledger themselves
  const row = t.closest<HTMLElement>("[data-conflict]");
  if (row) { setHash("#/conflict/" + row.dataset.conflict!); return; }
  const dom = t.closest<HTMLElement>("[data-domain]");
  if (dom) { setHash("#/domain/" + dom.dataset.domain!); return; }
  const tab = t.closest<HTMLButtonElement>("[data-tab]");
  if (tab) {
    el("rail-tabs").querySelectorAll("button").forEach((b) => b.classList.toggle("active", b === tab));
    ["rail-domains", "rail-conflicts", "rail-legend"].forEach((id) => {
      const sec = el(id);
      if (id === tab.dataset.tab) sec.removeAttribute("data-off");
      else sec.setAttribute("data-off", "");
    });
  }
});
el("rail").addEventListener("change", (ev) => {
  const t = ev.target as HTMLInputElement;
  if (t.id === "f-only") conflictsOnly = t.checked;
  else if (t.dataset.kind) {
    const k = t.dataset.kind as ConflictKind;
    if (t.checked) activeKinds.add(k); else activeKinds.delete(k);
  } else return;
  renderRail();
  applyStateClasses();
  scheduleBadges();
  if (conflictsOnly && view.kind === "domain" &&
      !expandedDomains.some((d) => activeDomainConflicts(d).length > 0)) {
    showNotice("No contested objects in this domain — the rail lists where they are.",
      { quiet: true, dismiss: true });
  } else if (noticeEl.classList.contains("quiet")) hideNotice();
});
// hover preview: rail row → member nodes (or their domains) glow on canvas
el("rail").addEventListener("mouseover", (ev) => {
  const row = (ev.target as HTMLElement).closest<HTMLElement>("[data-conflict]");
  if (!row || !mqHover.matches) return;
  const c = conflictById.get(row.dataset.conflict!)!;
  for (const id of c.entityIds) {
    const n = cy.getElementById(id);
    if (n.nonempty()) n.addClass("glow");
    else cy.getElementById("dom:" + nodeById.get(id)!.domain).addClass("glow");
  }
});
el("rail").addEventListener("mouseout", (ev) => {
  if ((ev.target as HTMLElement).closest("[data-conflict]")) cy.nodes().removeClass("glow");
});

/* ---------------------------------------------------------------- popover */

function renderPopover(c: GConflict) {
  const ents = c.entityIds.map((id, i) => {
    const n = nodeById.get(id)!;
    const legacy = c.kind === "dupe-pair" && i === 0;
    return `<div class="p-ent">${legacy ? `<span class="leg">legacy</span>` : ""}
      <b>${esc(n.label)}</b>
      <span class="cnt">${n.recordCount === null ? "no live count" : fmt(n.recordCount) + " records"}</span>
    </div>`;
  }).join("");
  popEl.innerHTML = `
    <div class="p-head">
      <span class="p-title">${esc(c.title)}</span>
      <button class="p-close" type="button" aria-label="Close">✕</button>
    </div>
    <span class="p-kind">${KIND_ICON[c.kind]} ${esc(KIND_LABEL[c.kind])}</span>
    <p class="p-sum">${esc(c.summary)}</p>
    <div class="p-ents">${ents}</div>
    ${c.cardId
      ? `<a class="x-chip-card" href="index.html#${esc(c.cardId)}">View card ${esc(c.cardId)} →</a>`
      : `<span class="x-chip-uncarded">not yet carded</span>`}`;
  popEl.hidden = false;
  popEl.querySelector(".p-close")!.addEventListener("click", () => { popEl.hidden = true; });
}

/* ------------------------------------------------------------ detail panel */

function relRow(nav: string, main: string, field: string, type: string): string {
  return `<li><button type="button" data-nav="#/entity/${esc(nav)}">
    ${main} <span class="rl-field">${esc(field)}</span>
    <span class="rl-type">(${type === "MasterDetail" ? "Master-Detail" : "Lookup"})</span>
  </button></li>`;
}

function renderPanel(id: string) {
  const n = nodeById.get(id)!;
  const d = domainById.get(n.domain)!;
  const outs = outEdges.get(id) ?? [];
  const ins = inEdges.get(id) ?? [];
  const confs = n.conflictIds.map((cid) => conflictById.get(cid)!);
  const cardIds = [...new Set(confs.map((c) => c.cardId).filter((c): c is string => !!c))];

  const outRows = (showAllOut ? outs : outs.slice(0, 15)).map((e) => {
    const t = nodeById.get(e.to)!;
    return relRow(e.to, `→ <b>${esc(t.label)}</b>`, e.field, e.type);
  }).join("");
  const inRows = (showAllIn ? ins : ins.slice(0, 15)).map((e) => {
    const s = nodeById.get(e.from)!;
    return relRow(e.from, `← <b>${esc(s.label)}</b>.`, e.field, e.type);
  }).join("");

  panelEl.innerHTML = `
    <button class="d-close" type="button" aria-label="Close">✕</button>
    ${isMobile() ? `<button class="x-btn" type="button" data-close>← Back</button>` : ""}
    <h3>${esc(n.label)}</h3>
    <div class="d-api">${esc(n.apiName)}</div>
    <span class="x-dom-chip">${esc(d.label)}</span>
    <div class="x-stats">
      <div><b>${n.recordCount === null ? "—" : fmt(n.recordCount)}</b><span>Records</span></div>
      <div><b>${fmt(n.fieldCount)}</b><span>Fields</span></div>
      <div><b>${fmt(n.inboundRefs)}</b><span>Referenced by</span></div>
    </div>
    ${n.recordCount === null ? `<p class="x-prov">No live count for this object.</p>` : ""}
    <p class="x-prov">Counts as of ${esc(provDate)}, aggregates only.</p>
    ${confs.length ? `<h4>Conflicts</h4>` + confs.map((c) => `
      <div class="x-conf-block">
        <div class="cb-title">${KIND_ICON[c.kind]} ${esc(c.title)}</div>
        <div class="cb-sum">${esc(c.summary)}</div>
        ${c.cardId
          ? `<a class="x-chip-card" href="index.html#${esc(c.cardId)}">View card ${esc(c.cardId)} →</a>`
          : `<span class="x-chip-uncarded">not yet carded</span>`}
      </div>`).join("") : ""}
    <h4>Points at (${outs.length})</h4>
    ${outs.length ? `<ul class="x-rel-list">${outRows}</ul>` : `<p class="x-none">No outbound relationships.</p>`}
    ${!showAllOut && outs.length > 15 ? `<button class="x-btn x-more" type="button" data-more="out">Show all ${outs.length}</button>` : ""}
    <h4>Referenced by (${ins.length})</h4>
    ${ins.length ? `<ul class="x-rel-list">${inRows}</ul>` : `<p class="x-none">Nothing points here.</p>`}
    ${!showAllIn && ins.length > 15 ? `<button class="x-btn x-more" type="button" data-more="in">Show all ${ins.length}</button>` : ""}
    ${cardIds.length ? `<h4>Open in ledger</h4><div class="x-cards-row">
      ${cardIds.map((cid) => `<a class="x-chip-card" href="index.html#${esc(cid)}">${esc(cid)}</a>`).join("")}
    </div>` : ""}`;
  panelEl.hidden = false;
}
panelEl.addEventListener("click", (ev) => {
  const t = ev.target as HTMLElement;
  if (t.closest(".d-close") || t.closest("[data-close]")) { deselect(); return; }
  const more = t.closest<HTMLElement>("[data-more]");
  if (more && selectedId) {
    if (more.dataset.more === "out") showAllOut = true; else showAllIn = true;
    renderPanel(selectedId);
    return;
  }
  const nav = t.closest<HTMLElement>("[data-nav]");
  if (nav) setHash(nav.dataset.nav!);
});

/* ----------------------------------------------------------------- legend */

function legendHtml(withHeader: boolean): string {
  const items = `
  <ul class="x-legend-items">
    <li><span class="k">
      <span class="k-circle" style="width:.45rem;height:.45rem"></span>
      <span class="k-circle" style="width:.9rem;height:.9rem"></span>
      <span class="k-circle" style="width:1.35rem;height:1.35rem"></span></span>
      node size → live records (1 / 10k / 500k)</li>
    <li><span class="k"><span class="k-dash"></span></span> dashed outline → no live count, or zero records</li>
    <li><span class="k"><span class="k-ring"></span></span> warn ring + ⚠ n → involved in n conflicts</li>
    <li><span class="k"><span class="k-line dashed"></span></span> dashed tether → duplicate object pair</li>
    <li><span class="k"><span class="k-line dotted"></span></span> dotted tether / ≈ n badge → near-duplicate picklists</li>
    <li><span class="k"><span class="k-ring" style="opacity:.5"></span></span> halo + term chip → contested term (when selected)</li>
    <li><span class="k"><span class="k-line"></span></span> solid edge → Master-Detail; arrow points at parent</li>
    <li><span class="k"><span class="k-line faint"></span></span> faint edge → Lookup</li>
    <li><span class="k"><span class="k-diamond"></span></span> diamond → configuration/platform object</li>
  </ul>`;
  return withHeader
    ? `<div class="x-legend-box"><header><h3>Legend</h3>
       <button class="p-close" type="button" aria-label="Collapse legend">✕</button></header>${items}</div>`
    : items;
}
let legendOpen = false;
function renderLegend() {
  el("legend").innerHTML = legendOpen
    ? legendHtml(true)
    : `<button class="x-legend-chip" type="button" aria-label="Show legend">?</button>`;
}
el("legend").addEventListener("click", (ev) => {
  const t = ev.target as HTMLElement;
  if (t.closest(".x-legend-chip")) { legendOpen = true; renderLegend(); }
  else if (t.closest(".p-close")) { legendOpen = false; renderLegend(); }
});
renderLegend();
el("legend-mobile").innerHTML = legendHtml(false);

/* ----------------------------------------------------------------- search */

interface Hit { node: GNode }
let hits: Hit[] = [];
let hitIdx = -1;

function closeResults() { resultsEl.hidden = true; hits = []; hitIdx = -1; }
function runSearch() {
  const q = searchEl.value.trim().toLowerCase();
  if (!q) { closeResults(); return; }
  hits = G.nodes
    .filter((n) => n.label.toLowerCase().includes(q) || n.apiName.toLowerCase().includes(q))
    .slice(0, 8)
    .map((node) => ({ node }));
  hitIdx = hits.length ? 0 : -1;
  resultsEl.innerHTML = hits.length
    ? hits.map((h, i) => `<li class="${i === hitIdx ? "active" : ""}"><button type="button" data-goto="${esc(h.node.id)}">
        <span class="r-label">${esc(h.node.label)}</span>
        <span class="r-api">${esc(h.node.apiName)}</span>
        <span class="r-dom">${esc(domainById.get(h.node.domain)!.label.split(",")[0].split(" &")[0])}</span>
      </button></li>`).join("")
    : `<li class="r-none">No object matches “${esc(searchEl.value.trim())}” — try part of the API name.</li>`;
  resultsEl.hidden = false;
}
searchEl.addEventListener("input", runSearch);
searchEl.addEventListener("keydown", (ev) => {
  if (ev.key === "Escape") { closeResults(); searchEl.blur(); ev.stopPropagation(); return; }
  if (!hits.length) return;
  if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
    ev.preventDefault();
    hitIdx = (hitIdx + (ev.key === "ArrowDown" ? 1 : hits.length - 1)) % hits.length;
    resultsEl.querySelectorAll("li").forEach((li, i) => li.classList.toggle("active", i === hitIdx));
  } else if (ev.key === "Enter" && hitIdx >= 0) {
    const id = hits[hitIdx].node.id;
    closeResults(); searchEl.value = ""; searchEl.blur();
    setHash("#/entity/" + id);
  }
});
resultsEl.addEventListener("click", (ev) => {
  const b = (ev.target as HTMLElement).closest<HTMLElement>("[data-goto]");
  if (!b) return;
  const id = b.dataset.goto!;
  closeResults(); searchEl.value = "";
  setHash("#/entity/" + id);
});
document.addEventListener("click", (ev) => {
  if (!(ev.target as HTMLElement).closest(".x-search")) closeResults();
});

/* --------------------------------------------------------------- keyboard */

document.addEventListener("keydown", (ev) => {
  const inField = /^(INPUT|TEXTAREA|SELECT)$/.test((ev.target as HTMLElement).tagName);
  if (ev.key === "/" && !inField) { ev.preventDefault(); searchEl.focus(); searchEl.select(); return; }
  if (ev.key === "Escape" && !inField) escapeUp();
});

/* ------------------------------------------------------------------ reset */

el("reset").addEventListener("click", () => {
  expandedDomains = [];
  posCache.clear();
  deselect();
  if (location.hash && location.hash !== "#/overview") setHash("#/overview");
  else { firstLayoutDone = false; onHashChange(); }
});

/* ------------------------------------------------------------------- boot */

onHashChange();
