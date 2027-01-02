---
status: current
owner: platform
last_verified: 2026-08-28
source_of_truth: true
related_code:
  - app/domain/contracts.ts
  - app/modules/estimate-engine/service.ts
  - app/modules/proposals/service.ts
  - app/modules/contracts/service.ts
  - app/modules/invoices/service.ts
  - app/modules/jobs/service.ts
  - app/modules/jobs/lifecycle.ts
  - app/modules/athena-events/transactionalContext.ts
  - app/modules/athena-events/transactionalPublishers.ts
  - app/tests/estimate-costbook-snapshot.test.ts
---

## Proposal PDF presentation repair

The existing saved Proposal to contractor PDF handoff preserves its amount and snapshot semantics. The shared renderers now measure wrapped Customer/Project fields and normalize saved line endings so long metadata does not overlap later fields and carriage returns do not print as glyphs. This presentation repair does not certify the complete beta workflow; staged PDF bytes and visual review remain separate evidence.

The same shared proposal header expands to contain wrapped organization branding. The contact rail and project information start after the header, including when the logo falls back to a tagline.


# Workflow Lifecycles

## PDF logo loading does not change commercial state

Invoice, contract and proposal PDF generation may add the authenticated organization's stored PNG/JPEG logo after bounded private Storage validation. This affects only document display and retains all estimate/proposal/contract/invoice workflow states, pricing, acceptance, signatures, payment and authorization behavior. Invalid/missing images fall back safely, and no external URL is accessed.

## Tenant PDF logo rendering lifecycle boundary

On long invoice PDFs, the heading and complete financial summary move together to the next page when needed.

Trusted logo rendering is a presentation-only PDFKit option. Estimate/proposal/contract/invoice states, invoices, approvals, prices, signatures and delivery lifecycles are unchanged. The web app's current private SettingsAssetUpload remains authoritative for real tenant logo bytes; PR #873 implements the protected backend organization-scoped loader. Missing credentials or an active same-tenant logo leave the company-name header intact, and staging acceptance remains required under #870.

## Proposal customer-document presentation — PR #868

The accepted estimate to proposal to signature and invoice lifecycle is unchanged. The customer-facing PDF header now avoids forced TradeOS platform labeling so the organization's branding and explicit `showPoweredByTradeOS` preference remain authoritative. Proposal state transitions, pricing, expiry, permission checks, storage and delivery behavior are unaffected. Real tenant PDF visual acceptance and uploaded-logo embedding remain separate follow-up work.

## Customer PDFs print the document company name — beta item #3 (branch `fix/pdf-company-name`)

Proposal and invoice PDFs printed the bare organization record name ("404 TradeOS LLC") even when the contractor had set the company name to "Demo Contractor Co." on the proposal form. The shared brand resolver now ranks the document's own configured company name above the organization record name, while an explicitly configured Brand Studio display name (or legacy settings company name) still wins; an invoice derived from an accepted proposal inherits that proposal's stored company name. Presentation only: no proposal, invoice, pricing, acceptance, signature, payment, or authorization behavior changes. Staging acceptance (render both PDFs on the staging project and confirm "Demo Contractor Co.") remains owed after merge and promotion.

This file defines canonical display states and the current compatibility layer for persisted values.

## Current operational relationship

Current workflow relationship:

`Customer -> Project -> Job -> Schedule/Assignment -> Field Work -> Completion -> Invoice readiness`

Important scope note:

- estimates, proposals, and contracts may feed project and job execution, but the current repository does not enforce one rigid automatic chain where every job must pass through the same commercial sequence before field work begins
- an accepted proposal can price an invoice when named without an `estimateId`: an estimate-linked proposal derives its estimate for line allocation at the proposal's final price, an estimate-less (project-created) proposal prices from supplied manual line items (or `400` with none), and the estimate-link guard rejects only a present `estimateId` that differs from the proposal's
- scheduling, technician assignment, dispatcher coordination, and field-status progression are already part of the implemented product surface
- invoice draft edit/send/mark-paid transitions serialize on the project billing lock and invoice row lock with conditional status writes (Jan 1, 2027 audit DATA-3): a concurrent edit vs send issues exactly one consistent, cent-exact amount whose header equals its persisted line sum, and every invoice write commits before its HTTP response (FLOW-1) so an acknowledged send can never roll back

## Projects

Canonical display states:

- `lead`
- `estimating`
- `awarded`
- `active`
- `on_hold`
- `completed`
- `archived`

Compatibility persistence:

- older project values such as `proposal_sent`, `accepted`, `proposal_draft`, `site_visit`, and `in_production` are normalized through `legacyProjectStatusMap`
- new project writes use canonical values only; proposal draft creation/duplication/decline and send/resend side effects persist `estimating` only from a pre-award status (lead/estimating spellings, `on_hold`) and never reset an awarded/active/completed/archived project (Lane B un-award guard, Dec 26 2026), while proposal acceptance persists `awarded`

Current transition posture:

