import type { EstimateLineItem, EstimateLinePriceReadiness } from "./api";

/**
 * Price-readiness summary for the estimate Price stage (DES-10-F3).
 * Pure presentation logic over the `priceReadiness` signal the detail
 * endpoint attaches per line; it never re-derives freshness itself.
 */

/**
 * Gross-margin percentage below which the Price stage flags low margin.
 * The estimate's margin is computed by the existing running-totals math
 * (gross profit / pre-tax total); this is a display threshold only, not a
 * pricing policy — nothing is repriced and finalization is not blocked.
 * 10% is the floor below which a job's gross margin leaves no room for
 * estimating error, callbacks, or overhead drift on a typical TradeOS job.
 */
export const LOW_GROSS_MARGIN_THRESHOLD_PCT = 10;

export function isLowGrossMargin(marginPct: number): boolean {
  return Number.isFinite(marginPct) && marginPct < LOW_GROSS_MARGIN_THRESHOLD_PCT;
}

/**
 * Stated-total path (fix-list item 17, part 2; design §4, §6): the label
 * every owner-stated line and total carries, and the note shown in place
 * of the Low-margin badge for stated-total labor-only estimates.
 */
export const OWNER_STATED_LABEL = "Contractor-stated — confirm before quoting";
export const OWNER_STATED_MARGIN_NOTE = "Contractor rate — margin not applicable";

/**
 * Whether the Low-margin badge is suppressed (design §6): for a
 * stated-total estimate whose every line is an owner-stated labor line,
 * the contractor's rate IS the price, and the system holds no separate
 * cost basis (wage, burden) from which a margin could be computed.
 * Margin is undefined from the system's perspective, not zero. The
 * stored marginPct stays 0 in data — no math change, no repricing.
 * Mixed estimates keep the existing flag.
 */
export function isStatedTotalLaborOnly(
  pricingBasis: string | undefined | null,
  lineItems: ReadonlyArray<PriceReadinessLine>,
): boolean {
  return (
    pricingBasis === "stated-total" &&
    lineItems.length > 0 &&
    lineItems.every((line) => line.priceReadiness === "owner-stated" && line.costType === "labor")
  );
}

/**
 * Stated-total variance (design §3): statedTotal − Σ lineAmounts,
 * round2 cents. The line sum is the estimate's subtotalCost — NOT
 * totalPrice, which adds overhead/markup/tax on top. The backend
 * finalize gate compares against subtotalCost; the builder must use
 * the same basis or it reports a variance the gate does not see (and
 * vice versa) whenever markup/overhead/tax is non-zero (Lane B,
 * Dec 26 job-add audit).
 */
export function statedTotalVariance(statedTotal: number, lineSum: number): number {
  return Math.round((statedTotal - lineSum) * 100) / 100;
}

export type PriceReadinessLine = Pick<
  EstimateLineItem,
  "priceReadiness" | "costType" | "description" | "unitOfMeasure" | "lineCost"
>;

/**
 * Whether a saved line is an allowance line (DES-10 Price-stage allowance
 * signals). An allowance is a lump-sum line: the measurement contract
 * defines the allowance takeoff family as a priced lump sum, never a
 * measured quantity (`familyForUnit("LS") === "allowance"` in
 * `app/modules/assemblies-database/measurement.ts`), and the web-side unit
 * normalizer maps the ALLOWANCE alias onto LS
 * (`normalizeUnit` in `@/components/costbook/assembly-catalog-model`).
 * This is the estimate-side allowance: the F8 proposal allowances live on
 * a Proposal, which does not exist yet at Price stage, so they are not the
 * source for this signal.
 *
 * Limitation, stated plainly: the Figma Price frame (378:442) separates
 * its two allowance rows (Permit allowance, Jobsite cleanup) from its six
 * priced work lines by role, and four of those six work lines are also
 * lump-sum units — estimate data carries no allowance flag that records
 * that role distinction. The signal therefore covers lump-sum lines as
 * the codebase's allowance family, and says so in the UI.
 */
