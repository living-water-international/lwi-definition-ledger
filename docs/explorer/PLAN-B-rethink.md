# Plan B — Replace the canvas, keep the chrome

**Thesis:** the eval's verdict already contains the design. The plain-DOM chrome
"survived the attack" and "already carries every fact the canvas fails to show";
all 23 defects live on the canvas. So Plan B does not evolve the canvas — it
removes it from every altitude where the data shape makes an auto-laid-out
node-graph the wrong representation, which the numbers below show is **every
altitude except the 8-node overview**.

Verified against `site/src/explorer-graph.json` (119 nodes / 376 edges / 8
domains / 30 conflicts), the same snapshot the eval measured.

---

## 1. What the data actually shapes like (measured)

These numbers were computed from the live graph JSON while writing this plan;
they decide between the candidate representations.

| Fact | Measurement | Consequence |
|---|---|---|
| Hub domination | Account touches 46 of 118 other objects (73 edge-endpoints); Contact 48, Opportunity 47, Campaign 43 | any whole-domain or whole-model layout is dominated by 4 nodes |
| Ego asymmetry | Account: **41 inbound** sources, **8 outbound** targets, 1 self-loop | an ego view is naturally two *very* unequal columns, not a radial star |
| Parallel edges | 47 groups; worst: Opportunity→Campaign ×7, Project→Form_Response ×7, Opportunity→Contact ×6, Unprocessed_Survey_Data→Geographic_Area ×6 | a line-per-relationship rendering *cannot* show these; a count-with-expansion can |
| Self-loops | 18 across 10 objects; Geographic_Area ×5, Opportunity ×3 | loops need a textual "references itself ×n" slot, not concentric arcs |
| Intra vs cross-domain | **every domain's cross-domain edges outnumber its intra edges**: giving 23 intra / 79 cross; people 26/113; places 17/43; trips 26/66; programs 21/53; digital 16/45; pipeline 21/43; internal 3/4 | the "expanded domain" canvas draws a subgraph whose story is mostly off-canvas — this is why ribbons drown every domain view (D7) |
| Master-Detail share | 63 of 376 edges (17%); **15 junction objects have two MD parents** (Salesforce allows 2) | containment-as-nesting fails outright for 15 objects and removes only 17% of lines — rejected as primary representation |
| Domain-level density | 27 directed inter-domain pairs = **21 undirected pairs of 28 possible (75% dense)** | even the 8-node overview is near-complete; drawing *all* ribbons is inherently a braid — the overview needs curation (threshold + authored routing), not a better algorithm |
| Zero-degree objects | AccountPlan, AccountPlanObjective, RevGoals__e, ActionPlanItemDependency etc. have **0 edges** in the captured set | a table/matrix shows this honestly as an empty row; a graph layout shows a floating dot that reads as a bug |

## 2. The proposal — an explicit hybrid

**"Graph as overview only; ego navigation and matrices below."** Four routes,
same hash grammar as today:

### `#/overview` — the only surviving graph, hand-authored
8 domain cards at **authored positions** (a small data blob checked in with the
UI, edited by a human once — one design task, not a layout algorithm). Ribbons
drawn only for the ~10 heaviest undirected pairs (≥6 links: people↔giving 27,
people↔trips 30, programs↔places 23, people↔digital 19, giving↔digital 19,
people↔pipeline 16, giving↔trips 23, people↔programs 12, pipeline↔programs 12,
pipeline↔places 6…), routed by hand around the cards. The full 21-pair truth
lives in an **8×8 domain matrix toggle** on the same page — at 75% density the
matrix is the honest exhaustive view and the diagram is the curated glance.
Domain cards carry member count, total records, and a worded conflict chip
("⚠ 9 conflicts").

### `#/domain/<id>` — no canvas: roster + relationship matrix
A structured page (plain DOM):
- **Matrix**: rows = members (child side, sorted by record count), columns =
  members (parent side) **plus one aggregated column per other domain** (both
  directions). Cell = relationship count; Master-Detail cells double-ringed;
  the **diagonal carries self-loops**; conflicted rows carry a warn edge and
  worded chips. Clicking any cell lists the exact fields
  (`Opportunity.Appeal_Campaign__c → Campaign (Lookup)` ×7). The cross-domain
  columns are the honest replacement for the ribbon spray: giving's 79
  cross-domain edges become 7 readable columns instead of 79 lines under nodes.
