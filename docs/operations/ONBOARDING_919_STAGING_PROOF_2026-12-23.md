# #919 Onboarding / Recovery — Staging Proof Receipt (2026-12-23)

Retained evidence for the onboarding surface left unproved after PR #919
("fix(web): classify password-reset failures and use bare /auth/confirm
redirect", merged 2026-11-04 as `e22c3b71`). #919's own two follow-ups
(staging redirect-allowlist confirmation and a live staging reset) were
proved under #925 (closed 2026-12-14). This run proves the wider
first-run onboarding remainder that #919 never covered.

- Environment: staging only. Staging API `/health` commitSha
  `2099044a6b048af19dee45eb1aaf731e623735dc`, `/ready` HTTP 200 at run time.
- Final run: 2026-12-24T00:38:20Z (2026-12-23 evening EST), headless
  Firefox (Playwright) against the real staging web UI.
- Identities: synthetic plus-alias mailbox identities and clearly labelled
  "Delete Me" synthetic organizations only. Synthetic passwords were
  generated in memory and never recorded. No production records, no real
  customer data, no secrets in this record.
- No Vercel deployments were consumed by the proof run.

## Per-leg verdicts

| Leg | Verdict | Evidence |
| --- | --- | --- |
| A. Public signup → org bootstrap | PASS | Staging email confirmation is OFF: `POST /signup` HTTP 200 → redirect `/dashboard`, inline organization bootstrap ran. |
| A. Re-login idempotent | PASS | Second sign-in → `/dashboard`, no bootstrap error; settings read HTTP 200 with org name present and a single org id. |
| B. First-run onboarding | PASS | Step 1 trade ("Remodeling") + region saved (`POST /onboarding` HTTP 200), step 2 state persisted across navigate-away/return, Skip → `/dashboard`. The complete path ("Build My First Estimate") was not exercised. |
| C. Invite issue | PASS | `POST /api/proxy/account/invites` HTTP 201, role `technician`, expiry 2026-12-31; invite email delivered to the synthetic mailbox at 00:39:04Z. |
| C. Invite accept | NOT RUN | The accept token exists only in the emailed link (by design); completing it is a mailbox step for the founder. See Follow-ups. |
| C. Negative: no token | PASS | `/invite/accept` without a token renders "This invitation link is missing or invalid." |
| D. Recovery submit + negative | PASS | Real `/forgot-password` UI: existing and nonexistent addresses return the identical account-agnostic success message; recovery email delivered to the synthetic mailbox at 00:39:46Z. |
| D. Recovery link completion | NOT RUN | Mailbox step (confirm → `/reset-password` → submit → `/login`, replay denied). The path itself was proved Dec 14 under #925; this is the current-SHA UI regression. See Follow-ups. |
| E. Portal smoke | PASS | Synthetic customer created, portal token issued, portal email delivered 00:39:05Z, signed-out open → Continue → "Your projects" portal rendered, revoke HTTP 204, reopen refused. |
| E. Negative: bogus token | PASS (recorded) | `/customer-portal/access-error` renders "ACCESS UNAVAILABLE … expired, already been used, or been revoked." |

Substitution note: the original packet named the TEST Org owner for legs
C/E; the run used the brand-new synthetic org owner instead (TEST Org
credentials live in CI/vault, not in the proof lane). Same endpoints the
UI uses, with better isolation and no TEST Org contention.

## Findings

1. **Staging email confirmation is OFF** — public signup bootstraps
   inline, so the confirmation-email branch of `signupAction` is
   unexercised on staging and would only be proved if confirmation is
   enabled. Production posture is not established by this run.
2. **Signup latency flake**: 2 of 6 signup submits produced no POST
   response within 45s / 120s ("Creating account…" pending, no alert);
   successful runs completed in ~15s. Login and forgot-password POSTs
   were consistently fast. Not filed as a defect from headless evidence
   alone; confirm in a real browser session or CI before filing.
3. Evidence-script defects were fixed during the run with no assertion
   weakening (browser/proxy transport, wait strategy, message selector,
   portal confirm interstitial, nested settings payload shape).

## Synthetic records created (cleanup log — none deleted by this run)

Clearly synthetic "Delete Me" staging organizations, for logged synthetic
cleanup via the operator/CI path:

- `b84c5d49-5692-4358-9916-6c41322a6f09`
- `b6da6436-4dfb-4b62-a818-1b16cf7a48e0`
- `b2cec90f-21e0-4d2e-8476-432a83e87b32`
- `7069bcff-cadd-4196-9199-2c9898f2cc59` (final run; invite
  `b185b91d-9ffa-4b75-8487-2afe7d4ad7a9`, portal token id
  `b800262a-559b-4b04-8cae-b99b518defea`, since revoked)

Two hung signup attempts may or may not have created auth users — unknown.
No deletion was performed by the proof lane.

## Follow-ups (not claimed as done)

1. Founder mailbox step, staging only: open the invite email → Accept →
   `/invite/accept` → set a synthetic password → expect `/dashboard` as
   `technician` in the synthetic org only, owner-only surfaces refused;
   re-open the same invite link → expect refused, no second membership.
2. Founder mailbox step, staging only: open the recovery email → link →
   `/auth/confirm` → `/reset-password` → new synthetic password → expect
   redirect `/login` with no "Reset link no longer valid" card (#1419);
   sign in with the new password; replay the same link → expect
   `?error=invalid-link` denied. (The original synthetic password was
   discarded by design, so old-password refusal can only be checked
   against a wrong password.)
3. Record both outcomes against the staging SHA serving at that time
   (re-verify `/health` first if staging has promoted since `2099044a`).
4. Converting the local proof script into a retained beta-evidence CI
   scenario (Chromium, no proxy, TEST Org secrets) remains the
   repeatable-evidence follow-up; this record is the one-time receipt.
