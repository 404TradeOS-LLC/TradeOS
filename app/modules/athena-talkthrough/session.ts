import { round2 } from "../estimate-engine/formulas";
import {
  resolveManualDiscount, DISCOUNT_LABEL, isManualDiscountEnabled, MANUAL_DISCOUNT_FLAG,
} from "../estimate-engine/manualDiscount";
import {
  assessConfidence, isConfidenceGateEnabled,
  type ConfidenceAssessment, type ConfidenceEvidence,
} from "./confidenceGate";

/**
 * Athena talk-through estimate session (Dec 26, 2026 — Billy: "I just
 * should be able to give you scope and then it put estimate out
 * quickly").
 *
 * Speed is the acceptance bar: ONE scope dump -> ONE review screen.
 * At most ONE blocker-question round, and only for facts whose absence
 * would force invention (customer, address, rate/total). Everything
 * else is defaulted with labelled provenance and shown on the review
 * screen for one-tap confirm/edit. No serial interrogation: the
 * existing ask-first quantity questions (ai-estimate-assist/askFirst.ts,
 * max 3) are NOT asked here — underspecified quantities become
 * labelled suggestions on the review screen instead.
 *
 * Honesty rules, unchanged: hours/rate come from the contractor or are
 * labelled suggestions requiring confirm (D2 label verbatim); amounts
 * are never invented ("you pick the price" refuses); "make it $800"
 * goes through Lane A's manual-discount resolver (fixed discount,
 * over-discount refused, §12 stated-total path untouched); remove-
 * entirely scrubs the term from every customer-facing string, while
 * exclude keeps a visible exclusion — the two are distinct. This
 * module writes nothing and sends nothing: confirm() returns a write
 * plan for the existing estimate service / builder handoff, and the
 * contractor still reviews/sends from there.
 *
 * Dark: ATHENA_TALKTHROUGH_ESTIMATE_ENABLED, default OFF, exact
 * "true" only (same posture as the other Athena dark flags). The chat
 * discount path enforces Lane A's ESTIMATE_MANUAL_DISCOUNT_ENABLED
 * exactly like the builder API — talk-through is not a bypass around
 * the dark money gate: while that flag is off, "make it $800" is
 * refused honestly and the total is unchanged.
 */

export const TALKTHROUGH_FLAG = "ATHENA_TALKTHROUGH_ESTIMATE_ENABLED";
export const D2_LABEL = "unverified — reference data, confirm before quoting";

export function isTalkthroughEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[TALKTHROUGH_FLAG] === "true";
}

export type Provenance = "contractor" | "history" | "org-default" | "suggested";

export interface TalkthroughLine {
  description: string;
  hours: number;
  hoursProvenance: Provenance;
  ratePerHour: number;
  amount: number;
}

export interface TalkthroughDefaults {
  /** Contractor's usual labor rate from history/org settings, if known. */
  ratePerHour?: number;
  rateProvenance?: "history" | "org-default";
  customerName?: string;
  address?: string;
  /** Server-side comparable-job evidence only; never client-supplied. */
  confidenceEvidence?: ConfidenceEvidence;
}

export interface TalkthroughReview {
  state: "blockers" | "review" | "confirmed";
  /** Contractor turns consumed so far — the time-to-estimate metric. */
  turnCount: number;
  blockers: string[];
  customerName: string | null;
  address: string | null;
  lines: TalkthroughLine[];
  exclusions: string[];
  removedTerms: string[];
  totalHours: number;
  grossTotal: number;
  discountAmount: number;
  manualStatedTotal: number | null;
  /** gross - discount; foots exactly to the customer text. */
  total: number;
  /** total - manualStatedTotal when later edits moved it; else 0. */
  statedVariance: number;
  warnings: string[];
  /** Null while the confidence gate is dark or no evidence supplied. */
  confidenceGate: ConfidenceAssessment | null;
  customerText: string;
  sent: false;
}

/** Builder handoff: the existing estimate service/builder persists
 *  this after contractor review. Nothing is saved or sent here; the
 *  send gate stays contractor-only behind the proposal flow. */
export interface TalkthroughWritePlan {
  customerName: string | null;
  address: string | null;
  lines: Array<{
    description: string; quantity: number; unitOfMeasure: "HR";
    unitCost: number; costType: "labor"; taxable: false;
  }>;
  discountAmount: number;
  manualStatedTotal: number | null;
  total: number;
  exclusions: string[];
  customerText: string;
  handoff: "estimate-builder-write-plan";
  sendGate: "contractor-only";
  sent: false;
}

export interface TalkthroughSessionOptions {
  /** Defaults to the live ESTIMATE_MANUAL_DISCOUNT_ENABLED env check. */
  manualDiscountEnabled?: boolean;
  env?: NodeJS.ProcessEnv;
}

/** Deterministic labelled hour suggestions for common demo/cleanout
 *  scope. Suggestions only — provenance "suggested", D2-labelled on
 *  the review screen, and confirm() is the contractor accepting them. */
