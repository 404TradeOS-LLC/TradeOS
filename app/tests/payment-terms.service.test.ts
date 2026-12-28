/**
 * S102 service tests against an in-memory Prisma fake: terms authoring,
 * acceptance freeze, milestone billing/waive/mark-due, change-order
 * adjustment append, and org defaults. RLS itself is proven by the live
 * integration suite, not here.
 */

const state = {
  proposal: {
    id: "proposal-1",
    projectId: "project-1",
    status: "draft",
    finalPrice: "7105.07",
    paymentScheduleJson: null as unknown,
    project: { orgId: "org-1" },
    contracts: [] as Array<{ id: string }>,
  },
  terms: null as null | Record<string, unknown>,
  rows: [] as Array<Record<string, unknown>>,
  plan: null as null | Record<string, unknown>,
  extraPlans: [] as Array<Record<string, unknown>>,
  milestones: [] as Array<Record<string, unknown>>,
  jobs: [] as Array<Record<string, unknown>>,
  changeOrders: [] as Array<Record<string, unknown>>,
  coBillings: [] as Array<Record<string, unknown>>,
  invoices: [] as Array<Record<string, unknown>>,
  payments: [] as Array<Record<string, unknown>>,
  settings: null as null | { settingsJson: Record<string, unknown> },
  invoiceSeq: 0,
};

function resetState() {
  state.proposal.status = "draft";
  state.proposal.finalPrice = "7105.07";
  state.proposal.paymentScheduleJson = null;
  state.proposal.contracts = [];
  state.terms = null;
  state.rows = [];
  state.plan = null;
  state.extraPlans = [];
  state.milestones = [];
  state.jobs = [
    { id: "job-1", orgId: "org-1", projectId: "project-1", sourceProposalId: "proposal-1" },
  ];
  state.changeOrders = [];
  state.coBillings = [];
  state.invoices = [];
  state.payments = [];
  state.settings = null;
  state.invoiceSeq = 0;
}

