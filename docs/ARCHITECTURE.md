---
status: current
owner: platform
last_verified: 2026-08-09
source_of_truth: true
related_code:
  - app/backend/server.ts
  - app/backend/middleware/auth.ts
  - app/backend/middleware/databaseSession.ts
  - app/db/requestSession.ts
  - app/prisma/schema.prisma
  - app/prisma/migrations/20260703090000_add_search_trgm_indexes/migration.sql
  - web/src/lib/api.ts
  - web/src/lib/clientApi.ts
  - web/src/app/actions/auth.ts
  - web/src/app/api/proxy/[...path]/route.ts
  - web/src/app/api/documents/[...path]/route.ts
  - packages/knowledge-engine/
---

# Architecture

## Repository layout

TradeOS is one first-party product monorepo. Its current implemented runtime has two deployable applications and one existing supporting knowledge package:

- `app/` for the Express and TypeScript API
- `web/` for the Next.js 16 frontend
- `packages/knowledge-engine/` for read-only knowledge/runtime assets

The active product flow is shared across `app/` and `web/`; it is not a set of isolated sub-applications.

The monorepo also reserves `packages/athena/` as the canonical location for the reusable Athena AI/orchestration foundation when that package is introduced through bounded implementation work. This is a target ownership boundary, not a statement that existing production code has already moved there.

Athena owns foundation-level AI concerns: kernel, tool registry, context engine, router, action framework, shared AI interfaces/contracts, capability registration, and orchestration policy. Athena must remain domain-agnostic. Costbook, Estimator, Dispatcher, CRM, Field Tech, Office Manager, and other domain implementations retain their business rules and expose capabilities to Athena through explicit contracts or tool registration.

Do not split first-party TradeOS capabilities into separate repositories merely to create agent or project isolation. Codex projects, threads, and agent missions are working-context boundaries; they should operate from the monorepo root so repository-wide dependencies, tests, governance, and documentation remain visible.

Do not move existing production code solely to make the repository resemble the target package layout during RC1 hardening. `packages/costbook/` may be introduced later only if a demonstrated reusable cross-application Costbook boundary exists.

The governing decision is recorded in `docs/decisions/ADR-005-athena-monorepo-platform-boundary.md`.

## Staging authentication fixture

The staging browser flow enters the existing web proxy/session and backend `requireAuth` seams. A fixed public marker crosses the web-to-API boundary only when both layers prove the staging Supabase project; the API also proves the database target, resolves the fixed owner membership, then uses the normal tenant RLS transaction. This fixture flow is limited to Vercel Preview or an explicitly staged local runtime. Production denies it. The marker has no authority when the flag is disabled.

## Backend and frontend boundaries

Backend responsibilities:

- authenticate and authorize requests
- establish the tenant-scoped database session
- own HTTP contracts and business services
- enforce lifecycle and permission rules
- generate binary document responses

Frontend responsibilities:

- render the authenticated workspace
- use server components and server actions for most reads and writes
- use the browser proxy only for interactive client-side mutations
- keep bearer tokens out of browser JavaScript

## Tenancy and data architecture

Every authenticated API request depends on three layers:

1. bearer JWT verification
2. organization-membership authorization
3. forced PostgreSQL row-level security inside a scoped database session

