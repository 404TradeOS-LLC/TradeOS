// Shared head-bound review verdict — single source of truth for every
// merge path (PR Commander evaluateGate and the native merge-queue
// eligibility check). The GitHub ruleset requires zero approving reviews,
// so a standing CHANGES_REQUESTED does not block at the platform layer;
// this verdict is the enforcement. Zero mandatory human approvals is
// preserved: absence of reviews passes, REVIEW_REQUIRED alone passes.
//
// Standing = a reviewer's latest non-dismissed review is
// CHANGES_REQUESTED. A later APPROVED/COMMENTED review from the same
// reviewer, or a dismissal, clears it. The verdict is bound to the exact
// head SHA it was evaluated against and records whether each standing
// review was submitted on that head or a superseded one (both block —
// stale ones route to the dismissal decision, never silently ignored).
// Missing review evidence fails closed.
export function evaluateReviewVerdict({ headSha, reviewDecision = null, reviews } = {}) {
  const reasons = [];
  const head = typeof headSha === "string" && /^[a-f0-9]{40}$/i.test(headSha)
    ? headSha.toLowerCase()
    : null;
  if (!head) reasons.push("head SHA unavailable — review verdict cannot be bound to a head");
  if (!Array.isArray(reviews)) {
    reasons.push("review evidence missing — standing change requests cannot be assumed absent");
    return { ok: false, headSha: head, standing: [], checked: 0, reasons };
  }
  const latestByAuthor = new Map();
  reviews.forEach((review, index) => {
    const author = review?.author?.login ?? review?.author ?? review?.user?.login ?? "unknown";
    const at = Date.parse(review?.submittedAt ?? review?.submitted_at ?? "") || 0;
    const prior = latestByAuthor.get(author);
    if (!prior || at > prior.at || (at === prior.at && index > prior.index)) {
      latestByAuthor.set(author, { review, at, index });
    }
  });
  const standing = [];
  for (const [author, { review }] of latestByAuthor) {
    if (review?.state !== "CHANGES_REQUESTED") continue;
    const commitId = (review.commit?.oid ?? review.commitId ?? review.commit_id ?? null)?.toLowerCase?.() ?? null;
    standing.push({ author, commitId, onExactHead: commitId !== null && commitId === head });
  }
  standing.sort((a, b) => a.author.localeCompare(b.author));
  if (standing.length > 0) {
    reasons.push(
      `standing CHANGES_REQUESTED at head ${head ?? "unknown"}: ` +
        standing.map((s) => `${s.author}${s.onExactHead ? " (exact head)" : " (superseded head)"}`).join(", "),
    );
  }
  if (reviewDecision === "CHANGES_REQUESTED" && standing.length === 0) {
    // Platform says a change request stands but the review list does not
    // show it — evidence disagreement fails closed.
    reasons.push("reviewDecision is CHANGES_REQUESTED but no standing review is visible — evidence incomplete");
  }
  return { ok: reasons.length === 0, headSha: head, standing, checked: reviews.length, reasons };
}
