import { createHash } from "node:crypto";
import { round2 } from "../estimate-engine/formulas";
import {
  dedupeQuantities,
  extractQuantities,
  normalizeQuantity,
  normalizeText,
  parseBoundedQuantity,
} from "./structuredEstimator";
import type { AIEstimateSuggestion, ParsedScopeQuantity } from "./types";

/**
 * Per-clause scope parsing shared by the legacy `POST /ai-suggestions`
 * path and (once PR #1231 lands) the structured estimator draft.
 *
 * Beta item #4: quantities must never cross from one described item into
 * another — the Dec 1 beta run stamped the patio's 64 SF onto the
 * "Full Kitchen Finish Package - 200 SF" package because candidate
 * quantities were derived scope-globally. Scope parsing is therefore per
 * clause, not per scope: each clause carries only its own quantities, and
 * a package candidate may only draw a quantity from a clause it attaches
 * to (see resolveCandidateQuantity).
 *
 * The low-level quantity extraction (`extractQuantities`,
 * `parseBoundedQuantity`, `dedupeQuantities`, `normalizeText`,
 * `normalizeQuantity`) still lives in `structuredEstimator.ts` and is
 * imported here — this module holds only the per-clause layer on top of
 * it. The structured estimator used to carry its own copies of the
 * per-clause helpers; those were deleted in the AIE-009 remainder work
 * and it now imports them from here instead (the cycle is safe under
 * CJS: both modules use the imports only at call time, never at
 * module-evaluation time).
 */

/**
 * One described item from the scope, with only the quantities written in
 * that item's own clause. Beta item #4: quantities must never cross from
 * one item into another, so scope parsing is per clause, not per scope.
 */
export interface ScopeItem {
  /** 1-based clause position, used for stable suggestion IDs. */
  index: number;
  /** Clause text as written (trimmed). */
  text: string;
  /** Quantities found in this clause only. */
  quantities: ParsedScopeQuantity[];
  /** The clause's primary quantity (area first, then the first other). */
  quantity: number;
  unit: ParsedScopeQuantity["unit"];
  /**
   * Contractor-stated pricing written into the clause itself
   * ("… — $155", "at $15 each — $165"), when present. A stated line
   * total prices the whole described item; a stated unit price prices
   * each unit of the clause's own quantity. Absent when the clause
   * carries no dollar amount of its own.
   */
  stated?: StatedClauseAmount;
}

export interface StatedClauseAmount {
  /** Whole-item amount the contractor stated for this clause. */
  lineTotal?: number;
  /** Per-unit rate the contractor stated ("$15 each"). */
  unitPrice?: number;
  /**
   * Unit the stated rate prices ("$40/hr" → HR), when the clause names
   * one. The rate multiplies only a clause quantity in this unit —
   * never the clause's primary measurement in some other unit ("Paint
   * 600 SF using 5 labor hours at $40/hr" is 5 HR × $40, not 600 × $40).
   * Absent for "each"/bare "per …" rates, which price the clause's own
   * count.
   */
  unitPriceUnit?: ParsedScopeQuantity["unit"];
}

/**
 * Read the contractor-stated amount(s) out of one clause. A rate
 * ("at $15 each", "$40/hr") is a unit price; any other dollar amount
 * is the item's stated line total, with the last one winning (the
 * trailing "— $165" after a rate). A scope-level total ("Contractor-
 * stated total $700") is never a line amount. Returns undefined when
 * the clause states no amount.
 */
export function parseStatedClauseAmount(text: string): StatedClauseAmount | undefined {
  let lineTotal: number | undefined;
  let unitPrice: number | undefined;
  let unitPriceUnit: ParsedScopeQuantity["unit"] | undefined;
  // Amounts inside a limit/exclusion qualifier price work the job does
  // NOT include ("Install 2 windows — $300; excluding $100 disposal"
  // is a $300 line) — blank those spans, exactly as quantity
  // extraction already does, so they can never become the line price.
  const pricedText = blankLimitQualifierSpans(text);
  for (const match of pricedText.matchAll(/\$\s*(\d+(?:,\d{3})*(?:\.\d{1,2})?)/g)) {
    const amount = Number(match[1].replace(/,/g, ""));
    // A $0 amount states no price; treating it as one would also let
    // suspicious quantity-less fragments ("… for $0") become lines.
    if (!Number.isFinite(amount) || amount <= 0) continue;
    const before = pricedText.slice(Math.max(0, (match.index ?? 0) - 24), match.index ?? 0);
    if (/\btotal\s*(?:is\s*)?$/i.test(before)) continue;
    const after = pricedText.slice((match.index ?? 0) + match[0].length, (match.index ?? 0) + match[0].length + 24);
    const rate = /^\s*(?:each\b|\/\s*(hr|hour|ea|sf|lf|sq|cy)\b|per\s+(hr|hour|ea|sf|lf|sq|cy|square\s+feet|square\s+foot|linear\s+feet|linear\s+foot)\b|per\s)/i.exec(after);
    if (rate) {
      unitPrice = amount;
      unitPriceUnit = rateUnit(rate[1] ?? rate[2]);
    } else {
      lineTotal = amount;
    }
  }
  if (lineTotal === undefined && unitPrice === undefined) return undefined;
  return { lineTotal, unitPrice, unitPriceUnit };
}

