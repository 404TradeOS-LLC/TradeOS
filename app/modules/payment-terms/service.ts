import { randomUUID } from "node:crypto";
import { Prisma } from "../../generated/prisma/client";
import { basePrisma, prisma } from "../../db/client";
import { runInDatabaseTransaction } from "../../db/requestSession";
import { ApiError } from "../../backend/middleware/errorHandler";
import { ActivityTimelineService } from "../intelligence/service";
import { InvoicesService } from "../invoices/service";
import {
  centsToDollars,
  deriveAuthoredSchedule,
  deriveSchedule,
  displayDollars,
  dollarsToCents,
  legacyScheduleToRows,
} from "./math";
import type {
  BillingMilestoneDTO,
  BillingPlanDTO,
  DerivedPaymentRow,
  DueBillingMilestoneDTO,
  DueTrigger,
  MilestoneStatus,
  PaymentRowKind,
  PaymentTermsDefaults,
  PaymentTermsDTO,
  PaymentTermsInput,
  PaymentTermsRowInput,
} from "./types";

/**
 * S102 payment terms + billing milestones (spec: s102-deposit-schedule-spec).
 *
 * Authored terms live relationally on the proposal; acceptance freezes them
 * into a BillingPlan whose milestones are the ledger. Due triggers set due
 * state only (D4) — nothing here auto-creates or auto-sends an invoice, and
 * no payment collection exists in S102 (S103, hard-gated). Amounts are
 * integer cents server-side; portal display rounds to whole dollars.
 */

export interface PreparedAcceptanceTerms {
  totalCents: number;
  paymentTermsNote: string | null;
  rows: DerivedPaymentRow[];
  /** True when derived from the legacy percent JSON, not relational rows. */
  legacy?: boolean;
}

interface ProposalScope {
  id: string;
  projectId: string;
  orgId: string;
  status: string;
  finalPrice: unknown;
  paymentScheduleJson: unknown;
  hasContract: boolean;
}

function delegatesAvailable(client: unknown = prisma): boolean {
  const record = client as Record<string, unknown> | null;
  return Boolean(record?.proposalPaymentTerms && record?.billingPlan && record?.billingMilestone);
}

function toRowInput(row: {
  kind: string;
  label: string;
  basis: string;
  percentBp: number | null;
  fixedCents: bigint | number | null;
  dueTrigger: string;
  dueDate: Date | null;
  notes: string | null;
}): PaymentTermsRowInput {
  return {
    kind: row.kind as PaymentRowKind,
    label: row.label,
    basis: row.basis as PaymentTermsRowInput["basis"],
    percentBp: row.percentBp,
    fixedCents: row.fixedCents === null ? null : Number(row.fixedCents),
    dueTrigger: row.dueTrigger as DueTrigger,
    dueDate: row.dueDate ? row.dueDate.toISOString().slice(0, 10) : null,
    notes: row.notes,
  };
}

/** Legacy JSON mirror so percent-only readers (PDF/portal) keep rendering. */
function legacyMirror(rows: DerivedPaymentRow[], totalCents: number) {
  const percents = rows.map((row) => Math.round((row.amountCents * 10000) / totalCents) / 100);
  const drift = Math.round((100 - percents.reduce((sum, value) => sum + value, 0)) * 100) / 100;
  percents[percents.length - 1] = Math.round((percents[percents.length - 1] + drift) * 100) / 100;
  return rows.map((row, index) => ({
    label: row.label,
    amountPercent: percents[index],
    ...(row.notes ? { notes: row.notes } : {}),
  }));
}

export class PaymentTermsService {
  private readonly activityService = new ActivityTimelineService();
  private readonly invoices = new InvoicesService();

  /**
   * The client defaults to the request-scoped Prisma proxy. Callers with an
   * injected client (JobsService) pass theirs so every read/write in the
   * operation shares one client/transaction boundary.
   */
  constructor(private readonly db: typeof prisma = prisma) {}

  /** True when the generated client carries the S102 delegates (always in prod). */
  available(): boolean {
    return delegatesAvailable(this.db);
  }

  private async proposalScope(proposalId: string, orgId?: string): Promise<ProposalScope> {
    const row = await this.db.proposal.findFirst({
      where: { id: proposalId, project: orgId ? { orgId } : undefined },
      select: {
        id: true,
        projectId: true,
        status: true,
        finalPrice: true,
        paymentScheduleJson: true,
        project: { select: { orgId: true } },
        contracts: { select: { id: true }, take: 1 },
      },
    });
    if (!row) throw new ApiError(404, `Proposal ${proposalId} not found`);
    const scopeOrgId = row.project.orgId ?? orgId;
    if (!scopeOrgId) throw new ApiError(500, `Proposal ${proposalId} is missing organization scope`);
    return {
      id: row.id,
      projectId: row.projectId,
      orgId: scopeOrgId,
      status: row.status,
      finalPrice: row.finalPrice,
      paymentScheduleJson: row.paymentScheduleJson,
      hasContract: row.contracts.length > 0,
    };
  }

  private assertEditable(scope: ProposalScope): void {
    if (scope.status === "accepted" || scope.hasContract) {
      throw new ApiError(
        409,
        `Proposal ${scope.id} is immutable after acceptance or contract creation; use a change order or duplicate revision`,
      );
    }
  }

  /**
   * Terms for a proposal: relational rows when present, otherwise the legacy
   * percent schedule converted for presentation (spec §11, not persisted).
   * Null when the proposal carries no schedule at all.
   */
  async getTerms(proposalId: string, orgId?: string): Promise<PaymentTermsDTO | null> {
    if (!delegatesAvailable(this.db)) return null;
    const scope = await this.proposalScope(proposalId, orgId);
    const terms = await this.db.proposalPaymentTerms.findUnique({
      where: { proposalId },
      include: { rows: { orderBy: { sortOrder: "asc" } } },
    });
    if (terms) {
      const pricedTotal = dollarsToCents(scope.finalPrice);
      if (pricedTotal === null) {
        // Unpriced authored terms (intake draft): rows persist, amounts
        // derive when a final price is set. Never customer-facing.
        const authored = deriveAuthoredSchedule(null, { rows: terms.rows.map(toRowInput) });
        return {
          proposalId,
          totalCents: 0,
          paymentTermsNote: terms.paymentTermsNote,
          rows: authored.rows,
          legacy: false,
          depositWarning: authored.depositWarning,
        };
      }
      const derived = deriveSchedule(pricedTotal, { rows: terms.rows.map(toRowInput) });
      return {
        proposalId,
        totalCents: derived.totalCents,
        paymentTermsNote: terms.paymentTermsNote,
        rows: derived.rows,
        legacy: false,
        depositWarning: derived.depositWarning,
      };
    }
    const legacyRows = legacyScheduleToRows(scope.paymentScheduleJson);
    if (!legacyRows) return null;
    const derived = deriveSchedule(dollarsToCents(scope.finalPrice), { rows: legacyRows });
    return {
      proposalId,
      totalCents: derived.totalCents,
      paymentTermsNote: null,
      rows: derived.rows,
      legacy: true,
      depositWarning: derived.depositWarning,
    };
  }