- **Roster strip** above it: member cards with size-encoded record counts,
  zero/no-count dash treatment, legacy tags — the current node-encoding
  vocabulary transposed into flow layout.
- "Conflicts only" filters rows; per-kind checkboxes filter chips. Same rail.

### `#/entity/<apiName>` — ego view, the workhorse (Azimutt/Obsidian model)
Never render a domain; render **one entity + all its 1-hop neighbors** as a
three-column DOM layout: *Referenced by* (grouped by domain) | *focus card* |
*Points at* (grouped by domain). Parallel edges collapse to **one pill with
×n**, expandable to the field list with types; self-loops are a "references
itself ×n" block on the focus card; conflicts are worded chips with card
deep-links. Clicking any pill re-centers — hub domination stops mattering
because **the hub IS the view**, and Account's 46 neighbors fit comfortably as
two scrollable grouped columns with zero truncation (the current canvas hides
22 of them). The detail panel's content merges into the focus card; the panel
itself becomes redundant at this altitude.

### `#/conflict/<id>` — comparison panels, not overlays
- **dupe-pair**: two named cards side by side (legacy tag, record counts —
  13,959 vs 48,859 finally attached to names), plus a shared-vs-distinct
  neighbor table built from `edges[]` ("both are pointed at by X; only legacy
  is pointed at by Y" — an argument the canvas never made).
- **term-cluster**: members grouped by domain with per-member field-match
  counts; no 74-node layout ever happens.
- **picklist-neardup**: host object card(s) + pair count + card link.
All link into ego views and to `index.html#<cardId>`.

**Two-domain tracing** (the reason the expanded-domain pair state existed)
becomes an addressable route: `#/matrix/<a>+<b>` — rows = domain *a* members,
columns = domain *b* members. Fully URL-addressable, killing D8's hidden state.

### Candidates evaluated and rejected
- **Hierarchical containment**: 15 objects have two MD masters (nesting is
  ill-defined for them) and MD is only 17% of edges — structural clutter win is
  small, correctness cost is real. MD survives as a cell/pill *treatment*.
- **Relationship-type layers**: leaves the auto-layout, the label-zoom cliff,
  the tether routing, and the braid all standing — it addresses edge *count*,
  which is not what the top-3 defects are made of.
- **Hand-designed per-domain layouts**: authoring fixes intra-domain geometry,
  but every domain's story is 2–4× cross-domain, so the authored diagrams still
  drown in ribbons or lie by omission. Authoring is kept only at the overview,
  where it is one 8-node task and the cross-domain links *are* the subject.
- **Pure ego-only** (no overview): gives up the front door for nothing; the
  8-node altitude is the one place the eval says the graph shape is right.

## 3. Defect disposition — all 23

*fixed* = the new representation actively solves it; *sidestepped* = the
defect's mechanism (canvas zoom, auto-layout, DOM-badge overlay, tether
geometry) no longer exists; *still present* = carried over, with cost noted.

