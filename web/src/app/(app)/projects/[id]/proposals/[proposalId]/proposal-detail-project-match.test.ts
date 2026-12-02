import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

async function readPageSource(): Promise<string> {
  return readFile(new URL("./page.tsx", import.meta.url), "utf8");
}

test("proposal detail page rejects a proposal that belongs to another project", async () => {
  const page = await readPageSource();
  // The page loads the project and the proposal independently from the URL.
  // The send confirmation names the loaded project's customer while the
  // lifecycle panel sends the loaded proposal, so a mismatched pair (project
  // A + proposal B) would show A's customer and send B. Reject before any
  // control renders.
  assert.match(page, /await Promise\.all\(\[getProject\(token \?\? "", projectId\), getProposal\(token \?\? "", proposalId\)\]\)/);
  assert.match(page, /if \(proposal\.projectId !== project\.id\) notFound\(\);/);
  // The guard runs before the first control that names the customer.
  const guardIndex = page.indexOf("if (proposal.projectId !== project.id) notFound();");
  const panelIndex = page.indexOf("<ProposalLifecyclePanel");
  assert.ok(guardIndex !== -1 && panelIndex !== -1 && guardIndex < panelIndex);
  // Matching project/proposal URLs still render: the guard is an exact
  // mismatch check, not a blanket rejection.
  assert.doesNotMatch(page, /if \(!proposal\.projectId\) notFound\(\);/);
});

test("proposal detail page still loads the project and proposal from the URL ids", async () => {
  const page = await readPageSource();
  assert.match(page, /const \[\{ id: projectId, proposalId \}, resolvedSearchParams\] = await Promise\.all\(\[params, searchParams\]\);/);
  assert.match(page, /customer=\{project\.customer\}/);
});
