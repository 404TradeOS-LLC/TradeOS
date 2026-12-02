import { basePrisma, prisma } from "../../db/client";
import { runInDatabaseTransaction } from "../../db/requestSession";
import { resolveScopeClarification } from "./scopeClarification";
import { ApiError } from "../../backend/middleware/errorHandler";
import { EstimateEngineService } from "../estimate-engine/service";
import { KnowledgeRuntimeService } from "../knowledge-runtime/service";
import { AssembliesDatabaseService } from "../assemblies-database/service";
import { CostDatabaseService } from "../cost-database/service";
import { findNumberUnitMatches, QuantityUnitAlternative } from "../shared/quantityText";
import {
  buildScopeAcceptedLineKey,
  buildScopeLineSourceKey,
  normalizeScopeLineUnit,
  parseScopeItems,
  parseScopeQuantities,
  resolveCandidateQuantity,
  toScopeSuggestion,
  type ScopeItem,
} from "./scopeItems";
import {
  AIEstimateSuggestion,
  AIEstimateSuggestionKind,
  AIEstimateSuggestionTarget,
  ApplyAIEstimateSuggestionsInput,
  AppliedAIEstimateSuggestion,
  CostDataProvenanceStatus,
  GenerateAIEstimateSuggestionsInput,
  EstimateScopeClarification,
  ParsedScopeQuantity,
  SaveEstimateScopeClarificationInput,
  SkippedAIEstimateSuggestion,
  extractProvenanceDetail,
} from "./types";

const DEFAULT_SCOPE =
  "Tear out and replace 250 sq ft of cracked concrete driveway, 4 inch slab, broom finish, include sawcut edges, haul-off, and final cleanup.";

export class AIEstimateAssistService {
  private readonly knowledgeRuntime = new KnowledgeRuntimeService();
  private readonly estimateEngine = new EstimateEngineService();
  private readonly assembliesDatabase = new AssembliesDatabaseService();
  private readonly costDatabase = new CostDatabaseService();

  async getScopeClarification(estimateId: string, orgId: string): Promise<EstimateScopeClarification | null> {
    const estimate = await prisma.estimate.findFirst({
      where: { id: estimateId, orgId },
      select: { project: { select: { simpleScope: true } } },
    });
    if (!estimate) throw new ApiError(404, "Estimate not found");
    return resolveScopeClarification(estimateId, orgId, estimate.project.simpleScope ?? "");
  }

  async saveScopeClarification(input: SaveEstimateScopeClarificationInput): Promise<EstimateScopeClarification> {
    const { estimateId, orgId, questionKey, expectedRevision } = input;
    const detail = input.answer.kind === "details" ? input.answer.detail.trim() : null;
    if (detail !== null && (detail.length === 0 || detail.length > 1000)) {
      throw new ApiError(400, "Enter a site-check note of 1–1000 characters");
    }

    return runInDatabaseTransaction(basePrisma, async (transaction) => {
      // Serialize with other answer saves and with estimate finalization.
      // Locking reads the tenant-scoped estimate without touching its totals or timestamps.
      const [locked] = await transaction.$queryRaw<Array<{ status: string }>>`
        SELECT status FROM public.estimates
        WHERE id = ${estimateId}::uuid AND org_id = ${orgId}::uuid
        FOR UPDATE
      `;
      if (!locked) throw new ApiError(404, "Estimate not found");

      const current = await this.getScopeClarification(estimateId, orgId);
      if (!current || current.questionKey !== questionKey) {
        throw new ApiError(409, "The saved scope no longer has this question. Reload Scope to review it.");
      }

      const sameAnswer = current.answer?.kind === input.answer.kind
        && (current.answer.kind !== "details" || current.answer.detail === detail);
      if (sameAnswer && (expectedRevision === current.revision || expectedRevision === current.revision - 1)) return current;

      if (locked.status !== "draft") throw new ApiError(409, "Only draft estimates can save a scope clarification", { code: "ESTIMATE_FINALIZED" });
      if (expectedRevision !== current.revision) {
        throw new ApiError(409, "A newer answer was saved. Review it before saving your note again.");
      }

      const data = { question: current.question, revision: current.revision + 1, answerKind: input.answer.kind, detail };
      await transaction.estimateScopeClarification.upsert({
        where: { estimateId_questionKey: { estimateId, questionKey } },
        create: { estimateId, questionKey, ...data },
        update: data,
      });
      return {
        questionKey,
        question: current.question,
        revision: data.revision,
        answer: detail === null ? { kind: "site_check_assumption" } : { kind: "details", detail },
      };
    });
  }

