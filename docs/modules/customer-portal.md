---
status: current
owner: platform
last_verified: 2026-12-06
source_of_truth: false
related_code:
  - web/src/app/(app)/portal
  - web/src/app/customer-portal
  - app/modules/customer-portal
  - app/backend/routes/customerPortal.routes.ts
  - web/src/app/actions/proposals.ts
  - web/src/app/actions/contracts.ts
  - web/src/app/actions/invoices.ts
  - web/src/lib/document-workflow.ts
---

# Customer Portal

## Public access views — Figma parity slice (proposed 2026-10-14)

The public access confirmation and generic access-error route use the same customer-only visual shell, based on the approved responsive Figma states. The confirmation explicitly preserves `POST /customer-portal/access/redeem`; neither the pending raw secret nor an alternate redemption path enters the rendered page. Invalid/expired/replayed/revoked cases continue through one non-enumerating public error view. Recovery instructs the customer to ask the contractor for another invitation; the view has no self-service issuing or retry control.

This does not authorize any new public write, change the server-owned session lifecycle, or establish successful browser certification. The intended change affects only frontend presentation and source-level regression assertions; S059 security evidence remains independently required.

## Purpose

Provide staff-accessible previews and a customer-scoped public document portal for proposals, contracts, invoices, and project summaries.

## Source code locations

- `web/src/app/(app)/portal/**`
- `web/src/lib/document-workflow.ts`

## Core models

- portal pages consume `Project`, `Proposal`, `Contract`, `Invoice`, and their history DTOs

## Routes

- `/portal/projects/[id]`
- `/portal/proposals/[proposalId]`
- `/portal/contracts/[contractId]`
- `/portal/invoices/[invoiceId]`
- `/customer-portal/access?token=...`
- `/customer-portal/access/confirm`
- `/customer-portal`
- `/customer-portal/projects/[id]`
- `/customer-portal/proposals/[proposalId]`
- `/customer-portal/contracts/[contractId]`
- `/customer-portal/invoices/[invoiceId]`
- In-app project messages on `/customer-portal/projects/[id]` — built local/dark behind `PROJECT_MESSAGING_ENABLED` (2026-12-26 prep); while off the portal capability copy still states messaging is not a current public capability, and the backend message endpoints 404. See [projects.md](projects.md).

## Permissions

The `/portal/*` preview depends on the staff session. The `/customer-portal/*`
surface uses a separate customer magic-link principal: a single-use hashed
access token redeems to a short-lived hashed session cookie, and every backend
request carries the server-side organization/customer scope in a dedicated
portal database session. Public resource checks require the requested project
to belong to both that organization and customer. Staff may revoke an issued
access value; revocation also invalidates every portal session redeemed from
that value. Opening the emailed URL does not redeem it: the GET stores the
validated opaque value in a ten-minute HttpOnly, path-scoped pending cookie,
redirects to a token-free confirmation URL, and requires an exact-origin POST
before calling the single-use redemption endpoint. This prevents automated
email scanners and link previews from consuming the invitation. See
[ADR-010](../decisions/ADR-010-customer-magic-link-portal.md), [RBAC_MATRIX.md](../RBAC_MATRIX.md), and [S018 readiness plan](../architecture/S018_CUSTOMER_PORTAL_AUTHENTICATION_PLAN.md).

## Lifecycle and statuses

Portal timelines render proposal delivery history, contract events, and invoice delivery history. See [WORKFLOW_LIFECYCLES.md](../WORKFLOW_LIFECYCLES.md).

## Governed proposal approval + signature (DES-10-F7)

