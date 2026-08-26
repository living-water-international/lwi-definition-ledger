# Model Explorer — Design

A second view of the Definition Ledger site: a node-based explorer of the
Salesforce data model that lets a non-technical staff member (a Grants
officer, a Finance analyst) see the shape of the model **and where it
conflicts with itself** — then jump from any conflict to its ratification
card on the main page.

Everything the explorer renders comes from one generated file,
`site/src/explorer-graph.json`, whose exact schema is specified in
[`CONTRACT.md`](./CONTRACT.md). This document is the UI design; the
contract is the integration boundary between the data-pipeline agent and
the UI agent.

Guardrails inherited from the repo (restated because this view is public):
metadata and aggregate counts only — object names, labels, field counts,
relationship fields, live record *counts*. Never record-level data, never
donor information, never dollar amounts.

---

## 1. Rendering library

**Cytoscape.js + elkjs stands.** The two capabilities this design leans on
hardest — compound (parent/child) nodes for domain grouping, and a layout
engine that understands hierarchical containers — are exactly Cytoscape's
compound-node model and ELK's `layered`/`box` algorithms. Both are plain
ES modules with no DOM framework assumptions, fit the vanilla-TS site, and
at ~109 KB gzipped combined are acceptable for a static Pages deploy. The
plausible challengers lose on these constraints: D3-force gives no
compound/collapse story and invites hairball physics; Sigma.js is faster
per-node but weak on compound nodes and would need WebGL styling work to
match the token-driven theming; G6/AntV is heavier and framework-flavored.
No plugin dependencies: expand/collapse is implemented by *swapping
aggregated super-nodes for member nodes* in the element set (not the
`expand-collapse` plugin), which keeps behavior deterministic and testable.

Implementation note for theming: Cytoscape styles cannot reference CSS
custom properties directly. Read the tokens once with
`getComputedStyle(document.documentElement)` at init, build the stylesheet
from those values, and re-read + restyle on the
`matchMedia('(prefers-color-scheme: dark)')` change event.

## 2. View hierarchy

Three altitudes. Every state is URL-addressable (hash routing) so views
are shareable and the browser Back button works.

```
Overview  (#/ or #/overview)
  8 domain super-nodes, aggregated inter-domain edges.
  Never more than 8 nodes on screen.
      |  click a domain
      v
Domain    (#/domain/<domainId>, e.g. #/domain/places)
  One domain expanded into its member entities; the other 7 remain
  collapsed super-nodes arranged around it. Intra-domain edges drawn
  individually; edges to collapsed domains stay aggregated.
  Worst case: giving (25 members) + 7 super-nodes = 32 visible nodes,
  right at the ~30-node readability ceiling; every other domain sits
  well under it.
      |  double-click an entity (or pick one in search)
      v
Entity    (#/entity/<apiName>, e.g. #/entity/Community__c)
  Focus mode: the entity plus its 1-hop neighbors from ANY domain,
  each neighbor tagged with its domain name. Detail panel open.
```

Plus one overlay state reachable from any altitude:

```
Conflict  (#/conflict/<conflictId>, e.g. #/conflict/dupe:community)
  Expands exactly the domains containing the conflict's entities,
  highlights members, dims everything else, opens the conflict
  popover with its ratification-card link.
```

A breadcrumb (`Model › Places › Community`) sits above the canvas;
`Esc` and the breadcrumb segments walk back up. At most **two** domains
may be expanded simultaneously (expanding a third auto-collapses the
least-recently expanded one) so the visible-node count stays bounded
(worst pairing, trips 21 + giving 25 + 6 super-nodes = 52, is why the cap
exists — the two-domain state is for tracing a specific cross-domain
relationship, and the conflict overlay is exempt because it dims
non-members instead of laying them all out).

## 3. Interactions — complete list

