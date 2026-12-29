import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

async function readSource(path: string): Promise<string> {
  return readFile(new URL(path, import.meta.url), "utf8");
}

test("dispatcher workspace exposes the existing mutation contract through an authenticated client surface", async () => {
  const actions = await readSource("./dispatch-job-actions.tsx");
  const table = await readSource("./dispatch-work-queue-table.tsx");
  const proxy = await readSource("../../app/api/proxy/[...path]/route.ts");

  assert.match(actions, /clientFetch\("\/jobs\/" \+ job\.id \+ "\/assignments"/);
  assert.match(actions, /job\.scheduledStart \? "reschedule" : "schedule"/);
  assert.match(actions, /clientFetch<ScheduleConflictResult>\("\/schedule\/conflicts\?" \+ query\.toString\(\)/);
  assert.match(actions, /result\.conflicts/);
  assert.match(actions, /clientFetch\("\/jobs\/" \+ job\.id \+ "\/dispatch"/);
  assert.match(actions, /window\.location\.reload\(\)/);
  assert.match(actions, /role="alert"/);
  assert.match(table, /<DispatchJobActions job=\{job\} canManageInvoiceReadiness=\{canManageInvoiceReadiness\} canManageSchedule=\{canManageSchedule\} timezone=\{timezone\} \/>/);
  assert.match(table, /<th scope="col" className="px-3 py-2">Actions<\/th>/);
  assert.match(table, /className="grid gap-3 lg:hidden"/);
  assert.match(proxy, /export async function PUT\(/);
});

test("dispatcher workspace exposes a bounded manager-only invoice-readiness handoff", async () => {
  const page = await readSource("../../app/(app)/dispatch/page.tsx");
  const actions = await readSource("./dispatch-job-actions.tsx");
  const api = await readSource("../../lib/api.ts");

  assert.match(page, /invoice-ready/);
  assert.match(page, /getCachedOrganizationSettings/);
  assert.match(page, /canManageInvoiceReadiness/);
  assert.match(api, /readyForInvoice\?: boolean/);
  assert.match(actions, /ready-for-invoice/);
  assert.match(actions, /canManageInvoiceReadiness && job\.status === "completed"/);
  assert.doesNotMatch(actions, /create.*invoice|send.*invoice/i);
});

test("dispatcher actions preserve security and conflict boundaries in the client contract", async () => {
  const actions = await readSource("./dispatch-job-actions.tsx");

  assert.match(actions, /overrideConflict/);
  assert.match(actions, /overrideReason/);
  assert.match(actions, /assignmentId \?\?/);
  assert.match(actions, /disabled=\{!technician\.assignmentId/);
  // Crew assignment is a member picker over the existing task-assignees
  // members list, not a raw UUID input; owner/admin are assignable crew.
  assert.match(actions, /Crew member/);
  assert.match(actions, /"\/projects\/" \+ job\.project\.id \+ "\/task-assignees"/);
  assert.match(actions, /ASSIGNABLE_CREW_ROLES = new Set\(\["technician", "owner", "admin"\]\)/);
  assert.doesNotMatch(actions, /UUID from organization membership/);
  // The crew list refetches on every panel open — a cached list would hide
  // members added in Settings while the panel was closed.
  assert.match(actions, /Refetch on every open/);
  assert.doesNotMatch(actions, /crewMembers !== null/);
});

test("queue carries no diagnostics panel; actions are manager-gated and org-timezone based", async () => {
  const page = await readSource("../../app/(app)/dispatch/page.tsx");
  const actions = await readSource("./dispatch-job-actions.tsx");
  const board = await readSource("./schedule-board.tsx");
  const filterBar = await readSource("./dispatch-filter-bar.tsx");

  // Diagnostics/activity panel removed from the queue (Dec 27 audit):
  // the summary strip already shows the counts.
  assert.doesNotMatch(page, /DispatchObservabilityPanel|listActivityEvents/);
  // Crew-group management lives on the Week-by-crew board, not the queue.
  assert.match(page, /scheduleMode === "crew" && canManageCrewGroups/);
  // Manage-job controls are gated to the manager roles the jobs service
  // enforces; non-managers get an explanation, not a failing form.
  assert.match(page, /canManageSchedule = canManageInvoiceReadiness/);
  assert.match(actions, /if \(!canManageSchedule\)/);
  assert.match(actions, /Scheduling and crew changes need an owner, admin, or dispatcher/);
  // Entry converts in the organization timezone, never the device zone.
  assert.match(actions, /zonedInputToIso\(scheduledStart, timezone\)/);
  assert.match(actions, /toZonedInputValue\(job\.scheduledStart, timezone\)/);
  assert.doesNotMatch(actions, /getTimezoneOffset/);
  assert.match(actions, /Start \(\{timezone\}\)/);
  // No raw member-UUID fallback when the crew list fails.
  assert.doesNotMatch(actions, /Member user ID/);
  // Clear-all stays in the queue; board headings are differentiated.
  assert.match(filterBar, /href="\/dispatch\?view=all"/);
  assert.match(board, /"This week by crew" : "Today by crew"/);
});

test("dispatch route defaults to the current contract-backed Schedule board while preserving the attention queue", async () => {
  const page = await readSource("../../app/(app)/dispatch/page.tsx");
  const board = await readSource("./schedule-board.tsx");

  assert.match(page, /title: "Schedule \| TradeOS"/);
  assert.match(page, /resolveScheduleMode/);
  assert.match(page, /query\.mode === "week"/);
  assert.match(page, /query\.mode === "crew"/);
  assert.match(page, /status: "unscheduled"/);
  assert.match(page, /todayRangeUtc/);
  assert.match(page, /weekRangeUtc/);
  assert.match(page, /BOARD_PAGE_SIZE = 100/);
  assert.match(page, /<ScheduleBoard/);
  assert.match(page, /<ScheduleModeNav/);
  assert.match(board, /label: "Day"/);
  assert.match(board, /label: "Week"/);
  assert.match(board, /label: "Week by crew"/);
  assert.match(board, /label: "Queue"/);
});

test("Schedule views remain derived from real Jobs and conflict-aware actions", async () => {
  const board = await readSource("./schedule-board.tsx");
  const actions = await readSource("./dispatch-job-actions.tsx");

  assert.match(board, /DispatchJob\[\]/);
  assert.match(board, /assignedTechnicians/);
  assert.match(board, /formatScheduleInZone/);
  assert.match(board, /<DispatchJobActions/);
  assert.match(board, /Real Jobs waiting for a schedule slot/);
  assert.match(board, /Check conflicts before saving/);
  assert.match(actions, /\/schedule\/conflicts/);
  assert.doesNotMatch(board, /draggable|onDragStart|route optimizer|GPS|live location/i);
});


test("scheduled work exposes manager-gated Site Visit capture through the existing Project and Job ids", async () => {
  const page = await readSource("../../app/(app)/dispatch/page.tsx");
  const board = await readSource("./schedule-board.tsx");

  assert.match(page, /canCaptureSiteVisit\(settings\.currentRole\)/);
  assert.match(board, /canCaptureSiteVisits && job\.project && !job\.archivedAt/);
  assert.match(board, /buildSiteVisitCaptureHref\(job\.project\.id, job\.id\)/);
  assert.match(board, /Capture site visit/);
  assert.doesNotMatch(board, /create.*site.*visit|POST.*site-visits/i);
});

test("attention queue pagination keeps an explicit queue discriminator at page one", async () => {
  const page = await readSource("../../app/(app)/dispatch/page.tsx");

  assert.match(page, /if \(merged\.view\) params\.set\("view", merged\.view\)/);
  assert.doesNotMatch(page, /merged\.view !== "attention"/);
});

test("unscheduled tray discloses the six-row display bound", async () => {
  const board = await readSource("./schedule-board.tsx");

  assert.match(board, /const visibleUnscheduledJobs = unscheduledJobs\.slice\(0, 6\)/);
  assert.match(board, /visibleUnscheduledJobs\.map/);
  assert.match(board, /unscheduledTotal > visibleUnscheduledJobs\.length/);
  assert.match(board, /Showing \{visibleUnscheduledJobs\.length\} of \{unscheduledTotal\} unscheduled jobs/);
});

test("crew grouping uses stable sorted technician identities instead of display names", async () => {
  const board = await readSource("./schedule-board.tsx");

  assert.match(board, /technicians = \[\.\.\.job\.assignedTechnicians\]\.sort/);
  assert.match(board, /left\.userId\.localeCompare\(right\.userId\)/);
  assert.ok(board.includes('technicians.map((technician) => technician.userId).join("|")'));
  assert.match(board, /technicians\.map\(\(technician\) => technician\.name\)\.join\(" \+ "\)/);
});


test("dispatcher schedule and dispatch mutations bind the displayed Job revision", async () => {
  const actions = await readSource("./dispatch-job-actions.tsx");
  assert.match(actions, /withJobRevision\(job.updatedAt, \{ scheduledStart/);
  assert.match(actions, /\/dispatch", \{ method: "POST", body: JSON.stringify\(withJobRevision\(job.updatedAt, \{\}\)\)/);
});

test("proxy route caches only the allowlisted GETs and never a mutation or auth path", async () => {
  const proxy = await readSource("../../app/api/proxy/[...path]/route.ts");
  const allowlist = await readSource("../../lib/proxy-cache.ts");

  // The route consults the allowlist for the request method + segments and
  // applies private max-age with Vary: Cookie only when it matches; every
  // other response keeps no-store, and upstream Set-Cookie is forwarded
  // only on the no-store branch (so a cached response never carries a
  // cookie — the ABC OAuth POST cookie still flows through).
  assert.match(proxy, /getProxyCacheMaxAge\(request\.method, segments\)/);
  assert.match(proxy, /getProxyCacheControl\(cacheMaxAge\)/);
  assert.match(proxy, /headers\.set\("Vary", "Cookie"\)/);
  assert.match(proxy, /"Cache-Control": cacheMaxAge === null \? "no-store" : getProxyCacheControl\(cacheMaxAge\)/);
  assert.doesNotMatch(proxy, /"Cache-Control": "no-store",\n  \}\);/);
  // An upstream error never takes the allowlist TTL: a 503 from the
  // backend (e.g. /athena/capabilities during an outage) would otherwise
  // stay in the browser cache for the full TTL after recovery.
  assert.match(proxy, /const cacheMaxAge = upstream\.ok \? getProxyCacheMaxAge\(request\.method, segments\) : null;/);
  assert.match(allowlist, /segments: \["jobs", "dispatch-summary"\], maxAgeSeconds: 30/);
  // Dispatch lists, queues, approvals, and conflicts stay no-store.
  assert.doesNotMatch(allowlist, /segments: \["jobs"\]/);
  assert.doesNotMatch(allowlist, /athena", "approvals/);
  assert.doesNotMatch(allowlist, /schedule", "conflicts/);
});

test("week board spans multi-day jobs and renders dated tasks (#1396)", async () => {
  const page = await readSource("../../app/(app)/dispatch/page.tsx");
  const board = await readSource("./schedule-board.tsx");

  assert.match(page, /listOrganizationProjectTasks\(token, \{/);
  // Date-only due window: visible local dates in stored UTC-midnight form,
  // not the instant range bounds (which drop first-day tasks west of UTC).
  assert.match(page, /taskDueWindow\(range\.start, range\.end, dispatchSummary\.timezone\.value\)/);
  assert.match(page, /dueFrom: dueWindow\.dueFrom/);
  assert.match(page, /datedTasks=\{datedTasks\}/);
  assert.match(board, /groupWeekEntries\(scheduledJobs, datedTasks, timezone, rangeStart, rangeEnd, scheduledSiteVisits\)/);
  assert.match(board, /Multi-day · Day/);
  assert.match(board, /continues into next week/);
  assert.match(board, /ScheduleTaskCard/);
});

test("week board renders scheduled site visits alongside jobs and tasks (#1401)", async () => {
  const page = await readSource("../../app/(app)/dispatch/page.tsx");
  const board = await readSource("./schedule-board.tsx");

  assert.match(page, /listOrganizationSiteVisits\(token, \{/);
  // scheduledAt is a true instant: window is the range instants with the
  // inclusive-end conversion, matching jobs (not the date-only task window).
  assert.match(page, /scheduledFrom: range\.start/);
  assert.match(page, /scheduledTo: toInclusiveEndBoundary\(range\.end\)/);
  assert.match(page, /scheduledSiteVisits=\{scheduledSiteVisits\}/);
  assert.match(
    board,
    /groupWeekEntries\(scheduledJobs, datedTasks, timezone, rangeStart, rangeEnd, scheduledSiteVisits\)/
  );
  assert.match(board, /ScheduleSiteVisitCard/);
  assert.match(board, /Site visit/);
  // Clicking a visit reaches the project, and the job when linked.
  assert.match(board, /href=\{`\/projects\/\$\{visit\.projectId\}\?tab=site-visits`\}/);
  assert.match(board, /href=\{`\/projects\/\$\{visit\.projectId\}\/jobs\/\$\{visit\.jobId\}`\}/);
});

test("dispatch grid items can shrink below truncate min-content at 390px (S056 responsive gate)", async () => {
  const table = await readSource("./dispatch-work-queue-table.tsx");
  const board = await readSource("./schedule-board.tsx");

  // The mobile work-queue card is a grid item whose header holds nowrap
  // `truncate` strings (customer/project/job title) beside a shrink-0
  // status badge. Without min-w-0 the card's automatic minimum size is
  // that min-content, so a long customer name widened /dispatch past a
  // 390px viewport (scrollWidth 485 in Beta Evidence run 50548058839)
  // instead of truncating. The schedule board's planning tray and group
  // sections are the same grid-item pattern and carry the same guard.
  assert.match(
    table,
    /<article key=\{job\.id\} className="min-w-0 rounded-2xl border border-border\/60 bg-background\/80 p-4">/
  );
  assert.match(board, /<aside className="order-2 min-w-0 border-b border-border\/70/);
  assert.equal(
    board.match(/<section key=\{group\.key\} className="min-w-0 border-t border-border\/70/g)?.length,
    2
  );
});
