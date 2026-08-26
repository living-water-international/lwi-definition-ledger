# Plan A — Evolve the node graph (fix the five root causes, keep the paradigm)

Response to `EVAL-2026-08.md` (23 defects). The eval's structural claim is accepted:
the defects are five root causes wearing different states, so this plan is organized
by root cause, not by screenshot. Every remedy below names its actual mechanism
(Cytoscape style/API, ELK option, or code strategy in `site/src/explorer.ts`), the
defects it clears, and effort (S/M/L).

**A runnable spike accompanies this plan** — `spikes/spike-a.html` demonstrates the
three highest-impact remedies on the real `explorer-graph.json` at the worst measured
state (giving + trips both expanded, measured fit 0.313 on the live build) plus the
overview braid fix. Viewing instructions and what it proves are at the end (§9).

Spike-measured facts used below (from the shipped graph JSON, verified in-browser):

- 376 edges: 358 non-loop in **315 ordered pairs** (43 pairs carry 2–7 parallel
  edges) + **18 self-loops** on 10 nodes. Opportunity→Campaign is **7** lookups.
- giving+trips expanded: 72 member↔member strands + 18 loops + per-member external
  ribbons today; after merging: **47 intra ribbons + 25 container-level ribbons, 0 loops**.
- The duo state fits at **0.37–0.39** with the spike's tighter spacing and parking
  lane (live build: 0.313) — and labels are on at fit *by construction* because the
  cutoff is derived from the fit zoom, not hard-coded at 0.5.
- elkjs 0.12 `layered` + `INCLUDE_CHILDREN` **accepts edges incident to compound
  containers** (no error, layout honors them) — the container-level aggregation in
  RC4 needs no workaround. Caveat learned the hard way: with `INCLUDE_CHILDREN`,
  per-child `layoutOptions` like `elk.aspectRatio` are **ignored** — hence the
  parking-lane post-pass is done in JS, not in ELK options.

---

## RC1 — The label/zoom policy is tuned for fit zooms the layouts never achieve

Labels hide below zoom 0.5 (edges 1.2) while real fit zooms for most states land at
0.2–0.5, so the majority of shareable URLs open on anonymous shapes.

**Remedy: derive the cutoffs from the *actual* fit zoom, floor the rendered font in
screen pixels, and tier the labels.**

Mechanisms (all in `explorer.ts`):

1. **Fit-derived cutoff.** After the preset layout's `fit` completes, capture
   `fitZoom = cy.zoom()` per view. Replace the constants in `applyZoomClasses()`:
   node-label cutoff = `Math.min(0.5, fitZoom * 0.85)`, edge-label cutoff =
   `Math.min(1.2, fitZoom * 0.8)`. Labels are then on at fit in **every** state, and
   the old behavior is preserved in states that fit above 0.5. (Spike-proven.)
2. **Screen-space font floor.** On `cy.on("zoom", …)`, restyle once per frame:
   `cy.style().selector("node").style({ "font-size": clamp(12, 7.5/z, 18) }).update()`
   — the rendered glyph never drops below ~7.5 px. One style-update per zoom event,
   not per node; measured cheap at 52 nodes in the spike.
3. **Importance tiers.** Precompute tier-1 = conflicted ∪ recordCount ≥ 10k ∪
   merged-degree top-quartile. Tier-1 labels never hide; tier-2 obey the cutoff.
   Conflict members additionally never hide in a conflict overlay (kills the
   anonymous-dupe-pair state outright).
4. **Break the unbreakable labels.** `text-wrap: wrap` cannot split single words, so
   `OpportunityContactRole` never wraps. Insert zero-width break opportunities at
   camelCase/underscore boundaries when building `data(label)` (e.g.
   `Opportunity\u200bContact\u200bRole`), and keep `text-max-width: 110`.
