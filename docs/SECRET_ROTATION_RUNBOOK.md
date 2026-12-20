# Secret rotation runbook (CI-generated)

Billy approved 2026-12-20. `.github/workflows/secret-rotation.yml`
generates a secret inside GitHub Actions and places it via API, so no
agent or human ever sees the value. This replaces manual generation +
copy/paste (the Dec 19, 2026 sealing-key failures were copy corruption:
a 44-character value that was not canonical base64 of 32 bytes).

## One-time setup (Billy, once)

Place two repo secrets in GitHub → repo → Settings → Secrets and
variables → Actions:

- `VERCELTOKEN` — a Vercel access token for the `billykshowalters`
  team. Vercel tokens are account/team-scoped; there is no per-project
  least-privilege option, so treat this token as production-grade:
  set an expiry, and rotate it by replacing the repo secret.
- `GITHUBPAT_TOKEN` — a fine-grained personal access token scoped to
  `404TradeOS-LLC/TradeOS` only, with repository permission
  **Secrets: Read and write** (and nothing else). Set an expiry.

Agents never create, read, or handle either token value; names-only
checks only. Until both exist, dispatches fail closed naming the
missing secret.

For the Layerbase reader rotation (`ABC_CATALOG_READ_DATABASE_URL`,
below) Billy additionally places, once:

