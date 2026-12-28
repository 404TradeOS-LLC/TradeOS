# S061 — Today page structural completion evidence contract

Scenario: `s061` in `.github/workflows/beta-evidence.yml`, capture module
`app/scripts/beta-evidence/s061-today-evidence.mjs`, shared helpers
`app/scripts/beta-evidence/lib/scenario-session.mjs`. Canonical capture runs
unchanged; the bounded module runs after the tenant-isolation probe.
Certification prerequisite S060 is DONE (2026-12-22); S061 flips
IN_REVIEW → DONE only on its own retained `mode=full` PASS at the exact
staging SHA containing this scenario. Dispatch order: `s063` first, then
`s062`, then `s061`.

## Fixtures (no new secrets)

- Smoke owner (TEST Org when `use_test_org=true`), pinned `smoke_org_id`.
- Foreign project `BETA_RC_FOREIGN_PROJECT_ID` with foreign-owner positive
  control (`BETA_RC_FOREIGN_OWNER_EMAIL` / `_PASSWORD` / `_ORG_ID`).
- Run-scoped synthetic customer/project seeded in-scenario: job scheduled
  inside the organization day, tomorrow job, overdue task, sent proposal,
  overdue invoice — all seeded relative to the dispatch-summary org day
  boundary, never the runner clock.
- Exact SHA correlation is forced for `s061`.

## Assertions (all must pass; skip is never pass)

1. Owner identity verified via authenticated Settings (role + pinned org).
2. Overview structure at 1440/1024/768/390 (`s061-today-overview`): hero,
   operational indicators, Needs You, Today's Work, Day timeline, Coming
   up, Quick create. CSS-uppercased eyebrows are asserted
   case-insensitively against innerText. The Settings hero-style picker
   (#1574) is per-user localStorage, so the fresh evidence profile
   renders the Plain text default; the asserted hero eyebrow
   ("Your day. Under control.") and toolbar ("Command center") render
   in every hero style, so the assertions are style-invariant.
3. No duplicate regions: each KPI label and structural panel renders
   exactly once; the Needs You queue summary does not leak onto the
   overview.
4. Seeded records reachable: tomorrow job in Coming up, overdue task +
   awaiting-signature proposal + overdue invoice on the full Needs You
   list, today job on Today's Work at 1440/390 (`s061-today-work`).
5. Money shape: the overdue invoice balance renders cent-exact on Today
   (`formatInvoiceCurrency`), asserted with that formatter — not CRM's
   whole-dollar shape.
6. Truthful states: restricted-source diagnostics are disclosed and the
   hero never claims all-clear while seeded attention exists.
7. Refresh preserves the overview and seeded Coming up state.
8. Foreign project fixture existence proven in a distinct tenant, then
   denied (403/404) for read and task list; tenant-isolation probes deny
   foreign customer/project.

Report: `s061-today-report.json` (masked identity, synthetic record ids,
org-day window, boolean checks, screenshots). No storage state persisted,
no credentials recorded. Missing fixtures are NOT READY, never substituted.

## Dispatch (third, after `s063`/`s062`; sequential TEST Org use)

```bash
gh workflow run beta-evidence.yml --repo 404TradeOS-LLC/TradeOS --ref main \
  -f mode=full -f scenario=s061 -f target_environment=staging \
  -f rc_base_url=<staging web URL> -f expected_sha=<staging SHA> \
  -f smoke_tenant_label='TEST Org — Delete Me' \
  -f smoke_org_id=d86d0874-6ba3-4b06-94b6-bd0ae99fe532 \
  -f use_test_org=true -f require_sha_correlation=true
```