/** The quantity unit a stated rate prices; undefined for "each"-style rates. */
function rateUnit(token: string | undefined): ParsedScopeQuantity["unit"] | undefined {
  switch (token?.toLowerCase().replace(/\s+/g, " ")) {
    case "hr":
    case "hour":
      return "HR";
    case "ea":
      return "EA";
    case "sf":
    case "square feet":
    case "square foot":
      return "SF";
    case "lf":
    case "linear feet":
    case "linear foot":
      return "LF";
    case "sq":
      return "SQ";
    case "cy":
      return "CY";
    default:
      return undefined;
  }
}

/**
 * The one stated-price precedence, shared by draft generation and
 * apply so accepting a line never silently re-prices it: a stated
 * line total governs (preserved across quantity edits, divided over
 * the accepted quantity); a stated rate prices each unit only when
 * the clause states no total.
 */
export function resolveStatedUnitCost(stated: StatedClauseAmount, quantity: number): number | undefined {
  if (stated.lineTotal !== undefined) return round2(stated.lineTotal / quantity);
  return stated.unitPrice;
}

/**
 * The scope-global quantity list, for the derived-volume fallback in
 * resolveCandidateQuantity only. Nothing else may derive a candidate
 * quantity from this list — that is exactly the leak this module exists
 * to prevent.
 */
export function parseScopeQuantities(scopeOfWork: string): ParsedScopeQuantity[] {
  return extractQuantities(scopeOfWork);
}

/**
 * Split a scope into its described items. Segments are separated by
 * semicolons or newlines; a numbered-list marker (`1.`, `2)`, …) starts a
 * new item wherever it appears. A numbered item is ONE described item —
 * its commas are prose, not separators ("Deep-clean the bathtub, remove
 * heavy surface buildup, and rinse..." is one item, not three). An
 * unnumbered segment still splits on commas, as before: contractors type
 * comma-separated items in free-form scopes. A clause becomes a scope
 * item when it carries its own quantity — or, for a numbered item, when
 * the contractor explicitly enumerated it: a quantity-less numbered item
 * ("Bathtub deep cleaning", "Final detail cleaning") is still a line, at
 * quantity 1 EA, the same rule the stated-total path already applies
 * (design §7). A quantity-less unnumbered fragment ("asdf qwer zxcv",
 * "Remove a 60 foot oak tree on a two-story house") still yields
 * nothing, so uncertain or suspicious input stays review-blocked with
 * zero lines, as before.
 */
export function parseScopeItems(scopeOfWork: string): ScopeItem[] {
  const items: ScopeItem[] = [];
  const clauses = splitScopeClauses(scopeOfWork);
  clauses.forEach((clause, clauseIndex) => {
    const text = clause.text;
    let quantities: ParsedScopeQuantity[];
    try {
      quantities = extractClauseQuantities(text);
    } catch {
      return;
    }
    const stated = parseStatedClauseAmount(text);
    if (quantities.length === 0) {
      if (!clause.numbered && !stated) return;
      items.push({ index: clauseIndex + 1, text, quantities: [], quantity: 1, unit: "EA", stated });
      return;
    }
    const primary = selectPrimaryQuantity(quantities);
    items.push({ index: clauseIndex + 1, text, quantities, quantity: primary.value, unit: primary.unit, stated });
  });
  return items;
}

interface SplitScopeClause {
  text: string;
  /** True when the clause came from a numbered-list item. */
  numbered: boolean;
}

/**
 * A digit or a spelled-out number — the quantity signal the clause
 * parser itself uses to decide a fragment is work rather than an
 * exclusion-only note ("No window replacement" carries none; "No-slip
 * flooring install 200 SF" does).
 */
function hasQuantityToken(text: string): boolean {
  return (
    /\d/.test(text) ||
    /\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)\b/i.test(
      text
    )
  );
}

/**
 * Numbered-list-aware clause splitting (see parseScopeItems). An
 * exclusion-only fragment ("no refinishing.", "no full-wall repainting.")
 * split off by a semicolon is not its own item — it is glued back onto
 * the item it qualifies, so the exclusion stays attached to the work it
 * limits instead of becoming a junk line. An exclusion fragment with no
 * work clause before it ("No window replacement; install 2 windows")
 * is carried onto the next clause instead of being dropped with the
 * quantity-less fragment.
 */
