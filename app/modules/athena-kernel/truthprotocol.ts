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
// Supported assertion forms (exact-match-first; anything else is unscanned
// in Slice 3 and the gap is stated, not hidden):
//   - Amounts: `$` money tokens. A token binds to the nearest admitted
//     subject name in its sentence (nearest preceding, else nearest
//     following) — a later sentence naming a different subject never
//     reuses an earlier sentence's admitted subject; it matches only a
//     claim with that subject + the same cents + the same unit when the
//     draft asserts one (equivalent units match
//     through the shared synonyms, §5.2) + the same field when the draft
//     asserts one (a per-unit price asserts `unitCost`, a bare price in
//     a total context asserts `totalPrice`). A token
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
//     no qualifier.
//   - Statuses: canonical lifecycle status phrases, checked only when at
//     least one status claim is admitted. A phrase with no matching
//     admitted status claim is invented.
//   - Dates and named facts: NOT scanned in Slice 3. A draft inventing a
//     date passes this gate — that is AIE-005's scope (fuzzy/structural
//     matching, gated on measured precision from the AIE-031 benchmark).
//     The gate must not be described as covering free-form drafts until
//     then.
import { normalizeUnit } from "./claims";
import type { AthenaClaim, AthenaWarning, ClaimState } from "./types";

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
  }>;
  /** Parsed tokens only — never a draft sentence. */
  refused: Array<{ subject?: string; value: string; reason: string }>;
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

export interface VerifyDraftClaimsOptions {
  destination?: TruthProtocolDestination;
  /** Response time. Defaults to now. Tests pass an explicit clock. */
  now?: Date;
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
  return rawLine.split(/(?<=\.)\s+(?=[A-Z])/);
}

/** A figure on the line that is a computed total, not a priced row. */
const TOTAL_WORD_PATTERN = /\b(total|subtotal|tax|balance due|amount due|grand total)\b/;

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
  claims: AthenaClaim[];
}

/** "Name — $X.XX per UNIT": the canonical amount-claim value form. The
 * unit is normalized through the shared synonyms (§5.2: the unit must
 * match when the claim carries one; `LF` and `ft` are the same unit).
 * "" when the claim carries no unit (e.g. a derived total). */
