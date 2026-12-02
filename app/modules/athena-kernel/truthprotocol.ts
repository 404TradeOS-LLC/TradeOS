// AIE-004 Truth Protocol — Gate 2 output verification (AIE-003 Slice 3).
//
// Design: docs/athena/roadmap/aie-003-evidence-contracts-design.md §5.2.
// `verifyDraftClaims` runs in the kernel after `generateDraft` returns and
// before the draft reaches the contractor. It is deterministic exact-match
// only: no model call, no model judge, no new provider.
//
// Matching binds subject + field + value (§5.2 step 1): a draft assertion
// matches a claim only when the claim's assertable value appears together
// with its subject's rendered name in the same sentence or line. A bare
// value admitted for one subject never validates an assertion about another
// (an admitted copper price of $2.10 does not validate a draft saying PVC
// costs $2.10).
//
// Canonical claim values (§3.1) render as `<subject> — <assertion>` for
// subject-bound kinds (amount, status, fact); measurement and date values
// are bare tokens whose subject is the value itself. The matcher parses
// that convention — it does not re-derive subject identity from hashes.
//
// Supported assertion forms (exact-match-first; §9 post-merge risk "Slice 3
// — Assertion coverage"):
// - amounts: `$x.xx` tokens, normalized numerically ($2.10 == $2.1).
// - measurements: number + unit, and dimension pairs (`12 x 10 ft`), in
//   the same forms `extractUserSuppliedFacts` recognizes; a number that is
//   part of a fraction (`3-5/8 inch`) is not a measurement.
// - dates: ISO (`2026-12-02`) and `Month D, YYYY`. Relative dates
//   ("tomorrow") are not detected.
// - statuses: the closed vocabulary of canonical lifecycle statuses, only
//   when the phrase follows a status cue (`is`, `status:`, `marked as`, …)
//   or follows its subject with a separator (`Subject: complete`). A bare
//   verb use ("Please complete the form") is not an assertion.
// - named facts: claim-driven only — a fact claim matches when its subject
//   and its assertion text both appear in one segment. A segment that
//   mentions a fact's subject without its assertion text yields no finding:
//   free-form fact assertions need the structural matching AIE-005 owns.
//
// Deliberate limitations (fail-closed where the design says so, lenient
// where exact-match cannot bind):
// - A status phrase with a cue but no subject in its segment matches any
//   admitted status claim with that value (subject-unbound). "The job is
//   complete" cannot be bound to one job by exact match; refusing it would
//   false-positive every unadorned status sentence, so the gate accepts the
//   admitted value and refuses only a value no claim holds.
// - A value asserted with no subject in its segment (e.g. "That will be
//   $8.25 per ft.") cannot be bound to a claim and is refused: the gate
//   cannot confirm the number is the admitted one. The model is instructed
//   to repeat tagged values as shown, with their subject names.
// - A line naming several subjects binds each value to the nearest subject
//   name around it; a value whose nearest subject holds no claim for it is
//   invented.
// - Estimate, customer, dispatch, and memory sections yield no claims in
//   Slice 1, so a draft repeating a number, date, or status from those
//   sections is refused until their claim builders land. That is the
//   fail-closed consequence of §5.2 step 2, not a bug in the gate — but it
//   bounds how broadly the gate may be described as covering free-form
//   drafts, and the AIE-031 benchmark measures the miss rate.
//
// Ledger (§5.3): the result carries claim ids + states admitted, the Gate 2
// verdict, and the evidence source ids behind each asserted value. No raw
// prompts or raw draft text are stored — the refusal/downgrade *message*
// names the unsupported assertion for the contractor, but the ledger fields
// (`claimIds`, `assertedClaimIds`, `evidenceSourceIds`) carry ids only.
import { MEASUREMENT_UNITS, normalizeUnit } from "./claims";
import type { AthenaClaim, AthenaWarning, ClaimState, EvidenceSource } from "./types";

export const TRUTH_PROTOCOL_REFUSAL_CODE = "truth_protocol_refusal";
export const TRUTH_PROTOCOL_CONFLICT_REFUSAL_CODE = "truth_protocol_conflict_refusal";
export const TRUTH_PROTOCOL_UNVERIFIED_WARNING_CODE = "truth_protocol_unverified_claim";
export const TRUTH_PROTOCOL_STALE_WARNING_CODE = "truth_protocol_stale_claim";

