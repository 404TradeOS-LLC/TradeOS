# S097 — Customer portal beta evidence contract

Scenario: `s097` in `.github/workflows/beta-evidence.yml`, capture module
`app/scripts/beta-evidence/s097-portal-evidence.mjs`, pure contract
`app/scripts/beta-evidence/lib/s097-portal.mjs` (unit-tested in
`lib/s097-portal.test.mjs`). Canonical capture runs unchanged; the
bounded module runs after the tenant-isolation probe. S097 flips to DONE
only on a retained `mode=full` PASS at the exact staging SHA
(`docs/architecture/S097_CUSTOMER_PORTAL_BETA_EVIDENCE_PLAN.md`), weighed
together with the gap records below. The scenario merged dark
2026-12-30 (S097 `IN_REVIEW`); until a retained full staging run passes
at the exact promoted SHA, this contract is not evidence and S097 is
not DONE.

## Fixtures (no new secrets)

- Smoke owner (synthetic TEST Org when `use_test_org=true`), pinned
  `smoke_org_id`; the existing S056 technician fixture (issuance/revoke
  403 probes) and the existing foreign-owner fixture (cross-tenant
  denial with run-seeded foreign proposal/contract/invoice). No new
  fixture secret.
- Staging target only, exact SHA correlation forced. The scenario
  refuses preview/production targets before any mutation.
- Every seeded record is synthetic (`example.invalid` customers,
  run-unique names). The raw portal access token lives only in process
  memory: never logged, reported, or screenshotted; captures start on
  clean portal URLs. No storage state is persisted.

## One isolated run, in order

1. Owner/technician identity pinned to the TEST Org.
2. Canonical priced estimate finalized cent-exact (710507c); accept-path
   and decline-path proposals sent cent-exact.
3. Staff portal issuance: exact response contract and 7-day `expiresAt`
   window. Delivery dispatch is a recorded gap (below).
4. Browser redemption as the customer; session scope pinned to the
   synthetic customer + TEST Org; project list contains the seeded
   project.
5. Portal proposal review cent-exact; accept decision persists
   staff-side, second decision refuses 409; decline decision on the
   second proposal persists staff-side.
6. Contract created from the accepted proposal cent-exact; portal
   signature persists with exactly one `contract.signed` event; sign
   replay refuses 409.
7. Invoice issued from the accepted proposal; portal view marks viewed
   with cent-exact amount/paid/balance, invoice PDF renders, rendered
   portal invoice page captured at 1440/390 (`09zd`,
   `s097-portal-invoice`). Payment handoff is presentation + PDF +
   recorded-payment history; portal self-pay does not exist until S103.
8. Replay of the redeemed link denied (access-error landing, session
   401); revoke-before-redemption denied the same way;
   revoke-after-redemption kills the live session (401) — run last.
9. Technician issuance/revocation 403; unauthenticated issuance,
   session, and invoice reads 401.
10. Cross-tenant: foreign proposal/contract/invoice seeded and
    positive-control verified in the foreign tenant, denied from the
    portal session (read, sign, rendered page), foreign revocation of
    the smoke link denied with the session surviving; foreign
    synthetics voided by their own owner.

## Gap records (exact, validator-enforced)

- `delivery-dispatch-not-api-observable`
- `access-token-expiry-not-waitable`
- `session-expiry-not-waitable`

Details live in `lib/s097-portal.mjs` (`GAP_DETAILS`); the validator
reuses the lib's exact assessment, so a dropped, duplicated, or
softened record fails the run.
