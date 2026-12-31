import { Prisma } from "../../generated/prisma/client";
import { basePrisma, prisma } from "../../db/client";
import { runInDatabaseTransaction } from "../../db/requestSession";
import { ApiError } from "../../backend/middleware/errorHandler";
import { normalizeRole } from "../../domain";
import { createAthenaMemoryService, type AthenaMemoryService } from "../athena-memory/service";
import {
  ACTUALS_MIN_JOBS,
  ACTUALS_NOTICE_COPY,
  ACTUALS_SUGGESTION_LABEL,
  ACTUALS_NOTICE_VERSION,
  ACTUALS_PROFILE_KINDS,
  actualsNoticeOwed,
  actualsVarianceKind,
  isActualsLearningEnabled,
  isSyntheticActualsSubject,
  mergeActualsConsentState,
  parseActualsConsentState,
  resolveActualsOrgEnabled,
  type ActualsConsentState,
  type ActualsNoticeChoice,
} from "./policy";
import {
  ACTUALS_COST_TYPES,
  aggregateSignals,
  computeJobVariance,
  effectiveMarkupPct,
  markupSuggestion,
  type ActualsCostType,
  type ActualsJobFact,
  type JobVariance,
  type MarkupHabitSuggestion,
} from "./variance";

/**
 * Athena actuals learning (Q4) capture service — first slice, DARK.
 *
 * Capture happens only on explicit closeout confirmation ("costs fully
 * recorded") while ATHENA_ACTUALS_LEARNING_ENABLED=true and the org
 * has not opted out (org default is ON once enabled, Billy override
 * 2026-12-23, including existing beta orgs). Facts land in
 * athena_job_actuals (tenant-isolated, forced RLS); profile aggregates
 * are written through the governed athena-memory service — no parallel
 * memory system. Suggestion surfacing (getSuggestions) is read-only
 * and ask-first: it never applies a learned value.
 *
 * Interim capture gaps (design §2): no labor-hours or
 * quantity-consumed capture exists yet, so facts carry cost variance
 * only. Change-order adjustment uses approved change-order amounts as
 * the baseline delta (cost/price split is a later refinement).
 */

export interface ActualsActor {
  userId: string;
  orgId: string;
  role: string;
}

export type ActualsConfirmDecision = "complete" | "not_yet" | "exclude" | "allow";

const MANAGER_ROLES = new Set(["owner", "admin"]);
const COMPUTATION_VERSION = 1;
const PROFILE_RETENTION_DAYS = 180;

function assertManager(actor: ActualsActor): void {
  if (!MANAGER_ROLES.has(normalizeRole(actor.role))) {
    throw new ApiError(403, "Athena learning is managed by organization owners and admins");
  }
}

function decimalToNumber(value: unknown): number {
  if (value == null) return 0;
  const n = Number(value as never);
  return Number.isFinite(n) ? n : 0;
}

export interface ActualsStatusDTO {
  /** Environment flag. False = dark: no capture, no profile writes. */
  enabledInEnvironment: boolean;
  /** Org toggle resolved with default ON (explicit opt-out only). */
  orgEnabled: boolean;
  noticeOwed: boolean;
  notice: typeof ACTUALS_NOTICE_COPY;
  acknowledgement: ActualsConsentState["acknowledgement"] | null;
  confirmedJobs: number;
  minJobs: number;
  /** Cold-start gate: suggestions may only exist at/above minJobs. */
  suggestionsReady: boolean;
  excludedJobCount: number;
  /** Own-org job ids, so closeout UI prompts only unconfirmed jobs. */
  confirmedJobIds: string[];
  excludedJobIds: string[];
}

export interface ActualsVarianceHeadsUp {
  costType: ActualsCostType;
  kind: "variance" | "unestimated";
  /** Median variance % (variance kind) or null (unestimated kind). */
  medianVariancePct: number | null;
  sampleJobs: number;
  basis: string;
  label: string;
  requiresAccept: true;
  silentApply: false;
}

export interface ActualsSuggestionsDTO {
  label: string;
  confirmedJobs: number;
  minJobs: number;
  /** Null while dark, opted out, cold-start (<minJobs), or no habit. */
  markup: MarkupHabitSuggestion | null;
  varianceHeadsUps: ActualsVarianceHeadsUp[];
}

