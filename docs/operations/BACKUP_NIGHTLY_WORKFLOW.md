# Backup workflow (DB + storage → R2, age-encrypted) — dark, dispatch-only

Status: **built dark Dec 27, 2026; not enabled.** No schedule, no
secrets placed, no R2 bucket created, nothing has run. Enabling is
Billy's sequence below. Targets (approved Dec 26): production DB +
storage objects RPO ≤ 24 h / RTO ≤ 4 h; PITR remains the hard gate
before outside contractors. Destination choice and free-tier sizing:
backup-destination scope packet (Dec 27) — Cloudflare R2 primary
(10 GB free, free egress), Backblaze B2 as second copy later.
Exporter/restore/freshness tools: `scripts/storage-backup-*.mjs`
(#1654) and `docs/operations/STORAGE_BACKUP_AND_RPO_RTO_PACKET.md`.

## What the workflow does

`.github/workflows/backup-nightly.yml`, `workflow_dispatch` only,
main-only, `environment: staging|production` (production dispatch
needs Billy's environment approval). Modes:

- `dry-run` (default): exporter inventory (list-only), `pg_isready`,
  R2 bucket reachability. Writes nothing anywhere.
- `execute`: `pg_dump` (custom format, session pooler) + storage
  export via the #1654 exporter with `--verify`; both age-encrypted
  to `BACKUP_AGE_RECIPIENT`; uploaded with `rclone copy --immutable`
  to a fresh dated prefix `<target>/YYYY/MM/DD/HHMMSS/` in the R2
  bucket with a `MANIFEST.sha256` of the ciphertext. Copy only —
  never sync, never delete, never overwrite an earlier backup.
  Retention pruning (>14 d daily / weekly keep) is a separate later
  gated change, deliberately not in v1.
- `restore-verify`: downloads the latest dated prefix, checks the
  ciphertext manifest, decrypts, restores the dump into a throwaway
  Postgres service container, counts `customers` / `projects` /
  `invoices` / `storage.objects`, unpacks the storage export and
  re-verifies every object hash plus the restore planner and
  freshness checker. Production is never touched by the drill.

Fail-closed throughout: absent secret, non-main ref, ref mismatch,
verify failure, or upload failure is a non-zero BLOCKED/FAIL with
names/sizes/counts/hashes only — secret values are never printed,
and plaintext dumps/exports never leave the runner.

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
5. Place the secrets himself (values never in chat). The three
   per-target values differ between staging and production, so they
   go in **GitHub Environment secrets** (repo → Settings →
   Environments): under `staging` with staging values, and under
   `production` with production values —
   `BACKUP_DATABASE_URL` (session pooler, port 5432 — transaction
   pooler 6543 breaks `pg_dump`), `BACKUP_SUPABASE_URL`,
   `BACKUP_SUPABASE_SERVICE_ROLE_KEY`. Do not place those three as
   repo secrets: one repo-level set can only ever match one target,
   and the other target then fails the ref check. The five shared
   values may be repo secrets (Settings → Secrets and variables →
   Actions), or duplicated per environment: `BACKUP_AGE_RECIPIENT`,
   `BACKUP_R2_ACCESS_KEY_ID`, `BACKUP_R2_SECRET_ACCESS_KEY`,
   `BACKUP_R2_ENDPOINT`, `BACKUP_R2_BUCKET`. Optionally
   `BACKUP_AGE_IDENTITY` per environment for the drill job.
6. Merge this PR (after #1654, which it stacks on), then dispatch
   from main: staging `dry-run` → staging `execute` → staging
   `restore-verify` → production `dry-run` → production `execute`
   (environment approval) → production `restore-verify`.
7. Only after a green drill: approve the follow-up PR that adds the
   nightly `schedule:` cron + failure alerting (issue on failure /
   no success in 26 h) + retention pruning. A backup is not "done"
   until the first drill passes.

## Known limits of v1

- No schedule, no alerting, no retention pruning until step 7.
- The restore-verify drill ends with the freshness checker at its
  26 h default, so a drill run more than 26 h after the last backup
  goes red on freshness even if the restore itself is perfect. That
  is the RPO signal working, not a restore defect — read a red drill
  accordingly and re-run it after a fresh backup.
- Drill restores into stock `postgres:17`; Supabase-specific
  extensions/roles may make `pg_restore` report errors — the
  row-count + hash checks are the pass bar, and the first drill's
  output decides what needs `--section`/extension handling.
- Single destination (R2) until the B2 second copy lands with the
  PITR gate. Bucket usage must be watched against the 10 GB free
  tier (warn >7 GB) once nightly runs start.
- Auth recovery (`auth.users` is in the dump; SMTP/redirect config
  is not) remains outside this workflow, as in the #1654 packet.
