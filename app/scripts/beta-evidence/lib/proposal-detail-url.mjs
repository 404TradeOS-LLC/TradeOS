// Only a persisted Proposal detail route may satisfy the create-proposal
// browser checkpoint. /proposals/new is the form, not a created Proposal.
// The create redirect always carries a query (?created=1&key=... on a
// fresh create, ?replayed=1&key=... on an idempotency replay), so the
// match runs against the pathname only: a $-anchored match on the full
// URL can never fire (staging orchestrator 47383200847 timed out 60 s
// after "Create proposal" on exactly that, even though the draft
// proposal was created). Same pathname-only pattern as
// customer-detail-url.mjs and project-detail-url.mjs.
const PROPOSAL_DETAIL_PATH = /^\/projects\/[^/]+\/proposals\/([^/]+)\/?$/i;

export function createdProposalIdFromUrl(value) {
  try {
    const id = PROPOSAL_DETAIL_PATH.exec(new URL(String(value)).pathname)?.[1] ?? null;
    return id && id.toLowerCase() !== "new" ? id : null;
  } catch {
    return null;
  }
}
