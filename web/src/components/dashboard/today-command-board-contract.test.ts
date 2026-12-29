import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
const read = (path: string) => readFile(new URL(path, import.meta.url), "utf8");

test("all Today entry points share the authenticated loader and interactive experience", async () => {
  for (const route of ["dashboard/page.tsx", "dashboard/needs-you/page.tsx", "dashboard/work/page.tsx"]) {
    const page = await read(`../../app/(app)/${route}`);
    // S094: the dashboard overview starts loadTodayData() concurrently
    // with the first-run gate and awaits the promise after the redirect
    // decision; the subpages still await the loader directly.
    assert.match(page, route.includes("needs-you") ? /await loadTodayData\(true\)/ : route === "dashboard/page.tsx" ? /const dataPromise = loadTodayData\(\);[\s\S]*const data = await dataPromise;/ : /await loadTodayData\(\)/);
    assert.match(page, /if \(!data\) return <TodayAccessState/);
    assert.match(page, /TodayExperience\s+data=\{data\}/);
  }
});
test("day timeline shows a real map for scheduled work, never a hardcoded unavailable stub", async () => {
  const ui = await read("./today-experience.tsx");
  // 2026-11-25 production dogfood: the Day timeline heading hardcoded
  // "Map unavailable" even though the scheduled jobs carry site addresses.
  // The timeline renders the day map whenever pins exist; with no pins it
  // shows the timeline alone — never a stub claiming maps are unavailable.
  assert.doesNotMatch(ui, /Map unavailable/);
  assert.match(ui, /DayMap/);
  assert.match(ui, /buildDayMapPins\(work\)/);
});
test("Today streams the jobsite forecast into the schedule panel on the dashboard overview only", async () => {
  const dashboard = await read("../../app/(app)/dashboard/page.tsx");
  const timeline = await read("./today-experience.tsx");
  const card = await read("./jobsite-weather.tsx");
  assert.match(dashboard, /<Suspense fallback=\{null\}><JobsiteWeather work=\{data.work\}/);
  // Simplified Today: weather is one line inside the schedule panel,
  // above the list/map/timeline toggle.
  assert.match(timeline, /const schedulePanel =/);
  assert.match(timeline, /\{weather\}/);
  assert.match(card, /getWeatherForCoordinates\(job.latitude, job.longitude\)/);
  assert.match(card, /Forecast unavailable for this jobsite/);
  for (const subpage of ["needs-you", "work"]) {
    assert.doesNotMatch(await read(`../../app/(app)/dashboard/${subpage}/page.tsx`), /JobsiteWeather/);
  }
});
test("Today geocodes scheduled job sites for the day map", async () => {
  const data = await read("../../lib/today-data.ts");
  // DispatchJob.project.siteAddress is already in the Today data path; the
  // loader carries it onto job work items and geocodes scheduled jobs so
  // the timeline can pin them. Geocoding is bounded and fail-soft: a
  // failed lookup drops that pin, never the timeline.
  assert.match(data, /siteAddress: job\.project\?\.siteAddress/);
  assert.match(data, /geocodeScheduledJobSites|geocodeAddress/);
  const model = await read("../../lib/today-model.ts");
  assert.match(model, /siteAddress\?: string \| null/);
  assert.match(model, /latitude\?: number \| null/);
  assert.match(model, /longitude\?: number \| null/);
});
test("Today keeps financial analytics off the operating surface and actions in source workspaces", async () => {
  const ui = await read("./today-experience.tsx");
  assert.doesNotMatch(ui, /receivables|loadedOutstanding|Revenue This Week|<MoneySummary/);
  assert.match(ui, /href=\{selected.href\}/);
  assert.match(ui, /an item stays open until its source is resolved/);
  assert.doesNotMatch(ui, /setAttention|\.splice\(|markResolved|fetch\(/);
});
test("context workspace uses native modal focus semantics, restoration and scroll lock", async () => {
  const ui = await read("./today-experience.tsx");
  assert.match(ui, /<dialog/);
  assert.match(ui, /\.showModal\(\)/);
  assert.match(ui, /useBodyScrollLock\(Boolean\(selected\)\)/);
  assert.match(ui, /onClose=\{onClose\}/);
});
test("real Athena component carries page scope and remains capability gated", async () => {
  const ui = await read("./today-experience.tsx");
  assert.match(ui, /data.athenaEnabled \?/);
  assert.match(ui, /<AthenaWorkspace key=\{data\.viewer\.estimateHandoffIdentity \?\? "no-estimate-handoff"\} selectedScope=\{\{ page:/);
  assert.doesNotMatch(ui, /approve.*onClick|Action completed successfully|Math.random/);
  // Simplified Today (Dec 27, audit candidate 2): Needs You is the
  // first content block on mobile and Athena sits directly below it;
  // DOM order is visual/focus order at every width, so there is no
  // breakpoint reordering machinery left to preserve focus across.
  assert.doesNotMatch(ui, /matchMedia|desktopOverview|focusRestore/);
  assert.ok(ui.indexOf("const needsYouPanel") < ui.indexOf("const athenaPanel"),
    "Needs You is defined/rendered before Athena");
  assert.match(ui, /scopeOptions=\{buildAthenaScopeOptions\(data\)\}/);
  assert.doesNotMatch(ui, /today-athena-toggle|athenaOpen/);
  // Start-here chips repeated the top attention actions; the queue
  // renders once, in Needs You.
  assert.doesNotMatch(ui, /startHere=/);
});
test("Needs You queue filters carry per-source counts from the loaded queue", async () => {
  const ui = await read("./today-experience.tsx");
  // Figma Desktop Queue 48:2 / Mobile Queue 49:16: every filter chip carries
  // its count (All 7, Money 2, ...). Counts come from the unfiltered loaded
  // attention list so a filtered view never rewrites its own filter totals.
  // The chip taxonomy follows the live sources (Invoices, Proposals, Jobs,
  // Tasks, ...), not the frame fixture's Money/Estimates/Projects labels:
  // estimates are normal progression (Continue Working), not exceptions.
  assert.match(ui, /attentionSourceCounts = new Map<string, number>/);
  assert.match(ui, /for \(const item of data\.attention\) attentionSourceCounts\.set\(item\.source/);
  // The count is visual only: it rides in an aria-hidden span so the
  // button's accessible name stays the plain source label ("All sources",
  // "Proposals") — the today-command-center Playwright suite locates the
  // buttons by exact accessible name.
  assert.match(ui, /"All sources" : value/);
  assert.match(ui, /<span aria-hidden="true">\(\{value === "all" \? data\.attention\.length : attentionSourceCounts\.get\(value\) \?\? 0\}\)<\/span>/);
});
test("queue summary states the total waiting count (frame 48:2 headline)", async () => {
  const ui = await read("./today-experience.tsx");
  // The headline is built from a singular/plural ternary, so the source
  // carries "actually waiting on you" with the count words assembled.
  assert.match(ui, /actually waiting on you/);
  // When the attention stat is null (a source is unavailable — the same
  // condition as the badge's "—"), the headline labels the count as
  // loaded instead of stating it as a complete total.
  assert.match(ui, /attentionTotal == null/);
  assert.match(ui, /loaded \$\{loaded === 1 \? "thing" : "things"\} actually waiting on you/);
});
test("Needs You subtitle states the passive-activity exclusion (frame 48:2, DESIGN.md §15)", async () => {
  const ui = await read("./today-experience.tsx");
  // The frame points passive activity at "Recent Activity"; Today has no
  // such surface (DESIGN.md §17), so the copy states the exclusion without
  // inventing a destination. The loader already enforces it: only
  // consequence-ranked exceptions enter data.attention.
  assert.match(ui, /Passive activity stays out of this queue/);
});
test("Today composer uses the canonical frame copy inside the six-block layout", async () => {
  const ui = await read("./today-experience.tsx");
  const workspace = await read("../athena/athena-workspace.tsx");
  const css = await read("./today-experience.css");
  assert.match(ui, /composerPlaceholder="Ask Athena about your business or describe work to estimate…"/);
  assert.match(workspace, /Athena · Operations partner/);
  assert.match(workspace, /Each submission is independent in this build/);
  // Plain text hero (no image card) inside the one status strip.
  assert.doesNotMatch(ui, /today-hero-image|today-hero-caption/);
  assert.match(ui, /className="today-status-strip" aria-label="Today status"/);
  assert.match(css, /\.today-overview-grid\{display:grid/);
  assert.match(css, /\.today-status-strip\{/);
});
test("simultaneous service notices stack in one container instead of sharing a grid cell", async () => {
  const ui = await read("./today-experience.tsx");
  const css = await read("./today-experience.css");
  // Saved-task confirmation, offline/stale warning, and the
  // unavailable-source details can all render at once. At >=1024px the
  // notices must stack in one container instead of painting over one
  // another (PR #1563 review).
  const containerStart = ui.indexOf('className="today-service-notices"');
  assert.ok(containerStart > 0, "notices render inside the stacking container");
  const container = ui.slice(containerStart, ui.indexOf('{statusStrip}'));
  assert.equal(container.match(/className="today-service-notice"/g)?.length, 4,
    "all notice variants (feedback, offline, stale, unavailable) live in the container");
  assert.match(css, /\.today-service-notices\{display:flex;flex-direction:column\}/);
  assert.doesNotMatch(css, /grid-area:notice/);
});
test("overview keeps the founder-directed rhythm: Needs You before Today's Work", async () => {
  const ui = await read("./today-experience.tsx");
  // DESIGN.md §17 governs composition: Briefing / Operational Indicators /
  // Needs You / Today's Work / Coming Up. The historical rhythm frame
  // 295:189 (Now first) is superseded for composition; its exception
  // semantics are retained. Guard the order so a future frame re-read does
  // not flip the panels back.
  const attentionPosition = ui.indexOf("<h2>Needs You");
  const workPosition = ui.indexOf("<h2>Today’s Work</h2>");
  assert.ok(attentionPosition > 0 && workPosition > 0, "both overview panels exist");
  assert.ok(attentionPosition < workPosition, "Needs You precedes Today's Work on the overview");
});
test("day timeline time label ellipsizes inside a floored block instead of hard-clipping (#1479)", async () => {
  const ui = await read("./today-experience.tsx");
  const css = await read("./today-experience.css");
  // 2026-12-19 drift run at ~1536px: 9:00-11:00 AM blocks read
  // "9:00 AM - 11:00 A" -- the title ellipsized but the time label
  // (nowrap, no ellipsis) hard-clipped at the block edge, and the 100px
  // floor existed only at >=1300px. The label now drops a shared
  // meridiem (today-timeline-label), ellipsizes as a safety net, and
  // the block floor is global at 120px.
  assert.match(ui, /formatTimelineTimeRange\(item\.start, item\.end, timeZone\)/);
  assert.match(css, /\.today-timeline-block\{display:block;min-width:120px;/);
  assert.match(css, /\.today-timeline-block small\{display:block;font-size:10px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap\}/);
  assert.doesNotMatch(css, /\.today-main-grid \.today-timeline-block\{min-width:100px\}/);
});
test("responsive theme and reduced-motion contracts cover the command center", async () => {
  const css = await read("./today-experience.css");
  assert.match(css, /max-width:767px/);
  assert.match(css, /max-width:1023px/);
  assert.match(css, /prefers-reduced-motion:reduce/);
  assert.match(css, /var\(--card\)/);
  assert.match(css, /var\(--primary\)/);
  assert.match(css, /100dvh/);
});
test("lockout screen is not a dead end: it offers sign-in as a different user via sign-out", async () => {
  const ui = await read("./today-access-state.tsx");
  // 2026-12-09 staging walkthrough: arriving signed in as the deactivated
  // S052 test account showed only "Retry Today" — no way into the app.
  // The lockout itself must stay intact (the deactivated account stays
  // locked out); the escape is the existing sign-out action, which clears
  // the session and routes to /login.
  assert.match(ui, /Workspace access unavailable/);
  assert.match(ui, /Sign in as a different user/);
  assert.match(ui, /logoutAction/);
  assert.match(ui, /<form action=\{logoutAction\}>/);
});

test("assigned-only scope qualifier stays visible on mobile", async () => {
  const ui = await read("./today-experience.tsx");
  const css = await read("./today-experience.css");
  const data = await read("../../lib/today-data.ts");
  const model = await read("../../lib/today-model.ts");
  // PR #1563 review: below 768px every stat helper is hidden, which for
  // viewer/estimator roles removed the only "Assigned jobs only"
  // qualifier on the Active jobs tile (and from the link's accessible
  // name). The scope flag travels from the loader to a modifier class
  // that stays visible; non-scope helpers keep the mobile composition.
  assert.match(data, /helperScope: summaryValue\?\.scope\.source === "assigned_only"/);
  // The field tasks-due count is likewise scoped (shared tasks on the
  // viewer's assigned active jobs), so its qualifier carries the same
  // scope flag; the organization-wide count does not (PR #1563 review).
  assert.match(data, /id: "tasks-due"[^}]*helperScope: field/);
  assert.match(model, /helperScope\?: boolean/);
  assert.match(ui, /cn\("today-stat-helper", stat\.helperScope && "today-stat-helper-scope"\)/);
  const hidePosition = css.indexOf(".today-stat-helper{display:none}");
  const scopePosition = css.indexOf(".today-stat-helper-scope{display:block}");
  assert.ok(hidePosition >= 0 && scopePosition > hidePosition,
    "scope helper override follows the mobile hide rule so it wins");
});

test("simplified Today is six blocks with cuts and one rendering per record", async () => {
  const ui = await read("./today-experience.tsx");
  const css = await read("./today-experience.css");
  // Block order: status strip, Needs You, Athena, schedule, Coming up,
  // Continue working.
  const order = [
    'className="today-status-strip"',
    "const needsYouPanel",
    "const athenaPanel",
    "const schedulePanel",
    "const comingPanel",
    "const progressPanel",
  ].map((marker) => ui.indexOf(marker));
  assert.ok(order.every((position) => position > 0), "all six blocks exist");
  assert.deepEqual(order, [...order].sort((a, b) => a - b), "blocks render in simplified order");
  // Cuts: quick-create (shell Create), access diagnostics (Settings),
  // crew GPS map (Team & Time), hero next-action duplication.
  assert.doesNotMatch(ui, /today-quick-create|Quick create|Workspace capabilities and access|crewGps|CrewGpsPanel|TodayHeroAction/);
  assert.doesNotMatch(css, /today-quick-create|today-create-link/);
  // Schedule list/map/timeline are one toggle over one de-duplicated set.
  assert.match(ui, /aria-label="Schedule view"/);
  assert.match(ui, /\[\["list", "List"\], \["map", "Map"\], \["timeline", "Timeline"\]\]/);
  assert.match(ui, /selectTodayOverviewSections\(data\)/);
  assert.match(ui, /scheduleMode === "map"/);
  assert.match(ui, /scheduleMode === "timeline"/);
  // Attention count renders once (Needs You heading): no nav badge and
  // no attention stat duplicated in the status strip.
  assert.doesNotMatch(ui, /Needs You <span>\{attentionBadge\}/);
  assert.match(ui, /data\.stats\.filter\(stat => stat\.id !== "attention"\)/);
});
