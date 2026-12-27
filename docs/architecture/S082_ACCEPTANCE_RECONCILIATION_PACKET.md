---
status: current
owner: platform
last_verified: 2026-12-27
source_of_truth: false
related_docs:
  - docs/SPRINT_BACKLOG.md
related_code:
  - app/modules/regional-supplier-evidence/service.ts
  - app/backend/routes/costbook.routes.ts
  - web/src/app/(app)/costbook/supplier-evidence/page.tsx
---

# S082 — Acceptance Reconciliation Packet (prep, 2026-12-27)

Prep only. This packet changes no sprint status: S094 remains the sole
`READY` sprint under the sole-READY invariant, S097 is next behind it in
backlog order, then S102. S082 stays `BLOCKED` in
`docs/SPRINT_BACKLOG.md` until a governance PR promotes it in order and
its retained evidence passes. Nothing here authorizes a merge, deploy,
price promotion, or supplier-data import.

## Why S082 is the highest-value unblocked prep

A 2026-12-27 scan of `docs/SPRINT_BACKLOG.md` on main `2e0b3f224`
(67/103 `DONE`, 1 `READY`, 4 `IN_REVIEW`, 18 `PLANNED`, 12 `BLOCKED`,
1 partly done) against the 52 open draft PRs #1611–#1662 found the
dependency-eligible chain already prepped: S094 (#1613, #1615), S097
(#1621), S102 (#1622, #1655), S103 (#1662), S095 (#1625, #1633), S096
(#1632), S050 (#1624), S061–S063 (#1619). The largest unprepped
dependency-eligible sprint is S082: its only dependency S073 is `DONE`
(#1000, 2026-11-21), and it gates S083 → S084 → S086 (Athena estimate
actions) and S085. Its recorded blocker is stale in part: PR #531
merged 2026-09-22 (`bfbca7f4`) and S073 is complete, leaving only
"the full S082 acceptance/evidence set still needs reconciliation."
This packet is that reconciliation, verified against code on main.

## Acceptance vs. evidence on main `2e0b3f224`

| Acceptance item | State on main | Evidence |
| --- | --- | --- |
| Tenant-scoped schema + forced RLS | Implemented | Migration `20260919090000_add_regional_supplier_costbook_evidence`; `regionalSupplierCostbook.migration.test.ts` ("forces tenant RLS and limits writes to Costbook managers") |
| Observations never silently change Material costs | Implemented | `regionalSupplierEvidence.service.test.ts` ("keeps supplier products and observations separate from current material prices") |
| Idempotent import | Implemented | Same suite ("allows exact idempotent replays but rejects changed evidence under the same observation key"; duplicate product/observation keys rejected) |
| Unavailable observations preserved, no invented price | Implemented | Same suite ("preserves unavailable observations without inventing a price", Carter fixture `carter-obs-1`); list suite ("preserves unavailable observations and source grain") |
| Carter catalog-only handling | Partially evidenced | Carter appears only as an unavailable-observation fixture; no explicit catalog-only rule/test found on main — gap, see below |
| Review UI | Implemented | `web/src/app/(app)/costbook/supplier-evidence/page.tsx` + `costbook-supplier-evidence` action; canonical-match preview/review routes in `app/backend/routes/costbook.routes.ts` (manager-gated, org from auth, never body) |
| Canonical-match governance | Implemented | `regionalSupplierEvidence.canonicalMatch.test.ts`: deterministic preview without mutation, explicit reviewed key, rejects non-suggested/arbitrary keys, no re-linking, fail-closed on concurrent reviewer |
| Provenance | Implemented in data | `observedAt`/`sourceUrl` carried through service list/detail projections (`app/modules/regional-supplier-evidence/service.ts`) |
| Migration/RLS rehearsal + retained browser evidence | **Not retained** | No `s082` Beta Evidence scenario exists on main; serving is paused, so staging evidence cannot run yet |

## Exact remaining unblockers for S082 promotion/DONE

1. Sole-READY order: S094 must reach `DONE` (retained `s094` run
   passing rendered-Today budgets), then S097, then S102 promote ahead
   of any lower-chain promotion decision; a governance PR must
   explicitly re-order or promote S082 — this packet does not.
2. Carter catalog-only rule: add an explicit test (and rule if absent)
   proving Carter rows stay catalog-only and never price-promote.
3. Retained evidence: a bounded `s082` Beta Evidence scenario
   (synthetic TEST Org, exact SHA) covering import idempotency,
   unavailable observation, review-UI match, and cross-tenant denial,
   run on staging after serving returns.
4. Price promotion remains a separate decision: S082 acceptance ends
   at "before price promotion is considered" — no Material cost change
   is authorized by completing S082.

## Ranked scan of the remaining non-DONE sprints (2026-12-27)

- `READY`: S094 only — implementation merged, retained run breached
  rendered Today p50 (2637/2511ms vs 2500ms); prep #1613/#1615 open.
- `IN_REVIEW`: S048 (governance reconciliation #1653), S061/S062/S063
  (evidence prep #1619); S102/S103 implemented dark, reconciled in
  #1655 — all serving-gated for retained evidence.
- Dependency-eligible but `PLANNED` behind sole READY: S097 (#1621),
  S102 (#1622). Next unprepped: S082 (this packet).
- `BLOCKED` with stale/partial blockers: S075 (#532 merged
  2026-09-22; deployed bucket posture still unverified, serving
  paused; policy-matrix prep #1617), S088 (#507 merged 2026-10-02;
  current-head browser proof still owed), S082 (above).
- `BLOCKED` on production/live access (serving paused): S039, S044,
  S045 — and through them S046, S078, S079, S080, S090, S099.
  Storage-backup prep #1654 partially covers S039 tooling.
- Awaiting Billy's scoping call: S089 remainder (quantity/rate,
  change-order actuals, per-category variance) — not promotable and
  not prepped, by design.
- Gated chains: S050 (S048), S070 (S061/S063), S083–S087 (S082
  chain), S091–S093 (S048), S095 (S061–S063/S070; prep #1625/#1633),
  S096 (S094/S095; prep #1632), S098 (S095/S096), S100 (S099),
  S101 (S048), S103 (S102; prep #1662).
