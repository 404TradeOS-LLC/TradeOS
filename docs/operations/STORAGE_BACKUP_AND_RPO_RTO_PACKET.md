# Storage backup + RPO/RTO recommendation packet — Dec 25, 2026

Status: **targets APPROVED by Billy, Dec 26, 2026** — "Backup 24h/4h now,
PITR before outside contractors" (Saturday decision queue, item 4 of 5,
Forge recommendation tapped). Approved targets: production DB + storage
objects **RPO ≤ 24 h / RTO ≤ 4 h now** (Option A); **PITR (RPO ≤ 15 min /
RTO ≤ 2 h, Option B) is a hard gate before any outside contractor** touches
production. This approval is for the targets and the local implementation
prep only: **no spend was approved or executed, no production/staging
change was made**, and serving remains paused. If the Phase 0 plan check
finds production on Supabase Free, the Pro upgrade is a separate spend
decision for Billy — this tap does not authorize it. It does not close
S039 or S078; only the Phase 5 disposable-project restore drill can.

## The gap, plainly

Supabase database backups never include Storage API objects — only
`storage.objects` metadata. Restoring an old database backup does not
resurrect deleted files. The single private bucket `project-files` holds
project files, attachments, expense receipts, Settings brand assets, and
Athena stored photos (including real customer photos), referenced from
`project_files.storage_path`, `attachments.storage_path`,
`job_expenses.receipt_storage_path`, and
`settings_asset_uploads.storage_bucket/storage_path`. Today those objects
have **no backup at all**: a database-only restore yields rows pointing at
missing files. Separately, nobody has recorded which Supabase plan
production is on, so database RPO is either ~24 h (Pro daily backups) or
unbounded (Free has no automatic backups).

Honest current posture until the plan check happens:
**RPO unknown/unbounded, RTO unmeasured, storage unprotected.**