  /** getTerms that never breaks a read surface on a broken legacy schedule. */
  async getTermsSafe(proposalId: string, orgId?: string): Promise<PaymentTermsDTO | null> {
    try {
      return await this.getTerms(proposalId, orgId);
    } catch {
      return null;
    }
  }

  /**
   * Serialize terms replacement against acceptance: lock the proposal row
   * (acceptance commits through a conditional update on it) before reading
   * editable state, inside the same transaction as the terms write.
   */
  private async lockProposal(proposalId: string): Promise<void> {
    if (typeof this.db.$queryRaw !== "function") return;
    await this.db.$queryRaw(Prisma.sql`
      SELECT id FROM public.proposals
      WHERE id = CAST(${proposalId} AS uuid) FOR UPDATE
    `);
  }

  /** Whole-package replace (spec §9): one request, one validation, atomic. */
  async putTerms(proposalId: string, input: PaymentTermsInput, orgId?: string): Promise<PaymentTermsDTO> {
    return runInDatabaseTransaction(basePrisma, async () => {
      await this.lockProposal(proposalId);
      const scope = await this.proposalScope(proposalId, orgId);
      this.assertEditable(scope);
      const note = normalizeNote(input.paymentTermsNote);
      const derived = deriveAuthoredSchedule(dollarsToCents(scope.finalPrice), input);
      await this.persistTerms(scope, derived.rows, derived.totalCents, note);
      return {
        proposalId,
        totalCents: derived.totalCents,
        paymentTermsNote: note,
        rows: derived.rows,
        legacy: false,
        depositWarning: derived.depositWarning,
      };
    });
  }

  async deleteTerms(proposalId: string, orgId?: string): Promise<void> {
    return runInDatabaseTransaction(basePrisma, async () => {
      await this.lockProposal(proposalId);
      const scope = await this.proposalScope(proposalId, orgId);
      this.assertEditable(scope);
      await this.db.proposalPaymentTerms.deleteMany({ where: { proposalId, orgId: scope.orgId } });
      await this.db.proposal.update({
        where: { id: proposalId },
        data: { paymentScheduleJson: Prisma.DbNull, updatedAt: new Date() },
      });
    });
  }

  private async persistTerms(
    scope: ProposalScope,
    rows: DerivedPaymentRow[],
    totalCents: number,
    note: string | null,
  ): Promise<void> {
    const terms = await this.db.proposalPaymentTerms.upsert({
      where: { proposalId: scope.id },
      create: { orgId: scope.orgId, proposalId: scope.id, totalCents: BigInt(totalCents), paymentTermsNote: note },
      update: { totalCents: BigInt(totalCents), paymentTermsNote: note },
    });
    await this.db.proposalPaymentScheduleRow.deleteMany({ where: { termsId: terms.id } });
    await this.db.proposalPaymentScheduleRow.createMany({
      data: rows.map((row) => ({
        orgId: scope.orgId,
        termsId: terms.id,
        sortOrder: row.sortOrder,
        kind: row.kind,
        label: row.label,
        basis: row.basis,
        percentBp: row.percentBp,
        fixedCents: row.fixedCents === null ? null : BigInt(row.fixedCents),
        amountCents: BigInt(row.amountCents),
        dueTrigger: row.dueTrigger,
        dueDate: row.dueDate ? new Date(`${row.dueDate}T00:00:00.000Z`) : null,
        notes: row.notes,
      })),
    });
    // Rows are authoritative; the JSON column becomes a display mirror for
    // percent-only readers and bumps the proposal revision so a customer
    // holding a pre-edit approval page cannot accept stale terms. Unpriced
    // (intake) terms have no truthful percent mirror, so the mirror clears
    // until a final price prices the rows.
    await this.db.proposal.update({
      where: { id: scope.id },
      data: {
        paymentScheduleJson: totalCents > 0 ? legacyMirror(rows, totalCents) : Prisma.DbNull,
        updatedAt: new Date(),
      },
    });
  }

  /**
   * Revalidate stored terms (or a legacy schedule) against the proposal's
   * current finalPrice. Called on send/resend/acceptance; a mismatch refuses
   * the transition with SCHEDULE_SUM_MISMATCH and nothing is sent/accepted.
   * Returns the derived package, or null when there is no schedule.
   */
  async validateForTransition(proposalId: string, orgId?: string): Promise<PreparedAcceptanceTerms | null> {
    if (!delegatesAvailable(this.db)) return null;
    const terms = await this.getTerms(proposalId, orgId);
    if (!terms) return null;
    if (terms.totalCents <= 0) {
      throw new ApiError(400, "Set a final price before sending a proposal with a payment schedule", {
        code: "SCHEDULE_REQUIRES_FINAL_PRICE",
      });
    }
    return {
      totalCents: terms.totalCents,
      paymentTermsNote: terms.paymentTermsNote,
      rows: terms.rows,
      legacy: terms.legacy,
    };
  }

  /**
   * finalPrice edit guard (spec §4.9): when terms exist and the price moves,
   * percent rows re-derive and the remainder absorbs; if the invariant
   * breaks the price edit is refused with the delta named. Returns the
   * re-derived package to persist alongside the price change, or null.
   */
  async revalidateForPriceChange(
    proposalId: string,
    newFinalPrice: number | null | undefined,
    orgId?: string,
  ): Promise<PreparedAcceptanceTerms | null> {
    if (!delegatesAvailable(this.db) || newFinalPrice === undefined) return null;
    await this.proposalScope(proposalId, orgId);
    const terms = await this.db.proposalPaymentTerms.findUnique({
      where: { proposalId },
      include: { rows: { orderBy: { sortOrder: "asc" } } },
    });
    if (!terms) return null;
    if (newFinalPrice === null) {
      throw new ApiError(400, "Remove the payment schedule before clearing the final price", {
        code: "SCHEDULE_REQUIRES_FINAL_PRICE",
      });
    }
    const derived = deriveSchedule(dollarsToCents(newFinalPrice), { rows: terms.rows.map(toRowInput) });
    return { totalCents: derived.totalCents, paymentTermsNote: terms.paymentTermsNote, rows: derived.rows };
  }

  /** Persist a re-derived package after a finalPrice edit lands. */
  async applyRevalidatedTerms(proposalId: string, prepared: PreparedAcceptanceTerms, orgId?: string): Promise<void> {
    return runInDatabaseTransaction(basePrisma, async () => {
      await this.lockProposal(proposalId);
      const scope = await this.proposalScope(proposalId, orgId);
      this.assertEditable(scope);
      await this.persistTerms(scope, prepared.rows, prepared.totalCents, prepared.paymentTermsNote);
    });
  }

  /** Copy authored terms onto a duplicated proposal, revalidated (spec §5). */
  async copyTermsToProposal(sourceProposalId: string, targetProposalId: string, orgId?: string): Promise<void> {
    if (!delegatesAvailable(this.db)) return;
    const source = await this.getTermsSafe(sourceProposalId, orgId);
    if (!source) return;
    const target = await this.proposalScope(targetProposalId, orgId);
    const derived = deriveAuthoredSchedule(dollarsToCents(target.finalPrice), {
      rows: source.rows.map((row) => ({
        kind: row.kind,
        label: row.label,
        basis: row.basis,
        percentBp: row.percentBp,
        fixedCents: row.fixedCents,
        dueTrigger: row.dueTrigger,
        dueDate: row.dueDate,
        notes: row.notes,
      })),
    });
    await this.persistTerms(target, derived.rows, derived.totalCents, source.paymentTermsNote);
  }