export class AthenaActualsLearningService {
  private readonly memory: AthenaMemoryService;
  private readonly env: NodeJS.ProcessEnv;
  private readonly now: () => Date;

  constructor(
    options: {
      memory?: AthenaMemoryService;
      env?: NodeJS.ProcessEnv;
      now?: () => Date;
    } = {},
  ) {
    this.memory = options.memory ?? createAthenaMemoryService();
    this.env = options.env ?? process.env;
    this.now = options.now ?? (() => new Date());
  }

  private async loadConsent(orgId: string): Promise<{ settingsJson: unknown; state: ActualsConsentState }> {
    const row = await prisma.organizationSettings.findUnique({
      where: { orgId },
      select: { settingsJson: true },
    });
    return { settingsJson: row?.settingsJson ?? {}, state: parseActualsConsentState(row?.settingsJson) };
  }

  private async saveConsent(
    orgId: string,
    patch: Partial<ActualsConsentState> | ((state: ActualsConsentState) => Partial<ActualsConsentState>),
  ): Promise<ActualsConsentState> {
    // Serialize on the organization row (same lock Settings/CRM/policy
    // use) and merge against the settings JSON read AFTER the lock, so
    // a concurrent opt-out or settings save is never overwritten by a
    // stale snapshot.
    return runInDatabaseTransaction(basePrisma, async (transaction) => {
      const locked = await transaction.$queryRaw<{ id: string }[]>`
        select id from organizations where id = ${orgId}::uuid for update
      `;
      if (locked.length === 0) throw new ApiError(404, "Organization was not found.");
      const row = await transaction.organizationSettings.findUnique({
        where: { orgId },
        select: { settingsJson: true },
      });
      const resolved = typeof patch === "function" ? patch(parseActualsConsentState(row?.settingsJson)) : patch;
      const merged = mergeActualsConsentState(row?.settingsJson ?? {}, resolved);
      await transaction.organizationSettings.upsert({
        where: { orgId },
        update: { settingsJson: merged as Prisma.InputJsonValue },
        create: { orgId, settingsJson: merged as Prisma.InputJsonValue },
      });
      return parseActualsConsentState(merged);
    });
  }

  async getStatus(actor: ActualsActor): Promise<ActualsStatusDTO> {
    assertManager(actor);
    const { state } = await this.loadConsent(actor.orgId);
    const confirmedJobs = await prisma.athenaJobActual.count({
      where: { orgId: actor.orgId, actualsComplete: true, isSynthetic: false },
    });
    const enabledInEnvironment = isActualsLearningEnabled(this.env);
    const orgEnabled = resolveActualsOrgEnabled(state);
    const confirmed = await prisma.athenaJobActual.findMany({
      where: { orgId: actor.orgId, actualsComplete: true, isSynthetic: false },
      select: { jobId: true },
    });
    return {
      enabledInEnvironment,
      orgEnabled,
      noticeOwed: actualsNoticeOwed(state),
      notice: ACTUALS_NOTICE_COPY,
      acknowledgement: state.acknowledgement ?? null,
      confirmedJobs,
      minJobs: ACTUALS_MIN_JOBS,
      suggestionsReady: enabledInEnvironment && orgEnabled && confirmedJobs >= ACTUALS_MIN_JOBS,
      excludedJobCount: state.excludedJobIds?.length ?? 0,
      confirmedJobIds: confirmed.map((row) => row.jobId),
      excludedJobIds: state.excludedJobIds ?? [],
    };
  }

  /** Record notice acknowledgement (version + timestamp + actor + choice). */
  async acknowledgeNotice(actor: ActualsActor, choice: ActualsNoticeChoice): Promise<ActualsStatusDTO> {
    assertManager(actor);
    await this.saveConsent(actor.orgId, {
      // Equal-weight choice: turn_off opts out immediately; keep_on
      // records the explicit on. Default remains ON for orgs that have
      // not acknowledged yet (existing beta orgs included).
      enabled: choice === "keep_on",
      acknowledgement: {
        noticeVersion: ACTUALS_NOTICE_VERSION,
        acknowledgedAt: this.now().toISOString(),
        acknowledgedBy: actor.userId,
        choice,
      },
    });
    return this.getStatus(actor);
  }

