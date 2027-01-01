---
status: current
owner: platform
last_verified: 2026-08-28
source_of_truth: false
related_code:
  - app/modules/proposals
  - app/modules/proposal-generator
  - app/backend/routes/proposals.routes.ts
  - app/backend/routes/proposalGenerator.routes.ts
  - web/src/app/(app)/projects/[id]/proposals
---

## Copperline pixel decisions D5/D7/D9 — Dec 30, 2026

Billy accepted Forge's design pixel recommendations D1–D12 (Dec 30 packet). Implemented here: D7 — cover pages carry a small document-type label above the job name ("PROPOSAL" on both proposal renderers; "SELECTIONS SIGN-OFF" / "PROJECT SCHEDULE" / "CHANGE ORDER" on the remaining-documents renderers, whose estimator block also got the D5 keep-together page-break fix so the estimator email never orphans alone on a page). D9 (contract stage line dropped) is recorded in `docs/modules/contracts.md`. No pricing, snapshot, route, send, or enablement change; regression coverage in `app/tests/pdf-copperline-pixel-d5d7d9-dec30.test.ts`.

## Proposal PDF saved-text layout repair

Customer and Project cards in both Proposal PDF renderers measure wrapped field height and place each subsequent field below the preceding rendered text. Their shared card height grows to contain the longer column. Saved CRLF, CR and Unicode paragraph separators are normalized to LF in metadata and narrative sections before PDFKit rendering, preventing visible control glyphs. Regression coverage uses the actual long-name beta fixture and compares alternate saved line endings with LF. Pricing, saved snapshots, authorization and routes are unchanged; final staging visual acceptance remains required.


## Contractor-brand proposal PDF header — merged PR #868

Both estimate-backed and project-backed PDFs measure the organization name before placing the proposal title. The header grows for wrapped branding, and the contact rail always starts at the left document margin. The visual layout is exercised with a valid PNG and with the fallback tagline.

Proposed PDF fix removes the unconditional `TRADEOS` header label from both estimate-backed and project proposal PDFs. Brand Studio organization name/colors and the controlled `showPoweredByTradeOS` footer remain authoritative. Regression tests inspect PDF output with the setting disabled and enabled. The PDFKit renderer supports trusted image bytes and PR #873 implements private Storage retrieval. Live uploaded-logo rendering remains pending staged acceptance.

# Proposals

## Contractor proposal PDF logo from authenticated private storage

A proposed internal loader optionally supplies the authenticated organization's current private logo PNG/JPEG bytes to both estimate-backed and project-backed PDF generators. This does not add a request parameter or change proposal amounts, states or permissions. Missing/malformed images retain company-name text and existing optional platform footer. Real tenant PDF visual acceptance remains required.

## Optional validated logo bytes for proposal PDF headers

Estimate-backed and project-backed PDF renderers accept optional validated PNG/JPEG byte input from the implemented authenticated tenant-owned Storage loader. The source-facing service now attempts private organization-scoped Storage retrieval with protected backend credentials and does not fetch arbitrary external URLs. Missing bytes preserve text-only branding and the controlled `showPoweredByTradeOS` footer. API contract, proposal pricing, and state transitions are unchanged. Issue #870 owns remaining staging credential and customer-PDF visual acceptance.


# Proposals

## Purpose

Own proposal drafting, sending, viewing, acceptance or decline handling, PDF generation, and delivery history.

## Source code locations

- `app/modules/proposals/*`
- `app/modules/proposal-generator/*`
- `app/backend/routes/proposals.routes.ts`
- `app/backend/routes/proposalGenerator.routes.ts`

## Core models

- `Proposal`
- `ProposalDelivery`
- `ProposalSelection` — DES-10-F8: one row per customer decision (Copperline section 03)
- `ProposalAllowance` — DES-10-F8: one allowance line (Copperline section 04)

## Routes

- `/api/v1/proposals/*`
- `GET /api/v1/proposals` — organization-scoped work-queue read (see below)
- Malformed (non-UUID) `:id`/`:projectId`/`:selectionId`/`:allowanceId` path parameters return `400` validation errors via the router's UUID path-param gate (same pattern as jobs/expenses/crew-groups), never `500` — `GET /api/v1/proposals/undefined` returned 500 before the 2026-12-14 lifecycle-acceptance fix.

## Idempotent proposal creation

`POST /api/v1/proposals` accepts a UUID `Idempotency-Key` header for persisted draft creation. First-party Proposal Review forms send it; keyed retries and concurrent submissions for the same project cannot create duplicate drafts. Requests with no key retain the pre-existing create behavior for older web bundles and external clients during independent deployments, but are not deduplicated. A malformed supplied key is rejected.

- First successful create returns `201`, the proposal representation, and `Idempotency-Replayed: false`.
- Repeating the key with the same request returns the original proposal with `200` and `Idempotency-Replayed: true`; no second proposal or project status write is made.
- Reusing a key with different request details returns `409`. The client must inspect the Project's Proposals tab before starting a new draft.
- The request fingerprint is SHA-256 over canonicalized request JSON; organization context is derived from authentication and is not part of the client fingerprint. The lookup remains scoped through the parent Project and does not relax RLS or permissions.
- Current first-party Proposal Review forms seed the key per (project, estimate) attempt and persist it in `sessionStorage`, so a retry — including after a full page reload — reuses the original key and replays the same attempt instead of creating a duplicate draft. Callers that omit the key receive legacy non-idempotent creation; callers that provide an invalid key receive validation error.
- The create body accepts an optional `confirmedNoMatch: true`, set only when the contractor explicitly confirmed on the Status Check screen that no proposal for this project and estimate was present in the loaded list, then created again. On a fresh create the service records a `proposal.status_check_confirmed` activity event on the project; a replay records nothing. The flag is excluded from the request fingerprint, so a retry with or without it still replays the same draft.

