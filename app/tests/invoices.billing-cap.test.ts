// Cumulative billing cap (audit finding 10): progress + full invoices
// against one estimate/contract may not exceed basis + approved change
// orders without an explicit recorded override (who / why / amount).
const mockPrisma = {
  $queryRaw: jest.fn().mockResolvedValue([]),
  project: { findFirst: jest.fn() },
  estimate: { findFirst: jest.fn() },
  proposal: { findFirst: jest.fn() },
  contract: { findMany: jest.fn() },
  changeOrder: { findMany: jest.fn() },
  changeOrderBilling: { groupBy: jest.fn() },
  billingMilestone: { findFirst: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
  invoice: {
    aggregate: jest.fn(),
    create: jest.fn(),
    findFirst: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
  },
  invoiceLineItem: { deleteMany: jest.fn(), createMany: jest.fn(), findMany: jest.fn() },
  invoiceDelivery: { create: jest.fn() },
};

jest.mock("../db/client", () => ({ prisma: mockPrisma, basePrisma: mockPrisma }));
jest.mock("../modules/intelligence/service", () => ({
  ActivityTimelineService: jest.fn().mockImplementation(() => ({
    record: jest.fn().mockResolvedValue(undefined),
  })),
}));
jest.mock("../modules/email/documentDelivery", () => ({
  assertDocumentEmailConfigured: jest.fn(),
  capDocumentEmailLines: (lines: unknown[]) => ({ lines, omittedLineCount: 0 }),
  DocumentEmailNotConfiguredError: class DocumentEmailNotConfiguredError extends Error {},
  enqueueDocumentEmail: jest.fn(async () => ({ id: "outbox-1" })),
}));
jest.mock("../modules/documents/branding", () => ({
  getDocumentBrand: jest.fn(async () => ({})),
  resolveOrganizationCompanyName: jest.fn(async () => "Acme Builders"),
  getOrganizationEstimatorDefault: jest.fn(async () => null),
}));
jest.mock("../db/requestSession", () => ({
  runInDatabaseTransaction: (_client: unknown, operation: (tx: unknown) => unknown) =>
    operation({ $executeRawUnsafe: jest.fn().mockResolvedValue(undefined) }),
}));

import { InvoicesService } from "../modules/invoices/service";

const baseInput = {
  orgId: "org-1",
  actorUserId: "user-1",
  actorRole: "admin",
  projectId: "project-1",
  estimateId: "estimate-1",
};

function estimateRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "estimate-1",
    projectId: "project-1",
    status: "ready",
    subtotalCost: 1000,
    totalPrice: 1200,
    statedTotal: null,
    taxPct: 0,
    taxAmount: 0,
    lineItems: [
      { description: "Driveway", quantity: 100, unitOfMeasure: "sqft", unitCost: 10, lineCost: 1000 },
    ],
    ...overrides,
  };
}

function invoiceRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "invoice-2",
    projectId: "project-1",
    estimateId: "estimate-1",
    proposalId: null,
    billingMilestoneId: null,
    invoiceNumber: 2,
    type: "full",
    status: "draft",
    percentComplete: null,
    amount: 1200,
    subtotal: 1200,
    taxPct: 0,
    taxAmount: 0,
    dueDate: null,
    notes: null,
    sentAt: null,
    viewedAt: null,
    paidAt: null,
    createdAt: new Date(),
    lineItems: [],
    payments: [],
    deliveries: [],
    project: { orgId: "org-1", name: "Project", customer: { email: "customer@example.com" } },
    ...overrides,
  };
}

/** Prior-billed sum for the cap aggregate; invoice-number max otherwise. */
function mockPriorBilled(dollars: number) {
  mockPrisma.invoice.aggregate.mockImplementation(async (args: { _sum?: unknown }) =>
    args._sum ? { _sum: { amount: dollars } } : { _max: { invoiceNumber: 1 } },
  );
}

