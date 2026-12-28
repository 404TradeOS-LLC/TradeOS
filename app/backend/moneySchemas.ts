import { z } from "zod";

/**
 * Shared money-field schemas for the money routers (whole-app audit
 * Dec 27, lane 03 finding 3 + lane 06 F8/F14).
 *
 * Rules:
 * - JSON body money/quantity/percent fields are real numbers, never
 *   coerced: `z.coerce.number()` turns "10", true, null, and "" into
 *   numbers, so a drifted or crafted payload silently becomes money.
 *   Query-string schemas keep coercion (query values are strings);
 *   body schemas use these.
 * - Dollar amounts that land on an invoice/payment/proposal surface
 *   are cent-exact: a fractional cent (10.005) is a 400, not a silent
 *   rounding decision made by a later layer. Per-unit costs that can
 *   legitimately carry sub-cent precision (estimate/CO unitCost from
 *   catalog rates) use `finiteNonnegative` instead and are rounded
 *   only where a total is formed.
 */

export function isCentExact(value: number): boolean {
  if (!Number.isFinite(value)) return false;
  const cents = value * 100;
  // Tolerance scales with magnitude: at Decimal(14,2) scale
  // (134218992.83) float multiplication error alone is ~2e-6 cents,
  // while a true fractional cent is 0.5 cents away at any scale.
  const tolerance = 1e-6 + Math.abs(cents) * Number.EPSILON * 8;
  return Math.abs(cents - Math.round(cents)) <= tolerance;
}

const centExact = { message: "must be a whole number of cents (at most two decimal places)" };

/** Dollar amount > 0, cent-exact (e.g. a recorded payment). */
export const positiveMoney = z.number().finite().positive().refine(isCentExact, centExact);

/** Dollar amount >= 0, cent-exact (e.g. proposal prices, CO amount). */
export const nonnegativeMoney = z.number().finite().nonnegative().refine(isCentExact, centExact);

/** Finite number >= 0 with sub-cent precision allowed (unit costs). */
export const finiteNonnegative = z.number().finite().nonnegative();

/** Finite number > 0 (quantities). */
export const finitePositive = z.number().finite().positive();

/** Signed dollar amount, cent-exact (credit change orders are negative). */
export const signedMoney = z.number().finite().refine(isCentExact, centExact);

/** Finite signed number with sub-cent precision (credit unit costs). */
export const finiteSigned = z.number().finite();