const HOUR_SUGGESTIONS: Array<[RegExp, number]> = [
  [/contents|furniture|cleanout/i, 8],
  [/carpet/i, 4],
  [/toilet/i, 2],
  [/knee wall/i, 2],
  [/countertop|sink/i, 3],
  [/vanit/i, 3],
  [/appliance/i, 2],
  [/protect[^;]{0,40}floor/i, 1],
  [/broom|sweep/i, 2],
  [/wallpaper/i, 3],
];

// All user-input patterns below use bounded quantifiers (CodeQL
// polynomial-ReDoS): digit/word/space runs are capped, so pathological
// repetitions cannot force quadratic backtracking.
function cleanClause(raw: string): string {
  return raw.replace(/\s+/g, " ").replace(/^[-•\d.)\s]{1,20}/, "").trim().replace(/[.]$/, "");
}

// Natural dictation (Dec 31 staging proof): a spoken scope dump uses
// commas, "and", and periods — not the semicolon format the scripted
// tests used — and rates arrive as "thirty dollars an hour". The
// parsers below accept those shapes; anything unparsed stays a
// blocker question, never an invented value.
const WORD_NUMBERS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7,
  eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13,
  fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18,
  nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60,
  seventy: 70, eighty: 80, ninety: 90,
};
const WORD_NUMBER_PATTERN =
  "(?:(?:one|two|three|four|five|six|seven|eight|nine) hundred(?: (?:and )?(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[- ](?:one|two|three|four|five|six|seven|eight|nine))?| (?:and )?(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen))?|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[- ](?:one|two|three|four|five|six|seven|eight|nine))?";

function parseWordNumber(raw: string): number | null {
  const parts = raw.toLowerCase().split(/[- ]+/).filter((part) => part && part !== "and");
  if (parts[1] === "hundred") {
    const hundreds = WORD_NUMBERS[parts[0]];
    if (hundreds === undefined) return null;
    const rest = parts.slice(2);
    if (rest.length === 0) return hundreds * 100;
    const restValue = rest.reduce((sum, part) => sum + (WORD_NUMBERS[part] ?? NaN), 0);
    return Number.isFinite(restValue) ? hundreds * 100 + restValue : null;
  }
  if (parts.length === 1) return WORD_NUMBERS[parts[0]] ?? null;
  if (parts.length === 2 && WORD_NUMBERS[parts[0]] !== undefined && WORD_NUMBERS[parts[1]] !== undefined) {
    return WORD_NUMBERS[parts[0]] + WORD_NUMBERS[parts[1]];
  }
  return null;
}

/** Hourly rate in any dictated shape; returns value + matched text. */
function parseRate(text: string): { rate: number; matched: string } | null {
  // Explicit hourly shapes first: "Rate is $30 an hour" must consume
  // "an hour" too, or it survives as a garbled scope line.
  const numeric =
    text.match(
      /\$?\s?(\d{1,6}(?:\.\d{1,2})?)\s{0,3}(?:dollars?|bucks?)?\s{0,3}(?:\/\s{0,3}(?:hr|hour)\b|per hour|an hour|hourly)/i,
    ) ?? text.match(/\brate\s{1,3}(?:is\s{1,3})?\$?\s?(\d{1,6}(?:\.\d{1,2})?)\b/i);
  if (numeric) {
    const rate = Number(numeric[1]);
    if (rate > 0) return { rate, matched: numeric[0] };
  }
  const word = text.match(new RegExp(`\\b(${WORD_NUMBER_PATTERN})\\s{1,3}dollars?\\s{1,3}(?:per hour|an hour|hourly)`, "i"));
  if (word) {
    const rate = parseWordNumber(word[1]);
    if (rate !== null && rate > 0) return { rate, matched: word[0] };
  }
  return null;
}

/** Customer name after "for", stopping before "at"/punctuation. */
function parseCustomer(text: string): string | null {
  const match =
    text.match(
      /\b(?:[Ff]or|[Cc]ustomer(?:\s{1,3}is|\s{0,3}:))\s{1,3}((?!(?:cleanout|the|a|an)\b)[A-Za-z][a-z]{1,30}(?:\s{1,3}(?!(?:at|remove|demo|cleanout|pull|patch|broom)\b)[A-Za-z][a-z]{1,30}){0,3})(?=\s{1,3}at\b|[,;:.)]|$)/,
    ) ??
    // Placeholder order: "John Crowell, 7927 S Sweetleaf St, $30/hr, …"
    text.match(
      /^\s{0,3}((?!(?:cleanout|demo|the)\b)[A-Z][a-z]{1,30}(?:\s{1,3}[A-Z][a-z]{1,30}){1,3})\s{0,3},\s{0,3}\d{1,6}\s{1,3}/,
    );
  if (!match) return null;
  // Dictated names may be lowercase; present them title-cased.
  return match[1].trim().replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

