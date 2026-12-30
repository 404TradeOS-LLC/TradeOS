# Today 2.0 implementation and verification

2026-10-26 · Sprint ID NONE · branch `feat/today-2-command-center` · base `e17a166`.

The founder's October 26 brief controls the new Today composition. Figma master `xImUa9CYUjx3Cb3zTrkfnY` nodes 295:9, 295:121 and 48:2 were read with screenshots. They retain the older Now/Needs You/Coming Up/Money layout; the new brief removes Money analytics and adds operational coordination. Existing semantic tokens, components, calendar-day rules and authenticated services remain authoritative.

## Athena-first intake draft — November 18, 2026

Founder decision: [Athena first: conversational job intake and estimate creation](https://app.notion.com/p/41c88b6b382981378b15ec4dbba95b84).
Implementation review: [draft PR #1009](https://github.com/404TradeOS-LLC/TradeOS/pull/1009).
Canonical Figma frames (approved by Billy December 23, 2026; previously isolated editable drafts): [mobile 390 `1245:2446`](https://www.figma.com/design/xImUa9CYUjx3Cb3zTrkfnY?node-id=1245-2446), [desktop 1440 `1245:2492`](https://www.figma.com/design/xImUa9CYUjx3Cb3zTrkfnY?node-id=1245-2492).
The older canonical Today frames are unchanged. Figma frame names now match that approval (rename-only edit 2026-12-25, verified by live `get_metadata` re-read): `1245:2446` is `[CANONICAL] Athena-first Today / Mobile / 390 · as-built (approved 2026-12-23)` and `1245:2492` is `[CANONICAL] Athena-first Today / Desktop / 1440 · as-built (approved 2026-12-23)`; the superseded 1360 left-rail estimate frame `432:25161` was renamed `[SUPERSEDED — REFERENCE ONLY] New Estimate — Scope (1360 left-rail; canonical shell 378:440–443, approved 2026-12-25)` in the same session. The draft review frames `1263:2449`/`1263:2480` and draft components `1263:2445`/`1245:2530` were not renamed and remain unapproved drafts. Approval is design-canonical status only: implementation remains structural-partial, no pixel-fidelity certification, and CI/review/acceptance gates are unchanged.

The proposed Today composition promotes the existing capability-gated AthenaWorkspace above the hero and operational metrics. It opens on the Today route in compact presentation while dedicated /athena keeps its full workspace and Needs You/Work keep their own default states. The same authenticated Athena chat client, server policy and scope contract remain in use. Disabled Athena still produces an honest unavailable state, not a synthetic assistant.

The deliberately bounded first estimate handoff uses only contractor-typed notes from the current browser page. After an explicit **Review as estimate** action, a short-lived one-tab sessionStorage payload (versioned, maximum 4,000 characters, five-minute lifetime) transfers to the existing Project creation form. The form consumes/removes the payload before parsing, prepopulates editable Project.simpleScope only for intent=estimate, and does not save until the existing authenticated form action is submitted. No user, tenant or pricing assertions are imported from the browser; backend permissions and domain services remain authoritative.

This is **not** durable multi-turn Athena conversation memory or a full AI estimate-to-line-items workflow. The kernel's optional conversationId currently has no durable contractor conversation/session lifecycle, so the client does not fabricate one. Contractor notes are not an AI summary and may need revision. No backend endpoint, migration, authorization grant, financial write, automatic line-item insertion or new provider integration is introduced.

Authored test coverage includes bounded draft parsing/expiration, UI/form integration contracts, and updated Today 390/768/1024/1440 light/dark synthetic-browser expectations. Required exact-head CI, review, authenticated nonproduction estimate persistence, field/tenant negative cases and visual Figma fidelity remain release gates. Draft status and historical evidence are not proof of deployment or beta certification.

## Implemented

| Surface | Connected behavior |
| --- | --- |
| Today | Authenticated name, role, organization date/time; operational counts; next-action source handoff; no financial analytics |
| Needs You | Dedicated route; priority/source/assignee filters and search; blocked/overdue tasks, overdue jobs, stale proposals, overdue invoices, real conflicts and unexpired pending approvals |
| Today’s Work | Daily assigned jobs and manager-visible tasks, filters, schedule timeline and separate upcoming organization-week jobs |
| Mobile | Responsive CSS compositions at mobile/tablet/desktop breakpoints, safe-area dock spacing, native contextual dialog, theme controls |
| Context workspace | Record context, responsible party, due date, source destination and existing canonical mutation/history workspace |
| Control Dock | Today / Schedule / Create / Work / More at all widths (slot 2 renamed from Dispatch Dec 27, #1672; route stays `/dispatch`); task creation reuses Project selector → existing Task form |
| Athena | Existing capability-gated AthenaWorkspace and server-policy kernel path with contextual page scope; no direct client-side business writes |
| States | Loading route, permission/access unavailable, filtered empty, source partial/failure, offline status, stale snapshot and manual/periodic refresh |

Queues are derived from persisted exception contracts. Opening an item never dismisses it. Mutations, history and audit remain in canonical record workspaces; refresh re-reads source truth. Unknown/truncated counts render unavailable. Distinct people scheduled are labeled as people rather than fabricated crew groups. Field data reads use assigned Jobs/RLS and omit commercial/organization Task reads.

## Jobsite weather

The Today overview displays the NWS forecast for the first scheduled job with a stored site address in the viewer’s authorized daily schedule. The Day Map’s Census geocoding already sends the stored address to Census. Weather reuses that result and sends only four-decimal coordinates to NWS. Requests are limited to the NWS points and grid forecast endpoints, share a ten-second deadline, and revalidate after 30 minutes. Forecasts are period estimates. Wind and precipitation are shown only when the provider reports them.

The card streams independently of the main board. Missing geocodes and failed or expired forecasts show an unavailable message. With no addressed job, Today omits the card and makes no weather request. The card is scoped to one U.S. jobsite and leaves schedule, Needs You, and job records untouched.

## Reused architecture

`web/src/lib/api.ts`, `session.ts`, domain `hasPermission`/role normalization, DispatchSummary organization ranges, schedule conflict preview, queue models, `dashboard-task-dates.ts`, `AthenaWorkspace`, `ThemeToggle`, source record routes, existing Control Dock focus/body-scroll handling, universal-create contracts, native Task form.

New files: serializable `today-model.ts`, request-memoized `today-data.ts`, interactive TodayExperience/CSS, access/error state and two dedicated routes. No new backend endpoint, migration, permission, RLS policy, integration trust boundary, financial operation or dependency.

The decorative hero is `web/public/today-construction-hero.webp` (approximately 171 KiB), generated with the built-in image tool and compressed for delivery. Prompt: a wide cinematic editorial photograph of a residential construction site at first light, framed house, workers checking plans, work truck, copper sunrise and graphite shadows, composition concentrated on the right, no text/logos/UI. It is decorative imagery, never claimed as a customer's live site or weather.

## Verification results

- Actual loader/model execution: 15/15 focused tests passed. Transport/session collaborators are synthetic; real domain permission functions, queue adapters and calendar-day helpers execute. Cases include owner/field/anonymous/unsupported role, no forbidden field reads, token never serialized, partial service failure, truncated totals, passive record exclusion, disabled/unavailable Athena, upcoming-day separation and stored UTC-midnight deadlines in Indiana/Tokyo.
- Full frontend suite: **513/513 passed**, zero failures/skips. Full ESLint: **exit 0**. TypeScript: **exit 0**. Production Next.js build: **exit 0**, including the Today, Needs You and Work routes. PR/governance tests: **159/159 passed**. Documentation helper tests: **40/40 passed**. Docs ownership/preflight and diff whitespace: **passed**. These are local code checks, not browser or live-data certification.
- Native browser/responsive/accessibility certification: **blocked/unverified**. Managed `sites-preview` adds `--host`/`--strictPort`, rejected by Next.js. An isolated preview-only adapter was attempted without changing application code; its runtime subprocess fails with ENOENT. Temporary synthetic browser QA route was removed. No screenshot or browser pass is claimed.
- Real database/RLS/integration tests: **not executed locally**; no backend policy changed. Required hosted PostgreSQL integration and exact-head CI remain mandatory. Unit tests are not RLS evidence.
- Production/Sites deployment: **not performed**. Canonical product is Next.js; Sites has a different server runtime. Publishing a disconnected fixture site would not meet this task's production requirement.

## Remaining acceptance gaps

1. Field ProjectTask updates need a verified user assignment contract; current `assignedTo` is free text and technician PATCH lacks `crm.write`. No unsafe role grant or client-only assignment filter was added.
2. Organization-wide crew groups, standalone site visits, meetings, documentation/material exceptions and milestone aggregation require real domain contracts; unsupported categories are disclosed rather than seeded. Upcoming scheduled jobs are supported.
3. Athena contractor confirmation is not connected for restricted actions in the existing workspace. Existing server states/idempotency/error recovery are reused; broader autonomous routine execution requires its supported domain tools and authorization path.
4. Source workspaces own detailed history and mutations. No inline approve/payment/send/resolve button is invented. There is no new customer-follow-up persistence or synthetic resolution.
5. Browser viewport, keyboard, focus, responsive screenshots, live role journeys and full hosted certification remain unverified. Required CI/review/acceptance must pass before merge/release.

This branch is a reviewable production-code implementation, **not a claim that the entire requested product is complete**. Preserve a draft PR while acceptance gaps remain. Rollback is a normal revert of the UI/data-composition commit; no data migration is involved.

## PR #798 review repair and browser continuation

Original reviewed head: `6713c16c1b61a6244cd258eaf846559d2c6817ac`. Verify repository run `40399371633` passed Web unit tests/lint/build/audit and PostgreSQL integration/migration rehearsal on that head. Docs consistency, branch currency, dependency review and governance also passed. This is real hosted integration evidence, distinct from the original local unit checks.

The continuation includes unfinished Jobs from earlier days through a separate bounded, role-scoped overdue read. It filters the server’s overdue flag, excludes terminal/archived/unscheduled records, deduplicates overlaps and makes failed/truncated overdue coverage unknown. Needs You navigation and panel badges now share the nullable total. Manager Job links use canonical filtered Dispatch with encoded Job numbers. Calendar-date tests use a fixed VM clock. Design section 17 is reconciled throughout.

A new hermetic component suite builds the full production TodayExperience, AppNav, command palette, theme and shared controls; only Next routing/auth transport are synthetic. Its 12 authored browser cases cover 390/768/1024/1440 in both themes, context dialogs, source filtering, dock focus, field restrictions, theme persistence and offline recovery. Component bundle/Tailwind compilation passed; the fresh hosted browser run remains required before claiming those tests passed.

CUA browser checks now render those production components in an isolated static test harness. Observed at iframe viewports 390/768/1024/1440: document scroll width equals client width (375/753/1009/1425 with browser scrollbars); no product-page overflow. Verified mobile theme switching, unavailable-count em dashes, all five Create destinations, Escape/focus restoration, native contextual dialog/source link, source filtering and filtered-empty recovery. These are synthetic component checks, **not authenticated live-data journeys or production deployment**. The Next.js runtime preview limitation remains; no auth gate was bypassed.

Fresh continuation checks: **518/518 frontend tests**, including **20/20 Today model/actual-loader tests**, **159/159 governance tests**, full frontend lint/TypeScript/build and docs ownership/whitespace checks pass locally. The continuation code is based on `6713c16c1b61a6244cd258eaf846559d2c6817ac`; its new hosted exact-head and 12 authored browser cases remain pending until CI completes.


## Contextual task-status continuation — October 26, 2026

`EXISTING_WORK_FOUND`: continued PR #798 from `fdcc63cc`, fetched main `f5fac882`, no competing open task/Today implementation. Allowed changes remain Today frontend and verification/docs; backend policy, schema, RLS and financial writes remain excluded. Owner/admin/dispatcher and compatibility estimator task controls derive from existing `crm.write`; field/viewer/unknown roles receive no task-edit controls. The backend remains authoritative.

Structured task/project targets now pass from authenticated task records into both Needs You and Work. The contextual editor PATCHes only status through `clientFetch`/the authenticated proxy to the existing project-task endpoint. The existing server transaction records activity history. No new API or mutation policy is added. A response must confirm the same source task/project and requested status before success is shown. Success refreshes from server source truth; completed-task refresh removes it from both attention and work and reconciles task/attention counts. Failure never locally resolves it.

The editor handles offline, pending, rejected and unconfirmed saves without automatic retry. Pending saves disable controls, source navigation, closing and Escape; a synchronous guard prevents duplicate submission. Errors keep the source workspace available for recovery. The existing endpoint uses last-write-wins updates, with no atomic revision precondition; concurrent task edits are not certified as conflict-safe by this UI work.

Previous head `fdcc63cc` passed hosted run 40427077847 (518 frontend / 20 Chromium component tests and PostgreSQL integration/migration rehearsal). The real Vercel Preview `dpl_6VNMQzwzw8mLdEQkHiv7eJuqJqRh` is READY at https://tradeos-costbook-9vrksg8yo-billykshowalters.vercel.app/login for that head. Dashboard → login was verified; secure sign-in was declined. Earlier unverified-browser/deployment entries above describe historical checkpoints, not the latest evidence. No authenticated live-data mutation is certified.

Current continuation: five new transport/permission/confirmation tests plus an actual-loader refresh regression; six additional authored Chromium interaction cases cover owner/office saves, pending Escape/refresh guards, 403/409/503 rejection and offline recovery. Fresh local verification: frontend 524/524, focused loader/model 21/21, new mutation transport/permission 5/5, governance 159/159 and docs helpers 40/40 passed; frontend lint, TypeScript, production build, docs ownership and diff whitespace passed. The new refresh regression initially used the wrong harness entrypoint, was corrected to its existing `run` seam, and then passed with the complete suite. Hosted exact-head browser/integration results remain pending publication and will be recorded in PR #798. No merge or production-release claim; remaining field, Athena and domain gaps above persist.


## Atomic task revision follow-through

The concurrency limitation in the preceding checkpoint is now addressed for Today callers. Scope expands only to the existing project-task controller/service/types and their tests/docs; auth, policy, schema and financial exclusions remain. The controller accepts optional `expectedUpdatedAt`, validated as a datetime. The service includes it in the database write predicate and maps revision mismatch/race to 409. All updates advance `updatedAt` monotonically within one millisecond. The existing transaction rejects before activity recording. Older callers may omit the guard; Today requires a valid source revision and cannot silently downgrade to an unguarded request.

Four service tests, five controller tests and a real PostgreSQL concurrent-save/tenant/read-only case cover this addition. Backend dependencies cannot install locally in offline mode (npm ENOTCACHED for zod); backend unit/type/build and live integration results must come from the unchanged required hosted CI. A temporary VM check can execute actual service logic with an injected database seam, but is not Prisma/RLS certification. Previous frontend-only head `af569528` passed all 26 hosted Chromium cases (18 Today), artifact 12701119449 in run 40429959951. Fresh exact-head backend and browser verification remains required.


Deployment compatibility: Today uses the new status-only `PATCH /api/v1/projects/:id/tasks/:taskId/status`, which requires exactly status and revision and delegates to the existing audited transaction. An old backend would strip an unknown revision on the generic PATCH; using a distinct guarded route instead returns 404 without performing an unguarded write. There is no client fallback. The generic PATCH also accepts the optional guard for incremental adoption. Frontend-only preview cannot certify this new backend contract until its matching API is deployed to a verified nonproduction target.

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


## Canonical Needs You queue

Figma nodes `652:17076` and `652:17192` inform the dedicated queue. The Needs You route uses source chips alongside search, priority and assignee filters. The desktop rail summarizes overdue invoices and stale proposals from the authenticated snapshot. Unavailable sources are labeled unavailable and partial results show the loaded count. Invoice rows show the saved balance and due date. The queue preserves the existing urgency/date ordering and source workspace actions.

The dedicated Needs You route also loads recently sent unsigned proposals as a lower priority than stale proposals. Eligible overdue invoices link directly to the role-gated manual payment form in their source workspace. The form still requires deliberate submission.

## Today hero style options in Settings (2026-12-23)

During authenticated staging pixel acceptance of the canonical Athena
frames (1245:2446 / 1245:2492), Billy explored hero alternatives
(image-card mockups) instead of a plain PASS/FAIL, then directed:
"Can we give those options in settings." Acceptance is therefore:
options shipped, then Billy picks his style.

Settings now offers four per-user hero styles, persisted on-device in
localStorage exactly like the theme preference (`tradeos-today-hero-style`;
no backend or org-setting contract change):

1. **Plain text** — the canonical-frame hero; the default, unchanged
   for anyone who doesn't opt in.
2. **Today's job photo** — latest stored photo from today's first
   active job as a photo card, tap opens the project. The URL is the
   authenticated private-proxy access URL resolved server-side from
   the storage path; legacy `fileUrl`-only files are ineligible
   (#870 rule: never render a user-supplied URL). No photo → plain.
3. **Slim photo strip** — ~140px photo banner; Athena stays
   first-screen on mobile. No photo → plain.
4. **Dynamic status** — big numbers from real loaded records (jobs
   today, loaded overdue balance due, urgent/blocked count). Amount
   due is omitted, never $0, when no invoice balance is loaded.

The hero photo is one bounded, fail-soft project read in the Today
loader carrying the viewer's JWT (same membership + forced-RLS path).
All styles keep the same headline, date, greeting and next action.
