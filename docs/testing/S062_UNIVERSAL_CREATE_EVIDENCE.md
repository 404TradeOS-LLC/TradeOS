# S062 — Universal Create continuity evidence contract

Scenario: `s062` in `.github/workflows/beta-evidence.yml`, capture module
`app/scripts/beta-evidence/s062-universal-create-evidence.mjs`, shared
helpers `app/scripts/beta-evidence/lib/scenario-session.mjs`. Canonical
capture runs unchanged; the bounded module runs after the
tenant-isolation probe. Certification prerequisites S052, S056, and S058
are DONE; S062 flips IN_REVIEW → DONE only on its own retained
`mode=full` PASS at the exact staging SHA containing this scenario.
Dispatch order: `s063` first, then `s062`, then `s061`.

## Fixtures (no new secrets)

- Smoke owner (TEST Org when `use_test_org=true`), pinned `smoke_org_id`.
- Dedicated technician `BETA_RC_S056_TECHNICIAN_EMAIL` / `_PASSWORD`
  (reused from S056) for the wrong-role negative.
- Foreign project `BETA_RC_FOREIGN_PROJECT_ID` with foreign-owner
  positive control (`BETA_RC_FOREIGN_OWNER_EMAIL` / `_PASSWORD` / `_ORG_ID`).
- Run-scoped synthetic context customer/project; Estimate, Customer, and
  Job flows create their own run-scoped records through the shipped UI.
- Exact SHA correlation is forced for `s062`.

## Assertions (all must pass; skip is never pass)

1. Owner and technician identities verified via authenticated Settings.
2. Create menu from Today: Estimate first and scope-led; exact
   context-free hrefs for Estimate/Job/Customer/Invoice/Task/Change
   Order/Schedule; Athena entry present with page context or absent
   consistently with its capability gate. Menu captured at
   1440/1024/768/390 (`s062-create-menu`); locators are scoped to the
   Create options nav and counted before clicking (Create labels
   collide across dock, sheet, and page CTAs).
3. Estimate-from-scope: typed scope carries through Project creation into
   `/projects/<id>/estimates/<id>`; ids read from the redirect URL and
   scope verified at the API.
4. Customer create lands on `/customers/<id>` (never the list), record
   verified at the API, captured at 1440/390
   (`s062-customer-record`), refresh persists.
5. Context-free Job: `intent=job` queue with context row, then intent
   survives Project creation into `/projects/<id>/jobs/new`
   (`s062-job-continuity`).
6. Invoice/Change Order/Task entries land on their intent queues with
   the context Project row pointing at the scoped destination (financial
   mutations not completed; S058 owns invoice proof). Schedule lands on
   Dispatch unscheduled work.
7. Project context: menu hrefs scope to the open Project (Athena carries
   `projectId` when present) and Job lands on the Project Job form.
8. Technician: Create menu exposes no creation workflows (Athena
   advisory excepted) and customer/project creation is refused at the API.
9. Foreign project fixture existence proven in a distinct tenant, then
   denied (403/404); tenant-isolation probes deny foreign
   customer/project.

Report: `s062-universal-create-report.json` (masked identities, synthetic
record ids, boolean checks, screenshots). No storage state persisted, no
credentials recorded. Missing fixtures are NOT READY, never substituted.

## Dispatch (second, after `s063`; sequential TEST Org use)

```bash
gh workflow run beta-evidence.yml --repo 404TradeOS-LLC/TradeOS --ref main \
  -f mode=full -f scenario=s062 -f target_environment=staging \
  -f rc_base_url=<staging web URL> -f expected_sha=<staging SHA> \
  -f smoke_tenant_label='TEST Org — Delete Me' \
  -f smoke_org_id=d86d0874-6ba3-4b06-94b6-bd0ae99fe532 \
  -f use_test_org=true -f require_sha_correlation=true
```
