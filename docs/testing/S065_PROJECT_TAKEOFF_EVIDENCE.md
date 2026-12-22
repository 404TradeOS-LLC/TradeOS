# S065 — Project planning and quantity-takeoff evidence contract

Scenario: `s065` in `.github/workflows/beta-evidence.yml`, capture module
`app/scripts/beta-evidence/s065-takeoff-evidence.mjs`, shared helpers
`app/scripts/beta-evidence/lib/scenario-session.mjs`, foreign-project
positive control `app/scripts/beta-evidence/lib/foreign-project.mjs`.
Canonical capture runs unchanged; the bounded module runs after the
tenant-isolation probe. Certification prerequisite S053 is DONE and
dependency S064 is DONE; S065 flips to DONE only on a retained
`mode=full` PASS at the exact staging SHA containing this scenario and
the takeoff MVP.

## Fixtures (no new secrets)

- Smoke owner (TEST Org when `use_test_org=true`), pinned `smoke_org_id`.
- S056 technician fixture (`BETA_RC_S056_TECHNICIAN_EMAIL` / `_PASSWORD`):
  active assignable technician member of the smoke org (`crm.read`
  without `crm.write`).
- Foreign project `BETA_RC_FOREIGN_PROJECT_ID` with foreign-owner
  positive control (`BETA_RC_FOREIGN_OWNER_EMAIL` / `_PASSWORD` /
  `_ORG_ID`).
- Run-scoped SF assembly seeded in-scenario through the shipped assembly
  contract from an existing org Costbook item (S064 pattern), verified
  to resolve a positive unit cost; when no Costbook item exists the run
  fails NOT READY naming the fixture. Catalog state is never assumed.
- Run-scoped synthetic customer/project/draft estimate, plus a second
  synthetic project for the calculation probes.
- Exact SHA correlation is forced for `s065`.

## Assertions (all must pass; skip is never pass)

1. Owner and technician identities verified via authenticated Settings
   (role + pinned org; technician resolved as the assignable fixture).
2. Takeoff created through the project panel UI: name, one mapped area
   line (12 ft × 10 ft × 2) and one unmapped linear line (18 ft × 3
   runs); renders revision 1 · draft with review-first copy
   (`s065-takeoff-created` at 1440).
3. Server-recomputed quantities: stored lines carry quantity, unit,
   formula, and entered inputs exactly as derived server-side
   (240 SF `12 ft × 10 ft × 2 = 240 SF`; 54 LF `18 ft × 3 runs = 54 LF`).
4. Client-supplied quantity/formula are ignored (forged 9999 stores the
   recomputed 20 SF); invalid dimensions are refused 400 with no write.
5. Draft apply is refused 409 and writes no estimate line.
6. Panel edit (width 10 → 11) appends revision 2 (264 SF), returns the
   takeoff to draft, and retains revision 1 byte-identical
   ("Prior revisions retained: r1").
7. Explicit Mark reviewed + Apply to estimate through the panel adds
   exactly one estimate line through the Estimate Engine: quantity 264,
   `assemblyId` provenance, cent-exact unit/line costs matching the
   assembly unit cost, and `sourceKey`
   `takeoff:<takeoffId>:r2:<lineKey>`; the application record carries
   the same provenance. The unmapped linear line is never written.
8. Repeat application of the same revision returns the recorded
   application with no duplicate estimate line.
9. Reload persistence at 1440/1024/768/390 (`s065-takeoff-reloaded`):
   name, revision 2, 264 SF formula, prior-revision retention, and
   applied-revision copy render after a fresh navigation.
10. Technician writes (create, revision, status, apply) are all refused
    403; the technician panel renders the takeoff read-only with no
    create/review/edit controls (`s065-technician-readonly` at 390).
11. Customer-portal session for the run customer neither renders the
    takeoff nor reaches the staff takeoff API (401/403/404).
12. Foreign project positive-control verified in a distinct tenant;
    takeoff list/create on the foreign project and foreign-owner read
    of the smoke takeoff are denied 403/404.

Report: `s065-takeoff-report.json` (fixture provenance incl. the seeded
assembly). No storage state persisted, no credentials or portal tokens
recorded.

## Dispatch

```bash
gh workflow run beta-evidence.yml --repo 404TradeOS-LLC/TradeOS --ref main \
  -f mode=full -f scenario=s065 -f target_environment=staging \
  -f rc_base_url=<staging web URL> -f expected_sha=<staging SHA> \
  -f smoke_tenant_label='TEST Org — Delete Me' \
  -f smoke_org_id=d86d0874-6ba3-4b06-94b6-bd0ae99fe532 \
  -f use_test_org=true -f require_sha_correlation=true
```

Dispatch sequentially with other scenarios (shared TEST Org mutations).