function splitScopeClauses(scopeOfWork: string): SplitScopeClause[] {
  const clauses: SplitScopeClause[] = [];
  // Carried exclusion fragments (see above). Multiple carried fragments
  // are joined with "; " so the exclusion pattern still captures each
  // one on its own; the carry is appended at the end of the next clause
  // for the same reason.
  let pendingExclusion = "";
  const appendOrPush = (text: string, numbered: boolean): void => {
    const trimmed = text.trim();
    if (!trimmed) return;
    // An exclusion-only fragment is never a work line of its own,
    // numbered or not: "2. No window replacement." must not become a
    // 1 EA scope line. Glue it onto the previous clause only when that
    // clause survives parsing (numbered, or carrying its own quantity);
    // a quantity-less unnumbered clause before the first numbered item
    // is a title and is dropped, so gluing onto it would lose the
    // exclusion — carry it to the next clause instead. A fragment that
    // carries its own quantity is work, not an exclusion, even when it
    // opens with "No" ("No-slip flooring install 200 SF").
    // Appended exclusions are joined with "; " (not a space) so the
    // exclusion pattern captures each one as its own concept.
    if (/^(no|not|excluding)\b/i.test(trimmed) && (!numbered || !hasQuantityToken(trimmed))) {
      const previous = clauses[clauses.length - 1];
      if (previous && (previous.numbered || hasQuantityToken(previous.text))) {
        previous.text = `${previous.text}; ${trimmed}`;
        return;
      }
      pendingExclusion = pendingExclusion ? `${pendingExclusion}; ${trimmed}` : trimmed;
      return;
    }
    clauses.push({ text: pendingExclusion ? `${trimmed}; ${pendingExclusion}` : trimmed, numbered });
    pendingExclusion = "";
  };
  const push = (text: string, numbered: boolean) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    if (numbered) {
      appendOrPush(trimmed, true);
      return;
    }
    // A comma inside a thousands-separated number ("Install 2 windows
    // — $1,200, wash 3 windows — $45") is not an item separator:
    // protect digit-group commas before splitting, restore after.
    const protectedText = trimmed.replace(/(\d),(?=\d{3}\b)/g, "$1\u0000");
    for (const fragment of protectedText.split(/,+/)) {
      const piece = fragment.replace(/\u0000/g, ",").trim();
      if (piece) appendOrPush(piece, false);
    }
  };
  for (const segment of scopeOfWork.split(/[;\n]+/)) {
    let rest = segment;
    let segmentNumbered = false;
    for (;;) {
      const marker = /(?:^|\s)(\d+)[.)]\s+/.exec(rest);
      if (!marker || marker.index === undefined) break;
      const markerStart = marker.index + (marker[0].startsWith(" ") ? 1 : 0);
      if (markerStart === 0) {
        rest = rest.slice(marker[0].length).trimStart();
        segmentNumbered = true;
        continue;
      }
      push(rest.slice(0, markerStart), segmentNumbered);
      rest = rest.slice(markerStart + marker[0].trimStart().length).trimStart();
      segmentNumbered = true;
    }
    push(rest, segmentNumbered);
  }
  return clauses;
}

/**
 * Stated-total scope parsing (fix-list item 17, part 2; design §7).
 * Same per-clause quantity discipline as `parseScopeItems` (quantities
 * never cross from one described item into another — the #1231 beta
 * item #4 rule), but two measured differences, both from the Crowell
 * scope:
 *
 * 1. Quantity-less clauses are KEPT, as quantity 1, unit EA. The stated
 *    total is the anchor, not the quantities — a quantity-less clause is
 *    still a line, priced from the contractor's per-line numbers. The
 *    catalog path drops these; this path must not.
 * 2. Splitting is on numbered-list markers and newlines, falling back to
 *    semicolons — NEVER commas. The Crowell prose has commas inside
 *    clauses ("Deep-clean the bathtub, remove heavy surface buildup, and
 *    rinse and wipe down the tub") — comma-splitting shreds it.
 *
 * A scope written as a numbered list (the Crowell shape) yields one item
 * per number. Free-form prose with no numbers and no newlines parses as
 * one clause; the caller must surface the parsed clauses for contractor
 * confirmation rather than silently accepting a bad parse (design §12).
 */
export function parseScopeItemsForStatedTotal(scopeOfWork: string): ScopeItem[] {
  const items: ScopeItem[] = [];
  const clauses = splitStatedTotalClauses(scopeOfWork);
  const firstNumbered = clauses.findIndex((clause) => clause.numbered);
  clauses.forEach((clause, clauseIndex) => {
    const text = clause.text;
    if (!text) return;
    let quantities: ParsedScopeQuantity[];
    try {
      quantities = extractClauseQuantities(text);
    } catch {
      return;
    }
    // A leading title segment ("Final Punch List & Cleanup") is not work:
    // an unnumbered, quantity-less clause before the first numbered item
    // is dropped instead of becoming a whole-scope blob line — unless it
    // reads as a work instruction ("Clean the bathtub" opens with a work
    // verb), in which case it is kept as a clause. A scope with no
    // numbered items at all keeps its single free-form clause.
    if (!clause.numbered && quantities.length === 0 && firstNumbered !== -1 && clauseIndex < firstNumbered && !startsWithWorkVerb(text)) {
      return;
    }
    // An exclusion-only fragment ("no refinishing.", "no full-wall
    // repainting.") qualifies the previous item instead of becoming a
    // line of its own.
    if (!clause.numbered && quantities.length === 0 && /^(no|not|excluding)\b/i.test(text) && items.length > 0) {
      const previous = items[items.length - 1];
      if (previous) previous.text = `${previous.text} ${text}`;
      return;
    }
    const stated = parseStatedClauseAmount(text);
    if (quantities.length === 0) {
      items.push({ index: clauseIndex + 1, text, quantities: [], quantity: 1, unit: "EA", stated });
      return;
    }
    const primary = selectPrimaryQuantity(quantities);
    items.push({ index: clauseIndex + 1, text, quantities, quantity: primary.value, unit: primary.unit, stated });
  });
  return items;
}