  async generateSuggestions(input: GenerateAIEstimateSuggestionsInput): Promise<{
    suggestions: AIEstimateSuggestion[];
    scopeOfWork: string;
    knowledgeMatch: ReturnType<KnowledgeRuntimeService["matchScope"]>;
  }> {
    const estimate = await prisma.estimate.findFirst({
      where: { id: input.estimateId, orgId: input.orgId },
      include: { project: true },
    });
    if (!estimate) throw new ApiError(404, `Estimate ${input.estimateId} not found`);

    const scopeOfWork = input.scopeOfWork.trim() || estimate.project.simpleScope?.trim() || DEFAULT_SCOPE;
    const knowledgeMatch = this.knowledgeRuntime.matchScope(scopeOfWork, 4);
    // Beta item #4, follow-up #4b: the scope itself is the first source of
    // suggestions. A punch list the Knowledge Engine has no package for
    // used to draft zero usable lines, and the packages that did match
    // inherited a scope-global quantity — the patio's 64 SF landed on a
    // kitchen package. Scope items are parsed per clause, each with only
    // its own quantities, and lead the response; package candidates may
    // only draw a quantity from a clause they actually attach to (see
    // resolveCandidateQuantity in scopeItems.ts — the same pattern PR
    // #1231 applied to the structured draft path).
    const scopeItems = parseScopeItems(scopeOfWork);
    const parsedQuantities = parseScopeQuantities(scopeOfWork);
    const suggestions = [
      ...scopeItems.map((item) => toScopeSuggestion(item)),
      ...(await Promise.all(
        [...knowledgeMatch.matchedAssemblies, ...knowledgeMatch.matchedCostItems]
          .sort((a, b) => b.confidence - a.confidence || a.name.localeCompare(b.name))
          .slice(0, 6)
          .map((candidate) => this.toSuggestion(candidate, scopeItems, parsedQuantities, input.orgId))
      )),
    ];

    if (suggestions.length === 0) {
      return {
        scopeOfWork,
        knowledgeMatch,
        suggestions: [
          {
            id: "fallback-assembly",
            kind: "assembly",
            source: "knowledge-runtime",
            code: "AI-DRAFT-001",
            title: "Draft scope package",
            rationale: "No strong org-specific match was found, so this draft keeps the estimate moving while you refine the scope.",
            quantity: this.deriveQuantity(scopeOfWork),
            unit: "job",
            confidence: 42,
            resolution: {
              status: "unresolved",
              reason: "No matching assembly or cost item was found in the active TradeOS estimate database.",
              target: null,
            },
            provenanceStatus: "unverified-legacy",
          },
        ],
      };
    }

    return { scopeOfWork, knowledgeMatch, suggestions };
  }

