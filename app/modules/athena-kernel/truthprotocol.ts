// AIE-003 Slice 3 — Truth Protocol gates (AIE-004).
//
// Design: docs/athena/roadmap/aie-003-evidence-contracts-design.md §5, §9
// Slice 3. `verifyDraftClaims` is pure + deterministic: exact-match-first,
// no LLM, no model call, no new provider. It runs in the kernel after
// `generateDraft` returns and before the draft reaches the contractor.
//
// Gate 1 (claim attachment) is construction-time: `buildClaims` (Slice 1)
// attaches the claim set to the kernel result. This module is the
// enforcement side of Gate 1 — a priced row with no attached claim is
// refused, never silently rendered.
//
// Gate 2 (output verification) is this module. Gate 3 (audit) is the
// ledger entry it returns, persisted on the generation record's provenance
// by the kernel — claim ids + states, the verdict, and the evidence source
// ids behind each asserted value. No raw prompts or raw draft text are
// stored: refused assertions are recorded as parsed subject + value tokens
// only, never as draft sentences.
//
// Founder decisions D1/D2 (Billy, 2026-12-02) are the policy this gate
// enforces. D1: 90 days for supplier-influenced materials, 12 months for
// labor rates; no `asOfDate` caps at `unverified`. D2(a): `unverified`
// claims are shown labelled "unverified — reference data, confirm before
// quoting"; `unverified` amounts must never appear in an estimate draft
// that could be sent to a customer without review.
//
// State-by-destination decision table (the table the post-merge risk note
// asked Slice 3 to agree on before shipping draft behavior):
//
//   state        contractor-chat   customer-estimate
//   verified     pass              pass
//   unverified   downgrade*        refuse (D2)
//   stale        downgrade*        refuse (D1 staleness: the price is past
//                                  its trust window — it cannot go to a
//                                  customer without review either)
//   conflicting  refuse            refuse
//   unknown      refuse            refuse
//
//   * downgrade = the draft is delivered with the claim's qualifier
//     appended and an `AthenaWarning` attached. A value already carrying
//     its qualifier on the same line passes untouched.
//
//   Owner-stated exception (fix-list item 17, part 2; design §5): an
//   `owner-stated` amount is `unverified` with evidence kind
//   `owner-stated`, not `user-supplied` — so it downgrades (labelled
//   "contractor-stated — confirm before quoting") in contractor chat
//   and refuses in a customer-facing draft UNLESS the review gate is
//   satisfied (DES-10-F2 checklist complete AND stated-total variance
//   $0, passed as `ownerStatedGate`). When the gate is satisfied the
//   claim passes, labelled (`truth_protocol_owner_stated_label`
//   warning), and a total whose every matched amount is owner-stated
//   passes under the same gate (the §5 derived-total rule).
//
//   Degrade, don't discard (DES-4 leg-2 follow-up, 2026-12-11): in
//   contractor chat, an invented assertion no longer refuses the
//   whole draft when admitted content remains. The sentence carrying
//   the unadmitted value is withheld (the AIE-011 document-assertion
//   precedent) — every sentence an invented fact phrase spans, not
//   just the first — the rest of the draft is delivered, and a note
//   lists what was withheld as unverified. A matched assertion in a
//   withheld sentence stays in the audit ledger marked
//   `delivered: false` and is excluded from the delivered-evidence
//   counts. Refusal still applies when
//   nothing admitted remains after withholding, and always in
//   customer-estimate (D2), and for conflicting/unknown assertions —
//   those need the contractor's decision, not a prune.
//
//   Reviewed-catalog exception (send-path design, §5/§8): a reviewed
//   `unverified` / `stale` catalog amount — evidence kind `org-record`
//   or `knowledge-reference` — passes, labelled, in a customer-facing
//   draft when the DES-10-F2 checklist is complete (passed as
//   `reviewedGate`). The label is the claim's own reason (reference
//   data / no recorded source/date / stale reason), carried by a
//   `truth_protocol_reviewed_label` warning. A total whose every matched
//   amount passes — verified, owner-stated-gated, or catalog-reviewed —
//   passes under the same per-input rule. Drift cannot pass through
//   this exception: the send-claims builder admits a catalog claim only
//   for a line amount that still equals its catalog row's current
//   price, so a moved price never reaches this gate as a catalog claim.
//
// Supported assertion forms (exact-match-first; anything else is unscanned
// in Slice 3 and the gap is stated, not hidden):
//   - Amounts: `$` money tokens. A token binds to the nearest admitted
//     subject name in its sentence (nearest preceding, else nearest
//     following) — a later sentence naming a different subject never
//     reuses an earlier sentence's admitted subject; it matches only a
//     claim with that subject + the same cents + the same unit when the
//     draft asserts one (equivalent units match
//     through the shared synonyms, §5.2) + the same field when the draft
//     asserts one (a per-unit price asserts `unitCost`, a bare price
//     whose local label is a total word asserts `totalPrice`, a bare
//     price whose local label is "cost" asserts `subtotalCost` — so
//     "total is $1,500.00, cost is $1,100.00" checks each figure
//     against its own field). Subject binding prefers the longest
//     explicit subject at a position over an overlapping alias, an
//     alias shared by several subjects binds to none of them, and a
//     named-but-unadmitted version/identifier never rebinds to the
//     admitted record it resembles. The sole-admitted-subject
//     fallback binds only a genuinely subjectless continuation
//     sentence ("It came to …"), counting every admitted amount
//     subject (catalog included) before it fires, and the
//     continuation's own field label still signals its field ("The
//     total is …" never verifies against the cost figure); a
//     sentence naming its own unmatched
//     subject stays unsupported. A token
//     with no admitted subject in its sentence is invented — except a total
//     figure (`total`, `subtotal`, `tax`, `balance due`, `amount due`,
//     `grand total` on the line), which in contractor chat is repeatable
//     as supplied context (the Slice 2 prompt narrowing: untagged figures
//     like estimate totals stay repeatable), and in a customer-facing
//     draft passes only when every other amount assertion in the draft
//     matched a `verified` claim (the §4.3 derived-total rule in
//     miniature: a total is only as strong as its inputs).
//   - Measurements: number + unit tokens from the closed unit vocabulary,
//     checked only when at least one measurement claim is admitted —
//     otherwise the kind is unscanned (a scope measurement with no claim
//     must not refuse a legitimate estimate answer). A user-supplied
//     measurement repeated plainly passes: the contractor's own words need
//     no qualifier. A measurement token fully inside an exact
//     admitted-document quotation span is part of the quoted rule text,
//     not a standalone assertion — the quotation spans are bound by the
//     named-fact scan before this scan runs.
//   - Statuses: canonical lifecycle status phrases, checked only when at
//     least one status claim is admitted. A phrase with no matching
//     admitted status claim is invented.
//   - Dates: ISO (`2026-12-15`), US slash (`12/15/2026`), and long-form
//     (`December 15, 2026`, `15 December 2026`) tokens, normalized to the
//     ISO day. A token binds to the nearest admitted date subject in its
//     sentence (nearest preceding, else nearest following) and must match
//     that subject + ISO date + the field its wording signals (`starts` →
//     `scheduledStart`, `ends` → `scheduledEnd`, `due`/`deadline` →
//     `dueDate`, `issued` → `issuedDate`; no signal matches any field).
//     The sole-admitted-subject fallback binds a genuinely
//     subjectless continuation ("It starts …") with its field verb
//     still signalling the field, so "It ends …" never verifies
//     against a `scheduledStart` claim.
//     A bare-ISO date claim (a date the contractor stated) matches by
//     value alone, no subject needed. A token with no matching claim is
//     an invented date — dates are specific assertable values like
//     prices, and the contractor's own stated dates are extracted as
//     user-supplied claims, so a legitimate date has a claim. There is
//     no "as of" carve-out in this slice: a reference date with no claim
//     is refused fail-closed, and the AIE-031 benchmark measures whether
//     that needs narrowing. A month-year ("December 2026") or abbreviated
//     month without a year ("Dec 15") is not a recognized date token —
//     unscanned, documented, not silently treated as verified.
//   - Named facts: the phrases are drawn from the admitted `fact` claims
//     themselves — there is no closed vocabulary for arbitrary facts, so
//     with no fact claim admitted the kind is unscanned (the Slice 3
//     measurement/status precedent). A phrase on a line must appear
//     together with its subject's rendered name (§5.2): a phrase with no
//     subject, or with a different admitted subject, is invented. Each
//     occurrence binds to the nearest admitted subject name on the line
//     (nearest preceding, else nearest following — the amounts/dates
//     rule), and that subject's claim decides the occurrence, so a
//     stale occurrence refuses whatever the claim order. Phrases match
//     longest first with consumed spans.
//   - Document assertions (AIE-011 §5): a signal-based scan, separate
//     from the named-fact scan above. It fires on a sentence that cites
//     a code section (e.g. `210.52`, `1926.451(g)(1)`) or that pairs
//     rule language (requires/must/shall/prohibited/minimum/maximum)
//     with a document-source mention (code/standard/permit/guide/
//     ordinance/citation/regulation/NEC/OSHA) — even when zero fact
//     claims are admitted. A triggered sentence must bind to an
//     admitted document `fact` claim with the same source subject +
//     same phrase (exact-match-first); otherwise it is an invented
//     document assertion. Its outcome differs from invented amounts:
//     the sentence is WITHHELD from the rendered text (never added to
//     the `invented` array that forces whole-draft refusal), listed as
//     unverified in the refusal text with a labeled reference pointer
//     ("see References" — the pure verifier has no canonical URL for
//     an assertion with no admitted source, so it never invents one),
//     verdict "downgraded" in contractor-chat; in customer-estimate
//     the assertion never appears without review (the draft refuses).
//     A sentence already grounded by any admitted fact claim — the
//     named-fact scan matched its subject + phrase, or it names the
//     subject / repeats the phrase of a line-bound fact claim — is
//     never withheld, and the sentence the named-fact scan already
//     marked invented is left to that prune/refusal — every other
//     sentence on its line is still document-checked, so a retained
//     sentence is never delivered unchecked after pruning.
//   - Dates and named facts were NOT scanned in Slice 3 — that gap was
//     pinned by a test, and this AIE-005 follow-up replaces it with the
//     coverage above. The gate must not be described as covering
//     free-form drafts until then — and now it covers these forms.
import { canonicalIsoDate, ISO_DATE_TOKEN_SOURCE, MONTH_NAME_ALTERNATION, monthNumberForName, normalizeUnit, OWNER_STATED_LABEL } from "./claims";
import type { AthenaClaim, AthenaDraftEvidence, AthenaWarning, ClaimState } from "./types";

/** Where the verified draft is headed — the destination decides the table. */
export type TruthProtocolDestination = "contractor-chat" | "customer-estimate";

export type TruthProtocolVerdictKind = "passed" | "downgraded" | "refused";

export type TruthProtocolRefusalCode = "truth_protocol_refusal" | "truth_protocol_conflict_refusal";

/** One row of the state-by-destination decision table (§5.2, D1/D2). */
export interface TruthProtocolDecisionRow {
  state: ClaimState;
  contractorChat: "pass" | "downgrade" | "refuse";
  customerEstimate: "pass" | "downgrade" | "refuse";
}

export const TRUTH_PROTOCOL_DECISION_TABLE: readonly TruthProtocolDecisionRow[] = [
  { state: "verified", contractorChat: "pass", customerEstimate: "pass" },
  { state: "unverified", contractorChat: "downgrade", customerEstimate: "refuse" },
  { state: "stale", contractorChat: "downgrade", customerEstimate: "refuse" },
  { state: "conflicting", contractorChat: "refuse", customerEstimate: "refuse" },
  { state: "unknown", contractorChat: "refuse", customerEstimate: "refuse" },
];

function decisionFor(state: ClaimState, destination: TruthProtocolDestination): "pass" | "downgrade" | "refuse" {
  const row = TRUTH_PROTOCOL_DECISION_TABLE.find((entry) => entry.state === state);
  if (!row) return "refuse";
  return destination === "customer-estimate" ? row.customerEstimate : row.contractorChat;
}

/**
 * Gate 3 ledger entry (§5.3). Claim ids are hashes, evidence source ids
 * are the existing record ids, and refused assertions are parsed subject +
 * value tokens — never raw prompts or raw draft text. Persisted on the
 * generation record's provenance by the kernel.
 */
export interface TruthProtocolLedgerEntry {
  verdict: TruthProtocolVerdictKind;
  destination: TruthProtocolDestination;
  /** Every claim id admitted for this request. */
  admittedClaimIds: string[];
  /** Assembly state + response-time effective state per admitted claim. */
  admittedClaimStates: Array<{ claimId: string; state: ClaimState; effectiveState: ClaimState }>;
  /** One entry per asserted value that matched a claim. */
  asserted: Array<{
    claimId: string;
    state: ClaimState;
    effectiveState: ClaimState;
    /** Claim field (e.g. `unitCost`) and canonical claim value — the
     * claim's own value, never raw draft text. */
    field: string;
    value: string;
    evidenceSourceIds: string[];
    /** Whether the assertion's sentence survived into the delivered
     * text. A matched assertion in a sentence pruning withheld (or
     * in a refused draft) stays in the audit ledger with
     * `delivered: false` and is excluded from the delivered
     * evidence counts (`summarizeDraftEvidence`). */
    delivered: boolean;
  }>;
  /** Parsed tokens only — never a draft sentence. */
  refused: Array<{ subject?: string; value: string; reason: string }>;
  /**
   * AIE-011: document assertions withheld from the rendered text.
   * Parsed labels only (a citation, or "<source> <rule word>") —
   * never a draft sentence. Present only when non-empty.
   */
  withheldDocuments?: Array<{ subject?: string; value: string }>;
  /**
   * DES-4 leg-2 degrade: invented assertions whose sentences were
   * withheld from a delivered contractor-chat draft. Parsed tokens
   * only — never a draft sentence. Present only when non-empty;
   * the same tokens also appear in `refused` with their reason.
   */
  withheldAssertions?: Array<{ subject?: string; value: string }>;
  downgraded: Array<{ claimId: string; qualifier: string }>;
  refusalCode: TruthProtocolRefusalCode | null;
  checkedAt: string;
}

export interface TruthProtocolResult {
  verdict: TruthProtocolVerdictKind;
  /** The text the contractor receives: the draft untouched, the draft with
   * qualifiers appended, or the "say what is missing" refusal. */
  text: string;
  warnings: AthenaWarning[];
  ledger: TruthProtocolLedgerEntry;
  refusalCode: TruthProtocolRefusalCode | null;
}

