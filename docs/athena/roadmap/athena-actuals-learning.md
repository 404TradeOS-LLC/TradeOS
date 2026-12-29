# Athena Actuals Learning (Q4)

Status: first slice implemented DARK behind
`ATHENA_ACTUALS_LEARNING_ENABLED` (default off). Design approved by
Billy 2026-12-23; overrides the same day: learning DEFAULT ON once
enabled, including existing beta orgs, with notice copy shipping in
the enablement release, a recorded acknowledgement, an equal-weight
opt-out, and "Forget my pricing history" in the same release.
Two-tenant isolation proof is a gate before beta enablement.

## What exists in this slice

- `app/modules/athena-actuals-learning/policy.ts` — dark flag,
  default-on consent resolution (only an explicit opt-out turns an org
  off), notice copy + version, acknowledgement shape, synthetic
  detection (example.com / 555 / "Demo — ").
- `app/modules/athena-actuals-learning/variance.ts` — pure
  estimate→actual variance by cost type, D1 freshness, signal
  aggregation with cold-start silence under 3 confirmed jobs, and the
  ask-first markup-habit suggestion gate (`requiresAccept: true`,
  `silentApply: false`, label "Your history — confirm before
  quoting"). Ported from the approved prototype (11/11).
- `app/modules/athena-actuals-learning/service.ts` — status,
  acknowledgement, opt-out toggle, confirmed-closeout capture,
  per-job exclusion, forget, and profile recomputation.
- `athena_job_actuals` facts table (migration
  `20261224120000_add_athena_job_actuals`): non-null `org_id`, forced
  RLS owner/admin only, no portal policy, same-org guard trigger,
  confirmation-provenance check. No customer-identifying columns.
- Profile aggregates (`pricing.markup_habit`,
  `pricing.variance.<costType>`, `pricing.supplier_habits`) are
  written through the governed `athena-memory` service
  (organization scope, trusted `application_record` source,
  supersedes chain, long-term retention with expiry) — no parallel
  memory system. Signals below the cold-start floor are not written,
  and are forgotten if a recomputation drops below it.
- Routes under `/api/v1/settings/athena-learning` (owner/admin):
  status, acknowledge, toggle, job confirm, forget, and read-only
  ask-first suggestions. Status, opt-out, and forget stay reachable
  while dark; capture does not run while dark or while the org is
  opted out. Suggestions are silent while dark, opted out, or
  cold-start (<3 confirmed jobs).
- Web UI (dark-flagged, same release as any flag flip): Settings →
  Athena learning panel (toggle, status counts/progress, two-step
  "Forget my pricing history"; reachable while dark for the pre-flip
  check), existing-org notice in the app shell with equal-weight
  keep-on/turn-off actions recording acknowledgement, closeout
  confirmation prompt for unconfirmed completed jobs, markup-habit
  third option in the estimate builder's markup prompt, and variance /
  forgotten-category heads-ups. Every suggestion carries the label
  "Your history — confirm before quoting", shows its basis, and
  applies only on the author's tap — never silently. Copy is served
  from `policy.ts` (version `2026-12-23.1`, **approved by Billy
  2026-12-25 as written**; any edit bumps the version and needs
  re-approval).

Capture rule: only an explicit closeout confirmation ("costs fully
recorded") on a completed job with an accepted estimate baseline
teaches. Synthetic/demo jobs are flagged and never count. Variance
uses contractor-responsibility, non-voided expenses; change orders
adjust the baseline. Interim gaps stay honest: no labor-hours or
quantity-consumed capture exists yet, so signals are cost variance
only — never implied productivity or waste %.

## Not yet built (enablement blockers)

- ~~Billy's final approval of notice copy `2026-12-23.1`~~ —
  **approved by Billy 2026-12-25 as written.** The notice must still
  ship in the same release that enables the flag; never flip
  `ATHENA_ACTUALS_LEARNING_ENABLED` ahead of this UI.
- Late expense edits after closeout do not yet recompute facts
  (known gap at enablement; capture is confirmation-gated so stale
  facts are bounded — fast-follow fix).
- Win/loss, paid-price observations
  (later phases), suggestion audit/cooldown, backfill confirmation
  flow for already-closed jobs.
- Staging proof: migration apply + two-tenant RLS integration run +
  signed-in flow before any beta enablement. S048 retention
  (delete on request, or 90 days after beta ends) applies to facts,
  profile, and acknowledgement records.
