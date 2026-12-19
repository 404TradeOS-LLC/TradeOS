---
status: in_review
owner: platform
last_verified: 2026-12-18
source_of_truth: true
related_docs:
  - docs/SPRINT_BACKLOG.md
  - docs/TRADEOS_BIBLE.md
  - docs/REPOSITORY_GOVERNANCE.md
  - docs/architecture/S038_BACKGROUND_RETRY_SEMANTICS.md
  - docs/architecture/S059_CUSTOMER_PORTAL_ACCESS_CERTIFICATION_PLAN.md
related_code:
  - app/modules/email/service.ts
  - app/modules/email/deliveryJournal.ts
  - app/modules/auth/service.ts
  - app/modules/customer-portal/service.ts
  - app/backend/routes/resendWebhook.routes.ts
---

# S074 — Durable Authentication and Portal Email Delivery Plan

## Outcome

S074 must make delivery of the three existing bearer-link emails — team
invitation, password recovery, and customer portal access — retryable and
observable without losing durable issuance state. Today issuance is durable
(`OrganizationInvite`, `PasswordResetToken`, and
`CustomerPortalAccessToken` rows persist token digests) but delivery is not:
each caller schedules a fire-and-forget background send
(`scheduleEmailInBackground`, `waitUntil`/`setImmediate`) after issuance
commits, and the #927 outbound journal row is recorded best-effort only after
the provider accepts the message. If the send throws, times out, or the
process dies first, the link exists but the email is silently lost — no
retry, no dead-letter, no operator-visible record. S074 closes that gap with
a transactional outbox or an approved equivalent.

This promotion is governance-only. It authorizes no implementation, schema,
provider, or environment change by itself.

## Founder decision and implementation record (2026-12-18)

Billy decided the bearer-material question on 2026-12-18: **dedicated
sealing key, placed by Billy himself.** The implementation PR records and
follows this contract:

- Env var `EMAIL_OUTBOX_SEALING_KEY` (base64-encoded 32 bytes), placed by
  Billy himself in staging (Preview/staging) and production on the
  `tradeos-costbook` Vercel project. Agents never generate, read, place, or
  print the value; no key material appears in the repo or test fixtures
  beyond clearly test-only keys generated in the test environment.
- AES-256-GCM via `node:crypto`, `seal_key_id` column for rotation
  (`EMAIL_OUTBOX_SEALING_KEY_PREVIOUS` holds the prior key during drain),
  fail-closed when the key is absent: no plaintext fallback, no silent
  secret reuse, no HKDF from `AUTH_JWT_SECRET`. Without the key, no
  invite/reset/portal link is issued (password-reset keeps its generic
  response, checked before account lookup).
- Portal links: no re-issue-on-retry for any kind. The provider
  `Idempotency-Key` identity is stable across retries (stored at issuance,
  derived from the token digest); an ambiguous provider result is
  reconciled by idempotency replay of that same key before any new token
  could be sent, and dispatch never mints a new token.
- Transactional outbox (`email_outbox`) written in the issuance
  transaction, idempotent dispatch, S038 bounded retry/dead-letter, #927
  journal correlation inside completion, redaction (recipient digest
  only, sealed payload wiped on completion/dead-letter), forced RLS with
  insert-only tenant policy and `tradeos_private` SECURITY DEFINER
  dispatch functions (no switchable GUC — #927's P1 is not inherited).
- Retry cadence (Billy decided 2026-12-19 16:00 EST, Forge
  recommendation: more frequent dispatch inside the 30-minute reset
  TTL): immediate after-response dispatch is the common case; Vercel
  Hobby legacy Cron is limited to once per day (a more frequent
  expression fails the deployment), so `app/vercel.json` keeps the
  daily `0 12 * * *` backstop and the GitHub Actions workflow
  `email-outbox-dispatch.yml` calls the dispatch endpoint every
  10 minutes (`*/10 * * * *`). The workflow requires the repo-level
  GitHub secret `CRON_SECRET` (same value Billy configured in Vercel;
  agents never handle it) and records BLOCKED with a warning until he
  places it — rollout does not block on that placement. A reset row
  first retried after expiry still dead-letters as
  `link_expired_before_dispatch` rather than sending a dead link. TTL
  policy is unchanged.
- No production webhook/SMTP/provider/DNS change, no suppression
  activation, no real-customer sends, no production data touches.
  Staging/synthetic only for acceptance.

S074 is `IN_REVIEW` with the implementation PR; `DONE` still requires the
retained non-production evidence below, which is owed until Billy places
`EMAIL_OUTBOX_SEALING_KEY` in staging and the synthetic staging proof runs.
The PR must not merge before Billy places the key in staging and
production, because issuance fails closed without it by design.

## Readiness reconciliation

- Dependencies: S059 only. S059 is DONE as of 2026-12-18: amendment PR #1468
  merged as main `f5d33b1a`, staging promoted to `72c5ec6e`, and the full
  browser-evidence run 50258352150 PASSED with all 23 cases PASS and 0
  blocked (A4 wrong-role 403, B6/E4 expiry states included), recorded by
  PR #1470 (`9191ddec`). With S052 also DONE (run 50249491463), both
  outside-beta evidence gates are closed; the beta GO decision remains
  Billy's (Dec 14 decision: GO founder dogfooding, NO-GO outside-contractor
  beta until he reopens it). S074 is the lowest-numbered `PLANNED` sprint
  whose `Dependencies:` are all `DONE` (S046 depends on BLOCKED S039/S045;
  S050 on `IN_REVIEW` S048; S054 on `IN_REVIEW` S053; S055 on `PLANNED`
  S054; S057 on `IN_REVIEW` S056; S058 on `IN_REVIEW`/`PLANNED`
  S053/S054/S057; S060 on `IN_REVIEW` S056 and `PLANNED` S058; S065 on
  `IN_REVIEW` S064; S070 on `IN_REVIEW` S061/S063/S066/S067/S068/S069).
  No numbered sprint was `READY` at promotion start
  (`node scripts/sprint-state-check.mjs`: `READY=NONE`).