| Gesture | On | Effect |
|---|---|---|
| Click | Domain super-node | Expand it (navigate to `#/domain/<id>`; second expansion allowed, third collapses oldest) |
| Click | Domain container header (`−`) | Collapse back to super-node |
| Click | Entity node | Select: accent border, open detail panel (stays at current altitude) |
| Double-click / double-tap | Entity node | Focus: navigate to `#/entity/<apiName>` |
| Click | Canvas background | Deselect; close detail panel |
| Click | Conflict row in the rail | Navigate to `#/conflict/<id>` overlay |
| Click | Card chip (e.g. `CON-005`) anywhere | Open `index.html#CON-005` in the same tab (the main ledger page) |
| Hover | Entity node | Tooltip: label, API name, live record count, "N conflicts"; 1-hop edges brighten |
| Hover | Domain super-node | Tooltip: label, member count, total records, conflict count |
| Hover | Edge | Tooltip: `Child.Field__c → Parent (Lookup/Master-Detail)`; aggregated edge: "12 relationships" |
| Hover | Conflict rail row | Its member nodes glow on canvas (pre-navigation preview) |
| Type in search (`/` focuses it) | Search box, top bar | Typeahead over `label` + `apiName`, case-insensitive substring; ≤8 results; ↑/↓ + Enter or click → entity focus view |
| Toggle "Conflicts only" | Rail header switch | Dims (35% opacity) every node with empty `conflictIds`; aggregated domain badges stay |
| Per-kind checkboxes | Rail header | Filter the rail list AND the canvas overlay by kind (duplicate pair / contested term / picklist near-dup) |
| Scroll / pinch | Canvas | Zoom (bounded 0.2×–2.5×); node labels hide below 0.5×, edge labels below 1.2× |
| Drag | Canvas / node | Pan / reposition (repositioning is session-only, never persisted) |
| `Esc` | Anywhere | Up one altitude: entity → its domain → overview; closes popover first if one is open |
| "Reset view" button | Toolbar | Back to `#/overview`, collapse all, re-run layout |

Layout runs are animated (300 ms position tween); elk `layered` inside
expanded domain containers and for entity focus, elk `box`-packed
arrangement of super-nodes on the overview. Positions are cached per view
state so revisiting is instant.

## 4. Visual prominence — records and conflicts, not degree

Established finding, honored here: **connectivity ≠ importance.**
Account/Contact/Campaign/User have the most edges because they are display
hubs. Degree is therefore *not* an input to any visual channel.

- **Node size** encodes live record count:
  `diameter = clamp(16, 16 + 10·log10(recordCount + 1), 64)` px at zoom 1.
  So Opportunity (452k) and OpportunityContactRole (529k) render ~64 px,
  Community_Served__c (48k) ~63 px, Grant__c (206) ~39 px, Catalog_Bundle__c
  (1) ~19 px.
- **`recordCount: null`** (13 entities — CMDT types, platform events,
  settings, and a few unqueryable objects): smallest size with a
  **dashed** border and the tooltip line "no live count".
- **`recordCount: 0`** (live but empty — e.g. Trip_Fundingd__c,
  Form_Submission__c): smallest size, dashed border, plus a ghost `0`
  badge. Zero-record objects are visually *quiet but findable* — several
  are themselves card subjects (FLD-001, FLD-002).
- **Conflict involvement** is the loudest channel: any node with a
  non-empty `conflictIds` gets a 2 px `--warn` ring and a warn-colored
  count badge (`⚠ 2`) at its top-right. Domain super-nodes show the number
  of distinct conflicts touching their members as the same badge.

### Node encoding summary

| Channel | Meaning |
|---|---|
| Size | log-scaled live record count |
| Shape | Ellipse = data object (standard + `__c`); diamond = platform plumbing (`__mdt`, `__e`, custom settings: Cloudinary_API_Setting__mdt, RevGoalMetadata__mdt, Testing__mdt, RevGoals__e, Test_PE__e, RevGoalSetting__c, Trip_Team_Settings__c) |
| Fill | `--surface`; selected node `--accent-soft` |
| Border | `--rule` default; `--accent` selected/hovered; `--warn` ring when conflicted; dashed when count is null or 0 |
| Label | Entity label in `--ink`; API name shown only in tooltip/panel (non-technical audience sees labels first) |
| Badge | `⚠ n` in `--warn` = conflict count; ghost `0` = live but empty |