export type TruthProtocolVerdict = "passed" | "downgraded" | "refused";
export type TruthProtocolRefusalCode =
  | typeof TRUTH_PROTOCOL_REFUSAL_CODE
  | typeof TRUTH_PROTOCOL_CONFLICT_REFUSAL_CODE;
export type TruthProtocolFindingKind = "verified" | "unverified" | "stale" | "conflicting" | "invented" | "unknown";

export interface TruthProtocolFinding {
  kind: TruthProtocolFindingKind;
  /** Claim ids behind this finding (empty for invented assertions). */
  claimIds: string[];
  /** Contractor-facing description of the assertion (subject + value as asserted). */
  description: string;
  /** The assertable token as it appeared in the draft. */
  token: string;
  /** Re-derived state for a matched claim. */
  state?: ClaimState;
  /** Reason carried by the matched claim (re-derived). */
  reason?: string;
  /** The sentence/line the assertion appeared in (matching context only). */
  segment: string;
}

export interface TruthProtocolGateResult {
  verdict: TruthProtocolVerdict;
  refusalCode?: TruthProtocolRefusalCode;
  /** Text to deliver: the original draft, the downgraded draft, or the refusal message. */
  text: string;
  warnings: AthenaWarning[];
  /** Ids of every admitted claim (ledger: ids checked). */
  claimIds: string[];
  /** Ids of the claims behind asserted values (ledger). */
  assertedClaimIds: string[];
  /** Evidence source ids behind each asserted value (ledger). */
  evidenceSourceIds: string[];
  findings: TruthProtocolFinding[];
}

// --- Normalization -------------------------------------------------------

