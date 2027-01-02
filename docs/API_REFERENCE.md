---

ABC Supply sandbox OAuth browser return lands on `/costbook` (Lane F stack 2, 2026-12-27; previously `/settings`). No API route, payload, or permission change; sandbox-only, no price saved/applied/trusted.
status: current
owner: platform
last_verified: 2026-10-02
source_of_truth: true
related_code:
  - app/backend/server.ts
  - app/backend/health.ts
  - app/backend/routes
  - app/modules/auth
  - app/backend/middleware/auth.ts
  - app/backend/middleware/errorHandler.ts
---

## Lane D beta/financial surfaces (dark, 2026-12-31)

All OFF by default, production-fenced; detail/lifecycle/feedback operations 404 while OFF, while financial-summary stays available with `actualJobCosts` unavailable; nothing sends. `GET /api/v1/intelligence/financial-summary` `actualJobCosts` aggregates recorded non-voided job expenses only when `FINANCIAL_ACTUALS_ENABLED=true` (coverage `partial`, never margin). Job-expense create/update accept `quantity`/`unitRateCents`/`unit`/`changeOrderId` only when `JOB_ACTUALS_DETAIL_ENABLED=true` (exact quantity×rate total; approved change orders on the job's project only). `GET /api/v1/beta-lifecycle` + `POST /api/v1/beta-lifecycle/steps` (owner/admin, `BETA_TENANT_LIFECYCLE_ENABLED`) record lifecycle steps; export is a counts-only manifest. `POST /api/v1/support-feedback`, `GET /api/v1/support-feedback/queue`, `PATCH /api/v1/support-feedback/:id` (`SUPPORT_FEEDBACK_ENABLED`) capture/triage feedback; diagnostics are consent-only and allowlisted.

## Concurrent organization settings saves

Workspace Settings and CRM company profile saves serialize updates to the shared organization settings document. Concurrent writes preserve keys owned by the other save path.

## Athena chat rate limit (dark)

`POST /api/v1/athena/chat` carries a per-user rate limiter (`athenaChatRateLimit.ts`, keyed `orgId:userId` from the authenticated context) that is inert unless `ATHENA_CHAT_RATE_LIMIT_ENABLED` is exactly `"true"`. When enabled, the default budget is 30 requests per 5 minutes per user (`ATHENA_CHAT_RATE_LIMIT_WINDOW_MS` / `ATHENA_CHAT_RATE_LIMIT_MAX` override); excess requests receive HTTP 429 with `{ error: "Too many Athena chat requests, try again later" }` and standard `RateLimit` headers. The Gemini daily spend cap is separate and unchanged. Not enabled in any environment as of 2026-12-27.

## Athena daily spend visibility

`GET /api/v1/athena/observability/daily-spend` uses the existing owner/admin observability gate. When real Gemini drafts are configured, returns `{ state, estimatedSpendUsd, capUsd, resetsAt }` for the authenticated organization and current UTC day. State is `below_limit` or `reached`. Deployments with inactive Gemini drafts receive `{ state: "inactive" }`. The endpoint reads the kernel’s existing recorded-spend ledger. A zero cap is reported as reached and continues to pause real drafts after the UTC reset.

## Athena source reviews

`GET /api/v1/athena/observability/source-reviews` returns each governed source’s review status, available data date, last review date and revalidation date. The existing observability feature gate and owner/admin roles apply. Review freshness uses the registry’s UTC revalidation rule. This read reports no provider connectivity.

## Athena model context budget disclosure

For a successful Gemini draft, an existing `contextUsed` entry has optional `modelInput: "withheld-budget"` when the renderer omits its section to fit the context budget. Item counts retain their assembly meaning. Older responses omit this field.

## Athena organization draft policy

`GET /api/v1/athena/organization-policy` requires the existing organization-admin Settings permission and returns `{ version: 1, revision, allowModelDrafts, allowWebResearch }`. The default for a workspace with no policy is revision 0, drafts allowed by organization policy, and web research not opted in (`allowWebResearch: false`, Slice S-A dark; stored pre-S-A policies without the field read as false). `PATCH` at the same path requires `{ version: 1, expectedRevision, allowModelDrafts }` and accepts optional `allowWebResearch` (omitted preserves the current opt-in, so existing clients cannot reset it) and returns the persisted policy. A stale revision receives HTTP 409. Organization and actor are derived from authenticated context. Deployment gates remain authoritative. Slice S-C (dark) adds `POST /api/v1/athena/web-research/research` (strict body `{ question, questionClass, corpusOutcome, jurisdiction?, product? }`, no customer fields; `costbook.read`), `GET /api/v1/athena/web-research/findings?status=`, and `POST /api/v1/athena/web-research/findings/:findingId/transition` (`{ action: confirm|discard|review }`). All three 404 while `ATHENA_WEB_RESEARCH_ENABLED` is off (default); flag on still requires per-org `allowWebResearch` opt-in (default OFF), a corpus miss/low-confidence assertion, PII-safe admitted-subject query construction, and an atomic D4 budget reservation (25% of the daily cap, max 20/day/org, fail-closed). Findings carry the D2 label verbatim, tiered citations, 30-day expiry, and `searchSuggestionsHtml` (Google Search Suggestions `searchEntryPoint.renderedContent` stored and returned unmodified, `null` when Google sent none or on legacy rows; the UI renders it only in a scriptless sandboxed srcDoc iframe alongside the claim, and a present-but-unusable payload rejects the finding rather than displaying it without suggestions); expired findings can be discarded but never confirmed. `GET /api/v1/athena/capabilities` reports `transport.webResearchEnabled` for the dark UI gate. It also reports `transport.trustRailEnabled` (`ATHENA_TRUST_RAIL_ENABLED`, default OFF) for the dark Athena Workspace trust-rail UI gate; the rail is display-only over existing chat response metadata and adds no endpoint.

## Athena Gemini usage estimates

The kernel estimates cost using Gemini’s reported prompt and output usage. If the response omits output subtotals, it derives output from a valid total and prompt count. This also captures reported usage for blocked drafts with no output tokens.

Since 2027-01-02 (PR #1848) the estimate is model-aware (`app/modules/athena-kernel/geminiPricing.ts`, `estimateGeminiUsd`): the configured model name — not a hardcoded Flash-Lite rate — selects the Jan 1, 2027 paid-tier standard rates (USD per 1M input/output tokens): `gemini-3.5-flash-lite` $0.30/$2.50, `gemini-3.5-flash` $1.50/$7.50 (silently routed and billed as `gemini-3.6-flash`), `gemini-3.6-flash` $1.50/$7.50, `gemini-3.7-flash` $1.50/$7.50 (billed as `gemini-3.8-flash`), `gemini-3.8-flash` $1.50/$7.50, and `gemini-3-flash-preview` $0.50/$3.00. An unknown model fails closed at a guard bound of $15/$75 (10x the highest known tier, `known: false`) — a deliberate over-estimate so an unpriced `ATHENA_GEMINI_MODEL` override exhausts the daily/monthly spend caps quickly instead of spending invisibly at lite rates; it is not a price claim, and adding the model to the table clears it. The same estimator feeds all three Gemini call sites (kernel provider, web-research grounding, material-intake extraction), so `estimatedUsd`/`estimatedTokenUsd` in the spend ledger and the daily/monthly observability totals above reflect the model actually configured. Missing input or output usage still yields no estimate (`undefined`). No endpoint, payload, permission, model, or cap value changes; `estimatedUsd` remains a telemetry estimate, never the bill.

## Athena monthly spend guard

`ATHENA_MONTHLY_SPEND_CAP_USD` is an optional deployment limit per organization per UTC calendar month. A reached positive limit returns a null draft and `athena_monthly_spend_cap_reached`. A configured zero also pauses real drafts. An invalid value pauses them with `athena_monthly_spend_cap_invalid`. In Google mode, the deployment capabilities endpoint reports `restricted` with `monthly-spend-disabled` for zero or invalid monthly configuration if no higher-priority deployment restriction applies; the fake provider reports `effective` regardless of the monthly configuration.

`GET /api/v1/athena/observability/monthly-spend` uses the existing owner/admin observability gate. It reports the authenticated organization’s estimated retained spend, trigger and UTC reset, or an inactive, unconfigured or invalid state.

## Athena personal memory

The authenticated `GET /api/v1/athena/memory/personal` route returns up to 50 active, unexpired personal memories and `hasMore`. The request uses the acting member and selected workspace from the session. Each item includes its value, kind, source kind, last update, and optional expiration. Credential-shaped legacy values are redacted, including passwords in connection URLs embedded in notes. Responses use `Cache-Control: private, no-store`.

## Athena deployment configuration

Authenticated clients can discover model-draft configuration through `GET /api/v1/athena/capabilities`. The endpoint exposes the version and draft capability from the internal deployment resolver.

The Gemini model selected by deployment configuration remains internal. Runtime response metadata continues to describe the actual provider call.

## Proposal PDF text layout

Existing Proposal PDF endpoints preserve their request/response contract. Rendered Customer/Project metadata now uses measured wrapped field heights; saved narrative line endings are normalized before PDF rendering. No new parameter, pricing computation or tenant-access behavior is introduced.

Both Proposal PDF variants measure the wrapped company heading before positioning the document title, logo or tagline, and contact details. The renderer preserves the existing authenticated logo input and text fallback contract.

## Copperline PDF fidelity — F9 (branch `feat/f9-pdf-fidelity`)

No endpoint, parameter, or tenant-access change. Invoice, contract, and proposal PDFs now render in the Copperline document system (DES-10 F9): Space Grotesk display + Inter body embedded from `app/modules/documents/fonts/` (subset Latin TTFs under the SIL OFL; `app/vercel.json` `includeFiles` carries them into the Vercel bundle, and `app/tests/vercel-pdfkit-bundle.test.ts` pins the glob — without it production would silently fall back to Helvetica). Shared rendering lives in `app/modules/documents/pdf-copperline.ts` (Line Item Table, 5-row Financial Summary, metadata grid, section headings, page numbers `PAGE 01 / 03`, header repeat). Page-number stamping no longer opens a trailing page (the stamp relaxes the bottom margin for its own write, so a short invoice is 1 page with a true `PAGE 01 / 01`). Invoices gain a title row with status and the server invoice ID printed under the number, metadata grid, Payment focus, Scope table, and Payment schedule; contracts gain a title row with status, metadata grid, Scope + Financial side-by-side, Terms + Customer-action, and two side-by-side signature blocks; proposals gain the 5-row Financial Summary, Line Item Table, captioned project image, Photo Block, Selections and allowances, and Warranty and next steps. Missing summary values render "—", never an invented $0.00. The invoice summary block is unchanged (correct by document type). The "Powered by TradeOS" footer defaults ON (F9 §11.2: no Brand Studio document-settings row means "never chose"; only a stored `false` opts out, and a partial settings save preserves the stored value — no migration). Proposal photo sections are data-gated on caller-supplied image bytes — no service loader exists yet, because `ProjectFile.storagePath` is client-supplied and unvalidated, so fetching it with the service key could reach another tenant's object; the loader waits on a validated path contract. The invoice carries no terms field, so no payment-terms copy is rendered (the design's "Due within 7 calendar days…" text is Figma copy, not a product fact). Pinned by `app/tests/pdf-copperline.test.ts`, `app/tests/documents.pdf.test.ts`, and `app/tests/proposal-pdf-layout.test.ts`. Dec 30, 2026 (Billy pixel decisions D5/D7/D9): cover pages carry a small document-type label above the job name, the Selections/Schedule/Change Order estimator block keeps together across page breaks (the estimator email no longer orphans alone on a page), and the contract stage line was dropped as internal workflow language. Presentation only; no endpoint, parameter, lifecycle, or send change. Regression coverage: `app/tests/pdf-copperline-pixel-d5d7d9-dec30.test.ts`.


# API Reference

## PDF logo internal private storage bridge

No new API endpoints or client parameters. Existing authenticated PDF download routes now attempt to load the organization-owned `logoUrl` asset from private `SettingsAssetUpload` storage when the backend has protected `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`. Requests without trusted org context, absent credentials, nonmatching storage paths, bad MIME/dimensions or download errors retain the original text-only PDF. Credentials must not enter browser bundles, logs or documentation. Existing authorization and tenant-scoped query contracts are unchanged.

## PDF logo rendering internal contract

PDFKit invoice, contract, and proposal functions gained optional internal `logoImage?: Buffer | null` input. It is NOT an HTTP request parameter and must never be populated from client-submitted bytes without org-scoped authorization. PNG/JPEG metadata and dimensions are bounded and invalid formats fail to text-only company branding. No externally visible route, request, response, or tenant permission contract is changed. Private Storage byte wiring is implemented in PR #873.

Write-side reconciliation (issue #870, founder decision Dec 10, 2026): saving a logo URL in Brand Studio or Settings now reconciles the `SettingsAssetUpload(orgId, "logoUrl")` slot in the same transaction (`app/modules/documents/pdf-logo-reference.ts`). A URL naming the org's own object in the private `project-files` bucket is verified against Storage metadata and the slot is upserted with the derived bucket/path/content-type/size; the org-owned proxy URL `/api/brand-assets/<orgId>/logoUrl` leaves the slot untouched; any other value — external URL, another org's object, an unverified object, or a cleared logo — deletes the slot, so a stale upload can never outlive the logo Brand Studio shows. The PDF renderers resolve the org logo only through the hardened loader; a Brand Studio `logoUrl` (including the TradeOS master-logo fallback) never becomes a PDF image. Backfill for logos recorded only as a URL: `app/scripts/backfill-pdf-logo-references.ts` (dry-run by default, `--apply` to write, owner/admin only). It also clears a stale slot when the current logo is external or unverifiable, and re-reads the candidate immediately before any write so a concurrent save is not undone. Issue #870 remains open for staging and visual acceptance (see `docs/operations/870-logo-staging-acceptance.md`).

## Proposal PDF presentation-only brand correction — PR #868

Invoice PDF responses keep the summary heading and totals together when line items span pages.

Existing proposal PDF generation endpoints and request/response contracts are unchanged. Generated PDF headers use the authenticated organization's Brand Studio name and colors, and no longer print an unconditional platform TRADEOS wordmark. The optional `showPoweredByTradeOS` footer remains under existing organization document settings. No new parameters, authorization changes, or new endpoints are introduced. PDF attachment/body and tenant-specific logo embedding are unchanged; PDFKit supports bounded logo image bytes, but staging has no current logo record and protected backend credentials remain unverified.

## Document company-name precedence — beta item #3 (branch `fix/pdf-company-name`)

No endpoint, parameter, or tenant-access change. `getDocumentBrand` (`app/modules/documents/branding.ts`) resolves the printed company name as: explicitly configured `BrandProfile.companyDisplayName`, then a legacy organization-settings company name, then the caller-supplied document company name, then the organization record name, then "Your Company Name". Proposal PDFs already passed the proposal row's stored `companyName`; it used to be discarded because the Brand Studio profile DTO backfills an unconfigured display name with the organization record name, promoting the bare record name ("404 TradeOS LLC") above the document name ("Demo Contractor Co."). Invoice PDFs now inherit the linked proposal's stored `companyName` through the invoice's `proposalId` (same project and organization); invoices with no linked proposal keep the organization record name. An explicitly configured Brand Studio display name still wins over any document name, so an org rebrand propagates to older documents. Pinned by `app/tests/documents.branding.test.ts` and `app/tests/documents.pdf-company-name.test.ts`, which render real PDF bytes and assert the printed name.

## Proposal form defaults — beta item #11 (branch `fix/proposal-form-defaults`)

No endpoint, parameter, or tenant-access change. `GET /api/v1/proposals/project-draft/:projectId` now returns the org's configured company name as `companyName` — resolved by `resolveOrganizationCompanyName` (`app/modules/documents/branding.ts`), which shares the precedence above (Brand Studio display name, legacy organization-settings company name, organization record name, "Your Company Name") — instead of the bare organization record name, so the form default agrees with what the PDFs print; an explicit `?companyName=` still wins. Both proposal create paths store that same default when no company name is supplied (estimate-backed creates previously stored null; project-first creates previously stored the bare record name or null). The new-proposal form also preselects the latest ready estimate version when the URL names no estimate (explicit `?estimateId=` still wins; intake remains the default when no estimate is ready). Pinned by `app/tests/proposals.service.test.ts` and `web/src/lib/proposal-form-defaults.test.ts`.

## Openings/appliance assembly API addendum (PR #774, pending)

The unchanged `GET /api/v1/{costbook/}assemblies/starter-catalog`
publishes three additional `research` templates in the dependent
openings/appliance branch: `openings:window-vinyl-new-construction-flanged`,
`openings:garage-door-section-steel` and
`appliances:dishwasher-built-in-existing-ready`.
After PR #774 lands on merged parent #773, the combined catalog contains **107** items
with version `2026.09.1+research88+kitchen2+openings3`.

Existing `POST .../starter-catalog/install` schema, authorization and
same-tenant Cost Item resolution remain unchanged. Each new recipe's
components are denominated EA and reject SF, LF or alternate package
units as unreviewed conversions. Source-ID registry validation is
fail-closed before a mutation and the installer does not generate a
material price, create new circuits/piping or certify a selected model.
Installed assembly descriptions retain registered provenance IDs
SRC-0071–SRC-0073. See `docs/modules/cost-book.md` for exclusions.

## Kitchen addendum to assembly catalog (PR #773)

The same authenticated `GET /api/v1/{costbook/}assemblies/starter-catalog`
response contains two additional `research` templates shipped in PR #773
(merge `ef983efc`) after parent PR #771: `kitchen:wall-cabinet-prefab` and
`kitchen:laminate-countertop-straight`. The resulting catalog contains 104
templates (14 original, 88 researched, 2 kitchen); `catalogVersion` is
`2026.09.1+research88+kitchen2`.

The unchanged `POST .../starter-catalog/install` accepts those IDs with
all-component tenant-owned `componentMappings` and `costbook.write`.
The wall cabinet requires EA Cost Items; the straight-run countertop requires
LF Cost Items. No automatic piece-to-foot conversion is done. Missing source
registry entries block installation via HTTP 422; supplier quote, scope and
local productivity review remain human responsibilities. Source IDs
`SRC-0069` and `SRC-0070` are in the research registry.

## Expanded assembly catalog contract (PR #771 — proposed, 2026-10-18)

`GET /api/v1/costbook/assemblies/starter-catalog` and the compatible
`GET /api/v1/assemblies/starter-catalog` continue requiring `costbook.read`.
The response remains `{ catalogVersion, coverage, items }`, now containing
14 existing reviewed starter templates and 88 separately marked `research`
recipes. Research entries have `id: "tradeos:<source-id>"`, `nahbPhase`,
`evidenceRefs`, `blockingReasons` and all standard mapping-component
fields. The implementation does not supply prices or create tenant records on
GET. The coverage array includes the original work groups and populated
NAHB 1000–5000 phase groups.

`POST /api/v1/costbook/assemblies/starter-catalog/install` and its
`/api/v1/assemblies/starter-catalog/install` compatibility route retain
`costbook.write` and the existing `{ templateId, componentMappings }`
body. `tradeos:<source-id>` selections use the same atomic tenant-scoped
install flow, active Cost Item checks, exact component-key coverage, unique
Cost Item IDs, and kind/unit compatibility rules. Unresolved source IDs in
`blockingReasons` return HTTP 422 before DB mutation. Each component's
first declared compatible unit is its fixed quantity basis; alternatives
such as BOX/EA are not accepted without explicit conversion. Installed
assemblies retain source IDs in their description for later review and
remain price-neutral until resolved by the canonical Costbook cost service.

Measurement contracts (issue #518 S8) add one more fail-closed install reason
with no schema, body, or authorization change: a template whose measurement
contract does not hold (empty measurement basis, non-catalog output unit,
roofing-square output without the 100-SF definition, non-positive or
unrecognized component unit, allowance component not LS-denominated or not
exactly 1 per assembly unit) carries `Measurement contract: ...` entries in
`blockingReasons` and the install returns HTTP 422 before DB mutation. All 107
catalog templates satisfy the contract as served, so no installable recipe
gains a new block. There is no takeoff endpoint yet: `deriveAssemblyQuantity`
is a pure library derivation, and the persisted takeoff-record connection is a
follow-up gated on S065 (takeoff MVP) + S4 (estimate-line snapshots).

No change to Estimate Engine snapshot semantics, material-price history,
auth/RLS, supplier feeds or migrations. Hosted verification remains pending.

## Starter-catalog bulk mapping reuse (DEV-17 S9, issue #518)

`GET /api/v1/costbook/assemblies/starter-catalog/:templateId/mapping-suggestions?sourceAssemblyId=<assembly-id>`
(and the compatible `GET /api/v1/assemblies/starter-catalog/:templateId/mapping-suggestions`)
requires `costbook.read` and returns `{ templateId, sourceAssemblyId, sourceAssemblyName, suggestions, mappedCount, unmappedComponentKeys }`.
Each suggestion carries the target `componentKey`/`componentLabel` plus the
suggested Cost Item's id, code, name, unit, subcategory, production rate,
active flag, org, and kind ids — enough for the UI to build a full catalog
record for the install compatibility re-check. Unknown templates and
out-of-org source assemblies return 404; source-blocked research templates
return 422 before any read. The endpoint is read-only: it suggests, never
installs. The starter-catalog UI offers the reuse block above the per-slot
mapping list (installed template assemblies as sources), fills only
unmapped slots, and still installs through the unchanged
`POST .../starter-catalog/install` contract. No migration, no install-path
change, no new pricing.

## ABC Supply sandbox OAuth reauthorization (2026-10-11)

ABC requires user-authorized access for third-party customer-specific
pricing, so a fresh `authorization_code` grant is the only way to mint a
valid refresh token once the stored one is lost or rotated away.

`POST /api/v1/supplier-integrations/abc/oauth/authorize` starts the flow.
Requests pass through TradeOS user authentication, tenant-bound
PostgreSQL session and `costbook.manage`; the authenticated actor must
additionally be a workspace `owner` or `admin`. It creates a short-lived
(10-minute), single-use authorization state bound to the initiating
tenant session (stored as a hash in `abc_oauth_authorization_states`,
never readable by the app role directly) and returns
`{ "authorizeUrl" }`. Implementation note: the TTL argument is cast to
`integer` at the call site — the Prisma client binds JS numbers as
bigint, which would otherwise fail to resolve the
`tradeos_private.create_abc_oauth_state(..., integer)` overload
(Postgres 42883) and 500 the endpoint. The founder's browser completes authorization at
the ABC sandbox; the authorize URL carries PKCE S256 and the
`pricing.read offline_access account.read` scope.

`GET /api/v1/supplier-integrations/abc/oauth/callback` is
**unauthenticated by design**: ABC redirects the founder's browser here
without a JWT, so the single-use state token is the credential. It
consumes the state exactly once (unknown, expired, or replayed states
are rejected), validates the redirect URI against the strict allowlist
(`https://api.404tradeos.com/api/v1/supplier-integrations/abc/oauth/callback`,
which must be registered in the ABC Developer Portal), exchanges the
code server-side (the client secret never leaves the backend), and
persists the refresh token through
`abcSupplyRefreshTokenStore.persistInCurrentSession` in the callback's
already-open, tenant-scoped owner/admin Vault transaction (no nested pool
connection acquisition). Provider-initiated refresh rotations continue using
`abcSupplyRefreshTokenStore.persist`, which commits in a separate session
before pricing proceeds. This path now uses a lazy, dedicated bounded Prisma
client with the same restricted tenant-RLS role and Supabase transaction pooler,
so a one-connection request pool cannot block its separate commit. Every outcome 302-redirects to
Settings with a sanitized `?abc_oauth=success|error` flag; on error the
redirect also carries `?abc_oauth_step=request|state|exchange|persist`
naming the callback stage that failed. The `exchange` stage includes missing
callback client credentials as well as rejected token exchanges (no codes,
tokens, secrets, or provider response bodies are logged or surfaced). The endpoint is
rate-limited (60 per 15 minutes per IP) as defense in depth.

The env `ABC_SUPPLY_SANDBOX_REFRESH_TOKEN` is now bootstrap/recovery
only: `loadAbcSupplyConfig` is valid without it, the durable Vault
credential is authoritative, and pricing fails closed with a sanitized
"not connected" error when no token exists anywhere.

## ABC Supply sandbox Ship-To account discovery (2026-10-12)

`GET /api/v1/supplier-integrations/abc/accounts` lists read-only ABC sandbox
Ship-To accounts and authorized branches for the authenticated organization.
The request passes the TradeOS JWT + tenant-scoped database transaction
middleware, requires `costbook.manage` and an active `owner` or `admin` role,
and validates the ABC Supplier row belongs to that organization.
No body/query IDs, account numbers, URLs or branch overrides are accepted.
The API loads client ID/secret using an **auth-only configuration** (no prior
branch or Ship-To values required), then loads the tenant's durable Vault
refresh token and requests `account.read` through the sandbox Account API
with a bounded 15-second deadline. An absent Vault/bootstrap grant also
returns the safe reauthorization instruction rather than a generic error. Response: `{ "accounts": [ { "number": "...",
"name": "...", "status": "...", "branches": [ { "number": "...",
"name": "...", "status": "...", "homeBranch": true } ] } ] }`.
An old pricing-only grant returns 409 with a sanitized request to reconnect
ABC with `account.read`; provider bodies, OAuth tokens and secrets are
never returned. No Ship-To preference is saved and this endpoint never sends
Price Items requests or creates/approves Materials or prices. Account selection
and sandbox pricing wiring remain separate reviewed work; ABC production
aggregator approval is still required for real customer accounts.

## ABC Third-Party Aggregator user-present pricing guard (2026-10-12)

The unattended supplier-price scheduler, Vercel cron and one-shot worker
**must not request ABC customer-specific pricing**. The default ABC supplier
feed throws an explicit, fail-closed user-presence error before reading
Vault credentials, Material rows or invoking ABC. This policy also prevents
substituting a generic configured HTTPS supplier endpoint for the designated
ABC supplier. Other authorized non-ABC supplier feeds retain their existing
behavior. The explicitly user-initiated `/abc/price-probe` and
`/abc/selected-price-probe` remain sandbox diagnostics, never price writes.
Restoring ABC unattended pricing requires an ABC-approved use-case and
separately reviewed architecture, not an environment toggle.

## Selected ABC sandbox line-level error diagnostics (2026-10-13)

The selected-account `POST /api/v1/supplier-integrations/abc/selected-price-probe` now returns
`providerStatusMessage: string | null` in addition to `providerStatus`.
For an exactly attributable non-OK provider line, this optional diagnostic is
disclosed **only** after the existing `safeAbcProviderStatusMessage`
screening rejects credentials, account/Ship-To numbers, URLs, markup, opaque
identifiers or excessively long messages. Successful or missing lines and
unsafe messages return `null`. The status message is never used to qualify
a line as a price or to map the provider stocking UOM.

Live 2026-10-13 sandbox evidence: OAuth reauthorization completed, account
discovery HTTP 200, and selected-account pricing requests reached the API
and completed HTTP 200. SKU `654210` had provider line status `Error`
in the authenticated Settings UI; **no successful priced line or eligible
stocking UOM has been verified**. The diagnostic is not proof of a live price
or ABC Production API entitlement.

## ABC Supply selected-account read-only sandbox quote (2026-10-12)

`POST /api/v1/supplier-integrations/abc/selected-price-probe` requires an
authenticated workspace owner/admin with `costbook.manage`, and a strict body:
`{ "shipToNumber": "...", "branchNumber": "...", "sku": "654210" }`.
`sku` is restricted to a closed allowlist: the pilot SKUs `654210` and the ABC
documented sample `02GASTZ3WW`, plus the test SKUs ABC API Support provided
2026-11-24 for issue #711 — branch 254 items `17CTRV12FN`, `0150013884`;
branch 340 priced items `02IKDYARAB`, `02IKDYARCA`, `0150013846`,
`0170030023`, `0150013902`, `02CTL303GG`, `05CTSRR10`, `02GATZ3WW`,
`04CTPRSTWW`, `01CT25BK`, `14MIDEGBK`; branch 340 $0-price items
`07CS300054`, `07GAEGUCGY`, `08GAEPADH`, `23CTCI9GG`, `GGC615VGWH` (none
guaranteed to be priceable in the sandbox). Callers cannot
specify tenant, supplier, URL, quantity, unit, or purpose. This is a single
explicit user-initiated diagnostic, not scheduled price synchronization.

Before quoting, the API loads the tenant's ABC supplier, uses its durable
Vault-backed user grant, and re-fetches Search Accounts with `account.read`.
It verifies an active Ship-To and an active branch associated with that
account. Then it requests one `pricing.read` item at quantity 1, with
`purpose=estimating`, under a 15-second deadline and a 30-per-15-minute
rate limit, enforced by the existing PostgreSQL-backed shared atomic
`SharedSupplierCronRateLimitStore` with a dedicated
`abc-selected-quote` namespace. Authenticated requests use the existing
independent, restricted Prisma pool rather than recursively waiting on the
one-connection request pool. A serverless cold start does not reset the
request budget; the limiter fails closed if its private SQL wrapper fails. A valid result requires one attributable matching response line,
status `OK`, positive finite USD price, and a nonempty stocking unit.
Nonmatching, ambiguous, zero-price, missing-UOM and error lines cannot be
trusted as eligible. The response includes `sku`, `quantity`, `priced`,
nullable `price`/`currency`/`stockingUnit`, and `providerStatus`, plus
`materialCreated:false`, `priceApplied:false`,
`accountPreferenceSaved:false`, `unitMappingVerified:false`.
No account preference, Material, observation or price proposal is created.
Unsafe provider bodies, tokens, account IDs and raw errors are not echoed.
Successful CI does not prove a live sandbox quote or production access.

## ABC Supply sandbox pricing connection test (2026-10-09)

`POST /api/v1/supplier-integrations/abc/price-probe` accepts an exact
`{ "productKey": "ABC-654210" }` JSON body. Requests pass through
TradeOS user authentication, tenant-bound PostgreSQL session and
`costbook.manage`; the authenticated actor must additionally be a
workspace `owner` or `admin`. Organization and user identifiers
cannot be supplied in the request. The backend requires the configured
tenant ABC supplier, an observed/active/canonically mapped product with
one unique SKU (only server-allowlisted `ABC-654210`), either unlinked or
linked to exactly one matching tenant Material, then sends **one** ABC sandbox pricing line using the
existing Vault-backed refresh-token rotation path. No Material or
SupplierPriceUpdate is inserted and no UnitCost is applied.

Response includes `supplierProductKey`, `sku`, `sourcePurchaseUnit`,
`priced`, `price` (nullable), `currency`, `providerStatus`, plus
`providerStatusMessage` (nullable, at most 160 characters; only from an
exact matching failed ABC item, after conservative plain-language filtering).
URLs, markup, credential-like text, ship-to/account numbers and opaque
identifiers are suppressed entirely, rather than echoed or merely truncated.
Settings shows either the safe provider explanation or a generic fallback.
A successful line does not surface raw provider status text,
`providerStockingUnit` (actual ABC response UOM or null),
`providerStockingUnitVerified` (true only when that provider UOM matches the
historical purchase unit), `materialCreated:false`, and `priceApplied:false`.
A returned price must be positive, finite, four-decimal USD with ABC status OK.
The source unit alone is not provider evidence. Missing or mismatched UOM
cannot enter the Material price-update queue; a separate operator approval
is still required for an initial Material unit cost.


## Settings workflow actor identity (2026-10-09)

The existing authenticated `GET /api/v1/settings` response now includes
`currentUserId`, the verified TradeOS `AppUser.id` from the request's
authentication context, alongside its existing `orgId`, `currentRole`,
`canManageWorkspace`, and `teamMembers`. This is an additive read-only
response field; it does not add an unauthenticated identity endpoint.
Settings → Costbook only exposes the supplier import workflow IDs if the
backend reports owner/admin access and exactly one active owner/admin team
member matches `currentUserId`. It does not use emails, membership IDs, or
Supabase auth subjects as surrogate user IDs. The existing GitHub workflow
still enforces the active owner/admin background session, restricted database
credentials, and explicit production-seed confirmation.

## Namespace conventions

The backend is mounted under `/api/v1`.

Special cases:

- `/health` is the unauthenticated, dependency-free liveness endpoint. It reports `commitSha` and `environment` (the Vercel environment: `production` | `preview` | `development`, omitted when unrecognized) alongside status, service, version, timestamp, and uptime — the two identity fields the S071 deployment-identity contract verifies from the runtime (see `docs/architecture/S071_DEPLOYMENT_IDENTITY_PLAN.md`).
- `/ready` is the unauthenticated, database-aware readiness endpoint (see `docs/PRODUCTION_HEALTH.md`). Its two probe queries run inside one transaction with `SET LOCAL statement_timeout = '5s'` plus a 5,000 ms application-level race, so a hung database fails fast with 503 instead of holding the function until the platform limit; the transaction also sets an explicit `maxWait` of 5,000 ms (Prisma's interactive-transaction default is 2,000 ms, and the pool holds one connection — without it, ordinary contention would 503 `/ready` before its advertised budget). The response shape is `status`, `checks.database.{status,latencyMs,projectRef}`, `checks.schema.{status,checkedColumns,missingColumns}`: the schema probe checks the 34-pair frontend-critical contract (`FRONTEND_CRITICAL_SCHEMA_REQUIREMENTS` in `app/backend/health.ts`, derived in `docs/architecture/S072_FRONTEND_CRITICAL_CONTRACT.md`) against `information_schema.columns` in the same transaction, reporting `checkedColumns` (34) and any `missingColumns` by `table.column` name. The additive `slo` object carries the journey registry, dependency signals, performance budgets, and (2026-12-27) `slo.aggregation`: per-instance evaluation of buffered `slo.journey_completed` signals plus a process-CPU proxy warning, labeled `scope: "instance"` — counts reset on cold start and are not a fleet-wide SLO verdict.
- `/staging-attestation` (2027-01-01, OPS-2) is the staging-only runtime attestation: serving `commitSha`, branch, database readiness + staging project ref, and redacted flag verdicts (allowlisted names, `enabled`/`disabled`/`scaffolding-unwired` only — never values). Fail-closed: 404 outside staging and in production, 503 on non-staging DB ref, unknown revision, or not-ready database. Scaffolding flags (`COSTBOOK_GOVERNED_SKU_MATCHING_ENABLED`, `ATHENA_GOVERNED_ESTIMATE_ACTIONS_ENABLED`, ARCH-1) always report `scaffolding-unwired`.
- `/admin` is the internal HTML admin surface
- `/api/v1/platform/*` is reserved for organization provisioning
- `/api/v1/auth/*` is public auth

## Authentication expectations

Protected API routes require:

- `Authorization: Bearer <token>`
- a resolvable organization membership
- a request-scoped database session for forced RLS

Tenant impersonation through request-controlled organization headers is not supported.

A staging-only API fixture identity is available only when `TRADEOS_AUTH_BYPASS=true`, the request presents the strong server-side `TRADEOS_STAGING_FIXTURE_SECRET` bearer, Vercel is Preview (or local `APP_ENVIRONMENT=staging`), and both backend Supabase URL and database connection resolve to the dedicated staging project. The API then performs the usual active membership lookup and RLS request transaction and checks the exact synthetic fixture owner identity. Production, a mismatched data plane, a missing/weak secret, or any public fixture marker fails closed. Browser/web authentication bypass is not supported; Preview browser evidence uses the real login/session path. See `docs/modules/auth-and-tenancy.md`.

Locally issued HS256 access tokens carry a finite expiration (one hour by default; configure the positive `AUTH_JWT_TTL_SECONDS` value when needed). When `AUTH_ISSUER` and `AUTH_AUDIENCE` are configured, the local session issuer writes those values into the JWT `iss` and `aud` claims and the verifier enforces the same configured values. The verifier also requires `sub`, `iat`, and `exp` and validates optional registered claim types when present. Expired, malformed, or invalid-signature bearer requests fail before membership resolution. Refresh and Supabase bootstrap also reject inactive application users. Immediate revocation of an already-issued bearer JWT is not represented by a new token store or provider-introspection call in the current architecture.

`POST /api/v1/auth/logout` requires the normal bearer and active-membership checks, then revokes the caller's active local refresh sessions. Refresh rotation is conditional and single-use under concurrent requests; password-reset confirmation also revokes the user's active local refresh sessions. Supabase JWTs must carry finite `exp` and `iat` claims.

Workspace switching: `GET /api/v1/auth/memberships` lists the caller's own active memberships (org id, organization name, role, created at), earliest first, under the normal bearer and active-membership checks — no role permission, because the result is scoped to the authenticated user by construction, and a dedicated per-user rate limit (600 requests per 15 minutes, keyed on a SHA-256 hash of the Authorization header value, running before requireAuth so the JWT verification itself is rate-limited), because the app shell calls it on every page load: a shared-IP limit would 429 normal navigation, and the layout fetches server-side from shared Vercel egress IPs. `POST /api/v1/auth/select-organization` activates one of those workspaces: the body is a Zod `.strict()` `{ orgId }` (UUID), the service re-verifies an active membership in the requested org (403 otherwise, including for inactive users), and the issued session carries the selected org with its refresh token bound to the selected membership, so refresh preserves the switch. Selection is rate-limited with the shared auth limit (per-credential budget plus a coarse per-IP ceiling; see below). The frontend switcher (`web/src/components/shared/workspace-switcher.tsx`) is shown only when the user belongs to more than one workspace; the (app) layout resolves the list server-side and the switch action replaces the local session cookies before the page refreshes into the selected workspace. Both routes run without the request `databaseSession` middleware: the service methods open their own transaction on the dedicated auth pool (`getAuthClient()` in `app/db/client.ts`, issue #1358 — the pooler's single request-pool connection would deadlock on a nested acquisition, and sharing it starved membership listing with 'Unable to start a transaction in the given time' 500s), and set their own login-lookup / user / org flags inside those transactions, like login, refresh, and bootstrap.

Public routes are limited to:

- `/api/v1/auth/*`
- `/api/v1/platform/organizations`
- `/api/v1/customer-portal/redeem`

`POST /api/v1/auth/bootstrap` is the one auth route that requires a bearer token (a verified Supabase or local JWT) despite living under the public `/api/v1/auth/*` prefix — it links that verified identity to an application user/organization/membership, is idempotent (safe to call repeatedly for an already-bootstrapped identity, which never touches the request body's `organizationName`), and never trusts a client-supplied role or organization id (`bootstrapSchema` is a Zod `.strict()` object accepting only `organizationName`/`regionCode`/`fullName` — any other field is a `400`). A `400` for a brand-new identity with no `organizationName` carries `details: { code: "organization_name_required" }`, a stable discriminator the frontend uses to route to `/finish-setup` rather than parsing the error message text. A `409` means the identity has an `AppUser` record but no active `OrganizationMembership` (a genuinely rare data-integrity edge case, not a normal path). See [modules/auth-and-tenancy.md](modules/auth-and-tenancy.md) for the full lifecycle, including a previously-fixed production bug where every already-provisioned identity's second-and-later call falsely hit that `409`. Bearer extraction for this route and for `requireAuth` is the linear parser `extractBearerToken` (`app/backend/auth/bearer.ts`), which replaced `/^Bearer\s+(.+)$/i` (CodeQL #19, #4) with identical acceptance.

## Customer magic-link portal

`POST /api/v1/customer-portal/access-tokens` is staff-authenticated and
requires `documents.manage`. Its body is `{ customerId }`; it returns a raw,
high-entropy `token` exactly once to the authenticated caller, along with its
customer scope and expiration. The raw token is never persisted or logged.
After the token row is created, the service schedules a server-side
transactional email to the customer record through the shared Resend adapter;
email delivery does not expand the endpoint's `documents.manage` boundary.
`POST /api/v1/customer-portal/access-tokens/:id/revoke` is staff-authenticated,
requires `documents.manage`, and revokes the access value plus every session
redeemed from it.

`POST /api/v1/customer-portal/redeem` accepts `{ token }` without a staff
session. Redemption is rate-limited (per presented token, plus a coarse per-IP ceiling that bounds token guessing — `CUSTOMER_PORTAL_RATE_LIMIT_MAX`/`CUSTOMER_PORTAL_RATE_LIMIT_IP_MAX`), organization/customer-bound, atomic, and
single-use. Auth/TOTP routes carry the same two layers (`AUTH_RATE_LIMIT_MAX` per account/token/credential, `AUTH_RATE_LIMIT_IP_MAX` per IP), so shared-egress users do not share one bucket while `TRUST_PROXY` remains unset; `TRUST_PROXY="1"` on Vercel makes the IP ceilings per real client IP, and `"true"` is rejected fail-closed. It returns an opaque short-lived `sessionToken`; the web route
stores that value in an HttpOnly cookie and does not expose it to browser
JavaScript. The emailed web GET is non-consuming and redirects through a
token-free confirmation screen; only its exact-origin POST submits the token
to this endpoint. Expired, revoked, malformed, or replayed values return a
non-success response. Portal limiter identity keying is route-aware
(2026-12-29 Tier 2 batch A, held draft): redeem keys only on the body
token, staff access-token issue/revoke only on the staff bearer, and
portal invoice pay only on the `x-tradeos-portal-session` header —
headers or body fields a route never validates (a rotating portal-session
header on redeem, cookies, `customerId`) cannot mint a fresh identity
bucket, and unknown portal routes fall back to the IP key.

The following routes require
`X-TradeOS-Portal-Session: <sessionToken>` and never accept a client-selected
organization or customer id:

- `GET /api/v1/customer-portal/projects`
- `GET /api/v1/customer-portal/projects/:id`
- `GET /api/v1/customer-portal/projects/:id/closeout/document` — the rendered closeout packet as `text/html` (S069; read-only, no portal mutation exists)
- `GET|POST /api/v1/customer-portal/projects/:id/messages` — in-app project message thread for the session customer's own Project (dark behind `PROJECT_MESSAGING_ENABLED`; 404 while off; no email/SMS dispatch)
- `GET /api/v1/customer-portal/proposals/:id`
- `GET /api/v1/customer-portal/proposals/:id/pdf`
- `GET /api/v1/customer-portal/invoices/:id`
- `GET /api/v1/customer-portal/invoices/:id/pdf`
- `GET /api/v1/customer-portal/contracts/:id`
- `GET /api/v1/customer-portal/contracts/:id/pdf`
- `POST /api/v1/customer-portal/contracts/:id/sign`
- `POST /api/v1/customer-portal/proposals/:id/accept` — governed portal acceptance (DES-10-F7; see below)
- `POST /api/v1/customer-portal/proposals/:id/decline` — governed portal decline (DES-10-F7; see below)
- `GET /api/v1/customer-portal/invoices/:id/pay/eligibility` — S103 portal
  self-pay eligibility (sandbox fence; `enabled: false` when off)
- `POST /api/v1/customer-portal/invoices/:id/pay` — S103 portal self-pay
  Checkout creation (sandbox only; 503 when the fence is off)
- `GET /api/v1/portal-payments/account` — staff owner/admin S103 Connect
  account state (sandbox)
- `POST /api/v1/portal-payments/onboarding-link` — staff owner/admin S103
  Express onboarding link (sandbox; 503 when the fence is off)
- `POST /api/v1/portal-payments/payments/:paymentId/refund` — staff
  owner/admin S103 refund (sandbox; reason required). Optional
  `Idempotency-Key` UUID: a keyed retry replays/reconciles the original
  refund (`200` + `Idempotency-Replayed: true`) instead of reserving a
  second one; the same key with different details is `409`; omitting the
  header keeps the legacy uncertain-reservation reconcile behavior
- `POST /api/v1/webhooks/stripe-connect` — S103 Connect webhook (separate
  signing secret, raw body; live-mode events rejected by the mode fence)

S103 portal online payments are **sandbox only, livemode fence off**: every
entry point fails closed (503 / pay UI hidden) unless
`PORTAL_PAYMENTS_SANDBOX=true` with an `sk_test_` Connect key and a `whsec_`
Connect webhook secret in a non-production environment. Live keys are
refused outright; production never enables it. Amounts are server-derived
from the invoice balance (partial allowed, $1 floor, never over balance);
only the Connect webhook records money (exactly-once, ACH
completed-unpaid stays `processing`). See
`docs/architecture/S103_PORTAL_PAYMENTS_SANDBOX.md`.

Every resource lookup requires the project to belong to both the session's
organization and customer. A successful `GET /api/v1/customer-portal/invoices/:id`
is also the mark-viewed writer: a `sent` invoice moves to persisted `viewed`
and records `viewedAt` (idempotent on repeat views; drafts are never served).
Portal signing accepts a signer name and optional
drawn signature data; the signer email is re-derived from the customer record.
The transition is limited by a dedicated RLS policy to the session customer,
the exact pending contract, and `pending_signature -> signed`. Signature IP
and user agent are explicitly reported metadata because the web tier may proxy
the request; the contract event records `actorType: customer_portal`, the
customer id, and portal session id. The portal principal cannot call staff
`/api/v1/*` routes.

DES-10-F7 (2026-11-24, founder decision): the portal also answers proposals.
`POST /api/v1/customer-portal/proposals/:id/accept` accepts `{ signerName,
signatureDataUrl, signatureIpReported?, signatureUserAgentReported?,
expectedUpdatedAt? }` and moves a `sent`/`viewed` proposal to `accepted`;
`POST /api/v1/customer-portal/proposals/:id/decline` accepts `{ reason?,
expectedUpdatedAt? }` (≤ 500 chars) and moves it to `declined`. The signature
must be a drawn image that decodes to bytes starting with the magic bytes
of the declared type (`data:image/png|jpeg|gif|webp;base64,…`, ≤ 2,000,000
chars) — a bare `data:image/` prefix with no payload, a one-byte payload,
and base64-encoded prose are rejected with `400`. `expectedUpdatedAt`
is the proposal's `updatedAt` as rendered; when sent, a staff edit after the
page rendered is a 409. The signer email is re-derived from the customer
record, never taken from the request.
Acceptance records the signer name/email, signature image, reported IP/user
agent, and `signedAt` on the proposal, awards the owning project
(`estimating` → `awarded`, staff accept parity), and writes a
`proposal.accepted` delivery event (`delivery_channel: "portal"`,
`actorType: "customer_portal"`, customer id, portal session id) plus the
matching activity row. The recorded signature is rendered on the staff
proposal page (Acceptance card) and in the proposal PDF Acceptance block
(signature image with signer name and signed date, both PDF render paths);
rendering re-validates the stored bytes — including a PNG pixel-stream
pre-validation, since PDFKit decodes PNG pixels asynchronously — and falls
back to name and date when the image cannot be embedded. Decline records an optional `declinedReason` and a
`proposal.declined` event the same way, and deliberately leaves the project
untouched (a project may carry several proposals; declining one must not
un-award a project won through another — unlike staff reject, which sets
`estimating` unconditionally). Drafts 404; foreign-customer and cross-org
proposals 404; a second response, or a response after the proposal moved,
409s. The writes run under the same narrow-policy shape as contract signing
(`proposals_portal_response_policy` + trigger, migration
`20261124150000_add_proposal_portal_acceptance`, keyed by the
transaction-local `app.portal_proposal_id`; the project award uses a second
transaction-local id, `app.portal_proposal_project_id`, because a subquery
over proposals inside the projects policy recurses through the proposals
SELECT policy — PostgreSQL rejects that cycle as infinite recursion). No
Athena event is published and no email is sent. See the DES-10-F7 amendment
in [ADR-010](decisions/ADR-010-customer-magic-link-portal.md).

Staff proposal acceptance (beta fix-list item #7, first slice): `POST
/api/v1/proposals/:id/accept` (`documents.manage`) now requires the same
signer record the portal path writes — `{ signerName, signatureDataUrl }`
(`signerName` 1–200 chars; `signatureDataUrl` a drawn base64 raster image
with the magic bytes of the declared type, ≤ 2,000,000 chars, same
validation rule and migration trigger as the portal path). A request
without them fails with `400` before any status check; the one-click
accept no longer exists. The signer email is the linked customer
record's email on file (null when no customer is linked), never a
request value, and no signer IP/user-agent is recorded — those would be
the staff member's, not the signer's. The proposal stores
`signerName`/`signerEmail`/`signatureDataUrl`/`signedAt`, the delivery
event carries `signerName` with `source: "staff_recorded"`, and the
project moves to `awarded`. The recorded signature renders in the same
places as a portal acceptance: the staff proposal page Acceptance card,
the portal post-acceptance view, and the proposal PDF Acceptance block.
Status rules (sent/viewed only), the conditional-update concurrency
guard, and the permission boundary are unchanged. Offline acceptance of
drafts (`POST /api/v1/proposals/:id/accept-offline`) is unchanged:
channel + note, no signature.

After middleware validates a portal bearer session, the request transaction
sets transaction-local `app.portal_session_hash` to the SHA-256 digest of that
session, together with its organization, customer, and session IDs. Forced RLS
uses that digest to expose only the exact validated session row; sibling and
cross-organization sessions remain hidden. A missing validated digest exposes
no portal session rows. The raw bearer value is not attached to the request
context or logged.

## Transactional email behavior

- `POST /api/v1/auth/password-reset/request` always returns the same success shape for known and unknown addresses. For an active local user it stores a hashed token and schedules the Resend adapter to deliver a short-lived link after the response; the raw token is returned only outside production for local/test workflows. Reset-token and TOTP-credential rows are bound to their owner under forced RLS (self / self-or-login-lookup; migration `20261219080000_bind_totp_and_reset_token_rls`) — no endpoint exposes another user's rows, and request/confirm/status shapes are unchanged
- `POST /api/v1/account/invites` remains owner/admin-gated and stores a hashed invitation token before scheduling the Resend adapter to deliver the invitation after the response; The raw token is returned only outside production.
- Two-factor (TOTP, dark-flagged `TOTP_ENROLLMENT_ENABLED`/`TOTP_ENFORCEMENT_ENABLED`, default off): `GET /api/v1/account/2fa` status (never secret/codes); `POST /api/v1/account/2fa/enroll/start|confirm`, `replace/start`, `disable`, `recovery-codes/regenerate` (password re-entry + code where applicable; secret/recovery codes returned exactly once); `POST /api/v1/account/2fa/challenge/verify` (Supabase-plane session proof); `PUT /api/v1/account/2fa/policy` (owner only). Local `POST /api/v1/auth/login` and invite-accept return `{mfaRequired, challengeToken, expiresAt}` with **no session** for enrolled users; `POST /api/v1/auth/login/totp` exchanges challenge + code/recovery code. Gate errors: `403 {details:{code:"mfa_required"|"mfa_enrollment_required"}}`, `429 {details:{code:"mfa_locked"}}`, `503 {details:{code:"mfa_unavailable"}}`. Password reset never disables/bypasses TOTP (`totpStillRequired` in the confirm response)
- Email delivery is server-side only and uses `RESEND_API_KEY`, `EMAIL_FROM`, and `APP_BASE_URL`. Provider failures are not returned to callers and raw tokens are not logged.
- The adapter's links target `/reset-password` and `/invite/accept`; the corresponding frontend pages must be deployed at the configured web origin before enabling production delivery.

## Request and response conventions

- controllers own Zod validation and HTTP shaping
- services return typed DTOs
- browser clients normally talk to the backend through `web/src/lib/api.ts` or `web/src/lib/clientApi.ts`
- signup/login themselves go through Supabase Auth directly in Server Actions (`web/src/app/actions/auth.ts`), not through `api.ts` — the module previously also exported unused `signup`/`login`/`AuthSession` helpers that duplicated this path; those were removed as dead code
- binary documents are proxied separately from JSON APIs

## Error conventions

The centralized error handler returns a consistent JSON shape with:

- `error`
- optional `details`

Known Prisma mappings include:

- unique-constraint conflicts to `409`
- foreign-key conflicts to `409`
- record-not-found conditions to `404`

`mapPrismaKnownRequestError` (the function implementing this mapping) is an internal helper local to `errorHandler.ts`; it is not exported, since no other module has ever needed to call it directly.

Every authenticated request already runs inside a request-scoped `Prisma.TransactionClient` (`databaseSession` middleware, `app/db/requestSession.ts`), so service/controller code that needs its own nested transaction must call the existing `runInDatabaseTransaction()` helper rather than the shared `prisma` client's `.$transaction()` directly — the request-scoped transaction client has no `$transaction` method of its own, so calling it directly throws a `500`. This previously broke `PATCH /api/v1/settings` in production and was fixed alongside the same unexercised pattern in `crm`, `brand-studio`, and the project-tasks controller; see [modules/settings-and-operations.md](modules/settings-and-operations.md). `app/tests/requestScopedTransaction.convention.test.ts` guards against reintroducing this pattern.

Acquiring the pre-RLS membership-resolution transaction and the outer request
transaction uses a shared bounded 15-second wait by default
(`RLS_TRANSACTION_MAX_WAIT_MS`) in addition to the request transaction's 60-second
execution timeout (`RLS_TRANSACTION_TIMEOUT_MS`). This preserves the same API,
permission, and RLS contract while allowing parallel authenticated page-loader
requests to queue behind the intentionally one-connection serverless Prisma
pool instead of returning a transaction-acquisition `500` after two seconds.

## Proposal draft create idempotency

`POST /api/v1/proposals` accepts an `Idempotency-Key` header containing a UUID. First-party Proposal Review clients send it. Omitting the header preserves legacy creation for older/external clients during independent deployments, but provides no replay protection; malformed supplied keys fail validation.

- New draft: HTTP `201`, proposal JSON, and `Idempotency-Replayed: false`.
- Same key and canonical request body: HTTP `200`, the original proposal JSON, and `Idempotency-Replayed: true`.
- Same key with a different body: HTTP `409`; the caller should inspect the Project's Proposals list.
- The key is unique within the project resolved from the authenticated organization; the request fingerprint uses SHA-256 over key-order-independent JSON. The database unique index resolves simultaneous creates.
- First-party clients persist the key per (project, estimate) attempt in `sessionStorage`, so a retry after a page reload reuses the original key.
- The create body accepts an optional `confirmedNoMatch: true`, set only when the contractor explicitly confirmed on the Status Check screen that no proposal for this project and estimate was present in the loaded list, then created again. A fresh create records a `proposal.status_check_confirmed` activity event on the project; a replay records nothing. The flag is excluded from the request fingerprint.
- Invalid supplied keys fail validation before a proposal is written. Keyless legacy requests follow the original non-idempotent create behavior. This contract does not auto-retry requests or send the proposal.

## Proposal selections and allowances (DES-10-F8)

Copperline proposal sections 03 (selections) and 04 (allowances) are persisted as `ProposalSelection` and `ProposalAllowance` rows and returned on the proposal representation as `selections`, `allowances`, and a display-only `allowancesTotal` (the sum of the allowance rows). Reads require `billing.read`; writes require `documents.manage`.

- `GET /api/v1/proposals/:id/selections`, `POST /api/v1/proposals/:id/selections`, `PATCH /api/v1/proposals/:id/selections/:selectionId`, `DELETE /api/v1/proposals/:id/selections/:selectionId`
- `GET /api/v1/proposals/:id/allowances`, `POST /api/v1/proposals/:id/allowances`, `PATCH /api/v1/proposals/:id/allowances/:allowanceId`, `DELETE /api/v1/proposals/:id/allowances/:allowanceId`

A selection carries `label` (1–120 chars), nullable `detail` (≤ 500 chars), `status` (`action_required` | `confirmed`), and a nullable ISO `dueDate`. An allowance carries `description` (1–200 chars) and `amount` (>= 0). Writes on an accepted proposal, or one with a contract, fail with `409`; a missing or foreign-org proposal fails with `404`. Duplicating a proposal carries its selections and allowances to the copy. The allowances total is display-only: it is never added to `finalPrice`, and the customer-portal proposal representation includes the same fields. The proposal representation also carries `sendSnapshot` (null until a gated send, offline acceptance, or resend freezes it): the verified amounts as checked — lines with per-line labels, total + total label, range labels, allowances with labels — which the portal and the PDF render instead of the live rows. The snapshot also freezes the customer-visible text (`companyName`, `showLineItemDetail`, `scopeOfWork`, `assumptions`, `exclusions`, `timeline`, `termsAndConditions`); portal scope/timeline, the portal project amount, staff snapshot amounts, and both PDF renderers read the frozen values, so a post-send edit to the frozen text or amounts reaches the customer only through a re-gated resend. Snapshots frozen before text capture omit those fields and readers fall back to the live row; a present null is the frozen value. Selections and allowances are the exception: the portal renders the live rows and `allowancesTotal` (the snapshot supplies only allowance labels), so a post-send selection or allowance edit reaches the customer before resend. `PATCH /api/v1/proposals/:id` accepts optional `expectedUpdatedAt` (the revision the editor rendered): a stale save fails `409` with code `proposal_revision_conflict` instead of last-write-wins; omitted keeps the previous behavior. Selection/allowance create, update, and delete accept the same optional `expectedUpdatedAt` with the same stale-token `409`, and their responses carry `proposalUpdatedAt` — the parent proposal revision after the child mutation bump (deletes return `{ proposalUpdatedAt }` with `200` instead of `204`) — so the staff editor can adopt the revision its own child change produced without remounting. An estimate-backed `POST /api/v1/proposals` with omitted or blank `scopeOfWork` inherits the project's saved scope (the text the builder's Scope stage writes); nonblank caller-supplied scope wins. Lifecycle transitions (`POST /api/v1/proposals/:id/send|resend|reject`,
staff `accept`, and `accept-offline`) likewise accept optional
`expectedUpdatedAt` (2026-12-29 Tier 2 batch A, held draft): a stale token
fails `409 proposal_revision_conflict` before any transition, so the staff
page can adopt the returned post-transition revision for its mounted
editor without adopting an intervening writer's edit; omitted keeps the
previous unguarded behavior. See [modules/proposals.md](modules/proposals.md).

## Money-router request validation (strict schemas)

The money routers — invoices, recorded payments (`POST /api/v1/invoices/:id/payments`), proposals (including allowances and portal accept/decline), estimates, change orders, contracts (including portal sign), and job expenses — validate request bodies and queue query strings with strict Zod schemas (`app/backend/moneySchemas.ts` plus the exported schemas in each controller). Unknown keys are rejected with `400 Validation failed` instead of being silently stripped, so a sent-but-unread field fails loudly at the boundary rather than drifting.

- Body money, quantity, and percent fields must be JSON numbers; strings, booleans, and null are not coerced into amounts. (Queue query strings still coerce, as query values are strings.)
- Dollar amounts on invoice, payment, proposal, allowance, change-order, and service-agreement surfaces are cent-exact and nonnegative (payments strictly positive); a fractional cent or a negative price is a `400`. Proposal `priceLow` must not exceed `priceHigh` when both are supplied.
- Catalog unit costs on estimate and change-order lines may carry sub-cent precision; totals round where they are formed. Invoice line `unitPrice` is cent-exact.
- Invoice create/update line items accept an optional cent-exact `lineTotal` (the web progress scaler's residual-carrying total). It is verified against `quantity x unitPrice` within rounding; a mismatched total is a `400`. Persisted lines therefore foot the invoice amount.
- Expenses already required positive integer `amountCents` under strict schemas; that contract is unchanged and now pinned by the same regression suite (`app/tests/money-routers.strict-zod.test.ts`).

## Route groups

Mounted route groups from `app/backend/server.ts`:

- `/api/cron/supplier-price-sync` — Vercel/platform cron boundary, not a user JWT route. `GET` requires `Authorization: Bearer <CRON_SECRET>`, is IP-rate-limited, parses only the explicit `SUPPLIER_PRICE_SYNC_JOBS` targets, and returns non-2xx when configuration or any target fails. Each target still enters the existing membership-derived background database session; the route does not discover tenants or bypass RLS.
- `/api/cron/email-outbox-dispatch` — Vercel/platform cron boundary, not a user JWT route. `GET` requires `Authorization: Bearer <CRON_SECRET>`, is IP-rate-limited, and runs one bounded S074 outbox dispatch pass (claim due invite/recovery/portal rows, send sealed originals under their original provider Idempotency-Keys, record completion with #927 journal correlation or bounded retry/dead-letter). Returns counts only; non-2xx when `CRON_SECRET`, sealing, or provider configuration is missing (rows stay pending, attempts unburned).

- `/api/v1/account`
- `/api/v1/auth`
- `/api/v1/platform`
- `/api/v1/costbook`
- `/api/v1/cost-database`
- `/api/v1/labor-rates`
- `/api/v1/materials`
- `/api/v1/suppliers`
- `/api/v1/equipment`
- `/api/v1/assemblies`
- `/api/v1/estimates`
- `/api/v1/proposals`
- `/api/v1/invoices`
- `/api/v1/contracts`
- `/api/v1/admin`
- `/api/v1/customers`
- `/api/v1/projects`
- `/api/v1/jobs` (including `GET /api/v1/jobs/dispatch-summary`, a read-only org-wide dispatch-attention aggregate). Job mutations use named lifecycle routes backed by the centralized transition contract in `app/modules/jobs/lifecycle.ts`: schedule/reschedule, dispatch, travel, arrival, pause/resume, completion, cancellation, reopen, and ready-for-invoice. Completion remains `on_site -> completed`; the route surface does not expose generic arbitrary status mutation. The job detail payload (`GET /api/v1/jobs/:jobId` and every other `JobDTO` response) carries `assignedTechnicians` (`{ assignmentId, userId, name }[]`, active assignments only) in the same shape as the dispatch list, alongside the full `assignments` records.
- `GET /api/v1/today/bootstrap` (S094 prep) — authenticated Today aggregate: one request / one request-scoped RLS transaction returning every Today queue section (`settings`, `dispatchSummary`, `schedule`, `overdueJobs`, `upcomingJobs`, `tasks`, `proposals`, optional `proposalsUnsigned` via `?includeRecentUnsigned=true`, `estimates`, `billingMilestones`, `invoices`, `approvals`, `conflicts`), each `{state:"ready",data}` / `{state:"unavailable"}` / `{state:"restricted"}` with payloads verbatim from the individual endpoints and role gating mirroring `loadTodayData` (never wider than the raw endpoints). Sections run sequentially under savepoints so a failing source marks itself unavailable; `schedule`, `overdueJobs`, and `upcomingJobs` additionally depend on `dispatchSummary` (its ranges bound them), so a `dispatchSummary` failure also marks those three unavailable, and for managers `conflicts` too. Not yet consumed by the web Today loader and not on the read fan-out allowlist; staging S094 evidence must prove the collapsed read before the fan-out retires.
- `/api/v1/jobs/:jobId/expenses` — authenticated, org/job-scoped expense endpoints. All expense IDs are additionally checked against the job in the URL (cross-job and cross-org access fails closed):
  - `GET /api/v1/projects/:id/job-expenses` — project Expenses-tab batch read: one entry per job on the project (`{ jobId, expenses, summary }`, jobs with no expenses included with an empty list and zeroed summary), replacing the page's unbounded 2-requests-per-job fan-out with four bounded org-scoped queries. List and summary semantics are identical to the per-job endpoints below (shared summary math); a missing or cross-org project returns 404 and reads nothing else. Same authenticated org scope as the per-job reads, no new permission.
  - `GET /`: list expenses, including soft-voided records for audit history; `GET /summary`: active contractor-paid `actualCents` and `byCategoryCents`, `customerPaidCents`, active `expenseCount`, latest project quoted `estimatedCents` and `varianceCents` (null without a quote). `profitCents` and `recognizedRevenueCents` are null because verified job-level earned revenue is unavailable.
  - `POST /`: positive integer `amountCents` (max 2,147,483,647), optional `currency: "USD"`, `description`, category from estimate vocabulary, `paymentResponsibility: "contractor" | "customer"` (contractor default), `vendor`, `receiptNote`, `incurredOn` (`YYYY-MM-DD`), and optional UUID `idempotencyKey`. The unique (org, job, key) insert is atomic; a retry must match the original payload or returns 409.
  - `GET /:expenseId`: job-scoped detail; `PATCH /:expenseId`: validate and update the cost fields with append-only provenance; `DELETE /:expenseId` optionally accepts `{reason}`, returns 204, and soft-voids without deleting history.
  - `POST /:expenseId/receipt`: link exactly one private receipt using `receiptStoragePath`, `receiptFileName`, `receiptContentType` (PNG/JPEG/PDF), and `receiptSizeBytes` (max 4 MiB); path must match the authenticated org/job/expense. `GET /:expenseId/audit` lists immutable change events for that same scope.
  - Web-only `GET /api/job-expense-receipts/:jobId/:expenseId` verifies the session through the job-scoped expense API before using private Storage, checks the exact generated namespace and size, and returns a noncached attachment. Upload occurs in a server action after successful expense authorization, with magic-byte validation. A failed upload does not roll back the saved expense; retrying the same form reuses its idempotency key.

  Job-number allocation and technician schedule serialization retain their existing transaction-scoped PostgreSQL advisory-lock behavior; the lock statements execute through Prisma `$executeRaw` because `pg_advisory_xact_lock()` returns `void`. This is an execution-mode correction only and does not change any route, payload, lifecycle transition, or permission.
- `/api/v1/schedule`
- `/api/v1/notes`
- `/api/v1/change-orders`
- `/api/v1/closeout` — closeout and warranty workspace (S069); see below.
- `/api/v1/supplier-integrations`
- `/api/v1/project-intake`
- `/api/v1/knowledge`
  - Knowledge Runtime match/search over the vendored corpus (1,802 items / 289 assemblies as of Dec 3, 2026). Match and search responses carry `provenanceStatus` per record: `unverified-legacy` for the legacy corpus in practice, and `documented` for the seven founder-rate punch-list lines added Dec 3, 2026 (fix-list item 17) — the first items with item-level provenance. No route, payload, lifecycle, or permission changed.
  - Document intelligence (AIE-011, Dec 4, 2026): `GET /api/v1/knowledge/documents/search` — requires `costbook.read`, explicitly guarded independent of the legacy search above. Bounded query (`q` required, max 500) with optional `trade` / `authorityKind` / `jurisdiction` / `edition` / `product` / `asOf` (ISO date) / `limit` 1–25 / opaque `cursor`; `includeHistorical` admits superseded rows only on the literal string `"true"`. Returns a page of admitted passages (`passageId`, `title`, `publisher`, `sourceLocator`, `snippet` max 300 chars, `canonicalUrl`, `edition`, `authorityKind`, `applicabilityTags`, `freshness` `{ status, label, lastVerified }`, `totalAdmitted`, `nextCursor`). Only approved, current rows are admitted by default; withdrawn rows never appear, future/expired editions are excluded, and the effective interval must cover the as-of date. Identical-text revisions of one passage in one scope collapse to one search result; historical search (`includeHistorical` with an earlier `asOf`) prefers the bounded superseded predecessor that covered the requested date, while default search keeps the current revision (PR #1842). Full rows are never returned over HTTP — snippets only.

  - Electrical transition-verify (2026-12-30, Billy decision): new-edition 675 IAC 17-1.9 passages (effectiveFrom on/after 2026-11-22 Register date) return freshness `unverified` with the transition label (2009 Indiana Electrical Code governs until 2027-05-17 IDHS) until 2027-05-17; response shape unchanged, source dates untouched. Governing-edition metadata (2027-01-01): 675 IAC 17-1.8 link-only records return freshness `current` with the governing-edition label before 2027-05-17 and `stale` on/after; LSA #26-128 plumbing amendment records (effectiveFrom 2026-11-27) return `current` with the amendment label. Manifest staged in `knowledge-manifests/indiana-governing/` (excluded from batch-all; production publish pending Billy batched approval).

Importer publish (operator CLI, not an HTTP route) batches statements for session-pooler latency; see `docs/SECRET_ROTATION_RUNBOOK.md` knowledge-importer procedure. Re-verification (2027-01-02): publishing the same revision id with byte-identical content and a newer `sourceCheckedAt` advances the stored check date and approval provenance in place (no insert; report counts `reverifiedDocuments`); changed content still fails as a revision conflict, so `freshness.lastVerified` only moves on an identical-content re-check manifest.
  - `GET /api/v1/knowledge/documents/:passageId` — requires `costbook.read`. Server-resolved citation display metadata for one passage (same snippet rule). Returns 404 identically for a missing, withdrawn, or unapproved passage, so the endpoint never confirms a hidden row exists.
- `/api/v1/settings`
- `/api/v1/company`
- `/api/v1/onboarding` — persisted first-estimate onboarding state (DES-3 slice 2); see `app/modules/onboarding/service.ts`. No new permission is introduced: reads require `crm.read`, writes require `crm.write`, and all rows are org-scoped through the authenticated request session and forced RLS.
  - `GET /state` — the org's onboarding state, or `{ state: null }` when the org has never started onboarding.
  - `PATCH /state` — upsert wizard progress: `{ currentStep?, workTypes?, scopeText?, laborRateCents?, region? }`. A skipped row reopens to `in_progress`; a completed row keeps `completed` while its defaults may still update.
  - `POST /skip` — persist a per-org skip (`status: "skipped"`, `skippedAt` set). The slice-1 browser cookie is no longer set; it is read only as a legacy fallback by the dashboard first-run gate.
  - `POST /complete` — persist completion (`status: "completed"`, `completedAt` set) with the final wizard answers. The web completion action calls this best-effort after creating the draft estimate; a failure never blocks the redirect.
- `/api/v1/tours` — S101 guided first-run tour state (per user, per org); see `app/modules/tours/service.ts`. Look mode only: these endpoints write only the caller's own `user_tour_states` row (forced RLS scoped to org AND user) and never create records or send email. Any authenticated org member may use them, including technician/viewer roles. Founder decisions D1–D6 (2026-12-21): dashboard banner offer, held while the org wizard is in progress, never re-offered after skip/complete/dismiss, re-launch from Settings → Help, eight mapped steps, all active since S102 shipped (#1604) — the deposit step anchors to the Settings payment-schedule defaults; tour definition version 2.
  - `GET /first-run/state` — the caller's tour state (synthetic `not_started` when no row exists) plus the server-computed `offer` (`"start"`, `"resume"`, or `null`).
  - `PATCH /first-run/state` — start/advance/pause (`{ status: "in_progress", currentStep }`, stable step id validated against the active definition) or dismiss the offer permanently (`{ status: "dismissed" }`). Refused with 409 from a terminal state.
  - `POST /first-run/skip` — permanent skip; never auto-offered again. Idempotent.
  - `POST /first-run/complete` — completion; requires an in-progress tour. Idempotent.
  - `POST /first-run/relaunch` — reset to step 1 from any status (Settings → Help).
- `/api/v1/import/customers`
- `/api/v1/brand-studio`
- `/api/v1/intelligence`
- `/api/v1/athena`
  - `GET /api/v1/athena/capabilities` — authenticated, read-only deployment capability discovery. Configuration-only (no database read), so it mounts after `requireAuth` but before `databaseSession` (S094); the response shape is unchanged. S094 rounds 2–3 pool routing (auth resolution round-robined across two dedicated auth pools; allowlisted read fan-out GETs cycling shared + two fan-out pools; 2026-12-27 audit adds `GET /api/v1/billing-milestones/due`, the S102 Today queue read added after round 3) changes no route, request, or response shape — only which pooled connection a transaction runs on. `kernelEnabled` continues to report the chat route's feature gate. `draftConfiguration` contains `version: 1` and one of these shapes:
    - `{ state: "effective", provider: "google" | "fake" }`
    - `{ state: "restricted", reason: "kernel-disabled" | "drafts-disabled" | "daily-spend-disabled" }`
    - `{ state: "unavailable", reason: "provider-disabled" }`
    - `{ state: "unconfigured", reason: "provider-credentials-missing" }`

    The response describes deployment settings. An effective state means the settings permit a draft attempt. Provider health, tenant spend, caller permissions, and credential values are outside the response.
  - `POST /api/v1/athena/chat` â authenticated Athena kernel request boundary. Selected scope narrows context but does not authorize it; existing service permissions, approval/risk policy, idempotency, request-scoped database session, and forced RLS remain authoritative. The chat route itself runs outside the request-scoped RLS transaction (mounted before `databaseSession`, Fluid PR-4): each persist opens its own short RLS session from the authenticated actor, so a slow provider call holds no database connection. A chat that fails mid-persist can therefore leave an execution record without a generation, or vice versa. Writes are coalesced (Fluid PR-5): only the `created` and one terminal transition row are persisted â intermediate lifecycle hops are kept in memory and summarized as `transitionTrail` on the terminal row â and telemetry spans and audit events flush once each in a batch after the response is determined, so a successful draft performs 8 kernel Prisma writes (21 before PR-5; 10 end-to-end including the controller's two audit writes). A daily Gemini spend cap applies to real-provider drafts: `ATHENA_DAILY_SPEND_CAP_USD` (default $1.00/day, `0` blocks all real drafts); when the current UTC day's recorded generation-run spend reaches the cap, the call succeeds with a null message and an `athena_daily_spend_cap_reached` warning instead of calling Gemini. The fake provider is never capped. Provider and request timeouts are terminal, not retryable: a timed-out draft returns `athena_provider_timeout` / `athena_deadline_exceeded` with `retryable: false` (terminal 504), and the web client offers no "Retry safely" on a thrown 504; transport 5xx from the provider stays retryable. The provider fetch is capped at `ATHENA_PROVIDER_DEADLINE_MS` (default 12,000 ms, raised from 8,000 ms on 2026-12-11 staging evidence) and the whole request at `ATHENA_REQUEST_DEADLINE_MS` (default 15,000 ms); the Gemini adapter retries a transient 429/500/502/503/504 or transport failure once inside the provider deadline when at least 2,000 ms would remain after the backoff, and the upstream status/attempt count are recorded on the model telemetry span (never in the client envelope); lowering those values is env-only and gated on staging draft latency p95 < 5,000 ms. Since AIE-002 (2026-12-01) a draft may cite assembled provider context: the Gemini adapter renders admitted sections (customers, estimates, costbook, dispatch, knowledge, memory, field) after the minimal scope block, each with provider/freshness provenance, whole or skipped under the provider aggregate budget; only sections stamped with the requesting organization render, so foreign-tenant facts never reach the model. The context, planner, model, and tool-fanout budgets behind this endpoint are checked against recorded fixtures by the offline `npm run athena:perf` gate (Volume 12, "Performance budgets — athena:perf"; 15/15 cases, compliance 1.0, n=15, 95% CI [0.7961, 1.0000]). The gate tests the budgets against fixtures; it does not enforce them on each live request — the planner's step cap is a separate runtime control. The classifier emits estimate, costbook, and memory intents where the question warrants them, and the kernel threads the question through as the assembly query, so knowledge returns query-matched reference results and costbook searches by name/SKU. Since AIE-003 Slice 2 (2026-12-02) the rendered model input tags each priced row that has a claim with its claim state (`[claim: verified]` / `[claim: unverified — reference data, confirm before quoting]` / `[claim: stale — …]` / `[claim: conflicting — …]`), with D1 staleness decided by the founder 2026-12-02 (90 days for supplier-influenced materials, 12 months for labor rates; a dated claim with no `asOfDate` caps at `unverified`); the system prompt carries one additive sentence telling the model never to upgrade an `unverified` or `stale` claim to a certain statement. Since AIE-003 Slice 3 (2026-12-02, Truth Protocol gates, AIE-004) the prompt is no longer the only safeguard: the kernel verifies every draft against the attached claims before it returns (`verifyDraftClaims` in `app/modules/athena-kernel/truthprotocol.ts`, deterministic, no model call) — a draft asserting a price with no matching claim, or a `conflicting` value, is refused with a `truth_protocol_refusal` / `truth_protocol_conflict_refusal` warning and a "say what is missing" response naming the unsupported assertion (both conflicting values presented, no winner selected); an `unverified` or `stale` value asserted as certain is downgraded with the claim's qualifier appended and a `truth_protocol_unverified_claim` / `truth_protocol_stale_claim` warning; `verified` values pass untouched. Claim states are re-derived at response time from evidence `expiresAt` (a `verified` claim whose evidence expired re-derives `stale`; a derived total follows its weakest input). The verdict and per-claim audit trail (admitted claim ids + states, one entry per asserted value with claim id, state, field, value, evidence source ids, refused assertions, downgraded values, refusal code, `checkedAt`) are recorded on the generation record's `provenanceJson` under `truthProtocol` — no raw draft text or prompt is stored — and the verdict is stamped on the model span metadata. Since the AIE-005 follow-up (2026-12-02) the gate also scans dates (ISO, US slash, and long-form tokens, normalized to the ISO day; subject + field + value binding) and named facts (phrases drawn from the admitted `fact` claims, subject-bound) — an invented date, or a named fact asserted about another subject, refuses the draft. Since the DES-4 leg-2 follow-up (2026-12-11) the tenant's own scoped records are verified-by-record (estimate total/cost amount claims; job scheduled start verifies on documented `org-record` evidence, `subjectAliases` binding), and in contractor chat an invented assertion degrades — its sentence is withheld and named as unverified (`truth_protocol_unverified_withheld`) while admitted content is delivered; refusal stands when nothing admitted survives, in `customer-estimate`, and for conflicting/unknown values. Claim values parse separator-safely (2026-12-11, DES-4 leg-2 residual): in `<subject> — <value>` an ISO date is read as the final component (subject = everything before the last ` — `), while an amount takes the earliest ` — $` boundary whose tail is canonical (empty or ` per <unit>`), so a job title or material name containing the separator — or a custom unit containing one, e.g. `box — $3` — binds to its admitted claim (amount subjects may contain internal newlines); fabricated values for the same subject are still withheld, with tenant org-stamp admission and `customer-estimate` refusal unchanged. No section builds `fact` claims: since AIE-006 (2026-12-05, design `docs/athena/roadmap/aie-006-source-authority-registry-design.md`) the Source Authority Registry is the first source — the kernel builds one per reviewed registry entry governing a resolved code/permit reference (`<citation> — <official URL>`, field `sourceAuthority`, `reviewed-registry` evidence, C013-validated) on the code-reference tool path, where they are C013-validated audit metadata attached to the tool result — the Truth Protocol gate (`verifyDraftClaims`) does not run on that path, because the tool text is deterministic tool output rather than a model draft (the gate scans them like any other admitted claim when they are admitted to a model draft). The state-by-destination decision table (`TRUTH_PROTOCOL_DECISION_TABLE`) refuses `unverified` and `stale` amounts in a `customer-estimate` destination (D2: an `unverified` amount must never appear in a customer-facing estimate draft without review — enforced at the real customer boundary since the send-path implementation, 2026-12-04, design PR #1278: the unified `assertSendGate` rebuilds the amount claims from the stored estimate record at send, offline acceptance, and resend). Request/response shape unchanged apart from the added warnings and the generation-record provenance. Action-engine idempotency completion on the failure path is best-effort: recording a failed outcome must never replace or mask the dispatch error itself (for example a domain 409 duplicate-assignment conflict surfaced as `athena_action_conflict`), because the reservation shares the tool transaction and rolls back with it when that transaction aborts, so a same-key retry re-executes and re-derives the failure instead of replaying a cached one. Success-path completion remains strict — a mutation that cannot record its completion does not report success. No request/response shape change.
  - `POST /api/v1/athena/material-intake/extract` — Athena Q2 material intake (dark-flagged). 404 while `ATHENA_PHOTO_INTAKE_ENABLED` is off; requires auth, org membership, and `billing.read`. Body is `{ source: "jobsite_photo", projectId, fileId }` (stored project photo) or `{ source: "handwritten_note", noteText }` / `{ source: "handwritten_note", projectId, fileId }` (photo of a note) — ids only, never a URL or storage path (#870: the path is read from the org-scoped ProjectFile row, legacy `fileUrl`-only rows are refused, JPEG only, extraction size budget enforced on the actual bytes). Mounted after `requireAuth` but before `databaseSession` like `/chat`; DB touches open short RLS sessions from the validated actor. Live Gemini extraction additionally requires `ATHENA_MATERIAL_INTAKE_LIVE_EXTRACTION_ENABLED`, google provider config, and the daily spend cap (`getDailySpendStatus`, fail-closed); live usage is persisted to the generation-run ledger. While live extraction is off/unconfigured/over cap, the response is the labelled fixture sample (`draft.provenance: "fixture"` + `fallbackReason`) — sample data, never presented as the user's photo/note. The draft is review-only (`requiresReview: true`, `customerFacing: false`), priced from Costbook only with stale/unmatched/low-confidence labels; nothing writes to an estimate, customer, or invoice. `GET /api/v1/athena/capabilities` reports `transport.photoIntakeEnabled` and `transport.materialIntakeLiveExtractionEnabled` for UI gating.
  - `POST /api/v1/athena/assembly-advisory/takeoff-line` — issue #518 Athena assembly advisory (dark-flagged). 404 while `ATHENA_ASSEMBLY_ADVISORY_ENABLED` is off; requires auth, org membership, and `crm.read`. Body is `{ projectId, takeoffId, lineKey, query?, limit? }`; the stored takeoff line is loaded tenant-scoped from its current revision. Read-only ask-first catalog suggestions compatible with the line under the measurement contract (phase 6000 excluded, out of scope v1; install-blocked recipes excluded), each carrying the D2 label verbatim, `customerFacing: false`, `requiresReview: true`, and `autoInstall`/`autoMap`/`autoApply: false`. Nothing is installed, mapped, priced, written, or customer-facing; acceptance runs the existing reviewed Costbook install + S065 takeoff review/application flows.
  - `POST /api/v1/athena/material-intake/extract` — Athena Q2 material intake (dark-flagged). 404 while `ATHENA_PHOTO_INTAKE_ENABLED` is off; requires auth, org membership, and `billing.read`. Body is `{ source: "jobsite_photo", projectId, fileId }` (stored project photo) or `{ source: "handwritten_note", noteText }` / `{ source: "handwritten_note", projectId, fileId }` (photo of a note) — ids only, never a URL or storage path (#870: the path is read from the org-scoped ProjectFile row, legacy `fileUrl`-only rows are refused, JPEG only, extraction size budget enforced on the actual bytes). Mounted after `requireAuth` but before `databaseSession` like `/chat`; DB touches open short RLS sessions from the validated actor. Live Gemini extraction additionally requires `ATHENA_MATERIAL_INTAKE_LIVE_EXTRACTION_ENABLED`, google provider config, organization policy allowing model drafts (`allowModelDrafts`; paused or unreadable policy fails closed before any provider call), and the spend caps (daily per-org cap plus the configured monthly deployment-budget guard, both fail-closed); live usage is persisted to the generation-run ledger. While live extraction is off/unconfigured/policy-paused/over cap, the response is the labelled fixture sample (`draft.provenance: "fixture"` + `fallbackReason`: `flag-off`, `provider-not-google`, `credentials-missing`, `organization-drafts-paused`, `organization-policy-unavailable`, `spend-cap-reached`, `spend-check-failed`, or `provider-error`) — sample data, never presented as the user's photo/note. The draft is review-only (`requiresReview: true`, `customerFacing: false`), priced from Costbook only with stale/unmatched/low-confidence labels; nothing writes to an estimate, customer, or invoice. `GET /api/v1/athena/capabilities` reports `transport.photoIntakeEnabled` and `transport.materialIntakeLiveExtractionEnabled` for UI gating.
- `/api/v1/athena/observability`

ABC Supply refresh-token rotation is durable-first: `ABC_SUPPLY_SANDBOX_REFRESH_TOKEN` is bootstrap/recovery configuration, while the default supplier feed reads/writes the current rotated token through private `tradeos_private` functions backed by Supabase Vault. Those functions require the active owner/admin tenant session and the configured `ABC_SUPPLY` supplier row; `tradeos_app` is not granted direct Vault table/view access.

Change-order reads require `billing.read`; all change-order mutations, including line-item changes and approval/rejection, require `billing.write`. `POST /api/v1/change-orders` accepts an optional non-negative `amount`: when positive, the change order is created with a single line item (1 × amount, described as the change order) in the same transaction, so the created total is that amount immediately instead of $0; omitted or 0 keeps the previous $0 draft priced later through line items. The price lives on the line item, so later recalculations (add/remove line item, approve) keep it. Approval and rejection additionally emit an attributable `ActivityEvent` (`entityType: "change_order"`, `eventType: "change_order.approved" | "change_order.rejected"`) recording the authenticated staff user as actor, with the previous/new status, change-order number, project, and recalculated amount in metadata; `billing.write` is unchanged and no customer-portal approve/reject path exists for change orders — the only portal approve/reject path is the governed proposal response (DES-10-F7 amendment to ADR-010; proposals only, never change orders, contracts, or invoices). The legacy `/api/v1/suppliers` surface was removed in the Dec 27, 2026 backend-deletions audit (zero verified callers); supplier data remains organization-scoped through the authenticated request session and forced RLS on the canonical Costbook/supplier-integration surfaces.

### Closeout and warranty workspace (S069)

Mounted at `/api/v1/closeout` (`app/backend/routes/closeout.routes.ts`,
`app/modules/closeout/service.ts`). No new permission is introduced: reads
and punch/warranty writes reuse `crm.read` / `crm.write`, and no closeout
operation writes a Contract, Proposal, Invoice, or Estimate row. The one
project write is handoff advancing the project status to `completed`
(already-completed/archived projects are left untouched).

- Project closeout (one row per project; created at field completion):
  - `POST /projects/:projectId/closeout` — `crm.write`. Body `{ notes? }`.
    `201` with the closeout (`draft`, linked to the most recently completed
    job). `409` when the project has no completed job, or already has a
    closeout.
  - `GET /projects/:projectId/closeout` — `crm.read`. Returns
    `{ closeout, checklist }`; the checklist is computed at read time
    (completed job, agreement basis, final invoice with payment balance,
    open punch count, `missing[]`, `warnings[]`, `ready`). A signed
    contract is not required: an accepted proposal, an approved
    estimate, or the completed job itself each suffice as the agreement
    basis (contract-less small jobs), and the checklist names which
    basis applies. The final invoice must be non-draft and non-voided;
    any unpaid balance across such invoices (recorded payments net of
    succeeded refunds) is a `warnings[]` entry — it does not block
    readiness.
  - `POST /projects/:projectId/closeout/ready` — `crm.write` + manager role
    (`owner` / `admin` / `dispatcher`). Body
    `{ acknowledgeUnpaidBalance? }`. `409` unless the closeout is
    `draft` with a ready checklist; when an unpaid balance remains,
    `409` naming the balance unless the body acknowledges it, and the
    acknowledgement is recorded as `unpaidBalanceOverride` on the
    `project_closeout.ready` activity event. Stamps `completedAt` /
    `completedById`.
  - `POST /projects/:projectId/closeout/handoff` — `crm.write` + manager
    role. Body `{ acknowledgeUnpaidBalance? }` (same unpaid-balance
    warning/override rule as ready). `409` unless the closeout is
    `ready`. Stamps `handedOffAt` /
    `handedOffById`. Handoff rechecks the readiness checklist first (for
    the detailed `409`), and the write itself is conditional in a single
    statement — still `ready` and no `open` / `in_progress` punch item —
    so a punch item reopened or created between the recheck and the
    write makes the write match zero rows and the handoff `409`s instead
    of landing with an open punch item. A landed handoff also advances
    the project status to `completed`.
  - `GET /projects/:projectId/closeout/document` — `crm.read`. Serves the
    closeout packet as `text/html` (`Content-Disposition: inline`), the
    rendered closeout frame with each rendered warranty frame's page
    appended. No PDF rendering exists for these frames.
- Punch items (the project's explicit unresolved-items list):
  - `POST /projects/:projectId/punch-items` — `crm.write`. Body
    `{ jobId?, title, description?, priority? ("low" | "medium" |
    "high"), assignedUserId?, assignedTo?, dueDate? }`. `201`, status
    `open`. The assignee must be an active member of the organization.
  - `GET /projects/:projectId/punch-items` — `crm.read`. Lists the
    project's punch items.
  - `GET /punch-items/:id` — `crm.read`.
  - `PATCH /punch-items/:id` — `crm.write`. `409` on a `verified` punch
    item.
  - `POST /punch-items/:id/resolve` — manager role or the assigned
    technician (no permission-key gate: the service enforces the field
    boundary, the same reason JobsService field transitions carry no
    key). `409` unless the punch item is `open` or `in_progress`. Stamps
    `resolvedAt` / `resolvedById`.
  - `POST /punch-items/:id/verify` — `crm.write` + manager role. `409`
    unless the punch item is `resolved`.
  - `POST /punch-items/:id/reopen` — `crm.write` + manager role. `409`
    unless the punch item is `resolved` or `verified`; clears
    `resolvedAt` / `resolvedById`.
- Warranty records (only warranties the contractor actually gave):
  - `POST /projects/:projectId/warranties` — `crm.write`. Body
    `{ jobId?, contractId?, invoiceId?, title, coverageText, sourceType
    ("contract" | "invoice" | "other"), sourceId?, startsAt?, endsAt? }`.
    `coverageText` is staff-supplied and must quote the source document;
    no coverage term is invented. `201`.
  - `GET /projects/:projectId/warranties` — `crm.read`.
  - `GET /warranties/:id` — `crm.read`.
  - `PATCH /warranties/:id` — `crm.write`. Updatable fields are `title`,
    `coverageText`, `startsAt`, `endsAt` only.
  - `DELETE /warranties/:id` — `crm.write`. Returns `204`.

Every create and transition records an attributable `ActivityEvent`
(`entityType` `punch_item` / `project_closeout` / `warranty_record`)
with the acting user as actor. Cross-organization ids read as `404`;
a verified punch item cannot be edited and a non-draft closeout cannot
be re-readied or re-handed-off (`409`); a technician who is not the
assignee, or any staff without `crm.write`, is denied with `403`.

The customer portal shows the same handoff read-only: `GET
/api/v1/customer-portal/projects/:id` carries `closeout: { status,
checklist, resolvedPunchCount, openPunchCount, warranties,
documentHref }` (or `null` when no closeout exists yet), and `GET
/api/v1/customer-portal/projects/:id/closeout/document` serves the
rendered closeout packet as `text/html` to the verified portal session.
The portal exposes no closeout mutation; the web portal proxy POST
handler forwards only the allowlisted proposal accept/decline and
contract sign mutations and 405s everything else. Portal reads of the closeout tables are
additionally customer-scoped at the database boundary (restrictive
`*_customer_portal_scope_policy` on each table), and the portal
checklist's completed-job evidence comes from the narrow read-only
`app_completed_job_ids_for_project()` probe — a portal session cannot
read jobs (`jobs_select_policy` is staff-only), so the plain jobs read
would always report the completed-job artifact missing; jobs RLS itself
is untouched. Each rendered warranty frame shows the recorded expiry
("Expires", from `endsAt`) and "Not recorded" when none was recorded;
the portal handoff section shows the same ("Coverage ends …").

### Project quantity takeoff (S065)

Mounted at `/api/v1/projects` (`app/backend/routes/projectTakeoff.routes.ts`,
`app/modules/project-takeoff/service.ts`). Reads require `crm.read`;
writes require `crm.write` (owner, admin, dispatcher, legacy estimator);
no new permission is introduced. A takeoff is project-scoped
contractor-entered dimensions/quantities only — no plan parsing or AI
measurement. The server calculates every quantity from the entered
inputs (`app/modules/project-takeoff/calculation.ts`, reusing the
assembly measurement contract) and stores inputs + formula + quantity
per line; client-supplied quantities are never trusted. Editing appends
a new immutable revision and returns the takeoff to `draft`.

- `GET /projects/:projectId/takeoffs` — takeoffs with all revisions and
  applications, org-scoped.
- `POST /projects/:projectId/takeoffs` — body `{ name, lines[], note? }`;
  each line `{ key, label, method, inputs, assemblyId? }` with method
  `area_rect` | `linear_run` | `count` | `volume_rect` | `direct`.
  Creates revision 1 in `draft`. `201`.
- `GET /projects/:projectId/takeoffs/:takeoffId` — one takeoff.
- `POST /projects/:projectId/takeoffs/:takeoffId/revisions` — body
  `{ lines[], note? }`; appends revision N+1, status back to `draft`.
  Prior revisions are retained.
- `POST /projects/:projectId/takeoffs/:takeoffId/status` — body
  `{ status: "draft" | "reviewed" }`. Review is the verification step
  required before application.
- `POST /projects/:projectId/takeoffs/:takeoffId/apply` — body
  `{ estimateId, lineKeys? }`. Explicit reviewed application: only the
  current revision of a `reviewed` takeoff, only assembly-mapped lines,
  only into a draft estimate of the same project, through the existing
  Estimate Engine reviewed-add path with provenance sourceKey
  `takeoff:<takeoffId>:r<revision>:<lineKey>` per estimate line.
  Idempotent per revision + estimate. `201`; `409` for a draft takeoff.

### Crew groups (beta fix-list item 16)

Mounted at `/api/v1` (`app/backend/routes/crewGroups.routes.ts`,
`app/modules/crew-groups/service.ts`). Every route requires
`dispatch.manage` (owner, admin, dispatcher, legacy estimator); no new
permission is introduced. A crew group is a named, persistent set of crew
members (max 12, assignable roles `technician`/`owner`/`admin`) with an
optional lead, assignable to a job as one unit. Design:
`docs/athena/roadmap/athena-scheduling-design.md` section 3.2.

- `GET /crew-groups` — active groups with active members, their
  actively assigned jobs, and their actively assigned site visits
  (`assignedSiteVisits[]` with snapshotted members resolved for
  display). `?includeInactive=true` includes deactivated groups.
- `POST /crew-groups` — body `{ name, leadUserId?, memberUserIds? }`.
  `201`. `409` when an active group with the same name (case-insensitive)
  exists or a member is not assignable crew; `400` when the lead is not a
  member.
- `GET /crew-groups/assignable-members` — org members in assignable crew
  roles, for the member picker.
- `GET /crew-groups/:crewGroupId` — one group, same shape as the list.
- `PATCH /crew-groups/:crewGroupId` — body `{ name?, leadUserId?,
  isActive? }`. Deactivation keeps membership history and frees the name.
- `POST /crew-groups/:crewGroupId/members` — body `{ userId }`. `201`
  with the group. `409` when already a member, the group is inactive or
  full, or the user is not assignable crew.
- `DELETE /crew-groups/:crewGroupId/members/:userId` — removes the member
  (history kept via `removedAt`); removing the lead clears the group
  lead. Returns the group.
- `POST /crew-assignments` — assign a crew to a job atomically. Body
  `{ jobId, crewGroupId }` or `{ jobId, technicianIds }` (exactly one;
  ad-hoc set max 12), plus optional `leadUserId`, `overrideConflict`,
  `overrideReason`. Each member goes through the existing
  single-technician assignment path (conflict detection, assignable-role
  validation, declined-assignment reactivation) inside one transaction:
  one conflicted or invalid member assigns nobody. Members already
  actively assigned are skipped (`outcome: "already_assigned"`). Lead
  rule: an explicit `leadUserId` differing from the job's existing lead
  is `409`; otherwise the group lead (or first member) leads only when
  the job has no lead. `409` for an empty group or a crew already
  assigned to the job; `404` for a job or group outside the caller's org.
  `201` with `{ jobId, crewGroupId, crewAssignmentId, leadUserId,
  members[] }` (`crewGroupId`/`crewAssignmentId` are `null` for ad-hoc).
  Records one `job.crew_assigned` activity event and publishes one
  canonical `CrewAssigned` Athena event (the event reference is not part
  of the HTTP response; Athena's `assign-crew` tool wraps it).
- `GET /jobs/:jobId/crew-assignments` — active crew assignments on a job.
- `DELETE /crew-assignments/:jobCrewAssignmentId` — compensating removal:
  removes exactly the `job_assignments` incarnations the crew assignment
  created or reactivated (id + `assignedAt` snapshotted at assign time),
  never an individually-added assignment or one reactivated after a
  decline under the same id. Records `job.crew_removed`.
- `POST /site-visit-crew-assignments` — assign a named crew group to a
  scheduled site visit. Body `{ siteVisitId, crewGroupId }` (named
  group only: a site visit has no per-technician assignment primitive
  for an ad-hoc set to compose). One transaction: the visit must belong
  to the caller's org through its project (`404` otherwise), the group
  must be active in the org (`404`), non-empty (`409`), not already
  actively assigned to the visit (`409`), and every member must be
  assignable crew or nobody is assigned. The row snapshots the group's
  active members (`member_user_ids`) and lead (`lead_user_id`, migration
  `20261214180000_add_site_visit_crew_assignment_lead_snapshot`); later
  membership or lead changes do not rewrite who was sent or who led them,
  and `isLead` never falls back to the live group lead. `201` with `{ id, siteVisitId, crewGroupId,
  crewGroupName, assignedById, assignedAt, removedAt, members[] }`
  where members are resolved `{ userId, name, email, role, isLead }`.
  Records one `site_visit.crew_assigned` activity event on the project.
  Backed by `site_visit_crew_assignments` (migration
  `20261214160000_add_site_visit_crew_assignments`, direct `org_id`,
  forced RLS, manager-only writes, portal sessions denied; write
  policies prove crew-group org directly and site-visit org through
  the projects join — projects are org-visible to staff, so no
  SECURITY DEFINER probe is needed, unlike assignment-scoped jobs).
- `GET /site-visits/:siteVisitId/crew-assignments` — active crew
  assignments on a site visit, same DTO shape; `404` for a visit
  outside the caller's org.
- `DELETE /site-visit-crew-assignments/:siteVisitCrewAssignmentId` —
  compensating removal: soft-removes the assignment row (history
  kept). Records `site_visit.crew_removed`.

### CRM Customer search and service addresses

The CRM router in `app/backend/routes/crm.routes.ts` is the only mounted
customer surface; the legacy unmounted `customersRouter` formerly kept in
`projects.routes.ts` was deleted (2026-12-27 route cleanup), as was the
unmounted CRM `jobsRouter` notes pair — mounted job notes are
`GET|POST /api/v1/jobs/:jobId/notes` from `jobs.routes.ts`. No mounted
contract changed.

`GET /api/v1/customers` requires `crm.read`. It accepts optional `query`, `limit`, and `offset` parameters; an explicit query is trimmed and validated, `limit` is restricted to 1–250 (default page size 100), and `offset` is a non-negative integer, before the organization-scoped CRM service read. The service searches name, email, and phone substrings inside the authenticated organization, excludes soft-deleted Customers, and orders by name then id so offset pages are stable. The body stays a bare array of the page's rows, and truncation is never silent: `X-Total-Count` carries the full matching total (the same searched set), with `X-Limit`, `X-Offset`, and `X-Has-More` alongside, so any row past the first page — including a search match — is recoverable by re-requesting with `offset` advanced by the rows returned. The web `listCustomers` client does exactly that when the caller passes no explicit `limit`/`offset`, collecting every page until the total is reached (directory, its search, and the project customer pickers therefore see all customers, not the first 100). An explicit bounded search remains advisory duplicate evidence for the create-Customer workflow; a full 250-row result is still treated as incomplete rather than evidence that no exact match exists.

`POST /api/v1/customers` and Customer update/archive mutations require `crm.write`. The frontend re-runs the bounded advisory name/email search immediately before creation, blocks the write if any lookup fails or returns a full page, and requires explicit `create-separate` intent when exact normalized name/email matches exist. It never merges Customer records automatically.

`GET /api/v1/customers/:id` requires `crm.read` and returns linked Projects plus active ServiceAddress rows. Service-address create/update/delete routes require `crm.write`; the existing CRM service verifies organization/customer parentage and soft-removes addresses rather than exposing cross-customer mutation.


`runWithBackgroundDatabaseSession` passes its resolved, membership-derived `AuthContext` to the operation it runs rather than only using it to establish the Postgres RLS session. Existing zero-argument callbacks remain compatible. `app/scripts/ingest-jones-and-sons-candidates.ts` uses that verified context to submit Jones & Sons Terre Haute research candidates without trusting a caller-supplied role.

`GET /api/v1/intelligence/financial-summary` requires `billing.read` and derives organization scope only from the authenticated request. It returns `generatedAt` plus five source-aware sections: `cashCollected`, `receivables`, `unsignedOpportunity`, `projectedCommittedMargin`, and `actualJobCosts`. Cash uses recorded Payment rows in the current organization week. Receivables aggregate every non-paid/non-void invoice balance after recorded payments and identify overdue exposure at the generated instant. Unsigned opportunity sums known `Proposal.finalPrice` values and reports partial coverage when an unsigned proposal has no final price. Projected committed margin uses unique Estimate snapshots linked to accepted proposals, overhead-adjusted persisted cost, and pre-tax persisted sell value. `actualJobCosts` remains `null`/`unavailable` because no actual job-cost ledger exists. A source read failure returns null values and `coverage.status = "unavailable"`; unknown financial values are never coerced to zero. The caller-less intelligence surface (notifications, attachments, comments, tags, tag-assignments, saved-views, and feature-flags including its write/evaluate endpoints — 21 endpoints) was removed in the Dec 27, 2026 backend-deletions audit; the remaining `/api/v1/intelligence` endpoints are `financial-summary`, `search`, `activity` (GET/POST), and `recent-items` (GET/POST), each with a verified web caller. Polymorphic intelligence writes that remain reachable (`POST /api/v1/intelligence/activity`) and the retained internal Comment/Attachment/Notification/TagAssignment services resolve the `entityType`/`entityId` subject against its owning table with the authenticated organization in the predicate before inserting (audit finding 17, #1707): a subject owned by another organization, a foreign parent comment, or a foreign activity-event link reads as `404` and writes nothing. Attachment creates in the retained service additionally require a generated storage object under `organizations/<orgId>/` (or the subject project's generated project-file prefix) with `fileUrl`/`previewUrl` exactly that object's Supabase storage URL; arbitrary external URLs and other tenants' prefixes are `400`. Tag names are slugified on creation (lowercased, non-alphanumeric runs collapsed to one dash, edge dashes trimmed); the edge-trim is a linear scan in `app/modules/intelligence/service.ts` (`slugify` / `trimEdgeDashes`), which replaced a polynomial edge-trim regex (CodeQL #38) with identical slugs.

Background scheduler jobs are not REST endpoints. The existing one-shot supplier
price-sync and Athena observability scripts run each configured organization
and worker identity through `runWithBackgroundDatabaseSession`; supplier sync
serializes one organization/supplier pair per transaction, and scheduler
outcomes expose a safe status, attempt number, correlation ID, failure code,
and bounded next-attempt timestamp. Event subscribers receive an
organization-scoped stable idempotency key and attempt metadata. These
contracts do not claim that production scheduling or live failure rehearsal has
been configured.

`POST /api/v1/invoices/:id/void` keeps the canonical invoice lifecycle concept `voided`, but persists the raw status `void` because that is the value permitted by the live `invoices_status_check` constraint. Delivery/activity metadata continues to use `invoice.voided` and `newStatus: "voided"`; voiding an already-void invoice returns `409` and records no duplicate event. Invoices also carry an optional customer-facing `notes` string (max 2000 chars, blank stored as null): accepted on create (`POST /api/v1/invoices`, drafts endpoint) and on draft update (`PATCH /api/v1/invoices/:id`, where `notes: null` or blank clears it and omitting it leaves it unchanged; notes-only edits are allowed on any draft, including estimate-linked and progress drafts), returned on invoice reads, shown on the invoice detail page, and printed as a Notes section on the invoice PDF when set.

`POST /api/v1/invoices` validates finite values at the service layer: a progress invoice requires a finite `percentComplete` in (0, 100], manual line items require finite `quantity`, `unitPrice`, and `lineTotal` when supplied, and `dueDate` must parse as a valid date — otherwise the call returns `400`. The HTTP controller already rejects non-numeric strings for these fields; the service guard covers in-process callers, where NaN would otherwise pass every range comparison and persist NaN amounts. An estimate-derived invoice also appends one line per approved change order on the project (`Change order #<coNumber> — <description>`, quantity 1, unit `job`, at the change order's persisted amount, scaled by `percentComplete` on progress invoices); draft/rejected change orders are never included, and manual line-item invoices are left alone. No schema or API-shape change is required.

Invoice create/update also enforce the cumulative billing cap (audit finding 10): cumulative non-voided invoicing on a project may not exceed the signed contract amount (or accepted proposal final price, or estimate stated total/total) plus approved change orders, cent-exact. Over the cap returns `409` with `details.code: "billing_cap_exceeded"` and the cap/prior-billed/overage cents, unless the request carries `billingCapOverride: { reason }` (8–500 chars) from an authenticated actor; the override is recorded on the invoice (who/why/server-derived overage) and returned as `billingCapOverride` on invoice reads. Send re-checks the cap for pre-cap drafts. Manual invoices with no estimate/proposal/contract basis are uncapped.

Invoice integrity (Jan 1, 2027 audit DATA-2/DATA-3/FLOW-1): manual line items normalize to cents once — a supplied cent-exact `lineTotal` is preserved, an omitted one derives from `quantity x unitPrice` — and the header amount is the exact sum of the persisted lines (3 x 0.3333 x $10 = $9.99, not a $10.00 header over $9.99 of lines); the milestone and billing-cap checks use that same total. Draft edit, send, and mark-paid serialize on the project billing lock plus the invoice row lock, reread and validate under the locks, and write conditionally on the expected status, so a concurrent edit vs send issues exactly one consistent amount and the send email is built from the locked amount/lines. All invoice writes commit before the HTTP response; a commit failure returns an error instead of a success acknowledgement followed by a rollback. No endpoint, parameter, or response-shape change.

`PATCH /api/v1/invoices/:id` is the draft-only invoice edit boundary (`InvoicesService.update`). It requires the canonical `billing.write` permission and organization scope; a non-draft invoice receives `409`, as does any line replacement on an estimate-linked draft (its lines are an allocation of the estimate's persisted sell total) or a progress draft (its lines are already scaled by `percentComplete` and the unscaled base is not stored). A manual full draft may replace its line items, with the total recomputed from the direct lines exactly as on creation (no tax); any draft may change its due date, and `null` clears it. Replacement line items must have finite `quantity`, `unitPrice`, and `lineTotal`, and an unparseable due date returns `400` instead of a `500`. The edit records an `invoice.updated` delivery/activity event with the previous and new amounts. No schema or migration change is required.

`POST /api/v1/invoices/:id/payments` is the authenticated payment-recording boundary used by the invoice detail form. It requires the canonical `billing.write` permission; an authenticated user without that permission receives `403` before any payment is recorded. A valid recorded payment is reconciled inside the authenticated request transaction while the target Invoice row is locked; fully covered eligible `sent` or existing raw `overdue` invoices persist `paid` and emit one transactional `invoice.paid` event. Partial payment and new overdue persistence remain derived, and persisted `paid` invoices are excluded from unpaid/partially-paid/overdue follow-up filters. Payment recording fails closed with `409` on draft, paid, and voided invoices, and a recorded payment that would exceed the remaining balance (invoice amount minus recorded payments NET of succeeded refunds, aggregated under the invoice row lock so concurrent final payments serialize) is refused `409` without recording — no overpayment path exists, and a refund-reopened balance can be repaid through this path. The endpoint accepts an optional `Idempotency-Key` UUID (the invoice detail form mints one per open form): a fresh keyed payment returns `201`, a same-key/same-details retry returns the committed payment with `200` and `Idempotency-Replayed: true` (including after the invoice flipped to `paid`), the same key with different details is `409`, a malformed key fails validation, and omitting the header preserves legacy non-idempotent creation for older/external clients. The form captures amount, date, method, reference, and notes; no contractor-customer payment processor or public checkout contract is introduced.

`POST /api/v1/invoices/:id/payment-failures` records a failed manual record-payment attempt as an `invoice.payment_failed` delivery event carrying the failure reason. It requires `billing.write` and organization scope and returns 204; the invoice status never changes. The web record-payment action calls it (best-effort, never masking the original failure) for validation failures as well as server errors, and the detail page derives the Payment Failure display from the latest such event. Payment Failure is a display state, not a persisted invoice status, and there is no online payment flow to fail.

### TradeOS subscription billing

`GET /api/v1/billing` and `GET /api/v1/billing/catalog` require `billing.read`. The summary is the tenant-scoped Stripe subscription projection; the catalog is the server-owned Starter/Pro/Business/Scale presentation and price contract used by both checkout validation and the billing UI. `POST /api/v1/billing/checkout` and `POST /api/v1/billing/portal` require an organization owner or admin. Checkout requests validate the configured Stripe Price against the selected catalog amount, currency, and recurring interval; an organization-scoped persisted checkout attempt and stable Stripe idempotency key prevent duplicate sessions. `POST /api/v1/billing/webhook` accepts only a valid Stripe-signed raw body. Webhook event claiming is atomic, and subscription events hydrate the current Stripe subscription before updating the local projection so out-of-order delivery cannot restore stale access. Only `active` and `trialing` states grant entitlements.

There is no public Resend delivery-events endpoint in this release. The signed Resend receiver (`POST /api/v1/webhooks/resend`) is draft PR #923 and is not registered anywhere; the durable delivery journal behind it (`email_delivery_messages`, `email_delivery_events`, migration `20261105220000_add_resend_delivery_journal`) is internal only — no role may read or write it through the API, tenant reads are org-scoped at the database boundary, and writes are server-only through `tradeos_private` SECURITY DEFINER functions (migration `20261224230000_harden_resend_delivery_journal_rls`, #927 P1). See `docs/modules/resend-delivery-journal.md`.

`GET /api/v1/invoices` requires `billing.read` and returns the organization-scoped invoice work queue. `paidAmount` remains the sum of recorded Payment rows. For non-paid invoices, `balanceDue` is the non-negative remainder of invoice amount minus recorded payments; when persisted invoice status is `paid`, the queue returns `balanceDue: 0` even if the supported manual mark-paid path created no Payment row. Persisted `paid` therefore stays authoritative and consistent with invoice detail presentation without fabricating payment ledger history.

`GET /api/v1/invoices/:id` and `GET /api/v1/invoices/by-project/:projectId`
require `billing.read` and return the organization-scoped invoice projection.
The projection includes `paidAmount` and `balanceDue` derived from `Payment`
rows whose status is `recorded`, plus a sanitized `payments` array containing
amount, payment date, method, and creation time. Pending/failed payment rows,
internal notes, and payment-entry actions are not exposed through this
presentation projection. The projection also includes `viewedAt` (null until
the customer first opens the invoice in the portal) and the `deliveries`
history, which carries any `invoice.payment_failed` record. Persisted `paid`
remains authoritative for a zero `balanceDue` even when manual mark-paid has
no corresponding Payment row. The organization remains derived from
authenticated membership context and forced RLS. `POST
/api/v1/invoices/:id/mark-paid` (`billing.write`) accepts
`sent`/`viewed`/`overdue`/`partially_paid` — the last is the raw status
a portal part-payment persists, so its remainder stays closable by
staff; recording a payment accepts the same status set. Estimate
pricing writes (`POST /api/v1/estimates/:id/pricing-mode`, overhead/tax
`PATCH`, pricing-policy apply) refuse 409 when they would layer a new
nonzero markup/margin/overhead/tax onto a contractor-stated-total
draft, and finalize refuses a stated-total draft still carrying such a
layer; zeroing a layer remains allowed.

`/api/v1/knowledge/*` reads from data vendored into `app/vendor/knowledge-engine/` at build time (`app/scripts/vendor-knowledge-engine.js`) rather than directly from `packages/knowledge-engine/` — that package lives outside the `tradeos-costbook` Vercel project's Root Directory (`app`) and is not present at runtime in production otherwise. The Vercel function package explicitly includes that vendored tree via `app/vercel.json` (`functions.index.ts.includeFiles: "vendor/knowledge-engine/**"`), and the loader resolves both source-style Vercel execution and compiled `dist/` execution paths. No `/api/v1/knowledge/*` request or response contract changes are introduced by that packaging fix. See [modules/ai-estimate-assist.md](modules/ai-estimate-assist.md)'s Known Limitations.

`/api/v1/knowledge/*` results' `trade` field (on trades, search results, and matcher output) is computed by `knowledge-runtime/repository.ts`'s `inferTrade()`, rewritten 2026-09-08 to a deterministic, word-boundary/token-aware classifier — see `docs/reports/KNOWLEDGE_TRADE_INFERENCE_AUDIT_2026-09-08.md` for the full before/after corpus audit. This is a classification-accuracy fix, not a response-shape change: `trade` was already typed nullable and every consumer already handled `null`; the fix simply makes more records resolve correctly (matching their own curated `category`) and makes genuinely ambiguous assemblies report `null` instead of an arbitrary guess.

`/api/v1/knowledge/*` cost-item and assembly results may now carry additive item-level provenance on `metadata`: `provenanceStatus`, `sourceName`, `sourceUrl`, `sourceIdentifier`, `sourceDate`, `retrievedAt`, `confidence` (`"low" | "medium" | "high"`), `reviewedBy`, and `reviewedAt`. A record-level `provenanceStatus` takes precedence over the existing trade-level default when it is well formed; invalid or blank optional values are ignored rather than trusted. These fields are optional and do not alter pricing, matching, or selection behavior. The current canonical corpus has no real item- or assembly-level source metadata populated.

AI estimating routes under `/api/v1/estimates`:

- `POST /api/v1/estimates/:id/ai-estimator/draft`
- `POST /api/v1/estimates/:id/ai-estimator/apply`

Legacy `ai-suggestions`/`ai-suggestions/apply` were retired in Lane F stack 3 (2026-12-27); the structured review is the single Athena pipeline. The structured AI estimator endpoints (`ai-estimator/draft`, `ai-estimator/apply`) require `billing.write` and are additionally authenticated, rate-limited, and tenant-scoped like other estimate routes. Draft generation returns reviewable line items, server-signed review tokens for resolved targets, tool-run metadata, target-resolution status, and cost breakdowns. Quantity extraction from the submitted scope text (area/length/volume/squares/hours/count plus slab thickness) is done by the shared linear-time scanner in `app/modules/shared/quantityText.ts`, which replaced polynomial quantity regexes (CodeQL #33–#37, #39) with identical outputs; no request or response field changed. Apply accepts reviewed line items, requires accepted lines to present a matching unexpired review token, validates accepted targets against org-scoped active cost items or assemblies, serializes concurrent apply attempts per estimate, skips duplicate or already-existing reviewed lines, and writes estimate lines only by calling the existing Estimate Engine line-item service. Newly applied entries identify `draftLineItemId`, `lineItemId`, and quantity. An idempotent skip for an already-saved reviewed line also includes its matched `lineItemId`; rejected, pending, unresolved, invalid, or duplicate-payload skips do not claim a saved-line ID. The full-review client reconciles acknowledged IDs through the existing `GET /api/v1/estimates/:id` organization-scoped detail response before presenting a verified saved line. That detail response also attaches a read-time `priceReadiness` field per line item (`"missing" | "current" | "warn" | "refresh" | "reject" | "unverified" | "owner-stated" | null`, DES-10-F3) derived from the line's supplier-price evidence; write-path line responses omit it. The field is display-only and changes no price, state, or transition. Since the 2026-12-01 scope-lines slice (beta item #4), draft generation also emits scope-derived lines (`source: "scope-parse"`) before package suggestions: one per described scope item carrying its own quantity, with no costbook target, no price yet, and no review token; package candidates only draw a quantity from a scope clause they attach to, otherwise they default to 1 with a confirm-measurement warning. A draft with scope lines is `needs_review` rather than `blocked` even when nothing resolves. Since the Dec 9, 2026 walkthrough fix, an unresolved knowledge line whose corpus record carries a price keeps that reference price as `unitCost` (with a `costBreakdown` from the corpus labor/material/equipment split) and applies as a priced custom line at the server-derived corpus price and unit, with a separate `ai-estimator:reference:v1:` source key that embeds the corpus id and provenance status ahead of the idempotency hash; the price is re-derived from the corpus record named by the draft line id at apply time, never trusted from the client payload, and a knowledge line with no target and no corpus price is still skipped. Unverified reference pricing is labelled in the line's `reviewWarnings`; documented reference rates are labelled as documented. A draft with priced-custom lines (or scope lines) is `needs_review`, not `blocked`. The same fix classifies a multi-trade punch-list scope as `Punch List / Final Cleanup` with no single trade (see `modules/ai-estimate-assist.md` and `modules/projects.md`): punch-list drafts match each described item on its own clause, suppress assemblies and whole-set items, and filter candidates the scope excludes. Numbered scope items are now kept at 1 EA even when quantity-less; quantity-less unnumbered fragments are still dropped. Since the Dec 16, 2026 #1274 fix, a scope clause carrying a contractor-stated amount ("… — $155", "at $15 each") drafts as a priced scope line at that amount, labelled "Contractor-stated — confirm before quoting", and corpus candidates for that clause are suppressed so the work is not drafted twice; dollar amounts never parse as quantities. Apply re-derives a stated scope line's price from its accepted description server-side. Apply accepts a target-less accepted scope line with an optional `unitOfMeasure` (`EA|SF|LF|CY|SQ|HR|JOB`) and applies it as a $0 custom line through the Estimate Engine, with a separate `ai-estimator:scope:v1:` source key for idempotency; no review token is required for scope lines. The full-review client verifies an applied scope line as a custom line (no assembly or cost item, reviewed unit, quantity, and description). Since the 2026-12-01 legacy scope-lines slice (beta item #4b), `ai-suggestions` also emits scope-derived lines (`source: "scope-parse"`, `kind: "scope"`) before package suggestions: one per described scope item carrying its own quantity, with no costbook target, no price yet, and a pricing `reviewWarnings` entry. Package candidates only draw a quantity from a scope clause they attach to, otherwise they default to 1 with a confirm-measurement warning. `ai-suggestions/apply` accepts a target-less accepted scope line with an optional `unit` (`EA|SF|LF|CY|SQ|HR|JOB`, default `EA`) and applies it as a $0 custom line through the Estimate Engine, with a separate `ai-estimator:scope:v1:` source key for idempotency; an idempotent skip names the saved `lineItemId`. The per-clause parsing lives in `app/modules/ai-estimate-assist/scopeItems.ts`. Since the AIE-009 remainder PR, matching is whole-word only: knowledge search ignores stopwords (function and question words never score as matched keywords, and a stopword-only query returns no results), the rerank boosts and `scoreNameMatch` (now shared in `app/modules/ai-estimate-assist/nameMatching.ts`) match whole words and phrases only — a partial-word match such as `wall` against `wallpaper` no longer scores — and both estimate paths import the per-clause parsing from `scopeItems.ts`. No request or response field changed; `confidence` values for stopword-heavy or partial-word scopes may drop. Since the AM-003 fix (Dec 2, 2026), keyword matches count only when the record's own name or category names the word — linked-item and trade keywords no longer earn 14-point matches (the trade signal is already covered by the +10 trade bonus) — matching is plural-insensitive ("windows" meets "window"), and trade detection breaks a near-tie by lead work: a mixed scope's first-mentioned trade wins when the keyword-count winner leads it by at most one hit. No request or response field changed; `confidence` values for scopes whose words appear only in a package's line items may drop.

Every `/api/v1/knowledge/*` search/match result, and every `ai-suggestions`/`ai-estimator/draft` line item, now includes an additive `provenanceStatus` field (`"documented" | "unverified-legacy" | "placeholder"`). It reflects the trust state of the Knowledge Engine pricing behind the suggestion, resolved per-trade from `packages/knowledge-engine/knowledge/knowledge/trade-progress.json` — currently `"unverified-legacy"` for all 24 legacy trades and `"placeholder"` for Tree Service; no trade is `"documented"` yet. This field does not change any existing response field, pricing value, confidence score, or matched target; a caller that ignores it sees no behavior change. See [modules/ai-estimate-assist.md](modules/ai-estimate-assist.md) and `docs/reports/COSTBOOK_KNOWLEDGE_ENGINE_AUDIT_2026-09-08.md`.

`ai-suggestions` and `ai-estimator/draft` line items may additionally include an optional `provenanceDetail` object sourced from the matched Knowledge Runtime record. It carries source name/URL/identifier/date, retrieval timestamp, provenance confidence, and review attribution when present. It is intentionally separate from the existing top-level numeric match-confidence field. The field is absent when the source metadata is absent, so existing callers remain backward-compatible.

Estimate lifecycle behavior:

- Estimate responses and organization-queue results use the canonical states `draft`, `ready`, `sent`, `viewed`, `approved`, `declined`, `expired`, and `superseded`.
- Historical `rejected` values normalize to `declined`; canonical `sent` remains distinct from `ready` and is accepted by the estimate queue status filter.
- The currently implemented Estimate Engine mutation path remains draft-only until `POST /api/v1/estimates/:id/finalize` transitions the estimate to `ready`. This S008 slice does not add customer-facing send/view/approve/expire/supersede routes.
- `POST /api/v1/estimates/:id/finalize` additionally requires the DES-10-F2 Review readiness checklist: both review attestations (`exclusionsReviewedAt`, `priceSourcesReviewedAt`) set, otherwise 409. There is no line-count gate — decision 22-B (Billy's word 2026-11-23) allows finalizing a $0 estimate. The attestations are set/cleared through `PATCH /api/v1/estimates/:id` with `exclusionsReviewed` / `priceSourcesReviewed` booleans and are returned on every estimate response as nullable ISO timestamps.
- Manual discount / stated total (Lane A, 2026-12-26, dark): `PATCH /api/v1/estimates/:id` accepts `discountAmount` (fixed dollars off the pre-tax sell price) or `manualStatedTotal` (desired pre-tax total; discount derived), mutually exclusive, finite and `Decimal(14,2)`-bounded (`"Infinity"` rejected), over-discount/negative/stated-above-gross refused (400), refused on Athena stated-total estimates (409), and setting money requires `ESTIMATE_MANUAL_DISCOUNT_ENABLED=true` (403 while dark; clearing to 0 always works). Estimate responses carry `discountAmount`, `manualStatedTotal`, `manualStatedTotalVariance`, and `manualDiscountEnabled`; `preTaxTotalPrice`/`totalPrice` are net of the discount.
- Internal Crew Plan (Billy, 2027-01-01, dark): `GET /api/v1/estimates/:id/crew-plan` (`crm.read`) returns a deterministic helper recommendation from the estimate's hourly labor lines (lead vs helper allocation, helper count/days, elapsed days solo vs with help, helper-share guardrail in hours/% — no wage is invented) plus the contractor-edited saved plan; `PUT /api/v1/estimates/:id/crew-plan` (`crm.write`) saves `{ plan }` or clears it with `{ plan: null }`. Both refuse 403 while `ESTIMATE_CREW_PLAN_ENABLED` is not exactly `"true"`. Estimate responses carry `crewPlanEnabled`. Internal only: the plan is never part of proposal, portal, invoice, or PDF payloads; on accepted-proposal job creation the saved plan copies into the job's manager-only accepted baseline (`internalCrewPlan`, nulled for technicians). Athena chat tools (2027-01-02, dark, same flag): `read-crew-plan` (`crm.read`) and `adjust-crew-plan` (`crm.write`, contextual confirmation; merges helper count/days/notes/allocations onto the saved plan or recommendation, `clear` alone removes it) are registered behind the `estimate-crew-plan` required feature flag; the adjust write is compare-and-swap guarded on the plan read, so a concurrent change returns 409 for retry rather than being overwritten. No new HTTP endpoint.
- Stated-total estimates (fix-list item 17, part 2, 2026-12-04) carry `pricingBasis` (`catalog` | `stated-total` | `mixed`) and nullable `statedTotal` on every estimate response; the detail response's per-line `priceReadiness` gains the `owner-stated` value for contractor-stated rates. `finalize` refuses (409) a stated-total estimate whose lines no longer sum to the stored stated total (variance ≠ $0); creation already enforces variance $0 before any write.
- Organization pricing defaults (walkthrough P2, 2026-12-09): `POST /api/v1/estimates/:id/line-items` accepts a custom labor line (`costType: "labor"`) with `unitCost` omitted when the line's unit is hourly (HR/hour/hours) — the server resolves the org's default labor rate from Settings > Pricing (`Organization.defaultLaborRate`) and stores it on the line; with no default configured it returns 400, and a non-hourly labor line still requires an explicit unit cost. Custom non-labor lines still require `unitCost`. A stored default that is negative is treated as unset at apply time, and saving a negative labor rate or markup in Settings > Pricing is rejected (400). Creating an estimate starts at 0% markup (`profitPct` 0) regardless of the org's default markup percent (`Organization.defaultMarkupPercent`) — owner decision Dec 11, 2026 (issue #1395); the builder prompts to set markup explicitly, offering the org default as a one-tap value, and markup changes flow into totals through the existing `recalculate()` path via `setPricingMode`. No new fields, no migration — the defaults were already stored by the settings service and were simply never consumed.
- Estimate mutations remain organization-scoped inside the authenticated request session; the parent-row lock query explicitly casts both estimate and organization parameters to UUID before draft validation. A cross-organization estimate read or update therefore returns the existing not-found response without changing the public API shape. S040 regression coverage exercises this boundary in the live PostgreSQL/RLS suite.
- The organization work-queue reads (`GET /api/v1/estimates` and `GET /api/v1/proposals`) select explicitly the columns their queue items consume instead of select-all, mirroring the invoices queue's explicit-column raw SQL (#1093). A select-all read 500s the whole queue when the database lags the code by an additive column — production proved it when the DES-10-F2 review-checklist columns (estimates) and DES-10-F7 signature columns (proposals) did not exist yet. No request or response field changed.

Project Athena A12 business tools (`app/modules/athena-tools/**`) add no new REST routes under `/api/v1/estimates` or `/api/v1/jobs` — they are invoked through the existing Athena kernel chat endpoint (`POST /api/v1/athena/chat`, dark behind `ATHENA_KERNEL_ENABLED`), calling application services directly rather than adding tool-specific HTTP endpoints. `EstimateEngineService` gained one new read-only method, `compareEstimates()` (no route). The stated-total path (fix-list item 17, part 2, 2026-12-04) adds one new tool, `tradeos.athena.tools.estimator.create-stated-total-estimate` (v1.0.0, `billing.write`, low risk, `draft_only` compensation; input `projectId`, `statedTotal { amount, currency: "USD" }`, optional `scopeText`, `lines[]`, `plugLine`, `includesMaterials`, `statedAt`), backed by `EstimateEngineService.createStatedTotal()` — also no new REST route. `EstimateEngineService.create()`/`finalize()` and `JobsService.schedule()`/`addAssignment()`/`complete()` retain the existing additive, optional `athenaEvent` response metadata. A12.1 changes the covered mutation semantics: for `EstimateStarted`, `EstimateCompleted`, `JobScheduled`, `TechnicianAssigned`, `WorkCompleted`, and `ProposalSent`, durable canonical-event persistence is required in the same database transaction as the corresponding business mutation. A required event-persistence failure now rolls the mutation back instead of being treated as a non-blocking publish failure. Subscriber delivery/retry/dead-letter/replay remain asynchronous after commit. No new REST route or response field is introduced by A12.1. See [athena/roadmap/A12.1-transactional-event-reliability-plan.md](athena/roadmap/A12.1-transactional-event-reliability-plan.md). The `tradeos.athena.tools.estimator.update-estimate` tool is v1.1.0 (additive, from v1.0.0; draft PR #1363, Dec 9 staging walkthrough fix): its `lineItem` input gains optional `unitOfMeasure` (trimmed, 1–40 chars) and `unitCost` (≥ 0), passed through to `EstimateEngineService.addLineItemAndRecalculate` — a custom line (no cost item or assembly) is now saved in the proposed unit with the supplied rate instead of silently defaulting to `EA`, and the result summary reports the saved unit, flagging a requested-vs-saved difference for catalog lines (which are priced in the target's unit). No permission change (`billing.write`, low risk, `draft_only`); no new REST route.

`POST /api/v1/athena/chat` remains the single production Athena entrypoint. It:
- requires standard authenticated organization access;
- derives actor/org/role from server-trusted auth context, not request body;
- resolves exact granted permissions from the authenticated TradeOS session when
  available, with raw-role fallback only for older compatibility call paths;
- can record Athena audit events for request receipt, context gathering, tool
  consideration, action attempt, approval request, completion, and failure;
- records safe, correlated security events for authenticated Athena requests,
  security decisions, privilege and tenant-boundary denials, and sensitive action attempts and
  completions in the existing organization-scoped audit store;
- enforces fail-closed approval verification for medium/high-risk actions by
  binding approval to org, user, tool, risk, idempotency key, canonical input
  hash, plan id, and step id;
- exposes no separate tool-specific mutation endpoints;
- plans tools by router intent only: `dispatch_overview` discovers the read-only
  dispatcher tools, `code_references` discovers the reviewed-reference tool,
  and other read-only intents fall through to the draft path. Since 2026-12-14
  a `mutate_business_record` request discovers exactly one mutating tool when
  it parses exactly as an explicit-identifier assignment
  (`app/modules/athena-router/assignRequest.ts`): `assign crew [group] <guid>
  to job <guid>` / `assign technicians <guid>[, <guid>...] to job <guid>`
  discovers `tradeos.athena.tools.scheduling.assign-crew`, and `assign
  technician <guid> to job <guid> [as lead|technician|helper]` discovers
  `tradeos.athena.tools.dispatcher.assign-technician`; `to this job` takes
  the job id from `selectedScope.jobId`. Crew/technician names, partial ids,
  unknown roles, and trailing extra instructions do not parse — name-based
  resolution is not wired — and every other mutation keeps the prior
  `needs_clarification` plan and policy denial. A discovered candidate runs
  through the unchanged per-step `dispatch.manage` permission check,
  security-risk engine, confirmation (including voice confirmation), and
  action-engine gates; `overrideConflict`/`leadUserId` are not parseable from
  chat and stay Dispatch UI actions. Request/response shape is unchanged.
  A domain conflict from the underlying service (e.g. assigning a technician
  who already has an active assignment on the job) returns HTTP 409 with
  error code `athena_action_conflict` and a plain summary, not a 500.
  Since 2026-12-17 the same discovery covers the stated-total estimate
  tool (§10/#1276): `create a stated-total estimate for project <guid>`
  (or `for this project`, taking `selectedScope.projectId`) `with a
  stated total of $<amount>:` followed by sequentially numbered lines
  `1. <description> — $<amount>` discovers
  `tradeos.athena.tools.estimator.create-stated-total-estimate`
  (`app/modules/athena-router/statedTotalRequest.ts`). The contractor's
  explicit numbers are the §12 confirmation; lines must sum to the
  stated total to the cent or nothing is discovered (variance ≠ $0
  refuses pre-write, and the service re-checks). The result is a
  review-gated draft labelled "Contractor-stated — confirm before
  quoting"; nothing is sent. No new REST route.

Each kernel response includes `contextUsed: Array<{ providerId: string; label: string; itemCount: number; claims?: Array<{ claimId: string; state: ClaimState }> }>` (AIE-005 Slice 4, 2026-12-02: each entry carries the claims built from its section — claim id + assembly state per claim). The array describes provider sections with a positive item count admitted to the assembled context for a generated draft or successful tool response. Requests without a contribution or without a draft or successful tool response return `[]`. Since DES-4 D3 (2026-12-11), an attached `selectedScope` also requests context assembly even when the message text matches no router keyword intent: `jobId` derives the `dispatch_overview` intent, `estimateId` derives `estimate_review`, and a bare `customerId` derives `customer_summary`; these are unioned with the router's requested intents. The request/response shapes are unchanged, and provider permission checks and RLS scoping still decide what is admitted — a scoped turn whose providers contribute nothing still returns `contextUsed: []`. An entry whose section yielded no claims omits the `claims` field. Claim ids are deterministic hashes and states are enums — the field carries no raw text, record ids, or internal source ids. The response exposes metadata only. HTTP errors generated before a kernel response retain their existing shape.

Each kernel response also includes `claims: Array<AthenaClaim>` (AIE-003 Slice 1, 2026-12-02): the evidence-claim set built from the budget-admitted sections — one claim per admitted priced fact, with its evidence sources (provider, source record id, provenance status, fetched date, TTL/expiry) and derived state (`verified` | `unverified` | `stale` | `conflicting`). Since Slice 2 the claim states are rendered into the model input as per-row tags, and since Slice 3 (Truth Protocol gates) they are enforced for the supported assertion forms only: the kernel verifies each draft's amounts, measurements (only when measurement claims are admitted), statuses (closed lifecycle vocabulary, only when status claims are admitted), dates, and named facts (phrases from admitted `fact` claims, only when fact claims are admitted) against the attached claims before returning it — invented or `conflicting` values refuse the draft, `unverified` / `stale` values asserted as certain downgrade it with the qualifier appended — and records the verdict + per-claim ledger on the generation record's provenance. Since Slice 4 (AIE-005, 2026-12-02) the gate also fails closed on source coverage: an asserted value whose matched claim carries zero evidence sources (and, for a derived claim, zero evidence behind every input) re-derives as `unknown` and the draft is refused; the response-time freshness re-check (a `verified` claim whose evidence expired between assembly and response re-derives `stale`; an `unverified` claim stays `unverified` with the expiry in its reason; a derived claim re-derives from its inputs) is proven by controlled-clock tests for verified, unverified, and derived claims. Since the AIE-005 follow-up (2026-12-02) the gate also scans dates (ISO, US slash, and long-form tokens, normalized to the ISO day; subject + field + value binding) and named facts (phrases drawn from the admitted `fact` claims, subject-bound) — an invented date, or a named fact asserted about another subject, refuses the draft. Since the DES-4 leg-2 follow-up (2026-12-11) the tenant's own scoped records are verified-by-record (estimate total/cost amount claims; job scheduled start verifies on documented `org-record` evidence, `subjectAliases` binding), and in contractor chat an invented assertion degrades — its sentence is withheld and named as unverified (`truth_protocol_unverified_withheld`) while admitted content is delivered; refusal stands when nothing admitted survives, in `customer-estimate`, and for conflicting/unknown values. Claim values parse separator-safely (2026-12-11, DES-4 leg-2 residual): in `<subject> — <value>` an ISO date is read as the final component (subject = everything before the last ` — `), while an amount takes the earliest ` — $` boundary whose tail is canonical (empty or ` per <unit>`), so a job title or material name containing the separator — or a custom unit containing one, e.g. `box — $3` — binds to its admitted claim (amount subjects may contain internal newlines); fabricated values for the same subject are still withheld, with tenant org-stamp admission and `customer-estimate` refusal unchanged. No section builds `fact` claims yet (the AIE-006 reviewed registry is the first source). Fuzzy/structural matching remains gated on measured precision from the AIE-031 benchmark. Requests without a draft or successful tool response return `claims: []` alongside `contextUsed: []`. Since AIE-020 (2026-12-02) the claim set is catalogued as contract C013 (`docs/athena/contracts/README.md`) and runtime-validated (`assertValidAthenaClaim` / `assertValidEvidenceSource`, `app/modules/athena-kernel/resultValidation.ts`) — the kernel validates every claim after `buildClaims`, before it reaches the client or the Truth Protocol gate, and validates the plan with `assertValidAthenaPlan` (C004) before any step executes; a malformed claim or plan fails the request closed with a safe validation error instead of shipping an undocumented shape.

A delivered model draft can include optional `draftEvidence: { verified: number; unverified: number; stale: number }`. The counts cover distinct claims matched to assertions in the draft by the Truth Protocol, using their effective states at response time. The field is omitted for refused drafts, drafts with no matched claims, and tool responses. The object contains only counts.

Athena recognizes the chat phrasing “Price check on …” and “What’s … running these days?” as pricing lookups. It uses the named subject to search existing reference and authorized Costbook sources.

A direct request such as “Take the patio line off the estimate” receives the kernel’s existing authorization denial for unsupported changes. The user can manage estimate lines in the estimate workspace.

Direct requests to file or submit a permit receive the same denial. Questions about permit requirements can still use the existing advisory references.

The chat request body accepts `message`, optional `conversationId`, optional
`selectedScope`, optional `idempotencyKey`, and the additive optional A14
`interaction` object. `interaction.channel` is one of `text`, `mobile`, or
`voice`; optional structural metadata includes `platform` (`ios`, `android`,
`web`), `viewportClass` (`compact`, `regular`), and `connectivity` (`online`,
`degraded`, `offline`). Voice requests may also supply `voiceConfirmation` with
`toolId`, `toolVersion`, a 64-character lowercase SHA-256 `inputHash`, and
`confirmed: true`. This proof grants no permission: A4/A6 and the registered
tool metadata remain authoritative.

Voice requests are independently disabled unless `ATHENA_VOICE_ENABLED=true`.
The voice request-scoped registry view only narrows the existing tool surface:
medium/high-risk tools cannot resolve through the voice-only path and remain on
the visual/text approval surface. A low-risk tool with `confirmationPolicy:
never` can continue normally after the existing policy/security checks. A
low-risk tool with contextual/always confirmation performs a no-mutation
confirmation pass unless the supplied proof matches the exact registered tool
id/version and A6 canonical hash of the validated input; changing the payload
invalidates the proof. The A14 HTTP contract accepts text plus safe interaction
metadata only; it does not accept or persist raw audio.

The A14 post-merge correctness repair makes that confirmation pass a
kernel-level `needs_clarification` result before A6/idempotency, so an
unconfirmed no-op is never persisted as a completed action and cannot be
replayed as if execution succeeded. Mobile field context remains
`explicit_only` and is activated only for `mobile`/`voice` interactions; normal
`text` requests do not hydrate it. The assembled bounded context snapshot is
forwarded into downstream tool execution and the model-provider seam without
changing authorization, selected scope, or the public request shape.

Text-channel confirmation gating is dark by default (audit finding 14,
2026-12-27): with `ATHENA_CONFIRMATION_POLICY_ENABLED` unset or not `true`,
chat tool execution keeps the armed no-approval behavior exactly (founder
decision, 2026-12-04) and no request/response shape changes. Only an explicit
`ATHENA_CONFIRMATION_POLICY_ENABLED=true` makes a low-risk tool declaring
`confirmationPolicy: contextual|always` require a verified approval before
execution; the existing approval-required response path then applies. The
flag is not reported by `GET /api/v1/athena/capabilities`.

The optional `idempotencyKey` is a caller-generated, trimmed, non-empty retry key
of at most 200 characters. It is not an approval token and grants no permission.
The controller forwards that stable retry key through the existing kernel seam
to A6, which binds it to the server-derived organization and actor, registered
tool/version, and canonical hash of validated tool input before tool execution.
A completed duplicate with the same actor/org/tool/version/key/input identity
returns the original persisted action result without invoking the tool again;
reusing the same key for different validated input fails closed. The durable
store runs inside the authenticated request-scoped RLS transaction, while the
process-local store remains a test/local fixture.

Approval persistence for Athena remains an internal implementation detail.
Owner/admin operators may query the bounded security-event view at
`GET /api/v1/athena/observability/security-events` when Athena observability is
enabled. The endpoint accepts optional `eventType`, `actorUserId`, `outcome`,
`from`, `to`, and `limit` filters, derives organization scope from the active
session, and returns only the fixed security-event taxonomy. It never returns
raw prompts, model output, secrets, customer payloads, or stack traces.

Before organization-scoped approval list/detail
reads, overdue rows still persisted as `pending` are conditionally and atomically
transitioned to `expired`; the update is scoped to the authenticated organization
and current `pending` status so concurrent terminal changes are preserved. Their
current source-of-truth behavior is documented in
[athena/SECURITY_MODEL.md](athena/SECURITY_MODEL.md).

Costbook workspace routes under `/api/v1/costbook`:

### Costbook catalog query contract

Collection reads use the bounded response envelope below unless a route is an
explicit scalar, detail, nested-composition, or typeahead compatibility route:

```json
{ "items": [], "total": 0, "nextCursor": null }
```

Catalog list parameters are `limit` (default `25`, maximum `100`), opaque
`cursor`, optional server-side `q`, an endpoint-specific allowlisted `sort`,
and `order` (`asc` or `desc`). Invalid cursors, unsupported sort fields, and
limits above the maximum return `400`. Ordering always includes `id` as a
deterministic tie-breaker; totals include all active filters but never the
cursor predicate. Cursor tokens are versioned, opaque, and bound to the
organization, search/filter state, sort field, and direction. Resource-specific
filters are `active`, `divisionId`, `categoryId`, `subcategoryId`,
`componentType`, `isTemplate`, `supplierId`, and `trade` only where the model
supports them. No query parameter supplies an organization id.

`/costbook/cost-items/search` and assembly search remain bounded plain-array
typeahead compatibility routes for Estimate Builder and AI Estimate Assist;
they are not complete catalog reads. When the organization has fewer than 50
matching rows, both searches fill the remainder from the vendored Knowledge
Engine reference dataset (shared reference data, not tenant data): reference
rows carry `source: "knowledge-reference"`, `orgId: null`,
`provenanceStatus: "unverified-legacy"`, and a synthetic `knowledge:` id.
Only cost-item reference rows also carry `referenceUnitCost` (the corpus
total unit cost, or null when the corpus carries no usable price);
assembly reference rows do not carry that field. Reference rows are read-only — they cannot be
edited, deactivated, mapped, or added to an estimate until imported into the
organization Costbook. Blank queries return organization rows only. A bare
text search on the Cost Items / Assemblies catalog pages that matches zero
organization rows returns the reference rows as the page instead (no
subcategory/component-type filter, active view only). Price history exposes independent
`materialChanges` and `estimateSnapshots` catalog pages, each with its own
cursor and total, so unrelated history streams cannot share an ambiguous
cursor.

- `GET /api/v1/costbook/workspace` — requires `costbook.read`; returns the authenticated organization's Costbook workspace foundation status, role-derived Costbook permission flags, and organization-scoped counts for existing divisions, active cost items, labor rates, materials, equipment, and active assemblies. This C001 endpoint is read-only and does not create materials, labor rates, assemblies, pricing calculations, estimate line items, price-history records, or Athena actions.
- `GET /api/v1/costbook/materials` — requires `costbook.read`; returns the catalog page for organization-scoped materials. Search covers name/SKU and `supplierId` is supported as a filter; safe sorts are `name`, `createdAt`, and `updatedAt`.
- `GET /api/v1/costbook/materials/:id` — requires `costbook.read`; returns one material in the authenticated organization or 404 for missing/cross-organization IDs.
- `POST /api/v1/costbook/materials` — requires `costbook.write`; creates one material for the authenticated organization. Accepted strict body fields: `sku`, `name`, `unitOfMeasure`, `unitCost`, `wasteFactorPct`, optional same-organization `supplierId`, and optional classification codes `omniclass23` (free text) and `unspsc` (8-digit commodity code).
- `PATCH /api/v1/costbook/materials/:id` — requires `costbook.write`; updates the same strict field set and records a material price-audit row when `unitCost` changes.
- `GET /api/v1/costbook/labor-rates` — requires `costbook.read`; returns a catalog page with server-side role/description/trade search, `active` and `trade` filters, and safe `role`, `createdAt`, or `updatedAt` sorting.
- `GET /api/v1/costbook/labor-rates/:id` — requires `costbook.read`; returns one labor rate in the authenticated organization or 404 for missing/cross-organization IDs.
- `POST /api/v1/costbook/labor-rates` — requires `costbook.write`; creates one labor rate for the authenticated organization. Accepted strict body fields: `role`, optional `description`, `hourlyCost`, `billRate`, and optional `active`.
- `PATCH /api/v1/costbook/labor-rates/:id` — requires `costbook.write`; updates the same strict field set for the authenticated organization only.
- `DELETE /api/v1/costbook/labor-rates/:id` — requires `costbook.manage`; soft-deactivates the labor-rate row by setting `active` to `false`.
- `GET /api/v1/costbook/cost-items` — requires `costbook.read`; returns a catalog page for all organization-scoped CostItems. Search covers code/name/notes; `active`, `subcategoryId`, and supported component-type filters are server-side. Safe sorts are `code`, `name`, `createdAt`, and `updatedAt`.
- `GET /api/v1/costbook/cost-items/search` — requires `costbook.read`; compatibility search alias under the unified namespace. Fills to 50 results from the vendored Knowledge Engine reference dataset when the organization has fewer matching rows (see the typeahead note above); reference rows are read-only and carry `source: "knowledge-reference"`. S094 short-transaction split (2026-12-24): this route and its `/api/v1/cost-database/cost-items/search` alias mount after `requireAuth` but before `databaseSession` (stored-catalog precedent); the one org-scoped query runs in a short RLS transaction established from the validated actor with the identical session variables, and the reference merge/serialization run after it commits, so concurrent searches no longer serialize on the pooled connection. Request/response contract unchanged.
- `GET /api/v1/costbook/cost-items/:id` — requires `costbook.read`; returns one CostItem in the authenticated organization or 404.
- `GET /api/v1/costbook/cost-items/:id/unit-cost` — requires `costbook.read`; accepts optional positive `quantity` and optional same-organization `regionId` and returns the existing relationship-derived labor/material/equipment unit-cost breakdown plus `priced` (false = no priced component, including subcontractor-only; `totalUnitCost` 0 then means unpriced, never a $0 price), D1/D2 `priceFreshness`, and `priceAsOf`. Estimate/change-order catalog adds refuse unpriced sources with 400 (DATA-1, 2027-01-01).
- `POST /api/v1/costbook/cost-items` — requires `costbook.write`; creates a CostItem for the authenticated organization. Strict required body fields: `subcategoryId`, `code`, `name`, `unitOfMeasure`. Optional fields: `productionRate`, `laborRateId`, `materialId`, `equipmentId`, `subcontractorId`, `notes`.
- `PATCH /api/v1/costbook/cost-items/:id` — requires `costbook.write`; supports partial edits without re-parenting `subcategoryId`. Nullable `productionRate`, `laborRateId`, `materialId`, `equipmentId`, and `subcontractorId` can be explicitly cleared. A PATCH containing `isActive` additionally requires `costbook.manage`.
- `DELETE /api/v1/costbook/cost-items/:id` — requires `costbook.manage`; soft-deactivates the CostItem to preserve historical Estimate references.
- `GET /api/v1/costbook/codes/jurisdiction?projectId=…` — requires `costbook.read`; resolves the governing jurisdictions for a project's site from reviewed records and fails closed to `needs_verification` when a required fact is missing, stale, or ambiguous. Optional caller-supplied verified site facts: `state`, `county`, `city`, `parcelId`, `incorporated`, `zoningDistrict`, `signCategory`, `nearStateRoad`, `crossesRoadEdge`, `rightOfWayBoundaryVerified`, `signDetailsVerified`, `electricalConnectionVerified`, `workType`. Until TODO 2's jurisdiction records land, the record store is empty and every project resolves to `needs_verification`; the matcher never infers a setback, footing size, wiring method, or permit fee.
- `GET /api/v1/costbook/codes/estimates/:estimateId/hints` — requires `costbook.read`; returns the read-only Estimate Scope/Review hints payload: the saved estimate total echoed verbatim, `financialEffect: "none"`, the jurisdiction resolution, the project's job assessments, hint lines, open questions, citations, and the research-only disclaimer. Hints never change estimated cost.
- `GET /api/v1/costbook/codes/assessments?projectId=…` or `?estimateId=…` (exactly one) — requires `costbook.read`; lists tenant-scoped job assessments newest first.
- `POST /api/v1/costbook/codes/assessments` — requires `costbook.write`; creates one job assessment for the authenticated organization (201). Strict body: `projectId`, optional `estimateId`, `workType`, optional `status` (`needs_review` | `in_review` | `needs_verification`), `citations` (max 20 `{source_id, rationale}`), `unknowns` (max 20). Owner approval cannot be set at creation.
- `POST /api/v1/costbook/codes/assessments/:id/sign-off` — owner/admin only; marks the assessment `owner_approved` with actor and timestamp, and refuses a second approval with 409.

CostItem writes never accept a caller-controlled organization id. Before create/update, the service validates the referenced Subcategory and any supplied LaborRate, Material, Equipment, or Subcontractor against the authenticated organization. The legacy `/api/v1/cost-database/cost-items/*` compatibility endpoints were removed in the Dec 27, 2026 backend-deletions audit (only the search alias remains; see below), so these checks now back the canonical Costbook routes only. Existing forced RLS remains database-level defense in depth.

Costbook material DTO:

```json
{
  "id": "uuid",
  "organizationId": "uuid",
  "sku": "CONC-4000",
  "name": "Ready Mix Concrete",
  "unitOfMeasure": "CY",
  "unitCost": 150,
  "wasteFactorPct": 5,
  "supplierId": null,
  "supplierName": null,
  "lastPriceUpdate": "2026-08-11T00:00:00.000Z",
  "isActive": true,
  "createdAt": "2026-08-10T00:00:00.000Z",
  "updatedAt": "2026-08-11T00:00:00.000Z"
}
```

C002 uses the existing `materials` table and its forced-RLS tenant policy; migration `20260811130000_restrict_costbook_material_writes` tightens material and material-price-audit writes to the owner/admin Costbook boundary. Material `unitCost` input rejects null, blank, and out-of-precision values before writes reach the database. Supplier price update approve/reject operations that mutate materials or audit rows require `costbook.manage` so the controller contract matches the forced-RLS write policy. C002 does not add labor, equipment, assemblies, pricing calculations, estimate integration, supplier sync automation, Athena recommendations, or autonomous writes.

A later follow-up (migration `20260912120000_add_material_active_state`) adds an `is_active` column to `materials`, matching the C005 Division/Category/Subcategory and existing CostItem/LaborRate soft-delete pattern: `GET /api/v1/costbook/materials` accepts an `active` filter (`true`/`false`), a PATCH that changes `isActive` additionally requires `costbook.manage` (matching the hierarchy activation boundary), and `DELETE /api/v1/costbook/materials/:id` requires `costbook.manage` and soft-deactivates the material (sets `isActive: false`) rather than deleting the row, preserving historical CostItem/Estimate references. `materials_write_policy` already restricted every material write to the `costbook.manage` boundary, so no RLS policy changed.

Costbook labor-rate DTO:

```json
{
  "id": "uuid",
  "organizationId": "uuid",
  "role": "Lead Carpenter",
  "description": "Finish trim labor",
  "hourlyCost": 45.25,
  "billRate": 88.5,
  "active": true,
  "createdAt": "2026-08-11T00:00:00.000Z",
  "updatedAt": "2026-08-11T00:00:00.000Z"
}
```

C003 extends the existing `labor_rates` table in place and keeps the older
`trade`/`base_hourly_rate` compatibility columns for legacy code paths. The
new Costbook layer treats `role`, optional `description`, `hourlyCost`,
`billRate`, and `active` as the foundational labor-rate fields. Input rejects
blank roles, blank/null numeric values, negative numeric values, and values
outside the `numeric(10,2)` precision before writes reach the database.

The legacy duplicate route groups `/api/v1/materials/*`,
`/api/v1/labor-rates/*`, `/api/v1/equipment/*`, and `/api/v1/suppliers/*`
were removed in the Dec 27, 2026 backend-deletions audit after a
zero-caller verification across web, api, tests, and open drafts; the
canonical `/api/v1/costbook/*` routes above are the only HTTP surface for
these catalogs. The one legacy alias kept is
`GET /api/v1/cost-database/cost-items/search` (estimate builder / AI
estimate assist caller), plus the caller-backed `/api/v1/assemblies/*`
subset (search, starter-catalog + install, list/create, unit-cost, items
read/add); their caller-less duplicates were removed in the same audit.

C005 hierarchy routes under `/api/v1/costbook`:

- `GET /api/v1/costbook/divisions` — requires `costbook.read`; returns organization-scoped Division DTOs, active rows first.
- `GET /api/v1/costbook/divisions/:id` — requires `costbook.read`; 404 for missing/cross-organization IDs.
- `POST /api/v1/costbook/divisions` — requires `costbook.write`; strict body: `code`, `name`, optional `sortOrder`.
- `PATCH /api/v1/costbook/divisions/:id` — requires `costbook.write` for ordinary fields; a PATCH carrying `isActive` additionally requires `costbook.manage`.
- `DELETE /api/v1/costbook/divisions/:id` — requires `costbook.manage`; soft-deactivates by setting `isActive` to `false`.
- `GET /api/v1/costbook/categories?divisionId=` — requires `costbook.read`; optional `divisionId` filter, organization-scoped through the parent Division.
- `GET /api/v1/costbook/categories/:id` — requires `costbook.read`; 404 for missing/cross-organization IDs.
- `POST /api/v1/costbook/categories` — requires `costbook.write`; strict body: `divisionId`, `code`, `name`, optional `sortOrder`. Rejects a `divisionId` that does not belong to the authenticated organization.
- `PATCH /api/v1/costbook/categories/:id` — requires `costbook.write` for ordinary fields; `divisionId` is not re-parentable through update and `isActive` additionally requires `costbook.manage`.
- `DELETE /api/v1/costbook/categories/:id` — requires `costbook.manage`; soft-deactivates by setting `isActive` to `false`.
- `GET /api/v1/costbook/subcategories?categoryId=` — requires `costbook.read`; optional `categoryId` filter, organization-scoped through Category → Division.
- `GET /api/v1/costbook/subcategories/:id` — requires `costbook.read`; 404 for missing/cross-organization IDs.
- `POST /api/v1/costbook/subcategories` — requires `costbook.write`; strict body: `categoryId`, `code`, `name`, optional `sortOrder`. Rejects a `categoryId` that does not belong to the authenticated organization.
- `PATCH /api/v1/costbook/subcategories/:id` — requires `costbook.write` for ordinary fields; `categoryId` is not re-parentable through update and `isActive` additionally requires `costbook.manage`.
- `DELETE /api/v1/costbook/subcategories/:id` — requires `costbook.manage`; soft-deactivates by setting `isActive` to `false`.

Costbook division DTO:

```json
{
  "id": "uuid",
  "organizationId": "uuid",
  "code": "ELEC",
  "name": "Electrical",
  "sortOrder": 0,
  "isActive": true,
  "createdAt": "2026-08-12T00:00:00.000Z"
}
```

Category and Subcategory DTOs are the same shape, replacing `organizationId`-only with `divisionId`/`organizationId` (Category) or `categoryId`/`organizationId` (Subcategory); `organizationId` on both is derived through the parent join, not a stored column.

C005 reuses the existing `divisions`/`categories`/`subcategories` tables (no new models) and adds an `isActive` column to all three via migration `20260812120000_add_costbook_hierarchy_foundation` — previously only `CostItem` had a soft-delete flag in this hierarchy. That migration also tightens `divisions_write_policy`/`categories_write_policy`/`subcategories_write_policy` from the generic app-wide write boundary (which also granted the legacy `estimator` role) to the same `current_app_can_manage_costbook()` boundary C002/C003 already use, so legacy `estimator` loses direct database write access to these three tables. The legacy `/api/v1/cost-database/{divisions,categories,subcategories}` list+create routes were removed in the Dec 27, 2026 backend-deletions audit; the canonical hierarchy routes above are the only HTTP surface. C005 does not add pricing calculations, a first-class assembly builder, supplier synchronization, or Athena recommendation behavior.

Stage 6 research-candidate review queue under `/api/v1/costbook` (see [architecture/COSTBOOK_RESEARCH_INGESTION_DESIGN.md](architecture/COSTBOOK_RESEARCH_INGESTION_DESIGN.md)):

- `GET /api/v1/costbook/candidates` — requires `costbook.read`; catalog page of the authenticated organization's research candidates, with an optional `reviewStatus` filter and safe `createdAt`/`updatedAt`/`reviewStatus` sorts.
- `GET /api/v1/costbook/candidates/:id` — requires `costbook.read`; one candidate in the authenticated organization or 404 for missing/cross-organization IDs.
- `POST /api/v1/costbook/candidates` — requires `costbook.write`; creates a candidate for the authenticated organization, re-validated through the Stage 5 `costbookResearchCandidateSchema` contract. The request body cannot set `reviewStatus`, `reviewedBy`, `reviewedAt`, or any promotion field — every candidate is created in the `candidate` review state, and the creator's `createdByUserId` is always the authenticated caller's own user id.
- `POST /api/v1/costbook/candidates/:id/review` — requires `costbook.manage` (mirrors supplier-integration's approve/reject boundary); strict body `{ decision: "approved" | "rejected", reviewNotes? }`. `reviewedByUserId` is always `auth.userId`, never a caller-supplied string, so a synthetic reviewer identity (`"AI"`, `"system"`, etc.) can never be recorded. Fails with 409 if the candidate is not currently `candidate`/`needs-review`, or if a concurrent reviewer claims it first.
- `POST /api/v1/costbook/candidates/:id/promote` — requires `costbook.manage`; the only path that may copy a candidate's fields into a real `CostItem`. Re-validates `isEligibleForCostbookPromotion()` against the persisted row (never trusting `reviewStatus` alone), requires an existing Subcategory in the organization matching the candidate's `category` (422 if none exists — promotion never creates hierarchy on the candidate's behalf), rejects equipment-only evidence without a positive labor-hours/production-rate basis before creating any component rows, and is serialized per-candidate by a Postgres advisory lock so a repeated call cannot create a second `CostItem`. Returns 409 for an unreviewed, rejected, or already-promoted candidate. Review and promotion both append an immutable `ActivityEvent` (`entityType: "costbook_research_candidate"`, `eventType: "costbook.candidate.approved" | ".rejected" | ".promoted"`) inside the same transaction, recording the reviewer, decision, provenance, and the Cost Item the candidate became.
- `GET /api/v1/costbook/candidates/summary` — requires `costbook.read`; real counts for the authenticated organization only (`pendingReview`, `approved`, `awaitingPromotion`, `promoted`, `rejected`, plus provenance-state totals). Never a projection: an empty queue returns zeroes.
- `GET /api/v1/costbook/candidates/corpus-report` — requires `costbook.read`; deterministic classification of the shared read-only Knowledge Engine corpus (`totalItems`, `documented`, `unverifiedLegacy`, `placeholder`, `candidateReady`, `blocked`, and per-reason block counts) plus a plain-language `interpretation`. Reads static files, not tenant data, so it is identical for every organization. The counts are produced by the same normalizer the ingestion route uses, so the report can never claim an item is candidate-ready that ingestion would reject.
- `GET /api/v1/costbook/candidates/:id/match` — requires `costbook.read`; read-only duplicate analysis of one candidate against the authenticated organization's own catalog through the canonical `CostDatabaseService` search and unit-cost calculation. Returns `new-candidate`, `probable-match`, `ambiguous-match`, or `conflict` with signed price deltas. An ambiguous match never names a best match, so name similarity alone can never steer an overwrite. Mutates nothing.
- `POST /api/v1/costbook/candidates/from-knowledge` — requires `costbook.write`; strict body `{ knowledgeItemId }`. Normalizes one Knowledge Engine corpus item into a candidate through the Stage 2/3 normalizer and persists it in the `candidate` review state, exactly like a hand-submitted candidate. Fails closed with 422 listing the missing evidence (`missing-source`, `missing-source-date`, `missing-retrieved-at`, `missing-confidence`, `unverified-provenance`, `placeholder-pricing`, unsupported unit, unusable cost) when the corpus item cannot support a traceable candidate, and 404 for an unknown item id. Ingestion can never approve or promote.

Governed Codes & Permits source/review pipeline under `/api/v1/costbook` (issue #946, TODO 3; see [architecture/COSTBOOK_CODES_INGESTION.md](architecture/COSTBOOK_CODES_INGESTION.md)). Depends on TODO 2's `codes_source` / `codes_source_history` tables — merge TODO 2 first. The reference tables are global-read (no `org_id`); every write goes through the ingestion service under a transaction-local `app.codes_ingestion` RLS flag. There is no background fetch, scraper, or cron: each ingest fetches exactly one allowlisted official URL on an explicit human call.

- `POST /api/v1/costbook/codes/sources/ingest` — requires `costbook.manage`; strict body `{ jurisdictionId, authorityId, codeFamily, section?, citation, title, sourceUrl, licenseNote?, publishedDate?, amendedDate?, effectiveDate?, expiryDate? }` (dates are `YYYY-MM-DD`, NULL unless the source itself states them — never guessed). Fetches the URL only if its host is allowlisted (`vigocounty.in.gov`, `in.gov` including subdomains; https only, no credentials, no IP literal, no non-443 port), hashes the exact bytes (sha256), and versions the row: unchanged content is an idempotent no-op, changed content creates a new `research` version (`v<n>`) and supersedes the old head. Returns `{ outcome: "created" | "unchanged", source, sourceHash, fetchedBytes }`. Fetched bytes are never stored, parsed, or logged.
- `GET /api/v1/costbook/codes/sources` — requires `costbook.read`; all versions with `warnings` (`expired` | `superseded` | `superseded_by_newer_version`) and `hasNewerVersion` per row; optional `status` filter and `limit` (default 25, max 100). `Cache-Control: private, no-store`.
- `GET /api/v1/costbook/codes/sources/review-queue` — requires `costbook.read`; pending `research` heads only (a stale non-head research row stays in the full list with its warning, not in the queue).
- `GET /api/v1/costbook/codes/sources/:id` — requires `costbook.read`; one version with warnings, or 404.
- `POST /api/v1/costbook/codes/sources/:id/approve` — requires `costbook.manage`; `research` → `reviewed` on the current head only. `reviewedBy` is always `auth.userId`, never a caller-supplied string. Optional `reviewNotes` are recorded in the audit event only. Fails with 409 if already reviewed or superseded by a newer version.
- `POST /api/v1/costbook/codes/sources/:id/reject` — requires `costbook.manage`; `research` → `superseded` on the current head only; strict body `{ reason, reviewNotes? }` with `reason` required. The reason lives in the `ActivityEvent` audit metadata (the TODO 2 contract has no reason column). Approve/reject both append a `codes_source_history` entry and an immutable `ActivityEvent` (`entityType: "codes_source"`, `eventType: "costbook.codes_source.approved" | ".rejected" | ".ingested"`) inside the same transaction.

Candidate DTO (fields mirror the Stage 5 contract plus review/promotion linkage):

```json
{
  "id": "uuid",
  "orgId": "uuid",
  "trade": "Roofing",
  "category": "Roofing",
  "itemName": "30-Year Architectural Shingle Installation",
  "unitOfMeasure": "SQ",
  "materialCostTypical": 95,
  "sourceName": "Manufacturer published price sheet",
  "sourceUrl": "https://example.com/pricing/asphalt-shingles",
  "sourceDate": "2026-08-01",
  "retrievedAt": "2026-09-08T00:00:00.000Z",
  "regionalBasis": "US national average",
  "confidence": "medium",
  "provenanceStatus": "unverified-legacy",
  "reviewStatus": "candidate",
  "reviewedByUserId": null,
  "reviewedAt": null,
  "promotedAt": null,
  "promotedByUserId": null,
  "promotedCostItemId": null,
  "createdAt": "2026-09-08T00:00:00.000Z",
  "updatedAt": "2026-09-08T00:00:00.000Z"
}
```

Promotion writes exclusively through existing Costbook services — `CostbookService.createMaterial`/`createLaborRate`/`createEquipment` for any evidenced cost components, then `CostDatabaseService.create` for the `CostItem` itself, tagged with an auditable `notes` string referencing the source candidate. No parallel pricing store is introduced, no existing production `CostItem`/`Material`/`LaborRate`/`Equipment` row is modified, and no Knowledge Engine export data changes. Stage 7 (regenerating the Knowledge Engine corpus from governed Costbook data) is not implemented by this endpoint set.

Settings asset storage metadata routes under `/api/v1/settings`:

- `GET /api/v1/settings/assets/:assetKey` — any authenticated org member; returns the current storage bucket/path/content-type/size for one of `logoUrl`/`darkLogoUrl`/`iconUrl`/`watermarkUrl`, or 404 if nothing has been uploaded for that slot
- `GET /api/v1/settings` advertises `writeContractVersion: 3` when the API accepts a true partial write (changed keys only, Lane F). Version 2 already shipped meaning the complete draft minus the nine dormant Athena keys, so partial writes negotiate as v3: a web client talking to an independently rolled-back v2 API keeps sending the complete-minus-legacy shape instead of a payload that API would reject.
- `PATCH /api/v1/settings` is a true partial update (Lane F, 2026-12-27): any non-empty subset of keys is accepted, only present keys are written (organization columns and BrandProfile fields included), and omitted keys keep stored values — including the nine [legacy Athena keys](modules/settings-and-operations.md#legacy-athena-write-compatibility-asc-003) and values for controls removed from the Settings UI. A present `companyName` must be non-empty. Existing full-draft clients stay compatible. Authorization and the response contract stay compatible.
- `POST /api/v1/settings/assets` — requires `team.manage`/`company.manage`/`settings.manage` (same gate as `PATCH /api/v1/settings`); accepts only the private `project-files` bucket, the authenticated organization's generated brand-asset path, a supported raster image content type, and a size up to 4 MiB; persists new storage metadata and returns the previous record (if any) so the caller can delete the superseded storage object (Audit Step 5: the web proxy/delete paths re-pin that record's bucket/path before service-role use. Project-file metadata create likewise requires the generated `<projectId>/<uuid>-<name>` storagePath for that project plus its matching `project-files` object URL; arbitrary or cross-project locations are `400`.)
- `DELETE /api/v1/settings/assets/:assetKey` — same permission gate; deletes the metadata record and returns it (if any) for the caller to delete the underlying storage object

These endpoints never touch Supabase Storage themselves — they only read/write the application's own `settings_asset_uploads` table. The web app's server-only service_role Supabase client (never the anon/publishable key) performs the actual Storage upload/download/delete, calling these endpoints before and after to keep metadata and storage bytes consistent. See [modules/settings-and-operations.md](modules/settings-and-operations.md).

S015's Settings compatibility adapter preserves the existing `GET`/`PATCH
/api/v1/settings` shape while resolving mapped branding fields from the
organization's canonical `BrandProfile` first. Legacy Settings JSON and
organization-shell values are used only for missing canonical fields, and
legacy-only values are adopted lazily inside the existing request-scoped
transaction. PATCH preserves unrelated Settings JSON keys and synchronizes the
mapped canonical profile fields without changing the existing permission,
organization-context, or forced-RLS boundary. This behavior is on the S015
implementation branch until its implementation and completion-evidence PRs
merge.

In-app project messaging routes (dark behind `PROJECT_MESSAGING_ENABLED`; every endpoint 404s while off, local unpushed prep 2026-12-26):

- `GET /api/v1/projects/:id/messages` — staff thread read (`crm.read`); stamps customer messages read; returns `{ messages, unreadCount, truncated }`, newest 100 oldest-first
- `POST /api/v1/projects/:id/messages` — staff send (`crm.write`, `{ body }` 1–2000 chars); 409 when no customer is linked; no email/SMS dispatch

Project task routes under `/api/v1/projects`:

- `GET /api/v1/projects/tasks`
- `GET /api/v1/projects/:id/tasks`
- `POST /api/v1/projects/:id/tasks`
- `PATCH /api/v1/projects/:id/tasks/:taskId`
- `PATCH /api/v1/projects/:id/tasks/:taskId/status`
- `DELETE /api/v1/projects/:id/tasks/:taskId`

`GET /api/v1/projects/tasks` is the org-scoped task feed used by the owner dashboard. It requires `crm.read`, stays inside the existing bearer-auth + membership + request-scoped DB session stack, and returns task rows with project, customer, and optional job context. Query parameters:

- `limit` — optional integer, `1..50`, default service cap `24`
- `includeCompleted` — optional boolean string (`true` or `false`); when omitted, completed tasks are excluded
- `dueFrom` / `dueTo` — optional ISO datetimes bounding an inclusive due-date window (#1396); undated tasks never match a bounded window. The Dispatch week calendar uses this to fetch tasks due inside the visible week without the bounded "next N open tasks" feed crowding them out.

`PATCH /api/v1/projects/:id/tasks/:taskId/status` is the status-only guarded route used by Today. It requires exactly `status` and `expectedUpdatedAt`, rejects unrelated fields, and reuses the same permissions, scoped mutation and transactional audit path. An older backend without this route returns 404 without a write; the client never falls back to an unguarded endpoint.

`PATCH /api/v1/projects/:id/tasks/:taskId` accepts optional `expectedUpdatedAt` (ISO UTC datetime) for optimistic concurrency. Today sends the source task's `updatedAt` with status-only changes. The server compares the revision in the atomic update predicate and returns HTTP 409 if the task changed, including a race after the initial read. No task/activity change commits for a rejected save. Updates advance the revision even within the same millisecond. Existing callers that omit the revision retain their previous behavior; guarded saves do not broaden `crm.write`, organization membership or forced RLS. Refresh the source before retrying a conflict.

For nested task mutations, the route parent is authoritative: `PATCH` and `DELETE /api/v1/projects/:id/tasks/:taskId` reject a task whose stored `projectId` does not match `:id` before mutation or activity writes. When `PATCH` changes `jobId`, the replacement job must be active, belong to the authenticated organization, and belong to that same project; a cross-project job is rejected before the task update.

Site-visit routes under `/api/v1/projects`:

- `GET /api/v1/projects/site-visits` is the org-scoped scheduled-visits feed for calendar surfaces (#1401), analogous to the org task feed. It requires `crm.read`, stays inside the existing bearer-auth + membership + request-scoped DB session stack, and returns only visits with a `scheduledAt` (arrival actuals are never presented as appointments), ordered by `scheduledAt`, with project/customer and optional job context. Query parameters: `limit` — optional integer `1..100`, default `100`; `scheduledFrom` / `scheduledTo` — optional ISO datetimes bounding an inclusive scheduled-time window (an inverted window is a 400). Captured visits keep their scheduled slot and carry `capturedAt` so clients can label them. The Dispatch week calendar queries the visible week with the range instants and an inclusive end boundary, matching jobs.
- `POST /api/v1/projects/:id/site-visits` accepts optional `scheduledAt` (ISO UTC datetime) alongside the existing capture fields. A `scheduledAt` with no explicit completion and no arrival/departure, transcript, or measurements creates a schedule-only visit (`capturedAt` null): it records `site_visit.scheduled`, does not advance the lead or set job type, and does not fabricate intake analysis. Capture evidence keeps the existing intake behavior.
- `PATCH /api/v1/projects/:id/site-visits/:siteVisitId` accepts `scheduledAt` as an ISO UTC datetime to reschedule or `null` to clear it, and `complete: true` for an explicit Finish Visit submission — notes/photos only completes the visit (server stamps `capturedAt`, runs intake, advances the lead, emits the captured milestone) even before the scheduled time. Without `complete` or capture evidence, prep-notes edits and reschedules leave the visit pending, including after its scheduled time passes; completion is persisted state, never inferred from the clock. The visit must belong to both the route Project and authenticated organization. Schedule-only updates do not replace intake analysis, and proposal draft context reads only captured visits (`capturedAt` not null). Arrival/departure, when both present, must be ordered.
- The web scheduling actions interpret `datetime-local` values as organization-timezone wall time, reject impossible or DST-gap values without mutating the entered year/date, and require scheduled visits to be in the future.

Project lifecycle behavior:

- `GET /api/v1/projects`, `GET /api/v1/projects/:id`, and `PATCH /api/v1/projects/:id/status` return canonical project statuses: `lead`, `estimating`, `awarded`, `active`, `on_hold`, `completed`, or `archived`.
- Historical persisted aliases remain normalized on read for compatibility. Proposal-driven Project side effects persist canonical values only: draft creation/duplication/decline, send, and resend use `estimating`; acceptance uses `awarded`.
- `PATCH /api/v1/projects/:id/status` accepts only canonical values and enforces the shared Project transition contract; organization scope comes from authenticated request context.
- Lead qualification (local unpushed slice, 2026-12-26): Project create/update accept optional `budgetAmount` (non-negative number; explicit `null` on update clears), `timeline`, and `source` labels; project DTOs return `budgetAmount` as a number-or-null and `qualifiedAt` as ISO-or-null. `POST /api/v1/projects/:id/qualify` requires `crm.write`, accepts the same optional facts, server-stamps `qualifiedAt` on first qualification (idempotent afterwards, original stamp kept, no duplicate activity), leaves `status` untouched, refuses non-lead/estimating projects with 409, and records `project.lead_qualified`. `POST /api/v1/estimates` create responses additionally carry `leadContext` (budget/timeline/source/qualifiedAt/scope/jobType/siteAddress plus latest captured Site Visit notes/measurements/missing-info/questions/confidence) as estimator context only. Customer-portal project payloads exclude all four lead fields.

`POST /api/v1/proposals/:id/send` retains its existing request/response shape. Under A12.1, the `ProposalSent` canonical event must persist in the same database transaction as the `draft -> sent` mutation; failure of required event persistence rolls that mutation back. Subscriber delivery remains asynchronous and is not part of the HTTP transaction contract. Send and resend both require a linked customer with an email address on the project: with no customer linked, or a customer with a blank email, both return 409 before any state change, delivery event, or project update, so a proposal can never read Sent to nobody. See [modules/proposals.md](modules/proposals.md). Real email send (Lane 1, 2026-12-23): invoice send, proposal send, and proposal resend queue customer email through the S074 durable outbox (`invoice_sent` / `proposal_sent` kinds, migration `20261224010000_add_document_email_outbox_kinds`), atomic with the status transition in the request transaction. Send refuses 409 with no linked customer email and 503 when email delivery is not configured, before any mutation — no in-app-only fallback. Invoice totals render cent-exact; proposal totals whole dollars from the verified send-gate snapshot with D2 labels verbatim. No portal link or PDF attachment rides the email. Delivery events record `deliveryChannel: "email"` with the outbox id. See (modules/resend-delivery.md)(modules/resend-delivery.md). and [athena/roadmap/A12.1-transactional-event-reliability-plan.md](athena/roadmap/A12.1-transactional-event-reliability-plan.md).

Proposal lifecycle responses use canonical `declined`. Proposal creation from a finalized Estimate persists the Estimate's already-calculated `totalPrice` as `Proposal.finalPrice` when no explicit proposal price is supplied. Draft estimates remain unpriced; explicit `priceLow`/`priceHigh` ranges are preserved without deriving a contradictory fixed price. `POST /api/v1/proposals/:id/reject` remains the compatibility route name, but a successful transition from `sent` or `viewed` persists `declined`, records `proposal.declined`, and moves a pre-award related Project to canonical `estimating` (an awarded/active/completed/archived project is never reset; Lane B, Dec 26 2026). Proposal and estimate money/percent fields are finite and column-bounded (proposal money Decimal(14,2) with `priceLow <= priceHigh` on merged values; estimate quantity/unitCost/percents per `docs/modules/estimating.md`); invalid values return 400 before any write. Historical stored `rejected` values remain readable and normalize to `declined`; no organization or permission boundary changes.

Proposal view, accept, and decline mutations remain protected by the existing
authenticated organization context and `documents.manage` permission. Their
transition writes are organization-scoped conditional updates: a stale or
competing request receives a conflict response and cannot emit duplicate
delivery/activity events or overwrite a terminal result. The portal continues
to pass the server-side session bearer token; no organization identifier from
the client is trusted for tenancy.

PR #276 (S010, merged 2026-08-23 as `fcbf1fff342053d854ad73667c54a5e44c1bbfb6`) normalizes Contract lifecycle responses under `/api/v1/contracts/*` to canonical `sent` in place of stored `pending_signature`. The `contracts.status` check constraint, its default, and the `sign()`/`void()` transition guards are unchanged and still operate on raw `pending_signature`; only the DTO the API returns is normalized. No route, schema, or permission change.

S020's implementation lane now makes sign and void transitions status-conditional
and organization-scoped so a stale concurrent request fails closed before its
contract event is recorded. Repeated voiding is rejected; route shape and
authenticated `documents.manage` authorization are unchanged.

Staff contract signing (`POST /api/v1/contracts/:id/sign`, audit finding 5,
Dec 27 2026) is governed in-person signing: the body must carry the
customer's typed `signerName`, a valid drawn `signatureDataUrl`, and
`customerPresentAttested: true` — the staff actor attesting the customer was
present and signed on the staff device. Staff IP/user-agent are no longer
accepted or recorded as the signer's; the `contract.signed` event records
`source: "staff_recorded_in_person"` with the attestation and attesting
user. Remote signing stays on the customer-portal route.
`POST /api/v1/contracts/:id/void` requires `{ reason }` (3-500 characters),
recorded as `voidReason` in the `contract.voided` event.

Document PDF responses for proposals, invoices, and contracts retain their
existing authenticated routes, content type, and organization checks while
resolving presentation from the canonical Brand Studio profile and
BrandDocumentSettings for the server-derived organization. Company identity,
contact details, safe colors, and configured trust-signal visibility are
presentation inputs only; caller-supplied company names cannot override
persisted organization branding when authenticated context is available.
Download filenames in the `Content-Disposition` header are sanitized to
printable ASCII (`sanitizeDownloadFilename`): project names containing
non-Latin-1 characters (for example an em-dash) previously made Node reject
the header value after rendering and surface as a 500; the rendered PDF,
routes, and permissions are unchanged.

## Costbook continuation API additions

PR #216 extends the existing Costbook namespace without adding parallel domain systems: `/api/v1/costbook/assemblies` exposes the existing Assembly model and composition service; `POST /api/v1/costbook/pricing/preview` is calculation-only and reuses Estimate pricing formulas; `GET /api/v1/costbook/pricing/resolve` is the read-only canonical-price trust contract added by the 2026-10-02 data foundation; and `GET /api/v1/costbook/price-history` returns tenant-scoped `MaterialPriceAudit` changes separately from persisted Estimate pricing snapshots. Supplier feed transport remains under the existing supplier-integration surface, accepts endpoints only from trusted server configuration, and enqueues review proposals rather than mutating Material prices automatically. PR #684 originally added a sandbox-only ABC Supply feed adapter (`app/modules/supplier-integration/abcSupply.ts`), including refresh-token auth and batched `purpose=estimating` line mapping. **That legacy scheduled ABC integration has since been superseded:** `fetchDefaultSupplierFeed` now rejects the designated `ABC_SUPPLY_SANDBOX_SUPPLIER_ID` background target with a terminal, non-retryable `abc_user_present_required` failure before reading Vault or calling ABC. It does not fall back to a generic endpoint. Other supplier jobs keep their review-first flow. User-initiated sandbox account discovery/selected quote endpoints remain explicitly authenticated, tenant-scoped and read-only, using durable Vault token rotation with a 15-second timeout; no estimate or Material cost is updated. These changes preserve the existing `costbook.read` / `costbook.write` / `costbook.manage` split.

`GET /api/v1/costbook/assemblies/starter-catalog` requires `costbook.read` and returns `{ catalogVersion, coverage, items }`. The web Assembly starter browser derives combined NAHB/CSI/trade/unit facets locally from this full **static starter payload**, using tenant-scoped active Assembly codes for the installed/not-installed facet. This does not filter a bounded DB page or add a new API write path. Recipes include NAHB work groups, CSI codes, measurement bases, review/version metadata, and component slots with `compatibleUnits` and `allowedCostItemKinds`; `coverage` is derived from those recipes. The response contains no prices. `POST /api/v1/costbook/assemblies/starter-catalog/install` requires `costbook.write`; its strict body contains `templateId` and a `componentMappings` array of `{ componentKey, costItemId }`. Every required slot and every distinct Cost Item must appear exactly once. Each Cost Item must be active, owned by the authenticated organization, and compatible with the slot's unit and kind. The route atomically creates an ordinary tenant-scoped reusable Assembly and AssemblyItem set by joining the active request transaction or opening a direct-service transaction. Duplicate assembly codes return `409`; missing, unknown, or duplicate mappings return `400`; unavailable or cross-tenant Cost Items return `404`; incompatible unit/type mappings return `422`. The install body also accepts two optional override fields (DEV-17 S10): `wasteOverridePct` (absolute percentage, 0–100) and `productionRateFactor` (dimensionless multiplier, greater than 0 and at most 10). They are stored on the installed Assembly (nullable; omitted means the recipe defaults) and applied at pricing time through the existing unit-cost resolver — the waste override replaces each mapped Material's own `wasteFactorPct` on material legs, the production factor multiplies each mapped CostItem's `productionRate` on labor/equipment legs — while stored item quantities stay the recipe quantities and a child assembly resolves with its own overrides. The Assembly DTO exposes `wasteOverridePct` and `productionRateFactor` (numbers or `null`); the Assembly PATCH endpoint accepts the same two fields (number sets, `null` clears). No price is embedded by either field.

Catalog installs accept optional `expectedRecipeVersion`; a mismatch returns
`409` with instructions to refresh the reviewed recipe. The Assembly DTO adds
`installedRecipeId`, `installedRecipeVersion`, `installedAt`,
`currentRecipeVersion`, and `updateAvailable`.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:40192a2388301b981d7831d0ff2e6627466424e2d5be2020f74084dbc050e655 -->

**Rollout order (PR #1091):** apply migration
`20261125150000_version_installed_assembly_recipes`, deploy the backend, then
deploy the web. Both web install entry points send `expectedRecipeVersion`.
The backend immediately before PR #1091 uses a strict request schema and
rejects the new field with `400`. The new backend accepts requests without the
field for compatibility, so those callers do not get the version check.
On staging, verify both web install entry points forward the field and that
a current version returns `201` and a stale version returns `409` without
creating an Assembly or its items. See the
[post-merge risks](architecture/ASSEMBLY_CATALOG_IMPLEMENTATION.md#post-merge-follow-up-risks-pr-1091)
for the migration and client compatibility checks.

<!-- /coderabbit-ai-generated:v1 -->

- `GET /api/v1/costbook/assemblies/:id/recipe-upgrade` (`costbook.read`) returns
  the installed and current versions, structure and mapping diff, blockers,
  review token, and upgrade history for the tenant's installed assembly.
- `POST /api/v1/costbook/assemblies/:id/recipe-upgrade` (`costbook.write`) takes
  `{ reviewToken, componentMappings }` for one assembly. Submit mappings only
  for new or broken slots. The server preserves compatible mappings and
  validates every replacement against the active tenant's Costbook. A stale
  review or blocked upgrade returns `409`, invalid replacement mappings return
  `422`, and unavailable or cross-tenant assemblies return `404`. Success
  updates the template and appends history in one transaction.
- The same routes are available under `/api/v1/assemblies`.


The S027 catalog continuation applies the same page envelope and opaque
keyset-cursor contract to materials, labor rates, equipment, hierarchy,
CostItems, assemblies, assembly templates, supplier review queues, and the two
price-history streams. Search and useful filters execute inside the
organization-scoped database query; the web catalog screens submit those
criteria to the server and expose next-page navigation rather than treating a
bounded response as a complete catalog.

**Unreleased (PR `#257`):** Supplier price-proposal approval and rejection use an atomic pending-status claim inside the existing transaction: only the reviewer that successfully claims the organization-scoped pending row may continue, and a competing reviewer receives conflict/fail-closed behavior. A downstream Material or audit failure rolls the claim back to `pending`; feeds remain review-first and never auto-apply Material pricing. Approve/reject routes require `costbook.manage`. This is a concurrency repair only: it changes neither the Costbook architecture nor its permission model.

`GET /api/v1/costbook/supplier-evidence` requires `costbook.read` and returns bounded tenant-scoped observation rows for review. Optional `supplierId`, `priceStatus`, `q`, `cursor`, and `limit` filters are server-validated; `cursor` is an organization-scoped observation UUID used as a stable continuation point for the `observedAt DESC, id DESC` ordering. Each row includes both the observation id and its `supplierProductId`, plus supplier/product identity, canonical key, stored `currency`, observed status/price/unit, and source-file facts; the product id is the server-derived key used by the canonical-match review surface and is never accepted as tenant scope. `GET /api/v1/costbook/supplier-evidence/products/:id/canonical-match` requires `costbook.read` and previews the deterministic 12-item pilot matcher against one organization-scoped supplier product without writing. `POST /api/v1/costbook/supplier-evidence/products/:id/canonical-match` requires `costbook.manage`, accepts `{ canonicalMaterialKey }`, validates that key against the governed pilot registry, re-runs the matcher against the current supplier-product identity, rejects a key the matcher did not suggest, and refuses changing an already-linked product to a different key. Supplier-evidence import may auto-link only an unambiguous `AUTO_LINK` result; ambiguous/unknown products remain unlinked. Canonical-match review never changes `Material.unitCost` or Estimate pricing. A `priced` observation needs a regular, sale, effective, or normalized unit price; a `rebatePrice` alone no longer qualifies — a rebate is a discount, never a purchase price, and no pricing path prices from it. `POST /api/v1/costbook/supplier-evidence/import` validates the whole batch up front and returns 400 for the whole batch when any one row fails, so a single rebate-only `priced` row rejects the entire batch; the regional costbook parser stages such rows as `needs-review` instead of `priced`, and that path needs no new backend — both backend versions apply the price requirement only to `priced` rows. The failure is the other direction: an older payload that still marks rebate-only rows as `priced` fails with 400 against the new backend, so operators must regenerate or correct older payloads before submitting them.
`POST /api/v1/costbook/pricing/preview` requires `costbook.read`. `GET /api/v1/costbook/pricing/resolve` requires `costbook.read` and accepts query fields `canonicalMaterialKey` (required), `postalCode` and `unit`; organization scope always comes from the authenticated request. It returns either `null` when no eligible evidence exists or a resolved trust record with `selectedPrice`, `currency`, `unit`, source/supplier/location, recorded `marketCode`, `city`, `state`, and `postalCode`, `observedAt`, `confidence`, `evidenceTier`, `verifiedVsInferred`, `freshness`, `sourceUrl`, up to five alternatives, `oneLineProvenance`, `reasonSelected`, and warnings. Missing location fields are null and are not inferred. Current `SupplierPriceObservation` evidence enters as `RECENT_RETAIL_VALIDATION`; the endpoint does not infer account/negotiated/authorized pricing from a supplier name. `GET /api/v1/costbook/price-history` requires `costbook.manage`; that permission is granted to owner and admin roles, and the controller does not apply a separate manager-role check.

## Detailed module links

- [modules/auth-and-tenancy.md](modules/auth-and-tenancy.md)
- [modules/crm.md](modules/crm.md)
- [modules/cost-book.md](modules/cost-book.md)
- [modules/estimating.md](modules/estimating.md)
- [modules/proposals.md](modules/proposals.md)
- [modules/contracts.md](modules/contracts.md)
- [modules/invoices-and-payments.md](modules/invoices-and-payments.md)
- [modules/projects.md](modules/projects.md)
- [modules/jobs-and-scheduling.md](modules/jobs-and-scheduling.md)
- [modules/activity-and-intelligence.md](modules/activity-and-intelligence.md)
- [modules/brand-studio.md](modules/brand-studio.md)
- [modules/customer-portal.md](modules/customer-portal.md)
- [modules/ai-estimate-assist.md](modules/ai-estimate-assist.md)
- [modules/settings-and-operations.md](modules/settings-and-operations.md)

## S022 document rendering reliability

Existing proposal, contract, invoice, and document-frame endpoints retain their current routes, organization scoping, authentication, authorization, and `application/pdf` content types. S022 hardens presentation output with deterministic UTC dates, finite numeric fallbacks, canonical status labels, and explicit empty line-item states; it adds no routes or domain semantics.

## Estimate Scope clarification (DES-10-F1)

- `GET /api/v1/estimates/:id/ai-estimator/clarification` requires `billing.read`. Returns `{ clarification }`; the value is null when the saved project scope has no applicable question. An unanswered question has revision 0 and a null answer.
- `GET /api/v1/estimates/:id/ai-estimator/interpretation` requires `billing.read`. Returns `{ interpretation: { estimateId, scopeOfWork, parsedScope, clarification, detectedTrade, confidenceScore } }`, re-derived deterministically from the saved project scope on every read (ATHENA UNDERSTOOD Option A, 2026-11-30). `parsedScope` is null when the project has no saved scope; `clarification` is null when the saved scope raises no applicable question. The read generates no draft, writes nothing, creates no generation record, and calls no LLM. Unknown estimates return 404; an unavailable Knowledge Runtime returns 503.
- `PUT /api/v1/estimates/:id/ai-estimator/clarification` requires `billing.write` and accepts `{ questionKey, expectedRevision, answer }`. Use `{ kind: "details", detail }` for a trimmed 1–1000 character note or `{ kind: "site_check_assumption" }` to defer the footing judgment to a site check. The server takes the estimate ID from the path and the organization from the authenticated session. It returns the normalized current clarification. Retrying the same answer at its saved or immediately preceding revision returns the same revision.
- A stale competing revision, an inapplicable question, or a new write to a finalized estimate returns 409. A finalized estimate is distinguished by `details.code` `ESTIMATE_FINALIZED`; the other 409s carry no code. Foreign estimates return 404 for authenticated callers with the required permission. Scope answers change zero estimate lines and totals.
- `POST /api/v1/estimates/:id/ai-estimator/draft` includes the advisory `clarification` when the generated draft uses the saved matching scope. The reviewed apply path continues to own line item writes.

## S025 AI generation persistence

S025 adds no public endpoint. The existing authenticated Athena draft path
persists only organization/actor-scoped generation metadata through the
application service; raw prompts, model output, tool arguments, and tool
results remain excluded by default. Review provenance does not bypass existing
review-first application-service writes.

The existing AI Estimate Assist routes expose this contract:

- `POST /api/v1/estimates/:id/ai-estimator/draft` returns `generationId` for
  successful authenticated structured draft generation. The identifier points
  to metadata only; raw prompt and model content are not persisted.
- `POST /api/v1/estimates/:id/ai-estimator/apply` accepts an optional root
  `generationId` UUID. When present, the authenticated owner/admin review is
  bound to the same estimate and persists append-only generation provenance
  (reviewer, outcome, and bounded apply counts). The organization is derived
  server-side, and accepted business writes still use the existing
  review-first Estimate Engine path.

## Estimate-backed invoice value transfer

`POST /api/v1/invoices/drafts` requires an `Idempotency-Key` UUID and billing write access. First commit returns 201; same-project replay returns 200 with the same invoice ID and `Idempotency-Replayed: true`. Within the same project, reusing the key with different details returns 409. The same key in another authorized project is independent and can create a separate draft. Retry the original request against its original project. `POST /api/v1/invoices` also uses the recoverable handler when `Idempotency-Key` is supplied: a malformed key returns 400, a new keyed draft returns 201, and a matching replay returns 200. The unkeyed request still uses the original create handler and returns 201 on success. This contract is in draft PR #956 pending release evidence.

When `POST /api/v1/invoices` is created with an `estimateId`, the persisted
final customer-facing `Estimate.totalPrice` is the invoice amount, including
persisted tax, unless the project has an accepted proposal with a non-null
`finalPrice`, which becomes the billing source — plus the remaining billable
amount of each approved change order on the project (the per-invoice
`change_order_billings` ledger caps each change order at its approved amount
across invoices, so a second invoice from the same estimate does not re-bill
an already-billed change order; see the invoice module doc). Draft estimates are rejected.
The service allocates the selected total across the existing estimate lines in
proportion to each persisted line `lineCost` share of `Estimate.subtotalCost`,
rounds each allocation to cents, and assigns any rounding residual to the
largest line. Progress invoices scale that sell total by `percentComplete`.
Invoice responses and PDFs expose persisted `subtotal`, `taxPct`, and
`taxAmount`, plus server-derived payments and `balanceDue`. When explicit
non-empty `lineItems` are supplied, they override estimate resolution and
retain their supplied values; estimate-backed allocation applies only when
`lineItems` are absent or empty. Naming an accepted proposal in
`POST /api/v1/invoices` without an `estimateId` prices from that proposal:
when the proposal is linked to an estimate, the estimate is derived from the
proposal (its lines carry the allocation of the proposal's `finalPrice`, and
the persisted invoice records both IDs). A proposal created from the project
has `estimateId: null`; naming it without an `estimateId` and without
`lineItems` returns `400` (nothing to price from). Derivation requires the
proposal to be named explicitly: a request carrying only `projectId` (no
`estimateId`, no `proposalId`, no non-empty `lineItems`) returns `400` and
never prices from the latest accepted proposal on the project. The estimate-link guard
rejects only a present `estimateId` that differs from the proposal's, with a
`409` naming both IDs. Malformed (non-UUID) `:id`/`:projectId` path
parameters on the invoice and proposal routes return `400` validation
errors, never `500`.

Invoice line-item payloads use `unitPrice` and `lineTotal`. The former
`unitCost` and `lineCost` names are retired for `InvoiceLineItem` payloads;
similarly named fields on estimate and change-order line items are unchanged.

## Invoice contract relation

Invoice detail and project invoice-list responses carry an additive
`contractRelation: { resolution: "resolved" | "ambiguous" | "none", contractId, status, signedAt }`.
Invoices have no contract foreign key; the relation is resolved at read
time to the most recently signed contract on the invoice's project
(tenant-scoped through the project). Equally recent signed contracts are
`ambiguous` and no signed contract is `none`, both with `contractId: null`
— the API never guesses which agreement governs. No endpoint, parameter,
permission, or schema change.

## Estimate line-item ordering

Estimate line-item writes allocate the next persisted `sortOrder` within an estimate-scoped transaction lock. This changes concurrency safety only; route shapes and response fields remain unchanged.

## S030 dispatcher verification (active)

The dispatcher API contract remains additive over `/api/v1/jobs`: list/summary reads plus existing schedule, reschedule, assignment, conflict, and lifecycle routes. The web workspace uses the authenticated `/api/proxy/*` bridge for mutations, so bearer tokens remain server-side. Assignment summaries include an optional assignment identifier for safe unassignment.

## S033 ready-to-invoice handoff

`GET /api/v1/jobs` schedule-range filters (`scheduledFrom`/`scheduledTo`) use overlap semantics (#1396): a job is returned when it starts no later than `scheduledTo` and either starts at/after `scheduledFrom` or ends after it, so a multi-day job that began before the window but is still running inside it is included. A job ending exactly at `scheduledFrom` does not overlap.

`GET /api/v1/jobs?readyForInvoice=false` selects completed jobs that have not
received the separate invoice-readiness acknowledgement; `true` selects rows
already acknowledged. Job summaries expose additive `completedAt` and
`readyForInvoiceAt` timestamps. `POST /api/v1/jobs/:jobId/ready-for-invoice` is
limited to owner/admin/dispatcher actors, accepts only completed jobs, records
`job.ready_for_invoice`, and is idempotent on repeat. It does not create or send
invoices. It accepts the same optional `expectedUpdatedAt` revision token as
the other job transitions (DEV-22); the Dispatcher Workspace sends the token
with the acknowledgement.

## Scheduling conflict rules (S031)

`PUT /api/v1/jobs/:jobId/schedule`, `POST /api/v1/jobs/:jobId/reschedule`, and
the schedule-bearing job/assignment mutations reject overlapping active work for
the same technician with `409 Schedule conflict detected`. Overlap uses
half-open intervals: a candidate `[scheduledStart, scheduledEnd)` conflicts only
when the existing start is before the candidate end and the existing end is
after the candidate start; jobs that touch at a boundary do not conflict.

`GET /api/v1/schedule/conflicts?technicianId=<uuid>&scheduledFrom=<datetime>&scheduledTo=<datetime>`
provides the organization-scoped conflict preview. Archived jobs and removed or
declined assignments are excluded, as are the job currently being rescheduled
and jobs outside active scheduled statuses. Schedule timestamps must be valid,
and `estimatedDurationMinutes`, when supplied, must be a positive integer.

An owner or admin may explicitly override a detected conflict only by supplying
`overrideConflict=true` and a nonempty `overrideReason`. Dispatchers may manage
ordinary scheduling and assignments but cannot override conflicts. Conflict
checks and the subsequent mutation run under transaction-scoped,
organization/technician-keyed PostgreSQL advisory locks so concurrent scheduling
attempts cannot both pass the check for the same technician.

Rescheduling a dispatched job reverses its dispatch (DEV-22): the schedule and
reschedule routes accept an optional `confirmDispatchReversal` boolean. Without
it, rescheduling a dispatched job fails with HTTP 409 and
`code: "dispatch_reversal_confirmation_required"` and no write occurs. With it,
the job returns to `scheduled`, the `job.rescheduled` event records
`dispatchReversed: true`, and a dedicated `job.dispatch_reversed` activity
event is written in the same transaction; the job must then be explicitly
redispatched (`scheduled -> dispatched` still requires at least one active
assignment). The Dispatcher Workspace shows the reversal warning with a
confirmation checkbox before the reschedule proceeds.


## ABC Supply reviewed Material activation (operator-only, PR #701)

No new HTTP API endpoint is introduced. The single-SKU onboarding entry point is an
authenticated database operator command, not an API available to an external
customer or unauthenticated client:

`cd app && npm run costbook:activate-abc-material -- --org-id=<uuid> --user-id=<uuid> --product-key=<exact-key>`

This command defaults to a read-only preview. Apply mode requires an active
tenant owner/admin with `costbook.manage`, a separately approved positive
initial unit cost, exact SKU/unit confirmations, the
`ACTIVATE_ONE_ABC_MATERIAL` phrase, and `--apply`. It uses an RLS-backed
session and creates one Material, an explicit SupplierProduct link, and an
ActivityEvent audit atomically. It does **not** write a SupplierPriceUpdate
approval or use a static source observation as a live quote.

Existing supplier price review remains the only authorized path from an
ABC price proposal to an updated Material unit cost. The ABC Price Items
response client now rejects a mismatched provider response request ID and
discards returned rows unless their request-line ID and item number match the
outbound request. Only positive representable USD
amounts with at most four decimal places reach proposals; unknown/non-USD/
out-of-range prices fail closed. Existing HTTP queue approval endpoints and
Estimate snapshots are unchanged.

See `docs/operations/ABC_SUPPLY_LIVE_PRICING_PILOT.md` for the complete
runbook, explicit apply command and live-verification gates.

## Davis-Bacon prevailing-wage reads (PR #700, pending staging validation)

Authenticated, tenant-scoped Costbook routes (require `costbook.read`): `GET /api/v1/costbook/davis-bacon/determinations` (optional normalized state, county and active-only filters); `GET /api/v1/costbook/davis-bacon/rates?wdNumber=IN20260050`; `GET /api/v1/costbook/davis-bacon/county-rates?state=IN&county=Vigo`. Rate values are government-contract floors, not customer or supplier prices. The `GET /api/cron/davis-bacon-sync` route requires a `CRON_SECRET` bearer; jobs are configured through `DAVIS_BACON_SYNC_JOBS`, and no scheduled invocation is enabled by this PR.


## ABC Supply provider-backed catalog API — issue #735 proposed slice (2026-10-13)

`GET /api/v1/costbook/abc/catalog` (authenticated JWT plus `costbook.read`,
behind `ABC_SUPPLY_CATALOG_BROWSE_ENABLED=true` and configured sandbox
`ABC_SUPPLY_SANDBOX_CLIENT_ID`/`ABC_SUPPLY_SANDBOX_CLIENT_SECRET`).
Query: `page` 1–100000, `limit` 1–100 (default 25), optional
`q` up to 120 characters, `searchBy` one of
`itemDescription`/`itemNumber`, `familyId` up to 120 characters.
Without q or family, proxy `GET /api/product/v1/items` with provider
pagination and `familyItems=false`; with q/family, call ABC
`POST /api/product/v1/search/items` with the documented two-filter maximum.
The backend mints a separate **client_credentials / product.read** token, not
a user refresh token. Returns provider-derived
`{items,pagination,source:"ABC Supply",environment:"sandbox",
pricing:"not-requested",persisted:false}`, where every visible product
reports `priceStatus:"unpriced"`. Inactive products are omitted from the
page's visible items; pagination totals remain the provider's counts.

Missing credentials/disabled flag: 503. Invalid query: existing Zod error
handler. Product API upstream errors: fail closed, no customer-price fallback.
Server and frontend are `no-store`; no database or Material/Estimate writes.
Neither provider-level availability nor customer-specific pricing is claimed.

**Not a full catalog import endpoint.** Persistent replication, delta
checkpoints, and local indexes use the governed schema/RLS design that
landed in Phase 1 (migration `20261127010000_add_abc_shared_catalog`) and
the Phase 2 importer (`app/modules/supplier-integration/abcCatalogImport.ts`
plus `app/scripts/run-abc-catalog-import.ts` and the manual
`abc-sandbox-catalog-import.yml` workflow) — still not an HTTP endpoint.
Express ABC storage permission for the stated shared-reference-copy use
was received 2026-11-25 (Penny Simpson email, recorded on #735). The
importer's stdout report carries `providerDriftItems` (0 when the listing
reconciles exactly; 3 when the documented provider drift applies — the
sandbox listing holds 258,491 items against a reported 258,494, accepted
by the founder 2026-11-30), and a succeeded import reconciles items_seen
with provider totalItems within that drift. The
existing customer OAuth and price-review endpoints remain separate.
Docs: https://apidocs.abcsupply.com/get-all-items/,
https://apidocs.abcsupply.com/search-items/,
https://www.abcsupply.com/legal/.


## ABC sandbox Product API read-only runtime evidence (issue #735, proposed)

The manual `app/scripts/probe-abc-sandbox-catalog.ts` task is **not** an HTTP endpoint, import worker, or price API. It reads at most two 25-item sandbox pages through the existing `AbcCatalogClient` with an independent server `product.read` token. It validates the server-only response contract, pagination consistency, active product identities, and explicit `pricing:"not-requested"`/`persisted:false` boundary. Its sanitized metadata output contains provider-reported totals and active item counts only; no API body/SKU or credentials are printed or persisted. To run, use the reviewed manual GitHub Actions workflow and `docs/operations/ABC_SUPPLY_CATALOG_SANDBOX_EVIDENCE.md`. Existing authenticated Costbook catalog HTTP routes and pricing authorization are unchanged.

**Phase 0 census mode (issue #735).** With `--phase0`, the same script fetches exactly three pages at `itemsPerPage=1000` plus one hierarchy page through the probe-only `AbcCatalogClient.listRaw` reader (raw parsed pages; no HTTP route exposes it), times each page, and returns counts, page latency p50/p95, and a field census (UOM roles, dimensional variations, hierarchy nesting order, estimated full-catalog storage at 2–5 KB/item). It fails closed if any price-like key appears in a payload. Still zero stored rows and no pricing. Phase 0 uses a 120 s per-request timeout with 2 attempts (`AbcCatalogClientOptions`; the interactive default stays 12 s / 3 attempts) because 1000-item pages exceed the interactive budget — the first live run failed with the generic `provider_or_schema_failure` after ~43 s. Failures now report a distinct code: `provider_request_failed`, `provider_unavailable_http_*`, or `schema_mismatch:<field-paths>` (paths and issue codes only, never payload values). The hierarchy census records shape deviations as findings (`<level>:missing-code`, `<level>:missing-label`, `<level>:not-object:<kind>`) instead of failing: the second live run failed on `catalog_probe_hierarchy_shape_mismatch` because real sandbox hierarchy levels do not all carry `code`/`label` as the docs describe. The hierarchy page is read through the probe-only `listHierarchyRaw` (no strict `hierarchyPath` mapping, which would abort the run on the same data); the strict `listHierarchy()` stays the mapped path for product surfaces.

**Phase 2 full import (issue #735).** `app/scripts/run-abc-catalog-import.ts` is the one-shot importer, not an HTTP endpoint: it pages the sandbox catalog at `itemsPerPage=1000` through `AbcCatalogClient.listRaw`, upserts by `item_number` on a SHA-256 content hash (a second identical run is 0 adds / 0 updates), checkpoints after every committed page (`checkpoint_page`, resume from `checkpoint_page + 1`), seeds `abc_catalog_hierarchy` from the hierarchy endpoint plus item payloads, and fails closed on an empty first page or below ~2 GB of database headroom (`ABC_CATALOG_DB_CAPACITY_BYTES`, recorded from the Supabase dashboard). It never stores a price and never writes `SupplierProduct`/`Material` rows. The manual `abc-sandbox-catalog-import.yml` workflow (main-only, `abc-sandbox` environment, exact confirmation `IMPORT_ABC_SANDBOX_CATALOG`) runs it against a disposable Postgres in the runner: no single GitHub environment holds both the ABC credentials and a staging database URL, so a staging-DB run is blocked on the owner placing one half with the other. Runbook: `docs/operations/ABC_SUPPLY_CATALOG_IMPORT.md`. Dry runs now log one stderr line per hierarchy and item page (counts only), the workflow tees the CLI's stderr to the live step log, and a CLI exit without a report fails validation with the CLI exit code instead of a bare JSON SyntaxError. Importer failures now keep their cause: the stored run error and the rethrown error carry the failing phase and page, the checkpoint, and the hierarchy paths seen (counts only, sanitized — no tokens, credentials, or payload content), and the CLI prints `ABC shared-catalog import failed: <code>: <cause> (<context>)` instead of the bare code, so a run that dies with no report (run 46478347416 failed with only the bare `catalog_import_failed` code) is diagnosable from the step log. On an HTTP 401 from the catalog provider, the client drops its cached server token, re-mints once, and retries the page once — run 46520022960 died on seed page 134/182 with a 401 ~31 min in because the token minted at run start expired mid-run; a second 401, or any other 4xx denial, still fails immediately. The hierarchy-seed page transaction carries the same 120 s budget as the item-page transaction: the seed ran on Prisma's 5 s interactive-transaction default and live run 47599876745 failed on seed page 7 with "Transaction not found" (pages 1–6 committed, 350 paths seen) while the dry run, which never writes, had passed; a unit test asserts the seed transaction's timeout options. A resume past a committed item checkpoint skips the hierarchy re-seed and starts at `checkpoint_page + 1`: the seed runs before item page 1, so a nonzero checkpoint proves it already committed, and re-seeding in full burned ~90 min before the resume reached its checkpoint (run 49243603358 died on hierarchy page 143/183 with item checkpoint 219, leaving item pages 220-259 unreached); fresh runs and checkpoint-0 resumes still seed in full, and remaining item pages still upsert their payload hierarchy paths in-page. The seed phase checkpoints per page (`hierarchy_checkpoint_page` + pinned `hierarchy_total_*` on the run row), so a stall mid-seed resumes at the next seed page under the drift guard instead of re-seeding from page 1 (fresh run 49282504286 died on hierarchy page 161/183); the Layerbase workflow preflight fails closed until an operator applies `app/scripts/sql/abc-layerbase-hierarchy-checkpoint.sql` to the persistent database.


## ABC Get Item provider-backed read (issue #735 proposed)

`GET /api/v1/costbook/abc/catalog/items/:itemNumber` requires an authenticated `costbook.read` member and the disabled-by-default `ABC_SUPPLY_CATALOG_BROWSE_ENABLED=true` configuration. The item number is an opaque ASCII letter/digit/`_`/`-` string, 1–80 characters; invalid path data is rejected before any upstream call. It shares the existing global ABC Product API sandbox limiter and calls `GET https://partners-sb.abcsupply.com/api/product/v1/items/{itemNumber}?embed=variations&familyItems=true` using only a server `product.read` client-credentials token. The response must match the exact requested item number and be Active; inactive, mismatched, malformed, or denied products fail closed.

The JSON response is normalized to an unpriced product with `marketingDescription`, `hierarchyLabels`, `familyItems`, and dimensional variations derived from `dimensions.variations` (ABC's documented nesting). It explicitly sets `branchAvailability:"not-verified"`, `pricing:"not-requested"`, `persisted:false`. This route is no-store and never quotes prices or maps supplier items to tenant Materials. No images are cached or redistributed.

## ABC Supply official Product Hierarchy (issue #735)

`GET /api/v1/costbook/abc/hierarchy?page=1&limit=25` is an authenticated `costbook.read` GET through the existing sandbox-only `product.read` server token. It requires the existing `ABC_SUPPLY_CATALOG_BROWSE_ENABLED` feature flag and supplier client credentials. The route shares the existing global cross-instance `abc-catalog` rate limiter and sends `Cache-Control:no-store`. It reads ABC's documented `GET /api/product/v1/hierarchy`, validates provider-reported pagination and returns actual supplier **code/label** paths for six product levels. Requests are limited to 50 hierarchy paths per page. No branch stock, customer pricing, TradeOS Material, or provider hierarchy database is written; `pricing:"not-requested"`, `persisted:false`, and `environment:"sandbox"` are explicit. This complements the existing `/abc/catalog` and `/abc/catalog/items/:itemNumber` reads merged via #738.

## ABC Item Availability: branch ordering eligibility only (#735)

`GET /api/v1/costbook/abc/catalog/items/:itemNumber/availability` accepts an optional `branchNumber` (1–6 decimal digits), requires authenticated `costbook.read` access, the existing disabled-by-default `ABC_SUPPLY_CATALOG_BROWSE_ENABLED` flag and ABC's separate sandbox TPA `product.read` credentials. It uses the official Get Item Availability `GET /api/product/v1/availability/items/{itemNumber}/branches` endpoint, shares the global Product API catalog limiter, and sets `Cache-Control:no-store`.

The normalized response provides at most 50 ABC-listed branches, the full provider branch count, optional exact-branch listed/not-listed check, and provider-sourced dimensional length text. **Meaning:** `availabilityMeaning:"listed_for_ordering_not_stock_quantity"`. No inventory quantity, allocation, authorization of customer Ship-To, stock guarantee, customer-specific price, or persisted supplier copy can be inferred. No database write, Material, or estimate changes occur, and `pricing:"not-requested"` / `persisted:false` are explicit. The existing Get Item and Hierarchy routes remain unchanged.

## ABC stored-catalog reads — issue #735 (Layerbase staging copy)

`GET /api/v1/costbook/abc/stored-catalog`, `GET /api/v1/costbook/abc/stored-catalog/items/:itemNumber`, and `GET /api/v1/costbook/abc/stored-catalog/hierarchy` read the stored Layerbase staging catalog (`tradeos-abc-catalog-staging`, 258,491 items imported Dec 6, 2026) instead of the live sandbox API. All three require authenticated `costbook.read` plus the mutual-ABC-customer eligibility gate: the requesting org must own a Supplier with `apiIntegrationKey = ABC_SUPPLY`, otherwise 403 `abc_customer_eligibility_required`. They are staging-only behind the explicit `ABC_CATALOG_STORED_READ_ENABLED=true` switch (off on Vercel Production regardless of the flag) and the staging-backend `ABC_CATALOG_READ_DATABASE_URL` (direct endpoint, `sslmode=verify-full`, reader login `tradeos_abc_catalog_reader`); a disabled or unconfigured deployment returns 503, and a timeout or outage returns retryable 503 `abc_stored_catalog_unavailable` — never a successful empty page. Search, detail and hierarchy each have their own contract. Search (`GET /abc/stored-catalog`) accepts `page`/`limit`/`q`/`searchBy`/`familyId`; with no `q` it sorts by `item_number`, with `q` and the default `searchBy=itemDescription` it ranks by trigram similarity over description + manufacturer + family name (exact item-number matches first, then similarity descending, then a stable `item_number` tiebreak), and with `searchBy=itemNumber` it matches `q` as a case-insensitive substring of `item_number` and sorts by `item_number`. Detail (`GET /abc/stored-catalog/items/:itemNumber`) identifies the item by the `:itemNumber` path parameter only — the opaque item number exactly as stored search returns it; it takes no query filters. Hierarchy (`GET /abc/stored-catalog/hierarchy`) accepts `page`/`limit` only; any other query parameter (including `q`) is rejected. Only `is_displayable` + Active items are returned. Responses carry `store:"stored-catalog"`, `persisted:true`, `environment:"sandbox"`. Prices are the requesting org's own historical `SupplierPriceObservation` rows joined in application memory on the exact opaque `item_number` (leading zeros preserved, never numerically normalized); an unmapped or ambiguous sku leaves the item `unpriced`, and if the catalog answers but enrichment fails the items return labelled `pricing-unavailable` (`pricing:"tenant-observation"` — historical observations, never live quotes). No price is ever applied to a Material from catalog search, no cross-tenant observation is ever used, and no result is sorted across suppliers by ABC price. The stored catalog is never read by the browser directly; the service is server-only with one lazy `pg` pool (max 1 connection, one 8 s deadline across the Layerbase phase: up to 6 s to connect, the remainder shared by the count + page statements — never a fresh timeout per statement; the eligibility and enrichment Supabase work runs in separate short sessions outside that deadline). The web UI still calls the sandbox endpoints; pointing Costbook search at the stored-catalog endpoints is a separate follow-up. Pagination is the exception to the Costbook catalog query contract above: stored search and hierarchy reject `cursor` and return page-based `pagination: { pageNumber, itemsPerPage, totalPages, totalItems }` instead of `total` and `nextCursor`; clients advance with `page`. Search returns `{ items: [...], pagination, source, environment, store, persisted, pricing, pricingStatus }`; hierarchy returns `{ paths: [...], pagination, source, environment, store, persisted }`. Live RLS coverage is `app/tests/abc-stored-catalog-rls.integration.ts` (skips without both role URLs); unit coverage is `app/tests/supplier-integration.abc-stored-catalog.test.ts`.

## Validation runtime compatibility

Request schemas use patched Zod 4.6.7. UUID-shaped entity inputs retain the previous 8-4-4-4-12 hexadecimal contract through `z.guid()`; nil/legacy identifiers remain parseable, malformed IDs fail, and existing permission/parent/tenant checks still decide access. Validation failures preserve HTTP 400, `error`, `details` and request correlation; individual Zod issue codes/metadata can change. Explicit record key/value schemas and string-input enum pipelines preserve bulk-row, metadata and status query behavior. See `docs/architecture/API_VALIDATION_RUNTIME_UPGRADE.md` for dependency versions, verification and rollback.

## Assigned-job task visibility (Today follow-up, 2026-10-27)

`GET /api/v1/projects/assigned-job-tasks?limit=50` returns open shared tasks
attached to the authenticated user's actively assigned, non-archived, nonterminal
Jobs. The controller derives organization and user identity from authentication;
unknown query keys and limits outside 1–50 are rejected. The service additionally
filters Project and Job tenant ownership and active (not removed or declined)
JobAssignments, under the existing forced RLS session. This projects the same
tasks already exposed by an authorized Job detail read; it grants no writes.

Technician Today uses this endpoint rather than the organization task queue.
Shared tasks appear in Work, with blocked/overdue tasks in Needs You and due-day
counts using stored calendar dates. Free-text `assignedTo` remains display-only,
not personal authorization. Field rows open `/field?job=…`; the existing Field
workspace now displays Job DTO tasks and directs progress reports to Job notes.
Task status edits retain existing office permissions. Results at the 50-row cap
are explicitly partial; a task-source failure leaves job scheduling usable and
task counts unknown. No schema, RLS policy or mutation authority changed.

## Today routine follow-up recovery (2026-10-27)

The existing `tradeos.athena.tools.office.create-follow-up` tool now advertises
optional action-engine idempotency. Previously its `not_supported` metadata
bypassed reservation even when the Workspace supplied a stable retry key, so
an ambiguous-response retry could create a second task. Keyed calls now reuse
the existing durable receipt scoped by tenant, actor, tool and version, with
canonical validated-input binding. A changed input under the same key fails
closed. Unkeyed legacy callers retain their previous behavior.

This repairs execution recovery for an existing low-risk internal task tool;
it does not send customer messages or grant new permissions. `crm.write`,
resource/service tenant checks, RLS, audits and all approval policies remain
unchanged. High-risk confirmation/resume is still a separate contract; this
change does not turn an approval state into success or resubmit restricted
actions. Action-engine dispatch is required for receipt guarantees; calling
the service or tool handler directly does not provide deduplication.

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
choices (each with an additive membership `role`) and a server-derived
capability; the Dispatch crew picker reuses this list, filtered to assignable
crew roles (`technician`/`owner`/`admin`). Crew assignment
(`POST /api/v1/jobs/:jobId/assignments` and job-creation `technicianIds`)
accepts those roles — an owner/admin who works the job is assignable —
rejects `dispatcher` with a role-naming 409, rejects non-members/inactive
members with a 409, and a duplicate active assignment is a clear 409. Legacy estimator ordinary task writes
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

## Accepted proposal → job API (PR #810, merged 2026-11-04)

`POST /api/v1/jobs/from-proposal/:proposalId` requires an authenticated
owner/admin/dispatcher and a UUID proposal id. JSON body is strictly
`{"serviceAddressId":"<customer-owned-service-address-uuid>"}`; caller cannot
supply organization, project, customer, commercial scope, pricing or status.
The accepted proposal must belong to the caller's organization. The service
returns a Job DTO (`sourceProposalId`, `acceptedBaselineJson` included).
Repeated requests return the same job; draft/declined proposals and mismatched
customer/service-address ownership fail. A successful new job is unscheduled
and does not automatically dispatch crews or invoice. Migration
`20261028151000_accepted_proposal_job_handoff` is required before runtime use.
This API merged with PR #810 on 2026-11-04 and is live on main.

## Accepted-scope conversion validation — 2026-10-30

`POST /api/v1/jobs/from-proposal/:proposalId` returns HTTP 409 before creating
a new Job if the accepted proposal's `scopeOfWork` is null, empty or whitespace.
It never fills missing accepted scope from the current Project. An existing
source-linked Job is still returned on retry, without creating another Job.

Resend delivery journal (draft PR #931): internal verified-event processing now validates/normalizes provider occurrence timestamps and prevents older callbacks from overwriting newer delivery status. This creates no public endpoint and does not activate the separate #923 webhook pilot.

## Authentication single-use token boundary

`POST /auth/reset-password` preserves the invalid-or-expired response when another request has already consumed the token. Consumption is conditional and transactional with the password update and refresh-token revocation.

Invitation acceptance likewise conditionally claims a pending, unaccepted, unexpired token before account, membership or refresh-session writes in the same transaction. Concurrent replay returns the existing invalid-or-expired error. Existing invitation roles and inactive-user reactivation behavior are preserved.

After a successful invitation claim, the existing transaction-local provisioning context is bound to the invitation organization. Existing users are bound as the current user before credential updates; new-user creation and membership writes use the established provisioning RLS policies. No privilege is enabled before token validation/claim, and transaction exit clears these settings.

## Costbook Codes & Permits references — proposed 2026-11-08

`GET /api/v1/costbook/codes?state=IN&county=Vigo&topic=signage&q=...` — authenticated, `costbook.read`, read-only, `Cache-Control: private, no-store`. Backed by the `codes_*` DB tables since #946 TODO 2 (seeded from the #945 pilot registry); response shape unchanged.

Query: required two-letter alphabetic `state`, optional `county` (1–80 characters after trimming; omit when no county is selected), `topic` in `signage|permits|electrical|structural|right-of-way`, `q` (max 120). Unknown query fields are rejected. No caller-supplied tenant ID. Result: `{status:"advisory",disclaimer,total,items}`; each item includes source URL, issuer, citation, geographic scope, source/review dates, next verification action and `applicability:"unverified"`. Unknown jurisdictions return no local records; no fees, compliance, permit approval, or Estimate writes. Read-only source-backed Vigo/Indiana pilot, not yet deployed. [Pilot detail](architecture/COSTBOOK_CODES_PERMITS_PILOT.md).

## Athena reviewed code and permit references

With the kernel, router/planner, and action engine enabled, `POST /api/v1/athena/chat` routes explicit code and permit questions through `tradeos.athena.tools.costbook.code.references`, gated by `costbook.read`. End the question with a US state name or uppercase abbreviation, optionally preceded by a county, as in “What permits do I need in Vigo County, IN?”. A missing or unrecognized state returns one clarification. A state-only request returns statewide references and a county warning. The response lists up to three reviewed source citations and URLs, with county entries first. Results remain advisory and include verification guidance. An empty search reports the gap in the existing chat envelope.


Refresh rotation records the replacement refresh-row UUID in `replaced_by_id`, while the opaque token hash remains only in `token_hash`. The conditional single-use rotation and replacement row creation remain in one transaction; replay and logout continue to reject revoked refresh sessions.

### Administrative member upsert

Team membership writes are owner/admin only at both layers (KNOWN-GAP Lane 3, Dec 19, 2026): member update/remove fail closed `403` for dispatcher/estimator actors even though the admin-dashboard controller gate also admits `company.manage`/`settings.manage` holders, and the `organization_memberships` write policy requires owner/admin or the provisioning plane (dispatcher membership reads for dispatch/crew pickers are unchanged). Crew-group writes likewise align with the service manager set owner/admin/dispatcher at the DB layer; the legacy estimator role keeps `dispatch.manage` at the permission layer but crew writes deny consistently.

`POST /api/v1/admin/organizations/:id/members` retains its existing request and response shapes. The service verifies the active administrator membership before provisioning a new application user under forced RLS. Adding an existing identity from another organization attaches a membership without changing its global email, name or active flag. User/membership/audit writes are atomic; denied actor or organization checks do not enable provisioning. See [the shared administrative provisioning boundary](ARCHITECTURE.md#administrative-membership-provisioning-boundary).
## Staff-recorded offline acceptance — proposed

`POST /api/v1/proposals/:id/accept-offline`: authenticated
`documents.manage` only. JSON body: `{"channel":"in_person",
"note":"Customer approved the final scope and price on site.",
"confirmed":true}` (method alternatives: `phone`, `signed_document`).
Rejects missing confirmation/invalid method or 10–500-character note (400);
insufficient role (403); non-draft/missing final approved written scope or
positive final price, concurrent status transition (409); tenant mismatches
fail closed through authenticated org scope and forced RLS. Successful 200
returns the accepted proposal; no outgoing email and no `sentAt` mutation.
This is an internal staff record, **not** an e-signature or customer portal
assertion.

## Estimate materials checklist PDF (proposed, 2026-11-13)

`GET /api/v1/estimates/:id/materials/pdf` generates a customer-readable shopping checklist from the **saved explicit material lines** of an organization-owned Estimate. Requires existing authenticated `crm.read`. The server reads the Estimate and owning Project with the request organization ID. On success it returns `200 application/pdf` and `Content-Disposition: attachment` with a sanitized project filename, or `inline` only when `?disposition=inline`. The existing authenticated Next.js `GET /api/documents/estimates/:id/materials/pdf` binary proxy forwards the PDF, without leaking bearer tokens to client JavaScript.

The PDF includes project/customer context, material descriptions, quantities, units and sections, plus a note for unexpanded assemblies. No snapshot costs, unit/line pricing, overhead, markup, margins or totals are rendered. Zero material lines or invalid material entries return `409`; foreign/missing Estimate/Project IDs return `404` under the existing tenant guards; callers without `crm.read` receive `403`. The PDF is generated on request without storing or sending a customer document. It is **not** an assembly/material decomposition or supplier quote.

### Knowledge Runtime search ranking

Catalog description matches use complete words. Name and category phrase
bonuses use contiguous words. Search and scope-match responses retain the
existing result shape and provenance fields.

### Athena chat photo field

Authenticated `POST /api/v1/athena/chat` accepts optional `photo`, a canonical base64 JPEG without a data URL prefix, alongside `message` (required). Maximum encoded size is 700,000 characters. A photo request follows the draft-response authorization and provider budget, with no tool execution. Photo bytes are not added to response, audit metadata, or workspace storage.

Read-only material-extraction chat requests (2026-12-31) classify as draft responses, not mutations: "extract the materials … create a draft material list" no longer returns the denied state (HTTP 403) on the bare "create" verb. Extraction paired with a genuine mutation verb (send/update/create-an-estimate/…) remains denied. No request/response shape change; the material-intake extract route contract above is unchanged.

## ABC catalog import is an operator CLI, not an HTTP endpoint

The shared ABC import checks database capacity before each write batch. A capacity pause is an operator-visible partial run, not a successful sync. It does not change interactive Costbook search or customer pricing. [Import runbook and evidence](architecture/ABC_PHASE2_FULL_IMPORT_EVIDENCE.md#capacity-guard-for-future-runs). To run or resume the import, follow the [ABC catalog import runbook](operations/ABC_SUPPLY_CATALOG_IMPORT.md).

2026-12-11 (D-870-2): invoice and contract PDF titles render through `readableAccentTitleColor` — a near-white brand accent falls back to ink instead of an invisible title. No endpoint, lifecycle, or data change.

## Malformed UUID parameters return 400 (2026-12-14)

Following #1427 (invoices/proposals), the remaining routers now apply the
same `uuidPathParam` gate: every UUID path parameter (for example
`GET /api/v1/projects/undefined`, `GET /api/v1/customers/undefined`,
`GET /api/v1/estimates/undefined`, `PATCH /api/v1/jobs/:jobId/tasks/undefined/status`,
customer-portal, admin, costbook/codes, CRM, closeout, contracts,
change-orders, intelligence, brand-studio, supplier, and Athena approval
routes) is validated with `z.guid()` at the router and a malformed value
returns the central `400` `Validation failed` response instead of reaching
Prisma's UUID columns and returning a generic `500`. The permit-task and
fee-review list `?projectId=` and CRM notes list `?entityId=` query
parameters are validated the same way in their controllers. Non-UUID
parameters are not gated: starter-catalog `:templateId` slugs, ABC
`:itemNumber` values, and settings `:assetKey` enum keys keep their
existing validation. Well-formed UUIDs, authentication, authorization, and
tenant scoping are unchanged.

PDF rendering loads pdfkit lazily at render time (`app/modules/documents/pdfkit-loader.ts`, cached dynamic import; #1440 follow-up). No route, contract, lifecycle, or presentation change: a broken pdfkit/fontkit upgrade would fail only PDF endpoints instead of API cold start. pdfkit remains pinned at 0.20.2 and Dependabot ignores pdfkit `>0.20.2`.


Note (2026-12-16): interrogative dispatch questions ("when is the dispatch …?", "what time is the dispatch …?") are read-only — `dispatch_overview` in the router classifier, `draft_response` in the kernel policy classifier — and the kernel assembles authorized dispatch context for them on both the router/planner and policy-only paths, scoped to a project GUID named in the message when no scope is attached. Imperative dispatching remains a denied mutation, except explicit-ID assignment (see docs/athena/SECURITY_MODEL.md). No route or contract change. See docs/athena/README.md.


Note (2026-12-17): truth-protocol presentation follow-up to #1455 — a draft sentence opening "The dispatch is scheduled to start …" / "The dispatch starts …" / "The scheduled start is …" now binds to the sole admitted job's verified `scheduledStart` claim (subjectless-continuation whitelist in `app/modules/athena-kernel/truthprotocol.ts`), instead of the verified date being stripped as "(no matching record)". Verb adjacency is preserved: "The dispatch for JOB-999 starts …" still refuses, as do invented dates and unverified prices. The dispatch/scheduled-start openings are date-only (a matching-cents "The dispatch cost is …" amount does not bind), and an unadmitted subject identifier named anywhere in the sentence blocks sole-subject fallback binding. No route or contract change. See docs/athena/README.md.

Note (2026-12-19, bug-class audit Step 3): Athena unknown-error conversion points (tool dispatcher, action engine, kernel, claim/plan validators) now server-log the original sanitized error class/message/stack with org/tool/request context before returning the unchanged safe reason code; best-effort audit/telemetry flush and terminal-transition failures warn-log instead of swallowing silently. No route, request/response shape, or reason-code change. See docs/CURRENT_STATE.md.

Note (2026-12-21, PR #1516): AI estimate-assist draft responses gain additive fields — targeted scope follow-up questions (only for missing details that materially change quantities, max 3, deterministic, no model call) and per-line quantity math (base quantity, waste percent/quantity with 10% default, subtotal before rounding, rounding increment, purchase total, human-readable steps). No route change; existing fields, pricing provenance, and stale/unverified labelling are unchanged, and nothing sends, deletes, or touches invoices.

## S077 operator controls (`/api/v1/operations`)

Org-scoped owner/admin only (`requireRoles(["owner","admin"])` at route and
service layer; dispatcher/technician 403, cross-org rows 404/empty). Reads
are paginated (`limit`/`offset`) and redacted: `GET /status`,
`GET /email-outbox` (invite/portal kinds only — password-reset rows are
org-less and excluded; never recipient/token/sealed payload),
`GET /athena-deliveries`, `GET /athena-dead-letters`,
`GET /athena-dead-letters/:id` (payload snapshot detail, audited as
`inspect`), and `GET /job-runs`. Mutations require
`OPERATOR_CONTROLS_MUTATIONS_ENABLED=true` (default off until staging
evidence; otherwise 404) and each writes an append-only
`operator_action_audit` row: `POST /email-outbox/:id/dispatch-now` (pending
rows only, through the existing targeted claim seam; terminal rows 409 and
are never resent), `POST /email-outbox/:id/mark-reviewed` (terminal rows,
with re-issuance guidance warning that re-issuance revokes the prior link),
`POST /athena-dead-letters/:id/replay` (single-flight guarded; second
replay 409), `POST /athena-deliveries/dispatch-now` (caller's org only),
and `POST /supplier-sync/rerun` (env-configured targets of the caller's org
through the existing idempotent job; ABC pricing stays user-present). No
arbitrary cron invocation; the shared cron credential is never exposed.

## S081 organization pricing policy

`GET /api/v1/settings/pricing-policy` returns the governing suggestion
(`{source: policy|legacy|none, policy, legacyDefaultMarkupPercent,
suggestion}`) for owner/admin/dispatcher; the legacy Settings > Pricing
`defaultMarkupPercent` is the fallback suggestion when no policy governs,
preserving the Dec 11 2026 rule (fresh estimates start at 0%, suggestion
applies only on explicit tap). `GET /api/v1/settings/pricing-policy/versions`
and `GET /api/v1/settings/pricing-policy/audit` are owner/admin only.
`POST /api/v1/settings/pricing-policy` (owner/admin) creates a version
(`{mode, markupPct?|targetMarginPct?, overheadPct?, effectiveFrom?,
activate?}`; negatives and target margin >= 100 are 400);
`POST /api/v1/settings/pricing-policy/:id/activate` activates a draft
(superseding the current active version, audited; a future
`effectiveFrom` does not displace the current suggestion until its date);
`POST /api/v1/settings/pricing-policy/:id/rollback` copies a superseded
version's values into a new active version (201). Activation/rollback
mutate no estimate, proposal, or invoice.
`POST /api/v1/estimates/:id/pricing-policy/apply` (`crm.write`,
`{policyId}`) is the only path from policy to estimate: the author
explicitly applies the currently governing suggestion to a draft, which
reprices through `recalculate()` and snapshots the applied policy version
and values on the estimate; a stale `policyId` or non-draft estimate is
409. Manual `pricing-mode`/overhead edits clear the snapshot. Technician
and portal identities have no policy surface.

Athena actuals learning (Q4, dark by default): owner/admin only under
`/api/v1/settings/athena-learning` — `GET` status (environment flag, org
default-on/opt-out state, notice copy + acknowledgement, confirmed-job
count vs the 3-job cold-start floor), `POST /acknowledge`
(`{choice: keep_on|turn_off}`, recorded with notice version/timestamp/
actor), `PATCH` toggle (`{enabled}`; off stops capture immediately),
`POST /jobs/:jobId/confirm` (`{decision: complete|not_yet|exclude|allow}`;
only `complete` on a completed job with an accepted estimate baseline
captures a fact, and capture returns 404 while
`ATHENA_ACTUALS_LEARNING_ENABLED` is not `true`), and `POST /forget`
(deletes facts + profile aggregates; source records untouched; reachable
while dark/opted out). No suggestion surface yet. See
docs/athena/roadmap/athena-actuals-learning.md.

Athena transport (2026-12-23, dark by default): `GET /athena/capabilities` includes `transport: {voiceEnabled, photoIntakeEnabled, conversationsEnabled}`. Durable conversation routes — `POST/GET /athena/conversations`, `GET /athena/conversations/:id`, `POST /athena/conversations/:id/turns`, `POST /athena/conversations/:id/archive`, `DELETE /athena/conversations/:id` — return 404 unless `ATHENA_CONVERSATIONS_ENABLED=true`; when enabled they are authenticated, org+user-scoped (forced RLS), turn appends dedupe on `clientTurnId`, archived appends are 409, and delete is hard delete (204). Turn attachments are stored-photo references (bucket + path) only; dictation provenance carries no audio. See docs/athena/roadmap/athena-voice-photo-conversation-transport-design.md.
S102 payment terms (prep, local only, 2026-12-21): `GET|PUT|DELETE /api/v1/proposals/:id/payment-terms` (whole-package replace; cent-exact derived rows; `SCHEDULE_SUM_MISMATCH` / `SCHEDULE_REQUIRES_FINAL_PRICE` 400 codes), `GET /api/v1/projects/:id/billing-plan`, `POST /api/v1/billing-milestones/:id/bill|mark-due|waive`, and `GET|PUT /api/v1/settings/payment-terms-defaults`. Lane B gaps (2026-12-25, local/unpushed): `POST /api/v1/billing-milestones/:id/split` (`billing.write`; `{firstAmountCents, firstLabel?, secondLabel?}`; scheduled/due unbilled only, CO/credit rows refused, plan total unchanged), `DELETE /api/v1/settings/payment-terms-defaults` (`documents.manage`; idempotent, other settings preserved), and dark `GET /api/cron/payment-terms-fixed-date` (CRON_SECRET bearer; disabled unless `PAYMENT_TERMS_FIXED_DATE_CRON_ENABLED=true` with tenant specs in `PAYMENT_TERMS_FIXED_DATE_CRON_JOBS="orgId:userId,..."`, swept per tenant inside validated background database sessions; no vercel.json cron entry yet). Change-order create/line-items accept negative amounts as credit COs (D6). Proposal create/update accept `paymentTerms`; proposal detail carries cent-exact `paymentTerms`; portal proposal/project payloads carry rounded whole-dollar display amounts alongside cent fields. No payment collection endpoint exists in S102.
Athena transport (2026-12-23, dark by default): `GET /athena/capabilities` includes `transport: {voiceEnabled, photoIntakeEnabled, conversationsEnabled}`. Durable conversation routes — `POST/GET /athena/conversations`, `GET /athena/conversations/:id`, `POST /athena/conversations/:id/turns`, `POST /athena/conversations/:id/archive`, `DELETE /athena/conversations/:id` — return 404 unless `ATHENA_CONVERSATIONS_ENABLED=true`; when enabled they are authenticated, org+user-scoped (forced RLS), turn appends dedupe on `clientTurnId`, archived appends are 409, and delete is hard delete (204). Turn attachments are stored-photo references (bucket + path) only; dictation provenance carries no audio. Chat integration (dark, same flags): `POST /athena/chat` accepts `dictation` (final transcript + provenance, voice channel only, transcript must match `message`) and `storedPhoto: {projectId, fileId}` (ids only, #870, resolved server-side, exclusive with inline `photo`); with conversations enabled + `conversationId`, bounded prior-turn history feeds the provider draft prompt and the live exchange persists (idempotency-key dedupe, persist failure = warning). `POST /athena/transport/stored-photo/resolve` (404 while photo intake off, `billing.read`) validates a stored reference and returns metadata only. See docs/athena/roadmap/athena-voice-photo-conversation-transport-design.md.
S102 payment terms (prep, local only, 2026-12-21): `GET|PUT|DELETE /api/v1/proposals/:id/payment-terms` (whole-package replace; cent-exact derived rows; `SCHEDULE_SUM_MISMATCH` / `SCHEDULE_REQUIRES_FINAL_PRICE` 400 codes), `GET /api/v1/projects/:id/billing-plan`, `POST /api/v1/billing-milestones/:id/bill|mark-due|waive`, and `GET|PUT /api/v1/settings/payment-terms-defaults`. Proposal create/update accept `paymentTerms`; proposal detail carries cent-exact `paymentTerms`; portal proposal/project payloads carry rounded whole-dollar display amounts alongside cent fields. No payment collection endpoint exists in S102.

<!-- ci-fix-dec27-draft-train -->
## Pending draft changes affecting this document (2026-12-27)

As of 2026-12-27, the following draft PRs were `status:do-not-merge` — not merged, deployed, or enabled — and would affect the subject of this document if they later pass review/CI and merge. Until then, implementation status on `main` is unchanged; each merging PR must update this document to record its shipped behavior.

| Draft PR | Title |
| --- | --- |
| #1620 | feat(settings): live read-only Knowledge Engine counts panel |
| #1634 | fix(sec,perf): owner/admin money gates, brand URL schemes, list caps (lane5 quality) |
| #1638 | feat(518): catalog price-freshness surfacing + estimate-line recipe snapshots |
| #1640 | fix(518): CSI 04 Masonry division + render reviewedOn/regionalBasis provenance |
| #1641 | feat(documents): Copperline print/style/remaining + Brand Studio document settings (dark) |
| #1648 | feat(abc-catalog): delta sync leg for #735 acceptance item 5 |
| #1660 | feat(abc): fail-closed production environment gate, sandbox default (#719) |
Draft note (2026-12-27, Copperline pixel-pass defects, stacked on #1669, status:do-not-merge): proposal/contract PDFs omit placeholder terms/payment-schedule sections when unsupplied, proposal subtotal foots to displayed lines, D2 label prints once, invoice PDFs drop raw UUID with Progress/Final titles. Not merged/deployed/enabled.

Note (2026-12-28, Train C batch 4): no new HTTP routes. ABC catalog import gains a gated delta leg (#1648/#1650, full reload first, `TRADEOS_ABC_CATALOG_DELTA_SYNC_ENABLED` unset) and a fail-closed production environment gate (#1660, sandbox default; `resolveAbcEnvironment()` runs before any catalog run row or provider read for full and delta imports). Knowledge freshness/batch-registry (#1652/#1680), storage/R2 backup (#1654/#1667), and forge secret-shape scan (#1656) are scripts/workflows, dark or dispatch-only; nothing enabled or sent.

Note (2026-12-28, Train C-M2 migrations): #1638 catalog price-freshness surfacing + estimate-line recipe snapshots (`20261225010000_add_estimate_line_recipe_snapshot`, additive nullable JSON), #1662 S103 dispute card/banner + Stripe link-out, portal-silent, gated re-request, dark/sandbox only (`20261226190000_add_payment_disputes_s103`, livemode constrained false), #1661 dark offline note outbox + clientMutationId dedupe (`20261226120000_add_comment_client_mutation_id`, additive nullable + unique index), #1702 dark offline foundation SW app-shell + dedupe scope hardening (no migration of its own). Manifest regenerated to 122. Staging apply proof follows merge; production migration approval is Billy's environment click. Flags OFF, nothing sent.

Note (2026-12-28, Train C batch 5): project job-expenses batch read (#1691) replaces the unbounded 2-per-job fan-out on the project page; workspace tabs simplify 16→9 (#1671/#1683) with manager gating preserved alongside closeout unpaid-balance override. Docs constituents (#1649/#1651/#1653/#1658/#1663/#1655/#1716) change no routes. No migrations, nothing enabled or sent.
Note (2026-12-27, draft PR #1681): `GET /api/v1/customers/:id` response carries the scalar `notes` string and the customer comment thread as `customerNotes` (array of `{id, body, authorUserId, createdAt}`, newest first). Earlier responses shadowed `notes` with that array; clients must read the thread from `customerNotes`.

Athena Settings stale visibility (2026-12-27, draft stacked on #1620, `status:do-not-merge`, not merged/deployed): `GET /api/v1/knowledge/documents/stats` gains a `freshness` object — stale passage/document counts with oldest/newest stale `source_checked_at`, unverified counts kept separate from stale, the next recheck deadline with the size and check-date range of the cohort flipping at that instant, and a per-authority-kind breakdown (current/stale/unverified, recheck window, next deadline). Classification mirrors `freshnessForPassage`: 30-day windows for regulation/amendment/ordinance, 180 for guidance/other; missing/future checks and code-like kinds without an effective start are unverified, never stale. The stale citation label remains `Stale — last verified YYYY-MM-DD` with each passage's own date. Aggregate-only and read-only; no publish, recollection, or date refresh is part of this change.

Note (2026-12-28, Athena honesty lane, held draft): Costbook lookup/recommend-price/analyze-margin now carry per-price D1/D2 freshness (`priceFreshness`: current/stale/unverified, price date, age, labels — material 90 days, labor 12 months; undated or non-documented reference pricing is "unverified — reference data, confirm before quoting"). Indiana plumbing passages from the pre-LSA-#26-128 corpus (675 IAC 16-1.4, effective before 2026-11-27) are stale-labelled with that D2 label and expire 2026-11-27 until recollection; source dates are never refreshed to clear it. The daily Gemini cap ($1/day default, unchanged) is now reserve-before-call/settle-after (migration `20261228120000_add_athena_spend_reservation`): an atomic $0.01 reservation row counts against the cap while in flight, settlement replaces it with actuals, non-chargeable failures release it, abandoned reservations expire after 15 minutes. Armed tool behavior, permissions, and confirmation policy are unchanged; nothing is enabled, merged, or deployed by this note.

Note (2026-12-29, Tier 2 batch C, held draft): job-note dedupe insert is conflict-safe (`createMany` skipDuplicates + read-back with the existing replay scope check), so a concurrent flush returns the recorded note (200) instead of erroring on an aborted transaction; first flush stays 201, reused-id mismatch stays 409. No route or payload shape changes; offline queue remains dark.

> Dark-gate clearance fixes #1756 (2026-12-29, rebased 2026-12-30): not enabled, flags OFF; enablement gated on staging proof and Billy's word per feature.

Note (2026-12-30, D10 estimator hybrid, held draft): organization Settings PATCH accepts optional `estimatorName` / `estimatorMobile` / `estimatorEmail` (length-capped, omitted keys preserved) as the document estimator default. No new routes; document PDFs resolve frozen-at-issue > per-document override > Settings default. Nothing enabled or sent.

Note (2026-12-30, Field offline remainder, dark): `POST /api/v1/field-sync/photos` receives one queued field photo per request, deduping on `(orgId, clientMutationId)` with submitter/target/content-hash verification (mismatch 409, closed-job photo parks preserved); `GET /api/v1/field-sync/office-review` lists parked records oldest first for office roles; `POST /api/v1/field-sync/office-review/:recordId/decision` applies or discards (discard requires a reason, audit-logged, photo never deleted). All three 404 while `FIELD_JOBS_FIELD_TARGET_ENABLED` / `FIELD_SYNC_RECEIPT_ENABLED` are off or the host-independent production fence trips. Migration `20261230140000_add_field_sync_records` (manifest 133). Staging enablement after proof; production untouched, nothing sent.

Note (2026-12-31, S085/S086/S087 dark cores): no new or changed endpoints. The S086 governed estimate action plan/apply gate (`ATHENA_GOVERNED_ESTIMATE_ACTIONS_ENABLED` OFF, production-fenced), S087 operational certification matrix (`ATHENA_OPERATIONAL_ACTION_CERTIFICATION_ENABLED` OFF), and S085 provenance pilot audit (`COSTBOOK_DOCUMENTED_PROVENANCE_PILOT_ENABLED` OFF) are unwired pure modules; no route, tool registration, or response shape changes. Wiring any caller is a separate gated change.

Note (2026-12-31, S082/S083/S084): `GET /api/v1/costbook/supplier-evidence` rows now also include `sourceUrl` (persisted observation provenance), `catalogOnly`, and `handling` (`catalog-only` | `priced-evidence`). `POST /api/v1/costbook/supplier-evidence/import` rejects the whole batch 422 when a catalog-only supplier (Carter Lumber) carries a priced observation or any price component; unavailable Carter rows import unchanged. S083 governed SKU matching (`COSTBOOK_GOVERNED_SKU_MATCHING_ENABLED` OFF) and S084 Costbook-to-Knowledge export (`COSTBOOK_KNOWLEDGE_EXPORT_ENABLED` OFF) are unwired pure modules — no new endpoints.

- 2026-12-31: Athena spend settlement casts Prisma-bound numbers to integer/numeric; uncast JS numbers bind as bigint and Postgres rejects the settlement function signature (42883), failing chat after the provider call on staging.

- 2026-12-31: Athena web-research grounding rejections now capture provider status (429 -> `grounding_quota_exhausted`, logged `athena_web_research.grounding_rejected`; budget/finalize failures logged too) instead of folding into "temporarily unavailable" — staging diagnosis: Google Search grounding 429s on a free-tier Gemini key while ungrounded chat succeeds, so grounding needs a billed Gemini project (Billy billing click, not code). Talk-through scope dumps now parse natural dictated form (comma/and/period clauses, word-number rates like "thirty dollars an hour", stated total in the dump) instead of one garbled $0 line; honesty rules unchanged.

Dec 31, 2026 (D10 override persistence): proposal create/update accept `estimatorOverride` — `null` inherits the Settings estimator default, `{"suppressed":true}` hides the Estimator block on that proposal, `{name,mobile,email}` overrides for that proposal only (name required). Proposal reads return `estimatorOverride` in the same shape. No new endpoint; send freezes override > Settings default into the existing snapshot.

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

> Jan 1, 2027: invoice `paidAmount`/`balanceDue` and portal `balanceDueCents` share one cent-based owner (`app/modules/invoices/balance.ts`); overpayment clamps balance to 0 and refund-excess never inflates it past the invoice amount, identically on office and portal surfaces.

> Jan 1, 2027 (lane J): knowledge document search API unchanged; Athena provider excerpts long public-regulation passages to quotable subsections and parses city-form locations ("Terre Haute, IN").

> Jan 1, 2027 (lane I): supplier price-update enqueue accepts optional `observedAt`/`evidenceId`/`unit` evidence binding; approval stamps the observation date (undated = unverified NULL) and 409s on material-change/unit mismatch. Estimate price-sources review is bound to the priced-line revision; proposal send refuses a stale/unbound review.