  /** Settings toggle. Turning off stops capture immediately. */
  async setEnabled(actor: ActualsActor, enabled: boolean): Promise<ActualsStatusDTO> {
    assertManager(actor);
    await this.saveConsent(actor.orgId, { enabled });
    return this.getStatus(actor);
  }

  /**
   * Ask-first suggestion surfacing for the estimate builder. Read-only:
   * returns labelled suggestions the author may tap; nothing is applied
   * here. Cold-start silence is total — while dark, opted out, or
   * below ACTUALS_MIN_JOBS confirmed jobs the DTO carries no markup
   * suggestion and no heads-ups (not even counts beyond confirmedJobs,
   * which Settings already shows as progress).
   */
  async getSuggestions(
    actor: ActualsActor,
    options: { currentMarkupPct?: number; orgDefaultMarkupPct?: number | null } = {},
  ): Promise<ActualsSuggestionsDTO> {
    assertManager(actor);
    const confirmedJobs = await this.confirmedCount(actor.orgId);
    const silent: ActualsSuggestionsDTO = {
      label: ACTUALS_SUGGESTION_LABEL,
      confirmedJobs,
      minJobs: ACTUALS_MIN_JOBS,
      markup: null,
      varianceHeadsUps: [],
    };
    if (!isActualsLearningEnabled(this.env)) return silent;
    const { state } = await this.loadConsent(actor.orgId);
    if (!resolveActualsOrgEnabled(state)) return silent;
    if (confirmedJobs < ACTUALS_MIN_JOBS) return silent;

    const signals = aggregateSignals(await this.loadFacts(actor.orgId), { now: this.now() });
    const varianceHeadsUps: ActualsVarianceHeadsUp[] = [];
    for (const costType of ACTUALS_COST_TYPES) {
      const signal = signals.varianceByType[costType];
      if (signal.suggestible && signal.medianVariancePct != null && Math.abs(signal.medianVariancePct) >= 5) {
        varianceHeadsUps.push({
          costType,
          kind: "variance",
          medianVariancePct: signal.medianVariancePct,
          sampleJobs: signal.sampleJobs,
          basis: `${costType} ran a median ${signal.medianVariancePct > 0 ? "+" : ""}${signal.medianVariancePct}% vs estimate on your last ${signal.sampleJobs} completed jobs`,
          label: ACTUALS_SUGGESTION_LABEL,
          requiresAccept: true,
          silentApply: false,
        });
      }
      // S3 forgotten category: spend with $0 estimated on >=minJobs jobs.
      if (signal.unestimatedJobs >= ACTUALS_MIN_JOBS) {
        varianceHeadsUps.push({
          costType,
          kind: "unestimated",
          medianVariancePct: null,
          sampleJobs: signal.unestimatedJobs,
          basis: `${costType} was spent but not estimated on ${signal.unestimatedJobs} of your completed jobs`,
          label: ACTUALS_SUGGESTION_LABEL,
          requiresAccept: true,
          silentApply: false,
        });
      }
    }
    return {
      ...silent,
      markup: markupSuggestion(signals, options),
      varianceHeadsUps,
    };
  }