- Current `main` at readiness start is `7eb45800` (feat(s056):
  scheduling/dispatch certification scenario + jobs contract tests, #1469,
  merged 2026-12-18). S056 is `IN_REVIEW`: its implementation merged, and
  its retained full non-production `s056` evidence run is still owed before
  `DONE` (synthetic technician identity and foreign-tenant job fixture
  provisioning). S056 does not block S074; they share no files or contract.
- Live GitHub overlap rechecked 2026-12-18: the sole open PR is draft #1452
  (forge-agent GitHub Connect for Preview issue reads, disjoint scope, left
  draft pending its authenticated Preview proof). No remote branch
  implements S074 and no live S074 lane exists. Autonomy classification:
  `NEW_WORK_REQUIRED` for this governance-only promotion.
- Adjacent work reconciled, not duplicated — issue #927 (Resend
  delivery-event journal, P0, still OPEN): the inbound side is implemented
  and merged (#931 outbound journal + verified event inbox, #957
  signed-ingress-to-journal, #1418 permanent-only bounce-suppression
  candidates, P2). #927's remaining gates are the P1 journal-RLS disposition
  (the privileged journal path is switchable by the ordinary app role via
  the `app.resend_webhook` GUC — `app/db/resendDeliveryJournalStore.ts` —
  with no SECURITY DEFINER function or dedicated role yet), signed staging
  webhook acceptance, and production webhook activation. S074 is the
  outbound side #927 explicitly did not build: durable send intent,
  retry, and dead-letter for the three issuance emails. S074 must reuse the
  #927 journal for provider correlation (`providerMessageId`, recipient
  digest, org attribution only from the journal row) and must not
  reimplement the event inbox, suppression classification, or webhook
  ingress. S074 does not close #927 and does not decide its P1.
- What already exists on current `main` and must be reused, not rebuilt:
  `app/modules/email/service.ts` (Resend send, per-token-digest
  `Idempotency-Key`, inline HTML/text default, published templates opt-in
  only, fail-closed production configuration check);
  `app/modules/email/deliveryJournal.ts` (outbound journal + event
  processing, recipient hashing, redaction rules); issuance in
  `app/modules/auth/service.ts` (`requestPasswordReset`,
  `inviteTeamMember`) and `app/modules/customer-portal/service.ts`
  (`issueAccessToken`, ADR-010 model certified by S059); the S038
  background-retry contract (`docs/architecture/S038_BACKGROUND_RETRY_SEMANTICS.md`:
  five attempts maximum, deterministic exponential delays, bounded reason
  codes, no second scheduler product).

## Authoritative scope discovery

The implementation must derive its contract from current code, not memory:

1. Trace all three issuance paths end to end: where the issuance row
   commits, where the raw token exists, how the background send is
   scheduled, what the caller returns on provider failure, and where the
   journal row is written. Password-reset mail is user-wide by design (no
   preselected organization); its delivery record must carry no org and
   must never guess a tenant. Team-invite and portal-access mail carry the
   known `orgId`.
2. Resolve the bearer-material problem explicitly and record the choice in
   the implementation PR: the raw token exists only at issuance, so a
   retryable outbox either seals the delivery payload so no plaintext token
   or action link is retained at rest or in logs, or — only where the
   constraints below allow — re-issues on retry (new token, prior token
   revoked) so only digests persist. Two constraints bind either option:
   (a) provider request identity must stay stable across an ambiguous
   retry — each existing email method derives its provider
   `Idempotency-Key` from the token digest, so a re-issued token changes
   the key and cannot establish whether a timed-out first request was
   accepted; a retry after an ambiguous result must preserve the original
   provider request identity or reconcile that result before any new
   token is sent; and (b) a delivery retry must never revoke a portal
   token already returned to staff by the issuance API (the staff-issued
   link is built from it and redemption rejects revoked tokens), so
   re-issue-on-retry is forbidden for portal links unless the
   issuance-semantics founder decision below changes that contract —
   portal delivery therefore requires the sealed-payload option or stops
   for that decision. Plaintext
   bearer retention in the outbox, journal, logs, or evidence artifacts is
   forbidden under either option. If neither option fits inside this
   scope, record the exact blocker and stop for founder review.
