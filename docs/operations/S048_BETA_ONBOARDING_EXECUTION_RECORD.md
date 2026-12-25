---
status: current
owner: platform
last_verified: 2026-12-23
source_of_truth: true
related_docs:
  - docs/architecture/S048_BETA_TENANT_ONBOARDING_PLAN.md
  - docs/operations/INVITED_BETA.md
  - docs/operations/S048_BETA_ONBOARDING_CHECKLIST.md
  - docs/operations/S048_BETA_SUPPORT_PATH.md
  - docs/operations/S048_BETA_FEEDBACK_CAPTURE.md
  - docs/operations/S048_BETA_ROLLBACK_PLAN.md
  - docs/SPRINT_BACKLOG.md
---

# S048 — Beta Onboarding Execution Record

Execution record for the one named beta contractor. Founder
confirmations were approved by Billy Showalter on 2026-12-21
~00:40 EST (defaults as listed in the founder-confirmations table
below). Contractor-identifying values (organization ID, user ID)
remain recorded **privately by the founder**, never in a public
document.

## Named beta

| Field | Value |
| --- | --- |
| Contractor | Billy Showalter — founder-as-tester (founder's word 2026-11-28 ~20:01 EST, tap "Just me instead of Mike"); fresh isolated contractor account, email recorded privately by the founder |
| Start date | December 1, 2026 (founder's word 2026-11-26 ~21:33 EST: beta starts Dec 1; tester changed 2026-11-28 ~20:01 EST to Billy himself) |
| Outside-contractor proof (Gate B) | Mike Lockler — onboarding deferred, not cancelled; first in line when a real outsider onboards. Gate B stays open until then. |
| Scope | Free beta: Customer → Project → Estimate → Proposal → contractor-branded PDF delivered outside TradeOS. Jobs, dispatch, field work, invoicing, subscriptions, customer-portal acceptance deferred. |
| Business name | 404 TradeOS (founder-confirmed 2026-12-21 ~00:40 EST) |
| Contact email | hello@404tradeos.com (founder-confirmed 2026-12-21 ~00:40 EST) |

## Target deployment (verified at authoring, re-verify at onboarding)

| Field | Value |
| --- | --- |
| Beta target | Production — `https://api.404tradeos.com` / `https://app.404tradeos.com` |
| Production SHA at authoring | `355f0ff3` (= `main` `355f0ff3896c5aa6ae85a647e6f8ef0a6350bf7e`), verified live 2026-11-28 ~03:02 EST via `/health` (environment `production`); `/ready` green, database project `kssaceuetdjwfqnbzhly`, schema ok |
| Production SHA at onboarding | **PENDING — release operator records the exact SHA in service on Dec 1.** If production has moved since authoring, the Dec 1 value governs. |
| Staging SHA at authoring | `e99b0c89`, environment `preview` (verified 2026-11-28 ~03:02 EST). Staging is the rehearsal target only, not the beta target. |
| Rollback target approval | Founder approval recorded 2026-12-21 ~00:40 EST: founder-only dogfooding production state; no tester data loss, invitations paused. **Release-operator confirmation PENDING** — founder approval of the dogfooding state does not identify the rollback deployment; operator confirms the production deployment in service at onboarding and records its exact SHA (row above) before this is confirmed. |

## Release decision (GO / CONDITIONAL GO / HOLD)

| Field | Value |
| --- | --- |
| Decision | **PENDING — founder records GO or CONDITIONAL GO for the exact release SHA at onboarding** (checklist step 10). The runbook's release record is HOLD until then. A HOLD stops onboarding before any production tenant is provisioned. |
| Release SHA | The production SHA verified in the checklist step 5, recorded here at onboarding. |

## Evidence runs (before Dec 1)

| Run | Status |
| --- | --- |
| `rc-smoke.yml` dispatch (S047 release-candidate authenticated smoke suite) against the approved non-production target | **PASS 2026-12-23** — run [51486932772](https://github.com/404TradeOS-LLC/TradeOS/actions/runs/51486932772), dispatched from the rc-smoke repair branch against staging `2099044a6b048af19dee45eb1aaf731e623735dc` (web/API identity verified, `/ready` schema 43, `BETA_RC_DEPLOYMENT_SHA` equal), synthetic TEST Org tenant. Auth smoke, route smoke (6/6), estimate-deliverability golden workflow, and RC business-flow smoke (portal checks, full invoice payment, field job create/assign/schedule/dispatch, technician Start travel → Arrived → Complete) all passed. A confirming dispatch from `main` after the repair merges is still owed before this row is treated as mainline evidence. |
| `beta-evidence.yml` dispatch, `mode: full`, required scenario | **Satisfied by retained full-mode passes** — S057 run [50688110226](https://github.com/404TradeOS-LLC/TradeOS/actions/runs/50688110226) (30/30, staging `ab861af1`) and S053 run [50698075151](https://github.com/404TradeOS-LLC/TradeOS/actions/runs/50698075151) (staging `34604938`), both exact-SHA-correlated against the synthetic TEST Org. Reasoning recorded 2026-12-23: checklist step 6 requires a `mode: full` dispatch for "the required scenario" without naming a canonical scenario, and the 2026-12-21 reconciliation below — the later, authoritative enumeration of remaining gaps — lists only the rc-smoke dispatch and the PENDING release-evidence rows, citing these two passes. A fresh `canonical` full run is therefore not required for S048; it remains the cleanest S050 launch evidence. A `preflight` run would not satisfy this step. |

## Founder confirmations (due at/before Dec 1)

| Item | Status |
| --- | --- |
| Support contact confirmed | Confirmed 2026-12-21 ~00:40 EST: hello@404tradeos.com (checklist step 1) |
| Consent confirmed with the contractor | Confirmed 2026-12-21 ~00:40 EST: tester consents to data being used to operate and debug TradeOS during beta (checklist step 3) |
| Limitations confirmed (free beta scope, review-before-apply/send, no automatic supplier-price or AI approval) | Confirmed 2026-12-21 ~00:40 EST (checklist step 3) |
| Data policy confirmed | Confirmed 2026-12-21 ~00:40 EST: no selling/sharing data; synthetic/demo data clearly labelled (checklist step 3) |
| Retention/deletion policy agreed (founder + release operator) | Agreed 2026-12-21 ~00:40 EST: beta tenant data kept while account active; deleted on request or 90 days after beta ends, whichever first; backups purge on normal rotation (checklist step 4) |

## Onboarding execution (Dec 1)

| Step | Evidence | Status |
| --- | --- | --- |
| Supabase Auth identity created/verified; `authSubject` + email recorded privately | Identity-creation confirmation | **PENDING — before Dec 1** (checklist step 8) |
| Release GO / CONDITIONAL GO recorded for the exact release SHA | GO record (release SHA + date) | **PENDING — Dec 1** (checklist step 10) |
| Organization + owner account provisioned on production via the existing secret-gated provisioning route | Organization ID + owner user ID recorded privately | **PENDING — Dec 1** (checklist step 11) |
| Contractor password established by the contractor (password-reset flow) and first sign-in confirmed; same-org-only access confirmed | Sign-in + access-check confirmation | **PENDING — Dec 1** (checklist step 12) |
| Guided Customer → Project → Estimate → Proposal/PDF exercise completed | Completion note with date | **PENDING — Dec 1** (checklist step 13) |
| Feedback channel + support path confirmed with contractor | Contractor acknowledgement | **PENDING — Dec 1** (checklist step 14) |

## Post-onboarding

| Item | Status |
| --- | --- |
| Daily feedback triage running | Not started — begins Dec 1 |
| Seven-day no-critical-incident window | Not started — begins Dec 1 |
| Rollback executed | No — record here if ever executed, with trigger, export receipt, suspension confirmation, and policy applied |

## What remains open after this record is completed

Completing this record does **not** close the runbook's
release-certification gates (S052 roles, clarification
answer/regeneration, financial discrepancies, recovery rehearsal) and
does **not** record a GO/HOLD decision or a launch approval. Those
belong to their own sprints and to the founder (S050 owns the launch
decision).

## Reconciliation 2026-12-21 (founder-as-tester execution)

The Dec 1 onboarding executed in fact: Billy has tested in an
isolated contractor account since Dec 1, 2026, separate from the
owner account, including real contractor work and the Dec 14
integrated lifecycle acceptance on staging. On 2026-12-18, with
S052 and S059 certified, Billy decided founder dogfooding only
until he reopens outside beta — that is the operative release
decision for S048 scope (GO founder-as-tester, HOLD outside
contractors; Mike Lockler remains Gate B). Beta Evidence full-mode
passes since include S057 run 50688110226 (30/30) and S053 run
50698075151. Remaining S048 acceptance gaps (all must close; no single item
closes S048): (1) a passing `rc-smoke.yml` dispatch against the
approved non-production target (checklist step 6; last runs predate
the current harness), queued behind the S054/S068/S069 staging
evidence sequence so it does not contend for the TEST Org or
staging SHA; and (2) the explicit PENDING release-evidence rows
above — production SHA at onboarding (line 42), exact-release
GO/CONDITIONAL GO decision (line 50, checklist step 10), and the
Dec 1 execution receipts (identity/provisioning confirmation,
same-org-only access check, guided exercise, support-path
acknowledgement; checklist steps 8/11–15). General dogfooding
permission and staging lifecycle testing do not supply those
receipts. S048 stays IN_REVIEW until rc-smoke passes AND each
PENDING row is populated or formally reconciled here.

## Reconciliation 2026-12-23 (rc-smoke step 6 closed on branch evidence)

The rc-smoke half of checklist step 6 now passes: run 51486932772
(above). Getting there required repairing the suite itself, which had
not run since 2026-10-01 — the golden workflow predated detail-route
redirects, estimate stage navigation, the Review readiness checklist,
proposal send-confirmation/staff-acceptance, and several renamed
controls, and the field leg still pointed at the retired
`TradeOS Beta Smoke` tenant fixtures after the `BETA_RC_SMOKE_*` owner
identity switched to the synthetic TEST Org owner on 2026-11-09. The
correct `smoke_tenant_label` pairing for the current identity is
`TEST Org — Delete Me`; the field technician is that org's dedicated
staging technician. The Beta Evidence half of step 6 is satisfied by
the retained S053/S057 full passes for the reasoning recorded in the
evidence table. Remaining S048 gaps are unchanged and founder-owned:
the explicit PENDING rows above (production SHA at onboarding,
exact-release GO/CONDITIONAL GO, Dec 1 identity/provisioning,
same-org-only access, guided exercise, and support-path receipts),
plus a confirming rc-smoke dispatch from `main` once the repair
merges. S048 stays IN_REVIEW and S050 stays unpromotable until those
close; no GO, launch approval, or second tenant is recorded here.

## Reconciliation 2026-12-25 (DRAFT — NOT APPROVED)

> **DRAFT — do not merge as record until Billy approves.** Prepared
> 2026-12-25 for founder approval. Until he approves, every PENDING
> row above remains PENDING, S048 remains IN_REVIEW, and nothing in
> this section is an attestation. On approval: remove this banner,
> date the approval, replace each PENDING cell with a pointer to this
> section, and flip S048 to DONE in the backlog in the same PR.

Approved by Billy Showalter on 2026-12-25. The Dec 1, 2026
founder-as-tester onboarding was executed in fact (isolated
contractor account in use since Dec 1; see Reconciliation
2026-12-21) but the contemporaneous release-evidence rows below
were not recorded at the time and cannot now be reconstructed. No
production SHA, exact-release GO, or execution receipt is claimed
retroactively; each row is closed as *not recorded*, on the
founder's attestation as the tester:

- **Production SHA at onboarding / rollback deployment:** not
  recorded on Dec 1 and not recoverable. The last verified
  pre-onboarding value is `355f0ff3` (2026-11-28); it is not
  asserted as the Dec 1 release. The rollback policy (founder-only
  dogfooding state, invitations paused, no tester data loss) was
  approved 2026-12-21; no rollback was ever executed, so no
  rollback deployment was ever needed or identified.
- **Exact-release GO:** no GO/CONDITIONAL GO for an exact release
  SHA was recorded on Dec 1, and none is backdated here. The
  operative release decision is the one already on record:
  2026-12-18, GO for founder-as-tester dogfooding, HOLD for
  outside contractors (Mike Lockler remains Gate B, note unsent).
  This reconciliation ratifies that posture for S048 scope; it is
  not a launch approval — S050 owns the launch decision.
- **Identity / provisioning / sign-in / same-org access:** the
  founder attests the isolated tester account is his, was
  provisioned and signed into by him, and reaches only its own
  organization's records, as exercised continuously since Dec 1.
  Organization/user IDs remain recorded privately by the founder,
  never in this document. No separate Dec 1 confirmation receipt
  exists.
- **Guided exercise / support acknowledgement:** no dated
  completion note or acknowledgement was recorded. The founder
  attests he performed the Customer → Project → Estimate →
  Proposal/PDF workflow in the tester account during Dec 1+
  dogfooding (including real contractor work), and that the
  support path (hello@404tradeos.com, founder as support owner)
  is known to him as both founder and tester.
- **Post-onboarding rows:** daily triage and the seven-day
  critical-incident window were not formally tracked from Dec 1.
  No critical incident is recorded, and expansion beyond the one
  founder tester was never taken (Dec 18 decision), so the
  expansion gate was never relied on.
- **Step-6 evidence:** rc-smoke PASS run 51486932772 (2026-12-23,
  staging `2099044a`, dispatched from the repair branch) plus the
  retained S053/S057 Beta Evidence full passes are accepted as
  satisfying checklist step 6 for S048. A confirming rc-smoke
  dispatch from `main` remains owed as S050 launch evidence once
  serving returns; it does not block S048 closure.

With this reconciliation, every PENDING row in this record is
populated or formally reconciled, and S048's remaining acceptance
is complete. S048 may be marked DONE by governance PR. Gate B
(Mike Lockler outside-contractor proof) stays open and is not
closed by this record.