| # | Defect (short) | Disposition | How |
|---|---|---|---|
| D1 | Label blackout at default fit | **sidestepped** | text is document-flow HTML at browser zoom; there is no canvas fit zoom and no label cutoff anywhere |
| D2 | Overview braid | **fixed** | authored 8-card layout with hand-routed, thresholded ribbons + exhaustive 8×8 matrix toggle; ELK box-packing deleted |
| D3 | Mobile domain dust | **sidestepped** | domain page is a scrollable table/roster; matrix scrolls in its own container; nothing is scaled to 2-px dots |
| D4 | Term-cluster overlay explosion | **sidestepped** | term conflicts render as grouped member lists; no state ever lays out 74 nodes |
| D5 | Parallel edges collapse / self-loop stacks | **fixed** | the ×n pill and the matrix cell are *count-first* representations; expansion names all 7 fields; self-loops get the diagonal / "references itself ×n" |
| D6 | Crossing tethers form false pairs | **sidestepped** | tethers no longer exist; a dupe pair is two adjacent named cards — geometry can no longer assert a false conflict |
| D7 | Ribbons under member nodes | **sidestepped** | no expanded-domain canvas; per-member cross-domain volume becomes per-row aggregate columns, attributable by construction |
| D8 | URL renders different graphs; breadcrumb lies | **fixed** | no module state outside the hash; two-domain comparison is an explicit `#/matrix/a+b` route; every view is exactly its URL |
| D9 | Badges occlude labels/badges | **sidestepped** | badges become inline chips in flow layout; collision is impossible by construction |
| D10 | Dupe overlay's contested objects anonymous | **fixed** | comparison cards lead with the names and record counts; the legacy tag sits inside a labeled card |
| D11 | Entity focus silently hides 22 neighbors | **fixed** | ego columns list all neighbors, grouped and scrollable; no cap, no "busiest" heuristic |
| D12 | Tether labels hidden; ⚠ midpoint chip missing | **sidestepped** | conflict semantics are carried by words on cards/chips, never by line styling that a zoom threshold can turn off |
| D13 | Click-inside-container collapses domain | **sidestepped** | no containers; navigation is links/breadcrumb; no destructive misclick target exists |
| D14 | "Visible" labels illegible at fit | **sidestepped** | same mechanism as D1 — no zoom-scaled text |
| D15 | ⚠ 7 vs ≈ 7 adjacent red numbers | **fixed** | chips have room for words: "⚠ 7 conflicts", "≈ 7 picklist pairs"; the grammar collision disappears |
| D16 | Mobile: relationship info unreachable | **fixed** | every relationship is a tappable DOM row/cell that opens a field list; no hover dependency anywhere |
| D17 | Ghost badges shout from dimmed nodes | **sidestepped** | filtering dims/hides whole DOM rows — there is no separate badge pass to fall out of sync |
| D18 | Mobile "bottom sheet" is a fixed block | **still present** | the rail chrome carries over as-is; mitigation is cheaper now (no canvas competing for viewport — plain stacked flow may suffice), but the sheet work is still owed |
| D19 | Tooltip covers hovered node | **still present** (overview only) | hover tooltips survive only on the 8 overview cards; needs the trivial flip-below placement rule; all other tooltips are replaced by inline expansion |
| D20 | 605 KB gzip vs ~109 KB budget | **fixed** | cytoscape + elkjs deleted; the authored overview is a small inline SVG; the bundle becomes the chrome plus renderers (~10–20 KB gzip) |
| D21 | "Laying out 119 objects…" lie | **sidestepped** | no async layout exists; there is no loading notice to be wrong |
| D22 | DESIGN §12 card map rot | **fixed** | this plan demotes DESIGN §12 to commentary: `explorer-graph.json` (contract I7-validated) is the sole card-map authority; the Opportunity→Campaign count is 7, per data |
| D23 | Dead ⊖ affordance in conflict views | **sidestepped** | no containers, no ⊖ |

**Tally: 9 fixed · 12 sidestepped structurally · 2 still present** (D18, D19 —
both cosmetic/fidelity tier, both cheap in the new architecture).

## 4. Migration cost

### Survives unchanged
- **`CONTRACT.md` and `site/src/explorer-graph.json`** — zero producer change;
  every new view is computable from the existing shape (the spike proves this
  by consuming the real file untouched).
- **Hash route grammar** — `#/overview`, `#/domain/<id>`, `#/entity/<api>`,
  `#/conflict/<id>` all keep their meanings, so shared links keep working; one
  additive route (`#/matrix/a+b`) replaces the un-addressable two-domain state.
