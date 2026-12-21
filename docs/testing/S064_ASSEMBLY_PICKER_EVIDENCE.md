# S064 — Embedded assembly picker evidence contract

Scenario: `s064` in `.github/workflows/beta-evidence.yml`, capture module
`app/scripts/beta-evidence/s064-assembly-picker-evidence.mjs`, shared helpers
`app/scripts/beta-evidence/lib/scenario-session.mjs`. Canonical capture runs
unchanged; the bounded module runs after the tenant-isolation probe.
Certification prerequisite S053 is DONE; S064 flips IN_REVIEW → DONE only on a
retained `mode=full` PASS at the exact staging SHA containing this scenario.
S064 DONE unblocks S065 (PLANNED, depends on S064).

## Fixtures (no new secrets)

- Smoke owner (TEST Org when `use_test_org=true`), pinned `smoke_org_id`.
- Foreign estimate `BETA_RC_FOREIGN_ESTIMATE_ID` with foreign-owner positive
  control (`BETA_RC_FOREIGN_OWNER_EMAIL` / `_PASSWORD` / `_ORG_ID`).
- Installed assembly verified in-scenario: an org assembly with positive
  resolved unit cost and at least one component. When none is usable, one is
  seeded through the shipped assembly contract from an existing org Costbook
  item; when neither exists the run fails NOT READY naming the fixture.
  Catalog state is never assumed.
- Setup-required starter template whose code is not installed, so the picker
  surfaces it as a starter assembly.
- Run-scoped synthetic customer/project/draft estimate.
- Exact SHA correlation is forced for `s064`. The Preview-only
  `assembly-catalog-browser-evidence.yml` lane is not an S064 vehicle.

## Assertions (all must pass; skip is never pass)

1. Owner identity verified via authenticated Settings (role + pinned org).
2. Builder Items stage: "Add assembly" search by assembly code finds the
   installed option (scoped option locator counted before click) without
   leaving the estimate.
3. Preview resolves cent-exact unit cost (builder Intl formatter), resolved
   component count, quantity-scaled estimated cost, and provenance copy.
   Amounts are asserted API-side numerically, never copied from API values
   into whole-dollar text expectations.
4. Review-first: search/preview/quantity write nothing (estimate still has
   zero lines) before the explicit Add.
5. Explicit Add persists one line with `assemblyId` provenance, quantity 3,
   and cent-exact unit/line costs matching the preview; estimate total
   refreshes upward.
6. Reload persistence at 1440/1024/768/390 (`s064-line-reloaded`); Price
   stage provenance disclosure counts `1 assembly`.
7. Starter assembly is guided, not priced: "Starter assembly", setup-required
   mapping copy, disabled "Setup required" action, and no estimate write
   (`s064-starter-setup` at 390).
8. Foreign estimate positive-control verified in a distinct tenant, denied
   for read (isolation probe) and for an assembly line write (403/404).

Report: `s064-assembly-picker-report.json` (fixture provenance incl. whether
the assembly was seeded in-scenario). No storage state persisted, no
credentials recorded.

## Dispatch

```bash
gh workflow run beta-evidence.yml --repo 404TradeOS-LLC/TradeOS --ref main \
  -f mode=full -f scenario=s064 -f target_environment=staging \
  -f rc_base_url=<staging web URL> -f expected_sha=<staging SHA> \
  -f smoke_tenant_label='TEST Org — Delete Me' \
  -f smoke_org_id=d86d0874-6ba3-4b06-94b6-bd0ae99fe532 \
  -f use_test_org=true -f require_sha_correlation=true
```

Dispatch sequentially with other scenarios (shared TEST Org mutations).
