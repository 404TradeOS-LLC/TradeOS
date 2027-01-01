import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { Prisma } from "../../generated/prisma/client";
import { basePrisma, prisma } from "../../db/client";
import { runInDatabaseTransaction } from "../../db/requestSession";
import { ApiError } from "../../backend/middleware/errorHandler";
import { normalizeEstimateStatus } from "../../domain";
import { round2 } from "../estimate-engine/formulas";
import { EstimateEngineService } from "../estimate-engine/service";
import { ActivityTimelineService } from "../intelligence/service";
import { KnowledgeRuntimeService } from "../knowledge-runtime/service";
import { CostDatabaseService } from "../cost-database/service";
import { AssembliesDatabaseService } from "../assemblies-database/service";
import { createAthenaGenerationRecord, createAthenaGenerationReview, findAthenaGenerationRecord } from "../athena-generation/store";
import { resolveScopeClarification } from "./scopeClarification";
import { assessScopeFollowUpQuestions, computeQuantityMath } from "./askFirst";
import { scoreNameMatch } from "./nameMatching";
import {
  buildScopeAcceptedLineKey,
  buildScopeLineSourceKey,
  contentTokens,
  extractScopeExclusions,
  findAttachedScopeItem,
  findQuantityForUnit,
  normalizeScopeLineUnit,
  parseScopeItems,
  parseStatedClauseAmount,
  resolveStatedUnitCost,
  resolveCandidateQuantity,
  type ScopeExclusion,
  type ScopeItem,
} from "./scopeItems";
import { getKnowledgeRepositorySnapshot } from "../knowledge-runtime/repository";
import { isPunchListScope } from "../project-intake/classifier";
import { normalizeCostDataProvenanceStatus } from "../costbook/provenance";
import { REFERENCE_PRICED_SOURCE_KEY_PREFIX } from "../estimate-engine/referencePrice";
import { findNumberUnitMatches, QuantityUnitAlternative } from "../shared/quantityText";
import {
  AIEstimateSuggestionKind,
  AIEstimateSuggestionTarget,
  AIEstimatorCostBreakdown,
  AIEstimatorToolRun,
  ApplyStructuredEstimateInput,
  CostDataProvenanceStatus,
  GenerateStructuredEstimateInput,
  GetSavedScopeInterpretationInput,
  ParsedContractorScope,
  ParsedScopeQuantity,
  SavedScopeInterpretation,
  StructuredEstimateDraft,
  StructuredEstimateDraftLineItem,
  extractProvenanceDetail,
} from "./types";

const DEFAULT_DRAFT_LIMIT = 6;
const MAX_PUNCH_LIST_CANDIDATES = 12;
const PER_CLAUSE_MIN_CONFIDENCE = 40;
const MIN_TARGET_MATCH_SCORE = 75;
const ENGINE_VERSION = "structured-ai-estimator.v1";
const REVIEW_TOKEN_VERSION = "v1";
const DEFAULT_REVIEW_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_REVIEW_QUANTITY = 1_000_000;

export class StructuredAIEstimatorService {
  private readonly knowledgeRuntime = new KnowledgeRuntimeService();
  private readonly estimateEngine = new EstimateEngineService();
  private readonly activityService = new ActivityTimelineService();
  private readonly costDatabase = new CostDatabaseService();
  private readonly assembliesDatabase = new AssembliesDatabaseService();

