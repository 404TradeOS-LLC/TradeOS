import "server-only";
import { apiFetch } from "@/lib/api";
import { buildCostbookQuery, type CostbookListParams } from "@/lib/costbook-query";
import type { CatalogPage } from "@/lib/api";

export interface CostbookAssembly {
  id: string;
  orgId: string | null;
  code: string;
  name: string;
  unitOfMeasure: string;
  description: string | null;
  isTemplate: boolean;
  isActive: boolean;
  installedRecipeId?: string | null;
  installedRecipeVersion?: number | null;
  installedAt?: string | null;
  currentRecipeVersion?: number | null;
  updateAvailable?: boolean;
  /**
   * Where this row came from. Absent for org-owned rows. "knowledge-reference"
   * rows are read-only shared Knowledge Engine reference data (beta item #5):
   * no org id, no DB row behind the `knowledge:` id — never offer edit,
   * deactivate, install, or add-to-estimate on them.
   */
  source?: "organization" | "knowledge-reference";
  /** Trust state of a reference row's pricing; absent on org rows. */
  provenanceStatus?: "documented" | "unverified-legacy" | "placeholder";
  /** Absolute waste % override for this install (null = recipe/mapped-item defaults). DEV-17 S10. */
  wasteOverridePct: number | null;
  /** Production-rate factor override for this install (null = recipe default, 1.0). DEV-17 S10. */
  productionRateFactor: number | null;
}

export interface CostbookAssemblyItem {
  id: string;
  assemblyId: string;
  costItemId: string | null;
  childAssemblyId: string | null;
  quantityPerUnit: number;
  sortOrder: number;
  componentType: "cost_item" | "assembly";
  componentCode: string;
  componentName: string;
  componentUnitOfMeasure: string;
}

export interface CostbookAssemblyUnitCost {
  unitCost: number;
  componentCount: number;
}

export type CostbookPriceConfidence = "VERIFIED" | "HIGH" | "MEDIUM" | "LOW" | "ASSUMED" | "STALE";
export type CostbookPriceFreshness = "current" | "warn" | "refresh" | "reject";
export type CostbookPriceEvidenceTier =
  | "ACTUAL_CONTRACTOR_PURCHASE"
  | "NEGOTIATED_SUPPLIER_PRICE"
  | "AUTHORIZED_LOCAL_SUPPLIER_PRICE"
  | "COMMERCIAL_COUNTY_PRICE"
  | "RECENT_RETAIL_VALIDATION"
  | "REGIONAL_MODEL"
  | "NATIONAL_MODEL";

export interface CostbookResolvedPriceAlternative {
  id: string;
  price: number;
  currency: string;
  unit: string;
  evidenceTier: CostbookPriceEvidenceTier;
  confidence: CostbookPriceConfidence;
  freshness: CostbookPriceFreshness;
  observedAt: string;
  supplierName: string | null;
  storeName: string | null;
  marketCode: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  source: string;
  sourceUrl: string | null;
  verifiedVsInferred: "observed" | "inferred";
  score: number;
}

export interface CostbookResolvedPrice {
  canonicalMaterialKey: string;
  selectedPrice: number;
  currency: string;
  unit: string;
  source: string;
  supplierName: string | null;
  storeName: string | null;
  marketCode: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  observedAt: string;
  confidence: CostbookPriceConfidence;
  evidenceTier: CostbookPriceEvidenceTier;
  verifiedVsInferred: "observed" | "inferred";
  freshness: CostbookPriceFreshness;
  sourceUrl: string | null;
  alternatives: CostbookResolvedPriceAlternative[];
  oneLineProvenance: string;
  reasonSelected: string;
  warnings: string[];
}

export function resolveCostbookPrice(
  token: string,
  input: { canonicalMaterialKey: string; postalCode?: string; unit?: string }
) {
  const query = new URLSearchParams({ canonicalMaterialKey: input.canonicalMaterialKey });
  if (input.postalCode) query.set("postalCode", input.postalCode);
  if (input.unit) query.set("unit", input.unit);
  return apiFetch<CostbookResolvedPrice | null>(`/api/v1/costbook/pricing/resolve?${query.toString()}`, { token });
}

export type RegionalSupplierPriceStatus = "priced" | "unavailable" | "not-listed" | "needs-review";
export type CanonicalMatchAction = "AUTO_LINK" | "HUMAN_REVIEW" | "CREATE_NEW_CANDIDATE";

