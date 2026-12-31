import type { RegionalSupplierPriceObservationInput } from "./types";

/**
 * S082 — Carter catalog-only handling (explicit rule).
 *
 * Carter Lumber evidence is catalog-only: in the supplied regional bundle
 * all 670 Carter observations were unavailable (no public price returned),
 * so Carter rows prove catalog presence, never a price. Until a governed
 * Carter pricing source exists, a Carter observation that claims to be
 * priced — or that carries any price component at all — is rejected at
 * ingest rather than stored, so it can never be read back as pricing
 * evidence or promoted into Material.unitCost. Unavailable / not-listed /
 * needs-review Carter rows are preserved exactly as supplied; no price is
 * invented for them.
 *
 * This is a supplier-identity rule, matched on the tenant-local Supplier
 * name resolved server-side at ingest (never on caller-supplied text).
 * Removing a supplier from catalog-only handling is a governed decision
 * with its own evidence, not a data edit.
 */

export type SupplierEvidenceHandling = "catalog-only" | "priced-evidence";

export interface SupplierEvidenceHandlingVerdict {
  handling: SupplierEvidenceHandling;
  catalogOnly: boolean;
  /** Why, in reviewer-visible words. */
  reason: string;
  /**
   * Supplier evidence never auto-promotes into current Material cost for
   * any supplier; catalog-only rows are additionally barred from carrying
   * a price at all. Price promotion stays a separate governed decision.
   */
  pricePromotion: "never-auto-promote";
}

const CATALOG_ONLY_SUPPLIERS: readonly { pattern: RegExp; reason: string }[] = [
  {
    pattern: /\bcarter\b/i,
    reason:
      "Carter Lumber is catalog-only evidence: its regional observations returned no public price, so Carter rows prove catalog presence and never carry or promote a price.",
  },
];

export function supplierEvidenceHandling(
  supplierName: string | null | undefined,
): SupplierEvidenceHandlingVerdict {
  const name = supplierName?.trim() ?? "";
  const match = CATALOG_ONLY_SUPPLIERS.find((entry) => entry.pattern.test(name));
  if (match) {
    return {
      handling: "catalog-only",
      catalogOnly: true,
      reason: match.reason,
      pricePromotion: "never-auto-promote",
    };
  }
  return {
    handling: "priced-evidence",
    catalogOnly: false,
    reason: "Supplier observations may carry priced evidence; promotion into Material cost still requires a separate governed decision.",
    pricePromotion: "never-auto-promote",
  };
}

const PRICE_FIELDS = [
  "regularPrice",
  "salePrice",
  "rebatePrice",
  "effectivePrice",
  "normalizedUnitPrice",
] as const;

/**
 * Returns a reviewer-visible violation when a catalog-only supplier's
 * observation claims a price, or null when the row may be stored.
 */
export function catalogOnlyObservationViolation(
  supplierName: string | null | undefined,
  observation: Pick<
    RegionalSupplierPriceObservationInput,
    "observationKey" | "priceStatus" | (typeof PRICE_FIELDS)[number]
  >,
): string | null {
  const verdict = supplierEvidenceHandling(supplierName);
  if (!verdict.catalogOnly) return null;
  if (observation.priceStatus === "priced") {
    return `Observation ${observation.observationKey} is priced, but ${verdict.reason}`;
  }
  const pricedField = PRICE_FIELDS.find((field) => observation[field] != null);
  if (pricedField) {
    return `Observation ${observation.observationKey} carries ${pricedField} for a catalog-only supplier; ${verdict.reason}`;
  }
  return null;
}