  async generateDraft(input: GenerateStructuredEstimateInput): Promise<StructuredEstimateDraft> {
    const generationStartedAt = Date.now();
    const estimate = await prisma.estimate.findFirst({
      where: { id: input.estimateId, orgId: input.orgId },
      include: { project: true },
    });
    if (!estimate) throw new ApiError(404, `Estimate ${input.estimateId} not found`);

    const scopeOfWork = input.scopeOfWork.trim() || estimate.project.simpleScope?.trim() || "";
    if (!scopeOfWork) {
      throw new ApiError(400, "scopeOfWork is required when the project does not already have a simple scope");
    }

    const savedProjectScope = estimate.project.simpleScope?.trim();
    const clarification = savedProjectScope === scopeOfWork
      ? await resolveScopeClarification(estimate.id, input.orgId, scopeOfWork)
      : null;
    const toolRuns: AIEstimatorToolRun[] = [];
    let knowledgeMatch: ReturnType<KnowledgeRuntimeService["matchScope"]>;
    try {
      knowledgeMatch = this.knowledgeRuntime.matchScope(scopeOfWork, input.limit ?? DEFAULT_DRAFT_LIMIT);
    } catch {
      throw new ApiError(503, "Knowledge Runtime is unavailable for AI estimator draft generation");
    }
    const parsedScope = parseContractorScope(scopeOfWork, knowledgeMatch.detectedTrade, knowledgeMatch.missingInformation);
    // Ask-first: targeted questions for quantity-driving details the
    // scope does not carry, surfaced before quantities are treated as
    // final instead of guessing defaults.
    const followUpQuestions = assessScopeFollowUpQuestions(scopeOfWork, parsedScope.quantities);
    // Beta item #4: the scope itself is the first source of draft lines.
    // A punch list the Knowledge Engine has no package for ("cleaning 11
    // windows; ...; 8x8 patio") used to draft zero usable lines, and the
    // packages that did match inherited a scope-global quantity — the
    // patio's 64 SF landed on a kitchen package. Scope items are parsed
    // per clause, each with only its own quantities, and lead the draft;
    // package candidates may only draw a quantity from a clause they
    // actually attach to (see resolveCandidateQuantity).
    const scopeItems = parseScopeItems(scopeOfWork);
    // Scope-intent classification (Dec 9 walkthrough P1): a multi-trade
    // punch list is matched per described item, not per single trade, and
    // the scope's own exclusions ("No opener replacement") suppress the
    // candidates they name.
    const punchList = isPunchListScope(scopeOfWork);
    const exclusions = extractScopeExclusions(scopeItems);
    toolRuns.push({
      name: "scope.parse",
      status: parsedScope.quantities.length > 0 ? "passed" : "warning",
      summary:
        parsedScope.quantities.length > 0
          ? `Extracted ${parsedScope.quantities.length} quantity signal(s) from contractor language.`
          : "No explicit quantity was found; default job quantities require review.",
      metadata: { quantities: parsedScope.quantities },
    });
    toolRuns.push({
      name: "knowledge.match",
      status: knowledgeMatch.matchedAssemblies.length + knowledgeMatch.matchedCostItems.length > 0 ? "passed" : "warning",
      summary: `Detected ${knowledgeMatch.detectedTrade ?? "unknown trade"} with ${knowledgeMatch.confidenceScore}% confidence.`,
      metadata: {
        matchedAssemblies: knowledgeMatch.matchedAssemblies.length,
        matchedCostItems: knowledgeMatch.matchedCostItems.length,
      },
    });

    const wholeScopeCandidates = [...knowledgeMatch.matchedAssemblies, ...knowledgeMatch.matchedCostItems]
      .sort((a, b) => b.confidence - a.confidence || a.name.localeCompare(b.name));
    // A punch list gets one priced candidate per described item (each
    // clause's own best match — the Dec 3 punch-list test proves the
    // clause-local top-1 is the founder-rate line for every Crowell
    // clause, while the whole-scope ranking buries them); any other scope
    // keeps the whole-scope ranking, with exclusions applied.
    // A clause the contractor already priced ("… — $155") is its own
    // priced line; a corpus candidate for the same clause would draft
    // the same work twice (Dec 16 fixture: 7 stated lines + 6 corpus
    // duplicates). Candidates attached to a stated clause are dropped
    // BEFORE the candidate limit applies, so discarded duplicates
    // cannot crowd an unpriced clause's match out of the limit.
    const pricedCandidateResults = (punchList
      ? this.selectPunchListCandidates(wholeScopeCandidates, scopeItems, exclusions)
      : wholeScopeCandidates
          .filter((candidate) => !isExcludedCandidate(candidate.name, exclusions))
          .map((candidate) => ({ candidate, clause: null as ScopeItem | null }))
    )
      .filter(({ candidate, clause }) => {
        const attached = clause ?? findAttachedScopeItem(candidate.name, scopeItems);
        return !attached?.stated;
      })
      .slice(0, punchList ? Math.min(Math.max(DEFAULT_DRAFT_LIMIT, scopeItems.length), MAX_PUNCH_LIST_CANDIDATES) : (input.limit ?? DEFAULT_DRAFT_LIMIT));

    const scopeLines = scopeItems.map((item) => toScopeDraftLineItem(item));
    const lineItems: StructuredEstimateDraftLineItem[] = [...scopeLines];
    for (const { candidate, clause } of pricedCandidateResults) {
      const lineItem = await this.toDraftLineItem(candidate, parsedScope, scopeItems, input.estimateId, input.orgId, clause);
      lineItems.push(lineItem);
    }

    for (const lineItem of lineItems) {
      lineItem.quantityMath = computeQuantityMath(lineItem.quantity, lineItem.unitOfMeasure);
    }
    const knowledgeLines = lineItems.filter((lineItem) => lineItem.source === "knowledge-runtime");
    const resolvedCount = knowledgeLines.filter((lineItem) => lineItem.targetId).length;
    // Priced-custom lines (P0): unresolved knowledge lines that still
    // carry a reference price and will apply as priced custom lines.
    const pricedCustomCount = knowledgeLines.filter((lineItem) => !lineItem.targetId && lineItem.unitCost > 0).length;
    toolRuns.push({
      name: "costbook.resolve-targets",
      status: resolvedCount > 0 ? "passed" : pricedCustomCount > 0 ? "warning" : "failed",
      summary: `Resolved ${resolvedCount} of ${knowledgeLines.length} candidate(s) to existing TradeOS estimate targets.` +
        (pricedCustomCount > 0 ? ` ${pricedCustomCount} more will apply as priced custom lines from reference data.` : ""),
    });
    toolRuns.push({
      name: "costbook.retrieve-pricing",
      status: lineItems.some((lineItem) => lineItem.costBreakdown) ? "passed" : "warning",
      summary: "Retrieved pricing only from existing costbook and assembly services.",
    });

    const warnings = [
      ...followUpQuestions.map((q) => `Athena asks first: ${q.question} ${q.reason}`),
      ...knowledgeMatch.reviewWarnings,
      ...(punchList
        ? ["Multi-trade punch list / final cleanup detected — suggestions are matched per described item, not per single trade."]
        : []),
      ...(exclusions.length > 0
        ? [`Excluded per scope: ${[...new Set(exclusions.map((exclusion) => exclusion.phrase))].join("; ")}.`]
        : []),
      ...(clarification ? [clarification.answer?.kind === "details"
        ? "Verify the saved footing field note before including replacement in the estimate."
        : "Confirm existing footings at the site before pricing replacement."] : []),
      ...lineItems.flatMap((lineItem) => lineItem.reviewWarnings),
      ...(scopeLines.some((line) => line.unitCost === 0)
        ? ["Scope lines have no pricing yet — add a unit price for each line in the estimate builder after applying."]
        : []),
      ...(scopeLines.some((line) => line.unitCost === 0) && knowledgeLines.length > 0
        ? ["Review for overlap: scope lines and package suggestions may cover the same work — accept one or the other for the same work, not both."]
        : []),
      ...(resolvedCount === 0 && pricedCustomCount === 0 && scopeLines.length === 0 ? ["No generated line item is currently tied to an existing estimate target."] : []),
    ];
    const missingInformation = [...new Set([...parsedScope.missingInformation, ...knowledgeMatch.missingInformation])];
    // "blocked" means nothing in the draft can be applied: no resolved
    // target, no priced-custom line, and no scope line. A draft with
    // scope lines is reviewable (needs_review) even when nothing
    // resolves — the scope lines apply as $0 custom lines priced in the
    // builder — and so is a draft whose unresolved lines carry reference
    // prices (they apply as priced custom lines).
    const validationStatus = resolvedCount === 0 && pricedCustomCount === 0 && scopeLines.length === 0 ? "blocked" : followUpQuestions.length > 0 || missingInformation.length > 0 || warnings.length > 0 ? "needs_review" : "ready_for_review";
    toolRuns.push({
      name: "estimate.validate",
      status: validationStatus === "blocked" ? "failed" : validationStatus === "needs_review" ? "warning" : "passed",
      summary: validationStatus === "blocked" ? "Draft cannot be applied until at least one target is resolved or a priced custom line is available." : "Draft is staged for human review.",
    });

    const generationRecord = input.actorUserId
      ? await createAthenaGenerationRecord({
          orgId: input.orgId,
          actorUserId: input.actorUserId,
          requestId: `ai-estimate-assist:${estimate.id}:${randomUUID()}`,
          traceId: randomUUID(),
          provider: "knowledge-runtime",
          model: ENGINE_VERSION,
          status: "succeeded",
          latencyMs: Date.now() - generationStartedAt,
          toolNames: toolRuns.map((tool) => tool.name),
          provenance: {
            source: "ai_estimate_assist",
            engineVersion: ENGINE_VERSION,
            estimateId: estimate.id,
            validationStatus,
          },
          retentionExpiresAt: new Date(Date.now() + resolveGenerationRetentionDays() * 24 * 60 * 60 * 1000),
          completedAt: new Date(),
        })
      : null;

    const draft: StructuredEstimateDraft = {
      generationId: generationRecord?.id,
      estimateId: estimate.id,
      orgId: input.orgId,
      projectId: estimate.projectId,
      scopeOfWork,
      parsedScope,
      ...(clarification ? { clarification } : {}),
      followUpQuestions,
      detectedTrade: knowledgeMatch.detectedTrade,
      confidenceScore: knowledgeMatch.confidenceScore,
      lineItems,
      subtotalCost: round2(lineItems.reduce((sum, lineItem) => sum + lineItem.lineCost, 0)),
      validation: {
        status: validationStatus,
        reviewRequired: true,
        missingInformation,
        warnings: [...new Set(warnings)],
      },
      toolRuns,
    };

    await this.activityService.record({
      orgId: input.orgId,
      entityType: "estimate",
      entityId: estimate.id,
      eventType: "estimate.ai_estimator_draft_generated",
      title: "AI estimator draft generated",
      description: "Structured estimator staged review-only estimate suggestions.",
      actorUserId: input.actorUserId,
      metadata: {
        engineVersion: ENGINE_VERSION,
        validationStatus,
        lineItemCount: lineItems.length,
        scopeLineCount: scopeLines.length,
        resolvedCount,
        unresolvedCount: knowledgeLines.length - resolvedCount,
        missingInformationCount: missingInformation.length,
        warningCount: warnings.length,
        scopeCharacterCount: scopeOfWork.length,
      },
    });

    return draft;
  }

  /**
   * Re-derive the saved scope's interpretation on read (ATHENA UNDERSTOOD,
   * Option A, 2026-11-30). Runs the exact derivation `generateDraft`
   * uses — deterministic Knowledge Runtime match, then the local scope
   * parser, then the saved-scope clarification — but against the scope
   * already stored on the project, and without generating line items,
   * writing a generation record, or calling any LLM. A project with no
   * saved scope returns nulls instead of an error, so a read-only caller
   * can render "nothing interpreted yet" rather than fail the page.
   */
  async getSavedScopeInterpretation(input: GetSavedScopeInterpretationInput): Promise<SavedScopeInterpretation> {
    const estimate = await prisma.estimate.findFirst({
      where: { id: input.estimateId, orgId: input.orgId },
      include: { project: true },
    });
    if (!estimate) throw new ApiError(404, `Estimate ${input.estimateId} not found`);

    const scopeOfWork = estimate.project.simpleScope?.trim() ?? "";
    if (!scopeOfWork) {
      return {
        estimateId: estimate.id,
        scopeOfWork: "",
        parsedScope: null,
        clarification: null,
        followUpQuestions: [],
        detectedTrade: null,
        confidenceScore: 0,
      };
    }

    let knowledgeMatch: ReturnType<KnowledgeRuntimeService["matchScope"]>;
    try {
      knowledgeMatch = this.knowledgeRuntime.matchScope(scopeOfWork, DEFAULT_DRAFT_LIMIT);
    } catch {
      throw new ApiError(503, "Knowledge Runtime is unavailable for AI estimator interpretation");
    }
    const parsedScope = parseContractorScope(scopeOfWork, knowledgeMatch.detectedTrade, knowledgeMatch.missingInformation);
    // Ask-first: targeted questions for quantity-driving details the
    // scope does not carry, surfaced before quantities are treated as
    // final instead of guessing defaults.
    const followUpQuestions = assessScopeFollowUpQuestions(scopeOfWork, parsedScope.quantities);
    const clarification = await resolveScopeClarification(estimate.id, input.orgId, scopeOfWork);
    return {
      estimateId: estimate.id,
      scopeOfWork,
      parsedScope,
      clarification,
      followUpQuestions,
      detectedTrade: knowledgeMatch.detectedTrade,
      confidenceScore: knowledgeMatch.confidenceScore,
    };
  }

