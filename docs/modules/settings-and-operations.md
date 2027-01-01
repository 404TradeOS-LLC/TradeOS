---
status: current
owner: platform
last_verified: 2026-09-27
source_of_truth: false
related_code:
  - app/modules/settings
  - app/modules/admin-dashboard
  - app/modules/supplier-integration
  - app/modules/supplier-database
  - app/backend/routes/settings.routes.ts
  - app/backend/routes/adminDashboard.routes.ts
  - app/backend/routes/supplierIntegration.routes.ts
  - app/backend/routes/supplierDatabase.routes.ts
  - web/src/app/(app)/settings/page.tsx
  - web/src/components/settings/settings-console.tsx
  - web/src/lib/settingsAssetCleanup.ts
---

# Settings and Operations

## Lane F simplification — seven sections, one brand editor (2026-12-27, draft)

Settings is seven sections (Company, Brand & Documents, Pricing, Team &
Access, Athena, Account & Security, Personal). Brand/document identity is
edited only in Brand Studio; Settings links there. Write-only controls
(communication toggles, template pickers, security/API policy fields,
CRM/estimating workflow fields, overhead/profit/waste/material/supplier
defaults, developer metadata rows) are removed from the UI only — stored
values are retained. `PATCH /settings` is a true partial update: the web
client sends changed keys only on the v3 write contract (v2 already
shipped as complete-draft-minus-legacy-Athena and keeps that shape for
independent rollback) and the server writes
only present keys (organization columns and BrandProfile fields included),
so an unrelated save cannot materialize defaults or clobber Brand Studio.
Non-admins see read-only Settings and Brand Studio instead of
edit-then-403. Payment-schedule defaults live inside Pricing; the Today
hero picker lives inside Personal. The Knowledge Engine section is gone;
live counts remain draft PR #1620's panel to re-home under Athena.

## Athena organization settings dependency audit (ASC-001)

Verified against TradeOS main `8ace030a21fa6406a2c0e097c88e7b2ece8820e9`.
All nine legacy keys below use the same storage and authorization boundary:
`OrganizationSettings.settingsJson` via `OrganizationSettingsService`. The GET
controller derives organization and actor from request context. PATCH derives the
organization from request context and requires an organization administrator
(owner/admin). The existing full-snapshot API still validates and returns the
legacy values. The browser continues using its existing draft hydration and
save path to retain values already stored.

| Legacy key | Unsaved web default | Effective runtime behavior |
| --- | --- | --- |
| `aiProvider` | Empty string | `flags.ts` and `resolveAthenaProvider` select Google Gemini, fake, or disabled via `ATHENA_PROVIDER_MODE`. Google also requires a configured key. |
| `defaultModel` | Empty string | The Gemini adapter reads `ATHENA_GEMINI_MODEL` with a `gemini-3.5-flash-lite` fallback. |
| `temperature` | Empty string | The Gemini adapter sends `0.3`. |
| `aiMonthlyBudget` | Empty string | The kernel checks per-organization UTC daily spend with `ATHENA_DAILY_SPEND_CAP_USD` (default USD 1). This check reads recorded spend before each real draft; concurrent in-flight calls can exceed it. |
| `promptTemplate` | Empty string | The kernel and provider assemble prompts from request context and existing contracts. |
| `aiPermissions` | Empty string | Athena uses its permission policies, tool registry, approvals, and action engine. |
| `voiceTranscription` | False | No legacy-key consumer. Editable dictation and jobsite photo work are tracked in PR #1289. |
| `ocrEnabled` | False | No legacy-key consumer. Document intelligence is tracked in PR #1280. |
| `autoEstimate` | False | No legacy-key consumer. Existing estimating actions use the governed Athena tool and approval path. |

The frontend schema previously offered OpenAI, Azure OpenAI, and Anthropic.
Those options and all nine editable controls are now replaced by availability
information in Settings. The duplicate automatic-estimate control in Estimating
is removed. `settings-control-center-contract.test.ts` covers both surfaces.
The table describes source behavior. It does not certify deployment status.

## Athena Settings diagnostics and model usage

There is no Knowledge Engine Settings section (Lane F); the existing `embeddingsModel` and `cachePolicy` stored values and settings API contract remain compatible. Owners and admins reach Athena diagnostics at `/athena/ops` and estimated model usage and cost at `/athena/models`. Those pages retain their existing deployment and role checks.
The Knowledge Engine Settings section reports diagnostics, embedding selection and cache tuning as unavailable. The existing `embeddingsModel` and `cachePolicy` values and settings API contract remain compatible. Owners and admins reach Athena diagnostics at `/athena/operations?view=overview` (the Operations tab also carries Events & DLQ, Tool health, and Recovery views; legacy `/athena/ops` redirects there) and estimated model usage and cost at `/athena/models`. Those pages retain their existing deployment and role checks.

## Athena organization draft policy

Athena's version 1 organization draft policy is stored at `OrganizationSettings.settingsJson.athenaOrganizationPolicy`. Missing policy inherits the product default, which allows drafts when deployment configuration permits them. Administrators can pause or allow model drafts. A revision mismatch requires reloading the policy before another write. The kernel reads policy before generation and records changes in Athena's existing audit store.

## Athena actuals learning settings (Q4, dark by default)

Owner/admin-only surface under `/api/v1/settings/athena-learning`
(status, acknowledge, toggle, job confirm, forget; see
`docs/API_REFERENCE.md`). Consent state lives in
`OrganizationSettings.settingsJson.athenaActualsLearning` (the settings
merge preserves unknown keys); the acknowledgement record is notice
version + timestamp + actor + choice. The org default is ON once the
environment flag `ATHENA_ACTUALS_LEARNING_ENABLED` is enabled —
including existing beta orgs (Billy overrides 2026-12-23) — with an
equal-weight opt-out; turning off stops capture immediately, and
"Forget my pricing history" deletes facts + profile aggregates without
touching source records and stays reachable while dark or opted out.
No web UI yet: the Settings → Athena learning page and the notice
surfaces are enablement blockers, not merge blockers for the dark
slice. Do not enable the flag before that UI ships in the same release
and staging isolation proof passes.

## Concurrent organization settings saves

Workspace Settings and CRM update the same organization settings JSON document. An update of the parent organization serializes the two save paths before either reads and merges the document.

## Legacy Athena write compatibility (ASC-003)

