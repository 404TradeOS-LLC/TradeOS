---
status: current
owner: platform
last_verified: 2026-12-23
source_of_truth: true
related_docs:
  - docs/SPRINT_BACKLOG.md
  - docs/TRADEOS_BIBLE.md
  - docs/REPOSITORY_GOVERNANCE.md
  - docs/architecture/S038_BACKGROUND_RETRY_SEMANTICS.md
  - docs/architecture/S074_DURABLE_AUTH_PORTAL_EMAIL_DELIVERY_PLAN.md
related_code:
  - app/modules/athena-events
  - app/modules/athena-observability
  - app/modules/email
  - app/modules/supplier-integration
  - app/modules/background
---

# S077 — Retry and Dead-Letter Operator Controls Plan

## Outcome

S077 provides governed visibility and recovery for the existing Athena,
supplier, email, and scheduled-job retry/dead-letter seams: authorized
operators can inspect, replay safely, and audit outcomes without duplicating
side effects or crossing tenants. S074 explicitly deferred this work
("operator replay/inspection controls (S077)" was forbidden in S074).

This promotion is governance-only. It authorizes no implementation, schema,
provider, or environment change by itself; implementation auto-starts from a
fresh worktree of merged main once the promotion PR merges (Dec 20 auto-start
rule).

## Readiness reconciliation (2026-12-23)

- Sole dependency S076 is DONE (retained full non-production `s076` Beta
  Evidence run 51287476172 PASSED on staging `7fb64911`; see the backlog S076
  Evidence field). S077 is the lowest-numbered `PLANNED` sprint with all
  dependencies DONE: S046 depends on BLOCKED S039/S045, S050 on IN_REVIEW
  S048, S070 on IN_REVIEW S061/S063, S078–S080 are BLOCKED, and
  S081/S097/S102 are dependency-eligible but higher-numbered, so under the
  sole-READY invariant they remain PLANNED behind S077 (S081 next in backlog
  order).
- Live overlap rechecked 2026-12-23 on main `3273e704`: the sole open PR is
  #1563 (Athena canonical-frames UI, disjoint scope, owned by the hourly
  queue); no S077 or governance remote branch and no live S077 lane exist.
- Overlap classification: `NEW_WORK_REQUIRED`. The retry/dead-letter seams
  exist and are well-built; the operator controls (inspect / replay / audit)
  do not exist on main for any seam.

## Existing seams (what S077 builds on, not duplicates)

- **Athena events outbox** (`app/modules/athena-events/`): durable events,
  deliveries (`pending|succeeded|failed|dead_letter`), and dead letters with
  payload snapshots; publish dedupe on `(orgId, idempotencyKey)`; bounded
  retry (5 attempts, deterministic backoff) then dead-letter. Replay/inspect
  exist as library functions only (`listDeadLetters`, `replayDeadLetter`,
  `dispatchDue`) with no production caller, no role check beyond org match,
  no claim/lease on dispatch, and no audit rows. The production subscriber
  list is empty, so the pipeline is dark today; the Athena console events
  page shows aggregate metrics only. Dead letters carry no
  resolved/replayed fields.
- **Email outbox (S074)**: durable send intent with claim/lease, bounded
  retry (5 attempts), provider idempotency key, sealed payload wiped on
  terminal states (`sent`/`dead_letter`) by CHECK constraint, and
  redacted failure codes. Reads are impossible under the INSERT-only tenant
  RLS policy except through `tradeos_private` SECURITY DEFINER functions.
  Terminal replay is structurally impossible by design: resending the
  original would require reversing S074's bearer-material decision.
  Password-reset rows are user-scoped with no org; invite/portal rows are
  org-scoped. The #927 delivery journal/webhook remains separate; operator
  replay of webhook events is neither possible (raw payload not stored) nor
  needed (provider retries are already idempotent).
- **Supplier price sync**: env-configured targets only, advisory-lock +
  proposal-only writes with dedupe (naturally idempotent re-runs), ABC
  pricing hard-blocked unattended (user-present only). Retry/failure state
  is logs-only: no sync-run table, outcome discarded after logging, and a
  missing feed config is a silent no-op success. The ABC catalog import has
  its own durable run state in a separate staging database and stays manual.
- **Scheduled jobs**: three daily cron handlers plus the 10-minute email
  dispatch workflow, all behind one shared cron credential with counts-only
  responses and no run ledger. The background retry helper is classification
  only (no loop, claim, or persistence); actual retry is the next tick.