  async applyReviewedDraft(input: ApplyStructuredEstimateInput): Promise<{
    applied: Array<{ draftLineItemId: string; lineItemId: string; quantity: number; description: string }>;
    skipped: Array<{ draftLineItemId: string; status: string; reason: string; lineItemId?: string; quantity?: number; description?: string }>;
  }> {
    return runInDatabaseTransaction(basePrisma, () => this.applyReviewedDraftInTransaction(input));
  }

  private async applyReviewedDraftInTransaction(input: ApplyStructuredEstimateInput): Promise<{
    applied: Array<{ draftLineItemId: string; lineItemId: string; quantity: number; description: string }>;
    skipped: Array<{ draftLineItemId: string; status: string; reason: string; lineItemId?: string; quantity?: number; description?: string }>;
  }> {
    const estimate = await prisma.estimate.findFirst({ where: { id: input.estimateId, orgId: input.orgId } });
    if (!estimate) throw new ApiError(404, `Estimate ${input.estimateId} not found`);

    if (input.generationId) {
      if (!input.actorUserId) throw new ApiError(401, "Authenticated reviewer is required");
      const generation = await findAthenaGenerationRecord(input.orgId, input.generationId);
      const generationEstimateId = typeof generation?.provenance.estimateId === "string" ? generation.provenance.estimateId : null;
      if (
        !generation ||
        generation.provenance.source !== "ai_estimate_assist" ||
        generationEstimateId !== input.estimateId
      ) {
        throw new ApiError(400, "Generation record does not match the reviewed estimate");
      }
    }

    const hasAcceptedLines = input.lineItems.some((lineItem) => lineItem.status === "accepted");
    if (hasAcceptedLines && normalizeEstimateStatus(estimate.status) !== "draft") {
      throw new ApiError(409, `Estimate ${input.estimateId} is not in draft status and can no longer be modified`);
    }
    if (hasAcceptedLines) {
      await lockEstimateApply(input.orgId, input.estimateId);
    }

    const applied: Array<{ draftLineItemId: string; lineItemId: string; quantity: number; description: string }> = [];
    const skipped: Array<{ draftLineItemId: string; status: string; reason: string; lineItemId?: string; quantity?: number; description?: string }> = [];
    const seenDraftLineItemIds = new Set<string>();
    const seenAcceptedLineKeys = new Set<string>();
    const pendingApplies: Array<{
      draftLineItemId: string;
      targetKind: AIEstimateSuggestionKind | null;
      targetId: string | null;
      quantity: number;
      description: string;
      sourceKey: string;
      unitOfMeasure?: string;
      unitCost?: number;
      /** Priced-custom lines only: the reference trust state the saved line keeps. */
      provenanceStatus?: CostDataProvenanceStatus;
    }> = [];

    for (const lineItem of input.lineItems) {
      if (seenDraftLineItemIds.has(lineItem.draftLineItemId)) {
        skipped.push({
          draftLineItemId: lineItem.draftLineItemId,
          status: lineItem.status,
          reason: "Duplicate draft line item in review payload.",
        });
        continue;
      }
      seenDraftLineItemIds.add(lineItem.draftLineItemId);

      if (lineItem.status !== "accepted") {
        skipped.push({
          draftLineItemId: lineItem.draftLineItemId,
          status: lineItem.status,
          reason: lineItem.status === "rejected" ? "Rejected during human review." : "Left pending during human review.",
        });
        continue;
      }

      // Priced-custom lines (P0): an accepted knowledge line whose target
      // never resolved but whose corpus record carries a price applies as
      // a PRICED custom line — it must not fall into the scope-line branch
      // below, which would apply it at $0. The price and unit come from
      // the server-side corpus record named by the draft line id, never
      // from the client payload, so a tampered review cannot inject a
      // price. A targetless line with no corpus price falls through to
      // the existing skip below.
      const referencePrice =
        !lineItem.targetId && !lineItem.targetKind ? findReferenceCostItemPrice(lineItem.draftLineItemId) : null;
      if (referencePrice) {
        const description = lineItem.description?.trim() || referencePrice.name;
        if (!description) {
          skipped.push({
            draftLineItemId: lineItem.draftLineItemId,
            status: lineItem.status,
            reason: "Accepted line item is missing a description.",
          });
          continue;
        }
        const sourceKey = buildReferenceLineSourceKey(
          lineItem.draftLineItemId,
          lineItem.quantity,
          referencePrice.unitOfMeasure,
          description,
          referencePrice.corpusId,
          referencePrice.provenanceStatus
        );
        const acceptedLineKey = `reference:${lineItem.draftLineItemId}:${lineItem.quantity}:${normalizeText(description)}`;
        if (seenAcceptedLineKeys.has(acceptedLineKey)) {
          skipped.push({
            draftLineItemId: lineItem.draftLineItemId,
            status: lineItem.status,
            reason: "Duplicate accepted line in review payload.",
          });
          continue;
        }
        seenAcceptedLineKeys.add(acceptedLineKey);

        const existingSourceLine = await this.findReviewedSourceLine(input.estimateId, input.orgId, sourceKey);
        if (existingSourceLine) {
          skipped.push({
            draftLineItemId: lineItem.draftLineItemId,
            status: lineItem.status,
            reason: "Matching reviewed line already exists; skipped for idempotency.",
            lineItemId: existingSourceLine.id,
            quantity: existingSourceLine.quantity,
            description: existingSourceLine.description,
          });
          continue;
        }

        pendingApplies.push({
          draftLineItemId: lineItem.draftLineItemId,
          targetKind: null,
          targetId: null,
          quantity: lineItem.quantity,
          description,
          sourceKey,
          unitOfMeasure: referencePrice.unitOfMeasure,
          unitCost: referencePrice.unitCost,
          provenanceStatus: referencePrice.provenanceStatus,
        });
        continue;
      }

      // Scope lines carry neither a target nor a review token: there is no
      // priced target for the token to bind, and the description, quantity,
      // and unit are already reviewer-editable — the same custom line can
      // be created directly in the estimate builder. They apply as $0
      // custom lines through the same Estimate Engine path. Only genuine
      // scope lines take this branch: a targetless knowledge line that
      // reached here has no corpus price (the priced-custom branch above
      // already claimed the ones that do) and is skipped below instead of
      // silently landing as a $0 custom line.
      if (!lineItem.targetId && !lineItem.targetKind && lineItem.draftLineItemId.startsWith("scope-item-")) {
        const description = lineItem.description?.trim();
        if (!description) {
          skipped.push({
            draftLineItemId: lineItem.draftLineItemId,
            status: lineItem.status,
            reason: "Accepted scope line is missing a description.",
          });
          continue;
        }
        const unitOfMeasure = normalizeScopeLineUnit(lineItem.unitOfMeasure);
        if (!unitOfMeasure) {
          skipped.push({
            draftLineItemId: lineItem.draftLineItemId,
            status: lineItem.status,
            reason: "Accepted scope line has an unsupported unit of measure.",
          });
          continue;
        }
        const sourceKey = buildScopeLineSourceKey(lineItem.draftLineItemId, description, lineItem.quantity, unitOfMeasure);
        const acceptedLineKey = buildScopeAcceptedLineKey(lineItem.quantity, unitOfMeasure, description);
        if (seenAcceptedLineKeys.has(acceptedLineKey)) {
          skipped.push({
            draftLineItemId: lineItem.draftLineItemId,
            status: lineItem.status,
            reason: "Duplicate accepted scope line in review payload.",
          });
          continue;
        }
        seenAcceptedLineKeys.add(acceptedLineKey);

        const existingSourceLine = await this.findReviewedSourceLine(input.estimateId, input.orgId, sourceKey);
        if (existingSourceLine) {
          skipped.push({
            draftLineItemId: lineItem.draftLineItemId,
            status: lineItem.status,
            reason: "Matching reviewed line already exists; skipped for idempotency.",
            lineItemId: existingSourceLine.id,
            quantity: existingSourceLine.quantity,
            description: existingSourceLine.description,
          });
          continue;
        }

        // A scope line whose description carries the contractor's
        // stated amount applies at that price, re-derived server-side
        // from the description the reviewer accepted — never from a
        // client-sent unit cost. Same precedence as draft generation
        // (resolveStatedUnitCost): a stated line total governs and is
        // preserved across quantity edits; a stated rate prices each
        // unit only when no total was stated.
        const stated = parseStatedClauseAmount(description);
        const statedUnitCost = stated ? resolveStatedUnitCost(stated, lineItem.quantity) : undefined;
        pendingApplies.push({
          draftLineItemId: lineItem.draftLineItemId,
          targetKind: null,
          targetId: null,
          quantity: lineItem.quantity,
          description,
          sourceKey,
          unitOfMeasure,
          unitCost: statedUnitCost,
        });
        continue;
      }

      if (!lineItem.targetId || !lineItem.targetKind) {
        skipped.push({
          draftLineItemId: lineItem.draftLineItemId,
          status: lineItem.status,
          reason: "Accepted line item is missing a validated estimate target.",
        });
        continue;
      }

      const tokenStatus = validateReviewToken(lineItem.reviewToken, {
        estimateId: input.estimateId,
        orgId: input.orgId,
        draftLineItemId: lineItem.draftLineItemId,
        targetKind: lineItem.targetKind,
        targetId: lineItem.targetId,
      });
      if (!tokenStatus.valid) {
        skipped.push({
          draftLineItemId: lineItem.draftLineItemId,
          status: lineItem.status,
          reason: tokenStatus.reason,
        });
        continue;
      }

      const target = await this.validateReviewedTarget(lineItem.targetKind, lineItem.targetId, input.orgId);
      if (!target) {
        skipped.push({
          draftLineItemId: lineItem.draftLineItemId,
          status: lineItem.status,
          reason: "Accepted line item target does not exist in this organization.",
        });
        continue;
      }

      const description = lineItem.description?.trim() || target.name;
      const sourceKey = buildReviewedLineSourceKey(lineItem.draftLineItemId, lineItem.targetKind, lineItem.targetId, lineItem.quantity, description);
      const acceptedLineKey = buildAcceptedLineKey(lineItem.targetKind, lineItem.targetId, lineItem.quantity, description);
      if (seenAcceptedLineKeys.has(acceptedLineKey)) {
        skipped.push({
          draftLineItemId: lineItem.draftLineItemId,
          status: lineItem.status,
          reason: "Duplicate accepted target in review payload.",
        });
        continue;
      }
      seenAcceptedLineKeys.add(acceptedLineKey);

      const existingSourceLine = await this.findReviewedSourceLine(input.estimateId, input.orgId, sourceKey);
      if (existingSourceLine) {
        skipped.push({
          draftLineItemId: lineItem.draftLineItemId,
          status: lineItem.status,
          reason: "Matching reviewed line already exists; skipped for idempotency.",
          lineItemId: existingSourceLine.id,
          quantity: existingSourceLine.quantity,
          description: existingSourceLine.description,
        });
        continue;
      }

      const existingLine = await this.findReviewedLine(input.estimateId, input.orgId, lineItem.targetKind, lineItem.targetId, lineItem.quantity, description);
      if (existingLine) {
        skipped.push({
          draftLineItemId: lineItem.draftLineItemId,
          status: lineItem.status,
          reason: "Matching estimate line already exists; skipped for idempotency.",
          lineItemId: existingLine.id,
          quantity: existingLine.quantity,
          description: existingLine.description,
        });
        continue;
      }

      pendingApplies.push({
        draftLineItemId: lineItem.draftLineItemId,
        targetKind: lineItem.targetKind,
        targetId: lineItem.targetId,
        quantity: lineItem.quantity,
        description,
        sourceKey,
      });
    }

    for (const lineItem of pendingApplies) {
      const created =
        lineItem.targetKind && lineItem.targetId
          ? await this.estimateEngine.addLineItem({
              estimateId: input.estimateId,
              orgId: input.orgId,
              quantity: lineItem.quantity,
              description: lineItem.description,
              sourceKey: lineItem.sourceKey,
              ...(lineItem.targetKind === "assembly" ? { assemblyId: lineItem.targetId } : { costItemId: lineItem.targetId }),
            })
          : await this.estimateEngine.addLineItem({
              estimateId: input.estimateId,
              orgId: input.orgId,
              quantity: lineItem.quantity,
              description: lineItem.description,
              sourceKey: lineItem.sourceKey,
              unitOfMeasure: lineItem.unitOfMeasure ?? "EA",
              // Priced-custom lines carry the server-derived corpus price;
              // scope lines stay $0 (priced in the builder).
              unitCost: lineItem.unitCost ?? 0,
            });

      applied.push({
        draftLineItemId: lineItem.draftLineItemId,
        lineItemId: created.id,
        quantity: normalizePersistedQuantity(lineItem.quantity),
        description: lineItem.description,
      });
    }

    await this.activityService.record({
      orgId: input.orgId,
      entityType: "estimate",
      entityId: input.estimateId,
      eventType: "estimate.ai_estimator_review_applied",
      title: "AI estimator reviewed lines applied",
      description: "Structured estimator applied human-accepted lines through the Estimate Engine.",
      actorUserId: input.actorUserId,
      metadata: {
        engineVersion: ENGINE_VERSION,
        appliedCount: applied.length,
        skippedCount: skipped.length,
        rejectedCount: input.lineItems.filter((lineItem) => lineItem.status === "rejected").length,
        unresolvedCount: skipped.filter((lineItem) => lineItem.reason.includes("missing") || lineItem.reason.includes("does not exist")).length,
        duplicateCount: skipped.filter((lineItem) => lineItem.reason.includes("Duplicate") || lineItem.reason.includes("idempotency")).length,
        lineItemIds: applied.map((lineItem) => lineItem.lineItemId),
        // Priced-custom lines: the reference trust state each saved line
        // keeps in its sourceKey, so the applied record stays auditable
        // to its source without repricing the snapshot.
        referencePricedLines: pendingApplies
          .filter((lineItem) => lineItem.provenanceStatus !== undefined)
          .map((lineItem) => ({
            draftLineItemId: lineItem.draftLineItemId,
            provenanceStatus: lineItem.provenanceStatus,
          })),
      },
    });

    if (input.generationId && input.actorUserId) {
      const acceptedCount = input.lineItems.filter((lineItem) => lineItem.status === "accepted").length;
      const rejectedCount = input.lineItems.filter((lineItem) => lineItem.status === "rejected").length;
      const outcome = acceptedCount > 0 && rejectedCount > 0
        ? "amended"
        : acceptedCount > 0
          ? "accepted"
          : "rejected";

      await createAthenaGenerationReview({
        orgId: input.orgId,
        generationId: input.generationId,
        reviewerUserId: input.actorUserId,
        outcome,
        provenance: {
          source: "ai_estimate_assist",
          engineVersion: ENGINE_VERSION,
          appliedCount: applied.length,
          skippedCount: skipped.length,
        },
        reviewedAt: new Date(),
      });
    }

    return { applied, skipped };
  }

