---
status: ready
owner: platform
last_verified: 2026-12-20
source_of_truth: true
related_docs:
  - docs/SPRINT_BACKLOG.md
  - docs/TRADEOS_BIBLE.md
  - docs/REPOSITORY_GOVERNANCE.md
---

# S054 — Proposal and Customer Acceptance Certification Plan

## Outcome

Certify the implemented estimate-finalization → proposal → customer
review/accept/decline → contractor-refresh contract with retained
authenticated browser evidence on staging synthetics. Proof work only:
no new proposal model, status, role/permission, auth/RLS policy,
schema/migration, or production change; no invoice/payment action.

## Readiness

Dependencies S052, S053, S059 are DONE (retained runs 50249491463,
50698075151, 50258352150). Promoted READY 2026-12-20; auto-start applies.

## Scenario contract (bounded `s054` Beta Evidence)

Reuse TEST Org + foreign fixtures and exact SHA correlation. Prove:
estimate finalization; proposal value/scope transfer cent-exact against
the finalized estimate; delivery state; customer portal review of the
same amounts/scope; accept path and decline path on separate proposals;
concurrent terminal actions fail closed (second terminal action refused);
audit attribution for customer and staff actions; contractor-side view
refreshes to the customer decision; cross-tenant proposal denial;
1440/768/390 (1024 extra canonical coverage).

## Validation

Beta Evidence contract tests; proposal/portal focused tests; exact-head
CI; staging promotion nine-file delta exact; retained full `s054` run
PASS before DONE. Evidence-script defects repaired via PRs; product
defects fixed inside existing contracts or reported exact.
