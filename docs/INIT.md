# Initiate lwi-definition-ledger

You are initiating a NEW project. Nothing exists yet. Work through the
phases in order; stop and ask before anything irreversible (repo
creation, first deploy).

## Mission

Stand up a web app that lets stakeholders (Grants, Programs, Donor
Services, Philanthropy, Marketing, Finance) rapidly review and RATIFY
the data concepts Living Water International's platforms use, against
accepted external frameworks. Reviewers see the cards in their domain,
read the evidence, and record their team's ruling.

## Settled architecture — do not relitigate

- Static Vite + TypeScript app, hosted on GitHub Pages from this repo.
  The site is PUBLIC at an unlinked URL — accepted tradeoff.
- Write path: Microsoft Forms ("only people in my organization"), which
  provides water.cc sign-in and responder attribution with zero auth
  code. Each card's ruling button opens the Form pre-filled with the
  card ID via URL parameters.
- A sync step turns Form responses into committed JSON in decisions/;
  the site rebuilds and rulings appear. Manual sync in round one;
  a scheduled GitHub Action is a later upgrade, not a requirement.
- The ruling submit control is a PLUGGABLE ADAPTER (forms-url | mailto
  | POST). Hosting and write path must be swappable without touching
  the app. Decide nothing irreversible.
- The git history of decisions/ is the audit trail.

## Context sources (read-only inputs, sibling clones in ~/code)

- salesforce-production-main — SFDX mirror of the production org (NPSP).
  119 objects, 4,708 fields, ~485 relationship edges under
  force-app/main/default/objects/. Read its CLAUDE.md before touching.
  Exclude installed-packages/ (11k+ NPSP framework files) from parsing.
- pbi-dashboards-production — four Power BI dashboards, PBIP/TMDL
  (258 TMDL files, 602 DAX measures) plus mirrored dataflow definitions.

Established findings — carry in, do not re-derive:
- Connectivity != importance. Account/Contact/Opportunity/Campaign have
  the most edges because they are display hubs. Do not prioritize by
  graph degree; prioritize by contested terms + dashboard usage.
- Contested terms: "Engagement" (6+ senses, incl. a revenue dataflow
  named stgEngagement), "Donor" (67 field names, mostly meaning the
  fundraiser), "Prospect" (placeholder fields on both Account and
  Contact, "Added for the RE Standard Map"), "Activity" (collides
  across IATI / Salesforce / WPDx and three internal objects).
- Live duplicate pairs: Geographic_Area__c / New_Geographic_Area__c,
  Water_System__c / NEW_Water_System__c, Community__c /
  Community_Served__c, Trip_Fundings__c / Trip_Fundingd__c.
- Already decided, never recorded: global value set Donor_Lifecycle
  (Identification -> Qualification -> Cultivation -> Solicitation ->
  Stewardship -> Disqualified) — seed as already-Accepted.
- Frameworks: Salesforce Nonprofit Cloud fundraising vocabulary;
  Microsoft CDM for Nonprofits (MIT); WPDx (publication target, NOT an
  mWater integration); IATI (results shape); AFP FEP (retention math).

## Card model — three types

1. CONCEPT — a business term. Evidence: every field/object/automation
   implementing it, with repo file paths.
2. FIELD — a field or picklist value set. Verbs: keep / rename /
   retire / map-to-framework.
3. METRIC — a measure. Evidence: the DAX/dataflow rules computing it
   today. Candidates: FEP formulas where they exist.

## Governance

- Each card names its INVITED TEAMS.
- Each invited team records its own ruling: Accept / Amend / Reject /
  Escalate. Rationale required on Reject and Amend only.
- Rulings sit side by side per team. A card CLOSES either UNIFIED
  (teams converge) or CONTEXT-SPLIT (divergent rulings stand, each
  named to its team's context — a legitimate outcome, not a failure;
  the canonical layer maps between contexts rather than picking a
  winner).
- The facilitator (Daniel) closes cards; the close is itself recorded.
- Closed cards freeze; later changes SUPERSEDE, never edit.

## Round-one scope (~40-60 cards)

a. The contested-terms list above.
b. Concepts/fields/metrics the four dashboards actually reference —
   mine PBIP visual + measure field references for revealed usage.
c. Cheap framework wins (FEP retention/lapsed/recaptured;
   Donor_Lifecycle as-is).

## Build phases

1. HARVEST — extract/ scripts: SFDX XML -> entities/fields/picklists/
   edges; TMDL/PBIP -> measures, DAX, field references; collision
   detection; usage ranking. Offline only. Valuable standalone.
2. CROSSWALK — produce cards.json: evidence refs, framework candidates,
   proposed ruling, invited teams. Part generated, part hand-curated;
   the curation is the modeling work — budget human time.
3. APP — sign in is the Form's job, not the site's. Site: team picker ->
   "your team has N open cards" -> card view (evidence / candidates /
   proposal / existing rulings) -> ruling button (adapter). Filterable
   by type, status, team. A reviewer does useful work in 10 minutes
   untrained. The page states plainly what round one does NOT cover.
   No admin UI, no comments, no notifications in round one.
4. SEED + PILOT — deploy; seed already-decided cards as worked
   examples; sync one real Form response end-to-end to prove the loop;
   pilot with one friendly team before announcing to six.

## Guardrails

- THE SITE IS PUBLIC: evidence carries metadata only — schema, labels,
  help text, picklist values, DAX. NEVER record-level data, donor
  information, dollar amounts from real records, or example rows.
- Read-only against the Salesforce org; nothing deploys anywhere.
- Never copy source metadata into this repo — derive and reference,
  stamping source commit SHAs.
- Every claim on a card links to a real file path — no unattributed
  assertions.
- Depth over coverage: 40-60 cards done well beats 300 stubs.