/** Count claims in the delivered answer, excluding unused evidence, the audit ledger's identifiers, and matched assertions whose sentence pruning withheld (`delivered: false` — checked, but never delivered). */
export function summarizeDraftEvidence(ledger: TruthProtocolLedgerEntry): AthenaDraftEvidence | undefined {
  if (ledger.verdict === "refused") return undefined;

  const counts = { verified: 0, unverified: 0, stale: 0 };
  const counted = new Set<string>();
  for (const { claimId, effectiveState, delivered } of ledger.asserted) {
    if (delivered === false) continue;
    if (effectiveState === "conflicting" || effectiveState === "unknown" || counted.has(claimId)) continue;
    counts[effectiveState] += 1;
    counted.add(claimId);
  }
  return counted.size > 0 ? counts : undefined;
}

export interface VerifyDraftClaimsOptions {
  destination?: TruthProtocolDestination;
  /** Response time. Defaults to now. Tests pass an explicit clock. */
  now?: Date;
  /**
   * Stated-total path (fix-list item 17, part 2; design §5): the D2
   * review gate for owner-stated claims in a customer-facing draft.
   * The gate is satisfied only when BOTH hold — the DES-10-F2 review
   * checklist is complete AND the stated-total variance is $0. An
   * owner-stated claim in `customer-estimate` refuses unless the gate
   * is satisfied; when it is, the claim passes, labelled (a
   * `truth_protocol_owner_stated_label` warning carries the label).
   * The gate never applies to other evidence kinds.
   */
  ownerStatedGate?: { reviewComplete: boolean; varianceZero: boolean };
  /**
   * Send-path design (AIE-004 follow-up, §5/§8): the D2 review gate for
   * catalog amounts in a customer-facing draft. A reviewed `unverified`
   * / `stale` catalog amount (evidence kind `org-record` /
   * `knowledge-reference`) passes, labelled, when the DES-10-F2 review
   * checklist is complete. The gate never applies to other evidence
   * kinds — an owner-stated amount still needs `ownerStatedGate`, and
   * a `conflicting` / `unknown` amount refuses even after review. Drift
   * is enforced at claim-build time, not here: a line whose amount no
   * longer equals its catalog row's current price never becomes a
   * catalog claim, so this gate cannot bless a moved price.
   */
  reviewedGate?: { reviewComplete: boolean };
}

// --- Normalization -------------------------------------------------------

