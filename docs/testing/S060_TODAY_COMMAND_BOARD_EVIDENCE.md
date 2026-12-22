# S060 — Today command board live-data evidence contract

Scenario: `s060` in `.github/workflows/beta-evidence.yml`, capture module
`app/scripts/beta-evidence/s060-today-evidence.mjs`, shared helpers
`app/scripts/beta-evidence/lib/scenario-session.mjs`, pure count/date
helpers `app/scripts/beta-evidence/lib/s060-today.mjs`. Canonical capture
runs unchanged; the bounded module runs after the tenant-isolation probe.
Dependencies S051, S052, S056, and S058 are DONE; S060 stays READY /
IN_REVIEW until a retained `mode=full` PASS at the exact staging SHA
containing this scenario. Plan:
`docs/architecture/S060_TODAY_COMMAND_BOARD_CERTIFICATION_PLAN.md`.

## Fixtures (no new secrets)

- Smoke owner (TEST Org when `use_test_org=true`), pinned `smoke_org_id`.
- Dedicated technician `BETA_RC_S056_TECHNICIAN_EMAIL` / `_PASSWORD` (S056
  dispatch chain reused).
- Foreign job `BETA_RC_FOREIGN_JOB_ID` with foreign-owner positive control.
- Run-unique synthetic customer/project, today Job (conflict-free span
  inside the organization today, technician assigned), upcoming Job,
  due-today/overdue/blocked tasks, finalized estimate + just-sent
  proposal, draft estimate, and a sent past-due invoice — all seeded
  through shipped contracts with run-scoped names so repeated runs in
  the shared TEST Org cannot collide.
- Exact SHA correlation is forced for `s060`.

## Assertions (all must pass; skip is never pass)

1. Owner/technician identities verified via authenticated Settings.
2. Baseline Today stats captured before seeding; after seeding, Active
   jobs equals the dispatch-summary source with the exact +2 seeded
   delta, Tasks due today +1 and Needs you +3 (overdue task, blocked
   task, overdue invoice), +4 once the seeded today Job's scheduled
   start has passed and it adds its overdue-work attention row
   (proven run 51029851349) — or the unavailable marker `—` with a source
   notice when a queue cap makes the total unknowable. A partial count
   presented as a total fails.
3. Today board renders its stat labels at 1440/1024/768/390
   (`s060-today-board`), and the full Today's Work surface
   (`/dashboard/work`) renders the seeded Job and due-today task at the
   same widths — the overview preview slices Today's Work to six
   start-sorted rows (tasks last), so neither record is guaranteed a
   preview row in a busy org by design (task proven run 51017430544;
   job rank is not fixture-controlled); Continue working carries the
   draft estimate; Coming up carries the upcoming Job; the just-sent
   proposal is not mislabelled stale on the overview.
4. Needs You (1440/390, `s060-needs-you`) labels the overdue/blocked
   tasks and the overdue invoice with its cent-exact balance, labels
   the recent proposal `Unsigned`, and its queue summary is truthful
   (exact total, `loaded`, or `Unavailable` — never fabricated).
5. Empty/filter state: a search scope with no seeded work renders
   "No items match these filters." with a working clear action.
6. Canonical destinations: Job → dispatch queue by job number, task →
   project tasks tab, invoice → invoice record-payment anchor landing
   on the seeded invoice/amount, estimate → estimate workspace,
   proposal → proposal workspace.
7. Mutation refresh: completing the overdue task and voiding the
   invoice each remove their Needs You row on reload — no stale counts
   or rows.
8. Technician field presentation (390, `s060-technician-today`):
   Field crew / My active jobs, assigned Job and linked task present,
   commercial queues absent with the restricted notice rendered.
9. Foreign job absent from Today markup and API-denied; tenant-isolation
   foreign-job probes + positive control pass.
10. Restricted source labelling renders in the capabilities disclosure.

## Recorded exact gaps (in the report, never asserted around)

- Independent source failure: Today source reads are server-side
  (`loadTodayData`), so a single-source outage cannot be induced from
  the browser against staging synthetics. The shipped
  restricted/unavailable labelling is asserted; building new
  degradation policy is a founder decision per the plan.
- Stale-proposal positive: stale means sent 14+ days ago, which cannot
  be seeded fresh through shipped contracts. The truthful negative
  (just-sent proposal absent from the overview stale queue, labelled
  `Unsigned` on Needs You) is asserted instead.

Report: `s060-today-report.json`. No storage state persisted, no
credentials recorded. Missing fixtures are NOT READY, never substituted.

## Dispatch (after merge + staging promotion, guard permitting)

```bash
gh workflow run beta-evidence.yml --repo 404TradeOS-LLC/TradeOS --ref main \
  -f mode=full -f scenario=s060 -f target_environment=staging \
  -f rc_base_url=<staging web URL> -f expected_sha=<staging SHA> \
  -f smoke_tenant_label='TEST Org — Delete Me' \
  -f smoke_org_id=d86d0874-6ba3-4b06-94b6-bd0ae99fe532 \
  -f use_test_org=true -f require_sha_correlation=true
```

Dispatch sequentially with other scenarios (shared TEST Org mutations).
