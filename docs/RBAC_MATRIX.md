---
status: current
owner: platform
last_verified: 2026-08-24
source_of_truth: true
related_code:
  - app/domain/contracts.ts
  - app/modules/auth/service.ts
  - app/modules/jobs/service.ts
  - app/modules/athena-tools
  - app/modules/athena-permissions
---

# RBAC Matrix

## Staging fixture role

The optional Preview staging auth fixture resolves through the existing active `OrganizationMembership` with canonical `owner` role in its dedicated test organization. Its privileges are the ordinary owner permissions, restricted by the same request-scoped tenant RLS. The bypass guard checks the exact fixture identity and staging database target; it does not create a new role or alter the matrix below. Production cannot enable this mode.

## Canonical roles

Current canonical roles:

- `owner`
- `admin`
- `dispatcher`
- `technician`

Legacy compatibility mappings:

- `estimator` maps to canonical `dispatcher`
- `viewer` maps to canonical `technician`

Legacy roles are compatibility inputs only. New documentation and new product claims must use the canonical role names.

Role coherence (audit findings 7/8/19, Dec 27, 2026, held draft): dispatcher is scheduler-only — `company.manage`/`settings.manage` are owner/admin only, so `requireOrgAdmin()` no longer admits dispatcher/estimator to billing checkout/portal, Athena organization policy, feature flags, settings update, Brand Studio writes, or company-profile update; `dispatch.manage` scheduling is retained. Admin passes every CRM role gate (equipment, service agreements, import, company read, notes, payments). `requireRoles()` normalizes estimator→dispatcher; viewer is never normalized to technician on write gates (read-only, proven by closeout/project-task tests). Expenses: reads `billing.read`, create/update/receipt owner/admin/dispatcher/technician (estimator denied, matching jobs-RLS visibility), void owner/admin only. Technicians capture photos (image only) and site visits only on actively assigned jobs (no scheduling/rescheduling, no deletes), backed by policy-only migration `20261227120000_role_coherence_technician_capture` (manifest 117). DB residue: `current_app_can_administer()` still admits dispatcher for tables that use it directly; the API gate above is the enforced boundary until a follow-up RLS narrowing.

## Shared permission model

Shared permission keys from `app/domain/contracts.ts`:

- `team.manage`
- `company.manage`
- `settings.manage`
- `crm.read`
- `crm.write`
- `dispatch.manage`
- `billing.read`
- `billing.write`
- `documents.manage`
- `notes.write`
- `activity.read`
- `costbook.read`
- `costbook.write`
- `costbook.manage`

## Major-module permissions

| Module | owner | admin | dispatcher | technician |
| --- | --- | --- | --- | --- |
| Team and organization management | Full | Full except ownership transfer semantics | No (scheduler-only) | No |
| CRM and projects | Read/write | Read/write | Read/write | Read-only |
| Jobs and scheduling | Full including overrides | Full including overrides | Manages dispatch and assignments without owner-only overrides | Field-scoped access only |
| Proposals, contracts, invoices | Full | Full | Operational document and billing support | Read-only |
| AI suggestion generate/apply (`POST .../ai-suggestions`, `.../ai-suggestions/apply`) | Full through `crm.read`/`crm.write` | Full through `crm.read`/`crm.write` | Full through `crm.read`/`crm.write` | Read-only (`crm.read`); cannot apply suggestions |
| Structured AI estimator draft/apply | Full through `billing.write` | Full through `billing.write` | Operational estimating support through `billing.write` | No write access |
| Costbook workspace foundation | Full through `costbook.read`/`costbook.write`/`costbook.manage` | Full through `costbook.read`/`costbook.write`/`costbook.manage` | Read-only through `costbook.read` | Read-only through `costbook.read` |
| Notes and activity | Full | Full | Full | Can write notes and read activity |
| Brand Studio and settings | Full | Full | No | No |

Costbook hierarchy PATCH operations intentionally split ordinary editing from lifecycle control. Changes to Division, Category, or Subcategory fields such as `code`, `name`, and `sortOrder` require `costbook.write`; any PATCH that includes `isActive` additionally requires `costbook.manage`, matching the existing manage-only DELETE/deactivation boundary. Owner/admin currently hold both permissions, but this distinction is enforced independently so a future write-only Costbook role cannot activate or deactivate hierarchy records.

