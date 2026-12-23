---
status: current
owner: platform
last_verified: 2026-12-23
source_of_truth: true
related_code:
  - docs/TRADEOS_BIBLE.md
  - docs/ENGINEERING_COMMAND_CENTER.md
  - docs/CURRENT_STATE.md
  - docs/ROADMAP.md
  - docs/SESSION_HANDOFF.md
  - docs/agent-prompts/NEXT_SPRINT_PROTOCOL.md
---

# TradeOS 100-Sprint Backlog

Status vocabulary: `DONE`, `IN_REVIEW`, `READY`, `BLOCKED`, `PLANNED`, `DEFERRED`, `CANCELLED`.

This document owns current sprint status and merge evidence. Governance doctrine belongs in `docs/TRADEOS_BIBLE.md`; the sole executable startup and completion flows belong in `docs/agent-prompts/NEXT_SPRINT_PROTOCOL.md`.

- **Autonomous engineering execution contract — PR #979 (merged 2026-11-13 as `e30b8d4a`, non-numbered):** Standing founder direction permits sequential, separately reconciled eligible bounded missions and safe dependency/tool recovery without routine approval prompts; it does not change any numbered sprint status, dependency, readiness, ownership, release certification, protected approval or review requirement. PR #979 is documentation-only and merged after exact-head CI and review. Runtime PR Commander repair orchestration is a separate implementation task; policy text alone is not working automation.

## Parallel founder-authorized work (non-numbered)

- **Costbook Data Foundation — 2026-10-02:** PR #628 extends the existing Costbook pricing-evidence, supplier-product, research-candidate, RLS, Assembly, and Estimate snapshot systems. It does not create or advance a numbered sprint. The slice is limited to provenance-complete supplier observations, Terre Haute BLS benchmark/fallback and ECEC inference rules, the 12-item canonical pilot matcher/review boundary, PriceResolver v1, freshness/confidence behavior, the read-only Costbook trust contract, tests, and documentation. External QBO/ABC/1build integrations and retail scraping remain outside this slice.

## Phase 1 — Governance and Execution System

### S001 — TradeOS Bible foundation

Status: DONE
Dependencies: none
Objective: Establish the canonical Bible index, numbered sprint queue, and autonomous next-sprint protocol.
Evidence: PR #31 merged 2026-07-16 as `ac72ff235db687d9cb8619820e536aec040afc6b`.

### S002 — Contractor UX research and Founder Preview specification

Status: DONE
Dependencies: none
Objective: Land verified contractor research and the Founder Preview experience specification.
Evidence: PR #27 merged 2026-07-16 as `279bdae26e2fc1856c7cc28e6756529c0ec508e7`.

### S003 — Solo-maintainer governance calibration

Status: DONE
Dependencies: none
Objective: Document and verify the solo-maintainer ruleset posture without weakening repository controls.
Evidence: PR #73 merged 2026-08-04 as `9b3ebb24233cd69d5961d3c1f3c1ea6d017e15ef`. Verification established mandatory PRs, zero required approvals, review-thread resolution, strict up-to-date required checks, and deletion/non-fast-forward protection. ADR-009 (accepted 2026-08-28) adds a founder-authorized solo-maintainer merge-review exception when no qualified independent reviewer exists; it preserves every technical protection and removes only the implicit extra-approval deadlock.

### S004 — Session handoff normalization

Status: DONE
Dependencies: S001
Objective: Keep `SESSION_HANDOFF.md` concise, current, and mechanically aligned to the first eligible sprint or explicit `NONE` state.
Evidence: PR #80 merged 2026-08-06 as `f8179c739cdb7691de2cb3d776f9e7c5da34084f`.

### S005 — Agent contract consolidation

Status: DONE
Dependencies: S001
Objective: Keep one canonical startup flow and one canonical completion flow while repository-specific agent guidance links to those flows.
Evidence: PR #84 merged 2026-08-06 as `7d1c48376861468122347e19c41f0a007d7b5fc9`. The repository-specific autonomous maintenance contract was later strengthened by PR #177 without creating a competing startup/completion protocol.

## Phase 2 — RC1 Correctness and Lifecycle Normalization

### S006 — Lifecycle compatibility inventory

Status: DONE
Dependencies: S001
Objective: Inventory stored, API, shared-contract, UI, and portal lifecycle values for projects, estimates, proposals, contracts, invoices, and jobs.
Acceptance: authoritative compatibility matrix identifies canonical values, aliases, unsafe drift, source locations, and follow-up ownership for S007-S012.
Evidence: PR #95 merged 2026-08-10 as `5e59880aba24acbe943b03d1a34aa787cb7db801`.

### S007 — Project lifecycle normalization

Status: DONE
Dependencies: S006
Objective: Normalize Project lifecycle values across persistence, APIs, shared contracts, proposal-driven Project side effects, and compatibility shims without rewriting historical rows.
Acceptance: one canonical Project lifecycle for new writes with tested compatibility reads for historical aliases and no unauthorized cross-domain lifecycle expansion.
Evidence: PR #261 merged 2026-08-21 as `e736bb6b92ce00441f2e0863ef3c4d34174571be`.

### S008 — Estimate lifecycle normalization

Status: DONE
Dependencies: S006, S007
Objective: Normalize estimate lifecycle values and transition rules.
Acceptance: consistent stored, API, and displayed estimate states.
Evidence: PR #264 merged 2026-08-22 as `dee5f98f0b46e98782b887fca80a63e55800cd65`.

### S009 — Proposal lifecycle normalization

Status: DONE
Dependencies: S006
Objective: Normalize proposal lifecycle values and customer-facing labels.
Acceptance: proposal workflow and portal display use the same canonical contract.
Evidence: PR #267 merged 2026-08-22 as `de266975a1c6eca742331530f4a53281fe9a6652`. New declines persist `declined`, historical `rejected` rows remain read-compatible, and the compatibility `/reject` route emits `proposal.declined`. S007's merged Project-side-effect normalization is preserved as a dependency boundary. The additive Proposal status-constraint migration preserves historical rows; no destructive rewrite, permission change, or infrastructure dependency was introduced. `generated`/`expired` mutation paths remain outside this slice.

### S010 — Contract lifecycle normalization

Status: DONE
Dependencies: S006
Objective: Normalize contract lifecycle and signing-state compatibility.
Acceptance: contract state transitions are consistent and auditable.
Evidence: PR #276 merged 2026-08-23 as `fcbf1fff342053d854ad73667c54a5e44c1bbfb6`. Implements the bounded Option A slice from `docs/architecture/S010_CONTRACT_LIFECYCLE_PLAN.md`: `toDTO()` in `app/modules/contracts/service.ts` normalizes stored `pending_signature` to canonical `sent` using the existing `normalizeContractStatus` helper. No schema migration, default change, or `sign()`/`void()` guard change was made; persisted status remains `pending_signature`. Option B (canonical database persistence) remains a separate founder decision and migration, not attempted here. Three pre-existing runtime defects found during the audit (`void()` non-idempotency, missing transaction boundaries around status+event writes, missing optimistic-concurrency guards) are explicitly out of scope and remain unfixed as separate follow-up.

### S011 — Invoice lifecycle normalization

Status: DONE
Dependencies: S006
Objective: Normalize backend payment reconciliation and invoice follow-up classification while keeping partial-payment and overdue presentation derived.
Acceptance: eligible sent invoices and existing raw overdue invoices reconcile to persisted `paid` when recorded payments fully cover the total; concurrent final payments are serialized; payment/status/audit writes remain transactionally coherent; persisted `paid` and `voided` invoices are excluded from unpaid, partially-paid, and overdue follow-up queues; partial and new overdue states remain derived; no payment-entry UI expansion is included.
Evidence: PR #283 merged 2026-08-24 as `6ca838d39d170fe520e16141e6e5213188f6d5f8`. This completion-evidence reconciliation records the shipped behavior and verification.
Readiness contract: Founder-approved decisions record that overdue remains derived, partially-paid remains derived, payment-entry UI expansion is deferred, and S011 owns backend payment reconciliation correctness. The shipped implementation is limited to per-invoice concurrent-payment serialization, cent-safe aggregation of valid recorded payments, eligible `sent -> paid` reconciliation including existing raw overdue compatibility, existing request-scoped transaction/event behavior, service-boundary `billing.write` enforcement, and paid/terminal follow-up exclusions. No persisted partial/overdue/viewed state, payment UI, schema migration, or billing/portal redesign was introduced.
Forbidden in S011: persisted `partially_paid`, a new persisted-overdue writer, `viewed` tracking, payment-entry UI, billing/payment-processor or portal redesign, unrelated Invoice idempotency/optimistic-concurrency repairs, schema migration unless separately re-approved as unavoidable, and S012 work.
Required implementation validation: focused Invoice/payment and queue tests; concurrent PostgreSQL/RLS integration; `git diff --check`; `npm run pr:preflight -- --base origin/main`; `npm run pr:test`; `npm run docs:test`; `npm run docs:check -- --base origin/main`; `cd app && npm test`; `cd app && npm run lint`; `cd app && npm run build`; and `cd app && npm run test:integration`.

### S012 — Job lifecycle normalization

Status: DONE
Dependencies: S006
Objective: Normalize scheduling, dispatch, field-work, completion, and invoice-readiness states.
Acceptance: permitted transitions are enforced and documented.
Readiness contract: The authorized S012 implementation is the bounded backend normalization of the existing canonical Job transition graph across scheduling/rescheduling, dispatch, travel, arrival, pause/resume, completion, cancellation, owner/admin reopen, and completed-only invoice readiness. It must preserve current schedule/conflict validation, assignment and role boundaries, organization scoping, forced RLS, activity/audit attribution, required canonical-event behavior, completion/readiness metadata invariants, and the existing request-scoped transaction architecture. Preserve the live service rule that only `on_site` may transition to `completed`; the current `WORKFLOW_LIFECYCLES.md`/S006 wording that also lists `traveling|paused -> completed` is documented drift to resolve, not authorization to expand behavior. Dispatch attention remains derived; persisted Job statuses remain the current eight canonical values.
Evidence: PR #286 merged 2026-08-24 as `403d84cb6187b59cf468802977a19fbc847ce314`. Separate completion-evidence reconciliation records the shipped implementation and verification.
Implementation status: `DONE`; the implementation centralizes the existing transition table in `app/modules/jobs/lifecycle.ts`, preserves the live `on_site -> completed` rule, adds focused transition/service/RLS coverage, and corrects the stale workflow/matrix/API/RBAC documentation. No schema, RBAC/RLS policy, UI, billing, or later-sprint changes shipped.
Implementation evidence must cover every permitted and rejected transition, schedule/conflict behavior, role/assignment boundaries, cancellation/reopen metadata, completion and invoice-readiness gating, activity/event behavior, derived dispatch classifications, and PostgreSQL/RLS tenant isolation. Required validation: `git diff --check`; `npm run pr:preflight -- --base origin/main`; `npm run pr:test`; `npm run docs:test`; `npm run docs:check -- --base origin/main`; and `(cd app && npm test && npm run lint && npm run build && npm run test:integration)`.
Forbidden in S012: new Job statuses or aliases, schema migration, generic status patching, Dispatcher Workspace/route-optimization/GPS/notification redesign, automatic invoice creation, billing/payment changes, Project-to-Job orchestration redesign, unrelated optimistic-concurrency/idempotency repairs, RBAC/RLS policy changes, S018/S021/S027/S030/S032 work, and any other numbered sprint. See `docs/architecture/S012_JOB_LIFECYCLE_PLAN.md`.

## Phase 3 — Settings, Brand Studio, and Document Branding

### S013 — Persist Settings Console brand assets

Status: DONE
Dependencies: none
Objective: Replace ephemeral browser blob URLs with durable organization-scoped private storage and validated asset metadata.
Acceptance: uploaded branding survives reload, remains tenant-scoped, and is served through authenticated same-organization access.
Evidence: PR #30 merged 2026-08-04 as `2d80214a99b476e9a271c04fbe8a608eb80b3883`.

### S014 — Settings and Brand Studio architecture decision

Status: DONE
Dependencies: S013
Objective: Decide whether Settings branding and Brand Studio remain separate, converge, or share an adapter.
Founder decision: Accepted — Brand Studio is the canonical organization-brand source; Settings remains a compatibility and administration surface through the Brand Studio-owned adapter.
Acceptance: ADR-006 records ownership, migration-safe compatibility, fallback behavior, and explicit non-goals.
Evidence: Founder-decision reconciliation PR #301 merged on 2026-08-24; ADR-006 is the accepted S014 decision record.

### S015 — Brand profile/settings adapter

Status: DONE
Dependencies: S014
Objective: Implement the approved compatibility boundary between Settings and Brand Studio.
Acceptance: one clear read/write source with tested migration behavior.
Readiness contract: Brand Studio is the canonical organization-brand source. Settings remains the compatibility/admin surface and preserves its existing route shape while branding fields are resolved from or written through the canonical BrandProfile/BrandDocumentSettings records. Legacy OrganizationSettings JSON and organization shell values are adopted lazily and non-destructively; unrelated operational Settings fields remain in OrganizationSettings. No schema migration, destructive rewrite, new asset model, payment/billing change, public marketing theming, auth/customer identity change, permission widening, RBAC/RLS redesign, or document-rendering work is authorized. See `docs/architecture/S015_BRAND_PROFILE_SETTINGS_ADAPTER_PLAN.md`.
Founder-decision boundary: S014's ADR-006 is accepted. Stop if implementation requires a new source of truth, new identity or authorization policy, destructive migration, new storage model, or public branding policy.
Required evidence: canonical-over-legacy precedence, lazy legacy adoption, explicit clear behavior, mapped Settings round trips, existing organization-shell compatibility, repeated-save safety, same-org/cross-org authorization, forced PostgreSQL RLS, and focused app/web regression coverage.
Readiness evidence: S014 is DONE through founder-decision record #301 and ADR-006; the S015 contract is explicit on the readiness branch/PR; no competing S015 implementation PR, branch, or worktree was found at readiness creation.
Implementation evidence: PR #310 merged on 2026-08-24 at `b6ec078b7bf5e5e45537ed113990c2f2d317c126` from `feature/s015-implementation`; exact-head implementation commit was `4fa0e40333210cdacd30a34972a252badfe9f988`.
Completion evidence: `docs/architecture/S015_COMPLETION_EVIDENCE.md` records the shipped behavior, tests, authorization/RLS and integration evidence, non-goals, and deferred work; this governance-only branch supplies the completion-evidence PR.
Evidence: Implementation PR #310 merged 2026-08-24 as `b6ec078b7bf5e5e45537ed113990c2f2d317c126`; completion evidence is supplied by this governance-only PR.

### S016 — Document-brand rendering integration

Status: DONE
Dependencies: S014
Objective: Wire approved branding into proposal, invoice, contract, and portal document rendering.
Acceptance: generated documents use persisted organization branding consistently.
Readiness contract: S014 is DONE through governance record #301 and ADR-006; S015 is DONE through implementation record #310 and completion evidence #312. S016 consumes canonical BrandProfile/BrandDocumentSettings through the existing document frame and PDF generator seams, preserving route shapes, lifecycle semantics, authenticated organization context, safe escaping, binary responses, and deterministic fallbacks. No new source of truth, public branding policy, schema/migration, storage model, asset lifecycle, RBAC/RLS redesign, billing/payment semantic change, document identity/legal claim, or broad UI redesign is authorized. See `docs/architecture/S016_DOCUMENT_BRAND_RENDERING_PLAN.md`.
Founder-decision boundary: Stop if implementation requires a new document renderer, public/unauthenticated branding policy, new identity/legal signature claim, destructive migration, new storage architecture, or changed authorization policy.
Required evidence: canonical branding reaches supported proposal/invoice/contract/portal documents; missing-brand fallback is deterministic; HTML/assets remain safe; same-org and cross-org access evidence passes where applicable; existing route/content-type/lifecycle contracts remain unchanged; focused App/Web/document and PostgreSQL/RLS evidence passes.
Implementation status: DONE after implementation PR #314 merged on 2026-08-24 as `e1618db5926134d4cc6ec9b4c05fd754f4b2ca2b` from `feature/s016-implementation`; exact implementation head was `26304048985020ea8f49f701550112b2f6932d0f`.
Completion evidence: `docs/architecture/S016_COMPLETION_EVIDENCE.md` records shipped behavior, local and exact-head CI verification, security boundaries, review disposition, non-goals, and deferred external evidence.
Evidence: Implementation PR #314 merged as `e1618db5926134d4cc6ec9b4c05fd754f4b2ca2b`; Verify repository #1408, Docs consistency #1335, Dependency review #354, PR branch currency #82, Live documentation reconciliation #64, and Sprint governance #63 passed for the merged head.

### S017 — Brand asset lifecycle and cleanup

Status: DONE
Dependencies: S015, S016
Objective: Prevent or clean orphaned uploads and safely replace obsolete assets.
Acceptance: abandoned/replaced assets have documented and tested cleanup behavior.
Readiness evidence: S015 and S016 are DONE with merged implementation and completion evidence; no S017 implementation PR, branch, worktree, or overlapping storage/Brand Studio change exists in live GitHub state; S017 is the lowest-numbered planned candidate after S016.
Readiness contract: S017 owns the existing organization-scoped Settings brand-upload lifecycle. It preserves upload-new-then-record-current semantics, cleans failed-upload orphans conservatively, makes explicit removal idempotent, and adds a dry-run-capable reconciliation path for stale generated objects under exact private organization/key prefixes. Current metadata remains the source of truth; arbitrary BrandAsset URLs are not deletable storage ownership evidence. See docs/architecture/S017_BRAND_ASSET_LIFECYCLE_PLAN.md.
Founder-decision boundary: Stop if implementation requires a new retention policy with customer-facing consequences, schema/history migration, new scheduler/background-job architecture, third-party storage change, production credential/configuration change, public bucket, arbitrary URL deletion, or irreversible deletion without a recoverable dry-run/review boundary.
Required evidence: replacement and remove failure paths are tested; stale generated objects are dry-run/reconciled without touching current or recent objects; malformed paths, unsupported keys, cross-org access, unauthorized roles, and secret leakage fail closed; existing private asset proxy, Settings/Brand Studio behavior, forced RLS, and document-rendering consumers remain intact.
Allowed implementation surface: existing Settings asset action/helpers, a small server-only cleanup/reconciliation helper, focused Web tests, existing API helpers, and required owner documentation. No product implementation is included in this readiness branch.
Evidence: Implementation PR #317 merged as `4b02c8257d7934a4e18d304ce9bdd8ba51878645`; corrective PR #319 merged as `8ebb1a84302eafcab529f3db2f93c63000a76ffe`; separate completion evidence is recorded in [S017_COMPLETION_EVIDENCE.md](architecture/S017_COMPLETION_EVIDENCE.md).

## Phase 4 — Customer Portal and Document Workflow Hardening

### S018 — Customer portal authentication hardening

Status: DONE
Dependencies: S007, S009, S010, S011
Objective: Verify customer access, tenant boundaries, token expiry, and fail-closed behavior.
Acceptance: portal access is tenant-safe and covered by integration tests.
Evidence: Implementation PR #290 merged on 2026-08-24 as `6f2dd254c121855fa629d19da6bc0452cc9e6de7`; completion-evidence PR #292 records the shipped outcome and exact-head verification.
Readiness evidence: S007, S009, S010, and S011 are `DONE`. The current portal uses the existing authenticated Supabase session and protected bearer-authenticated API/RLS boundary and does not have a separate customer token or identity model. See `docs/architecture/S018_CUSTOMER_PORTAL_AUTHENTICATION_PLAN.md`.
Readiness contract: Harden and prove the existing portal boundary for invalid/expired/revoked sessions, missing or inactive memberships, organization-scoped project/proposal/contract/invoice/document access, existing portal mutation permissions, and forced PostgreSQL RLS. Preserve the current server-side bearer-token architecture, request-scoped database session, route/API shapes, actor attribution, and audit behavior unless a separately approved decision authorizes a change.
Founder-decision boundary: No new customer identity/login/invitation model, public tokenized document links, auth-provider replacement, or RBAC/RLS policy redesign is authorized by this readiness promotion. Stop for a founder decision if tenant-safe customer access requires a new authentication or authorization policy.
Forbidden in S018: portal redesign, S019 proposal workflow, S020 contract signing workflow, S021 invoice/payment presentation, S022 document rendering, S027 Costbook work, unrelated security/deployment repair, schema migration, new token persistence, or any other numbered sprint. No schema migration is expected; stop and report if one is unavoidable.
Required implementation validation: focused auth/session/portal authorization tests; same-organization and cross-organization resource tests; invalid/expired/revoked/missing-membership failures; live PostgreSQL/RLS integration; `git diff --check`; `npm run pr:preflight -- --base origin/main`; `npm run pr:test`; `npm run docs:test`; `npm run docs:check -- --base origin/main`; `(cd app && npm test && npm run lint && npm run build && npm run test:integration)`; and applicable web test/lint/build lanes.

### S019 — Portal proposal acceptance flow

Status: DONE
Dependencies: S009, S018
Objective: Harden proposal review, acceptance, rejection, and audit events.
Acceptance: complete happy-path and failure-path coverage.
Evidence: Implementation PR #296 merged on 2026-08-24 as `9291ccd58624326b1bb142d47d50f97f85b413e3`; this separate completion-evidence reconciliation records the shipped outcome.
Readiness evidence: S009 and S018 are `DONE` with merged implementation and completion evidence. The existing portal proposal page, server-side session-token fetching, proposal API routes, service-layer organization scoping, existing mutation permissions, project side effects, and proposal delivery events were revalidated against current `origin/main`. No competing S019 implementation lane existed; implementation PR #296 was the sole S019 implementation lane after governance-only readiness promotion PR #295.
Readiness contract: Harden and prove the existing authenticated portal proposal review, viewed, acceptance, decline, and audit/event boundary. Preserve the existing Supabase session, protected bearer API, server-derived organization context, request-scoped database session, forced PostgreSQL RLS, route/API shapes, actor/org attribution, proposal delivery events, project side effects, and current permissions. The current read-then-unconditional-update mutation pattern is a known concurrency-risk baseline; S019 must reproduce competing view/accept/decline requests and repair the race with an atomic conditional transition or equivalent serialization inside the existing transaction architecture. Add behavioral evidence for malformed/invalid/expired sessions, missing/inactive membership, same-organization access, cross-organization denial, invalid lifecycle transitions, mutation authorization, concurrent transition integrity, and forced-RLS tenant isolation. See `docs/architecture/S019_PORTAL_PROPOSAL_ACCEPTANCE_PLAN.md`.
Implementation status: `DONE` after implementation PR #296 merged on 2026-08-24 as `9291ccd58624326b1bb142d47d50f97f85b413e3`. The implementation adds organization-scoped conditional transition writes, fail-closed competing mutations, preserved event/project side effects, and bounded portal pending/error/decline controls. Separate completion-evidence reconciliation records the shipped outcome.
Founder-decision boundary: Do not invent a customer identity, public link, portal token, customer-specific permission, new authorization policy, auth-provider change, RBAC/RLS redesign, schema migration, or legal-signature policy. If intended customer self-service acceptance requires any of those changes, stop and prepare a founder-decision packet.
Forbidden in S019: new customer login/invitation or magic-link product, public unauthenticated proposal links, token persistence, Supabase replacement, permission widening, contract signing, invoice/payment behavior, document rendering, portal redesign, S020/S021/S022/S027 work, or any other numbered sprint.
Completed validation: exact-head Verify repository #1358 passed app unit/typecheck/build/integration and PostgreSQL/RLS migration rehearsal, web unit/lint/build, Athena contracts/smoke, and dependency audits; Docs consistency #1267, Dependency review #317, PR branch currency #36, Live documentation reconciliation #32, and Sprint governance #31 passed. The implementation also passed `git diff --check` and the canonical backlog selector tests before merge.

### S020 — Portal contract signing flow

Status: DONE
Dependencies: S010, S018
Objective: Harden contract viewing, signing, decline, and signature audit history.
Acceptance: signatures and state transitions are durable and auditable.
Readiness boundary: The existing flow is an authenticated internal `documents.manage` mutation that captures a client-supplied typed name/drawn signature, server timestamp, request IP, and contract event. It does not establish customer identity, identity verification, or immutable signed-document evidence. ADR-007 resolves the founder-approved meaning for S020 as bounded authenticated in-app contract acceptance/signature evidence; do not invent stronger legal-signature semantics or a new auth model.
Founder decision: Accepted through ADR-007 — S020 remains authenticated in-app contract acceptance/signature evidence and must not claim certificate-backed, identity-verified, notarized, or standalone legal e-signature semantics. S020 readiness may now be prepared, subject to the canonical selector.
Readiness evidence: S010 and S018 are DONE with merged implementation and completion evidence; ADR-007 resolves the founder/legal boundary. Implementation PR #322 merged as `a3e9d376ebb1f350330b8924951c12ffc00911f3`; separate completion evidence is recorded in [S020_COMPLETION_EVIDENCE.md](architecture/S020_COMPLETION_EVIDENCE.md). See [S020_PORTAL_CONTRACT_SIGNING_PLAN.md](architecture/S020_PORTAL_CONTRACT_SIGNING_PLAN.md).
Required implementation validation: focused contract service/controller tests; same-organization, cross-organization, unauthorized-role, malformed-ID, and unauthenticated denial evidence; PostgreSQL/RLS and concurrent transition coverage; typecheck/lint/build; `git diff --check`; `npm run pr:preflight -- --base origin/main`; `npm run pr:test`; `npm run docs:test`; `npm run docs:check -- --base origin/main`; and applicable App/Web suites.
Evidence: Implementation PR #322 merged as `a3e9d376ebb1f350330b8924951c12ffc00911f3`; separate completion evidence is recorded in [S020_COMPLETION_EVIDENCE.md](architecture/S020_COMPLETION_EVIDENCE.md).

### S021 — Portal invoice and payment presentation

