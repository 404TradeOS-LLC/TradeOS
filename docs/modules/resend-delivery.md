# Resend transactional email and delivery callback

## Current sending path

S074 durable delivery (2026-12-18, IN_REVIEW pending retained staging
evidence): team-invitation, password-recovery, and customer-portal-access
issuance writes a transactional outbox row (`email_outbox`) in the same
transaction as the issuance row. The delivery payload is sealed with
AES-256-GCM under the dedicated `EMAIL_OUTBOX_SEALING_KEY` (placed by Billy
himself in staging and production; agents never generate, read, place, or
print it), with `seal_key_id` recorded for rotation. Sealing fails closed
when the key is absent — no plaintext fallback and no derivation from any
other secret — so no link is issued without a durable delivery record.
Dispatch (immediate after the issuance response, plus the daily
`GET /api/cron/email-outbox-dispatch` backstop under the shared
`CRON_SECRET` bearer) re-sends the sealed original under the original
provider `Idempotency-Key`; no token is ever re-issued on retry, so a
portal retry can never revoke the link already returned to staff and an
ambiguous provider result is reconciled by idempotency replay. The exact
provider request representation (sender identity, action-link base,
template mode, rendered subject/body) is frozen into the sealed payload
at enqueue — or by the dispatcher before the first send when
enqueue-time configuration was incomplete — so a retry is byte-identical
even if `EMAIL_FROM`, `APP_BASE_URL`, or template mode changes after an
ambiguous result; only the API key comes from current configuration.
Resend's `concurrent_idempotent_requests` (409, documented safe to
retry) is classified retryable, while `invalid_idempotent_request`
(same key, different body) dead-letters distinctly; only those two
allowlisted provider codes are ever retained. Retry is bounded per S038
(five attempts, deterministic exponential backoff, terminal
`dead_letter` with a bounded failure code; sealed payload wiped on
completion and dead-letter). The dispatcher reads the clock per row,
stops starting sends when the five-minute claim lease cannot cover
another provider send (unstarted rows are released back to `pending`
with the attempt unburned), and dead-letters a retry that would start
outside Resend's 24-hour Idempotency-Key retention window measured from
the first potentially-accepted attempt (`idempotency_window_expired`,
payload wiped, no re-issue) rather than risk duplicating a still-valid
bearer link on the daily-cron cadence. Completion writes the #927 journal row in
the same transaction. Tenant sessions cannot read or mutate outbox state
(forced RLS, insert-only policy; dispatch transitions only through
`tradeos_private` SECURITY DEFINER functions — no switchable GUC). Known
gap: the Hobby-plan daily cron versus the 30-minute password-reset TTL —
immediate dispatch is the common case, and a reset row that only becomes
dispatchable after expiry dead-letters as `link_expired_before_dispatch`
instead of sending a dead link; TTL policy is unchanged.