describe("InvoicesService cumulative billing cap", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockPrisma.$queryRaw.mockResolvedValue([]);
    mockPrisma.project.findFirst.mockResolvedValue({ id: "project-1", orgId: "org-1" });
    mockPrisma.estimate.findFirst.mockResolvedValue(estimateRow());
    mockPrisma.proposal.findFirst.mockResolvedValue(null);
    mockPrisma.contract.findMany.mockResolvedValue([]);
    mockPrisma.changeOrder.findMany.mockResolvedValue([]);
    mockPrisma.changeOrderBilling.groupBy.mockResolvedValue([]);
    mockPrisma.billingMilestone.findFirst.mockResolvedValue(null);
    mockPrisma.invoice.create.mockResolvedValue(invoiceRow());
    mockPrisma.invoice.findFirst.mockResolvedValue(invoiceRow());
    mockPriorBilled(0);
  });

  it("blocks a full invoice after a 50% progress invoice (the 150% shape)", async () => {
    mockPriorBilled(600);
    const service = new InvoicesService();
    await expect(service.create({ ...baseInput, type: "full" })).rejects.toMatchObject({
      statusCode: 409,
      details: expect.objectContaining({
        code: "billing_cap_exceeded",
        basisKind: "estimate_total",
        capCents: 120000,
        priorBilledCents: 60000,
        invoiceCents: 120000,
        overageCents: 60000,
      }),
    });
    expect(mockPrisma.invoice.create).not.toHaveBeenCalled();
    // Voided invoices release their share: the prior-billed sum excludes them.
    expect(mockPrisma.invoice.aggregate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: { notIn: ["void", "voided", "cancelled"] },
        }),
      }),
    );
  });

  it("allows billing exactly to the cap, cent-exact", async () => {
    mockPrisma.estimate.findFirst.mockResolvedValue(
      estimateRow({ totalPrice: 100.01, subtotalCost: 100.01 }),
    );
    mockPriorBilled(50.0);
    const service = new InvoicesService();
    // 50% of $100.01 rounds to $50.01; $50.00 + $50.01 = cap exactly.
    await expect(
      service.create({ ...baseInput, type: "progress", percentComplete: 50 }),
    ).resolves.toMatchObject({ id: "invoice-2" });
    expect(mockPrisma.invoice.create).toHaveBeenCalled();
  });

  it("blocks one cent over the cap", async () => {
    mockPrisma.estimate.findFirst.mockResolvedValue(
      estimateRow({ totalPrice: 100.01, subtotalCost: 100.01 }),
    );
    mockPriorBilled(50.01);
    const service = new InvoicesService();
    await expect(
      service.create({ ...baseInput, type: "progress", percentComplete: 50 }),
    ).rejects.toMatchObject({
      statusCode: 409,
      details: expect.objectContaining({ code: "billing_cap_exceeded", overageCents: 1 }),
    });
    expect(mockPrisma.invoice.create).not.toHaveBeenCalled();
  });

  it("approved change orders raise the cap (full invoice bills estimate + CO)", async () => {
    mockPrisma.changeOrder.findMany.mockImplementation(
      async (args: { where: { status?: string } }) =>
        args.where.status === "approved"
          ? [{ id: "co-1", coNumber: 1, description: "Extra footing", amount: 200, status: "approved" }]
          : [],
    );
    const service = new InvoicesService();
    await expect(service.create({ ...baseInput, type: "full" })).resolves.toMatchObject({
      id: "invoice-2",
    });
    expect(mockPrisma.invoice.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ amount: 1400 }) }),
    );
  });

  it("records who/why/amount on an explicit override and audits it", async () => {
    mockPriorBilled(600);
    const recordedAt = new Date();
    mockPrisma.invoice.findFirst.mockResolvedValue(
      invoiceRow({
        billingCapOverrideReason: "Customer approved extra work verbally on site",
        billingCapOverrideActorUserId: "user-1",
        billingCapOverrideBasisKind: "estimate_total",
        billingCapOverrideCapCents: BigInt(120000),
        billingCapOverridePriorBilledCents: BigInt(60000),
        billingCapOverrideOverageCents: BigInt(60000),
        billingCapOverrideAt: recordedAt,
      }),
    );
    const service = new InvoicesService();
    const invoice = await service.create({
      ...baseInput,
      type: "full",
      billingCapOverride: { reason: "Customer approved extra work verbally on site" },
    });

    expect(mockPrisma.invoice.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          billingCapOverrideReason: "Customer approved extra work verbally on site",
          billingCapOverrideActorUserId: "user-1",
          billingCapOverrideBasisKind: "estimate_total",
          billingCapOverrideCapCents: BigInt(120000),
          billingCapOverridePriorBilledCents: BigInt(60000),
          billingCapOverrideOverageCents: BigInt(60000),
        }),
      }),
    );
    expect(mockPrisma.invoiceDelivery.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          eventType: "invoice.billing_cap_override",
          actorUserId: "user-1",
          metadataJson: expect.objectContaining({
            reason: "Customer approved extra work verbally on site",
            overageCents: 60000,
            capCents: 120000,
          }),
        }),
      }),
    );
    expect(invoice.billingCapOverride).toMatchObject({
      reason: "Customer approved extra work verbally on site",
      actorUserId: "user-1",
      overageCents: 60000,
      recordedAt,
    });
  });

  it("rejects a token override reason and an anonymous override", async () => {
    mockPriorBilled(600);
    const service = new InvoicesService();
    await expect(
      service.create({ ...baseInput, type: "full", billingCapOverride: { reason: "ok" } }),
    ).rejects.toMatchObject({ statusCode: 400 });
    await expect(
      service.create({
        ...baseInput,
        actorUserId: undefined,
        type: "full",
        billingCapOverride: { reason: "Customer approved extra work verbally on site" },
      }),
    ).rejects.toMatchObject({
      statusCode: 409,
      details: expect.objectContaining({ code: "billing_cap_exceeded" }),
    });
    expect(mockPrisma.invoice.create).not.toHaveBeenCalled();
  });

  it("respects the stated total over the estimate line sum", async () => {
    mockPrisma.estimate.findFirst.mockResolvedValue(
      estimateRow({ totalPrice: 1300, statedTotal: 1200 }),
    );
    const service = new InvoicesService();
    await expect(service.create({ ...baseInput, type: "full" })).rejects.toMatchObject({
      statusCode: 409,
      details: expect.objectContaining({
        code: "billing_cap_exceeded",
        basisKind: "estimate_stated_total",
        capCents: 120000,
        overageCents: 10000,
      }),
    });
  });

  it("a signed contract amount governs over the proposal price", async () => {
    mockPrisma.proposal.findFirst.mockResolvedValue({
      id: "proposal-1",
      projectId: "project-1",
      estimateId: "estimate-1",
      status: "accepted",
      finalPrice: 1000,
    });
    mockPrisma.contract.findMany.mockResolvedValue([
      {
        id: "contract-1",
        status: "signed",
        signedAt: new Date(),
        createdAt: new Date(),
        contractAmount: 950,
      },
    ]);
    const service = new InvoicesService();
    await expect(
      service.create({ ...baseInput, proposalId: "proposal-1", type: "full" }),
    ).rejects.toMatchObject({
      statusCode: 409,
      details: expect.objectContaining({
        code: "billing_cap_exceeded",
        basisKind: "contract",
        capCents: 95000,
        invoiceCents: 100000,
        overageCents: 5000,
      }),
    });
  });

  it("manual invoices with no estimate/proposal/contract basis are uncapped", async () => {
    mockPriorBilled(99999);
    const service = new InvoicesService();
    await expect(
      service.create({
        orgId: "org-1",
        actorUserId: "user-1",
        actorRole: "admin",
        projectId: "project-1",
        lineItems: [{ description: "Cleanup", quantity: 1, unitOfMeasure: "job", unitPrice: 970 }],
      }),
    ).resolves.toMatchObject({ id: "invoice-2" });
    expect(mockPrisma.invoice.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.not.objectContaining({ billingCapOverrideReason: expect.anything() }),
      }),
    );
  });

  it("blocks sending a pre-cap draft that is over the cap", async () => {
    mockPriorBilled(600);
    mockPrisma.invoice.findFirst.mockResolvedValue(invoiceRow());
    const service = new InvoicesService();
    await expect(service.send("invoice-2", "org-1", "user-1", "admin")).rejects.toMatchObject({
      statusCode: 409,
      details: expect.objectContaining({ code: "billing_cap_exceeded", overageCents: 60000 }),
    });
    expect(mockPrisma.invoice.updateMany).not.toHaveBeenCalled();
  });

  it("sends a draft whose recorded override covers the overage", async () => {
    mockPriorBilled(600);
    const draft = invoiceRow({
      billingCapOverrideReason: "Customer approved extra work verbally on site",
      billingCapOverrideActorUserId: "user-1",
      billingCapOverrideBasisKind: "estimate_total",
      billingCapOverrideCapCents: BigInt(120000),
      billingCapOverridePriorBilledCents: BigInt(60000),
      billingCapOverrideOverageCents: BigInt(60000),
      billingCapOverrideAt: new Date(),
    });
    mockPrisma.invoice.findFirst
      .mockResolvedValueOnce(draft)
      .mockResolvedValue(invoiceRow({ ...draft, status: "sent" }));
    mockPrisma.invoice.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.invoiceLineItem.findMany.mockResolvedValue([]);
    const service = new InvoicesService();
    await expect(service.send("invoice-2", "org-1", "user-1", "admin")).resolves.toMatchObject({
      status: "sent",
    });
    expect(mockPrisma.invoice.updateMany).toHaveBeenCalled();
  });

  it("blocks a draft line edit past the cap; an override records the edit", async () => {
    const draft = invoiceRow({ estimateId: null, proposalId: "proposal-1", amount: 900 });
    mockPrisma.invoice.findFirst
      .mockResolvedValueOnce(draft)
      .mockResolvedValue(invoiceRow({ ...draft, amount: 1500 }));
    mockPrisma.proposal.findFirst.mockResolvedValue({ finalPrice: 1000 });
    mockPrisma.invoiceLineItem.deleteMany.mockResolvedValue({ count: 1 });
    mockPrisma.invoiceLineItem.createMany.mockResolvedValue({ count: 1 });
    mockPrisma.invoice.updateMany.mockResolvedValue({ count: 1 });
    const service = new InvoicesService();
    const edit = {
      id: "invoice-2",
      orgId: "org-1",
      actorUserId: "user-1",
      actorRole: "admin",
      lineItems: [{ description: "Extra scope", quantity: 1, unitOfMeasure: "job", unitPrice: 1500 }],
    };
    await expect(service.update(edit)).rejects.toMatchObject({
      statusCode: 409,
      details: expect.objectContaining({
        code: "billing_cap_exceeded",
        basisKind: "proposal",
        overageCents: 50000,
      }),
    });
    expect(mockPrisma.invoiceLineItem.deleteMany).not.toHaveBeenCalled();

    mockPrisma.invoice.findFirst
      .mockResolvedValueOnce(draft)
      .mockResolvedValue(invoiceRow({ ...draft, amount: 1500 }));
    await expect(
      service.update({
        ...edit,
        billingCapOverride: { reason: "Owner added scope after signing" },
      }),
    ).resolves.toMatchObject({ id: "invoice-2" });
    expect(mockPrisma.invoice.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          amount: 1500,
          billingCapOverrideReason: "Owner added scope after signing",
          billingCapOverrideOverageCents: BigInt(50000),
        }),
      }),
    );
  });
});
