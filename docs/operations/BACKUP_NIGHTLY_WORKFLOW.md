# Backup workflow (DB + storage → R2, age-encrypted) — nightly, enablement-gated

Status: **built dark Dec 27, 2026; schedule/alert/retention +
pg_dump pin added Dec 29; not enabled.** No secrets placed, no R2
bucket created, nothing has run. Merging the schedule PR to main
does **not** turn the cron on: every scheduled job is gated on the
repository variable `BACKUP_NIGHTLY_ENABLED == 'true'`, and while
it is absent the cron fires with every job skipped (no production
run, no failure, no alert). That lets the pin + environment split
land first, so the manual drill below runs against the real
workflow from main; Billy sets the variable only after the drill
passes green. Until then RPO ≤ 24 h is **not** met; this is still
a manual backup tool. Targets (approved Dec 26): production DB +
storage objects RPO ≤ 24 h / RTO ≤ 4 h; PITR remains the hard gate
before outside contractors. Destination choice and free-tier sizing:
backup-destination scope packet (Dec 27) — Cloudflare R2 primary
(10 GB free, free egress), Backblaze B2 as second copy later.
Exporter/restore/freshness tools: `scripts/storage-backup-*.mjs`
(#1654) and `docs/operations/STORAGE_BACKUP_AND_RPO_RTO_PACKET.md`.

## What the workflow does

`.github/workflows/backup-nightly.yml`, nightly schedule +
`workflow_dispatch`, main-only. Backup jobs run under
`environment: staging|backup-production`; drill jobs under
`staging|production` (production drill needs Billy's environment
approval — see the environment note under Billy's clicks). Dispatch
modes:

- `dry-run` (default): database-identity validation (below),
  exporter inventory (list-only), `pg_isready`, R2 bucket
  reachability. Writes nothing anywhere.
- `execute`: database-identity validation, then `pg_dump` (custom
  format, session pooler) with `customers` / `projects` /
  `invoices` / `storage.objects` counts recorded from the dump's
  own exported snapshot (`scripts/backup-nightly-verify.mjs
  snapshot-dump`), plus the storage export via the #1654 exporter
  with `--verify`. Dump, storage tar, and counts are each
  age-encrypted to `BACKUP_AGE_RECIPIENT` and uploaded
  `--immutable` to a fresh dated prefix
  `<target>/YYYY/MM/DD/HHMMSS/` in the R2 bucket.
  `MANIFEST.sha256` (ciphertext hashes) is published **last**, as
  the completion marker: the three encrypted objects upload and
  verify first, so a prefix without the marker is an interrupted
  upload, not a backup. Never sync, never overwrite an earlier
  backup. After a successful upload only, retention pruning deletes
  exactly the prefixes `retention-plan` names (production: newest
  complete per day for 7 days + per ISO week for 4 weeks; staging:
  3 daily + 1 weekly; newest complete always kept, nothing under
  26 h old, incomplete prefixes only after 7 days with a newer
  complete fallback, capped at 31 deletions per run, fail-closed
  on a bad listing). Bucket size is reported every run and warns
  over 7 GB of the 10 GB free tier.
- `restore-verify`: selects the newest **complete** dated prefix
  (both encrypted objects + encrypted counts + the
  `MANIFEST.sha256` completion marker; an interrupted upload's
  incomplete newest prefix is skipped for the newest complete
  backup, and no complete prefix is a FAIL), checks the ciphertext
  manifest, decrypts, restores the dump into a throwaway Postgres
  service container, and requires all of: `pg_restore` errors
  classified clean (below), restored row counts **exactly equal**
  to the counts recorded at dump time, every storage object hash
  re-verified, the restore planner passing with the restored
  database's storage references supplied via `--row-paths` (zero
  DB references to missing objects — `project_files`,
  `attachments`, `job_expenses.receipt_storage_path`, and
  `settings_asset_uploads` paths), and the freshness checker.
  Production is never touched by the drill.

Database identity: the storage exporter validates
`BACKUP_SUPABASE_URL`, not `BACKUP_DATABASE_URL`, so both backup
jobs validate the database URL against the target's project ref
before any `pg_isready`/`pg_dump` — otherwise a production DB URL
placed beside staging storage secrets would dump production under
the staging prefix. The check is fail-closed (direct host or
pooler username must carry the target ref, port 5432 session
pooler/direct only, no connection-redirecting parameters or `PG*`
environment overrides) and never prints the URL.

Restore diagnostics: `pg_restore` stderr is captured to a
mode-0600 file and never printed — COPY/constraint diagnostics can
include customer row values that Actions secret masking does not
cover. Only explicit extension/role error classes (Supabase
objects stock Postgres cannot have) pass classification; any other
error, or an unexplained non-zero exit, fails the drill. There is
no blanket `|| true`, and printed counts alone are not a pass.

Fail-closed throughout: absent secret, non-main ref, ref mismatch,
verify failure, or upload failure is a non-zero BLOCKED/FAIL with
names/sizes/counts/hashes only — secret values are never printed,
and plaintext dumps/exports never leave the runner.

Schedule + alerting (Dec 29, dark-gated Dec 30): nightly cron
06:17 UTC executes both targets and watchdog crons at 08:47 and
14:47 UTC check the newest **complete** backup per target is
≤ 26 h old (`freshness-report`, future-dated prefixes rejected;
a bucket-listing failure also alerts — freshness unknown is not
freshness ok) and open or update one deduped `[backup] Nightly
backup stale or missing (26 h RPO)` issue when it is not. The
14:47 check closes the one-night-gap hole: a dropped run whose
previous stamp was late enough to pass at 08:47 is ~30 h old by
14:47 and alerts the same day. A failed scheduled backup job
opens/updates `[backup] Nightly backup run failed` the same way.
Concurrency is scoped per run class (backup / drill / watchdog),
so a production drill waiting on environment approval cannot
block the scheduled backups or watchdog.
All four scheduled jobs require `BACKUP_NIGHTLY_ENABLED=true`;
manual dispatch does not. Manual dispatch failures do not open
issues (the dispatcher is watching). Bucket-size reporting is
best-effort and never suppresses an alert. The `pg_dump` client is
pinned to PostgreSQL 17 from PGDG in all four jobs, called by
explicit path (`/usr/lib/postgresql/17/bin`, prepended to `PATH`)
with a major-version assertion — bare `pg_dump` is a `pg_wrapper`
link to the default cluster's client, and the ubuntu-latest
default aborts against a PG17 server; a 17 client also dumps
older servers.

## Billy's clicks to enable (in order)

1. Confirm Supabase plan for the production org (dashboard → org →
   billing). Names/plan only.
2. Cloudflare dashboard → R2 → enable (payment method on file; $0
   inside the free tier) → create private bucket `tradeos-backups`.
   Set a $1 billing alert as tripwire.
3. Generate an age keypair; private key into his password manager.
   Decide whether the CI drill gets a copy (`BACKUP_AGE_IDENTITY`)
   or drills run locally with his key — either is supported.
4. Create a bucket-scoped R2 API token (Object Read & Write, this
   bucket only).
5. Create the `backup-production` environment (repo → Settings →
   Environments → New environment): deployment branches **Selected
   branches → `main` only**, and **no required reviewers**. This is
   what lets the nightly schedule back up production unattended —
   the `production` environment's reviewer click would pend every
   scheduled run. The branch policy is not optional: without it any
   branch could read the production backup secrets, and an
   auto-created environment has no branch policy — create it this
   way **before** placing production secrets in it. (The drill
   stays on reviewer-gated `production`.)
6. Place the secrets himself (values never in chat). The three
   per-target values differ between staging and production, so they
   go in **GitHub Environment secrets** (repo → Settings →
   Environments): under `staging` with staging values, and under
   `backup-production` with production values —
   `BACKUP_DATABASE_URL` (session pooler, port 5432 — transaction
   pooler 6543 breaks `pg_dump`), `BACKUP_SUPABASE_URL`,
   `BACKUP_SUPABASE_SERVICE_ROLE_KEY`. Do not place those three as
   repo secrets: one repo-level set can only ever match one target,
   and the other target then fails the ref check. Of the five
   shared values, the four R2 values **must** be repo secrets
   (Settings → Secrets and variables → Actions) —
   `BACKUP_R2_ACCESS_KEY_ID`, `BACKUP_R2_SECRET_ACCESS_KEY`,
   `BACKUP_R2_ENDPOINT`, `BACKUP_R2_BUCKET` — because the
   freshness-watchdog job declares no environment (a reviewer gate
   would pend it nightly), so per-environment-only copies would
   resolve empty there and the stale-backup alert could never
   fire; environment jobs inherit repo secrets, so one set serves
   every job. `BACKUP_AGE_RECIPIENT` may be a repo secret or
   duplicated per environment. Optionally `BACKUP_AGE_IDENTITY`
   per environment for the drill job (`staging` / `production`,
   matching the drill jobs).
7. Dispatch from main (the schedule PR has already merged dark, so
   main carries the PG17 pin and the `backup-production` split;
   `BACKUP_NIGHTLY_ENABLED` is still unset, so nothing runs on
   schedule meanwhile): staging `dry-run` → staging `execute` →
   staging `restore-verify` → production `dry-run` → production
   `execute` → production `restore-verify` (environment approval
   on the drill). Time the drill against RTO ≤ 4 h by hand.
8. Only after the green drill: Billy sets the repository variable
   `BACKUP_NIGHTLY_ENABLED` to `true` (repo → Settings → Secrets
   and variables → Actions → Variables). That — not the merge —
   turns the nightly cron + watchdog on; RPO ≤ 24 h counts as met
   only after the first scheduled night lands green with the
   watchdog quiet. A backup is not "done" until the first drill
   passes. Unsetting the variable (or setting it to anything but
   `true`) stops the schedule again without a code change.

## Known limits of v1

- Schedule, alerting, and retention pruning merge dark and do
  nothing on schedule until Billy sets `BACKUP_NIGHTLY_ENABLED=true`
  after a green drill (step 8). Retention defaults assume the
  storage tar stays well
  under ~700 MB; the 7 GB bucket warning is the signal to tighten
  the keep counts.
- The restore-verify drill ends with the freshness checker at its
  26 h default, so a drill run more than 26 h after the last backup
  goes red on freshness even if the restore itself is perfect. That
  is the RPO signal working, not a restore defect — read a red drill
  accordingly and re-run it after a fresh backup.
- Drill restores into stock `postgres:17`; Supabase-specific
  extensions/roles may make `pg_restore` report errors — only the
  explicitly permitted extension/role classes in
  `scripts/backup-nightly-verify.mjs` pass, and the first drill
  decides whether another class must be added explicitly (never a
  blanket pass). Exact recorded-vs-restored counts, object hashes,
  and zero missing-object references remain the pass bar.
- Backups taken before the completion-marker/counts protocol have
  no encrypted counts object and are not drill-selectable; run a
  fresh `execute` to produce a drillable backup. An interrupted
  execute upload likewise leaves an incomplete prefix that the
  drill skips (retention prunes it only after 7 days, and only
  when a newer complete backup exists).
- Single destination (R2) until the B2 second copy lands with the
  PITR gate. Bucket usage must be watched against the 10 GB free
  tier (warn >7 GB) once nightly runs start.
- Auth recovery (`auth.users` is in the dump; SMTP/redirect config
  is not) remains outside this workflow, as in the #1654 packet.
