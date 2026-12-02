import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
const read = (path: string) => readFile(new URL(path, import.meta.url), "utf8");

test("all Today entry points share the authenticated loader and interactive experience", async () => {
  for (const route of ["dashboard/page.tsx", "dashboard/needs-you/page.tsx", "dashboard/work/page.tsx"]) {
    const page = await read(`../../app/(app)/${route}`);
    assert.match(page, route.includes("needs-you") ? /await loadTodayData\(true\)/ : /await loadTodayData\(\)/);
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
test("Today streams the jobsite forecast into the timeline on the dashboard overview only", async () => {
  const dashboard = await read("../../app/(app)/dashboard/page.tsx");
  const timeline = await read("./today-experience.tsx");
  const card = await read("./jobsite-weather.tsx");
  assert.match(dashboard, /<Suspense fallback=\{null\}><JobsiteWeather work=\{data.work\}/);
  assert.match(timeline, /<Timeline [^>]+weather=\{weather\}/);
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
  // 2026-12-02: the composer card lives below the greeting hero, not above
  // it as a titled toggle section. Scope comes from already-loaded Today
  // records (no fetch), offered as an explicit picker in the workspace.
  const workspacePosition = ui.indexOf("<AthenaWorkspace");
  const heroPosition = ui.indexOf('className="today-hero"');
  assert.ok(workspacePosition > heroPosition, "composer card sits below the greeting hero");
  assert.match(ui, /scopeOptions=\{buildAthenaScopeOptions\(data\)\}/);
  assert.doesNotMatch(ui, /today-athena-toggle|Operations partner|athenaOpen/);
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