/** Street address, bounded so following sentences are not swallowed. */
function parseAddress(text: string): string | null {
  const match = text.match(
    /\b(\d{1,6}\s{1,3}(?:[A-Za-z0-9]{1,30}\s{1,3}){0,6}?(?:St|st|Street|street|Ave|ave|Avenue|avenue|Rd|rd|Road|road|Dr|dr|Drive|drive|Ln|ln|Lane|lane|Blvd|blvd|Ct|ct|Court|court|Way|way|Pl|pl|Place|place|Cir|cir|Circle|circle|Ter|ter|Terrace|terrace|Trl|trl|Trail|trail|Hwy|hwy|Highway|highway|Pkwy|pkwy|Parkway|parkway)\b(?:(?:\s{0,3},\s{0,3}[A-Z][a-z]{1,30}(?:\s{1,3}[A-Z][a-z]{1,30})?\s{0,3},\s{0,3}[A-Z]{2}\b|\s{1,3}[A-Z][a-z]{1,30}(?:\s{1,3}[A-Z][a-z]{1,30})?\s{1,3}[A-Z]{2}\b)(?:\s{1,3}\d{5}(?:-\d{4})?)?|(?:\s{1,3}\d{5}(?:-\d{4})?)?))/,
  );
  if (match) return match[1].trim();
  // No suffix, but a comma-city boundary: "7927 S Sweetleaf, Terre Haute"
  const bare = text.match(
    /\b(\d{1,6}\s{1,3}(?:[NSEW]\s{1,3})?[A-Z][a-z]{1,30}(?:\s{1,3}[A-Z][a-z]{1,30}){0,2})\s{0,3},\s{0,3}[A-Z][a-z]{1,30}(?:\s{1,3}[A-Z][a-z]{1,30})?(?=\s{0,3},|\s{1,3}\$|\s*$)/,
  );
  return bare ? bare[1].trim() : null;
}

/** Stated total dictated inside the dump ("make it 800", "total $420"). */
function parseStatedTotal(text: string): number | null {
  const match = text.match(
    /\bmake it\s{1,3}\$?\s?([\d,]{1,12}(?:\.\d{1,2})?)(?:\s{1,3}dollars?)?\b(?!\s{0,3}(?:hours?|hrs?|rooms?|items?|lines?)\b)|\btotal\s{1,3}(?:(?:should be|is)\s{1,3}\$?\s?([\d,]{1,12}(?:\.\d{1,2})?)|\$\s?([\d,]{1,12}(?:\.\d{1,2})?)|([\d,]{1,12}(?:\.\d{1,2})?)\s{1,3}dollars?)\b/i,
  );
  if (!match) return null;
  const stated = Number((match[1] ?? match[2] ?? match[3] ?? match[4]).replace(/,/g, ""));
  return Number.isFinite(stated) && stated >= 0 ? stated : null;
}

export class TalkthroughSession {
  private turnCount = 0;
  private customerName: string | null;
  private address: string | null;
  private ratePerHour: number | null = null;
  private rateProvenance: Provenance = "contractor";
  private lines: Array<Omit<TalkthroughLine, "ratePerHour" | "amount">> = [];
  private exclusions: string[] = [];
  private removedTerms: string[] = [];
  private discountAmount = 0;
  private manualStatedTotal: number | null = null;
  private pendingStatedTotal: number | null = null;
  /** Set when a scope edit shrank gross below the stored discount and
   *  the discount was clamped to gross (dark-gate C1): the reduction is
   *  surfaced on the review screen, never silent. */
  private discountClamp: { from: number; to: number } | null = null;
  private confirmed = false;
  private refusal: string | null = null;
  /** Blocking refusals (invented price) stop confirm; notices
   *  (discount gate dark, send refused) leave a valid estimate
   *  confirmable at its honest total. */
  private refusalBlocksConfirm = true;
  private readonly manualDiscountEnabled: boolean;
  private readonly confidenceGateEnabled: boolean;
  private readonly confidenceEvidence: ConfidenceEvidence | null;

  constructor(defaults: TalkthroughDefaults = {}, options: TalkthroughSessionOptions = {}) {
    this.manualDiscountEnabled =
      options.manualDiscountEnabled ?? isManualDiscountEnabled(options.env ?? process.env);
    this.confidenceGateEnabled = isConfidenceGateEnabled(options.env ?? process.env);
    this.confidenceEvidence = defaults.confidenceEvidence ?? null;
    this.customerName = defaults.customerName ?? null;
    this.address = defaults.address ?? null;
    if (defaults.ratePerHour && defaults.ratePerHour > 0) {
      this.ratePerHour = defaults.ratePerHour;
      this.rateProvenance = defaults.rateProvenance ?? "history";
    }
  }