  private async validateReviewedTarget(kind: AIEstimateSuggestionKind, targetId: string, orgId: string): Promise<AIEstimateSuggestionTarget | null> {
    return this.findDirectTarget(kind, targetId, orgId);
  }

  private async findReviewedLine(
    estimateId: string,
    orgId: string,
    targetKind: AIEstimateSuggestionKind,
    targetId: string,
    quantity: number,
    description: string
  ): Promise<{ id: string; quantity: number; description: string } | null> {
    const existingLine = await prisma.estimateLineItem.findFirst({
      where: {
        estimateId,
        description,
        quantity,
        ...(targetKind === "assembly" ? { assemblyId: targetId } : { costItemId: targetId }),
        estimate: { orgId },
      },
      select: { id: true, quantity: true, description: true },
    });

    return existingLine
      ? { id: existingLine.id, quantity: Number(existingLine.quantity), description: existingLine.description }
      : null;
  }

  private async findReviewedSourceLine(
    estimateId: string,
    orgId: string,
    sourceKey: string
  ): Promise<{ id: string; quantity: number; description: string } | null> {
    const existingLine = await prisma.estimateLineItem.findFirst({
      where: {
        estimateId,
        sourceKey,
        estimate: { orgId },
      },
      select: { id: true, quantity: true, description: true },
    });

    return existingLine
      ? { id: existingLine.id, quantity: Number(existingLine.quantity), description: existingLine.description }
      : null;
  }

