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

# S055 — Contract Signature Vertical Certification Plan

## Outcome

Certify the implemented accepted-proposal → contract → customer
signature → rendered signed-evidence contract with retained
authenticated browser evidence on staging synthetics. Proof work only:
no new contract model, status, role/permission, auth/RLS policy,
schema/migration, or production change; no real contract or customer
action.

## Readiness

Dependency S054 is DONE (retained run 50747217800, 27/27). S058 and
S064 are DONE in the same governance PR that promotes S055 (retained
runs 50906718544 and 50910693241, staging `977d6053`); S055 was
sequenced behind S058 under the one-READY invariant, not blocked on a
dependency. S060 and S065 are also dependency-eligible but
higher-numbered and remain PLANNED behind S055. Promoted READY 2026-12-21;
auto-start applies. Implementation is not part of the promotion PR.

## Scope interpretation (decline / expiry)

The shipped contract surface has no customer decline route, status, or
UI, and `Contract` has no expiry field. S055 certifies the surface
as-is: portal + staff signature paths, staff void as the
terminal-refusal path, signature-replay refusal (second sign → 409, no
duplicate event), and portal session scope/revocation denial on the
contract surface. Portal magic-link single-use/replay and session
expiry are already certified by S059 (DONE) and are cited, not
re-proven. Customer decline and contract expiry are not claimed;
building either is new lifecycle policy requiring its own sprint and a
founder decision. Legal-claim boundary is ADR-007: in-app
acceptance/signature evidence only — no certificate-backed,
identity-verified, notarized, or standalone e-signature claims in code,
UI copy, evidence report, or DONE record. Reported IP/UA are
client-reported; assert presence/provenance, never attestability.

## Scenario contract (bounded `s055` Beta Evidence)

Reuse TEST Org + S056 technician + foreign-owner fixtures and exact SHA
correlation; no new secret names (the foreign contract is run-created
in the foreign tenant). Prove: contract creation refused from an
unaccepted proposal and refused a second time for the same proposal;
amount/scope/terms frozen cent-exact at the API (contract pages render
cents via `formatInvoiceCurrency`, unlike whole-dollar portal proposal
totals); portal review of the same truth at 1440/1024/768/390;
customer signature through the portal UI with attribution (customer
record email, portal session, reported IP/UA); sign replay, void after
sign, sign after void, and repeated void all refused 409; concurrent
sign-vs-void exactly one winner; audit history complete and ordered;
staff view refreshes to signed and voided; signed and voided contract
PDFs render truthfully (staff + portal); technician contract writes
forbidden 403; other-customer portal session and cross-tenant staff /
portal denial; no downstream invoice created; no legal-overclaim copy.
Reproduced voided-state copy defects (portal "Signed on Not recorded",
staff "Awaiting customer signature" when voided) are repaired inside
existing contracts, not asserted around.

## Validation

Beta Evidence contract tests; contract service focused tests; exact-head
CI; staging promotion nine-file delta exact; retained full `s055` run
PASS before DONE. Evidence-script defects repaired via PRs; product
defects fixed inside existing contracts or reported exact.