5. **Mobile fit clamp.** Drop `minZoom` to 0.1 (or compute it from the layout bbox)
   so `fit` is never clamped mid-flight and the graph is never cropped (D3's crop).

Clears: **D1** (blackout), **D10** (anonymous dupe pair), **D14** (partial — see §7),
**D12** (visibility half), **D3** (with RC5), **D17** (blank-circle half).
Effort: **M** (the policy is S; label-breaking and tiering touch several call sites).

## RC2 — The overview layout never sees the edges (elk `box` packs by size)

`box` packing yields a vertical column; all 27 aggregated ribbons share one corridor;
40 measured edge-under-node passes teach false domain relationships on the front door.

**Remedy: an edge-aware ring.** Eight nodes on a convex ring cannot have a chord pass
under a node — the braid becomes *structurally impossible*, not merely unlikely.

Mechanisms:

1. Merge the directed aggregate pairs into **21 undirected ribbons** (aggregate
   counts summed; direction is meaningless at domain altitude anyway).
2. **Brute-force the circular order** that minimizes Σ(weight × circular distance) —
   fix one node, permute the other 7 (5,040 permutations × 21 pairs, sub-millisecond).
   Heavily linked domains (giving↔people 44, trips↔people 34…) become neighbors, so
   the heaviest ribbons are the shortest. Code exists in the spike (`renderRing`).
3. Preset positions on an ellipse (`R×1.35, R` to suit 16:10 canvases); **no ELK at
   overview altitude at all** (also removes the only pre-interaction elk run — first
   paint gets faster).
4. Ribbons: `curve-style: straight`, `width: data(w)` (log of count), no arrowhead,
   `opacity 0.45`; hover → `.show` class raises opacity and reveals the `n links`
   label; click → popover listing the heaviest object-pairs inside the ribbon (data
   already available from RC3's merged groups). This replaces the unattributable
   rotated label stack.
5. Domain conflict counts move **into the node label** (`label + "\n⚠ n"`,
   `text-wrap: wrap`) so the layout reserves room for them — see RC5.

Clears: **D2**; fix **D21** while in this function (the notice's count is
`G.nodes.length` — report `built.eles` node count instead, one line).
Effort: **S** (spike-proven, ~120 lines).

## RC3 — 47 parallel-edge groups render as fans; 18 self-loops impersonate them

**Remedy: merge every same-(from,to) group into ONE weighted ribbon with a count
badge, expandable on click to enumerate the fields; self-loops become a node mark.**

Mechanisms:

1. **Merge at build time.** In `buildElements()`, group `G.edges` by `from + ">" + to`
   (self-loops excluded). One Cytoscape edge per group:
   `data: { w: 1.2 + 1.7·log2(count+1), elabel: count>1 ? "×"+count : "",
   fields: [...], anyMD }`; style `edge.merged { width: data(w), label: data(elabel) }`,
   MD-dominant groups get the solid/full-opacity treatment (`edge.md`). ELK sees one
   edge per pair — layouts get simpler and tighter too.
2. **Expand on click.** `cy.on("tap", "edge.merged", …)` opens the existing popover
   (or the detail panel) enumerating all fields:
   `Opportunity.Appeal_Campaign__c (Lookup)` … — spike-proven, including the ×7
   Opportunity→Campaign case. Hover tooltip shows the first 3 fields + "… n more,
   click to list". Optionally a true in-canvas expansion (swap the merged edge for
   its constituent strands, `curve-style: bezier` auto-separates them) — the popover
   is the required part; in-canvas splitting is a nice-to-have.
3. **Self-loops off the canvas.** Never render loop edges. A node with self-referencing
   fields gets `"⟳n"` appended to its label line (see RC5) and the fields enumerated
   in tooltip/detail panel. Geographic_Area's 5 nested loops, Opportunity's 3,
   Campaign's 2 — all become countable, hoverable text.
4. The 24-neighbor cap in entity view re-counts against **merged** neighbors, and the
   panel's "Points at / Referenced by" lists group rows (`→ Campaign ×7`) with the
   fields nested, matching the canvas story.

Clears: **D5**; **D16** (partial — one fat tap target per pair, tap-enumeration works
on touch); **D22** (the ×7 count becomes visible truth); reduces ink for D14.
Effort: **M** (touches buildElements, tooltips, popover, panel).

## RC4 — Tethers and aggregation ribbons are invisible to the layout

Tethers are appended after layout (so they cross mid-container — the false-duplicate
X); external edges aggregate **per member**, spraying dozens of ribbons under sibling
nodes (38 edge-under-node passes in trips+places).

**Remedy: everything drawn must be something the layout saw.**

Mechanisms:

1. **Tethers into ELK.** Push each dupe/picklist tether into `elkEdges` alongside real
   edges (verified: elkjs accepts them; the layered crossing-minimization then places
   the pair adjacent). Result in the spike: Trip Fundings / Trip Funding-OLD sit side
   by side joined by a short dashed tether — no X is possible between short adjacent
   tethers. Also add DESIGN §5.1's missing midpoint chip: the tether edge gets
   `label: "⚠ duplicate pair"` in warn color, exempted from the edge-label cutoff
   (its own selector) so it is readable at every fit (D12).
2. **Aggregate externals at the container boundary.** When a domain is expanded, an
   edge with exactly one endpoint inside aggregates as `dom:<domain> ↔ dom:<other>`
   (Cytoscape draws compound-incident edges from the container's boundary; ELK
   accepts container-incident edges at root under `INCLUDE_CHILDREN` — both verified
   in the spike). Member↔member edges between *two expanded* domains stay individual
   (that is the designed two-domain tracing use). Per-member external detail returns
   **on selection**: selecting a member adds that member's own external ribbons
   (progressive disclosure), so "which member talks to People & Orgs" is one click,
   not permanent ink.
3. **Parking lane.** Members whose every relationship was aggregated away (no
   on-canvas edge) are grid-packed in a quiet strip under the connected block
   (post-pass over ELK positions; per-child ELK options are ignored under
   `INCLUDE_CHILDREN`, so this must be JS). Kills the tall singleton column, shrinks
   the container, raises fit zoom — which feeds RC1.
4. **Term-cluster constellation (D4).** Stop expanding every containing domain and
   dimming 75% of the canvas. A term overlay lays out **only the members**, grouped
   in small labeled domain capsules (compound parents + the same layered layout —
   term:donor becomes ~8–16 visible nodes instead of 74). Everything else is absent,
   not dimmed. This abandons "dims instead of lays out" — flagged as a deliberate
   design change (§7).

Clears: **D6**, **D7**, **D12** (chip half), **D4**.
Effort: **M** (1–3 are spike-proven mechanics; 4 is a new buildElements branch).

## RC5 — Badges are fixed-size, collision-blind DOM chips

44 DOM badges in entity view, 7 badge-on-badge overlaps, badges larger than their
nodes at low zoom, `0` ghosts shouting from dimmed nodes, two red numbers with
different meanings on the same node.

**Remedy: put the primary marks *inside* the canvas label (so layout reserves room
and they scale with zoom); give the small DOM remainder scaling + a collision pass.**

Mechanisms:

1. **Marks into the label.** Cytoscape allows `\n` in labels with `text-wrap: wrap`;
   node label becomes `Label\n⚠2 ⟳3` and supers `Domain\n⚠ 9` — ELK's node size
   already includes the label box, so nothing can overlap them, and they scale with
   zoom for free (spike-proven). The `legacy` tag and term chips ride the same second
   line. Trade-off: one label = one color, so the warn *ring* (already present)
   carries the red; the count itself is ink-colored. Acceptable — the eval's D15
   complaint was precisely that two same-red numbers read as one.
2. **De-twin the two red numbers (D15).** `≈ n` (picklist pairs) leaves the warn
   family entirely: soft-colored `≈n` in the label line; `⚠ n` remains the only red
   number anywhere.
3. **The DOM remainder** (ghost `0`, anything that must stay HTML): in
   `updateBadges()` — scale chips with `transform: scale(clamp(z, .55, 1))`; skip any
   badge whose node's rendered diameter < 14 px; maintain a placed-rect list and run
   greedy AABB collision (priority ⚠ > ≈ > ghost > tag; a losing chip nudges 12 px
   outward once, then drops). Dozens of rects per frame — trivial cost.
4. **One-liners while in the file:** skip badges on `dim35` nodes too (D17:
   `hasClass("dimmed") || hasClass("dim35")`); tooltip flips *below* the cursor when
   `ry - tipEl.offsetHeight < 8` (D19); entity-view domain tags render at reduced
   size, clamped to the canvas box (the clipped "GEOGRAPHY, COMMUNITIES &…" tag).

Clears: **D9**, **D15**, **D17**, **D19**, **D3** (badge-bigger-than-node half).
Effort: **M**.

---

## 6. State & chrome fixes outside the five causes

These are real defects the eval found that no canvas remedy touches:

| Fix | Mechanism | Clears | Effort |
|---|---|---|---|
| **Expanded domains into the hash** | Route becomes `#/domain/giving+places` (LRU order, `+`-joined). `parseHash` splits/validates; `onHashChange` derives `expandedDomains` *entirely* from the hash (delete the module-state source of truth); breadcrumb renders both domains. Shared links reproduce the view; the breadcrumb stops lying. | **D8** | **S** |
| **Collapse off the container body** | `tap` on `type='container'` no longer collapses — it deselects. Collapse binds to a dedicated DOM chip (`⊖` in the badge layer, positioned at the container's rendered top-right, pointer-events on, hidden in conflict views). | **D13**, **D23** | **S** |
| **Visible neighbor cut** | Keep a cap (raise to 32 *merged* neighbors post-RC3) but make the cut canvas-visible: a soft round-rect placeholder node "… 14 more neighbors" laid out by ELK like any node; tap → detail panel's full relationship list. The notice stops being the only witness, and it never renders under the graph because it *is* graph. | **D11** | **M** |
| **Mobile edge info** | `tap` on any edge shows the tooltip content in a fixed chip above the bottom sheet (there is no hover on touch; today the info is unreachable, not hidden). | **D16** | **S** |
| **Real bottom sheet** | Half-height sheet with drag handle + swipe-down (CSS `transform` + pointer events on the existing rail element). | **D18** | **M** |
| **Loading notice count** | Report the view's element count, not `G.nodes.length`. | **D21** | **S** |
| **Doc rot** | Update DESIGN §12's card map to the shipped four carded ids; correct the Opportunity→Campaign count to 7 wherever stated. | **D22** | **S** |
| **Bundle split** | Dynamic-import elk (`const ELK = (await import("elkjs/lib/elk.bundled.js")).default`) inside the first layout call so the entry chunk is small and elk streams in parallel; optionally `elk-api` + `elk-worker.min.js` in a Worker for main-thread relief. See §7 — the *transfer* budget stays broken. | **D20** (partial) | **M** |

## 7. Cannot fix within the paradigm (honest list)

1. **D14 in full.** "See the whole giving domain AND read every label comfortably" is
   physically bounded: 25 nodes with unbreakable ~30-char API-ish names in a
   ~1160×830 canvas puts the fit-zoom font ceiling near 7–8 rendered px. RC1's floor,
   tiering, soft-breaking, and RC4's tighter containers raise the floor from 5.6 px
   to ~7.5 px and make every label *legible on demand* — but "comfortable at a
   glance" needs fewer things on screen, which is an information-architecture change,
   not a rendering one.
2. **D20's 109 KB budget with elkjs on board.** `elk.bundled.js` is ~1.6 MB minified
   (605 KB gz measured by the eval); splitting or working it moves the cost off the
   critical path but does not shrink it. Either DESIGN §1's budget is amended, or the
   engine is swapped (cytoscape-fcose is compound-aware at ~13 KB, with different —
   organic, non-layered — aesthetics). Swapping is a separate experiment, not in this
   plan.
3. **Mobile (390 px) as a full graph-reading surface.** With 30+ nodes there is no
   zoom at which the graph is simultaneously whole, labeled, and touchable. RC1/RC5
   make mobile *non-broken* (labels at fit, badges scaled, tap-reachable edge info),
   and the one-domain cap stands — but the mobile answer remains rail/search/panel
   first, canvas as an orientation map. Parity with desktop is not achievable and is
   not claimed.
4. **Term overlays that preserve layout positions (D4).** "Dim everything, keep
   positions" is inherently unreadable once 3+ domains expand. The constellation
   subview (RC4.4) fixes it by *abandoning position preservation* — a deliberate
   design change to DESIGN §5.2 that must be written back into the doc, not a bug fix.

## 8. Implementation order

1. **RC3 — merged edges + self-loop marks.** Foundation: everything downstream lays
   out and draws fewer elements. (Also update panel/tooltip enumeration.)
2. **RC4.1–.3 — tethers into ELK, container-level aggregation, parking lane.** The
   layout now sees every mark it draws; fit zooms rise.
3. **RC1 — fit-derived label policy, font floor, tiers, label soft-breaks.** Depends
   on the improved fit zooms from 1–2 to land well.
4. **RC2 — overview ring** (independent; can be done in parallel with 1–3). Include
   the D21 one-liner.
5. **RC5 — marks into labels, DOM-badge scaling + collision pass, D15/D17/D19
   one-liners.** After RC1, since tags/term chips move onto label lines.
6. **State & chrome batch:** D8 hash schema, D13/D23 collapse chip, D11 placeholder
   node, D16 mobile edge tap.
7. **RC4.4 — term constellation view** (needs the DESIGN §5.2 amendment).
8. **D18 bottom sheet, D20 bundle split, D22 doc updates.**

Steps 1–5 clear all four blocks-comprehension defects and six of the seven misleads;
D8 (the seventh mislead) is step 6 and independent of the canvas work.

## 9. The spike

`docs/explorer/spikes/spike-a.html` — self-contained (inline JS; loads cytoscape and
elk from `site/node_modules` via relative script tags; fetches the real
`../../../site/src/explorer-graph.json`). The vite dev/preview servers root at
`site/` and will not serve `docs/`, so a 40-line static server is included:

```bash
cd "C:/Users/Daniel Ducharme/Code/lwi-definition-ledger"
node docs/explorer/spikes/serve.js
# → open http://localhost:8123/docs/explorer/spikes/spike-a.html
```

Three buttons:

- **Giving + Trips — merged edges (proposed):** the eval's worst measured state
  (live fit 0.313, zero labels). Demonstrates RC3 (all parallel groups on screen are
  single ×n ribbons — click Opportunity→Campaign's ribbon and the side panel
  enumerates its 7 fields; 0 self-loop edges, ⟳n marks instead), RC4 (external edges
  aggregate at container boundaries; the Trip Fundings dupe pair lands *adjacent*
  with a short labeled tether because the tether went to ELK; parking lane for
  external-only members), RC1 (label cutoff derived from the actual fit zoom — HUD
  bottom-left shows both; every node is named at fit), and RC5 (⚠/⟳ counts live in
  the canvas label, not DOM chips).
- **Giving + Trips — raw fans (current behavior):** the live build's element
  strategy reproduced for a like-for-like geometry comparison.
- **Overview — edge-aware ring (proposed):** RC2. 21 undirected ribbons between 8
  ring-ordered domains (order brute-force-minimizes weighted arc distance); zero
  edge-under-node passes by construction; hover a ribbon for its count, click it to
  list the heaviest object pairs inside.

`window.cy` is exposed so results can be measured the same way the eval measured the
live build.