function normalizeText(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function canonicalNumber(raw: string): string {
  return String(parseFloat(raw));
}

/** `$8.25` / `$2,351.78` / `$2.1` → `$8.25` / `$2351.78` / `$2.10`. */
function normalizeAmountToken(raw: string): string | null {
  const match = /^\$([\d,]+(?:\.\d+)?)$/.exec(raw.trim());
  if (!match) return null;
  const parsed = parseFloat(match[1].replace(/,/g, ""));
  if (!Number.isFinite(parsed)) return null;
  return `$${parsed.toFixed(2)}`;
}

/**
 * Canonical measurement token: `12 feet` → `12 ft`, `12.0 ft` → `12 ft`,
 * `12 x 10 ft` → `12 x 10 ft`. Falls back to normalized text when the
 * value is not a recognized measurement form.
 */
function normalizeMeasurementToken(raw: string): string {
  const pair = /^(\d+(?:\.\d+)?)\s*x\s*(\d+(?:\.\d+)?)\s*(.+)$/i.exec(raw.trim());
  if (pair) return `${canonicalNumber(pair[1])} x ${canonicalNumber(pair[2])} ${normalizeUnit(pair[3])}`;
  const single = /^(\d+(?:\.\d+)?)\s*(.+)$/i.exec(raw.trim());
  if (single) return `${canonicalNumber(single[1])} ${normalizeUnit(single[2])}`;
  return normalizeText(raw);
}

function normalizeStatusToken(raw: string): string {
  return normalizeText(raw).replace(/-/g, " ");
}

/** `2026-12-02` and `December 2, 2026` → `2026-12-02`. */
function normalizeDateToken(raw: string): string | null {
  const iso = /^\d{4}-\d{2}-\d{2}$/.exec(raw.trim());
  if (iso) return iso[0];
  const parsed = Date.parse(raw.trim());
  if (!Number.isFinite(parsed)) return null;
  return new Date(parsed).toISOString().slice(0, 10);
}

// --- Claim value parsing ---------------------------------------------------

/**
 * Splits a canonical claim value into its subject and its assertion part.
 * Subject-bound kinds render `<subject> — <assertion>`; a value with no
 * separator is a bare token (measurement/date) whose subject is the value
 * itself.
 */
function parseClaimValue(claim: AthenaClaim): { subject?: string; assertion: string } {
  const separator = claim.value.indexOf(" — ");
  if (separator === -1) return { assertion: claim.value };
  return {
    subject: claim.value.slice(0, separator),
    assertion: claim.value.slice(separator + 3),
  };
}

type AssertableKind = "amount" | "measurement" | "date" | "status" | "fact";

/**
 * The assertable token a claim authorizes, in canonical form. Amount
 * claims authorize their `$x.xx` token; status/fact claims their assertion
 * phrase; measurement/date claims their whole value. Returns null when the
 * claim's value carries no token of its kind (a malformed claim authorizes
 * nothing).
 */
function assertableToken(claim: AthenaClaim): { kind: AssertableKind; token: string } | null {
  const { assertion } = parseClaimValue(claim);
  if (claim.kind === "amount") {
    const match = /\$\d[\d,]*(?:\.\d+)?/.exec(assertion);
    if (!match) return null;
    const token = normalizeAmountToken(match[0]);
    return token ? { kind: "amount", token } : null;
  }
  if (claim.kind === "measurement") return { kind: "measurement", token: normalizeMeasurementToken(assertion) };
  if (claim.kind === "date") {
    const token = normalizeDateToken(assertion);
    return token ? { kind: "date", token } : null;
  }
  if (claim.kind === "status") return { kind: "status", token: normalizeStatusToken(assertion) };
  return { kind: "fact", token: normalizeText(assertion) };
}

// --- Response-time state re-derivation (§5.2 step 1, §4.1, §4.3) ----------

/** Weakness order, strongest first (§4.3): a derived claim is only as
 *  strong as its weakest input. */
const WEAKNESS_ORDER: ClaimState[] = ["verified", "unverified", "stale", "unknown", "conflicting"];

function formatExpiryDate(iso: string): string {
  return iso.slice(0, 10);
}

/** The expiry date of one evidence source at `now`, if it has expired. */
function expiredEvidenceDate(source: EvidenceSource, now: Date): string | undefined {
  if (source.expiresAt !== undefined) {
    const parsed = Date.parse(source.expiresAt);
    if (Number.isFinite(parsed) && parsed <= now.getTime()) return formatExpiryDate(source.expiresAt);
    return undefined;
  }
  if (source.ttlMs !== undefined) {
    const fetched = Date.parse(source.fetchedAt);
    if (Number.isFinite(fetched) && fetched + source.ttlMs <= now.getTime()) {
      return formatExpiryDate(new Date(fetched + source.ttlMs).toISOString());
    }
  }
  return undefined;
}

/**
 * Re-derives a claim's state at response time. A claim that was `verified`
 * at assembly and whose evidence expired by response time re-derives as
 * `stale`; an `unverified` claim stays `unverified` with the expiry
 * appended to its reason (provenance wins over expiry, §4.1). A derived
 * claim is re-derived from its `inputClaimIds`' re-checked states under
 * the §4.3 weakness order instead of trusting its assembly-time state; a
 * missing input makes it `unknown` — the total cannot be computed from a
 * missing input. Other states pass through unchanged.
 */
export function rederiveClaimState(
  claim: AthenaClaim,
  claimsById: Map<string, AthenaClaim>,
  now: Date,
  seen: ReadonlySet<string> = new Set()
): { state: ClaimState; reason?: string } {
  if (claim.inputClaimIds !== undefined && claim.inputClaimIds.length > 0) {
    if (seen.has(claim.id)) return { state: "unknown", reason: "circular claim reference" };
    const nextSeen = new Set(seen);
    nextSeen.add(claim.id);
    const inputStates: Array<{ state: ClaimState; reason?: string }> = [];
    for (const inputId of claim.inputClaimIds) {
      const input = claimsById.get(inputId);
      if (!input) return { state: "unknown", reason: "an input needed for this total is missing" };
      inputStates.push(rederiveClaimState(input, claimsById, now, nextSeen));
    }
    let weakest = inputStates[0];
    for (const candidate of inputStates) {
      if (WEAKNESS_ORDER.indexOf(candidate.state) > WEAKNESS_ORDER.indexOf(weakest.state)) weakest = candidate;
    }
    return weakest;
  }
  if (claim.state === "verified") {
    for (const source of claim.evidence) {
      const expired = expiredEvidenceDate(source, now);
      if (expired !== undefined) return { state: "stale", reason: `evidence expired ${expired}` };
    }
    return { state: "verified" };
  }
  if (claim.state === "unverified") {
    for (const source of claim.evidence) {
      const expired = expiredEvidenceDate(source, now);
      if (expired !== undefined) {
        const base = claim.reason ?? "unverified";
        return { state: "unverified", reason: `${base}; evidence expired ${expired}` };
      }
    }
    return { state: "unverified", reason: claim.reason };
  }
  return { state: claim.state, reason: claim.reason };
}

// --- Draft scanning ----------------------------------------------------------

const AMOUNT_PATTERN = /\$[\d,]+(?:\.\d{1,2})?/g;
const DATE_ISO_PATTERN = /\b\d{4}-\d{2}-\d{2}\b/g;
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"].join("|");
const DATE_MONTH_PATTERN = new RegExp(`\\b(?:${MONTH_NAMES})\\s+\\d{1,2},\\s*\\d{4}\\b`, "gi");

function measurementPattern(): RegExp {
  return new RegExp(`(?<!\\/)(\\d+(?:\\.\\d+)?)\\s*(${MEASUREMENT_UNITS})\\b`, "gi");
}

function dimensionPairPattern(): RegExp {
  return new RegExp(`(?<!\\/)(\\d+(?:\\.\\d+)?)\\s*x\\s*(\\d+(?:\\.\\d+)?)\\s*(${MEASUREMENT_UNITS})\\b`, "gi");
}

// Closed vocabulary of canonical lifecycle statuses (§5.2). A phrase is
// only an assertion when it follows a status cue or its subject with a
// separator — see `isStatusAssertion` below.
const STATUS_PHRASES = [
  "complete",
  "completed",
  "in progress",
  "not started",
  "on hold",
  "cancelled",
  "canceled",
  "scheduled",
  "pending",
];

const STATUS_CUE_SUFFIX = /(?:\b(?:is|are|was|were|remains?|currently|status\s*:?|marked(?:\s+as)?)\s+)$/i;

interface DraftCandidate {
  kind: "amount" | "measurement" | "date" | "status";
  /** Normalized token, comparable with `assertableToken`. */
  token: string;
  /** The token as it appeared in the draft. */
  raw: string;
  /** Character offset of the token inside its segment. */
  index: number;
  segment: string;
}

function splitSegments(draftText: string): string[] {
  const segments: string[] = [];
  for (const line of draftText.split(/\n+/)) {
    for (const part of line.split(/(?<=[.!?])\s+(?=[A-Z\d"“(\[])/)) {
      const trimmed = part.trim();
      if (trimmed.length > 0) segments.push(trimmed);
    }
  }
  return segments;
}

function extractCandidates(segment: string): DraftCandidate[] {
  const candidates: DraftCandidate[] = [];
  const pairSpans: Array<[number, number]> = [];

  for (const match of segment.matchAll(dimensionPairPattern())) {
    const start = match.index ?? 0;
    pairSpans.push([start, start + match[0].length]);
    candidates.push({
      kind: "measurement",
      token: normalizeMeasurementToken(match[0]),
      raw: match[0],
      index: start,
      segment,
    });
  }
  for (const match of segment.matchAll(measurementPattern())) {
    const start = match.index ?? 0;
    if (pairSpans.some(([pairStart, pairEnd]) => start >= pairStart && start < pairEnd)) continue;
    candidates.push({
      kind: "measurement",
      token: normalizeMeasurementToken(match[0]),
      raw: match[0],
      index: start,
      segment,
    });
  }
  for (const match of segment.matchAll(AMOUNT_PATTERN)) {
    const token = normalizeAmountToken(match[0]);
    if (!token) continue;
    candidates.push({ kind: "amount", token, raw: match[0], index: match.index ?? 0, segment });
  }
  for (const match of segment.matchAll(DATE_ISO_PATTERN)) {
    const token = normalizeDateToken(match[0]);
    if (!token) continue;
    candidates.push({ kind: "date", token, raw: match[0], index: match.index ?? 0, segment });
  }
  for (const match of segment.matchAll(DATE_MONTH_PATTERN)) {
    const token = normalizeDateToken(match[0]);
    if (!token) continue;
    candidates.push({ kind: "date", token, raw: match[0], index: match.index ?? 0, segment });
  }
  for (const phrase of STATUS_PHRASES) {
    const pattern = new RegExp(`\\b${escapeRegExp(phrase).replace(/\\ /g, "[\\s-]+")}\\b`, "gi");
    for (const match of segment.matchAll(pattern)) {
      candidates.push({
        kind: "status",
        token: normalizeStatusToken(phrase),
        raw: match[0],
        index: match.index ?? 0,
        segment,
      });
    }
  }
  return candidates.sort((a, b) => a.index - b.index);
}

/**
 * A status phrase is an assertion only when it follows a status cue
 * ("the job is complete", "status: complete") or its subject with a
 * separator ("Condo Two Renovation: complete"). A bare verb use ("Please
 * complete the form") and a phrase before its subject ("Complete the
 * Condo Two punch list") are not assertions.
 */
function isStatusAssertion(candidate: DraftCandidate, statusSubjects: string[]): boolean {
  const prefix = candidate.segment.slice(0, candidate.index);
  if (STATUS_CUE_SUFFIX.test(prefix)) return true;
  const phrasePattern = escapeRegExp(candidate.raw).replace(/\\ /g, "[\\s-]+");
  for (const subject of statusSubjects) {
    const separator = new RegExp(`${escapeRegExp(subject)}\\s*[:\\u2014-]\\s*${phrasePattern}`, "i");
    if (separator.test(candidate.segment)) return true;
  }
  return false;
}

// --- Subject binding ---------------------------------------------------------

function occurrences(haystack: string, needle: string): number[] {
  const found: number[] = [];
  const lowerHaystack = haystack.toLowerCase();
  const lowerNeedle = needle.toLowerCase();
  let from = 0;
  for (;;) {
    const at = lowerHaystack.indexOf(lowerNeedle, from);
    if (at === -1) return found;
    found.push(at);
    from = at + lowerNeedle.length;
  }
}

/**
 * Binds a candidate to the nearest subject name around it: among the
 * token-matching claims whose subject appears in the segment, the one
 * whose subject occurrence sits closest to the token. A value whose
 * nearest subject holds no claim for it is invented — the segment may name
 * another subject, but not the one the value belongs to.
 */
function bindByNearestSubject<T extends { subject?: string }>(
  candidate: DraftCandidate,
  options: T[]
): T | undefined {
  let best: T | undefined;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const option of options) {
    if (!option.subject) continue;
    for (const at of occurrences(candidate.segment, option.subject)) {
      const distance = Math.abs(at - candidate.index);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = option;
      }
    }
  }
  return best;
}

// --- Presentation ------------------------------------------------------------

function fieldLabel(field: string): string {
  if (field === "unitCost") return "price";
  if (field === "totalPrice") return "total";
  if (field === "measurement") return "measurement";
  if (field === "jobStatus" || field === "status") return "status";
  return field;
}

function evidenceSourceLabel(source: EvidenceSource): string {
  switch (source.kind) {
    case "org-record":
      if (source.providerId.includes("costbook")) return "Your Costbook";
      if (source.providerId.includes("dispatch")) return "Your dispatch records";
      if (source.providerId.includes("estimate")) return "Your estimate";
      if (source.providerId.includes("customer")) return "Your customer records";
      return "Your records";
    case "knowledge-reference":
      return "Reference data";
    case "reviewed-registry":
      return "The reviewed reference catalog";
    case "user-supplied":
      return "Your message";
    case "org-memory":
      return "Your saved notes";
    case "derived":
      return "The calculated total";
    default:
      return source.kind;
  }
}

function cleanSegment(segment: string): string {
  return segment.trim().replace(/[.!?]+$/, "");
}

// --- The gate ------------------------------------------------------------------

export function verifyDraftClaims(
  draftText: string,
  claims: AthenaClaim[],
  now: Date = new Date()
): TruthProtocolGateResult {
  const claimsById = new Map(claims.map((claim) => [claim.id, claim]));
  const tokens = claims
    .map((claim) => ({ claim, token: assertableToken(claim) }))
    .filter((entry): entry is { claim: AthenaClaim; token: { kind: AssertableKind; token: string } } => entry.token !== null);
  const statusSubjects = tokens
    .filter((entry) => entry.token.kind === "status")
    .map((entry) => parseClaimValue(entry.claim).subject)
    .filter((subject): subject is string => subject !== undefined);

  const findings: TruthProtocolFinding[] = [];
  const seenFindings = new Set<string>();
  const matchedClaimIds: string[] = [];
  const matchedEvidenceSourceIds: string[] = [];
  const addFinding = (finding: TruthProtocolFinding): void => {
    const key = `${finding.kind}|${finding.token}|${finding.claimIds.join(",")}|${finding.description}`;
    if (seenFindings.has(key)) return;
    seenFindings.add(key);
    findings.push(finding);
    for (const claimId of finding.claimIds) {
      if (!matchedClaimIds.includes(claimId)) matchedClaimIds.push(claimId);
    }
  };
  const recordMatchedEvidence = (claim: AthenaClaim): void => {
    for (const source of claim.evidence) {
      if (!matchedEvidenceSourceIds.includes(source.sourceId)) matchedEvidenceSourceIds.push(source.sourceId);
    }
  };

  const checkMatched = (claim: AthenaClaim, candidate: DraftCandidate, description: string): void => {
    const { state, reason } = rederiveClaimState(claim, claimsById, now);
    recordMatchedEvidence(claim);
    if (state === "verified") {
      addFinding({ kind: "verified", claimIds: [claim.id], description, token: candidate.raw, state, reason, segment: candidate.segment });
      return;
    }
    if (state === "unverified" || state === "stale") {
      // A draft that already labels the value ("$1.98 per LF (unverified
      // …)") is not downgraded again — the qualifier is already there.
      const qualifier = state === "unverified" ? "unverified" : "stale";
      if (normalizeText(candidate.segment).includes(qualifier)) {
        addFinding({ kind: "verified", claimIds: [claim.id], description, token: candidate.raw, state, reason, segment: candidate.segment });
        return;
      }
      addFinding({ kind: state, claimIds: [claim.id], description, token: candidate.raw, state, reason, segment: candidate.segment });
      return;
    }
    if (state === "conflicting") {
      addFinding({ kind: "conflicting", claimIds: [claim.id], description, token: candidate.raw, state, reason, segment: candidate.segment });
      return;
    }
    // `unknown` is not a claim at all (§4): asserting it is inventing it.
    addFinding({ kind: "invented", claimIds: [], description: cleanSegment(candidate.segment), token: candidate.raw, segment: candidate.segment });
  };

  for (const segment of splitSegments(draftText)) {
    for (const candidate of extractCandidates(segment)) {
      if (candidate.kind === "status" && !isStatusAssertion(candidate, statusSubjects)) continue;
      const tokenClaims = tokens.filter((entry) => entry.token.kind === candidate.kind && entry.token.token === candidate.token);
      if (tokenClaims.length === 0) {
        addFinding({ kind: "invented", claimIds: [], description: cleanSegment(segment), token: candidate.raw, segment });
        continue;
      }
      if (candidate.kind === "measurement" || candidate.kind === "date") {
        // The subject of a measurement/date is the value itself (§3.1):
        // token equality is the whole binding.
        checkMatched(tokenClaims[0].claim, candidate, tokenClaims[0].claim.value);
        continue;
      }
      // Amount/status: bind subject + value. Claims with no subject in
      // their value match on the token alone.
      const withSubject = tokenClaims.filter((entry) => parseClaimValue(entry.claim).subject !== undefined);
      const withoutSubject = tokenClaims.filter((entry) => parseClaimValue(entry.claim).subject === undefined);
      const bound = bindByNearestSubject(candidate, withSubject.map((entry) => ({ ...entry, subject: parseClaimValue(entry.claim).subject })));
      if (bound) {
        const { claim } = bound;
        checkMatched(claim, candidate, claim.value);
        continue;
      }
      if (withSubject.length === 0 && withoutSubject.length > 0) {
        checkMatched(withoutSubject[0].claim, candidate, withoutSubject[0].claim.value);
        continue;
      }
      if (candidate.kind === "status") {
        // A cued status phrase with no subject in its segment matches any
        // admitted status claim holding that value (subject-unbound); a
        // value no status claim holds is invented.
        const unbound = tokenClaims[0];
        if (unbound) {
          checkMatched(unbound.claim, candidate, unbound.claim.value);
          continue;
        }
      }
      addFinding({ kind: "invented", claimIds: [], description: cleanSegment(segment), token: candidate.raw, segment });
    }
  }

  // Named facts are claim-driven: a fact claim matches only when its
  // subject and its assertion text both appear in one segment. A segment
  // mentioning the subject without the assertion text yields no finding
  // (see the header note — free-form fact assertions need AIE-005).
  for (const { claim, token } of tokens.filter((entry) => entry.token.kind === "fact")) {
    const { subject, assertion } = parseClaimValue(claim);
    if (!subject) continue;
    for (const segment of splitSegments(draftText)) {
      if (normalizeText(segment).includes(normalizeText(subject)) && normalizeText(segment).includes(normalizeText(assertion))) {
        checkMatched(claim, { kind: "status", token: token.token, raw: assertion, index: 0, segment }, claim.value);
        break;
      }
    }
  }

  const hasConflicting = findings.some((finding) => finding.kind === "conflicting");
  const hasInvented = findings.some((finding) => finding.kind === "invented");
  const downgrades = findings.filter((finding) => finding.kind === "unverified" || finding.kind === "stale");

  let verdict: TruthProtocolVerdict;
  let refusalCode: TruthProtocolRefusalCode | undefined;
  let text: string;
  let warnings: AthenaWarning[] = [];

  if (hasConflicting || hasInvented) {
    verdict = "refused";
    refusalCode = hasConflicting ? TRUTH_PROTOCOL_CONFLICT_REFUSAL_CODE : TRUTH_PROTOCOL_REFUSAL_CODE;
    const lines: string[] = ["I can't verify the following from the records I can see:"];
    for (const finding of findings.filter((entry) => entry.kind === "invented")) {
      lines.push(`- ${finding.description}`);
    }
    // A conflicting value is refused with both values presented and no
    // winner selected (§5.2): every claim in the conflict group (same
    // subjectId + kind + field, across the whole admitted set — not just
    // the one the draft asserted) is shown with its source.
    const conflictGroups = new Map<string, AthenaClaim[]>();
    for (const finding of findings.filter((entry) => entry.kind === "conflicting")) {
      for (const claimId of finding.claimIds) {
        const claim = claimsById.get(claimId);
        if (!claim) continue;
        const key = `${claim.subjectId}|${claim.kind}|${claim.field}`;
        if (conflictGroups.has(key)) continue;
        conflictGroups.set(
          key,
          claims.filter((entry) => `${entry.subjectId}|${entry.kind}|${entry.field}` === key)
        );
      }
    }
    for (const group of conflictGroups.values()) {
      const first = group[0];
      const { subject } = parseClaimValue(first);
      const unique = [...new Map(group.map((claim) => [claim.id, claim])).values()];
      lines.push(`The records disagree on ${subject ?? first.value} (${fieldLabel(first.field)}):`);
      for (const claim of unique) {
        const { assertion } = parseClaimValue(claim);
        const source = claim.evidence[0];
        lines.push(`- ${source ? evidenceSourceLabel(source) : "A record"} lists ${assertion}`);
      }
    }
    lines.push(
      hasConflicting
        ? "I won't pick one. Please confirm which value applies, or confirm the items above, and I'll use them."
        : "Please confirm the items above, or tell me where they come from, and I'll use them."
    );
    text = lines.join("\n");
    warnings = [{ code: refusalCode, message: "Athena could not verify a value in the draft response." }];
  } else if (downgrades.length > 0) {
    verdict = "downgraded";
    const notes: string[] = [];
    for (const finding of downgrades) {
      const reason = finding.reason ?? (finding.kind === "unverified" ? "no recorded source/date" : "evidence is out of date");
      notes.push(`Note: ${finding.token} is ${finding.kind} — ${reason}.`);
      warnings.push({
        code: finding.kind === "unverified" ? TRUTH_PROTOCOL_UNVERIFIED_WARNING_CODE : TRUTH_PROTOCOL_STALE_WARNING_CODE,
        message: `The ${finding.token} value is ${finding.kind} — ${reason}.`,
      });
    }
    text = `${draftText}\n\n${notes.join("\n")}`;
  } else {
    verdict = "passed";
    text = draftText;
  }

  // Ledger fields carry ids only (§5.3) — never raw draft text.
  return {
    verdict,
    ...(refusalCode ? { refusalCode } : {}),
    text,
    warnings,
    claimIds: claims.map((claim) => claim.id),
    assertedClaimIds: matchedClaimIds,
    evidenceSourceIds: matchedEvidenceSourceIds,
    findings,
  };
}
