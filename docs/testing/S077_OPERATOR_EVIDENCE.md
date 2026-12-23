# S077 — Retry and dead-letter operator controls evidence contract

Scenario: `s077` in `.github/workflows/beta-evidence.yml`, capture module
`app/scripts/beta-evidence/s077-operator-evidence.mjs`, pure contract
`app/scripts/beta-evidence/lib/s077-operations.mjs` (unit-tested in
`lib/s077-operations.test.mjs`, including a drift guard against
`app/modules/operations/types.ts`). Canonical capture runs unchanged; the
bounded module runs after the tenant-isolation probe. S077 flips to DONE
only on a retained `mode=full` PASS at the exact staging SHA containing
the operator controls (`docs/architecture/S077_RETRY_DEAD_LETTER_OPERATOR_CONTROLS_PLAN.md`),
weighed together with the gap records below.

## Fixtures (no new secrets)

- Smoke owner (synthetic TEST Org when `use_test_org=true`), pinned
  `smoke_org_id`; the existing S056 technician fixture (low-role denial
  and the password-reset invisibility probe) and the existing
  foreign-owner fixture (cross-tenant denial). No new fixture secret.
- Staging target only, exact SHA correlation forced. Operator mutations
  must be enabled on the staging API
  (`OPERATOR_CONTROLS_MUTATIONS_ENABLED=true`) after staging promotion
  and migration apply; a flag-off target fails closed with that exact
  blocker. Production enablement is a separate deliberate step after
  staging PASS.
- Seeded records are synthetic only: a team invite and a customer-portal
  access email to run-unique `example.invalid` recipients, plus the
  portal customer. Issuance bearer tokens returned by those endpoints
  are discarded unrecorded; no recipient, token, sealed payload, or
  dead-letter payload snapshot reaches the report.

## Assertions (all must pass; skip is never pass)

1. Resolved target is the canonical staging web alias; owner, technician,
   and foreign-owner identities verified via authenticated Settings
   (roles + pinned orgs); `GET /operations/status` reports mutations
   enabled.
2. Seeded invite (`team_invite`) and portal (`customer_portal_access`)
   rows appear settled in the operator email list.
3. All four inspect lists (email outbox, Athena deliveries, Athena dead
   letters, job runs) carry the exact redacted row contract: no
   recipient/token/sealed/payload/dedupe/digest key, no email-shaped
   value, none of the seeded/fixture addresses; email kinds are
   invite/portal only and terminal rows carry the re-issuance
   prior-link-revocation warning; dead-letter list rows carry no
   payload snapshot.
4. A password-reset request for the synthetic technician fixture adds no
   row to the operator list and no `password_reset` kind ever appears
   (reset rows are org-less and invisible).
5. Email mutation legs over the real seeded state: a pending row is
   dispatch-now'd under concurrent duplicate click (at most one provider
   send; terminal afterwards refuses re-dispatch 409); a terminal row
   is mark-reviewed (repeat is idempotent `alreadyReviewed`), shows
   `reviewed` in the list, and dispatch-now on it is refused 409 with
   status/attempts unchanged (never resent). At least one email
   mutation leg must be exercised.
6. Athena: when an unresolved dead letter exists, detail inspect is
   audited server-side (snapshot discarded unrecorded), guarded replay
   succeeds once, a second replay is refused 409, dispatch-now runs,
   and the dead letter shows `resolution=replayed` with the replay
   delivery id. Dispatch-now is exercised either way.
7. Supplier re-run returns its summary; when env-configured targets
   exist for the TEST Org, a new `background_job_runs` ledger row
   appears (any recorded status, including `skipped_unconfigured`).
8. Technician is refused 403 on status, all four lists, and a mutation;
   the foreign owner sees none of the seeded rows and gets 404 on
   dispatch-now/mark-reviewed against a seeded id; unauthenticated
   status probe is 401.
