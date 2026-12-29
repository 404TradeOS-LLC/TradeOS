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
