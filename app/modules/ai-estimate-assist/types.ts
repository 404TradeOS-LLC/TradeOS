import { CostDataProvenanceStatus } from "../costbook/provenance";
import type { QuantityMath, ScopeFollowUpQuestion } from "./askFirst";

export type { QuantityMath, ScopeFollowUpQuestion } from "./askFirst";
import { CostbookCandidateConfidence, costbookCandidateConfidence } from "../costbook/candidateCostItem";

export type { CostDataProvenanceStatus } from "../costbook/provenance";

// Item-level source/citation detail for the Knowledge Engine record a suggestion or
// draft line item was matched from (see cost-item.schema.json and
// docs/reports/COSTBOOK_ITEM_PROVENANCE_METADATA_2026-09-09.md). Deliberately not named
// `confidence` — that name is already the 0-100 match-confidence score on the suggestion
// itself; this is the separate low/medium/high data-quality confidence for the source.
export interface AIEstimateProvenanceDetail {
  sourceName?: string;
  sourceUrl?: string;
  sourceIdentifier?: string;
  sourceDate?: string;
  retrievedAt?: string;
  confidence?: CostbookCandidateConfidence;
  reviewedBy?: string;
  reviewedAt?: string;
}

export function extractProvenanceDetail(metadata: Record<string, unknown> | undefined): AIEstimateProvenanceDetail | undefined {
  if (!metadata) return undefined;
  const stringField = (key: string): string | undefined => {
    const value = metadata[key];
    return typeof value === "string" && value.trim() ? value.trim() : undefined;
  };

  const detail: AIEstimateProvenanceDetail = {};
  const sourceName = stringField("sourceName");
  const sourceUrl = stringField("sourceUrl");
  const sourceIdentifier = stringField("sourceIdentifier");
  const sourceDate = stringField("sourceDate");
  const retrievedAt = stringField("retrievedAt");
  const reviewedBy = stringField("reviewedBy");
  const reviewedAt = stringField("reviewedAt");
  if (sourceName) detail.sourceName = sourceName;
  if (sourceUrl) detail.sourceUrl = sourceUrl;
  if (sourceIdentifier) detail.sourceIdentifier = sourceIdentifier;
  if (sourceDate) detail.sourceDate = sourceDate;
  if (retrievedAt) detail.retrievedAt = retrievedAt;
  if (reviewedBy) detail.reviewedBy = reviewedBy;
  if (reviewedAt) detail.reviewedAt = reviewedAt;

  const confidenceValue = metadata["confidence"];
  if (typeof confidenceValue === "string" && (costbookCandidateConfidence as readonly string[]).includes(confidenceValue)) {
    detail.confidence = confidenceValue as CostbookCandidateConfidence;
  }

  return Object.keys(detail).length > 0 ? detail : undefined;
}

export type AIEstimateSuggestionKind = "assembly" | "costItem";
export type AIEstimateSuggestionStatus = "pending" | "accepted" | "rejected";

/**
 * Where a suggestion came from. "knowledge-runtime" lines are Knowledge
 * Engine package/cost-item candidates; "scope-parse" lines are the
 * contractor's own described items, transcribed from the scope text with
 * each item's own quantity (beta item #4). Scope lines have no costbook
 * target, no price yet, and apply as custom estimate lines.
 */
export type AIEstimateSuggestionSource = "knowledge-runtime" | "scope-parse";

export interface AIEstimateSuggestionTarget {
  id: string;
  kind: AIEstimateSuggestionKind;
  code: string;
  name: string;
  unitOfMeasure: string;
  matchMethod: "id" | "exact-name" | "contains-name";
  matchScore: number;
}

export interface AIEstimateSuggestionResolution {
  status: "resolved" | "unresolved";
  reason: string;
  target: AIEstimateSuggestionTarget | null;
}

export interface AIEstimateSuggestion {
  id: string;
  /**
   * "scope" lines are scope-parse transcriptions of the contractor's own
   * described items (beta item #4): no costbook target, no price yet.
   * Target-bearing kinds stay "assembly" | "costItem"; the target type on
   * `resolution.target` is unchanged.
   */
  kind: AIEstimateSuggestionKind | "scope";
  code: string;
  title: string;
  rationale: string;
  quantity: number;
  unit: string;
  confidence: number;
  resolution: AIEstimateSuggestionResolution;
  // Trust state of the Knowledge Engine pricing this suggestion was
  // matched from. Additive field — see app/modules/costbook/provenance.ts.
  // Never implies verified/current/local/nationally-authoritative pricing.
  provenanceStatus: CostDataProvenanceStatus;
  // Item-level source citation, when the matched record carries one. Additive
  // field, present only when the underlying record has real provenance metadata.
  provenanceDetail?: AIEstimateProvenanceDetail;
  /**
   * Absent on suggestions produced before the scope-lines slice; those
   * are knowledge candidates. Scope lines always carry "scope-parse".
   */
  source?: AIEstimateSuggestionSource;
  /**
   * Human-review notes for this suggestion, e.g. a quantity that
   * defaulted to 1 because no scope clause it attaches to carries a
   * quantity in its unit. Scope lines always warn that pricing is not
   * set yet.
   */
  reviewWarnings?: string[];
}

