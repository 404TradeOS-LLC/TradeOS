---
status: current
owner: platform
last_verified: 2026-12-04
related_docs:
  - docs/REPOSITORY_GOVERNANCE.md
  - docs/operations/staging-runtime-parity.md
  - docs/modules/team-time.md
---

# Crew GPS staging acceptance

The [crew GPS candidate](https://github.com/404TradeOS-LLC/TradeOS/pull/1294) is selected by its full current PR head SHA. The runner pins the reviewed migration `20261204183000_add_team_time_live_locations` to SHA-256 `637dc63aaa065d64d01a8e1a55360ff4bc6a07699c217750282782e87de8452c` and apply additionally requires that exact PR head to be approved in the staging Environment. The Stop-fence revision of the Edge entrypoint has SHA-256 `8aa3174043eb844d6f5cf547230eeb758c282b0028757d778e97a212e4608f77`. Verify Edge source identity against the same candidate before deploying. On December 4, staging reported the GPS migration and table absent and Team & Time Edge v7 with JWT verification enabled.

## Protected migration

1. Run **Preflight or apply staging crew GPS migration** from `main` in `preflight` mode with the full reviewed source SHA. The GitHub staging Environment must approve the job. The job compares the full ledger checksums with trusted main plus the pinned GPS SQL and reports any unrelated pending migration, drift or partial schema.
2. Review a successful preflight and confirm the staging window. Set the protected staging Environment variable `STAGING_CREW_GPS_APPROVED_SHA` to that same full SHA. Dispatch from `main` in `apply` mode with confirmation `APPLY_STAGING_CREW_GPS`; keep the staging reviewer gate. The runner checks the live PR head again and verifies the selected staging database identity.
3. Retain the run showing that the GPS migration is recorded, browser and app roles have no table access, the service role can operate, both shift triggers are enabled, and the Stop fence and RPC privileges match the migration. If the head, ledger or approval changes, rerun preflight. Stop if the trusted main inventory has any unrelated pending migrations. Remove the one-time SHA approval after use.

## Correlate Edge and web

1. Preserve the deployed Team & Time Edge source, version, and JWT setting for rollback. Deploy the exact reviewed `supabase/functions/team-time/index.ts` only to the designated staging project. Keep JWT verification. Re-fetch the deployed source and capture its checksum and function version. Compare source bytes rather than comparing a bundle hash with a file hash.
2. Use a protected Vercel Preview for the exact PR head. Confirm its effective Supabase and backend bindings are the approved staging identities before opening a session. Accept only a web deployment whose runtime identity reports the exact GPS PR commit. Keep the shared staging alias on its independently verified release candidate during the pilot. The web candidate must use the staging project that owns the verified Edge deployment and migration.
3. Record the exact commit, immutable deployment ID and URL, backend and database identities, Edge version and source checksum, and successful migration run. A Git branch name or Vercel READY state alone cannot establish runtime identity.

## Signed-in acceptance

- Use assigned synthetic workers and supervisor accounts in two staging tenants. Capture explicit phone opt-in, location permission denied and allowed, supervisor map pin and last seen update, Stop and clock-out. Verify a closed or unassigned shift cannot publish. Verify the alternate tenant and non-supervisor cannot list or modify the first tenant's GPS. Use synthetic locations for retained evidence.
- An approved test shift must remain available to payroll. Generate a pay-period CSV using the existing approved-hours workflow. Verify totals, worker type and job identifiers, and verify that GPS coordinates, accuracy and share identifiers are absent from the export.
- Retain passing two-tenant evidence from a GitHub Actions run correlated to the full candidate SHA, without session material or real worker coordinates. After confirming that result, a repository admin records the exact unedited staging attestation on #1294 in the PR Commander format. Keep the PR drafted while coverage, isolation or deployment identity is unresolved.

For rollback, disable candidate access and restore the prior staging Edge source with JWT verification. Stop collecting new points. Preserve the additive migration and ledger for a separately reviewed cleanup.
