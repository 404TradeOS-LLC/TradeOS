import { createHash, randomUUID } from "node:crypto";
import { Prisma } from "../../generated/prisma/client";
import { basePrisma, prisma } from "../../db/client";
import { runInDatabaseTransaction } from "../../db/requestSession";
import { ApiError } from "../../backend/middleware/errorHandler";
import { ActivityTimelineService } from "../intelligence/service";
import { hasPermission, legacyInvoiceStatusMap, normalizeEstimateStatus, normalizeInvoiceStatus, normalizeProposalStatus } from "../../domain/contracts";
import { renderInvoicePdf } from "./pdf";
import { getDocumentBrand, getOrganizationEstimatorDefault, resolveOrganizationCompanyName } from "../documents/branding";
import {
  documentEstimatorFromSnapshot,
  estimatorOverrideForStorage,
  estimatorOverrideFromJson,
  estimatorOverrideToDto,
  freezeDocumentEstimator,
  resolveDocumentEstimator,
} from "../documents/estimator";
import { formatDocumentCurrency, formatDocumentDate } from "../documents/format";
import {
  assertDocumentEmailConfigured,
  capDocumentEmailLines,
  DocumentEmailNotConfiguredError,
  enqueueDocumentEmail,
} from "../email/documentDelivery";
import { loadOrganizationPdfLogo } from "../documents/pdf-logo-storage";
import { clampQueueLimit, decodeUpdatedAtCursor, encodeUpdatedAtCursor, QueuePage } from "../shared/pagination";
import { expandCanonicalStatusFilter } from "../shared/statusFilter";
import {
  BillingCapOverrideInput,
  CreateInvoiceInput,
  InvoiceContractRelationDTO,
  InvoiceDTO,
  InvoiceDeliveryDTO,
  InvoiceDocument,
  InvoiceLineItemDTO,
  InvoiceLineItemInput,
  InvoiceQueueFilters,
  InvoiceQueueItemDTO,
  UpdateInvoiceInput,
} from "./types";
import { calculateInvoiceFinancials, resolveInvoiceContractRelation, toInvoicePaymentDTO } from "./presentation";
import { changeOrderPreviewCharge } from "../../domain/changeOrderBilling";
import {
  BILLING_CAP_BASIS_LABELS,
  BillingCapBasis,
  BillingCapEvaluation,
  dollarsToBillingCents,
  evaluateBillingCap,
  formatBillingCents,
} from "../../domain/billingCap";

export class InvoicesService {
  private readonly activityService = new ActivityTimelineService();

  /**
   * Replay a committed create without repricing or recording another event.
   * Both the replay and insert stay in the request's tenant-scoped transaction.
   */
  async createWithIdempotency(input: CreateInvoiceInput, key: string): Promise<{ invoice: InvoiceDTO; replayed: boolean }> {
    assertInvoiceWriteAccess(input.actorRole);
    const type = input.type ?? "full";
    assertFiniteLineItems(input.lineItems);
    // Notes join the hash only when present, so a request committed before
    // the notes field existed replays identically after deployment instead
    // of 409ing on a changed serialization.
    const normalizedNotes = normalizeInvoiceNotes(input.notes);
    // Same present-only rule as notes: a pre-cap request replays identically,
    // while adding/removing an override reason is a different request.
    const overrideReason = normalizeBillingCapOverrideReason(input.billingCapOverride);
    const hash = createHash("sha256").update(JSON.stringify({
      estimateId: input.estimateId ?? null,
      proposalId: input.proposalId ?? null,
      type,
      percentComplete: type === "progress" ? input.percentComplete ?? null : null,
      dueDate: toValidDueDate(input.dueDate)?.toISOString() ?? null,
      ...(normalizedNotes === null ? {} : { notes: normalizedNotes }),
      ...(overrideReason === null ? {} : { billingCapOverrideReason: overrideReason }),
      ...(input.estimatorOverride == null ? {} : { estimatorOverride: estimatorOverrideForStorage(input.estimatorOverride) }),
      lineItems: input.lineItems?.map(({ description, quantity, unitOfMeasure, unitPrice, lineTotal }) =>
        [description, quantity, unitOfMeasure, unitPrice, lineTotal ?? null]) ?? null,
    })).digest("hex");

    return runInDatabaseTransaction(basePrisma, async (tx) => {
      const project = await prisma.project.findFirst({ where: { id: input.projectId, orgId: input.orgId } });
      if (!project) throw new ApiError(404, `Project ${input.projectId} not found`);
      // Serialize same-project creates BEFORE the replay check: a concurrent
      // same-key request must wait for the winner to commit, then replay it,
      // instead of missing the replay and failing pricing/cap checks.
      await this.lockProjectForBilling(input.projectId);

      const replay = async () => {
        const row = await prisma.invoice.findFirst({
          where: { projectId: input.projectId, project: { orgId: input.orgId }, createRequestKey: key },
          select: { id: true, createRequestHash: true },
        });
        if (!row) return null;
        if (row.createRequestHash !== hash) {
          throw new ApiError(409, "This invoice request key was already used with different details. Check the project invoices before starting another draft.");
        }
        return { invoice: await this.getById(row.id, input.orgId), replayed: true as const };
      };

      const existing = await replay();
      if (existing) return existing;

      // The losing insert may hit either the request-key or invoice-number
      // unique index. Roll back before looking for a committed same-key winner.
      const savepoint = `invoice_create_${randomUUID().replace(/-/g, "")}`;
      await tx.$executeRawUnsafe(`SAVEPOINT "${savepoint}"`);
      let invoice: InvoiceDTO;
      try {
        invoice = await this.create(input, { key, hash });
      } catch (error) {
        await tx.$executeRawUnsafe(`ROLLBACK TO SAVEPOINT "${savepoint}"`);
        await tx.$executeRawUnsafe(`RELEASE SAVEPOINT "${savepoint}"`);
        if (error && typeof error === "object" && "code" in error && error.code === "P2002") {
          const concurrent = await replay();
          if (concurrent) return concurrent;
        }
        throw error;
      }
      await tx.$executeRawUnsafe(`RELEASE SAVEPOINT "${savepoint}"`);
      return { invoice, replayed: false };
    });
  }

  async create(input: CreateInvoiceInput, request?: { key: string; hash: string }): Promise<InvoiceDTO> {
    assertInvoiceWriteAccess(input.actorRole);
    const project = await prisma.project.findFirst({ where: { id: input.projectId, orgId: input.orgId } });
    if (!project) throw new ApiError(404, `Project ${input.projectId} not found`);

    const type = input.type ?? "full";
    if (
      type === "progress" &&
      (input.percentComplete == null || !Number.isFinite(input.percentComplete) || input.percentComplete <= 0 || input.percentComplete > 100)
    ) {
      throw new ApiError(400, "percentComplete (0-100] is required for progress invoices");
    }
    assertFiniteLineItems(input.lineItems);
    const dueDate = toValidDueDate(input.dueDate);
    // Serialize creates on this project before pricing: the cumulative
    // billing cap (and the change-order remaining amounts pricing reads)
    // are check-then-insert, so two concurrent creates must not both pass
    // against the same prior-billed sum. Inside the request/idempotency
    // transaction the lock holds to commit.
    await this.lockProjectForBilling(input.projectId);

    const pricingProposal = await this.resolvePricingProposal(input);
    // A caller that sends only the accepted proposalId prices from that
    // proposal: its linked estimate supplies the lines the final price is
    // allocated across, so derive estimateId from the proposal when the
    // caller omitted it (Dec 14 lifecycle: proposal-only create 409'd with
    // "not linked to estimate undefined"). Derivation requires the
    // proposal to be named explicitly: a projectId-only request must not
    // silently price from whatever accepted proposal happens to be latest
    // on the project — it keeps the previous 400. Manual line items are
    // the caller's own pricing, so they never inherit the proposal's
    // estimate — an estimate-linked draft's lines are not directly
    // editable.
    const effectiveInput: CreateInvoiceInput =
      input.proposalId && !input.estimateId && !input.lineItems?.length && pricingProposal?.estimateId
        ? { ...input, estimateId: pricingProposal.estimateId }
        : input;
    const pricing = await this.resolveLineItems(effectiveInput, type, pricingProposal?.finalPrice);
    const lineItems = pricing.lineItems;
    if (lineItems.length === 0) throw new ApiError(400, "Invoice requires lineItems or an estimateId");

    const amount = roundCurrency(pricing.amount);
    const taxAmount = roundCurrency(pricing.taxAmount);
    const subtotal = roundCurrency(amount - taxAmount);
    // Cumulative billing cap (audit finding 10): progress + full invoices
    // against one estimate/contract may not exceed basis + approved
    // change orders without an explicit recorded override.
    const capOverride = await this.assertWithinBillingCap({
      orgId: input.orgId,
      projectId: input.projectId,
      actorUserId: input.actorUserId,
      basis: await this.resolveBillingCapBasis({
        orgId: input.orgId,
        projectId: input.projectId,
        estimateId: effectiveInput.estimateId,
        proposalId: pricingProposal?.id ?? input.proposalId,
        estimateBasis: pricing.estimateCapBasis,
        proposalFinalPrice: pricingProposal?.finalPrice,
      }),
      invoiceCents: dollarsToBillingCents(amount) ?? 0,
      override: input.billingCapOverride,
    });
    const nextNumber = (await prisma.invoice.aggregate({ where: { projectId: input.projectId }, _max: { invoiceNumber: true } }))._max
      .invoiceNumber ?? 0;

    const row = await prisma.invoice.create({
      data: {
        projectId: input.projectId,
        estimateId: effectiveInput.estimateId,
        proposalId: pricingProposal?.id ?? input.proposalId,
        invoiceNumber: nextNumber + 1,
        ...(request ? { createRequestKey: request.key, createRequestHash: request.hash } : {}),
        type,
        percentComplete: type === "progress" ? input.percentComplete : undefined,
        amount,
        subtotal,
        taxPct: pricing.taxPct,
        taxAmount,
        dueDate,
        notes: normalizeInvoiceNotes(input.notes),
        estimatorOverrideJson: estimatorOverrideForStorage(input.estimatorOverride) ?? undefined,
        ...(capOverride ? billingCapOverrideColumns(capOverride, input.actorUserId) : {}),
        lineItems: {
          create: lineItems.map((li, index) => ({
            description: li.description,
            quantity: li.quantity,
            unitOfMeasure: li.unitOfMeasure,
            unitPrice: li.unitPrice,
            lineTotal: li.lineTotal ?? roundCurrency(li.quantity * li.unitPrice),
            sortOrder: index,
          })),
        },
        // Option A ledger: one row per billed change order, written in the
        // same nested create as the invoice — the invoice and its billing
        // record commit or roll back together.
        ...(pricing.changeOrderBillings?.length
          ? { changeOrderBillings: { create: pricing.changeOrderBillings } }
          : {}),
      },
    });
    await this.recordDeliveryEvent({
      orgId: input.orgId,
      invoiceId: row.id,
      projectId: row.projectId,
      actorUserId: input.actorUserId,
      eventType: "invoice.created",
      metadata: {
        invoiceNumber: row.invoiceNumber,
        type: row.type,
        amount,
        ...(pricing.changeOrderIds?.length ? { changeOrderIds: pricing.changeOrderIds } : {}),
        ...(capOverride ? { billingCapOverride: billingCapOverrideMetadata(capOverride) } : {}),
      },
    });
    if (capOverride) {
      await this.recordBillingCapOverrideEvent({
        orgId: input.orgId,
        invoiceId: row.id,
        projectId: row.projectId,
        actorUserId: input.actorUserId,
        invoiceNumber: row.invoiceNumber,
        evaluation: capOverride,
      });
    }
    return this.getById(row.id, input.orgId);
  }