export type EstimateClarificationAnswer =
  | { kind: "details"; detail: string }
  | { kind: "site_check_assumption" };

export interface EstimateScopeClarification {
  questionKey: string;
  question: string;
  revision: number;
  answer: EstimateClarificationAnswer | null;
}

export interface SaveEstimateScopeClarificationInput {
  estimateId: string;
  orgId: string;
  questionKey: string;
  expectedRevision: number;
  answer: EstimateClarificationAnswer;
}

export interface GenerateAIEstimateSuggestionsInput {
  estimateId: string;
  orgId: string;
  scopeOfWork: string;
}

export interface ReviewedAIEstimateSuggestionInput {
  id: string;
  kind: AIEstimateSuggestionKind | "scope";
  title: string;
  quantity: number;
  status: AIEstimateSuggestionStatus;
  description?: string;
  targetId?: string;
  targetKind?: AIEstimateSuggestionKind;
  /**
   * "scope-parse" marks an accepted scope line (no target): it applies as
   * a $0 custom line in the reviewed unit instead of being skipped for
   * having no target.
   */
  source?: AIEstimateSuggestionSource;
  /**
   * Required for accepted scope lines (no target): the unit the custom
   * estimate line is created with. Ignored for targeted lines, whose
   * unit comes from the resolved cost item or assembly. Defaults to EA.
   */
  unit?: string;
}

export interface ApplyAIEstimateSuggestionsInput {
  estimateId: string;
  orgId: string;
  suggestions: ReviewedAIEstimateSuggestionInput[];
}

export interface AppliedAIEstimateSuggestion {
  suggestionId: string;
  lineItemId: string;
  title: string;
  quantity: number;
}

export interface SkippedAIEstimateSuggestion {
  suggestionId: string;
  title: string;
  status: AIEstimateSuggestionStatus;
  reason: string;
  /**
   * Set only on an idempotent skip for an already-saved line, so the
   * caller can point at the saved line instead of re-applying. Other
   * skips do not claim a saved-line ID.
   */
  lineItemId?: string;
  quantity?: number;
  description?: string;
}

export type AIEstimatorToolName =
  | "scope.parse"
  | "knowledge.match"
  | "costbook.resolve-targets"
  | "costbook.retrieve-pricing"
  | "estimate.validate";

export interface AIEstimatorToolRun {
  name: AIEstimatorToolName;
  status: "passed" | "warning" | "failed";
  summary: string;
  metadata?: Record<string, unknown>;
}

export interface ParsedScopeQuantity {
  type: "area" | "length" | "volume" | "count" | "squares" | "hours" | "dimension";
  value: number;
  unit: "SF" | "LF" | "CY" | "EA" | "SQ" | "HR";
  sourceText: string;
}

export interface ParsedContractorScope {
  normalizedText: string;
  detectedTrade: string | null;
  quantities: ParsedScopeQuantity[];
  materials: string[];
  siteConstraints: string[];
  missingInformation: string[];
}

export interface AIEstimatorCostBreakdown {
  laborCostPerUnit: number;
  materialCostPerUnit: number;
  equipmentCostPerUnit: number;
  totalUnitCost: number;
  componentCount?: number;
  /** false = unpriced source; totalUnitCost 0 is not a price (DATA-1). */
  priced?: boolean;
}