  /**
   * Punch-list candidate selection (Dec 9 walkthrough P1). The whole-scope
   * ranking is the wrong shape for a punch list: it crowns whole-job
   * packages ("Full Kitchen Finish Package", "Full House Window & Entry
   * Door Package") and buries the per-item lines the scope actually
   * describes. Each described item contributes its own best cost-item
   * match instead — the Dec 3 punch-list test proves the clause-local
   * top-1 is the founder-rate line for every Crowell clause. Whole-scope
   * candidates survive only when they attach strongly to a clause no
   * per-clause winner already covers; assemblies never survive (a package
   * is the wrong granularity for punch-list work), nor do whole-set items
   * for a single-item clause ("Full Kitchen Set" for one 4-ft cabinet).
   */
  private selectPunchListCandidates(
    wholeScopeCandidates: KnowledgeCandidate[],
    scopeItems: ScopeItem[],
    exclusions: ScopeExclusion[]
  ): Array<{ candidate: KnowledgeCandidate; clause: ScopeItem | null }> {
    const perClause: Array<{ candidate: KnowledgeCandidate; clause: ScopeItem }> = [];
    const coveredClauses = new Set<number>();
    for (const item of scopeItems) {
      let top: KnowledgeCandidate | undefined;
      try {
        top = this.knowledgeRuntime.matchScope(item.text, 5).matchedCostItems[0] as KnowledgeCandidate | undefined;
      } catch {
        continue;
      }
      if (!top || top.confidence < PER_CLAUSE_MIN_CONFIDENCE) continue;
      if (isExcludedCandidate(top.name, exclusions)) continue;
      if (isWholeSetCandidate(top.name, item)) continue;
      // The winner keeps its clause: two clauses matching the same corpus
      // record (an eighth item repeating Crowell's eleven-window service)
      // are two draft lines with clause-local quantities, not one shared
      // id that apply would collapse into a single saved line.
      perClause.push({ candidate: top, clause: item });
      coveredClauses.add(item.index);
    }

    const seen = new Set(perClause.map((entry) => entry.candidate.id));
    const survivors = wholeScopeCandidates.filter((candidate) => {
      if (seen.has(candidate.id)) return false;
      if (candidate.type === "assembly") return false;
      if (isExcludedCandidate(candidate.name, exclusions)) return false;
      const attached = findStronglyAttachedScopeItem(candidate.name, scopeItems);
      if (!attached) return false;
      if (coveredClauses.has(attached.index)) return false;
      if (isWholeSetCandidate(candidate.name, attached)) return false;
      return true;
    });

    return [
      ...perClause,
      ...survivors
        .sort((a, b) => b.confidence - a.confidence || a.name.localeCompare(b.name))
        .map((candidate) => ({ candidate, clause: null as ScopeItem | null })),
    ];
  }

  private async toDraftLineItem(
    candidate: KnowledgeCandidate,
    parsedScope: ParsedContractorScope,
    scopeItems: ScopeItem[],
    estimateId: string,
    orgId: string,
    /** The clause this candidate was matched for (punch-list per-clause winners only). */
    attachedItem: ScopeItem | null = null
  ): Promise<StructuredEstimateDraftLineItem> {
    const targetResolution = await this.resolveTarget(candidate.type, candidate.id, candidate.name, candidate.unitOfMeasure, orgId);
    const target = targetResolution.target;
    const unitOfMeasure = target?.unitOfMeasure ?? candidate.unitOfMeasure ?? "EA";
    // Beta item #4: a candidate may only draw a quantity from a scope
    // clause it attaches to. Unattached candidates default to 1 — the
    // scope-global first match (e.g. a patio's 64 SF stamped on a kitchen
    // package) is never carried across items. A per-clause winner draws
    // from its own clause, never from the best-matching clause: two
    // clauses matching the same record keep their own quantities.
    const quantityResolution = resolveCandidateQuantity(
      parsedScope.quantities,
      scopeItems,
      candidate.name,
      unitOfMeasure,
      attachedItem ?? undefined
    );
    const quantity = quantityResolution.quantity;
    const reviewWarnings: string[] = [];

    // A per-clause winner's draft id carries its clause: two clauses
    // matching the same corpus record are two draft lines, each editable
    // and appliable on its own. Without the suffix both entries shared
    // one id, the UI edited both by that id, and apply skipped the second
    // as a duplicate — the draft showed both costs but only one saved.
    const draftLineItemId = attachedItem
      ? `${candidate.type}-${candidate.id}:clause-${attachedItem.index}`
      : `${candidate.type}-${candidate.id}`;

    // P0 (Dec 9 walkthrough): an unresolved candidate that still carries
    // a corpus price lands as a PRICED custom line instead of stalling on
    // target resolution and landing as a $0 line the estimator must
    // hand-price. The price is the candidate's reference breakdown here
    // for display, and is re-derived server-side from the corpus record
    // at apply time (never trusted from the client). The line is labelled
    // by its provenance; unverified reference pricing carries an explicit
    // confirm-before-quoting warning (AIE D2).
    const referenceBreakdown = !target ? referenceCostBreakdown(candidate) : null;
    const effectiveResolution = !target && referenceBreakdown
      ? {
          status: "unresolved" as const,
          reason: "No costbook target — applies as a priced custom line from reference data.",
          target: null,
        }
      : targetResolution;

    if (!target) {
      reviewWarnings.push("No existing costbook target was resolved for this candidate.");
      if (referenceBreakdown) {
        reviewWarnings.push(
          candidate.provenanceStatus === "documented"
            ? "Priced from the documented reference rate — applies as a priced custom line."
            : "Priced from unverified reference data — confirm before quoting; applies as a priced custom line."
        );
      }
    }
    if (!quantityResolution.attributed || (quantity === 1 && !["EA", "JOB"].includes(unitOfMeasure.toUpperCase()))) {
      reviewWarnings.push(`Quantity defaulted to 1 ${unitOfMeasure}; confirm measurement before applying.`);
    }

    const pricing = target ? await this.safeRetrievePricing(target.kind, target.id, quantity, orgId) : { costBreakdown: referenceBreakdown, warning: null };
    const costBreakdown = pricing.costBreakdown;
    if (pricing.warning) {
      reviewWarnings.push(pricing.warning);
    }
    if (costBreakdown && "priced" in costBreakdown && costBreakdown.priced === false) {
      reviewWarnings.push("This Costbook source is unpriced (no priced component); it cannot be applied until it is priced in the Costbook or replaced with a custom line.");
    }
    const unitCost = costBreakdown?.totalUnitCost ?? 0;

    return {
      draftLineItemId,
      source: "knowledge-runtime",
      reviewToken: target
        ? buildReviewToken({
            estimateId,
            orgId,
            draftLineItemId,
            targetKind: target.kind,
            targetId: target.id,
          })
        : null,
      targetKind: candidate.type,
      targetId: target?.id ?? null,
      targetCode: target?.code ?? null,
      targetName: target?.name ?? null,
      targetResolution: effectiveResolution,
      description: candidate.name,
      quantity,
      unitOfMeasure,
      unitCost,
      lineCost: round2(unitCost * quantity),
      confidence: candidate.confidence,
      rationale: candidate.rationale,
      reviewWarnings,
      costBreakdown,
      provenanceStatus: candidate.provenanceStatus ?? "unverified-legacy",
      provenanceDetail: extractProvenanceDetail(candidate.metadata),
    };
  }

  private async retrievePricing(kind: AIEstimateSuggestionKind, targetId: string, quantity: number, orgId: string) {
    if (kind === "assembly") {
      const assemblyCost = await this.assembliesDatabase.getAssemblyUnitCost(targetId, undefined, new Set(), orgId);
      return {
        laborCostPerUnit: 0,
        materialCostPerUnit: 0,
        equipmentCostPerUnit: 0,
        totalUnitCost: assemblyCost.unitCost,
        componentCount: assemblyCost.componentCount,
        priced: assemblyCost.priced,
      };
    }

    return this.costDatabase.getUnitCost(targetId, quantity, undefined, orgId);
  }

