import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

// Contract pins for the Estimates list + nav dedupe (pages audit
// Dec 27, 2026, lane 14/17). Stacked on #1686 (latest nav branch);
// #1672 (Schedule rename) and #1682 (Invoices entry) edit the same
// small app-nav block, so this lane's nav diff stays minimal and the
// merge-train resolution is mechanical (see docs/CURRENT_STATE.md).
const pageUrl = new URL("./page.tsx", import.meta.url);
const proxyUrl = new URL("../../../proxy.ts", import.meta.url);
const navUrl = new URL("../../../components/shared/app-nav.tsx", import.meta.url);
const todayUrl = new URL(
  "../../../components/dashboard/today-experience.tsx",
  import.meta.url,
);
const todayDataUrl = new URL("../../../lib/today-data.ts", import.meta.url);

test("estimates list filters by tab instead of hard-coding draft,ready", async () => {
  const source = await readFile(pageUrl, "utf8");
  assert.match(source, /estimateTabQueueParams\(tab\)/);
  assert.doesNotMatch(source, /status: "draft,ready"/);
  assert.match(source, /aria-label="Estimate status"/);
  // Cursor pagination keeps the active tab.
  assert.match(source, /params\.set\("tab", tab\)/);
});

test("estimates list is read-only and rows link to the project estimate", async () => {
  const source = await readFile(pageUrl, "utf8");
  assert.doesNotMatch(source, /<form|sendEstimate|deleteEstimate|updateEstimate/);
  assert.match(
    source,
    /\/projects\/\$\{estimate\.projectId\}\/estimates\/\$\{estimate\.id\}/,
  );
});

test("the /estimates route refreshes the session like other app routes", async () => {
  const proxy = await readFile(proxyUrl, "utf8");
  assert.match(proxy, /"\/estimates\/:path\*"/);
});

test("Needs You has one door: the Today view switcher", async () => {
  const [nav, today, todayData] = await Promise.all([
    readFile(navUrl, "utf8"),
    readFile(todayUrl, "utf8"),
    readFile(todayDataUrl, "utf8"),
  ]);
  // No global nav entry, no duplicate "View all" panel link, and the
  // stat cards anchor to the overview panel instead of the queue page.
  assert.doesNotMatch(nav, /\/dashboard\/needs-you/);
  assert.equal(today.match(/\/dashboard\/needs-you/g)?.length, 1);
  assert.doesNotMatch(today, /View all/);
  assert.doesNotMatch(todayData, /href: [^,]*\/dashboard\/needs-you/);
  assert.match(today, /id="needs-you-panel"/);
});

test("/field has a role-gated nav entry matching the page gate", async () => {
  const nav = await readFile(navUrl, "utf8");
  assert.match(nav, /\{[\s\S]*?href: "\/field",\s*\n\s*label: "Field"/);
  assert.match(
    nav,
    /FIELD_NAV_ROLES = \["technician", "owner", "admin", "dispatcher"\]/,
  );
  assert.match(nav, /FIELD_NAV_ROLES\.includes\(currentRole\)/);
});