The organization context comes from the verified identity and the matching active membership, not from request-controlled tenant headers. Bearer extraction in layer 1 is the linear parser `extractBearerToken` (`app/backend/auth/bearer.ts`); it replaced a polynomial backtracking regex (CodeQL #19, #4) with identical acceptance, so no header is accepted or rejected differently.

The public customer portal is a separate identity boundary. A staff-issued
high-entropy magic-link digest is stored in `customer_portal_access_tokens` and
can be redeemed once. Redemption creates a short-lived hashed
`customer_portal_sessions` record carrying the organization and customer
scope. Public requests use a dedicated portal database session with
`app.org_id`, `app.portal_customer_id`, `app.portal_session_id`, and the
transaction-local `app.portal_session_hash` derived from the validated bearer
session. Forced RLS limits session-row visibility to that exact digest; absent
session context fails closed. The raw bearer value stays out of request context
and logs. Resource lookups re-check the project/customer relationship. The portal does not reuse a
staff role. Its only write policies are the exact pending-contract signing
transition, with a separate contract-event insert policy, the exact
first-view invoice transition (`invoices_portal_viewed_policy`, migration
`20261123120100_add_invoice_portal_viewed_policy`): a portal session may move
its own sent invoice to `viewed` and set `viewedAt` from null — a trigger
pins every other invoice column — and record the matching `invoice.viewed`
delivery/activity rows, all keyed by the transaction-local
`app.portal_invoice_id` set by `InvoicesService.markViewed`; and the exact
governed proposal response transition (DES-10-F7, migration
`20261124150000_add_proposal_portal_acceptance`): a portal session may move
its own sent/viewed proposal to `accepted` (drawn signature + printed name,
attributed to the customer record) or to `declined` (optional reason), with a
trigger pinning every other proposal column, and record the matching
`proposal.accepted` / `proposal.declined` delivery/activity rows — all keyed
by the transaction-local `app.portal_proposal_id` set by
`ProposalsService.acceptAsPortalCustomer` /
`declineAsPortalCustomer`. Accepting also awards the owning project under a
separate narrow policy keyed by `app.portal_proposal_project_id`.
Issuance also schedules the raw one-time value for server-side transactional
email delivery after the hashed token record exists. The provider API key and
message construction remain in the backend email adapter; no browser or portal
principal receives provider credentials or gains staff-route authority.
The emailed GET is deliberately non-consuming: it moves the opaque value into
a short-lived, HttpOnly, path-scoped pending cookie and redirects to a clean
confirmation page. Only an explicit same-origin POST redeems the single-use
value, so email security scanners and link previews cannot consume it before
the customer acts.

S103 portal online payments (sandbox slices, livemode fence off) add a
Stripe Connect Express direct-charge path behind a fail-closed fence:
`PORTAL_PAYMENTS_SANDBOX=true` plus an `sk_test_` key and `whsec_` Connect
secret in a non-production environment, or every entry point returns 503 /
hides the pay UI and live keys are refused. Portal sessions may create or
expire only their own payment attempts and can never mark one paid; money
is recorded only by the separate Connect webhook (own signing secret,
event-id dedupe, mode fence rejecting live-mode events, amount/currency
cross-check). Refunds are owner/admin-only. Live activation remains the
founder's explicit word plus the design §13 checklist. See
`docs/architecture/S103_PORTAL_PAYMENTS_SANDBOX.md`.

The S018/S042 hardening keeps this three-layer boundary intact: locally issued access JWTs expire after a finite default lifetime and reject malformed registered claims; when `AUTH_ISSUER` and `AUTH_AUDIENCE` are configured, the local signer emits matching `iss`/`aud` claims and the verifier enforces them. Refresh rotation is single-use under concurrency, local refresh sessions are revoked at logout/password reset/inactive-account rejection, and inactive application users cannot receive a refreshed or bootstrapped session. Supabase bearer verification remains the established signature/issuer/audience/expiration path with finite `exp`/`iat` required; captured access JWTs remain valid until expiry by policy. S043 records server-derived authentication outcomes, authorization denials, security decisions, and sensitive-action terminal outcomes in the durable Athena audit trail when a verified organization context exists; malformed tokens without trustworthy tenant context remain fail-closed and are never enriched from client input.

The request-scoped database session sets:

- `app.user_id`
- `app.org_id`
- `app.role`
- `app.session_source`

The backend establishes those values in `app/db/requestSession.ts` through a Prisma transaction opened by `app/backend/middleware/databaseSession.ts`. `app.role` preserves the supported database role vocabulary; application compatibility normalization is not applied to the SQL session because doing so would widen legacy RLS privileges.
That transaction keeps separate bounded acquisition and execution timers. The
15-second default acquisition wait accommodates parallel authenticated loaders
when a serverless instance intentionally limits Prisma to one connection; it
does not enlarge the database pool or weaken the RLS transaction boundary.
Service-level transactions opened through `runInDatabaseTransaction` also bind the active Prisma transaction to the same async-local routing, so nested service calls and advisory-lock flows use one transaction even outside an HTTP request. When no ambient transaction exists and a validated actor has been established for the request (`runWithSessionActor`), `runInDatabaseTransaction` instead opens a short RLS session from that actor — the same four session variables, scoped to that one transaction only. The Athena chat route uses this shape: it is mounted before `databaseSession` (Fluid PR-4, Lever 3) so the Gemini wait holds no pool connection, and every Athena persist opens its own short session from the controller's actor. A whole tool action still shares one short transaction (reserve, mutation, complete), so the idempotency reservation still guards the mutation it reserves; when the action fails, expires, or is cancelled, the kernel rolls that transaction back, so the reservation rolls back with the mutation and a retry re-executes instead of replaying a cached failure; separate persists no longer share a transaction, so a chat that fails mid-persist can leave an execution record without a generation, or vice versa (partial-failure states are enumerated in the PR-4 record in `docs/CURRENT_STATE.md`). Fluid PR-5 coalesces those persists: the in-memory lifecycle state machine is unchanged, but only the `created` and one terminal transition row are persisted (intermediate hops are summarized as `transitionTrail` on the terminal row), and telemetry spans and audit events flush once each in a batch after the response is determined — a successful draft performs 8 kernel Prisma writes (21 before), with the audit minimum (execution create, terminal transition, terminal audit event, generation record) intact.

Background jobs use the same session model through `runWithBackgroundDatabaseSession`.
The background-session boundary also returns its membership-derived `AuthContext` to the operation callback. This is additive for existing zero-argument jobs and lets operator scripts pass the verified actor directly into services that require explicit authorization context. Jones & Sons candidate ingestion uses `runInDatabaseTransaction` inside that ambient RLS transaction so its advisory lock, duplicate check, and candidate insert share one transaction and tenant context.


Database search-index changes do not alter this tenancy model. The `pg_trgm` extension and the GIN trigram indexes added in migration `20260703090000_add_search_trgm_indexes` operate below the query planner and do not bypass or weaken RLS.

Auth flows that must find a user before any org context exists (login, password reset, invite acceptance, and Supabase identity bootstrap) use a separate, narrower escape hatch instead: an `app.login_lookup` session flag, then `app.user_id` once the user is known, then `app.org_id` once their membership is known — set in that order, inside one transaction. See [modules/auth-and-tenancy.md](modules/auth-and-tenancy.md)'s Database security invariants. Credential tables sit inside that boundary, not beside it: `user_totp_credentials` is self-only and `password_reset_tokens` is self-or-login-lookup only under forced RLS (migration `20261219080000_bind_totp_and_reset_token_rls`), so an administer session from any organization cannot reach another user's credential rows at the database layer.

Workspace switching reuses the same transaction pattern for a different purpose: `GET /api/v1/auth/memberships` reads the caller's active memberships under the login-lookup flag (all of them, not just the current org), and `POST /api/v1/auth/select-organization` re-verifies an active membership in the requested org before issuing a session bound to it. Membership listing carries a dedicated per-user rate limit (600 requests per 15 minutes, keyed on a SHA-256 hash of the Authorization header value and running before requireAuth so the JWT verification itself is rate-limited — the app shell calls it per page load, so the budget is generous, and an IP-scoped limit would throttle all users together through shared Vercel egress IPs); selection carries the shared auth rate limit. The switch never trusts a client-supplied org on its own — without an active membership the request 403s, and the new token's org claim is issued server-side from the verified membership. The two routes deliberately omit `databaseSession` for the same reason login, refresh, and bootstrap do: their service methods open their own transactions, and the middleware would hold the pooler's single connection for the whole request, so the nested acquisition would time out. Since issue #1358 those self-contained auth transactions run on a dedicated lazy Prisma pool (`getAuthClient()` in `app/db/client.ts`) rather than the shared request pool: while any other request held the pool's sole connection for its whole request-scoped transaction, the memberships transaction could not start within its 15-second acquisition wait and 500d. The dedicated pool uses the same restricted `DATABASE_URL` and transaction-pooler configuration; the shared `connection_limit` stays at 1. S094 round 2 (2026-12-24) moves per-request auth resolution (`resolveAuthContext`) onto that auth pool as well and adds a lazy fan-out pool (`getFanoutClient()`) that round-robins with the shared pool for allowlisted read fan-out GETs and the Costbook search short transaction, after retained evidence showed Today's parallel GETs and concurrent search serializing two transactions per request on the shared pool's sole connection; RLS session variables and tenant isolation are identical on every pool. S094 round 3 (2026-12-24, retained run 51603340965) adds one more lazy single-connection pool to each queue — auth resolution round-robins two-wide (`nextAuthPoolClient()`, auth-service transactions unchanged on `getAuthClient()`) and read fan-out cycles three-wide (`getSecondFanoutClient()`) — and extends the fan-out allowlist to the remaining verified read-only Today GETs, after round 2 left rendered Today p50 at 2637/2511 ms against the 2500 ms budget with the single auth connection as the narrowest queue. A 2026-12-27 S094 audit adds one path to that allowlist: `GET /api/v1/billing-milestones/due`, the due-milestone queue S102 (#1604) added to Today's fan-out after round 3 — it had been queueing on the shared pool alone while its sibling queue lists cycle three-wide; the milestone writes stay on the shared pool and the read-after-write exclusions (projects, assigned-job-tasks, onboarding state, hero project) are unchanged.
Workspace switching reuses the same transaction pattern for a different purpose: `GET /api/v1/auth/memberships` reads the caller's active memberships under the login-lookup flag (all of them, not just the current org), and `POST /api/v1/auth/select-organization` re-verifies an active membership in the requested org before issuing a session bound to it. Membership listing carries a dedicated per-user rate limit (600 requests per 15 minutes, keyed on a SHA-256 hash of the Authorization header value and running before requireAuth so the JWT verification itself is rate-limited — the app shell calls it per page load, so the budget is generous, and an IP-scoped limit would throttle all users together through shared Vercel egress IPs); selection carries the shared auth rate limit (per-credential budget plus coarse per-IP ceiling, audit finding 6). The switch never trusts a client-supplied org on its own — without an active membership the request 403s, and the new token's org claim is issued server-side from the verified membership. The two routes deliberately omit `databaseSession` for the same reason login, refresh, and bootstrap do: their service methods open their own transactions, and the middleware would hold the pooler's single connection for the whole request, so the nested acquisition would time out. Since issue #1358 those self-contained auth transactions run on a dedicated lazy Prisma pool (`getAuthClient()` in `app/db/client.ts`) rather than the shared request pool: while any other request held the pool's sole connection for its whole request-scoped transaction, the memberships transaction could not start within its 15-second acquisition wait and 500d. The dedicated pool uses the same restricted `DATABASE_URL` and transaction-pooler configuration; the shared `connection_limit` stays at 1. S094 round 2 (2026-12-24) moves per-request auth resolution (`resolveAuthContext`) onto that auth pool as well and adds a lazy fan-out pool (`getFanoutClient()`) that round-robins with the shared pool for allowlisted read fan-out GETs and the Costbook search short transaction, after retained evidence showed Today's parallel GETs and concurrent search serializing two transactions per request on the shared pool's sole connection; RLS session variables and tenant isolation are identical on every pool. S094 round 3 (2026-12-24, retained run 51603340965) adds one more lazy single-connection pool to each queue — auth resolution round-robins two-wide (`nextAuthPoolClient()`, auth-service transactions unchanged on `getAuthClient()`) and read fan-out cycles three-wide (`getSecondFanoutClient()`) — and extends the fan-out allowlist to the remaining verified read-only Today GETs, after round 2 left rendered Today p50 at 2637/2511 ms against the 2500 ms budget with the single auth connection as the narrowest queue.

Provider webhooks are different: a verified Resend delivery event has no user identity at all, so no tenant session exists to scope the write. The delivery-journal store (`app/db/resendDeliveryJournalStore.ts`) therefore writes only through narrow `tradeos_private` SECURITY DEFINER functions (migration `20261224230000_harden_resend_delivery_journal_rls`, #927 P1, following the email-outbox precedent); the former switchable `app.resend_webhook` GUC policies are dropped because any application-role session could set that flag itself. Tenant reads of `email_delivery_messages` and `email_delivery_events` stay org-scoped under forced RLS, and org attribution for an event is resolved inside the database from the journal row matched by `email_id`, never from payload claims. See [modules/resend-delivery-journal.md](modules/resend-delivery-journal.md).

## Service boundaries

Business logic follows the module pattern:

```text
app/modules/<name>/
  service.ts
  types.ts
```

Controllers own request validation and HTTP shaping. Services take `orgId` explicitly and do not depend on Express request objects.

The closeout and warranty workspace (`app/modules/closeout/`, S069) follows the same pattern: `CloseoutService` owns punch items (`punch_items`), the per-project closeout record (`project_closeouts`, one row per project), and warranty records (`warranty_records`), all with direct `org_id` and forced RLS (migration `20261124120000_add_closeout_warranty_workspace`). Routes mount at `/api/v1/closeout` in `app/backend/server.ts`. The readiness checklist is computed from real project records (completed jobs, signed contract via `signedAt`, non-draft invoice, accepted proposal) and `markReady` 409s with the missing list; no closeout operation writes to Contract, Proposal, Invoice, or Estimate rows. Audit events (`punch_item`, `project_closeout`, `warranty_record`) are recorded through `ActivityTimelineService` with the acting staff user as actor. The customer portal handoff is a read-only projection of the same service (`CustomerPortalService.getProject` carries `closeout`; `GET /api/v1/customer-portal/projects/:id/closeout/document` serves the rendered document as HTML — the pipeline has no HTML→PDF converter). Staff routes reuse `crm.read`/`crm.write`; ready/verify/handoff are manager-only and punch resolve is manager-or-assigned-technician, enforced in the service. RLS write policies spell out the manager roles explicitly (`owner`, `admin`, `estimator`, `dispatcher`) rather than calling `current_app_can_write()`, because the deployed helper was widened to include technician — see `docs/CURRENT_STATE.md` (S069 entry). Portal reads of the closeout tables are additionally customer-scoped by restrictive `*_customer_portal_scope_policy` policies (a portal session reads only its own customer's projects), and the portal checklist's completed-job evidence comes from the narrow read-only `app_completed_job_ids_for_project()` probe (SECURITY DEFINER, same shape as `app_job_belongs_to_caller_org()`) because a portal session cannot read jobs; jobs RLS is untouched. Handoff rechecks the checklist and then writes conditionally in a single statement (still `ready` and no open punch item), so a punch reopen between the recheck and the write cannot land a handoff with an open punch item. Each rendered warranty frame shows the recorded expiry ("Expires", from `endsAt`) and "Not recorded" when none was recorded.

Route groups are mounted centrally in `app/backend/server.ts`.

Transactional email is an external adapter boundary owned by `app/modules/email/service.ts`:
S074 adds a transactional outbox (`email_outbox`, `app/modules/email/outbox.ts`,
`app/modules/email/outboxDispatcher.ts`, `app/db/emailOutboxStore.ts`) for the
three bearer-link emails: issuance and sealed delivery intent commit
atomically, dispatch is idempotent under the original provider
Idempotency-Key with S038 bounded retry/dead-letter, completion records #927
journal correlation in the same transaction, and no plaintext bearer material
is retained at rest (AES-256-GCM under the dedicated
`EMAIL_OUTBOX_SEALING_KEY`, `seal_key_id` for rotation, fail-closed when
absent).

- the API key is read only at send time on the server and is never included in browser bundles
- Resend is called over HTTPS with a verified sender, plain-text plus escaped HTML bodies, and deterministic idempotency keys
- password-reset and team-invite services create the hashed token transactionally, then schedule delivery after the HTTP response
- provider errors never include response bodies or raw tokens; auth routes preserve their existing public response contracts
- this adapter does not add database tables, RLS policies, permissions, or a background worker; Vercel registers the post-response promise with `waitUntil`, while non-Vercel runtimes use a best-effort fallback until a durable transactional outbox is introduced

## Frontend data paths

Preferred frontend paths:

- server components and server actions call `web/src/lib/api.ts`
- interactive client components call `web/src/lib/clientApi.ts` through `web/src/app/api/proxy/[...path]/route.ts`
- binary document downloads stream through `web/src/app/api/documents/[...path]/route.ts`
- backend PDF controllers sanitize the download filename to printable ASCII (`sanitizeDownloadFilename` in `app/modules/documents/format.ts`) before setting `Content-Disposition`, so project names containing non-Latin-1 characters cannot make Node reject the header after rendering
- public customer document downloads stream through `web/src/app/api/customer-portal/[...path]/route.ts` using the HttpOnly portal session
- `web/src/app/actions/auth.ts`'s `signupAction`/`loginAction`/`finishSetupAction` are the one frontend surface that calls the backend directly via `web/src/lib/api.ts`'s `apiFetch` with a Supabase-issued bearer token, rather than going through the session-cookie-based proxy — this is how the frontend links a Supabase Auth identity to an application organization/membership (`POST /api/v1/auth/bootstrap`). `finishSetupAction` (backing the standalone `/finish-setup` page) is the recovery path `loginAction` redirects to when bootstrap reports an authenticated identity with no organization and no recoverable `organization_name` metadata — see [modules/auth-and-tenancy.md](modules/auth-and-tenancy.md#finish-setup-recovery-flow)

## Source-of-truth contract locations

- Roles and lifecycle labels: `app/domain/contracts.ts`
- API route mounting: `app/backend/server.ts`
- Persistent data model: `app/prisma/schema.prisma`
- Search-index rollout: `app/prisma/migrations/20260703090000_add_search_trgm_indexes/migration.sql`
- Forced-RLS request session behavior: `app/backend/middleware/databaseSession.ts` and `app/db/requestSession.ts`
- Web route surface: `web/src/app/**/page.tsx`
- Athena platform boundary: `docs/decisions/ADR-005-athena-monorepo-platform-boundary.md`

## Athena production-readiness boundary

Athena's current RC1 hardening work remains inside the monorepo runtime rather
than a separate package extraction. The implemented boundary now includes:

- durable approval persistence and review routes under `app/modules/athena-approvals/**` and `app/backend/routes/athena.routes.ts`;
- durable audit persistence under `app/modules/athena-audit/**`;
- security audit events for authentication, authorization, security decisions,
  and sensitive-action outcomes, with allowlisted metadata and owner/admin
  review through the observability API;
- operator-facing approval review at `web/src/app/(app)/athena/approvals/page.tsx`;
- first-party context providers for customers, estimates, and costbook, all of
  which still call existing application services instead of reaching Prisma
  directly.

The request-scoped RLS session remains the floor for all of these paths. Athena
review UI and APIs may narrow access further, but they do not bypass the
tenant-scoped database session model documented above.

## Search indexing notes

The repository now requires PostgreSQL `pg_trgm` for substring-search acceleration in the estimating catalog.

Current migration-backed indexes:

- `idx_cost_items_name_trgm` on `cost_items.name`
- `idx_assemblies_name_trgm` on `assemblies.name`
- `idx_materials_name_trgm` on `materials.name`
- `idx_suppliers_name_trgm` on `suppliers.name`

These indexes accelerate the existing Prisma `contains` plus `mode: "insensitive"` pattern that compiles to `ILIKE '%query%'` for name-oriented search behavior.

Current limitation:

- combined name-or-code search in cost items and assemblies may still fall back to a scan-heavy plan because `code` substring matching is not trigram-indexed

Deployment guidance:

- the current migration uses standard `CREATE INDEX`, which is appropriate for the existing tracked migration flow but can take stronger table locks during rollout
- if online index creation becomes necessary for larger production tables, a future migration can switch to `CREATE INDEX CONCURRENTLY` with the usual PostgreSQL migration constraints and extra rollout care

Implementation-specific deep dives belong in module docs and ADRs, not in this file.

## Staging fixture authentication boundary — 2026-10-04

TradeOS does not provide a browser authentication bypass in Preview. The web application always establishes the normal local/Supabase session and the frontend proxy enforces that session before protected routes render.

The backend retains one synthetic, non-production API fixture identity for governed staging evidence. It is available only when all of these conditions are true: `TRADEOS_AUTH_BYPASS=true`; the runtime is a Vercel Preview (or explicit local staging); the Supabase URL and database both resolve to the dedicated staging project; and the request presents the strong server-only `TRADEOS_STAGING_FIXTURE_SECRET`. The bearer is compared in constant time. A successful fixture match does not choose a tenant directly: the backend resolves the fixed synthetic subject through the normal active `AppUser` / `OrganizationMembership` path, verifies the expected owner identity and organization, and then establishes the same request-scoped database/RLS context as other authenticated requests.

The guarded staging-repair control owns provisioning of that encrypted branch-scoped secret. It refuses conflicting operator-owned values, masks the value in GitHub Actions, rebuilds the exact staging Git SHA so current environment configuration is applied, and verifies the synthetic fixture before declaring staging readiness. Production and mismatched data planes fail closed.


## Supplier Cron shared limits and credential durability (October 2026)

The Vercel supplier price-sync route uses two independent, database-backed, atomic rate budgets (authorized and unauthorized) across all serverless instances. They are enforced through a narrowly granted private PostgreSQL function; only a hash of the request key is retained, never a raw address or bearer credential. Database failure prevents worker execution instead of silently falling back to an in-memory budget. Owner/admin background work uses verified tenant sessions. On ABC OAuth token rotation, the Vault write is committed in a separate verified actor-scoped transaction before quote processing continues, so a later pricing rollback cannot undo the provider's replacement token. Neither workflow bypasses supplier-price review/approval gates.

## API validation dependency boundary

Money-router request schemas are strict (whole-app audit Dec 27, lane 03 finding 3): invoices, recorded payments, proposals, estimates, change orders, contracts, portal proposal/contract responses, and job expenses reject unknown body/query keys with a 400 instead of silently stripping sent-but-unread fields. Shared field rules live in `app/backend/moneySchemas.ts`: body money/quantity/percent values must be JSON numbers (no string/boolean/null coercion), and dollar amounts on customer-money surfaces are cent-exact and nonnegative. Catalog unit costs may remain sub-cent; rounding happens only where a total is formed. See `docs/API_REFERENCE.md` (Money-router request validation).

The API now uses Zod 4.6.7 directly, with `$zod` overriding the older nested Vercel configuration validator. This removes vulnerable validation implementations without adding an adapter layer or changing the request auth/membership/RLS stack. Controllers and Athena tools preserve legacy UUID-shaped inputs through `z.guid()`, while explicit record and typed pipeline schemas retain existing data semantics. body-parser resolves to patched 1.20.9. See `docs/architecture/API_VALIDATION_RUNTIME_UPGRADE.md` for dependency versions, verification and rollback.

Draft Resend journal ordering uses a per-message PostgreSQL row lock before event insertion and a provider-occurrence-time guard on status projection; all unique events remain append-only and bounce/complaint flags are sticky. It preserves existing transactions, tenant attribution and forced-RLS policies; no new migration or pool architecture is introduced.

## Authentication single-use token boundary

Password recovery uses an atomic conditional claim of an unconsumed, unexpired reset token before updating credentials, within the same database transaction. This preserves single-use behavior under concurrent requests and rolls consumption back on failure.

Invitation acceptance likewise conditionally claims a pending, unaccepted, unexpired token before account, membership or refresh-session writes in the same transaction. Concurrent replay returns the existing invalid-or-expired error. Existing invitation roles and inactive-user reactivation behavior are preserved.

After a successful invitation claim, the existing transaction-local provisioning context is bound to the invitation organization. Existing users are bound as the current user before credential updates; new-user creation and membership writes use the established provisioning RLS policies. No privilege is enabled before token validation/claim, and transaction exit clears these settings.

Refresh rotation records the replacement refresh-row UUID in `replaced_by_id`, while the opaque token hash remains only in `token_hash`. The conditional single-use rotation and replacement row creation remain in one transaction; replay and logout continue to reject revoked refresh sessions.

## Administrative membership provisioning boundary

The membership upsert reuses the request transaction and rechecks the actor against an active database membership, active application user, matching role and administrative permission before entering the existing transaction-local user-provisioning policy. User resolution, membership mutation and audit insertion commit atomically; the prior provisioning setting is restored before returning. A failed operation rolls back with its enclosing transaction. No policy or database-role privilege changes are introduced. Attaching a user who does not yet belong to the active organization preserves that user's global profile and active flag; the existing member-update contract remains in place for users already in that organization.
## Staff-recorded offline proposal acceptance (draft implementation)

The Proposals service defines a distinct `draft -> accepted` transition for
confirmed out-of-band customer approval. The authenticated controller checks
`documents.manage` and validates method, explicit staff confirmation and a
bounded audit note. The service reads within the request organization and actor
context, validates written scope and positive final price, uses an organization-
scoped status-conditional update, and records `proposal.accepted` in the
existing proposal delivery/activity history tagged `staff_recorded_offline`.
No email, `ProposalSent`, `sentAt` mutation, signature, or schema migration is
introduced. The accepted status feeds the existing Contract/Job handoff.

The customer-portal boundary strips all private staff metadata from tagged
offline acceptance journal entries on both proposal detail and project
summary views; only the source marker is retained for accurate timeline text.
Internal authorized staff retain the full audit record. This branch is
unreleased pending exact-head CI, review and protected staging acceptance.

## Internal offline proposal approval versus customer portal projections

The proposed `POST /api/v1/proposals/:id/accept-offline` uses the existing authenticated,
request-scoped organization tenant and permission boundary; it is not a customer-portal route.
It records a staff-authorized acceptance in the existing ProposalDelivery/activity journal,
without creating a send event or an e-signature. The journal is internal evidence: customer
portal `getProject` and `getProposal` explicitly redact the staff-only acceptance note,
approval channel, actor user ID, recipient address and any other internal metadata while
preserving only a harmless `staff_recorded_offline` source marker for a truthful timeline.
RLS and portal customer/tenant document checks remain mandatory. This is proposed branch
behavior until protected staging acceptance and merge are complete.


Malformed-ID handling (2026-12-14, UUID-gate sweep following #1427): UUID path parameters on these routes are rejected with the central Zod `400 Validation failed` before the controller runs, instead of reaching Prisma's UUID columns and returning a generic `500`. Well-formed UUIDs, authorization, and tenant scoping are unchanged.

## TOTP two-factor, dark-flagged (2026-12-23)

App-level TOTP implemented behind `TOTP_ENROLLMENT_ENABLED` /
`TOTP_ENFORCEMENT_ENABLED` (both default off, nobody enrolled, no
production enablement): additive migration
`20261224020000_add_totp_full_implementation`, local-login challenge
and Supabase `session_id`-bound proof, org `mfa_policy` default
`optional`. Enablement still requires staging migration + evidence,
key placement, Billy-approved production migration, and Billy's own
enrollment custody step.
S102 payment terms (prep, local only, 2026-12-21): new `app/modules/payment-terms/` owns schedule math (integer cents, basis points, exact sum invariant with mismatch refusal), authored terms, acceptance freeze into billing plans/milestones, and milestone actions. It extends the legacy percent-only `paymentScheduleJson` (dual-read mirror) rather than duplicating it; invoices, payments, change orders, jobs, contracts, and the customer portal hook into it at their existing transition points. Due triggers set visibility state only; nothing auto-invoices or collects payment (S103).
Lead qualification (local unpushed slice, 2026-12-26): Project-backed leads gain additive nullable `budget_amount`/`timeline`/`source`/`qualified_at` columns (migration `20261226010000_add_project_lead_qualification`); `POST /api/v1/projects/:id/qualify` stamps qualification inside the existing `crm.write` + tenant boundary, estimate creation carries a `leadContext` projection into the workspace, the Athena rail is deterministic derivation from saved facts (no model call), and customer-portal project reads use an explicit allowlist excluding the lead fields. `/ready` probes all four columns.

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