  /**
   * Freeze accepted terms into a BillingPlan + milestones. Runs inside the
   * acceptance transaction on every path (portal/staff/offline); the unique
   * proposalId makes a double-accept conflict cleanly instead of duplicating
   * the plan. Deposit (on_acceptance) is due immediately.
   */
  async freezeOnAcceptance(input: {
    proposalId: string;
    projectId: string;
    orgId: string;
    acceptedAt: Date;
    prepared: PreparedAcceptanceTerms | null;
  }): Promise<BillingPlanDTO | null> {
    if (!input.prepared || !delegatesAvailable(this.db)) return null;
    const existing = await this.db.billingPlan.findUnique({ where: { proposalId: input.proposalId } });
    if (existing) return this.getBillingPlanById(existing.id, input.orgId);
    const job = await this.db.job.findFirst({
      where: { sourceProposalId: input.proposalId, orgId: input.orgId },
      select: { id: true },
    }).catch(() => null);
    const plan = await this.db.billingPlan.create({
      data: {
        orgId: input.orgId,
        projectId: input.projectId,
        proposalId: input.proposalId,
        jobId: job?.id ?? null,
        totalCents: BigInt(input.prepared.totalCents),
        paymentTermsNote: input.prepared.paymentTermsNote,
        acceptedAt: input.acceptedAt,
        milestones: {
          create: input.prepared.rows.map((row) => {
            const dueAt = initialDueAt(row, input.acceptedAt);
            return {
              orgId: input.orgId,
              sortOrder: row.sortOrder,
              kind: row.kind,
              label: row.label,
              amountCents: BigInt(row.amountCents),
              dueTrigger: row.dueTrigger,
              dueDate: row.dueDate ? new Date(`${row.dueDate}T00:00:00.000Z`) : null,
              dueAt,
              status: dueAt ? "due" : "scheduled",
              notes: row.notes,
            };
          }),
        },
      },
    });
    return this.getBillingPlanById(plan.id, input.orgId);
  }

  /**
   * Every accepted billing plan on the project, newest first. A project
   * can carry several accepted proposals; older plans with due unbilled
   * milestones must stay reachable, not shadowed by the newest plan.
   */
  async listBillingPlansForProject(projectId: string, orgId: string): Promise<BillingPlanDTO[]> {
    if (!delegatesAvailable(this.db)) return [];
    const plans = await this.db.billingPlan.findMany({
      where: { projectId, orgId },
      orderBy: { acceptedAt: "desc" },
      select: { id: true },
    });
    const dtos = await Promise.all(plans.map((plan: any) => this.getBillingPlanById(plan.id, orgId)));
    return dtos.filter((dto): dto is BillingPlanDTO => dto !== null);
  }

  async getBillingPlanForProject(projectId: string, orgId: string): Promise<BillingPlanDTO | null> {
    const plans = await this.listBillingPlansForProject(projectId, orgId);
    return plans[0] ?? null;
  }

  /**
   * Due, unbilled milestones across the org (deposit-due visibility in the
   * invoices queue, spec §9). Visibility only: listing never bills, sends,
   * or charges anything (D4). Fixed-date milestones become due by date
   * comparison at read time; the dark fixed-date cron sweep stamps the
   * stored state as a backstop, but listing never depends on it.
   */
  async listDueMilestones(orgId: string, limit = 50): Promise<DueBillingMilestoneDTO[]> {
    if (!delegatesAvailable(this.db)) return [];
    const take = Math.min(Math.max(Math.trunc(limit) || 50, 1), 100);
    const now = new Date();
    // Deposit priority applies in selection, before the limit: deposits
    // fill first (oldest first), then the rest — sorting a truncated
    // subset could never recover a deposit crowded out by older rows.
    const dueWhere: Prisma.BillingMilestoneWhereInput = {
      orgId,
      invoiceId: null,
      amountCents: { gt: 0n },
      status: { notIn: ["waived", "void", "paid"] },
      OR: [
        { dueAt: { not: null } },
        { status: "due" },
        { dueTrigger: "fixed_date", dueDate: { lte: now } },
      ],
    };
    const deposits = await this.db.billingMilestone.findMany({
      where: { ...dueWhere, kind: "deposit" },
      include: { plan: { select: { projectId: true, proposalId: true } } },
      orderBy: [{ dueAt: "asc" }, { dueDate: "asc" }, { createdAt: "asc" }],
      take,
    });
    const rest =
      deposits.length < take
        ? await this.db.billingMilestone.findMany({
            where: { ...dueWhere, kind: { not: "deposit" } },
            include: { plan: { select: { projectId: true, proposalId: true } } },
            orderBy: [{ dueAt: "asc" }, { dueDate: "asc" }, { createdAt: "asc" }],
            take: take - deposits.length,
          })
        : [];
    const milestones = [...deposits, ...rest] as typeof deposits;
    if (milestones.length === 0) return [];
    const projectIds = [...new Set(milestones.map((milestone) => milestone.plan.projectId))];
    const projects = await this.db.project.findMany({
      where: { id: { in: projectIds }, orgId },
      select: { id: true, name: true, customer: { select: { name: true } } },
    });
    const projectById = new Map(projects.map((project) => [project.id, project]));
    const due: DueBillingMilestoneDTO[] = [];
    for (const milestone of milestones) {
      const dto = await this.milestoneDTO(milestone);
      if (dto.status !== "due") continue;
      const project = projectById.get(milestone.plan.projectId);
      due.push({
        ...dto,
        projectId: milestone.plan.projectId,
        projectName: project?.name ?? "Project",
        customerName: project?.customer?.name ?? null,
        proposalId: milestone.plan.proposalId,
      });
    }
    // Deposits first: the first money owed is the one that must not be buried.
    return due.sort((left, right) => {
      const depositRank = (milestone: DueBillingMilestoneDTO) => (milestone.kind === "deposit" ? 0 : 1);
      return depositRank(left) - depositRank(right);
    });
  }

  async getBillingPlanForProposal(proposalId: string, orgId: string): Promise<BillingPlanDTO | null> {
    if (!delegatesAvailable(this.db)) return null;
    const plan = await this.db.billingPlan.findFirst({ where: { proposalId, orgId }, select: { id: true } });
    return plan ? this.getBillingPlanById(plan.id, orgId) : null;
  }

