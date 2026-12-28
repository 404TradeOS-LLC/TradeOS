import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

// Dec 27 simplification (pages-complexity audit candidate 1): project
// workspace 16 tabs -> 9, sidebar Overview-only, billing cards on
// Invoices only, legacy ?tab= deep links alias to the merged tab, and
// CO/Closeout/Photos forms gated to the backend permission so no form
// renders that would 403 on submit. Backend/data unchanged.
const tabs = await readFile(new URL("./project-workspace-tabs.tsx", import.meta.url), "utf8");
const workspace = await readFile(new URL("./project-workspace.tsx", import.meta.url), "utf8");
const page = await readFile(new URL("../../app/(app)/projects/[id]/page.tsx", import.meta.url), "utf8");
const actions = await readFile(new URL("../../app/actions/projects.ts", import.meta.url), "utf8");

test("workspace has exactly the 9 kept tabs in lifecycle order", () => {
  const list = tabs.slice(tabs.indexOf("PROJECT_WORKSPACE_TABS = ["), tabs.indexOf("] as const"));
  const ids = [...list.matchAll(/"([a-z-]+)"/g)].map((m) => m[1]);
  assert.deepEqual(ids, [
    "overview",
    "estimate",
    "proposal-contract",
    "invoices",
    "expenses",
    "photos-documents",
    "tasks",
    "change-orders",
    "closeout",
  ]);
  for (const label of ["Overview", "Estimate", "Proposal / Contract", "Invoices", "Expenses", "Photos & Documents", "Tasks", "Change Orders", "Closeout"]) {
    assert.ok(tabs.includes(`"${label}"`), label);
  }
});

test("removed tabs alias to the tab that now owns their content", () => {
  for (const [legacy, target] of [
    ["estimate-history", "estimate"],
    ["proposals", "proposal-contract"],
    ["contracts", "proposal-contract"],
    ["photos", "photos-documents"],
    ["documents", "photos-documents"],
    ["warranty", "closeout"],
    ["timeline", "overview"],
    ["activity", "overview"],
    ["notes", "overview"],
    ["site-visits", "overview"],
  ]) {
    assert.ok(tabs.includes(`"${legacy}": "${target}"`) || tabs.includes(`${legacy}: "${target}"`), `${legacy} -> ${target}`);
  }
  assert.match(tabs, /LEGACY_PROJECT_WORKSPACE_TAB_ALIASES/);
});

test("merged content lives in its new home, not a dead tab", () => {
  assert.match(workspace, /case "estimate":/);
  assert.match(workspace, /case "proposal-contract":/);
  assert.match(workspace, /case "photos-documents":/);
  for (const gone of ["estimate-history", "proposals", "contracts", "photos", "documents", "site-visits", "timeline", "warranty", "notes", "activity"]) {
    assert.ok(!workspace.includes(`case "${gone}":`), `case ${gone} removed`);
  }
  // Warranty records + files inside Closeout; notes/site-visits/activity on Overview.
  assert.match(workspace, /Warranty-related files/);
  assert.match(workspace, /function ProjectNotesSection/);
  assert.match(workspace, /function SiteVisitsSection/);
  assert.match(workspace, /id="project-activity"/);
  // Notes are editable in Overview via the existing simpleScope PATCH.
  assert.match(workspace, /updateProjectNotesAction/);
  assert.match(actions, /export async function updateProjectNotesAction/);
  assert.match(actions, /simpleScope/);
});

test("sidebar is Overview-only and billing cards are Invoices-only", () => {
  assert.match(page, /activeTab === "overview" \? \(\s*<ProjectSidebar/);
  assert.match(page, /activeTab === "invoices"[\s\S]*?<BillingPlanCard/);
  assert.match(page, /hasPermission\(settings\.currentRole, "billing\.write"\)/);
});

test("CO, Closeout, and Photos forms are gated to backend permissions", () => {
  // Change orders: billing.write (changeOrders.controller).
  assert.ok((workspace.match(/hasPermission\(currentRole, "billing\.write"\)/g) ?? []).length >= 3);
  // Photos delete/upload: crm.write, not hardcoded editable.
  assert.match(workspace, /editable=\{hasPermission\(currentRole, "crm\.write"\)\}/);
  assert.ok(!workspace.includes("\n          editable\n"));
  // Closeout: crm.write forms, manager-only ready/handoff.
  assert.match(workspace, /canWrite=\{canCrmWrite\}/);
  assert.match(workspace, /const canCrmWrite = hasPermission\(currentRole, "crm\.write"\);/);
  assert.match(workspace, /canManage=\{isManager\}/);
  assert.match(workspace, /const isManager = \["owner", "admin", "dispatcher"\]\.includes\(currentRole\);/);
  assert.match(workspace, /closeout\.status === "ready" && canManage/);
  assert.match(workspace, /canWrite \? \(\s*<CloseoutStartForm/);
  assert.match(workspace, /\{canWrite \? <DeleteWarrantyForm/);
});