export interface RegionalSupplierEvidenceItem {
  id: string;
  supplierProductId: string;
  observationKey: string;
  supplierProductKey: string;
  supplierProductName: string;
  canonicalMaterialKey: string | null;
  supplierId: string;
  supplierName: string;
  marketCode: string | null;
  storeName: string | null;
  observedAt: string;
  currency: string;
  priceStatus: RegionalSupplierPriceStatus;
  regularPrice: number | null;
  effectivePrice: number | null;
  normalizedUnitPrice: number | null;
  normalizedUnit: string | null;
  sourceFile: string | null;
  sourceRow: number | null;
}

export interface RegionalSupplierEvidenceSummary {
  totalObservations: number;
  priced: number;
  unavailable: number;
  notListed: number;
  needsReview: number;
  suppliers: number;
}

export interface RegionalSupplierCanonicalMatch {
  supplierProductId: string;
  currentCanonicalMaterialKey: string | null;
  match: {
    action: CanonicalMatchAction;
    score: number;
    canonicalMaterialKey: string | null;
    displayName: string | null;
    rationale: string;
    normalizedText: string;
  };
}

export function listRegionalSupplierEvidence(
  token: string,
  params: {
    supplierId?: string;
    priceStatus?: RegionalSupplierPriceStatus;
    q?: string;
    cursor?: string;
    limit?: number;
  } = {}
) {
  const query = new URLSearchParams();
  if (params.supplierId) query.set("supplierId", params.supplierId);
  if (params.priceStatus) query.set("priceStatus", params.priceStatus);
  if (params.q) query.set("q", params.q);
  if (params.cursor) query.set("cursor", params.cursor);
  if (params.limit !== undefined) query.set("limit", String(params.limit));
  const suffix = query.size > 0 ? `?${query.toString()}` : "";
  return apiFetch<RegionalSupplierEvidenceItem[]>(`/api/v1/costbook/supplier-evidence${suffix}`, { token });
}

export function getRegionalSupplierEvidenceSummary(token: string) {
  return apiFetch<RegionalSupplierEvidenceSummary>("/api/v1/costbook/supplier-evidence/summary", { token });
}

export function previewRegionalSupplierCanonicalMatch(token: string, supplierProductId: string) {
  return apiFetch<RegionalSupplierCanonicalMatch>(
    `/api/v1/costbook/supplier-evidence/products/${supplierProductId}/canonical-match`,
    { token }
  );
}

export function reviewRegionalSupplierCanonicalMatch(
  token: string,
  supplierProductId: string,
  canonicalMaterialKey: string
) {
  return apiFetch<{
    supplierProductId: string;
    previousCanonicalMaterialKey: string | null;
    canonicalMaterialKey: string;
    displayName: string;
    reviewedByUserId: string;
    reviewed: true;
  }>(`/api/v1/costbook/supplier-evidence/products/${supplierProductId}/canonical-match`, {
    token,
    method: "POST",
    body: JSON.stringify({ canonicalMaterialKey }),
  });
}
export interface CostbookPriceHistory {
  materialChanges: Array<{
    id: string;
    materialId: string;
    materialName: string;
    oldUnitCost: number;
    newUnitCost: number;
    source: string;
    actorUserId: string | null;
    actorRole: string | null;
    createdAt: string;
  }>;
  estimateSnapshots: Array<{
    id: string;
    estimateId: string;
    sourceType: "cost_item" | "assembly";
    sourceId: string;
    description: string;
    quantity: number;
    unitOfMeasure: string;
    unitCost: number;
    lineCost: number;
    createdAt: string;
  }>;
}

export function listCostbookAssemblies(token: string, params: CostbookListParams = {}) {
  return apiFetch<CatalogPage<CostbookAssembly>>(`/api/v1/costbook/assemblies${buildCostbookQuery(params)}`, { token });
}

export function getCostbookAssembly(token: string, id: string) {
  return apiFetch<CostbookAssembly>(`/api/v1/costbook/assemblies/${id}`, { token });
}

export function listCostbookAssemblyItems(token: string, id: string, params: Pick<CostbookListParams, "limit" | "cursor" | "sort" | "order"> = {}) {
  return apiFetch<CatalogPage<CostbookAssemblyItem>>(
    `/api/v1/costbook/assemblies/${id}/items${buildCostbookQuery(params)}`,
    { token }
  );
}

export function getCostbookAssemblyUnitCost(token: string, id: string) {
  return apiFetch<CostbookAssemblyUnitCost>(`/api/v1/costbook/assemblies/${id}/unit-cost`, { token });
}