The key applies to draft creation only; it does not send a proposal or change pricing/lifecycle semantics. Uniqueness is retained for the lifetime of the proposal (there is no TTL cleanup). The Status Check screen (`/projects/{id}?tab=proposals&statusCheck=1`) is the recovery surface when a create outcome cannot be confirmed: a 409 key reuse means the key was already used with different details — inspect the Project proposals list and open the matching draft from the list if one is present (the replay notice is reserved for a successful 200 replay landing, never a 409); a 5xx or transport failure routes to the Status Check screen with a same-key retry; and a known 4xx rejection keeps the inline error with no check. Ask Athena is a follow-up, not part of this build.

## Proposal selections and allowances (DES-10-F8)

Copperline proposal sections 03 (selections) and 04 (allowances) had no model; the staff form and customer document could not show them. Two additive tables (migration `20261123090000_add_proposal_selections_allowances`) now persist them, and `ProposalDTO` carries both lists plus a display-only `allowancesTotal`.

- `ProposalSelection`: `label` (selection category, e.g. `CABINET FINISH`, `COUNTERTOP`, `PENDANTS`), `detail` (chosen option text, e.g. `Rift white oak · clear matte`; null while the decision is open), `status` (`action_required` = Figma ACTION REQUIRED, `confirmed` = Figma CONFIRMED), nullable `dueDate` (Figma `Choose by Oct 09`), `sortOrder`. Read from the Figma flagship frame `425:45123` via the Figma MCP.
- `ProposalAllowance`: `description` (e.g. `PENDANT LIGHTING`, `CABINET HARDWARE`) and `amount` (>= 0). The Figma total ($2,800) is the sum of the rows, computed at read time and never stored.
- Both rows carry their own `orgId` (set by the service from the owning proposal's project, never from caller input), cascade on proposal delete, and are covered by forced RLS with select/write policies scoped to the session org, mirroring `proposal_deliveries`. Portal reads are further scoped by restrictive policies through the owning proposal's project to the verified customer (`project.customer_id = current_app_portal_customer_id()`), because a portal session carries the contractor's `org_id` and the org-wide policy alone would expose every customer's rows in the org. Portal writes are denied by `current_app_can_write()`.

Endpoints (`billing.read` for reads, `documents.manage` for writes):

- `GET /api/v1/proposals/:id/selections`, `POST /api/v1/proposals/:id/selections`, `PATCH /api/v1/proposals/:id/selections/:selectionId`, `DELETE /api/v1/proposals/:id/selections/:selectionId`
- `GET /api/v1/proposals/:id/allowances`, `POST /api/v1/proposals/:id/allowances`, `PATCH /api/v1/proposals/:id/allowances/:allowanceId`, `DELETE /api/v1/proposals/:id/allowances/:allowanceId`

Writes follow the same draft rules as the proposal itself: an accepted proposal, or one with a contract, rejects every selection/allowance write with `409`; a missing or foreign-org proposal returns `404`. Each create/update/delete runs in one transaction that first takes a `FOR UPDATE` row lock on the parent proposal and re-checks editability, so acceptance committing mid-mutation cannot create a row on an accepted proposal (acceptance's conditional update blocks on the same row lock). Each child mutation also advances the parent proposal's `updatedAt` in the same transaction, so a portal accept bound to the previously rendered revision (`expectedUpdatedAt`) is rejected with 409 after a staff selection or allowance change. Child writes also accept an optional `expectedUpdatedAt` (the revision the staff editor rendered): checked under the parent row lock, a stale token refuses the child write with 409 `proposal_revision_conflict` and nothing is written; create/update responses carry `proposalUpdatedAt` and deletes return `{ proposalUpdatedAt }` (200, not 204), the parent revision after the bump. Duplicating a proposal carries its selections and allowances to the copy. Lifecycle transitions (send/resend/decline/staff accept/offline accept) accept the same optional `expectedUpdatedAt` (2026-12-29 Tier 2 batch A, held draft): checked against the loaded row and predicated in the conditional update, a stale token refuses with 409 `proposal_revision_conflict` and nothing transitions; the staff detail page presents its pinned editor revision and adopts the returned post-transition revision, so an editor or selection save after sending no longer 409s as stale, while another writer's intervening edit still refuses instead of being adopted.

Display: the staff proposal detail page (`/projects/[id]/proposals/[proposalId]`) shows both sections with add/edit/delete forms (read-only once accepted); the customer portal proposal page shows them read-only and renders nothing when a proposal has neither. Both surfaces state that allowances are not added to the proposal total.

**Boundary — allowances do NOT feed the proposal total.** `finalPrice` is untouched by this change: the Figma investment summary shows an `ALLOWANCES $2,800` line, but the existing total pipeline (estimate total → `finalPrice` at creation/finalization) has no clean hook for allowance sums, and rewiring it would change money behavior. Follow-up: decide whether the proposal total should include the allowances sum (and the Figma `PROJECT COURTESY −$1,500` line, which has no model either), then implement it as its own priced change. Related follow-ups: render selections/allowances in the proposal PDF (DES-10-F9 / issue #870 territory — the PDF renderer does not know about these tables yet) and surface them in the authenticated portal accept/decline page (`/portal/proposals/[id]`), which uses the same DTO but has no selections/allowances section yet.

## Organization work-queue read

`GET /api/v1/proposals` (`ProposalsService.listOrganizationQueue`) returns every proposal in the caller's organization, newest-activity-first, for dashboard/reporting/future-Athena-tool consumers that need a company-wide view rather than a single project's proposals.

- **Scope:** organization-wide (scoped through the proposal's project, since `Proposal` has no direct `orgId` column); every authenticated organization member with `billing.read` may call it (every canonical/legacy role has that permission). Organization scope is derived from the authenticated request context, never a caller-supplied id, and is enforced both in the query and by forced RLS on the `proposals` table.
- **Filters:** `status` (comma-separated, multiple statuses, legacy-synonym-aware), `sent` (`sentAt` non-null), `viewed` (`viewedAt` non-null), `unsigned` (no `Contract` row references the proposal yet — conversion is independent of that contract's own signature state), `staleBefore` (matches `sentAt <= staleBefore`; there is no hard-coded staleness age), `updatedAfter`, `updatedBefore`.
- **Pagination:** opaque cursor, default 25 / max 50, `updatedAt desc, id desc` with a stable id tie-breaker, invalid cursor -> `400`. Response is `{ items, total, nextCursor }` with an exact filtered `total`.
- **Response fields:** `id`, `projectId`, `projectName`, `customerName`, `status`, `amount` (`finalPrice`, nullable — a proposal only has a single canonical amount once finalized; `priceLow`/`priceHigh` remain range fields, not folded into this figure), `contractId` (nullable, the most recently created linked `Contract`'s id), `sentAt`, `viewedAt`, `updatedAt`. No `orgId` on individual items.
- **Explicit column list (#1093):** the query selects exactly the columns the queue item consumes (plus the project/customer names and the latest contract id) instead of select-all, mirroring the invoices queue's explicit-column raw SQL. A select-all read 500s the whole queue when the database lags the code by an additive column — production proved it when the DES-10-F7 signature columns did not exist yet and Today marked "Proposal follow-ups" unavailable. A future additive column degrades one field, not the queue.
- The product spec's "canceled/voided proposals must not satisfy unsigned/stale" rule has no canonical status to apply to in the current domain (see Known limitations below and `docs/WORKFLOW_LIFECYCLES.md`).

## Permissions

See [RBAC_MATRIX.md](../RBAC_MATRIX.md).

## Lifecycle and statuses

See [WORKFLOW_LIFECYCLES.md](../WORKFLOW_LIFECYCLES.md). Proposal actions update the related Project with canonical project lifecycle values: draft creation/duplication/decline, send, and resend use `estimating`; acceptance uses `awarded`. Historical project values such as `proposal_draft`, `proposal_sent`, and `accepted` remain readable through project compatibility normalization but are no longer written by this service.

Customer-estimate send gate — general implementation (design `docs/athena/roadmap/customer-estimate-send-path-design.md`, PR #1278; replaces the #1276 stated-total-only gate): the unified `assertSendGate` runs at `ProposalsService.send()` AND the two bypasses `acceptOffline()` and `resend()`, for catalog, stated-total, mixed, and hand-entered estimates alike. `buildSendClaimsForEstimate` (`app/modules/proposals/sendClaims.ts`) rebuilds the amount claims from the stored estimate record at send time — catalog lines against the DB catalog (org-scoped; the line price is compared to the catalog current price first, so an edited price is drift and refuses, never a pass), owner-stated lines via the #1276 rebuild, no-ref lines as contractor-stated, range endpoints + allowances as contractor-stated — renders the draft as the customer would see it, and verifies it against the `customer-estimate` destination. A violation refuses the whole send (409, nothing sent: no status change, no delivery row, only a `proposal.send_refused` activity event with parsed subject + value tokens). The `reviewedGate` exception (Truth Protocol, destination-gated to customer-estimate): catalog `unverified`/`stale` amounts pass labelled once the DES-10-F2 review checklist is complete; `conflicting`/`unknown`/no-claim amounts refuse even after review. On pass the verified snapshot (`SendSnapshot`: lines with per-line labels, total + total label, range labels, allowances) is frozen into the transition's delivery-event `metadataJson.verifiedSnapshot` — no schema change — and `getPdf()` + the customer portal render it instead of the live lines, so an edit after send is invisible to the customer until a re-gated resend. Measured limits: DB catalog rows carry no stored provenance, so a catalog claim caps at `unverified` ("no recorded source/date") unless the AIE-006 governed registry vouches for the row's supplier (design `docs/athena/roadmap/aie-006-source-authority-registry-design.md`, 2026-12-05): a resolved reviewed entry supplies `documented` provenance + the freshness datum, so the claim can reach `verified` (or go `stale` under D1 / past the entry's revalidate-by date). No seeded catalog family is reviewed yet (ABC, BLS, INDOT are all `pending`), so no seeded row verifies today; assembly lines never resolve. No-estimate proposals fail closed (no checklist exists to review them). Regression coverage: `app/tests/sendClaims.test.ts`, `app/tests/proposals.service.test.ts` ("customer-estimate send gate"), `app/tests/proposal-pdf-snapshot-labels.test.ts`. Manual discount (Lane A): the send gate claims the contractor-entered discount amount (kind-3, labelled, review-gated), freezes `discountAmount`/`taxAmount` in the snapshot, and the PDF summary foots SUBTOTAL − DISCOUNT + TAX = TOTAL; portal/email show "Discount" at whole dollars. A proposal price that ignores the discount is drift-refused like any other mismatch.

Proposal simplification (Dec 27, 2026 pages audit §8, stacked on Lane B): the send snapshot now freezes the customer-visible text with the amounts, and the portal proposal page, portal project list, staff snapshot card, and both PDF renderers read the frozen record — one customer truth for the frozen text and amounts until a re-gated resend, with two exceptions: legacy snapshots frozen before text capture omit the text fields and fall back to live text, so an edit to those can still reach the customer before resend; and selections/allowances are not frozen rows — the portal renders the live `proposal.selections`, `proposal.allowances`, and `proposal.allowancesTotal` (the snapshot supplies only allowance labels), so a post-send selection-status or allowance-amount edit reaches the customer before resend. Proposal update accepts an optimistic-concurrency revision (`expectedUpdatedAt`, 409 `proposal_revision_conflict`); selection/allowance writes accept the same token, refuse on a stale token, and return `proposalUpdatedAt` (the parent revision after the bump, deletes included), so the mounted staff editor adopts exactly the revision its own save or child change produced — a second save works and unsaved editor fields survive a child change, while another writer's intervening edit still refuses instead of being adopted from a refreshed page. Estimate-backed create inherits the project's saved scope when the caller supplies none (the estimate row carries no scope text; the builder writes project `simpleScope`), and the new-proposal form defaults follow the selected source instead of always pre-filling the intake draft; the read-only "Proposal approach" input and job-type/AI-confidence cards are gone, and missing-info/follow-up cards show only for intake-only creates. Proposal detail leads with the lifecycle actions (Send within one phone scroll), the editor is open for draft/declined, collapsed behind a resend warning for sent/viewed, and absent once accepted; the payment-schedule readout and intake-context panel collapse, and the editor gained the show-line-item-detail toggle. No org-default terms exist in the schema, so terms still start blank — that remains follow-up work, as does deleting the legacy staff `/portal/*` surface.

Viewed, accepted, and declined transitions use organization-scoped conditional
writes within the existing request-scoped transaction. If a competing request
changes the proposal first, the stale mutation fails closed and does not record
duplicate delivery/activity history or overwrite the winning project side
effect. The current `billing.read` read boundary and `documents.manage`
mutation boundary remain unchanged.

## Public-portal approval + signature (DES-10-F7)

The governed customer answer to a proposal, on the public portal — the
Copperline TARGET frames (425:45123 / 425:46807) plus the signature flow
(361:119), decided by the founder 2026-11-24. `POST
/api/v1/customer-portal/proposals/:id/accept` (`ProposalsService.
acceptAsPortalCustomer`, via `CustomerPortalService.acceptProposal`) moves a
`sent`/`viewed` proposal to `accepted` only with a drawn signature image
(a base64 raster image — `data:image/png|jpeg|gif|webp;base64,…` — that
decodes to bytes starting with the magic bytes of the declared type, ≤
2,000,000 chars; a bare `data:image/` prefix with no payload, a one-byte
payload, and base64-encoded prose are rejected with `400` at the HTTP
boundary, in the service, and by the migration trigger — the trigger check
was strengthened to magic bytes by migration
`20261124185609_add_signature_image_magic_bytes`, which replaces the trigger
function without editing the landed `20261124150000` migration) plus the
printed name; a typed name
alone is rejected with `400`. The signer email is the customer record's email
on file, never a request value. The proposal records `signerName`,
`signerEmail`, `signatureDataUrl`, reported IP/user agent, `signedAt`, and
`respondedAt`, and the owning project moves to `awarded` (staff accept
parity). `POST /api/v1/customer-portal/proposals/:id/decline`
(`declineAsPortalCustomer`) moves it to `declined` with an optional
`declinedReason` (≤ 500 chars) and deliberately leaves the project untouched:
a project may carry several proposals, and declining one must not un-award a
project won through another (unlike staff `reject()`, which sets `estimating`
unconditionally). Both write a `proposal.accepted` / `proposal.declined`
delivery event with `deliveryChannel: "portal"` and `actorType:
"customer_portal"` (customer id, portal session id) plus the matching
activity row; neither publishes an Athena event nor sends email. Drafts 404,
foreign-customer and cross-org proposals 404, a second response 409s, and
concurrent double-responses allow exactly one (conditional update on the
status predicate — and, when the caller sends `expectedUpdatedAt`, on the
revision predicate too). Both accept and decline take an optional
`expectedUpdatedAt` (the proposal's `updatedAt` as rendered on the portal
page): a staff edit after the page rendered bumps `updatedAt`, so the
response is rejected with 409 and the customer must review the updated
document before answering. Selection and allowance create/update/delete
each advance the parent proposal's `updatedAt` in the same transaction as
the child write, so a staff change to either list after the page rendered
invalidates the reviewed revision the same way a direct proposal edit does.

Staff acceptance of a sent/viewed proposal (`POST
/api/v1/proposals/:id/accept`, `ProposalsService.accept`,
`documents.manage`) requires the same signer record since beta fix-list
item #7 (first slice): `{ signerName, signatureDataUrl }` — the printed
name (1–200 chars) plus a drawn signature image under the same
magic-bytes rule and 2,000,000-char cap as the portal path, enforced at
the HTTP boundary, in the service, and by the migration trigger. A
request without them fails with `400` before any status check, so the
one-click "Mark accepted" no longer exists on either staff surface (the
proposal detail workflow panel and the staff portal preview). The signer
email is the linked customer record's email on file (null when no
customer is linked), never a request value, and no signer IP/user-agent
is recorded — those would be the staff member's, not the signer's. The
proposal stores `signerName`/`signerEmail`/`signatureDataUrl`/`signedAt`,
the delivery event carries `signerName` with `source:
"staff_recorded"`, and the project moves to `awarded`. The staff
proposal page shows the record in the Acceptance card and the portal
post-acceptance view shows the same record. Status rules (sent/viewed
only), the conditional-update concurrency guard, and the permission
boundary are unchanged. This is bounded in-app acceptance evidence
(ADR-007), not a legal e-signature claim.

Governance is three layers: the portal service asserts the proposal belongs
to the session's customer (404 first); the conditional update requires
`sent`/`viewed` and the org/customer project scope; migration
`20261124150000_add_proposal_portal_acceptance` grants one narrow portal
UPDATE policy keyed by the transaction-local `app.portal_proposal_id` plus a
trigger pinning every column except the response itself — the portal displays
what the proposal already says and cannot rewrite scope, prices, or terms.
An error response rolls the portal transaction back (the middleware rejects
the session operation when the response status is 400+, so a response written
before a later failure is not left standing while the client sees an error).
The project award uses a second transaction-local id,
`app.portal_proposal_project_id`, because a subquery over proposals inside
the projects policy recurses through the proposals SELECT policy (PostgreSQL
42P17, proven by the live integration test before the fix). The web form
(`PortalProposalApprovalForm`) requires the review confirmation, the printed
name, and ink on the signature pad before it submits; the accepted/declined
page state replaces the form so a refresh cannot re-submit. The
authenticated `(app)/portal` accept/decline surface is unchanged. The
identity model is ADR-010's magic-link principal — see its DES-10-F7
amendment; no new customer identity or authorization model was introduced.
Live coverage: `app/tests/proposal-portal-acceptance.integration.ts` (accept
+ award + audit trail, double-accept 409, concurrent double-accept, decline
+ no project touch, no-signature 400, draft/foreign/cross-org 404, no-email
409, expired session 401, replayed link 410, raw-UPDATE RLS probe) and
`app/tests/proposals.portal-acceptance.test.ts` (unit) plus
`web/src/components/proposals/portal-proposal-approval.test.ts`.

The recorded signature is rendered in two places. The staff proposal page
shows an Acceptance card (`ProposalAcceptanceCard`, right column after the
lifecycle panel) with the signature image, signer name, signed date, and
signer email whenever the proposal is `accepted` and carries acceptance
evidence; it renders nothing when no acceptance evidence exists. The
proposal PDF Acceptance block (`writeAcceptanceBlock`, both the
estimate-backed and project-draft render paths, served live by
`ProposalsService.getPdf`) draws the signature image above the signature
lines with the signer name and signed date under them. The image is embedded
only after the same integrity validation that guards storage
(`isValidSignatureDataUrl` magic-bytes check plus PDF image byte
validation) and a PNG pixel-stream pre-validation (chunk CRCs, IDAT
inflate, expected scanline size, filter bytes 0..4): PDFKit decodes PNG
pixels asynchronously and throws inflate/filter errors inside the zlib
callback, outside any try/catch around `doc.image`, so a header-valid PNG
with corrupt pixel data would hang or crash the process instead of falling
back. Bytes that fail any check — including stored GIF/WebP, which PDFKit
cannot embed — fall back to name and date text, and an embed failure never
breaks the PDF. The signed block grows from the measured signer-label
height, so a long signer name cannot overflow it. An unsigned proposal
keeps the blank lines. Coverage:
`app/tests/proposal-pdf-acceptance.test.ts` and
`web/src/components/proposals/proposal-acceptance-card.test.ts`.

## Accepted proposal → field job (step 9)

The organization-scoped `POST /api/v1/jobs/from-proposal/:proposalId` converts
an **accepted** proposal to a single, **unscheduled** Job. The request accepts
only a customer-owned `serviceAddressId`; all other job and commercial fields
come from the accepted proposal and its project. Access and denial rules are defined in the [Step 9 proposal-to-job conversion permission](../RBAC_MATRIX.md#step-9-proposal-to-job-conversion-permission) and [workflow lifecycle](../WORKFLOW_LIFECYCLES.md).

The job stores a unique nullable `sourceProposalId` and
`acceptedBaselineJson` copied at conversion time, including approved scope,
assumptions, exclusions, estimate reference, monetary decimal **strings**,
payment milestones and terms. The original proposal remains immutable.
A transaction-scoped proposal lock plus a unique index prevents concurrent
double jobs; retry returns the existing job without duplicating activities.
The job's service address is chosen deliberately by a manager. Crew assignment,
scheduling, signed contract, and invoicing are not implied by acceptance.

The entry point is the accepted proposal's **Create field job from accepted
proposal** action; it uses the existing address chooser and the Dispatch link.
The additive migration `20261028151000_accepted_proposal_job_handoff`
must be applied in authorized nonproduction before executing this API.
There is no production migration execution in this PR.
See the [staging review packet](../operations/accepted-proposal-job-staging.md)
for the protected apply dependency, evidence capture and ordered rollout.

## Emitted activity events

- proposal send, view, accept, decline, and resend actions write delivery history and activity-oriented metadata
- the compatibility route remains `/reject`, but new proposal declines persist canonical `declined` and emit `proposal.declined`; historical `rejected` rows remain readable and normalize to `declined`
- `ProposalsService.send()` additionally publishes a canonical Athena `ProposalSent` event (C008, Project Athena A8 — see [athena/10-events/README.md](../athena/10-events/README.md)) after the status mutation commits, via `app/modules/athena-events`. Dark infrastructure: publish failures are caught and logged, never block or roll back the send, and no subscriber consumes the event in this milestone. No other proposal transition publishes an event yet.
- `ProposalsService.send()` and `resend()` require a linked customer with an email address on the project (beta fix-list item #6): with no customer linked, or a customer with a blank email, both fail with 409 before any status flip, delivery event, Athena event, or project update, so a send is never issued to nobody. The guard applies when Send or Resend is requested — a customer unlinked after sending leaves the already-Sent proposal without a linked customer. The guard runs after the draft's own validation (payment-schedule total) and reads the already-loaded `project.customer` relation — no schema or permission change. The staff proposal page enforces the same rule in the UI: Send is disabled with a "Link a customer first" message and an Edit-project link when there is no recipient, and otherwise shows the recipient and asks for confirmation before submitting; Resend is disabled the same way when there is no recipient.

## Frontend surfaces

- `/projects/[id]/proposals/new`
- `/projects/[id]/proposals/[proposalId]`
- `/projects/[id]/proposals/[proposalId]/preview`
- `/portal/proposals/[proposalId]`

### New-proposal form defaults (beta fix-list item #11)

`/projects/[id]/proposals/new` preselects the latest ready estimate version (highest version with status `ready`) when the URL names no estimate, instead of opening on "Use project intake only"; an explicit `?estimateId=` still wins, and with no ready estimate the form keeps its intake default. The company field defaults to the org's configured company — the same name the PDFs print (`resolveOrganizationCompanyName`, sharing the `getDocumentBrand` precedence: Brand Studio display name, legacy organization-settings company name, organization record name) — and both estimate-backed and project-first creates store that default when no company name is supplied, so the stored name agrees with the PDF. An explicitly entered company name still wins everywhere.

## Branded document generation

Proposal PDF generation resolves branding from the authenticated organization
through the canonical Brand Studio profile and document settings. The PDF
header, contact rail, accent palette, and optional trust signals use that
server-derived branding. The existing proposal route shape, pricing, terms,
lifecycle, and organization/RLS checks are unchanged; a caller-supplied
company name is only a fallback when authenticated organization context is
absent.

### Copperline proposal sections — F9 (2026-12-04, branch `feat/f9-pdf-fidelity`)

The proposal PDF now renders the Copperline document sections (DES-10 F9) at the 0.67 in (48 pt) safe margin with embedded Space Grotesk + Inter: a 5-row Financial Summary (SUBTOTAL / ALLOWANCE / DISCOUNT / TAX / TOTAL — missing values render "—", never an invented $0.00), a Line Item Table with DESCRIPTION/SOURCE + AMOUNT headings and subtitle source lines (replacing lines folded into scope bullets), a captioned project image, a Photo Block, Selections and allowances (real `ProposalSelection` / `ProposalAllowance` rows), and Warranty and next steps (real `WarrantyRecord` rows, or the existing "to be confirmed" placeholder voice when none exist). The estimate path has no selections data, so that section is omitted there. Photo sections are data-gated on caller-supplied image bytes (`projectImages`): no service loader exists yet, because `ProjectFile.storagePath` is client-supplied and unvalidated, so fetching it with the service key could reach another tenant's object; the loader waits on a validated path contract. The header repeats on later pages and every page is stamped `PAGE 01 / 03`. Pinned by `app/tests/proposal-pdf-layout.test.ts` (including the heading-at-left-margin regression: a bare `doc.text()` inherits the table's AMOUNT-column `doc.x`, so section headings and rows are anchored at the left margin explicitly).

## Tests

- `app/tests/proposals.service.test.ts`
- `app/tests/proposal-pdf-layout.test.ts` — saved-input layout + F9 Copperline sections (Line Item Table, 5-row Financial Summary, selections/allowances/warranty/photos, photo omission without bytes)
- `app/tests/pdf-copperline.test.ts` — shared Copperline table/summary/fonts
- `web/src/lib/proposal-form-defaults.test.ts` — beta item #11: latest-ready estimate preselection (highest ready version, URL estimate wins, intake fallback) and form wiring
- `app/tests/proposals.selections-allowances.test.ts` — DES-10-F8: selection/allowance create/update/delete, org scoping, accepted-proposal immutability, display-only allowances total, duplication carry-over, parent row lock inside one transaction per child mutation
- `app/tests/proposal-selections-allowances.migration.test.ts` — DES-10-F8: both tables, forced RLS, org-scoped policies, portal customer scope through the owning proposal, status/amount checks, cascade
- `app/tests/rls.integration.ts` ("proposal selections and allowances RLS") — DES-10-F8: live tenant isolation, portal customer isolation within one org, viewer/portal write denial at the database boundary
- `web/src/components/proposals/proposal-selections-allowances.test.ts` — DES-10-F8: staff display + CRUD actions, portal read-only display, display-only total disclosure, accepted read-only state
- `app/tests/jobs.service.test.ts` — accepted-proposal conversion, idempotency, unauthorized roles, tenant scope and address ownership
- `app/tests/proposalsInvoicesContractsMigration.test.ts`
- `app/tests/proposal-delivery.migration.test.ts`
- `app/tests/proposals.athena-events-integration.test.ts`
- `app/tests/proposals.queue.test.ts`, `app/tests/proposals.controller.queue.test.ts` — organization work-queue filters (sent/viewed/unsigned/stale), pagination, and authorization
- `app/tests/proposals.queue.explicit-select.test.ts` — #1093 regression: the queue read succeeds against a database lacking the F7 signature columns and requests exactly the columns the queue item consumes
- `app/tests/rls.integration.ts` (`organization work-queue reads` describe block) — live tenant isolation and unsigned/contractId resolution for the queue read
- `app/tests/rls.integration.ts` — live same-org/cross-org proposal mutation and competing accept/decline transition coverage
- `app/tests/documents.branding.test.ts` — canonical organization-brand resolution and safe fallback/color behavior

## Known limitations

- proposal selections and allowances now render in the proposal PDF (F9); the allowances sum is still not part of `finalPrice` — see the DES-10-F8 section above for the follow-ups
- historical proposal rows may still contain `rejected`; reads and status filters normalize that legacy value to canonical `declined`, and no destructive historical rewrite is performed
- `generated` and `expired` remain canonical contract states without a currently implemented proposal-service mutation path
- the organization work-queue read's product spec calls for excluding canceled/voided proposals from operational filters (`unsigned`, `stale`), but no canonical canceled/voided proposal status exists in this domain today — the rule has nothing to apply to and is not implemented as an invented status

## Deferred work

- further delivery-channel expansion beyond the current timeline and portal-aware surfaces

## Last verified date

2026-08-28

Exact-head GitHub verification for the earlier lifecycle PR #267 passed on
2026-08-22; the S016 document-brand rendering verification was completed on
2026-08-24. Production rollout remains governed by merge and deployment
evidence.

## S022 rendering boundary

Proposal PDF and document-frame rendering preserve the existing organization-scoped routes and proposal semantics. The first S022 slice adds deterministic UTC dates, safe finite numeric/currency output, and explicit empty-table presentation; it does not change proposal lifecycle, persistence, or authorization behavior.


## S028 estimate-to-proposal handoff

Estimate-backed proposal creation persists the finalized Estimate `totalPrice` into `Proposal.finalPrice` at creation time when the caller supplies no explicit price. Draft estimates retain null pricing, and explicit low/high proposal ranges are preserved without a second derived fixed price.

PR #338 carries the verified estimate state through the existing proposal creation and document/PDF handoff path, preserving proposal authorization, lifecycle semantics, audit events, and organization scoping.

The pre-beta repair closes both UI orderings: draft-estimate proposal creation is rejected and hidden from the estimate picker, while estimate finalization backfills `finalPrice` only for proposals that have no explicit fixed or ranged price. Proposal document generation no longer falls back to a live estimate total when the stored proposal price is null.

Accepted proposals and proposals linked to a contract are immutable through the normal update path. Amendments require the separate change-order or replacement-contract workflow; the current repair does not invent a new amendment status.


## Proposal creation price preview (2026-10-16)

The existing staff proposal-new form shows the selected finalized Estimate's saved `totalPrice` as Proposal price, with cents. Changing Estimate updates the displayed amount and form identity together; intake-only selection instead shows the saved intake range and explains that this form does not set a fixed proposal price. The price basis is associated with the selector and changes are announced politely. Draft/unknown Estimate IDs cannot appear as selected eligible options.

This is presentation of the existing `createFromEstimate`/`createFromProject` rules, not a new quote, repricing calculation, price approval or send action. `tests/playwright/proposal-price-basis.spec.ts` is an opt-in read-only matrix using the existing safe non-production target, `TRADEOS_PROPOSAL_PRICE_PATH` and optional `TRADEOS_PROPOSAL_PRICE_STATE`. It requires two finalized Estimates with different totals and a saved intake range; all write requests are blocked. Local four-width evidence used explicitly synthetic fixtures, not authenticated persistence.


## Project-first draft context uses captured visits only (#1394)

`previewProjectDraft` and `createFromProject` build field context from the latest **captured** site visit (`capturedAt` not null). A schedule-only follow-up appointment (prep notes, no measurements/analysis) never replaces the captured visit's notes, transcript, or measurements in the generated draft.

## Failed creation retains edits (2026-10-16)

`createProposalAction` returns a validation/API error state or redirects on success. Because a returned error is a fulfilled React form action, the native uncontrolled-field reset previously discarded contractor edits. The creation form now prevents that reset; no explicit Reset control exists and successful creation still redirects. Text fields, scope/assumptions/exclusions/terms, payment fields and line-detail checkbox survive failures, and the returned error is a focused alert with submit next in keyboard order. No local storage, new request payload, validation or lifecycle policy is introduced.

`tests/playwright/proposal-failure-retention.spec.ts` is an opt-in non-production matrix using `TRADEOS_PROPOSAL_RETENTION_PATH` and optional `TRADEOS_PROPOSAL_RETENTION_STATE` with existing safe target guards. An incomplete payment row deliberately reaches the real server action's validation before its backend create call; two failures at each of four widths preserve edits and focus. Local props are explicitly synthetic. Successful creation, database persistence and authenticated negative permission evidence remain separate.

## Staff-recorded offline proposal acceptance

For an approved written quote accepted face-to-face, by telephone, or by an
externally signed copy, staff can record the approval without simulating a
delivery. Permission rules are in [RBAC_MATRIX.md](../RBAC_MATRIX.md); eligible
status, validation, and transition behavior are in
[WORKFLOW_LIFECYCLES.md](../WORKFLOW_LIFECYCLES.md). The new
`POST /api/v1/proposals/:id/accept-offline` endpoint accepts
`{ "channel": "in_person" | "phone" | "signed_document", "note": "...",
"confirmed": true }`; the note is 10–500 characters.

This path does **not** set `sentAt`, emit `ProposalSent`, send email, create a
customer signature, or affect customer-portal acceptance. It writes an
organization-scoped `proposal.accepted` delivery/activity record with
`actorUserId`, `acceptanceChannel`, `acceptanceNote`, and
`source: staff_recorded_offline`. The UI labels it "Customer accepted outside
TradeOS" and requires explicit staff confirmation. Lifecycle effects and
related send/acceptance transitions are defined in
[WORKFLOW_LIFECYCLES.md](../WORKFLOW_LIFECYCLES.md).


Malformed-ID handling (2026-12-14, UUID-gate sweep following #1427): the proposal-generator preview `:id` (an estimate ID) is UUID-gated at the router like the proposal routes gated in #1427; malformed values return `400 Validation failed` before the controller. Well-formed IDs are unchanged.

PDFKit is loaded lazily via `app/modules/documents/pdfkit-loader.ts` (cached dynamic import) at render time, not at module import, so a broken pdfkit/fontkit upgrade fails only PDF endpoints instead of API cold start (#1440 follow-up; pdfkit pinned 0.20.2, Dependabot ignores `>0.20.2`).

## Real email send (Lane 1, 2026-12-23)

Real email send (Lane 1, 2026-12-23): invoice send, proposal send, and proposal resend queue customer email through the S074 durable outbox (`invoice_sent` / `proposal_sent` kinds, migration `20261224010000_add_document_email_outbox_kinds`), atomic with the status transition in the request transaction. Send refuses 409 with no linked customer email and 503 when email delivery is not configured, before any mutation — no in-app-only fallback. Invoice totals render cent-exact; proposal totals whole dollars from the verified send-gate snapshot with D2 labels verbatim. No portal link or PDF attachment rides the email. Delivery events record `deliveryChannel: "email"` with the outbox id. See [resend-delivery.md](resend-delivery.md).
## S102 deposit + payment-schedule terms (2026-12-21 design; PR #1604)

Reconciliation (base `6b0c7069`): `EXISTING_WORK_FOUND` — a percent-only
schedule already existed end to end (`Proposal.paymentScheduleJson`,
`normalizePaymentSchedule` totalling 100% ± 0.01, 3-row authoring cap,
acceptance baseline + contract copies) and is extended, not duplicated. The
subscription `BillingPlan` type in `app/modules/billing` is unrelated SaaS
pricing. `NEW_WORK_REQUIRED` — no relational terms, deposit concept, due
triggers, cent amounts, or milestone/invoice linkage existed.

Design approved by Billy 2026-12-21 (D1–D9): deposit is schedule row 1
`kind=deposit`; a trailing remainder ("balance") row is allowed; deposit
over 50% warns in the UI only; due triggers (`on_acceptance`, `on_job_start`,
`on_completion`, `fixed_date`, `manual`) set visibility state only and never
auto-create or auto-send an invoice; org defaults prefill new proposals;
change orders append adjustment milestones; the schedule sums to
`finalPrice`; legacy accepted proposals are not backfilled.

Implementation: `app/modules/payment-terms/` (integer cents, basis points,
whole-package replace). Authored terms live in `proposal_payment_terms` +
`proposal_payment_schedule_rows`; acceptance (portal, staff, offline) freezes
them into `billing_plans` + `billing_milestones` in the acceptance
transaction, deposit due immediately. Schedule math is server-derived and
cent-exact; a sum mismatch refuses save/send/resend/acceptance with
`SCHEDULE_SUM_MISMATCH` naming the delta, and a `finalPrice` edit that breaks
the invariant is refused. Legacy percent JSON converts on read (last row
becomes the remainder so 100% schedules convert exactly on odd-cent totals)
and persists as rows on the next terms save; `paymentScheduleJson` remains a
display mirror during the dual-read window. Portal and customer PDF display
rounded whole dollars, including the frozen payment-terms note; contractor UI and API are cent-exact. Terms freeze
into the gated-transition delivery metadata at send/resend/acceptance:
portal and customer PDF render that frozen package (including frozen
absence of terms), so a post-send staff edit stays customer-invisible until
a re-gated resend — and acceptance of a sent/viewed proposal freezes that
same shown package, never the unseen live edit (a malformed frozen package
refuses acceptance until resend). Relational rows are authoritative over
the rounded legacy mirror: send/offline-accept validate the rows and apply
the legacy percent guards only to a true legacy schedule, so a valid fixed
row that mirrors to 0% still sends. Intake-only drafts defer fixed pricing:
authored terms persist unpriced (total/amounts 0, mirror cleared), re-derive
exactly when a final price is set, and send/acceptance refuse until priced. Org defaults are editable in Settings and prefill new
proposals for review, never auto-applied unseen. No payment collection in
S102 (S103, hard-gated). Staging/production migration apply and live
evidence follow merge; production migration approval is Billy's click.

## Money-field validation and un-award guard (Lane B, Dec 26 2026)

Proposal money fields (`priceLow`, `priceHigh`, `finalPrice`, allowance
`amount`) must be finite, non-negative, and within Decimal(14,2) at both
the controller schema and the service layer; `priceLow <= priceHigh` is
enforced on the merged values, so a partial update cannot invert a
stored range and an intake-draft merge cannot store one either.
Creating, sending, resending, rejecting, or duplicating a proposal moves
the project to `estimating` only from a pre-award status (lead/
estimating spellings and `on_hold`, org-scoped, predicate inside the
UPDATE): an awarded/active/completed/archived project is never reset to
`estimating` by a proposal action.
<!-- ci-fix-dec27-draft-train -->
## Pending draft changes affecting this document (2026-12-27)

As of 2026-12-27, the following draft PRs were `status:do-not-merge` — not merged, deployed, or enabled — and would affect the subject of this document if they later pass review/CI and merge. Until then, implementation status on `main` is unchanged; each merging PR must update this document to record its shipped behavior.

| Draft PR | Title |
| --- | --- |
| #1631 | feat(athena): formula planner routing + consolidated enablement proof dispatch, dark (Lane 6) |
| #1641 | feat(documents): Copperline print/style/remaining + Brand Studio document settings (dark) |
Draft note (2026-12-27, Copperline pixel-pass defects, stacked on #1669, status:do-not-merge): proposal/contract PDFs omit placeholder terms/payment-schedule sections when unsupplied, proposal subtotal foots to displayed lines, D2 label prints once, invoice PDFs drop raw UUID with Progress/Final titles. Merged dark; not enabled.

Note (2026-12-29, integration C-M4): #1631 enable stack merged dark via integration batch; flags OFF, leads dark, staging proof post-merge, production click remains Billy's. Nothing enabled or sent.

Note (2026-12-30, D10 estimator hybrid, merged via integration batch): proposal send freezes the resolved estimator into the send snapshot; proposal PDFs render frozen > per-document override > Settings default under the "Estimator" label (name + mobile + email). Merged dark; not enabled.

Note (2026-12-31, D10 override persistence): the per-proposal override is stored tri-state in `proposals.estimator_override_json` (null = inherit Settings default; `{"suppressed":true}` = no Estimator block on this proposal; `{name,mobile,email}` = this proposal's estimator) and edited in the proposal review form, where the document is reviewed — the smallest complete edit surface, following the existing proposal-text pattern. Send freezes override > Settings default into the snapshot; a post-send override edit is invisible until a re-gated resend. Additive migration `20261231235900`; apply staging first under standing governance, production only with Billy's production-environment approval. Invoice freeze and portal estimator display remain separate slices.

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

Quote-input protection (data audit, Jan 1, 2027): the proposal send gate requires the estimate price-sources review to cover the exact priced lines being sent — the attestation is bound to a priced-line revision hash, so a line added or repriced after review (or a legacy unbound attestation) makes the checklist incomplete until re-reviewed.
