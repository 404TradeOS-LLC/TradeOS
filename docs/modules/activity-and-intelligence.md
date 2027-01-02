---

Lane F stack 3 (2026-12-27, draft): builder Athena aside launches the single structured Estimate Review; legacy ai-suggestions HTTP routes retired. No activity/intelligence behavior change.
status: current
owner: platform
last_verified: 2026-09-14
source_of_truth: false
related_code:
  - app/modules/intelligence
  - app/backend/routes/intelligence.routes.ts
  - app/backend/controllers/crm.controller.ts
  - app/backend/controllers/estimateEngine.controller.ts
  - web/src/components/shared/global-command-palette.tsx
  - web/src/components/shared/notification-center.tsx
  - web/src/lib/intelligence.ts
---

# Activity and Intelligence

## Purpose

Provide the shared activity, notification, recent-item, feature-flag, search, and read-only cross-domain summary primitives that connect multiple product areas.

## Source code locations

- `app/modules/intelligence/*`
- `app/backend/routes/intelligence.routes.ts`
- `web/src/components/shared/global-command-palette.tsx`
- `web/src/components/shared/notification-center.tsx`

## Core models

- `ActivityEvent`
- `Notification`
- `SavedView`
- `RecentItem`
- `FeatureFlag`

## Routes

- `/api/v1/intelligence/*` — narrowed in the Dec 27, 2026 backend-deletions audit (held draft PR #1708) to the six caller-backed endpoints: `financial-summary`, `search`, `activity` (GET/POST), and `recent-items` (GET/POST). The caller-less notifications/attachments/comments/tags/tag-assignments/saved-views/feature-flags endpoints (21, including the feature-flags write) were removed; the service classes remain for internal callers.
- `GET /api/v1/intelligence/financial-summary` requires `billing.read` and returns source-aware organization-wide cash, receivables, unsigned opportunity, and projected accepted-estimate margin. Actual job costs remain explicitly unavailable until a verified job-cost ledger exists.
- `GET /api/v1/intelligence/activity` returns org-scoped activity rows ordered by `occurredAt`/`createdAt`, capped server-side, and now requires `crm.read` whenever the request can include task events (explicit `entityType=task` or omitted `entityType`).

## Permissions

See [RBAC_MATRIX.md](../RBAC_MATRIX.md).

## Emitted activity events

- job workflow changes
- proposal, contract, and invoice history changes
- intelligence-specific activity records
- customer lifecycle changes (`customer.created`, `customer.updated`, `customer.deleted`), from `app/backend/controllers/crm.controller.ts`
- estimate lifecycle changes (`estimate.created`, `estimate.line_item_added`, `estimate.line_item_removed`, `estimate.pricing_mode_updated`, `estimate.finalized`, `estimate.duplicated`), from `app/backend/controllers/estimateEngine.controller.ts`
- change-order decision changes (`change_order.approved`, `change_order.rejected`), recorded from `app/modules/change-orders/service.ts` with the acting staff user as actor and `{previousStatus, newStatus, coNumber, projectId, amount}` metadata; queryable through `GET /api/v1/intelligence/activity?entityType=change_order` (`change_order` is a registered `IntelligenceEntityType`)
- closeout and warranty changes (`punch_item.created`, `punch_item.updated`, `punch_item.resolved`, `punch_item.verified`, `punch_item.reopened`, `project_closeout.created`, `project_closeout.ready`, `project_closeout.handed_off`, `warranty_record.created`, `warranty_record.updated`, `warranty_record.deleted`), recorded from `app/modules/closeout/service.ts` with the acting staff user as actor and before/after status plus project/job metadata; queryable through `GET /api/v1/intelligence/activity?entityType=punch_item|project_closeout|warranty_record` (all three are registered `IntelligenceEntityType`s)
- project-task lifecycle changes (`task.created`, status transitions such as `task.blocked`/`task.completed`, generic `task.updated`, and `task.deleted`), recorded from `app/backend/controllers/projectTasks.controller.ts`

## Frontend surfaces

- global command palette
- notification center
- project activity feed and related timeline surfaces
- No dashboard card consumes `/api/v1/intelligence/financial-summary`; the dead Financial Intelligence card/model and web wrapper were removed in the Dec 27 Today simplification (backend endpoint retained)

## Tests

- `app/tests/intelligence.service.test.ts`
- `app/tests/financial-summary.service.test.ts`
- `app/tests/financial-summary.controller.test.ts`

## Implementation notes

- this module's `DOC_OWNERSHIP.yml` grouping is shared with `ai-estimate-assist`/`knowledge-runtime`; a recent internal dead-code cleanup touched `knowledge-runtime/repository.ts` (see `modules/ai-estimate-assist.md`) but did not change anything in `app/modules/intelligence/*` or this module's behavior
- a production fix to `knowledge-runtime`'s Vercel packaging (see `modules/ai-estimate-assist.md`'s Known Limitations) also did not change anything in `app/modules/intelligence/*` or this module's behavior; noted here only because this doc shares the same `DOC_OWNERSHIP.yml` grouping
- the follow-up Vercel function packaging fix explicitly includes `app/vendor/knowledge-engine/**` in the backend function bundle and teaches the loader to resolve both source-style and compiled `dist/` runtime layouts; this keeps `/api/v1/knowledge/*` available in hosted runtime packaging without creating new activity events, notifications, search behavior, or intelligence write paths
- DES-10-F1 stores the contractor's footing response in the estimate-scoped clarification record. Structured draft interpretation exposes the saved note only through the estimate review API, and generation/activity metadata retains its existing bounded counts and source identifiers.
- the structured AI estimator records non-sensitive activity events for draft generation and reviewed apply actions; its authenticated draft path also persists redacted generation metadata, and owner/admin review applies persist append-only review provenance without storing complete contractor prompts in activity metadata
- the 2026-11-30 saved-scope interpretation read (`GET /ai-estimator/interpretation`, ATHENA UNDERSTOOD Option A) re-derives the parsed scope and clarification from the saved scope without generating a draft, so it records no activity event and persists no generation metadata — unlike the draft path above; noted here only because AI Estimate Assist shares this ownership group
- project-task create/update/delete now record their matching activity row inside the same database transaction as the task mutation, so the API cannot return a task-write failure after the task row has already committed
- the 2026-09-08 Costbook provenance-status work (see `modules/ai-estimate-assist.md`) added a `provenanceStatus` field to Knowledge Runtime records, search results, matcher output, and AI Estimate Assist suggestions/draft line items, and a new candidate-cost-item validation contract in `app/modules/costbook/`; noted here only because this doc shares the same `DOC_OWNERSHIP.yml` grouping — it did not change activity events, notifications, or anything in `app/modules/intelligence/*`
- the 2026-09-08 `knowledge-runtime` trade-inference fix (see `modules/ai-estimate-assist.md` and `docs/reports/KNOWLEDGE_TRADE_INFERENCE_AUDIT_2026-09-08.md`) rewrote `repository.ts`'s trade classifier; noted here only because this doc shares the same `DOC_OWNERSHIP.yml` grouping — it did not change activity events, notifications, or anything in `app/modules/intelligence/*`
- the 2026-09-09 item-level provenance/source metadata contract (see `modules/ai-estimate-assist.md` and `docs/reports/COSTBOOK_ITEM_PROVENANCE_METADATA_2026-09-09.md`) added optional per-item fields to `cost-item.schema.json` and a `resolveItemProvenance()` fallback in `knowledge-runtime/repository.ts`; noted here only because this doc shares the same `DOC_OWNERSHIP.yml` grouping — it did not change activity events, notifications, or anything in `app/modules/intelligence/*`
- the 2026-09-10 provenance follow-up slice (see `modules/ai-estimate-assist.md`) extended the same contract to assemblies, added a generation-pipeline enforcement gate, surfaced source/confidence detail on AI suggestion/draft-line responses and the Estimate Assist UI, and added a required blocking CI job for the provenance validator; noted here only because this doc shares the same `DOC_OWNERSHIP.yml` grouping — it did not change activity events, notifications, or anything in `app/modules/intelligence/*`
- the 2026-10-04 AI Estimate Assist apply repair changed the existing per-estimate PostgreSQL advisory-lock call from Prisma `$queryRaw` to `$executeRaw` because the lock function returns `void`; this is recorded here only because AI Estimate Assist shares this ownership group and it does not change ActivityEvent, notification, intelligence, audit, or attribution semantics
- the 2026-10-31 saved-line reconciliation slice adds the matched `lineItemId` to idempotent Apply skips and verifies acknowledgements through the existing authorized Estimate detail read; the existing `estimate.ai_estimator_review_applied` event, bounded counts and line-item IDs are unchanged, and no new ActivityEvent or intelligence read/write path is introduced
- the 2026-11-24 quantity-scanner slice (see `modules/ai-estimate-assist.md`) replaces the polynomial quantity regexes in `knowledge-runtime/matcher.ts` and `ai-estimate-assist/*` with the shared linear-time scanner in `app/modules/shared/quantityText.ts`; noted here only because this doc shares the same `DOC_OWNERSHIP.yml` grouping — it did not change activity events, notifications, or anything in `app/modules/intelligence/*`
- the 2026-12-01 scope-lines slice (beta item #4, see `modules/ai-estimate-assist.md`) adds `scopeLineCount` to the `estimate.ai_estimator_draft_generated` event metadata and narrows its `unresolvedCount` to knowledge lines only (scope lines have no target to resolve, so they were never unresolved — they apply as custom lines). No new ActivityEvent, notification, or intelligence read/write path is introduced.
- the 2026-11-24 tag slugify fix (CodeQL #38) replaced the polynomial edge-dash trim `/^-+|-+$/g` in `app/modules/intelligence/service.ts` with a linear index scan (`trimEdgeDashes`); `slugify` is now exported and behavior-pinned by tests in `app/tests/intelligence.service.test.ts`, and generated slugs are byte-identical to before
- the 2026-12-01 legacy scope-lines slice (beta item #4b, see `modules/ai-estimate-assist.md`) adds `source: "scope-parse"` suggestion lines to `POST /ai-suggestions` and applies accepted ones as $0 custom lines through the existing Estimate Engine path; it records no new activity event and introduces no new intelligence read/write path — the legacy path never recorded generation events, and this slice does not start doing so
- the 2026-12-01 Costbook reference-fallback slice (beta item #5, see `modules/ai-estimate-assist.md`) keeps AI estimate target resolution org-only: suggestion and draft targets never resolve to Knowledge Engine reference rows, so no new activity event is recorded and no new intelligence read/write path is introduced
- the Dec 9, 2026 walkthrough punch-list slice (see `modules/ai-estimate-assist.md`) adds priced-custom lines to the structured estimator: an unresolved knowledge line with a corpus price applies as a priced custom line at the server-derived price; it records no new activity event and introduces no new intelligence read/write path — the draft event's `unresolvedCount` still counts unresolved knowledge lines (priced-custom lines among them), and the punch-list classification is a `classifyScope` result, not an activity event
- the Dec 16, 2026 #1274 contractor-stated-amounts slice (see `modules/ai-estimate-assist.md`) prices scope clauses that state their own amount and suppresses corpus duplicates for them; it records no new activity event and introduces no new intelligence read/write path — noted here only because this doc shares the same `DOC_OWNERSHIP.yml` grouping
- the AIE-009 remainder slice (see `modules/ai-estimate-assist.md`) makes knowledge matching whole-word only: stopwords never score as matched keywords in `searchKnowledgeRecords`, the rerank boosts and `scoreNameMatch` (now shared in `app/modules/ai-estimate-assist/nameMatching.ts`) match whole words and phrases only, and the duplicated scope-parse copies in `structuredEstimator.ts` are deleted in favor of `scopeItems.ts`; noted here only because this doc shares the same `DOC_OWNERSHIP.yml` grouping — it did not change activity events, notifications, or anything in `app/modules/intelligence/*`
- the S094 costbook-search performance repair (Dec 24, 2026, see `modules/ai-estimate-assist.md`) pre-tokenizes knowledge records once and memoizes deterministic reference search per (type, trade, limit, query words) with frozen/copy-isolated results; scoring, order, and confidence are pinned exact by golden tests, and no activity event, notification, or intelligence read/write path changes — noted here only because this doc shares the same `DOC_OWNERSHIP.yml` grouping
- the AM-003 fix (Dec 2, 2026, see `modules/ai-estimate-assist.md`) makes knowledge matching name/category-only: linked-item and trade keywords no longer earn 14-point matches in `searchKnowledgeRecords`, matching is plural-insensitive, and `classifyScope` breaks a near-tie by lead work; noted here only because this doc shares the same `DOC_OWNERSHIP.yml` grouping — it did not change activity events, notifications, or anything in `app/modules/intelligence/*`
- the Dec 3, 2026 punch-list labor slice (fix-list item 17, see `modules/ai-estimate-assist.md`) adds seven founder-rate labor lines to the vendored Knowledge Engine corpus (1,795 → 1,802 items), the first items with documented item-level provenance; noted here only because this doc shares the same `DOC_OWNERSHIP.yml` grouping — it did not change activity events, notifications, or anything in `app/modules/intelligence/*`
- the Dec 4, 2026 stated-total slice (fix-list item 17, part 2, see `modules/ai-estimate-assist.md` and `modules/estimating.md`) publishes the canonical `EstimateStarted` Athena event with a stated-total payload (`pricingBasis`, `statedTotal`, `statedBy`, `statedAt`, `lineCount`, `scopeText`, `plug`) from `EstimateEngineService.createStatedTotal`; it records no new ActivityEvent, notification, or intelligence read/write path — the estimate lifecycle activity rows still come from the controller path only
- the Dec 4, 2026 AIE-011 document-intelligence slice (see `modules/ai-estimate-assist.md` and `docs/athena/roadmap/aiq-intelligence.md`) adds the shared `knowledge_document_passage` table, the read-only document search service, the `"document"` claim evidence kind, and the Truth Protocol document-assertion scan; it records no new ActivityEvent, notification, or intelligence read/write path — the importer writes reference rows only, through the ingestion-flag transaction, and document evidence never writes to an estimate, invoice, or customer financial record Publish statements are batched for session-pooler latency (multi-row inserts, single lock/existing statements; 60 s + 100 ms/passage transaction budget) after the first live staging publish expired the per-passage round-trip budget (2026-12-23).
- the Jan 2, 2027 knowledge re-check collapse (PR #1842): Identical-text revisions of one passage in one scope collapse to one search result; historical search (`includeHistorical` with an earlier `asOf`) prefers the bounded superseded predecessor that covered the requested date, while default search keeps the current revision (PR #1842).
- the Dec 4, 2026 AIE-011 document-intelligence slice (see `modules/ai-estimate-assist.md` and `docs/athena/roadmap/aiq-intelligence.md`) adds the shared `knowledge_document_passage` table, the read-only document search service, the `"document"` claim evidence kind, and the Truth Protocol document-assertion scan; it records no new ActivityEvent, notification, or intelligence read/write path — the importer writes reference rows only, through the ingestion-flag transaction, and document evidence never writes to an estimate, invoice, or customer financial record Publish statements are batched for session-pooler latency (multi-row inserts, single lock/existing statements; 60 s + 100 ms/passage transaction budget) after the first live staging publish expired the per-passage round-trip budget (2026-12-23). Re-verification (2027-01-02): a same-revision, byte-identical manifest with a newer `sourceCheckedAt` advances the stored check date in place instead of inserting — still reference rows only, no activity/intelligence path.

## Known limitations

- some older product timelines are still partly derived from record timestamps plus compatibility history

## Deferred work

- broader analytics or recommendation layers beyond the current shared primitives

## Last verified date

2026-12-03

## Metadata and identifier validation

The patched Zod 4 runtime retains explicit string-key metadata records and legacy UUID-shaped activity/entity references. No activity event or financial aggregation rule changes. Structured validation failures still carry the request ID; individual issue diagnostics use Zod 4 metadata. Source services continue to enforce tenant ownership before recording or retrieving activity. See `docs/architecture/API_VALIDATION_RUNTIME_UPGRADE.md` for dependency versions, verification and rollback.


The read-only Knowledge Runtime ranks catalog evidence using complete-word
matches against the record's own name and category, plus contiguous word
sequences in names and categories. Linked-item keywords no longer score, and
matching is plural-insensitive ("windows" meets "window").
This reduces unrelated catalog suggestions in advisory retrieval.


Malformed-ID handling (2026-12-14, UUID-gate sweep following #1427): UUID path parameters on these routes are rejected with the central Zod `400 Validation failed` before the controller runs, instead of reaching Prisma's UUID columns and returning a generic `500`. Well-formed UUIDs, authorization, and tenant scoping are unchanged.

- 2026-12-21 (PR #1516): AI estimate-assist gains ask-first scope questions and visible waste math (see `modules/ai-estimate-assist.md`); noted here only because this doc shares the same `DOC_OWNERSHIP.yml` grouping — it did not change activity events, notifications, or anything in `app/modules/intelligence/*`

<!-- ci-fix-dec27-draft-train -->
## Pending draft changes affecting this document (2026-12-27)

As of 2026-12-27, the following draft PRs were `status:do-not-merge` — not merged, deployed, or enabled — and would affect the subject of this document if they later pass review/CI and merge. Until then, implementation status on `main` is unchanged; each merging PR must update this document to record its shipped behavior.

| Draft PR | Title |
| --- | --- |
| #1620 | feat(settings): live read-only Knowledge Engine counts panel |
## Polymorphic write integrity (audit finding 17, 2026-12-27)

Comment, Attachment, Notification, ActivityEvent, and TagAssignment reference their subject polymorphically (`entityType`/`entityId`), so no foreign key proves org ownership. Every write through the intelligence services first resolves the subject via `assertEntityOwnedByOrg` (`app/modules/intelligence/entityOwnership.ts`): direct-`orgId` entities, project-parented entities (invoice/contract/change order/task/document/photo/calendar event), global catalog rows (vendor/material with null org), settings, and the global `ai_knowledge` corpus each have an explicit resolution rule; anything else fails closed with 404. Parent-comment and activity-event links must belong to the same org (and entity, for parents). Attachment creates require a generated storage object under the org prefix with the matching Supabase object URL. Held draft PR #1707; see `docs/API_REFERENCE.md` for the HTTP contract. Deletion audit events are the one exception to re-proving ownership at record time (2026-12-29 Tier 2 batch A, held draft): when the caller already loaded the subject org-scoped and then hard-deleted it (project task, warranty record), it passes `ownershipPrevalidated` so `task.deleted`/`warranty_record.deleted` record instead of 404ing on the deleted row and rolling the deletion back; the flag is never taken from request data, and every other write still resolves ownership first.

Athena Settings stale visibility (2026-12-27, draft stacked on #1620, `status:do-not-merge`): the read-only knowledge stats aggregate gains stale/unverified counts, next-recheck-deadline cohort, and per-authority breakdown for the Settings panel. No activity/intelligence behavior changes; aggregate-only, no passage content leaves the database through this path.

Note (2026-12-28, Athena honesty lane, held draft): Costbook rows carry additive `priceAsOf` (oldest priced-component date for org rows, corpus sourceDate for reference rows) and Athena Costbook tools label D1/D2 freshness (material 90 days, labor 12 months, undated/non-documented reference pricing unverified). Pre-LSA-#26-128 Indiana plumbing passages (675 IAC 16-1.4 effective before 2026-11-27) are stale-labelled "unverified — reference data, confirm before quoting" until recollection. Athena generation ledger gains a `reserved` status for reserve-before-call/settle-after daily spend accounting (cap unchanged). Nothing merged, deployed, or enabled.

Note (2026-12-30, Billy electrical labelling decision): transition-verify — 2009 Indiana Electrical Code governs until 2027-05-17 (IDHS); Register lists 675 IAC 17-1.9 effective 2026-11-22. New-edition electrical passages are labelled unverified/transition until 2027-05-17, never Current as governing law; source dates untouched, nothing marked fresh or published.

Note (2026-12-31, S088 financial actuals, dark): `financialSummary` aggregates recorded non-voided job expenses into `actualJobCosts` only behind `FINANCIAL_ACTUALS_ENABLED` (exact "true", production-fenced); flag OFF keeps unavailable semantics and never reads expenses. Coverage is partial by design and actuals are never presented as margin.

## Prisma 7 migration — merged, serving staging (2027-01-01)

PR #1773 (merged 2027-01-01, `143f12c82`) moved Prisma 6.19.3 → 7.10.1: the generated client moves to
`app/generated/prisma`, the datasource URL moves to
`app/prisma.config.ts`, and every client is built through
`app/db/createPrismaClient.ts` with a `max: 1` pg-adapter pool (Prisma 7
ignores `connection_limit`). For the subject of this document there is no
API, schema-model, migration, RLS-policy, permission, workflow, or
behavior change — only the client import/construction path. Merged 2027-01-01 (`143f12c82`, PR #1773) after Render-staging
displacement proof; staging serves Prisma 7, production runtime
proof waits for Vercel serving return (Jan 23, 2027). This
document's shipped-behavior claims are otherwise unchanged.

DATA-1 (2027-01-01): Athena/AI estimate pricing carries the Costbook `priced` flag; an unpriced source (no priced component, incl. subcontractor-only) warns in the draft and is refused at apply by the Estimate Engine — never saved as $0.

UX-2 (2027-01-01): knowledge freshness panel counts include passage-level overrides (plumbing stale, electrical unverified), matching citation labels.

Note (2027-01-01, data audit lane K): governing-edition link-only metadata staged in `knowledge-manifests/indiana-governing/` (675 IAC 17-1.8 governing until 2027-05-17 per IDHS, 17-1.9 incoming transition, LSA #26-128 plumbing amendment effective 2026-11-27); excluded from batch-all, staging-only, production publish pending Billy batched approval. Runtime freshness labels governing/amendment records Current before cutover/amendment scope and stale after cutover; no code text reproduced, nothing published by this change.

Note (2027-01-01, lane J): freshness report splits recheck-clock state from runtime citation-label state with divergence list; clock counts are not runtime counts.
