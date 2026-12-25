export type CostItemCatalogRecord = {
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
   * Where this row came from. Absent for org-owned rows. "knowledge-reference"
   * rows are read-only shared Knowledge Engine reference data (beta item #5):
   * no org id, no DB row behind the `knowledge:` id — never offer edit,
   * deactivate, or add-to-estimate on them.
   */
  source?: "organization" | "knowledge-reference";
  /** Trust state of a reference row's pricing; absent on org rows. */
  provenanceStatus?: "documented" | "unverified-legacy" | "placeholder";
  /** Knowledge Engine total unit cost for a reference row; null when the corpus carries no usable price. */
  referenceUnitCost?: number | null;
  /**
   * D1/D2 price-freshness signal (#518) from cost-item search: supplier
   * price current 90 days, labor rate 12 months; stale/unverified carry
   * the confirm-before-quoting label. Null when no dated price backs
   * the item; absent when the path did not evaluate it (e.g. reuse
   * suggestions) — absence is not "current".
   */
  priceFreshness?: {
    state: "current" | "stale" | "unverified";
    label: string;
    supplierPriceAgeDays: number | null;
    laborRateAgeDays: number | null;
  } | null;
};

export type CostItemCreatePayload = {
  subcategoryId: string;
  code: string;
  name: string;
  unitOfMeasure: string;
  productionRate?: number;
  laborRateId?: string;
  materialId?: string;
  equipmentId?: string;
};

export type CostItemUpdatePayload = Omit<CostItemCreatePayload, "subcategoryId" | "productionRate" | "laborRateId" | "materialId" | "equipmentId"> & {
  productionRate?: number | null;
  laborRateId?: string | null;
  materialId?: string | null;
  equipmentId?: string | null;
};
export type CostItemCatalogFetcher = <T>(path: string, init?: RequestInit) => Promise<T>;

export function createCostItemCatalogRecord(fetcher: CostItemCatalogFetcher, payload: CostItemCreatePayload) {
  return fetcher<CostItemCatalogRecord>("/costbook/cost-items", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateCostItemCatalogRecord(fetcher: CostItemCatalogFetcher, id: string, payload: CostItemUpdatePayload) {
  return fetcher<CostItemCatalogRecord>(`/costbook/cost-items/${id}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export function deactivateCostItemCatalogRecord(fetcher: CostItemCatalogFetcher, id: string) {
  return fetcher<void>(`/costbook/cost-items/${id}`, { method: "DELETE" });
}