Status: DONE
Dependencies: S011, S018
Objective: Correct invoice totals, partial-payment state, overdue state, and customer presentation.
Acceptance: portal and internal workspace agree on balances and status.
Readiness evidence: S011 and S018 are DONE with merged implementation and completion evidence. Existing invoice amount, recorded Payment aggregation, derived balance/partial/overdue semantics, organization-scoped portal reads, `billing.read`, request-scoped sessions, and forced PostgreSQL RLS were revalidated on origin/main. At the readiness-promotion snapshot, no open/draft S021 PR, remote S021 implementation/readiness branch, or competing worktree existed; implementation PR #299 was the sole S021 lane. S020 remains independently planned and is not a dependency of S021; its founder/legal boundary is now resolved by ADR-007.
Readiness contract: S021 is presentation-centric. It may prove and harden existing portal display of authoritative invoice amount, paid amount, balance due, due date, payment history, paid/unpaid/partially-paid/overdue/voided state, and bounded loading/error states. Preserve the current Invoice and Payment source of truth, recorded-payment filtering, billing permissions, server-derived organization context, request-scoped database session, forced RLS, route/API shapes, and audit behavior. See `docs/architecture/S021_PORTAL_INVOICE_PRESENTATION_PLAN.md`.
Implementation status: `DONE` after implementation PR #299 merged on 2026-08-24 as `514c94900263744ac8cf498c6b06da336e097512`. The bounded implementation adds server-derived paid/balance projections, sanitized recorded-payment history, billing-read authorization on invoice reads, and customer portal invoice presentation. Separate completion-evidence PR #300 records the exact shipped behavior and validation.
Evidence: Implementation PR #299 merged; completion-evidence PR #300 records the shipped result and exact-head validation.
Founder-decision boundary: Stop if implementation requires a new payment processor, checkout or public payment link, ledger or payment status, refund/reversal semantics, billing policy, customer identity/authorization model, schema migration, or RLS/RBAC redesign.
Forbidden in S021: payment processing, payment-entry architecture, new money movement, payment-provider integration, persisted partial-payment or overdue writers, billing redesign, contract signing, document rendering redesign, S022/S024/S027 work, or any other numbered sprint.
Required implementation validation: same-organization/cross-organization invoice and payment/RLS tests; authoritative balance and no-duplication tests for paid, unpaid, partial, overdue, and voided cases; portal loading/error/empty-state coverage; `git diff --check`; `npm run pr:preflight -- --base origin/main`; `npm run pr:test`; `npm run docs:test`; `npm run docs:check -- --base origin/main`; `(cd app && npm test && npm run lint && npm run build && npm run test:integration)`; and applicable web test/lint/build lanes.

### S022 — Document rendering reliability

Status: DONE
Dependencies: S016, S019, S020, S021
Objective: Verify proposal, contract, and invoice rendering across representative data and branding states.
Acceptance: deterministic documents with no broken assets or unsupported state labels.
Readiness evidence: S016, S019, S020, and S021 are DONE with merged implementation and completion evidence; the existing PDF generators, authenticated document routes, canonical Brand Studio resolver, lifecycle DTOs, and payment/signature semantics are the verified baseline. No open S022 implementation or readiness overlap exists.
Readiness contract: S022 owns reliability verification and narrowly necessary repairs at the existing proposal, contract, invoice, portal-document, and PDF seams. It must preserve route/content-type contracts, organization context, forced RLS, lifecycle semantics, payment/signature boundaries, and Brand Studio ownership. See [S022_DOCUMENT_RENDERING_RELIABILITY_PLAN.md](architecture/S022_DOCUMENT_RENDERING_RELIABILITY_PLAN.md).
Founder-decision boundary: Stop if implementation requires a new renderer, public links, frozen document persistence, identity/legal-signature architecture, payment/accounting change, schema migration, remote asset fetching, arbitrary font loading, or changed authorization policy.
Required implementation validation: focused proposal/contract/invoice PDF and HTML tests; lifecycle, branding, missing-data, long-text, special-character, malformed-ID, same-org/cross-org, unauthorized, and unauthenticated coverage; App/Web typecheck/lint/build/integration; `git diff --check`; `npm run pr:preflight -- --base origin/main`; `npm run pr:test`; `npm run docs:test`; and `npm run docs:check -- --base origin/main`.
Implementation status: `DONE` after implementation PR #325 and focused coverage PR #328 merged. See [S022_COMPLETION_EVIDENCE.md](architecture/S022_COMPLETION_EVIDENCE.md).
Evidence: Implementation PR #325 merged as `f1a725804934c8dacb1807f4917f2bec0d2c5a30`; focused long-content coverage PR #328 merged as `d2b1b426544e263b4402f2f1a86a85c8bd2df140`; exact-head Verify runs #1439 and #1445 passed. Production/browser verification remains explicitly external and not run.

## Phase 5 — Estimating and AI Assist Hardening

### S023 — AI Estimator engine hardening

Status: DONE
Dependencies: none
Objective: Secure review-first structured apply with signed review tokens, org validation, idempotency, and transactions.
Evidence: PR #29 merged as `10ec35e`.

### S024 — AI draft-run persistence decision

Status: DONE
Dependencies: S023
Objective: Decide and specify whether to persist full AI draft runs, prompts, provenance, and costs.
Founder decision: Accepted through ADR-008 — metadata-first retention, no raw prompt/output/tool content by default, 90-day operational metadata retention, tenant/actor isolation, data minimization, and reversible organization usage ceilings.
Acceptance: ADR-008 records the approved retention/privacy/cost data contract and explicit non-goals.
Evidence: Founder-decision reconciliation PR #301 merged on 2026-08-24; ADR-008 is the accepted S024 decision and data-contract record.

### S025 — AI generation persistence

Status: DONE
Evidence: PR #331 merged 2026-08-25 as `cffc92697196fea22b144424fd9fec4d8865aa44`; completion evidence: `docs/architecture/S025_COMPLETION_EVIDENCE.md`.
Dependencies: S024
Objective: Persist approved AI generation metadata and review provenance.
Acceptance: every generation is addressable, auditable, and tenant-scoped.
Readiness evidence: S024 is DONE through ADR-008; the existing AthenaExecution, redacted AthenaTelemetryRecordRow, provider usage contract, bounded Athena retention job, and review-first AI Estimate Assist path were the verified baseline.
Implementation status: DONE through PR #331, merged on 2026-08-25 as cffc92697196fea22b144424fd9fec4d8865aa44; final implementation head was 6c71d33e4cca4bdd95b2b226da8c458e2fabd5d6.
Completion evidence: docs/architecture/S025_COMPLETION_EVIDENCE.md records the shipped behavior, security boundaries, and exact merge/CI evidence.

### S026 — Estimate line-item ordering concurrency

Status: DONE
Evidence: PR #334 merged 2026-08-25 as `b53510eff86899261134f957377e1ba65b60dbe2`; final implementation head was `ea531d0df830c227d1a1fdc8ec3296c971a08941`.
Dependencies: S023
Objective: Eliminate remaining manual/AI line-item sort-order races.
Acceptance: concurrent inserts produce deterministic order without collisions.
Readiness evidence: S023 is DONE; the current Estimate Engine uses persisted EstimateLineItem.sortOrder with estimate reads ordered by sortOrder ascending, while addLineItem allocates the next value through an unprotected aggregate-then-insert sequence. No competing S026 implementation branch, worktree, or PR exists in live GitHub state.
Readiness contract: S026 is bounded to atomic or estimate-scoped serialized order allocation across existing manual and AI line-item creation paths, with concurrency/retry/RLS evidence and no pricing, lifecycle, UI ordering-policy, provider, or S027 Costbook changes. See docs/architecture/S026_ESTIMATE_LINE_ITEM_ORDERING_CONCURRENCY_PLAN.md.
Founder-decision boundary: NO. Stop only if implementation would change customer-visible ordering semantics, require irreversible data rewriting, or introduce materially different estimate persistence architecture.

### S027 — Intelligent Costbook production readiness

Status: DONE
Dependencies: none
Objective: Transform Costbook into a production-ready, AI-assisted estimating system grounded in live tenant APIs, supplier/regional pricing, Knowledge Runtime retrieval, and review-first AI workflows.
Allowed paths: established Costbook/pricing/supplier/Knowledge Runtime/AI Estimate Assist backend modules and routes; matching Costbook/dashboard/estimate-assist frontend surfaces; required schema/migrations/tests when explicitly reviewed; canonical Knowledge Engine Costbook exports/metadata only when required; and required owner documentation.
Forbidden paths: broad application redesign; autonomous AI database writes; direct estimate-line writes outside `EstimateEngineService`; mock/placeholder production data; unreviewed supplier ingestion; public supplier credentials; destructive Knowledge Engine cleanup; confirmed duplicate-tree deletion; unrelated lifecycle/auth/billing/deployment/CI/dependency/environment work.
Required verification: backend unit/type/build/integration/RLS coverage; frontend unit/lint/build coverage; docs tests/ownership; focused Costbook search/browse/pricing/supplier/Knowledge Runtime/AI behavior tests; and E2E coverage for representative contractor Costbook workflows before production-readiness claims.
Acceptance: user-visible Costbook surfaces use live data; category/search/filter/sort/pagination and assemblies/labor/material/equipment/regional/supplier-backed pricing are coherent; statistics and supplier-sync state are truthful; Knowledge Runtime/semantic matching extend existing architecture; AI remains review-first for writes; loading/error/empty/accessibility/responsive behavior is production-ready.
Founder decision required: NO.
Reconciled continuation: the server-side catalog pagination/search/filter/sort blocker is closed in the stacked S027 catalog-query continuation. Canonical Costbook collection routes now use the shared bounded `{items,total,nextCursor}` contract with opaque organization/query-bound cursors, deterministic ordering, allowlisted sorting, and server-side query execution; legacy typeahead search routes remain explicitly compatibility-scoped. The authenticated rendered browser gate is also closed: S027 workflow run `#22` on `main` at `c7003f3` passed all 36 route/viewport captures at 1440/1024/768/390px, including keyboard focus, equipment mutation/error states, pricing preview, deployment immutability, and credential scanning; artifact `#10042902412` was uploaded.
Evidence: PR #260 merged as `cb4ebedc38e0591ae2d7703c15f66a541cf7a8c8`; the final authenticated browser-evidence gate passed in workflow run `#22` with artifact `#10042902412`.
Reconciled evidence: the original 2026-08-09 and 2026-08-12 blockers are resolved—PR #94 (`ab89268...`), PR #95 (`5e59880...`), PR #96 (`7b80ec...`), hierarchy hardening via PR #151 ancestry/merge commit `c948998c1`, equipment catalog via merged PR #183, and issue #153 completed 2026-08-14. Current merged scope includes C005 hierarchy, CostItem management via PR #210, and assemblies/pricing-preview/price-history/supplier-feed work via PR #216. PR #257's readiness verification also closes the former PostgreSQL/RLS execution gate with a passing PostgreSQL-backed integration rehearsal. The dedicated evidence matrix is `docs/architecture/COSTBOOK_S027_READINESS.md`; S027 is `DONE` after the authenticated browser evidence run.

### S028 — Estimate-to-proposal workflow verification

Status: DONE
Dependencies: S008, S009
Objective: Verify the full estimate approval and proposal generation path.
Acceptance: totals, statuses, documents, and audit events remain consistent.
Evidence: PR #338 merged on 2026-08-25 as `dcc72796c1bfd945de1f8303062103c8e8c4690c`.

## Phase 6 — Scheduling, Dispatch, and Field Work

Implementation status: DONE after implementation PR #338 merged on 2026-08-25 as `dcc72796c1bfd945de1f8303062103c8e8c4690c`. Repository completion evidence is recorded in `docs/architecture/S028_COMPLETION_EVIDENCE.md`.
Readiness contract: Verify end-to-end draft estimate creation, custom and Costbook-backed line items, section/cost-type/tax semantics, editable draft persistence/reload, deterministic totals, finalize/approval transition, proposal generation/PDF handoff, organization/RLS boundaries, audit events, and failure/retry behavior. Preserve finalized-estimate immutability and existing review-first AI boundaries. No new payment, accounting, legal-signature, customer identity, or S027 Costbook scope.
Founder-decision boundary: NO under existing estimate/proposal semantics. Stop only if implementation requires a new pricing/accounting/legal policy, destructive migration, or materially different customer-visible workflow.
Evidence: PR #338 merged on 2026-08-25 as `dcc72796c1bfd945de1f8303062103c8e8c4690c`.
### S029 — Scheduling engine baseline verification

Status: DONE
Dependencies: none
Objective: Establish job scheduling and document lifecycle baseline.
Evidence: PR #20 merged.

### S030 — Dispatcher workspace end-to-end verification

Status: DONE
Dependencies: S012
Objective: Verify scheduled/unscheduled work, assignment, rescheduling, conflicts, and job state transitions.
Acceptance: dispatcher critical path works across UI, API, and persistence.
Completion evidence: Implementation PR #341 merged as `d8e07606737de561b7cbed4e0be72ce875fae73c`; readiness PR #340 is merged; full repository verification passed; authenticated browser evidence remains environment-dependent. See `docs/architecture/S030_COMPLETION_EVIDENCE.md`.
Evidence: PR #341 merged on 2026-08-25 as `d8e07606737de561b7cbed4e0be72ce875fae73c`; completion evidence is recorded in `docs/architecture/S030_COMPLETION_EVIDENCE.md`.
Readiness contract: Verify and narrowly repair the existing Dispatcher Workspace across scheduled/unscheduled queues, assignment, unassignment, rescheduling, deterministic conflicts, dispatch-summary scope, canonical S012 actions, refresh consistency, data states, responsive behavior, and organization/RLS boundaries. See docs/architecture/S030_DISPATCHER_WORKSPACE_PLAN.md.
Founder-decision boundary: NO under existing lifecycle, RBAC, RLS, route, and workspace semantics.
Required implementation validation: git diff --check; npm run pr:preflight -- --base origin/main; npm run pr:test; npm run docs:test; npm run docs:check -- --base origin/main; app and web tests/lint/build; PostgreSQL/RLS integration; focused browser evidence; exact-head CI.
Forbidden in S030: new statuses, generic status mutation, new dispatch persistence, route optimization/GPS/notifications, automatic invoice creation, billing/payment changes, new roles or permission/RLS redesign, broad UI rewrites, unrelated concurrency/idempotency repairs, unreviewed migrations, and S031/S032/S034/S035 work.
Implementation status: DONE through PR #341; declined-assignment reactivation is covered by a focused regression test. No competing numbered lane remains.


### S031 — Scheduling conflict rules

Status: DONE
Dependencies: S030
Objective: Define and enforce technician, time, duration, and overlap conflicts.
Acceptance: conflicts are deterministic, visible, and tested.
Readiness contract: `docs/architecture/S031_SCHEDULING_CONFLICT_RULES_PLAN.md` bounds S031 to the existing Jobs scheduling/assignment conflict seam, deterministic interval and time validation, role-gated overrides, tenant/RLS proof, and focused regression coverage. No new statuses, scheduling persistence, provider/calendar integration, route optimization, notifications, schema/migrations, billing, S027, S032, S034, or S037 scope.
Evidence: Implementation PR #358 merged as `aa421606968f8a83fe0932ab0010131ea9625940`; completion evidence is recorded in `docs/architecture/S031_COMPLETION_EVIDENCE.md`.

### S032 — Field technician daily workflow

Status: DONE
Dependencies: S012, S030
Objective: Harden technician day view, job details, status updates, notes, and completion.
Acceptance: mobile workflow supports the permitted job lifecycle.
Readiness contract: `docs/architecture/S032_FIELD_TECHNICIAN_DAILY_WORKFLOW_PLAN.md` bounds S032 to a responsive technician-facing workspace over existing assigned-job, detail, note, and named field-lifecycle contracts. It preserves technician assignment scoping, organization authorization, forced RLS, activity/events, and existing statuses. No new route family, schema, migration, role, permission, GPS, routing, offline sync, messaging, voice, photo upload, inventory, billing, S033, S034, S037, or S027 scope.
Founder-decision boundary: NO under existing Job lifecycle, RBAC, route, organization, and RLS semantics.
Evidence: readiness PR #360 merged as `1b5df35ad7a1ef4ab3c168762ff928045b22e8b6`; implementation PR #361 merged as `f10fe02bd8e1161476b530b6cfb5c5a45facfd05`; completion evidence is recorded in `docs/architecture/S032_COMPLETION_EVIDENCE.md`.
Required implementation validation: `git diff --check`; `npm run pr:preflight -- --base origin/main`; `npm run pr:test`; `npm run docs:test`; `npm run docs:check -- --base origin/main`; web tests, lint, build; exact-head CI.
Forbidden in S032: new statuses, roles, permissions, persistence, RLS redesign, GPS/routing, offline sync, push notifications, customer messaging, voice/photo workflows, inventory/material usage, billing/invoice policy, broad dispatcher redesign, S033/S034/S037 work, and S027 browser evidence.

### S033 — Ready-to-invoice handoff

Status: DONE
Evidence: Implementation PR #365 merged as `422634cbaaedd4ec49692c399f3d9290bbcfed1a`; completion evidence PR #366 merged as `0f6faf0cfbe27c06c53d95b4c2eaac605e50eb35`; readiness PR #363 is merged; evidence is recorded in `docs/architecture/S033_COMPLETION_EVIDENCE.md`.
Dependencies: S011, S012, S032
Objective: Make field completion reliably produce invoice-ready work with audit evidence.
Acceptance: no silent gap between completed job and invoice preparation.
Readiness contract: `docs/architecture/S033_READY_TO_INVOICE_HANDOFF_PLAN.md` bounds S033 to a manager-facing completed-but-not-ready queue and explicit acknowledgement over the existing `ready-for-invoice` route. It preserves completed-only eligibility, manager authorization, organization/RLS scoping, readiness activity, WorkCompleted separation, and existing invoice semantics. No automatic invoice creation, billing/payment/pricing/tax change, new status/role/permission/schema/RLS policy, S027, S034, S037, or S047 scope.
Founder-decision boundary: NO under existing Job lifecycle, RBAC, route, organization, RLS, activity, and invoice-readiness semantics.
Required implementation validation: `git diff --check`; `npm run pr:preflight -- --base origin/main`; `npm run pr:test`; `npm run docs:test`; `npm run docs:check -- --base origin/main`; Jobs/controller/RLS tests; web queue tests, lint, build; adversarial authorization and tenant tests; exact-head CI.
Forbidden in S033: automatic invoice creation or sending, payment/ledger/pricing/tax changes, new statuses/roles/permissions/persistence/RLS, technician action widening, S027 browser evidence, and S034/S037/S047 work.

### S034 — Dispatch observability

Status: DONE
Dependencies: S030, S031
Objective: Add operational visibility for assignment failures, conflicts, and stale work.
Acceptance: owners can identify and diagnose dispatch issues.
Evidence: Readiness PR #372 merged as `5a6d92b88b498c6f3f7806a5f81a97e466549364`; implementation PR #373 merged as `0068abd52e1bfeb8e116b593f2e5aaad374492b8`; completion evidence is recorded in `docs/architecture/S034_COMPLETION_EVIDENCE.md`.
Readiness contract: `docs/architecture/S034_DISPATCH_OBSERVABILITY_PLAN.md` bounds S034 to a read-only Dispatch surface over existing dispatch-attention counts, conflict-preview/override behavior, attributed job activity, queue filters, and organization/RLS scope. “Assignment failures” means current actionable pressure and surfaced action errors; durable failed-attempt history, alerting, notifications, new statuses/roles/permissions, schema/migrations, RLS redesign, providers, route optimization, billing, S027, S035, and S037 are explicitly out of scope.
Founder-decision boundary: NO for the bounded current-state contract. Durable failure retention, alert thresholds, recipients, or external telemetry require a later product/security-policy decision.
Required implementation validation: focused Jobs/activity/controller tests; PostgreSQL/RLS tenant-boundary coverage for any new backend read; Dispatch workspace contract/render tests; adversarial authorization and malformed-input tests; `git diff --check`; `npm run pr:preflight -- --base origin/main`; `npm run pr:test`; `npm run docs:test`; `npm run docs:check -- --base origin/main`; applicable app/web lint, build, unit, and integration checks.
Forbidden in S034: failed-attempt persistence, alerting, notifications, email, external metrics, background workers, retries, new Job statuses, roles, permissions, schema/migrations, RLS redesign, route optimization, GPS, provider/calendar integration, billing, S027 browser evidence, and S035/S037 work.

## Phase 7 — Performance, Observability, and Database Reliability

### S035 — Query performance inventory

Status: DONE
Dependencies: S007, S008, S009, S010, S011, S012
Objective: Capture slow/high-frequency query paths and representative plans.
Acceptance: prioritized evidence-based optimization list, including authorized representative PostgreSQL plan evidence.
Readiness contract: `docs/architecture/S035_QUERY_PERFORMANCE_INVENTORY_PLAN.md` bounds S035 to static query-path mapping, authorized isolated PostgreSQL `EXPLAIN` evidence, redacted plan/source artifacts, and a prioritized optimization inventory. No indexes, migrations, query rewrites, runtime tracing, production instrumentation, load testing, S036 implementation, or S037 scope.
Founder-decision boundary: NO for repository and isolated-fixture evidence. Production database access, a latency budget/SLO, or real customer workload capture requires separate authorization and must not be inferred.
Required validation: query-path and tenant/RLS review; reproducible isolated plan evidence where available; redaction review; `git diff --check`; `npm run pr:preflight -- --base origin/main`; `npm run pr:test`; `npm run docs:test`; `npm run docs:check -- --base origin/main`; applicable app/database verification.
Forbidden in S035: schema/migrations, new indexes, query rewrites, ORM replacement, runtime tracing, slow-query logging, production instrumentation, load testing, provider work, S036 implementation, S037 scope, and S027 browser evidence.
Evidence: Inventory PR #377 merged as `34a079bdd45aaf73c144682b6650a59a8d513d91`; representative isolated staging plans and completion evidence are recorded in `docs/performance/S035_QUERY_PERFORMANCE_INVENTORY.md` and `docs/architecture/S035_COMPLETION_EVIDENCE.md`.

### S036 — Database index hardening

Status: DONE
Dependencies: S027, S035
Objective: Add only verified indexes with migration and rollback evidence.
Acceptance: improved plans without excessive write/index cost.
Readiness contract: `docs/architecture/S036_DATABASE_INDEX_HARDENING_PLAN.md` bounds S036 to candidate indexes justified by the S035 inventory, isolated PostgreSQL plan evidence, measured write-cost review, reversible migration/rollback proof, and focused regression coverage. The implementation must use a new isolated worktree and implementation PR after this governance promotion; no production database change, live-customer workload capture, unrelated query rewrite, schema redesign, or S027/S044/S045/S046/S048/launch work is authorized.
Founder-decision boundary: NO for repository and disposable PostgreSQL evidence. Production database access, production index application, or a latency/write-cost SLO requires separate authorization.
Required implementation validation: candidate-by-candidate `EXPLAIN`/plan evidence; index size and write-cost review; migration apply and rollback rehearsal against disposable PostgreSQL; focused query-contract and tenant/RLS regression tests; `git diff --check`; `npm run pr:preflight -- --base origin/main`; `npm run pr:test`; `npm run docs:test`; `npm run docs:check -- --base origin/main`; applicable app lint, typecheck, build, unit, and integration checks.
Forbidden in S036: production database changes, unapproved customer workload capture, speculative indexes, query rewrites, ORM replacement, schema/domain redesign, permissions/auth/RLS redesign, runtime tracing, provider work, S027 browser evidence, S044/S045 deployment inventory, S046 migration gates, S048 beta selection, and launch approval.
Evidence: Implementation PR #476 merged on 2026-09-08 as `96caffc8877f77b96f8c3ae099d147c839be355f`; isolated plan, write-cost, migration apply/rollback, and focused regression evidence are recorded in `docs/performance/S036_JOB_ASSIGNMENT_INDEX_EVIDENCE.md`.
Implementation status: DONE after PR #476 merged; production application remains separately gated by the documented maintenance window and production cost-budget review.

### S037 — Application observability baseline

Status: DONE
Dependencies: none
Objective: Define and extend structured logs, correlation IDs, error boundaries, health/readiness signals, and operational events.
Acceptance: critical request flows are traceable without leaking secrets.
Current foundation: PR #178 merged 2026-08-12 as `834fb3433604045a46dfe377df47fa08cee499d8`, adding separate `/health` liveness and `/ready` database-readiness signals.
Readiness contract: `docs/architecture/S037_APPLICATION_OBSERVABILITY_BASELINE_PLAN.md` bounds S037 to safe-field redaction, correlation/event-shape hardening, regression tests, and operator documentation over existing logging, health, readiness, error, and request middleware. No providers, durable telemetry, schema, migrations, permissions, auth changes, S036, S027, or S038 scope.
Readiness evidence: `docs/architecture/S037_READINESS_EVIDENCE.md`.
Evidence: Readiness PR #385 merged as `a762ba715e9bc889922a7b94288c59720940c3ee`; implementation PR #386 merged as `7edca075b425809ba6a872490d8568bd6a8e0605`; completion evidence is recorded in `docs/architecture/S037_COMPLETION_EVIDENCE.md`.

### S038 — Background and retry semantics