/**
 * Numbered-list/newline splitting for the stated-total path. A numbered
 * marker (`1.`, `2)`, …) starts a new clause wherever it appears — at a
 * line start or mid-line, so a single-line numbered scope still splits.
 * Newlines and semicolons also split. Commas never split: they occur
 * inside clauses.
 */
function splitStatedTotalClauses(scopeOfWork: string): SplitScopeClause[] {
  const clauses: SplitScopeClause[] = [];
  const push = (text: string, numbered: boolean) => {
    const trimmed = text.trim();
    if (trimmed) clauses.push({ text: trimmed, numbered });
  };
  // Split on newlines and semicolons first; numbered markers are then
  // split within each segment so `1. … 2. …` on one line still separates.
  for (const segment of scopeOfWork.split(/[;\n]+/)) {
    let rest = segment;
    let segmentNumbered = false;
    for (;;) {
      const marker = /(?:^|\s)(\d+)[.)]\s+/.exec(rest);
      if (!marker || marker.index === undefined) break;
      const markerStart = marker.index + (marker[0].startsWith(" ") ? 1 : 0);
      if (markerStart === 0) {
        // Marker leads this segment: strip it and keep scanning the tail.
        rest = rest.slice(marker[0].length).trimStart();
        segmentNumbered = true;
        continue;
      }
      push(rest.slice(0, markerStart), segmentNumbered);
      rest = rest.slice(markerStart + marker[0].trimStart().length).trimStart();
      segmentNumbered = true;
    }
    push(rest, segmentNumbered);
  }
  return clauses;
}

/** Area is the headline measurement when a clause carries more than one. */
function selectPrimaryQuantity(quantities: ParsedScopeQuantity[]): ParsedScopeQuantity {
  const preference: Array<ParsedScopeQuantity["unit"]> = ["SF", "LF", "CY", "SQ", "HR", "EA"];
  for (const unit of preference) {
    const found = quantities.find((quantity) => quantity.unit === unit);
    if (found) return found;
  }
  return quantities[0];
}

