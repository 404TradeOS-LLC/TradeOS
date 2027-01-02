# S103 — Portal Online Payments: Sandbox Implementation

Status: SANDBOX SLICES IMPLEMENTED (2026-12-23, Billy: "Let's finish all
of them"). Design approved 2026-12-21 (Stripe Connect Express direct
charges, contractor merchant of record, hosted Checkout, card+ACH+wallets,
webhook-only exactly-once, owner/admin refunds, contractor absorbs fees,
0% take-rate, partials with $1 floor).

**LIVEMODE FENCE STAYS OFF.** Every entry point fails closed unless
`PORTAL_PAYMENTS_SANDBOX=true` with an `sk_test_` Connect key and a
`whsec_` Connect webhook secret in a non-production environment
(`app/modules/portal-payments/portalPayments.ts`). Live keys are refused
outright; production returns 503 / hides the pay UI. No live customer
money. Live activation remains Billy's explicit word + the design §13
ten-box checklist, including LLC/EIN business readiness, contractor
terms, live keys placed by Billy/CI rotation, per-org flag enablement
founder-org-first with a dollar cap, and the first-live protocol.
Crowell/customer-money gates are unchanged.

## Slices in this change

1. **Migration + forced RLS** (`20261224090000_add_portal_payments_s103`):
   `org_payment_accounts`, `portal_payment_attempts`, `payment_refunds`;
   `payments.attempt_id` / `provider_charge_id` unique fences;
   `stripe_webhook_events` endpoint/livemode/outcome; one-active-attempt
   partial unique index; portal sessions can create/expire own attempts
   but can never mark one paid; refunds admin-plane only; narrow
   webhook account→org lookup policy (metadata never trusted for tenancy).
   `billing_milestone_id` is a plain uuid with no FK until S102
   BillingPlan lands on main — S103 collects against invoice balance and
   does not duplicate S102 schedule math.
2. **Express onboarding (sandbox)**: `POST /api/v1/portal-payments/onboarding-link`
   (owner/admin) creates the Express account (idempotent per org) and a
   hosted account-onboarding link; `account.updated` webhooks maintain
   charges/payouts/onboarding state.
3. **Checkout test mode**: `POST /api/v1/customer-portal/invoices/:id/pay`
   (portal session; org/customer from session) server-derives the amount
   from the invoice balance (partial allowed, $1 floor, never over
   balance), expires any prior open session, creates the Checkout
   Session on the connected account (`Stripe-Account` header, direct
   charge, card + `us_bank_account`, ~2h expiry, idempotency key per
   attempt). Return-from-Checkout is cosmetic; only webhooks move money.
4. **Exactly-once Connect webhook**: `POST /api/v1/webhooks/stripe-connect`
   (separate signing secret, raw body). Mode fence rejects live-mode
   events; event-id dedupe insert; authoritative session/PI re-retrieval;
   amount/currency cross-check with quarantine on mismatch; ACH
   `completed`+unpaid → `processing` (balance unmoved), async
   success/failure settle or reopen; monotonic attempt transitions;
   dispute open/closed handling with reversal row on lost disputes.
5. **Portal pay UI**: invoice page card renders only when eligibility
   reports enabled; rounded whole-dollar balance with exact cents shown,
   exact charge amount confirmed before redirect, partial amount entry,
   distinct bank-processing state. Web proxy allowlist gains
   `invoices/:id/pay` only.
6. **Refund action**: `POST /api/v1/portal-payments/payments/:paymentId/refund`
   (owner/admin, reason required, capped at net collected, idempotent,
   issued on the connected account; `charge.refunded` confirms and
   balances recompute). Portal customers and Athena have no refund path.
7. **Evidence scenario**: `app/tests/s103.portal-payments.integration.ts`
   (live-PostgreSQL RLS/exactly-once legs) + unit/migration tests in
   `app/tests/portalPayments.s103.test.ts`. Provider legs (Checkout test
   card, ACH async, 3DS, dispute simulation, duplicate delivery) require
   staging test-mode keys placed via CI rotation and a registered test
   Connect webhook endpoint; retained evidence is owed before S103 can
   be called DONE. S103 stays PLANNED until that evidence is green.

## Remaining live gates (design §13, unchanged)

Billy's explicit live word naming first tenant + cap; provider packet
recorded (done Dec 21); LLC/EIN + Stripe platform profile by Billy;
contractor payments addendum + privacy/disclosure copy; live keys +
live webhook secret via Billy/CI rotation (values never seen by agents);
live webhook registration; production flag default-off, per-org
enablement, kill switch tested; dispute/refund operations + daily
reconciliation; first-live smallest-amount founder-org protocol;
rollback/export path.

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

## S103 disputes (design approved 2026-12-26, sandbox-only, dark, local)

Billy approved the dispute design sandbox-only (5 Figma frames
1474:45031/45059/45085/45108/45124, APPROVED DESIGN — NOT BUILT at
approval; canonizing/approving ≠ enabling). The dispute build is on
`main` AS-BUILT DARK (card + banner on the invoice page, hidden while
the fence is off), livemode fence OFF unchanged; live activation
still needs Billy's explicit word + §13 checklist. Proof lane
2027-01-02 (main `5bfdbdd87`): app dispute tests 15/15, web card
contract tests 6/6, synthetic lifecycle simulation green; no live
payments, production, or Stripe live calls.

Audit finding: the merged sandbox handled disputes only as an attempt
`failure_code` flag (`dispute_open`/`dispute_lost`) plus a lost-dispute
reversal row — no dispute record, no owner surface, `charge.dispute.updated`
ignored, portal still offered online payment while a dispute was open.

Built (embedded design calls):
- `payment_disputes` table (migration `20261226190000_add_payment_disputes_s103`,
  additive, forced RLS, `livemode` constrained false): dispute facts only
  (amount/reason/status/evidence deadline), owner/admin select+write RLS,
  **no portal policy** — portal sessions cannot read dispute rows.
- Webhook: `charge.dispute.created/updated/funds_withdrawn/funds_reinstated/closed`
  with authoritative `/disputes/:id` re-retrieval on the connected account;
  unknown status / non-USD / live-mode objects quarantine. Lost disputes
  keep the exactly-once reversal (capped at attempt amount) reopening the
  balance; won/closed clear the open flag.
- Owner/admin card + banner on the invoice page
  (`GET /api/v1/portal-payments/invoices/:invoiceId/disputes`, owner/admin
  only, `enabled:false` + no rows while the fence is off so the UI hides).
- Stripe link-out for evidence: `POST .../disputes/:disputeId/stripe-link`
  mints a single-use Express Dashboard login link; TradeOS collects no
  evidence.
- Portal silent while open: eligibility hides online payment and checkout
  refuses generically (no dispute mention) while an attempt carries
  `dispute_open`; refunds on a disputed payment are refused until resolved.
- Gated re-request, never auto-send: `POST .../disputes/:disputeId/re-request`
  requires `{confirm:true}` from an owner/admin, only for a closed lost
  dispute with a reopened balance, recorded once
  (`re_requested_at/by`); it sends no email/portal message — sending the
  invoice again stays the manual owner action.

Still gated: staging proof (test-mode dispute simulation, login-link
landing, RLS legs — the integration harness
`app/tests/s103.portal-payments.integration.ts` has no dispute legs
yet) and Billy's explicit live word + §13 before any live dispute
touches real money.
