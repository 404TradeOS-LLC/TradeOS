# S066 — Mobile job action workspace evidence contract

Scenario: `s066` in `.github/workflows/beta-evidence.yml`, capture module
`app/scripts/beta-evidence/s066-field-workspace-evidence.mjs`, shared helpers
`app/scripts/beta-evidence/lib/scenario-session.mjs`. Canonical capture runs
unchanged; the bounded module runs after the tenant-isolation probe.
Certification prerequisite S057 is DONE; S066 flips IN_REVIEW → DONE only on a
retained `mode=full` PASS at the exact staging SHA containing this scenario.

## Fixtures (no new secrets)

- Smoke owner (TEST Org when `use_test_org=true`), pinned `smoke_org_id`.
- Dedicated technician `BETA_RC_S056_TECHNICIAN_EMAIL` / `_PASSWORD`, active
  assignable technician member of the smoke org (reused from S056/S057).
- Foreign job `BETA_RC_FOREIGN_JOB_ID` with foreign-owner positive control
  (`BETA_RC_FOREIGN_OWNER_EMAIL` / `_PASSWORD` / `_ORG_ID`).
- Run-scoped synthetic customer/project/jobs created in-scenario: assigned +
  dispatched job, unassigned sibling, assigned-then-archived sibling.
- Exact SHA correlation is forced for `s066`.

## Assertions (all must pass; skip is never pass)

1. Owner and technician identities verified via authenticated Settings
   (role + pinned org id; technician user id matches the assignable member).
2. Technician Project Job row links to `/field?job=<id>` at 390 and 768
   (exact-href locator counted before click, labelled "Open field job"),
   landing on the selected Field job (`s066-project-job-row` screenshots).
3. Compact context at 1440/1024/768/390: title, customer, project, service
   address, briefing, field note, and next action (`s066-field-workspace`).
   CSS-uppercased labels are asserted case-insensitively against innerText.
4. Single state-aware next action from dispatched: exactly one
   "Start travel"; Arrived/Pause/Resume/Complete absent.
5. Refresh preserves the explicit selection.
6. Repeated `job` parameters normalize to the first value in both orders.
7. Unassigned job hidden in Field and denied (403/404) for read and
   start-travel; foreign job hidden and denied for technician and owner.
8. Archived assigned job renders the archived refusal, offers no action,
   refuses start-travel, and has no Project field link.
9. Tenant-isolation probes deny foreign customer/project, foreign job,
   schedule, assignment, field action, and note, with the foreign-job
   positive control proving fixture existence in a distinct tenant.

Report: `s066-field-workspace-report.json` (masked identities, synthetic
record ids, window, boolean checks, screenshots). No storage state persisted,
no credentials recorded. Missing fixtures are NOT READY, never substituted.

## Dispatch

```bash
gh workflow run beta-evidence.yml --repo 404TradeOS-LLC/TradeOS --ref main \
  -f mode=full -f scenario=s066 -f target_environment=staging \
  -f rc_base_url=<staging web URL> -f expected_sha=<staging SHA> \
  -f smoke_tenant_label='TEST Org — Delete Me' \
  -f smoke_org_id=d86d0874-6ba3-4b06-94b6-bd0ae99fe532 \
  -f use_test_org=true -f require_sha_correlation=true
```

Dispatch sequentially with other scenarios (shared TEST Org mutations).