  async getBillingPlanById(planId: string, orgId: string): Promise<BillingPlanDTO | null> {
    const plan = await this.db.billingPlan.findFirst({
      where: { id: planId, orgId },
      include: { milestones: { orderBy: { sortOrder: "asc" } } },
    });
    if (!plan) return null;
    const milestones: BillingMilestoneDTO[] = [];
    for (const milestone of plan.milestones) {
      milestones.push(await this.milestoneDTO(milestone));
    }
    const totalCents = milestones
      .filter((milestone) => milestone.status !== "void")
      .reduce((sum, milestone) => sum + milestone.amountCents, 0);
    return {
      id: plan.id,
      projectId: plan.projectId,
      proposalId: plan.proposalId,
      jobId: plan.jobId,
      totalCents,
      displayTotalDollars: displayDollars(totalCents),
      paymentTermsNote: plan.paymentTermsNote,
      acceptedAt: plan.acceptedAt.toISOString(),
      milestones,
      billedCents: milestones
        .filter((milestone) => milestone.invoiceId && milestone.status !== "void")
        .reduce((sum, milestone) => sum + milestone.amountCents, 0),
      paidCents: milestones.reduce((sum, milestone) => sum + milestone.paidCents, 0),
      depositDue: milestones.some(
        (milestone) => milestone.kind === "deposit" && milestone.status === "due",
      ),
    };
  }

  private async milestoneDTO(milestone: {
    id: string;
    planId: string;
    sortOrder: number;
    kind: string;
    label: string;
    amountCents: bigint;
    dueTrigger: string;
    dueDate: Date | null;
    dueAt: Date | null;
    status: string;
    invoiceId: string | null;
    changeOrderId?: string | null;
    waiveReason: string | null;
    notes: string | null;
  }): Promise<BillingMilestoneDTO> {
    const amountCents = Number(milestone.amountCents);
    let paidCents = 0;
    if (milestone.invoiceId) {
      const payments = await this.db.payment.findMany({
        where: { invoiceId: milestone.invoiceId, status: "recorded" },
        select: {
          amount: true,
          // Succeeded refunds / lost-dispute reversals reopen the balance:
          // the original payment stays recorded for audit, so net paid
          // subtracts them exactly like calculateInvoiceFinancials().
          refunds: { where: { status: "succeeded" }, select: { amountCents: true } },
        },
      });
      const grossCents = payments.reduce((sum, payment) => sum + (dollarsToCents(payment.amount) ?? 0), 0);
      const refundedCents = payments.reduce(
        (sum, payment) =>
          sum + (payment.refunds ?? []).reduce((inner, refund) => inner + Number(refund.amountCents), 0),
        0,
      );
      paidCents = Math.max(grossCents - refundedCents, 0);
      // Manual settlement ("mark paid without recording a payment") sets
      // the invoice paid with no payment row; honor that settled state so
      // the milestone does not report a phantom balance forever.
      const invoice = await this.db.invoice
        .findFirst({ where: { id: milestone.invoiceId }, select: { status: true } })
        .catch(() => null);
      if (invoice?.status === "paid" && amountCents > paidCents) {
        paidCents = amountCents;
      }
    }
    const status = deriveMilestoneStatus({
      storedStatus: milestone.status,
      amountCents,
      paidCents,
      invoiceId: milestone.invoiceId,
      dueAt: milestone.dueAt,
      dueTrigger: milestone.dueTrigger,
      dueDate: milestone.dueDate,
    });
    return {
      id: milestone.id,
      planId: milestone.planId,
      sortOrder: milestone.sortOrder,
      kind: milestone.kind as PaymentRowKind,
      label: milestone.label,
      amountCents,
      displayAmountDollars: displayDollars(amountCents),
      dueTrigger: milestone.dueTrigger as DueTrigger,
      dueDate: milestone.dueDate ? milestone.dueDate.toISOString().slice(0, 10) : null,
      dueAt: milestone.dueAt ? milestone.dueAt.toISOString() : null,
      status,
      invoiceId: milestone.invoiceId,
      changeOrderId: milestone.changeOrderId ?? null,
      paidCents,
      balanceCents: Math.max(amountCents - paidCents, 0),
      // A negative credit adjustment with no payments is not excess cash.
      unappliedCents: amountCents > 0 ? Math.max(paidCents - amountCents, 0) : 0,
      waiveReason: milestone.waiveReason,
      notes: milestone.notes,
    };
  }

  /** Row lock serializing milestone transitions (bill/mark-due/waive). */
  private async lockBillingPlan(planId: string): Promise<void> {
    if (typeof this.db.$executeRaw !== "function") return;
    // Advisory transaction lock, not SELECT ... FOR UPDATE: the
    // technician UPDATE policy on billing_plans requires job_id IS
    // NULL, so a row lock silently acquires nothing for a technician
    // completing a job on an already-linked plan. The advisory lock
    // serializes plan state for every role without widening RLS.
    // $executeRaw, not $queryRaw: pg_advisory_xact_lock returns void,
    // which $queryRaw cannot deserialize (P2010).
    await this.db.$executeRaw(Prisma.sql`
      SELECT pg_advisory_xact_lock(hashtextextended(${`billing-plan:${planId}`}, 0))
    `);
  }

  private async lockMilestone(milestoneId: string): Promise<void> {
    if (typeof this.db.$queryRaw !== "function") return;
    await this.db.$queryRaw(Prisma.sql`
      SELECT id FROM public.billing_milestones
      WHERE id = CAST(${milestoneId} AS uuid) FOR UPDATE
    `);
  }

  private async milestoneOrThrow(milestoneId: string, orgId: string) {
    const milestone = await this.db.billingMilestone.findFirst({
      where: { id: milestoneId, orgId },
      include: { plan: true },
    });
    if (!milestone) throw new ApiError(404, `Billing milestone ${milestoneId} not found`);
    return milestone;
  }

