# ABC shared-catalog Phase 2 — full-import evidence

**Issue:** [#735](https://github.com/404TradeOS-LLC/TradeOS/issues/735) (repo `404TradeOS-LLC/TradeOS`)
**Date:** 2026-12-01
**Status:** Phase 2 acceptance MET — full import + second-run 0/0. Evidence recorded here from the live workflow run; nothing in this document changes code, schema, or configuration.

## The run

[Run 46555597915](https://github.com/404TradeOS-LLC/TradeOS/actions/runs/46555597915) (`abc-sandbox-catalog-import.yml`, workflow_dispatch), head `a65485b7`, dispatched 2026-12-01 01:43:27Z, completed 2026-12-01 05:21:05Z (~3 h 38 m), conclusion **success**. Single job, "ABC sandbox catalog import (disposable DB)" — success.

Inputs (as dispatched; GitHub does not expose `workflow_dispatch` inputs on the run object):

| Input | Value |
|---|---|
| confirmation | IMPORT_ABC_SANDBOX_CATALOG |
| dry_run | false |
| max_pages | 3 |
| resume_to_completion | true |
| second_run | true |
| db_capacity_bytes | 10737418240 |

## The numbers

| Field | Result |
|---|---|
| Provider total items / pages | 258,494 / 259 |
| Bounded write (checkpoint 3) | 3,000 items seen; resume run `8e91cb0c-a5b4-41a7-a1c3-ebfcd430ce9b` |
| Resume to completion | Page 259/259 committed; **258,491 items seen** |
| Items added / updated (resume) | 258,491 / 0 |
| Provider drift | **3** (258,494 − 258,491) |
| Second identical run | **0 adds / 0 updates** |

All figures read from the run's job log, not from a summary alone. The resume step logged `Resume completed run 8e91cb0c-a5b4-41a7-a1c3-ebfcd430ce9b: 258491 items seen` and `| Items added / updated | 258491 / 0 |`.

## Drift tolerance applied

The 3-item shortfall is the documented provider drift Billy accepted 2026-11-30 (PR #1193, `ABC_CATALOG_DOCUMENTED_PROVIDER_DRIFT_ITEMS = 3`). The workflow's reconciliation rule accepts a succeeded import iff drift is 0, or 0 < drift ≤ 3 and drift equals `providerDriftItems`. Drift here is exactly 3, so the import reconciles. This is a final-page-only tolerance: anything larger, or a shortfall on any other page, still fails the run.

## Resume proof

The run is bounded to 3 pages per write (`max_pages=3`), so it stops at checkpoint 3 by design and is resumed with `--resume <run-id>` in the same job. The bounded step stopped after 3 pages with 3,000 items seen and recorded resume run `8e91cb0c-a5b4-41a7-a1c3-ebfcd430ce9b`; the resume step then committed all 259 pages and 258,491 items. Resume is not a rerun: it continues the same import run from its checkpoint.

## Second-run proof

The second identical run is a separate step whose gate throws unless the CLI exits 0, the report status is `succeeded`, items added is 0, items updated is 0, items deactivated is 0, and the drift rule passes. The job concluded success, so the gate passed: the catalog is stable across two identical imports, with nothing left to add, update, or deactivate.

## What this supersedes

This was the sixth full-import attempt. The five prior failures, in order:

1. Run 46478347416 — opaque `catalog_import_failed`, no report (importer swallowed the cause; fixed by #1196, error logging).
2. Run 46487898569 — same opaque failure (ran before the logging fix existed).
3. Run 46499886501 — hierarchy seed page 117, 2 × 120 s timeouts exhausted (fixed by #1198, seed budget 3 × 180 s = 540 s/page).
4. Run 46520022960 — HTTP 401 at seed page 134/182 (fixed by #1199, drop token + re-mint once + retry once on 401).
5. Run 46540440013 — HTTP 401 again at seed page 150/182, the furthest yet. The diagnosis (2026-11-30 ~19:40 EST) concluded the token in hand was fresh, so this was not expiry, and a two-page probe (run 46546872099) then failed with `provider_denied` ~6 s into its first read — read at the time as a provider-side denial of this app.

That denial diagnosis is superseded: it was transient. The scheduled re-probe (run 46555344176, 2026-11-30 ~20:41 EST) succeeded in ~62 s, and run 46555597915 then completed all 182 seed pages and all 259 item pages without a single 401 — the #1199 refresh path was never exercised by a denial this run. No code change was made for the denial itself, and none is owed for it.

Posted to #735 as https://github.com/404TradeOS-LLC/TradeOS/issues/735#issuecomment-7302094306 (2026-12-01T05:44:52Z).

## What remains

- **Phase 2 is done as evidence.** This document is the record; the import's acceptance (full import + second-run 0/0) is met.
- **Phase 3 (daily delta sync) stays gated on two owner-side items:** Billy placing the ABC sandbox credentials in the `staging` GitHub environment (owner-only — agents never handle those credentials), and Supabase headroom numbers posted on #735.
- **This run wrote to a disposable database** (the workflow job name says so). It proves the importer end to end against the sandbox; it does not by itself populate staging or production. Staging population is Phase 3 work, after the credential gate above.
- **#711 stays open separately:** SKU 654210 still returns "Call for pricing" in the sandbox; Penny Simpson's follow-up reply is still awaited. Nothing in this import changes that — the catalog import and the pricing lane are different surfaces.

## Checks and limitations

- Evidence is the workflow run log (job steps, report tables, gate logic) plus the #735 comment. No staging database was listed or written by this run; the `abc_catalog_*` tables were never listed directly in staging (the migration ledger was verified 91/0 earlier — that is a different check).
- The second-run 0/0 gate is enforced by the workflow step itself (it throws on any non-zero count), and the job's success conclusion is the passing evidence; the step's own summary table is the corroborating record.
- The provider-denial diagnosis being superseded rests on two observations (re-probe success + a full run with no 401), not on a provider-side explanation — ABC never confirmed why the ~00:39Z denial happened. If a future run fails with a 401/provider denial again, re-probe first; do not blind-rerun.
- `callWithAuth` still logs nothing about which refresh leg fails (the recommended follow-up from the 2026-11-30 diagnosis). It did not matter for this run, and it remains the known gap for diagnosing the next 401, if one ever occurs.

## Capacity guard for future runs

Use the destination's verified capacity, in bytes, for `--db-capacity-bytes`
(`ABC_CATALOG_DB_CAPACITY_BYTES`). The default reserve is 256 MiB.
`--db-min-free-bytes` (`ABC_CATALOG_DB_MIN_FREE_BYTES`) can override that
reserve but cannot lower it below 128 MiB. The importer checks the reserve
at startup and before every hierarchy and item batch. A mid-run capacity
pause is partial, never a successful sync. After freeing space, resume
against the same persistent database and run ID. Already committed item
pages are not replayed; the hierarchy prepass remains idempotent and
restarts from its first page.

This is a batch-boundary safeguard, not a guarantee that provider quotas
are available or that one batch cannot outgrow the reserve. Verify the
provider's actual storage and query limits, including other databases if
the quota is shared. The disposable GitHub job is not a persistent target.
