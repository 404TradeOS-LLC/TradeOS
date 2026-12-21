/**
 * Visible waste/overage math for Athena draft quantity lines.
 * Mirrors app/modules/ai-estimate-assist/askFirst.ts computeQuantityMath
 * so the review card can recalculate instantly when the estimator edits
 * the base quantity or swaps the target item (new unit drives the waste
 * default and rounding). The draft quantity stays the base quantity;
 * totalQuantity is the purchase quantity shown for review.
 * See docs/modules/ai-estimate-assist.md (ask-first + waste math).
 */
export interface QuantityMath {
  baseQuantity: number;
  unit: string;
  wastePercent: number;
  wasteQuantity: number;
  subtotalBeforeRounding: number;
  roundingIncrement: number;
  totalQuantity: number;
  steps: string[];
}

export const DEFAULT_WASTE_PERCENT = 10;

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function formatNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : String(round2(value));
}

export function computeQuantityMath(
  baseQuantity: number,
  unit: string,
  options: { wastePercent?: number } = {},
): QuantityMath {
  const safeBase = Number.isFinite(baseQuantity) && baseQuantity > 0 ? baseQuantity : 0;
  const normalized = unit.trim().toUpperCase();
  const wastePercent = options.wastePercent
    ?? (normalized === "HR" || normalized === "JOB" ? 0 : DEFAULT_WASTE_PERCENT);
  const wasteQuantity = round2(safeBase * (wastePercent / 100));
  const subtotalBeforeRounding = round2(safeBase + wasteQuantity);
  const roundingIncrement = normalized === "HR" ? 0.5 : 1;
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