  /**
   * Closeout confirmation — the one tap that makes a job teachable.
   * "complete" computes and stores the fact and refreshes the profile;
   * "not_yet" leaves the job unteachable; "exclude"/"allow" manage the
   * per-job exclusion. Capture is dark-gated and opt-out-gated.
   */
  async confirmJobActuals(
    actor: ActualsActor,
    jobId: string,
    decision: ActualsConfirmDecision,
  ): Promise<{ decision: ActualsConfirmDecision; factId: string | null; confirmedJobs: number }> {
    assertManager(actor);
    const { state } = await this.loadConsent(actor.orgId);
    const excluded = new Set(state.excludedJobIds ?? []);

    if (decision === "exclude" || decision === "allow") {
      await this.saveConsent(actor.orgId, (current) => {
        const next = new Set(current.excludedJobIds ?? []);
        if (decision === "exclude") next.add(jobId);
        else next.delete(jobId);
        return { excludedJobIds: [...next] };
      });
      if (decision === "exclude") {
        // Excluding a job that already taught removes its fact and
        // refreshes the profile without it.
        await prisma.athenaJobActual.deleteMany({ where: { orgId: actor.orgId, jobId } });
        await this.recomputeProfile(actor, { force: true });
      }
      return { decision, factId: null, confirmedJobs: await this.confirmedCount(actor.orgId) };
    }

    if (decision === "not_yet") {
      return { decision, factId: null, confirmedJobs: await this.confirmedCount(actor.orgId) };
    }

    // decision === "complete": capture path, dark + opt-out gated.
    if (!isActualsLearningEnabled(this.env)) {
      throw new ApiError(404, "Athena actuals learning is not enabled");
    }
    if (!resolveActualsOrgEnabled(state)) {
      throw new ApiError(409, "Athena learning is turned off for this organization");
    }
    if (excluded.has(jobId)) {
      throw new ApiError(409, "This job is excluded from Athena learning");
    }

    const fact = await this.computeAndStoreFact(actor, jobId);
    await this.recomputeProfile(actor);
    return { decision, factId: fact.id, confirmedJobs: await this.confirmedCount(actor.orgId) };
  }

  /**
   * "Forget my pricing history": deletes facts + profile aggregates for
   * the org. Source jobs/estimates/expenses are untouched. Reachable
   * while dark or opted out — deletion is never gated on enablement.
   */
  async forgetPricingHistory(actor: ActualsActor): Promise<{ deletedFacts: number; deletedProfileRecords: number }> {
    assertManager(actor);
    const facts = await prisma.athenaJobActual.deleteMany({ where: { orgId: actor.orgId } });
    let deletedProfileRecords = 0;
    for (const kind of this.profileKinds()) {
      const outcome = await this.memory.forgetByKey({
        orgId: actor.orgId,
        actor: { userId: actor.userId, orgId: actor.orgId, role: normalizeRole(actor.role) },
        scope: "organization",
        subjectId: actor.orgId,
        kind,
      });
      deletedProfileRecords += outcome.deletedCount;
    }
    return { deletedFacts: facts.count, deletedProfileRecords };
  }

  private profileKinds(): string[] {
    return [
      ACTUALS_PROFILE_KINDS.markupHabit,
      ACTUALS_PROFILE_KINDS.supplierHabits,
      ...ACTUALS_COST_TYPES.map((t) => actualsVarianceKind(t)),
    ];
  }

  private async confirmedCount(orgId: string): Promise<number> {
    return prisma.athenaJobActual.count({
      where: { orgId, actualsComplete: true, isSynthetic: false },
    });
  }

