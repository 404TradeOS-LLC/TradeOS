import type { ParsedScopeQuantity } from "./types";

/**
 * Ask-first scope questions + visible waste math for the Athena
 * scope-to-estimate draft (Dec 21, 2026; benchmark: Home Depot Material
 * List Builder AI December update — targeted follow-up questions and
 * step-by-step quantity calculations including waste/overage that
 * recalculate when an item is swapped).
 *
 * Deterministic and read-only: no model call, no writes, nothing sent
 * or deleted, invoices untouched. Questions are asked only for missing
 * details that materially change quantities. Waste math mirrors the
 * draft material-intake prototype (#1513: 10% default waste, ceil to
 * whole purchase units) without depending on that PR.
 * See docs/modules/ai-estimate-assist.md (ask-first + waste math).
 */

export interface ScopeFollowUpQuestion {
  questionKey: string;
  question: string;
  /** Why the answer changes quantities — shown next to the question. */
  reason: string;
}

export interface QuantityMath {
  baseQuantity: number;
  unit: string;
  wastePercent: number;
  wasteQuantity: number;
  subtotalBeforeRounding: number;
  roundingIncrement: number;
  /** Purchase quantity after waste + rounding up. */
  totalQuantity: number;
  steps: string[];
}

export const DEFAULT_WASTE_PERCENT = 10;
const MAX_QUESTIONS = 3;

/**
 * Measurements are attributed to the work item they belong to: the
 * scope is split into clauses and a measurement only satisfies a
 * trade's question when it appears in a clause naming that trade.
 * Without this, "Install 500 SF hardwood flooring. Build a deck."
 * would let the flooring area suppress the deck-dimensions question.
 */
function segmentsFor(text: string, keyword: RegExp): string {
  return text
    .split(/[.;\n]+|\band\b/i)
    .filter((segment) => keyword.test(segment))
    .join(". ");
}

function hasAreaIn(segment: string): boolean {
  return /\b\d+(?:\.\d+)?\s*(?:x|×|by)\s*\d+(?:\.\d+)?\b/i.test(segment)
    || /\b\d+(?:\.\d+)?\s*(?:sf|sq\.?\s*ft|square\s+(?:feet|foot)|squares?|sq)\b/i.test(segment);
}

function hasUnitIn(segment: string, unitPattern: string): boolean {
  return new RegExp(`\\b\\d+(?:\\.\\d+)?\\s*(?:${unitPattern})\\b`, "i").test(segment);
}

/**
 * Targeted follow-up questions for underspecified scope. Returns []
 * when the scope already carries the quantity-driving details, so a
 * specified scope is never interrogated. The existing deck-footing
 * clarification (scopeClarification.ts) is not duplicated here.
 */