  /**
   * Draft-only invoice edit. Line replacement is restricted to manual
   * (estimate-less) full invoices: estimate-derived lines are an allocation
   * of the estimate's persisted sell total, so hand-editing them would
   * silently break the estimate/invoice reconciliation; progress lines are
   * already scaled by percentComplete, and the unscaled base is not stored,
   * so there is nothing correct to re-scale from. Progress and
   * estimate-linked drafts support due-date-only edits. All writes run
   * through the request-scoped RLS transaction, exactly like create().
   */
  async update(input: UpdateInvoiceInput): Promise<InvoiceDTO & { lineItems: InvoiceLineItemDTO[] }> {
    assertInvoiceWriteAccess(input.actorRole);
    // DATA-3: the whole edit runs in one transaction under the project
    // billing lock + invoice row lock, and every check reads the row
    // after the locks — a concurrent send/void/payment/edit serializes
    // instead of interleaving between the draft check and the write.
    return runInDatabaseTransaction(basePrisma, async () => {
    await this.lockProjectAndInvoiceForBilling(input.id, input.orgId);
    const row = await this.findOrThrow(input.id, input.orgId);
    if (row.status !== "draft") throw new ApiError(409, `Invoice ${input.id} cannot be edited once it leaves draft`);
    const rawLines = input.lineItems;
    if (rawLines === undefined && input.dueDate === undefined && input.notes === undefined && input.estimatorOverride === undefined) {
      throw new ApiError(400, "Nothing to update on this invoice");
    }
    if (rawLines !== undefined) {
      if (row.estimateId) {
        throw new ApiError(409, `Invoice ${input.id} is priced from an estimate and its lines cannot be edited directly`);
      }
      if (row.type === "progress") {
        throw new ApiError(409, `Invoice ${input.id} is a progress invoice and its scaled lines cannot be edited directly`);
      }
      if (rawLines.length === 0) throw new ApiError(400, "Invoice requires at least one line item");
    }
    assertFiniteLineItems(rawLines);
    // DATA-2: one cent normalization feeds the milestone check, the
    // billing-cap check, the header amount, and the persisted lines.
    const normalized = rawLines !== undefined ? normalizeManualLineItems(rawLines) : null;
    const newLines = normalized?.lineItems;
    if (normalized) {
      // S102: a milestone-linked draft bills the frozen milestone amount.
      // Line edits that keep that exact total (e.g. a description fix) are
      // fine; changing the amount would leave the milestone balance
      // permanently unreconciled, so refuse before touching any lines.
      await this.assertMilestoneAmount(row, normalized.amount);
    }
    // Cumulative billing cap: a line edit may not push cumulative
    // invoicing past estimate/contract + approved change orders without
    // the same explicit override create() requires. Checked under the
    // project lock, before any line is touched, so a refused edit
    // leaves the draft intact and concurrent edits cannot both pass
    // against the same prior-billed sum.
    let capOverride: (BillingCapEvaluation & { reason: string }) | null = null;
    if (normalized) {
      capOverride = await this.assertWithinBillingCap({
        orgId: input.orgId,
        projectId: row.projectId,
        actorUserId: input.actorUserId,
        basis: await this.resolveBillingCapBasis({
          orgId: input.orgId,
          projectId: row.projectId,
          estimateId: row.estimateId ?? undefined,
          proposalId: row.proposalId ?? undefined,
        }),
        invoiceCents: dollarsToBillingCents(normalized.amount) ?? 0,
        excludeInvoiceId: row.id,
        existingOverrideOverageCents:
          row.billingCapOverrideOverageCents != null ? Number(row.billingCapOverrideOverageCents) : null,
        override: input.billingCapOverride,
      });
    }

    const previousAmount = Number(row.amount);
    let amount = previousAmount;
    let subtotal = Number(row.subtotal);
    let taxPct = Number(row.taxPct);
    let taxAmount = Number(row.taxAmount);
    if (normalized) {
      // Same direct-line pricing as create(): no estimate, no tax.
      amount = normalized.amount;
      taxPct = 0;
      taxAmount = 0;
      subtotal = amount;
    }

    const data: {
      amount?: number; subtotal?: number; taxPct?: number; taxAmount?: number;
      dueDate?: Date | null; notes?: string | null;
      estimatorOverrideJson?: Exclude<ReturnType<typeof estimatorOverrideForStorage>, null | undefined> | typeof Prisma.DbNull;
    } & Partial<ReturnType<typeof billingCapOverrideColumns>> = {};
    if (normalized) {
      data.amount = amount;
      data.subtotal = subtotal;
      data.taxPct = taxPct;
      data.taxAmount = taxAmount;
      if (capOverride) Object.assign(data, billingCapOverrideColumns(capOverride, input.actorUserId));
    }
    if (input.dueDate !== undefined) data.dueDate = toValidDueDate(input.dueDate) ?? null;
    if (input.notes !== undefined) data.notes = normalizeInvoiceNotes(input.notes);
    if (input.estimatorOverride !== undefined) {
      data.estimatorOverrideJson = estimatorOverrideForStorage(input.estimatorOverride) ?? Prisma.DbNull;
    }
    // Conditional header write first: if the invoice left draft despite
    // the locks (a writer outside the lock idiom), zero rows match and
    // the transaction rolls back before any line is replaced.
    const header = await prisma.invoice.updateMany({
      where: { id: row.id, status: "draft", project: input.orgId ? { orgId: input.orgId } : undefined },
      data,
    });
    if (header.count !== 1) {
      throw new ApiError(409, `Invoice ${input.id} cannot be edited once it leaves draft`);
    }
    if (newLines !== undefined) {
      await prisma.invoiceLineItem.deleteMany({ where: { invoiceId: row.id } });
      await prisma.invoiceLineItem.createMany({
        data: newLines.map((li, index) => ({
          invoiceId: row.id,
          description: li.description,
          quantity: li.quantity,
          unitOfMeasure: li.unitOfMeasure,
          unitPrice: li.unitPrice,
          lineTotal: li.lineTotal,
          sortOrder: index,
        })),
      });
    }
    await this.recordDeliveryEvent({
      orgId: input.orgId ?? row.project.orgId ?? undefined,
      invoiceId: row.id,
      projectId: row.projectId,
      actorUserId: input.actorUserId,
      eventType: "invoice.updated",
      metadata: {
        previousAmount, newAmount: amount, invoiceNumber: row.invoiceNumber,
        ...(capOverride ? { billingCapOverride: billingCapOverrideMetadata(capOverride) } : {}),
      },
    });
    if (capOverride) {
      await this.recordBillingCapOverrideEvent({
        orgId: input.orgId ?? row.project.orgId ?? undefined,
        invoiceId: row.id,
        projectId: row.projectId,
        actorUserId: input.actorUserId,
        invoiceNumber: row.invoiceNumber,
        evaluation: capOverride,
      });
    }
    return this.getById(row.id, input.orgId);
    });
  }

  async listByProject(projectId: string, orgId?: string): Promise<InvoiceDTO[]> {
    const rows = await prisma.invoice.findMany({
      where: { projectId, project: orgId ? { orgId } : undefined },
      include: {
        payments: {
          where: { status: "recorded" },
          orderBy: [{ paymentDate: "desc" }, { createdAt: "desc" }],
          include: { refunds: { where: { status: "succeeded" }, select: { amountCents: true, status: true } } },
        },
        deliveries: { orderBy: { occurredAt: "desc" } },
      },
      orderBy: { invoiceNumber: "asc" },
    });
    const contractRelation = await this.resolveProjectContractRelation(projectId, orgId);
    return rows.map((row) => toInvoiceDTO(row, contractRelation));
  }

  /**
   * Contract relation for invoices on one project, tenant-scoped through
   * the project (contracts carry no orgId of their own), same shape as
   * the invoice reads above. Selection rule: see
   * resolveInvoiceContractRelation.
   */
  private async resolveProjectContractRelation(
    projectId: string,
    orgId?: string
  ): Promise<InvoiceContractRelationDTO> {
    const contracts = await prisma.contract.findMany({
      where: { projectId, project: orgId ? { orgId } : undefined },
      select: { id: true, status: true, signedAt: true, createdAt: true },
    });
    return resolveInvoiceContractRelation(contracts);
  }