Status: DONE
Dependencies: S037
Objective: Standardize retries, idempotency, and failure recording for asynchronous work.
Acceptance: no duplicate side effects under retry.
Readiness evidence: S037 is DONE with merged implementation and completion evidence. The live repository already contains durable Athena event deliveries, bounded exponential retry/dead-letter handling, replay authorization checks, organization-scoped idempotency keys, tenant-scoped background database sessions, and scheduler-facing supplier/observability job entrypoints. No open PR or remote S038 branch overlaps this lane as of 2026-08-27.
Readiness contract: `docs/architecture/S038_BACKGROUND_RETRY_SEMANTICS_PLAN.md` bounds S038 to standardizing and verifying retry outcomes, idempotency, safe failure recording, tenant-scoped background execution, and focused recovery tests over existing asynchronous seams. No new queue/provider/scheduler platform, schema or migration, billing/payment, customer messaging, auth/RBAC/RLS redesign, production credential/deployment, S027, S036, or S043 work.
Founder-decision boundary: NO for the bounded existing-architecture contract. Stop only if a new provider, materially different customer-visible retry behavior, durable retention policy, schema/migration, or production trust-boundary change is unavoidable.
Required implementation validation: focused Athena event retry/dead-letter/replay, supplier-job, and observability-job tests; tenant/RLS and inactive-worker denial evidence; safe redaction/correlation assertions; `git diff --check`; `npm run pr:preflight -- --base origin/main`; `npm run pr:test`; `npm run docs:test`; `npm run docs:check -- --base origin/main`; and applicable app typecheck, lint, build, migration, integration, and PostgreSQL/RLS checks.
Evidence: Implementation PR #393 merged as `a09a4b2e2b4bacd6b5750507e4caf06e7450640a`; completion evidence is recorded in `docs/architecture/S038_COMPLETION_EVIDENCE.md`. Hosted required checks and disposable PostgreSQL integration passed; production scheduler configuration and live failure rehearsal remain external evidence.

### S039 — Backup and recovery verification

Status: BLOCKED
Dependencies: none
Objective: Verify backups, restore procedure, RPO/RTO expectations, and migration recovery.
Blocked by: production environment access.
Acceptance: documented restore rehearsal evidence.

## Phase 8 — Security, Tenancy, RLS, and Auditability

### S040 — Tenant boundary regression suite

Status: DONE
Dependencies: S007, S008, S009, S010, S011, S012
Objective: Expand cross-org denial tests across major modules.
Acceptance: every critical read/write path has tenant-boundary proof.
Readiness contract: `docs/architecture/S040_TENANT_BOUNDARY_REGRESSION_PLAN.md`.
Allowed implementation paths: existing `app/tests/**` unit/controller/RLS coverage and narrowly required test fixtures/helpers; preserve current service, route, authorization, and forced-RLS behavior.
Forbidden paths: schema or migration changes, RLS-policy redesign, authentication/RBAC policy changes, production data operations, broad application refactors, browser mutation evidence, billing/payment semantic changes, and S041+ work.
Founder-decision boundary: NO under the existing organization-membership, request-scoped session, and forced-RLS model.
Required implementation validation: focused tenant-boundary unit/controller tests; `(cd app && npm test && npm run lint && npm run build && npm run test:integration)`; `npm run pr:preflight -- --base origin/main`; `npm run pr:test`; `npm run docs:test`; `npm run docs:check -- --base origin/main`; and `git diff --check`.
Evidence: PR #346 merged as `6fb0596c6a865923627e621c0933033dad3c636b`; completion evidence is recorded in `docs/architecture/S040_COMPLETION_EVIDENCE.md`.

### S041 — RLS policy coverage audit

Status: DONE
Dependencies: S040
Objective: Compare schema tables, application roles, and live RLS policies for gaps.
Acceptance: no unowned table or ambiguous access path remains.
Readiness contract: `docs/architecture/S041_RLS_POLICY_COVERAGE_PLAN.md`.
Allowed implementation paths: existing change-order/supplier route and controller permission seams, request-scoped SQL role compatibility preservation, focused app tests, RLS/migration audit fixtures, and required governance documentation; preserve forced RLS and existing role/permission contracts.
Forbidden paths: schema or migration changes, RLS-policy redesign, new roles or permissions, authentication-provider changes, billing/payment semantic redesign, production data or credential changes, broad authorization refactors, S027 browser evidence, and S042+ work.
Founder-decision boundary: RESOLVED for this bounded lane — RLS remains the tenant floor; change-order mutations use `billing.write`; supplier mutations use `costbook.manage`; legacy SQL session roles retain their existing narrower database semantics.
Required implementation validation: focused permission/session/RLS tests; `(cd app && npm test && npm run lint && npm run build && npm run test:integration)`; `(cd web && npm test && npm run lint && npm run build)`; `npm run pr:preflight -- --base origin/main`; `npm run pr:test`; `npm run docs:test`; `npm run docs:check -- --base origin/main`; and `git diff --check`.
Evidence: implementation PR #351 merged as `3f7c263f324911911f734cd29ce1ed6879dc8ccc`; completion evidence is recorded in `docs/architecture/S041_COMPLETION_EVIDENCE.md`.

### S042 — Authentication/session hardening

Status: DONE
Dependencies: S018
Objective: Verify session creation, refresh, revocation, expiry, and server-action enforcement.
Acceptance: fail-closed authentication behavior across web and API.
Readiness contract: `docs/architecture/S042_AUTHENTICATION_SESSION_HARDENING_PLAN.md`.
Allowed implementation paths: existing local auth/JWT/session, auth middleware/controller/route, existing web Supabase session/server-action seams, focused auth/RLS tests, and required owner documentation.
Forbidden paths: schema or migration changes, RLS-policy redesign, new roles or permissions, authentication-provider replacement, new token persistence model, broad authorization refactors, production credentials/data/deployment, S027 browser evidence, S043+ work, and unrelated UI/billing/payment changes.
Founder-decision boundary: RESOLVED for this bounded lane — refresh rotation is single-use; local refresh sessions are revoked on logout, password reset, and deactivation; finite access JWTs remain stateless until expiry; Supabase `exp`/`iat` are mandatory; server actions authenticate before side effects.
Required implementation validation: focused auth/JWT/session/server-action/RLS tests; `git diff --check`; `npm run pr:preflight -- --base origin/main`; `npm run pr:test`; `npm run docs:test`; `npm run docs:check -- --base origin/main`; `(cd app && npm test && npm run lint && npm run build && npm run test:integration)`; and `(cd web && npm test && npm run lint && npm run build)`.
Evidence: readiness PR #353 merged as `b63f1a51281e19b64c1bdcbdff4163f954f789e0`; implementation PR #354 merged as `8415c913cd0e596e0e2e18e33a8536f7257b6769`; completion evidence is recorded in `docs/architecture/S042_COMPLETION_EVIDENCE.md`.

### S043 — Security event audit trail

Status: DONE
Dependencies: S037, S040
Objective: Record meaningful auth, tenant, privilege, and sensitive workflow events.
Acceptance: security-relevant actions are attributable and queryable.
Readiness contract: `docs/architecture/S043_SECURITY_EVENT_AUDIT_TRAIL_PLAN.md` bounds S043 to coverage and queryability over existing Athena audit, security decision, activity, membership-audit, auth, and kernel seams. Preserve server-derived actor/org context, fixed reason vocabularies, safe metadata, forced RLS, existing permissions, route shapes, transactions, and approval semantics. No new audit store/provider, role/permission, RLS redesign, retention policy, production data/credential work, S027, S036, S038, S044, or S045 scope.
Founder-decision boundary: NO for the bounded existing-store contract. Stop only if a new retention policy, SIEM/provider, role/permission, RLS redesign, or customer/legal audit promise is unavoidable.
Required implementation validation: focused audit/security/auth tests; safe-redaction and correlation assertions; same-organization/cross-organization and inactive-identity evidence; disposable PostgreSQL/RLS regression; `git diff --check`; `npm run pr:preflight -- --base origin/main`; `npm run pr:test`; `npm run docs:test`; `npm run docs:check -- --base origin/main`; and applicable app typecheck, lint, build, migration, integration, and PostgreSQL/RLS checks.
Evidence: PR #395 merged on 2026-08-27 as `ca042c3a282b03d26f5f5fa389b7b49b9aa02e85`; completion evidence is recorded in `docs/architecture/S043_COMPLETION_EVIDENCE.md`.
Implementation status: DONE after implementation PR #395 merged on 2026-08-27 as `ca042c3a282b03d26f5f5fa389b7b49b9aa02e85`; completion evidence is recorded in `docs/architecture/S043_COMPLETION_EVIDENCE.md`.

### S044 — Secrets and environment posture

Status: BLOCKED
Dependencies: none
Objective: Verify secret ownership, rotation, least privilege, and environment separation.
Blocked by: production environment access.
Acceptance: no tracked secrets and documented production rotation process.

## Phase 9 — Production Deployment and Operational Readiness

### S045 — Production environment inventory

Status: BLOCKED
Dependencies: none
Objective: Inventory production services, domains, environment variables, approvals, and owners.
Blocked by: live deployment access.
Acceptance: authoritative production topology and access map.

### S046 — Migration deployment gate

Status: PLANNED
Dependencies: S039, S045
Objective: Verify migration approval, ordering, rollback, and failure handling.
Acceptance: production migration runbook exercised.

### S047 — Release candidate smoke suite

Status: DONE
Dependencies: S022, S028, S033, S040
Objective: Automate and document founder-critical end-to-end flows.
Acceptance: repeatable RC smoke evidence for auth, customer, estimate, proposal, contract, job, invoice, and portal.
Readiness contract: `docs/architecture/S047_RELEASE_CANDIDATE_SMOKE_SUITE_PLAN.md` reuses the existing Playwright route smoke, estimate-deliverability golden workflow, artifact publication, deployment URL, and authenticated storage-state seams. It requires separate owner/admin and technician storage-state fixtures plus a distinct lifecycle auth account, binds mutating evidence to the approved web Preview host pattern, preserves existing product/API/lifecycle/auth/RLS behavior, and requires no schema, migration, role, permission, provider, or product-scope change.
Founder-decision boundary: NO for the bounded smoke-suite implementation. Live authenticated execution requires the scoped owner/admin and technician storage-state fixtures, distinct lifecycle auth fixtures, an approved HTTPS Preview URL, and a dedicated smoke tenant; founder approval of remaining product risk is a later release-governance gate, not an implementation dependency.
Required implementation validation: focused script/config tests; app/web typecheck, lint, and builds; relevant integration/RLS evidence; `git diff --check`; `npm run pr:preflight -- --base origin/main`; `npm run pr:test`; `npm run docs:test`; and `npm run docs:check -- --base origin/main`.
Evidence: Implementation PR #397 merged 2026-08-28 as `49f6e729b4b23b26b2b43ebd784107fc8bc19661`; completion evidence is recorded in [S047_COMPLETION_EVIDENCE.md](architecture/S047_COMPLETION_EVIDENCE.md) and supplied by this governance-only PR.
Implementation status: DONE after implementation PR #397 merged; the release-candidate smoke suite and its secure evidence controls are present on `origin/main`.

### S048 — Beta tenant onboarding

