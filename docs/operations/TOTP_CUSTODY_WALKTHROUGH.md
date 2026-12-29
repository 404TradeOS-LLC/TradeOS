# TOTP Custody Walkthrough — Billy's enrollment, gate by gate

Prepared 2026-12-25 (local lane, unpushed). Code: PR #1584 merged dark
2026-12-24, migration `20261224020000_add_totp_full_implementation`, design
`~/workspace/totp-enrollment-design/DESIGN.md`. **Nothing in this document is
done yet.** Each gate below is one step, in order; do not skip ahead. Forge
does the machine steps and verifies each landing; Billy does only the steps
marked **Billy**. No agent ever sees Billy's password, TOTP secret, manual
key, QR, or recovery codes — if a screen shows one of those, it is for
Billy's eyes and authenticator app only.

## What "enrolled" will mean (read once, before Gate 1)

- Signing in needs password **plus** a 6-digit authenticator code, once per
  session (sessions last up to ~30 days, so not every page load).
- **Email password reset never removes or bypasses two-factor.** Losing the
  phone *and* the recovery codes = break-glass manual recovery, not a reset
  link. That is the point of the second factor.
- 10 recovery codes are shown **exactly once**. Each works once. They are the
  only self-service way back in without the authenticator.
- 10 wrong codes in a row locks code entry for 15 minutes (doubling on
  repeats, cap 4 hours). Password sign-in itself is not locked. Stop
  guessing; wait or use a recovery code after the lock expires.
- A code works once only — re-entering the same 6 digits is rejected as a
  replay. Wait for the next code (30-second rotation).

## Gate 0 — Serving is back (Forge verifies, Billy decides nothing)

Vercel serving must be restored and production + staging verified on current
main (`/health`, `/ready`, and a real signed-in page — `/ready` green alone
proved nothing on Dec 14). No TOTP step starts while serving is paused.

## Gate 1 — Migration confirmed applied, staging then production (Forge)

Migration `20261224020000` is additive (new tables/columns, forced RLS
self-only). Forge confirms it is applied on staging, then production (Billy's
production-environment approval click if a migration run needs one — the
usual one-click gate). Until this is confirmed, both flags stay off: the
enforcement gate queries the new tables.

## Gate 2 — Encryption key placed per scope (Forge dispatches, Billy approves)

`TOTP_SECRET_ENCRYPTION_KEY` (name only — value is CI-generated masked,
nobody sees it) is placed via the secret-rotation workflow per
`docs/SECRET_ROTATION_RUNBOOK.md`: staging target first
(`vercel-preview-staging`), production target later
(`vercel-production`), **distinct values per scope**. Also confirm
`SUPABASE_PUBLISHABLE_KEY` (publishable by design) exists on the API project
— without it, password re-entry for the hello@ Supabase-plane account fails
closed and enrollment cannot start. Names/presence only; never values.

**Never bare-rotate this key once anyone is enrolled.** Overwriting it
without preserving the old value as `TOTP_SECRET_ENCRYPTION_KEY_PREVIOUS`
strands every enrolled secret. If the key is ever missing/wrong, the app
fails closed (503 `mfa_unavailable`, audit event
`totp_challenge_failed` / `key_unavailable`) and **recovery codes still
work** — they never depend on the key.

## Gate 3 — Staging evidence green (Forge, synthetic users only)

Flags on **staging only**: `TOTP_ENROLLMENT_ENABLED=true`,
`TOTP_ENFORCEMENT_ENABLED=true` (API project). Run
`app/scripts/beta-evidence/totp-evidence.mjs` with synthetic users, including
the Supabase `session_id` stability-across-refresh leg (design §11.3). No
real account enrolls for evidence. Any fail/gap stops the sequence here.

## Gate 4 — Production flags on, policy still optional (Forge + Billy approval)

On the production API project: `TOTP_ENROLLMENT_ENABLED=true` and
`TOTP_ENFORCEMENT_ENABLED=true`, then redeploy and verify. Enforcement only
affects enrolled users — initially none — and org policy stays `optional`
everywhere, so nobody is forced or locked out by this gate. Order matters:
enrollment flag must be on before/with enforcement; enforcement alone with a
requiring policy would strand unenrolled users at a disabled enrollment
endpoint.

## Gate 5 — Billy enrolls (Billy, ~5 minutes, Forge on standby)

Do this on a device you trust, signed in as the production owner account
(hello@404tradeos.com), authenticator app ready on your phone, and a pen +
paper (or printer) in reach. Do not screen-share this gate.