const mockPrisma: Record<string, unknown> = {
  $transaction: jest.fn(async (operation: (tx: unknown) => Promise<unknown>) => operation(mockPrisma)),
  proposal: {
    findFirst: jest.fn(async () => state.proposal),
    update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
      Object.assign(state.proposal, data);
      return state.proposal;
    }),
  },
  proposalPaymentTerms: {
    findUnique: jest.fn(async () =>
      state.terms ? { ...state.terms, rows: [...state.rows] } : null,
    ),
    upsert: jest.fn(async ({ create, update }: { create: Record<string, unknown>; update: Record<string, unknown> }) => {
      state.terms = state.terms
        ? { ...state.terms, ...update }
        : { id: "terms-1", ...create };
      return state.terms;
    }),
    deleteMany: jest.fn(async () => {
      state.terms = null;
      state.rows = [];
      return { count: 1 };
    }),
  },
  proposalPaymentScheduleRow: {
    deleteMany: jest.fn(async () => {
      state.rows = [];
      return { count: 0 };
    }),
    createMany: jest.fn(async ({ data }: { data: Array<Record<string, unknown>> }) => {
      state.rows = data.map((row, index) => ({ id: `row-${index}`, ...row }));
      return { count: data.length };
    }),
  },
  billingPlan: {
    findUnique: jest.fn(async ({ where }: { where: { id?: string; proposalId?: string } }) => {
      const plan =
        [state.plan, ...state.extraPlans].find(
          (candidate) =>
            (where.id !== undefined && candidate?.id === where.id) ||
            (where.proposalId !== undefined && candidate?.proposalId === where.proposalId),
        ) ?? null;
      return plan
        ? { ...plan, milestones: state.milestones.filter((row) => row.planId === plan.id).sort((a, b) => Number(a.sortOrder) - Number(b.sortOrder)) }
        : null;
    }),
    findMany: jest.fn(async ({ where }: { where: Record<string, unknown> }) =>
      [state.plan, ...state.extraPlans]
        .filter(Boolean)
        .filter((plan) =>
          Object.entries(where).every(
            ([key, value]) => (plan as Record<string, unknown>)[key] === value,
          ),
        )
        .sort(
          (a, b) =>
            new Date((b as Record<string, unknown>).acceptedAt as Date).getTime() -
            new Date((a as Record<string, unknown>).acceptedAt as Date).getTime(),
        )
        .map((plan) => ({ id: (plan as Record<string, unknown>).id })),
    ),
    findFirst: jest.fn(async ({ where }: { where: Record<string, unknown> }) => {
      const plans = [state.plan, ...state.extraPlans].filter(Boolean) as Array<Record<string, unknown>>;
      const matches = (plan: Record<string, unknown>, clause: Record<string, unknown>) =>
        Object.entries(clause).every(([key, value]) => plan[key] === value);
      const plan = plans.find((candidate) => {
        const { OR, ...rest } = where;
        if (!matches(candidate, rest)) return false;
        if (Array.isArray(OR)) return OR.some((clause) => matches(candidate, clause as Record<string, unknown>));
        return true;
      });
      return plan
        ? { ...plan, milestones: state.milestones.filter((row) => row.planId === plan.id).sort((a, b) => Number(a.sortOrder) - Number(b.sortOrder)) }
        : null;
    }),
    create: jest.fn(async ({ data }: { data: Record<string, unknown> & { milestones: { create: Array<Record<string, unknown>> } } }) => {
      const { milestones, ...plan } = data;
      state.plan = { id: "plan-1", ...plan };
      state.milestones = milestones.create.map((row, index) => ({
        id: `milestone-${index}`,
        planId: "plan-1",
        invoiceId: null,
        changeOrderId: null,
        waiveReason: null,
        ...row,
      }));
      return state.plan;
    }),
    update: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
      const plan = [state.plan, ...state.extraPlans].find((candidate) => candidate?.id === where.id);
      Object.assign(plan ?? {}, data);
      return plan;
    }),
  },
  billingMilestone: {
    findMany: jest.fn(async ({ where, take, orderBy }: { where: Record<string, unknown>; take?: number; orderBy?: unknown }) => {
      // Plan-lock milestone ID re-read (credit netting).
      if (where.planId !== undefined && where.sortOrder === undefined && where.dueTrigger === undefined && where.orgId === undefined) {
        return state.milestones.filter((row) => row.planId === where.planId).map((row) => ({ id: row.id }));
      }
      // Split-sibling lookup: plan rows after a sortOrder.
      if (where.planId !== undefined && where.sortOrder !== undefined) {
        const gt = (where.sortOrder as { gt: number }).gt;
        return state.milestones
          .filter((row) => row.planId === where.planId && row.orgId === where.orgId && Number(row.sortOrder) > gt)
          .sort((a, b) => Number(b.sortOrder) - Number(a.sortOrder))
          .map((row) => ({ id: row.id, sortOrder: row.sortOrder }));
      }
      // Fixed-date sweep lookup.
      if (where.dueTrigger === "fixed_date") {
        const lte = (where.dueDate as { lte: Date }).lte;
        const statuses = (where.status as { in: string[] }).in;
        return state.milestones
          .filter(
            (row) =>
              row.dueTrigger === "fixed_date" &&
              row.dueDate instanceof Date &&
              row.dueDate.getTime() <= lte.getTime() &&
              row.dueAt == null &&
              statuses.includes(String(row.status)) &&
              Number(row.amountCents) > 0,
          )
          .slice(0, take ?? Number.MAX_SAFE_INTEGER)
          .map((row) => ({
            id: row.id,
            orgId: row.orgId,
            status: row.status,
            dueDate: row.dueDate,
            plan: { projectId: state.plan?.projectId },
          }));
      }
      void orderBy;
      return state.milestones
        .filter(
          (row) =>
            (where.kind === undefined ||
              (typeof where.kind === "string"
                ? row.kind === where.kind
                : row.kind !== (where.kind as { not: string }).not)) &&
            row.orgId === where.orgId &&
            row.invoiceId === null &&
            Number(row.amountCents) > 0 &&
            !["waived", "void", "paid"].includes(String(row.status)) &&
            (row.dueAt != null ||
              row.status === "due" ||
              (row.dueTrigger === "fixed_date" &&
                row.dueDate instanceof Date &&
                row.dueDate.getTime() <= Date.now())),
        )
        .map((row) => ({
          ...row,
          plan: { projectId: state.plan?.projectId, proposalId: state.plan?.proposalId },
        }))
        .slice(0, take ?? Number.MAX_SAFE_INTEGER);
    }),
    findFirst: jest.fn(async ({ where }: { where: Record<string, unknown> }) => {
      const found = state.milestones.find(
        (row) =>
          (where.id === undefined || row.id === where.id) &&
          (where.invoiceId === undefined || row.invoiceId === where.invoiceId) &&
          (where.orgId === undefined || row.orgId === where.orgId),
      );
      return found ? { ...found, plan: state.plan } : null;
    }),
    findUnique: jest.fn(async ({ where }: { where: Record<string, unknown> }) =>
      state.milestones.find((row) => row.changeOrderId === where.changeOrderId) ?? null,
    ),
    create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
      const row = {
        id: `milestone-${state.milestones.length}`,
        invoiceId: null,
        waiveReason: null,
        dueDate: null,
        dueAt: null,
        notes: null,
        ...data,
      };
      state.milestones.push(row);
      return row;
    }),
    update: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
      const row = state.milestones.find((entry) => entry.id === where.id);
      Object.assign(row ?? {}, data);
      return row;
    }),
    updateMany: jest.fn(async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
      if (where.id !== undefined) {
        const row = state.milestones.find((entry) => entry.id === where.id);
        if (!row || row.dueAt !== where.dueAt || row.status !== where.status) return { count: 0 };
        Object.assign(row, data);
        return { count: 1 };
      }
      let count = 0;
      for (const row of state.milestones) {
        const statusClause = where.status as string | { in: string[] };
        const statusMatches =
          typeof statusClause === "string"
            ? row.status === statusClause
            : statusClause.in.includes(String(row.status));
        if (
          row.planId === where.planId &&
          row.dueTrigger === where.dueTrigger &&
          statusMatches &&
          (where.dueAt === undefined || row.dueAt === where.dueAt)
        ) {
          Object.assign(row, data);
          count += 1;
        }
      }
      return { count };
    }),
  },
  invoice: {
    findFirst: jest.fn(async ({ where }: { where: { id: string } }) =>
      state.invoices.find((row) => row.id === where.id) ?? null,
    ),
    update: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
      const row = state.invoices.find((entry) => entry.id === where.id);
      Object.assign(row ?? {}, data);
      return row;
    }),
    updateMany: jest.fn(async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
      for (const row of state.invoices) {
        if (row.id === where.id && row.billingMilestoneId === where.billingMilestoneId) {
          Object.assign(row, data);
        }
      }
      return { count: 1 };
    }),
  },
  payment: {
    findMany: jest.fn(async ({ where }: { where: { invoiceId: string } }) =>
      state.payments
        .filter((row) => row.invoiceId === where.invoiceId)
        .map((row) => ({
          ...row,
          refunds: ((row.refunds as Array<Record<string, unknown>>) ?? []).filter(
            (refund) => refund.status === "succeeded",
          ),
        })),
    ),
  },
  job: {
    findFirst: jest.fn(async ({ where }: { where: Record<string, unknown> }) =>
      state.jobs.find(
        (row) =>
          (where.id === undefined || row.id === where.id) &&
          (where.sourceProposalId === undefined || row.sourceProposalId === where.sourceProposalId) &&
          (where.orgId === undefined || row.orgId === where.orgId) &&
          (where.projectId === undefined || row.projectId === where.projectId),
      ) ?? null,
    ),
  },
  changeOrder: {
    findFirst: jest.fn(async ({ where }: { where: Record<string, unknown> }) =>
      state.changeOrders.find(
        (row) =>
          (where.id === undefined || row.id === where.id) &&
          (where.projectId === undefined || row.projectId === where.projectId),
      ) ?? null,
    ),
  },
  changeOrderBilling: {
    groupBy: jest.fn(async ({ where }: { where: { changeOrderId: string } }) => {
      const billedAmount = state.coBillings
        .filter((row) => row.changeOrderId === where.changeOrderId)
        .filter((row) => state.invoices.find((invoice) => invoice.id === row.invoiceId)?.status !== "void")
        .reduce((sum, row) => sum + Number(row.billedAmount), 0);
      return billedAmount > 0 ? [{ changeOrderId: where.changeOrderId, _sum: { billedAmount } }] : [];
    }),
    create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
      const row = { id: `cob-${state.coBillings.length}`, ...data };
      state.coBillings.push(row);
      return row;
    }),
  },
  project: {
    findMany: jest.fn(async () => [
      { id: "project-1", name: "Kitchen remodel", customer: { name: "Customer One" } },
    ]),
  },
  organizationSettings: {
    findUnique: jest.fn(async () => state.settings),
    update: jest.fn(async ({ data }: { data: { settingsJson: Record<string, unknown> } }) => {
      state.settings = { settingsJson: data.settingsJson };
      return state.settings;
    }),
    upsert: jest.fn(async ({ create, update }: { create: { settingsJson: Record<string, unknown> }; update: { settingsJson: Record<string, unknown> } }) => {
      state.settings = { settingsJson: state.settings ? update.settingsJson : create.settingsJson };
      return state.settings;
    }),
  },
};