  /**
   * Bill a milestone: create the linked draft invoice at exactly the
   * milestone amount (server-derived; the client cannot name a different
   * amount). Idempotent: a milestone already billed returns its invoice.
   */
  async billMilestone(
    milestoneId: string,
    orgId: string,
    actor: { userId?: string; role?: string } = {},
  ): Promise<{ milestone: BillingMilestoneDTO; invoiceId: string; replayed: boolean }> {
    return runInDatabaseTransaction(basePrisma, async () => {
      await this.lockMilestone(milestoneId);
      const milestone = await this.milestoneOrThrow(milestoneId, orgId);
      if (milestone.status === "waived" || milestone.status === "void") {
        throw new ApiError(409, `Billing milestone "${milestone.label}" is ${milestone.status} and cannot be billed`);
      }
      if (milestone.invoiceId) {
        const invoice = await this.db.invoice.findFirst({
          where: { id: milestone.invoiceId, project: { orgId } },
          select: { id: true, status: true },
        });
        if (invoice && invoice.status !== "void") {
          return { milestone: await this.milestoneDTO(milestone), invoiceId: invoice.id, replayed: true };
        }
        await this.clearInvoiceLink(milestone.id, invoice?.id ?? milestone.invoiceId);
        milestone.invoiceId = null;
      }
      const amountCents = Number(milestone.amountCents);
      if (amountCents <= 0) {
        throw new ApiError(
          409,
          `Billing milestone "${milestone.label}" is a credit adjustment and cannot be billed as an invoice`,
        );
      }
      // Change-order adjustment milestones share the Option A billing
      // ledger with estimate-derived invoices: the same approved change
      // order must never be charged once through this milestone and again
      // through resolveBillableChangeOrders() (or the reverse). Lock the
      // change-order row — the same lock the estimate path takes before
      // computing remaining — then reconcile against billed amounts on
      // non-voided invoices. Any prior billing (full or a progress share)
      // leaves less than the frozen milestone amount, so billing it here
      // would double-charge; refuse and leave the remainder to the
      // estimate-derived flow that already owns it.
      if (milestone.changeOrderId) {
        if (typeof this.db.$queryRaw === "function") {
          await this.db.$queryRaw(Prisma.sql`
            SELECT id FROM public.change_orders
            WHERE id = CAST(${milestone.changeOrderId} AS uuid) FOR UPDATE
          `);
        }
        const changeOrder = await this.db.changeOrder.findFirst({
          where: { id: milestone.changeOrderId, projectId: milestone.plan.projectId, project: { orgId } },
          select: { id: true, amount: true, status: true },
        });
        if (!changeOrder || changeOrder.status !== "approved") {
          throw new ApiError(
            409,
            `Billing milestone "${milestone.label}" references a change order that is not approved and cannot be billed`,
          );
        }
        const billed = await this.db.changeOrderBilling.groupBy({
          by: ["changeOrderId"],
          where: { changeOrderId: milestone.changeOrderId, invoice: { status: { not: "void" } } },
          _sum: { billedAmount: true },
        });
        const billedCents = dollarsToCents(billed[0]?._sum.billedAmount ?? 0) ?? 0;
        const approvedCents = dollarsToCents(changeOrder.amount) ?? 0;
        if (approvedCents - billedCents < amountCents) {
          throw new ApiError(
            409,
            `Change order for "${milestone.label}" has already been billed through another invoice; ` +
              `billing this milestone would charge it twice. Waive the milestone or bill any remainder from the estimate invoice.`,
          );
        }
      }
      const { invoice } = await this.invoices.createWithIdempotency(
        {
          orgId,
          actorUserId: actor.userId,
          actorRole: actor.role,
          projectId: milestone.plan.projectId,
          proposalId: milestone.plan.proposalId,
          type: "full",
          // Fixed-date milestones carry their accepted deadline onto the
          // invoice so overdue follow-up can see it after billing.
          dueDate:
            milestone.dueTrigger === "fixed_date" && milestone.dueDate
              ? milestone.dueDate.toISOString().slice(0, 10)
              : undefined,
          notes: `Payment schedule: ${milestone.label}`,
          lineItems: [
            {
              description: milestone.label,
              quantity: 1,
              unitOfMeasure: "job",
              unitPrice: centsToDollars(amountCents),
              lineTotal: centsToDollars(amountCents),
            },
          ],
        },
        `s102-milestone-${milestone.id}-${randomUUID()}`,
      );
      await this.db.invoice.update({ where: { id: invoice.id }, data: { billingMilestoneId: milestone.id } });
      if (milestone.changeOrderId) {
        // Ledger row in the same transaction as the invoice: estimate-derived
        // invoices now see this change order as billed and skip it. Voiding
        // the invoice releases it again (void rows are excluded from sums).
        await this.db.changeOrderBilling.create({
          data: {
            invoiceId: invoice.id,
            changeOrderId: milestone.changeOrderId,
            billedAmount: centsToDollars(amountCents),
          },
        });
      }
      const updated = await this.db.billingMilestone.update({
        where: { id: milestone.id },
        data: { invoiceId: invoice.id, status: "invoiced" },
      });
      await this.recordMilestoneEvent(orgId, milestone.plan.projectId, "billing_milestone.invoiced", actor.userId, {
        milestoneId: milestone.id,
        invoiceId: invoice.id,
        amountCents,
      });
      return { milestone: await this.milestoneDTO(updated), invoiceId: invoice.id, replayed: false };
    });
  }

  /**
   * Split one unbilled milestone into two rows summing exactly to the
   * original (contractor tap, e.g. progress-billing part of a balance
   * early). The first row keeps the original id/kind; the second is a new
   * milestone inserted right after it (later sortOrders shift by one in
   * the same transaction). Refused for invoiced/paid/waived/void rows,
   * credit adjustments, and change-order adjustments — a CO row is bound
   * 1:1 to the Option A ledger, so splitting it could double-bill the
   * unlinked half through an estimate-derived invoice. Plan total is
   * unchanged by construction; both halves inherit trigger/date/due
   * state, so a due milestone stays due in both halves.
   */
  async splitMilestone(
    milestoneId: string,
    orgId: string,
    input: { firstAmountCents: number; firstLabel?: string; secondLabel?: string },
    actorUserId?: string,
  ): Promise<{ first: BillingMilestoneDTO; second: BillingMilestoneDTO }> {
    return runInDatabaseTransaction(basePrisma, async () => {
      // Serialize splits at the plan level: sibling sortOrder shifts are
      // shared plan state, so locking only the target milestone lets two
      // concurrent splits of different milestones read stale positions
      // and leave duplicate sortOrders. planId is immutable, so reading
      // it before the lock is safe; state is re-read under both locks.
      const located = await this.milestoneOrThrow(milestoneId, orgId);
      await this.lockBillingPlan(located.planId);
      await this.lockMilestone(milestoneId);
      const milestone = await this.milestoneOrThrow(milestoneId, orgId);
      const amountCents = Number(milestone.amountCents);
      if (milestone.changeOrderId) {
        throw new ApiError(409, `Billing milestone "${milestone.label}" is a change-order adjustment and cannot be split`);
      }
      if (amountCents <= 0) {
        throw new ApiError(409, `Billing milestone "${milestone.label}" is a credit adjustment and cannot be split`);
      }
      if (milestone.invoiceId || !["scheduled", "due"].includes(milestone.status)) {
        throw new ApiError(409, `Billing milestone "${milestone.label}" is ${milestone.status} and cannot be split; only scheduled or due, unbilled milestones can be split`);
      }
      const firstAmountCents = input.firstAmountCents;
      if (!Number.isSafeInteger(firstAmountCents) || firstAmountCents <= 0 || firstAmountCents >= amountCents) {
        throw new ApiError(400, "Split amount must be a whole number of cents between 1 and the milestone amount minus 1");
      }
      const firstLabel = splitLabel(input.firstLabel, `${milestone.label} (1 of 2)`);
      const secondLabel = splitLabel(input.secondLabel, `${milestone.label} (2 of 2)`);
      // Shift later rows down one slot so the second half lands directly
      // after the first; descending order avoids transient sort collisions
      // if a unique index is ever added (none exists today).
      const siblings = await this.db.billingMilestone.findMany({
        where: { planId: milestone.planId, orgId, sortOrder: { gt: milestone.sortOrder } },
        select: { id: true, sortOrder: true },
        orderBy: { sortOrder: "desc" },
      });
      for (const sibling of siblings) {
        await this.db.billingMilestone.update({
          where: { id: sibling.id },
          data: { sortOrder: sibling.sortOrder + 1 },
        });
      }
      const first = await this.db.billingMilestone.update({
        where: { id: milestone.id },
        data: { amountCents: BigInt(firstAmountCents), label: firstLabel },
      });
      const second = await this.db.billingMilestone.create({
        data: {
          orgId,
          planId: milestone.planId,
          sortOrder: milestone.sortOrder + 1,
          // A split deposit keeps deposit kind only on the first half so
          // deposit-due badging/priority never double-counts.
          kind: milestone.kind === "deposit" ? "milestone" : milestone.kind,
          label: secondLabel,
          amountCents: BigInt(amountCents - firstAmountCents),
          dueTrigger: milestone.dueTrigger,
          dueDate: milestone.dueDate,
          dueAt: milestone.dueAt,
          status: milestone.status,
          notes: milestone.notes,
        },
      });
      await this.recordMilestoneEvent(orgId, milestone.plan.projectId, "billing_milestone.split", actorUserId, {
        milestoneId: milestone.id,
        secondMilestoneId: second.id,
        originalAmountCents: amountCents,
        firstAmountCents,
        secondAmountCents: amountCents - firstAmountCents,
      });
      return { first: await this.milestoneDTO(first), second: await this.milestoneDTO(second) };
    });
  }

