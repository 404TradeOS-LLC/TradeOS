---
status: current
owner: platform
last_verified: 2026-08-29
source_of_truth: false
related_code:
  - app/modules/contracts
  - app/backend/routes/contracts.routes.ts
  - web/src/app/(app)/projects/[id]/contracts
  - web/src/app/(app)/portal/contracts
---

# Contracts

## Private logo bytes in contract PDFs

Contract PDF generation may include the authenticated organization's current validated private `logoUrl` PNG/JPEG from `SettingsAssetUpload` via a server-only bounded Storage lookup. No arbitrary URL is fetched; missing or invalid images retain the company name and signatures. Lifecycle/authorization unchanged; acceptance awaits staging and protected environment provenance.

## Contract PDF logo byte rendering

The PDFKit contract renderer supports an optional bounded trusted PNG/JPEG logo byte buffer. It does not fetch arbitrary logo URLs. The existing organization company-name, colors, signature fields, and workflow remain unchanged. PR #873 implements the organization-scoped private Storage loader. Protected staging credentials and a seeded logo asset are still needed for real PDF acceptance; missing bytes preserve text-only branding pending #870.

## Purpose

Own contract creation from accepted proposals, signature capture, voiding rules, document generation, and event history.

## Source code locations

- `app/modules/contracts/*`
- `app/backend/routes/contracts.routes.ts`
- `web/src/app/(app)/projects/[id]/contracts/**`
- `web/src/app/(app)/portal/contracts/**`

## Core models

- `Contract`
- `ContractEvent`

## Routes

- `/api/v1/contracts/*`

## Permissions

See [RBAC_MATRIX.md](../RBAC_MATRIX.md).

## Lifecycle and statuses

See [WORKFLOW_LIFECYCLES.md](../WORKFLOW_LIFECYCLES.md).

## Emitted activity events

- contract creation, signing, and voiding write contract event history
- signing and voiding use organization-scoped status-conditional writes so
  competing stale mutations fail closed; repeated voiding is rejected
- authenticated staff contract requests execute inside the shared
  `databaseSession` transaction, and customer-portal contract requests execute
  inside `customerPortalDatabaseSession`; the Prisma proxy therefore routes
  the status mutation, `ContractEvent`, and activity-timeline writes through
  the same request-scoped transaction

## Frontend surfaces

- `/projects/[id]/contracts/[contractId]`
- `/portal/contracts/[contractId]`
- `/customer-portal/contracts/[contractId]`

## Branded document generation

Contract PDFs resolve company identity, contact details, accent colors, and
optional license/insurance/bonding footer signals from the authenticated
organization's canonical Brand Studio data. Missing optional profile values
use deterministic defaults. Contract route shape, permissions, organization
scoping, and forced RLS remain unchanged; the pre-beta repair adds an
agreed-value snapshot and retains signature metadata as explicitly reported
in-app acceptance evidence.

### Copperline contract sections — F9 (2026-12-04, branch `feat/f9-pdf-fidelity`)

The contract PDF now renders the Copperline document sections (DES-10 F9) with embedded Space Grotesk + Inter: a title row with status, a 4-item metadata grid (Project / Customer / Contract Date / Agreed Amount), Scope beside a fixed-height Financial panel, Terms stacked above the Customer-action panel (stacked, not side columns, because terms text can run for pages), and two side-by-side signature blocks (contractor + customer) guarded by a no-split `ensureSpace` check. The header repeats on later pages and every page is stamped `PAGE 01 / 03`. Pinned by `app/tests/documents.pdf.test.ts` (Copperline contract sections) and `app/tests/pdf-copperline.test.ts`. The former Datum Navigation stage line (`Created → Pending signature → Signed`) was dropped Dec 30, 2026 (Billy pixel decision D9: internal workflow language does not belong on a customer document); the title-row status still shows where the contract stands.

## Executed-agreement integrity

Contract creation requires an accepted proposal with a non-null final price.
The contract stores that agreed amount and a JSON snapshot of the proposal
scope, assumptions, exclusions, timeline, payment schedule, and terms. The
snapshot is the document source for contract PDF scope rendering; later
proposal edits are rejected once the proposal is accepted or has a contract.
Scope changes use the existing change-order path rather than mutating the
executed proposal. This remains bounded in-app acceptance under ADR-007; it is
not certificate-backed or certified e-signature.

Portal signature records include the browser-reported network value and
user-agent when the web action can provide them. The values are retained as
reported metadata and do not constitute identity verification.

Staff signing is governed in-person signing (audit finding 5, Dec 27 2026):
the customer must be present and sign on the staff device with a typed name
plus a valid drawn signature (parity with staff proposal acceptance), and
the staff actor must explicitly attest the customer was present
(`customerPresentAttested: true`, enforced in the controller schema and the
service). The `contract.signed` audit event records
`source: "staff_recorded_in_person"`, the attestation, and the attesting
user; staff IP/user-agent are never recorded as the signer's. Signing for an
absent customer is refused — the portal route above is the remote path.
Voiding requires a stated reason (3-500 characters), recorded as
`voidReason` in the `contract.voided` audit event; the web UI confirms with
the reason before submitting.

