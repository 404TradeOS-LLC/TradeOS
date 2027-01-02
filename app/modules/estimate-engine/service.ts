import { randomUUID } from "node:crypto";
import { Prisma } from "../../generated/prisma/client";
import { prisma } from "../../db/client";
import { runInDatabaseTransaction } from "../../db/requestSession";
import { ApiError } from "../../backend/middleware/errorHandler";
import { CostDatabaseService } from "../cost-database/service";
import { AssembliesDatabaseService } from "../assemblies-database/service";
import { getDefaultAthenaEventService } from "../athena-events/service";
import { applyOverhead, estimateTaxAmount, sellPrice, round2 } from "./formulas";
import { attachLinePriceReadiness } from "./priceReadiness";
import { priceReviewIsCurrent, priceReviewRevision } from "./priceReviewRevision";
import { buildRecipeSnapshot, parseRecipeSnapshot, type EstimateLineRecipeSnapshot } from "./recipeSnapshot";
import {
  buildStatedTotal,
  buildStatedTotalSourceKey,
  computeStatedTotalVariance,
  parseOwnerStatedClauseIndex,
} from "./statedTotal";
import { parseScopeItemsForStatedTotal } from "../ai-estimate-assist/scopeItems";
import {
  isManualDiscountEnabled,
  manualDiscountRefusal,
  manualStatedTotalVariance,
  normalizeManualMoney,
  resolveManualDiscount,
} from "./manualDiscount";
import {
  buildCrewPlanRecommendation,
  isCrewPlanEnabled,
  normalizeSavedCrewPlan,
  parseSavedCrewPlan,
  type CrewPlanRecommendation,
  type SavedCrewPlan,
} from "./crewPlan";
import { canTransitionEstimateStatus, legacyEstimateStatusMap, normalizeEstimateStatus } from "../../domain";
import { clampQueueLimit, decodeUpdatedAtCursor, encodeUpdatedAtCursor, buildUpdatedAtRange, QueuePage } from "../shared/pagination";
import { expandCanonicalStatusFilter } from "../shared/statusFilter";
import {
  AddLineItemInput,
  CreateEstimateInput,
  CreateStatedTotalInput,
  EstimateComparisonDTO,
  EstimateDTO,
  EstimateLeadContextDTO,
  EstimateLineItemDTO,
  EstimateLinePricingSnapshot,
  EstimateQueueFilters,
  EstimateQueueItemDTO,
  EstimateCostType,
  StatedTotalEstimateResult,
  StatedTotalLineResult,
  UpdateEstimateInput,
  UpdateLineItemInput,
  SetPricingModeInput,
  isEstimatePricingBasis,
} from "./types";

export interface EstimateEventRef {
  type: string;
  id: string;
}

/**
 * Units the org default labor rate (a per-hour rate, Settings > Pricing)
 * may price. A custom labor line measured in any other unit (SF, DAY, EA,
 * …) has no production-rate conversion for that rate, so the default must
 * not be applied to it — the line needs an explicit per-unit cost.
 * Kept to the spellings the repo itself uses ("HR" in the costbook and
 * estimate tests; "hour"/"hours" via the shared unit synonyms). "HRS" is
 * deliberately not included: it is not a repo spelling, and an unknown
 * unit fails closed to the explicit-cost path.
 */
export function isHourlyUnitOfMeasure(unitOfMeasure: string): boolean {
  return ["hr", "hour", "hours"].includes(unitOfMeasure.trim().toLowerCase());
}

/**
 * Lane B (Dec 26 job-add audit): estimate money/percent fields must be
 * finite and inside their column bounds before any write, for HTTP
 * and internal/Athena callers alike. Bounds: quantity/unitCost are
 * Decimal(12, 4) (quantity additionally capped at the repo's existing
 * 1,000,000 convention), percents Decimal(5, 2), line/stated totals
 * Decimal(14, 2). The controller schema mirrors these for HTTP.
 */
const MAX_QUANTITY = 1_000_000;
const MAX_UNIT_COST = 99_999_999.9999;
const MAX_PERCENT = 999.99;
const MAX_ESTIMATE_MONEY = 999_999_999_999.99;

function assertFiniteInRange(field: string, value: number | undefined, min: number, max: number, exclusiveMin = false): void {
  if (value === undefined) return;
  const belowMin = exclusiveMin ? value <= min : value < min;
  if (typeof value !== "number" || !Number.isFinite(value) || belowMin || value > max) {
    throw new ApiError(400, `${field} must be a finite number ${exclusiveMin ? "greater than" : "between"} ${min}${exclusiveMin ? "" : " and"} ${max}`);
  }
}

function assertLineMoney(quantity: number, unitCost: number): void {
  assertFiniteInRange("quantity", quantity, 0, MAX_QUANTITY, true);
  assertFiniteInRange("unitCost", unitCost, 0, MAX_UNIT_COST);
  if (round2(quantity * unitCost) > MAX_ESTIMATE_MONEY) {
    throw new ApiError(400, `lineCost must not exceed ${MAX_ESTIMATE_MONEY}`);
  }
}