const mockCreateInvoice = jest.fn(async (input: Record<string, unknown>) => {
  state.invoiceSeq += 1;
  const invoice = {
    id: `invoice-${state.invoiceSeq}`,
    status: "draft",
    billingMilestoneId: null,
    ...input,
  };
  state.invoices.push(invoice);
  return { invoice, replayed: false };
});

jest.mock("../db/client", () => ({ prisma: mockPrisma, basePrisma: mockPrisma }));
jest.mock("../modules/intelligence/service", () => ({
  ActivityTimelineService: jest.fn().mockImplementation(() => ({
    record: jest.fn().mockResolvedValue(undefined),
  })),
}));
jest.mock("../modules/invoices/service", () => ({
  InvoicesService: jest.fn().mockImplementation(() => ({
    createWithIdempotency: mockCreateInvoice,
  })),
  assertInvoiceWriteAccess: jest.fn(),
}));

import { PaymentTermsService, deriveMilestoneStatus } from "../modules/payment-terms/service";

const service = new PaymentTermsService();
const TERMS = {
  rows: [
    { kind: "deposit" as const, label: "Deposit", basis: "percent" as const, percentBp: 3000, dueTrigger: "on_acceptance" as const },
    { kind: "milestone" as const, label: "Progress", basis: "percent" as const, percentBp: 4000, dueTrigger: "on_job_start" as const },
    { kind: "final" as const, label: "Balance on completion", basis: "remainder" as const, dueTrigger: "on_completion" as const },
  ],
  paymentTermsNote: "Deposit due on signing; balance on completion.",
};

beforeEach(() => {
  resetState();
  jest.clearAllMocks();
});