The public customer route may sign only a pending contract whose project is
owned by the redeemed portal session's customer. The backend re-derives the
signer email from that customer record, records `actorType: customer_portal`,
customer id, and portal session id in the contract event, and uses a dedicated
RLS policy rather than a staff role. Replay, cross-customer, and cross-tenant
requests fail closed.

## Tests

- `app/tests/contracts.service.test.ts`
- `app/tests/documents.pdf.test.ts` — F9 Copperline contract sections (title row/status, metadata grid, scope + financial (stage line dropped, D9 Dec 30), customer action, two signature blocks, header repeat + page numbers)
- `app/tests/pdf-copperline.test.ts` — shared Copperline table/summary/fonts
- `app/tests/invoice-contract-history.migration.test.ts`
- `app/tests/documents.branding.test.ts` — canonical organization-brand resolution and safe fallback/color behavior
- `app/tests/customer-portal.service.test.ts`
- `app/tests/customer-portal.migration.test.ts`

## Known limitations

- the database still stores `pending_signature` as the pre-signature status; the check constraint has never accepted canonical `draft`/`sent`/`viewed`. PR #276 (S010, merged 2026-08-23 as `fcbf1fff342053d854ad73667c54a5e44c1bbfb6`) normalizes the API surface (`toDTO()` returns canonical `sent`) without a schema migration — see `docs/architecture/S010_CONTRACT_LIFECYCLE_PLAN.md`.
- historical contracts may have a null agreed amount and snapshot; the additive contract-integrity migration backfills no invented legal or commercial value
- `ContractsService` relies on the repository's request-scoped database-session
  boundary for transaction atomicity rather than opening a nested service-local
  transaction. Direct service calls outside an authenticated/request database
  session do not gain that request-level transaction automatically; production
  HTTP and customer-portal routes do.

## Deferred work

- any third-party e-sign integration beyond the current in-app signature capture

## Last verified date

2026-08-29

## S022 rendering boundary

Contract PDF rendering preserves the existing authenticated organization-scoped route and signature semantics. The S022 slice uses deterministic UTC dates, renders an explicit fallback when terms are empty, and leaves contract lifecycle state and in-app signature policy unchanged.

2026-12-11 (D-870-2): invoice and contract PDF titles render through `readableAccentTitleColor` — a near-white brand accent falls back to ink instead of an invisible title. No endpoint, lifecycle, or data change.


Malformed-ID handling (2026-12-14, UUID-gate sweep following #1427): UUID path parameters on these routes are rejected with the central Zod `400 Validation failed` before the controller runs, instead of reaching Prisma's UUID columns and returning a generic `500`. Well-formed UUIDs, authorization, and tenant scoping are unchanged.

PDFKit is loaded lazily via `app/modules/documents/pdfkit-loader.ts` (cached dynamic import) at render time, not at module import, so a broken pdfkit/fontkit upgrade fails only PDF endpoints instead of API cold start (#1440 follow-up; pdfkit pinned 0.20.2, Dependabot ignores `>0.20.2`).

S102 (prep, local only, 2026-12-21): contract creation references the frozen billing plan (`billingPlanId` + cent-exact milestone snapshot) instead of keeping a second schedule copy to drift; the legacy `paymentSchedule` snapshot field remains for continuity. Contract lifecycle, signing, and immutability rules are unchanged. Lane B (2026-12-25, local/unpushed): the contract PDF now renders that frozen milestone snapshot as a whole-dollar Payment schedule section (plus the snapshot payment-terms note); legacy contracts without a snapshot render no schedule, and live billing-plan state is never read at PDF time.

## Frozen accepted text — 2026-12-28

Contract creation copies the customer-visible text frozen at the gated proposal send (company name, scope, assumptions, exclusions, timeline — frozen nulls included) into the contract snapshot, never unsent live edits. Terms follow the same frozen source, except a frozen null terms value falls back to the default contract terms (not the live edited terms), and an explicit `termsText` input takes precedence over both. Legacy snapshots without text fields fall back to the live proposal fields.
S102 (prep, local only, 2026-12-21): contract creation references the frozen billing plan (`billingPlanId` + cent-exact milestone snapshot) instead of keeping a second schedule copy to drift; the legacy `paymentSchedule` snapshot field remains for continuity. Contract lifecycle, signing, and immutability rules are unchanged.

<!-- ci-fix-dec27-draft-train -->
## Pending draft changes affecting this document (2026-12-27)

As of 2026-12-27, the following draft PRs were `status:do-not-merge` — not merged, deployed, or enabled — and would affect the subject of this document if they later pass review/CI and merge. Until then, implementation status on `main` is unchanged; each merging PR must update this document to record its shipped behavior.

| Draft PR | Title |
| --- | --- |
| #1641 | feat(documents): Copperline print/style/remaining + Brand Studio document settings (dark) |
Draft note (2026-12-27, Copperline pixel-pass defects, stacked on #1669, status:do-not-merge): proposal/contract PDFs omit placeholder terms/payment-schedule sections when unsupplied, proposal subtotal foots to displayed lines, D2 label prints once, invoice PDFs drop raw UUID with Progress/Final titles. Merged dark; not enabled.

Note (2026-12-30, D10 estimator hybrid, merged via integration batch): contract creation freezes the estimator (proposal's frozen send estimator wins, else current Settings default) into `snapshotJson`; contract PDF renders the frozen value over live Settings. Merged dark; not enabled.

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