1. Go to **Settings → Security** (`/settings/security`). The card reads
   **"Two-factor authentication"**. If it says *"Enrollment is not enabled
   yet"*, stop — Gate 4 did not land; tell Forge.
2. In **"Password (re-entry required)"**, type your account password
   yourself. Nobody else types it, ever.
3. Click **"Start enrollment"**. A QR code appears under **"Scan with your
   authenticator app"**, with a manual key below it. This screen is live for
   **10 minutes**; after that it expires and you start over (harmless).
4. Scan the QR with your authenticator app. Confirm the new entry is labeled
   TradeOS with your email. **Do not screenshot the QR or manual key** into
   photos, messages, or notes that sync — anyone with that key can generate
   your codes forever. If the scan fails, type the manual key into the app
   by hand instead.
5. In **"6-digit code"**, enter the current code from the app, then click
   **"Confirm and enable"**. Wrong code: you get 5 tries, then the pending
   enrollment is destroyed and you restart at step 2 — also harmless, nothing
   is half-enabled. Note: confirming signs out your *other* sessions.
6. **"Save your recovery codes"** appears: 10 codes, shown once, never again.
   - Write/print them and store them **offline** (paper in a safe place, not
     only in the phone that holds the authenticator — losing the phone must
     not lose both). The **"Download codes"** button saves
     `tradeos-recovery-codes.txt`; if you use it, move it off the download
     folder to somewhere private/offline and delete stray copies.
   - Do **not** paste the codes into chat, email, Notion, or a screenshot.
     Forge must never see them.
   - Tick **"I saved these codes"**, then click **"Done"**.
7. The card should now read **"Enabled since <date>. 10 recovery codes
   remaining."** Tell Forge only that sentence — no codes, no key.
8. Expect a security-notice email ("two-factor enrolled") in hello@. If it
   does not arrive, tell Forge (notice queueing is best-effort; enrollment
   itself is already recorded).

## Gate 6 — Prove the challenge before trusting it (Billy + Forge)

1. Sign out, sign back in with password. You should land on **`/login/verify`**
   with a **"Code"** field (placeholder `123456 or XXXX-XXXX-XXXX-XXXX`) and a
   **"Verify"** button.
2. Enter a fresh authenticator code → **Verify** → dashboard. (The code you
   used to confirm enrollment will not work again — replay rejection; wait
   for the next rotation.)
3. Do **not** burn a recovery code just to test it unless you accept going to
   9 remaining; the staging evidence (Gate 3) already proved that path. If
   you ever do use one, expect a "recovery code used" email and regenerate a
   fresh set soon after (Settings → Security → **"Regenerate recovery
   codes"**, password + authenticator code required — a recovery code alone
   cannot mint new codes).
4. Dogfood for a few days. Only then, Gate 7.

## Gate 7 — Org policy (Billy's call, later, optional)

Settings → Security → **"Organization policy"**: set **Policy** =
**"Required for owner/admin"**, **Grace days** = 14, password + current code
entered above, **"Save policy"**. You must already be enrolled (the app
refuses otherwise). Crew (dispatcher/technician) stay optional in v1. This
gate is deliberately separate from enrollment — enrolling yourself first and
living with it is the sequence.

## If something goes wrong

- **Lost phone, codes saved:** sign in with password, enter a recovery code
  at `/login/verify`, then Settings → Security → **"Replace authenticator"**
  (password + a code — recovery code accepted), scan the new QR, confirm,
  save the **new** recovery-code set (the old set dies).
- **Locked out (too many wrong codes):** wait out the timer shown; correct
  codes are rejected during lockout too. Password reset will not shorten it
  and will not remove two-factor.
- **"Two-factor authentication is temporarily unavailable" (503):** server
  key problem, not your code. Stop retrying TOTP codes; a recovery code
  still works. Tell Forge — audit trail will show `key_unavailable`.
- **Lost phone AND codes:** no self-service path, by design. Break-glass:
  Billy-approved manual DB intervention with out-of-band identity check and a
  hand-written audit row. No standing admin endpoint exists.
- **Disable** (Settings → Security → **"Disable"**, password + code): only
  while org policy is optional; refused under a requiring policy. Disabling
  deletes the credential and recovery codes outright.

## What never to share

Password, QR code, manual key, 6-digit codes, recovery codes — with anyone,
including Forge, including in screenshots "to show the error". Error text and
the "Enabled since…" sentence are always safe to share.