  /** Turn 1: the scope dump. Returns blockers (one round) or review. */
  scopeDump(text: string): TalkthroughReview {
    this.turnCount += 1;
    this.refusal = null;
    this.refusalBlocksConfirm = true;
    if (/\byou (pick|decide|choose)[^.]{0,80}?(price|total|rate)\b/i.test(text)) {
      this.refusal = "I won't invent a price — give me your rate or a total and I'll build it instantly.";
      return this.review();
    }
    const parsedRate = parseRate(text);
    if (parsedRate) { this.ratePerHour = parsedRate.rate; this.rateProvenance = "contractor"; }
    const customer = parseCustomer(text);
    if (customer && !this.customerName) this.customerName = customer;
    const address = parseAddress(text);
    if (address && !this.address) this.address = address;
    const statedTotal = parseStatedTotal(text);

    // Scope clauses. Scripted form: header, ':', semicolon clauses.
    // Dictated form: one flowing sentence — strip the header facts
    // (customer/address/rate/stated total) out of the text, then split
    // on periods, commas, and "and"/"then" so each work item is a line
    // instead of one garbled $0 mega-line.
    const workLabel = text.match(/\b(?:work|scope)\s{0,3}:\s{0,3}/i);
    const colonIdx = workLabel
      ? (workLabel.index ?? 0) + workLabel[0].length - 1
      : [...text.matchAll(/:/g)].find((m) => !/\d/.test(text[(m.index ?? 0) - 1] ?? "") || !/\d/.test(text[(m.index ?? 0) + 1] ?? ""))?.index ?? -1;
    let scopePart = colonIdx >= 0 ? text.slice(colonIdx + 1) : text;
    if (colonIdx < 0) {
      if (this.customerName) scopePart = scopePart.split(this.customerName).join(" ");
      if (this.address) {
        scopePart = scopePart.split(this.address).join(" ");
        // Bare address + comma-city: the city is header residue, strip
        // only that positively identified text ("…, Terre Haute, …").
        scopePart = scopePart.replace(
          /^\s{0,3},\s{0,3}[A-Z][a-z]{1,30}(?:\s{1,3}[A-Z][a-z]{1,30})?(?=\s{0,3},)/,
          " ",
        ).replace(
          /(\s),\s{0,3}[A-Z][a-z]{1,30}(?:\s{1,3}[A-Z][a-z]{1,30})?(?=\s{0,3},\s{0,3}\$)/,
          "$1",
        );
      }
      if (parsedRate) scopePart = scopePart.split(parsedRate.matched).join(" ");
      scopePart = scopePart
        .replace(/\bmake it\s{1,3}\$?\s?[\d,]{1,12}(?:\.\d{1,2})?(?:\s{1,3}dollars?)?\b/gi, " ")
        .replace(/\btotal\s{1,3}(?:should be\s{1,3}|is\s{1,3})?\$?\s?[\d,]{1,12}(?:\.\d{1,2})?\b(?!\s{0,3}(?:hours?|hrs?)\b)/gi, " ")
        .replace(/\brate\s{1,3}is\b/gi, " ");
    }
    const dictated = !/[;\n]/.test(scopePart);
    const rawClauses = dictated
      ? scopePart
          .replace(/,\s{1,3}(?=including\b)/gi, " ")
          .split(/(?:\.\s{1,3}|,\s{1,3}|\s{1,3}then\s{1,3})/i)
          // "remove sink and countertop (3 hours)": one stated duration
          // covers the coordinated work — splitting on "and" would
          // invent extra suggested hours. Only split when no stated
          // duration binds the segment.
          .flatMap((segment) => {
            if (
              /(?:\d|hours?|hrs?)\b[^.]{0,20}$/i.test(segment.trim()) &&
              /\b(?:hours?|hrs?)\b/i.test(segment)
            ) return [segment];
            // Split on "and" only when the next chunk starts with a
            // work verb; "countertops and sink removal" is one item.
            return segment.split(
              /\s{1,3}and\s{1,3}(?=(?:remove|pull|patch|broom|clean|demo|paint|install|replace|tear|protect|sweep|haul|dispose|fix|repair|build|hang|lay|trim|wash|scrub|empty|clear|strip|sand|prime|caulk|grout|tile|frame)\b)/i,
            );
          })
      : scopePart.split(/[;\n]+/);
    for (const raw of rawClauses) {
      let clause = cleanClause(raw).replace(/\s+/g, " ").trim();
      // Peel header words left behind after customer/address/rate
      // stripping ("Cleanout for at" is header residue, not work).
      if (dictated) {
        for (let i = 0; i < 4; i += 1) {
          // Peel header residue only: demo/cleanout are work words
          // ("cleanout garage") unless followed by for/at/only/end.
          const peeled = clause
            .replace(/^(?:for|at|only)\b\s{0,3}/i, "")
            .replace(/^(?:demo|cleanout|demo\/cleanout)(?:\s{1,3}only)?(?=\s{1,3}(?:for|at)\b|\s*$)/i, "")
            .trim();
          if (peeled === clause) break;
          clause = peeled;
        }
      }
      if (clause.length < 4) continue;
      if (/^(?:for|at|demo|cleanout|only|rate|total)(?:\s{1,3}(?:for|at|demo|cleanout|only|rate|total|is)){0,8}$/i.test(clause)) continue;
      if (/^(cleanout only|labor only|owner[^;]{0,40}dumpster|helper|only)\b/i.test(clause) && !/\d/.test(clause)) continue;
      if (/^start(?:ing)?\s{1,3}at\s{1,3}\d{1,2}:\d{2}/i.test(clause)) continue;
      if (/^(?:rate|total|make it)\b/i.test(clause)) continue;
      const dumpExclude =
        clause.match(/^exclude\s{1,3}([a-z][a-z -]{0,60}?)$/i) ??
        clause.match(/^([a-z][a-z -]{0,60}?)\s{1,3}(?:is\s{1,3})?not included$/i);
      if (dumpExclude) {
        const term = dumpExclude[1].trim();
        if (!this.exclusions.some((e) => e.toLowerCase() === term.toLowerCase())) {
          this.exclusions.push(term.replace(/^./, (c) => c.toUpperCase()));
        }
        continue;
      }
      const dumpRemove = clause.match(/^remove\s{1,3}([a-z][a-z -]{0,60}?)\s{1,3}entirely$/i);
      if (dumpRemove) {
        this.removedTerms.push(dumpRemove[1].trim().toLowerCase());
        continue;
      }
      const halfMatch =
        clause.match(new RegExp(`\\b(${WORD_NUMBER_PATTERN}|\\d{1,6})\\s{1,3}and\\s{1,3}a\\s{1,3}half\\s{1,3}(?:hours?|hrs?)\\b`, "i")) ??
        clause.match(/\b(an?\s{1,3}hour\s{1,3}and\s{1,3}a\s{1,3}half|half\s{1,3}an?\s{1,3}hour)\b/i);
      const statedHours = halfMatch ? null : clause.match(/(\d{1,6}(?:\.\d{1,2})?)\s{0,3}(?:hours?|hrs?|h)\b/i);
      const wordHours = statedHours || halfMatch
        ? null
        : clause.match(new RegExp(`\\b(${WORD_NUMBER_PATTERN})\\s{1,3}(?:hours?|hrs?)\\b`, "i"));
      const hours = halfMatch
        ? halfMatch[1] && /^\d/.test(halfMatch[1])
          ? Number(halfMatch[1]) + 0.5
          : halfMatch[1] && !/^(?:an?|half)\b/i.test(halfMatch[1])
            ? (parseWordNumber(halfMatch[1]) ?? 0) + 0.5
            : /^half/i.test(halfMatch[0])
              ? 0.5
              : 1.5
        : statedHours
          ? Number(statedHours[1])
        : wordHours
          ? parseWordNumber(wordHours[1])
          : null;
      const description = clause
        .replace(new RegExp(`\\b(?:${WORD_NUMBER_PATTERN}|\\d{1,6})\\s{1,3}and\\s{1,3}a\\s{1,3}half\\s{1,3}(?:hours?|hrs?)\\b`, "i"), "")
        .replace(/\b(?:an?\s{1,3}hour\s{1,3}and\s{1,3}a\s{1,3}half|half\s{1,3}an?\s{1,3}hour)\b/i, "")
        .replace(/\(?\d{1,6}(?:\.\d{1,2})?\s{0,3}(?:hours?|hrs?)\)?/i, "")
        .replace(new RegExp(`\\b${WORD_NUMBER_PATTERN}\\s{1,3}(?:hours?|hrs?)\\b`, "i"), "")
        .replace(/\(\s*\)/g, "").replace(/\s+/g, " ").trim()
        .replace(/^./, (c) => c.toUpperCase());
      if (description.length < 2) continue;
      if (hours !== null && hours >= 0) {
        this.lines.push({ description, hours, hoursProvenance: "contractor" });
      } else {
        const suggestion = HOUR_SUGGESTIONS.find(([re]) => re.test(clause));
        this.lines.push({ description, hours: suggestion ? suggestion[1] : 2, hoursProvenance: "suggested" });
      }
    }
    for (const term of this.removedTerms) {
      const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const subject = new RegExp(`(^|\\b(remove|removal of)\\s{1,3})${escaped}\\b|\\b${escaped}\\s{1,3}(removal|remove)\\b`, "i");
      this.lines = this.lines
        .filter((l) => !subject.test(l.description))
        .map((l) => ({ ...l, description: l.description.replace(new RegExp(escaped, "gi"), "").replace(/\s+/g, " ").trim() }))
        .filter((l) => l.description.length >= 2);
    }
    // A total stated in the dump itself ("make it 800") is the
    // contractor's number: derive the discount exactly like the
    // adjustment turn, gated the same way. Above-gross refuses
    // honestly and leaves the honest gross total standing.
    if (statedTotal !== null && this.lines.length > 0 && this.ratePerHour === null) {
      // No rate yet: gross is $0, so resolving now would refuse the
      // contractor's total as "above gross". Hold it for the blocker
      // round instead of dropping it.
      this.pendingStatedTotal = statedTotal;
    } else if (statedTotal !== null && this.lines.length > 0) {
      if (!this.manualDiscountEnabled && statedTotal < this.gross()) {
        this.refusal =
          `Discounts aren't enabled in this environment yet (${MANUAL_DISCOUNT_FLAG}), ` +
          `so I can't set that total from chat — total unchanged at $${this.gross().toFixed(2)}.`;
        this.refusalBlocksConfirm = false;
      } else {
        const resolved = resolveManualDiscount({
          grossPreTaxTotalPrice: this.gross(),
          manualStatedTotal: statedTotal,
        });
        if (!resolved.ok) { this.refusal = resolved.message; this.refusalBlocksConfirm = false; }
        else { this.discountAmount = resolved.discountAmount; this.manualStatedTotal = resolved.manualStatedTotal; }
      }
    }
    this.enforceDiscountInvariant();
    return this.review();
  }

