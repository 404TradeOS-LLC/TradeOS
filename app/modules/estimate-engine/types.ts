import { PricingMode } from "./formulas";
import type { EstimateStatus } from "../../domain";

export interface EstimateQueueFilters {
  orgId: string;
  statuses?: EstimateStatus[];
  updatedAfter?: string;
  updatedBefore?: string;
  limit?: number;
  cursor?: string;
}

export interface EstimateQueueItemDTO {
  id: string;
  projectId: string;
  projectName: string;
  customerName: string | null;
  status: EstimateStatus;
  amount: number;
  revision: number;
  createdAt: string;
  updatedAt: string;
}

export interface CreateEstimateInput {
  orgId?: string;
  projectId: string;
  overheadPct?: number;
}

export interface AddLineItemInput {
  estimateId: string;
  orgId?: string;
  costItemId?: string;
  assemblyId?: string;
  quantity: number;
  description?: string;
  section?: string;
  costType?: EstimateCostType;
  unitOfMeasure?: string;
  unitCost?: number;
  taxable?: boolean;
  sourceKey?: string;
}

export const estimateCostTypes = ["labor", "material", "equipment", "disposal", "subcontractor", "other"] as const;
export type EstimateCostType = (typeof estimateCostTypes)[number];

export interface UpdateEstimateInput {
  estimateId: string;
  orgId: string;
  overheadPct?: number;
  taxPct?: number;
  /**
   * DES-10-F2 review readiness checklist. Setting a flag records the
   * review time (server `now()`); clearing it sets the timestamp back
   * to null. Both flags must be set before `finalize()` allows the
   * draft -> ready transition.
   */
  exclusionsReviewed?: boolean;
  priceSourcesReviewed?: boolean;
}

export interface UpdateLineItemInput {
  lineItemId: string;
  estimateId: string;
  orgId: string;
  description?: string;
  section?: string;
  costType?: EstimateCostType;
  unitOfMeasure?: string;
  quantity?: number;
  unitCost?: number;
  taxable?: boolean;
}

export interface SetPricingModeInput {
  estimateId: string;
  orgId?: string;
  mode: PricingMode;
  markupPct?: number;
  targetMarginPct?: number;
}

export const estimatePricingBases = ["catalog", "stated-total", "mixed"] as const;
export type EstimatePricingBasis = (typeof estimatePricingBases)[number];

/** Narrows an unknown stored value to a pricing basis, defaulting callers to `catalog`. */
export function isEstimatePricingBasis(value: unknown): value is EstimatePricingBasis {
  return typeof value === "string" && (estimatePricingBases as readonly string[]).includes(value);
}

/**
 * Stated-total estimate path (fix-list item 17, part 2; design
 * docs/athena/roadmap/stated-total-estimate-design.md §8). One line of a
 * contractor-stated estimate: the contractor's own per-line numbers.
 * `plug` is contractor-named provenance only — it records that the named
 * line absorbed `amount` as the plug (which line, how much, why); it
 * never changes the arithmetic, which is the contractor's per-line
 * numbers summed and verified against the stated total.
 */
export interface StatedTotalLineInput {
  /** 1-based clause position in the parsed scope (see scopeItems). */
  clauseIndex: number;
  /** Optional override; defaults to the parsed clause's text. */
  description?: string;
  /** Contractor-stated hours or count. */
  quantity: number;
  unitOfMeasure: string;
  /** Contractor-stated rate. */
  unitCost: number;
  costType?: EstimateCostType;
  /** Contractor-named plug recorded on this line, if any. */
  plug?: { amount: number; reason: string };
}

export interface CreateStatedTotalInput {
  orgId?: string;
  projectId: string;
  statedTotal: { amount: number; currency: string };
  /** Scope text; falls back to the project's stored simpleScope. */
  scopeText?: string;
  /** Per-line hours/amounts as supplied by the contractor. Required: the
   *  path never invents a line amount. */
  lines: StatedTotalLineInput[];
  /** Contractor-named plug line (clause index + amount + reason). The
   *  plug must be named by the contractor; Athena never invents one. */
  plugLine?: { clauseIndex: number; amount: number; reason: string };
  /** Contractor-supplied materials inside the stated total: out of scope
   *  for v1 — the path asks for clarification instead of silently
   *  treating material dollars as labor. */
  includesMaterials?: boolean;
  /** Contractor user id stating the total (provenance). */
  statedBy?: string;
  /** ISO statement date; also the claims asOfDate. Defaults to now. */
  statedAt?: string;
}

export interface StatedTotalLineResult {
  clauseIndex: number;
  description: string;
  quantity: number;
  unitOfMeasure: string;
  unitCost: number;
  lineCost: number;
  costType: EstimateCostType;
  sourceKey: string;
  plug?: { amount: number; reason: string };
}