/** A stored pricing default is usable only as a finite, non-negative number. */
function toValidPricingDefault(value: unknown): number | null {
  if (value == null) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

export class EstimateEngineService {
  private readonly costDatabase = new CostDatabaseService();
  private readonly assembliesDatabase = new AssembliesDatabaseService();

  async create(input: CreateEstimateInput): Promise<EstimateDTO & { athenaEvent?: EstimateEventRef }> {
    assertFiniteInRange("overheadPct", input.overheadPct, 0, MAX_PERCENT);
    const project = await prisma.project.findFirst({ where: { id: input.projectId, orgId: input.orgId } });
    if (!project) throw new ApiError(404, `Project ${input.projectId} not found`);

    if (input.orgId && typeof prisma.$queryRaw === "function") {
      await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        select id
        from projects
        where id = cast(${input.projectId} as uuid)
          and org_id = cast(${input.orgId} as uuid)
        for update
      `);
    }
    const priorVersions = await prisma.estimate.count({ where: { projectId: input.projectId } });
    // Owner decision (Billy, Dec 11, 2026, issue #1395): a new estimate
    // starts at 0% markup. The org's default markup from Settings > Pricing
    // is never seeded silently — the builder prompts the user to set markup
    // explicitly, offering the org default as a one-tap value, and the
    // pricing mode can be changed afterwards via setPricingMode. This
    // supersedes the Dec 9 walkthrough P2 seeding behavior.
    const row = await prisma.estimate.create({
      data: {
        orgId: input.orgId,
        projectId: input.projectId,
        version: priorVersions + 1,
        overheadPct: input.overheadPct ?? 0,
        profitPct: 0,
      },
    });
    const athenaEvent = await this.publishEstimateEvent(input.orgId, "EstimateStarted", row.id, `estimate:${row.id}:started:v1`, { projectId: row.projectId, version: row.version });
    return { ...toEstimateDTO(row), athenaEvent, leadContext: await this.leadContextForProject(project) };
  }

  /**
   * Lead -> Estimate handoff context for the create response: recorded
   * opportunity facts (budget/timeline/source/qualifiedAt), scope, and the
   * latest captured Site Visit. Context only — visit findings are never
   * converted into priced line items here.
   */
  private async leadContextForProject(project: {
    id: string;
    budgetAmount?: unknown;
    timeline?: string | null;
    source?: string | null;
    qualifiedAt?: Date | string | null;
    simpleScope?: string | null;
    jobType?: string | null;
    siteAddress?: string | null;
  }): Promise<EstimateLeadContextDTO> {
    let latestSiteVisit: EstimateLeadContextDTO["latestSiteVisit"] = null;
    if (typeof prisma.siteVisit?.findFirst === "function") {
      const visit = await prisma.siteVisit.findFirst({
        where: { projectId: project.id, OR: [{ capturedAt: { not: null } }, { confidenceScore: { not: null } }] },
        orderBy: { createdAt: "desc" },
      });
      if (visit) {
        latestSiteVisit = {
          id: visit.id,
          capturedAt: visit.capturedAt ? new Date(visit.capturedAt).toISOString() : null,
          notes: visit.notes ?? null,
          measurements:
            visit.measurementsJson && typeof visit.measurementsJson === "object" && !Array.isArray(visit.measurementsJson)
              ? (visit.measurementsJson as Record<string, unknown>)
              : null,
          missingInfo: Array.isArray(visit.missingInfoJson) ? visit.missingInfoJson.map(String) : [],
          aiQuestions: Array.isArray(visit.aiQuestionsJson) ? visit.aiQuestionsJson.map(String) : [],
          confidenceScore: visit.confidenceScore != null ? Number(visit.confidenceScore) : null,
        };
      }
    }
    return {
      budgetAmount: project.budgetAmount != null ? Number(project.budgetAmount) : null,
      timeline: project.timeline ?? null,
      source: project.source ?? null,
      qualifiedAt: project.qualifiedAt ? new Date(project.qualifiedAt).toISOString() : null,
      simpleScope: project.simpleScope ?? null,
      jobType: project.jobType ?? null,
      siteAddress: project.siteAddress ?? null,
      latestSiteVisit,
    };
  }

  /**
   * Stated-total estimate path (fix-list item 17, part 2; design §2–§4,
   * §8). Creates a draft estimate whose lines are the contractor's own
   * per-line hours/amounts, summed and verified against the contractor's
   * stated total — no catalog pricing is consulted, no rate is invented.
   *
   * Ordering is the safety property: the pure variance build runs BEFORE
   * any write, so a refused creation writes nothing (no empty draft, no
   * partial lines). The remaining writes run in one transaction, reusing
   * `addLineItemInTransaction` (custom lines: description +
   * unitOfMeasure + unitCost, `sourceKey` idempotency via
   * `@@unique([estimateId, sourceKey])`) and `recalculate`. No change to
   * line pricing, `recalculate`, or `finalize` semantics — `finalize`
   * gains only the §3 variance gate below. Draft only, like `create`.
   */
  async createStatedTotal(input: CreateStatedTotalInput): Promise<StatedTotalEstimateResult> {
    const operation = () => this.createStatedTotalInTransaction(input);
    if (typeof prisma.$transaction !== "function") return operation();
    return runInDatabaseTransaction(prisma, operation);
  }

  private async createStatedTotalInTransaction(input: CreateStatedTotalInput): Promise<StatedTotalEstimateResult> {
    assertFiniteInRange("statedTotal", input.statedTotal?.amount, 0, MAX_ESTIMATE_MONEY, true);
    if (!input.orgId) throw new ApiError(400, "Organization context is required for estimate mutations");
    if (input.statedTotal.currency !== "USD") {
      throw new ApiError(400, `Stated totals are USD only; received ${input.statedTotal.currency}`);
    }
    const project = await prisma.project.findFirst({ where: { id: input.projectId, orgId: input.orgId } });
    if (!project) throw new ApiError(404, `Project ${input.projectId} not found`);
    // Scope source precedence (§7): the stored Project.simpleScope first
    // when the contractor invokes from the project, pasted scope text
    // otherwise. Both feed the same parser; the scope text used is the
    // provenance for the lines (recorded on the creation event below).
    const scopeText = input.scopeText?.trim() || project.simpleScope?.trim() || null;
    if (!scopeText) {
      throw new ApiError(400, "No scope text was supplied or stored for this project, so the stated-total path cannot build lines. Add the scope to the project or paste it with the total.");
    }
    const clauses = parseScopeItemsForStatedTotal(scopeText);
    if (clauses.length === 0) {
      throw new ApiError(400, "The scope text parsed to no described items, so no stated-total lines can be built from it. Check the scope text and try again.");
    }
    // A supplied line must name a clause the parsed scope contains — a
    // typo'd clause index is a refusal, not a silently dropped line.
    // Clauses with no supplied line are left unpriced (the contractor's
    // confirmed lines are the estimate); the variance check below is
    // still the gate on the total. A line without its own description
    // takes the parsed clause's text.
    const resolvedLines = input.lines.map((line) => {
      const clause = clauses.find((candidate) => candidate.index === line.clauseIndex);
      if (!clause) {
        throw new ApiError(400, `Line ${line.clauseIndex} names a scope clause the parsed scope does not contain (the scope parsed to ${clauses.length} ${clauses.length === 1 ? "clause" : "clauses"}). Check the clause numbers and try again.`);
      }
      return { ...line, description: line.description?.trim() || clause.text };
    });
    // Variance check BEFORE any write (§3, §9): a refused creation
    // writes nothing — no empty draft, no partial lines.
    const built = buildStatedTotal({
      statedTotal: input.statedTotal.amount,
      lines: resolvedLines,
      plugLine: input.plugLine,
      includesMaterials: input.includesMaterials,
    });
    if (!built.ok) throw new ApiError(400, built.message);

    if (input.orgId && typeof prisma.$queryRaw === "function") {
      await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        select id
        from projects
        where id = cast(${input.projectId} as uuid)
          and org_id = cast(${input.orgId} as uuid)
        for update
      `);
    }
    const statedAt = input.statedAt ?? new Date().toISOString();
    const priorVersions = await prisma.estimate.count({ where: { projectId: input.projectId } });
    const row = await prisma.estimate.create({
      data: {
        orgId: input.orgId,
        projectId: input.projectId,
        version: priorVersions + 1,
        overheadPct: 0,
        pricingBasis: "stated-total",
        statedTotal: input.statedTotal.amount,
      },
    });
    for (const line of built.lines) {
      await this.addLineItemInTransaction({
        estimateId: row.id,
        orgId: input.orgId,
        description: line.description,
        quantity: line.quantity,
        unitOfMeasure: line.unitOfMeasure,
        unitCost: line.unitCost,
        costType: "labor",
        sourceKey: buildStatedTotalSourceKey(row.id, line.clauseIndex),
      });
    }
    const recalculated = await this.recalculate(row.id, input.orgId);
    const athenaEvent = await this.publishEstimateEvent(input.orgId, "EstimateStarted", row.id, `estimate:${row.id}:started:v1`, {
      projectId: row.projectId,
      version: row.version,
      pricingBasis: "stated-total",
      statedTotal: input.statedTotal.amount,
      statedBy: input.statedBy ?? null,
      statedAt,
      lineCount: built.lines.length,
      scopeText,
      plug: built.lines.filter((line) => line.plug !== undefined).map((line) => ({ clauseIndex: line.clauseIndex, ...line.plug })),
    });
    const detail = await this.getById(row.id, input.orgId);
    // The created rows carry the stored fields (incl. priceReadiness);
    // the built lines carry the clause index and the contractor-named
    // plug, which has no line column. Merge on sourceKey so the result
    // carries both.
    const lines: StatedTotalLineResult[] = detail.lineItems.map((line) => {
      const builtLine = built.lines.find((candidate) => buildStatedTotalSourceKey(row.id, candidate.clauseIndex) === line.sourceKey);
      return {
        clauseIndex: builtLine?.clauseIndex ?? parseOwnerStatedClauseIndex(line.sourceKey) ?? 0,
        description: line.description,
        quantity: line.quantity,
        unitOfMeasure: line.unitOfMeasure,
        unitCost: line.unitCost,
        lineCost: line.lineCost,
        costType: line.costType,
        sourceKey: line.sourceKey ?? "",
        ...(builtLine?.plug !== undefined ? { plug: builtLine.plug } : {}),
      };
    });
    return {
      estimate: recalculated,
      lines,
      statedTotal: { amount: input.statedTotal.amount, currency: "USD", statedBy: input.statedBy ?? null, statedAt },
      variance: built.variance,
      ...(athenaEvent ? { athenaEvent } : {}),
    };
  }

  private async publishEstimateEvent(orgId: string | undefined, type: string, estimateId: string, idempotencyKey: string, payload: unknown): Promise<EstimateEventRef | undefined> {
    if (!orgId) return undefined;
    try {
      const { event } = await getDefaultAthenaEventService().publish({
        orgId,
        type,
        version: "1.0.0",
        entity: { type: "estimate", id: estimateId },
        actor: { type: "system", id: null },
        payload,
        correlationId: randomUUID(),
        idempotencyKey,
      });
      return { type: event.type, id: event.id };
    } catch (error) {
      console.error(`[athena-events] failed to publish ${type} event`, error);
      return undefined;
    }
  }

  async getById(id: string, orgId?: string): Promise<EstimateDTO & { lineItems: EstimateLineItemDTO[] }> {
    const row = await prisma.estimate.findFirst({ where: { id, orgId }, include: { lineItems: { orderBy: { sortOrder: "asc" } } } });
    if (!row) throw new ApiError(404, `Estimate ${id} not found`);
    const lineItems = row.lineItems.map(toLineItemDTO);
    // Price readiness is a display-only signal: if its evidence lookup
    // fails, the detail read still succeeds and the lines carry no signal
    // rather than taking the whole estimate down with them.
    try {
      return { ...toEstimateDTO(row), lineItems: await attachLinePriceReadiness(lineItems, orgId, { pricingBasis: isEstimatePricingBasis(row.pricingBasis) ? row.pricingBasis : undefined }) };
    } catch (error) {
      console.error("[estimate-engine] price readiness lookup failed for estimate", id, error);
      return { ...toEstimateDTO(row), lineItems };
    }
  }

  async listByProject(projectId: string, orgId?: string): Promise<EstimateDTO[]> {
    const rows = await prisma.estimate.findMany({ where: { projectId, orgId }, orderBy: { version: "desc" } });
    return rows.map(toEstimateDTO);
  }

  /**
   * Organization-wide, newest-activity-first estimate queue. The canonical
   * Estimate model has no soft-delete/archive flag, so "not deleted" is
   * vacuously true for every row and no status is treated as an implicit
   * default-view exclusion — callers filter by `statuses` explicitly.
   */
  async listOrganizationQueue(filters: EstimateQueueFilters): Promise<QueuePage<EstimateQueueItemDTO>> {
    const limit = clampQueueLimit(filters.limit);
    const conditions: Prisma.EstimateWhereInput[] = [{ orgId: filters.orgId }];

    if (filters.statuses?.length) conditions.push({ status: { in: expandCanonicalStatusFilter(filters.statuses, legacyEstimateStatusMap) } });
    const updatedAtRange = buildUpdatedAtRange(filters);
    if (updatedAtRange) conditions.push({ updatedAt: updatedAtRange });

    // filterWhere excludes the cursor predicate so count() reflects the
    // exact total for the filter, not just rows remaining after the cursor
    // position — pageWhere adds the cursor on top of it for findMany only.
    const filterWhere: Prisma.EstimateWhereInput = { AND: conditions };
    let pageWhere = filterWhere;
    if (filters.cursor) {
      const cursor = decodeUpdatedAtCursor(filters.cursor);
      pageWhere = {
        AND: [
          ...conditions,
          { OR: [{ updatedAt: { lt: cursor.updatedAt } }, { AND: [{ updatedAt: cursor.updatedAt }, { id: { lt: cursor.id } }] }] },
        ],
      };
    }

    const [total, rows] = await Promise.all([
      prisma.estimate.count({ where: filterWhere }),
      prisma.estimate.findMany({
        where: pageWhere,
        // Explicit column list (#1093): a select-all read 500s the whole
        // queue when the database lags the code by an additive column
        // (here: the DES-10-F2 review-checklist columns). The queue item
        // consumes only these columns, mirroring the invoices queue's
        // explicit-column raw SQL.
        select: {
          id: true,
          projectId: true,
          version: true,
          status: true,
          totalPrice: true,
          createdAt: true,
          updatedAt: true,
          project: { select: { name: true, customer: { select: { name: true } } } },
        },
        orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
        take: limit,
      }),
    ]);

    const items = rows.map(toEstimateQueueItemDTO);
    const last = rows[rows.length - 1];
    const nextCursor = rows.length === limit && last ? encodeUpdatedAtCursor({ updatedAt: last.updatedAt, id: last.id }) : null;

    return { items, total, nextCursor };
  }

  /**
   * Internal Crew Plan (Billy, Jan 1 2027): deterministic helper
   * recommendation from the estimate's labor lines plus the
   * contractor-edited saved plan. Internal only, dark behind
   * ESTIMATE_CREW_PLAN_ENABLED — while dark both read and write
   * refuse, so merging enables nothing.
   */
  async getCrewPlan(
    estimateId: string,
    orgId?: string
  ): Promise<{ recommendation: CrewPlanRecommendation; saved: SavedCrewPlan | null }> {
    if (!isCrewPlanEnabled()) throw new ApiError(403, "Crew Plan is not enabled");
    const row = await prisma.estimate.findFirst({
      where: { id: estimateId, orgId },
      include: { lineItems: { orderBy: { sortOrder: "asc" } } },
    });
    if (!row) throw new ApiError(404, `Estimate ${estimateId} not found`);
    return {
      recommendation: buildCrewPlanRecommendation(
        row.lineItems.map((line) => ({
          description: line.description,
          section: line.section,
          costType: line.costType,
          quantity: Number(line.quantity),
          unitOfMeasure: line.unitOfMeasure,
        }))
      ),
      saved: parseSavedCrewPlan(row.crewPlanJson),
    };
  }

  async updateCrewPlan(
    estimateId: string,
    orgId: string | undefined,
    plan: unknown,
    guard?: { expectedSaved: SavedCrewPlan | null }
  ): Promise<{ saved: SavedCrewPlan | null }> {
    if (!isCrewPlanEnabled()) throw new ApiError(403, "Crew Plan is not enabled");
    const row = await prisma.estimate.findFirst({ where: { id: estimateId, orgId }, select: { id: true } });
    if (!row) throw new ApiError(404, `Estimate ${estimateId} not found`);
    if (plan === null) {
      await prisma.estimate.update({ where: { id: estimateId }, data: { crewPlanJson: Prisma.DbNull } });
      return { saved: null };
    }
    const saved = normalizeSavedCrewPlan(plan);
    if (!saved) throw new ApiError(400, "Crew plan is not usable: check helper count, helper days, and allocation hours");
    if (guard) {
      // Compare-and-swap for read-merge-write callers (Athena adjust):
      // the write lands only if the stored plan is still the one the
      // caller merged onto, so a concurrent adjustment is never
      // silently overwritten — the loser gets a 409 and retries.
      const result = await prisma.estimate.updateMany({
        where: {
          id: estimateId,
          orgId,
          crewPlanJson: {
            equals: guard.expectedSaved
              ? (guard.expectedSaved as unknown as Prisma.InputJsonValue)
              : Prisma.DbNull,
          },
        },
        data: { crewPlanJson: saved as unknown as Prisma.InputJsonValue },
      });
      if (result.count === 0) {
        throw new ApiError(409, "Crew plan changed concurrently; re-read it and retry the adjustment");
      }
      return { saved };
    }
    await prisma.estimate.update({
      where: { id: estimateId },
      data: { crewPlanJson: saved as unknown as Prisma.InputJsonValue },
    });
    return { saved };
  }

  async duplicateFromVersion(sourceEstimateId: string, orgId?: string): Promise<EstimateDTO & { lineItems: EstimateLineItemDTO[] }> {
    const source = await prisma.estimate.findFirst({
      where: { id: sourceEstimateId, orgId },
      include: { lineItems: { orderBy: { sortOrder: "asc" } } },
    });
    if (!source) throw new ApiError(404, `Estimate ${sourceEstimateId} not found`);

    if (orgId && typeof prisma.$queryRaw === "function") {
      await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        select id
        from projects
        where id = cast(${source.projectId} as uuid)
          and org_id = cast(${orgId} as uuid)
        for update
      `);
    }
    const priorVersions = await prisma.estimate.count({ where: { projectId: source.projectId } });
    const row = await prisma.estimate.create({
      data: {
        orgId: source.orgId,
        projectId: source.projectId,
        version: priorVersions + 1,
        status: "draft",
        overheadPct: source.overheadPct,
        profitPct: source.profitPct,
        targetMarginPct: source.targetMarginPct,
        subtotalCost: source.subtotalCost,
        totalPrice: source.totalPrice,
        taxPct: source.taxPct ?? 0,
        taxAmount: source.taxAmount ?? 0,
        // A duplicated stated-total estimate keeps its basis and its
        // stated-total anchor, so the finalize-time variance gate still
        // applies to the copy. Its lines are copied without sourceKeys
        // (as all duplicates are), so the copy's lines do not carry the
        // owner-stated readiness signal — the basis + anchor are what
        // the gates read, and the copy must complete the Review
        // checklist again like any duplicate.
        pricingBasis: isEstimatePricingBasis(source.pricingBasis) ? source.pricingBasis : "catalog",
        statedTotal: source.statedTotal ?? null,
        // Manual discount (Lane A) copies with the pricing it adjusts,
        // anchor included, so the duplicate foots to the same total.
        discountAmount: source.discountAmount ?? 0,
        // Internal Crew Plan copies with the estimate it plans.
        crewPlanJson: (source.crewPlanJson ?? undefined) as Prisma.InputJsonValue | undefined,
        manualStatedTotal: source.manualStatedTotal ?? null,
        // S081: the duplicate copies the pricing values, so the applied-
        // policy snapshot that describes them copies too.
        appliedPricingPolicyId: source.appliedPricingPolicyId ?? null,
        appliedPricingPolicyVersion: source.appliedPricingPolicyVersion ?? null,
        appliedPricingMode: source.appliedPricingMode ?? null,
        appliedMarkupPct: source.appliedMarkupPct ?? null,
        appliedTargetMarginPct: source.appliedTargetMarginPct ?? null,
        appliedOverheadPct: source.appliedOverheadPct ?? null,
        appliedPricingPolicyAt: source.appliedPricingPolicyAt ?? null,
        // DES-10-F2: review attestations are deliberately NOT copied —
        // a duplicated draft must complete the Review checklist again
        // before it can finalize.
        lineItems: {
          create: source.lineItems.map((lineItem) => ({
            costItemId: lineItem.costItemId,
            assemblyId: lineItem.assemblyId,
            description: lineItem.description,
            quantity: lineItem.quantity,
            unitOfMeasure: lineItem.unitOfMeasure,
            unitCost: lineItem.unitCost,
            lineCost: lineItem.lineCost,
            sortOrder: lineItem.sortOrder,
            section: lineItem.section ?? "General",
            costType: lineItem.costType ?? "other",
            taxable: lineItem.taxable ?? false,
            // #518: the recipe snapshot is historical provenance for the
            // copied unitCost — it copies verbatim, never re-derived.
            recipeSnapshotJson: (lineItem.recipeSnapshotJson ?? undefined) as Prisma.InputJsonValue | undefined,
            pricingSnapshotJson: (lineItem.pricingSnapshotJson ?? undefined) as Prisma.InputJsonValue | undefined,
          })),
        },
      },
    });

    return this.getById(row.id, orgId);
  }

  async addLineItem(input: AddLineItemInput): Promise<EstimateLineItemDTO> {
    if (typeof prisma.$transaction !== "function") {
      return this.addLineItemInTransaction(input);
    }
    return runInDatabaseTransaction(prisma, () => this.addLineItemInTransaction(input));
  }

  private async addLineItemInTransaction(input: AddLineItemInput): Promise<EstimateLineItemDTO> {
    assertFiniteInRange("quantity", input.quantity, 0, MAX_QUANTITY, true);
    assertFiniteInRange("unitCost", input.unitCost, 0, MAX_UNIT_COST);
    if (!input.orgId) throw new ApiError(400, "Organization context is required for estimate line-item mutations");
    await this.lockEstimateForMutation(input.estimateId, input.orgId);
    await this.assertDraft(input.estimateId, input.orgId);
    if (input.costItemId && input.assemblyId) {
      throw new ApiError(400, "Provide exactly one of costItemId or assemblyId, not both");
    }

    let unitOfMeasure: string = input.unitOfMeasure ?? "EA";
    let unitCost: number = input.unitCost ?? 0;
    let description = input.description ?? "";
    let costType: EstimateCostType = input.costType ?? "other";
    let recipeSnapshot: EstimateLineRecipeSnapshot | null = null;
    let pricingSnapshot: EstimateLinePricingSnapshot | null = null;

    if (input.costItemId) {
      const item = await prisma.costItem.findFirst({ where: { id: input.costItemId, orgId: input.orgId } });
      if (!item) throw new ApiError(404, `CostItem ${input.costItemId} not found`);
      const breakdown = await this.costDatabase.getUnitCost(input.costItemId, input.quantity, undefined, input.orgId);
      // DATA-1: unpriced is not $0. An item with no priced component
      // (including subcontractor-only — a subcontractor link carries no
      // rate) must never save as a $0 line; price it in the Costbook or
      // add a custom line with an explicit cost.
      if (!breakdown.priced) {
        throw new ApiError(400, `Cost item "${item.name}" is unpriced — it has no priced labor, material, or equipment component, so it cannot be added at $0. Add a priced component in the Costbook, or add a custom line with an explicit unit cost.`);
      }
      pricingSnapshot = {
        source: "costItem",
        priced: true,
        priceAsOf: breakdown.priceAsOf ?? null,
        priceFreshness: breakdown.priceFreshness ?? null,
        capturedAt: new Date().toISOString(),
      };
      unitOfMeasure = item.unitOfMeasure;
      unitCost = breakdown.totalUnitCost;
      description = description || item.name;
      costType = input.costType ?? inferCostType(item);
    } else {
      if (input.assemblyId) {
        // Serialize pricing + recipe-snapshot capture with assembly
        // mutations (#1732 late-bot P2): without this, a recipe
        // upgrade committing between getAssemblyUnitCost and the
        // snapshot component read leaves the line with the old unit
        // cost/version but the upgraded mappings — provenance that
        // never produced the saved price. The lock is held to
        // transaction commit (see lockAssemblyTreeForPricing).
        await this.lockAssemblyTreeForPricing(input.assemblyId, input.orgId);
        const assembly = await prisma.assembly.findFirst({ where: { id: input.assemblyId, orgId: input.orgId } });
        if (!assembly) throw new ApiError(404, `Assembly ${input.assemblyId} not found`);
        const result = await this.assembliesDatabase.getAssemblyUnitCost(input.assemblyId, undefined, new Set(), input.orgId);
        // DATA-1: an assembly with an unpriced leaf (or no components)
        // would save a partial price as if complete — refuse it.
        if (!result.priced) {
          throw new ApiError(400, `Assembly "${assembly.name}" is unpriced — ${result.componentCount === 0 ? "it has no components" : `${result.unpricedComponentCount} component(s) have no priced labor, material, or equipment`}, so it cannot be added at an incomplete price. Price the components in the Costbook, or add a custom line with an explicit unit cost.`);
        }
        pricingSnapshot = {
          source: "assembly",
          priced: true,
          priceAsOf: result.priceAsOf ?? null,
          priceFreshness: result.priceFreshness ?? null,
          capturedAt: new Date().toISOString(),
        };
        unitOfMeasure = assembly.unitOfMeasure;
        unitCost = result.unitCost;
        description = description || assembly.name;
        // #518: pin the recipe/version/mapping that produced this
        // unitCost. Org-scoped read of the direct components only;
        // child assemblies are named with their own recipe version.
        const snapshotItems = await prisma.assemblyItem.findMany({
          where: { assemblyId: assembly.id, assembly: { orgId: input.orgId } },
          orderBy: { sortOrder: "asc" },
          select: {
            recipeComponentKey: true,
            costItemId: true,
            childAssemblyId: true,
            quantityPerUnit: true,
            costItem: { select: { code: true, name: true, unitOfMeasure: true } },
            childAssembly: {
              select: { installedRecipeId: true, installedRecipeVersion: true, unitOfMeasure: true },
            },
          },
        });
        recipeSnapshot = buildRecipeSnapshot(assembly, snapshotItems);
      } else if (!description.trim() || !input.unitOfMeasure?.trim()) {
        throw new ApiError(400, "Custom estimate lines require description, unit of measure, and unit cost");
      } else if (input.unitCost == null) {
        // Walkthrough P2 (Dec 9, 2026): a custom labor line without an
        // explicit rate uses the org's default labor rate from Settings >
        // Pricing. The resolved rate is stored on the line itself, so it
        // stays individually editable afterwards — the default is a
        // starting point, not a lock. Non-labor lines still require an
        // explicit unit cost; there is no org default for them.
        //
        // The default is a per-hour rate, so it only applies to hourly
        // units. A labor line measured in SF, DAY, EA, or any other unit
        // needs an explicit per-unit cost — applying $40/hr as $40/SF
        // would silently invent a price with no production-rate basis.
        if (costType !== "labor") {
          throw new ApiError(400, "Custom estimate lines require description, unit of measure, and unit cost");
        }
        if (!isHourlyUnitOfMeasure(unitOfMeasure)) {
          throw new ApiError(400, "Custom labor lines with a non-hourly unit require an explicit unit cost; the default labor rate in Settings > Pricing is per hour");
        }
        const defaults = await this.getOrganizationPricingDefaults(input.orgId);
        if (defaults.defaultLaborRate == null) {
          throw new ApiError(400, "Custom labor lines require a unit cost or a valid default labor rate in Settings > Pricing");
        }
        unitCost = defaults.defaultLaborRate;
      }
    }

    // Catalog/assembly/default-resolved rates are money too: bound the
    // resolved unit cost and the resulting line total before writing.
    assertLineMoney(input.quantity, unitCost);
    const lineCost = round2(unitCost * input.quantity);
    const maxSortOrder = await prisma.estimateLineItem.aggregate({
      where: { estimateId: input.estimateId },
      _max: { sortOrder: true },
    });

    const data = {
      estimateId: input.estimateId,
      costItemId: input.costItemId,
      assemblyId: input.assemblyId,
      description,
      quantity: input.quantity,
      unitOfMeasure,
      unitCost,
      lineCost,
      sortOrder: (maxSortOrder._max.sortOrder ?? 0) + 1,
      section: input.section?.trim() || "General",
      costType,
      taxable: input.taxable ?? false,
      sourceKey: input.sourceKey,
      recipeSnapshotJson: (recipeSnapshot ?? undefined) as Prisma.InputJsonValue | undefined,
      pricingSnapshotJson: (pricingSnapshot ?? undefined) as Prisma.InputJsonValue | undefined,
    };

    if (input.sourceKey) {
      const created = await prisma.estimateLineItem.createMany({
        data,
        skipDuplicates: true,
      });
      const row = await prisma.estimateLineItem.findFirst({
        where: { estimateId: input.estimateId, sourceKey: input.sourceKey },
      });
      if (!row) throw new ApiError(409, "Estimate line item could not be reconciled after idempotent insert");

      if (created.count > 0) {
        await this.recalculate(input.estimateId, input.orgId);
      }
      return toLineItemDTO(row);
    }

    const row = await prisma.estimateLineItem.create({
      data: {
        ...data,
        sourceKey: undefined,
      },
    });

    await this.recalculate(input.estimateId, input.orgId);
    return toLineItemDTO(row);
  }

  async addLineItemAndRecalculate(input: AddLineItemInput): Promise<{ lineItem: EstimateLineItemDTO; estimate: EstimateDTO }> {
    return runInDatabaseTransaction(prisma, async () => {
      const lineItem = await this.addLineItem(input);
      const { lineItems: _lineItems, ...estimate } = await this.getById(input.estimateId, input.orgId);
      return { lineItem, estimate };
    });
  }

  async removeLineItem(lineItemId: string, orgId?: string, estimateId?: string): Promise<{ estimateId: string }> {
    const operation = () => this.removeLineItemInTransaction(lineItemId, orgId, estimateId);
    if (typeof prisma.$transaction !== "function") return operation();
    return runInDatabaseTransaction(prisma, operation);
  }

  private async removeLineItemInTransaction(lineItemId: string, orgId?: string, estimateId?: string): Promise<{ estimateId: string }> {
    const lineItem = await prisma.estimateLineItem.findUnique({ where: { id: lineItemId }, include: { estimate: true } });
    if (!lineItem) throw new ApiError(404, `EstimateLineItem ${lineItemId} not found`);
    if (orgId && lineItem.estimate.orgId !== orgId) throw new ApiError(404, `EstimateLineItem ${lineItemId} not found`);
    if (estimateId && lineItem.estimateId !== estimateId) throw new ApiError(404, `EstimateLineItem ${lineItemId} not found`);
    await this.lockEstimateForMutation(lineItem.estimateId, orgId);
    await this.assertDraft(lineItem.estimateId, orgId);
    await prisma.estimateLineItem.delete({ where: { id: lineItemId } });
    await this.recalculate(lineItem.estimateId, orgId);
    return { estimateId: lineItem.estimateId };
  }

  async updateLineItem(input: UpdateLineItemInput): Promise<EstimateLineItemDTO> {
    const operation = () => this.updateLineItemInTransaction(input);
    if (typeof prisma.$transaction !== "function") return operation();
    return runInDatabaseTransaction(prisma, operation);
  }

  private async updateLineItemInTransaction(input: UpdateLineItemInput): Promise<EstimateLineItemDTO> {
    const lineItem = await prisma.estimateLineItem.findUnique({ where: { id: input.lineItemId }, include: { estimate: true } });
    if (!lineItem) throw new ApiError(404, `EstimateLineItem ${input.lineItemId} not found`);
    if (lineItem.estimate.orgId !== input.orgId) throw new ApiError(404, `EstimateLineItem ${input.lineItemId} not found`);
    if (lineItem.estimateId !== input.estimateId) throw new ApiError(404, `EstimateLineItem ${input.lineItemId} not found`);
    await this.lockEstimateForMutation(lineItem.estimateId, input.orgId);
    await this.assertDraft(lineItem.estimateId, input.orgId);

    const quantity = input.quantity ?? Number(lineItem.quantity);
    const unitCost = input.unitCost ?? Number(lineItem.unitCost);
    assertLineMoney(quantity, unitCost);
    const row = await prisma.estimateLineItem.update({
      where: { id: input.lineItemId },
      data: {
        description: input.description?.trim() || undefined,
        section: input.section?.trim() || undefined,
        costType: input.costType,
        unitOfMeasure: input.unitOfMeasure?.trim() || undefined,
        quantity,
        unitCost,
        lineCost: round2(quantity * unitCost),
        taxable: input.taxable,
      },
    });
    await this.recalculate(lineItem.estimateId, input.orgId);
    return toLineItemDTO(row);
  }

  async updateEstimate(input: UpdateEstimateInput): Promise<EstimateDTO> {
    const operation = () => this.updateEstimateInTransaction(input);
    if (typeof prisma.$transaction !== "function") return operation();
    return runInDatabaseTransaction(prisma, operation);
  }

  private async updateEstimateInTransaction(input: UpdateEstimateInput): Promise<EstimateDTO> {
    assertFiniteInRange("overheadPct", input.overheadPct, 0, MAX_PERCENT);
    assertFiniteInRange("taxPct", input.taxPct, 0, 100);
    await this.lockEstimateForMutation(input.estimateId, input.orgId);
    // Review-only PATCHes are allowed on finalized estimates: legacy
    // ready estimates carry an unbound price-review attestation
    // (revision NULL) and must have a re-review path that binds the
    // current priced lines without reopening pricing edits.
    const reviewOnly =
      (input.exclusionsReviewed !== undefined || input.priceSourcesReviewed !== undefined) &&
      input.overheadPct === undefined && input.taxPct === undefined &&
      input.discountAmount === undefined && input.manualStatedTotal === undefined;
    if (!reviewOnly) await this.assertDraft(input.estimateId, input.orgId);
    await this.assertStatedTotalPricingEdit(input.estimateId, input.orgId, [
      { label: "overhead", next: input.overheadPct, currentField: "overheadPct" },
      { label: "tax", next: input.taxPct, currentField: "taxPct" },
    ]);
    const data: Prisma.EstimateUncheckedUpdateInput = {
      overheadPct: input.overheadPct,
      taxPct: input.taxPct,
    };
    // S081: a manual overhead edit means the estimate is no longer
    // priced under the applied policy snapshot; clear it so provenance
    // never describes pricing that is no longer on the estimate. The
    // builder's overhead/tax save always sends both fields, so only an
    // overhead value that actually changes clears the snapshot — a
    // tax-only save resending the same overhead keeps provenance.
    if (input.overheadPct !== undefined) {
      const current = await prisma.estimate.findFirst({
        where: { id: input.estimateId, orgId: input.orgId },
        select: { overheadPct: true },
      });
      const overheadUnchanged =
        current !== null && round2(Number(current.overheadPct)) === round2(input.overheadPct);
      if (!overheadUnchanged) {
        data.appliedPricingPolicyId = null;
        data.appliedPricingPolicyVersion = null;
        data.appliedPricingMode = null;
        data.appliedMarkupPct = null;
        data.appliedTargetMarginPct = null;
        data.appliedOverheadPct = null;
        data.appliedPricingPolicyAt = null;
      }
    }
    // Manual discount / stated total (Lane A). Distinct from the
    // Athena stated-total path: the contractor enters a discount or
    // a desired pre-tax total in the builder; lines/hours are
    // untouched. Setting money is dark behind
    // ESTIMATE_MANUAL_DISCOUNT_ENABLED; clearing always works so a
    // stored discount can always be removed. Refused on Athena
    // stated-total estimates, whose lines must sum to the stated
    // total (§3/§12) — a discount would break that invisibly.
    if (input.discountAmount !== undefined || input.manualStatedTotal !== undefined) {
      const current = await prisma.estimate.findFirst({
        where: { id: input.estimateId, orgId: input.orgId },
        include: { lineItems: true },
      });
      if (!current) throw new ApiError(404, `Estimate ${input.estimateId} not found`);
      const clearing =
        (input.discountAmount === 0 || input.discountAmount === null) &&
        (input.manualStatedTotal === undefined || input.manualStatedTotal === null);
      const anchorOnlyClear =
        input.discountAmount === undefined && input.manualStatedTotal === null;
      if (!clearing && !anchorOnlyClear) {
        if (!isManualDiscountEnabled()) {
          throw new ApiError(403, "Manual discount is not enabled for this environment (ESTIMATE_MANUAL_DISCOUNT_ENABLED).");
        }
        if (current.pricingBasis === "stated-total") {
          throw new ApiError(
            409,
            "This is a contractor-stated-total estimate: its lines must sum to the stated total, so a manual discount cannot be applied. Adjust the lines or the stated total instead."
          );
        }
        // Gross pre-tax sell price under the pricing this same PATCH
        // leaves in place (a simultaneous overhead edit counts).
        const jobCost = current.lineItems.reduce((sum, li) => sum + Number(li.lineCost), 0);
        const totalCost = applyOverhead(jobCost, 0, input.overheadPct ?? Number(current.overheadPct));
        const grossPreTaxTotalPrice =
          current.targetMarginPct != null
            ? sellPrice({ totalCost, mode: "targetMargin", targetMarginPct: Number(current.targetMarginPct) })
            : sellPrice({ totalCost, mode: "markup", markupPct: Number(current.profitPct) });
        const resolved = resolveManualDiscount({
          grossPreTaxTotalPrice,
          discountAmount: input.discountAmount,
          manualStatedTotal: input.manualStatedTotal,
        });
        if (!resolved.ok) throw new ApiError(400, resolved.message);
        data.discountAmount = resolved.discountAmount;
        data.manualStatedTotal = resolved.manualStatedTotal;
      } else if (anchorOnlyClear) {
        data.manualStatedTotal = null;
      } else {
        // Clearing: validate the literal 0/null the caller sent so a
        // NaN/Infinity can never ride the clear path either.
        if (input.discountAmount != null && normalizeManualMoney(input.discountAmount) === null) {
          throw new ApiError(400, "The discount must be a finite amount of $0 or more.");
        }
        data.discountAmount = 0;
        data.manualStatedTotal = null;
      }
    }
    // DES-10-F2: a review flag records the review time; clearing the
    // flag clears the attestation. Undefined leaves the stored value
    // untouched so pricing-only PATCHes never disturb the checklist.
    if (input.exclusionsReviewed !== undefined) {
      data.exclusionsReviewedAt = input.exclusionsReviewed ? new Date() : null;
    }
    if (input.priceSourcesReviewed !== undefined) {
      if (input.priceSourcesReviewed) {
        // Bind the attestation to the exact priced lines reviewed.
        const current = await prisma.estimate.findFirst({
          where: { id: input.estimateId, orgId: input.orgId },
          include: { lineItems: true },
        });
        if (!current) throw new ApiError(404, `Estimate ${input.estimateId} not found`);
        data.priceSourcesReviewedAt = new Date();
        data.priceSourcesReviewedRevision = priceReviewRevision(current.lineItems.map((li) => ({
          id: li.id, description: li.description, quantity: Number(li.quantity),
          unitOfMeasure: li.unitOfMeasure, unitCost: Number(li.unitCost), lineCost: Number(li.lineCost),
          costItemId: li.costItemId, assemblyId: li.assemblyId, sourceKey: li.sourceKey,
          costType: li.costType, sortOrder: li.sortOrder,
        })));
      } else {
        data.priceSourcesReviewedAt = null;
        data.priceSourcesReviewedRevision = null;
      }
    }
    await prisma.estimate.update({
      where: { id: input.estimateId },
      data,
    });
    return this.recalculate(input.estimateId, input.orgId);
  }

  async setPricingMode(input: SetPricingModeInput): Promise<EstimateDTO> {
    const operation = () => this.setPricingModeInTransaction(input);
    if (typeof prisma.$transaction !== "function") return operation();
    return runInDatabaseTransaction(prisma, operation);
  }

  private async setPricingModeInTransaction(input: SetPricingModeInput): Promise<EstimateDTO> {
    assertFiniteInRange("markupPct", input.markupPct, 0, MAX_PERCENT);
    assertFiniteInRange("targetMarginPct", input.targetMarginPct, 0, 99.99);
    await this.lockEstimateForMutation(input.estimateId, input.orgId);
    await this.assertDraft(input.estimateId, input.orgId);
    await this.assertStatedTotalPricingEdit(input.estimateId, input.orgId, [
      {
        label: "markup",
        next: input.mode === "markup" ? input.markupPct ?? 0 : 0,
        currentField: "profitPct",
      },
      {
        label: "target margin",
        next: input.mode === "targetMargin" ? input.targetMarginPct ?? 0 : 0,
        currentField: "targetMarginPct",
      },
    ]);
    await prisma.estimate.update({
      where: { id: input.estimateId },
      data: {
        profitPct: input.mode === "markup" ? input.markupPct ?? 0 : 0,
        targetMarginPct: input.mode === "targetMargin" ? input.targetMarginPct : null,
        // S081: explicit manual pricing records no policy. Applying the
        // policy suggestion goes through PricingPolicyService, which
        // snapshots the applied version instead.
        appliedPricingPolicyId: null,
        appliedPricingPolicyVersion: null,
        appliedPricingMode: null,
        appliedMarkupPct: null,
        appliedTargetMarginPct: null,
        appliedOverheadPct: null,
        appliedPricingPolicyAt: null,
      },
    });
    return this.recalculate(input.estimateId, input.orgId);
  }

  async recalculate(estimateId: string, orgId?: string): Promise<EstimateDTO> {
    const estimate = await prisma.estimate.findFirst({ where: { id: estimateId, orgId }, include: { lineItems: true } });
    if (!estimate) throw new ApiError(404, `Estimate ${estimateId} not found`);

    const jobCost = estimate.lineItems.reduce((sum, li) => sum + Number(li.lineCost), 0);
    const totalCost = applyOverhead(jobCost, 0, Number(estimate.overheadPct));

    const grossPreTaxTotalPrice =
      estimate.targetMarginPct != null
        ? sellPrice({ totalCost, mode: "targetMargin", targetMarginPct: Number(estimate.targetMarginPct) })
        : sellPrice({ totalCost, mode: "markup", markupPct: Number(estimate.profitPct) });
    // Manual discount (Lane A): fixed dollars off the pre-tax sell
    // price; tax below allocates on the discounted price. A stored
    // discount always applies (even while the entry flag is dark) so
    // totals keep footing; an edit that would push it past the new
    // gross sell price is refused here — inside the caller's
    // transaction, so the edit rolls back — never clamped silently.
    const discountAmount = round2(Number(estimate.discountAmount ?? 0));
    const discountRefusal = manualDiscountRefusal(discountAmount, grossPreTaxTotalPrice);
    if (discountRefusal) throw new ApiError(409, discountRefusal);
    const preTaxTotalPrice = round2(grossPreTaxTotalPrice - discountAmount);
    const taxableCost = estimate.lineItems.reduce((sum, li) => sum + (li.taxable ? Number(li.lineCost) : 0), 0);
    const taxAmount = estimateTaxAmount({ preTaxTotalPrice, jobCost, taxableJobCost: taxableCost, taxPct: Number(estimate.taxPct ?? 0) });
    const totalPrice = round2(preTaxTotalPrice + taxAmount);

    // A priced-line edit after review makes the attestation stale:
    // clear it here (every line mutation recalculates) so finalize,
    // send, and the builder checklist all see the review as owed.
    // Legacy attestations without a bound revision are left for the
    // send gate to refuse (re-review binds them); bound ones clear here.
    const reviewStale = estimate.priceSourcesReviewedAt != null &&
      (estimate as { priceSourcesReviewedRevision?: string | null }).priceSourcesReviewedRevision != null &&
      !priceReviewIsCurrent(
      estimate.priceSourcesReviewedAt,
      (estimate as { priceSourcesReviewedRevision?: string | null }).priceSourcesReviewedRevision,
      estimate.lineItems.map((li) => ({
        id: li.id, description: li.description, quantity: Number(li.quantity),
        unitOfMeasure: li.unitOfMeasure, unitCost: Number(li.unitCost), lineCost: Number(li.lineCost),
        costItemId: li.costItemId, assemblyId: li.assemblyId, sourceKey: li.sourceKey,
        costType: li.costType, sortOrder: li.sortOrder,
      })),
    );
    const row = await prisma.estimate.update({
      where: { id: estimateId },
      data: {
        subtotalCost: round2(jobCost), totalPrice, taxAmount,
        ...(reviewStale ? { priceSourcesReviewedAt: null, priceSourcesReviewedRevision: null } : {}),
      },
    });
    return toEstimateDTO(row);
  }

  async finalize(estimateId: string, orgId?: string): Promise<EstimateDTO & { athenaEvent?: EstimateEventRef }> {
    const operation = () => this.finalizeInTransaction(estimateId, orgId);
    if (typeof prisma.$transaction !== "function") return operation();
    return runInDatabaseTransaction(prisma, operation);
  }

  private async finalizeInTransaction(estimateId: string, orgId?: string): Promise<EstimateDTO & { athenaEvent?: EstimateEventRef }> {
    await this.lockEstimateForMutation(estimateId, orgId);
    await this.recalculate(estimateId, orgId);
    const estimate = await prisma.estimate.findFirst({
      where: { id: estimateId, orgId },
      include: { lineItems: true },
    });
    if (!estimate) throw new ApiError(404, `Estimate ${estimateId} not found`);
    const currentStatus = normalizeEstimateStatus(estimate.status);
    if (!canTransitionEstimateStatus(currentStatus, "ready")) {
      throw new ApiError(409, `Estimate ${estimateId} cannot transition from ${currentStatus} to ready`);
    }
    // DES-10-F2: the Review readiness checklist gates finalization.
    // The client disables the Finalize action, but the transition
    // itself enforces the attestation preconditions so a direct API
    // call cannot finalize an unreviewed estimate. There is
    // deliberately NO line-count gate: decision 22-B (Billy's word
    // 2026-11-23) allows finalizing a $0 estimate.
    const unreviewed: string[] = [];
    if (!estimate.exclusionsReviewedAt) unreviewed.push("exclusions");
    if (!priceReviewIsCurrent(
      estimate.priceSourcesReviewedAt,
      (estimate as { priceSourcesReviewedRevision?: string | null }).priceSourcesReviewedRevision,
      estimate.lineItems.map((li) => ({
        id: li.id, description: li.description, quantity: Number(li.quantity),
        unitOfMeasure: li.unitOfMeasure, unitCost: Number(li.unitCost), lineCost: Number(li.lineCost),
        costItemId: li.costItemId, assemblyId: li.assemblyId, sourceKey: li.sourceKey,
        costType: li.costType, sortOrder: li.sortOrder,
      })),
    )) unreviewed.push("price sources");
    if (unreviewed.length > 0) {
      throw new ApiError(
        409,
        `Estimate ${estimateId} cannot be finalized until ${unreviewed.join(" and ")} ${unreviewed.length > 1 ? "have" : "has"} been reviewed`
      );
    }
    // Stated-total path (§3): the variance check is an additional
    // pre-finalize gate. The creation-time check guarantees the lines
    // summed to the stated total when the draft was created, but
    // post-creation line edits can drift the sum — finalize catches
    // that drift here, against the stored stated total, before the
    // draft can become customer-sendable.
    if (estimate.pricingBasis === "stated-total" && estimate.statedTotal != null) {
      const variance = computeStatedTotalVariance(Number(estimate.statedTotal), Number(estimate.subtotalCost));
      if (variance !== 0) {
        throw new ApiError(
          409,
          `Estimate ${estimateId} is a contractor-stated-total estimate, but its lines sum to $${Number(estimate.subtotalCost).toFixed(2)} against a stated total of $${Number(estimate.statedTotal).toFixed(2)} (variance $${variance.toFixed(2)}). Adjust the lines or correct the stated total before finalizing.`
        );
      }
    }
    // A stated-total draft whose lines reconcile can still carry a
    // markup/overhead/tax layer added before the pricing-edit guard
    // existed (or by a path that bypassed it): totalPrice then exceeds
    // the contractor-stated total while every label says owner-stated,
    // and proposal create prices from totalPrice. Refuse finalize
    // until those layers are zeroed (zeroing is always allowed by
    // assertStatedTotalPricingEdit, so the repair path stays open).
    // This only strengthens the variance refusal above; it never
    // replaces or weakens it.
    if (estimate.pricingBasis === "stated-total") {
      const layers: string[] = [];
      if (Number(estimate.profitPct ?? 0) !== 0) layers.push(`markup ${Number(estimate.profitPct)}%`);
      if (estimate.targetMarginPct != null && Number(estimate.targetMarginPct) !== 0) layers.push(`target margin ${Number(estimate.targetMarginPct)}%`);
      if (Number(estimate.overheadPct ?? 0) !== 0) layers.push(`overhead ${Number(estimate.overheadPct)}%`);
      if (Number(estimate.taxPct ?? 0) !== 0) layers.push(`tax ${Number(estimate.taxPct)}%`);
      if (layers.length > 0) {
        throw new ApiError(
          409,
          `Estimate ${estimateId} is a contractor-stated-total estimate but carries ${layers.join(", ")} on top of the stated total. Set markup, overhead, and tax to 0 in the Price step (or duplicate it as a catalog estimate) before finalizing.`
        );
      }
    }
    const row = await prisma.estimate.update({ where: { id: estimateId }, data: { status: "ready" } });
    await prisma.proposal.updateMany({
      where: { estimateId: row.id, finalPrice: null, priceLow: null, priceHigh: null },
      data: { finalPrice: row.totalPrice },
    });
    const dto = toEstimateDTO(row);
    const athenaEvent = await this.publishEstimateEvent(orgId, "EstimateCompleted", row.id, `estimate:${row.id}:completed:v1`, { projectId: row.projectId, totalPrice: dto.totalPrice });
    return { ...dto, athenaEvent };
  }

  /**
   * Org pricing defaults from Settings > Pricing (Organization columns
   * default_labor_rate / default_markup_percent, written by the settings
   * service). Read-only; returns nulls when the org has not configured
   * them. The region default lives only in the settings JSON snapshot and
   * has no line-level consumer, so it is intentionally not resolved here.
   *
   * A stored value that is not a finite, non-negative number is treated
   * as unset, never applied: the settings save path rejects negatives,
   * but a legacy row could still hold one, and a negative rate or markup
   * must never flow into estimate pricing. Callers already handle null
   * as "no default configured".
   */
  private async getOrganizationPricingDefaults(orgId: string): Promise<{ defaultLaborRate: number | null; defaultMarkupPercent: number | null }> {
    const org = await prisma.organization.findUnique({
      where: { id: orgId },
      select: { defaultLaborRate: true, defaultMarkupPercent: true },
    });
    return {
      defaultLaborRate: toValidPricingDefault(org?.defaultLaborRate),
      defaultMarkupPercent: toValidPricingDefault(org?.defaultMarkupPercent),
    };
  }

  /**
   * Lock an assembly and its child-assembly tree for the rest of the
   * transaction so pricing and recipe-snapshot capture read one
   * state (#1732 late-bot P2). The assembly row is locked FOR UPDATE:
   * that serializes against confirmRecipeUpgrade (which locks the
   * assembly FOR UPDATE, then its items), assembly updates (recipe
   * version / overrides / unit), and component inserts (an
   * assembly_items insert takes FOR KEY SHARE on the parent, which
   * conflicts with FOR UPDATE). Existing component rows are locked
   * FOR SHARE so a component delete cannot commit mid-capture.
   * Children are locked the same way, parent before child: a
   * concurrent upgrade of a child holds only that child's locks and
   * completes without needing the parent, and assembly cycles are
   * rejected at write time, so this ordering cannot deadlock
   * against the known mutation paths. A missing/foreign assembly
   * locks nothing — the caller's org-scoped read 404s as before.
   */
  private async lockAssemblyTreeForPricing(
    assemblyId: string,
    orgId: string,
    visited: Set<string> = new Set(),
  ): Promise<void> {
    if (visited.has(assemblyId) || typeof prisma.$queryRaw !== "function") return;
    visited.add(assemblyId);
    const locked = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT id
      FROM assemblies
      WHERE id = CAST(${assemblyId} AS uuid) AND org_id = CAST(${orgId} AS uuid)
      FOR UPDATE
    `);
    if (!locked.length) return;
    await prisma.$queryRaw(Prisma.sql`
      SELECT id
      FROM assembly_items
      WHERE assembly_id = CAST(${assemblyId} AS uuid)
      ORDER BY id
      FOR SHARE
    `);
    const children = await prisma.assemblyItem.findMany({
      where: { assemblyId, assembly: { orgId }, childAssemblyId: { not: null } },
      select: { childAssemblyId: true },
    });
    for (const child of children) {
      if (child.childAssemblyId) {
        await this.lockAssemblyTreeForPricing(child.childAssemblyId, orgId, visited);
      }
    }
  }

  private async lockEstimateForMutation(estimateId: string, orgId?: string): Promise<void> {
    if (!orgId || typeof prisma.$queryRaw !== "function") return;
    await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT id
      FROM estimates
      WHERE id = CAST(${estimateId} AS uuid) AND org_id = CAST(${orgId} AS uuid)
      FOR UPDATE
    `);
  }

  /**
   * Stated-total manual Price edits (audit Dec 27, estimates §5.1,
   * beyond #1627's prompt suppression): markup / target margin /
   * overhead / tax layered onto a contractor-stated-total draft makes
   * totalPrice exceed the stated total while the finalize variance
   * gate (lines vs stated) still passes, so the customer would be
   * priced above the contractor's stated number. Refuse any edit that
   * introduces a NEW nonzero layer. Zeroing a layer, resending the
   * current value unchanged (the builder always sends overhead+tax
   * together), and checklist-only updates stay allowed so a draft
   * polluted before this guard can always be repaired.
   */
  private async assertStatedTotalPricingEdit(
    estimateId: string,
    orgId: string | undefined,
    edits: Array<{ label: string; next: number | undefined; currentField: "overheadPct" | "taxPct" | "profitPct" | "targetMarginPct" }>,
  ): Promise<void> {
    if (edits.every((edit) => edit.next === undefined || edit.next === 0)) return;
    const current = await prisma.estimate.findFirst({
      where: { id: estimateId, orgId },
      select: { pricingBasis: true, overheadPct: true, taxPct: true, profitPct: true, targetMarginPct: true },
    });
    if (!current || current.pricingBasis !== "stated-total") return;
    for (const edit of edits) {
      if (edit.next === undefined || edit.next === 0) continue;
      const currentValue = current[edit.currentField] == null ? 0 : Number(current[edit.currentField]);
      if (round2(edit.next) === round2(currentValue)) continue;
      throw new ApiError(
        409,
        `Estimate ${estimateId} is a contractor-stated-total estimate: ${edit.label} cannot be layered on top of the stated total. Adjust the lines to the stated total, or duplicate it as a catalog estimate to price with ${edit.label}.`
      );
    }
  }

  private async assertDraft(estimateId: string, orgId?: string): Promise<void> {
    const estimate = await prisma.estimate.findFirst({ where: { id: estimateId, orgId } });
    if (!estimate) throw new ApiError(404, `Estimate ${estimateId} not found`);
    if (normalizeEstimateStatus(estimate.status) !== "draft") {
      throw new ApiError(409, `Estimate ${estimateId} is not in draft status and can no longer be modified`);
    }
  }

  async compareEstimates(baseEstimateId: string, candidateEstimateId: string, orgId?: string): Promise<EstimateComparisonDTO> {
    const [base, candidate] = await Promise.all([this.getById(baseEstimateId, orgId), this.getById(candidateEstimateId, orgId)]);
    const marginPct = (estimate: EstimateDTO): number => {
      return estimate.preTaxTotalPrice > 0 ? round2(((estimate.preTaxTotalPrice - estimate.costAfterOverhead) / estimate.preTaxTotalPrice) * 100) : 0;
    };

    return {
      base: { id: base.id, version: base.version, subtotalCost: base.subtotalCost, totalPrice: base.totalPrice, marginPct: marginPct(base), lineItemCount: base.lineItems.length },
      candidate: { id: candidate.id, version: candidate.version, subtotalCost: candidate.subtotalCost, totalPrice: candidate.totalPrice, marginPct: marginPct(candidate), lineItemCount: candidate.lineItems.length },
      delta: {
        subtotalCost: round2(candidate.subtotalCost - base.subtotalCost),
        totalPrice: round2(candidate.totalPrice - base.totalPrice),
        marginPct: round2(marginPct(candidate) - marginPct(base)),
        lineItemCount: candidate.lineItems.length - base.lineItems.length,
      },
    };
  }
}

export function toEstimateDTO(row: {
  id: string;
  orgId: string | null;
  projectId: string;
  version: number;
  status: string;
  overheadPct: unknown;
  profitPct: unknown;
  targetMarginPct: unknown;
  subtotalCost: unknown;
  totalPrice: unknown;
  taxPct?: unknown;
  taxAmount?: unknown;
  exclusionsReviewedAt?: Date | string | null;
  priceSourcesReviewedAt?: Date | string | null;
  pricingBasis?: unknown;
  statedTotal?: unknown;
  discountAmount?: unknown;
  manualStatedTotal?: unknown;
  appliedPricingPolicyId?: string | null;
  appliedPricingPolicyVersion?: number | null;
  appliedPricingMode?: string | null;
  appliedMarkupPct?: unknown;
  appliedTargetMarginPct?: unknown;
  appliedOverheadPct?: unknown;
  appliedPricingPolicyAt?: Date | string | null;
}): EstimateDTO {
  const subtotalCost = Number(row.subtotalCost);
  const costAfterOverhead = applyOverhead(subtotalCost, 0, Number(row.overheadPct ?? 0));
  const taxAmount = Number(row.taxAmount ?? 0);
  const totalPrice = Number(row.totalPrice);
  return {
    id: row.id,
    orgId: row.orgId,
    projectId: row.projectId,
    version: row.version,
    status: normalizeEstimateStatus(row.status),
    overheadPct: Number(row.overheadPct ?? 0),
    profitPct: Number(row.profitPct ?? 0),
    targetMarginPct: row.targetMarginPct != null ? Number(row.targetMarginPct) : null,
    subtotalCost,
    totalPrice,
    taxPct: Number(row.taxPct ?? 0),
    taxAmount,
    costAfterOverhead,
    preTaxTotalPrice: round2(totalPrice - taxAmount),
    exclusionsReviewedAt: row.exclusionsReviewedAt ? new Date(row.exclusionsReviewedAt).toISOString() : null,
    priceSourcesReviewedAt: row.priceSourcesReviewedAt ? new Date(row.priceSourcesReviewedAt).toISOString() : null,
    // Rows predating the pricing-basis migration carry no value; the
    // default is `catalog`, the same default the column carries.
    pricingBasis: isEstimatePricingBasis(row.pricingBasis) ? row.pricingBasis : "catalog",
    statedTotal: row.statedTotal != null ? Number(row.statedTotal) : null,
    discountAmount: row.discountAmount != null ? round2(Number(row.discountAmount)) : 0,
    manualStatedTotal: row.manualStatedTotal != null ? Number(row.manualStatedTotal) : null,
    manualStatedTotalVariance: manualStatedTotalVariance(
      row.manualStatedTotal != null ? Number(row.manualStatedTotal) : null,
      round2(totalPrice - taxAmount)
    ),
    manualDiscountEnabled: isManualDiscountEnabled(),
    crewPlanEnabled: isCrewPlanEnabled(),
    appliedPricingPolicyId: row.appliedPricingPolicyId ?? null,
    appliedPricingPolicyVersion: row.appliedPricingPolicyVersion ?? null,
    appliedPricingMode:
      row.appliedPricingMode === "markup" || row.appliedPricingMode === "targetMargin"
        ? row.appliedPricingMode
        : null,
    appliedMarkupPct: row.appliedMarkupPct != null ? Number(row.appliedMarkupPct) : null,
    appliedTargetMarginPct: row.appliedTargetMarginPct != null ? Number(row.appliedTargetMarginPct) : null,
    appliedOverheadPct: row.appliedOverheadPct != null ? Number(row.appliedOverheadPct) : null,
    appliedPricingPolicyAt: row.appliedPricingPolicyAt ? new Date(row.appliedPricingPolicyAt).toISOString() : null,
  };
}

function toEstimateQueueItemDTO(row: {
  id: string;
  projectId: string;
  version: number;
  status: string;
  totalPrice: unknown;
  createdAt: Date;
  updatedAt: Date;
  project: { name: string; customer: { name: string } | null };
}): EstimateQueueItemDTO {
  return {
    id: row.id,
    projectId: row.projectId,
    projectName: row.project.name,
    customerName: row.project.customer?.name ?? null,
    status: normalizeEstimateStatus(row.status),
    amount: Number(row.totalPrice),
    revision: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toLineItemDTO(row: {
  id: string;
  estimateId: string;
  costItemId: string | null;
  assemblyId: string | null;
  description: string;
  quantity: unknown;
  unitOfMeasure: string;
  unitCost: unknown;
  lineCost: unknown;
  sortOrder: number;
  sourceKey?: string | null;
  section?: string | null;
  costType?: string | null;
  taxable?: boolean | null;
  recipeSnapshotJson?: unknown;
  pricingSnapshotJson?: unknown;
}): EstimateLineItemDTO {
  return {
    id: row.id,
    estimateId: row.estimateId,
    costItemId: row.costItemId,
    assemblyId: row.assemblyId,
    description: row.description,
    quantity: Number(row.quantity),
    unitOfMeasure: row.unitOfMeasure,
    unitCost: Number(row.unitCost),
    lineCost: Number(row.lineCost),
    sortOrder: row.sortOrder,
    sourceKey: row.sourceKey ?? null,
    section: row.section ?? "General",
    costType: (row.costType ?? "other") as EstimateCostType,
    taxable: row.taxable ?? false,
    recipeSnapshot: parseRecipeSnapshot(row.recipeSnapshotJson),
    pricingSnapshot: parsePricingSnapshot(row.pricingSnapshotJson),
  };
}

/** Defensive read of the persisted pricing snapshot (DATA-1). */
function parsePricingSnapshot(value: unknown): EstimateLinePricingSnapshot | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (row.source !== "costItem" && row.source !== "assembly") return null;
  const freshness =
    row.priceFreshness && typeof row.priceFreshness === "object" && !Array.isArray(row.priceFreshness)
      ? (row.priceFreshness as EstimateLinePricingSnapshot["priceFreshness"])
      : null;
  return {
    source: row.source,
    priced: true,
    priceAsOf: typeof row.priceAsOf === "string" ? row.priceAsOf : null,
    priceFreshness: freshness,
    capturedAt: typeof row.capturedAt === "string" ? row.capturedAt : "",
  };
}

function inferCostType(item: { laborRateId?: string | null; materialId?: string | null; equipmentId?: string | null; subcontractorId?: string | null }): EstimateCostType {
  if (item.laborRateId) return "labor";
  if (item.materialId) return "material";
  if (item.equipmentId) return "equipment";
  if (item.subcontractorId) return "subcontractor";
  return "other";
}
