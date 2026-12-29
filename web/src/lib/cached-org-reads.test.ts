import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

// Layout ↔ Today double-fetch dedupe (Fluid plan Lever 2, change 2.2).
// A behavioral test cannot observe React cache() dedupe in plain node:test:
// cache() only shares a call inside a React Server Component request
// context (verified: two awaits of the same cache()d function in a plain
// Node script run the underlying function twice). Production dedupe comes
// from the request store Next.js provides — the same mechanism the
// existing loadTodayData cache() already relies on. These tests pin the
// wiring that makes the dedupe happen: one token-keyed cache() per getter,
// shared by both call sites.

async function readSource(path: string): Promise<string> {
  return readFile(new URL(path, import.meta.url), "utf8");
}

test("cached org reads wrap each getter in React cache() keyed by token only", async () => {
  const source = await readSource("./cached-org-reads.ts");

  assert.match(source, /import \{ cache \} from "react"/);
  assert.match(source, /const getSettingsFetch = cache\(\(token: string\) => getOrganizationSettings\(token\)\);/);
  assert.match(source, /const getCapabilitiesFetch = cache\(\(token: string\) => getAthenaCapabilities\(token\)\);/);
  assert.match(source, /const getDispatchSummaryFetch = cache\(\(token: string\) => getDispatchSummary\(token\)\);/);
  // The AbortSignal must NOT be part of the cache key: layout and Today
  // create different controllers, so keying on it would defeat the dedupe.
  assert.doesNotMatch(source, /cache\(\(token: string, signal/);
  assert.doesNotMatch(source, /cache\(\(token, signal\)/);
  // Memberships stay out: per-user auth-scoped data, never cached.
  assert.doesNotMatch(source, /getWorkspaceMemberships\(/);
});

test("cached org reads bound the caller's wait by the signal instead of aborting the shared fetch", async () => {
  const source = await readSource("./cached-org-reads.ts");

  // A layout timeout must not kill the fetch Today is about to reuse.
  assert.match(source, /function withSignal<T>\(promise: Promise<T>, signal\?: AbortSignal\)/);
  assert.match(source, /Promise\.race\(\[promise, waitForAbort\(signal\)\]\)/);
  assert.doesNotMatch(source, /getOrganizationSettings\(token, signal\)/);
  assert.doesNotMatch(source, /getAthenaCapabilities\(token, signal\)/);
  assert.doesNotMatch(source, /getDispatchSummary\(token, \{ signal/);
});

test("layout and Today share the cached getters instead of calling the raw getters", async () => {
  const layout = await readSource("../app/(app)/layout.tsx");
  const today = await readSource("./today-data.ts");

  assert.match(layout, /getCachedAthenaCapabilities\(token, controller\.signal\)/);
  assert.match(layout, /getCachedOrganizationSettings\(token, controller\.signal\)/);
  assert.doesNotMatch(layout, /getAthenaCapabilities\(token, controller\.signal\)/);
  assert.doesNotMatch(layout, /getOrganizationSettings\(token, controller\.signal\)/);
  assert.match(today, /getCachedOrganizationSettings\(token\)/);
  assert.match(today, /getCachedDispatchSummary\(token\)/);
  assert.match(today, /getCachedAthenaCapabilities\(token\)/);
  assert.doesNotMatch(today, /getOrganizationSettings\(token\)/);
  assert.doesNotMatch(today, /getDispatchSummary\(token\)/);
  assert.doesNotMatch(today, /getAthenaCapabilities\(token\)/);
});

test("app pages share the shell's cached org reads instead of re-fetching", async () => {
  // The (app) layout already resolves settings + Athena capabilities for
  // every navigation, and Today resolves the dispatch summary. A page
  // calling the raw getter pays a second backend round-trip in the same
  // request (Fluid CPU). Server actions and API routes are excluded on
  // purpose: they run outside the layout render and need a fresh read.
  const pages = [
    "../app/(app)/beta-readiness/page.tsx",
    "../app/(app)/customers/[id]/page.tsx",
    "../app/(app)/dashboard/overdue-tasks/page.tsx",
    "../app/(app)/dispatch/page.tsx",
    "../app/(app)/field/page.tsx",
    "../app/(app)/projects/[id]/intake/page.tsx",
    "../app/(app)/projects/[id]/invoices/[invoiceId]/edit/page.tsx",
    "../app/(app)/projects/[id]/invoices/[invoiceId]/page.tsx",
    "../app/(app)/projects/[id]/jobs/[jobId]/athena/page.tsx",
    "../app/(app)/projects/[id]/jobs/[jobId]/page.tsx",
    "../app/(app)/projects/[id]/jobs/new/page.tsx",
    "../app/(app)/projects/[id]/page.tsx",
    "../app/(app)/projects/[id]/proposals/[proposalId]/preview/page.tsx",
    "../app/(app)/settings/billing/page.tsx",
    "../app/(app)/settings/page.tsx",
    "../components/dashboard/owner-briefing-panel.tsx",
  ];
  for (const page of pages) {
    const source = await readSource(page);
    assert.doesNotMatch(source, /\bgetOrganizationSettings\(/, page);
    assert.doesNotMatch(source, /\bgetDispatchSummary\(/, page);
    assert.doesNotMatch(source, /\bgetAthenaCapabilities\(/, page);
    assert.match(source, /from "@\/lib\/cached-org-reads"/, page);
  }
});