function extractClauseQuantities(clause: string): ParsedScopeQuantity[] {
  const lower = clause.toLowerCase();
  // Quantities inside a limit/exclusion qualifier ("no more than 3 hours",
  // "excluding 2 hours of touch-up") cap the work — they are not the work.
  // Blank them before extraction so the qualifier text stays in the clause
  // but its quantity can never replace the work item's quantity: "Install
  // 2 windows; no more than 3 hours" is 2 EA, not 3 HR.
  // Dollar amounts are prices, never quantities: "$15 each" must not
  // become a count of 15 (the Dec 16 staging fixture drafted 15
  // windows at $15), and a trailing "— $165" is not 165 of anything.
  const quantityText = blankLimitQualifierSpans(lower).replace(
    /\$\s*\d+(?:,\d{3})*(?:\.\d{1,2})?/g,
    (match) => " ".repeat(match.length)
  );
  const quantities = extractQuantities(quantityText);

  // Blank out every consumed span so a bare count cannot double-count a
  // number already claimed by a dimension or a unit-bearing match
  // ("12x16" must not also become a bare count of 12).
  let remainder = quantityText;
  for (const quantity of quantities) {
    const at = remainder.indexOf(quantity.sourceText);
    if (at >= 0) {
      remainder = `${remainder.slice(0, at)}${" ".repeat(quantity.sourceText.length)}${remainder.slice(at + quantity.sourceText.length)}`;
    }
  }

  for (const match of remainder.matchAll(/\b(\d+(?:\.\d+)?)\s+([a-z]{3,})\b/g)) {
    const value = Number(match[1]);
    if (!Number.isFinite(value) || value <= 0 || value > 999) continue;
    // A number glued to a hyphen is part of a hyphenated token, not a
    // count — a UUID fragment such as "…-000000000099 for $0" must never
    // become a quantity (prompt-injection guard: suspicious input stays
    // review-blocked with zero lines). A long zero-padded digit run is
    // the same shape, so bare counts are at most three digits.
    if (match.index !== undefined && match.index > 0 && /[-0-9]/.test(remainder[match.index - 1])) continue;
    if (match[1].length > 3) continue;
    // A bare number before a measurement word is a dimension, not a count
    // ("60 foot oak tree" is one tree, not 60 of anything).
    if (BARE_COUNT_EXCLUDED_WORDS.has(match[2])) continue;
    // A filler word between the number and its unit ("5 labor hours")
    // breaks the digit-unit adjacency extractQuantities needs, the
    // same shape the word-number path below already handles ("five
    // labor hours" → 5 HR). It is hours, not a count of 5 items.
    const afterBareCount = remainder.slice((match.index ?? 0) + match[0].length);
    if (["labor", "man", "work"].includes(match[2]) && /^\s+(?:hours?|hrs?)\b/.test(afterBareCount)) {
      quantities.push({ type: "hours", value: parseBoundedQuantity(value), unit: "HR", sourceText: match[0] });
      continue;
    }
    quantities.push({ type: "count", value: parseBoundedQuantity(value), unit: "EA", sourceText: match[0] });
  }

  for (const match of remainder.matchAll(/\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)\b(?!-)/g)) {
    const value = WORD_NUMBERS[match[1]];
    if (value === undefined || match.index === undefined) continue;
    // A word number before a unit phrase is a measurement, not a count:
    // "five labor hours" is 5 HR, "three square feet" is 3 SF — and it
    // is not also an EA count ("five labor hours" is five hours, not five
    // items). A word number with no unit phrase ("five windows") still
    // becomes an EA count, as before. The unit must live in the number's
    // own sentence: "Wash two windows. Hours of work TBD." is 2 EA, not
    // 2 HR — the period ends the lookahead, so the next sentence's
    // "Hours" can never become the number's unit.
    const tail = remainder.slice(match.index + match[0].length);
    const sentenceTail = tail.split(/[.!?;]/)[0] ?? "";
    const unit = findWordNumberUnit(sentenceTail);
    if (unit) {
      quantities.push({
        type: unit === "HR" ? "hours" : unit === "SF" ? "area" : unit === "LF" ? "length" : unit === "CY" ? "volume" : "squares",
        value,
        unit,
        sourceText: match[0],
      });
    } else {
      quantities.push({ type: "count", value, unit: "EA", sourceText: match[0] });
    }
  }

  return dedupeQuantities(quantities);
}

// Limit/exclusion qualifier spans whose quantities must never become the
// work quantity: an explicit cap ("no more than 3 hours", "not to
// exceed 3 hours") or excluded work ("excluding 2 hours of touch-up").
// "Up to five labor hours" is NOT blanked — it states the work amount
// itself, and the Crowell touch-up line prices from it.
// A qualifier span runs to the next clause separator; a comma inside
// a thousands-separated amount ("excluding $1,200 disposal") is not a
// separator, so digit-group commas stay inside the span.
const QUALIFIER_SPAN = String.raw`(?:[^,.;]|,(?=\d))`;
const LIMIT_QUALIFIER_PATTERNS: RegExp[] = [
  new RegExp(String.raw`\b(?:no|not)\s+more\s+than\b${QUALIFIER_SPAN}*`, "gi"),
  new RegExp(String.raw`\bnot\s+to\s+exceed\b${QUALIFIER_SPAN}*`, "gi"),
  new RegExp(String.raw`\bexcluding\b${QUALIFIER_SPAN}*`, "gi"),
  new RegExp(String.raw`\bno\s+(?=\$)${QUALIFIER_SPAN}*`, "gi"),
];

function blankLimitQualifierSpans(text: string): string {
  let blanked = text;
  for (const pattern of LIMIT_QUALIFIER_PATTERNS) {
    pattern.lastIndex = 0;
    blanked = blanked.replace(pattern, (match) => " ".repeat(match.length));
  }
  return blanked;
}

// Imperative work verbs (and their gerunds) that open a work instruction.
// A leading clause starting with one is work, not a title: "Clean the
// bathtub" is a job, "Final Punch List & Cleanup" is a heading. Only the
// first two words are checked, so hyphenated openers ("Deep-clean ...")
// count too.
const WORK_VERBS = new Set([
  "add", "adjust", "align", "apply", "assemble", "attach", "build",
  "caulk", "clean", "cleaning", "clear", "cover", "cut", "demo", "demolish",
  "detail", "disconnect", "dry", "dust", "fill", "finish", "fix", "grout",
  "hang", "haul", "install", "installing", "level", "move", "paint",
  "painting", "patch", "polish", "prep", "prime", "priming", "put", "recaulk",
  "refinish", "refinishing", "remove", "removing", "repair", "repairing",
  "replace", "replacing", "reseal", "reset", "restore", "sand", "sanding",
  "scrub", "seal", "sealing", "secure", "set", "stain", "strip", "sweep",
  "test", "tighten", "tile", "tiling", "touch", "trim", "unclog", "vacuum",
  "wash", "washing", "wipe", "wiping",
]);

