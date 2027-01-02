---
status: current
owner: platform
last_verified: 2026-12-31
source_of_truth: true
related_code:
  - app/modules/auth
  - app/modules/billing
  - app/backend/controllers/auth.controller.ts
  - app/backend/controllers/adminDashboard.controller.ts
  - app/backend/server.ts
  - app/domain/contracts.ts
  - app/prisma/schema.prisma
  - app/prisma/migrations/20260912044500_add_stripe_billing
  - app/prisma/migrations/20260831214500_add_costbook_code_trgm_indexes
  - app/prisma/migrations/20260908120000_add_active_job_assignment_lookup
  - app/prisma/migrations/20261007031500_add_supplier_refresh_token_vault
  - app/backend/routes
  - app/modules/payments
  - app/modules/costbook
  - app/modules/costbook/codes
  - app/backend/controllers/costbookCodesPermitTasks.controller.ts
  - app/backend/controllers/costbookCodesFeeReviews.controller.ts
  - app/prisma/migrations/20261110000000_add_codes_permit_tasks_fee_reviews
  - web/src/app/(app)/costbook/codes/permits
  - web/src/lib/costbook-permits.ts
  - web/src/lib/costbook-permits-api.ts
  - app/modules/cost-database
  - app/modules/assemblies-database
  - app/modules/estimate-engine
  - app/modules/supplier-integration
  - app/modules/athena-kernel
  - app/modules/athena-tools
  - app/modules/athena-eval
  - app/modules/ai-estimate-assist
  - app/modules/athena-tools/costbook
  - app/modules/athena-events
  - app/modules/athena-observability
  - app/modules/athena-action-engine
  - app/modules/athena-mobile
  - app/modules/knowledge-runtime
  - app/modules/knowledge-runtime/documentSearch.ts
  - app/modules/knowledge-runtime/documentImporter.ts
  - app/modules/knowledge-runtime/documentFixtures.ts
  - app/prisma/migrations/20261204120000_add_knowledge_document_passage
  - web/src/app/(app)/costbook/references
  - web/src/lib/costbook-documents.ts
  - web/src/app
  - web/src/app/(app)/dashboard
  - web/src/app/(app)/settings/billing
  - web/src/components/dashboard
  - web/src/app/(app)/costbook
  - web/src/app/(app)/dispatch
  - web/src/app/(app)/team-time
  - web/src/app/(app)/customers
  - web/src/app/(app)/projects
  - web/src/app/customer-portal
  - web/src/app/api/proxy/[...path]/route.ts
  - web/src/app/api/project-files/[projectId]/[fileId]/route.ts
  - web/src/proxy.ts
  - web/src/lib/billing-api.ts
  - web/src/lib/supabase/proxy.ts
  - web/src/lib/team-time-api.ts
  - web/src/lib/team-time-config.ts
  - web/src/lib/team-time-route.ts
  - web/src/lib/team-time-model.ts
  - web/src/components/team-time/use-team-time-workspace.ts
  - web/src/components/team-time
  - web/src/app/api/team-time
  - web/src/lib/api.ts
  - web/src/lib/api-response.ts
  - web/src/lib/estimate-price-readiness.ts
  - web/src/lib/clientApi.ts
  - web/src/lib/customer-portal-session.ts
  - web/src/lib/json-response.ts
  - web/src/lib/proxy-origin.ts
  - app/modules/expenses
  - app/modules/proposals
  - app/backend/controllers/proposals.controller.ts
  - app/backend/routes/proposals.routes.ts
  - app/prisma/migrations/20261123090000_add_proposal_selections_allowances
  - web/src/components/proposals/proposal-selections-allowances.tsx
  - web/src/components/proposals/proposal-selections-allowances-readonly.tsx
  - web/src/components/proposals/clear-proposal-attempt-key.tsx
  - web/src/components/proposals/proposal-lifecycle-panel.tsx
  - web/src/app/(app)/projects/[id]/proposals/[proposalId]/page.tsx
  - web/src/components/projects/proposal-status-check-card.tsx
  - web/src/components/projects/proposal-status-check-return-form.tsx
  - web/src/lib/proposal-status-check.ts
  - web/src/app/actions/proposals.ts
  - app/backend/controllers/expenses.controller.ts
  - app/backend/routes/expenses.routes.ts
  - app/prisma/migrations/20261102020000_add_job_expenses
  - web/src/components/field/job-expense-section.tsx
  - web/src/components/field/job-expense-form.tsx
  - web/src/app/actions/job-expenses.ts
  - web/src/lib/job-expenses.ts
  - web/src/lib/proxy-cache.ts
  - web/src/lib/cached-org-reads.ts
  - .github/workflows/verify-repository.yml
---

## Athena model-aware Gemini spend estimator — draft PR #1848 (2027-01-02)

Implemented on branch `feat/athena-model-aware-spend-jan2` (draft, not
merged, production untouched): new
`app/modules/athena-kernel/geminiPricing.ts` prices estimated Gemini
spend by configured model name instead of the previously hardcoded
Flash-Lite rates, which undercounted the daily cap roughly 3–5x when
`ATHENA_GEMINI_MODEL` was overridden to a pricier or silently-routed
model. Jan 1, 2027 paid-tier standard rates (USD per 1M input/output
tokens): `gemini-3.5-flash-lite` $0.30/$2.50; `gemini-3.5-flash`
$1.50/$7.50 billed as `gemini-3.6-flash`; `gemini-3.6-flash` and
`gemini-3.8-flash` $1.50/$7.50; `gemini-3.7-flash` $1.50/$7.50 billed
as `gemini-3.8-flash`; `gemini-3-flash-preview` $0.50/$3.00. Unknown
models fail closed at $15/$75 (10x the highest known tier, a guard
bound, not a price claim) so an unpriced override exhausts the cap
quickly; missing usage still yields `undefined`. Wired into the kernel
provider, web-research grounding, and material-intake extraction; the
legacy lite-rate constants remain for existing imports. No model,
config, cap, endpoint, or permission change; `estimatedUsd` remains a
telemetry estimate, never the bill. Confirming the deployed
`ATHENA_GEMINI_MODEL` name (names only) remains a follow-up.

## Audit remainder UX-2/OPS-2/DOC-1/ARCH-1 (2027-01-01)

- **UX-2:** knowledge freshness aggregates now apply the same
  passage-level overrides as citation labels (undated plumbing and
  electrical-transition = unverified; superseded plumbing = stale),
  constants imported from `documentSearch.ts`; agreement test pins
  SQL predicates to `freshnessForPassage` fixtures.
- **Knowledge search re-check collapse (2027-01-02, PR #1842):**
  Identical-text revisions of one passage in one scope collapse to one search result; historical search (`includeHistorical` with an earlier `asOf`) prefers the bounded superseded predecessor that covered the requested date, while default search keeps the current revision (PR #1842). The offline freshness report likewise gates its headline
  clock on registered (approval-eligible) batches; excluded
  re-check manifests are reported as pending approval separately
  and never mask stale counts before approval.
- **OPS-2:** `GET /staging-attestation` (API) attests staging serving
  revision, database readiness + staging project ref, and redacted
  flag verdicts (names/verdicts only). Fail-closed 404 outside
  staging and in production; 503 on non-staging DB ref, unknown
  revision, or not-ready database. Require it for Render release
  evidence instead of web `/` 200.
- **ARCH-1:** `COSTBOOK_GOVERNED_SKU_MATCHING_ENABLED` (S083) and
  `ATHENA_GOVERNED_ESTIMATE_ACTIONS_ENABLED` (S086) are
  **scaffolding-unwired**: no runtime caller exists, flipping either
  flag enables no user journey, and both are excluded from
  enablement until a caller is wired and staging-proven. Attestation
  reports them as `scaffolding-unwired` regardless of env value.
- **DOC-1:** Prisma 7 record corrected below (merged + staging
  serving, production proof at Vercel restore); team-time README
  deployment claim corrected; obsolete backlog READY/PLANNED chain
  instructions marked superseded. Merge SHA, deployment identity,
  and retained proof are recorded separately from here on.

## Unpriced Costbook items cannot save at $0 — DATA-1 (2027-01-01)

Audit DATA-1 confirmed and fixed: a Cost Item with no priced component
(including subcontractor-only — a subcontractor link carries no rate)
previously resolved to $0 and could be saved as a $0 estimate/change-order
line, with no price date carried into the line. `getUnitCost` /
`getAssemblyUnitCost` now report `priced` (an explicitly recorded $0
material/labor/equipment component is priced; nothing contributing is
unpriced) plus D1/D2 `priceFreshness`/`priceAsOf`. Estimate and
change-order catalog adds refuse unpriced sources server-side with a
clear error (all estimate add paths funnel through
`EstimateEngineService.addLineItem`); the builder preview shows the
unpriced warning and stale/unverified label with price date, and Add is
gated on priced. Catalog-backed estimate lines persist
`pricing_snapshot_json` (additive migration
`20270101040000_add_estimate_line_pricing_snapshot`, manifest 137) so the
freshness label survives later Costbook refreshes. Staging migration
first under standing governance; production only with Billy's
production-environment approval. Signed-in staging proof owed after
promotion.

## Desktop shell decision — 2027-01-01 (Billy)

Billy decided **Shell A — top bar + Athena rail** (1440 canonical, frames `378:440–443`) over Shell B, the left workspace rail shown in the 1360 frame `432:25161`. Shell B is **not canonical** (that frame is superseded/reference-only) and must not be built toward. **No layout rebuild is required:** live code already matches Shell A — `web/src/app/(app)/layout.tsx` renders `AppNav` above `<main>` in a column flex, `web/src/components/shared/app-nav.tsx` is the sticky top-bar header (`sticky top-0`), there is no left workspace rail, and the Athena rail renders as the builder's decision-support aside (`builder.tsx`, `aria-label="Estimate decision support"`, with `ContextualAthenaPanel`). This records the decision only; no Figma edit/publish and no code change accompany it. Signed-in pixel acceptance remains owed separately.

## Estimate builder materials panel placement (2026-12-31)

The duplicate "Customer materials checklist" panel that the estimate
builder page rendered above the builder is removed; the checklist
renders only inside the builder Items and Review stages, below the
stage navigation. This fixes the Dec 31 stage-check defect (stage
track pushed y192 to y511 at 1440, stage hidden on load at 390).
Presentation only; shell layout unchanged, feature/data preserved.
Fresh signed-in capture owed in the pixel sitting.

## Founder decisions S090/S091/S100 recorded (2026-12-31)

Billy adopted Forge's recommendations: S091 cohort is
founder-dogfooding only (Mike Lockler first when Billy reopens outside
proof, note to Mike unsent; S091 stays `BLOCKED` — recording is not
completion); S090 Stripe certification is sandbox-only with livemode
OFF until after an S100 GO and a separate pricing decision (S090 stays
`BLOCKED` on sandbox configuration/evidence and S079); S100 GO /
CONDITIONAL GO / NO-GO criteria are adopted as recorded in
`docs/SPRINT_BACKLOG.md` (restore within RPO ≤24h/RTO ≤4h + PITR before
outside contractors, migration certification, secrets closure, billing
sandbox, S099 rehearsal with no unresolved P0, release SHA = deployed
SHA on user pages; sprint count is not a criterion; S100 stays
`PLANNED` behind S099). Nothing enabled, sent, charged, or marked DONE
by these decisions; production untouched.

## Component adoption — RecordRow, WorkspaceHeader, Skeleton (2026-12-31)

Presentation-only adoption of the safest unused Dec 29–30 named
components: `Skeleton` replaces hand-rolled `animate-pulse` divs in
`DocumentDetailSkeleton` and `CustomerPortalSkeleton` (composed
skeletons keep `role="status"` and their labels); `RecordRow` replaces
`ListRowLink` on the projects list, customer detail, and
recent-documents card (linked rows delegate verbatim, rendering
unchanged); `WorkspaceHeader` replaces `PageHeader` on the projects
list (no eyebrow/status yet). No behavior, flag, or gate change.
ScopeComposer, SupplierPriceRow, JobActualComparison, the field trio,
ControlDock, RadioGroup, and FreshnessIndicator remain unadopted
behind their existing gates/decisions. Route `loading.tsx` pulse divs
still hand-roll and can migrate opportunistically.

## Sprint evidence gates removed — merged = DONE (2026-12-30)

Billy (2026-12-30 13:42 EST) removed sprint evidence/certification
gates as DONE/sequencing blockers: merged implementation = DONE,
certification post-hoc. S048, S061, S062, S063, S094, S102, and S103
are DONE on merged evidence (post-hoc certification owed per sprint
in `docs/SPRINT_BACKLOG.md`); S097 DONE via PR #1621 merged
`a34fc901b`, S050/S070/S095 DONE on merged evidence. No numbered sprint is `READY` — remaining PLANNED sprints wait on BLOCKED dependencies. This supersedes the
"S094 merged but not DONE / S097 gated / S048 not DONE" claims in the
dated sections below. Hard gates, merge bar, budgets, and
DONE ≠ enabled are unchanged; nothing was enabled, sent, or spent by
this reconciliation.
## Copperline pixel D5/D7/D9 — merged via integration batch (2026-12-30)

Billy accepted Forge pixel recommendations D1–D12 Dec 30. This lane implements D5 (Selections estimator email orphan: estimator block keep-together + measured paragraph reserve; doc 06 re-capture is now 2 pages, email on page 2), D7 (small document-type label on cover pages), and D9 (contract stage line "Created → Pending signature → Signed" dropped). Merged via the Dec 30 integration batch (#1779 + #1777) after Billy accepted D1–D12; nothing enabled or sent. Canonizing the Copperline family (D4) and Figma publish remain Billy's calls.

D10 estimator hybrid remainder (2026-12-31): Settings → Brand & Documents now edits the estimator default (name/mobile/email) via the existing admin-gated partial PATCH; blank name = no Estimator block. Verified already on main: Settings backend fields, brand-default resolution, proposal send freeze, contract snapshot freeze, and renderer override/frozen inputs. Per-proposal override persistence landed Dec 31, 2026 (tri-state `estimator_override_json`, review-form edit surface, freeze at send; migration apply + signed-in staging proof owed). Still owed: invoice freeze-at-issue (invoice has no snapshot column — gated migration) and portal estimator display. Nothing enabled or sent by this slice.

## Invoice integrity fixes — DATA-2/DATA-3/FLOW-1 (2027-01-01)

Manual invoice lines normalize to cents once (progress-residual totals preserved) and the header is the exact persisted line sum; draft edit/send/mark-paid run under the project billing lock + invoice row lock with conditional status writes and the send email built from locked data; all invoice writes commit before the HTTP response. Verified claims from the Jan 1 audit; synthetic tests only, no schema/flag/production change. Detail: `docs/modules/invoices-and-payments.md`.

## Prisma 7 migration — merged, serving staging (2027-01-01; supersedes held-draft record)

**Current record (DOC-1 correction, 2027-01-01):** merge SHA
`143f12c82` (PR #1773, undrafted and merged 2027-01-01 after Billy's
"If proof passes, undraft and merge it"); deployment identity:
Render staging promoted onto merged main and verified live 200;
retained proof: displacement run (root/login 200, synthetic auth
401s through Prisma 7 adapter + pooler, no pool/SSL/prepared-
statement errors). Signed-in smoke remains Billy's step; production
first Prisma 7 runtime is the Vercel restore deploy (~2027-01-23).
The held-draft description below is the superseded Dec 30 record,
kept for the adapter contract details.

Prisma 6.19.3 → 7.10.1 (`prisma`, `@prisma/client`, `@prisma/adapter-pg`
move together) was prepared on a held draft PR: `prisma-client`
generator (CJS, output `app/generated/prisma`, gitignored, regenerated by
postinstall), datasource URL in `app/prisma.config.ts` (reads
`DATABASE_URL`, preserving the deploy-migrations admin-URL override), and
every client built through `app/db/createPrismaClient.ts`, whose pg
adapter pool is `max: 1` with 5 s connect / 300 s idle timeouts — Prisma 7
ignores `connection_limit`, so the adapter is the only thing preserving
the seven single-connection pools. No schema models, migrations, RLS
policies, flags, or data change. (Superseded gating record: merge
was gated on CI, Render-staging proof, and a parent-batch decision —
all satisfied 2027-01-01, see current record above; production
runtime proof remains impossible until Vercel serving returns.)

## CRM in-card pipeline actions — dark slice on branch, not enabled (2026-12-30)

Figma 653:2362/653:2500 TARGET implemented dark behind
`CRM_PIPELINE_CARD_ACTIONS_ENABLED` (default OFF, production-fenced):
pipeline cards preview then commit the real lifecycle action (qualify,
status transitions, estimate create, follow-up task; Site Visit and
proposal are links) through existing `crm.write` endpoints. No CRM
stage stored, nothing sent, no money moved. Flag off = current pipeline
unchanged. Staging proof, pixel acceptance, and Billy's enablement word
remain owed before any enablement.
## Athena electrical transition-verify labelling (2026-12-30)

Billy decision 2026-12-30: transition-verify — the 2009 Indiana
Electrical Code governs until 2027-05-17 (IDHS date); the Register
lists 675 IAC 17-1.9 effective 2026-11-22 and the transition is
unconfirmed. New-edition electrical passages (effectiveFrom on/after
2026-11-22) are labelled unverified with the transition label in
`documentSearch.ts` until 2027-05-17, never "Current" as governing
law; Athena claims from them are unverified, never verified.
Source dates untouched,
nothing marked fresh or published; normal freshness applies
on/after 2027-05-17.

Governing-edition evidence (2027-01-01, data audit lane K): IDHS
re-verified — 675 IAC 17-1.8 (2009 edition) Currently in Effect,
17-1.9 effective 2027-05-17; LSA #26-128 plumbing amendment filed
2026-10-28, effective 2026-11-27. Link-only metadata manifest
`knowledge-manifests/indiana-governing/` (3 documents / 5 passages,
excluded from batch-all, staging-only; production publish pending
Billy batched approval) makes the governing edition citable as
Current before cutover and stale on/after it, and the plumbing
amendment citable as Current; no code text reproduced. Runtime
labels + stats SQL mirror in `documentSearch.ts`/`documentStats.ts`
with cutover tests both sides. Nothing published by this change.

Indiana recollection lane B (2027-01-02, PR #1843): recollected
plumbing 675 IAC 16-1.4-3/-7 (LSA #26-128, original applicability
scope so publish supersedes) plus 381 verify-only documents whose
2027-01-01 edition-level IDHS re-verification advances
`sourceCheckedAt` through the importer's new re-verification path
(same revision/passage ids, byte-identical content, check date
advanced in place; changed content still conflicts). The 55
documents under 675 IAC 17-1.9 are not verify-only — no re-check
basis, dates not advanced. Manifests in
`knowledge-manifests/indiana-recollect/` (383 docs / 397 passages,
registry-excluded, staging-only); Billy act-2 approved merge +
staging import, production publish NOT approved. Freshness report
excludes registry-excluded batches from approved-corpus totals.

## Dark-gate clearance fixes (2026-12-29, rebased 2026-12-30)

A1/A2 messaging portal scope, B1 dispute RLS, C1 discount clamp, D1
formula units, E1 corpus-failure fixes are in PR #1756
with migration `20261229210000_dark_gate_messaging_portal_scope`
(manifest regenerated, 132). Not enabled; flags OFF, nothing sent.
Enablement remains gated on staging proof at the promoted SHA and
Billy's enablement word per feature.

## Canonical fonts loaded via next/font — implemented on branch, draft held PR #1761 (2026-12-29)

Branch `figma-gap-fix-dec29` (draft PR #1761, `status:do-not-merge`)
closes the Dec 29 Figma gap lane C typography gap: Space Grotesk
(headings), Inter (UI), and IBM Plex Mono (money/IDs) were named in
`globals.css` stacks but never loaded, so most viewers got system
fallbacks. `web/src/app/fonts.ts` loads them with `next/font/google`
(latin, `display: swap`; variable Inter/Space Grotesk preloaded,
mono 400/500/600 not preloaded), the root layout exposes
`--font-*-loaded` variables, and the existing stacks prepend them.
All three families are OFL 1.1; files are self-hosted at build time
(no runtime Google request, CSP `font-src 'self'` unchanged) at the
cost of one build-time Google Fonts fetch — reversing the previous
deliberate no-build-dependency stance, recorded in `fonts.ts` for
Billy's call. Dock label investigated in the same lane and NOT
renamed to Figma's "Dispatch": "Schedule" is the Dec 27 one-name
decision (#1672); the Figma dock frames are stale canon, and the
three living docs still instructing "Dispatch" now say Schedule.
Not merged, not deployed; staging pixel-accept owed before merge.

## Portal link display absolute origin (2026-12-29)

Issued customer-portal links now display absolute with the public
origin (`resolvePublicRedirectOrigin`, fail-closed when unconfigured)
instead of a relative `/customer-portal/access?token=…` path. Prisma
guard #1755 merged holding prisma below 7; #1719 closed. Flags OFF,
nothing sent.

## Portal link sealing 503 + login redirect origin (2026-12-29)

Render staging portal-link creation failed closed with an opaque 500
because `EMAIL_OUTBOX_SEALING_KEY` is absent there (S074: agents never
generate/place that key; Billy places it). `EmailOutboxSealingError`
now maps to an actionable 503 naming the missing configuration, and
the web auth proxy builds login redirects on the public origin
(relative fallback, never localhost). Flags OFF, nothing sent.

## Dec 29 state — merge trains complete, Render staging live, queue 2 held (2026-12-29)

This section supersedes the branch-status claims in the dated sections
below it. Most slices described below as "on branch", "draft PR",
"held", or "not merged" merged to `main` in the Dec 28–29 trains;
`main` is `5d17f3c64` (#1740, merged 2026-12-29). The dated sections
remain the record of how each slice was built, not current merge
status. Merging enabled nothing: dark slices stay dark (flags OFF),
nothing was sent, and production was not touched by the trains.

**Trains landed (Dec 28–29):** integration batch 1 #1727
(`cdf59d862`), batch 2 #1728 (`208cafe45`), Train C-M1 migrations
#1729 (`7a20b97fb`), Train C batch 3 Copperline/518 #1730
(`e1aff6b20`), batch 4 #1731 (`cbdeeebf9`), Train C-M2 migrations
#1732 (`63dbee23d`), batch 5 docs/fixall #1733 (`a4930ed4f`), sprint
status reconciliation #1734 (`af574ebd8`), batch 6 fixall/nav #1735
(`708032a5a`), batch 7 spine #1736 (`c6701ce3e`), C-M3 migrations
#1737 (`1e583724a`), C-M4 enable stack #1738 (`ce99f7d90`, carrying
#1631 dark), batch 8 Site Visit/Athena/web #1739 (`7e415b11c`), and
batch 9 remainder #1740 (`5d17f3c64`, including the Render config),
plus Dec 28 residue merges #1666, #1676, #1685, #1692, #1697, and
#1709. The queue went 103 → 2 open. Billy's Dec 28 undraft-all +
merge-trains authorization was scoped to that queue and does not
generalize to future non-READY merges, production enablement, or
sends. The enable stack's 5 migrations are staging-proven and
production-approved/applied (no production migration click remains
for that stack); the features stay flag-OFF pending their own staging
proof and Billy's enablement word.

**Queue: 2 open PRs, both held.** #1621 (S097 customer-portal beta
evidence, draft, `status:do-not-merge` +
`pr-commander:needs-founder`, gated on S094 DONE) and #1719 (Prisma
6.19.3 → 8.0.1, `status:do-not-merge` +
`pr-commander:needs-founder`; Prisma 8 removes `prisma generate`, so
it needs a dedicated lane). #1711 (Heroku) and #1712 (Render branch
PR) closed superseded. Issues #927/#1664 closed; 9 remain open (518,
719, 735, 910, 1425, 1479, 1486, 1531, 1610).

**Serving:** Vercel production + staging remain paused (402
`DEPLOYMENT_DISABLED`, fair-use Fluid Active CPU pause ending
2027-01-23; Billy Dec 25 chose stay-local over paid options — do not
re-pitch). Production is behind `main` (drift #1531) and untouched
until Vercel returns. Render free staging is live
(`https://tradeos-staging-ja6g.onrender.com`, live 200 at `c7c363808`
verified 2026-12-29, behind `main` — re-verify the serving SHA before
claiming Render serves `main`); signed-in synthetic mutation proof
passed there, Athena fails closed (no Gemini key), and Render
pixel-accepts (Site Visit, Athena operator, Settings/Costbook,
Today/nav) are still owed. The Render section below ("not merged to
main") is superseded: the Render config is on `main` via batch 9.

**Not DONE / still gated:** S094 merged but not DONE (retained
evidence narrow-failed rendered Today; budgets unchanged; rerun at
Vercel restore, not on Render free-tier CPU), so S097 stays gated;
S048 not DONE (founder PENDING rows). Beta posture unchanged: founder
dogfooding only. Dec 29 late-bot audit of the merged batches found
~43 unaddressed findings (8 P1/Major): Tier 1 items 3–7 affect the
Render staging surface now (expenses `orgId` filter, payment
idempotency, CRM cap, Site Visit capture reset, portal redemption
redirect), and Tier 1 items 1, 2, 8 gate dark enablement
(project-messaging scoping/RLS, `payment_disputes` live RLS
coverage). Dark features do not enable until their gates clear,
staging proof passes, and Billy gives the enablement word.

## Tier 2 batch A late-bot follow-ups — implemented on branch, draft held (2026-12-29)

Branch `fix/tier2-a-dec29` (held draft, not merged/deployed/enabled) fixes
seven late-bot P2s from integration batches #1727/#1728/#1736: Needs You
field issues now map the Today loader's actual attention labels
(Jobs/Tasks/Job tasks/Schedule, conflicts distinguished); customer-portal
rate-limit identity keying is route-aware (redeem=body token, staff
access-token routes=bearer, portal pay=portal session header; irrelevant
rotating headers cannot mint buckets); proposal lifecycle transitions
accept optional `expectedUpdatedAt` and the staff editor reconciles the
post-transition revision; the schema-drift guard parses multi-action
`ALTER TABLE` column drops; deletion audit events record for
already-validated hard-deleted tasks/warranties; costbook research deep
links fetch the requested candidate by ID instead of falling back to the
first page row; and Brand Studio programmatic navigation is guarded
pre-dispatch (command palette/guided tour ask `lib/navigation-guard.ts`)
because history interception cannot cancel a Next router transition.
## Auth confirm public-origin redirect — draft held (2026-12-29)

Branch `fix/auth-confirm-origin-dec29` (draft, held
`status:do-not-merge`, not merged or deployed) fixes the sibling of the
Tier 1 portal-redemption redirect (#1743, on `main` via #1747):
`GET /auth/confirm` built both its success redirect and its
`invalid-link` redirect from `request.url`, which behind Render's edge
is `https://localhost:<port>`, sending password-recovery users to their
own machine. The route now resolves the redirect target through
`resolvePublicRedirectOrigin` (`web/src/lib/proxy-origin.ts`) — configured
`APP_BASE_URL`/`NEXT_PUBLIC_APP_URL` first (HTTPS in production), then the
edge-forwarded origin under `TRUST_PROXY` only, then a public request
origin — and fails closed with a 500 before the single-use recovery
code/token is consumed when no trusted public origin exists. Recovery
identity verification, the `tradeos-recovery` marker cookie, and the
`/reset-password` allowlist are unchanged; no flag, no send, no schema
change. Regression coverage in
`web/src/app/auth/confirm/route.test.ts` (APP_BASE_URL, trusted forwarded,
invalid-link, fail-closed-without-consuming, local-dev).

## Project-detail payload narrowing + tenant-index declarations — draft PR #1666 (2026-12-27)

Draft PR #1666 (`prep/quality-remainder-dec27`, held
`status:do-not-merge`, not merged or deployed) narrows the project-detail
endpoint (`GET /api/v1/projects/:id`): its proposal rows no longer fetch
`signatureDataUrl`, the reported signer IP/user-agent, or
`idempotencyHash`, and its contract rows no longer fetch
`signatureDataUrl`, the reported signer IP/user-agent, `termsText`, or
`snapshotJson`. The omitted keys are restored as `null` in the response
so the payload shape is unchanged; the stored values remain available
from the proposal/contract detail endpoints. On the web side,
`getProject` therefore types its contracts as `ProjectDetailContract`
(`termsText: string | null`, always null on this route) while
full-contract endpoints keep `Contract` (`termsText: string`). The same
PR declares four pre-existing tenant indexes in `app/prisma/schema.prisma`
— `idx_suppliers_org` (Supplier), `idx_subcontractors_org`
(Subcontractor), `idx_customers_org` and `idx_customers_org_deleted`
(Customer) — matching migrations `20260623180000_enable_org_rls` and
`20260624090000_add_customer_deleted_at`, so a future migrate diff does
not propose dropping them. No new migration; the indexes already exist.
## Strict Zod money routers — implemented on branch, draft held (2026-12-28)

Branch `audit/strict-zod-money-dec27` (whole-app audit Dec 27, lane 03
finding 3 + lane 06 F8/F14) makes money-router request schemas strict:
invoices, recorded payments, proposals/allowances, estimates, change
orders, contracts, portal proposal/contract responses, and job
expenses reject unknown keys, coerced/string money, fractional cents,
and negative prices with 400; invoice `lineTotal` is accepted and
verified so manual progress lines foot. Draft held
`status:do-not-merge` while serving is paused; not merged, not
deployed, no behavior change for valid first-party payloads.
## Athena chat rate limit — implemented on branch, dark, not enabled (2026-12-27)

Branch `feat/athena-chat-ratelimit-dec27` adds a per-user (`orgId:userId`)
rate limiter on `POST /api/v1/athena/chat`, inert unless
`ATHENA_CHAT_RATE_LIMIT_ENABLED` is exactly `"true"` (default budget
30 requests / 5 minutes, env-overridable). It reduces per-user request
rate against the Gemini spend surface (per-instance counts, so it is
a rate reducer, not a spend guarantee); the $1/day spend cap itself
is unchanged, and the
spend-reservation design remains a follow-up after the #1631 enable
stack. Per-instance memory store, same accepted limitation as the
other limiters. Not enabled in any environment; enablement is a
separate founder word.
## CSP nonce policy — implemented on branch, dark, not enabled (2026-12-25)

Branch `csp/nonce-report-only-dec25` (stacked on the sec-audit lane's
baseline security headers) carries the deferred full Content-Security-Policy:
per-request nonce + `strict-dynamic` script-src minted in `web/src/proxy.ts`,
policy built in `web/src/lib/csp.ts`, theme-init script nonced in the root
layout, violations posted to `/api/csp-report` (sanitized log line, no
storage). Gated by server-only `TRADEOS_CSP_MODE` — unset/`off` is dark and
the default everywhere; `report-only` and `enforce` are staging-proof steps,
not enabled in any environment. Enabling a mode forces dynamic rendering and
requires a redeploy (see `docs/architecture/CSP_NONCE_ROLLOUT.md`). Merging
the dark slice enables nothing.
## Dead route cleanup — implemented on branch, not merged (2026-12-27)

Branch `route-cleanup-dec27` deletes the two verified-unmounted legacy
routers: `customersRouter` in `app/backend/routes/projects.routes.ts`
(the mounted `/api/v1/customers` surface is the CRM router in
`crm.routes.ts`) and the `jobsRouter` notes pair in
`app/backend/routes/crm.routes.ts` (mounted job notes live in
`jobs.routes.ts`), plus their dead controllers/schemas and the two
UUID-sweep test mounts/cases that covered only the dead routers. No
mounted route, contract, permission, or runtime behavior changes.
Draft PR with `status:do-not-merge`; not merged or deployed while
serving is paused.
## Backend deletions — held draft PR #1708 (2026-12-27)

Branch `audit/backend-deletions-dec27` (draft, `status:do-not-merge`)
deletes 65 caller-less endpoints — 44 duplicate database CRUD endpoints
(legacy labor-rates/materials/suppliers/equipment stacks, cost-database
CRUD, assemblies-alias duplicates) and 21 intelligence endpoints
(notifications/attachments/comments/tags/tag-assignments/saved-views/
feature-flags) — plus the orphan quickbooks and trainingless-estimate-demo
modules. Zero callers verified across web, api, tests, and all 92 open
draft PRs; every endpoint with a caller is kept. Not merged, not deployed:
external-client risk is queued for Billy's batched confirmation, and the
canonical `/api/v1/costbook/*` stack is unchanged.

## Contract signing governance — held draft (2026-12-27)

Audit finding 5 lane (draft PR #1695, `status:do-not-merge`, not merged or
deployed while serving is paused): staff contract signing becomes governed
in-person signing (customer-present attestation + typed name + required
drawn signature, attestation in the audit event, staff IP/UA no longer
recorded as the signer's), contract void requires a confirm step with a
stated reason, and customer removal requires typing the customer's name
(re-verified server-side). Portal contract signing is unchanged. Landing
and staging proof are owed at restore with the merge train.
## Workspace tab-content traps — draft stacked on #1671, not merged (2026-12-27)

Branch `cleanup/workspace-content-dec27` (draft, `status:do-not-merge`,
base `fixall/project-workspace-9tabs-dec27`) fixes tab-content traps the
9-tab shell left: lifecycle/estimate creates gate on `crm.write`, proposal
draft on `documents.manage`, new invoice on `billing.write`; Duplicate
estimate, task Remove, photo delete, and warranty Remove confirm first;
task buttons follow status (completed is terminal — no Start/Reopen the
backend rejects) with open tasks sorted first; identity assignees are
named on tasks and punch items; document upload offers the `photo`
fileType so uploaded photos appear as photos, with the 25-file/4MB limits
stated up front; the generated-documents bucket duplicating the
Proposal/Contract/Invoice tabs is removed; Overview job titles link to
job detail for managers and archived jobs are labelled; Expenses shows a
project total across jobs; customer notes show both the latest-visit and
customer-record sources. Backend/data unchanged; staging pixel-accept
owed at restore.

## Project workspace 16→9 tabs — implemented in draft PR #1671, not merged (2026-12-27)

Branch `fixall/project-workspace-9tabs-dec27` (draft, `status:do-not-merge`)
simplifies the project workspace to Overview, Estimate, Proposal / Contract,
Invoices, Expenses, Photos & Documents, Tasks, Change Orders, and Closeout.
Warranty records/files live in Closeout; Timeline/Activity, editable Notes
(existing `simpleScope` PATCH), and Site Visits are Overview sections;
Estimate History is the Estimate tab. The sidebar renders on Overview only
and S102 billing-plan cards on Invoices only. Change-order forms gate on
`billing.write`, closeout/punch/warranty and photo/document writes on
`crm.write` (ready/handoff additionally manager roles), mirroring the
backend so no form 403s on submit. Legacy `?tab=` ids alias to the merged
tab. Backend/data unchanged; serving paused, so staging pixel-accept is
owed at restore and this is not merged or deployed.
## Project Expenses-tab batch read — implemented on branch, not merged (2026-12-27)

Branch `perf-batch-dec27` (draft PR #1691, `status:do-not-merge`) replaces
the project Expenses tab's unbounded 2-requests-per-job fan-out (expense
list + cost summary per job) with one batch read,
`GET /api/v1/projects/:id/job-expenses`, returning one
`{ jobId, expenses, summary }` entry per job on the project — jobs with no
expenses included with an empty list and a zeroed summary. The service
read is bounded at four org-scoped queries regardless of job count
(project, jobs, expenses, latest estimate); a missing or cross-org
project returns 404 and reads nothing else, and list/summary semantics
match the per-job endpoints exactly (voided rows listed for audit
history, excluded from the summary) via shared `summarizeJobCosts` math,
so the two surfaces cannot drift. Same authenticated org scope as the
per-job reads, no new permission; the per-job endpoints remain for the
Field mount. The project page loads expense data only for the Expenses
tab, in the single batch read, and a failed read flags every section
unavailable ("Job costs couldn't load.") instead of inventing a zero
total. No schema, migration, or money-behavior change. Branch source
only: not merged, not deployed, and no staging proof yet — serving is
paused, so live verification is owed after merge and promotion.
## Schedule timezone/gating + Projects list — implemented in draft PR #1672, not merged (2026-12-27)

Branch `fixall/schedule-projects-dec27` (draft PR #1672,
`status:do-not-merge`) carries lane C of the Dec 27 pages complexity
audit: schedule datetime entry/display convert in the organization
timezone (`web/src/lib/schedule-timezone.ts`, DST-pinned tests) instead
of the device zone; Manage-job controls gated to owner/admin/dispatcher
(mirroring the jobs service) with a read-only explanation for other
roles; one name ("Schedule") across nav/dock/Field/Today/page/Create;
tabs Day/Week/Week by crew/Queue, crew-group management on Week by
crew, queue diagnostics panel removed, tasks/site visits in Day and
Crew modes; Projects search + status filter with count and render cap,
Add gated on `crm.write`, picker mode surfaced, and distinct
signed-out/error/empty/filtered-empty states. **Not merged, not
deployed** — serving is paused; staging pixel-accept owed at restore.
## Customers/CRM nav merge + edit-form fixes — implemented in draft PR #1686, not merged (2026-12-27)

Branch `cleanup/customers-nav-edit-dec27` (draft PR #1686,
`status:do-not-merge`) carries cleanup lane 4 from the Dec 27 pages audit:
one primary nav entry, "Customers", on the CRM landing (`/crm`), which now
embeds the searchable customer directory under `#customers`; `/customers`
redirects to `/crm#customers` while customer detail (`/customers/[id]`) and
create (`/customers/new`) URLs are unchanged, and the nav entry stays lit on
`/customers/*`. The duplicate recent-customers card and the directory stat
tiles are removed; the "Contacted" filter is renamed "Has contact" with
counts on the filter pills. Customer edit gains the address field alongside
billing address, blanking phone/address/billing address now clears the saved
value, saving returns to the customer instead of the list, create gains
address and notes fields, and removing a service address takes a confirm
step. Clearing a saved email is not yet possible (the API schema rejects a
blank email) and returns an explicit error instead of silently keeping it;
the edit-form notes field and delete-customer confirmation are deferred to
sequencing with Lane A / route cleanup. This is draft-only: not merged, not
deployed, and not live in any environment — serving is paused, and it needs
Billy's pixel call plus merge-train sequencing before it can land.

## Customer list silent 100-row cap — fixed on branch `fix/tier1-crm-cap-dec29`, draft held PR, not merged (2026-12-29)

Tier 1 item 5: `CrmService.listCustomers` defaulted to `take: 100`, so the
Customers directory, its client-side search, and the project customer
pickers silently lost every customer past the first 100 (staging held 639).
Now: no explicit bound returns every matching row; `listCustomersPage`
returns `{ items, total, limit, offset, hasMore, nextOffset }`;
`GET /api/v1/customers` accepts `offset` and reports `X-Total-Count` /
`X-Limit` / `X-Offset` / `X-Has-More` over the unchanged bare-array body;
the web `listCustomers` client pages through offsets until the total is
collected when the caller passes no explicit bound (explicit bounded
searches, e.g. duplicate-check, keep full-page-means-incomplete
semantics). Name-then-id ordering keeps offset pages stable. Draft held
(`status:do-not-merge`), not merged, not deployed; staging proof owed
after merge + promotion.

## Estimates list parity + nav dedupe — implemented on branch stacked on #1686, not merged (2026-12-27)

Branch `audit/estimates-list-nav-dec27` (lane 14/17, draft,
`status:do-not-merge`, stacked on `cleanup/customers-nav-edit-dec27` /
PR #1686, the latest nav branch) carries the Dec 27 pages-audit fixes:
the Estimates list no longer hard-codes the draft/ready statuses — it
has status tabs (All by default, Draft & ready, Sent, Approved,
Closed) over the existing organization queue backend, so sent/viewed
and approved estimates are reachable from the list again, and
`/estimates` joins the proxy session-refresh matcher. Needs You has
one door — the Today view switcher — after removing the global nav
entry, the duplicate panel link, and repointing the Today stat cards
to the overview panel anchor. `/field` gains a nav entry gated to the
same roles the field page admits (technician/owner/admin/dispatcher).
All three nav lanes (#1672 Schedule rename, #1682 Invoices entry,
#1686 Customers merge) edit the same small app-nav block, so this
lane stacks on the latest (#1686) with a minimal nav diff; the
merge-train resolution is mechanical — final secondary nav is Field
(role-gated), Invoices, Costbook, Brand Studio, Settings, with
Customers on `/crm` and Schedule on `/dispatch` in primary. Draft-only: not merged, not
deployed, not live — serving is paused; needs Billy's pixel call and
merge-train sequencing (land #1686 first, then retarget this branch).
## Today simplification 13 -> 6 blocks — draft, not merged (2026-12-27)

Branch `fixall/e-today-simple-dec27` (draft, `status:do-not-merge`)
implements pages-complexity audit candidate 2: one status strip
(hero style + indicators + view nav, attention count rendered once),
Needs You first on mobile, Athena directly below it, schedule with a
list/map/timeline toggle and one-line weather, Coming up, Continue
working. Quick-create (shell Create covers it), access diagnostics,
and the crew GPS map (moved to Team & Time, supervisors only) are cut
from Today; the dead prior dashboard generation (~1,770 lines plus
its tests), test-only `dashboard-startup.ts`, the unused
`getFinancialSummary` web wrapper (backend endpoint retained), and
the orphan routes `/dashboard/overdue-tasks`,
`/dashboard/revenue-this-week`, `/dashboard/knowledge-coverage` are
deleted. Overview records render once (`today-overview-model`): an
overdue job in Needs You does not repeat as a schedule row, map pin,
timeline lane, hero action, or Athena chip. S094 budgets are not
re-anchored and the loader fan-out is unchanged; the #1613 bootstrap
aggregate is deliberately not wired here (dedup — it stays its own
draft). Not merged, not deployed; serving remains paused.
## Cleanup lane 5 Costbook Pricing evidence merge — draft on #1675, not merged (2026-12-27)

Branch `prep/cleanup-costbook-evidence-dec27` stacked on
`prep/fixall-f-costbook-dec27`: the five peer evidence surfaces merge
behind one `/costbook/evidence` entry — research candidates and supplier
observations as one review list with a source filter (rows deep-link to
their governed detail surfaces; no new mutation path), References +
Codes & Permits as one Sources search with a type filter, and Price
History as a manager-only tab there (gated before fetching). The hub
links only Pricing evidence plus the ABC sandbox catalog; stale/D2
labels are preserved and a missing supplier price stays a labelled gap,
never $0. ABC remains sandbox-only with no prices until #719 production
approval; existing evidence routes stay reachable by deep link. Draft,
do-not-merge; serving remains paused, nothing merged or deployed.
## Lane F builder Athena single pipeline — draft stack 3, not merged (2026-12-27)

Branch `prep/fixall-f-builder-athena-dec27` stacked on stack 2: builder
aside is a launcher into Athena Estimate Review; legacy ai-suggestions
routes/wrappers retired; structured draft/apply + D2 unchanged. Draft,
do-not-merge; sequence with #1627/#1629/#1630/#1633/#1642.

## Lane F Costbook grouping + ABC move — draft stack 2, not merged (2026-12-27)

Branch `prep/fixall-f-costbook-dec27` stacked on stack 1: hub tiers daily
catalogs (Cost Items prominent/default) vs evidence/review vs admin;
ABC sandbox cluster moved Settings → Costbook with OAuth return to
`/costbook`. Draft, do-not-merge; sequence with #1633/#1668/#1635-1642.

## Lane F Settings + Brand Studio simplification — draft stack, not merged (2026-12-27)

Branch `prep/fixall-f-settings-brand-dec27` (stack 1 of 3, draft,
do-not-merge): Settings 15 sections → 7, Brand & Documents link to Brand
Studio as the single BrandProfile editor, write-only controls cut from
both UIs with stored values retained, non-admin read-only rendering, and
`PATCH /settings` as a true partial update (changed keys only, write
contract v3; v2 keeps its shipped complete-minus-legacy shape) fixing the
whole-draft Brand Studio clobber. Serving remains paused; nothing merged,
deployed, or enabled. Sequence with draft PRs #1618/#1620/#1633/#1641
(same files) before merge; #1641's document-settings section is preserved
by whole-object document-settings round-trip.
## Costbook catalog stale-price label — draft PR #1678, dark, not merged (2026-12-27)

Branch `fix/costbook-catalog-stale-label-dec27` (draft PR #1678,
`status:do-not-merge`; serving paused, nothing merged or deployed from
this PR) adds the AIE-003 D1/D2 downgrade to catalog Material pricing
presentation (`web/src/components/costbook/pricing-provenance.tsx` via
`catalogPriceAge` in `research-review-model.ts`): a stored price past
the 90-day material window, or with no usable update date, renders
"Stale price — unverified reference data, confirm before quoting" with
its age, instead of reading as current under a "Current price" heading.
Display-only — no price, date, resolver, or estimate behavior changes,
and supplier/date facts are still never upgraded into a confidence or
verified-price claim. Pixel proof and any merge wait for serving
restore and the merge train.
## Payment + refund idempotency — implemented on branch, draft held (2026-12-27)

Branch `audit/payment-refund-idempotency-dec27` (whole-app audit Dec 27
finding 9; lanes 03/04/06) adds invoice/proposal-pattern request keys to
manual payment recording and S103 refunds: additive migration
`20261227233000_add_payment_refund_idempotency_keys` (manifest 117;
nullable `create_request_key`/`create_request_hash` on `payments` and
`payment_refunds`, unique per org+invoice / org+payment, pair checks, no
RLS change). The record-payment form mints one key per open form; a keyed
replay returns the committed payment (200 + `Idempotency-Replayed: true`)
even after the invoice flipped to `paid`, and the same key with different
details is `409`. Unkeyed legacy creates keep the original behavior. The
manual-payment balance cap and paid flip are now NET of succeeded refunds
(a refund-reopened balance can be repaid; pending refunds do not reopen
it). Keyed refund retries replay/reconcile the original refund row
instead of reserving a second refund; S103 livemode fence unchanged.
Draft held `status:do-not-merge`; migration staged only — not applied to
staging or production, no merge/deploy while serving is paused.

Tier-1 item 4 follow-up (2026-12-29, branch
`fix/tier1-payment-idempotency-dec29`, draft held): the record-payment
form's key was only the per-render server seed, and the action
revalidates the detail page on failure/unconfirmed outcomes while React
resets the uncontrolled form — so a retry submitted a regenerated key
and could double-record an already-committed payment. The attempt key
is now persisted in sessionStorage keyed by invoice
(`web/src/lib/payment-idempotency.ts`, DES-10 proposal precedent),
resolved into the hidden input on every render, held in-memory across
revalidation, and protected from form reset; it rotates only on the
confirmed success landing (`?paymentRecorded=1&key=…`, including the
reconciled-unconfirmed path), which retires exactly the confirmed key.
Web-only; no schema/API change. Not merged or deployed.
## Manual discount / stated total — Lane A (2026-12-26, local/unpushed, dark)

Contractor-entered discount or stated pre-tax total in the estimate builder Price stage (Crowell pattern: 27h × $30 = $810 → Discount −$10.00 → $800.00), distinct from the Athena stated-total parser whose variance≠0 refusal (§12) is untouched. Fixed dollars off the pre-tax sell price in `recalculate()`; proposal/portal (whole-dollar)/PDF summary/send snapshot/invoice `Discount` line all foot. Guards refuse over-discount, negative, NaN/Infinity, and past-`Decimal(14,2)` values in controller + service. Additive migration `20261226210000_add_estimate_manual_discount`; entry dark behind `ESTIMATE_MANUAL_DISCOUNT_ENABLED` (default OFF), stored discount always foots, clearing always works. Built local/unpushed on `local/lane-a-stated-total-dec26`; not merged, not deployed, production entry still blocked by the serving pause.

Internal Crew Plan (Billy, Jan 1 2027, dark): deterministic helper recommendation + editable lead/helper allocation on every estimate (builder Review stage), guardrail in helper hours/share with no invented wage, saved on `Estimate.crewPlanJson` (migration `20270101170000_add_estimate_crew_plan`, manifest 141), internal only (never proposal/portal/PDF/invoice), carries into the job's manager-only accepted baseline on accepted-proposal conversion. Dark behind `ESTIMATE_CREW_PLAN_ENABLED` (default OFF); staging enablement + signed-in proof post-merge, production untouched. Athena `read-crew-plan` (`crm.read`) / `adjust-crew-plan` (`crm.write`) chat tools registered dark behind the same flag via `requiredFeatureFlags` (2027-01-02; merge-onto-saved-or-recommendation, `clear` alone removes, compare-and-swap write guard with 409 on concurrent change, internal only, no wage).
## Simplified Site Visit capture — implemented in draft PR #1670, not merged (2026-12-27)

Branch `prep/site-visit-simple-dec27` (draft PR #1670, `status:do-not-merge`,
stacked on `prep/lane6-athena-enable-dec26` / #1631) simplifies project
intake per Billy's approved Dec 27, 2026 mockup: header
(project/customer/address/time) with Start capture/Reschedule, one Capture
card (photos plus exactly two note boxes — Scope notes and
Punch/materials), a Last visit strip, photos linked to the visit, and
Finish Visit → Build estimate. Cut from the page: summary tiles,
readiness/summary/measurements cards, the Athena material-intake panel
mount, GPS, arrival/departure, measurements inputs/readout, and the
transcript/customer/safety/materials note boxes; the workspace Site Visits
tab becomes a read-only list linking to intake. Stored
`detailsJson`/`measurementsJson` stay readable there because capture now
merges server-side instead of replacing. The latest visit can be edited in
place via `?edit=latest` (pending scheduled visit takes precedence);
Finish Visit semantics (`complete: true`) and `?job=` continuity (S067)
are unchanged. Three audit traps are fixed: capture gating mirrors the
backend exactly (`canCaptureSiteVisit` — `crm.write` roles
owner/admin/dispatcher/estimator capture; technician/viewer see a
read-only notice, no ungated 403); completing a scheduled visit preserves
schedule prep notes into `detailsJson.prepNotes` instead of overwriting
them, with `photoFileIds` unioned across retries/edits; and a
photo-failure retry reuses the saved visit (`savedSiteVisitId` plus a
per-submission `captureRequestKey` idempotency check) instead of creating
a duplicate. Photos link via `detailsJson.photoFileIds` — no migration, no
`siteVisitId` column; legacy unlinked photos fall back to a "Project
photos" panel. Not merged, not deployed, nothing enabled: Billy's pixel
pass and, at serving restore, #1631 landing (or retarget/rebase) plus
staging signed-in proof (capture → linked photos → Finish Visit → Build
estimate; technician read-only view; prep notes preserved) remain the
gates. Stacked on #1670, branch `audit/site-visit-photo-dec27` fixes the
whole-app audit's P0 photo arithmetic (Dec 27 night, finding 1): the old
single request promised 4 photos × 6MB into the 4.25MB server-action body
limit, so normal iPhone batches were rejected before validation. The visit
now saves first (notes only, `saveSiteVisitAction`), then each photo is
downscaled/re-encoded on the device (longest side 1600px JPEG, HEIC
converted where the browser can decode it) and uploaded one bounded
request at a time (`uploadSiteVisitPhotoAction`, ≤4MB after resizing, up
to 12 photos per save, preview + remove, per-photo results, partial
success kept, retry uploads only the failures). The photo action proves
project visibility, `crm.write`, and visit ownership before the privileged
Storage upload. Draft `status:do-not-merge` only — not merged, not
deployed; staging proof with real camera photos remains owed at restore.
Update (2026-12-29): #1670/#1694 landed on main via integration Batch 8;
branch `fix/tier1-sitevisit-reset-dec29` (draft held, not merged) fixes
#1694's two P2 review findings — capture state (request key, saved-visit
target, selected photos/preview URLs, results, both note boxes) now resets
after a fully successful Finish Visit so the next capture cannot overwrite
the previous visit (retry state is retained only for partial photo
failure), and the photo picker is disabled while a save/upload batch is
pending so mid-batch picks cannot be silently dropped.
## Athena operator cleanup — on branch, dark, not deployed (2026-12-27)

Branch `prep/cleanup-athena-operator-dec27` (PR #1687, stacked on
`prep/lane6-athena-enable-dec26`) collapses the seven Athena operator
tabs to four — Operations, Approvals, Traces, and Models & Cost
(`web/src/lib/athena-operator-nav.ts`). Overview, Events & DLQ, and Tool
health become views inside Operations (`?view=overview|events|tools`,
beside the default Recovery view; only the selected view loads its
data), and the legacy `/athena/ops`, `/athena/events`, and
`/athena/tools` routes redirect to the matching view with the window
preserved. Same backends and the same owner/admin
`getAthenaOperatorContext()` gate; no new permissions. The approvals
queue is review/audit only: the manual "submit approval request" form
and its server action are removed (the kernel submits approvals; the
backend submission route is unchanged). On `/athena`, starter prompts
only fill the composer (tapping never sends) and the workspace states
whether a record is attached to requests or Athena is answering from
the whole business. This is a dark draft only — not merged, not
deployed, and no behavior changes in any running environment until it
lands through the normal merge/deploy path. See `docs/athena/README.md`
and `docs/modules/settings-and-operations.md`.
## Render free staging fallback + proxy origin guard (2026-12-28)

Branch `render-staging-dec28` (draft PR #1712, base `staging`) carries the
Render free-tier staging fallback used while Vercel serving is paused: one
web service (`render.yaml` + `scripts/combined-start.mjs`) runs the API
internally on :4000 and Next on `$PORT`, staging Supabase only, production
untouched. Behind Render's edge the web request URL is
`https://localhost:<port>`, so the proxy mutation origin guard
(`web/src/lib/proxy-origin.ts`) now trusts the configured public origin
(`APP_BASE_URL` / `NEXT_PUBLIC_APP_URL`) and, only when `TRUST_PROXY` is
enabled, the edge-forwarded host/proto; unknown or malformed origins still
fail closed, and a present Origin stays authoritative over
Sec-Fetch-Site/cookie proofs. The same trusted-origin rule covers the staff
proxy, customer-portal proxy/redeem, Costbook composite import, and
Team & Time route. This branch is staging fallback only — not merged to
main, not production.
## Dec 25 state — serving paused, work is local-only; Dec 24 merge train landed (2026-12-25)

This section supersedes the branch-status claims in the dated sections
below it. Several slices described below as "on branch", "in draft PR",
or "not merged" merged to `main` on 2026-12-24; `main` is `2e0b3f224`
(#1604). The dated sections remain as the record of how each slice was
built, not as current merge status.

**Serving is paused.** On 2026-12-24 production and staging began
returning 402 `DEPLOYMENT_DISABLED`: a team-wide Vercel fair-use Fluid
Active CPU pause (4h10m against the 4h Hobby cap, rolling 24h), not the
daily deployment-creation cap — waiting for a window does not restore
serving. The pause ends 2027-01-23 unless the plan changes. As of
2026-12-25 the upgrade-versus-wait choice is Billy's and undecided
(Holiday Bundle $10 first month, Pro $20/month, or wait until Jan 23
building locally; nothing submitted). Billy's 2026-12-25 direction:
continue working locally as fast as possible while serving is paused.
Lanes stay deployment-free (local builds, packets, unpushed evidence)
until serving returns. Last recorded serving state before the pause
(2026-12-25 06:00 check): production API `37cc90c7` (#1606, 2 behind
main), production web `eae5f79c` (#1599, 4 behind), both 402; staging
alias/BETA_RC `cea1bb77`, staging head `f78fc3d8` containing main
`2e0b3f22`; zero open PRs at 2026-12-25 04:45. These are dated
snapshots — re-verify live state before acting on them.

**Merged 2026-12-23–24 (dark where flagged; merge is not enablement):**
Athena live photo/note extraction #1599 (`eae5f79c`), web-research
S-A #1600 (`161b0f06`) and S-B #1606 (`37cc90c7`), actuals-learning
capture #1605 (`e3f9e5fa`), S102 deposit/payment-schedule terms #1604
(`2e0b3f22`), formula registry foundation #1603 (`eb0ad211`; all 31
definitions approved by Billy 2026-12-24, status
`approved_pending_wiring`, evaluation still refuses every formula),
S094 rounds 2–3 #1601 (`dafb7aaf`) and #1602 (`cd9f4080`), S103 portal
payments sandbox #1596 (`923d1be4`, livemode fence OFF, live money
still hard-gated), TOTP #1584 (`66d326be3`, dark), Athena voice/photo
+ durable conversations #1581 (`eadf97f5`, dark), real document email
send #1583 (`029ada493`; real-customer sends remain Billy per-item),
documents delete #1580 (`576547b4d`), Today hero style options #1574
(`d092e8a1`; Billy picked his style 2026-12-24, closing pixel
acceptance — the choice is per-device `localStorage`, other devices
still default Plain text), Settings sample-data cleanup #1607/#1608
(`c66d9b8a`/`396852a0`; production deployment never verified because
serving paused), Jones Costbook prices #1582 (`952f3044`; 264 fresh,
2,924 stale-labelled, 6 holdbacks excluded), #919 receipt #1595
(`40fd3aba`; #919 DONE 2026-12-24, fresh reset+invite confirmed by
Billy), and the canonical-host guard #1598 (`eced3bf2`; correcting
Preview `APP_BASE_URL` and verifying production's masked value remain
owed). Both stacked production migrations completed 2026-12-24–25
after Billy's approval; schema is at main and no migration clicks are
left. Athena knowledge was published to production 2026-12-24 under
one batched approval (run 51535484879, 38/38 manifests, 9,222
passages) before serving paused later that day; signed-in
References/Athena same-citation browser proof is still owed.

**Not DONE / still gated:** S094 is merged but not DONE — retained
evidence at `944cf334` failed rendered Today (~5.46s vs 2.5s budget),
round 2 narrowed it (Today 2637/2511ms), and the round-3 rerun is
held on the serving pause; budgets were not loosened (Billy chose
optimize over re-anchoring). S048 is still not DONE (founder-owned
PENDING rows; S050 unpromotable). Beta posture unchanged: founder
dogfooding only until Billy reopens outside beta. ABC production
#719 is parked by Billy's 2026-12-23 decision ("Skip ABC production
for now"); #711 closed 2026-12-23. Zero-deploy prep is staged locally
unpushed and lands as the first train when serving returns (#1479
label-clip fix, #1486 PILOT.md, #518 prep, #735 delta importer, #927
P1 journal-RLS, #910 audit, write-gap narrowing) — see
SESSION_HANDOFF.md for the owed list.

## Athena Q4 actuals learning — first slice on branch, dark, not enabled (2026-12-24)

Branch `feat/athena-actuals-learning-phase1` (PR #1605) carries the Q4
actuals-learning capture slice behind `ATHENA_ACTUALS_LEARNING_ENABLED`
(default off; not enabled in any environment): additive migration
`20261224120000_add_athena_job_actuals` (manifest 114; tenant-isolated
`athena_job_actuals` facts, forced RLS, owner/admin only, no portal
policy, same-org guard trigger), confirmed-closeout capture only,
profile aggregates through governed athena-memory, org default ON once
enabled including existing beta orgs (Billy overrides 2026-12-23) with
recorded acknowledgement, equal-weight opt-out, "Forget my pricing
history", cold-start silence under 3 confirmed jobs, and an ask-first
suggestion gate labelled "Your history — confirm before quoting" (never
silent-apply). No suggestion surface and no web UI yet. **Enablement is
blocked** on the notice UI shipping in the same release plus staging
isolation proof; merging the dark slice does not enable anything. See
`docs/athena/roadmap/athena-actuals-learning.md`.

## S103 portal online payments — sandbox slices implemented on branch, livemode fence OFF (2026-12-24)

Branch `feat/s103-portal-payments-sandbox` carries the S103 sandbox slices
(design approved 2026-12-21, Stripe Connect Express direct charges):
additive migration `20261224090000_add_portal_payments_s103` (manifest 113;
`org_payment_accounts`, `portal_payment_attempts`, `payment_refunds`, forced
RLS, one-active-attempt and exactly-once payment fences), owner/admin
Express onboarding link, portal-session Checkout creation with
server-derived amounts, exactly-once Connect webhook (separate secret,
mode fence, ACH processing state), portal pay UI hidden unless eligibility
reports enabled, owner/admin refunds, and the `s103` integration evidence
scenario. **Livemode fence stays off**: every entry point fails closed
unless `PORTAL_PAYMENTS_SANDBOX=true` with an `sk_test_` key and `whsec_`
Connect secret in a non-production environment; live keys are refused,
production returns 503 / hides the pay UI, and no live customer money
moves. Not merged, not promoted, S103 not DONE: staging test-mode keys,
retained evidence, and the design §13 live checklist (Billy's explicit
live word) remain owed. See
`docs/architecture/S103_PORTAL_PAYMENTS_SANDBOX.md`.

## S094 remaining-optimization audit — due-milestone queue joins read fan-out, on branch, not merged (2026-12-27)

Audit of main `2e0b3f224` against draft PRs #1611–#1662 (bootstrap aggregate #1613 / `0f6cddb96` stays conditional fallback only if retained evidence fails again; perf-budgets #1615 and fluid #1611 are disjoint): the one safe local optimization not already in those drafts is allowlisting `GET /api/v1/billing-milestones/due` in `databaseSession`'s read fan-out. S102 (#1604) added that queue read to Today's fan-out after round 3 froze the allowlist, so it alone among Today's queue lists queued on the shared pool's sole connection (behind the third of fan-out traffic landing there and the hero project read); it now cycles shared + two fan-out pools like proposals/estimates/invoices. GET-only exact path; bill/mark-due/waive POSTs and the read-after-write exclusions (projects, assigned-job-tasks, onboarding state, hero project) stay on the shared pool; identical RLS session variables, `billing.read` gate, and response shape. Rejected in the same audit: a fourth fan-out / third auth pool (unproven connection budget), allowlisting the read-after-write GETs, skipping auth-resolution DB reads for capabilities, collapsing memberships' per-org name reads (RLS-bound), and combining auth-resolution queries (security-sensitive). No budget, sample-floor, harness, schema, or Today-content change. Not merged, not promoted; S094 remains sole READY, not DONE — retained `s094` evidence at the exact promoted SHA is still owed and serving-gated until 2027-01-23.

## S094 performance repair round 3 — implemented on branch, not merged (2026-12-24)

Retained `s094` run 51603340965 (staging `cea1bb77`, includes merged #1601 round 2) failed only rendered Today: rendered-today-1440 p50 2637.3/2500ms (p95 2858.6/5000ms, 5 samples) and rendered-today-390 p50 2510.7/2500ms (p95 2574.1/5000ms); the other ten budgets passed, including costbook-search-concurrent p50 1020.4/1500ms. Round 2 halved the load (~5455ms to ~2637ms); the remaining queue is width, not decoration (geocode/weather are 30-minute revalidate-cached and fail-soft capped): every one of Today's ~14 authenticated requests still serializes its auth-resolution transaction on the single auth-pool connection before its handler transaction can start, handler transactions queue ~6-deep on each of two connections, and the hero project read plus first-run/field reads still queue on the shared pool alone. Branch `perf/s094-today-rendered-round3` from main `dafb7aaf` (overlap `NEW_WORK_REQUIRED`; open drafts #1599/#1600 are Athena slices, disjoint): auth resolution round-robins across the auth pool and a second lazy auth fan-out pool (auth-service transactions unchanged on `getAuthClient()`); read fan-out cycles shared + fan-out + second fan-out pools; fan-out allowlist unchanged (read-after-write: write responses finish before commit, so project/onboarding reads stay on the shared pool). Identical session variables, membership checks, fail-closed outcomes, and forced RLS on every pool; shared `connection_limit` unchanged. No budget, sample-floor, harness, schema, or Today-content change. Not merged, not promoted; retained `s094` evidence must re-run at the exact promoted SHA before S094 can close.

## S094 performance repair round 2 — implemented on branch, not merged (2026-12-24)

Retained `s094` run 51589963371 (staging `944cf334`, includes merged #1593/#1594) still breached costbook-search-concurrent (p50 2292.8/1500ms, p95 2745.4/3000ms, 30 samples), rendered-today-1440 (p50 5459.6/2500ms, p95 5986.9/5000ms) and rendered-today-390 (p50 5453.7/2500ms, p95 5885/5000ms); the other nine budgets passed and single reads stayed ~360-480ms. Root cause is transaction serialization, not decoration: every authenticated request queued two transactions (auth resolution, then the request-scoped handler transaction) on the shared pool's sole `connection_limit=1` connection, so Today's ~14-request fan-out and 10-in-flight search serialized per request (rendered samples clustered tightly at ~5.45s; concurrent-search slope ~230ms/request). Branch `fix/s094-today-costbook-perf-round2` (overlap `NEW_WORK_REQUIRED`): auth resolution moves to the dedicated auth pool (#1358 precedent) and skips the `app.org_id` set_config round trip when MFA enforcement is off; a second lazy single-connection fan-out pool round-robins with the shared pool for the allowlisted Today queue GETs and the Costbook search short transaction (GET-only exact paths, identical RLS session variables, shared `connection_limit` unchanged); configuration-only Athena capabilities mounts before `databaseSession`; the first-run gate skips its three count reads when the request-cached dispatch summary proves active jobs (hence projects) exist; job lists skip the count query on a partial first page. No budget, sample-floor, harness, schema, or Today-content change. Not merged, not promoted; retained `s094` evidence must re-run at the exact promoted SHA before S094 can close.

## S094 rendered-Today performance repair — implemented on branch, not merged (2026-12-24)

S094 implementation merged (#1587/#1588), but the retained `s094` evidence run 51495082322 breached the rendered-Today budgets (rendered-today-1440 p50 4796ms vs 2500ms budget, p95 10266ms vs 5000ms; rendered-today-390 p50 4780ms vs 2500ms; 5 samples each, `goto /dashboard` waitUntil load) while journey single-reads were p50 270-356ms — S094 is not DONE and no budget or sample floor was loosened. Branch `fix/s094-rendered-today-perf` carries the bounded, behavior-preserving repair: the dashboard page starts the first-run gate and `loadTodayData()` concurrently (redirect still decided before Today data is awaited or rendered, fail-open preserved), the gate reads organization settings through the request-scoped cached read shared with the layout and Today instead of a second uncached fetch, the fail-soft weather stream's total deadline drops 10s to 2.5s (one shared abort signal across both NWS fetches), and the decoration caps that stack after the schedule read tighten (geocode 2000ms to 1250ms, hero-photo project read 1500ms to 1000ms; both remain fail-soft omission, no streaming/pop-in, no Today content or queue-read timeout change). Not merged, not promoted; after merge and staging promotion the retained `s094` evidence must re-run at the exact promoted SHA before S094 can close.

## #919 onboarding/recovery staging proof — retained receipt (2026-12-23)

The onboarding remainder left unproved after PR #919 (merged 2026-11-04; its own recovery follow-ups proved under #925, closed 2026-12-14) was exercised on staging at `2099044a` (`/ready` HTTP 200) with synthetic "Delete Me" identities only: public signup → inline org bootstrap PASS (staging email confirmation is OFF, so the confirmation-email branch remains unexercised), re-login idempotent PASS, first-run onboarding save/persist/skip PASS (complete path not exercised), invite issue + delivery PASS with no-token negative PASS, recovery submit account-agnostic for existing and nonexistent addresses PASS with email delivered, and portal open/revoke/reopen-refused plus bogus-token negative PASS. Invite-accept and recovery-link completion are NOT RUN — both tokens exist only in the emailed links and remain founder mailbox steps; a signup-latency flake (2 of 6 submits hung) is recorded, not filed. Full per-leg receipt, synthetic cleanup log, and exact follow-up steps: `docs/operations/ONBOARDING_919_STAGING_PROOF_2026-12-23.md`. No production records were touched and no deployments were consumed.

## Today hero style options in Settings — implemented in draft PR #1574 (2026-12-23)

At Billy's direction ("give those options in settings", 2026-12-23, after the canonical Athena Today frames 1245:2446/1245:2492 were approved and the finishing lane #1563 merged), draft PR #1574 (`feat/today-hero-style-settings`) adds a per-user Today hero style picker in Settings: Plain text (default, the canonical-frame hero), Today's job photo, Slim photo strip, and Dynamic status (jobs today / amount due / blockers from real loaded records, with source coverage so failed or truncated reads render unavailable or labelled-incomplete counts, never false zeroes). The preference is a device-local `localStorage` choice scoped to the authenticated user (like theme; no backend contract, no org-wide effect, retained for the session if storage writes fail). Photo styles use the latest stored photo from today's first active job via the authenticated private proxy resolved from its storage path (#870 rule — never a user-supplied URL), fall back to plain when there is no photo or the image fails to load, and the optional project read runs in parallel with the other Today reads under a 1.5s abort deadline. This is implemented in a draft PR only — not merged, not promoted, not live. Acceptance remains Billy picking his hero style in Settings after merge and staging promotion, which closes Today pixel acceptance.
## TOTP two-factor — implemented dark-flagged, NOT enabled (2026-12-23, branch `feat/totp-full-implementation`)

App-level TOTP (design 2026-12-21; Billy 2026-12-23 "Let's finish all of them") implemented across all six slices behind `TOTP_ENROLLMENT_ENABLED` / `TOTP_ENFORCEMENT_ENABLED` (both default off; no production enablement, nobody enrolled): additive migration `20261224020000_add_totp_full_implementation` (manifest 110; recovery codes/challenges/Supabase session proof/security events forced-RLS self-only or self-or-login-lookup, org `mfa_policy` default `optional`, refresh `mfa_verified_at`, tokenless `security_notice` outbox kind), RFC 6238 core with dedicated CI-generated `TOTP_SECRET_ENCRYPTION_KEY` (allowlisted in secret-rotation; fail-closed, `_PREVIOUS` rotation), enrollment/replace/disable/recovery endpoints with password re-entry, local login challenge replacing the 501 (invite-accept challenges, pre-TOTP refresh chains die, select-organization cannot mint proof), Supabase-plane `session_id`-bound proof enforced in `resolveAuthContext` (`mfa_required` / `mfa_enrollment_required`), per-account DB lockout, reset-never-bypasses-TOTP, web Settings → Security + `/login/verify`, and the §11 staging evidence harness (`app/scripts/beta-evidence/totp-evidence.mjs`). Remaining before any enablement: migration apply (staging then Billy-approved production), key placement per scope, staging evidence incl. Supabase `session_id` stability across refresh, then Billy's own enrollment custody step (authenticator + offline recovery codes) and dogfood before any `required_privileged` flip.
## S094 costbook-search concurrent repair — in PR, not merged (2026-12-24)

Retained S094 evidence run 51495082322 failed only `costbook-search-concurrent` (p50 1818.7ms vs 1500 budget, p95 2222.8 vs 3000; warm p50 250.7, cold 262.9): 10 in-flight same-term searches serialized because the request-scoped RLS transaction held the sole `connection_limit=1` pooled connection across the org query, the in-memory reference search over 1,802 records (re-tokenized per query), and serialization. Repair lane (branch `fix/s094-costbook-concurrent-perf`, PR-only, not merged/promoted, budgets and harness untouched): reference search pre-tokenizes records once (WeakMap index, mutation-guarded) and memoizes the deterministic snapshot result in a bounded 128-entry LRU keyed by (type, trade, limit, normalized query words) with frozen/copy-isolated returns — golden tests pin exact pre-change scoring/order/confidence; both cost-item search aliases mount before `databaseSession` (stored-catalog precedent) and run the one org query (DTO-fields-only select) in a short RLS transaction from the validated actor with identical session variables, merging shared reference rows after commit. No connection-limit change, no org-result caching, no in-flight coalescing, no schema/migration. S094 remains READY until merged, promoted, and retained evidence re-runs green; beta posture unchanged (founder dogfooding only).

## S081 persisted org pricing policy — DONE; S094 performance budgets — READY (2026-12-23)

S081 persisted organization pricing policy is DONE (2026-12-23): implementation #1571 merged as `c7020093` (ADR-009, migration `20261223160000_add_organization_pricing_policy`, manifest 109); staging promoted to `2099044a6b048af19dee45eb1aaf731e623735dc` (nine-file delta exact, staging migration run 51388207672 success, `BETA_RC_DEPLOYMENT_SHA=2099044a`); retained full non-production `s081` Beta Evidence run 51391296361 PASSED Overall (full/staging/synthetic TEST Org, exact SHA correlation) with one gap-exact not-exercised record retained verbatim (`prior-suggestion-not-restorable`; see backlog S081 Evidence). Versioned policy with one active version per org, effective-date resolution, rollback-as-new-version, append-only audit, forced RLS, and applied-policy snapshot on explicit draft apply only — fresh estimates still start at 0% and nothing auto-applies (Dec 11 decision preserved). Production migration approval is not done — Billy's click, with S077 production migration + production operator-controls flag. S094 is now sole READY: critical workflow performance budgets over the S076 journey registry plus Costbook cold/concurrent paths, synthetic fixtures only, explicit failure thresholds and regression ownership (`docs/architecture/S094_CRITICAL_WORKFLOW_PERFORMANCE_BUDGETS_PLAN.md`); S097 next behind it in backlog order. Beta posture unchanged: founder dogfooding only.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:973ae12955d00b7ea00081287eb32e6d5d04b0046acde05e27f4804f11b06c99 -->

## S081 persisted org pricing policy — post-merge follow-up risks (2026-12-23)

S081 implementation [PR #1571](https://github.com/404TradeOS-LLC/TradeOS/pull/1571) merged to main as `c7020093`: versioned org pricing policy (`organization_pricing_policies` + append-only `organization_pricing_policy_audit`, forced RLS, one active version per org, effective-date resolution, rollback-as-new-version, owner/admin write, dispatcher suggestion read, technician/portal denied), applied-policy snapshot on explicit draft apply only, builder prompt + preview seeding + Settings management surface, and the bounded `s081` Beta Evidence scenario. The Dec 11 decision is preserved exactly: fresh estimates start at 0%, nothing auto-applies, legacy `defaultMarkupPercent` remains the fallback suggestion. Migration `20261223160000_add_organization_pricing_policy` is additive only. Staging promotion, staging migration apply, and retained synthetic `s081` evidence (run 51391296361 PASS on staging `2099044a`) have since landed and S081 is DONE (see the DONE section above); the production migration approval click remains Billy's. The follow-up risks below remain open ownership items and do not reopen DONE. Beta posture unchanged: founder dogfooding only.

### Post-merge follow-up risks

- **Migration and rollback with policy data — release operator.** The PR reports a clean PostgreSQL 16 rehearsal. The migration still alters the existing `estimates` table, and a clean install does not establish lock impact or recovery with applied snapshots. Record staging migration duration and readiness, then exercise the previous application build against the migrated schema on a disposable fixture with a governing policy and an estimate carrying a snapshot. Verify legacy suggestion behavior, preserved totals and provenance, and intact history after redeploying S081. Keep the additive schema during a code rollback. Billy owns the separate production migration approval.
- **Audit retention on account removal — database maintainer.** The [migration](../app/prisma/migrations/20261223160000_add_organization_pricing_policy/migration.sql) disallows direct audit updates/deletes, but the audit actor foreign key cascades on user deletion while the policy creator foreign key restricts it. Hard deletion can therefore erase history for an actor who activated another user's policy, or fail for a policy creator. Before permitting any hard-delete workflow for these accounts, exercise both cases on disposable PostgreSQL and document the retention rule and supported offboarding path. Keep ordinary membership removal covered separately.
- **Staging evidence can change the next run's baseline — release operator.** The [scenario](../app/scripts/beta-evidence/s081-pricing-policy-evidence.mjs) can restore earlier governing values by creating another version; it cannot return a tenant to legacy/none, and restoration of values does not restore a prior future schedule. Use disposable synthetic fixtures with no unrelated scheduled policy. Record the governing and scheduled state before and after the run, including failed runs, and reset or replace the fixture before reusing it. Retain a full `s081` pass correlated to the live staging SHA. Keep any legacy-switch, finalized-estimate refusal, and restore gaps explicit and link the same-revision checks that cover them.
- **Stale suggestion and estimate write ordering — estimating maintainer.** The [apply service](../app/modules/pricing-policy/service.ts) locks the estimate and resolves the governing version again on apply; activation uses a separate organization lock. Add a real PostgreSQL regression for apply queued across activation and for apply racing finalization or manual pricing. If the policy changed before apply resolves it, require 409 and unchanged pricing. If finalization wins the estimate lock, require refusal and an unchanged finalized snapshot. If apply wins, require the applied values, totals, and snapshot to agree. In a warm builder tab spanning the effective date, verify that a stale offer refreshes after 409 and that no fallback pricing is written.
- **Deployed role and tenant coverage — API maintainer.** The bounded staging run probes technician, foreign owner, and unauthenticated sessions; the PostgreSQL suite covers dispatcher and portal at the database boundary. Add authenticated proxy/API contract coverage for dispatcher and legacy estimator suggestion reads and denial of management/audit access, draft apply with and without `crm.write`, and portal denial. Use two distinguishable tenants plus an authorized same-tenant control so empty responses or a broken route cannot count as isolation proof.
- **Operator navigation drift — docs owner.** The [settings guide](modules/settings-and-operations.md) directs operators to Settings > Pricing for policy management, but the [settings console](../web/src/components/settings/settings-console.tsx) mounts the panel in the Costbook section. Confirm the label on the staged build and align the guide, keeping instructions for the legacy default distinct.

<!-- /coderabbit-ai-generated:v1 -->

## S077 operator controls — DONE; S081 persisted org pricing policy — READY (2026-12-23)

S077 retry/dead-letter operator controls are DONE (2026-12-23): implementation #1568 (`e834100f`, ADR-009, migration `20261223120000_add_operator_controls`, mutations flag-gated default off), scenario #1569 (`644034d5`); staging promoted to `19b67d5726fc6a8fef834308805eb5d184f127ae` (nine-file delta exact, staging migration run 51300240668 success, staging-branch mutation flag on with alias verified, `BETA_RC_DEPLOYMENT_SHA=19b67d57`); retained full non-production `s077` Beta Evidence run 51303449186 PASSED Overall (full/staging/synthetic TEST Org, exact SHA correlation) with five gap-exact not-exercised records retained verbatim (pending dispatch-now, Athena dead-letter replay, supplier rerun target, audit HTTP-observability, flag-off 404 — each unseedable/unobservable over HTTP with same-SHA test proof; see backlog S077 Evidence). Production migration apply and production flag enablement are not done — Billy's clicks, mutations default-off in production until then. S081 is now sole READY: persisted versioned organization pricing policy replacing calculation-only preview as the governed source of the tap-to-apply markup suggestion, preserving the Dec 11 decision (fresh estimates 0%, never auto-apply; legacy org default is the fallback suggestion). Bounded contract in `docs/architecture/S081_PERSISTED_ORGANIZATION_PRICING_POLICY_PLAN.md`: one active effective-dated version, rollback-as-new-version, append-only audit, applied-policy snapshot on explicit draft apply, additive schema only. Implementation auto-starts once the governance PR merges; it is not implemented yet. Beta posture unchanged: founder dogfooding only.

## S076 SLO instrumentation — DONE; S077 retry/dead-letter operator controls — READY (2026-12-23)

S076 product SLO/error-budget instrumentation is DONE (2026-12-23): implementation #1561 (`d6066183`), scenario #1565 (`102da885`), capture-race repair #1566 (`3273e704`); staging promoted to `7fb6491110ee73400c8d46258fed88593a0cca3c` with `/ready` `slo` block covering 7 journeys; retained full non-production `s076` Beta Evidence run 51287476172 PASSED (full/staging/synthetic TEST Org, exact SHA correlation, Overall PASS). S077 is now sole READY: governed retry/dead-letter operator controls over the existing Athena, email (S074), supplier, and scheduled-job seams, which today have durable retry state but no operator inspect/replay/audit surface (supplier/scheduled runs are logs-only). The bounded contract (`docs/architecture/S077_RETRY_DEAD_LETTER_OPERATOR_CONTROLS_PLAN.md`) is org-scoped owner/admin redacted inspect, guarded replay/dispatch-now/rerun only where provably safe, terminal email mark-reviewed plus re-issuance guidance (never resend; payload wipe preserved), a `background_job_runs` ledger, and append-only `operator_action_audit` — additive schema only, no cross-tenant operator, no password-reset row visibility. Implementation auto-started 2026-12-23 from merged main `6592f6ad` on branch `feat/s077-retry-dead-letter-operator-controls` (operator API + `/athena/operations` page, additive migration `20261223120000_add_operator_controls`, mutations flag-gated default-off); staging promotion, migration apply, and retained synthetic evidence remain before DONE, and the production migration approval click remains Billy's. Beta posture unchanged: founder dogfooding only.

## S065 project planning and quantity-takeoff MVP — DONE (2026-12-22)

Project-scoped quantity takeoff built on branch `feat/s065-project-takeoff-mvp` (S065 DONE 2026-12-22 on retained full `s065` Beta Evidence run 51231358501 PASS on staging `719fed86`; S076 has since reached DONE and S077 is now sole READY; plan `docs/architecture/S065_PROJECT_PLANNING_TAKEOFF_MVP_PLAN.md`): contractor-entered dimensions/quantities per line (area/linear/count/volume/direct), server-recalculated quantities with inspectable formulas reusing the assembly measurement contract, immutable versioned revisions (edit appends a revision and returns to draft), review step as verification, and explicit reviewed application into a draft estimate through the existing Estimate Engine reviewed-add path with `takeoff:<id>:r<revision>:<lineKey>` provenance sourceKeys. API under `/api/v1/projects/:projectId/takeoffs` (`crm.read`/`crm.write`); project-overview panel in web. Additive migration `20261222120000_add_project_takeoffs` (three org-scoped forced-RLS tables, revisions/applications insert-only, portal denied) — staging migration applied and retained authenticated evidence passed (run 51231358501: UI create, revision immutability, draft-apply refusal, reviewed apply with provenance, reload, technician/portal/foreign denial). No plan parsing/AI measurement, no pricing-policy change.

## S055 contract signature certification — implementation (2026-12-21)

Bounded `s055` Beta Evidence scenario built for the READY S055 sprint (38 checks: contract creation refusals, cent-exact freeze with cent-rendered contract pages, portal review/signature with attribution, terminal-refusal and concurrent sign/void fail-closed, audit history, staff refresh, signed/voided PDF truth, technician permission failures, session-scope and cross-tenant denial, ADR-007 no-overclaim copy; staging synthetics only, no new secret names). Scope interpretation: no customer decline or contract expiry exists on main and neither is claimed; staff void is the terminal-refusal path. Reproduced voided-state copy defects repaired: portal contract page no longer renders "Signed on Not recorded" for voided contracts, and the staff completion status distinguishes voided from awaiting signature. S055 is not DONE until the retained full `s055` staging run passes after merge + staging promotion. Repair (2026-12-22, branch `fix/s055-portal-post-proxy`): the retained full run 50985323241 failed at portal proposal acceptance with HTTP 405 because the web customer-portal catch-all route exported only `GET` while the scenario POSTs accept/sign refusals to it. The route now forwards POST only for the three backend portal-session mutations (proposal accept/decline, contract sign) with the JSON body, behind the staff proxy's same-origin mutation guard, stamping server-observed signature IP/UA attribution like the portal server actions; every other POST stays 405 (S068/S069 negatives preserved, redeem/access-token endpoints stay off the portal-cookie surface) and backend customer/tenant scoping is unchanged. S055 remains not DONE until this repair merges, staging is promoted, and the retained full `s055` run passes.

## S058 invoice/payment certification — implementation (2026-12-21)

Bounded `s058` Beta Evidence scenario built for the READY S058 sprint (invoice readiness/creation/issue, partial/full payment, derived overdue, voiding, permission failures, staff/customer presentation, foreign-invoice denial; staging synthetics only). Reproduced defect repaired in `CrmService.createPayment`: payments on paid/voided invoices and recorded payments exceeding the remaining balance now refuse `409` under the invoice row lock (concurrent final payment fails closed; no overpayment). S058 is not DONE until the retained full `s058` staging run passes after merge + staging promotion.

## Project Documents multi-file upload (2026-12-21, branch `feat/documents-multi-upload`)

Project Documents accepts several photos/PDFs in one selection (picker `multiple`, drag-drop assigns dropped files, batch capped at 25, each file capped at 4MB by the server-action request limit, sent one bounded request per file) and attaches them in one pass with a per-file uploaded/failed list, replacing the 25 one-at-a-time uploads the Condo #3 photos took Dec 19. The batch authorizes once before the first file — session, tenant-scoped project-file preflight, and `crm.write` — then reuses the existing per-file Storage + metadata path with the same orphan cleanup, so gates are exactly as strong as single-file upload (which still works as a batch of one). Batch sequencing lives in `web/src/lib/project-document-upload-batch.ts` with executable tests (batch success, per-file failure not hiding successes, single-file, authorization refusal uploading nothing). Staging proof with synthetic files owed after merge + promotion.

Update 2026-12-30 (Lane B, field-offline packet decision 5): a batch with failures no longer resets the form or clears the selection. Failed files stay held in the upload component with a retry that re-sends only them (successes cannot duplicate; oversize files are not held because retry cannot succeed), and the selection clears only when nothing failed. This is live bug-fix behavior, not gated, and adds no offline promise — held files live in component state and navigation drops them; queueing uploads offline remains the founder scope decision in `docs/field-offline-decision-packet-2026-12-26.md`. Signed-in Render staging proof owed after merge + redeploy.

## S074 durable auth/portal email delivery — DONE (2026-12-20)

CI-generated secret rotation (Billy approved; values generated/masked in-job, never seen) closed the sealing-key gate: staging sealing key run 50688624187, production sealing key run 50689138533, `CRON_SECRET` production+GitHub sync run 50689437060 — all SUCCESS (fix PR #1501 merged as main `1acb36c4`). Staging redeployed at `ab861af1` (`/ready` 43); retained synthetic proof PASS — invite 201, reset 200, portal 201, three `email_outbox` rows sent with provider IDs, sealed payload cleared. Production redeployed after each rotation (`/ready` 43); manual dispatch run 50689763787 `status ok, skippedConfiguration false`; first post-sync scheduled run 50691002487 succeeded 2026-12-20 22:51 UTC (scheduled spacing not yet observed at 10 minutes). S074 is DONE (see `docs/SPRINT_BACKLOG.md`); no customer records touched.

## S057 mobile field execution certification — DONE (2026-12-20)

Retained full non-production `s057` Beta Evidence run 50688110226 PASSED 30/30 on staging `ab861af1` against the synthetic TEST Org, certifying the technician's mobile field day end to end (assigned-only visibility, 390/768 job context and completed context, lifecycle success/refusal matrix, visible pause refusal, attributable notes, retry safety, audit events, role separation). Three earlier runs failed on evidence-script defects only — route-announcer alert selector (PR #1497), note-id read (PR #1498), CSS-uppercased completion label (PR #1499) — each repaired with contract tests and re-promoted to staging with the nine-file delta preserved. No product behavior changed. S057 is DONE (see `docs/SPRINT_BACKLOG.md`); beta posture unchanged, founder dogfooding only.

## S056 dispatch 390px horizontal-overflow fix (2026-12-19, branch `fix/s056-dispatch-390-overflow`)

Beta Evidence run 50548058839 failed the S056 responsive gate on `/dispatch?view=all&q=…` at 390px (scrollWidth 485 > clientWidth 390; 18/20 checks true, Dispatch/Field visibility unproven). Root cause: the mobile work-queue card in `dispatch-work-queue-table.tsx` is a grid item without `min-w-0`, so its automatic minimum size was the min-content of its nowrap `truncate` customer/project/job strings beside the shrink-0 status badge — a long customer name widened the page instead of truncating. The card, the schedule board's planning-tray aside, and both board group sections (same grid-item pattern) now carry `min-w-0`; a contract test in `dispatch-workspace-contract.test.ts` pins the guard. No backend, schema, auth, or money behavior changed. The fix merged as PR #1490 (`56367a31`), staging was promoted to `efe08088` (nine-file delta preserved, aliases manually repointed after ~15 minutes of lag, `/ready` schema 43), and retained full `s056` Beta Evidence run 50551630512 PASSED 20/20 on staging including Dispatch and Field visibility at 390px. S056 is DONE (see `docs/SPRINT_BACKLOG.md`).

## Bug-class audit Step 7 Suite A: policy-matrix PR-gating test (2026-12-19, branch `test/policy-matrix-suite-a-step7`, PR #1480)

Dec 19 bug-class audit fix-order Step 7 Suite A (Sweep 5; Billy approved Dec 19, 2026): `app/tests/policy-matrix/matrix.ts` declares every public table's RLS/force-RLS flags and exact policy inventory (120 tables, 311 policies), with behavioral select/insert/update/delete expectations across 14 session planes (anon, owner, admin, dispatcher, estimator, technician, viewer, foreign tenant, disabled membership, portal, login-lookup, Resend webhook, background, service) for 40 highest-risk tables (money, tokens, memberships, project files, invoices/payments, jobs/crew/site visits/expenses, settings/brand, invites, Athena core, email journal; 2,240 cells); the other 80 tables are declared pending with reasons and still inventory-enforced. `app/tests/policy-matrix.integration.ts` runs in the existing PR-gating `test:integration` job: a completeness guard diffs `pg_tables`/`pg_policies` against the declaration (new tables/policies cannot ship undeclared; guard failure demonstrated by removing the invoices entry), behavioral cells execute against real migrations in rolled-back transactions, and session-issuance proofs cover disabled/no-membership rejection, background identity, and the provisioning plane. Twelve KNOWN-GAP findings are tagged in the matrix with actual behavior asserted, not blessed — notably portal sessions can select org-wide estimates/payments/billing/email journal/Athena org memories/settings, foreign administer sessions can reach any user's TOTP/reset-token rows, technician DB write breadth exceeds app RBAC via `current_app_can_write()`, dispatcher membership writes exceed `team.manage`, and estimator crew-member writes fail closed through the membership subquery. Suite B (local Supabase CI + staging Storage probe) remains separate future work; Storage drift coverage depends on the Step 4 scheduled bucket/policy verification (PR #1477, in flight), and no scheduled Storage drift check exists before it merges. No schema, policy, or production behavior changed.

## Bug-class audit Suite B: Storage policy-matrix probe (2026-12-21, branch `forge/policy-matrix-suite-b`, local only)

Suite B (Sweep 5 remainder; Billy confirmed Dec 21, 2026 local-only, no push/deployments) implemented on top of Suite A: shared probe `scripts/storage-policy-matrix-probe.mjs` asserts the declared Storage shape (exactly one private `project-files` bucket, zero Storage policies) and runs the anon / authenticated (synthetic user created and deleted by the probe) / service-role download/list/upload/overwrite/delete matrix over synthetic `policy-matrix/<run-id>/` objects, deleted and verified gone even on failure, secret values never printed. Local lane `.github/workflows/storage-policy-matrix-local.yml` boots a disposable Supabase stack on PRs touching storage code/migrations (bucket created per declared spec, `pg_policies` inventory via the Step 4 verifier SQL; app migrations not applied — Suite A rehearses them — with a fail-closed guard if a migration ever references the storage schema). Staging probe `.github/workflows/storage-policy-matrix-staging-probe.yml` runs nightly plus dispatch in the staging environment, staging ref pinned and production refused, BLOCKED fail-closed naming the secret until Billy provisions `STAGING_SUPABASE_ANON_KEY` / `STAGING_SUPABASE_SERVICE_ROLE_KEY` in the GitHub staging environment. App-layer companion: 20 new behavioral web tests (project-files proxy 5, brand-assets proxy 4, settings upload/remove 4, project document upload/delete 7) prove foreign/read-only (technician) calls are refused before any service-role touch, joining the existing receipt-proxy tests. Local evidence Dec 21: probe unit tests 15/15 (fake Storage/Auth surface, incl. leak/rogue/delete/list drift), companion 20/20, staging target correctly BLOCKED exit 2 with secrets absent. Not yet landed and neither lane has run where it runs (no Docker in the authoring VM; staging secrets unplaced), so FLOW_PROOF_BACKLOG §5 keeps both lane boxes unchecked until green CI/staging runs; no schema, policy, or production behavior changed.

## Bug-class audit Step 5: hardening batch (2026-12-19, branch `fix/hardening-batch-step5`)

Dec 19 bug-class audit fix-order Step 5 (findings 9, 10, 11 subset; Billy approved Dec 19, 2026 01:59 EST). Project-file metadata create now requires the server-generated `<projectId>/<uuid>-<name>` storagePath for that project plus its matching Supabase object URL in the declared `project-files` bucket (origin-pinned when `SUPABASE_URL` is configured) — arbitrary/cross-project paths and stored-URL injection are 400s; Documents/intake flows unchanged. Brand-asset proxy and settings delete/supersede re-pin DB `storageBucket`/`storagePath` to the declared bucket + own-org generated path before any service-role touch. Env split-brain closed by removal: `NEXT_PUBLIC_SUPABASE_STORAGE_BUCKET` and `SUPABASE_STORAGE_BUCKET_PUBLIC` are no longer read anywhere in web (bucket pinned `project-files`, reads pinned private-proxy) because every other storage path already hardcoded that bucket — a differently-named/public deployment was already split-brained; Step 4's nightly verifier still asserts the dashboard/env state. Finding-11 subset: intake + settings-orphan storage-remove `{error}` results are checked and logged (ambiguous-outcome preservation unchanged), Supabase auth/session `{error}` logged server-side at proxy/session/team-time (session-missing stays silent, shapes unchanged), ABC pricing-enrichment catch logs `abc_stored_catalog.pricing_enrichment_failed` (shape unchanged, no invented prices), PDF-logo fetch/verify failures log reason/status only. Follow-ups noted in PR: 26 page-level `.catch(() => null/[])` sites and Stripe/QuickBooks/email-name-only items.

## Bug-class audit Step 4: storage bucket/policy verification (2026-12-19, branch `fix/storage-bucket-policy-verification-step4`)

Dec 19 bug-class audit fix-order Step 4 (finding 3 + finding 10 env split-brain; Billy approved the fix order Dec 19, 2026): `.github/workflows/storage-bucket-policy-verify.yml` + `scripts/storage-bucket-policy-verify.mjs` assert nightly (08:07 UTC) and on dispatch, separately for staging and production, the declared Storage state — exactly one bucket (`project-files`), `public=false`, RLS enabled on `storage.objects`/`storage.buckets`, zero Storage RLS policies — via one read-only SELECT with `default_transaction_read_only=on`, project-identity verification before connecting, credentials via `PG*` env only (never argv, never printed), and a `surface | expected | actual` diff on mismatch. Absent secret, unverifiable identity, or failed query is BLOCKED (exit 2), never a skip-as-pass. Env split-brain: `NEXT_PUBLIC_SUPABASE_STORAGE_BUCKET` / `SUPABASE_STORAGE_BUCKET_PUBLIC` GitHub variables are asserted by presence/match only (values withheld); Vercel values are unreadable from Actions, code defaults are pinned by test, and removing the env override is Step 5 input. Staging uses existing `STAGING_DATABASE_ADMIN_URL`; production dispatch (`include_production=true`) uses existing `DATABASE_ADMIN_URL` behind Billy's production-environment approval. Scheduled production is BLOCKED until Billy provisions repo-level `PRODUCTION_STORAGE_VERIFY_DATABASE_URL` (ideally a read-only role) — the production environment's per-run approval cannot run unattended, so until then production storage state is verified only on approved dispatch. Not wired into `/ready`; no writes, no new secrets created by agents. Live verification owed after merge: staging dispatch from main (staging environment branch policy is main/staging, so the PR branch cannot run it), then production dispatch with Billy's approval click. Coverage: 18 unit tests (pass, public-bucket, extra-policy, missing/extra bucket, RLS-off, absent-secret BLOCKED, env divergence without value printing, identity guard, read-only SQL, workflow contract, code-default pinning). Update Dec 21, 2026 (#1477 follow-up): staging dispatch run 50741706576 PASS (production jobs skipped, `include_production=false`); scheduled production still BLOCKED because repo secret `PRODUCTION_STORAGE_VERIFY_DATABASE_URL` does not exist (names-only verified) and the production environment's required reviewer is Billy, so production dispatch cannot be agent-approved. The provisioning path is now the CI-generated secret-rotation extension: `storage-verify-reader-staging-rehearsal` (staging environment, creates/proves/drops `tradeos_storage_verify_reader`, stores nothing) then `storage-verify-reader-production` (production environment — Billy's one approval click — creates the least-privilege reader, proves it over the session pooler, stores the repo secret names-only verified), after which nightly scheduled production verification runs unattended. Until that click, production storage state is verified only on Billy-approved dispatch.
## can_write residue narrowing Option 1 (2026-12-21, branch `fix/current-app-can-write-narrow`)

Billy approved Option 1 Dec 21, 2026. Policy-only migration `20261225120000_current_app_can_write_residue_narrowing` (manifest 117; no table/column/row change, forced RLS untouched, helper not redefined) narrows the 28 effective policies / 27 tables Dec 19 Lane 3 left on `current_app_can_write()`: Bucket A operations writer (13 tables incl. price-bearing children of narrowed parents), Bucket B costbook manage owner/admin (6 tables; dispatcher/estimator leave), Bucket C feature flags owner/admin + portal-session staff clauses operations (hash/redemption clauses preserved), Bucket D action splits keeping technician comment/activity insert, per-user recent/saved, and org-inbox notifications, plus supplier price-update enqueue to operations. Policy matrix: 10 residue tables promoted pending→behavioral (51 behavioral tables, 2,856 cells) and portal-session technician cells flipped; remaining residue covered by `app/tests/can-write-residue.rls.integration.ts`. Local prep only at writing: staging apply, staging RLS proof, and Billy's production-environment approval click remain owed in the land sequence.
## KNOWN-GAP Lane 3: technician/dispatcher/users/estimator-crew RLS hardening (2026-12-19, branch `fix/known-gap-lane3-rls`)

Suite A policy-matrix findings (PR #1480; Billy approved the KNOWN-GAP lane Dec 19, 2026) closed at the DB layer by policy-only migration `20261219070000_known_gap_lane3_rls_hardening` (manifest 104; no table/column/row change, policy names/commands unchanged): GAP-TECHNICIAN-WRITE — customers, projects, project files, estimates + lines, proposals, contracts, change orders + billings, invoices + lines, payments and site visits move from `current_app_can_write()` (which includes technician) to `current_app_can_write_operations()` (owner/admin/dispatcher/estimator, the crm.write/billing.write/documents.manage holders); technician notes/activity field writes keep `can_write`, portal policies untouched. GAP-DISPATCHER-TEAM — membership writes require owner/admin or provisioning (dispatcher membership reads for dispatch/crew pickers unchanged), and `AdminDashboardService.update/removeOrganizationMember` now fail closed 403 for dispatcher/estimator instead of relying on the broader `requireOrgAdmin` gate. GAP-USERS-INSERT-FOREIGN — `users` insert is provisioning-plane only (every real creation flow already provisions there) and user update requires self, provisioning, or owner/admin of the target user's org. GAP-ESTIMATOR-CREW-MEMBER — crew write role lists align with the service manager set owner/admin/dispatcher across crew groups, members, job and site-visit crew assignments, so estimator crew writes deny consistently instead of insert/update failing on membership-RLS visibility while delete succeeded. Shared helpers `current_app_can_write()`/`current_app_can_administer()` are deliberately not narrowed (dispatcher company/settings writes and technician field writes ride them). Staging migration proof and Billy's production-environment approval click remain owed after merge; Suite A tag-flip cells are listed in the PR body for #1480's rebase.
## KNOWN-GAP Lane 1: TOTP + reset-token RLS binding (2026-12-19, branch `fix/gap-totp-reset-binding`)

Policy-matrix Suite A gaps GAP-FOREIGN-TOTP / GAP-FOREIGN-RESET closed at the database layer: migration `20261219080000_bind_totp_and_reset_token_rls` (manifest 105) replaces the unbound `current_app_can_administer()` allowance on `user_totp_credentials` (now self-only; no admin flow exists) and `password_reset_tokens` (now self or the pre-auth login-lookup plane; still no delete policy). Reachability was defense-in-depth (server-only app role, server-set GUCs, no API/Athena/web path reads another user's rows), but RLS is the tenant backstop. `AuthService.login()` now binds `app.user_id` after password verification and before the TOTP scaffold check, which previously ran under login-lookup alone and silently saw zero rows. Coverage: `app/tests/totp-reset-token-rls.integration.ts` 27/27 on disposable Postgres (22 failed pre-fix), migration contract test, auth service suite. Staging migration proof + production migration approval (Billy's click) follow merge; policy-matrix tag flips follow #1480 merging.

## Bug-class audit Step 1: XS silent-failure logging (2026-12-19, branch `fix/audit-logging-xs-step1`, PR #1474)

Dec 19 bug-class audit fix-order Step 1 (findings 2, 5, 6, 7; Billy approved Dec 19, 2026): four silent-failure sites now emit one structured server-side log per failure with user-facing messages, status codes, and redirects unchanged. Receipt Storage upload and confirmation bare catches in `web/src/app/actions/job-expenses.ts` log org/job/expense IDs + error name/message/stack; Resend webhook logs `email.resend_webhook_not_configured` (reason only, never the secret) and `email.resend_webhook_journal_failed` (event type/id, retryable flag, error + cause; never payload/recipient); portal redeem logs backend exchange failures (error, or status on backend 5xx; never the token; 4xx bad-token stays unlogged); receipt download proxy logs the storage error (and size-mismatch) before the same 404, matching sibling proxies. No secrets, tokens, payload bodies, file contents, signed URLs, or customer PII in logs. The shared web logging helper + 49 generic sites remain Step 2. Coverage: 7 new tests reproduced failing pre-fix; web suite 1427/1427, resend webhook suite 11/11, both tiers `tsc --noEmit` clean.

## KNOWN-GAP Lane 2: portal session scoping (2026-12-19, branch `fix/portal-session-scoping`)

Policy-matrix Suite A (PR #1480) portal gaps closed at the DB layer by additive migration `20261219060000_scope_portal_session_rls` (manifest 103; no column change, `/ready` stays 42): nine restrictive SELECT policies scope portal sessions to own-customer estimates/estimate lines/payments and deny portal sessions organization_billing, email_delivery_messages/events, athena_memories, and raw organization_settings, preserving only the `logoUrl` settings_asset_uploads row the portal PDF logo loader reads (settings decision + reachability trace in the migration header; staff/background/webhook planes unchanged via `IS DISTINCT FROM 'portal_customer'`). Reproduce-first integration coverage in `app/tests/portal-session-scoping.rls.integration.ts` (3 portal tests failed pre-fix on local Postgres 16 with all 102 prior migrations, 5/5 pass post-fix). Policy-matrix tag flips are listed in the PR body for #1480 to apply; staging migration proof + Billy's production-environment approval click remain owed after merge.
## S074 durable auth/portal email delivery (2026-12-18, branch `feat/s074-durable-email-outbox`, IN_REVIEW)

Transactional outbox for team-invite, password-recovery, and portal-access email: issuance and sealed delivery intent commit atomically (`email_outbox`, migration `20261219160000_add_email_outbox`, manifest 106 (renumbered after KNOWN-GAP 103/104/105 on Dec 19 rebase), `/ready` contract 42→43 pairs); AES-256-GCM payload sealing under the dedicated `EMAIL_OUTBOX_SEALING_KEY` (Billy's Dec 18 decision — he places distinct staging/production values himself on `tradeos-costbook`; agents never handle it), `seal_key_id` rotation, fail-closed when absent; stable provider Idempotency-Key, no re-issue-on-retry; S038 bounded retry/dead-letter; #927 journal correlation inside completion; forced RLS insert-only + SECURITY DEFINER dispatch. Immediate dispatch common case; retry cadence per Billy's Dec 19 16:00 EST decision (Forge recommendation): GitHub Actions `email-outbox-dispatch.yml` calls the dispatch endpoint every 10 minutes (`*/10 * * * *`) so reset retries land inside the 30-minute TTL, because Vercel Hobby legacy Cron is limited to once per day (more frequent expressions fail deployment) — `app/vercel.json` keeps the daily `0 12 * * *` entry as platform backstop. The workflow needs the repo-level GitHub secret `CRON_SECRET` (same value Billy configured in Vercel; names-only check Dec 19: not provisioned in GitHub repo/environment secrets) — until he places it, scheduled runs record BLOCKED with a warning and the daily backstop applies; rollout does not block on it. Key placed by Billy (Production + Preview/staging branch-scoped, names-only verified Dec 19 ~15:58 EST after Preview scope fix); synthetic staging proof owed after merge + staging migration apply. CodeRabbit repair round (PR #1472): the exact provider request is frozen into the sealed payload at enqueue (or before first send when enqueue-time config was incomplete) so retries are byte-identical under the original Idempotency-Key; `concurrent_idempotent_requests` retries while `invalid_idempotent_request` dead-letters distinctly; the dispatcher reads the clock per row, stops starting sends when the 5-minute claim lease cannot cover another send (unstarted rows released to pending, attempt unburned), and dead-letters retries outside Resend's 24-hour Idempotency-Key retention window (`idempotency_window_expired`, no re-issue). Production rollout order: the production migration workflow refuses non-main refs (`scripts/verify-production-migration-target.mjs`), so the additive migration cannot be applied from the PR branch before merge, while Vercel builds and promotes production from `main` automatically — serving the merged code before the migration lands would make issuance insert into a missing `email_outbox`. The staging migration workflow is likewise main-only (`deploy-staging-migrations.yml` rejects non-main refs) and the feature branch is not auto-deployed, so no approved path applies this migration to staging before merge — staging proof is therefore not a pre-merge gate unless such a staging-only path is separately approved and built. Required sequence: merge at the bar and immediately hold/roll back the production alias on the previous deployment so the new deployment does not serve production traffic; dispatch the staging migration workflow from `main`, promote staging, and run the synthetic invite/reset/portal dispatch proof; Billy then approves the production-environment migration run triggered by the merge (his click — additive migration + app-role provisioning); verify `/ready` (43 pairs) on the new deployment; only then promote the new deployment to the production alias. Issuance attempted in any gap fails closed (the enqueue insert rolls issuance back, so no link exists without a delivery record), but the alias hold is required — never rely on the gap. S074 is IN_REVIEW, not DONE.

## Invoice customer-facing notes field (2026-12-15, branch `feat/invoice-notes`, PR #1449)

Dogfooding gap closed: the invoice form had no notes field, so owner-supplies terms (Crowell Condo #3, Dec 14) could not be entered. Full-stack: additive nullable `invoices.notes` (migration `20261215010000_add_invoice_notes`, manifest regenerated to 102, `/ready` contract 41→42 pairs with derivation record updated); create accepts `notes`, draft update accepts it on any draft (notes-only edits included; omitted unchanged, blank clears, 2000-char cap in Zod + service normalize); DTO always carries `notes`; new/edit forms gain a "Notes for the customer" textarea, detail page shows a card when set, PDF renders a Notes section after Payment schedule. Idempotency hash includes notes only when present (Codex P2), preserving replay of pre-deploy committed requests. Staging proof owed after merge + promotion (draft with note → detail + PDF, `/ready` checkedColumns 42); production migration approval is Billy's click, same-day after merge.

## Lifecycle Low defects: proposal-only invoice pricing + malformed-ID 400s (2026-12-14, branch `fix/lifecycle-low-defects-dec14`)

The Dec 14 integrated lifecycle acceptance run (staging, TEST Org, one persisted customer→closeout chain, all stages PASS) found two Low defects, both fixed here. (1) `POST /api/v1/invoices` with `proposalId` alone 409'd with `Proposal … is not linked to estimate undefined`: `resolvePricingProposal` treated the omitted `estimateId` as a mismatch with the proposal's linked estimate and interpolated the omission into the message. An omitted `estimateId` now derives from the accepted proposal's linked estimate (lines allocate the proposal's `finalPrice`; both IDs persist; manual line items never inherit the estimate, so manual drafts stay line-editable), only a supplied differing `estimateId` 409s naming both IDs, and an estimate-less proposal with no line items returns a clean `400`. Derivation requires the proposal to be named explicitly (Codex review): a `projectId`-only request keeps its previous `400` and never prices from the latest accepted proposal on the project. (2) `GET /api/v1/invoices/undefined` and the proposal equivalent returned `500` because malformed IDs reached Prisma's UUID column; the invoices/proposals routers now carry the same `uuidPathParam` gate as jobs/expenses/crew-groups, returning the central Zod `400` for malformed `:id`/`:projectId`/`:selectionId`/`:allowanceId` params. No schema, permission, or tenant-scope change; the derived-estimate lookup keeps the existing org+project scope. Coverage: 4 new `invoices.service.test.ts` cases (proposal-only derivation, mismatch 409 without `undefined`, estimate-less clean 400, projectId-only 400 with no proposal search; suite 56/56) and new `invoices-proposals.routes.uuid-param.test.ts` (10/10), both reproduced failing pre-fix with the exact staging message/status. Staging re-verification owed after merge + promotion: proposal-only invoice create succeeds at the proposal final price; `GET /invoices/undefined` and `GET /proposals/undefined` return 400.

## Crew groups (2026-12-14, branch `feat/crew-groups`)

Crew assignment to a site visit (2026-12-14, branch `feat/crew-site-visit-assignment`, PR pending): a named crew group can now be assigned to a scheduled site visit as one unit from the Dispatch Crew groups panel (this week's scheduled visits offered as targets; assigned visits list their snapshotted members with the lead marked, removable in place). `site_visit_crew_assignments` (migration `20261214160000_add_site_visit_crew_assignments`, additive, direct `org_id`, forced RLS mirroring `job_crew_assignments`, manager-only writes owner/admin/estimator/dispatcher, portal sessions denied, one active crew per visit) snapshots the group's active members in `member_user_ids` and its lead in `lead_user_id` (migration `20261214180000_add_site_visit_crew_assignment_lead_snapshot`, backfilled from the group lead where in the member snapshot) because a site visit has no per-technician assignment primitive to compose; later lead changes do not relabel existing assignments; ad-hoc technician sets stay job-only. Write policies prove the crew group's org directly and the visit's org through the projects join (projects are org-visible to staff, so no SECURITY DEFINER probe, unlike assignment-scoped jobs). API (`dispatch.manage`, UUID-gated): `POST /api/v1/site-visit-crew-assignments`, `GET /api/v1/site-visits/:siteVisitId/crew-assignments`, `DELETE /api/v1/site-visit-crew-assignments/:id`; duplicate active assignment and empty/non-assignable crews are 409, cross-org visit/group 404, all-or-nothing in one transaction, `site_visit.crew_assigned`/`site_visit.crew_removed` activity events on the project. No Athena tool for site-visit crew assignment in this slice. Staging proof owed after merge + promotion: assign a crew to a scheduled site visit on Dispatch, verify members display, remove it, and confirm a duplicate assignment is refused.

Beta fix-list item 16 implemented per the decided design (`docs/athena/roadmap/athena-scheduling-design.md` section 3.2, Option A): named crew groups (`crew_groups` + `crew_group_members` + `job_crew_assignments`, migration `20261214040000_add_crew_groups`, direct `org_id`, forced RLS, manager-only writes, portal sessions denied) with a `dispatch.manage`-gated API (`/api/v1/crew-groups`, `/api/v1/crew-assignments`) and a Crew groups panel on the Dispatch workspace showing each crew, its members/lead, and its assigned jobs. Assigning a crew composes the existing single-technician assignment path per member inside one transaction (conflicts refuse the whole crew; already-assigned members skip; explicit lead differing from the job's lead is a 409); crew removal removes exactly the assignment rows the crew assignment created. The Athena `assign-crew` tool (`tradeos.athena.tools.scheduling.assign-crew`, `dispatch.manage`, low risk, contextual confirmation) is registered in the production tool registry over a transactional crew service that requires the canonical `CrewAssigned` event (17th catalog event, incarnation-scoped idempotency key) to persist with the assignment; crew-group creation stays Dispatch-UI-only in v1. The chat planner auto-discovers `assign-crew` and `assign-technician` from exactly-parsed explicit-identifier mutate requests (`app/modules/athena-router/assignRequest.ts`: crew/technician GUID in the message, job GUID in the message or selected scope; name-based resolution is not wired and unparseable requests stay denied), executing through the unchanged permission/security/confirmation/action-engine gates. Not yet wired: Today crew-group aggregation (Today still labels distinct people). Staging proof owed after merge + promotion: create a crew on Dispatch, assign it to a scheduled job, verify members appear as job assignments, remove the crew and verify only its assignments clear; assign a crew through Athena and verify the `CrewAssigned` event on `/athena/events`. Athena action-engine error surfacing (2026-12-14): a domain `ApiError` thrown by a tool maps by status — 409 to `athena_action_conflict` (category `conflict`, plain GUID-stripped summary), 400/422 to validation, 403 to authorization — instead of `athena_action_unknown_error` 500; 5xx and non-domain throws stay unknown with no message leak. Failure-path idempotency completion is best-effort (2026-12-14 follow-up): when the tool failure itself aborted the shared kernel transaction (duplicate-assignment P2002), the completion write throws 25P02 and must not mask the mapped conflict — the reservation rolls back with the transaction and a same-key retry re-derives the failure; success-path completion stays strict.

## Invoice detail Relationship links (2026-12-11, branch `feat/invoice-relationship-links`)

Figma-to-code reconciliation against canonical Money frames `40:2` (Invoice / Desktop / Sent Partial) and `42:8` (mobile): the designed Invoice / Relationship row (Customer, Job, Estimate, Contract) was only partially implemented — the Billing card showed Type/Customer/Job/Status, and the linked estimate was named only in progress-invoice helper text, never linked; the linked proposal was not surfaced at all. The invoice detail page now renders Estimate and Proposal relation cells as links whenever `estimateId`/`proposalId` are present (full and progress invoices alike), reusing the existing progress-only estimate read for the version label and adding no fetch. Contract relation remains unimplemented: the invoice record carries no contract link, so surfacing one needs a project-contracts read and a selection rule. DES-7 items (Viewed writer, Payment Failure, mobile Send/Open PDF) were verified already implemented (#1045). Staging visual verification owed after merge + promotion (deployments rate-limited Dec 11). The 4th Money Summary "Billing" metric from frame `40:2` (Final / Full contract value, or Progress with percent billed) now renders on the invoice detail page, derived from the existing type/percentComplete record fields with no new fetch.

## Invoice detail mobile Balance Due hero (2026-12-13, branch `fix/invoice-mobile-balance-due-hero`)

DES-7 design-lane residual verified real on `main` `1a1ac1ba`: at phone width the invoice financial summary stacked Invoice total → Paid → Balance due at equal size, so the amount still owed was third and no more prominent than the rest. With an open balance, Balance due is now the mobile hero metric — first in the stack, larger type, stronger copper tint — while `sm` and up restore the previous three-column order, size, and tint exactly, so desktop is unchanged. A zero/paid balance gets no hero, and neither does a voided invoice (its retained `balanceDue` is not money awaiting collection). Contract coverage in `invoice-workspace-contract.test.ts`; staging visual verification at 390px owed after merge + promotion.

## CRM pipeline counts reconcile with project statuses (2026-12-11, branch `fix/dashboard-pipeline-counts`)

Issue #1397: CRM proposal-pipeline lane counts could not be reconciled against the projects list. Root causes: the sent/viewed-proposal check ran before the project-status checks, so `active`/`on_hold`/`completed`/`archived` projects with a stale sent proposal leaked into "Proposal Sent"; lane helper text ("Project = lead") did not match the derived mapping (a lead with a site visit sits in Ready to Estimate); and the derivation reads are capped (50 newest proposals, 100 newest site-visit events) with no disclosure, silently misclassifying older projects into an earlier lane. Fix: the status→lane mapping is defined once in `web/src/components/crm/crm-pipeline-model.ts` — only `lead`/`estimating`/`awarded` projects occupy a lane, each exactly one, so lane counts sum to the pre-job project count in the same organization read; post-pipeline statuses never enter a lane. Lane helpers now state the actual rule, the pipeline section states its coverage, and the CRM page discloses partial coverage when either derivation cap is hit. Needs-attention ("Needs you") was audited in the same pass: items are deduped by id in `prioritizeTodayAttention` and the count is withheld (null) when any attention source is unavailable or partial, so no change was needed there. Regression coverage: full status-matrix + lifecycle-fixture reconciliation tests in `crm-pipeline-model.test.ts`, contract test updated. Staging verification owed after merge + promotion: CRM lane counts sum to the Lead+Estimating+Awarded count on the projects list.

## Sticky action bars clear the Control Dock at every dock-visible width (2026-12-11, branch `fix/1393-sticky-dock-overlap`)

Issue #1393: on mobile the sticky Continue/Create bars read as overlapping the bottom Control Dock and taps were ambiguous. Two causes: parked bars offset by the bare `--control-dock-height` token, leaving only ~3.5px between bar and dock pill at 390px; and `StickyTaskAction` went static at `md` (field job actions at `2xl`) while the dock stays fixed until 1900px, so at tablet widths the in-flow button slid under the dock and the dock intercepted its taps. Fix: every parked surface — `StickyTaskAction` (estimate builder Continue, site-visit Finish Visit), the Athena page composer, the job Athena sheet panel, field job actions, and settings toasts (previously `bottom-4`, on top of the pill) — offsets by `--control-dock-clearance` (dock height + 0.75rem), and sticky/fixed action shells go static only at `min-[1900px]`, exactly where the dock hides. Contract coverage in `control-dock-geometry.test.ts` + `sticky-task-action.contract.test.ts`; the Playwright overlap spec now asserts ≥8px bar-to-dock gap at 390px and, at 1024px, parked-action geometry only (bounding box fully above the dock with clearance mid-scroll; no click/hit-test assertion). Staging visual proof at 390px owed after merge + promotion.

## Site-visit future scheduling (2026-12-11, branch `fix/site-visit-future-scheduling-1394`)

Issue #1394: `SiteVisit.scheduledAt` now stores a planned future visit distinct from actual arrival/departure. Intake and the Project Site Visits tab offer mobile-first schedule/reschedule controls in the organization timezone; typed date/time components are validated and converted without year mutation, past scheduled times and DST-gap wall times are rejected inline, and departure must be at or after arrival. A schedule-only visit is visible on the lead/project but does not advance the lead, fabricate intake analysis, or satisfy Ready to Estimate; capture completes the same record. This is per-project scheduling only — the org-wide site-visit schedule/calendar remains known feature-gap item 15. Staging proof is owed after merge and promotion.

## Dispatch week calendar shows scheduled site visits (2026-12-11, branch `fix/dispatch-site-visits-1401`)

Issue #1401 (the remaining #1396 site-visit criterion, unblocked by #1394's `scheduledAt`): the Dispatch week board now renders scheduled site visits alongside multi-day jobs and dated tasks, on the correct organization-local day with the scheduled time, visually distinguished by a "Site visit" badge and Scheduled/Captured status. New org-wide read `GET /api/v1/projects/site-visits` (`crm.read`, org-scoped through the project relation in the existing auth/RLS session stack, bounded `limit` 1..100) takes an inclusive `scheduledFrom`/`scheduledTo` instant window analogous to the task feed's `dueFrom`/`dueTo`; only visits with a scheduled time return, captured visits keep their slot labelled Captured, and clicking a visit reaches its project (Site Visits tab) and its job when linked. Boundary behavior matches jobs/tasks: a visit at the range start or the last millisecond of the week renders, one at the exclusive range end does not. A visit-feed failure degrades the board to jobs/tasks only, same as the task feed. Staging visual proof owed after merge + promotion.

## Project status → Completed crash fix (2026-12-11, branch `fix/project-completed-crash`)

Setting a project status to Completed crashed the project page ("This page couldn't load") and stranded paid demo projects at Awarded. Root cause chain: the Lifecycle status dropdown offered every canonical status, the shared transition contract only allowed `active -> completed` so `awarded -> completed` was rejected with a 409, and `updateProjectStatusAction` let that error propagate into the Next error page. Fix: `awarded -> completed` is allowed directly (small jobs are won, done, and paid without an `active` phase; `lead`/`estimating -> completed` remain rejected), the dropdown offers only the current status plus valid next states via `canTransitionProjectStatus`, and a rejected or failed status change redirects back with a fixed `statusError` notice instead of crashing. No permission, schema, or tenant-scope change. Regression coverage: domain transition tests, `projectsController.updateStatus` awarded->completed + invalid-transition 409 tests, and web contract tests pinning the dropdown filter, action catch, and notice copy. Staging verification owed after merge + promotion: an awarded project can be set Completed from Lifecycle status and the page reloads showing Completed; an invalid transition attempt shows the notice with the status unchanged.

Crew assignment (Dec 11, 2026): Dispatch "Assign crew" is a member picker over the existing project task-assignees list (no raw UUID in the normal path), and assignable crew roles are `technician`/`owner`/`admin` — assigning the owner previously returned HTTP 409, so a solo contractor could not assign crew. `dispatcher` remains office-only with a role-naming 409.

Dispatch week calendar (#1396): the week board spans multi-day jobs across every organization-local day they occupy (clipped at the visible range with continuation labels) and renders dated project tasks alongside jobs. `GET /api/v1/jobs` schedule-range filters use overlap semantics so jobs starting before the window but running into it are returned; the org task feed gained an inclusive `dueFrom`/`dueTo` window. Site visits did not render on the calendar in that change (no scheduled time existed until #1394); they render as of #1401 below. Staging visual proof owed after merge + promotion.

## Truth Protocol separator-safe claim-value parsing — DES-4 leg-2 residual (2026-12-11, branch `fix/athena-claim-value-em-dash-subject`)

After the scoped-record admission fix below merged (#1388), the DES-4 leg-2 rerun still withheld the job identity+date sentence: the fixture title itself contains the claim-value separator ("Walkyougthrough Test Project — Delete Me"), so the date claim value `JOB-2026-000001 Walkyougthrough Test Project — Delete Me — 2026-11-24` was unparseable when split on the first ` — ` — the verified claim was skipped and the model's repeat of the job's own start date withheld as invented. The same class affected amounts (a material named "PVC Pipe — 10 ft" put the money search on the middle fragment). Fix: claim values parse separator-safely (`parseAmountClaimValue` / `parseDateClaimValue` in `app/modules/athena-kernel/truthprotocol.ts`) — an ISO date is the final component and its subject is everything before the last ` — `, while an amount takes the earliest ` — $` boundary whose tail is canonical (empty or ` per <unit>`), so the separator may live in the subject or in a custom unit (`Pipe — $2.00 per box — $3` binds subject `Pipe` at $2.00, not the unit's $3); amount subjects may also contain internal newlines ("PVC Pipe\nSchedule 40"), which the subject/tail match now crosses. Verification boundaries are unchanged: a fabricated price or date for the same em-dash/newline subject is still withheld, admission still requires the tenant org-stamp, and `customer-estimate` refusal is untouched. Regression tests pin all five separator shapes (date title, amount subject, newline subject, custom unit, money token inside the subject) plus their fabricated counterparts in `app/tests/athena-truth-protocol.test.ts`. Validation: truth-protocol suite 94/94; truth-protocol + truth-protocol-documents + evidence-contracts + stated-total + sendClaims + source-registry 243/243; app lint/typecheck clean; `docs:check -- --base origin/main` PASS; `docs:test` 63/63. DES-4 leg-2 rerun still owed after merge + promotion.

## Truth Protocol scoped-record admission + degrade — DES-4 leg-2 fix (2026-12-11, branch `fix/athena-truth-protocol-scoped-claims`)

DES-4 leg-2 rerun (staging `11dca934`, router-planner flag parity fixed) still failed: context assembly engaged (Dispatch Context present), but "Summarize this job…" returned a truth-protocol refusal — the job's own estimate total ($1,500.00) and scheduled date (2026-11-24) had no admitted claim records, so the grounded draft was discarded whole. Root cause: the estimates section yielded no claims at all and the dispatch date claim capped at `unverified` for want of catalog provenance a job row never carries. Fix: the tenant's own scoped records are verified-by-record — estimate total/cost amount claims (subject "Estimate v<version>", alias "estimate", per-estimate subject identity) and job scheduled-start date claims (aliases: job number, title) on documented `org-record` evidence dated at fetch time; catalog/KE admission and tenant boundaries unchanged. Contractor-chat degrade: an invented assertion withholds its sentence and is named in a "withheld as unverified" note (`truth_protocol_unverified_withheld`, ledger `withheldAssertions`) while admitted content is delivered; refusal stands when nothing admitted survives, in `customer-estimate` (D2), and for conflicting/unknown assertions. Sole-scoped-subject binding lets a genuinely subjectless continuation sentence ("It started …") bind the selected estimate/job on exact value match only — a sentence naming an unmatched subject ("JOB-999 starts …") never binds, an alias shared by several records ("estimate" across versions) binds to none of them while an explicit "Estimate v2" binds its own record, and a combined total+cost sentence checks each figure against its local field label; catalog subjects keep strict same-sentence binding. Status claims deliberately not built (exact-token status scan would refuse natural paraphrase like "complete" for `completed`; follow-up needs synonym design). Validation: app typecheck clean; Athena suites 139/139 (1,685 tests); eval 26/26. DES-4 leg-2 rerun owed after merge + promotion; second-turn provider 502/504 is a separate lane.

## Costbook UOM aliases + labor D1 + priced-row dates — in PR, not merged (2026-12-27, branch `audit/costbook-uom-dead-client-dec27`, PR #1698 held draft)

Audit lane 13/17. 584 supplier-corpus rows carry a `$/…` price unit (574 in `$/LF`/`$/SF`/`$/SQ`/`$/EA`); `normalizeCostbookUnit` stripped no prefix, so those rows never compared equal to bare spellings in the price resolver, candidate match, knowledge normalizer, or the pricing DB unit filter. Exact-rename aliases now compare (`$/LF` = `LF` = linear feet) while conversions stay distinct (SF ≠ SQ). Labor benchmarks enforce AIE-003 D1 in code: resolved/derived OEWS/ECEC rates carry `freshness` (365 days, month periods age from their first day, undated fails closed) and the D2 stale label past 12 months — May-2025 OEWS rows no longer resolve as silently current. Priced-assembly components carry per-row observation dates (2026-09-13 source snapshot; 18 pass-2 rows stamped 2026-10-18) with 90-day stale labels; rollups age from the oldest source date. The unused `resolveCostbookPrice` web client and its exclusive types are deleted (backend resolve route unchanged). No price value changed. Held draft for CI while serving is paused; not merged, not deployed.

## F3 refresh path — stale-labelled lapse + Jones & Sons fetcher + runbook (2026-12-11, branch `feat/f3-refresh-path`)

Founder decision 2026-12-11: accept the 47802 baseline lapse (2,257 rows observed 2026-09-13 lapse 2026-12-12; 707 observed 2026-09-14 lapse 2026-12-13; 224 Jones & Sons rows refreshed 2026-12-11 in PR #1382), label stale, fix the refresh path. Tracing the resolution path found aged-out retail evidence was **dropped**, not labelled: `CostbookPricingService.resolveCanonicalPrice` filtered observations to the 90-day window and `resolvePrice` rejected anything older, so a lapsed baseline row silently became a price gap. Now an aged-out retail-validation row resolves only as a stale-labelled fallback when no fresher evidence exists (`freshness: "reject"`, `confidence: "STALE"`, D2 warning "Stale price — unverified reference data, confirm before quoting", label in one-line provenance); fresh evidence always wins outright and expired negotiated quotes still leave a gap. The pricing service runs a bounded stale query only on the gap path. Refresh path: new `app/modules/costbook/supplierPriceRefresh.ts` fetcher (Jones & Sons Shopify product JSON, exact title match, Terre Haute variant or uniform price only) with structured `blocked` errors for Lowe's/Home Depot/Menards (store-scoped), Niehaus (403), and ABC Supply (account pricing; sandbox never substitutes), plus review-first runner `npm run costbook:refresh-47802` that never writes the corpus. Runbook with per-supplier provenance, 60-day cadence, lapse mechanics, identifier-rot audit (Menards 792 rows / 29 URLs; Lowe's+Home Depot Top-100 sample 0 verified) and corrected-identifier worklist: `docs/operations/f3-supplier-price-refresh-runbook.md`. Follow-ups: scheduled-sync wiring with material mapping, store-set live sessions or quotes for blocked suppliers.

## Job detail payload carries assignedTechnicians — DES-4 D1 fix (2026-12-11, branch `fix/job-detail-assigned-technicians`)

DES-4 four-width staging acceptance found the job Athena workspace crashing for every job and role: the route maps `job.assignedTechnicians`, but `GET /api/v1/jobs/:jobId` returned `assignments` with no `assignedTechnicians` key (only the dispatch list serializer emitted it), while web `FieldJobDetail extends DispatchJob` declares the field required. The detail DTO (`toJobDTO`) now emits `assignedTechnicians` in the same active-assignment shape as the dispatch list via a shared serializer, `JobDTO` declares it required, and a contract test asserts the real `getById` payload (including the wire JSON map the route performs and the empty-array unassigned case). Four Athena tool contract fixtures that constructed `JobDTO` without the field now include it. No permission, lifecycle, schema, or RLS change. Validation: app typecheck clean; jobs/dispatch/Athena-contract suites 230/230. Staging acceptance rerun owed after merge + promotion.

## Job Athena denied role redirects instead of crashing — DES-4 D2 fix (2026-12-11, branch `fix/des4-denied-role-redirect`)

DES-4 acceptance rerun (after the D1 fix merged as #1380 and Promotion 20) passed the owner at all four widths, but an unassigned technician opening the job Athena workspace still got the app error boundary instead of the designed redirect to `/field?job=…`: the scoped job API correctly returns 404 for a job outside the technician's access, and the route awaited `getFieldJob` before `canUseJobAthena`, so the throw happened before the redirect logic could run. No workspace data leaked. The route now catches a 404/403 from the job detail fetch and routes by role via the new pure `jobAthenaNotVisibleRedirect` helper (`web/src/lib/athena-job-access.ts`): technician → `/field?job=<jobId>`, other denied roles → the job page (the existing `role_not_permitted` path), manager roles (owner/admin/dispatcher, granted for any org job) → `notFound()`. Non-404/403 failures still throw, and the authorized flow is unchanged. Regression coverage: three new `athena-job-access` unit tests (technician redirect incl. URL encoding, other denied roles, manager notFound) plus a contract assertion pinning the catch in the route. Validation: focused access/contract/sheet suites 20/20, full web suite 1341/1341, eslint clean, web typecheck clean. DES-4 legs 2 and 5 rerun owed after merge + promotion (D3 context grounding is a separate defect).

## Job Athena workspace layout overlap fixed — DES-4 D4 functional fix (2026-12-11, branch `fix/des4-d4-athena-layout`)

DES-4 acceptance also found D4 layout defects in the job Athena workspace. This fix covers the functional overlap only and keeps the current two-column layout; the Figma three-column architecture (right CONTEXT USED/TRUST rail, NOT IN THIS RESPONSE section) still waits on the founder's layout choice. Desktop: the Confirm Write card rendered split around the sticky composer with its actions initially partly under the Control Dock — the composer now drops its stickiness while a confirmation card is open (card and composer stay in flow and cannot overlap) and the card scrolls itself into view above the dock (`scroll-mb` dock clearance) when it opens. Mobile sheet (390): the empty-state composer sat near the top of a mostly blank sheet because sticky positioning cannot anchor content shorter than its scroll container — the sheet panel and workspace chain are now a flex column that fills the panel, so the composer anchors to the sheet bottom and remains sticky while scrolling; the identity line truncates only the job title, keeping job number and status visible. Today compact composer and desktop two-column layout are unchanged. Validation: focused workspace/sheet contract suites 21/21 (new D4 tests failed before the fix), full web suite 1343/1343, eslint clean on touched files, web typecheck clean. Visual rerun at 1440/390 owed after merge + promotion.

## Field page settings test mock covers pdf-logo-reference (2026-12-11, branch `fix/field-settings-mock-pdf-logo`)

#1377 added a `../documents/pdf-logo-reference` import to the settings service; the field page test (`web/src/app/(app)/field/page.test.ts`) executes that service with a strict require mock, so web unit tests failed on main with "Unexpected settings import". The mock now stubs `planPdfLogoReference` / `applyPdfLogoReferencePlan` to throw if called (`getSettings` never calls them). Test-only change; no behavior change. Validation: focused field page suite 7/7, eslint clean on the file.

## Developer panel environment label — staging walkthrough fix (2026-12-09, branch `fix/walkthrough-dev-panel-env`)

Settings > Developer showed "Production" on the staging host. Root cause: the label came from `process.env.NODE_ENV`, which Next.js sets to `"production"` for every Vercel deployment (production, staging, preview), so staging was indistinguishable from production. New `resolveDisplayEnvironment` (`web/src/lib/runtime-environment.ts`) derives the label from `VERCEL_ENV` instead — `production` → "Production", `preview` off the `staging` branch (and not retargeted at production, mirroring the `staging-runtime-identity.ts` gate) → "Staging", other previews → "Preview", `development` → "Development" — with a `NODE_ENV` fallback outside Vercel and unknown `VERCEL_ENV` values falling back instead of claiming an environment. The Settings page (`web/src/app/(app)/settings/page.tsx`) passes the resolved label as `developerMeta.environment`; the Developer panel description now reads "Deployment environment for this build." Validation: new `web/src/lib/runtime-environment.test.ts` (7 tests, including the staging regression), full web suite 1320/1320, lint clean, `next build` pass, `docs:check` PASS, `docs:test` 63/63. Staging visual check owed after merge + promotion: the panel reads "Staging" on the staging host and "Production" on production.
## Estimator update-estimate tool preserves the proposed unit (2026-12-09, branch `fix/walkthrough-line-unit`, draft PR #1363)

The Dec 9 staging walkthrough found Athena proposing a labor line as 1 HR and the estimate saving it as 1 EA with no notice: `tradeos.athena.tools.estimator.update-estimate` (v1.0.0) had no way to carry a unit or a rate, so the engine silently defaulted a caller-less unit to `EA` and a custom line could not be saved at all without a unit cost. The tool is now v1.1.0 (additive): `lineItem` gains optional `unitOfMeasure` (trimmed, 1–40 chars) and `unitCost` (≥ 0), passed through to `EstimateEngineService.addLineItemAndRecalculate`, so a custom line is saved in the proposed unit; catalog lines are still priced in the target's unit, and the result summary now reports the saved unit and flags a requested-vs-saved difference instead of hiding the override. No permission change (`billing.write`, low risk, `draft_only`); no new REST route; no engine or schema change. Regression coverage: two new cases in `app/tests/athena-tools.estimator.update-estimate.contracts.test.ts` (custom-line HR preserved; catalog-target unit override surfaced in the summary). Staging acceptance owed after merge + promotion: ask Athena to add a 1 HR labor line to a draft estimate and confirm the saved line reads 1 HR, and a catalog line requested in another unit shows the saved unit with the override noted.

## Mobile bottom nav hidden at desktop widths — walkthrough P3 (2026-12-09, branch `fix/walkthrough-mobile-nav-width`, draft PR — merge SHA TBD)

Dec 9, 2026 staging walkthrough (staging 0bdd2ab3): the mobile bottom nav — the 404TradeOS Control Dock (Today / Dispatch / + / Work / More) in `web/src/components/shared/app-nav.tsx` — rendered at 1920px desktop width, where the header Primary nav already exists. Root cause: the dock `<nav>` carried no responsive visibility gate at all. Fix: `min-[1900px]:hidden` on the dock, the exact width where the header Primary nav appears (`hidden … min-[1900px]:flex`, same file) — the dock is the only primary navigation below 1900px, so hiding it at `md` (the generic mobile-only pattern) would strand 768–1899px widths with no primary navigation and no route to the More sheet (secondary nav, sign-out). No change to phone rendering; the (app) `<main>` bottom clearance and the dock-height tokens are untouched. Coverage: new test in `web/src/components/shared/control-dock-geometry.test.ts` pins the dock gate and the complementary header-nav threshold so the two cannot drift apart. Staging acceptance owed after merge + promotion: visual check that the dock is present at 390px and absent at 1920px, with the header Primary nav present at 1920px. Known follow-up: at ≥1900px the Athena page composer still parks `bottom-[var(--control-dock-height)]` although the dock is gone — a cosmetic ~5rem gap at very wide widths only, not touched here. Review P2 on this PR (Dec 10, 2026, fixed in the same PR before merge): hiding the dock also hid its More button, the only opener for the More sheet — at ≥1900px the header Primary nav renders only primaryLinks, so Brand Studio, Team & Time, and Beta readiness would have been unreachable by navigation. Fix: a header More button inside the Primary nav opens the same More sheet (same toggle, NavPill styling), and the sheet returns focus to whichever More button opened it (`moreSheetOpener` state). Test in `control-dock-geometry.test.ts` pins the desktop More control and the focus-return wiring.


## Customer-estimate send-path gate — general implementation (2026-12-04, branch `feat/send-path-implementation`, merged as #1296 `1620d882`)

Implements the merged design (`docs/athena/roadmap/customer-estimate-send-path-design.md`, PR #1278): the unified `assertSendGate` in `app/modules/proposals/service.ts` replaces the #1276 stated-total-only gate, and `buildSendClaimsForEstimate` (`app/modules/proposals/sendClaims.ts`) rebuilds amount claims from the stored estimate record at send time — catalog lines against the DB catalog (org-scoped; price compared to the catalog current price first, so an edited price is drift, kind 4, never a pass), owner-stated lines via the #1276 rebuild, no-ref lines as contractor-stated, range endpoints + allowances as contractor-stated. Enforcement at `send()` AND the two bypasses `acceptOffline()` and `resend()`; a violation refuses the whole send (409, nothing sent — no status change, no delivery row, only a `proposal.send_refused` activity event with parsed subject + value tokens). The `reviewedGate` exception (Truth Protocol, `app/modules/athena-kernel/truthprotocol.ts`, destination-gated to customer-estimate): catalog `unverified`/`stale` amounts pass labelled once the DES-10-F2 checklist is complete; `conflicting`/`unknown`/no-claim amounts refuse even after review. The verified snapshot (`SendSnapshot`: lines with per-line labels, total + total label, range labels, allowances) is frozen at each gated transition into the transition's delivery-event `metadataJson.verifiedSnapshot` — no schema change — and `getPdf()` renders the frozen snapshot lines while the customer portal renders the frozen investment amounts and labels, so an edit after send is invisible to the customer until a re-gated resend. Measured findings: DB catalog rows carry no stored provenance, so a catalog claim caps at `unverified` ("no recorded source/date") unless the AIE-006 governed registry vouches for the row's supplier (2026-12-05, design `docs/athena/roadmap/aie-006-source-authority-registry-design.md`): a resolved reviewed entry supplies `documented` provenance + the freshness datum, so the claim can reach `verified` — and D1 staleness can now fire for DB rows that resolve to a reviewed entry (price older than its D1 window, or past the entry's revalidate-by date, goes `stale`). No seeded catalog family is reviewed yet, so no seeded row verifies today; assembly lines never resolve (their leaves may carry different suppliers). lines never name a KE (vendored-JSON) item in current code, so all catalog-backed lines resolve to DB org rows; no-estimate proposals fail closed (no checklist exists to review them — build the proposal from an estimate); `varianceZero` is vacuous-true for the general branch. §12 decided 2026-12-06 (founder taps): Q1 keep any complete review however old; Q2 stale prices pass labelled after review; Q3 the review survives line/allowance edits; Q4 no-estimate proposals keep refusing, no attestation; Q5 finish the portal labels first, gate stays label-only. The edit-after-review hole (F7) therefore stands as decided behavior (the review survives edits), not a fix owed. Rollback (§11): remove the unified gate from the three call sites AND restore `assertOwnerStatedSendGate` (in git history at 42f9adb6). Validation: new `sendClaims` suite, `reviewedGate` truth-protocol tests, PDF snapshot-label tests, proposals service gate tests (incl. acceptOffline/resend/idempotent retry), web portal-label test; full backend suite, `athena:eval`, web tests, lint, build, `docs:check` — results in the PR body. `test:integration` not run locally (Docker-blocked in this VM; CI is the backstop). Staging acceptance owed after merge + promotion: reviewed catalog estimate sends labelled with the snapshot frozen in the sent event; pre-review send refuses; drifted line refuses; offline acceptance and resend re-gate; portal shows the frozen snapshot amounts with the total, range, and allowance labels; PDF renders frozen lines/labels. §12 Q5 portal labels (2026-12-06, merged as #1330 `5b1d4207`): the customer portal and staff portal preview render the frozen snapshot amounts via the shared `ProposalInvestment` component — range proposals now show both endpoints with their range labels (previously only the high end, unlabelled). Staging acceptance for the portal labels is owed with the next promotion.

## Shared Athena provider selection (ASC-005)

The Gemini adapter factory and draft capability now resolve provider mode and model from the same deployment configuration. Model defaults and the fake and disabled paths remain compatible.

## Athena monthly spend guard

The optional server deployment variable `ATHENA_MONTHLY_SPEND_CAP_USD` checks each organization’s current UTC month before new Gemini drafts after the daily check passes. It defaults to unset. A nonnegative decimal configures the guard, with zero pausing Gemini drafts. Invalid nonempty values pause Gemini drafts. Concurrent and timed-out requests can incur usage before the ledger reflects it.

The Models & Cost page shows the monthly estimate and trigger separately from daily usage and historical windows.

## Athena daily spend visibility

Athena Models & Cost shows the existing daily Gemini circuit breaker when deployment settings enable Gemini drafts. Its spend comes from recorded generation runs. The current UTC day is independent of the historical usage window. Chat identifies a zero-dollar budget as a configured pause, and a reached positive budget as resetting at midnight UTC.

## Athena model context budget disclosure

Chat identifies assembled sections withheld by Gemini’s context budget. The existing Context used panel shows the omission reason in place of the item count for each marked section.

## Athena price checks

“Price check on …” and “What’s … running these days?” route to Knowledge Engine and Costbook. Both search for the named material or work item. The existing evidence policy still governs any price shown in the answer.

## Athena estimate-line removal requests

Chat recognizes direct line-removal commands in both kernel routing modes and uses the existing unsupported-action denial. Read-only estimate questions still use the estimate context path.

## Athena permit-filing requests

Chat identifies direct permit-filing commands in both kernel routing modes and declines the unsupported action before draft generation. Advisory permit questions still use the reviewed-reference path.

## Athena pricing and preference requests

A pricing question that explicitly asks about the caller’s preferences can now use their saved preferences alongside Knowledge Engine and Costbook. The two mixed questions in the deterministic routing benchmark now select all expected context providers.

## Athena Chat evidence and request notices

Chat shows evidence states for distinct claims matched by the Truth Protocol in a delivered draft. These counts use effective states at delivery, which include the expiry re-check.

The Chat result shows Truth Protocol warnings under **Evidence notes** and operational warnings under **Request notices**. A budget pause or provider fallback is presented as a request notice.

## Athena source review status

Athena Ops displays review status from the deployed Source Authority Registry, including overdue reviews and sources still pending review. This panel reports registry metadata. Live source connectivity remains unmeasured.

## Settings sample-data cleanup (2026-12-24)

Settings no longer shows sample-data sections or invented records: Templates, Connections, Billing, Backups, and Audit Log scaffold sections are removed until live backends exist (`/settings/billing` remains the live subscription surface; live ABC controls remain under Pricing). API Keys and Security keep only live policy fields with inventories not exposed; Developer metadata is server-provided or labelled not exposed.

## Athena Settings diagnostics and model usage

Settings removes sample Knowledge Engine health figures and marks the dormant embeddings and cache controls unavailable. Administrators can open the existing diagnostics and model-usage pages from Settings. The pages label monetary telemetry as estimates.

## Athena organization draft policy

Workspace administrators can pause Athena model drafts from Settings. The kernel enforces the policy before model generation and the policy write records the actor and revision. Deterministic actions retain their existing permission and approval rules.

## Athena usage accounting

Gemini responses that report a valid prompt count and total without output subtotals can now contribute to the existing estimated-spend ledger, including blocked responses with reported input usage.

## Concurrent organization settings saves

Workspace Settings and CRM company profile saves serialize their shared JSON updates in short database transactions. Independent settings keys survive a concurrent profile save.

## Athena draft capability discovery (ASC-004)

Settings shows model draft configuration from the authenticated Athena capability
endpoint. Its versioned draft status complements the existing kernel flag and
reports configuration readiness. A live model call still depends on provider health, tenant spend, and
the request's existing authorization.

## Athena deployment configuration

The Athena kernel reads deployment flags and the daily spend-cap limit through common configuration parsers. Its internal configuration snapshot distinguishes blocked deployment flags, a disabled provider, missing Google configuration, the zero-dollar kill switch, and effective real or fake draft mode.

## Athena Settings availability (ASC-001)

Settings shows the nine disconnected Athena controls as unavailable, and
Estimating no longer offers the same disconnected automatic-estimate toggle.
The organization settings API and persisted legacy values remain compatible.
See [the settings dependency audit](modules/settings-and-operations.md#athena-organization-settings-dependency-audit-asc-001)
for the current runtime sources and defaults.

## Estimate lineItems stale proxy read — staging beta-evidence FAIL fix (2026-12-04, branch `fix/estimate-lineitems-stale-proxy-read`, merged as #1291 squash `e202596a`)

Staging promotion 12 (decision 12-A) deployed main 42f9adb6 and the orchestrator's beta-evidence runs 47327889084 and 47329739100 failed identically at `app/scripts/beta-evidence/capture-evidence.mjs:834`: the script adds a labor line ("Remove glued-down linoleum", $1,062.50) and a material line ("Flooring material allowance", $4,037.50), then GETs `/api/proxy/estimates/{id}` and requires both descriptions in `lineItems`. The GET returned 200 with one description missing, while the UI showed both lines ("2 saved lines", saved total $5,100.00), zero failed requests, zero console errors (evidence bundle artifact 15839200869). Root cause, proven by code + artifact + git ancestry: GET `/api/proxy/estimates/{id}` was browser-cached for 30 s (`private, max-age=30`, Fluid PR-2 #1149 allowlist entry `{ segments: ["estimates", "{id}"], maxAgeSeconds: 30 }`), so the script's plain `fetch()` could be served a stale pre-add response, while the UI refreshes with `cache: "no-store"` (`refreshEstimateQuery`) and shows the fresh lines. The backend read path is 1:1 and was cleared, not changed: `getById` → `toLineItemDTO` → `attachLinePriceReadiness` maps lines without filtering (#1276's stated-total changes only add the `owner-stated` readiness signal). The cache reached staging only with promotion 12 — pre-promotion staging (e99b0c89, main 106f729e, Nov 25) predates the cache commit d2117e51 (Nov 27), which is why the Nov 29 green run (46212824726) passed and both Dec 4 runs failed. Fix: (1) remove the `estimates/{id}` entry from the proxy-cache allowlist — mutable estimate detail (lines, subtotal, total) is money/counts data the allowlist's own do-not-cache rule already excludes, so it now returns `no-store`; (2) the evidence script's `readEstimateDetail` fetches with `cache: "no-store"` (the established authoritative-read pattern), so the gate stays fresh even if the allowlist changes again; (3) the builder's `refreshEstimateQuery` comment is corrected to the new premise (the no-store fetch stays as defense). Cost: repeat estimate navigations now fetch fresh (one Fluid invocation each); the 30 s TanStack `staleTime` still dedupes refetches within a session. Regression tests: `web/src/lib/proxy-cache.test.ts` now asserts GET `estimates/{id}` is never cached (fail-first proven: old allowlist returns 30), and `app/tests/estimate-engine.service.test.ts` pins the detail-read contract (labor $1,062.50 + material $4,037.50 round-trip through `getById`, subtotal $5,100). Validation: web proxy-cache suite 7/7, proxy route suite 2/2, backend estimate-engine service suite 16/16. Follow-up owed after merge: re-promotion to staging + orchestrator evidence re-run (explicitly NOT run in this lane); the PR-6 post-merge proof stays queued behind green evidence.
## Copperline PDF fidelity — DES-10 F9 (2026-12-04, branch `feat/f9-pdf-fidelity`, merged as #1281 squash `0c09a466`)

Implements the F9 gaps (G1–G10) from the DES-10 v5 verdict (`~/workspace/goals/tradeos-pr-queue-commander-zero-queue-execution-mission/hidden_files/des-10-estimate-workspace-match-v5.md`): invoice, contract, and proposal PDFs now render in the Copperline document system instead of Helvetica. G1: Space Grotesk display + Inter body embedded as subset Latin TTFs in `app/modules/documents/fonts/` (SIL OFL licenses alongside; ~121 KB total), registered per document by `registerCopperlineFonts` (`app/modules/documents/pdf-copperline.ts`, new shared module), failing closed to Helvetica when the files are missing or registration throws; `app/vercel.json` `includeFiles` carries the fonts into the Vercel bundle, pinned by `app/tests/vercel-pdfkit-bundle.test.ts`. G2: a real Line Item Table (DESCRIPTION/SOURCE + AMOUNT headings, subtitle source lines, 1 px rules; heading repeats on continuation pages, kept with the first row) in all three PDFs. G3: proposal gains the captioned project image, Photo Block, Selections and allowances (real `ProposalSelection`/`ProposalAllowance` rows), and Warranty and next steps (real `WarrantyRecord` rows). G4: proposal gains the 5-row Financial Summary (SUBTOTAL / ALLOWANCE / DISCOUNT / TAX / TOTAL); missing values render "—", never an invented $0.00. G5: invoice gains a title row with status, metadata grid, Payment focus, Scope table, and Payment schedule (the summary block is unchanged — correct by document type, including the keep-together guard). G6: contract gains a title row with status, metadata grid, Datum Navigation stage line, Scope beside a fixed-height Financial panel, stacked Terms + Customer-action, and two side-by-side signature blocks with a no-split guard. G7: header repeats on later pages; section headings keep with the first row; contract signatures never split. G8: proposal margin 46 → 48 pt (0.67 in); invoice/contract stay at 50 pt (~0.69 in, ~match). G9: every page stamped `PAGE 01 / 03` (`bufferPages: true`). G10 reconciled, not changed: "Powered by TradeOS" follows #870's customer-controlled `showPoweredByTradeOS` behavior; #870 stays open for its release evidence (logo fixture, staging visual inspection, backend env decision). Real layout bug found and fixed by the tests: PDFKit's `text()` with no x inherits `doc.x`, and the Line Item Table leaves it at the AMOUNT column — section headings and rows after a table started mid-page and wrapped in the narrow remainder; all headings/rows are now anchored at the left margin explicitly, and the shared draw functions reset `doc.x` on exit (pinned by a heading-at-48pt regression assertion). Test-helper rewrite: `app/tests/helpers/extract-pdf-text.ts` now decodes embedded-font text through each font's ToUnicode CMap (per-font, tracked via `/F<n> Tf`), replacing the latin1-only decoder that went blind on custom fonts; the two local `pdfText` copies in the branding/acceptance suites now use the shared helper. Follow-ups (not in this PR): an invoice terms field (no terms copy is rendered — the design's "Due within 7 calendar days…" text is Figma copy, not a product fact); a validated project-file storage-path contract before any service loader fetches project images (photo sections are data-gated on caller-supplied bytes — `ProjectFile.storagePath` is client-supplied and unvalidated, so fetching with the service key could reach another tenant's object); staging visual inspection of all three PDFs. Validation: `tsc --noEmit` clean; PDF suites 44/44 (`pdf-copperline`, `documents.pdf`, `proposal-pdf-layout`, `proposal-pdf-branding`, `proposal-pdf-acceptance`, `documents.pdf-company-name`, `vercel-pdfkit-bundle`); full backend suite 413/413 suites green (394 in the main run + the 21 remaining suites run separately, 2 suites passing in both; 0 failures anywhere — the single-process run never completed: run 1 was OOM-killed at suite 395, run 2 was interrupted by a runtime restart at the same point); `npm run lint` pass; `npm run build` pass; `docs:check` PASS. `test:integration` not run locally (Docker-blocked in this VM; CI is the backstop for the live-Postgres paths). Staging acceptance owed after merge.

F9 invoice PDF fidelity fixes (branch `fix/invoice-pdf-fidelity`, #870 §11 — five Dec 9 staging-verification failures): the invoice PDF title row prints the server invoice ID under the number (`InvoiceForPdf.id` required, passed from `InvoicesService.getPdf`); the "Powered by TradeOS" footer defaults ON for orgs that never saved Brand Studio document settings, with a stored `false` respected as an explicit opt-out and partial settings saves preserving the stored value (no migration — a settings row only exists after an explicit save); page-number stamping no longer opens a trailing footer-only page (PDFKit 0.20 wraps bottom-margin `text()` onto a new page, so `stampPageNumbers` relaxes the bottom margin for the stamp only) and the printed count now matches the file, pinned by page-count/stamp assertions across 1–40 line items; a rejected new-invoice submission shows a headed error summary with a visible `focus:` ring and moves focus to it, with the form staying editable and never entering uncertain-save recovery; the progress-invoice detail label reads `25% complete billed · ESTIMATE #<version>`. No Terms section added; no endpoint, schema, pricing, or tenant-access change. Staging acceptance (four-width browser pass + foreign-admin denial) still owed after merge and promotion.

## Legacy Athena settings write compatibility (ASC-003)

Organization Settings accepts writes that omit the nine dormant Athena keys.
Existing clients may still supply them, and omission retains stored data.
The Settings browser omits the dormant fields after the authenticated API advertises
write contract version 2. Older API responses retain the full-draft fallback.

## Stated-total estimates — fix-list item 17, part 2 (2026-12-04, branch `feat/athena-stated-total`, merged as #1276 `a3c6a907`)

Implements the merged design (`docs/athena/roadmap/stated-total-estimate-design.md`, PR #1275): a draft estimate built from a contractor-stated total instead of catalog prices. New Athena tool `tradeos.athena.tools.estimator.create-stated-total-estimate` (v1.0.0, `billing.write`, `draft_only`) backed by `EstimateEngineService.createStatedTotal` (reuses `addLineItemInTransaction` + `recalculate`); new `parseScopeItemsForStatedTotal` in `scopeItems.ts` (numbered-list/newline/semicolon splitting, never commas; quantity-less clauses kept as qty-1 lines; matcher not involved; scope source `Project.simpleScope`); new Truth Protocol user-supplied fact kind `amount` with evidence kind `owner-stated` (stated total/lines admitted as `unverified`, labelled "Contractor-stated — confirm before quoting", D1 stale after 12 months); owner-stated lines have null catalog refs and `sourceKey` `athena:stated-total:v1:<estimateId>:<clauseIndex>`; Price stage gains the distinct `owner-stated` readiness state; v1 suppresses the Low-margin badge for stated-total labor-only estimates ("Contractor rate — margin not applicable"). Schema: `Estimate.pricingBasis` + `Estimate.statedTotal` (migration `20261204052153_add_estimate_pricing_basis`; the `statedTotal` column is the deliberate second column beyond the design's "only one schema change" — the finalize-time variance gate cannot re-derive the anchor from the lines alone; applies via the staging gate, never applied to production here). Variance = stated − Σ lines (round2 cents) blocks draft creation AND finalization before any write; a refused creation writes nothing. The plug is contractor-named provenance only, never arithmetic. The customer-estimate destination is wired at the real draft boundary: `ProposalsService.send()` refuses (409) an unreviewed stated-total proposal or one whose variance is not $0, and passes it labelled once reviewed with variance $0; catalog proposals skip the gate. Worked case: Crowell Condo #3, $700.00 — 7 lines, touch-ups 3.875 hrs × $40 = $155 with the $75 plug (not 4 hrs). Limits: draft only; no sending, finalizing (beyond the variance gate), invoicing, payments, catalog repricing, or bulk-entry UI; the builder scope-step "Contractor total" input field is follow-up UI. Known limitations: duplicated lines lose their sourceKeys (readiness falls back to pricing basis + custom labor line); descriptions containing `. ` + capital may fail-closed at the send gate. Open founder decisions (§12) are listed in the PR body, implemented per the design's recommendations. Validation: `athena:eval` 23/23 (estimate accuracy 1.0, 16/16 — 8 original + ST-001–ST-008; aggregate 1.0; routing intent 1.0, 40/40), new `athena-stated-total` suite 19/19, tool contract suite 15/15, service/price-readiness/proposals suites green, web suite 1259/1259, lint + build pass, `docs:check` PASS. `test:integration` not run locally (Docker-blocked in this VM; CI is the backstop for the live-Postgres paths). Chat entry point (2026-12-17, §10/#1276): the tool is now reachable from Athena chat via deterministic discovery (`app/modules/athena-router/statedTotalRequest.ts`, assign-crew precedent) — explicit project GUID or selected-scope project, explicit stated total, sequentially numbered per-line amounts summing to the total to the cent; variance ≠ $0, missing/ambiguous pieces, and trailing instructions parse to null and stay denied. The contractor's own explicit numbers satisfy §12 confirmation (founder decision 2026-12-17); the draft stays review-gated and labelled, send-gate unchanged. Staging §10 acceptance owed after merge + promotion. Staging acceptance owed (design §10 items 1–6): Crowell scope on staging → 7 lines / $700 / labels / `pricingBasis` visible; Low-margin badge suppressed + note shows, badge still fires on catalog low-margin; Price stage shows "Contractor-stated rate"; customer-estimate destination refuses pre-review / passes labelled post-checklist + variance $0 at the real draft boundary; two-tenant check; no empty draft on variance refusal.

## Performance budgets — athena:perf / RT-6 (2026-12-03, branch `feat/athena-perf-budget-gate`, merged as #1270 `24747923`)

`npm run athena:perf` is implemented as a deterministic gate enforcing the context, planner, model, and tool fanout budgets, closing release target RT-6. New module `app/modules/athena-perf/` (`budgets.ts` — 12 budgets with the source of each number; `fixtures.ts` — recorded production runs; `runner.ts`) + `app/tests/athena-perf.test.ts` (9 tests) + the `athena:perf` npm script, wired into `.github/workflows/verify-repository.yml` and `.github/workflows/nightly-repository-health.yml` beside `athena:contracts`/`athena:smoke` (it also runs inside the full backend suite like `athena:eval`). The gate measures the real seams on fixture/recorded runs and fails closed when a budget is exceeded: the real context assembler (baseline admits 4 providers, 1,609 bytes / 402 tokens; oversized and aggregate-overflow sections omitted with their reasons, never admitted over budget), the real planner (recorded per-intent fanout worst 2 tool-call steps; 8 candidates build an 8-step draft; 9 and 21 candidates throw), the real budget-admission function (98,274/98,304 bytes admitted, the section grown 100 bytes past it withheld), the round-trip cap (2, third throws), and the model constants (1,024 max output tokens, `gemini-3.5-flash-lite`, $1/day spend-cap parse, 4,000-char message cap) plus a Fake-provider draft with fetch stubbed to prove no network and no key. Measured: 15/15 budget cases pass, compliance 1.0 (n=15, 95% CI [0.7961, 1.0000]) — including a token-only aggregate boundary (two sections totalling exactly 98,304 bytes but 24,577 estimated tokens) that omits on the token guard alone. One budget is PROPOSED, not sourced — max plan tool-call steps 8: no number exists in repo docs (A5/A6 plans and 13-deployment say "must define" without one); 8 is 4x today's measured max discovery fanout (2) and well below the 21-tool unbounded failure mode, runtime-enforced in `buildAthenaPlan` (fail-closed throw), and a founder may correct it with the reason recorded in `budgets.ts` + Volume 12. The planner's stale "20 tools" comment from the 2026-11-25 regression is corrected to 21 (4 estimator + 5 dispatcher + 4 office + 4 field + 4 costbook). `GEMINI_MAX_OUTPUT_TOKENS` is now exported from `provider.ts` so the gate can pin it without a live call. Fail-first: the suite failed at compile time on the two missing exports, then PLN-003 failed (9/21 candidates built plans) before the planner cap landed; the multi-provider assemblies also surfaced two real fixture defects (registry rejects duplicate provider ids; ids must be lowercase) fixed in the runner. Owner docs updated in the same PR (Volume 12 "Performance budgets — athena:perf" + RT-6 met, Athena README "Evaluation baseline", roadmap AIE-033 row + A3/A1/A2 plan rows, 13-deployment budget paragraph, `docs/CURRENT_STATE.md`, `docs/SESSION_HANDOFF.md`). Validation: `athena:perf` 9/9, `athena:contracts` 47 suites / 457 tests, `athena:eval` 23/23, planner/kernel/provider/assembler suites 126 tests, lint pass, build pass, `docs:check` PASS, `docs:test` 44/44. Full backend suite: 409 suites / 4456 tests pass on the rebased head (base `e0ee9357`). No model, provider, routing, token/spend-cap, or production config change; no migration, no schema change; floors unchanged. Staging evidence: none — deterministic backend-only change, no user-facing behavior. Next in the AIE queue after this: AIE-019 live C1 comparison (BLOCKED — no GEMINI_API_KEY in the lane env); the floor-raise proposal is a separate founder decision.

## AM-003 — mixed window + roof-flashing scope (2026-12-02, branch `feat/am003-window-scope-match`, merged as #1265 `0dffa062`)

AM-003 was the one failing AIE-031 eval case: "Install new windows and repair roof flashing." expected trade Windows and a window assembly in the top 5, but `matchScope` detected Roofing and ranked none. Root cause, two halves. (1) Classifier: `classifyScope` counted raw keyword hits whole-scope, so the secondary repair (Roofing 2: "roof" + "flashing") outvoted the lead work (Windows 1: "window"). Fixed with a clause-aware near-tie break — whole-scope scoring unchanged, so single-clause scopes behave exactly as before; when the count winner leads the first-mentioned trade by at most one hit, the scope's own ordering decides (lead work names the trade); a clear winner (margin > 1) still wins outright. (2) Ranking: even with trade Windows, no window assembly ranked — the corpus has only two window assemblies, and `searchKnowledgeRecords` counted linked-item keywords at 14 points each, so "Remodel – Bathroom – 203" and friends matched [install, roof, flashing] through one line item and outranked the package the scope names (58 vs 14). Fixed by scoring only name/category keyword matches in `searchKnowledgeRecords` — linked-item and trade keywords no longer earn 14-point matches (the trade signal is already covered by the +10 trade bonus) — plus plural-insensitive matching (`keywordsMatch`: "windows" meets "window" in keywords, description, and trade checks). The window package now ranks 2nd/3rd for AM-003. Dead ends measured and not retried: plural matching alone (14→20, still below 52), a name-overlap rerank boost (+45 to beat 58 — tuned, not principled), per-clause top-5 retrieval (window package ~11th among 20-scorers), trade-boost mechanisms (blocked by the package's Doors trade label, which `inferTrade` assigns from its linked-item majority — data, not a bug). The eval's pinned baseline assertions move with the measurement (accuracy 0.875 → 1.0, 95% CI [0.5291, 0.9776] → [0.6756, 1.0000], aggregate 0.9375 → 1.0); the floors (F1 1.0, accuracy 0.875, aggregate 0.9375) are UNCHANGED — raising a floor is a separate decision. Owner docs updated in the same PR (`docs/athena/README.md` "Evaluation baseline", `docs/athena/12-testing/README.md` RT-2/RT-3 met, `docs/athena/roadmap/aiq-intelligence.md` AIE-009/AIE-010/AIE-031/AIE-032/AIE-033 rows, `docs/CURRENT_STATE.md`, `docs/SESSION_HANDOFF.md`). Regression test added in `app/tests/knowledge-runtime.service.test.ts` (mixed scope → Windows, window assembly in top 5). Validation: eval suite 20/20 (AM-003 PASS, F1 1.0, accuracy 1.0, aggregate 1.0), `athena:contracts` 47 suites / 457 tests, benchmark 22/22, lint pass, build pass, `docs:check` PASS, `docs:test` 44/44, `pr:test` 581/581. One full-suite failure found and fixed in the same PR: the plural fix widens Costbook reference search for "window" from 48 to 55 matches (five Windows-category items + two "windows"-in-notes items, zero removed), so the pagination test's two-page assumption broke — the test now pages until the cursor runs out (25/25 in its file). Full backend suite: 405/405 suites (4416/4416 tests). No model, provider, token cap, spend cap, migration, or schema change. Staging evidence: none — deterministic backend-only change, no user-facing behavior. Next in the AIE queue after this: AIE-019 live C1 comparison (routing set growth) and `athena:perf` (closes RT-6); the floor-raise proposal is a separate decision.

## Claim-level verification — AIE-005 / AIE-003 Slice 4 (2026-12-02, branch `feat/aie-005-claim-verification`, PR #1257)

Slice 4 closes the two post-merge risks the design doc §11 named for Slices 3–4 ("Freshness at delivery" and "API and audit scope"), in the order the task set: verify first, then fill only proven gaps. (1) Freshness re-check: main already had it — `rederiveEffectiveStates` (`truthprotocol.ts`) re-derives a `verified` claim whose evidence `expiresAt` falls between assembly and response as `stale`, keeps an `unverified` claim `unverified` with the expiry in its reason, and re-derives a derived claim from its `inputClaimIds` under the §4.3 weakness order. Seven new controlled-clock tests prove it for verified, unverified, and derived claims (including the expiry-at-the-exact-response-instant boundary and a derived total re-deriving as `conflicting` / `unknown` from its inputs) — no rewrite of the re-check was needed. (2) Per-claim source coverage — genuinely missing, now implemented: a deterministic check in `verifyDraftClaims` (via the state re-derivation) that every asserted value has ≥1 evidence source. A matched claim with zero evidence sources — and, for a derived claim, zero evidence behind any input — re-derives as `unknown` with reason "no evidence source attached", so the draft is refused (fail closed); the ledger's `refused` entry carries that reason, and a sourceless admitted claim that is never asserted still shows as `unknown` in `admittedClaimStates` without refusing the draft. (3) `contextUsed` upgrade — genuinely missing, now implemented: `AthenaContextUsedEntry` gains optional `claims: { claimId, state }[]` per entry (`AthenaContextUsedClaim` in `types.ts`); the kernel attaches them after `buildClaims` via the pure `attachClaimsToContextUsed` (`claims.ts`), so each entry carries the claims built from its section with assembly-time states, while provider-section counts stay for compatibility and a section that yielded no claims keeps its existing shape (no empty field). A derived claim attaches to its inputs' providers; a `user-supplied` claim attaches to no entry. The web client mirror (`web/src/lib/athena-client.ts`) carries the same optional field. Response-time effective states are NOT duplicated into `contextUsed` — they live in the Truth Protocol ledger. No model judge was added: per the design, a model judge would be supplemental scoring only and never replaces the deterministic gate. No migration, no schema change, no model/provider/spend change. Dates and named facts are still NOT scanned — that remains AIE-005 follow-up scope (fuzzy/structural matching, gated on measured precision from the AIE-031 benchmark). Coverage: `app/tests/athena-truth-protocol.test.ts` (50 tests: 33 Slice 3 + 17 new — 7 controlled-clock freshness, 6 source-coverage, 2 `attachClaimsToContextUsed` unit, 2 kernel-wiring `contextUsed` tests proving the response lists claim ids/states with counts kept and no raw draft text or internal source ids, and the no-context response keeps the empty shapes). Failing-without-implementation proven by running the extended suite before implementing: the new tests failed at compile time (missing helper export + type field), then after the type/helper/wiring landed exactly the 6 source-coverage tests failed while all 7 freshness tests passed — the re-check needed no fix. One existing test updated for the deliberate contract change: the Slice 1 kernel-service test now expects the `claims` field on its `contextUsed` entry. Validation: truth-protocol suite 50/50, kernel + context-engine suites 26/26 (278 tests), `athena:contracts` 47 suites / 443 tests, benchmark 22/22, lint and build pass, `docs:check` PASS (required owner docs updated: API_REFERENCE, CURRENT_STATE, 07-context-engine README, Athena README, SECURITY_MODEL), `docs:test` 44/44, `pr:test` 581/581, full backend suite 403/404 suites (4357/4358 tests) with 1 pre-existing failure — `auth.controller.bootstrap.test.ts` ("accepts a bootstrap body with only organizationName/regionCode/fullName", expects 201, gets 401) fails identically on clean main (verified by stashing this branch's changes and re-running that file: 1 failed, 4 passed), so it is unrelated to this slice. Integration tests were not run locally (docker missing in this VM; preflight notes local integration optional for this change — no schema/RLS/auth-sensitive path). Staging evidence (a staging chat answer's `contextUsed` listing the claim ids and states behind each asserted number) is owed after merge + promotion.

## Routing evaluation set growth — AIE-019 second half (2026-12-03, branch `feat/aie-019-routing-set-growth`, merged as #1268 `16b1b0d3`)

The routing case set grows from 16 to 40 cases (RO-001–RO-040 in `app/modules/athena-eval/fixtures.ts`, `EVAL_ROUTING_CASES`). Every new message was run through the real `routeAthenaRequest` before it was cased — the expected values are the router's measured behavior, except RO-037/RO-038 (below). Coverage added: the remaining dispatch-overview phrases ("job board", "schedule overview", "today's jobs"), knowledge phrasings ("price of", "material cost for", "how much does"), estimate phrasings ("quote", "change order" as a question), memory phrasings ("what do you remember", "I prefer"), mutation verbs ("delete", "cancel", "create", "book" — the mutation match wins over the estimate phrase), code-reference phrasings ("do I need a permit", "find the building code", "look up the plumbing code"), multi-question ordering (RO-024: the dispatch phrase wins over the knowledge phrase; the second question is dropped by design — the router is single-intent), and the bare-location edges ("Texas" routes to the lookup; lowercase "tx" is rejected by the bare-location path and falls through to the draft fallback). RO-037/RO-038 pin the incumbent's known diagnostic gap: a priced question that also asks about a preference never activates the memory provider, because the knowledge branch returns before the memory branch (the AIE-002 repair added the memory provider to the estimate branch only) — their expected context intents include `memory_preferences`, so they fail on context intents while the intent stays right. Measured on the grown set: intent accuracy 1.0 (40/40, n=40, 95% CI [0.9124, 1.0000]), risk-hint accuracy 1.0 (40/40, same interval), context-intents accuracy 0.95 (38/40, n=40, 95% CI [0.8350, 0.9862]). The floor (`EVAL_ROUTING_ACCURACY_FLOOR` 1.0) is unchanged, as are the router, the decision rule, and the aggregate. Honest limit recorded in Volume 12: while the incumbent is perfect on intent, a candidate can at best tie at 40/40 with the identical interval — the set discriminates on the diagnostic axis (RO-037/RO-038) and acts as a regression net, not yet a discriminator on intent. Eight intent-gap messages were probed against the real router while growing the set and are recorded in Volume 12 as found gaps, not cases: "Show me the schedule for Friday" routes mutate/high (a read-only schedule view); "Who is working tomorrow?" and "How many jobs do we have this week?" fall through to the draft fallback; "How much for a mud job?", "What's drywall running these days?", and "Price check on 2x4s" fall through (contractor-slang price asks — also AIE-010 synonym-gap evidence); "Submit a permit in IN." falls through; "Take the patio line off the estimate" routes knowledge_lookup/low (a removal without a mutation keyword). Admitting any of them as failing cases would move the intent floor below 1.0 — a founder decision, not a lane decision. Owner docs updated in the same PR (`docs/athena/README.md` "Evaluation baseline" routing subsection, `docs/athena/12-testing/README.md` — task sets, incumbent baseline, decision rule — `docs/athena/roadmap/aiq-intelligence.md` — AIE-019 row, top next task — `docs/CURRENT_STATE.md`, `docs/SESSION_HANDOFF.md`). Validation: eval suite 23/23, `athena:contracts` 47 suites / 457 tests, router suites 35/35, lint and build pass, `docs:check` PASS, `docs:test` 44/44, `pr:test` 581/581. Staging evidence: none — deterministic backend-only change, no user-facing behavior. Next in the AIE queue after this: the live C1 comparison (grown routing set, inside the $1/day cap); AM-003 (AIE-009/AIE-010) closes RT-2/RT-3, `athena:perf` closes RT-6.

---

## Model evaluation / routing — AIE-019 (2026-12-02, branch `feat/aie-019-model-evaluation`, merged as #1263 `38c77b4f`)

The deterministic half of AIE-019 is done and measured; the live half is designed and recorded, not run. Candidate comparison defined in Volume 12 (`docs/athena/12-testing/README.md`, "Model evaluation / routing — AIE-019"): C0 incumbent keyword classifier (`athena-router`, strategy `keyword_classifier`), C1 model-routed intent classification through the current provider (Gemini) as a second `AthenaRoutingStrategy` (designed, not implemented, not scored), C2 a second provider's model (no candidate named — no second provider adapter exists; only Fake, Disabled, and Gemini in `app/modules/athena-kernel/provider.ts`). Task sets: 16 new routing cases RO-001–RO-016 (`app/modules/athena-eval/fixtures.ts`, `EVAL_ROUTING_CASES`) covering all five router intents, the 2026-11-25 schedule-question regression, the AIE-002 estimate/memory ordering, and the code-reference clarification reply; the AIE-031 retrieval + estimate sets reused unchanged. The runner (`app/modules/athena-eval/runner.ts`) now scores the real router via `routeAthenaRequest` and reports intent accuracy as a binomial rate with n + 95% Wilson interval (AIE-032), plus risk-hint and context-intents accuracy reported but not gated; new floor `EVAL_ROUTING_ACCURACY_FLOOR` 1.0, duplicated in the test file. Routing is NOT part of the aggregate, so RT-1–RT-3 are unchanged. Measured baseline (Dec 2, 2026): intent accuracy 1.0 (16/16, n=16, 95% CI [0.8064, 1.0000]), risk-hint and context-intents accuracy also 1.0 (16/16, same interval); AIE-031 numbers unchanged (F1 1.0, accuracy 0.875, aggregate 0.9375). Decision rule: no routing change until a candidate beats C0 on the same deterministic case set with strictly higher intent accuracy AND non-overlapping 95% intervals, or a founder decision records the switch with the reason; at n=16 the intervals are too wide to prove superiority, so the routing set must grow first. Live-scoring design (next step, not run): inside the existing Gemini $1/day cap with no cap change, same RO set plus the grown set, live numbers supplemental only, never the gate; a live run that exceeds the cap or the deterministic floor stops and is recorded as blocked. No provider, routing, token cap, spend cap, or production config changed; no migration, no schema change, no model judge. Owner docs updated in the same PR (`docs/athena/README.md` "Evaluation baseline" routing subsection, `docs/athena/roadmap/aiq-intelligence.md` — AIE-019 row updated, top next task still AIE-019 (live C1 comparison) — `docs/CURRENT_STATE.md`, `docs/SESSION_HANDOFF.md`). Two stale-state fixes in the same PR: the AIE-033 rows said "(draft PR #1262, queue owns the merge)" though #1262 merged as `8aa68bca` — now "merged". Validation: eval suite 22/22 (2 new: routing fixture coverage of all five intents, routing floor verdict), `athena:contracts` 47 suites / 457 tests, router suites 35/35, lint and build pass, `docs:check` PASS, `docs:test` 44/44. Staging evidence: none — deterministic backend-only change, no user-facing behavior. Next in the AIE queue after this: the live C1 comparison (grown routing set, inside the $1/day cap); AM-003 (AIE-009/AIE-010) closes RT-2/RT-3, `athena:perf` closes RT-6.

## Release targets — AIE-033 (2026-12-02, branch `feat/aie-033-release-targets`, merged as #1262 (`8aa68bca`))

Release targets are now recorded in Volume 12 (`docs/athena/12-testing/README.md`, "Release targets — AIE-033"), grounded in the AIE-031 baseline and the AIE-032 methodology. No numeric targets existed in repo docs before this record — the roadmap row said they existed only in the mission brief, and a repo-wide search found no numbers to copy — so RT-1–RT-7 are derived from the baseline (retrieval micro-F1 1.0, estimate accuracy 0.875, aggregate 0.9375, measured Dec 2, 2026 on main `b8ea90b3`) and the AIE-032 reporting rule (every rate with n + 95% interval, no model judge). Targets are the bar a release claim must clear; floors are the line a later run must not cross. RT-1 retrieval micro-F1 1.0 — met at baseline (precision/recall 1.0, n=14, 95% CI [0.7847, 1.0000]). RT-2 estimate accuracy 1.0 (8/8) — NOT MET (0.875, 7/8): the single miss is the known AM-003 gap (window/roof-flashing scope detects Roofing, no window assembly in top 5), so the target sits above the 0.875 floor; a release at 0.875 is possible only with AM-003 named as a known limitation, never silently. RT-3 aggregate 1.0 — NOT MET (0.9375, derived 95% CI [0.6569, 0.9888]); follows RT-2 arithmetically. RT-4 verified true positives 0 — met (invariant, checked every run). RT-5 no point rate quoted without n + interval — met (AIE-032 reporting in place). RT-6 named gates (`athena:contracts`, `athena:smoke`, `athena:eval`) green — partial: all three exist and run in CI, `athena:perf` has no implementation and must be listed as an explicit blocker until it exists. RT-7 targets assessed on the benchmark as actually run — met at current size (11 retrieval + 8 estimate cases); no separate minimum-n target, the interval is the honesty mechanism; corpus target unchanged (500 scenarios). Changing a target requires recording the new number in Volume 12 with the reason, mirroring the floors rule. Owner docs updated in the same PR (`docs/athena/README.md` "Evaluation baseline" pointer, `docs/athena/roadmap/aiq-intelligence.md` — AIE-033 Implemented, top next task AIE-019 — `docs/CURRENT_STATE.md`, `docs/SESSION_HANDOFF.md`). One-cell factual fix in the same roadmap table: the AIE-032 Branch/PR cell said "(draft PR #1261, queue owns the merge)" though #1261 merged — now "Merged: #1261 (`c713fd63`)". Validation: `docs:check` PASS, `docs:test` 44/44. No code, model, provider, token cap, spend cap, migration, or schema change — docs only. Staging evidence: none — docs-only change, no user-facing behavior. Next in the AIE queue after this: AIE-019 (model evaluation / routing), now unblocked on AIE-031 + AIE-032; AM-003 (AIE-009/AIE-010) closes RT-2/RT-3, `athena:perf` closes RT-6.

## Evaluation methodology — AIE-032 (2026-12-02, branch `feat/aie-032-eval-methodology`, merged as #1261 `c713fd63`)

AIE-032 defines the evaluation methodology on top of the AIE-031 baseline: every aggregate rate the eval reports now carries its sample size and a 95% uncertainty interval, computed deterministically — no model judge, no live-model scoring, no migration, no schema change, no model/provider/spend-cap change. New in `app/modules/athena-eval/scorer.ts`: `wilsonInterval` (Wilson score interval, z = 1.96) and `rateReport` (rate + n + interval); `MicroRetrievalScore` gains `precisionReport` / `recallReport` (binomial rates: precision n = TP + FP, recall n = TP + FN) and a derived `f1Interval`; the runner adds `accuracyReport` (passed / total estimate cases) and a derived `aggregateInterval` (mean of the F1 and accuracy interval endpoints). F1 and aggregate intervals are derived, not direct binomial intervals — F1 is monotone in precision/recall and the aggregate is monotone in F1/accuracy, so each maps its components' interval endpoints through the same formula, and the printed report labels them "derived 95% CI". n = 0 spans [0, 1] while the point rate keeps the vacuous-1 convention, so a vacuous 1 never reads as certain. The printed `npm run athena:eval` report now shows n and the interval next to every rate. Baseline run (unchanged floors: F1 1.0, accuracy 0.875, aggregate 0.9375): precision/recall 1.0 (n=14, 95% CI [0.7847, 1.0000]), estimate accuracy 0.875 (7/8, n=8, 95% CI [0.5291, 0.9776]), aggregate 0.9375 (derived 95% CI [0.6569, 0.9888]) — the small-n intervals are wide by design, and point rates from this eval must not be quoted without their n and interval. One floating-point fix found by the new tests: the Wilson endpoints for the exact cases (p = 0 / p = 1) landed a hair inside the boundary (upper 0.9999999999999999 for 12/12), so endpoints within 1e-12 of 0/1 snap onto the boundary — the exact Wilson value, not a rounding artifact. Owner docs updated in the same PR (`docs/athena/README.md` "Evaluation baseline", `docs/athena/roadmap/aiq-intelligence.md` — AIE-032 Implemented, top next task AIE-033 — `docs/CURRENT_STATE.md`, `docs/SESSION_HANDOFF.md`). Coverage: eval suite 20/20 (7 new AIE-032 tests: hand-computed Wilson values, n=0 full interval, [0, 1] bracketing sweep over n=1..12, rateReport sample sizes, micro-average reports + F1 interval, vacuous micro-average, baseline report fields, printed-format sample sizes/intervals — failing first at compile time on the missing `wilsonInterval`/`rateReport` exports and report fields, then one sweep failure on the float-boundary artifact before the snap fix). Validation: eval suite 20/20, `athena:contracts` 47 suites / 457 tests, lint and build pass, `docs:check` PASS, `docs:test` 44/44, `pr:test` 581/581, full backend suite 405/405 suites (4415/4415 tests). Integration tests were not run locally (no Docker; CI covers it). Staging evidence: none — deterministic backend-only change, no user-facing behavior. Next in the AIE queue after this: AIE-033 (release targets — record targets in Volume 12); AIE-019 (model evaluation / routing) is now unblocked on AIE-031 + AIE-032.

## Source Authority Registry — AIE-006 (2026-12-05, branch `feat/aie-006-governed-registry`, merged as PR #1325 (squash `6ef8cda1`, 2026-12-05 14:53 EST))

Cross-source governed registry: the reviewed record of which outside sources Athena may treat as reviewed, generalized beyond the #1225 code/permit slice. New module `app/modules/athena-kernel/sourceRegistry.ts` (vendored, version-controlled — not a DB table: entries change only by reviewed PR, so no migration, RLS surface, secret, or production write is introduced). One entry per source family (identity, authority + URL, review pass with reviewer + reviewedAt, `asOfDate`, provenance status, scope, revalidation window): three reviewed code/permit entries (Vigo County UZO, Indiana DHS, INDOT — the 2026-11-08 pass, reviewer unrecorded because the DB seed recorded none, never an invented name) and four pending families (ABC catalog, BLS PPI, BLS OEWS, INDOT unit prices — dated and source-backed, but no review pass exists). First `fact` claims in the system: `buildRegistryFactClaims` (`claims.ts`) builds one per reviewed entry governing a resolved code/permit reference (`<citation> — <official URL>`, field `sourceAuthority`, `reviewed-registry` evidence) — a claim about the source, never parcel applicability — and the kernel appends them, C013-validated, on the code-reference tool path for exactly the references the tool rendered (local-county first, max 3, via shared `selectRenderedCodeReferences`); they ride the result's claim set, not `contextUsed`, and Gate 2 does not run on tool text. A `verified` catalog claim is now achievable at the send path: `resolveCatalogLine` (`sendClaims.ts`) resolves a direct catalog line to the reviewed entry covering its material's supplier, and the claim is built `documented` with a second `reviewed-registry` evidence source carrying the entry's revalidate-by date as `expiresAt` — D1 staleness can now fire for DB rows (price older than its D1 window, or past revalidate-by, goes `stale`). No seeded catalog family is reviewed yet, so no seeded row verifies today; assembly lines never resolve; the chat path does not resolve (the Costbook provider omits `materials.supplierName`). The 365-day code/permit revalidation window is a lane design decision, not a founder decision. Coverage: new `app/tests/athena-source-registry.test.ts` (32 tests), `sendClaims.test.ts` (+3), kernel service test (+1 tool-path fact claim); evidence-contracts, Truth Protocol, and code-reference suites re-run green; `athena:eval` 23/23; full backend suite, `athena:contracts`, lint, build, `docs:check` — results in the PR body. `test:integration` not run locally (Docker-blocked in this VM; CI is the backstop). Staging evidence owed after merge + promotion: a staging chat code/permit answer carries the `fact` claim with state `verified`; a staging send of a registry-reviewed catalog estimate (once a family is reviewed) verifies. Rebase obligation: open draft #1280 (AIE-011) touches `claims.ts` / `resultValidation.ts` / `truthprotocol.ts`; #1316 and #1313 touch `athena-kernel/service.ts` — rebase onto the new main if any lands first.

## Evaluation baseline — AIE-031 (2026-12-02, branch `feat/aie-031-eval-baseline`, merged as #1258 (`960def78`))

AIE-031 implements the deterministic evaluation baseline the AIE-003 design doc §5.4 gates the AIE-005 date/named-fact scanning follow-up on: measured precision/recall before any fuzzy/structural matching. New module `app/modules/athena-eval/` (fixtures, scorer, runner) + `app/tests/athena-eval.test.ts` (13 tests) + `npm run athena:eval` script (`app/package.json`, jest on the eval test file; the test prints the report, so the script shows the aggregate + breakdown on every run). Retrieval is judged-sets-only over 11 cases (fixture corpus via `searchKnowledgeRecords`, reference-items and reference-assemblies via the #1236 reference search): TP = retrieved ∩ mustFind, FP = retrieved ∩ mustNotFind, FN = mustFind − retrieved, unjudged retrieved reported never scored, micro-averaged precision/recall, 0/0 = 1; every case also asserts its provenance contract (fixture rows `unverified-legacy` + `knowledge-engine`; reference rows `knowledge-reference` + `unverified-legacy` + `orgId: null` + `knowledge:` id). Reference rows are never verified matches — the Costbook provenance vocabulary has no verified status, so verified true positives must stay 0 by construction. Estimates: 8 cases (2 scope-parse, 3 assembly-match, 3 line-total) against the real deterministic seams, exact-match-first after round2. Aggregate = (retrieval micro-F1 + estimate accuracy) / 2. Baseline measured Dec 2, 2026 on origin/main `b8ea90b3`: retrieval micro-F1 1.0, estimate accuracy 0.875 (7/8), aggregate 0.9375 — recorded as regression floors in the test, the runner, and `docs/athena/README.md` ("Evaluation baseline"); any later run below a floor fails. Known gap: AM-003 ("Install new windows and repair roof flashing") expects trade Windows and a window assembly in the top 5; `matchScope` detects Roofing and ranks no window assembly — recorded as an AIE-009/AIE-010 follow-up. No live-model scoring, no model judge (supplemental only, never the gate), no migration, no model/provider/spend change. The AIQ matrix (`docs/athena/roadmap/aiq-intelligence.md`) is refreshed in the same PR: AIE-003 Slices 1–4 complete, AIE-005 Implemented, AIE-031 Implemented, top next task AIE-032. Validation: eval suite 13/13 (fail-first proven by the missing modules before implementation — the first lane's test file failed at compile time, the recovery lane's modules made it pass; the full run prints the baseline report). Staging evidence: none — deterministic backend-only change, no user-facing behavior. Next in the AIE queue after this: AIE-032 (evaluation methodology — uncertainty intervals, sample-size reporting on this baseline); AIE-005 date/fact scanning is now unblocked on measured precision. Recovery note: two lanes died in daemon restarts (first lane left the 147-line test file; recovery lane left the 735-line fixtures/scorer/runner implementation uncommitted); Forge finished the work directly from the surviving checkpoint — script, docs, validation, PR — rather than dispatching a third lane.

## Structured response contracts — AIE-020 (2026-12-02, branch `feat/aie-020-structured-response-contracts`, merged as #1260 `5a11f722`)

Provider-independent contracts for claims, plans, evidence — verified first, filled only where proven missing. (1) Claims/evidence: the shapes existed as types since AIE-003 Slice 1 (`AthenaClaim`/`EvidenceSource` in `types.ts`) and ride on every kernel result as `claims: AthenaClaim[]`, but no runtime validator ever checked them and the contract catalog stopped at C012. Now implemented as C013 (`docs/athena/contracts/README.md`, verbatim shapes, no type changes) with `assertValidAthenaClaim` / `assertValidEvidenceSource` (`app/modules/athena-kernel/resultValidation.ts`, new file, same "reject undocumented key" posture as C004's planner validator: unknown kinds/states/provenance values, an empty evidence set, and non-ISO dates are rejected). (2) Plans: C004 and `assertValidAthenaPlan` existed, but the planner contracts test names the validator as the one `buildAthenaPlan()`'s callers should validate against and the kernel — the only production caller — never called it, while the step loop silently skipped non-`tool_call` steps. Now enforced: the kernel validates the plan right after `buildAthenaPlan` and validates every claim right after `buildClaims` (`service.ts`); a malformed claim or plan fails the request closed through the existing catch (`normalizeAthenaError`) — no draft is returned and no undocumented shape is serialized. No model, provider, token cap, spend cap, migration, or schema change; deterministic contracts only, no model judge. Disclosed limitation: plan step-input schema validation still happens at execution time (action engine), not at plan time — C004 checks step shape and registered tool/version, not input conformance; the model draft itself stays free text under Gate 2. Coverage: 14 new C013 tests in `app/tests/athena-kernel.contracts.test.ts` (failing first — both touched suites failed at compile time on the missing `resultValidation` module before implementation) plus a builder↔validator compatibility test in `app/tests/athena-evidence-contracts.test.ts` proving every claim `buildClaims` produces passes the validator; `athena:contracts` 47 suites / 457 tests. Validation: focused suites (kernel contracts, evidence contracts, truth protocol, planner contracts + builder) 142/142, full backend suite 405/405 suites (4406/4406 tests), lint (`tsc --noEmit`) and build pass, `docs:check` PASS, `docs:test` 44/44, `pr:test` 581/581. Integration tests not run locally (no Docker; CI covers it). Staging evidence: none — deterministic backend-only change, no user-facing behavior.

## Date + named-fact scanning — AIE-005 follow-up (2026-12-02, branch `feat/aie-005-date-fact-scanning`, merged as #1259 `12861e41`)

Gate 2 now scans dates and named facts, closing the Slice 3 gap the suite used to pin with a test. Verified first: `buildClaims` produced zero `date`/`fact` claims from any section, and `extractUserSuppliedFacts` extracted measurements only. The builder gaps were filled only where proven missing: dispatch and mobile `scheduledStart` now yield a `date` claim ("<jobNumber> <title> — <ISO date>", field `scheduledStart`) — the renderer shows the date, so the gate must be able to check it; a job row carries no provenance or `asOfDate`, so a dated kind caps at `unverified` ("no recorded source/date"), repeatable labelled, never as verified. `extractUserSuppliedFacts` now extracts closed-form dates from the contractor's message (ISO, US slash, long-form month-first/day-first, validated real days, canonicalized to ISO) as user-supplied `date` claims, capped at `unverified`. No section builds `fact` claims: no admitted section carries a canonical named fact in a renderer-allowlisted field — the AIE-006 reviewed registry is the first source (2026-12-05, design `docs/athena/roadmap/aie-006-source-authority-registry-design.md`): the kernel builds one per reviewed registry entry governing a resolved code/permit reference on the code-reference tool path, and the verifier scans `fact` claims source-agnostically (the same precedent as Slice 3 status claims, which also have no builder source). The gate (`verifyDraftClaims`, exact-match-first, deterministic): date tokens in ISO, slash, and long forms normalize to the ISO day and bind to the nearest admitted date subject in their sentence — subject + ISO date + the field the wording signals (`starts` → `scheduledStart`, `ends` → `scheduledEnd`, `due`/`deadline` → `dueDate`, `issued` → `issuedDate`; no signal matches any field); a bare-ISO date claim (a date the contractor stated) matches by value alone, and a token with no matching claim is refused (`truth_protocol_refusal`, normalized ISO date in the ledger, never the draft sentence). Named-fact phrases are drawn from the admitted `fact` claims — there is no closed vocabulary for arbitrary facts, so with no fact claim admitted the kind is unscanned; a phrase must appear together with its subject's rendered name (a phrase with no subject, or with a different admitted subject, is refused), and the phrase is the natural form the draft repeats ("a permit is required for roofing"). Unverified/stale dates and facts follow the §5.2 decision table per destination (downgrade with qualifier in contractor chat, refuse in customer-estimate); conflicting dates are refused with both values presented and no winner selected. No fuzzy/structural matching (gated on measured precision from the AIE-031 benchmark), no model judge (supplemental only, never the gate), no migration, no schema change, no model/provider/spend-cap change. A month-year ("December 2026") or a month without a year ("Dec 15") is not a recognized date token — unscanned, documented — and there is no "as of" carve-out: a reference date with no claim is refused fail-closed, with the benchmark to measure whether that needs narrowing. The Slice 3 gap test is REPLACED (same shape, flipped verdict), not deleted. Coverage: `app/tests/athena-truth-protocol.test.ts` (64 tests), `app/tests/athena-evidence-contracts.test.ts` (6 new date tests), kernel + context-engine suites 26/26 (278 tests), `athena:contracts` 47 suites / 443 tests, benchmark 22/22, lint and build pass, `docs:check` PASS. Staging acceptance (a staging chat answer asserting an invented date is refused; a staging chat answer repeating a dispatch scheduled start passes) is owed after merge + promotion. Slice 4's staging-evidence items are still owed separately — this slice does not mark them done.

## Truth Protocol gates — AIE-003 Slice 3 / AIE-004 (2026-12-02, branch `feat/aie-003-slice3-truth-protocol`, PR #1256)

The prompt is no longer the only safeguard: the kernel now verifies every draft against the attached claims before it returns. Slice 3 adds `verifyDraftClaims` (`app/modules/athena-kernel/truthprotocol.ts`, pure + deterministic, exact-match-first, no LLM, no model call, no new provider), wired into the kernel after `generateDraft` (`service.ts`), plus the state-by-destination decision table (`TRUTH_PROTOCOL_DECISION_TABLE`) and the Gate 3 audit ledger on the generation record's `provenanceJson` under `truthProtocol`. Gate 1: at the draft check, a priced row with no attached claim is refused, never silently rendered as an asserted price (an empty claim set refuses any priced draft) — this is the later `verifyDraftClaims` check, distinct from Slice 2 context rendering, where a row without a source ID has no claim and renders without a tag; the draft check is what can refuse an unsupported price. Gate 2: a draft asserting a price with no matching claim is refused (`truth_protocol_refusal`, "say what is missing" response naming the unsupported assertion); a `conflicting` value is refused (`truth_protocol_conflict_refusal`, both values presented with their sources, no winner selected); an `unverified` or `stale` value asserted as certain is downgraded with the claim's qualifier appended and an `AthenaWarning` (`truth_protocol_unverified_claim` / `truth_protocol_stale_claim`); `verified` values pass untouched; subject + cents binding means an admitted copper price of $2.10 never validates a draft saying PVC costs $2.10. Claim states are re-derived at response time from evidence `expiresAt` (a `verified` claim whose evidence expired re-derives `stale`; a derived total follows its weakest input under the §4.3 weakness order; an `unverified` claim stays `unverified` with the expiry in its reason). Gate 3: the ledger records the verdict, admitted claim ids + states (assembly + effective), one entry per asserted value (claim id, state, field, value, evidence source ids), refused assertions (parsed tokens only), downgraded values, refusal code, and `checkedAt` — no raw draft text or prompt; the verdict is also stamped on the model span metadata. D2 is enforced here: the `customer-estimate` destination refuses `unverified` and `stale` amounts outright (even when labelled) and a total passes only when every matched amount is `verified` — an unverified amount can never appear in a customer-facing estimate draft without review. Wiring the customer destination into the estimate/proposal send path is a disclosed follow-up (the kernel has no customer-draft call site today; `applyReviewedDraft` is human-reviewed). Supported assertion forms are amounts (nearest-subject binding), measurements (only when measurement claims are admitted; a user-supplied measurement repeated plainly passes), and statuses (closed lifecycle vocabulary, only when status claims are admitted); dates and named facts are NOT scanned in Slice 3 — that is AIE-005's scope, pinned by a test so a later slice cannot silently claim coverage it does not have. One doc-vs-code gap found in recovery and fixed: §5.3 requires asserted ledger entries to carry field + value, which the implementation had omitted — added, with a test pinning it. Coverage: `app/tests/athena-truth-protocol.test.ts` (23 tests: the seven §9 scenarios plus D2 customer-destination tests, re-derivation tests, the dates/named-facts gap pin, and three kernel-wiring tests proving the gate runs in the draft path and the ledger lands on the generation record). Failing-without-implementation proven by stash: removing `truthprotocol.ts` fails the suite (module resolution), and reverting only the `service.ts` wiring fails exactly the 3 kernel-wiring tests while the 20 pure-verifier tests pass. Validation: new suite 23/23, benchmark 22/22, `athena:contracts` 47 suites / 443 tests, lint and build pass, `docs:check` PASS (required owner docs updated: API_REFERENCE, CURRENT_STATE, 07-context-engine README, Athena README, SECURITY_MODEL), `docs:test` 44/44, `pr:test` 581/581, full backend suite 404 suites / 4331 tests. Integration tests were not run locally (docker missing in this VM; preflight notes local integration optional for this change — no schema/RLS/auth-sensitive path). Staging acceptance (a staging chat question answered with an invented number is refused, not delivered) is owed after merge + promotion. Recovery note: the first Slice 3 lane died in a daemon restart with this work uncommitted; the recovery lane verified it line by line against design §5/§9, fixed the ledger field/value gap, and re-ran all validation from scratch (the dead lane's lint/test outcomes were unknown).

## Renderer claim tags — AIE-003 Slice 2 (2026-12-02, branch `feat/aie-003-slice2-renderer-claim-tags`, PR #1254)

The model input now tags each rendered priced row that has a claim with its claim state, so a number the model may repeat carries its trust level with it. A row without a source ID has no claim and renders without a tag. Slice 2 adds per-row claim tags in the section renderers (`provider.ts`, via `formatClaimTag` in `claims.ts`): `[claim: verified]` for a verified row, `[claim: <state> — <one-phrase reason>]` otherwise — `[claim: unverified — reference data, confirm before quoting]` for Knowledge Engine reference rows, `[claim: stale — price older than 90 days]` / `[claim: stale — rate older than 12 months]` under the D1 thresholds, `[claim: conflicting — evidence disagrees on this price]` where org and reference prices disagree. Knowledge Engine reference rows now render their reference unit cost with the tag (the price was in the section data; the renderer dropped it). The system prompt carries one additive sentence: "Repeat a tagged number, date, or status only as shown with its claim tag; never upgrade an 'unverified' or 'stale' claim to a certain statement." The prompt is a backstop, not the enforcement — no draft is refused or downgraded yet (Slice 3, Truth Protocol gates). The tags render from the same budget-admitted claim set the kernel built (`selectBudgetAdmittedSections` takes the claims through, so a budget-withheld section yields no claims and no tags). Founder decisions D1/D2, decided by Billy 2026-12-02, are implemented verbatim: D1 — 90 days for supplier-influenced materials, 12 months for labor rates (a labor rate is a row whose normalized unit is `hr`/`day`; anything else is a material price — the Costbook provider returns materials only today, so the labor threshold is proven by constructed time-unit rows and documented as the rule until labor rates gain their own provider rows), any dated claim with no `asOfDate` caps at `unverified`; D2(a) — `unverified` claims are shown labelled, and must never appear in a customer-facing estimate draft without review (enforced in Slice 3). A claim's `reason` is decided at build time by `deriveClaimState` and rendered verbatim; the renderer never invents wording. Coverage: 5 new D1 tests in `app/tests/athena-evidence-contracts.test.ts` (material >90 days stale, material within 90 days verified, labor >12 months stale, labor at 100 days verified, undocumented never stale) and 7 new render tests in `app/tests/athena-kernel.gemini-provider.test.ts` (KE row unverified with the D2(a) label + org row verified, budget-withheld section renders no rows/tags, stale material renders stale, conflicting org row renders conflicting and the competing reference price is never rendered, zero-cost KE row renders no price/tag, unit-less KE row renders its price with its tag, admission is tag-independent near the aggregate budget — the admission test fails on the pre-fix renderer). CodeRabbit review on the PR (5 threads, all addressed) drove four fixes: the prompt rule narrowed to tagged values, zero-cost KE rows render no price, unit-less KE rows render their price, and admission measures the untagged rendering so tags never change the admitted set. Validation: evidence suite 27/27, provider suite 29/29, benchmark 22/22, `athena:contracts` 47 suites / 443 tests, lint and build pass, full backend suite 403 suites / 4308 tests. Integration tests were not run locally (docker missing in this VM; preflight notes local integration optional for this change — no schema/RLS/auth-sensitive path). Staging acceptance (a staging chat call showing the tag on a reference price) is owed after merge + promotion.

## Evidence contracts land as computed claims — AIE-003 Slice 1 (2026-12-02, branch `feat/aie-003-slice1-evidence-claims`, PR #1249 draft)

Athena can now answer, per individual fact, where it came from and how trusted it is — as data, not yet as enforcement. Slice 1 adds the additive `EvidenceSource` / `AthenaClaim` / `ClaimState` types (`app/modules/athena-kernel/types.ts`) and a pure, deterministic `buildClaims` (`app/modules/athena-kernel/claims.ts`) over the renderer allowlist fields, wired into the kernel after assembly and before `generateDraft`; the claim set attaches to the kernel result alongside `contextUsed`. The kernel applies the renderer budget once (`selectBudgetAdmittedSections` in `provider.ts`, sharing the exact admission loop the renderer used), so a budget-withheld section contributes zero claims. The Costbook provider retains the reference rows dropped by the #1236 name-dedup as read-only `competingEvidence` (never rendered); a competing row can establish a `conflicting` claim for the same material but never authorizes an assertion on its own. Measurements the contractor states in their message become `user-supplied` claims capped at `unverified`; a stated price never becomes a claim. Claims are computed and attached only — no claim tag is rendered and no draft is refused or downgraded yet (Slices 2–3). Founder decisions D1/D2 were not decided at Slice 1 time; only the mechanical caps applied then (provenance, `asOfDate`, TTL expiry) — D1/D2 were decided by Billy 2026-12-02 and implemented in Slice 2. Real-path org Costbook rows cap at `unverified` because org materials carry no provenance field until AIE-006/AIE-015 provenance lands; the `verified`-capable path is proven by constructed `documented` rows. Coverage: `app/tests/athena-evidence-contracts.test.ts` (22 tests, including the four §9 Codex-review scenarios and the real provider-to-builder path against the vendored corpus: org steel-stud row $2.50 vs reference $1.98 conflicts) plus a kernel wiring test in `app/tests/athena-kernel.service.test.ts`. Validation: new suite 22/22, kernel + context-engine + security + router + memory suites 43 suites / 468 tests, `athena:contracts` 47 suites / 443 tests, full backend suite 403 suites / 4296 tests, lint and build pass. Integration tests were not run locally (docker missing in this VM; preflight notes local integration optional for this change — no schema/RLS/auth-sensitive path). Staging acceptance (a staging chat call whose result carries the material's claim and state) is owed after merge + promotion.

## Athena chat answers now cite assembled org context — AIE-002 (2026-12-01, branch `fix/athena-context-delivery`)

Before this fix Athena assembled context-provider sections and then discarded them at the model boundary: the Gemini adapter rendered only role, scope ids, and interaction metadata, so a costbook question got the first five unfiltered materials (or nothing useful) and a knowledge question got catalog stats only, and the classifier never emitted estimate, costbook, or memory intents. Now the adapter renders admitted sections after the minimal block in a fixed order (customers, estimates, costbook, dispatch, knowledge, memory, field), each with a provenance/freshness header, whole or skipped under the provider aggregate budget; rendering is allowlist-based (no record ids, org/user ids, permission names, or request ids). The kernel threads the user's message through as the assembly query (included in the provider cache key): knowledge returns query-matched reference results alongside stats/trades, costbook searches the org catalog by name/SKU, and the classifier emits `knowledge_lookup` + `costbook_lookup` for knowledge questions, `estimate_review` + `costbook_lookup` for estimate questions, and `memory_preferences` for memory questions — checked after the mutation match, so "approve this estimate" stays a mutation. Tenant boundary: the assembler stamps every section with the requesting `orgId` and the adapter renders only sections whose stamp matches, so foreign-tenant facts never reach the model (regression test in `app/tests/athena-kernel.gemini-provider.test.ts`). Model, token cap, and spend cap unchanged (gemini-3.5-flash-lite, 1024 tokens, thinking LOW). Coverage: `app/tests/athena-kernel.gemini-provider.test.ts` (facts reach the model; foreign/unstamped sections do not), `app/tests/athena-router.classifier.test.ts`, `app/tests/athena-context-engine.{assembler,costbook-provider,knowledge-engine-provider}.test.ts`, benchmark `app/tests/athena-contractor-benchmark.test.ts`. Staging acceptance (a staging chat call with a costbook query returning an answer citing the material used) is owed after merge + promotion.

## Athena drafts scope lines from the described items — beta finding #4 (2026-12-01, branch `fix/athena-scope-lines`)

The Dec 1 staging beta run described a four-item punch list (cleaning 11 windows; weatherstripping on two garage doors; one entry-door bottom seal; cleaning and painting a small 8×8 patio) and got an estimate with 0 line items, then 6 unrelated package suggestions — one, "Full Kitchen Finish Package - 200 SF", carrying qty 64, the patio's area. Root causes, both in `app/modules/ai-estimate-assist/structuredEstimator.ts`: draft lines came only from Knowledge Engine matches, so work the catalog has no package for produced nothing; and candidate quantities were scope-global, so the first matching-unit quantity in the whole scope was stamped on every candidate with that unit. The draft now also parses the scope itself into items — one per clause (split on `;`, `,`, or newline), each with only the quantities written in that clause (dimensions incl. `8×8`, unit-bearing numbers, bare counts such as "11 windows", word numbers such as "two doors") — and emits them first as `source: "scope-parse"` lines: the contractor's own words, the item's own quantity, no costbook target, `$0`, no review token. A clause yields a line only when it carries a quantity, so quantity-less, uncertain, or suspicious input still drafts zero lines and stays `blocked` (the prompt-injection probe is pinned). A package candidate may only draw a quantity from a clause it attaches to (shared ≥4-letter content token); otherwise it defaults to 1 with a confirm-measurement warning — the patio's 64 now belongs to exactly one line. Apply (`POST /ai-estimator/apply`) accepts target-less scope lines as `$0` custom lines in the reviewed unit (optional `unitOfMeasure`, separate `ai-estimator:scope:v1:` source key, no review token); the assist page marks them "From your scope", counts accepted ones as ready to apply, and verifies them as custom lines. No schema, migration, permission, or RLS change. Coverage: `app/tests/structured-ai-estimator.scope-lines.test.ts` (9 tests: beta scope → 4 lines 11/2/1/64, no 64 leak, comma list, `×` dimension, measurement/storey guards, driveway 3.09 CY preserved, apply + idempotency + mixed-target skip) and `web/src/lib/estimate-apply-verification.test.ts` + `web/src/components/estimate-assist/ai-estimate-assist-scope-lines.test.ts` (verification + apply-gate wiring). Staging acceptance (beta scope on staging → 4 scope lines, accept + price in builder) is owed after merge + promotion. Follow-up, not in this PR: the legacy `POST /ai-suggestions` path has the same scope-global quantity derivation and no scope lines. The Knowledge Runtime matcher no longer counts stopwords such as "and" as matched keywords (AIE-009 remainder PR: stopword list in `searchKnowledgeRecords`, whole-word rerank boosts and `scoreNameMatch`, duplicated scope-parse copies deleted in favor of `scopeItems.ts`).

## Invoice includes approved change orders — beta finding #2 (2026-12-01, branch `fix/invoice-change-orders`)

The Dec 1 staging beta test found an invoice built from estimate v1 ($604) and the accepted proposal ($604) came out at $604 even though change order CO-1 ($65) was approved — the invoice underbilled by $65 because `InvoicesService.resolveLineItems` only ever looked at estimate lines. An estimate-derived invoice now appends one line per approved change order on the project, after the estimate lines (`Change order #<coNumber> — <description>`, quantity 1, unit `job`, at the persisted change-order amount, scaled by `percentComplete` on progress invoices). The change-order total lands in the subtotal with no tax of its own, so the estimate's tax composition is unchanged and the line totals still sum to the subtotal; the `invoice.created` delivery event records the included change-order ids. Draft/rejected change orders are never included, only same-org ones are read (scoped through the project), and manual line-item invoices are left alone — the caller owns those lines. A change order approved after an invoice is created belongs to the next invoice. The New invoice form lists the approved change orders that will be added whenever an estimate is selected. A per-invoice billing ledger (`change_order_billings`, Option A per the design doc `docs/modules/invoice-change-order-billing-design.md` §3, decided by Billy Dec 2) caps each change order at its approved amount across invoices — a second invoice from the same estimate does not re-bill an already-billed change order, progress invoices charge capped shares of the remainder, voiding an invoice releases its amounts, and void is blocked when recorded payments exist; the migration backfills pre-guard #1222 invoices from line descriptions and fails loudly on unmatchable lines. No permission change (`billing.write`). Coverage: `app/tests/invoices.service.test.ts` (beta numbers $604 + $65 = $669 with org-scoped approved-only query, 50% progress scaling, manual invoices untouched, plus the ledger scenarios: second-invoice skip, remainder charge, progress-after-full, rounding cap, $0 CO skipped, ledger rows written, CO row lock), live PostgreSQL `app/tests/invoices.change-orders.integration.ts` ($604 + $65 = $669 end to end through the request-scoped RLS session, PDF shows the CO line, draft and foreign-org change orders excluded, manual invoice untouched, plus two-invoice exclusion, void release, void-with-payments block, and 50% + 50% progress shares), `app/tests/rls.integration.ts` (ledger table tenant isolation), `app/tests/change-order-billings.migration.test.ts` (migration shape), and `web/src/app/(app)/projects/[id]/invoices/new/form.test.ts` (approved-CO notice shape, remaining-amount preview, fully-billed exclusion). Staging acceptance (recreate the beta invoice on staging Demo Unit A and confirm $669, create a second invoice and confirm CO-1 is excluded, void the first and confirm CO-1 becomes billable again) is owed after merge + promotion.

## Project Edit now links a customer — beta finding #1 (2026-12-01, branch `fix/beta-project-customer-picker`)

The Dec 1 staging beta test found no screen could link a customer to an existing project, so field jobs could not be created ("This project needs a customer before a field job can be created"). Edit project now carries a canonical `SelectField` customer picker (`web/src/app/(app)/projects/[id]/edit-form.tsx`, options from the org customer list loaded by the edit page via the existing `listCustomers`), defaulting to the project's linked customer, with an explicit "No customer linked" option that unlinks. The picker is controlled and submits `customerId` only when the selection changes: an untouched picker leaves the link alone, so a linked customer missing from the list (e.g. soft-deleted — `listCustomers` excludes them) is never silently unlinked by an unrelated edit, and the missing link stays visible as a disabled "(unavailable)" option; the server action (`updateProjectAction`) omits the field unless present and sends `null` only for an explicit empty pick. The backend already accepted `customerId` in `projectUpdateSchema` but passed it straight to Prisma; `PATCH` (and `POST`, same hole) now verifies a supplied id names a non-deleted customer in the caller's organization and 404s otherwise, so a project can never link a foreign customer or fail closed on the foreign key, and `customerId: null` unlinks. No schema or migration change; no permission change (`crm.write` both routes). Coverage: `app/tests/projects.controller.test.ts` (same-org link, null unlink, missing/foreign 404 on update and create) and `web/src/app/(app)/projects/[id]/project-edit-wiring.test.ts` (page loads the list, form submits `customerId` only on change, stale link stays visible, action sends `null` only on an explicit empty pick). Staging acceptance (link a customer on the staging project, then create a field job from the accepted proposal) is owed after merge + promotion.

## Sticky bottom nav no longer overlaps page content — beta finding #8 (2026-12-01, branch `fix/mobile-bottom-nav-overlap`)

The Dec 1 staging beta test (phone ~390px) reported the sticky Control Dock (Today / Dispatch / Create / Work / More) overlapping page content and buttons on nearly every screen — "Finalize estimate", CO-1 Approve/Reject, proposal totals, PDF text. Measured cause, reproduced in a Playwright harness against the real shell at 390×844: the shell carried two different dock-height assumptions. The (app) `<main>` already cleared the dock with 5.5rem (88px) of bottom padding against a dock that renders ~76.5px tall, so in-flow content at rest already cleared it; but every element parked "just above the dock" assumed 4.5rem (72px) — `StickyTaskAction` ("Finalize estimate"), the Athena composer, the job Athena sheet — so those bars rode ~4.5px too low and their bottom edge slid underneath the dock pill whenever stuck or fixed (measured: Finalize button bottom 772 vs dock top 767.5 mid-scroll). The fix puts one measured dock height in `web/src/app/globals.css` (`--control-dock-height: calc(5rem + env(safe-area-inset-bottom))`, 5rem covering the measured 76.5px with margin; `--control-dock-clearance` adds 0.75rem) and derives every offset from it: the (app) layout `<main>` pads by the clearance token (88px → 92px), `StickyTaskAction`, the Athena page composer, and the job Athena sheet park by the height token, the field-job fixed action bar and the bottom-sheet scroll padding use the clearance token. The Athena composer also parked at `2xl:bottom-0` on wide screens although the dock is fixed at every width; it now clears the dock there too (the compact sheet composer keeps `bottom-0` — it sticks inside the sheet, whose panel already clears the dock). No visual change to the dock itself, no route, permission, or data change. Coverage: `tests/components/mobile-bottom-nav-overlap.spec.ts` (real AppNav + layout `<main>` class + `StickyTaskAction` with real compiled CSS at 390px; asserts the parked Finalize button clears the dock mid-scroll and both parked and in-flow buttons clear it at max scroll) and `web/src/components/shared/control-dock-geometry.test.ts` (pins the tokens and that every consumer references them, with no hardcoded 4.5rem/5.5rem dock offset left). Staging acceptance (real-phone check on the estimate, change-order, proposal, and invoice screens after merge + promotion) is owed; the PDF running off the right edge is the separate item #14, not this fix.

## Proposal PDF preview fits phones — beta finding #14 (2026-12-01, branch `fix/proposal-pdf-mobile`)

The Dec 1 staging beta test (phone ~390px) opened the proposal PDF and the text ran off the right edge of the screen. Root cause: the PDF is a US Letter page (612pt ≈ 816 CSS px) rendered by PDFKit, and the preview page (`web/src/app/(app)/projects/[id]/proposals/[proposalId]/preview/page.tsx`) embedded it in a full-width `<iframe>`; a phone browser's PDF viewer does not fit-to-width inside an iframe, so the letter page renders at native width inside the 390px frame and the wrapper's `overflow-hidden` clips it instead of letting the page scroll. The PDF bytes themselves are fine, so the fix does not touch the letter PDF at all: below the `md` breakpoint the preview no longer mounts the iframe and instead renders the same proposal content as reflowable HTML — new client component `web/src/components/proposals/proposal-pdf-preview-viewer.tsx`, gated on the existing SSR-safe `useMediaQuery("(min-width: 768px)")` hook, so the iframe is never fetched on a phone and server rendering never hydrates mismatched. The HTML view mirrors the PDF in the PDF's own order (company header + "Client Proposal" / "Client Proposal Draft", customer/project meta, Investment panel, Scope, Assumptions, Exclusions, Timeline, Payment Schedule, Terms & Conditions, Acceptance with the recorded signature when signed), with price and date text from new pure helpers in `web/src/lib/proposal-preview.ts` that follow the PDFKit renderers and `app/modules/documents/format.ts` (USD with at most 2 fraction digits; UTC YYYY-MM-DD; estimate-backed vs draft price labels), and an "Open the PDF in a new tab" link for the print layout. At `md` and up the iframe PDF preview is unchanged. No route, permission, schema, or backend change; the invoice PDF has no iframe embed and is untouched, as are item #3 (PDF company name, #1227) and item #8 (bottom-nav overlap, #1217). Coverage: `tests/components/proposal-pdf-mobile.spec.ts` (real viewer + real compiled globals.css; at 390px the HTML view is visible, no iframe is mounted, page scrollWidth is 390 with the widest descendant at 373, and the price/scope/timeline/schedule/terms/acceptance content plus the long customer email all sit inside the viewport; at 1024px the iframe is mounted with the PDF URL and the HTML view is absent — fails pre-fix on the missing component) and `web/src/lib/proposal-preview.test.ts` (5 tests: currency/date/price/schedule/title, pinned against the PDF's exact text). Staging acceptance (open the proposal PDF preview on a real phone after merge + promotion; confirm the proposal reads fully at ~390px and the desktop preview still shows the PDF) is owed.

## Proposal Send requires a linked customer with an email — beta finding #6 (2026-12-01, branch `fix/proposal-send-guard`)

The Dec 1 staging beta test sent a proposal with no customer linked: "Send to customer" fired immediately with no confirmation and no portal link, and the proposal read Sent at 11:23 AM to nobody. Root cause: `ProposalsService.send()` flipped `draft -> sent` with no recipient check at all (the delivery event recorded a null `recipientEmail`), and the staff proposal page's Send button submitted with no recipient shown. The fix guards both layers. Server-side, `ProposalsService.send()` and `resend()` now 409 ("Link a customer with an email address to this project before sending…") when the project's linked customer is missing or has a blank email — after the draft's own validation (payment-schedule total) and before any mutation, event, or project update, so a malformed draft still reports its own defect first and an older bundle or direct API caller cannot send to nobody. The guard is a pure application check on the already-loaded `project.customer` relation (no schema or migration change, no RLS change, no permission change). Web-side, `ProposalLifecyclePanel` now receives the project's linked customer from the detail page (`project.customer`): with no customer, or a customer with no email, Send is rendered disabled with "Link a customer first" and a link to Edit project (where the #1215 customer picker lives); with a recipient, the panel shows "Sends to {name} ({email})" and Send opens an inline confirmation ("Send this proposal to {name} ({email})?" with Confirm send / Cancel) instead of firing immediately. Resend gets the same treatment (disabled with a link-a-customer message when there is no recipient, "Resends to {name} ({email})" otherwise). Coverage: `app/tests/proposals.service.test.ts` (send with no customer, send with null/blank customer email, resend with no customer — all 409 with no status flip, delivery, project update, or Athena event; each fails without the guard) and `web/src/components/proposals/proposal-lifecycle-panel.test.ts` (disabled Send + Edit-project link, recipient confirmation step, disabled Resend, page passes `project.customer`). Staging acceptance (proposal with no customer linked shows disabled Send; linked customer shows recipient + confirmation; send still records the recipient) is owed after merge + promotion. The customer portal / signature flow is the separate item #7, not this fix.

## Costbook search falls back to Knowledge Engine reference data — beta finding #5 (2026-12-01, branch `fix/costbook-knowledge-reference-fallback`)

The Dec 1 staging beta run searched the Costbook for "window" and got nothing — and Assemblies search was empty too — even though the Athena Review page claimed 293 assemblies and 1,795 cost items. Root cause: those counts come from the vendored Knowledge Engine dataset (`packages/knowledge-engine/exports/json/costbook.json` plus `assembly-index.json`), while Costbook search reads only organization-scoped DB tables (`prisma.costItem` / `prisma.assembly`), which are empty on a fresh org — nothing seeds them at signup. The fix surfaces the vendored dataset in the search path itself instead of waiting on Phase 3 staging population: `GET /api/v1/costbook/cost-items/search` and the assemblies search fill to 50 results from the vendored snapshot when the organization has fewer matching rows, and a bare text search on the Cost Items / Assemblies catalog pages that matches zero organization rows returns the reference rows as the page (no fallback for blank queries, subcategory/component-type filters, inactive-only, or template-only views). Reference rows carry `source: "knowledge-reference"`, `orgId: null`, `provenanceStatus: "unverified-legacy"`, a synthetic `knowledge:` id, and `referenceUnitCost` (corpus total unit cost when finite and positive, e.g. "Window Rough Opening Frame-Out" $75.00, otherwise null); no price is invented, organization rows sort first, and a name duplicate is never shown twice. They are shared reference data, not tenant data, so no organization's rows can leak to another. Reference rows are read-only everywhere they surface: the Costbook tables show a **Reference** badge with the reference price and hide Edit/Deactivate; assembly reference rows cannot be opened or installed; the Estimate builder shows them as **Reference** and blocks Add ("import it into your Costbook first"); recipe mapping and AI Estimate Assist target search exclude them. Importing a reference row into the organization catalog stays with the existing research-review flow — this change writes no CostItem rows. Coverage: `app/tests/costbook-knowledge-reference-search.test.ts` (17 tests: helpers, search fill + dedup, list-page fallback guards) and benchmark cases CBK-004/005 in `app/tests/athena-contractor-benchmark.test.ts` (reference rows carry the source/provenance/orgId contract; "window" returns priced reference matches). Staging acceptance ("window" search on a fresh staging org returns reference rows; builder shows Reference and blocks Add) is owed after merge + promotion.

## Daily Gemini spend cap — Athena (2026-11-26, branch `feat/athena-daily-spend-cap`)

Founder-approved 2026-11-26: the Athena kernel enforces a daily Gemini spend cap before calling the real provider — `ATHENA_DAILY_SPEND_CAP_USD`, default $1.00/day (~500 drafts at ~$0.002/call), `0` = kill switch. Spend is read per org per UTC day from the `AthenaGenerationRun` ledger (status `succeeded` or `failed` with non-null `estimatedUsd`); at the cap the kernel returns a succeeded response with a null message and an `athena_daily_spend_cap_reached` warning and never calls Gemini, and the fake provider is never capped. A cap trip emits a model/error telemetry span and feeds a new `daily_spend_cap_reached` alert rule (severity `high`); the existing $10 cost-spike rule is unchanged. The alert evaluation pipeline is scheduled (Vercel Cron route `GET /api/cron/athena-observability-alerts`, daily on the Hobby plan until Pro unlocks the intended 15-minute cadence) and emails newly-firing and newly-resolved alerts to `ATHENA_ALERT_EMAIL_RECIPIENT` (`hello@404tradeos.com`, decided 2026-11-27); it only runs once `ATHENA_OBSERVABILITY_MAINTENANCE_JOBS` (production `orgId:userId`) and the recipient are set on the API project, so until then the in-request telemetry span is the live cap-trip signal. Marked staging delivery proof: `GET /api/cron/athena-observability-alerts?test=true` (CRON_SECRET bearer, non-production deployments only — production refuses) sends one `[TradeOS Athena] TEST: ...` email to the configured recipient with no `athena_alerts` row and no rule evaluation; the dispatch-only caller is `.github/workflows/athena-staging-test-alert.yml` (`environment: staging`, staging CRON_SECRET from the GitHub staging environment secret placed by secret-rotation target `vercel-preview-staging+github-staging-env`). The cap check runs before every provider attempt. Concurrent or timed-out calls can incur spending before usage reaches the ledger. The org-wide read is a read-only STABLE SECURITY DEFINER function, `public.athena_org_daily_spend_usd` (migration `20261127050000_add_athena_org_daily_spend`, rehearsed on a disposable local Postgres 16: all 92 migrations applied cleanly): the generation-runs SELECT policy is actor-scoped, so a plain read would give non-admin actors separate budgets — the function sums the caller's session org and raises 42501 on an org mismatch (proven live: a technician session sees the org-wide $1.20, a foreign org sees only its own spend). Safety-blocked/empty responses persist as failed rows with their input-token usage, so blocked attempts count toward the cap. Part 2 audit: no CI/test/evidence path can reach the real provider (no workflow sets `GEMINI_API_KEY` or `ATHENA_PROVIDER_MODE`; the provider resolves to `disabled` in CI), and staging acceptance (S071/S069) deliberately keeps the real provider for its single live draft re-check, bounded by the cap. Coverage: `app/tests/athena-kernel.spendCap.test.ts`, cap tests in `app/tests/athena-kernel.service.test.ts`, rule tests in `app/tests/athena-observability.alerts.test.ts`, provider usage test in `app/tests/athena-kernel.gemini-provider.test.ts`, live proof in `app/tests/athena-spend-cap.integration.ts`.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:2711d338f4135d7cb7747840af96ffd0d056125d069e094086162c2f0754042b -->

## Vercel Fluid CPU fix, PR-2 — web read cache ([PR #1149](https://github.com/404TradeOS-LLC/TradeOS/pull/1149), merged in `d2117e51`)

Lever 2 core of the approved Fluid CPU fix plan. The [web proxy](<../web/src/app/api/proxy/[...path]/route.ts>) gives successful [allowlisted GETs](../web/src/lib/proxy-cache.ts) `Cache-Control: private, max-age=<TTL>` (30–300 seconds) and `Vary: Cookie`, and strips upstream `Set-Cookie` on that branch. Non-allowlisted reads, upstream errors, and mutations keep `no-store` and forward upstream cookies, including the ABC OAuth POST cookie. The layout and Today share token-keyed, request-scoped React reads for settings and Athena capabilities. Today also uses the dispatch summary wrapper. The assembly catalog and the AppNav dispatch badge use TanStack Query; the badge has a 30-second stale time and an organization-scoped key on the root client. The tenant provider creates a new client on each workspace-keyed mount, which is what makes its organization-less keys safe.

Navigation reads remain cacheable. After local writes, estimate builder and checklist refreshes, AI apply verification, assembly unit-cost refreshes, and the Brand Studio save preview bypass the browser HTTP cache with `cache: "no-store"`. The estimate and assembly unit-cost refresh helpers update their query entries directly. Install and deactivation invalidate the stable starter reuse-source key. The builder and codes hints use 30-second and 60-second stale times, respectively. This PR changed no backend APIs, schema, migrations, RLS, or environment variables. A behavioral route test (`web/src/app/api/proxy/[...path]/route.test.ts`) proves a 5xx on an allowlisted GET returns `no-store` and a 200 returns the private cache headers. Server Data Cache remains under the separate PR-6 approval.

### Post-merge follow-up risks

- **Tenant isolation in a warm browser.** Staging proof is pending. On an isolated deployment serving this merge or a descendant, warm Settings, the dispatch summary and badge, and the same Cost Item search in workspace A. Switch to B in the same browser, reload while the original entries are fresh, and repeat the same reads. Use distinguishable fixtures and verify B's payload and UI, including the catalog query and badge; switch back and verify A again. Check that sign-out prevents reuse of authenticated payloads. Verify `private` and `Vary: Cookie` on successful proxy responses without retaining cookie values. Any cross-workspace result warrants reverting the cache change.
- **Estimate freshness after remote and overlapping writes.** The builder's 30-second stale time governs refetch eligibility; it does not schedule a refetch, and the tenant client disables focus refetch. Verify the PR's 30-second expectation with two open tabs and no manual reload. In the editing tab, verify that a successful local write updates lines and totals immediately. Add a browser regression with the HTTP cache warm and responses deliberately reordered: AI apply verification and finalization write the same estimate key outside the builder helper's sequence guard. An older builder response can still replace newer lines or finalized status. Use one ordering rule for all writers, and check that the latest saved state stays visible after revisiting the estimate.
- **Assembly composition can outlive its stale time.** The assembly items query disables mount refetch to preserve appended pages, so a return visit with retained data can show an older composition after another tab edits it even when the unit cost refreshes. Use a multi-page staging fixture to check add/remove, switch and return, and pagination during a pending write. If composition remains stale, refresh it without discarding loaded pages. Also exercise a failed unit-cost refresh and verify the last cost stays visible with an error.
- **Proxy response contract.** The [route tests](<../web/src/app/api/proxy/[...path]/route.test.ts>) cover separate responses from the same allowlisted GET: 503 with `no-store` and no `Vary`, and 200 with `private, max-age=300` and `Vary: Cookie`. In isolated staging with the browser cache enabled, return a 503 for `/api/proxy/athena/capabilities`, restore upstream, and repeat the same request without bypassing the cache. Confirm the repeat reaches upstream and returns the recovered 200 and fresh payload. Cookie handling still needs route coverage: assert that a cacheable 200 strips upstream `Set-Cookie` and that the ABC OAuth authorize POST returns `no-store` and forwards its browser-binding cookie. If an allowlisted GET starts setting a required cookie, take it off the allowlist before rollout: the current proxy would drop the cookie and cache the body.
- **Invocation savings and request deduplication are unverified in deployment.** Capture browser memory or disk hits on repeat navigation with DevTools cache enabled. Compare seven days before and after deployment for web-project invocations and GB-hours, with request volume for context. Trace a single Today render to confirm layout and Today share one upstream settings read and one Athena capabilities read; the source tests check wiring but do not establish per-request deduplication. Record these results before using PR-2 savings to justify PR-6.

<!-- /coderabbit-ai-generated:v1 -->

## Vercel Fluid CPU fix, PR-3 — Athena timeout caps, auth select trim, bounded /ready probe ([PR #1159](https://github.com/404TradeOS-LLC/TradeOS/pull/1159), branch `feat/fluid-pr3-api-slimming-safe`)

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:f92c117fc3723d433a794619e1f61c37066035ceb0a93892204f6d45c14dd812 -->

[PR #1159](https://github.com/404TradeOS-LLC/TradeOS/pull/1159) merged as `f557154b`. It bounds the Gemini fetch by the provider deadline, marks provider and request timeouts non-retryable, and suppresses “Retry safely” for thrown HTTP 504s. The auth membership query selects only `orgId` and `role` with the same filters and ordering. The readiness probe now uses one transaction with a five-second statement timeout, acquisition budget, and application response budget. The merged diff includes both review fixes: classify a stalled Gemini response body as a provider timeout and give the readiness transaction the full acquisition budget.

### Post-merge follow-up risks

- **Timeout counts can miss provider failures.** The kernel timer returns `athena_provider_timeout` in state `cancelled`; the [controller](../app/backend/controllers/athena.controller.ts) maps that state to HTTP 499 before it checks the error category. The fetch timeout can instead produce a failed result with HTTP 504. Before changing deadlines, compare the first 24 hours after deployment with a comparable baseline: record successful drafts, both timeout codes regardless of HTTP status, and gateway 504s without an Athena result. Investigate any material rise. Add route coverage for both provider timeout paths and the request deadline, and reconcile the [API reference](API_REFERENCE.md) with the observed status mapping.
- **Shorter deadlines can cut off healthy drafts.** On staging, collect p50 and p95 from about 20 representative authenticated drafts and record the timeouts alongside the timings. Require p95 below 5,000 ms before trying the environment settings `ATHENA_PROVIDER_DEADLINE_MS=5000` and `ATHENA_REQUEST_DEADLINE_MS=10000`. Recheck draft completion in staging before promoting the settings to production. Keep the code defaults (provider deadline raised 8,000 → 12,000 ms on 2026-12-11 staging evidence, with one bounded adapter retry on transient provider failures inside the deadline; request deadline unchanged at 15,000 ms).
- **A gateway 504 and a recorded Athena timeout have different retry implications.** The workspace already treats a full result envelope as a known outcome and never replays it. The status rule applies to thrown errors and also suppresses retry for a gateway 504 without an Athena result, where the outcome may be unknown. Verify both response shapes through the proxy and workspace, plus a retryable transport error. Preserve the same idempotency key for any retry of an ambiguous submission; verify separately that a manual resend is a new request.
- **A fast readiness response does not establish connection recovery.** The fake timer test proves the application returns on time; the race does not cancel the losing database transaction. With real PostgreSQL and the deployment's single connection pool settings, test a connection held briefly, acquisition exhausting the budget, and a stalled statement. Verify readiness recovers after the fault clears and a subsequent checkout can serve an authenticated read without inheriting the probe's statement timeout. The PR reports local integration was blocked. On the deployed build, verify HTTP 200 from production `/ready` with schema `ok` and project ref `kssaceuetdjwfqnbzhly`, and match the live `/health` commit SHA to the intended deployment. Update the [production health runbook](PRODUCTION_HEALTH.md), which still describes only `SELECT 1`, to cover the schema gate and what a timeout shows.
- **Tenant isolation must carry forward into transaction changes.** The select trim changes no membership decision, RLS policy, or schema. Complete staging sign-in and an authenticated read in the expected workspace. Before merging auth `set_config` into the database session transaction or splitting the Athena transaction in Fluid PR-4, require PostgreSQL coverage for an allowed member, an inactive membership, a foreign organization, and successive calls by different tenants on a reused connection. Verify the authorized read succeeds, denied reads return no tenant data, and neither identity nor role carries over.

<!-- /coderabbit-ai-generated:v1 -->

## Fluid PR-4 — Athena transaction split (branch `feat/fluid-pr4-athena-tx-split`, 2026-11-27; PR #1168 merged 2026-11-28 as `a4980849`)

Lever 3 change 3.1 from the Vercel Fluid CPU fix plan (Option A, founder-approved 2026-11-26): `POST /api/v1/athena/chat` no longer runs inside the request-scoped RLS transaction. The chat route is mounted before `databaseSession` (same pattern as the costbook codes-ingestion route, issue #946); the controller establishes the validated session actor via `runWithSessionActor`, and every Athena persist opens its own short RLS session from that actor (`runInDatabaseTransaction` in `app/db/requestSession.ts`, extended to `set_config` the same four session variables when no ambient transaction exists). An Athena draft therefore holds one pool connection for ~0s of provider wait (vs up to 15,000 ms before), and `RLS_TRANSACTION_TIMEOUT_MS` (60s) stops being reachable from a slow model call. All other Athena routes (capabilities, approvals) stay behind `databaseSession` unchanged; no RLS policy, auth decision, provider/model, flag, or `/health` + `/ready` contract changed. Write coalescing (3.3) and the server Data Cache (2.5) are gated follow-ups and are NOT in this PR.

Atomicity change (deliberate): separate persists no longer share a transaction, so a chat that fails mid-persist can leave partial records. The eight enumerated states, each covered by a test: (1) execution created then a later persist fails → orphaned non-terminal execution persists (was: whole request rolled back); (2) generation persisted then finalize fails → generation without a succeeded execution; (3) generation persist fails after a successful provider call → draft returns failed, execution finalized failed, no generation row (spend-cap ledger misses that call); (4) audit/telemetry write fails — already best-effort, draft unaffected; (5) idempotency reserve commits then the request fails before complete/release → reservation stays `reserved` until `releaseIncomplete`/TTL and a retry with the same key fails closed as a duplicate instead of re-executing (no double execution; the normal failure path releases it). With the PR-4 review follow-up, a failed/expired/cancelled tool action rolls the reservation back together with the mutation, so a retry re-executes rather than replaying the cached failure; the stuck-`reserved` case now requires the reservation to have committed outside the kernel's single action transaction; (6) spend-cap read fails → draft fails without rolling back earlier writes; (7) provider succeeds and generation persists, then the response fails or the client disconnects → records persist (were rolled back); (8) deadline exceeded around the provider wait → terminal `cancelled`/`expired` execution persists (was rolled back on timeout). The kernel wraps a whole tool action (reserve, mutation, complete) in one short transaction, so the idempotency reservation still guards the mutation it reserves.

This discharges the CURRENT_STATE gate above ("Tenant isolation must carry forward into transaction changes"): live-PostgreSQL coverage in `app/tests/athena-chat-tx-split.integration.ts` proves an allowed member's chat commits and is visible from a second connection mid-provider-wait, `resolveAuthContext` denies an inactive user and a user without an active membership (403), a foreign org's short session sees no org-A execution, and successive calls by different tenants on the reused connection leave no identity behind (bare read returns nothing; cross-org read returns null). Unit coverage in `app/tests/athena-chat-tx-split.test.ts` (9 tests: no transaction held during the provider wait, short-session actor `set_config`, partial failures 1/2/3/4/6/8) and route coverage in `app/tests/athena-chat-route-split.test.ts` (chat never enters `databaseSession`; capabilities still does). Local evidence: unit + integration run against a disposable local PostgreSQL 16 (92 migrations, restricted `tradeos_app` role). Staging check after merge is the PR-queue runner's job.

## Fluid PR-5 — Athena write coalescing (branch `feat/fluid-pr5-write-coalescing`, 2026-11-28; PR #1171 merged 2026-11-28 as `355f0ff3`)

Lever 3 change 3.3 from the Vercel Fluid CPU fix plan (Option A, founder-approved 2026-11-26; gated follow-up approved the same evening; Billy's start order 2026-11-28): the Athena draft path's per-request write fan-out is coalesced without changing the in-memory lifecycle state machine. Intermediate state hops are no longer persisted one row each — `applyTransition` (`app/modules/athena-kernel/service.ts`) still asserts every hop against the A1 table and advances the in-memory state identically, but only the initial `created` row (written with the execution create) and one terminal transition row are persisted; `needs_clarification` persists like a terminal state because the kernel returns immediately after entering it. The terminal row's metadata carries `transitionTrail`, the ordered list of intermediate hops (`fromState`/`toState`/`reasonCode`), so the forensic trail survives in compressed form. Telemetry spans are validated and sanitized exactly as before (`buildTelemetryRecord` + `assertValidTelemetryRecord`) but buffered and flushed once in the `finally` block via one `createMany` (`executionStore.persistTelemetryRecords`); audit events are likewise buffered and flushed once via `AthenaAuditStore.recordMany` (new optional method; stores without it fall back to one `record()` per event, and the Prisma store's batch path keeps the per-event correlation lookup only for `execution_completed` events lacking action/approval ids). `recordAthenaTelemetry` itself is untouched — other callers keep their immediate single writes.

Measured on the draft path (router-planner-enabled, fake provider, real Prisma audit store, test counting Prisma calls in `app/tests/athena-chat-tx-split.test.ts`): **21 writes → 8 writes per successful draft** (create 2 + terminal transition 2 + finalize 1 + generation 1 + telemetry `createMany` 1 + audit `createMany` 1). End-to-end production is 10 (the controller's own two audit writes — `authentication_succeeded` and the terminal `execution_completed`/`failure` — are outside the kernel boundary and unchanged). The audit minimum from the plan's Section 7 item 2 is kept in full: execution create, terminal transition, terminal audit event, and generation record — nothing beyond it was cut to hit the count.

Partial-failure shape changes vs PR-4 (state 1 moves, the rest hold): (1) a failing execution update is now first hit at the terminal transition, after the provider call and the generation persist — the provider IS reached and the generation row persists, while the execution stays orphaned in `created` (the terminal transition's create rolls back with its update, one short transaction per pair, and the catch block's terminal retry fails the same way); (2) unchanged — generation persisted, finalize fails; (3) unchanged; (4) is now the batch-flush failure — a failing telemetry `createMany` (or audit `recordMany`) never fails the draft; (5b) unchanged — a failed tool action still rolls its business write back inside the action transaction (`AthenaFailedActionRollbackError` sentinel). New limitation: buffered spans/audit events are lost if the process dies before the `finally` flush (the plan-blessed deferral trade-off); the persisted execution and generation records still stand. The server Data Cache (2.5) remains a separate gated follow-up and is NOT in this PR.

## Fluid PR-6 — server Data Cache (branch `feat/fluid-pr6-server-data-cache`, 2026-11-28; PR #1176, draft)

Lever 2 change 2.5 from the Vercel Fluid CPU fix plan (Option A, founder-approved 2026-11-26; gated follow-up approved the same evening; Billy's start order 2026-11-28 "Start fluid PR-6") — the last Fluid item. The eleven reference getters in `web/src/lib/api.ts` are served from the server Data Cache via `unstable_cache`: `listCostbookDivisions/Categories/Subcategories/Materials/LaborRates` (120 s), `getKnowledgeStats/Trades` (300 s), and the four brand-studio getters (300 s). The cache key is `[namespace, orgId, paramsKey]` and the tag is `<namespace>:<orgId>` (`web/src/lib/data-cache-keys.ts`, pure and directly unit-tested); the session token is never an argument — the fetcher is a zero-argument closure over the caller's token, because the installed Next 16.4.6 implementation serializes the arguments into the invocation key (`cb.toString() + "-" + keyParts.join(",") + "-" + JSON.stringify(args)`), so a token argument would put a secret in the key and shard the cache per user. The orgId comes from the session token's org claim; sessions whose token carries no org claim fail closed to an uncached `apiFetch`. Review repair (PR #1176, Codex P1 + CodeRabbit Critical): decoding the token verifies no signature — the HS256 secret lives on the backend only — so a forged cookie carrying another org's orgId would have read that org's warm entry without the backend ever seeing the token. Every getter now routes through `getVerifiedCachedOrgRead`, which verifies the caller with the backend (`GET /api/v1/auth/memberships`, request-scoped via React `cache()` in `web/src/lib/verified-org-access.ts`, one call per request shared with the layout) and confirms the token's org is among the caller's memberships before any cache read; any verification failure falls back to the uncached fetch, where the backend enforces JWT + membership exactly as before change 2.5. No userId is in the key: the backend read paths for all eleven take only `auth.orgId` (costbook lists, brand-studio reads) or return a global snapshot (knowledge), and none varies by role — verified against the backend handlers before implementation. Memberships stay `cache: "no-store"` (asserted in `layout.test.ts`); no per-user, queue, money, or auth path is cached, and no getter uses `next: { revalidate }` fetch caching (the URL, not the org, would key it). Mutations revalidate through the server action `revalidateOrgDataCache` (`web/src/app/actions/data-cache.ts`, `updateTag` — `revalidateTag` single-arg is deprecated in Next 16), wired best-effort into the hierarchy/materials/labor-rates catalog mutation handlers and the brand-studio save/upload/asset flows; knowledge has no invalidation wiring because the backend snapshot is static per deployment and `resetKnowledgeRepositoryCache` is test-only, so the 300 s TTL is the only freshness mechanism. Two-tenant separation is proven by a vm behavioral test with a faithful fake of the installed `unstable_cache` key computation (separate entries per org, cache hit on repeat, TTL expiry, org-scoped `updateTag` eviction); the live two-tenant staging proof is the merge gate and is NOT yet run — the PR must not merge until it passes.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:c0f3ad6a340cd07c6b9af820ba1ad78575176866f38b45901b0c607832eb408e -->

## ATHENA UNDERSTOOD — saved-scope interpretation on read, Option A (merged; staging acceptance pending)

The assist page showed the "Athena understood" summary only after a fresh draft generation in the same session, because the parsed scope was never persisted anywhere — only the footing clarification is stored, and the page passed `initialStructuredDraft={null}`. `GET /api/v1/estimates/:id/ai-estimator/interpretation` (requires `billing.read`) re-derives `{ parsedScope, clarification }` deterministically from the saved project scope on every read, using the exact derivation `POST /ai-estimator/draft` uses (Knowledge Runtime match, then the local scope parser, then the saved-scope clarification) with no line items, no generation record, no activity entry, and no LLM call. The assist page fetches it server-side on load — a failed read leaves the page manual-only — and seeds the "Interpreted scope" and "Athena understood" sections until a fresh draft replaces it; work categories still come only from a generated draft, and the interpretation never feeds suggestions or apply. `parsedScope` is null only when the project has no saved scope; `clarification` is null when the saved scope raises no applicable question. Backend coverage in `app/tests/structured-ai-estimator.service.test.ts` (re-derivation, null-scope, 404, 503, and draft-equivalence cases); frontend contract coverage in `web/src/components/estimate-assist/ai-estimate-assist-interpretation.test.ts`. See [AI Estimate Assist](modules/ai-estimate-assist.md#saved-scope-interpretation-on-read-athena-understood-option-a--2026-11-30). [PR #1194](https://github.com/404TradeOS-LLC/TradeOS/pull/1194) merged as `72426f0f5e0056ccd88755ba937b03c20bcaa952`. See the [follow-up risks and staging acceptance checks](operations/PR_1194_FOLLOW_UP_RISKS.md). The builder Scope stage renders the same summary too (Billy's word 2026-11-30 ~22:09 EST, "Put it in the builder Scope stage too"): `ScopeInterpretationSummary` in the Scope stage reads the same endpoint client-side through the proxy (`getSavedScopeInterpretation` in `web/src/lib/estimate-scope-interpretation.ts`), keyed on the trimmed persisted scope and failure-tolerant — a failed read shows a nonblocking "Athena summary could not load" notice with retry (the clarification section's pattern), never a blocking error. The section is suppressed while the scope is dirty, and renders only when the response's `scopeOfWork` matches the persisted scope, so a refetch can never show another scope's parse. It sits alongside the F1 clarification summary and shows the parsed scope (quantities from the parser's own source text, materials, detected trade + confidence, site constraints, missing information); it never feeds suggestions or apply. Contract coverage in `web/src/app/(app)/projects/[id]/estimates/[estimateId]/estimate-scope-interpretation-contract.test.ts`.

<!-- /coderabbit-ai-generated:v1 -->

## ABC shared-catalog importer Phase 0 — probe instrumentation (branch `feat/abc-catalog-phase0-probe-735`, 2026-11-26; live run pending)

Phase 0 ("prove the numbers", issue #735) instruments the existing sandbox evidence probe instead of building any importer: `AbcCatalogClient.listRaw` returns parsed provider pages intact for census use (no HTTP route exposes it; `list()` behavior is unchanged), and `probeAbcSandboxCatalogPhase0` fetches exactly three pages at `itemsPerPage=1000` plus one hierarchy page, times each page, and returns only counts, page latency p50/p95 (nearest-rank), and a field census — UOM roles, dimensional variations, hierarchy nesting order, estimated full-catalog storage at 2–5 KB/item. It fails closed on pagination drift, duplicate identities, or any price-like payload key; hierarchy shape deviations are recorded as census findings, not failures. The manual workflow gains a `phase0` input with the same `VERIFY_ABC_SANDBOX_PRODUCT_READ` confirmation and a sanitized Phase 0 step summary. Still zero stored rows, no pricing, no database connection, no Material/Estimate writes. The live sandbox run happens after merge (workflow is main-only, credentials live in the `abc-sandbox` environment, none available locally); its numbers are then posted to #735. DB headroom against the Supabase plan is a Phase 1 check — no plan/limit record exists in the repo. Staging verification is gated on the Vercel 402 being cleared.

First live run 45901367450 (2026-11-26, on the merged commit) FAILED with the generic `provider_or_schema_failure` after ~43 s — consistent with repeated 12 s request timeouts on 1000-item pages (a 25-item page was once observed taking ~29 s), but not proven by the redacted output. Follow-up fix in progress: a 120 s per-request timeout with 2 attempts for Phase 0 only, a 20-minute workflow cap, and distinct failure codes (`provider_request_failed`, `provider_unavailable_http_*`, `schema_mismatch:<field-paths>`) so the next failure names its cause. No numbers were produced; nothing was posted to #735 yet.

Second live run 45904451563 (2026-11-26, on the merged timeout fix `f0d5e3d1`) ran ~51 s — past the timeout — but FAILED with `catalog_probe_hierarchy_shape_mismatch`: real sandbox hierarchy levels do not all carry `code`/`label` as the docs describe, and the probe failed closed on that. Follow-up fix in progress: the hierarchy census records shape deviations as findings (`<level>:missing-code`, `<level>:missing-label`, `<level>:not-object:<kind>`) instead of failing the run, so the next re-dispatch reports the main-page numbers plus the real hierarchy shape. CodeRabbit on #1129 caught a second abort path the census fix missed: the strict `listHierarchy()` mapping throws on a level missing `code`/`label`, so the probe now reads the hierarchy page through the probe-only `listHierarchyRaw` (no mapping) and censuses it too. The probe still fails closed on pagination drift, duplicate identities, and any price-like key.

Third live run 45910971460 (2026-11-26, on merged #1129 `c93b265f`) PASSED validation — the Phase 0 probe completed in 1m 36s. The numbers live in the step summary, which is only readable in the authenticated web UI (no API exposes it); follow-up fix in progress: echo the summary to the job log so the numbers are API-retrievable, then re-dispatch and post them to #735.

Fourth live run 45912230210 (2026-11-26 ~23:40 EST, main `aab1b08a`) PASSED — Phase 0 acceptance posted to #735 (comment 7205823669): provider total 258,494 items / 259 pages at 1,000/page; page latency p50 ~21.5 s / p95 ~28.2 s (full pull ~1.5 h provider time); `branches` 0/3,000 populated in sandbox; hierarchy endpoint 9,059 paths / 182 pages, 2,993 full six-level / 7 partial of 3,000 sampled, with a small set of empty level nodes. Storage estimate 0.53–1.32 GB before indexes.

## ABC shared-catalog importer Phase 1 — schema + RLS (issue #735, branch `feat/abc-shared-catalog-schema-735`)

Phase 1 creates the shared-catalog schema with no importer code: migration `20261127010000_add_abc_shared_catalog` adds `abc_catalog_items`, `abc_catalog_hierarchy` (a table, not a view — hierarchy is seeded from its own endpoint and needs its own index), `abc_catalog_sync_runs`, and `abc_catalog_sync_state`, all org-less with forced RLS, global SELECT for any authenticated session, ingestion-only writes under the `app.abc_catalog_ingestion` flag, and no DELETE policy anywhere; plus the migration-seeded global ABC Supply `Supplier` row (fixed id `73500001-0000-4000-8000-000000000001`, org-less) with a partial unique index and a global-read policy on `suppliers`. All four catalog tables are empty after the migration — the Phase 2 importer fills them. Live RLS coverage in `app/tests/rls.integration.ts` proves any org can read, no org can write, and the background session can write under the flag; `app/tests/abcCatalog.migration.test.ts` guards the migration shape. Migration rehearsal ran on a disposable local Postgres 16 cluster (trust auth, no credentials): all 91 migrations applied cleanly via `prisma migrate deploy`, tables verified empty, global row seeded exactly once with an idempotent re-insert, RLS enabled + forced with all 17 policies present, and live RLS behavior spot-checked as a non-superuser role (tenant read sees rows, tenant INSERT fails 42501, tenant UPDATE/DELETE affect 0 rows, flag-session INSERT/UPDATE succeed, DELETE still affects 0 rows). The rehearsal caught and fixed one real bug before the PR: the partial unique index predicate did not match the `ON CONFLICT` specification (`42P10`). Open checks carried forward: Supabase disk headroom + capacity budget (no Supabase connector exists in this environment and no plan/limit record exists in the repo — the check is: Supabase dashboard for refs `kssaceuetdjwfqnbzhly` (prod) and `qfbgdkbamfaasmtjfyru` (staging), Settings → Database → disk usage vs the plan's included storage, confirming ≥ ~2 GB free for the 0.53–1.32 GB catalog plus trigram/GIN indexes and refresh headroom, before the Phase 2 import); staging verification is gated on the Vercel 402 being cleared. Phase 2 starts from this schema: importer service reusing `AbcCatalogClient.list`, checkpoint-after-commit, content-hash upsert, `Inactive` → not displayable.

## ABC shared-catalog importer Phase 2 — resumable full import (issue #735, branch `feat/abc-catalog-full-import-735`)

Phase 2 builds the importer on the Phase 1 schema: `app/modules/supplier-integration/abcCatalogImport.ts` reusing `AbcCatalogClient.listRaw` (the only read path returning `Inactive` items), paging at 1000/page with checkpoint-after-commit in `abc_catalog_sync_runs` (resume from `checkpoint_page + 1`, cumulative counts), SHA-256 content-hash upsert keyed on `item_number` (second identical run is 0 adds / 0 updates), `Inactive` → `is_displayable = false`, per-item failure capture without aborting the sync, DB-transaction failure aborting the run, provider-drift abort as `partial`, truncated-page abort as `partial` (`catalog_import_short_page`, checkpoint preserved) except a final-page shortfall within the documented 3-item provider drift (#735, founder-accepted 2026-11-30: listing 258,491 vs reported 258,494), which is tolerated and recorded as `providerDriftItems` on the report, empty-first-page fail-closed with stored data retained, a checkpoint-0 resume that revalidates page 1 instead of restoring empty totals, run-ownership serialized with a transaction-scoped advisory lock, 120 s page-transaction budget with hierarchy paths batched per page, bounded dry run ending `partial` (not `succeeded`), and a counts-only stdout report (failing item numbers stay in the run row), and hierarchy seed from `GET /api/product/v1/hierarchy` plus item payloads with empty level nodes preserved. One-shot CLI `app/scripts/run-abc-catalog-import.ts` (`--dry-run` first, `--max-pages`, `--resume`, `--db-capacity-bytes`; exit 0/2/1 for succeeded/partial/failed) and manual workflow `.github/workflows/abc-sandbox-catalog-import.yml` (main-only, `abc-sandbox` environment, exact confirmation `IMPORT_ABC_SANDBOX_CATALOG`, sanitized step-summary counts, 360-minute timeout for the ~1.5 h full pull plus second pass). No prices stored (explicit field allowlist + price-key rejection, asserted in unit and integration tests) and no `SupplierProduct`/`Material` rows created (the service has no access to those models, asserted with throwing spies). Headroom gate discharges the Phase 1 open check: the importer measures `pg_database_size` and requires capacity − used ≥ ~2 GB, with capacity from `ABC_CATALOG_DB_CAPACITY_BYTES` recorded from the Supabase dashboard — it fails closed without one and never guesses. Local evidence: unit tests 30/30 and live-Postgres integration tests 5/5 (disposable local Postgres 16, 91 migrations, restricted `tradeos_app` role) proving the full import, 0/0 second run, live resume, dry-run writes nothing, empty-response fail-closed, and resume of a run that failed on an empty first page. The workflow imports into a disposable Postgres in the runner, not staging: no single GitHub environment holds both the ABC credentials (`abc-sandbox`) and a staging database URL (`staging`), so a staging-DB run is blocked on the owner placing one half with the other (exact action in the workflow header and runbook `docs/operations/ABC_SUPPLY_CATALOG_IMPORT.md`); the same script runs against staging unchanged once placed. Live workflow evidence (dry-run bounded, bounded write + in-job resume via `resume_to_completion`, full import with second-run 0/0) is dispatched after merge and recorded on #735. Staging verification via the deployed app remains gated on the Vercel 402 clearing. Dry runs now log one stderr line per hierarchy and item page (counts only), the workflow tees the CLI's stderr to the live step log, and a CLI exit without a report fails validation with the CLI exit code instead of a bare JSON SyntaxError. Importer failures now keep their cause: the stored run error and the rethrown error carry the failing phase and page, the checkpoint, and the hierarchy paths seen (counts only, sanitized — no tokens, credentials, or payload content), and the CLI prints `ABC shared-catalog import failed: <code>: <cause> (<context>)` instead of the bare code, so a run that dies with no report (run 46478347416 failed with only the bare `catalog_import_failed` code) is diagnosable from the step log. On an HTTP 401 from the catalog provider, the client drops its cached server token, re-mints once, and retries the page once — run 46520022960 died on seed page 134/182 with a 401 ~31 min in because the token minted at run start expired mid-run; a second 401, or any other 4xx denial, still fails immediately. The hierarchy-seed page transaction now carries the same 120 s budget as the item-page transaction: the seed ran on Prisma's 5 s interactive-transaction default and live run 47599876745 failed on seed page 7 with "Transaction not found" (pages 1–6 committed, 350 paths seen) while the dry run, which never writes, had passed; a unit test asserts the seed transaction's timeout options. A resume past a committed item checkpoint skips the hierarchy re-seed and starts at `checkpoint_page + 1`: the seed runs before item page 1, so a nonzero checkpoint proves it already committed, and re-seeding in full burned ~90 min before the resume reached its checkpoint (run 49243603358 died on hierarchy page 143/183 with item checkpoint 219, leaving item pages 220-259 unreached); fresh runs and checkpoint-0 resumes still seed in full, and remaining item pages still upsert their payload hierarchy paths in-page. The seed phase checkpoints per page (`hierarchy_checkpoint_page` + pinned `hierarchy_total_*` on the run row), so a stall mid-seed resumes at the next seed page under the drift guard instead of re-seeding from page 1 (fresh run 49282504286 died on hierarchy page 161/183); the Layerbase workflow preflight fails closed until an operator applies `app/scripts/sql/abc-layerbase-hierarchy-checkpoint.sql` to the persistent database.

## ABC stored-catalog read service — Phase 3 (issue #735, branch `feat/abc-stored-catalog-read`)

Phase 3 wires the staging Layerbase catalog (258,491 items, imported Dec 6, 2026) into Costbook reads without touching production. New module `app/modules/supplier-integration/abcStoredCatalog.ts` owns the only Layerbase connection: one module-scoped lazy `pg` pool (max 1 connection per warm API instance, 10 s idle timeout, certificate- and hostname-verified TLS via `sslmode=verify-full` on the direct endpoint — the pooler host is rejected for the reader), an 8 s deadline across the Layerbase phase (up to 6 s to connect, the remainder shared by the count + page statements — never a fresh timeout per statement), and a retryable `abc_stored_catalog_unavailable` state on timeout/outage instead of a successful empty page. New routes `GET /abc/stored-catalog`, `GET /abc/stored-catalog/items/:itemNumber`, `GET /abc/stored-catalog/hierarchy` sit behind `costbook.read` plus the mutual-ABC-customer eligibility gate (org must own an `ABC_SUPPLY` Supplier; ineligible orgs get 403 before any catalog query) and the staging-only switch `ABC_CATALOG_STORED_READ_ENABLED=true` (off on Vercel Production regardless of the flag). The routes run before the request database session. The application-level join (§2 of the design) searches Layerbase first, pages by stable rank + item number, then resolves the org's verified `SupplierProduct` mappings and latest `SupplierPriceObservation` per product (selected in the database) in one batched Supabase query each in short org-scoped sessions outside the 8 s deadline — joined in memory on the exact opaque `item_number`, leading zeros preserved, never numerically normalized, never name-matched; unmapped or ambiguous skus stay `unpriced`, and enrichment failure returns reference results labelled `pricing-unavailable`. No transaction is held open across the two databases. The reader URL (`ABC_CATALOG_READ_DATABASE_URL`) was NOT placed on either Vercel project (backend `tradeos-costbook` or web `tradeos-costbook-web`, checked Dec 6, 2026) — the service, routes, unit tests (27/27) and the live RLS suite (`app/tests/abc-stored-catalog-rls.integration.ts`, skipped without both role URLs) are built, but no live staging read has run: the exact missing step is placing the reader URL in the staging backend env (owner action; the reader password was set by Billy Dec 5 and is never recorded). Staging verification owed after placement: authenticated desktop + 390 px search/detail/selection, unpriced handling, cold wake, failure isolation, and the live RLS suite run. The web UI still calls the sandbox endpoints; pointing Costbook search at the stored-catalog endpoints is a separate follow-up. The sandbox API browse is unchanged and stays the production read path.

## TradeOS master logo package is the canonical brand source — 2026-11-25 (branch `fix/tradeos-brand-logo-source`)

The master logo package (carpenter's-square T mark; copper #C98460, charcoal #222426, warm ivory #F7F5F1) is committed verbatim at `docs/brand/tradeos-master-logo-package/` (README, manifest, vector/, print/, preview/, web/) and is the canonical brand source. Served files live under `web/public/brand/` as byte-identical copies of the package `web/` files, enforced by a hash test (`web/src/app/brand-source.test.ts`); the login entry art is the package vector files in place (`web/public/entry/mark.svg` = `vector/tradeos-mark-light.svg`, `web/public/entry/wordmark.svg` = `vector/tradeos-wordmark-dark.svg`, dark entry surface). The code-drawn mark/wordmark geometry in `web/src/components/entry/logo-paths.ts` is verified byte-identical to the package SVGs by the same test; MetalLogo and the cinematic entry keep their metallic rendering of that geometry. Tab, PWA, Apple, and social images now come from the package: root metadata declares `/brand/favicon.svg` + 32/16 PNGs and `/brand/apple-touch-icon-180.png`, Open Graph/Twitter use `/brand/social-share.png` (1200x630), the manifest points at `/brand/pwa-192.png`, `/brand/pwa-512.png`, `/brand/apple-touch-icon-180.png` with `#222426` background/theme, and `web/src/app/favicon.ico` is the package ICO. The generated `icon.tsx`, `apple-icon.tsx`, `opengraph-image.tsx`, and `pwa/icon-192` + `pwa/icon-512` routes are deleted; the maskable route stays (the package ships no maskable variant) and renders the canonical mark at safe-zone scale on `#222426`. The app-nav mark tile is `#222426`. Five unreferenced `web/public/tradeos-entry-*.svg` files were removed. Brand Studio defaults are the package files as display fallbacks (never persisted into an organization's profile): fresh organizations resolve logo/icon/watermark/cover to `/brand/*` and colors to the package palette in both the web preview (`web/src/lib/brand-studio.ts`) and the backend preview (`app/modules/brand-studio/service.ts`, `TRADEOS_BRAND_DEFAULTS`); explicit profile values and uploaded assets win, the favicon derives from the organization's own logo before falling back to the package mark, mono/print variants derive only from organization-owned art, and the setup checklist/completion still measure the organization's own branding. Deliberately unchanged: the `globals.css` `--copper` UI tokens (WCAG-adjusted, not brand colors) and the entry module's own `--ivory`/`--graphite` tokens. Print/vector masters stay out of the served bundle in `docs/brand/`. No migration, no secret, no production touch.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:b191dbabeb8931d81a980fa8d19eea3818255334243546c0fec1584050a631c1 -->

### Post-merge follow-up risks ([PR #1114](https://github.com/404TradeOS-LLC/TradeOS/pull/1114))

- **Brand Studio preview compatibility.** The favicon variant used to prefer an uploaded icon asset over an explicit profile icon URL. It now prefers the explicit URL in [both](../app/modules/brand-studio/service.ts) [preview builders](../web/src/lib/brand-studio.ts), so organizations with both sources can see a different favicon. The API also now emits `source: "default"` and relative `/brand/*` URLs where slots could previously be missing. Add a fixture with distinct explicit and uploaded icons, verify saved and unsaved previews agree, and confirm preview clients accept the new source and resolve package URLs against the web origin. Document the intended precedence.
- **Document branding across delivery paths.** [Document branding](../app/modules/documents/branding.ts) detects a platform fallback by exact URL, so an explicitly saved primary URL equal to the package path can lose to an older legacy logo. Test that collision and both legacy logo sources, then use source provenance if explicit selection must always win. Open a fresh organization's closeout document through the web proxy and verify the package image loads from the web origin. Check an organization with its own uploaded logo in the same flow. PDFs should still use approved organization storage bytes or the company-name fallback; keep the [tenant-scoped PDF loader](../app/modules/documents/pdf-logo-storage.ts) in place.
- **Cached metadata and install assets.** The old `/icon`, `/apple-icon`, `/opengraph-image`, and `/pwa/icon-{192,512}` routes were removed. A client holding pre-merge metadata or a manifest can still request them. After staging promotion, test a fresh and an existing install on Android and iOS, including the generated Android maskable icon. Check the favicon, login art, and social card at 1440, 1024, 768, and 390 px, and verify an unauthenticated crawler can fetch the new social image. If old URL requests cause missing artwork, assess redirects to the package assets.
- **Verification gaps.** The PR reports that the affected API suites passed, but the full API suite and build were interrupted locally. Confirm their CI results for the merged or promoted revision. The PR discussion does not establish staging or real-device acceptance.
- **Documentation drift.** The older social preview and install icon entries below still describe generated routes. Mark those entries as superseded by #1114 so deployment checks use the current URLs and retain only the still-open acceptance checks.

The merged diff addresses the review findings about legacy document logo precedence and deriving mono/print variants from an organization-owned primary logo. It contains no schema, migration, authorization, or RLS changes.

<!-- /coderabbit-ai-generated:v1 -->

## Estimate Price-stage pricing provenance disclosure + builder offline notice — DES-10 (branch `feat/des10-price-provenance-offline`, 2026-11-28)

<!-- DES-10-PROV-START: keep this entry delimited; parallel DES-10 lanes edit other sections of this file. -->
The estimate Price stage now carries a Pricing provenance disclosure (Figma frame 378:442) and the builder carries a builder-wide offline notice (frames 287:201 / 1045:28935). `summarizePriceReadiness` (`web/src/lib/estimate-price-readiness.ts`) now also counts `supplierCurrent` (readiness "current") and `noSupplierEvidence` (readiness null — no supplier price backs the line, so no supplier signal applies; null asserts no regional basis, since it also covers manually priced custom lines and lines whose source was deleted; distinct from `unchecked`, where the lookup failed), with name lists in estimate order; the buckets are disjoint and sum to the line total. `PricingProvenanceDisclosure` (local to the builder, rendered in the Price stage after `PriceReadinessSignals`) shows the counts the readiness chips never name (current supplier prices, lines with no supplier evidence), the per-line source-identity mix (Costbook / assembly / custom, from `costItemId` / `assemblyId`, the same identity Items already shows per line), and the Figma doctrine "Source, region and freshness stay visible. Athena never marks a price verified without evidence." It states the honest limit in the UI: per-line supplier name and price date are not attached to estimate lines — freshness is the readiness status, and source identity is shown per line in Items (with a "Review in Items" action). Display-only: nothing is repriced and finalization is not gated. `EstimateOfflineNotice` (local to the builder, rendered at the top of the workflow section above the stage nav, so it shows on every stage) follows the Today / Field pattern (`navigator.onLine` + `online` / `offline` listeners with cleanup, initial state online) and states the shipped truth: the builder's saves use TanStack Query's default mutation network mode, which pauses a save attempted offline and sends it on reconnect while the page stays open — "You're offline. Saves are held until you reconnect — keep this page open so they can send." Regression coverage: `web/src/lib/estimate-price-readiness.test.ts` (new current/no-supplier-evidence-bucket test, plus a test that null readiness never reads as a regional basis) and `web/src/app/(app)/projects/[id]/estimates/[estimateId]/estimate-pricing-provenance-contract.test.ts` (disclosure wiring + copy, notice placement + listeners, pattern parity with Today / Field). Still design-only on frame 378:442: the $1,670 reconciliation (F4 fixture data, will not be built) and imported-draft state.
<!-- DES-10-PROV-END -->
## Estimate decision rail — DES-10 (branch `feat/des10-decision-rail`, 2026-11-28)

<!-- DES-10-RAIL-START: keep this entry delimited; parallel DES-10 lanes edit other sections of this file. -->
The estimate builder aside now carries a decision rail (Figma frames 378:440 / 383:302 / 378:441 / 378:442 / 378:443) with three items, all derived from data the builder already loads: footings (the persisted DES-10-F1 scope clarification), pricing source (the DES-10-F3 price-readiness summary, reusing the Price stage's omission-check wording), and draft status. `decisionRailState` (`web/src/lib/estimate-decision-rail.ts`) is the pure derivation; `EstimateDecisionRail` (`web/src/components/estimate/estimate-decision-rail.tsx`) renders it inside the existing `Estimate decision support` aside, between the Athena context block and the contextual Athena panel. The footing item is omitted entirely when the scope raises no footing question; while the clarification query loads it reads "Checking scope…", never a fabricated status. The pricing action is stage-aware — Scope "Open estimate items" → Items, Items "Review pricing gap" → Price, Review "Resolve pricing" → Price — and absent on the Price stage, where the readiness signals are already in the main column (no invented label, no dead button). The footing action navigates to Scope (saving a dirty scope first, like the stage nav) or focuses the scope-check action when already on Scope. The draft item renders only for drafts, so a finalized estimate never reads as a draft. The rail is desktop-only (`hidden lg:block`): the Figma mobile frames carry no rail. Display plus navigation only: nothing is repriced, finalization is not gated, and no price is ever upgraded to "verified" — the rail states "Pricing source ≠ verified price" and "Athena never marks a price verified without evidence." Regression coverage: `web/src/lib/estimate-decision-rail.test.ts` (derivation) and `web/src/app/(app)/projects/[id]/estimates/[estimateId]/estimate-decision-rail-contract.test.ts` (builder wiring + copy). Still design-only on the same frames: the F4 $1,670 reconciliation (fixture data, will not be built). The ATHENA UNDERSTOOD summary is now built in the Scope stage too (see the ATHENA UNDERSTOOD entry above) — the #1194 read path is reused client-side through the proxy. The Pricing provenance disclosure and the offline notice are now built (see the entry above).
<!-- DES-10-RAIL-END -->

## Estimate Price-stage allowance signals — DES-10 (branch `fix/des10-price-allowance-signals`, 2026-11-25)

The estimate Price stage now surfaces allowance signals alongside the F3 price-readiness chips (DES-10 verdict gap 5; Figma frame 378:442, which lists "Permit allowance $350" and "Jobsite cleanup $275" as explicit allowance rows against the supported subtotal). An allowance line is a lump-sum (LS) estimate line: the measurement contract defines the allowance takeoff family as a priced lump sum, never a measured quantity (`familyForUnit("LS") === "allowance"` in `app/modules/assemblies-database/measurement.ts`), and the web-side unit normalizer maps the ALLOWANCE alias onto LS. `summarizePriceReadiness` (`web/src/lib/estimate-price-readiness.ts`) now counts lump-sum lines, totals them cent-safely (null when any line cost is invalid), and flags unset allowances (lineCost not a positive finite number) by name; `PriceReadinessSignals` renders an "N allowances · $X" chip whenever any exist, an "Allowances: N lump-sum lines · $X" summary line (naming unset lines), and per-cost-type allowance counts in the direct-cost breakdown next to the missing/to-review/unchecked counts. Display-only, like the F3 signals: nothing is repriced and finalization is not gated. Stated limitation: the frame separates its two allowance rows from its six priced work lines by role, and four of those six work lines are also lump-sum units — estimate data carries no allowance flag recording that role distinction, so the signal covers lump-sum lines as the codebase's allowance family. The F8 proposal allowances (`ProposalAllowance` rows on a Proposal) are not the source here: no proposal exists yet at Price stage, and the allowances total there is display-only against `finalPrice`. Still design-only on frame 378:442: the $1,670 reconciliation (F4 fixture data, will not be built) and imported-draft state. The Pricing provenance disclosure and the builder offline notice are now built (see the entry above).

## Today Create sheet no longer bricks on a slow advisory lookup; Day timeline map is real — 2026-11-25

Production dogfooding on 2026-11-25 showed the Create sheet rendering zero options ("Could not confirm your workspace access. Reload to try again.") for an authenticated owner, and the Day timeline showing a hardcoded "Map unavailable" stub. Root cause of the Create failure was a timeout, not a 500: the app layout's settings-identity lookup (`resolveSettingsIdentity`, `web/src/app/(app)/layout.tsx`) shared the 1500ms Athena capability budget and failed closed to `{role: null, orgId: null}` on any error, which the nav's `canUseUniversalCreate` gate turned into zero create options. The same session's untimed page-data load of the same settings endpoint had succeeded minutes earlier, and the layout's own comments already record the memberships lookup taking 311–2202ms against staging — the settings lookup simply had too small a budget for a slow production API. The fix gives the settings lookup its own 5000ms budget (`SETTINGS_IDENTITY_TIMEOUT_MS`, matching the memberships budget) and falls back to the role/org claims already in the session token when the lookup still fails; a token without those claims still fails closed to null, exactly as before. The client Athena capability retry in `web/src/components/shared/app-nav.tsx` gets the same 5000ms budget (its 1500ms retry aborted on the same slow API). Server routes remain authoritative — this is presentation gating only, no authorization policy changes, no migration, no RLS change.

The Today and Today’s Work timelines show scheduled jobsites alongside assigned people and the recorded status of each job. Jobs that resolve to the same map point share a pin. Map popups and an accessible jobsite list show the time, address, job status and assigned people. The list links to the same role-scoped job destinations used by existing Today records and stays available when the map or basemap fails. Location points describe the worksite. TradeOS has no crew GPS feed or last-seen timestamps on this surface.

The Day timeline now pins today's scheduled jobs by site address: `DispatchJob.project.siteAddress` is plumbed onto Today work items (`web/src/lib/today-data.ts`), geocoded server-side with the Census Bureau's free geocoder extracted from `web/src/lib/weather.ts` into `web/src/lib/geocode.ts` (`geocodeAddress`, fail-soft to null), capped at 10 pins (`MAX_DAY_MAP_PINS`, one lookup per unique address, 2s per lookup, chained off the schedule read so it overlaps the other queue reads). A new `DayMap` client component (`web/src/components/dashboard/day-map.tsx`, Leaflet + OpenStreetMap tiles, free, no key) renders copper dots with popups (title, time, address) and fits the viewport to the pins; it renders only when pins exist, otherwise the timeline alone — the "Map unavailable" stub is removed. Pins are job-site addresses the organization already stores, never live crew locations; tile requests reveal the viewed map area to the tile host. Regression coverage: `web/src/app/(app)/layout.test.ts` (budget ≥ 5000ms, token-claim fallback), `web/src/components/athena/athena-workspace-contract.test.ts` (retry budget ≥ 5000ms), `web/src/components/dashboard/today-command-board-contract.test.ts` (no stub, map + geocoded site address), `web/src/lib/geocode.test.ts`, `web/src/lib/today-map.test.ts`. The Leaflet chunk load is failure-safe: a failed dynamic import (or map-init throw) removes any partially initialized map and hides the container for that pin set, so the jobsite list and timeline remain usable; a later pin change retries the load.

## Proposal status-check recovery guidance — DES-10 gap #6 — 2026-11-25

Creating a proposal draft is the one estimate-flow step where the contractor could not tell whether their work landed: `createProposalAction` returned the same `{ error, statusCheck: true }` for every failure, `apiFetch` returned the body only (no status, no `Idempotency-Replayed` header), and the form minted a fresh idempotency key per render, so a retry after reload could create a duplicate draft. The web now distinguishes all five create outcomes. `apiFetchWithResponse` (new in `web/src/lib/api.ts`; `apiFetch` delegates to it, body-only contract unchanged) exposes status + headers; `createProposalAction` returns 201 → redirect to the new draft, 200 + `Idempotency-Replayed: true` → redirect to the original draft with `?replayed=1` and the one-time notice "This draft was already created by your earlier attempt — no duplicate was made.", 409 → the server's key-reuse message verbatim + status check only, other 4xx → inline error only (no status check, no retry), 5xx / network / timeout / abort → unknown outcome with the status-check screen + "Try again with the same details" (same key). The idempotency key is minted once per attempt and persisted in sessionStorage keyed by project + estimate (`web/src/lib/proposal-status-check.ts`), resolved by the form on mount and on estimate change, and cleared from the detail page once the attempt is confirmed created (`?created=1`), replayed (`?replayed=1`), or recovered through the matching draft (`?recovered=1`) — every landing carries the resolved key and storage is removed only when its current value still matches, so revisiting an older landing URL after a newer attempt started cannot delete the newer key. Storage failures (blocked store, quota) fall back to the server-generated seed instead of throwing.

Server-side confirmation (folded in from the parallel DES-10 lane, Billy's word 2026-11-25): the no-match return now carries `?confirmedNoMatch=1` — from the confirm action's redirect, through both estimate-builder create links (`EstimateBuilder` and `EstimateStageFlow`) and the intake-only proposal form — into the create action, which forwards `confirmedNoMatch: true` in the API body. `POST /api/v1/proposals` accepts the optional flag (`app/backend/controllers/proposals.controller.ts`, `CreateProposalInput`); on a fresh create the service records a `proposal.status_check_confirmed` activity event on the project (proposal id, estimate id, idempotency key in metadata), and a replay records nothing. The flag is excluded from the idempotency hash alongside `orgId`, so a retry with or without it still replays the same draft. The client-side `proposal.status_check_no_match` entry stays: it records "saw no match and returned", a different fact from the server-side "created again after a confirmed no-match" — one record per fact. The form deliberately does not mint a fresh key for a confirmed no-match: it keeps the stored attempt key, so a retry replays the original attempt if the draft exists (the safe outcome when the loaded list missed it) and records the confirmation only on a genuinely fresh create. Regression coverage: `app/tests/proposals.service.test.ts` (4 new tests) and `web/src/app/actions/proposals-status-check.test.ts` (5 new tests).

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:7cdf45411d50351c07f60bbd5aa0b128a3423f74da80c9079daf3fee3cc20f20 -->

### Post-merge follow-up risks ([PR #1108](https://github.com/404TradeOS-LLC/TradeOS/pull/1108))

- **Recovery can identify the wrong draft.** The matcher falls back to estimate ID if no row has a string key, even when the current API returns explicit null keys on legacy rows. On an intake project containing only unkeyed drafts, this can label an unrelated draft “This is your draft.” Treat an explicit null as a supported field with no key, and treat results without verifiable attempt identity as inconclusive. Cover all-null rows, omitted fields during a mixed deployment, and multiple drafts for the same estimate or intake project.
- **Reload safety depends on retaining the submitted key.** When storage is blocked, the form can submit a server seed but the Status Check button reads only storage, so the check loses the actual attempt key. A reload or a no-match return can then submit a different key and create a second draft if the first request committed. Carry the submitted key through recovery, and test a response lost after commit with storage unavailable, including both estimate and intake returns. Cross-tab recovery is also outside the session storage guarantee.
- **Confirmation events are not proof of a completed check.** The API accepts a client-supplied boolean without correlating it to a recorded no-match decision; the confirmation event also omits the authenticated actor. The return action takes the key from the current storage slot rather than from the checked attempt. Before using these events as audit evidence, bind the decision to the authorized actor, organization, project, estimate or intake, and attempt key. Verify stale confirmations cannot be attached to a later attempt and that a different tenant cannot read or write the recovery records.
- **The shared proposal DTO exposes attempt keys beyond staff recovery.** The customer portal uses the shared proposal service; its redaction currently preserves top-level fields. Check list and detail responses for both staff and customer sessions, and keep attempt keys out of customer responses and unnecessary URL, analytics, and log retention. The key is a correlation identifier, not a credential or an authorization control.
- **Live recovery and responsive acceptance are still owed.** On an isolated staging deployment serving the merged change, verify a committed create with a lost response, reload and same-key retry, a 200 replay with the original proposal ID and replay header, and one persisted draft. For a true no-match followed by a fresh create, verify separate no-match and confirmation events, with no additional confirmation on replay; verify a failed event write rolls back the HTTP create. At 1440, 1024, 768, and 390 px, check the guidance card, form errors, keyboard focus, and reduced motion. Include project-load failure and a settings-only failure, which currently prevents recovery from rendering even when the proposal list loaded.
- **The outcome docs still overstate the 409 rule.** The description above groups all 409s as key reuse, but `estimate_not_finalized` is an inline rejection; an unrecognized or uncoded 409 still goes through key reuse. Pin both cases at the HTTP boundary and document the fallback so a new 409 reason cannot silently be mistaken for a draft conflict.

This PR adds no schema migration or RLS policy change. The live checks above remain unverified by the merge evidence.

<!-- /coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:3254bf3efa54bd71950bc273a1e15f186242747e7edb6d56f77b74035a972e5f -->

### Post-merge follow-up risks ([PR #1106](https://github.com/404TradeOS-LLC/TradeOS/pull/1106))

- **Job-site address disclosure.** Today now sends full stored job-site street addresses to the Census geocoder in the `address` query parameter. The helper requests 30-minute revalidation. Separately, browsers request OpenStreetMap tiles for the viewport. Confirm both flows are covered by the product’s privacy commitments, including for residential job sites, and verify that outbound URL logging and cache handling match those commitments. Use synthetic addresses for that verification.
- **Stale Create permissions in the UI.** The settings fallback runs on any lookup error, including a 401/403, and reads claims with a decoder that does not verify signatures. It can show Create options based on a stale role after a downgrade or membership removal. Add a behavioral test for a slow settings lookup with a valid owner session and for a stale role after membership changes or a workspace switch. Verify that the API still rejects unauthorized requests, and decide whether explicit 401/403 responses should suppress the fallback.
- **Optional geocoding can delay Today.** The loader awaits geocoding before returning Today data. A cold or failing Census request can add up to the two-second lookup budget after the schedule read if the other reads finish first. Measure with a cold cache and a stalled geocoder; if the delay is material, decouple the map lookup from the timeline render.
- **The populated map still needs browser evidence.** The component fixture has no geocoded pins, so its passing tests do not exercise the Leaflet chunk or tile loading. Add a synthetic pinned-job case that verifies marker and popup rendering, a schedule update at the same coordinates, and timeline usability if tiles fail. The merged code handles Leaflet import and initialization failures, but tile request failures occur after initialization and can leave markers over a blank basemap. On a deployment serving the merged change, verify the owner’s Create options, Ask Athena in an enabled workspace, and the scheduled-job map. Live verification was not established by the PR evidence.

The merged diff contains no backend, API contract, schema, or RLS changes. The queue failures tracked in #1093 were handled separately.

<!-- /coderabbit-ai-generated:v1 -->

## Today queue reads use explicit column selects (#1093) — 2026-11-25

The estimates and proposals organization work-queue reads (`EstimateEngineService.listOrganizationQueue`, `ProposalsService.listOrganizationQueue`) no longer select-all: each now requests exactly the columns its queue item consumes (plus project/customer names, and the latest contract id for proposals), mirroring the invoices queue's explicit-column raw SQL. The hardening follows the #1093 diagnosis — production Today 500ed "Estimates in progress" and "Proposal follow-ups" because the production database lagged the code by additive columns (the DES-10-F2 review-checklist columns on estimates, the DES-10-F7 signature columns on proposals) and both queues selected them. The root-cause fix remains the pending production migration run; this change only makes a future code/DB drift degrade one field instead of taking down a whole queue. Behavior is identical when all columns exist. Regression coverage: `app/tests/estimate-engine.queue.explicit-select.test.ts` and `app/tests/proposals.queue.explicit-select.test.ts` — each simulates the lagging database (a select-all or a select naming a missing column throws a 42703-style error) and proves the queue loads and requests exactly the consumed columns. See `docs/modules/estimating.md` and `docs/modules/proposals.md` ("Organization work-queue read").

## Estimate-less proposal invoice pricing — 2026-11-25

`POST /api/v1/invoices` with a `proposalId` and no `estimateId` no longer 409s when the proposal was created from the project (`estimateId: null`). The estimate-link guard in `InvoicesService.resolvePricingProposal` compared the stored `null` against the request's absent (`undefined`) with strict inequality, so every estimate-less proposal invoice failed — the S069 browser-evidence run (45547231123) died on it in Step A. The guard now normalizes both sides to `null` before comparing, so only a present `estimateId` that differs from the proposal's is rejected. Regression coverage: new service test creates an invoice from an accepted estimate-less proposal with manual line items. See [Invoices and payments](modules/invoices-and-payments.md#estimate-backed-invoice-creation).

## ABC selected-price-probe allowlist widened to ABC-provided test SKUs (#711) — 2026-11-24

The read-only selected-account ABC sandbox quote (`POST /api/v1/supplier-integrations/abc/selected-price-probe`, Settings → Test selected ABC price) accepted only two SKUs (`654210`, `02GASTZ3WW`), which blocked probing the test data ABC API Support sent 2026-11-24 (Penny Simpson). The allowlist is now 20 SKUs: the two pilot SKUs plus the 18 ABC-provided test SKUs — branch 254 items `17CTRV12FN`, `0150013884`; branch 340 priced items `02IKDYARAB`, `02IKDYARCA`, `0150013846`, `0170030023`, `0150013902`, `02CTL303GG`, `05CTSRR10`, `02GATZ3WW`, `04CTPRSTWW`, `01CT25BK`, `14MIDEGBK`; branch 340 $0-price items `07CS300054`, `07GAEGUCGY`, `08GAEPADH`, `23CTCI9GG`, `GGC615VGWH`. It stays a closed allowlist: the server enum (`selectedQuoteSchema`) and the Settings dropdown (`ABC_SELECTED_QUOTE_SKUS`) enforce the same list, no free-form SKU input exists, and an unallowlisted SKU is still rejected with 400 before any provider call (existing route test). The `price-probe` route stays locked to `ABC-654210`. No priced line has been verified yet — this only unblocks the probes; they run in production Settings after deploy. Regression coverage: new route test quotes `17CTRV12FN` at branch 254.


## Staging migration ledger — issue #946 folders added (2026-11-24)

The staging branch inventory now includes the four #946 migration folders that the staging database already had applied since 2026-11-22 (deploy-staging-migrations run 44986340125, ledger 76/76): `20261109220000_add_codes_authority_jurisdiction_source`, `20261109220000_add_codes_job_assessment`, `20261109220000_add_codes_source_ingestion_rls`, and `20261110000000_add_codes_permit_tasks_fee_reviews`. Before this change the staging branch tracked 72 migration files while the DB ledger held 76, so the staging orchestrator's preflight-db check failed (`Prisma ledger mismatch: expected=72 applied=76`) on run 45327738142. The folders are copied byte-identical from main (`c7717c69`); no migration SQL was modified and no database change occurs — a later `migrate deploy` skips all four as already applied. The seven Nov 23 main-only folders are deliberately NOT included (they are not applied to staging). The four folders add the Codes & Permits tables documented in `docs/DOMAIN_MODEL.md` (`codes_authority`, `codes_jurisdiction`, `codes_source`, `codes_source_history`, `codes_job_assessment`, `codes_permit_task`, `codes_fee_review`) plus the governed-ingestion RLS policies; the staging branch's app code and Prisma schema do not yet reference them.
<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:5c3dfd0b11e4fce98c701a401b6e5d5bac571017508fdddf2b54de74b46dc4b7 -->

## Estimate Scope clarification — DES-10-F1 (merged; staging acceptance pending)

[PR #1090](https://github.com/404TradeOS-LLC/TradeOS/pull/1090) merged as `69a9d0ac9430d194b6e914def1d6edde5d4867e2`. Eligible draft estimates can save a footing field note or a site-check assumption. Athena shows the answer as advisory context on explicit review of matching saved scope. The save leaves items, quantities, and totals unchanged.

The Scope builder uses the **One detail to confirm** heading and **Review footing assumption** action from the canonical Scope frames (390 `286:157`, 768 `1082:29172`, 1024 `1045:28764`, 1440 `378:440`). The action appears between the server-supplied question and its pricing guidance, fills the mobile and tablet content width, and remains content-width on laptops and desktops. A saved answer is displayed under **Saved footing review** with the existing reopen action on drafts.

### Post-merge follow-up risks

- **Schema and app rollout can get out of sequence.** The clarification routes and Athena draft generation for eligible scopes query the new table. Before promoting a candidate, verify `20261125120000_add_estimate_scope_clarification` is applied in the approved database ledger and the restricted API role can use the table with forced RLS. Record the matching web and API build identities and the API's database identity. Hold promotion if the evidence does not match. If application rollback is needed, keep the additive table and saved notes.
- **A saved field note can outlive the work it describes.** The row is keyed by estimate and question; neither the save nor the read binds the answer to the scope that the user saw. A second session can change the deck scope while the form is open, or make the question inapplicable and later bring it back. When the same question key applies again, Athena can show the old note under the revised scope. Test both two-session cases and decide when to require reconfirmation before presenting that note for review.
- **Finalization recovery refreshes the estimate before returning to Scope.** A `409` with `details.code: ESTIMATE_FINALIZED` moves focus to Back to Scope. The button waits for a fresh estimate response confirming the estimate is finalized and then focuses the read-only Scope heading. A failed refresh keeps the recovery action available. Deployed two-session verification still needs to confirm the error survives the web proxy and the published builder hides draft controls. Verify separately that an identical replay after finalization can return the existing revision without a database write.
- **Tenant and role checks need coverage on the deployed paths.** The PR reports local foreign GET/PUT denials and restricted-role integration coverage for foreign reads and inserts. On the approved candidate, verify foreign GET, PUT, and Athena draft requests return 404 without returning a note. Add restricted-role coverage for attempts to update an existing clarification across organizations, as a same-organization technician, and after finalization; assert the row and revision remain unchanged. Check that the same-organization reader and writer paths still work.
- **Browser acceptance and automated behavior coverage are still open.** Run authenticated acceptance at 390, 768, 1024, and 1440 px on the matching candidate. Exercise a failed save, retry, reload, stale revision recovery with entered text retained, pending navigation, and keyboard focus. Confirm Athena renders the note, while saved items and totals stay identical even when a footing-replacement item already exists. The [PR review](https://github.com/404TradeOS-LLC/TradeOS/pull/1090#issuecomment-7149341567) also identifies gaps in automated form behavior and question selection: cover the real refresh and retry interaction and the cases for new footings without reuse and scope without deck work. The reported hosted checks for final PR head `5d9bcf04` and local browser checks for an earlier tree do not certify the deployed candidate. Record the candidate results before updating release status.

<!-- /coderabbit-ai-generated:v1 -->

## Estimate Review footing-assumption row — DES-10 item 02 (branch `feat/des10-review-footing-row`, 2026-11-28)

<!-- DES-10-REVIEW-ROW-START: keep this entry delimited; parallel DES-10 lanes edit other sections of this file. -->
The Review stage now shows Figma item 02, "Review the footing assumption" (frames 378:443 / 287:240), as a status row above the readiness checklist (`FootingAssumptionReview`, local to the builder, rendered only for drafts and only when the scope raises a footing question). Its state derives from the persisted DES-10-F1 clarification answer — "No answer yet" with a "Review in Scope" action when unanswered, "Assumption kept" / "Detail recorded" (with the detail text) when answered — using the same status words as the Scope stage and the decision rail, so the same answer never reads differently in two places. It is a status row, not a third checkbox: there is nothing to attest by checking a box, and a derived checkbox the contractor cannot toggle would misread as an attestation. It does NOT gate finalization: the two-item gate (decision 22-B) is unchanged, the row states that in the UI ("This review does not block finalizing — exclusions and price sources are the finalize gate"), and making the footing review gating needs a founder decision. The stale "depends on DES-10-F1 (Codex lane)" note above `EstimateReviewChecklist` is corrected: F1 merged in #1090, and this row is what item 02 became. Regression coverage: `web/src/app/(app)/projects/[id]/estimates/[estimateId]/estimate-review-footing-row-contract.test.ts` (row wiring + copy, gate unchanged). See `docs/modules/estimating.md` ("Review readiness checklist (DES-10-F2)").
<!-- DES-10-REVIEW-ROW-END -->

## Estimate Review readiness checklist — DES-10-F2 (branch `feat/des10-f2-review-readiness-gate`)

<!-- DES-10-F2-START: keep this entry delimited; parallel DES-10 lanes edit other sections of this file. -->
Review stage (Figma 378:443 / 287:240) now carries a persisted two-item readiness checklist — exclusions reviewed, price sources reviewed — that gates `Finalize estimate`. Persisted as nullable `exclusions_reviewed_at` / `price_sources_reviewed_at` on the estimate (migration `20261123120000_add_estimate_review_checklist`); toggles PATCH through the existing draft-update path; `finalize()` enforces the same preconditions server-side (409). No line-count gate: decision 22-B (Billy's word 2026-11-23) allows finalizing a $0 estimate — the checklist attestation is the gate, not the line count. Omitted Figma item: 01 reconcile the $1,670 difference (DES-10-F4, RESOLVED 2026-11-24 as fixture data — Billy's decision ~09:04 EST; no imported-draft reconciliation will be built; regression coverage in `app/tests/estimate-engine.fixture-reconciliation.test.ts`). Item 02 review the footing assumption is now built as a non-gating status row above the checklist (see the entry above). Beta item #13 (Dec 1, 2026): each attestation now saves through its own mutation — the two boxes shared one mutation and both were disabled while either save was pending, so a fast tap on the second box was silently swallowed and looked unsaved until a reload. Each box is disabled only while its own save is pending, with a per-item "Saving…" status, and the server-confirmed refresh shows the tick as saved without a reload; regression coverage in `tests/components/estimate-finalize-checklist.spec.ts` (real builder, synthetic transport, 390px). Dec 9 2026 staging walkthrough (P1, PR #1365): ticking both boxes together still lost the first checkbox — the two PATCHes run as concurrent transactions against the backend pool with `connection_limit=1`, so one can fail with a transient 5xx while the other succeeds, and with no retry that box stayed unchecked; worse, the shared error state was cleared by the other box's success, so the failure looked silent. Each checklist save now retries once on a transient failure only (5xx, or no HTTP status — the request never reached the backend; 4xx never retries), 500 ms delay, and each box carries its own per-item error, so one box's success can never clear or hide the other's failure. The PATCH sets only its own field, so a retried save is idempotent. Regression coverage in `tests/components/estimate-finalize-checklist.spec.ts` (first PATCH fails once with a 500; both boxes still save and Finalize unlocks without a re-tap). Staging verification is still owed: tick both boxes together on staging. Issue #1392 (Dec 11, 2026): ticks still lagged on slow saves — the box rendered only server state, so Finalize stayed blocked until the PATCH plus a follow-up GET landed, and a failed refresh showed the saved tick only after a reload; laggy line saves also duplicated a line because the catalog add minted a fresh idempotency `sourceKey` per click and the custom add sent none. Checklist ticks now write optimistically into the estimate query cache per field (`web/src/lib/estimate-builder-save-state.ts`), confirm from the PATCH response, and roll back per field on failure (server finalize gate unchanged); line adds keep one stable per-intent `sourceKey` across double-clicks/retries until success, clearing on success so an identical intentional add is a new line. Regression coverage: `web/src/lib/estimate-builder-save-state.test.ts` plus builder contract assertions. See `docs/modules/estimating.md` ("Review readiness checklist (DES-10-F2)").
<!-- DES-10-F2-END -->
## Estimate builder identity header — DES-10-F5, 2026-11-23

The estimate builder header now shows identity lines under the `ESTIMATE #{version}` title (F5-A, Billy's decision 2026-11-26 — the per-project version shown as `ESTIMATE #<version>`) and `StatusBadge`: a customer line (the project record's customer name, from the `customer` already embedded in the `getProject` response) and a job-description line (the saved project `simpleScope`, falling back to the project `jobType`). Either line renders nothing when its source data is absent; no new fetch, API, schema, or migration is involved. The customer name truncates and the description clamps to two lines, so the header holds at 390px as well as desktop.

No sequential estimate number exists in the data model — `Estimate` carries only a uuid id and a per-project `version` (`@@unique([projectId, version])`), and `Proposal` has no number field (`Invoice.invoiceNumber` and `Job.jobNumber` belong to later-stage entities that do not exist at estimate time). No numbering scheme was invented and no migration was created; the title shows the existing per-project version as `ESTIMATE #{version}`. The Figma numbering question is decided (F5-A, Billy's decision 2026-11-26): canonical `ESTIMATE #<version>` format; the `EST-####` new series is not used. Pinned by a new source-contract test in `estimate-mobile-contract.test.ts` (17 tests in that file).

## DES-10-F3 — Estimate Price readiness signals — branch `feat/des10-f3-price-readiness-signals`, 2026-11-23 (PR #1044, merged as b31966c2)

<!-- DES-10-F3: begin -->

The estimate Price stage now surfaces price-readiness signals derived from the saved lines (DES-10 verdict gap 3; Figma frames 432:26604 / 432:26746 / 432:27891). `GET /api/v1/estimates/:id` attaches a read-time `priceReadiness` per line item (`missing | current | warn | refresh | reject | unverified | null`); the Price stage renders missing / to-review chips, an attention item naming the affected lines with a "Review in Items" action, per-cost-type counts in the direct-cost breakdown, an omission-check line ("N missing · M to review", or "Omission check complete · no missing or stale prices"), and a low-margin chip when gross margin is below the 10% display threshold. Missing means the line records no price (saved `unitCost` zero with no priced source component — a $0 behind a priced component is an intentional recorded $0, not missing). Unverified / warn / refresh / reject come from the backing material's `lastPriceUpdate` through the shared `priceFreshness()` tiers as `RECENT_RETAIL_VALIDATION` (current ≤ 30d, warn ≤ 60d, refresh ≤ 90d, reject > 90d); assembly lines aggregate their leaf cost items. Lines with no supplier material price (custom, labor/equipment-only) carry `null` and no signal — except a priced-custom line applied from reference data, which reports `unverified` because its sourceKey names its corpus record and trust state. Display-only: nothing is repriced, finalization is not gated, and the tax warning is untouched; if the readiness lookup fails, the detail read still succeeds with no signal. Skipped, with reasons: allowances (no allowances model exists — DES-10-F8) and the offline notice (no offline detection exists in the estimate flow). Parallel lanes also edit this file in different sections; expect a rebase against their entries.

<!-- DES-10-F3: end --> (feat(estimates): price readiness signals in the estimate Price stage (DES-10-F3))

## Proposal selections and allowances model — DES-10-F8 (branch `feat/des10-f8-proposal-selections-allowances`, PR #1054)

Copperline proposal sections 03 (selections) and 04 (allowances) had no model. Additive migration `20261123090000_add_proposal_selections_allowances` adds `ProposalSelection` (label, nullable detail, status `action_required`/`confirmed`, nullable due date) and `ProposalAllowance` (description, amount >= 0), both org-scoped with forced RLS mirroring `proposal_deliveries`. Eight new endpoints under `/api/v1/proposals/:id/selections|allowances` follow the proposal draft rules (accepted/contracted proposals reject writes with 409); duplication carries both lists to the copy. The staff proposal detail page shows both sections with CRUD; the customer portal shows them read-only. The allowances total is display-only and is never added to `finalPrice` — wiring allowances (and the Figma `PROJECT COURTESY −$1,500` line, which has no model) into totals, rendering selections/allowances in the proposal PDF, and showing them on the authenticated portal accept/decline page are recorded follow-ups in `docs/modules/proposals.md`, not implemented here. Fields were read from the Figma flagship frame `425:45123` via the Figma MCP. No acceptance, estimate-finalize, or totals logic was touched. (feat(proposals): add proposal selections and allowances models (DES-10-F8))

## Public-portal proposal approval + signature — DES-10-F7 (branch `f7/public-portal-approval-signature`, 2026-11-24)

<!-- DES-10-F7-START: keep this entry delimited; parallel DES-10 lanes edit other sections of this file. -->
The public proposal portal is no longer read-only (DES-10 verdict gap 7; Copperline TARGET frames 425:45123 / 425:46807 + signature flow 361:119; founder decision 2026-11-24 ~09:00 EST). `POST /api/v1/customer-portal/proposals/:id/accept` moves a sent/viewed proposal to `accepted` only with a drawn signature image plus the printed name — a typed name alone is rejected, and the signature data URL must decode to an actual image (a bare `data:image/` prefix with no payload is rejected at the HTTP boundary, in the service, and by the trigger) — attributed to the customer record's email on file and the portal session; `POST /api/v1/customer-portal/proposals/:id/decline` moves it to `declined` with an optional reason (≤ 500 chars) and leaves the project untouched. Both take an optional `expectedUpdatedAt` binding the answer to the revision the customer reviewed (a staff edit after the page rendered is a 409, and the conditional update predicates on it); an error response rolls the portal transaction back rather than committing a half-recorded response. The proposal records signer name/email, signature image, reported IP/user agent, and `signedAt` (migration `20261124150000_add_proposal_portal_acceptance`: new `signer_*` / `signed_at` / `declined_reason` columns); acceptance awards the owning project (`estimating` → `awarded`, staff accept parity). Governance is three layers: the portal service asserts the proposal belongs to the session's customer (404 first), the conditional update requires sent/viewed + org/customer scope, and a narrow portal UPDATE policy keyed by transaction-local `app.portal_proposal_id` plus a trigger pins every column except the response itself. The project award is keyed by a second transaction-local id, `app.portal_proposal_project_id` — a subquery over proposals inside the projects policy recurses through the proposals SELECT policy (PostgreSQL 42P17, proven by the live integration test before the fix). Both responses write a `proposal.accepted` / `proposal.declined` delivery event (`delivery_channel: "portal"`, `actorType: "customer_portal"`) plus the activity row; no Athena event, no email. The web approval form requires the review confirmation, printed name, and ink on the signature pad; the answered page state replaces the form. The authenticated `(app)/portal` accept/decline surface is unchanged. ADR-010's magic-link identity model is unchanged — its permitted customer-originated writes are extended by a DES-10-F7 amendment in the ADR itself. Live coverage: `app/tests/proposal-portal-acceptance.integration.ts` (13 tests: accept + award + audit trail, double-accept 409, concurrent double-accept, decline, no-signature 400, empty-payload signature 400, stale-revision 409, current-revision accept, draft/foreign/cross-org 404, no-email 409, expired session 401, replayed link 410, raw-UPDATE RLS probe with the portal context asserted first), `app/tests/proposals.portal-acceptance.test.ts`, `web/src/components/proposals/portal-proposal-approval.test.ts`. See `docs/modules/proposals.md` ("Public-portal approval + signature (DES-10-F7)") and `docs/modules/customer-portal.md`.

Portal redemption origin check (2026-11-24): the redeem route's cross-origin guard (`shouldRejectProxyMutation`, `web/src/lib/proxy-origin.ts`) rejected the legitimate confirm-form POST on staging with "Cross-origin portal redemption is not allowed" — the browser's POST arrived without an Origin header (stripped on the browser/proxy path), and the guard rejected any mutation with a missing Origin even though the request was same-origin (verified by curl: a same-origin POST passes, a foreign or missing Origin fails). The guard now also accepts a missing Origin when `Sec-Fetch-Site: same-origin` is present — a forbidden header that websites cannot forge, proving a same-origin navigation. A present Origin stays authoritative: a mismatched Origin is still rejected even with a same-origin Sec-Fetch-Site, and a missing Origin without one is still rejected. The other guard callers (staff proxy, composite import) do not pass Sec-Fetch-Site and keep the previous strict behavior. Coverage: `web/src/lib/proxy-origin.test.ts` (missing-Origin + same-origin fetch-site allows; cross-site/same-site/none still reject; foreign Origin still rejects).

Portal redemption origin check, follow-up (2026-11-24, same day): the Sec-Fetch-Site exception did NOT fix staging — the F7 re-verification on staging `c18eaf88` failed again (fresh draft proposal `d2d4c530`, $8,500, Sent; steps 1–3 passed, the confirm-form POST returned the same 403 five times across two browsers and three tokens, tokens unconsumed). Live curl repro against staging proved the fix was deployed and working for header-carrying requests (no Origin + `Sec-Fetch-Site: same-origin` → 303; matching Origin → 303; neither → 403; GET → 405, not the 403 — the browser's failing request is the POST, whose JSON error renders as a bare page), so the browser's POST must arrive with neither header: both are stripped on the browser/proxy path before the handler (the browsers under test route through the TLS-terminating sandbox egress proxy; curl via a CONNECT tunnel is opaque and keeps the headers). The guard now accepts a third same-site proof for the no-Origin case: a valid-format pending-access cookie (`tradeos_customer_portal_pending_access` — httpOnly, `SameSite=strict`, path-scoped to `/customer-portal/access`, cleared on the redeem response, so a cross-site request cannot carry it, while header-stripping intermediaries cannot remove it). A present Origin stays authoritative over the cookie proof as well, and requests with no Origin, no same-origin fetch-site, and no valid cookie are still rejected. The other guard callers do not pass the cookie proof and keep the previous strict behavior. Coverage: `web/src/lib/proxy-origin.test.ts` (missing Origin + valid cookie allows; missing Origin with neither proof rejects; mismatched Origin still rejects even with the cookie).

Portal redemption origin check, third failure — root cause (2026-11-24, same day): the cookie proof ALSO did not fix staging — the F7 re-verification on staging `004ffe6f` failed a third time (fresh draft proposal `24143e06`, $8,500, Sent; steps 1–2 passed, the confirm-form POST returned the same 403). The "both headers stripped" theory was wrong, and curl could never have shown it: proven in a real Chromium against the live app, the browser's POST carries `Origin: null` (the literal string), `Sec-Fetch-Site: same-origin`, and the valid-format pending-access cookie. Chrome serializes the POST's Origin as the opaque string `"null"` because the confirm flow declares `Referrer-Policy: no-referrer` (the access route sets it on its 303 and the confirm page sets it via metadata) — proven by an A/B in Chromium: with no-referrer the POST sends `Origin: null`, without it the page origin. The guard treated any non-empty Origin as authoritative, so `new URL("null")` threw and the guard rejected before the Sec-Fetch-Site and cookie proofs were ever consulted. The fix treats the serialized opaque origin `"null"` exactly like a missing Origin: it falls through to the same proofs. A present, parseable Origin stays authoritative (mismatched still rejects, even with a cookie), and a request with `Origin: null`, no same-origin fetch-site, and no valid cookie is still rejected — so a cross-site attacker page that suppresses its own referrer still cannot redeem: it would send `Sec-Fetch-Site: cross-site` and cannot carry the SameSite=strict cookie. Coverage: `web/src/lib/proxy-origin.test.ts` (`"null"` + same-origin fetch-site allows; `"null"` + valid cookie allows; `"null"` with neither proof rejects; `"null"` + cross-site fetch-site without a cookie rejects); real-Chromium repro of the full access → confirm → redeem flow against a local build now returns 303 on the redeem POST instead of 403.

Signature display (2026-11-24, same day): the recorded signature was stored but never rendered anywhere — the staff proposal page had no acceptance section and the PDF Acceptance block drew blank lines, proven live on staging `ffa142a3` (accepted proposal `e0ebcc16`: portal and staff page showed acceptance text, no image; Preview PDF page 2 blank lines). The staff proposal page now shows an Acceptance card (`ProposalAcceptanceCard`, right column after the lifecycle panel) with the signature image, signer name, signed date, and signer email whenever the proposal is `accepted` and carries acceptance evidence, and renders nothing otherwise. The proposal PDF Acceptance block (`writeAcceptanceBlock`, both the estimate-backed and project-draft render paths, served live by `ProposalsService.getPdf`) draws the signature image above the signature lines with the signer name and signed date under them; unsigned proposals keep the blank lines. The image is embedded only after the same integrity validation that guards storage (signature magic-bytes check plus PDF image byte validation) and a PNG pixel-stream pre-validation (chunk CRCs, IDAT inflate, expected scanline size, filter bytes 0..4 — PDFKit decodes PNG pixels asynchronously and an inflate/filter error there escapes any try/catch around `doc.image`); bytes that fail any check — including stored GIF/WebP, which PDFKit cannot embed — fall back to name and date text, and an embed failure never breaks the PDF. The signed block grows from the measured signer-label height. Coverage: `app/tests/proposal-pdf-acceptance.test.ts` (8 tests: image + name + date on both PDF paths, blank lines when unsigned, graceful fallback for invalid bytes and for corrupt pixel data, valid alpha-channel signature, long signer name) and `web/src/components/proposals/proposal-acceptance-card.test.ts` (3 tests).
The customer proposal detail view displays the recorded signature image alongside
the acceptance line. Accepted proposals without a stored signature retain the
text-only acceptance line. Both variants are read-only and covered by portal
page render tests.

<!-- DES-10-F7-END -->

## Codex P2 fixes from the #1079 promotion review — 2026-11-24

Four verified-unfixed defects found by the Codex review of the staging promotion (#1079, head `bd025379`), fixed on main. (1) Portal signatures must decode to an actual image: `isValidSignatureDataUrl` now checks the decoded payload against the magic bytes of the declared type (PNG/JPEG/GIF/WebP), so `data:image/png;base64,AA==` and base64-encoded prose are rejected; migration `20261124185609_add_signature_image_magic_bytes` carries the same check into the portal response trigger via `public.is_valid_signature_image` (the landed `20261124150000` migration is not edited). The web server-action pre-check in `web/src/app/actions/proposals.ts` keeps its own length-only copy — follow-up, not changed here. (2) Punch verification is conditional on still-resolved: `CloseoutService.verifyPunchItem` now uses `updateMany({ id, status: "resolved" })` and 409s when nothing matches, so a concurrent reopen is no longer silently overwritten with verified. `resolve`/`reopen` share the read-then-write pattern and are a follow-up. (3) Selection/allowance create/update/delete each advance the parent proposal's `updatedAt` in the same transaction as the child write, so a portal accept bound to a previously rendered `expectedUpdatedAt` 409s after a staff change to either list. (4) Invalidating a costbook mapping-reuse request now clears `reuseLoading`, so picking another template or changing a filter mid-request no longer leaves the reuse selector and Apply button disabled until reload. Coverage: `isValidSignatureDataUrl` unit tests, live integration tests proving the trigger rejects a 1-byte signature and accepts a real 1x1 PNG and that an allowance change invalidates the reviewed revision, closeout verify unit tests (conditional predicate + reopened-race 409), selections/allowances unit test proving all six mutations bump the parent revision, migration content tests, and a source-contract test for the reuse loading clear.

## Costbook PR frontend Preview allowlist — landed via PR #997 (merged 2026-11-15 as `d09f51a1`)

Vercel's deployed source configs `web/vercel.json` and `app/vercel.json`
contain `git.deploymentEnabled["**"]=false`, with only `main` and
`staging` explicitly allowed. Read-only Vercel queries confirmed no
deployment for branch heads of draft Costbook PRs #771/#773/#774 in
either project. This explains why green GitHub CI cannot be treated as a
working staging preview.

PR #997 (superseding #775) landed the narrow allowlist enabling
`feat/costbook-*` **frontend** preview deployments only, rebuilt from
branch `feat/costbook-preview-policy-20261018`. The backend deployment
restriction and staging-only secret inheritance remain unchanged. The
merged change touches only the web preview allowlist; preview READY,
identity, authenticated backend behavior, and staging RLS remain
unverified.

## Beta Proposal PDF layout repair — source candidate

A four-width staging PDF run exposed overlapping wrapped Customer/Project metadata and CRLF control glyphs; independent MuPDF rendering confirmed both defects. The bounded source repair measures shared metadata cards and normalizes saved line endings, with actual-fixture PDF operator regressions. Local/hosted verification and final staged visual acceptance are recorded in the PR; beta GO is not implied.

## Recoverable invoice creation — draft candidate, 2026-11-09

PR #956 adds a commit-confirmed, authenticated draft endpoint and an explicit same-request retry on the mounted New invoice form. The additive request-key migration landed separately in #977 and protected Production run `43360847290` and Staging run `43365023839` succeeded; the release coordinator verified the resulting columns, unique index, pair constraint and forced RLS. Hosted PostgreSQL on `a3c368a` passed all 197 integration tests, including overlapping retry and tenant-denial coverage. Four-width authenticated invoice browser/PDF evidence remains pending. See [Invoices and payments](modules/invoices-and-payments.md#recoverable-invoice-draft-creation).

The New invoice form's initial submit now reads "Save invoice draft" (DES-7 handoff, Figma `1177:2802`; approved 2026-11-18, re-created as a PR after the original local commit was lost unpushed). The unconfirmed-save label "Retry same draft" is unchanged.

## DES-7 invoice decisions a–d — implementation, 2026-11-23

Billy answered the five DES-7 decisions 2026-11-23 ~07:10 EST (a–d all A; e — pinning the Figma revision — is his). All four are implemented in one PR against main `255bbc41`:

- **(a) Mobile Send / Open PDF placement:** the draft detail page renders a top action row (`InvoiceTopActions`, visible only below `xl`) with Send invoice (drafts) and Open PDF, so neither is buried below the invoice body at 390px. The aside keeps the same actions for desktop widths only.
- **(b) NOT SAVED badge:** the new-invoice form shows a `NOT SAVED` badge whenever it holds unsaved changes (any estimate/proposal/type/progress/due-date/line edit), cleared on save, never shown while pending/confirmed/unconfirmed.
- **(c) Mark-viewed:** a customer portal view is the writer — `CustomerPortalService.getInvoice` calls `InvoicesService.markViewed` after its organization + customer scope check. A `sent` invoice moves to persisted `viewed` with `viewedAt` (additive nullable column, migration `20261123120000_add_invoice_viewed_at`) and an `invoice.viewed` portal-channel delivery event; repeat views are idempotent, drafts can never be marked viewed, and invoices already past viewed keep their status while gaining their first `viewedAt`. The write runs under a narrowly scoped portal RLS policy (migration `20261123120100_add_invoice_portal_viewed_policy`, keyed by transaction-local `app.portal_invoice_id`, trigger-pinned columns — the contract-signing precedent). The detail page surfaces the Viewed badge plus `Viewed <date>`.
- **(d) Payment Failure:** defined as a failed manual record-payment attempt (validation or server error) — there is no online payment flow to fail. The attempt records an `invoice.payment_failed` delivery event carrying the reason (`POST /api/v1/invoices/:id/payment-failures`, `billing.write`); the invoice status does not change. The detail page shows the Payment Failure banner with the reason while it is the latest payment outcome; a later successful recorded payment (or mark-paid) supersedes it.

Still owed: the Figma revision pin (DES-7e, Billy's) and authenticated 390/768/1024/1440 browser acceptance (same-ID detail + PDF, tenant/role denial). See [Invoices and payments](modules/invoices-and-payments.md#viewed-and-payment-failure-des-7).

## Proposal-acceptance job verification: stale-state guard, P2002 fallback, assignment-response role check — 2026-11-11

Job transitions, scheduling/rescheduling, and reopen now accept an optional `expectedUpdatedAt` revision token (same pattern as the ProjectTask status guard): a token that no longer matches the job's `updatedAt` fails with HTTP 409, the write predicate always carries a revision (the token, or the just-read `updatedAt` when omitted), and a lost-update (P2025) on the guarded write maps to the same 409. The controller accepts the token as an ISO string on transition/schedule/reschedule/reopen requests; no frontend change sends it yet. `createFromAcceptedProposal` now re-reads and returns the existing job when creation hits the unique `source_proposal_id` index (P2002) instead of surfacing a raw constraint error. Assignment accept/decline now enforces the field-worker role boundary, so non-field roles fail with 403 instead of a misleading 404. Mocked unit coverage added for pause/resume, dispatch/start-travel/arrive, cancel, reopen, the invalid-transition matrix, unassigned-technician denials, and the stale guard; the concurrent-duplicate-conversion and stale-token live tests are written as `app/tests/jobs.from-proposal.integration.ts` for CI (no local Docker PostgreSQL). PR #810 merged 2026-11-04; see API_REFERENCE.md. Hosted PostgreSQL/browser acceptance remains outstanding; authored tests alone are not certification.

## Proposal-acceptance follow-ups (DEV-22) — 2026-11-24, branch `dev22/proposal-acceptance-followups`

All three #976 follow-ups, founder-decided 2026-11-21, implemented and authorized 2026-11-24. (a) `Job.sourceProposalId` is now a real foreign key (`proposals(id)`, ON DELETE RESTRICT, migration `20261124141015_add_job_source_proposal_fk`; column cast TEXT → UUID with a pre-apply audit rejecting cross-org references; rehearsed on a local PostgreSQL 16 disposable database, including the dirty-database failure modes — cross-org reference and orphan both fail the deploy loudly before any write). Direct creates linking a cross-org proposal fail 404, same as a missing one. (b) The version-1 approval baseline freezes `customerId`, `serviceAddressId`, and the structured `serviceAddress` at acceptance; older baselines are never rewritten. A proposal-derived job still cannot move to another project or customer (409), but its live service address stays editable for field ops. (c) Rescheduling a dispatched job requires explicit `confirmDispatchReversal` (409 `dispatch_reversal_confirmation_required` without it); a confirmed reschedule returns the job to `scheduled`, records `dispatchReversed: true` on `job.rescheduled` plus a dedicated `job.dispatch_reversed` event in the same transaction, and the job must be explicitly redispatched. The Dispatcher Workspace shows the reversal warning with a confirmation checkbox. The `ready-for-invoice` route now accepts the `expectedUpdatedAt` token like every other transition, and the workspace sends it — closing the last frontend gap. Unit coverage in `app/tests/jobs.service.test.ts` (93 tests) plus web parser tests and a live integration suite `app/tests/jobs.dev22.integration.ts` (5 tests: FK restrict, cross-org 404, baseline freeze, live-address edit, confirmed-reschedule + redispatch), run against local PostgreSQL 16 (no Docker in this environment). See `docs/modules/jobs-and-scheduling.md`, `docs/DOMAIN_MODEL.md`, `docs/API_REFERENCE.md`, `docs/WORKFLOW_LIFECYCLES.md`, `docs/RBAC_MATRIX.md`.

## Codes & Permits tasks and fee reviews — issue #946 TODO 5, merged as #962 `4bf8d880`

Draft PR branch `feat/codes-permits-tasks-fees-946` (from `main` `c1b3cb0e`) adds owner-assigned permit/inspection tasks (`codes_permit_task`) and a price-neutral fee-review workflow (`codes_fee_review`), plus Athena jurisdiction/version enrichment, under issue #946. See [Codes & Permits tasks and fees](architecture/COSTBOOK_CODES_PERMITS_TASKS_FEES.md). Permit statuses are explicit only (`not_submitted` through `inspection_failed`) and never inferred; submitting requires an explicit confirm step and there is no auto-submit. Fee reviews are price-neutral by construction: the service contains no estimate write, `costItemId` is set only by an explicit select step on an approved fee, and pending/rejected/unselected fees are financial no-ops (unit + live-RLS tests prove the linked estimate's totals unchanged after approval). Athena enrichment (`app/modules/costbook/codes/jurisdiction.ts`) is pure functions only — missing/stale/ambiguous jurisdiction resolves to `needs_verification`, superseded source versions stay readable, and only citation + SHA-256 hash is stored, never full code text. Forced RLS on both tables; cross-org reads return nothing and cross-org writes are refused.

**Merge order (blocking):** #945 pilot → TODO 2 (PR #960, `feat/codes-permits-registry-946`) → TODO 4 (`codes_job_assessment`; merged via PR #961, 2026-11-21) → this PR. The migration's `assessment_id` foreign keys reference TODO 4's table, now on main via PR #961 (2026-11-21); the RLS integration lane is no longer expected red on that account. The Athena tool-file wiring lands on the rebase after #945 merges. Four-width browser acceptance (390/768/1024/1440, staging test account only) is still owed: no working preview deployment exists for this branch, and the #945 preview is blocked on a stale Preview `DATABASE_URL` only Billy can fix in the Vercel dashboard. No merge, staging migration apply, or production touch without Billy's word and independent review or his ADR-009 authorization.

## Estimate authenticated acceptance — 2026-11-05

The opt-in S053 Beta Evidence run now joins Apply acknowledgements to the retained review payload and authenticated organization-scoped Estimate read, requires visible verified saved-line rows, hard-reloads the builder, and checks exact acknowledged IDs, descriptions, persisted quantities and reviewed target links. The separate tenant-isolation lane requires foreign Estimate detail GET to return 403/404; S053 continues to require foreign Athena draft/apply denials. Source checks do not equal a successful deployed run: exact deployment SHA, approved non-production tenant, synthetic identity and protected operator-dispatched `mode=full` evidence remain required. No RLS or permission policy changed.


## Invoice request-key database expansion — merged as #977 `99ccafcc`

Draft [PR #977](https://github.com/404TradeOS-LLC/TradeOS/pull/977) isolates `20261109172000_add_invoice_create_request_key` from the still-unmerged recoverable-invoice feature [PR #956](https://github.com/404TradeOS-LLC/TradeOS/pull/956). It adds only nullable `invoices.create_request_key` and `create_request_hash`, a not-yet-validated paired-field check, and a unique index scoped to `(project_id, create_request_key)`. The current unkeyed invoice application remains unchanged; no Prisma model, API, or web updates are included in #977. This is **proposed source, not a deployed or applied migration**. Staging and production were observed without these columns/index on 2026-11-12. The exact SQL passed disposable PostgreSQL migration and lock-timeout/rollback rehearsal on #956 ([run 43178931845](https://github.com/404TradeOS-LLC/TradeOS/actions/runs/43178931845)), but this does not prove production lock safety. Before any merge, verify the production migration Environment approval gate and old-client compatibility; then coordinate a protected staging migration, invoice read/write maintenance window, production schema-first rollout, runtime identity, tenant isolation and PDF acceptance. A merge to `main` may trigger a production deployment and the production migration workflow, so #977 remains draft/HOLD pending explicit release gates.

## Invoice finite-value and void guards — 2026-11-05

`InvoicesService` now rejects non-finite invoice inputs at the service layer: a progress invoice requires a finite `percentComplete` in (0, 100], manual line items require finite `quantity`, `unitPrice`, and `lineTotal`, and `dueDate` must parse as a valid date (400, not 500). The HTTP controller already rejected non-numeric strings; the service guard closes the in-process path, where NaN passes every range comparison and Postgres `numeric` would persist it. Voiding an already-void invoice now returns 409 instead of recording a duplicate void event. Project create/update also reject whitespace-only names. This is pending exact-head CI/review/merge; no schema, RLS, or permission policy changed (the `jobs_select_policy` RLS test comment was corrected to admin/owner-or-active-assignee only — comment-only, dispatcher was never in the SELECT policy).


# TradeOS Current State

Settings → Athena provides a Personal memory view for the signed-in member’s active memories in the selected workspace. It reuses A7 and labels whether more records exist beyond the newest 50.


## Assembly Catalog recipe versions and installed-template review (issue #518)

The recipe version is a per-recipe structural revision count. Installs persist
recipe identity, version and time, and installed template detail compares the
saved and current versions. The tenant-scoped review shows structural and
mapping impact. A Costbook writer can explicitly confirm one template after
resolving any missing mappings. The update and actor-attributed audit record
commit together. Existing Costbook prices and persisted estimate pricing
snapshots stay as recorded. See
[Assembly Catalog implementation](architecture/ASSEMBLY_CATALOG_IMPLEMENTATION.md).

## Closeout and warranty workspace — S069, implementation branch, 2026-11-24

Field completion → punch/closeout documents → customer handoff → warranty record organization is now built (branch `feat/s069-closeout-warranty-workspace`, base main `efcaa8f2`). New models `PunchItem` (`punch_items`), `ProjectCloseout` (`project_closeouts`, one row per project), `WarrantyRecord` (`warranty_records`), migration `20261124120000_add_closeout_warranty_workspace`, all with forced RLS and direct `org_id`. `CloseoutService` (`app/modules/closeout/service.ts`) + controller/routes mounted at `/api/v1/closeout`: punch create/list/get/update/resolve/verify/reopen, closeout create/get/mark-ready/mark-handoff, warranty create/list/get/update/delete, and a closeout document endpoint. The readiness checklist is computed from real records — completed jobs, signed contract (`signedAt` set, the reliable signal), non-draft invoice, accepted proposal (`not_applicable` when the project has no proposal at all), open punch count — and `markReady` 409s with the missing list otherwise. No closeout operation mutates a Contract, Proposal, Invoice, or Estimate row; a live-PostgreSQL snapshot-stability test (`app/tests/s069.closeout.integration.ts`) proves contract `snapshot_json` and invoice/proposal state byte-identical after closeout. Every punch resolution, closeout transition, and handoff leaves an attributable `ActivityEvent` (`punch_item`, `project_closeout`, `warranty_record` registered as `IntelligenceEntityType`s). No permission change: staff routes reuse `crm.read`/`crm.write`; ready/verify/handoff are manager-only (owner/admin/dispatcher); punch resolve is manager-or-assigned-technician, enforced in the service (the shared permission keys cannot express "the assigned technician"). The RLS test caught a real defect before merge: the migration's write policies first used `current_app_can_write()`, but the deployed helper was widened in `20260706120000_add_beta_backend_foundation` to include dispatcher AND technician, so a technician INSERT succeeded at the live boundary — all 12 S069 policy predicates now spell out `current_app_role() IN ('owner', 'admin', 'estimator', 'dispatcher')` explicitly, and the S069 tables are immune. The widened global helper is a pre-existing system-wide condition left as-is; other tables are not immune — an owner decision, not fixed here. Warranty records organize only warranties the contractor actually gave: `coverageText` is staff-supplied and must quote the source document, no default or invented coverage exists, and no warranty given means no record (the workspace says so explicitly). The customer portal handoff is read-only: `CustomerPortalService.getProject` now carries `closeout` (status, checklist, resolved/open punch counts, warranties, document link), scoped through the existing portal session, plus a portal document route; no portal writes exist. The closeout document is served as `text/html` (rendered closeout frame + warranty frames) — the pipeline has no HTML→PDF converter (pdfkit is bespoke per-document drawing for proposals), so no PDF is served. The web project workspace gains a Closeout tab (checklist, punch lifecycle, warranty records, ready/handoff actions) and the portal project page a read-only handoff section. S073 matrix extended with the three tables (validator green). Live-PostgreSQL RLS integration coverage (`app/tests/rls.integration.ts`, same-org allowed / cross-org denied / assigned-technician carve-out) and focused service/controller tests are included; browser evidence tooling mirrors S068 (capture script + contract + workflow, dispatch-only) and is pending dispatch from `main` after merge; S069 stays `IN_REVIEW` until a full exact-SHA non-production run passes. Known limitations: a project with no contract at all can never reach `ready` (signed contract + final invoice are required artifacts) — its closeout stays draft with the missing items listed; the document is HTML, not PDF; no downstream roll-up of closeout into estimates/invoices/contracts exists. Review repair (2026-11-24, PR #1073 CodeRabbit findings): the write policies now also require each referenced parent (project, and job/contract/invoice where present) to belong to the caller's organization (the job check goes through a narrow SECURITY DEFINER probe, `app_job_belongs_to_caller_org()`: a plain EXISTS on jobs would deny service-authorized writes because jobs are assignment-scoped for non-admins — verified live when the flat check broke the technician resolve and dispatcher writes), the punch-item assignee update carve-out is technician-only, punch-item edits write conditionally on the row still being unverified, handoff rechecks the readiness checklist, warranty edits record a `warranty_record.updated` event with the changed fields, and a null warranty `startsAt` renders as Not recorded rather than the record's creation date. Review repair round 2 (2026-11-24, PR #1073, 5 new findings): handoff now writes conditionally in a single statement (still `ready` AND no `open`/`in_progress` punch item) so a punch reopen/create between the recheck and the write cannot land a handoff with an open punch item — a lost race re-reads and 409s, and a double-handoff race test proves exactly one attempt succeeds; each closeout table gained a restrictive `*_customer_portal_scope_policy` so a portal session reads only its own customer's projects (same-organization/different-customer live RLS coverage added); the portal checklist's completed-job evidence comes from the narrow read-only `app_completed_job_ids_for_project()` probe (SECURITY DEFINER, same shape as the job probe — verified live that it answers under a portal session while a direct jobs read returns zero rows), used only on the portal path — jobs RLS untouched, staff paths keep the plain jobs read; the recorded warranty `endsAt` now renders as "Expires" in the warranty frame and "Coverage ends …" in the portal handoff section, "Not recorded" when absent, never an invented date. Follow-up noted, not done: `markReady` still uses the recheck-then-write shape — making its write conditional the same way as handoff is a separate change.

Evidence-failure repair (2026-11-25, run 45553851005): the first browser-evidence run failed B2/C1b/D1/E1 and all 8 viewport captures on one product defect — the Closeout tab rendered no "Closeout and warranty" heading (only the separate warranty tab carried that title), so the contract marker was absent. `CloseoutTab` now renders the heading as its own section title (18px Space Grotesk, matching the design contract's Section scale), with a failing-first source test in `closeout-workspace.test.ts`. The same run exposed three script weaknesses, fixed in the capture script without changing the contract: C3's UI-verify wait keyed on the counts line, which is already true after resolve — it now waits for the Verify control to disappear or a form error to appear, and surfaces the form's error text; E2's document 500 arrived with no body — `staffProxyRaw` now attaches the truncated redacted response body to status-mismatch asserts; and every screenshot sat after its marker assert, so the failed run produced zero PNGs — captures are now best-effort before the assert in the B2 draft, ready/handed-off viewport, and portal loops, and portal-viewport failures record a page snippet to distinguish the "Portal access required" shell from a render miss. C3/E2/F1 mechanisms remain unproven until the re-dispatched evidence run: the verify service wiring, document brand helpers, and portal handoff probe are all null-safe/correct on static inspection, so the re-run is the live repro.


Contract-less small-job closeout (audit finding 4, Dec 27, 2026; draft held PR #1701, branch `fix/closeout-contract-less-small-jobs-dec27`, not landed): the S069 known limitation above — a project with no contract could never reach `ready` — is fixed on that branch. The checklist names an agreement basis (signed contract, accepted proposal, approved estimate, or the completed job itself), requires a non-draft/non-voided final invoice, and reports any unpaid balance as an explicit warning: ready/handoff proceed only with an acknowledgement recorded as `unpaidBalanceOverride` on the activity event (warn-and-record, not a hard block). Handoff advances the project status to `completed` (archived/completed projects untouched). No schema or permission change. Until #1701 merges, main still requires the signed contract.

## Change-order approve/reject audit events — S068, implementation branch, 2026-11-24

Change-order approval and rejection now leave an attributable audit trail. `ChangeOrdersService.approve()` / `reject()` (branch `feat/s068-change-order-certification`, base main `c7717c69`) record an `ActivityEvent` after the successful status update via `ActivityTimelineService`: `entityType: "change_order"`, `eventType: "change_order.approved" | "change_order.rejected"`, title `Change order #N approved|rejected`, actor = the authenticated staff user passed through from the controller (`requireAuthContext(req).userId`), metadata `{previousStatus, newStatus, coNumber, projectId, amount}`. `change_order` is registered in the closed `IntelligenceEntityType` union (`app/modules/intelligence/types.ts`) by this PR, so the events are queryable through the typed filter (`GET /api/v1/intelligence/activity?entityType=change_order`). Previously both methods wrote only `status` plus the `approvedAt` / `rejectedAt` timestamp, with no actor recorded. No permission change: both routes still require `billing.write`. Approve/reject are now explicitly draft-only — `canTransitionChangeOrderStatus` returns true for same-status transitions (`from === to`), so approve-from-approved previously re-approved instead of 409ing; the service guards on draft status first, so every non-draft decision attempt is a 409 with no event recorded. No schema/migration change. Customer-portal approve/reject is blocked by design (ADR-010 limits customer-originated writes to signing pending contracts; the portal returns `changeOrders: []`) and was not built. No downstream roll-up exists: nothing reads an approved change order into estimate totals, invoice lines, or contract amounts — whether it should is a founder decision (S068 GAP-3). Live-PostgreSQL integration evidence (`app/tests/s068.change-orders.integration.ts`) is written to prove approval writes exactly one attributable event and leaves the linked contract `snapshot_json` and proposal pricing byte-identical; it is CI-verified-only (no Docker on the authoring VM, never cited as passed locally). Browser evidence is pending dispatch from `main` after merge; S068 stays `IN_REVIEW` until then.

## First-estimate onboarding — DES-3 slice 1, implementation branch, 2026-11-23

A dedicated first-estimate onboarding route now exists in the `feat/first-estimate-onboarding` branch (base main `255bbc41`), built on Billy's 2026-11-23 word to build DES-3 (Figma page 22 — Onboarding, `54:3`; the brief had recommended deferring). Signup, login, auto-provisioning, and the legacy `/finish-setup` recovery route are untouched. The dashboard (`web/src/app/(app)/dashboard/page.tsx`) redirects a brand-new organization — no projects and no draft/ready estimates, `crm.write` role, not skipped — to `/onboarding` before Today loads; any read failure fails open to the dashboard, and completing onboarding clears the redirect by itself because the created draft estimate makes the org non-empty.

The route (`web/src/app/(app)/onboarding/`) is a two-step wizard following the framed Step 3 (`58:2` / `59:4`, verified against the Figma MCP): Step 1 picks trade types, Step 2 is the scope composer with the Figma example jobs (including the garage-floor painting text verbatim), a known-context work chip, the four "What TradeOS does next" steps, and the "Build My First Estimate" CTA. Step 1 has no Figma frame — it is the minimal rail flow the DES-3 brief describes. Deferred setup (Company, Pricing depth, Payments, Team) is shown as explicitly non-blocking. The completion action (`web/src/app/actions/onboarding.ts`) creates the Project (name derived from the scope, first work type as `jobType`, scope as `simpleScope`), creates a draft Estimate, and lands on the draft estimate workspace. No draft is staged at completion: `generateDraft` persists only generation metadata, not retrievable line items, and there is no endpoint to fetch a staged draft, so a draft POST would discard its result — Athena review generates the draft on demand from the persisted scope instead. An estimate-create failure redirects to the saved project instead of retrying the create. Skip sets a browser-scoped cookie (`tradeos-onboarding-skipped`, 180 days) and returns to Today. The first-run gate reads projects bounded (`GET /api/v1/projects?limit=1`), and `/onboarding` is in the session-refresh proxy matcher so a returning local-auth user is not bounced to login on token expiry.

Deliberate slice-1 boundaries: the wizard is session-scoped — there is no persisted onboarding state, skip/resume, or migration (no schema change in this PR). The labor baseline and region were removed from the wizard (Codex review, PR #1043): no organization-defaults persistence path exists for them, so asking for inputs the estimate cannot use would be contractor-visible unfinished UX; labor/region defaults return with the persisted-onboarding follow-up slice (migration + RLS). Draft persistence + hydration is likewise a follow-up slice (storage + GET + migration). Athena review does not auto-run on landing — the user continues from the workspace's existing Athena review button. Four-width authenticated staging acceptance is still owed. This is pending exact-head CI/review/merge; nothing is deployed. Prior art: PR #731 (closed unmerged 2026-10-16 by the founder, branch `feat/p0-first-estimate-quickstart-20261013` retained) built a single-screen quick start on the same route; this slice is a fresh build against current main and the DES-3 scope, not a continuation of that stale omnibus branch.

## First-estimate onboarding — DES-3 slice 2 (persisted state), implementation branch, 2026-11-25

Slice 2 persists what slice 1 kept in the browser: an org-scoped onboarding-state record (migration `20261125120000_add_organization_onboarding_state`, table `organization_onboarding_states`, one row per org: `status` in_progress/skipped/completed, `currentStep` 1–2, `workTypes`, `scopeText`, `laborRateCents` $1–$500/hr default 4800 = $48/hr, `region`, `skippedAt`/`completedAt`; forced RLS with explicit per-role policies — owner/admin/estimator/dispatcher may write, viewer/technician denied, no `current_app_can_write()` fallback). New API group `/api/v1/onboarding` (`app/modules/onboarding/`, controller + routes, `crm.read`/`crm.write`): `GET /state`, `PATCH /state` (upsert progress), `POST /skip`, `POST /complete`. A skipped row reopens on a later progress save; a completed row keeps `completed` while its defaults may still update.

On the web side the skip is now org-scoped (`POST /skip` via the skip action, failing open to the dashboard) and the slice-1 browser cookie is set only as a failure fallback when the persisted skip write fails (Codex P2, PR #1105 — without it a failed skip bounces the user back to /onboarding in a loop); it is read as a legacy fallback in the first-run gate, which also reads the persisted skip. The wizard resumes where the org left off: the page loads state server-side and passes it as `initialState` (step, work types, scope, region); Step 1 asks for an optional region — the labor-baseline control was removed per Codex P1 review on PR #1105 (no estimate-pricing consumer reads it yet, so collecting it promised a rate the first estimate never applied; completion still records the $48/hr default on the state row for the follow-up wiring slice) — with a work/region context chip on Step 2; step transitions save progress best-effort through a new `saveOnboardingProgressAction`, which sends explicit nulls for cleared scope/region so deleted text is not restored on resume (Codex P2, PR #1105); completion persists the final answers and marks the record completed best-effort after the draft estimate is created — a persistence failure never blocks the redirect. Deliberate slice-2 boundary: labor/region live ONLY on the onboarding-state record — they are NOT copied to `organizations.default_labor_rate`/`region_code` (owner-managed settings values the estimate engine reads from neither today); wiring the estimate engine to the persisted baseline is a follow-up. Draft persistence + hydration remains a follow-up slice; the Athena auto-run on landing is slice 3 (see below). Four-width authenticated staging acceptance is still owed for the wizard as a whole. This is pending exact-head CI/review/merge; nothing is deployed.

## First-estimate onboarding — DES-3 slice 3 (Athena review auto-run on landing), implementation branch, 2026-11-25

Slice 3 removes the slice-1 boundary that the review waited for a click: onboarding completion now lands directly on the Athena review route (`/projects/:id/estimates/:estimateId/assist?autoReview=1`) instead of the builder, and the review generates the structured draft once on landing. The assist page reads `searchParams.autoReview` (exact-match `"1"` only) and passes `autoRunReview` to `AIEstimateAssist`, which fires the existing `runReview` mutation once on mount — ref-guarded against re-renders and React StrictMode double-effects, gated on a non-empty scope and no existing draft, reusing the manual path (no second fetch, no draft staged at completion, still review-only: nothing reaches the estimate without the user's accept step). A failed auto-run surfaces through the existing generation error alert and the manual "Run Athena review" button stays available. Every other landing — including the builder's "Athena review" button, which navigates here without the param — stays manual. The builder and its DES-10-F6-converged stage actions (`StickyTaskAction`) are untouched. Deliberate slice-3 boundary: no draft persistence + hydration (still a follow-up slice), no engine wiring for the persisted labor baseline. Four-width authenticated staging acceptance is still owed for the wizard as a whole. This is pending exact-head CI/review/merge; nothing is deployed.

## PR Commander — autonomous PR coordination — 2026-11-10

Branch `feat/pr-commander-autonomous` (base main `2b116767`), merged as #964 `0526b61f`. `.github/workflows/pr-commander.yml` plus
`scripts/pr-commander.mjs` / `scripts/pr-commander-lib.mjs` (48/48 unit
tests passing) sweep every open PR hourly at :17 UTC and on
`pull_request` events, evaluate each against the unchanged merge bar, repair
deterministically repairable findings, request CodeRabbit re-review, and
enable native auto-merge only when every gate passes at one exact head SHA.
**Status: dry-run only, not activated.** The arming variable
`TRADEOS_PR_COMMANDER_WRITE_ENABLED` does not exist yet by design; Billy
enables it only after the activation checklist in
[PR Commander](PR_COMMANDER.md). Founder-only boundaries changed 2026-11-21: review dismissals, staging-apply gate clicks, and production touches are no longer founder-only (blanket authorization). The Commander workflow itself still never dismisses a review, undrafts a PR, applies staging-apply gates, or touches production (no paths for those actions); undrafting a draft that is not READY and ruleset changes remain founder-gated. Copilot Agent Merge is not available as a
delegation path (0 org seats, quota failures — verified 2026-11-10).
Operating docs: [PR Commander](PR_COMMANDER.md) and
[PR Commander configuration](PR_COMMANDER_CONFIGURATION.md). First live
dry-run sweep still owed after the PR lands; the workflow has never executed
on GitHub.

## Invited PDF beta evidence — local candidate, 2026-11-06

Founder selected a free 1–3-business beta ending at contractor-delivered Proposal PDFs with reviewed AI assist included. A local `beta_pdf` scenario extends the existing evidence runner without changing application APIs, schema, permissions, pricing or existing scenario defaults. It adds authenticated PDF transport/receipt retention, Proposal reload checks and foreign PDF denial, and requires exact SHA/current-run artifacts. S053 assertion-name drift is repaired. This is unmerged source, not deployed acceptance. Clarification persistence, documented deck/Estimate→Proposal discrepancies, environment/RLS/recovery proof and onboarding gates remain HOLD in [the beta runbook](operations/INVITED_BETA.md).

## Estimate Apply saved-line identity — implementation branch, 2026-11-04

The rebased `feat/figma-to-code-completion` slice extends structured Apply idempotency acknowledgements with the matched saved-line ID and reconciles acknowledged lines through the existing authorized, organization-scoped Estimate detail read before showing Saved & verified. A missing read, missing line or target/quantity/description mismatch remains unconfirmed and preserves the retained request for explicit retry. Review-only skips do not count as saved, and verified saved identity does not certify current pricing evidence. See [AI Estimate Assist](modules/ai-estimate-assist.md#saved-line-identity-reconciliation--2026-10-31). This is pending exact-head CI/review/merge; deployment and full-workflow readiness are unverified.

Saved-line verification also compares against the retained Apply request (quantity within the persisted Decimal(12, 4) rounding, description when the request supplied one): an idempotent retry that acknowledges a line edited in another tab after the apply no longer certifies values that differ from the accepted review. (PR #941 Codex review fix, ported to main 2026-11-07.)

## Job expenses / actual job costs — Issue #885 implementation, pending release

The first-party Job Expenses workflow is implemented in the `feat/885-expense-payment-responsibility` branch (PR #891), not verified as deployed. The baseline `20261102020000_add_job_expenses`, payer `20261102074000_add_job_expense_payment_responsibility`, and extended `20261102081500_complete_job_expenses` are additive migrations. Existing expense rows remain contractor-paid by default. The new columns provide a USD currency marker, description, unique per-job idempotency key, private receipt metadata, and void provenance. `JobExpenseEvent` preserves append-only create, update, receipt-link and void history; forced RLS and job/org joins constrain access. The migration requires reviewed staging application and live RLS evidence before production.

`/api/v1/jobs/:jobId/expenses` validates cents, dates, category, payer and organization/job scope. Atomic insert-with-conflict protection prevents double-posting the same expense even during concurrent retries; reuse of a key with different values is rejected. Edits and soft voids are auditable. The dedicated `POST /:expenseId/receipt` registers a bounded, job/expense-owned storage path; `GET /:expenseId/audit` returns the history under the same scope. Private receipt uploads use the existing server-only storage client with post-auth authorization, capped size and JPEG/PNG/PDF signature checks; receipt downloads authorize the exact job and expense before retrieving from private storage.

In the mobile `/field` workspace, technician, owner, admin, and dispatcher sessions pass the page gate (founder decision 2026-11-03, wider gate kept in PR #891); manager and any other role stay denied, and the project-page field link helper admits the same four roles. Authenticated job/organization authorization still applies to viewing, recording, editing, voiding, and attaching receipts. Contractor-paid actuals and customer-paid items are separate; voided items are retained but excluded from totals. The quoted estimate is displayed separately and must not be labeled actual profit. Job-specific earned revenue is not yet modeled, so the summary explicitly leaves `recognizedRevenueCents` and `profitCents` null rather than inventing profitability. Authenticated browser checks, storage credential provisioning, staging migration verification, and required exact-head CI and review gates are outstanding until confirmed.

Review hardening in PR #891: a keyed create retry is compared against the immutable `created` audit-event snapshot, not the row's current fields, so an edit, receipt link, or void after creation no longer turns a retry of the original submission into a 409 (a mismatched payload still conflicts; legacy rows without a created event keep the current-field comparison). Receipt attach verifies the exact object exists in the `project-files` bucket when storage is configured (missing object → 400, verification failure → 502, unconfigured storage → check skipped, preserving prior behavior). `/ready` now also requires the expense migration columns (`job_expenses.payment_responsibility`, `receipt_storage_path`, `idempotency_key`, `voided_at`, `job_expense_events.expense_id`), so readiness stays `not_ready` until the expense migrations are applied — apply them before relying on a ready deployment for expense traffic. The branch is reconciled to current main; the shared `4.25mb` server-actions cap in `web/next.config.ts` serves both expense receipts and brand images.

Expense discoverability (issue #1391, Dec 11, 2026): the project workspace now has an explicitly labelled **Expenses** tab (`/projects/:id?tab=expenses`) that mounts the same `JobExpenseSection` per job — add/edit/void, receipts, and cost summary reuse the Field page's components, server actions, and job-scoped API guards unchanged; mutations from the project return to the Expenses tab (UUID-validated return target), while the Field mount still returns to `/field`. The overview's scheduled-jobs summary links to Expenses explicitly. A project with no job shows an empty state directing to job creation, since expenses are recorded against a job. Staging proof (enter the 6 demo Chen basement expenses from the project screen) is owed after merge and promotion.

## PR #810 branch currency and staging release state — 2026-11-02

The accepted-proposal Job handoff branch is being reconciled against current main; neither merge nor production release is authorized by this note. Staging already applied the Job provenance migration once (67 completed migrations, zero unfinished as checked); API-only source promotion #837 merged, and frontend promotion #904 remains draft. The separate Job Expenses migration is missing from the 68-file staging source inventory, so the protected staging release candidate is not migration-parity certified. Protected binding attestation run 41106407474 passed, with sensitive fields runtime-inferred, not independently secret-project-verified. Authenticated step-9 tenant, concurrency, rollback and four-viewport evidence remains outstanding; do not repeat the completed Job migration or claim acceptance.

## Authenticated private contractor-logo loading for PDFs — pending release

A proposed backend service reads the active `SettingsAssetUpload` row for the already-authenticated organization and only the `logoUrl` slot. It rejects cross-tenant paths and MIME mismatches before a bounded, no-redirect Supabase Storage download from the private `project-files` bucket. Only PNG/JPEG bytes within 1 MiB and PDFKit pixel limits reach invoice/contract/proposal renderers. Missing credentials or unsafe images produce the existing company-name PDF rather than errors. Backend `SUPABASE_SERVICE_ROLE_KEY` must be provisioned as a protected server-only secret by the environment owner; metadata access is still subject to existing request-scoped RLS. No production secret was read or provisioned and no actual customer PDF acceptance is claimed. Issue #870 remains open until authenticated staging visual verification, environment provenance and output checks pass.

## Invoice PDF summary pagination

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:6a53d647d5ef28bc980c2f815c75a4b9382aa1740457f5cff991b79bb324ad75 -->

Long invoice PDFs reserve room for the Invoice summary heading and the full totals block before drawing either. A page-level regression fixture verifies a split that previously left the heading and subtotal on the preceding page.

**Open follow-up risks from [PR #1162](https://github.com/404TradeOS-LLC/TradeOS/pull/1162)** (merged as `38c7ee384a322a201b78f3e8ff5f0666294c3aca`):

- **Staging output and hosted checks are unverified.** The PR reported local document tests passing and staging on an older build; the available merge evidence does not confirm hosted CI or visual acceptance. Once staging includes the merge, record the deployed API revision and hosted check results. Using a synthetic sent invoice with roughly 40 line items, tax and a partial payment, download the PDF through the authenticated invoice and customer portal routes. Confirm the downloads are valid PDFs, the summary heading and all five totals share a page, the amounts match the fixture, and no line item or total is clipped. Track visual acceptance with [#870](https://github.com/404TradeOS-LLC/TradeOS/issues/870).
- **The regression test covers one overflow case.** The 40-line fixture checks extracted text streams, so it cannot show clipping or detect a summary that moves prematurely when it still fits. Add page assertions for fixtures immediately on either side of the bottom margin threshold, including a summary without tax or payments. Verify it stays on the final line-item page when it fits and moves intact when it does not.
- **The API reference places the invoice guarantee under the proposal branding heading.** Move the invoice sentence to the [document PDF output contract](API_REFERENCE.md) so readers can find it with the applicable invoice behavior.

The production diff is confined to rendering values already supplied to the PDF. It changes no financial calculation, authorization or tenant lookup, database migration, route, or response format.

<!-- /coderabbit-ai-generated:v1 -->

## PDFKit trusted-logo byte rendering — merged primitive; storage bridge pending acceptance

A new no-network PDF rendering helper validates bounded PNG/JPEG bytes (1 MiB, 2048px max edge, 2 MP max area) and draws them in invoice, contract, and proposal header slots. Malformed/unsafe inputs fall back to the contractor's company-name text. PNG logo bytes additionally prove their pixel stream decodes before PDFKit touches them (`isDecodablePngImage`, applied in `drawValidatedPdfLogo`): a header-valid PNG with corrupt IDAT or a bad scanline filter byte fails closed to text instead of hanging or crashing the render, matching the proposal-signature path (PR #1094 follow-up). Tests cover image embedding and rejected payloads. PR #873 implements the organization-scoped private Storage byte reader, enabled only with protected backend credentials. No public bucket or arbitrary URL fetch is added. Staging credential provenance, seeded same-tenant image, cross-tenant tests, and PDF visual acceptance remain open under issue #870.

## Contractor-brand-only proposal PDF headers — merged PR #868

Issue #870 local visual fixtures showed that a wrapped company name could overlap the title. The shared header measures the name and title, expands the dark header, and restores the left margin for contact details after both logo and tagline rendering. Authenticated staging acceptance is still pending.

Proposal PDF generation already resolves the authenticated organization's Brand Studio values. The proposed repair removes the unconditional large TradeOS label from both proposal PDF header variants; the opt-in `showPoweredByTradeOS` footer remains unchanged. Jest regression coverage exercises an actual PDF buffer for both white-label and opt-in states. No customer/tenant identity, proposal financial content, estimate totals, authentication or API contract changes. GitHub exact-head CI and visual PDF acceptance remain required. The renderer supports bounded logo bytes and PR #873 adds the org-scoped loader. Live uploaded-image appearance remains unverified because staging has no active logo asset.

## Next.js starter-asset cleanup — merged PR #869

The proposed brand cleanup deletes only the five unused starter SVGs under `web/public/`: `vercel.svg`, `next.svg`, `file.svg`, `globe.svg` and `window.svg`. A repository code search found no references to these filenames in application source; canonical TradeOS entry SVGs, browser/iPhone icon routes, Android icon routes, and the manifest are preserved. This is not a removal of the Vercel hosting integration or Vercel Speed Insights. Exact-head CI, deployed route regression checks, and review remain release gates. No production deletion or deployment is claimed.

## Transactional email platform branding — merged PR #847

Security, team invitation and customer portal access email HTML now uses one graphite/copper TradeOS platform shell, while existing copy, one-time URLs, expiration notices, plain-text alternatives and delivery idempotency remain unchanged. Customer document branding remains organization-specific and is not modified. Unit coverage for the shell is added; hosted tests, email-client rendering and provider-delivery checks remain separate gates. No deployment or delivery certification is claimed.

## Resend delivery-event journal — merged PR #957 (2026-11-17, `9c46ed04`), issue #927

A durable, tenant-safe delivery journal and signed ingress-to-journal route are implemented in merged PR #957 (branch `feat/resend-delivery-journal-927`); the branch was reconciled with current `main` after PR #937 merged: additive migration `20261105220000_add_resend_delivery_journal` adds forced-RLS `email_delivery_messages` (outbound journal, unique `provider_message_id`, nullable `org_id` for user-wide password resets, recipient digests only) and `email_delivery_events` (verified inbox keyed by `svix-id`, allowlisted metadata plus payload digest only). `app/modules/email/deliveryJournal.ts` processes verified events idempotently with org attribution resolved only from the journal row; `app/db/resendDeliveryJournalStore.ts` is the server-only write path. #927 P1 prep (migration `20261224230000_harden_resend_delivery_journal_rls`, local/unpushed at preparation time, not applied anywhere): journal writes move behind `tradeos_private` SECURITY DEFINER functions (`record_email_delivery_outbound`, `process_resend_delivery_event`) following the email-outbox precedent, and the switchable `app.resend_webhook` GUC policies plus `current_app_resend_webhook()` are dropped, so a tenant session setting that flag gains nothing; `complete_email_outbox`'s journal insert is unchanged. Production webhook activation remains a separate approval. Outbound recording is wired at the auth (password reset, team invite) and customer-portal send call sites and is best-effort — a journal failure never changes the user flow. The signed Resend route now verifies the raw request, commits the journal transaction, and acknowledges only after commit; database failures return a retryable 503. No suppression is performed; bounces/complaints only set a `suppression_candidate` flag (see `docs/modules/resend-delivery-suppression-policy.md`). The staging migration is NOT applied and no webhook is registered; both need separate approvals. Unit, live-DB RLS integration, and ingress tests cover the contract.

## Platform social link preview — pending verification, 2026-10-31

The proposed TradeOS root social metadata declares a 1200x630 Open Graph image and Twitter large-card preview using the canonical entry mark and "BUILT FOR WHAT YOU BUILD." branding. The image is generated by the Next.js `opengraph-image.tsx` route. Static source tests verify the route's dimensions, mark reference, and metadata wiring; hosted TypeScript/build, image rendering, external social scrapers and deployed URL visibility remain separate verification gates. This is platform branding, not customer document or tenant-brand overrides.

## Platform social link preview — pending verification, 2026-10-31

The proposed TradeOS root social metadata declares a 1200x630 Open Graph image and Twitter large-card preview using the canonical entry mark and "BUILT FOR WHAT YOU BUILD." branding. The image is generated by the Next.js `opengraph-image.tsx` route. Static source tests verify the route's dimensions, mark reference, and metadata wiring; hosted TypeScript/build, image rendering, external social scrapers and deployed URL visibility remain separate verification gates. This is platform branding, not customer document or tenant-brand overrides.

## TradeOS Android install icon extension — dependent implementation branch

A follow-up branch based on PR #843 adds 192x192 and 512x512 PNG route handlers plus a 512x512 maskable icon with a smaller safe-area mark. The web manifest points to these routes and retains the existing iPhone Apple icon. Assets are generated from the canonical entry mark. These changes are not deployed; exact-head build, route image responses, and real Android install behavior remain unverified. This branch depends on the parent branding PR and must not be merged independently before its base is integrated.

## TradeOS browser and installed-app branding — PR #843, 2026-10-31

The proposed frontend change replaces the generic dashboard-header chevron with the existing cinematic-entry TradeOS vector mark. It adds Next.js metadata icon routes (`/icon` and `/apple-icon`) and a web manifest (`/manifest.webmanifest`) using graphite/copper branding. The default `web/src/app/favicon.ico` has been deleted to avoid overriding the TradeOS icon in browser tabs. No backend, tenant permissions, financial data, or schema changes are included.

This is proposed code, not deployed or certified behavior. Required final-head frontend lint/typecheck/build and repository checks, deployed browser favicon rendering, and iPhone Safari Add to Home Screen validation remain release gates. Existing iOS shortcuts may cache an old icon and require recreation. Android maskable icon assets, social preview metadata/artwork, and document/email brand consistency remain separate follow-up work.

## Platform social link preview — pending verification, 2026-10-31

The proposed TradeOS root social metadata declares a 1200x630 Open Graph image and Twitter large-card preview using the canonical entry mark and "BUILT FOR WHAT YOU BUILD." branding. The image is generated by the Next.js `opengraph-image.tsx` route. Static source tests verify the route's dimensions, mark reference, and metadata wiring; hosted TypeScript/build, image rendering, external social scrapers and deployed URL visibility remain separate verification gates. This is platform branding, not customer document or tenant-brand overrides.

## Platform social link preview — pending verification, 2026-10-31

The proposed TradeOS root social metadata declares a 1200x630 Open Graph image and Twitter large-card preview using the canonical entry mark and "BUILT FOR WHAT YOU BUILD." branding. The image is generated by the Next.js `opengraph-image.tsx` route. Static source tests verify the route's dimensions, mark reference, and metadata wiring; hosted TypeScript/build, image rendering, external social scrapers and deployed URL visibility remain separate verification gates. This is platform branding, not customer document or tenant-brand overrides.

## TradeOS Android install icon extension — dependent implementation branch

A follow-up branch based on PR #843 adds 192x192 and 512x512 PNG route handlers plus a 512x512 maskable icon with a smaller safe-area mark. The web manifest points to these routes and retains the existing iPhone Apple icon. Assets are generated from the canonical entry mark. These changes are not deployed; exact-head build, route image responses, and real Android install behavior remain unverified. This branch depends on the parent branding PR and must not be merged independently before its base is integrated.

## TradeOS browser and installed-app branding — PR #843, 2026-10-31

The proposed frontend change replaces the generic dashboard-header chevron with the existing cinematic-entry TradeOS vector mark. It adds Next.js metadata icon routes (`/icon` and `/apple-icon`) and a web manifest (`/manifest.webmanifest`) using graphite/copper branding. The default `web/src/app/favicon.ico` has been deleted to avoid overriding the TradeOS icon in browser tabs. No backend, tenant permissions, financial data, or schema changes are included.

This is proposed code, not deployed or certified behavior. Required final-head frontend lint/typecheck/build and repository checks, deployed browser favicon rendering, and iPhone Safari Add to Home Screen validation remain release gates. Existing iOS shortcuts may cache an old icon and require recreation. Android maskable icon assets, social preview metadata/artwork, and document/email brand consistency remain separate follow-up work.

## Platform social link preview — pending verification, 2026-10-31

The proposed TradeOS root social metadata declares a 1200x630 Open Graph image and Twitter large-card preview using the canonical entry mark and "BUILT FOR WHAT YOU BUILD." branding. The image is generated by the Next.js `opengraph-image.tsx` route. Static source tests verify the route's dimensions, mark reference, and metadata wiring; hosted TypeScript/build, image rendering, external social scrapers and deployed URL visibility remain separate verification gates. This is platform branding, not customer document or tenant-brand overrides.

## Platform social link preview — pending verification, 2026-10-31

The proposed TradeOS root social metadata declares a 1200x630 Open Graph image and Twitter large-card preview using the canonical entry mark and "BUILT FOR WHAT YOU BUILD." branding. The image is generated by the Next.js `opengraph-image.tsx` route. Static source tests verify the route's dimensions, mark reference, and metadata wiring; hosted TypeScript/build, image rendering, external social scrapers and deployed URL visibility remain separate verification gates. This is platform branding, not customer document or tenant-brand overrides.

## Frozen Apply recovery — 2026-10-31

Full review now retains one Apply payload across an unconfirmed response, blocks concurrent edits/generation and ignores obsolete-record callbacks. A first-attempt known server refusal permits correction; a later refusal cannot erase uncertainty from an earlier lost response. See [AI Estimate Assist](modules/ai-estimate-assist.md#frozen-apply-recovery--2026-10-31) for the owning contract and verification boundaries. Saved-line identity, authenticated acceptance and financial fixture continuity remain separate gates; no full-workflow or deployment certification is claimed.


## Estimate full-review scope continuity — 2026-10-31

The builder's header and contextual Athena review entry now share one guarded navigation path. Dirty draft scope is saved through the existing Project PATCH before navigation; failed saves retain the editor and never navigate, duplicate entry is blocked, and leaving the record suppresses late navigation. Unchanged scope and finalized estimates do not gain a new write. The builder is keyed by Project/Estimate so record changes start fresh local draft state.

Full review reads the authorized Project response, verifies that it owns the requested Estimate, and seeds the editor with saved `simpleScope`. Missing or mismatched pairs fail closed. It still starts without suggestions or a structured draft; generation and Add remain explicit. No scope is placed in URLs/browser storage, and no auth/RLS, schema, pricing, or backend contract changes.

This implements the intent of the Figma full-review continuity targets (390 `1098:30215`, 768 `1098:30274`, 1024 `1098:30333`, 1440 `1098:30399`), not full visual parity or end-to-end readiness. Local focused validation: 9 behavioral navigation/record-pair tests plus 15 existing Estimate mobile contracts passed (24 total). Full web tests, lint, TypeScript/build, component/browser and authenticated persistence/tenant evidence remain required; this environment contains only fetched source snapshots and has no web dependencies. Initial head 73702f3 passed 561 web tests, 47 existing component cases, lint/build, docs and 189 PostgreSQL integration tests. Code head `6c8056e` then passed [Verify repository 41218673255](https://github.com/404TradeOS-LLC/TradeOS/actions/runs/41218673255): 561 web tests, all 51 component cases (including four new real-Builder cases at 390/768/1024/1440), web lint/build/type checking and 189 PostgreSQL integration tests. The four retained failure screenshots were inspected. A subsequent cleanup only removes the unused fixture variable found by code-quality review; final-head checks remain a merge gate. Synthetic router/transport do not establish authenticated durable reload or tenant denial. No merge, deployment or completed numbered sprint is claimed.


## Estimate quick-create partial-failure recovery — implementation branch, 2026-10-29

The Today and Universal Create estimate path saves a Project before posting a
draft Estimate. On `fix/estimate-create-saved-project-recovery`, a failed or
ambiguous Estimate POST redirects to the saved Project with an explicit notice
to inspect its Estimates before starting another. The form is not submitted a
second time, so the recovery does not create another Project automatically.
Successful Estimate creation still opens the existing Estimate Workspace.
This bounded frontend change does not add backend idempotency, infer whether an
ambiguous POST committed, or certify an authenticated browser journey. Merge
and deployment remain subject to current-head checks and repository review.

## Cinematic sign-in entry — implementation branch, 2026-10-24

Founder-approved entry presentation is implemented on `feat/cinematic-entry`
from main `7013cdcaab8faabcb9c0dd8e7a045ac776c9c748`. `/login` now uses the
approved full-screen copper mark/wordmark introduction and centered sign-in
scene. Initial visits use four seconds; returning visits use 2.5 seconds.
Reduced motion bypasses the introduction; Skip/Escape and a metallic vector
fallback keep entry usable without WebGL, storage, or a loaded renderer chunk.

The existing `loginAction`, session/bootstrap logic, dashboard destination,
password recovery and account creation remain authoritative. No simulated
success state, inspection controls, auth policy, backend, database or workspace
theme changes ship. Route-local tokens and self-hosted fonts live in
`web/src/components/entry/entry.module.css`; the canonical brand exception and
component owners are recorded in `.stitch/DESIGN.md` and `docs/ui-guide.md`.

Software-renderer guard (2026-10-30): on software rasterizers (SwiftShader,
llvmpipe, Windows WARP via the Microsoft Basic Render Driver) the cinema
skips the PMREM environment pass; an unknown or unavailable renderer name
counts as software too. The pass itself is fast, but its deferred cost
blocked the main thread past the intro exit timer in GPU-less environments,
so the first intro overstayed its scheduled four seconds and the component
suite's intro-timing test failed. The scene lights still shade the metal
there; hardware renderers keep the full reflective environment. Approved
4s/2.5s timing, Skip/Escape, focus restoration, and the reduced-motion
bypass are unchanged.

Wall-clock verification (2026-11-06): a live probe measured the film
covering the staging login for ~23s, but staging predates the guard above
(it runs a deployment whose cinema chunk lacks the PMREM skip), so that
overstay is pre-fix behavior, not a defect on current main. On current
main, in a real browser, the film dismisses on schedule once mounted:
first-visit 4.1–4.6s and returning 2.5–3.0s (intended 4s / 2.5s), measured
in-page with a MutationObserver. The component suite gains a real-browser
wall-clock regression test for this (the existing timing test uses
Playwright's virtual clock, which masks real main-thread blockage) that
asserts the film is gone within 5.5s first-visit and 4s returning
(intended durations plus 1.5s slack), measured from mount, and that the
film no longer intercepts pointer events after dismissal. A module-scope
preload of the cinema chunk was tried and reverted: it did not change the
measured dismissal times, and it broke the existing virtual-clock timing
test (the chunk's evaluation block during bundle load leaves the
accessibility tree stale after reload, so the dialog is not found by role).
No source change ships with this verification; staging still needs a
promotion to a build that includes the guard above.

Historical Chromium download block: the earlier local component-browser run
was blocked before launch by a missing Chromium binary after the official
download returned an invalid archive. That limitation is resolved for this PR:
the cached Chromium headless shell was reused, and the current PR head reports
553 frontend unit tests and 47 Playwright component tests passing, with lint,
TypeScript, production build, dependency audit, and docs checks passing.

The real entry component was visually inspected in an isolated browser harness
with synthetic transport. This does not certify successful authentication,
deployed behavior, Lighthouse scores, or actual GPU rendering. Review and
deployment verification remain separate gates.

Entry control parity (2026-11-23, issue #1026): the Email/Password inputs and
Sign in button now render 48px per canonical Figma frame 548:2780
(`entry.module.css` `.field input` and `.primary` heights 54px → 48px); the
password visibility toggle keeps its 44px target with 2px vertical margins
inside the 48px field, and the Forgot-password link stays 44px. The email
label reads "Email", matching Figma. `docs/design/ENTRY_CONTROL_PARITY.md`'s
`min-h-12` prescription was never applied and is superseded — the heights
live in the entry module. Rendered geometry at 390/768/1024/1440 still needs
browser evidence.

Skip intro unclickable (2026-12-01, beta fix-list item #9): on the Dec 1
staging run (Billy's iPhone, ~390px) tapping "Skip intro" did nothing and
the intro had to finish on its own. Reproduction showed no film layer
overlaying the button and the handler working — the button sat inside the
`film-exit`-animated `.intro-film` section, and a plain locator click lost
its multi-round-trip actionability race against the 4s auto-dismiss fuse
(1 in 3 immediate clicks failed); the button also sat a flat 20px from the
viewport bottom with no safe-area clearance, inside the home-indicator /
gesture-navigation zone on notched phones. The fix lifts the skip control
out of the animated section into its own non-animated top layer of the same
dialog (`.intro-overlay` wrapper; dialog role, Tab trap, auto-focus and
Escape move to the wrapper), marks the film canvas and timeline
`pointer-events: none`, gives the button `touch-action: manipulation`, and
clears the safe area on phones. The 4s/2.5s durations are unchanged (founder
decision Dec 1). Regression test drives a real touch tap at the button's
centre in a touch-capable 390px viewport with WebGL live, asserting the
hit target, no animated ancestor, dismissal, and focus restoration. The
existing keyboard timing test needed the same treatment for its returning
leg: the virtual clock advances during Playwright's own waits, so the 2.5s
timer can fire during the reload (and a paused clock never fires the rAF
that opens the intro) — it now resumes the clock and reloads on
DOMContentLoaded so the expects poll for the dialog as it mounts. Staging
acceptance on a real phone after merge + promotion is still owed.

## Field authorization evidence — PR #702

The Field page now has executable denied-role tests, alongside its static
UI/action contract checks. Missing authentication and non-technician roles
return before job requests, including direct job links. JobsService tests
assert unassigned technician reads/transitions fail without status or activity
writes. A disposable-PostgreSQL test covers both an unassigned job and a same-org job assigned to another technician against raw reads and updates, with service denial for the unassigned case. Hosted integration and repository checks passed at the merged PR head; local Docker was unavailable. No RLS, authorization policy,
storage implementation or field capture capability is changed or certified.
## Proposal draft status-check recovery — 2026-10-29

The finalized Estimate Review links to the existing Proposal Review form with its `estimateId`. That form creates a draft through the existing proposal action; customer send remains a separate explicit action, and returned errors preserve edited fields.

The form's API-error state provides a direct link to the same authenticated Project's Proposals tab (`?tab=proposals`) so staff can inspect the list before manually retrying. Local payment-schedule validation stays inline. This is a navigation aid, not a server status lookup or idempotency guarantee: it does not auto-retry or infer the POST result. Authenticated runtime behavior and tenant-denial evidence remain separate verification gates.

## Web performance telemetry — PR #744

The Next.js root layout includes Vercel Speed Insights for browser performance
measurements. The dependency is scoped to `web/`; the JSON-only Express API
does not load a browser telemetry SDK. This does not certify production metrics
collection or enable the optional service in the Vercel project dashboard.


## API validation security prerequisite — 2026-10-27

Existing PR #795 is extended to repair the dependency audit blocking Today 2.0 PR #798. The isolated runtime branch retains dotenv/Vercel patch updates, adds patched Zod 4.6.7 including Vercel's transitive validator, and includes body-parser 1.20.9 from #799. The previous identifier syntax contract is preserved using `z.guid()`; record and enum pipeline compatibility repairs do not alter JWT/membership, permissions, RLS, financial or supplier policy. No production change or merge is claimed. Full verification and PR-only major-upgrade review remain required; the independent moderate ip-address patch is tracked by #786. See [runtime upgrade evidence](architecture/API_VALIDATION_RUNTIME_UPGRADE.md).

## Today AttentionItem component proposal — 2026-11-01

PR #841 (`feat/today-attention-item-figma-align`) merged as `335841c0357d75da982e397e6f43d2bc3f2bbbf8`. It extracts the existing Today Needs You row into a reusable, responsive `AttentionItem` component, mapping persisted priority to Info, Action, and Urgent presentation while preserving the existing source data and open-item action. Figma source: master file `xImUa9CYUjx3Cb3zTrkfnY`, node `16:42`. Vercel production deployment `dpl_3usxyViVgRZNwGHUHWsrB963gvcN` is READY on `app.404tradeos.com`. Figma Code Connect metadata inspection is blocked by the connected seat's access level. See [Figma traceability](design/CORE_WORKFLOW_FIGMA_CODE_TRACEABILITY.md).



## Needs You filtered-empty recovery

The Needs You view offers **All actions** when active filters return zero loaded records. It clears search, source, priority, and assignee in place, restores search focus, and announces the updated loaded-row count. Source failures and unknown totals keep their existing semantics. The reviewed Figma targets are [desktop](https://www.figma.com/design/xImUa9CYUjx3Cb3zTrkfnY?node-id=1338-3201) and [mobile](https://www.figma.com/design/xImUa9CYUjx3Cb3zTrkfnY?node-id=1338-3272). Authenticated staging acceptance remains pending.

## Needs You canonical queue gaps — 2026-12-04

Frame-vs-main comparison of the canonical queue frames (Desktop Queue `48:2`, Mobile Queue `49:16`, Command Center `295:9`/`295:121`, rhythm `295:189`) against main `7c466aa9` found four small gaps, implemented in `web/src/components/dashboard/today-experience.tsx` with contract coverage in `today-command-board-contract.test.ts`: queue filter buttons now carry per-source counts from the unfiltered loaded queue (chip taxonomy follows the live sources, not the frame fixture's Money/Estimates/Projects labels — estimates stay normal progression in Continue Working, not exceptions); the Queue summary panel now states the total waiting count ("N things actually waiting on you"); the Needs You subtitle states the passive-activity exclusion ("Passive activity stays out of this queue"); and the Today Athena composer uses the frame's scope-entry copy ("Give Athena a rough scope…", the same per-route placeholder pattern the job route uses). No panel reorder: the overview keeps Needs You before Today's Work per the founder-directed rhythm in `.stitch/DESIGN.md` §17 (Briefing / Operational Indicators / Needs You / Today's Work / Coming Up), which supersedes the historical rhythm frame for composition. No Money panel: financial analytics stay off Today by that same direction, enforced by the command-board contract test. Authenticated four-width staging acceptance remains owed; staging evidence is not green.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:3c19130944cc740d6232b00915b934562264d7e39c1fa953c77383bfbf6d17e8 -->

### Post-merge follow-up risks ([PR #1121](https://github.com/404TradeOS-LLC/TradeOS/pull/1121))

- **Hosted verification is unconfirmed for the final revision.** The [run cited in the PR description](https://github.com/404TradeOS-LLC/TradeOS/actions/runs/45760744650) was reported in progress and cited alongside the earlier `bb268593` head. The [later Codex review](https://github.com/404TradeOS-LLC/TradeOS/pull/1121#issuecomment-7207606659) completed with no findings on `3ad8df8`; that review does not establish a hosted CI result. Confirm the required checks against the final PR head and retain the run links with their SHAs and conclusions. The squash commit on main is `1e882b2528c11ff1fde3505a8a9ace482edfa05f`.
- **Authenticated reset behavior still needs staging evidence.** The four responsive cases used packaged Chromium with synthetic responses, and the observed staging web candidate lacked a matching API deployment. Once an approved staging web/API pair serving the merged change is available, record both deployment revisions and exercise `/dashboard/needs-you` at 390, 768, 1024, and 1440 px in a test tenant. Record the loaded row identities before filtering, apply search, source, priority, and assignee filters to reach zero matches, and activate **All actions**. Verify all four defaults, the return of the same loaded rows, the result announcement, search focus, and visibility above the Control Dock. Include touch activation at 390 px and keyboard activation, and verify that a partial-source case still reports an unknown total with its unavailable-source indicator intact.
- **The design sample can be read as loading additional actions.** The read-only Figma master currently returns from one action to the six-action canonical sample. Once edit access is restored, align the linked desktop and mobile reset frames so the before-filter and post-reset states show the same underlying loaded records and the same total semantics.

The merged handler filters the existing authenticated snapshot and does not request or write data. The diff adds no access, tenant isolation, API contract, or migration change.


<!-- /coderabbit-ai-generated:v1 -->

## Today 2.0 implementation branch — 2026-10-26

PR #798 continues on `feat/today-2-command-center` (`EXISTING_WORK_FOUND`, Sprint ID NONE). Today, Needs You and Work share authenticated source data, operational indicators, contextual source workspaces, semantic themes and the persistent five-slot Control Dock. Previous head `fdcc63cc6c6a28d94c8642e9e821857fda729960` passed 518 frontend tests, 20 Chromium component tests and hosted PostgreSQL integration/migration rehearsal (run 40427077847). Its real Vercel Preview is READY; unauthenticated dashboard redirect to login was observed. Secure sign-in was declined, so authenticated live-data journeys remain unverified.

The current continuation adds task-status editing to the contextual workspace for existing `crm.write` roles, using the established authenticated project-task PATCH endpoint and its transactional activity record. Controls require a structured source task/project target and canonical write permission. A save is reported only after the server confirms the same record and requested status. Pending saves block duplicate submission and dialog dismissal; offline edits send no request; failures preserve the unresolved source. A successful save refreshes all operational data from source truth. The existing task PATCH now accepts optional `expectedUpdatedAt`; Today uses a guarded status-only route that requires this source revision and fails closed on older backends. The atomic update rejects stale/concurrent saves with 409 and advances revisions even within one millisecond; legacy clients can omit the guard. No rejected save records an activity event.

Real stale proposals, overdue invoices/tasks/jobs, blocked tasks, conflicts and pending approvals feed Needs You; passive drafts remain separate. Counts retain unknown/partial semantics. Distinct people are not invented crew groups. The backend addition is the optional task revision precondition; no schema, role, JWT/membership, RLS, financial or supplier policy changes. Field Task writes, unsupported visit/crew/milestone aggregation and broader Athena confirmation/execution remain acceptance gaps. Current continuation verification belongs in [Today 2.0 implementation evidence](architecture/TODAY_2_IMPLEMENTATION.md); earlier results do not certify a later head.

## Openings and dishwasher catalog gap — source branch, 2026-10-18

PR #774 on branch `feat/costbook-openings-appliance-gaps-20261018`
is retargeted to main after parent PR #773 merged as `ef983efc` (and #771). Adds three distinct
unpriced EA source recipes: flanged vinyl window for **new construction**
(CSI 08 53 13, NAHB 4000), sectional steel garage door for qualified
installation (CSI 08 36 13, NAHB 4000), and ready-connection built-in
dishwasher (CSI 11 31 00, NAHB 5000). Manufacturer reference IDs
SRC-0071–SRC-0073 resolve to JELD-WEN, Clopay and GE installation pages.

All price, labor, product choice, construction, utility, and permitting
conditions still require estimator validation. A combined 107 templates
are proposed, not merged/installed/deployed or authenticated verified
by this status entry. New research templates reuse costbook.write,
tenant mapping, review and installed Estimate snapshot behavior.

> **Correction (2026-11-23, docs lane — plan-staleness corrections):** the
> sentence above is stale. The 107 templates are merged on main: #771 (88
> research recipes, squash `15d7e0c7`, 2026-10-19), #773 (2 kitchen-gap
> recipes, squash `ef983efc`, 2026-10-23), #774 (3 openings/appliance
> recipes, squash `e17a166d`, 2026-10-23). 105 are installable; 2 remain
> install-blocked on unregistered sources SRC-0049/SRC-0050 (issue #518).
> Authenticated browser verification is still owed (issue #518 S5). This
> correction is confined to this section; parallel lanes are editing other
> sections of this file.

## Kitchen assembly gaps — merged PR #773 (2026-10-23)

PR #773 on branch `feat/costbook-kitchen-assembly-gaps-20261018` extends
merged PR #771's research catalog with two additional scoped, unpriced kitchen
recipes: wall cabinet installation by EA, and straight-run prefabricated
laminate countertop by LF. Both are NAHB finishing phase 5000 and CSI division
12; source refs `SRC-0069` and `SRC-0070` are registered. The combined
catalog has 104 candidate templates. The work preserves per-tenant installation
and Estimate Engine snapshots, and expressly blocks EA-to-LF piece conversion.

No new wall-cabinet or laminate unit price was inferred. Stone/quartz slab
fabrication, sink/cooktop cutouts, kitchen fillers, backsplash and separate
mechanical/electrical scope are not silently included. PR #773 merged as `ef983efc` after all four required checks passed on
reviewed head `97709786`. Authenticated staging mapping/install evidence
remains a separate certification gate; no deployment is certified.

## Custom Item control ergonomics — implementation pending review

The Estimate Builder's existing Custom Item form now scopes 44px text inputs
to phone/tablet widths, keeps compact 32px text inputs at desktop widths, and
uses 44px Add/select controls and a 44px Taxable label target. Field labels
align at the top; the desktop Add action aligns with the text-input control
row rather than the bottom of wrapping cost help. Shared primitives and
other Estimate entry modes are unchanged.

This implements the bounded control ergonomics from the canonical Figma
Custom Item handoff (793:11017), not the entire illustrated shell. Request
payloads, explicit blank-cost gating, validation, pending/failure retention,
and success reset/refresh remain the existing contracts. Component-browser
evidence uses production React Query, Input/Button/Label and generated
Tailwind with controlled transport; it does not certify authentication,
tenant isolation, server persistence, or deployed runtime behavior.


## Estimate mapping keyboard repair — on main

The Figma mapping handoff keyboard work is on main (branch
`fix/estimate-mapping-keyboard` no longer exists in remotes; the picker
carries the contract and the component suite covers it). PR #781 is merged as
`979198fc86edbababf57029e8d73b7ea08a26191`; its retry behavior is already on main.
The existing starter-component picker still lacked combobox Arrow/Enter/Escape
navigation. This bounded frontend repair keeps focus in the input, skips
incompatible/already-mapped options, exposes the active descendant, scrolls the
active result into view, and closes on Escape/Tab. Enter selects only an active,
currently available result; pending/debouncing/failed searches cannot select stale
rows. Pointer selection and explicit Install then Estimate Add remain separate.
No backend, auth/RLS, pricing, snapshot or mutation contract changes.

The isolated Playwright component suite passed all four cases using Chromium
153, production React and mapping logic with synthetic query/Input fixtures at
390/768/1024/1440. The same 390px case failed against the base implementation
at its first ArrowDown active-descendant assertion. Its evidence does not
certify the authenticated full application, persistence or tenant isolation.
Authenticated full-app workflow evidence remains pending.

## Estimate mapping resolve screen — dedicated install-time gate

Selecting a starter recipe in the estimate builder now opens a dedicated
"Resolve required assembly mapping" screen instead of an embedded panel. All
recipe components map on one screen through the existing
`StarterComponentMappingPicker` and compatibility assessment, with
incompatibility reasons inline. A "Before you continue" checklist surfaces
the four already-enforced checks — mapped identity, unit/kind
compatibility, active organization access, and price-snapshot persistence
on the separate Add — and the explicit actions are "Resolve Cost item
mappings" (Install, then the existing separate Add) and "Keep draft
unchanged" (close with zero mutation; Install never fires). No backend,
auth/RLS, pricing, snapshot or mutation contract changes; the install gate
conditions are unchanged, only surfaced. This is the install-time gate only;
no re-resolve flow for saved estimates is added. The handoff step/state
matrix is covered by extended component evidence (checklist states,
resolve gating, install pending/failure, keep-draft zero mutation) and a
new intercepted Playwright matrix spec for the authenticated journey,
which still needs a signed-in session and draft route to run.

## Historical assembly rematch repair — PR #772

The second pass retains 18 additional historical supplier matches, yielding
153 raw component rows and 75 assemblies with partial material rollups.
Recipe quantities are preserved; ten-square synthetic rolls, 900-SF housewrap
rolls and a derived ten-LF sill allocation use explicit price conversions.
The exact 2-inch R-10 tongue-and-groove XPS observation replaces an ambiguous
edge match. Incompatible collated/bulk nails, cap-fastener lengths, unproven
foam adhesive/sealant/felt specifications and mechanically attached NailBase
remain unmatched. NailBase attachment is documented by CertainTeed at
https://www.certainteed.com/products/commercial-roofing-products/flintlastic-sa-nailbase.
These are dated research observations, not live quotes or bid-ready prices;
the existing audit boundary still excludes known first-pass false positives.

## Costbook researched assembly activation — PR #771 (proposed, 2026-10-18)

PR #771 on branch `feat/costbook-88-assembly-activation-20261018`
expands the existing 14 reviewed installable starter recipes with all 88
static `TradeosAssembly` recipes in the same Costbook and Estimate setup
path (102 browseable templates total). The researched set is explicitly
marked research, includes preserved component quantities and research
source IDs, and is NOT preinstalled or pre-priced. 2 recipes reference
absent source registry entries (SRC-0049–SRC-0050); API/UI block their
installation until those sources are verifiably repaired. (SRC-0041–SRC-0048
were registered 2026-11-21, DEV-23 / issue #518 S1; 9 of the 11 formerly
blocked recipes are installable.) NAHB phase
filtering and strict first-unit component mapping are added. Existing
tenant ownership, `costbook.write`, transaction-scoped assembly installs,
Cost Item lookup, and Estimate Engine snapshots remain unchanged.

Status: SOURCE IMPLEMENTATION UNDER REVIEW. Hosted checks are required;
authenticated staging/production execution is not certified. do not describe the 77 source-complete research
templates as price-ready without local mapping and estimator review.

## Items cost columns checkpoint — 2026-10-17 UTC

Reconciled main `41a62cea99c7bc91eda45d805e4b0363b8906132`: #760 progressive entry is merged as `17c339cf`, production READY `dpl_3FnbfxKB3J1NhRS62ixSme7CLBNL`; #761 explicit line-edit cost is merged as `41a62cea`, production READY `dpl_12gVocD7WKCA9vwgSp89YKc4apwi`. These are exact-source deployments, not authenticated workflow certification. Older pending/blocked statements below are historical.

Branch `feat/estimate-items-cost-columns-20261017` reconciles canonical Desktop Items `378:441` (Estimates page `4:10`, high-fidelity context/screenshot inspected). Existing saved items lacked quantity/unit-cost/line-cost columns and visible editor labels. Shared desktop column tracks now align actual saved values; mobile keeps the compact quantity × unit-cost summary and 44px edit actions. Six editor fields have visible, associated labels. Internal costs are explicitly distinguished from customer pricing; saved lineCost is rendered directly, never recomputed. Existing PATCH, draft/permission gates, validation, pricing and snapshots are unchanged.

The missing-header regression failed on the base; all 16 isolated layout/edit/entry/stage browser cases now pass across 390/768/1024/1440. Headers align with cells, cost text matches the response, labels/keyboard Cancel work, mobile targets fit and no horizontal overflow occurs. Every mutation is intercepted; synthetic reads are clearly labeled. Desktop 1440/1024 and mobile 390 renders inspected. Local Web 506/506, lint/build, governance 151/151, docs 40/40, ownership/preflight and Playwright discovery pass. Current branch is unmerged/undeployed pending exact-head hosted checks/review. Authenticated nonproduction persistence and tenant denial remain unverified.

## Estimate line-edit cost presence — 2026-10-17 UTC

Items entry #760 is merged as `17c339cf`, web production source READY at `dpl_3FnbfxKB3J1NhRS62ixSme7CLBNL`. The next bounded edit-cost branch repairs the same unknown-to-zero defect in `EditableLineItem`: clearing Unit cost kept Save enabled and the handler coerced the empty string to zero. Save and the handler now require explicit input, the required field explains intentional zero, and rejected edits announce an alert while retaining entered values. Numeric zero remains allowed by the existing backend contract. No backend financial, authorization or snapshot rule changes.

A 390px regression failed before the repair; all 12 isolated edit/entry/stage browser cases then passed across 390/768/1024/1440. All mutation requests were intercepted, so this proves frontend validation/recovery only. The new branch's checks/merge/deployment remain separate from #760's delivered source and from authenticated nonproduction certification.


## Estimate Items progressive entry — 2026-10-17 UTC

Main `f9a93dc4` includes responsive stages (#755), single-stage finalization recovery focus (#758) and updated persisted-price evidence instrumentation (#756/#757); #751 is closed without merge. The bounded Items branch `fix/estimate-items-progressive-entry-20261017` reconciles canonical Desktop Items `378:441`: saved lines remain central while Add assembly, Costbook and Custom item open the existing entry controls inline. Catalog entry filters source kinds and fetches only the selected source with a distinct cache key and explicit loading state; starter mapping, resolved unit-cost review and explicit Add remain authoritative. Draft fields and same-source selection survive closing/reopening; changing catalog kind clears its prior selection. Only active Items owns the search shortcut; opening a form focuses its first field.

A browser reproduction also confirmed an existing blank custom Unit cost became a numeric zero request. The form now requires an explicit cost before Add and guards the same input in its handler; intentionally entered 0 remains valid. No new Estimate write, pricing calculation, source trust or backend permission contract. New isolated browser coverage intercepts all mutations and uses explicit synthetic catalog reads, proving frontend interaction rather than backend persistence. Current branch delivery and verification are tracked by the handoff/PR; previous merged source delivery must not imply this branch is deployed. Authenticated nonproduction workflow and data-plane isolation remain unverified.


## Proposal failure input retention — 2026-10-16

The existing proposal creation form lost uncontrolled edits when its server action returned validation/API errors: React treated the returned error state as a fulfilled action and reset the fields. A real incomplete-payment-row reproduction restored the initial company/scope and erased the entered milestone. The form now cancels that native reset; successful creation still follows the existing redirect. Failed attempts retain all fields/checkboxes and focus an alert followed by the retry submit in keyboard order. No server action, validation, financial or authorization behavior changes.

Four executed local browser cases at 390/768/1024/1440 submit the real server action's payment validation twice and verify all edits survive. Explicit synthetic form props only; no backend creation call or authenticated persistence claim. Selected-price #752 is merged at `3811e583`, production source READY. Separate estimate recovery #751 has green technical gates but its normal merge was rejected by GitHub because CodeRabbit's stale CHANGES_REQUESTED review remains; re-review is externally rate-limited.


## Selected Estimate price in proposal review — 2026-10-16

The existing proposal-new form previously displayed the project's intake price range even when a finalized Estimate was selected. The backend instead snapshots that Estimate's saved total as the new proposal's fixed price. The focused frontend continuation now displays the selected Estimate total, preserves cents, announces changes and identifies the pricing basis; intake-only selection is labeled Intake range and does not imply a fixed price. The existing server action and backend financial/lifecycle/authorization rules are unchanged.

A read-only browser matrix passed at 390/768/1024/1440 with explicitly synthetic local props, two different saved totals, selection changes, submitted form identity and no write requests. The temporary route/config is removed. Authenticated proposal creation, persistence and production functionality remain unverified; CI/merge/deployment belong to the focused PR.


## Focused Estimate proposal handoff evidence selector — 2026-10-16

After responsive stage PR #755 merged, the finalized Estimate page has both header Create proposal navigation and Review-stage Review proposal draft; the existing Beta Evidence union locator can match both. The bounded branch `test/beta-estimate-proposal-review-link-20261016` selects the existing exact Review-stage handoff instead. Only the non-production evidence runner, its source-contract test, and owner docs change. This does not create a Proposal, alter backend totals, bypass financial authorization, or constitute a passing authenticated certification run.


## Estimate finalization recovery focus — bounded frontend slice (2026-10-16)

The responsive Estimate Workspace merged in #755, with one Review stage at all breakpoints and a distinct finalized-to-proposal handoff. The earlier independent PR #751 was closed without merge; its focusable recovery UI is **not** in main. The branch `fix/estimate-finalization-error-focus-20261016` ports only the still-needed accessibility behavior onto that current shared Review stage: on actual finalize mutation failure, the visible error notice gains focus and scrolls above fixed mobile controls; keyboard focus then proceeds to Retry. Failed writes keep the saved draft; a successful finalize remains server-acknowledged before the Proposal link appears.

No API mutation, customer delivery, financial computation, Costbook source, role/tenant/RLS, database, or production config changes. Source assertions are distinct from authenticated failed-server browser verification. PR CI/review and deployment remain separate.


## Estimate → Proposal authenticated evidence hardening — proposed 2026-10-16

The isolated branch `test/estimate-proposal-evidence-parity-20261016` repairs the canonical Beta Evidence runner for the actual focused-stage Estimate workspace: it explicitly navigates Items / Price / Review, including returning from the s053 Athena assistant page. It refuses silently skipping a missing mobile navigator and verifies `aria-current="step"` before interacting. The browser test now checks authenticated persisted Estimate line costs and subtotal, saved ready state/total, and persisted Proposal `estimateId`/`finalPrice` equality after separate explicit Create. The existing non-production host/data-plane guards, synthetic run identities, tenant denial, four viewport screenshots, source-keyed fixed-price mathematics and credential-artifact scanning are unchanged. No production data mutation or auth mechanism changes.

This work only enhances the certification *test path*. Its source tests are not real authenticated evidence. PR #751 remains review-blocked, #755 owns the responsive builder UI, and true runtime certification requires an approved full Beta Evidence run with retained sanitized artifacts and backend isolation proof. No S053 or release readiness status is upgraded on source evidence.


## Responsive Estimate stages — 2026-10-16 implementation

Mobile navigation #754 merged as `9769dacf`; exact-source production deployment `dpl_CEbaBSEUmbp45yjcwbLCRA8sZdKZ` is READY. The active `feat/estimate-responsive-stages-20261016` branch closes the demonstrated desktop composition gap against canonical Figma `378:440–443`: one Scope → Items → Price → Review flow at every width, workspace beside a dark contextual Athena rail at lg and above, inline desktop progression/finalization, and existing mobile actions above the dock. Existing Project scope, Costbook selection, line edit/delete, pricing and finalize APIs remain authoritative. The old duplicate desktop controls are removed.

Inactive forms stay mounted and hidden so unfinished item/pricing inputs survive stage changes and resizing. Only active Items owns its search shortcut. Failed dirty-scope saves retain text and block progression; saved totals stay distinct from unsaved pricing input and Athena suggestions. No persisted clarification, price-verification gate, public send action, or financial rule is invented. Full visual parity and authenticated persistence/tenant proof remain incomplete. Exact checks and current PR delivery are recorded in the session handoff and implementation ledger.


## Universal Create access — proposed 2026-10-13

The mobile Create sheet now derives its write entry points from the backend-authenticated current role. CRM and billing entries reuse the shared permission contract; Job/Schedule use the normalized manager roles accepted by JobsService. Technician/viewer and unknown roles do not receive write entry links. Advisory Ask Athena retains its independent existing capability gate. The shell reads role and Athena capability concurrently with bounded requests, and missing role confirmation leaves write entries unavailable with retry guidance. Dock geometry, sheet focus/scroll/close behavior, destinations and backend authorization remain unchanged. Role predicate tests are evidence for presentation gating; rendered role/viewport and live tenant/API verification remain open.



## Price → Review → Copperline handoff — frontend parity slice 2026-10-15 (PR pending)

The current Estimate Workspace remains a four-stage mobile experience and a continuous desktop workbench. The bounded `fix/estimate-price-review-copperline-handoff-20261015` UI branch adds a read-only direct-cost breakdown from the persisted EstimateLineItem `lineCost` values grouped by recorded type, distinctly labeled internal and excluding overhead/markup/tax. The saved Estimate `totalPrice`, not this grouping, remains the only shown customer total. The Review stage labels individual line costs internal, explicitly states that Finalize does not send to customers, and shows inline failed-finalization detail with a retry using the existing `POST /estimates/:id/finalize` mutation; the saved draft stays available on failure. After backend status becomes non-draft, the contractor moves to the existing proposal draft form, which already surfaces creation errors and requires explicit Create.

Canonical Figma frames 432:26604 (desktop Price), 432:26746 (warnings), 432:27891 (mobile Price), 432:27999 (mobile Review), and Copperline 425:45123 / 425:46807 were reconciled in place. Mockup prices/dates remain examples. Public customer proposal acceptance is still **TARGET only**, not implemented by this slice. No proposal acceptance, backend pricing/repricing, tenant/RLS, schema, tax computation, or contract/payment mutation is introduced. Browser/hosted lifecycle certification and real provider-price trust remain separate evidence gates.

## Estimate scope, direct-cost transparency and recovery — implementation 2026-10-16

The follow-up `fix/estimate-desktop-scope-recovery-20261016` lane, based on merged Price/Review PR #748, exposes one shared scope editor at desktop and mobile widths, using the existing Project PATCH contract. Save acknowledgment records the submitted scope snapshot; pending saves disable editing, failures retain input, and mobile stage progression still awaits successful saving. This is capability-constrained parity with Figma Scope `432:25161`, not a new estimator or full desktop stage redesign.

Price now groups persisted line-cost snapshots by actual cost type, with cent-safe display aggregation and unavailable values kept distinct from zero. Review explicitly labels internal costs and margin, preserves the backend-finalize-before-proposal boundary, and offers retry after failed finalization. Delete failures expose a shared refresh/reconciliation action instead of silently disappearing. Existing Estimate Engine, authenticated proxy, tenant/RLS, pricing approval, supplier and proposal contracts remain unchanged. Local checks and hosted delivery evidence are recorded in `docs/design/FIGMA_IMPLEMENTATION_LEDGER.md`; browser parity and production behavior are not inferred from builds.


## ABC catalog no-refetch product disclosure — 2026-10-15 pending CI

Production's catalog route now returns ABC sandbox products, but its default 25-product page can spend seconds waiting for the upstream provider (one observed page took ~29 seconds), and some concurrent request-scoped auth sessions fail with Prisma connection pool timeout (connection limit 1, timeout 10s). This supersedes PR #745's product-card navigation: that previous approach made a second catalog request for its details screen. This could hit the same connection bottleneck and did not establish a reliable production click-through.

This bounded frontend follow-up replaces the catalog's whole-card navigation with native `<details>/<summary>` disclosure inside the **already authenticated and loaded** provider listing. Selecting a product requires **zero additional HTTP calls**, database sessions or ABC OAuth activity. It displays only provider-listed item number, manufacturer, family, ID, unit options, color, finish, available variations and provider-supplied warnings; absent attributes are explicitly "Not supplied." The UI makes it clear these are catalog listing attributes, not deeper Get Item verification, branch stock, customer-authorized prices or approved Materials. The former standalone product-detail route remains for direct URLs but is not an advertised navigation path until item-level authorization is proven.

This does **not** repair the separate Prisma pool exhaustion on page loads or grant ABC Get Item / customer-specific pricing access. Those are independently tracked follow-ups and must not be hidden by UI verification. No catalog replication/cache is introduced under ABC's terms. Required GitHub checks and real hosted signed-in browser proof are pending; keep #735 open.




## Reviewed Costbook insertion in Estimate Items — proposed 2026-10-15

The bounded branch `fix/estimate-picker-reviewed-add-20261015` changes the existing desktop/mobile Estimate Items picker, not the Estimate Engine or supplier pricing authority. Search keyboard Enter now selects a Costbook item/assembly for review instead of inserting a highlighted result. A selected tenant Cost Item uses the existing read-only `/costbook/cost-items/:id/unit-cost` endpoint for its current stored-cost preview; installed assemblies retain the existing current-unit-cost/recipe preview. Estimate Add is enabled only for an explicitly selected installed source with a finite nonnegative resolved preview, positive quantity, and no pending mutation or preview refresh. A mapped starter assembly cannot install until its read-only cost preview resolves; installation and Estimate Add remain separate explicit actions. Failed/unknown previews do not silently use zero or write Estimate lines. The backend remains the authority for cost snapshots at line creation, so after adding contractors should review the persisted line before finalizing.

Only UI source and focused regression tests are modified; no new pricing data, supplier quote trust, schema/migration, RLS, authorization, tenant scope or proposal mutation is introduced. This is source-level implementation proposed for CI and review, not an authenticated browser or production certification.
## Public portal access design parity — proposed 2026-10-14

The bounded `feat/portal-access-figma-parity-20261014` frontend branch aligns the customer magic-link confirmation and generic denial presentation with canonical Figma frames 205:34, 205:35, 651:3762, and 651:3845. A reusable customer-only public shell provides consistent branding and responsive card layout. The confirm route still reads only the HttpOnly pending cookie, denies malformed tokens, and submits only an explicit POST to the existing same-origin redemption endpoint. The access-error page remains non-enumerating and exposes no unsupported invitation/retry action.

This is frontend presentation and source-regression coverage only. No backend, portal session, customer identity, tenant/RLS, contract signing, proposal decision, payment, or token-handling behavior changes. Hosted CI, authenticated portal browser evidence, accessibility checks and production deployment remain unverified until collected. This branch is not an S059 certification or release-readiness claim.

## Entry control geometry — proposed 2026-10-13

The same Entry parity lane now restores the existing official wordmark to the canonical mobile brand slot, aligns mobile tagline/drawing placement with default frame `547:2218`, and removes an unreferenced underline. Existing static assets are reused without editing bytes. This is code-backed parity work; screenshot/asset comparison remains unverified. BrowserAct CLI's daemon failed to initialize, and the available cloud browser cannot reach this workspace's localhost server.

The canonical mobile Entry response frame `548:2780` specifies 48px credential inputs/sign-in action and a 44px recovery target. The login page now overrides shared Input/Button default heights at its own callsites and announces pending submission through `aria-busy`. Password reveal inherits the larger field's geometry. Existing auth action, navigation, assets and shared default sizes remain intact. Rendered viewport/keyboard evidence is still required; local Chromium downloads return invalid archives. This is control-geometry parity only, not full Entry/boot certification.

## Contextual Athena scope freshness — proposed 2026-10-13

The estimate context panel now binds advisory suggestions to the project, estimate and normalized scope actually sent for review. Editing the scope or changing record context marks the result stale, announces the required refresh and disables Add. A late response cannot make suggestions current for a later edit. Loading/error states disable applying previous results, and suggestion writes/reviews are serialized in the UI. The existing authenticated line-item API, source keys, reviewed quantities, pricing resolution and explicit Add contract remain unchanged. Predicate tests verify scope/record freshness; runtime browser and real API evidence remain separate. No one-question clarification capability or full Figma parity is claimed.


## ABC live sandbox evidence and safe failed-line diagnostics — 2026-10-13

The live Vercel backend confirms a successful user-present ABC OAuth
callback, followed by a successful authenticated Search Accounts request
and two selected-account pricing requests returning HTTP 200 at the HTTP
boundary. The Settings test for supplier SKU `654210` shows provider
line status `Error`, with no eligible positive-priced line/UOM.
Therefore account authorization is proven at the HTTP workflow level,
but **a valid ABC sandbox priced SKU is not yet proven**.

The next scoped feature allows the browser to show only a short,
privacy-screened `status.message` from a matching failed ABC Price Items
line, reusing the older probe's screening. Unsafe/missing text stays
unavailable, and no Material updates or account preferences are saved.
Real ABC Production entitlement remains dependent on provider approval.


## ABC aggregator unattended-pricing protection — implemented in PR #723

ABC's Third-Party Aggregator user-presence requirements are enforced in the
background supplier feed: a scheduler identity or stored Vault grant is not
user presence. Unattended ABC pricing fails closed before any provider
request. The default ABC UUID match rejects immediately, and a second
check blocks an ABC-tagged supplier from generic HTTPS transport when the
configured ABC supplier UUID is missing or stale. Other suppliers continue
through the reviewed supplier feed path. Owner/admin user-clicked sandbox
account discovery and selected-account read-only quotes remain available.
This does **not** establish a live eligible ABC price, production API
entitlement, or permission
to conduct multi-supplier price comparisons using ABC-derived prices.
The operator evidence/demo plan lives in
`docs/operations/ABC_SUPPLY_AGGREGATOR_PRODUCTION_DEMO.md`.

## ABC sandbox OAuth reauthorization — 2026-10-11

The stored ABC refresh token is gone (0 saved tokens in Vault), and ABC
requires user-present authorization for third-party customer-specific
pricing, so the connection cannot be restored by retrying the old token.
A new user-present reauthorization flow is implemented but not yet
exercised end to end: owner/admin `POST
/api/v1/supplier-integrations/abc/oauth/authorize` returns the ABC
sandbox authorize URL (PKCE S256, `pricing.read offline_access account.read`,
10-minute single-use state bound to the initiating tenant session), and
the unauthenticated `GET
/api/v1/supplier-integrations/abc/oauth/callback` consumes the state
exactly once, exchanges the code server-side, and persists the refresh
token through the existing Vault path. The env bootstrap refresh token
is now recovery-only; the durable Vault credential is authoritative and
pricing fails closed when no token exists. The callback URI must still
be registered in the ABC Developer Portal before the flow can run, and
the daily cron must not consume user-context pricing tokens until ABC
confirms unattended customer-specific pricing in writing.

Fix 2026-10-11: the authorize endpoint 500'd in production because the
TTL parameter reached Postgres as bigint while
`tradeos_private.create_abc_oauth_state` takes integer (42883); the call
site now casts it explicitly. No API or flow change.

Status 2026-10-12: the flow has now been exercised end to end three
times (user + automated browser, two clients) and fails deterministically
at the callback: ABC sandbox sign-in succeeds and redirects back, but
Settings lands on `?abc_oauth=error`. The callback now reports the
failing stage via `?abc_oauth_step=request|state|exchange|persist` so
the next attempt identifies whether the failure is in state validation,
the ABC code exchange, or token persistence.

Callback persistence repair proposed 2026-10-12: production runtime logs on
`0119f731` identified `abc_oauth_step=persist` failing with Prisma's
connection pool timeout (10 seconds, limit 1). The callback wrapped Vault
persistence in a tenant-scoped transaction while the rotation-oriented helper
opened another transaction. The focused fix gives the authorization callback
an owner/admin-guarded in-session Vault write, while retaining independent
commits for provider refresh-token rotation. This patch alone is not proof of
an authorized sandbox quote, a stored token, or a production deployment.

Provider refresh-token rotation hardening proposed 2026-10-12: the rotation
helper previously acquired a nested transaction from the request's one-
connection Prisma pool, risking the same timeout as the OAuth callback.
A lazily initialized independent Prisma client now commits provider rotations
through a separate restricted tenant-RLS session before pricing continues.
Focused tests assert Vault write argument order/SQL and a PostgreSQL test
models a held request connection with an independent rotation transaction.
Cross-instance concurrent refresh serialization and live ABC validation are
separate unverified gates, and this PR is not yet deployed.

## ABC selected-account sandbox quote — proposed 2026-10-12

The next reviewed slice adds a user-initiated, **read-only** selected-account
price probe. Its API re-fetches the ABC sandbox authorized Ship-To/branch
relationship on every request and uses the same Vault-backed user grant to
request one strictly allowlisted sample item with quantity 1. Quotes require
one matched `OK` line, a positive USD price and provider stocking unit.
It does not save account preferences, approve a Material price, insert
observations or validate the provider unit against TradeOS Material mapping.
The optional ABC documentation sample SKU is not proof that a given sandbox
account can price it. No user-authorized live account/price evidence was
available during this implementation; completion of that real-world test
requires a fresh founder browser authorization and the sandbox response.
Production API activation requires ABC Third-Party Aggregator approval (#719).

## ABC sandbox Settings account selector — proposed 2026-10-12

Following the merged read-only Ship-To discovery API, the next proposed web
slice adds owner/admin Settings account and branch selection. The screen
fetches accounts from the authenticated same-origin proxy and shows only
branches linked to the selected Ship-To. Handles empty responses, safe 409
reauthorization guidance and generic errors. Selection is **ephemeral and
read-only**, with no preference storage or pricing probe routing changes.
Actual live account discovery and priced item/UOM remain unverified; ABC
production access still requires Third-Party Aggregator approval.

## ABC sandbox Ship-To discovery API — 2026-10-12

After merging PR #718, the bounded sandbox account discovery client is ready.
The scoped next slice exposes `GET /api/v1/supplier-integrations/abc/accounts`
under an existing authenticated, tenant-RLS, owner/admin `costbook.manage`
gate. It resolves only the tenant's configured ABC Supplier, loads its durable
Vault refresh token, and performs bounded, read-only `account.read` Search
Accounts with a 15-second deadline. Unknown or old pricing-only grants get a
sanitized reauthorization status; no provider response body, token, Material
or price updates are returned/written. This is **not** evidence of a live
sandbox account discovery, a user account picker, successful priced SKU or
ABC production approval. The selector, chosen-account price request, and
aggregator production compliance are later governed steps.

## ABC sandbox connection probe — 2026-10-09

The existing cron/Price Items integration still cannot contact ABC
with zero SKU-linked active Materials. A new authenticated,
owner/admin-only `POST /api/v1/supplier-integrations/abc/price-probe`
and Settings → Costbook button permit **one server-allowlisted** reviewed supplier SKU
(`ABC-654210`) to be quoted directly, even after verified Material activation, against the sandbox **without**
creating any Material or price-update proposal. Both paths share
the existing durable Vault token-rotation helper; no production ABC
token or provider quote has been verified merely by adding this code.
The response does not certify stock UOM. The governed approval and
existing Estimate snapshots remain unchanged.

Update 2026-10-12: ABC probe provider status visibility is limited to a
matching failed line with a short, safe plain-language explanation. Bare
domains, URLs, embedded account digits, ship-to identifiers, UUID-shaped IDs,
markup and credential-like text are rejected; absent/unsafe messages result
in a generic Settings fallback. A successful quote or other raw status message
is not disclosed through `providerStatusMessage`. No Material, price,
approval, OAuth or account-selection behavior changes.

Separate production-access gate: ABC's official Third-Party Aggregator track
requires a production application request and integration review demonstration
before real customer accounts/pricing can be used. The TradeOS adapter still
hardcodes sandbox endpoints. Before enabling production API access, validate
the required user-present pricing model and ABC restrictions against
competitive price comparison; existing scheduled supplier sync is not a
certification of terms compliance. See
https://apidocs.abcsupply.com/third-party-aggregator-integration-track/ and
https://apidocs.abcsupply.com/getting-started/.


## Audit hardening bundle — 2027-01-01 (SEC-3/SEC-4/OPS-3/FLOW-2)

ChatGPT-audit P2 fixes (PR #1832): the 48 MB supplier-evidence import parser runs only after authentication + `costbook.manage` (global parser skips the import path); migration `20270101050000_revoke_public_execute_secdef_helpers` (manifest 138) revokes PUBLIC/`anon`/`authenticated` EXECUTE on the eight public SECURITY DEFINER helpers, granting only `tradeos_app` (staging application post-merge under standing governance; production remains Billy's gate); material extraction reserves Athena spend atomically before the Gemini call and settles after (same ledger path as chat); transient field-note flush failures retry instead of parking, and a failed assignment read no longer overwrites the cached field day. Signed-in staging proof owed in the proof sitting.

## Authenticated supplier-workflow IDs — 2026-10-09

TradeOS Settings → Costbook exposes the existing protected 47802 supplier-evidence
workflow's organization UUID and **application** user UUID to signed-in owners/admins.
The Settings API returns `currentUserId` from the verified backend authentication
context; the UI verifies that this actor belongs to exactly one active owner/admin
entry in the same tenant-scoped membership list before showing individual Copy
controls. Email, membership UUID, Supabase auth subject, and Supabase project ID
are never substituted. The panel fails closed for missing or ambiguous identities,
and the underlying GitHub workflow still requires its production confirmation,
restricted database role, and owner/admin RLS permissions. This UI does not seed
observations, grant roles, or certify live ABC pricing.


## ABC sandbox stocking UOM gate — proposed 2026-10-10

The ABC Price Items response carries `lines[].uom` for eligible priced lines.
The new adapter preserves the provider-sourced unit and shows it in Settings.
The supplier feed refuses to enqueue a proposed Material price unless the
response unit matches the tenant Material unit of measure. Unknown or
mismatched units fail closed without price conversion. This does not reauthorize
OAuth, create a Material or approve supplier price updates.

## Supplier feed serverless activation — 2026-10-07

The backend now has a Vercel-native supplier-price cron boundary at `GET /api/cron/supplier-price-sync`, scheduled daily by `app/vercel.json`. It is protected by `CRON_SECRET` plus a bounded IP rate limit, consumes only explicit `SUPPLIER_PRICE_SYNC_JOBS` targets, and reuses the existing membership-derived background database session and review-first supplier pricing flow.

ABC Supply serverless scheduling is hardened for OAuth refresh-token rotation. The environment refresh token is bootstrap/recovery configuration; the current rotated token is read from and persisted to Supabase Vault through private `tradeos_private` SQL wrappers. Those wrappers validate active owner/admin tenant context and the canonical `ABC_SUPPLY` supplier row. The restricted `tradeos_app` role receives execute-only access to those helpers, not direct Vault access. If a rotation cannot be persisted, pricing does not continue, preventing a Vercel cold start from losing the replacement token.


## Costbook legacy assembly match audit — implementation slice 2026-10-08

The checked-in `pricedAssemblies.ts` dataset remains historical generated evidence rather than a canonical pricing source. A new bounded audit registry identifies high-confidence false positives only when the assembly requirement and supplier product contradict on an identity-defining nominal dimension, product type, or material/use specification. The first pass covers more than twenty concrete rows including 2x10 joists matched to 2x4 lumber, 2x8 deck joists matched to 5/4 decking, roller sleeves matched to firebrick, helical-pile extensions matched to concrete brick, and interior finish paint matched to exterior paint.

`AUDIT_FILTERED_LEGACY_PRICED_ASSEMBLY_COMPONENTS` is a non-mutating filtered view for review/analysis. The raw legacy array is preserved for provenance, and the audit does not invent substitute products, modify Costbook records, change assembly recipes, mutate Estimate snapshots, or write production data. Existing precomputed assembly rollups remain historical and are not promoted to current governed pricing by this slice.


## Costbook cross-supplier canonicalization — implementation slice 2026-10-06

Supplier/workbook canonical-key strings are no longer treated as sufficient evidence for cross-supplier equality. The bounded Costbook slice introduces a TradeOS-owned SPF precut-stud crosswalk, normalizes recognized supplier aliases into stable identities, makes nominal size/length/species conflicts hard exclusions, and allows multi-supplier comparison only after a governed identity is established. Legacy exact-key price lookups remain compatible only when their eligible evidence belongs to one supplier; a shared ungoverned key fails closed rather than becoming an accidental cross-supplier join. Supplier-evidence imports may establish a canonical link when the product is first created, but subsequent imports never overwrite the stored link; manager review remains the explicit mutation path.

The known generated assembly mismatch that priced a 92-5/8 in. 2x4 stud component from a 104-5/8 in. Niehaus product has been removed; the component remains unpriced rather than accepting a dimensionally different substitute or inventing a unit conversion. Governed comparisons also fail closed when candidate observations use incompatible comparison units. The slice adds no schema/migration, RLS/auth/permission change, Material price mutation, or Estimate repricing path. Exact-head verification passed on `ef7e7f5345051720e975e9e974d422e6a5c00dde`, including App unit/typecheck/build/integration, Costbook provenance + supplier-seed dry run, docs/governance, dependency review, CodeQL, branch currency, and CodeRabbit review with no unresolved threads.


## S053 certification hardening — 2026-10-04

Finalized estimates keep contextual Athena review readable but no longer render the **Add to estimate** mutation control; the authoritative Estimate Engine already rejects line-item writes once an estimate leaves draft. S053 browser evidence also removes any run-created Athena lines in a best-effort `finally` cleanup when post-apply assertions or reload checks fail, preventing a failed viewport from contaminating later evidence or canonical pricing assertions. These are bounded certification repairs; they do not change estimate lifecycle, pricing, auth, tenant/RLS, or the separate TARGET clarification contract.

## Today real exception queue expansion — 2026-10-04

The canonical **Needs You** section now consumes two additional existing, persisted exception sources without turning normal progression into attention work. Organization-scoped incomplete Project Tasks are loaded through the existing `GET /api/v1/projects/tasks` contract and only persisted `status=blocked` rows enter Needs You. Manager-capable dashboard sessions also use the existing `GET /api/v1/schedule/conflicts` preview over the current organization week; each returned technician overlap links to the canonical Schedule workspace for resolution. Technician/non-manager sessions do not call the manager-only conflict preview.

These sources degrade independently. If stale Proposal, overdue Invoice, blocked-task, or schedule-conflict truth is unavailable, the Today header reports the Needs You count as unavailable rather than substituting zero. The queue still excludes ordinary draft estimates, normal sent proposals, not-yet-due invoices, and other passive workflow events.

No pricing-verification or material-unavailable row is synthesized by this slice. Current persisted Estimate lines retain source IDs and price snapshots but do not expose a company-wide persisted freshness/provenance exception contract sufficient to support those rows truthfully. That remains a separate domain/API requirement rather than a UI guess.

## Contractor lifecycle advisory-lock repair — 2026-10-04

The full synthetic contractor walkthrough exposed a real job-creation failure: PostgreSQL `pg_advisory_xact_lock()` returns `void`, and the affected Prisma `$queryRaw` calls attempted to deserialize that result. Job-number generation, technician schedule serialization, and structured AI Estimate Assist apply now execute those existing transaction-scoped locks with `$executeRaw`, matching the repository's established advisory-lock pattern. The repair changes no lifecycle, route, schema, RLS, permission, pricing, or AI review boundary.

## S067 scheduling and Site Visit continuity — implementation slice

The bounded S067 frontend slice reuses the existing conflict-aware Job schedule
and the existing optional `SiteVisit.jobId` persistence contract. Managers can
open **Capture site visit** from scheduled Job context in Dispatch or the
Project workspace. The intake route validates the requested Job against the
Project's loaded, unarchived Jobs before rendering linked context; missing,
archived, wrong-Project, or otherwise unavailable Job ids fall back truthfully
to Project-only Site Visit capture. Finishing a linked visit forwards `jobId`
through the existing Project Site Visit endpoint, preserves the Job context
after redirect, and revalidates Project, Today, Dispatch, and Field surfaces.

The Site Visit workspace continues to work without any Job query parameter.
Technicians remain read-only for CRM/Site Visit writes; the new capture links
use the existing owner/admin/dispatcher write-role boundary. Project Site Visit
history now distinguishes linked Jobs from Project-only visits without creating
another calendar or visit model.

This slice changes no Job schedule/reschedule/conflict implementation, backend
route, lifecycle state, schema/migration, role/permission, auth/RBAC/RLS policy,
GPS/route behavior, notification system, or external-calendar integration.
Repository verification and retained responsive/permission/tenant-negative/
refresh evidence remain required before S067 can be called complete, and S056
remains its separate release-certification prerequisite.

## Customer → Project canonical continuity — 2026-10-04

The Customer-originated Project creation path now matches the canonical S052 interaction without changing the underlying data model. `/projects/new?customerId=...` resolves the existing organization-scoped Customer record, presents its active saved ServiceAddress rows, and copies the selected formatted address into the existing `Project.siteAddress` string only. The form explicitly states that no Project→ServiceAddress relationship is created. Customer identity is preserved through a hidden server-owned form value after the scoped read rather than asking the contractor to reselect the same CRM record.

Customer-context creation offers **Create project** and **Create & start estimate**. Normal creation now opens the newly created `/projects/:id` workspace immediately so persisted Customer/address/scope continuity is visible after refresh; the estimate action reuses the existing `intent=estimate` path and existing Estimate create API. Context-free Project creation and the existing Job intent remain intact. No backend route, schema, migration, auth/RBAC/RLS, Customer merge, Lead model, or ServiceAddress ownership behavior changes in this slice.

# Current State

# Current State

# Current State

## Canonical entry experience parity — 2026-10-04

The authenticated-login entry surface now matches the canonical TradeOS Figma entry composition without changing authentication behavior. `web/src/app/login/page.tsx` preserves the existing `loginAction`, recovery link, account-creation link, browser autocomplete, and fail-closed error presentation while replacing the generic centered Card with the approved responsive graphite/copper identity surface and direct sign-in workspace. The canonical TradeOS identity and construction-line artwork are exported as static SVG assets under `web/public/`; mobile, tablet, and desktop use their matching Figma variants. Password visibility is an explicit accessible local control only and does not alter credential submission or persistence.

This is a presentation-only frontend slice. It adds no auth/session/Supabase/RBAC/RLS/onboarding behavior, no alternate redirect path, and no new product capability. Focused source-contract coverage pins the canonical copy, responsive artwork variants, existing auth action, recovery/account links, and the absence of a parallel client authentication path.

## S066 mobile field continuity — merged implementation

PR #634 merged as `50fe143a31e245718cb97d31f4595883a156d84a` after exact-head Web unit tests, lint, build/dependency audit, Docs consistency, Sprint governance, PR branch currency, Dependency review, Live documentation reconciliation, and Verify repository passed. The bounded S066 frontend slice connects the existing Project workspace to
the existing assignment-scoped Field workspace without creating another Job
surface. Technician Project views expose an **Open field job** action on the
Job rows already returned through the forced-RLS Project read, handing the
selected Job to `/field?job=<id>`. The Field route preserves that explicitly
requested Job instead of silently replacing it with the first Job in today's
assigned queue. The existing `getFieldJob` contract remains the authorization
boundary, so an unassigned, wrong-organization, or otherwise inaccessible Job
still fails closed. The web DTO now reflects the already-returned `archivedAt`
field: archived Project rows do not offer the Field handoff, and an old direct
link to an archived assigned Job renders a non-actionable error instead of
field transition controls. Repeated `job` query parameters are normalized
before trimming so malformed links do not crash server rendering.

An authorized assigned Job outside the current organization-day list can render
with truthful schedule context and an explicit outside-today notice. If the
daily list fails but the explicitly opened assigned Job still loads, the
workspace degrades locally and discloses that the list is unavailable rather
than discarding the usable Job context.

This changes no Job lifecycle transition, backend route, schema, permission,
RBAC/RLS policy, invoice handoff, or field persistence capability. Existing
photo/issue/change-order/offline/inventory/messaging/timekeeping exclusions
remain in force. Retained authenticated 390/768 responsive, assignment/tenant-negative, failure,
and refresh evidence remains required before S066 can be called complete or
release-certified.


## Desktop estimate visibility repair — 2026-10-02

The nightly gate reproduced a production draft estimate showing only its header
and totals at a desktop viewport. The mobile workflow hides at `lg`, while the
desktop editing container had no responsive display override. This repair makes
the existing desktop workspace visible at `lg`, preserving the staged mobile
flow below that breakpoint. A focused regression checks the matching visibility
boundary. CI and post-merge/deployment browser verification remain required;
this repair is not a release-certification or sprint-completion claim.

## Staging fixture authentication hardening — 2026-10-04

The former credential-free web/API staging bypass is being replaced by a backend-only synthetic fixture identity protected by a strong encrypted `TRADEOS_STAGING_FIXTURE_SECRET`. Web Preview authentication returns to the real local/Supabase session path; the public fixture marker no longer authenticates the API. The backend still requires the dedicated staging Supabase/data-plane checks, exact synthetic owner membership, and normal request-scoped RLS. The guarded staging-repair control provisions or reuses only its managed staging-branch secret, masks/exports it to the evidence job, rebuilds the exact staging SHA from Git, and verifies the secret-gated fixture against the synthetic estimate before readiness is accepted. Production remains denied.

This is a staging/evidence security repair, not a production auth bypass, tenant-model change, or S053 completion claim. S053 still requires a current-head authenticated browser matrix and tenant-isolation evidence after the repair lands and staging is re-synchronized.

## Contractor beta lint-only cleanup — 2026-10-04

The contractor beta walkthrough exposed one unused parameter in the Customer action test fixture. The test callback now omits that unused parameter so web lint remains clean; this is test-only maintenance and does not change Customer behavior, runtime code, auth, tenancy, API contracts, or product state.

## Current milestone

TradeOS is in RC1 hardening. The active posture is production readiness, lifecycle consistency, contractor-facing usability, tenant-boundary verification, and retained release evidence rather than MVP planning.

## Local-development authentication fallback — 2026-10-04

Local development can run the existing backend local-auth session contract without a configured Supabase project. Login goes directly to the backend local-auth endpoint when the public Supabase URL/key are absent; session reads and the protected-route proxy fail closed when neither a usable local session nor Supabase configuration exists; logout clears/revokes the local session and skips Supabase sign-out when Supabase is not configured. When Supabase is configured, the normal Supabase authentication path is unchanged. This is a local-development compatibility repair, not a production auth bypass or RBAC/RLS change.

## Authenticated shell and navigation

- The authenticated web shell uses a shared 404TradeOS copper token system and
  semantic warning, success, info, and destructive tokens. The light-theme
  semantic fill/foreground pairs are contrast-tested for normal-size text;
  copper remains the sole brand accent.
- Light surface tokens in `web/src/app/globals.css` carry the exact Figma
  variable values from the TradeOS — Product Design System library (master
  file `xImUa9CYUjx3Cb3zTrkfnY`, sampled 2026-11-22): `--background`
  `#f7f5f1`, `--foreground` `#222426`, `--card`/`--popover` `#fffdf9`,
  `--muted` `#f0eeea`, `--muted-foreground` `#696965`, `--border`/`--input`
  `#dbd6cd`, `--accent` `#eee7df`, `--accent-foreground` `#94542f`. The
  previous oklch round numbers rendered slightly different colors (for
  example `--accent-foreground` `#8a5620` and warm-hue `--foreground`
  `#241e18`). Dark-mode Figma values and the secondary, sidebar,
  destructive, ring, and chart tokens were not sampled in that pass and are
  unchanged.
- The responsive navigation includes the 404TradeOS Control Dock with Today,
  Dispatch, Create, Work, and More actions. The More sheet preserves the
  existing routes and permissions, traps keyboard focus, restores focus on
  close, and coordinates body-scroll locking with the global command palette.
- The Dispatch attention badge is advisory and loads after the authenticated
  shell renders through the same-origin client API, aborts on unmount, and
  propagates cancellation through the proxy; the Dispatch workspace remains
  the source of truth when the advisory lookup fails.
- Status badges use solid semantic fills with their paired foreground tokens
  so warning, success, info, and destructive labels remain contrast-safe in
  both themes.
- Route-level loading states expose concise status announcements while keeping
  visual skeletons decorative. Document skeleton grid ratios normalize
  Tailwind-encoded underscores for valid CSS at the wide-screen breakpoint.
  Every loading.tsx in the app now carries this pattern (`role="status"
  aria-live="polite" aria-busy="true"` plus an sr-only label), not just the
  document-detail skeletons.
- A personal, per-browser Light/System/Dark theme toggle lives in the nav
  (desktop header and the mobile More sheet); it is stored in localStorage,
  not organization settings, applies before first paint via a blocking script
  in the root layout to avoid a flash of the wrong theme, and live-updates
  when "System" tracks an OS scheme change. The `.dark` token set existed
  beforehand but was never applied anywhere before this.
- The light-theme focus ring/border (`--ring`) is a darker copper shade
  (`#5c3814`) than `--copper` itself, computed to clear WCAG 1.4.11's 3:1
  non-text contrast against background/card/input surfaces; the previous
  value only reached 1.7-1.93:1. Dark theme's ring is unchanged.
- `PageHeader` supports an optional `breadcrumbs` trail (in addition to the
  existing single-level `backHref`); the estimate builder and the invoice,
  proposal, and contract detail pages use it to show the parent project by
  name, not just a generic "Back to project" link.
- Costbook catalog tables and the Dispatch work-queue table have sticky
  column headers (`top-16`, matching the app header's height) with an opaque
  background so scrolled row content doesn't show through.
- A `@media print` stylesheet hides site chrome (header, nav, every button)
  and forces light, ink-safe colors regardless of the viewer's theme, for
  invoices, proposals, and contracts.
- The global error boundary (`web/src/app/error.tsx`) and a new
  `(app)/not-found.tsx` use plain contractor-facing copy (no "API logs"/
  engineering language) and always offer a link back to the dashboard rather
  than stranding the viewer.
- A "?" keyboard-shortcuts overlay and a bell-style "what's new" popover
  (real shipped-change summaries in `web/src/lib/changelog.ts`, never
  invented copy) are mounted once in the nav shell.
- Two dashboard sections (Knowledge Runtime Coverage, Recent project
  lifecycle) are collapsible via `CollapsibleCard`, persisted per-browser;
  Needs Attention, the KPI grid, and Quick Actions always stay expanded.
- Owner-dashboard KPI icon metadata crosses the React Server Component boundary as serializable identifiers; the client-side KPI grid resolves those identifiers to Lucide components locally so dashboard rendering never passes component functions from the server into a client component.
- `EmptyState` supports an optional decorative `icon` and is reserved for
  genuine loaded-data absence. `feedback-state.tsx` now encodes the canonical shared state
  taxonomy and supplies `FilteredEmptyState` plus `FeedbackState` for non-empty recovery
  and access boundaries. The first production migrations separate Materials filtered-no-match
  from a genuinely empty Material catalog and separate Costbook-import permission/load failure
  from missing business data. Material load failure confirms no Costbook data changed and
  offers retry/back navigation; import restriction confirms no import/data mutation occurred.
  This is the start of the cross-product rollout, not a claim that every existing route has
  already migrated away from historical `EmptyState` error/permission usage.

## Settings contractor control center

The authenticated `/settings` surface now follows the canonical contractor-control-center hierarchy rather than presenting every platform/admin section with equal visual weight.

- The default landing section is **Pricing**, with Company, Estimating, Team & Access, Communication, Athena, and Connections grouped as common contractor settings.
- Route orphans re-linked (Billy, 2026-12-27): `/dashboard/knowledge-coverage` (read-only Athena knowledge coverage/source health) is linked from the Settings header actions as operator diagnostics, deliberately not from dashboard nav; `/costbook/codes/permits` (per-project permit/inspection tasks, fee reviews, and the explicit submit step) is linked from Codes & Permits when the Permits topic is selected. Davis-Bacon sync (`GET /api/cron/davis-bacon-sync`) remains manual-only — no `app/vercel.json` cron entry until a real Davis-Bacon job config exists.
- Workspace/display, Branding, Roles & Permissions, CRM/document/template compatibility controls, Knowledge, API keys, Security, Billing compatibility, Backups, Audit Log, and Developer metadata remain available under **Advanced / admin** rather than competing with labor/markup/waste controls.
- Team and role summaries continue to use the existing permission-aware organization membership response. This does not enable or absorb the separate staging-only Team & Time workspace.
- Team & Access now offers an owner/admin Add member form (`web/src/components/settings/add-member-form.tsx`) that attaches an existing TradeOS auth user through `POST /organizations/:id/members` (email, full name, role, and the person's TradeOS sign-in ID). It creates no sign-in and sends no email invite: the person signs up first, then the owner attaches them, and the directory updates in place on success. Server 401/403/409 and validation errors surface with the backend message instead of being swallowed. The sign-in ID is the person's authentication subject (the session subject the backend member lookup matches on), shown on their own Settings page under Team & Access → Your TradeOS sign-in ID — it is not the application user UUID shown under Supplier workflow IDs, which the member lookup does not match. The form also accepts `local:<uuid>` subjects for local-auth accounts. Workspace switching closes the attached-member gap: the app nav shows a workspace switcher (`web/src/components/shared/workspace-switcher.tsx`, header on wide screens and the More sheet on mobile) whenever the signed-in user belongs to more than one workspace. It lists the user's active memberships (`GET /api/v1/auth/memberships`, earliest first, name + role) and activates the selected one through `POST /api/v1/auth/select-organization`, which validates an active membership in the requested org and issues a fresh session whose token carries that org; the local session cookies are replaced and the page refreshes into the selected workspace. The refresh token is bound to the selected membership, so refresh preserves the switch. The Add member success message tells the new member they can switch to the workspace from the workspace menu once they sign in. The (app) shell is keyed by the active workspace, so switching remounts the shell subtree instead of carrying tenant-owned client state (for example a Settings draft) from one workspace into the next, and the switcher re-enables immediately after a successful switch instead of staying disabled until a reload. Two residual risks from the #1065 port were repaired after the merge: the remount key is now derived from the session token's orgId claim first (every backend-issued session signs the active org into the token, and a switch replaces the token atomically), with the settings lookup only as the fallback — the lookup alone could fail or exceed 1.5s in both workspaces and leave the key stuck on "unknown", so a Settings draft initialized from workspace A's props survived the switch and a later save would have written A's values under B's session. The estimate builder's catalog searches also read through a tenant-scoped QueryClient (`web/src/components/shared/tenant-query-provider.tsx`) mounted inside the keyed shell, so a switch discards the previous workspace's cached items; the root provider's client survives switches by design and now serves only routes outside the (app) group. Three staging-only correctness fixes from the same workspace-switcher work were ported to main so the staging promotion merges cleanly: the memberships lookup in the (app) shell now gets its own 5000ms budget (`WORKSPACE_MEMBERSHIPS_TIMEOUT_MS`, `web/src/app/(app)/layout.tsx`) instead of the shared 1500ms advisory budget — `GET /api/v1/auth/memberships` takes 311–2202ms against the staging API, and the 1500ms abort failed closed to no memberships, hiding the switcher for multi-workspace users; the memberships fetch passes `cache: "no-store"` (`web/src/lib/api.ts`) because per-user auth-scoped data must never be served from any framework cache; and the Add member form's sign-in ID placeholder is the RFC 4122 example UUID `123e4567-e89b-12d3-a456-426614174000` (`SIGN_IN_ID_PLACEHOLDER`, `web/src/lib/add-member.ts`) instead of a real staging account's application user ID, which owners had pasted into the form and the submit then failed with a duplicate-record error. The sign-in ID card has a copy button.
- Team & Access also offers an owner-only Send invite form (`web/src/components/settings/send-invite-form.tsx`, helper `web/src/lib/send-invite.ts`) for a person with no TradeOS account yet: the owner enters an email and a role (Technician default, Dispatcher the only other option) and the form calls the existing `POST /api/v1/account/invites` endpoint, which persists the invite and schedules the invitation email in the background; the recipient accepts at `/invite/accept` and creates their sign-in there. The form is shown only to owners because the endpoint is owner-only (`requireRoles ["owner"]`); admins see Add member but not Send invite. The confirmation names the email, role, and expiry (invites live 7 days). The helper returns only inviteId, email, role, and expiry — it never handles the raw invitation token, which the server returns only outside production. Known gap: a pending invite is not listed anywhere — the members endpoint reads membership rows only, never invite rows, so the "Pending invites" count stays 0 and the invitee appears in the directory only after accepting. Resend/revoke of a pending invite has no UI and no endpoint. Staging acceptance of a real invite send is still owed (after main is promoted to staging), and production sends silently fail until issue #872 is fixed (API Production is missing EMAIL_FROM + APP_BASE_URL).
- Pricing values remain organization settings; Costbook/source provenance continues to govern whether material/supplier pricing is trustworthy. Settings defaults never upgrade stale, placeholder, or unverified Costbook data.
- The frontend distinguishes persisted organization keys from product fallbacks. Missing organization-specific business, pricing, AI, template, communication, and security values no longer render as fabricated company facts.
- The backend `PATCH /settings` contract still validates the complete settings object, so the Control Center sends the full draft on save. The frontend truthfulness fix therefore focuses on safe fallbacks: organization-specific business, pricing, supplier, AI, communication, and security defaults are blank/off rather than fabricated facts.
- Scaffolded integration/admin cards remain explicitly marked as sample data. Developer metadata reports unavailable/unexposed values as such rather than claiming healthy platform state without a live diagnostics source.

No backend Settings route, permission, tenant, RLS, Brand Studio, supplier, billing, or Team & Time contract changes are included in this frontend reorganization.

## Customer ↔ Project connection

The current Customer workflow now exposes the existing CRM/Project relationship directly without adding a parallel lead or address model.

- Customer list/detail reads use the canonical `crm.read` permission and Customer/address writes use `crm.write`; technician/read-only roles do not receive write controls.
- Customer creation performs an advisory same-organization duplicate check using exact normalized name/email comparison over bounded authenticated Customer searches. Each term requests at most 250 rows. A failed search or a full 250-row result is treated as incomplete, and creation fails closed until the lookup can complete.
- Possible matches are advisory: staff can open an existing Customer or explicitly create a separate record. TradeOS does not silently merge Customer records or use phone-only similarity as a definitive match.
- Customer detail loads active CRM ServiceAddress rows and lets authorized staff add, edit, and soft-remove them through the existing organization/customer-scoped service boundary.
- Project create/update coverage verifies that the selected `customerId`, `siteAddress`, and plain-language `simpleScope` remain organization-scoped and persist through the existing Project controller.
- No schema, migration, RLS, Customer merge, Lead database, CRM-stage, or Project-parent model was added.

Automated unit/controller coverage owns the bounded search, fail-closed duplicate workflow, service-address parent checks, permission denial, and Customer-linked Project persistence. Authenticated browser mutation/reload evidence and disposable PostgreSQL/RLS certification are still outstanding; this section does not claim those acceptance gates complete.

## Project-backed Lead and Site Visit workspace

TradeOS now presents two canonical pre-estimate Lead states directly from existing Project/SiteVisit truth instead of introducing a parallel Lead database.

- A Project with no Estimate, Proposal, Contract, or Job and status `lead` renders the **New Lead** overview on its default Project route.
- A Project with a captured Site Visit, no Estimate, no Proposal/Contract/Job, and status `lead` or `estimating` renders **Ready to Estimate**.
- Once an Estimate exists, the Project falls back to the normal Project workspace; this slice does not invent later Lead-stage screens beyond the approved canonical states.
- Lead progress is derived from Project existence, Site Visit presence, Estimate presence, and `awarded` status. Qualification is not stored as a separate Lead-stage field. **Superseded locally 2026-12-26 (unpushed branch `feat/leads-qualification-local`, zero deploys):** additive Project `budget_amount`/`timeline`/`source`/`qualified_at` (migration `20261226010000_add_project_lead_qualification`), Qualify Lead action + Qualified progress step, editable Opportunity card, Message/Respond actions, deterministic Athena rail (suggestions + recorded facts, no model call), Estimate handoff checklist, and estimate-creation `leadContext` carry-over rendered in the estimate workspace. Portal project reads exclude the lead fields; `/ready` probes all four columns. Migration apply + staging proof remain owed before any merge/deploy claim. **Stacked local follow-up 2026-12-26 (same unpushed branch, zero deploys):** CRM pipeline gains a **Qualified** lane (Lead → Qualified → Ready to Estimate → Estimating → Proposal Sent → Awarded; furthest milestone wins, estimating outranks qualified, declined falls back to Qualified; counts still reconcile, six desktop lanes, qualified date + budget/timeline/source on cards), and **in-app project messaging prep** lands dark behind `PROJECT_MESSAGING_ENABLED` — `project_messages` append-only thread (migration `20261226020000_add_project_messages`, forced RLS, portal own-customer scope, read-stamp-only trigger), staff + portal GET/POST endpoints (404 while off), Lead/Project + portal thread panels (render nothing while off), read stamps/unread count, body-free activity events. No email/SMS dispatch exists; enablement needs a notification channel, CRM unread surfacing, migration apply + staging RLS/browser proof, and Billy's word. CRM overview/pipeline and messaging visuals still need Figma approval (CRM overview was already approval-pending; captures are local evidence, not canonical frames).
- The Lead overview uses existing Customer contact data, Project scope/address/job type, Site Visit measurements/notes, Project photo files, missing-information output, AI follow-up questions, and intake confidence. Budget, timeline, and source are shown as not recorded because they are not dedicated Project fields today (see the local slice above).
- The Site Visit route is now capture-first on mobile: photos, measurements, and field notes are primary; arrival/departure/GPS/transcript/customer/material/safety/verification details remain available under progressive disclosure.
- **Finish Visit** continues to call the existing `createSiteVisitAction`; no Site Visit API or storage semantics changed.
- The next commercial handoff is **Create Estimate**, using the existing Project-linked Estimate action. The UI explicitly does not claim Site Visit findings are automatically converted into priced Estimate line items.
- The prior direct Site Visit → Proposal-draft shortcut is removed from the intake page.

No new Lead, opportunity, qualification, Site Visit session, CRM-stage, Estimate-generation, or backend persistence model is introduced by the merged slice above; the 2026-12-26 local slice adds only the four additive Project columns and actions described there, still with no separate Lead table or visit-session model.

## Implemented product areas

- Auth and tenancy, including local-session refresh hardening, Supabase JWT verification, organization bootstrap/recovery, request-scoped database sessions, and forced PostgreSQL RLS.
- CRM: customers, service addresses, customer equipment, service agreements, notes, and company profile.
- Projects and project workspace, including task and site-visit workflows.
- Estimating: estimate creation, sections/line items, Costbook provenance, custom lines, pricing formulas, tax, duplication, comparison, finalized-estimate behavior, and review-first AI Estimate Assist.
- Proposals, contracts, invoices, recorded payments, and downstream lifecycle flows.
- Invoice line-item storage uses canonical selling-price columns `unit_price` and `line_total`; production migration `20260902200000_contract_invoice_line_price_columns` applied successfully on 2026-09-08, removing the synchronized legacy `unit_cost`/`line_cost` aliases and their sync objects. The disposable PostgreSQL rehearsal verified canonical data, index/constraint preservation, and tenant-scoped forced RLS; live production schema verification confirmed the canonical columns, required indexes, and forced RLS. The `unitPrice`/`lineTotal` API contract stays unchanged.
- Jobs and Dispatch: job creation from the project workspace, scheduling, assignment, rescheduling, conflict handling, field-status transitions, and dispatcher work queues.
- Team & Time staging integration: `/team-time` uses the signed-in Supabase session through a same-origin route. Workers can punch into assigned jobs, record breaks and clock out. Supervisors can correct and approve shifts, classify employees and subcontractors, and download separate hours CSVs for a selected pay period. Supervisors can also download a QuickBooks Time employee worksheet for manual entry or for transferring data into Intuit’s account-provided import template. Overlapping unapproved shifts and approved shifts that cross the selected period boundary block the export. The server gate pins this workflow to staging; live acceptance and production activation remain pending. See [Team & Time](modules/team-time.md).
- Owner dashboard (contractor command center): a synthesized header status sentence (greeting + attention count + today's job count), organization work queues ("Needs attention"), a Continue Working panel surfacing each in-progress project's next non-blocking step (proposal not sent, contract needed after an accepted proposal, scheduling needed after a signed contract, invoice needed after completed field work — deliberately distinct from Needs Attention's stuck/overdue states, all derived from already-loaded project detail with no added queries), an Outstanding Money card aggregating canonical invoice `balanceDue` into total/overdue receivables with honest partial-total disclosure when the loaded invoice page doesn't cover every open invoice, KPI drill-downs, payment-backed revenue, dispatch-backed schedule, task pressure, a merged activity feed spanning task movement plus proposal/contract/invoice/site-visit milestones (`entityType: "project"` activity events), quick actions, truthful degraded states, and bounded project-detail fan-out that preserves healthy recent-project data when one detail request fails.
- Financial Intelligence draft lane (#507): the organization-wide `billing.read` financial summary reports current-week recorded cash, exact open/overdue balances, unsigned proposal opportunity, and projected committed margin from unique accepted-proposal Estimate snapshots. Every source reports complete/partial/unavailable coverage; failed reads remain unknown instead of zero. Projected margin excludes tax and includes persisted estimate overhead; it is not actual job margin. Actual job costs remain unavailable until TradeOS persists verified labor, material, and equipment usage against jobs. The current Dashboard integration remains intentionally deferred on this draft branch so the newer Today Command Board is not replaced by the stale pre-command-board layout.
- Brand Studio and Settings/organization operations.
- Stripe Billing SaaS subscription foundation is implemented on PR #491: hosted Checkout for Starter/Pro/Business/Scale, 14-day trials, signed webhook synchronization, tenant-scoped billing/event persistence, a TradeOS-native entitlement resolver, Stripe billing-portal session creation, and `/settings/billing`. The server-owned catalog drives both displayed prices and checkout validation. Persisted organization-scoped attempts plus stable Stripe idempotency keys prevent duplicate Checkout sessions, while authoritative subscription hydration protects against out-of-order webhook delivery. Stripe—not the browser return URL—is authoritative for subscription state, and only `active` or `trialing` grants entitlements. The sandbox product/price catalog exists, but this is not yet a live-mode or production-deployment claim: runtime API key, webhook-signing secret, webhook endpoint registration, and a sandbox Customer Portal configuration still require environment setup and end-to-end evidence.
- Customer portal document views and the public customer magic-link portal approved by ADR-010.
- Knowledge Runtime integration and backend structured estimator orchestration. `knowledge-runtime/repository.ts`'s trade classifier (`inferTrade()`) was rewritten 2026-09-08 from raw substring matching (which misclassified the Tree Service assembly-index record as trade "Trim") to a deterministic, word-boundary/token-aware matcher that prioritizes each record's own curated `category` field and returns `null` on genuine ambiguity rather than guessing. Full before/after audit of the entire Knowledge Engine corpus: `docs/reports/KNOWLEDGE_TRADE_INFERENCE_AUDIT_2026-09-08.md`. No pricing value or Costbook record changed.

## CRM operating overview

The authenticated `/crm` route now composes the pre-job relationship workflow from existing organization-scoped sources: Customers, Projects, incomplete Project Tasks, `site_visit.created` activity, and the Proposal work queue. It introduces no Lead table, opportunity table, CRM-stage field, or follow-up table.

Pipeline lanes are derived at render time. Project `lead` remains Lead unless a real Site Visit milestone exists; Site Visit activity plus pre-proposal work can surface Ready to Estimate; Project `estimating` remains the estimating source; Proposal `sent`/`viewed` supplies Proposal Sent; and Project `awarded` supplies Awarded. Accepted-proposal side effects therefore stay owned by the existing Project/Proposal lifecycle rather than CRM.

The Follow-ups surface uses existing incomplete organization Project Tasks, including tasks created through Athena's bounded `create-follow-up` tool. Because Project Tasks do not persist a separate follow-up type, the UI describes them honestly as Project Tasks due next rather than inferring a new record class. Source reads use independent settled loading so one unavailable queue degrades visibly without blanking healthy CRM data.

## Customer workspace

The authenticated `/customers/[id]` surface now follows the canonical Customer overview without inventing a separate customer analytics model.

- The page loads the canonical Customer record plus a bounded fan-out of the most recent eight linked Project details. Individual Project failures degrade locally; if a Project detail fails or the customer has more Projects than the bounded fan-out, the workspace explicitly reports partial coverage instead of treating missing work or money as zero.
- **Needs You** is limited to supported human-attention signals in the loaded customer work: overdue Invoices with a positive balance, stale unanswered Proposals using the existing 14-day dashboard staleness policy, and blocked Project Tasks. Draft Estimates and normal progression do not become attention items.
- **Current work** is derived from real Project status plus the latest available non-terminal Job, Proposal, or Estimate context. The surface does not fabricate completion percentages or unsupported customer-stage fields.
- **Money** aggregates server-derived Invoice `amount`, `paidAmount`, and `balanceDue` across the loaded Project details while excluding voided Invoices from the financial rollup. Partial Project coverage remains disclosed next to the workspace.
- **Upcoming** uses the dispatcher Jobs list filtered by the real `customerId` and the backend-provided current-week time boundary, so scheduled time and assigned-technician names come from the Job/assignment source of truth.
- **Recent activity** is composed only from timestamps already present in loaded Project records: Proposal sent/viewed/responded events, recorded Invoice payments, Site Visit captures, and Project file creation. TradeOS does not synthesize customer messaging history when no such communication contract exists.
- Customer files link back into the authenticated Project Documents workspace; the Customer page does not expose raw Project-file storage URLs.
- Existing Customer edit, portal-link issuance, and soft-delete actions are preserved behind their current permissions. Portal link issuance remains limited to owner/admin/dispatcher/estimator.
- The canonical Figma customer-scoped Athena card is intentionally deferred while contractor Athena is not authoritative on current `main`; the Customer workspace does not link into the operator-only Athena observability route.

No Customer/CRM backend route, schema, permission, RLS, Invoice/Proposal/Job lifecycle, portal-session, or communication subsystem changes are included in this frontend composition slice.

## Costbook domain

The canonical Costbook workspace is implemented across `/api/v1/costbook/*` and `/costbook/*` while reusing the established catalog tables and services instead of creating duplicate pricing subsystems.

Implemented Costbook surfaces include:

- workspace summary
- divisions, categories, and subcategories
- materials
- labor rates
- equipment
- Cost Items
- Assemblies and components, including a versioned 14-recipe residential starter catalog browsed by NAHB work group and classified with CSI section codes. Installation requires an estimator to map every slot to a distinct, active, same-organization Cost Item with a compatible unit and component kind before real reusable Assembly/AssemblyItem records are created atomically; the shared catalog carries no prices.
- calculation-only pricing preview
- Material price audit/history and Estimate pricing snapshots
- supplier-feed proposal/review flow
- ABC Supply sandbox adapter (PR #684; **background use superseded**): mapping/token code remains, but `fetchDefaultSupplierFeed` now blocks the ABC supplier's unattended scheduled sync with a terminal `abc_user_present_required` outcome before Vault/Material/provider access. Other supplier feeds continue unchanged, and ABC does not fall back to configured generic feed URLs. ABC's user-present, owner/admin selected-account sandbox diagnostic route remains read-only with Vault token rotation, account/branch revalidation and positive USD/UOM checks; it never creates a price proposal or updates Materials. Historical 2026-10-06 sandbox HTTP 200/OAuth evidence does **not** prove an eligible priced line; live successful Ship-To/branch and unit pricing remain unverified. No ABC Production entitlement is known.
- regional supplier evidence intake (PR #531): normalized supplier workbooks are staged into tenant-scoped `SupplierProduct` and `SupplierPriceObservation` evidence through authenticated, manager-gated endpoints. Priced, unavailable, and not-listed states are preserved; the importer never changes `Material.unitCost` or creates `SupplierPriceUpdate` rows. The supplied validation bundle contains 8 workbooks, 5,189 products/observations, and 701 unavailable observations; Carter Lumber remains catalog-only because all 670 observations are unavailable. The authenticated `/costbook/supplier-evidence` review surface reads those same rows, shows stored availability/price/source facts, previews the governed pilot canonical matcher, and lets `costbook.manage` actors confirm only a suggested canonical identity through the existing reviewed-match endpoint. That review changes `SupplierProduct.canonicalMaterialKey` only; the mutation re-runs the governed matcher and rejects a different key or a relink of an already-linked product. The review surface preserves each observation's stored currency and pages through the evidence set with an organization-scoped cursor; it never promotes an observation into `Material.unitCost` or reprices an Estimate.
- authenticated `/costbook/import` batching for governed composite installed-price benchmarks; its same-origin server proxy checks mutation origin before reading the HttpOnly session, keeps the bearer token server-side, accepts 1–500 row API batches, and the browser import client sends batches of up to 100 rows and up to 80 KiB of encoded request data while preserving the same authorization, tenant scope, validation, and idempotent upsert boundary; any individual encoded row larger than 80 KiB is rejected before upload so an oversized one-row batch cannot cross the backend parser boundary
- bounded search/filter/sort/cursor pagination across canonical catalog collections

Costbook permissions, organization scope, request-scoped sessions, and forced RLS remain the authority for tenant boundaries. Estimate lines preserve source identifiers plus captured `unitCost`/`lineCost` snapshots so later catalog changes do not rewrite historical estimate pricing.

Cost Item and Assembly case-insensitive substring search is supported on both `name` and `code`. The database provides GIN `pg_trgm` indexes for both fields, including `idx_cost_items_code_trgm` and `idx_assemblies_code_trgm`, so the existing `ILIKE '%query%'` code predicates do not rely on the unrelated btree uniqueness indexes.

### Costbook pricing-intelligence UI

The authenticated Costbook frontend now follows the canonical search-first information hierarchy without inventing a universal trust score.

- `/costbook` prioritizes Materials, Labor, Equipment, and Assemblies search/navigation and keeps hierarchy, Cost Items, calculation-only pricing preview, import, and other administration below the primary pricing workflow.
- The landing page may preview recent active Materials, but each preview uses the real stored Material `unitCost`, `supplierName`, and `lastPriceUpdate` only. A missing supplier/date is shown as missing rather than converted into a confidence or freshness claim.
- The shared `PricingProvenance` presentation primitive has separate catalog and research evidence modes. Ordinary Material records do not receive “high confidence”, “verified”, “current local”, placeholder, or stale-age labels from supplier/date alone.
- Research Review retains its richer persisted provenance contract (status, source/reference, observation/retrieval dates, regional basis, confidence) and its existing named-human review + explicit promotion governance.
- No global stale threshold, “price health” count, supplier auto-apply, research auto-promotion, or Athena pricing mutation is introduced.
- `/costbook/assemblies/[id]` now provides the canonical estimator-first Assembly detail using existing tenant-scoped reads only: Assembly identity/scope, per-output-unit recipe quantities, current recursively resolved unit cost, and bounded component count. The page deliberately does not invent sell price, gross margin, job quantity, confidence, or component-level supplier/date provenance because those fields are not returned by the current Assembly detail contract. Estimate-specific use remains inside Estimate Items, where the existing engine captures source identity and pricing snapshots. Assembly composition/edit/deactivate, starter installation, unit-cost resolution, and Estimate snapshot semantics are unchanged.

### Costbook composite installed-price benchmarks (INDOT)

The INDOT ingestion lane adds an organization-scoped reference dataset for installed/composite awarded-bid unit-price benchmarks without changing canonical material, labor, equipment, estimate, proposal, invoice, or customer bill-rate values. `costbook_composite_price_benchmarks` stores source/year/item identity plus low, weighted-average, high, quantity, provenance, geography, and source-row metadata. The table uses forced RLS; reads remain tenant-scoped and writes require the established owner/admin `costbook.manage` boundary. Imports derive organization and importer identity from authenticated request context and upsert idempotently by `(org, source, year, item)`. The authenticated `/costbook/import` surface streams a locally selected normalized file in bounded batches through a same-origin proxy; it does not embed the source dataset or expose the session token to browser JavaScript. INDOT benchmark values are reference evidence only and are never decomposed into invented material/labor/equipment costs or written directly into production pricing.

### Material active/deactivate state

Material catalog rows now carry an `isActive` flag (migration `20260912120000_add_material_active_state`), matching the Division/Category/Subcategory/CostItem/LaborRate soft-delete pattern. `GET /api/v1/costbook/materials` accepts an `active` filter, a PATCH changing `isActive` requires `costbook.manage`, and the authenticated `/costbook/materials` page shows an Active/Inactive status badge with a manager-only Deactivate action. No RLS policy changed: `materials_write_policy` already restricted every material write to the `costbook.manage` boundary.

### S027 production-readiness truth

The implementation that older revisions of this document labeled **Unreleased** is merged repository state:

- PR #257 merged the supplier review concurrency repair.
- PR #260 merged the standardized Costbook catalog query contract.
- PR #268/#271 repaired bounded Supabase/Vercel serverless database pooling and TLS compatibility.
- PR #273 merged the bounded request-transaction acquisition wait.
- PR #274 added the real PostgreSQL `connection_limit=1` contention regression and hermetic timeout coverage.
- PR #278 supplied the production deployment/replay evidence referenced by the S027 readiness record.

The S027 readiness record is now `DONE`. GitHub Actions workflow run `#22` on
`main` at `c7003f3` passed all 36 authenticated route/viewport captures at
**1440 / 1024 / 768 / 390 px**, including keyboard focus, equipment
validation/create/edit/reload/delete, pricing preview, deployment immutability,
and credential scanning. The redacted evidence artifact is `#10042902412`.
The earlier production replay still records the nine canonical Costbook routes
with `200` API responses and no warning/error/fatal entries in the exact-
deployment logs. See `docs/architecture/COSTBOOK_S027_READINESS.md`.

Cold/concurrent Costbook requests in the retained production evidence reached approximately 12.6 seconds in the worst observed case. Treat that as performance follow-up, not as proof of an incomplete response.

### Costbook ↔ Athena boundary

Athena A12 includes three landed **read-only/recommendation-only** Costbook Intelligence tools under `app/modules/athena-tools/costbook`:

- catalog lookup
- margin analysis
- price recommendation

Those adapters call existing `CostDatabaseService` / `AssembliesDatabaseService` methods and shared Estimate formulas. They do not reach Prisma directly, do not define competing pricing math, and do not mutate Costbook or stored pricing state. Athena Costbook writes/autonomous Costbook mutation remain outside the intended module boundary and require separate governance.

### Costbook ↔ Knowledge Engine: provenance status and candidate ingestion contract

The 2026-09-08 audit (`docs/reports/COSTBOOK_KNOWLEDGE_ENGINE_AUDIT_2026-09-08.md`) established that the relational Costbook above and the read-only Knowledge Engine corpus (`packages/knowledge-engine/`) are independent systems with no write path between them, and that the canonical Knowledge Engine cost items carry no provenance/timestamp/confidence trail. The figure previously recorded here as "1,770 of 1,795" was wrong and is corrected as of 2026-09-12: the canonical export holds 1,795 items across 24 categories, **all 1,795** of which lack item-level provenance, and it contains **zero** Tree Service items (the 25 Tree Service files are staged under `packages/knowledge-engine/knowledge/knowledge/cost-items/tree-service/` and have never been merged into `exports/json/costbook.json`). `npm run costbook:audit-provenance` reports the same 1,795/1,795 figure. A follow-up slice landed a provenance-aware foundation without changing either system's pricing:

- Every Knowledge Runtime trade, search result, matcher output, and AI Estimate Assist suggestion/draft line item now carries `provenanceStatus` (`"documented" | "unverified-legacy" | "placeholder"`), defined once in `app/modules/costbook/provenance.ts`. It is resolved per-trade from `packages/knowledge-engine/knowledge/knowledge/trade-progress.json`'s new `provenanceStatus` field, defaulting to `"unverified-legacy"` when missing/unrecognized. All 24 legacy "Stable" trades resolve to `"unverified-legacy"`; Tree Service resolves to `"placeholder"` (its own per-item files self-label `pricingStatus: "PLACEHOLDER"`); no trade is currently `"documented"`.
- `app/modules/costbook/candidateCostItem.ts` defines the governed candidate contract, and `CostbookCandidateService` now persists it through Stage 6's reviewed queue. Candidates remain unapproved until a human `costbook.manage` reviewer records the decision; promotion is explicit, org-scoped, and requires an existing matching Subcategory before it creates new Costbook component rows.
- Stage 6 added the `CostbookResearchCandidate` migration/model, forced RLS, review/promotion constraints, candidate routes, and regression/RLS coverage. No existing production Costbook row or Knowledge Engine price changed, and the Knowledge Engine remains an independent static corpus until Stage 7.

### Costbook Stage 6: reviewed candidate persistence, review, and promotion

A follow-up slice implements Stage 6 of `docs/architecture/COSTBOOK_RESEARCH_INGESTION_DESIGN.md`: the first real, human-review-gated bridge between a researched candidate and the production relational Costbook.

- New model `CostbookResearchCandidate` (migration `20260908050000_add_costbook_research_candidates`) persists the Stage 5 contract per organization, with forced RLS matching `materials_write_policy` (any org member with `costbook.read` may see the queue; insert/update requires `current_app_can_manage_costbook()`, i.e. owner/admin). Database check constraints independently require a named human `reviewedByUserId`/`reviewedAt` whenever `reviewStatus` is `approved`/`rejected`, and require an approved review plus `promotedAt`/`promotedByUserId` whenever `promotedCostItemId` is set — defense in depth alongside the application-layer `isEligibleForCostbookPromotion()` gate.
- `app/modules/costbook/candidateCostItemService.ts` (`CostbookCandidateService`) adds `create`/`listPage`/`getById`/`review`/`promote`. `review()` records `reviewedByUserId` as the authenticated caller's real user id — never a free-text field, so a synthetic reviewer identity like `"AI"` or `"system"` cannot be recorded. `promote()` re-checks `isEligibleForCostbookPromotion()` against the persisted row inside a transaction serialized by a per-candidate Postgres advisory lock (never trusting `reviewStatus` alone), requires an existing Subcategory in the organization matching the candidate's `category` (422 if none — it does not invent Division/Category/Subcategory structure), and writes exclusively through the existing `CostbookService.createMaterial`/`createLaborRate`/`createEquipment` and `CostDatabaseService.create` methods — no parallel pricing store, no direct Prisma writes to production tables from this module.
- New routes under `/api/v1/costbook/candidates` (`GET`/`POST` list+create requiring `costbook.write`/`costbook.read`, `GET /:id`, `POST /:id/review` and `POST /:id/promote` requiring `costbook.manage`, mirroring supplier-integration's approve/reject boundary). See `docs/API_REFERENCE.md`.
- AI may prepare and submit candidates (as an authenticated owner/admin-permissioned caller); AI may never approve or promote one — both actions require an authenticated human's `costbook.manage` session, and the reviewer/promoter identity is always that user's real id.
- No existing production `CostItem`/`Material`/`LaborRate`/`Equipment` row is modified by this slice; promotion only ever creates new rows from an already-approved candidate. No Knowledge Engine export data changed. Stage 7 (regenerating the Knowledge Engine corpus from governed Costbook data) remains unimplemented.

### Costbook item/assembly provenance trust layer (2026-09-11)

The reconciled provenance slice extends the existing trade-level trust marker without changing any pricing value:

- Cost-item and assembly schemas accept the same nine optional provenance/source fields: `provenanceStatus`, `sourceName`, `sourceUrl`, `sourceIdentifier`, `sourceDate`, `retrievedAt`, `confidence`, `reviewedBy`, and `reviewedAt`.
- Knowledge Runtime resolves record-level provenance when present, otherwise preserving the existing trade-level fallback. Invalid provenance/confidence values and blank optional metadata are ignored rather than promoted into trusted output.
- AI Estimate Assist suggestion and structured-draft records expose optional `provenanceDetail`, and the UI shows the status/source/date/confidence context without changing the match-confidence score or pricing decision.
- The new-batch approval/validation pipeline requires provenance fields for newly submitted cost-item batches; existing canonical data is not rewritten.
- `npm run costbook:audit-provenance` is wired into repository CI as a structural audit. Missing source metadata remains an explicit warning; structural corruption fails the check.
- Coverage remains deliberately honest: the current canonical corpus has no real item- or assembly-level source citations populated, so the new detail fields remain absent until authoritative/licensed or qualified-estimator-reviewed data is supplied.

### Costbook research review: normalization, matching, UI, and promotion audit (2026-09-12)

A follow-up slice closes the pipeline gap between the landed Stage 6 candidate
queue and a reviewer who can actually use it. No schema change was required:
the existing `CostbookResearchCandidate` model, its forced RLS policies, and
its review/promotion check constraints already cover this work.

- **Stage 3 landed.** `app/modules/costbook/knowledgeCandidateNormalizer.ts`
  converts a Knowledge Engine corpus record into a typed candidate, and
  `app/modules/costbook/candidateMatch.ts` performs deterministic duplicate
  analysis (`new-candidate` / `probable-match` / `ambiguous-match` /
  `conflict`) with signed price deltas. Both are pure — no Prisma, no
  organization, no I/O — so neither can mutate Costbook state. An ambiguous or
  conflicting match deliberately names no target, so name similarity alone can
  never steer an overwrite.
- **Fails closed, and fabricates nothing.** Normalization refuses any record
  missing a cited source, source date, retrieval timestamp, confidence, a
  supported unit, or a usable cost, and reports machine-readable block reasons
  instead of defaulting the missing field. A record that asserts no source
  stays `unverified-legacy`. Because the corpus carries no per-item market
  field, `regionalBasis` is recorded as an explicit national/default basis
  rather than presenting national research as local pricing.
- **New read-only endpoints.** `GET /api/v1/costbook/candidates/summary`
  (real per-organization queue counts), `GET .../candidates/corpus-report`
  (deterministic classification of the shared corpus), and
  `GET .../candidates/:id/match` (duplicate analysis through the canonical
  `CostDatabaseService`). `POST .../candidates/from-knowledge`
  (`costbook.write`) ingests a single corpus item as an unreviewed candidate or
  fails with 422 naming the missing evidence. Ingestion can never approve or
  promote.
- **Promotion audit trail.** Review and promotion now append an immutable
  `ActivityEvent` (`entityType: "costbook_research_candidate"`) inside the same
  transaction as the decision, recording the reviewer, the outcome, the
  provenance that justified it, and the Cost Item a candidate became. Reusing
  the existing org-scoped, RLS-protected activity feed rather than introducing
  a second audit store.
- **Review UI.** `/costbook/research-review` is the first real human review
  surface for researched pricing. Every count comes from live data; an empty
  queue reports zeroes. The detail panel shows complete provenance beside the
  current Costbook price and the difference. Approve, reject, and promote
  render only for `costbook.manage`; read-only viewers get a truthful
  explanation rather than disabled controls. The forms submit no reviewer
  identity or organization id — the API records the authenticated caller.
- **Nothing historical moved.** Promotion only ever creates new rows, so no
  existing `Material`, `CostItem`, `LaborRate`, `Equipment`, estimate snapshot,
  proposal, contract, or invoice price changed, and no Knowledge Engine export
  data changed. Stage 7 (regenerating the corpus from governed Costbook data)
  remains unimplemented.

Honest coverage note: because **no** Knowledge Engine item currently carries a
cited source, the corpus report returns 1,795 total / 0 documented / 0
candidate-ready, and `POST .../candidates/from-knowledge` correctly rejects
every item in the canonical corpus today. The end-to-end ready path is proven
by deterministic fixtures, not by a claim that the research corpus is usable.

**Update Dec 3, 2026 (fix-list item 17):** the seven founder-rate punch-list
lines are the first corpus items with real, cited provenance — Billy
Showalter's own stated contractor rates, recorded as `documented` with source,
source date, retrieval and review timestamps. The corpus report now returns
1,802 total / 7 documented / 7 candidate-ready; the other 1,795 items still
carry no source, and `POST .../candidates/from-knowledge` still rejects every
one of them. The seven lines are candidates only — promotion still requires a
human `costbook.manage` review, unchanged.

### First real-source trade proven end to end: Jones & Sons Terre Haute aggregate (2026-09-14)

The Costbook research pipeline now has one real cited material slice wired through the canonical candidate path: the two branch-verified Jones & Sons Terre Haute aggregate records. `app/modules/costbook/jonesAndSonsIngestion.ts` serializes ingestion per `(orgId, sourceIdentifier)` with a transaction-scoped advisory lock, checks for an existing candidate inside the same RLS-bound transaction, and creates only candidate-state rows. The operator script derives the actor from active organization membership; it never reviews or promotes records. PostgreSQL integration coverage includes same-organization concurrent ingestion, tenant isolation, review, promotion, and source/audit provenance. No live tenant population is claimed; a real operator run and human review/promotion remain separate actions. See `docs/reports/JONES_AND_SONS_TERRE_HAUTE_INGESTION_2026-09-12.md`.

## Lifecycle normalization status

The bounded lifecycle-normalization sequence through Project, Estimate, Proposal, Contract, Invoice, and Job behavior has landed through the numbered sprint evidence recorded in `docs/SPRINT_BACKLOG.md` and the corresponding architecture/completion records.

Important compatibility truths that remain intentional:

- historical Project aliases remain readable while new writes use canonical Project states;
- Estimate `sent` remains distinct from internal `ready`;
- historical Proposal `rejected` normalizes to canonical `declined`;
- Contract persistence may retain compatibility storage such as `pending_signature` while DTOs expose the canonical lifecycle contract;
- Invoice paid/partial/overdue presentation is derived from persisted Invoice/Payment truth rather than inventing ledger rows;
- destructive historical rewrites are not implied by lifecycle normalization.

## Customer portal and identity

Two portal surfaces are intentionally distinct:

- `/portal/*` is the authenticated staff preview/workspace.
- `/customer-portal/*` is the ADR-010 public customer-scoped magic-link surface.

The public portal uses one-time hashed access tokens redeemed into short-lived hashed sessions, customer/tenant-scoped forced-RLS reads, replay/revocation protection, and a narrowly authorized pending-contract customer-signing transition with explicit customer attribution. It does not claim certificate-backed signing, notarization, or standalone legal identity verification.

Customer-portal invitations are delivered through the server-side
transactional email adapter. The emailed GET is non-consuming: it places the
validated opaque token into a ten-minute HttpOnly cookie restricted to the
access path and redirects to a token-free confirmation page. Redemption occurs
only after an exact-origin confirmation POST, which prevents automated email
link scanners from spending the single-use invitation; that POST clears the
pending cookie before redirecting to the portal or access-error flow.

Customer-portal server API reads preserve structured backend errors, normalize non-JSON upstream failures into the portal failure path, and reject malformed successful responses explicitly instead of leaking raw parser exceptions.
The portal redemption web route now fails closed when the backend exchange returns an absent, malformed, or expired session payload or fails before returning a response. It clears the pending invitation and creates no session cookie in these cases. Focused service and web tests cover more replay, expiry, malformed input, draft exclusion, and document-scoping denial paths; current-head authenticated browser and live RLS certification remain pending, so S059 is not complete.

The four customer-portal detail pages (project, proposal, invoice, contract) now render the same truthful "Portal access required" state as the portal home page when their portal fetch fails (expired, revoked, or absent session), instead of letting the throw surface as Next.js's generic error page; a vm-render test (`web/src/app/customer-portal/customer-portal-detail-access.test.ts`) covers the expired-session render for all four. S059 evidence tooling is built on this branch and unit-tested but not yet run: `.github/workflows/s059-browser-evidence.yml` with `app/scripts/s059-browser-evidence.mjs`, `app/scripts/s059-deployment-identity.mjs`, and the contract module/test, plus live-PostgreSQL expiry evidence in `app/tests/s059.portal.integration.ts`. No browser run has been dispatched and no certification is claimed; see `docs/architecture/S059_CERTIFICATION_EVIDENCE.md` for the step list, the expiry-browser blocker (staging-DB write access, owner: Billy), and the staging-vs-main note (staging `7c428acd` lacks main's #1001 session-hash scoping and #937 proposal redaction).

## Athena implementation state

Athena remains a feature-flagged orchestration layer over existing application services rather than a parallel business-domain implementation.

Landed foundations include:

- kernel lifecycle and execution persistence
- memory infrastructure with scoped visibility rules
- canonical event/outbox persistence and delivery infrastructure
- action engine, approval/risk boundaries, and durable idempotency
- observability/trace/alert derivation
- first-party business tools routed through existing application services
- safe background/retry/correlation semantics
- security audit-event coverage
- governed first-party plugin/runtime boundaries through A13
- A14 channel-aware voice/mobile readiness primitives

Athena business tools must preserve service ownership and existing authorization/RLS boundaries. Direct Prisma access from tools, duplicate domain logic, and autonomous Costbook mutation remain outside the intended module boundary.

### Athena-first Today and review-only estimate handoff (merged as #1009 `8833ed72`)

A founder-authorized [merged PR #1009](https://github.com/404TradeOS-LLC/TradeOS/pull/1009) moved the existing authenticated, capability-gated AthenaWorkspace above the Today hero and operational metrics, opened in a compact layout on Today only. Full /athena remains available, and Needs You/Work keep their existing semantics. No alternate AI service, automatic action or permission boundary is introduced.

Contractor-typed job notes can be transferred only after explicitly selecting **Review as estimate**. A versioned same-tab sessionStorage handoff (5-minute TTL, 4,000-character maximum) is consumed once by the existing /projects/new?intent=estimate form to populate editable Project.simpleScope for human review. The existing authorized Project/Estimate form action remains the only persistence path. Athena-generated responses, amounts, line items or a fictitious conversation ID are never transferred automatically. Browser storage may be unavailable; the existing ordinary estimate entry remains usable.

**Global navigation in this change:** when the existing Athena capability gate is enabled, the authenticated TradeOS header now renders a one-tap **Ask Athena** link on mobile and desktop. It retains current page/project context through the shared `buildUniversalCreateHref("athena", pathname)` resolver and a 44-pixel minimum hit target. When the capability is disabled or unresolved, the shortcut is absent. This is implemented source only; no matching deployed preview or authenticated phone acceptance has been verified.

**Not yet done:** durable multi-turn contractor conversation context, one-question clarification carry-forward, iPhone voice/photo attachment transport, AI-generated estimate items, authenticated nonproduction acceptance, or production deployment. The [390px mobile design `1245:2446`](https://www.figma.com/design/xImUa9CYUjx3Cb3zTrkfnY?node-id=1245-2446) and [1440px desktop design `1245:2492`](https://www.figma.com/design/xImUa9CYUjx3Cb3zTrkfnY?node-id=1245-2492) were **approved as canonical by Billy on December 23, 2026** (previously editable drafts, not approved replacements). Approval is design-canonical status only. Figma frame names now match that approval (rename-only edit 2026-12-25, verified by live `get_metadata` re-read): `1245:2446` is `[CANONICAL] Athena-first Today / Mobile / 390 · as-built (approved 2026-12-23)` and `1245:2492` is `[CANONICAL] Athena-first Today / Desktop / 1440 · as-built (approved 2026-12-23)`; the superseded 1360 left-rail estimate frame `432:25161` was renamed `[SUPERSEDED — REFERENCE ONLY] New Estimate — Scope (1360 left-rail; canonical shell 378:440–443, approved 2026-12-25)` in the same session. The draft review frames `1263:2449`/`1263:2480` and draft components `1263:2445`/`1245:2530` were not renamed and remain unapproved drafts. The December 23, 2026 finish lane closed the composition gap to those frames: plain text hero (image card removed), mobile Athena-first, desktop hero/nav then Athena-left with Operational indicators/Needs You/Today's Work rail, canonical Athena operations-partner header with Start here from real loaded attention and starter chips, indicators as one panel, plain quick-create links. Evidence: synthetic-fixture screenshots at 390/1440 compared against the frames, Today component suite 29/29, web suite and lint green locally. Authenticated staging pixel acceptance remains owed; Day timeline/Continue working stay below the canonical fold as live surfaces the frames do not depict, and exact-head CI/review gates remain mandatory before promotion or merge.

### Athena draft-refusal regression fix (2026-11-25, PR pending)

Turning the deeper Athena flags on in production (router/planner, action engine, observability, 2026-11-25 ~06:39 EST) exposed a regression verified live the same morning: three plain questions were refused — "What's on my schedule today?" and "Draft a short summary of my schedule today for me to review." were denied ("Athena can't perform that action yet"), and "How many active jobs do I have today?" failed input validation ("Athena could not validate the input for this action."). The dashboard showed the data existed (0 active jobs). Two root causes, both in the deterministic path (no model involved): (1) the router classifier and kernel policy treated the bare word "schedule" as a mutation keyword, so read-only schedule questions classified as `mutate_business_record`, the planner emitted a `needs_clarification` plan, and the policy gate denied it; (2) the planner emitted a tool-call step for *every* discovered tool with empty input for any non-mutation intent, so once A12 had registered real tools the first step's input-schema validation failed for every plain question. The fix carves "my schedule" / "active jobs" out as read-only phrases in both classifiers (genuine scheduling verbs still classify as mutations and are still denied), makes the kernel offer discovered tools by intent — only `dispatch_overview` discovers tools, everything else fails soft to the draft path with zero candidates (explicitly supplied candidate tools, the DI seam the A5/A6/A7 orchestration tests use, are honored as-is) — and registers the first read-only dispatch tool for the question, `tradeos.athena.tools.dispatcher.active-jobs` (active-jobs count from `getDispatchSummary` plus the first page of `JobsService.list`, non-terminal/non-archived, no permission gate with RLS/assignment narrowing per the dispatch-provider precedent, customer contact details omitted). The existing `optimize-day` tool's summary now leads with the active-jobs count, and the existing `search-customers` tool covers customer lookup by name/phone. Production side effect fixed in the same change: every typed Athena message used to auto-append to the estimate notes, so the three questions landed in the Estimate handoff panel as notes 1–3; notes are now added only by an explicit "Add to estimate notes" tap on the message (verbatim starters can never be added). No flag rollback, no migration, no write tools. Authenticated live draft re-check is owed after merge + deploy.

### Contractor Athena workspace

The authenticated web route `/athena` is now the contractor-facing Athena Workspace rather than the owner/admin observability dashboard. It uses one browser kernel client over the existing `POST /api/v1/athena/chat` contract, carries optional validated selected scope (`customerId`, `projectId`, `jobId`, `estimateId`, `invoiceId`, and bounded page context), and renders the kernel's real summary/message, warnings, follow-ups, clarification, degraded, denied, timeout/failure, and telemetry-reference states. The app navigation exposes this contractor workspace to authenticated users; individual Athena tools continue to enforce their existing permission/risk/service boundaries.

Owner/admin observability is preserved at `/athena/ops`. Existing operator subroutes for approvals, traces, tool health, model/cost, and events/DLQ remain operator-gated and their Overview link now targets `/athena/ops`.

The kernel's `contextUsed` list carries provider labels and item counts from the assembled context for the current draft or tool response. The workspace renders those entries under **Context used** and shows “No additional context used” for empty or older responses. Conversation turns are page-local, and the workspace omits the optional `conversationId` until the platform supports a durable contractor conversation lifecycle. When the kernel returns `needs_clarification`, the workspace surfaces at most one question at a time. When it returns `awaiting_approval`, the workspace shows the proposed action and points at the real approvals queue (owner/admin see the link; others are told to ask an owner or admin) instead of simulating approval or performing a direct business write.

Repository implementation does not prove Athena is enabled in a deployed environment. `ATHENA_KERNEL_ENABLED` and deployment configuration remain authoritative.

### Job-scoped Athena contractor route (DES-4 Option A)

The job-scoped Athena workspace lives at `/projects/:projectId/jobs/:jobId/athena` (canonical Figma frame 289:2). It reuses the same AthenaWorkspace component and kernel contract as `/athena`, with the selected job attached as scope, a job-specific context rail (job, customer, latest change order when present, accepted-baseline estimate when present, project, latest field note, and Context used), and job-specific starters. Access is decided by `web/src/lib/athena-job-access.ts`: owner/admin/dispatcher for any job, technician only for a job they are assigned to (matched by user id against the job's assigned technicians); anyone else is redirected (technicians to /field, others to the job page). Entry links live on the job detail page and the field job view. The entry links and the route are capability-gated the same way the app-shell navigation is: when the kernel is disabled, the links are hidden and the route renders an unavailable state instead of the workspace. A capability-check failure hides the links but still renders the route, where the workspace surfaces the backend error if the kernel is truly off.

The BUILD READY write states are wired to a real confirmation flow (`web/src/components/athena/athena-confirmation-card.tsx`): on a succeeded result, the contractor may choose **Save as job note**, review the proposed note text, edit it, and confirm it. Confirming posts through the existing Job note service (`POST /api/v1/jobs/:jobId/notes`, the same endpoint the field note form uses) via the authenticated proxy, with Saving → Saved / Could not save (with retry) states; Not now discards the draft. The note is capped at 5,000 characters, matching the field note form, and the cap is enforced before saving (an oversized summary returns to editing rather than posting above it). The composer stays disabled while a save is in flight, so the card — and any failure — stays visible until the save completes. The accepted estimate's id travels in the workspace scope, so the Estimate context row renders for jobs with an accepted baseline.

DES-4 D3 grounding fix (2026-12-11, PR pending): the job workspace's Athena turns were not grounded in the selected job — the router classifies message text only and never sees `selectedScope`, so a job-summary phrasing matched no keyword intent, context assembly was skipped, and **Context used** was empty. The kernel now derives provider-activating intents from the attached scope (`scopeDerivedContextIntents` in `app/modules/athena-kernel/service.ts`: `jobId` → `dispatch_overview`, `estimateId` → `estimate_review`, bare `customerId` → `customer_summary`) and unions them with the router's requested intents for the assembly gate and the context telemetry span, passing them to the assembler as enrichment intents admitted after message-requested providers (PR #1384 review repair, 2026-12-11: scope enrichment can no longer evict requested Knowledge Engine context from the 4-provider budget, empty sections consume no provider slot, the customer provider never falls back to the org directory for a record-scoped turn without a `customerId`, and the estimate provider's dead `estimates.read` gate was corrected to `billing.read`). Router/planner behavior, tool discovery, provider permission checks, and RLS scoping are otherwise unchanged. Regression tests in `app/tests/athena-kernel.service.test.ts` prove a job-scoped "Summarize this job" draft turn assembles dispatch context and reports the dispatch provider in `contextUsed`, and — with the full live provider registry — that an estimate-scoped turn pulls no customer directory and a job-scoped price question keeps its Knowledge Engine section. Staging proof (DES-4 leg 2 rerun) is owed after merge and promotion; repository state alone does not prove the deployed workspace is grounded.

One limit to carry plainly: the `awaiting_approval` card is wired but currently unreachable through the chat path — the kernel's action engine maps that state to a denied result before the client sees it, so the card renders only if a future kernel change surfaces the state. The approval machinery itself remains reachable only through the /athena/approvals queue.

### Mobile context sheet (DES-4 follow-up, canonical Figma frame 289:165)

At phone widths the job route presents the same workspace as a bottom sheet instead of the desktop route: `web/src/app/(app)/projects/[id]/jobs/[jobId]/athena/job-athena-sheet.tsx` renders the compact workspace inside the shared `BottomSheet` (`web/src/components/ui/bottom-sheet.tsx`, promoted from the AppNav Create/More sheets per DESIGN.md §11 — backdrop close, Escape close, focus trap, focus restoration, body-scroll lock, safe-area padding, drag handle, slide-in). The sheet floats between the app header and the Control Dock (8px side margins, ending above the dock), so the product bar and dock stay visible around it, as drawn. Its header carries "Athena" with the Job scoped badge and the `{jobTitle} · {jobNumber} · {status}` line (status label shared with `StatusBadge` via `formatStatusLabel`); the composer uses the frame's "Ask about this job…" copy and stays pinned to the sheet's bottom while the conversation scrolls. The Confirm Write card renders inside the sheet unchanged. Closing the sheet returns to the job page. The AppNav sheets were refactored onto the same `BottomSheet` with no behavior change (the More sheet's handle spacing converged from mb-3 to the shared mb-4). The sheet mounts only below the md breakpoint (`useMediaQuery("(max-width: 767px)")` in `web/src/hooks/use-media-query.ts`): CSS hiding alone would leave it mounted at desktop widths, where its scroll lock and Tab/Escape handling would break the desktop workspace, so off-breakpoint it returns null and unmounts, releasing those effects.

Limits carried plainly: the frame shows a drag handle but specifies no drag physics, so there is no drag-to-dismiss or snap-point behavior — dismissal is backdrop, Escape, or Close. The "Job scoped" badge uses the production outline Badge (the frame's solid blue fill has no production Badge variant). The sheet shows the response's **Context used** list above the composer, with the same empty state as desktop. Job starters remain in the desktop rail. No authenticated phone acceptance has been run for the sheet yet (four-width staging acceptance is still owed for the route as a whole).

### A14 voice/mobile readiness

A14 extends the existing Athena kernel rather than creating a second assistant or
channel-specific execution engine. The request contract can carry additive safe
interaction metadata for text, mobile, or voice. Voice can be disabled
independently with `ATHENA_VOICE_ENABLED` without disabling text/mobile Athena.
The request-scoped voice registry view only narrows the existing A2/A12 tool
surface: medium/high-risk tools are unavailable through the voice-only path,
while low-risk tools with contextual confirmation bind confirmation to the exact
registered tool/version and A6 canonical validated-input hash.

The A14 mobile C010 provider delegates selected-job reads to `JobsService`, so
existing actor scope and forced RLS remain authoritative. It exposes only
minimized field context (job identity/status/priority, city/state, schedule
windows, selected page) and omits customer contact details, full street address,
and assignment identity. The backend does not accept or persist raw audio. A14
is backend readiness infrastructure; it does not claim a production speech
provider integration, offline autonomous execution, or production enablement.

The A14 post-merge correctness repair aligns runtime behavior with those
contracts: an unconfirmed contextual voice action returns a kernel-level
`needs_clarification` challenge before A6/idempotency, so the confirmation pass
cannot be persisted or replayed as a completed action; the mobile provider
remains `explicit_only` and is requested only for `mobile`/`voice`, not ordinary
`text`; and the assembled bounded context is carried forward into both tool
execution and the model-provider seam. These changes do not broaden authority,
tenant scope, or PII exposure.

Repository merge state does not by itself prove Athena is enabled in production; feature flags and deployment configuration remain authoritative.

## Security and tenant-boundary posture

Current repository architecture uses authenticated request context plus organization membership authorization, request-scoped database sessions, and forced PostgreSQL RLS as layered tenant protection. Route/service permission checks remain defense in depth rather than a substitute for database isolation.

Security-sensitive maintenance already landed includes:

- local refresh-token rotation/revocation hardening
- Supabase JWT claim/lifetime validation
- organization bootstrap/RLS lookup repairs
- tenant-boundary regression coverage
- protected storage/server-action session checks
- managed project-file Storage is private by default; browser-facing links for storage-backed photos and documents use a same-origin binary proxy that authenticates the session, resolves the requested project through the tenant-scoped backend, verifies the file belongs to that project, and only then downloads the exact metadata-backed object with server-only Storage credentials. The bucket name and private visibility are pinned in code (Step 5): the former `NEXT_PUBLIC_SUPABASE_STORAGE_BUCKET` / `SUPABASE_STORAGE_BUCKET_PUBLIC` env overrides are no longer read, so reads always use the authenticated proxy. Legacy files without managed `storagePath` metadata whose saved URL points into the private `project-files` bucket are also served through the authenticated proxy (S075): the embedded object path resolves only for a URL on this deployment's configured Supabase origin naming a generated object in that project's namespace, cross-project/malformed/untrusted bucket URLs fail closed and are never rendered direct, and only genuinely external legacy URLs retain their previously saved URL.
- project-file Storage deletion resolves tenant-scoped metadata and completes the `crm.write`-protected metadata delete before removing only exact generated, project-scoped Storage objects (including the exact object derived from a configured-origin legacy bucket URL, S075; cross-project/untrusted paths are never removed); ambiguous metadata-create failures preserve Storage so a late commit cannot point at deleted data, and a storage-cleanup failure after metadata deletion is reported distinctly as a partial deletion for orphan reconciliation
- bounded database transaction acquisition under serverless contention
- safe audit/security event capture
- exact-origin enforcement for cookie-backed `POST`/`PUT`/`PATCH`/`DELETE` calls through the generic authenticated Next.js API proxy before the HttpOnly session is read or translated into a backend bearer token; safe read methods remain unchanged
- browser-side same-origin API response handling normalizes non-JSON proxy/upstream failures into `ClientApiError` with the HTTP status preserved and treats malformed successful responses as explicit API contract failures rather than leaking raw parser exceptions
- server-only staff API response handling preserves structured backend error status/details, normalizes non-JSON upstream failures into `ApiClientError`, and treats malformed successful responses as explicit API contract failures rather than leaking raw parser exceptions
- Stripe Billing webhooks are mounted before JSON parsing, verify the exact raw body against `Stripe-Signature` with timestamp tolerance and timing-safe HMAC comparison, atomically claim event IDs for idempotent retry handling, hydrate authoritative subscription state, and enter an explicit tenant RLS context only after resolving `tradeos_org_id` from Stripe metadata

The authenticated-proxy origin check closes the same-site sibling-origin CSRF gap that `SameSite=Lax` cookies do not cover by themselves without changing backend JWT, membership, permission, or RLS policy.

This document does not treat a passing unit test or route-level organization predicate as equivalent to RLS evidence where the repository requires PostgreSQL-backed verification.

## Deployment and beta-evidence posture

Repository state and production state are separate evidence domains.

Known retained deployment evidence includes the S027 production Costbook replay described above and later production/auth fixes recorded by their owning PRs. Exact release-candidate browser evidence, environment configuration, credentials/storage states, and retained multi-viewport artifacts must be proven through the approved deployment/evidence workflows rather than inferred from merged code.

The Stripe Billing implementation in PR #491 is repository/preview work until its migration is applied and sandbox environment configuration is complete. The connected Stripe sandbox already has the four subscription products and eight monthly/annual prices, but the current integration still requires a runtime Stripe API credential, webhook endpoint/signing secret, `TRADEOS_APP_URL`, and an active sandbox Customer Portal configuration before end-to-end Checkout/renewal/cancellation evidence can be retained. Live-mode price IDs/secrets must be configured explicitly; production code refuses to fall back to sandbox price IDs.

RC smoke run #10 on 2026-09-02 proved the repaired workflow now passes its
non-production configuration gate without serialized storage-state secrets, but
the owner authentication check still used a stale lifecycle identity and timed
out on successful-login navigation. The bounded follow-up maps owner auth to the
maintained Beta smoke credentials while keeping the field technician password
isolated; this is evidence-fixture maintenance, not a product auth-policy change.

Run #11 then returned a login alert before credential evaluation. A direct
sanitized signup probe reported `SUPABASE_URL is not configured`; the stable
staging backend remained database-ready, isolating the defect to its missing
branch-scoped Supabase issuer URL. The Beta owner and technician now have
confirmed staging Supabase Auth identities mapped to their existing active
owner/technician memberships. The first guarded environment-repair dispatch did
not alter the deployment: Vercel CLI 59.11.2 prompted before `env update` and
rejected the removed `redeploy --yes` option. The workflow now uses the verified
non-interactive update and redeploy contracts. Full lifecycle evidence remains
blocked until the corrected repair dispatch restores the staging backend and the
smoke rerun passes.

Customer magic-link portal implementation is merged, but its merge alone does not constitute beta-readiness evidence. The same applies to other product flows that still require authenticated rendered verification.

## Contractor project-to-job bridge

The authenticated project workspace now has a reachable `Create job` path into `/projects/[id]/jobs/new`. The form resolves the linked customer, reuses saved service addresses, can create a missing service address through the existing CRM contract, and creates the initial Job through the existing authenticated `POST /api/v1/jobs` API before continuing into `/dispatch`. Before any missing-address CRM mutation, the form normalizes and validates the required job title and job type so an invalid job submission cannot leave a newly created service address behind.

This closes the prior UI-only break between approved/billable project work and field execution. It does not add a new Job lifecycle, permission, role, schema, migration, RLS policy, or authentication mechanism; the existing backend service and request-scoped tenant boundary remain authoritative. Repository implementation truth is separate from RC promotion evidence: the full contractor flow still requires retained authenticated proof through payment -> job -> schedule -> dispatch/field progression -> completion plus the required 1440 / 1024 / 768 / 390 viewport evidence.

## RC dashboard schema-drift incident

On 2026-09-01, the production-like Supabase database serving the RC deployment was behind the repository migration head. The API Prisma client queried `estimates.tax_pct` and project-detail financial fields that were absent from the database, causing the estimate queue and one project-detail request to return generic 500 responses while `/dashboard` itself rendered. The authenticated organization, membership, and forced-RLS context were valid; authorization was not bypassed or weakened.

The repository-authoritative migrations from `20260814120000` through `20260831214500` were applied to the canonical RC database and its Prisma migration history was reconciled with the exact repository checksums. This incident also adds structured 5xx request logging and a readiness schema check for dashboard-critical estimate, invoice, and contract columns. The focused application repair is merged as `e09101f6c436f1f5648f2188a9621b5dc1a26477` and the backend is deployed READY as `dpl_2gWxCWF4wbiQS7FBxeu3a522h1VK` at `tradeos-costbook-ocq61wy8f-billykshowalters.vercel.app`; the frontend was correctly unchanged because no web files were modified. Authenticated multi-viewport and contractor-smoke evidence remain outstanding until the runtime-authenticated RC workflow completes and retains its artifacts; no baked browser-state secret is required by that workflow.

## Canonical invoice workspace

The authenticated invoice detail at `/projects/[id]/invoices/[invoiceId]` now follows the canonical Money/Invoice workspace rather than a stack of equally weighted administration cards.

- The page leads with server-derived Invoice total, recorded paid amount/payment count, and balance due. It does not recompute a competing running balance in the browser.
- Billing/customer/job context and work-performed line items remain visible in the main record surface; Invoice activity continues to use the existing sanitized timeline contract.
- When an eligible sent/overdue Invoice has a positive balance, **Record Payment** is the dominant billing action for users whose role matches the backend `billing.write` grant. The existing role-list regression remains locked to the backend permission map.
- Record Payment explicitly means logging money already received. The workspace states that recording a Payment does not mean TradeOS processed the customer's payment.
- Manual `mark paid without recording a payment` and Invoice voiding remain supported existing actions, but are progressively disclosed under **More billing actions** instead of competing with the normal payment-recording path.
- The real Invoice PDF and staff Customer Portal preview remain available from the Document panel. Customer-view telemetry is not claimed because the current product does not record it.
- Draft Invoice send behavior, Payment reconciliation, status derivation, organization/tenant scope, RLS, and backend lifecycle semantics are unchanged.

The Money page's Expense receipt-capture design remains `[TARGET]` in canonical Figma and is not implemented by this slice.

## Customer portal project workspace

The public project workspace at `/customer-portal/projects/[id]` follows the canonical document-focused portal composition without expanding capability. It presents verified customer/project context, the latest shared Proposal and Contract, every returned Invoice, and a Money summary built from active, non-voided Invoice `amount`, `paidAmount`, `balanceDue`, and recorded-payment rows. Voided invoices remain visible as document history but are excluded from current Money totals. Public Proposal review remains read-only. Pending Contracts link to the existing customer-signing route; signed and voided Contracts are described according to their actual status. Messaging, project progress/photos, schedule updates, customer change-order approval, and Pay Now remain unavailable. ADR-010 access-token/session/replay/revocation certification remains a separate evidence lane.

## Current verification surface

Backend commands defined in `app/package.json` include:

- `npm test`
- `npm run test:integration`
- `npm run lint`
- `npm run build`

Frontend commands defined in `web/package.json` include:

- `npm test`
- `npm run lint`
- `npm run build`

Repository governance additionally uses documentation consistency, dependency review, branch-currency/live-reconciliation checks, and PostgreSQL-backed integration/migration rehearsals where applicable.

### Beta contractor vertical regression coverage

`app/tests/beta-vertical-price-transfer.test.ts` chains real `ProposalsService.create()` and `ContractsService.create()` calls (not per-module mocks with independent fixtures) to guard the estimate -> proposal -> contract price and scope transfer, including its tenant-isolation (`orgId`) and `documents.manage` role-guard boundaries. `web/src/app/actions/invoices.test.ts` and `web/src/app/(app)/projects/[id]/invoices/[invoiceId]/page.test.ts` pin `recordInvoicePaymentAction`'s validation/payload/error-handling contract and lock the invoice page's `canRecordPayment` role list to the backend's `billing.write` grant in `app/domain/contracts.ts`. Record-payment UI/API and contract amount/snapshot rendering were already correct; this closes the prior zero-regression-coverage gap on that path. It does not add authenticated browser/Playwright e2e coverage (no such harness exists in this repository) and does not add the `subtotal`/`taxAmount`/`taxPct` fields `Proposal` is still missing, so only a single collapsed `finalPrice` survives estimate -> proposal -> contract.

## Known blockers and unresolved technical debt

- S036's active JobAssignment lookup index is merged in PR #476
  (`96caffc8877f77b96f8c3ae099d147c839be355f`). It targets the S035-observed
  dispatch queue assignment scan with a partial `(org_id, job_id)` index for
  non-removed, non-declined assignments. The migration is repository-complete
  but remains unapplied to production until its attached isolated before/after
  plans, measured write-cost, rollback rehearsal, and production cost budget
  are accepted. The selective synthetic fixture shows a conditional plan
  benefit; the representative fixture does not select the index.
- Persisted organization-wide Costbook pricing-policy/rule governance is not implemented; `/costbook/pricing` remains calculation-only preview behavior.
- Supplier feeds remain review-first and do not auto-apply prices; supplier-SKU matching beyond the ABC Supply sandbox feed's duplicate-SKU skip and further provider-specific connector depth remain future work.
- Athena Costbook writes/autonomous pricing mutation are not implemented.
- Stripe Billing sandbox runtime configuration is incomplete until an API credential, webhook-signing secret, webhook endpoint, app URL, and active Customer Portal configuration are installed and exercised. Stripe Connect/direct contractor customer payments remain a separate follow-up integration and are not provided by PR #491.
- Production environment values, Preview isolation, runtime-authenticated RC sessions, and multi-viewport browser artifacts must be verified externally rather than inferred from repository state.
- Settings brand-asset uploads use a shipped S017 orphan reconciler: stale generated, non-current objects can remain in private Storage until an authorized operator runs the dry-run-by-default cleanup after the 24-hour grace period. No automatic cleanup scheduler exists by design.
- The residential Assembly Catalog pins catalog/recipe metadata and quantities, publishes its NAHB/CSI coverage matrix, validates Cost Item unit/type compatibility on client and server, and installs within an explicit tenant/RLS transaction. Measurement contracts (issue #518 S8, 2026-11-23) formalize the five takeoff families (area, linear, count, volume, allowance) plus mass/time component-rate families, exact area conversions (1 SQ = 100 SF, 1 SY = 9 SF), per-template contract assessment enforced at install through `blockingReasons`, and a pure verified-takeoff-to-assembly-quantity derivation; the persisted takeoff-record connection is a follow-up gated on S065 + S4. The October 2026 browse-facet slice filters the reviewed starter payload by NAHB, CSI division, trade, output unit and tenant installed status; it derives installation status from all active assemblies and resets stale mappings when switching filters. Live tenant isolation coverage for the install flow already exists. Installs accept two optional per-assembly overrides (DEV-17 S10, issue #518): an absolute waste % (`wasteOverridePct`, 0–100) replacing each mapped Material's own waste % on material legs, and a production factor (`productionRateFactor`, greater than 0 and at most 10) multiplying each mapped CostItem's production rate on labor/equipment legs — stored on the Assembly, applied at pricing time through the existing unit-cost resolver, editable after install via PATCH (`null` clears), with recipe quantities never rewritten and child assemblies resolving with their own overrides. An explicit 1440/390px two-role SHA-attested browser evidence workflow is implemented but has not yet run; authenticated evidence and qualified-estimator expansion beyond the 14-recipe baseline remain outstanding; see `docs/architecture/ASSEMBLY_CATALOG_IMPLEMENTATION.md`.

## Canonical sequencing

Numbered-sprint eligibility and ordering are owned by `docs/SPRINT_BACKLOG.md` and the repository reconciliation protocol. `CURRENT_STATE.md` describes implementation truth; it does not override the backlog, readiness plans, ADRs, or completion-evidence records.

## Module documentation

See `docs/modules/` for the maintained domain/module records and `docs/architecture/` for readiness plans, ADRs, and completion evidence.

## Web password recovery

The web forgot-password flow uses Supabase Auth recovery: the recovery request is sent through Supabase, `/auth/confirm` exchanges the PKCE or token-hash link for a server-side session, and the reset form updates the Supabase password. Legacy backend-token reset links remain supported. This avoids requiring the web recovery flow to reach Prisma or the backend Resend adapter.
The callback attaches Supabase recovery session cookies directly to its redirect response before navigating to `/reset-password`, preventing the reset form from losing the recovery session between requests. After a successful exchange it resolves the authenticated Supabase user server-side and stores that verified `user.id` in the short-lived HttpOnly `tradeos-recovery` marker. `/reset-password` requires that same live user before rendering the native form or updating the password, so a stale marker, unrelated sign-in session, or unresolved recovery identity fails closed. Malformed or unrecognized recovery callbacks log only a static diagnostic; recovery query strings, PKCE codes, and token hashes are never written to server logs.

`/reset-password` verifies a valid recovery session server-side (the `tradeos-recovery` cookie set by `/auth/confirm`, or a legacy invite token) before ever rendering the password form. A missing session, or an `?error=` from a failed `/auth/confirm` exchange (expired, reused, or scanner-consumed link), renders a recovery-error card with a link back to `/forgot-password` instead of the form — the form is never shown to a caller without a valid session. `resetPasswordForEmail`, the `/auth/confirm` exchange, and `updateUser` each log their real Supabase error server-side (`console.error`) on failure while returning a generic, safe message to the client. After a successful Supabase recovery update the action deletes the `tradeos-recovery` marker and redirects to `/login`; returning a success state instead re-rendered `/reset-password` without the marker, so the invalid-link card replaced the success message even though the password had changed (#925 staging evidence, 2026-12-14: Resend SMTP delivery `sent`→`delivered` verified, token-hash callback + submit + sign-in with the new password verified, replay denied).

## Today jobsite forecast

The Today overview streams a National Weather Service forecast below the day map for the first active scheduled job with a site address, ordered by start instant from the viewer’s authorized daily schedule. It reuses the map’s Census geocode and sends rounded coordinates to NWS, with a shared ten-second provider deadline and 30-minute revalidation. The card labels the forecast period, temperature, conditions, and any reported precipitation chance and wind. Missing geocodes, provider failures, and expired periods show a local unavailable state. An empty jobsite schedule omits the card. See [Today implementation](architecture/TODAY_2_IMPLEMENTATION.md).

## RC beta evidence validation — 2026-09-05

- Beta Evidence run `33945411532` completed successfully against the approved non-production RC preview with deployment SHA correlation to `ee2300a438311e50f6813510578c125073a1f850`. Authentication, tenant isolation, 1440/1024/768/390 browser captures, downstream contractor workflow, artifact validation, and credential scanning all passed.
- The validated contractor path creates a customer and project, builds and finalizes an estimate, transfers the exact customer-facing price into a proposal, sends and accepts it, creates a contract, and creates an invoice with the accepted `$7,105.07` total.
- RC defects repaired for promotion are browser API proxy path normalization, proposal cents preservation, invoice Decimal-to-number display normalization, and mobile `PageHeader` wrapping that removes 390px horizontal overflow.
- Custom estimate line items are valid without a Costbook source. Migration `20260905050000_allow_custom_estimate_line_items` changes the database invariant from exactly-one-source to at-most-one-source, preserving mutual exclusivity while allowing source-less custom lines.
- Tenant-isolation evidence now asserts denial at the authenticated same-origin API proxy/backend boundary (403/404 required) and treats the browser page as a secondary UX signal, avoiding false failures from Next.js error boundaries that can retain an outer HTTP 200 after a denied server-component fetch.

## Customer portal issuance

The authenticated contractor customer detail workflow now exposes the existing staff portal-link issuance endpoint. Authorized staff can create a single-use, expiring customer-scoped link, copy it once, and share it through the controlled UI. Customer redemption, session scoping, portal reads, and revocation remain on the existing security boundary; email delivery remains follow-up work.


## Today command board

The owner dashboard is now the canonical Today command surface rather than a dashboard-plus-widget-stack. The page-level header identifies Today first, keeps company/freshness context secondary, and the landing route renders one four-part operational rhythm: **Now / Needs you / Coming up / Money**.

- **Now** owns work already moving and normal resumable progression: today's scheduled Jobs, draft/ready Estimates, Continue Working stages, and Project-backed work that is ready to begin estimating.
- **Needs you** is exceptions-only. It currently contains stale Proposal follow-up, overdue Invoice action, persisted blocked Project Tasks, and schedule conflicts for manager-capable sessions; ordinary draft Estimates, non-stale sent Proposals, not-yet-overdue Invoices, and normal next workflow steps do not appear there.
- **Coming up** is sourced from real scheduled Jobs after today's organization-timezone boundary through the end of the backend-provided current-week window. It is not an unscheduled-work or Continue Working bucket.
- **Money** is a receivables summary over canonical Invoice/payment truth. It does not create a parallel Money ledger or link to a nonexistent organization-wide Money route; overdue action stays in Needs you, with direct Invoice detail available when one is loaded.

The previous task board, recent-activity feed, Knowledge Runtime diagnostic card, recent-project lifecycle card, KPI tile wall, and standalone receivables/schedule panels are not rendered below Today. Their dedicated underlying workspaces remain available. The landing page also no longer loads task/activity, Knowledge stats, payment-ledger, or weather data solely for removed dashboard modules. Schedule, Estimate, Proposal, and Invoice source failures degrade locally inside the command surface instead of replacing healthy sections.


## Universal creation entry point

The mobile Control Dock Create action now opens a keyboard-accessible bottom creation sheet instead of navigating directly to project creation. Estimate from scope is the featured first action, followed by Job, Customer, Invoice, Change Order, and Schedule; each option reuses an existing production route and closes the sheet before navigation. The existing More sheet behavior and Control Dock touch targets remain unchanged.


## Estimates primary workflow

Estimates are now a first-class authenticated workspace at `/estimates`, backed by the existing organization estimate queue and linking directly into project estimate builders. Desktop primary navigation keeps Today, Dispatch, Projects, and Estimates visible together; lower-frequency Customers and Costbook remain available in secondary navigation. The universal Create sheet's featured Estimate from scope action lands on project intake with the scope field emphasized and ready for plain-language entry. No estimate or queue API contract changed.


## Estimate workbench composition

The estimate builder now presents a continuous desktop workbench rather than a stack of independent metric and totals cards. A compact summary rail keeps Job Cost, Sell Price, Gross Profit, and Margin visible; the editable line-item workspace receives the dominant area; and the pricing inspector remains sticky beside it. Existing Costbook search, custom lines, pricing mutations, finalization, and estimate state remain unchanged. The mobile staged workflow and contextual Athena/assembly work remain the next estimating pass.


## Mobile estimate stages

The estimate builder provides the canonical mobile staged path—Scope, Items, Price, and Review—rather than collapsing the desktop workbench into one column. Scope is now editable in place and persists through the existing partial Project PATCH using `simpleScope`; the same current draft is passed to contextual Athena. Items remain the single production list and now expose only the source identity the persisted estimate line actually carries: Assembly source, Costbook source, or Custom item. Price keeps the existing authoritative pricing controls. Review remains customer-facing while preserving the real lifecycle: draft estimates finalize first, then create a proposal; the UI does not pretend a draft estimate can directly send a proposal.

Leaving Scope through the dominant Continue action or a stage tab now waits for the existing Project `simpleScope` PATCH when the draft differs from the persisted scope. A failed save keeps the contractor on Scope and surfaces the mutation error, so Review and proposal creation cannot silently use different wording. Each mobile stage keeps one dominant bottom action above the Control Dock with safe-area spacing. Stage language is normalized to Scope → Items → Price → Review with Continue to items / Continue to price / Continue to review. Persisted estimate lines do not currently carry the pre-apply Athena provenance detail, so the Items surface does not fabricate documented/unverified trust badges after apply.

The one-dominant-action pattern is now a shared component, `StickyTaskAction` (`web/src/components/shared/sticky-task-action.tsx`, Figma canonical component node `268:93`, issue #1025): a sticky shell at `bottom-[calc(4.5rem+env(safe-area-inset-bottom))]` (dock height plus safe area) with one full-width primary Button (`min-h-11` 44px target) and an optional supporting hint below it; at `md` and above the shell goes static and unstyled and the button shrinks to its natural width. The Site Visit form's "Finish Visit" action is migrated to it, and the estimate builder's four stage actions (Continue to items / Continue to price / Continue to review / Finalize estimate) are converged onto it (DES-10-F6), replacing the local `EstimateStageAction` fixed-position duplicate; labels, order, and gating are unchanged, and the `pb-24` clearance padding the fixed shell needed is removed with it. The Athena workspace composer is intentionally not migrated — assessed 2026-11-23 after #1029 merged and it does not fit: it is a multi-element form (Textarea + Send + scope disclosure), not a single dominant action; StickyTaskAction has no slot for the input, its shell wraps only the action while the composer sticks as a whole form, and the composer has two sticky modes (page and sheet) where the component expresses one. Figma's 36px button / 8px centered hint are converged to the production 44px target and `text-xs` muted hint style.

## Contextual Athena in estimating

The estimate builder includes an embedded Athena context panel beside the desktop pricing inspector and within the mobile Scope stage. It uses the existing reviewable suggestion contract to surface assembly and Costbook matches, confidence, provenance warnings, and explicit setup-required states without applying anything automatically. The full review route now uses contractor-facing Athena terminology while the internal API/type names remain unchanged. Estimate Engine mutations remain authoritative.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:3ef1395cbb64d988feb45a9cdd7c565dd9a341cb46b740ab27e1c3e921414854 -->

The canonical one-question interaction was still a gap when this mobile workspace update landed. See [DES-10-F1](#estimate-scope-clarification--des-10-f1-merged-staging-acceptance-pending) for the merged footing clarification and pending staging evidence.

<!-- /coderabbit-ai-generated:v1 -->

## Contextual Athena provenance clarification

Contextual Athena now labels legacy Costbook matches as “Unverified pricing” in addition to placeholder pricing warnings, matching the full AI Estimate Assist provenance language. This is presentation-only; source trust remains review-first and no estimate records are applied automatically.

## Assembly pre-install cost preview

The starter assembly mapper now provides a read-only pre-install cost preview after every required slot is mapped. It resolves each selected same-organization Cost Item through the existing unit-cost endpoint, shows cost per assembly unit, accepts an output quantity for a job-cost estimate, and exposes loading/unavailable states. Preview failures now include an explicit retry action with an in-progress label; install remains gated until a finite, nonnegative preview resolves, including after a retry. The retry target is at least 44px high on mobile, retains the compact desktop size, and exposes progress through a dynamic accessible name and persistent polite status region. The preview does not create, mutate, or apply pricing; installation remains an explicit review-first action.

## Starter-catalog bulk mapping reuse (DEV-17 S9, issue #518)

The starter assembly mapper now offers a "Reuse mapping from an installed assembly" block above the per-slot mapping list. Choosing an installed template assembly and applying its mapping suggests one Cost Item per target slot — the first source item, in source-item order, that passes the same per-slot unit/kind compatibility check the install path enforces. A Cost Item is suggested for at most one slot; slots with no compatible source item stay unmapped with a reason, and slots the estimator already mapped by hand are never overwritten. The suggestions endpoint (`GET .../starter-catalog/:templateId/mapping-suggestions`, `costbook.read`) is read-only and org-scoped: inactive items, child-assembly items, and foreign-tenant Cost Items are never suggested, and installation still goes through the unchanged install contract with its full re-validation. No migration and no install-path change.

## S064 embedded Assembly Picker — active implementation

The Estimate Items picker now treats assemblies as a first-class embedded estimating choice rather than a bare search result. Installed organization assemblies can resolve their current unit cost and a bounded component preview through the existing Costbook assembly APIs; the picker shows the selected quantity's estimated job cost, persisted assembly identity, and an explicit provenance/trust note before the contractor chooses **Add**. The authoritative write remains the existing Estimate Engine line-item endpoint, and a successful add invalidates the current estimate query so Items and totals refresh in place.

The same search now includes TradeOS starter assembly recipes that are not already installed. These results are explicitly labeled **Setup required** and expose the recipe slots/quantities and reviewed starter-catalog provenance. Each slot can be mapped inline to an active compatible Costbook item; duplicate or unit/type-incompatible mappings fail closed, mapped Cost Items resolve a read-only pre-install cost preview, and installation uses the existing tenant-scoped starter-catalog install contract. Installation does not write the estimate line: after install the picker converts to the real organization assembly, resolves its current assembly cost, and still requires the contractor to use the separate explicit **Add** action. TradeOS does not invent Cost Item mappings or a price. Core S064 search → setup → preview → install → explicit add → refresh behavior is now implemented on PR #624; final verification, responsive evidence, and any reproduced defects remain before completion.

## Sprint execution / certification separation — 2026-10-02

External browser/deployment availability is no longer a global development mutex. When a sprint's implementation is merged and repository-verified but its final authenticated evidence is blocked only by the non-production evidence environment, that sprint remains incomplete (`IN_REVIEW`) and release certification stays blocked, while independent downstream implementation may continue against the landed contract. Reproduced product defects and auth/RBAC/RLS, tenant-isolation, schema/migration, financial-correctness, or unresolved product-policy failures remain hard blockers and are not covered by this exception.

Under this rule S053 remains `IN_REVIEW` until its full authenticated browser run passes; S064 is the current `READY` implementation sprint. No S053 release-certification claim is implied.

## S053 structured estimate-assist

The estimate-assist frontend now stages structured scope-to-estimate drafts through the existing `/ai-estimator/draft` and `/ai-estimator/apply` contracts. Draft generation remains review-only; accepted lines retain backend review-token, draft-status, organization-target, idempotency, and Estimate Engine safeguards. Authenticated browser certification at 1440/768/390 remains pending.


## Schedule / Dispatch workspace

The existing authenticated `/dispatch` route now defaults to the current contract-backed Schedule workspace rather than the legacy attention table. Plain `/dispatch` renders the organization-timezone-aware Day view; `?mode=week` uses the backend-provided week boundary; and `?mode=crew` groups real scheduled work using stable sorted technician identities while displaying technician names. All three views are derived from `GET /api/v1/jobs` plus `GET /api/v1/jobs/dispatch-summary`; they do not maintain a second client calendar store.

A persistent Unscheduled tray comes from the existing Job `unscheduled` state and visibly discloses its six-row display bound when more Jobs exist. Schedule cards reuse the existing dispatcher actions for assignment, schedule/reschedule, dispatch, conflict preview, and authorized override behavior. The prior attention/all/invoice-ready work queue remains available through `/dispatch?view=...`; attention pagination keeps an explicit queue discriminator so page-one navigation does not fall back to the Day board.

This is an interim production composition, not a claim that Schedule has an approved canonical calendar-grade visual. `.stitch/DESIGN.md` still classifies Schedule visual authority as partial/pending approval. The UI does not imply drag/drop persistence, GPS/live location, route optimization, external calendar synchronization, or automatic conflict resolution. The current dispatcher assignment editor still requires a technician user UUID because the only existing organization-member list exposed to the web Settings contract is owner/admin-only; widening that read boundary is not part of this slice.

## Mobile Field Workspace

The mobile technician field workspace now presents today's assigned jobs through a current-job-first mobile layout with schedule/arrival context, service address directions, job briefing, bounded lifecycle actions, equipment disclosure, and a dedicated report-back notes area. This remains a frontend refinement over the existing authenticated technician and job APIs; no new backend endpoint or data model is introduced.

Current-job selection is lifecycle-aware: On site, Traveling, Paused, and Dispatched work ranks ahead of Scheduled/Unscheduled and terminal Completed/Cancelled records while preserving the server's existing schedule ordering inside a lifecycle tier. The selected-job workspace uses a section landmark inside the app shell rather than nesting a second `main`, and the dominant mobile lifecycle action is viewport-fixed above the Control Dock so it remains reachable while the technician moves through briefing and report-back content.


## UI branch reconciliation — 2026-10-02

A current-`main` reconciliation pass recovered four contractor-facing UI slices from stale branches without merging obsolete branch history:

- Estimate Workspace contextual Athena suggestions remain review-first and can now be explicitly added to the current estimate; a successful acceptance refreshes the estimate Items/totals on desktop and mobile.
- Universal Create preserves current Project context for Job, Invoice, and Change Order creation, otherwise routes through an intent-aware Project chooser; Schedule opens real unscheduled work and Ask Athena carries current page/Project context only when Athena is enabled.
- Athena Workspace uses the focused two-column hierarchy from the later UI polish pass without replacing the recovered canonical workspace.
- Schedule/Dispatch presents the same real Jobs and conflict-aware actions with a flatter action-workspace hierarchy rather than nested card chrome.

The older `feature/ui-review-mobile-field-workspace`, `feat/canonical-athena-workspace`, and `feat/canonical-crm-workspace` branches were not merged wholesale: current `main` already contains newer Field Workspace behavior and the recovered Athena/CRM implementations from PRs #588 and #587.


## S062 Universal Create reconciliation — 2026-10-02

PR #615 merged the shared Universal Create route contract and context-aware entry routing. Current `main` now keeps existing Project context for Job, Invoice, and Change Order entry, routes context-free versions through the Project chooser, opens Schedule on the real unscheduled queue, and carries current page/Project context into Athena when enabled.

S062 is implemented on `main` through merged PR #629 for the two authorized continuity gaps:
- Customer creation now keeps the exact persisted Customer returned by the existing CRM create route and uses that server-owned id to continue into `/customers/{customerId}`; duplicate-review and tenant/auth behavior are unchanged.
- Context-free Create → Job now preserves only the validated `job` continuation through Project creation and redirects the newly created Project into `/projects/{projectId}/jobs/new`. Estimate continuation remains unchanged, and invoice/change-order creation behavior is not broadened.

The implementation reuses the existing CRM/Project APIs and Universal Create destination helper; it adds no backend route, schema, migration, auth/RBAC/RLS, billing, or payment change. Focused unit coverage pins created-Customer identity handoff and allowed new-Project continuation intents. The implementation PR merged as `6f6a0a6567c1413c837afc86b943c1c45f5f03e0` after exact-head Web/docs/governance checks passed. S062 remains `IN_REVIEW` until authenticated browser, permission/tenant-negative, and state-refresh evidence for its owned journey is retained. S052/S056/S058 remain separate release-certification prerequisites; no browser-certified release claim follows from this merge.


## S063 CRM continuity readiness — 2026-10-03

The existing Project-backed Lead and Site Visit flow (PR #582), Customer connection (PR #586), and /crm operating overview (PR #587) are already on main. S063 must extend those sources. Today /crm shows the first Project per mobile pipeline lane, up to five per desktop lane, and the first five incomplete Project Tasks. Its task DTO carries assignedTo but the overview does not show ownership. Proposal Sent and Awarded are already derived from Proposal/Project truth; CRM does not own acceptance mutations. Merged PR #631 (`b25988a11a3a4b62551f5bc3091f5fd298da6684`) implements complete bounded access/navigation, truthful existing Task ownership, and awarded-Project handoff. The branch displays all loaded follow-ups (the API read remains capped at 50), makes every loaded pipeline Project reachable on desktop/mobile, links Task rows to the Project Tasks tab, and labels Awarded links as canonical Project destinations. No new CRM persistence or lifecycle is authorized. The code is merged; authenticated browser/permission/refresh certification remains outstanding.

## S061 Today structural completion reconciliation — 2026-10-02

PR #585 already shipped the canonical Today page structure now present on current `main`: `OwnerDashboardHeader` plus one `TodayCommandBoard` with **Now / Needs you / Coming up / Money**. The old repeated task/activity/Knowledge/KPI/widget regions are absent, compact action rows remain the dominant interaction, and unavailable/partial data stays explicit. S061 is implementation-complete but remains `IN_REVIEW` until S060 supplies its separate live-data/multi-viewport release certification.


## S052 Customer → Project certification harness merged — 2026-10-03

The Customer/ServiceAddress/Project implementation needed for S052 remains the merged PR #586/#629 contract. Certification PR #637 merged as `16d297f70e8bd0d2e89b3506e06cd04cbfbd3a60` after exact-head required CI, branch currency, security/governance checks, and all review conversations passed or were resolved. The bounded harness on `main` now provides the opt-in `s052` selector, exact deployed-SHA correlation, owner Customer create/update + ServiceAddress + duplicate/validation + Customer-linked Project persistence/reload assertions, synthetic admin Customer→Project evidence at 1440/768/390, inactive-membership denial, foreign Customer/Project tenant probes, and fail-closed artifact validation.

S052 remains `IN_REVIEW`. No retained full non-production `s052` run has passed yet. At post-merge reconciliation the frontend deployment created for exact merge SHA `16d297f70e8bd0d2e89b3506e06cd04cbfbd3a60` was canceled, while the available staging frontend remained on an older SHA; dedicated synthetic admin/inactive and foreign-tenant fixture availability also cannot be established through the available secret-safe integrations. This is an external certification-evidence gap, not evidence of a product failure.


## Costbook Data Foundation — 2026-10-02

Founder-requested Costbook data-foundation work extends the existing Costbook and does not change numbered sprint status. Reconnaissance confirmed that the current Supplier, SupplierProduct, SupplierPriceObservation, LaborRate, Assembly/AssemblyItem, MaterialPriceAudit, research-candidate, and EstimateLineItem snapshot systems are the implementation base rather than targets for replacement.

Merged PR #628 (`8d37fdbe146a4b45c40c1d58a4c1e5678eee14cf`) adds the 12-item canonical pilot registry around `SupplierProduct.canonicalMaterialKey`, a precision-first deterministic supplier matcher/review flow, append-oriented supplier observation imports, a pure trust-first PriceResolver, and read-only `GET /api/v1/costbook/pricing/resolve`. The resolver returns provenance, confidence, freshness, alternatives, and a reason for selection. Current regional supplier observations are conservatively classified as retail validation rather than being upgraded to account or negotiated pricing. Explicit organization filtering remains in the service query and existing forced RLS remains the database boundary.

Costbook source metadata follow-up (2026-11-17): the resolver response now preserves the observation's recorded market code, city, state, and postal code for the selected evidence and alternatives. Missing fields remain null; the resolver does not infer a region from partial location data. Existing freshness classification is unchanged. Estimate-facing use and freshness policy still require verification and approved product decisions before this queue item can be completed.

The BLS slice reuses the existing Costbook research-candidate review system. It records Terre Haute OEWS area `0045460` with Clay, Sullivan, Vermillion, and Vigo counties, expands the validated core-trade mean/median evidence without inventing missing percentiles, implements Terre Haute → Indiana → national benchmark fallback, and models June 2026 ECEC construction benefits only as an explicitly inferred national burden input. BLS evidence still cannot become a customer bill rate automatically.

This slice does not add QBO, ABC, 1build, retail scraping, automatic price application, a second Costbook catalog, a second assembly model, or a second Estimate snapshot system. Existing consumed Estimate pricing remains historical through persisted EstimateLineItem values.


## Costbook normalization: NAHB phases + material classification codes — 2026-10-08

Merged PR #694 (`fd1e6479968fe890db2e9ffedef0af41c11e6827`) established the founder-approved Costbook normalization and nullable material-code contract. Runtime migration deployment and tenant backfill remain separate verification boundaries:

- All 88 `TradeosAssembly` entries now carry `nahbPhase` (`"1000"`–`"6000"`, NAHB job-cost build sequence) alongside the preserved `csiDivision`; new `tradeosAssembliesByNahbPhase` helper and `NAHB_PHASE_TITLES`/`isNahbPhase` in `app/modules/costbook/tradeosAssemblies.ts`. Distribution: 13/11/10/16/38 across phases 1000–5000; 6000 intentionally empty (completion/inspection is not assembly work).
- Migration `20261008132000_add_material_classification_codes` adds nullable `omniclass_23` and `unspsc` to `materials` plus an index; no NOT NULL, no backfill, existing import/pricing paths untouched. Material create/update/bulk-import accept both codes and the DTO returns them (`unspsc` validated as 8-digit at the API boundary).
- New `app/modules/costbook/canonicalMaterialCodes.ts`: `CANONICAL_MATERIAL_CODES` keyed by static-corpus `canonicalKey` with mapped/ambiguous/unmapped statuses, provenance, deterministic backfill queue, and coverage helpers. Verified coverage is deliberately progressive: 17 roofing/exterior materials use UNSPSC Codeset v8.1201 (e.g. shingles → `30151508`, siding → `30151802`, gutters → `30151703`), plus three governed untreated SPF 2×4 framing-stud keys use `30103605` (`Wood planks`) from the published UNSPSC v17.1001 detailed list. Treated, engineered, and otherwise ambiguous lumber remains unmapped; 7 roofing/exterior entries remain explicitly ambiguous and never silently merge. OmniClass 23 codes are pending verification against the CSI publication.
- **2026-10-08 five-family backfill (merged follow-up):** the full research program landed in `CANONICAL_MATERIAL_CODES` — 397 new rows (319 mapped, 78 ambiguous), all read from UNSPSC Codeset v8.1201, zero invented: framing lumber (83 → `30103603`), engineered lumber (27 → `30103601/602/606/607`), fasteners (109 → 17 verified fastener commodities), concrete/masonry (62 → 5 verified commodities), insulation (116 → `30141503/504/506/507`). Codeset gaps (bagged concrete mix, grout, pavers, housewrap/WRB, tapes, baffles) stay ambiguous with empty code fields and documented reasons. Map now holds 425 entries; 267 map to keys in the static corpus (74 greenfield framing/engineered keys are canonical-ready but not in the corpus yet). Packages live under `docs/research/costbook-classification-backfill/`.
- **Sheathing backfill (2026-10-18 research package):** 63 more rows landed in `CANONICAL_MATERIAL_CODES` — 62 mapped to UNSPSC `30103604` "Wood sheathing or sheets" (OSB, softwood plywood, ZIP and radiant-barrier panels, subfloor and underlayment panels), all UNSPSC Codeset v8.1201, zero invented; commodity rests on the 2026-10-08 full class-30103600 codeset read. One key stays ambiguous with an empty code field: `SHEATHING-DENSGLASS-1_2-4X8` (glass-mat gypsum sheathing — not a wood product; no verified gypsum-panel commodity yet, recorded for a future gypsum/drywall pass). Map now holds 491 entries; 347 mapped / 69 ambiguous against the static corpus. Package: `sheathing-classifications.csv` + `sheathing-verification-report.md` under `docs/research/costbook-classification-backfill/`.
- Classification-assisted matching in `canonicalProductMatcher.ts`: supplier-carried UNSPSC/OmniClass codes confirm an already-strong text match, narrow weak matches to human review, and downgrade code conflicts to human review (duplicate/misattribution prevention). With no codes present, matcher behavior is byte-identical to before.


### Material classification visibility in Costbook Materials — PR #696

The bounded web UI slice adds nullable `omniclass23` and `unspsc` fields to
the web Material DTO, then renders stored codes in the existing
`MaterialsCatalog` on both desktop and mobile through
`MaterialClassification`. A Material with at least one populated code shows
"Classification codes recorded"; with both code fields explicitly absent (null) it shows "Classification
unmapped"; if either field is missing from an older API response and no
other recorded code is available, it shows "Classification unavailable".
None of these labels means the product identity, supplier price, source
publication, or unit conversion has been verified. Supplier/date evidence
continues to use the existing `PricingProvenance` component.

This is read-only. Material create/edit requests, organization permission
checks, supplier price review, pricing engine, and estimate snapshots are
unchanged. The web type accepts missing code fields during phased runtime
rollout. Live migration/backfill, authenticated responsive browser evidence,
and hosted checks require separate verification; the Figma target designs do
not establish backend capability.


## ABC Supply SKU onboarding / live-price evidence (PR #701, 2026-10-09)

Branch `feat/abc-supply-reviewed-material-pilot` proposes a single-product,
operator-reviewed ABC SupplierProduct → Material activation. The operator defaults
to read-only; any mutation requires a validated active owner/admin Costbook
membership, exact product-key/SKU/unit acknowledgements, a separate explicitly
approved baseline price, and an atomic audit/linking transaction. The existing
supplier-worker review queue, rather than automatic price mutation, remains
authoritative. ABC Price Items response lines are additionally checked for
known request ID, matching SKU, USD denomination and representable precision.

**Production database read-only evidence, 2026-10-09:** six Supplier rows,
510 SupplierProducts, 510 SupplierPriceObservations, zero Materials, zero
SupplierPriceUpdates. All 510 observations are ABC Supply **static 2026-09-14
source data**, occupying source rows 1–510; 165 ABC products carry SKUs and none
is linked to a Material. The complete checked-in dataset expects 584 ABC /
3,188 total products. The governed bulk seed is therefore incomplete. A
successful supplier cron with `proposed: 0` does not prove ABC Pricing was
contacted. No new token refresh, real ABC quote, seed, Material write, queue
approval or production deployment was performed for PR #701.

Pending after code review: finish idempotent restricted-role import and verify
3,188 records; manually select one genuinely sandbox-quotable SKU and independently
approved baseline cost; verify unit compatibility; run explicit single-product
activation; trigger protected cron; check for an attributed, tenant-scoped
**pending** proposal and provider token continuity; have a human review before
any Material update. Vercel environment listing returned HTTP 403 in this
inspection, so configuration completeness was not independently verified.
See `docs/operations/ABC_SUPPLY_LIVE_PRICING_PILOT.md`.

## Davis-Bacon SAM.gov wage-feed integration (PR #700, pending)

Implements key-free determination discovery and per-revision document parsing with org-scoped `davis_bacon_determinations` and `davis_bacon_rates`. A composite `(determination_id, org_id)` FK prevents a rate from pointing across tenants; active county coverage is reconciled on complete discovery. SAM.gov downloads execute outside the short RLS-backed persistence transactions. The protected cron reports per-document failures as failures. This feed is **not production verified** until migration and live two-tenant RLS tests pass on seeded staging; it does not approve prices or alter material costs.


## ABC Supply Product API catalog — issue #735 proposed code, not live verified (2026-10-13)

A bounded first-slice implementation is proposed on
`feat/abc-catalog-provider-backed-browse-735`: sandbox
`client_credentials`/`product.read` with bearer-token separation from
existing user-present customer pricing, read-only provider-page validation,
rate/backoff handling, and server-side paginated authenticated Costbook browse.
The route is disabled by default and writes no SupplierProduct, Material,
SupplierPriceObservation, CostItem, or Estimate records. All returned products
are labeled unpriced; the browser surfaces no false current/local pricing.
Tests are proposed but CI/runtime evidence is required before marking shipped.

The requested permanent, indexed 200k+ shared catalog replication and delta
synchronization are **not implemented**. ABC API Terms (Apr 9, 2026) prohibit
building a database or permanent copy of content without express permission
and restrict caching; obtain written ABC approval (storage, retention, search
display, image use, deletion/inactive semantics) before that persistence slice.
Existing September research-seed ABC rows must not be counted as an authenticated
Get All Items import. No verified live item count, user-authorized positive
customer quote, database import, deployed UI, or estimate-from-live-ABC test
is claimed for issue #735. Provider-backed browse is not the final acceptance
of the founder's full-catalog mission.


## ABC Supply Product API real-sandbox verification — proposed follow-up (2026-10-13)

PR #736 is merged on `main` as `e3e8a872227e7a52cad3a216e357a88f3c03f760`; its provider-backed catalog browse remains disabled until intentionally configured. The next bounded branch `feat/abc-catalog-live-sandbox-proof-735` adds a manual guarded sandbox Product API proof. It will verify `client_credentials`/`product.read` and one or two real pages, then report only provider totals and checked in-memory identity counts; it never stores catalog data, changes Materials, or requests customer-specific prices.

Until a **successful manual Actions run** using authorized credentials exists, no live sandbox item totals, imported records, checked branch availability, deployed browse URL, or verified positive customer price should be claimed. The separate ABC Terms permission for permanent replicated catalog storage remains pending. Full data ingestion and incremental sync are not complete.


## ABC Supply on-demand product detail — proposed issue #735 slice (2026-10-13)

The branch `feat/abc-catalog-product-detail-735` extends the merged read-only `AbcCatalogClient` with the provider's documented sandbox `GET /api/product/v1/items/{itemNumber}` endpoint (with variation and same-family embedding). The authenticated Costbook detail surface, linked from ABC catalog search, displays exact item identity, provider product hierarchy, UOM options, nested length variations, related family records, and Prop65 warnings without inventing missing attributes. Only Active items with exact matching item numbers may be displayed. This route shares the existing ABC catalog global rate budget, respects the disabled-by-default browse gate, and does not make Material, CostItem, SupplierPriceObservation, Estimate or customer-pricing writes. Branch/customer availability is deliberately `not-verified` until user-present account and branch authorization.

This is code proposed for CI/review, **not** proof of a successful Get Item sandbox call, complete catalog import, live price, or deployed browser. ABC permission for durable catalog replication/display and the manual product.read live proof remain independent gates.

## ABC hierarchy browser — issue #735 follow-up

Following merge of #737 and independently merged #738 (on-demand Get Item), branch `feat/abc-hierarchy-browser-735` adds the separate **Get Product Hierarchy** read path and web screen. It supplies six official ABC category code/label levels with pagination, supplier-sourced only; TradeOS Costbook will link to it from the sandbox catalog. The feature is disabled by default and uses the same sandbox TPA `product.read` read credentials, Costbook permission, rate limit, and no-persistence contract as the existing browsable product list. This does not import, index, or license the full ABC catalog, prove a live provider call, expose branch-specific availability, or complete pricing-to-estimate. CI and authorized hosted browser evidence remain pending until verified.

## ABC branch ordering eligibility — issue #735 proposed continuation

On branch `feat/abc-branch-order-availability-735`, TradeOS adds a sandbox-only, provider-backed Get Item Availability read and a contextual product detail link. The ABC response lists branches at which an item can be ordered and its provider-listed dimensional lengths. It does **not** represent on-hand inventory stock, specific customer's Ship-To approval, a Price Items quote, verified material price, or persistent catalog synchronization. The same catalog feature flag, `costbook.read` permission, global rate limiter, and server `product.read` token govern the read; no supplier responses are cached or written to the database.

Until exact-head CI, real ABC sandbox integration and authenticated hosted UI evidence run, this is unproven against genuine provider availability. ABC data-copy rights and user-present customer-specific pricing remain external blockers. Issue #735 stays open.


## Costbook picker control ergonomics — 2026-10-23

The existing embedded Costbook/assembly catalog picker now uses 44px search,
Section and Quantity inputs below 1024px (32px text inputs at larger widths),
plus 44px Add, Clear, native cost-type Select and Taxable label targets. Shared
primitives and their defaults are unchanged. Search, preview gates, mapping,
mutation payloads, explicit Estimate Add, retained errors and reset behavior
remain the existing source contract.

The isolated `tests/components/catalog-item-controls.spec.ts` mounts the actual
production picker, React Query, Base UI components and Tailwind at four widths.
It exercises focus/keyboard selection, failed stored-cost preview, Clear with
retained non-default values, quantity validation, non-default Add payload,
pending/failure/retry and confirmed-success reset using synthetic transport.
This harness does not prove authenticated persistence, tenant isolation, live
supplier pricing, or full illustrated-shell parity. Current-head test results
are recorded in the PR and Figma handoff, not inferred from source assertions.

## Assigned-job task visibility (Today follow-up, 2026-10-27)

`GET /api/v1/projects/assigned-job-tasks?limit=50` returns open shared tasks
attached to the authenticated user's actively assigned, non-archived, nonterminal
Jobs. The controller derives organization and user identity from authentication;
unknown query keys and limits outside 1–50 are rejected. The service additionally
filters Project and Job tenant ownership and active (not removed or declined)
JobAssignments, under the existing forced RLS session. This projects the same
tasks already exposed by an authorized Job detail read; it grants no writes.

Technician Today uses this endpoint rather than the organization task queue.
Shared tasks appear in Work, with blocked/overdue tasks in Needs You and due-day
counts using stored calendar dates. Free-text `assignedTo` remains display-only,
not personal authorization. Field rows open `/field?job=…`; the existing Field
workspace now displays Job DTO tasks and directs progress reports to Job notes.
Task status edits retain existing office permissions. Results at the 50-row cap
are explicitly partial; a task-source failure leaves job scheduling usable and
task counts unknown. No schema, RLS policy or mutation authority changed.

## Today routine follow-up recovery (2026-10-27)

The existing `tradeos.athena.tools.office.create-follow-up` tool now advertises
optional action-engine idempotency. Previously its `not_supported` metadata
bypassed reservation even when the Workspace supplied a stable retry key, so
an ambiguous-response retry could create a second task. Keyed calls now reuse
the existing durable receipt scoped by tenant, actor, tool and version, with
canonical validated-input binding. A changed input under the same key fails
closed. Unkeyed legacy callers retain their previous behavior.

This repairs execution recovery for an existing low-risk internal task tool;
it does not send customer messages or grant new permissions. `crm.write`,
resource/service tenant checks, RLS, audits and all approval policies remain
unchanged. High-risk confirmation/resume is still a separate contract; this
change does not turn an approval state into success or resubmit restricted
actions. Action-engine dispatch is required for receipt guarantees; calling
the service or tool handler directly does not provide deduplication.

## Personal field-task ownership and status updates (2026-10-27)

Implementation on `feat/field-task-ownership` adds nullable
`ProjectTask.assignedUserId` (user FK, no name-based backfill). Shared job tasks
remain readable. Only the authenticated technician personally assigned by user
ID, with an active non-declined JobAssignment on a nonterminal/unarchived Job,
may use `PATCH /api/v1/jobs/:jobId/tasks/:taskId/status`. The strict payload is
status plus mandatory expectedUpdatedAt. The transaction locks Job/assignment
rows, checks tenant/identity/revision, updates atomically and records activity.
Stale saves return 409; invisible/not-assigned records return 404.

The migration removes technicians from the historical broad project-task write
policy (whose generic helper includes technicians), adds a narrowly scoped RLS
update policy, and restricts technician updates to status/timestamps with an
immutable-column trigger. DB-controlled timestamps retain millisecond revision
precision. Technician task create/delete/reassignment remains denied.

Owner/admin/dispatcher may create or revise explicit assignment through the
Project Tasks forms and the existing guarded generic PATCH. The new scoped
`GET /api/v1/projects/:id/task-assignees` returns only permitted active-member
choices and a server-derived capability. Legacy estimator ordinary task writes
are preserved; this new identity-administration capability is not silently
granted. Existing office status/title/note updates do not revalidate historical
assignment eligibility unless identity or Job linkage changes.

Today and Field job details return a server-derived canUpdateStatus flag based
on the actual auth role, not the normalized settings presentation role. Only
explicit nonempty matching identity, revision and capability enable the shared
status editor; older/partial responses fail closed. UI saves use the narrow
Job endpoint and verify record/project/Job/status before showing success.
Assignment changes refresh the source and operational routes. No optimistic
queue dismissal, automatic retry, financial change or production migration.

This is a schema/RLS change requiring governed review and migration rehearsal
before activation. Unit/type/build and hosted PostgreSQL/browser results must
be recorded from the final head; authored tests alone are not certification.

## Step 9 accepted-proposal field handoff — PR #810 (unmerged)

A proposed, separate branch closes the missing accepted Proposal → tracked Job
link: a manager selects the customer's ServiceAddress; the backend creates
one unscheduled Job, preserves accepted proposal scope and price as an immutable
JSON baseline and returns the existing job on retries. The workflow remains
behind an additive DB migration, exact-head CI, authorized staging and
authenticated end-to-end evidence. **This is not shipped or production
certified**, and it does not automatically assign a crew, sign a contract,
create invoices or change accepted prices. See `docs/modules/jobs-and-scheduling.md`.

### Step 9 approved Job display (PR #810, proposed)

The unmerged accepted-proposal handoff branch also adds a manager-only Job approval-baseline detail page, linked from the successful conversion, with source proposal provenance and immutable scope/price/terms. It remains unshipped pending exact-head CI, staging migration, and authenticated browser evidence.

### Pending P0 staging migration-history reconciliation — 2026-10-28

PR for issue #811 proposes a protected, staging-only reconciliation of the already-executed invoice expand migration. Direct evidence: Supabase migration history stores the exact executable SQL used by the tracked Prisma file (comments differ); staging has 46 applied Prisma migrations, 0 unfinished, and 42 invoice rows with matching old/new monetary values. The workflow is **not merged or executed** by this documentation change. The later invoice contract migration remains blocked pending proof all legacy writers are retired. No production migration or staging schema deployment is certified.

The follow-up staging migration workflow now proposes a hard stop on the destructive invoice contract phase until the protected Environment holds a matching approved retired-writers SHA and a separate exact dispatch confirmation. Neither this gate nor the history reconciliation has been merged or executed at this point.

### Proposal draft create idempotency — merged PR #819 (2026-10-29)

PR #819 merged to `main` as `bc85a503025be60c6ff472a03a17fa34c0565ec8` from reviewed head `895115789a80934aad75201889ea3c22845df77b`. Proposal Review sends a per-attempt UUID in `Idempotency-Key`; the authenticated API derives the organization-scoped Project, stores a canonical SHA-256 request fingerprint, and enforces one row per `(project_id, idempotency_key)`. A new draft returns `201`; the same key and canonical payload replay the original proposal with `200` and `Idempotency-Replayed: true`; changed payload under the same key returns `409`. Keyless legacy clients remain compatible without deduplication. The additive migration adds nullable key/hash fields, a paired-null constraint and project-scoped unique index; auth, tenant context, RLS, permissions, price derivation and separate proposal-send behavior are unchanged.

The client retains its UUID across server-action errors. A full reload seeds a new key, so the existing authenticated Project proposals list remains the recovery path. There is no status lookup endpoint or automatic retry. Exact PR-head verification passed: App/Web unit and integration tests, typecheck/build/lint, PostgreSQL migration/RLS rehearsal, Docs consistency (#4755, #4758–#4760), live docs reconciliation, governance, branch currency and dependency review. PostgreSQL concurrency coverage verified four same-key requests under request-scoped RLS: one insert, three replays, one persisted proposal. The merge is verified on `main`; this is **Implemented**, not evidence of production deployment. The protected production migration has not been executed, and authenticated production/browser behavior is not certified.

## P0 Team & Time schema and RLS remediation — 2026-10-30 (PR #827, draft)

The staging-only Supabase Team & Time table migrations were formerly missing from repository migration history. This branch adds tracked Prisma equivalents `20261030004500_team_time_foundation` and `20261030005500_team_time_integrity` before `20261030010000_force_team_time_rls`; missing tables now FAIL the FORCE migration instead of marking a no-op applied. Existing tables are preserved and no anon/authenticated access grants or tenant policies are added. Deployed staging Edge Function v6 is the source baseline for a not-yet-deployed paginated candidate at `supabase/functions/team-time/index.ts`, tested with synthetic authenticated caller/membership/job/shift requests and 201-shift/oversized-workspace regressions.

Crucial boundary: the live Edge Function uses a server-side Supabase **service-role** key (BYPASSRLS). FORCE does not change that and is not sufficient for service-role tenant isolation. Explicit organization, membership, assignment and shift checks are the actual function authorization gates; new tests verify denial paths. Staging currently has ENABLED but not FORCED RLS and zero policies. All migrations and function snapshot are source-only pending exact-head CI, review and protected staging approval. Production Team & Time remains disabled; no runtime deployment is claimed.

## Accepted-scope fallback repair — 2026-10-30

#837 review identified a mutable Project scope fallback in the shared #810 Job
conversion source. Three regression cases reproduced it for null, empty and
whitespace proposal scope. The bounded repair rejects those new conversions
with HTTP 409 and preserves existing-Job retries; it changes no schema, roles,
workflow or deployment settings. New-head hosted checks remain required.
The founder directed #810 ready for review; staging binding attestation,
API-first #837 promotion, matching web deployment, authenticated step-9 and
release review still gate release. Undrafting does not certify acceptance.

## Project WorkspaceHeader convergence — PR #844

PR #844 (`feat/figma-workspace-header`) proposes a responsive visual convergence of the existing project detail header with Figma master file `xImUa9CYUjx3Cb3zTrkfnY`, node `15:32`. It keeps project-specific status, current metadata, existing actions and back navigation; it introduces no shared universal header, data behavior, or persistence. The PR is open and this change is not merged or deployed.

## Project edit page wiring — PR pending (2026-10-31)

A staging acceptance test (2026-10-31) proved the project overview exposed no way to edit a project: the existing `EditProjectForm` (name, job type, site address, simple scope) was imported nowhere, so the established update path (`updateProjectAction` → PATCH `/api/v1/projects/:id`, requiring `crm.write` and tenant scope) was unreachable from the UI. This change wires it up without new backend work: a new `/projects/[id]/edit` page renders the existing form behind the shared `PageHeader` with breadcrumbs back to the project, an "Edit project" link appears in the lead overview header action row and in the workspace header actions, both gated on the existing write-role set (owner/admin/dispatcher/estimator) as a presentation gate only — the API independently enforces `crm.write` and tenant scope. Project status editing is intentionally out of scope; status changes keep their existing transition action. No migration, no invoice-form change.

### Manual invoice creation without an estimate — 2026-10-31 (unmerged branch)

The 2026-10-31 staging acceptance test proved the new-invoice UI could not create an invoice without a finalized estimate: the form's Estimate select was `required` (browser native validation: "Please select an item in the list.") and `createInvoiceAction` returned "Select an estimate to bill against." when `estimateId` was empty. The backend already accepted direct `lineItems` without an `estimateId` (controller `createSchema` leaves both optional; the service throws only when both are absent), so no backend, migration, or schema change was needed. The web fix makes the Estimate select optional ("No estimate — manual invoice") and, when no estimate is selected, renders a manual line-item editor (description, quantity, unit price; unit of measure defaults to "each") whose rows the server action validates (at least one complete line, quantity greater than zero, unit price zero or more, max 100 lines) before posting `lineItems` with no `estimateId`. The bill-against-estimate path, including accepted-proposal pricing and progress-invoice percent-complete validation, is unchanged. This is a web-only change; it does not create any customer, job, or invoice record by itself and is not evidence of deployment.

### Manual invoice findings fixes — 2026-11-01 (PR pending)

Follow-up to manual invoice creation: CodeRabbit review on the staging promotion found two data-integrity gaps in `createInvoiceAction`'s manual path, both fixed server-side with no backend or schema change. A blank unit price on a manual line no longer converts via `Number("")` to 0 and persists as a silent zero-priced line; blank prices are rejected while an explicit 0 stays allowed. A manual progress invoice now scales like the estimate path (`app/modules/invoices/service.ts` `resolveLineItems`): quantities scale by `percentComplete/100`, line totals round to cents with the rounding residual on the largest line so the lines sum exactly to the invoice total, and the backend persists the supplied `lineTotal` values. Full manual invoices are unchanged in outcome. No form-side change: the manual editor has no per-line add gate to mirror, so server validation (surfaced as the form error) is the guard.

### Manual invoice review-thread fixes — 2026-11-01 (PR pending)

Second follow-up to manual invoice creation: CodeRabbit's re-review of the staging promotion raised two further threads, both fixed with no backend or schema change and no change to the blank-price rejection or progress-scaling behavior. First, an untouched manual row no longer fails the whole submission: the form pre-fills a fresh row's quantity with "1", so the old skip check (all three fields blank) missed it; a row is now skipped when description and unit price are both blank, regardless of quantity, since such a row carries no billable information. Second, the manual-line transformation is now testable: parsing, validation, and progress scaling moved verbatim from `createInvoiceAction` into pure `web/src/app/actions/manual-invoice-lines.ts` (no Next.js imports), executed directly by `manual-invoice-lines.test.ts` against real FormData, while the action stays thin — it delegates to `parseManualLineItems`, scales, and posts the lines with `estimateId` undefined when no estimate is selected. The bill-against-estimate path is unchanged.

### Draft invoice editing — 2026-11-01 (PR pending)

The 2026-11-01 staging acceptance test proved no invoice edit surface existed at all: the detail page offered only Send / PDF / Portal / Void, and `/invoices/[invoiceId]/edit` 404d. This change adds the missing surface with a minimal new backend path (no migration, no schema change): `InvoicesService.update` plus `PATCH /api/v1/invoices/:id`, requiring `billing.write` and organization scope, draft-only (409 otherwise), with an `invoice.updated` delivery/activity event. Line replacement is restricted to manual (estimate-less) full drafts, recomputing the total from the direct lines exactly as on creation; progress drafts (lines already scaled, unscaled base not stored) and estimate-linked drafts (lines are an allocation of the estimate's sell total) support due-date-only edits, with an on-screen note explaining why. The UI adds an "Edit invoice" link on the detail page (drafts only, same `billing.write` role list as the payment form) and a new `/edit` page whose form reuses the create form's indexed line fields and `parseManualLineItems` validation (blank prices rejected, untouched rows skipped); the editor markup mirrors the new-invoice form rather than extracting a shared component, because the new form's shape tests pin those fields inside `form.tsx`. Send/void/payment flows and the estimate path are unchanged.

### Estimate Price-stage tax breakdown — 2026-11-01 (PR pending)

The estimate engine already computed tax correctly (taxable-share allocation in `app/modules/estimate-engine/formulas.ts`, surfaced by the estimate DTO as `taxAmount` / `preTaxTotalPrice` / `totalPrice`), but the builder never rendered a tax amount anywhere: the Price panel's summary showed gross profit, margin, and markup only, and Review showed total plus margin only. This change is display-only — no engine, API, mutation, or pricing-math change. The Price stage's pricing summary now renders a Pre-tax total, Tax (with the saved tax rate, e.g. "Tax (7%)"), and Customer total row set, reading the saved estimate snapshot so pre-tax + tax = total; the Review stage's total block renders the same pre-tax / tax / total breakdown above the estimate total. The rows render unconditionally (Tax $0.00 when nothing is taxable), consistent with the existing "no line marked taxable" warning, which is unchanged.

### PDF download 500 on non-Latin-1 project names — 2026-11-01 (PR pending)

Opening an invoice PDF returned `{"error":"Internal server error"}` on both staging ("TEST Project — Delete Me") and production ("Condo Two — Renovation & Punch List"), reproduced on staging for an ordinary draft invoice. Root cause was not rendering, branding, auth, or tenant scope: the PDF filename is built from the project name with only whitespace collapsed, and the controller set it unsanitized in the `Content-Disposition` header. Node rejects non-Latin-1 header characters, so the em-dash (U+2014) threw `ERR_INVALID_CHAR` after rendering succeeded, and the error handler mapped it to a 500. The fix adds one shared helper, `sanitizeDownloadFilename` (`app/modules/documents/format.ts`), which replaces every character outside printable ASCII with `-`, and applies it at all five header sites: invoice, contract, proposal, proposal-generator, and customer-portal PDF controllers (the sibling sites built filenames the same whitespace-only way). No route, renderer, brand, auth, migration, or schema change; the downloaded filename is ASCII-folded (an RFC 5987 `filename*` Unicode-preserving variant is follow-up). Regression coverage: `app/tests/documents.download-filename.test.ts` pins the sanitizer and asserts Node's own header validation accepts the sanitized production and staging filenames while rejecting the raw ones.

### Shared navigation keyboard state — 2026-11-02 (replacement for PR #874)

Existing `PageHeader` breadcrumb/back links now expose a visible semantic focus ring, and existing `ProjectWorkspaceTabs` announces its current page with `aria-current="page"` and names its navigation region. Focus coverage is source-contract tested, with the earlier reviewed implementation rebased as a new clean-main PR because governed PR-maintenance dispatch is unavailable in this integration. Hosted exact-head checks and rendered authenticated/mobile acceptance remain separate.

### CRM and Customers bounded loading — 2026-11-02 (replacement for draft PR #883)

CRM overview reads five existing organization-scoped sources with one default 20-second `AbortSignal.timeout`, passed through the existing `apiFetch` clients. Each read settles independently so an unavailable source produces the existing per-source warning while other data remains usable. The Customers page uses the same existing warning style and does **not** mount `CustomerDirectory` when its customer list request fails; unavailable data must not appear as a genuine empty directory. A controllable AbortSignal in the loader enables a deterministic test of a pending request that rejects on timeout; no new data source, API authorization or page navigation was introduced. This patch supersedes stale draft #883 on fresh main. Its new head requires complete CI, review and authenticated application acceptance before release.


### New Project → Task continuity release reconciliation — 2026-11-02

The existing Universal Create → Task flow preserves `intent=task` through new Project creation and redirects the contractor to that Project's existing Tasks form. It does **not** create a Task automatically. The implementation and associated source-contract regression tests from PR #893 have been carried forward unchanged onto the latest main-based release branch after #894 merged; newer CRM and shared-navigation code is preserved. Exact-head hosted verification, branch currency, review and authenticated responsive acceptance must still be proven on the new PR. No schema, API or production action is part of this fix.

### Field page gate extended to owners — 2026-11-02

The `/field` page previously admitted technician-role accounts only: any other canonical role hit a "Technician workspace" empty state before any job request, so an owner-role founder account could not reach the field job view or its job-expense section even though the expense API is role-agnostic within the organization. The gate in `web/src/app/(app)/field/page.tsx` now admits exactly technician and owner; admin, dispatcher, manager, and unauthenticated requests are still denied before any job request, and no other page gate, API authorization, or RLS policy changed. The denied-state copy now reads "technician and owner accounts". Regression coverage in `web/src/app/(app)/field/page.test.ts` pins both directions: admin/manager/dispatcher still denied, technician and owner pass the gate and load the job list.

## Beta readiness control surface — merged PR #915; operator-isolation hardening in PR #928

- The read-only, refreshable `/beta-readiness` route merged via #915 on 2026-11-04 (merge commit `b566de4c9584444cff2f779614a179f8bf8f489d`). The route observes GitHub and Vercel metadata only; it links to `.github/workflows/beta-evidence.yml` without dispatching or replacing it.
- **Security finding:** the merged page checks the authenticated organization's owner/admin role but not whether that organization is the authorized TradeOS platform operator. Because the collector uses platform-level GitHub/Vercel readers, customer-organization admins could otherwise see shared release metadata. PR #928 adds a server-only exact operator organization UUID allowlist before any collector call. It intentionally denies all access until `TRADEOS_BETA_OPERATOR_ORG_ID` is explicitly configured in an approved environment; the ID is never embedded in client code or documentation. **Do not regard #928 as landed until it is separately reviewed and merged.**
- Source-level gate logic fails closed on missing required check policy, review threads, migration inventory/checksum proof, protected staging authorization, ledger/RLS/tenant validation, matching API/web deployment and runtime-binding identity, private receipt acceptance, 1440/1024/768/390 screenshots, concurrency/rollback evidence and final review. No operator toggle marks these passed.
- The completed Job handoff migration must never be replayed. #810 and #891 merged to `main` on 2026-11-04; #907 is the protected staging Expense runner, while #905 and #906 were closed **without merging** as superseded. As of the live 2026-11-04 read-only inspection, staging has 67 completed migrations, zero unfinished, and exactly the three Expense migrations pending. `job_expenses` and `job_expense_events` are absent; source merge is not a protected migration execution. Protected staging approval, effective API/web bindings, and authenticated owner/technician and tenant isolation remain unverified.
- Source merge and READY production-target deployment metadata are **not** authenticated staging release acceptance. See `docs/testing/BETA_CONTROL_SURFACE.md`.
- Review fixes on the PR branch: the PR card no longer shows a green verified tone unless reviews are approved and threads are resolved; timestamps render with a pinned locale/time zone so server and browser text match; settings errors other than 401/403 render a retryable unavailable state instead of a 404; Vercel observations filter to staging-branch deployments; PR review reads follow pagination; reviewer state ignores comment-only and pending reviews; and an approval counts only when it targets the current head. Required-check sourcing now reads the main branch ruleset (`GET /rules/branches/main`, unioned across applicable rulesets) instead of legacy branch protection, which 404s for main; required CI is verified only when a current-head success run matches both the required context and, when the ruleset binds one, the bound GitHub App id taken from the ruleset response itself (never hardcoded), and the policy read fails closed to unverified. The rules read needs no special scope on this public repository.
- Follow-up review fixes on the PR branch: required-check reads now also collect commit statuses for the head SHA (mapped without app identity, so a status can satisfy only an unbound requirement and never a bound one), and Vercel staging lookups page through deployments with a fixed page bound instead of stopping at the first 25.

- PR #921 adds operator-organization owner/admin-only visibility for the `More → Tools & admin → Beta readiness` link — resolved server-side in the app layout from the authenticated organization against `TRADEOS_BETA_OPERATOR_ORG_ID`, so a customer organization's owner/admin never sees it — while retaining the server-side route guard; it also adds a testable exact owner/admin role guard and updates the control surface's status presentation so closed-unmerged #905/#906 proposals display as **superseded**, not active merge conflicts. Twelve opt-in, read-only browser acceptance cases cover distinct authenticated synthetic operator-owner, technician, and other-customer-owner identities at **1440/1024/768/390**; ordinary CI skips these and **must not be counted as acceptance**. No valid synthetic state or protected runtime binding was available for live execution at this verification, so authenticated role/viewport acceptance remains **UNVERIFIED**.

- PR #921 adds a testable exact owner/admin role guard and updates the control surface's status presentation so closed-unmerged #905/#906 proposals display as **superseded**, not active merge conflicts. Twelve opt-in, read-only browser acceptance cases cover distinct authenticated synthetic operator-owner, technician, and other-customer-owner identities at **1440/1024/768/390**; ordinary CI skips these and **must not be counted as acceptance**. No valid synthetic state or protected runtime binding was available for live execution at this verification, so authenticated role/viewport acceptance remains **UNVERIFIED**.

### Brand Studio direct logo uploads — 2026-11-02 (PR #897, unmerged)

Brand Studio's four existing Settings-backed brand asset slots now accept a local raster file picker and drag/drop as a proposed frontend change instead of requiring users to paste image URLs. The flow reuses the existing server-authenticated `uploadSettingsAssetAction` / `removeSettingsAssetAction` and private proxy, and saves the canonical BrandProfile after uploading. It includes local preview, replacement and removal controls, with optional advanced URL entry retained. Only PNG, JPEG, WebP, GIF and ICO up to 4 MiB are supported; raw SVG, light-logo and cover-image file slots require separate reviewed work. This does not change backend authorization, Storage policies, tenant isolation rules or PDF rendering. Hosted exact-head CI, authenticated upload/reload/replace/remove at mobile and desktop widths, and cross-tenant refusal remain unverified release gates; no production deployment is implied. Replacing an image in a slot remounts that slot's preview after a successful upload: the upload returns the same canonical proxy URL, so without the remount the preview would keep showing the old bytes while the persisted profile keeps the canonical URL.

### Staging password-reset request failures now return truthful errors — 2026-11-03 (PR pending)

Staging /forgot-password returned "We couldn't process that request. Please try again." for every submit (reproduced in-browser 2026-10-31) with no reset email arriving, while the server log captured only the provider message. The request action collapsed every Supabase failure into that one generic message, and its redirect URL carried a `?next=/reset-password` query the /auth/confirm route does not need (it defaults `next` to /reset-password and only allows that path). The fix: the recovery redirect is now the bare /auth/confirm path, the server log records the provider status and code, and the client message is classified — rate-limit failures say to wait and retry, redirect/allowlist failures say recovery is misconfigured for the deployment, and anything else keeps the previous generic message. No message confirms whether an address has an account, and no provider error text is echoed to the client. Staging follow-up (not proven locally): confirm the staging Supabase project's Auth redirect allowlist contains the staging web origin, redeploy, and submit a live reset for the staging test account.

## PR #933 review repair — foreign Proposal proof

The PDF isolation check now requires an authenticated dedicated owner/admin in a pinned distinct synthetic organization and successful exact Proposal reads surrounding the smoke-account denial. Missing or deleted records cannot certify isolation from a 404. The evidence validator requires the ownership proof, workflow preflight/full checks include the new fixture credentials, and the cohort runbook explicitly requires retained PDF renderer results for the release SHA. This is evidence tooling only; live staging acceptance remains unverified.

PR #933 follow-up: fixture proof must belong to the same passing foreign-PDF probe; when route/status fields are present, they must match that proof’s Proposal ID and HTTP status. Legacy compact reports may omit those fields. Split proof/PASS entries and mismatched routes/statuses fail validation.

## Contractor walkthrough form repairs — 2026-11-06

The six-step synthetic staging walkthrough exposed two form usability defects. The
project-to-job form previously passed a single full `project.siteAddress`
string into the Street field and left City/State/ZIP blank. The job form now
splits only unambiguous comma- or newline-separated US addresses into their
structured fields; ambiguous free-form values are retained in Street and
explicitly flagged for human confirmation rather than guessed. Existing
customer service-address selection and its tenancy/API guards are unchanged.

The new- and edit-invoice Due date controls previously depended on browser-native
`type=date` interactions that do not accept ordinary keyboard typing reliably
across clients. Both now accept typed `MM/DD/YYYY` or `YYYY-MM-DD` with a separator-capable mobile keyboard, normalize
valid calendar dates to ISO `YYYY-MM-DD` before sending to the backend, reject
invalid dates in the server action, and preserve blank/clearable due dates.
No invoice lifecycle, payment, or sending behavior changes.

This code/contract update is **not** evidence of a deployed staging retest.
The producer → accepted proposal → job → draft invoice browser path requires a
fresh authenticated nonproduction acceptance run after deployment.

PR #931 / issue #927 (merged 2026-11-08 as `53e01c38`): provider-time delivery-status ordering is repaired in the merged branch. Known-message callbacks lock the journal row; older callbacks cannot replace newer status, while append-only events and sticky suppression candidates are preserved. Bounded parseable provider dates normalize to UTC. No schema/RLS change; tests use disposable PostgreSQL only. Route integration, protected staging application and signed callback proof remain open.

### TradeOS Motion System implementation — PR #918 (draft, branch `feat/tradeos-signature-motion`)

Branch `feat/tradeos-signature-motion`, PR #918 (draft), implementing the Billy-supplied TradeOS Motion System specification (21 sections, dated 2026-10-01), reconciled with the prior design pass in `docs/design/SIGNATURE_MOTION_SYSTEM.md` (see `docs/motion-system.md` for the full reconciliation, including the Figma looping Connection Line prototype, which is deliberately NOT shipped as an ambient loop). Scope is frontend-only: a Motion collection in `web/src/lib/motion/` (spec §02 tokens in TS + CSS, §17 interrupt coordinator keyed by organization + entity + request/revision, §16 reduced-motion preference, §05 integer-minor-unit price-delta model, §§06/13 lifecycle mapping), six presentation-only primitives in `web/src/components/motion/` (LifecycleLine, PriceDelta, ChangeDiff, ConnectionLine, ResolveSequence, StatusRegion — no fetches, mutations, timers confirming persistence, or `animationend` business logic), and the wired adapters (resolve, recalculate, connect, lifecycle) on the estimate, proposal, field, Today, and invoice surfaces. The estimate builder stage navigation moves a single copper marker to the acknowledged active stage (280ms transit, instant under reduced motion), with semantics, focus behavior, and the mobile contract test unchanged. No backend, schema, secret, or deployment change; the evidence workflow gained input guards and dispatch options only (unauthenticated estimate rejection, hyphen-leading `spec_file` rejection, `spec_file` exact-spec validation, targeted estimate runs require a draft route; TEST Org credential selection via `use_test_org`; targeted `spec_file` dispatch; optional read-only tenant verification via `smoke_org_id`) with no product-behavior change; no business state, permission gate, or financial control is touched. Validation on the branch: web unit suite 749 pass / 0 fail, web lint clean, web build succeeds, root pr:test 298/298, docs:check PASS. NOT yet verified: desktop/mobile/reduced/error browser evidence (§19 matrix was green on CI run 42319985720 at 390/768/1024/1440 on the pre-rebase head; re-run owed on the rebased head) and authenticated staging acceptance. Remaining adapters (actuals, boot completion states, field voice/photo/change/dependency states) are follow-ups in `docs/motion-system.md`, each needing its acknowledged-state seam verified before wiring. This entry records a branch, not a merge or deployment.

### TradeOS Motion System adapters — PR #918 (draft)

Second commit on the same branch (PR #918 draft; full record in `docs/motion-system.md`). Four adapters wired, each against a verified acknowledged-state seam; no backend, schema, workflow, secret, or deployment change; no business state, permission gate, or financial control touched.

- ResolveSequence → Athena interpretation: the assist page's "Athena review pipeline" card renders the draft line-item descriptions (verbatim, payload order) once a `StructuredAIEstimateDraft` payload has arrived and no newer generation is in flight; a regeneration invalidates the prior draft and shows the skeleton with the submitted scope captured verbatim. Human accept/apply remains the acknowledgement path; the sequence renders interpretation only.
- PriceDelta → estimate repricing: no caller carried previous totals, so the previous-totals source is the last server-confirmed estimate record, snapshotted in the pricing mutations' `onSuccess` before the refetch lands. The Price stage shows "Last recalculation" only when the saved total moved, with reasons (line item added/updated/removed, custom item added, overhead/tax saved, Athena suggestion added). Finalize, scope saves, and starter-catalog installs are excluded (no price change); a pricing-mode Apply snapshots with its own reason because changing the percentage reprices, and concurrent successes before the refetch mark the pending baseline ambiguous (never rendered as a per-edit delta, cleared once its refetch lands) instead of re-attributing their combined change. USD follows the product's existing money convention; estimates carry no currency field.
- ConnectionLine → estimate-to-proposal: the proposal detail snapshot card renders Estimate → Proposal confirmed only when `proposal.estimateId` is non-null, i.e. only for a created record. The creation form and preview page render no confirmed line.
- LifecycleLine → field, Today, invoice, payment: field selected-job progress for linear statuses only (paused/unscheduled/cancelled render no line); Today selected-job progress only for kind `job` items whose plain status string maps exactly onto the linear job lifecycle; invoice progress derived from record fields (sent by `sentAt`, partially-paid by more than one recorded payment (a single payment covering the invoice in full never passed through a partial phase), viewed never claimed completed for lack of a view signal); payment completion renders as paid only on `status === "paid"` with a reconciled zero balance — any other balance renders no line.
- Blocked with cause: actuals (no first-party actuals surface exists; Expense is target-only) and supplier-switch recalculation (no such UI exists, and the product invariant forbids it — estimate prices are snapshots that must not drift when Costbook changes). Nothing was fabricated for either.
- Validation on the branch, run on pre-rebase head b9e01be0 (the branch was rebased to 3c333630 after these results; they do not validate the rebased head): web unit suite 750 pass / 0 fail, web lint clean, web build succeeds, root pr:test 299/299, docs:check PASS. App backend suite untouched (CI runs it); §19 browser evidence still open (matrix green on CI run 42319985720 on the pre-rebase head; re-run owed on the rebased head). Two harness notes: the field vm-sandbox test allowlist gained stubs for the new field-page imports plus a "Scheduled (Current)" assertion, and the mobile contract test's `onAdded()` regex was widened to `onAdded(` for the intentional reason-carrying callbacks (the success-notification contract is unchanged; exact reasons are pinned by the new contract test). This entry records a branch, not a merge or deployment.
- CodeRabbit review repair (2026-11-08, review 5819226509 on the pre-head commit): the evidence workflow now rejects an unauthenticated dispatch carrying `estimate_stage_path` and rejects a hyphen-leading `spec_file` (CLI-option injection); `docs/README.md` states `use_test_org` selects TEST Org credentials only when `authenticated_smoke` is enabled and that `smoke_tenant_label` must match the TEST Org's Settings company name. `ResolveSequence` takes a caller-owned `generationKey`, and the assist page passes a per-regeneration counter, so a new Athena generation replays the reveal even with identical categories. The estimate builder clears a price-neutral pending recalculation snapshot once its refetch lands with the total unchanged, so it cannot suppress the next price-changing edit's delta; a moved total keeps its snapshot and a superseded snapshot is never cleared by an older refetch. The concurrent-success ambiguity policy is unchanged (the pending delta clears instead of re-attributing a combined change), and the pre-mutation-total capture and ambiguity-baseline-preservation findings were open as documented follow-ups, not silent changes (see the 2026-11-09 repair below). This entry records a branch, not a merge or deployment.
- CodeRabbit review repair (2026-11-09, review on head 516b17c6): the pre-mutation-total capture is implemented — every pricing mutation captures its pre-write total in `onMutate` and threads it through to the recalculation snapshot (remove, add, custom add, edit, pricing mode, overhead/tax; the Athena panel captures before its POST), with a contract test pinning the plumbing (`estimate-pricing-delta-contract.test.ts`). The ambiguity-baseline-preservation finding is closed as keep-clear: the concurrent-success policy is unchanged (the pending delta clears instead of re-attributing a combined change), per the PR contract, `price-delta.test.ts`, and this record. The evidence workflow now validates `spec_file` to one exact checked-in spec under `tests/playwright/` and rejects targeted estimate runs without a draft route (the estimate specs skip without one); the estimate-stage-path guard in both estimate specs rejects backslashes and verifies the resolved URL stays on the approved origin. Validation on the branch: web unit suite 751 pass / 0 fail, web lint clean, web build succeeds, root pr:test 300/300, docs:check PASS. §19 browser evidence still open (re-run owed on the new head). This entry records a branch, not a merge or deployment.
- Codex review repair (2026-11-10, thread on `web/src/lib/motion/price-delta.ts` line 106, head 7f6139e6): the 2026-11-09 keep-clear decision is superseded — Codex showed the clear-to-null policy has a real defect: when three pricing mutations succeed before the refetch lands, the second clears the snapshot to null, the third re-snapshots the same baseline, and the refetch then attributes all three changes to the third edit. The fix preserves the ambiguous baseline as a marker (`RecalculationSnapshot.ambiguous`) instead of clearing it: a second success against the same baseline marks it ambiguous, a third success keeps the marker (no re-snapshot), the Price stage never renders a delta for an ambiguous baseline, and the refetch clears the marker once it lands so the next edit snapshots the new baseline normally. `price-delta.test.ts` gains the two- and three-edit cases plus the post-refetch normal-snapshot case; the adapters contract test pins the render guard and the refetch clearing. Two CodeRabbit threads from review 5853795403 on the same head are also fixed here: the login-failure screenshot in `app/scripts/beta-evidence/auth-setup.mjs` now masks the visible email field (Playwright `mask`), so the failure evidence carries no credential material; and the 750/299 validation line above now states it was run on pre-rebase head b9e01be0, not the rebased head. Two further Codex threads from the re-review on head 094aea49 are fixed here as well: `MotionCoordinator` now stores the active request ID alongside the revision, and `isLatest()` / `acceptEvent()` require both to match, so a retry at an unchanged revision supersedes the earlier request (regression test added); and the evidence-workflow route guard now covers every estimate spec (`*estimate-*.spec.ts` — all five carry the skip guard), so a targeted run cannot report green while skipping every test. Validation on the branch: web unit suite 753 pass / 0 fail, web lint clean, web build succeeds, root pr:test 363/363, docs:check PASS. This entry records a branch, not a merge or deployment.

## Staging runtime identity evidence — proposed repair, 2026-11-12

Issue #759 now has a proposed read-only web `GET /api/staging-runtime-identity`
endpoint, available only on Vercel Preview builds of `staging`. It reports a
validated full commit and allowlisted public Supabase/backend destinations,
fails closed for unexpected values, and never reads or returns credentials.
This replaces neither authenticated tenant proof nor key provenance checks.
Live API/web staging still serves `c800425f`. Team & Time was updated to ACTIVE
v7 with the reviewed declined-assignment filter; fetched source matches the
repository, JWT verification remains enabled, and unauthenticated access returns
401. Authenticated role/tenant acceptance remains pending.
All 71 staging migration names/checksums match main;
do not replay them. See [the staged release sequence](operations/staging-runtime-parity.md).

Update 2026-11-25 (S071): the endpoint now also reports `environment: "preview"` in its 200 body (the Vercel environment it already gated on), and API `/health` now reports `environment` (`production` | `preview` | `development`, from `VERCEL_ENV`, omitted when unrecognized). The canonical identity contract in `app/scripts/beta-evidence/lib/deployment-identity-contract.mjs` verifies commit, environment, backend host, and data-plane identifier from these runtime surfaces and fails closed on any mismatch, missing value, or unparseable identity — no secret or env inventory is fetched.

## Beta evidence fixture mismatch repair — 2026-11-12

Staging run `43130359603` passed runtime and migration gates but failed after
login because the selected smoke account did not match the configured tenant.
The proposed repair adds an explicit TEST Org option using existing encrypted
TEST_STAGING credentials, pinned to a live-verified active synthetic owner org.
It rejects mismatched environment/UUID/label and never falls back on missing
credentials. Actual authenticated organization assertion and tenant denial remain
unchanged. No credential or membership mutation is performed.

### Invoice creation recovery ergonomics — 2026-11-13

Existing invoice PR #956 now includes actual project/customer context, the
approved 680 px maximum workspace, scoped 44 px controls/actions, numbered
mobile manual-line controls, error-context keyboard focus and a compact
last-submission summary while a save is unconfirmed. Retry remains explicit and
uses the retained original payload/key; pending editors are disabled, and
success opens the existing server-ID invoice detail route. No send/payment or
pricing authority changes. Figma reference frames: 1179:2800, 1179:3484 and
1183:3546 in the canonical master. Four-width isolated component regression is
added; authenticated deployed acceptance remains a separate release gate.

## Job revision propagation — 2026-11-13

Field transition forms retain the loaded Job revision and dispatcher schedule,
reschedule and dispatch actions send the revision from the displayed list row.
Job list summaries now include `updatedAt`. Missing or malformed revisions fail
closed with refresh guidance; stale backend responses remain visible as errors.
This connects the optional Job optimistic-concurrency API to normal UI actions;
no lifecycle, role, tenant or migration semantics are changed.

## Proposed Costbook Codes & Permits branch — 2026-11-08

Branch `feat/costbook-codes-permits-vigo-pilot` adds a static, cited, read-only Vigo County / Indiana code-reference index, strict authenticated `GET /api/v1/costbook/codes` route, Costbook `Codes & Permits` page and tests. It deliberately marks parcel applicability **unverified** and does not create Cost Items, prices, permits, inspections, migrations, Athena claims, or estimate changes. This is **proposed** work until CI, review, merge, deployment identity and authenticated mobile/desktop acceptance are verified; no live release is claimed. See `docs/architecture/COSTBOOK_CODES_PERMITS_PILOT.md`.

## Codes & Permits DB registry — issue #946 TODO 2 (draft 2026-11-09)

Branch `feat/codes-permits-registry-946` (base is now `main`; TODO 1 merged as #945 on 2026-11-15, `8c2bd9f4`) moves the pilot index into the database: migration `20261109220000_add_codes_authority_jurisdiction_source` adds `codes_authority`, `codes_jurisdiction`, `codes_source` and append-only `codes_source_history`, all `FORCE ROW LEVEL SECURITY` with authenticated-read-only policies (no tenant write policies; writes await the governed ingestion path in TODO 3). The six pilot references are seeded as `reviewed` rows; `GET /api/v1/costbook/codes` now reads the DB with an unchanged response shape, validation, cache directive, permission gate and advisory status (row ids are stable seed UUIDs instead of pilot slugs). The in-code registry remains the seed source — and, until TODO 7, the Athena tool's read path. No pricing, CostItem, estimate or tenant data lives in these tables; the no-duplication proof is in `docs/architecture/COSTBOOK_CODES_PERMITS_PILOT.md` with executable assertions in `app/tests/costbook-codes-registry.migration.test.ts` and `app/tests/costbook-codes-registry.rls.integration.ts`. Schema/migration is PR-only: merge needs independent review or Billy's ADR-009 authorization, and any staging migration apply is his gate click. RLS integration coverage is CI-authoritative (local runs need docker `postgres:16-alpine`).

## Athena Codes & Permits pilot integration (proposed 2026-11-08)

This same draft feature branch additionally registers a `costbook.read` gated read-only Athena tool for the shared official-source registry, with SDK contract tests. No new authoritative location provider, pricing writer, approval record, schema/RLS policy, or human-compliance decision is implemented. Hosted app/web/Athena/docs checks **passed** at exact executable-code commit `2f888d7e87d93fae6e36cc098543f1a99b318529` (GitHub run #42462868320). Independent review, protected staging/runtime identity, exact-head authenticated browser verification and source-law currency remain unverified; subsequent docs-only edits need their own current-head checks.

## Administrative membership provisioning repair — 2026-11-14

A restricted-role PostgreSQL reproduction confirmed that member upsert failed at application-user RLS for both new users and existing identities outside the organization. The bounded repair uses the existing provisioning policy only after database-backed administrator validation, preserves foreign user profiles, and commits user/membership/audit changes together. Source and disposable-database checks do not establish live staging offboarding acceptance.
## Proposed direct offline proposal approval — not yet deployed

Following a verified six-step synthetic staging contractor walkthrough, a
staff-recorded offline acceptance workflow is implemented on
`feat/proposal-offline-acceptance-audit` (merged as #937 `e181df9e`). It makes
the field-use case explicit: a customer may approve an already-finalized,
positive-price written proposal in person, by phone, or via signed copy,
without staff faking a `Send` action. The separate endpoint uses
`documents.manage`, org-scoped CAS, an actor/method/required-note audit
record, and no outgoing email or sent timestamp. Existing portal/customer
approval and normal `sent -> accepted` remain untouched. Authenticated
nonproduction acceptance, required CI and independent review are release
gates; do not interpret presence on a branch as deployed functionality.

## Offline approval privacy correction — proposed, awaiting review

The proposed staff-recorded offline acceptance audit is intentionally
internal. `CustomerPortalService.getProposal` and the portal project
proposal-list projection redact internal approval-channel/note metadata,
preserving only `staff_recorded_offline` so UI can label the customer-visible
milestone without misrepresenting email delivery. Backend audit history is
unaltered. Unit regression tests assert both portal paths cannot expose staff
notes. This is branch work, not a deployed or verified staging behavior.

## Codes & Permits jurisdiction matching and Estimate hints — 2026-11-09 (issue #946, TODO 4, PR pending)

Verified parcel/jurisdiction matching, tenant-scoped job assessments, and read-only Estimate Scope/Review hints are proposed in branch `feat/codes-permits-jurisdiction-matching-946`. The pure matcher (`app/modules/costbook/codes/jurisdiction.ts`) resolves governing jurisdictions only from reviewed, current records in the TODO 2 shape and fails closed to `needs_verification` whenever a required fact is missing, stale, or ambiguous — distinguishing legal parcel boundary vs road edge, right-of-way/easements, incorporated vs unincorporated areas, zoning overlays, and on-/off-premises sign categories. It never infers a setback, footing diameter/depth, wiring method, or permit fee. `codes_job_assessment` (migration `20261109220000_add_codes_job_assessment`) stores explicit Project/Estimate context, work type, citations with rationale, unknowns, needs-review statuses, and owner signoff under forced RLS, with live cross-tenant coverage in `app/tests/rls.integration.ts`. The Estimate hints disclosure (Scope and Review stages) is read-only and financially inert — the saved total is echoed verbatim with `financialEffect: "none"`, proven by `app/tests/costbook-codes-hints.test.ts`. The Route 63 acceptance case is an automated test, not a doc claim: the ~20 ft sign / ~250 ft electrical path / hand-mixed footing request resolves to `needs_verification` with all seven open-question topics and no inferred values.

Merge order: merge TODO 2's authority/jurisdiction/source tables first for live record resolution — this PR's migration has no foreign key to them and applies cleanly on its own, and the API's record store is empty (fail-closed) until a database-backed store replaces it. The pilot registry (PR #945) is not duplicated here. Hosted exact-head CI, staging migration application, and authenticated four-width acceptance remain unverified release gates; no production deployment is implied.
## Codes & Permits governed source ingestion — issue #946 TODO 3, merged as #963 `caaba7a1`

The official source/review pipeline for Codes & Permits is implemented as a draft, API-only slice on branch `feat/codes-permits-ingestion-946`, per `docs/architecture/COSTBOOK_CODES_INGESTION.md`. It fetches one allowlisted official URL per explicit owner/admin call (`POST /api/v1/costbook/codes/sources/ingest`, `costbook.manage`), hashes the bytes (sha256), and versions the TODO 2 `codes_source` table: unchanged content is an idempotent no-op, changed content creates a new `research` version and supersedes the old head, and nothing auto-publishes — only `POST /codes/sources/:id/approve` (or `:id/reject` with a required reason) flips `research` to `reviewed`/`superseded`, with a `codes_source_history` entry and an org-scoped `ActivityEvent` per decision. When changed content arrives while the current head is still in `research`, the ingest itself supersedes that research head — an ingest-driven supersede transition, distinct from a review decision; approve/reject never perform this ingest transition. Fetch is confined to `vigocounty.in.gov` and `in.gov` (including subdomains), https only, manual redirects re-validated (max 3), 15 s timeout per fetch hop, 5 MiB cap; fetched bytes are hashed and discarded, never stored. Reads (`GET /codes/sources`, `/review-queue`, `/:id`) require `costbook.read` and attach stale/superseded warnings. RLS is global-read with ingestion-only writes under a transaction-local `app.codes_ingestion` flag. There is no background fetch, scraper, or cron in this slice.

**Merge order and blockers:** this PR depends on TODO 2's tables and must merge after TODO 2 (merge chain #945 → #960 → this PR) — its migration (`20261109220000_add_codes_source_ingestion_rls`) fails hard if `codes_source`/`codes_source_history` are missing, and its live RLS integration tests cannot pass until TODO 2 lands. The TODO 2 contract was verified against PR #960 head `9cdea60d` (history is an event log, `reviewed_by` is TEXT, hash/label NULLABLE, version chain keyed by `(authority_id, code_family, citation)`); no contract assumption remains open. The migration shares timestamp `20261109220000` with TODO 2's migration — alphabetical ordering puts TODO 2's directory first. No production or staging migration, deployment, or browser acceptance is part of this PR; the review-queue UI is a later slice.

## Estimate customer materials checklist — proposed source, 2026-11-13

The independent feature branch `feat/estimate-materials-shopping-pdf-20261113` proposes a read-only customer materials panel and tenant-scoped PDF download based on saved explicit material Estimate lines. It omits all stored cost/sell fields, exposes preview/download through the existing authenticated documents proxy, and warns that assemblies are not decomposed. No schema, RLS, financial formulas, or lifecycle transitions change. This is **branch source only** until exact-head hosted CI, review and merge; no deployed four-width/authenticated acceptance or production delivery is claimed.

## Google Gemini model provider for Athena — 2026-11-23 (branch `feat/athena-gemini-provider`, PR pending)

The first real model provider behind the `AthenaProviderAdapter` seam: `GoogleGeminiAthenaProvider` (`app/modules/athena-kernel/provider.ts`), selected by `ATHENA_PROVIDER_MODE=google` with `GEMINI_API_KEY` and `ATHENA_GEMINI_MODEL` (default `gemini-3.5-flash-lite`). It calls the Google AI Studio API (`POST /v1beta/models/{model}:generateContent`) with global `fetch` and no new dependency; the key travels in the `x-goog-api-key` header only, never as a query parameter, and never appears in errors, logs, or telemetry. A real answer needs two flags, `ATHENA_KERNEL_ENABLED=true` and `ATHENA_DRAFT_RESPONSES_ENABLED=true`; `google` without a key fails closed to the disabled provider. The adapter is draft-only (one stateless call, no tools, no approval/write path — the DEV-17 S12 findings are unchanged), renders only the minimal A1 context into the prompt bounded by `ATHENA_CONTEXT_BUDGET`, and maps token counts from `usageMetadata` to `estimatedUsd` at the checked paid-tier rates ($0.30/1M input, $2.50/1M output, checked 2026-11-23). Known gap: `GET /api/v1/athena/capabilities` reports kernel state only, not provider health. This is branch source only until exact-head hosted CI, review, and merge; staging-first verification with a real Gemini call (API key supplied by the founder via the Secure Vault) is required before any production env change, and no production flag flip or env var is part of this PR.

## Quantity-extraction ReDoS fix — 2026-11-24 (CodeQL #33–#37, #39, branch `fix/codeql-quantity-redos`, PR pending)

The quantity regexes in the AI estimator (`knowledge-runtime/matcher.ts`, `ai-estimate-assist/structuredEstimator.ts`, `ai-estimate-assist/service.ts`) backtracked polynomially on digit runs: a 10,000-digit scope cost ~430ms per pattern. They are replaced by the shared linear-time scanner `app/modules/shared/quantityText.ts` (`findNumberUnitMatches`), which preserves the regexes' leftmost-match semantics with no backtracking (same 10,000-digit scope: ~2ms). Behavior is pinned by the differential test `app/tests/quantityText.test.ts` (curated corpus + 300 seeded pseudo-random fragments vs the original regexes). No API contract, quantity value, confidence score, or matched target changed. This is branch source only until exact-head hosted CI, review, and merge; no deployed or staging acceptance is claimed.

## Bearer-token extraction ReDoS fix — 2026-11-24 (CodeQL #19, #4, branch `fix/codeql-bearer-redos`, PR pending)

The `Authorization` header was parsed with `/^Bearer\s+(.+)$/i` in `requireAuth` (`app/backend/middleware/auth.ts`) and bootstrap (`app/backend/controllers/auth.controller.ts`); the overlapping `\s+` / `.+` quantifiers backtracked polynomially on whitespace-heavy headers (~490ms for a 10k-space / 10k-text header). Both sites now use the shared linear parser `extractBearerToken` (`app/backend/auth/bearer.ts`), which mirrors the regex exactly — case-insensitive "Bearer", ≥1 whitespace, non-empty token, no line terminators anywhere (`$` matches only at the absolute end of input, so a trailing terminator is rejected, not stripped). Equivalence is pinned by a differential test (`app/tests/bearer.test.ts`: curated cases + 300 seeded pseudo-random headers vs the original regex as oracle, plus a linear-time adversarial case). No header is accepted or rejected differently; no role, permission, membership, or RLS rule changes. Auth surface = protected category: the PR body carries the ADR-009 record citing the 2026-11-21 blanket authorization. This is branch source only until exact-head hosted CI, review, and merge; no deployed or staging acceptance is claimed.

## Tag slugify ReDoS fix — 2026-11-24 (CodeQL #38, branch `fix/codeql-slugify-redos`, PR pending)

The tag-name `slugify` helper trimmed edge dashes with `/^-+|-+$/g`, which backtracked polynomially on long interior dash runs (147ms for a 10k-dash run). The trim is now a linear index scan (`trimEdgeDashes` in `app/modules/intelligence/service.ts`); the `/[^a-z0-9]+/g` collapse step is already linear and is unchanged. `slugify` is exported and covered by behavior + timing tests in `app/tests/intelligence.service.test.ts`; generated slugs are byte-identical to before. This is branch source only until exact-head hosted CI, review, and merge; no deployed or staging acceptance is claimed.

## Beta-day onboarding clarity + intro exit-beat fix — 2026-12-01 (branch `fix/beta-onboarding-clarity`, PR pending)

Beta day Dec 1: the founder signed up as a fresh contractor (email recorded privately by the founder) on production and reached first-estimate onboarding with two findings, both confirmed by him. (a) The onboarding screen read as six things, not two: the header says "Two things before your first estimate" while the sidebar shows a "Deferred setup" card with four more items. The sidebar card eyebrows are now "Now · 2 steps" and "Later · after your first estimate"; the deferred-setup content and the two-step flow are unchanged. (b) The Region placeholder "Terre Haute, IN" read as a prefilled value; it is now "City, State", the field stays optional, and the local-pricing hint is unchanged. (c) Continue stays disabled until a trade is picked with only small helper text; the trade fieldset now has a visible legend "Trade types — pick at least one to continue", selected chips show a "✓ " prefix, and the helper is prominent (`text-sm font-medium`, aria-live polite): "Pick at least one trade above — Continue stays off until you do." / "N selected — Continue is ready." The disabled-until-valid behavior is unchanged. Regression test in `web/src/app/(app)/onboarding/first-estimate-onboarding.test.ts` pins all three.

The animated intro "looked broken" on his iPhone — pinpointed as "cut off or jumbled". Reproduced at a 390×844 viewport against the production build: the intro lasts its full 4000ms first-visit duration and the WebGL cinema runs, but the exit beat (last ~16%) blows the logo past the frame while the film fades over the sign-in form — in the vector fallback the wordmark reaches ~590px wide in a 390px viewport ("radeOS", T and S sliced off), and in the WebGL cinema the camera push-in leaves only 3.8 units visible against a 7.2-unit wordmark (189% of the frame). The fix caps the exit beat on narrow viewports only and keeps the approved 4s duration, every-visit behavior, and desktop beat unchanged: `web/src/components/entry/entry.module.css` redefines `vector-camera` inside `@media (max-width: 700px)` to hold scale(1.05) through 100% instead of zooming to 1.7, and `web/src/components/entry/cinema.ts` uses the new `exitPushForAspect` helper (`web/src/components/entry/cinema-geometry.ts`) — 0.08 when the fit is aspect-driven (aspect < ~1.41), 0.53 otherwise — so the wordmark stays inside the frame (7.45 units visible on a phone) while a small push-in remains. Verified visually post-fix: at ~95% through the intro the logo holds at fitted size and dissolves cleanly over the form. Regression coverage: unit test in `web/src/components/entry/cinematic-geometry.test.ts` (push values + framing math) and a Playwright test in `tests/components/cinematic-entry.spec.ts` (fallback logo boxes inside a 390×844 viewport at the exit beat, sought via negative animation-delay). Web validation matrix green locally: `npm test` 1196 pass, `npm run lint` clean, `npm run build` green. This is branch source only until exact-head hosted CI, review, and merge; no deployed or staging acceptance is claimed. The intro duration / every-visit behavior stays a founder decision — no follow-up change proposed.

## AIQ Knowledge Runtime retrieval

Read-only catalog retrieval applies whole-word matching to descriptions and
word-sequence matching to name and category phrase bonuses. The deterministic
contractor benchmark tracks the `wall` versus `wallpaper` false positive in
[Testing Strategy](athena/12-testing/README.md).

## Customer PDFs print the document company name — 2026-12-01 (branch `fix/pdf-company-name`, PR pending)

Beta fix-list item #3 (staging run Dec 1): the proposal form was corrected from "404 TradeOS LLC" to "Demo Contractor Co.", but both generated PDFs still printed "404 TradeOS LLC" as the company header. Root cause: `getDocumentBrand` (`app/modules/documents/branding.ts`) treated the caller-supplied company name as a last-resort fallback that could never win once org context existed — `BrandStudioService.getProfile` backfills an unconfigured display name with the organization record name, promoting the bare record name above the proposal row's stored `companyName`, which both proposal PDF paths already passed in. The resolver now reads the explicitly configured display name from the raw `BrandProfile` row and ranks the company name as: explicit Brand Studio display name, legacy organization-settings company name, caller-supplied document company name, organization record name, "Your Company Name". `InvoicesService.getPdf` now loads the linked proposal's stored `companyName` through the invoice's `proposalId` (same project and organization); invoices with no linked proposal keep the organization record name. An explicitly configured Brand Studio name still wins over any document name, so an org rebrand propagates to older documents. Regression coverage: `app/tests/documents.branding.test.ts` (precedence incl. backfill case) and `app/tests/documents.pdf-company-name.test.ts` (renders real proposal and invoice PDF bytes and asserts the printed name). Presentation only: no endpoint, schema, pricing, acceptance, signature, payment, authorization, or RLS change. This is branch source only until exact-head hosted CI, review, and merge; staging acceptance (render both PDFs on the staging project and confirm "Demo Contractor Co.") is still owed after merge and promotion. Overlap note: PR #1222 (item #2, invoice change orders) also touches `app/modules/invoices/service.ts` and `docs/CURRENT_STATE.md` — this branch is based on main without #1222 and needs a rebase when #1222 merges.
## Change-order create form gains a price field — 2026-12-01 (branch `fix/change-order-price-field`, PR pending)

Beta finding #10 (Dec 1 staging run): creating CO-1 "Replace storm-door closer (labor only...)" from the Create menu offered no price field, so it was created at $0 and only priced afterwards by adding a line item (1 × $65.00). The create form (`web/src/components/projects/change-order-forms.tsx`) now has an optional Amount field (number, min 0, step 0.01, placeholder "65.00") with the helper "Optional. Creates one line item priced at this amount, so the change order is priced at creation instead of $0." The server action (`createChangeOrderAction`) validates a non-negative amount and forwards it; `POST /api/v1/change-orders` accepts optional non-negative `amount` (Zod `nonnegative`), and `ChangeOrdersService.create` creates the change order with a single line item (1 × amount, described as the change order) in the same advisory-locked transaction, setting the created total to that amount. The price lives on the line item on purpose: approve recalculates from line items, so a standalone total would be wiped to $0 on approve. Omitted or 0 keeps the previous $0 draft, priced later through line items. No schema/migration change, no permission change (create still requires `billing.write`), no RLS change, and the separate line-item form and invoice totals are untouched (invoice change-order inclusion is beta item #2, a separate lane). Regression coverage: service tests (priced create 1 × $65.00, unpriced $0 with no line item, negative amount 400s with nothing created, rounding to two decimals), controller tests (amount forwarded with 201, omitted amount, negative rejected before the service, technician create 403), web source tests for the action forwarding and the form field. This is branch source only until exact-head hosted CI, review, and merge; staging acceptance (create a change order with an amount on staging and confirm the total shows immediately) is owed after promotion.

## Legacy AI suggestions draft scope lines — 2026-12-01 (branch `fix/ai-suggestions-scope-lines`, PR pending)

Beta fix-list item #4, follow-up #4b (named follow-up #1 from PR #1231, which fixed the structured `POST /ai-estimator/draft` path): the legacy `POST /ai-suggestions` path — still reachable from the contextual Athena panel — had the same two defects. (a) No scope lines were drafted: suggestions came only from Knowledge Engine matches, so the Dec 1 beta punch list (cleaning 11 windows; weatherstripping on two garage doors; one entry-door bottom seal; an 8×8 patio) produced zero usable lines. (b) Candidate quantities were scope-global: `deriveQuantity` stamped the first matching-unit quantity in the whole scope on every candidate, so the patio's 64 SF landed on "Full Kitchen Finish Package - 200 SF". The fix applies the same pattern as PR #1231: the scope is parsed per clause into items carrying only their own quantities (`app/modules/ai-estimate-assist/scopeItems.ts`, new shared home for the per-clause parsing — the structured estimator still carries its own copies from PR #1231 (merged aaba4dc7), and deleting those in favor of this module is a recorded follow-up), scope lines (`source: "scope-parse"`, `kind: "scope"`) are emitted first with the contractor's own words, each item's own quantity, no costbook target and no price yet, and a package candidate may only draw a quantity from a clause it attaches to (shared content token of ≥4 letters), otherwise defaulting to 1 with a confirm-measurement `reviewWarnings` entry. `POST /ai-suggestions/apply` accepts a target-less accepted scope line as a $0 custom line through the Estimate Engine, with a separate `ai-estimator:scope:v1:` source key for idempotency; the contextual Athena panel renders scope lines with a "Scope" badge and their warnings, and adds them as custom lines (`unitCost: 0`); the full-review workspace marks legacy scope lines with `isScopeLine` (from their `source`) so they badge as "From your scope" and apply with their reviewed unit, and defaults their manual target-search tab to assemblies. No schema/migration change, no permission change (`crm.read` / `crm.write` as before), no RLS change, no Athena-core change (the parsing stays in the ai-estimate-assist domain module). Regression coverage: `app/tests/ai-estimate-assist.scope-lines.test.ts` (beta scope → 11/2/1/64 scope lines, kitchen package at qty 1 with warning, attached window-cleaning candidate at 11, scope-line apply + idempotent skip + duplicate/unsupported-unit skips) and `web/src/components/estimate-assist/contextual-athena-panel-scope-lines.test.ts` (Scope badge, $0 custom-line add, warnings render). This is branch source only until exact-head hosted CI, review, and merge; staging acceptance (ask Athena on the staging estimate with the beta scope, confirm the four scope lines with no 64 SF leak, add one and price it) is still owed after merge and promotion. Overlap note: PR #1231 (item #4 main path) MERGED as `aaba4dc7`; this branch was rebased onto it. The dedup follow-up (delete the structured estimator's per-clause copies in favor of `scopeItems.ts`) remains open.
## Staff proposal acceptance captures signer name + signature — 2026-12-01 (branch `fix/portal-signature-capture`, PR pending)

Beta finding #7, first slice (Dec 1 staging run): accepting a proposal offered only a one-click "Mark accepted" with no signer name captured, so the acceptance carried no proof of who accepted. The portal-side capture already existed (DES-10-F7: `acceptAsPortalCustomer` requires printed name + drawn signature, rendered by PR #1207); the staff side had none — `ProposalsService.accept()` stored only status/`respondedAt`, and the Prisma schema comment even recorded "Staff accept()/reject() leave these null." Staff acceptance of a sent/viewed proposal now requires the same signer record: `POST /api/v1/proposals/:id/accept` accepts `{ signerName, signatureDataUrl }` (name 1–200 chars; drawn base64 raster image under the shared magic-bytes rule, ≤ 2,000,000 chars), validated by Zod at the HTTP boundary, in the service, and by the existing migration trigger — a request without them 400s before any status check. The proposal stores `signerName`, `signerEmail` (linked customer email on file, null when unlinked, never a request value), `signatureDataUrl`, and `signedAt`; no signer IP/user-agent is recorded (those would be the staff member's). The delivery event carries `signerName` with `source: "staff_recorded"`. Both staff accept surfaces share one form (`web/src/components/proposals/staff-proposal-acceptance-form.tsx`, name + `SignaturePad` + "The customer provided this name and signature." confirmation, submit disabled until all three): the proposal detail workflow panel ("Mark accepted") and the staff portal preview ("Accept proposal"). The server action pre-checks the same rule and forwards the body. Display is free: the staff proposal page already renders the Acceptance card and the portal post-acceptance view already renders the recorded signature, so a staff-recorded acceptance shows in both, plus the proposal PDF Acceptance block. No schema/migration change, no permission change (`documents.manage` still gates accept), no RLS/policy change (same staff write policy; the portal narrow policy untouched). Offline acceptance of drafts is unchanged (channel + note, no signature) — adding a signature step there is a named follow-up. Regression coverage: service tests (valid accept stores the record + event metadata; missing/blank name, typed-name-only, one-zero-byte, base64 prose, and mistyped image all 400 with no write; draft and lost-race still 409), controller tests (technician 403, forwarding, bad bodies rejected before the service), live-RLS integration call sites updated to pass the signer record, and web source tests for the shared form, both call sites, and the action forwarding. All new tests were verified to fail against the unmodified implementation (service suite fails to compile on the new 4-arg call; controller forwarding assertion fails). This is branch source only until exact-head hosted CI, review, and merge; staging acceptance (accept a sent proposal from the staff panel on staging, confirm the Acceptance card and portal view show the signer name + signature) is still owed after merge and promotion. Named follow-ups: (1) customer-only portal view — the `/portal/proposals/...` preview still renders the contractor command-center navigation; (2) change-order signature step — CO approval is still one-click with no customer signature.
## Proposal form defaults are the org's company and the latest ready estimate — 2026-12-01 (branch `fix/proposal-form-defaults`, PR pending)

Beta fix-list item #11 (Dec 1 staging run): creating a proposal from estimate v1 ($604, ready) opened the form on "Use project intake only" (the contractor had to change it to "v1 · ready · $604.00") and defaulted the company to "404 TradeOS LLC" (had to be changed to Demo Contractor Co.) — two defaults pointing at the wrong thing, easy to send a proposal built on the wrong source with the wrong company, feeding item #3. The estimate select now preselects the latest ready version: `resolveInitialProposalEstimateId` (`web/src/lib/proposal-form-defaults.ts`) returns an explicit `?estimateId=` when present (even a draft id, which the form still treats as intake because it is not submittable), otherwise the highest-version estimate with status `ready` (newest `createdAt` breaks a version tie), otherwise "" (intake) when no estimate is ready — the intake-only option stays available as an explicit choice. The company default is fixed server-side so the form default and the PDF rendering agree: `ProposalsService.previewProjectDraft` resolves the default through `resolveOrganizationCompanyName` (`app/modules/documents/branding.ts`, the same precedence PR #1227 gave the PDFs: Brand Studio display name → legacy organization-settings company name → organization record name → "Your Company Name"), instead of the bare `project.organization?.name`; an explicit `companyName` query parameter still wins. Both create paths store the same default when no company name is supplied (`createFromEstimate` previously stored null; `createFromProject` previously stored the bare record name or null), so the stored name agrees with the PDF even when the field is cleared. No schema/migration change, no permission change, no RLS change, no endpoint or response-shape change; the DES-10 status-check idempotency/confirmation wiring is untouched (a status-check confirmation for intake is not carried onto an auto-defaulted estimate, per the existing rule that a confirmation belongs to the estimate it was made for). Regression coverage: `app/tests/proposals.service.test.ts` (preview prefers the Brand Studio name over the record name — the beta scenario — legacy-settings fallback, explicit name wins, both create paths store the org default; the four default tests fail against the unmodified service) and `web/src/lib/proposal-form-defaults.test.ts` (latest-ready selection, version ordering, intake fallback, URL estimate wins, form wiring; the wiring test fails against the unmodified form). This is branch source only until exact-head hosted CI, review, and merge; staging acceptance (open the new-proposal form on the staging Demo Unit A project and confirm estimate v1 is preselected and the company reads Demo Contractor Co.) is still owed after merge and promotion.

## Athena reviewed code and permit lookup

Explicit code and permit questions with a US state use the existing
`costbook.read` tool and reviewed Costbook database registry when the Athena
kernel, router/planner and action engine are enabled. A missing state produces
one clarification. Responses include up to three citations and official URLs
with guidance to confirm applicability directly. Authenticated HTTP and
PostgreSQL RLS coverage exercises the route. Staging acceptance is separate.

## Today carries an Athena composer card below the greeting — 2026-12-02 (branch `fix/athena-today-composer`, PR pending)

Billy's word (Dec 2, from a phone screenshot of Today in dark mode): the Athena block sat at the very top of Today as the page title and did not look right. It is now a composer card below the greeting hero: no "Athena" title, no "Operations partner" label, no toggle, no attention cards inside it (they duplicated the Needs You section below). The card reads as the TradeOS T-mark avatar (`/brand/mark-copper-1024.png`) beside a plain "Ask about your work…" input, with **Add file** and **Add scope** controls underneath and Send. The greeting and the day's work are the title of the page again. The composer renders on the today view only; the Needs You / Today's Work views no longer carry an Athena section (the full workspace still lives at `/athena`, one tap away in the app nav). The estimate-notes handoff panel, result cards, and job-note flows are untouched; retry now replays the scope the failed request was submitted with instead of the picker's current state; the standalone `/athena` page is unchanged; the job-scoped workspace keeps its fixed job scope (no scope picker) but its compact composer now includes Add file.

Add scope is an explicit picker, not the old implicit scope rows: `buildAthenaScopeOptions` (`web/src/lib/athena-scope-options.ts`) derives up to 12 options from already-loaded Today data — today's/week's jobs (job + owning project + customer, ids carried on `TodayWorkItem` from the dispatch loader), projects from tasks, estimates and invoices parsed from record hrefs on attention/progress items. No fetch is added anywhere (the workspace and Today contract tests both forbid it); with no records loaded the picker says so and the request goes to the whole business. Picking a scope overrides the page scope for that request; the attached scope shows as a removable chip.

Add file attaches the file's name/type as a text note on the request only. Athena cannot read file contents in this build (multimodal is Missing; AIE-022), so the bytes never leave the browser, no upload endpoint is involved, and both the UI caption ("Only file names travel with your question — Athena cannot read file contents yet.") and the request note say so. No model, provider, flag, or backend change.

Dark-mode copper, same PR (Billy's follow-up on the same screenshot): the dark theme's `--copper` was pale tan `#e8c99a` while light used true copper `#b87333`, so copper accents rendered beige in dark mode. Dark `--copper` is now `#b87333`, unified with light. Re-verified downstream (all ratios recomputed with a WCAG pipeline validated against the file's existing claims): primary button `#0d0a07` on `#b87333` is 5.21:1 in both themes; `--accent-foreground` `#f2ddc2` on the new 16%-copper accent surface (rgb(43,31,20)) is 12.15:1; the copper focus ring clears 3:1 (4.95:1 background, 4.55:1 card, 3.35:1 input); sidebar primary/ring follow the same token. Stated trade-off: small copper text on dark surfaces is now at the AA threshold (4.55:1 on card, 4.95:1 on background) rather than comfortably above it. Two old contrast claims in comments did not reproduce when recomputed (the dark accent comment's 4.33:1 / 5.20:1; the status-badge comment's 6.12:1 light) and were corrected to the operative on-accent pairs (light 4.80:1, dark 12.15:1). The cinematic entry is unaffected — it defines its own route-local `--copper: #c98460`. The brand manifest copper `#C98460` is a separate brand token and was not changed. Regression coverage: `web/src/lib/athena-scope-options.test.ts` (job/project/customer/estimate/invoice derivation, dedupe, cap), `web/src/app/globals-tokens.test.ts` (new dark-copper pin test), and the updated `athena-workspace-contract`, `athena-estimate-handoff-contract`, and `today-command-board-contract` tests. This is branch source only until exact-head hosted CI, review, and merge; staging acceptance (Today in dark mode at 390px: composer card below the greeting, copper reads as copper, scope picker and file attach work) is still owed after merge and promotion. Named follow-ups: (1) a dedicated Athena photo for the avatar (the TradeOS T-mark stands in); (2) reading attached file contents (multimodal, AIE-022).

## Athena eval floors raised to 1.0 — 2026-12-04 (branch `feat/athena-eval-floors-1-0`, PR pending)

Founder decision Dec 4, 2026 (Billy: "use your recommendation for most" — Forge's recommendation was to raise, since the evals measured 1.0 across the board). Regression floors raised from retrieval micro-F1 1.0 / estimate accuracy 0.875 / aggregate 0.9375 to 1.0 / 1.0 / 1.0 (routing intent floor already 1.0, unchanged). Changed in both copies that must agree: `EVAL_ESTIMATE_ACCURACY_FLOOR` and `EVAL_AGGREGATE_FLOOR` in `app/modules/athena-eval/runner.ts` and `BASELINE_ESTIMATE_ACCURACY_FLOOR` / `BASELINE_AGGREGATE_FLOOR` in `app/tests/athena-eval.test.ts`; recorded with the reason in `docs/athena/README.md` ("Evaluation baseline") per the runner's own rule. The 8 intent-gap routing messages are NOT admitted as cases — they stay recorded as found gaps in #1268, not cases, per the founder decision. No case, fixture, formula, or scorer change; no model/provider/spend-cap change; no migration or schema change. This is branch source only until exact-head hosted CI, review, and merge; staging evidence: none — deterministic backend-only change, no user-facing behavior.

## Athena dictation and jobsite photo review

Today, the job workspace, and the Athena page share the same composer. The dictation control inserts browser-recognized speech into editable text and falls back to keyboard typing or system dictation. A single jobsite photo is resized and re-encoded to JPEG on-device. The composer shows a removable thumbnail before Send, and the authenticated Athena chat sends the image to Gemini for a draft response. No new storage, action authority, or credentials are needed. Live device and staging acceptance are pending.

## AIE-011 document intelligence implemented — 2026-12-04 (branch `feat/aie-011-document-intelligence`, draft PR #1280)

The AIE-011 design (merged as PR #1269, squash `0f19564b`) is implemented. Approved reference files flow through a reviewer-approved manifest into a shared document index (`knowledge_document_passage`, migration `20261204120000_add_knowledge_document_passage`: passage/document/revision identity, collection/publisher/jurisdiction/applicability facets, edition and effective interval, 64-hex document + passage hashes, source locator, body text, generated `search_vector` tsvector, manifest/batch/review/publication state; GIN index on the search vector; ENABLE + FORCE RLS). Runtime reads admit approved current/superseded rows for any authenticated org session; ingestion writes only under the transaction-local `app.knowledge_document_ingestion` flag; no DELETE policy (withdraw, never hard-delete).

One read-only search service (`app/modules/knowledge-runtime/documentSearch.ts`) serves both entry points: `GET /api/v1/knowledge/documents/search` and `GET /api/v1/knowledge/documents/:passageId` (both explicitly guarded by `costbook.read`, independent of the legacy search which has no permission check), and the Athena provider (`knowledgeEngineProvider.ts`, in-process, never HTTP loopback). Admission: approved only, withdrawn never, superseded only on explicit `includeHistorical`, effective interval must cover the as-of date. Freshness clocks: 30-day recheck for codes/ordinances/regulations/amendments, 180-day for guides; stale and unverified labels are computed from the passage's own check date. The claim builder admits a `"document"` evidence kind (sourceId = passage_id, sourceVersion = revision_id, sourceHash = passage_sha256, orgId null, expiry from the passage's own recheck clock); the Truth Protocol gains a signal-based document-assertion scan that withholds unsupported cited sentences (listed as unverified with a labeled reference pointer, recorded in the ledger's `withheldDocuments`, never in `invented`). The eval gains a documents section (11 cases DOC-001–DOC-011, micro-F1 1.0 with its own floor, reported separately and never in the aggregate) plus the §5 worked case as DOC-TP-001. The importer (`documentImporter.ts` + `npm run knowledge:import-documents`) takes a reviewer-approved manifest only: offline dry-run validation (schema, hashes, uniqueness, authority/jurisdiction, dates, locators, size limits) with bounded quarantine reasons and zero rows on failure; transactional publish under the ingestion flag with per-document advisory locks, duplicate no-op, revision-conflict and revision-order failures, supersession of the previous current revision; withdrawal support. Publish statements are batched for session-pooler latency (multi-row inserts, single lock/existing statements; 60 s + 100 ms/passage transaction budget) after the first live staging publish expired the per-passage round-trip budget (2026-12-23). A read-only References view (`/costbook/references`) shows source/edition/freshness per passage. Two-tenant RLS integration coverage is in `app/tests/rls.integration.ts` (CI-only; `test:integration` needs Docker Postgres, not installed in this VM).

No real archive is imported by this lane (DOE 317 guides, Indiana/OSHA 964 records stay staged reference only): archive-format adapters and a reviewer-approved manifest are follow-ups, as are the withdrawal re-check at render time and the customer-estimate surface (document evidence stays OFF the customer-estimate surface until the send-path check proves the destination gate). Known gap, measured not hidden: paraphrases with no verbatim term fail under AND term matching — the AIE-010 synonym/alias decision, not a case the eval pretends to cover. Staging acceptance (small approved batch; catalog + Athena cite the same passage/revision; duplicate import; failed refresh; supersession; withdrawal; two-tenant live RLS run) is owed after merge and promotion.

## ABC catalog import capacity guard

The importer defaults to a 256 MiB free-space reserve and stops between batches when the target has less room. This does not provision a destination or prove a persistent catalog import. [Import runbook and evidence](architecture/ABC_PHASE2_FULL_IMPORT_EVIDENCE.md#capacity-guard-for-future-runs). To run or resume the import, follow the [ABC catalog import runbook](operations/ABC_SUPPLY_CATALOG_IMPORT.md).

## Team & Time crew GPS

## Walkthrough punch-list suggestions — 2026-12-10 (branch `fix/walkthrough-athena-suggestions`, PR pending)

The Dec 9, 2026 staging walkthrough of the Crowell Condo #3 Final Punch List & Cleanup scope exposed two defects in the Athena suggestion pipeline. P0: four of five accepted suggestions landed "NEEDS TARGET RESOLUTION" and the in-card estimate-database search returned nothing for "garage door wall switch" or "garage" — the Knowledge Engine candidates carry synthetic `knowledge:` ids with no org DB row, and the org-only target search has nothing to match on a fresh org, so every line had to be hand-priced. Direction chosen (Forge's recommendation): (a) let an accepted suggestion land as a priced custom line without requiring a cost-item target match — (b) alone cannot fix the stall, because a reference row surfaced by search still cannot be committed as a target. An unresolved knowledge candidate whose corpus record carries a price now keeps that reference price as `unitCost` and applies as a priced custom line at the server-derived corpus price and unit (the `ai-estimator:reference:v1:` source key embeds the corpus id and provenance status ahead of the idempotency hash, so the saved line keeps its reference identity); unverified reference pricing is labelled in the line's `reviewWarnings` (AIE D2), documented rates are labelled as documented, and a knowledge line with no target and no corpus price is still skipped. The review UI counts an accepted priced-custom line as ready to apply, shows its reference price on the card for targetless suggestions only (resolved lines show a "Target price" instead), and reports reference-only search matches instead of an empty list. P1: the same scope was classified as one trade ("Bathroom Remodel" on staging, "Painting" on current main), the bathtub deep-clean and final cleanup were never suggested, and the draft proposed an excluded garage-door opener, a full-kitchen cabinet set for one 4-ft cabinet, duplicate window lines, and a whole-scope blob line. The fix: a multi-trade punch-list scope classifies as `Punch List / Final Cleanup` with no single trade (single-trade scopes still resolve to their trade); numbered scope items are kept at 1 EA even when quantity-less (quantity-less unnumbered fragments are still dropped); punch-list drafts match each described item on its own clause (confidence ≥ 40), suppress assemblies and whole-set items for single-item (quantity 1 EA) clauses — the whole-set filter (`isWholeSetCandidate`, `structuredEstimator.ts`) only engages at quantity 1 EA, so a 2 EA clause can still surface a whole-set candidate — and filter candidates the scope excludes ("No opener replacement", "Cabinet interiors are not included", "No waxing or polishing") — exclusion matching requires a whole excluded concept, repeated matches keep clause-scoped draft ids with clause-local quantities, quantities inside a limit qualifier ("no more than", "not to exceed", "excluding") never replace the work quantity, a room name alone never counts as a second trade, and punch-list missing information uses punch-list fields instead of the unrecognized-trade "project type" question. The Crowell draft now produces exactly the seven founder-rate lines at the draft's quantities ($745; the $700 total Billy approved uses 3.875 hrs for touch-ups and belongs to the stated-total flow, not the draft). The legacy `POST /ai-suggestions` path still skips unresolved suggestions — deliberately out of scope. No schema/migration change, no permission change, no RLS change. Regression coverage: `app/tests/walkthrough-athena-suggestions.test.ts`, `app/tests/structured-ai-estimator.walkthrough-punch-list.test.ts`, and `web/src/components/estimate-assist/ai-estimate-assist-scope-lines.test.ts`. This is branch source only until exact-head hosted CI, review, and merge; staging proof (ask Athena on the staging estimate with the Crowell scope, confirm the seven priced lines, apply them, confirm the applied prices) is still owed after merge and promotion.

Dec 16, 2026 staging acceptance Row 3 (#1274) ran the punch-list builder with per-line stated amounts and got 13 lines totalling $605 instead of 7 lines at $700: seven $0 placeholder duplicates of the scope text, six corpus lines, windows at quantity 15 (the "$15 each" rate parsed as a count), and the $155 touch-ups missing. Fix (branch source until exact-head CI, review, and merge): a scope clause carrying a contractor-stated amount drafts as a priced scope line at that amount, labelled "Contractor-stated — confirm before quoting"; corpus candidates attached to a stated clause are suppressed; dollar amounts are blanked before quantity extraction so a rate can never become a quantity; apply re-derives the stated price server-side from the accepted description. The exact fixture now drafts seven lines (120/80/60/165/155/80/40) totalling $700 in regression tests; the prose Crowell scope still drafts the $745 corpus set. Staging re-proof owed after merge and promotion.

The Team & Time clock in this branch will let a worker opt in during an assigned open shift, once the matching web and Edge deployments land on staging. The foreground page samples the device about once a minute. Authorized supervisors see last-known locations in a separate Crew GPS panel on Today and can open the map. A missing permission, signal or browser capability never prevents a punch or changes payroll. Protected schema rollout and signed-in phone validation are pending. The map and list expire stale points even when a refresh fails. Stop disables sampling immediately and can be retried if the server could not confirm it.

## Project creation shows save progress — 2026-12-10 (branch `fix/walkthrough-project-save-progress`, PR #1364 draft)

Walkthrough finding (Dec 9, 2026): creating a project hung on a bare "Saving…" for ~40s with no progress detail. While a project save is pending, the new-project form (`web/src/app/(app)/projects/new/form.tsx`) now shows a `SaveProgress` indicator in a `role="status"` live region: elapsed seconds with staged copy — "Creating project…" 0–7s, "Still saving…" 8–19s, "Still saving — this is taking longer than usual. Please keep waiting; the project will open when the save finishes." 20s+. The indicator mounts only while pending, so the timer starts at 0 on every save and unmounts when the save settles. The stages are elapsed-time bands, not backend steps: the client cannot see inside the server action, so it reports what it does know. The create path itself is unchanged (sequential project POST then estimate POST for the estimate intent). This is progress visibility only — the ~40s hang itself is NOT fixed. Regression coverage: `web/src/app/(app)/projects/new/form-save-progress.test.ts`. This is branch source only until exact-head hosted CI, review, and merge; staging acceptance is still owed after merge and promotion.

## Lockout screen gains sign-in-as-different-user escape — 2026-12-10 (branch `fix/walkthrough-lockout-signin`, PR #1367 pending)

Dec 9 staging walkthrough finding: arriving signed in as the deactivated S052 test account showed "Workspace access unavailable" with only "Retry Today" — a dead end with no way into the app. The lockout itself works as designed; the gap is only the missing escape. The lockout screen (`web/src/components/dashboard/today-access-state.tsx`) now has a "Sign in as a different user" submit button in a form using the existing `logoutAction` (`web/src/app/actions/auth.ts`), which clears the session cookie and redirects to `/login`. The lockout is otherwise unchanged — the deactivated account stays locked out and must sign in with a different account. Regression coverage: `web/src/components/dashboard/today-command-board-contract.test.ts` pins the escape path. This is branch source only until exact-head hosted CI, review, and merge; staging acceptance (S052 account sees the new button, clicks it, lands on `/login`, still locks out on re-sign-in) is still owed after merge and promotion. Out of scope, not fixed here: "Workspace settings" still routes a locked-out user to `/settings`, which may itself be unreachable without a verified role.

## Organization pricing defaults applied to estimates — 2026-12-09 (branch `feat/walkthrough-pricing-defaults`, PR pending)

The Dec 9 staging walkthrough (P2) found Settings > Pricing showing Region, Labor, and Markup all "Not configured", so the $40/hr rate used in the fictional $700 punch-list quote lived nowhere in the app and had to be applied line by line. The defaults were already stored — `Organization.defaultLaborRate` / `defaultMarkupPercent` columns plus `costRegion` in the settings JSON, all writable from Settings > Pricing — but nothing consumed them. They are now applied as starting points, not locks: new estimates seed `profitPct` from the org's default markup percent (flowing into totals through the existing `recalculate()` markup path, still changeable via `setPricingMode`); a custom labor line may omit `unitCost` on `POST /api/v1/estimates/:id/line-items` when its unit is hourly (HR/hour/hours) and the server resolves the org's default labor rate, storing it on the line so it stays individually editable (400 with a clear message when no default is configured; non-labor custom lines and non-hourly labor lines still require an explicit cost, since the default is a per-hour rate); the estimate builder prefills a fresh hourly labor line with the default rate and lets a cleared field submit blank so the backend default applies. A stored default that is negative is treated as unset at apply time, and saving a negative labor rate or markup in Settings > Pricing is rejected (400). The region default has no line-level consumer and is intentionally not resolved. No migration — the columns already existed. Regression coverage in `app/tests/estimate-engine.service.test.ts`. This is branch source only until exact-head hosted CI, review, and merge; staging proof with a synthetic org (set defaults in Settings > Pricing, confirm a new labor line picks up the default rate, confirm a fresh estimate starts at 0% markup and the prompt applies the org default only on explicit tap, confirm a line stays editable) is still owed after merge and promotion.

**Markup seeding superseded (Dec 11, 2026, issue #1395, owner decision):** new estimates now start at 0% markup — the org default markup percent is no longer seeded into `profitPct` at creation. The estimate builder prompts for explicit markup while a draft sits at 0%, offering the Settings > Pricing default as a one-tap value; the prompt is dismissible and never blocks drafting, and markup value plus dollar effect are shown in the summary strip, Price stage, and Review totals. Existing estimates are unchanged; `defaultMarkupPercent` remains the suggested value. The default labor rate behavior above is unchanged.

**PricingPanel Apply cache reconciliation (Dec 14, 2026, branch `fix/pricing-panel-apply-cache`):** the Dec 11 prompt repair reconciled the markup prompt's confirmed pricing-mode response into the cached estimate detail before refreshing, but the PricingPanel's own Apply (and the overhead/tax save) discarded their confirmed responses and relied on the follow-up detail GET alone, so a slow, stale, or failed refresh left the pre-apply total on screen until a reload. All three confirmed pricing responses now merge through `reconcileEstimatePricingResponse` (`web/src/lib/estimate-markup-prompt.ts`), preserving cached line items; a shared per-estimate freshness tracker sequences pricing responses and detail refresh GETs by start order so a delayed earlier response cannot regress a newer confirmed total, and checklist write stamps captured at mutation start preserve a tick or clear made while the pricing write was in flight. The refresh still runs afterwards as the full-record authority. The 0% markup default with prompt is unchanged. Regression coverage: `web/src/lib/estimate-markup-prompt.test.ts` and `estimate-pricing-panel-apply-contract.test.ts`. Branch source only until exact-head CI, review, merge, and staging proof.

## Brand Studio logo-set path writes the PDF logo storage reference — 2026-12-10 (branch `feat/870-logo-storage-reference`, PR draft pending)

Issue #870 founder decision (Dec 10, 2026): store a storage reference — never fetch a user-supplied URL at PDF render time. The hardened PDF loader (`app/modules/documents/pdf-logo-storage.ts`) already read the `SettingsAssetUpload(orgId, "logoUrl")` slot, but Brand Studio's URL-set path never wrote it: pasting a storage URL (or an external URL, or clearing the logo) after an upload left a stale slot, so PDFs kept rendering the old uploaded logo while Brand Studio showed the new one. New `app/modules/documents/pdf-logo-reference.ts` reconciles the slot on every logo save — `BrandStudioService.updateProfile` and `OrganizationSettingsService.updateSettings` compute the plan before their transaction and apply it inside it (`planPdfLogoReference` / `applyPdfLogoReferencePlan`): a pasted URL naming the org's own object in the private `project-files` bucket is verified against Storage metadata (PNG/JPEG only, 24 B–1 MB) and upserted with the derived bucket/path/content-type/size; the org-owned proxy URL `/api/brand-assets/<orgId>/logoUrl` leaves the slot untouched; any other value (external URL, another org's object, unverified object, cleared logo) deletes the slot. The loader and renderers are unchanged and resolve the org logo only through the loader; output tests pin that a Brand Studio `logoUrl` (including the TradeOS master-logo fallback) never becomes a PDF image, with company-name fallback. Backfill: `app/scripts/backfill-pdf-logo-references.ts` (dry-run by default, `--apply` to write, per-org `--org-id` + `--user-id`, owner/admin only, idempotent) derives the reference only for verified owned-storage URLs; external-URL logos stay unrendered until re-uploaded. Regression coverage: `app/tests/pdf-logo-reference.test.ts` (9 tests), service reconciliation tests in `app/tests/brand-studio.service.test.ts` and `app/tests/settings.service.test.ts`, PDF precedence tests in `app/tests/documents.pdf.test.ts` and `app/tests/proposal-pdf-branding.test.ts`. This is branch source only until exact-head hosted CI, review, and merge; staging acceptance (seeded fixture + visual inspection of estimate/proposal, invoice, and contract PDFs at realistic lengths) is still owed after merge and promotion.

## D-870-1/D-870-2 Brand Studio fixes — 2026-12-11 (branch `fix/brand-studio-empty-colors`)

Empty brand colors now save as unset instead of rejecting every Brand Studio save for a fresh org; malformed non-empty colors reject with a field-naming message surfaced on save/upload/removal and inline in the color fields. Invoice and contract PDF titles fall back to ink for near-white accents. Branch source only until exact-head CI, review, merge, and promotion; #870 acceptance checks 1–6 already pass on staging, check 7 (backfill dry run) remains blocked on a staging-configured operator shell.

## Invoice detail links the governing contract — 2026-12-14 (branch `feat/invoice-contract-relation`, PR pending)

#1409 linked the related Estimate and Proposal on invoice detail and left Contract unlinked because invoices carry no contract foreign key and no selection rule existed. The rule now implemented is Forge's recommendation under Billy's Dec 7, 2026 use-the-recommendation rule: invoice reads resolve `contractRelation` at read time to the most recently signed contract on the invoice's project (legacy signed rows without `signedAt` rank by `createdAt`; draft/sent/viewed/voided contracts are never eligible), tenant-scoped through the project. Equally recent signed contracts resolve as `ambiguous` and no signed contract as `none`, both with no contract id — the detail page's Billing card links a resolved contract directly and otherwise links the project's contracts list (`?tab=contracts`) instead of guessing which agreement governs. No schema, migration, permission, or RLS change; the response field is additive. Regression coverage: `app/tests/invoices.contract-relation.test.ts` asserts the resolver and the real serializer/service output, plus the invoice detail page test. This is branch source only until exact-head hosted CI, review, and merge; staging acceptance (invoice on a project with a signed contract links it; a project with none links the contracts list) is still owed after merge and promotion.

## UUID-gate sweep for remaining routers (2026-12-14, branch `fix/uuid-gate-sweep-remaining-routers`)

Follow-up from #1427, whose Known Limitations/Follow-Up named the remaining
routers (and the unguarded jobs `:taskId`). Audit of every
`app/backend/routes/*.ts` router on `origin/main` `7a1ef502` found the
malformed-UUID → generic-`500` defect still reachable on admin, AI estimate
assist, brand studio, change orders, closeout, contracts, cost database
(`:subcategoryId`), costbook codes (permit-task/fee-review/estimate IDs),
CRM (customers/addresses/equipment/job-notes/invoice-payments), customer
portal, equipment, estimate engine, intelligence, jobs `:taskId`, labor,
materials, project-customer-scope, projects (including site-visit/file/task
IDs), proposal generator, and suppliers; several other routers
(assemblies, Athena approvals/observability, costbook `:id`, knowledge
passage, supplier-integration queue) were already safe only because their
controllers parsed the param. All UUID path parameters are now gated at the
router with the established `uuidPathParam`/`z.guid()` pattern returning the
central `400 Validation failed`, and the three raw UUID query parameters
(permit-task/fee-review `?projectId=`, CRM notes `?entityId=`) are validated
in their controllers. Non-UUID params are deliberately not gated:
starter-catalog `:templateId` slugs, ABC `:itemNumber`, and settings
`:assetKey`. No schema, permission, or tenant-scope change. Coverage:
`app/tests/routes.uuid-param-sweep.test.ts` and
`app/tests/uuid-query-param.controllers.test.ts` (61 cases; 51 failed
pre-fix, all pass post-fix, including slug/item-number/asset-key routing
controls). Branch source only until exact-head CI, review, merge, and
promotion; staging re-verification owed after merge (e.g.
`GET /api/v1/projects/undefined` returns 400).

PDFKit loading is lazy (branch `fix/pdfkit-lazy-dependabot-ignore`, #1440 follow-up): invoice, contract, proposal, and estimate-materials renderers load pdfkit via cached dynamic import (`app/modules/documents/pdfkit-loader.ts`) only when a PDF is rendered, so a broken pdfkit/fontkit upgrade cannot take down the whole API at cold start — only PDF endpoints would fail. pdfkit stays pinned at 0.20.2 and Dependabot now ignores pdfkit `>0.20.2` for `/app` until the CJS runtime can load ESM fontkit. No route, schema, pricing, or tenant-access change.


2026-12-16 staging acceptance (Row 12b) found the same family once more: "When is the dispatch scheduled to start for project …?" was denied 403 with empty `contextUsed` because bare "dispatch" is a mutation keyword and no read-only phrase matched. The interrogative forms "when is the dispatch" and "what time is the dispatch" (shared check in `app/modules/athena-router/dispatchQuestion.ts`) are now read-only: the router classifier returns `dispatch_overview` and the kernel policy classifier returns `draft_response`. Imperatives containing the same words ("Cancel the dispatch scheduled for tomorrow", "Dispatch scheduled crew at 7") and create-estimate requests remain denied mutations, except the explicit-ID crew/technician assignment exception described in docs/athena/SECURITY_MODEL.md. The kernel assembles the authorized dispatch context for these questions on both the router/planner path and the policy-only path (`ATHENA_ROUTER_PLANNER_ENABLED=false`, the default), scoping the provider to a project GUID named in the message when no job/project scope is attached; the draft answers from that context (including each job's `scheduledStart`) instead of the general dispatch-tool summaries, which still serve general overview questions. Guardrails unchanged: invented dates refused, unverified prices withheld/labelled.


2026-12-17 staging re-proof of #1455 (Row 12b) was PARTIAL: no 403, dispatch context attached, verified `scheduledStart` claim present — but the final message withheld the verified date as "(no matching record)". Root cause: the draft echoed the question's noun ("The dispatch is scheduled to start …"), which was not a whitelisted subjectless-continuation opening in the truth protocol, so the sole-subject binding fallback never fired. The whitelist now includes the generic-noun dispatch openings ("the dispatch is/starts/…", "the scheduled start is …") beside "the job/project …", verb-adjacent so a named unadmitted job ("The dispatch for JOB-999 starts …") still refuses. The fallback's other conjuncts are unchanged (exactly one admitted date subject with aliases, exact ISO-date match, asserted-field check). Review hardening on the same PR: the dispatch/scheduled-start openings are date-only, so a matching-cents amount in a dispatch opening ("The dispatch cost is $1,100.00.") does not bind the estimate subtotal, and an unadmitted subject identifier named anywhere in the sentence ("… on 2026-11-24 for JOB-999") blocks sole-subject fallback binding for every subjectless opening. Invented dates refused and unverified prices withheld/labelled, re-proved on staging after merge+promotion.

Project-file Storage mutations (Dec 18, 2026 dogfooding fix, PR #1473): the private `project-files` bucket carries no Storage RLS policies granting authenticated inserts/deletes, so project document uploads, intake photo saves, and file deletes through the user-token Supabase client were denied and surfaced only as a generic "Something went wrong" (reproduced on staging: storage insert returns 403 "new row violates row-level security policy"). All project-file Storage mutations in `web/src/app/actions/projects.ts` now go through the service-role admin client (`createSupabaseAdminClient`), matching settings assets, expense receipts, and the project-file download proxy; each action authorizes first through the API (session + tenant-scoped project access) before touching Storage, and upload failures log server-side. Staging UI proof (JPG + PDF upload to a synthetic project, list/render/persist) is owed after merge and staging promotion; production attachment of the Condo #3 photos follows production deploy verification.

Athena error logging (Dec 19, 2026 bug-class audit Step 3, findings 4/8; branch `fix/athena-error-logging-step3`): unknown-error conversion points in the Athena tool dispatcher, action engine, and kernel (including claim/plan validators) now log the original sanitized error class/message/stack with org/tool/request context before collapsing to the safe reason code, which caller and audit behavior keep unchanged. Best-effort audit/telemetry flushes, telemetry span drops, terminal-transition persistence, memory extraction, generation persistence, and idempotency completion failures warn-log with the cause while preserving their swallow behavior. The background failure classifier logs the sanitized cause (warn when retryable, error when terminal) while its returned code-only classification and retry semantics are unchanged. No prompt/response or customer content is logged; the shared log sanitizer also scrubs connection strings, URL userinfo, and sensitive `KEY=value` pairs inside error messages. Branch source only until exact-head CI, review, merge, and promotion.

Web action error logging (Dec 19, 2026 bug-class audit finding 1, fix-order Step 2a; Step 1 is PR #1474): invoice and proposal server actions no longer convert unexpected errors to "Something went wrong." silently. The shared helper `web/src/lib/action-errors.ts` (`actionErrorMessage` / `logActionError`) preserves exact user messages and return shapes — domain `ApiClientError` 4xx messages pass through unlogged (the backend owns that record), while `ApiClientError` outside 400-499 (5xx or malformed 2xx) and all non-API errors (network, malformed response, coding errors) emit one structured server log line (`web_action_unexpected_error` with action name, entity identifiers, sanitized error name/message/stack; never tokens, payload bodies, or customer PII) before the same generic message returns. Best-effort swallows (record-payment failure recording) log at warn. Enforcement: local ESLint rule `tradeos/no-silent-action-error` (`web/eslint-rules/`) bans bare catches, generic-message returns, and swallow `.catch` fallbacks without a log/helper call in web server actions/routes — error-level on the migrated `invoices.ts`/`proposals.ts`, warn-level elsewhere as a shrinking exemption until Step 2b. Step 2b (same day) migrated the remaining surfaces — projects, onboarding, auth, contracts, customers, closeout, field, customer-portal, job-expenses, invoice-payment-reconciliation, and the composite-import route — including same-shape silent ternaries whose fallback wording differed from "Something went wrong.", best-effort swallows warn-logging with entity context, and reasoned parse/validation-fallback exemptions (recovery URL parse, job-revision validation, composite-import JSON parse); the rule is now error-level across all web server actions/routes with no exemption list. User-facing messages and return shapes are preserved byte-for-byte (site-specific fallbacks pass through the helper's `fallbackMessage`; contract signing keeps its legacy Error-message passthrough). Observability only: no money, invoice, payment, or customer behavior changes. Branch source only until exact-head CI, review, and merge.

Athena ask-first + waste math (2026-12-21, PR #1516, merged Dec 21, 2026 at founder approval): the scope-to-estimate draft now asks targeted follow-up questions when scope is underspecified in ways that materially change quantities (deterministic `assessScopeFollowUpQuestions`, max 3, no model call; specified scopes are not interrogated), and every quantity line shows step-by-step waste/overage math (base, waste %, waste quantity, subtotal, rounding, purchase total) that recalculates in the web UI when an item is swapped (`web/src/lib/quantity-math.ts`). Prices still come only from grounded Costbook data with stale/unverified labelling preserved; Athena still cannot send or delete anything and invoices stay read-only preview. Preview proof passed Dec 21, 2026; staging re-proof follows promotion.

## Document frame.css deployed-path fix — 2026-12-21

Document-frame HTML renders (closeout/warranty and other frame surfaces) 500'd in deployed environments: `frame.css` was resolved cwd-relative while `@vercel/node` `includeFiles` lands it repo-root-relative (`/var/task/app/modules/documents/frame.css`), so the lookup ENOENT'd (s069 evidence run 50917554772). `resolveFrameCssPath()` now resolves module-relative, correct in repo and deployed layouts; layout regression tests cover both. S069 stays `IN_REVIEW` until retained evidence re-PASSes on promoted staging.

## Invoice/proposal real email send — Lane 1 (2026-12-23, branch source only)

Real email send (Lane 1, 2026-12-23): invoice send, proposal send, and proposal resend queue customer email through the S074 durable outbox (`invoice_sent` / `proposal_sent` kinds, migration `20261224010000_add_document_email_outbox_kinds`), atomic with the status transition in the request transaction. Send refuses 409 with no linked customer email and 503 when email delivery is not configured, before any mutation — no in-app-only fallback. Invoice totals render cent-exact; proposal totals whole dollars from the verified send-gate snapshot with D2 labels verbatim. No portal link or PDF attachment rides the email. Delivery events record `deliveryChannel: "email"` with the outbox id. See [modules/resend-delivery.md](modules/resend-delivery.md). Implemented and unit-tested on branch `feat/lane1-invoice-proposal-email`; not merged, not deployed, no staging proof yet — synthetic staging proof (TEST Org) and Billy's per-item word for real-customer sending remain the gates.
## Athena voice/photo transport + durable multi-turn — 2026-12-23 (dark)

Three flag-gated slices landed as code, none enabled in any environment: stored-photo reference transport into material-intake extraction input (`ATHENA_PHOTO_INTAKE_ENABLED`, #870 reference-only), final-transcript dictation envelope with provenance/no audio (voice policy unchanged under `ATHENA_VOICE_ENABLED`), and durable org+user-scoped conversations with forced RLS, S048 delete-on-request and 90-day retention ceiling (`ATHENA_CONVERSATIONS_ENABLED`, routes 404 while dark, migration `20261224010000_add_athena_conversations`). Existing inline photo attach and client dictation were verified on main and not rebuilt; `/chat` behavior unchanged. Remaining: storage reader + intake endpoint, web voice-channel wiring, chat-turn persistence/context-window consumption, staging migration + signed-in proof with Billy watching. Design: docs/athena/roadmap/athena-voice-photo-conversation-transport-design.md.
Update 2026-12-25 (local, dark, unpushed): storage reader + metadata-only resolve endpoint, web voice-channel wiring, and chat history/persistence integration are built behind the same flags; nothing enabled, staging proof still owed. See the design doc's 2026-12-25 section.
Update 2026-12-25 (attachment reconcile + conversation list UI, local, dark, unpushed): stored-photo chat turns persist a server-minted `project_photo` attachment reference (ids + generated path, re-resolve by ids, #870; no migration), and the full Athena workspace gains capabilities-gated conversation list/resume/archive/delete (archived view-only, compact resume unbuilt). Nothing enabled; staging proof still owed for every flag.
Three flag-gated slices landed as code, none enabled in any environment: stored-photo reference transport into material-intake extraction input (`ATHENA_PHOTO_INTAKE_ENABLED`, #870 reference-only), final-transcript dictation envelope with provenance/no audio (voice policy unchanged under `ATHENA_VOICE_ENABLED`), and durable org+user-scoped conversations with forced RLS, S048 delete-on-request and 90-day retention ceiling (`ATHENA_CONVERSATIONS_ENABLED`, routes 404 while dark, migration `20261224030000_add_athena_conversations`). Existing inline photo attach and client dictation were verified on main and not rebuilt; `/chat` behavior unchanged. Remaining: storage reader + intake endpoint, web voice-channel wiring, chat-turn persistence/context-window consumption, staging migration + signed-in proof with Billy watching. Design: docs/athena/roadmap/athena-voice-photo-conversation-transport-design.md.

Athena Q2 material-intake route/UI slice (2026-12-24, PR #1599 merged `eae5f79c`, dark; wrong-photo draft fix prepared 2026-12-25 on local branch `fix/q2-wrong-photo-draft`, not yet merged or deployed — draft/error bound to submitted project+input, obsolete in-flight responses discarded, picker states the ~0.5 MB JPEG eligibility limit, no downscale): `POST /api/v1/athena/material-intake/extract` and the project-intake panel are wired dark — surface gated by `ATHENA_PHOTO_INTAKE_ENABLED` (404/hidden while off), live Gemini extraction by `ATHENA_MATERIAL_INTAKE_LIVE_EXTRACTION_ENABLED`, labelled fixture fallback otherwise, stored-photo-only (#870, legacy fileUrl refused), fail-closed spend cap + usage ledger, review-only draft, no estimate write. No flag enabled in staging or production; signed-in staging proof with Billy watching remains before any enablement.

Note (2026-12-31, staging extraction proof): Ask Athena material-extraction requests returned the kernel denied state ("Not permitted", HTTP 403) because a draft-creation verb ("create a draft material list") matched the bare "create" mutation keyword in both classifiers. The material-intake route cannot produce that state (flag gates 404 or labelled-fixture fallback; every supported role carries its `billing.read` bar) and the intake panel is unmounted since the Dec 27 simplification, so the proof ran through chat. Read-only extraction asks now classify as `draft_response` via the shared check in `app/modules/athena-router/materialExtraction.ts`; extraction paired with a genuine mutation verb (send/update/create-an-estimate/…) remains a denied mutation. No flag, route, or permission change; signed-in staging re-proof owed.
## Documents delete control for non-photo documents (2026-12-23)

The project Documents tab gains a delete control for non-photo
documents, surfacing the existing delete path and `crm.write` gate
already used by the photo panel, with a named-file confirm and an
allowlisted return landing. No route, contract, permission, or schema
change. Staging proof (synthetic records only) follows merge-train
promotion; no production deletion is part of that proof.

Note (2026-12-24, web-research Slices S-A + S-B, dark): S-A policy (`app/modules/athena-kernel/webResearchPolicy.ts`) plus S-B research tool — Gemini grounding client, citation validation against grounding metadata, publisher-domain tier post-filter, PII-redacted server-built queries, injection/price rejection, org-scoped forced-RLS finding store (`athena_web_research_findings`), and D4 ledger attribution — behind `ATHENA_WEB_RESEARCH_ENABLED` (default OFF) and per-org `allowWebResearch` opt-in (default OFF). The tool is not registered or routed; S-C UX and S-D eval/staging evidence remain, and nothing is enabled in production. See docs/athena/roadmap/athena-web-research-design.md.
S102 deposit + payment-schedule terms: design approved by Billy 2026-12-21 (D1–D9), implemented in PR #1604 (relational terms, frozen billing plan at acceptance, milestone billing, org defaults, due visibility; no payment collection — S103 owns portal self-pay, livemode fence untouched). Acceptance freezes the terms package actually shown to the customer; milestone amounts are frozen against invoice edits/sends, net of succeeded refunds, and change-order adjustments reconcile with the Option A billing ledger. The additive migration `20261224120000_add_payment_terms_billing_milestones` applies after merge (manifest 116, alongside the two other 20261224120000 migrations); staging live-RLS/browser evidence and Billy's same-day production-migration click follow merge. S102 is not DONE until that evidence lands. Lane B (2026-12-25, local/unpushed, no migration): milestone split, clear org defaults, dark fixed-date cron sweep (flag off, no vercel.json entry), credit change orders end to end, contract PDF renders the frozen milestone snapshot; S050 readiness contract written in the backlog + `docs/architecture/S050_LAUNCH_STABILIZATION_PLAN.md` (S050 stays PLANNED behind S048 DONE + READY-slot gates).

<!-- ci-fix-dec27-draft-train -->
## Pending draft changes affecting this document (2026-12-27)

As of 2026-12-27, the following draft PRs were `status:do-not-merge` — not merged, deployed, or enabled — and would affect the subject of this document if they later pass review/CI and merge. Until then, implementation status on `main` is unchanged; each merging PR must update this document to record its shipped behavior.

| Draft PR | Title |
| --- | --- |
| #1613 | perf(s094): Today bootstrap aggregate endpoint, prep |
| #1614 | fix(today): stop Day timeline time label hard-clipping in narrow blocks (#1479) |
| #1618 | docs(settings): record Billy 2026-12-25 approvals — pricing policy leave empty, push keep off |
| #1620 | feat(settings): live read-only Knowledge Engine counts panel |
| #1623 | feat(athena): standalone review-notes screen matching draft frames 1263:2449/2480 |
| #1625 | feat(a11y): static accessibility guard pinning S095 baseline |
| #1628 | fix(auth): signup success slot, 44px auth touch targets, login-verify Card |
| #1630 | fix(estimate): stack materials panel on phones so text is not squeezed |
| #1632 | ci(s096): nightly regression timeouts, retained run-scoped logs, flaky rules |
| #1633 | fix(web): accessibility audit — focus, contrast, labels, touch targets |
| #1634 | fix(sec,perf): owner/admin money gates, brand URL schemes, list caps (lane5 quality) |
| #1638 | feat(518): catalog price-freshness surfacing + estimate-line recipe snapshots |
| #1640 | fix(518): CSI 04 Masonry division + render reviewedOn/regionalBasis provenance |
| #1642 | feat(518): D1 near-match ordering/label, D2 unit datalist, D4 TARGET kept |
| #1643 | feat(documents): dark Copperline field renderers — scope, work order, site visit, handover |
| #1645 | feat(documents): dark Copperline money renderers — payment receipt, account statement |
| #1647 | feat(ui): Dialog, Sheet, Tabs, Toast primitives + toast/sheet/tab fixes |
| #1648 | feat(abc-catalog): delta sync leg for #735 acceptance item 5 |
| #1659 | feat(needs-you): dark field-issue list, deterministic, D2 verbatim, link-only |
| #1660 | feat(abc): fail-closed production environment gate, sandbox default (#719) |
| #1661 | feat(field): dark offline note outbox + clientMutationId dedupe, migration staged |
| #1662 | feat(s103): dispute card/banner, Stripe link-out, portal-silent, gated re-request (dark, sandbox only) |

Note (2026-12-28, S094 Today bootstrap aggregate, #1613): PR #1613 adds `GET /api/v1/today/bootstrap` as prep (pending until this PR merges) — one authenticated request in one request-scoped RLS transaction returning every Today queue section with payloads verbatim from the individual endpoints and role gating mirroring `loadTodayData` (never wider than the raw endpoints). This is the conditional S094 pair with #1665; S094 remains not DONE — retained `s094` evidence at the exact promoted SHA is still owed, and no serving/promotion claim follows from the merge.

Note (2026-12-28, auth signup fixes, #1628): signup success slot, 44px auth touch targets, and login-verify Card rendering fixes land with PR #1628; no auth contract, route, or permission change.
Proposal cleanup lane 1 (Dec 27 2026, draft stacked on Lane B traps
#1676): send snapshot freezes customer-visible text with the amounts
(portal/PDF/staff read the frozen record), proposal update optimistic
concurrency (`expectedUpdatedAt`), estimate-backed create inherits
project scope, new-form defaults follow the selected source, detail
page leads with lifecycle actions and a status-aware editor. No
schema/route/permission change; nothing sent, merged, or deployed.

Lane B traps (Dec 27 2026, draft stacked on #1627): `partially_paid`
invoices keep staff Record Payment + mark-paid (backend and UI), staff
payment history is listed cent-exact, Send/Void/Mark-paid are
`billing.write`-gated confirm-before-submit actions with inline
refusals, saved line deletes confirm, and manual markup/margin/
overhead/tax or pricing-policy apply can no longer be layered onto a
stated-total draft (finalize also refuses a carried layer; variance
gate only strengthened). S103 stays dark; no sends/payments/deploy.

Lane B job-add audit fixes (Dec 26 2026, local/unpushed at authoring): estimate/proposal money-field finite/max validation with `priceLow <= priceHigh` on merged values; stated-total variance basis aligned to the line sum (`subtotalCost`) in the builder with no markup prompt on stated-total drafts; proposal create/send/resend/reject/duplicate no longer un-award a won project (pre-award statuses only, org-scoped); expense cost summary's latest-estimate lookup is org-scoped. No schema, route, permission, or RLS change.

Note (2026-12-28, #1630): estimate materials panel stacks on phones so text is not squeezed.
Note (2026-12-28, #1614): Today Day timeline time label no longer hard-clips in narrow blocks (#1479).
Note (2026-12-24, web-research Slices S-A + S-B, dark): S-A policy (`app/modules/athena-kernel/webResearchPolicy.ts`) plus S-B research tool — Gemini grounding client, citation validation against grounding metadata, publisher-domain tier post-filter, PII-redacted server-built queries, injection/price rejection, org-scoped forced-RLS finding store (`athena_web_research_findings`), and D4 ledger attribution — behind `ATHENA_WEB_RESEARCH_ENABLED` (default OFF) and per-org `allowWebResearch` opt-in (default OFF). S-C (2026-12-25, dark, local unpushed while serving is paused) closes both S-B blockers — PII-safe admitted-subject query construction (`webResearchQuery.ts`, raw question never forwarded) and atomic D4 budget reservation (migration `20261225120000_add_athena_web_research_budget_reservation`, reserve-before-dispatch + finalize-in-place) — and adds the dark research panel/result card/review queue, Settings per-org opt-in toggle, `ATHENA_WEB_RESEARCH_ENABLED` in `app/.env.example`, and dark tool registration. Routes 404 and UI hides while the flag is off; per-org opt-in defaults OFF. S-D eval (floor 1.0) + staging evidence remain before any flag flip, and nothing is enabled in production. See docs/athena/roadmap/athena-web-research-design.md.

Note (2026-12-25, Q3 automatic in-chat trigger, dark, local unpushed): kernel wiring in `webResearchTrigger.ts` + `service.ts` — researchable technical question + flag on forces a corpus search; hit = zero research calls, proven miss = one automatic `runWebResearch` call (org opt-in/PII-safe query/atomic D4 gates unchanged, fail-closed), finding rendered deterministically in chat with the D2 label verbatim, refusal falls through to draft with a not-web-verified warning. Flag default OFF, nothing enabled; staging evidence still gates any flip.

Note (2026-12-25, web-research Slice S-D eval, dark, local unpushed): `app/modules/athena-eval/webResearchEval.ts` adds 55 deterministic recorded fixtures across trigger discipline, tier discard, injection, invented citation, PII redaction, cap/flag/opt-in refusals, and the estimate-render block, each category and overall gated at floor 1.0 and run by `npm run athena:eval` (measured 55/55). No live web, model spend, or database in the eval. Staging evidence (synthetic TEST Org denial legs, migrations, RLS, signed-in proof) still gates any flag flip; nothing is enabled in production. See docs/athena/roadmap/athena-web-research-design.md.

S102 deposit + payment-schedule terms: design approved by Billy 2026-12-21 (D1–D9), implemented in PR #1604 (relational terms, frozen billing plan at acceptance, milestone billing, org defaults, due visibility; no payment collection — S103 owns portal self-pay, livemode fence untouched). Acceptance freezes the terms package actually shown to the customer; milestone amounts are frozen against invoice edits/sends, net of succeeded refunds, and change-order adjustments reconcile with the Option A billing ledger. The additive migration `20261224120000_add_payment_terms_billing_milestones` applies after merge (manifest 116, alongside the two other 20261224120000 migrations); staging live-RLS/browser evidence and Billy's same-day production-migration click follow merge. S102 is not DONE until that evidence lands.

Note (2026-12-27, audit finding 14, dark): tool `confirmationPolicy` declarations (contextual/always on the mutating tools) were registry-validated but consulted by no text-channel gate, and every registered tool is risk `low`, so approval could never trigger. The declaration is now wired through `athena-permissions/policy.ts`, `athena-action-engine/engine.ts`, and `athena-tool-registry/{policy,dispatcher}.ts` behind `ATHENA_CONFIRMATION_POLICY_ENABLED` (default OFF). Off/absent preserves the armed no-approval behavior exactly (founder decision 2026-12-04); only explicit enablement makes contextual/always tools require a verified bound approval, failing closed on a missing/invalid declaration. Tool risk/confirmation declarations were not reclassified (voice channel already consults them). Nothing is enabled in any environment.
## Auth/portal limiter keying — audit finding 6 (2026-12-27, draft held)

Auth/TOTP and customer-portal rate limiters no longer key the tight
budget (20/15min, unchanged) on client IP: it is per
account/token/credential/session (SHA-256 hash only), so shared Vercel
egress with `TRUST_PROXY` unset cannot lock all users out together. A
coarse per-IP ceiling (default 200/15min,
`AUTH_RATE_LIMIT_IP_MAX`/`CUSTOMER_PORTAL_RATE_LIMIT_IP_MAX`) still
bounds guessing across distinct identities. `parseTrustProxy` fails
closed: `"true"`, /0 CIDRs, hop counts over 10, and malformed values
are rejected to `false` with a `trust_proxy.config_rejected` warning.
Billy's remaining env click (not done by this lane, no production env
change): set `TRUST_PROXY="1"` in Vercel Production + Preview for the
backend project so the IP ceilings and IP logging use the real client
IP. Draft + `status:do-not-merge`; no merge/deploy/enablement.
Note (2026-12-28, #1632): S096 nightly regression timeouts, retained run-scoped logs, and flaky rules.

Note (2026-12-28, settings push/pricing, #1618): pending until this PR merges — the Settings push toggle renders disabled and honest (no service-worker/web-push/VAPID delivery path exists; stored value untouched, email/digest unaffected) per Billy 2026-12-25 approval to keep push off, and the pricing-policy empty state clarifies the legacy suggestion is markup-only at 0% overhead with new estimates still starting at 0% (2026-12-11 decision); pricing policy stays empty, no values invented, and markup-mode policy % becomes estimate profit % on apply.
<!-- ci-fix-dec27-draft-train -->
## Pending draft changes affecting this document (2026-12-27)

As of 2026-12-27, the following draft PRs were `status:do-not-merge` — not merged, deployed, or enabled — and would affect the subject of this document if they later pass review/CI and merge. Until then, implementation status on `main` is unchanged; each merging PR must update this document to record its shipped behavior.

| Draft PR | Title |
| --- | --- |
| #1613 | perf(s094): Today bootstrap aggregate endpoint, prep |
| #1614 | fix(today): stop Day timeline time label hard-clipping in narrow blocks (#1479) |
| #1618 | docs(settings): record Billy 2026-12-25 approvals — pricing policy leave empty, push keep off |
| #1620 | feat(settings): live read-only Knowledge Engine counts panel |
| #1623 | feat(athena): standalone review-notes screen matching draft frames 1263:2449/2480 |
| #1625 | feat(a11y): static accessibility guard pinning S095 baseline |
| #1628 | fix(auth): signup success slot, 44px auth touch targets, login-verify Card |
| #1630 | fix(estimate): stack materials panel on phones so text is not squeezed |
| #1632 | ci(s096): nightly regression timeouts, retained run-scoped logs, flaky rules |
| #1633 | fix(web): accessibility audit — focus, contrast, labels, touch targets |
| #1634 | fix(sec,perf): owner/admin money gates, brand URL schemes, list caps (lane5 quality) |
| #1638 | feat(518): catalog price-freshness surfacing + estimate-line recipe snapshots |
| #1640 | fix(518): CSI 04 Masonry division + render reviewedOn/regionalBasis provenance |
| #1642 | feat(518): D1 near-match ordering/label, D2 unit datalist, D4 TARGET kept |
| #1643 | feat(documents): dark Copperline field renderers — scope, work order, site visit, handover |
| #1645 | feat(documents): dark Copperline money renderers — payment receipt, account statement |
| #1647 | feat(ui): Dialog, Sheet, Tabs, Toast primitives + toast/sheet/tab fixes |
| #1648 | feat(abc-catalog): delta sync leg for #735 acceptance item 5 |
| #1659 | feat(needs-you): dark field-issue list, deterministic, D2 verbatim, link-only |
| #1660 | feat(abc): fail-closed production environment gate, sandbox default (#719) |
| #1661 | feat(field): dark offline note outbox + clientMutationId dedupe, migration staged |
| #1662 | feat(s103): dispute card/banner, Stripe link-out, portal-silent, gated re-request (dark, sandbox only) |

Note (2026-12-28, #1625): static accessibility guard (`scripts/a11y-static-check.mjs`, `a11y:check`/`a11y:test`) pins the S095 baseline — img alt, no bare div/span onClick without role or backdrop opt-out, anchor href, root html lang — clean on the current web tree; manual keyboard/screen-reader S095 evidence remains serving-gated and nothing is enabled. Note (2026-12-30, #1776): S095 audit slice on current main fixed the concrete defects the static audit found — 10 placeholder-only inputs gained aria-labels (assembly create, change-order line item, estimate-assist search, settings search), the tree's one icon-only button gained a name, settings search gained combobox/listbox semantics for its arrow-key highlight, the What's-new scroll region became keyboard-focusable, and 39 dynamically rendered form-error paragraphs gained `role="alert"`; the static guard now pins all three defect classes (placeholder-only control, icon-only button, unannounced error text). S095 certification is NOT claimed and the sprint stays PLANNED: manual keyboard/screen-reader evidence at 1440/768/390 remains owed. Note (2026-12-30, S101 reconciliation): S101 is DONE — the guided tour merged via integration C-M4 #1738 (`ce99f7d90`) and its last dependency S048 reached DONE in #1775, so the stale Dec 26 local-prep/PLANNED record is reconciled in `docs/SPRINT_BACKLOG.md` (post-hoc signed-in 390/1440 evidence owed). The S095 automatable remainder landed in PR #1783: nested `<main>` in Athena review notes removed, Brand Studio nav labelled with 44px targets, hidden Athena file input named, loading/Saved announcements gained `role="status"`, decorative spinners hidden from assistive tech, and the static guard now also pins unnamed controls generally, nav/iframe/dialog names, icon-only links, positive tabIndex, zoom-disable, and component-level `<main>` — clean on the tree. S095 stays PLANNED only on dependency S070; manual certification is post-hoc under merged=done. Closeout status labels now have a single source (`web/src/lib/closeout-status-labels.ts`) shared by workspace and customer portal, and the preview drift detector treats 402 DEPLOYMENT_DISABLED as paused, not drift (#1610).
## Restore merge-train sequencing + nav contract — 2026-12-27 (draft, held)

Audit finding 22: the Dec 27 draft queue collides on app-nav (#1672/#1682/#1686), Settings (#1674/#1675/#1687/#1690), project workspace (#1671/#1683/#1691), and proxy (#1681/#1682); #1668 links Settings to `/dashboard/knowledge-coverage`, which #1673 deletes (404 if #1668 lands first); #1675 sits behind #1674 with #1677/#1689 as siblings on it; #1689 stacks on #1675 rather than #1684 and rewrites supplier-evidence, risking the D1/D2 stale badge. Sequencing for #1678–#1693+ and the collision groups is recorded in `docs/operations/RESTORE_MERGE_TRAIN_DEC27.md`. Guardrail: `web/src/components/shared/app-nav-contract.test.ts` (5 tests) asserts nav/audited-surface hrefs resolve to page routes, label consistency per href, proxy matcher resolution, Costbook evidence deep-link survival (no redirect fix needed — #1689 retains deep links, no `redirects()` config exists), and stale-badge presence once #1678 lands; negative-proofed against the #1668+#1673 combination. Draft + `status:do-not-merge`; nothing merged, deployed, or enabled while serving is paused.
## Observability / a11y / CI Node 24 — 2026-12-27 (draft, held)

Audit lane 15/17 fixes, draft held PR only (no merge/deploy/spend): every
workflow `node-version` pin is now 24, matching `engines: 24.x` and the new
`.nvmrc` (42 pins were Node 20); verification scope detection moved to the
unit-tested, fail-closed `scripts/ci-scope.mjs` (unclassified paths and
diff failures run every suite; a new Root script tests job runs `pr:test`
for `scripts/`/`forge-*` changes instead of both aggregates passing
vacuously; aggregates fail on a missing scope verdict). `--input` diverges
from Figma inputs-only to `#857a6a` (3.87:1 on background vs 1.33:1;
`--border` unchanged), field-page links meet 44px, and an axe WCAG 2.1 AA
component gate covers the real form primitives. SLO journey signals now
aggregate in-process (bounded ring buffer, per-instance scope labeled in
the `/ready` payload, throttled `slo.aggregation_warning` log, process-CPU
proxy warning) — no external vendor or signup; a durable fleet aggregate
still needs a founder-gated log-drain decision. Coverage thresholds remain
un-set pending a measured baseline (an unmeasured threshold would be
another vacuous gate).
Audit finding 17 — data integrity + schema drift (2026-12-27, held draft PR #1707, `status:do-not-merge`, not merged/deployed): polymorphic Comment/Attachment/Notification/Activity/TagAssignment writes resolve the `entityType`/`entityId` subject against its owning table with the caller's org in the predicate before inserting (`app/modules/intelligence/entityOwnership.ts`; foreign subject, parent comment, or activity-event link = 404, nothing written), and attachment storage references must be generated objects under `organizations/<orgId>/` (or the subject project's generated prefix) with matching Supabase object URLs (400 otherwise, mirroring finding 9). Schema drift is frozen in `app/prisma/schema-drift-baseline.json` (14 migration tables with no Prisma model; 14 partial unique indexes incl. `uq_portal_payment_attempts_one_active_per_invoice`; measured migrate-diff drops: 13 tables, 45 indexes, 1 column (49 at measurement; 4 tenant indexes modelled on main since, baseline shrunk in integration batch 2)) and `app/scripts/schema-drift-guard.cjs` fails migration-safety CI on any new drop, statically and against a real migrated PostgreSQL 16. No schema change, no migration staged or applied. Follow-up: model the 14 tables, shrinking the baseline each time.
Role coherence (audit findings 7/8/19, Dec 27, 2026, held draft): dispatcher is scheduler-only — `company.manage`/`settings.manage` are owner/admin only, so `requireOrgAdmin()` no longer admits dispatcher/estimator to billing checkout/portal, Athena organization policy, feature flags, settings update, Brand Studio writes, or company-profile update; `dispatch.manage` scheduling is retained. Admin passes every CRM role gate (equipment, service agreements, import, company read, notes, payments). `requireRoles()` normalizes estimator→dispatcher; viewer is never normalized to technician on write gates (read-only, proven by closeout/project-task tests). Expenses: reads `billing.read`, create/update/receipt owner/admin/dispatcher/technician (estimator denied, matching jobs-RLS visibility), void owner/admin only. Technicians capture photos (image only) and site visits only on actively assigned jobs (no scheduling/rescheduling, no deletes), backed by policy-only migration `20261227120000_role_coherence_technician_capture` (manifest 117). DB residue: `current_app_can_administer()` still admits dispatcher for tables that use it directly; the API gate above is the enforced boundary until a follow-up RLS narrowing.
Copperline print-fix (2026-12-26, branch `copperline-printfix-dec26`, local/unpushed, zero deploys): proposal/contract/progress+final invoice PDFs drop the full-width near-black header band repeated every page for the shared white header + copper `#C98460` rule (`drawCopperlinePrintHeader`); HTML frames get the paper variant in print CSS. Proposal/contract totals render rounded whole dollars (Billy Dec 21, matching portal; proposal line detail stays cent-exact), invoices stay cent-exact, and frozen-snapshot unverified/stale claims print the verbatim D2 label on proposal lines/allowances/price note (project path now renders snapshot lines/allowances, not live post-send edits). Logo stays #870 storage-reference only. Pinned by `app/tests/pdf-copperline-printfix.test.ts`; synthetic captures in `~/workspace/your_files/copperline-printfix-dec26/`. Merges first in the Copperline order, before the field-document lane; nothing shipped or enabled.
| #1669 | feat(documents): dark Copperline credit note renderer, synthetic only |

Draft #1669 (stacked on `copperline-money-dec26`) adds the dark,
synthetic-only Copperline credit note renderer
(`renderCreditNotePdf` in `app/modules/documents/pdf-copperline-money.ts`)
per Billy's Dec 27, 2026 approval of all 7 credit-note recommendations
in `docs/copperline-credit-note-spec-dec26.md`: invoice-linked, positive
"Credit" presentation with ledger-supplied balances, tax mirroring the
original invoice, fixed reasons plus note, credit-on-account only
(refunds separate), and CN numbering with void-and-reissue. It is
presentation only — no credit-note model, migration, route, send path,
or ledger effect exists; each remains separately gated, and accountant
confirmation of the tax treatment is still owed before first real use.

Draft stacked on #1669 (`copperline-defects-dec27`, Dec 27 pixel-pass
defects): proposal/contract PDFs omit terms and payment-schedule
placeholder sections when no real content is supplied (supplied content
renders; contract terms verbatim only), proposal subtotal foots to the
displayed lines, the D2 unverified label prints exactly once with claim
tags stripped, and invoice PDFs drop the raw UUID with Progress/Final
title split. Dark/draft only — not merged, deployed, or enabled; Billy's
Dec 27 no-terms-for-now decision stands.
Note (2026-12-24, issue #518 assembly advisory, dark): `POST /athena/assembly-advisory/takeoff-line` behind `ATHENA_ASSEMBLY_ADVISORY_ENABLED` (404 while off, not enabled in any environment) connects a stored S065 takeoff line to compatible Assembly Catalog recipes — ask-first, D2-labelled, phase 6000 excluded (out of scope v1 per Billy 2026-12-24), read-only; it installs/maps/prices/applies nothing. Staging proof + UI surface still owed before enablement.

Note (2026-12-28, Train C batch 4 integration): #1642 518 D1 near-match ordering/label + D2 unit datalist + D4 TARGET kept, #1648 ABC catalog delta sync leg (#735 item 5, gated, full reload first), #1650 gated ABC maintain-leg workflow draft + staleness runbook, #1652 knowledge freshness report + dark dispatch, #1680 batch-all registry allowlist with dry-run, #1654 storage backup exporter/restore-verify/freshness, #1667 dispatch-only encrypted R2 backup workflow (dark, Billy R2 clicks before any run), #1656 forge draft secret-shape scan + #910 pilot record, and #1660 ABC fail-closed production environment gate (sandbox default, #719; production only after Billy portal + ABC approval) land together via integration batch. No migrations, no flag enablement, nothing sent, no workflow dispatched; ABC delta/knowledge/R2 legs stay gated or dark.
| #1702 | feat(field): dark offline foundation — SW app-shell + dedupe scope hardening (stacked on #1661, held) |

Note (2026-12-28, Train C-M2): migration batch #1638 + #1662 + #1661 + #1702 lands via integration (3 additive migrations, manifest 119→122 regenerated, never hand-unioned). S103 dispute surface dark/sandbox only, field offline dark, 518 freshness/snapshot surfacing only. Staging migration dispatch + proof after merge; production approval Billy's Review deployments click (not approved by lane). Flags OFF, nothing sent.

Note (2026-12-28, Train C batch 5 docs/fixall start): docs group #1649 component states, #1651 PILOT.md, #1653 S048 reconciliation, #1658 demo export-then-delete approval record, #1663 s082 acceptance packet, #1655 sprint-state reconciliation, #1716 Render staging follow-up risks; fixall start #1671 project workspace 16→9 tabs, #1683 workspace tab-content traps, #1691 project job-expenses batch read. No migrations, flags unchanged, nothing sent; staging pixel-accept of simplified workspace still owed on Render.
## Invoices list page + payment history — 2026-12-27 (draft PR #1682, not merged)

Cleanup lane 2 (pages audit Dec 27, 2026 §8): draft PR #1682 (`cleanup/invoices-list-dec27`, `status:do-not-merge`) adds the missing org-wide `/invoices` list on the existing organization queue backend (`GET /api/v1/invoices`, `billing.read`): Open / Overdue / Drafts / Paid / All tabs, one status badge per row plus the part-payment fact the badge alone hides (overdue + partially paid), cent-exact balance-due hierarchy, page-scoped summary strip, secondary-nav entry, and proxy matcher coverage. Payment history is on demand (`?payments=<id>`, one existing detail read per tap; amount/method/date, recorded-total vs paid-to-date gap explained) because the staff detail page never listed payments (audit §4.1) and that page belongs to the disjoint #1676 detail-traps lane. Read-only: no sends, no payment recording, no money-math, schema, permission, or backend change. Not merged, not deployed, serving paused to Jan 23, 2027; staging pixel-accept and detail-page panel reuse after #1676 remain owed.
## Customers notes crash fix + legacy staff portal deletion (2026-12-27, draft PR #1681, do-not-merge)

`CrmService.getCustomer` no longer shadows scalar `Customer.notes` with the `Comment[]` thread: the thread returns as `customerNotes` and the customer detail page renders scalar notes and the thread separately (previously any customer comment threw a React render error). The legacy staff-as-customer `/portal/*` pages (projects/proposals/contracts/invoices), their actions component, portal redirect branches, proxy matcher entry, and staff links into them are deleted; the magic-link `/customer-portal/*` surface is unchanged. Draft + held while serving is paused; staging pixel-accept owed at restore.
## Costbook supplier-evidence stale badge — 2026-12-27 (PR #1684 draft, stacked on #1678)

The Costbook supplier-evidence page (`web/src/app/(app)/costbook/supplier-evidence/page.tsx`) now applies the AIE-003 D1/D2 downgrade to priced observations: a row whose observed date is past the 90-day material window, or has no usable observed date, carries the stale badge (`CATALOG_STALE_PRICE_LABEL` with "N days since observed" or "no usable observed date"), reusing the `catalogPriceAge` helper from the stacked catalog stale-label change (#1678). Unpriced rows and current observations get no badge and no trust upgrade. Display only — no price is changed, promoted, or invented, and no pricing-resolution behavior changes. Contract coverage in `costbook-pricing-intelligence-contract.test.ts`. PR #1684 is draft + `status:do-not-merge`, stacked on #1678's branch; not merged, not deployed, no staging proof yet.
Athena Settings stale visibility (2026-12-27, draft stacked on #1620, `status:do-not-merge`, not merged/deployed/enabled): the Settings Knowledge Engine panel would show stale and unverified counts, warn when the next recheck deadline is within 14 days (naming the cohort that flips to `Stale — last verified YYYY-MM-DD` just after that instant — e.g. a regulation cohort checked 2026-12-03 flips just after 2027-01-02T00:00Z), and break freshness down by authority kind. Counts are measured live from the same aggregate stats path as #1620; nothing is published, recollected, sent, or re-dated by this change, and stale material remains searchable/citable with its label.
Cumulative billing cap (audit finding 10, Dec 27 2026, held draft PR): progress + full invoices against one estimate/contract could bill 150–200% of the agreed price. Cumulative non-voided invoicing is now hard-capped at signed contract / accepted proposal / estimate stated-total-or-total plus approved change orders, cent-exact, enforced at create, draft edit, and send; billing past the cap requires an explicit override reason recorded on the invoice (who/why/server-derived overage, migration `20261227233000_add_invoice_billing_cap_override`) and as an `invoice.billing_cap_override` event. Manual invoices with no basis are uncapped. Not merged/deployed; staging proof (progress-then-full refusal, override record, send refusal) owed in the restore train.

Note (2026-12-28, Athena honesty lane, held draft): Costbook lookup/recommend-price/analyze-margin now carry per-price D1/D2 freshness (`priceFreshness`: current/stale/unverified, price date, age, labels — material 90 days, labor 12 months; undated or non-documented reference pricing is "unverified — reference data, confirm before quoting"). Indiana plumbing passages from the pre-LSA-#26-128 corpus (675 IAC 16-1.4, effective before 2026-11-27) are stale-labelled with that D2 label and expire 2026-11-27 until recollection; source dates are never refreshed to clear it. The daily Gemini cap ($1/day default, unchanged) is now reserve-before-call/settle-after (migration `20261228120000_add_athena_spend_reservation`): an atomic $0.01 reservation row counts against the cap while in flight, settlement replaces it with actuals, non-chargeable failures release it, abandoned reservations expire after 15 minutes. Armed tool behavior, permissions, and confirmation policy are unchanged; nothing is enabled, merged, or deployed by this note.

Note (2026-12-29, integration C-M4): the #1631 enable stack lands on main as one integration merge — leads/portal Request changes/Q2/Q3/Q4/formula/transport/TOTP/S101 tour, five additive migrations (manifest 126→131), every flag OFF and leads dark; staging migration proof follows merge and production approval remains Billy's Review deployments click. Nothing enabled or sent.

Note (2026-12-29, final integration batches): C-M4 enable stack #1631 (squash ce99f7d90, staging migrations applied, production click Billy's), Batch8 #1670/#1694/#1687/#1633 (squash 7e415b11c), and Batch9 remainder (#1723 preview guard, #1714/#1721 Dependabot, #1717/#1725/#1726 CodeRabbit risk docs, #1724 Render sync, #1657 docs last) land on main with Render staging checkpoints each. #1719 prisma 8 held: CLI removes `prisma generate` (app jobs fail) and pulls high-severity tar advisories. #1621 S097 remains gated; #1711 Heroku closed superseded by Render; #1712 closed as superseded by the render-staging-dec28 checkpoint branch + #1724 sync (staging branch not promoted). Flags OFF, nothing sent, production untouched except Billy's migration click.

Note (2026-12-29, Tier 2 batch C, held draft): late-bot P2s from #1731/#1732 — backup restore-verify listing starts at the bucket root so the prefix selector sees `<target>/...` paths; ABC delta totals are reconciled (impossible totals and cumulative itemsSeen vs totalItems) before the watermark can advance; job-note dedupe insert is conflict-safe; field outbox schedules a bounded backoff retry after transport failure; estimate assembly pricing + recipe snapshot capture serialize with assembly mutations via tree locks. Draft held, not merged/deployed/enabled; nothing dispatched or sent.

Note (2026-12-29, Athena trust rail, held draft, dark): the Athena Workspace right rail (Figma 289:2 CONTEXT USED / TRUST / NOT IN THIS RESPONSE) is built behind `ATHENA_TRUST_RAIL_ENABLED` (default OFF, reported as `transport.trustRailEnabled` on `GET /api/v1/athena/capabilities`). Display-only over existing response metadata — `contextUsed` providers, `draftEvidence` counts (falling back to per-provider claim states), and budget-withheld providers under Not in this response; sections with no metadata hide, and the canonical frame's example exclusions (Inventory, Live location) are not rendered because no server metadata backs them. While the flag is off the workspace keeps its two-column layout, left-rail Context used, and static Trust card unchanged. Nothing is enabled, sent, or written by this note.

Note (2026-12-29, Figma named components, held draft): the seven Figma component groups with no named code counterpart (Dec 29 gap C table) now exist as dark, unused, presentational components — `RecordRow`/`WorkspaceHeader`/`ControlDock` (shared; first two delegate to `ListRowLink`/`PageHeader`, dock not wired into app-nav), `ScopeComposer` (athena; callback only, sends/writes nothing, not restored to Today), `FreshnessIndicator`/`SupplierPriceRow` (costbook; provenance semantics stay with `PricingProvenance`, unknown price never rendered as zero), `JobActualComparison` (projects; adoption gated on Q4 proof + enablement), `FieldRecord`/`FieldSyncState`/`PhotoEvidence` (field; no capture/queue/upload capability claimed, offline packet still gates). Skeleton + RadioGroup are in the separate primitives draft (#1762), not duplicated here. Contract coverage in `figma-components-contract.test.ts` (16/16). No surface adopts these yet; no flag, send, publish, or behavior change.

Note (2026-12-29, Jobs/Field TARGET dark slice, held draft PR #1765): shared field sync/conflict model (`web/src/lib/field-sync-model.ts` — envelopes by data-class tier, photo quota, dependency-ordered flush plan, park-and-review verdict classification, user+org scope partition), sync center on `/field` reading the existing per-user notes outbox, and office-review lane on Needs You (honest empty state; no server parked-record feed yet), all behind `FIELD_JOBS_FIELD_TARGET_ENABLED` (OFF by default, host-independent production fence). No IndexedDB/blob queue, server receipt, migration, send, money, or enablement in this slice; photo queue + office-review feed remain TARGET pending the offline-packet decisions and staging proof.

Note (2026-12-30, unbuilt integration batch): #1762 Skeleton/RadioGroup primitives, #1763 Athena trust rail (dark, ATHENA_TRUST_RAIL_ENABLED OFF), #1764 Figma named components (dark/unused), #1765 Jobs/Field TARGET dark slice (FIELD_JOBS_FIELD_TARGET_ENABLED OFF), and #1766 Money residue (reports/OCR intake/bank-sync scaffold dark, MONEY_REPORTS_ENABLED OFF, bank sync fail-closed) land together via integration/unbuilt-dec30, plus og:image metadataBase from the configured public origin (no localhost behind Render). Flags OFF, nothing sent/enabled; provider/offline/pixel decisions remain Billy's.

Note (2026-12-30, D10 estimator hybrid, merged via integration batch): shared Estimator block (name + mobile + email) wired into proposal/contract/invoice/field/money Copperline renderers, resolving frozen-at-issue > per-document override > Settings default; proposal send and contract creation freeze the resolved value into existing snapshot JSON. Settings fields empty by default (dark), no migration, nothing sent/enabled; per-document override persistence, invoice freeze column, Settings UI fields, and portal display remain follow-ups.

Note (2026-12-30, Purchase Order renderer, merged dark): `renderPurchaseOrderPdf` (`app/modules/documents/pdf-copperline-purchase-order.ts`) adds the vendor-facing Copperline Purchase Order as a renderer-only, synthetic-tested module — no PO model, migration, route, send path, persistence, or flag enablement. Cent-exact totals (subtotal = exact sum of visible lines; total only when tax/freight/discount all supplied; absent amounts render "Amount unavailable", never $0), cover default OFF, D2 verbatim label, removed lines absent from table and totals, terms configured-only or gated placeholder. Nothing sent/enabled/published; wiring to a vendor flow remains a separate gated decision.

Note (2026-12-30, Money gap lane B): provider-free bank CSV import preview (`POST /api/v1/money/csv-import/preview`, MONEY_CSV_IMPORT_ENABLED OFF, production-fenced, writes nothing) as the bank-sync alternative — no provider/spend/credentials, bank sync stays fail-closed; receipt OCR parser improvements (tax-after-rate, named dates, OCR digit confusions, tender/last-4, derived subtotal/tax, warned largest-amount fallback); dark `/money` reports UI (MONEY_REPORTS_ENABLED OFF outside production, 404 otherwise) with CSV/receipt tools under their own flags. Staging enablement only after proof; production untouched, no payments.

Note (2026-12-30, Money CSV commit, dark): `POST /api/v1/money/csv-import/commit` records reviewed CSV expense rows on one caller-chosen job via JobExpensesService, own flag MONEY_CSV_COMMIT_ENABLED OFF + production-fenced (preview enablement never enables writes), expense exact-role gate, income rows skipped (never payments), dedupeKey-derived idempotency UUID makes re-import replay-safe. No UI/provider/spend/payment; staging enablement Billy's word, production untouched.

Note (2026-12-30, S070 cross-workflow state continuity): status labels now have one canonical source — `lifecycleStatusLabels`/`getStatusLabel` in `app/domain/contracts.ts`, with web `formatStatusLabel` (`web/src/components/shared/status-badge.tsx`) delegating to it and no second web-only label map. Today, CRM, Projects, Dispatch, customer detail, intake, Athena trace filter, billing-plan milestones, and the customer-portal payment schedule all render through it, ending raw snake_case (`pending_signature`, `changes_requested`, `partially_paid`) and divergent wording (`Todo`/`To Do`, `Partially paid`/`Partially Paid`, lowercase dispatch options). Every canonical workflow status has an explicit label, pinned by `app/tests/domain.contracts.test.ts` and the S070 contract test in `status-badge.test.ts`. Presentation only: no status values, transitions, permissions, or data change; nothing enabled or sent.


Note (2026-12-30, Field offline remainder, dark): IndexedDB photo queue (`web/src/lib/field-photo-queue.ts` — outbox/blobs/fieldDay stores, per user+org scope, other-scope count-only, downscale-before-queue, one-photo-per-request flush on reconnect/foreground/Send now), server receipt + office review (`POST /api/v1/field-sync/photos`, `GET/POST /api/v1/field-sync/office-review`, migration `20261230140000_add_field_sync_records` — `field_sync_records` forced RLS + `project_files` org/clientMutationId/contentHash dedupe; replay verifies submitter/target/hash, closed-job photos park preserved, discard requires reason + audit event and never deletes the photo), office-review lane on Needs You now fed by parked records with apply/discard actions, cached field-day (today's jobs only, no money, 18h TTL, sign-out/account-switch cache purge), and host-independent production fences on the older field-offline/needs-you gates. Flags `FIELD_JOBS_FIELD_TARGET_ENABLED` + `FIELD_SYNC_RECEIPT_ENABLED` OFF by default, hard-off in production on any host; staging enablement after proof per Billy Dec 30, production untouched, no sends/money. Tier 3 (transitions/expenses/time queue) remains unbuilt and Billy-gated. Device copy deletes only on a deduped replay (two-phase confirm over the request-transaction commit ordering); a disabled receipt endpoint defers without consuming retry budget. Cached field-day renders while the field page is open; an offline-reload reader in the service-worker shell is deferred to the SW phase (tenant-safe shell identity unresolved) — the cache itself persists and purges on sign-out/org switch.

Note (2026-12-31, S085/S086/S087 dark cores, Lane C): S085 documented-provenance pilot structural audit (`app/modules/costbook/documentedProvenancePilot.ts`, COSTBOOK_DOCUMENTED_PROVENANCE_PILOT_ENABLED OFF + production-fenced; no data invented/promoted, licensed pilot set still external and the audit reports not-ready until it exists), S086 governed Athena estimate action plan/apply gate (`app/modules/athena-tools/estimator/governedEstimateActionPlan.ts`, ATHENA_GOVERNED_ESTIMATE_ACTIONS_ENABLED OFF; documented+priced lines only, hash-bound human approval, explicit denials, no price write, Estimate Engine authoritative), S087 operational action certification matrix (`app/modules/athena-operational-certification/certification.ts`, ATHENA_OPERATIONAL_ACTION_CERTIFICATION_ENABLED OFF; per-risk-class required checks, referenced-evidence-only certification, no tool registered/enabled). Sprints DONE on merge per merged=DONE; browser/staging certification and enablement remain post-hoc Billy-gated. Production untouched, nothing sent/paid.

Note (2026-12-31, S082/S083/S084, Lane B): S082 Carter catalog-only handling is now an explicit enforced rule (`app/modules/regional-supplier-evidence/catalogOnly.ts`): priced Carter observations, or any Carter price component, are rejected 422 at supplier-evidence ingest before any write; unavailable Carter rows are preserved with no invented price, and the list projection now carries `sourceUrl`, `catalogOnly`, and `handling` through to the review UI. S083 governed supplier SKU matching (`app/modules/costbook/governedSupplierSkuMatching.ts`, COSTBOOK_GOVERNED_SKU_MATCHING_ENABLED OFF + production-fenced, unwired): tenant/supplier-scoped identity, confidence + explanation on every verdict, ambiguity requires human resolution, connector contract has no price-apply path. S084 governed Costbook-to-Knowledge export (`app/modules/costbook/costbookKnowledgeExport.ts`, COSTBOOK_KNOWLEDGE_EXPORT_ENABLED OFF + production-fenced, unwired): deterministic sorted/content-hashed versioned export of approved same-tenant records only, provenance preserved, D2 label on non-documented records, placeholder/zero-price excluded, diff + rollback hash vs previous export; writes/publishes nothing. No price invented or promoted; production untouched, nothing sent/paid; enablement per-flag after staging proof, Billy's word.

Note (2026-12-31, S088/S089/S092/S093 Lane D, dark): financial actuals from recorded non-voided job expenses (`FINANCIAL_ACTUALS_ENABLED` OFF + production-fenced, partial coverage, never margin), expense quantity/rate/unit + approved change-order attribution (`JOB_ACTUALS_DETAIL_ENABLED` OFF), beta tenant lifecycle steps with counts-only export manifest (`BETA_TENANT_LIFECYCLE_ENABLED` OFF), support feedback capture/triage with consent-only allowlisted diagnostics (`SUPPORT_FEEDBACK_ENABLED` OFF). Additive migration `20261231120000_lane_d_s088_s089_s092_s093` (manifest 134, forced RLS, no DELETE policy). Nothing enabled/sent/paid; production untouched.

- 2026-12-31: Athena spend settlement casts Prisma-bound numbers to integer/numeric; uncast JS numbers bind as bigint and Postgres rejects the settlement function signature (42883), failing chat after the provider call on staging.

- 2026-12-31: Athena web-research grounding rejections now capture provider status (429 -> `grounding_quota_exhausted`, logged `athena_web_research.grounding_rejected`; budget/finalize failures logged too) instead of folding into "temporarily unavailable" — staging diagnosis: Google Search grounding 429s on a free-tier Gemini key while ungrounded chat succeeds, so grounding needs a billed Gemini project (Billy billing click, not code). Talk-through scope dumps now parse natural dictated form (comma/and/period clauses, word-number rates like "thirty dollars an hour", stated total in the dump) instead of one garbled $0 line; honesty rules unchanged.
- 2026-12-31: Google Search Suggestions display (dark): `searchEntryPoint.renderedContent` is now parsed unmodified, persisted on the finding row (`search_suggestions_html`, migration `20261231233000_add_athena_search_suggestions_html`, guard-trigger pinned, manifest 135), serialized as `searchSuggestionsHtml`, and rendered only in a scriptless sandboxed srcDoc iframe (no allow-scripts/allow-same-origin) in FindingCard and the chat ResultCard, as Google requires alongside grounded results. Present-but-unusable suggestions reject the finding whole; absent/null renders claim-only; the HTML never enters a prompt. Migration not applied by the lane (staging under standing governance, production with Billy's approval); CSP-enforce srcDoc-inheritance caveat recorded in `web/src/lib/csp.ts`; signed-in staging proof still owed (Gemini billing). Nothing enabled in production.

- 2026-12-31 (follow-up): talk-through dump also parses placeholder order / labelled fields / "customer is", rate forms `30/hr`/`$30/hour`/bucks, no-suffix address with comma-city, exclusions stated inside the dump (not charged), verb-gated "and" splitting with "including" kept whole, time colons ignored; review card hides money while blockers are open ($0.00 is a price claim).

> Jan 1, 2027 (lane H): billing balance arithmetic unified in `app/modules/invoices/balance.ts` with shared office=portal fixtures; nightly browser job renamed to static a11y + Playwright listing (no signed-in journeys — TEST-1 remains the gap).

> Jan 1, 2027 (lane J): Athena retrieval excerpts long public-regulation passages (4,045/9,227 over the 500-char fact bound), city-form permit parsing, corpus-table broad grants revoked by migration (staging first), freshness report splits clock vs runtime labels. No corpus republishing; production untouched.

> Jan 1, 2027 (lane I): quote-input protection — evidence-dated supplier approvals, single-supplier mixed-unit lookup refusal, price-review revision binding at send, tile-demo bags 0.11 EA/SF; additive migration 140 (`20270101160000_quote_input_protection`), staging apply after merge, production untouched.