  /**
   * Organization-wide, newest-activity-first invoice queue. `paidAmount`/
   * `balanceDue` have no stored column — Invoice only carries its own
   * `amount`; payments are recorded separately on `Payment` rows read
   * elsewhere (e.g. the Revenue-This-Week ledger) — so the `unpaid`/
   * `overdue`/`partiallyPaid` predicates need the paid-amount aggregate
   * evaluated in SQL before pagination, not filtered in memory after a
   * plain Prisma fetch. `$queryRaw` runs through the same `prisma` proxy
   * every other service call uses, so it still executes inside the active
   * request-scoped RLS transaction/session when one is active.
   */
  async listOrganizationQueue(filters: InvoiceQueueFilters): Promise<QueuePage<InvoiceQueueItemDTO>> {
    const limit = clampQueueLimit(filters.limit);
    const voidedRawStatuses = expandCanonicalStatusFilter(["voided"], legacyInvoiceStatusMap);

    const conditions: Prisma.Sql[] = [Prisma.sql`TRUE`];
    if (filters.statuses?.length) {
      const rawStatuses = expandCanonicalStatusFilter(filters.statuses, legacyInvoiceStatusMap);
      conditions.push(Prisma.sql`status IN (${Prisma.join(rawStatuses)})`);
    }
    if (filters.sent === true) conditions.push(Prisma.sql`sent_at IS NOT NULL`);
    if (filters.sent === false) conditions.push(Prisma.sql`sent_at IS NULL`);
    if (filters.overdue === true) {
      conditions.push(Prisma.sql`due_date IS NOT NULL AND due_date < now() AND balance_due > 0 AND status NOT IN (${Prisma.join(followUpExcludedRawStatuses(voidedRawStatuses))})`);
    }
    if (filters.partiallyPaid === true) {
      conditions.push(Prisma.sql`paid_amount > 0 AND balance_due > 0 AND status NOT IN (${Prisma.join(followUpExcludedRawStatuses(voidedRawStatuses))})`);
    }
    if (filters.unpaid === true) {
      conditions.push(Prisma.sql`balance_due > 0 AND status NOT IN (${Prisma.join(followUpExcludedRawStatuses(voidedRawStatuses))})`);
    }
    if (filters.updatedAfter) conditions.push(Prisma.sql`updated_at >= ${new Date(filters.updatedAfter)}`);
    if (filters.updatedBefore) conditions.push(Prisma.sql`updated_at <= ${new Date(filters.updatedBefore)}`);

    // filterWhere excludes the cursor predicate so the count query reflects
    // the exact total for the filter — pageWhere adds the cursor only to the
    // rows query.
    const filterWhere = Prisma.join(conditions, " AND ");
    let pageWhere = filterWhere;
    if (filters.cursor) {
      const cursor = decodeUpdatedAtCursor(filters.cursor);
      pageWhere = Prisma.join(
        [...conditions, Prisma.sql`(updated_at < ${cursor.updatedAt} OR (updated_at = ${cursor.updatedAt} AND id < ${cursor.id}::uuid))`],
        " AND "
      );
    }

    const cte = Prisma.sql`
      with queue as (
        select
          i.id,
          i.project_id,
          i.invoice_number,
          i.status,
          i.amount,
          i.due_date,
          i.sent_at,
          i.updated_at,
          p.name as project_name,
          c.name as customer_name,
          greatest(coalesce(pt.paid_amount, 0), 0) as paid_amount,
          case
            when i.status = 'paid' then 0
            else greatest(i.amount - greatest(coalesce(pt.paid_amount, 0), 0), 0)
          end as balance_due
        from invoices i
        join projects p on p.id = i.project_id
        left join customers c on c.id = p.customer_id
        left join (
          select
            p.invoice_id,
            sum(p.amount) - coalesce(sum(r.refunded_cents), 0) / 100.0 as paid_amount
          from payments p
          left join (
            select payment_id, sum(amount_cents) as refunded_cents
            from payment_refunds
            where org_id = ${filters.orgId}::uuid and status = 'succeeded'
            group by payment_id
          ) r on r.payment_id = p.id
          where p.org_id = ${filters.orgId}::uuid and p.status = 'recorded'
          group by p.invoice_id
        ) pt on pt.invoice_id = i.id
        where p.org_id = ${filters.orgId}::uuid
      )
    `;

    const [rows, totalRows] = await Promise.all([
      prisma.$queryRaw<InvoiceQueueRawRow[]>(Prisma.sql`
        ${cte}
        select * from queue
        where ${pageWhere}
        order by updated_at desc, id desc
        limit ${limit}
      `),
      prisma.$queryRaw<Array<{ count: bigint }>>(Prisma.sql`
        ${cte}
        select count(*)::bigint as count from queue
        where ${filterWhere}
      `),
    ]);

    const items = rows.map(toInvoiceQueueItemDTO);
    await this.enrichQueueMilestones(items, filters.orgId);
    const last = rows[rows.length - 1];
    const nextCursor = rows.length === limit && last ? encodeUpdatedAtCursor({ updatedAt: last.updated_at, id: last.id }) : null;

    return { items, total: Number(totalRows[0]?.count ?? 0), nextCursor };
  }

  /**
   * S102 queue visibility: label invoices that bill a schedule milestone
   * (deposit called out). A separate best-effort read keeps the explicit-
   * column queue SQL working while a database still lags the additive
   * S102 migration — missing table/delegate yields null labels, never a
   * broken queue.
   */
  private async enrichQueueMilestones(items: InvoiceQueueItemDTO[], orgId: string): Promise<void> {
    if (items.length === 0) return;
    const delegate = (prisma as unknown as Record<string, unknown>).billingMilestone as
      | { findMany?: unknown }
      | undefined;
    if (!delegate || typeof delegate.findMany !== "function") return;
    try {
      const milestones = await prisma.billingMilestone.findMany({
        where: { orgId, invoiceId: { in: items.map((item) => item.id) } },
        select: { id: true, invoiceId: true, kind: true, label: true },
      });
      const byInvoiceId = new Map(milestones.map((milestone) => [milestone.invoiceId, milestone]));
      for (const item of items) {
        const milestone = byInvoiceId.get(item.id);
        if (!milestone) continue;
        item.billingMilestoneId = milestone.id;
        item.milestoneKind = milestone.kind as InvoiceQueueItemDTO["milestoneKind"];
        item.milestoneLabel = milestone.label;
      }
    } catch {
      // Queue remains usable before the S102 migration lands.
    }
  }

  async getById(id: string, orgId?: string): Promise<InvoiceDTO & { lineItems: InvoiceLineItemDTO[] }> {
    const row = await prisma.invoice.findFirst({
      where: { id, project: orgId ? { orgId } : undefined },
      include: {
        lineItems: { orderBy: { sortOrder: "asc" } },
        payments: {
          where: { status: "recorded" },
          orderBy: [{ paymentDate: "desc" }, { createdAt: "desc" }],
          include: { refunds: { where: { status: "succeeded" }, select: { amountCents: true, status: true } } },
        },
        deliveries: { orderBy: { occurredAt: "desc" } },
        project: { select: { orgId: true } },
      },
    });
    if (!row) throw new ApiError(404, `Invoice ${id} not found`);
    const contractRelation = await this.resolveProjectContractRelation(row.projectId, orgId);
    const dto = toInvoiceDTO(row, contractRelation);
    // D10 display resolution for office + portal: frozen at send wins;
    // legacy/draft rows fall through override > Settings default,
    // exactly what the PDF prints.
    dto.estimator = resolveDocumentEstimator({
      frozen: documentEstimatorFromSnapshot(row.estimatorFrozenJson as Record<string, unknown> | null),
      override: estimatorOverrideFromJson(row.estimatorOverrideJson),
      settingsDefault: await getOrganizationEstimatorDefault(orgId ?? row.project.orgId ?? undefined),
    });
    return { ...dto, lineItems: row.lineItems.map(toLineItemDTO) };
  }

  async getPdf(id: string, orgId?: string): Promise<InvoiceDocument> {
    const row = await prisma.invoice.findFirst({
      where: { id, project: orgId ? { orgId } : undefined },
      include: {
        lineItems: { orderBy: { sortOrder: "asc" } },
        payments: {
          where: { status: "recorded" },
          orderBy: [{ paymentDate: "desc" }, { createdAt: "desc" }],
          include: { refunds: { where: { status: "succeeded" }, select: { amountCents: true, status: true } } },
        },
        project: { include: { customer: true, organization: true } },
      },
    });
    if (!row) throw new ApiError(404, `Invoice ${id} not found`);

    // An invoice derived from an accepted proposal carries that proposal's
    // configured company name (beta item #3): the contractor corrected the
    // name on the proposal form, and the invoice PDF must print the same
    // name instead of the bare organization record name. Without a linked
    // proposal the organization name stands, as before.
    const linkedProposal = row.proposalId
      ? await prisma.proposal.findFirst({
          where: { id: row.proposalId, projectId: row.projectId, project: orgId ? { orgId } : undefined },
          select: { companyName: true },
        })
      : null;
    const brand = await getDocumentBrand(orgId, linkedProposal?.companyName ?? row.project.organization?.name ?? "Your Company Name");
    const logoImage = await loadOrganizationPdfLogo(orgId);
    const financials = calculateInvoiceFinancials(row.amount, row.status, row.payments);
    const buffer = await renderInvoicePdf(
      {
        id: row.id,
        invoiceNumber: row.invoiceNumber,
        type: row.type,
        status: row.status,
        amount: Number(row.amount),
        subtotal: Number(row.subtotal),
        taxPct: Number(row.taxPct),
        taxAmount: Number(row.taxAmount),
        dueDate: row.dueDate,
        notes: row.notes,
        createdAt: row.createdAt,
        percentComplete: row.percentComplete ? Number(row.percentComplete) : null,
        project: row.project,
        lineItems: row.lineItems.map((li) => ({
          description: li.description,
          quantity: Number(li.quantity),
          unitOfMeasure: li.unitOfMeasure,
          unitPrice: Number(li.unitPrice),
          lineTotal: Number(li.lineTotal),
        })),
        paidAmount: financials.paidAmount,
        balanceDue: financials.balanceDue,
      },
      {
        brand,
        logoImage,
        estimator: estimatorOverrideFromJson(row.estimatorOverrideJson),
        frozenEstimator: documentEstimatorFromSnapshot(row.estimatorFrozenJson as Record<string, unknown> | null),
      }
    );

    return {
      buffer,
      filename: `invoice-${row.project.name.replace(/\s+/g, "-").toLowerCase()}-${row.invoiceNumber}.pdf`,
      contentType: "application/pdf",
    };
  }

