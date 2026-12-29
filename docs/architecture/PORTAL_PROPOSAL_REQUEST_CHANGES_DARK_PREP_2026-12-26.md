# Portal proposal Accept / Decline / Request changes — dark prep + pixel-acceptance checklist

Date: 2026-12-26. Lane posture: **local, dark, unpushed, zero deploys.**
Base: `origin/main` `2e0b3f224` (local ref; not re-fetched this lane).
Branch/worktree: `prep/portal-proposal-request-changes-dec26` in
`~/workspace/tradeos-portal-request-changes-dec26`. No customer money, no
email/send executed, synthetic-only verification. Serving was paused
(Vercel fair-use) at lane start, so no staging/production pixel proof is
claimed here — the checklist below is for serving restore.

## What already existed on main (do not rebuild)

Governed portal Accept/Decline (DES-10-F7) is already live-shaped on main:

- `POST /api/v1/customer-portal/proposals/:id/accept` — review checkbox +
  printed name + drawn signature (magic-byte validated), revision-bound via
  `expectedUpdatedAt`, signer email from the customer record, narrow portal
  RLS policy + column-pinning trigger, project `estimating -> awarded`.
- `POST .../decline` — optional reason (≤500), same scoping, project
  deliberately untouched.
- Web: `PortalProposalApprovalForm` on
  `/customer-portal/proposals/[proposalId]`, token-scoped server actions
  only (never staff routes).

The missing third response was **Request changes**. That is what this lane
built, dark.

## What this lane built (dark)

New status `changes_requested` (canonical in `app/domain/contracts.ts`:
`sent|viewed -> changes_requested -> sent|declined`), required customer
note 1–1000 chars, no signature, no project change, no email, no money.

- API: `POST /api/v1/customer-portal/proposals/:id/request-changes`
  (`{ note, expectedUpdatedAt? }`) →
  `CustomerPortalService.requestChangesProposal` →
  `ProposalsService.requestChangesAsPortalCustomer`. Same governance as
  decline: org/customer token scope (404 otherwise), revision-bound (409 on
  stale), conditional update on `sent|viewed`, delivery/activity event
  `proposal.changes_requested` (`deliveryChannel: "portal"`).
- Schema/migration `20261226010000_add_portal_proposal_request_changes`
  (manifest regenerated, 116 → 117): additive
  `proposals.change_request_note` + `changes_requested_at`, widened
  `proposals_status_check`, replaced portal response policies and the
  `enforce_customer_portal_proposal_response` trigger (magic-bytes body
  plus the `changes_requested` branch; accept/decline must keep the new
  columns null; old change columns must be null, i.e. a cleared cycle).
- Staff cycle: lifecycle panel shows the note + timestamp and offers
  "Resend revised proposal" / duplicate. `resend()` now accepts
  `changes_requested` and clears
  `respondedAt/changeRequestNote/changesRequestedAt` so the next portal
  response passes the trigger's `responded_at is null` guard; the note
  survives in the delivery event. `markViewed()` no-ops on
  `changes_requested` instead of flipping it back.
- Web: third form section in `PortalProposalApprovalForm` ("Request
  changes", note required, submit disabled until non-empty, copy states
  nothing is accepted and no payment is due), portal page
  `changes_requested` recorded-response state, staff panel state, status
  badge ("Changes Requested", warning tone), timeline event title
  "Changes requested".

### Dark flag (both halves required)

`PORTAL_PROPOSAL_REQUEST_CHANGES_ENABLED=true` (true-only) must be set in
**both** environments:

- API off → endpoint returns **503 before any read/write**.
- Web off → form section is not rendered (`requestChangesEnabled` prop,
  default `false`; page reads the web env server-side).

Applying the migration alone enables nothing. Do not set either flag until
the staging proof below passes; production enablement is a separate,
explicit step after that.

### Known gaps / deliberate non-goals

- No staff notification (email/push/Athena) on request-changes — staff see
  it on the proposal/project surfaces and timeline. Notification design is
  a follow-up, not silently added here.
- No per-line/section change requests; one free-text note only.
- Staff `reject()` from `changes_requested` is not wired (transitions table
  allows `changes_requested -> declined`, but the staff panel offers
  resend/duplicate only). Decide before enablement if staff need a direct
  close-out.