The full organization settings PATCH accepts existing clients that supply the
nine legacy Athena keys and current clients that omit them. Supplied keys
retain their existing validation. An omitted key keeps its saved value through
the existing JSON merge. A missing legacy key on a new organization remains
absent in storage. Settings omits the nine dormant values from its save payload when GET advertises
`writeContractVersion: 2` (complete draft minus legacy keys) or `3`
(changed keys only, Lane F). The draft still displays the active settings
and retains the full payload fallback for older servers.

## ABC selected-account failed-line explanation (2026-10-13)

The Costbook **Test selected ABC price** result now shows a short, screened
`ABC says:` explanation only when the matching provider line has a
non-OK status and the API's existing privacy filter accepts it. Opaque
messages containing customer/Ship-To identifiers, credentials, URLs,
markup or secrets are replaced with the existing status-only fallback.
This is a diagnostic aid for provider-eligibility discussions: it does not
change account/branch validation, OAuth, quote amount eligibility, Material
cost, pricing approvals or persistent account selection.

Live OAuth and Ship-To discovery succeeded on October 13. SKU `654210`
still returned an ABC per-line `Error`, not an eligible priced item.
A valid ABC test item/account must be verified; do not make up pricing or
request extra OAuth grants merely because a line is ineligible.

## ABC Supply sandbox OAuth reauthorization (2026-10-11)

Costbook → Supplier connection (moved from Settings, Lane F stack 2) has a guarded **Connect / Reauthorize ABC** button
(visible to workspace `owner`/`admin` only; the backend enforces
`costbook.manage` plus the owner/admin role). It calls
`POST /api/v1/supplier-integrations/abc/oauth/authorize` through the
existing same-origin API proxy and redirects the founder's browser to
the ABC sandbox authorize URL. After the founder signs in at ABC and
approves access, ABC redirects to the allowlisted TradeOS callback,
which exchanges the code server-side and stores only the refresh token
in the Vault-backed credential store. The browser lands back on
Costbook with a success/error flag; no ABC tokens are ever collected,
displayed, or shipped to the browser.

Operator prerequisite: the callback URI
`https://api.404tradeos.com/api/v1/supplier-integrations/abc/oauth/callback`
must be registered on the TradeOSCostbook sandbox app in the ABC
Developer Portal (Manage Applications → TradeOSCostbook → Manage →
OAuth 2.0 Redirect URIs → ADD ADDITIONAL) before the flow can complete.
The API also requires `ABC_OAUTH_STATE_HMAC_SECRET` (a long random
server-side secret, set on Vercel Production + Preview): it keys the
HMAC-SHA256 hashes of OAuth state and browser-binding tokens stored in
`abc_oauth_authorization_states`, and the authorize endpoint fails closed
with 503 when it is unset. Rotating it invalidates only in-flight
authorizations (10-minute TTL); stored refresh tokens are unaffected.
Reconnecting does not create Materials, approve prices, or start the
scheduled sync; verify with **Test ABC connection** afterwards.

Security properties: the callback is bound to the initiating browser via
a short-lived httpOnly/Secure/SameSite=Lax cookie (RFC 6749 section 10.12)
whose secret never leaves the cookie; a missing or mismatched cookie
rejects the callback without consuming the state. The web API proxy
forwards upstream `Set-Cookie` headers so the backend-set binding cookie
reaches the browser.

Fix note 2026-10-11: the authorize endpoint initially 500'd in
production (TTL parameter type mismatch against the state-table
wrapper); the call now casts explicitly and the button works as
described above.

Callback persistence repair 2026-10-12: production callback logs identified a
Prisma connection-pool timeout (pool limit 1) while persisting the new
authorization-code refresh token. The callback's tenant-validated background
session already owns a transaction; the Vault write now reuses that same
transaction without acquiring a second pool connection. Provider-driven
refresh-token rotations during pricing use an independently committed
transaction through a lazily initialized, separate, bounded Prisma pool.
The existing tenant-scoped Vault SQL wrapper is unchanged; the new pool avoids
a deadlock if the caller holds the only connection in the request pool. An unsuccessful callback does not establish a connected ABC
account; retry user-present authorization after deployment.

Diagnostic note 2026-10-12: when the callback fails, the Settings
redirect carries `?abc_oauth_step=request|state|exchange|persist`
alongside `?abc_oauth=error`, naming the stage that failed — `request`
(ABC returned no code), `state` (unknown/expired/replayed state or a
missing/mismatched browser-binding cookie), `exchange` (callback client credentials are missing or ABC rejected
the code exchange), or `persist` (refresh-token storage failed). The
step carries no secrets and the Settings UI behavior is unchanged.

## ABC user-presence / scheduled-pricing compliance guard (2026-10-12)

ABC's Third-Party Aggregator guidance says real customer pricing is
user-present. Even a valid owner/admin identity in a scheduled worker
is **not** an active ABC-authenticated person at pricing-request time.
The default supplier sync now **rejects background ABC pricing before reading
the Vault refresh token or calling ABC**, with a durable failure outcome
rather than a silent success or an unsupported supplier price proposal.
Do not configure the ABC supplier in `SUPPLIER_PRICE_SYNC_JOBS` or enable
unattended ABC price collection. The Vercel cron remains available for
other supported supplier feeds, without bypassing existing approval gates.
For ABC, use an explicit owner/admin action in Costbook to list accounts,
select a Ship-To and branch, then request a read-only sandbox quote.
No unit mapping or estimate price is certified by the demo.

This is also a **production-access gate**: requesting an ABC Partner
Developer Production application, providing the required logo and attending
ABC's integration demo are founder/provider actions, not deployment flags.
See [ABC aggregator demo and production checklist](../operations/ABC_SUPPLY_AGGREGATOR_PRODUCTION_DEMO.md).
Official sources:
https://apidocs.abcsupply.com/getting-started/ and
https://apidocs.abcsupply.com/third-party-aggregator-integration-track/.

## ABC Supply Ship-To account discovery API (2026-10-12)