  async send(id: string, orgId?: string, actorUserId?: string, actorRole?: string): Promise<InvoiceDTO> {
    assertInvoiceWriteAccess(actorRole);
    // DATA-3: one transaction under the project billing lock + invoice
    // row lock. The draft check, milestone/cap checks, amount, lines,
    // status transition, and outbox payload all read/write the same
    // locked state — a concurrent edit cannot change the issued amount
    // after the checks, and the email can never disagree with the
    // invoice it announces.
    return runInDatabaseTransaction(basePrisma, async () => {
    await this.lockProjectAndInvoiceForBilling(id, orgId);
    const row = await this.findOrThrow(id, orgId);
    if (row.status !== "draft") throw new ApiError(409, `Invoice ${id} has already been sent`);
    // S102: never send a milestone-linked invoice at other than the frozen
    // milestone amount (covers drafts edited before the update guard).
    await this.assertMilestoneAmount(row, Number(row.amount));
    // Cumulative billing cap at the send boundary: drafts created before
    // the cap existed (or before another invoice consumed the remaining
    // cap) must not go to the customer over the cap. An override recorded
    // at create/edit covers its authorized overage; anything beyond it
    // refuses here — void and recreate with an override reason, or void
    // the invoice that consumed the cap. Under the project lock, so the
    // prior-billed sum cannot move between check and transition.
    await this.assertWithinBillingCap({
      orgId: orgId ?? row.project.orgId ?? "",
      projectId: row.projectId,
      actorUserId,
      basis: await this.resolveBillingCapBasis({
        orgId: orgId ?? row.project.orgId ?? "",
        projectId: row.projectId,
        estimateId: row.estimateId ?? undefined,
        proposalId: row.proposalId ?? undefined,
      }),
      invoiceCents: dollarsToBillingCents(Number(row.amount)) ?? 0,
      excludeInvoiceId: row.id,
      existingOverrideOverageCents:
        row.billingCapOverrideOverageCents != null ? Number(row.billingCapOverrideOverageCents) : null,
    });
    // Real email delivery (Lane 1): never flip to "sent" with no recipient
    // or no durable delivery path — the status must mean an email was
    // queued to the customer through the S074 outbox. Both refusals run
    // before any mutation, so the draft is untouched.
    const recipientEmail = row.project.customer?.email?.trim();
    if (!recipientEmail) {
      throw new ApiError(409, `Link a customer with an email address to this project before sending invoice ${id}`);
    }
    const effectiveOrgId = orgId ?? row.project.orgId ?? undefined;
    if (!effectiveOrgId) throw new ApiError(500, `Invoice ${id} is missing organization scope`);
    try {
      assertDocumentEmailConfigured();
    } catch (error) {
      if (error instanceof DocumentEmailNotConfiguredError) throw new ApiError(503, error.message);
      throw error;
    }
    // Lines read under the same locks, before the transition: the
    // outbox payload is built from exactly the state being issued.
    const lineItems = await prisma.invoiceLineItem.findMany({
      where: { invoiceId: row.id },
      orderBy: { sortOrder: "asc" },
      select: { description: true, lineTotal: true },
    });
    const sentAt = new Date();
    // D10: freeze override > Settings default inside the send
    // transition, under the billing locks — a later Settings or
    // override edit must never rewrite the issued invoice (PDF or
    // portal). Frozen null = issued with no estimator, suppresses.
    const frozenEstimator = freezeDocumentEstimator({
      override: estimatorOverrideFromJson(row.estimatorOverrideJson),
      settingsDefault: await getOrganizationEstimatorDefault(effectiveOrgId),
    });
    const updated = await prisma.invoice.updateMany({
      where: { id, status: "draft", project: orgId ? { orgId } : undefined },
      data: { status: "sent", sentAt, estimatorFrozenJson: { estimator: frozenEstimator } },
    });
    if (updated.count !== 1) throw new ApiError(409, `Invoice ${id} has already been sent`);
    const companyName = await resolveOrganizationCompanyName(effectiveOrgId);
    const capped = capDocumentEmailLines(
      lineItems.map((line) => ({
        description: line.description,
        amountLabel: formatDocumentCurrency(Number(line.lineTotal)),
      })),
    );
    // Atomic with the status transition (same transaction): if the
    // enqueue fails, the whole send rolls back and the invoice stays draft.
    const outbox = await enqueueDocumentEmail({
      kind: "invoice_sent",
      orgId: effectiveOrgId,
      to: recipientEmail,
      dedupeSeed: `${effectiveOrgId}|${row.id}|${sentAt.toISOString()}`,
      document: {
        companyName,
        projectName: row.project.name,
        documentLabel: `Invoice #${row.invoiceNumber}`,
        // Invoice surfaces are cent-exact (Billy, Dec 21).
        amountLabel: formatDocumentCurrency(Number(row.amount)),
        dueDateLabel: row.dueDate ? formatDocumentDate(row.dueDate) : null,
        lines: capped.lines,
        omittedLineCount: capped.omittedLineCount,
      },
    });
    await this.recordDeliveryEvent({
      orgId: effectiveOrgId,
      invoiceId: row.id,
      projectId: row.projectId,
      actorUserId,
      eventType: "invoice.sent",
      deliveryChannel: "email",
      recipientEmail,
      metadata: {
        previousStatus: row.status,
        newStatus: "sent",
        invoiceNumber: row.invoiceNumber,
        emailOutboxId: outbox.id,
      },
    });
    return this.getById(row.id, orgId);
    });
  }

  /**
   * DES-7 (c): record a customer portal view. Reached from
   * CustomerPortalService.getInvoice, which has already verified the portal
   * session's organization + customer scope, so this writer takes the same
   * orgId rather than a staff role. Idempotent: a repeat view returns the
   * current record without another write or event. A sent invoice moves to
   * `viewed`; an invoice already past viewed (partially paid, paid, overdue,
   * voided) keeps its status and only gains its first `viewedAt`. Drafts
   * cannot be viewed in the portal, so marking one is a 409. The write
   * itself runs under the portal session's narrowly scoped RLS policy
   * (migration 20261123120100): the portal UPDATE policy plus a trigger
   * that only allows sent→viewed (or an unchanged status) and setting
   * viewedAt from null — a portal session never gains staff write
   * privileges.
   *
   * DES-7 round-3: the conditional write also requires the status that was
   * read, and a zero-row result returns the current invoice instead of
   * failing. Without the status test, a staff payment committing between
   * the read and the write leaves viewedAt null, so the update still
   * matches and tries sent→viewed on a now-paid row — the portal trigger
   * rejects that transition and the whole portal view fails. The raw
   * status as read is used (not the normalized one: legacy rows may store
   * 'void'/'cancelled', which normalize to 'voided' and would never match
   * the stored value).
   */
  async markViewed(id: string, orgId?: string, actorUserId?: string): Promise<InvoiceDTO> {
    const row = await this.findOrThrow(id, orgId);
    const currentStatus = normalizeInvoiceStatus(row.status);
    if (currentStatus === "draft") throw new ApiError(409, `Invoice ${id} has not been sent yet`);
    if (row.viewedAt) return this.getById(row.id, orgId);
    const viewedAt = new Date();
    const target = currentStatus === "sent" ? { status: "viewed", viewedAt } : { viewedAt };
    // Portal sessions carry app.role = 'portal_customer', so the staff
    // invoices write policy denies them. The 20261123120100 migration
    // grants one narrowly scoped portal UPDATE policy keyed by this
    // transaction-local invoice id (same shape as app.portal_contract_id
    // for contract signing); the whole portal request runs in one
    // transaction, so the setting covers the update and the viewed-event
    // inserts below. Staff sessions ignore it — their own write policy
    // already permits the update.
    await prisma.$queryRaw(Prisma.sql`select set_config('app.portal_invoice_id', ${id}, true)`);
    const updated = await prisma.invoice.updateMany({
      where: { id, viewedAt: null, status: row.status, project: orgId ? { orgId } : undefined },
      data: target,
    });
    if (updated.count !== 1) {
      // The invoice changed between the read and the write (e.g. a staff
      // payment committed, moving sent -> paid). The view itself still
      // succeeds: return the current invoice instead of failing the portal
      // read. A later load records viewedAt once the status is stable.
      await this.findOrThrow(id, orgId);
      return this.getById(row.id, orgId);
    }
    await this.recordDeliveryEvent({
      orgId: orgId ?? row.project.orgId ?? undefined,
      invoiceId: row.id,
      projectId: row.projectId,
      actorUserId,
      eventType: "invoice.viewed",
      deliveryChannel: "portal",
      recipientEmail: row.project.customer?.email ?? null,
      metadata: { previousStatus: row.status, newStatus: currentStatus === "sent" ? "viewed" : row.status, invoiceNumber: row.invoiceNumber },
    });
    return this.getById(row.id, orgId);
  }

  /**
   * DES-7 (d): Payment Failure is a failed manual record-payment attempt —
   * there is no online payment flow to fail. A failed attempt records an
   * `invoice.payment_failed` delivery event carrying the failure reason; the
   * invoice status itself does not change, and the detail page derives the
   * Payment Failure display from the latest such event. A later successful
   * recorded payment supersedes it (see getLatestPaymentFailure).
   */
  async recordPaymentFailure(id: string, orgId: string, reason: string, actorUserId?: string, actorRole?: string): Promise<void> {
    assertInvoiceWriteAccess(actorRole);
    const row = await this.findOrThrow(id, orgId);
    await this.recordDeliveryEvent({
      orgId: orgId ?? row.project.orgId ?? undefined,
      invoiceId: row.id,
      projectId: row.projectId,
      actorUserId,
      eventType: "invoice.payment_failed",
      recipientEmail: row.project.customer?.email ?? null,
      metadata: { reason, invoiceNumber: row.invoiceNumber },
    });
  }

  async markPaid(id: string, orgId?: string, actorUserId?: string, actorRole?: string): Promise<InvoiceDTO> {
    assertInvoiceWriteAccess(actorRole);
    // DATA-3/FLOW-1 scope: locked, conditional transition in one
    // transaction — a concurrent void/payment/edit serializes, and the
    // status check reads the row the write transitions.
    return runInDatabaseTransaction(basePrisma, async () => {
    await this.lockProjectAndInvoiceForBilling(id, orgId);
    const row = await this.findOrThrow(id, orgId);
    // partially_paid is included: a portal part-payment (S103) sets that
    // raw status, and the remainder must stay closable by staff exactly
    // like a sent/viewed/overdue balance (audit Dec 27, invoices §5.1).
    const payableStatuses = ["sent", "viewed", "overdue", "partially_paid"];
    if (!payableStatuses.includes(row.status)) throw new ApiError(409, `Invoice ${id} cannot be marked paid from status ${row.status}`);
    const updated = await prisma.invoice.updateMany({
      where: { id, status: { in: payableStatuses }, project: orgId ? { orgId } : undefined },
      data: { status: "paid", paidAt: new Date() },
    });
    if (updated.count !== 1) throw new ApiError(409, `Invoice ${id} cannot be marked paid from status ${row.status}`);
    await this.recordDeliveryEvent({
      orgId: orgId ?? row.project.orgId ?? undefined,
      invoiceId: row.id,
      projectId: row.projectId,
      actorUserId,
      eventType: "invoice.paid",
      recipientEmail: row.project.customer?.email ?? null,
      metadata: { previousStatus: row.status, newStatus: "paid", invoiceNumber: row.invoiceNumber },
    });
    return this.getById(row.id, orgId);
    });
  }

  async recordPaidEvent(input: {
    orgId: string;
    invoiceId: string;
    projectId: string;
    actorUserId?: string;
    actorRole?: string;
    recipientEmail?: string | null;
    previousStatus: string;
    invoiceNumber: number;
    paymentId: string;
    recordedPaymentTotal: string;
  }): Promise<void> {
    assertInvoiceWriteAccess(input.actorRole);
    await this.recordDeliveryEvent({
      orgId: input.orgId,
      invoiceId: input.invoiceId,
      projectId: input.projectId,
      actorUserId: input.actorUserId,
      eventType: "invoice.paid",
      recipientEmail: input.recipientEmail,
      metadata: {
        previousStatus: input.previousStatus,
        newStatus: "paid",
        invoiceNumber: input.invoiceNumber,
        paymentId: input.paymentId,
        reconciliation: "recorded_payment",
        recordedPaymentTotal: input.recordedPaymentTotal,
      },
    });
  }

