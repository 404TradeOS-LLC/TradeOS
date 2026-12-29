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

---

## Lane 4 advance — Dec 26, 2026 evening (local, unpushed, zero deploys)

Everything below was built/prepped without Billy, spend, secrets, or any
production/staging touch. It does not close S039/S078 and does not change
the approved targets or gates above.

### Exporter hardening + restore-verify + freshness (built, tested)

- **Exporter** (`scripts/storage-backup-export.mjs`): bounded retry
  (3 attempts, backoff, `Retry-After` capped) on transient 429/5xx/network
  failures only — auth/404/size-lies never retry; pagination non-progress,
  duplicate-folder, depth/prefix-count, and separator-in-name guards;
  content-length must equal listed size; local source re-stat at read time
  (swap/resize after inventory aborts); control-char / trailing-dot-space /
  non-NFC / oversize path refusal; owner-only 0700/0600 output regardless
  of umask; fsync per file; manifest published atomically (temp + rename,
  stray temp fails verify); malformed `--previous-manifest` is BLOCKED,
  not a crash. `validateManifest` is now the single structural check
  (schema, kind, complete, exportedAt, source ref/bucket, duplicate and
  case-colliding paths, SHA-256 format, totals) shared by verify, restore,
  and freshness. `--verify` additionally refuses stray export-root entries
  and symlinks at any depth (a symlinked parent directory previously let
  verify hash files outside the export), and hashes chunked, not whole-file.
- **Restore-verify** (`scripts/storage-backup-restore.mjs`, new): dry-run
  by default; the export must verify before anything is planned;
  `--row-paths rows.json` (array of strings or `{storage_path}` rows)
  checks both orphan directions — rows referencing missing objects FAIL,
  unreferenced objects are reported (FAIL only under `--strict-orphans`);
  `--execute` materializes objects into a fresh target create-exclusive,
  re-hashes every copy and the whole tree against the manifest, and can
  write a counts-only receipt (no object paths) outside the target. It
  holds no credentials and uploads nothing: bucket upload, posture check,
  and anonymous-denial proof remain gated drill steps.
- **Freshness checker** (`scripts/storage-backup-freshness.mjs`, new):
  read-only; an export counts only if it verifies *now* and (with
  `--expected-ref`) came from the expected project; newest verified export
  older than 26 h, future-dated beyond 5 min skew, or no verifiable export
  at all are FAIL (exit 1); usage errors BLOCKED (exit 2); `--json` emits
  one alert-ready line (ages/counts/manifest-hash prefix, never paths).
- Tests: 35/35 (`npm run storage:backup:test`; fake fetch + temp dirs
  only, no network/credentials) — 19 exporter + 16 restore/freshness/
  hardening. Synthetic end-to-end drill run locally Dec 26: export →
  verify PASS → restore with row-paths → RESTORED + RE-VERIFIED →
  freshness PASS (exit 0). New scripts wired in `package.json`
  (`storage:backup:restore`, `storage:backup:freshness`) and `pr:test`.

### Phase 0 dashboard click script for Billy (read-only, ~10–15 min)

Goal: record plan tier, backup state, PITR state, bucket list, and sizes
for production + staging. **Read-only: do not click Restore, Enable,
Upgrade, Delete, Reset, or reveal/copy any API key.** If a page shows a
key, don't screenshot it. Prices below were docs-checked Dec 26, 2026
(Supabase backups docs) — the dashboard figure at click time wins.

1. Go to `supabase.com/dashboard` and sign in as the owner account
   (**hello@404tradeos.com** — check the avatar/account email first; the
   wrong account shows an empty lookalike workspace). If Google sign-in
   prompts, stop and hand back — no Google sign-in from the cloud browser.
2. **Organization plan:** on the dashboard home, note the organization
   name and plan badge (Free / Pro / Team). If no badge is visible, open
   the organization switcher → **Settings → Billing** and read
   **Current plan** and the next invoice date/amount. Screenshot; change
   nothing (especially not the payment method).
3. **Identify production:** open the project you believe is production →
   gear icon **Project Settings → General**. Read **Name**,
   **Reference ID**, and **Region**. Production must read
   `kssaceuetdjwfqnbzhly`; staging is `qfbgdkbamfaasmtjfyru`. If the ref
   doesn't match the name you expected, trust the ref and note it.
