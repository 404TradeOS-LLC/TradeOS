# Demo data plan — production hello@ org (2026-12-25, local lane)

Status: APPROVED by Billy, December 25, 2026 — export-then-delete as part
of the serving-restore checklist (Forge recommendation below). Nothing
deleted, nothing pushed, and no deletion is authorized before serving
returns and the checklist below passes; Crowell records are untouched
(Condo #3 real, Condo Two STOPPED — never touch). Production serving is
paused (Vercel Fluid Active CPU fair-use pause, ends Jan 23, 2027), so no
production access was used or attempted; inventory below is from the
2026-12-24 fake-data audit (`~/workspace/production-fake-data-audit-dec24/AUDIT.md`)
and the operations record of the Dec 11 creation. Live counts must be
re-verified signed-in after serving returns before any deletion.

## Inventory (as recorded Dec 11, 2026; created at Billy's request via UI)

5 customers + 7 projects in the hello@ org, all "Demo — " prefixed
(exact prefix, em dash), `example.com` emails, `812-555-01xx` phones:

| Customer | Project | State at creation |
|---|---|---|
| Demo — Thompson | paint lead | site visit Dec 15 |
| Demo — Mitchell | kitchen | draft estimate $29,580 |
| Demo — Carter | bathroom | proposal sent $13,520 |
| Demo — Gonzalez | deck | scheduled Dec 21–23, $14,400 |
| Demo — Chen | basement | in progress $36,750 + $1,850 approved change order |
| Demo — Mitchell | pantry | invoice $4,850 partially paid ($2,000) |
| Demo — Gonzalez | porch | $3,275 paid in full |

Consistent with the audit's cross-check (org count 3, customers 7,
projects 14 at knowledge publish = demo + real). Seed script
(`app/db/seed/seed.ts`) is code-only; no evidence it was seeded in
production. Real records (Crowell Condo #3, $770 due; Condo Two — STOPPED,
never touch) carry none of the synthetic markers.

Deletion mechanics (from `app/prisma/schema.prisma`): project children
(estimates, proposals, invoices→payments/line items, change orders, site
visits, tasks, files, jobs, billing plans…) cascade on project delete;
customer children (service addresses, equipment, portal tokens/sessions)
cascade on customer delete; `Project.customer` is `SetNull`, so projects
must be deleted before/with their customers or they orphan. The planner
logs projects first, customers second.

## Keep vs delete

Keep arguments (founder dogfooding, Dec 18 decision; outside beta closed):
- Populated pipeline across every stage (lead → paid) for exercising
  Today, estimates, proposals, invoices, Athena without inventing data.
- Clearly labelled; Athena actuals learning already excludes synthetic
  subjects (`isSyntheticActualsSubject`, example.com / 555 / "Demo — ").
- No outside user can see them while beta is founder-only.

Delete arguments:
- Money views lie during real dogfooding: Mitchell pantry leaves $2,850
  fake receivable; Chen/Gonzalez amounts inflate pipeline/revenue. The
  mission test is "trust the record the next morning" — demo money in the
  same org as Crowell's real $770 undermines exactly that.
- Dec 24 fake-data audit direction: production must not look
  sample-stuffed; Settings scaffold already removed (#1607/#1608).
- Outside-beta cleanliness: must be gone before any outside invite
  (Mike Lockler first) — deleting under time pressure later is worse.
- Recreating demo data is cheap (UI or a future seed variant); the
  export-before-delete step below makes it reversible regardless.

## Forge recommendation (recorded per Dec 7/20 rule)

**Keep while serving is paused (unverifiable anyway), then export-then-
delete as part of the serving-restore checklist — do not wait for outside
beta.** Reasoning: the dogfooding value was real in Dec 11–18 (defect
wave #1404–#1409), but with real Crowell money now in the org and the
fake-data cleanup already decided, the distorted receivables cost more
than the populated-pipeline convenience; staging/synthetic fixtures cover
flow testing. If Billy wants a demo org for showing TradeOS, recreate
demo records in a separate org, never back into hello@.

Billy approved this recommendation on December 25, 2026: keep the demo
records while serving is paused, then export-then-delete as part of the
serving-restore checklist — not deferred to outside beta. The approval
covers that timing and sequence only; it is not an execution. Nothing was
deleted when the approval was recorded, Crowell records stay untouched,
and no deletion happens until serving returns and every checklist step
below passes (signed-in re-audit, archived export, planner `ok` at the
exact 5/7 counts, logged deletion list per governance delegation (g),
Dec 17/20). Serving remains paused until Jan 23, 2027 unless upgraded;
Billy chose stay local / max parallel (bundle not re-pitched).

## Prepared tooling (this lane, dry-run only)

- `scripts/demo-data-cleanup-lib.mjs` — pure classifier/planner.
  Customer eligible only with ALL THREE markers (exact `Demo — ` prefix +
  example.com email + 812-555-01xx phone); project eligible only with
  exact prefix AND a verified demo customer. Any partial marker,
  demo-like name, orphan project, or count beyond the known 5/7 inventory
  refuses the whole plan (fail closed). Real records are never eligible.
- `scripts/demo-data-cleanup.mjs` — CLI over an exported JSON snapshot.
  Default no-op dry-run report + optional log file. `--apply` is refused
  (exit 2): there is no deletion code path in this lane.
- `scripts/__tests__/demo-data-cleanup.test.mjs` — node:test coverage
  incl. Crowell-shaped real records staying kept, marker edge cases,
  plan refusal, and CLI `--apply` refusal.

## Execution checklist (serving-restore; timing approved by Billy 2026-12-25)

1. Signed-in re-audit of hello@ (also owed: Settings #1607/#1608 deploy
   verification): confirm exactly 5 demo customers / 7 demo projects,
   markers intact, no demo record edited into a real one.
2. Read-only export snapshot JSON (customers + projects + full child records for every cascaded child, with childCounts matching the archived arrays — counts alone are not a restore artifact; planner refuses counts-only snapshots)
   → archive as the restore artifact; run planner dry-run; review log.
3. If plan `ok` and counts match 5/7: delete projects then customers
   (reviewed execution step, separate from this dry-run tool), logging
   every deleted id/name per delegation (g).
4. Verify: customer/project lists show only real records; receivables
   reflect only Crowell Condo #3 $770; Condo Two untouched (do not open).
5. Record deletion log + export path in the run report / Notion; update
   this plan's status. Rollback = re-import from the archived export.