  async void(id: string, orgId?: string, actorUserId?: string, actorRole?: string): Promise<InvoiceDTO> {
    assertInvoiceWriteAccess(actorRole);
    // The status checks, the recorded-payment check, and the status update
    // run in one transaction with the invoice row locked FIRST — the same
    // idiom and lock order as the payment writer (`CrmService.createPayment`
    // locks the row via `lockInvoiceForPaymentReconciliation` before
    // creating the payment). A payment landing concurrently blocks on this
    // lock until the void commits, and a void blocks on the payment
    // writer's lock until the payment commits, so the checks read the row
    // the update writes: no interleaving can void an invoice a payment
    // just recorded against. Both writers take the invoice lock first, so
    // no lock-order cycle (deadlock) is possible between them.
    const updated = await runInDatabaseTransaction(basePrisma, async (tx) => {
      const locked = await lockInvoiceForVoid(tx, orgId, id);
      if (!locked) throw new ApiError(404, `Invoice ${id} not found`);
      if (locked.status === "paid") throw new ApiError(409, `Invoice ${id} has already been paid and cannot be voided`);
      if (locked.status === "void") throw new ApiError(409, `Invoice ${id} has already been voided`);
      // Option A design doc §6: void releases the invoice's change-order
      // amounts for re-billing, but void reverses no recorded payment — a
      // partially-paid invoice voided and re-billed would charge the customer
      // twice for the same share. Block void while recorded payments exist.
      // (Paid invoices are already blocked above; this covers partials.)
      const recordedPayment = await tx.payment.findFirst({
        where: { invoiceId: id, status: "recorded" },
        select: { id: true },
      });
      if (recordedPayment) {
        throw new ApiError(409, `Invoice ${id} has a recorded payment and cannot be voided`);
      }
      const updatedRow = await tx.invoice.update({ where: { id }, data: { status: "void" } });
      // The voided event is recorded inside the same transaction: the prisma
      // proxy routes `recordDeliveryEvent`'s writes through the active
      // transaction, so the status flip and the event (delivery + activity)
      // commit — or roll back — together. Exactly once, never a voided
      // invoice without its event; a failed event leaves the invoice
      // un-voided, so a retry is safe.
      await this.recordDeliveryEvent({
        orgId: orgId ?? locked.org_id,
        invoiceId: locked.id,
        projectId: locked.project_id,
        actorUserId,
        eventType: "invoice.voided",
        recipientEmail: locked.recipient_email,
        metadata: { previousStatus: locked.status, newStatus: "voided", invoiceNumber: locked.invoice_number },
      });
      return updatedRow;
    });
    // S102: voiding a milestone invoice reverts the milestone to due/scheduled.
    const { PaymentTermsService } = await import("../payment-terms/service");
    await new PaymentTermsService().recomputeForInvoice(id, orgId);
    return this.getById(updated.id, orgId);
  }

  /**
   * Frozen-amount guard for milestone-linked invoices. Unlinked invoices
   * (and databases still lagging the additive S102 migration, where the
   * delegate/column is absent) pass untouched; a linked invoice must carry
   * exactly the milestone's cent amount.
   */
  private async assertMilestoneAmount(
    row: { id: string; billingMilestoneId?: string | null },
    amountDollars: number,
  ): Promise<void> {
    if (!row.billingMilestoneId) return;
    const delegate = (prisma as unknown as Record<string, unknown>).billingMilestone as
      | { findFirst?: unknown }
      | undefined;
    if (!delegate || typeof delegate.findFirst !== "function") return;
    const milestone = await prisma.billingMilestone.findFirst({
      where: { id: row.billingMilestoneId },
      select: { label: true, amountCents: true, status: true },
    });
    if (!milestone) return;
    if (milestone.status === "waived" || milestone.status === "void") {
      throw new ApiError(
        409,
        `Invoice ${row.id} bills the "${milestone.label}" payment-schedule milestone, which is ${milestone.status}; void this invoice instead of sending or editing it`,
      );
    }
    const amountCents = Math.round(amountDollars * 100);
    if (amountCents !== Number(milestone.amountCents)) {
      throw new ApiError(
        409,
        `Invoice ${row.id} bills the "${milestone.label}" payment-schedule milestone at a frozen amount and cannot be changed to a different total; void it and re-bill the milestone instead`,
      );
    }
  }

  private async findOrThrow(id: string, orgId?: string) {
    const row = await prisma.invoice.findFirst({
      where: { id, project: orgId ? { orgId } : undefined },
      include: {
        deliveries: { orderBy: { occurredAt: "desc" } },
        project: {
          include: {
            customer: {
              select: { email: true },
            },
          },
        },
      },
    });
    if (!row) throw new ApiError(404, `Invoice ${id} not found`);
    return row;
  }

  private async recordDeliveryEvent(input: {
    orgId?: string;
    invoiceId: string;
    projectId: string;
    actorUserId?: string;
    eventType: string;
    deliveryChannel?: string;
    recipientEmail?: string | null;
    metadata?: Record<string, unknown>;
  }): Promise<void> {
    if (!input.orgId) {
      throw new ApiError(500, `Invoice ${input.invoiceId} is missing organization scope`);
    }
    await prisma.invoiceDelivery.create({
      data: {
        orgId: input.orgId,
        invoiceId: input.invoiceId,
        eventType: input.eventType,
        deliveryChannel: input.deliveryChannel ?? "app",
        recipientEmail: input.recipientEmail,
        actorUserId: input.actorUserId,
        metadataJson: input.metadata as Prisma.InputJsonValue | undefined,
      },
    });
    await this.activityService.record({
      orgId: input.orgId,
      entityType: "project",
      entityId: input.projectId,
      eventType: input.eventType,
      title: input.eventType.replace("invoice.", "Invoice ").replaceAll("_", " "),
      actorUserId: input.actorUserId,
      metadata: {
        invoiceId: input.invoiceId,
        recipientEmail: input.recipientEmail ?? null,
        ...(input.metadata ?? {}),
      },
    });
  }

  private async resolvePricingProposal(input: CreateInvoiceInput) {
    if (input.lineItems && input.lineItems.length > 0 && !input.proposalId) return null;
    // Without an explicitly named proposal or estimate there is nothing to
    // price from. Searching by `estimateId: undefined` would drop the
    // estimate filter (Prisma ignores undefined) and return the latest
    // accepted proposal on the project, pricing a projectId-only request
    // the caller never asked for.
    if (!input.proposalId && !input.estimateId) return null;

    const proposal = await prisma.proposal.findFirst({
      where: input.proposalId
        ? { id: input.proposalId, projectId: input.projectId, project: { orgId: input.orgId } }
        : {
            projectId: input.projectId,
            estimateId: input.estimateId,
            status: "accepted",
            project: { orgId: input.orgId },
          },
      orderBy: input.proposalId ? undefined : { createdAt: "desc" },
    });
    if (input.proposalId && !proposal) throw new ApiError(404, `Proposal ${input.proposalId} not found`);
    if (!proposal) return null;
    // Only a supplied estimateId can conflict with the proposal's link. An
    // omitted estimateId is not a mismatch — create() derives it from the
    // proposal — and interpolating the omission here leaked the literal
    // "undefined" into the 409 (Dec 14 lifecycle acceptance).
    if (input.proposalId && input.estimateId && (proposal.estimateId ?? null) !== input.estimateId) {
      throw new ApiError(409, `Proposal ${proposal.id} is not linked to estimate ${input.estimateId}`);
    }
    if (normalizeProposalStatus(proposal.status) !== "accepted") {
      throw new ApiError(409, `Proposal ${proposal.id} must be accepted before it can price an invoice`);
    }
    if (proposal.finalPrice == null) throw new ApiError(409, `Proposal ${proposal.id} does not have a final price`);
    return proposal;
  }

  private async resolveLineItems(input: CreateInvoiceInput, type: string, proposalFinalPrice?: unknown): Promise<InvoicePricing> {
    if (input.lineItems && input.lineItems.length > 0) {
      // DATA-2 (Jan 1 audit): normalize each line to cents once and sum
      // those exact values. Rounding the aggregate of raw products for
      // the header while persisting per-line rounded totals mis-footed
      // the invoice (3 x 0.3333 x $10 -> $10.00 header, $9.99 lines).
      const normalized = normalizeManualLineItems(input.lineItems);
      return { lineItems: normalized.lineItems, amount: normalized.amount, taxPct: 0, taxAmount: 0 };
    }
    if (!input.estimateId) return { lineItems: [], amount: 0, taxPct: 0, taxAmount: 0 };

    const estimate = await prisma.estimate.findFirst({
      where: { id: input.estimateId, orgId: input.orgId, projectId: input.projectId },
      include: { lineItems: { orderBy: { sortOrder: "asc" } } },
    });
    if (!estimate) throw new ApiError(404, `Estimate ${input.estimateId} not found`);

    const estimateStatus = normalizeEstimateStatus(estimate.status);
    if (estimateStatus === "draft") throw new ApiError(409, `Estimate ${input.estimateId} must be finalized before creating an invoice`);

    const scale = type === "progress" ? (input.percentComplete ?? 0) / 100 : 1;
    const lines = estimate.lineItems.map((li) => ({
      description: li.description,
      quantity: Number(li.quantity) * scale,
      unitOfMeasure: li.unitOfMeasure,
      directCost: Number(li.lineCost),
    }));

    // Estimate.totalPrice is the customer-facing sell total. Do not rebuild an
    // invoice from raw direct costs: that silently drops overhead, profit, and
    // tax. Allocate the persisted pre-tax subtotal back across the existing
    // scope so the itemized lines reconcile with the financial summary while
    // the invoice amount retains its tax-inclusive sell total.
    const estimateTotal = Number(proposalFinalPrice ?? estimate.totalPrice);
    const subtotalCost = Number(estimate.subtotalCost);
    if (!Number.isFinite(estimateTotal) || !Number.isFinite(subtotalCost)) {
      throw new ApiError(500, `Estimate ${input.estimateId} has invalid persisted pricing totals`);
    }

    const amount = roundCurrency(estimateTotal * scale);
    const sourceTotal = Number(estimate.totalPrice);
    const sourceTaxAmount = Number(estimate.taxAmount ?? 0);
    const taxPct = Number(estimate.taxPct ?? 0);
    const taxAmount = sourceTotal > 0 && sourceTaxAmount > 0 ? roundCurrency(sourceTaxAmount * (estimateTotal / sourceTotal) * scale) : 0;
    const subtotal = roundCurrency(amount - taxAmount);
    // Manual discount (Lane A): allocate the GROSS pre-tax sell price
    // across the scope lines, then carry the discount as its own
    // customer-facing "Discount" line — the lines keep their stated
    // amounts (27h × $30 = $810) and the invoice foots exactly
    // ($810 − $10 = $800) instead of silently rescaling every line.
    // Progress invoices scale the discount with the same percent;
    // a proposal finalPrice that differs from the estimate total
    // scales it proportionally, mirroring the tax scaling above.
    const sourceDiscount = Number(estimate.discountAmount ?? 0);
    const discountLineTotal =
      sourceDiscount > 0 && Number.isFinite(sourceDiscount)
        ? roundCurrency(sourceDiscount * (sourceTotal > 0 ? estimateTotal / sourceTotal : 1) * scale)
        : 0;
    const allocations = allocateInvoiceLineCosts(
      lines.map((line) => line.directCost),
      subtotalCost,
      roundCurrency(subtotal + discountLineTotal)
    );

    const estimateLines: InvoiceLineItemInput[] = lines.map((line, index) => ({
      description: line.description,
      quantity: line.quantity,
      unitOfMeasure: line.unitOfMeasure,
      // InvoiceLineItem.unitPrice/lineTotal carry selling price, not direct cost.
      unitPrice: line.quantity > 0 ? roundUnitCost(allocations[index] / line.quantity) : 0,
      lineTotal: allocations[index],
    }));
    if (discountLineTotal > 0) {
      estimateLines.push({
        description: "Discount",
        quantity: 1,
        unitOfMeasure: "EA",
        unitPrice: -discountLineTotal,
        lineTotal: -discountLineTotal,
      });
    }

    // Beta fix-list item #2: an approved change order is billable scope the
    // estimate never contained, so an estimate-derived invoice that ignores
    // it underbills (staging Demo Unit A: $604 invoice for a $604 estimate
    // plus an approved $65 CO-1). Append one line per approved change order
    // on the project that still has a remaining billable amount, after the
    // estimate lines. Change orders carry no tax basis of their own, so
    // their amount lands in the subtotal untouched and the estimate's tax
    // composition is unchanged; the line-total sum still reconciles with
    // the subtotal. Progress invoices scale change orders by the same
    // percentComplete as the estimate lines. Manual (caller-supplied) line
    // items are an explicit direct-input path and are left alone — the
    // caller owns those lines in full.
    const billableChangeOrders = await this.resolveBillableChangeOrders(input, scale);
    const changeOrderLines: InvoiceLineItemInput[] = billableChangeOrders.map(({ changeOrder, charge }) => ({
      description: `Change order #${changeOrder.coNumber} — ${changeOrder.description}`,
      quantity: 1,
      unitOfMeasure: "job",
      unitPrice: charge,
      lineTotal: charge,
    }));
    const changeOrderTotal = roundCurrency(changeOrderLines.reduce((sum, line) => sum + (line.lineTotal ?? 0), 0));

    return {
      amount: roundCurrency(amount + changeOrderTotal),
      lineItems: [...estimateLines, ...changeOrderLines],
      taxPct,
      taxAmount,
      // Cap basis for the estimate path: Billy's stated total governs over
      // the line sum when one was stated; otherwise the estimate total.
      // (An accepted proposal / signed contract outranks both — resolved
      // in resolveBillingCapBasis.)
      estimateCapBasis: estimateCapBasis(estimate),
      changeOrderIds: billableChangeOrders.map(({ changeOrder }) => changeOrder.id),
      changeOrderBillings: billableChangeOrders.map(({ changeOrder, charge }) => ({
        changeOrderId: changeOrder.id,
        billedAmount: charge,
      })),
    };
  }