  private async safeRetrievePricing(kind: AIEstimateSuggestionKind, targetId: string, quantity: number, orgId: string) {
    try {
      return { costBreakdown: await this.retrievePricing(kind, targetId, quantity, orgId), warning: null };
    } catch {
      return {
        costBreakdown: null,
        warning: "Authoritative pricing could not be retrieved for this target; regenerate or select a different costbook item before applying.",
      };
    }
  }

  private async resolveTarget(
    kind: AIEstimateSuggestionKind,
    sourceId: string,
    title: string,
    unitOfMeasure: string | null,
    orgId: string
  ) {
    const directTarget = await this.findDirectTarget(kind, sourceId, orgId);
    if (directTarget) {
      return {
        status: "resolved" as const,
        reason: "Matched directly to an existing TradeOS estimate target by ID.",
        target: directTarget,
      };
    }

    const rankedTargets = await this.searchTargets(kind, title, orgId);
    const bestTarget = rankedTargets.find((target) => target.matchScore >= MIN_TARGET_MATCH_SCORE && (!unitOfMeasure || target.unitOfMeasure === unitOfMeasure));
    if (bestTarget) {
      return {
        status: "resolved" as const,
        reason: "Matched to an existing TradeOS estimate target by reviewed name similarity.",
        target: bestTarget,
      };
    }

    return {
      status: "unresolved" as const,
      reason: "No close existing estimate target was found. Human review must pick a cost item or assembly before apply.",
      target: null,
    };
  }

  private async findDirectTarget(kind: AIEstimateSuggestionKind, id: string, orgId: string): Promise<AIEstimateSuggestionTarget | null> {
    try {
      if (kind === "assembly") {
        const assembly = await this.assembliesDatabase.getById(id, orgId);
        if (!assembly.isActive) return null;
        return {
          id: assembly.id,
          kind,
          code: assembly.code,
          name: assembly.name,
          unitOfMeasure: assembly.unitOfMeasure,
          matchMethod: "id",
          matchScore: 100,
        };
      }

      const costItem = await this.costDatabase.getById(id, orgId);
      if (!costItem.isActive) return null;
      return {
        id: costItem.id,
        kind,
        code: costItem.code,
        name: costItem.name,
        unitOfMeasure: costItem.unitOfMeasure,
        matchMethod: "id",
        matchScore: 100,
      };
    } catch {
      return null;
    }
  }

  private async searchTargets(kind: AIEstimateSuggestionKind, title: string, orgId: string): Promise<AIEstimateSuggestionTarget[]> {
    const queries = buildSearchQueries(title);
    const targets: AIEstimateSuggestionTarget[] = [];

    for (const query of queries) {
      if (kind === "assembly") {
        // Org rows only: a reference row's `knowledge:` id has no DB row
        // behind it, so resolving it as a target fails pricing and apply
        // cannot validate its synthetic id.
        const rows = await this.assembliesDatabase.search(query, orgId, { includeReference: false });
        targets.push(
          ...rows.map((row) => ({
            id: row.id,
            kind: "assembly" as const,
            code: row.code,
            name: row.name,
            unitOfMeasure: row.unitOfMeasure,
            matchMethod: normalizeText(row.name) === normalizeText(title) ? ("exact-name" as const) : ("contains-name" as const),
            matchScore: scoreNameMatch(title, row.name),
          }))
        );
      } else {
        const rows = await this.costDatabase.search(query, orgId, { includeReference: false });
        targets.push(
          ...rows.map((row) => ({
            id: row.id,
            kind: "costItem" as const,
            code: row.code,
            name: row.name,
            unitOfMeasure: row.unitOfMeasure,
            matchMethod: normalizeText(row.name) === normalizeText(title) ? ("exact-name" as const) : ("contains-name" as const),
            matchScore: scoreNameMatch(title, row.name),
          }))
        );
      }
    }

    return dedupeTargets(targets).sort((a, b) => b.matchScore - a.matchScore || a.name.localeCompare(b.name));
  }
}

/** One Knowledge Engine candidate as the matcher returns it. */
type KnowledgeCandidate = {
  id: string;
  type: "assembly" | "costItem";
  name: string;
  unitOfMeasure: string | null;
  confidence: number;
  rationale: string;
  provenanceStatus?: CostDataProvenanceStatus;
  metadata?: Record<string, unknown>;
};

function toFiniteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * The corpus price behind a knowledge candidate, for the priced-custom
 * path: the record's own labor/material/equipment split, with the
 * record's total unit cost as the authority (falling back to the
 * components' sum when the total is absent). Null when the record
 * carries no usable price — such a line cannot land priced and keeps the
 * old skip behavior.
 */
function referenceCostBreakdown(candidate: KnowledgeCandidate): AIEstimatorCostBreakdown | null {
  const metadata = candidate.metadata;
  if (!metadata) return null;
  const labor = toFiniteNumber(metadata.laborCost) ?? 0;
  const material = toFiniteNumber(metadata.materialCost) ?? 0;
  const equipment = toFiniteNumber(metadata.equipmentCost) ?? 0;
  const total = toFiniteNumber(metadata.totalUnitCost) ?? (labor + material + equipment > 0 ? labor + material + equipment : null);
  if (total === null || total <= 0) return null;
  return { laborCostPerUnit: labor, materialCostPerUnit: material, equipmentCostPerUnit: equipment, totalUnitCost: total };
}

/**
 * True when a candidate names work the scope explicitly excludes. A
 * candidate matches only when it carries a WHOLE excluded concept: "No
 * window replacement" excludes window replacement, not every candidate
 * sharing the single token "window" — "Window Cleaning - Inside and Out,
 * Per Window" stays available while window replacement stays excluded.
 * A one-token concept still excludes on that token alone ("No waxing"
 * excludes waxing). Concept groups come from `ScopeExclusion.concepts`;
 * the flat `tokens` union is the fallback for exclusions built without
 * them.
 */
function isExcludedCandidate(candidateName: string, exclusions: ScopeExclusion[]): boolean {
  if (exclusions.length === 0) return false;
  const nameTokens = contentTokens(candidateName);
  return exclusions.some((exclusion) => {
    const concepts = exclusion.concepts?.length ? exclusion.concepts : [exclusion.tokens];
    return concepts.some(
      (concept) => concept.length > 0 && concept.every((token) => nameTokens.has(token))
    );
  });
}

/**
 * Whole-job / whole-set items ("Full Kitchen Set", "Full House", "Whole
 * Home") must not be proposed for a single-item clause — one 4-ft
 * cabinet is not a full kitchen set. The clause's own quantity is the
 * scale signal: a single EA item can never be a whole set.
 */
const WHOLE_SET_PHRASES = ["full kitchen set", "full set", "full house", "whole house", "complete set"];

function isWholeSetCandidate(candidateName: string, attachedItem: ScopeItem): boolean {
  if (!(attachedItem.quantity === 1 && attachedItem.unit === "EA")) return false;
  const normalized = normalizeText(candidateName);
  return WHOLE_SET_PHRASES.some((phrase) => normalized.includes(phrase));
}

/**
 * Strict clause attachment for punch-list filtering: a whole-scope
 * candidate earns its place only when it shares at least two content
 * tokens with one clause. One shared token is too weak — "Interior Door
 * Paint" shares only "door" with the garage-door-switch clause and is
 * not garage work. (The looser one-token attachment in scopeItems.ts
 * stays for quantity attribution, where a wrong attachment only costs a
 * defaulted quantity with a warning.)
 */
function findStronglyAttachedScopeItem(candidateName: string, scopeItems: ScopeItem[]): ScopeItem | null {
  const candidateTokens = contentTokens(candidateName);
  if (candidateTokens.size === 0) return null;
  for (const item of scopeItems) {
    const clauseTokens = contentTokens(item.text);
    let shared = 0;
    for (const token of candidateTokens) {
      if (clauseTokens.has(token)) shared += 1;
    }
    if (shared >= 2) return item;
  }
  return null;
}

/**
 * The server-side corpus price for an accepted targetless knowledge line.
 * The draft line id names the corpus record (`costItem-<uuid>` from a
 * structured draft, or the bare corpus id from a legacy suggestion); the
 * price and unit come from that vendored record, never from the client
 * payload. Assemblies carry no corpus unit cost, so they never qualify.
 * The record's provenance travels with the price: the applied custom line
 * keeps its reference identity and trust state in its sourceKey, so the
 * known unverified (or documented) source survives reload instead of
 * collapsing to "no supplier evidence".
 */
