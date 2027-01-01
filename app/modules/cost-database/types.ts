import type { CostDataProvenanceStatus } from "../costbook/provenance";
import type { CatalogPriceFreshness } from "../costbook/catalogPriceFreshness";

export interface CreateDivisionInput {
  orgId?: string;
  code: string;
  name: string;
  sortOrder?: number;
}

export interface CreateCategoryInput {
  divisionId: string;
  code: string;
  name: string;
  sortOrder?: number;
}

export interface CreateSubcategoryInput {
  categoryId: string;
  code: string;
  name: string;
  sortOrder?: number;
}

export interface CreateCostItemInput {
  orgId: string;
  subcategoryId: string;
  code: string;
  name: string;
  unitOfMeasure: string;
  productionRate?: number;
  laborRateId?: string;
  materialId?: string;
  equipmentId?: string;
  subcontractorId?: string;
  notes?: string;
}

export type UpdateCostItemInput = Partial<Omit<CreateCostItemInput,
  "orgId" | "subcategoryId" | "productionRate" | "laborRateId" | "materialId" | "equipmentId" | "subcontractorId"
>> & {
  productionRate?: number | null;
  laborRateId?: string | null;
  materialId?: string | null;
  equipmentId?: string | null;
  subcontractorId?: string | null;
  isActive?: boolean;
};

export interface CostItemDTO {
  id: string;
  orgId: string | null;
  subcategoryId: string;
  code: string;
  name: string;
  unitOfMeasure: string;
  productionRate: number | null;
  laborRateId: string | null;
  materialId: string | null;
  equipmentId: string | null;
  subcontractorId: string | null;
  isActive: boolean;
  /**
   * Where this row came from. Absent for rows owned by the caller's org.
   * "knowledge-reference" rows are read-only shared Knowledge Engine
   * reference data (beta item #5): no org id, no DB row behind the
   * `knowledge:` id, and the UI must not offer edit, deactivate, or
   * add-to-estimate on them. Additive and optional so existing org rows
   * serialize exactly as before.
   */
  source?: "organization" | "knowledge-reference";
  /** Trust state of a reference row's pricing; absent on org rows. */
  provenanceStatus?: CostDataProvenanceStatus;
  /** Knowledge Engine total unit cost for a reference row; null when the corpus carries no usable price. */
  referenceUnitCost?: number | null;
  /**
   * D1/D2 price-freshness signal (issue #518), present on search results
   * (the assembly-catalog mapping source): supplier price current 90
   * days, labor rate 12 months; stale/unverified carry the D2
   * confirm-before-quoting label. Null when no dated price backs the
   * item; absent on paths that do not evaluate it.
   */
  priceFreshness?: CatalogPriceFreshness | null;
  /**
   * ISO date the pricing behind this row was last observed/updated, when
   * known (org rows: material lastPriceUpdate when material is the sole
   * priced component; reference rows: corpus
   * sourceDate). Null/absent means no recorded price date — consumers
   * (Athena D1/D2) must label it unverified, never fresh.
   */
  priceAsOf?: string | null;
}

export interface UnitCostBreakdown {
  /**
   * True when at least one component actually prices this item (a material
   * record — even an explicitly recorded $0 — an active labor rate with a
   * production rate, or equipment with a production rate). False means
   * UNPRICED: totalUnitCost is 0 only because nothing contributed, and it
   * must never be saved as a $0 price. A subcontractor link alone carries
   * no rate, so subcontractor-only items are unpriced.
   */
  priced: boolean;
  /** D1/D2 freshness of the dated price legs; null when no dated leg backs the item. */
  priceFreshness?: CatalogPriceFreshness | null;
  /** Price date from the same snapshot as the breakdown; null = undated (label unverified). */
  priceAsOf?: string | null;
  laborCostPerUnit: number;
  materialCostPerUnit: number;
  equipmentCostPerUnit: number;
  totalUnitCost: number;
}

/**
 * Per-resolution assumption overrides (DEV-17 S10). Passed by the assemblies
 * service from an installed assembly's stored overrides; never persisted on
 * the CostItem itself. wasteFactorPct replaces the mapped Material's own
 * waste % on the material leg; productionRateFactor multiplies the mapped
 * CostItem's productionRate on the labor/equipment legs.
 */
export interface UnitCostOverrides {
  wasteFactorPct?: number;
  productionRateFactor?: number;
}

export interface BulkImportCostItemRow {
  subcategoryId: string;
  code: string;
  name: string;
  unitOfMeasure: string;
  productionRate?: number;
  laborRateId?: string;
  materialId?: string;
  equipmentId?: string;
}

export interface BulkImportResult {
  created: number;
  errors: { row: number; message: string }[];
}
