# TradeOS Figma implementation ledger

## Desktop shell decision — 2027-01-01 (Billy)

Billy decided **Shell A — top bar + Athena rail** (1440 canonical, frames `378:440–443`) over Shell B, the left workspace rail shown in the 1360 frame `432:25161`. Shell B is **not canonical** (that frame is superseded/reference-only) and must not be built toward. **No layout rebuild is required:** live code already matches Shell A — `web/src/app/(app)/layout.tsx` renders `AppNav` above `<main>` in a column flex, `web/src/components/shared/app-nav.tsx` is the sticky top-bar header (`sticky top-0`), there is no left workspace rail, and the Athena rail renders as the builder's decision-support aside (`builder.tsx`, `aria-label="Estimate decision support"`, with `ContextualAthenaPanel`). This records the decision only; no Figma edit/publish and no code change accompany it. Signed-in pixel acceptance remains owed separately.

## Items cost columns checkpoint — 2026-10-17 UTC

Reconciled main `41a62cea99c7bc91eda45d805e4b0363b8906132`: #760 progressive entry is merged as `17c339cf`, production READY `dpl_3FnbfxKB3J1NhRS62ixSme7CLBNL`; #761 explicit line-edit cost is merged as `41a62cea`, production READY `dpl_12gVocD7WKCA9vwgSp89YKc4apwi`. These are exact-source deployments, not authenticated workflow certification. Older pending/blocked statements below are historical.

Branch `feat/estimate-items-cost-columns-20261017` reconciles canonical Desktop Items `378:441` (Estimates page `4:10`, high-fidelity context/screenshot inspected). Existing saved items lacked quantity/unit-cost/line-cost columns and visible editor labels. Shared desktop column tracks now align actual saved values; mobile keeps the compact quantity × unit-cost summary and 44px edit actions. Six editor fields have visible, associated labels. Internal costs are explicitly distinguished from customer pricing; saved lineCost is rendered directly, never recomputed. Existing PATCH, draft/permission gates, validation, pricing and snapshots are unchanged.

The missing-header regression failed on the base; all 16 isolated layout/edit/entry/stage browser cases now pass across 390/768/1024/1440. Headers align with cells, cost text matches the response, labels/keyboard Cancel work, mobile targets fit and no horizontal overflow occurs. Every mutation is intercepted; synthetic reads are clearly labeled. Desktop 1440/1024 and mobile 390 renders inspected. Local Web 506/506, lint/build, governance 151/151, docs 40/40, ownership/preflight and Playwright discovery pass. Current branch is unmerged/undeployed pending exact-head hosted checks/review. Authenticated nonproduction persistence and tenant denial remain unverified.