export interface StructuredEstimateDraftLineItem {
  draftLineItemId: string;
  /**
   * Where the line came from. "knowledge-runtime" lines are Knowledge
   * Engine package/cost-item candidates; "scope-parse" lines are the
   * contractor's own described items, transcribed from the scope text
   * with each item's own quantity. Scope lines have no costbook target
   * (`targetId` null), no price yet (`unitCost` 0), and no review token —
   * they apply as custom estimate lines and are priced in the builder.
   *
   * A "knowledge-runtime" line whose target never resolved but whose
   * corpus record carries a price is different: it keeps that reference
   * price as `unitCost` (with a `costBreakdown` from the corpus split)
   * and applies as a PRICED custom line — the Dec 9 walkthrough P0 fix.
   * The price is re-derived server-side from the corpus record at apply
   * time, never trusted from the client; unverified reference pricing is
   * labelled in `reviewWarnings` (AIE D2). A knowledge line with no
   * target and no corpus price keeps `unitCost` 0 and is skipped at
   * apply, as before.
   */
  source: "knowledge-runtime" | "scope-parse";
  reviewToken: string | null;
  /** Null on scope lines, which have no costbook target. */
  targetKind: AIEstimateSuggestionKind | null;
  targetId: string | null;
  targetCode: string | null;
  targetName: string | null;
  targetResolution: AIEstimateSuggestionResolution;
  description: string;
  quantity: number;
  unitOfMeasure: string;
  unitCost: number;
  lineCost: number;
  confidence: number;
  rationale: string;
  reviewWarnings: string[];
  costBreakdown: AIEstimatorCostBreakdown | null;
  // See AIEstimateSuggestion.provenanceStatus above.
  provenanceStatus: CostDataProvenanceStatus;
  // See AIEstimateSuggestion.provenanceDetail above.
  provenanceDetail?: AIEstimateProvenanceDetail;
  /**
   * Visible waste/overage math for this line's quantity (ask-first
   * slice): base, waste, rounding, purchase total. The draft quantity
   * stays the base quantity; the total is shown for review, never
   * silently substituted.
   */
  quantityMath?: QuantityMath;
}

export interface StructuredEstimateDraftValidation {
  status: "ready_for_review" | "needs_review" | "blocked";
  reviewRequired: true;
  missingInformation: string[];
  warnings: string[];
}

export interface StructuredEstimateDraft {
  generationId?: string;
  estimateId: string;
  orgId: string;
  projectId: string;
  scopeOfWork: string;
  parsedScope: ParsedContractorScope;
  clarification?: EstimateScopeClarification;
  /**
   * Targeted follow-up questions for quantity-driving details missing
   * from the scope. Present (possibly empty) on drafts generated after
   * the ask-first slice; quantities are not final while unanswered.
   */
  followUpQuestions?: ScopeFollowUpQuestion[];
  detectedTrade: string | null;
  confidenceScore: number;
  lineItems: StructuredEstimateDraftLineItem[];
  subtotalCost: number;
  validation: StructuredEstimateDraftValidation;
  toolRuns: AIEstimatorToolRun[];
}

export interface GenerateStructuredEstimateInput {
  estimateId: string;
  orgId: string;
  actorUserId?: string;
  scopeOfWork: string;
  limit?: number;
}

export interface GetSavedScopeInterpretationInput {
  estimateId: string;
  orgId: string;
}

/**
 * The saved scope re-interpreted on read (ATHENA UNDERSTOOD, Option A,
 * 2026-11-30): the deterministic parse + clarification for the scope
 * already stored on the project. Nothing here is persisted — the caller
 * re-derives it from the saved scope on every read, so the "Athena
 * understood" summary can never drift from what the backend can
 * reproduce. `parsedScope` is null only when the project has no saved
 * scope yet; `clarification` is null when the saved scope raises no
 * applicable question.
 */
export interface SavedScopeInterpretation {
  estimateId: string;
  scopeOfWork: string;
  parsedScope: ParsedContractorScope | null;
  clarification: EstimateScopeClarification | null;
  followUpQuestions?: ScopeFollowUpQuestion[];
  detectedTrade: string | null;
  confidenceScore: number;
}

export interface ReviewedStructuredEstimateLineItemInput {
  draftLineItemId: string;
  status: AIEstimateSuggestionStatus;
  reviewToken?: string;
  targetId?: string;
  targetKind?: AIEstimateSuggestionKind;
  description?: string;
  quantity: number;
  /**
   * Required for accepted scope lines (no target): the unit the custom
   * estimate line is created with. Ignored for targeted lines, whose
   * unit comes from the resolved cost item or assembly — and ignored for
   * accepted targetless knowledge lines, whose unit and price come from
   * the server-side corpus record named by `draftLineItemId` (the
   * priced-custom path: no target, but a corpus price; a punch-list
   * per-clause id carries a `:clause-N` suffix after the record id).
   */
  unitOfMeasure?: string;
}

export interface ApplyStructuredEstimateInput {
  generationId?: string;
  estimateId: string;
  orgId: string;
  actorUserId?: string;
  lineItems: ReviewedStructuredEstimateLineItemInput[];
}