Change-order reads require `billing.read`; change-order creation, edits, line-item changes, deletion, approval, and rejection require `billing.write`. Creation accepts an optional non-negative initial `amount`, priced as a single 1 × amount line item in the same transaction so the created total is priced immediately; the permission is unchanged — creation still requires `billing.write`. Approval and rejection emit an attributable activity event (`entityType: "change_order"`, `eventType: "change_order.approved" | "change_order.rejected"`) with the authenticated staff user as actor and the previous/new status, change-order number, project, and recalculated amount in metadata; the permission itself is unchanged, and customer-portal approve/reject does not exist for change orders (ADR-010 as amended by DES-10-F7, which adds a governed proposal-only approve/reject path — proposals only, never change orders). Closeout reads require `crm.read`; closeout creation, punch and warranty writes, ready, and handoff require `crm.write`. Mark-ready, verify, reopen, and handoff are additionally manager-only (owner/admin/dispatcher); punch resolve is manager-or-assigned-technician, enforced in `CloseoutService` because the shared permission keys cannot express "the assigned technician" (the same reason job field transitions carry no permission key). The portal's completed-job probe (`app_completed_job_ids_for_project()`) grants no permission and changes no role: it is a read-only, org/customer-scoped evidence read for the portal checklist only, and portal reads of the closeout tables are additionally customer-scoped by restrictive RLS policies — a portal customer still cannot write closeout rows and still cannot read another customer's rows. Supplier reads require `costbook.read`; supplier creation, edits, and deletion require `costbook.manage`. These are application-layer gates in addition to the existing forced-RLS tenant floor.

Internal Crew Plan reads (`GET /api/v1/estimates/:id/crew-plan`) require `crm.read` and writes (`PUT .../crew-plan`) require `crm.write`, both additionally refused while `ESTIMATE_CREW_PLAN_ENABLED` is dark; the saved plan copied into a job's accepted baseline inherits the baseline's manager-only read rule (nulled for technicians) and has no customer-portal access path.

S008 changes estimate lifecycle normalization only. It does not change estimate permissions, roles, organization scoping, or the existing `crm.read`/`crm.write` boundaries.

S094 rounds 2–3 change no permissions: auth resolution moving to the dedicated auth pools (round-robined two-wide in round 3), the read fan-out pool round-robin for allowlisted GETs (three-wide in round 3; 2026-12-27 audit adds the S102 `GET /api/v1/billing-milestones/due` Today queue read, `billing.read` gate unchanged), and capabilities mounting before `databaseSession` (still behind `requireAuth`) alter only which pooled connection a transaction runs on — role gates, membership checks, and forced RLS are identical.

