import test from "node:test";
import assert from "node:assert/strict";
import { createdProposalIdFromUrl } from "./proposal-detail-url.mjs";

// Regression guard for staging orchestrator 47383200847: the create
// redirect always carries ?created=1&key=... (or ?replayed=1&key=... on
// an idempotency replay), so a $-anchored match on the full URL can
// never fire and the evidence wait timed out 60 s after "Create
// proposal" even though the draft proposal was created. The helper
// matches the pathname only, so the query is tolerated.
const origin = "https://tradeos-costbook-web-git-staging-billykshowalters.vercel.app";
const projectId = "4a83bbd6-c562-47f3-8655-f08790b41371";
const proposalId = "1643d999-509c-4742-8d68-46c6a9129d55";
const key = "9b2f1a4c-1111-4222-8333-444455556666";

test("returns the proposal id from the create landing URL with its query", () => {
  assert.equal(
    createdProposalIdFromUrl(`${origin}/projects/${projectId}/proposals/${proposalId}?created=1&key=${key}`),
    proposalId,
  );
  assert.equal(
    createdProposalIdFromUrl(`${origin}/projects/${projectId}/proposals/${proposalId}?replayed=1&key=${key}`),
    proposalId,
  );
});

test("returns the proposal id from a bare detail URL, with or without a trailing slash or hash", () => {
  assert.equal(createdProposalIdFromUrl(`${origin}/projects/${projectId}/proposals/${proposalId}`), proposalId);
  assert.equal(createdProposalIdFromUrl(`${origin}/projects/${projectId}/proposals/${proposalId}/`), proposalId);
  assert.equal(createdProposalIdFromUrl(`${origin}/projects/${projectId}/proposals/${proposalId}#terms`), proposalId);
});

test("rejects the proposal form, the list, deeper routes, and non-URLs", () => {
  assert.equal(createdProposalIdFromUrl(`${origin}/projects/${projectId}/proposals/new`), null);
  assert.equal(createdProposalIdFromUrl(`${origin}/projects/${projectId}/proposals`), null);
  assert.equal(createdProposalIdFromUrl(`${origin}/projects/${projectId}/proposals/${proposalId}/edit`), null);
  assert.equal(createdProposalIdFromUrl(`${origin}/projects/${projectId}`), null);
  assert.equal(createdProposalIdFromUrl("not a URL"), null);
});
