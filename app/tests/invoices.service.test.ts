const mockPrisma = {
  $queryRaw: jest.fn().mockResolvedValue([]),
  project: {
    findFirst: jest.fn(),
  },
  estimate: {
    findFirst: jest.fn(),
  },
  proposal: {
    findFirst: jest.fn(),
  },
  contract: {
    findMany: jest.fn(),
  },
  changeOrder: {
    findMany: jest.fn(),
  },
  changeOrderBilling: {
    groupBy: jest.fn(),
  },
  billingMilestone: {
    findFirst: jest.fn(),
    findMany: jest.fn().mockResolvedValue([]),
  },
  payment: {
    findFirst: jest.fn(),
  },
  invoice: {
    aggregate: jest.fn(),
    create: jest.fn(),
    findMany: jest.fn(),
    findFirst: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
  },
  invoiceLineItem: {
    deleteMany: jest.fn(),
    createMany: jest.fn(),
    findMany: jest.fn(),
  },
  invoiceDelivery: {
    create: jest.fn(),
  },
};

jest.mock("../db/client", () => ({ prisma: mockPrisma }));
jest.mock("../modules/intelligence/service", () => ({
  ActivityTimelineService: jest.fn().mockImplementation(() => ({
    record: jest.fn().mockResolvedValue(undefined),
  })),
}));
const mockEnqueueDocumentEmail = jest.fn(async () => ({ id: "outbox-1", dedupeKey: "invoice-sent-test" }));
const mockAssertDocumentEmailConfigured = jest.fn();
jest.mock("../modules/email/documentDelivery", () => ({
  assertDocumentEmailConfigured: (...args: unknown[]) => mockAssertDocumentEmailConfigured(...(args as [])),
  capDocumentEmailLines: (lines: unknown[]) => ({ lines, omittedLineCount: 0 }),
  DocumentEmailNotConfiguredError: class DocumentEmailNotConfiguredError extends Error {},
  enqueueDocumentEmail: (...args: unknown[]) => mockEnqueueDocumentEmail(...(args as [])),
}));
jest.mock("../modules/documents/branding", () => ({
  getDocumentBrand: jest.fn(async () => ({})),
  resolveOrganizationCompanyName: jest.fn(async () => "Acme Builders"),
  getOrganizationEstimatorDefault: jest.fn(async () => null),
}));

const mockExecuteRaw = jest.fn().mockResolvedValue(undefined);
jest.mock("../db/requestSession", () => ({
  runInDatabaseTransaction: (_client: unknown, operation: (tx: unknown) => unknown) =>
    operation({
      $executeRawUnsafe: mockExecuteRaw,
      // `void()` locks the invoice row, checks payments, and updates the
      // status through this same transaction client.
      $queryRaw: mockPrisma.$queryRaw,
      payment: { findFirst: mockPrisma.payment.findFirst },
      invoice: { update: mockPrisma.invoice.update },
    }),
}));

import { InvoicesService } from "../modules/invoices/service";