Domain identity is conveyed by **containment and labeling, not hue** — the
site's token palette has one accent, and inventing eight new colors would
break the light/dark guarantee. Expanded domains render as a compound
container: `--ground` fill, 1 px `--rule` border, domain label in `--soft`
uppercase (matching the site's `h2` treatment).

### Edge encoding

| Style | Meaning |
|---|---|
| Solid line, 2 px, arrow → parent | Master-Detail (`type: "MasterDetail"`) |
| Solid line, 1 px, 60% opacity, arrow → parent | Lookup (`type: "Lookup"`) |
| Thick line between super-nodes, width = log(count), label "n links" | Aggregated inter-domain relationships |
| Dashed/dotted `--warn` tether (synthetic, no arrow) | Conflict overlay — see §5 |

Direction reads "child points at parent": `from` holds the relationship
field. Self-loops (Account→Account, IDW_Revenue_Goal__c→itself) render as
small loops top-left.

## 5. Conflict overlay — three kinds, three treatments

The overlay draws **synthetic elements** derived from `conflicts[]`; these
are never confused with real relationship edges (real edges always have an
arrowhead; conflict tethers never do).

### 5.1 Duplicate entity pairs (`kind: "dupe-pair"`) — 4

The flagship. Each pair gets a **dashed `--warn` tether** connecting the
two nodes, labeled `duplicate pair`, with a small `⚠` chip at its
midpoint. Because entityIds are ordered `[legacy, parallel]`, the legacy
node additionally renders a small "legacy" tag under its label in
`--soft`. Three of the four pairs live inside the *places* domain, so
expanding it shows three tethers immediately — the intended "oh, I see the
problem" moment. Clicking the tether or its chip opens the conflict
popover: title, one-line summary, both entities with record counts side by
side, and the card link (`CON-005` → `index.html#CON-005`).

### 5.2 Contested terms (`kind: "term-cluster"`) — 12

Terms (engagement, donor, prospect, activity, fund, gift, water,
community, recurring, commitment, transaction, geographic) span many
entities and would hairball as drawn edges — so term clusters get **no
permanent canvas marks**. They live as rows in the conflict rail; hovering
a row makes member nodes glow (soft `--warn` halo via
`color-mix(in srgb, var(--warn) 30%, transparent)`); selecting it enters
the conflict overlay: member nodes get the halo plus a small term chip
(`"engagement"`) under their label, everything else dims to 25%. The
popover explains the collision in one line and links its card.

### 5.3 Picklist near-duplicates (`kind: "picklist-neardup"`) — 14 groups

The 40 near-identical picklist pairs are grouped by the *unordered set of
host objects* into 14 conflicts (e.g. `picklist:program-activity` = 14
pairs inside Program_Activity__c; `picklist:contact--lead` = 3 pairs
between Contact and Lead). Treatment: a **dotted** `--warn` tether between
the two host objects labeled `≈ picklists (n)`; when both fields live on
the *same* object the node instead gets a `≈ n` badge at bottom-right.
The popover names the affected field families (counts and similarity, no
value dumps), and links FLD-003 where carded — the point of that card is
precisely that most of these are *deliberate TaroWorks variants*, so the
popover leads with the card's classification rather than implying defect.

### Conflict rail

A left rail (desktop) lists all conflicts grouped by kind, each row:
kind icon, title, involved-entity count, and a card chip (`CON-006`) or an
`uncarded` tag in `--soft`. The rail is plain DOM — every conflict and
every card link is reachable without touching the canvas (this is also
the accessibility story). Rail header holds the "Conflicts only" toggle
and per-kind filters.

## 6. Detail panel

Slides in from the right (desktop, 320 px) when an entity is selected.
Contents, top to bottom:

1. **Identity** — label (h3), API name in monospace `--faint`, domain chip.
2. **Stat row** — `Records · Fields · Referenced by` (recordCount,
   fieldCount, inboundRefs). Null recordCount renders "—" with a "no live
   count" note. A footnote carries the provenance date: "counts as of
   2026-08-26, aggregates only."
3. **Conflicts** (only if any) — one block per conflict: kind icon, title,
   one-line summary, and the ratification link: `View card CON-006 →`
   (→ `index.html#CON-006`) or "not yet carded" in `--soft`.
4. **Relationships** — two lists built from `edges[]`:
   "Points at" (outbound: `Field__c → Target label (Lookup)`) and
   "Referenced by" (inbound: `Source label.Field__c (Master-Detail)`).
   Each row is clickable → focuses that neighbor. Capped at 15 rows per
   list with "show all n".
5. **Open in ledger** — if the entity appears on any card (its conflicts
   carry cardIds), repeat those chips; otherwise omit the section.

The panel never shows field-level metadata beyond names already in the
edge list — field exploration belongs to the main ledger's evidence, not
this view.

## 7. Legend

Collapsible box, bottom-left of the canvas, collapsed to a `?` chip by
default on desktop and always collapsed on mobile:

- node size → live records (three sample circles: 1 / 10k / 500k)
- dashed outline → no live count or zero records
- `--warn` ring + `⚠ n` → involved in n conflicts
- dashed warn tether → duplicate object pair
- dotted warn tether / `≈ n` badge → near-duplicate picklists
- halo + term chip → contested term (shown when a term is selected)
- solid vs faint edge → Master-Detail vs Lookup; arrow points at parent
- diamond → configuration/platform object, not business data

## 8. Empty and loading states

- **Initial load**: the JSON is statically imported (bundled), so data is
  never "loading" — but elk layout is async. Show the canvas area with a
  centered `--soft` line "Laying out 119 objects…" until the first layout
  resolves (typically < 1 s). No spinner animation needed beyond a subtle
  pulse.
- **Layout failure** (elk throws): fall back to Cytoscape's built-in
  `grid` layout and show a dismissible notice "Automatic layout
  unavailable — showing a simple grid." The view stays usable.
- **Search with no match**: dropdown shows "No object matches 'x' — try
  part of the API name." Canvas untouched.
- **Conflict filter yields nothing visible** (e.g. "Conflicts only" while
  a conflict-free domain is expanded): container shows inline note "No
  contested objects in this domain — the rail lists where they are."
- **Unknown hash** (`#/entity/Nope__c`): show "That object isn't in this
  snapshot" with a link back to `#/overview`. Never a blank page.
- **Malformed/missing graph file** (build-time regression): the explorer
  page renders the fallback message "The model snapshot failed to build —
  the ledger itself is unaffected" and links back to `index.html`.

## 9. Mobile behavior (graceful degradation)

Breakpoint 720 px, matching the site's single-column feel:

- Canvas goes full-width; pinch-zoom and pan are native Cytoscape.
- The conflict rail becomes a **bottom sheet** with three tabs: Domains /
  Conflicts / Legend. Half-height, swipe down to dismiss.
- The detail panel becomes a full-screen sheet with a back button.
- **No hover states**: tap = select (tooltip content appears in the
  bottom sheet header), second tap = focus. Term-cluster preview-on-hover
  degrades to selection-only.
- Edge labels hidden entirely below zoom 1.5; aggregated counts move into
  tap-tooltips.
- Search stays in the top bar; results list is full-width.
- Node drag is disabled on touch (pan wins); "Reset view" always visible.
- Expansion cap drops from two domains to one.

What is deliberately lost on mobile: hover previews, two-domain
simultaneous expansion, and the persistent legend. Nothing informational
is unreachable — the bottom-sheet tabs carry it all.

## 10. Theming

All chrome (rail, panel, popovers, tooltips, search) uses the existing
tokens directly in CSS: `--ink`, `--soft`, `--faint`, `--rule`,
`--ground`, `--surface`, `--accent`, `--accent-soft`, `--warn`. Canvas
styles read the same tokens via `getComputedStyle` at init and on
`prefers-color-scheme` change (see §1). No new color literals anywhere;
light/dark therefore just works, including the warn treatments
(`#9d4036` light / `#de8b80` dark already defined by the site).

## 11. Domain partitioning — 8 domains, all 119 entities

Method: entities were assigned by reading names/labels, record types,
their actual outbound edges in `evidence/edges.json`, and live record
counts — not by graph clustering (which would just rediscover the
Account/Contact hubs). Judgment calls are footnoted per domain. Checksum:
**11 + 25 + 20 + 14 + 6 + 21 + 14 + 8 = 119**, each entity exactly once.

Domain ids are stable contract values (see CONTRACT.md).

### `people` — People & Organizations (11)

Who we know: constituents, organizations, staff, and data appended to them.

| API name | Label | Live records |
|---|---|---|
| Account | Account | 175,868 |
| Contact | Contact | 186,790 |
| Lead | Lead | 3,122 |
| User | User | 762 |
| Contact_Email__c | Contact Email | — |
| Account_Assignment__c | Account Assignment | 45 |
| org_org_relationship__c | Org:Org Relationship | 685 |
| Third_Party_Data__c | Third-Party Data | 25,502 |
| Tag__c | Tag | 13 |
| Related_Tag__c | Related Tag | 711 |
| Board_Term__c | Board Term | — |

Notes: Third_Party_Data__c and Tag__c/Related_Tag__c point only at
Account/Contact/Affiliation — constituent enrichment. Board_Term__c is
governance about a person; Board_Giving__c (giving data) goes to `giving`.

### `giving` — Fundraising & Revenue (25)

Gifts, campaigns, revenue goals, and donor-cultivation planning.

| API name | Label | Live records |
|---|---|---|
| Opportunity | Opportunity | 452,492 |
| OpportunityContactRole | Opportunity Contact Role | 529,100 |
| Campaign | Campaign | 14,775 |
| CampaignMember | Campaign Member | 198,200 |
| npsp__General_Accounting_Unit__c | General Accounting Unit | 275 |
| Related_Opportunity__c | Related Opportunity | 78,347 |
| Gift_Solicitor__c | Gift Solicitor | 85,889 |
| Constituent_Solicitor__c | Solicitor | 0 |
| Legacy_Giving__c | Legacy Giving | 594 |
| Board_Giving__c | Board Giving | — |
| Earned_Revenue__c | Earned Revenue | 339 |
| IDW_Revenue_Goal__c | Revenue Goal | 5,292 |
| RevGoalMetadata__mdt | RevGoalMetadata | — |
| RevGoalSetting__c | RGCustomSetting | 1 |
| RevGoals__e | RevGoal | — |
| LWI_Engagement_Plan__c | LWI Engagement Plan | 2,647 |
| LWI_Engagement_Plan_Template__c | LWI Engagement Plan Template | 48 |
| LWI_Engagement_Plan_Task_Template__c | LWI Engagement Plan Task Template | 184 |
| AccountPlan | Account Plan | 1,457 |
| AccountPlanObjective | Account Plan Objective | 1,457 |
| AccountPlanObjectiveMeasure | Account Plan Objective Measure | 1,457 |
| AccountPlanObjMeasRela | Account Plan Obj Meas Rela | 23 |
| ActionPlan | Action Plan | 527 |
| ActionPlanItemDependency | Action Plan Item Dependency | 4,107 |
| ActionPlanTmplItmAssessmentInd | Action Plan Tmpl Itm Assessment Ind | — |

Notes: the LWI_Engagement_Plan family is donor-cultivation task cadence
(its edges target Account/Contact/Lead) — moves management, not program
"engagement"; the CON-002 term cluster still lights it up. The RevGoal
plumbing trio stays beside IDW_Revenue_Goal__c so the concept reads as one
cluster.

### `pipeline` — Grants & Funding Pipeline (20)

Restricted funding: grants, the catalog→commitment machinery that connects
donor money to field work, and reporting back to funders.

| API name | Label | Live records |
|---|---|---|
| Grant__c | Grant | 206 |
| Grant_Approval__c | Grant Approval | 1 |
| Grant_Funder__c | Grant Funder | 280 |
| Grant_Output__c | Grant Output | 0 |
| Grant_Program__c | Grant Program | 169 |
| Catalog__c | Catalog | 7,918 |
| Catalog_Bundle__c | Catalog Bundle | 1 |
| Catalog_Connector__c | Catalog Connector | 5,821 |
| Commitment__c | Commitment | 7,985 |
| Commitment_Detail__c | Commitment Detail | 2,849 |
| Report_Commitment__c | Report Commitment | 0 |
| Donor_Report__c | Donor Report | 675 |
| Donor_Report_Receipient__c | Donor Report Receipient | — |
| Special_Request__c | Special Request | 1,588 |
| Kell_Special_Request__c | Kell Special Request | — |
| Work_Item__c | Work Item | 39,056 |
| Work_Item_Dep__c | Work Item DEP | — |
| Country_Plan__c | Country Plan | 71 |
| Plan_Item__c | Plan Item | 994 |
| Fundraising_Package__c | Fundraising Package | 3,812 |

Notes: the edges make this domain — Commitment__c fans out to Catalog,
Project, Program, Geographic_Area; Work_Item__c to Country_Plan,
Fundraising_Package, Water_System; Donor_Report__c to Commitment. It is
the bridge between `giving` and `programs`, and the Grants team's home
turf.

### `programs` — Programs & Field Data (14)

What we do in the field, and the survey/form apparatus that measures it.

| API name | Label | Live records |
|---|---|---|
| Project__c | Project | 8,810 |
| Program__c | Program | 42 |
| Program_Activity__c | Program Activity | 60,590 |
| Project_Activity_Association__c | Project Activity Association | 34,494 |
| Activity_Engagement__c | Activity Engagement | 29,893 |
| Operations_Maintenance__c | Operations & Maintenance | 31,401 |
| Associated_Institutions__c | Associated Institutions | 282 |
| Church_Engagement__c | Church Engagement | 9,608 |
| Form_Response__c | Form Response | 58,643 |
| Survey__c | Survey | 67 |
| Survey_Version__c | Survey Version | 214 |
| Survey_Response__c | Survey Response | 0 |
| Survey_Response_Mapping__c | Survey Response Mapping | 1 |
| Unprocessed_Survey_Data__c | Unprocessed Survey Data | — |

Notes: Church_Engagement__c sits here because church community
mobilization is a program activity (Program_Activity__c record types
include Church_Community_Mobilization); the CON-002 term cluster still
flags it. Associated_Institutions__c is an Account↔Project junction —
placed with the Project side.

### `places` — Geography, Communities & Water Systems (6)

Where we work. Deliberately small: this domain concentrates three of the
four duplicate pairs, so opening it is the explorer's clearest picture of
the model conflicting with itself.

| API name | Label | Live records |
|---|---|---|
| Geographic_Area__c | Kell Geographic Area | 16,070 |
| New_Geographic_Area__c | Geographic Area | 5,740 |
| Community__c | Community | 13,959 |
| Community_Served__c | Community Served | 48,859 |
| Water_System__c | Kell Water System | 7,255 |
| NEW_Water_System__c | Water System | 10,914 |

### `trips` — Trips & Events (21)

Vision trips, trip logistics, and fundraising events.

| API name | Label | Live records |
|---|---|---|
| Trip__c | Trip | 2,487 |
| Trip_Team__c | Trip Team | 412 |
| Trip_Team_Members__c | Trip Team Members | 2,212 |
| Trip_Team_Settings__c | Trip Team Settings | 1 |
| Trips_Booking_Request__c | Booking Request | 688 |
| Trip_Fundings__c | Trip Fundings | 6,315 |
| Trip_Fundingd__c | Trip Funding - OLD | 0 |
| Trip_Member_Documents__c | Trip Member Document | 2,053 |
| Trip_Project_Sponsorship__c | Trip Project Sponsorship | 166 |
| Trip_Survey__c | Trip Survey | 414 |
| Airport__c | Airport | 6 |
| Frequent_Flyer_Number__c | Frequent Flyer Number | 0 |
| Hotel_Confirmation_Number__c | Hotel Confirmation | 0 |
| Form_Submission__c | Form Submission | 0 |
| Event_Registration__c | Event Registration | 150 |
| Event_Guest__c | Event Guest | 814 |
| Event_Expenses__c | Event Expense | 78 |
| Event_Table__c | Event Table | 90 |
| Event_Table_Group__c | Event Table/Group | 158 |
| Guest_List_Entry__c | Guest List Entry | 1,089 |
| Westfall_Gold__c | Westfall Gold | 5,243 |

Notes: Form_Submission__c's record types are booking/trip-registration
forms — placed with trips despite its Contact_Us type. Westfall_Gold__c
tracks the major-donor event program run with that vendor.

### `digital` — myWater & Digital Giving (14)

The myWater app's users, social features, and its giving/transaction
spine.

| API name | Label | Live records |
|---|---|---|
| myWater_User__c | myWater User | 1,979 |
| LWI_Transactions__c | LWI Transactions | 31,075 |
| LWI_Transaction_Allocation__c | LWI Transaction Allocation | 3,334 |
| LWI_Transaction_Processing__c | LWI Transactions Processing | 5 |
| LWI_Recurring__c | LWI Recurring | 1,146 |
| LWI_Recurring_Transaction__c | LWI Recurring Transaction | 22,417 |
| LWI_Statements__c | LWI Statement | 5,599 |
| LWI_Giving_Intent__c | LWI Giving Intent | 110 |
| LWI_Giving_Intent_Fundings__c | LWI Giving Intent Funding | 165 |
| LWI_Moments__c | LWI Moment | 264 |
| LWI_Media__c | LWI Media | 403 |
| LWI_Follower__c | LWI Follower | 56 |
| LWI_Reactions__c | LWI Reaction | 94 |
| LWI_Notification__c | LWI Notification | 243 |

Notes: kept apart from `giving` on purpose — the CON-008 conflict (LWI
transaction model vs NPSP Opportunity model) is *between* these two
domains, and the overlay reads best when the rival models are visibly
separate clusters.

### `internal` — Internal Ops & Configuration (8)

Help desk and platform plumbing. Quiet by design.

| API name | Label | Live records |
|---|---|---|
| Case | Case | 293 |
| Salesforce_Help_Request__c | Salesforce Help Request | 63 |
| Help_Request_Ticket__c | Help Request Ticket | 63 |
| Admin_Note__c | Admin Note | 36 |
| Credentials_Share__c | Credentials Share | 1 |
| Cloudinary_API_Setting__mdt | Cloudinary API Setting | — |
| Testing__mdt | Testing | — |
| Test_PE__e | Test PE | — |

"—" = no live count in `evidence/org-usage.json` (contract:
`recordCount: null`).

## 12. Conflict inventory and card mapping

30 conflicts total, derived mechanically from `evidence/collisions.json`
with this **curated card map** (a constant in the pipeline script; id
grammar per CONTRACT.md):

**Duplicate pairs (4)** — from `dupeEntityPairs`, entityIds ordered
`[legacy, parallel]`:

| Conflict id | Entities | Card |
|---|---|---|
| `dupe:geographic-area` | Geographic_Area__c, New_Geographic_Area__c | CON-005 |
| `dupe:water-system` | Water_System__c, NEW_Water_System__c | CON-004 |
| `dupe:community` | Community__c, Community_Served__c | CON-006 |
| `dupe:trip-funding` | Trip_Fundings__c, Trip_Fundingd__c | FLD-001 |

**Term clusters (12)** — from `terms`; entityIds = the term's `objects`
list ∪ objects hosting ≥ 3 matching fields, intersected with the 119:

| Conflict id | Card | Conflict id | Card |
|---|---|---|---|
| `term:engagement` | CON-002 | `term:gift` | CON-010 |
| `term:donor` | CON-003 | `term:water` | CON-004 |
| `term:prospect` | CON-001 | `term:community` | CON-006 |
| `term:activity` | CON-009 | `term:geographic` | CON-005 |
| `term:recurring` | CON-007 | `term:fund` | CON-013 |
| `term:transaction` | CON-008 | `term:commitment` | *uncarded* |

**Picklist near-dup groups (14)** — the 40 pairs in `nearDupPicklists`
grouped by unordered host-object set. TaroWorks facility-survey groups map
to FLD-003; the CRM-side groups are uncarded:

| Conflict id | Pairs | Card |
|---|---|---|
| `picklist:account` | 7 | FLD-003 |
| `picklist:program-activity` | 14 | FLD-003 |
| `picklist:community` | 1 | FLD-003 |
| `picklist:form-response` | 3 | FLD-003 |
| `picklist:form-response--new-water-system` | 1 | FLD-003 |
| `picklist:form-response--project` | 1 | FLD-003 |
| `picklist:new-water-system--project` | 4 | FLD-003 |
| `picklist:operations-maintenance--program-activity` | 1 | FLD-003 |
| `picklist:program-activity--project` | 1 | FLD-003 |
| `picklist:contact--lead` | 3 | uncarded |
| `picklist:contact--form-submission` | 1 | uncarded |
| `picklist:form-submission--lead` | 1 | uncarded |
| `picklist:grant--opportunity` | 1 | uncarded |
| `picklist:lwi-transactions--opportunity` | 1 | uncarded |

Uncarded conflicts render with an "uncarded" tag — visible gaps are part
of the point: the explorer should generate demand for new cards, and a
facilitator can card them later without a schema change.

## 13. Edges that leave the 119

44 of the 421 evidence edges point at managed-package objects that are not
in `entities.json` (gfsurveys__*, npsp__Level__c, stayclassy__*,
kell01__Fund__c, npe/npo NPSP objects, bcm__*). The pipeline **drops**
these (the contract forbids dangling endpoints); the UI never sees them.
This is honest to scope — the ledger governs org-built vocabulary, not
vendor packages — and the detail panel's inboundRefs/fieldCount still come
verbatim from `entities.json`, so no headline number silently shrinks.

## 14. Accessibility

- The conflict rail, search, detail panel, and all card links are plain
  DOM; the canvas is `aria-hidden` enhancement. Every conflict, every
  entity (via search), and every card deep link is reachable
  keyboard-only.
- `/` focuses search; arrow keys walk results; Esc walks up the hierarchy.
- Warn treatments never rely on color alone: rings pair with `⚠` badges,
  tethers with labels, term halos with text chips.

## 15. Out of scope for v1

Saved layouts, field-level browsing, picklist value display, diffing
between extractions, and any write path. The explorer is a reading aid
for the ledger, not a second product.
