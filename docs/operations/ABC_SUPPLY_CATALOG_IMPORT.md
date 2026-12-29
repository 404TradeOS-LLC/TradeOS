# ABC Shared-Catalog Import — Operator Runbook (issue #735, Phase 2)

How to run, resume, inspect, and recover the ABC Supply sandbox catalog
import. Sandbox only. Nothing in this runbook touches production hosts or
data; production ABC access is separate issue #719.

## What the importer does

`app/scripts/run-abc-catalog-import.ts` (service:
`app/modules/supplier-integration/abcCatalogImport.ts`) pages the full
sandbox catalog at 1000 items/page through `AbcCatalogClient.listRaw`
(the only read path that returns `Inactive` items) and upserts one row per
item number into the shared, org-less `abc_catalog_items` table, keyed by a
SHA-256 content hash over the stored fields. `Inactive` items are stored
with `is_displayable = false`. `abc_catalog_hierarchy` is seeded from
`GET /api/product/v1/hierarchy` and from item payloads; empty level nodes
are preserved (code collapses to `''` in `path_key`). Every page commits
in one transaction and only then advances `checkpoint_page` in
`abc_catalog_sync_runs` — a run resumes from `checkpoint_page + 1`.
The hierarchy seed runs before item page 1, so a resume past a committed
item checkpoint skips the hierarchy re-seed entirely and starts at the
checkpoint (log line: `resume checkpoint N: hierarchy seed already
committed before item pages; skipping re-seed`); re-seeding in full on
every resume burned ~90 min before the checkpoint was reached, and run
49243603358 died on hierarchy page 143/183 with item checkpoint 219,
leaving item pages 220–259 unreached. The seed itself checkpoints per
page (`hierarchy_checkpoint_page` + pinned `hierarchy_total_*` on the run
row): a stall mid-seed resumes at the next seed page under the drift
guard instead of re-seeding from page 1 (fresh run 49282504286 died on
hierarchy page 161/183 with no seed checkpoint; the provider degrades in
the 143–161 zone). A run row created before the checkpoint columns
existed resumes with hierarchy checkpoint 0 — it re-seeds once,
checkpointing as it goes. Remaining item pages still upsert their
payload hierarchy paths in-page.

**Layerbase prerequisite:** the persistent database is bootstrapped by
SQL, not Prisma migrations, so before the first dispatch carrying the
checkpoint columns an operator must apply
`app/scripts/sql/abc-layerbase-hierarchy-checkpoint.sql` as the table
owner against `tradeos_abc_catalog_staging`. The workflow preflight fails
closed while the columns are missing and names that script.

What it never does: store a price (the mapper is an explicit field
allowlist and rejects any price-like key at any depth of a stored value),
write `SupplierProduct` or `Material` rows (the service has no access to
those models), or touch tenant data. A catalog item becomes a tenant
Material only through the existing operator-gated activation flow (Phase 5).