export function isAllowanceLine(line: Pick<EstimateLineItem, "unitOfMeasure">): boolean {
  const normalized = line.unitOfMeasure
    .trim()
    .toUpperCase()
    .replace(/[._-]/g, " ")
    .replace(/\s+/g, " ");
  return normalized === "LS" || normalized === "LUMP SUM" || normalized === "ALLOWANCE";
}

export interface PriceReadinessCounts {
  missing: number;
  toReview: number;
  /**
   * Lines the readiness lookup never evaluated (priceReadiness undefined):
   * the lookup failed for the estimate, so no supplier-price signal exists
   * for them. Distinct from `null`, which means no supplier price backs
   * the line and no signal applies.
   */
  unchecked: number;
}

export interface PriceReadinessSummary {
  total: number;
  missing: number;
  unverified: number;
  /** warn / refresh / reject lines: dated prices past their review window. */
  stale: number;
  /** Lines whose price needs a review: unverified + stale. */
  toReview: number;
  /** Lines the readiness lookup never evaluated (priceReadiness undefined). */
  unchecked: number;
  /** Lines whose supplier price is current (priceReadiness "current"). */
  supplierCurrent: number;
  /**
   * Lines with no supplier evidence behind the price (priceReadiness
   * null): no supplier price backs the line, so no supplier signal
   * applies. Null does NOT establish a regional pricing basis —
   * deriveLinePriceReadiness returns null whenever a priced line has no
   * backing material dates, including manually priced custom lines
   * (custom unit costs entered directly, with no regional calculation)
   * and lines whose source was deleted. Distinct from `unchecked`,
   * where the lookup failed.
   */
  noSupplierEvidence: number;
  /** Descriptions of lines with no recorded price, in estimate order. */
  missingLines: string[];
  /** Descriptions of lines whose price needs a review, in estimate order. */
  toReviewLines: string[];
  /** Descriptions of lines the readiness lookup never evaluated, in estimate order. */
  uncheckedLines: string[];
  /** Descriptions of lines whose supplier price is current, in estimate order. */
  supplierCurrentLines: string[];
  /** Descriptions of lines with no supplier evidence behind the price, in estimate order. */
  noSupplierEvidenceLines: string[];
  /**
   * Stated-total path (fix-list item 17, part 2; design §4): lines whose
   * price is a contractor-stated rate (priceReadiness "owner-stated").
   * Counted here, never under `noSupplierEvidence` — the Price stage
   * shows "Contractor-stated rate" for these lines instead of "no
   * supplier evidence".
   */
  ownerStated: number;
  /** Descriptions of contractor-stated-rate lines, in estimate order. */
  ownerStatedLines: string[];
  /** Per cost-type counts, for the direct-cost breakdown groups. */
  byCostType: Record<string, PriceReadinessCounts>;
  /** Lump-sum (allowance) lines. */
  allowances: number;
  /** Sum of allowance line costs in dollars; null when any is invalid. */
  allowanceTotal: number | null;
  /** Allowance lines with no amount recorded (lineCost not a positive finite number). */
  unsetAllowances: number;
  /** Descriptions of allowance lines, in estimate order. */
  allowanceLines: string[];
  /** Descriptions of unset allowance lines, in estimate order. */
  unsetAllowanceLines: string[];
  /** Per cost-type allowance counts, for the direct-cost breakdown groups. */
  allowancesByCostType: Record<string, number>;
}

const EMPTY_COUNTS: PriceReadinessCounts = { missing: 0, toReview: 0, unchecked: 0 };

export function priceReadinessCountsFor(
  summary: PriceReadinessSummary,
  costType: string,
): PriceReadinessCounts {
  return summary.byCostType[costType] ?? EMPTY_COUNTS;
}

export function allowanceCountFor(summary: PriceReadinessSummary, costType: string): number {
  return summary.allowancesByCostType[costType] ?? 0;
}