4. **Database backups:** left sidebar **Database → Backups**. On the
   scheduled/daily backups list, record the **newest** backup date/time,
   the **oldest** date shown, and how many backups are listed. Open the
   **Point in time** tab/section if present and record the earliest and
   latest recovery points — or that it says PITR is not enabled / offers
   an upgrade. **Do not click Restore on any row.** Screenshot.
5. **PITR + compute add-ons:** **Project Settings → Add-ons**. In the
   **Point in Time Recovery** row, record enabled/disabled, the retention
   if enabled (7/14/28 days), and the price shown if disabled
   (docs list ~$100/mo for 7 days, ~$200/14, ~$400/28, billed hourly,
   not covered by the Spend Cap — verify against what's on screen).
   Record the compute size shown. Select/confirm nothing. Screenshot.
6. **Storage buckets:** left sidebar **Storage**. Record every bucket
   name and its **Public/Private** badge (expect the single private
   `project-files`). Screenshot the bucket list only — don't open folders
   of customer files, don't download or delete anything. If bucket
   settings show a file-size limit or allowed MIME types, note them
   without changing them.
7. **Sizes:** **Project Settings → Usage** (or organization Billing →
   Usage if that's where it lives): record database size, storage size,
   and egress for the current period. These size the destination cost.
8. **Repeat steps 3–7 for staging** (`qfbgdkbamfaasmtjfyru`).
9. **Report back** (one message): org plan; per project — name, ref,
   region, newest/oldest backup + count, PITR on/off + retention + price
   shown, compute size, bucket list with public/private, DB/storage sizes.

Decision tree off the answers: **Free** → stop; no automatic DB backups
exist and PITR is unavailable — Pro (~$25/mo per org + compute, verify in
dashboard) is Billy's separate spend tap before any drill means anything.
**Pro, no PITR, newest backup <24 h old** → Option A database leg is met
(7-day daily retention); storage export + destination is the remaining
build; PITR stays the pre-outside-contractor gate. **PITR already on** →
record retention; daily backups are replaced by PITR, storage gap is
unchanged. Any public bucket or unexpected bucket → flag immediately,
change nothing until reviewed.

### Destination comparison (35 daily + 12 weekly, outside Supabase)

Retention math first: nightly **full** exports kept 35 daily + 12 weekly
means ~47 full copies retained in steady state, so retained volume ≈
47 × dataset size until/unless dedup is added. Dataset size is unmeasured
until the first production dry-run (Billy per-item); examples below are
illustrative. List prices checked Dec 26, 2026 against vendor pages/docs
— **unverified for Billy's account/region/taxes; confirm at signup.**
Request fees are negligible at this scale on all three.

| | Backblaze B2 (Forge rec) | Cloudflare R2 | AWS S3 Standard |
|---|---|---|---|
| Storage list price | $6.95/TB-mo (~$0.00695/GB) | $0.015/GB-mo now, **$0.0185 from Jan 1, 2027** for new subscriptions | $0.023/GB-mo (first 50 TB) |
| Egress (restore) | Free up to 3× average stored, then $0.01/GB | Free | $0.09/GB after 100 GB/mo free |
| Versioning | Buckets versioned by default | **No S3 versioning** (dated prefixes compensate) | Yes, opt-in |
| Immutability | S3 Object Lock, governance + compliance, 1–3,000 days | Native bucket-lock rules (not S3 Object Lock API) | S3 Object Lock, governance + compliance |
| Lifecycle | Hide/delete old versions, ≤100 rules/bucket | Expire/transition, ≤1,000 rules | Full lifecycle + storage classes |
| Scoped credentials | Bucket-scoped application keys; can omit delete capability | Bucket-scoped API tokens; delete cannot be excluded | IAM policies; can deny delete explicitly |
| Example: 1 GB dataset (~47 GB retained) | ~$0.33/mo | ~$0.87/mo at 2027 rate | ~$1.08/mo |
| Example: 10 GB dataset (~470 GB) | ~$3.27/mo | ~$8.70/mo | ~$10.81/mo |
| Example: 50 GB dataset (~2.35 TB) | ~$16.33/mo | ~$43.48/mo | ~$54.05/mo |

Recommendation: **Backblaze B2** — cheapest retained copy, real
versioning + Object Lock, restore egress free at any plausible size
(one copy ≪ 3× retained), and the nightly key can be issued **without
delete capability** so a compromised scheduler cannot erase history;
lifecycle rules (server-side) do the expiry. R2's free egress doesn't
offset 2.7× storage cost plus missing versioning/delete-scoping. S3 is
the fallback if AWS IAM/audit familiarity ever outweighs 3.3× cost.
A second Supabase project stays rejected as primary (same account blast
radius; project deletion deletes its backups). Wasabi was not priced in
this pass (minimums/retention-fee structure need a live check) — treat
as unverified, not shortlisted.

Provisioning shape when Billy approves spend (next lane builds the
uploader; nothing here is authorized yet): private bucket, Object Lock
enabled **at creation** (it cannot be added later on B2/S3), governance
mode first (compliance mode is irreversible — separate Billy call after
a proven drill), per-prefix retention ≤ lifecycle age (daily prefix
locked ~35 days, weekly ~84 days; lock must never block lifecycle
expiry), lifecycle hide+delete of old versions so versioning doesn't
silently grow the bill, provider SSE on, region chosen at signup
(B2 region cannot change later — US East is the default pick to confirm),
nightly key bucket-scoped write+list+read with **no delete**, admin key
held by Billy/offline, key names into the S079 inventory, values only in
the scheduler secret store. Upload order is part of the contract:
objects first (create-only, fail if the dated prefix exists), then
`MANIFEST.sha256`, then `manifest.json` **last** as the commit marker —
a prefix without a manifest is not a backup. Revisit dedup
(content-addressed/incremental) if the dataset passes ~20 GB or the B2
bill passes ~$10/mo; full exports keep restore to one manifest + verify
until then.

### Freshness-alert design (checker built; wiring after destination)

- **Nightly run** (scheduler TBD with destination): export to a dated
  prefix → `--verify` locally → upload (manifest last) → readback check
  (manifest + hash sample; full readback weekly) → run
  `storage-backup-freshness --json --expected-ref <prod ref>` against the
  local export root → ping the external dead-man's switch **only on full
  success**. A run without a verified manifest is a failed run.
- **Independent check:** the freshness checker also runs every 6 h
  outside the nightly job, so a hung/dead nightly is caught by age, not
  by its own silence. Thresholds: **alert at >26 h** since the newest
  verified export (RPO ≤24 h + 2 h grace); **immediate alert** on any
  nightly failure exit (export/verify/upload/readback), without waiting
  for the age threshold; **warn at 20 h** if no new export has started
  (catches scheduler drift before the breach).
- **Dead-man's switch:** because a dead scheduler cannot alert about
  itself, success pings an external monitor (healthchecks-style) with a
  26 h period + 2 h grace; a missed ping alerts through a channel that
  does not depend on the scheduler host. Provider choice is Billy's
  (decision 5: owner/channel) — free tiers exist; no spend assumed.
- **Alert content:** age of newest verified export, its object/byte
  counts, manifest SHA-256 prefix, source ref, failing stage + exit code,
  and the runbook link. Never object paths, customer names, or secret
  values. Repeat every 4 h until acknowledged; acknowledgement and
  resolution are recorded in the drill/ops log, not just dismissed.
- **Anti-noise / proof:** one test alert monthly (forced stale check in
  a sandbox exports dir), alert path exercised in every quarterly drill,
  and the first week of nightly runs watched manually before the alert
  is trusted. No backup-freshness UI surface until it renders this
  verified data (the fictional one removed in #1607 stays removed).

### Updated sequence (gates unchanged)

Phase 0 click script above (Billy, read-only) → staging storage drill
using exporter + restore-verify (seed synthetic object + row, export,
verify, delete both in staging, restore-verify locally, then gated
upload to a disposable bucket + posture/anonymous-denial/app checks) →
destination provisioning (Billy spend tap; B2 shape above) → uploader +
nightly schedule + freshness wiring (alert owner/channel = Billy
decision 5) → first production dry-run then export (Billy per-item) →
quarterly + pre-beta drills; Phase 5 disposable-project restore remains
the only S039/S078 closer, and PITR enablement remains a hard gate
before outside contractors.