function parseAmountClaimValue(value: string): { subjectName: string; cents: number; unit: string } | null {
  const parts = value.split(" — ");
  if (parts.length < 2) return null;
  const subjectName = parts[0].trim();
  const money = parts[1].match(/\$\s?[\d,]+(?:\.\d{1,2})?/);
  if (!subjectName || !money) return null;
  const afterMoney = parts[1].slice((money.index ?? 0) + money[0].length);
  return {
    subjectName,
    cents: parseMoneyCents(money[0]),
    unit: parseUnitAfterMoney(afterMoney),
  };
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

interface MatchedAssertion {
  kind: "amount" | "measurement" | "status";
  claim: AthenaClaim;
  effectiveState: EffectiveState;
  /** The line the assertion was found on (normalized), for qualifier checks. */
  line: string;
  /**
   * Character span within `line` this assertion occupies, for qualifier
   * checks: from its bound subject to the next subject mention on the
   * line, so a qualifier labels only the assertion it belongs to
   * (CodeRabbit round 2: two prices on one line, only the first labelled).
   * Measurements and statuses span the whole line.
   */
  span: { start: number; end: number };
}

interface InventedAssertion {
  kind: "amount" | "measurement" | "status";
  subject?: string;
  value: string;
}

interface TotalAssertion {
  kind: "total";
  value: string;
  line: string;
}

function isUserSupplied(claim: AthenaClaim): boolean {
  return claim.evidence.some((source) => source.kind === "user-supplied");
}

function evidenceKindLabel(kind: AthenaClaim["evidence"][number]["kind"]): string {
  switch (kind) {
    case "org-record":
      return "your Costbook";
    case "knowledge-reference":
      return "reference data";
    case "reviewed-registry":
      return "reviewed reference";
    case "org-memory":
      return "saved preference";
    case "user-supplied":
      return "your message";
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

// --- Refusal text ("say what is missing", §5.2 step 3) --------------------

function buildRefusalText(
  invented: InventedAssertion[],
  conflictingGroups: Array<{ subjectName: string; claims: AthenaClaim[] }>,
  customerBlocked: MatchedAssertion[],
  destination: TruthProtocolDestination
): string {
  const lines: string[] = [
    "I couldn't verify that draft against your Costbook or reference data, so I'm leaving the unsupported numbers out.",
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
      "Unverified prices never go into a customer-facing estimate without review. Confirm the price first, or have it reviewed."
    );
  }
  if (invented.length > 0) {
    lines.push("", "If you can confirm the price, share it and I'll use it.");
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
  const amountSubjects = new Map<string, AmountSubject>();
  // Subject + cents index; each entry keeps the claim's unit so the
  // lookup can compare it against the unit the draft asserts (§5.2).
  const amountClaimsBySubjectAndCents = new Map<string, Array<{ claim: AthenaClaim; unit: string; field: string }>>();
  for (const claim of claims) {
    if (claim.kind !== "amount") continue;
    if (claim.state === "unknown") continue;
    const parsed = parseAmountClaimValue(claim.value);
    if (!parsed) continue;
    const key = normalizeText(parsed.subjectName);
    const subject = amountSubjects.get(key) ?? { name: parsed.subjectName, claims: [] };
    subject.claims.push(claim);
    amountSubjects.set(key, subject);
    const centsKey = `${key}|${parsed.cents}`;
    const entries = amountClaimsBySubjectAndCents.get(centsKey) ?? [];
    entries.push({ claim, unit: parsed.unit, field: claim.field });
    amountClaimsBySubjectAndCents.set(centsKey, entries);
  }

  const measurementClaims = claims.filter((claim) => claim.kind === "measurement" && claim.state !== "unknown");
  const statusClaims = claims.filter((claim) => claim.kind === "status" && claim.state !== "unknown");

  const matched: MatchedAssertion[] = [];
  const invented: InventedAssertion[] = [];
  const totals: TotalAssertion[] = [];
  const downgraded: Array<{ claimId: string; qualifier: string }> = [];

  const draftLines = draftText.split("\n");
  for (const rawLine of draftLines) {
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
    for (const rawSentence of splitSentences(rawLine)) {
      const sentence = normalizeText(rawSentence);
      const sentenceSubjects: Array<{ name: string; key: string; index: number }> = [];
      for (const [key, subject] of amountSubjects) {
        let fromIndex = 0;
        for (;;) {
          const index = sentence.indexOf(key, fromIndex);
          if (index < 0) break;
          sentenceSubjects.push({ name: subject.name, key, index });
          fromIndex = index + key.length;
        }
      }
      MONEY_PATTERN.lastIndex = 0;
      for (const moneyMatch of sentence.matchAll(MONEY_PATTERN)) {
        const token = moneyMatch[0];
        const tokenIndex = moneyMatch.index ?? 0;
        const cents = parseMoneyCents(token);
        const preceding = sentenceSubjects
          .filter((subject) => subject.index <= tokenIndex)
          .sort((a, b) => b.index - a.index)[0];
        const following = sentenceSubjects
          .filter((subject) => subject.index > tokenIndex)
          .sort((a, b) => a.index - b.index)[0];
        const bound = preceding ?? following;
        if (!bound) {
          // An explicit per-unit price must require an amount claim —
          // the total exception covers subject-less totals, not unit
          // prices (CodeRabbit round 2: "Total cost: PVC Pipe is $9.99
          // per ft." must refuse with no claims).
          const assertedUnit = parseUnitAfterMoney(sentence.slice(tokenIndex + token.length));
          if (assertedUnit !== "") {
            invented.push({ kind: "amount", value: token });
          } else if (TOTAL_WORD_PATTERN.test(sentence)) {
            totals.push({ kind: "total", value: formatMoneyCents(cents), line: sentence });
          } else {
            invented.push({ kind: "amount", value: token });
          }
          continue;
        }
        const candidates = amountClaimsBySubjectAndCents.get(`${bound.key}|${cents}`) ?? [];
        const assertedUnit = parseUnitAfterMoney(sentence.slice(tokenIndex + token.length));
        // The asserted field, from the assertion's own region (bound
        // subject through the token): a per-unit price asserts
        // `unitCost`; a bare price next to a total word asserts
        // `totalPrice`; a bare price with no field signal asserts no
        // field and matches either (CodeRabbit round 2: "Copper Pipe
        // total: $8.25" must not validate against a `unitCost` claim).
        const fieldRegion = sentence.slice(
          Math.min(bound.index, tokenIndex),
          Math.max(tokenIndex + token.length, bound.index + bound.key.length)
        );
        const assertedField =
          assertedUnit !== "" ? "unitCost" : TOTAL_WORD_PATTERN.test(fieldRegion) ? "totalPrice" : null;
        const claim = candidates.find(
          (entry) =>
            (entry.unit === "" || assertedUnit === "" || entry.unit === assertedUnit) &&
            (assertedField === null || entry.field === assertedField)
        )?.claim;
        if (!claim) {
          invented.push({ kind: "amount", subject: bound.name, value: token });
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
          span: {
            start: Math.min(bound.index, tokenIndex),
            end: nextSubject ? nextSubject.index : sentence.length,
          },
        });
      }
    }

    // Measurements: scanned only when measurement claims exist. A token
    // that matches an admitted measurement claim (normalized value
    // equality) is grounded; any other measurement token is invented.
    // Dimensions inside an admitted catalog subject name on the line
    // (e.g. `2 inch` in `2 Inch PVC Pipe`) are grounded by the amount
    // claim — they are not standalone measurement assertions.
    if (measurementClaims.length > 0) {
      // Subject occurrences on the whole line, so dimensions inside an
      // admitted catalog subject name (e.g. `2 inch` in `2 Inch PVC
      // Pipe`) are grounded by the amount claim, not scanned as
      // standalone measurement assertions.
      const presentSubjects: Array<{ name: string; key: string; index: number }> = [];
      for (const [key, subject] of amountSubjects) {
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
        const canonical = canonicalMeasurement(match[1], match[2], match[3]);
        const claim = measurementClaims.find(
          (candidate) => normalizeText(candidate.value) === canonical
        );
        if (!claim) {
          invented.push({ kind: "measurement", value: match[0] });
          continue;
        }
        matched.push({
          kind: "measurement",
          claim,
          effectiveState: effectiveStates.get(claim.id) ?? { state: claim.state, reason: claim.reason },
          line,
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
            invented.push({ kind: "status", value: phrase });
            continue;
          }
          matched.push({
            kind: "status",
            claim,
            effectiveState: effectiveStates.get(claim.id) ?? { state: claim.state, reason: claim.reason },
            line,
            span: { start: 0, end: line.length },
          });
          break;
        }
      }
    }
  }

  // Apply the decision table. Conflicting and invented assertions refuse;
  // a customer-facing draft refuses unverified and stale amounts outright
  // (D1/D2); contractor chat downgrades them with the qualifier appended.
  const conflictingMatched = matched.filter((item) => item.effectiveState.state === "conflicting");
  const customerBlocked = matched.filter(
    (item) =>
      destination === "customer-estimate" &&
      (item.effectiveState.state === "unverified" || item.effectiveState.state === "stale") &&
      !isUserSupplied(item.claim)
  );
  const unknownMatched = matched.filter((item) => item.effectiveState.state === "unknown");

  // A total in a customer-facing draft is only as strong as its inputs
  // (§4.3): it passes when at least one amount assertion matched and
  // every matched amount assertion is verified; otherwise it is refused
  // with the draft (no verified inputs to derive from, or an unverified
  // input already refuses the draft).
  const amountMatched = matched.filter((item) => item.kind === "amount");
  const totalRefused =
    destination === "customer-estimate" &&
    totals.length > 0 &&
    !(
      amountMatched.length > 0 &&
      amountMatched.every((item) => item.effectiveState.state === "verified")
    );

  const hasRefusal =
    invented.length > 0 ||
    conflictingMatched.length > 0 ||
    unknownMatched.length > 0 ||
    customerBlocked.length > 0 ||
    totalRefused;
  const refusalCode: TruthProtocolRefusalCode | null = hasRefusal
    ? conflictingMatched.length > 0
      ? "truth_protocol_conflict_refusal"
      : "truth_protocol_refusal"
    : null;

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
        reason: `unverified amount in a customer-facing draft`,
      })),
    ],
    downgraded: [],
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
      text: buildRefusalText(invented, conflictingGroups, customerBlocked, destination),
      warnings: [
        {
          code: refusalCode as string,
          message:
            conflictingMatched.length > 0
              ? "Athena couldn't verify that draft: two sources disagree on a price, so no price was asserted."
              : "Athena couldn't verify that draft against your records, so the unsupported numbers were left out.",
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
  const downgradeNotes: string[] = [];
  const seenDowngrades = new Set<string>();
  for (const item of matched) {
    const action = decisionFor(item.effectiveState.state, destination);
    if (action !== "downgrade") continue;
    if (isUserSupplied(item.claim)) continue;
    if (lineHasQualifier(item.line, item.effectiveState, item.span)) continue;
    if (seenDowngrades.has(item.claim.id)) continue;
    seenDowngrades.add(item.claim.id);
    const qualifier = qualifierFor(item.claim, item.effectiveState);
    downgraded.push({ claimId: item.claim.id, qualifier });
    downgradeNotes.push(`Note: ${qualifier}.`);
  }

  if (downgraded.length > 0) {
    ledger.verdict = "downgraded";
    ledger.downgraded = downgraded;
    const warnings: AthenaWarning[] = downgraded.map((entry) => {
      const item = matched.find((candidate) => candidate.claim.id === entry.claimId);
      const state = item?.effectiveState.state ?? "unverified";
      return {
        code: state === "stale" ? "truth_protocol_stale_claim" : "truth_protocol_unverified_claim",
        message: entry.qualifier,
      };
    });
    return {
      verdict: "downgraded",
      text: `${draftText}\n\n${downgradeNotes.join("\n")}`,
      warnings,
      ledger,
      refusalCode: null,
    };
  }

  return { verdict: "passed", text: draftText, warnings: [], ledger, refusalCode: null };
}