export interface StatedTotalEstimateResult {
  estimate: EstimateDTO;
  /** Created lines, with their clause index and contractor-named plug
   *  (the plug is provenance, not a stored column — it rides this
   *  result and the creation event, not the line row). */
  lines: StatedTotalLineResult[];
  statedTotal: { amount: number; currency: string; statedBy: string | null; statedAt: string };
  variance: { stated: number; sum: number; difference: number };
  /** Creation event ref, when the org context published one. */
  athenaEvent?: { type: string; id: string };
}

/**
 * Lead -> Estimate handoff context, attached only on estimate creation:
 * the Project-backed lead facts and latest captured Site Visit the
 * estimator should see carried into the new draft. Display/context only —
 * nothing here is converted into priced line items.
 */
export interface EstimateLeadContextDTO {
  budgetAmount: number | null;
  timeline: string | null;
  source: string | null;
  qualifiedAt: string | null;
  simpleScope: string | null;
  jobType: string | null;
  siteAddress: string | null;
  latestSiteVisit: {
    id: string;
    capturedAt: string | null;
    notes: string | null;
    measurements: Record<string, unknown> | null;
    missingInfo: string[];
    aiQuestions: string[];
    confidenceScore: number | null;
  } | null;
}

export interface EstimateDTO {
  id: string;
  orgId: string | null;
  projectId: string;
  version: number;
  status: EstimateStatus;
  overheadPct: number;
  profitPct: number;
  targetMarginPct: number | null;
  subtotalCost: number;
  totalPrice: number;
  taxPct: number;
  taxAmount: number;
  costAfterOverhead: number;
  preTaxTotalPrice: number;
  /** DES-10-F2: review checklist attestations; null means not reviewed. */
  exclusionsReviewedAt: string | null;
  priceSourcesReviewedAt: string | null;
  /**
   * Stated-total path (§8): how the estimate was priced — `catalog`
   * (default), `stated-total`, or `mixed`. Explicit, not derived from
   * line sources (a mixed estimate has no single derivable basis).
   */
  pricingBasis: EstimatePricingBasis;
  /**
   * Stated-total path (§3): the contractor-stated total anchor, stored
   * so the finalize-time variance gate can compare it against the line
   * sum. Null for catalog estimates (no stated total exists).
   */
  statedTotal: number | null;
  /**
   * S081 applied-policy snapshot: set only when the author explicitly
   * applied the governing org pricing policy to this draft. Manual
   * pricing (setPricingMode / overhead edit) clears it, so a non-null
   * snapshot always describes the pricing currently on the estimate.
   */
  appliedPricingPolicyId: string | null;
  appliedPricingPolicyVersion: number | null;
  appliedPricingMode: "markup" | "targetMargin" | null;
  appliedMarkupPct: number | null;
  appliedTargetMarginPct: number | null;
  appliedOverheadPct: number | null;
  appliedPricingPolicyAt: string | null;
  /** Present only on the create response (lead handoff); absent on reads. */
  leadContext?: EstimateLeadContextDTO;
}

/**
 * Price-readiness signal for one estimate line, derived at detail-read time
 * from the line's supplier-price evidence (DES-10-F3). `null` means no
 * supplier material price backs the line, so no readiness signal applies.
 * The value is absent on write-path responses, which do not evaluate it.
 *
 * `owner-stated` (stated-total path, design §4): the line's price is a
 * contractor-stated rate, not a supplier price — the Price stage shows
 * "Contractor-stated rate" for these lines instead of "no supplier
 * evidence". The `null` state keeps its existing meaning for other
 * custom lines.
 */
export type LinePriceReadiness =
  | "missing"
  | "current"
  | "warn"
  | "refresh"
  | "reject"
  | "unverified"
  | "owner-stated"
  | null;

export interface EstimateLineItemDTO {
  id: string;
  estimateId: string;
  /** Costbook provenance. Both are null for a custom contractor line. */
  costItemId: string | null;
  assemblyId: string | null;
  description: string;
  quantity: number;
  unitOfMeasure: string;
  /** Historical snapshot captured when the catalog-backed line was created. */
  unitCost: number;
  /** Historical quantity × unit-cost snapshot; estimate recalculation reuses this persisted value. */
  lineCost: number;
  sortOrder: number;
  sourceKey: string | null;
  section: string;
  costType: EstimateCostType;
  taxable: boolean;
  /**
   * Price-readiness signal, present only on detail reads (`getById`).
   * Write-path responses omit it; `null` means no supplier material price
   * backs the line.
   */
  priceReadiness?: LinePriceReadiness;
}

export interface EstimateComparisonSideDTO {
  id: string;
  version: number;
  subtotalCost: number;
  totalPrice: number;
  marginPct: number;
  lineItemCount: number;
}

export interface EstimateComparisonDTO {
  base: EstimateComparisonSideDTO;
  candidate: EstimateComparisonSideDTO;
  delta: {
    subtotalCost: number;
    totalPrice: number;
    marginPct: number;
    lineItemCount: number;
  };
}
