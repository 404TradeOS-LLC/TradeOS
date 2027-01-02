import "server-only";
import type { OrganizationSettingsResponse } from "@/lib/settings";
import type { BrandAsset, BrandDocumentSettings, BrandProfile, BrandStudioPreview } from "@/lib/brand-studio";
import { buildEstimateQueueSearchParams, buildInvoiceQueueSearchParams, buildProposalQueueSearchParams } from "@/lib/work-queue-params";
import { buildCostbookQuery, type CostbookListParams } from "@/lib/costbook-query";
import { cachedDataFetch } from "@/lib/data-cache";
import { resolveDataCacheOrgId, type DataCacheNamespace } from "@/lib/data-cache-keys";
import { isVerifiedOrgMember } from "@/lib/verified-org-access";
import { customerPortalApiFetch } from "@/lib/customer-portal-session";
import { getApiErrorPayload, readApiResponseBody } from "@/lib/api-response";
import { collectAllCustomerPages, parseCustomerListTotal } from "@/lib/customer-list-pagination";
import type { SavedScopeInterpretation } from "@/lib/estimate-scope-interpretation";
import {
  contractStatuses,
  estimateStatuses,
  invoiceStatuses,
  legacyContractStatusMap,
  legacyEstimateStatusMap,
  legacyInvoiceStatusMap,
  legacyProjectStatusMap,
  legacyProposalStatusMap,
  projectStatuses,
  proposalStatuses,
  type ChangeOrderStatus,
  type ContractStatus,
  type DomainPermission,
  type EstimateStatus,
  type InvoiceStatus,
  type JobStatus,
  type ProjectStatus,
  type ProposalStatus,
  type TaskStatus,
} from "@/domain";

const BACKEND_API_URL = process.env.BACKEND_API_URL ?? "http://localhost:4000";

// The backend's canonical domain model (app/domain/contracts.ts) defines the
// target status vocabulary, but not every service has finished migrating its
// writes to it yet (e.g. contracts still default to the legacy
// "pending_signature" instead of "sent", proposals still write "rejected"
// instead of "declined" — see docs/DOMAIN_MODEL_CANONICAL.md's compatibility
// notes). Normalize defensively at the API boundary using the existing
// legacy maps rather than trusting every raw value is already canonical.
function normalizeStatus<T extends string>(status: string, legacyMap: Record<string, T>, canonical: readonly T[], fallback: T): T {
  if ((canonical as readonly string[]).includes(status)) return status as T;
  return legacyMap[status] ?? fallback;
}

export class ApiClientError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly details?: unknown
  ) {
    super(message);
    this.name = "ApiClientError";
  }
}

interface ApiFetchOptions extends RequestInit {
  token?: string;
}

// Server-only fetch wrapper around the Express API. Centralizes the
// Authorization header and the error-shape parsing for the backend's
// consistent { error, details? } JSON error responses (see errorHandler.ts).
export async function apiFetch<T>(path: string, options: ApiFetchOptions = {}): Promise<T> {
  const { data } = await apiFetchWithResponse<T>(path, options);
  return data;
}

// DES-10 status check: some callers must tell a replay from a create and
// a known rejection from an unknown outcome. apiFetch returns the body
// only, so response status and headers never reach the action. This
// wrapper exposes them (status + the raw Headers) alongside the parsed
// body; apiFetch above keeps its body-only contract by delegating here.
export async function apiFetchWithResponse<T>(
  path: string,
  options: ApiFetchOptions = {},
): Promise<{ data: T; status: number; headers: Headers }> {
  const { token, headers, ...rest } = options;
  const response = await fetch(`${BACKEND_API_URL}${path}`, {
    ...rest,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
  });

  const { body, malformed } = await readApiResponseBody(response);

  if (malformed) {
    throw new ApiClientError(response.ok ? "Invalid response from server" : "Request failed", response.status);
  }

  if (!response.ok) {
    const error = getApiErrorPayload(body);
    throw new ApiClientError(error.message, response.status, error.details);
  }

  return { data: body as T, status: response.status, headers: response.headers };
}

export function getOrganizationSettings(token: string, signal?: AbortSignal) {
  return apiFetch<OrganizationSettingsResponse>("/api/v1/settings", { token, signal });
}

export interface OnboardingStateResponse {
  state: import("@/lib/onboarding").OnboardingState | null;
}

export interface SaveOnboardingProgressInput {
  currentStep?: number;
  workTypes?: string[];
  scopeText?: string | null;
  laborRateCents?: number | null;
  region?: string | null;
}

export interface CompleteOnboardingInput {
  workTypes: string[];
  scopeText: string;
  laborRateCents?: number | null;
  region?: string | null;
}

/**
 * Persisted onboarding state (DES-3 slice 2). All four calls ride the
 * org-scoped onboarding-state record; a missing row is normal (`state`
 * null) and means the org has never opened the wizard.
 */
export function getOnboardingState(token: string, signal?: AbortSignal) {
  return apiFetch<OnboardingStateResponse>("/api/v1/onboarding/state", { token, signal });
}

