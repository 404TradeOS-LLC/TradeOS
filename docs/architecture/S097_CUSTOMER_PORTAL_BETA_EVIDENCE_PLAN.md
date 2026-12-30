---
status: current
owner: platform
last_verified: 2026-12-30
source_of_truth: true
related_docs:
  - docs/SPRINT_BACKLOG.md
  - docs/testing/BETA_EVIDENCE.md
  - docs/testing/S097_PORTAL_EVIDENCE.md
  - docs/testing/S059_CUSTOMER_PORTAL_EVIDENCE.md
  - docs/architecture/S074_DURABLE_AUTH_PORTAL_EMAIL_DELIVERY_PLAN.md
related_code:
  - app/modules/customer-portal/service.ts
  - app/backend/routes/customerPortal.routes.ts
  - app/scripts/beta-evidence/s097-portal-evidence.mjs
  - app/scripts/beta-evidence/lib/s097-portal.mjs
---

# S097 — Customer Portal Beta Evidence Plan

## Outcome

S097 produces the retained end-to-end customer portal evidence explicitly
absent from the beta suite: issuance/delivery, redemption, proposal
decision, contract signature, invoice view/payment handoff, expiry,
replay, revocation, and cross-tenant denial passing in one isolated run
(backlog acceptance, verbatim). It certifies shipped behavior only; it
adds no portal feature, schema, provider, or payment path (portal
self-pay remains S103).

## Readiness reconciliation (2026-12-23)

- Dependencies S054, S055, S058, S059, and S074 are all DONE (retained
  runs cited in each sprint's backlog Evidence). S097 is
  dependency-eligible and next in backlog order behind sole-READY S094.
  This plan and the bounded scenario implementation were prepared
  deployment-free at the founder's Dec 23 direction ("Can anything be
  prepped?") while the Vercel deployment guard held merges. Update
  2026-12-30: the scenario was rebuilt onto current main and merged dark
  (operator-triggered, staging-only, nothing sent or enabled); S097 is
  `IN_REVIEW`, not DONE — no retained evidence run exists yet, and the
  retained full staging PASS at the exact promoted SHA remains the DONE
  gate behind the S094 evidence order. S094 remains sole READY.
- Overlap classification `NEW_WORK_REQUIRED`. Existing seams on main:
  S054 certifies proposal send + portal accept/decline, S055 contract
  signing, S058 invoice/payment including portal view, S059 portal
  access/session, and S074 durable portal email delivery — each in its
  own run. No single retained run chains issuance → redemption →
  decision → signature → invoice handoff with replay, revocation
  (before and after redemption), and cross-tenant denial against
  run-seeded foreign proposal/contract/invoice records. That chain is
  the S097 gap.
- No dependency on S094 code: the scenario was originally prepared
  against main `d00df415` and rebuilt onto current main 2026-12-30
  (union with the s061/s062/s063/s102 scenario registrations).

## Bounded contract

One staging-only `s097` Beta Evidence scenario
(`app/scripts/beta-evidence/s097-portal-evidence.mjs`, pure contract in
`lib/s097-portal.mjs`) on the synthetic TEST Org, exact SHA correlation,
existing fixtures only (S056 technician, foreign owner; no new secret):

- Staff issuance exact contract (`id`/`customerId`/`token`/`expiresAt`,
  7-day TTL window asserted; raw token in process memory only, never
  logged, reported, or screenshotted).
- Browser redemption exactly as the customer would; session scope
  pinned to the synthetic customer and TEST Org.
- Portal proposal review cent-exact; accept decision persists and a
  second decision refuses 409; decline decision on a second proposal
  persists staff-side.
- Contract created from the accepted proposal cent-exact; portal
  signature persists with one `contract.signed` event; sign replay
  refuses 409.
- Invoice issued from the accepted proposal; portal view marks viewed,
  balance/paid truth cent-exact, invoice PDF renders, rendered portal
  invoice page captured at 1440/390 (payment handoff is presentation +
  PDF + recorded-payment history; no self-pay exists until S103).
- Replay of the redeemed link denied (access-error landing, no
  session); revoke-before-redemption denied; revoke-after-redemption
  kills the live session (401). Technician issuance/revocation 403;
  unauthenticated 401.
- Cross-tenant: run-seeded foreign proposal/contract/invoice, positive
  control in the foreign tenant, denied from the portal session
  (read/sign/page) and foreign revocation of the smoke link denied;
  foreign synthetics voided by their own owner after the probes.

## Honesty boundary (gap-exact legs)

Legs no HTTP caller can observe in one isolated run are recorded
verbatim as gap records and the validator fails a report that drops or
softens them (S068/S069/S077/S081 precedent):

- `delivery-dispatch-not-api-observable` — issuance commits the sealed
  S074 outbox delivery intent atomically, but no endpoint exposes
  outbox state and the synthetic recipient is `example.invalid`.
- `access-token-expiry-not-waitable` — 7-day TTL, no backdate endpoint;
  the expiry contract is asserted and expired-token denial is proven
  at the same SHA by `app/tests/customer-portal.service.test.ts`.
- `session-expiry-not-waitable` — 12-hour TTL, same treatment.

## Founder-decision boundary

NO for the bounded slice above (Forge recommendation under the Dec 7
rule: synthetic fixtures only, shipped contracts only, no vendor,
spend, secret, or production touch). Stop for founder review (YES)
before: sending portal links to any real customer, capturing real
customer workload, adding a delivery-observability endpoint or vendor,
shortening TTLs to make expiry waitable, or any portal self-pay scope
(S103 owns it, hard-gated).

## Forbidden in S097

Production targets or data; real-customer issuance, signature, invoice,
or payment; new secret creation/placement; weakening portal session,
RLS, or rate-limit controls to make a leg pass; retaining the raw
access token or session value in any artifact; S098+ scope.

## Required validation

Focused lib tests (`lib/s097-portal.test.mjs`, in `npm run pr:test`);
`npm run pr:test`; `npm run docs:test`;
`npm run docs:check -- --base origin/main`; `git diff --check`;
`node scripts/sprint-state-check.mjs`; exact-head required CI. DONE
requires the retained full non-production `s097` Beta Evidence run
PASS on staging with exact SHA correlation after promotion — the
scenario existing is not evidence.