- Figma: no approved portal frame for this third response was identified
  this lane (the "blocked frame" target could not be verified from the
  repo); the section reuses the existing approval-card composition
  (border-top section, label, helper copy, full-width button) so it can be
  pixel-checked against the existing Accept/Decline sections. If a Figma
  frame exists, reconcile spacing/copy against it before enablement.

## Local verification (this lane)

- `web`: `node --test src/components/proposals/portal-proposal-approval.test.ts`
  — 9/9 (includes new dark-gate/note/token-scope assertions).
- `app`: `npx jest --runInBand tests/proposals.portal-acceptance.test.ts
  tests/domain.contracts.test.ts` — 41/41 (includes: dark 503 with zero
  reads/writes, note recorded + project untouched, note bounds, draft/
  accepted 409, stale revision 409, foreign customer 404).
- Migration manifest check: 117 tracked folders match.
- `app`: `NODE_OPTIONS=--max-old-space-size=4096 npx tsc --noEmit` — pass
  (plain `tsc` OOMs at the default heap in this VM; retry with the flag).
- `web`: `npx tsc --noEmit` — pass; `npx eslint` on the seven touched
  web files — pass. Full web build not run this lane.

Not verified locally: live RLS/trigger behavior (needs a real Postgres
with the migration applied — staging), signed-in portal flow, pixel
acceptance. None claimed.

## Pixel-acceptance checklist — run when serving restores

Preconditions: staging serving the exact candidate SHA; migration applied
on staging; synthetic customer/project/proposal only (`example.com`,
"Delete Me" naming); flag set on staging API **and** web; Billy watching
for any signed-in proof (approval prompts expire ~3 min). Capture at
**390 / 768 / 1024 / 1440**, light + dark, no clipping/overlap, tap
targets ≥44px, focus visible, errors announced.

Portal proposal page (`/customer-portal/proposals/[id]`, status `sent`):

- [ ] Approval card order: Accept (checkbox, name, signature pad, button
      disabled until all three) → Decline (optional reason) → Request
      changes (note, button disabled until non-empty). Whole-dollar
      investment, D2 labels intact, selections/allowances + payment
      schedule unchanged from pre-lane rendering.
- [ ] Signature pad: draw/clear at 390, no scroll-jacking, ink retained
      on rotate/resize; typed-name-only cannot submit.
- [ ] Request changes: empty/whitespace note cannot submit; 1000-char cap
      enforced; helper copy "does not accept… no payment is due" visible
      without truncation at 390.
- [ ] Submit request-changes (synthetic): lands on recorded state —
      "Changes requested on <date/time>", note verbatim (line breaks
      preserved), badge "Changes Requested", timeline "Changes requested",
      no Accept/Decline/Request form shown, PDF download still works.
- [ ] Reload + second portal session: same recorded state (no duplicate
      response possible); direct POST replay → 409.
- [ ] Stale revision: staff edits proposal after portal render, submit →
      409 with readable error, form state retained, nothing recorded.
- [ ] Foreign/expired/revoked portal token → access-required state, no
      proposal data, no response recorded.

Staff proposal page (same synthetic proposal):

- [ ] Lifecycle panel: "Customer requested changes on …", note verbatim,
      stage description + badge correct at all four widths; timeline shows
      the portal event.
- [ ] Revise + "Resend revised proposal" (synthetic recipient only):
      status back to `sent`, note/responded fields cleared, history event
      retained; portal page shows the full Accept/Decline/Request form
      again for the new revision.
- [ ] Second cycle: portal Accept with signature still works after a
      request-changes cycle (trigger `responded_at` guard), project
      awarded; separately, Decline after a cycle records reason and does
      not un-award.

Flag-off regression (staging, flag unset in both envs):

- [ ] Portal page shows Accept/Decline exactly as before (no Request
      changes section, no layout shift vs pre-lane screenshots).
- [ ] Direct POST to `.../request-changes` → 503, proposal unchanged,
      no delivery/activity event written.

Enablement gate (after all boxes pass on staging): Billy's explicit word
for production flag + production migration approval click; set API and
web flags together; re-run the 390/1440 portal checks on production with
a synthetic record only. Rollback = unset both flags (endpoint 503s, UI
hides; recorded `changes_requested` rows remain readable and staff can
still resend/duplicate).