Provider facts (Supabase docs, checked Dec 25, 2026,
<https://supabase.com/docs/guides/platform/backups>): daily backups are
automatic on Pro/Team/Enterprise only (Pro retains 7 days); Free has none.
PITR is a paid add-on (Pro+), WAL archived at 2-minute intervals, worst-case
RPO 2 minutes, and it replaces daily backups. Deleting a project deletes
its backups too. The project is inaccessible during a dashboard restore.
Exact current prices are **not** recorded here — verify in the dashboard at
decision time; do not quote this packet for cost.

## What was built in this lane (dark, local, unpushed)

`scripts/storage-backup-export.mjs` — read-only export of object bytes plus a
SHA-256 manifest to a fresh local directory, with a `--verify` mode that
recomputes every hash. Tests: `scripts/__tests__/storage-backup-export.test.mjs`
(fake fetch + temp dirs only; no network, no real credentials).

Safety contract:

- **Dry-run is the default.** Inventory + plan only; writes nothing,
  downloads no object bytes. Writing requires explicit `--execute`.
- **Never deletes or overwrites anything**, at the source or destination.
  The destination must not exist or be empty; files are create-exclusive.
  Objects removed at the source are reported in the diff, never deleted
  from a backup.
- **Production is triple-gated for any access, dry-run listing included:**
  `--founder-approved` + `--confirm-source-ref <exact production ref>` +
  `--execute` for writes. The gate trips before any network request.
  Executing against any Supabase source requires `--confirm-source-ref` to
  match `--expected-ref` exactly.
- Origin must be https with host exactly `<expected-ref>.supabase.co`;
  credentials come from `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY`
  environment variables and are never printed (names only in errors).
- Fail-closed everywhere: absent credentials, identity mismatch, unsafe
  object paths (`..`, absolute, backslash), symlinks in a local source,
  duplicate/case-colliding paths, un-sized objects, limit breaches
  (`--max-objects` / `--max-bytes` / `--max-object-bytes`), an empty
  inventory without `--allow-empty`, and size/content-type mismatches are
  BLOCKED (exit 2) or FAIL (exit 1), never a silent pass.
- `manifest.json` is written **last**, only after every object is exported
  and hashed, alongside `MANIFEST.sha256`. A partial export has no manifest
  and fails `--verify`. `--verify` also fails on tampered bytes, missing
  files, and unexpected extra files.
- `--previous-manifest <path>` diffs a fresh inventory against the last
  export (added / changed / removed / unchanged counts; `--show-paths` to
  list them). The manifest contains object paths (which embed tenant/org
  ids) — treat exports and manifests as sensitive; never commit them.

Local-source mode (`--source local --source-dir <dir>`) exists for the
synthetic drill and for re-verifying an export tree offline.

### How it will be run (once approved, after serving returns)

```bash
# 1. Dry-run against staging first (list only, no bytes, nothing written):
SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... \
  node scripts/storage-backup-export.mjs --source supabase \
  --expected-ref qfbgdkbamfaasmtjfyru

# 2. Export staging to a fresh directory, then verify it:
SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... \
  node scripts/storage-backup-export.mjs --source supabase \
  --expected-ref qfbgdkbamfaasmtjfyru \
  --confirm-source-ref qfbgdkbamfaasmtjfyru \
  --dest-dir /path/to/exports/staging-YYYY-MM-DD --execute
node scripts/storage-backup-export.mjs --verify --dest-dir /path/to/exports/staging-YYYY-MM-DD
```

Production runs add `--founder-approved` and Billy's per-item word; the
first production run should be a dry-run so object count/total bytes (and
therefore destination cost) are measured before anything is chosen.

## RPO/RTO options for Billy

Forge recommendation is **Option A now, Option B as a hard gate before any
outside contractor touches production.** Reasoning: during founder
dogfooding the realistic loss is a day of his own uploads, recoverable by
re-upload; the cost/complexity of PITR buys little until someone else's
business records are at stake. Storage export is not optional in any
option — it is currently zero protection on real customer photos.

| | Option A — dogfooding baseline (Forge rec, now) | Option B — outside-contractor gate (Forge rec, before beta opens) | Option C — minimal |
|---|---|---|---|
| Production DB RPO | ≤ 24 h (Pro daily backups; **verify plan first — if Free, upgrading is the decision**) | ≤ 15 min (PITR add-on; provider worst case 2 min) | ≤ 7 days (weekly manual logical dump) |
| Production DB RTO | ≤ 4 h, business hours | ≤ 2 h | Best effort |
| Storage objects RPO | ≤ 24 h (nightly export to versioned off-project destination) | ≤ 24 h (same; tighten to ≤ 1 h only if upload volume justifies it) | ≤ 7 days (weekly export) |
| Storage objects RTO | ≤ 4 h (restore export into target bucket, verify manifest) | ≤ 2 h | Best effort |
| Staging | Best effort; rehearsal target, not a commitment | Best effort | Best effort |
| Cost | Supabase Pro if not already on it + small object-storage bill (measure via first dry-run) | Pro + PITR add-on (price verify in dashboard) + object storage | Object storage only; accepts unbounded DB loss if on Free |

Explicitly not recommended: staying on Free with no database backups while
real customer records exist, and any option where the only storage copy
lives inside the same Supabase project (project deletion deletes backups).

## Destination + scheduling design (to build after approval; not built here)

- **Destination:** an S3-compatible bucket **outside** the Supabase project
  and ideally outside the provider account, with versioning + lifecycle
  retention, encryption at rest, and credentials scoped to write-new-prefix
  only. A second Supabase project's bucket is the weaker fallback (same
  provider/account blast radius). A local encrypted drive is acceptable
  only as a second copy, not the primary (theft/fire/single-machine).
- **Cadence/retention (proposed):** nightly full export to a dated prefix;
  keep 35 daily exports, then weekly for 12 weeks. Full exports keep
  restore trivial (one manifest, one verify); revisit incremental only if
  measured volume makes full exports expensive — the diff mode already
  reports churn to inform that call.