  async applySuggestions(input: ApplyAIEstimateSuggestionsInput): Promise<{
    applied: AppliedAIEstimateSuggestion[];
    skipped: SkippedAIEstimateSuggestion[];
  }> {
    const estimate = await prisma.estimate.findFirst({
      where: { id: input.estimateId, orgId: input.orgId },
    });
    if (!estimate) throw new ApiError(404, `Estimate ${input.estimateId} not found`);

    const applied: AppliedAIEstimateSuggestion[] = [];
    const skipped: SkippedAIEstimateSuggestion[] = [];
    const seenAcceptedScopeLineKeys = new Set<string>();

    for (const suggestion of input.suggestions) {
      if (suggestion.status !== "accepted") {
        skipped.push({
          suggestionId: suggestion.id,
          title: suggestion.title,
          status: suggestion.status,
          reason:
            suggestion.status === "rejected"
              ? "Rejected during human review."
              : "Left pending during human review.",
        });
        continue;
      }

      // Scope lines carry no costbook target: there is no priced target
      // for one, and the description, quantity, and unit are already
      // reviewer-editable — the same custom line can be created directly
      // in the estimate builder. They apply as $0 custom lines through
      // the same Estimate Engine path (same pattern as the structured
      // draft apply in PR #1231).
      if (suggestion.source === "scope-parse" || suggestion.kind === "scope") {
        const description = suggestion.description?.trim() || suggestion.title.trim();
        if (!description) {
          skipped.push({
            suggestionId: suggestion.id,
            title: suggestion.title,
            status: suggestion.status,
            reason: "Accepted scope line is missing a description.",
          });
          continue;
        }
        const unitOfMeasure = normalizeScopeLineUnit(suggestion.unit);
        if (!unitOfMeasure) {
          skipped.push({
            suggestionId: suggestion.id,
            title: suggestion.title,
            status: suggestion.status,
            reason: "Accepted scope line has an unsupported unit of measure.",
          });
          continue;
        }
        const sourceKey = buildScopeLineSourceKey(suggestion.id, description, suggestion.quantity, unitOfMeasure);
        const acceptedLineKey = buildScopeAcceptedLineKey(suggestion.quantity, unitOfMeasure, description);
        if (seenAcceptedScopeLineKeys.has(acceptedLineKey)) {
          skipped.push({
            suggestionId: suggestion.id,
            title: suggestion.title,
            status: suggestion.status,
            reason: "Duplicate accepted scope line in review payload.",
          });
          continue;
        }
        seenAcceptedScopeLineKeys.add(acceptedLineKey);

        const existingSourceLine = await this.findReviewedSourceLine(input.estimateId, input.orgId, sourceKey);
        if (existingSourceLine) {
          skipped.push({
            suggestionId: suggestion.id,
            title: suggestion.title,
            status: suggestion.status,
            reason: "Matching reviewed line already exists; skipped for idempotency.",
            lineItemId: existingSourceLine.id,
            quantity: existingSourceLine.quantity,
            description: existingSourceLine.description,
          });
          continue;
        }

        const lineItem = await this.estimateEngine.addLineItem({
          estimateId: input.estimateId,
          orgId: input.orgId,
          quantity: suggestion.quantity,
          description,
          sourceKey,
          unitOfMeasure,
          unitCost: 0,
        });

        applied.push({
          suggestionId: suggestion.id,
          lineItemId: lineItem.id,
          title: suggestion.title,
          quantity: suggestion.quantity,
        });
        continue;
      }

      if (!suggestion.targetId || !suggestion.targetKind) {
        skipped.push({
          suggestionId: suggestion.id,
          title: suggestion.title,
          status: suggestion.status,
          reason: "No estimate-engine target was selected for this accepted suggestion.",
        });
        continue;
      }

      const lineItem = await this.estimateEngine.addLineItem({
        estimateId: input.estimateId,
        orgId: input.orgId,
        quantity: suggestion.quantity,
        description: suggestion.description?.trim() || suggestion.title,
        ...(suggestion.targetKind === "assembly"
          ? { assemblyId: suggestion.targetId }
          : { costItemId: suggestion.targetId }),
      });

      applied.push({
        suggestionId: suggestion.id,
        lineItemId: lineItem.id,
        title: suggestion.title,
        quantity: suggestion.quantity,
      });
    }

    return { applied, skipped };
  }

