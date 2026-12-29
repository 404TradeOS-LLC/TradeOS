import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

// Issue #1391: expense entry must be discoverable from the project
// workspace, reusing the Field page's section/actions rather than a
// duplicate implementation.
test("project workspace exposes an explicitly labelled Expenses tab", async () => {
  const tabs = await readFile(new URL("./project-workspace-tabs.tsx", import.meta.url), "utf8");
  assert.ok(tabs.includes('"expenses"'), "expenses tab id");
  assert.ok(tabs.includes('expenses: "Expenses"'), "expenses tab label");
});

test("expenses tab mounts the shared JobExpenseSection per job and returns to the project", async () => {
  const workspace = await readFile(new URL("./project-workspace.tsx", import.meta.url), "utf8");
  assert.ok(workspace.includes('case "expenses":'), "expenses tab case");
  assert.ok(
    workspace.includes('import { JobExpenseSection } from "@/components/field/job-expense-section"'),
    "reuses the Field expense section, no fork",
  );
  assert.ok(workspace.includes("returnProjectId={project.id}"), "mutations return to project context");
  assert.ok(
    workspace.includes("?tab=expenses"),
    "scheduled-jobs summary links to Expenses explicitly",
  );
});

test("project page loads expense data only for the Expenses tab, in one batch read", async () => {
  const page = await readFile(
    new URL("../../app/(app)/projects/[id]/page.tsx", import.meta.url),
    "utf8",
  );
  assert.ok(page.includes('activeTab === "expenses"'), "tab-scoped load");
  assert.ok(page.includes("listProjectJobExpenses"), "one batch read for every job on the project");
  assert.ok(!page.includes("listJobExpenses("), "no per-job expense fan-out");
  assert.ok(!page.includes("getJobCostSummary("), "no per-job summary fan-out");
  assert.ok(page.includes("Job costs couldn't load."), "failed read degrades, never zero-invents");
});