function findReferenceCostItemPrice(
  draftLineItemId: string
): {
  unitCost: number;
  unitOfMeasure: string;
  name: string;
  corpusId: string;
  provenanceStatus: CostDataProvenanceStatus;
  provenanceDetail: ReturnType<typeof extractProvenanceDetail>;
} | null {
  // A punch-list per-clause draft id carries its clause
  // ("costItem-<uuid>:clause-3"); the corpus record is named by the part
  // before the suffix.
  const baseId = draftLineItemId.split(":clause-")[0];
  const corpusId = baseId.startsWith("costItem-")
    ? baseId.slice("costItem-".length)
    : baseId;
  if (!corpusId || corpusId.startsWith("scope-item-")) return null;
  const record = getKnowledgeRepositorySnapshot().costItems.find((item) => item.id === corpusId);
  if (!record) return null;
  const breakdown = referenceCostBreakdown({
    id: record.id,
    type: "costItem",
    name: record.name,
    unitOfMeasure: record.unitOfMeasure,
    confidence: 0,
    rationale: "",
    metadata: record.metadata as unknown as Record<string, unknown>,
  });
  if (!breakdown) return null;
  return {
    unitCost: breakdown.totalUnitCost,
    unitOfMeasure: record.unitOfMeasure ?? "EA",
    name: record.name,
    corpusId: record.id,
    provenanceStatus: normalizeCostDataProvenanceStatus(
      (record.metadata as unknown as Record<string, unknown> | undefined)?.["provenanceStatus"]
    ),
    provenanceDetail: extractProvenanceDetail(record.metadata as unknown as Record<string, unknown>),
  };
}

function buildReferenceLineSourceKey(
  draftLineItemId: string,
  quantity: number,
  unitOfMeasure: string,
  description: string,
  corpusId: string,
  provenanceStatus: CostDataProvenanceStatus
) {
  const fingerprint = createHash("sha256")
    .update(["reference", draftLineItemId, normalizeQuantity(quantity), unitOfMeasure, normalizeText(description)].join("|"))
    .digest("hex");
  return `${REFERENCE_PRICED_SOURCE_KEY_PREFIX}${corpusId}:${provenanceStatus}:${fingerprint}`;
}

function parseContractorScope(scope: string, detectedTrade: string | null, runtimeMissingInformation: string[]): ParsedContractorScope {
  const normalizedText = scope.replace(/\s+/g, " ").trim();
  const quantities = extractQuantities(normalizedText);
  const lower = normalizedText.toLowerCase();

  return {
    normalizedText,
    detectedTrade,
    quantities,
    materials: extractKnownWords(lower, ["concrete", "cedar", "wood", "composite", "asphalt", "shingle", "oak", "tile", "drywall", "mulch"]),
    siteConstraints: extractKnownWords(lower, ["haul", "haul-off", "cleanup", "power line", "narrow", "access", "two-story", "stump", "sawcut"]),
    missingInformation: quantities.length > 0 ? runtimeMissingInformation : [...runtimeMissingInformation, "Confirm dimensions or count for pricing."],
  };
}

export function extractQuantities(scope: string): ParsedScopeQuantity[] {
  const quantities: ParsedScopeQuantity[] = [];
  const lower = scope.toLowerCase();

  collectMatches(quantities, lower, AREA_UNITS, "area", "SF");
  collectMatches(quantities, lower, LENGTH_UNITS, "length", "LF");
  collectMatches(quantities, lower, VOLUME_UNITS, "volume", "CY");
  collectMatches(quantities, lower, SQUARES_UNITS, "squares", "SQ");
  collectMatches(quantities, lower, HOURS_UNITS, "hours", "HR");
  collectMatches(quantities, lower, COUNT_UNITS, "count", "EA");

  for (const match of lower.matchAll(/\b(\d+(?:\.\d+)?)\s*[x×]\s*(\d+(?:\.\d+)?)\b/g)) {
    const width = parseBoundedQuantity(match[1]);
    const length = parseBoundedQuantity(match[2]);
    quantities.push({ type: "dimension", value: parseBoundedQuantity(round2(width * length)), unit: "SF", sourceText: match[0] });
  }

  const thickness = findNumberUnitMatches(lower, THICKNESS_UNITS)[0];
  const area = quantities.find((quantity) => quantity.unit === "SF");
  if (area && thickness) {
    const thicknessInches = parseBoundedQuantity(thickness.valueText);
    quantities.push({
      type: "volume",
      value: parseBoundedQuantity(round2((area.value * (thicknessInches / 12)) / 27)),
      unit: "CY",
      sourceText: `${area.sourceText} at ${thickness.sourceText}`,
    });
  }

  return dedupeQuantities(quantities);
}

// Unit alternatives for extractQuantities, in each original regex's
// alternation order. The scanner (quantityText.ts) is linear-time; the
// regexes it replaces backtracked polynomially on digit runs
// (CodeQL #36, #37).
const AREA_UNITS: QuantityUnitAlternative[] = [
  { words: ["sq", "ft"] },
  { words: ["square", "feet"] },
  { words: ["sf"] },
];

const LENGTH_UNITS: QuantityUnitAlternative[] = [
  { words: ["linear", "ft"] },
  { words: ["linear", "feet"] },
  { words: ["lf"] },
];

const VOLUME_UNITS: QuantityUnitAlternative[] = [
  { words: ["cubic", "yards"] },
  { words: ["cubic", "yard"] },
  { words: ["cy"] },
];

const SQUARES_UNITS: QuantityUnitAlternative[] = [
  // Original: (?:squares?|\bsq\b(?!\s*ft)) — no trailing boundary on the
  // first branch; "sq" only as a whole word not followed by "ft".
  { words: ["squares"], trailingBoundary: false },
  { words: ["square"], trailingBoundary: false },
  { words: ["sq"], leadingBoundary: true, notFollowedBy: ["ft"] },
];

const HOURS_UNITS: QuantityUnitAlternative[] = [
  { words: ["hours"] },
  { words: ["hour"] },
  { words: ["hrs"] },
  { words: ["hr"] },
];

const COUNT_UNITS: QuantityUnitAlternative[] = [
  { words: ["each"] },
  { words: ["ea"] },
  { words: ["units"] },
  { words: ["unit"] },
  { words: ["items"] },
  { words: ["item"] },
];

// Original: (?:inch|in|")\s*(?:thick|slab)? — no boundary after the unit or
// the optional suffix.
const THICKNESS_UNITS: QuantityUnitAlternative[] = [
  { words: ["inch"], trailingBoundary: false, optionalSuffix: ["thick", "slab"] },
  { words: ["in"], trailingBoundary: false, optionalSuffix: ["thick", "slab"] },
  { words: ['"'], trailingBoundary: false, optionalSuffix: ["thick", "slab"] },
];

function collectMatches(
  quantities: ParsedScopeQuantity[],
  scope: string,
  alternatives: QuantityUnitAlternative[],
  type: ParsedScopeQuantity["type"],
  unit: ParsedScopeQuantity["unit"]
) {
  for (const match of findNumberUnitMatches(scope, alternatives)) {
    quantities.push({ type, value: parseBoundedQuantity(match.valueText), unit, sourceText: match.sourceText });
  }
}

export function parseBoundedQuantity(value: string | number) {
  const quantity = Number(value);
  if (!Number.isFinite(quantity) || quantity <= 0 || quantity > MAX_REVIEW_QUANTITY) {
    throw new ApiError(400, `Parsed quantities must be finite, positive, and no greater than ${MAX_REVIEW_QUANTITY}`);
  }
  return quantity;
}

/**
 * A scope line for one described item: the contractor's own words, the
 * item's own quantity, no costbook target, no price yet. Confidence is
 * 100 because the line is a verbatim transcription of the scope, not a
 * match — the uncertainty lives in the pricing warning, not the wording.
 */