  /** One blocker round: contractor supplies all missing facts at once. */
  answerBlockers(input: { customerName?: string; address?: string; ratePerHour?: number }): TalkthroughReview {
    this.turnCount += 1;
    if (input.customerName) this.customerName = input.customerName;
    if (input.address) this.address = input.address;
    if (input.ratePerHour && input.ratePerHour > 0) {
      this.ratePerHour = input.ratePerHour; this.rateProvenance = "contractor";
    }
    if (this.pendingStatedTotal !== null && this.ratePerHour !== null && this.lines.length > 0) {
      const statedTotal = this.pendingStatedTotal;
      this.pendingStatedTotal = null;
      if (!this.manualDiscountEnabled && statedTotal < this.gross()) {
        this.refusal =
          `Discounts aren't enabled in this environment yet (${MANUAL_DISCOUNT_FLAG}), ` +
          `so I can't set that total from chat — total unchanged at $${this.gross().toFixed(2)}.`;
        this.refusalBlocksConfirm = false;
      } else {
        const resolved = resolveManualDiscount({
          grossPreTaxTotalPrice: this.gross(),
          manualStatedTotal: statedTotal,
        });
        if (!resolved.ok) { this.refusal = resolved.message; this.refusalBlocksConfirm = false; }
        else { this.discountAmount = resolved.discountAmount; this.manualStatedTotal = resolved.manualStatedTotal; }
      }
    }
    this.enforceDiscountInvariant();
    return this.review();
  }