- **RBAC**: roles `owner|admin|dispatcher|technician`, all tenant-scoped,
  forced RLS, no platform/superadmin role and no RLS bypass role. The Athena
  observability precedent is explicit `requireRoles(["owner","admin"])`;
  `requirePermissions` (OR semantics) and `requireOrgAdmin` (admits
  dispatcher) are traps for operator endpoints and must not be used.

## Bounded implementation scope

Principle: org-scoped owner/admin operator controls over the seams that are
durable today; record runs for the seams that are not; replay only where
replay is provably safe; document deliberate non-replay where it is not. No
new vendor or spend, no platform role, no payload retention.

### Inspect

One operator API plus one web page extending the Athena console pattern:
`GET /api/v1/operations/{email-outbox,athena-deliveries,athena-dead-letters,job-runs}`
— org-scoped, `requireRoles(["owner","admin"])`, paginated, redacted fields
only (kind/status/attempts/failure code/timestamps/digests; never sealed
payload, recipient, token, or payload body beyond the existing dead-letter
snapshot policy). Email rows: invite/portal kinds only (org rows);
password-reset rows are excluded (org-less). Athena: row-level delivery and
dead-letter list/detail, replacing the aggregate-only gap.

### Replay (guarded, per seam)

- Email `pending` (including retry-scheduled): "dispatch now" through the
  existing targeted claim seam, reusing the same claim/idempotency guards.
- Email `dead_letter`/`sent`: no resend. "Mark reviewed" plus deep-link
  guidance to the existing re-issuance flows (team invite / portal access),
  with an explicit warning that re-issuance revokes the prior link. This is
  the safe-replay answer for bearer email: replay where safe, audited
  disposition where not. UI copy must not claim consumed/revoked state,
  which the outbox cannot prove (no token-row foreign key).
- Athena dead letter: guarded replay — single active replay per dead letter
  (additive resolution fields below), owner/admin only — then operator
  "dispatch now" for the caller's own org so a replayed row can execute once
  a subscriber exists. Delivery transitions become status-guarded (claim
  semantics: conditional update on status and attempt count) to close the
  double-dispatch hole. S077 registers no subscriber and invents none to
  prove replay; staging evidence uses a test-fixture subscriber, and
  production dispatch remains operator-triggered/dark.
- Supplier sync: "re-run" for env-configured targets of the caller's org
  only, through the existing job (advisory lock + proposal dedupe make it
  idempotent; the ABC user-present block is unchanged, so an operator rerun
  must never become unattended ABC pricing). Davis-Bacon: run recording
  only, no new schedule.
- Scheduled jobs: manual trigger is exactly the dispatch-now/re-run actions
  above (named jobs, same handlers and guards). No arbitrary cron
  invocation, and the shared cron credential is never exposed to operators.

### Run recording

New `background_job_runs` written by the supplier scheduler and Davis-Bacon
sync: org-scoped rows with job name, status
(`running|succeeded|retryable_failure|terminal_failure`), attempt,
correlation id, failure code, counts, started/finished timestamps, and
`triggered_by` (user or cron). Unconfigured targets record a distinct
`skipped_unconfigured` outcome instead of a silent no-op. Email and Athena
seams already persist state; no duplicate ledger for them.

### Audit

New append-only `operator_action_audit` (org, actor user, actor role, seam,
action `inspect|dispatch_now|replay|mark_reviewed|rerun`, target id,
before/after status, outcome, redacted metadata, created-at): forced RLS,
owner/admin SELECT, INSERT via service only, no UPDATE/DELETE. Every
mutation writes one row in the same transaction as the state change where
the seam allows; list reads are not audited, detail views of a dead-letter
snapshot are.

### Schema (additive only, one migration)

`background_job_runs`, `operator_action_audit`; nullable
`resolved_at`/`resolved_by_user_id`/`resolution` (`replayed|dismissed`)/
`replay_delivery_id` on `athena_event_dead_letters`; email read path through
new `tradeos_private` SECURITY DEFINER list/get functions (org filter inside
the function, redacted column list, EXECUTE to the app role only) — no RLS
policy widening on `email_outbox`, no switchable-GUC pattern. CHECK
constraints over free-text statuses, following the email outbox precedent.
No column drops, no payload-retention change, no token-table change. The
definer-function read path is the security-critical piece and is reviewed
like S074's dispatch functions, not like a route.

### Permission model

