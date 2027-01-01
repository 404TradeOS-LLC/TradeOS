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
That is what makes the Dec 24 rollback pair schema-compatible after they
apply — old code ignores new nullable columns/tables, and the SEC-4 revoke
only removes public/anon/authenticated execute while granting
`tradeos_app`, the runtime role both old and new code use.

## Candidate-SHA selection rule (do not pin a stale SHA)

1. Declare a merge freeze window with Billy before restore day.
2. Candidate = main head at freeze. Record it in the release receipt.
3. Candidate must have: exact-head CI green, staging promoted onto it and
   live 200, staging ledger = manifest at candidate, staging attestation
   endpoint reporting candidate SHA + DB ready.
4. Any merge after freeze either restarts candidate selection or is
   explicitly deferred until after restore verification. No silent drift.
5. Dispatch `deploy-migrations.yml` **at the candidate SHA** (workflow
   dispatch from that ref). Do not approve the stale waiting runs
   (52933996629 / 53120570495) unless their head equals the candidate.

## Migration-receipt-before-promotion sequence

The hazard: Vercel production-from-main always builds
(`app/vercel-ignore-build.sh`, `web/vercel-ignore-build.sh` exit 1 for
production/main), independent of the GitHub `production` environment
migration approval. When serving returns, Vercel can promote new code
against a 133-migration schema. The sequence removes that window:

1. **Before serving returns** (migration workflow does not need Vercel):
   Billy approves the candidate-head `deploy-migrations.yml` run in the
   `production` environment (Review deployments — never Cancel; GitHub
   mobile shows only Cancel, use browser). Workflow verifies target ref,
   pre-deploy ledger gate, applies 134–138, provisions app role, verifies
   ledger = manifest. Retain run ID as the migration receipt.
2. Verify production ledger 138/138 from the workflow log (names/counts).
3. When Vercel serving returns: confirm both production deployments
   (API `tradeos-costbook`, web `tradeos-costbook-web`) are READY **and**
   serving the candidate SHA. If Vercel promoted an older/newer SHA,
   redeploy/promote candidate explicitly; do not open access on a
   mismatched pair.
4. Health checks (below), then signed-in read-only smoke, then declare
   restored. Founder-only access until S100 GO regardless.

If serving returns before step 1 completes: treat production as
not-yet-open, apply migrations immediately (additive set is safe under
running new code paths that don't touch the new columns until used; the
risk window is errors on estimator-override/search-suggestions/pricing
snapshot paths, not data loss), then re-verify pair + health.

## Rollback pair and failure paths

- **Rollback pair:** API `37cc90c` + web `eae5f79` (Dec 24 READY pair),
  schema-compatible with the post-migration database per additive analysis
  above. Rollback = Vercel promote/redeploy that pair; no DB rollback.
- **Migration failure mid-run:** stop. Do not promote code. Read workflow
  log; Prisma ledger records finished/unfinished. Fix forward with a new
  migration or complete the partial apply per
  `reconcile-production-migration.yml`; never hand-edit the ledger.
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

S094 slot: rerun performance budgets once on the restored staging
candidate (exact SHA), before or immediately after restore; retain result
either way. Budgets unchanged (2,500 ms median); last retained run
2,637/2,511 ms.

## Batched founder clicks (one window)

1. Paste production service_role into GitHub `backup-production` secret
   (already staged; clipboard warning stands) → production backup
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
