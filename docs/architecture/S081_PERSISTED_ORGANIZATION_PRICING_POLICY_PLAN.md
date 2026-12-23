---
status: current
owner: platform
last_verified: 2026-12-23
source_of_truth: true
related_docs:
  - docs/SPRINT_BACKLOG.md
  - docs/TRADEOS_BIBLE.md
  - docs/REPOSITORY_GOVERNANCE.md
  - docs/design/COSTBOOK_PRICING_TRUST_SPEC.md
related_code:
  - app/modules/costbook/pricing.ts
  - app/modules/estimate-engine/service.ts
  - app/modules/settings/service.ts
---

# S081 — Persisted Organization Pricing Policy Plan

## Outcome

S081 replaces calculation-only pricing preview with a governed, persisted,
versioned organization pricing policy that estimating consumes consistently —
without ever auto-applying a pricing change. A policy is a reviewed
suggestion with provenance; the estimate author still makes the pricing call
on every estimate.

This promotion is governance-only. It authorizes no implementation, schema,
provider, or environment change by itself; implementation auto-starts from a
fresh worktree of merged main once the promotion PR merges (Dec 20 auto-start
rule).

## Readiness reconciliation (2026-12-23)

- Dependencies S053 and S058 are DONE (S053 retained run 50698075151; S058
  retained run 50906718544 on staging `977d6053`). S081 is the
  lowest-numbered `PLANNED` sprint with all dependencies DONE after S077
  reached DONE in this governance PR: S046 depends on BLOCKED S039/S045;
  S050 on IN_REVIEW S048; S070 on IN_REVIEW S061/S063; S078–S080 are
  BLOCKED; S097/S102 are also dependency-eligible but higher-numbered, so
  under the sole-READY invariant they remain PLANNED (S097 next behind S081).
- Live overlap rechecked 2026-12-23 on main `644034d5`: the sole open PR is
  #1563 (Athena canonical-frames UI, disjoint scope, hourly-queue owned); no
  S081 or governance remote branch and no live S081 lane exist.
- Overlap classification `NEW_WORK_REQUIRED`. Existing seams on main:
  - Calculation-only preview: `CostbookPricingService.preview`
    (`app/modules/costbook/pricing.ts`) behind `POST /pricing/preview`,
    consumed by `web/src/components/costbook/pricing-preview-calculator.tsx`
    — computes markup/target-margin/overhead sell price, persists nothing.
  - Org defaults: `Organization.defaultMarkupPercent` /
    `defaultLaborRate`, written by Settings > Pricing
    (`app/modules/settings/service.ts`), consumed only as a one-tap prompt
    value — Billy's Dec 11, 2026 decision (#1395): fresh estimates start at
    0% markup, the builder prompts, the org default applies only on explicit
    tap (`web/src/lib/estimate-markup-prompt.ts`).
  - Estimate pricing state: `Estimate.overheadPct` / `profitPct` /
    `targetMarginPct` / `taxPct`, changed through `setPricingMode` with
    server-side `recalculate()`; finalized estimates, proposals, and
    invoices are already immutable snapshots downstream.
  - No persisted policy, versioning, effective dating, activation/rollback,
    policy audit, or applied-policy snapshot exists. That is the S081 gap.

## Bounded contract

- One additive migration: an org-scoped `organization_pricing_policies`
  table (forced RLS, org from session, portal denied) holding immutable
  policy versions: monotonically increasing `version` per org, `status`
  (`draft` / `active` / `superseded`), pricing `mode` (`markup` or
  `targetMargin`), `markupPct` / `targetMarginPct`, `overheadPct`,
  `effectiveFrom`, `createdByUserId`, timestamps, and a supersedes link.
  At most one `active` version per org (partial unique index). Versions are
  never edited in place: changing policy creates a new version; rollback
  re-activates a prior version's values as a new version (history is
  append-only, never rewritten).
- Audit: every create/activate/supersede/rollback writes an append-only
  audit row (actor, org, from/to version, values) in the same transaction,
  following the existing audit patterns; no audit row, no activation.
- Permissions: owner/admin may create, activate, and roll back; other
  authenticated org members may read the active policy (it is shown as the
  prompt suggestion); technician and portal identities get no write path and
  no policy-management surface. No new role or permission key in v1 —
  explicit owner/admin checks at route and service layer, matching S077.