The authenticated `GET /api/v1/supplier-integrations/abc/accounts` endpoint
offers a read-only foundation for the future Settings Ship-To selector.
Role access and tenant isolation follow the shared [RBAC matrix](../RBAC_MATRIX.md)
and [domain model](../DOMAIN_MODEL.md); the endpoint additionally requires
a matching ABC Supplier before loading the tenant's server-side Vault
credential and querying the ABC **sandbox** Search Accounts API. OAuth client credentials
are sufficient to begin discovery even if branch and Ship-To have not been
selected: pricing configuration still requires those values. No request-provided
organization, supplier, branch or Ship-To account is accepted. ABC's `account.read`
scope requires a fresh user-present reauthorization for older pricing-only grants.
Discovery has a 15-second deadline, bounded provider pagination, a normalized
account/branch response, and safe 409 responses for insufficient account grant.
No account selection, saved preference, pricing request, Material update or
unattended customer-price synchronization is performed by this endpoint.
The Costbook ABC panel now offers an owner/admin read-only **Find ABC accounts**
action. It shows account/branch choices from this authenticated endpoint, including
empty-results, reconnect and generic failure states. The chosen Ship-To and branch
exist only as ephemeral component state, never saved in TradeOS settings or browser
storage; they are **not** passed to the price probe or used for scheduled sync.
Costbook offers an explicit **Test selected ABC price** action for two
server-allowlisted sandbox diagnostic SKUs. The new read-only endpoint
re-fetches the active authorized Ship-To and associated active branch on each
request, and obtains a user-scoped ABC `pricing.read` quote only after that
check. No selected account is persisted and no Material, supplier observation,
price proposal or pending approval is created. Quoted stocking units are
displayed as provider evidence but are not verified against a canonical
Material mapping. The existing connection probe remains separate.
The quote screen cancels in-flight requests when Ship-To, branch or SKU changes
and ignores stale responses, so a returned amount cannot be shown under a
different selection. The request budget is shared atomically across Vercel
instances through the existing protected supplier cron SQL limiter, in a
separate `abc-selected-quote` namespace. It uses the existing independent
bounded restricted Prisma pool, not the busy authenticated request pool,
and fails closed on database errors.
Actual successful ABC sandbox pricing requires a user-present grant and
provider verification; CI alone does not establish it. Production access
remains subject to ABC Third-Party Aggregator approval (issue #719).

## ABC Supply sandbox connection test (2026-10-09)

Costbook → Supplier connection has a guarded **Test ABC connection** button for the
single reviewed `ABC-654210` supplier SKU. It sends an authenticated,
tenant-scoped request to `POST /api/v1/supplier-integrations/abc/price-probe`
using the existing same-origin API proxy; it never collects, displays or
ships ABC tokens to the browser. Backend access requires both an active
owner/admin role and `costbook.manage`.

The operator probe validates one active supplier product, exact unique
SKU, canonical mapping, nonzero observation and either an unlinked
product or exactly one linked Material verified in the same tenant and supplier,
then makes a sandbox price request using the same durable Vault rotation
helper as scheduled sync. It can report a positive USD price or a
provider failure/status; it also displays the ABC response UOM (when supplied)
and flags whether it matches the historical source unit. When a line is not
priced, the panel shows `providerStatusMessage` only when a matching failed
line includes a short, safe, plain-language explanation. The API suppresses
untrusted URLs, markup, account/ship-to numbers and credential-like or opaque
identifiers; Settings displays a neutral fallback if the message is withheld.
This is diagnostic only, not proof of product eligibility. That source unit by
itself is not proof of ABC stocking UOM. The background ABC feed refuses
price proposals with missing or mismatched response units. No Materials,
SupplierPriceUpdates, MaterialPriceAudits or Estimate prices are written by the
connection test. Initial Material baseline approval remains separate.


## Supplier evidence workflow identity helper (2026-10-09)

In the authenticated **Costbook** workspace, an active owner/admin
can copy the production 47802 GitHub supplier-evidence seed's tenant
`orgId` and their own TradeOS application `currentUserId`. The latter is
returned by `OrganizationSettingsService.getSettings` from the authenticated
request context; the UI verifies it against the existing active owner/admin
team-membership list. This intentionally does not infer identity from an email
address or a membership row UUID. Missing, duplicated, or unauthorized actor
records fail closed (no ID card). The UI does not create membership records,
trigger the workflow, change Material prices, or bypass any RLS, review, or
GitHub Actions approval gate.

## Purpose

Own the organization settings control center, internal admin summaries, supplier records, supplier review operations, and the Settings-side compatibility surface for canonical Brand Studio data.

## Source code locations

- `app/modules/settings/*`
- `app/modules/admin-dashboard/*`
- `app/modules/supplier-integration/*`
- `app/modules/supplier-database/*`
- `web/src/app/(app)/settings/page.tsx`
- `web/src/app/actions/settings.ts`
- `web/src/lib/settingsAssetCleanup.ts`

## Core models

- `OrganizationSettings`
- `SettingsAssetUpload`
- `Supplier`
- `SupplierPriceUpdate`
- `MaterialPriceAudit`

## Routes

- `/api/v1/settings/*`
- `/api/v1/admin/*`
- `/api/v1/suppliers/*` — removed in the Dec 27, 2026 backend-deletions audit (held draft PR #1708, zero verified callers); supplier data is served through the canonical Costbook/supplier-integration surfaces
- `/api/v1/supplier-integrations/*`

## Permissions and tenancy

See [RBAC_MATRIX.md](../RBAC_MATRIX.md).

- supplier integration reads require `costbook.read`
- queue creation/sync operations use the existing Costbook write boundary
- approve/reject requires `costbook.manage` and remains an owner/admin governance operation under current role mappings
- Settings brand-asset upload/removal/cleanup uses the existing admin-equivalent `team.manage`, `company.manage`, or `settings.manage` boundary
- organization context is server-derived and request-scoped; forced PostgreSQL RLS remains the tenant floor for application metadata

## Supplier price-feed transport

`SupplierIntegrationService` remains the canonical queue/review/worker/scheduler implementation. The generic transport is review-first and never auto-applies Material prices.

- trusted feed endpoints come only from server-side `SUPPLIER_PRICE_FEED_ENDPOINTS`, keyed by Supplier ID
- arbitrary request URLs and `Supplier.website` are not feed endpoints
- configured endpoints require HTTPS and reject redirects
- an existing supplier integration credential, when configured, stays server-side
- feed responses use the bounded `materialId` + `proposedUnitCost` quote contract
- ingestion creates pending `SupplierPriceUpdate` proposals; approved proposals continue through the existing transactional Material update plus `MaterialPriceAudit` path
- PR #257's merged supplier-review concurrency repair atomically claims pending approval/rejection rows so competing reviewers cannot apply or audit the same proposal twice
- the canonical review collection uses organization-scoped bounded search/filter/sort/keyset pagination
- scheduler execution uses the landed organization/supplier advisory lock plus bounded outcome/correlation metadata

Supplier-SKU discovery/matching and provider-specific connectors beyond ABC Supply remain future work; current feed rows must identify a TradeOS Material by `materialId`.

### ABC Supply sandbox adapter (PR #684; legacy background wiring superseded)

`app/modules/supplier-integration/abcSupply.ts` implements the `SupplierFeedFetcher` contract against the ABC Supply Connect Partner sandbox APIs. Sandbox-only: production hosts are absent from the module. Refresh-token user auth (`pricing.read` scope; pricing is unavailable via `client_credentials` for TPAs), access tokens cached with a 60s refresh margin (cache keyed by scope so pricing and account tokens never mix), up to 50 line items per pricing request with `purpose=estimating`, non-OK or $0.00 lines skipped. `app/modules/supplier-integration/abcAccount.ts` adds sandbox Account API discovery: `POST /api/account/v1/search/accounts` with the documented `accountType=Ship-to` filter (requires the `account.read` grant — requested at authorization; older pricing-only tokens get a sanitized 403 until re-authorized), returning Ship-To accounts with their branches and filtering out retired branchless accounts per ABC guidance. Discovery traverses all reported pages up to a hard limit of 100 pages (50 records each), rejecting invalid or inconsistent pagination, missing `shipTos` fields, and excessive result sizes instead of returning an incomplete or fabricated empty account list. Lines whose SKU maps to more than one Material are skipped rather than pricing the wrong material. Configuration is via `ABC_SUPPLY_SANDBOX_*` env vars. This provider adapter remains a lower-level mapping utility, but **scheduled ABC price fetching is disabled** for Third-Party Aggregators; no background quote is generated or proposed. The explicit user-clicked Costbook sandbox quote performs read-only pricing, with no Material writes.

ABC production environment gate (#719, dark): `resolveAbcEnvironment()` in `app/modules/supplier-integration/abcEnvironment.ts` is called at every ABC entry point — config loading, token minting (before the token cache), Price Items, Search Accounts, catalog browse/import, stored-catalog reads, OAuth authorize/state/callback/exchange, the pricing probe, and the supplier-feed ABC routes. Sandbox hosts are constants in that module; no production host is guessed. `ABC_SUPPLY_PRODUCTION_ENABLED` unset/empty/`false` keeps sandbox behavior unchanged; `true` (or any unrecognized value) fails closed with `AbcProductionNotApprovedError` until ABC grants Third-Party Aggregator production approval in writing and a reviewed PR adds production hosts/credentials. The flag must not be set before that approval.

Wiring: `SupplierIntegrationService` still uses `fetchDefaultSupplierFeed` (`app/modules/supplier-integration/feed.ts`). For the designated `ABC_SUPPLY_SANDBOX_SUPPLIER_ID`, scheduled cron/worker/one-shot sync now raises a **terminal**, non-retryable `abc_user_present_required` outcome before accessing Vault, Materials or ABC. It does not fall back to the generic HTTPS endpoint even if configured. All other suppliers continue using the generic HTTPS fetcher and review-first queue. Explicit owner/admin sandbox account discovery and Price Items calls use the separate user-present controller route with a 15-second deadline and Vault-backed token rotation; `ABC_SUPPLY_SANDBOX_REFRESH_TOKEN` is bootstrap/recovery-only. The access rules are defined by the [supplier integration credential boundary](../DOMAIN_MODEL.md#supplier-integration-credential-boundary). Token persistence failures remain fail-closed.

Supplier rows for the feed targets come from the static costbook dataset, not hand-made rows: `npm run db:import-suppliers` (`app/scripts/import-suppliers-from-dataset.ts`) upserts one `Supplier` row per distinct `supplierCode` in `app/modules/costbook/supplierPrices47802.ts` (ABC_SUPPLY, HOME_DEPOT, JONES_AND_SONS, LOWES, MENARDS, NIEHAUS), keyed on `apiIntegrationKey`, then prints the supplierCode → UUID table. Copy the `ABC_SUPPLY` UUID into `ABC_SUPPLY_SANDBOX_SUPPLIER_ID`. The script auto-selects the organization when exactly one exists and requires `--org-id` otherwise; `--dry-run` previews without writing.

Live validation (2026-10-06, via browser + ReqBin since the VM egress proxy blocks ABC traffic): OAuth authorization_code flow → token exchange → product search → pricing all returned HTTP 200 against the sandbox. The documented `lines` request shape is accepted. Sandbox branch is `340` (Orem UT) with ship-to `2010466-2` — the sandbox's only active ship-to serves UT/ID/MT branches only, so Billy's real Terre Haute branch `579` is rejected there with a 401 business error; `579` goes back into `ABC_SUPPLY_BRANCH_NUMBER` when ABC grants production access. Billy decided to stay in sandbox.

## Brand Studio compatibility

S015 is merged and complete. Brand Studio is the canonical organization-brand source; Settings remains its compatibility/admin surface. Canonical values take precedence over legacy Settings fallbacks, legacy non-empty values can be adopted non-destructively, unrelated operational Settings JSON remains owned by Settings, and explicit clears do not repopulate stale shell values.

Lazy adoption on `GET /settings` is conditional per field (PR #1601): when a BrandProfile row exists, each legacy value is written only where that field is still null in the database (guarded `updateMany`), and when no row exists the adoption upsert is create-only. A concurrent settings save therefore always wins over a racing read's adoption, including when the S094 read fan-out runs the GET beside a PATCH on another pool connection.

S016 is also merged and complete. Canonical organization branding is consumed by the authenticated proposal, invoice, contract, and shared document-rendering seams with deterministic fallbacks and safe asset/color/font handling. This supersedes older notes that claimed persisted Settings/Brand Studio fields had no downstream document consumer. Remote PDF logo fetching and arbitrary font loading remain intentionally outside that trust boundary.

## Settings brand assets

Settings Console assets (`logoUrl`, `darkLogoUrl`, `iconUrl`, `watermarkUrl`) use the private `project-files` bucket through a server-only Supabase service-role client after session, organization, and permission checks. Browser clients receive only the app-owned authenticated proxy URL. Audit Step 5 (Dec 19, 2026): the proxy and settings delete/supersede paths re-pin the DB-recorded bucket/path to the declared bucket and the session org's generated path before any service-role touch; the bucket is pinned in code and `NEXT_PUBLIC_SUPABASE_STORAGE_BUCKET` / `SUPABASE_STORAGE_BUCKET_PUBLIC` are no longer read.

`SettingsAssetUpload` stores the authoritative bucket/path/content-type/size metadata. Upload replacement follows upload-new → record-current → remove-previous ordering, so a cleanup failure cannot invalidate the current asset.

S017 is merged and complete. Its server-only reconciliation path:

- defaults to dry-run
- scopes listing to the exact organization/asset namespace
- protects the metadata-referenced current object
- applies a 24-hour grace period
- accepts only generated object names
- fails closed when listing evidence is incomplete
- deletes only when explicitly run with `dryRun: false`

The remaining limitation is operational rather than missing implementation: stale non-current objects can remain in private Storage until an authorized operator runs reconciliation. S017 intentionally did not introduce an automatic deletion scheduler or new retention policy.

PDF logo reference reconciliation (issue #870): the Settings logo save (`OrganizationSettingsService.updateSettings`, `app/modules/settings/service.ts`) applies the same plan as Brand Studio's `updateProfile` in the same transaction — a verified owned-storage logo URL derives the `SettingsAssetUpload(orgId, "logoUrl")` slot, the org-owned proxy URL leaves it untouched, and any other value (external URL, another org's object, unverified object, cleared logo) deletes it. Existing in-storage logos recorded only as a URL are backfilled by `app/scripts/backfill-pdf-logo-references.ts` (dry-run by default, `--apply` to write, owner/admin only). It also clears a stale slot when the current logo is external or unverifiable, and re-reads the candidate immediately before any write so a concurrent save is not undone. The PDF loader and renderers are unchanged and resolve the org logo only through the hardened loader.

## Request-scoped transaction convention

Settings uses the repository's request-scoped Prisma transaction boundary. A prior production defect caused `PATCH /api/v1/settings` to call `prisma.$transaction(...)` on the active transaction client; it was repaired by using the established `runInDatabaseTransaction()` helper, which reuses the current request transaction. Static regression coverage now guards against reintroducing that nested-transaction misuse in application modules.

## Frontend surfaces

- `/settings` is the contractor-facing Control Center. It opens on Pricing and prioritizes Company, Pricing, Estimating, Team & Access, Communication, and Athena before Advanced/admin tooling.
- `/settings/billing` remains the dedicated live subscription surface.
- internal admin HTML surface at `/admin`

The Settings UI distinguishes persisted organization keys from product-level fallbacks. Organization-specific fallback values are intentionally blank/off rather than populated with demo company, pricing, supplier, AI-budget, or security facts. Select/display defaults such as timezone, currency, units, language, date formatting, theme, and base visual colors may still have product fallbacks; the UI identifies values that have not been persisted for the active organization.

The backend `PATCH /settings` controller validates the complete organization-settings schema, so the Control Center sends the full draft on save. The frontend does not claim partial-update semantics. To keep complete saves truthful, organization-specific fallback values are blank/off rather than populated with demo business, supplier, pricing, AI-budget, or security facts; canonical organization branding supplies the required real company name on reads.

Pricing remains a defaults surface, not a competing Costbook. Labor/markup/overhead/profit/waste/material/supplier defaults can be configured here, but Costbook provenance remains authoritative for price trust and Settings does not upgrade stale, placeholder, or unverified supplier data. The labor rate and markup percent saved here must be non-negative numbers: the settings service rejects a negative value with a 400 instead of writing it, and the estimate engine treats any negative value already stored as unset rather than applying it to pricing.

Settings shows no sample-data sections or invented records: Templates, Connections, Billing, Backups, and Audit Log scaffold sections were removed (Dec 24, 2026) until live backends exist; `/settings/billing` remains the dedicated live subscription surface, and live ABC controls remain under Pricing. API Keys and Security keep only their live policy fields, with issued-key/session inventories reported as not exposed. Runtime metadata reports missing diagnostics as not exposed/unavailable rather than synthesizing a healthy state.

The Team & Access section uses the existing permission-aware membership/role response. It does not enable or integrate the separate staging-gated Team & Time workspace.

## Tests

Representative coverage includes:

- `app/tests/admin-dashboard.service.test.ts`
- `app/tests/admin-dashboard.members.test.ts`
- `app/tests/supplier-database.service.test.ts`
- `app/tests/supplier-integration.service.test.ts`
- `app/tests/supplier-integration.scheduler.test.ts`
- `app/tests/supplier-integration.worker.test.ts`
- `app/tests/supplier-integration.feed.test.ts`
- Settings asset upload/cleanup tests under `web/src/**/*.test.ts`
- `app/tests/requestScopedTransaction.convention.test.ts`

## Known limitations

- supplier feeds require explicit trusted server configuration per supplier
- the ABC Supply sandbox feed is the first provider-specific adapter; further supplier-SKU discovery/matching remains future work
- internal admin surfaces are operational tooling, not contractor-facing product routes
- brand-asset reconciliation is operator-invoked and dry-run by default; no automatic cleanup scheduler exists
- remote PDF asset fetching and arbitrary font-file loading remain outside the approved document-rendering trust boundary

## Deferred work

- supplier-specific adapters beyond the ABC Supply sandbox feed and SKU/product matching beyond the generic trusted-feed contract
- additional operational reporting beyond the current queue/admin summaries
- any automatic brand-asset cleanup schedule requires a separately governed retention/operations decision

## Last verified date

2026-10-06


## ABC Supply onboarding and scheduler operator controls (PR #701)

Use `docs/operations/ABC_SUPPLY_LIVE_PRICING_PILOT.md` for the live
evidence checklist and manual activation procedure. The safe order is:
finish the existing six-supplier restricted-role seed, verify the approved
ABC product identity and stocking unit, preview one candidate via
`npm run costbook:activate-abc-material`, then authorize exactly one
activation with the requested source SKU/unit and independently approved
initial cost. The command is **read-only unless `--apply` with exact
acknowledgements and confirmation** is provided, and the worker identity
must be an active tenant owner/admin with `costbook.manage`.

The command creates no supplier quote or autoapproval. The existing
`/api/cron/supplier-price-sync` route is separately protected by
`CRON_SECRET`, tenant-scoped `SUPPLIER_PRICE_SYNC_JOBS`, the private
Vault refresh-token store, and the established rate limit. Receiving HTTP
200 with zero proposals is **not** proof the ABC provider was contacted;
verify an actual accepted priced line, linked Material, tenant-scoped
pending proposal, durable token rotation if one occurs, and unchanged
Material unit cost until named reviewer approval. Do not expose Vault
credentials, administrative database URLs, or token values in logs or
operator examples. The static September 2026 supplier observations are
not customer-specific live ABC prices.


## ABC Supply provider-backed catalog browse — proposed issue #735 slice (2026-10-13)

The distinct ABC Supply Product API lane uses the sandbox Third-Party Aggregator
`client_credentials` grant with `product.read`, the same existing sandbox
app client ID/secret variables, and **never** a customer refresh token. Set
`ABC_SUPPLY_CATALOG_BROWSE_ENABLED=true` only where authorized sandbox
product credentials are installed. Disabled or unconfigured browsing returns
503 and does not present test results as prices. `GET /api/v1/costbook/abc/catalog`
requires an authenticated `costbook.read` member, is read-only, sends
`Cache-Control: no-store`, and fetches a bounded live provider page without
database writes. Product data is not retained in TradeOS. The frontend
`/costbook/abc-catalog` is a distinct sandbox, unpriced browse experience.

**ABC data-rights gate:** the provider's April 9, 2026 API Terms of Use
prohibit building databases/permanent copies absent express permission and
restrict caching to provider headers. Written ABC permission for the stated
shared-reference-copy use was received 2026-11-25 (Penny Simpson email,
recorded on #735); the durable schema landed in Phase 1 (migration
`20261127010000_add_abc_shared_catalog`) and the importer itself is built
in Phase 2 (`abcCatalogImport.ts` + `run-abc-catalog-import.ts` + the
manual `abc-sandbox-catalog-import.yml` workflow), while ingestion
checkpoints containing payloads and image storage remain unbuilt. The
provider's final-page shortfall (258,491 listed vs 258,494 reported) is
accepted as documented provider drift (founder decision 2026-11-30, #735):
the importer tolerates a final-page shortfall of up to 3 items, recorded
as `providerDriftItems` on the run report. Existing
user-present `account.read`/`pricing.read` OAuth, review gates and historical
estimate snapshots remain unchanged. This branch is not production access.
Sources: https://apidocs.abcsupply.com/third-party-aggregator-integration-track/
and https://www.abcsupply.com/legal/.


## ABC Product API read-only live-probe operator controls (issue #735)

The `abc-sandbox-catalog-evidence.yml` GitHub Actions workflow is a manual, confirmation-gated probe requiring sandbox Third-Party Aggregator `ABC_SUPPLY_SANDBOX_CLIENT_ID` and `ABC_SUPPLY_SANDBOX_CLIENT_SECRET` with `product.read` in the repository or `abc-sandbox` GitHub Environment. It does not read Vercel secrets, customer OAuth credentials, user-specific prices, or any database; it writes only sanitized counts into the job summary. A missing credential is a hard failure. The full runbook is `docs/operations/ABC_SUPPLY_CATALOG_SANDBOX_EVIDENCE.md`; green mocked tests alone do not prove provider access. Written ABC permission for the stated shared-reference-copy use was received 2026-11-25 (Penny Simpson email, recorded on #735); the durable schema landed in Phase 1 and the importer itself is built in Phase 2 (see below), not something this probe enables.

**Phase 0 census mode (issue #735).** With `phase0 = true` the same workflow runs `probe-abc-sandbox-catalog.ts --phase0`: exactly three pages at `itemsPerPage=1000` plus one hierarchy page, page latency p50/p95, and a field census — counts and tallies only, still zero stored rows, failing closed on any price-like payload key. The run's numbers are posted to #735; the storage estimate is a planning figure, and DB headroom against the Supabase plan is a Phase 1 check, since no plan/limit record exists in the repo. Phase 0 uses a 120 s per-request timeout with 2 attempts (workflow cap 20 minutes) because 1000-item pages exceed the 12 s interactive timeout — the first live run (45901367450) failed with the generic `provider_or_schema_failure` after ~43 s. Failures now report a distinct code (`provider_request_failed`, `provider_unavailable_http_*`, `schema_mismatch:<field-paths>`) instead of the generic one. The hierarchy census records shape deviations as findings (`<level>:missing-code`, `<level>:missing-label`, `<level>:not-object:<kind>`) instead of failing the run — the second live run (45904451563) failed on `catalog_probe_hierarchy_shape_mismatch` because real sandbox hierarchy levels do not all carry `code`/`label` as the docs describe. The hierarchy page is read through the probe-only `listHierarchyRaw`; the strict `listHierarchy()` stays the mapped path for product surfaces.

**Phase 2 full import (issue #735).** The `abc-sandbox-catalog-import.yml` workflow is a manual, confirmation-gated import (`IMPORT_ABC_SANDBOX_CATALOG`) that runs `app/scripts/run-abc-catalog-import.ts` against a disposable Postgres in the runner: dry-run first (counts only, no writes), then a bounded write with in-job resume (`resume_to_completion`), then the full import with an optional second identical run that must be 0 adds / 0 updates. A cross-dispatch resume by run id needs a persistent database, so it cannot run against this workflow's disposable DB. The importer pages at 1000/page, upserts on a SHA-256 content hash, checkpoints after every committed page, seeds hierarchy from the hierarchy endpoint plus item payloads, and fails closed below ~2 GB of database headroom (`ABC_CATALOG_DB_CAPACITY_BYTES`, recorded from the Supabase dashboard). It never stores a price and never writes `SupplierProduct`/`Material` rows. It imports into the disposable runner DB, not staging: no single GitHub environment holds both the ABC credentials (`abc-sandbox`) and a staging database URL (`staging`), so a staging-DB run is blocked on the owner placing one half with the other. Runbook: `docs/operations/ABC_SUPPLY_CATALOG_IMPORT.md`. Dry runs now log one stderr line per hierarchy and item page (counts only), the workflow tees the CLI's stderr to the live step log, and a CLI exit without a report fails validation with the CLI exit code instead of a bare JSON SyntaxError. Importer failures now keep their cause: the stored run error and the rethrown error carry the failing phase and page, the checkpoint, and the hierarchy paths seen (counts only, sanitized — no tokens, credentials, or payload content), and the CLI prints `ABC shared-catalog import failed: <code>: <cause> (<context>)` instead of the bare code, so a run that dies with no report (run 46478347416 failed with only the bare `catalog_import_failed` code) is diagnosable from the step log. On an HTTP 401 from the catalog provider, the client drops its cached server token, re-mints once, and retries the page once — run 46520022960 died on seed page 134/182 with a 401 ~31 min in because the token minted at run start expired mid-run; a second 401, or any other 4xx denial, still fails immediately. The hierarchy-seed page transaction carries the same 120 s budget as the item-page transaction: the seed ran on Prisma's 5 s interactive-transaction default and live run 47599876745 failed on seed page 7 with "Transaction not found" (pages 1–6 committed, 350 paths seen) while the dry run, which never writes, had passed; a unit test asserts the seed transaction's timeout options. A resume past a committed item checkpoint skips the hierarchy re-seed and starts at `checkpoint_page + 1`: the seed runs before item page 1, so a nonzero checkpoint proves it already committed, and re-seeding in full burned ~90 min before the resume reached its checkpoint (run 49243603358 died on hierarchy page 143/183 with item checkpoint 219, leaving item pages 220-259 unreached); fresh runs and checkpoint-0 resumes still seed in full, and remaining item pages still upsert their payload hierarchy paths in-page. The seed phase checkpoints per page (`hierarchy_checkpoint_page` + pinned `hierarchy_total_*` on the run row), so a stall mid-seed resumes at the next seed page under the drift guard instead of re-seeding from page 1 (fresh run 49282504286 died on hierarchy page 161/183); the Layerbase workflow preflight fails closed until an operator applies `app/scripts/sql/abc-layerbase-hierarchy-checkpoint.sql` to the persistent database.


## ABC Catalog item detail boundary (issue #735)

**Phase 3 stored-catalog read service (issue #735).** The staging Layerbase catalog (258,491 items, imported Dec 6, 2026) is now readable by Costbook through `app/modules/supplier-integration/abcStoredCatalog.ts`: one server-only lazy `pg` pool (max 1 connection, one 8 s deadline across the Layerbase phase — connect + count + page share it, never a fresh timeout per statement — verified-TLS direct endpoint), routes `GET /abc/stored-catalog`, `GET /abc/stored-catalog/items/:itemNumber`, `GET /abc/stored-catalog/hierarchy` behind `costbook.read` plus the mutual-ABC-customer eligibility gate and the staging-only switch `ABC_CATALOG_STORED_READ_ENABLED=true`. The routes run before the request database session (see `costbookStoredCatalogRouter`): eligibility and price enrichment each run in their own short org-scoped Supabase sessions outside the 8 s Layerbase deadline, so no Supabase transaction is held across the Layerbase wait. Prices are the requesting org's own historical `SupplierPriceObservation` rows joined in memory on the exact `item_number`; unmapped/ambiguous skus stay unpriced and enrichment failure returns reference results labelled `pricing-unavailable`. Audit Step 5: that failure now logs `abc_stored_catalog.pricing_enrichment_failed` server-side (shape unchanged). The reader URL (`ABC_CATALOG_READ_DATABASE_URL`) is NOT placed on either Vercel project — the exact missing step is placing it in the staging backend env (owner action). Until then the service fails closed (503) and no live staging read has run; the live RLS suite (`app/tests/abc-stored-catalog-rls.integration.ts`) skips without both role URLs. The web UI still calls the sandbox endpoints; the sandbox browse stays the production read path.

The new provider-backed Get Item detail screen reuses the same `ABC_SUPPLY_CATALOG_BROWSE_ENABLED` opt-in and sandbox-only TPA `product.read` credentials as catalog search. Both authenticated read routes share one global rate-limit namespace, independent of account- and branch-authorized pricing. Read-only details include provider hierarchy, units, optional variations, source warning text, and same-family items; family availability and pricing are **not verified**. No persistent source catalog copy, image cache, or automatic cost activation is introduced. See `docs/API_REFERENCE.md`, `docs/CURRENT_STATE.md` and issue #735.

### Official ABC supplier product hierarchy: read-only operator boundary (#735)

The supplier hierarchy view is an opt-in sandbox Product API read under `ABC_SUPPLY_CATALOG_BROWSE_ENABLED`, authorized by `costbook.read` and the server `product.read` scope. It inherits the shared global 2/s catalog rate limiter and no-store response. The supplier's actual six-level codes/labels are displayed without guessing UNSPSC/OmniClass mappings, writing Material categories, or caching product records. Account/branch availability, approved pricing, and full import remain separate rights-gated steps.

### ABC provider-listed branch ordering eligibility — no inventory or quote (#735)

The new read-only sandbox Product API Item Availability endpoint is accessible only through authenticated Costbook detail pages and shares the existing global `abc-catalog` rate limit. Optional exact-branch filters require a numeric branch number; supplier data is not saved. Display must distinguish provider-listed branches and lengths from **physical stock quantities**, tenant-authorized Ship-To branches, and reviewed Price Items data. It does not use customer OAuth or the pricing refresh token. Live verification and full-catalog rights are separately tracked in issue #735.

## Supplier and operations validation runtime

Supplier feed endpoint maps, scheduled organization IDs and internal operation inputs now use patched Zod 4. Existing UUID-shaped identifiers remain accepted with `z.guid()` and malformed IDs remain rejected. Provider host trust, OAuth token handling, supplier activation/review authority, job actors and tenant isolation are unchanged; this migration introduces no production integration or configuration change. See `docs/architecture/API_VALIDATION_RUNTIME_UPGRADE.md` for dependency versions, verification and rollback.

## Administrative member provisioning repair

The existing member-upsert endpoint now resolves and creates application users using a scoped transaction-local provisioning context. Its module-specific mapping remains `authSubject` → application user → organization membership, with audit snapshots stored alongside the membership write. Attaching an existing foreign identity preserves its global profile. Authorization and transaction guarantees are maintained in the [shared architecture boundary](../ARCHITECTURE.md#administrative-membership-provisioning-boundary); no schema, RLS policy or role grant changes are part of this repair.

Team administration boundary (KNOWN-GAP Lane 3, Dec 19, 2026): membership create/update/remove require an owner/admin actor — the service fails closed `403` for dispatcher/estimator and the `organization_memberships` write policy requires owner/admin or provisioning; `users` rows are created only on the provisioning plane and updated only by self, provisioning, or an owner/admin of the target user's organization. Dispatcher company/settings/brand writes and membership reads are unchanged.

## ABC catalog capacity and recovery

Supply the destination quota through `ABC_CATALOG_DB_CAPACITY_BYTES`. The default free-space reserve is 256 MiB. If a run pauses, free space and resume using the same database and run ID. [Import runbook and evidence](../architecture/ABC_PHASE2_FULL_IMPORT_EVIDENCE.md#capacity-guard-for-future-runs). To run or resume the import, follow the [ABC catalog import runbook](../operations/ABC_SUPPLY_CATALOG_IMPORT.md).


Malformed-ID handling (2026-12-14, UUID-gate sweep following #1427): admin organization/membership, supplier, and supplier-integration queue UUID path parameters return `400 Validation failed` when malformed, before the controller (a well-formed foreign organization ID still returns the existing cross-organization `403`). The settings `:assetKey` is an enum key, not a UUID, and is not gated.

## S077 retry and dead-letter operator controls

Owner/admin operators inspect and recover retry/dead-letter state at
`/athena/operations` (API `/api/v1/operations`): redacted email outbox
(invite/portal only), Athena deliveries/dead letters, and scheduled job
runs. Guarded actions — email dispatch-now (pending only), terminal email
mark-reviewed plus re-issuance guidance (never resend; re-issuance revokes
the prior link and the outbox cannot prove consumed/revoked state), Athena
single-flight dead-letter replay and own-org dispatch-now, and supplier
sync re-run for env-configured targets of the caller's org — are
flag-gated by `OPERATOR_CONTROLS_MUTATIONS_ENABLED` (default off until
staging evidence) and every mutation writes an append-only
`operator_action_audit` row. Supplier and Davis-Bacon runs now record
`background_job_runs` rows, including a distinct `skipped_unconfigured`
outcome instead of a silent no-op. No cross-tenant operator surface, no
password-reset row visibility, no purge, no paging. Plan:
`docs/architecture/S077_RETRY_DEAD_LETTER_OPERATOR_CONTROLS_PLAN.md`.

## S081 organization pricing policy

Settings > Pricing gains the owner/admin pricing-policy management
surface over `/api/v1/settings/pricing-policy`: version list (status,
mode, values, effective date), create-and-activate, draft activation,
rollback of a superseded version as a new version, and the append-only
audit trail. Writes are owner/admin only (service check plus forced
RLS); dispatcher/estimator may read the governing suggestion only;
technician and portal identities get no surface. The legacy
`defaultMarkupPercent` field remains the fallback suggestion when no
policy governs. Tax policy, tiers, floors/guardrails, Athena
auto-pricing, and portal exposure are founder-review stops, not v1.

## Founder approvals (2026-12-25): pricing policy empty, push off

Billy approved both Forge recommendations on December 25, 2026 (packet:
`~/workspace/prep-dec25/settings-decisions.md`; local branch
`fix/settings-push-unavailable`, not pushed; serving paused until
2027-01-23 unless upgraded, stay local / max parallel):

- **Pricing policy: leave empty.** No policy version is created and no
  values are invented or copied from the pricing defaults — the
  defaults carry three percentages (markup/overhead/profit) and the
  policy has two slots, so copying is a pricing-mapping decision that
  stays Billy's, to be made against a real draft estimate after serving
  returns (draft → preview → activate). Until then the legacy suggestion
  governs (markup default only, overhead 0%) and new estimates still
  start at 0% per the Dec 11 call (#1400). The panel's empty state
  explains this mapping trap in-product.
- **Push notifications: keep off.** There is no push delivery path (no
  service worker, web-push, VAPID, or permission request), so the
  toggle renders disabled as "Push (not available yet)" with honest
  copy instead of recording a preference nothing can deliver. Stored
  value untouched; email/digest unaffected. Revisit only when Billy
  scopes a push build (trigger: outside beta / crew on phones); then
  re-enabling is removing the disabled flag once delivery is
  staging-proved.
<!-- ci-fix-dec27-draft-train -->
## Pending draft changes affecting this document (2026-12-27)

As of 2026-12-27, the following draft PRs were `status:do-not-merge` — not merged, deployed, or enabled — and would affect the subject of this document if they later pass review/CI and merge. Until then, implementation status on `main` is unchanged; each merging PR must update this document to record its shipped behavior.

| Draft PR | Title |
| --- | --- |
| #1631 | feat(athena): formula planner routing + consolidated enablement proof dispatch, dark (Lane 6) |
| #1648 | feat(abc-catalog): delta sync leg for #735 acceptance item 5 |
| #1660 | feat(abc): fail-closed production environment gate, sandbox default (#719) |

Note (2026-12-29, integration C-M4): #1631 enable stack merged dark via integration batch; flags OFF, leads dark, staging proof post-merge, production click remains Billy's. Nothing enabled or sent.

Note (2026-12-29, Tier 2 batch C, held draft): ABC delta import reconciles provider totals before success — totals exceeding the 1000-item page contract (e.g. 1001 items / 1 page) and cumulative itemsSeen != totalItems end partial with the watermark untouched (write and dry-run); a fresh delta re-fetches the window. Sandbox/dark posture unchanged, nothing dispatched.

Note (2026-12-30, D10 estimator hybrid, merged via integration batch): Settings snapshot gains optional `estimatorName` / `estimatorMobile` / `estimatorEmail` in the existing settings JSON (no migration, admin-gated partial PATCH, omitted keys preserved). Settings UI fields not yet added.

Note (2026-12-31, D10 estimator hybrid remainder): Settings → Brand & Documents now edits the estimator default (name / mobile / email) through the same admin-gated partial PATCH; blank name = no Estimator block, and clearing a saved name sends the empty value as a changed key. No migration, no enablement — documents still resolve frozen-at-issue > per-document override > this Settings default, and per-document override persistence, invoice freeze-at-issue (needs a snapshot column/migration), and portal display remain the documented remainder.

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

Quote-input protection (data audit, Jan 1, 2027): supplier price-update queue rows carry evidence binding (`observed_at`, `evidence_id`, `unit`, `expected_material_updated_at`); approval stamps the observation date as the material price date (undated = NULL/unverified, never approval time) and refuses 409 when the material changed since enqueue or the queued unit mismatches.