export function saveOnboardingProgress(token: string, input: SaveOnboardingProgressInput) {
  return apiFetch<OnboardingStateResponse>("/api/v1/onboarding/state", {
    token,
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export function skipOnboarding(token: string) {
  return apiFetch<OnboardingStateResponse>("/api/v1/onboarding/skip", { token, method: "POST" });
}

export function completeOnboarding(token: string, input: CompleteOnboardingInput) {
  return apiFetch<OnboardingStateResponse>("/api/v1/onboarding/complete", {
    token,
    method: "POST",
    body: JSON.stringify(input),
  });
}

export interface TourStateResponse {
  state: import("@/lib/tour").TourState;
}

/**
 * S101 guided first-run tour state (per user). GET always returns a state
 * plus the server-computed dashboard offer; look mode writes only this
 * row — never a project/estimate/proposal/invoice/job, never an email.
 */
export function getTourState(token: string, signal?: AbortSignal) {
  return apiFetch<TourStateResponse>("/api/v1/tours/first-run/state", { token, signal });
}

export function saveTourProgress(
  token: string,
  input: { status?: "in_progress" | "dismissed"; currentStep?: string },
) {
  return apiFetch<TourStateResponse>("/api/v1/tours/first-run/state", {
    token,
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export function skipTour(token: string) {
  return apiFetch<TourStateResponse>("/api/v1/tours/first-run/skip", { token, method: "POST" });
}

export function completeTour(token: string) {
  return apiFetch<TourStateResponse>("/api/v1/tours/first-run/complete", { token, method: "POST" });
}

export function relaunchTour(token: string) {
  return apiFetch<TourStateResponse>("/api/v1/tours/first-run/relaunch", { token, method: "POST" });
}

export interface AthenaCapabilities {
  kernelEnabled: boolean;
  draftConfiguration?: unknown;
  transport?: {
    voiceEnabled?: boolean;
    photoIntakeEnabled?: boolean;
    conversationsEnabled?: boolean;
    materialIntakeLiveExtractionEnabled?: boolean;
    talkthroughEstimateEnabled?: boolean;
    manualDiscountEnabled?: boolean;
    webResearchEnabled?: boolean;
    trustRailEnabled?: boolean;
  };
}

export function getAthenaCapabilities(token: string, signal?: AbortSignal) {
  return apiFetch<AthenaCapabilities>("/api/v1/athena/capabilities", { token, signal });
}

export interface AthenaPersonalMemory {
  id: string;
  kind: string;
  value: unknown;
  sourceKind: string;
  updatedAt: string;
  expiresAt: string | null;
}

export function getAthenaPersonalMemory(token: string, signal?: AbortSignal) {
  return apiFetch<{ memories: AthenaPersonalMemory[]; hasMore: boolean }>("/api/v1/athena/memory/personal", { token, cache: "no-store", signal });
}

export interface WorkspaceMembership {
  orgId: string;
  organizationName: string;
  role: string;
  createdAt: string;
}

export function getWorkspaceMemberships(token: string, signal?: AbortSignal) {
  // Per-user auth-scoped data: never serve it from any framework cache.
  return apiFetch<WorkspaceMembership[]>("/api/v1/auth/memberships", { token, signal, cache: "no-store" });
}

export interface WorkspaceSession {
  token: string;
  refreshToken: string;
  user: { id: string; email: string; fullName: string | null };
  organization: { id: string; name: string };
  role: string;
}

export function selectWorkspace(token: string, orgId: string) {
  return apiFetch<WorkspaceSession>("/api/v1/auth/select-organization", {
    token,
    method: "POST",
    body: JSON.stringify({ orgId }),
  });
}

export type SettingsAssetKey = "logoUrl" | "darkLogoUrl" | "iconUrl" | "watermarkUrl";

export interface SettingsAssetUploadResponse {
  assetKey: SettingsAssetKey;
  storageBucket: string;
  storagePath: string;
  contentType: string;
  sizeBytes: number;
  updatedAt: string;
}

export interface RecordSettingsAssetUploadResponse {
  current: SettingsAssetUploadResponse;
  previous: SettingsAssetUploadResponse | null;
}

// Server-only lookup used by the brand-asset proxy route to resolve where an
// asset's bytes currently live before streaming them via the service_role
// Supabase client. Returns null (never throws) when nothing has been
// uploaded for that slot yet, matching the proxy route's 404-as-empty-state
// handling.
export async function getSettingsAssetUpload(token: string, assetKey: SettingsAssetKey) {
  try {
    return await apiFetch<SettingsAssetUploadResponse>(`/api/v1/settings/assets/${assetKey}`, { token });
  } catch (err) {
    if (err instanceof ApiClientError && err.status === 404) return null;
    throw err;
  }
}

// Persists new storage metadata after the caller has already uploaded bytes
// to Supabase Storage via the service_role client. Returns the previous
// record (if any) so the caller can delete the now-superseded object.
export function recordSettingsAssetUpload(
  token: string,
  input: { assetKey: SettingsAssetKey; storageBucket: string; storagePath: string; contentType: string; sizeBytes: number }
) {
  return apiFetch<RecordSettingsAssetUploadResponse>("/api/v1/settings/assets", {
    token,
    method: "POST",
    body: JSON.stringify(input),
  });
}

// Deletes the metadata row for an explicit "Remove" action. Returns the
// deleted record (if any) so the caller can delete the underlying storage
// object; a no-op-shaped response if nothing was set.
export function clearSettingsAssetUpload(token: string, assetKey: SettingsAssetKey) {
  return apiFetch<{ cleared: SettingsAssetUploadResponse | null }>(`/api/v1/settings/assets/${assetKey}`, {
    token,
    method: "DELETE",
  });
}

// Fluid PR-6 (2.5) review repair (Codex P1, CodeRabbit Critical on #1176):
// verify the caller with the backend before serving an org-scoped Data
// Cache entry. The cache key carries the orgId decoded from the session
// token, and decoding verifies no signature — a forged cookie with another
// org's orgId would otherwise read that org's warm entry without the
// backend ever seeing the token. The verification is request-scoped (one
// backend memberships call per request, shared across getters and the
// layout), and any failure falls back to the uncached fetch, where the
// backend enforces JWT + membership exactly as before change 2.5. A token
// with no org claim never populates the cache (unchanged).
//
// When requiredPermission is given, the cache is used only when the
// backend-verified membership's role holds that permission (CodeRabbit
// Major on #1176): membership alone would let a viewer read the labor-rate
// list an owner warmed, including hourly cost and bill rate, which the
// backend 403s uncached. Getters whose backend endpoints require no
// permission beyond membership (Brand Studio, Knowledge) pass none.
async function getVerifiedCachedOrgRead<T>(
  token: string,
  namespace: DataCacheNamespace,
  paramsKey: string,
  fetchFn: () => Promise<T>,
  requiredPermission?: DomainPermission,
): Promise<T> {
  const orgId = resolveDataCacheOrgId(token);
  if (!orgId) return fetchFn();
  if (await isVerifiedOrgMember(token, orgId, requiredPermission)) {
    return cachedDataFetch(namespace, orgId, paramsKey, fetchFn);
  }
  return fetchFn();
}

export function getBrandStudioProfile(token: string) {
  return getVerifiedCachedOrgRead(token, "brand-studio-profile", "", () =>
    apiFetch<BrandProfile>("/api/v1/brand-studio/profile", { token }),
  );
}

export function getBrandStudioAssets(token: string) {
  return getVerifiedCachedOrgRead(token, "brand-studio-assets", "", () =>
    apiFetch<BrandAsset[]>("/api/v1/brand-studio/assets", { token }),
  );
}

export function getBrandStudioDocumentSettings(token: string) {
  return getVerifiedCachedOrgRead(token, "brand-studio-document-settings", "", () =>
    apiFetch<BrandDocumentSettings>("/api/v1/brand-studio/document-settings", { token }),
  );
}

export function getBrandStudioPreview(token: string) {
  return getVerifiedCachedOrgRead(token, "brand-studio-preview", "", () =>
    apiFetch<BrandStudioPreview>("/api/v1/brand-studio/preview", { token }),
  );
}

export interface CostbookWorkspaceSummary {
  organizationId: string;
  initialized: boolean;
  status: "foundation" | "active" | "archived";
  permissions: {
    canRead: boolean;
    canWrite: boolean;
    canManage: boolean;
  };
  counts: {
    categories: number;
    costItems: number;
    laborRates: number;
    materials: number;
    equipment: number;
    assemblies: number;
  };
  areas: {
    id: "materials" | "labor" | "equipment" | "assemblies" | "pricing-rules" | "price-history";
    label: string;
    description: string;
    status: "existing_catalog" | "foundation_only" | "future";
  }[];
}

export function getCostbookWorkspace(token: string) {
  return apiFetch<CostbookWorkspaceSummary>("/api/v1/costbook/workspace", { token });
}

export interface CostbookMaterial {
  id: string;
  organizationId: string;
  sku: string | null;
  name: string;
  unitOfMeasure: string;
  unitCost: number;
  wasteFactorPct: number;
  supplierId: string | null;
  supplierName: string | null;
  // Material codes are nullable and may be absent during phased API rollout.
  omniclass23?: string | null;
  unspsc?: string | null;
  lastPriceUpdate: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CostbookMaterialInput {
  sku?: string | null;
  name: string;
  unitOfMeasure: string;
  unitCost: number;
  wasteFactorPct?: number;
  supplierId?: string | null;
}

export interface CatalogPage<T> {
  items: T[];
  total: number;
  nextCursor: string | null;
}

export function listCostbookMaterials(token: string, params: CostbookListParams = {}) {
  const query = buildCostbookQuery(params);
  return getVerifiedCachedOrgRead(
    token,
    "costbook-materials",
    query,
    () => apiFetch<CatalogPage<CostbookMaterial>>(`/api/v1/costbook/materials${query}`, { token }),
    "costbook.read",
  );
}

export interface CostbookLaborRate {
  id: string;
  organizationId: string;
  role: string;
  description: string | null;
  hourlyCost: number;
  billRate: number;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CostbookLaborRateInput {
  role: string;
  description?: string | null;
  hourlyCost: number;
  billRate: number;
  active?: boolean;
}

export function listCostbookLaborRates(token: string, params: CostbookListParams = {}) {
  const query = buildCostbookQuery(params);
  return getVerifiedCachedOrgRead(
    token,
    "costbook-labor-rates",
    query,
    () => apiFetch<CatalogPage<CostbookLaborRate>>(`/api/v1/costbook/labor-rates${query}`, { token }),
    "costbook.read",
  );
}

export interface CostbookDivision {
  id: string;
  organizationId: string;
  code: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
  createdAt: string;
}

export interface CostbookDivisionInput {
  code: string;
  name: string;
  sortOrder?: number;
}

export function listCostbookDivisions(token: string, params: CostbookListParams = {}) {
  const query = buildCostbookQuery(params);
  return getVerifiedCachedOrgRead(
    token,
    "costbook-divisions",
    query,
    () => apiFetch<CatalogPage<CostbookDivision>>(`/api/v1/costbook/divisions${query}`, { token }),
    "costbook.read",
  );
}

export interface CostbookCategory {
  id: string;
  divisionId: string;
  organizationId: string;
  code: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
  createdAt: string;
}

export interface CostbookCategoryInput {
  divisionId: string;
  code: string;
  name: string;
  sortOrder?: number;
}

export function listCostbookCategories(token: string, params: CostbookListParams = {}) {
  const query = buildCostbookQuery(params);
  return getVerifiedCachedOrgRead(
    token,
    "costbook-categories",
    query,
    () => apiFetch<CatalogPage<CostbookCategory>>(`/api/v1/costbook/categories${query}`, { token }),
    "costbook.read",
  );
}

export interface CostbookSubcategory {
  id: string;
  categoryId: string;
  organizationId: string;
  code: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
  createdAt: string;
}

export interface CostbookSubcategoryInput {
  categoryId: string;
  code: string;
  name: string;
  sortOrder?: number;
}

export function listCostbookSubcategories(token: string, params: CostbookListParams = {}) {
  const query = buildCostbookQuery(params);
  return getVerifiedCachedOrgRead(
    token,
    "costbook-subcategories",
    query,
    () => apiFetch<CatalogPage<CostbookSubcategory>>(`/api/v1/costbook/subcategories${query}`, { token }),
    "costbook.read",
  );
}

export interface Customer {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  address: string | null;
  billingAddress: string | null;
  notes: string | null;
  createdAt: string;
}

export interface ServiceAddress {
  id: string;
  customerId: string;
  label: string | null;
  addressLine1: string;
  addressLine2: string | null;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  isPrimary: boolean;
}

export async function listCustomers(
  token: string,
  params: { query?: string; limit?: number; offset?: number; signal?: AbortSignal } = {}
): Promise<Customer[]> {
  const fetchPage = async (offset: number | undefined, limit: number | undefined) => {
    const search = new URLSearchParams();
    if (params.query) search.set("query", params.query);
    if (limit !== undefined) search.set("limit", String(limit));
    if (offset !== undefined) search.set("offset", String(offset));
    const suffix = search.size > 0 ? `?${search.toString()}` : "";
    const { data, headers } = await apiFetchWithResponse<Customer[]>(`/api/v1/customers${suffix}`, {
      token,
      signal: params.signal,
    });
    return { items: data, total: parseCustomerListTotal(headers.get("x-total-count")) };
  };

  // An explicit limit/offset is a bounded read (e.g. the duplicate-check
  // search treats a full page as incomplete evidence) — return that page
  // as-is. Without one, the caller wants the whole list, so page through
  // offsets until X-Total-Count is collected instead of silently
  // truncating at the backend's default page.
  if (params.limit !== undefined || params.offset !== undefined) {
    return (await fetchPage(params.offset, params.limit)).items;
  }
  return collectAllCustomerPages((offset, limit) => fetchPage(offset, limit));
}

export interface CustomerNote {
  id: string;
  body: string;
  authorUserId: string | null;
  createdAt: string;
}

export function getCustomer(token: string, id: string) {
  return apiFetch<Customer & { projects: Project[]; serviceAddresses: ServiceAddress[]; customerNotes: CustomerNote[] }>(`/api/v1/customers/${id}`, { token });
}

export interface CustomerPortalAccessTokenIssue {
  id: string;
  customerId: string;
  token: string;
  expiresAt: string;
}

export function issueCustomerPortalAccessToken(token: string, customerId: string) {
  return apiFetch<CustomerPortalAccessTokenIssue>("/api/v1/customer-portal/access-tokens", {
    method: "POST",
    token,
    body: JSON.stringify({ customerId }),
  });
}

export const PROJECT_STATUSES = projectStatuses;
export type { ProjectStatus };

export interface Project {
  id: string;
  orgId: string | null;
  customerId: string | null;
  name: string;
  title?: string;
  jobType: string | null;
  siteAddress: string | null;
  projectAddress?: string | null;
  simpleScope: string | null;
  regionId: string | null;
  status: ProjectStatus;
  // Lead-qualification opportunity facts. Optional because customer-portal
  // project payloads deliberately exclude them (internal only).
  budgetAmount?: number | null;
  timeline?: string | null;
  source?: string | null;
  qualifiedAt?: string | null;
  createdAt: string;
}

export interface SiteVisit {
  id: string;
  jobId: string | null;
  scheduledAt: string | null;
  capturedAt?: string | null;
  transcript: string | null;
  notes: string | null;
  detailsJson: {
    arrivalAt?: string;
    departureAt?: string;
    gps?: string;
    customerNotes?: string;
    materialsNeeded?: string[];
    safetyNotes?: string[];
    punchList?: string[];
    voiceNoteStatus?: "not_recorded" | "captured_later";
    /** Schedule prep notes preserved when capture completes the visit. */
    prepNotes?: string;
    /** ProjectFile ids uploaded during this visit's capture. */
    photoFileIds?: string[];
    /** Client idempotency key for one capture submission. */
    captureRequestKey?: string;
  } | null;
  measurementsJson: Record<string, unknown> | null;
  aiQuestionsJson: string[] | null;
  missingInfoJson: string[] | null;
  confidenceScore: number | null;
  intakeResultJson?: unknown;
  createdAt: string;
}

export interface ProjectFile {
  id: string;
  fileType: string;
  fileUrl: string;
  fileName: string;
  storagePath: string | null;
  createdAt: string;
}

export function listProjects(token: string, options: { limit?: number; signal?: AbortSignal } = {}) {
  const params = options.limit !== undefined ? `?limit=${options.limit}` : "";
  return apiFetch<Project[]>("/api/v1/projects" + params, { token, signal: options.signal }).then((projects) =>
    projects.map((project) => ({ ...project, status: normalizeStatus(project.status, legacyProjectStatusMap, projectStatuses, "lead") }))
  );
}

export interface JobSummary {
  id: string;
  jobNumber: string;
  title: string;
  jobType: string;
  status: JobStatus;
  priority: "low" | "medium" | "high" | "urgent";
  scheduledStart: string | null;
  scheduledEnd: string | null;
  archivedAt: string | null;
}

export function listJobsByProject(token: string, projectId: string) {
  return apiFetch<{ items: JobSummary[]; page: number; pageSize: number; total: number }>(
    `/api/v1/jobs?projectId=${projectId}`,
    { token }
  );
}

export interface ScheduleConflict {
  type: "technician_overlap";
  technicianId: string;
  technicianName: string | null;
  conflictingJobId: string;
  conflictingJobNumber: string;
  conflictingJobTitle: string;
  conflictingScheduledStart: string;
  conflictingScheduledEnd: string;
}

export interface ScheduleConflictResult {
  conflicts: ScheduleConflict[];
  overrideAllowed: boolean;
}

export function getScheduleConflicts(
  token: string,
  input: { scheduledFrom: string; scheduledTo: string; technicianId?: string }
) {
  const query = new URLSearchParams({
    scheduledFrom: input.scheduledFrom,
    scheduledTo: input.scheduledTo,
  });
  if (input.technicianId) query.set("technicianId", input.technicianId);
  return apiFetch<ScheduleConflictResult>(`/api/v1/schedule/conflicts?${query.toString()}`, { token });
}

export interface Estimate {
  id: string;
  projectId: string;
  version: number;
  status: EstimateStatus;
  overheadPct: number;
  profitPct: number;
  targetMarginPct: number | null;
  taxPct: number;
  taxAmount: number;
  costAfterOverhead: number;
  preTaxTotalPrice: number;
  subtotalCost: number;
  totalPrice: number;
  createdAt?: string;
  /** DES-10-F2: Review checklist attestations; null means not reviewed. */
  exclusionsReviewedAt: string | null;
  priceSourcesReviewedAt: string | null;
  /**
   * Stated-total path (fix-list item 17, part 2): how the estimate was
   * priced — `catalog` (default), `stated-total`, or `mixed`.
   */
  pricingBasis: "catalog" | "stated-total" | "mixed";
  /**
   * Stated-total path (§3): the contractor-stated total anchor the
   * finalize-time variance gate checks. Null for catalog estimates.
   */
  statedTotal: number | null;
  /** Manual discount (Lane A): fixed dollars off the pre-tax sell price; preTaxTotalPrice is net of it. */
  discountAmount?: number;
  /** Manual stated-total anchor (pre-tax) the discount was derived from, or null. */
  manualStatedTotal?: number | null;
  /** manualStatedTotal − preTaxTotalPrice; $0 at entry, honest after line edits. */
  manualStatedTotalVariance?: number | null;
  /** ESTIMATE_MANUAL_DISCOUNT_ENABLED (server flag, default OFF): builder shows the discount field only when true or a discount exists. */
  manualDiscountEnabled?: boolean;
  /** ESTIMATE_CREW_PLAN_ENABLED (server flag, default OFF): builder shows the internal Crew Plan only when true. */
  crewPlanEnabled?: boolean;
  /** S081 applied-policy snapshot; null when priced manually. */
  appliedPricingPolicyId?: string | null;
  appliedPricingPolicyVersion?: number | null;
  appliedPricingMode?: "markup" | "targetMargin" | null;
  appliedMarkupPct?: number | null;
  appliedTargetMarginPct?: number | null;
  appliedOverheadPct?: number | null;
  appliedPricingPolicyAt?: string | null;
}

export type EstimateLinePriceReadiness =
  | "missing"
  | "current"
  | "warn"
  | "refresh"
  | "reject"
  | "unverified"
  | "owner-stated"
  | null;

export interface EstimateLineItem {
  id: string;
  estimateId: string;
  costItemId: string | null;
  assemblyId: string | null;
  description: string;
  quantity: number;
  unitOfMeasure: string;
  unitCost: number;
  lineCost: number;
  sortOrder: number;
  sourceKey: string | null;
  section: string;
  costType: "labor" | "material" | "equipment" | "disposal" | "subcontractor" | "other";
  taxable: boolean;
  /**
   * Price-readiness signal attached by the estimate detail endpoint
   * (DES-10-F3). Absent on write-path responses, which do not evaluate it;
   * null when no supplier material price backs the line.
   */
  priceReadiness?: EstimateLinePriceReadiness;
  /**
   * Historical recipe/version/mapping snapshot captured when an
   * assembly-backed line was created (#518). Null for cost-item/custom
   * lines and lines written before snapshots existed.
   */
  recipeSnapshot?: {
    assemblyId: string;
    assemblyCode: string;
    assemblyName: string;
    recipeId: string | null;
    recipeVersion: number | null;
    wasteOverridePct: number | null;
    productionRateFactor: number | null;
    capturedAt: string;
    components: Array<{
      componentKey: string | null;
      costItemId: string | null;
      costItemCode: string | null;
      costItemName: string | null;
      childAssemblyId: string | null;
      childRecipeId: string | null;
      childRecipeVersion: number | null;
      quantityPerUnit: number;
      unitOfMeasure: string | null;
    }>;
  } | null;
}

export type EstimateDetail = Estimate & { lineItems: EstimateLineItem[] };

export function listEstimatesByProject(token: string, projectId: string) {
  return apiFetch<Estimate[]>(`/api/v1/estimates/by-project/${projectId}`, { token }).then((estimates) =>
    estimates.map((estimate) => ({ ...estimate, status: normalizeStatus(estimate.status, legacyEstimateStatusMap, estimateStatuses, "draft") }))
  );
}

/**
 * Retrieves an estimate by ID with its status normalized to a canonical value.
 *
 * @param id - The estimate ID
 * @returns The estimate details with a canonical status
 */
export function getEstimate(token: string, id: string) {
  return apiFetch<EstimateDetail>(`/api/v1/estimates/${id}`, { token }).then((estimate) => ({
    ...estimate,
    status: normalizeStatus(estimate.status, legacyEstimateStatusMap, estimateStatuses, "draft"),
  }));
}

// --- Organization work-queue reads (PR #251) ---
//
// Reusable, organization-scoped, paginated read endpoints — the router root
// for each resource, distinct from the existing `/by-project/:projectId` and
// `/:id` routes on the same router. Intended for dashboard "needs attention"
// views, reporting surfaces, and future Athena tools that need a
// company-wide queue rather than a single project's documents. Shared
// envelope/pagination contract across all three: opaque cursor, default
// limit 25, max 50, `updatedAt desc, id desc` ordering, exact filtered
// `total`. See docs/API_REFERENCE.md and docs/modules/{estimating,proposals,
// invoices-and-payments}.md for the full per-resource contract.

export interface WorkQueueResponse<T> {
  items: T[];
  total: number;
  nextCursor: string | null;
}

export interface EstimateQueueItem {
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

export interface EstimateQueueParams {
  status?: string;
  updatedAfter?: string;
  updatedBefore?: string;
  limit?: number;
  cursor?: string;
}

/**
 * Lists organization-wide estimates in a paginated work queue.
 *
 * @param params - Optional filters and pagination settings for the queue
 * @returns The paginated estimate queue with canonical estimate statuses
 */
export function listEstimateQueue(token: string, params: EstimateQueueParams = {}) {
  const qs = buildEstimateQueueSearchParams(params).toString();

  return apiFetch<WorkQueueResponse<EstimateQueueItem>>(`/api/v1/estimates${qs ? `?${qs}` : ""}`, { token }).then((response) => ({
    ...response,
    items: response.items.map((item) => ({ ...item, status: normalizeStatus(item.status, legacyEstimateStatusMap, estimateStatuses, "draft") })),
  }));
}

// Trust state of the Knowledge Engine pricing a suggestion or draft line item was
// matched from. See app/modules/costbook/provenance.ts. "documented" never implies
// verified/current/local/nationally-authoritative pricing on its own.
export type CostDataProvenanceStatus = "documented" | "unverified-legacy" | "placeholder";

// Item-level source citation, present only when the matched Knowledge Engine record
// carries real provenance metadata (see cost-item.schema.json).
export interface AIEstimateProvenanceDetail {
  sourceName?: string;
  sourceUrl?: string;
  sourceIdentifier?: string;
  sourceDate?: string;
  retrievedAt?: string;
  confidence?: "low" | "medium" | "high";
  reviewedBy?: string;
  reviewedAt?: string;
}

export interface AIEstimateSuggestion {
  id: string;
  kind: "assembly" | "costItem" | "scope";
  code: string;
  title: string;
  rationale: string;
  quantity: number;
  unit: string;
  confidence: number;
  resolution: {
    status: "resolved" | "unresolved";
    reason: string;
    target: {
      id: string;
      kind: "assembly" | "costItem";
      code: string;
      name: string;
      unitOfMeasure: string;
      matchMethod: "id" | "exact-name" | "contains-name";
      matchScore: number;
    } | null;
  };
  provenanceStatus: CostDataProvenanceStatus;
  provenanceDetail?: AIEstimateProvenanceDetail;
  /**
   * Absent on suggestions produced before the scope-lines slice; those
   * are knowledge candidates. "scope-parse" lines are the contractor's
   * own described items (beta item #4): no costbook target, no price yet.
   */
  source?: "knowledge-runtime" | "scope-parse";
  /** Human-review notes, e.g. a quantity that defaulted to 1. */
  reviewWarnings?: string[];
}

export interface StructuredAIEstimateDraftLineItem {
  draftLineItemId: string;
  // "scope-parse" lines are the contractor's own described items with each
  // item's own quantity (beta item #4): no costbook target, no price yet,
  // no review token — they apply as custom estimate lines.
  source: "knowledge-runtime" | "scope-parse";
  reviewToken: string | null;
  // Null on scope lines, which have no costbook target.
  targetKind: "assembly" | "costItem" | null;
  targetId: string | null;
  targetCode: string | null;
  targetName: string | null;
  targetResolution: AIEstimateSuggestion["resolution"];
  description: string;
  quantity: number;
  unitOfMeasure: string;
  unitCost: number;
  lineCost: number;
  confidence: number;
  rationale: string;
  reviewWarnings: string[];
  costBreakdown: { laborCostPerUnit: number; materialCostPerUnit: number; equipmentCostPerUnit: number; totalUnitCost: number; componentCount?: number } | null;
  provenanceStatus: CostDataProvenanceStatus;
  provenanceDetail?: AIEstimateProvenanceDetail;
  quantityMath?: import("./quantity-math").QuantityMath;
}

export interface ScopeFollowUpQuestion {
  questionKey: string;
  question: string;
  reason: string;
}

export interface StructuredAIEstimateDraft {
  clarification?: import("./estimate-scope-clarification").EstimateScopeClarification;
  followUpQuestions?: ScopeFollowUpQuestion[];
  generationId?: string;
  estimateId: string;
  projectId: string;
  scopeOfWork: string;
  detectedTrade: string | null;
  confidenceScore: number;
  lineItems: StructuredAIEstimateDraftLineItem[];
  subtotalCost: number;
  validation: { status: "blocked" | "needs_review" | "ready_for_review"; reviewRequired: boolean; missingInformation: string[]; warnings: string[] };
  toolRuns: Array<{ name: string; status: "passed" | "warning" | "failed"; summary: string }>;
}

// ATHENA UNDERSTOOD (Option A, 2026-11-30): read-only re-derivation of
// the saved scope's interpretation. No draft is generated, nothing is
// persisted, and no LLM is called — the backend replays the deterministic
// parse over the stored scope. Returns nulls (not an error) when the
// project has no saved scope yet.
export async function getSavedScopeInterpretation(token: string, estimateId: string) {
  const { interpretation } = await apiFetch<{ interpretation: SavedScopeInterpretation }>(
    `/api/v1/estimates/${estimateId}/ai-estimator/interpretation`,
    { token },
  );
  return interpretation;
}


export interface KnowledgeStats {
  readOnly: true;
  assembliesCount: number;
  costItemsCount: number;
  tradesCount: number;
  schemaCount: number;
  indexedKeywordCount: number;
  sourceFileCount: number;
  loadWarnings: string[];
  sources: {
    exportsDir: string;
    knowledgeDir: string;
    schemasDir: string;
  };
}

export interface KnowledgeTrade {
  id: string;
  name: string;
  itemCount: number;
  status: string;
  coverage: string;
  notes: string;
  keywords: string[];
}

export interface KnowledgeSearchResult {
  id: string;
  type: "assembly" | "costItem";
  name: string;
  category: string;
  trade: string | null;
  unitOfMeasure: string | null;
  description: string;
  confidence: number;
  matchedKeywords: string[];
  rationale: string;
  metadata: Record<string, unknown>;
}

export interface KnowledgeScopeMatch {
  detectedTrade: string | null;
  confidenceScore: number;
  assumptions: string[];
  rationale: string[];
  missingInformation: string[];
  reviewWarnings: string[];
  missingInputs: string[];
  humanReviewWarnings: string[];
  matchedAssemblies: KnowledgeSearchResult[];
  matchedCostItems: KnowledgeSearchResult[];
}

export function getKnowledgeStats(token: string) {
  return getVerifiedCachedOrgRead(token, "knowledge-stats", "", () =>
    apiFetch<KnowledgeStats>("/api/v1/knowledge/stats", { token }),
  );
}

export function getKnowledgeTrades(token: string) {
  return getVerifiedCachedOrgRead(token, "knowledge-trades", "", () =>
    apiFetch<KnowledgeTrade[]>("/api/v1/knowledge/trades", { token }),
  );
}

export function getKnowledgeMatchScope(token: string, scopeText: string) {
  return apiFetch<KnowledgeScopeMatch>("/api/v1/knowledge/match", {
    token,
    method: "POST",
    body: JSON.stringify({ scopeText }),
  });
}

export function searchKnowledge(token: string, input: { query: string; type?: "assembly" | "costItem" | "all"; trade?: string; limit?: number }) {
  const params = new URLSearchParams();
  params.set("q", input.query);
  if (input.type) params.set("type", input.type);
  if (input.trade) params.set("trade", input.trade);
  if (input.limit) params.set("limit", String(input.limit));

  return apiFetch<KnowledgeSearchResult[]>(`/api/v1/knowledge/search?${params.toString()}`, { token });
}

export function getProject(token: string, id: string, signal?: AbortSignal) {
  return apiFetch<
    Project & {
      customer: Customer | null;
      estimates: Estimate[];
      siteVisits: SiteVisit[];
      projectFiles: ProjectFile[];
      proposals: Proposal[];
      invoices: Array<Invoice & { lineItems: InvoiceLineItem[] }>;
      contracts: ProjectDetailContract[];
      changeOrders: Array<ChangeOrder & { lineItems: ChangeOrderLineItem[] }>;
      tasks: ProjectTask[];
      jobs: JobSummary[];
    }
  >(`/api/v1/projects/${id}`, { token, signal }).then((project) => ({
    ...project,
    status: normalizeStatus(project.status, legacyProjectStatusMap, projectStatuses, "lead"),
    estimates: project.estimates.map((estimate) => ({ ...estimate, status: normalizeStatus(estimate.status, legacyEstimateStatusMap, estimateStatuses, "draft") })),
    proposals: project.proposals.map((proposal) => ({ ...proposal, status: normalizeStatus(proposal.status, legacyProposalStatusMap, proposalStatuses, "draft") })),
    invoices: project.invoices.map((invoice) => ({ ...invoice, status: normalizeStatus(invoice.status, legacyInvoiceStatusMap, invoiceStatuses, "draft") })),
    contracts: project.contracts.map((contract) => ({ ...contract, status: normalizeStatus(contract.status, legacyContractStatusMap, contractStatuses, "draft") })),
    jobs: project.jobs ?? [],
  }));
}

export interface ChangeOrder {
  id: string;
  projectId: string;
  estimateId: string | null;
  coNumber: number;
  description: string;
  status: ChangeOrderStatus;
  amount: number;
  // Option A ledger (PR #1222): amounts already billed on non-voided
  // invoices, and what remains billable. Set by the project detail
  // endpoint; absent on payloads that predate the ledger.
  billedAmount?: number;
  remainingAmount?: number;
  scheduleImpactDays: number | null;
  approvedAt: string | null;
  rejectedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ChangeOrderLineItem {
  id: string;
  changeOrderId: string;
  costItemId: string | null;
  description: string;
  quantity: number;
  unitCost: number;
  lineCost: number;
  sortOrder: number;
}

export function listChangeOrdersByProject(token: string, projectId: string) {
  return apiFetch<ChangeOrder[]>(`/api/v1/change-orders/by-project/${projectId}`, { token });
}

export function getChangeOrder(token: string, id: string) {
  return apiFetch<ChangeOrder & { lineItems: ChangeOrderLineItem[] }>(`/api/v1/change-orders/${id}`, { token });
}

// --- Closeout and Warranty Workspace (S069) ---
//
// Consumes the closeout API contract as the backend actually exposes it
// (app/modules/closeout/types.ts): GET .../closeout returns
// { closeout, checklist } — the checklist is a separate computed object,
// NOT a field on the closeout row, and it carries no generic `artifacts`
// array. Agreement evidence does not require a signed contract: an
// accepted proposal, an approved estimate, or the completed job itself
// each suffice (audit finding 4 — contract-less small jobs). The final
// invoice must be non-draft/non-voided, and any unpaid balance comes
// back as an explicit warning: readiness is not blocked, but the
// ready/handoff transition requires an acknowledgement the backend
// records as an override. The `missing` list is the backend's own
// readiness verdict and is rendered verbatim. Warranty terms come only
// from what the contractor recorded — the web layer never fills in
// default terms or dates.

export type CloseoutStatus = "draft" | "ready" | "handed_off";

export type CloseoutArtifactState = "present" | "missing" | "not_applicable" | "warning";

export interface CloseoutChecklistArtifact {
  key: string;
  label: string;
  state: CloseoutArtifactState;
  detail?: string;
  sourceId?: string | null;
}

export type CloseoutAgreementBasis = "signed_contract" | "accepted_proposal" | "approved_estimate" | "completed_job";

export interface CloseoutWarning {
  code: "unpaid_balance";
  message: string;
  amount: number;
  invoiceIds: string[];
}

// One row of the artifact checklist as the web renders it: derived from
// the backend's computed checklist (see buildCloseoutChecklistArtifacts
// in the project workspace), never invented by the web layer.
export interface CloseoutChecklist {
  completedJobs: { count: number; ids: string[] };
  signedContract: { present: boolean; contractId: string | null };
  agreement: { present: boolean; basis: CloseoutAgreementBasis | null; sourceId: string | null };
  finalInvoice: {
    present: boolean;
    invoiceId: string | null;
    status: string | null;
    amount: number;
    paidAmount: number;
    unpaidBalance: number;
    unpaidInvoiceIds: string[];
  };
  acceptedProposal: { status: "present" | "missing" | "not_applicable"; proposalId: string | null };
  acceptedEstimate: { status: "present" | "missing" | "not_applicable"; estimateId: string | null };
  openPunchCount: number;
  missing: string[];
  warnings: CloseoutWarning[];
  ready: boolean;
}

export interface ProjectCloseout {
  id: string;
  projectId: string;
  jobId: string | null;
  status: CloseoutStatus;
  notes: string | null;
  // The backend names the ready timestamp `completedAt` (markReady sets
  // status "ready" + completedAt); no separate ready-at field exists.
  completedAt: string | null;
  completedById: string | null;
  handedOffAt: string | null;
  handedOffById: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface GetProjectCloseoutResult {
  closeout: ProjectCloseout;
  checklist: CloseoutChecklist;
}

const CLOSEOUT_AGREEMENT_BASIS_LABELS: Record<CloseoutAgreementBasis, string> = {
  signed_contract: "Signed contract",
  accepted_proposal: "Accepted proposal — no signed contract required",
  approved_estimate: "Approved estimate — no signed contract required",
  completed_job: "Completed job — no contract on this job",
};

// The backend's computed checklist has named checks, not a generic
// artifacts array. Both the staff Closeout tab and the read-only portal
// handoff render them as the artifact checklist rows, in the backend's
// own terms: a completed job, the agreement basis that actually applies
// to this job, a non-draft final invoice, and the payment balance —
// "warning" (not "missing") when money is still owed, because an unpaid
// balance warns and records an override instead of blocking closeout.
// Nothing here invents an artifact the backend did not compute.
export function buildCloseoutChecklistArtifacts(checklist: CloseoutChecklist): CloseoutChecklistArtifact[] {
  const unpaidBalance = checklist.finalInvoice.unpaidBalance ?? 0;
  return [
    {
      key: "completed-job",
      label: "Completed job",
      state: checklist.completedJobs.count > 0 ? "present" : "missing",
    },
    {
      key: "agreement",
      label: "Agreement",
      detail: checklist.agreement.basis ? CLOSEOUT_AGREEMENT_BASIS_LABELS[checklist.agreement.basis] : undefined,
      state: checklist.agreement.present ? "present" : "missing",
      sourceId: checklist.agreement.sourceId,
    },
    {
      key: "final-invoice",
      label: "Final invoice",
      state: checklist.finalInvoice.present ? "present" : "missing",
      sourceId: checklist.finalInvoice.invoiceId,
    },
    {
      key: "payment-balance",
      label: "Payment balance",
      detail: unpaidBalance > 0 ? `$${unpaidBalance.toFixed(2)} still owed` : undefined,
      state: !checklist.finalInvoice.present ? "not_applicable" : unpaidBalance > 0 ? "warning" : "present",
    },
  ];
}

export type PunchItemStatus = "open" | "in_progress" | "resolved" | "verified";

// The backend's punch priority vocabulary is three values only
// (controller Zod enum + service types) — anything else is rejected with a 400.
export type PunchItemPriority = "low" | "medium" | "high";

export interface PunchItem {
  id: string;
  projectId: string;
  jobId?: string | null;
  title: string;
  description?: string | null;
  status: PunchItemStatus;
  priority: PunchItemPriority;
  assignedUserId?: string | null;
  assignedTo?: string | null;
  dueDate?: string | null;
  resolvedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export type WarrantySourceType = "contract" | "invoice" | "other";

export interface WarrantyRecord {
  id: string;
  projectId: string;
  jobId?: string | null;
  contractId?: string | null;
  invoiceId?: string | null;
  title: string;
  coverageText: string;
  sourceType: WarrantySourceType;
  sourceId?: string | null;
  startsAt?: string | null;
  endsAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export function getProjectCloseout(token: string, projectId: string) {
  return apiFetch<GetProjectCloseoutResult>(`/api/v1/closeout/projects/${encodeURIComponent(projectId)}/closeout`, { token });
}

export function listPunchItems(token: string, projectId: string) {
  return apiFetch<PunchItem[]>(`/api/v1/closeout/projects/${encodeURIComponent(projectId)}/punch-items`, { token });
}

export function listWarranties(token: string, projectId: string) {
  return apiFetch<WarrantyRecord[]>(`/api/v1/closeout/projects/${encodeURIComponent(projectId)}/warranties`, { token });
}

// Read-only closeout handoff carried on the public customer-portal project
// DTO. The portal never writes closeout data; it renders exactly the
// handoff truth the contractor shared. `documentHref` is the portal-scoped
// link to the rendered closeout document when the backend provides one.
export interface PortalCloseoutHandoff {
  status: CloseoutStatus;
  checklist: CloseoutChecklist;
  resolvedPunchCount: number;
  openPunchCount: number;
  warranties: WarrantyRecord[];
  documentHref?: string | null;
}

export interface ProjectTask {
  canUpdateStatus?: boolean;
  assignedUserId?: string | null;
  jobId?: string | null;
  id: string;
  projectId: string;
  title: string;
  status: TaskStatus;
  assignedTo: string | null;
  dueDate: string | null;
  priority: "low" | "medium" | "high";
  notes: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface OrganizationProjectTask extends ProjectTask {
  projectName: string;
  projectStatus: ProjectStatus;
  customerName: string | null;
  jobTitle: string | null;
}

export interface ActivityEvent {
  id: string;
  entityType: string;
  entityId: string;
  eventType: string;
  title: string;
  description: string | null;
  actorUserId: string | null;
  metadata: Record<string, unknown> | null;
  occurredAt: string;
  createdAt: string;
}

export function listProjectTasks(token: string, projectId: string) {
  return apiFetch<ProjectTask[]>(`/api/v1/projects/${projectId}/tasks`, { token });
}

/** Open shared tasks from jobs actively assigned to the authenticated caller. */
export function listAssignedJobTasks(token: string, input: { limit?: number } = {}) {
  const params = input.limit ? `?limit=${input.limit}` : "";
  return apiFetch<(OrganizationProjectTask & { jobId: string })[]>(`/api/v1/projects/assigned-job-tasks${params}`, { token }).then(tasks => tasks.map(task => ({
    ...task, projectStatus: normalizeStatus(task.projectStatus, legacyProjectStatusMap, projectStatuses, "lead"),
  })));
}

export function listOrganizationProjectTasks(
  token: string,
  input: {
    limit?: number;
    includeCompleted?: boolean;
    /** Inclusive due-date window for calendar surfaces (#1396). */
    dueFrom?: string;
    dueTo?: string;
    signal?: AbortSignal;
  } = {}
) {
  const params = new URLSearchParams();
  if (input.limit) params.set("limit", String(input.limit));
  if (input.includeCompleted !== undefined) params.set("includeCompleted", String(input.includeCompleted));
  if (input.dueFrom) params.set("dueFrom", input.dueFrom);
  if (input.dueTo) params.set("dueTo", input.dueTo);

  const suffix = params.size > 0 ? `?${params.toString()}` : "";
  return apiFetch<OrganizationProjectTask[]>(`/api/v1/projects/tasks${suffix}`, { token, signal: input.signal }).then((tasks) =>
    tasks.map((task) => ({
      ...task,
      projectStatus: normalizeStatus(task.projectStatus, legacyProjectStatusMap, projectStatuses, "lead"),
    }))
  );
}

export interface OrganizationSiteVisit {
  id: string;
  projectId: string;
  jobId: string | null;
  /** Planned instant; the org feed only returns visits that have one (#1401). */
  scheduledAt: string;
  capturedAt: string | null;
  projectName: string;
  projectStatus: ProjectStatus;
  customerName: string | null;
  jobTitle: string | null;
}

export function listOrganizationSiteVisits(
  token: string,
  input: {
    limit?: number;
    /** Inclusive scheduled-time window for calendar surfaces (#1401). */
    scheduledFrom?: string;
    scheduledTo?: string;
    signal?: AbortSignal;
  } = {}
) {
  const params = new URLSearchParams();
  if (input.limit) params.set("limit", String(input.limit));
  if (input.scheduledFrom) params.set("scheduledFrom", input.scheduledFrom);
  if (input.scheduledTo) params.set("scheduledTo", input.scheduledTo);

  const suffix = params.size > 0 ? `?${params.toString()}` : "";
  return apiFetch<OrganizationSiteVisit[]>(`/api/v1/projects/site-visits${suffix}`, {
    token,
    signal: input.signal,
  }).then((visits) =>
    visits.map((visit) => ({
      ...visit,
      projectStatus: normalizeStatus(visit.projectStatus, legacyProjectStatusMap, projectStatuses, "lead"),
    }))
  );
}

export function listActivityEvents(
  token: string,
  input: {
    entityType?: string;
    entityId?: string;
    eventType?: string;
    limit?: number;
    signal?: AbortSignal;
  } = {}
) {
  const params = new URLSearchParams();
  if (input.entityType) params.set("entityType", input.entityType);
  if (input.entityId) params.set("entityId", input.entityId);
  if (input.eventType) params.set("eventType", input.eventType);
  if (input.limit) params.set("limit", String(input.limit));

  const suffix = params.size > 0 ? `?${params.toString()}` : "";
  return apiFetch<ActivityEvent[]>(`/api/v1/intelligence/activity${suffix}`, { token, signal: input.signal });
}

export interface ProposalDelivery {
  id: string;
  proposalId: string;
  eventType: string;
  deliveryChannel: string;
  recipientEmail: string | null;
  actorUserId: string | null;
  metadata: Record<string, unknown> | null;
  occurredAt: string;
  createdAt: string;
}

export interface ProposalSelection {
  id: string;
  proposalId: string;
  label: string;
  detail: string | null;
  status: "action_required" | "confirmed";
  dueDate: string | null;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface ProposalAllowance {
  id: string;
  proposalId: string;
  description: string;
  amount: number;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface Proposal {
  id: string;
  projectId: string;
  estimateId: string | null;
  // DES-10 Status Check: the create-attempt identity. Optional because web
  // and API deploy independently — an older API omits it and the
  // status-check match falls back to estimateId.
  idempotencyKey?: string | null;
  status: ProposalStatus;
  companyName: string | null;
  showLineItemDetail: boolean;
  scopeOfWork: string | null;
  assumptions: string | null;
  exclusions: string | null;
  timeline: string | null;
  priceLow: number | null;
  priceHigh: number | null;
  finalPrice: number | null;
  paymentScheduleJson: unknown;
  /** D10 per-proposal estimator override; null/absent = inherit the
   * Settings default, {suppressed:true} = no Estimator block here. */
  estimatorOverride?: { suppressed: true } | { name: string; mobile: string | null; email: string | null } | null;
  /** S102 cent-exact payment terms; null when no schedule. */
  paymentTerms?: PaymentTerms | null;
  pdfUrl: string | null;
  termsAndConditions: string | null;
  sentAt: string | null;
  viewedAt: string | null;
  respondedAt: string | null;
  // DES-10-F7: governed public-portal approval record. Optional here
  // because web and API deploy independently — an older API omits them and
  // the UI renders the pre-approval state.
  signerName?: string | null;
  signerEmail?: string | null;
  signatureDataUrl?: string | null;
  signedAt?: string | null;
  declinedReason?: string | null;
  changeRequestNote?: string | null;
  changesRequestedAt?: string | null;
  createdAt: string;
  // DES-10-F7: the revision the customer reviewed. Optional because web
  // and API deploy independently — an older API omits it and the form
  // then sends no expectedUpdatedAt, so the API skips the revision guard.
  updatedAt?: string;
  deliveries: ProposalDelivery[];
  // DES-10-F8: Copperline proposal sections 03 (selections) and 04
  // (allowances). Optional here because web and API deploy independently —
  // an older API omits them and the UI renders the empty state.
  selections?: ProposalSelection[];
  allowances?: ProposalAllowance[];
  // Display-only sum of the allowance rows. Never added to finalPrice.
  allowancesTotal?: number;
  // Send-path design §2: the frozen verified amounts + labels from the
  // proposal's last gated transition. Optional here because web and API
  // deploy independently — an older API omits it and the portal renders
  // the live amounts without labels.
  sendSnapshot?: ProposalSendSnapshot | null;
}

export interface ProposalSendSnapshot {
  version: 1;
  proposalId: string;
  estimateId: string | null;
  checkedAt: string;
  lines: Array<{
    lineId: string;
    description: string;
    quantity: number;
    unitOfMeasure: string;
    lineCost: number;
    label: string | null;
  }>;
  total: number;
  totalLabel: string | null;
  finalPrice: number | null;
  priceLow: number | null;
  priceHigh: number | null;
  rangeLabels: { low: string | null; high: string | null };
  allowances: Array<{ id: string; description: string; amount: number; label: string | null }>;
  // Customer-visible text frozen at the same gated transition. Optional:
  // snapshots frozen before text capture (or an older API) omit these —
  // absent means live fallback, a present null is the frozen value.
  companyName?: string | null;
  showLineItemDetail?: boolean;
  scopeOfWork?: string | null;
  assumptions?: string | null;
  exclusions?: string | null;
  timeline?: string | null;
  termsAndConditions?: string | null;
  /** Manual discount frozen at send (Lane A); absent on legacy snapshots. */
  discountAmount?: number;
  taxAmount?: number;
}

export type PaymentRowKind = "deposit" | "milestone" | "final";
export type PaymentRowBasis = "percent" | "fixed" | "remainder";
export type DueTrigger = "on_acceptance" | "on_job_start" | "on_completion" | "fixed_date" | "manual";

export interface PaymentTermsRow {
  sortOrder: number;
  kind: PaymentRowKind;
  label: string;
  basis: PaymentRowBasis;
  percentBp: number | null;
  fixedCents: number | null;
  amountCents: number;
  dueTrigger: DueTrigger;
  dueDate: string | null;
  notes: string | null;
}

export interface PaymentTerms {
  proposalId: string;
  totalCents: number;
  paymentTermsNote: string | null;
  rows: PaymentTermsRow[];
  legacy: boolean;
  depositWarning: boolean;
}

export interface BillingMilestone {
  id: string;
  planId: string;
  sortOrder: number;
  kind: PaymentRowKind;
  label: string;
  amountCents: number;
  displayAmountDollars: number;
  dueTrigger: DueTrigger;
  dueDate: string | null;
  dueAt: string | null;
  status: "scheduled" | "due" | "invoiced" | "partially_paid" | "paid" | "waived" | "void";
  invoiceId: string | null;
  changeOrderId: string | null;
  paidCents: number;
  balanceCents: number;
  unappliedCents: number;
  waiveReason: string | null;
  notes: string | null;
}

export interface ProjectBillingPlan {
  id: string;
  projectId: string;
  proposalId: string;
  jobId: string | null;
  totalCents: number;
  displayTotalDollars: number;
  paymentTermsNote: string | null;
  acceptedAt: string;
  milestones: BillingMilestone[];
  billedCents: number;
  paidCents: number;
  depositDue: boolean;
}

export interface PaymentTermsDefaults {
  rows: Array<{
    kind?: PaymentRowKind;
    label: string;
    basis: PaymentRowBasis;
    percentBp?: number | null;
    fixedCents?: number | null;
    dueTrigger?: DueTrigger;
    dueDate?: string | null;
    notes?: string | null;
  }>;
  paymentTermsNote: string | null;
}

export function getPaymentTermsDefaults(token: string) {
  return apiFetch<PaymentTermsDefaults | null>("/api/v1/settings/payment-terms-defaults", {
    token,
  }).catch((error: unknown) => {
    // Null only when the API predates S102; operational failures propagate
    // so callers never present the built-in template as saved defaults.
    if (error instanceof ApiClientError && error.status === 404) return null;
    throw error;
  });
}

export interface DueBillingMilestone extends BillingMilestone {
  projectId: string;
  projectName: string;
  customerName: string | null;
  proposalId: string;
}

/**
 * Due, unbilled milestones org-wide. [] only when the API predates S102
 * (404); operational failures propagate so Today marks the source
 * unavailable instead of reporting zero due deposits / "On track".
 */
export function listDueBillingMilestones(token: string, limit = 50) {
  return apiFetch<DueBillingMilestone[]>(`/api/v1/billing-milestones/due?limit=${limit}`, {
    token,
  }).catch((error: unknown) => {
    if (error instanceof ApiClientError && error.status === 404) {
      return [] as DueBillingMilestone[];
    }
    throw error;
  });
}

export function getProjectBillingPlans(token: string, projectId: string) {
  return apiFetch<ProjectBillingPlan[]>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/billing-plans`,
    { token },
  ).catch(() => [] as ProjectBillingPlan[]);
}

export function getProjectBillingPlan(token: string, projectId: string) {
  return apiFetch<ProjectBillingPlan | null>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/billing-plan`,
    { token },
  ).catch(() => null);
}

export interface ProposalPaymentScheduleEntry {
  label: string;
  amountPercent: number;
  notes?: string;
}

export interface ProposalDraftPreview {
  companyName: string;
  normalizedJobType: string | null;
  confidenceScore: number | null;
  missingInfo: string[];
  aiQuestions: string[];
  scopeOfWork: string;
  assumptions: string;
  exclusions: string;
  timeline: string;
  priceLow: number | null;
  priceHigh: number | null;
  paymentSchedule: ProposalPaymentScheduleEntry[];
}

export function getProposal(token: string, id: string) {
  return apiFetch<Proposal>(`/api/v1/proposals/${encodeURIComponent(id)}`, { token }).then((proposal) => ({
    ...proposal,
    status: normalizeStatus(proposal.status, legacyProposalStatusMap, proposalStatuses, "draft"),
  }));
}

/**
 * Retrieves the proposal draft preview for a project.
 *
 * @param projectId - The identifier of the project
 * @returns The project's proposal draft preview
 */
export function getProjectProposalDraft(token: string, projectId: string) {
  return apiFetch<ProposalDraftPreview>(`/api/v1/proposals/project-draft/${projectId}`, { token });
}

export interface ProposalQueueItem {
  id: string;
  projectId: string;
  projectName: string;
  customerName: string | null;
  status: ProposalStatus;
  amount: number | null;
  contractId: string | null;
  sentAt: string | null;
  viewedAt: string | null;
  updatedAt: string;
}

export interface ProposalQueueParams {
  status?: string;
  sent?: boolean;
  viewed?: boolean;
  unsigned?: boolean;
  staleBefore?: string;
  updatedAfter?: string;
  updatedBefore?: string;
  limit?: number;
  cursor?: string;
  signal?: AbortSignal;
}

/**
 * Lists organization-wide proposals matching the specified queue filters.
 *
 * @param params - Optional filters and pagination settings for the proposal queue
 * @returns A paginated proposal queue with canonical proposal statuses
 */
export function listProposalQueue(token: string, params: ProposalQueueParams = {}) {
  const { signal, ...queryParams } = params;
  const qs = buildProposalQueueSearchParams(queryParams).toString();

  return apiFetch<WorkQueueResponse<ProposalQueueItem>>(`/api/v1/proposals${qs ? `?${qs}` : ""}`, { token, signal }).then((response) => ({
    ...response,
    items: response.items.map((item) => ({ ...item, status: normalizeStatus(item.status, legacyProposalStatusMap, proposalStatuses, "draft") })),
  }));
}

export interface InvoiceLineItem {
  id: string;
  description: string;
  quantity: number;
  unitOfMeasure: string;
  unitPrice: number;
  lineTotal: number;
}

export interface InvoiceDelivery {
  id: string;
  eventType: string;
  deliveryChannel: string;
  recipientEmail: string | null;
  actorUserId: string | null;
  metadata: Record<string, unknown> | null;
  occurredAt: string;
  createdAt: string;
}

export interface InvoicePayment {
  id: string;
  amount: number;
  paymentDate: string;
  method: string;
  createdAt: string;
}

export interface InvoiceContractRelation {
  resolution: "resolved" | "ambiguous" | "none";
  contractId: string | null;
  status: "signed" | null;
  signedAt: string | null;
}

export interface Invoice {
  id: string;
  projectId: string;
  estimateId: string | null;
  proposalId: string | null;
  // Resolved server-side (most recent signed contract on the project;
  // ambiguous/none resolve to no contract). Optional so fixtures and
  // older payloads keep compiling; the detail page falls back to the
  // project's contracts list when absent.
  contractRelation?: InvoiceContractRelation;
  invoiceNumber: number;
  type: "full" | "progress";
  status: InvoiceStatus;
  percentComplete: number | null;
  amount: number;
  subtotal: number;
  taxPct: number;
  taxAmount: number;
  dueDate: string | null;
  // Customer-facing note printed on the PDF. Optional so fixtures and
  // older payloads keep compiling.
  notes?: string | null;
  // Cumulative billing-cap override record (audit finding 10); null when
  // billed within estimate/contract + approved change orders.
  billingCapOverride?: {
    reason: string;
    actorUserId: string | null;
    basisKind: string;
    capCents: number;
    priorBilledCents: number;
    overageCents: number;
    recordedAt: string;
  } | null;
  sentAt: string | null;
  viewedAt: string | null;
  paidAt: string | null;
  createdAt: string;
  paidAmount: number;
  balanceDue: number;
  payments: InvoicePayment[];
  deliveries: InvoiceDelivery[];
}

/**
 * Retrieves an invoice and its line items.
 *
 * @param id - The invoice identifier
 * @returns The invoice with its status normalized to a canonical value
 */
export function getInvoice(token: string, id: string) {
  return apiFetch<Invoice & { lineItems: InvoiceLineItem[] }>(`/api/v1/invoices/${id}`, { token }).then((invoice) => ({
    ...invoice,
    status: normalizeStatus(invoice.status, legacyInvoiceStatusMap, invoiceStatuses, "draft"),
  }));
}

export interface InvoiceQueueItem {
  id: string;
  documentNumber: number;
  projectId: string;
  projectName: string;
  customerName: string | null;
  status: InvoiceStatus;
  amount: number;
  paidAmount: number;
  balanceDue: number;
  dueDate: string | null;
  updatedAt: string;
  /** S102: set when this invoice bills a payment-schedule milestone. */
  billingMilestoneId?: string | null;
  milestoneKind?: PaymentRowKind | null;
  milestoneLabel?: string | null;
}

export interface InvoiceQueueParams {
  status?: string;
  sent?: boolean;
  overdue?: boolean;
  partiallyPaid?: boolean;
  unpaid?: boolean;
  updatedAfter?: string;
  updatedBefore?: string;
  limit?: number;
  cursor?: string;
}

/**
 * Lists invoices in the organization work queue.
 *
 * @param params - Optional filters and pagination settings for the queue
 * @returns A paginated invoice queue with canonical invoice statuses
 */
export function listInvoiceQueue(token: string, params: InvoiceQueueParams = {}) {
  const qs = buildInvoiceQueueSearchParams(params).toString();

  return apiFetch<WorkQueueResponse<InvoiceQueueItem>>(`/api/v1/invoices${qs ? `?${qs}` : ""}`, { token }).then((response) => ({
    ...response,
    items: response.items.map((item) => ({ ...item, status: normalizeStatus(item.status, legacyInvoiceStatusMap, invoiceStatuses, "draft") })),
  }));
}

export interface ContractEvent {
  id: string;
  eventType: string;
  actorUserId: string | null;
  recipientEmail: string | null;
  metadata: Record<string, unknown> | null;
  occurredAt: string;
  createdAt: string;
}

export interface Contract {
  id: string;
  projectId: string;
  proposalId: string;
  status: ContractStatus;
  termsText: string;
  contractAmount: number | null;
  snapshot: Record<string, unknown> | null;
  signerName: string | null;
  signerEmail: string | null;
  signatureDataUrl: string | null;
  signatureIpReported: string | null;
  signatureUserAgentReported: string | null;
  signedAt: string | null;
  createdAt: string;
  events: ContractEvent[];
}

// The project-detail endpoint (getProject) narrows its contract payload:
// it does not fetch termsText (or the signature/snapshot detail fields)
// and restores the omitted keys as null, so termsText is always null on
// that route. Full-contract endpoints (getContract, listContractsByProject,
// portal) still return the stored terms and keep the Contract type above.
export type ProjectDetailContract = Omit<Contract, "termsText"> & {
  termsText: string | null;
};

export function listContractsByProject(token: string, projectId: string) {
  return apiFetch<Contract[]>(`/api/v1/contracts/by-project/${projectId}`, { token }).then((contracts) =>
    contracts.map((contract) => ({ ...contract, status: normalizeStatus(contract.status, legacyContractStatusMap, contractStatuses, "draft") }))
  );
}

export function getContract(token: string, id: string) {
  return apiFetch<Contract>(`/api/v1/contracts/${id}`, { token }).then((contract) => ({
    ...contract,
    status: normalizeStatus(contract.status, legacyContractStatusMap, contractStatuses, "draft"),
  }));
}

export interface ProjectMessage {
  id: string;
  projectId: string;
  authorKind: "staff" | "customer";
  authorName: string;
  body: string;
  staffReadAt: string | null;
  customerReadAt: string | null;
  createdAt: string;
}

export interface ProjectMessageThread {
  messages: ProjectMessage[];
  unreadCount: number;
  truncated: boolean;
}

/** Staff thread read (dark behind PROJECT_MESSAGING_ENABLED; 404 while off). */
export function listProjectMessages(token: string, projectId: string) {
  return apiFetch<ProjectMessageThread>(`/api/v1/projects/${projectId}/messages`, { token });
}

/** Portal thread read for the session customer's own Project. */
export function listPortalProjectMessages(projectId: string) {
  return customerPortalApiFetch<ProjectMessageThread>(
    `/api/v1/customer-portal/projects/${projectId}/messages`
  );
}

export function getPortalProjects() {
  return customerPortalApiFetch<Project[]>("/api/v1/customer-portal/projects").then((projects) =>
    projects.map((project) => ({ ...project, status: normalizeStatus(project.status, legacyProjectStatusMap, projectStatuses, "lead") }))
  );
}

export function getPortalProject(id: string) {
  return customerPortalApiFetch<Project & {
    customer: Customer | null;
    proposals: Proposal[];
    invoices: Array<Invoice & { lineItems: InvoiceLineItem[] }>;
    contracts: Contract[];
    closeout?: PortalCloseoutHandoff | null;
    billingPlan?: ProjectBillingPlan | null;
    billingPlans?: ProjectBillingPlan[];
  }>(`/api/v1/customer-portal/projects/${id}`).then((project) => ({
    ...project,
    status: normalizeStatus(project.status, legacyProjectStatusMap, projectStatuses, "lead"),
    proposals: project.proposals.map((proposal) => ({ ...proposal, status: normalizeStatus(proposal.status, legacyProposalStatusMap, proposalStatuses, "draft") })),
    invoices: project.invoices.map((invoice) => ({ ...invoice, status: normalizeStatus(invoice.status, legacyInvoiceStatusMap, invoiceStatuses, "draft") })),
    contracts: project.contracts.map((contract) => ({ ...contract, status: normalizeStatus(contract.status, legacyContractStatusMap, contractStatuses, "draft") })),
  }));
}

export function getPortalProposal(id: string) {
  return customerPortalApiFetch<Proposal>(`/api/v1/customer-portal/proposals/${id}`).then((proposal) => ({
    ...proposal,
    status: normalizeStatus(proposal.status, legacyProposalStatusMap, proposalStatuses, "draft"),
  }));
}

export function getPortalInvoice(id: string) {
  return customerPortalApiFetch<Invoice & { lineItems: InvoiceLineItem[] }>(`/api/v1/customer-portal/invoices/${id}`).then((invoice) => ({
    ...invoice,
    status: normalizeStatus(invoice.status, legacyInvoiceStatusMap, invoiceStatuses, "draft"),
  }));
}

export function getPortalContract(id: string) {
  return customerPortalApiFetch<Contract>(`/api/v1/customer-portal/contracts/${id}`).then((contract) => ({
    ...contract,
    status: normalizeStatus(contract.status, legacyContractStatusMap, contractStatuses, "draft"),
  }));
}

// --- Dispatcher Workspace ---
//
// Consumes the jobs list/summary endpoints described in the dispatcher
// workspace API contract. These job records are additive/separate from
// `JobSummary` above (which is scoped to a single project's job list) - the
// dispatch list is org-wide, paginated, and carries project/customer/
// technician context the project-scoped summary does not.

export interface DispatchJobTechnician {
  assignmentId?: string;
  userId: string;
  name: string;
}

export interface DispatchJob {
  updatedAt?: string;
  id: string;
  jobNumber: string;
  title: string;
  status: JobStatus;
  priority: string | null;
  scheduledStart: string | null;
  scheduledEnd: string | null;
  archivedAt: string | null;
  project: { id: string; name: string; siteAddress: string | null } | null;
  customer: { id: string; name: string } | null;
  assignedTechnicians: DispatchJobTechnician[];
  isOverdue: boolean;
  isUnassigned: boolean;
  needsAttention: boolean;
  completedAt?: string | null;
  readyForInvoiceAt?: string | null;
}

export interface DispatchJobListResponse {
  items: DispatchJob[];
  page: number;
  pageSize: number;
  total: number;
}

export interface DispatchJobListParams {
  status?: string;
  priority?: string;
  technicianId?: string;
  unassigned?: boolean;
  needsAttention?: boolean;
  readyForInvoice?: boolean;
  scheduledFrom?: string;
  scheduledTo?: string;
  projectId?: string;
  customerId?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}

export function listJobsForDispatch(token: string, params: DispatchJobListParams = {}) {
  const query = new URLSearchParams();
  if (params.status) query.set("status", params.status);
  if (params.priority) query.set("priority", params.priority);
  if (params.technicianId) query.set("technicianId", params.technicianId);
  if (params.unassigned != null) query.set("unassigned", String(params.unassigned));
  if (params.needsAttention != null) query.set("needsAttention", String(params.needsAttention));
  if (params.readyForInvoice != null) query.set("readyForInvoice", String(params.readyForInvoice));
  if (params.scheduledFrom) query.set("scheduledFrom", params.scheduledFrom);
  if (params.scheduledTo) query.set("scheduledTo", params.scheduledTo);
  if (params.projectId) query.set("projectId", params.projectId);
  if (params.customerId) query.set("customerId", params.customerId);
  if (params.search) query.set("search", params.search);
  if (params.page != null) query.set("page", String(params.page));
  if (params.pageSize != null) query.set("pageSize", String(params.pageSize));
  const qs = query.toString();

  return apiFetch<DispatchJobListResponse>(`/api/v1/jobs${qs ? `?${qs}` : ""}`, { token });
}

export interface FieldJobDetail extends DispatchJob {
  tasks?: Array<{
    canUpdateStatus?: boolean;
    assignedUserId?: string | null;
    updatedAt?: string;
    id: string;
    title: string;
    status: string;
    priority: string;
    dueDate: string | null;
    assignedTo: string | null;
    completedAt: string | null;
    notes: string | null;
  }>;
  sourceProposalId?: string | null;
  acceptedBaselineJson?: unknown;
  description: string;
  jobType: string;
  arrivalWindowStart: string | null;
  arrivalWindowEnd: string | null;
  estimatedDurationMinutes: number | null;
  actualStart: string | null;
  actualEnd: string | null;
  completedAt: string | null;
  readyForInvoiceAt: string | null;
  serviceAddress: {
    id: string;
    label: string | null;
    addressLine1: string;
    addressLine2: string | null;
    city: string;
    state: string;
    postalCode: string;
    country: string | null;
  } | null;
  equipment: Array<{
    id: string;
    name: string;
    manufacturer: string | null;
    model: string | null;
    serialNumber: string | null;
    status: string;
  }>;
  notes: Array<{
    id: string;
    body: string;
    authorUserId: string | null;
    createdAt: string;
    updatedAt: string;
  }>;
  recentActivity: Array<{
    id: string;
    eventType: string;
    title: string;
    description: string | null;
    actorUserId: string | null;
    occurredAt: string;
    metadata: Record<string, unknown> | null;
  }>;
}

export function getFieldJob(token: string, jobId: string) {
  return apiFetch<FieldJobDetail>(`/api/v1/jobs/${jobId}`, { token });
}

export type JobExpenseCategory = "labor" | "material" | "equipment" | "disposal" | "subcontractor" | "other";

export interface JobExpense {
  id: string;
  jobId: string;
  orgId: string;
  amountCents: number;
  currency: "USD";
  description: string;
  paymentResponsibility: "contractor" | "customer";
  category: JobExpenseCategory;
  vendor: string;
  receiptNote: string;
  receiptStoragePath: string | null;
  receiptFileName: string | null;
  receiptContentType: "image/png" | "image/jpeg" | "application/pdf" | null;
  receiptSizeBytes: number | null;
  incurredOn: string;
  createdById: string;
  createdAt: string;
  updatedAt: string;
  voidedAt: string | null;
  voidedById: string | null;
  voidReason: string;
}

export interface JobCostSummary {
  jobId: string;
  projectId: string;
  expenseCount: number;
  actualCents: number;
  customerPaidCents: number;
  byCategoryCents: Record<string, number>;
  estimatedCents: number | null;
  estimateId: string | null;
  varianceCents: number | null;
  recognizedRevenueCents: null;
  profitCents: null;
  profitStatus: "revenue_not_attributed_to_job";
}

export interface JobExpenseEvent {
  id: string;
  expenseId: string;
  eventType: "created" | "updated" | "receipt_linked" | "voided";
  actorUserId: string;
  createdAt: string;
  payload: unknown;
}

export function listJobExpenses(token: string, jobId: string) {
  return apiFetch<JobExpense[]>(`/api/v1/jobs/${jobId}/expenses`, { token });
}

export function getJobCostSummary(token: string, jobId: string) {
  return apiFetch<JobCostSummary>(`/api/v1/jobs/${jobId}/expenses/summary`, { token });
}

export interface ProjectJobExpenses {
  jobId: string;
  expenses: JobExpense[];
  summary: JobCostSummary;
}

/**
 * Project Expenses-tab batch read: every job's expense list + cost
 * summary in one request, replacing the unbounded 2-requests-per-job
 * fan-out. Entries cover every job on the project (empty list +
 * zeroed summary when a job has no expenses).
 */
export function listProjectJobExpenses(token: string, projectId: string) {
  return apiFetch<ProjectJobExpenses[]>(`/api/v1/projects/${projectId}/job-expenses`, { token });
}

export async function listFieldJobs(token: string, todayRange: { start: string; end: string }) {
  const scheduledTo = toInclusiveEndBoundary(todayRange.end);
  const [scheduled, unscheduled] = await Promise.all([
    listJobsForDispatch(token, {
      scheduledFrom: todayRange.start,
      scheduledTo,
      page: 1,
      pageSize: 100,
    }),
    listJobsForDispatch(token, { status: "unscheduled", page: 1, pageSize: 100 }),
  ]);

  const byId = new Map([...scheduled.items, ...unscheduled.items].map((job) => [job.id, job]));
  return [...byId.values()].sort((left, right) => {
    if (!left.scheduledStart && !right.scheduledStart) return left.jobNumber.localeCompare(right.jobNumber);
    if (!left.scheduledStart) return 1;
    if (!right.scheduledStart) return -1;
    return left.scheduledStart.localeCompare(right.scheduledStart);
  });
}

export interface DispatchSummary {
  activeJobs: number;
  unscheduledJobs: number;
  scheduledToday: number;
  overdueActionable: number;
  needsAttention: number;
  timezone: { source: "organization" | "utc_fallback"; value: string };
  todayRangeUtc: { start: string; end: string };
  weekRangeUtc: { start: string; end: string };
  generatedAt: string;
  // Honest labeling for whether these counts are org-wide or narrowed to
  // only the caller's assigned jobs (the backend's jobs-table RLS policy
  // narrows non-owner/admin/dispatcher callers automatically - see
  // DispatchSummaryDTO in app/modules/jobs/types.ts).
  scope: { source: "organization" | "assigned_only"; role: string };
}

export function getDispatchSummary(token: string, options: { signal?: AbortSignal } = {}) {
  return apiFetch<DispatchSummary>("/api/v1/jobs/dispatch-summary", { token, signal: options.signal });
}

// S094 Today bootstrap aggregate: one authenticated request returning
// every Today queue section (payloads verbatim from the individual
// endpoints, per-section ready/unavailable/restricted state mirroring
// loadTodayData's per-source semantics). Not yet consumed by
// loadTodayData — staging evidence must prove the collapsed read
// before the fan-out is retired.
export type TodayBootstrapSection<T> =
  | { state: "ready"; data: T }
  | { state: "unavailable" }
  | { state: "restricted" };

export interface TodayBootstrapResponse {
  generatedAt: string;
  sections: {
    settings: TodayBootstrapSection<OrganizationSettingsResponse>;
    dispatchSummary: TodayBootstrapSection<DispatchSummary>;
    schedule: TodayBootstrapSection<{ items: DispatchJob[]; total: number; complete: boolean }>;
    overdueJobs: TodayBootstrapSection<{ items: DispatchJob[]; total: number; complete: boolean }>;
    upcomingJobs: TodayBootstrapSection<{ items: DispatchJob[]; total: number; complete: boolean }>;
    tasks: TodayBootstrapSection<OrganizationProjectTask[]>;
    proposals: TodayBootstrapSection<WorkQueueResponse<ProposalQueueItem>>;
    proposalsUnsigned: TodayBootstrapSection<WorkQueueResponse<ProposalQueueItem>>;
    estimates: TodayBootstrapSection<WorkQueueResponse<EstimateQueueItem>>;
    billingMilestones: TodayBootstrapSection<DueBillingMilestone[]>;
    invoices: TodayBootstrapSection<WorkQueueResponse<InvoiceQueueItem>>;
    approvals: TodayBootstrapSection<AthenaApprovalRecord[]>;
    conflicts: TodayBootstrapSection<ScheduleConflictResult>;
  };
}

export function getTodayBootstrap(
  token: string,
  options: { includeRecentUnsigned?: boolean; signal?: AbortSignal } = {},
) {
  const qs = options.includeRecentUnsigned ? "?includeRecentUnsigned=true" : "";
  return apiFetch<TodayBootstrapResponse>(`/api/v1/today/bootstrap${qs}`, {
    token,
    signal: options.signal,
  });
}

// Crew groups (beta fix-list item 16): named groups of crew members that
// dispatch assigns to a job as one unit. Mirrors
// app/modules/crew-groups/types.ts.
export interface CrewGroupMember {
  id: string;
  userId: string;
  name: string | null;
  email: string;
  role: string | null;
  isLead: boolean;
  joinedAt: string;
}

export interface CrewAssignedJob {
  jobCrewAssignmentId: string;
  jobId: string;
  jobNumber: string;
  title: string;
  status: string;
  scheduledStart: string | null;
  scheduledEnd: string | null;
  assignedAt: string;
}

export interface SiteVisitCrewAssignmentMember {
  userId: string;
  name: string | null;
  email: string;
  role: string | null;
  isLead: boolean;
}

export interface CrewAssignedSiteVisit {
  siteVisitCrewAssignmentId: string;
  siteVisitId: string;
  projectId: string;
  projectName: string;
  scheduledAt: string | null;
  assignedAt: string;
  members: SiteVisitCrewAssignmentMember[];
}

export interface SiteVisitCrewAssignment {
  id: string;
  siteVisitId: string;
  crewGroupId: string;
  crewGroupName: string;
  assignedById: string;
  assignedAt: string;
  removedAt: string | null;
  members: SiteVisitCrewAssignmentMember[];
}

export interface CrewGroup {
  id: string;
  orgId: string;
  name: string;
  leadUserId: string | null;
  isActive: boolean;
  members: CrewGroupMember[];
  assignedJobs: CrewAssignedJob[];
  assignedSiteVisits: CrewAssignedSiteVisit[];
  createdAt: string;
  updatedAt: string;
}

export function listCrewGroups(token: string) {
  return apiFetch<CrewGroup[]>("/api/v1/crew-groups", { token });
}

export function listSiteVisitCrewAssignments(token: string, siteVisitId: string) {
  return apiFetch<SiteVisitCrewAssignment[]>(
    `/api/v1/site-visits/${encodeURIComponent(siteVisitId)}/crew-assignments`,
    { token }
  );
}

// dispatchRules.getOrgDayBoundaryUtc/getRollingWindowUtc (backend) document
// `end` as an EXCLUSIVE upper bound (the start of the next day/window),
// matching how JobsService.getDispatchSummary itself queries
// `scheduledStart: { lt: todayEnd }`. But GET /api/v1/jobs's `scheduledTo`
// filter is INCLUSIVE (overlap semantics since #1396: a job is returned
// when it starts no later than scheduledTo and overlaps scheduledFrom).
// Passing the exclusive boundary straight through would let a job
// scheduled at exactly local midnight of the next day slip into "today"/"this
// week". Subtract 1ms to convert the exclusive boundary into the inclusive
// one this endpoint actually expects. Shared by any caller that turns a
// DispatchSummary range into a listJobsForDispatch scheduledTo filter.
export function toInclusiveEndBoundary(exclusiveEndIso: string): string {
  return new Date(new Date(exclusiveEndIso).getTime() - 1).toISOString();
}

// --- Athena Observability (A10) ---
//
// Read-only reporting surface over app/modules/athena-observability/types.ts
// (the backend's source of truth - these interfaces are mirrored, not
// imported, since web/ and app/ are separate workspaces). Every shape here
// matches that file field-for-field. All endpoints are mounted at
// /api/v1/athena/observability and require an owner/admin session - see
// web/src/lib/athena-access.ts for the role-gating helper every Athena page
// uses before calling any of these.

export const athenaKernelStates = [
  "created",
  "context_building",
  "routing",
  "planning",
  "policy_check",
  "awaiting_approval",
  "executing",
  "degraded",
  "needs_clarification",
  "partially_succeeded",
  "succeeded",
  "failed",
  "denied",
  "expired",
  "cancelled",
] as const;
export type AthenaKernelState = (typeof athenaKernelStates)[number];

export const athenaTelemetrySpanTypes = ["kernel", "context", "planner", "tool", "action", "approval", "memory", "event", "model"] as const;
export type AthenaTelemetrySpanType = (typeof athenaTelemetrySpanTypes)[number];
export type AthenaTelemetryStatus = "ok" | "error" | "denied" | "degraded";
export type AthenaTelemetryRedaction = "none" | "metadata_only" | "field_redacted" | "payload_omitted";

export interface AthenaTelemetryCost {
  provider?: string;
  model?: string;
  inputTokens?: number;
  outputTokens?: number;
  estimatedUsd?: number;
}

export interface AthenaTelemetrySpan {
  id: string;
  orgId: string;
  executionId: string;
  requestId: string;
  traceId: string;
  spanType: AthenaTelemetrySpanType;
  status: AthenaTelemetryStatus;
  durationMs: number;
  redaction: AthenaTelemetryRedaction;
  cost: AthenaTelemetryCost | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface AthenaTraceExecutionSummary {
  executionId: string;
  orgId: string;
  requestId: string;
  traceId: string;
  actorUserId: string;
  canonicalRole: string;
  requestSource: string;
  state: AthenaKernelState;
  roundTrips: number;
  safeSummary: string | null;
  safeErrorCode: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export interface AthenaTraceTransition {
  fromState: AthenaKernelState | null;
  toState: AthenaKernelState;
  reasonCode: string;
  createdAt: string;
}

export interface AthenaTraceCompleteness {
  expectedSpanTypes: AthenaTelemetrySpanType[];
  observedSpanTypes: AthenaTelemetrySpanType[];
  missingSpanTypes: AthenaTelemetrySpanType[];
  score: number;
}

export interface AthenaTraceDetail {
  execution: AthenaTraceExecutionSummary;
  transitions: AthenaTraceTransition[];
  spans: AthenaTelemetrySpan[];
  completeness: AthenaTraceCompleteness;
}

export interface AthenaTraceSearchResultRow {
  execution: AthenaTraceExecutionSummary;
  spanCount: number;
  errorSpanCount: number;
  totalCostUsd: number | null;
}

export interface AthenaTraceSearchResult {
  rows: AthenaTraceSearchResultRow[];
  nextCursor: string | null;
}

export interface AthenaTraceSearchParams {
  traceId?: string;
  requestId?: string;
  executionId?: string;
  status?: AthenaKernelState;
  toolId?: string;
  model?: string;
  provider?: string;
  actorUserId?: string;
  from?: string;
  to?: string;
  limit?: number;
  cursor?: string;
}

export interface AthenaMetricsWindow {
  from: string;
  to: string;
}

export interface AthenaOverviewMetrics {
  window: AthenaMetricsWindow;
  requestCount: number;
  successRate: number;
  errorRate: number;
  degradedRate: number;
  deniedRate: number;
  latencyMsP50: number | null;
  latencyMsP95: number | null;
  latencyMsP99: number | null;
  totalCostUsd: number;
  averageTraceCompleteness: number | null;
}

export interface AthenaToolMetric {
  toolId: string;
  invocationCount: number;
  successCount: number;
  failureCount: number;
  successRate: number;
  latencyMsP50: number | null;
  latencyMsP95: number | null;
}

export interface AthenaModelMetric {
  provider: string;
  model: string;
  invocationCount: number;
  failureCount: number;
  inputTokens: number;
  outputTokens: number;
  estimatedUsd: number;
  latencyMsP50: number | null;
  latencyMsP95: number | null;
}

type AthenaRecordedSpend = {
  state: "below_limit" | "reached";
  estimatedSpendUsd: number;
  capUsd: number;
  resetsAt: string;
};

export type AthenaDailySpend = { state: "inactive" } | AthenaRecordedSpend;
export type AthenaMonthlySpend = { state: "inactive" | "unconfigured" | "invalid" } | AthenaRecordedSpend;

export interface AthenaCostSummary {
  window: AthenaMetricsWindow;
  totalEstimatedUsd: number;
  costPerRequestUsd: number | null;
  costPerSuccessfulRequestUsd: number | null;
  byProvider: { provider: string; estimatedUsd: number }[];
  byModel: { provider: string; model: string; estimatedUsd: number }[];
}

export interface AthenaEventHealthSummary {
  window: AthenaMetricsWindow;
  eventCount: number;
  deliveryCount: number;
  deliverySuccessRate: number;
  pendingRetryCount: number;
  deadLetterCount: number;
  deadLetterCountByType: { type: string; count: number }[];
}

export const athenaAlertSeverities = ["critical", "high", "medium", "low"] as const;
export type AthenaAlertSeverity = (typeof athenaAlertSeverities)[number];

export const athenaAlertStatuses = ["active", "resolved"] as const;
export type AthenaAlertStatus = (typeof athenaAlertStatuses)[number];

export interface AthenaAlertRecord {
  id: string;
  orgId: string;
  ruleId: string;
  dedupeKey: string;
  severity: AthenaAlertSeverity;
  status: AthenaAlertStatus;
  summary: string;
  metadata: Record<string, unknown>;
  firstSeenAt: string;
  lastSeenAt: string;
  resolvedAt: string | null;
}

export interface AthenaMetricsWindowParams {
  from?: string;
  to?: string;
}

function buildAthenaWindowQuery(window: AthenaMetricsWindowParams): string {
  const params = new URLSearchParams();
  if (window.from) params.set("from", window.from);
  if (window.to) params.set("to", window.to);
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

export interface AthenaSourceReview {
  id: string;
  title: string;
  authority: string;
  state: "pending" | "reviewed" | "stale" | "superseded" | "retired";
  dataAsOf: string | null;
  lastReviewedAt: string | null;
  revalidateBy: string | null;
}

export function getAthenaSourceReviews(token: string, signal?: AbortSignal) {
  return apiFetch<{ sources: AthenaSourceReview[] }>("/api/v1/athena/observability/source-reviews", { token, cache: "no-store", signal });
}

export function getAthenaObservabilityOverview(token: string, window: AthenaMetricsWindowParams = {}) {
  return apiFetch<AthenaOverviewMetrics>(`/api/v1/athena/observability/overview${buildAthenaWindowQuery(window)}`, { token });
}

export function searchAthenaTraces(token: string, params: AthenaTraceSearchParams = {}) {
  const query = new URLSearchParams();
  if (params.traceId) query.set("traceId", params.traceId);
  if (params.requestId) query.set("requestId", params.requestId);
  if (params.executionId) query.set("executionId", params.executionId);
  if (params.status) query.set("status", params.status);
  if (params.toolId) query.set("toolId", params.toolId);
  if (params.model) query.set("model", params.model);
  if (params.provider) query.set("provider", params.provider);
  if (params.actorUserId) query.set("actorUserId", params.actorUserId);
  if (params.from) query.set("from", params.from);
  if (params.to) query.set("to", params.to);
  if (params.limit != null) query.set("limit", String(params.limit));
  if (params.cursor) query.set("cursor", params.cursor);
  const qs = query.toString();
  return apiFetch<AthenaTraceSearchResult>(`/api/v1/athena/observability/traces${qs ? `?${qs}` : ""}`, { token });
}

export function getAthenaTraceByTrace(token: string, traceId: string) {
  return apiFetch<AthenaTraceDetail>(`/api/v1/athena/observability/traces/by-trace/${traceId}`, { token });
}

export function getAthenaTraceByRequest(token: string, requestId: string) {
  return apiFetch<AthenaTraceDetail>(`/api/v1/athena/observability/traces/by-request/${requestId}`, { token });
}

export function getAthenaToolMetrics(token: string, window: AthenaMetricsWindowParams = {}) {
  return apiFetch<AthenaToolMetric[]>(`/api/v1/athena/observability/tools${buildAthenaWindowQuery(window)}`, { token });
}

export function getAthenaModelMetrics(token: string, window: AthenaMetricsWindowParams = {}) {
  return apiFetch<AthenaModelMetric[]>(`/api/v1/athena/observability/models${buildAthenaWindowQuery(window)}`, { token });
}

export function getAthenaDailySpend(token: string) {
  return apiFetch<AthenaDailySpend>("/api/v1/athena/observability/daily-spend", {
    token,
    cache: "no-store",
    signal: AbortSignal.timeout(3_000),
  });
}

export function getAthenaMonthlySpend(token: string) {
  return apiFetch<AthenaMonthlySpend>("/api/v1/athena/observability/monthly-spend", {
    token,
    cache: "no-store",
    signal: AbortSignal.timeout(3_000),
  });
}

export function getAthenaCostSummary(token: string, window: AthenaMetricsWindowParams = {}) {
  return apiFetch<AthenaCostSummary>(`/api/v1/athena/observability/cost${buildAthenaWindowQuery(window)}`, { token });
}

export function getAthenaEventHealth(token: string, window: AthenaMetricsWindowParams = {}) {
  return apiFetch<AthenaEventHealthSummary>(`/api/v1/athena/observability/events${buildAthenaWindowQuery(window)}`, { token });
}

// S077 retry and dead-letter operator controls (owner/admin, org-scoped,
// redacted). Reads are not flag-gated; mutations return 404 until
// OPERATOR_CONTROLS_MUTATIONS_ENABLED is enabled after staging evidence.
export interface OperatorEmailOutboxRow {
  id: string; kind: string; status: string; attempts: number;
  nextAttemptAt: string; firstAttemptAt: string | null;
  lastFailureCode: string | null; providerMessageId: string | null;
  sentAt: string | null; createdAt: string; updatedAt: string;
  reviewed: boolean;
  reissuance: { path: string; warning: string } | null;
}
export interface OperatorAthenaDeliveryRow {
  id: string; eventId: string; eventType: string | null; subscriberId: string;
  status: string; attemptCount: number; nextAttemptAt: string;
  lastError: string | null; isReplay: boolean; createdAt: string;
}
export interface OperatorAthenaDeadLetterRow {
  id: string; deliveryId: string; eventId: string; eventType: string | null;
  subscriberId: string; failureReason: string; attemptCount: number;
  createdAt: string; resolvedAt: string | null; resolution: string | null;
  replayDeliveryId: string | null;
}
export interface OperatorJobRunRow {
  id: string; jobName: string; status: string; attempt: number;
  correlationId: string; failureCode: string | null;
  counts: Record<string, unknown>; triggerSource: string;
  startedAt: string; finishedAt: string | null;
}
export interface OperatorPage<T> { rows: T[]; limit: number; offset: number }

export function getOperatorStatus(token: string) {
  return apiFetch<{ mutationsEnabled: boolean }>("/api/v1/operations/status", { token, cache: "no-store" });
}
export function listOperatorEmailOutbox(token: string) {
  return apiFetch<OperatorPage<OperatorEmailOutboxRow>>("/api/v1/operations/email-outbox?limit=50", { token, cache: "no-store" });
}
export function listOperatorAthenaDeliveries(token: string) {
  return apiFetch<OperatorPage<OperatorAthenaDeliveryRow>>("/api/v1/operations/athena-deliveries?limit=50", { token, cache: "no-store" });
}
export function listOperatorAthenaDeadLetters(token: string) {
  return apiFetch<OperatorPage<OperatorAthenaDeadLetterRow>>("/api/v1/operations/athena-dead-letters?limit=50", { token, cache: "no-store" });
}
export function listOperatorJobRuns(token: string) {
  return apiFetch<OperatorPage<OperatorJobRunRow>>("/api/v1/operations/job-runs?limit=50", { token, cache: "no-store" });
}

export function listAthenaAlerts(token: string, params: { status?: AthenaAlertStatus } = {}) {
  const query = new URLSearchParams();
  if (params.status) query.set("status", params.status);
  const qs = query.toString();
  return apiFetch<AthenaAlertRecord[]>(`/api/v1/athena/observability/alerts${qs ? `?${qs}` : ""}`, { token });
}

export interface AthenaApprovalRecord {
  approvalId: string;
  userId: string;
  organizationId: string;
  actionId: string;
  toolId: string;
  toolVersion: string;
  riskLevel: "low" | "medium" | "high";
  approvedAt: string;
  approvedBy: string;
  expiration: string;
  status: "pending" | "granted" | "denied" | "revoked" | "expired";
  idempotencyKey: string;
  inputHash: string;
  planId: string;
  stepId: string;
  metadata: Record<string, unknown>;
}

export interface AthenaApprovalAuditRecord {
  id: string;
  timestamp: string;
  eventType: "request_received" | "context_gathered" | "tools_considered" | "action_attempted" | "approval_requested" | "execution_completed" | "failure";
  actorUserId: string | null;
  actorRole: string | null;
  metadata: Record<string, unknown>;
}

export interface AthenaApprovalDetail {
  approval: AthenaApprovalRecord;
  auditEvents: AthenaApprovalAuditRecord[];
}

export interface AthenaApprovalSubmissionInput {
  actionId: string;
  toolId: string;
  toolVersion: string;
  riskLevel: "medium" | "high";
  expiration: string;
  idempotencyKey: string;
  inputHash: string;
  planId: string;
  stepId: string;
  metadata?: Record<string, unknown>;
}

export function listAthenaApprovals(token: string, params: { status?: AthenaApprovalRecord["status"]; limit?: number } = {}) {
  const query = new URLSearchParams();
  if (params.status) query.set("status", params.status);
  if (params.limit != null) query.set("limit", String(params.limit));
  const qs = query.toString();
  return apiFetch<AthenaApprovalRecord[]>(`/api/v1/athena/approvals${qs ? `?${qs}` : ""}`, { token });
}

export function getAthenaApproval(token: string, approvalId: string) {
  return apiFetch<AthenaApprovalDetail>(`/api/v1/athena/approvals/${approvalId}`, { token });
}

export function submitAthenaApproval(token: string, input: AthenaApprovalSubmissionInput) {
  return apiFetch<AthenaApprovalRecord>("/api/v1/athena/approvals", {
    token,
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function reviewAthenaApproval(token: string, approvalId: string, decision: "grant" | "deny") {
  return apiFetch<AthenaApprovalRecord>(`/api/v1/athena/approvals/${approvalId}/review`, {
    token,
    method: "POST",
    body: JSON.stringify({ decision }),
  });
}

export function getProjectTaskAssignees(token: string, projectId: string) {
  return apiFetch<{ canAssign: boolean; members: Array<{ userId: string; fullName: string | null; email: string; status: string; role?: string }> }>(`/api/v1/projects/${encodeURIComponent(projectId)}/task-assignees`, { token });
}

// ------------------------------------------------------------- Money (dark)
// Reports / CSV-import preview / receipt-OCR draft. Backend flags gate
// every call (404 while OFF); preview/draft responses write nothing.
export type { MoneyReport } from "@/lib/money-model";
import type { MoneyReport as MoneyReportDto } from "@/lib/money-model";

export function getMoneyReport(token: string, from: string, to: string) {
  const params = new URLSearchParams({ from, to });
  return apiFetch<MoneyReportDto>(`/api/v1/money/reports/summary?${params}`, { token });
}

export interface MoneyCsvRowDraft {
  line: number;
  date: string | null;
  description: string;
  amountCents: number | null;
  direction: "expense" | "income" | null;
  category: string | null;
  dedupeKey: string;
  duplicateOfLine: number | null;
  warnings: string[];
}

export interface MoneyCsvImportPreview {
  requiresHumanReview: true;
  createsExpense: false;
  writesRecords: false;
  rowCount: number;
  truncated: boolean;
  expenseCount: number;
  expenseTotalCents: number;
  incomeCount: number;
  incomeTotalCents: number;
  duplicateCount: number;
  warningCount: number;
  rows: MoneyCsvRowDraft[];
}

export function previewMoneyCsvImport(token: string, csvText: string) {
  return apiFetch<MoneyCsvImportPreview>("/api/v1/money/csv-import/preview", {
    method: "POST", token, body: JSON.stringify({ csvText }),
  });
}

export interface MoneyCsvCommitResult {
  jobId: string; writesRecords: true; createsExpense: true;
  recordedCount: number; recordedTotalCents: number; skippedCount: number; truncated: boolean;
  recorded: Array<{ line: number; expenseId: string; amountCents: number; category: string }>;
  skipped: Array<{ line: number; reason: string; detail?: string }>;
}
export function commitMoneyCsvImport(token: string, csvText: string, jobId: string) {
  return apiFetch<MoneyCsvCommitResult>("/api/v1/money/csv-import/commit", {
    method: "POST", token, body: JSON.stringify({ csvText, jobId }),
  });
}
export interface ReceiptIntakeDraft {
  requiresHumanReview: true;
  createsExpense: false;
  vendor: string | null;
  incurredOn: string | null;
  totalCents: number | null;
  taxCents: number | null;
  subtotalCents: number | null;
  paymentMethod: string | null;
  cardLast4: string | null;
  confidence: { vendor: string; incurredOn: string; totalCents: string };
  warnings: string[];
}

export function parseReceiptOcr(token: string, ocrText: string) {
  return apiFetch<ReceiptIntakeDraft>("/api/v1/money/receipt-ocr/intake", {
    method: "POST", token, body: JSON.stringify({ ocrText }),
  });
}