  /**
   * Billed and remaining amounts per change order on a project, for the New
   * invoice form preview: the form lists remaining amounts (scaled by the
   * progress percentage) and marks fully-billed change orders as excluded,
   * instead of the full approved amounts. Read-only — no row locks; the
   * create path re-computes under lock, so a preview that goes stale can
   * never over-bill. Counts ledger rows on non-voided invoices only,
   * exactly like the create path.
   */
  async getChangeOrderBillingRemaining(projectId: string, orgId: string): Promise<Array<{ changeOrderId: string; billedAmount: number; remainingAmount: number }>> {
    const changeOrders = await prisma.changeOrder.findMany({
      where: { projectId, project: { orgId } },
      select: { id: true, amount: true },
    });
    const billed = await this.billedAmountsByChangeOrder(changeOrders.map((changeOrder) => changeOrder.id));
    return changeOrders.map((changeOrder) => {
      const billedAmount = roundCurrency(billed.get(changeOrder.id) ?? 0);
      return {
        changeOrderId: changeOrder.id,
        billedAmount,
        remainingAmount: roundCurrency(Number(changeOrder.amount) - billedAmount),
      };
    });
  }

  /**
   * Approved change orders on the project with the amount this invoice may
   * bill for each (Option A ledger, design doc §3): remaining = approved −
   * sum already billed on non-voided invoices, and the charge is capped at
   * that remaining amount, so a change order is billed once in full or once
   * through capped progress shares — the final share settles per-share ±1¢
   * rounding drift instead of over-billing. A CO with nothing remaining
   * (including a $0 approval) gets no line. Draft and rejected change
   * orders are not billable and are never included. The CO rows are locked
   * first (SELECT … FOR UPDATE) so two concurrent creates with different
   * request keys cannot both bill the same remaining amount.
   */
  private async resolveBillableChangeOrders(input: CreateInvoiceInput, scale: number) {
    const approved = await prisma.changeOrder.findMany({
      where: { projectId: input.projectId, status: "approved", project: { orgId: input.orgId } },
      orderBy: { coNumber: "asc" },
    });
    await this.lockChangeOrdersForBilling(approved.map((changeOrder) => changeOrder.id));
    const billed = await this.billedAmountsByChangeOrder(approved.map((changeOrder) => changeOrder.id));
    return approved
      .map((changeOrder) => {
        const remaining = roundCurrency(Number(changeOrder.amount) - (billed.get(changeOrder.id) ?? 0));
        // One rule for the charge, shared with the New invoice form preview
        // (`changeOrderPreviewCharge`, app/domain/changeOrderBilling.ts):
        // scale the approved amount, cap at the remainder.
        const charge = changeOrderPreviewCharge(Number(changeOrder.amount), remaining, scale);
        return { changeOrder, charge };
      })
      .filter(({ charge }) => charge > 0);
  }

  /**
   * Amount already billed per change order, summed over ledger rows joined
   * to non-voided invoices. Void releases by exclusion: the rows are kept
   * as history, but a voided invoice's amounts stop counting, so the next
   * invoice may bill them again.
   */
  private async billedAmountsByChangeOrder(changeOrderIds: string[]): Promise<Map<string, number>> {
    if (changeOrderIds.length === 0) return new Map();
    const rows = await prisma.changeOrderBilling.groupBy({
      by: ["changeOrderId"],
      where: { changeOrderId: { in: changeOrderIds }, invoice: { status: { not: "void" } } },
      _sum: { billedAmount: true },
    });
    return new Map(rows.map((row) => [row.changeOrderId, Number(row._sum.billedAmount ?? 0)]));
  }

  /**
   * Cumulative billing cap basis for one invoice (audit finding 10).
   * Precedence: a signed contract governing the priced proposal, then the
   * accepted proposal's final price, then the estimate (stated total over
   * line sum). No basis — a purely manual invoice with no estimate,
   * proposal, or contract behind it — means no cap to measure against;
   * the caller's lines are their own pricing, exactly as manual lines
   * already bypass change-order appending. Approved change orders are
   * added on top of the basis in assertWithinBillingCap.
   */
  private async resolveBillingCapBasis(input: {
    orgId: string;
    projectId: string;
    estimateId?: string;
    proposalId?: string;
    estimateBasis?: BillingCapBasis;
    proposalFinalPrice?: unknown;
  }): Promise<BillingCapBasis | null> {
    if (input.proposalId) {
      const contracts = typeof prisma.contract?.findMany === "function"
        ? await prisma.contract.findMany({
            where: { projectId: input.projectId, proposalId: input.proposalId, project: { orgId: input.orgId } },
            select: { id: true, status: true, signedAt: true, createdAt: true, contractAmount: true },
          })
        : [];
      const relation = resolveInvoiceContractRelation(contracts);
      const governing = relation.contractId
        ? contracts.find((contract) => contract.id === relation.contractId)
        : undefined;
      const contractCents = governing ? dollarsToBillingCents(governing.contractAmount) : null;
      if (contractCents !== null) return { kind: "contract", amountCents: contractCents };

      const proposalCents = dollarsToBillingCents(input.proposalFinalPrice);
      if (proposalCents !== null) return { kind: "proposal", amountCents: proposalCents };
      const proposal = await prisma.proposal.findFirst({
        where: { id: input.proposalId, projectId: input.projectId, project: { orgId: input.orgId } },
        select: { finalPrice: true },
      });
      const fetchedCents = proposal ? dollarsToBillingCents(proposal.finalPrice) : null;
      if (fetchedCents !== null) return { kind: "proposal", amountCents: fetchedCents };
    }
    if (input.estimateBasis) return input.estimateBasis;
    if (input.estimateId) {
      const estimate = await prisma.estimate.findFirst({
        where: { id: input.estimateId, orgId: input.orgId, projectId: input.projectId },
        select: { statedTotal: true, totalPrice: true },
      });
      if (estimate) return estimateCapBasis(estimate);
    }
    return null;
  }

  /**
   * Hard cumulative cap: prior non-voided invoicing on the project plus
   * this invoice may not exceed basis + approved change orders. Drafts
   * count — a draft full invoice plus a draft progress invoice is exactly
   * the 150-200% shape the audit found, and voiding a draft releases its
   * share. Over the cap, only an explicit override (named actor + written
   * reason) proceeds; the returned evaluation is the record to persist,
   * with the overage derived here, never caller-stated. An override
   * already recorded on the invoice covers up to its authorized overage.
   * Returns null when within the cap or already covered.
   */
  private async assertWithinBillingCap(input: {
    orgId: string;
    projectId: string;
    actorUserId?: string;
    basis: BillingCapBasis | null;
    invoiceCents: number;
    excludeInvoiceId?: string;
    existingOverrideOverageCents?: number | null;
    override?: BillingCapOverrideInput;
  }): Promise<(BillingCapEvaluation & { reason: string }) | null> {
    if (!input.basis) return null;

    const approvedChangeOrders = await prisma.changeOrder.findMany({
      where: { projectId: input.projectId, status: "approved", project: { orgId: input.orgId } },
      select: { amount: true },
    });
    const approvedChangeOrderCents = approvedChangeOrders.reduce(
      (sum, changeOrder) => sum + (dollarsToBillingCents(changeOrder.amount) ?? 0),
      0,
    );
    const prior = await prisma.invoice.aggregate({
      where: {
        projectId: input.projectId,
        project: { orgId: input.orgId },
        status: { notIn: ["void", "voided", "cancelled"] },
        ...(input.excludeInvoiceId ? { id: { not: input.excludeInvoiceId } } : {}),
      },
      _sum: { amount: true },
    });
    const priorBilledCents = dollarsToBillingCents(prior?._sum?.amount ?? 0) ?? 0;

    const evaluation = evaluateBillingCap({
      basis: input.basis,
      approvedChangeOrderCents,
      priorBilledCents,
      invoiceCents: input.invoiceCents,
    });
    if (evaluation.withinCap) return null;
    if (
      input.existingOverrideOverageCents != null &&
      evaluation.overageCents <= input.existingOverrideOverageCents
    ) {
      return null;
    }

    const reason = normalizeBillingCapOverrideReason(input.override);
    if (reason === null || !input.actorUserId) {
      throw new ApiError(
        409,
        `This invoice would bill ${formatBillingCents(evaluation.cumulativeCents)} against a ` +
          `${formatBillingCents(evaluation.capCents)} cumulative cap (${BILLING_CAP_BASIS_LABELS[evaluation.basisKind]} ` +
          `${formatBillingCents(evaluation.basisCents)}` +
          (evaluation.approvedChangeOrderCents !== 0
            ? ` + approved change orders ${formatBillingCents(evaluation.approvedChangeOrderCents)}`
            : "") +
          `): ${formatBillingCents(evaluation.priorBilledCents)} already invoiced, ` +
          `${formatBillingCents(Math.max(0, evaluation.remainingBeforeCents))} remaining, ` +
          `this invoice is ${formatBillingCents(evaluation.invoiceCents)} ` +
          `(${formatBillingCents(evaluation.overageCents)} over). Void an earlier invoice, ` +
          `reduce this invoice, or record a billing-cap override reason to bill past the cap.`,
        { code: "billing_cap_exceeded", ...evaluation },
      );
    }
    return { ...evaluation, reason };
  }

