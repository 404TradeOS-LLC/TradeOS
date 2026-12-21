# S067 — Scheduling calendar and visit continuity evidence contract

Scenario: `s067` in `.github/workflows/beta-evidence.yml`, capture module
`app/scripts/beta-evidence/s067-schedule-visit-evidence.mjs`, shared helpers
`app/scripts/beta-evidence/lib/scenario-session.mjs`. Canonical capture runs
unchanged; the bounded module runs after the tenant-isolation probe.
Certification prerequisite S056 is DONE; S067 flips IN_REVIEW → DONE only on a
retained `mode=full` PASS at the exact staging SHA containing this scenario.

## Fixtures (no new secrets)

- Smoke owner (TEST Org when `use_test_org=true`), pinned `smoke_org_id`.
- Dedicated technician `BETA_RC_S056_TECHNICIAN_EMAIL` / `_PASSWORD` (S056
  dispatch chain reused).
- Foreign job `BETA_RC_FOREIGN_JOB_ID` with foreign-owner positive control.
- Run-scoped synthetic customer/project and three jobs (scheduled Job,
  scheduled sibling, conflict probe) in a conflict-free span inside the
  organization's today, probed through the shipped conflicts endpoint so
  Day-view assertions are relative to the org timezone
  (America/Indianapolis) and do not flake at midnight boundaries. If no
  today span exists the run fails naming that condition; it never silently
  weakens to Week-only.
- Exact SHA correlation is forced for `s067`.

## Assertions (all must pass; skip is never pass)

1. Owner/technician identities verified via authenticated Settings.
2. Canonical conflict rules: overlap preview names the conflicting Job;
   conflicting schedule refused 409 leaving the probe unscheduled;
   conflicting reschedule (move onto the sibling) refused 409 leaving the
   original window intact; accepted reschedule persists exact times.
3. Rescheduled Job renders in Dispatch Day (1440/390) and Dispatch Week at
   1440/1024/768/390 (`s067-dispatch-week`). Uppercase dispatch labels are
   asserted case-insensitively.
4. Project Job "Capture site visit" link forwards `jobId` into intake; the
   linked section names the Job and the capture form carries the hidden
   jobId. Finish Visit persists a Site Visit whose API-read `jobId` equals
   the Job (ids from API responses, never rendered text).
5. Project site-visits history labels the linked Job at 390/768
   (`s067-visit-history`).
6. Project-only intake preserved: no hidden jobId, saved visit `jobId`
   null, history label "Project-only visit".
7. Invalid/foreign Job context warns and stays project-only (no hidden
   jobId forwarded); API visit creation linked to the foreign Job denied.
8. Technician visit creation forbidden (403) even on their own Job.
9. Dispatch queue, Field workspace, and Today refresh consistently after
   capture. Tenant-isolation foreign-job probes + positive control pass.

Report: `s067-schedule-visit-report.json`. No storage state persisted, no
credentials recorded. Missing fixtures are NOT READY, never substituted.

## Dispatch

```bash
gh workflow run beta-evidence.yml --repo 404TradeOS-LLC/TradeOS --ref main \
  -f mode=full -f scenario=s067 -f target_environment=staging \
  -f rc_base_url=<staging web URL> -f expected_sha=<staging SHA> \
  -f smoke_tenant_label='TEST Org — Delete Me' \
  -f smoke_org_id=d86d0874-6ba3-4b06-94b6-bd0ae99fe532 \
  -f use_test_org=true -f require_sha_correlation=true
```

Dispatch sequentially with other scenarios (shared TEST Org mutations).
