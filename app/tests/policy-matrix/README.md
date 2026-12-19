# Policy matrix — Suite A (PR-gating)

Audit fix-order Step 7 (bug-class audit Dec 19, 2026, Sweep 5; Billy
approved the fix order Dec 19, 2026 01:59 EST).

## What this is

`matrix.ts` declares the permission surface of every public-schema table:
RLS enabled/forced, the exact policy inventory, and — for behavioral
tables — the expected select/insert/update/delete outcome for every
session plane (anon, owner, admin, dispatcher, estimator, technician,
viewer, foreign tenant, disabled membership, portal session, login-lookup
plane, Resend webhook plane, background job identity, service plane).

`../policy-matrix.integration.ts` enforces the declaration in the existing
`test:integration` infrastructure (disposable Postgres, real migrations,
real `tradeos_app` role provisioning), which already runs on every PR that
touches `app/` via the Verify repository workflow's app-integration job.
No new CI job was needed.

Two enforcement layers:

1. **Completeness guard** — enumerates `pg_tables` (RLS flags) and
   `pg_policies` at runtime and diffs them against the declaration. Any
   undeclared RLS table/policy, stale declaration, or policy change
   (name/command/permissive/roles) fails with a diff table plus the actual
   policy inventory. New tables cannot ship undeclared.
2. **Behavioral cells** — for behavioral tables, every op × role cell is
   executed against the real policies in a rolled-back transaction.
   Failures print `surface | op | role | expected | actual | policies`.

Behavioral coverage prioritizes money, tokens, memberships, project
files, invoices/payments, jobs/crew/site visits/expenses, settings/brand,
invites, reset/portal tokens, Athena core tables, and the email delivery
journal. Remaining tables are declared `coverage: "pending"` with a
reason; their policy inventory is still guard-enforced, and extending
behavioral coverage is a matter of adding fixtures + cells.

## Known gaps

Where actual behavior differs from secure/intended behavior, cells assert
the actual behavior and carry a `KNOWN-GAP` tag (registry in `matrix.ts`).
A tag is a finding to fix, not a blessing: the fix PR flips the cell and
removes the tag. The suite also asserts every gap id is used and counts
them, so gaps cannot silently accumulate or vanish.

## Maintenance

- Adding a table or policy: declare it here in the same PR (the guard
  fails otherwise). Prefer behavioral coverage for tenant/money/token
  surfaces.
- Changing a policy: update the inventory and any affected cells in the
  same PR. Matrix changes are security changes and should get security
  review.
- Never weaken a cell to make the suite pass. If behavior changed
  intentionally, say so in the PR; if it changed unintentionally, you
  found a bug.

## Suite B — not in this PR

Suite A covers the app-table RLS plane only. The Storage/PostgREST plane
(single private `project-files` bucket, zero Storage policies by design,
service-role access after app authorization — the plane where #1473 hid)
is **Suite B**, deliberately separate:

- Local Supabase stack CI job on PRs touching storage code/migrations:
  bucket created per declared spec; anon/authenticated/service matrix
  asserted against `storage.objects`.
- Staging probe modeled on `abc-catalog-rls-evidence.yml`: dispatch-only,
  staging secrets, non-production assertion, synthetic
  `policy-matrix/<run-id>/` objects, assert bucket private + zero-policy
  inventory matches declaration, anon/authenticated denied, service
  allowed, fixtures deleted and verified, fail-closed on absent secrets;
  nightly + on-demand.
- App-layer companion: foreign/read-only calls to the file proxies and
  upload actions must 404/403 before any service-role touch.

Until Suite B lands, Storage drift coverage depends on the Step 4
scheduled bucket/policy verification check (PR #1477, in flight at the
time of writing); before it merges, no scheduled Storage bucket/policy
drift check exists.