- `LAYERBASE_API_KEY` — repo **secret**: a **database-scoped** Layerbase
  API key (`sk_...`) for the ABC catalog database only. In the Layerbase
  dashboard, open the ABC catalog database → Settings / API keys (or the
  Connect panel's HTTP API tab) → generate a database-scoped key. A
  database-scoped key can only reach that one database's
  `/v1/databases/<uuid>/*` endpoints; do not place an account-wide key.
- `LAYERBASE_API_URL` — repo **variable** (Settings → Secrets and
  variables → Actions → Variables): the per-server API base URL shown on
  the same Connect panel HTTP API tab. It is server-specific — copy it
  from the tab for this database, do not guess a shared host.
- `LAYERBASE_DATABASE_ID` — repo **variable**: the database UUID shown
  on the same tab.

The two identifiers are not secret, hence variables; the workflow also
accepts them as repo secrets if placed there instead. Until all three
exist, Layerbase dispatches fail closed naming each missing item.
`GITHUBPAT_TOKEN` (above) must also exist: it writes the resulting
`abc-sandbox` environment secret. Note its Secrets read/write permission
covers environment secrets for this repo.

## Dispatching a rotation

Actions → "Secret rotation (CI-generated)" → Run workflow, from
`main` (branch dispatches are refused). Inputs:

- `secret_name` — allowlist only: `EMAIL_OUTBOX_SEALING_KEY`,
  `CRON_SECRET`, `ABC_CATALOG_READ_DATABASE_URL`. Extend the allowlist
  only by PR.
- `target` — `vercel-preview-staging` (Preview, git branch `staging`),
  `vercel-production`, `github-repo`, a `+github-repo` sync target that
  places the same generated value in both, or
  `layerbase-abc-sandbox-env` (valid only for
  `ABC_CATALOG_READ_DATABASE_URL`; every other combination is refused).
- `format` — `base64-32-bytes` (required for the sealing key:
  canonical base64 of 32 bytes) or `hex-32-bytes` (64 hex chars;
  required for the Layerbase reader so the password is URL-safe;
  `CRON_SECRET` is an opaque bearer compared constant-time, either
  format works).
- `confirmation` — exactly `ROTATE_<secret_name>`.

The job masks the value immediately, never prints it, passes it to
`gh secret set` on stdin (never argv), never prints API response
bodies (Vercel may echo the value), and verifies placement names-only.
The step summary records secret, target, format, timestamp, and result
— never the value.

**Vercel env changes take effect on the next deployment of that
scope.** Rotation alone does not change a running deployment; redeploy
the scope before relying on the new value.

## EMAIL_OUTBOX_SEALING_KEY procedure

Staging and production values must stay distinct; rotate each scope
separately (GitHub sync targets are refused for this secret):

1. Dispatch `EMAIL_OUTBOX_SEALING_KEY` → `vercel-preview-staging`,
   format `base64-32-bytes`, confirmation
   `ROTATE_EMAIL_OUTBOX_SEALING_KEY`.
2. Redeploy staging; run the S074 synthetic invite/reset/portal proof.
   Only proceed when staging issuance + dispatch pass.
3. Dispatch `EMAIL_OUTBOX_SEALING_KEY` → `vercel-production`; redeploy
   production; verify issuance.
4. Pending-row drain: rows sealed under a previous key need
   `EMAIL_OUTBOX_SEALING_KEY_PREVIOUS` until they drain. The first
   CI rotation needs no drain (the Dec 19 values were invalid format,
   so nothing could be sealed under them). For later rotations with
   pending rows, extend the workflow allowlist by PR before rotating —
   do not rotate blind over undrained rows.

## CRON_SECRET procedure

Production and Preview values stay distinct (`.env.example`). The
S074 10-minute dispatch workflow needs the **production** value as the
repo secret, so sync those two together:

1. Dispatch `CRON_SECRET` → `vercel-production+github-repo`, format
   `hex-32-bytes`, confirmation `ROTATE_CRON_SECRET`.
2. Redeploy production so the API picks up the new value; the next
   scheduled `email-outbox-dispatch.yml` run should dispatch instead
   of recording BLOCKED.
3. Staging `CRON_SECRET` (Athena test-alert proof) is a separate
   value: dispatch `CRON_SECRET` → `vercel-preview-staging` only —
   never sync staging into the GitHub repo secret, which would break
   the production dispatch cadence. The workflow refuses the
   `vercel-preview-staging+github-repo` combination for `CRON_SECRET`
   during input validation, before any value is generated.

## ABC_CATALOG_READ_DATABASE_URL procedure (Layerbase reader, #1331)

Billy approved 2026-12-20. This sets the `abc-sandbox` **environment**
secret `ABC_CATALOG_READ_DATABASE_URL` to
`postgres://tradeos_abc_catalog_reader:<generated>@tradeos-abc-catalog-staging-bald-dust.cedar.cloud.layerbase.dev:5432/tradeos_abc_catalog_staging?sslmode=verify-full`
without anyone seeing the password. (The writer role cannot do this:
it is SELECT/INSERT/UPDATE only and the import preflight asserts it is
not `rolcreaterole` — hence the Layerbase API key path.)

One dispatch does the whole flow, in order:

1. Validates inputs and that `LAYERBASE_API_KEY`, `LAYERBASE_API_URL`,
   `LAYERBASE_DATABASE_ID`, and `GITHUBPAT_TOKEN` are provisioned —
   fails closed naming anything missing, before generating anything.
2. Generates a hex-32-bytes password and masks it and the full URL.
3. `ALTER ROLE tradeos_abc_catalog_reader WITH LOGIN PASSWORD ...` via
   `POST /v1/databases/<uuid>/query` on `LAYERBASE_API_URL`.
4. `POST /v1/databases/<uuid>/pooler/sync-users` so the pooler accepts
   the new password.
5. Proves the password end-to-end: `psql` as the reader over
   `sslmode=verify-full` (system CA), `SELECT current_user` must return
   `tradeos_abc_catalog_reader` (retried briefly for pooler
   propagation).
6. Only after that proof, stores the URL as the `abc-sandbox`
   environment secret (`gh secret set --env abc-sandbox`, value on
   stdin) and verifies the name is listed. The rotation job does not
   declare `environment: abc-sandbox`, so that environment's other
   secrets are never exposed to it.

Dispatch inputs: `secret_name=ABC_CATALOG_READ_DATABASE_URL`,
`target=layerbase-abc-sandbox-env`, `format=hex-32-bytes`,
`confirmation=ROTATE_ABC_CATALOG_READ_DATABASE_URL`, from `main`.

If any step after the `ALTER ROLE` fails, the run error states the
password was rotated but the secret was not stored — just re-dispatch
the same inputs; each dispatch generates a fresh password, so the flow
is idempotent and self-healing. After a successful rotation, dispatch
the #1331 RLS evidence workflow (it runs in `abc-sandbox` and reads the
new secret) to close the live-RLS proof. Re-running this rotation later
is also how the reader password is rotated again; nothing else needs
updating because the only consumer reads the environment secret.

## Guardrails and limits

- Dispatch from `main` only; `contents: read` permissions; no checkout,
  no artifacts.
- Ambiguous existing Vercel scope (e.g. an unscoped Preview entry for
  the same key) fails closed — rescope/remove it in the dashboard
  first.
- `VERCELTOKEN` and `GITHUBPAT_TOKEN` are themselves secrets Billy
  places and rotates manually; if either leaks, revoke it first, then
  rotate everything it could have touched. Same for
  `LAYERBASE_API_KEY`: revoke it in Layerbase, place a fresh
  database-scoped key, then re-dispatch the reader rotation.
- This workflow does not weaken the passwords hard gate: human
  passwords are still Billy's to type. It covers machine secrets on
  the allowlist only.
