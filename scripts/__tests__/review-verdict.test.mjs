import assert from "node:assert/strict";
import test from "node:test";
import { evaluateReviewVerdict } from "../review-verdict.mjs";

const head = "a".repeat(40);
const old = "b".repeat(40);
const review = (state, author, commitId = head, submittedAt = "2027-01-01T00:00:00Z") =>
  ({ state, author, commitId, submittedAt });

test("no reviews passes — zero mandatory approvals preserved", () => {
  const v = evaluateReviewVerdict({ headSha: head, reviewDecision: null, reviews: [] });
  assert.equal(v.ok, true);
  assert.equal(v.headSha, head);
});

test("standing CHANGES_REQUESTED on exact head fails closed and is head-bound", () => {
  const v = evaluateReviewVerdict({ headSha: head, reviews: [review("CHANGES_REQUESTED", "coderabbitai[bot]")] });
  assert.equal(v.ok, false);
  assert.deepEqual(v.standing, [{ author: "coderabbitai[bot]", commitId: head, onExactHead: true }]);
});

test("standing CHANGES_REQUESTED on superseded head still blocks, labelled as such", () => {
  const v = evaluateReviewVerdict({ headSha: head, reviews: [review("CHANGES_REQUESTED", "bot", old)] });
  assert.equal(v.ok, false);
  assert.equal(v.standing[0].onExactHead, false);
});

test("later approval, comment, or dismissal from same reviewer clears the block", () => {
  for (const state of ["APPROVED", "COMMENTED", "DISMISSED"]) {
    const v = evaluateReviewVerdict({
      headSha: head,
      reviews: [
        review("CHANGES_REQUESTED", "bot", old, "2027-01-01T00:00:00Z"),
        review(state, "bot", head, "2027-01-01T01:00:00Z"),
      ],
    });
    assert.equal(v.ok, true, state);
  }
});

test("another reviewer's approval does not clear a standing change request", () => {
  const v = evaluateReviewVerdict({
    headSha: head,
    reviews: [review("CHANGES_REQUESTED", "bot"), review("APPROVED", "human")],
  });
  assert.equal(v.ok, false);
});

test("missing review evidence and evidence disagreement fail closed", () => {
  assert.equal(evaluateReviewVerdict({ headSha: head }).ok, false);
  assert.equal(evaluateReviewVerdict({ headSha: head, reviewDecision: "CHANGES_REQUESTED", reviews: [] }).ok, false);
  assert.equal(evaluateReviewVerdict({ headSha: "nope", reviews: [] }).ok, false);
});

test("GraphQL-shaped reviews (author.login, commit.oid) are understood", () => {
  const v = evaluateReviewVerdict({
    headSha: head,
    reviews: [{ state: "CHANGES_REQUESTED", author: { login: "bot" }, commit: { oid: head }, submittedAt: "2027-01-01T00:00:00Z" }],
  });
  assert.equal(v.ok, false);
  assert.equal(v.standing[0].onExactHead, true);
});