3. Trace the existing cron/worker seams (Athena observability alerts cron,
   supplier price-sync cron, S038 one-shot retry boundary) and reuse the
   established invocation and authentication pattern for the outbox
   dispatcher. Do not introduce a new queue, scheduler product, or
   provider.
4. Trace the #927 journal store's privileged access path. The new outbox
   access path must use a least-privilege, tested boundary; if the only
   viable implementation reuses the switchable `app.resend_webhook` GUC
   pattern for new writes, stop — that is #927's open P1 disposition and
   needs its own reviewed decision, not silent inheritance.

## Readiness contract

S074 may add: a transactional outbox (or approved equivalent) written in
the same transaction as issuance for exactly the three kinds above;
idempotent dispatch reusing the existing provider `Idempotency-Key` plus an
outbox dedupe key so a retried or duplicated dispatch cannot send twice;
bounded retry with deterministic backoff and a terminal dead-letter state
per the S038 contract; durable provider correlation (the
`providerMessageId` journal write becomes part of outbox completion, not a
best-effort afterthought); redaction of tokens, action links, and recipient
plaintext from logs, journal, and operator-visible state (recipient digest
only); safe provider-failure behavior (provider 4xx/5xx/timeout and
missing configuration classified with bounded reason codes, issuance
responses unchanged — including the generic password-reset response — and
no false "sent" claim); forced-RLS policy and live same-org/cross-org
evidence for any new table; focused unit and disposable-PostgreSQL
integration tests with a fake provider; and required owner documentation.
An additive migration for the outbox table is in scope through the normal
protected-PR path (ADR-009 record, staging-apply gate, and Billy's
production-environment approval click, which cannot be delegated).
Production rollout order: the production migration workflow refuses
non-main refs, so the migration cannot be applied from the PR branch
before merge, while Vercel promotes production from `main`
automatically. Merge therefore happens with the production alias
held/rolled back on the previous deployment; Billy approves the
production-environment migration run triggered by the merge; `/ready`
is verified on the new deployment; only then is the new deployment
promoted to the production alias. Serving merged code before the
migration lands would make issuance insert into a missing
`email_outbox` (fail-closed, but an avoidable outage).

## Founder-decision boundary

NO for the bounded implementation above, including the additive outbox
migration through the protected-PR path. YES — stop for Billy's explicit
word before any of: registering or enabling a production Resend webhook;
enabling or changing production SMTP/provider configuration, sender
identity, template mode, or DNS (MX/SPF/DKIM); creating, rotating, or
placing any secret (including a staging webhook signing secret or a new
cron secret); activating bounce/complaint suppression; retaining plaintext
bearer material; changing token TTLs, issuance semantics, or any
auth/RBAC/RLS policy beyond the new table's own forced-RLS policy;
changing email provider or incurring spend; or sending to real customers
as acceptance evidence. Staging acceptance uses synthetic identities only.

## Forbidden in S074

Production webhook/SMTP enablement; secret creation, rotation, or
placement; suppression activation; a second event inbox, journal, or
webhook ingress (that is #927); operator replay/inspection UI or controls
(that is S077); proposal/invoice delivery expansion
(`ProposalDelivery`/`InvoiceDelivery` are out of scope); Athena alert
email changes; new customer identity/login/invitation model; auth-provider
replacement; role/permission changes; weakening the S059-certified ADR-010
portal model or any evidence/tenant guard; production mutations or
real-customer data as evidence; unrelated S075+ implementation.

## Acceptance

A transactional outbox or approved equivalent proves, with retained
non-production evidence: issuance and delivery intent commit atomically
(no issued link without a delivery record, no delivery record without
issuance); a provider failure is retried with bounded deterministic
backoff and eventually succeeds exactly once (duplicate dispatch and
provider idempotency both proven); exhausting the attempt bound lands in a
dead-letter state that is observable without exposing bearer material or
recipient plaintext; redaction holds across logs, journal, and outbox
state; provider failure never changes the issuance response contract and
never claims a send that did not happen; cross-tenant reads/writes of
delivery state are denied under forced RLS, and password-reset delivery
state carries no guessed tenant. `DONE` requires the merged implementation
plus that retained evidence; a merge alone is not `DONE`.

## Required validation

Focused email/auth/customer-portal unit tests; disposable-PostgreSQL
integration evidence for the outbox table (atomic issuance, claim/retry/
dead-letter transitions, same-org/cross-org denial, user-wide reset row);
fake-provider failure-injection tests (4xx, 5xx, timeout, missing
configuration, duplicate dispatch); redaction/credential scan over logs
and artifacts; `npm run pr:test`; `npm run docs:test`;
`npm run docs:check -- --base origin/main`; applicable app lint, unit,
build, and integration lanes; exact-head branch/review checks; migration
rehearsal on disposable PostgreSQL before any staging apply. Never disable
or delete tests to make CI green; no lockfile changes in authored commits.