- project status is partly direct and partly side-effect-driven from proposal and job workflows
- S094 round 2 (2026-12-24) changes no workflow lifecycle: job-list totals, Today queue contents, and first-run onboarding redirect semantics are preserved; only transaction pool routing (auth pool, read fan-out pool), a configuration-only capabilities mount, a first-run count-read short-circuit when active jobs prove projects exist, and a job-list count-query skip on partial first pages change how the same states are read
- proposal send/resend pushes a pre-award project's persisted status toward canonical `estimating`; a won project stays won
- proposal accept currently pushes persisted project status toward canonical `awarded`
- staff proposal accept (sent/viewed) requires the customer's printed name plus a drawn signature (beta fix-list item #7, first slice): the proposal records `signerName`/`signerEmail`/`signatureDataUrl`/`signedAt`, the delivery event carries `signerName` with `source: "staff_recorded"`, and the Acceptance card on the staff proposal page and the portal post-acceptance view show the record; offline acceptance of drafts still records channel + note with no signature
- proposal accept from the public portal is bound to the revision the customer reviewed (`expectedUpdatedAt`): a staff edit after the page rendered is a 409 — including a selection or allowance change, which advances the proposal revision in the same transaction as the child write
- staff lifecycle transitions (send/resend/decline/accept/offline accept) accept the same optional `expectedUpdatedAt` (2026-12-29 Tier 2 batch A, held draft): a stale token is a 409 `proposal_revision_conflict` before any transition, and the mounted editor adopts the returned revision so post-send saves work without adopting an intervening writer's edit
- proposal draft creation/duplication and decline push a pre-award project's persisted status toward canonical `estimating` (never un-awarding a won project) — except a decline from the public portal (DES-10-F7), which deliberately leaves the project untouched: a project may carry several proposals, and declining one must not un-award a project won through another
- proposal draft creation defaults (beta fix-list item #11): the new-proposal form preselects the latest ready estimate version when the URL names no estimate (explicit `?estimateId=` still wins; intake remains the default when no estimate is ready), and the company defaults to the org's configured company — the same name the PDFs print — with both estimate-backed and project-first creates storing that default when no company name is supplied, so the stored name agrees with the PDF; an explicitly entered company name still wins everywhere
- full canonical project transition enforcement remains a compatibility layer, not a single dedicated state machine
- site-visit lifecycle (#1394): a visit is pending while `capturedAt` is null — scheduling, prep-notes edits, and rescheduling never advance the lead or fabricate intake analysis, and an overdue appointment stays pending and selectable for capture; explicit Finish Visit (`complete: true`, notes/photos only included) or capture evidence stamps `capturedAt`, runs intake, advances a lead to `estimating`, and emits the `site_visit.created` captured milestone; completion is never inferred from the scheduled time passing
- manual status changes follow the shared transition contract- lead qualification (local unpushed slice 2026-12-26): Inquiry -> Qualified (`qualifiedAt` stamp, idempotent, status untouched) -> Site Visit captured -> Estimate; the handoff checklist and deterministic Athena suggestions derive from saved facts only
- manual status changes follow the shared transition contract (`canTransitionProjectStatus`): the Lifecycle status dropdown offers only the current status plus valid next states, `awarded -> completed` is allowed directly (small jobs are won, done, and paid without an `active` phase), and a rejected transition returns to the project page with a fixed notice instead of an error page

## Estimates

Canonical states:

- `draft`
- `ready`
- `sent`
- `viewed`
- `approved`
- `declined`
- `expired`
- `superseded`

Job scheduling conflict serialization and job-number allocation continue to use transaction-scoped PostgreSQL advisory locks. These lock statements are executed through Prisma `$executeRaw` because `pg_advisory_xact_lock()` returns `void`; the change does not alter the Job lifecycle graph or scheduling rules.

Current enforced transitions:

- `draft -> ready` is enforced by `EstimateEngineService.finalize`
- `draft -> ready` additionally requires the DES-10-F2 Review readiness checklist: both review attestations (`exclusions_reviewed_at`, `price_sources_reviewed_at`) set. There is no line-count gate — decision 22-B (Billy's word 2026-11-23) allows finalizing a $0 estimate. A duplicated draft starts with null attestations and must be re-reviewed.
- Internal Crew Plan (Billy, Jan 1 2027, dark behind `ESTIMATE_CREW_PLAN_ENABLED`): the estimate Review stage shows a deterministic helper recommendation (lead vs helper allocation, helper count/days, elapsed days solo vs with help, helper-share guardrail in hours/%) the contractor can edit and save on the estimate; it never reaches proposal/portal/PDF/invoice surfaces, and the saved plan carries into the job's manager-only accepted baseline when an accepted proposal becomes a job. Athena `read-crew-plan`/`adjust-crew-plan` chat tools (2027-01-02, dark, same flag) merge edits onto the saved plan or recommendation with a compare-and-swap write guard — a concurrent change returns 409 for retry instead of being overwritten; no lifecycle/status change.
- Manual discount (Lane A, dark behind `ESTIMATE_MANUAL_DISCOUNT_ENABLED`): a draft estimate may carry a contractor-entered discount or stated pre-tax total (builder Price stage); `recalculate` applies it before tax, later line edits recompute with honest variance against the anchor, and an edit pushing the discount past the sell price is refused. Finalize/proposal/portal/PDF/invoice all carry the discounted total with a customer-facing "Discount" line. Athena stated-total estimates refuse manual discount; their variance gate is unchanged.
- `draft -> ready` for a stated-total estimate (`pricingBasis: "stated-total"`) additionally requires the lines to sum to the stored stated total (variance $0, round2 cents). Creation already enforces this before any write; the finalize gate catches post-creation line drift. A refused finalization changes nothing.
- draft-only mutations are blocked after an estimate leaves `draft`

Compatibility persistence:

- persisted values such as `rejected` normalize to canonical `declined`
- proposal-linked downstream statuses are normalized for display through `legacyEstimateStatusMap`
- `sent` is a canonical estimate state and remains `sent` when persisted or returned; it is not an alias for `ready`

Pricing snapshot invariant:

- Costbook-backed estimate lines persist `costItemId` or `assemblyId` provenance plus `unitCost` and `lineCost` at line creation time
- subsequent Costbook price changes do not transition or silently reprice an existing Estimate line
- estimate recalculation uses persisted line costs; it does not re-fetch current CostItem/Assembly pricing for existing lines
- a newly added CostItem or Assembly line captures the current Costbook cost at creation time
- duplication/versioning preserves the persisted source and pricing snapshot values (including `pricing_snapshot_json` price-date/freshness provenance, DATA-1)
- adding a catalog line whose source is unpriced (no priced component, incl. subcontractor-only) is refused server-side; stale prices save only with their stale label captured in the pricing snapshot
- the estimate detail read additionally attaches a display-only per-line `priceReadiness` signal (DES-10-F3) derived from the backing material's last price update; it changes no state, transition, or price
- a priced-custom line applied from reference data (AI estimator P0) persists its reference identity — corpus id and provenance status — in its `ai-estimator:reference:v1:` sourceKey, and the detail read reports it as `priceReadiness: "unverified"` (needs review) rather than `null`, without repricing the saved snapshot
- a stated-total estimate (`pricingBasis: "stated-total"`, fix-list item 17 part 2) is created by `EstimateEngineService.createStatedTotal` from a contractor-stated total: scope lines from the project's `simpleScope` or pasted scope text, priced from the contractor's per-line hours/amounts, variance $0 enforced before any write (a refused creation writes nothing). Its lines are owner-stated labor lines with null catalog refs. Draft only; no sending, invoicing, or payments from this path

Implementation notes:

- `EstimateEngineService`'s cost/price rounding now imports the shared `round2()` helper from `estimate-engine/formulas.ts` instead of defining its own private copy (a duplication cleanup with no change to rounding behavior or transition rules).
- Structured AI estimator replay protection adds optional line-item `sourceKey` handling but does not change estimate lifecycle states or the draft-only mutation rule.
- `removeLineItem` now returns the affected line item's estimate id (for accurate activity-log attribution — see `docs/modules/estimating.md`) but its draft-only enforcement and org-scoping checks are unchanged.
- A12.1: `EstimateEngineService.create()` requires durable `EstimateStarted` persistence in the same database transaction as estimate creation, and `finalize()` requires durable `EstimateCompleted` persistence in the same transaction as `draft -> ready`. If either required event cannot be persisted, the enclosing estimate mutation/transition rolls back. This does not add an estimate state or alter the allowed transition graph; subscriber delivery remains outside the lifecycle transaction. Creation starts `profitPct` at 0 (owner decision Dec 11, 2026, issue #1395): the org's default markup percent (Settings > Pricing) is never seeded silently — the builder prompts for explicit markup, offering the org default one-tap. Not a lifecycle change: the estimate is still created as `draft` and markup is set via `setPricingMode`.
- Estimate mutation locking remains tenant-bound: the parent Estimate row is locked only for the authenticated organization, with UUID-typed estimate and organization parameter binding before draft validation. Cross-organization reads and updates remain not-found/denied and produce no successful lifecycle side effect; S040 covers the live service path.

Organization work-queue reads (`GET /api/v1/estimates`, see `docs/modules/estimating.md`):

- the queue includes every non-deleted estimate; the current Estimate model has no soft-delete/archive flag, so this is unconditionally true today and no status is treated as an implicit default-view exclusion
- a `status` filter (or comma-separated multiple statuses) is matched against the canonical value; matching also expands to any legacy raw stored value that normalizes to it, so callers never have to know the compatibility mapping
- `sent` is accepted as its own canonical queue filter and does not match `ready`
- the queue read selects explicitly the columns the queue item consumes (no select-all), so a database lagging the code by an additive column does not take the whole queue down (#1093: the DES-10-F2 review-checklist columns missing in production 500ed "Estimates in progress")
- this is a read-only aggregate; it introduces no new estimate state or transition

## Costbook Workspace

Foundation states:

- `foundation`
- `active`
- `archived`

Current transition posture:

- C001 creates the database and API foundation for Costbook workspace state, but no user-facing workflow currently transitions these states
- `GET /api/v1/costbook/workspace` reports `foundation` when no organization workspace record has been initialized
- the practical pricing preview and price-history views do not mutate Costbook workspace state
- supplier feed ingestion queues review proposals only and does not represent a workspace-state transition or automatic catalog-price transition
- future saved pricing-policy or import/review workflows must document their transition rules before mutating workspace state

## Proposals

Canonical display states:

- `draft`
- `generated`
- `sent`
- `viewed`
- `accepted`
- `declined`
- `expired`

Current persisted values:

- new service writes persist `draft`, `sent`, `viewed`, `accepted`, and canonical `declined`

Draft-creation request contract:

- first-party `POST /api/v1/proposals` requests send a UUID `Idempotency-Key`; older web bundles and external clients may omit it during independent deployments, in which case creation keeps legacy non-idempotent behavior
- a replay with the same canonical request returns the same Proposal without inserting another draft; a changed request under the same key returns `409`; requests without a key do not receive this guarantee
- the create body accepts an optional `confirmedNoMatch: true` (contractor confirmed on the Status Check screen that no proposal for this project and estimate was present in the loaded list, then created again); a fresh create records a `proposal.status_check_confirmed` activity event, a replay records nothing, and the flag is excluded from the request fingerprint
- this request contract prevents duplicate draft creation but does not add a proposal lifecycle state, automatic retry, customer send, or pricing transition

- historical `rejected` rows remain accepted by the database constraint and are displayed canonically as `declined`

Current enforced transitions:

- `draft -> sent`
- `sent -> viewed`
- `sent|viewed -> accepted`
- `sent|viewed -> declined`
- `sent|viewed -> sent` through resend

`draft -> sent` and resend require a linked customer with an email address on the project; without one the request fails with 409 and the proposal keeps its current status, with no delivery event or project side effect.

`draft -> sent`, `acceptOffline` (draft -> accepted), and resend additionally run the unified customer-estimate send gate (design `docs/athena/roadmap/customer-estimate-send-path-design.md`, PR #1278; replaces the #1276 stated-total-only gate): the amount claims are rebuilt from the stored estimate record at send time — catalog lines against the DB catalog (org-scoped; an edited price is drift and refuses), owner-stated lines via the #1276 rebuild, no-ref lines and range endpoints + allowances as contractor-stated — rendered as the draft the customer would see, then verified against the `customer-estimate` Truth Protocol destination. Since AIE-006 (2026-12-05, design `docs/athena/roadmap/aie-006-source-authority-registry-design.md`) a catalog line whose material's supplier resolves to a reviewed registry entry is built with `documented` provenance + the freshness datum, so the claim can reach `verified` (or go `stale` under D1 / past the entry's revalidate-by date); unresolvable lines cap at `unverified` as before, and no seeded catalog family is reviewed yet, so no seeded row verifies today. A violation refuses the whole transition (409, nothing sent: no status change, no delivery row, only a `proposal.send_refused` activity event). The `reviewedGate` exception: catalog `unverified`/`stale` amounts pass labelled once the DES-10-F2 review checklist is complete; `conflicting`/`unknown`/no-claim amounts refuse even after review. On pass the verified snapshot (lines with per-line labels, total + total label, range labels, allowances) is frozen into the transition's delivery-event `metadataJson.verifiedSnapshot`, and the portal + PDF render it instead of the live rows. The snapshot also freezes the customer-visible text (company, line-detail flag, scope, assumptions, exclusions, timeline, terms): portal, staff snapshot amounts, and both PDF renderers read the frozen record, so a post-send edit is invisible to the customer until a re-gated resend freezes a new snapshot. Proposal edits accept an optimistic-concurrency revision (`expectedUpdatedAt`); a stale editor save refuses 409 instead of overwriting a newer edit. Estimate-backed draft creation inherits the project's saved scope when no scope is supplied. No-estimate proposals fail closed (no checklist exists to review them).

View, accept, and decline writes use organization-scoped conditional updates
inside the existing request transaction. A competing transition can produce
only one winning terminal result; the losing request fails closed without a
second delivery/activity event or project-side-effect overwrite. Repeated
terminal approval/decline remains an invalid transition.

An accepted proposal's recorded signature is visible on the staff proposal
page (Acceptance card) and in the proposal PDF Acceptance block (signature
image with signer name and signed date); rendering validates the stored bytes
and falls back to name and date when the image cannot be embedded.

Selection and allowance writes (DES-10-F8) are draft-only mutations, not
lifecycle transitions: they are allowed in any non-accepted state and rejected
with `409` once the proposal is accepted or has a contract, following the same
immutability rule as the proposal update path. They never change the proposal
status, the estimate, or `finalPrice` — the allowances total is display-only.

Compatibility note:

- the `/reject` route and service method remain for API compatibility, but the mutation writes canonical `declined` and records `proposal.declined`; historical `rejected` values remain read-compatible
- `generated` and `expired` are canonical states without a current proposal-service mutation path

Athena event integration:

- A12.1 makes the `draft -> sent` transition and required `ProposalSent` persistence atomic: both commit together or both roll back. No other proposal transition publishes a canonical event yet. Subscriber delivery remains pull-based/asynchronous and is not part of the proposal lifecycle transaction.

Organization work-queue reads (`GET /api/v1/proposals`, see `docs/modules/proposals.md`):

- `sent` / `viewed` filter on `sentAt`/`viewedAt` being non-null
- `unsigned` means no `Contract` row references the proposal yet — conversion is the Contract row's existence, independent of that contract's own `pending_signature`/`signed`/`voided` state
- `stale` has no fixed age; the caller supplies `staleBefore` and the queue matches proposals whose `sentAt <= staleBefore`
- the product spec for this queue calls for cancelled/voided proposals to be excluded from `unsigned`/`stale`, but the current domain has no canonical cancelled/voided proposal status (only `declined`/`expired` exist as terminal states) — there is nothing for that exclusion rule to apply to today; it is not implemented as a status value that does not exist in this domain
- the queue read selects explicitly the columns the queue item consumes (no select-all), so a database lagging the code by an additive column does not take the whole queue down (#1093: the DES-10-F7 signature columns missing in production 500ed "Proposal follow-ups")
- this is a read-only aggregate; it introduces no new proposal state or transition

Proposal, invoice, and contract PDF generation preserves each workflow's
existing lifecycle and binary route contract while applying server-derived
organization branding. Branding is presentation-only and does not alter
pricing, payment, signature, status, or document authorization semantics.

## Contracts

Canonical display states:

- `draft`
- `sent`
- `viewed`
- `signed`
- `voided`

Current persisted values:

- the database currently defaults to `pending_signature`; the `contracts.status` check constraint accepts only `pending_signature`, `signed`, `voided` — canonical `draft`/`sent`/`viewed` are not DB-legal
- `pending_signature` is the compatibility storage value for the pre-signature contract phase

Current enforced transitions:

- accepted proposal required before contract creation
- `pending_signature -> signed`
- `pending_signature -> voided`
- signed contracts cannot be voided

Compatibility note:

- PR #276 (S010, merged 2026-08-23 as `fcbf1fff342053d854ad73667c54a5e44c1bbfb6`) normalizes the API surface: `toDTO()` in `app/modules/contracts/service.ts` returns canonical `sent` for a stored `pending_signature` row. Persistence, the check constraint, and the `sign()`/`void()` guards are unchanged and still operate on raw `pending_signature`.
- S020 hardening adds optimistic concurrency at both contract mutation
  boundaries: sign requires the row to remain `pending_signature`, void requires
  the previously read status to remain unchanged, and a competing mutation
  fails closed without a duplicate event. Already-voided contracts are rejected.
- Governed staff signing (audit finding 5, Dec 27 2026): the staff
  `pending_signature -> signed` transition is in-person only — typed customer
  name, valid drawn signature, and an explicit customer-present attestation
  by the staff actor, all enforced server-side and recorded in the
  `contract.signed` audit event (`source: "staff_recorded_in_person"`).
  Signing for an absent customer is refused; remote signing uses the
  customer portal. Voiding requires a stated reason recorded in the
  `contract.voided` event, and the web UI confirms with that reason.
  Removing a customer likewise requires typing the customer's name,
  re-verified server-side against the stored record.

## Jobs

Canonical states:

- `unscheduled`
- `scheduled`
- `dispatched`
- `traveling`
- `on_site`
- `paused`
- `completed`
- `cancelled`

Current enforced transitions:

- create without schedule: `unscheduled`
- create with schedule: `scheduled`
- `unscheduled|scheduled|dispatched` can be scheduled or rescheduled subject to conflict rules; rescheduling a dispatched job reverses its dispatch and requires explicit confirmation (`confirmDispatchReversal`), returning the job to `scheduled` and recording `job.dispatch_reversed` — the job must then be explicitly redispatched
- `scheduled -> dispatched`
- `dispatched -> traveling`
- `traveling -> on_site`
- `on_site -> paused`
- `paused -> on_site`
- `on_site -> completed`; `traveling` and `paused` must return to `on_site` before completion
- `scheduled|dispatched|paused -> cancelled`
- `completed -> unscheduled|scheduled` through owner/admin reopen
- transitions, scheduling/rescheduling, and reopen accept an optional `expectedUpdatedAt` revision token: a stale token fails with HTTP 409 before any other guard, the write is predicated on the token (or the just-read revision when omitted), and a lost-update (P2025) maps to the same 409. The Dispatcher Workspace and field actions send the token (`withJobRevision`); ready-for-invoice accepts it too (DEV-22).

Privileged override actions:

- only owners and admins may override schedule conflicts
- only owners and admins may reopen completed jobs
- manager roles can archive jobs

Operational role note:

- dispatchers coordinate assignment, schedule changes, and permitted job-state progression within the current RBAC model, but current docs do not claim automated routing or optimization behavior
- the Dispatch week view is a calendar over the same lifecycle records (#1396, #1401): multi-day jobs span every occupied organization-local day (clipped at the visible range with continuation labels), dated tasks appear alongside jobs, and site visits with a scheduled time appear on their organization-local day (captured visits keep their slot, labelled Captured); no lifecycle state or transition changes
- the Dispatcher Workspace (`/dispatch`) is a read-mostly overview surface built on the existing job list/status model above — it introduces no new canonical status, no new transition, and no new privileged action; "needs attention" is a derived, non-persisted view computed from existing status/schedule/assignment fields (see `app/modules/jobs/dispatchRules.ts`), not a new lifecycle state
- A12.1: `JobsService.schedule()` + `JobScheduled`, `addAssignment()` + `TechnicianAssigned`, and `complete()` + `WorkCompleted` each commit atomically. Required canonical event-persistence failure rolls back the corresponding schedule/assignment/completion mutation, leaving the prior lifecycle state intact. `reschedule()` and every other transition above remain unchanged. Subscriber delivery is not part of the transaction.
- S012: `app/modules/jobs/lifecycle.ts` is the backend transition source of truth for the existing Job actions. It preserves the eight persisted statuses, current role/assignment checks, schedule/conflict validation, activity events, completion/readiness metadata, request-scoped transactions, and tenant/RLS boundaries. Dispatch attention remains derived and no schema migration is introduced.
- the job detail payload now also carries `assignedTechnicians` (active assignments, dispatch-list shape) beside the full `assignments` records; this is a read-model field only — no status, transition, or assignment lifecycle change (DES-4 D1)
- crew assignment eligibility (Dec 11, 2026): assignable crew roles are `technician`, `owner`, and `admin` on both job creation and Dispatch assignment, so a founder who works the job can be assigned; `dispatcher` (office-only), non-members, and inactive members fail with a clear 409, and a duplicate active assignment is a 409 rather than a second row. No status or lifecycle change.
- S033 keeps completion as the only status transition into `completed`; a separate nullable `readyForInvoiceAt` acknowledgement records a manager handoff to invoicing. The named route is manager-only, completed-only, idempotent on repeat, and does not create an invoice or alter the lifecycle graph.

### Scheduling conflict semantics (S031)

Scheduling and rescheduling use half-open time intervals, so work ending at the
exact instant another job starts is allowed. A conflict requires the same
organization and technician plus an overlap between `[scheduledStart,
scheduledEnd)` intervals. Only active scheduled statuses participate; archived
jobs, removed or declined assignments, and the job being rescheduled are
excluded. Invalid schedule dates and non-positive, fractional, or non-finite
durations fail before persistence.

The conflict read and the following mutation are serialized per
organization/technician inside the existing request-scoped transaction. Owners
and admins may override with a nonempty reason; all other roles fail closed.

## Invoices

In draft PR #956, recoverable creation confirms the Draft state only after commit. A matching retry returns the existing invoice and does not add a lifecycle event or send it; a mismatched retry is rejected.

Canonical display states:

- `draft`
- `sent`
- `viewed`
- `partially_paid`
- `paid`
- `overdue`
- `voided`

Current enforced transitions:

- `draft -> sent`
- `sent|overdue -> paid`
- an estimate-derived draft invoice appends one line per approved change order on the project (`Change order #<coNumber> — <description>`, at the persisted change-order amount, scaled by `percentComplete` on progress invoices); draft/rejected change orders are never included, and manual line-item invoices are left alone — a change order approved after the invoice exists belongs to the next invoice
- cumulative non-voided invoicing (drafts count, void releases) is hard-capped at signed contract / accepted proposal / estimate stated-total-or-total plus approved change orders, cent-exact; billing past the cap requires a recorded override reason from a named actor (who/why/server-derived overage on the invoice + `invoice.billing_cap_override` event), enforced at create, draft edit, and send — a 50% progress invoice followed by a full invoice refuses instead of billing 150%
- a draft invoice may be edited: line replacement plus total recompute for manual full drafts, due-date-only edits for progress and estimate-linked drafts; non-drafts are not editable
- customer-facing invoice notes (`notes`, nullable, max 2000 chars) may be set at create and edited on any draft — including notes-only edits on estimate-linked/progress drafts; omitted leaves the value unchanged, blank/null clears it; notes never change totals, status transitions, or payment reconciliation, and render on the detail page, portal, and PDF; the create idempotency hash includes notes only when present, so pre-notes committed requests replay identically after deployment
- a recorded-payment reconciliation may transition an eligible `sent` invoice, or an existing raw `overdue` invoice for historical compatibility, to persisted `paid` when recorded payments fully cover the invoice
- non-paid invoices that have not already been voided may be voided; voiding an already-void invoice returns 409 and records no duplicate event

Compatibility persistence:

- raw `void` normalizes to canonical `voided`
- `InvoicesService.void()` persists raw `void` so the transition satisfies the live `invoices_status_check` constraint; delivery/activity metadata still records canonical `invoice.voided` / `newStatus: "voided"`
- `cancelled` remains a defensive legacy normalization synonym, although the live constraint has never permitted that value
- `overdue` remains a derived read/reporting state. `partially_paid` is derived for manual payments but is persisted as the raw status by a portal part-payment (S103); staff payment entry and mark-paid accept it alongside sent/viewed/overdue so the remainder is never stranded
- `viewed` is persisted by the portal mark-viewed writer (DES-7): a customer portal view moves a `sent` invoice to `viewed` and records `viewedAt` (additive nullable column, migration `20261123120000_add_invoice_viewed_at`); repeat views are idempotent and drafts cannot be marked viewed. An invoice already past viewed keeps its status and only gains its first `viewedAt`.
- Payment Failure is not a persisted status: it is the display state for a failed manual record-payment attempt (validation or server error), recorded as an `invoice.payment_failed` delivery event carrying the reason and shown on the detail page while it is the latest payment outcome; a later successful recorded payment (or mark-paid) supersedes it. There is no online payment flow to fail.

Organization work-queue reads (`GET /api/v1/invoices`, see `docs/modules/invoices-and-payments.md`):

- `paidAmount` is derived from recorded Payment rows. For non-paid invoices, `balanceDue` is the non-negative `amount - paidAmount` remainder; persisted `paid` is authoritative for a zero queue `balanceDue` even when manual `mark-paid` created no Payment row
- `overdue` = `dueDate` has passed AND `balanceDue > 0` AND status is neither persisted `paid` nor voided
- `partiallyPaid` = `paidAmount > 0` AND `balanceDue > 0` AND status is neither persisted `paid` nor voided
- `unpaid` = `balanceDue > 0` AND status is neither persisted `paid` nor voided — this includes partially-paid invoices, per the locked product decision that a partial payment does not make an invoice "paid"
- the voided exclusion above checks the actual persisted raw value the live `invoices_status_check` database constraint allows (`void`); canonical display/activity semantics remain `voided`. It also checks `cancelled` as a defensive legacy synonym (`legacyInvoiceStatusMap` maps it to canonical `voided` too), even though the live constraint has never allowed that value either
- this is a read-only aggregate; it introduces no new invoice state or transition

The invoice-to-contract relation is a read-time derivation, not a
lifecycle state: the most recently signed contract on the invoice's
project is the governing relation; equally recent signed contracts are
ambiguous and no signed contract is none, and neither state links a
single contract (the detail page links the project's contracts list).
Signing or voiding a contract therefore changes what an existing invoice
shows without any invoice write.

Invoice detail and project invoice reads use the same source-of-truth rules:
the API returns only `recorded` payment rows, derives `paidAmount` and
`balanceDue` on the server, and leaves partial-payment and overdue status as
display/reporting derivations. Persisted `paid` remains authoritative for the
displayed zero balance even when manual `mark-paid` created no Payment row.

Payment reconciliation:

- `POST /api/v1/invoices/:id/payments` serializes reconciliation on the target Invoice row inside the existing request-scoped transaction, inserts the Payment, and recomputes the recorded-payment total from the database
- only an eligible persisted `sent` Invoice, or an existing raw `overdue` Invoice for historical compatibility, transitions automatically to `paid`; partial payments remain derived and non-recorded payments do not count
- the payment, persisted status change, and `invoice.paid` delivery/activity event commit together; a concurrent final payment observes the serialized status and does not emit a duplicate transition event
- the existing manual `mark-paid` action remains compatible: it can persist `paid` without a Payment row, and persisted `paid` is authoritative for both follow-up exclusion and zero queue balance presentation

## Estimate-backed invoice pricing invariant

When an invoice is created from an estimate, the invoice amount is the
persisted customer-facing `Estimate.totalPrice`, including persisted tax; an
accepted proposal tied to the estimate supplies the agreed sell total instead.
Approved change orders on the project add their remaining billable amounts on
top (the per-invoice `change_order_billings` ledger caps each change order at
its approved amount across invoices — a change order already billed in full on
an earlier invoice contributes nothing to a later one, and progress invoices
charge capped shares of the remainder; voiding an invoice releases its amounts,
while void is blocked when recorded payments exist).
The existing estimate line items remain the invoice scope; their customer
line totals receive a proportional allocation of the pre-tax subtotal based on
each persisted `lineCost` share of `Estimate.subtotalCost`. Persisted tax is
carried separately into the invoice financial breakdown and is not re-derived
in the invoice module. Each line is rounded to cents and any residual is
assigned to the largest line so itemized lines reconcile exactly to subtotal.
Progress invoices scale the sell total and tax composition by completion
percentage. If explicit non-empty `lineItems` are
provided, they override estimate resolution and keep their supplied values;
custom invoice line items do not use this transfer path.

Invoice line-item field names reflect that invariant: `unitPrice` is the
selling-price unit value and `lineTotal` is the customer-facing allocated line
total. Migration `20260826140000_rename_invoice_line_price_columns` renames the
legacy persisted columns only; it does not alter pricing, invoice states,
payment reconciliation, or tenant/RLS behavior. The documented rollback is the
reverse column rename before redeploying the prior application version.

## Transactional canonical-event invariant (A12.1)

For the six required A12 canonical mutation events — `EstimateStarted`, `EstimateCompleted`, `JobScheduled`, `TechnicianAssigned`, `WorkCompleted`, and `ProposalSent` — the business mutation and durable canonical-event persistence share one database transaction. A required event-persistence failure therefore leaves the corresponding business/lifecycle mutation uncommitted. This atomicity applies to persistence only; event delivery, subscribers, retries, dead-lettering, and replay remain separate asynchronous A8 concerns.

## Privileged overrides summary

- owner/admin schedule conflict override for jobs
- owner/admin reopen completed jobs
- compatibility normalization for legacy role and status values remains active until persisted values are cleaned up in a dedicated migration plan

## Document rendering lifecycle evidence

S022 rendering is presentation-only: proposal, contract, and invoice lifecycle values remain server-derived and are not persisted or reinterpreted by renderers. The current slice emits deterministic UTC dates, safe finite-number fallbacks, canonical HTML status labels, and explicit empty line-item states while preserving authorization and tenant boundaries.

F9 (DES-10, 2026-12-04, branch `feat/f9-pdf-fidelity`) extends the same presentation-only boundary to the Copperline document system: embedded Space Grotesk + Inter, the shared Line Item Table and 5-row Financial Summary, and the per-document section sets (invoice title row/metadata grid/Payment focus/Scope/Payment schedule; contract title row/metadata grid/Scope + Financial/Terms + Customer-action/two signature blocks; proposal Financial Summary/Line Item Table/captioned image/Photo Block/Selections and allowances/Warranty and next steps). No lifecycle state, price, payment, or tenant-access behavior changes; no new endpoints or parameters. Missing summary values render "—", never an invented $0.00. Proposal photo sections are data-gated on caller-supplied bytes (no service loader yet — `ProjectFile.storagePath` is client-supplied and unvalidated). The invoice renders no payment-terms copy because the invoice record carries no terms field. The "Powered by TradeOS" footer defaults ON (F9 §11.2: an org that never saved Brand Studio document settings gets the footer; only a stored `false` opts out). The invoice PDF title row prints the server invoice ID under the number, and page-number stamping no longer opens a trailing page, so the printed count matches the file (F9 §11.1/§11.3, branch `fix/invoice-pdf-fidelity`). Dec 30, 2026 (Billy pixel decisions D5/D7/D9): cover pages carry a small document-type label above the job name, the Selections/Schedule/Change Order estimator block keeps together across page breaks (the estimator email no longer orphans alone on a page), and the contract stage line was dropped as internal workflow language. Presentation only; no endpoint, parameter, lifecycle, or send change.


## Estimate line-item ordering concurrency

Estimate line-item append order is persisted and remains deterministic under concurrent manual or AI/replay-shaped inserts. The implementation serializes allocation on the parent Estimate row without changing estimate lifecycle states.

## S028 estimate-to-proposal workflow

Estimate-backed proposal creation persists the finalized estimate's existing `totalPrice` as the proposal's `finalPrice` when no explicit proposal price is supplied. Draft estimates remain unpriced, and explicit proposal ranges remain ranges rather than being combined with a contradictory derived fixed price.
S028 verifies the existing draft-estimate editing path, deterministic recalculation, finalized-estimate immutability, and proposal generation handoff. It does not add lifecycle states or alter established estimate/proposal transition policy; PR #338 carries the reconciled implementation.

On the pre-beta repair branch, handoff safeguards reject draft-estimate proposal creation, backfill
an unpriced legacy proposal when its estimate is finalized, and remove the PDF
fallback to a live estimate total. Accepted or contract-linked proposals are
not editable through the normal update path. Invoice creation rejects draft
estimates and prefers the accepted proposal's persisted final price.

Contracts capture the accepted proposal amount and a frozen snapshot at
creation. These changes require migration and review before they are live-main behavior; the estimate-version uniqueness migration must run in a write-maintenance window because Prisma applies migrations transactionally. The current product posture is bounded in-app acceptance rather than
certified legal e-signature; any later scope change must use the existing
change-order or replacement-contract decision path.

The public customer portal adds a separate `/customer-portal/*` route group.
Its single-use magic-link access token redeems into a short-lived customer
session. Customer-originated contract signing is limited to the exact pending
contract bound to that session and records customer/session attribution; the
existing `/portal/*` route remains the staff preview.


## S030 dispatcher verification (active)

The dispatcher workspace invokes only the existing canonical Job actions and schedule/assignment routes. It does not add statuses or generic status mutation. Scheduling and rescheduling preserve the existing conflict/override and lifecycle transition rules, and successful mutations refresh the rendered queue and summary.

## Validation runtime compatibility

Strict money-router validation (Dec 27 audit) adds no status or transition: invalid money payloads (unknown keys, coerced/string amounts, fractional cents, negative prices, inverted proposal price ranges) fail with 400 before any lifecycle state is touched. Manual progress-invoice lines now persist the web scaler's verified residual `lineTotal`, so line rows foot the invoice amount at every status.

Status lifecycle vocabulary and transitions are unchanged by the Zod 4 security repair. The comma-separated status helper now declares string input/output constraints for the typed pipeline while preserving literal enum results and absent queries. Exact `false` query values remain false. Legacy UUID-shaped identifiers remain parseable, with source existence, parent scope and transition authorization enforced by the existing services. See `docs/architecture/API_VALIDATION_RUNTIME_UPGRADE.md` for dependency versions, verification and rollback.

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

## Proposal accepted → unscheduled Job handoff (PR #810, merged 2026-11-04)

After a proposal reaches canonical `accepted` status, an owner/admin/dispatcher
can explicitly create a field job with a chosen customer-owned ServiceAddress.
This is a **new Job creation**, not another Proposal status transition.
It preserves the accepted scope/price/terms and estimate provenance on
`Job.acceptedBaselineJson` with unique `Job.sourceProposalId`.
Concurrent conversion attempts serialize and retries reuse the existing job.
A unique-violation race during creation re-reads and returns the existing job
instead of failing.
The new job starts `unscheduled`, with no technician assignments, and follows
the existing scheduling/dispatch/field lifecycle. Contract-signing,
change-order and invoice workflows remain separate; this handoff does not
claim authorization to start work without required contract approvals.
Merged with PR #810 on 2026-11-04. Hosted PostgreSQL/browser acceptance
remains outstanding; authored tests alone are not certification.

## Accepted Job scope integrity — 2026-10-30

A new proposal-derived Job requires nonblank scope stored on the accepted
proposal. Its executable description comes only from that accepted scope, never
from the Project's current `simpleScope`. Missing accepted scope fails closed
with HTTP 409; an existing conversion remains retrievable on an idempotent retry.
The guard does not modify the accepted proposal or create replacement terms.

## Distinct internal offline proposal acceptance — proposed

The existing customer-facing route keeps `sent|viewed -> accepted`. A
separate staff-only, explicitly confirmed `draft -> accepted` route is for
already-approved written scopes/prices that were accepted outside TradeOS.
The actor, approval channel, and note are recorded in the existing
tenant-scoped `proposal.accepted` activity/delivery journal, tagged as
`staff_recorded_offline`. This mode does not manufacture `sentAt`,
`proposal.sent`, a customer signature, or a customer-portal interaction.
Concurrent requests still use a compare-and-swap write scoped to the
authenticated organization; accepted proposals remain immutable. The
downstream `accepted -> contract/job` baseline remains unchanged. Until
deployed and accepted in staging, this is an unshipped PR capability.

## Estimate material checklist export (proposed, 2026-11-13)

A saved Estimate can generate a read-only, price-free materials checklist from explicitly material-classified lines, before or after Estimate finalization. Export does **not** transition Estimate, Proposal, Job, purchasing, or billing state, does not modify source lines or reserve stock, and does not imply that a list has been delivered to a customer. Assemblies are not decomposed; any assembly lines require review before treating the checklist as complete. Finalization and customer proposal lifecycle rules remain unchanged.

2026-12-11 (D-870-2): invoice and contract PDF titles render through `readableAccentTitleColor` — a near-white brand accent falls back to ink instead of an invisible title. No endpoint, lifecycle, or data change.


Malformed-ID handling (2026-12-14, UUID-gate sweep following #1427): UUID path parameters on these routes are rejected with the central Zod `400 Validation failed` before the controller runs, instead of reaching Prisma's UUID columns and returning a generic `500`. Well-formed UUIDs, authorization, and tenant scoping are unchanged.

PDF rendering loads pdfkit lazily at render time (`app/modules/documents/pdfkit-loader.ts`, cached dynamic import; #1440 follow-up). No route, contract, lifecycle, or presentation change: a broken pdfkit/fontkit upgrade would fail only PDF endpoints instead of API cold start. pdfkit remains pinned at 0.20.2 and Dependabot ignores pdfkit `>0.20.2`.

## S081 pricing policy lifecycle

Policy versions move `draft -> active -> superseded` and never backwards
(guard trigger); rollback creates a new version carrying a superseded
version's values rather than reactivating the old row. Exactly one
version holds `active` per org. The governing suggestion is resolved by
effective date over ever-activated versions (latest `effectiveFrom` not
in the future, ties by version; a version superseded before its
effective date never governs), so a future-dated activation takes over
the suggestion only when its date arrives. Estimates are untouched by
activation/rollback; a policy reaches a draft only on explicit author
apply, which snapshots the applied version/values, and manual pricing
edits clear that snapshot. Finalized estimates and downstream proposals/
invoices are immutable snapshots as before.

## Document send email (Lane 1, 2026-12-23)

Real email send (Lane 1, 2026-12-23): invoice send, proposal send, and proposal resend queue customer email through the S074 durable outbox (`invoice_sent` / `proposal_sent` kinds, migration `20261224010000_add_document_email_outbox_kinds`), atomic with the status transition in the request transaction. Send refuses 409 with no linked customer email and 503 when email delivery is not configured, before any mutation — no in-app-only fallback. Invoice totals render cent-exact; proposal totals whole dollars from the verified send-gate snapshot with D2 labels verbatim. No portal link or PDF attachment rides the email. Delivery events record `deliveryChannel: "email"` with the outbox id. See [modules/resend-delivery.md](modules/resend-delivery.md).

## S103 review repairs (2026-12-24, sandbox only)

Succeeded portal refunds and lost-dispute reversals (`payment_refunds`
rows) reduce net paid in the shared invoice financials
(`calculateInvoiceFinancials`), the invoice queue aggregate, project
invoice projections, and the invoice PDF — the original payment row
stays for audit, so a refunded invoice reopens with a truthful
balance everywhere. Pending/failed refunds do not move balances;
terminal refund failure (`refund.failed`/`refund.updated`) releases
its reservation. Checkout attempts and refund reservations commit in
short transactions before any Stripe call and are reused (same
idempotency identity) on retry, so provider timeouts cannot orphan
or duplicate money operations. Connect onboarding returns to the
real `/settings/payments` page, whose authenticated action mints a
fresh account link for expired links. Livemode fence unchanged/OFF.
S102 lifecycle (prep, local only, 2026-12-21): terms are editable under existing proposal rules (immutable after acceptance/contract), revalidated at send/resend/acceptance with mismatch refusal, frozen into a billing plan at acceptance on all three paths (deposit due immediately), and billed/marked-due/waived by contractor action only. Job arrival/completion fire `on_job_start`/`on_completion` due state; approved change orders append adjustment milestones; invoice void reverts its milestone; recorded payments derive partially-paid/paid. No auto-invoice, auto-email, or collection. Lane B (2026-12-25, local/unpushed, no migration): milestone split, clear org defaults, dark fixed-date cron sweep (flag off, no vercel.json entry), credit change orders netted at approval against eligible unbilled milestones (no invoice, no change-order link, scheduled/due, positive; refused when the credit exceeds that eligible total; with no billing plan there is nothing to net against and no adjustment is recorded), contract PDF renders the frozen milestone snapshot; S050 readiness contract written in the backlog + `docs/architecture/S050_LAUNCH_STABILIZATION_PLAN.md` (S050 stays PLANNED behind S048 DONE + READY-slot gates).
S102 lifecycle (prep, local only, 2026-12-21): terms are editable under existing proposal rules (immutable after acceptance/contract), revalidated at send/resend/acceptance with mismatch refusal, frozen into a billing plan at acceptance on all three paths (deposit due immediately), and billed/marked-due/waived by contractor action only. Job arrival/completion fire `on_job_start`/`on_completion` due state; approved change orders append adjustment milestones; invoice void reverts its milestone; recorded payments derive partially-paid/paid. No auto-invoice, auto-email, or collection.

Role coherence (audit findings 7/8/19, Dec 27, 2026, held draft): dispatcher is scheduler-only — `company.manage`/`settings.manage` are owner/admin only, so `requireOrgAdmin()` no longer admits dispatcher/estimator to billing checkout/portal, Athena organization policy, feature flags, settings update, Brand Studio writes, or company-profile update; `dispatch.manage` scheduling is retained. Admin passes every CRM role gate (equipment, service agreements, import, company read, notes, payments). `requireRoles()` normalizes estimator→dispatcher; viewer is never normalized to technician on write gates (read-only, proven by closeout/project-task tests). Expenses: reads `billing.read`, create/update/receipt owner/admin/dispatcher/technician (estimator denied, matching jobs-RLS visibility), void owner/admin only. Technicians capture photos (image only) and site visits only on actively assigned jobs (no scheduling/rescheduling, no deletes), backed by policy-only migration `20261227120000_role_coherence_technician_capture` (manifest 117). DB residue: `current_app_can_administer()` still admits dispatcher for tables that use it directly; the API gate above is the enforced boundary until a follow-up RLS narrowing.
<!-- ci-fix-dec27-draft-train -->
## Pending draft changes affecting this document (2026-12-27)

As of 2026-12-27, the following draft PRs were `status:do-not-merge` — not merged, deployed, or enabled — and would affect the subject of this document if they later pass review/CI and merge. Until then, implementation status on `main` is unchanged; each merging PR must update this document to record its shipped behavior.

| Draft PR | Title |
| --- | --- |
| #1638 | feat(518): catalog price-freshness surfacing + estimate-line recipe snapshots |
| #1641 | feat(documents): Copperline print/style/remaining + Brand Studio document settings (dark) |
Draft note (2026-12-27, Copperline pixel-pass defects, stacked on #1669, status:do-not-merge): proposal/contract PDFs omit placeholder terms/payment-schedule sections when unsupplied, proposal subtotal foots to displayed lines, D2 label prints once, invoice PDFs drop raw UUID with Progress/Final titles. Not merged/deployed/enabled.

Note (2026-12-28, Train C-M2): S103 dispute lifecycle surface lands dark/sandbox only (#1662, portal-silent, gated re-request never auto-sent, livemode constrained false); field offline note outbox lifecycle lands dark (#1661/#1702, clientMutationId dedupe, SW app-shell). No lifecycle is enabled in production by this batch; staging apply proof post-merge, production migration approval Billy's click.

Note (2026-12-29, Tier 2 batch C, held draft): dark field outbox lifecycle — a transport-failure retry now schedules the next flush with the existing exponential backoff (5 min cap, attempt cap parks), instead of waiting for another online event; ABC delta lifecycle ends partial without advancing the watermark when provider totals do not reconcile. Nothing enabled or sent.

Note (2026-12-30, D10 estimator hybrid, held draft): the estimator printed on an issued proposal/contract is frozen at send/creation (frozen null = issued with none) and does not change when Settings later changes; legacy snapshots without the field fall through to live layers. No lifecycle state changes.

## Cross-workflow status continuity (S070, 2026-12-30)

A lifecycle status reads identically wherever it appears — Today, CRM,
Projects, Estimates, Dispatch, Field, customer portal, and financial
surfaces — because every surface renders the canonical domain label
(`lifecycleStatusLabels`/`getStatusLabel`, web via `formatStatusLabel`).
Notable pinned wordings: `pending_signature` → "Awaiting Signature",
`changes_requested` → "Changes Requested", `partially_paid` →
"Partially Paid", `todo` → "To Do", `on_site` → "On Site". Lifecycle
values and transitions are unchanged; this is label coherence only.

Jan 2, 2027 (D10 invoice freeze + portal display): invoice lifecycle unchanged; the per-invoice estimator override is editable while draft, freezes (override > Settings default) inside the locked draft → sent transition, and later Settings/override edits never rewrite the issued invoice PDF or portal display. Draft/legacy invoices fall through live.

Dec 31, 2026 (D10 override persistence): proposal lifecycle unchanged; the per-proposal estimator override is edited with the other proposal text in the review form, freezes at send, and a post-send edit is invisible until a re-gated resend.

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

> Jan 1, 2027: invoice payment lifecycle balance/status derivation is shared cent arithmetic (`balance.ts`): net paid = recorded payments − succeeded refunds; derived status paid/partially_paid/sent from the same numbers office and portal display.

> Jan 1, 2027 (lane I): price-review lifecycle — attestation binds priced-line revision, line edits clear it on recalculate, send gate refuses stale/unbound review until re-reviewed; supplier approval lifecycle stamps evidence observation date, never approval time.