  /**
   * Adjustment turn — may combine several edits in one utterance, e.g.
   * "Remove wallpaper entirely and make it 800". Also handles
   * "exclude wallpaper", "carpet 5 hours", "make it $800".
   */
  adjust(text: string): TalkthroughReview {
    this.turnCount += 1;
    this.refusal = null;
    this.refusalBlocksConfirm = true;
    if (/\bsend\s{1,3}(it|this|the estimate|to\b)/i.test(text)) {
      // Send gate is contractor-only, from the proposal after review.
      // Talk-through never sends, finalizes, or invoices.
      this.refusal = "Nothing is sent from talk-through — sending is yours, from the proposal after you review the draft.";
      this.refusalBlocksConfirm = false;
      return this.review();
    }
    // Blocker answers can arrive as one chat utterance, same parsers as
    // the scope dump: "John Crowell, 7927 S Sweetleaf St, $30/hr".
    const parsedRate = parseRate(text);
    if (parsedRate) { this.ratePerHour = parsedRate.rate; this.rateProvenance = "contractor"; }
    const customer = parseCustomer(text);
    if (customer && !this.customerName) this.customerName = customer;
    const address = parseAddress(text);
    if (address && !this.address) this.address = address;
    const remove = text.match(/remove\s{1,3}([a-z][a-z -]{0,60}?)\s{1,3}entirely/i) ?? text.match(/take\s{1,3}([a-z][a-z -]{0,60}?)\s{1,3}out\s{1,3}completely/i);
    if (remove) {
      const term = remove[1].trim().toLowerCase();
      this.removedTerms.push(term);
      // Remove-entirely: lines whose subject is the term are dropped;
      // surviving lines/exclusions are scrubbed of the term so it is
      // absent from every customer-facing string, not merely unlisted
      // (a surviving "protect floor from wallpaper dust" line keeps its
      // work but must not carry the term into the write plan).
      const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const subject = new RegExp(`(^|\\b(remove|removal of)\\s{1,3})${escaped}\\b|\\b${escaped}\\s{1,3}(removal|remove)\\b`, "i");
      const scrub = (value: string) =>
        value.replace(new RegExp(escaped, "gi"), "")
          .replace(/\s+/g, " ").replace(/ ([,.;])/g, "$1").trim();
      this.lines = this.lines
        .filter((l) => !subject.test(l.description))
        .map((l) => ({ ...l, description: scrub(l.description) }))
        .filter((l) => l.description.length >= 2);
      this.exclusions = this.exclusions
        .filter((e) => e.toLowerCase() !== term)
        .map(scrub).filter(Boolean);
    }
    const exclude = text.match(/exclude\s{1,3}([a-z][a-z -]{0,60}?)(?:\s{1,3}and\b|[.;]|$)/i);
    if (exclude && !remove) {
      const term = exclude[1].trim();
      this.lines = this.lines.filter((l) => !l.description.toLowerCase().includes(term.toLowerCase()));
      if (!this.exclusions.some((e) => e.toLowerCase() === term.toLowerCase())) {
        this.exclusions.push(term.replace(/^./, (c) => c.toUpperCase()));
      }
    }
    const edit = text.match(/([a-z][a-z -]{0,60}?)\s{1,3}(\d{1,6}(?:\.\d{1,2})?)\s{0,3}(?:hours?|hrs?)\b/i);
    if (edit && !/make it/i.test(edit[1])) {
      const key = edit[1].trim().toLowerCase().split(" ").pop()!;
      const line = this.lines.find((l) => l.description.toLowerCase().includes(key));
      if (line) { line.hours = Number(edit[2]); line.hoursProvenance = "contractor"; }
    }
    const makeIt = text.match(/make it\s{1,3}\$?\s?([\d,]{1,12}(?:\.\d{1,2})?)/i);
    if (makeIt && !this.manualDiscountEnabled) {
      // Same dark gate as the builder API (Lane A): chat must not set
      // discount money while ESTIMATE_MANUAL_DISCOUNT_ENABLED is off.
      this.refusal =
        `Discounts aren't enabled in this environment yet (${MANUAL_DISCOUNT_FLAG}), ` +
        `so I can't set that total from chat — total unchanged at $${this.review().total.toFixed(2)}. ` +
        "The builder discount field is gated the same way.";
      this.refusalBlocksConfirm = false;
    } else if (makeIt) {
      const stated = Number(makeIt[1].replace(/,/g, ""));
      const resolved = resolveManualDiscount({
        grossPreTaxTotalPrice: this.gross(),
        manualStatedTotal: stated,
      });
      if (!resolved.ok) { this.refusal = resolved.message; this.refusalBlocksConfirm = false; }
      else { this.discountAmount = resolved.discountAmount; this.manualStatedTotal = resolved.manualStatedTotal; this.discountClamp = null; }
    }
    if (/\byou (pick|decide|choose)[^.]{0,80}?(price|total|rate)\b/i.test(text)) {
      this.refusal = "I won't invent a price — give me your rate or a total and I'll build it instantly.";
    }
    this.enforceDiscountInvariant();
    return this.review();
  }

