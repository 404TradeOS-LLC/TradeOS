# S063 — CRM lead/proposal-pipeline workspace evidence contract

Scenario: `s063` in `.github/workflows/beta-evidence.yml`, capture module
`app/scripts/beta-evidence/s063-crm-evidence.mjs`, shared helpers
`app/scripts/beta-evidence/lib/scenario-session.mjs`. Canonical capture
runs unchanged; the bounded module runs after the tenant-isolation probe.
Certification prerequisites S052 and S054 are DONE; S063 flips
IN_REVIEW → DONE only on a retained `mode=full` PASS at the exact staging
SHA containing this scenario. This is the first of the three to dispatch.

## Fixtures (no new secrets)

- Smoke owner (TEST Org when `use_test_org=true`), pinned `smoke_org_id`.
- Foreign project `BETA_RC_FOREIGN_PROJECT_ID` with foreign-owner positive
  control (`BETA_RC_FOREIGN_OWNER_EMAIL` / `_PASSWORD` / `_ORG_ID`).
- Run-scoped synthetics seeded in-scenario: seven Lead projects (past the
  five-per-lane desktop slice), assigned + unassigned follow-up tasks,
  a sent-proposal project, and an accepted-proposal awarded project.
- Exact SHA correlation is forced for `s063`.

## Assertions (all must pass; skip is never pass)

1. Owner identity verified via authenticated Settings (role + pinned org).
2. Overview at 1440/1024/768/390 (`s063-crm-overview`): follow-ups,
   customers, proposal pipeline with all five lanes. Section eyebrows
   are CSS-uppercased in innerText and asserted case-insensitively.
3. Follow-up ownership disclosed: `Assigned to <name>` and `Unassigned`.
4. Recent customer reachable by exact href (names repeat across lanes,
   follow-ups, and the hidden responsive duplicate; locators are
   exact-href and visibility-filtered).
5. Sent proposal renders in Proposal Sent with the whole-dollar CRM
   amount (`maximumFractionDigits: 0`), never the cent-exact API amount.
6. Loaded records reachable past five: desktop Show-more expansion
   (`s063-crm-pipeline-expanded`) and mobile Lead lane disclosure
   (`s063-crm-mobile-pipeline`) each expose all seven seeded Lead cards
   exactly once.
7. Accepted proposal awards the Project at the API and the CRM
   "Open awarded Project" link lands on `/projects/<id>`.
8. Refresh preserves the overview and seeded records.
9. Foreign project fixture existence proven in a distinct tenant, then
   denied (403/404) for read and follow-up creation; tenant-isolation
   probes deny foreign customer/project.

Report: `s063-crm-report.json` (masked identity, synthetic record ids,
boolean checks, screenshots). No storage state persisted, no credentials
recorded. Missing fixtures are NOT READY, never substituted.

## Dispatch (sequential TEST Org use)

```bash
gh workflow run beta-evidence.yml --repo 404TradeOS-LLC/TradeOS --ref main \
  -f mode=full -f scenario=s063 -f target_environment=staging \
  -f rc_base_url=<staging web URL> -f expected_sha=<staging SHA> \
  -f smoke_tenant_label='TEST Org — Delete Me' \
  -f smoke_org_id=d86d0874-6ba3-4b06-94b6-bd0ae99fe532 \
  -f use_test_org=true -f require_sha_correlation=true
```