function startsWithWorkVerb(text: string): boolean {
  const words = text
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter(Boolean)
    .slice(0, 2);
  return words.some((word) => WORK_VERBS.has(word));
}

// Unit phrases a spelled-out number can carry ("five labor hours" → 5
// HR). Checked against the one or two words after the number, so a
// filler word ("labor") does not hide the unit. Bare "square" alone is
// deliberately not a unit — "one square room" is a shape, not an area.
const WORD_NUMBER_UNIT_PHRASES: Array<{ words: string[]; unit: ParsedScopeQuantity["unit"] }> = [
  { words: ["square", "feet"], unit: "SF" },
  { words: ["sq", "ft"], unit: "SF" },
  { words: ["linear", "feet"], unit: "LF" },
  { words: ["linear", "ft"], unit: "LF" },
  { words: ["cubic", "yards"], unit: "CY" },
  { words: ["cubic", "yard"], unit: "CY" },
  { words: ["sf"], unit: "SF" },
  { words: ["lf"], unit: "LF" },
  { words: ["cy"], unit: "CY" },
  { words: ["squares"], unit: "SQ" },
  { words: ["hours"], unit: "HR" },
  { words: ["hour"], unit: "HR" },
  { words: ["hrs"], unit: "HR" },
  { words: ["hr"], unit: "HR" },
];

function findWordNumberUnit(tail: string): ParsedScopeQuantity["unit"] | null {
  const words = tail
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter(Boolean)
    .slice(0, 3);
  for (const offset of [0, 1]) {
    for (const phrase of WORD_NUMBER_UNIT_PHRASES) {
      if (phrase.words.every((word, index) => words[offset + index] === word)) return phrase.unit;
    }
  }
  return null;
}

const BARE_COUNT_EXCLUDED_WORDS = new Set([
  "foot", "feet", "inch", "inches", "yard", "yards",
  "mile", "miles", "meter", "meters", "metre", "metres", "cm", "mm",
]);

const WORD_NUMBERS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20,
};

/**
 * A scope-line suggestion for one described item: the contractor's own
 * words, the item's own quantity, no costbook target, no price yet.
 * Confidence is 100 because the line is a verbatim transcription of the
 * scope, not a match — the uncertainty lives in the pricing warning, not
 * the wording.
 */
export function toScopeSuggestion(item: ScopeItem): AIEstimateSuggestion {
  return {
    id: `scope-item-${item.index}`,
    kind: "scope",
    source: "scope-parse",
    code: `SCOPE-${String(item.index).padStart(3, "0")}`,
    title: item.text,
    rationale: `Described in your scope as "${item.text}". Quantity ${item.quantity} ${item.unit} was read from that item alone — never borrowed from another item.`,
    quantity: item.quantity,
    unit: item.unit,
    confidence: 100,
    resolution: {
      status: "unresolved",
      reason: "Taken from the described scope — no costbook target yet. Accept it as a custom line and price it in the estimate builder, or map it to a cost item or assembly during review.",
      target: null,
    },
    provenanceStatus: "placeholder",
    reviewWarnings: ["No pricing yet — add a unit price in the estimate builder after applying."],
  };
}

/**
 * One exclusion the contractor wrote into a scope clause — work the job
 * does NOT include ("No opener replacement", "Cabinet interiors are not
 * included", "No waxing or polishing"). `tokens` names the excluded work
 * as content tokens, minus any token the clause's own positive
 * description already uses: "Cabinet interiors are not included"
 * excludes "interiors", not "cabinet", so the cabinet work itself is
 * never suppressed; "No opener replacement or new wiring" excludes
 * "opener" / "replacement", not "wiring", which the clause uses for the
 * switch install. `concepts` keeps the same tokens split into one group
 * per or/and-separated part, so matching can require a whole concept:
 * "No window replacement" excludes window replacement, not every
 * candidate sharing the single token "window".
 */
export interface ScopeExclusion {
  /** The exclusion as written. */
  phrase: string;
  tokens: string[];
  /** One token group per or/and-separated part of the excluded phrase. */
  concepts: string[][];
}

const EXCLUSION_PATTERNS: RegExp[] = [
  new RegExp(String.raw`\bno\s+(${QUALIFIER_SPAN}+)`, "gi"),
  /\b([^,.;]+?)\s+(?:are\s+|is\s+)?not included\b/gi,
  new RegExp(String.raw`\bexcluding\s+(${QUALIFIER_SPAN}+)`, "gi"),
];

