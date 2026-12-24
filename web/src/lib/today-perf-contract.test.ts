import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

// S094 rendered-Today repair (retained run 51495082322 breached the
// rendered-today budgets while single-read journeys were fast): the
// dashboard page serialized the first-run gate ahead of the Today
// fan-out, the gate re-fetched organization settings outside the
// request-scoped cache, decoration caps stacked after the schedule
// read, and the weather stream could hold the load event for 10s.
// These source contracts pin the bounded repairs; budgets, sample
// floors, and Today content/semantics are untouched.

const read = (path: string) => readFile(new URL(path, import.meta.url), "utf8");

test("dashboard starts the first-run gate and Today load concurrently, redirect still wins", async () => {
  const page = await read("../app/(app)/dashboard/page.tsx");
  assert.match(page, /const firstRunPromise = isFirstRunRedirectNeeded\(\);/);
  assert.match(page, /const dataPromise = loadTodayData\(\);/);
  // A Today failure must not become an unhandled rejection when the
  // redirect decides first; the later await still observes it.
  assert.match(page, /void dataPromise\.catch\(\(\) => \{\}\);/);
  assert.ok(
    page.indexOf('if (await firstRunPromise) redirect("/onboarding");') <
      page.indexOf("const data = await dataPromise;"),
    "redirect is decided before Today data is awaited or rendered",
  );
  assert.doesNotMatch(page, /await isFirstRunRedirectNeeded\(\)/);
});

test("first-run gate shares the cached organization-settings read", async () => {
  const firstRun = await read("./onboarding-first-run.ts");
  assert.match(firstRun, /getCachedOrganizationSettings\(token\)/);
  assert.doesNotMatch(firstRun, /getOrganizationSettings\(token\)/);
  // Fail-open contract preserved.
  assert.match(firstRun, /\} catch \{\s*return false;\s*\}/);
});

test("weather fetches share one 2.5s total deadline and stay fail-soft", async () => {
  const weather = await read("./weather.ts");
  assert.match(weather, /const TOTAL_TIMEOUT_MS = 2_500;/);
  // One signal object bounds both sequential NWS fetches.
  assert.match(weather, /signal: AbortSignal\.timeout\(TOTAL_TIMEOUT_MS\)/);
  assert.equal(weather.match(/AbortSignal\.timeout/g)?.length, 1);
  assert.match(weather, /\} catch \{\s*return null;\s*\}/);
});

test("decoration caps stay bounded where they stack after the schedule read", async () => {
  const today = await read("./today-data.ts");
  assert.match(today, /const GEOCODE_TIMEOUT_MS = 1250;/);
  assert.match(today, /const HERO_PHOTO_TIMEOUT_MS = 1000;/);
  // Decoration still overlaps the queue fan-out via the schedule chain
  // and remains fail-soft; queue reads themselves gain no new timeout
  // that would convert slow-complete reads into unavailable sources.
  assert.equal(today.match(/requests\.push\(schedule\.then\(async \(\) => \{/g)?.length, 2);
  assert.doesNotMatch(today, /AbortSignal\.timeout\((?!GEOCODE_TIMEOUT_MS|HERO_PHOTO_TIMEOUT_MS)/);
});

test("first-run gate skips count reads when active jobs prove projects exist (S094 round 2)", async () => {
  const firstRun = await read("./onboarding-first-run.ts");
  // Same request-cached summary loadTodayData makes; no extra backend call.
  assert.match(firstRun, /getCachedDispatchSummary\(\s*token,\s*AbortSignal\.timeout\(SUMMARY_WAIT_TIMEOUT_MS\),\s*\)\.catch\(\(\) => null\)/);
  assert.match(firstRun, /if \(summary && summary\.activeJobs > 0\) return false;/);
  // The short-circuit precedes the count reads, and a zero/failed summary
  // still falls through to them (fail-open, new-org redirect unchanged).
  assert.ok(
    firstRun.indexOf("summary.activeJobs > 0") < firstRun.indexOf("listProjects(token"),
    "active-jobs proof is checked before the project count read",
  );
  assert.match(firstRun, /listProjects\(token, \{ limit: 1 \}\)/);
  assert.match(firstRun, /getOnboardingState\(token\)/);
});
