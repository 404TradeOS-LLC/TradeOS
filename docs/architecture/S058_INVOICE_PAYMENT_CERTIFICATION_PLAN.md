---
status: ready
owner: platform
last_verified: 2026-12-21
source_of_truth: true
related_docs:
  - docs/SPRINT_BACKLOG.md
  - docs/TRADEOS_BIBLE.md
  - docs/REPOSITORY_GOVERNANCE.md
---

# S058 — Invoice and Payment Vertical Certification Plan

## Outcome

Certify the implemented invoice readiness → creation → issue →
partial/full payment → derived overdue → voiding → zero-balance
reconciliation contract with retained authenticated browser evidence on
staging synthetics. Proof work only: no new invoice model, status,
role/permission, auth/RLS policy, schema/migration, payment-provider
integration, or production change; no real invoice, payment, or
customer-money action.

## Readiness

Dependencies S053, S054, S057 are DONE (retained runs 50698075151,
50747217800, 50688110226). Promoted READY 2026-12-21; auto-start
applies. Implementation is not part of the promotion PR.

## Scenario contract (bounded `s058` Beta Evidence)

Reuse TEST Org + foreign fixtures and exact SHA correlation. Prove:
invoice readiness/creation from certified upstream records; issue
(send) state; sell-price/tax fidelity cent-exact at the API (rendered
UI whole-dollar per Billy's Dec 21 portal-totals decision); partial
payment with cent-safe remaining balance, then full payment to zero
balance; derived overdue state (past due date, balance > 0,
non-terminal status); voiding with terminal exclusions (paid cannot
void, partially-paid cannot void); concurrent final payment fails
closed (no overpayment, second terminal payment refused); permission
failures; staff/customer presentation of the same truth; cross-tenant
denial; 1440/768/390 (1024 extra canonical coverage).

## Validation

Beta Evidence contract tests; invoice/payment focused tests; exact-head
CI; staging promotion nine-file delta exact; retained full `s058` run
PASS before DONE. Evidence-script defects repaired via PRs; product
defects fixed inside existing contracts or reported exact.