export function extractScopeExclusions(scopeItems: ScopeItem[]): ScopeExclusion[] {
  const exclusions: ScopeExclusion[] = [];
  for (const item of scopeItems) {
    const matches: Array<{ start: number; end: number; phrase: string; concept: string }> = [];
    for (const [patternIndex, pattern] of EXCLUSION_PATTERNS.entries()) {
      pattern.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = pattern.exec(item.text)) !== null) {
        let concept = match[1]?.trim();
        if (!concept || match.index === undefined) continue;
        // A limit ("no more than 3 hours") caps the work; it names no
        // excluded work item, so it is not an exclusion at all.
        if (/^(more|less)\s+than\b/i.test(concept)) continue;
        // A "not included" clause may carry a positive instruction in the
        // same sentence ("Paint one cabinet but cabinet interiors are not
        // included"): only the tail after the conjunction names the
        // excluded subject (see tailAfterConjunction). The span start
        // moves with it, so the positive instruction stays positive text
        // and its tokens are never treated as excluded.
        let start = match.index;
        if (patternIndex === 1) {
          const tail = tailAfterConjunction(concept);
          if (tail !== concept) {
            const groupOffset = match[0].indexOf(match[1]);
            start = match.index + groupOffset + (concept.length - tail.length);
            concept = tail;
          }
        }
        if (matches.some((seen) => start >= seen.start && start < seen.end)) continue;
        matches.push({ start, end: match.index + match[0].length, phrase: match[0].trim(), concept });
      }
    }
    if (matches.length === 0) continue;
    const positiveText = stripSpans(
      item.text,
      matches.map((entry) => [entry.start, entry.end] as const)
    );
    const positiveTokens = contentTokens(positiveText);
    for (const entry of matches) {
      const concepts: string[][] = [];
      const phraseTokens = new Set<string>();
      for (const part of entry.concept.split(/\s+(?:or|and)\s+/)) {
        const partTokens = [...contentTokens(part)].filter((token) => !positiveTokens.has(token));
        for (const token of partTokens) phraseTokens.add(token);
        if (partTokens.length > 0) concepts.push(partTokens);
      }
      const tokens = [...phraseTokens];
      if (tokens.length > 0) exclusions.push({ phrase: entry.phrase, tokens, concepts });
    }
  }
  return exclusions;
}

/**
 * The excluded tail of a "not included" subject. A contrast conjunction
 * ("but", "however") always separates positive work from the excluded
 * subject: "Paint one cabinet but cabinet interiors" → "cabinet
 * interiors". For "and"/"or", the tail starts at the first segment that
 * is not itself a work instruction: "Paint one cabinet and cabinet
 * interiors" → "cabinet interiors", while a coordinated exclusion with
 * no leading instruction ("Window cleaning and cabinet painting") stays
 * whole, so both subjects are excluded. Returns the input unchanged
 * when there is no conjunction.
 */
function tailAfterConjunction(concept: string): string {
  const contrast = /\b(?:but|however)\s+/gi;
  let lastContrastEnd = -1;
  let match: RegExpExecArray | null;
  while ((match = contrast.exec(concept)) !== null) {
    lastContrastEnd = match.index + match[0].length;
  }
  if (lastContrastEnd >= 0) return concept.slice(lastContrastEnd).trim();

  const separator = /\s+(?:and|or)\s+/gi;
  const segments: Array<{ start: number; text: string }> = [];
  let segmentStart = 0;
  while ((match = separator.exec(concept)) !== null) {
    segments.push({ start: segmentStart, text: concept.slice(segmentStart, match.index) });
    segmentStart = match.index + match[0].length;
  }
  segments.push({ start: segmentStart, text: concept.slice(segmentStart) });
  if (segments.length < 2) return concept;
  // The excluded tail starts at the first segment that is not a work
  // instruction — but only when a leading instruction precedes it. When
  // no segment is an instruction (a coordinated exclusion) or every
  // segment is one ("Paint walls and prime trim are not included"), the
  // whole concept is the exclusion.
  const firstNonInstruction = segments.findIndex((segment) => !startsWithImperativeVerb(segment.text));
  if (firstNonInstruction <= 0) return concept;
  return concept.slice(segments[firstNonInstruction].start).trim();
}

/**
 * True when the text opens with a base-form work verb ("Paint one
 * cabinet", "Touch up trim") — a work instruction, not a noun-phrase
 * subject ("Window cleaning", "Cabinet interiors"). A leading gerund
 * ("Cleaning windows") reads as a subject here, so it does not count.
 */
function startsWithImperativeVerb(text: string): boolean {
  const first = text.toLowerCase().split(/[^a-z]+/).filter(Boolean)[0];
  return !!first && !first.endsWith("ing") && WORK_VERBS.has(first);
}

function stripSpans(text: string, spans: ReadonlyArray<readonly [number, number]>): string {
  let stripped = "";
  let cursor = 0;
  for (const [start, end] of [...spans].sort((a, b) => a[0] - b[0])) {
    stripped += text.slice(cursor, start);
    cursor = Math.max(cursor, end);
  }
  return stripped + text.slice(cursor);
}

// Content words for candidate-to-clause attachment: at least four letters
// and not a function word. A candidate attaches to a clause only when
// they share one of these — "and", "two", "one", and other short or
// structural tokens can never attach a package to an item.
const SCOPE_CONTENT_STOPWORDS = new Set([
  "with", "from", "that", "this", "will", "into", "over", "under", "each",
  "your", "their", "them", "then", "than", "when", "where", "which",
  "about", "after", "before", "between", "through", "during", "without",
]);