- **Freshness alert:** if no successful export + verify lands within 26 h,
  alert (same channel as other ops alerts) — a backup that silently stopped
  is the failure mode this whole packet exists to prevent. No
  backup-freshness UI surface until it is backed by this verified data
  (the fictional one was correctly removed in #1607).
- **Secrets:** destination credentials and the Supabase service-role key
  live in the scheduler's secret store, names recorded in the S079
  inventory, values never in the repo, logs, or manifests.

## Restore procedure (storage half; pairs with the DB restore paths)

1. Restore the database first via the existing paths
   (`docs/operations/staging-database-restore.md` rehearsal;
   `docs/operations/BETA_RECOVERY_REHEARSAL.md` mechanics;
   `docs/operations/S048_BETA_ROLLBACK_PLAN.md` for tenant rollback) into a
   **disposable target — never over production in a drill**.
2. Pick the newest export at or before the database restore point (an
   export newer than the DB point reintroduces objects whose rows were
   rolled back; the diff report lists them for a human call).
3. `--verify` the export before uploading anything.
4. Upload `objects/` into the target project's private `project-files`
   bucket preserving paths; confirm bucket posture (`public=false`, zero
   Storage RLS policies) with `scripts/storage-bucket-policy-verify.mjs`.
5. Check both orphan directions: DB rows whose `storage_path` has no object,
   and objects no row references. Zero missing-object rows is the bar.
6. App verification on the restored copy: `/health`, `/ready`, synthetic
   sign-in, own-tenant read, foreign-tenant denial, one photo/document
   open. A restore the app cannot run against is not recovery.
7. Record the receipt: date/operator, main SHA, source ref, restore-point
   timestamp, target id, measured RPO/RTO vs target, counts diff, objects
   verified (count + hash sample), auth orphans, app checks, target
   deletion confirmed, gaps found.

## Drill sequence once serving returns

Phase 0 (Billy, ~10 min, read-only): record plan tier, latest backup time +
retention, PITR on/off, and bucket list for production and staging. If Free:
stop — enabling backups is the spend decision before any drill means
anything. Then: synthetic local rehearsal (existing runner), actual staging
DB restore (existing workflow; retain the receipt this time), **storage
drill on staging synthetic data using this exporter** (seed object + row,
export, delete both in staging, restore to a disposable bucket, verify
SHA-256 + anonymous denial + zero missing-object rows), app verification,
and only then a production-backup restore into a new disposable project
with Billy's per-item approval — the only step that can close S039/S078.
Repeat the drill quarterly and before opening outside beta.

Known remaining gaps this packet does not solve: Auth recovery
(`auth.users`, SMTP, redirect config) is outside every rehearsal;
`tradeos_private` vault-data recovery rule is unstated; the secrets/env
inventory (S079) is still blocked; single-provider copy until the
off-project destination exists.

## Decisions for Billy

1. ~~Pick the RPO/RTO option~~ **DONE Dec 26, 2026:** Option A now
   (24 h / 4 h), Option B PITR gated on outside contractors.
2. **Plan check first (still owed):** confirm production/staging Supabase
   plan tier and backup status (Phase 0, read-only dashboard). Everything
   else prices off this fact. If Free, Pro upgrade = separate spend tap.
3. **Pick the export destination** (Forge rec: versioned S3-compatible
   bucket outside the Supabase account) and its retention — spend, Billy.
4. **Approve the first production dry-run** (list-only; measures count/bytes
   for destination sizing) and then the first production export.
5. **Name the alert owner/channel** for backup-freshness failures.

## Implementation prep (local, Dec 26, 2026 — nothing deployed)

Ready to execute in order once serving returns; each step names its gate:

1. **Phase 0 plan check** (Billy dashboard clicks, read-only): plan tier,
   latest backup + retention, PITR on/off, bucket list, prod + staging.
   Record in the drill receipt. Free ⇒ stop, spend decision first.
2. **Staging storage drill** (no Billy gate beyond serving): seed synthetic
   object + `project_files` row in staging, dry-run exporter, export,
   `--verify`, delete both in staging, restore to disposable bucket,
   SHA-256 + anonymous-denial + zero-missing-object checks. Exporter tests
   re-verified Dec 26: 19/19 pass, fake fetch/temp dirs only.
3. **Destination provisioning** (Billy spend tap): versioned S3-compatible
   bucket outside the Supabase account, encryption at rest, write-new-
   prefix-only credentials in the scheduler secret store (names into the
   S079 inventory, values never in repo/logs/manifests). Retention:
   35 daily exports, then weekly × 12.
4. **Nightly schedule** (build after destination exists): full export to a
   dated prefix + `--verify` in the same run; a run without a verified
   manifest counts as failed. Freshness alert if no successful
   export+verify within 26 h (owner/channel = decision 5 above). No
   backup-freshness UI until backed by this verified data.
5. **First production run** (Billy per-item word): dry-run list-only first
   (count/bytes for sizing), then export with `--founder-approved` +
   exact `--confirm-source-ref`. Never deletes/overwrites, either side.
6. **Quarterly drill + pre-beta drill** per the sequence above; Phase 5
   production-backup restore into a disposable project is the S039/S078
   closer. **PITR enablement (Option B) must land before outside-beta
   invites go out** — treat as a release gate alongside S048 DONE.