- **The chrome** (~450 of explorer.ts's 1,142 lines, near-verbatim): conflict
  rail with kind filters and card chips, search + keyboard handling, breadcrumb
  + Esc laddering, unknown-hash fallback, popover/panel markup patterns,
  `explorer.css` chrome styles, token-driven theming (which *simplifies*: with
  no canvas, plain CSS handles dark mode — the `getComputedStyle` re-read
  machinery goes away).

### Thrown away
- Dependencies: `cytoscape` + `elkjs` (the entire 605 KB gzip problem).
- `buildElements` / `rootFor` / ELK walk / `posCache` / animated preset layout.
- The DOM badge overlay system (`updateBadges`, `scheduleBadges`, render-loop
  repositioning) — the whole collision-blind subsystem.
- Tether synthesis, zoom-class label policy, `expandedDomains` LRU, canvas
  tap/hover/double-tap handlers, `autoungrabify`, tooltip system (except the
  overview's).
- Net: roughly the middle ~550 lines of explorer.ts plus both heavy deps.

### Built new
- Ego renderer (~150 lines — the spike's is 120 and feature-complete for
  demonstration), matrix renderer (~150), conflict comparison panels (~100),
  authored overview SVG + positions blob (~150 + a one-time human layout pass),
  mobile restyle of the above (mostly free: it is flow layout).
- Estimated total code stays around the current size while dropping two
  dependencies; no new build steps, no producer work, no schema bump.

## 5. What is LOST vs the current graph (honest)

1. **Whole-domain-at-a-glance is gone below the overview.** When the current
   canvas *is* readable (zoomed into part of a domain), converging arrows show
   "everything funnels into Geographic Area" pre-attentively. In a matrix that
   fact is a dense column you must *read*. This is the real price; the matrix
   is exhaustive and honest but never visceral.
2. **Multi-hop tracing on one screen.** Ego is strictly 1-hop. Following
   Commitment → Catalog → Project today can be one eyeful; under Plan B it is
   two clicks and working memory. (Breadcrumb history mitigates; it does not
   restore.)
3. **The places flagship image.** Three dashed tethers inside one small domain
   was designed as the "oh, I see the problem" moment. Comparison cards make
   each dupe pair *clearer* but no single screen shows all three at once with
   the same punch. (A curated one-off illustration of the 6-node places domain
   could be re-added — places is small enough to hand-draw — but it is not in
   the base proposal.)
4. **Spatial continuity and memory.** Overview → domain → entity currently
   feels like zooming one space; Plan B makes them page transitions. Users who
   built spatial memory of "giving is upper right" lose it.
5. **Pan/zoom/drag play — and the hairball as rhetoric.** A stakeholder demo
   of the current canvas *performs* the model's debt ("look at this"); a tidy
   matrix quietly states it. Persuasion value is genuinely lost.
6. **Cross-domain shape between two clusters.** The CON-008 payoff ("the rival
   transaction models read as visibly separate clusters") becomes a rectangular
   matrix — more precise, less pictorial.

## 6. The spike

**File:** `docs/explorer/spikes/spike-b.html` — one self-contained page (no
dependencies, no build) that fetches the **real**
`../../../site/src/explorer-graph.json` and renders the two worst states the
eval measured. Light/dark via `prefers-color-scheme`.

**Run** (the `preview` script serves only `site/dist`, which cannot see
`docs/`, so the repo root must be served; the shared spike server in this
directory does exactly that):

```bash
node docs/explorer/spikes/serve.js
# then open:
#   http://localhost:8123/docs/explorer/spikes/spike-b.html
```

(Equivalent alternative, using the site's own vite to serve the repo root:
`cd site && npx vite serve .. --port 5199 --strictPort`, then open
`http://localhost:5199/docs/explorer/spikes/spike-b.html`. Verified working
both ways.)

Views (hash-routed inside the spike):

- **`#/ego/Account`** (default) — the Account hub, all 46 neighbors, zero
  truncation: 41 "referenced by" pills grouped by domain, 8 "points at", the
  self-loop named, all 7 conflicts as worded chips with card ids. Click any
  pill to re-center (click Opportunity, then its `Campaign ×7` pill expands to
  the seven named lookup fields — the exact fan D5 measured at 6–11 px apart).
- **`#/matrix/giving`** — the giving domain (25 entities), rows=children ×
  cols=parents plus 7 aggregated cross-domain columns: Opportunity→Campaign is
  a **7** cell that clicks open to the seven fields; Opportunity's 3 self-loops
  sit on the diagonal in warn red; conflicted rows carry worded chips; the
  AccountPlan family's zero captured edges reads as honest empty rows; and the
  cross-domain columns (79 edges) outweigh the intra cells (23) — the fact that
  sinks the expanded-domain canvas, visible in one table.

Verified headless (Chrome, 1440×900): ego renders 41/8/1-self with 49 pills and
10 domain groups; matrix renders 25×(25+7) with 3 diagonal hits; the
Opportunity→Campaign cell click lists all 7 fields; no page errors.

---

*Plan authored 2026-08-26 against the same graph snapshot the eval measured.
Constraint honored: no file under `site/` was modified.*
