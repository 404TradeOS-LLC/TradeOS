---
status: current
owner: platform
last_verified: 2026-08-14
source_of_truth: false
related_code:
  - app/backend/middleware/auth.ts
  - app/backend/middleware/databaseSession.ts
  - app/backend/middleware/productionHardening.ts
  - app/backend/auth/jwt.ts
  - app/db/requestSession.ts
  - app/modules/auth/service.ts
  - app/modules/auth/types.ts
  - app/backend/controllers/auth.controller.ts
  - app/prisma/migrations/20260804020000_harden_database_security_boundaries/migration.sql
  - app/scripts/sql/provision-app-role.sql
  - app/backend/routes/auth.routes.ts
  - app/backend/routes/account.routes.ts
  - app/backend/routes/organizationProvisioning.routes.ts
  - app/modules/athena-audit/securityEvents.ts
  - app/modules/athena-audit/store.ts
  - web/src/app/actions/auth.ts
  - web/src/app/finish-setup/page.tsx
  - web/src/app/finish-setup/finish-setup-form.tsx
  - web/src/lib/session.ts
---

# Auth and Tenancy

## Purpose

Authenticate users, resolve organization membership, and establish the RLS-backed tenant session used by all protected API requests.

Protected API requests must derive tenant context from a verified authenticated identity plus an active membership. Request headers are not a tenant-selection mechanism.

Locally issued HS256 access tokens carry a finite expiration (one hour by default, configurable through the positive `AUTH_JWT_TTL_SECONDS` value). When `AUTH_ISSUER` and `AUTH_AUDIENCE` are configured, session issuance includes those values as `iss` and `aud`, and verification requires them to match; the verifier also requires valid `sub`, `iat`, `exp`, and registered claim types. Expiration is fail-closed at the current JWT second. Refresh and Supabase bootstrap flows also reject inactive application users before issuing or returning an authenticated session. Supabase JWT verification requires finite `exp` and `iat` claims. Refresh rotation is conditional and single-use under concurrency; logout, password-reset confirmation, and inactive-account rejection revoke active local refresh sessions. Already-issued access JWTs remain valid until their current expiry by design.

