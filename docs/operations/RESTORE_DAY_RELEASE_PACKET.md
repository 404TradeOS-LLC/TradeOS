# Restore-Day Release Packet — Vercel Serving Return (~Jan 23, 2027)

Prepared Jan 1, 2027 (lane F, from the ChatGPT engineering audit fix order).
This packet is preparation only: nothing here executes a restore, deploy, or
migration. It exists so restore day is one candidate, one sequence, one
batched set of founder clicks — not improvisation while production is down.

## Verified state at preparation (Jan 1, 2027)

- Main: `1e731ad67` (#1833). PR queue: 0 open.
- Migration manifest: **138** (`app/prisma/migration-manifest.json`).
- Staging ledger: **138/138 applied**, verified by
  `deploy-staging-migrations.yml` run 53120591953 (success, Jan 1 09:39Z,
  head `e3bea6a45`).
- Production ledger: **133 applied** (engineering audit read-only comparison,
  Jan 1, zero checksum mismatches, zero unfinished/untracked). Production
  has not been migrated since; two production migration runs sit unapproved:
  run 52933996629 (waiting since Dec 31, head `3d299400c`) and run
  53120570495 (pending Jan 1, head `e3bea6a45`, manifest 138). Approving a
  stale-head run applies that head's manifest — see candidate rule below.
- Production serving: Vercel fair-use pause, both projects 402
  `DEPLOYMENT_DISABLED`, ends ~Jan 23, 2027. Last READY production pair
  (Dec 24): API `37cc90c`, web `eae5f79` — 115/117 commits behind main at
  Jan 1 monitor check (drift issue #1531).
- Render staging live, promoted onto main, root/login 200.

## Pending production migrations (in order, all staging-proven)

| # | Migration | Shape | Staging evidence |
|---|-----------|-------|------------------|
| 134 | `20261231120000_lane_d_s088_s089_s092_s093` | 3 tables, 4 columns, 4 indexes, 1 backfill update; dark flags OFF | run 53089163524 |
| 135 | `20261231233000_add_athena_search_suggestions_html` | 1 nullable column | run 53089163524 |
| 136 | `20261231235900_add_proposal_estimator_override` | 1 nullable column | run 53092432657 |
| 137 | `20270101040000_add_estimate_line_pricing_snapshot` | 1 nullable column | run 53119311749 |
| 138 | `20270101050000_revoke_public_execute_secdef_helpers` | grant-only revoke/grant, reversible | run 53120591953 |

All five are additive or grant-only: no drops, no destructive rewrites.
Old code ignores new nullable columns/tables, and the SEC-4 revoke only
removes public/anon/authenticated execute while granting `tradeos_app`.
That covers 134-138 only — it does NOT prove the Dec 24 pair compatible
with the full current schema (see rollback caveat below).

## Candidate-SHA selection rule (do not pin a stale SHA)

1. Declare a merge freeze window with Billy before restore day.
2. Candidate = main head at freeze. Record it in the release receipt.
3. Candidate must have: exact-head CI green, staging promoted onto it and
   live 200, staging ledger = manifest at candidate, staging attestation
   endpoint reporting candidate SHA + DB ready.
4. Any merge after freeze either restarts candidate selection or is
   explicitly deferred until after restore verification. No silent drift.
5. First clear the concurrency group: `deploy-migrations.yml` runs in
   group `deploy-migrations-production` with cancel-in-progress false, and
   stale waiting run 52933996629 holds it (53120570495 pending behind it).
   Operator rejects/cancels those stale waiting/pending runs (never cancel
   a migration actually in flight) and confirms none remain.
6. Dispatch `deploy-migrations.yml` **from `main` during the freeze** —
   `scripts/verify-production-migration-target.mjs` rejects any
   `GITHUB_REF` other than `refs/heads/main`, so a SHA/tag dispatch cannot
   reach the migration step. Before approving, verify the run's head SHA
   equals the recorded candidate; if main moved, restart candidate
   selection. Do not approve stale runs unless head equals candidate.
7. Classify any migration after 138 (added between packet preparation and
   freeze) for additive shape and rollback compatibility before approval;
   counts below refer to the candidate manifest, not a fixed 138.

## Migration-receipt-before-promotion sequence

The hazard: Vercel production-from-main always builds
(`app/vercel-ignore-build.sh`, `web/vercel-ignore-build.sh` exit 1 for
production/main), independent of the GitHub `production` environment
migration approval. When serving returns, Vercel can promote new code
against a 133-migration schema. The sequence removes that window:

1. **Before serving returns** (migration workflow does not need Vercel):
   Billy approves the candidate-head `deploy-migrations.yml` run in the
   `production` environment (Review deployments — never Cancel the
   approval; GitHub mobile shows only Cancel, use browser). Workflow
   verifies target ref, pre-deploy ledger gate, applies pending
   migrations, provisions app role, verifies ledger = candidate manifest.
   Retain run ID as the migration receipt. Verify provisioning actually
   ran in the log — `deploy-migrations.sh` skips it when
   `APP_DB_ROLE_PASSWORD` is absent; a green run alone does not prove
   runtime grants.
2. Verify production ledger names/count match the candidate's
   `migration-manifest.json` from the workflow log.
3. When Vercel serving returns: confirm both production deployments
   (API `tradeos-costbook`, web `tradeos-costbook-web`) are READY **and**
   serving the candidate SHA. If Vercel promoted an older/newer SHA,
   redeploy/promote candidate explicitly; do not open access on a
   mismatched pair.
4. Health checks (below), then signed-in read-only smoke, then declare
   restored. Founder-only access until S100 GO regardless.

If serving returns before step 1 completes, enforce a traffic hold —
"not-yet-open" does not stop Vercel serving an auto-promoted candidate,
and candidate code selects columns (e.g. `estimator_override_json`) that
do not exist pre-migration. Immediately repoint both production aliases
to the Dec 24 traffic-hold pair and verify they serve it, apply
migrations, then promote the candidate pair and re-verify. Release the
hold only after migration receipt + health checks pass.

## Rollback pair and failure paths

- **Rollback / traffic-hold pair:** API `37cc90c` + web `eae5f79`
  (Dec 24 READY pair). Caveat: compatibility with the full current schema
  is NOT proven — migrations 116-133 already apply in production, and
  `20261224230000_harden_resend_delivery_journal_rls` drops webhook
  INSERT/UPDATE policies the Dec 24 code's direct journal writes relied
  on, so outbound journaling/webhook status updates would fail on the old
  pair. Treat it as a traffic-hold pair with known email-journal
  degradation, not a clean rollback; name a clean rollback target only
  after rehearsal against the candidate schema passes, otherwise
  roll-forward fix is the recovery path. No DB rollback either way.
- **Migration failure mid-run:** stop. Do not promote code. Read workflow
  log; Prisma ledger records finished/unfinished. Fix forward with a new
  migration or complete the partial apply via a separately reviewed
  recovery procedure for the actual failed migration (never
  `reconcile-production-migration.yml` — that one-time workflow only marks
  the historical `20260728120000_add_settings_asset_uploads` applied and
  cannot repair 134-138); never hand-edit the ledger.
  Destructive rollback is prohibited (see DEPLOYMENT_GUIDE rollback
  guidance: prefer roll-forward).
- **Code failure after promotion:** roll back to the Dec 24 pair, keep
  schema, diagnose on staging, new candidate through the same sequence.
- **Health failure with correct SHA:** check `/ready` projectRef is
  production (`kssaceuetdjwfqnbzhly`); wrong ref = stop, env fault, do not
  serve. Portal sealing: Render-sealed outbox rows need the sealing key as
  `EMAIL_OUTBOX_SEALING_KEY_PREVIOUS` on Vercel or drain first.
- **Prisma 7 first production runtime is this deploy.** Watch logs for
  P1000/P1001, prepared-statement (42P05), pool timeouts in the first
  hour; staging displacement proof passed Jan 1, production pooler path
  is the unproven leg.

## Verification checklists

Health (unauthenticated):
- [ ] API `/health` 200, commit = candidate
- [ ] API `/ready` 200, status ready, database ok, schema ok,
      projectRef = production ref
- [ ] Web root 200, login page 200
- [ ] Synthetic bogus login returns 401 (DB path through Prisma 7)
- [ ] Log sweep: no P1000/P1001/42P05/pool errors

Signed-in read-only smoke (Billy watching, his password):
- [ ] Owner sign-in, Today loads
- [ ] Customer/project/estimate/proposal/invoice lists render real data
- [ ] Estimator identity on proposal; D10 override modes if exercised
- [ ] Athena responds; References citation renders
- [ ] No sends, no edits to real records during smoke

S094 slot: rerun performance budgets once on the restored Vercel staging
deployment, before or immediately after restore; retain result either
way. Record the staging deployment SHA separately — staging promotion
merges main with a staging-only delta, so its SHA differs from the
candidate main SHA; S094 correlates the deployed staging SHA, whose
relationship to the candidate must be verified and recorded. Budgets
unchanged (2,500 ms median); last retained run 2,637/2,511 ms.

## Batched founder clicks (one window)

1. Verify `backup-production` environment allows deployments from `main`
   only (per BACKUP_NIGHTLY_WORKFLOW.md; without it any branch can read
   its secrets), then paste production service_role into its
   `BACKUP_SUPABASE_SERVICE_ROLE_KEY` secret (already staged; clipboard
   warning stands) → production backup
   dry-run/execute/restore-verify approvals → nightly enable decision.
   Ideally before restore day; OPS-1 gate.
2. Approve candidate-head production migration run (Review deployments).
3. Signed-in smoke password + watching.
4. Gemini billing link (Athena grounding) — independent, any time.

## Release receipt template

Record at restore: candidate SHA, migration run ID + ledger counts,
API/web deployment IDs + SHAs, health/ready outputs, smoke result,
S094 run ID, rollback pair confirmation, timestamp, operator.
File it with this packet; update CURRENT_STATE and drift issue #1531.