  /** The override as its own audit event, beside the invoice columns. */
  private async recordBillingCapOverrideEvent(input: {
    orgId?: string;
    invoiceId: string;
    projectId: string;
    actorUserId?: string;
    invoiceNumber: number;
    evaluation: BillingCapEvaluation & { reason: string };
  }): Promise<void> {
    await this.recordDeliveryEvent({
      orgId: input.orgId,
      invoiceId: input.invoiceId,
      projectId: input.projectId,
      actorUserId: input.actorUserId,
      eventType: "invoice.billing_cap_override",
      metadata: {
        invoiceNumber: input.invoiceNumber,
        ...billingCapOverrideMetadata(input.evaluation),
      },
    });
  }

  /**
   * Serialize invoice creates per project (cumulative cap + invoice
   * numbering are check-then-insert). Same lock idiom as the change-order
   * billing lock; a no-op only where the client has no raw query surface
   * (unit-test doubles), never in production.
   */
  private async lockProjectForBilling(projectId: string): Promise<void> {
    if (typeof prisma.$queryRaw !== "function") return;
    await prisma.$queryRaw(Prisma.sql`
      SELECT id FROM projects
      WHERE id = ${projectId}::uuid
      FOR UPDATE
    `);
  }

  /**
   * DATA-3 (Jan 1 audit): serialize edit/send/mark-paid against every
   * other billing writer on the project. Lock order is project row
   * first (same as create's cap serialization), then the invoice row
   * (the row void/payment writers lock) — so an edit, a send, a void,
   * and a payment on one invoice can never interleave between the
   * status/amount read and the write. Callers must already be inside
   * a transaction (they wrap in runInDatabaseTransaction); the locks
   * hold to commit. No-op only where the client has no raw query
   * surface (unit-test doubles), never in production.
   */
  private async lockProjectAndInvoiceForBilling(invoiceId: string, orgId?: string): Promise<void> {
    if (typeof prisma.$queryRaw !== "function") return;
    await prisma.$queryRaw(Prisma.sql`
      SELECT p.id FROM projects p
      JOIN invoices i ON i.project_id = p.id
      WHERE i.id = ${invoiceId}::uuid
      ${orgId ? Prisma.sql`AND p.org_id = ${orgId}::uuid` : Prisma.empty}
      FOR UPDATE OF p
    `);
    await prisma.$queryRaw(Prisma.sql`
      SELECT i.id FROM invoices i
      JOIN projects p ON p.id = i.project_id
      WHERE i.id = ${invoiceId}::uuid
      ${orgId ? Prisma.sql`AND p.org_id = ${orgId}::uuid` : Prisma.empty}
      FOR UPDATE OF i
    `);
  }

  /**
   * Serialize concurrent invoice creates on the same change orders.
   * Follows the estimate-engine lock idiom (`lockEstimateForMutation`):
   * the rows are locked inside the create transaction before the remaining
   * amount is computed, so a concurrent create blocks until this one
   * commits and then sees the updated billed sums.
   */
  private async lockChangeOrdersForBilling(changeOrderIds: string[]): Promise<void> {
    if (changeOrderIds.length === 0 || typeof prisma.$queryRaw !== "function") return;
    await prisma.$queryRaw(Prisma.sql`
      SELECT id FROM change_orders
      WHERE id IN (${Prisma.join(changeOrderIds.map((id) => Prisma.sql`${id}::uuid`))})
      ORDER BY id
      FOR UPDATE
    `);
  }
}

interface LockedInvoiceForVoid {
  id: string;
  project_id: string;
  org_id: string;
  invoice_number: number;
  status: string;
  recipient_email: string | null;
}

/**
 * Locks one invoice row for voiding (`SELECT … FOR UPDATE OF i`), first and
 * before any status or payment check — the same idiom as the payment
 * writer's `lockInvoiceForPaymentReconciliation` (`app/modules/crm/
 * service.ts`), which locks the same row first before creating a payment.
 * Returns undefined when the invoice does not exist (or is outside the
 * caller's organization when `orgId` is given). `orgId` is optional —
 * `void()` keeps its unscoped-call signature — so the org filter is applied
 * only when the caller supplies one.
 */
async function lockInvoiceForVoid(
  transaction: Prisma.TransactionClient,
  orgId: string | undefined,
  invoiceId: string
): Promise<LockedInvoiceForVoid | undefined> {
  const rows = await transaction.$queryRaw<LockedInvoiceForVoid[]>(Prisma.sql`
    select
      i.id,
      i.project_id,
      p.org_id,
      i.invoice_number,
      i.status,
      c.email as recipient_email
    from invoices i
    join projects p on p.id = i.project_id
    left join customers c on c.id = p.customer_id
    where i.id = ${invoiceId}::uuid
      ${orgId ? Prisma.sql`and p.org_id = ${orgId}::uuid` : Prisma.empty}
    for update of i
  `);
  return rows[0];
}

interface InvoicePricing {
  lineItems: InvoiceLineItemInput[];
  amount: number;
  taxPct: number;
  taxAmount: number;
  /** Approved change orders appended as lines (estimate-derived invoices only). */
  changeOrderIds?: string[];
  /** Ledger rows to write with the invoice — one per billed change order. */
  changeOrderBillings?: Array<{ changeOrderId: string; billedAmount: number }>;
  /** Cumulative-cap basis from the pricing estimate, when estimate-priced. */
  estimateCapBasis?: BillingCapBasis;
}

