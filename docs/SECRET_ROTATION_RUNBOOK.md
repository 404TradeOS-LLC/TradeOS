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

## Dispatching a rotation

Actions → "Secret rotation (CI-generated)" → Run workflow, from
`main` (branch dispatches are refused). Inputs:

- `secret_name` — allowlist only: `EMAIL_OUTBOX_SEALING_KEY`,
  `CRON_SECRET`. Extend the allowlist only by PR.
- `target` — `vercel-preview-staging` (Preview, git branch `staging`),
  `vercel-production`, `github-repo`, or a `+github-repo` sync target
  that places the same generated value in both.
- `format` — `base64-32-bytes` (required for the sealing key:
  canonical base64 of 32 bytes) or `hex-32-bytes` (64 hex chars;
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

## Guardrails and limits

- Dispatch from `main` only; `contents: read` permissions; no checkout,
  no artifacts.
- Ambiguous existing Vercel scope (e.g. an unscoped Preview entry for
  the same key) fails closed — rescope/remove it in the dashboard
  first.
- `VERCELTOKEN` and `GITHUBPAT_TOKEN` are themselves secrets Billy
  places and rotates manually; if either leaks, revoke it first, then
  rotate everything it could have touched.
- This workflow does not weaken the passwords hard gate: human
  passwords are still Billy's to type. It covers machine secrets on
  the allowlist only.
