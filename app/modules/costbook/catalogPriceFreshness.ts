/**
 * Catalog price-freshness surfacing (issue #518; AIE-003 D1/D2, founder
 * decision 2026-12-02).
 *
 * D1 windows: a supplier/material price is current for 90 days from its
 * recorded `lastPriceUpdate`; a labor rate is current for 12 months from
 * its last update. Past its window a price is STALE and must surface
 * labelled per D2 — never silently current, and never replaced with an
 * invented price. A material price with no recorded update date (or a
 * future/invalid one) is UNVERIFIED: its recency cannot be established,
 * so it carries the same confirm-before-quoting label family.
 *
 * This is a surfacing signal only. It never reprices, blocks install, or
 * drops a price into a gap; the estimator sees the label and decides.
 * Equipment/subcontractor legs have no dated price record in the schema,
 * so an item backed only by those (or by nothing — an allowance) returns
 * null: no freshness signal applies, and none is invented.
 */

export const SUPPLIER_PRICE_CURRENT_DAYS = 90;
export const LABOR_RATE_CURRENT_DAYS = 365;

export type CatalogPriceFreshnessState = "current" | "stale" | "unverified";

export interface CatalogPriceFreshness {
  state: CatalogPriceFreshnessState;
  /** D2 label for stale/unverified; plain current note otherwise. */
  label: string;
  /** Whole days since the material price update; null when undated/absent. */
  supplierPriceAgeDays: number | null;
  /** Whole days since the labor rate update; null when absent. */
  laborRateAgeDays: number | null;
}

export const STALE_PRICE_LABEL =
  "Stale price — unverified, reference data, confirm before quoting";
export const UNVERIFIED_PRICE_LABEL =
  "Unverified price — no dated supplier record, confirm before quoting";
export const CURRENT_PRICE_LABEL = "Price current";

export interface CatalogPriceFreshnessEvidence {
  /** True when a material price backs the item. */
  hasMaterialPrice: boolean;
  materialLastPriceUpdate: Date | null;
  /** Last labor-rate update; null when no labor rate backs the item. */
  laborRateUpdatedAt: Date | null;
}

function ageDays(from: Date, now: Date): number | null {
  const ms = now.getTime() - from.getTime();
  if (!Number.isFinite(ms) || ms < 0) return null;
  return Math.floor(ms / 86_400_000);
}

export function deriveCatalogPriceFreshness(
  evidence: CatalogPriceFreshnessEvidence,
  now: Date = new Date(),
): CatalogPriceFreshness | null {
  if (!evidence.hasMaterialPrice && evidence.laborRateUpdatedAt === null) {
    return null;
  }

  let state: CatalogPriceFreshnessState = "current";
  let supplierPriceAgeDays: number | null = null;
  let laborRateAgeDays: number | null = null;

  if (evidence.hasMaterialPrice) {
    supplierPriceAgeDays = evidence.materialLastPriceUpdate
      ? ageDays(evidence.materialLastPriceUpdate, now)
      : null;
    if (supplierPriceAgeDays === null) state = "unverified";
    else if (supplierPriceAgeDays > SUPPLIER_PRICE_CURRENT_DAYS) state = "stale";
  }

  if (evidence.laborRateUpdatedAt !== null) {
    laborRateAgeDays = ageDays(evidence.laborRateUpdatedAt, now);
    if (laborRateAgeDays === null) {
      if (state === "current") state = "unverified";
    } else if (laborRateAgeDays > LABOR_RATE_CURRENT_DAYS) {
      state = "stale";
    }
  }

  return {
    state,
    label:
      state === "stale"
        ? STALE_PRICE_LABEL
        : state === "unverified"
          ? UNVERIFIED_PRICE_LABEL
          : CURRENT_PRICE_LABEL,
    supplierPriceAgeDays,
    laborRateAgeDays,
  };
}
