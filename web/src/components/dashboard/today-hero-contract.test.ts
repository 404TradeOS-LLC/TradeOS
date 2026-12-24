import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
const read = (path: string) => readFile(new URL(path, import.meta.url), "utf8");

// Source-contract checks for the hero styles (2026-12-23 Settings
// picker; CodeRabbit findings on draft PR #1574). Rendering behavior
// that needs a browser is pinned here at the seam that implements it.
test("photo styles fall back to plain when the image fails to load", async () => {
  const hero = await read("./today-hero.tsx");
  // Both photo branches wire onError to the failed-URL state, and the
  // usable-photo gate keys on the exact URL so a changed photo retries.
  assert.equal(hero.match(/onError=\{\(\) => setFailedPhotoUrl\(usablePhoto\.url\)\}/g)?.length, 2);
  assert.match(hero, /photo\.url !== failedPhotoUrl/);
  assert.match(hero, /resolveTodayHeroStyle\(style, Boolean\(usablePhoto\)\)/);
  // The fallback never rewrites the stored preference.
  assert.doesNotMatch(hero, /setStoredTodayHeroStyle/);
});

test("both photo styles preserve the page heading outside the project link", async () => {
  const hero = await read("./today-hero.tsx");
  assert.equal(hero.match(/<h1 className="sr-only">Today\.<\/h1>/g)?.length, 2);
  // Overlay titles are decorative duplication, hidden from AT.
  assert.equal(hero.match(/aria-hidden="true"/g)?.length, 2);
});

test("status hero renders unavailable/incomplete instead of false zeroes", async () => {
  const hero = await read("./today-hero.tsx");
  assert.match(hero, /Jobs today unavailable/);
  assert.match(hero, /blockers unavailable/);
  assert.match(hero, /jobsTodayIncomplete \? "\+"/);
  assert.match(hero, /blockersIncomplete \? "\+"/);
  const experience = await read("./today-experience.tsx");
  assert.match(experience, /buildTodayHeroStatus\(data\.work, data\.attention, data\.sources\)/);
  assert.match(experience, /useTodayHeroStyle\(data\.viewer\.userId\)/);
});

test("Settings picker uses native radios with a shared name for keyboard navigation", async () => {
  const picker = await read("../settings/today-hero-style-picker.tsx");
  assert.match(picker, /type="radio"/);
  assert.match(picker, /name="today-hero-style"/);
  assert.match(picker, /checked=\{selected\}/);
  // No fake radio role on buttons: native inputs own arrow-key behavior.
  assert.doesNotMatch(picker, /role="radio"/);
  // 44px touch target and per-user scoping preserved.
  assert.match(picker, /min-h-11/);
  assert.match(picker, /setStoredTodayHeroStyle\(style\.id as TodayHeroStyle, userScope\)/);
  const settings = await read("../../app/(app)/settings/page.tsx");
  assert.match(settings, /<TodayHeroStylePicker userScope=\{persisted\?\.currentUserId \?\? null\} \/>/);
});

test("hero photo read is parallel, deadline-bound, and signal reaches the API fetch", async () => {
  const data = await read("../../lib/today-data.ts");
  assert.match(data, /requests\.push\(schedule\.then\(async \(\) => \{/);
  assert.match(data, /getProject\(token, heroJob\.projectId, AbortSignal\.timeout\(HERO_PHOTO_TIMEOUT_MS\)\)/);
  const api = await read("../../lib/api.ts");
  assert.match(api, /export function getProject\(token: string, id: string, signal\?: AbortSignal\)/);
  assert.match(api, /`\/api\/v1\/projects\/\$\{id\}`, \{ token, signal \}/);
});