  /**
   * Fixed-date sweep (cron backstop, dark behind
   * PAYMENT_TERMS_FIXED_DATE_CRON_ENABLED): stamps dueAt/status on
   * fixed-date milestones whose date has arrived. Read-time derivation
   * already shows them due; the sweep makes the stored state truthful
   * for status-filtered readers and records the transition. Visibility
   * only (D4) — never creates or sends an invoice. Idempotent and
   * bounded; invoiced rows get dueAt stamped without a status change,
   * mirroring the job-trigger path so voiding restores due.
   */
  async sweepFixedDateMilestones(
    now: Date = new Date(),
    limit = 500,
    orgId?: string,
  ): Promise<{ stampedDue: number; stampedInvoiced: number }> {
    if (!delegatesAvailable(this.db)) return { stampedDue: 0, stampedInvoiced: 0 };
    const take = Math.min(Math.max(Math.trunc(limit) || 500, 1), 1000);
    const rows = await this.db.billingMilestone.findMany({
      where: {
        ...(orgId ? { orgId } : {}),
        dueTrigger: "fixed_date",
        dueDate: { lte: now },
        dueAt: null,
        status: { in: ["scheduled", "invoiced", "partially_paid"] },
        amountCents: { gt: 0n },
      },
      select: { id: true, orgId: true, status: true, dueDate: true, plan: { select: { projectId: true } } },
      orderBy: [{ dueDate: "asc" }, { createdAt: "asc" }],
      take,
    });
    let stampedDue = 0;
    let stampedInvoiced = 0;
    for (const row of rows) {
      const dueAt = row.dueDate ?? now;
      const updated = await this.db.billingMilestone.updateMany({
        where: { id: row.id, orgId: row.orgId, dueAt: null, status: row.status },
        data: row.status === "scheduled" ? { dueAt, status: "due" } : { dueAt },
      });
      if (updated.count !== 1) continue;
      if (row.status === "scheduled") stampedDue += 1;
      else stampedInvoiced += 1;
      await this.recordMilestoneEvent(row.orgId, row.plan.projectId, "billing_milestone.due", undefined, {
        milestoneId: row.id,
        trigger: "fixed_date",
      });
    }
    return { stampedDue, stampedInvoiced };
  }

  /** Contractor marks a milestone due (manual trigger / early visibility). */
  async markMilestoneDue(milestoneId: string, orgId: string, actorUserId?: string): Promise<BillingMilestoneDTO> {
    return runInDatabaseTransaction(basePrisma, async () => {
    await this.lockMilestone(milestoneId);
    const milestone = await this.milestoneOrThrow(milestoneId, orgId);
    if (["waived", "void", "paid"].includes(milestone.status)) {
      throw new ApiError(409, `Billing milestone "${milestone.label}" is ${milestone.status} and cannot be marked due`);
    }
    const updated = await this.db.billingMilestone.update({
      where: { id: milestone.id },
      data: {
        dueAt: milestone.dueAt ?? new Date(),
        status: milestone.invoiceId ? milestone.status : "due",
      },
    });
    await this.recordMilestoneEvent(orgId, milestone.plan.projectId, "billing_milestone.due", actorUserId, {
      milestoneId: milestone.id,
    });
    return this.milestoneDTO(updated);
    });
  }

  /** Waive: contractor-only, reason required, audited; amount stays visible. */
  async waiveMilestone(
    milestoneId: string,
    orgId: string,
    reason: string,
    actorUserId?: string,
  ): Promise<BillingMilestoneDTO> {
    const trimmed = reason?.trim() ?? "";
    if (trimmed.length < 3 || trimmed.length > 500) {
      throw new ApiError(400, "Waiving a milestone requires a reason (3-500 characters)");
    }
    return runInDatabaseTransaction(basePrisma, async () => {
    await this.lockMilestone(milestoneId);
    const milestone = await this.milestoneOrThrow(milestoneId, orgId);
    if (milestone.status === "paid" || milestone.status === "partially_paid") {
      throw new ApiError(409, `Billing milestone "${milestone.label}" has recorded payments and cannot be waived`);
    }
    if (milestone.invoiceId) {
      const invoice = await this.db.invoice.findFirst({
        where: { id: milestone.invoiceId },
        select: { status: true },
      });
      if (invoice && invoice.status !== "void") {
        // Draft included: a live linked draft could still be sent and
        // collected after the waiver, charging a waived milestone.
        throw new ApiError(409, `Void the invoice for "${milestone.label}" before waiving the milestone`);
      }
    }
    const updated = await this.db.billingMilestone.update({
      where: { id: milestone.id },
      data: { status: "waived", waiveReason: trimmed },
    });
    await this.recordMilestoneEvent(orgId, milestone.plan.projectId, "billing_milestone.waived", actorUserId, {
      milestoneId: milestone.id,
      reason: trimmed,
      amountCents: Number(milestone.amountCents),
    });
    return this.milestoneDTO(updated);
    });
  }

  /**
   * Recompute the cached milestone status from its invoice/payments. Called
   * after payment recording and invoice void; derivation is the truth.
   */
  async recomputeForInvoice(invoiceId: string, orgId?: string): Promise<void> {
    if (!delegatesAvailable(this.db)) return;
    const milestone = await this.db.billingMilestone.findFirst({
      where: { invoiceId, ...(orgId ? { orgId } : {}) },
    });
    if (!milestone) return;
    const invoice = await this.db.invoice.findFirst({
      where: { id: invoiceId },
      select: { status: true },
    });
    if (!invoice || invoice.status === "void") {
      await this.clearInvoiceLink(milestone.id, invoiceId);
      await this.db.billingMilestone.update({
        where: { id: milestone.id },
        data: { status: milestone.dueAt ? "due" : "scheduled" },
      });
      return;
    }
    const dto = await this.milestoneDTO(milestone);
    if (dto.status !== milestone.status) {
      await this.db.billingMilestone.update({ where: { id: milestone.id }, data: { status: dto.status } });
    }
  }