Request-scoped and service-level database transactions use the shared async-local Prisma routing in `app/db/requestSession.ts`, keeping RLS settings, advisory locks, and nested service writes inside the same transaction boundary. The SQL session preserves the supported database role string; legacy `estimator` and `viewer` inputs remain accepted by AuthContext without being normalized into broader RLS write/admin roles. Pre-RLS membership resolution and request transactions share a separately bounded 15-second acquisition wait by default; request transactions retain their 60-second execution timeout. The acquisition wait prevents parallel authenticated loaders from failing at Prisma's two-second default while a serverless instance's intentionally single-connection pool is busy; `RLS_TRANSACTION_TIMEOUT_MS` and `RLS_TRANSACTION_MAX_WAIT_MS` may override the positive millisecond values. One exception: the auth service's self-contained transactions (login, refresh, membership listing, workspace selection, password reset, invite acceptance, bootstrap, session issuance) run on a dedicated lazy Prisma pool via `getAuthClient()` in `app/db/client.ts` — they share the same restricted `DATABASE_URL` and transaction-pooler configuration, but not the request pool's connection. That separation exists because `GET /api/v1/auth/memberships` 500d with "Unable to start a transaction in the given time" (issue #1358, Nov 25 and Dec 4 2026) when its transaction on the shared pool could not start within the acquisition wait while another request held the pool's sole connection for its whole request-scoped transaction. Callers that run inside the request transaction (logout, invite creation, TOTP status) stay on the shared pool. Do not raise the shared `connection_limit` to fix auth starvation — the dedicated pool is the fix, and the shared limit stays at 1 by design. S094 round 2 (2026-12-24, retained run 51589963371) extends the same pattern to per-request auth resolution itself: `resolveAuthContext` now runs its transaction on `getAuthClient()` instead of the shared pool, so resolution of one request pipelines with the handler transaction of another instead of both queueing on the shared pool's sole connection (the transaction, session variables, and fail-closed outcomes are unchanged; `app.org_id` is set inside that transaction only when MFA enforcement needs it). A second lazy single-connection pool (`getFanoutClient()`) round-robins with the shared pool for the allowlisted read fan-out GETs in `databaseSession` (Today's queue lists, settings, dispatch summary, conflicts, approvals — GET-only, exact paths) and the Costbook search short transaction, halving the serialized queue for a dashboard load; writes and all other reads stay on the shared pool, and every transaction sets the identical RLS session variables on either pool. S094 round 3 (2026-12-24, retained run 51603340965: rendered Today p50 2637/2511 ms vs the 2500 ms budget, all other budgets green) widens both queues by one lazy single-connection pool each: per-request auth resolution round-robins across the auth pool and a second auth fan-out pool (`nextAuthPoolClient()`; the auth service's self-contained transactions stay on `getAuthClient()`), and the read fan-out cycles shared + fan-out + second fan-out (`getSecondFanoutClient()`), allowlist unchanged for read-after-write ordering. A 2026-12-27 S094 audit adds `GET /api/v1/billing-milestones/due` to that allowlist — the due-milestone queue S102 (#1604) added to Today's fan-out after round 3, previously queueing on the shared pool alone while its sibling queue lists cycle three-wide; its POST writes and the read-after-write exclusions stay on the shared pool. Session variables, membership checks, fail-closed outcomes, and forced RLS are unchanged on every pool.

## Source code locations

- `app/backend/middleware/auth.ts`
- `app/backend/middleware/databaseSession.ts`
- `app/backend/middleware/customerPortal.ts`
- `app/db/requestSession.ts`
- `app/modules/auth/*`
- `app/modules/email/service.ts`
- `app/backend/routes/auth.routes.ts`
- `app/backend/routes/account.routes.ts`
- `app/backend/routes/organizationProvisioning.routes.ts`

## Core models

- `AppUser`
- `OrganizationMembership`
- `OrganizationInvite`
- `AuthRefreshToken`
- `PasswordResetToken`
- `UserTotpCredential`
- `CustomerPortalAccessToken` and `CustomerPortalSession` — separate customer
  portal security-control records; they are not staff memberships or roles

## Routes

- `POST /api/v1/platform/organizations`
- `POST /api/v1/auth/signup`
- `POST /api/v1/auth/login`
- `POST /api/v1/auth/refresh`
- `POST /api/v1/auth/logout` — requires the authenticated request context and revokes the caller's active local refresh sessions.
- `POST /api/v1/auth/password-reset/request` — keeps the response enumeration-safe, persists a hashed short-lived token, and enqueues a sealed S074 email-outbox row in the same transaction (user-wide, no org guessed); immediate post-response dispatch is the common case and provider failure never changes the generic response. Without `EMAIL_OUTBOX_SEALING_KEY` no reset link is issued at all (fail-closed, checked before account lookup so existence cannot leak).
- `POST /api/v1/account/invites` — persists a hashed invitation token and a sealed S074 outbox row atomically in the request transaction; owner/admin authorization remains unchanged.
- `POST /api/v1/auth/bootstrap` — links a verified Supabase Auth identity (Bearer token verified via `verifyAnyAuthToken`) to an application `AppUser`/`OrganizationMembership`. Idempotent: if the identity (matched by `authSubject` or `email`) already has an active membership, returns that existing user/organization/role and does not create anything, regardless of what `organizationName` was passed. `organizationName` is required only to provision a brand-new organization for a never-before-seen identity; role is always `owner` for that path and is never taken from the request — when it's missing, the response is a `400` with `details: { code: "organization_name_required" }` (a stable, machine-readable discriminator; the response's `error` message text is UI copy, not a contract). Called from `web/src/app/actions/auth.ts` after `signupAction` (when Supabase returns a session immediately, i.e. email confirmation is disabled), every `loginAction`, and `finishSetupAction` (see "Finish-setup recovery flow" below). Bearer extraction for `requireAuth` and bootstrap is the linear parser `extractBearerToken` (`app/backend/auth/bearer.ts`), which replaced `/^Bearer\s+(.+)$/i` (CodeQL #19, #4) with identical acceptance — same scheme, whitespace, and token rules, no header accepted or rejected differently.
- `GET /api/v1/auth/memberships` — lists the caller's own active memberships (org id, organization name, role, created at), earliest first, under the normal bearer <redacted> active-membership checks. No role permission is required: the result is scoped to the authenticated user by construction, and it carries a dedicated per-user rate limit (600 requests per 15 minutes, keyed on a SHA-256 hash of the Authorization header value, running before requireAuth so the JWT verification itself is rate-limited) instead of the shared IP limit: the app shell calls it on every page load, and the layout fetches server-side from shared Vercel egress IPs, so an IP-scoped bucket would throttle all users together. Organization names are read one org at a time inside the login-lookup transaction, because the organizations RLS policy only exposes the current request org.
- `POST /api/v1/auth/select-organization` — activates one of the caller's workspaces. The body is a Zod `.strict()` `{ orgId }` (UUID); the service re-verifies an active membership in the requested org (403 otherwise, including for inactive users) and issues a fresh session whose token carries the selected org and whose refresh token is bound to the selected membership, so refresh preserves the switch. Rate-limited with the shared auth limit (20 req / 15 min per IP). Called from `web/src/app/actions/auth.ts`'s `switchWorkspaceAction`, which replaces the local session cookies; the client then refreshes into the selected workspace.
- `GET /api/v1/account`
- `POST /api/v1/customer-portal/redeem` — rate-limited single-use magic-link redemption reached by the web flow only after a non-consuming GET and explicit same-origin customer confirmation; returns an opaque short-lived portal session
- `POST /api/v1/customer-portal/access-tokens` — staff `documents.manage` issuance for an emailed customer record; the access-token row and its sealed S074 outbox row commit atomically, and dispatch re-sends that exact token under the original provider Idempotency-Key — never re-issued, so a delivery retry cannot revoke the staff-issued link

## Permissions

See [RBAC_MATRIX.md](../RBAC_MATRIX.md).

Special constraints:

- public auth routes are rate-limited
- customer portal access values are high-entropy, hashed at rest, single-use,
  and scoped to one organization/customer; portal sessions are short-lived and
  cannot satisfy staff bearer authentication. Each portal request carries only
  the SHA-256 digest of its validated session in request-scoped server state;
  the digest is set as transaction-local `app.portal_session_hash` alongside
  tenant, customer, and session IDs so forced RLS exposes only that exact
  session. A missing digest fails closed, and the bearer value is never logged.
- organization provisioning uses a separate high-entropy secret
- team invites are currently limited to `dispatcher` and `technician`
- transactional delivery requires `RESEND_API_KEY`, a verified `EMAIL_FROM`, and `APP_BASE_URL`; the API key remains server-only and email failures never expose tokens to callers
- customer-portal email GETs never redeem the one-time value; the web stores it briefly in an HttpOnly, path-scoped pending cookie, removes it from the visible URL, and requires an exact-origin POST from the confirmation screen
- customer-portal PDF downloads sanitize the `Content-Disposition` filename to printable ASCII (`sanitizeDownloadFilename`); portal session scoping and permissions are unchanged — the sanitization only prevents Node from rejecting the header when a project name contains non-Latin-1 characters such as an em-dash
- a customer-portal invoice read is also the mark-viewed writer: `GET /api/v1/customer-portal/invoices/:id` moves the customer's own sent invoice to persisted `viewed` and records `viewedAt` (idempotent on repeat views). The write runs under the portal session's narrowly scoped RLS policy (`invoices_portal_viewed_policy`, migration `20261123120100_add_invoice_portal_viewed_policy`), keyed by the transaction-local `app.portal_invoice_id`; a trigger pins every other invoice column. No new permission or staff role is granted — the portal principal still cannot reach staff routes.
- a customer-portal proposal response is the third customer-originated write (DES-10-F7, founder decision 2026-11-24; ADR-010 amendment): `POST /api/v1/customer-portal/proposals/:id/accept` moves the customer's own sent/viewed proposal to `accepted` only with a drawn signature image plus the printed name (a typed name alone is rejected), attributed to the customer record's email on file and the portal session, and awards the owning project (`estimating` → `awarded`); `POST /api/v1/customer-portal/proposals/:id/decline` moves it to `declined` with an optional reason and leaves the project untouched. Both run under the portal session's narrowly scoped RLS policies (`proposals_portal_response_policy` + trigger, `projects_portal_proposal_award_policy` + trigger, migration `20261124150000_add_proposal_portal_acceptance`), keyed by the transaction-local `app.portal_proposal_id` (and `app.portal_proposal_project_id` for the award — a direct id, not a subquery over proposals, because that subquery recurses through the proposals SELECT policy). Drafts 404, foreign proposals 404, a second response 409s. No new permission or staff role is granted — the portal principal still cannot reach staff routes, and the portal cannot rewrite proposal scope, prices, or terms.
- S103 portal self-pay (sandbox, livemode fence off) is a fourth
  customer-originated write with the same tenancy shape: org/customer come
  from the portal session, a foreign invoice 404s, portal RLS lets a session
  create/expire only its own attempts and never mark one paid, and money is
  recorded only by the separate Connect webhook. Every entry point fails
  closed unless `PORTAL_PAYMENTS_SANDBOX=true` with an `sk_test_` key in a
  non-production environment; live keys are refused and production returns
  503 / hides the pay UI. No new permission or staff role is granted.
- customer-portal project reads select an explicit Project allowlist excluding internal lead-qualification fields (`budgetAmount`/`timeline`/`source`/`qualifiedAt`, local unpushed slice 2026-12-26); a customer-portal project read carries the project's closeout handoff when one exists: `GET /api/v1/customer-portal/projects/:id` includes `closeout` (status, readiness checklist, resolved/open punch counts, warranty records as stored, document link), built from the closeout service and scoped through the existing portal-session project check — a foreign project 404s before any closeout read. The handoff is read-only; the portal has no closeout write. `GET /api/v1/customer-portal/projects/:id/closeout/document` serves the rendered closeout document (HTML) to the owning customer under the same session. No new permission or staff role is granted. The scoping is also enforced at the database boundary: each closeout table carries a restrictive `*_customer_portal_scope_policy` (migration `20261124120000_add_closeout_warranty_workspace`) that lets a `portal_customer` session read only its own customer's projects, so a portal session cannot read another customer's punch items, closeouts, or warranties in the same org even if application filtering is bypassed. The portal checklist's completed-job evidence comes from the narrow read-only `app_completed_job_ids_for_project()` probe (SECURITY DEFINER, same shape as `app_job_belongs_to_caller_org()`): a portal session cannot read jobs at all (`jobs_select_policy` is staff-only), so the plain jobs read would always report the completed-job artifact missing; the probe answers only for the caller's own org, and for a portal session only for a project owned by the portal customer. Jobs RLS itself is untouched, and staff paths keep the plain jobs read.

## Transactional email delivery

The shared adapter in `app/modules/email/service.ts` uses Resend's HTTPS API directly, keeping the dependency footprint unchanged while providing one outbound primitive for auth and customer-portal notifications. It sends password-reset, team-invite, and customer-portal access messages with:

- a verified sender from `EMAIL_FROM`
- links built from `APP_BASE_URL`
- plain-text and escaped HTML bodies
- deterministic `Idempotency-Key` values derived from a SHA-256 digest of the opaque token
- no raw token in logs or provider-error messages

Missing email configuration is a non-fatal skip outside production so local auth tests and development can continue without network delivery. Delivery is scheduled after the HTTP response rather than awaited by the auth routes, which keeps password-reset timing uniform for known and unknown addresses. In production, missing configuration or a non-HTTPS `APP_BASE_URL` fails closed inside the adapter; the auth service logs only the error class and preserves the reset route's generic response. Invite creation remains durable even if delivery fails, so a later resend path can be added without losing the invitation record. Auth controllers register delivery after the response finishes; the scheduler keeps provider latency out of public auth responses and gives the authenticated request transaction a chance to commit before invite delivery starts. On Vercel, the scheduler registers the post-response promise with `waitUntil` before the response finishes so the function invocation remains alive through provider delivery; non-Vercel runtimes use a best-effort fallback. A durable transactional outbox remains the follow-up for retryable delivery across runtime termination.

Successful sends are recorded in the outbound delivery journal (`app/modules/email/deliveryJournal.ts`, `app/db/resendDeliveryJournalStore.ts`, migration `20261105220000_add_resend_delivery_journal`; see `docs/modules/resend-delivery-journal.md`). The auth service records password resets with no org — reset identity is user-wide by design and no tenant is ever guessed — and team invites with the inviting org; only the recipient-address digest is stored, never plaintext. Journal recording is best-effort and log-only on failure, so it can never change the generic reset response or the persisted invite. Delivery events themselves are processed only after Svix verification (#923's boundary) by the idempotent inbox processor, which resolves org attribution solely from the journal row matched by `email_id`; a database failure yields a retryable error rather than a false acknowledgement. No suppression is performed from delivery events; see `docs/modules/resend-delivery-suppression-policy.md`.

Authentication success and failure outcomes are also emitted to the durable
Athena security audit trail when the server has a verified actor and
organization context. The event builder allowlists metadata and never stores
bearer tokens, raw prompts, secrets, request bodies, or stack traces. A token
that cannot establish trustworthy tenant context remains fail-closed; it is
reported through the existing safe application log path rather than being
attributed to a client-supplied organization.

The email links target the implemented `/reset-password?token=...` and `/invite/accept?token=...` frontend flows. Password reset preserves the generic response contract; invitation acceptance establishes the backend local session in secure HTTP-only cookies and enters the authenticated app. The separate `/forgot-password` screen starts reset delivery. Production sends still require a verified sender domain and the configured `APP_BASE_URL`.

## Database security invariants

- `OrganizationInvite`, `AuthRefreshToken`, and `PasswordResetToken` retain their organization/user/token identity across updates, including during transaction-local login lookup; only the lifecycle fields used by invite acceptance, token rotation, and password reset consumption remain mutable
- refresh rotation updates the presented token only when `revokedAt` is still null; a concurrent loser receives `401` and cannot create a replacement session
- update policies validate the resulting row rather than using an unconditional `WITH CHECK (true)` expression
- `user_totp_credentials` RLS is self-only and `password_reset_tokens` RLS is self-or-login-lookup only (migration `20261219080000_bind_totp_and_reset_token_rls`, KNOWN-GAP Lane 1): no administer session (owner/admin/dispatcher of any org, same-org included) can select/insert/update/delete another user's TOTP credential or reset-token rows, because no legitimate admin flow touches them. `AuthService.login()` binds `app.user_id` after password verification, before the TOTP scaffold check, so the self-only policy can see the caller's own credential
- request-context RLS helper functions have fixed empty search paths; helpers that call another application function use schema-qualified references
- `public._prisma_migrations` is administrator-only deployment state and is excluded from runtime application-role privileges after every role-provisioning run
- any lookup of a user/membership/organization performed *before* an authenticated request-scoped session exists (i.e. before `app.org_id` can be set) must explicitly set `app.login_lookup`, then `app.user_id` once the user is known, then `app.org_id` once their membership is known — in that order, each inside the same transaction — to satisfy `users_login_lookup_policy`, `memberships_login_lookup_policy`, and `organizations_select_policy`. `AuthService.login()`, `.refresh()`, `.requestPasswordReset()`, `.resetPassword()`, and `.acceptInvite()` all follow this three-step pattern. `bootstrapSupabaseIdentity`'s existing-user lookup did not (a single un-flagged `basePrisma.appUser.findFirst` with a nested `include`) until a production incident surfaced it — see Known Limitations below and `docs/CURRENT_STATE.md`.
- Athena approval and audit persistence uses the same request-scoped session
  mechanism. Approval submission inherits the caller's tenant/actor identity;
  review actions are then narrowed further by API role checks and by
  `athena_approvals` RLS updates that restrict row mutation to
  `owner`/`admin`/`dispatcher`. On the Athena chat route (Fluid PR-4) the
  persistence runs in short RLS sessions opened from the controller's actor
  instead of the request transaction, because the route is mounted before
  `databaseSession` so the Gemini wait holds no pool connection; the session
  variables, and therefore the RLS enforcement, are identical — only the
  transaction boundary is per-persist rather than per-request.
- Security audit persistence uses the same transaction client when the
  authentication seam has a verified membership, preserving `app.user_id`,
  `app.org_id`, and `app.role` without widening lookup scope.


- `runWithBackgroundDatabaseSession` re-verifies that the supplied user has an active membership in the supplied organization and derives the role from that membership. The operation callback can receive that resolved `AuthContext`; existing zero-argument callbacks remain compatible. Background Costbook ingestion uses this verified context and remains inside the same request-local/RLS transaction boundary.

## Frontend surfaces

- `/login`
- `/signup`
- `/finish-setup`
- `/forgot-password`
- `/reset-password?token=...`
- `/invite/accept?token=...`
- `web/src/app/actions/auth.ts`

`signupAction` passes `emailRedirectTo: ${NEXT_PUBLIC_APP_URL}/login` to Supabase's `signUp()` and stores the typed organization name in Supabase's own user metadata (`options.data.organization_name`) so it survives the signup → email-confirmation → first-login round trip, where no application-side state exists yet to hold it. `NEXT_PUBLIC_APP_URL` must be set to this deployment's real origin in every environment (falls back to `http://localhost:3000` for local dev) — Supabase only honors `emailRedirectTo` when the same URL is also present in that Supabase project's Auth → URL Configuration → Redirect URLs allowlist; setting the env var alone does not change Supabase's own dashboard config, which must be updated separately (see `web/.env.example`).

Workspace switching: the app nav renders a workspace switcher (`web/src/components/shared/workspace-switcher.tsx`, header on wide screens, More sheet on mobile) whenever the signed-in user belongs to more than one workspace. The (app) layout resolves the membership list server-side (`GET /api/v1/auth/memberships`, fail-closed to no switcher on error) and passes it with the current org id to the nav; the switcher calls `switchWorkspaceAction`, which validates through `POST /api/v1/auth/select-organization` and replaces the local session cookies, then the client refreshes so every server component re-resolves in the selected workspace. Single-workspace users never see the switcher. This closes the attached-member gap: someone who signed up (provisioning their own workspace) and was then attached to another org via Team & Access can switch into the joined workspace instead of landing in their earliest workspace with no way across. The two routes run without the request `databaseSession` middleware (the service methods open their own transactions, like login, refresh, and bootstrap), and the (app) shell is keyed by the active workspace so switching remounts the shell subtree — tenant-owned client state from one workspace never survives into another. The switcher also re-enables immediately after a successful switch.

### Finish-setup recovery flow

`loginAction` routes a successful sign-in to one of three outcomes, based on the result of its bootstrap call:

1. **Bootstrap succeeds** (existing membership, or a new one provisioned from `organization_name` metadata) → `redirect("/dashboard")`.
2. **Bootstrap fails with `organization_name_required`** (an authenticated identity with no application membership and no `organization_name` in Supabase user metadata — the state of any account created before `signupAction` started storing that metadata) → `redirect("/finish-setup")`.
3. **Bootstrap fails for any other reason** (transient backend error, network failure, the `409` "user exists but has no active membership" edge case, etc.) → `loginAction` returns `{ error }` and stays on `/login`. It deliberately does **not** fall through to `/dashboard` in this case: every page under `(app)` calls backend endpoints that 403 for an unprovisioned identity, and letting that 403 surface mid-render is what previously crashed into the generic root `error.tsx` boundary in production ("Minified React error #441" — Next.js redacts the real server error message from the client-side error object in production, so the boundary alone can't distinguish this case and route intelligently; preventing the unprovisioned dashboard visit in the first place is the fix).

`/finish-setup` (`web/src/app/finish-setup/page.tsx` + `finish-setup-form.tsx`) is a minimal, session-gated page — not part of the `(app)` route group, since that group's layout renders the full authenticated nav (Customers, Projects, Dispatch, Settings), all of which would 403 for a user who hasn't finished setup. Its only input is `organizationName`; `finishSetupAction`:

- requires an active Supabase session (checked via the session cookie server-side, not a client-supplied token) and redirects unauthenticated callers to `/login` before calling bootstrap at all;
- never reads `role`, `userId`, `organizationId`, or `authSubject` from the submitted form — identity comes exclusively from the verified session, matching every other entry point into `POST /api/v1/auth/bootstrap`;
- calls the same idempotent `bootstrapOrganization` helper `loginAction`/`signupAction` use, so an already-provisioned identity that lands here again (a stale tab, a resubmit after a transient failure) safely no-ops instead of creating a second organization.

The already-orphaned production account (`hello@404tradeos.com`, created before `organization_name` metadata capture existed) is expected to self-heal by completing this flow on its next login — no manual database intervention performed or needed.

## Tests

- `app/tests/auth.service.test.ts` — includes delivery-journal call-site coverage: a sent password reset is recorded with no org and a recipient digest (never plaintext), a sent team invite is recorded with the inviting org, and a journal failure preserves the generic reset response
- `app/tests/resend.delivery-journal.test.ts` — idempotent verified-event processing: duplicate `svix-id`, unrecognized `email_id`, cross-tenant non-correlation, retryable database failure, unknown event types, user-wide password-reset identity, and digest-only storage
- `app/tests/customer-portal.service.test.ts` — includes delivery-journal call-site coverage for a sent portal access email recorded with the owning org
- `app/tests/auth.middleware.test.ts`
- `app/tests/jwt.local.test.ts` — finite local-token expiry, expiration boundary, and malformed-claim rejection
- `app/tests/auth.controller.bootstrap.test.ts` — supertest-level trust-boundary coverage: a bootstrap request body carrying `role`/`userId`/`authSubject`/`organizationId` is rejected (`400`, Zod `.strict()`) before it ever reaches provisioning logic
- `app/tests/auditLimiterKeying.test.ts` — audit finding 6 (2026-12-27): auth/TOTP and customer-portal limiters key the tight budget per account/token/credential/session (SHA-256 hash only, never the raw value) instead of per IP, so shared Vercel egress no longer throttles all users together; a coarse per-IP ceiling (`AUTH_RATE_LIMIT_IP_MAX` / `CUSTOMER_PORTAL_RATE_LIMIT_IP_MAX`, default 200/15min) still bounds guessing across distinct identities; `parseTrustProxy` fails closed on `"true"`, /0 CIDRs, implausible hop counts, and malformed values
- `app/tests/trustProxy.test.ts` — proves `TRUST_PROXY=1` resolves `req.ip` from the single innermost `X-Forwarded-For` entry Vercel's edge appends (silencing `ERR_ERL_UNEXPECTED_X_FORWARDED_FOR`) without trusting an attacker-prefixed chain
- `app/tests/platformProvisioningAuth.test.ts`
- `app/tests/platformProvisioningRateLimit.test.ts`
- `app/tests/rls.integration.ts` (Docker-backed, live Postgres) — includes `bootstrapSupabaseIdentity finds an already-provisioned identity's real membership against live RLS, not a false 409`, the authoritative regression test for the RLS-context bug described above (a mocked Prisma client can't catch an RLS visibility gap), and the delivery-journal tenant-isolation test proving tenant sessions cannot write the journal/inbox tables while the flagged server-only webhook transaction can
- `app/tests/databaseSecurityHardening.migration.test.ts`
- `web/src/app/actions/auth.test.ts` — source-shape pinning (no mock harness exists for Server Actions in `web/`; see the file's own header comment) covering the three-way `loginAction` routing outcome, the `finishSetupAction` auth/trust-boundary guarantees, and the `/finish-setup` page's session gate

## Known limitations

- legacy roles still normalize at session time
- TOTP two-factor is implemented dark-flagged (2026-12-23, design
  2026-12-21): `TOTP_ENROLLMENT_ENABLED` gates enrollment/replace,
  `TOTP_ENFORCEMENT_ENABLED` gates the `resolveAuthContext` MFA gate +
  org-policy requirement; both default off and no production enablement
  has happened. App-level TOTP covers both auth planes — local login
  returns a single-use challenge (the old 501 is deleted; invite-accept
  challenges existing enrolled users; pre-TOTP refresh chains die;
  select-organization cannot mint MFA proof), and Supabase sessions bind
  proof to `sha256(session_id)` in `auth_mfa_sessions`, enforced
  server-side with an explicit allowlist (`mfa_required` /
  `mfa_enrollment_required` 403s). Recovery codes: 10, hashed,
  single-use, one-time display; regenerate requires a TOTP code.
  Per-account DB lockout (10 failures, 15m doubling to 4h cap). Email
  password reset never disables/bypasses/satisfies TOTP; it revokes
  refresh + MFA sessions and the next login still challenges. Org policy
  `optional` (default) / `required_privileged` / `required_all` with
  grace; disable is refused under a requiring policy. Secrets are
  AES-256-GCM sealed under the dedicated CI-generated
  `TOTP_SECRET_ENCRYPTION_KEY` (fail-closed, `_PREVIOUS` rotation).
  New tables (`user_totp_recovery_codes`, `auth_mfa_challenges`,
  `auth_mfa_sessions`, `auth_security_events`) are forced-RLS
  self-only / self-or-login-lookup (migration
  `20261224020000_add_totp_full_implementation`); TOTP routes run
  outside `databaseSession` so failure counters survive error
  responses. Security notices ride the S074 outbox as the tokenless
  `security_notice` kind. Remaining before enablement: migration apply,
  key placement per scope, staging evidence (incl. Supabase
  `session_id` stability across refresh), and Billy's own enrollment
  custody step (authenticator + offline recovery codes)
- local access-token revocation is bounded by the finite JWT lifetime; immediate invalidation of already-issued local or Supabase bearer tokens would require new token state or provider introspection and remains outside S018
- a truly transient bootstrap failure (e.g. a momentary backend blip) on an *already-provisioned* returning user now surfaces a "please try again" message on `/login` instead of letting them through to `/dashboard` on that one attempt — a deliberate tradeoff versus the previous best-effort behavior, made because the old behavior's failure mode (silently continuing to a dashboard that then itself crashes for an *unprovisioned* user) was the exact production incident this recovery flow fixes, and `loginAction` cannot yet distinguish "already provisioned, just had a hiccup" from "not provisioned at all" without a second network round trip
- `app/backend/auth/jwt.ts` verifies Supabase-issued JWTs by dynamically importing `jose` (`await import("jose")`); this project's CommonJS TypeScript build downlevels that into `require("jose")`, so `jose` must stay pinned to a version that ships a CommonJS build (currently `^4.15.9` — `jose` v5+ is ESM-only and throws `ERR_REQUIRE_ESM` at runtime, which is exactly what happened in production before this was caught; see `docs/CURRENT_STATE.md`). `app/tests/jwt.supabase.test.ts` exercises the real `jose` import path end-to-end and will fail the suite if this regresses.
- `TRUST_PROXY` should be set to `"1"` in Vercel Production and Preview for the backend project (`tradeos-costbook`) — Billy's env click, not done by the limiter lane; until then `req.ip` is the shared edge address, which now only affects the coarse per-IP limiter ceilings and IP logging, not the per-account/per-token budgets. `"true"` is rejected to `false` by the parser (fail-closed, `trust_proxy.config_rejected` warning) because trusting every hop would let clients spoof `X-Forwarded-For`; see `app/.env.example`.

## Deferred work

- TOTP enablement sequence (migration → staging key + evidence →
  production enrollment flag → Billy enrolls + dogfood → org
  `required_privileged`); org-assisted delayed TOTP reset (v1.1) and
  trusted-device cookies are explicitly not v1

## Last verified date

2026-08-14

## Staging-only synthetic API fixture identity

`TRADEOS_AUTH_BYPASS` defaults to `false`. When it is exactly `true`, only the backend API may activate the synthetic staging fixture identity, and only after all fail-closed environment checks pass: Vercel must be Preview (or local `APP_ENVIRONMENT=staging`), the backend Supabase URL and `DATABASE_URL` must both resolve to the dedicated staging project, and `TRADEOS_STAGING_FIXTURE_SECRET` must be a strong server-only value. Production and mismatched data planes remain denied.

The former public fixture marker is no longer an authentication credential. The backend compares the presented fixture bearer to the configured secret in constant time, then resolves `staging-owner` through the existing `AppUser` and active `OrganizationMembership` lookup and verifies the fixed synthetic user, organization, email, and owner role before the normal request-scoped RLS session is established.

Web/browser authentication bypass is retired. Preview browser certification must use the real login/session flow and prove the expected synthetic organization before storage state is retained. The staging-repair control provisions or reuses only its managed encrypted staging-branch backend secret, masks it in Actions, rebuilds the exact staging SHA, and passes the value only to the governed evidence process. Secret values must never appear in repository files, logs, or retained artifacts.


## ABC Supplier token rotation and scoped transaction boundaries (October 2026)

Authenticated request/background database sessions expose their already-validated actor only through scoped async-local context. Credential rotation requires that actor to be the same tenant's owner/admin; the SQL Vault function independently revalidates active membership and supplier ownership. The rotation helper starts and commits a separate `basePrisma` session instead of inheriting the pricing transaction proxy. If the Vault write fails, the provider quote flow stops before pricing; a subsequent pricing failure does not roll back an already-committed replacement refresh token. The Cron HTTP bearer token is *not* a tenant credential and grants no direct access to tenant data.

## Validation runtime security upgrade

Money-router schemas are strict (Dec 27 audit): a caller-supplied organization id or other unknown key in an invoice/proposal/estimate/change-order/contract/payment/expense body or queue query is rejected with 400. Organization scope continues to come only from the authenticated membership and the request-scoped RLS session; strictness removes the silent-strip path that could hide a tenant-field drift.

Authentication and portal request schemas use patched Zod 4. UUID-shaped relationship inputs retain the former syntax contract via `z.guid()`; this does not change verified JWT subjects, active membership, portal customer binding, role normalization or forced request-session RLS. body-parser 1.20.9 patches compressed request-body failure handling. HTTP validation remains 400 with correlated structured diagnostics. See `docs/architecture/API_VALIDATION_RUNTIME_UPGRADE.md` for dependency versions, verification and rollback.

## Authentication single-use token boundary

Password-reset tokens are claimed with a conditional unconsumed/unexpired update inside the password-change transaction. A concurrent replay fails with the existing invalid-or-expired response before credentials or refresh sessions change; transaction failure rolls back the claim.

Invitation acceptance likewise conditionally claims a pending, unaccepted, unexpired token before account, membership or refresh-session writes in the same transaction. Concurrent replay returns the existing invalid-or-expired error. Existing invitation roles and inactive-user reactivation behavior are preserved.

After a successful invitation claim, the existing transaction-local provisioning context is bound to the invitation organization. Existing users are bound as the current user before credential updates; new-user creation and membership writes use the established provisioning RLS policies. No privilege is enabled before token validation/claim, and transaction exit clears these settings.

Refresh rotation records the replacement refresh-row UUID in `replaced_by_id`, while the opaque token hash remains only in `token_hash`. See the shared [authentication single-use token boundary](../ARCHITECTURE.md#authentication-single-use-token-boundary) for transaction, replay and logout guarantees.
## Internal out-of-band proposal approval authorization (proposed)

An authenticated staff user with `documents.manage` can record a real
customer's offline approval using the new `accept-offline` proposal endpoint.
The server does not trust `orgId`, `userId`, or role from the request body:
they are derived from `requireOrgId`/`requireAuthContext`, and the proposal
status update is scoped through its owning Project's organization. Inadequate
permissions fail before database mutation; stale/concurrent draft transitions
fail with 409. This staff attestation is not a customer signature or proof of
delivery, and no email is sent. The authenticated customer portal keeps
separate customer/organization scope checks; its proposal responses redact
all staff-only approval metadata except the `staff_recorded_offline` marker.
No tenant membership, authentication, session, or RLS policy is changed.
This is PR-stage code, not deployed acceptance evidence.

## Customer portal privacy for staff-recorded offline proposal approvals

The proposed internal offline proposal-acceptance endpoint is protected by bearer-token
membership, `documents.manage` and request-scoped organization RLS. It is not callable
with a customer-portal session. Internal ProposalDelivery rows may contain staff notes,
approval method, actor ID and other audit evidence. The customer portal's project proposal
list and proposal detail enforce customer+organization scope and project only an offline
acceptance marker; they redact internal metadata, actorUserId and recipientEmail before
serializing the result. The internal audit record is not modified. Customer portal PDF,
normal Send and customer acceptance permissions stay unchanged. This is a source-branch
security boundary pending exact-head CI and nonproduction acceptance.


Malformed-ID handling (2026-12-14, UUID-gate sweep following #1427): customer-portal `:id` path parameters (access-token revoke, project, proposal, invoice, contract) are UUID-gated at the router, after the existing portal-session middleware for session routes; malformed values return `400 Validation failed` instead of reaching Prisma's UUID columns. Authentication, portal-session, and tenant-scoping behavior for well-formed IDs is unchanged.

S102 tenancy (prep, local only, 2026-12-21): the four new tables use forced RLS with org-scoped staff policies whose write clauses also pin the parent row to the same org (FK checks bypass RLS). Portal reads are restricted to the verified customer's projects; the portal acceptance transaction may insert the billing plan/milestones for exactly the proposal named by `app.portal_proposal_id`, mirroring the portal proposal-response policy shape. No new session type, role, or credential.

## Prisma 7 migration — held draft, no behavior change (2026-12-30)

Draft PR #1773 (`status:do-not-merge`, not merged, deployed, or enabled)
prepares Prisma 6.19.3 → 7.10.1: the generated client moves to
`app/generated/prisma`, the datasource URL moves to
`app/prisma.config.ts`, and every client is built through
`app/db/createPrismaClient.ts` with a `max: 1` pg-adapter pool (Prisma 7
ignores `connection_limit`). For the subject of this document there is no
API, schema-model, migration, RLS-policy, permission, workflow, or
behavior change — only the client import/construction path. Merge stays
gated on CI, Render-staging proof, and Billy's batch decision; production
runtime proof is impossible until Vercel serving returns (Jan 23, 2027).
Until it merges, `main` remains on Prisma 6.19.3 and this document's
shipped-behavior claims are unchanged.