describe("InvoicesService", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockPrisma.proposal.findFirst.mockResolvedValue(null);
    mockPrisma.contract.findMany.mockResolvedValue([]);
    mockPrisma.changeOrder.findMany.mockResolvedValue([]);
    mockPrisma.changeOrderBilling.groupBy.mockResolvedValue([]);
    mockPrisma.payment.findFirst.mockResolvedValue(null);
    mockPrisma.billingMilestone.findFirst.mockResolvedValue(null);
    mockPrisma.billingMilestone.findMany.mockResolvedValue([]);
  });

  it("creates a full invoice from custom line items and numbers it sequentially", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({ id: "project-1", orgId: "org-1" });
    mockPrisma.invoice.aggregate.mockResolvedValue({ _max: { invoiceNumber: 1 } });
    mockPrisma.invoice.create.mockResolvedValue({
      id: "invoice-1",
      projectId: "project-1",
      estimateId: null,
      proposalId: null,
      invoiceNumber: 2,
      type: "full",
      status: "draft",
      percentComplete: null,
      amount: 500,
      dueDate: null,
      sentAt: null,
      paidAt: null,
      createdAt: new Date(),
    });
    mockPrisma.invoice.findFirst.mockResolvedValue({
      id: "invoice-1",
      projectId: "project-1",
      estimateId: null,
      proposalId: null,
      invoiceNumber: 2,
      type: "full",
      status: "draft",
      percentComplete: null,
      amount: 500,
      dueDate: null,
      sentAt: null,
      paidAt: null,
      createdAt: new Date(),
      lineItems: [{ id: "li-1", description: "Concrete pour", quantity: 10, unitOfMeasure: "sqft", unitPrice: 50, lineTotal: 500, sortOrder: 0 }],
      deliveries: [{ id: "delivery-1", eventType: "invoice.created", deliveryChannel: "app", recipientEmail: null, actorUserId: "user-1", metadataJson: { amount: 500 }, occurredAt: new Date(), createdAt: new Date() }],
    });

    const service = new InvoicesService();
    const invoice = await service.create({
      orgId: "org-1",
      actorUserId: "user-1",
      actorRole: "admin",
      projectId: "project-1",
      lineItems: [{ description: "Concrete pour", quantity: 10, unitOfMeasure: "sqft", unitPrice: 50 }],
    });

    expect(invoice.invoiceNumber).toBe(2);
    expect(invoice.deliveries[0]?.eventType).toBe("invoice.created");
    expect(mockPrisma.invoice.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ invoiceNumber: 2, amount: 500 }) })
    );
    expect(mockPrisma.invoiceDelivery.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ eventType: "invoice.created", actorUserId: "user-1" }) })
    );
  });

  it("replays a committed invoice without repricing or recording another event", async () => {
    const service = new InvoicesService();
    const input = {
      orgId: "org-1", projectId: "project-1", actorRole: "admin",
      lineItems: [{ description: "Cleanup", quantity: 2, unitOfMeasure: "each", unitPrice: 25 }],
    };
    const key = "e47a0e13-431e-45dd-8bbf-f342c4ae32ca";
    mockPrisma.project.findFirst.mockResolvedValue({ id: input.projectId, orgId: input.orgId });
    mockPrisma.invoice.findFirst.mockResolvedValueOnce(null);
    const invoice = { id: "invoice-1" } as Awaited<ReturnType<InvoicesService["getById"]>>;
    const create = jest.spyOn(service, "create").mockResolvedValue(invoice);
    const read = jest.spyOn(service, "getById").mockResolvedValue(invoice);
    await expect(service.createWithIdempotency(input, key)).resolves.toEqual({ invoice, replayed: false });
    const hash = create.mock.calls[0][1]?.hash;
    expect(hash).toHaveLength(64);
    mockPrisma.invoice.findFirst.mockResolvedValue({ id: invoice.id, createRequestHash: hash });
    await expect(service.createWithIdempotency({ ...input, actorUserId: "retrying-user" }, key))
      .resolves.toEqual({ invoice, replayed: true });
    await expect(service.createWithIdempotency({ ...input, lineItems: [{ ...input.lineItems[0], unitPrice: 26 }] }, key))
      .rejects.toMatchObject({ message: expect.stringContaining("different details") });
    expect(create).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledWith(invoice.id, input.orgId);
    expect(mockPrisma.invoice.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { projectId: input.projectId, project: { orgId: input.orgId }, createRequestKey: key },
    }));
  });

  it("looks up the concurrent winner after rolling back the failed insert", async () => {
    const service = new InvoicesService();
    const input = { orgId: "org-1", projectId: "project-1", actorRole: "admin" };
    const key = "0aa458d3-1834-4e22-9ba7-1c9aa59036bf";
    const invoice = { id: "winner" } as Awaited<ReturnType<InvoicesService["getById"]>>;
    mockPrisma.project.findFirst.mockResolvedValue({ id: input.projectId, orgId: input.orgId });
    mockPrisma.invoice.findFirst.mockResolvedValueOnce(null);
    jest.spyOn(service, "getById").mockResolvedValue(invoice);
    jest.spyOn(service, "create").mockImplementation(async (_input, request) => {
      mockPrisma.invoice.findFirst.mockImplementationOnce(async () => {
        expect(mockExecuteRaw).toHaveBeenCalledWith(expect.stringMatching(/^ROLLBACK TO SAVEPOINT/));
        return { id: invoice.id, createRequestHash: request?.hash };
      });
      throw Object.assign(new Error("unique constraint"), { code: "P2002" });
    });
    await expect(service.createWithIdempotency(input, key)).resolves.toEqual({ invoice, replayed: true });
  });

  it("scales line items from an estimate for a progress invoice", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({ id: "project-1", orgId: "org-1" });
    mockPrisma.estimate.findFirst.mockResolvedValue({
      id: "estimate-1",
      projectId: "project-1",
      status: "ready",
      subtotalCost: 1000,
      totalPrice: 1200,
      lineItems: [{ description: "Driveway", quantity: 100, unitOfMeasure: "sqft", unitCost: 10, lineCost: 1000 }],
    });
    mockPrisma.invoice.aggregate.mockResolvedValue({ _max: { invoiceNumber: null } });
    mockPrisma.invoice.create.mockResolvedValue({
      id: "invoice-1",
      projectId: "project-1",
      estimateId: "estimate-1",
      proposalId: null,
      invoiceNumber: 1,
      type: "progress",
      status: "draft",
      percentComplete: 50,
      amount: 600,
      dueDate: null,
      sentAt: null,
      paidAt: null,
      createdAt: new Date(),
    });
    mockPrisma.invoice.findFirst.mockResolvedValue({
      id: "invoice-1",
      projectId: "project-1",
      estimateId: "estimate-1",
      proposalId: null,
      invoiceNumber: 1,
      type: "progress",
      status: "draft",
      percentComplete: 50,
      amount: 600,
      dueDate: null,
      sentAt: null,
      paidAt: null,
      createdAt: new Date(),
      lineItems: [{ id: "li-1", description: "Driveway", quantity: 50, unitOfMeasure: "sqft", unitPrice: 12, lineTotal: 600, sortOrder: 0 }],
      deliveries: [],
    });

    const service = new InvoicesService();
    await service.create({ orgId: "org-1", actorRole: "admin", projectId: "project-1", estimateId: "estimate-1", type: "progress", percentComplete: 50 });

    expect(mockPrisma.invoice.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          amount: 600,
          lineItems: { create: [expect.objectContaining({ quantity: 50, lineTotal: 600 })] },
        }),
      })
    );
  });

  it("bills the persisted estimate sell total instead of raw direct cost", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({ id: "project-1", orgId: "org-1" });
    mockPrisma.estimate.findFirst.mockResolvedValue({
      id: "estimate-1",
      projectId: "project-1",
      status: "ready",
      subtotalCost: 35000,
      totalPrice: 50400,
      taxAmount: 2400,
      lineItems: [
        { description: "Labor", quantity: 100, unitOfMeasure: "hr", unitCost: 200, lineCost: 20000, taxable: false },
        { description: "Materials", quantity: 100, unitOfMeasure: "sqft", unitCost: 150, lineCost: 15000, taxable: true },
      ],
    });
    mockPrisma.invoice.aggregate.mockResolvedValue({ _max: { invoiceNumber: null } });
    mockPrisma.invoice.create.mockResolvedValue({
      id: "invoice-1",
      projectId: "project-1",
      estimateId: "estimate-1",
      proposalId: null,
      invoiceNumber: 1,
      type: "full",
      status: "draft",
      percentComplete: null,
      amount: 50400,
      dueDate: null,
      sentAt: null,
      paidAt: null,
      createdAt: new Date(),
    });
    mockPrisma.invoice.findFirst.mockResolvedValue({
      id: "invoice-1",
      projectId: "project-1",
      estimateId: "estimate-1",
      proposalId: null,
      invoiceNumber: 1,
      type: "full",
      status: "draft",
      percentComplete: null,
      amount: 50400,
      dueDate: null,
      sentAt: null,
      paidAt: null,
      createdAt: new Date(),
      lineItems: [
        { id: "li-1", description: "Labor", quantity: 100, unitOfMeasure: "hr", unitPrice: 274.2857, lineTotal: 27428.57, sortOrder: 0 },
        { id: "li-2", description: "Materials", quantity: 100, unitOfMeasure: "sqft", unitPrice: 229.7143, lineTotal: 22971.43, sortOrder: 1 },
      ],
      deliveries: [],
    });

    await new InvoicesService().create({
      orgId: "org-1",
      actorRole: "admin",
      projectId: "project-1",
      estimateId: "estimate-1",
    });

    const created = mockPrisma.invoice.create.mock.calls[0][0].data;
    expect(created.amount).toBe(50400);
    expect(created.lineItems.create.map((line: { lineTotal: number }) => line.lineTotal)).toEqual([27428.57, 20571.43]);
    expect(created.lineItems.create.reduce((sum: number, line: { lineTotal: number }) => sum + line.lineTotal, 0)).toBe(48000);
    expect(created).toEqual(expect.objectContaining({ amount: 50400, subtotal: 48000, taxAmount: 2400 }));
  });

  it("bills the accepted proposal price when it differs from the estimate", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({ id: "project-1", orgId: "org-1" });
    mockPrisma.proposal.findFirst.mockResolvedValue({
      id: "proposal-1",
      projectId: "project-1",
      estimateId: "estimate-1",
      status: "accepted",
      finalPrice: 6800,
    });
    mockPrisma.estimate.findFirst.mockResolvedValue({
      id: "estimate-1",
      projectId: "project-1",
      orgId: "org-1",
      status: "ready",
      subtotalCost: 5100,
      totalPrice: 7105.07,
      lineItems: [
        { description: "Labor", quantity: 1, unitOfMeasure: "job", lineCost: 3000 },
        { description: "Materials", quantity: 1, unitOfMeasure: "job", lineCost: 2100 },
      ],
    });
    mockPrisma.invoice.aggregate.mockResolvedValue({ _max: { invoiceNumber: null } });
    mockPrisma.invoice.create.mockResolvedValue({
      id: "invoice-1", projectId: "project-1", estimateId: "estimate-1", proposalId: "proposal-1",
      invoiceNumber: 1, type: "full", status: "draft", percentComplete: null, amount: 6800,
      dueDate: null, sentAt: null, paidAt: null, createdAt: new Date(),
    });
    mockPrisma.invoice.findFirst.mockResolvedValue({
      id: "invoice-1", projectId: "project-1", estimateId: "estimate-1", proposalId: "proposal-1",
      invoiceNumber: 1, type: "full", status: "draft", percentComplete: null, amount: 6800,
      dueDate: null, sentAt: null, paidAt: null, createdAt: new Date(), lineItems: [], deliveries: [],
    });

    await new InvoicesService().create({ orgId: "org-1", actorRole: "admin", projectId: "project-1", estimateId: "estimate-1" });

    const created = mockPrisma.invoice.create.mock.calls[0][0].data;
    expect(created).toEqual(expect.objectContaining({ proposalId: "proposal-1", amount: 6800 }));
    expect(created.lineItems.create.reduce((sum: number, line: { lineTotal: number }) => sum + line.lineTotal, 0)).toBe(6800);
  });

  // Dec 14 lifecycle acceptance (Low): creating with proposalId alone 409'd
  // with "Proposal … is not linked to estimate undefined" — the omitted
  // estimateId was interpolated into the mismatch message, and clients that
  // only send the accepted proposal could not price an invoice from it. The
  // proposal already knows its estimate, so an omitted estimateId derives
  // from the proposal instead of conflicting with it.
  it("prices from the accepted proposal alone, deriving its estimate", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({ id: "project-1", orgId: "org-1" });
    mockPrisma.proposal.findFirst.mockResolvedValue({
      id: "proposal-1",
      projectId: "project-1",
      estimateId: "estimate-1",
      status: "accepted",
      finalPrice: 2250,
    });
    mockPrisma.estimate.findFirst.mockResolvedValue({
      id: "estimate-1",
      projectId: "project-1",
      orgId: "org-1",
      status: "ready",
      subtotalCost: 2000,
      totalPrice: 2000,
      taxPct: 0,
      taxAmount: 0,
      lineItems: [{ description: "Labor", quantity: 1, unitOfMeasure: "job", lineCost: 2000 }],
    });
    mockPrisma.invoice.aggregate.mockResolvedValue({ _max: { invoiceNumber: null } });
    mockPrisma.invoice.create.mockResolvedValue({
      id: "invoice-1", projectId: "project-1", estimateId: "estimate-1", proposalId: "proposal-1",
      invoiceNumber: 1, type: "full", status: "draft", percentComplete: null, amount: 2250,
      dueDate: null, sentAt: null, paidAt: null, createdAt: new Date(),
    });
    mockPrisma.invoice.findFirst.mockResolvedValue({
      id: "invoice-1", projectId: "project-1", estimateId: "estimate-1", proposalId: "proposal-1",
      invoiceNumber: 1, type: "full", status: "draft", percentComplete: null, amount: 2250,
      dueDate: null, sentAt: null, paidAt: null, createdAt: new Date(), lineItems: [], deliveries: [],
    });

    await new InvoicesService().create({ orgId: "org-1", actorRole: "admin", projectId: "project-1", proposalId: "proposal-1" });

    // The estimate is looked up by the proposal's link, tenant-scoped, and
    // the persisted invoice carries both IDs at the proposal's final price.
    expect(mockPrisma.estimate.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "estimate-1", orgId: "org-1", projectId: "project-1" } })
    );
    const created = mockPrisma.invoice.create.mock.calls[0][0].data;
    expect(created).toEqual(expect.objectContaining({ estimateId: "estimate-1", proposalId: "proposal-1", amount: 2250 }));
    expect(created.lineItems.create.reduce((sum: number, line: { lineTotal: number }) => sum + line.lineTotal, 0)).toBe(2250);
  });

  it("rejects a proposal paired with a different estimate, naming both IDs", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({ id: "project-1", orgId: "org-1" });
    mockPrisma.proposal.findFirst.mockResolvedValue({
      id: "proposal-1",
      projectId: "project-1",
      estimateId: "estimate-1",
      status: "accepted",
      finalPrice: 2250,
    });

    const error = await new InvoicesService()
      .create({ orgId: "org-1", actorRole: "admin", projectId: "project-1", proposalId: "proposal-1", estimateId: "estimate-2" })
      .catch((err: unknown) => err);

    expect(error).toMatchObject({ statusCode: 409 });
    expect((error as Error).message).toContain("proposal-1");
    expect((error as Error).message).toContain("estimate-2");
    expect((error as Error).message).not.toContain("undefined");
    expect(mockPrisma.invoice.create).not.toHaveBeenCalled();
  });

  it("rejects a proposal with no estimate and no line items without leaking undefined", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({ id: "project-1", orgId: "org-1" });
    mockPrisma.proposal.findFirst.mockResolvedValue({
      id: "proposal-1",
      projectId: "project-1",
      estimateId: null,
      status: "accepted",
      finalPrice: 2250,
    });

    const error = await new InvoicesService()
      .create({ orgId: "org-1", actorRole: "admin", projectId: "project-1", proposalId: "proposal-1" })
      .catch((err: unknown) => err);

    expect(error).toMatchObject({ statusCode: 400 });
    expect((error as Error).message).not.toContain("undefined");
    expect(mockPrisma.invoice.create).not.toHaveBeenCalled();
  });

  // Codex review on the proposal-only fix: derivation must require the
  // proposal to be named explicitly. A projectId-only request (no
  // estimateId, no proposalId, no line items) previously 400'd; searching
  // for a pricing proposal by `estimateId: undefined` dropped the estimate
  // filter and priced from the latest accepted proposal on the project
  // instead. Even with such a proposal present, the request must 400 and
  // create nothing.
  it("rejects a projectId-only request instead of pricing from the latest accepted proposal", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({ id: "project-1", orgId: "org-1" });
    mockPrisma.proposal.findFirst.mockResolvedValue({
      id: "proposal-1",
      projectId: "project-1",
      estimateId: "estimate-1",
      status: "accepted",
      finalPrice: 2250,
    });

    const error = await new InvoicesService()
      .create({ orgId: "org-1", actorRole: "admin", projectId: "project-1" })
      .catch((err: unknown) => err);

    expect(error).toMatchObject({ statusCode: 400 });
    expect(mockPrisma.proposal.findFirst).not.toHaveBeenCalled();
    expect(mockPrisma.estimate.findFirst).not.toHaveBeenCalled();
    expect(mockPrisma.invoice.create).not.toHaveBeenCalled();
  });

  // Beta fix-list item #2: an estimate-derived invoice must pull in approved
  // change orders as lines. Staging evidence: estimate v1 $604.00, accepted
  // proposal $604.00, approved CO-1 $65.00, invoice #1 Draft $604.00 —
  // the invoice underbilled by $65 because resolveLineItems only looked at
  // estimate lines.
  describe("approved change orders on estimate-derived invoices", () => {
    const betaEstimate = {
      id: "estimate-1",
      projectId: "project-1",
      orgId: "org-1",
      status: "ready",
      subtotalCost: 604,
      totalPrice: 604,
      taxPct: 0,
      taxAmount: 0,
      lineItems: [{ description: "Condo turnover", quantity: 1, unitOfMeasure: "job", unitCost: 604, lineCost: 604 }],
    };
    const betaProposal = {
      id: "proposal-1",
      projectId: "project-1",
      estimateId: "estimate-1",
      status: "accepted",
      finalPrice: 604,
    };
    const betaChangeOrder = {
      id: "co-1",
      projectId: "project-1",
      coNumber: 1,
      description: "Replace storm-door closer (labor only)",
      status: "approved",
      amount: 65,
    };

    function mockBetaInvoiceRow(amount: number, lines: Array<Record<string, unknown>>) {
      mockPrisma.project.findFirst.mockResolvedValue({ id: "project-1", orgId: "org-1" });
      mockPrisma.proposal.findFirst.mockResolvedValue(betaProposal);
      mockPrisma.estimate.findFirst.mockResolvedValue(betaEstimate);
      mockPrisma.changeOrder.findMany.mockResolvedValue([betaChangeOrder]);
      mockPrisma.invoice.aggregate.mockResolvedValue({ _max: { invoiceNumber: null } });
      mockPrisma.invoice.create.mockResolvedValue({
        id: "invoice-1", projectId: "project-1", estimateId: "estimate-1", proposalId: "proposal-1",
        invoiceNumber: 1, type: "full", status: "draft", percentComplete: null, amount,
        dueDate: null, sentAt: null, paidAt: null, createdAt: new Date(),
      });
      mockPrisma.invoice.findFirst.mockResolvedValue({
        id: "invoice-1", projectId: "project-1", estimateId: "estimate-1", proposalId: "proposal-1",
        invoiceNumber: 1, type: "full", status: "draft", percentComplete: null, amount,
        dueDate: null, sentAt: null, paidAt: null, createdAt: new Date(),
        lineItems: lines, deliveries: [],
      });
    }

    it("adds an approved change order as a line: $604 estimate + $65 CO-1 = $669", async () => {
      mockBetaInvoiceRow(669, [
        { id: "li-1", description: "Condo turnover", quantity: 1, unitOfMeasure: "job", unitPrice: 604, lineTotal: 604, sortOrder: 0 },
        { id: "li-2", description: "Change order #1 — Replace storm-door closer (labor only)", quantity: 1, unitOfMeasure: "job", unitPrice: 65, lineTotal: 65, sortOrder: 1 },
      ]);

      await new InvoicesService().create({
        orgId: "org-1", actorRole: "admin", projectId: "project-1",
        estimateId: "estimate-1", proposalId: "proposal-1",
      });

      // Only approved change orders in the caller's org are billable.
      expect(mockPrisma.changeOrder.findMany).toHaveBeenCalledWith({
        where: { projectId: "project-1", status: "approved", project: { orgId: "org-1" } },
        orderBy: { coNumber: "asc" },
      });
      const created = mockPrisma.invoice.create.mock.calls[0][0].data;
      expect(created).toEqual(expect.objectContaining({ amount: 669, subtotal: 669, taxAmount: 0 }));
      expect(created.lineItems.create).toEqual([
        expect.objectContaining({ description: "Condo turnover", lineTotal: 604, sortOrder: 0 }),
        expect.objectContaining({
          description: "Change order #1 — Replace storm-door closer (labor only)",
          quantity: 1, unitOfMeasure: "job", unitPrice: 65, lineTotal: 65, sortOrder: 1,
        }),
      ]);
      expect(created.lineItems.create.reduce((sum: number, line: { lineTotal: number }) => sum + line.lineTotal, 0)).toBe(669);
      expect(mockPrisma.invoiceDelivery.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ metadataJson: expect.objectContaining({ changeOrderIds: ["co-1"] }) }) })
      );
    });

    it("scales approved change orders by percentComplete on progress invoices", async () => {
      mockPrisma.project.findFirst.mockResolvedValue({ id: "project-1", orgId: "org-1" });
      mockPrisma.estimate.findFirst.mockResolvedValue({
        id: "estimate-1", projectId: "project-1", status: "ready",
        subtotalCost: 1000, totalPrice: 1000, taxPct: 0, taxAmount: 0,
        lineItems: [{ description: "Turnover", quantity: 1, unitOfMeasure: "job", unitCost: 1000, lineCost: 1000 }],
      });
      mockPrisma.changeOrder.findMany.mockResolvedValue([{ ...betaChangeOrder, amount: 100 }]);
      mockPrisma.invoice.aggregate.mockResolvedValue({ _max: { invoiceNumber: null } });
      mockPrisma.invoice.create.mockResolvedValue({
        id: "invoice-1", projectId: "project-1", estimateId: "estimate-1", proposalId: null,
        invoiceNumber: 1, type: "progress", status: "draft", percentComplete: 50, amount: 550,
        dueDate: null, sentAt: null, paidAt: null, createdAt: new Date(),
      });
      mockPrisma.invoice.findFirst.mockResolvedValue({
        id: "invoice-1", projectId: "project-1", estimateId: "estimate-1", proposalId: null,
        invoiceNumber: 1, type: "progress", status: "draft", percentComplete: 50, amount: 550,
        dueDate: null, sentAt: null, paidAt: null, createdAt: new Date(), lineItems: [], deliveries: [],
      });

      await new InvoicesService().create({
        orgId: "org-1", actorRole: "admin", projectId: "project-1",
        estimateId: "estimate-1", type: "progress", percentComplete: 50,
      });

      const created = mockPrisma.invoice.create.mock.calls[0][0].data;
      expect(created).toEqual(expect.objectContaining({ amount: 550, subtotal: 550 }));
      expect(created.lineItems.create).toEqual([
        expect.objectContaining({ description: "Turnover", lineTotal: 500 }),
        expect.objectContaining({ description: expect.stringContaining("Change order #1"), lineTotal: 50 }),
      ]);
    });

    it("does not pull change orders into manual (caller-supplied) line items", async () => {
      mockPrisma.project.findFirst.mockResolvedValue({ id: "project-1", orgId: "org-1" });
      mockPrisma.invoice.aggregate.mockResolvedValue({ _max: { invoiceNumber: null } });
      mockPrisma.invoice.create.mockResolvedValue({
        id: "invoice-1", projectId: "project-1", estimateId: null, proposalId: null,
        invoiceNumber: 1, type: "full", status: "draft", percentComplete: null, amount: 2450,
        dueDate: null, sentAt: null, paidAt: null, createdAt: new Date(),
      });
      mockPrisma.invoice.findFirst.mockResolvedValue({
        id: "invoice-1", projectId: "project-1", estimateId: null, proposalId: null,
        invoiceNumber: 1, type: "full", status: "draft", percentComplete: null, amount: 2450,
        dueDate: null, sentAt: null, paidAt: null, createdAt: new Date(), lineItems: [], deliveries: [],
      });

      await new InvoicesService().create({
        orgId: "org-1", actorRole: "admin", projectId: "project-1",
        lineItems: [{ description: "Deck replacement", quantity: 1, unitOfMeasure: "job", unitPrice: 2450 }],
      });

      expect(mockPrisma.changeOrder.findMany).not.toHaveBeenCalled();
      expect(mockPrisma.invoice.create.mock.calls[0][0].data.amount).toBe(2450);
    });

    // Option A (PR #1222, design doc §1/§3): an approved change order is
    // charged once in full or once through capped progress shares. The
    // per-invoice ledger (`change_order_billings`) is the record of truth:
    // remaining = approved − sum billed on non-voided invoices, and the new
    // charge is capped at the remaining amount. These tests prove the doc §1
    // scenarios double-bill before the fix and pass after it.
    it("writes one ledger row per billed change order in the same invoice create", async () => {
      mockBetaInvoiceRow(669, [
        { id: "li-1", description: "Condo turnover", quantity: 1, unitOfMeasure: "job", unitPrice: 604, lineTotal: 604, sortOrder: 0 },
        { id: "li-2", description: "Change order #1 — Replace storm-door closer (labor only)", quantity: 1, unitOfMeasure: "job", unitPrice: 65, lineTotal: 65, sortOrder: 1 },
      ]);

      await new InvoicesService().create({
        orgId: "org-1", actorRole: "admin", projectId: "project-1",
        estimateId: "estimate-1", proposalId: "proposal-1",
      });

      const created = mockPrisma.invoice.create.mock.calls[0][0].data;
      expect(created.changeOrderBillings).toEqual({
        create: [{ changeOrderId: "co-1", billedAmount: 65 }],
      });
    });

    it("locks the approved change-order rows before computing the remaining amount", async () => {
      mockBetaInvoiceRow(669, []);

      await new InvoicesService().create({
        orgId: "org-1", actorRole: "admin", projectId: "project-1",
        estimateId: "estimate-1", proposalId: "proposal-1",
      });

      // Two creates with different request keys on the same project must not
      // both read the same remaining amount: the CO rows are locked
      // (SELECT … FOR UPDATE) inside the create transaction first.
      expect(mockPrisma.$queryRaw).toHaveBeenCalled();
      expect(JSON.stringify(mockPrisma.$queryRaw.mock.calls[0][0])).toContain("FOR UPDATE");
    });

    it("skips a fully-billed change order on a second full invoice (scenario 1)", async () => {
      mockBetaInvoiceRow(604, [
        { id: "li-1", description: "Condo turnover", quantity: 1, unitOfMeasure: "job", unitPrice: 604, lineTotal: 604, sortOrder: 0 },
      ]);
      // A prior full invoice already billed the whole $65 of CO-1.
      mockPrisma.changeOrderBilling.groupBy.mockResolvedValue([
        { changeOrderId: "co-1", _sum: { billedAmount: 65 } },
      ]);

      await new InvoicesService().create({
        orgId: "org-1", actorRole: "admin", projectId: "project-1",
        estimateId: "estimate-1", proposalId: "proposal-1",
      });

      // The billed sum is read only over non-voided invoices, so a voided
      // invoice's amounts release; here the first invoice stands, so CO-1
      // contributes nothing to the second invoice.
      expect(mockPrisma.changeOrderBilling.groupBy).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            changeOrderId: { in: ["co-1"] },
            invoice: { status: { not: "void" } },
          }),
        })
      );
      const created = mockPrisma.invoice.create.mock.calls[0][0].data;
      expect(created.amount).toBe(604);
      expect(created.lineItems.create).toEqual([
        expect.objectContaining({ description: "Condo turnover", lineTotal: 604, sortOrder: 0 }),
      ]);
      expect(created.changeOrderBillings).toBeUndefined();
      expect(mockPrisma.invoiceDelivery.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            metadataJson: expect.not.objectContaining({ changeOrderIds: expect.anything() }),
          }),
        })
      );
    });

    it("charges only the remainder on a full invoice after a 50% progress invoice (scenario 2)", async () => {
      mockBetaInvoiceRow(636.5, [
        { id: "li-1", description: "Condo turnover", quantity: 1, unitOfMeasure: "job", unitPrice: 604, lineTotal: 604, sortOrder: 0 },
        { id: "li-2", description: "Change order #1 — Replace storm-door closer (labor only)", quantity: 1, unitOfMeasure: "job", unitPrice: 32.5, lineTotal: 32.5, sortOrder: 1 },
      ]);
      // A prior 50% progress invoice billed $32.50 of the $65 CO-1.
      mockPrisma.changeOrderBilling.groupBy.mockResolvedValue([
        { changeOrderId: "co-1", _sum: { billedAmount: 32.5 } },
      ]);

      await new InvoicesService().create({
        orgId: "org-1", actorRole: "admin", projectId: "project-1",
        estimateId: "estimate-1", proposalId: "proposal-1",
      });

      const created = mockPrisma.invoice.create.mock.calls[0][0].data;
      expect(created.amount).toBe(636.5);
      expect(created.lineItems.create).toEqual([
        expect.objectContaining({ description: "Condo turnover", lineTotal: 604, sortOrder: 0 }),
        expect.objectContaining({
          description: "Change order #1 — Replace storm-door closer (labor only)",
          quantity: 1, unitOfMeasure: "job", unitPrice: 32.5, lineTotal: 32.5, sortOrder: 1,
        }),
      ]);
      expect(created.changeOrderBillings).toEqual({
        create: [{ changeOrderId: "co-1", billedAmount: 32.5 }],
      });
    });

    it("charges nothing on a progress invoice after a full invoice (scenario 3)", async () => {
      mockPrisma.project.findFirst.mockResolvedValue({ id: "project-1", orgId: "org-1" });
      mockPrisma.estimate.findFirst.mockResolvedValue({
        id: "estimate-1", projectId: "project-1", status: "ready",
        subtotalCost: 1000, totalPrice: 1000, taxPct: 0, taxAmount: 0,
        lineItems: [{ description: "Turnover", quantity: 1, unitOfMeasure: "job", unitCost: 1000, lineCost: 1000 }],
      });
      mockPrisma.changeOrder.findMany.mockResolvedValue([{ ...betaChangeOrder, amount: 100 }]);
      // A prior full invoice billed the whole $100 of CO-1.
      mockPrisma.changeOrderBilling.groupBy.mockResolvedValue([
        { changeOrderId: "co-1", _sum: { billedAmount: 100 } },
      ]);
      mockPrisma.invoice.aggregate.mockResolvedValue({ _max: { invoiceNumber: null } });
      mockPrisma.invoice.create.mockResolvedValue({
        id: "invoice-1", projectId: "project-1", estimateId: "estimate-1", proposalId: null,
        invoiceNumber: 2, type: "progress", status: "draft", percentComplete: 50, amount: 500,
        dueDate: null, sentAt: null, paidAt: null, createdAt: new Date(),
      });
      mockPrisma.invoice.findFirst.mockResolvedValue({
        id: "invoice-1", projectId: "project-1", estimateId: "estimate-1", proposalId: null,
        invoiceNumber: 2, type: "progress", status: "draft", percentComplete: 50, amount: 500,
        dueDate: null, sentAt: null, paidAt: null, createdAt: new Date(), lineItems: [], deliveries: [],
      });

      await new InvoicesService().create({
        orgId: "org-1", actorRole: "admin", projectId: "project-1",
        estimateId: "estimate-1", type: "progress", percentComplete: 50,
      });

      const created = mockPrisma.invoice.create.mock.calls[0][0].data;
      expect(created.amount).toBe(500);
      expect(created.lineItems.create).toEqual([
        expect.objectContaining({ description: "Turnover", lineTotal: 500 }),
      ]);
      expect(created.changeOrderBillings).toBeUndefined();
    });

    it("caps the final progress share at the remaining amount when per-share rounding would over-bill", async () => {
      mockPrisma.project.findFirst.mockResolvedValue({ id: "project-1", orgId: "org-1" });
      mockPrisma.estimate.findFirst.mockResolvedValue({
        id: "estimate-1", projectId: "project-1", status: "ready",
        subtotalCost: 1000, totalPrice: 1000, taxPct: 0, taxAmount: 0,
        lineItems: [{ description: "Turnover", quantity: 1, unitOfMeasure: "job", unitCost: 1000, lineCost: 1000 }],
      });
      // A $0.03 change order: a 50% share rounds to $0.02, so two naive
      // 50% shares would bill $0.04 for a $0.03 approval. The first share
      // billed $0.02; the second must charge the remaining $0.01, not $0.02.
      mockPrisma.changeOrder.findMany.mockResolvedValue([{ ...betaChangeOrder, amount: 0.03 }]);
      mockPrisma.changeOrderBilling.groupBy.mockResolvedValue([
        { changeOrderId: "co-1", _sum: { billedAmount: 0.02 } },
      ]);
      mockPrisma.invoice.aggregate.mockResolvedValue({ _max: { invoiceNumber: null } });
      mockPrisma.invoice.create.mockResolvedValue({
        id: "invoice-1", projectId: "project-1", estimateId: "estimate-1", proposalId: null,
        invoiceNumber: 2, type: "progress", status: "draft", percentComplete: 50, amount: 500.01,
        dueDate: null, sentAt: null, paidAt: null, createdAt: new Date(),
      });
      mockPrisma.invoice.findFirst.mockResolvedValue({
        id: "invoice-1", projectId: "project-1", estimateId: "estimate-1", proposalId: null,
        invoiceNumber: 2, type: "progress", status: "draft", percentComplete: 50, amount: 500.01,
        dueDate: null, sentAt: null, paidAt: null, createdAt: new Date(), lineItems: [], deliveries: [],
      });

      await new InvoicesService().create({
        orgId: "org-1", actorRole: "admin", projectId: "project-1",
        estimateId: "estimate-1", type: "progress", percentComplete: 50,
      });

      const created = mockPrisma.invoice.create.mock.calls[0][0].data;
      expect(created.amount).toBe(500.01);
      expect(created.lineItems.create).toEqual([
        expect.objectContaining({ description: "Turnover", lineTotal: 500 }),
        expect.objectContaining({ description: expect.stringContaining("Change order #1"), lineTotal: 0.01 }),
      ]);
      expect(created.changeOrderBillings).toEqual({
        create: [{ changeOrderId: "co-1", billedAmount: 0.01 }],
      });
    });

    it("adds no line for a $0 approved change order", async () => {
      mockBetaInvoiceRow(604, [
        { id: "li-1", description: "Condo turnover", quantity: 1, unitOfMeasure: "job", unitPrice: 604, lineTotal: 604, sortOrder: 0 },
      ]);
      mockPrisma.changeOrder.findMany.mockResolvedValue([{ ...betaChangeOrder, amount: 0 }]);

      await new InvoicesService().create({
        orgId: "org-1", actorRole: "admin", projectId: "project-1",
        estimateId: "estimate-1", proposalId: "proposal-1",
      });

      const created = mockPrisma.invoice.create.mock.calls[0][0].data;
      expect(created.amount).toBe(604);
      expect(created.lineItems.create).toEqual([
        expect.objectContaining({ description: "Condo turnover", lineTotal: 604, sortOrder: 0 }),
      ]);
      expect(created.changeOrderBillings).toBeUndefined();
    });

    it("caps the progress share at the remaining amount instead of scaling the remainder", async () => {
      // The preview-cap rule, through the service: a $100 change order
      // with $90 already billed has $10 remaining. A 50% progress invoice
      // scales the APPROVED amount (100 × 0.5 = $50) and caps at the
      // remainder, so it charges $10 — not $5 (scaling the remainder) and
      // not $50 (ignoring the cap). Same rule the form preview shows via
      // `changeOrderPreviewCharge`.
      mockPrisma.project.findFirst.mockResolvedValue({ id: "project-1", orgId: "org-1" });
      mockPrisma.estimate.findFirst.mockResolvedValue({
        id: "estimate-1", projectId: "project-1", status: "ready",
        subtotalCost: 1000, totalPrice: 1000, taxPct: 0, taxAmount: 0,
        lineItems: [{ description: "Turnover", quantity: 1, unitOfMeasure: "job", unitCost: 1000, lineCost: 1000 }],
      });
      mockPrisma.changeOrder.findMany.mockResolvedValue([{ ...betaChangeOrder, amount: 100 }]);
      mockPrisma.changeOrderBilling.groupBy.mockResolvedValue([
        { changeOrderId: "co-1", _sum: { billedAmount: 90 } },
      ]);
      mockPrisma.invoice.aggregate.mockResolvedValue({ _max: { invoiceNumber: null } });
      mockPrisma.invoice.create.mockResolvedValue({
        id: "invoice-1", projectId: "project-1", estimateId: "estimate-1", proposalId: null,
        invoiceNumber: 2, type: "progress", status: "draft", percentComplete: 50, amount: 510,
        dueDate: null, sentAt: null, paidAt: null, createdAt: new Date(),
      });
      mockPrisma.invoice.findFirst.mockResolvedValue({
        id: "invoice-1", projectId: "project-1", estimateId: "estimate-1", proposalId: null,
        invoiceNumber: 2, type: "progress", status: "draft", percentComplete: 50, amount: 510,
        dueDate: null, sentAt: null, paidAt: null, createdAt: new Date(), lineItems: [], deliveries: [],
      });

      await new InvoicesService().create({
        orgId: "org-1", actorRole: "admin", projectId: "project-1",
        estimateId: "estimate-1", type: "progress", percentComplete: 50,
      });

      const created = mockPrisma.invoice.create.mock.calls[0][0].data;
      expect(created.amount).toBe(510);
      expect(created.lineItems.create).toEqual([
        expect.objectContaining({ description: "Turnover", lineTotal: 500 }),
        expect.objectContaining({ description: expect.stringContaining("Change order #1"), lineTotal: 10 }),
      ]);
      expect(created.changeOrderBillings).toEqual({
        create: [{ changeOrderId: "co-1", billedAmount: 10 }],
      });
    });

    it("reports billed and remaining amounts per change order for the form preview", async () => {
      mockPrisma.changeOrder.findMany.mockResolvedValue([
        { id: "co-1", amount: 65 },
        { id: "co-2", amount: 100 },
      ]);
      mockPrisma.changeOrderBilling.groupBy.mockResolvedValue([
        { changeOrderId: "co-1", _sum: { billedAmount: 65 } },
        { changeOrderId: "co-2", _sum: { billedAmount: 32.5 } },
      ]);

      const remaining = await new InvoicesService().getChangeOrderBillingRemaining("project-1", "org-1");

      expect(mockPrisma.changeOrder.findMany).toHaveBeenCalledWith({
        where: { projectId: "project-1", project: { orgId: "org-1" } },
        select: { id: true, amount: true },
      });
      expect(remaining).toEqual([
        { changeOrderId: "co-1", billedAmount: 65, remainingAmount: 0 },
        { changeOrderId: "co-2", billedAmount: 32.5, remainingAmount: 67.5 },
      ]);
    });
  });

  it("rejects invoice creation from a draft estimate", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({ id: "project-1", orgId: "org-1" });
    mockPrisma.estimate.findFirst.mockResolvedValue({
      id: "estimate-1", projectId: "project-1", orgId: "org-1", status: "draft", subtotalCost: 100, totalPrice: 120, lineItems: [],
    });

    await expect(
      new InvoicesService().create({ orgId: "org-1", actorRole: "admin", projectId: "project-1", estimateId: "estimate-1" })
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(mockPrisma.invoice.create).not.toHaveBeenCalled();
  });

  it("rejects a proposal that belongs to a different estimate", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({ id: "project-1", orgId: "org-1" });
    mockPrisma.proposal.findFirst.mockResolvedValue({
      id: "proposal-1", projectId: "project-1", estimateId: "estimate-other", status: "accepted", finalPrice: 6800,
    });

    await expect(
      new InvoicesService().create({
        orgId: "org-1", actorRole: "admin", projectId: "project-1", estimateId: "estimate-1", proposalId: "proposal-1",
      })
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(mockPrisma.invoice.create).not.toHaveBeenCalled();
  });

  it("creates an invoice from an estimate-less accepted proposal with manual line items", async () => {
    // S069 evidence run 45547231123: a proposal created from the project (no
    // estimate) stores estimateId: null, while the invoice request carries no
    // estimateId at all (undefined). The pricing guard must treat null and
    // undefined as the same "no estimate" — otherwise it 409s a legitimate
    // accepted, final-priced, estimate-less proposal.
    mockPrisma.project.findFirst.mockResolvedValue({ id: "project-1", orgId: "org-1" });
    mockPrisma.proposal.findFirst.mockResolvedValue({
      id: "proposal-1", projectId: "project-1", estimateId: null, status: "accepted", finalPrice: 2450,
    });
    mockPrisma.invoice.aggregate.mockResolvedValue({ _max: { invoiceNumber: null } });
    mockPrisma.invoice.create.mockResolvedValue({
      id: "invoice-1", projectId: "project-1", estimateId: null, proposalId: "proposal-1",
      invoiceNumber: 1, type: "full", status: "draft", percentComplete: null, amount: 2450,
      dueDate: null, sentAt: null, paidAt: null, createdAt: new Date(),
    });
    mockPrisma.invoice.findFirst.mockResolvedValue({
      id: "invoice-1", projectId: "project-1", estimateId: null, proposalId: "proposal-1",
      invoiceNumber: 1, type: "full", status: "draft", percentComplete: null, amount: 2450,
      dueDate: null, sentAt: null, paidAt: null, createdAt: new Date(), lineItems: [], deliveries: [],
    });

    const created = await new InvoicesService().create({
      orgId: "org-1",
      actorRole: "admin",
      projectId: "project-1",
      proposalId: "proposal-1",
      lineItems: [{ description: "Deck replacement", quantity: 1, unitOfMeasure: "job", unitPrice: 2450 }],
    });

    expect(mockPrisma.invoice.create).toHaveBeenCalled();
    expect(mockPrisma.invoice.create.mock.calls[0][0].data).toEqual(
      expect.objectContaining({ proposalId: "proposal-1", amount: 2450 }),
    );
    expect(created).toEqual(expect.objectContaining({ proposalId: "proposal-1", amount: 2450 }));
  });

  it("scales the persisted sell total for progress invoices", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({ id: "project-1", orgId: "org-1" });
    mockPrisma.estimate.findFirst.mockResolvedValue({
      id: "estimate-1",
      projectId: "project-1",
      status: "ready",
      subtotalCost: 35000,
      totalPrice: 50400,
      taxAmount: 2400,
      lineItems: [
        { description: "Labor", quantity: 100, unitOfMeasure: "hr", unitCost: 200, lineCost: 20000, taxable: false },
        { description: "Materials", quantity: 100, unitOfMeasure: "sqft", unitCost: 150, lineCost: 15000, taxable: true },
      ],
    });
    mockPrisma.invoice.aggregate.mockResolvedValue({ _max: { invoiceNumber: null } });
    mockPrisma.invoice.create.mockResolvedValue({
      id: "invoice-1",
      projectId: "project-1",
      estimateId: "estimate-1",
      proposalId: "estimate-1",
      invoiceNumber: 1,
      type: "progress",
      status: "draft",
      percentComplete: 50,
      amount: 25200,
      dueDate: null,
      sentAt: null,
      paidAt: null,
      createdAt: new Date(),
    });
    mockPrisma.invoice.findFirst.mockResolvedValue({
      id: "invoice-1",
      projectId: "project-1",
      estimateId: "estimate-1",
      proposalId: null,
      invoiceNumber: 1,
      type: "progress",
      status: "draft",
      percentComplete: 50,
      amount: 25200,
      dueDate: null,
      sentAt: null,
      paidAt: null,
      createdAt: new Date(),
      lineItems: [
        { id: "li-1", description: "Labor", quantity: 50, unitOfMeasure: "hr", unitPrice: 288, lineTotal: 14400, sortOrder: 0 },
        { id: "li-2", description: "Materials", quantity: 50, unitOfMeasure: "sqft", unitPrice: 216, lineTotal: 10800, sortOrder: 1 },
      ],
      deliveries: [],
    });

    await new InvoicesService().create({
      orgId: "org-1",
      actorRole: "admin",
      projectId: "project-1",
      estimateId: "estimate-1",
      type: "progress",
      percentComplete: 50,
    });

    const created = mockPrisma.invoice.create.mock.calls[0][0].data;
    expect(created.amount).toBe(25200);
    expect(created.lineItems.create.reduce((sum: number, line: { lineTotal: number }) => sum + line.lineTotal, 0)).toBe(24000);
    expect(created).toEqual(expect.objectContaining({ amount: 25200, subtotal: 24000, taxAmount: 1200 }));
  });

  it("bills a target-margin estimate from its persisted sell total", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({ id: "project-1", orgId: "org-1" });
    mockPrisma.estimate.findFirst.mockResolvedValue({
      id: "estimate-1",
      projectId: "project-1",
      status: "ready",
      subtotalCost: 1000,
      totalPrice: 1250,
      targetMarginPct: 20,
      overheadPct: 0,
      profitPct: 0,
      taxPct: 0,
      taxAmount: 0,
      lineItems: [
        { description: "Labor", quantity: 10, unitOfMeasure: "hr", unitCost: 60, lineCost: 600 },
        { description: "Materials", quantity: 10, unitOfMeasure: "ea", unitCost: 40, lineCost: 400 },
      ],
    });
    mockPrisma.invoice.aggregate.mockResolvedValue({ _max: { invoiceNumber: null } });
    mockPrisma.invoice.create.mockResolvedValue({
      id: "invoice-1", projectId: "project-1", estimateId: "estimate-1", proposalId: null,
      invoiceNumber: 1, type: "full", status: "draft", percentComplete: null, amount: 1250,
      dueDate: null, sentAt: null, paidAt: null, createdAt: new Date(),
    });
    mockPrisma.invoice.findFirst.mockResolvedValue({
      id: "invoice-1", projectId: "project-1", estimateId: "estimate-1", proposalId: null,
      invoiceNumber: 1, type: "full", status: "draft", percentComplete: null, amount: 1250,
      dueDate: null, sentAt: null, paidAt: null, createdAt: new Date(), lineItems: [], deliveries: [],
    });

    await new InvoicesService().create({ orgId: "org-1", actorRole: "admin", projectId: "project-1", estimateId: "estimate-1" });

    const created = mockPrisma.invoice.create.mock.calls[0][0].data;
    expect(created.amount).toBe(1250);
    expect(created.lineItems.create.map((line: { lineTotal: number }) => line.lineTotal)).toEqual([750, 500]);
  });

  it("allocates rounding residual to the largest direct-cost line", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({ id: "project-1", orgId: "org-1" });
    mockPrisma.estimate.findFirst.mockResolvedValue({
      id: "estimate-1", projectId: "project-1", status: "ready", subtotalCost: 5, totalPrice: 100.01,
      lineItems: [
        { description: "Largest (tie winner)", quantity: 1, unitOfMeasure: "ea", unitCost: 2, lineCost: 2 },
        { description: "Second largest", quantity: 1, unitOfMeasure: "ea", unitCost: 2, lineCost: 2 },
        { description: "Third", quantity: 1, unitOfMeasure: "ea", unitCost: 1, lineCost: 1 },
      ],
    });
    mockPrisma.invoice.aggregate.mockResolvedValue({ _max: { invoiceNumber: null } });
    mockPrisma.invoice.create.mockResolvedValue({
      id: "invoice-1", projectId: "project-1", estimateId: "estimate-1", proposalId: null,
      invoiceNumber: 1, type: "full", status: "draft", percentComplete: null, amount: 100.01,
      dueDate: null, sentAt: null, paidAt: null, createdAt: new Date(),
    });
    mockPrisma.invoice.findFirst.mockResolvedValue({
      id: "invoice-1", projectId: "project-1", estimateId: "estimate-1", proposalId: null,
      invoiceNumber: 1, type: "full", status: "draft", percentComplete: null, amount: 100.01,
      dueDate: null, sentAt: null, paidAt: null, createdAt: new Date(), lineItems: [], deliveries: [],
    });

    await new InvoicesService().create({ orgId: "org-1", actorRole: "admin", projectId: "project-1", estimateId: "estimate-1" });

    const created = mockPrisma.invoice.create.mock.calls[0][0].data;
    expect(created.lineItems.create.map((line: { lineTotal: number }) => line.lineTotal)).toEqual([40.01, 40, 20]);
    expect(Math.round(created.lineItems.create.reduce((sum: number, line: { lineTotal: number }) => sum + line.lineTotal, 0) * 100)).toBe(10001);
  });

  it("rejects a progress invoice without percentComplete", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({ id: "project-1", orgId: "org-1" });

    const service = new InvoicesService();
    await expect(
      service.create({ orgId: "org-1", actorRole: "admin", projectId: "project-1", estimateId: "estimate-1", type: "progress" })
    ).rejects.toThrow("percentComplete");
  });

  it("rejects invoice mutations for roles without billing.write", async () => {
    const service = new InvoicesService();

    await expect(
      service.create({
        orgId: "org-1",
        actorRole: "technician",
        projectId: "project-1",
        lineItems: [{ description: "Concrete pour", quantity: 10, unitOfMeasure: "sqft", unitPrice: 50 }],
      })
    ).rejects.toThrow("manage invoices");
  });

  it("marks a sent invoice paid", async () => {
    mockPrisma.invoice.findFirst
      .mockResolvedValueOnce({
        id: "invoice-1",
        projectId: "project-1",
        status: "sent",
        invoiceNumber: 1,
        project: { orgId: "org-1", customer: { email: "billing@example.com" } },
        deliveries: [],
      })
      .mockResolvedValueOnce({
        id: "invoice-1",
        projectId: "project-1",
        estimateId: null,
        proposalId: null,
        invoiceNumber: 1,
        type: "full",
        status: "paid",
        percentComplete: null,
        amount: 500,
        dueDate: null,
        sentAt: new Date(),
        paidAt: new Date(),
        createdAt: new Date(),
        lineItems: [],
        deliveries: [{ id: "delivery-1", eventType: "invoice.paid", deliveryChannel: "app", recipientEmail: "billing@example.com", actorUserId: "user-1", metadataJson: null, occurredAt: new Date(), createdAt: new Date() }],
      });
    mockPrisma.invoice.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.invoice.update.mockResolvedValue({
      id: "invoice-1",
      projectId: "project-1",
      estimateId: null,
      proposalId: null,
      invoiceNumber: 1,
      type: "full",
      status: "paid",
      percentComplete: null,
      amount: 500,
      dueDate: null,
      sentAt: new Date(),
      paidAt: new Date(),
      createdAt: new Date(),
    });

    const service = new InvoicesService();
    const invoice = await service.markPaid("invoice-1", "org-1", "user-1", "admin");

    expect(invoice.status).toBe("paid");
    expect(mockPrisma.invoiceDelivery.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ eventType: "invoice.paid", actorUserId: "user-1" }) })
    );
  });

  it("marks a viewed invoice paid", async () => {
    mockPrisma.invoice.findFirst
      .mockResolvedValueOnce({
        id: "invoice-1",
        projectId: "project-1",
        status: "viewed",
        invoiceNumber: 1,
        project: { orgId: "org-1", customer: { email: "billing@example.com" } },
        deliveries: [],
      })
      .mockResolvedValueOnce({
        id: "invoice-1",
        projectId: "project-1",
        estimateId: null,
        proposalId: null,
        invoiceNumber: 1,
        type: "full",
        status: "paid",
        percentComplete: null,
        amount: 500,
        dueDate: null,
        sentAt: new Date(),
        paidAt: new Date(),
        createdAt: new Date(),
        lineItems: [],
        deliveries: [{ id: "delivery-1", eventType: "invoice.paid", deliveryChannel: "app", recipientEmail: "billing@example.com", actorUserId: "user-1", metadataJson: null, occurredAt: new Date(), createdAt: new Date() }],
      });
    mockPrisma.invoice.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.invoice.update.mockResolvedValue({
      id: "invoice-1",
      projectId: "project-1",
      estimateId: null,
      proposalId: null,
      invoiceNumber: 1,
      type: "full",
      status: "paid",
      percentComplete: null,
      amount: 500,
      dueDate: null,
      sentAt: new Date(),
      paidAt: new Date(),
      createdAt: new Date(),
    });

    const service = new InvoicesService();
    const invoice = await service.markPaid("invoice-1", "org-1", "user-1", "admin");

    expect(invoice.status).toBe("paid");
    expect(mockPrisma.invoiceDelivery.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ eventType: "invoice.paid", actorUserId: "user-1" }) })
    );
  });

  it("marks a partially_paid invoice paid so the portal part-payment remainder stays closable", async () => {
    mockPrisma.invoice.findFirst
      .mockResolvedValueOnce({
        id: "invoice-1",
        projectId: "project-1",
        status: "partially_paid",
        invoiceNumber: 1,
        project: { orgId: "org-1", customer: { email: "billing@example.com" } },
        deliveries: [],
      })
      .mockResolvedValueOnce({
        id: "invoice-1",
        projectId: "project-1",
        estimateId: null,
        proposalId: null,
        invoiceNumber: 1,
        type: "full",
        status: "paid",
        percentComplete: null,
        amount: 500,
        dueDate: null,
        sentAt: new Date(),
        paidAt: new Date(),
        createdAt: new Date(),
        lineItems: [],
        deliveries: [],
      });
    mockPrisma.invoice.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.invoice.update.mockResolvedValue({
      id: "invoice-1",
      projectId: "project-1",
      status: "paid",
      amount: 500,
      createdAt: new Date(),
    });

    const invoice = await new InvoicesService().markPaid("invoice-1", "org-1", "user-1", "admin");
    expect(invoice.status).toBe("paid");
    expect(mockPrisma.invoice.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ status: { in: ["sent", "viewed", "overdue", "partially_paid"] } }),
        data: expect.objectContaining({ status: "paid" }),
      })
    );
  });

  // DES-7 (c): the mark-viewed writer — a portal view records viewedAt /
  // viewed status, idempotently, and only for invoices that have been sent.

  describe("send (real email delivery, Lane 1)", () => {
    const draftRow = {
      id: "invoice-1",
      projectId: "project-1",
      status: "draft",
      invoiceNumber: 3,
      amount: 970,
      dueDate: new Date("2027-01-15T00:00:00.000Z"),
      project: { name: "Kitchen remodel", orgId: "org-1", customer: { email: "billing@example.com" } },
      deliveries: [],
    };
    const sentRow = {
      ...draftRow,
      estimateId: null,
      proposalId: null,
      type: "full",
      status: "sent",
      percentComplete: null,
      sentAt: new Date(),
      viewedAt: null,
      paidAt: null,
      createdAt: new Date(),
      payments: [],
      lineItems: [],
      deliveries: [],
    };

    it("queues the customer email atomically and records an email delivery event", async () => {
      mockPrisma.invoice.findFirst.mockResolvedValueOnce(draftRow).mockResolvedValueOnce(sentRow);
      mockPrisma.invoice.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.invoiceLineItem.findMany.mockResolvedValue([{ description: "Labor", lineTotal: 700 }]);
      mockPrisma.invoiceDelivery.create.mockResolvedValue({});

      const invoice = await new InvoicesService().send("invoice-1", "org-1", "owner-1", "owner");

      expect(invoice.status).toBe("sent");
      expect(mockPrisma.invoice.updateMany).toHaveBeenCalledWith({
        where: { id: "invoice-1", status: "draft", project: { orgId: "org-1" } },
        data: { status: "sent", sentAt: expect.any(Date), estimatorFrozenJson: { estimator: null } },
      });
      expect(mockEnqueueDocumentEmail).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "invoice_sent",
          orgId: "org-1",
          to: "billing@example.com",
          document: expect.objectContaining({
            companyName: "Acme Builders",
            projectName: "Kitchen remodel",
            documentLabel: "Invoice #3",
            amountLabel: "$970.00",
          }),
        }),
      );
      expect(mockPrisma.invoiceDelivery.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            eventType: "invoice.sent",
            deliveryChannel: "email",
            recipientEmail: "billing@example.com",
            metadataJson: expect.objectContaining({ emailOutboxId: "outbox-1" }),
          }),
        }),
      );
    });

    it("refuses to send with no customer email and writes nothing", async () => {
      mockPrisma.invoice.findFirst.mockResolvedValue({
        ...draftRow,
        project: { name: "Kitchen remodel", orgId: "org-1", customer: { email: null } },
      });

      await expect(new InvoicesService().send("invoice-1", "org-1", "owner-1", "owner")).rejects.toMatchObject({
        statusCode: 409,
      });
      expect(mockPrisma.invoice.updateMany).not.toHaveBeenCalled();
      expect(mockEnqueueDocumentEmail).not.toHaveBeenCalled();
    });

    it("refuses to send when email delivery is not configured and writes nothing", async () => {
      const { DocumentEmailNotConfiguredError } = jest.requireMock("../modules/email/documentDelivery");
      mockAssertDocumentEmailConfigured.mockImplementationOnce(() => {
        throw new DocumentEmailNotConfiguredError("not configured");
      });
      mockPrisma.invoice.findFirst.mockResolvedValue(draftRow);

      await expect(new InvoicesService().send("invoice-1", "org-1", "owner-1", "owner")).rejects.toMatchObject({
        statusCode: 503,
      });
      expect(mockPrisma.invoice.updateMany).not.toHaveBeenCalled();
      expect(mockEnqueueDocumentEmail).not.toHaveBeenCalled();
    });

    it("refuses to send a milestone-linked invoice at other than the frozen milestone amount (S102)", async () => {
      mockPrisma.invoice.findFirst.mockResolvedValue({
        ...draftRow,
        amount: 100,
        billingMilestoneId: "milestone-1",
      });
      mockPrisma.billingMilestone.findFirst.mockResolvedValue({
        label: "Deposit",
        amountCents: 30000n,
      });

      await expect(new InvoicesService().send("invoice-1", "org-1", "owner-1", "owner")).rejects.toMatchObject({
        statusCode: 409,
      });
      expect(mockPrisma.invoice.updateMany).not.toHaveBeenCalled();
      expect(mockEnqueueDocumentEmail).not.toHaveBeenCalled();
    });

    it("refuses to send an invoice whose milestone was waived (S102)", async () => {
      mockPrisma.invoice.findFirst.mockResolvedValue({
        ...draftRow,
        amount: 300,
        billingMilestoneId: "milestone-1",
      });
      mockPrisma.billingMilestone.findFirst.mockResolvedValue({
        label: "Deposit",
        amountCents: 30000n,
        status: "waived",
      });

      await expect(new InvoicesService().send("invoice-1", "org-1", "owner-1", "owner")).rejects.toMatchObject({
        statusCode: 409,
      });
      expect(mockPrisma.invoice.updateMany).not.toHaveBeenCalled();
      expect(mockEnqueueDocumentEmail).not.toHaveBeenCalled();
    });
  });

  describe("markViewed", () => {
    const sentRow = {
      id: "invoice-1",
      projectId: "project-1",
      status: "sent",
      viewedAt: null,
      invoiceNumber: 1,
      project: { orgId: "org-1", customer: { email: "billing@example.com" } },
      deliveries: [],
    };
    const viewedRow = {
      id: "invoice-1",
      projectId: "project-1",
      estimateId: null,
      proposalId: null,
      invoiceNumber: 1,
      type: "full",
      status: "viewed",
      percentComplete: null,
      amount: 500,
      dueDate: null,
      sentAt: new Date(),
      viewedAt: new Date(),
      paidAt: null,
      createdAt: new Date(),
      payments: [],
      lineItems: [],
      deliveries: [{ id: "delivery-1", eventType: "invoice.viewed", deliveryChannel: "portal", recipientEmail: "billing@example.com", actorUserId: null, metadataJson: null, occurredAt: new Date(), createdAt: new Date() }],
    };

    it("marks a sent invoice viewed with an organization-scoped conditional transition", async () => {
      mockPrisma.invoice.findFirst.mockResolvedValueOnce(sentRow).mockResolvedValueOnce(viewedRow);
      mockPrisma.invoice.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.invoiceDelivery.create.mockResolvedValue({});

      const invoice = await new InvoicesService().markViewed("invoice-1", "org-1");

      expect(invoice.status).toBe("viewed");
      expect(invoice.viewedAt).not.toBeNull();
      expect(mockPrisma.invoice.updateMany).toHaveBeenCalledWith({
        where: { id: "invoice-1", viewedAt: null, status: "sent", project: { orgId: "org-1" } },
        data: { status: "viewed", viewedAt: expect.any(Date) },
      });
      // The portal RLS policy is keyed by this transaction-local setting
      // (same shape as app.portal_contract_id for contract signing).
      expect(mockPrisma.$queryRaw).toHaveBeenCalledTimes(1);
      expect(mockPrisma.invoiceDelivery.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ eventType: "invoice.viewed", deliveryChannel: "portal", recipientEmail: "billing@example.com" }),
        })
      );
    });

    it("writes nothing on a repeat view once viewedAt is set", async () => {
      mockPrisma.invoice.findFirst.mockResolvedValueOnce({ ...sentRow, status: "viewed", viewedAt: new Date() }).mockResolvedValueOnce(viewedRow);

      const invoice = await new InvoicesService().markViewed("invoice-1", "org-1");

      expect(invoice.status).toBe("viewed");
      expect(mockPrisma.invoice.updateMany).not.toHaveBeenCalled();
      expect(mockPrisma.invoiceDelivery.create).not.toHaveBeenCalled();
      expect(mockPrisma.$queryRaw).not.toHaveBeenCalled();
    });

    it("rejects marking a draft invoice viewed", async () => {
      mockPrisma.invoice.findFirst.mockResolvedValue({ ...sentRow, status: "draft" });

      await expect(new InvoicesService().markViewed("invoice-1", "org-1")).rejects.toThrow("has not been sent yet");
      expect(mockPrisma.invoice.updateMany).not.toHaveBeenCalled();
    });

    it("records viewedAt without changing the status of an already-paid invoice", async () => {
      const paidRow = { ...sentRow, status: "partially_paid" };
      const paidViewedRow = { ...viewedRow, status: "partially_paid" };
      mockPrisma.invoice.findFirst.mockResolvedValueOnce(paidRow).mockResolvedValueOnce(paidViewedRow);
      mockPrisma.invoice.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.invoiceDelivery.create.mockResolvedValue({});

      const invoice = await new InvoicesService().markViewed("invoice-1", "org-1");

      expect(invoice.status).toBe("partially_paid");
      expect(invoice.viewedAt).not.toBeNull();
      expect(mockPrisma.invoice.updateMany).toHaveBeenCalledWith({
        where: { id: "invoice-1", viewedAt: null, status: "partially_paid", project: { orgId: "org-1" } },
        data: { viewedAt: expect.any(Date) },
      });
    });

    it("returns the current invoice when a payment commits between the read and the write", async () => {
      // DES-7 round-3: a staff payment committing after the read moves
      // sent -> paid while viewedAt is still null. The conditional write
      // must not apply sent -> viewed to the now-paid row (the portal
      // trigger would reject it), and the portal view must not fail.
      const paidRow = { ...sentRow, status: "paid" };
      const paidViewedRow = { ...viewedRow, status: "paid", viewedAt: null };
      mockPrisma.invoice.findFirst
        .mockResolvedValueOnce(sentRow)
        .mockResolvedValueOnce(paidRow)
        .mockResolvedValueOnce(paidViewedRow);
      mockPrisma.invoice.updateMany.mockResolvedValue({ count: 0 });
      mockPrisma.invoiceDelivery.create.mockResolvedValue({});

      const invoice = await new InvoicesService().markViewed("invoice-1", "org-1");

      expect(invoice.status).toBe("paid");
      expect(mockPrisma.invoice.updateMany).toHaveBeenCalledWith({
        where: { id: "invoice-1", viewedAt: null, status: "sent", project: { orgId: "org-1" } },
        data: { status: "viewed", viewedAt: expect.any(Date) },
      });
      // No viewed event is recorded: no write happened, and the view
      // itself succeeds. A later load records viewedAt once the status
      // is stable.
      expect(mockPrisma.invoiceDelivery.create).not.toHaveBeenCalled();
    });
  });

  // DES-7 (d): Payment Failure is a failed manual record-payment attempt.
  describe("recordPaymentFailure", () => {
    it("records an invoice.payment_failed event carrying the failure reason", async () => {
      mockPrisma.invoice.findFirst.mockResolvedValue({
        id: "invoice-1",
        projectId: "project-1",
        status: "sent",
        invoiceNumber: 1,
        project: { orgId: "org-1", customer: { email: "billing@example.com" } },
        deliveries: [],
      });
      mockPrisma.invoiceDelivery.create.mockResolvedValue({});

      await new InvoicesService().recordPaymentFailure("invoice-1", "org-1", "Invoice must be sent before a payment can be recorded", "user-1", "admin");

      expect(mockPrisma.invoiceDelivery.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            eventType: "invoice.payment_failed",
            actorUserId: "user-1",
            metadataJson: { reason: "Invoice must be sent before a payment can be recorded", invoiceNumber: 1 },
          }),
        })
      );
      expect(mockPrisma.invoice.update).not.toHaveBeenCalled();
      expect(mockPrisma.invoice.updateMany).not.toHaveBeenCalled();
    });

    it("rejects recording a payment failure for roles without billing.write", async () => {
      await expect(
        new InvoicesService().recordPaymentFailure("invoice-1", "org-1", "Enter a payment amount greater than zero.", "user-1", "technician")
      ).rejects.toThrow("manage invoices");
      expect(mockPrisma.invoiceDelivery.create).not.toHaveBeenCalled();
    });

    it("returns 404 for an invoice outside the organization", async () => {
      mockPrisma.invoice.findFirst.mockResolvedValue(null);

      await expect(new InvoicesService().recordPaymentFailure("invoice-1", "org-1", "Something went wrong.", "user-1", "admin")).rejects.toThrow(
        "Invoice invoice-1 not found"
      );
      expect(mockPrisma.invoiceDelivery.create).not.toHaveBeenCalled();
    });
  });

  it("rejects voiding a paid invoice", async () => {
    // `void()` reads the status from the locked row inside the transaction,
    // not from an unlocked `findFirst`.
    mockPrisma.$queryRaw.mockResolvedValueOnce([
      {
        id: "invoice-1",
        project_id: "project-1",
        org_id: "org-1",
        invoice_number: 1,
        status: "paid",
        recipient_email: "billing@example.com",
      },
    ]);

    const service = new InvoicesService();
    await expect(service.void("invoice-1", "org-1", "user-1", "admin")).rejects.toThrow("already been paid");
    expect(mockPrisma.invoice.update).not.toHaveBeenCalled();
  });

  it("returns line items with the invoice on getById", async () => {
    mockPrisma.invoice.findFirst.mockResolvedValue({
      id: "invoice-1",
      projectId: "project-1",
      estimateId: null,
      proposalId: null,
      invoiceNumber: 1,
      type: "full",
      status: "draft",
      percentComplete: null,
      amount: 500,
      dueDate: null,
      sentAt: null,
      paidAt: null,
      createdAt: new Date(),
      lineItems: [
        { id: "li-1", description: "Concrete pour", quantity: 10, unitOfMeasure: "sqft", unitPrice: 50, lineTotal: 500, sortOrder: 0 },
      ],
      deliveries: [{ id: "delivery-1", eventType: "invoice.created", deliveryChannel: "app", recipientEmail: null, actorUserId: null, metadataJson: null, occurredAt: new Date(), createdAt: new Date() }],
    });

    const service = new InvoicesService();
    const invoice = await service.getById("invoice-1", "org-1");

    expect(invoice.lineItems).toHaveLength(1);
    expect(invoice.lineItems[0]).toMatchObject({ description: "Concrete pour", quantity: 10, lineTotal: 500 });
    expect(invoice.deliveries[0]?.eventType).toBe("invoice.created");
  });

  it("returns recorded payment history and server-derived financials on getById", async () => {
    mockPrisma.invoice.findFirst.mockResolvedValue({
      id: "invoice-1",
      projectId: "project-1",
      estimateId: null,
      proposalId: null,
      invoiceNumber: 1,
      type: "full",
      status: "sent",
      percentComplete: null,
      amount: 1000,
      dueDate: new Date("2026-09-01T00:00:00.000Z"),
      sentAt: new Date("2026-08-01T00:00:00.000Z"),
      paidAt: null,
      createdAt: new Date("2026-07-01T00:00:00.000Z"),
      lineItems: [],
      payments: [
        {
          id: "payment-1",
          amount: 400,
          paymentDate: new Date("2026-08-10T00:00:00.000Z"),
          method: "card",
          createdAt: new Date("2026-08-10T00:01:00.000Z"),
        },
      ],
      deliveries: [],
    });

    const invoice = await new InvoicesService().getById("invoice-1", "org-1");

    expect(invoice).toMatchObject({ paidAmount: 400, balanceDue: 600 });
    expect(invoice.payments).toEqual([
      expect.objectContaining({ id: "payment-1", amount: 400, method: "card" }),
    ]);
    expect(mockPrisma.invoice.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "invoice-1", project: { orgId: "org-1" } },
        include: expect.objectContaining({
          payments: {
            where: { status: "recorded" },
            orderBy: [{ paymentDate: "desc" }, { createdAt: "desc" }],
            include: {
              refunds: {
                where: { status: "succeeded" },
                select: { amountCents: true, status: true },
              },
            },
          },
        }),
      })
    );
  });

  it("derives overdue status from an expired due date and positive balance", async () => {
    mockPrisma.invoice.findFirst.mockResolvedValue({
      id: "invoice-1",
      projectId: "project-1",
      estimateId: null,
      proposalId: null,
      invoiceNumber: 1,
      type: "full",
      status: "sent",
      percentComplete: null,
      amount: 1000,
      dueDate: new Date(Date.now() - 86_400_000),
      sentAt: new Date(Date.now() - 172_800_000),
      paidAt: null,
      createdAt: new Date(Date.now() - 172_800_000),
      lineItems: [],
      payments: [{ id: "payment-1", amount: 400, paymentDate: new Date(), method: "check", createdAt: new Date() }],
      deliveries: [],
    });

    await expect(new InvoicesService().getById("invoice-1", "org-1")).resolves.toMatchObject({
      status: "overdue",
      paidAmount: 400,
      balanceDue: 600,
    });
  });

  describe("update", () => {
    function draftRow(overrides: Record<string, unknown> = {}) {
      return {
        id: "invoice-1",
        projectId: "project-1",
        estimateId: null,
        proposalId: null,
        invoiceNumber: 1,
        type: "full",
        status: "draft",
        percentComplete: null,
        amount: 150,
        subtotal: 150,
        taxPct: 0,
        taxAmount: 0,
        dueDate: null,
        sentAt: null,
        paidAt: null,
        createdAt: new Date(),
        project: { orgId: "org-1", customer: { email: "billing@example.com" } },
        deliveries: [],
        ...overrides,
      };
    }

    function updatedRow(overrides: Record<string, unknown> = {}) {
      return {
        ...draftRow(),
        lineItems: [],
        payments: [],
        deliveries: [],
        ...overrides,
      };
    }

    it("replaces lines and recomputes the total when a manual full draft is edited", async () => {
      mockPrisma.invoice.findFirst
        .mockResolvedValueOnce(draftRow())
        .mockResolvedValueOnce(
          updatedRow({
            amount: 200,
            subtotal: 200,
            dueDate: new Date("2026-12-01"),
            lineItems: [{ id: "li-2", description: "Revised scope", quantity: 1, unitOfMeasure: "each", unitPrice: 200, lineTotal: 200, sortOrder: 0 }],
          })
        );
      mockPrisma.invoice.updateMany.mockResolvedValue({ count: 1 });

      const invoice = await new InvoicesService().update({
        id: "invoice-1",
        orgId: "org-1",
        actorUserId: "user-1",
        actorRole: "admin",
        lineItems: [{ description: "Revised scope", quantity: 1, unitOfMeasure: "each", unitPrice: 200 }],
        dueDate: "2026-12-01",
      });

      expect(mockPrisma.invoiceLineItem.deleteMany).toHaveBeenCalledWith({ where: { invoiceId: "invoice-1" } });
      expect(mockPrisma.invoiceLineItem.createMany).toHaveBeenCalledWith({
        data: [
          expect.objectContaining({ description: "Revised scope", quantity: 1, unitPrice: 200, lineTotal: 200, sortOrder: 0 }),
        ],
      });
      expect(mockPrisma.invoice.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ id: "invoice-1", status: "draft" }),
          data: expect.objectContaining({ amount: 200, subtotal: 200, taxPct: 0, taxAmount: 0 }),
        })
      );
      expect(mockPrisma.invoiceDelivery.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ eventType: "invoice.updated", actorUserId: "user-1" }) })
      );
      expect(invoice.amount).toBe(200);
    });

    it("rejects editing an invoice that has left draft", async () => {
      mockPrisma.invoice.findFirst.mockResolvedValue(draftRow({ status: "sent" }));

      await expect(
        new InvoicesService().update({ id: "invoice-1", orgId: "org-1", actorRole: "admin", dueDate: "2026-12-01" })
      ).rejects.toThrow("leaves draft");
      expect(mockPrisma.invoiceLineItem.deleteMany).not.toHaveBeenCalled();
    });

    it("rejects line replacement on an estimate-linked draft", async () => {
      mockPrisma.invoice.findFirst.mockResolvedValue(draftRow({ estimateId: "estimate-1" }));

      await expect(
        new InvoicesService().update({
          id: "invoice-1",
          orgId: "org-1",
          actorRole: "admin",
          lineItems: [{ description: "Changed", quantity: 1, unitOfMeasure: "each", unitPrice: 10 }],
        })
      ).rejects.toThrow("priced from an estimate");
    });

    it("rejects line replacement on a progress draft", async () => {
      mockPrisma.invoice.findFirst.mockResolvedValue(draftRow({ type: "progress", percentComplete: 25 }));

      await expect(
        new InvoicesService().update({
          id: "invoice-1",
          orgId: "org-1",
          actorRole: "admin",
          lineItems: [{ description: "Changed", quantity: 1, unitOfMeasure: "each", unitPrice: 10 }],
        })
      ).rejects.toThrow("progress invoice");
    });

    it("edits only the due date when no lines are supplied", async () => {
      mockPrisma.invoice.findFirst
        .mockResolvedValueOnce(draftRow())
        .mockResolvedValueOnce(updatedRow({ dueDate: new Date("2026-12-15") }));
      mockPrisma.invoice.updateMany.mockResolvedValue({ count: 1 });

      const invoice = await new InvoicesService().update({ id: "invoice-1", orgId: "org-1", actorRole: "admin", dueDate: "2026-12-15" });

      expect(mockPrisma.invoiceLineItem.deleteMany).not.toHaveBeenCalled();
      expect(mockPrisma.invoiceLineItem.createMany).not.toHaveBeenCalled();
      expect(mockPrisma.invoice.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.not.objectContaining({ amount: expect.anything() }) })
      );
      expect(invoice.amount).toBe(150);
    });

    it("clears the due date when null is supplied", async () => {
      mockPrisma.invoice.findFirst
        .mockResolvedValueOnce(draftRow({ dueDate: new Date("2026-12-01") }))
        .mockResolvedValueOnce(updatedRow({ dueDate: null }));
      mockPrisma.invoice.updateMany.mockResolvedValue({ count: 1 });

      await new InvoicesService().update({ id: "invoice-1", orgId: "org-1", actorRole: "admin", dueDate: null });

      expect(mockPrisma.invoice.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ dueDate: null }) }));
    });

    it("rejects an update that changes nothing", async () => {
      mockPrisma.invoice.findFirst.mockResolvedValue(draftRow());

      await expect(new InvoicesService().update({ id: "invoice-1", orgId: "org-1", actorRole: "admin" })).rejects.toThrow(
        "Nothing to update"
      );
      expect(mockPrisma.invoice.updateMany).not.toHaveBeenCalled();
      expect(mockPrisma.invoiceDelivery.create).not.toHaveBeenCalled();
    });

    it("refuses amount edits on a milestone-linked draft but allows same-total and nonfinancial edits (S102)", async () => {
      mockPrisma.billingMilestone.findFirst.mockResolvedValue({
        label: "Deposit",
        amountCents: 15000n,
      });
      mockPrisma.invoice.findFirst.mockResolvedValue(
        draftRow({ billingMilestoneId: "milestone-1" })
      );
      await expect(
        new InvoicesService().update({
          id: "invoice-1",
          orgId: "org-1",
          actorRole: "admin",
          lineItems: [{ description: "Deposit", quantity: 1, unitOfMeasure: "job", unitPrice: 100 }],
        })
      ).rejects.toMatchObject({ statusCode: 409 });
      expect(mockPrisma.invoiceLineItem.deleteMany).not.toHaveBeenCalled();
      expect(mockPrisma.invoice.updateMany).not.toHaveBeenCalled();

      // Same frozen total with a corrected description is allowed.
      mockPrisma.invoice.findFirst
        .mockResolvedValueOnce(draftRow({ billingMilestoneId: "milestone-1" }))
        .mockResolvedValueOnce(updatedRow({ billingMilestoneId: "milestone-1" }));
      mockPrisma.invoice.updateMany.mockResolvedValue({ count: 1 });
      const invoice = await new InvoicesService().update({
        id: "invoice-1",
        orgId: "org-1",
        actorRole: "admin",
        lineItems: [{ description: "Deposit (corrected)", quantity: 1, unitOfMeasure: "job", unitPrice: 150 }],
      });
      expect(invoice.amount).toBe(150);
    });

    it("rejects invoice updates for roles without billing.write", async () => {
      await expect(
        new InvoicesService().update({ id: "invoice-1", orgId: "org-1", actorRole: "technician", dueDate: "2026-12-01" })
      ).rejects.toThrow("manage invoices");
    });
  });

  describe("invoice integrity (Jan 1 audit DATA-2/DATA-3)", () => {
    const thirdLines = [1, 2, 3].map((n) => ({
      description: `Third ${n}`, quantity: 0.3333, unitOfMeasure: "job", unitPrice: 10,
    }));

    it("DATA-2: manual create header equals the sum of cent-rounded lines (3 x 0.3333 x $10 = $9.99, not $10.00)", async () => {
      mockPrisma.project.findFirst.mockResolvedValue({ id: "project-1", orgId: "org-1" });
      mockPrisma.invoice.aggregate.mockResolvedValue({ _max: { invoiceNumber: 0 } });
      mockPrisma.invoice.create.mockResolvedValue({
        id: "invoice-1", projectId: "project-1", estimateId: null, proposalId: null,
        invoiceNumber: 1, type: "full", status: "draft", percentComplete: null,
        amount: 9.99, dueDate: null, sentAt: null, paidAt: null, createdAt: new Date(),
      });
      mockPrisma.invoice.findFirst.mockResolvedValue({
        id: "invoice-1", projectId: "project-1", estimateId: null, proposalId: null,
        invoiceNumber: 1, type: "full", status: "draft", percentComplete: null,
        amount: 9.99, dueDate: null, sentAt: null, paidAt: null, createdAt: new Date(),
        lineItems: [], deliveries: [],
      });

      await new InvoicesService().create({
        orgId: "org-1", actorUserId: "user-1", actorRole: "admin",
        projectId: "project-1", lineItems: thirdLines,
      });

      const data = mockPrisma.invoice.create.mock.calls[0][0].data;
      expect(data.amount).toBe(9.99);
      expect(data.subtotal).toBe(9.99);
      expect(data.lineItems.create.map((li: { lineTotal: number }) => li.lineTotal)).toEqual([3.33, 3.33, 3.33]);
    });

    it("DATA-2: supplied progress-residual line totals are preserved and foot exactly", async () => {
      mockPrisma.project.findFirst.mockResolvedValue({ id: "project-1", orgId: "org-1" });
      mockPrisma.invoice.aggregate.mockResolvedValue({ _max: { invoiceNumber: 0 } });
      mockPrisma.invoice.create.mockResolvedValue({
        id: "invoice-1", projectId: "project-1", estimateId: null, proposalId: null,
        invoiceNumber: 1, type: "full", status: "draft", percentComplete: null,
        amount: 10, dueDate: null, sentAt: null, paidAt: null, createdAt: new Date(),
      });
      mockPrisma.invoice.findFirst.mockResolvedValue({
        id: "invoice-1", projectId: "project-1", estimateId: null, proposalId: null,
        invoiceNumber: 1, type: "full", status: "draft", percentComplete: null,
        amount: 10, dueDate: null, sentAt: null, paidAt: null, createdAt: new Date(),
        lineItems: [], deliveries: [],
      });

      await new InvoicesService().create({
        orgId: "org-1", actorUserId: "user-1", actorRole: "admin", projectId: "project-1",
        lineItems: thirdLines.map((li, i) => ({ ...li, lineTotal: i === 0 ? 3.34 : 3.33 })),
      });

      const data = mockPrisma.invoice.create.mock.calls[0][0].data;
      expect(data.amount).toBe(10);
      expect(data.lineItems.create.map((li: { lineTotal: number }) => li.lineTotal)).toEqual([3.34, 3.33, 3.33]);
    });

    it("DATA-2/DATA-3: edit normalizes once, locks before reading, and writes the header conditionally on draft", async () => {
      const draft = {
        id: "invoice-1", projectId: "project-1", estimateId: null, proposalId: null,
        invoiceNumber: 1, type: "full", status: "draft", percentComplete: null,
        amount: 150, subtotal: 150, taxPct: 0, taxAmount: 0, dueDate: null,
        sentAt: null, paidAt: null, createdAt: new Date(),
        project: { orgId: "org-1", customer: { email: "billing@example.com" } }, deliveries: [],
      };
      mockPrisma.invoice.findFirst
        .mockResolvedValueOnce(draft)
        .mockResolvedValueOnce({ ...draft, amount: 9.99, subtotal: 9.99, lineItems: [], payments: [] });
      mockPrisma.invoice.updateMany.mockResolvedValue({ count: 1 });

      const invoice = await new InvoicesService().update({
        id: "invoice-1", orgId: "org-1", actorUserId: "user-1", actorRole: "admin",
        lineItems: thirdLines,
      });

      expect(invoice.amount).toBe(9.99);
      // Project + invoice locks are taken before the status/amount read.
      expect(mockPrisma.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
        mockPrisma.invoice.findFirst.mock.invocationCallOrder[0],
      );
      expect(mockPrisma.invoice.updateMany).toHaveBeenCalledWith(expect.objectContaining({
        where: expect.objectContaining({ id: "invoice-1", status: "draft" }),
        data: expect.objectContaining({ amount: 9.99, subtotal: 9.99 }),
      }));
      expect(mockPrisma.invoiceLineItem.createMany).toHaveBeenCalledWith({
        data: expect.arrayContaining([
          expect.objectContaining({ lineTotal: 3.33 }),
        ]),
      });
    });

    it("DATA-3: an edit whose conditional header write matches zero rows replaces no lines", async () => {
      const draft = {
        id: "invoice-1", projectId: "project-1", estimateId: null, proposalId: null,
        invoiceNumber: 1, type: "full", status: "draft", percentComplete: null,
        amount: 150, subtotal: 150, taxPct: 0, taxAmount: 0, dueDate: null,
        sentAt: null, paidAt: null, createdAt: new Date(),
        project: { orgId: "org-1", customer: { email: "billing@example.com" } }, deliveries: [],
      };
      mockPrisma.invoice.findFirst.mockResolvedValue(draft);
      mockPrisma.invoice.updateMany.mockResolvedValue({ count: 0 });

      await expect(new InvoicesService().update({
        id: "invoice-1", orgId: "org-1", actorRole: "admin",
        lineItems: [{ description: "Changed", quantity: 1, unitOfMeasure: "each", unitPrice: 200 }],
      })).rejects.toMatchObject({ statusCode: 409 });
      expect(mockPrisma.invoiceLineItem.deleteMany).not.toHaveBeenCalled();
      expect(mockPrisma.invoiceLineItem.createMany).not.toHaveBeenCalled();
    });

    it("DATA-3: send locks before reading and builds the email from the locked lines", async () => {
      const draft = {
        id: "invoice-1", projectId: "project-1", status: "draft", invoiceNumber: 3,
        amount: 9.99, dueDate: null,
        project: { name: "Kitchen remodel", orgId: "org-1", customer: { email: "billing@example.com" } },
        deliveries: [],
      };
      mockPrisma.invoice.findFirst
        .mockResolvedValueOnce(draft)
        .mockResolvedValueOnce({
          ...draft, estimateId: null, proposalId: null, type: "full", status: "sent",
          percentComplete: null, sentAt: new Date(), viewedAt: null, paidAt: null,
          createdAt: new Date(), payments: [], lineItems: [],
        });
      mockPrisma.invoiceLineItem.findMany.mockResolvedValue([
        { description: "Third 1", lineTotal: 3.33 },
        { description: "Third 2", lineTotal: 3.33 },
        { description: "Third 3", lineTotal: 3.33 },
      ]);
      mockPrisma.invoice.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.invoiceDelivery.create.mockResolvedValue({});

      await new InvoicesService().send("invoice-1", "org-1", "owner-1", "owner");

      expect(mockPrisma.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
        mockPrisma.invoice.findFirst.mock.invocationCallOrder[0],
      );
      // Lines are read before the status transition, under the locks.
      expect(mockPrisma.invoiceLineItem.findMany.mock.invocationCallOrder[0]).toBeLessThan(
        mockPrisma.invoice.updateMany.mock.invocationCallOrder[0],
      );
      expect(mockEnqueueDocumentEmail).toHaveBeenCalledWith(expect.objectContaining({
        document: expect.objectContaining({ amountLabel: "$9.99" }),
      }));
    });
  });

  describe("finite-value and due-date validation", () => {
    const validManualLine = { description: "Labor", quantity: 2, unitOfMeasure: "hr", unitPrice: 100 };

    it("rejects a NaN percentComplete on a progress invoice instead of persisting NaN amounts", async () => {
      mockPrisma.project.findFirst.mockResolvedValue({ id: "project-1", orgId: "org-1" });

      await expect(
        new InvoicesService().create({
          orgId: "org-1",
          actorRole: "admin",
          projectId: "project-1",
          type: "progress",
          percentComplete: Number.NaN,
          lineItems: [validManualLine],
        })
      ).rejects.toMatchObject({ statusCode: 400 });
      expect(mockPrisma.invoice.create).not.toHaveBeenCalled();
    });

    it("rejects manual line items with a NaN quantity, unit price, or line total", async () => {
      mockPrisma.project.findFirst.mockResolvedValue({ id: "project-1", orgId: "org-1" });

      for (const lineItems of [
        [{ ...validManualLine, quantity: Number.NaN }],
        [{ ...validManualLine, unitPrice: Number.NaN }],
        [{ ...validManualLine, lineTotal: Number.NaN }],
      ]) {
        await expect(
          new InvoicesService().create({ orgId: "org-1", actorRole: "admin", projectId: "project-1", lineItems })
        ).rejects.toThrow("finite");
      }
      expect(mockPrisma.invoice.create).not.toHaveBeenCalled();
    });

    it("rejects an unparseable due date on create instead of failing with a 500", async () => {
      mockPrisma.project.findFirst.mockResolvedValue({ id: "project-1", orgId: "org-1" });

      await expect(
        new InvoicesService().create({
          orgId: "org-1",
          actorRole: "admin",
          projectId: "project-1",
          lineItems: [validManualLine],
          dueDate: "not-a-date",
        })
      ).rejects.toMatchObject({ statusCode: 400 });
      expect(mockPrisma.invoice.create).not.toHaveBeenCalled();
    });

    it("rejects NaN line items and an unparseable due date on update", async () => {
      mockPrisma.invoice.findFirst.mockResolvedValue({
        id: "invoice-1",
        projectId: "project-1",
        estimateId: null,
        type: "full",
        status: "draft",
        amount: 150,
        subtotal: 150,
        taxPct: 0,
        taxAmount: 0,
        project: { orgId: "org-1", customer: { email: "billing@example.com" } },
      });

      await expect(
        new InvoicesService().update({
          id: "invoice-1",
          orgId: "org-1",
          actorRole: "admin",
          lineItems: [{ ...validManualLine, quantity: Number.NaN }],
        })
      ).rejects.toThrow("finite");
      await expect(
        new InvoicesService().update({ id: "invoice-1", orgId: "org-1", actorRole: "admin", dueDate: "not-a-date" })
      ).rejects.toThrow("dueDate must be a valid date");
      expect(mockPrisma.invoice.update).not.toHaveBeenCalled();
      expect(mockPrisma.invoiceLineItem.deleteMany).not.toHaveBeenCalled();
    });
  });
});
