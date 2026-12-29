import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const revision = readFileSync(new URL("./proposal-revision.tsx", import.meta.url), "utf8");
const reviewForm = readFileSync(new URL("./proposal-review-form.tsx", import.meta.url), "utf8");
const selections = readFileSync(new URL("./proposal-selections-allowances.tsx", import.meta.url), "utf8");
const actions = readFileSync(new URL("../../app/actions/proposals.ts", import.meta.url), "utf8");
const detailPage = readFileSync(
  new URL("../../app/(app)/projects/[id]/proposals/[proposalId]/page.tsx", import.meta.url),
  "utf8",
);

// Optimistic-concurrency reconciliation: the editor token is pinned at
// mount and advances only after this page's own successful save or
// selection/allowance change, adopting the exact revision that guarded
// write returned. Adopting a refreshed prop revision (or keying the form
// by it) would either overwrite another writer's edit or discard unsaved
// fields; never advancing it makes the second save 409 as stale.
test("the revision token is pinned at mount and only reconciled from own mutation results", () => {
  assert.match(revision, /useState\(initialUpdatedAt\)/);
  assert.match(revision, /if \(result\?\.proposalUpdatedAt\) \{\s*reconcileRevision\(result\.proposalUpdatedAt\);/);
  // No prop-sync effect: a revalidated proposal.updatedAt is never adopted.
  assert.doesNotMatch(revision, /useEffect/);
  assert.match(detailPage, /<ProposalRevisionProvider key=\{proposal\.id\} initialUpdatedAt=\{proposal\.updatedAt\}>/);
});

test("the editor saves through the reconciling action without remounting", () => {
  assert.match(reviewForm, /useReconcilingProposalAction\(updateProposalAction\)/);
  assert.match(reviewForm, /const \{ revision: renderedUpdatedAt \} = useProposalRevision\(\);/);
  assert.match(reviewForm, /name="expectedUpdatedAt" value=\{renderedUpdatedAt\}/);
  // Keying by revision would discard unsaved fields on a child change.
  assert.doesNotMatch(reviewForm, /key=\{.*updatedAt/);
  assert.doesNotMatch(detailPage, /<ProposalReviewForm[^>]*key=/);
});

test("every selection/allowance form sends the pinned token through the reconciling action", () => {
  const reconciling = selections.match(/useReconcilingProposalAction\(/g) ?? [];
  assert.equal(reconciling.length, 6);
  const tokenInputs = selections.match(/name="expectedUpdatedAt" value=\{revision\}/g) ?? [];
  assert.equal(tokenInputs.length, 6);
});

test("mutation actions return the saved revision instead of redirecting to the same URL", () => {
  assert.match(actions, /export type ProposalActionState = \{ error\?: string; proposalUpdatedAt\?: string \}/);
  assert.match(actions, /return \{ proposalUpdatedAt: updated\.updatedAt \};/);
  assert.equal((actions.match(/return \{ proposalUpdatedAt: result\?\.proposalUpdatedAt \};/g) ?? []).length, 2);
  assert.equal((actions.match(/formData\.get\("expectedUpdatedAt"\)/g) ?? []).length >= 3, true);
});
