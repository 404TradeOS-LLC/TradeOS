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

test("project page loads expense data only for the Expenses tab, degrading per job", async () => {
  const page = await readFile(
    new URL("../../app/(app)/projects/[id]/page.tsx", import.meta.url),
    "utf8",
  );
  assert.ok(page.includes('activeTab === "expenses"'), "tab-scoped load");
  assert.ok(page.includes("listJobExpenses"), "lists expenses via existing API helper");
  assert.ok(page.includes("getJobCostSummary"), "summary via existing API helper");
  assert.ok(page.includes("Job costs couldn't load."), "per-job failure degrades, never zero-invents");
});