Invoice/proposal send email (Lane 1, 2026-12-23): `InvoicesService.send`,
`ProposalsService.send`, and `ProposalsService.resend` queue real customer
email through the same outbox under kinds `invoice_sent` / `proposal_sent`
(migration `20261224010000_add_document_email_outbox_kinds`). The status
transition and the sealed delivery intent commit in the same request
transaction, so a document is never marked sent without a durable email
record and an enqueue failure rolls the send back to draft. Send refuses
before any mutation when the project has no linked customer email (409,
invoice parity with the proposal beta-#6 guard) or when email delivery is
not configured (503, sealing key or request transaction absent) — there is
no in-app-only fallback. The sealed document payload carries a summary
only (company, project, pre-formatted total, capped lines): invoice totals
cent-exact, proposal totals whole dollars from the verified send-gate
snapshot with D2 unverified/stale labels verbatim. No bearer/portal link
and no PDF attachment ride this email; portal access stays its own
issued-token flow. Document mail is always rendered inline (dashboard
template mode never applies), dispatch retries replay the per-transition
provider `Idempotency-Key` (a resend is a new transition and a new email),
and completion correlates in the #927 journal like bearer mail. Delivery
events record `deliveryChannel: "email"` with the outbox id. Synthetic
staging proof only until Billy authorizes real-customer sending per item.

TradeOS uses the server-only `EmailService` in `app/modules/email/service.ts` for password-reset links, team invitations, and one-time customer-portal access links. The sender is `TradeOS <hello@404tradeos.com>` through Resend's verified `404tradeos.com` domain. Google Workspace remains responsible for incoming mailbox delivery and its DNS records must not be replaced with Resend inbound MX records.

The provider uses `RESEND_API_KEY`, `EMAIL_FROM`, and an HTTPS `APP_BASE_URL`. Token links are generated by the server with opaque identifiers, and provider errors must never reveal those values. Bearer links must never point at an ephemeral Vercel deployment hostname: branch previews are deleted on merge, so a stale preview-scoped `APP_BASE_URL` mints links that die with `DEPLOYMENT_NOT_FOUND` while the token is still valid (2026-12-24 incident). `resolveAppBaseUrl` in the email service replaces any non-stable `*.vercel.app` host with the canonical stable host for the running environment (`app.404tradeos.com` in production, the staging web alias in preview) and logs the substitution host-only. The application currently renders branded HTML and plain-text email directly in the service. The published Resend dashboard templates (password reset, team invitation, customer portal access) are reusable assets but **are not automatically invoked** by this service. Changing to template-id sending requires separate behavior tests and protected acceptance.

## Signed delivery callback (draft pilot)

The `POST /api/v1/webhooks/resend` route is mounted **before** `express.json()` and user-authenticated middleware, using a 64-KiB raw JSON body limit. It checks `svix-id`, `svix-timestamp`, and `svix-signature` with an HMAC-SHA256 signature over the exact raw bytes, a five-minute timestamp tolerance, and constant-time comparison. Requests are IP-rate-limited to 120 per minute on each runtime instance; this is a bounded abuse defense, not a distributed edge-wide quota. Every request is denied if `RESEND_WEBHOOK_SECRET` is absent or malformed. The secret is an independent server-only value, not the Resend sending API key.

The pilot only writes minimal verified event-type metadata to the structured server log and returns HTTP 200. It does **not** persist email delivery status, perform suppression, update tenant/customer records, or deduplicate repeated valid events across instances. The endpoint's lack of tenant writes avoids cross-tenant side effects; it does **not** establish end-to-end exactly-once processing.

**Do not register an active production Resend webhook against this endpoint yet.** If connected now, a bounced or complained event would be acknowledged without durable suppression, and retries could not recover that loss.

## Staged acceptance and release

1. Confirm the exact GitHub head SHA, required CI, review threads, and branch currency.
2. Obtain explicit authorization for a protected staging-only deployment and provision a dedicated `RESEND_WEBHOOK_SECRET`; never disclose its value or put it in `NEXT_PUBLIC_*`.
3. Check unsigned, tampered, stale, malformed, and correctly signed webhook requests at the matching immutable staging API URL; retain signed-response evidence without storing secrets or recipient PII.
4. Before registering real delivery callbacks, design and test a durable idempotent event journal keyed by provider webhook ID, transactionally map outbound message IDs to their originating tenant, and suppress hard-bounced/complained recipients without cross-tenant writes.
5. Register the webhook only after its delivery handlers and tenant isolation pass staging, then verify Resend's live test callback and independent release approval. Production environment secrets and deployment promotion remain separately protected.

## Verification boundaries

Resend's `delivered` status confirms acceptance by the recipient mail server; it does not prove an email was opened. A direct Resend-to-mailbox smoke test also does not prove the currently deployed TradeOS API has the necessary environment bindings, and Vercel environment metadata must be verified independently before claiming application-level send readiness.
