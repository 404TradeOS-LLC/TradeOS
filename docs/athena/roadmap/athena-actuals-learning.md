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
  status, acknowledge, toggle, job confirm, forget. Status, opt-out,
  and forget stay reachable while dark; capture does not run while
  dark or while the org is opted out.

Capture rule: only an explicit closeout confirmation ("costs fully
recorded") on a completed job with an accepted estimate baseline
teaches. Synthetic/demo jobs are flagged and never count. Variance
uses contractor-responsibility, non-voided expenses; change orders
adjust the baseline. Interim gaps stay honest: no labor-hours or
quantity-consumed capture exists yet, so signals are cost variance
only — never implied productivity or waste %.

## Not yet built (enablement blockers)

- Web UI: Settings → Athena learning (toggle, status counts, forget
  button), onboarding/existing-org notice surfaces with equal-weight
  actions, closeout confirmation prompt, markup prompt third option,
  variance heads-up. The notice must ship in the same release that
  enables the flag; do not enable in production before then.
- Late expense edits after closeout do not yet recompute facts.
- Win/loss, forgotten-category nudge, paid-price observations
  (later phases), suggestion audit/cooldown, backfill confirmation
  flow for already-closed jobs.
- Staging proof: migration apply + two-tenant RLS integration run +
  signed-in flow before any beta enablement. S048 retention
  (delete on request, or 90 days after beta ends) applies to facts,
  profile, and acknowledgement records.
