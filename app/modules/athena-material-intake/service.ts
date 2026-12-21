import { scoreNameMatch } from "../ai-estimate-assist/nameMatching";
import { SUPPLIER_PRICES_47802 } from "../costbook/supplierPrices47802";
import type { SupplierPriceObservation } from "../costbook/supplierPrices47802";
import type {
  DraftMaterialLine,
  DraftMaterialList,
  ExtractedMaterialItem,
  MaterialIntakeExtraction,
} from "./types";

/** AIE-003 D1: supplier material prices are current for 90 days. */
export const MATERIAL_PRICE_CURRENT_DAYS = 90;
export const DEFAULT_WASTE_PCT = 10;
export const LOW_CONFIDENCE_THRESHOLD = 0.7;
/** Same acceptance bar the estimate-assist name matcher uses. */
export const MIN_COSTBOOK_MATCH_SCORE = 75;

export const STALE_LABEL = "stale price — confirm before quoting";
export const UNVERIFIED_LABEL = "unverified — reference data, confirm before quoting";
export const UNMATCHED_LABEL = "no Costbook match — unpriced, needs manual pricing";
export const LOW_CONFIDENCE_LABEL = "low extraction confidence — verify quantity";

function ageDays(observedAt: string, now: Date): number {
  const observed = new Date(`${observedAt}T00:00:00Z`).getTime();
  return Math.floor((now.getTime() - observed) / 86_400_000);
}

function bestCostbookMatch(
  description: string,
  observations: readonly SupplierPriceObservation[],
): SupplierPriceObservation | null {
  let best: SupplierPriceObservation | null = null;
  let bestScore = 0;
  for (const observation of observations) {
    const score = Math.max(
      scoreNameMatch(description, observation.materialName),
      scoreNameMatch(description, observation.productName),
    );
    if (score > bestScore) {
      best = observation;
      bestScore = score;
    }
  }
  return bestScore >= MIN_COSTBOOK_MATCH_SCORE ? best : null;
}

function draftLine(
  item: ExtractedMaterialItem,
  observations: readonly SupplierPriceObservation[],
  now: Date,
): DraftMaterialLine {
  const wastePct = item.wastePct ?? DEFAULT_WASTE_PCT;
  const quantityWithWaste = Math.ceil(item.quantity * (1 + wastePct / 100));
  const labels: string[] = [];
  if (item.confidence < LOW_CONFIDENCE_THRESHOLD) labels.push(LOW_CONFIDENCE_LABEL);

  const match = bestCostbookMatch(item.description, observations);
  if (!match) {
    labels.push(UNMATCHED_LABEL);
    return {
      description: item.description,
      quantity: item.quantity,
      unit: item.unit,
      wastePct,
      quantityWithWaste,
      priceState: "unmatched",
      unitPrice: null,
      priceUnit: null,
      lineTotal: null,
      costbookTrace: null,
      labels,
    };
  }

  const age = ageDays(match.observedAt, now);
  const stale = age > MATERIAL_PRICE_CURRENT_DAYS;
  if (stale) labels.push(STALE_LABEL, UNVERIFIED_LABEL);

  return {
    description: item.description,
    quantity: item.quantity,
    unit: item.unit,
    wastePct,
    quantityWithWaste,
    priceState: stale ? "stale" : "current",
    unitPrice: match.price,
    priceUnit: match.unit,
    lineTotal: Math.round(quantityWithWaste * match.price * 100) / 100,
    costbookTrace: {
      supplier: match.supplier,
      productKey: match.productKey,
      productName: match.productName,
      observedAt: match.observedAt,
      ageDays: age,
    },
    labels,
  };
}

/**
 * Build a review-only draft material list from an extraction. Pure and
 * read-only: prices come only from Costbook supplier observations, stale
 * lines are labelled, unmatched lines stay unpriced, and nothing is
 * written to any estimate, customer, or invoice record.
 */
export function buildDraftMaterialList(
  extraction: MaterialIntakeExtraction,
  options: { now?: Date; observations?: readonly SupplierPriceObservation[] } = {},
): DraftMaterialList {
  const now = options.now ?? new Date();
  const observations = options.observations ?? SUPPLIER_PRICES_47802;
  const lines = extraction.items.map((item) => draftLine(item, observations, now));
  return {
    source: extraction.source,
    requiresReview: true,
    customerFacing: false,
    lines,
    unquantifiedNotes: extraction.unquantifiedNotes,
    pricedSubtotal:
      Math.round(lines.reduce((sum, line) => sum + (line.lineTotal ?? 0), 0) * 100) / 100,
    unpricedLineCount: lines.filter((line) => line.priceState === "unmatched").length,
    staleLineCount: lines.filter((line) => line.priceState === "stale").length,
  };
}