Run ownership is serialized with a transaction-scoped advisory lock
(`pg_advisory_xact_lock(735001)`): two concurrent CLI invocations cannot
both pass the already-running guard. Each page transaction carries an
explicit 120 s budget (Prisma 6 defaults interactive transactions to
5 s, which a 1000-item page exceeds against a remote database) and
hierarchy paths are batched per page (one read for all distinct paths).
A page that returns fewer items than the provider's own totals say it
should hold is a `partial` (`catalog_import_short_page`) — the checkpoint
never advances past missing items. The one exception is the documented
provider drift (#735): the sandbox listing holds 258,491 items while the
provider reports 258,494, so the final page may be short by up to 3 items.
A final-page shortfall within that documented drift is tolerated and
recorded on the run report as `providerDriftItems` (and in the run row's
finish note); anything larger, or any shortfall on a non-final page,
still ends the run `partial`. If a run is interrupted after the final page
committed but before the success update, resuming reconstructs the
tolerated drift from the restored counts (checkpoint already equals total
pages), so the resumed report still carries it. A run that failed before any page
committed (checkpoint 0) restarts from page 1 under the same run id and
revalidates the provider totals instead of restoring the failed
attempt's totals. The stdout report carries counts only: failing item
numbers are kept in the run row's `error` field, never in the report.

## Running it

### Via the manual workflow (normal path)

`.github/workflows/abc-sandbox-catalog-import.yml` — dispatch from `main`
only, `abc-sandbox` environment, exact confirmation
`IMPORT_ABC_SANDBOX_CATALOG`. Inputs:

| Input | Meaning |
|---|---|
| `dry_run` (default `true`) | Count what would change; write nothing, create no run row. Always run this first. |
| `max_pages` (default `3`) | Bound the run to N 1000-item pages. `0` = all pages (263 at the 2026-12-14 total of 262,865 items, ~1.5 h provider time). |
| `resume_run_id` | Resume an interrupted run by its run id — only against a persistent database that holds the run row (not this workflow's disposable database, which does not persist between dispatches). |
| `resume_to_completion` (default `false`) | After a bounded write ends `partial`, resume it to completion in the same job against the same disposable database. |
| `second_run` (default `false`) | After a full import, run the identical import again and require 0 adds / 0 updates. |
| `db_capacity_bytes` (default `10737418240` = 10 GiB) | Total database capacity for the headroom gate — the disposable runner's disk. |

The workflow imports into a **disposable Postgres started in the runner**,
not into staging (see "Staging target is blocked" below). A full run plus
second pass takes ~3 h of provider time; the job timeout is 360 minutes.

### Via the CLI (same script the workflow runs)

```bash
cd app
npx ts-node scripts/run-abc-catalog-import.ts [--delta] [--dry-run] [--max-pages N] \
  [--resume <run-id>] [--correlation-id <id>] [--db-capacity-bytes N]
```

Environment: `ABC_SUPPLY_SANDBOX_CLIENT_ID` /
`ABC_SUPPLY_SANDBOX_CLIENT_SECRET` (the `abc-sandbox` environment),
`DATABASE_URL` (the target database), and `ABC_CATALOG_DB_CAPACITY_BYTES`
(or `--db-capacity-bytes`). Stdout carries exactly one JSON report line
(counts only). Progress goes to stderr. Exit codes: `0` succeeded,
`2` partial (bounded stop or provider drift — resumable), `1` failed.

Progress logging: every pass logs one stderr line per hierarchy page and
per item page (counts only — `hierarchy page X/Y counted (dry run)` /
`page X/Y counted (dry run)` for dry runs, `page X/Y committed` for
writes), so a stall leaves a last-known page in the log. The workflow
tees the CLI's stderr to the live step log as well as to a file;
previously the log was only printed after the CLI exited, so a stalled
run showed nothing until it was cancelled (run 45926477998 stalled
~113 min with no output). If the CLI exits without writing a report,
the workflow's validation now fails with the CLI's exit code and points
at the `ABC shared-catalog import failed: <code>` line instead of a
bare JSON SyntaxError.

## Delta sync (acceptance item 5) — built, not yet scheduled

`--delta` pages `GET items?sinceLastModifiedDateTime=<since>` at
1000 items/page, where `since` is the last successful sync watermark
minus a 1 h overlap. The watermark is `abc_catalog_sync_state.last_delta_at`,
or — for the first delta after a full import — the full run's
`started_at` (items modified during the multi-hour full import, after
their page was fetched, must still be caught). The provider only
accepts a `since` within the last 7 days and returns `Inactive`
tombstones in the delta set.

Delta rules, all fail-closed:

- **No baseline / future baseline / gap over 7 days:** refused before
  any provider call or run row
  (`catalog_import_delta_no_baseline`,
  `catalog_import_delta_baseline_in_future`,
  `catalog_import_delta_gap_too_large`). A gap over 7 days requires a
  full-reconciliation reload; delta then resumes from that baseline.
  Note the live consequence: the staging full import landed
  2026-12-14, so a delta attempted more than 7 days after the last
  successful sync is refused until a full reload lands.
- **Watermark moves only on success, to the run's start instant** (the
  original start on a resume), so an item modified mid-run after its
  page was fetched falls inside the next delta's window. Partial,
  failed, bounded, short-page, and per-item-failure deltas leave
  `last_delta_at` untouched and the next delta re-fetches the same
  window (hash-idempotent). A delta never tolerates the documented
  3-item final-page drift and never succeeds with failed items —
  either would advance the watermark past an unstored change.
- **Empty delta is success** (0 changed items), watermark included —
  unlike the full import's empty-provider failure.
- **Tombstones are upserts, never deletes:** `Active -> Inactive`
  stores `is_displayable = false` (browse already filters on that plus
  `status = 'active'`), so tenant mappings/snapshots referencing the
  item are untouched and a later reactivation is a hash update. Items
  the provider does not return are never fabricated into tombstones.
- **No hierarchy seed** (the full import seeded it; delta item
  payloads upsert their paths in-page), and delta success updates
  `last_delta_at` + `last_successful_run_id` only — never
  `last_seen_total_*` or `last_full_sync_at`.
- **Checkpoint/resume parity with full:** same `checkpoint_page`,
  pinned provider totals, drift/short-page partials. Resume with
  `--delta --resume <run-id>`; resuming a delta as full (or vice
  versa) is refused (`catalog_import_wrong_run_kind`), a resume after
  a later sync advanced the baseline is refused
  (`catalog_import_delta_baseline_moved` — start a fresh delta), and
  one sync at a time is enforced across both kinds
  (`catalog_import_already_running`).

Not yet wired (deliberate; each needs its own reviewed step):

1. **Sandbox probe of the `sinceLastModifiedDateTime` format.** The
   client sends ISO-8601 UTC (`2026-12-23T11:00:00.000Z`); the exact
   format the provider accepts, its empty-delta pagination shape
   (`totalPages` 0 vs 1 — both are accepted), and its ordering
   stability across pages are unprobed. Run a bounded
   `--delta --dry-run` dispatch against the sandbox before any
   schedule; do not widen the client validation to guess.
2. **Workflow input + schedule.** Both ABC import workflows are still
   `workflow_dispatch`-only with no delta input. Wiring means: a
   `delta` boolean input on the persistent Layerbase workflow passing
   `--delta`, report reconciliation accepting `kind: "delta"` with
   `deltaSince`/`deltaWatermarkAt` (delta totals are delta-set totals,
   not catalog totals), then a daily `schedule:` cron with the same
   concurrency group, alerting on
   `catalog_import_delta_gap_too_large` (full reload required) and on
   repeated `catalog_import_delta_items_failed` partials. The
   disposable-DB workflow should not get a schedule — its database
   does not persist a baseline.
3. **First live delta needs a fresh baseline.** Because the Dec 14
   full import is outside the 7-day window, the sequence is: full
   reload → bounded delta dry-run probe → first write delta within
   7 days → daily schedule. Until the schedule exists, every week
   without a sync costs another full reload.

## The recommended sequence for a first full import

1. **Dry-run, bounded:** dispatch with `dry_run = true`, `max_pages = 3`.
   Verify the summary: current provider totals (262,865 items / 263 pages
   at the 2026-12-14 import; totals move, so reconcile against the
   run's own reported total, not a number in this runbook), counts
   sane, stored rows still 0 (the workflow asserts this).
2. **Bounded write, then resume in the same dispatch:** dispatch with
   `dry_run = false`, `max_pages = 3`, `resume_to_completion = true`.
   The bounded write ends `partial` with `checkpoint_page = 3` and the
   same job resumes that run to completion against the same disposable
   database. This is the resume proof: the resume must not re-add the
   first 3 pages' items. Resuming requires the database that holds the
   run row — this workflow's database does not persist between
   dispatches, so a second dispatch cannot resume a run from the first
   one; a cross-dispatch resume (`resume_run_id`) needs a persistent
   database (staging, once the placement below is unblocked).
3. **Full import:** dispatch with `dry_run = false`, `max_pages = 0`,
   `second_run = true`. The summary must show `items_seen` equal to
   provider `totalItems` (± documented drift) and the second pass
   `0 adds / 0 updates`. A single full dispatch with `max_pages = 0`
   imports the whole catalog; the bounded/resume sequence above is only
   the resume proof.

## Headroom gate (Phase 1 open check, discharged here)

Before any write, the importer measures live database size with
`pg_database_size(current_database())` and requires
`capacity − used ≥ ~2 GB` (the 0.53–1.32 GB catalog plus trigram/GIN
indexes and refresh headroom). Capacity comes from
`ABC_CATALOG_DB_CAPACITY_BYTES` / `--db-capacity-bytes` — the operator
records it from the Supabase dashboard (Settings → Database → disk usage
vs the plan's included storage). **Without a capacity figure the import
fails closed** (`catalog_import_headroom_unconfigured`); the importer
never guesses headroom. The workflow also runs a read-only `psql`
headroom step first and echoes used/free MB in its summary. Every `psql`
step in the workflow (TLS guard, headroom, stored-counts) appends
`sslrootcert=system` to the writer URL when the owner-placed URL does
not already set one: #1320 had pointed only the TLS step at the system
roots, and dry run 47540474816 failed at the headroom step with a
missing root-certificate file until the append was applied to all four
`psql_url` constructions.

For the disposable runner the capacity is its disk (10 GiB default). For
a staging run the operator must replace it with the staging plan's
included storage from the dashboard for refs `qfbgdkbamfaasmtjfyru`
(staging) / `kssaceuetdjwfqnbzhly` (prod) — record the numbers on #735
when the check runs.

## Staging target placement (resolved 2026-12-05; first import 2026-12-14)

No single GitHub environment originally held both halves of a staging
import: the `abc-sandbox` environment held only the ABC client
credentials (no database secret) and the `staging` environment held
only `STAGING_DATABASE_ADMIN_URL` / `STAGING_APP_DB_ROLE_PASSWORD` (no
ABC credentials); a job runs under exactly one environment, and passing
258k provider items between jobs would need a payload upload, which is
forbidden. **Decision (recorded 2026-12-04):** the Layerbase writer URL
goes into the `abc-sandbox` environment as
`ABC_CATALOG_WRITE_DATABASE_URL`, beside the ABC credentials already
there — the minimal change, keeping the `staging` environment free of
sandbox API credentials. That placement is done: the #1305 bootstrap
was applied and verified and the writer secret placed on 2026-12-05,
and the first full import into the persistent Layerbase staging
database completed on 2026-12-14 (262,865 items, zero drift). The
persistent workflow `.github/workflows/abc-layerbase-staging-import.yml`
is the governed path for every refresh (see "Persistent Layerbase
staging workflow" below); it still fails closed at its wiring step if
the secret is ever missing or malformed. Keeping the catalog current
from here is the maintain leg: see "Staleness and the 7-day delta
window" below.

## Persistent Layerbase staging workflow (separate from the disposable workflow)

`.github/workflows/abc-layerbase-staging-import.yml` — dispatch from
`main` only, `abc-sandbox` environment, exact confirmation
`IMPORT_ABC_SANDBOX_CATALOG`. It targets the persistent Layerbase
staging database `tradeos_abc_catalog_staging` (5 GiB Free shared cap)
and is the only workflow that may write to it. It never touches the
disposable workflow's database, the application's Supabase database, or
production. Prerequisites, all in place since the 2026-12-14 full
import and re-asserted by the preflight job on every dispatch: the
#1305 bootstrap applied to the Layerbase database (including the
hierarchy-seed checkpoint columns); the owner-placed
`ABC_CATALOG_WRITE_DATABASE_URL` secret in `abc-sandbox` (writer-role
URL, `sslmode=verify-full`); ABC supplier clearance for the interim
store still standing. If the secret is ever missing or malformed the
workflow fails closed at its wiring step.

| Input | Meaning |
|---|---|
| `dry_run` (default `true`) | Count what would change; write nothing, create no run row. Always run this first. On a persistent database the workflow asserts stored counts UNCHANGED (not zero — a previous import may already hold rows). |
| `max_pages` (default `3`) | Bound the run to N 1000-item pages. `0` = all pages (263 at the 2026-12-14 total of 262,865 items, ~1.5 h provider time). |
| `resume_run_id` | Resume an interrupted run by its run id — runs the separate `resume` job, which continues from `checkpoint_page + 1` against this persistent database. This is the durable-path proof the disposable workflow cannot do. |
| `resume_to_completion` (default `false`) | After a bounded write ends `partial`, resume it to completion in the same job. Bounded stops only — a capacity pause is never resumed automatically. |
| `second_run` (default `false`) | After a full import, run the identical import again and require 0 adds / 0 updates. |
| `db_capacity_bytes` (default `5368709120` = 5 GiB) | Total database capacity for the headroom gate — the Layerbase Free shared cap. The cap is shared across every database on the account: lower this input if a second database shares the account. |
| `db_min_free_bytes` (default `268435456` = 256 MiB) | Space to reserve between batches (minimum 128 MiB, per #1267). |

Jobs: `preflight` (confirmation, importer contract tests, writer-secret
wiring, TLS `verify-full` preflight + bootstrap guard assertions, live
headroom gate) runs first; `import` runs when no `resume_run_id` is
given; `resume` runs instead when one is given. The preflight asserts
the database name is `tradeos_abc_catalog_staging`, the role is
`tradeos_abc_catalog_writer`, the connection is TLS (proven client-side: psql `\conninfo` must show the psql 18 table row `SSL Connection|true` — the runner installs psql 18, which rewrote `\conninfo` as a table, so the psql <=17 sentence `SSL connection (protocol: ...)` is still accepted as an alternative but no longer matches on the runner; dry run 47535641518 failed on exactly that mismatch, and the failure branch now prints the conninfo output — the earlier server-side guard read the stock `pg_stat_ssl` view, which observes the pooler-to-server leg behind the pooled host, not the client leg; dry run 47532309899 failed on it), the writer holds
no superuser/BYPASSRLS privilege, all four tables exist with forced
RLS and the `catalog_read` / `ingestion_insert` / `ingestion_update`
policies, the writer has exactly SELECT/INSERT/UPDATE (no DELETE or
TRUNCATE), and an INSERT without the ingestion flag is refused with no
probe row left behind. The headroom gate measures live usage and
requires `capacity − used ≥ db_min_free_bytes`; without a capacity
figure the run fails closed.

Capacity (`#1267`, landed): reserve semantics are 256 MiB default,
128 MiB minimum, with per-batch checks inside the importer. The
workflow always exports `ABC_CATALOG_DB_MIN_FREE_BYTES` and passes
`--db-min-free-bytes` when the checked-out CLI supports the flag (the
grep guard stays so an older checkout cannot throw); the preflight
reserve gate holds either way, and the importer's 2 GiB startup gate
additionally applies. A capacity pause
(`catalog_import_capacity_pause`, #1267 only) ends a run `partial`
with its checkpoint preserved and is never resumed automatically: the
step fails and names the code. Free space (or record a smaller
shared-cap figure), then resume manually with `resume_run_id`.

Recommended sequence for a first durable import (same shapes as the
disposable workflow, against the persistent target):

1. **Dry-run, bounded:** dispatch with `dry_run = true`,
   `max_pages = 3`. Verify the current provider totals (262,865 items /
   263 pages at the 2026-12-14 import; totals move)
   and stored counts unchanged.
2. **Bounded write, then cross-dispatch resume:** dispatch with
   `dry_run = false`, `max_pages = 3`. Note the run id from the step
   summary. Dispatch again with `resume_run_id` set to that id (and
   `second_run = true` to also prove idempotence once the resume
   completes). The resume must not re-add the first 3 pages' items.
3. **Full import:** dispatch with `dry_run = false`, `max_pages = 0`,
   `second_run = true`. The summary must show `items_seen` equal to
   provider `totalItems` (± documented drift) and the second pass
   `0 adds / 0 updates`.

The workflow reuses the disposable workflow's report-validation
contract (`kind`/`status`/counters, drift ≤ 3 items per #735, counts
only in summaries and logs — no item content, tokens, or payloads).
Failure codes and recovery are the same table as above, plus
`catalog_import_capacity_pause` (`partial`): database reserve reached
— free space, then resume manually with `--resume <run-id>`; never
auto-resumed. `catalog_import_headroom_unconfigured` on this workflow
means `db_capacity_bytes` was not supplied.

## Staleness and the 7-day delta window (maintain leg)

Current state (2026-12-24): the first full import completed on
2026-12-14 — 262,865 items stored in the staging Layerbase database,
zero drift — and nothing has refreshed the catalog since. There is no
delta sync and no schedule yet: every `.github/workflows/abc-*.yml`
workflow is `workflow_dispatch`-only, so the catalog is ~10 days stale
and ages until an operator dispatches a refresh. This is the interim
sandbox store only; ABC production access is separate issue #719 and
is not touched by anything in this section.

### The 7-day rule

ABC's delta read (`sinceLastModifiedDateTime`) reaches back **at most
7 days**. That makes the age of the last *successful* sync the deciding
fact for every refresh:

| Age of last successful sync | Refresh path |
|---|---|
| Under 5 days | Delta is safe once the delta importer lands; daily cadence keeps it here. |
| 5 to under 7 days | Delta is still valid but urgent — fewer than 2 days of slack; repair the sync path now. |
| **7 days or more** | **Delta can no longer reconcile the catalog.** Changes older than the window would be silently missed. Run a **full reconciliation first** (below), then resume daily delta. |
| No successful sync recorded | Full import first; a delta cannot establish the catalog. |

A full reconciliation is not a wipe-and-reload: dispatch
`abc-layerbase-staging-import.yml` with `dry_run = false`,
`max_pages = 0` (add `second_run = true` when proving idempotence).
The content-hash upsert reconciles provider rows against the stored
rows — unchanged items are 0 adds / 0 updates, changed items update in
place, new items insert. Never truncate or purge the stored catalog to
"start clean"; there is no delete path by design (see "Rollback").

As of 2026-12-24 the last successful sync is ~10 days old, so the next
refresh is a full reconciliation, not a delta — even after the delta
importer lands, its first run must wait for that full pass to bring
the catalog back inside the window.

### How to check the last sync

Read-only against `tradeos_abc_catalog_staging` (reader role or an
operator session; timestamps and counts only):

```sql
-- Last successful sync and its age. last_full_sync_at advances only on
-- a succeeded full run; last_delta_at is still null until a delta
-- importer exists and succeeds. A failed or partial run advances
-- neither, so this age is the honest staleness figure.
select id,
  last_full_sync_at,
  last_delta_at,
  greatest(last_full_sync_at, last_delta_at) as last_successful_sync_at,
  now() - greatest(last_full_sync_at, last_delta_at) as sync_age,
  last_seen_total_items,
  last_seen_total_pages,
  last_successful_run_id
from abc_catalog_sync_state
where id = 'abc-catalog';
```

Cross-check with the latest run rows ("Inspecting a run" below): the
newest `succeeded` run's `finished_at` should match
`last_successful_sync_at`. If `sync_age` is 7 days or more, follow the
full-reconciliation path above — do not dispatch a delta and hope the
provider returns more than its window.

### Scheduled delta (gated draft, not enabled)

`.github/workflows/abc-layerbase-delta-sync.yml` drafts the daily
maintain leg: a daily 08:17 UTC schedule plus manual dispatch, in the
`abc-sandbox` environment with the same secret names as the full
import. It is **fail-closed and not enabled**: the job is skipped
unless the repository variable
`TRADEOS_ABC_CATALOG_DELTA_SYNC_ENABLED` is exactly `true` (repo
convention, cf. `TRADEOS_MERGE_QUEUE_ENABLED`), a manual dispatch also
requires the exact confirmation `SYNC_ABC_SANDBOX_CATALOG_DELTA`, the
job refuses to run while no delta importer exists in the checkout, it
refuses when the last successful sync is outside the 7-day window
(naming the full-reconciliation recovery), and its final step is an
explicit not-implemented failure. Enabling the variable early yields
red runs and zero writes, never a silent partial sync.

Enabling order (also in the workflow header): land the delta importer
(`sinceLastModifiedDateTime` support, a `--delta` CLI mode, run kind
`delta`, `last_delta_at` advanced only on success, same advisory lock /
headroom / price-key guards as full import); replace the
not-implemented step with the real invocation and report validation;
full-reconcile first if outside the window; prove one manual
`dry_run = true` dispatch and one live manual dispatch; only then set
the enable variable. Unsetting the variable disables the schedule.

### Inactive items and tombstones

Deactivation is a tombstone, never a delete. When the provider returns
an item with status `Inactive`, the importer stores/updates its row
with `is_displayable = false` and counts it in `items_deactivated`;
the row, its history, and any tenant links survive, and a later
reactivation is an ordinary hash update back to displayable. The
delta importer must keep exactly this semantics.

One gap to know before relying on freshness: the current full importer
does **not** sweep items that simply stop appearing in the provider
listing. An absent item keeps its previous row (displayable if it was
active) with an aging `last_seen_at`. Detect candidates after a full
reconciliation with:

```sql
-- Stored items not seen by the latest full sync (absent from the
-- provider listing, or short of the checkpoint). Compare against the
-- run's started_at, not last_full_sync_at: last_seen_at is stamped per
-- page during the run, before the finish timestamp is recorded.
-- Investigate before treating any of them as withdrawn; do not
-- delete them.
select count(*) as not_seen_in_latest_full_sync
from abc_catalog_items
where last_seen_at < (select r.started_at
                      from abc_catalog_sync_state s
                      join abc_catalog_sync_runs r
                        on r.id = s.last_successful_run_id
                      where s.id = 'abc-catalog');
```

Whether absent items should be tombstoned automatically (and after how
many consecutive absences) is a delta-importer design decision to make
explicitly — never a silent purge, and never a hard delete. If ABC
narrows or withdraws permission for the interim store, disable the
delta schedule, stop dispatching, and handle the stored copy per ABC's
direction as a deliberate operation (design #1271 §6; see "Rollback").

## Inspecting a run

```sql
-- Latest runs, newest first (counts are cumulative per run id).
select id, kind, status, started_at, finished_at,
  provider_total_items, provider_total_pages,
  pages_processed, items_seen, items_added, items_updated,
  items_deactivated, items_failed, checkpoint_page, error
from abc_catalog_sync_runs order by started_at desc limit 5;

-- Sync checkpoint (what Costbook freshness reads).
select * from abc_catalog_sync_state where id = 'abc-catalog';

-- Stored catalog size and displayable split.
select count(*), count(*) filter (where is_displayable) as displayable,
  count(*) filter (where status <> 'Active') as inactive
from abc_catalog_items;
```

All of the above are readable by any authenticated org session (global
SELECT policy); no org can write these tables — writes require the
ingestion flag, which only the importer sets inside its own transactions.

## Failure codes and recovery

| Code / status | Meaning | Recovery |
|---|---|---|
| `catalog_import_bounded_stop` (`partial`) | Operator-bounded run stopped at `max_pages`. A bounded dry run also ends `partial` (no run row is created). | Resume a write run with `--resume <run-id>`; re-dispatch a dry run without the bound to count everything. |
| `catalog_import_pagination_drift` (`partial`) | Provider `totalItems`/`totalPages` changed mid-run. | Resume can continue only if the provider's original totals return — the run keeps its saved baseline and compares each page against it. If the totals remain changed, start a fresh full run instead (hash upsert makes it safe); do not keep resuming against the drifted totals. |
| `catalog_import_short_page` (`partial`) | A page returned fewer items than the provider's own totals say it should hold — except a final-page shortfall within the documented 3-item provider drift (#735), which is tolerated and recorded as `providerDriftItems` on a full run only; a delta never tolerates it. | Checkpoint preserved; resume with `--resume <run-id>` (plus `--delta` for a delta run). (Skipped when the totals do not fit the 1000-item page contract at all — then there is no baseline to check against.) |
| `catalog_import_empty_provider_response` (`failed`) | First page returned 0 items — treated as provider outage, not withdrawal. | Stored data is untouched. Re-run when the provider is back, or resume the failed run — a checkpoint-0 resume revalidates page 1 under the same run id instead of restoring the failed attempt's empty totals. |
| `catalog_import_insufficient_headroom` (`failed`) | < ~2 GB free. | Free space or record a larger plan capacity from the dashboard; re-run. |
| `catalog_import_headroom_unconfigured` (`failed`) | No capacity figure supplied. | Supply `ABC_CATALOG_DB_CAPACITY_BYTES` from the dashboard; re-run. |
| `catalog_import_already_running` | A run of either kind is still `running`. | Resume that run (`--resume <id>`, plus `--delta` for a delta run) instead of starting a new one. A killed run stays `running` with its checkpoint — resuming it is the recovery path; never hand-edit the row. |
| `catalog_import_delta_no_baseline` / `catalog_import_delta_baseline_in_future` | Delta attempted with no successful sync to delta against, or a watermark ahead of the clock. No run row is created. | Run a full import first; investigate clock/state corruption for a future watermark. |
| `catalog_import_delta_gap_too_large` | The watermark is more than 7 days old, outside the provider's `sinceLastModifiedDateTime` window. No run row is created. | Full-reconciliation reload, then delta resumes from the new baseline. |
| `catalog_import_delta_baseline_moved` | `--delta --resume` on a run started before a later sync succeeded; its checkpoint describes a stale page set. | Do not resume that run; start a fresh delta. |
| `catalog_import_delta_items_failed` (`partial`) | A delta stored some items but at least one failed; the watermark was not advanced. | Fix the per-item cause (item numbers are in the run row's `error`), then start a **fresh** delta — resuming cannot re-read the failed items. |
| `catalog_import_wrong_run_kind` | `--resume` kind mismatch (delta run resumed as full or vice versa). | Re-run with the matching kind flag (`--delta` for delta runs). |
| `catalog_import_run_already_succeeded` | `--resume` on a finished run. | Start a new run (a second identical run must be 0/0). |
| `provider_denied` / `provider_unavailable_http_*` / `provider_request_failed` | ABC sandbox auth/availability. | Check the `abc-sandbox` credentials and the provider; re-run or resume. |
| `catalog_import_price_key_found` (per-item) | One item carried a price-like key; counted in `items_failed`, the item number listed in the run row's `error` field (the stdout report carries the count only, never item numbers). | The sync continues. Investigate the item; it is skipped, never stored. |

A database transaction failure aborts the run, not the item: the page
is not half-written and the checkpoint does not advance past it — resume
re-processes that page idempotently.

## Rollback

There is no delete path by design (no DELETE policy on any catalog
table): rows are soft-deactivated, never hard-deleted, so history and
tenant links survive. To back out a bad import, re-run the import from
the provider (hash upsert corrects changed rows) or, if ABC narrows or
revokes permission, stop the importer and handle the stored copy per
ABC's direction as a deliberate Phase 6 operation — never a silent purge.
Sync runs are the audit trail and are never deleted.

### Dedicated Layerbase staging bootstrap (no supplier data)

The staging-only bootstrap in [abc-layerbase-staging-bootstrap.sql](../../app/scripts/sql/abc-layerbase-staging-bootstrap.sql)
is separate from the disposable workflow and from all Supabase migrations. Run it only
from an approved bootstrap session after independently checking the exact Layerbase
instance and its certificate and hostname with TLS verification. Use `psql -X` with
`ON_ERROR_STOP=1`; SQL also checks the database name, empty catalog schema and three
existing restricted NOLOGIN roles before creating anything. The session must be able
to install `pg_trgm` and transfer ownership. Do not grant either runtime role
membership in the owner role to work around bootstrap permissions.

An owner provisions the separate reader and writer credentials only after
bootstrap and supplies them through the protected staging runtime or CI secret
stores, never through the query console or job output. Before sending supplier
data, capture live proof on the real login paths per
[the Layerbase design](../architecture/ABC_CATALOG_LAYERBASE_DESIGN.md):
the same synthetic reference is readable by two eligible orgs; neither can
write or assume the writer role; only the writer can insert or update with its
transaction-local ingestion flag; the flag does not persist, and the writer
cannot delete or truncate. Include the API eligibility and cross-tenant price
checks. SQL exercised via a bootstrap session's `SET ROLE` is rehearsal only;
it is not proof of the actual login, TLS or API tenant boundaries.

This bootstrap does not wire or run a persistent import. Keep the disposable
workflow unchanged and do not repoint its `DATABASE_URL` or the application's
Supabase URL. Supplier clearance and successful live proof remain prerequisites
to a separately reviewed persistent importer dispatch.