  private async clearInvoiceLink(milestoneId: string, invoiceId: string): Promise<void> {
    await this.db.billingMilestone.update({ where: { id: milestoneId }, data: { invoiceId: null } });
    await this.db.invoice.updateMany({
      where: { id: invoiceId, billingMilestoneId: milestoneId },
      data: { billingMilestoneId: null },
    });
  }

  /**
   * D6: an approved change order appends an adjustment milestone to the
   * project's billing plan (negative for credit COs). Paid/invoiced
   * milestones are never re-priced. No plan = no-op (legacy flow untouched).
   * Idempotent per change order via the unique change_order_id.
   */
  async appendChangeOrderAdjustment(input: {
    projectId: string;
    orgId: string;
    changeOrderId: string;
    coNumber: number;
    amount: unknown;
  }): Promise<BillingMilestoneDTO | null> {
    if (!delegatesAvailable(this.db)) return null;
    const amountCents = dollarsToCents(input.amount);
    if (amountCents === null || amountCents === 0) return null;
    return runInDatabaseTransaction(basePrisma, async () => {
      const plan = await this.db.billingPlan.findFirst({
        where: { projectId: input.projectId, orgId: input.orgId },
        orderBy: { acceptedAt: "desc" },
        include: { milestones: true },
      });
      if (!plan) return null;
      // Same plan lock as splits: sibling positions and credit netting
      // are shared plan state and must serialize with split shifts.
      await this.lockBillingPlan(plan.id);
      const existing = await this.db.billingMilestone.findUnique({
        where: { changeOrderId: input.changeOrderId },
      });
      if (existing) return this.milestoneDTO(existing);
      // Lock every milestone row before re-reading: billing locks only
      // the milestone, so the plan lock alone does not serialize a
      // credit against a concurrent billMilestone of an eligible row.
      // Re-read milestone IDs after the plan lock: the pre-lock include
      // can miss a split that committed before the lock was acquired,
      // and that row must be locked before the credit re-read below.
      const currentRows = await this.db.billingMilestone.findMany({
        where: { planId: plan.id },
        select: { id: true },
      });
      for (const row of [...currentRows].sort((a, b) => a.id.localeCompare(b.id))) {
        await this.lockMilestone(row.id);
      }
      // Re-read milestones under the locks; the pre-lock include may be
      // stale against a concurrent split or billing.
      const lockedPlan = await this.db.billingPlan.findFirst({
        where: { id: plan.id, orgId: input.orgId },
        include: { milestones: true },
      });
      const milestones = lockedPlan?.milestones ?? plan.milestones;
      if (amountCents < 0) {
        // Credit change order: net it against eligible unbilled
        // milestones (latest first) so the customer is actually billed
        // less — an unapplied negative row would display a lower plan
        // total while positive milestones still bill in full. The
        // The adjustment row keeps the negative amount with status
        // void (plan totals exclude void rows; amount_cents <> 0 is a
        // database constraint, so no zero-valued rows anywhere). A
        // credit larger than the eligible unbilled balance is refused,
        // never silently dropped.
        let remainingCredit = -amountCents;
        const eligible = milestones
          .filter(
            (row) =>
              !row.invoiceId &&
              !row.changeOrderId &&
              ["scheduled", "due"].includes(row.status) &&
              Number(row.amountCents) > 0,
          )
          .sort((a, b) => b.sortOrder - a.sortOrder);
        const eligibleTotal = eligible.reduce(
          (sum, row) => sum + Number(row.amountCents),
          0,
        );
        if (remainingCredit > eligibleTotal) {
          throw new ApiError(
            409,
            `Credit change order #${input.coNumber} exceeds the unbilled billing-plan balance and cannot be applied`,
          );
        }
        for (const row of eligible) {
          if (remainingCredit <= 0) break;
          const applied = Math.min(remainingCredit, Number(row.amountCents));
          const reduced = Number(row.amountCents) - applied;
          await this.db.billingMilestone.update({
            where: { id: row.id },
            data:
              reduced === 0
                ? {
                    // Fully covered: void with the original amount
                    // retained (zero would violate amount_cents <> 0;
                    // plan totals exclude void rows).
                    status: "void",
                    waiveReason: `Covered by credit change order #${input.coNumber}`,
                  }
                : { amountCents: BigInt(reduced) },
          });
          remainingCredit -= applied;
        }
      }
      const nextSort = milestones.reduce((max, row) => Math.max(max, row.sortOrder), -1) + 1;
      const created = await this.db.billingMilestone.create({
        data: {
          orgId: input.orgId,
          planId: plan.id,
          sortOrder: nextSort,
          kind: "milestone",
          label: `Change order #${input.coNumber}`,
          amountCents: BigInt(amountCents),
          dueTrigger: "manual",
          status: amountCents < 0 ? "void" : "scheduled",
          waiveReason:
            amountCents < 0
              ? `Credit applied to unbilled milestones (change order #${input.coNumber})`
              : null,
          changeOrderId: input.changeOrderId,
        },
      });
      await this.recordMilestoneEvent(input.orgId, input.projectId, "billing_milestone.adjustment_appended", undefined, {
        milestoneId: created.id,
        changeOrderId: input.changeOrderId,
        amountCents,
      });
      return this.milestoneDTO(created);
    });
  }

  /**
   * Fire on_job_start / on_completion triggers from explicit job events
   * (visibility only, D4). Back-links the plan to the job.
   */
  async fireJobTrigger(input: {
    jobId: string;
    projectId: string;
    orgId: string;
    trigger: "on_job_start" | "on_completion";
    at: Date;
  }): Promise<number> {
    if (!delegatesAvailable(this.db)) return 0;
    return runInDatabaseTransaction(basePrisma, async () => {
      return this.fireJobTriggerLocked(input);
    });
  }

  private async fireJobTriggerLocked(input: {
    jobId: string;
    projectId: string;
    orgId: string;
    trigger: "on_job_start" | "on_completion";
    at: Date;
  }): Promise<number> {
    // Scope to the triggering job's own plan: a project can carry jobs
    // converted from two accepted proposals, and a standalone job has no
    // proposal terms at all. Resolve through the job's source proposal
    // (or an established plan.jobId link) — never project recency, which
    // would mark another proposal's milestones due.
    const job = await this.db.job.findFirst({
      where: { id: input.jobId, orgId: input.orgId, projectId: input.projectId },
      select: { id: true, sourceProposalId: true },
    }).catch(() => null);
    if (!job) return 0;
    const plan = await this.db.billingPlan.findFirst({
      where: {
        projectId: input.projectId,
        orgId: input.orgId,
        OR: [
          { jobId: input.jobId },
          ...(job.sourceProposalId ? [{ proposalId: job.sourceProposalId }] : []),
        ],
      },
    });
    if (!plan) return 0;
    if (plan.jobId && plan.jobId !== input.jobId) return 0;
    // Same plan lock as splits/appends: a concurrent split must not
    // insert a second half after this trigger's updateMany snapshot,
    // or that half would stay scheduled with no dueAt forever.
    await this.lockBillingPlan(plan.id);
    if (!plan.jobId) {
      await this.db.billingPlan.update({ where: { id: plan.id }, data: { jobId: input.jobId } });
    }
    const updated = await this.db.billingMilestone.updateMany({
      where: { planId: plan.id, orgId: input.orgId, dueTrigger: input.trigger, status: "scheduled" },
      data: { status: "due", dueAt: input.at },
    });
    // Already-invoiced milestones keep their financial status but still
    // record the trigger: voiding that invoice later must restore due,
    // not scheduled, or the balance vanishes from the due queue.
    const stamped = await this.db.billingMilestone.updateMany({
      where: {
        planId: plan.id,
        orgId: input.orgId,
        dueTrigger: input.trigger,
        status: { in: ["invoiced", "partially_paid"] },
        dueAt: null,
      },
      data: { dueAt: input.at },
    });
    return updated.count + stamped.count;
  }