export function contentTokens(text: string): Set<string> {
  return new Set(
    normalizeText(text)
      .split(" ")
      .filter((token) => token.length >= 4 && !SCOPE_CONTENT_STOPWORDS.has(token))
  );
}

export function findAttachedScopeItem(candidateName: string, scopeItems: ScopeItem[]): ScopeItem | null {
  const candidateTokens = contentTokens(candidateName);
  if (candidateTokens.size === 0) return null;
  // Best token overlap wins, not the first clause sharing any token:
  // "Window Cleaning" shares "cleaning" with the bathtub clause but
  // "window, cleaning, inside, out" with the window clause — first-match
  // attached it to the bathtub clause and its quantity defaulted to 1
  // instead of the clause's 11.
  let best: ScopeItem | null = null;
  let bestShared = 0;
  for (const item of scopeItems) {
    const clauseTokens = contentTokens(item.text);
    let shared = 0;
    for (const token of candidateTokens) {
      if (clauseTokens.has(token)) shared += 1;
    }
    if (shared > bestShared) {
      bestShared = shared;
      best = item;
    }
  }
  return best;
}

/**
 * The quantity a knowledge candidate may use: only a quantity from a
 * scope clause the candidate attaches to (shared content token with the
 * clause text). Returns null — quantity defaults to 1 with a warning —
 * when the candidate attaches to no clause, or its clause carries no
 * quantity in the candidate's unit. A scope-global first match is never
 * used: that is exactly how a patio's 64 SF ended up on a kitchen
 * package in the Dec 1 beta run.
 */
export function resolveCandidateQuantity(
  parsedQuantities: ParsedScopeQuantity[],
  scopeItems: ScopeItem[],
  candidateName: string,
  unitOfMeasure: string,
  /**
   * The clause the candidate was matched for (punch-list per-clause
   * winners): the quantity comes from this clause, never from the
   * best-matching clause, so two clauses matching the same record keep
   * their own quantities.
   */
  attachedOverride?: ScopeItem
): { quantity: number; attributed: boolean } {
  const attached = attachedOverride ?? findAttachedScopeItem(candidateName, scopeItems);
  if (!attached) return { quantity: 1, attributed: false };
  const fromClause = findQuantityForUnit(attached.quantities, unitOfMeasure);
  if (fromClause !== null) return { quantity: fromClause, attributed: true };
  // Derived-volume fallback: the CY quantity is derived from an area in
  // the attached clause while its thickness may sit in a later clause
  // (e.g. the driveway scope's "4 inch slab" fragment after a comma).
  if (unitOfMeasure.toUpperCase() === "CY") {
    const areaInClause = parsedQuantities.find(
      (quantity) => quantity.unit === "SF" && attached.text.toLowerCase().includes(quantity.sourceText)
    );
    const derived = parsedQuantities.find((quantity) => quantity.unit === "CY");
    if (areaInClause && derived) return { quantity: derived.value, attributed: true };
  }
  return { quantity: 1, attributed: false };
}

/** Nullable per-unit lookup: null, not 1, when the given quantities carry nothing in the unit. */
export function findQuantityForUnit(quantities: ParsedScopeQuantity[], unitOfMeasure: string): number | null {
  const normalizedUnit = unitOfMeasure.toUpperCase();
  const matching = quantities.find((quantity) => quantity.unit === normalizedUnit);
  if (matching) return matching.value;
  if (normalizedUnit === "SQ") {
    const squareQuantity = quantities.find((quantity) => quantity.unit === "SQ")?.value;
    const areaQuantity = quantities.find((quantity) => quantity.unit === "SF")?.value;
    return squareQuantity ?? (areaQuantity ? round2(areaQuantity / 100) : null);
  }
  return null;
}

// Units a scope line may be applied with. The parser only produces these;
// anything else is rejected at apply time rather than stored verbatim.
const SCOPE_LINE_UNITS = new Set(["EA", "SF", "LF", "CY", "SQ", "HR", "JOB"]);

export function normalizeScopeLineUnit(value: string | undefined): string | null {
  if (!value) return "EA";
  const normalized = value.trim().toUpperCase();
  return SCOPE_LINE_UNITS.has(normalized) ? normalized : null;
}

export function buildScopeLineSourceKey(suggestionId: string, description: string, quantity: number, unitOfMeasure: string) {
  const fingerprint = createHash("sha256")
    .update(["scope", suggestionId, normalizeQuantity(quantity), unitOfMeasure, normalizeText(description)].join("|"))
    .digest("hex");
  return `ai-estimator:scope:v1:${fingerprint}`;
}

export function buildScopeAcceptedLineKey(quantity: number, unitOfMeasure: string, description: string) {
  return `scope:${quantity}:${unitOfMeasure}:${normalizeText(description)}`;
}
