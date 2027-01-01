// Material-extraction requests (2026-12-31 staging proof): asking Athena
// in chat to extract a draft material list from a note/photo returned the
// kernel "denied" state (UI badge "Not permitted", HTTP 403) three times.
// The material-intake route itself cannot produce that state — its flag
// gates 404 or fall back to the labelled fixture, and every supported
// role carries the route's billing.read bar — and the intake panel is not
// mounted on any page since the Dec 27 simplification, so the proof ran
// through Ask Athena. There, an extraction ask that pairs the read-only
// extraction with a draft-creation verb ("extract … and create a draft
// material list") matched the bare "create" mutation keyword in both
// classifiers, planned as mutate_business_record with no candidate tool,
// and was denied by policy before any extraction could run.
//
// Extraction is a draft-only, read-only capability: it transcribes
// materials/quantities for human review and writes no business record
// (the Q2 material-intake contract). This carve-out is shared by
// athena-router/classifier.ts and athena-kernel/policy.ts so the two
// cannot drift, mirroring dispatchQuestion.ts.
//
// Narrow on purpose: the message must name extraction (or drafting a
// material list) AND materials, and any genuine mutation verb — send,
// delete, update, approve, schedule, assign, … — keeps the request on
// the mutation path. "Create" is tolerated only in its draft-list form
// ("create a draft material list"); "create an estimate from these
// materials" still classifies as a mutation.

const EXTRACTION_CUE = /\bextract(?:s|ed|ing|ion)?\b/i;
const MATERIAL_LIST_CUE =
  /\b(?:draft|build|make|create|generate|prepare)\b[^.?!]{0,40}\bmaterial list\b/i;
const MATERIAL_CUE = /\bmaterials?\b/i;

// Draft-creation phrasing stripped before the mutation scan so the bare
// "create" inside it cannot deny a read-only extraction. Any other
// "create" (create an estimate/invoice/job/…) remains a mutation verb.
// Only the draft-material-list form is stripped: a bare "create a
// draft" strip would also swallow "create a draft invoice/estimate"
// (Codex review, PR #1820), silently drafting over an explicit
// record-creation request that must stay a denied mutation.
const DRAFT_CREATION_PHRASES: readonly RegExp[] = [
  /\bcreate\s+(?:a\s+|an\s+|the\s+)?(?:draft\s+)?material list\b/gi,
];

// Same mutation verbs as both classifiers, checked after stripping the
// draft-creation phrases above. A message that also asks to send, save
// over, approve, schedule, etc. is a genuine mutation request, not a
// read-only extraction, however it is phrased.
const MUTATION_KEYWORD_PATTERN =
  /\b(?:send|delete|remove|cancel|approve|reject|charge|pay|schedule|dispatch|assign|create|update|sign|book)\b/i;

/** True only for read-only material-extraction asks, never record mutations. */
export function isMaterialExtractionRequest(message: string): boolean {
  if (!MATERIAL_CUE.test(message)) return false;
  if (!EXTRACTION_CUE.test(message) && !MATERIAL_LIST_CUE.test(message)) return false;
  let remainder = message;
  for (const phrase of DRAFT_CREATION_PHRASES) {
    remainder = remainder.replace(phrase, " ");
  }
  return !MUTATION_KEYWORD_PATTERN.test(remainder);
}