describe("S102 payment terms service", () => {
  it("authors terms cent-exact and mirrors the legacy JSON schedule", async () => {
    const terms = await service.putTerms("proposal-1", TERMS, "org-1");
    expect(terms.totalCents).toBe(710507);
    expect(terms.rows.map((row) => row.amountCents)).toEqual([213152, 284203, 213152]);
    expect(state.rows).toHaveLength(3);
    const mirror = state.proposal.paymentScheduleJson as Array<{ amountPercent: number }>;
    expect(mirror.reduce((sum, row) => sum + row.amountPercent, 0)).toBeCloseTo(100, 6);
    const read = await service.getTerms("proposal-1", "org-1");
    expect(read?.legacy).toBe(false);
    expect(read?.paymentTermsNote).toContain("Deposit due on signing");
  });

  it("refuses terms on an accepted proposal and a mismatched schedule", async () => {
    await expect(
      service.putTerms("proposal-1", { rows: [{ label: "Half", basis: "percent", percentBp: 5000 }] }, "org-1"),
    ).rejects.toMatchObject({ statusCode: 400, details: { code: "SCHEDULE_SUM_MISMATCH" } });
    state.proposal.status = "accepted";
    await expect(service.putTerms("proposal-1", TERMS, "org-1")).rejects.toMatchObject({ statusCode: 409 });
  });

  it("presents a legacy schedule converted, without persisting it", async () => {
    state.proposal.paymentScheduleJson = [
      { label: "Deposit", amountPercent: 50 },
      { label: "Completion", amountPercent: 50 },
    ];
    const terms = await service.getTerms("proposal-1", "org-1");
    expect(terms?.legacy).toBe(true);
    expect(terms?.rows.map((row) => row.amountCents)).toEqual([355254, 355253]);
    expect(state.terms).toBeNull();
  });

  it("revalidates on finalPrice change and refuses a breaking edit", async () => {
    await service.putTerms("proposal-1", TERMS, "org-1");
    const prepared = await service.revalidateForPriceChange("proposal-1", 8000, "org-1");
    expect(prepared?.rows.map((row) => row.amountCents)).toEqual([240000, 320000, 240000]);
    await service.putTerms(
      "proposal-1",
      {
        rows: [
          { kind: "deposit", label: "Deposit", basis: "fixed", fixedCents: 200000 },
          { label: "Rest", basis: "fixed", fixedCents: 510507 },
        ],
      },
      "org-1",
    );
    await expect(service.revalidateForPriceChange("proposal-1", 8000, "org-1")).rejects.toMatchObject({
      details: { code: "SCHEDULE_SUM_MISMATCH" },
    });
  });

  it("freezes a billing plan at acceptance with the deposit due", async () => {
    await service.putTerms("proposal-1", TERMS, "org-1");
    const prepared = await service.validateForTransition("proposal-1", "org-1");
    const acceptedAt = new Date("2026-12-21T12:00:00.000Z");
    const plan = await service.freezeOnAcceptance({
      proposalId: "proposal-1",
      projectId: "project-1",
      orgId: "org-1",
      acceptedAt,
      prepared,
    });
    expect(plan?.totalCents).toBe(710507);
    expect(plan?.depositDue).toBe(true);
    expect(plan?.milestones.map((row) => row.status)).toEqual(["due", "scheduled", "scheduled"]);
    expect(plan?.milestones[0].displayAmountDollars).toBe(2132);
    // Double-freeze returns the same plan, never a duplicate.
    const again = await service.freezeOnAcceptance({
      proposalId: "proposal-1",
      projectId: "project-1",
      orgId: "org-1",
      acceptedAt,
      prepared,
    });
    expect(again?.id).toBe(plan?.id);
    expect(state.milestones).toHaveLength(3);
    const billingPlanMock = mockPrisma.billingPlan as { create: jest.Mock };
    expect(billingPlanMock.create).toHaveBeenCalledTimes(1);
  });

  it("bills a milestone idempotently at the exact cent amount", async () => {
    await service.putTerms("proposal-1", TERMS, "org-1");
    const prepared = await service.validateForTransition("proposal-1", "org-1");
    await service.freezeOnAcceptance({
      proposalId: "proposal-1",
      projectId: "project-1",
      orgId: "org-1",
      acceptedAt: new Date(),
      prepared,
    });
    const billed = await service.billMilestone("milestone-0", "org-1", { userId: "user-1", role: "owner" });
    expect(billed.replayed).toBe(false);
    expect(billed.milestone.status).toBe("invoiced");
    expect(mockCreateInvoice).toHaveBeenCalledTimes(1);
    const input = mockCreateInvoice.mock.calls[0][0] as { lineItems: Array<{ lineTotal: number }> };
    expect(input.lineItems[0].lineTotal).toBe(2131.52);
    const replay = await service.billMilestone("milestone-0", "org-1", { userId: "user-1", role: "owner" });
    expect(replay.replayed).toBe(true);
    expect(replay.invoiceId).toBe(billed.invoiceId);
    expect(mockCreateInvoice).toHaveBeenCalledTimes(1);
  });

  it("derives partially_paid / paid from recorded payments and reverts on void", async () => {
    await service.putTerms("proposal-1", TERMS, "org-1");
    const prepared = await service.validateForTransition("proposal-1", "org-1");
    await service.freezeOnAcceptance({
      proposalId: "proposal-1",
      projectId: "project-1",
      orgId: "org-1",
      acceptedAt: new Date(),
      prepared,
    });
    const billed = await service.billMilestone("milestone-0", "org-1", {});
    state.payments.push({ invoiceId: billed.invoiceId, amount: "1000.00", status: "recorded" });
    await service.recomputeForInvoice(billed.invoiceId, "org-1");
    let plan = await service.getBillingPlanForProject("project-1", "org-1");
    expect(plan?.milestones[0].status).toBe("partially_paid");
    expect(plan?.milestones[0].balanceCents).toBe(113152);
    state.payments.push({ invoiceId: billed.invoiceId, amount: "1131.52", status: "recorded" });
    await service.recomputeForInvoice(billed.invoiceId, "org-1");
    plan = await service.getBillingPlanForProject("project-1", "org-1");
    expect(plan?.milestones[0].status).toBe("paid");
    expect(plan?.paidCents).toBe(213152);

    const second = await service.billMilestone("milestone-1", "org-1", {});
    state.invoices.find((row) => row.id === second.invoiceId)!.status = "void";
    await service.recomputeForInvoice(second.invoiceId, "org-1");
    plan = await service.getBillingPlanForProject("project-1", "org-1");
    expect(plan?.milestones[1].invoiceId).toBeNull();
    expect(plan?.milestones[1].status).toBe("scheduled");
  });

  it("marks due and waives with an audited reason", async () => {
    await service.putTerms("proposal-1", TERMS, "org-1");
    const prepared = await service.validateForTransition("proposal-1", "org-1");
    await service.freezeOnAcceptance({
      proposalId: "proposal-1",
      projectId: "project-1",
      orgId: "org-1",
      acceptedAt: new Date(),
      prepared,
    });
    const due = await service.markMilestoneDue("milestone-1", "org-1", "user-1");
    expect(due.status).toBe("due");
    await expect(service.waiveMilestone("milestone-2", "org-1", "")).rejects.toMatchObject({ statusCode: 400 });
    const waived = await service.waiveMilestone("milestone-2", "org-1", "Customer supplied materials", "user-1");
    expect(waived.status).toBe("waived");
    expect(waived.waiveReason).toBe("Customer supplied materials");
    await expect(service.billMilestone("milestone-2", "org-1", {})).rejects.toMatchObject({ statusCode: 409 });
  });

  it("appends change-order adjustments idempotently, including credits (D6)", async () => {
    await service.putTerms("proposal-1", TERMS, "org-1");
    const prepared = await service.validateForTransition("proposal-1", "org-1");
    await service.freezeOnAcceptance({
      proposalId: "proposal-1",
      projectId: "project-1",
      orgId: "org-1",
      acceptedAt: new Date(),
      prepared,
    });
    const adjustment = await service.appendChangeOrderAdjustment({
      projectId: "project-1",
      orgId: "org-1",
      changeOrderId: "co-1",
      coNumber: 1,
      amount: 650,
    });
    expect(adjustment?.label).toBe("Change order #1");
    expect(adjustment?.amountCents).toBe(65000);
    const replay = await service.appendChangeOrderAdjustment({
      projectId: "project-1",
      orgId: "org-1",
      changeOrderId: "co-1",
      coNumber: 1,
      amount: 650,
    });
    expect(replay?.id).toBe(adjustment?.id);
    await service.appendChangeOrderAdjustment({
      projectId: "project-1",
      orgId: "org-1",
      changeOrderId: "co-2",
      coNumber: 2,
      amount: -100,
    });
    const plan = await service.getBillingPlanForProject("project-1", "org-1");
    expect(plan?.totalCents).toBe(710507 + 65000 - 10000);
    expect(plan?.milestones).toHaveLength(5);
  });

  it("fires job triggers as visibility-only due state (D4/D9)", async () => {
    await service.putTerms("proposal-1", TERMS, "org-1");
    const prepared = await service.validateForTransition("proposal-1", "org-1");
    await service.freezeOnAcceptance({
      proposalId: "proposal-1",
      projectId: "project-1",
      orgId: "org-1",
      acceptedAt: new Date(),
      prepared,
    });
    const fired = await service.fireJobTrigger({
      jobId: "job-1",
      projectId: "project-1",
      orgId: "org-1",
      trigger: "on_job_start",
      at: new Date(),
    });
    expect(fired).toBe(1);
    const plan = await service.getBillingPlanForProject("project-1", "org-1");
    expect(plan?.jobId).toBe("job-1");
    expect(plan?.milestones[1].status).toBe("due");
    expect(state.invoices).toHaveLength(0); // never auto-invoices
  });

  it("stores and returns org defaults, refusing a broken template (D5)", async () => {
    const saved = await service.putOrgDefaults("org-1", {
      rows: TERMS.rows,
      paymentTermsNote: "Standard terms",
    });
    expect(saved.rows).toHaveLength(3);
    const read = await service.getOrgDefaults("org-1");
    expect(read?.paymentTermsNote).toBe("Standard terms");
    await expect(
      service.putOrgDefaults("org-1", { rows: [{ label: "Half", basis: "percent", percentBp: 5000 }], paymentTermsNote: null }),
    ).rejects.toMatchObject({ details: { code: "SCHEDULE_SUM_MISMATCH" } });
  });

  it("derives milestone status from first principles", () => {
    const base = {
      storedStatus: "scheduled",
      amountCents: 10000,
      paidCents: 0,
      invoiceId: null,
      dueAt: null,
      dueTrigger: "manual",
      dueDate: null,
    };
    expect(deriveMilestoneStatus(base)).toBe("scheduled");
    expect(deriveMilestoneStatus({ ...base, dueAt: new Date() })).toBe("due");
    expect(deriveMilestoneStatus({ ...base, invoiceId: "inv-1" })).toBe("invoiced");
    expect(deriveMilestoneStatus({ ...base, invoiceId: "inv-1", paidCents: 1 })).toBe("partially_paid");
    expect(deriveMilestoneStatus({ ...base, invoiceId: "inv-1", paidCents: 10000 })).toBe("paid");
    expect(deriveMilestoneStatus({ ...base, storedStatus: "waived", paidCents: 10000 })).toBe("waived");
    expect(
      deriveMilestoneStatus({
        ...base,
        dueTrigger: "fixed_date",
        dueDate: new Date("2026-01-01T00:00:00Z"),
        now: new Date("2026-12-21T00:00:00Z"),
      }),
    ).toBe("due");
  });
});

