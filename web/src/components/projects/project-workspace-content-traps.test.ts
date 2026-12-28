import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

// Dec 27 cleanup lane 6 (stacked on #1671's 9-tab shell): tab-content
// traps only. Forms gated to the backend permission so nothing renders
// that would 403 on submit, destructive/duplicating actions confirm,
// task buttons match the backend transition table, identity assignees
// are named, uploaded photos can actually be photos, and duplicated
// record buckets are gone. Backend/data unchanged.
const workspace = await readFile(new URL("./project-workspace.tsx", import.meta.url), "utf8");
const upload = await readFile(new URL("./project-document-upload.tsx", import.meta.url), "utf8");
const photoPanel = await readFile(new URL("./project-photo-panel.tsx", import.meta.url), "utf8");
const closeoutForms = await readFile(new URL("./closeout-forms.tsx", import.meta.url), "utf8");

test("create/status actions are gated to their backend permission", () => {
  // Lifecycle status + estimates: crm.write (projects/estimateEngine controllers).
  assert.match(workspace, /canCrmWrite \? \(\s*<form action=\{updateProjectStatusAction\}/);
  assert.ok((workspace.match(/canCrmWrite \? \(/g) ?? []).length >= 3);
  // Proposal draft: documents.manage (proposals.controller create).
  assert.match(workspace, /statusCheck \|\| !canManageDocuments \? undefined/);
  // New invoice: billing.write (invoices.controller create).
  assert.match(workspace, /canBillingWrite \? \(\s*<Link href=\{`\/projects\/\$\{project\.id\}\/invoices\/new`\}/);
});

test("duplicate, task remove, photo delete, and warranty remove confirm first", () => {
  assert.match(workspace, /Duplicate ESTIMATE #\$\{estimate\.version\}\?/);
  assert.match(workspace, /Remove task "\$\{task\.title\}"\?/);
  assert.match(photoPanel, /Delete photo "\$\{file\.fileName\}"\?/);
  assert.match(closeoutForms, /Remove warranty/);
  assert.match(closeoutForms, /window\.confirm/);
});

test("task buttons follow status; completed is terminal, no fake reopen", () => {
  assert.match(workspace, /task\.status !== "in_progress" && task\.status !== "completed"/);
  assert.match(workspace, /task\.status !== "completed" \? \(/);
  assert.ok(!workspace.includes('value="open"'), "no reopen to a status the backend rejects");
  // Open tasks first, completed last.
  assert.match(workspace, /aDone !== bDone/);
});

test("identity assignees are named on tasks and punch items", () => {
  assert.match(workspace, /assigneeName\(task\.assignedUserId, task\.assignedTo\)/);
  assert.match(workspace, /assigneeName\(item\.assignedUserId, item\.assignedTo\)/);
  assert.match(workspace, /taskMembers\.find/);
});

test("uploaded photos can be photos; generated-documents duplicate bucket is gone", () => {
  assert.match(upload, /\{ value: "photo", label: "Photo" \}/);
  assert.match(upload, /up to 25 files, each up to 4MB/);
  assert.ok(!workspace.includes("Generated lifecycle documents"));
  assert.ok(!photoPanel.includes("describeFileSource"), "no storage hostname as UI copy");
});

test("overview jobs link to job detail for managers and label archived jobs", () => {
  assert.match(workspace, /\/projects\/\$\{project\.id\}\/jobs\/\$\{job\.id\}/);
  assert.match(workspace, /job\.archivedAt \? <span[^>]*>Archived<\/span>/);
});

test("expenses show a project total and customer notes show both sources", () => {
  assert.match(workspace, /Project total:/);
  assert.match(workspace, /summary\.actualCents/);
  assert.match(workspace, /From latest site visit/);
  assert.match(workspace, /On the customer record/);
});

test("contracts empty state is not a dead end; estimate status shown once", () => {
  const contracts = workspace.slice(workspace.indexOf('title="Contracts"'));
  assert.match(contracts, /Build proposal draft/);
  assert.ok(!workspace.includes("{estimate.status} • {formatCurrency(estimate.totalPrice)}"));
  assert.match(workspace, /Proposal — ESTIMATE #/);
});