export interface CostbookPriceHistoryPage {
  materialChanges: CatalogPage<CostbookPriceHistory["materialChanges"][number]>;
  estimateSnapshots: CatalogPage<CostbookPriceHistory["estimateSnapshots"][number]>;
}

export function getCostbookPriceHistory(token: string, params: { limit?: number; materialCursor?: string; estimateCursor?: string } = {}) {
  const query = new URLSearchParams();
  if (params.limit !== undefined) query.set("limit", String(params.limit));
  if (params.materialCursor) query.set("materialCursor", params.materialCursor);
  if (params.estimateCursor) query.set("estimateCursor", params.estimateCursor);
  return apiFetch<CostbookPriceHistoryPage>(`/api/v1/costbook/price-history?${query.toString()}`, { token });
}

/**
 * Stage 6 research-candidate review queue. A candidate is researched pricing
 * awaiting an explicit human decision - never production Costbook pricing.
 * See docs/architecture/COSTBOOK_RESEARCH_INGESTION_DESIGN.md.
 */
export type CostbookCandidateReviewStatus = "candidate" | "needs-review" | "approved" | "rejected";
export type CostDataProvenanceStatus = "documented" | "unverified-legacy" | "placeholder";

export interface CostbookResearchCandidate {
  id: string;
  orgId: string;
  trade: string;
  category: string;
  itemName: string;
  description: string | null;
  unitOfMeasure: string;
  materialCostLow: number | null;
  materialCostTypical: number;
  materialCostHigh: number | null;
  laborHours: number | null;
  laborRateAssumption: number | null;
  equipmentCost: number;
  sourceName: string;
  sourceUrl: string | null;
  sourceIdentifier: string | null;
  sourceDate: string;
  retrievedAt: string;
  regionalBasis: string;
  confidence: string;
  researchNotes: string | null;
  provenanceStatus: CostDataProvenanceStatus;
  reviewStatus: CostbookCandidateReviewStatus;
  reviewedByUserId: string | null;
  reviewedAt: string | null;
  reviewNotes: string | null;
  promotedAt: string | null;
  promotedByUserId: string | null;
  promotedCostItemId: string | null;
  createdByUserId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CostbookCandidateSummary {
  pendingReview: number;
  approved: number;
  rejected: number;
  promoted: number;
  awaitingPromotion: number;
  documented: number;
  unverifiedLegacy: number;
  placeholder: number;
  total: number;
}

export interface CostbookKnowledgeCorpusReport {
  totalItems: number;
  documented: number;
  unverifiedLegacy: number;
  placeholder: number;
  candidateReady: number;
  blocked: number;
  blockReasonCounts: Record<string, number>;
  interpretation: string;
}

export type CandidateMatchStatus = "new-candidate" | "probable-match" | "ambiguous-match" | "conflict";

export interface CostbookCandidateMatch {
  status: CandidateMatchStatus;
  bestMatch: {
    costItemId: string;
    code: string;
    name: string;
    unitOfMeasure: string;
    currentUnitCost: number | null;
    priceDelta: number | null;
    priceDeltaPct: number | null;
  } | null;
  comparisons: NonNullable<CostbookCandidateMatch["bestMatch"]>[];
  rationale: string;
}

export function listCostbookCandidates(
  token: string,
  params: CostbookListParams & { reviewStatus?: CostbookCandidateReviewStatus } = {}
) {
  const { reviewStatus, ...listParams } = params;
  const query = buildCostbookQuery(listParams);
  const suffix = reviewStatus ? `${query ? "&" : "?"}reviewStatus=${encodeURIComponent(reviewStatus)}` : "";
  return apiFetch<CatalogPage<CostbookResearchCandidate>>(`/api/v1/costbook/candidates${query}${suffix}`, { token });
}

export function getCostbookCandidate(token: string, id: string) {
  return apiFetch<CostbookResearchCandidate>(`/api/v1/costbook/candidates/${id}`, { token });
}

export function getCostbookCandidateSummary(token: string) {
  return apiFetch<CostbookCandidateSummary>("/api/v1/costbook/candidates/summary", { token });
}

export function getCostbookKnowledgeCorpusReport(token: string) {
  return apiFetch<CostbookKnowledgeCorpusReport>("/api/v1/costbook/candidates/corpus-report", { token });
}

export function getCostbookCandidateMatch(token: string, id: string) {
  return apiFetch<CostbookCandidateMatch>(`/api/v1/costbook/candidates/${id}/match`, { token });
}

export function reviewCostbookCandidate(
  token: string,
  id: string,
  input: { decision: "approved" | "rejected"; reviewNotes?: string }
) {
  return apiFetch<CostbookResearchCandidate>(`/api/v1/costbook/candidates/${id}/review`, {
    token,
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function promoteCostbookCandidate(token: string, id: string) {
  return apiFetch<CostbookResearchCandidate>(`/api/v1/costbook/candidates/${id}/promote`, {
    token,
    method: "POST",
    body: JSON.stringify({}),
  });
}


/** ABC Supply sandbox Product API — provider-backed, read-only, unpriced; no database cache. */
export interface AbcCatalogProduct {
  itemNumber: string;
  name: string;
  familyId: string | null;
  familyName: string | null;
  manufacturer: string | null;
  isDimensional: boolean;
  uoms: unknown[];
  dimensions: unknown | null;
  color: unknown | null;
  finish: unknown | null;
  variations: unknown[];
  prop65Warnings: unknown[];
  source: "ABC Supply";
  priceStatus: "unpriced";
}

export interface AbcCatalogResult {
  items: AbcCatalogProduct[];
  pagination: { pageNumber: number; itemsPerPage: number; totalPages: number; totalItems: number };
  source: "ABC Supply";
  environment: "sandbox";
  pricing: "not-requested";
  persisted: false;
}

export function listAbcSupplyCatalog(
  token: string,
  params: { q?: string; searchBy?: "itemDescription" | "itemNumber"; familyId?: string; page?: number; limit?: number },
) {
  const query = new URLSearchParams();
  if (params.q) query.set("q", params.q);
  if (params.searchBy) query.set("searchBy", params.searchBy);
  if (params.familyId) query.set("familyId", params.familyId);
  query.set("page", String(params.page ?? 1));
  query.set("limit", String(params.limit ?? 25));
  return apiFetch<AbcCatalogResult>("/api/v1/costbook/abc/catalog?" + query.toString(), {
    token,
    cache: "no-store",
  });
}


/** On-demand ABC Get Item detail; no customer-specific price or branch proof. */
export interface AbcCatalogProductDetail extends AbcCatalogProduct {
  marketingDescription: string | null;
  hierarchyLabels: string[];
  familyItems: Array<{ itemNumber: string; name: string; color: string | null }>;
  environment: "sandbox";
  persisted: false;
  pricing: "not-requested";
  branchAvailability: "not-verified";
}

export function getAbcSupplyCatalogItem(token: string, itemNumber: string) {
  return apiFetch<AbcCatalogProductDetail>(
    "/api/v1/costbook/abc/catalog/items/" + encodeURIComponent(itemNumber),
    { token, cache: "no-store" },
  );
}


/** ABC's real six-level Product Hierarchy, read on demand from sandbox; no copy or price. */
export interface AbcHierarchyResult {
  paths: Array<Array<{ level: string; code: string; label: string }>>;
  pagination: AbcCatalogResult["pagination"];
  source: "ABC Supply";
  environment: "sandbox";
  pricing: "not-requested";
  persisted: false;
}

export function listAbcSupplyHierarchy(token: string, page = 1, limit = 25) {
  return apiFetch<AbcHierarchyResult>(
    "/api/v1/costbook/abc/hierarchy?" + new URLSearchParams({ page: String(page), limit: String(limit) }),
    { token, cache: "no-store" },
  );
}


/** ABC provider-listed order eligibility is NOT a stock-quantity or customer-price quote. */
export interface AbcItemAvailability {
  itemNumber: string;
  branches: Array<{
    branchNumber: string;
    isDimensional: boolean;
    variations: Array<{ size: string; length: string | null }>;
  }>;
  providerBranchCount: number;
  selectedBranch: string | null;
  selectedBranchListed: boolean | null;
  truncated: boolean;
  source: "ABC Supply";
  environment: "sandbox";
  availabilityMeaning: "listed_for_ordering_not_stock_quantity";
  pricing: "not-requested";
  persisted: false;
}

export function getAbcItemAvailability(token: string, itemNumber: string, branchNumber?: string) {
  const qs = branchNumber ? "?" + new URLSearchParams({ branchNumber }) : "";
  return apiFetch<AbcItemAvailability>(
    "/api/v1/costbook/abc/catalog/items/" + encodeURIComponent(itemNumber) + "/availability" + qs,
    { token, cache: "no-store" },
  );
}