function normalizeText(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

function canonicalNumber(raw: string): string {
  return String(parseFloat(raw));
}

function parseMoneyCents(token: string): number {
  return Math.round(parseFloat(token.replace(/[$,\s]/g, "")) * 100);
}

function formatMoneyCents(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

// --- Response-time state re-derivation (§4.1, §5.2 step 1) ----------------

/**
 * Weakness order, strongest first (§4.3): a derived claim is only as
 * strong as its weakest input.
 */
const WEAKNESS_ORDER: readonly ClaimState[] = ["verified", "unverified", "stale", "unknown", "conflicting"];

interface EffectiveState {
  state: ClaimState;
  reason?: string;
}

/**
 * Re-derives each claim's effective state at response time. Three rules —
 * the first two are the re-check Slice 3 owns (the post-merge risk note
 * assigns it here, before Gate 2 ships with that guarantee); the third is
 * the Slice 4 (AIE-005) per-claim source-coverage check:
 * - A claim that was `verified` at assembly and whose evidence expired by
 *   response time re-derives as `stale`. A claim that was `unverified`
 *   stays `unverified` with the expiry appended to its reason (provenance
 *   wins over expiry: an undocumented claim was never verifiable).
 * - A derived claim re-derives from its `inputClaimIds`' re-checked
 *   states under the §4.3 weakness order.
 * - A claim with no evidence source — no evidence attached and, for a
 *   derived claim, no evidence behind any input — re-derives as
 *   `unknown`, whatever its assembly state claimed. An asserted value
 *   must have ≥1 evidence source; a `verified` label on a sourceless
 *   claim never validates an assertion (fail closed).
 * Source-version / source-hash mismatch cannot be detected from the
 * assembly-time snapshot alone (no live source read at verification time)
 * — that stays out of scope; only TTL/expiry is re-checked here.
 */
function rederiveEffectiveStates(claims: AthenaClaim[], now: Date): Map<string, EffectiveState> {
  const byId = new Map(claims.map((claim) => [claim.id, claim]));
  const memo = new Map<string, EffectiveState>();

  const derive = (claim: AthenaClaim, seen: ReadonlySet<string>): EffectiveState => {
    const cached = memo.get(claim.id);
    if (cached) return cached;
    if (seen.has(claim.id)) {
      return { state: "unknown", reason: "circular claim reference" };
    }
    const nextSeen = new Set(seen);
    nextSeen.add(claim.id);

    let result: EffectiveState;
    if (claim.inputClaimIds && claim.inputClaimIds.length > 0) {
      const inputs: AthenaClaim[] = [];
      let missing = false;
      for (const inputId of claim.inputClaimIds) {
        const input = byId.get(inputId);
        if (!input) missing = true;
        else inputs.push(input);
      }
      if (missing) {
        result = { state: "unknown", reason: "derived from a missing input" };
      } else {
        const derived = inputs.map((input) => derive(input, nextSeen));
        const weakest = derived.reduce((a, b) =>
          WEAKNESS_ORDER.indexOf(b.state) > WEAKNESS_ORDER.indexOf(a.state) ? b : a
        );
        result = {
          state: weakest.state,
          reason: weakest.reason ?? `derived from ${weakest.state} input`,
        };
      }
    } else if (claim.evidence.length === 0) {
      // Slice 4 source coverage: a non-derived claim with no evidence
      // source cannot be verified, whatever its assembly state claimed.
      // A derived claim never reaches this branch with an uncovered
      // input — its inputs re-derive as `unknown` above and the
      // weakness order carries that through.
      result = { state: "unknown", reason: "no evidence source attached" };
    } else if (claim.state === "verified") {
      const expired = claim.evidence.find(
        (source) => source.expiresAt !== undefined && Date.parse(source.expiresAt) <= now.getTime()
      );
      result =
        expired?.expiresAt !== undefined
          ? { state: "stale", reason: `evidence expired ${expired.expiresAt.slice(0, 10)}` }
          : { state: "verified" };
    } else if (claim.state === "unverified") {
      const expired = claim.evidence.find(
        (source) => source.expiresAt !== undefined && Date.parse(source.expiresAt) <= now.getTime()
      );
      result =
        expired?.expiresAt !== undefined
          ? {
              state: "unverified",
              reason: `${claim.reason ?? "no recorded source/date"}; evidence expired ${expired.expiresAt.slice(0, 10)}`,
            }
          : { state: "unverified", reason: claim.reason };
    } else {
      result = { state: claim.state, reason: claim.reason };
    }
    memo.set(claim.id, result);
    return result;
  };

  for (const claim of claims) derive(claim, new Set());
  return memo;
}

// --- Assertion scanning (exact-match-first) ------------------------------

const MONEY_PATTERN = /\$\s?[\d,]+(?:\.\d{1,2})?/g;

/**
 * Split a raw draft line into sentences at a period followed by a capital
 * letter — the next sentence naming its own subject. Abbreviations whose
 * continuation is lowercase ("2 in. dia.") do not split, so a price keeps
 * binding to a subject named earlier in the same sentence.
 */
function splitSentences(rawLine: string): string[] {
  // A sentence boundary also falls before Markdown emphasis
  // (CodeRabbit round 5 on PR #1280): "…lower level. **A roofing
  // permit is required.**" is two sentences, not one — without the
  // split, the combined text fails grounding and pruning removes
  // the verified quote with the unsupported sentence. The same
  // spans drive verification and pruning, so both agree on the
  // boundary. A sentence starting with a digit or lowercase word
  // still does not split, as before.
  return rawLine.split(/(?<=\.)\s+(?=[A-Z*_])/);
}

/** A figure on the line that is a computed total, not a priced row. */
const TOTAL_WORD_PATTERN = /\b(total|subtotal|tax|balance due|amount due|grand total)\b/;

/**
 * The amount field a money token asserts, from its local label: the
 * field keyword nearest the token since the previous money token
 * (or the bound subject), else an immediately following label
 * ("$1,100.00 cost"). Locality is what separates the two figures in
 * "Estimate v1 total is $1,500.00, cost is $1,100.00." — the cost
 * token's label is "cost", not the earlier "total" (the rendered
 * estimates form, `renderEstimatesSection`, pairs them the same
 * way). A cost label asserts `subtotalCost` (a catalog row's
 * `unitCost` also answers to a bare cost label when no per-unit
 * wording is present); a total-family label asserts `totalPrice`.
 * "Total cost" is a total, not a cost. Null when no label signals a
 * field: the assertion matches any field for that subject + cents.
 */
const AMOUNT_FIELD_LABEL_PATTERN =
  /\b(total|subtotal|tax|balance due|amount due|grand total|cost)\b/g;

function amountFieldsForLabel(label: string): string[] {
  return label === "cost" ? ["subtotalCost", "unitCost"] : ["totalPrice"];
}

function assertedAmountFields(
  sentence: string,
  boundIndex: number,
  tokenIndex: number,
  tokenLength: number,
  previousTokenEnd: number
): string[] | null {
  const regionStart = Math.max(
    previousTokenEnd,
    boundIndex <= tokenIndex ? boundIndex : 0
  );
  const precedingRegion = sentence.slice(regionStart, tokenIndex);
  AMOUNT_FIELD_LABEL_PATTERN.lastIndex = 0;
  const labels = [...precedingRegion.matchAll(AMOUNT_FIELD_LABEL_PATTERN)];
  const nearest = labels[labels.length - 1];
  if (nearest) {
    const label = nearest[1];
    if (label === "cost") {
      const beforeCost = precedingRegion.slice(0, nearest.index ?? 0);
      if (/\btotal\s*$/.test(beforeCost)) return ["totalPrice"];
    }
    return amountFieldsForLabel(label);
  }
  // No preceding label: an immediately following one within the same
  // clause ("$1,500.00 total, cost $1,100.00" — the comma ends the
  // first token's clause before the next token's label).
  const followingClause = sentence
    .slice(tokenIndex + tokenLength)
    .split(/[,;]/)[0];
  AMOUNT_FIELD_LABEL_PATTERN.lastIndex = 0;
  const following = AMOUNT_FIELD_LABEL_PATTERN.exec(followingClause);
  if (following && (following.index ?? 0) <= 24) {
    return amountFieldsForLabel(following[1]);
  }
  return null;
}

const MEASUREMENT_UNITS =
  "feet|foot|inches|inch|yards|yard|meters|meter|metres|metre|centimeters|centimetres|centimeter|centimetre|millimeters|millimetres|millimeter|millimetre|sq\\s*ft|sqft|sf|lb|lbs|gal|hr|day|days|ft|in|yd|cm|mm|lf|m";

const MEASUREMENT_PATTERN = new RegExp(
  `(?<![\\d\\/])(\\d+(?:\\.\\d+)?)\\s*(?:x\\s*(\\d+(?:\\.\\d+)?)\\s*)?(${MEASUREMENT_UNITS})\\b`,
  "gi"
);

/**
 * Canonical lifecycle status phrases (closed vocabulary, §5.2 step 1).
 * Only ever scanned when at least one status claim is admitted, and only
 * on a line that also names a status subject (job, estimate, project,
 * invoice, proposal, task, punch, order, visit, contract, status) — a
 * bare word like "complete" in ordinary prose is not a status assertion.
 */
const STATUS_SUBJECT_PATTERN =
  /\b(job|estimate|project|invoice|proposal|task|punch|order|visit|contract|status)\b/;
const STATUS_PHRASES = [
  "in progress",
  "completed",
  "complete",
  "scheduled",
  "cancelled",
  "canceled",
  "on hold",
  "pending",
  "declined",
  "accepted",
  "paid",
  // `unpaid` is a canonical invoice lifecycle status, not just the
  // negation of `paid`: without it in the vocabulary, a draft asserting
  // the contradictory status is unscanned and passes silently.
  "unpaid",
  "overdue",
  "resolved",
  "blocked",
  "todo",
  "failed",
  "succeeded",
  "expired",
  "denied",
] as const;

interface AmountSubject {
  /** Normalized subject name, as rendered in the claim value. */
  name: string;
  /** Canonical index key (normalized subject name); alias keys in the
   * subject map point at the same subject under this key. */
  canonicalKey: string;
  claims: AthenaClaim[];
}

/**
 * Subject index for amount/date binding: canonical names plus aliases.
 * An alias claimed by two distinct subjects (the shared "estimate"
 * alias of Estimate v1 and Estimate v2) is ambiguous — it binds to
 * neither record, never to the first one registered. An explicit
 * canonical name always wins over an alias it overlaps ("Estimate v2"
 * over the "estimate" alias at the same position).
 */
interface SubjectIndex {
  byKey: Map<string, AmountSubject>;
  canonicalKeys: Set<string>;
  aliasOwners: Map<string, Set<string>>;
  ambiguousAliases: Set<string>;
}

function createSubjectIndex(): SubjectIndex {
  return {
    byKey: new Map(),
    canonicalKeys: new Set(),
    aliasOwners: new Map(),
    ambiguousAliases: new Set(),
  };
}

function registerSubject(
  index: SubjectIndex,
  subjectName: string,
  claim: AthenaClaim
): AmountSubject {
  const key = normalizeText(subjectName);
  index.canonicalKeys.add(key);
  // A canonical name replaces any alias that shadowed it.
  index.ambiguousAliases.delete(key);
  const existing = index.byKey.get(key);
  const subject =
    existing && existing.canonicalKey === key
      ? existing
      : { name: subjectName, canonicalKey: key, claims: [] };
  subject.claims.push(claim);
  index.byKey.set(key, subject);
  return subject;
}

function registerSubjectAlias(
  index: SubjectIndex,
  subject: AmountSubject,
  alias: string
): void {
  const aliasKey = normalizeText(alias);
  if (!aliasKey || aliasKey === subject.canonicalKey) return;
  // An alias never shadows another subject's canonical name.
  if (index.canonicalKeys.has(aliasKey)) return;
  const owners = index.aliasOwners.get(aliasKey) ?? new Set<string>();
  owners.add(subject.canonicalKey);
  index.aliasOwners.set(aliasKey, owners);
  if (owners.size > 1) {
    index.ambiguousAliases.add(aliasKey);
    index.byKey.delete(aliasKey);
    return;
  }
  index.byKey.set(aliasKey, subject);
}

interface SubjectOccurrence {
  name: string;
  /** Canonical key of the bound subject; null for an ambiguous alias. */
  key: string | null;
  /** The index key that matched (canonical name or alias). */
  matchedKey: string;
  index: number;
  length: number;
}

/** Every subject-name/alias occurrence in a sentence, ambiguous
 *  aliases included as unbindable occurrences so they can be refused
 *  instead of silently resolving to another record. */
function collectSubjectOccurrences(sentence: string, index: SubjectIndex): SubjectOccurrence[] {
  const occurrences: SubjectOccurrence[] = [];
  for (const [matchedKey, subject] of index.byKey) {
    let fromIndex = 0;
    for (;;) {
      const at = sentence.indexOf(matchedKey, fromIndex);
      if (at < 0) break;
      occurrences.push({
        name: subject.name,
        key: subject.canonicalKey,
        matchedKey,
        index: at,
        length: matchedKey.length,
      });
      fromIndex = at + matchedKey.length;
    }
  }
  for (const aliasKey of index.ambiguousAliases) {
    let fromIndex = 0;
    for (;;) {
      const at = sentence.indexOf(aliasKey, fromIndex);
      if (at < 0) break;
      occurrences.push({ name: aliasKey, key: null, matchedKey: aliasKey, index: at, length: aliasKey.length });
      fromIndex = at + aliasKey.length;
    }
  }
  return occurrences;
}

/**
 * The subject a value token binds to: nearest preceding occurrence,
 * else nearest following. At the same position the longest match
 * wins, so an explicit canonical subject ("Estimate v2") beats an
 * overlapping shared alias ("estimate") regardless of registration
 * order.
 */
function pickBoundSubject(
  occurrences: SubjectOccurrence[],
  tokenIndex: number
): SubjectOccurrence | undefined {
  const preceding = occurrences
    .filter((occurrence) => occurrence.index <= tokenIndex)
    .sort((a, b) => b.index - a.index || b.length - a.length)[0];
  if (preceding) return preceding;
  return occurrences
    .filter((occurrence) => occurrence.index > tokenIndex)
    .sort((a, b) => a.index - b.index || b.length - a.length)[0];
}

/**
 * Whether an occurrence names a subject that was not admitted: an
 * ambiguous shared alias, or an alias/canonical name immediately
 * extended by a version/identifier suffix forming a longer name
 * ("Estimate v9" through the "estimate" alias when only v1 is
 * admitted, "JOB-999" style identifier continuations). Such an
 * assertion stays unsupported — it never rebinds to the admitted
 * record it merely resembles.
 */
function occurrenceNamesUnadmittedSubject(sentence: string, occurrence: SubjectOccurrence): boolean {
  if (occurrence.key === null) return true;
  const after = sentence.slice(occurrence.index + occurrence.length);
  if (/^-\d/.test(after)) return true;
  if (occurrence.matchedKey !== occurrence.key && /^\s+(?:v|version\s*|#)\d+\b/.test(after)) {
    return true;
  }
  return false;
}

/**
 * Whether a sentence explicitly names a subject identifier that was
 * not admitted, anywhere in the sentence — the synthetic sole-subject
 * fallback must never bind such a sentence to the one admitted
 * record, however well the value matches ("The dispatch is scheduled
 * to start on <admitted date> for JOB-999", "It starts <date> for
 * JOB-999"). Two checks, both over the admitted subject indexes
 * (amount + date, so naming the admitted job in an amount sentence
 * — or the admitted estimate in a date sentence — is not mistaken
 * for an unadmitted subject):
 * - any subject occurrence the existing unadmitted-subject rule
 *   already refuses (an ambiguous shared alias, an alias extended by
 *   a version/identifier suffix: "Estimate v9", "JOB-2026-000001-9");
 * - any standalone identifier token (`JOB-999` shape: a word followed
 *   by hyphen-number groups, not part of a longer hyphenated chain
 *   such as a GUID) that is not an admitted canonical name or alias
 *   (or a word of one — "JOB-2026-000001" inside the canonical
 *   "JOB-2026-000001 Walkthrough"). An unadmitted identifier produces
 *   no subject occurrence at all, so the occurrence check alone
 *   cannot see it; the token check is what closes the named-later
 *   form. It fails closed on other hyphen-number words ("phase-2")
 *   in a subjectless sentence — the fallback simply does not fire.
 */
function sentenceNamesUnadmittedIdentifier(
  sentence: string,
  indexes: SubjectIndex[]
): boolean {
  const admittedKeys = new Set<string>();
  for (const index of indexes) {
    for (const occurrence of collectSubjectOccurrences(sentence, index)) {
      if (occurrenceNamesUnadmittedSubject(sentence, occurrence)) return true;
    }
    for (const key of index.byKey.keys()) admittedKeys.add(key);
    for (const key of index.ambiguousAliases) admittedKeys.add(key);
  }
  for (const match of sentence.matchAll(
    /(?<![a-z0-9-])[a-z][a-z0-9]*(?:-\d+)+(?![a-z0-9-])/g
  )) {
    const token = match[0];
    const admitted = [...admittedKeys].some(
      (key) =>
        key === token ||
        key.startsWith(`${token} `) ||
        key.includes(` ${token} `) ||
        key.endsWith(` ${token}`)
    );
    if (!admitted) return true;
  }
  // The spaced form of an admitted identifier family ("for job 999",
  // "for job #999" when JOB-2026-000001 is admitted): the admitted
  // rendering is hyphenated, so a spaced prefix + number never names
  // the admitted record.
  const identifierPrefixes = new Set<string>();
  for (const key of admittedKeys) {
    const prefix = key.match(/^([a-z]+)-\d/)?.[1];
    if (prefix) identifierPrefixes.add(prefix);
  }
  for (const prefix of identifierPrefixes) {
    if (new RegExp(`\\b${prefix}\\s+#?\\d+\\b`).test(sentence)) return true;
  }
  return false;
}

/**
 * A genuinely subjectless continuation sentence — the only form the
 * sole-subject fallback may bind. It opens with a pronoun referring
 * back to the admitted record ("It started …", "It came to …"), a
 * field label ("The total is …", "Cost is …"), a field verb
 * ("Started …"), or the value itself. A sentence opening with any
 * other subject ("JOB-999 starts …", "The roofing job starts …")
 * names its own subject; when that subject is not admitted the
 * assertion stays unsupported, however well the value matches.
 * "The dispatch …" is a generic-noun opening like "the job" — it is
 * the noun the dispatch classifier phrases ("when is the dispatch")
 * invite the model to echo (Dec 17, 2026 staging 12b: the verified
 * scheduledStart was stripped because the draft opened "The
 * dispatch is scheduled to start …"). Verb adjacency is load-bearing:
 * "The dispatch for JOB-999 starts …" must not match, so a named
 * unadmitted job stays refused — and an unadmitted job named later
 * in the sentence is refused by `sentenceNamesUnadmittedIdentifier`
 * before the fallback binds.
 *
 * The dispatch / scheduled-start openings are DATE-ONLY. They were
 * added for the verified `scheduledStart` presentation; sharing them
 * with the amount scanner let "The dispatch cost is $1,100.00." bind
 * the estimate's `subtotalCost` at matching cents (PR #1459 review).
 * Amount fallback keeps exactly its pre-existing openings ("the
 * job/project total|cost …", field labels, pronouns); explicit
 * estimate amounts bind by name as before.
 */
const SUBJECTLESS_CONTINUATION_PATTERN =
  /^(?:it|this|that|they)\b|^the (?:job|project) (?:starts?|started|is|was|came|total|cost)\b|^(?:the\s+)?(?:total|subtotal|cost|price|amount|balance due|amount due|grand total)\b|^(?:starts?|started|starting|begins?|began|beginning|ends?|ended|ending|due|scheduled|issued|start date|end date|due date)\b|^(?:on\s+)?(?:\d{4}-\d{2}-\d{2}|\$)/;

const SUBJECTLESS_DATE_CONTINUATION_PATTERN =
  /^the dispatch (?:starts?|started|is|was)\b|^the scheduled start (?:is|was)\b|^scheduled start\b/;

function isSubjectlessContinuation(sentence: string): boolean {
  const stripped = sentence.replace(/^[\s\-*•>#]+/, "").replace(/^\*\*/, "");
  // Bare "scheduled start …" is a date-only opening; without this
  // exclusion the pre-existing `scheduled` field-verb alternative
  // would still let it bind an amount.
  if (/^scheduled start\b/.test(stripped)) return false;
  return SUBJECTLESS_CONTINUATION_PATTERN.test(stripped);
}

function isSubjectlessDateContinuation(sentence: string): boolean {
  const stripped = sentence.replace(/^[\s\-*•>#]+/, "").replace(/^\*\*/, "");
  return (
    SUBJECTLESS_CONTINUATION_PATTERN.test(stripped) ||
    SUBJECTLESS_DATE_CONTINUATION_PATTERN.test(stripped)
  );
}

/** "Name — $X.XX per UNIT": the canonical amount-claim value form. The
 * unit is normalized through the shared synonyms (§5.2: the unit must
 * match when the claim carries one; `LF` and `ft` are the same unit).
 * "" when the claim carries no unit (e.g. a derived total).
 *
 * Boundary selection: neither the first nor the last " — " is reliably
 * the subject/amount boundary. A subject name may itself contain the
 * separator (a material named "Pipe — 10 ft"), and splitting on the
 * first separator made such a claim unparseable, so the gate skipped
 * it and the model's repeat of the admitted price read as invented
 * (DES-4 leg-2 residual). But the unit is unsanitized too — a custom
 * unit "box — $3" yields "Pipe — $2.00 per box — $3", where greedy
 * last-boundary parsing selected the unit's "$3" as the amount and
 * the send builder's "Pipe — $2.00" draft no longer matched its own
 * claim. So scan every " — $" boundary left to right and take the
 * FIRST whose tail after the money token is canonical — empty (or
 * whitespace) or " per <unit>" — which is the only tail the claim
 * builder (`amountValue`) ever emits. That keeps "Pipe — 10 ft —
 * $8.25 per ft" (the first separator is not a money boundary), skips
 * a money token inside the subject ("Pipe — $5 deposit — $8.25 per
 * ft": the "$5" tail " deposit …" is not canonical), and stops at
 * the real price before a separator-bearing unit. When no boundary
 * has a canonical tail, fall back to the last boundary — the prior
 * greedy behavior — so a non-canonical tail still parses instead of
 * dropping the claim. One form stays genuinely ambiguous in this
 * string encoding: a subject itself ending " — $5 per box" before
 * the real price is indistinguishable from the unit case, and the
 * earliest canonical boundary wins. Subject and tail match `[\s\S]`,
 * not `.`: a subject name may also carry an internal newline
 * ("PVC Pipe\nSchedule 40"), which `.` cannot cross. */
function parseAmountClaimValue(value: string): { subjectName: string; cents: number; unit: string } | null {
  const boundaryPattern = / — (\$\s?[\d,]+(?:\.\d{1,2})?)/g;
  let fallback: { subjectName: string; cents: number; unit: string } | null = null;
  for (const match of value.matchAll(boundaryPattern)) {
    const subjectName = value.slice(0, match.index).trim();
    if (!subjectName) continue;
    const tail = value.slice(match.index + match[0].length);
    const parsed = {
      subjectName,
      cents: parseMoneyCents(match[1]),
      unit: parseUnitAfterMoney(tail),
    };
    if (/^\s*$/.test(tail) || /^\s+per(?:\s+[\s\S]*)?$/.test(tail)) return parsed;
    fallback = parsed;
  }
  return fallback;
}

/**
 * Canonical units after the shared normalization — the values a
 * two-word asserted unit may normalize to (`sq ft` is the one canonical
 * two-word unit; `linear foot` normalizes to `ft`). A second word that
 * does not form one of these belongs to the sentence, not the unit
 * (`per ft and PVC Pipe ...` asserts `ft`, not `ft and`).
 */
const CANONICAL_UNITS = new Set([
  "ft", "in", "yd", "ea", "m", "cm", "mm", "sq ft", "lb", "gal", "hr", "day",
]);

/**
 * The unit asserted immediately after a money token (`$8.25 per ft`,
 * `$8.25/ft`), normalized through the shared synonyms; "" when no unit
 * is asserted. A bare price repeat asserts no unit, so it is not refused
 * for lacking one — only an asserted unit that disagrees with the
 * claim's unit is invented. An asserted word outside the shared
 * vocabulary is returned as-is, so it still disagrees with a claim unit
 * rather than being silently dropped.
 */
function parseUnitAfterMoney(text: string): string {
  const match = text.match(/^\s*(?:per\s+|\/)\s*([a-z]+)(?:\s+([a-z]+))?/i);
  if (!match) return "";
  if (match[2]) {
    const twoWord = normalizeUnit(`${match[1]} ${match[2]}`);
    if (CANONICAL_UNITS.has(twoWord)) return twoWord;
  }
  return normalizeUnit(match[1]);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Edge-aware phrase match, shared by the named-fact scan and the
 * grounding check so the two can never disagree about whether a
 * draft states a claim's phrase. The phrase must appear as a
 * complete phrase, not inside a longer word — but its edges may be
 * punctuation: `\b...\b` fails when a phrase ends in a full stop
 * ("A permit is required." has no word boundary after the final
 * period), so a stale claim's exact quote would miss the named-fact
 * scan and slip past the claim-state decision through the grounding
 * exemption. Lookarounds check the actual phrase edges instead.
 */
function phrasePattern(phrase: string): RegExp {
  return new RegExp(`(?<!\\w)${escapeRegExp(phrase)}(?!\\w)`, "g");
}

function phraseOccurs(text: string, phrase: string): boolean {
  return phrasePattern(phrase).test(text);
}

function measurementUnit(unit: string): string {
  const normalized = normalizeUnit(unit);
  return normalized === "sf" ? "sq ft" : normalized;
}

function canonicalMeasurement(first: string, second: string | undefined, unit: string): string {
  const unitText = measurementUnit(unit);
  return second === undefined
    ? `${canonicalNumber(first)} ${unitText}`
    : `${canonicalNumber(first)} x ${canonicalNumber(second)} ${unitText}`;
}

// --- Date assertion scanning (AIE-005 follow-up) -------------------------

// Closed date-token forms, all normalized to the ISO day via the shared
// validator in claims.ts (an invalid calendar day never becomes a token).
const ISO_DATE_TOKEN_PATTERN = new RegExp(ISO_DATE_TOKEN_SOURCE, "gi");
const SLASH_DATE_TOKEN_PATTERN = /\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g;
const LONG_DATE_TOKEN_PATTERN = new RegExp(
  `\\b(${MONTH_NAME_ALTERNATION})\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s*(\\d{4})\\b`,
  "gi"
);
const LONG_DATE_DAY_FIRST_TOKEN_PATTERN = new RegExp(
  `\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(${MONTH_NAME_ALTERNATION})\\s+(\\d{4})\\b`,
  "gi"
);

interface DateToken {
  iso: string;
  index: number;
  length: number;
}

function findDateTokens(sentence: string): DateToken[] {
  const tokens: DateToken[] = [];
  const add = (iso: string | null, index: number, length: number): void => {
    if (iso === null) return;
    tokens.push({ iso, index, length });
  };
  ISO_DATE_TOKEN_PATTERN.lastIndex = 0;
  for (const match of sentence.matchAll(ISO_DATE_TOKEN_PATTERN)) {
    add(canonicalIsoDate(Number(match[1]), Number(match[2]), Number(match[3])), match.index ?? 0, match[0].length);
  }
  SLASH_DATE_TOKEN_PATTERN.lastIndex = 0;
  for (const match of sentence.matchAll(SLASH_DATE_TOKEN_PATTERN)) {
    add(canonicalIsoDate(Number(match[3]), Number(match[1]), Number(match[2])), match.index ?? 0, match[0].length);
  }
  LONG_DATE_TOKEN_PATTERN.lastIndex = 0;
  for (const match of sentence.matchAll(LONG_DATE_TOKEN_PATTERN)) {
    const month = monthNumberForName(match[1]);
    if (month === undefined) continue;
    add(canonicalIsoDate(Number(match[3]), month, Number(match[2])), match.index ?? 0, match[0].length);
  }
  LONG_DATE_DAY_FIRST_TOKEN_PATTERN.lastIndex = 0;
  for (const match of sentence.matchAll(LONG_DATE_DAY_FIRST_TOKEN_PATTERN)) {
    const month = monthNumberForName(match[2]);
    if (month === undefined) continue;
    add(canonicalIsoDate(Number(match[3]), month, Number(match[1])), match.index ?? 0, match[0].length);
  }
  tokens.sort((a, b) => a.index - b.index);
  // Drop a token whose span overlaps an earlier token's span — the four
  // forms cannot overlap in practice, but a malformed token must never
  // double-count as two assertions.
  const deduped: DateToken[] = [];
  for (const token of tokens) {
    if (deduped.some((kept) => token.index < kept.index + kept.length && token.index + token.length > kept.index)) continue;
    deduped.push(token);
  }
  return deduped;
}

/** A strict `YYYY-MM-DD` value, or null when it is not a real calendar day. */
function parseIsoDateStrict(raw: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());
  if (!match) return null;
  return canonicalIsoDate(Number(match[1]), Number(match[2]), Number(match[3]));
}

/**
 * "<Subject> — <ISO date>": the canonical date-claim value form. A bare
 * ISO date (a user-supplied date claim) parses with no subject and
 * matches by value alone. Any other form is not a parseable date claim
 * and is skipped for scanning — it can neither validate nor be refused
 * by this gate, and the skip is documented, not silent. The ISO date
 * is the value's final component, so the subject is everything before
 * the LAST separator: a job title may itself contain " — " (the DES-4
 * fixture "Walkyougthrough Test Project — Delete Me"), and splitting
 * on the first separator left "Delete Me — 2026-11-24" where the date
 * belongs — the verified claim was skipped and the model's repeat of
 * the job's own start date withheld as invented (DES-4 leg-2
 * residual, 2026-12-11).
 */
function parseDateClaimValue(value: string): { subjectName: string | null; isoDate: string } | null {
  const separator = value.lastIndexOf(" — ");
  if (separator === -1) {
    const iso = parseIsoDateStrict(value);
    return iso ? { subjectName: null, isoDate: iso } : null;
  }
  const subjectName = value.slice(0, separator).trim();
  const iso = parseIsoDateStrict(value.slice(separator + " — ".length));
  if (!subjectName || !iso) return null;
  return { subjectName, isoDate: iso };
}

/**
 * The date field a draft assertion signals, from the wording between the
 * bound subject and the date token — the same discipline as amounts (a
 * per-unit price asserts `unitCost`; a bare price asserts no field).
 * Null when the wording signals no field: the assertion matches any
 * field for that subject + date. The earliest signal in the region wins.
 */
const DATE_FIELD_SIGNALS: Array<{ field: string; pattern: RegExp }> = [
  { field: "scheduledStart", pattern: /\b(start|starts|starting|begin|begins|beginning)\b/ },
  { field: "scheduledEnd", pattern: /\b(end|ends|ending|finish|finishes|finishing)\b/ },
  { field: "dueDate", pattern: /\b(due|deadline)\b/ },
  { field: "issuedDate", pattern: /\b(issued)\b/ },
];

function assertedDateField(region: string): string | null {
  let earliest: { index: number; field: string } | null = null;
  for (const signal of DATE_FIELD_SIGNALS) {
    signal.pattern.lastIndex = 0;
    const match = signal.pattern.exec(region);
    if (!match) continue;
    const index = match.index ?? 0;
    if (earliest === null || index < earliest.index) earliest = { index, field: signal.field };
  }
  return earliest?.field ?? null;
}

// --- Named-fact assertion scanning (AIE-005 follow-up) --------------------

/**
 * "<Subject> — <fact phrase>": the canonical fact-claim value form. The
 * phrase is the matchable value; the subject binds it, the same way
 * subject + cents binds an amount. A value without the separator is not
 * a parseable fact claim and is skipped for scanning.
 */
function parseFactClaimValue(value: string): { subjectName: string; phrase: string } | null {
  const parts = value.split(" — ");
  if (parts.length < 2) return null;
  const subjectName = parts[0].trim();
  const phrase = parts.slice(1).join(" — ").trim();
  if (!subjectName || !phrase) return null;
  return { subjectName, phrase };
}

interface MatchedAssertion {
  kind: "amount" | "measurement" | "status" | "date" | "fact";
  claim: AthenaClaim;
  effectiveState: EffectiveState;
  /** The line the assertion was found on (normalized), for qualifier checks. */
  line: string;
  /** Index of that line in the draft, so the qualifier check can
   *  read the retained (post-pruning) line instead of the original. */
  lineIndex: number;
  /** Sentence(s) on that line the assertion occupies — more than
   *  one for a multi-sentence fact quotation. The assertion counts
   *  as delivered only when every one survives pruning. */
  sentenceIndices: number[];
  /**
   * Character span within `line` this assertion occupies, for qualifier
   * checks: from its bound subject to the next subject mention on the
   * line, so a qualifier labels only the assertion it belongs to
   * (CodeRabbit round 2: two prices on one line, only the first labelled).
   * Measurements, statuses, facts, and bare dates span the whole line.
   */
  span: { start: number; end: number };
}

interface InventedAssertion {
  kind: "amount" | "measurement" | "status" | "date" | "fact";
  subject?: string;
  value: string;
  /** Where the assertion sits, so contractor-chat degrade can
   * withhold exactly its sentence (DES-4 leg-2 follow-up). */
  lineIndex: number;
  sentenceIndex: number;
  /** Every sentence the assertion's span covers, when it spans
   * more than one (a multi-sentence fact phrase): degrade
   * withholds all of them, never just the first, while the
   * assertion is still listed once. Defaults to `[sentenceIndex]`. */
  sentenceIndices?: number[];
}

interface TotalAssertion {
  kind: "total";
  value: string;
  line: string;
}

function isUserSupplied(claim: AthenaClaim): boolean {
  return claim.evidence.some((source) => source.kind === "user-supplied");
}

/**
 * Stated-total path (fix-list item 17, part 2; design §5): true when the
 * claim's evidence is the contractor's statement. Owner-stated claims
 * are NOT user-supplied claims: they downgrade (labelled) in
 * contractor chat and refuse in a customer-facing draft unless the
 * review gate is satisfied.
 */
function isOwnerStated(claim: AthenaClaim): boolean {
  return claim.evidence.some((source) => source.kind === "owner-stated");
}

/**
 * Send-path design (§5/§8): true when the claim's evidence is a catalog
 * amount — an org Costbook row (`org-record`) or a vendored/KE reference
 * row (`knowledge-reference`). Only catalog claims can pass through the
 * `reviewedGate` exception; an owner-stated amount needs
 * `ownerStatedGate` instead, and a `user-supplied` claim is neither.
 */
function isCatalogEvidence(claim: AthenaClaim): boolean {
  return claim.evidence.some((source) => source.kind === "org-record" || source.kind === "knowledge-reference");
}

function evidenceKindLabel(kind: AthenaClaim["evidence"][number]["kind"]): string {
  switch (kind) {
    case "org-record":
      return "your Costbook";
    case "knowledge-reference":
      return "reference data";
    case "reviewed-registry":
      return "reviewed reference";
    case "document":
      return "document passage";
    case "org-memory":
      return "saved preference";
    case "user-supplied":
      return "your message";
    case "owner-stated":
      return "contractor-stated";
    case "derived":
      return "calculated total";
    default:
      return "recorded source";
  }
}

function claimSourceLabel(claim: AthenaClaim): string {
  const kinds = [...new Set(claim.evidence.map((source) => evidenceKindLabel(source.kind)))];
  return kinds.join(", ");
}

/** The qualifier a downgrade appends for a matched claim. */
function qualifierFor(claim: AthenaClaim, effective: EffectiveState): string {
  const reason = effective.reason ?? claim.reason ?? "unverified";
  return `${claim.value} is ${effective.state} — ${reason}`;
}

function lineHasQualifier(
  line: string,
  effective: EffectiveState,
  span: { start: number; end: number }
): boolean {
  const text = line.slice(span.start, span.end);
  if (text.includes(effective.state)) return true;
  if (effective.reason && text.includes(normalizeText(effective.reason))) return true;
  return false;
}

/** The normalized subject name attributing a claim, when the claim
 *  value names one ("<Subject> — <value>"): facts, amounts, and
 *  subject-bound dates. Measurements and statuses carry no subject
 *  in their value. */
function attributionForClaim(claim: AthenaClaim): string {
  if (claim.kind === "fact") {
    return normalizeText(parseFactClaimValue(claim.value)?.subjectName ?? "");
  }
  if (claim.kind === "amount") {
    return normalizeText(parseAmountClaimValue(claim.value)?.subjectName ?? "");
  }
  if (claim.kind === "date") {
    return normalizeText(parseDateClaimValue(claim.value)?.subjectName ?? "");
  }
  return "";
}

/**
 * The region of a retained line a qualifier check may read for one
 * matched assertion: the assertion's own occurrence plus its
 * attribution (the subject naming it), up to the next subject
 * mention on the line — the same subject-delimited span amounts
 * already use. A qualifier attached to a different quotation on
 * the same line must not suppress this assertion's note (CodeRabbit
 * round 5, #1280 thread 6: two stale quotes on one line, only the
 * first qualified). Falls back to the whole line when the
 * occurrence cannot be located on the retained line (its sentence
 * may have been pruned) — the previous behavior.
 */
function qualifierSpanFor(
  retainedLine: string,
  item: MatchedAssertion,
  peers: MatchedAssertion[]
): { start: number; end: number } {
  const wholeLine = { start: 0, end: retainedLine.length };
  let occurrence = "";
  let attribution = "";
  if (item.kind === "fact") {
    const parsed = parseFactClaimValue(item.claim.value);
    if (!parsed) return wholeLine;
    occurrence = normalizeText(parsed.phrase);
    attribution = normalizeText(parsed.subjectName);
  } else if (item.kind === "measurement" || item.kind === "status") {
    occurrence = normalizeText(item.claim.value);
  } else {
    return wholeLine;
  }
  const occurrenceIndex = retainedLine.indexOf(occurrence);
  if (occurrenceIndex < 0) return wholeLine;
  const occurrenceEnd = occurrenceIndex + occurrence.length;
  let start = occurrenceIndex;
  if (attribution !== "") {
    const attributionIndex = retainedLine.indexOf(attribution);
    if (attributionIndex >= 0 && attributionIndex <= occurrenceIndex) {
      start = attributionIndex;
    }
  }
  let end = retainedLine.length;
  for (const peer of peers) {
    if (peer === item || peer.lineIndex !== item.lineIndex) continue;
    const peerAttribution = attributionForClaim(peer.claim);
    if (peerAttribution === "") continue;
    const peerIndex = retainedLine.indexOf(peerAttribution);
    if (peerIndex > occurrenceEnd && peerIndex < end) end = peerIndex;
  }
  return { start, end };
}

// --- Document-assertion scan (AIE-011 §5) --------------------------------

/**
 * A withheld document assertion, recorded as parsed tokens only —
 * never a draft sentence. `value` is the label the refusal text
 * lists: a citation ("210.52", "NEC 210.52") or a "<source> <rule
 * word>" pair ("permit required").
 */
interface WithheldDocumentAssertion {
  subject?: string;
  value: string;
  lineIndex: number;
  sentenceIndex: number;
}

/**
 * Code-section citation: a letter-prefixed section (R311.7) or two
 * or more digits on both sides of the dot (210.52, 1926.451), with
 * optional sub-paragraphs ((g)(1)). A bare decimal needs two digits
 * after the dot, so "10.5 feet" never matches; "$10.50" and
 * "$ 10.50" are excluded by the money guard in
 * `findDocumentCitation`, and a dotted date ("12.15.2026") by the
 * year-component guard there.
 */
const DOCUMENT_CITATION_PATTERN =
  /\b(?:[A-Za-z]\d{1,4}\.\d{1,4}|\d{2,4}\.\d{2,4})(?:\([a-z0-9]+\))*/gi;

const DOCUMENT_RULE_WORD_PATTERN =
  /\b(requires?|required|must|shall|prohibited|prohibits?|minimum|maximum)\b/i;

const DOCUMENT_SOURCE_PATTERN =
  /\b(code|standard|permit|guide|ordinance|citation|regulation|nec|osha)\b/i;

/** Source words that may name a citation ("NEC 210.52"). */
const DOCUMENT_CITATION_SOURCE_WORDS = new Set([
  "nec",
  "osha",
  "code",
  "section",
  "standard",
  "ordinance",
  "regulation",
  "guide",
  "permit",
]);

const DOCUMENT_UNIT_AFTER_PATTERN =
  /^\s*(feet|foot|inches|inch|yards|yard|meters|meter|metres|metre|centimeters|centimetres|centimeter|centimetre|millimeters|millimetres|millimeter|millimetre|sq\s*ft|sqft|sf|lb|lbs|gal|hr|day|days|ft|in|yd|cm|mm|lf|m)\b/i;

/**
 * The citation in a sentence, if any — with the source word naming
 * it when one immediately precedes it ("NEC 210.52"). Guards: a
 * match that is part of a money token ($10.50), part of a larger
 * number (1,210.52), followed by a measurement unit (10.50 feet),
 * or part of a dotted date (12.15.2026) is not a citation. An
 * explicitly named citation keeps precedence over the unit guard
 * (see `findAllDocumentCitations`).
 */
function findDocumentCitation(sentence: string): { citation: string; subject?: string } | null {
  return findAllDocumentCitations(sentence)[0] ?? null;
}

/**
 * Every citation in a sentence, under the same guards as
 * `findDocumentCitation` — the citation-pointer exemption needs all
 * of them, not just the first.
 */
function findAllDocumentCitations(sentence: string): Array<{ citation: string; subject?: string }> {
  const found: Array<{ citation: string; subject?: string }> = [];
  // Money spans first: a citation match inside a money token
  // ("$ 10.50" — the space after "$" defeats the "$"-before check
  // below) is a price, not a section.
  MONEY_PATTERN.lastIndex = 0;
  const moneySpans = [...sentence.matchAll(MONEY_PATTERN)].map((moneyMatch) => ({
    start: moneyMatch.index ?? 0,
    end: (moneyMatch.index ?? 0) + moneyMatch[0].length,
  }));
  DOCUMENT_CITATION_PATTERN.lastIndex = 0;
  for (const match of sentence.matchAll(DOCUMENT_CITATION_PATTERN)) {
    const start = match.index ?? 0;
    const end = start + match[0].length;
    if (moneySpans.some((span) => start >= span.start && start < span.end)) continue;
    const before = sentence[start - 1];
    // Money ($10.50), a larger number (1,210.52), and a time
    // (09:00:00.000Z — the ".000" milliseconds are not a section).
    if (before === "$" || before === "," || before === ":" || (before !== undefined && /\d/.test(before))) continue;
    // An explicitly named citation ("NEC 210.52") takes precedence
    // over the unit heuristic: the word after it is a preposition
    // ("in kitchens"), not a measurement. An uncited match keeps
    // the guard, so "10.50 in." is still a measurement, not a
    // section.
    const precedingWord = sentence
      .slice(0, start)
      .match(/([A-Za-z]+)\s*$/);
    const sourceWord = precedingWord?.[1]?.toLowerCase();
    const named =
      sourceWord !== undefined && DOCUMENT_CITATION_SOURCE_WORDS.has(sourceWord);
    if (!named && DOCUMENT_UNIT_AFTER_PATTERN.test(sentence.slice(end))) continue;
    // A dotted run whose later component is a year is a date, not a
    // section ("12.15.2026"): the year must not be the FIRST
    // component — "1926.451" starts with 1926, and that is the OSHA
    // part number, not a year.
    let runStart = start;
    while (runStart > 0 && /[\d.]/.test(sentence[runStart - 1] ?? "")) runStart -= 1;
    let runEnd = end;
    while (runEnd < sentence.length && /[\d.]/.test(sentence[runEnd] ?? "")) runEnd += 1;
    const runComponents = sentence.slice(runStart, runEnd).split(".");
    if (runComponents.slice(1).some((component) => /^(?:19|20)\d\d$/.test(component))) continue;
    found.push({
      citation: match[0],
      ...(named ? { subject: sourceWord } : {}),
    });
  }
  return found;
}

/** Whether a citation names an admitted fact subject: the named
 *  "OSHA 1926.451(g)(1)" matches that subject, and a bare section
 *  number matches a subject ending in it — but only when the
 *  citation names no authority. When an authority is named, the
 *  authority must match: "NEC 1926.451(g)(1)" must not match the
 *  OSHA subject by section number alone (CodeRabbit round 3: the
 *  bare-section fallback let a differently-named citation pass the
 *  pointer check). */
function citationSupportedByFactSubjects(
  citation: { citation: string; subject?: string },
  factSubjects: Map<string, string>,
): boolean {
  const named = citation.subject
    ? normalizeText(`${citation.subject} ${citation.citation}`)
    : null;
  const bare = normalizeText(citation.citation);
  for (const key of factSubjects.keys()) {
    if (named !== null) {
      if (key === named) return true;
    } else if (key === bare || key.endsWith(` ${bare}`)) {
      return true;
    }
  }
  return false;
}

/** Attribution scaffolding around an exact quote: a leading
 *  preposition or reporting verb, an article, or a conjunction.
 *  Any other leftover word after the phrase and its subject are
 *  stripped is an added condition the evidence does not establish. */
const FACT_PHRASE_SCAFFOLDING = new Set([
  "per", "in", "under", "according", "to", "see", "as", "from", "via",
  "the", "a", "an", "says", "states", "notes", "reads", "and", "or",
]);

/**
 * Whether a sentence asserts nothing beyond an admitted phrase:
 * the sentence is the phrase plus its subject attribution and
 * terminal punctuation, nothing more. The phrase, the subject
 * name, and attribution scaffolding are stripped; any remaining
 * word is an added condition ("for roofing in Terre Haute"), so
 * the sentence is not grounded by the phrase alone — the phrase
 * match must not verify a condition the evidence never states. A
 * multi-sentence quotation is covered by the span branch in
 * `sentenceGroundedByFactClaim`, not by this check.
 */
function sentenceCoveredByFactPhrase(sentence: string, phrase: string, subjectKey: string): boolean {
  if (!phraseOccurs(sentence, phrase)) return false;
  const withoutPhrase = sentence.replace(phrasePattern(phrase), " ");
  const subjectPattern = new RegExp(`(?<!\\w)${escapeRegExp(subjectKey)}(?!\\w)`, "g");
  const remainder = withoutPhrase
    .replace(subjectPattern, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(/\s+/)
    .filter((word) => word.length > 0);
  return remainder.every((word) => FACT_PHRASE_SCAFFOLDING.has(word));
}

/** Whether a sentence names a money amount ("$500.00"). The
 *  shared money pattern is global, so the scan restarts it. */
function sentenceHasMoney(sentence: string): boolean {
  MONEY_PATTERN.lastIndex = 0;
  return MONEY_PATTERN.test(sentence);
}

/** Rule language + document-source mention in one sentence, if any. */
function findDocumentRuleAssertion(sentence: string): { sourceMention: string; ruleWord: string } | null {
  const rule = sentence.match(DOCUMENT_RULE_WORD_PATTERN);
  const source = sentence.match(DOCUMENT_SOURCE_PATTERN);
  if (!rule || !source) return null;
  return { sourceMention: source[0].toLowerCase(), ruleWord: rule[0].toLowerCase() };
}

/**
 * Whether a sentence is already grounded by an admitted fact claim
 * (any evidence kind — the named-fact scan owns grounded facts, the
 * document scan only fires on ungrounded ones). Grounded means the
 * line binds to a claim (subject + phrase both on the line, with the
 * phrase matched on its actual edges, the same matcher the
 * named-fact scan uses) and the sentence either repeats the phrase
 * (a restatement), is covered by the admitted phrase's matched span
 * on the line (a multi-sentence quotation split by the sentence
 * scan — each sentence is inside the span, or starts with the
 * subject mention that precedes the span and ends inside it), or
 * is a citation-pointer: it names the subject but asserts no rule
 * of its own, and every citation it points to is supported by an
 * admitted claim. A pointer that also names an unsupported section
 * is not exempt — the unsupported citation is the assertion. A
 * sentence that names the subject and pairs rule language with a
 * document source asserts something new on the same line and is
 * NOT grounded by the claim — the document scan withholds it
 * unless it binds to an admitted claim of its own.
 * A sentence that merely overlaps a matched span but extends past
 * it asserts more than the admitted phrase and is NOT covered.
 */
function sentenceGroundedByFactClaim(
  sentence: string,
  line: string,
  factPhrases: Array<{ phrase: string; subjectKey: string; claim: AthenaClaim }>,
  factSubjects: Map<string, string>,
  sentenceSpan: { start: number; end: number } | null = null,
  matchedFactSpans: Array<{ start: number; end: number; subjectKey: string }> = []
): boolean {
  for (const entry of factPhrases) {
    const subjectName = factSubjects.get(entry.subjectKey);
    if (!subjectName) continue;
    const subjectKey = normalizeText(subjectName);
    if (!line.includes(subjectKey) || !phraseOccurs(line, entry.phrase)) continue;
    // The sentence is grounded by the phrase only when it asserts
    // nothing beyond it: a phrase that merely occurs in the
    // sentence must not verify an added condition ("for roofing in
    // Terre Haute") the evidence never states.
    if (sentenceCoveredByFactPhrase(sentence, entry.phrase, subjectKey)) return true;
    if (sentenceSpan !== null) {
      for (const span of matchedFactSpans) {
        if (span.subjectKey !== entry.subjectKey) continue;
        if (sentenceSpan.start >= span.start && sentenceSpan.end <= span.end) return true;
        // The sentence starts with the subject mention that the
        // claim renders before its phrase ("Permit Guide — ...")
        // and ends inside the admitted span: the sentence is the
        // first sentence of the covered quotation, not a new
        // assertion.
        if (
          sentenceSpan.start < span.start &&
          sentenceSpan.end > span.start &&
          sentenceSpan.end <= span.end
        ) {
          const prefix = line
            .slice(sentenceSpan.start, span.start)
            .trim()
            .replace(/\s*—\s*$/, "");
          if (prefix === span.subjectKey) return true;
        }
      }
    }
    // A citation-pointer names the subject and asserts no rule of
    // its own — but only when every citation it points to is
    // supported. "See OSHA 1926.451(g)(1) and NEC 210.52." names
    // the admitted OSHA section and an unsupported NEC section:
    // exempting the whole pointer would let the NEC citation
    // through unverified.
    if (sentence.includes(subjectKey) && !findDocumentRuleAssertion(sentence)) {
      const citations = findAllDocumentCitations(sentence);
      if (citations.every((citation) => citationSupportedByFactSubjects(citation, factSubjects))) {
        return true;
      }
    }
  }
  return false;
}

/** Rebuilds the draft with withheld sentences removed. */
function pruneWithheldSentences(
  draftLines: string[],
  withheld: Array<{ lineIndex: number; sentenceIndex: number }>
): string {
  const byLine = new Map<number, Set<number>>();
  for (const item of withheld) {
    const set = byLine.get(item.lineIndex) ?? new Set<number>();
    set.add(item.sentenceIndex);
    byLine.set(item.lineIndex, set);
  }
  return draftLines
    .map((line, lineIndex) => {
      const remove = byLine.get(lineIndex);
      if (!remove || remove.size === 0) return line;
      return splitSentences(line)
        .filter((_, sentenceIndex) => !remove.has(sentenceIndex))
        .join(" ");
    })
    .join("\n");
}

// --- Refusal text ("say what is missing", §5.2 step 3) --------------------

function buildRefusalText(
  invented: InventedAssertion[],
  conflictingGroups: Array<{ subjectName: string; claims: AthenaClaim[] }>,
  customerBlocked: MatchedAssertion[],
  destination: TruthProtocolDestination,
  withheldDocuments: WithheldDocumentAssertion[] = []
): string {
  const lines: string[] = [
    "I couldn't verify that draft against your Costbook or reference data, so I'm leaving the unsupported values out.",
  ];
  if (invented.length > 0) {
    lines.push("", "What I couldn't verify:");
    for (const item of invented) {
      const subject = item.subject ? `${item.subject} — ` : "";
      lines.push(`- ${subject}${item.value} (no matching record)`);
    }
  }
  if (conflictingGroups.length > 0) {
    lines.push("", "Two sources disagree, so I can't pick a price:");
    for (const group of conflictingGroups) {
      for (const claim of group.claims) {
        lines.push(`- ${claimSourceLabel(claim)}: ${claim.value}`);
      }
    }
    lines.push("", "Please confirm which price to use.");
  }
  if (customerBlocked.length > 0) {
    lines.push(
      "",
      destination === "customer-estimate"
        ? "What can't go to a customer without review:"
        : "What can't go out as written:"
    );
    for (const item of customerBlocked) {
      lines.push(`- ${qualifierFor(item.claim, item.effectiveState)}`);
    }
    lines.push(
      "",
      "Unverified values never go into a customer-facing estimate without review. Confirm the value first, or have it reviewed."
    );
  }
  if (invented.length > 0) {
    lines.push("", "If you can confirm the price, share it and I'll use it.");
  }
  // AIE-011: withheld document assertions are listed as unverified
  // with a labeled reference pointer — never a URL (the pure verifier
  // has no canonical URL for an assertion with no admitted source).
  // The renderer may deep-link "References" to the References view.
  if (withheldDocuments.length > 0) {
    lines.push("", "What I couldn't verify as a document rule (withheld as unverified):");
    for (const item of withheldDocuments) {
      const subject = item.subject ? `${item.subject} — ` : "";
      lines.push(`- ${subject}${item.value} (unverified — no admitted document source; see References)`);
    }
  }
  return lines.join("\n");
}

// --- The gate --------------------------------------------------------------

export function verifyDraftClaims(
  draftText: string,
  claims: AthenaClaim[],
  options: VerifyDraftClaimsOptions = {}
): TruthProtocolResult {
  const destination = options.destination ?? "contractor-chat";
  const now = options.now ?? new Date();
  const effectiveStates = rederiveEffectiveStates(claims, now);

  // Amount subjects: admitted amount claims only — an `unknown` claim can
  // never validate an assertion (§4: it is the instruction to say what is
  // missing, not a claim at all).
  const amountSubjectIndex = createSubjectIndex();
  // Subject + cents index; each entry keeps the claim's unit so the
  // lookup can compare it against the unit the draft asserts (§5.2).
  const amountClaimsBySubjectAndCents = new Map<string, Array<{ claim: AthenaClaim; unit: string; field: string }>>();
  for (const claim of claims) {
    if (claim.kind !== "amount") continue;
    if (claim.state === "unknown") continue;
    const parsed = parseAmountClaimValue(claim.value);
    if (!parsed) continue;
    const key = normalizeText(parsed.subjectName);
    const subject = registerSubject(amountSubjectIndex, parsed.subjectName, claim);
    // Subject aliases (DES-4 leg-2): the same subject under its other
    // rendered names — "estimate" for "Estimate v1". An alias never
    // shadows another subject's canonical name, and an alias shared
    // by several subjects (every estimate version's "estimate") is
    // ambiguous and binds to none of them.
    for (const alias of claim.subjectAliases ?? []) {
      registerSubjectAlias(amountSubjectIndex, subject, alias);
    }
    const centsKey = `${key}|${parsed.cents}`;
    const entries = amountClaimsBySubjectAndCents.get(centsKey) ?? [];
    entries.push({ claim, unit: parsed.unit, field: claim.field });
    amountClaimsBySubjectAndCents.set(centsKey, entries);
  }

  const measurementClaims = claims.filter((claim) => claim.kind === "measurement" && claim.state !== "unknown");
  const statusClaims = claims.filter((claim) => claim.kind === "status" && claim.state !== "unknown");

  // Date subjects: admitted subject-bound date claims only. A bare-ISO
  // date claim (a date the contractor stated in their message) matches
  // by value alone and is indexed separately — it needs no subject.
  const dateSubjectIndex = createSubjectIndex();
  const dateClaimsBySubjectAndDate = new Map<string, AthenaClaim[]>();
  const bareDateClaims = new Map<string, AthenaClaim[]>();
  for (const claim of claims) {
    if (claim.kind !== "date") continue;
    if (claim.state === "unknown") continue;
    const parsed = parseDateClaimValue(claim.value);
    if (!parsed) continue;
    if (parsed.subjectName === null) {
      const entries = bareDateClaims.get(parsed.isoDate) ?? [];
      entries.push(claim);
      bareDateClaims.set(parsed.isoDate, entries);
      continue;
    }
    const key = normalizeText(parsed.subjectName);
    const subject = registerSubject(dateSubjectIndex, parsed.subjectName, claim);
    // Subject aliases (DES-4 leg-2): a job number or title alone
    // binds the job's date claim, not only "number + title" together.
    // A title shared by several jobs is ambiguous and binds to none.
    for (const alias of claim.subjectAliases ?? []) {
      registerSubjectAlias(dateSubjectIndex, subject, alias);
    }
    const dateKey = `${key}|${parsed.isoDate}`;
    const entries = dateClaimsBySubjectAndDate.get(dateKey) ?? [];
    entries.push(claim);
    dateClaimsBySubjectAndDate.set(dateKey, entries);
  }

  // Named facts: the phrases are drawn from the admitted fact claims —
  // there is no closed vocabulary for arbitrary facts, so with no fact
  // claim admitted the kind is unscanned. Phrases sort longest first so
  // a shorter phrase never double-counts inside a longer one.
  const factPhrases: Array<{ phrase: string; subjectKey: string; claim: AthenaClaim }> = [];
  const factSubjects = new Map<string, string>();
  for (const claim of claims) {
    if (claim.kind !== "fact") continue;
    if (claim.state === "unknown") continue;
    const parsed = parseFactClaimValue(claim.value);
    if (!parsed) continue;
    const subjectKey = normalizeText(parsed.subjectName);
    factSubjects.set(subjectKey, parsed.subjectName);
    factPhrases.push({ phrase: normalizeText(parsed.phrase), subjectKey, claim });
  }
  factPhrases.sort((a, b) => b.phrase.length - a.phrase.length);

  const matched: MatchedAssertion[] = [];
  const invented: InventedAssertion[] = [];
  const totals: TotalAssertion[] = [];
  const downgraded: Array<{ claimId: string; qualifier: string }> = [];
  // AIE-011: document assertions withheld from the rendered text.
  // Kept separate from `invented` on purpose: they downgrade the
  // draft in contractor-chat instead of refusing it outright.
  const withheldDocuments: WithheldDocumentAssertion[] = [];

  const draftLines = draftText.split("\n");
  for (let lineIndex = 0; lineIndex < draftLines.length; lineIndex++) {
    const rawLine = draftLines[lineIndex];
    const line = normalizeText(rawLine);

    // Amounts: scanned per sentence, not per line — a price binds only
    // to a subject named in its own sentence, so a later sentence naming
    // a different subject never reuses an earlier sentence's admitted
    // subject (CodeRabbit round 2: "Copper Pipe costs $8.25 per ft. PVC
    // Pipe costs $8.25 per ft." must refuse the PVC price). A subject
    // and a value on the same sentence do not establish the field by
    // themselves — the binding is positional, and a token whose subject
    // has no claim at those cents is invented, not re-bound to another
    // subject's claim. Every occurrence of a subject name is tracked, so
    // a price after a repeated subject binds to that later occurrence.
    // A token matches only a claim with that subject + the same cents +
    // the same unit when the draft asserts one (§5.2) + the same field
    // when the draft asserts one (a per-unit price asserts `unitCost`,
    // a bare price in a total context asserts `totalPrice`).
    const rawSentences = splitSentences(rawLine);
    // Sentence index for a line offset, for the line-scanned kinds
    // (fact/measurement/status) whose invented assertions record
    // where they sit so degrade can withhold their sentence.
    const sentenceIndexAt = (offset: number): number => {
      let searchFrom = 0;
      for (let index = 0; index < rawSentences.length; index++) {
        const normalized = normalizeText(rawSentences[index]);
        if (!normalized) continue;
        const start = line.indexOf(normalized, searchFrom);
        if (start < 0) continue;
        if (offset < start + normalized.length) return index;
        searchFrom = start + normalized.length;
      }
      return rawSentences.length - 1;
    };
    // Every sentence index a line span [start, end) intersects — a
    // fact phrase quoted across sentences covers each of them, so
    // withholding (or delivering) it is all-or-nothing per sentence.
    const sentenceIndicesForSpan = (start: number, end: number): number[] => {
      const indices: number[] = [];
      let searchFrom = 0;
      for (let index = 0; index < rawSentences.length; index++) {
        const normalized = normalizeText(rawSentences[index]);
        if (!normalized) continue;
        const sentenceStart = line.indexOf(normalized, searchFrom);
        if (sentenceStart < 0) continue;
        const sentenceEnd = sentenceStart + normalized.length;
        if (sentenceStart < end && sentenceEnd > start) indices.push(index);
        searchFrom = sentenceEnd;
      }
      return indices.length > 0 ? indices : [sentenceIndexAt(start)];
    };
    for (let sentenceIndex = 0; sentenceIndex < rawSentences.length; sentenceIndex++) {
      const sentence = normalizeText(rawSentences[sentenceIndex]);
      const sentenceSubjects = collectSubjectOccurrences(sentence, amountSubjectIndex);
      let previousTokenEnd = 0;
      MONEY_PATTERN.lastIndex = 0;
      for (const moneyMatch of sentence.matchAll(MONEY_PATTERN)) {
        const token = moneyMatch[0];
        const tokenIndex = moneyMatch.index ?? 0;
        const tokenPreviousEnd = previousTokenEnd;
        previousTokenEnd = tokenIndex + token.length;
        const cents = parseMoneyCents(token);
        let bound = pickBoundSubject(sentenceSubjects, tokenIndex);
        if (!bound) {
          // Sole-subject binding (DES-4 leg-2): when exactly one
          // amount subject is admitted and it is a scoped-record
          // claim (carries subject aliases — the selected estimate),
          // a genuinely subjectless continuation sentence ("It came
          // to …", "Cost is …") binds to it, but only when the
          // cents match its claim below; a mismatched price stays
          // invented. A sentence naming its own unmatched subject
          // never binds, however well the cents match. Catalog
          // subjects keep strict same-sentence binding: a price
          // asserted about a different named material never
          // validates against the one admitted material.
          const allSubjects = [...new Set(amountSubjectIndex.byKey.values())];
          const distinctSubjects = allSubjects.filter((subject) =>
            subject.claims.some((claim) => (claim.subjectAliases ?? []).length > 0)
          );
          if (
            allSubjects.length === 1 &&
            distinctSubjects.length === 1 &&
            isSubjectlessContinuation(sentence) &&
            !sentenceNamesUnadmittedIdentifier(sentence, [
              amountSubjectIndex,
              dateSubjectIndex,
            ]) &&
            parseUnitAfterMoney(sentence.slice(tokenIndex + token.length)) === "" &&
            (amountClaimsBySubjectAndCents.get(`${distinctSubjects[0].canonicalKey}|${cents}`) ?? []).length > 0
          ) {
            bound = {
              name: distinctSubjects[0].name,
              key: distinctSubjects[0].canonicalKey,
              matchedKey: distinctSubjects[0].canonicalKey,
              // The synthetic subject sits at the sentence start, not
              // at the token: the field label between them ("The
              // total is …", "The cost is …") is the assertion's own
              // wording and must still signal its field, or the cost
              // figure verifies as the total.
              index: 0,
              length: 0,
            };
          }
        }
        if (!bound) {
          // An explicit per-unit price must require an amount claim —
          // the total exception covers subject-less totals, not unit
          // prices (CodeRabbit round 2: "Total cost: PVC Pipe is $9.99
          // per ft." must refuse with no claims).
          const assertedUnit = parseUnitAfterMoney(sentence.slice(tokenIndex + token.length));
          if (assertedUnit !== "") {
            invented.push({ kind: "amount", value: token, lineIndex, sentenceIndex });
          } else if (TOTAL_WORD_PATTERN.test(sentence)) {
            totals.push({ kind: "total", value: formatMoneyCents(cents), line: sentence });
          } else {
            invented.push({ kind: "amount", value: token, lineIndex, sentenceIndex });
          }
          continue;
        }
        if (bound.key === null || occurrenceNamesUnadmittedSubject(sentence, bound)) {
          // An ambiguous shared alias, or a named version/identifier
          // that was not admitted: unsupported, never rebound to the
          // admitted record it resembles — and the total exception
          // does not rescue it.
          invented.push({ kind: "amount", subject: bound.name, value: token, lineIndex, sentenceIndex });
          continue;
        }
        const candidates = amountClaimsBySubjectAndCents.get(`${bound.key}|${cents}`) ?? [];
        const assertedUnit = parseUnitAfterMoney(sentence.slice(tokenIndex + token.length));
        // The asserted field, from the token's local label: a
        // per-unit price asserts `unitCost`; a bare price next to a
        // total word asserts `totalPrice`; a bare price next to a
        // cost word asserts `subtotalCost`; no field signal asserts
        // no field and matches either (CodeRabbit round 2: "Copper
        // Pipe total: $8.25" must not validate against a `unitCost`
        // claim; PR #1388 review: "total is $1,500.00, cost is
        // $1,100.00" — the cost token must not inherit "total").
        const assertedFields =
          assertedUnit !== ""
            ? ["unitCost"]
            : assertedAmountFields(sentence, bound.index, tokenIndex, token.length, tokenPreviousEnd);
        const unitCompatible = candidates.filter(
          (entry) => entry.unit === "" || assertedUnit === "" || entry.unit === assertedUnit
        );
        const claim = (
          assertedFields === null
            ? unitCompatible[0]
            : assertedFields
                .map((field) => unitCompatible.find((entry) => entry.field === field))
                .find((entry) => entry !== undefined)
        )?.claim;
        if (!claim) {
          invented.push({ kind: "amount", subject: bound.name, value: token, lineIndex, sentenceIndex });
          continue;
        }
        const nextSubject = sentenceSubjects
          .filter((subject) => subject.index > bound.index)
          .sort((a, b) => a.index - b.index)[0];
        matched.push({
          kind: "amount",
          claim,
          effectiveState: effectiveStates.get(claim.id) ?? { state: claim.state, reason: claim.reason },
          line: sentence,
          lineIndex,
          sentenceIndices: [sentenceIndex],
          span: {
            start: Math.min(bound.index, tokenIndex),
            end: nextSubject ? nextSubject.index : sentence.length,
          },
        });
      }
    }

    // Dates: scanned per sentence, bound like amounts — a date token
    // binds to the nearest admitted date subject in its sentence
    // (nearest preceding, else nearest following). A bare-ISO date claim
    // (a date the contractor stated) matches by value alone, with no
    // subject needed. A token with no matching claim is an invented date.
    for (let sentenceIndex = 0; sentenceIndex < rawSentences.length; sentenceIndex++) {
      const sentence = normalizeText(rawSentences[sentenceIndex]);
      const sentenceDateSubjects = collectSubjectOccurrences(sentence, dateSubjectIndex);
      for (const token of findDateTokens(sentence)) {
        const bare = bareDateClaims.get(token.iso);
        if (bare && bare.length > 0) {
          const claim = bare[0];
          matched.push({
            kind: "date",
            claim,
            effectiveState: effectiveStates.get(claim.id) ?? { state: claim.state, reason: claim.reason },
            line: sentence,
            lineIndex,
            sentenceIndices: [sentenceIndex],
            span: { start: 0, end: sentence.length },
          });
          continue;
        }
        let bound = pickBoundSubject(sentenceDateSubjects, token.index);
        if (!bound) {
          // Sole-subject binding (DES-4 leg-2): exactly one admitted
          // date subject, a scoped-record claim (carries subject
          // aliases — the selected job), binds a genuinely
          // subjectless continuation sentence ("It started …"),
          // only on exact value match below. A sentence naming its
          // own unmatched subject ("JOB-999 starts on …") never
          // binds, however well the date matches; any second date
          // subject keeps strict binding.
          const allSubjects = [...new Set(dateSubjectIndex.byKey.values())];
          const distinctSubjects = allSubjects.filter((subject) =>
            subject.claims.some((claim) => (claim.subjectAliases ?? []).length > 0)
          );
          if (
            allSubjects.length === 1 &&
            distinctSubjects.length === 1 &&
            isSubjectlessDateContinuation(sentence) &&
            !sentenceNamesUnadmittedIdentifier(sentence, [
              amountSubjectIndex,
              dateSubjectIndex,
            ]) &&
            (dateClaimsBySubjectAndDate.get(`${distinctSubjects[0].canonicalKey}|${token.iso}`) ?? []).length > 0
          ) {
            bound = {
              name: distinctSubjects[0].name,
              key: distinctSubjects[0].canonicalKey,
              matchedKey: distinctSubjects[0].canonicalKey,
              // Sentence start, not the token — the field verb
              // between them ("It ends …") must still signal its
              // field, or the scheduled start verifies as the end.
              index: 0,
              length: 0,
            };
          }
        }
        if (!bound) {
          invented.push({ kind: "date", value: token.iso, lineIndex, sentenceIndex });
          continue;
        }
        if (bound.key === null || occurrenceNamesUnadmittedSubject(sentence, bound)) {
          invented.push({ kind: "date", subject: bound.name, value: token.iso, lineIndex, sentenceIndex });
          continue;
        }
        const candidates = dateClaimsBySubjectAndDate.get(`${bound.key}|${token.iso}`) ?? [];
        // The asserted field, from the assertion's own region (bound
        // subject through the token): "starts" asserts `scheduledStart`,
        // "ends" asserts `scheduledEnd`; a date with no field signal
        // asserts no field and matches either.
        const fieldRegion = sentence.slice(
          Math.min(bound.index, token.index),
          Math.max(token.index + token.length, bound.index + bound.length)
        );
        const assertedField = assertedDateField(fieldRegion);
        const claim = candidates.find(
          (candidate) => assertedField === null || candidate.field === assertedField
        );
        if (!claim) {
          invented.push({ kind: "date", subject: bound.name, value: token.iso, lineIndex, sentenceIndex });
          continue;
        }
        const nextSubject = sentenceDateSubjects
          .filter((subject) => subject.index > bound.index)
          .sort((a, b) => a.index - b.index)[0];
        matched.push({
          kind: "date",
          claim,
          effectiveState: effectiveStates.get(claim.id) ?? { state: claim.state, reason: claim.reason },
          line: sentence,
          lineIndex,
          sentenceIndices: [sentenceIndex],
          span: {
            start: Math.min(bound.index, token.index),
            end: nextSubject ? nextSubject.index : sentence.length,
          },
        });
      }
    }

    // Named facts: scanned only when fact claims are admitted — the
    // phrases come from the claims themselves, so with none admitted
    // there is nothing to scan for. A phrase on a line must appear
    // together with its subject's rendered name (§5.2): a phrase with
    // no subject on the line, or with a different admitted subject, is
    // invented. Phrases match as complete phrases, longest first, and a
    // recognized longer phrase is never rescanned as a shorter one.
    // Every occurrence is checked — the same phrase about a second
    // subject on the same line is a second assertion, not a repeat.
    // Each occurrence binds to the claim for the source it is
    // attributed to: the nearest admitted subject name on the line
    // (nearest preceding, else nearest following — the same rule
    // amounts and dates already use), and that claim's state decides
    // the occurrence. A stale occurrence refuses the customer
    // estimate whatever the claim order — the first matching claim
    // never binds an occurrence attributed to another source.
    // Matched spans are kept for the measurement scan below — a
    // measurement token fully inside an admitted phrase's span is
    // part of the quoted rule text, not a standalone assertion —
    // and for the document scan further below: a sentence covered
    // by an admitted phrase's span is grounded even when the
    // sentence scan split the quotation across sentences. This scan
    // runs before the measurement scan on purpose (CodeRabbit
    // round 5, #1280): the quotation spans must be bound before
    // measurement tokens are checked, or a measurement inside an
    // exact quotation is recorded as invented first.
    const matchedFactSpans: Array<{ start: number; end: number; subjectKey: string }> = [];
    if (factPhrases.length > 0) {
      // All admitted subject-name occurrences on the line, for the
      // nearest-subject attribution below.
      const lineSubjects: Array<{ name: string; key: string; index: number }> = [];
      for (const [key, name] of factSubjects) {
        let fromIndex = 0;
        for (;;) {
          const index = line.indexOf(key, fromIndex);
          if (index < 0) break;
          lineSubjects.push({ name, key, index });
          fromIndex = index + key.length;
        }
      }
      // One occurrence per distinct phrase per span: the same phrase
      // admitted under two subjects is collected once, then
      // attributed — it is not one occurrence per claim.
      const distinctPhrases = [...new Set(factPhrases.map((entry) => entry.phrase))];
      const occurrences: Array<{ start: number; end: number; phrase: string }> = [];
      for (const phrase of distinctPhrases) {
        const pattern = phrasePattern(phrase);
        for (const factMatch of line.matchAll(pattern)) {
          const start = factMatch.index ?? 0;
          occurrences.push({ start, end: start + factMatch[0].length, phrase });
        }
      }
      // In line order, longest first at the same start, so a shorter
      // phrase never double-counts inside a longer one.
      occurrences.sort((a, b) => a.start - b.start || b.end - a.end);
      const consumedSpans: Array<{ start: number; end: number }> = [];
      for (const { start, end, phrase } of occurrences) {
        // Only an occurrence fully contained in an earlier
        // matched span repeats the same text and stays skipped.
        // A partly overlapping occurrence extends past the span
        // and still gets its own claim-state decision — a stale
        // phrase that runs past a current one must be evaluated,
        // not silently consumed by it.
        if (consumedSpans.some((span) => start >= span.start && end <= span.end)) continue;
        consumedSpans.push({ start, end });
        // Attribute the occurrence to the nearest admitted subject
        // name on the line (nearest preceding, else nearest
        // following). The first matching claim in scan order must
        // never bind an occurrence attributed to another source:
        // a stale County quotation passes when City is listed
        // first and fresh, and vice versa.
        const preceding = lineSubjects
          .filter((subject) => subject.index <= start)
          .sort((a, b) => b.index - a.index)[0];
        const following = lineSubjects
          .filter((subject) => subject.index > start)
          .sort((a, b) => a.index - b.index)[0];
        const bound = preceding ?? following;
        if (!bound) {
          invented.push({ kind: "fact", value: phrase, lineIndex, sentenceIndex: sentenceIndexAt(start), sentenceIndices: sentenceIndicesForSpan(start, end) });
          continue;
        }
        const claim = factPhrases.find(
          (candidate) => candidate.phrase === phrase && candidate.subjectKey === bound.key,
        )?.claim;
        if (!claim) {
          // The occurrence is attributed to a subject with no
          // admitted claim for this phrase — the phrase is
          // asserted about a different admitted subject.
          invented.push({ kind: "fact", subject: bound.name, value: phrase, lineIndex, sentenceIndex: sentenceIndexAt(start), sentenceIndices: sentenceIndicesForSpan(start, end) });
          continue;
        }
        matchedFactSpans.push({ start, end, subjectKey: bound.key });
        matched.push({
          kind: "fact",
          claim,
          effectiveState: effectiveStates.get(claim.id) ?? { state: claim.state, reason: claim.reason },
          line,
          lineIndex,
          sentenceIndices: sentenceIndicesForSpan(start, end),
          span: { start: 0, end: line.length },
        });
      }
    }

    // Measurements: scanned only when measurement claims exist. A token
    // that matches an admitted measurement claim (normalized value
    // equality) is grounded; any other measurement token is invented.
    // Dimensions inside an admitted catalog subject name on the line
    // (e.g. `2 inch` in `2 Inch PVC Pipe`) are grounded by the amount
    // claim — they are not standalone measurement assertions. The same
    // holds for a measurement token fully inside an exact
    // admitted-document quotation span (bound by the named-fact scan,
    // which runs before this scan): it is part of the quoted rule
    // text, not a standalone measurement assertion.
    if (measurementClaims.length > 0) {
      // Subject occurrences on the whole line, so dimensions inside an
      // admitted catalog subject name (e.g. `2 inch` in `2 Inch PVC
      // Pipe`) are grounded by the amount claim, not scanned as
      // standalone measurement assertions.
      const presentSubjects: Array<{ name: string; key: string; index: number }> = [];
      for (const [key, subject] of amountSubjectIndex.byKey) {
        let fromIndex = 0;
        for (;;) {
          const index = line.indexOf(key, fromIndex);
          if (index < 0) break;
          presentSubjects.push({ name: subject.name, key, index });
          fromIndex = index + key.length;
        }
      }
      const subjectSpans = presentSubjects.map((subject) => ({
        start: subject.index,
        end: subject.index + subject.key.length,
      }));
      MEASUREMENT_PATTERN.lastIndex = 0;
      for (const match of line.matchAll(MEASUREMENT_PATTERN)) {
        const matchStart = match.index ?? 0;
        const matchEnd = matchStart + match[0].length;
        if (subjectSpans.some((span) => matchStart < span.end && matchEnd > span.start)) continue;
        // Exact admitted-document quotations, bound by the named-fact
        // scan above: a measurement token fully inside a matched
        // phrase span is part of the quoted rule text, not a
        // standalone measurement assertion (CodeRabbit round 5,
        // #1280: "10 feet" inside an exact OSHA quotation must not
        // refuse the draft). Full containment, not mere overlap — a
        // token straddling the quotation's edge is still asserted
        // outside the quote and is checked like any other token.
        if (matchedFactSpans.some((span) => matchStart >= span.start && matchEnd <= span.end)) continue;
        const canonical = canonicalMeasurement(match[1], match[2], match[3]);
        const claim = measurementClaims.find(
          (candidate) => normalizeText(candidate.value) === canonical
        );
        if (!claim) {
          invented.push({ kind: "measurement", value: match[0], lineIndex, sentenceIndex: sentenceIndexAt(matchStart) });
          continue;
        }
        matched.push({
          kind: "measurement",
          claim,
          effectiveState: effectiveStates.get(claim.id) ?? { state: claim.state, reason: claim.reason },
          line,
          lineIndex,
          sentenceIndices: [sentenceIndexAt(matchStart)],
          span: { start: 0, end: line.length },
        });
      }
    }

    // Statuses: scanned only when status claims exist. A canonical status
    // phrase on a line naming a status subject must match an admitted
    // status claim value, or it is invented. Phrases match as complete
    // tokens only, longest first, and a recognized longer phrase is
    // never rescanned as a shorter one — so `completed` is not refused
    // as `complete`, and `unpaid` never validates as `paid`.
    if (statusClaims.length > 0 && STATUS_SUBJECT_PATTERN.test(line)) {
      const consumedSpans: Array<{ start: number; end: number }> = [];
      const phrasesByLength = [...STATUS_PHRASES].sort((a, b) => b.length - a.length);
      for (const phrase of phrasesByLength) {
        const pattern = new RegExp(`\\b${escapeRegExp(phrase)}\\b`, "g");
        for (const statusMatch of line.matchAll(pattern)) {
          const start = statusMatch.index ?? 0;
          const end = start + statusMatch[0].length;
          if (consumedSpans.some((span) => start < span.end && end > span.start)) continue;
          consumedSpans.push({ start, end });
          const claim = statusClaims.find(
            (candidate) => normalizeText(candidate.value) === phrase
          );
          if (!claim) {
            invented.push({ kind: "status", value: phrase, lineIndex, sentenceIndex: sentenceIndexAt(start) });
            continue;
          }
          matched.push({
            kind: "status",
            claim,
            effectiveState: effectiveStates.get(claim.id) ?? { state: claim.state, reason: claim.reason },
            line,
            lineIndex,
            sentenceIndices: [sentenceIndexAt(start)],
            span: { start: 0, end: line.length },
          });
          break;
        }
      }
    }

    // Document assertions (AIE-011 §5): signal-based, and the only
    // scan that fires with zero admitted fact claims. A triggered
    // sentence must bind to an admitted document fact claim — same
    // source subject + same phrase, exact-match-first — or it is
    // withheld, never invented: it never enters the `invented` array
    // that forces whole-draft refusal. A sentence already grounded by
    // any admitted fact claim is left alone, as is the sentence the
    // named-fact scan just marked invented — that sentence is pruned
    // or refused on its own. Every other sentence on the line is
    // still document-checked: skipping the whole line would deliver
    // an unsupported document sentence retained after the invented
    // fact's sentence is pruned (PR #1388 review).
    {
      const factInventedSentences = new Set(
        invented
          .filter((item) => item.kind === "fact" && item.lineIndex === lineIndex)
          .flatMap((item) => item.sentenceIndices ?? [item.sentenceIndex])
      );
      const sentences = splitSentences(rawLine);
      // Each sentence's span on the normalized line, in order, so
      // grounding can tell whether a sentence is covered by an
      // admitted phrase's matched span (a multi-sentence
      // quotation) rather than merely overlapping it.
      let searchFrom = 0;
      const sentenceSpans = sentences.map((rawSentence) => {
        const normalized = normalizeText(rawSentence);
        if (!normalized) return null;
        const start = line.indexOf(normalized, searchFrom);
        if (start < 0) return null;
        const span = { start, end: start + normalized.length };
        searchFrom = span.end;
        return span;
      });
      sentences.forEach((rawSentence, sentenceIndex) => {
        const sentence = normalizeText(rawSentence);
        if (!sentence) return;
        if (factInventedSentences.has(sentenceIndex)) return;
        if (
          sentenceGroundedByFactClaim(
            sentence,
            line,
            factPhrases,
            factSubjects,
            sentenceSpans[sentenceIndex] ?? null,
            matchedFactSpans
          )
        )
          return;
        const citation = findDocumentCitation(sentence);
        // A structured allowance label ("Allowance: Permit fee
        // (maximum budget) — $500.00") is a reviewed amount line,
        // not a document assertion: its amount check is the
        // amount scan's job, and "permit" / "maximum" in the
        // label must not trip the document scan. The exemption
        // needs the structured amount, not just the prefix: a
        // bare "Allowance:" line with no amount ("Allowance: The
        // building code requires a roofing permit.") is an
        // unsupported requirement, not a reviewed label, so it
        // still goes through the document scan.
        const isAllowanceLabel =
          sentence.startsWith("allowance:") && sentenceHasMoney(sentence);
        const rule = citation || isAllowanceLabel ? null : findDocumentRuleAssertion(sentence);
        if (!citation && !rule) return;
        if (citation) {
          // A citation-pointer naming an admitted section and an
          // unsupported one withholds on the unsupported citation:
          // the admitted section is not the problem. A sentence
          // that asserts a rule under a citation withholds on its
          // own citation, as before.
          const target =
            findDocumentRuleAssertion(sentence) === null
              ? findAllDocumentCitations(sentence).find(
                  (candidate) => !citationSupportedByFactSubjects(candidate, factSubjects),
                ) ?? citation
              : citation;
          withheldDocuments.push({
            ...(target.subject !== undefined ? { subject: target.subject } : {}),
            value: target.citation,
            lineIndex,
            sentenceIndex,
          });
        } else if (rule) {
          withheldDocuments.push({
            value: `${rule.sourceMention} ${rule.ruleWord}`,
            lineIndex,
            sentenceIndex,
          });
        }
      });
    }
  }

  // Apply the decision table. Conflicting and invented assertions refuse;
  // a customer-facing draft refuses unverified and stale values outright
  // (D1/D2); contractor chat downgrades them with the qualifier appended.
  // Owner-stated claims are the one exception to the customer-estimate
  // refuse row: the review gate (§5) — checklist complete AND variance
  // $0 — is what makes them customer-sendable, labelled. Without it
  // they refuse like any other unverified amount. Reviewed catalog
  // claims are the second exception (send-path design §5/§8): the
  // DES-10-F2 checklist complete is what makes an unverified/stale
  // catalog amount customer-sendable, labelled with its claim reason.
  // Drift cannot pass through it — the send-claims builder admits a
  // catalog claim only for a line amount that still equals its catalog
  // row's current price.
  const ownerStatedGateSatisfied =
    destination === "customer-estimate" &&
    (options.ownerStatedGate?.reviewComplete ?? false) &&
    (options.ownerStatedGate?.varianceZero ?? false);
  const reviewedGateSatisfied =
    destination === "customer-estimate" && (options.reviewedGate?.reviewComplete ?? false);
  const conflictingMatched = matched.filter((item) => item.effectiveState.state === "conflicting");
  const customerBlocked = matched.filter(
    (item) =>
      destination === "customer-estimate" &&
      (item.effectiveState.state === "unverified" || item.effectiveState.state === "stale") &&
      !isUserSupplied(item.claim) &&
      !(isOwnerStated(item.claim) && ownerStatedGateSatisfied) &&
      !(isCatalogEvidence(item.claim) && reviewedGateSatisfied)
  );
  const unknownMatched = matched.filter((item) => item.effectiveState.state === "unknown");

  // A total in a customer-facing draft is only as strong as its inputs
  // (§4.3): it passes when at least one amount assertion matched and
  // every matched amount passes on its own — verified, owner-stated
  // under its review gate, or catalog under the reviewed gate. The
  // stated-total derived-total rule (§5) is the all-owner-stated case
  // of this per-input rule: a total whose every matched amount is
  // owner-stated passes when the review gate is satisfied — every line
  // amount admitted, variance $0, review complete.
  const amountMatched = matched.filter((item) => item.kind === "amount");
  const amountPasses = (item: (typeof matched)[number]): boolean =>
    item.effectiveState.state === "verified" ||
    (isOwnerStated(item.claim) && ownerStatedGateSatisfied) ||
    (isCatalogEvidence(item.claim) && reviewedGateSatisfied);
  const totalRefused =
    destination === "customer-estimate" &&
    totals.length > 0 &&
    !(amountMatched.length > 0 && amountMatched.every(amountPasses));

  const hardRefusal =
    conflictingMatched.length > 0 ||
    unknownMatched.length > 0 ||
    customerBlocked.length > 0 ||
    totalRefused ||
    // AIE-011: in customer-estimate a withheld document assertion
    // refuses the draft — the assertion never appears without review.
    // In contractor-chat it downgrades instead (handled below), so
    // it never enters `hardRefusal` there.
    (destination === "customer-estimate" && withheldDocuments.length > 0);
  // Degrade, don't discard (DES-4 leg-2 follow-up): in contractor
  // chat, invented assertions withhold their sentences and the rest
  // of the draft is delivered, labelled — the document-assertion
  // precedent applied to every kind. Refusal remains when nothing
  // admitted survives withholding, in customer-estimate (D2), and
  // whenever a hard refusal stands (conflict/unknown need the
  // contractor's decision, not a prune).
  const degradedInvented =
    destination === "contractor-chat" && invented.length > 0 && !hardRefusal ? invented : [];
  // Every sentence a withheld assertion covers — a fact phrase
  // spanning two sentences withholds both, not just the first.
  const withheldSentences = [
    ...withheldDocuments,
    ...degradedInvented.flatMap((item) =>
      (item.sentenceIndices ?? [item.sentenceIndex]).map((sentenceIndex) => ({
        lineIndex: item.lineIndex,
        sentenceIndex,
      }))
    ),
  ];
  const retainedAfterWithholding =
    withheldSentences.length > 0
      ? pruneWithheldSentences(draftLines, withheldSentences)
      : draftText;
  const canDegrade = degradedInvented.length > 0 && retainedAfterWithholding.trim().length > 0;
  const hasRefusal = hardRefusal || (invented.length > 0 && !canDegrade);
  const refusalCode: TruthProtocolRefusalCode | null = hasRefusal
    ? conflictingMatched.length > 0
      ? "truth_protocol_conflict_refusal"
      : "truth_protocol_refusal"
    : null;
  // Sentences pruning removes from the delivered text. A matched
  // assertion occupying one was checked but not delivered: it stays
  // in the audit ledger, marked `delivered: false`, and the
  // delivered-evidence counts exclude it. A refused draft delivers
  // none of its assertions.
  const prunedSentenceKeys = new Set(
    withheldSentences.map((item) => `${item.lineIndex}:${item.sentenceIndex}`)
  );

  const ledger: TruthProtocolLedgerEntry = {
    verdict: hasRefusal ? "refused" : "passed",
    destination,
    admittedClaimIds: claims.map((claim) => claim.id),
    admittedClaimStates: claims.map((claim) => {
      const effective = effectiveStates.get(claim.id) ?? { state: claim.state, reason: claim.reason };
      return { claimId: claim.id, state: claim.state, effectiveState: effective.state };
    }),
    asserted: matched.map((item) => ({
      claimId: item.claim.id,
      state: item.claim.state,
      effectiveState: item.effectiveState.state,
      field: item.claim.field,
      value: item.claim.value,
      evidenceSourceIds: item.claim.evidence.map((source) => source.sourceId),
      delivered:
        !hasRefusal &&
        !item.sentenceIndices.some((sentenceIndex) =>
          prunedSentenceKeys.has(`${item.lineIndex}:${sentenceIndex}`)
        ),
    })),
    refused: [
      ...invented.map((item) => ({
        ...(item.subject !== undefined ? { subject: item.subject } : {}),
        value: item.value,
        reason: "no matching claim",
      })),
      // A conflicting assertion is refused, but it was still asserted
      // against a claim — the ledger keeps both the match and the
      // refusal decision (CodeRabbit round 2).
      ...conflictingMatched.map((item) => ({
        value: item.claim.value,
        reason: "conflicting claims disagree on this value",
      })),
      ...unknownMatched.map((item) => ({
        value: item.claim.value,
        // The effective reason names the cause — "no evidence source
        // attached" for a sourceless claim (Slice 4 coverage), the
        // claim's own reason otherwise.
        reason: item.effectiveState.reason ?? "no evidence admitted",
      })),
      ...customerBlocked.map((item) => ({
        value: item.claim.value,
        reason: `unverified ${item.kind} in a customer-facing draft`,
      })),
    ],
    downgraded: [],
    ...(withheldDocuments.length > 0
      ? {
          withheldDocuments: withheldDocuments.map((item) => ({
            ...(item.subject !== undefined ? { subject: item.subject } : {}),
            value: item.value,
          })),
        }
      : {}),
    ...(canDegrade
      ? {
          withheldAssertions: degradedInvented.map((item) => ({
            ...(item.subject !== undefined ? { subject: item.subject } : {}),
            value: item.value,
          })),
        }
      : {}),
    refusalCode,
    checkedAt: now.toISOString(),
  };

  if (hasRefusal) {
    // Conflicting groups: every claim sharing subjectId + kind + field
    // with a conflicting assertion, so both values are presented.
    const conflictingGroups: Array<{ subjectName: string; claims: AthenaClaim[] }> = [];
    const seenGroups = new Set<string>();
    for (const item of conflictingMatched) {
      const groupKey = `${item.claim.subjectId}|${item.claim.kind}|${item.claim.field}`;
      if (seenGroups.has(groupKey)) continue;
      seenGroups.add(groupKey);
      const group = claims.filter(
        (claim) =>
          claim.subjectId === item.claim.subjectId &&
          claim.kind === item.claim.kind &&
          claim.field === item.claim.field
      );
      const parsed = parseAmountClaimValue(item.claim.value);
      conflictingGroups.push({
        subjectName: parsed?.subjectName ?? item.claim.value,
        claims: group,
      });
    }
    // A refused total is recorded as a refused parsed token.
    if (totalRefused) {
      for (const total of totals) {
        ledger.refused.push({ value: total.value, reason: "total with no verified inputs" });
      }
    }
    return {
      verdict: "refused",
      text: buildRefusalText(invented, conflictingGroups, customerBlocked, destination, withheldDocuments),
      warnings: [
        {
          code: refusalCode as string,
          message:
            conflictingMatched.length > 0
              ? "Athena couldn't verify that draft: two sources disagree, so no value was asserted."
              : "Athena couldn't verify that draft against your records, so the unsupported values were left out.",
        },
      ],
      ledger,
      refusalCode,
    };
  }

  // Downgrades (contractor chat only — the customer destination refuses
  // these states above, so nothing reaches this branch there). A value
  // already carrying its qualifier on the same line passes untouched; a
  // user-supplied claim repeated plainly passes — the contractor's own
  // words need no qualifier.
  // The retained text is computed first: a qualifier that lives in
  // a sentence pruning removes ("This rule is stale, and a roofing
  // permit is required.") must not suppress the downgrade note —
  // the rendered text would otherwise carry the rule with no stale
  // label at all. Whole-line assertions (facts, measurements,
  // statuses) are checked against their retained line; sentence-
  // bound ones (amounts, dates) against their own sentence, which
  // counts only when that sentence survives in the retained text.
  const retainedText = retainedAfterWithholding;
  const retainedLines = retainedText.split("\n").map((line) => normalizeText(line));
  const downgradeNotes: string[] = [];
  const seenDowngrades = new Set<string>();
  for (const item of matched) {
    const action = decisionFor(item.effectiveState.state, destination);
    if (action !== "downgrade") continue;
    if (isUserSupplied(item.claim)) continue;
    const lineBound =
      item.kind === "fact" || item.kind === "measurement" || item.kind === "status";
    let checkLine: string;
    let checkSpan: { start: number; end: number };
    if (lineBound) {
      checkLine = retainedLines[item.lineIndex] ?? "";
      checkSpan = qualifierSpanFor(checkLine, item, matched);
    } else {
      const retainedLine = retainedLines[item.lineIndex] ?? "";
      checkLine = retainedLine.includes(item.line) ? item.line : "";
      checkSpan = item.span;
    }
    if (lineHasQualifier(checkLine, item.effectiveState, checkSpan)) continue;
    if (seenDowngrades.has(item.claim.id)) continue;
    seenDowngrades.add(item.claim.id);
    const qualifier = qualifierFor(item.claim, item.effectiveState);
    downgraded.push({ claimId: item.claim.id, qualifier });
    downgradeNotes.push(`Note: ${qualifier}.`);
  }

  if (downgraded.length > 0 || withheldDocuments.length > 0 || canDegrade) {
    ledger.verdict = "downgraded";
    ledger.downgraded = downgraded;
    // AIE-011: withheld document assertions are listed as unverified
    // with the labeled reference pointer, and their sentences are
    // removed from the rendered text. The pointer names the
    // References view — no URL is invented for an assertion with no
    // admitted source.
    const documentLabel = (item: WithheldDocumentAssertion): string =>
      `${item.subject ? `${item.subject} — ` : ""}${item.value}`;
    const documentNotes = withheldDocuments.map(
      (item) => `Note: withheld as unverified — ${documentLabel(item)} (no admitted document source; see References).`
    );
    // DES-4 leg-2 degrade: withheld invented assertions are listed
    // the same way — the value is named, never silently dropped,
    // and its sentence never reaches the contractor.
    const assertionLabel = (item: InventedAssertion): string =>
      // A withheld fact phrase is unsupported rule text — naming it
      // in the note would deliver the very assertion being withheld.
      // Other kinds name the parsed value token, as refusal text does.
      item.kind === "fact"
        ? `${item.subject ? `${item.subject} — ` : ""}an unsupported rule assertion`
        : `${item.subject ? `${item.subject} — ` : ""}${item.value}`;
    const withheldNotes = canDegrade
      ? degradedInvented.map(
          (item) => `Note: withheld as unverified — ${assertionLabel(item)} (no matching record).`
        )
      : [];
    const warnings: AthenaWarning[] = [
      ...downgraded.map((entry) => {
        const item = matched.find((candidate) => candidate.claim.id === entry.claimId);
        const state = item?.effectiveState.state ?? "unverified";
        return {
          code: state === "stale" ? "truth_protocol_stale_claim" : "truth_protocol_unverified_claim",
          message: entry.qualifier,
        };
      }),
      ...withheldDocuments.map((item) => ({
        code: "truth_protocol_document_withheld",
        message: `Withheld as unverified — ${documentLabel(item)} (no admitted document source; see References).`,
      })),
      ...(canDegrade
        ? degradedInvented.map((item) => ({
            code: "truth_protocol_unverified_withheld",
            message: `Withheld as unverified — ${assertionLabel(item)} (no matching record).`,
          }))
        : []),
    ];
    const text = retainedText;
    const notes = [...downgradeNotes, ...documentNotes, ...withheldNotes];
    return {
      verdict: "downgraded",
      text: notes.length > 0 ? `${text}\n\n${notes.join("\n")}` : text,
      warnings,
      ledger,
      refusalCode: null,
    };
  }

  // Passes, labelled (§5): owner-stated amounts that reached a
  // customer-facing draft only through the review gate still carry the
  // contractor-stated label — the warning names it, and the asserted
  // claims in the ledger carry the `owner-stated` evidence kind the
  // renderer labels from. Reviewed catalog amounts carry the same
  // treatment under their own gate: the warning counts them, and each
  // claim's own reason is the label the renderer shows. A passed
  // verdict with neither carries no warning.
  const ownerStatedPassed =
    destination === "customer-estimate" && ownerStatedGateSatisfied
      ? matched.filter((item) => isOwnerStated(item.claim))
      : [];
  const reviewedPassed =
    destination === "customer-estimate" && reviewedGateSatisfied
      ? matched.filter((item) => isCatalogEvidence(item.claim) && item.effectiveState.state !== "verified")
      : [];
  const warnings: AthenaWarning[] = [
    ...(ownerStatedPassed.length > 0
      ? [
          {
            code: "truth_protocol_owner_stated_label",
            message: `${OWNER_STATED_LABEL}: ${ownerStatedPassed.length} owner-stated ${ownerStatedPassed.length === 1 ? "amount" : "amounts"} admitted after review (checklist complete, variance $0).`,
          },
        ]
      : []),
    ...(reviewedPassed.length > 0
      ? [
          {
            code: "truth_protocol_reviewed_label",
            message: `${reviewedPassed.length} catalog ${reviewedPassed.length === 1 ? "amount" : "amounts"} admitted after review (checklist complete) — each labelled in the proposal with its claim reason.`,
          },
        ]
      : []),
  ];
  return { verdict: "passed", text: draftText, warnings, ledger, refusalCode: null };
}
