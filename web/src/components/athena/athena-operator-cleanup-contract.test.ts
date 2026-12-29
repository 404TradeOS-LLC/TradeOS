import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

async function readSource(path: string): Promise<string> {
  return readFile(new URL(path, import.meta.url), "utf8");
}

test("legacy operator routes redirect into Operations views, window preserved", async () => {
  for (const [route, view] of [["ops", "overview"], ["events", "events"], ["tools", "tools"]] as const) {
    const page = await readSource(`../../app/(app)/athena/${route}/page.tsx`);
    assert.match(page, new RegExp(`redirect\\(athenaOperationsViewHref\\("${view}", query\\.window\\)\\)`));
    // Redirect pages fetch nothing and carry no operator data.
    assert.doesNotMatch(page, /getAthenaOperatorContext|getAthenaObservability|getAthenaEventHealth|getAthenaToolMetrics/);
  }
});

test("Operations loads only the selected view behind one owner/admin gate", async () => {
  const page = await readSource("../../app/(app)/athena/operations/page.tsx");
  assert.equal(page.match(/getAthenaOperatorContext\(\)/g)?.length, 1);
  assert.match(page, /resolveAthenaOperationsView\(query\.view\)/);
  assert.match(page, /view === "overview"[\s\S]*AthenaOverviewSection/);
  assert.match(page, /view === "events"[\s\S]*AthenaEventsSection/);
  assert.match(page, /view === "tools"[\s\S]*AthenaToolsSection/);
  assert.match(page, /AthenaRecoverySection token=\{access\.token\}/);
  // Recovery mutations stay flag-gated exactly as before.
  assert.match(page, /data\.mutationsEnabled/);
});

test("approvals queue has no manual submit form; review and audit remain", async () => {
  const workspace = await readSource("./athena-approvals-workspace.tsx");
  const actions = await readSource("../../app/actions/athena-approvals.ts");
  const page = await readSource("../../app/(app)/athena/approvals/page.tsx");
  assert.doesNotMatch(workspace, /ApprovalSubmissionForm|Submit Approval Request|Canonical input hash|Idempotency key/);
  assert.doesNotMatch(actions, /submitAthenaApproval/);
  assert.match(workspace, /Approval Queue/);
  assert.match(workspace, /Audit Trail/);
  assert.match(actions, /reviewAthenaApprovalAction/);
  assert.match(page, /AthenaSectionTabs active="approvals"/);
});

test("Models & Cost drops the duplicate cost-by-model table", async () => {
  const page = await readSource("../../app/(app)/athena/models/page.tsx");
  assert.doesNotMatch(page, /Cost by model/);
  assert.match(page, /Cost by provider/);
  assert.match(page, /title="Models"/);
});

test("/athena starters fill the composer and scope is stated plainly", async () => {
  const workspace = await readSource("./athena-workspace.tsx");
  assert.match(workspace, /const applyStarter = \(starter: string\)/);
  assert.match(workspace, /Starters fill the composer below\. Nothing sends until you tap Send\./);
  assert.match(workspace, /Scope: whole business — no record is attached to this page\./);
  assert.match(workspace, /Clear scope and ask about the whole business/);
  assert.match(workspace, /No record is attached, so Athena answers from the whole business\./);
  // Compact mounts (Today, job sheet) keep their existing starter/scope UI.
  assert.match(workspace, /const canOfferScope = scopeOptions !== undefined/);
});
