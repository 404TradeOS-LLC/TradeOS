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
  `404TradeOS-LLC/TradeOS` only, with repository permissions
  **Secrets: Read and write** and **Environments: Read and write**
  (and nothing else). Both are required: writing an *environment*
  secret (the Layerbase reader URL below) needs the Environments
  permission — Secrets alone does not cover it. Set an expiry. If the
  token was created with Secrets only, edit it to add Environments
  before dispatching the Layerbase rotation; the workflow preflight
  (below) fails closed, rotating nothing, until it can.

Agents never create, read, or handle either token value; names-only
checks only. Until both exist, dispatches fail closed naming the
missing secret.

For the Layerbase reader rotation (`ABC_CATALOG_READ_DATABASE_URL`,
below), Billy placed the Layerbase API key (`sk_...`) on 2026-12-20 as
the **`abc-sandbox` environment secret `LAYERBASETOKENS`** (verified
names-only). That environment is the correct scope — it already holds
the ABC catalog writer URL — so the Layerbase target runs as a separate
job declaring `environment: abc-sandbox`, while the Vercel/GitHub job
never does. The environment's protection is a main-only branch policy
with no required reviewers (verified 2026-12-20), so a dispatch from
`main` does not wait for an approval click. Do not move or re-place the
key. Whether it is database-scoped or account-scoped is unknown; the
job handles both (below).

Two non-secret identifiers may optionally be supplied as repo
**variables** (Settings → Secrets and variables → Actions → Variables;
repo secrets of the same names also work):

- `LAYERBASE_API_URL` — the per-server API base URL from the ABC
  catalog database's Connect panel, HTTP API tab.
- `LAYERBASE_DATABASE_ID` — the database UUID from the same tab.

When absent, the job discovers them: it probes Layerbase-operated API
hosts only (`https://cedar.cloud.layerbase.dev`, derived from the
database's own hostname, then the documented shared
`https://cloud.layerbase.dev`), requiring the unauthenticated
`GET /health` to identify a Layerbase API server before the key is sent
(a key sent to the wrong Layerbase server returns 401). `GET /v1/me`
then reveals the key scope: an account key lists databases and the ABC
catalog DB is matched by exact hostname; a database-scoped key answers
with its `scopeId` or 403s outside its database path — in that last
case the UUID cannot be discovered and the dispatch fails closed
naming `LAYERBASE_DATABASE_ID` as the one identifier Billy must supply.
Before rotating, the resolved database's hostname is cross-checked
against the ABC catalog host. `GITHUBPAT_TOKEN` (above) must also
exist with both permissions: it writes the resulting `abc-sandbox`
environment secret, which requires Environments write.

## Dispatching a rotation

Actions → "Secret rotation (CI-generated)" → Run workflow, from
`main` (branch dispatches are refused). Inputs:

- `secret_name` — allowlist only: `EMAIL_OUTBOX_SEALING_KEY`,
  `TOTP_SECRET_ENCRYPTION_KEY`, `TOTP_SECRET_ENCRYPTION_KEY_NEXT`,
  `CRON_SECRET`,
  `ABC_CATALOG_READ_DATABASE_URL`,
  `PRODUCTION_STORAGE_VERIFY_DATABASE_URL`,
  `KNOWLEDGE_IMPORTER_DATABASE_URL`. Extend the allowlist
  only by PR.
- `target` — `vercel-preview-staging` (Preview, git branch `staging`),
  `vercel-production`, `github-repo`, a `+github-repo` sync target that
  places the same generated value in both,
  `vercel-preview-staging+github-staging-env` (valid only for
  `CRON_SECRET`: same value to Vercel Preview/`staging` and the GitHub
  `staging` environment secret), or
  `layerbase-abc-sandbox-env` (valid only for
  `ABC_CATALOG_READ_DATABASE_URL`), or
  `storage-verify-reader-staging-rehearsal` /
  `storage-verify-reader-production` (valid only for
  `PRODUCTION_STORAGE_VERIFY_DATABASE_URL`), or
  `knowledge-importer-staging` / `knowledge-importer-production`
  (valid only for `KNOWLEDGE_IMPORTER_DATABASE_URL`; every other
  combination is refused).