export function summarizePriceReadiness(
  lineItems: ReadonlyArray<PriceReadinessLine>,
): PriceReadinessSummary {
  const summary: PriceReadinessSummary = {
    total: lineItems.length,
    missing: 0,
    unverified: 0,
    stale: 0,
    toReview: 0,
    unchecked: 0,
    supplierCurrent: 0,
    noSupplierEvidence: 0,
    ownerStated: 0,
    missingLines: [],
    toReviewLines: [],
    uncheckedLines: [],
    supplierCurrentLines: [],
    noSupplierEvidenceLines: [],
    ownerStatedLines: [],
    byCostType: {},
    allowances: 0,
    allowanceTotal: 0,
    unsetAllowances: 0,
    allowanceLines: [],
    unsetAllowanceLines: [],
    allowancesByCostType: {},
  };
  const allowanceCents: number[] = [];
  const countsFor = (costType: string): PriceReadinessCounts => {
    const existing = summary.byCostType[costType];
    if (existing) return existing;
    const created: PriceReadinessCounts = { missing: 0, toReview: 0, unchecked: 0 };
    summary.byCostType[costType] = created;
    return created;
  };
  for (const line of lineItems) {
    if (isAllowanceLine(line)) {
      // Lump-sum lines are the estimate-side allowances. Their amounts are
      // estimator-entered, not supplier-verified: a priced lump-sum line
      // carries no supplier signal (priceReadiness null), so without this
      // the Price stage never names them — the Figma Price frame lists
      // them as explicit allowance rows against the supported subtotal.
      summary.allowances += 1;
      summary.allowanceLines.push(line.description);
      summary.allowancesByCostType[line.costType] =
        (summary.allowancesByCostType[line.costType] ?? 0) + 1;
      if (!Number.isFinite(line.lineCost) || line.lineCost <= 0) {
        summary.unsetAllowances += 1;
        summary.unsetAllowanceLines.push(line.description);
      }
      allowanceCents.push(Math.round(line.lineCost * 100));
    }
    const readiness: EstimateLinePriceReadiness | null | undefined = line.priceReadiness;
    if (readiness === undefined) {
      // The readiness lookup failed for the estimate (getById returns lines
      // without the signal): these lines were never checked, so they must
      // not read as a completed omission check.
      summary.unchecked += 1;
      summary.uncheckedLines.push(line.description);
      countsFor(line.costType).unchecked += 1;
    } else if (readiness === "missing") {
      summary.missing += 1;
      summary.missingLines.push(line.description);
      countsFor(line.costType).missing += 1;
    } else if (readiness === "unverified" || readiness === "warn" || readiness === "refresh" || readiness === "reject") {
      summary.toReview += 1;
      if (readiness === "unverified") summary.unverified += 1;
      else summary.stale += 1;
      summary.toReviewLines.push(line.description);
      countsFor(line.costType).toReview += 1;
    } else if (readiness === "current") {
      summary.supplierCurrent += 1;
      summary.supplierCurrentLines.push(line.description);
    } else if (readiness === "owner-stated") {
      // Contractor-stated rate, not a supplier price: it is not
      // "no supplier evidence" and never counts toward it.
      summary.ownerStated += 1;
      summary.ownerStatedLines.push(line.description);
    } else if (readiness === null) {
      // No supplier price backs the line, so no supplier signal applies
      // — and no regional basis is asserted either. Null only means the
      // line has no backing material dates: that covers manually priced
      // custom lines and lines whose source was deleted as well as any
      // line genuinely priced on a regional basis. Not a failure and not
      // unverified — the line simply has no supplier evidence.
      summary.noSupplierEvidence += 1;
      summary.noSupplierEvidenceLines.push(line.description);
    }
  }
  // Cent-safe total, mirroring groupSavedDirectCosts: an invalid line cost
  // makes the total unavailable rather than silently becoming zero.
  const allowanceCentsSum = allowanceCents.reduce((total, amount) => total + amount, 0);
  summary.allowanceTotal =
    allowanceCents.every(Number.isSafeInteger) && Number.isSafeInteger(allowanceCentsSum)
      ? allowanceCentsSum / 100
      : null;
  return summary;
}