The public portal proposal page (`/customer-portal/proposals/[proposalId]`)
is no longer read-only. While the proposal is `sent`/`viewed` it renders an
approval form (`PortalProposalApprovalForm`): a review confirmation ("I have
reviewed the scope, allowances, and terms."), the customer's full name, and a
drawn signature (`SignaturePad`, shared with contract signing). Acceptance
requires all three — the submit stays disabled until the pad holds ink, and
the server re-checks every requirement: the signature data URL must decode
to an actual image, not a bare `data:image/` prefix. The form carries the
rendered revision as a hidden `expectedUpdatedAt` (the proposal's
`updatedAt`), so a staff edit after the page rendered is a 409 and the
customer re-reviews before answering; the decline form carries it too. A
separate decline form takes an optional reason (≤ 500 chars). Once answered,
the page renders the recorded response instead of the form (signed by +
date, or declined + reason), so a refresh cannot re-submit it. The accepted
state displays the recorded signature image alongside the acceptance line when
the proposal includes a signature. Older accepted proposals without a
signature display only the acceptance line.

The server path is `acceptPortalProposalAction` /
`declinePortalProposalAction` (`web/src/app/actions/proposals.ts`) →
`POST /api/v1/customer-portal/proposals/:id/accept|decline` →
`CustomerPortalService.acceptProposal` / `declineProposal` →
`ProposalsService.acceptAsPortalCustomer` /
`declineAsPortalCustomer`. The signer email is the customer record's email on
file, never a form value. The authenticated `(app)/portal` accept/decline
surface is unchanged and separate. See
[proposals.md](proposals.md) and the DES-10-F7 amendment in
[ADR-010](../decisions/ADR-010-customer-magic-link-portal.md).

## Verified-snapshot Investment + D2 labels (send-path §5, §12 Q5 — 2026-12-06)

Both proposal views — the public customer page
(`/customer-portal/proposals/[proposalId]`) and the staff portal preview
(`/portal/proposals/[proposalId]`) — render the Investment through the
shared `ProposalInvestment` component
(`web/src/components/proposals/proposal-investment.tsx`, resolver
`web/src/lib/proposal-investment.ts`), so the customer and the contractor
read the same record. When a verified snapshot exists (frozen at the last
gated `send` / `acceptOffline` / `resend`, see the send-path design
`docs/athena/roadmap/customer-estimate-send-path-design.md` §2), the
portal shows the snapshot's frozen amounts instead of the live proposal
amounts: a final price renders with the snapshot's total label, and a
price range renders both frozen endpoints ("$low – $high") with each
endpoint's range label. Identical labels render once. Drafts and
proposals sent before the gate landed have no snapshot and fall back to
the live amounts, without labels. Per-line labels have no portal amount
to attach to — the portal shows the Investment and the allowances, not
the estimate lines — so a line claim reaches the customer through the
derived total label (§6: the total carries the weakest input's label),
and each allowance carries its own label in the selections &
allowances list. This is rendering only: no gate, checklist, or schema
change. The §12 founder decisions (2026-12-06) keep the gate label-only
(Q5: finish the portal labels first, do not flip to refuse-only).

## Closeout handoff

The customer-portal project page has a read-only closeout handoff section (S069): the closeout status, readiness checklist, resolved punch summary, warranty records as stored, and a link to the rendered closeout document. The handoff comes from `CustomerPortalService.getProject` (`closeout` field) and is scoped to the owning customer through the existing portal session; a foreign project 404s before any closeout read. The portal has no closeout write. When no closeout exists yet, the section says the contractor has not shared a handoff for the project. The scoping is also enforced at the database boundary (restrictive `*_customer_portal_scope_policy` on each closeout table), and the checklist's completed-job evidence comes from the narrow read-only `app_completed_job_ids_for_project()` probe because a portal session cannot read jobs — so a handed-off project correctly shows its completed-job artifact present. Each warranty row shows the recorded expiry ("Coverage ends …", from `endsAt`) and "Not recorded" when none was recorded.

## Invoice presentation

The portal project view lists all organization-scoped invoices for the project,
including total, recorded paid amount, derived balance due, due date, and
status. The invoice detail view shows the same server-derived values and a
sanitized history of recorded payments. Pending or failed payment rows are not
counted or displayed, and the portal does not expose the internal payment-
recording mutation or invent a pay-now action.

Staff preview PDFs continue to use the authenticated document proxy. Public
PDFs use `/api/customer-portal/*`, which forwards only the HttpOnly portal
session to the backend. The same catch-all forwards POST only for the three
backend portal-session mutations (proposal accept/decline, contract sign),
behind the same-origin mutation guard, with server-observed signature
IP/UA attribution stamped over any client-supplied values; every other
POST is 405, so no other portal mutation (change-order decision, closeout
write, redeem, access-token issue/revoke) is reachable through the
portal-session cookie surface. The server-side document generators resolve canonical
organization branding; no client-selected organization is accepted.

Portal invoice loading uses the shared document-detail skeleton with an
accessible loading status and a valid two-column ratio at wide-screen sizes;
the loading state does not alter invoice data, permissions, or payment
behavior.

## Proposal review actions

`/portal/proposals/[proposalId]` uses the existing staff session-token path for
proposal reads and mutations. The public customer surface is read-only for
proposal documents in this slice. Customer-originated mutation is deliberately
limited to signing a pending contract through the dedicated portal policy.

## Tests

- backend authentication and tenant-boundary behavior is covered by `app/tests/auth.middleware.test.ts`, `app/tests/jwt.local.test.ts`, and the live PostgreSQL assertions in `app/tests/rls.integration.ts`
- portal access-token/session replay, customer/tenant scoping, and portal-only contract signing are covered by `app/tests/customer-portal.service.test.ts` and `app/tests/customer-portal.migration.test.ts`
- public portal pages and PDF routes keep portal session tokens server-side; no client-selected organization is accepted
- the web access-gate regression checks pin non-consuming GET behavior, exact-origin POST redemption, pending-cookie cleanup, and the absence of a raw-token form field
- focused web validation rejects absent, malformed, or expired backend redemption payloads before setting the HttpOnly session cookie; service denial checks cover invalid/revoked/expired secrets, customer and organization ownership for each document and PDF, and draft exclusion

S059 still requires live authenticated browser, real PostgreSQL/RLS, and retained
redaction-safe security evidence. Never retain a raw access URL, response body,
cookie, or request header in screenshots, recordings, console logs, traces, CI
artifacts, or test fixtures. Record only opaque test-case labels and outcomes.

## Known limitations

- S018 shipped the staff-session hardening; ADR-010 now adds a separate customer magic-link principal for `/customer-portal/*`. Raw access values are single-use and hashed, sessions are short-lived and hashed, and customer/tenant scope is rechecked on every public resource request.
- Contract portal presentation now includes the frozen agreed amount and snapshot-backed scope when available; it does not change the staff-session gate.

## Deferred work

- customer proposal accept/decline actions remain a separate slice; the public identity, server-side access-link delivery, scanner-safe confirmation gate, and contract-signing boundary are implemented here

## Last verified date

2026-09-21 (scanner-safe server-side portal access delivery)

## Access-link delivery

The staff-only `POST /api/v1/customer-portal/access-tokens` endpoint creates a single-use, customer-scoped token and schedules a server-side transactional email through `EmailService.sendCustomerPortalAccess`. The raw token is never written to logs or server-side persistence; production delivery requires `RESEND_API_KEY`, `EMAIL_FROM`, and an HTTPS `APP_BASE_URL`. The HTTP response may still expose the raw token to the authenticated staff caller for controlled staging and UI flows, but browser code must not send the email or persist it in script-readable storage.

The emailed URL first reaches a non-consuming GET. TradeOS validates the token
shape, places it in a short-lived HttpOnly cookie restricted to the access
path, and redirects to `/customer-portal/access/confirm` so the token is no
longer visible in the address bar. The confirmation button submits an
exact-origin POST; only that POST calls the backend redemption endpoint, clears
the pending cookie, and establishes the short-lived portal session. Automated
GETs therefore cannot spend the invitation.

## Staff-only offline acceptance audit privacy (unreleased feature branch)

The authenticated internal Proposal DTO may include a staff-supplied note recording an
in-person/phone/signed-copy approval. Customer-portal project summaries and proposal
detail redact **all private metadata and internal actor/recipient identifiers** on events tagged
`source: staff_recorded_offline`, retaining only the source marker needed to
show the correct timeline label. The internal journal remains intact for
authorized staff; the portal neither displays the staff note nor implies that
an email or electronic signature exists. Access checks against the
authenticated organization and customer remain unchanged. Portal/PDF
projections require staging acceptance before release.

## Legacy staff portal deleted (2026-12-27, draft PR #1681)

The authenticated staff preview under `web/src/app/(app)/portal/**` (`/portal/projects/[id]`, `/portal/proposals/[proposalId]`, `/portal/contracts/[contractId]`, `/portal/invoices/[invoiceId]`) is deleted, with its proposal actions component, portal redirect branches in `web/src/app/actions/proposals.ts`, the `/portal/:path*` proxy matcher entry, and staff links into it. Staff could mark viewed / accept / decline as the customer there; that surface no longer exists. The magic-link `/customer-portal/*` portal, its accept/decline path, and the verified-snapshot Investment rendering on the customer page are unchanged. Route lists above describing `/portal/*` are superseded by this note.