describe("S102 due-milestone queue visibility", () => {
  it("lists due unbilled milestones deposit-first and excludes scheduled/waived/billed rows", async () => {
    await service.putTerms("proposal-1", TERMS, "org-1");
    const prepared = await service.validateForTransition("proposal-1", "org-1");
    await service.freezeOnAcceptance({
      proposalId: "proposal-1",
      projectId: "project-1",
      orgId: "org-1",
      acceptedAt: new Date(),
      prepared,
    });
    // Progress becomes due too; balance stays scheduled.
    await service.markMilestoneDue("milestone-1", "org-1", "user-1");
    const due = await service.listDueMilestones("org-1");
    expect(due.map((milestone) => milestone.kind)).toEqual(["deposit", "milestone"]);
    expect(due[0]).toMatchObject({
      label: "Deposit",
      amountCents: 213152,
      projectId: "project-1",
      projectName: "Kitchen remodel",
      customerName: "Customer One",
      status: "due",
      invoiceId: null,
    });
    // Billing the deposit removes it from the due queue (invoice queue owns it now).
    await service.billMilestone("milestone-0", "org-1", { userId: "user-1", role: "owner" });
    const afterBilling = await service.listDueMilestones("org-1");
    expect(afterBilling.map((milestone) => milestone.id)).toEqual(["milestone-1"]);
    // Foreign org sees nothing.
    expect(await service.listDueMilestones("org-2")).toEqual([]);
  });
});

describe("S102 review repairs (PR #1604 Codex threads)", () => {
  async function freezePlan() {
    await service.putTerms("proposal-1", TERMS, "org-1");
    const prepared = await service.validateForTransition("proposal-1", "org-1");
    await service.freezeOnAcceptance({
      proposalId: "proposal-1",
      projectId: "project-1",
      orgId: "org-1",
      acceptedAt: new Date(),
      prepared,
    });
  }

  it("subtracts succeeded refunds from milestone paid/balance (full refund reopens)", async () => {
    await freezePlan();
    const billed = await service.billMilestone("milestone-0", "org-1", {});
    state.payments.push({
      invoiceId: billed.invoiceId,
      amount: "2131.52",
      status: "recorded",
      refunds: [
        { amountCents: 100000n, status: "succeeded" },
        { amountCents: 50000n, status: "pending" },
      ],
    });
    let plan = await service.getBillingPlanForProject("project-1", "org-1");
    expect(plan?.milestones[0].paidCents).toBe(113152);
    expect(plan?.milestones[0].balanceCents).toBe(100000);
    expect(plan?.milestones[0].status).toBe("partially_paid");
    // Refund the rest: no longer paid, full balance back.
    (state.payments[0].refunds as Array<Record<string, unknown>>).push({
      amountCents: 113152n,
      status: "succeeded",
    });
    plan = await service.getBillingPlanForProject("project-1", "org-1");
    expect(plan?.milestones[0].paidCents).toBe(0);
    expect(plan?.milestones[0].balanceCents).toBe(213152);
    expect(plan?.milestones[0].status).toBe("invoiced");
    expect(plan?.paidCents).toBe(0);
  });

  it("writes the change-order ledger when billing an adjustment milestone", async () => {
    await freezePlan();
    state.changeOrders.push({ id: "co-1", projectId: "project-1", amount: "650.00", status: "approved" });
    const adjustment = await service.appendChangeOrderAdjustment({
      projectId: "project-1", orgId: "org-1", changeOrderId: "co-1", coNumber: 1, amount: 650,
    });
    const billed = await service.billMilestone(adjustment!.id, "org-1", {});
    expect(state.coBillings).toEqual([
      expect.objectContaining({ invoiceId: billed.invoiceId, changeOrderId: "co-1", billedAmount: 650 }),
    ]);
  });

  it("refuses to bill an adjustment already billed (full or partial) via another invoice", async () => {
    await freezePlan();
    state.changeOrders.push({ id: "co-1", projectId: "project-1", amount: "650.00", status: "approved" });
    const adjustment = await service.appendChangeOrderAdjustment({
      projectId: "project-1", orgId: "org-1", changeOrderId: "co-1", coNumber: 1, amount: 650,
    });
    state.invoices.push({ id: "invoice-estimate", status: "sent" });
    state.coBillings.push({ invoiceId: "invoice-estimate", changeOrderId: "co-1", billedAmount: 325 });
    await expect(service.billMilestone(adjustment!.id, "org-1", {})).rejects.toMatchObject({ statusCode: 409 });
    expect(mockCreateInvoice).not.toHaveBeenCalled();
    // Voiding that invoice releases the ledger amount; billing proceeds.
    state.invoices[0].status = "void";
    const billed = await service.billMilestone(adjustment!.id, "org-1", {});
    expect(billed.replayed).toBe(false);
    expect(state.coBillings).toHaveLength(2);
  });

  it("scopes job triggers to the job's own plan, never project recency or standalone jobs", async () => {
    await freezePlan();
    // Second accepted proposal/job on the same project, accepted later.
    state.extraPlans.push({
      id: "plan-2", orgId: "org-1", projectId: "project-1", proposalId: "proposal-2",
      jobId: null, totalCents: 100000n, paymentTermsNote: null, acceptedAt: new Date(),
    });
    state.milestones.push({
      id: "milestone-plan2-final", orgId: "org-1", planId: "plan-2", sortOrder: 0,
      kind: "final", label: "Balance", amountCents: 100000n, dueTrigger: "on_completion",
      dueDate: null, dueAt: null, status: "scheduled", invoiceId: null,
      changeOrderId: null, waiveReason: null, notes: null,
    });
    state.jobs.push(
      { id: "job-2", orgId: "org-1", projectId: "project-1", sourceProposalId: "proposal-2" },
      { id: "job-standalone", orgId: "org-1", projectId: "project-1", sourceProposalId: null },
    );
    const firedStandalone = await service.fireJobTrigger({
      jobId: "job-standalone", projectId: "project-1", orgId: "org-1",
      trigger: "on_completion", at: new Date(),
    });
    expect(firedStandalone).toBe(0);
    const firedA = await service.fireJobTrigger({
      jobId: "job-1", projectId: "project-1", orgId: "org-1",
      trigger: "on_completion", at: new Date(),
    });
    expect(firedA).toBe(1);
    expect(state.milestones.find((row) => row.id === "milestone-2")?.status).toBe("due");
    expect(state.milestones.find((row) => row.id === "milestone-plan2-final")?.status).toBe("scheduled");
    const firedB = await service.fireJobTrigger({
      jobId: "job-2", projectId: "project-1", orgId: "org-1",
      trigger: "on_completion", at: new Date(),
    });
    expect(firedB).toBe(1);
    expect(state.milestones.find((row) => row.id === "milestone-plan2-final")?.status).toBe("due");
    expect(state.extraPlans[0].jobId).toBe("job-2");
  });

  it("validates relational terms whose legacy mirror rounds a row to 0%", async () => {
    state.proposal.finalPrice = "50000.00";
    const terms = await service.putTerms(
      "proposal-1",
      {
        rows: [
          { kind: "deposit", label: "Booking fee", basis: "fixed", fixedCents: 100, dueTrigger: "on_acceptance" },
          { kind: "final", label: "Balance", basis: "remainder", dueTrigger: "on_completion" },
        ],
      },
      "org-1",
    );
    expect(terms.rows.map((row) => row.amountCents)).toEqual([100, 4999900]);
    const mirror = state.proposal.paymentScheduleJson as Array<{ amountPercent: number }>;
    expect(mirror.map((row) => row.amountPercent)).toEqual([0, 100]);
    const prepared = await service.validateForTransition("proposal-1", "org-1");
    expect(prepared?.legacy).toBe(false);
    expect(prepared?.rows.map((row) => row.amountCents)).toEqual([100, 4999900]);
  });
});

