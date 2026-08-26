# lwi-definition-ledger

Definition ratification tool for Living Water International's data model.
Stakeholders (Grants, Programs, Donor Services, Philanthropy, Marketing,
Finance) review "ratification cards" — one per contested concept, field,
or metric — and record their team's ruling against accepted external
frameworks. See `docs/INIT.md` for the full initiation brief.

## Hard guardrails

1. **The published site is PUBLIC (unlinked URL).** `evidence/` and
   everything the site renders carries **metadata only** — schema, labels,
   help text, picklist values, DAX. NEVER record-level data, donor
   information, dollar amounts from real records, or example rows.
2. **This repo holds DERIVED artifacts only.** Source of truth for
   metadata is the sibling repos (below). Never copy source metadata in —
   derive and reference, stamping each evidence file with the source repo
   and commit SHA it was generated from.
3. **Read-only against the Salesforce org.** Nothing in this repo deploys
   anywhere. The `sf` CLI may be used for read-only queries at most.
4. Every claim on a card links to a real file path in a source repo — no
   unattributed assertions.
5. **Term-cluster cards must enumerate and categorize their member fields —
   counts alone are not evidence.** A frequency statistic ("78 fields carry X")
   inflates compound terms of art into fake collisions (see CON-003's method
   correction, 2026-08-26). Name the fields on each side of the collision.

## Layout

- `extract/` — Node scripts that READ the sibling clones and emit evidence
- `evidence/` — generated JSON (committed), stamped with source SHAs
- `site/` — Vite + TypeScript app, deployed to GitHub Pages via Actions
- `decisions/` — rulings JSON synced back from Microsoft Forms; the git
  history of this directory is the audit trail
- `sync/` — Form-responses → `decisions/*.json`
- `docs/INIT.md` — the initiation brief (mission, card model, governance)

## Context sources (sibling clones in `~/code`)

- `salesforce-production-main` — SFDX mirror of the production org (NPSP).
  Objects under `force-app/main/default/objects/`. **Read its CLAUDE.md
  before touching it.** Exclude `installed-packages/` from parsing.
- `pbi-dashboards-production` — four Power BI dashboards (PBIP/TMDL) plus
  mirrored dataflow definitions.

## Governance model (summary — full version in docs/INIT.md)

Per-team rulings sit side by side (Accept / Amend / Reject / Escalate;
rationale required on Reject and Amend only). Cards close UNIFIED or
CONTEXT-SPLIT — a split is a legitimate outcome, not a failure. The
facilitator closes cards; closed cards freeze and later changes SUPERSEDE.

## Commands

- `cd site && npm install` — set up
- `cd site && npm run dev` — local dev server
- `cd site && npm run build` — typecheck + production build
- Deploy is automatic: push to `main` → GitHub Actions → Pages.

## Write path

Ruling capture is a **pluggable adapter** (forms-url | mailto | POST).
Round one: Microsoft Forms with org-only sign-in, card ID passed via URL
parameter. Sync is manual in round one; do not build live infrastructure
without an explicit decision.