No new role and no new permission key in v1: explicit
`requireRoles(["owner","admin"])` plus org-from-session, with the service
layer re-checking role (fixing the athena-events org-match-only checks).
Mutation endpoints sit behind a dedicated default-off-until-evidence flag;
read endpoints are not flag-gated, and email/supplier operations are not
hidden behind the Athena observability flag.

## Out of scope

Platform/cross-tenant operator surface; password-reset row visibility or
triggering; terminal email resend or payload retention; webhook
re-ingestion or suppression activation (#927); ABC catalog import UI;
Athena subscriber registration or action-engine reservation release (S087
depends on S077; operator release of stuck reservations is a follow-up once
tool idempotency coverage grows); new schedules or cadence changes;
retention/purge jobs; alerting that pages or notifies real people; secret
creation/rotation/placement; production sends or real-customer data as
evidence.

## Founder-decision boundary

No founder decision is required for the bounded slice above. Decided by
Forge recommendation under the Dec 7 rule, with reasoning recorded in the
promotion PR: replay authority is owner + admin (matches Athena ops and the
alerts RLS; owner-only would strand recovery when Billy is the bottleneck
S077 exists to remove; dispatcher excluded); no cross-tenant/platform
operator in v1 and password-reset rows excluded (org-less; user self-service
reset already exists); terminal email is mark-reviewed plus re-issuance,
never resend (preserves S074's bearer-material decision); no retention purge
in v1 (rows are small, audit value high; deletion stays gated); no new
permission key, vendor, or spend; flag-gated mutations.

Stop for founder review before: cross-tenant operator access, password-reset
row visibility, payload retention or terminal resend, role/permission-model
changes beyond owner/admin gating, paging/notifying real people, or spend.
Hard gates unchanged: the production migration environment approval click
remains Billy's, and any secret creation/placement (none expected) is his.

## Validation and ADR-009

Backend, frontend, and docs are all touched, so the full AGENTS.md matrix
applies: `cd app && npm test && npm run test:integration && npm run lint &&
npm run build`; `cd web && npm test && npm run lint && npm run build`;
`npm run docs:check -- --base origin/main`; `npm run pr:test`;
`npm run docs:test`; `git diff --check`;
`node scripts/sprint-state-check.mjs`.

Focused coverage: operator-API authorization (owner/admin pass,
dispatcher/technician 403, cross-org 404/empty); email definer-function
redaction and dispatch-now single-send under duplicate click; Athena replay
single-flight and guarded-transition concurrency; supplier rerun dedupe;
audit-row completeness; disposable-PostgreSQL integration for the new tables
(forced RLS same-org/cross-org, append-only audit, policy-matrix entries);
fake-provider failure injection reused from the S074 tests;
redaction/credential scan of responses and logs; migration rehearsal on
disposable PostgreSQL before staging apply.

ADR-009 record is required in the implementation PR. Protected categories
hit: migration, RLS plus SECURITY DEFINER read path, auth/RBAC surface (new
operator endpoints), production deployment. Cite the 2026-11-21 blanket
authorization and the 2026-11-26 permanent extension; the staging-apply gate
is agent-clickable once the candidate is verified; the production migration
approval click remains Billy's. PR body uses the repo 11-section template.
No lockfile changes in authored commits; never disable or delete tests to
make CI green.

## Retained-evidence sketch (before DONE)

Staging, synthetic TEST Org, Phase 12 pattern: seed via the existing
issuance paths (invite + portal) with fake-provider failure injection and
dead-letter one row; the operator lists it (redaction-negative: no
recipient/token/payload in response or logs), dispatch-now a pending row
(sent exactly once, provider key stable), and marks the dead letter
reviewed; seed an Athena event with a test-subscriber fixture delivery,
dead-letter it, guarded-replay it (second replay refused), dispatch-now, and
observe exactly one success; supplier rerun against a configured test feed
produces a run row with proposals deduped on the second rerun; a cross-org
operator gets 404/empty on every endpoint; dispatcher/technician get 403;
audit rows exist for each mutation with actor and outcome. No real-customer
data, no production sends.

## Risks

- Athena replay is only meaningful once a subscriber registers (S087
  territory); the readiness contract states production dispatch remains
  operator-triggered/dark.
- The definer-function read path carries the security weight: org filter
  inside the function, redacted column list, EXECUTE grants.
- Implementation plus migration plus evidence is multiple deployments; batch
  per deployment-guard headroom, prep local first, draft PR until the merge
  window.
- `email_outbox` has no token foreign key, so mark-reviewed guidance cannot
  prove consumed/revoked state and must not claim it. Joining via the
  dedupe-key digest is auth-sensitive and deferred, not v1.