9. `/athena/operations` renders at 1440/1024/768/390 with the Email
   outbox, Athena dead letters, and Scheduled job runs sections
   (screenshots `09n-s077-operations`).

## Gap records (recorded verbatim, never asserted around)

Legs that cannot be seeded or observed over HTTP are recorded in the
report's `gaps` with exact codes (`lib/s077-operations.mjs`
`GAP_DETAILS`); the validator fails a report that drops, softens, or
misaligns them with the exercised `legs`:

- `operator-audit-not-http-observable` (always): `operator_action_audit`
  has no read endpoint; only audit-backed proxies (reviewed flag,
  resolution fields, refusal statuses) are asserted. Append-only/RLS
  semantics are proven at the same SHA by
  `app/tests/operations.rls.integration.ts`.
- `flag-off-mutation-404-not-exercised` (always): the flag is enabled
  for the evidence run and cannot be toggled mid-run without an
  environment change; flag-off 404 is proven at the same SHA by
  `app/tests/operations.service.test.ts`.
- `athena-dead-letter-replay-not-exercised`: no unresolved dead letter
  existed and none can be seeded over HTTP (no subscriber is registered;
  S077 registers none); single-flight replay is proven at the same SHA
  by `app/tests/operations.service.test.ts` and
  `app/tests/athena-events.replay.test.ts`.
- `supplier-rerun-no-configured-target`: zero env-configured targets for
  the TEST Org, so no run row (including `skipped_unconfigured`) was
  produced; ledger recording is proven at the same SHA by
  `app/tests/supplier-integration.scheduler.test.ts`.
- `email-pending-dispatch-now-not-exercised` /
  `email-terminal-mark-reviewed-not-exercised`: the seeded rows settled
  into only one state, so the other leg was not exercised; both are
  proven at the same SHA by `app/tests/operations.service.test.ts`.
- `email-single-send-provider-not-proven`: dispatch-now ran but no
  provider send completed exactly once (configuration skipped or
  retry-scheduled); the claim/idempotency seam is proven at the same
  SHA by the operations and S074 outbox tests.

Report: `s077-operator-report.json` (seeded row ids/kinds/statuses,
dispatch/mark-reviewed/replay/rerun summaries, denial probe statuses,
legs, gaps, checks). A PASS must not be read as direct observation of
audit rows, flag-off behavior, or any leg recorded as a gap.

## Dispatch

After the operator-controls implementation and this scenario merge,
staging promotes (migration applied) to a SHA containing both, and
`OPERATOR_CONTROLS_MUTATIONS_ENABLED=true` is set on the staging API
(deployment guard respected):

```bash
gh workflow run beta-evidence.yml --repo 404TradeOS-LLC/TradeOS --ref main \
  -f mode=full -f scenario=s077 -f target_environment=staging \
  -f rc_base_url=<staging web URL> -f expected_sha=<staging SHA> \
  -f smoke_tenant_label='TEST Org — Delete Me' \
  -f smoke_org_id=d86d0874-6ba3-4b06-94b6-bd0ae99fe532 \
  -f use_test_org=true -f require_sha_correlation=true
```

Required fixture secret names (existing only): `TEST_STAGING_EMAIL`,
`TEST_STAGING_PASSWORD`, `BETA_RC_SUPABASE_PROJECT_REF`,
`BETA_RC_S056_TECHNICIAN_EMAIL`, `BETA_RC_S056_TECHNICIAN_PASSWORD`,
`BETA_RC_FOREIGN_OWNER_EMAIL`, `BETA_RC_FOREIGN_OWNER_PASSWORD`,
`BETA_RC_FOREIGN_OWNER_ORG_ID`, and `BETA_RC_FOREIGN_PROJECT_ID` or
`BETA_RC_FOREIGN_CUSTOMER_ID` (canonical isolation stage). Dispatch
sequentially with other scenarios (shared TEST Org mutations from
canonical capture). The scenario consumes an unresolved dead letter if
one exists (replay resolves it), so a rerun may record the Athena gap
instead.