  private async computeAndStoreFact(actor: ActualsActor, jobId: string) {
    const job = await prisma.job.findFirst({
      where: { id: jobId, orgId: actor.orgId },
      include: {
        customer: { select: { name: true, email: true, phone: true } },
        project: { select: { id: true, name: true } },
        sourceProposal: { select: { id: true, estimateId: true, finalPrice: true } },
      },
    });
    if (!job) throw new ApiError(404, "Job not found");
    if (job.status !== "completed" || !job.completedAt) {
      throw new ApiError(409, "Only a completed job can teach Athena");
    }

    // Accepted baseline: the estimate behind the accepted proposal.
    // Without one there is no estimate→actual variance to learn from —
    // refuse rather than invent a baseline.
    const estimateId = job.sourceProposal?.estimateId ?? null;
    if (!estimateId) {
      throw new ApiError(422, "Job has no accepted estimate baseline to learn from");
    }
    const estimate = await prisma.estimate.findFirst({
      where: { id: estimateId, OR: [{ orgId: actor.orgId }, { orgId: null }] },
      include: { lineItems: { select: { costType: true, lineCost: true } } },
    });
    if (!estimate || estimate.projectId !== job.projectId) {
      throw new ApiError(422, "Accepted estimate baseline is not resolvable for this job");
    }

    const [expenses, changeOrders] = await Promise.all([
      prisma.jobExpense.findMany({
        where: { orgId: actor.orgId, jobId },
        select: {
          id: true,
          amountCents: true,
          category: true,
          vendor: true,
          paymentResponsibility: true,
          voidedAt: true,
        },
      }),
      prisma.changeOrder.findMany({
        where: { projectId: job.projectId, status: "approved" },
        select: { amount: true },
      }),
    ]);

    const changeOrderCents = changeOrders.reduce(
      (sum, co) => sum + Math.round(decimalToNumber(co.amount) * 100),
      0,
    );
    const variance = computeJobVariance({
      estimateLines: estimate.lineItems.map((line) => ({
        costType: line.costType,
        lineCost: decimalToNumber(line.lineCost),
      })),
      expenses,
      changeOrderCents,
    });
    // Charged markup derives from the accepted proposal price (frozen
    // baseline first), not the estimate price it may have overridden.
    // No definite accepted price (range proposal) -> no markup signal.
    const baseline = job.acceptedBaselineJson;
    const baselineFinalPrice =
      baseline && typeof baseline === "object" && !Array.isArray(baseline)
        ? (baseline as Record<string, unknown>).finalPrice
        : null;
    const acceptedPriceRaw = baselineFinalPrice ?? job.sourceProposal?.finalPrice ?? null;
    const acceptedPrice = acceptedPriceRaw == null ? null : Number(acceptedPriceRaw as never);
    const markupPct =
      acceptedPrice != null && Number.isFinite(acceptedPrice) && acceptedPrice > 0
        ? effectiveMarkupPct({
            subtotalCost: decimalToNumber(estimate.subtotalCost),
            totalPrice: acceptedPrice,
            taxAmount: decimalToNumber(estimate.taxAmount),
          })
        : null;
    const isSynthetic = isSyntheticActualsSubject({
      customerName: job.customer?.name,
      customerEmail: job.customer?.email,
      customerPhone: job.customer?.phone,
      projectName: job.project?.name,
      jobTitle: job.title,
    });
    const vendors = [
      ...new Set(
        expenses
          .filter((e) => !e.voidedAt && e.paymentResponsibility !== "customer")
          .map((e) => e.vendor.trim().toLowerCase())
          .filter(Boolean),
      ),
    ];
    const now = this.now();
    const data = {
      orgId: actor.orgId,
      jobId,
      estimateId: estimate.id,
      proposalId: job.sourceProposal?.id ?? null,
      closedAt: job.completedAt,
      actualsComplete: true,
      actualsConfirmedBy: actor.userId,
      actualsConfirmedAt: now,
      isSynthetic,
      estimatedCents: BigInt(variance.estimatedCents),
      actualCents: BigInt(variance.actualCents),
      changeOrderCents: BigInt(variance.changeOrderCents),
      varianceByType: variance.byType as unknown as Prisma.InputJsonValue,
      effectiveMarkupPct: markupPct,
      overheadPct: decimalToNumber(estimate.overheadPct),
      profitPct: decimalToNumber(estimate.profitPct),
      vendors: vendors as unknown as Prisma.InputJsonValue,
      sourceExpenseIds: expenses.map((e) => e.id) as unknown as Prisma.InputJsonValue,
      computationVersion: COMPUTATION_VERSION,
      computedAt: now,
    };
    return prisma.athenaJobActual.upsert({
      where: { orgId_jobId: { orgId: actor.orgId, jobId } },
      update: data,
      create: data,
    });
  }

  private async loadFacts(orgId: string): Promise<ActualsJobFact[]> {
    const rows = await prisma.athenaJobActual.findMany({
      where: { orgId, actualsComplete: true, isSynthetic: false },
      orderBy: { closedAt: "desc" },
    });
    return rows.map((row: {
      jobId: string;
      closedAt: Date;
      actualsComplete: boolean;
      isSynthetic: boolean;
      effectiveMarkupPct: unknown;
      varianceByType: unknown;
      vendors: unknown;
    }) => ({
      jobId: row.jobId,
      closedAt: row.closedAt,
      actualsComplete: row.actualsComplete,
      isSynthetic: row.isSynthetic,
      markupPct: row.effectiveMarkupPct == null ? null : decimalToNumber(row.effectiveMarkupPct),
      variance: { byType: row.varianceByType } as unknown as JobVariance,
      vendors: Array.isArray(row.vendors) ? (row.vendors as string[]) : [],
    }));
  }