function roundCurrency(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * DATA-2: the single normalization point for manual invoice lines.
 * A supplied lineTotal (progress-scaler residual lines are already
 * cent-exact) is kept, cent-rounded; an omitted one is derived from
 * quantity x unitPrice and cent-rounded. The header amount is the
 * integer-cent sum of those exact persisted line totals, so header,
 * lines, milestone check, and billing-cap check can never disagree
 * by rounding. Invoices stay cent-exact.
 */
function normalizeManualLineItems(lineItems: InvoiceLineItemInput[]): {
  lineItems: Array<InvoiceLineItemInput & { lineTotal: number }>;
  amount: number;
} {
  const normalized = lineItems.map((li) => ({
    ...li,
    lineTotal: roundCurrency(li.lineTotal ?? li.quantity * li.unitPrice),
  }));
  const amountCents = normalized.reduce((sum, li) => sum + Math.round(li.lineTotal * 100), 0);
  return { lineItems: normalized, amount: amountCents / 100 };
}

// The HTTP controller's zod schemas reject NaN, but the service is also
// called in-process (tests, future Athena tools), where a NaN percentComplete
// or line quantity would otherwise pass every comparison (`NaN <= 0` and
// `NaN > 100` are both false) and persist NaN amounts — Postgres `numeric`
// accepts NaN, so the corrupt row would poison all downstream math.
function assertFiniteLineItems(lineItems: InvoiceLineItemInput[] | undefined): void {
  if (!lineItems) return;
  for (const lineItem of lineItems) {
    if (
      !Number.isFinite(lineItem.quantity) ||
      !Number.isFinite(lineItem.unitPrice) ||
      (lineItem.lineTotal !== undefined && !Number.isFinite(lineItem.lineTotal))
    ) {
      throw new ApiError(400, "Invoice line items must have finite quantity, unit price, and line total");
    }
    // Audit lane 06 F8: finite-only let a negative line total (or
    // quantity/unit price) from an internal caller persist and drag
    // the invoice amount below its lines. Credit belongs on a credit
    // note, never a negative invoice line.
    if (
      lineItem.quantity <= 0 ||
      lineItem.unitPrice < 0 ||
      (lineItem.lineTotal !== undefined && lineItem.lineTotal < 0)
    ) {
      throw new ApiError(400, "Invoice line items must have a positive quantity and nonnegative unit price and line total");
    }
  }
}

// `new Date("garbage")` is Invalid Date, which Prisma rejects with a
// PrismaClientValidationError that the error handler maps to a generic 500.
// Reject unparseable due dates here so callers get a 400 instead.
// Notes are customer-facing PDF text: trim, store blank as null, and cap
// length so a pasted essay cannot blow up the document layout. The
// controller Zod schema enforces the same cap at the HTTP boundary; this
// guard covers direct service callers (Athena tools, tests).
export const INVOICE_NOTES_MAX_LENGTH = 2000;
function normalizeInvoiceNotes(value: string | null | undefined): string | null {
  if (value == null) return null;
  if (typeof value !== "string") throw new ApiError(400, "notes must be text");
  const trimmed = value.trim();
  if (trimmed.length > INVOICE_NOTES_MAX_LENGTH) {
    throw new ApiError(400, `notes must be ${INVOICE_NOTES_MAX_LENGTH} characters or fewer`);
  }
  return trimmed || null;
}

export const BILLING_CAP_OVERRIDE_REASON_MIN_LENGTH = 8;
export const BILLING_CAP_OVERRIDE_REASON_MAX_LENGTH = 500;

/**
 * A supplied-but-blank or token reason is a 400, not a silent pass: the
 * override record is the audit trail for billing past the agreed price,
 * so "ok" is not a why. Absent override returns null (the cap check then
 * refuses with the numbers when over).
 */
function normalizeBillingCapOverrideReason(
  override: BillingCapOverrideInput | undefined,
): string | null {
  if (override === undefined) return null;
  if (typeof override?.reason !== "string") {
    throw new ApiError(400, "billingCapOverride.reason must be text");
  }
  const trimmed = override.reason.trim();
  if (trimmed.length < BILLING_CAP_OVERRIDE_REASON_MIN_LENGTH) {
    throw new ApiError(
      400,
      `billingCapOverride.reason must explain why billing past the cap is authorized (at least ${BILLING_CAP_OVERRIDE_REASON_MIN_LENGTH} characters)`,
    );
  }
  if (trimmed.length > BILLING_CAP_OVERRIDE_REASON_MAX_LENGTH) {
    throw new ApiError(400, `billingCapOverride.reason must be ${BILLING_CAP_OVERRIDE_REASON_MAX_LENGTH} characters or fewer`);
  }
  return trimmed;
}

/** Stated total governs over the line sum when Billy stated one. */
function estimateCapBasis(estimate: { statedTotal?: unknown; totalPrice?: unknown }): BillingCapBasis {
  const statedCents = dollarsToBillingCents(estimate.statedTotal);
  if (statedCents !== null) return { kind: "estimate_stated_total", amountCents: statedCents };
  return { kind: "estimate_total", amountCents: dollarsToBillingCents(estimate.totalPrice) ?? 0 };
}

/** Invoice columns for the override record (who / why / amount). */
function billingCapOverrideColumns(
  evaluation: BillingCapEvaluation & { reason: string },
  actorUserId: string | undefined,
) {
  return {
    billingCapOverrideReason: evaluation.reason,
    billingCapOverrideActorUserId: actorUserId ?? null,
    billingCapOverrideBasisKind: evaluation.basisKind,
    billingCapOverrideCapCents: BigInt(evaluation.capCents),
    billingCapOverridePriorBilledCents: BigInt(evaluation.priorBilledCents),
    billingCapOverrideOverageCents: BigInt(evaluation.overageCents),
    billingCapOverrideAt: new Date(),
  };
}

function billingCapOverrideMetadata(evaluation: BillingCapEvaluation & { reason: string }) {
  return {
    reason: evaluation.reason,
    basisKind: evaluation.basisKind,
    basisCents: evaluation.basisCents,
    approvedChangeOrderCents: evaluation.approvedChangeOrderCents,
    capCents: evaluation.capCents,
    priorBilledCents: evaluation.priorBilledCents,
    invoiceCents: evaluation.invoiceCents,
    cumulativeCents: evaluation.cumulativeCents,
    overageCents: evaluation.overageCents,
  };
}

function toValidDueDate(value: string | null | undefined): Date | undefined {
  if (!value) return undefined;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new ApiError(400, "dueDate must be a valid date");
  return date;
}

function roundUnitCost(value: number): number {
  return Math.round((value + Number.EPSILON) * 10000) / 10000;
}

function allocateInvoiceLineCosts(sourceLineCosts: number[], subtotalCost: number, amount: number): number[] {
  if (sourceLineCosts.length === 0) {
    if (amount !== 0) throw new ApiError(500, "Invoice line-item allocation requires at least one estimate line");
    return [];
  }
  if (subtotalCost <= 0) {
    if (amount !== 0) throw new ApiError(422, "Estimate cannot allocate a nonzero invoice without direct cost");
    return sourceLineCosts.map(() => 0);
  }

  const allocations = sourceLineCosts.map((lineCost) => roundCurrency((amount * lineCost) / subtotalCost));
  const largestLineIndex = sourceLineCosts.reduce(
    (largestIndex, lineCost, index, costs) => (lineCost > costs[largestIndex] ? index : largestIndex),
    0
  );
  const allocatedBeforeResidual = roundCurrency(allocations.reduce((sum, lineCost) => sum + lineCost, 0));
  allocations[largestLineIndex] = roundCurrency(allocations[largestLineIndex] + roundCurrency(amount - allocatedBeforeResidual));

  const allocatedTotal = roundCurrency(allocations.reduce((sum, lineCost) => sum + lineCost, 0));
  if (allocatedTotal !== amount) {
    throw new ApiError(500, "Invoice line-item allocation does not equal the invoice amount");
  }
  return allocations;
}

interface InvoiceQueueRawRow {
  id: string;
  project_id: string;
  invoice_number: number;
  status: string;
  amount: unknown;
  due_date: Date | null;
  updated_at: Date;
  project_name: string;
  customer_name: string | null;
  paid_amount: unknown;
  balance_due: unknown;
}

function toInvoiceQueueItemDTO(row: InvoiceQueueRawRow): InvoiceQueueItemDTO {
  const paidAmount = Number(row.paid_amount);
  const balanceDue = Number(row.balance_due);
  return {
    id: row.id,
    documentNumber: row.invoice_number,
    projectId: row.project_id,
    projectName: row.project_name,
    customerName: row.customer_name,
    status: deriveInvoiceStatus(row.status, row.due_date, balanceDue),
    amount: Number(row.amount),
    paidAmount,
    balanceDue,
    dueDate: row.due_date ? row.due_date.toISOString() : null,
    updatedAt: row.updated_at.toISOString(),
    billingMilestoneId: null,
    milestoneKind: null,
    milestoneLabel: null,
  };
}

export function toInvoiceDTO(
  row: {
    id: string;
    projectId: string;
    estimateId: string | null;
    proposalId: string | null;
    billingMilestoneId?: string | null;
    invoiceNumber: number;
    type: string;
    status: string;
    percentComplete: unknown;
    amount: unknown;
    subtotal?: unknown;
    taxPct?: unknown;
    taxAmount?: unknown;
    dueDate: Date | null;
    notes?: string | null;
    estimatorOverrideJson?: unknown;
    estimatorFrozenJson?: unknown;
    billingCapOverrideReason?: string | null;
    billingCapOverrideActorUserId?: string | null;
    billingCapOverrideBasisKind?: string | null;
    billingCapOverrideCapCents?: bigint | number | null;
    billingCapOverridePriorBilledCents?: bigint | number | null;
    billingCapOverrideOverageCents?: bigint | number | null;
    billingCapOverrideAt?: Date | null;
    sentAt: Date | null;
    viewedAt?: Date | null;
    paidAt: Date | null;
    createdAt: Date;
    payments?: Array<{
      id: string;
      amount: unknown;
      paymentDate: Date;
      method: string;
      createdAt: Date;
      refunds?: Array<{ amountCents: bigint | number; status: string }>;
    }>;
    deliveries?: Array<{
      id: string;
      eventType: string;
      deliveryChannel: string;
      recipientEmail: string | null;
      actorUserId: string | null;
      metadataJson: Prisma.JsonValue | null;
      occurredAt: Date;
      createdAt: Date;
    }>;
  },
  contractRelation: InvoiceContractRelationDTO = {
    resolution: "none",
    contractId: null,
    status: null,
    signedAt: null,
  }
): InvoiceDTO {
  const payments = (row.payments ?? []).map(toInvoicePaymentDTO);
  const financials = calculateInvoiceFinancials(row.amount, row.status, row.payments ?? []);

  return {
    id: row.id,
    projectId: row.projectId,
    estimateId: row.estimateId,
    proposalId: row.proposalId,
    billingMilestoneId: row.billingMilestoneId ?? null,
    contractRelation,
    invoiceNumber: row.invoiceNumber,
    type: row.type,
    status: deriveInvoiceStatus(row.status, row.dueDate, financials.balanceDue),
    percentComplete: row.percentComplete != null ? Number(row.percentComplete) : null,
    amount: Number(row.amount),
    subtotal: row.subtotal != null ? Number(row.subtotal) : Number(row.amount),
    taxPct: row.taxPct != null ? Number(row.taxPct) : 0,
    taxAmount: row.taxAmount != null ? Number(row.taxAmount) : 0,
    dueDate: row.dueDate,
    notes: row.notes ?? null,
    estimatorOverride: estimatorOverrideToDto(row.estimatorOverrideJson),
    // Frozen-only here (sync mapper); getById resolves the live
    // fall-through for display. List rows show the frozen value.
    estimator: resolveDocumentEstimator({
      frozen: documentEstimatorFromSnapshot(row.estimatorFrozenJson as Record<string, unknown> | null),
      override: estimatorOverrideFromJson(row.estimatorOverrideJson),
    }),
    billingCapOverride:
      row.billingCapOverrideReason && row.billingCapOverrideAt
        ? {
            reason: row.billingCapOverrideReason,
            actorUserId: row.billingCapOverrideActorUserId ?? null,
            basisKind: row.billingCapOverrideBasisKind ?? "",
            capCents: Number(row.billingCapOverrideCapCents ?? 0),
            priorBilledCents: Number(row.billingCapOverridePriorBilledCents ?? 0),
            overageCents: Number(row.billingCapOverrideOverageCents ?? 0),
            recordedAt: row.billingCapOverrideAt,
          }
        : null,
    sentAt: row.sentAt,
    viewedAt: row.viewedAt ?? null,
    paidAt: row.paidAt,
    createdAt: row.createdAt,
    ...financials,
    payments,
    deliveries: (row.deliveries ?? []).map(toDeliveryDTO),
  };
}

function deriveInvoiceStatus(status: string, dueDate: Date | null, balanceDue: number): ReturnType<typeof normalizeInvoiceStatus> {
  const normalized = normalizeInvoiceStatus(status);
  if (["sent", "viewed", "partially_paid"].includes(normalized) && dueDate && dueDate < new Date() && balanceDue > 0) {
    return "overdue";
  }
  return normalized;
}

function toLineItemDTO(row: {
  id: string;
  description: string;
  quantity: unknown;
  unitOfMeasure: string;
  unitPrice: unknown;
  lineTotal: unknown;
  sortOrder: number;
}): InvoiceLineItemDTO {
  return {
    id: row.id,
    description: row.description,
    quantity: Number(row.quantity),
    unitOfMeasure: row.unitOfMeasure,
    unitPrice: Number(row.unitPrice),
    lineTotal: Number(row.lineTotal),
    sortOrder: row.sortOrder,
  };
}

function toDeliveryDTO(row: {
  id: string;
  eventType: string;
  deliveryChannel: string;
  recipientEmail: string | null;
  actorUserId: string | null;
  metadataJson: Prisma.JsonValue | null;
  occurredAt: Date;
  createdAt: Date;
}): InvoiceDeliveryDTO {
  return {
    id: row.id,
    eventType: row.eventType,
    deliveryChannel: row.deliveryChannel,
    recipientEmail: row.recipientEmail,
    actorUserId: row.actorUserId,
    metadata: asRecord(row.metadataJson),
    occurredAt: row.occurredAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
  };
}

function asRecord(value: Prisma.JsonValue | null): Record<string, unknown> | null {
  if (!value || Array.isArray(value) || typeof value !== "object") return null;
  return value as Record<string, unknown>;
}

export function assertInvoiceWriteAccess(role?: string) {
  if (!role || !hasPermission(role, "billing.write")) {
    throw new ApiError(403, "You do not have permission to manage invoices");
  }
}

function followUpExcludedRawStatuses(voidedRawStatuses: string[]): string[] {
  return [...new Set([...voidedRawStatuses, "paid"])];
}
