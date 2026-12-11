import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

// Dec 11, 2026 defect: setting a project to Completed crashed the page.
// Root cause chain: the Lifecycle status dropdown offered every status,
// the backend transition map rejected awarded -> completed with a 409, and
// updateProjectStatusAction let that error propagate into the Next error
// page. These contract tests pin all three layers of the fix.

const workspaceUrl = new URL("./project-workspace.tsx", import.meta.url);
const actionsUrl = new URL("../../app/actions/projects.ts", import.meta.url);
const pageUrl = new URL("../../app/(app)/projects/[id]/page.tsx", import.meta.url);

async function read(url: URL) {
  return readFile(url, "utf8");
}

test("lifecycle dropdown only offers transitions the backend accepts", async () => {
  const workspace = await read(workspaceUrl);
  assert.match(workspace, /canTransitionProjectStatus\(project\.status, status\)/);
  assert.match(workspace, /projectStatuses\s*\n?\s*\.filter\(/);
});

test("status action converts API rejection into a notice redirect, never a crash", async () => {
  const actions = await read(actionsUrl);
  const start = actions.indexOf("export async function updateProjectStatusAction");
  assert.ok(start >= 0);
  const body = actions.slice(start, actions.indexOf("\nexport async function", start + 1));
  assert.match(body, /try \{/);
  assert.match(body, /catch \(err\)/);
  assert.match(body, /err\.status === 409 \? "transition" : "failed"/);
  assert.match(body, /statusError=\$\{statusError\}/);
});

test("project page renders fixed status-error copy per code", async () => {
  const page = await read(pageUrl);
  assert.match(page, /statusError === "transition"/);
  assert.match(page, /statusError === "failed"/);
  assert.match(page, /\{statusErrorNotice\}/);
});