describe("S102 review repairs round 2 (PR #1604 Codex)", () => {
  it("persists authored terms unpriced on an intake draft and prices them when finalPrice lands", async () => {
    state.proposal.finalPrice = null as unknown as string;
    const terms = await service.putTerms("proposal-1", TERMS, "org-1");
    expect(terms.totalCents).toBe(0);
    expect(terms.rows.map((row) => row.amountCents)).toEqual([0, 0, 0]);
    expect(terms.rows.map((row) => row.percentBp)).toEqual([3000, 4000, null]);
    expect(state.proposal.paymentScheduleJson).toBeDefined();
    const read = await service.getTerms("proposal-1", "org-1");
    expect(read?.rows.map((row) => row.label)).toEqual(["Deposit", "Progress", "Balance on completion"]);
    // Send/acceptance refuse until priced.
    await expect(service.validateForTransition("proposal-1", "org-1")).rejects.toMatchObject({
      details: { code: "SCHEDULE_REQUIRES_FINAL_PRICE" },
    });
    // Pricing the draft re-derives exact cents from the authored rows.
    const prepared = await service.revalidateForPriceChange("proposal-1", 7105.07, "org-1");
    expect(prepared?.rows.map((row) => row.amountCents)).toEqual([213152, 284203, 213152]);
    state.proposal.finalPrice = "7105.07";
    await service.applyRevalidatedTerms("proposal-1", prepared!, "org-1");
    const validated = await service.validateForTransition("proposal-1", "org-1");
    expect(validated?.totalCents).toBe(710507);
  });

  it("refuses waiving a milestone with a live linked draft invoice", async () => {
    await service.putTerms("proposal-1", TERMS, "org-1");
    const prepared = await service.validateForTransition("proposal-1", "org-1");
    await service.freezeOnAcceptance({
      proposalId: "proposal-1", projectId: "project-1", orgId: "org-1",
      acceptedAt: new Date(), prepared,
    });
    const billed = await service.billMilestone("milestone-0", "org-1", {});
    await expect(
      service.waiveMilestone("milestone-0", "org-1", "Customer supplied materials"),
    ).rejects.toMatchObject({ statusCode: 409 });
    state.invoices.find((row) => row.id === billed.invoiceId)!.status = "void";
    const waived = await service.waiveMilestone("milestone-0", "org-1", "Customer supplied materials");
    expect(waived.status).toBe("waived");
  });

  it("lists every accepted billing plan on a project, newest first", async () => {
    await service.putTerms("proposal-1", TERMS, "org-1");
    const prepared = await service.validateForTransition("proposal-1", "org-1");
    await service.freezeOnAcceptance({
      proposalId: "proposal-1", projectId: "project-1", orgId: "org-1",
      acceptedAt: new Date("2026-12-20T00:00:00Z"), prepared,
    });
    state.extraPlans.push({
      id: "plan-2", orgId: "org-1", projectId: "project-1", proposalId: "proposal-2",
      jobId: null, totalCents: 100000n, paymentTermsNote: null,
      acceptedAt: new Date("2026-12-23T00:00:00Z"),
    });
    state.milestones.push({
      id: "milestone-plan2-deposit", orgId: "org-1", planId: "plan-2", sortOrder: 0,
      kind: "deposit", label: "Deposit", amountCents: 30000n, dueTrigger: "on_acceptance",
      dueDate: null, dueAt: new Date(), status: "due", invoiceId: null,
      changeOrderId: null, waiveReason: null, notes: null,
    });
    const plans = await service.listBillingPlansForProject("project-1", "org-1");
    expect(plans.map((plan) => plan.id)).toEqual(["plan-2", "plan-1"]);
    expect(plans[1].milestones.length).toBeGreaterThan(0);
    const latest = await service.getBillingPlanForProject("project-1", "org-1");
    expect(latest?.id).toBe("plan-2");
  });

  it("honors manual mark-paid settlement and excludes credits from unapplied", async () => {
    await service.putTerms("proposal-1", TERMS, "org-1");
    const prepared = await service.validateForTransition("proposal-1", "org-1");
    await service.freezeOnAcceptance({
      proposalId: "proposal-1", projectId: "project-1", orgId: "org-1",
      acceptedAt: new Date(), prepared,
    });
    const billed = await service.billMilestone("milestone-0", "org-1", {});
    // Mark paid without recording a payment: no payment rows exist.
    state.invoices.find((row) => row.id === billed.invoiceId)!.status = "paid";
    let plan = await service.getBillingPlanForProject("project-1", "org-1");
    const deposit = plan!.milestones.find((row) => row.id === "milestone-0")!;
    expect(deposit.status).toBe("paid");
    expect(deposit.paidCents).toBe(deposit.amountCents);
    expect(deposit.balanceCents).toBe(0);
    // Approved credit CO nets against the latest unbilled milestone;
    // the adjustment row records the negative amount as void (plan
    // totals exclude void) and is not unapplied cash.
    const credit = await service.appendChangeOrderAdjustment({
      projectId: "project-1", orgId: "org-1", changeOrderId: "co-credit", coNumber: 7, amount: -100,
    });
    expect(credit?.amountCents).toBe(-10000);
    expect(credit?.status).toBe("void");
    expect(credit?.unappliedCents).toBe(0);
    plan = await service.getBillingPlanForProject("project-1", "org-1");
    expect(plan!.milestones.find((row) => row.id === "milestone-2")?.amountCents).toBe(213152 - 10000);
    expect(plan?.totalCents).toBe(710507 - 10000);
  });

  it("stamps dueAt on already-invoiced milestones when the job trigger fires", async () => {
    await service.putTerms("proposal-1", TERMS, "org-1");
    const prepared = await service.validateForTransition("proposal-1", "org-1");
    await service.freezeOnAcceptance({
      proposalId: "proposal-1", projectId: "project-1", orgId: "org-1",
      acceptedAt: new Date(), prepared,
    });
    state.jobs.push({ id: "job-1", orgId: "org-1", projectId: "project-1", sourceProposalId: "proposal-1" });
    // Bill the completion milestone before the job completes.
    const billed = await service.billMilestone("milestone-2", "org-1", {});
    const at = new Date("2026-12-24T12:00:00Z");
    const fired = await service.fireJobTrigger({
      jobId: "job-1", projectId: "project-1", orgId: "org-1", trigger: "on_completion", at,
    });
    expect(fired).toBe(1);
    const row = state.milestones.find((entry) => entry.id === "milestone-2")!;
    expect(row.status).toBe("invoiced");
    expect(row.dueAt).toEqual(at);
    // Voiding the invoice restores due (trigger recorded), not scheduled.
    state.invoices.find((entry) => entry.id === billed.invoiceId)!.status = "void";
    await service.recomputeForInvoice(billed.invoiceId, "org-1");
    expect(row.status).toBe("due");
    expect(row.invoiceId).toBeNull();
  });

  it("refuses terms replacement on an accepted proposal", async () => {
    state.proposal.status = "accepted";
    await expect(service.putTerms("proposal-1", TERMS, "org-1")).rejects.toMatchObject({ statusCode: 409 });
    await expect(service.deleteTerms("proposal-1", "org-1")).rejects.toMatchObject({ statusCode: 409 });
  });

  it("applies deposit priority before the due-milestone limit", async () => {
    await service.putTerms("proposal-1", TERMS, "org-1");
    const prepared = await service.validateForTransition("proposal-1", "org-1");
    await service.freezeOnAcceptance({
      proposalId: "proposal-1", projectId: "project-1", orgId: "org-1",
      acceptedAt: new Date(), prepared,
    });
    // Progress + balance due as well; limit 1 must still return the deposit.
    for (const row of state.milestones) {
      row.status = "due";
      row.dueAt = new Date();
    }
    const due = await service.listDueMilestones("org-1", 1);
    expect(due).toHaveLength(1);
    expect(due[0].kind).toBe("deposit");
  });

  it("persists normalized defaults so a deposit keeps on_acceptance", async () => {
    await service.putOrgDefaults("org-1", {
      rows: [
        { kind: "deposit", label: "Deposit", basis: "percent", percentBp: 3000 },
        { kind: "final", label: "Balance", basis: "remainder", dueTrigger: "on_completion" },
      ],
      paymentTermsNote: null,
    });
    const read = await service.getOrgDefaults("org-1");
    expect(read?.rows[0].dueTrigger).toBe("on_acceptance");
  });

  it("saves unpriced mixed fixed+percent terms and prices them exactly later", async () => {
    state.proposal.finalPrice = null as unknown as string;
    const rows = [
      { kind: "deposit" as const, label: "Deposit", basis: "fixed" as const, fixedCents: 20000, dueTrigger: "on_acceptance" as const },
      { kind: "final" as const, label: "Balance", basis: "percent" as const, percentBp: 5000, dueTrigger: "on_completion" as const },
    ];
    const terms = await service.putTerms("proposal-1", { rows }, "org-1");
    expect(terms.totalCents).toBe(0);
    // $200 fixed + 50% sums exactly at a $400 total.
    const prepared = await service.revalidateForPriceChange("proposal-1", 400, "org-1");
    expect(prepared?.rows.map((row) => row.amountCents)).toEqual([20000, 20000]);
    // Impossible at any price: percent already totals 100% plus fixed.
    await expect(
      service.putTerms("proposal-1", {
        rows: [rows[0], { ...rows[1], percentBp: 10000 }],
      }, "org-1"),
    ).rejects.toMatchObject({ details: { code: "SCHEDULE_SUM_MISMATCH" } });
    // Defaults take the same unpriced path.
    const saved = await service.putOrgDefaults("org-1", { rows, paymentTermsNote: null });
    expect(saved.rows).toHaveLength(2);
    // Fixed + percent + remainder also validates structurally unpriced.
    const withRemainder = await service.putOrgDefaults("org-1", {
      rows: [
        { kind: "deposit", label: "Deposit", basis: "fixed", fixedCents: 20000, dueTrigger: "on_acceptance" },
        { kind: "milestone", label: "Progress", basis: "percent", percentBp: 9990, dueTrigger: "manual" },
        { kind: "final", label: "Balance", basis: "remainder", dueTrigger: "on_completion" },
      ],
      paymentTermsNote: null,
    });
    expect(withRemainder.rows).toHaveLength(3);
  });

  it("carries a fixed-date milestone deadline onto the generated invoice", async () => {
    await service.putTerms("proposal-1", {
      rows: [
        { kind: "deposit", label: "Deposit", basis: "percent", percentBp: 3000, dueTrigger: "fixed_date", dueDate: "2027-01-15" },
        { kind: "final", label: "Balance", basis: "remainder", dueTrigger: "on_completion" },
      ],
    }, "org-1");
    const prepared = await service.validateForTransition("proposal-1", "org-1");
    await service.freezeOnAcceptance({
      proposalId: "proposal-1", projectId: "project-1", orgId: "org-1",
      acceptedAt: new Date(), prepared,
    });
    await service.billMilestone("milestone-0", "org-1", {});
    expect(mockCreateInvoice).toHaveBeenCalledWith(
      expect.objectContaining({ dueDate: "2027-01-15" }),
      expect.any(String),
    );
  });

  it("mark-due after waive refuses; waive after mark-due succeeds", async () => {
    await service.putTerms("proposal-1", TERMS, "org-1");
    const prepared = await service.validateForTransition("proposal-1", "org-1");
    await service.freezeOnAcceptance({
      proposalId: "proposal-1", projectId: "project-1", orgId: "org-1",
      acceptedAt: new Date(), prepared,
    });
    const due = await service.markMilestoneDue("milestone-1", "org-1");
    expect(due.status).toBe("due");
    const waived = await service.waiveMilestone("milestone-1", "org-1", "Scope removed");
    expect(waived.status).toBe("waived");
    await expect(service.markMilestoneDue("milestone-1", "org-1")).rejects.toMatchObject({ statusCode: 409 });
  });

  it("rejects impossible calendar due dates", async () => {
    await expect(
      service.putTerms("proposal-1", {
        rows: [
          { kind: "deposit", label: "Deposit", basis: "percent", percentBp: 3000, dueTrigger: "fixed_date", dueDate: "2027-02-31" },
          { kind: "final", label: "Balance", basis: "remainder", dueTrigger: "on_completion" },
        ],
      }, "org-1"),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it("saves fixed defaults above the old nominal cap", async () => {
    const saved = await service.putOrgDefaults("org-1", {
      rows: [
        { kind: "deposit", label: "Deposit", basis: "fixed", fixedCents: 20_000_000, dueTrigger: "on_acceptance" },
        { kind: "final", label: "Balance", basis: "remainder", dueTrigger: "on_completion" },
      ],
      paymentTermsNote: null,
    });
    expect(saved.rows[0].fixedCents).toBe(20_000_000);
    const read = await service.getOrgDefaults("org-1");
    expect(read?.rows[0].fixedCents).toBe(20_000_000);
  });
});

describe("S102 gaps (lane B Dec 25): split, clear-defaults, fixed-date sweep, credit CO", () => {
  async function freezePlan() {
    await service.putTerms("proposal-1", TERMS, "org-1");
    const prepared = await service.validateForTransition("proposal-1", "org-1");
    return service.freezeOnAcceptance({
      proposalId: "proposal-1", projectId: "project-1", orgId: "org-1",
      acceptedAt: new Date("2026-12-21T12:00:00.000Z"), prepared,
    });
  }

  it("splits a scheduled milestone cent-exact, shifting later rows, plan total unchanged", async () => {
    const plan = await freezePlan();
    const { first, second } = await service.splitMilestone("milestone-1", "org-1", { firstAmountCents: 100000 });
    expect(first.amountCents).toBe(100000);
    expect(second.amountCents).toBe(284203 - 100000);
    expect(first.label).toContain("(1 of 2)");
    expect(second.label).toContain("(2 of 2)");
    expect(second.sortOrder).toBe(first.sortOrder + 1);
    const after = await service.getBillingPlanById(plan!.id, "org-1");
    expect(after?.totalCents).toBe(710507);
    expect(after?.milestones.map((row) => row.sortOrder)).toEqual([0, 1, 2, 3]);
    expect(after?.milestones[3].label).toBe("Balance on completion");
  });

  it("split deposit keeps deposit kind only on the first half; invalid splits refuse", async () => {
    await freezePlan();
    const { first, second } = await service.splitMilestone("milestone-0", "org-1", { firstAmountCents: 100000 });
    expect(first.kind).toBe("deposit");
    expect(second.kind).toBe("milestone");
    expect(second.status).toBe("due");
    await expect(service.splitMilestone("milestone-1", "org-1", { firstAmountCents: 0 })).rejects.toMatchObject({ statusCode: 400 });
    await expect(service.splitMilestone("milestone-1", "org-1", { firstAmountCents: 284203 })).rejects.toMatchObject({ statusCode: 400 });
    await service.billMilestone("milestone-1", "org-1", {});
    await expect(service.splitMilestone("milestone-1", "org-1", { firstAmountCents: 100 })).rejects.toMatchObject({ statusCode: 409 });
  });

  it("refuses splitting a change-order adjustment or credit milestone", async () => {
    await freezePlan();
    const credit = await service.appendChangeOrderAdjustment({
      projectId: "project-1", orgId: "org-1", changeOrderId: "co-credit", coNumber: 2, amount: -500,
    });
    expect(credit?.amountCents).toBe(-50000);
    expect(credit?.status).toBe("void");
    await expect(service.splitMilestone(credit!.id, "org-1", { firstAmountCents: 100 })).rejects.toMatchObject({ statusCode: 409 });
    await expect(service.billMilestone(credit!.id, "org-1", {})).rejects.toMatchObject({ statusCode: 409 });
    const plan = await service.getBillingPlanForProject("project-1", "org-1");
    expect(plan?.totalCents).toBe(710507 - 50000);
    await expect(
      service.appendChangeOrderAdjustment({
        projectId: "project-1", orgId: "org-1", changeOrderId: "co-too-big", coNumber: 3, amount: -99999,
      }),
    ).rejects.toMatchObject({ statusCode: 409 });
  });

  it("clears org defaults preserving other settings, idempotently", async () => {
    state.settings = { settingsJson: { theme: "dark" } };
    await service.putOrgDefaults("org-1", { rows: TERMS.rows, paymentTermsNote: null });
    expect(await service.getOrgDefaults("org-1")).not.toBeNull();
    await service.deleteOrgDefaults("org-1");
    expect(await service.getOrgDefaults("org-1")).toBeNull();
    expect(state.settings?.settingsJson.theme).toBe("dark");
    await service.deleteOrgDefaults("org-1");
    state.settings = null;
    await service.deleteOrgDefaults("org-1");
  });

  it("sweeps arrived fixed-date milestones to due, stamps invoiced, idempotent", async () => {
    await service.putTerms("proposal-1", {
      rows: [
        { kind: "deposit", label: "Deposit", basis: "percent", percentBp: 3000, dueTrigger: "fixed_date", dueDate: "2026-12-20" },
        { label: "Progress", basis: "percent", percentBp: 4000, dueTrigger: "fixed_date", dueDate: "2027-02-01" },
        { kind: "final", label: "Balance", basis: "remainder", dueTrigger: "fixed_date", dueDate: "2026-12-22" },
      ],
    }, "org-1");
    const prepared = await service.validateForTransition("proposal-1", "org-1");
    await service.freezeOnAcceptance({
      proposalId: "proposal-1", projectId: "project-1", orgId: "org-1",
      acceptedAt: new Date("2026-12-01T12:00:00.000Z"), prepared,
    });
    await service.billMilestone("milestone-2", "org-1", {});
    const now = new Date("2026-12-25T12:00:00.000Z");
    const summary = await service.sweepFixedDateMilestones(now);
    expect(summary).toEqual({ stampedDue: 1, stampedInvoiced: 1 });
    const byId = new Map(state.milestones.map((row) => [row.id, row]));
    expect(byId.get("milestone-0")?.status).toBe("due");
    expect((byId.get("milestone-0")?.dueAt as Date).toISOString()).toBe("2026-12-20T00:00:00.000Z");
    expect(byId.get("milestone-1")?.status).toBe("scheduled");
    expect(byId.get("milestone-2")?.status).toBe("invoiced");
    expect(byId.get("milestone-2")?.dueAt).not.toBeNull();
    expect(await service.sweepFixedDateMilestones(now)).toEqual({ stampedDue: 0, stampedInvoiced: 0 });
  });
});