  /** Org defaults (D5) from OrganizationSettings.settingsJson.paymentTermsDefaults. */
  async getOrgDefaults(orgId: string): Promise<PaymentTermsDefaults | null> {
    const settings = await this.db.organizationSettings.findUnique({
      where: { orgId },
      select: { settingsJson: true },
    });
    const raw = (settings?.settingsJson as Record<string, unknown> | null)?.paymentTermsDefaults;
    if (!raw || typeof raw !== "object") return null;
    const defaults = raw as { rows?: unknown; paymentTermsNote?: unknown };
    if (!Array.isArray(defaults.rows) || defaults.rows.length === 0) return null;
    return {
      rows: defaults.rows as PaymentTermsRowInput[],
      paymentTermsNote: typeof defaults.paymentTermsNote === "string" ? defaults.paymentTermsNote : null,
    };
  }

  async putOrgDefaults(orgId: string, defaults: PaymentTermsDefaults): Promise<PaymentTermsDefaults> {
    // Defaults have no proposal price yet: validate structure with the
    // unpriced derivation (no nominal-price cap on fixed rows) so a broken
    // template is refused at save time, not on the next proposal.
    const derived = deriveAuthoredSchedule(null, { rows: defaults.rows ?? [] });
    // Persist normalized rows (kind/dueTrigger defaults applied) so a
    // deposit saved without dueTrigger hydrates as on_acceptance, not manual.
    const rows: PaymentTermsRowInput[] = derived.rows.map((row) => ({
      kind: row.kind,
      label: row.label,
      basis: row.basis,
      percentBp: row.percentBp,
      fixedCents: row.fixedCents,
      dueTrigger: row.dueTrigger,
      dueDate: row.dueDate,
      notes: row.notes,
    }));
    const note = normalizeNote(defaults.paymentTermsNote);
    // Serialize with the workspace-settings / company-profile writers:
    // same organization-row lock, read-merge-replace inside it, so a
    // concurrent settings save is never silently overwritten.
    return runInDatabaseTransaction(basePrisma, async () => {
      if (typeof this.db.$queryRaw === "function") {
        await this.db.$queryRaw(Prisma.sql`
          SELECT id FROM public.organizations
          WHERE id = CAST(${orgId} AS uuid) FOR UPDATE
        `);
      }
      const existing = await this.db.organizationSettings.findUnique({
        where: { orgId },
        select: { settingsJson: true },
      });
      const settingsJson = {
        ...((existing?.settingsJson as Record<string, unknown> | null) ?? {}),
        paymentTermsDefaults: { rows, paymentTermsNote: note },
      };
      await this.db.organizationSettings.upsert({
        where: { orgId },
        create: { orgId, settingsJson: settingsJson as unknown as Prisma.InputJsonValue },
        update: { settingsJson: settingsJson as unknown as Prisma.InputJsonValue },
      });
      return { rows, paymentTermsNote: note };
    });
  }

  /**
   * Clear org defaults (D5): removes only the paymentTermsDefaults key,
   * preserving every other settings key, under the same organization-row
   * lock as putOrgDefaults. Idempotent — clearing with no defaults (or no
   * settings row) is a no-op, never an error. Existing proposals keep
   * their authored terms; only future prefill stops.
   */
  async deleteOrgDefaults(orgId: string): Promise<void> {
    return runInDatabaseTransaction(basePrisma, async () => {
      if (typeof this.db.$queryRaw === "function") {
        await this.db.$queryRaw(Prisma.sql`
          SELECT id FROM public.organizations
          WHERE id = CAST(${orgId} AS uuid) FOR UPDATE
        `);
      }
      const existing = await this.db.organizationSettings.findUnique({
        where: { orgId },
        select: { settingsJson: true },
      });
      if (!existing) return;
      const settingsJson = { ...((existing.settingsJson as Record<string, unknown> | null) ?? {}) };
      if (!("paymentTermsDefaults" in settingsJson)) return;
      delete settingsJson.paymentTermsDefaults;
      await this.db.organizationSettings.update({
        where: { orgId },
        data: { settingsJson: settingsJson as unknown as Prisma.InputJsonValue },
      });
    });
  }

  private async recordMilestoneEvent(
    orgId: string,
    projectId: string,
    eventType: string,
    actorUserId: string | undefined,
    metadata: Record<string, unknown>,
  ): Promise<void> {
    await this.activityService.record({
      orgId,
      entityType: "project",
      entityId: projectId,
      eventType,
      title: eventType.replaceAll("_", " ").replace(".", " "),
      actorUserId,
      metadata,
    });
  }
}

function splitLabel(label: string | undefined, fallback: string): string {
  const trimmed = label?.trim() ?? "";
  if (!trimmed) return fallback.slice(0, 120);
  if (trimmed.length > 120) throw new ApiError(400, "Milestone label must be 120 characters or fewer");
  return trimmed;
}

function normalizeNote(note: string | null | undefined): string | null {
  if (note === null || note === undefined) return null;
  const trimmed = note.trim();
  if (!trimmed) return null;
  if (trimmed.length > 2000) throw new ApiError(400, "Payment terms note must be 2000 characters or fewer");
  return trimmed;
}

function initialDueAt(row: DerivedPaymentRow, acceptedAt: Date): Date | null {
  if (row.dueTrigger === "on_acceptance") return acceptedAt;
  if (row.dueTrigger === "fixed_date" && row.dueDate) {
    const due = new Date(`${row.dueDate}T00:00:00.000Z`);
    return due.getTime() <= acceptedAt.getTime() ? due : null;
  }
  return null;
}

/** Milestone status derivation — the truth behind the cached column. */
export function deriveMilestoneStatus(input: {
  storedStatus: string;
  amountCents: number;
  paidCents: number;
  invoiceId: string | null;
  dueAt: Date | null;
  dueTrigger: string;
  dueDate: Date | null;
  now?: Date;
}): MilestoneStatus {
  if (input.storedStatus === "waived" || input.storedStatus === "void") {
    return input.storedStatus;
  }
  if (input.amountCents > 0 && input.paidCents >= input.amountCents) return "paid";
  if (input.paidCents > 0) return "partially_paid";
  if (input.invoiceId) return "invoiced";
  if (input.dueAt) return "due";
  if (input.dueTrigger === "fixed_date" && input.dueDate) {
    const now = input.now ?? new Date();
    if (input.dueDate.getTime() <= now.getTime()) return "due";
  }
  return "scheduled";
}