function toScopeDraftLineItem(item: ScopeItem): StructuredEstimateDraftLineItem {
  // Contractor-stated pricing: the clause priced itself ("… — $155",
  // "11 windows at $15 each — $165"), so the scope line carries that
  // price instead of landing as a $0 placeholder beside a corpus
  // duplicate. A stated line total with no stated rate is a job-priced
  // item (quantity 1 EA) — the clause's measurement ("~600 SF") is
  // context, not a divisor. With a stated rate, the quantity is the
  // clause's own count — in the rate's unit when the rate names one
  // ("Paint 600 SF using 5 labor hours at $40/hr" is 5 HR, never
  // 600 SF × $40; no quantity in the rate's unit means 1 of that unit
  // for the reviewer to adjust). Price precedence is shared with
  // apply (resolveStatedUnitCost): a stated line total governs over
  // the rate, so the reviewed line applies at the reviewed price.
  const stated = item.stated;
  let quantity = item.quantity;
  let unitOfMeasure: string = item.unit;
  if (stated?.unitPrice !== undefined && stated.unitPriceUnit) {
    quantity = findQuantityForUnit(item.quantities, stated.unitPriceUnit) ?? 1;
    unitOfMeasure = stated.unitPriceUnit;
  } else if (stated && stated.unitPrice === undefined) {
    quantity = 1;
    unitOfMeasure = "EA";
  }
  const unitCost = stated ? resolveStatedUnitCost(stated, quantity) ?? 0 : 0;
  const lineCost = stated?.lineTotal !== undefined
    ? round2(stated.lineTotal)
    : round2(unitCost * quantity);
  return {
    draftLineItemId: `scope-item-${item.index}`,
    source: "scope-parse",
    reviewToken: null,
    targetKind: null,
    targetId: null,
    targetCode: null,
    targetName: null,
    targetResolution: {
      status: "unresolved",
      reason: stated
        ? "Taken from the described scope at the contractor-stated amount — applies as a priced custom line. Contractor-stated — confirm before quoting."
        : "Taken from the described scope — no costbook target yet. Accept it as a custom line and price it in the estimate builder, or map it to a cost item or assembly during review.",
      target: null,
    },
    description: item.text,
    quantity,
    unitOfMeasure,
    unitCost,
    lineCost,
    confidence: 100,
    rationale: stated
      ? `Described in your scope as "${item.text}", priced at the amount stated there.`
      : `Described in your scope as "${item.text}". Quantity ${item.quantity} ${item.unit} was read from that item alone — never borrowed from another item.`,
    reviewWarnings: stated
      ? ["Contractor-stated — confirm before quoting."]
      : ["No pricing yet — add a unit price in the estimate builder after applying."],
    costBreakdown: null,
    provenanceStatus: stated ? "unverified-legacy" : "placeholder",
  };
}

function buildSearchQueries(title: string) {
  const normalized = title.trim();
  const tokens = normalized
    .split(/\s+/)
    .map((token) => token.replace(/[^a-z0-9/-]/gi, ""))
    .filter((token) => token.length >= 3);
  const compact = tokens.slice(0, 5).join(" ");

  return [...new Set([normalized, compact].filter(Boolean))];
}

export function normalizeText(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function buildAcceptedLineKey(kind: AIEstimateSuggestionKind, targetId: string, quantity: number, description: string) {
  return `${kind}:${targetId}:${quantity}:${normalizeText(description)}`;
}

function buildReviewedLineSourceKey(draftLineItemId: string, kind: AIEstimateSuggestionKind, targetId: string, quantity: number, description: string) {
  const fingerprint = createHash("sha256")
    .update([draftLineItemId, kind, targetId, normalizeQuantity(quantity), normalizeText(description)].join("|"))
    .digest("hex");
  return `ai-estimator:v1:${fingerprint}`;
}

interface ReviewTokenPayload {
  version: typeof REVIEW_TOKEN_VERSION;
  engineVersion: typeof ENGINE_VERSION;
  estimateId: string;
  orgId: string;
  draftLineItemId: string;
  targetKind: AIEstimateSuggestionKind;
  targetId: string;
  issuedAt: number;
}

function buildReviewToken(input: Omit<ReviewTokenPayload, "version" | "engineVersion" | "issuedAt">) {
  const payload: ReviewTokenPayload = {
    ...input,
    version: REVIEW_TOKEN_VERSION,
    engineVersion: ENGINE_VERSION,
    issuedAt: Date.now(),
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = signReviewTokenPayload(encodedPayload);
  return `${REVIEW_TOKEN_VERSION}.${encodedPayload}.${signature}`;
}

function validateReviewToken(
  token: string | undefined,
  expected: Pick<ReviewTokenPayload, "estimateId" | "orgId" | "draftLineItemId" | "targetKind" | "targetId">
): { valid: true } | { valid: false; reason: string } {
  if (!token) {
    return { valid: false, reason: "Accepted line item is missing a server-issued review token." };
  }

  const [version, encodedPayload, signature] = token.split(".");
  if (version !== REVIEW_TOKEN_VERSION || !encodedPayload || !signature) {
    return { valid: false, reason: "Accepted line item review token is invalid." };
  }

  const expectedSignature = signReviewTokenPayload(encodedPayload);
  if (!safeEqual(signature, expectedSignature)) {
    return { valid: false, reason: "Accepted line item review token is invalid." };
  }

  let payload: ReviewTokenPayload;
  try {
    payload = JSON.parse(Buffer.from(encodedPayload, "base64url").toString("utf8")) as ReviewTokenPayload;
  } catch {
    return { valid: false, reason: "Accepted line item review token is invalid." };
  }

  if (
    payload.version !== REVIEW_TOKEN_VERSION ||
    payload.engineVersion !== ENGINE_VERSION ||
    payload.estimateId !== expected.estimateId ||
    payload.orgId !== expected.orgId ||
    payload.draftLineItemId !== expected.draftLineItemId ||
    payload.targetKind !== expected.targetKind ||
    payload.targetId !== expected.targetId
  ) {
    return { valid: false, reason: "Accepted line item review token does not match the reviewed target." };
  }

  const maxAgeMs = parseReviewTokenTtl();
  if (!Number.isFinite(payload.issuedAt) || Date.now() - payload.issuedAt > maxAgeMs) {
    return { valid: false, reason: "Accepted line item review token has expired; regenerate the structured estimate draft." };
  }

  return { valid: true };
}

function signReviewTokenPayload(encodedPayload: string) {
  return createHmac("sha256", reviewTokenSecret()).update(encodedPayload).digest("base64url");
}

function reviewTokenSecret() {
  const secret = process.env.AI_ESTIMATOR_REVIEW_TOKEN_SECRET || process.env.AUTH_JWT_SECRET;
  if (secret) return secret;
  if (process.env.NODE_ENV === "production") {
    throw new ApiError(500, "AI estimator review token signing secret is not configured");
  }
  return "development-ai-estimator-review-token-secret";
}

function parseReviewTokenTtl() {
  const configured = Number(process.env.AI_ESTIMATOR_REVIEW_TOKEN_TTL_MS);
  return Number.isFinite(configured) && configured > 0 ? configured : DEFAULT_REVIEW_TOKEN_TTL_MS;
}

function resolveGenerationRetentionDays() {
  const configured = Number(process.env.ATHENA_GENERATION_RETENTION_DAYS);
  return Number.isFinite(configured) && configured > 0 ? Math.floor(configured) : 90;
}

function safeEqual(left: string, right: string) {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
}

async function lockEstimateApply(orgId: string, estimateId: string) {
  const lockKey = `ai-estimator-apply:${orgId}:${estimateId}`;
  await prisma.$executeRaw(Prisma.sql`select pg_advisory_xact_lock(hashtext(${lockKey}))`);
}

export function normalizeQuantity(quantity: number) {
  return Number(quantity).toFixed(4);
}

function normalizePersistedQuantity(quantity: number) {
  return new Prisma.Decimal(quantity).toDecimalPlaces(4).toNumber();
}

function dedupeTargets(targets: AIEstimateSuggestionTarget[]) {
  const seen = new Map<string, AIEstimateSuggestionTarget>();
  for (const target of targets) {
    const existing = seen.get(target.id);
    if (!existing || target.matchScore > existing.matchScore) seen.set(target.id, target);
  }
  return [...seen.values()];
}

export function dedupeQuantities(quantities: ParsedScopeQuantity[]) {
  const seen = new Set<string>();
  return quantities.filter((quantity) => {
    const key = `${quantity.type}:${quantity.unit}:${quantity.value}:${quantity.sourceText}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function extractKnownWords(scope: string, words: string[]) {
  return words.filter((word) => scope.includes(word));
}

