import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

// S070 slice: billing/payments settings pages each carried a verbatim
// copy of the title-case status formatter. formatStatusLabel in
// status-badge.tsx is the canonical label source; pin that neither
// settings page redeclares a local copy. Wording is unchanged for the
// statuses those pages render (active/trialing/past_due/cancelled and
// onboarding states title-case identically; billing keeps its explicit
// "No subscription" for the none/absent case).
test("settings billing/payments use the canonical status label formatter", async () => {
  for (const page of ["../../app/(app)/settings/billing/page.tsx", "../../app/(app)/settings/payments/page.tsx"]) {
    const source = await readFile(new URL(page, import.meta.url), "utf8");
    assert.match(source, /import \{ formatStatusLabel \} from "@\/components\/shared\/status-badge";/, page);
    assert.doesNotMatch(source, /function statusLabel\(/, page);
  }
  const billing = await readFile(new URL("../../app/(app)/settings/billing/page.tsx", import.meta.url), "utf8");
  assert.match(billing, /"No subscription"/);
});

// S070: one canonical label source across Today, CRM, Projects, Dispatch,
// customers, portal, and financial surfaces. Pin that none of these
// surfaces re-derives a status label with replaceAll/capitalize and that
// formatStatusLabel delegates to the domain table instead of keeping a
// second web-only label map.
test("cross-workflow surfaces use the canonical status label formatter (S070)", async () => {
  const badge = await readFile(new URL("./status-badge.tsx", import.meta.url), "utf8");
  assert.match(badge, /import \{ getStatusLabel \} from "@\/domain";/);
  assert.match(badge, /return getStatusLabel\(status\);/);
  assert.doesNotMatch(badge, /const STATUS_LABELS/);

  const surfaces = [
    "../dashboard/today-experience.tsx",
    "../dashboard/today-task-editor.tsx",
    "../crm/crm-overview.tsx",
    "../dispatch/dispatch-filter-bar.tsx",
    "../customer-portal/portal-payment-schedule.tsx",
    "../projects/billing-plan-card.tsx",
    "../intake/ai-conversation-header.tsx",
    "../athena/athena-trace-filter-bar.tsx",
    "../../app/(app)/customers/[id]/page.tsx",
    "../../app/(app)/projects/page.tsx",
  ];
  for (const surface of surfaces) {
    const source = await readFile(new URL(surface, import.meta.url), "utf8");
    assert.doesNotMatch(
      source,
      /\.status\.replaceAll\("_", " "\)|status\.replaceAll\("_", " "\)|value\.replaceAll\("_", " "\)|state\.replaceAll\("_", " "\)/,
      surface,
    );
    assert.match(source, /formatStatusLabel|getStatusLabel/, surface);
  }
});