- Precedence (highest first): (1) explicit estimate pricing set by the
  author via `setPricingMode`; (2) the active policy, offered as the
  one-tap prompt suggestion in place of the legacy
  `defaultMarkupPercent` (which remains the fallback suggestion when no
  active policy exists, so existing orgs see no behavior change);
  (3) the Dec 11 default: fresh estimates start at 0% markup.
- No automatic application, ever: activating or rolling back a policy
  mutates no estimate, proposal, or invoice — existing or future. A policy
  reaches an estimate only when the author explicitly applies it to a
  draft estimate (the existing prompt tap, extended to carry overhead and
  mode), which flows through `setPricingMode`/`recalculate()` unchanged.
  Finalized estimates and everything downstream are untouched.
- Historical snapshot: applying a policy to a draft estimate records the
  applied policy version id plus the applied values on the estimate
  (additive nullable columns), so a later policy change never rewrites what
  an estimate was priced under, and the applied provenance survives
  finalization. Estimates priced manually record no policy (null), exactly
  as today.
- Effective dates: `effectiveFrom` gates which version is the active
  suggestion; a future-dated activation does not displace the current
  active version until its date, and the resolution rule is deterministic
  and unit-tested (latest `effectiveFrom` not in the future wins; ties
  break by version).
- Preview integration: the pricing preview calculator may seed its inputs
  from the active policy (read-only convenience); preview remains
  calculation-only and persists nothing.
- Validation bounds mirror existing pricing rules: negative markup/margin/
  overhead rejected (400), target margin below 100%, percentages stored
  `Decimal(5,2)` like the existing estimate/org fields; invalid stored
  values are treated as unset at apply time, never silently clamped into a
  price.
- Retained synthetic staging evidence (bounded `s081` Beta Evidence
  scenario, Phase 12 pattern) is required before DONE: create/activate,
  one-active invariant, prompt suggestion source switches from legacy
  default to policy, explicit apply to a draft with snapshot recorded,
  policy change leaves existing draft/finalized estimates byte-identical,
  rollback restores prior values as a new version, effective-date
  resolution, technician/foreign/unauthenticated denial, audit rows
  present. Legs that cannot be seeded or observed over HTTP are recorded
  verbatim as gap records with same-SHA test proof, per the S068/S069/S077
  precedent — never silently dropped.

## Founder-decision boundary

NO for the bounded slice above (decided by Forge recommendation under the
Dec 7 rule): the slice preserves Billy's Dec 11 decision exactly — fresh
estimates still start at 0%, nothing auto-applies, the policy is only a
governed, versioned source for the suggestion the author may tap. Tax is
excluded (jurisdiction-specific; `Estimate.taxPct` unchanged). No new
vendor, spend, role, or permission key.

Stop for founder review (YES) before any of: auto-applying policy to new
or existing estimates or changing the 0% fresh-estimate start; tax policy;
per-customer, per-trade, or per-division policy tiers; price floors,
discount-approval thresholds, or margin guardrails that block or warn on
author pricing; Athena reading or applying policy autonomously; backfilling
policy snapshots onto historical estimates; exposing policy values to the
customer portal. The production migration environment approval click
remains Billy's.

## Forbidden in S081

Automatic repricing of any existing estimate/proposal/invoice; silent
seeding of fresh-estimate markup; tax-rate policy; supplier price
promotion or Costbook material-cost changes (S082+ owns supplier evidence);
Athena auto-pricing; portal exposure of policy; deleting or rewriting
policy history; production data or real-customer records as evidence;
secret creation/rotation/placement.

## Required implementation validation

Focused service/route tests (one-active invariant, version monotonicity,
effective-date resolution, precedence incl. legacy fallback, apply-only-on-
explicit-action, snapshot recording, rollback-as-new-version, bounds
rejection, owner/admin vs member vs technician vs foreign vs
unauthenticated); disposable-PostgreSQL integration for the new table
(forced RLS same-org/cross-org, append-only audit, policy-matrix entries)
and migration rehearsal before staging apply; estimate-engine regression
(Dec 11 prompt behavior unchanged when no policy exists);
`cd app && npm test && npm run test:integration && npm run lint && npm run build`;
`cd web && npm test && npm run lint && npm run build`;
`npm run docs:check -- --base origin/main`; `npm run pr:test`;
`npm run docs:test`; `git diff --check`;
`node scripts/sprint-state-check.mjs`. ADR-009 record required in the
implementation PR (migration, RLS, auth/RBAC surface, production
deployment), citing the 2026-11-21 blanket authorization and 2026-11-26
permanent extension.