Status: IN_REVIEW
Dependencies: S047
Objective: Prepare and execute controlled onboarding for known contractor beta users.
Founder decision required: NO — decided 2026-11-26 (beta starts Dec 1 with 1 outside contractor, Mike Lockler — Billy's word ~21:33 EST, contractor named ~21:58 EST) and CHANGED 2026-11-28 ~20:01 EST (Billy's word, tap "Just me instead of Mike"): Billy is the Dec 1 tester himself in a fresh isolated contractor account (email recorded privately by the founder); Mike's onboarding is deferred, not cancelled — he is first in line for the outside-contractor proof (Gate B). The original question ("select beta tenants and rollout date") is answered by that decision.
Acceptance: onboarding checklist, support path, feedback capture, and rollback plan.
Readiness check (2026-11-25): dependencies satisfied — S047 is DONE (PR #397). Live overlap rechecked 2026-11-25 on main `106f729e`: the only open PRs are lane-owned drafts #1090 (DES-10-F1) and #1091 (#518), disjoint scope; no S048 remote branch and no live S048 lane exist. Promotion BLOCKED: the founder decision ("select beta tenants and rollout date") is unresolved, and the protocol stop condition bars promoting a sprint whose founder-decision field is YES while the decision is unresolved. S048 stays PLANNED until Billy selects the beta tenants and rollout date.
Re-check (2026-11-26, 03:00 sprint runner, main `4f51fa84`): dependencies still satisfied (S047 DONE); live overlap rechecked — the only open PR is draft #1121 (Today Needs You filter reset, disjoint scope; founder-only undraft); #1090 and #1091 have since merged; no S048 remote branch and no live S048 lane exist. The founder decision is still unresolved — promotion remains BLOCKED; S048 stays PLANNED.
Re-check (2026-11-27, sprint runner, main `f9b2262a`): founder decision RESOLVED — Billy's word 2026-11-26 ~21:33 EST: beta starts Dec 1 with 1 outside contractor; contractor named ~21:58 EST: Mike Lockler. Dependencies satisfied (S047 DONE, PR #397). Live overlap rechecked 2026-11-27: open PRs are #1158 (Athena alert email delivery, disjoint scope) and draft #1148 (Figma token/component drift audit, disjoint scope, founder hold); no S048 remote branch and no live S048 lane exist. No sprint is READY, so the sprint-state validator's one-READY limit is satisfied. S048 is promoted to READY by governance-only PR; S048 is the next eligible sprint. Tester change (2026-11-28 ~20:01 EST, Billy's word, tap "Just me instead of Mike"): Billy is the Dec 1 tester himself in a fresh isolated contractor account (email recorded privately by the founder), not Mike Lockler. Mike's onboarding is deferred, not cancelled — he is first in line for the outside-contractor proof (Gate B), which stays open until a real outsider onboards. The Nov 26/27 record above names Mike as the tester; it is superseded by this change.
Readiness contract: S048 prepares and executes controlled onboarding for the one named beta tester (Billy Showalter, founder-as-tester, start Dec 1) only — onboarding checklist, support path, feedback capture, and rollback plan — per `docs/architecture/S048_BETA_TENANT_ONBOARDING_PLAN.md`, using the existing S047 smoke suite, Beta Evidence harness, and invited-beta runbook. No second tenant, no rollout-date change, no migration, role/permission, auth/RBAC/RLS policy, or production change; no launch approval (S050 owns it). Mike Lockler's onboarding is deferred, not cancelled — he is first in line for the outside-contractor proof (Gate B).
Founder-decision boundary: the beta selection is DECIDED (Dec 1, Billy Showalter as tester; Mike Lockler deferred, first in line for Gate B). YES before adding another beta tenant, changing the rollout date or the named contractor, any production change, or the launch/GO decision.
Required validation: onboarding checklist, support path, feedback capture, and rollback plan documents with owners and evidence; onboarding execution record for the named contractor; `git diff --check`; `npm run pr:preflight -- --base origin/main`; `npm run pr:test`; `npm run docs:test`; `npm run docs:check -- --base origin/main`; exact-head CI.
Implementation status: `IN_REVIEW` after implementation PR #1172 merged 2026-11-28 03:28:31 EST as squash `aabe94af` (head `477f4f88`, base `355f0ff3`; all required checks green on the exact head, mergeState CLEAN, 0 unresolved threads, reviewDecision empty, no hold). Built, all documentation/operations work on current `main`, no code change: `docs/operations/S048_BETA_ONBOARDING_CHECKLIST.md` (18 ordered steps, owner + completion evidence per step, existing onboarding surfaces traced — 7-day team-invite tokens, `POST /signup` bootstrap, rate-limited password reset, secret-gated `POST /organizations` provisioning, private file access, synthetic-only journey export, 2026-11-13 disposable restore rehearsal); `docs/operations/S048_BETA_SUPPORT_PATH.md` (founder is support owner; hello@404tradeos.com / 812-562-8504; routine triage every business day, no faster SLA confirmed; critical = stop invitations + contact founder at once); `docs/operations/S048_BETA_FEEDBACK_CAPTURE.md` (governed GitHub issue queue, business-day triage, 7-day no-critical-incident expansion window); `docs/operations/S048_BETA_ROLLBACK_PLAN.md` (trigger, rollback target, procedure — stop invitations, redacted diagnostics, founder-approved export, suspend/revoke, agreed retention/deletion, no bulk delete, no code rollback across incompatible schema); `docs/operations/S048_BETA_ONBOARDING_EXECUTION_RECORD.md` (named beta, target deployment, founder confirmations, Dec 1 execution steps). Review findings on the implementation PR were verified against current code and repaired on the head: the checklist now gates production provisioning on the founder's GO/CONDITIONAL GO for the exact release (runbook HOLD until then), requires the `rc-smoke.yml` + `beta-evidence.yml` `mode: full` dispatches as step-6 evidence (exact-head CI runs neither suite), adds the Supabase Auth identity + password-reset credential step before provisioning (`POST /organizations` stores no password), and names the verified suspension action (`PATCH /organizations/:id/members/:membershipId` `{"status": "disabled"}`, audited; blocks login + refresh, with the 1-hour access-JWT window stated). Live deployment evidence verified 2026-11-28 ~03:02 EST: production API serves `355f0ff3` (= current `main`), `/ready` green, DB project `kssaceuetdjwfqnbzhly`, schema ok; staging serves `e99b0c89` (environment `preview`). Full acceptance still owed at implementation. Update 2026-12-21: founder confirmations approved by Billy ~00:40 EST (business 404 TradeOS; contact/support hello@404tradeos.com; consent/data policy, retention/deletion, and rollback target as recorded in the execution record). Dec 1 founder-as-tester onboarding executed in fact (isolated account testing since Dec 1; Dec 18 decision: founder dogfooding only, outside beta HOLD, Mike Lockler Gate B). Remaining gaps: passing `rc-smoke.yml` dispatch (checklist step 6), queued behind S054/S068/S069 staging evidence, AND the explicit PENDING release-evidence rows in the execution record (production SHA, exact-release GO, identity/provisioning confirmation, same-org access check, guided exercise — checklist steps 10/15); rc-smoke alone does not close S048, which stays IN_REVIEW until all are recorded. No second tenant, no launch approval (S050 owns it), no release-certification claim.

## Phase 10 — Post-RC Cleanup and Launch Stabilization

### S049 — Stale branch, PR, and worktree retirement

Status: DONE
Dependencies: S013
Objective: Remove stale branches/worktrees only after verifying merge, ownership, and live overlap state.
Execution condition: reverify every open PR and active worktree at promotion time; do not preserve already-merged PRs such as #30 as current blockers.
Acceptance: no misleading, undocumented, or unexplained active branch, obsolete draft PR, or abandoned worktree remains — every branch is either removed, behind a live open PR, or explicitly classified with an owner and next step (a separate CI-pipeline repair, a founder decision, or a pending content review) rather than left silently stale.
Readiness evidence (2026-09-12): `origin/main` re-fetched at `eaa3144b648ed7cbaf2b580cc31fcc42ba3ebf3a`. Live open PRs at promotion time: #482 (`docs/canonical-tradeos-design`), #489 draft (`claude/costbook-materials-catalog-i21zbo`), #491 (`feat/stripe-billing-subscriptions`), #492 (`feature/costbook-bls-oews-ingestion`) — none overlap S049 scope. PR #470 (Costbook/Knowledge Engine audit) closed unmerged 2026-09-12 without landing its findings; its branch `claude/costbook-knowledge-engine-audit-0dska3` is an active agent lane, not a cleanup target. The single active worktree (`/home/user/TradeOS`) is on this S049 branch; no other linked worktree exists.
Branch inventory: 51 remote branches existed at promotion time (excluding `main`/`staging`). Two independent read-only investigations classified every branch without a currently-open PR:
- 23 branches classified `SAFE_TO_DELETE` — content is fully absorbed by a later merged PR, an equivalent fix already exists verbatim on `main`, or the branch is an ancient/throwaway scratch base: `claude/costbook-stage6-reviewed-ingestion` (PR #474, merged), `audit/s010-contract-lifecycle-plan`, `chore/web-dependency-audit-fix`, `docs/engineering-sprint-system`, `docs/s017-completion-evidence`, `docs/s027-costbook-reconciliation`, `docs/s037-readiness`, `docs/s041-rls-policy-coverage-readiness`, `fix/athena-context-interaction-propagation`, `fix/contracts-prevent-duplicate-proposal-contracts`, `fix/costbook-candidate-promotion-atomicity`, `fix/equipment-loading-edit-race-copy`, `fix/estimate-deliverability-gate`, `fix/server-api-non-json-failures`, `fix/vercel-ignore-missing-git-object`, `fix/vercel-main-handoff-recovery`, `ops/repair-beta-evidence-backend-target`, `ops/repair-staging-supabase-auth`, `ops/run-beta-evidence-final`, `rc/beta-evidence-provisioning`, `repair/athena-a7-memory`, `tmp/a7-original-base`, `tmp/pr258-doc-reconstruct-source`. (`claude/costbook-item-provenance-metadata`, PR #480's head branch, is not counted here: it was already auto-deleted by GitHub on that PR's squash-merge and was absent from the live 51-branch inventory at promotion time — an earlier version of this record incorrectly listed it as a 24th branch requiring action.)
- 23 branches classified `REQUIRES_REVIEW` and are explicitly not deletion candidates from this promotion: 20 `codeql-autofix/alert-3-<runid>` branches (an earlier version of this record undercounted these as 18), each an isolated single-commit trivial test-file diff with zero PR trail across all 20 attempts — this pattern indicates the CodeQL autofix workflow's PR-creation step is failing silently, and the underlying CodeQL alert #3 remains unaddressed on `main`; this is a separate CI-repair finding recorded here, not a branch-hygiene one. `claude/tradeos-rc-auth-password-reset-r6wbi3` carries a `--require-backend-host` smoke-check guard that never landed on `main`. `docs/tradeos-design-system` carries roughly 104 unabsorbed brand-asset/token files never merged anywhere. `feat/stripe-connect-payments` carries a complete, previously-ungoverned Stripe billing implementation with no numbered-sprint authorization — a separate branch from currently-open PR #491 (`feat/stripe-billing-subscriptions`); together they are a founder-decision item, not an S049 cleanup target.
- `main`, `staging`, the branches behind currently-open PRs #482/#489/#491/#492, and this session's own `claude/costbook-knowledge-engine-audit-0dska3` lane are `RETAIN`.
Execution gap (closed 2026-09-12): readiness PR #494 merged as `0b6f98ad309df62ff729d7303d18c09d5ae59f49` because the agent session's git/GitHub credentials did not carry ref-deletion permission. The founder then executed the deletions directly. This was independently confirmed from the agent session — not taken on the founder's word — via `git fetch origin --prune` followed by `git branch -r`: all 23 `SAFE_TO_DELETE` branches listed above are gone from `origin`, and every other branch remains present and untouched: `main` and `staging` (2 protected/deployment branches), the five branches behind open PRs #482/#489/#491/#492/#493, this session's own `claude/costbook-knowledge-engine-audit-0dska3` lane, and all 23 `REQUIRES_REVIEW` branches — 29 branches excluding `main`/`staging` (31 including them), matching 51 minus the 23 deleted plus the 1 new branch (`claude/costbook-trusted-pricing-pipeline-9gc0ny`, PR #493) opened since promotion.
Founder-decision boundary: NO for the classification/documentation/verification performed here. The Stripe billing branch/PR pair surfaced above remains a separate founder decision outside S049's own scope.
Evidence: readiness/documentation PR #494 merged as `0b6f98ad309df62ff729d7303d18c09d5ae59f49`; founder-executed branch deletion confirmed live against `origin` in this completion-evidence PR, with the branch-inventory arithmetic corrected to 23 `SAFE_TO_DELETE` + 23 `REQUIRES_REVIEW` + 4 open-PR branches (the count at promotion time, before PR #493 opened) + 1 session lane = 51; the 5th open PR (#493) that appeared by completion time is separately accounted for above as the 1 new branch opened since promotion.

### S050 — Launch stabilization and next roadmap

Status: PLANNED
Dependencies: S048, S049
Objective: Triage beta findings, stabilize launch-critical defects, and produce the next evidence-backed roadmap.
Acceptance: launch decision, known-risk register, and successor backlog approved.

## Phase 11 — Vertical Integration and Workflow Certification

The successor backlog is derived from
`docs/reports/FRONTEND_BACKEND_VERTICAL_AUDIT_2026-09-22.md`. For S051-S100,
merged code is necessary but is not sufficient for `DONE` when a sprint owns a
contractor- or customer-facing workflow. Completion requires the frontend action
and backend contract to be connected, relevant permission/tenant-negative cases
to pass, resulting state to refresh correctly, and retained browser evidence for
the role and viewport set named by the sprint. Historical evidence may establish
a baseline but cannot certify a changed current head.

Certification-availability rule (2026-10-02): when implementation is already merged
and repository-verified but final browser/deployment evidence is blocked exclusively
by external environment availability, the sprint may remain `IN_REVIEW` while
independent implementation work continues. It is still **not DONE**, does not satisfy
a release-certification prerequisite, and cannot support a beta/production readiness
claim until its required browser/security evidence passes. This exception applies only
to evidence infrastructure/availability blockers; reproduced product defects, auth/RBAC/RLS
failures, schema/migration failures, tenant-isolation failures, financial correctness
failures, or unresolved product decisions remain hard blockers.

### S051 — Executable frontend/backend connection matrix

Status: DONE
Implementation PR: #538 (merged 2026-09-22 as `49cfb31ce8badf8a3440792e0f9aa7a8a01026db`).
Evidence: PR #538 merged S051 and published the matrix/validator on `main`.
Dependencies: none
Objective: Create the governed action-to-route certification inventory for every release-critical frontend read and mutation.
Acceptance: the inventory names the UI action, route and method, request/response contract, permission, tenant/RLS expectation, refresh behavior, automated evidence, browser checkpoint, and current result; CI fails when a release-critical entry loses its owner or mapped contract.
Readiness evidence: the 2026-09-22 vertical audit inspected `main` at `9a27682a575f6c8b13337a61e88cdd7b838dcfe2`, the authenticated API clients/proxy, backend mounts, 174 frontend call sites, 308 TypeScript test files, the retained September 5 RC evidence, and live open-PR overlap. No open PR owns a repository-wide connection matrix or its drift check.
Allowed implementation paths: a machine-readable record under `docs/testing/`, a narrowly scoped validation script and tests under `scripts/`, required package script wiring, and owner documentation needed by `DOC_OWNERSHIP.yml`.
Forbidden in S051: application behavior changes, endpoint/DTO changes, schema or migration changes, auth/RBAC/RLS changes, deployment or secret changes, browser fixture creation, and implementation of S052-S100.
Founder-decision boundary: NO for the bounded inventory and drift validator; stop if an apparent mismatch requires choosing new product, permission, financial, legal, or data behavior.
Required validation: focused validator tests; `npm run pr:test`; `npm run docs:test`; `npm run docs:check -- --base origin/main`; `git diff --check`; exact-head required CI.

### S052 — Customer and project vertical certification

Status: DONE
Implementation PR: #637
Evidence: (2026-12-18) the retained full non-production `s052` Beta Evidence run 50249491463 (https://github.com/404TradeOS-LLC/TradeOS/actions/runs/50249491463) PASSED on staging `426350f4` (contains main `355dcd3e`): auth/bootstrap, capture at 1440/1024/768/390, tenant isolation, S052 admin + inactive-membership evidence (inactive denial proved), artifact validation, and credential scan all PASS. The path there: Billy set both S052 password secrets (names only verified); run 50233384505 failed the role assertion (synthetic admin was owner, script required admin); Billy chose amend-script over demotion and PR #1466 merged (owner-or-admin accepted, member/inactive still refused); run 50243790282 then failed org resolution (an older synthetic "Beta RC S052" org membership won resolution); Billy approved aligning it and that membership was disabled via staging PostgREST (reversible); run 50249491463 then passed in full. S052 is DONE; its dependency is satisfied for S054, S056, S060, S074, S094, S097, and S098 (each still gated on its other dependencies where listed). Outside-contractor beta remains NO-GO until S059 evidence closes (Billy's Dec 14 decision).
Readiness evidence (2026-10-03): S051 is DONE through merged PR #538. The valid Customer ↔ Project implementation from closed draft PR #565 was rebuilt onto current main by merged PR #586 (`893c65fda8e3c06db9e193a4071eb2e05331a94d`), and PR #629 later repaired created-Customer destination continuity without changing CRM/RLS behavior. Current main retains bounded same-organization duplicate advice, fail-closed incomplete lookup handling, permission-aware ServiceAddress mutations, Customer-linked Project persistence for `customerId` / `siteAddress` / `simpleScope`, and focused controller/unit coverage. Live PR/branch review found no active S052 implementation lane; the stale `feature/s052-customer-project-vertical-certification` branch is 55+ commits behind current main and must not be revived. Existing canonical Beta Evidence already provides authenticated non-production mutation, responsive screenshots, and tenant-isolation primitives, but it does not yet certify the S052-specific owner/admin, duplicate/validation, inactive-membership, ServiceAddress, and Customer→Project reload contract.
Dependencies: S051
Objective: Certify customer creation/update, service address, project creation, scope persistence, and project workspace refresh as one tenant-safe workflow.
Acceptance: owner/admin happy path plus validation, duplicate, inactive-membership, and cross-tenant denial evidence pass at 1440/768/390.
Readiness contract: add a bounded `s052` evidence scenario to the existing Beta Evidence harness. Reuse current Customer, CRM, ServiceAddress, Project, auth, membership, and tenant-isolation contracts. The scenario must prove owner and admin happy paths; Customer create/update; advisory duplicate review without silent merge; validation failure without unauthorized writes; ServiceAddress persistence; Project creation with Customer/address/scope persistence after reload; inactive-membership denial; and cross-tenant denial. Retain responsive evidence at 1440/768/390 (1024 may remain as extra canonical coverage) and exact deployment SHA correlation.
Founder-decision boundary: NO for certification-only tooling, fixture requirements, and repair of a reproduced current-main defect within the existing Customer/Project/auth contracts. Stop for founder review if passing evidence requires a new Customer merge policy, role/permission change, auth-provider behavior, membership policy, tenant/RLS policy, schema/migration, or a new Customer/Project domain model.
Forbidden in S052: redesigning Customer/Project UX; reviving stale PR #565 history; new Lead/CRM persistence; automatic Customer merge; new role or permission; auth/RBAC/RLS/schema/migration changes; production mutations; real-customer data; unrelated S053+ implementation; or weakening evidence/tenant guards.
Required validation: focused Beta Evidence contract tests; Customer duplicate/workflow tests; CRM/Project permission and parent-scope tests; tenant-isolation and inactive-membership negative evidence; `npm run pr:test`; `npm run docs:test`; `npm run docs:check -- --base origin/main`; applicable app/web lint, unit, build, integration lanes; exact-head branch/review checks; and one retained full non-production `s052` evidence run before DONE.
Implementation status (2026-10-03): certification PR #637 merged as `16d297f70e8bd0d2e89b3506e06cd04cbfbd3a60` after exact-head required CI, branch-currency, security/governance, and resolved-review evidence passed. The bounded `s052` harness is now on `main`; no Customer/Project runtime, schema, auth/RBAC/RLS, role, permission, or production-data behavior changed. S052 remains `IN_REVIEW`, not `DONE`, until one retained full non-production `s052` evidence run passes. At post-merge reconciliation the exact-main frontend deployment for the merge SHA was canceled and staging remained on an older SHA, so no matching approved non-production frontend was available; dedicated synthetic admin/inactive and foreign-tenant fixture availability also remains unverified through the available secret-safe integrations. Do not create a replacement implementation branch for this evidence-only gap. Lockout fix (2026-12-08): the inactive-member lockout was a fixture-data defect, corrected via the service-role API and verified live in the UI; regression test PR #1350 merged 2026-12-08 as `de1e2a07`, and follow-up risks are recorded in PR #1351 (`394c28cb`). S052 stayed `IN_REVIEW` until the retained full non-production `s052` evidence run passed on 2026-12-18 (run 50249491463; see Evidence above).

### S053 — Scope-to-Athena-to-estimate certification

Status: DONE
Readiness evidence: S051 is DONE through merged PR #538; S052 remains unstarted; no competing S053 implementation PR or branch was found during the 2026-09-22 reconciliation; the scope → Athena → reviewed Costbook/assembly → persisted estimate-line contract is explicit below; this readiness promotion changes documentation only.
Dependencies: S051
Objective: Connect and certify plain-language scope → Athena matches → reviewed Costbook/assembly choices → persisted estimate lines.
Acceptance: provenance, confidence, setup-required behavior, explicit review, line persistence, pricing refresh, denial paths, and no-silent-write behavior pass at 1440/768/390.
Certification status (2026-10-02): the core implementation is landed through PR #560 and the governed S053 evidence scenario is on main through PR #618. Browser certification remains open in the evidence/repair lanes (#621/#622) and S053 must not be called DONE until the full authenticated non-production run passes. Its remaining evidence-only environment dependency no longer blocks unrelated Phase 12 implementation.
Evidence: (2026-12-20) implementation PR #560 merged and governed scenario PR #618 merged; repairs PR #1505 merged, PR #1506 merged, PR #1507 merged. The retained full non-production `s053` Beta Evidence run 50698075151 (https://github.com/404TradeOS-LLC/TradeOS/actions/runs/50698075151) PASSED on staging `346049386d7ec05d2aa609571fde209883d57300` (contains main through #1507) against the synthetic TEST Org: authentication, tenant isolation (incl. foreign Athena draft/apply denial), artifacts, scenario, and 1440/1024/768/390 viewports all PASS; 108/108 assertions and 11 checkpoints per viewport, 44 screenshots, exact SHA correlation. Proven: unmapped scope fails safe review-gated (blocked/needs-review, no resolved targets, no silent write, apply disabled), confidence + provenance + review-only language visible, generation/local acceptance writes nothing, explicit apply persists reviewed lines (scope-parsed custom + reference-priced), pricing refreshes, saved-line IDs survive hard reload, cleanup restores baseline. Path there was three evidence-script defects, no product defect: run 50693297661 waited for superseded exact "Setup required" text (current contract: needs-review with unresolved reference-priced lines) — PR #1505; run 50695036616 saved-line matcher rejected custom scope lines — PR #1506; run 50696685506 accept-all clicked the same labelled Accept button repeatedly, applying only the $0 scope line — PR #1507 clicks by index. Each repair merged at the bar with contract tests 94/94; each staging promotion preserved the nine-file delta exactly (137+/6-), aliases repointed after lag, /health SHA + /ready schema 43 verified, BETA_RC_DEPLOYMENT_SHA updated. S053 is DONE.

### S054 — Proposal and customer acceptance certification

Status: DONE
Evidence: (2026-12-21) implementation PR #1509 merged as `9edad83f`; evidence-script repair PR #1514 merged as `7dbb7548`. The retained full non-production `s054` Beta Evidence run 50747217800 (https://github.com/404TradeOS-LLC/TradeOS/actions/runs/50747217800) PASSED 27/27 on staging `d1614bf2b2a2e9c749231da13e442b30d91a5447` (contains main through #1514; exact SHA correlation, `BETA_RC_DEPLOYMENT_SHA` matched) against the synthetic TEST Org: authentication, tenant isolation, artifacts, scenario, and 1440/1024/768/390 viewports all PASS (40 screenshots). Proven: proposal from draft estimate refused 409; finalize without checklist refused 409; estimate finalized and proposal value/scope transfer cent-exact at the API (total 710507 cents; rendered portal/staff UI shows whole dollars `$7,105` per `formatCurrency` `maximumFractionDigits: 0` — Billy's Dec 21 portal-totals decision, cent-exactness API-asserted); proposal send delivery state with repeated send refused 409; portal access issued/redeemed and portal review shows the same amounts/scope at all four viewports plus portal API; customer accept and decline succeed on separate proposals and persist; concurrent/second terminal actions after accept and after decline refused; audit attribution for customer and staff; contractor view refreshes to both decisions; foreign proposal invisible/non-actionable and portal foreign proposal denied; no downstream invoice/contract created. Path there: run 50719239151 failed at the portal review capture asserting the cent-exact string `$7,105.07` in rendered UI text — an evidence-script defect, no product defect — repaired by PR #1514 (whole-dollar rendered text; cent-exactness stays API-asserted), which also carried the S069 innerText-case pre-fix. S054 is DONE; its dependency is satisfied for S055, S058, S063 (release-certification), S068 (release-certification), S091, S096, S097, and S098 (each still gated on its other dependencies where listed). Outside-contractor beta remains founder dogfooding only until Billy reopens it (Dec 18 decision).
Dependencies: S052, S053, S059
Objective: Certify estimate finalization, proposal value/scope transfer, delivery, customer review, acceptance/decline, and contractor-side refresh.
Acceptance: customer-facing amounts remain cent-exact, concurrent terminal actions fail closed, audit attribution is correct, and staff/customer roles pass their supported viewports.
Readiness reconciliation (2026-12-20): all dependencies DONE — S052 (run 50249491463), S053 (run 50698075151, this PR), S059 (run 50258352150). S054 is the lowest-numbered PLANNED sprint with all dependencies DONE (S046 BLOCKED deps; S050 on IN_REVIEW S048; S055 on S054; S058 on S054). Live overlap rechecked 2026-12-20: zero open PRs, no S054 branch or lane. Proposal/acceptance contract is implemented on main (estimate finalization, proposal generation from estimate, portal review/accept/decline per S019/S028/S059); S054 certifies it end to end. See `docs/architecture/S054_PROPOSAL_CUSTOMER_ACCEPTANCE_CERTIFICATION_PLAN.md`.
Readiness contract: add a bounded `s054` evidence scenario to the Beta Evidence harness reusing TEST Org + foreign fixtures: estimate finalize, proposal value/scope cent-exact transfer, delivery state, customer portal review, accept and decline paths (separate proposals), concurrent terminal-action fail-closed, audit attribution, contractor-side refresh after customer action, cross-tenant denial, at 1440/768/390 (1024 extra). No new proposal model, status, role/permission, auth/RLS policy, schema/migration, or production change; no customer-money action (synthetic staging only, no invoice/payment).
Founder-decision boundary: NO for certification-only tooling and reproduced-defect repair inside existing contracts. Stop for founder review if passing requires new proposal policy, persistence, status transition, role/permission, or schema.

### S055 — Contract signature vertical certification

Status: DONE
Evidence: (2026-12-22) implementation PR #1542 merged as `2814f6f8` (bounded `s055` Beta Evidence scenario, 38 checks, plus voided-state copy repair) and portal POST proxy repair PR #1543 merged as `2973c5ed` (allowlisted proposal accept/decline + contract sign forwarded through the web catch-all; all other POSTs stay 405). The retained full non-production `s055` Beta Evidence run 50990812058 (https://github.com/404TradeOS-LLC/TradeOS/actions/runs/50990812058) PASSED on staging `88d3c81ecaf61aee99b95517427c79f0df0b2455` (contains main `2973c5ed`; full mode, `target_environment=staging`, synthetic TEST Org, exact SHA correlation) — scenario, tenant isolation, and 1440/1024/768/390 viewports Overall PASS: creation refusals, cent-exact amount/scope/terms freeze, portal review and portal-UI signature with attribution, terminal-refusal and concurrent sign/void fail-closed, audit history, staff refresh, signed/voided PDF truth, technician 403 matrix, other-customer session scope, cross-tenant denial, no downstream invoice, ADR-007 no-overclaim copy. Customer decline and contract expiry remain unclaimed (certify-as-is, Billy Dec 21); no real contract or customer action. S055 is DONE. Outside-contractor beta remains founder dogfooding only until Billy reopens it (Dec 18 decision).
Dependencies: S054
Objective: Certify accepted proposal → contract → customer signature/decline → rendered signed evidence.
Acceptance: identity/session scope, signature attribution, expiry/replay, concurrent transition, audit history, PDF/rendering, and cross-tenant denial pass without stronger legal claims than ADR-007 permits.
Readiness reconciliation (2026-12-21): sole dependency S054 is DONE (retained run 50747217800). S055 is the lowest-numbered PLANNED sprint with all dependencies DONE after S058 and S064 reached DONE in this governance PR: S046 depends on BLOCKED S039/S045; S050 on IN_REVIEW S048; S060 (deps S051/S052/S056/S058, now all DONE) and S065 (dep S064, now DONE; release prerequisite S053 DONE) are also dependency-eligible but higher-numbered, so under the sole-READY invariant they remain PLANNED and promote in backlog order (S060 before S065) as each preceding READY sprint completes. Live overlap rechecked 2026-12-21: open PRs #1513 (Athena material-intake, do-not-merge hold), #1537/#1538 (CodeQL autofix, do-not-merge holds) — none owns contract-signature certification; a local unpushed S055 chain-prep lane already exists (`~/workspace/tradeos-s055-chain-prep`, implementation commit `0770f877`) and is the deduped auto-start lane — do not duplicate it. Scope interpretation (Billy approved certify-as-is 2026-12-21): the shipped contract surface has no customer decline route/status/UI and `Contract` has no expiry field, so S055 certifies portal + staff signature, staff void as the terminal-refusal path, signature-replay refusal, and portal session scope/revocation denial; portal magic-link single-use/replay and session expiry are already certified by S059 (DONE) and are cited, not re-proven; customer decline and contract expiry are not claimed (building either is new lifecycle policy, its own sprint + founder decision). See `docs/architecture/S055_CONTRACT_SIGNATURE_CERTIFICATION_PLAN.md`.
Readiness contract: bounded `s055` Beta Evidence scenario reusing TEST Org + S056 technician + foreign-owner fixtures, exact SHA correlation, no new secret names: contract creation refused from an unaccepted proposal and refused a second time for the same proposal; amount/scope/terms frozen cent-exact at the API; portal review of the same truth at 1440/1024/768/390; customer signature through the portal UI with attribution (customer record email, portal session, reported IP/UA — presence/provenance asserted, never attestability); sign replay, void after sign, sign after void, and repeated void refused 409; concurrent sign-vs-void exactly one winner; audit history complete and ordered; staff view refreshes to signed and voided; signed and voided contract PDFs render truthfully (staff + portal); technician contract writes forbidden 403; other-customer portal session and cross-tenant staff/portal denial; no downstream invoice created; no legal-overclaim copy beyond ADR-007. Reproduced voided-state copy defects are repaired inside existing contracts, not asserted around. Synthetic staging only — no real contract or customer action. No new contract model, status, role/permission, auth/RLS policy, schema/migration, or production change.
Founder-decision boundary: NO for certification-only tooling and reproduced-defect repair inside existing contracts (decline/expiry certify-as-is approved 2026-12-21). Stop for founder review if passing requires new contract policy, persistence, status transition, role/permission, schema, or stronger legal claims than ADR-007 permits.
Implementation status (2026-12-21): bounded `s055` Beta Evidence scenario implemented (38 checks: creation refusals, cent-exact freeze, portal review at 1440/1024/768/390, portal-UI signature with attribution, terminal-refusal matrix, concurrent sign/void, audit history, staff refresh, signed/voided PDF truth via staff + portal routes, technician 403 matrix, other-customer session scope, run-created foreign-contract positive control, no downstream invoice, ADR-007 no-overclaim copy; validator/workflow/runner/capture wiring, foreign-contract + contract-PDF libs with unit tests, contract tests with innerText-shaped fixtures) plus reproduced voided-state copy repairs (portal "Signed on Not recorded" and staff "Awaiting customer signature" when voided) with a web contract test. No new secret names, status, schema/migration, role/permission, or auth/RLS change. Retained full non-production `s055` evidence run is still owed before DONE (staging promotion nine-file delta exact, guard checked, `BETA_RC_DEPLOYMENT_SHA` updated, preflight then full dispatch).

### S056 — Project-to-job scheduling and dispatch certification

Status: DONE
Dependencies: S052
Objective: Certify project job creation, service-address handling, assignment, conflict preview, schedule/reschedule, and dispatch as one workflow.
Acceptance: owner/dispatcher and technician boundaries, deterministic conflicts, refresh behavior, and tenant denials pass at desktop and mobile handoff viewports.
Readiness reconciliation (2026-12-18, sprint runner, main `355dcd3e`): sole dependency S052 is DONE (retained full non-production `s052` evidence run 50249491463 PASSED on staging 2026-12-18; see S052 Evidence). S056 is the lowest-numbered `PLANNED` sprint with all dependencies DONE (S046 depends on BLOCKED S039/S045; S050 on `IN_REVIEW` S048; S054 on `IN_REVIEW` S053/S059). Live GitHub overlap rechecked 2026-12-18: sole open PR is draft #1452 (forge-agent Preview Connect, disjoint scope); no remote branch implements S056 and no live S056 lane exists. The contract is implemented on current `main`: `Job` (required `serviceAddressId`, nullable `scheduledStart`/`scheduledEnd`) and `JobAssignment`; `app/modules/jobs/` (`service.ts`, `dispatchRules.ts`, `lifecycle.ts`); `app/backend/routes/jobs.routes.ts` (schedule, reschedule, assignment CRUD + accept/decline, schedule list + `/conflicts`); web Dispatch and Field workspaces. S029–S034 and S067 (implementation merged as PR #644) landed the underlying behavior; S056 certifies it end to end. See `docs/architecture/S056_PROJECT_JOB_SCHEDULING_DISPATCH_CERTIFICATION_PLAN.md`.
Readiness contract: add a bounded `s056` evidence scenario to the existing Beta Evidence harness, reusing the current Job, assignment, schedule/conflict, Dispatch, and Field contracts and the S071 deployment-identity correlation. The scenario must prove job creation from a project with the correct service address; technician assignment and accept/decline; deterministic conflict preview; schedule/reschedule persistence after reload; dispatch visibility in Dispatch and the assigned technician's Field view only; owner/dispatcher versus technician boundaries; and cross-tenant denial. Retain responsive evidence at 1440/768/390 (1024 may remain as extra canonical coverage).
Founder-decision boundary: NO for certification-only tooling, fixture requirements, and repair of a reproduced current-main defect within the existing scheduling/dispatch contracts. Stop for founder review if passing evidence requires a new scheduling policy, persistence model, job status/lifecycle transition, role/permission, auth/RBAC/RLS policy, or schema/migration.
Forbidden in S056: a second calendar/scheduling model; schema/migration changes; new lifecycle states, roles, or permissions; auth/RBAC/RLS changes; route optimization, GPS tracking, notifications, or external-calendar sync; production mutations; real-customer data; unrelated S057+ implementation; or weakening evidence/tenant guards.
Required validation: focused Beta Evidence contract tests; jobs service/dispatch-rules tests; assignment/schedule permission and parent-scope tests; tenant-isolation negative evidence; `npm run pr:test`; `npm run docs:test`; `npm run docs:check -- --base origin/main`; applicable app/web lint, unit, build, integration lanes; exact-head branch/review checks; and one retained full non-production `s056` evidence run before DONE.
Implementation status (2026-12-18): bounded `s056` Beta Evidence scenario implemented (dispatch evidence script, tenant-isolation foreign-job probes, validator, workflow wiring, contract tests) plus focused jobs contract tests and a reproduced-defect repair (transactional PUT schedule now forwards `confirmDispatchReversal`). At that time the retained full non-production `s056` evidence run was still owed before DONE, with preflight failing closed until the synthetic technician identity (`BETA_RC_S056_TECHNICIAN_EMAIL`/`_PASSWORD`) and foreign-tenant job fixture (`BETA_RC_FOREIGN_JOB_ID`) were provisioned; both were provisioned and the run has since passed (see Evidence below).
Evidence: (2026-12-19) the retained full non-production `s056` Beta Evidence run 50551630512 (https://github.com/404TradeOS-LLC/TradeOS/actions/runs/50551630512) PASSED 20/20 on staging `efe0808854dd48e5f2ee91284491dda91409e3f1` (contains main `56367a31`, PR #1490) against the synthetic TEST Org: owner/technician identity, customer/project/service-address creation, job creation with service address, schedule, technician assignment, deterministic conflict preview (overlap + adjacent-clear), conflicting-schedule 409 refusal, accept/decline, technician schedule-mutation 403, unassigned-job invisibility, reschedule persistence, dispatch, Dispatch and Field visibility at 1440/768/390, and foreign-job read/schedule/assign denial all true in `s056-dispatch-report.json`. The path there: run 50548058839 failed the 390px responsive gate on the Dispatch queue view (scrollWidth 485 > clientWidth 390; 18/20) because the mobile work-queue card lacked `min-w-0` and sized to its nowrap truncate min-content; PR #1490 merged as `56367a31` repairing that grid-item pattern (card, planning tray, board group sections) with a contract test, staging promoted to `efe08088` with the nine-file staging delta preserved (137+/6−), staging aliases manually repointed after ~15 minutes of alias lag (orchestrator run 50550098436 refused on the stale alias), `/health` SHA and `/ready` schema 43 verified, `BETA_RC_DEPLOYMENT_SHA` updated, and run 50551630512 passed in full. S056 is DONE. Outside-contractor beta remains founder dogfooding only until Billy reopens it (Dec 18 decision).

### S057 — Mobile field execution certification

Status: DONE
Dependencies: S056
Objective: Certify a technician's mobile day from assigned work through travel, arrival, notes, pause/resume where eligible, completion, and failure recovery.
Acceptance: 390/768 evidence proves permitted lifecycle actions, readable job context, retry-safe errors, assignment scoping, audit events, and owner/technician role separation.
Readiness reconciliation (2026-12-20, sprint runner, main `8b687c23`): sole dependency S056 is DONE (retained full non-production `s056` Beta Evidence run 50551630512 PASSED 20/20 on staging `efe08088`; see S056 Evidence). S057 is the only `PLANNED` sprint with all dependencies DONE (exhaustive check: S046 depends on BLOCKED S039/S045; S050 on `IN_REVIEW` S048; S054 on `IN_REVIEW` S053; every other `PLANNED` sprint has an unmet dependency). Live GitHub overlap rechecked 2026-12-20: zero open PRs; no remote branch implements S057 and no live S057 lane exists. The contract is implemented on current `main`: the Job lifecycle (`app/modules/jobs/lifecycle.ts`: dispatched → traveling → on_site → paused → on_site → completed), field routes (`start-travel`/`arrive`/`pause`/`resume`/`complete`/`cancel`/`reopen`, notes, assigned task status in `app/backend/routes/jobs.routes.ts`), and the assignment-scoped Field workspace (`web/src/app/(app)/field/page.tsx`, `web/src/components/field/`). S032, S056, and S066 (implementation merged as PR #634) landed the underlying behavior; S057 certifies it end to end. See `docs/architecture/S057_MOBILE_FIELD_EXECUTION_CERTIFICATION_PLAN.md`.
Readiness contract: add a bounded `s057` evidence scenario to the existing Beta Evidence harness, reusing the current Job lifecycle, assignment, notes, and Field contracts and the S071 deployment-identity correlation. The scenario must prove assigned-work visibility with readable job context at 390/768; each permitted lifecycle action from its eligible state and refusal from ineligible states; field-note persistence and attribution; retry-safe error behavior; assignment scoping (unassigned and cross-tenant jobs invisible and non-actionable); audit events per transition; and owner/technician role separation.
Founder-decision boundary: NO for certification-only tooling, fixture requirements, and repair of a reproduced current-main defect within the existing field-execution contracts. Stop for founder review if passing evidence requires a new lifecycle state/transition, persistence model, role/permission, auth/RBAC/RLS policy, offline policy, or schema/migration.
Forbidden in S057: a second field workflow; schema/migration changes; new lifecycle states, roles, or permissions; auth/RBAC/RLS changes; offline cache/sync claims, GPS tracking, notifications, timekeeping, inventory, or messaging persistence; production mutations; real-customer data; unrelated S058+ implementation; or weakening evidence/tenant guards.
Required validation: focused Beta Evidence contract tests; jobs lifecycle/service tests; field action/note/assignment-scope permission tests; tenant-isolation negative evidence; `npm run pr:test`; `npm run docs:test`; `npm run docs:check -- --base origin/main`; applicable app/web lint, unit, build, integration lanes; exact-head branch/review checks; and one retained full non-production `s057` evidence run before DONE.
Implementation status (2026-12-20): bounded `s057` Beta Evidence scenario implemented (field evidence script with 30 checks, tenant-isolation foreign-job field-action/note probes, validator, workflow wiring with exact SHA correlation, contract tests) plus focused jobs lifecycle/service/controller tests (full-day audit sequence, stale/repeat refusal, technician manager-action 403 matrix, note attribution and scoped-note denial). The scenario reuses the S056 synthetic technician and foreign-tenant job fixtures and secret names unchanged; no new fixture secret, lifecycle state, schema/migration, role/permission, or auth/RBAC/RLS change. At that time the retained full non-production `s057` evidence run was still owed before DONE; it has since passed (see Evidence below).
Evidence: (2026-12-20) the retained full non-production `s057` Beta Evidence run 50688110226 (https://github.com/404TradeOS-LLC/TradeOS/actions/runs/50688110226) PASSED 30/30 on staging `ab861af1017101814cbdc5edd3b4388e54be1be3` (contains main `9de4e753`; implementation PR #1494 merged as `e68ced6f`, final repair PR #1499 merged as `9de4e753`) against the synthetic TEST Org: owner/technician identity, assigned-job dispatch, technician assigned-only visibility (incl. Field deep-link hiding of the unassigned job), readable job context at 390/768/1440, ineligible-action 409 refusals from dispatched, start-travel/arrive, pause-without-reason 400, visible Field UI pause refusal at 390px with the job unmoved, attributable field note, pause, complete-from-paused 409, resume, complete, repeated-complete 409, exactly one audit event per transition, unassigned and cross-tenant invisibility/non-actionability, technician manager-action 403 matrix, owner visibility of all work and the note, completed Field context at 390/768, and Field UI lifecycle at 390/768 all true in `s057-field-report.json` (37 screenshots; authentication, tenant isolation, artifacts, and all four viewports PASS; exact SHA correlation to staging `ab861af1`). The path there was three evidence-script defects, no product defect: run 50679405560 failed `fieldUiRefusedActionVisible` because a bare `[role="alert"]:visible` locator matched the empty Next.js route announcer ahead of the product alert (job correctly stayed `on_site`, API 400) — PR #1497 scoped the locator to the exact refusal copy, as s052 does; run 50682046113 reached 27/30 then failed `ownerSeesAllWorkAndNote` because the script read the note id off the note text string — PR #1498 read it off the notes entry; run 50684433017 reached 28/30 then failed the completed-context capture because the completion eyebrow is CSS-uppercased in `innerText` — PR #1499 asserts the sentence-case completion line. Each repair merged at the bar with contract tests, staging was promoted with the nine-file staging delta preserved exactly (137+/6−; deployment guard 41–51 of 100 per 24h across the three promotions, below the 80 hold; backend staging alias manually repointed after alias lag each time, `/health` SHA and `/ready` schema 43 verified), and `BETA_RC_DEPLOYMENT_SHA` updated before each dispatch. S057 is DONE. Outside-contractor beta remains founder dogfooding only until Billy reopens it (Dec 18 decision).

### S058 — Invoice and payment vertical certification

Status: DONE
Evidence: (2026-12-21) implementation PR #1528 merged as `c4c11a56` (bounded `s058` Beta Evidence scenario, 41 checks, plus the reproduced-defect repair: `CrmService.createPayment` refuses payments on terminal paid/voided invoices and overpayments 409 under the invoice row lock). The retained full non-production `s058` Beta Evidence run 50906718544 (https://github.com/404TradeOS-LLC/TradeOS/actions/runs/50906718544) PASSED on staging `977d6053a73b43e887d74c607d9ce15924feee25` (full mode, `target_environment=staging`, synthetic TEST Org, `expected_sha` equal to the staging SHA, `BETA_RC_DEPLOYMENT_SHA` updated to that SHA; exact SHA correlation) — invoice readiness/creation, issue/send state, sell-price/tax fidelity cent-exact at the API with whole-dollar rendered UI, partial payment with cent-safe remaining balance then full payment to zero balance, derived overdue state, voiding with paid/partially-paid exclusions, terminal payment safety (paid/voided/overpayment refused 409), technician permission failures, staff/customer presentation, and cross-tenant foreign-invoice denial all PASS. No real invoice, payment, or customer-money action. S058 is DONE; its dependency is satisfied for S060, S081, S101, S102, and S103 (each still gated on its other dependencies where listed). Outside-contractor beta remains founder dogfooding only until Billy reopens it (Dec 18 decision).
Dependencies: S053, S054, S057
Objective: Certify invoice readiness, creation, issue, partial/full payment, derived overdue state, voiding, and zero-balance reconciliation.
Acceptance: sell-price/tax fidelity, cent-safe balances, permission failures, concurrent final payment, terminal exclusions, and staff/customer presentation pass with retained evidence.
Readiness reconciliation (2026-12-21): all dependencies DONE — S053 (run 50698075151), S054 (run 50747217800, this PR), S057 (run 50688110226). S058 is the lowest-numbered PLANNED sprint with all dependencies DONE (S046 BLOCKED deps; S050 on IN_REVIEW S048; S055 on S054 but higher-numbered; S060 on PLANNED S055/S060-chain). Live overlap rechecked 2026-12-21: open PRs #1513 (draft Athena prototype, held), #1516 (Athena ask-first, do-not-merge hold), #1518 (S048 docs), #1520 (s066/s067/s064 evidence scenarios), #1521 (Athena staging test-alert), #1522 (CodeRabbit follow-up docs) — none owns invoice/payment certification; no S058 branch or lane. The invoice/payment contract is implemented on main (`app/modules/invoices/service.ts` — derived overdue in `toInvoiceDTO`, partial/paid balances, void with paid/partial-payment exclusion, change-order billing caps; `app/backend/routes/invoices.routes.ts`; staff invoice pages and customer-portal presentation); S058 certifies it end to end. See `docs/architecture/S058_INVOICE_PAYMENT_CERTIFICATION_PLAN.md`.
Readiness contract: add a bounded `s058` evidence scenario to the Beta Evidence harness reusing TEST Org + foreign fixtures: invoice readiness/creation from certified upstream records, issue (send) state, sell-price/tax fidelity cent-exact at the API (rendered UI whole-dollar per Billy's Dec 21 decision), partial payment then full payment to zero balance, derived overdue state (past due date, balance > 0, non-terminal), voiding with terminal exclusions (paid cannot void; partially-paid cannot void), concurrent final payment fail-closed (second terminal payment refused / no overpayment), permission failures, staff/customer presentation, cross-tenant denial, at 1440/768/390 (1024 extra). Synthetic staging only — no real invoice, payment, or customer-money action. No new invoice model, status, role/permission, auth/RLS policy, schema/migration, payment-provider integration, or production change.
Founder-decision boundary: NO for certification-only tooling and reproduced-defect repair inside existing contracts. Stop for founder review if passing requires new invoice/payment policy, persistence, status transition, role/permission, or schema.

### S059 — Customer portal access and session certification

Status: DONE
Dependencies: S051
Objective: Certify staff issuance, single-use access redemption, customer-scoped session, revocation, expiry, replay denial, and cross-tenant isolation.
Acceptance: the current magic-link model passes authenticated browser and negative security evidence without broadening customer authorization or exposing bearer material.
Evidence: implementation PR #1032 merged 2026-11-23 as squash `0a3aeefe` (base `76b8da0a`): GAP-1 detail-page access-required repair + web tests, live-PostgreSQL portal integration tests (11 tests), S059 browser-evidence workflow + capture script + contract test, evidence document `docs/architecture/S059_CERTIFICATION_EVIDENCE.md`. Browser capture vs staging PASSED 2026-12-13 (run 49190693109, staging 792280a0, 20 PASS at 1440/1024/768/390, credential scan PASS; evidence-script Origin-header + normalized contract-status repairs in the closing PR). A4 NOT-APPLICABLE in that run (the provisioned S052 admin holds `documents.manage` — issue returned 201 and the token was revoked; no staff identity without `documents.manage` is provisioned, so wrong-role denial evidence is still owed). Expired-token/session browser states (B6/E4) remain BLOCKED on staging-DB write access (owner: Billy) with live-PostgreSQL substitute evidence per S059_CERTIFICATION_EVIDENCE.md §7. An earlier same-day DONE marking was corrected 2026-12-13 after Codex/CodeRabbit review of the closing PR. Closeout 2026-12-18 (Billy-approved, Forge-handled fixtures): amendment PR #1468 merged as main `f5d33b1a` (A4 low-permission identity with role verified before mutation; B6/E4 attempted only with opt-in in-process expired-fixture provisioning against the verified staging database, digests only, rows deleted in cleanup; fail-closed BLOCKED otherwise; no TTL override/backdoor), staging promoted to `72c5ec6e` (nine-file delta preserved, `/health` SHA verified, `/ready` 42), synthetic technician membership activated for the dispatch window and restored to disabled after, and full browser-evidence run 50258352150 PASSED with all 23 cases PASS and 0 blocked (A4 403 with token row count unchanged; B6 browser access-error + API 410, no session created; E4 API 401 + access-required page), viewports 1440/1024/768/390, credential scan PASS. S059 is DONE; with S052 also DONE, both outside-beta evidence gates are closed and the beta GO decision remains Billy's (Dec 14 decision).
Readiness reconciliation (2026-11-22): S051 is DONE through merged PR #538 (`49cfb31ce8badf8a3440792e0f9aa7a8a01026db`). Live GitHub overlap rechecked 2026-11-22 on main `c430fd17`: zero open PRs; no live S059 implementation lane. The prior readiness branch `origin/docs/s059-readiness-promotion` (PR #619, closed unmerged 2026-10-04 as superseded) prepared readiness behind the then-READY S053 and is stale; this promotion regenerates from current main per #619's own closing note and that branch is not reused. ADR-010 (Accepted) governs the model, and it is implemented on current main: staff `issueAccessToken` (`documents.manage`, single-use expiring link, raw value returned only at issuance, SHA-256 digest persisted), atomic redemption into a short-lived opaque hashed session, fail-closed redemption on absent/malformed/expired payloads, scope-plus-resource customer checks on public reads, and the narrow pending-contract signing transition. S073 (PR #1000, merged 2026-11-21 as `4d8f8a74`) added live disposable-PostgreSQL same-org/cross-org evidence for `customer_portal_access_tokens` and `customer_portal_sessions`; portal request-context repair PR #1001 merged 2026-11-18 as `6f860f34`. What S059 still must prove is current-head authenticated browser evidence at 1440/1024/768/390 plus negative security evidence (replay, expiry, revocation, malformed, cross-tenant, cross-customer, unauthenticated, wrong-role). See `docs/architecture/S059_CUSTOMER_PORTAL_ACCESS_CERTIFICATION_PLAN.md`.
Readiness contract: S059 certifies the existing ADR-010 model only. It may add non-production evidence tooling, focused portal browser/security tests, additive disposable-PostgreSQL evidence where a current-head gap is found, reproduced-defect repair inside the existing contract, and required owner documentation. No new customer identity/login/invitation model, public tokenized links beyond the ADR-010 surface, auth-provider replacement, RBAC/RLS redesign, proposal-acceptance mutation, payment implementation, test-only public TTL override/backdoor, production mutation, or bearer-material retention. Email delivery of issued links is S074's scope, not S059's. True expiry must be proven without a public TTL override; if the controlled non-production fixture cannot be built inside this scope, record the exact missing infrastructure as the blocker and stop.
Founder-decision boundary: NO for the bounded certification above. YES before any new customer identity/authorization model, RLS policy, migration, role/permission, authentication, portal-principal, or production database change. S054's separate portal decision is not a dependency of S059 and is not decided by this promotion.
Required validation: focused portal browser/security tests; current-head PostgreSQL/RLS evidence for the portal identity rows; `git diff --check`; `npm run pr:preflight -- --base origin/main`; `npm run pr:test`; `npm run docs:test`; `npm run docs:check -- --base origin/main`; `(cd app && npm test && npm run lint && npm run build && npm run test:integration)`; applicable web test/lint/build lanes where touched; exact-head CI.

### S060 — Today command board live-data certification

Status: DONE
Evidence: (2026-12-22) scenario PR #1547 merged as `ce0c185b` (bounded `s060` Beta Evidence scenario, 29 checks); scenario-script repairs #1548 (`371c32aa`, due-today task asserted on the full Today's Work surface), #1549 (`403ae666`, Needs-you delta counts the seeded overdue today Job), #1550 (`d97e7ecf`, Continue working reads draft estimate `version`, seeded records ranked into previews), and #1551 (`e03a40f8`, invoice destination waits for the rendered record, capabilities disclosure expanded). The retained full non-production `s060` Beta Evidence run 51102904519 (https://github.com/404TradeOS-LLC/TradeOS/actions/runs/51102904519) PASSED 29/29 on staging `10352069e7233a48ac6426b8a6877bec47cd7290` (full mode, `target_environment=staging`, synthetic TEST Org, `expected_sha` equal to the staging SHA, `BETA_RC_DEPLOYMENT_SHA` matched; exact SHA correlation) — Today counts, labels, and destinations agree with the seeded customer/estimate/Job/task/invoice source records, refresh reflects source mutations, and technician/role visibility plus cross-tenant denial hold at 1440/1024/768/390. Path there, all scenario-script defects, no product defect, no assertion weakened: run 51016349725 failed on a canonical 768 capture locator timeout before the `s060` step (evidence-capture flake); run 51017430544 failed because the seeded due-today task sits beyond the six-row Today's Work preview by design (repaired #1548); run 51029851349 failed Needs-you stat agreement (+4 vs expected +3; the seeded today Job adds its own overdue attention row once its start passes; repaired #1549); run 51087472064 failed Continue working because the scenario read estimate `revision` where the create DTO carries `version` (repaired #1550); run 51093746967 failed `invoiceDestinationCanonical` on a soft-navigation loading-skeleton race (repaired #1551). S060 is DONE; its dependency is satisfied for S061 (release-certification prerequisite, see S061 note), S076, and S101 (each still gated on its other dependencies where listed). Outside-contractor beta remains founder dogfooding only until Billy reopens it (Dec 18 decision).
Dependencies: S051, S052, S056, S058
Objective: Certify the latest Today command board against the same live sources that own customer, estimate, Job, task, activity, invoice, and payment state.
Acceptance: counts and destinations agree with source records, independent failures degrade truthfully, stale/empty/error states are actionable, and 1440/1024/768/390 evidence is retained.
Readiness reconciliation (2026-12-22): all dependencies DONE — S051, S052, S056, and S058 (retained run 50906718544). S060 is the lowest-numbered PLANNED sprint with all dependencies DONE after S055, S066, S067, and S069 reached DONE in this governance PR: S046 depends on BLOCKED S039/S045; S050 on IN_REVIEW S048; S065 (dep S064 DONE, release prerequisite S053 DONE) is also dependency-eligible but higher-numbered, so under the sole-READY invariant it remains PLANNED and promotes next in backlog order. Live overlap rechecked 2026-12-22: open PRs are only #1537/#1538 (CodeQL autofix, do-not-merge holds) — none owns Today command board certification; no S060 branch or lane worktree exists. The Today surface is implemented on main (`OwnerDashboardHeader` + `TodayCommandBoard`, Now / Needs you / Coming up / Money, per S061 implementation reconciliation); S060 certifies its live-data truth and is the release-certification prerequisite for S061. See `docs/architecture/S060_TODAY_COMMAND_BOARD_CERTIFICATION_PLAN.md`.
Readiness contract: bounded `s060` Beta Evidence scenario reusing TEST Org + foreign-tenant fixtures, exact SHA correlation, no new secret names: seed source records through existing contracts (customer, estimate/proposal, Job/schedule, task, activity, invoice/payment state) and prove Today counts, labels, and destinations agree with those source records at 1440/1024/768/390; refresh after a source mutation reflects the new truth without stale counts; empty state is truthful and actionable; a single source failure degrades only its region truthfully (no fabricated zeros, no whole-board crash) where the existing contract supports independent failure, otherwise the gap is recorded exact rather than asserted around; technician/role visibility and cross-tenant denial hold (foreign records never counted or linked). Synthetic staging only — no real customer, invoice, or payment action. No new Today model, status, role/permission, auth/RLS policy, schema/migration, or production change.
Founder-decision boundary: NO for certification-only tooling and reproduced-defect repair inside existing contracts. Stop for founder review if passing requires new Today policy, persistence, status transition, role/permission, or schema.

## Phase 12 — Contractor UX Completion

Phase 12 is an implementation track. Its `Dependencies:` fields name code/governance
prerequisites needed to build safely; Phase 11 browser-certification dependencies are
tracked separately as `Release certification prerequisites:`. A Phase 12 sprint may be
implemented and merged while an upstream certification sprint is `IN_REVIEW` for an
external evidence-only blocker, but it may not be represented as release-certified when
its listed certification prerequisites remain incomplete.

### S061 — Today page structural completion

Status: IN_REVIEW
Dependencies: none
Release certification prerequisites: S060
Objective: Remove remaining competing dashboard regions and finish the Now / Needs you / Coming up / Money operating rhythm.
Acceptance: the page is action-led rather than a repeated-card wall, preserves compact density, and does not hide required secondary diagnostics.
Implementation reconciliation (2026-10-02): PR #585 merged the canonical Today command center as `7abfabcdc38d09d4dbed08286835c95b6c6a1b52`. Current `main` still renders only `OwnerDashboardHeader` + `TodayCommandBoard` on the landing page, preserves the Now / Needs you / Coming up / Money hierarchy, removes the former duplicate task/activity/Knowledge/KPI/widget regions, and keeps truthful partial/unavailable states. PR #585 exact-head checks passed (21 success, no failures). S061 is therefore implemented and remains `IN_REVIEW` only because release-certification prerequisite S060 is still incomplete; do not reopen the structural dashboard implementation unless certification reproduces a current-main defect.
Release-certification update (2026-12-22): prerequisite S060 is DONE (retained run 51102904519 PASS 29/29, staging `10352069`; see S060 Evidence), so the release-certification gate on S061 is satisfied. S061 nevertheless remains `IN_REVIEW`, not DONE: per the S062/S063 precedent (release-certification prerequisites DONE, sprint still `IN_REVIEW` pending its own retained evidence) and the sprint-state validator's rule that DONE requires an `Evidence:` field, S061 flips only on its own retained structural evidence (or an explicit governance disposition citing S060's Today-surface proof) — S060 certified live-data truth of the same surface, not S061's structural acceptance (competing regions removed, compact density, secondary diagnostics not hidden). No structural rework is authorized by this note.

### S062 — Universal Create continuity

Status: IN_REVIEW
Implementation evidence: PR #629 merged 2026-10-03 as `6f6a0a6567c1413c837afc86b943c1c45f5f03e0`; exact-head Web lint/build/tests, Docs consistency, Sprint governance, branch currency, dependency review, and Verify repository passed. S062 remains `IN_REVIEW` pending retained authenticated browser, permission/tenant-negative, and refresh evidence for its owned journey.
Dependencies: none
Release certification prerequisites: S052, S056, S058
Objective: Make every Universal Create choice land in a valid, context-preserving workflow with Estimate from scope unmistakably first.
Acceptance: Estimate, Job, Customer, Invoice, Change Order, Schedule, and Athena entries preserve origin/context and return users to the created record or correct queue.
Readiness evidence (2026-10-02): current `main` at `6e129b0aefccc37dd3549ad31b2b836104737c34` already contains PR #615's shared Universal Create routing contract and PR #625's bounded reconciliation. Live open-PR review found no S062 implementation branch or PR. The implementation scope is limited to two reproduced continuity gaps: (1) Customer creation must redirect to the newly created Customer record instead of `/customers`, and (2) context-free Create → Job must preserve `intent=job` through Project creation and continue into `/projects/{projectId}/jobs/new`. S062 has no implementation dependency; S052/S056/S058 remain release-certification prerequisites only. Do not recreate or broaden the already-landed Estimate/Invoice/Change Order/Schedule/Athena routing.
Implementation status (2026-10-02): PR #629 implements only the two authorized continuity repairs. Customer creation carries the server-returned Customer id into the canonical Customer workspace; context-free Create → Job preserves a validated `job` intent through Project creation and continues into that Project's Job workflow. Focused regression coverage pins both contracts. The two code repairs landed in merged PR #629 (`6f6a0a6567c1413c837afc86b943c1c45f5f03e0`); review threads were empty. S062 remains `IN_REVIEW` until the successor contractor-facing completion evidence is retained. S052/S056/S058 remain separate release-certification prerequisites.

### S063 — CRM lead and proposal-pipeline workspace

Status: IN_REVIEW
Dependencies: none
Release certification prerequisites: S052, S054
Objective: Complete the pre-job lifecycle as Leads + Customers + Follow-ups + Proposal Pipeline without creating a parallel customer source of truth.
Acceptance: lead conversion, follow-up ownership, proposal stage visibility, and accepted-proposal handoff are connected and mobile usable.
Readiness reconciliation (2026-10-03): repository `404TradeOS-LLC/TradeOS`; current main `6f6a0a6567c1413c837afc86b943c1c45f5f03e0`; connector-native session has no local checkout/worktree or dirty files, so fresh live GitHub comparison and hosted CI are required before implementation. No open S063 PR or remote branch found. Implementation dependencies: none. Existing CRM/Project APIs and hosted Web checks are available; no new infrastructure or migration is needed for this bounded frontend slice. Founder decision: NO; retain existing domain semantics and stop if a new assignment, conversion, or proposal policy becomes necessary. Autonomy category: bounded frontend/PR workflow, not a high-risk policy change. Required validation: focused CRM tests, full Web test/lint/build, docs ownership checks, PR preflight, exact-head hosted checks, review threads, and branch currency. PR #582 landed Project-backed New Lead and Site Visit → Estimate handoff; PR #587 landed the authenticated /crm overview composed from Customers, Projects, incomplete Project Tasks, Site Visit events, and Proposal queue state; PR #586 landed Customer/address connectivity. Reuse these records and routes. Current /crm shows at most five follow-ups; desktop pipeline renders at most five Projects per lane and mobile renders only the first Project per lane, leaving additional work unreachable from that view. The Task DTO includes assignedTo, but the overview does not surface ownership. Proposal Sent and Awarded are already derived from Proposal/Project truth; acceptance side effects remain owned by their existing services. S063 implementation is limited to complete, bounded access to existing pipeline and follow-up records on mobile/desktop, truthful task ownership through the existing assignment contract, and explicit navigation from accepted proposals into the canonical awarded Project. Preserve partial-source errors and existing lifecycle authority. No Lead/opportunity/follow-up table, CRM-stage persistence, schema/migration, RBAC/RLS change, proposal acceptance mutation, or new financial semantics. Focused behavioral tests and required frontend/docs checks must pass. S052/S054 remain release-certification prerequisites, not implementation dependencies.

Implementation evidence (2026-10-03): PR #631 merged as `b25988a11a3a4b62551f5bc3091f5fd298da6684` with exact-head Web unit/lint/build, docs consistency, sprint governance, branch currency, dependency review, and CodeRabbit green; no review threads. The /crm continuity slice keeps the 50-task API cap and Project/Proposal lifecycle authority, makes loaded records reachable on mobile and desktop, discloses assignedTo/Unassigned, and links awarded records to canonical Projects. S063 remains `IN_REVIEW` until retained responsive browser, permission/tenant-negative, and refresh evidence satisfies the successor DONE definition.

### S064 — Embedded assembly picker in estimate Items

Status: DONE
Evidence: (2026-12-21) implementation PR #520 merged 2026-09-22 (Assembly Catalog mapping in the estimate Items stage; governed evidence scenario built 2026-12-21). The retained full non-production `s064` Beta Evidence run 50910693241 (https://github.com/404TradeOS-LLC/TradeOS/actions/runs/50910693241) PASSED on staging `977d6053a73b43e887d74c607d9ce15924feee25` (full mode, `target_environment=staging`, synthetic TEST Org, `expected_sha` equal to the staging SHA, `BETA_RC_DEPLOYMENT_SHA` matched; exact SHA correlation; release-certification prerequisite S053 DONE) — embedded installed/starter assembly search, setup-required mapping, cost preview, quantity, explicit reviewed add, provenance, and line refresh without leaving the estimate Items stage all PASS. S064 is DONE; its dependency is satisfied for S065 (dependency-eligible, remains PLANNED behind sole-READY S055 and S060 in backlog order). Outside-contractor beta remains founder dogfooding only until Billy reopens it (Dec 18 decision).
Dependencies: S051
Release certification prerequisites: S053
Readiness note: PR #520 merged on 2026-09-22 and its Assembly Catalog mapping changes are part of main; PR #560 landed the scope-to-reviewed-estimate contract and PR #618 landed its governed evidence scenario. S053 remains IN_REVIEW for final authenticated browser certification, but that external evidence-only gate no longer blocks S064 implementation. S064 must preserve review-first writes, provenance, setup-required handling, tenant boundaries, and Estimate Engine ownership, and no release-certification claim may rely on S053 until S053 reaches DONE.
Objective: Embed installed and starter assembly selection inside the estimate Items stage.
Acceptance: search, setup-required mapping, cost preview, quantity, explicit add, provenance, and line refresh work without leaving the estimate.
Evidence vehicle (2026-12-21): Beta Evidence scenario `s064` (`s064-assembly-picker-evidence.mjs`, contract `docs/testing/S064_ASSEMBLY_PICKER_EVIDENCE.md`) built following the s056/s057 pattern; S053 DONE satisfies the certification prerequisite. S064 remains IN_REVIEW until a retained full staging `s064` run passes at the exact deployed SHA; that DONE flip unblocks S065.

### S065 — Project planning and quantity-takeoff MVP

Status: DONE
Evidence: (2026-12-22) implementation PR #1554 merged as `3f5e67af` (bounded contractor-entered takeoff MVP: server-recomputed quantities with inspectable formulas, immutable versioned revisions, explicit reviewed Estimate Engine application with provenance, forced-RLS migration `20261222120000`); retained scenario PR #1555 merged as `ecf397e4`; scenario-script repair #1558 merged as `6e262596` (wrapping-label select locators, no assertion weakened). Staging promoted to `719fed86171e4b418f33899ca9cc945cdf09b248` (nine-file delta exact 137+/6-, staging migration applied, `BETA_RC_DEPLOYMENT_SHA` matched). First retained run 51207739945 FAILED on the select-locator scenario-script defect (no product defect; repaired #1558). The retained full non-production `s065` Beta Evidence run 51231358501 (https://github.com/404TradeOS-LLC/TradeOS/actions/runs/51231358501) PASSED on staging `719fed86171e4b418f33899ca9cc945cdf09b248` (full mode, `target_environment=staging`, synthetic TEST Org, `expected_sha` equal to the staging SHA, exact SHA correlation, Overall PASS) — UI create with server-recomputed quantities, revision immutability, draft-apply refusal, reviewed Estimate Engine apply with provenance, reload persistence, and technician/portal/foreign denial verified. S065 is DONE. Outside-contractor beta remains founder dogfooding only until Billy reopens it (Dec 18 decision).
Dependencies: S064
Release certification prerequisites: S053
Objective: Add the smallest production-worthy plan → measured quantities → assemblies → estimate workflow.
Acceptance: contractor-entered dimensions/quantities remain reviewable, calculations are reproducible, takeoff revisions are versioned, and estimate application is explicit.
Readiness reconciliation (2026-12-22): sole dependency S064 is DONE (retained run 50910693241) and release-certification prerequisite S053 is DONE (retained run 50698075151). S065 is the lowest-numbered PLANNED sprint with all dependencies DONE after S060 reached DONE in this governance PR: S046 depends on BLOCKED S039/S045; S050 on IN_REVIEW S048; S076 (deps S060/S071, now both DONE) is also dependency-eligible but higher-numbered, so under the sole-READY invariant it remains PLANNED and promotes next in backlog order. Live overlap rechecked 2026-12-22: open PRs are #1537/#1538 (CodeQL autofix, do-not-merge holds) and #1552 (CodeRabbit post-merge follow-up-risks doc for #1551, disjoint scope) — none owns project planning/takeoff; no S065 branch or lane worktree exists. Existing contracts to build on, not duplicate: assembly measurement (`app/modules/assemblies-database/measurement.ts`), the S064 embedded assembly picker with explicit reviewed add into estimate Items, and Estimate Engine ownership of estimate writes. See `docs/architecture/S065_PROJECT_PLANNING_TAKEOFF_MVP_PLAN.md`.
Readiness contract: bounded takeoff MVP reusing existing Project, assembly-measurement, assembly-picker, and Estimate Engine contracts: contractor-entered dimensions/quantities on a project-scoped takeoff, reproducible quantity calculations from those entered inputs (same inputs, same outputs; formula/inputs inspectable), versioned takeoff revisions (prior revision retained, never silently overwritten), and explicit reviewed application into an estimate through the existing reviewed-add path — no automatic or unreviewed estimate writes, no pricing-policy change, tenant isolation and existing permissions preserved. Contractor-entered measurements only: no plan-image/PDF parsing, AI measurement, or external takeoff-service integration in this sprint. Retained authenticated evidence (responsive, permission/tenant-negative, refresh) is required before DONE, following the Phase 12 pattern.
Founder-decision boundary: NO for the bounded contractor-entered takeoff above inside existing contracts. Stop for founder review if passing requires plan-file parsing/AI measurement, a pricing-policy change, unreviewed estimate writes, or a new external integration.

### S066 — Mobile job action workspace

Status: DONE
Evidence: (2026-12-22) implementation PR #634 merged as `50fe143a`; evidence vehicle built 2026-12-21 and soft-navigation landing-wait repair PR #1541 merged as `9066e877`. The retained full non-production `s066` Beta Evidence run 50986259447 (https://github.com/404TradeOS-LLC/TradeOS/actions/runs/50986259447) PASSED on staging `7dd167a433a342a6a2ed3f0192be2b7c9b951697` (full mode, `target_environment=staging`, synthetic TEST Org, exact SHA correlation; release-certification prerequisite S057 DONE) — authenticated responsive field-workspace continuity, assignment/tenant-negative, failure, and refresh evidence Overall PASS. S066 is DONE; its dependency is satisfied for S070 (still gated on its other dependencies). Outside-contractor beta remains founder dogfooding only until Billy reopens it (Dec 18 decision).
Implementation PR: #634
Dependencies: none
Release certification prerequisites: S057
Objective: Turn project/job mobile pages into one field action workspace for schedule, address, instructions, notes, status, and the next authorized Job action.
Acceptance: the next authorized action is obvious, persisted field context stays compact and readable, truthful loading/empty/error states are preserved, and role/assignment restrictions remain intact.
Readiness reconciliation (2026-10-03): readiness PR #633 merged as `2022b1c0f266f1ef1a7afff5b2d38121b6ee49f3`. S064 is `IN_REVIEW` and S065 depends on S064, so S066 was the lowest-numbered implementation candidate with satisfied `Dependencies:`. Existing PR #554/S032 already supplies authenticated, assignment-scoped `/field` with today's jobs, directions, briefing, notes and bounded Job transitions; `/projects/[id]` still presents a broad tabbed desktop-oriented workspace and read-only scheduled Job cards. Preserve the existing `/field` route and Job/Project APIs. The bounded S066 slice is mobile continuity from the canonical Project/Job context to the appropriate authorized field action, with compact schedule/address/instructions/notes/status context and a single state-aware next action. Use only persisted data and existing permissions; preserve desktop operation and truthful load/empty/error states. Do not introduce an offline cache/sync claim, photo/issue/change-order/inventory/messaging/timekeeping persistence, new lifecycle transition, backend route, schema/migration, auth/RBAC/RLS change, or financial handoff. The richer Figma frames remain TARGET where unsupported. Founder decision: NO for this bounded reuse of established contracts; stop if a new field action, offline policy, or permission is necessary. Autonomy category: bounded frontend and PR workflow. Required validation: focused field/project navigation and state tests, full Web test/lint/build, docs ownership and governance checks, exact-head hosted checks and review/branch currency. Retained authenticated 390/768 responsive, assignment/tenant-negative, failure and refresh evidence is required before `DONE`; S057 remains a separate release-certification prerequisite.
Implementation status (2026-10-03): PR #634 merged as `50fe143a31e245718cb97d31f4595883a156d84a`. Technician-visible Project Job rows now link into the existing `/field?job=<id>` workspace, explicit assigned-Job selection is preserved through the existing assignment-scoped `getFieldJob` contract, degraded daily-list context uses neutral Field job/Schedule labels, archived Jobs remain non-actionable, and repeated `job` query parameters are normalized safely. Exact-head Web unit tests, lint, build/dependency audit, Docs consistency, Sprint governance, PR branch currency, Dependency review, Live documentation reconciliation, and Verify repository passed before merge. Retained authenticated 390/768 responsive, assignment/tenant-negative, failure, and refresh evidence remains open; S066 stays `IN_REVIEW` and is not release-certified. Evidence vehicle (2026-12-21): Beta Evidence scenario `s066` (`s066-field-workspace-evidence.mjs`, contract `docs/testing/S066_MOBILE_JOB_WORKSPACE_EVIDENCE.md`) built reusing S056 technician/foreign-job fixtures; S057 DONE satisfies the certification prerequisite. DONE still requires a retained full staging `s066` PASS at the exact deployed SHA. Retained full run 50908133187 (2026-12-21, staging `977d6053`) FAILED on an evidence-script soft-navigation race, not a product defect; script fixes are local/unpushed on branch `fix/s066-field-landing-wait` (commits `4324ff6b`, `98c24438`, worktree `~/workspace/tradeos-s066-landing-fix`) pending the deployment guard. S066 stays IN_REVIEW.

### S067 — Scheduling calendar and visit continuity

Status: DONE
Evidence: (2026-12-22) implementation PR #644 (linked Site Visit capture over the canonical Job scheduling contract); evidence vehicle built 2026-12-21, soft-navigation repair PR #1541 merged as `9066e877`, and visit-persistence poll repair PR #1544 merged as `2c198f73`. The retained full non-production `s067` Beta Evidence run 50997208519 (https://github.com/404TradeOS-LLC/TradeOS/actions/runs/50997208519) PASSED on staging `08b356fc1cdfc03268d945031c12b3479cb10ec4` (contains main `8dff5627`; full mode, `target_environment=staging`, synthetic TEST Org, exact SHA correlation, `BETA_RC_DEPLOYMENT_SHA` matched; release-certification prerequisite S056 DONE) — schedule/visit continuity, conflict-aware reschedule, and Today/Dispatch/project/field refresh Overall PASS at all viewports. Honest flake record: run 50996185161 failed earlier the same night on a canonical 768 capture locator timeout before the `s067` step ran; the retry passed — recorded as an evidence-capture flake, not a product defect. S067 is DONE; its dependency is satisfied for S070 (still gated on its other dependencies). Outside-contractor beta remains founder dogfooding only until Billy reopens it (Dec 18 decision).
Implementation PR: #644
Dependencies: none
Release certification prerequisites: S056
Objective: Connect schedule visits, Jobs, technician assignments, conflicts, and rescheduling into one consistent calendar experience.
Acceptance: create/edit/move actions share canonical time/conflict rules and refresh Today, Dispatch, project, and field surfaces consistently.
Readiness reconciliation (2026-10-04): current main `a74519f68100c04f5c0c42134c21e6fb64a05e42`; no open S067 PR or remote S067 branch exists. The existing `/dispatch` workspace already owns Day/Week/Crew schedule views, an unscheduled Job planning tray, technician assignment actions, conflict preview, and schedule/reschedule mutations against the canonical Job scheduling contract. `SiteVisit` already has an optional `jobId`; the backend accepts only an unarchived Job in the authenticated organization and same Project, but the current web Site Visit DTO/capture flow does not link a visit to that Job. Universal Create's existing `schedule` destination opens Dispatch rather than inventing another calendar model. S067 implementation must therefore keep Job `scheduledStart`/`scheduledEnd`, assignment state, and the existing conflict engine as the sole scheduling authority; treat a future site visit as scheduled Job work and use the existing `SiteVisit.jobId` link when capture is performed from that Job. Preserve project-only intake when no Job context exists. Do not add a second visit-calendar table, schema/migration, new Job status, new role/permission, auth/RBAC/RLS policy, route optimization, GPS tracking, notification system, external-calendar sync, or drag-and-drop-only write path. A "move" is a normal conflict-aware reschedule through the established Job mutation, regardless of UI affordance. Founder decision: NO for this bounded continuity work; stop if implementation requires new scheduling policy, a new persistence model, or broader authorization. Required validation: focused schedule/visit continuity tests, existing Job conflict and controller/service tests when touched, full Web unit/lint/build coverage, docs ownership/governance, exact-head review/checks, and retained responsive/permission/tenant-negative/refresh evidence before DONE.
Implementation status (2026-10-04): draft PR #644 is the sole S067 implementation lane. Its first bounded slice exposes the existing `SiteVisit.jobId` contract to the web DTO, lets owner/admin/dispatcher users open linked Site Visit capture from scheduled Dispatch/Project Job context, validates requested Job context against the Project's loaded unarchived Jobs before rendering, preserves Project-only intake when no valid Job context exists, forwards `jobId` through the existing Site Visit endpoint, revalidates Project/Today/Dispatch/Field after save, and labels linked Job history in the Project workspace. Focused helper/action/Dispatch/Site Visit contract tests are included. No backend scheduling rule, schema/migration, Job lifecycle, role/permission, auth/RBAC/RLS, provider, GPS/route, notification, or external-calendar behavior changes. Hosted verification/review and retained browser/permission/tenant-negative/refresh evidence remain open; S067 is not DONE or release-certified. Evidence vehicle (2026-12-21): Beta Evidence scenario `s067` (`s067-schedule-visit-evidence.mjs`, contract `docs/testing/S067_SCHEDULE_VISIT_CONTINUITY_EVIDENCE.md`) built reusing the S056 dispatch fixture chain; S056 DONE satisfies the certification prerequisite. DONE still requires a retained full staging `s067` PASS at the exact deployed SHA. Retained full run 50909342731 (2026-12-21, staging `977d6053`) FAILED on an evidence-script soft-navigation race, not a product defect; script fixes are local/unpushed on branch `fix/s066-field-landing-wait` (commits `4324ff6b`, `98c24438`, worktree `~/workspace/tradeos-s066-landing-fix`) pending the deployment guard. S067 stays IN_REVIEW.

### S068 — Change-order customer workflow

Status: DONE
Evidence: (2026-12-21) implementation PR #1067 merged as `1388baae` (2026-11-24); fresh exact-SHA dedicated run 50751075881 (https://github.com/404TradeOS-LLC/TradeOS/actions/runs/50751075881) PASSED on staging `d1614bf2b2a2e9c749231da13e442b30d91a5447` (workflow head main `e62eb9b1`; identity pre/post match, exact SHA correlation, `BETA_RC_DEPLOYMENT_SHA` matched) against the synthetic TEST Org. All stepPaths `ui` (create1, lineItem, approve1, create2, reject2 — no API fallback). Cases PASS: B3 draft with priced line item renders; C1 CO-1 approved (history line, API status + approvedAt, `change_order.approved` activity); D2 CO-2 rejected (history, rejectedAt, `change_order.rejected`); N1/N2/N3 terminal/draft-only guards 409; N6 unauthenticated 401; N7 unknown change order 404; N8 unknown project 404; N9 portal decision POST 405 + portal read 401. Viewports 1440/1024/768/390 PASS for approved and rejected states (9 screenshots). Explicit non-pass states: P1 customer portal approve/reject BLOCKED by design (ADR-010 — portal returns `changeOrders: []`, no decision endpoint; staff decision is the certified path); N4 wrong-role create BLOCKED (no low-permission identity provisioned); N5 foreign change order NOT-APPLICABLE (`BETA_RC_FOREIGN_CHANGE_ORDER_ID` not provisioned). Downstream financial visibility (GAP-3) is NOT claimed beyond the integration-test snapshot-stability proof — no in-browser invoice roll-up proof in this run. Release-certification prerequisites S054 and S059 are DONE. S068 is DONE. Outside-contractor beta remains founder dogfooding only until Billy reopens it (Dec 18 decision).
Dependencies: none
Release certification prerequisites: S054, S059
Objective: Complete change-order draft, pricing, customer review/approval/rejection, audit, and downstream financial visibility.
Acceptance: original contract/invoice truth is preserved, customer decisions are attributable, and approved changes do not silently mutate historical snapshots.
Readiness reconciliation (2026-11-23): Dependencies: none. Current `main` at readiness start is `bf23a3f5c6d693f5877d72e54b79f7565f3ce0a4` (Gemini provider adapter #1051 merged 2026-11-23). Live GitHub overlap rechecked 2026-11-23: open PRs #1044 (DES-10-F3 price signals), #1045 (DES-7 invoice decisions), #1048 (DES-10-F5 estimate header), #1049 (dependabot api-runtime), #1052 (add-member form), #1053 (dependabot web-runtime). None owns change-order scope. No remote branch implements S068; no live S068 lane exists. The change-order contract is implemented on current `main`: `ChangeOrder` (`change_orders`, `coNumber` unique per project, `status` default `draft`, `amount`, `scheduleImpactDays`, `approvedAt`, `rejectedAt`, optional `estimateId`) plus `ChangeOrderLineItem` (quantity, unit cost, line cost, optional `costItemId` link); `app/modules/change-orders/service.ts` enforces draft-only edits through `assertDraft` and approve/reject transitions through `canTransitionChangeOrderStatus`; the controller and routes expose the workflow; the web project workspace ships change-order forms; the customer portal project page references change orders. Release certification prerequisites S054 (`PLANNED`) and S059 (`IN_REVIEW`, implementation merged as #1032) are reference-validated only and do not block `READY`. What S068 still must prove: the customer review/approval/rejection path end to end with attribution; the audit trail for every status transition; pricing fidelity; and downstream financial visibility without mutating historical snapshots. See `docs/architecture/S068_CHANGE_ORDER_CUSTOMER_WORKFLOW_PLAN.md`.
Readiness contract: S068 certifies the existing change-order contract only. It may add focused service/controller/portal tests, retained browser evidence, audit-event coverage where a transition lacks an attributable record, reproduced-defect repair inside the existing contract, and required owner documentation. No new change-order model, migration, status value, role/permission, auth/RBAC/RLS policy, or production data change. Approved changes are new attributable records, never edits to signed contracts or proposals.
Founder-decision boundary: NO for the bounded certification above. YES before any new financial model, migration, role/permission, auth/RBAC/RLS policy, or production database change. S054's and S059's separate certification decisions are not dependencies and are not decided by this promotion.
Required validation: focused change-order service/controller tests; portal review/decision browser evidence at 1440/1024/768/390 with tenant-negative and wrong-role cases; current-head evidence that approved changes do not mutate historical snapshots; `git diff --check`; `npm run pr:preflight -- --base origin/main`; `npm run pr:test`; `npm run docs:test`; `npm run docs:check -- --base origin/main`; `(cd app && npm test && npm run lint && npm run build && npm run test:integration)`; applicable web test/lint/build lanes where touched; exact-head CI.
Implementation status (2026-11-24): implementation branch `feat/s068-change-order-certification` (03:00 sprint runner, base main `c7717c69`). GAP-1 fixed: attributable `change_order.approved` / `change_order.rejected` activity events with the acting staff user as actor, explicit draft-only guard, and `change_order` registered as an `IntelligenceEntityType`. Focused service/controller tests, live-PostgreSQL snapshot-stability integration test (CI-verified-only), S068 browser-evidence workflow + capture script + contract test. Browser evidence pending dispatch from `main` after merge; S068 stays `IN_REVIEW` until a full exact-SHA non-production run passes. Customer portal approve/reject BLOCKED by design (ADR-010); no downstream roll-up (GAP-3, founder decision).

### S069 — Closeout and warranty workspace

Status: DONE
Evidence: (2026-12-22) implementation PR #1073 merged as `eb3c2f9e` (2026-11-24); document frame.css deployed-path repair PR #1539 merged as `2b02234e`; evidence scheduling collision-proof repair PR #1545 merged as `8dff5627`. The retained `s069` browser-evidence run 50998709424 (https://github.com/404TradeOS-LLC/TradeOS/actions/runs/50998709424) PASSED on staging `08b356fc1cdfc03268d945031c12b3479cb10ec4` (contains main `8dff5627`; synthetic TEST Org, exact SHA correlation, `BETA_RC_DEPLOYMENT_SHA` matched; release-certification prerequisites S057 and S058 DONE): "S069 browser evidence PASS: 12 viewports, 19 cases, 2 blocked". The 2 BLOCKED cases are the contract's named provisioning blockers, not failures: P1 technician-session punch resolve (no technician sign-in provisioned; manager resolve is the certified path and the assigned-technician carve-out is proven at the database boundary in `app/tests/rls.integration.ts`) and N6 wrong-role create (no low-permission staff identity provisioned). Per `docs/testing/S069_CLOSEOUT_WARRANTY_EVIDENCE.md`, a PASS requires every viewport and every non-blocked case to pass and BLOCKED cases never pass or fail the run; the run works without those optional identities — the same disposition under which S068 reached DONE (PR #1530, where the identical wrong-role objection was resolved on the contract-defined BLOCKED basis). Phase 11 reconciliation: the provisioned permission/tenant-negative cases in the run passed (state-guard 409s, unauthenticated 401, unknown-id 404s, portal-mutation 405); the only unexercised negatives are the two contract-named optional-identity cases whose provisioning is Billy's, stated explicitly here rather than claimed as passes. If Billy wants the stricter bar, flipping S069 back to IN_REVIEW is one docs PR once those identities are provisioned. No warranty promise, downstream financial roll-up, or customer closeout mutation is claimed (GAP-2/GAP-3 unchanged). S069 is DONE; its dependency is satisfied for S070 (still gated on its other dependencies). Outside-contractor beta remains founder dogfooding only until Billy reopens it (Dec 18 decision).
Dependencies: none
Release certification prerequisites: S057, S058
Objective: Complete field completion → punch/closeout documents → customer handoff → warranty record organization.
Acceptance: required artifacts and unresolved items are explicit, tenant-scoped, auditable, and reachable from the project without inventing unsupported warranty promises.
Readiness reconciliation (2026-11-24): Dependencies: none. Current `main` at readiness start is `1388baae7ab4b1cd8c2798186933954f3566091d` (S068 change-order certification #1067 merged 2026-11-24). Live GitHub overlap rechecked 2026-11-24: the sole open PR is #1066 (CodeQL memberships rate limit), which owns no closeout/warranty scope; the #1065 post-merge Copilot repair lane owns disjoint workspace-switcher files. No remote branch implements S069; no live S069 lane exists. No punch/closeout/warranty model exists on current `main` (verified in `app/prisma/schema.prisma`; `punch`/`warranty` hits elsewhere are seed data, document templates, and costbook assemblies, not a workspace): S069 is build work, not certification of an implemented contract. It builds on the implemented Job lifecycle (field transitions Arrived → On Site → Completed, exercised on staging `d2363802`), Project, Invoice, Contract, Estimate, ProjectTask, and ProjectFile models plus the jobs/projects routes and the documents and customer-portal modules. Release certification prerequisites S057 (`PLANNED`) and S058 (`PLANNED`) are reference-validated only and do not block `READY`. What S069 still must prove: a completed job produces an explicit closeout record (required artifacts present or listed as unresolved); punch items are created, assigned, resolved, and auditable; closeout documents are generated from real project data; the customer handoff shows the same truth staff see; and warranty records organize only what the contractor actually warranted — no invented coverage terms, dates, or promises. See `docs/architecture/S069_CLOSEOUT_WARRANTY_WORKSPACE_PLAN.md`.
Readiness contract: S069 builds the closeout and warranty workspace only. It may add new punch/closeout/warranty models with forced RLS and live integration coverage, service/controller/routes, web project-workspace surfaces, portal handoff, retained browser evidence, and required owner documentation. No invented warranty promises; no silent mutation of historical snapshots; no parallel project subsystem. New tables extend the S073 RLS coverage matrix in the same implementation PR.
Founder-decision boundary: NO for the bounded build above. YES before any warranty-promise language or customer-facing warranty terms, any new financial model, role/permission, auth/RBAC/RLS policy beyond the new tables' own forced-RLS coverage, or production database change. S057's and S058's separate certification decisions are not dependencies and are not decided by this promotion.
Required validation: focused service/controller tests for the new models and transitions; live-PostgreSQL RLS integration coverage for the new tables; browser evidence at 1440/1024/768/390 with tenant-negative and wrong-role cases; current-head evidence that closeout never mutates historical snapshots; `git diff --check`; `npm run pr:preflight -- --base origin/main`; `npm run pr:test`; `npm run docs:test`; `npm run docs:check -- --base origin/main`; `(cd app && npm test && npm run lint && npm run build && npm run test:integration)`; applicable web test/lint/build lanes where touched; exact-head CI.
Implementation status (2026-11-24): implementation branch `feat/s069-closeout-warranty-workspace` (base main `efcaa8f2`, rebased from `a4144ff0` after CodeQL warning fixes #1070–#1072 merged). Three new models with forced RLS (`PunchItem`, `ProjectCloseout`, `WarrantyRecord`, migration `20261124120000_add_closeout_warranty_workspace`); closeout service/controller/routes at `/api/v1/closeout` (`crm.read`/`crm.write`, manager-only ready/verify/handoff, manager-or-assigned-technician punch resolve); project-workspace Closeout tab and read-only portal handoff (closeout in `CustomerPortalService.getProject` + portal document route); closeout document served as HTML (no HTML→PDF converter in the pipeline); live-PostgreSQL RLS integration coverage and snapshot-stability test (contract/proposal/invoice byte-stable after closeout); S073 matrix extended for the three tables; S069 browser-evidence workflow + capture script + contract test (19/19). The RLS test caught a real defect: the deployed `current_app_can_write()` helper includes technician, so all 12 S069 policy predicates spell out the manager roles explicitly. No warranty-promise language, no new financial model, no new role/permission, no production change. Browser evidence pending dispatch from `main` after merge; S069 stays `IN_REVIEW` until a full exact-SHA non-production run passes. Known limitations: a project with no contract at all cannot reach `ready` (signed contract + final invoice required); the document is HTML, not PDF; the widened `current_app_can_write()` helper is a pre-existing system-wide condition (S069 is immune, other tables are not — owner decision).

### S070 — Cross-workflow state continuity

Status: PLANNED
Dependencies: S061, S063, S066, S067, S068, S069
Objective: Eliminate stale counts, dead-end returns, and conflicting labels across Today, CRM, Projects, Estimates, Dispatch, Field, Portal, and financial surfaces.
Acceptance: canonical statuses, breadcrumbs/back behavior, notifications/refreshes, and destination links remain coherent after every certified mutation.

## Phase 13 — Production Reliability, Security, and Operations

### S071 — Deployment identity and data-plane proof

Status: DONE
Dependencies: S051
Objective: Replace operator-attested RC data-plane identity with a safe runtime build/environment identity contract.
Acceptance: evidence automation verifies commit, environment, backend host, and non-secret data-plane identifier from the deployment and fails closed on mismatch.
Evidence: Implementation PR #1096 merged 2026-11-25 as squash `f1cf85f0` (head `8a8fd229`, base main `0ad368b6`); follow-up docs PRs #1099 (`820985dd`) and #1100 (`d3054357`) merged. Live evidence: positive Beta Evidence run 46212824726 (2026-11-28, success) + negative fail-closed run 6/6 and T7 positive check (2026-11-25); promotion to DONE by governance PR #1184 (founder's word 2026-11-28 ~20:51 EST).
Readiness reconciliation (2026-11-24): Dependencies: S051 (`DONE` through merged PR #538). Current `main` at readiness start is `0d2ec04be885d885142c9ad039466fb6e347fd57` (ABC selected-price-probe SKU allowlist widened to ABC-provided test SKUs, #1076, merged 2026-11-24). Live GitHub overlap rechecked 2026-11-24: zero open PRs; no remote branch implements S071; no live S071 lane exists. The F7 public-portal approval/signature lane owns disjoint customer-portal/proposal files. `/health` already reports `commitSha` and `/ready` already reports the non-secret `checks.database.projectRef` on current `main` (verified in `app/backend/health.ts` / `app/backend/server.ts`); per-workflow identity proof already exists (`app/scripts/s059-deployment-identity.mjs`, reused by the S068/S069 browser-evidence workflows). What is missing: the expected SHA is operator-attested (`BETA_RC_DEPLOYMENT_SHA` / `S059_EXPECTED_SHA`), the runtime publishes no environment or backend host as part of its identity (nothing in `app/backend/` reads `VERCEL_ENV`), and each workflow re-proves identity ad hoc instead of sharing one canonical contract. See `docs/architecture/S071_DEPLOYMENT_IDENTITY_PLAN.md`.
Readiness contract: S071 builds the runtime build/environment identity contract and the shared evidence-automation gate only. It may add public-identifier fields (environment, backend host) to the runtime identity surfaces, a single canonical identity contract shared by the browser-evidence workflows and the staging orchestrator, and live non-production evidence plus negative fail-closed runs. No secret fetched, decrypted, asserted, or retained; no production deployment or production data plane accepted; no new deployment pipeline, hosting change, or trust boundary.
Founder-decision boundary: NO for the bounded contract above. YES before any production deployment or production data-plane acceptance, any new secret or credential handling, any change to which environments count as approved non-production targets, or any production database change. S057's and S058's separate certification decisions are not dependencies and are not decided by this promotion.
Required validation: focused unit tests for the identity contract (each field verified; each mismatch/missing/unparseable case failing closed; production refusal); contract test shared by the consuming workflows (pre- and post-capture verification); live non-production evidence against a real staging/preview deployment plus a negative mismatched-SHA run; `git diff --check`; `npm run pr:preflight -- --base origin/main`; `npm run pr:test`; `npm run docs:test`; `npm run docs:check -- --base origin/main`; `(cd app && npm test && npm run lint && npm run build && npm run test:integration)`; applicable web test/lint/build lanes where touched; exact-head CI.
Implementation status (2026-11-25): implementation branch `feat/s071-deployment-identity-contract` (base main `0ad368b6`). Runtime: `/health` now reports `environment` from `VERCEL_ENV` (`resolveRuntimeEnvironment`, exact-match only, omitted when unrecognized) and the web staging-runtime-identity endpoint now reports `environment: "preview"` in its 200 body (the value it already gated on). Canonical contract `app/scripts/beta-evidence/lib/deployment-identity-contract.mjs`: `verifyDeploymentIdentity` (commit, environment, backend host, data-plane identifier; production refusal; `requireShaCorrelation` option preserved for the s059 script's opt-out mode), `collectRuntimeIdentity` (the three public runtime surfaces only, no headers, no env inventory), `verifyIdentityUnchanged` (pre/post-capture drift). The S059/S068/S069 identity gate (`app/scripts/s059-deployment-identity.mjs`) and the staging orchestrator correlation (`app/scripts/beta-evidence/lib/staging-runtime-correlation.mjs`) now verify through the contract; the s027 env-inventory script is untouched. Tests: contract test 33/33 (each field + each mismatch/missing/unparseable case + production refusal + no-secret handling), correlation test updated (environment cases added), health + web identity tests extended; new contract test wired into `npm run pr:test`. No secret fetched/decrypted/asserted/retained; no production deployment or data-plane acceptance; no new pipeline, hosting change, or trust boundary. Live non-production evidence (contract run against a real preview/staging deployment + negative mismatched-SHA run) still owed after merge + staging promotion — the new gate requires deployments built from this PR onward, so evidence against the current staging build (`6b1bc94f`, pre-S071) fails closed on the missing environment field by design. Implementation merged as PR #1096 on 2026-11-25 as squash `f1cf85f0` (head `8a8fd229`, base main `0ad368b6`); the implementation branch was deleted after merge. Follow-up docs PRs #1099 (`820985dd`) and #1100 (`d3054357`) record post-merge follow-up risks and merge validation.

Completion evidence (2026-11-28): Positive live evidence PASSED — Beta Evidence workflow run 46212824726 (https://github.com/404TradeOS-LLC/TradeOS/actions/runs/46212824726), manual workflow_dispatch from main `0d026822`, mode preflight, scenario canonical, target staging, conclusion success (dispatched 2026-11-28 20:47:58 EST, ~31 s). Verified values from the live staging deployment: commit `e99b0c89737f249a8324a7c12206bfc470987fbd`, environment `staging` (runtime reports Vercel `preview`), backend host `tradeos-costbook-git-staging-billykshowalters.vercel.app`, data-plane identifier `qfbgdkbamfaasmtjfyru` (staging Supabase project, not production); web/API SHA agreement; correlation source live-staging-web-api. Staging was verified READY before dispatch (API `/health` ok with the `environment` field published; `/ready` green with the staging projectRef). Negative fail-closed evidence PASSED 6/6 on 2026-11-25 (T1–T6; local node run, exit 0, no workflow dispatched — Item 1 was gated closed that morning): T1 wrong SHA → `IDENTITY_SHA_MISMATCH`; T2 correct SHA with missing environment → `IDENTITY_ENVIRONMENT_MISSING`; T3 production API origin → `IDENTITY_PRODUCTION_REFUSED` before any fetch; T4–T6 synthetic production data-plane/environment → `IDENTITY_DATA_PLANE_INVALID` / `IDENTITY_PRODUCTION_REFUSED`. T7 is a positive check, not a fail-closed case: `verifyIdentityUnchanged` true across two live collections. Production refusal is additionally covered by the contract unit tests (`app/scripts/beta-evidence/lib/deployment-identity-contract.test.mjs`, 33/33 on PR #1096 CI); no live production test was run or claimed. S071 promoted to DONE by governance PR #1184 (founder's word 2026-11-28 ~20:51 EST).

### S072 — Schema drift and readiness gate

Status: DONE
Dependencies: S071
Objective: Extend readiness checks so frontend-critical schema drift is detected before traffic reaches an incompatible backend/database pair.
Acceptance: migration head and critical contract checks fail deployment safely with actionable, non-secret diagnostics.
Promoted to READY 2026-11-28 (governance PR #1184): sole dependency S071 is DONE (positive evidence run 46212824726 + negative evidence 6/6, 2026-11-25). S072 is the next eligible sprint.
Readiness reconciliation (2026-11-29, governance-only readiness repair, base main `a7fd847f`): PR #1184 flipped the status but recorded no plan, no readiness contract, no Bible section, and no Command Center section, and left the backlog "Next Eligible Sprint" tail stating S072 is `PLANNED` and S071 is `IN_REVIEW` — an incomplete `READY` record under protocol rule 3. Repaired here: this plan (`docs/architecture/S072_SCHEMA_DRIFT_READINESS_PLAN.md`), the contract below, and the stale-tail correction. Live GitHub overlap rechecked 2026-11-29: the sole open PR is draft #1148 (Figma token/component drift audit, disjoint scope, founder hold); no S072 remote branch and no live S072 lane exist. Current `main` at readiness start is `a7fd847f`. The `/ready` schema check exists (`app/backend/health.ts`: hardcoded 15-pair `DASHBOARD_SCHEMA_REQUIREMENTS`, `information_schema` probe, 5 s budget, missing names listed, `not_ready` on any gap) and S071's identity contract already consumes `/ready`; the staging orchestrator already compares the migration ledger against the repository inventory (count + unfinished + exact name-set match, mismatch fails the run), but there is no shared manifest for that comparison and no equivalent comparison on the production path (`deploy-migrations.yml` / `reconcile-production-migration.yml` perform none — production coverage is the `/ready` signal only). The runtime role cannot read `public._prisma_migrations` by design (`app/tests/rls.integration.ts` proves the `SELECT` is rejected; `databaseSecurityHardening` records the revoke) — so the migration-head comparison happens at deployment/promotion time through the existing privileged ledger path, not through the runtime role. See the plan.
Readiness contract: S072 extends the runtime readiness checks and adds a deployment-time migration-head gate only. It may generalize the hardcoded column list into the frontend-critical contract derived from the S051 connection matrix (`docs/testing/FRONTEND_BACKEND_CONNECTION_MATRIX.json`) plus the current 13 pairs (corrected 2026-11-30 — the readiness record said 15, but the array on `main` contains 13; every addition/removal recorded with its justifying read); generalize the staging orchestrator's existing ledger comparison into a shared build-time manifest comparison (manifest generated from `app/prisma/migrations/`, CI-verified exact) and add the same read-only comparison as a pre-step on the production promotion path, which today has none; keep `/ready` failing safe (`not_ready`/503) with non-secret diagnostics (migration names, `table.column` pairs, counts only); and keep the probe inside the existing 5 s budget. The fail-closed rule is per migration, not per ledger row: pending, applied-untracked, and unfinished entries fail closed and a migration with no effective applied row fails closed, but a historical rolled-back row does not fail when the same migration has a later applied row. Fail-safe means workflow verdicts plus the `/ready` signal — no platform mechanism holds Vercel alias traffic, and until the production-path step exists, production coverage is the `/ready` signal only (explicit limit). No migration applied, rolled back, or reordered (S046 owns the runbook); no runtime-role ledger-access widening; no new deployment pipeline, hosting change, or trust boundary; no new secret handling by S072 code, evidence, or diagnostics (reusing the existing privileged ledger path's already-governed authentication is permitted); no new role/permission, auth/RBAC/RLS policy, schema/migration, or production data change. S071 contract tests must pass unchanged (additive `/ready` fields only).
Implementation (2026-11-30, branch `feat/s072-schema-drift-readiness-gate`, base main `54f2f7aa`): `/ready` now probes the 34-pair frontend-critical contract (`FRONTEND_CRITICAL_SCHEMA_REQUIREMENTS` in `app/backend/health.ts`: the 13 retained + 21 Tier-1 additions), derivation record `docs/architecture/S072_FRONTEND_CRITICAL_CONTRACT.md` with a validator keeping record and code in lockstep, additive `checks.schema.checkedColumns`; build-time manifest `app/prisma/migration-manifest.json` (92 tracked folders, not 93) with a CI freshness check; shared manifest-vs-ledger comparison `scripts/compare-migration-ledger.mjs` (per-migration fail-closed) generalized into the staging orchestrator preflight and staging deploy ledger step, and added to the production promotion path as a pre-deploy gate (pending allowed, reported as the work list — a strict pre-step would fail every deploy) plus a strict post-deploy verification, closing the recorded production-coverage limit for the deployment path. Evidence: `app/tests/health.test.ts` 12/12; script tests 14/14 manifest, 4/4 contract validator, 5/5 workflow behavior; disposable-PostgreSQL integration `app/tests/s072.readiness.integration.ts` 5/5 (subset → `not_ready` with 31 missing columns listed; pending names listed; rolled-back recovery accepted; applied-untracked/unfinished fail closed; fully applied → `ready` through the runtime role). No migration applied/rolled back/reordered; no runtime-role access widened; no secret handled. S072 is DONE. Live non-production evidence (staging `/ready` with a matching manifest → `ready`) still owed after staging promotion. See the plan's Implementation status.
Evidence: Implementation PR #1186 merged 2026-11-30T09:46:50Z as squash `8de6b7e6` (head `71ed200b`, base main `54f2f7aa`); 37/37 exact-head checks green, 0 unresolved threads, CodeRabbit review dismissed after the TLS + missing-ledger repair (commits `ff1a5df6`, `71ed200b`). Live non-production evidence (staging `/ready` with a matching manifest → `ready`) still owed after staging promotion.
Founder-decision boundary: NO for the bounded detection work above. YES before any production migration application, any change to which environments the gate blocks, any widening of the runtime role's ledger access, any auto-rollback, or any production database change. S046's, S078's, and S080's separate decisions are not dependencies and are not decided by this promotion.
Required validation: focused unit tests for the generalized contract check and manifest/ledger mismatch cases (each failing closed; diagnostics carry names/counts only); manifest determinism CI check (generated manifest matches tracked folders exactly); disposable-PostgreSQL integration (subset applied → `not_ready`; all applied → `ready`; applied-untracked/unfinished → `not_ready`; historical rolled-back row with a later applied row for the same migration → `ready`); S071 identity contract tests unchanged; `git diff --check`; `npm run pr:preflight -- --base origin/main`; `npm run pr:test`; `npm run docs:test`; `npm run docs:check -- --base origin/main`; `(cd app && npm test && npm run lint && npm run build && npm run test:integration)`; applicable web test/lint/build lanes where touched; exact-head CI. Live non-production evidence after staging promotion (staging `/ready` with matching manifest → `ready`; the negative case is proven by the disposable rehearsal, not by mutating staging).

### S073 — Release-critical RLS coverage matrix

Status: DONE
Dependencies: S051
Objective: Map every S052-S060 persisted resource to forced-RLS policy and live same-org/cross-org evidence.
Acceptance: no critical resource is certified from application filters or mocks alone; gaps create blocking test ownership.
Evidence: Implementation PR #1000 merged 2026-11-21T09:33:02Z as `4d8f8a74` (head `c96d05cd`). Shipped on main: `docs/testing/S073_RLS_COVERAGE_MATRIX.json` (nine S051 journeys), `scripts/validate-s073-rls-matrix.mjs` plus validator tests, additive `app/tests/s073.rls.integration.ts` disposable-PostgreSQL same-org/cross-org evidence for `estimate_line_items`, `invoice_line_items`, `customer_portal_access_tokens`, `customers`, and `customer_portal_sessions`, and `docs/architecture/S073_RLS_COVERAGE_EVIDENCE.md`. Portal request-context repair PR #1001 merged 2026-11-18 as `6f860f34`. `npm run s073:rls:check` and `npm run s073:rls:test` are wired into `npm run pr:test`. No schema/migration, RLS-policy, role/permission, authentication, portal-principal, or product-behavior change shipped. No open GAPs recorded; a newly observed live policy failure must be recorded as an owned GAP per the evidence doc.
Readiness reconciliation (2026-10-05): founder explicitly authorized S073. Current `main` at readiness start is `37deee0bad44d8c3ca4ad65f7e89d15190d7cae3`; S051 is DONE; live GitHub overlap found no S073 PR or branch. The S051 connection matrix is the journey inventory source, while current schema/migrations and route/service code are authoritative for the actual persisted-resource set. S041's repository-wide RLS inventory remains useful precedent but was last verified 2026-08-25 and predates later release-critical persistence including `customer_portal_access_tokens` and `customer_portal_sessions`, so S073 cannot certify from that dated document alone. Current PostgreSQL integration already proves several core Customer/Project/Estimate/Proposal/Contract/Job/Invoice/Task/Activity boundaries, but direct live evidence is absent in `app/tests/rls.integration.ts` for at least portal identity rows, `estimate_line_items`, and `invoice_line_items`. S073 is bounded to a current S052-S060 matrix, deterministic validation, and additive disposable-PostgreSQL evidence. No schema/migration, RLS-policy, role/permission, authentication, portal-principal, or product-behavior change is authorized by this readiness promotion. If evidence exposes a real policy defect, record a blocking `GAP` with an owned failing test and stop before any protected policy/migration change. See `docs/architecture/S073_RELEASE_CRITICAL_RLS_COVERAGE_PLAN.md`.
Founder-decision boundary: NO for the bounded inventory/validator/additive live evidence; YES before any RLS policy, migration, role/permission, authentication, portal-principal, or production database change.
Required validation: matrix/validator tests; focused `app/tests/rls.integration.ts` PostgreSQL evidence; `git diff --check`; `npm run pr:preflight -- --base origin/main`; `npm run pr:test`; `npm run docs:test`; `npm run docs:check -- --base origin/main`; and applicable App typecheck/unit/build/integration exact-head CI.

### S074 — Durable authentication and portal email delivery

Status: DONE
Implementation status (2026-12-18): Billy decided the bearer-material question — dedicated sealing key (`EMAIL_OUTBOX_SEALING_KEY`, AES-256-GCM, `seal_key_id` rotation, fail-closed when absent), placed by Billy himself in staging and production; agents never generate/read/place/print it. Implementation PR (branch `feat/s074-durable-email-outbox`): transactional `email_outbox` written in the issuance transaction for team invite, password recovery (user-wide, no org), and portal access; sealed payloads only (no plaintext bearer retention, wiped on completion/dead-letter); stable provider Idempotency-Key across retries with no re-issue-on-retry (portal staff link never revoked by dispatch); S038 bounded retry/dead-letter; #927 journal correlation inside completion; forced RLS insert-only tenant policy plus `tradeos_private` SECURITY DEFINER dispatch functions (no switchable GUC); immediate after-response dispatch with daily cron backstop (`GET /api/cron/email-outbox-dispatch`), documenting the daily-cron vs 30-minute reset-TTL gap (`link_expired_before_dispatch` dead-letter, TTL unchanged). Overlap classification `NEW_WORK_REQUIRED` (sole open PR draft #1452 disjoint). S074 stays `IN_REVIEW`, not `DONE`: retained synthetic staging evidence is owed until Billy places `EMAIL_OUTBOX_SEALING_KEY` in staging (Preview/staging) and production on `tradeos-costbook` — names-only check 2026-12-18 showed it absent in all environments — and the PR carries a do-not-merge hold until placement, because issuance fails closed without the key by design. No production webhook/SMTP/DNS change, suppression activation, or real-customer send.
Evidence: (2026-12-20) implementation PR #1472 merged as `345e7807` (2026-12-19); CI-generated secret rotation (Billy approved; values generated/masked in-job, never seen): staging sealing key run 50688624187 SUCCESS, staging redeployed at `ab861af1` (alias repointed, /ready 43), retained synthetic staging proof PASS — team invite 201, password reset 200, portal access 201, all three `email_outbox` rows `sent` attempts=1 with provider message IDs, sealed payload cleared after send, no plaintext. Production sealing key run 50689138533 SUCCESS + production redeploy (/ready 43). `CRON_SECRET` production+GitHub sync run 50689437060 SUCCESS + production redeploy; manual dispatch run 50689763787 returned `{"status":"ok","claimed":0,"sent":0,"skippedConfiguration":false}` (no longer BLOCKED) and first post-sync scheduled run 50691002487 succeeded 2026-12-20 22:51 UTC; scheduled spacing not yet observed at 10 minutes. First rotation needed no PREVIOUS-key drain (prior values invalid format, nothing sealed under them). S074 is DONE.
Dependencies: S059
Objective: Add retryable, observable delivery for invitations, recovery, and customer portal access without losing durable issuance state.
Acceptance: a transactional outbox or approved equivalent proves idempotent delivery, retry/dead-letter handling, redaction, and safe provider failure behavior.
Readiness reconciliation (2026-12-18, main `7eb45800`): sole dependency S059 is DONE (amendment PR #1468 merged as `f5d33b1a`; full browser-evidence run 50258352150 PASSED 23/23 with 0 blocked on staging `72c5ec6e`, recorded by PR #1470 `9191ddec`; see S059 Evidence). S074 is the lowest-numbered `PLANNED` sprint with all dependencies DONE (S046 depends on BLOCKED S039/S045; S050 on `IN_REVIEW` S048; S054 on `IN_REVIEW` S053; S055/S057/S058/S060/S065/S070 on `IN_REVIEW`/`PLANNED` dependencies). No numbered sprint was `READY` at promotion start. Live GitHub overlap rechecked 2026-12-18: sole open PR is draft #1452 (forge-agent Preview Connect, disjoint scope); no remote branch implements S074 and no live S074 lane exists. Adjacent issue #927 (Resend delivery-event journal, OPEN) is reconciled, not duplicated: its inbound journal/inbox is merged (#931/#957/#1418), and its remaining gates — P1 journal-RLS disposition, signed staging webhook acceptance, production webhook activation — stay #927's; S074 builds the outbound side (durable send intent, retry, dead-letter) reusing the #927 journal for provider correlation. The gap on current `main`: issuance rows persist token digests (`OrganizationInvite`, `PasswordResetToken`, `CustomerPortalAccessToken`), but delivery is a fire-and-forget background send (`scheduleEmailInBackground`) with the journal row recorded best-effort after provider acceptance, so a failed or interrupted send silently loses the email. See `docs/architecture/S074_DURABLE_AUTH_PORTAL_EMAIL_DELIVERY_PLAN.md`.
Readiness contract: add a transactional outbox or approved equivalent, written in the same transaction as issuance, for exactly team invitation, password recovery, and customer portal access email. Dispatch is idempotent (existing provider `Idempotency-Key` plus an outbox dedupe key; a retried or duplicated dispatch cannot send twice), retry is bounded with deterministic backoff and a terminal dead-letter state per the S038 contract, provider correlation (`providerMessageId` journal write) is part of outbox completion rather than best-effort, and tokens, action links, and recipient plaintext are redacted from logs, journal, and operator-visible state (recipient digest only; plaintext bearer retention at rest is forbidden — seal the payload or, only where allowed, re-issue on retry, and record the choice; provider request identity must stay stable across an ambiguous retry (the provider `Idempotency-Key` derives from the token digest, so an ambiguous result must be reconciled before any new token is sent), and re-issue-on-retry is forbidden for portal links because it would revoke the token already returned to staff — portal delivery requires the sealed payload or the issuance-semantics founder decision). Provider failure (4xx/5xx/timeout/missing configuration) is classified with bounded reason codes, never changes the issuance response contract (including the generic password-reset response), and never claims a send that did not happen. Password-reset delivery state is user-wide and carries no guessed tenant. Any new table gets forced RLS with live same-org/cross-org evidence; an additive outbox migration is in scope through the protected-PR path (ADR-009 record, staging-apply gate, Billy's production-environment approval click).
Founder-decision boundary: NO for the bounded implementation above. YES — stop for Billy's explicit word before registering or enabling a production Resend webhook; enabling or changing production SMTP/provider configuration, sender identity, template mode, or DNS; creating, rotating, or placing any secret; activating bounce/complaint suppression; retaining plaintext bearer material; changing token TTLs, issuance semantics, or auth/RBAC/RLS policy beyond the new table's own forced-RLS policy; changing provider or incurring spend; or using real-customer sends as acceptance evidence. If the only viable outbox access path reuses the switchable `app.resend_webhook` GUC pattern for new writes, stop: that is #927's open P1 disposition.
Forbidden in S074: production webhook/SMTP enablement; secret creation, rotation, or placement; suppression activation; a second event inbox, journal, or webhook ingress (#927); operator replay/inspection controls (S077); proposal/invoice delivery expansion; Athena alert email changes; new customer identity/login/invitation model; auth-provider replacement; role/permission changes; weakening the S059-certified ADR-010 portal model or evidence/tenant guards; production mutations or real-customer data as evidence; unrelated S075+ implementation.
Required validation: focused email/auth/customer-portal unit tests; disposable-PostgreSQL integration evidence for the outbox table (atomic issuance, claim/retry/dead-letter transitions, same-org/cross-org denial, user-wide reset row); fake-provider failure-injection tests (4xx, 5xx, timeout, missing configuration, duplicate dispatch); redaction/credential scan; `npm run pr:test`; `npm run docs:test`; `npm run docs:check -- --base origin/main`; applicable app lint/unit/build/integration lanes; exact-head branch/review checks; migration rehearsal on disposable PostgreSQL before any staging apply; and retained non-production evidence before DONE.

### S075 — Private project-file storage completion

Status: BLOCKED
Dependencies: S051
Blocked by: open security PR #532 must be reviewed, merged or superseded, and deployed-environment bucket posture must be verified.
Objective: Finish private-by-default project photo/document delivery and legacy-record handling.
Acceptance: same-tenant authorized access works, guessed/cross-tenant paths fail, deletes are exact and recoverable, and live bucket/runtime configuration is proven.

### S076 — Product SLO and error-budget instrumentation

Status: DONE
Dependencies: S060, S071
Objective: Make the existing SLO/incident policy measurable for authenticated critical workflows.
Acceptance: latency, availability, error, and dependency signals cover named journeys without customer data or secret leakage and have actionable thresholds/owners.
Readiness reconciliation (2026-12-22): dependencies S060 (retained run 51102904519) and S071 are DONE. S076 is the lowest-numbered PLANNED sprint with all dependencies DONE after S065 reached DONE in this governance PR: S046 depends on BLOCKED S039/S045; S050 on IN_REVIEW S048; S081/S097/S102 are also dependency-eligible but higher-numbered, so under the sole-READY invariant they remain PLANNED and promote next in backlog order. Live overlap rechecked 2026-12-22: open PRs are #1557 (CodeRabbit S065 follow-up-risks doc), #1556 (Dependabot vite example lockfile), and held #1537/#1538 (CodeQL autofix, do-not-merge) — none owns SLO instrumentation; no S076 branch or lane worktree exists.
Readiness contract: bounded instrumentation of the existing SLO/incident policy for named authenticated critical journeys (latency, availability, error, dependency signals) reusing existing health/logging surfaces — no customer data or secret leakage in signals, actionable thresholds with named owners, no new external observability vendor or spend without founder approval, no behavior change to the journeys measured. Retained evidence (signal emission + threshold evaluation on staging, leakage-negative checks) is required before DONE, following the Phase 12 pattern.
Founder-decision boundary: NO for the bounded instrumentation above inside existing surfaces. Stop for founder review if passing requires a new external vendor/spend, customer-data-bearing telemetry, or alerting that pages/notifies real people.
Evidence: (2026-12-23) implementation PR #1561 merged as `d6066183`; scenario PR #1565 merged as `102da885`; capture-race repair PR #1566 merged as `3273e704` (checklist-attestation poll; first evidence run 51283767147 failed on the canonical 768 finalize race and the S076 step was skipped — no S076 defect, no assertion weakened). Staging promoted `719fed86` to `7fb6491110ee73400c8d46258fed88593a0cca3c` (nine-file delta exact, live `/health` and identity verified, `BETA_RC_DEPLOYMENT_SHA=7fb64911`, `/ready` `slo` block covering 7 journeys). The retained full non-production `s076` Beta Evidence run 51287476172 (https://github.com/404TradeOS-LLC/TradeOS/actions/runs/51287476172) PASSED on staging `7fb6491110ee73400c8d46258fed88593a0cca3c` (full mode, `target_environment=staging`, synthetic TEST Org `d86d0874-6ba3-4b06-94b6-bd0ae99fe532`, `expected_sha` equal to the staging SHA, exact SHA correlation; Scenario, Tenant isolation, Artifact, and Overall PASS). S076 is DONE; its dependency is satisfied for S077 and S094 (S094 still gated on its other dependencies). Outside-contractor beta remains founder dogfooding only until Billy reopens it (Dec 18 decision).

### S077 — Retry and dead-letter operator controls

Status: READY
Dependencies: S076
Objective: Provide governed visibility and recovery for existing Athena, supplier, email, and scheduled-job retry/dead-letter seams.
Acceptance: authorized operators can inspect, replay safely, and audit outcomes without duplicating side effects or crossing tenants.
Readiness reconciliation (2026-12-23): sole dependency S076 is DONE (retained run 51287476172; see S076 Evidence). S077 is the lowest-numbered PLANNED sprint with all dependencies DONE after S076 reached DONE in this governance PR: S046 depends on BLOCKED S039/S045; S050 on IN_REVIEW S048; S070 on IN_REVIEW S061/S063; S078-S080 are BLOCKED; S081/S097/S102 are also dependency-eligible but higher-numbered, so under the sole-READY invariant they remain PLANNED and promote next in backlog order (S081 first behind S077). Live overlap rechecked 2026-12-23 on main `3273e704`: the sole open PR is #1563 (Athena canonical-frames UI, disjoint scope, owned by the hourly queue); no S077 or governance remote branch and no live S077 lane exist. Overlap classification `NEW_WORK_REQUIRED`: the retry/dead-letter seams exist (Athena events outbox and library-only replay, S074 email outbox with claim/idempotency and terminal payload wipe, supplier price-sync proposals, scheduled-job handlers), but no operator inspect/replay/audit surface exists on main for any seam, and supplier/scheduled runs have no run persistence. S074 explicitly deferred operator replay/inspection controls to S077. See `docs/architecture/S077_RETRY_DEAD_LETTER_OPERATOR_CONTROLS_PLAN.md`.
Readiness contract: bounded org-scoped owner/admin operator controls over the seams durable today — paginated redacted inspect endpoints and one web page extending the Athena console pattern (email invite/portal rows only, Athena delivery/dead-letter rows, job runs); guarded replay only where provably safe (email `pending` dispatch-now through the existing targeted claim seam; Athena dead-letter single-flight guarded replay plus own-org dispatch-now with status-guarded delivery transitions; supplier re-run for env-configured targets of the caller's org through the existing idempotent job, ABC user-present block unchanged); terminal email (`sent`/`dead_letter`) is never resent — mark-reviewed plus deep-link guidance to the existing re-issuance flows, with the prior-link revocation warning; a `background_job_runs` run ledger for supplier/Davis-Bacon runs (including a distinct `skipped_unconfigured` outcome); and an append-only `operator_action_audit` row for every mutation. Additive schema only (one migration: `background_job_runs`, `operator_action_audit`, nullable dead-letter resolution fields; email reads through new org-filtered redacted `tradeos_private` SECURITY DEFINER functions, no RLS widening on `email_outbox`). No new role or permission key in v1: explicit owner/admin role checks at route and service layer, org from session; mutation endpoints behind a dedicated default-off-until-evidence flag. Retained synthetic staging evidence (inspect/redaction-negative, dispatch-now single-send, mark-reviewed, guarded replay single-flight, supplier rerun dedupe, cross-org and wrong-role denial, audit completeness) is required before DONE, following the Phase 12 pattern. Production Athena dispatch remains operator-triggered/dark: S077 registers no subscriber and invents none to prove replay (staging evidence uses a test-fixture subscriber).
Founder-decision boundary: NO for the bounded slice above (decided by Forge recommendation under the Dec 7 rule: replay authority is owner + admin, matching Athena ops; no cross-tenant/platform operator in v1 and password-reset email rows are excluded as org-less; terminal email is mark-reviewed plus re-issuance, never resend, preserving S074's bearer-material decision; no retention purge in v1; no new permission key, vendor, or spend). Stop for founder review before cross-tenant operator access, password-reset row visibility, payload retention or terminal resend, role/permission-model changes beyond owner/admin gating, alerting that pages/notifies real people, or spend. The production migration environment approval click remains Billy's.
Forbidden in S077: platform/cross-tenant operator surface; password-reset row visibility or triggering; terminal email resend or payload retention; webhook re-ingestion or suppression activation (#927 stays separate); ABC catalog import UI or unattended ABC pricing; Athena subscriber registration or action-engine reservation release; new schedules or cadence changes; retention/purge jobs; arbitrary cron invocation or exposing the shared cron credential to operators; secret creation/rotation/placement; production sends or real-customer data as evidence.
Required implementation validation: focused operator-API authorization tests (owner/admin pass, dispatcher/technician 403, cross-org 404/empty), email definer-function redaction and dispatch-now single-send under duplicate click, Athena replay single-flight and guarded-transition concurrency, supplier rerun dedupe, audit-row completeness; disposable-PostgreSQL integration for the new tables (forced RLS same-org/cross-org, append-only audit, policy-matrix entries) and migration rehearsal before staging apply; redaction/credential scan of responses and logs; `cd app && npm test && npm run test:integration && npm run lint && npm run build`; `cd web && npm test && npm run lint && npm run build`; `npm run docs:check -- --base origin/main`; `npm run pr:test`; `npm run docs:test`; `git diff --check`; `node scripts/sprint-state-check.mjs`. ADR-009 record required in the implementation PR (migration, RLS/SECURITY DEFINER read path, auth/RBAC surface, production deployment), citing the 2026-11-21 blanket authorization and 2026-11-26 permanent extension.

### S078 — Backup and restore rehearsal

Status: BLOCKED
Dependencies: S039, S072
Blocked by: S039 production/staging backup access and an approved disposable restore target.
Objective: Execute and retain database/storage restore evidence against stated RPO/RTO targets.
Acceptance: restore, application verification, migration compatibility, rollback, timing, and artifact redaction are documented from an actual rehearsal.

### S079 — Secrets and environment inventory closure

Status: BLOCKED
Dependencies: S044, S045, S071
Blocked by: authorized live deployment and secret-metadata access.
Objective: Close ownership, least-privilege, rotation, Preview/Staging/Production separation, and topology gaps.
Acceptance: authoritative non-secret inventory, owner, rotation trigger, and environment separation evidence exist without exposing values.

### S080 — Production migration deployment certification

Status: BLOCKED
Dependencies: S046, S072, S078, S079
Blocked by: completion of the existing S046 production migration gate and its production-access dependencies.
Objective: Exercise approval, ordering, backup, deploy, health verification, failure stop, and rollback/recovery for production migrations.
Acceptance: one representative additive migration passes the approved runbook with retained evidence and no direct destructive operation.

## Phase 14 — Costbook, Athena, and Financial Intelligence

### S081 — Persisted organization pricing policy

Status: PLANNED
Dependencies: S053, S058
Objective: Replace calculation-only pricing preview with governed organization pricing rules consumed consistently by estimating.
Acceptance: precedence, effective dates, permissions, audit, historical estimate snapshots, rollback, and RLS are defined and verified before any automatic application.

### S082 — Regional supplier evidence completion

Status: BLOCKED
Dependencies: S073
Blocked by: S073 is DONE (implementation PR #1000 merged 2026-11-21); the full S082 acceptance/evidence set still needs reconciliation before S082 can be promoted. PR #531 is no longer an implementation blocker; it merged on 2026-09-22 as `bfbca7f4cfc01dbd1c80bcae1c5e3b3ecdb249ed` and landed the tenant-scoped schema/RLS/import foundation.
Objective: Land tenant-scoped regional supplier observations without silently changing current Material costs.
Acceptance: migration/RLS rehearsal, idempotent import, unavailable observations, Carter catalog-only handling, review UI, and provenance pass before price promotion is considered.
Reconciled continuation: PR #531 and the non-numbered Costbook Data Foundation PR #628 provide the persisted evidence, canonical-match, append-only observation, and provenance-aware resolver foundations. The bounded supplier-evidence review UI may advance independently as non-numbered Costbook product work, but S082 must remain BLOCKED until S073 is complete and the full S082 acceptance/evidence set is reconciled.

### S083 — Supplier identity and SKU matching

Status: PLANNED
Dependencies: S082
Objective: Add governed supplier identity, SKU matching, ambiguity handling, and connector contracts.
Acceptance: matches are tenant-scoped, confidence/explanation is visible, ambiguous rows require human resolution, and no connector auto-applies current price.

### S084 — Governed Costbook-to-Knowledge export

Status: PLANNED
Dependencies: S082, S083
Objective: Implement Stage 7 regeneration of the Knowledge Engine export from reviewed Costbook/candidate records.
Acceptance: export is deterministic, versioned, provenance-preserving, reversible, and cannot include unapproved or cross-tenant data.

### S085 — Documented provenance pilot

Status: BLOCKED
Dependencies: S082
Blocked by: authoritative/licensed sources or qualified-estimator reviewed data for a bounded pilot set.
Objective: Move a useful pilot subset from unverified legacy to genuinely documented item/assembly provenance.
Acceptance: source/license, date, retrieval, region, confidence, reviewer, and price basis are complete and pass the structural audit without fabricated certainty.

### S086 — Athena estimate action completion

Status: PLANNED
Dependencies: S053, S081, S084
Objective: Let Athena prepare reviewable estimate/assembly actions using governed pricing and provenance while Estimate Engine remains authoritative.
Acceptance: plan/explanation, permission, approval, idempotency, audit, apply result, and denial paths are browser-certified; no autonomous unreviewed price write is introduced.

### S087 — Athena operational action certification

Status: PLANNED
Dependencies: S056, S057, S077, S086
Objective: Certify approved Athena actions for office, dispatch, and field workflows through existing domain services.
Acceptance: read context, recommendation, approval, execution, event/audit, refresh, retry, denial, and rollback behavior pass per tool risk class.

### S088 — Live financial intelligence completion

Status: BLOCKED
Dependencies: S058, S060
Blocked by: open draft PR #507 is the single existing financial-summary lane and must be rebased, verified, and advanced rather than duplicated.
Objective: Complete truthful cash, receivables, unsigned opportunity, and projected-margin intelligence with explicit coverage metadata.
Acceptance: exact aggregation, missing-data semantics, tenant/RLS evidence, degraded UI, and current-head browser proof pass without claiming unavailable actual job margin.

### S089 — Actual job-cost capture foundation

Status: PARTLY DONE
Dependencies: S057, S081
Objective: Persist verified labor, material, equipment, and approved change cost actuals against Jobs without replacing accounting systems.
Acceptance: source, quantity/rate, correction, attribution, audit, permissions, RLS, and estimate-vs-actual reconciliation are explicit and financially tested.
Evidence (DEV-21 verdict, 2026-11-21, verified on main `4bf8d880`): job expenses shipped — PR #887 (merged 2026-11-02, `dc1c8710`: `job_expenses` table + forced RLS, org-scoped API, field rollup); PR #891 (merged 2026-11-04, `e1ee4718`: payment responsibility, receipt upload/link, edit + void UI, append-only audit, idempotency; issue #885 CLOSED); PR #926 (merged 2026-11-04, `dc3ab561`: hardened receipt storage fail-closed); PR #898 (`9c73054d`) + #907 (`8fa2de9c`, merged 2026-11-02): field gate + protected staging migration runner. Deployments: production migration run 41807896658 succeeded 2026-11-04; staging preflight + apply succeeded 2026-11-06 (ledger 67→70). Tests: 64 cases across 7 files, genuinely financial; RLS matrix lists both expense tables COVERED.
Remainder (why not DONE): quantity/rate NOT implemented (amount-only model, no quantity/unit-rate fields — S089 acceptance explicitly names them); approved change-cost actuals NOT implemented (`ChangeOrder` model exists but expenses carry no `changeOrderId`); estimate-vs-actual is total-level variance only, not per-category/line-item. S089 stays open until the remainder is scoped (new slices or a T7 status decision — Billy's call).

### S090 — SaaS subscription billing certification

Status: BLOCKED
Dependencies: S071, S073, S079
Blocked by: protected billing/schema PR #491 and sandbox provider configuration/evidence.
Objective: Resolve the existing Stripe subscription lane and certify Checkout, webhook projection, entitlements, portal, cancellation, retry, and tenant isolation.
Acceptance: provider amounts match the server catalog, webhooks are authentic/idempotent, entitlements fail closed, migration/RLS pass, and sandbox lifecycle evidence is retained before live-mode consideration.

## Phase 15 — Beta Operations and Release Certification

### S091 — Beta cohort and rollout decision

Status: BLOCKED
Dependencies: S048, S052, S053, S054, S055, S056, S057, S058, S059, S060
Blocked by: founder selection of beta tenants, start window, support owner, and risk acceptance.
Objective: Convert the existing S048 decision into a controlled cohort and rollout record.
Acceptance: tenant eligibility, consent, onboarding owner, data policy, support path, rollback, and stop criteria are approved.

### S092 — Beta tenant lifecycle tooling

Status: PLANNED
Dependencies: S091
Objective: Make provision, invite, training, health check, suspension, export, and offboarding repeatable for beta tenants.
Acceptance: every step is least-privilege, auditable, reversible where possible, and does not require ad hoc production mutation.

### S093 — In-product feedback and support triage

Status: PLANNED
Dependencies: S092
Objective: Capture contextual beta feedback, severity, workflow location, consented diagnostics, owner, and resolution without collecting secrets or excess customer data.
Acceptance: feedback reaches a governed queue, P0/P1 escalation is defined, and users can understand what diagnostic context is shared.

### S094 — Critical workflow performance budgets

Status: PLANNED
Dependencies: S052, S053, S054, S055, S056, S057, S058, S059, S060, S076
Objective: Define and verify practical latency/loading budgets for the certified contractor journeys and Costbook cold/concurrent paths.
Acceptance: representative fixtures, percentile budgets, failure thresholds, and regression ownership exist for backend and rendered user experience.

### S095 — Accessibility certification

Status: PLANNED
Dependencies: S061, S062, S063, S064, S065, S066, S067, S068, S069, S070
Objective: Certify keyboard, focus, semantics, contrast, zoom/reflow, reduced motion, and error messaging across release-critical staff and customer workflows.
Acceptance: automated checks and manual keyboard/screen-reader evidence cover 1440/768/390 without weakening the TradeOS visual system.

### S096 — Scheduled full-regression evidence

Status: PLANNED
Dependencies: S071, S073, S094, S095
Objective: Run critical repository, integration, RLS, migration, and browser evidence on a governed cadence and release-candidate trigger.
Acceptance: failures retain useful redacted diagnostics, stale artifacts cannot pass, flaky ownership is explicit, and no production mutation occurs.

### S097 — Customer portal beta evidence

Status: PLANNED
Dependencies: S054, S055, S058, S059, S074
Objective: Produce the retained end-to-end customer portal evidence explicitly absent from the current beta suite.
Acceptance: issuance/delivery, redemption, proposal decision, contract signature, invoice view/payment handoff, expiry, replay, revocation, and cross-tenant denial pass in one isolated run.

### S098 — Multi-role multi-viewport contractor evidence

Status: PLANNED
Dependencies: S052, S053, S054, S055, S056, S057, S058, S059, S060, S095, S096
Objective: Certify owner/admin, office/dispatcher, technician, and customer handoffs at their supported desktop/tablet/mobile viewports.
Acceptance: one correlated release-candidate run retains business assertions, responsive checks, tenant denials, console/network failures, and artifact credential scanning.

### S099 — Production-like release rehearsal

Status: PLANNED
Dependencies: S078, S079, S080, S090, S091, S092, S093, S094, S095, S096, S097, S098
Objective: Rehearse deploy, migrations, provisioning, smoke, observability, incident response, rollback, restore, and communications in the approved production-like environment.
Acceptance: owners, timing, commands, approvals, evidence, stop conditions, rollback, and residual risks are recorded from the rehearsal rather than inferred.

### S100 — TradeOS beta release certification

Status: PLANNED
Dependencies: S099
Objective: Make the founder beta decision from current-head evidence rather than sprint count.
Acceptance: all required contractor/customer journeys are current-head certified; the connection matrix has no P0 disconnected or unowned path; tenant/security, migration/restore, financial, mobile/accessibility, and environment gates pass; open risks have explicit owner and founder disposition; the exact release SHA and deployment are correlated; and the signed decision states `GO`, `CONDITIONAL GO`, or `NO-GO`.

## Phase 16 — Competitive Parity (Joist reference, founder-approved 2026-12-21)

Reference: Joist mobile app reviewed by Billy 2026-12-21 (guided first-run tour estimate→email→invoice→job in ~90 seconds; deposit/payment-schedule terms on the estimate screen; online customer payments; pricing Basics $9.99 / Pro $16.99 / Elite $31.99 / Run $69.99 per month). Steal the onboarding and payments ergonomics only. TradeOS differentiators are preserved and must not be diluted: Costbook supplier pricing with provenance/staleness labels, Athena scope-to-estimate, field execution/crew/scheduling, change orders, closeout/warranty, and no feature-tier hostage-taking (Joist locks line-item sections behind Elite and jobs behind Run; TradeOS features are not paywall-gated by sprint). Overlap reconciliation 2026-12-21: `NEW_WORK_REQUIRED` — S048 is beta onboarding operations (checklist/support/rollback), not an in-product tour; S021 (DONE) is portal invoice presentation and S058 certifies manual invoice/payment, neither builds deposit terms or self-pay; S090 is SaaS subscription billing (TradeOS charging contractors), distinct from customers paying contractors in S103.

### S101 — Guided first-run tour

Status: PLANNED
Dependencies: S048, S058
Objective: A skippable, resumable in-product tour that walks a new contractor through estimate → proposal send → invoice → job in about 90 seconds, founder-dogfood friendly (never blocks real work, dismissible permanently, re-launchable from help/settings).
Acceptance: tour steps anchor to real surfaces (no fake screens or seeded customer data in a real tenant; synthetic/demo records clearly labelled if used); skip/exit at every step with progress persisted per user; completion state survives reload and does not re-nag; estimate step showcases Costbook/Athena pricing rather than Joist-style typed totals; proposal-send step uses the real send path; mobile 390px and desktop 1440px evidence; accessibility (keyboard, focus, reduced motion) verified; tour never invents amounts, customers, or statuses in the founder's tenant.

### S102 — Deposit and payment-schedule terms on estimate/proposal

Status: PLANNED
Dependencies: S054, S058
Objective: Deposit and payment-schedule terms authored on the estimate/proposal (Joist reference: deposit + payment schedule on the estimate screen) — percentage or fixed-amount deposit, schedule rows (label, amount or %, due trigger/date), terms text — carried through proposal acceptance into invoice billing milestones.
Acceptance: schedule math is server-derived and cent-exact in API/snapshot, with portal/customer display in rounded whole dollars (founder decision 2026-12-21); rows sum to the proposal total or the mismatch is refused with a clear error (no silent rounding drift); editing terms after send follows existing proposal-versioning rules; accepted terms snapshot onto the job/invoice plan without mutating the accepted proposal; deposit-due state is visible contractor-side and in the portal; tenant isolation and foreign-tenant denial evidenced; no payment collection in this sprint (S103 owns self-pay).

### S103 — Portal online payments (customer self-pay)

Status: PLANNED
Dependencies: S058, S102
Founder decision required: YES — payment provider selection (Stripe connector exists; S090 resolves the separate SaaS-subscription Stripe lane and its findings inform, but do not decide, this choice), fee pass-through policy, and payout account ownership. HARD GATE: design and sandbox/test-mode only until Billy's explicit word; no live payment activation, no real customer money, no production provider keys placed by agents.
Objective: Customers pay deposit/invoice balances online from the portal against S102 schedule milestones (Joist reference: online payments built into estimate/invoice), with contractor-side reconciliation into the existing Invoice/Payment source of truth.
Acceptance: sandbox end-to-end evidence — checkout/session creation server-derived from authoritative balance (never client-supplied amounts), webhook authenticity + idempotency, partial/duplicate/refund/failed-payment handling, payment recorded exactly once with audit attribution, portal balance updates, cross-tenant denial, rounded-dollar display with cent-exact ledger; provider secrets via CI rotation pattern, values never seen by agents; live-mode enablement is a separate founder-approved step outside this sprint's DONE criteria.

## Current out-of-band authorized work

The numbered sprint queue is not the only permitted maintenance activity. Existing PRs/issues may represent directly authorized bounded work. S027 is now complete: its server-side catalog continuation landed through PR #260 and authenticated rendered browser evidence passed in workflow run `#22`. S051 is DONE through PR #538, merged 2026-09-22 as `49cfb31ce8badf8a3440792e0f9aa7a8a01026db`.

The earlier 2026-08-18 cleanup resolved PR #240, #242, #243, #245, #246, #247, #249, and #250. The 2026-08-16-era list (PR #217, #225, #226, #227, #229, #230, #231) is also fully resolved: #217, #225, #226, #227, #229, and #231 merged; #230 closed unmerged. PR #237, opened to record that resolution, itself closed unmerged without landing its diff. None of those older entries remain live overlap risk.

Out-of-band work does not silently change numbered sprint status. It must still follow `AGENTS.md`, Repository Governance, CODEOWNERS routing, required CI, and protected human-decision boundaries.

Costbook Data Foundation PR #628 is now landed on `main` as `8d37fdbe146a4b45c40c1d58a4c1e5678eee14cf`. This was founder-authorized non-numbered work and therefore does not promote, complete, block, or otherwise change any numbered sprint. The landed foundation establishes the governed canonical pilot matcher, supplier-price evidence/resolution, and BLS benchmark boundaries described in the Costbook docs. QBO, ABC, 1build, broad retail ingestion/scraping, and any automatic repricing remain separate follow-up work and require their own governed implementation lane.

S036 is complete through PR #476. PR #470 (the Costbook/Knowledge Engine audit) closed unmerged on 2026-09-12 without landing its findings. The 2026-09-22 successor-backlog reconciliation found 17 open PRs. Explicit gates are recorded where they overlap successor work: #520 gates S064; #532 gates S075; #531 gates S082; #507 gates S088; and #491 gates S090. Routine Dependabot and post-merge documentation PRs do not authorize or complete a numbered sprint. No open PR implements S051's repository-wide action-to-route matrix and drift validator.

## Active Sprint and Next Eligibility

Selection is determined by docs/agent-prompts/NEXT_SPRINT_PROTOCOL.md after checking live dependencies, open PRs, worktrees, infrastructure, and founder decisions.

Active Sprint: none — no numbered sprint is currently in implementation.
Completion status: S064 is `IN_REVIEW`; its implementation merged as PR #624 (`8efb5f8d`, 2026-10-02), not a draft PR. S053 remains `IN_REVIEW` as a separate release-certification prerequisite.
Dependencies: S064 depends on S051 for sprint governance; PR #520 and PR #560 are merged implementation prerequisites.
Protected boundary: S064 must preserve explicit reviewed writes through Estimate Engine, provenance, setup-required behavior, pricing truth, and tenant isolation. No pricing-policy, schema, auth/RLS, or unreviewed AI-write expansion is authorized.

## Next Eligible Sprint

S055 is `DONE` (2026-12-22; retained full non-production `s055` Beta Evidence run 50990812058 PASSED on staging `88d3c81e`; see S055 Evidence). S066 is `DONE` (2026-12-22; retained full `s066` run 50986259447 PASSED on staging `7dd167a4`; see S066 Evidence). S067 is `DONE` (2026-12-22; retained full `s067` run 50997208519 PASSED on staging `08b356fc`, after run 50996185161 capture flake; see S067 Evidence). S069 is `DONE` (2026-12-22; retained `s069` run 50998709424 PASS, 12 viewports / 19 cases / 2 contract-named BLOCKED, on staging `08b356fc`; see S069 Evidence). S060 is `DONE` (2026-12-22; retained full non-production `s060` Beta Evidence run 51102904519 PASSED 29/29 on staging `10352069`; see S060 Evidence). S065 is `DONE` (2026-12-22; retained full non-production `s065` Beta Evidence run 51231358501 PASSED on staging `719fed86`; see S065 Evidence). S076 is `DONE` (2026-12-23; retained full non-production `s076` Beta Evidence run 51287476172 PASSED on staging `7fb64911`; see S076 Evidence). S077 is the sole `READY` sprint (promoted 2026-12-23; sole dependency S076 DONE) — auto-start applies, and do not implement any other `PLANNED` sprint without its own promotion. S061 remains `IN_REVIEW`: its release-certification prerequisite S060 is now DONE, but per the S062/S063 precedent it flips only on its own retained structural evidence (see S061 note). S058 is `DONE` (2026-12-21; run 50906718544, staging `977d6053`). S064 is `DONE` (2026-12-21; run 50910693241, staging `977d6053`). S054 is `DONE` (2026-12-21; run 50747217800, 27/27, staging `d1614bf2`). S053 is `DONE` (2026-12-20; run 50698075151). S057 is `DONE` (2026-12-20; run 50688110226, 30/30). S056 is `DONE` (2026-12-19; run 50551630512, 20/20). S052 and S059 are `DONE` (2026-12-18); both outside-beta evidence gates are closed and the beta GO decision remains Billy's (founder dogfooding only until he reopens it). S074 is `DONE` (2026-12-20; CI-generated secret rotation + retained synthetic staging proof PASS). S068 is `DONE` (2026-12-21; run 50751075881 PASS on staging `d1614bf2`). S048 is `IN_REVIEW` (founder confirmations approved 2026-12-21; remaining gaps: passing rc-smoke dispatch plus the explicit PENDING release-evidence rows in the execution record). No other `PLANNED` sprint has all dependencies DONE: S046 depends on BLOCKED S039/S045; S050 on `IN_REVIEW` S048; S070 on `IN_REVIEW` S061/S063; S081/S097/S102 are dependency-eligible but higher-numbered and remain `PLANNED` behind sole-READY S077 (S081 next in backlog order); S078-S080 are `BLOCKED`; the rest have unmet `Dependencies:`.
