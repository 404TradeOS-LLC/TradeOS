import { round2 } from "./formulas";

/**
 * Manual contractor-entered discount / stated total (Lane A, Dec 26
 * 2026 — Billy's Crowell pattern: 9 labor lines, 27h × $30 = $810,
 * stated total $800).
 *
 * This is a NEW, distinct path from the Athena stated-total parser
 * (`statedTotal.ts`, §12): that path stays deterministic and refuses
 * any variance ≠ $0 for Athena/imported totals, untouched. Here the
 * contractor themselves, in the builder, either enters a discount
 * amount or enters a stated (pre-tax) total and the discount is
 * derived as `grossPreTaxSellPrice − statedTotal`. Lines and hours
 * are preserved exactly; the customer-facing label is "Discount"
 * (−$10.00); the internal variance against a manually stated total
 * is shown honestly when later line edits move the total.
 *
 * Semantics:
 * - The discount is a fixed dollar amount applied to the pre-tax
 *   sell price (after overhead + markup/margin). Tax is then
 *   allocated on the discounted taxable share, so tax never charges
 *   on discounted dollars.
 * - A manually stated total is the desired PRE-TAX total. With 0%
 *   tax (Crowell) it is the final total; with tax set, tax is added
 *   on top and the builder says so next to the field.
 * - Negative discounts (a surcharge) are refused — markup is the
 *   surcharge path. A stated total above the gross sell price is
 *   refused for the same reason. Over-discount (discount > gross
 *   pre-tax sell price, i.e. a negative total) is refused, never
 *   clamped silently. Discount = gross is allowed (total $0).
 * - Later line/pricing edits keep the fixed discount amount and
 *   recompute the total; if an edit would make the discount exceed
 *   the new gross sell price, that edit is refused with a clear
 *   error (reduce the discount first) instead of silently clamping
 *   or going negative. Re-entering the stated total re-derives the
 *   discount against the new lines.
 * - Manual discount is refused on `pricingBasis: "stated-total"`
 *   (Athena) estimates: their lines must sum to the stated total
 *   (§3/§12) and a discount would break that invariant invisibly.
 *
 * Dark handling: behind ESTIMATE_MANUAL_DISCOUNT_ENABLED (default
 * OFF, exact "true" only — same posture as the Athena dark flags).
 * The flag gates SETTING a discount/stated total; a discount already
 * stored always applies in recalculation so totals keep footing if
 * the flag is turned back off, and clearing a discount to $0 stays
 * allowed while dark.
 */

export const MANUAL_DISCOUNT_FLAG = "ESTIMATE_MANUAL_DISCOUNT_ENABLED";

export function isManualDiscountEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[MANUAL_DISCOUNT_FLAG] === "true";
}

/** Customer-facing label, everywhere the discount renders. */
export const DISCOUNT_LABEL = "Discount";

/**
 * Decimal(14, 2) column bound, matching Lane B's MAX_ESTIMATE_MONEY
 * for estimate money fields. Values must be finite and inside it in
 * the controller AND the service — z.coerce would otherwise accept
 * the string "Infinity" (Lane B finding).
 */
export const MAX_MANUAL_DISCOUNT = 999_999_999_999.99;

export type ManualDiscountResolution =
  | { ok: true; discountAmount: number; manualStatedTotal: number | null }
  | { ok: false; message: string };

function money(value: number): string {
  return `$${value.toFixed(2)}`;
}

/** Finite, in-bounds, cent-normalized money, or null when unusable. */
export function normalizeManualMoney(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > MAX_MANUAL_DISCOUNT) {
    return null;
  }
  return round2(value);
}

/**
 * Resolve a contractor's discount entry against the current gross
 * pre-tax sell price. Exactly one of `discountAmount` /
 * `manualStatedTotal` carries the entry; `manualStatedTotal: null`
 * with no discount clears the anchor only (handled by the caller —
 * this resolver is for entries that set money).
 */
export function resolveManualDiscount(input: {
  grossPreTaxTotalPrice: number;
  discountAmount?: number | null;
  manualStatedTotal?: number | null;
}): ManualDiscountResolution {
  const gross = round2(input.grossPreTaxTotalPrice);
  if (!Number.isFinite(gross) || gross < 0) {
    return { ok: false, message: "The estimate sell price is not a usable number, so no discount can be applied. Review the line items and pricing first." };
  }
  const hasDiscount = input.discountAmount !== undefined && input.discountAmount !== null;
  const hasStated = input.manualStatedTotal !== undefined && input.manualStatedTotal !== null;
  if (hasDiscount && hasStated) {
    return { ok: false, message: "Enter either a discount amount or a stated total, not both." };
  }
  if (hasStated) {
    const stated = normalizeManualMoney(input.manualStatedTotal);
    if (stated === null) {
      return { ok: false, message: "The stated total must be a finite amount of $0 or more." };
    }
    if (stated > gross) {
      return {
        ok: false,
        message: `The stated total ${money(stated)} is above the current sell price ${money(gross)} before tax. A stated total can only discount the sell price down — use markup to raise the price, or correct the stated total.`,
      };
    }
    return { ok: true, discountAmount: round2(gross - stated), manualStatedTotal: stated };
  }
  const discount = normalizeManualMoney(input.discountAmount ?? 0);
  if (discount === null) {
    return { ok: false, message: "The discount must be a finite amount of $0 or more. Negative discounts (surcharges) are not supported — use markup to raise the price." };
  }
  if (discount > gross) {
    return {
      ok: false,
      message: `The discount ${money(discount)} exceeds the sell price ${money(gross)} before tax, which would make the total negative. Reduce the discount to ${money(gross)} or less.`,
    };
  }
  return { ok: true, discountAmount: discount, manualStatedTotal: null };
}

/**
 * Recalculation guard: a stored discount must never exceed the
 * current gross pre-tax sell price. Returns the refusal message, or
 * null when the discount fits. A non-finite/negative stored value
 * (legacy/corrupt row) is also a refusal, never silently applied.
 */
export function manualDiscountRefusal(discountAmount: number, grossPreTaxTotalPrice: number): string | null {
  if (!Number.isFinite(discountAmount) || discountAmount < 0 || discountAmount > MAX_MANUAL_DISCOUNT) {
    return "This estimate carries an invalid discount amount. Clear the discount in the Price step before continuing.";
  }
  const gross = round2(grossPreTaxTotalPrice);
  if (round2(discountAmount) > gross) {
    return `This change would make the ${money(round2(discountAmount))} discount exceed the sell price ${money(gross)} before tax. Reduce or clear the discount in the Price step first, then make this change.`;
  }
  return null;
}

/**
 * Internal variance against a manually stated total:
 * `stated − current pre-tax total`. $0.00 right after entry; line
 * edits afterwards move it and the builder shows it honestly.
 */
export function manualStatedTotalVariance(manualStatedTotal: number | null, preTaxTotalPrice: number): number | null {
  if (manualStatedTotal === null || !Number.isFinite(manualStatedTotal)) return null;
  return round2(manualStatedTotal - preTaxTotalPrice);
}