  /**
   * Recompute profile aggregates from this org's facts only and write
   * them through governed athena-memory (trusted application_record
   * source, supersedes chain, retention expiry). Signals below the
   * cold-start floor are not written — and are forgotten if a prior
   * recomputation wrote them — so no reader can surface a weak guess.
   */
  async recomputeProfile(actor: ActualsActor, options: { force?: boolean } = {}): Promise<void> {
    const { state } = await this.loadConsent(actor.orgId);
    if (!isActualsLearningEnabled(this.env) || !resolveActualsOrgEnabled(state)) {
      // Capture stays gated, but exclusion/forget must still remove a
      // job's contribution: drop every profile aggregate rather than
      // leaving the excluded job in the learned profile.
      if (options.force) {
        for (const kind of this.profileKinds()) {
          await this.memory.forgetByKey({
            orgId: actor.orgId,
            actor: { userId: actor.userId, orgId: actor.orgId, role: normalizeRole(actor.role) },
            scope: "organization",
            subjectId: actor.orgId,
            kind,
          });
        }
      }
      return;
    }

    const facts = await this.loadFacts(actor.orgId);
    const signals = aggregateSignals(facts, { now: this.now() });
    const memoryActor = {
      userId: actor.userId,
      orgId: actor.orgId,
      role: normalizeRole(actor.role),
    };
    const expiresAt = new Date(
      this.now().getTime() + PROFILE_RETENTION_DAYS * 86_400_000,
    ).toISOString();
    const write = async (kind: string, value: unknown, sampleJobs: number) => {
      await this.memory.remember({
        orgId: actor.orgId,
        actor: memoryActor,
        scope: "organization",
        subjectId: actor.orgId,
        kind,
        value,
        source: { kind: "application_record", trusted: true, description: "athena-actuals-learning" },
        confidence: Math.min(0.95, 0.5 + sampleJobs * 0.1),
        retention: { tier: "long_term", expiresAt },
        metadata: { computationVersion: COMPUTATION_VERSION },
      });
    };
    const forget = async (kind: string) => {
      await this.memory.forgetByKey({
        orgId: actor.orgId,
        actor: memoryActor,
        scope: "organization",
        subjectId: actor.orgId,
        kind,
      });
    };

    if (signals.markup.suggestible && signals.markup.medianPct != null) {
      await write(
        ACTUALS_PROFILE_KINDS.markupHabit,
        {
          medianPct: signals.markup.medianPct,
          sampleJobs: signals.markup.sampleJobs,
          computedAt: this.now().toISOString(),
          sourceJobIds: signals.markup.sourceJobIds,
          computationVersion: COMPUTATION_VERSION,
        },
        signals.markup.sampleJobs,
      );
    } else {
      await forget(ACTUALS_PROFILE_KINDS.markupHabit);
    }

    for (const costType of ACTUALS_COST_TYPES) {
      const signal = signals.varianceByType[costType];
      const kind = actualsVarianceKind(costType);
      if (signal.suggestible && signal.medianVariancePct != null) {
        await write(
          kind,
          {
            medianVariancePct: signal.medianVariancePct,
            sampleJobs: signal.sampleJobs,
            freshWeight: signal.freshWeight,
            computedAt: this.now().toISOString(),
            sourceJobIds: signal.sourceJobIds,
            computationVersion: COMPUTATION_VERSION,
          },
          signal.sampleJobs,
        );
      } else {
        await forget(kind);
      }
    }

    if (signals.jobCount >= ACTUALS_MIN_JOBS && signals.topVendors.length > 0) {
      await write(
        ACTUALS_PROFILE_KINDS.supplierHabits,
        {
          topVendors: signals.topVendors,
          sampleJobs: signals.jobCount,
          computedAt: this.now().toISOString(),
          computationVersion: COMPUTATION_VERSION,
        },
        signals.jobCount,
      );
    } else {
      await forget(ACTUALS_PROFILE_KINDS.supplierHabits);
    }
  }
}