- `format` — `base64-32-bytes` (required for the sealing key:
  canonical base64 of 32 bytes) or `hex-32-bytes` (64 hex chars;
  required for the Layerbase reader and the knowledge importer so the
  password is URL-safe;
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

## TOTP_SECRET_ENCRYPTION_KEY procedure

Dedicated AES-256-GCM key sealing enrolled TOTP secrets (dark-flagged
TOTP; design 2026-12-21). Staging and production values must stay
distinct; GitHub sync targets are refused.

1. Initial placement only: dispatch `TOTP_SECRET_ENCRYPTION_KEY` →
   `vercel-preview-staging`, format `base64-32-bytes`, confirmation
   `ROTATE_TOTP_SECRET_ENCRYPTION_KEY`; redeploy staging; run the TOTP
   synthetic evidence. Then the same for `vercel-production` before
   production enrollment is ever enabled.
2. **Never bare-rotate once anyone is enrolled.** Overwriting the
   current key strands every enrolled secret (break-glass for all),
   and preserving it as `_PREVIOUS` inside CI is impossible: the
   placed value is Vercel "sensitive" type, which no API can read
   back. Rotation is therefore **overlap-first** (allowlist extension
   landed in this workflow + `app/modules/auth/totp.ts`):
   dispatch `TOTP_SECRET_ENCRYPTION_KEY_NEXT` → same scope target,
   format `base64-32-bytes`, confirmation
   `ROTATE_TOTP_SECRET_ENCRYPTION_KEY_NEXT`; redeploy that scope.
   New seals and opportunistic re-seals on each successful verify
   move rows onto `_NEXT` while `_CURRENT`/`_PREVIOUS` keep
   unsealing older rows. Retire `_CURRENT` only after a key-id
   census (`select secret_key_id, count(*) from
   user_totp_credentials group by 1`, names/counts only) shows zero
   rows on the old id — users who never verify keep the old key
   load-bearing, so there is no calendar deadline. Losing every key
   that can unseal a row = documented break-glass per enrolled user;
   there is no recovery endpoint.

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
   value: dispatch `CRON_SECRET` →
   `vercel-preview-staging+github-staging-env`, format `hex-32-bytes`,
   confirmation `ROTATE_CRON_SECRET`. The same generated value lands
   in Vercel Preview (git branch `staging`) and as the GitHub
   `staging` **environment** secret `CRON_SECRET`, which the
   dispatch-only caller `.github/workflows/athena-staging-test-alert.yml`
   (declares `environment: staging`) presents as the bearer. Never
   sync staging into the GitHub repo secret, which would break the
   production dispatch cadence; the workflow refuses the
   `vercel-preview-staging+github-repo` combination for `CRON_SECRET`
   during input validation, before any value is generated. Before
   rotating, the job preflights environment-secret write capability
   (dummy `ROTATION_PREFLIGHT_DELETE_ME` write/delete in the `staging`
   environment) and fails closed — nothing rotated — if
   `GITHUBPAT_TOKEN` lacks Environments write. Placement is verified
   names-only in both stores; a failure after the Vercel upsert says
   so and re-dispatch is idempotent (fresh value each dispatch).
4. Redeploy staging (or wait for the next staging promotion
   deployment) so the API picks up the new value, then dispatch
   `athena-staging-test-alert.yml` from `main` with confirmation
   `SEND_ATHENA_TEST_ALERT`. It makes one `?test=true` call to the
   hardcoded staging alias and fails unless exactly one marked test
   email was sent; delivery PASS still requires observing the
   `[TradeOS Athena] TEST: ...` subject in the
   hello@404tradeos.com inbox. Test mode is gated to non-production
   deployments in the route itself and writes no `athena_alerts` row.

## ABC_CATALOG_READ_DATABASE_URL procedure (Layerbase reader, #1331)

Billy approved 2026-12-20. This sets the `abc-sandbox` **environment**
secret `ABC_CATALOG_READ_DATABASE_URL` to
`postgres://tradeos_abc_catalog_reader:<generated>@tradeos-abc-catalog-staging-bald-dust.cedar.cloud.layerbase.dev:5432/tradeos_abc_catalog_staging?sslmode=verify-full`
without anyone seeing the password. (The writer role cannot do this:
it is SELECT/INSERT/UPDATE only and the import preflight asserts it is
not `rolcreaterole` — hence the Layerbase API key path.)

One dispatch does the whole flow, in order:

1. Validates inputs and that `LAYERBASETOKENS` (abc-sandbox
   environment) and `GITHUBPAT_TOKEN` (repo) are provisioned — fails
   closed naming anything missing. Before the password changes, it
   also preflights environment-secret write capability: it test-writes
   and deletes a harmless dummy `abc-sandbox` environment secret
   (`ROTATION_PREFLIGHT_DELETE_ME`, never the real reader URL) with
   `GITHUBPAT_TOKEN`. If that fails — e.g. the PAT lacks Environments
   write — the dispatch fails closed naming the exact permission to
   add, and nothing is rotated.
2. Generates a hex-32-bytes password and masks it and the full URL,
   then resolves the Layerbase API server + database UUID (overrides
   or discovery, see setup above) and cross-checks the database
   hostname. Resolution failure rotates nothing and names the
   identifier(s) Billy must supply.
3. `ALTER ROLE tradeos_abc_catalog_reader WITH LOGIN PASSWORD ...` via
   `POST /v1/databases/<uuid>/query`.
4. `POST /v1/databases/<uuid>/pooler/sync-users` so the pooler accepts
   the new password.
5. Proves the password end-to-end: `psql` as the reader over
   `sslmode=verify-full` (system CA), `SELECT current_user` must return
   `tradeos_abc_catalog_reader` (retried briefly for pooler
   propagation).
6. Only after that proof, stores the URL as the `abc-sandbox`
   environment secret (`gh secret set --env abc-sandbox`, value on
   stdin) and verifies the name is listed. This job declares
   `environment: abc-sandbox` to read `LAYERBASETOKENS`, but maps only
   that secret and `GITHUBPAT_TOKEN` into its env; the environment's
   other secrets are never referenced, and the Vercel/GitHub rotation
   job never declares the environment.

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

## PRODUCTION_STORAGE_VERIFY_DATABASE_URL procedure (storage verify reader, #1477)

The nightly scheduled production storage verification
(`storage-bucket-policy-verify.yml`) cannot use the production GitHub
Environment (Billy's per-run approval cannot run unattended), so it
reads this repo-level secret holding a least-privilege read-only role,
`tradeos_storage_verify_reader`: LOGIN, NOINHERIT, BYPASSRLS (required
because `storage.buckets` has RLS enabled with zero policies — without
it the inventory returns zero rows), `default_transaction_read_only=on`,
USAGE on schema `storage`, SELECT on `storage.buckets` only. The proof
asserts it cannot read `storage.objects`, cannot write either storage
table, and cannot SELECT any public-schema table.

Procedure (rehearse on staging first, always):

1. Dispatch `secret_name=PRODUCTION_STORAGE_VERIFY_DATABASE_URL`,
   `target=storage-verify-reader-staging-rehearsal`,
   `format=hex-32-bytes`,
   `confirmation=ROTATE_PRODUCTION_STORAGE_VERIFY_DATABASE_URL`, from
   `main`. The staging job (no reviewer gate) creates the role in
   staging, proves it over the session pooler, then drops it and stores
   nothing. `GITHUBPAT_TOKEN` is not mapped into this job.
2. Only after the rehearsal passes, dispatch the same inputs with
   `target=storage-verify-reader-production`. This job declares
   `environment: production`, so it waits for Billy's approval click
   (Actions run → Review deployments → production → Approve and
   deploy). It preflights repo-secret write capability with a dummy
   secret, creates/rotates the role, runs the privilege audit and the
   pooler inventory proof, and only then stores the URL as the repo
   secret (names-only verified).
3. Dispatch `storage-bucket-policy-verify.yml` from `main` (or wait for
   the 08:07 UTC schedule) and confirm the scheduled production job
   passes instead of failing BLOCKED.

The admin URL (`STAGING_DATABASE_ADMIN_URL` / `DATABASE_ADMIN_URL`) must
be in Supabase pooler form — the reader pooler host is derived from it,
never guessed; a direct-host admin URL fails closed before anything is
created. If any step after the role password is set fails, the run
error states the password was rotated but the secret was not stored —
re-dispatch the same inputs (fresh password each time, idempotent).
Re-running the production dispatch later is also how the reader
password is rotated; the only consumer reads the repo secret.

## KNOWLEDGE_IMPORTER_DATABASE_URL procedure (document importer, AIE-011)

Billy directed 2026-12-23 ("run the importer"; DOE Building America
batch approved 2026-12-21, Billy reviewer of record). This provisions
the dedicated `tradeos_importer` database role (SELECT/INSERT/UPDATE
on `knowledge_document_passage` only, no DELETE, no other table
grants, no BYPASSRLS) and stores its session-pooler URL as the target
environment's `KNOWLEDGE_IMPORTER_DATABASE_URL` secret, without anyone
seeing the password. `knowledge-import.yml` declares the same
environment to publish committed manifests from `knowledge-manifests/`,
so a production publish also waits on Billy's approval click; staging
publishes run unattended. There is no document-search feature flag in
the code — publishing to an environment is what enables search there,
so staging publishes and passes acceptance before production.

One dispatch per environment, staging first:

1. Dispatch `KNOWLEDGE_IMPORTER_DATABASE_URL` →
   `knowledge-importer-staging`, format `hex-32-bytes`, confirmation
   `ROTATE_KNOWLEDGE_IMPORTER_DATABASE_URL`, from `main`. The job
   (environment: staging, no reviewer gate) preflights
   environment-secret write capability, generates and masks the
   password, then runs the governed joint provisioning SQL
   (`app/scripts/sql/provision-app-role.sql`, passwords on psql stdin
   via `\set`, never argv) as admin: runtime role re-grant + passage
   DML revoke, importer role create/rotate + passage grants +
   ingestion SELECT policy binding, one idempotent run. It then audits
   privileges fail-closed (importer passage-only, runtime
   INSERT/UPDATE/DELETE denied, no role memberships), proves the
   importer over the session pooler with the ingestion flag set, proves
   DELETE is denied, and only then stores the URL as the staging
   environment secret (names-only verified). Inputs it reads from the
   staging environment: `STAGING_DATABASE_ADMIN_URL` (pooler form) and
   `STAGING_APP_DB_ROLE_PASSWORD` (current runtime password, re-grant
   run).
2. Publish the acceptance manifest to staging:
   `knowledge-import.yml`, environment `staging`, manifest
   `knowledge-manifests/doe/doe-manifest-04.json.gz`, pinned
   `expected_digest`, `prove_duplicate=true`, confirmation
   `IMPORT_STAGING`. Acceptance must PASS (counts/digest, duplicate
   no-op, runtime DML denied, withdrawn invisible, two-tenant
   visibility, tenant tables untouched) before the remaining DOE
   manifests publish to staging, and before any production step.
3. Production mirrors staging: dispatch
   `knowledge-importer-production` (environment: production — Billy's
   approval click; reads `DATABASE_ADMIN_URL` +
   `APP_DB_ROLE_PASSWORD`), then publish the same manifest digests via
   `knowledge-import.yml` environment `production`, confirmation
   `IMPORT_PRODUCTION`, each publish waiting on his click.

Re-dispatching either target rotates the importer password and
re-stores the URL; the only consumer reads the environment secret. If
any step after the password is set fails, the run error states the
password was rotated but the secret was not stored — re-dispatch the
same inputs (fresh password each time, idempotent).

## Guardrails and limits

- Dispatch from `main` only; `contents: read` permissions; no
  artifacts. (The storage-verify reader jobs check out `main` to run
  `scripts/storage-verify-reader-provision.mjs`; the Vercel/GitHub and
  Layerbase jobs check out nothing.)
- Ambiguous existing Vercel scope (e.g. an unscoped Preview entry for
  the same key) fails closed — rescope/remove it in the dashboard
  first.
- `VERCELTOKEN` and `GITHUBPAT_TOKEN` are themselves secrets Billy
  places and rotates manually; if either leaks, revoke it first, then
  rotate everything it could have touched. Same for
  `LAYERBASETOKENS`: revoke it in Layerbase, place a fresh key in the
  `abc-sandbox` environment, then re-dispatch the reader rotation.
- This workflow does not weaken the passwords hard gate: human
  passwords are still Billy's to type. It covers machine secrets on
  the allowlist only.