export function assessScopeFollowUpQuestions(
  scope: string,
  quantities: ParsedScopeQuantity[],
): ScopeFollowUpQuestion[] {
  const text = scope.replace(/\s+/g, " ").trim();
  const questions: ScopeFollowUpQuestion[] = [];
  const add = (questionKey: string, question: string, reason: string) => {
    if (questions.length < MAX_QUESTIONS && !questions.some((q) => q.questionKey === questionKey)) {
      questions.push({ questionKey, question, reason });
    }
  };

  if (/\bbathroom\b/i.test(text)) {
    const bathroom = segmentsFor(text, /\b(?:bathroom|tile|shower)\b/i);
    if (!hasAreaIn(bathroom)) {
      add(
        "bathroom-dimensions.v1",
        "What are the bathroom's dimensions (length × width)?",
        "Floor and wall quantities come straight from the room size — without it Athena would be guessing.",
      );
    }
    // Coverage height must be stated as a height ("7 ft high", "tile
    // to 7 feet", "84 inches tall"). A tile size ("12 inch tiles") or
    // room dimensions never satisfy it.
    if (/\btile\b/i.test(text)
      && !/\b\d+(?:\.\d+)?\s*(?:ft|feet|foot|in|inch|inches|')\s*(?:high|tall|up)\b/i.test(bathroom)
      && !/\b(?:to|up to|height of)\s*\d+(?:\.\d+)?\s*(?:ft|feet|foot|')\b/i.test(bathroom)) {
      add(
        "bathroom-tile-height.v1",
        "How high should the tile run up the wall?",
        "Tile coverage height changes the tile, backer, and grout quantities materially.",
      );
    }
  }

  if (/\bdeck\b/i.test(text) && !hasAreaIn(segmentsFor(text, /\bdeck\b/i))) {
    add(
      "deck-dimensions.v1",
      "What are the deck's dimensions (length × width)?",
      "Decking, framing, and footing counts all scale with deck size.",
    );
  }

  if (/\b(?:roof|shingles?|re-?roof)\b/i.test(text)) {
    const roof = segmentsFor(text, /\b(?:roof|shingles?|re-?roof)\b/i);
    if (!hasUnitIn(roof, "sq|squares?|sf|sq\\.?\\s*ft|square\\s+(?:feet|foot)")) {
      add(
        "roof-area.v1",
        "How large is the roof — squares or footprint dimensions?",
        "Shingle, underlayment, and flashing quantities are driven by roof area.",
      );
    }
    if (!/\b\d+(?:\.\d+)?\s*(?:\/\s*12|pitch)\b/i.test(roof) && !/\bpitch\b/i.test(roof)) {
      add(
        "roof-pitch.v1",
        "What is the roof pitch?",
        "Pitch changes the true surface area and the waste allowance on every roofing line.",
      );
    }
  }

  if (/\b(?:concrete|slab|driveway|patio)\b/i.test(text)) {
    const concrete = segmentsFor(text, /\b(?:concrete|slab|driveway|patio)\b/i);
    if (!hasAreaIn(concrete) && !hasUnitIn(concrete, "cy|cubic\\s+yards?")) {
      add(
        "concrete-area.v1",
        "What are the slab dimensions (length × width)?",
        "Concrete volume cannot be derived without the footprint.",
      );
    }
    if (!/\b\d+(?:\.\d+)?\s*(?:in|inch|inches|")\s*thick\b/i.test(concrete) && !/\bthickness\b/i.test(concrete)) {
      add(
        "concrete-thickness.v1",
        "How thick should the concrete be?",
        "Thickness multiplies directly into cubic yards ordered.",
      );
    }
  }

  if (/\bfence\b/i.test(text)) {
    const fence = segmentsFor(text, /\bfence\b/i);
    if (!hasUnitIn(fence, "lf|linear\\s+(?:feet|foot)")) {
      add(
        "fence-length.v1",
        "How many linear feet of fence?",
        "Panels, posts, and concrete are counted from fence length.",
      );
    }
    if (!/\b\d+(?:\.\d+)?\s*(?:ft|feet|foot|')\s*(?:high|tall)\b/i.test(fence)) {
      add(
        "fence-height.v1",
        "How tall should the fence be?",
        "Height changes panel/post sizing and material quantities.",
      );
    }
  }

  if (/\b(?:flooring|laminate|hardwood|vinyl plank|lvp)\b/i.test(text)
    && !hasAreaIn(segmentsFor(text, /\b(?:flooring|laminate|hardwood|vinyl plank|lvp)\b/i))) {
    add(
      "flooring-area.v1",
      "How many square feet of flooring?",
      "Flooring, underlayment, and trim quantities scale with area.",
    );
  }

  if (questions.length === 0 && quantities.length === 0
    && /\b(?:build|install|replace|remodel|repair|add)\b/i.test(text)) {
    add(
      "scope-dimensions-or-count.v1",
      "What are the dimensions or count for this work?",
      "No quantity signal was found in the scope, so quantities would be defaults rather than measurements.",
    );
  }

  return questions;
}

function roundingIncrementFor(unit: string): number {
  const normalized = unit.trim().toUpperCase();
  if (normalized === "HR") return 0.5;
  return 1;
}

function defaultWastePercentFor(unit: string): number {
  const normalized = unit.trim().toUpperCase();
  // Labor/time and whole-job lines carry no material waste allowance.
  if (normalized === "HR" || normalized === "JOB") return 0;
  return DEFAULT_WASTE_PERCENT;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function formatNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : String(round2(value));
}

/**
 * Step-by-step waste/overage math for one quantity line. The draft
 * quantity stays the base (job) quantity; totalQuantity is the
 * purchase quantity after waste and rounding up, shown for review —
 * never silently substituted into the estimate.
 */
export function computeQuantityMath(
  baseQuantity: number,
  unit: string,
  options: { wastePercent?: number } = {},
): QuantityMath {
  const safeBase = Number.isFinite(baseQuantity) && baseQuantity > 0 ? baseQuantity : 0;
  const wastePercent = options.wastePercent ?? defaultWastePercentFor(unit);
  const wasteQuantity = round2(safeBase * (wastePercent / 100));
  const subtotalBeforeRounding = round2(safeBase + wasteQuantity);
  const roundingIncrement = roundingIncrementFor(unit);
  const totalQuantity = round2(Math.ceil(subtotalBeforeRounding / roundingIncrement) * roundingIncrement);
  const steps = [
    `Base quantity: ${formatNumber(safeBase)} ${unit}`,
    wastePercent > 0
      ? `Waste/overage ${formatNumber(wastePercent)}%: +${formatNumber(wasteQuantity)} ${unit} → ${formatNumber(subtotalBeforeRounding)} ${unit}`
      : `Waste/overage: none for ${unit} lines → ${formatNumber(subtotalBeforeRounding)} ${unit}`,
    `Round up to whole ${formatNumber(roundingIncrement)} ${unit}: ${formatNumber(totalQuantity)} ${unit} total`,
  ];
  return {
    baseQuantity: safeBase,
    unit,
    wastePercent,
    wasteQuantity,
    subtotalBeforeRounding,
    roundingIncrement,
    totalQuantity,
    steps,
  };
}

/**
 * Recalculate the math when the reviewed item is swapped: the base
 * (job) quantity is preserved, the swapped item's unit drives the
 * waste default and rounding.
 */
export function recalculateQuantityMathForSwap(
  math: QuantityMath,
  swapped: { unit: string; wastePercent?: number },
): QuantityMath {
  return computeQuantityMath(math.baseQuantity, swapped.unit, { wastePercent: swapped.wastePercent });
}