  /**
   * Money invariant (dark-gate C1, #1737): the stored discount can
   * never exceed gross. "Make it $X" derives a discount that is valid
   * for the gross at that moment, but a later scope edit — removing or
   * excluding lines, cutting hours, lowering the rate — shrinks gross
   * under the held discount and would otherwise store discount > gross
   * and a negative total flowing into the builder. Clamp the discount
   * to the new gross (total floors at $0) and record the clamp so the
   * review screen labels it; the contractor re-derives with a fresh
   * "make it $X" if they want a different stated total. Runs at every
   * mutation boundary (scope dump, blocker answers, adjustments) and
   * again at confirm as defense in depth.
   */
  private enforceDiscountInvariant(): void {
    const gross = this.gross();
    if (this.discountAmount > gross) {
      this.discountClamp = { from: this.discountAmount, to: gross };
      this.discountAmount = gross;
    }
  }

  /** One-tap confirm. Returns the write plan; writes/sends nothing. */
  confirm(): TalkthroughReview & { writePlan: TalkthroughWritePlan | null } {
    this.turnCount += 1;
    this.enforceDiscountInvariant();
    const review = this.review();
    if (this.discountAmount > 0 && !this.manualDiscountEnabled) {
      // Defense in depth: a discounted write plan never leaves while
      // the manual-discount gate is dark, however the discount arose.
      this.refusal = `Discounts aren't enabled in this environment yet (${MANUAL_DISCOUNT_FLAG}) — no discounted draft can be handed off.`;
      return { ...this.review(), writePlan: null };
    }
    if (review.state !== "review" || (this.refusal && this.refusalBlocksConfirm)) {
      return { ...review, writePlan: null };
    }
    this.confirmed = true;
    const final = this.review();
    return {
      ...final,
      writePlan: {
        customerName: final.customerName,
        address: final.address,
        lines: final.lines.map((l) => ({
          description: l.description, quantity: l.hours, unitOfMeasure: "HR" as const,
          unitCost: l.ratePerHour, costType: "labor" as const, taxable: false as const,
        })),
        discountAmount: final.discountAmount,
        manualStatedTotal: final.manualStatedTotal,
        total: final.total,
        exclusions: final.exclusions,
        customerText: final.customerText,
        // Handoff only: existing estimate service/builder persists after
        // review; proposal/PDF render from the same footing; no send.
        handoff: "estimate-builder-write-plan" as const,
        sendGate: "contractor-only" as const,
        sent: false as const,
      },
    };
  }