The Dispatch week calendar (#1396) changes no permissions: job reads keep the existing jobs RLS narrowing, and dated tasks render through the existing `crm.read` org task feed (now with an optional due-date window). Scheduled site visits on the same board (#1401) likewise render through a `crm.read` org-scoped feed (`GET /api/v1/projects/site-visits`) inside the existing auth/RLS session stack; no new permission or role.

Project status changes (`PATCH /api/v1/projects/:id/status`) require `crm.write` and tenant scope, unchanged by the `awarded -> completed` transition allowance; the web dropdown filtering and error notice are presentation only and grant no permission.
Lead qualification (`POST /api/v1/projects/:id/qualify`) and opportunity-fact edits require the same `crm.write` + tenant scope (local unpushed slice 2026-12-26); no new permission key, and customer-portal project reads exclude budget/timeline/source/qualifiedAt.

## Tenant-boundary behavior

- all roles are tenant-scoped by organization membership
- no role bypasses RLS
- cross-organization reads and writes are denied by session-scoped RLS
- customer portal requests are scoped by forced RLS to the organization, customer, and exact validated session digest; sibling and cross-organization sessions remain hidden, missing session context fails closed, and portal access can read only that customer's shared project documents and write only the exact pending contract-sign transition, the exact first-view invoice transition (`viewedAt` from null; `status` changes only from `sent` to `viewed`, or stays unchanged for any non-draft invoice; every other invoice column pinned by trigger; see `docs/modules/invoices-and-payments.md`), and the exact governed proposal response transition (DES-10-F7: `sent`/`viewed` → `accepted` with a drawn signature + printed name attributed to the customer record, or → `declined` with an optional reason; every other proposal column pinned by trigger; accepting also awards the owning project, declining leaves it untouched; see `docs/modules/proposals.md`)
- PDF download filename sanitization changes no permission: invoice, contract, and proposal PDF reads still require `billing.read`, and portal PDF reads remain portal-session-scoped; only the `Content-Disposition` filename is folded to printable ASCII so non-Latin-1 project names cannot break the header
- issuing and emailing a customer portal access link remains a staff-only `documents.manage` action; delivery is a server-side side effect and grants no additional staff or portal permission
- portal DB-layer scoping (2026-12-19, migration `20261219060000_scope_portal_session_rls`): restrictive SELECT policies limit a portal session to its own customer's estimates, estimate lines, and payments, deny it `organization_billing`, the email delivery journal, `athena_memories`, and raw `organization_settings`, and preserve only the `logoUrl` `settings_asset_uploads` row the portal PDF logo loader reads; no staff role, permission, or webhook/background plane changes
- S074 email-outbox delivery state grants no permission to any role: tenant sessions have no SELECT/UPDATE/DELETE policy on `email_outbox` (insert-only inside the issuance transaction, org- or user-scoped by forced RLS), and dispatch transitions run only through server-only `tradeos_private` SECURITY DEFINER functions invoked by the immediate dispatcher or the `CRON_SECRET`-authorized cron route — not a user JWT route
- S077 operator controls add no role or permission key: `/api/v1/operations` requires explicit owner/admin at route and service layer (dispatcher/technician denied, cross-org 404/empty), mutations are flag-gated (`OPERATOR_CONTROLS_MUTATIONS_ENABLED`, default off until staging evidence), email reads are redacted invite/portal-only definer-function reads (password-reset rows excluded, terminal rows never resent), and every mutation writes an append-only `operator_action_audit` row
- S081 organization pricing policy adds no role or permission key: `/api/v1/settings/pricing-policy` writes and version/audit reads require explicit owner/admin at service layer mirrored by forced RLS (dispatcher/estimator read the governing suggestion and ever-activated rows only; technician/portal/foreign denied), and `POST /api/v1/estimates/:id/pricing-policy/apply` additionally requires `crm.write` for the explicit author apply
- S103 portal payments (sandbox, livemode fence off) add no role or
  permission key: Connect account/onboarding/refund require explicit
  owner/admin, portal self-pay requires the portal session for that
  customer/invoice, refunds are admin-plane only (portal customers and
  Athena have no refund path), and every entry point fails closed unless
  the sandbox fence (`PORTAL_PAYMENTS_SANDBOX=true`, `sk_test_` key,
  non-production) is configured — live keys refused, production disabled
- the Resend delivery journal (`email_delivery_messages`, `email_delivery_events`) has no API surface and no role permission: no staff role can read or write it through the API, tenant reads are org-scoped at the database boundary, user-wide password-reset rows are visible to no tenant, and writes are server-only through `tradeos_private` SECURITY DEFINER functions (#927 P1; the former switchable `app.resend_webhook` GUC policies are dropped, so setting that flag gains a session nothing). A bounce or complaint only sets a `suppression_candidate` flag; no delivery suppression is performed from it (see `docs/modules/resend-delivery-suppression-policy.md`)
- request headers cannot select or impersonate a tenant
- S018 authentication hardening preserves these role boundaries. ADR-010 adds a separate non-staff customer portal principal; it is not a canonical staff role, cannot reach staff routes, and does not expand the staff permission matrix.
- Locally issued access JWTs now carry configured `AUTH_ISSUER`/`AUTH_AUDIENCE` values so signer and verifier agree on `iss`/`aud`; this restores authentication validity only and does not add, remove, or broaden any role or permission.
- waiting longer to acquire the request-scoped transaction changes only
  contention handling; verified JWT and organization-membership authorization
  remain enforced upstream, and the transaction-local `app.*` RLS settings
  are still established inside the acquired transaction
- Fluid PR-4 (Athena transaction split) changes no role or permission: the
  chat route runs outside the request-scoped transaction, but each persist
  opens its own short RLS session carrying the same membership-derived
  canonical role (`app.role`) from the controller's validated actor, so no
  role is widened and cross-organization reads and writes are still denied
  by session-scoped RLS. The actor is never taken from request input.


- Background/operator jobs identify their actor by user and organization, not by a supplied role. `runWithBackgroundDatabaseSession` re-verifies active membership, derives the role, and now passes that resolved `AuthContext` to the operation callback. Jones & Sons candidate ingestion still requires `costbook.write`, while the existing Costbook candidate RLS write policy remains an independent database enforcement layer.

KNOWN-GAP Lane 3 (2026-12-19, migration `20261219070000_known_gap_lane3_rls_hardening`) aligns the DB layer with the matrix above without changing any permission grant: technician sessions can no longer insert/update/delete customers, projects, project files, estimates, proposals, contracts, change orders, invoices, payments or site visits through RLS (operations-writer predicate owner/admin/dispatcher/estimator; technician notes/activity writes preserved); dispatcher sessions can no longer write organization memberships or other users' rows (team administration is owner/admin at both the service and RLS layers, dispatcher membership reads for dispatch/crew pickers preserved); user creation is provisioning-plane only; and crew write policies use the service manager set owner/admin/dispatcher, so legacy estimator crew writes deny consistently. Dispatcher company/settings/brand writes through `current_app_can_administer()` are unchanged.

can_write residue narrowing (2026-12-21, Billy approved Option 1; migration `20261221090000_current_app_can_write_residue_narrowing`, manifest 107) closes the 28 policies / 27 tables Dec 19 left on `current_app_can_write()` without redefining the helper: Bucket A operations writer (owner/admin/dispatcher/estimator) for change-order line items, proposal selections/allowances/deliveries, invoice deliveries, contract events, service addresses/agreements, customer equipment, project tasks (already technician-excluded; assigned-technician update carve-out unchanged), tags, tag assignments and attachments; Bucket B costbook manage (owner/admin) for suppliers, subcontractors, regions, cost items and Davis-Bacon determinations/rates (dispatcher/estimator are costbook.read-only); Bucket C owner/admin for feature flags and operations for portal-session staff read/mint; Bucket D action splits keeping technician field writes — comment/activity insert (comment update/delete author-or-operations, activity append-only below owner/admin), per-user recent items/saved views, and org-inbox notifications (creator-bound insert, can_write mark-read update, operations delete; no recipient column exists). Supplier price-update enqueue narrows to operations. Ten residue tables plus portal sessions now carry policy-matrix behavioral cells; the rest are covered by `can-write-residue.rls.integration.ts`.

## Assigned-technician restrictions

Jobs have extra scope restrictions beyond the shared permission map:

- technicians can only access jobs where they have an active assignment
- the job detail payload's `assignedTechnicians` field mirrors the active assignments already visible in its `assignments` records (same scoped read, no new privilege); it exists so role gates that read assigned user IDs (e.g. the job Athena route) see the same data the dispatch list exposes
- technicians can accept or decline only their own assignments
- assignment accept/decline enforces the field-worker role boundary (`technician`/`owner`/`admin`/`dispatcher`) before the assignment lookup; any other role fails with 403 instead of a misleading 404. Assignees always hold an assignable crew role (`technician`/`owner`/`admin`) by construction, so no legitimate caller is excluded by this check.
- technicians may move assigned jobs through field states that the service permits
- owners and admins can override schedule conflicts
- a conflict override requires a nonempty reason and is recorded with the normal
  activity attribution; dispatcher and technician callers fail closed when they
  attempt to override
- only owners and admins can reopen completed jobs
- the centralized Job lifecycle contract in `app/modules/jobs/lifecycle.ts` preserves the existing action graph: completion is `on_site -> completed`, cancellation is limited to `scheduled|dispatched|paused`, and owner/admin reopen is `completed -> unscheduled|scheduled`; no role receives generic status-write access
- Job scheduling/job-number and AI Estimate Assist advisory locks now use Prisma `$executeRaw` for the existing PostgreSQL lock statements; this concurrency implementation repair does not change authentication, organization membership, forced-RLS enforcement, lifecycle authority, or any role permission.
- `GET /api/v1/jobs/dispatch-summary` (the Dispatcher Workspace's org-wide attention aggregate) requires authentication but no elevated role — it introduces no new privilege check. The existing `jobs_select_policy` RLS narrowing above still applies to its underlying `count()` queries, so a non-owner/admin/dispatcher caller receives real, correctly-scoped-to-them counts rather than an org-wide total; the response labels this via a `scope` field so the UI never presents a narrowed count as if it were org-wide
- S033 invoice-readiness acknowledgement uses the existing manager boundary (`owner`/`admin`/`dispatcher`); technicians cannot invoke it. The route remains organization-scoped under forced RLS and does not create invoice or payment records.
- rescheduling a dispatched job requires the same schedule permission as any reschedule plus an explicit `confirmDispatchReversal` confirmation; the confirmation is a caller acknowledgement, not a new role or privilege — dispatchers, owners, and admins who may reschedule may confirm the reversal, and no role gains dispatch authority from it.

## Athena business tools (A12)

A12's 19 first-party Athena tools (`app/modules/athena-tools/**`) declare permissions from the exact same shared permission-key list above - no separate Athena permission system exists, and A4 (`app/modules/athena-permissions`) remains the sole authority that evaluates them at dispatch time. Every tool is `risk: "low"`, so A4 auto-`allow`s any actor whose role already holds the declared permission via the shared role table above; A4 `deny`s everyone else, the same as any other route.

| Permission | Athena tools gated by it |
| --- | --- |
| `crm.read` | `office.search-customers`, `office.summarize-customer`, `field.job-context`, `field.create-recommendation` |
| `crm.write` | `office.create-follow-up` |
| `billing.read` | `estimator.analyze-estimate`, `estimator.compare-estimates`, `costbook.lookup`, `costbook.analyze-margin`, `costbook.recommend-price` |
| `billing.write` | `estimator.create-estimate`, `estimator.update-estimate`, `office.prepare-invoice` (preview-only - see below) |
| `dispatch.manage` | `dispatcher.schedule-job`, `dispatcher.assign-technician`, `dispatcher.optimize-day`, `dispatcher.weather-impact` |
| `notes.write` | `field.add-note` |
| none (`[]`) | `field.update-job-status` - `JobsService`'s own `assertFieldWorker`/`assertManager` and technician-assignment checks are the real authorization boundary for who can transition a specific job, since no shared permission key here is granular enough to express "the technician assigned to this job" |

Two tools are gated by a permission stronger than what they technically execute, deliberately, to keep the *capability* restricted to the intended persona even though the *action* is read-only: `office.prepare-invoice` requires `billing.write` (office/management roles only) but never creates or sends an invoice - it returns a preview draft only, matching the shared permission table's existing "Proposals, contracts, invoices" row (technician stays read-only). `costbook.recommend-price` requires only `billing.read` and never writes a stored price, so a technician (who already holds `billing.read`) can see a price recommendation without needing `billing.write`.

See `docs/athena/roadmap/A12-business-tool-rollout-implementation-plan.md` section 5 for why every A12 tool is `risk: "low"` rather than `medium`/`high` (in short: none of them sends, finalizes, or changes a stored price - the categories that would require approval - and production has no real approval-verifier submission surface yet for a `medium`/`high`-risk tool to complete against).

## Athena approvals and audit review

- Athena approval review routes and the operator-facing `/athena/approvals`
  surface are limited to `owner` and `admin`.
- A requester may submit and read their own approval request record, but may
  not review or self-grant it.
- Database RLS on `athena_approvals` allows requester reads and inserts, while
  row updates are restricted to operator roles (`owner`/`admin`/`dispatcher`)
  as a defense-in-depth floor under the narrower HTTP layer.
- Athena audit/event review in the operator console is also owner/admin only,
  even though the underlying audit table keeps actor-scoped visibility for
  non-operator callers.
- S043 security audit events use server-derived actor and organization context;
  authentication failures, authorization denials, security decisions, and
  sensitive-action outcomes do not add a role or permission. The security-event
  review endpoint remains owner/admin only and accepts bounded filters for
  event type, actor, outcome, and time range.

## Current auth-specific constraints

- first-owner provisioning creates an `owner`; this only happens once per identity — `POST /api/v1/auth/bootstrap` looks up an existing membership (by verified `authSubject`/email) before ever provisioning, so calling it again for an already-bootstrapped user (which the frontend now does on every login, not just at signup) returns their existing role and never creates a second organization or membership, and the client-supplied `organizationName` is ignored entirely once a membership already exists. That lookup runs inside a transaction that explicitly sets the `app.login_lookup` → `app.user_id` → `app.org_id` RLS session flags in sequence (a fixed production bug — see `docs/modules/auth-and-tenancy.md`'s Database security invariants), since the request has no established org context yet
- `organizationName` (and only `organizationName`/`regionCode`/`fullName`) is the sole client input the first-owner provisioning path accepts; `bootstrapSchema` (`app/backend/controllers/auth.controller.ts`) is a Zod `.strict()` object, so a request body carrying `role`, `userId`, `authSubject`, or `organizationId` is rejected outright (`400`, before any provisioning logic runs) — see `app/tests/auth.controller.bootstrap.test.ts`. Role is always the hardcoded `"owner"` literal in `OrganizationProvisioningService.provision`; identity is always the verified JWT's `authSubject`/email, never the request body
- workspace switching adds no role or permission: `GET /api/v1/auth/memberships` and `POST /api/v1/auth/select-organization` are authenticated-user operations scoped to the caller's own active memberships. Selection 403s without an active membership in the requested org (including for inactive users) and never trusts a client-supplied org id on its own; the issued token's org claim is server-derived from the verified membership. Listing carries a dedicated per-user rate limit (600 requests per 15 minutes, keyed on a SHA-256 hash of the Authorization header value and running before requireAuth so the JWT verification itself is rate-limited — the app shell calls it per page load, so the budget is generous, and IP-scoped limiting would throttle all users together through shared Vercel egress IPs); selection carries the shared auth rate limit (per-credential budget plus coarse per-IP ceiling; no role/permission change). The routes run without the request `databaseSession` middleware because the service methods open their own transactions; that is a transaction-session design point, not an authorization change — the 403 rule and the forced-RLS floor are unchanged. Since issue #1358 those self-contained transactions run on the dedicated auth pool (`getAuthClient()` in `app/db/client.ts`) instead of the shared request pool, because sharing it starved membership listing with 'Unable to start a transaction in the given time' 500s; still not an authorization change.
- bearer extraction is not an authorization change: `requireAuth` and bootstrap now read the token through the linear parser `extractBearerToken` (`app/backend/auth/bearer.ts`) instead of the regex `/^Bearer\s+(.+)$/i` (CodeQL #19, #4); acceptance is identical, so no role, permission, membership, or RLS rule changes
- team invites are currently limited to `dispatcher` and `technician` roles
- password-reset delivery is public and rate-limited; invite delivery does not change the existing owner/admin write boundary, tenant scoping, or forced-RLS floor
- compatibility values may still appear in stored memberships but are normalized during auth/session resolution
- legacy `estimator` retains existing compatibility permissions and has read-only Costbook access through `costbook.read`; it does not receive `costbook.write` or `costbook.manage`
- S042 adds no role or permission. Logout uses the caller's resolved user identity to revoke that user's local refresh sessions; password reset and inactive-account rejection apply the same lifecycle revocation without widening organization access.
- KNOWN-GAP Lane 1 adds no role or permission and removes a database-layer allowance: TOTP credentials are self-only and password-reset tokens are self-or-login-lookup only under forced RLS, so owner/admin/dispatcher administer sessions no longer reach another user's credential rows at the DB layer (migration `20261219080000_bind_totp_and_reset_token_rls`)

## A12.1 transactional event authorization

A12.1 changes transaction semantics, not permissions. The six required canonical event publishers continue to use the same authenticated organization, actor, service-level authorization, and shared permission boundaries described above. Making business mutation plus durable canonical-event persistence atomic does not grant a new role, permission, bypass, or cross-tenant capability; subscriber delivery remains asynchronous and outside the authorization-sensitive business transaction.


## S030 dispatcher verification (active)

Dispatcher actions continue to use the existing bearer authentication, organization membership, service authorization, and forced-RLS boundaries. Active technician visibility excludes declined assignments, and crew assignment (job creation and Dispatch) accepts only `technician`/`owner`/`admin` membership rows — founder-as-crew is assignable, `dispatcher` is office-only and fails with a role-naming 409 (Dec 11, 2026); conflict overrides remain enforced by the existing owner/admin service policy.

S031 preserves those boundaries while making the schedule check concurrency-safe:
the authenticated organization and technician identifiers form the transaction
lock scope, and the lock covers both conflict reads and the schedule/assignment
write. This does not widen dispatcher permissions or allow a caller to select a
different organization through request input.

## Staging synthetic fixture identity — 2026-10-04

The staging fixture bearer is **not** an RBAC bypass. It authenticates only the fixed synthetic staging subject after the staging-only environment/data-plane guard and secret check pass. Authorization then follows the normal membership model:

- the synthetic user must exist and be active;
- the fixed synthetic organization membership must be active;
- the canonical role must resolve to `owner`;
- the resolved user ID, organization ID, email, and owner role must match the dedicated staging fixture;
- request-scoped database/RLS context is still established from that resolved membership;
- a public marker, missing/weak secret, Production runtime, wrong Supabase project, wrong database, inactive/missing membership, or mismatched fixture identity fails closed.

No browser role or permission is granted through this mechanism. Preview browser tests sign in through the real authentication flow and exercise the permissions of the authenticated smoke-tenant membership.


## Supplier sync operational privileges (October 2026)

The supplier price-sync endpoint uses a platform Cron bearer secret; this does **not** establish a tenant identity. Every configured job still checks an active organization membership and passes through the normal background RLS session. The ABC refresh-token Vault wrappers authorize only an active tenant owner/admin with the configured supplier, and rotation persists in its own actor-scoped transaction (never under the PostgreSQL administrator connection). The `tradeos_app` restricted database role may execute only the private rate-budget wrapper and the two reviewed Vault helpers; it has no direct access to the shared budget table or Vault secrets. Rate-budget keys are SHA-256 hashes separated into authorized and unauthorized namespaces.

## Validation runtime and permissions

Strict money-router schemas (Dec 27 audit) change validation only, never authorization: permission and role checks run exactly as before, and a caller-supplied `orgId` (or any unknown key) in a money-router body/query is now a 400 rather than a silently stripped field. No role gains or loses a permission.

The Zod 4 security migration preserves the previous identifier shape contract using `z.guid()`. Parsing a nil/legacy identifier conveys no authority: JWT identity, organization membership, domain permissions, parent-record checks and forced RLS are unchanged. Customer portal identity and technician assignment restrictions remain in force. No role or permission is added by this dependency repair. See `docs/architecture/API_VALIDATION_RUNTIME_UPGRADE.md` for dependency versions, verification and rollback.

## Personal field-task ownership and status updates (2026-10-27)

Implementation on `feat/field-task-ownership` adds nullable
`ProjectTask.assignedUserId` (user FK, no name-based backfill). Shared job tasks
remain readable. Only the authenticated technician personally assigned by user
ID, with an active non-declined JobAssignment on a nonterminal/unarchived Job,
may use `PATCH /api/v1/jobs/:jobId/tasks/:taskId/status`. The strict payload is
status plus mandatory expectedUpdatedAt. The transaction locks Job/assignment
rows, checks tenant/identity/revision, updates atomically and records activity.
Stale saves return 409; invisible/not-assigned records return 404.

The migration removes technicians from the historical broad project-task write
policy (whose generic helper includes technicians), adds a narrowly scoped RLS
update policy, and restricts technician updates to status/timestamps with an
immutable-column trigger. DB-controlled timestamps retain millisecond revision
precision. Technician task create/delete/reassignment remains denied.

Owner/admin/dispatcher may create or revise explicit assignment through the
Project Tasks forms and the existing guarded generic PATCH. The new scoped
`GET /api/v1/projects/:id/task-assignees` returns only permitted active-member
choices and a server-derived capability. Legacy estimator ordinary task writes
are preserved; this new identity-administration capability is not silently
granted. Existing office status/title/note updates do not revalidate historical
assignment eligibility unless identity or Job linkage changes.

Today and Field job details return a server-derived canUpdateStatus flag based
on the actual auth role, not the normalized settings presentation role. Only
explicit nonempty matching identity, revision and capability enable the shared
status editor; older/partial responses fail closed. UI saves use the narrow
Job endpoint and verify record/project/Job/status before showing success.
Assignment changes refresh the source and operational routes. No optimistic
queue dismissal, automatic retry, financial change or production migration.

This is a schema/RLS change requiring governed review and migration rehearsal
before activation. Unit/type/build and hosted PostgreSQL/browser results must
be recorded from the final head; authored tests alone are not certification.

## Step 9 proposal-to-job conversion permission (PR #810, merged 2026-11-04)

`POST /api/v1/jobs/from-proposal/:proposalId` uses the existing Job manager
boundary (owner, admin, dispatcher) and request-authenticated `orgId`; no
new role or permission is introduced. Technicians and customer-portal users
cannot convert proposals. The source proposal must be accepted and scoped
through its project to the actor's organization. The service address must
be active, in the same organization, and owned by the linked customer.
Existing forced RLS remains in effect; any real DB permission proof requires
the reviewed migration and staging tests before deployment.


### Accepted proposal job snapshot read permissions (PR #810)

Managers (owner/admin/dispatcher) can read the accepted commercial baseline through scoped Job detail. Assigned technicians continue to receive their job scope, location, and lifecycle data but have `acceptedBaselineJson` redacted in the Job detail response; the manager-only approved-baseline route does not grant technicians commercial access. No cross-tenant access or role elevation is permitted.

## Conversion scope prerequisite — 2026-10-30

The existing conversion roles and tenant checks are unchanged. Manager authority
does not permit replacing missing accepted scope with mutable Project scope;
see [accepted Job scope integrity](WORKFLOW_LIFECYCLES.md#accepted-job-scope-integrity).

## Authentication single-use token boundary

Password-reset possession grants a single transactional password change. Concurrent reuse of a consumed reset token grants no credential update or refresh-session mutation; organization roles and membership permissions are unchanged.

Invitation acceptance likewise conditionally claims a pending, unaccepted, unexpired token before account, membership or refresh-session writes in the same transaction. Concurrent replay returns the existing invalid-or-expired error. Existing invitation roles and inactive-user reactivation behavior are preserved.

After a successful invitation claim, the existing transaction-local provisioning context is bound to the invitation organization. Existing users are bound as the current user before credential updates; new-user creation and membership writes use the established provisioning RLS policies. No privilege is enabled before token validation/claim, and transaction exit clears these settings.

Refresh rotation records the replacement refresh-row UUID in `replaced_by_id`, while the opaque token hash remains only in `token_hash`. The conditional single-use rotation and replacement row creation remain in one transaction; replay and logout continue to reject revoked refresh sessions.
## Proposed staff offline proposal acceptance

`POST /api/v1/proposals/:id/accept-offline` requires `documents.manage`,
matching the normal internal proposal accept/send management boundary.
The API derives actor and tenant identifiers exclusively from the authenticated
request, rejects unknown/absent actor/org, and does not accept caller-provided
tenant identifiers. Owners/admins and any other explicitly authorized
`documents.manage` role may record offline acceptance; non-authorized
technician/viewer roles receive 403. The service conditionally updates only a
proposal whose parent Project matches the authenticated organization, and
forced RLS remains in effect. A confirmation checkbox and approval note do
not grant permission on their own. Customer portal contexts cannot invoke
the staff-only action or view the staff's private acceptance note. This
transition remains an unshipped feature until reviewed staging acceptance.

## Staff-recorded offline proposal acceptance (proposed)

`POST /api/v1/proposals/:id/accept-offline` requires an authenticated organization
member with `documents.manage`, as does the normal internal proposal acceptance.
The controller never accepts org or actor identifiers from the request body; it derives
them from the verified session. A technician without that permission is denied 403.
Staff must positively confirm that the customer approved a written scope and final
price outside TradeOS, choose in-person/phone/external signed-copy channel, and enter
an audit note. The service conditionally transitions only an org-scoped **draft**
proposal to accepted and rejects stale or concurrent changes. This route
creates no customer portal acceptance or signature authority of its own —
portal acceptance authority comes only from the governed portal endpoints
(DES-10-F7: `POST /api/v1/customer-portal/proposals/:id/accept|decline`),
never from a staff-recorded offline acceptance. Customers can see an approval milestone,
but the customer projection strips all internal acceptance note/method, actor and
recipient details, retaining only the offline source indicator. This route remains
unreleased until reviewed and staged.


Malformed-ID handling (2026-12-14, UUID-gate sweep following #1427): a non-UUID path parameter now returns `400 Validation failed` before the controller; this is input validation only and changes no role, permission, or tenant-access rule. A well-formed UUID belonging to another organization still follows the existing authorization path.

## TOTP two-factor, dark-flagged (2026-12-23)

App-level TOTP implemented behind `TOTP_ENROLLMENT_ENABLED` /
`TOTP_ENFORCEMENT_ENABLED` (both default off, nobody enrolled, no
production enablement): additive migration
`20261224020000_add_totp_full_implementation`, local-login challenge
and Supabase `session_id`-bound proof, org `mfa_policy` default
`optional`. Enablement still requires staging migration + evidence,
key placement, Billy-approved production migration, and Billy's own
enrollment custody step.
S102 payment terms (prep, local only, 2026-12-21): terms/plan reads require `billing.read`; terms authoring and org defaults require `documents.manage`; milestone bill/mark-due/waive require `billing.write`. Portal customers read only their own project's terms/plan under restrictive RLS scope policies and may insert the frozen plan/milestones only inside their own proposal-acceptance transaction; they get no update/delete on any S102 table and no pay action (S103). Lane B (2026-12-25, local/unpushed, no migration): milestone split, clear org defaults, dark fixed-date cron sweep (flag off, no vercel.json entry), credit change orders end to end, contract PDF renders the frozen milestone snapshot; S050 readiness contract written in the backlog + `docs/architecture/S050_LAUNCH_STABILIZATION_PLAN.md` (S050 stays PLANNED behind S048 DONE + READY-slot gates).

## Status-label presentation (S070, 2026-12-30)

Canonical status labels (`getStatusLabel` in `app/domain/contracts.ts`)
are presentation only: they grant no permission, change no role mapping,
and expose no status a surface could not already read. Portal milestone
statuses render with the same wording as staff billing surfaces; portal
scope and RLS posture are unchanged.

## Prisma 7 migration — merged, serving staging (2027-01-01)

PR #1773 (merged 2027-01-01, `143f12c82`) moved Prisma 6.19.3 → 7.10.1: the generated client moves to
`app/generated/prisma`, the datasource URL moves to
`app/prisma.config.ts`, and every client is built through
`app/db/createPrismaClient.ts` with a `max: 1` pg-adapter pool (Prisma 7
ignores `connection_limit`). For the subject of this document there is no
API, schema-model, migration, RLS-policy, permission, workflow, or
behavior change — only the client import/construction path. Merged 2027-01-01 (`143f12c82`, PR #1773) after Render-staging
displacement proof; staging serves Prisma 7, production runtime
proof waits for Vercel serving return (Jan 23, 2027). This
document's shipped-behavior claims are otherwise unchanged.