  private toSuggestion(
    candidate: {
      id: string;
      type: "assembly" | "costItem";
      name: string;
      unitOfMeasure: string | null;
      confidence: number;
      rationale: string;
      provenanceStatus?: CostDataProvenanceStatus;
      metadata?: Record<string, unknown>;
    },
    scopeItems: ScopeItem[],
    parsedQuantities: ParsedScopeQuantity[],
    orgId: string
  ): Promise<AIEstimateSuggestion> {
    const unitOfMeasure = candidate.unitOfMeasure ?? "job";
    // Beta item #4: a candidate may only draw a quantity from a scope
    // clause it attaches to. Unattached candidates default to 1 — the
    // scope-global first match (e.g. a patio's 64 SF stamped on a kitchen
    // package) is never carried across items.
    const quantityResolution = resolveCandidateQuantity(parsedQuantities, scopeItems, candidate.name, unitOfMeasure);
    const quantity = quantityResolution.quantity;
    const reviewWarnings: string[] = [];
    if (!quantityResolution.attributed || (quantity === 1 && !["EA", "JOB"].includes(unitOfMeasure.toUpperCase()))) {
      reviewWarnings.push(`Quantity defaulted to 1 ${unitOfMeasure}; confirm measurement before applying.`);
    }
    const confidence = Math.max(55, Math.min(98, candidate.confidence));
    return this.resolveSuggestionTarget(candidate.type, candidate.id, candidate.name, candidate.unitOfMeasure, orgId).then((resolution) => ({
      id: candidate.id,
      kind: candidate.type,
      source: "knowledge-runtime",
      code: `KE-${candidate.id.slice(0, 8).toUpperCase()}`,
      title: candidate.name,
      rationale: candidate.rationale,
      quantity: candidate.type === "assembly" ? quantity : Math.max(1, quantity),
      unit: candidate.unitOfMeasure ?? "job",
      confidence,
      resolution,
      provenanceStatus: candidate.provenanceStatus ?? "unverified-legacy",
      provenanceDetail: extractProvenanceDetail(candidate.metadata),
      ...(reviewWarnings.length > 0 ? { reviewWarnings } : {}),
    }));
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

  private async resolveSuggestionTarget(
    kind: AIEstimateSuggestionKind,
    sourceId: string,
    title: string,
    unitOfMeasure: string | null,
    orgId: string
  ) {
    const directMatch = await this.findDirectMatch(kind, sourceId, orgId);
    if (directMatch) {
      return {
        status: "resolved" as const,
        reason: "Matched directly to an existing TradeOS estimate target by ID.",
        target: directMatch,
      };
    }

    const rankedResults = await this.searchPotentialTargets(kind, title, orgId);
    const bestTarget = rankedResults.find((target) => target.matchScore >= 75 && (!unitOfMeasure || target.unitOfMeasure === unitOfMeasure));

    if (bestTarget) {
      return {
        status: "resolved" as const,
        reason: "Matched to an existing TradeOS estimate target by reviewed name similarity.",
        target: bestTarget,
      };
    }

    return {
      status: "unresolved" as const,
      reason: "No close existing estimate target was found. Pick an assembly or cost item manually during review.",
      target: null,
    };
  }

  private async findDirectMatch(kind: AIEstimateSuggestionKind, id: string, orgId: string): Promise<AIEstimateSuggestionTarget | null> {
    try {
      if (kind === "assembly") {
        const assembly = await this.assembliesDatabase.getById(id, orgId);
        return {
          id: assembly.id,
          kind: "assembly",
          code: assembly.code,
          name: assembly.name,
          unitOfMeasure: assembly.unitOfMeasure,
          matchMethod: "id",
          matchScore: 100,
        };
      }

      const costItem = await this.costDatabase.getById(id, orgId);
      return {
        id: costItem.id,
        kind: "costItem",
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

  private async searchPotentialTargets(kind: AIEstimateSuggestionKind, title: string, orgId: string): Promise<AIEstimateSuggestionTarget[]> {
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

  private deriveQuantity(scope: string): number {
    const sqftMatch = findNumberUnitMatches(scope, DERIVE_SQFT_UNITS)[0];
    if (sqftMatch) return Number(sqftMatch.valueText);

    const linearMatch = findNumberUnitMatches(scope, DERIVE_LINEAR_UNITS)[0];
    if (linearMatch) return Number(linearMatch.valueText);

    const countMatch = findNumberUnitMatches(scope, DERIVE_COUNT_UNITS)[0];
    if (countMatch) return Number(countMatch.valueText);

    return 1;
  }
}

// Unit alternatives for deriveQuantity, in each original regex's
// alternation order. Case-sensitive, like the originals (the scope is not
// lowercased here). The scanner (quantityText.ts) is linear-time; the
// regexes it replaces backtracked polynomially on digit runs
// (CodeQL #33, #34, #35).
const DERIVE_SQFT_UNITS: QuantityUnitAlternative[] = [
  { words: ["sq", "ft"] },
  { words: ["square", "feet"] },
  { words: ["sf"] },
];

const DERIVE_LINEAR_UNITS: QuantityUnitAlternative[] = [
  { words: ["lf"] },
  { words: ["linear", "ft"] },
  { words: ["linear", "feet"] },
];

const DERIVE_COUNT_UNITS: QuantityUnitAlternative[] = [
  { words: ["each"] },
  { words: ["ea"] },
  { words: ["units"] },
  { words: ["unit"] },
  { words: ["items"] },
  { words: ["item"] },
];

function buildSearchQueries(title: string) {
  const normalized = title.trim();
  const tokens = normalized
    .split(/\s+/)
    .map((token) => token.replace(/[^a-z0-9/-]/gi, ""))
    .filter((token) => token.length >= 3);
  const compact = tokens.slice(0, 5).join(" ");

  return [...new Set([normalized, compact].filter(Boolean))];
}

function dedupeTargets(targets: AIEstimateSuggestionTarget[]) {
  const seen = new Map<string, AIEstimateSuggestionTarget>();
  for (const target of targets) {
    const existing = seen.get(target.id);
    if (!existing || target.matchScore > existing.matchScore) {
      seen.set(target.id, target);
    }
  }
  return [...seen.values()];
}

function normalizeText(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function scoreNameMatch(source: string, target: string) {
  const sourceNormalized = normalizeText(source);
  const targetNormalized = normalizeText(target);
  if (sourceNormalized === targetNormalized) return 100;
  if (targetNormalized.includes(sourceNormalized) || sourceNormalized.includes(targetNormalized)) return 84;

  const sourceTokens = new Set(sourceNormalized.split(" ").filter(Boolean));
  const targetTokens = new Set(targetNormalized.split(" ").filter(Boolean));
  const overlap = [...sourceTokens].filter((token) => targetTokens.has(token)).length;
  const denominator = Math.max(sourceTokens.size, targetTokens.size, 1);

  return Math.round((overlap / denominator) * 100);
}