Canonical [Desktop Items 378:441](https://www.figma.com/design/xImUa9CYUjx3Cb3zTrkfnY?node-id=378-441), route `/projects/:id/estimates/:estimateId`, implementation `builder.tsx` / `EditableLineItem`, existing Estimate detail/PATCH dependencies. Item-selection status remains **PARTIALLY IMPLEMENTED**, locally browser-verified, unmerged/undeployed for this slice; PR pending. Scoped totals remain **5 PARTIALLY IMPLEMENTED; 1 IMPLEMENTED + UNVERIFIED; 0 IMPLEMENTED + VERIFIED** across six audited groups, not a complete Figma census. Next action: exact-head CI/review and governed merge, then exact-source deployment verification.

## Current line-edit checkpoint — 2026-10-17 UTC

Reconciled main `17c339cf` (#760), exact-source web production READY `dpl_3FnbfxKB3J1NhRS62ixSme7CLBNL`. Progressive item entry, independent catalog reads and custom Add presence validation are merged/deployed. New branch `fix/estimate-edit-explicit-cost-20261017` is **unmerged / undeployed / browser-verified locally** and restores explicit Unit cost in the existing line-edit UI. Canonical [Desktop Items 378:441](https://www.figma.com/design/xImUa9CYUjx3Cb3zTrkfnY?node-id=378-441), page `4:10`, plus the written unknown-cost and failure-recovery contract govern this bounded state repair.

Same route/builder and existing draft-only PATCH dependency. A blank field may not become zero; explicit 0 remains permitted. Twelve isolated browser cases pass at the four target widths, covering edit presence/payload/failure/Cancel plus entry and stage behavior. Every mutation is intercepted and reads are synthetic; no authenticated persistence claim. Local Web 506/506, lint/build, governance 151/151, docs 40/40 and preflight pass; 390/1440 edit/error renders inspected. Exact-head hosted checks, PR/merge and deployment remain pending for this branch. The item-selection group remains PARTIALLY IMPLEMENTED pending full visual and authenticated snapshot evidence.

Scoped totals remain **5 PARTIALLY IMPLEMENTED; 1 IMPLEMENTED + UNVERIFIED; 0 IMPLEMENTED + VERIFIED** across six audited groups. This is not a complete Figma census. Older branch/blocker statements below are historical and superseded by this checkpoint.


## Current Items entry checkpoint — 2026-10-17 UTC

Reconciled main `f9a93dc4` includes merged responsive stages #755 (`5469bfe2`), finalization focus #758 (`47eac405`), and evidence #756/#757. Earlier #751 was closed without merge and is historical. PR #760, branch `fix/estimate-items-progressive-entry-20261017`, is **unmerged / undeployed / locally verified**. Exact canonical [Desktop Items 378:441](https://www.figma.com/design/xImUa9CYUjx3Cb3zTrkfnY?node-id=378-441), Estimates page `4:10`, high-fidelity context and screenshot inspected again.

Explicit reviewed item selection group: same `/projects/:id/estimates/:estimateId`, builder `LineItemPicker`, existing Costbook/Assembly search and unit-cost preview, starter install and explicit Estimate Engine Add. Current branch makes saved rows accessible before opening entry forms, reuses the three approved add actions, filters catalog source kind and retains unfinished fields when closing. No backend/financial/auth/RLS or supplier change. Existing reviewed source-price gates remain. Eight executed isolated browser cases pass across 390/768/1024/1440 (entry and stage/save matrices); Web 506/506, lint/build, governance 151/151, docs 40/40 and preflight pass. Items screenshots inspected at 390/1440. All writes intercepted, catalog reads explicit synthetic fixtures. Review repair isolates selected-source requests/cache and verifies loading without a false empty state or unrelated assembly calls; authenticated persisted snapshot and full visual parity remain unverified. The same form now rejects missing custom cost instead of turning it into zero; explicit zero remains permitted by the existing contract. This group remains PARTIALLY IMPLEMENTED.

Scoped totals remain **5 PARTIALLY IMPLEMENTED; 1 IMPLEMENTED + UNVERIFIED; 0 IMPLEMENTED + VERIFIED** across six audited groups, not a complete Figma census. Historical checkpoints below do not override current merge/closed states. Next actions are in the current session handoff.


## Current responsive-stage checkpoint — 2026-10-16

Reconciled main `9769dacf` (#754), exact-source web production READY `dpl_CEbaBSEUmbp45yjcwbLCRA8sZdKZ`. Active branch `feat/estimate-responsive-stages-20261016` extends the landed mobile native step navigation to desktop. High-fidelity canonical contexts and screenshots inspected: Estimates `4:10`, [Desktop Scope 378:440](https://www.figma.com/design/xImUa9CYUjx3Cb3zTrkfnY?node-id=378-440), [Items 378:441](https://www.figma.com/design/xImUa9CYUjx3Cb3zTrkfnY?node-id=378-441), [Price 378:442](https://www.figma.com/design/xImUa9CYUjx3Cb3zTrkfnY?node-id=378-442), [Review 378:443](https://www.figma.com/design/xImUa9CYUjx3Cb3zTrkfnY?node-id=378-443), mobile tracker `381:801`.

Scope/Items/Price/Review share one responsive builder and existing APIs; desktop stage composition, retained inactive form state, dark Athena support rail and inline desktop actions are implemented locally. Current branch is **unmerged and undeployed**. Four executed synthetic-fixture browser cases pass at 390/768/1024/1440, covering keyboard, pending/failed scope save and retry, retained line/pricing edits across stages, resize continuity and overflow; sixteen stage screenshots retained locally. Web 506/506, lint, governance 149/149, docs 40/40 and preflight/ownership pass; production build passes. These fixtures prove frontend behavior, not authenticated persistence or tenant isolation. The route/files/dependencies in the audited table remain applicable. Persisted one-question clarification, unsupported pricing reconciliation gates, full visual parity and authenticated end-to-end evidence remain missing; each affected group stays PARTIALLY IMPLEMENTED. #751 remains separately review-blocked; #731 is closed without merge and must not be reopened automatically.

Scoped totals remain **5 PARTIALLY IMPLEMENTED; 1 IMPLEMENTED + UNVERIFIED; 0 IMPLEMENTED + VERIFIED**, across six audited groups. This is not a whole-file census or completion percentage. Current handoff owns the exact next five actions. Historical checkpoints below must not override this delivery state.

## Authority and checkpoint

This ledger extends `CORE_WORKFLOW_FIGMA_CODE_TRACEABILITY.md` and `PRODUCT_COMPLETION_EXECUTION_MAP.md`; it does not replace capability, lifecycle or sprint authority. Approved design source: [TradeOS master](https://www.figma.com/design/xImUa9CYUjx3Cb3zTrkfnY). Reconciled main: `be126ff9` (PR #748), 2026-10-16. Live metadata was read for cover, Estimates, Costbook, Components and Customer Portal; high-fidelity screenshots/context were read for Scope `432:25161` and Mobile Price `432:27891`.

The metadata top-level listing returns only two pages. This is a known incomplete listing path; use `FIGMA_PAGE_ENUMERATION_EVIDENCE_2026-10-02.md` and explicit page IDs. Do not delete/recreate pages. Canonical visuals, target states, certification material and superseded targets are distinct. Variants belong to their workflow, not separate feature counts.

Statuses: IMPLEMENTED + VERIFIED, IMPLEMENTED + UNVERIFIED, PARTIALLY IMPLEMENTED, READY TO IMPLEMENT, DESIGN INCOMPLETE, BLOCKED, SUPERSEDED. Merged, deployed and authenticated browser evidence are independent delivery fields. A row below represents a workflow/component group, not every frame. The full file census is incomplete; no whole-product completion claim or percentage is made.

## Audited implementation groups

Paths below are repository-relative. `builder` means `web/src/app/(app)/projects/[id]/estimates/[estimateId]/builder.tsx`.

| Group / purpose | Figma page and source | Route / implementation | Existing dependencies | Status / specific remaining gap | Responsive / next action |
| --- | --- | --- | --- | --- | --- |
| Scope capture and contextual review | Estimates `4:10`, [Scope 432:25161](https://www.figma.com/design/xImUa9CYUjx3Cb3zTrkfnY?node-id=432-25161) | `/projects/:id/estimates/:estimateId`; builder shared `EstimateScopeEditor`, `components/estimate-assist/contextual-athena-panel.tsx` | Project PATCH; estimate read; existing advisory review API | PARTIALLY IMPLEMENTED. Desktop scope editor now exists on active branch; full desktop stage composition and persisted one-question clarification remain incomplete. Clarification needs separate domain implementation. | Shared parent draft and labeled editor at desktop/mobile; save failure retains input; mobile progression awaits save. Next: authenticated save/reload/failure at all four widths. |
| Explicit reviewed item selection / assembly mapping | Estimates `4:10`, [mapping section 689:10919](https://www.figma.com/design/xImUa9CYUjx3Cb3zTrkfnY?node-id=689-10919); Components mapping `634:2192` | Same route; builder `LineItemPicker`, `StarterAssemblySetup`; `lib/estimate-catalog-review.ts` | Cost Item/Assembly read-only unit cost; starter install; Estimate Engine explicit Add | PARTIALLY IMPLEMENTED. Reviewed selection/preview/install/Add is merged in #746. Richer supplier/labor/optional-item variants must be reconciled against real capabilities before activation. | Existing desktop/mobile picker; no retained current-head browser evidence. Next: search/select/preview/cancel/Add and refresh persisted snapshot. |
| Price cost transparency | Estimates `4:10`, [Mobile Price 432:27891](https://www.figma.com/design/xImUa9CYUjx3Cb3zTrkfnY?node-id=432-27891) | Same route; builder `EstimateDirectCostBreakdown`, `PricingPanel`; `lib/estimate-direct-costs.ts` | Persisted Estimate lineCost/costType and server totals | PARTIALLY IMPLEMENTED. Branch adds saved cost-type breakdown; does not invent universal freshness, availability or discrepancy states. Full visual parity is unverified. | Same breakdown at desktop and mobile Price. Next: compare real saved categories/totals and keyboard controls at 390/768/1024/1440. |
| Review → finalized Estimate → proposal form | Estimates `4:10`, [Mobile Review 432:27999](https://www.figma.com/design/xImUa9CYUjx3Cb3zTrkfnY?node-id=432-27999) | Same route → `/projects/:id/proposals/new?estimateId=…`; builder and existing proposal form | Estimate finalize API, proposal creation action | PARTIALLY IMPLEMENTED. Branch labels costs/margin as internal and exposes failed-finalize retry; proposal remains separate. Full checklist and customer preview parity need reconciliation with proposal capabilities. | Mobile Review and desktop finalize errors implemented; no authenticated API/browser proof. Next: denied/failed finalize, persisted ready state and separate proposal draft creation. |
| Shared workflow components / state semantics | Components `4:4`, [reuse map 635:2376](https://www.figma.com/design/xImUa9CYUjx3Cb3zTrkfnY?node-id=635-2376), PricingProvenance `32:46` | `components/shared/app-nav.tsx`, `page-header.tsx`, `components/ui/feedback-state.tsx`, `components/costbook/pricing-provenance.tsx` | Existing auth/session and domain reads/mutations | PARTIALLY IMPLEMENTED. Existing owners must converge; no duplicate shell/component system. This branch reuses FeedbackState for uncertain delete acknowledgment. | Four-width visual/keyboard verification pending. Next: audit existing dock/sheets and shared-state rollout with real data. |
| Customer access confirmation / recovery | Customer Portal `4:16`, [confirm 205:35](https://www.figma.com/design/xImUa9CYUjx3Cb3zTrkfnY?node-id=205-35), `205:34`, `651:3762`, `651:3845` | `/customer-portal/access/confirm`, `/customer-portal/access-error`; existing public shell/access routes | HttpOnly pending token; same-origin explicit redemption POST; customer principal | IMPLEMENTED + UNVERIFIED. #742 merged; current authenticated browser/deployment evidence has not been collected here. Public proposal/payment expansion remains outside current capabilities. | Responsive implementation exists; retained current-head four-width and negative-session evidence pending. Next: verify exact deployed commit and confirmation/denial behavior. |

## Delivery and verification

Initial classification EXISTING_WORK_FOUND continued `fix/estimate-price-review-copperline-handoff-20261015` from `873dc2ae`. During verification that branch merged as PR #748 (`be126ff9`) and was deleted remotely. Follow-up classification NEW_WORK_REQUIRED: `fix/estimate-desktop-scope-recovery-20261016` starts at current main `be126ff9` and contains only the remaining scope editor, delete recovery and direct-cost display hardening. The merged Price/Review work is preserved. Open #731 (onboarding), #744 (instrumentation), #702 (Field contracts) and #700 (wages) are distinct. This is Sprint ID NONE and does not certify S053 or other numbered sprints.

- Price/Review additions: merged in #748, deployment/browser unverified here. Scope/shared delete recovery and cost helper hardening: local branch, not yet merged/deployed. PR/exact head and CI are recorded in the PR and subsequent handoff.
- Web tests: 500/500 pass. ESLint, TypeScript and Next.js build pass after the direct-cost helper addition.
- Root preflight and docs ownership pass; PR tests 149/149 and docs tests 40/40 pass. Final current-main follow-up rerun recorded in the PR. Strict premium static audit reports 141 existing findings across web, including the unchanged native Cost type select in the builder; no whole-app compliance claim.
- Pinned Chromium v1248 installation attempted: downloads return an invalid ZIP (end-of-central-directory signature missing). No browser screenshot or authenticated interaction result is claimed.
- No production configuration, secrets, database, RLS, authentication, supplier pricing or financial lifecycle change was performed.

Scoped counts: 5 PARTIALLY IMPLEMENTED; 1 IMPLEMENTED + UNVERIFIED; 0 IMPLEMENTED + VERIFIED. These six audited groups are not a complete census of approved designs. Other domains remain in the existing execution map until their source/code audit is completed; do not classify uninspected screens as missing or complete.

## Next five implementation actions

### Mobile Estimate stage navigation semantics — proposed 2026-10-16

The canonical four-stage Figma tracker is unchanged visually. An implementation gap existed: role="tablist" plus role="tab" implied complete ARIA tabs arrow-key/panel interactions that the application did not implement. The focused repair instead uses nav / ordered steps / native buttons, aria-current="step", a visible focus indicator and unchanged 44px targets. It retains the existing asynchronous scope-save gate and prevents failure from moving ahead. Source contract tests cover the semantics. The estimator workflow remains PARTIALLY IMPLEMENTED pending authenticated 390/768 keyboard and scope-save proof and 1024/1440 desktop verification.


1. Finish exact-head Web/root checks, PR review and governed merge of the existing estimator lane; verify the resulting main commit.
2. Retain authenticated scope save/failure, Costbook select/Add, Price and failed-finalize/proposal handoff evidence at 390/768/1024/1440 on an approved non-production tenant.
3. Continue existing onboarding PR #731 after reconciling its current head and review; do not create a duplicate quick-start.
4. Reconcile Today, CRM/Customer/Lead, Schedule and Field canonical frames against existing routes and real mutation contracts, then implement the smallest demonstrated gap.
5. Reconcile Copperline, portal, settings, shared components and signature motion; keep unsupported target actions inactive until their persistence/authorization contracts exist.


## Universal Create continuation — 2026-10-16

EXISTING_WORK_FOUND on `fix/universal-create-role-options` (`96515786`), reconciled to main `7a9d965a`. Existing shell/ControlDock mapping `635:2376` and `.stitch/DESIGN.md` remain the visual authority. This is a presentation repair preserving dock geometry and sheet behavior: creation links reflect the authenticated backend role and canonical permissions; missing role confirmation fails closed. The existing backend still authorizes every write. No new design variant, permission or unsupported feature is introduced. Current State and session handoff contain the exact allowed paths and next steps; PR records final-head tests and delivery. The shared-component group remains PARTIALLY IMPLEMENTED until rendered role/viewport evidence exists.


## Proposal price-basis continuation — 2026-10-16

The existing Review → proposal group remains PARTIALLY IMPLEMENTED. Related approved source: [canonical Estimate Review 287:240](https://www.figma.com/design/xImUa9CYUjx3Cb3zTrkfnY?node-id=287-240), Customer Portal page `4:16`, [Copperline Review Mobile 361:119](https://www.figma.com/design/xImUa9CYUjx3Cb3zTrkfnY?node-id=361-119). The latter contains scripted signature targets; this slice implements no new public action.

Route `/projects/:id/proposals/new?estimateId=…`; files `web/src/app/(app)/projects/[id]/proposals/new/form.tsx`, existing `web/src/app/actions/proposals.ts` and backend `app/modules/proposals/service.ts` (read, unchanged). Dependencies: existing finalized Estimate totals, project draft preview and proposal create API. Current source discrepancy: intake range displayed despite selected fixed-price Estimate. The local focused branch `fix/proposal-selected-estimate-price-20261016` now displays the selected saved total, cents and price basis using existing summary components and controlled selection; intake-only mode remains explicitly ranged.

Four executed isolated synthetic browser cases pass at 390/768/1024/1440: two totals, form identity, intake mode, no writes or overflow. Web 504 tests/lint/build/typecheck and docs/preflight pass. Not yet merged/deployed; authenticated creation, stored proposal price and final-head CI remain to verify in the focused PR. No financial policy changes or full Copperline parity claim. Next: merge only after current main/CI/reviews reconcile, then verify persisted proposal handoff on sanitized Preview.


## Current continuation checkpoint — 2026-10-16

- Reconciled main: `3811e583` (#752), selected finalized-Estimate price shown in staff proposal-new; production source READY `dpl_Dk3KsHe5djrEtwvuLZYUSAFpEbfn`. Authenticated persistence remains unverified.
- Estimate recovery #751, head `87038de0`, remains open and BLOCKED for delivery: all technical gates green and findings repaired, but normal GitHub merge returned 405 for CodeRabbit's stale changes-requested review. Re-review is rate-limited; no override/dismissal. Five isolated browser cases include breakpoint transfer. Preserve this PR.
- Additional Review → proposal gap reproduced: server validation reset contractor-entered form fields. Existing route `/projects/:id/proposals/new`, `form.tsx`, unchanged `actions/proposals.ts`; approved Review context `287:240` and `361:119`. Branch `fix/proposal-retain-failed-input-20261016` prevents native action reset and focuses real errors. Four executed synthetic-props browser cases use actual server validation twice, retain all edits/checkbox/selection, and test keyboard retry at 390/768/1024/1440. No backend create reached. PR #753 owns this fix, runtime revision `f85bcc19`; local Web 504/504, lint/build/typecheck, governance 149/149 and docs 40/40 pass. Merge/deployment and exact final-head hosted evidence must be reconciled from that PR before upgrading delivery status.
- Audited workflow table remains five PARTIALLY IMPLEMENTED and one IMPLEMENTED + UNVERIFIED; this is not a whole-file census. The blocked delivery above is tracked separately from functional implementation status. Next: retention checks/PR/normal merge, #751 legitimate review reconciliation, then authenticated stored Estimate → proposal evidence and mobile stage keyboard behavior.

### Foundation token and component drift — 2026-11-26

Compared GitHub main `65e691065379eac6bce3ea0bf31c38a0ca228b61` with the live
[Blueprint semantic grid](https://www.figma.com/design/xImUa9CYUjx3Cb3zTrkfnY?node-id=6-42),
[Carbon semantic grid](https://www.figma.com/design/xImUa9CYUjx3Cb3zTrkfnY?node-id=6-81),
and [Carbon environment swatches](https://www.figma.com/design/xImUa9CYUjx3Cb3zTrkfnY?node-id=6-24).
Figma values come from variable reads. Runtime values come from resolving the
actual `web/src/app/globals.css` theme blocks in Chromium and sampling sRGB.

| Theme | Shared CSS token | Chromium | Figma |
| --- | --- | --- | --- |
| Blueprint | `--secondary` | `#f2eeea` | `#eeece7` |
| Carbon | `--background` | `#15110d` | `#1b1d1f` |
| Carbon | `--foreground` | `#f0eeec` | `#f7f5f1` |
| Carbon | `--card` | `#1f1a15` | `#222426` |
| Carbon | `--secondary` | `#2b2520` | `#2d2f31` |
| Carbon | `--muted` | `#25211d` | `#292b2d` |
| Carbon | `--muted-foreground` | `#a9a39e` | `#b9b9b4` |
| Carbon | `--accent` | `#312920` | `#3b3029` |

Blueprint background, foreground, card, muted, muted foreground, accent,
accent foreground, border and primary matched the sampled Figma values.
Carbon primary and border matched. The semantic grids also match the
status fills and their foregrounds in both themes. The Foundations radius
values 4.8, 6.4, 8, 11.2, 14.4, 17.6 and 20.8 px match the CSS
ratios at a 16 px root. The sampled Figma modes did not establish a
direct target for the runtime focus ring, input border, or Carbon accent
foreground. Treat those as separate contrast and control-state checks.

| Direction | Figma and React evidence | Follow-up |
| --- | --- | --- |
| Figma and code | [Button 10:57](https://www.figma.com/design/xImUa9CYUjx3Cb3zTrkfnY?node-id=10-57) and [Textarea 175:17](https://www.figma.com/design/xImUa9CYUjx3Cb3zTrkfnY?node-id=175-17) return React snippets tied to their current source paths. | Record these as server-returned mappings. The connector reported no source version and this audit did not run the CLI parser or publish anything. |
| Figma and code | [StickyTaskAction 268:93](https://www.figma.com/design/xImUa9CYUjx3Cb3zTrkfnY?node-id=268-93) corresponds to `components/shared/sticky-task-action.tsx`. Returned snippets map its child Button. [ControlDock 268:83](https://www.figma.com/design/xImUa9CYUjx3Cb3zTrkfnY?node-id=268-83) corresponds to behavior in `components/shared/app-nav.tsx` and returns an empty mapping. | Verify wrapper extraction or a mapping separately from the child Button and existing AppNav behavior. |
| Figma to code gap | [RecordRow 14:5](https://www.figma.com/design/xImUa9CYUjx3Cb3zTrkfnY?node-id=14-5) and [JobActualComparison 519:14280](https://www.figma.com/design/xImUa9CYUjx3Cb3zTrkfnY?node-id=519-14280) have no verified same-contract shared React export in the inspected component inventory. | Inspect route-local implementations and live data before deciding whether either merits extraction. |
| Code to Figma gap | `Button` has `icon`, `icon-xs`, `icon-sm`, and `icon-lg` sizes outside the mapped text-button set. `components/ui/feedback-state.tsx` has a shared export with no same-contract component identified in the sampled Components and States pages. | Verify a design target before mapping icon-only controls or the shared recovery-state component. |

The next implementation slice is Blueprint secondary and Carbon surface and
text alignment. Verify actual foreground/background pairs, borders, focus
visibility, and existing disabled and hover states in both themes before a
global palette change. Then pin the verified values in `globals-tokens.test.ts`
and check representative controls at 390, 768, 1024 and 1440 px. This audit
records the proposed changes for review while a parallel lane has an open
change to the required frontend owner document `docs/CURRENT_STATE.md`.