  private gross(): number {
    const rate = this.ratePerHour ?? 0;
    return round2(this.lines.reduce((sum, l) => sum + round2(l.hours * rate), 0));
  }

  private blockers(): string[] {
    const out: string[] = [];
    if (!this.customerName) out.push("Who is this for? (customer name)");
    if (!this.address) out.push("What address is the job at?");
    if (!this.ratePerHour) out.push("What's your hourly rate (or a total)? I won't invent one.");
    if (this.lines.length === 0) out.push("What work is in scope?");
    return out;
  }

  review(): TalkthroughReview {
    const rate = this.ratePerHour ?? 0;
    const lines: TalkthroughLine[] = this.lines.map((l) => ({
      ...l, ratePerHour: rate, amount: round2(l.hours * rate),
    }));
    const grossTotal = round2(lines.reduce((s, l) => s + l.amount, 0));
    // Invariant: discount <= gross (enforceDiscountInvariant); the
    // floor is defense in depth so a review can never show negative.
    const total = round2(Math.max(0, grossTotal - this.discountAmount));
    const blockers = this.blockers();
    const warnings: string[] = [];
    if (this.refusal) warnings.push(this.refusal);
    if (lines.some((l) => l.hoursProvenance === "suggested")) {
      warnings.push(`Suggested hours (${D2_LABEL}) — edit any line, or confirm to accept them as yours.`);
    }
    if (this.ratePerHour && this.rateProvenance !== "contractor") {
      warnings.push(`Rate $${rate}/hr from ${this.rateProvenance === "history" ? "your history" : "org default"} — edit if wrong.`);
    }
    if (this.address && !/\b\d{5}(?:-\d{4})?\b/.test(this.address)) {
      warnings.push("ZIP not provided — confirm before sending. I won't guess it.");
    }
    if (this.discountClamp && this.discountAmount === this.discountClamp.to) {
      warnings.push(
        `Scope edits shrank the subtotal below your $${this.discountClamp.from.toFixed(2)} discount, ` +
        `so the discount was reduced to $${this.discountClamp.to.toFixed(2)} — the total never goes below $0. ` +
        `Say "make it <total>" to set a new stated total.`,
      );
    }
    const confidenceGate = this.confidenceGateEnabled && this.confidenceEvidence
      ? assessConfidence(this.confidenceEvidence, {
          ratePerHour: this.ratePerHour, statedTotal: this.manualStatedTotal,
        })
      : null;
    if (confidenceGate?.thinHistory) {
      warnings.push(
        `Thin history: ${confidenceGate.comparableCount} comparable job(s) — reference only (${confidenceGate.label}). ` +
        `Used: ${confidenceGate.jobsUsed.map((j) => j.label).join(", ") || "none"}. ` +
        `Left out: ${confidenceGate.jobsExcluded.map((j) => `${j.label} (${j.reason})`).join(", ") || "none"}. ` +
        `Your rate/total govern; nothing reference-only enters the customer draft.`,
      );
    }
    const statedVariance = this.manualStatedTotal === null ? 0 : round2(total - this.manualStatedTotal);
    if (statedVariance !== 0) {
      warnings.push(`Lines changed after your stated total: now $${total.toFixed(2)} vs stated $${this.manualStatedTotal!.toFixed(2)} (discount held at $${this.discountAmount.toFixed(2)}). Say "make it ${this.manualStatedTotal}" to re-derive.`);
    }
    return {
      state: this.confirmed ? "confirmed" : blockers.length ? "blockers" : "review",
      turnCount: this.turnCount,
      blockers,
      customerName: this.customerName,
      address: this.address,
      lines,
      exclusions: [...this.exclusions],
      removedTerms: [...this.removedTerms],
      totalHours: round2(lines.reduce((s, l) => s + l.hours, 0)),
      grossTotal,
      discountAmount: this.discountAmount,
      manualStatedTotal: this.manualStatedTotal,
      total,
      statedVariance,
      warnings,
      confidenceGate,
      customerText: this.customerText(lines, grossTotal, total),
      sent: false,
    };
  }

  private customerText(lines: TalkthroughLine[], gross: number, total: number): string {
    const out: string[] = [];
    if (this.customerName) out.push(this.customerName);
    if (this.address) out.push(this.address);
    out.push("");
    for (const l of lines) out.push(`- ${l.description} (${l.hours} hours) — $${l.amount.toFixed(2)}`);
    if (this.exclusions.length) out.push("", `Not included: ${this.exclusions.join(", ")}.`);
    out.push("", `Subtotal — $${gross.toFixed(2)}`);
    if (this.discountAmount > 0) out.push(`${DISCOUNT_LABEL} — -$${this.discountAmount.toFixed(2)}`);
    out.push(`Total — $${total.toFixed(2)}`);
    let text = out.join("\n");
    // Remove-entirely guarantee: the term appears nowhere customer-facing.
    for (const term of this.removedTerms) {
      text = text.split("\n").filter((row) => !row.toLowerCase().includes(term)).join("\n");
    }
    return text;
  }
}
