type MockPrisma = {
  customer: {
    findMany: jest.Mock;
    count: jest.Mock;
    create: jest.Mock;
    findFirst: jest.Mock;
    update: jest.Mock;
  };
  comment: {
    findMany: jest.Mock;
    create: jest.Mock;
  };
  project: {
    findFirst: jest.Mock;
  };
  invoice: {
    findFirst: jest.Mock;
    update: jest.Mock;
  };
  serviceAddress: {
    findFirst: jest.Mock;
    update: jest.Mock;
    updateMany: jest.Mock;
    create: jest.Mock;
  };
  serviceAgreement: {
    findMany: jest.Mock;
    create: jest.Mock;
  };
  customerEquipment: {
    create: jest.Mock;
    findFirst: jest.Mock;
    update: jest.Mock;
  };
  organization: {
    findUnique: jest.Mock;
    update: jest.Mock;
  };
  organizationSettings: {
    findUnique: jest.Mock;
    upsert: jest.Mock;
  };
  payment: {
    findMany: jest.Mock;
    findFirst: jest.Mock;
    create: jest.Mock;
    aggregate: jest.Mock;
  };
  paymentRefund: {
    aggregate: jest.Mock;
  };
  $queryRaw: jest.Mock;
  $transaction: jest.Mock;
};

const mockPrisma: MockPrisma = {
  customer: {
    findMany: jest.fn(),
    count: jest.fn(),
    create: jest.fn(),
    findFirst: jest.fn(),
    update: jest.fn(),
  },
  comment: {
    findMany: jest.fn(),
    create: jest.fn(),
  },
  project: {
    findFirst: jest.fn(),
  },
  invoice: {
    findFirst: jest.fn(),
    update: jest.fn(),
  },
  serviceAddress: {
    findFirst: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
    create: jest.fn(),
  },
  serviceAgreement: {
    findMany: jest.fn(),
    create: jest.fn(),
  },
  customerEquipment: {
    create: jest.fn(),
    findFirst: jest.fn(),
    update: jest.fn(),
  },
  organization: {
    findUnique: jest.fn(),
    update: jest.fn(),
  },
  organizationSettings: {
    findUnique: jest.fn(),
    upsert: jest.fn(),
  },
  payment: {
    findMany: jest.fn(),
    findFirst: jest.fn(),
    create: jest.fn(),
    aggregate: jest.fn(),
  },
  paymentRefund: {
    aggregate: jest.fn(),
  },
  $queryRaw: jest.fn(),
  $transaction: jest.fn(async (callback: (tx: MockPrisma) => unknown) => callback(mockPrisma)),
};

jest.mock("../db/client", () => ({ prisma: mockPrisma }));
const recordPaidEventMock = jest.fn().mockResolvedValue(undefined);
jest.mock("../modules/invoices/service", () => ({
  InvoicesService: jest.fn().mockImplementation(() => ({ recordPaidEvent: recordPaidEventMock })),
  assertInvoiceWriteAccess: jest.fn((role?: string) => {
    if (!["owner", "admin", "dispatcher", "estimator"].includes(role ?? "")) {
      throw Object.assign(new Error("You do not have permission to manage invoices"), { statusCode: 403 });
    }
  }),
}));

import { CrmService } from "../modules/crm/service";

describe("CrmService", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockPrisma.paymentRefund.aggregate.mockResolvedValue({ _sum: { amountCents: null } });
    mockPrisma.payment.findFirst.mockResolvedValue(null);
  });

  it("creates org-scoped customers", async () => {
    mockPrisma.customer.create.mockResolvedValue({ id: "customer-1", name: "Acme", orgId: "org-1" });

    const result = await new CrmService().createCustomer("org-1", { name: "Acme", email: "hello@example.com" });

    expect(result.id).toBe("customer-1");
    expect(mockPrisma.customer.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ orgId: "org-1", name: "Acme", email: "hello@example.com" }),
      })
    );
  });

  it("searches possible customer matches inside one organization with a bounded result count", async () => {
    mockPrisma.customer.findMany.mockResolvedValue([]);

    await new CrmService().listCustomers("org-1", { query: " Smith ", limit: 25 });

    expect(mockPrisma.customer.findMany).toHaveBeenCalledWith({
      where: {
        orgId: "org-1",
        deletedAt: null,
        OR: [
          { name: { contains: "Smith", mode: "insensitive" } },
          { email: { contains: "Smith", mode: "insensitive" } },
          { phone: { contains: "Smith", mode: "insensitive" } },
        ],
      },
      orderBy: [{ name: "asc" }, { id: "asc" }],
      take: 25,
      skip: 0,
    });
  });

  it("returns every customer when no limit is given instead of silently truncating at 100", async () => {
    const rows = Array.from({ length: 150 }, (_, index) => ({ id: `customer-${index}` }));
    mockPrisma.customer.findMany.mockResolvedValue(rows);

    const result = await new CrmService().listCustomers("org-1");

    expect(result).toHaveLength(150);
    const call = mockPrisma.customer.findMany.mock.calls[0][0];
    expect(call).not.toHaveProperty("take");
    expect(call).not.toHaveProperty("skip");
    expect(call.where).toEqual({ orgId: "org-1", deletedAt: null });
  });

  it("pages past the first page with a total so search matches beyond it are reachable", async () => {
    mockPrisma.customer.findMany.mockResolvedValue([{ id: "customer-101", name: "Zebra Smith" }]);
    mockPrisma.customer.count.mockResolvedValue(101);

    const page = await new CrmService().listCustomersPage("org-1", { query: "Smith", limit: 100, offset: 100 });

    expect(page).toEqual({
      items: [{ id: "customer-101", name: "Zebra Smith" }],
      total: 101,
      limit: 100,
      offset: 100,
      hasMore: false,
      nextOffset: null,
    });
    // The total counts the same searched set the page is drawn from.
    expect(mockPrisma.customer.count).toHaveBeenCalledWith({
      where: expect.objectContaining({
        orgId: "org-1",
        deletedAt: null,
        OR: expect.arrayContaining([{ name: { contains: "Smith", mode: "insensitive" } }]),
      }),
    });
    expect(mockPrisma.customer.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 100, skip: 100, orderBy: [{ name: "asc" }, { id: "asc" }] })
    );
  });

  it("reports hasMore and nextOffset when a page does not cover the total", async () => {
    mockPrisma.customer.findMany.mockResolvedValue(Array.from({ length: 100 }, (_, index) => ({ id: `c-${index}` })));
    mockPrisma.customer.count.mockResolvedValue(639);

    const page = await new CrmService().listCustomersPage("org-1");

    expect(page.total).toBe(639);
    expect(page.limit).toBe(100);
    expect(page.offset).toBe(0);
    expect(page.hasMore).toBe(true);
    expect(page.nextOffset).toBe(100);
  });

  it("reloads only active addresses and customer-linked projects in the organization", async () => {
    mockPrisma.customer.findFirst.mockResolvedValue({ id: "customer-1", projects: [], serviceAddresses: [] });
    mockPrisma.comment.findMany.mockResolvedValue([]);

    await new CrmService().getCustomer("org-1", "customer-1");

    expect(mockPrisma.customer.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "customer-1", orgId: "org-1", deletedAt: null },
      include: expect.objectContaining({
        serviceAddresses: {
          where: { deletedAt: null },
          orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }],
        },
      }),
    }));
  });

  it("keeps scalar notes text and returns the comment thread as customerNotes (no shadowing)", async () => {
    mockPrisma.customer.findFirst.mockResolvedValue({
      id: "customer-1",
      name: "Synthetic Customer",
      notes: "Prefers morning visits",
      projects: [],
      serviceAddresses: [],
      equipmentAssets: [],
    });
    mockPrisma.comment.findMany.mockResolvedValue([
      { id: "note-1", body: "Gate code on file", authorUserId: "user-1", createdAt: new Date("2026-12-01T00:00:00Z") },
    ]);

    const result = await new CrmService().getCustomer("org-1", "customer-1");

    // Regression: the Comment[] used to overwrite `notes`, so the customer
    // detail page rendered objects as a React child and threw.
    expect(result.notes).toBe("Prefers morning visits");
    expect(result.customerNotes).toHaveLength(1);
    expect(result.customerNotes[0].body).toBe("Gate code on file");
  });

  it("creates, updates, and soft removes addresses under the exact organization/customer parent", async () => {
    mockPrisma.customer.findFirst.mockResolvedValue({ id: "customer-1", orgId: "org-1" });
    mockPrisma.serviceAddress.create.mockResolvedValue({ id: "address-1" });
    mockPrisma.serviceAddress.findFirst.mockResolvedValue({ id: "address-1", orgId: "org-1", customerId: "customer-1" });
    const service = new CrmService();

    await service.addServiceAddress("org-1", "customer-1", {
      addressLine1: "1 Main",
      city: "Terre Haute",
      state: "IN",
      postalCode: "47802",
    });
    await service.updateServiceAddress("org-1", "customer-1", "address-1", { city: "West Terre Haute" });
    await service.removeServiceAddress("org-1", "customer-1", "address-1");

    expect(mockPrisma.serviceAddress.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ orgId: "org-1", customerId: "customer-1", addressLine1: "1 Main" }) })
    );
    expect(mockPrisma.serviceAddress.findFirst).toHaveBeenCalledWith({
      where: { id: "address-1", orgId: "org-1", customerId: "customer-1", deletedAt: null },
    });
    expect(mockPrisma.serviceAddress.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "address-1" }, data: expect.objectContaining({ deletedAt: expect.any(Date), isPrimary: false }) })
    );
  });

  it("does not edit an address that belongs to a different customer", async () => {
    mockPrisma.serviceAddress.findFirst.mockResolvedValue(null);

    await expect(
      new CrmService().updateServiceAddress("org-1", "customer-1", "foreign-address", { city: "Elsewhere" })
    ).rejects.toMatchObject({ statusCode: 404 });
    expect(mockPrisma.serviceAddress.update).not.toHaveBeenCalled();
  });

  it("soft deletes customers", async () => {
    mockPrisma.customer.findFirst.mockResolvedValue({ id: "customer-1", orgId: "org-1", deletedAt: null });

    await new CrmService().removeCustomer("org-1", "customer-1");

    expect(mockPrisma.customer.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "customer-1" },
        data: expect.objectContaining({ deletedAt: expect.any(Date) }),
      })
    );
  });

  it("reports duplicate and malformed CSV rows", async () => {
    mockPrisma.customer.findMany.mockResolvedValue([{ email: "dup@example.com", phone: "3175550100" }]);
    mockPrisma.customer.create.mockResolvedValue({ id: "customer-2" });

    const result = await new CrmService().importCustomers(
      "org-1",
      [
        "name,phone,email,address",
        "Existing,317-555-0100,dup@example.com,1 Main",
        "Fresh,317-555-0101,new@example.com,2 Main",
        "\"Bad Row\",too,few",
        ",317-555-0102,missing@example.com,3 Main",
      ].join("\n")
    );

    expect(result.successCount).toBe(1);
    expect(result.duplicateCount).toBe(1);
    expect(result.malformedRows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ rowNumber: 4 }),
        expect.objectContaining({ rowNumber: 5 }),
      ])
    );
  });

  it("returns an error payload for empty CSV imports", async () => {
    const result = await new CrmService().importCustomers("org-1", "");

    expect(result.successCount).toBe(0);
    expect(result.malformedRows[0].message).toContain("no data rows");
  });

  it("creates service agreements scoped to a customer and project", async () => {
    mockPrisma.customer.findFirst.mockResolvedValue({ id: "customer-1", orgId: "org-1", deletedAt: null });
    mockPrisma.serviceAddress.findFirst.mockResolvedValue({ id: "address-1", orgId: "org-1", customerId: "customer-1", deletedAt: null });
    mockPrisma.project.findFirst.mockResolvedValue({ id: "project-1", orgId: "org-1", customerId: "customer-1" });
    mockPrisma.serviceAgreement.create.mockResolvedValue({ id: "agreement-1", name: "PMA" });

    const result = await new CrmService().createServiceAgreement("org-1", "customer-1", {
      serviceAddressId: "address-1",
      projectId: "project-1",
      name: "PMA",
      amount: 99,
    });

    expect(result.id).toBe("agreement-1");
    expect(mockPrisma.serviceAgreement.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ orgId: "org-1", customerId: "customer-1", projectId: "project-1", amount: 99 }),
      })
    );
  });

  it("creates payments only for invoices inside the current org", async () => {
    mockPrisma.$queryRaw.mockResolvedValue([
      {
        id: "invoice-1",
        project_id: "project-1",
        invoice_number: 1,
        status: "sent",
        amount: "500.00",
        recipient_email: null,
      },
    ]);
    mockPrisma.payment.create.mockResolvedValue({ id: "payment-1", amount: 150 });
    mockPrisma.payment.aggregate
      .mockResolvedValueOnce({ _sum: { amount: null } })
      .mockResolvedValue({ _sum: { amount: "150.00" } });

    const result = await new CrmService().createPayment("org-1", "invoice-1", {
      amount: 150,
      paymentDate: "2026-07-01T00:00:00.000Z",
      method: "card",
    }, undefined, "admin");

    expect(result.id).toBe("payment-1");
    expect(mockPrisma.payment.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ orgId: "org-1", invoiceId: "invoice-1", amount: 150, method: "card" }),
      })
    );
  });

  it("rejects payment recording for a draft invoice before creating a payment", async () => {
    mockPrisma.$queryRaw.mockResolvedValue([
      { id: "invoice-1", project_id: "project-1", invoice_number: 1, status: "draft", amount: "500.00", recipient_email: null },
    ]);

    await expect(
      new CrmService().createPayment("org-1", "invoice-1", {
        amount: 150,
        paymentDate: "2026-07-01T00:00:00.000Z",
        method: "card",
      }, undefined, "admin")
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(mockPrisma.payment.create).not.toHaveBeenCalled();
  });

  it("leaves a partially paid invoice persisted as sent while deriving the partial state from recorded payments", async () => {
    mockPrisma.$queryRaw.mockResolvedValue([
      { id: "invoice-1", project_id: "project-1", invoice_number: 1, status: "sent", amount: "500.00", recipient_email: null },
    ]);
    mockPrisma.payment.create.mockResolvedValue({ id: "payment-1", amount: 200 });
    mockPrisma.payment.aggregate
      .mockResolvedValueOnce({ _sum: { amount: null } })
      .mockResolvedValue({ _sum: { amount: "200.00" } });

    await new CrmService().createPayment("org-1", "invoice-1", {
      amount: 200,
      paymentDate: "2026-07-01T00:00:00.000Z",
      method: "card",
    }, undefined, "admin");

    expect(mockPrisma.invoice.update).not.toHaveBeenCalled();
    expect(recordPaidEventMock).not.toHaveBeenCalled();
  });

  it("persists paid and records one audit event when recorded payments fully cover a sent invoice", async () => {
    mockPrisma.$queryRaw.mockResolvedValue([
      {
        id: "invoice-1",
        project_id: "project-1",
        invoice_number: 1,
        status: "sent",
        amount: "500.00",
        recipient_email: "billing@example.com",
      },
    ]);
    mockPrisma.payment.create.mockResolvedValue({ id: "payment-2", amount: 300 });
    mockPrisma.payment.aggregate
      .mockResolvedValueOnce({ _sum: { amount: "200.00" } })
      .mockResolvedValue({ _sum: { amount: "500.00" } });

    await new CrmService().createPayment(
      "org-1",
      "invoice-1",
      { amount: 300, paymentDate: "2026-07-02T00:00:00.000Z", method: "card" },
      "user-1",
      "owner"
    );

    expect(mockPrisma.invoice.update).toHaveBeenCalledWith({
      where: { id: "invoice-1" },
      data: { status: "paid", paidAt: expect.any(Date) },
    });
    expect(recordPaidEventMock).toHaveBeenCalledWith(
      expect.objectContaining({
        orgId: "org-1",
        invoiceId: "invoice-1",
        actorUserId: "user-1",
        paymentId: "payment-2",
        recordedPaymentTotal: "500.00",
      })
    );
  });

  it("persists paid and records one audit event when recorded payments fully cover a viewed invoice", async () => {
    mockPrisma.$queryRaw.mockResolvedValue([
      {
        id: "invoice-1",
        project_id: "project-1",
        invoice_number: 1,
        status: "viewed",
        amount: "500.00",
        recipient_email: "billing@example.com",
      },
    ]);
    mockPrisma.payment.create.mockResolvedValue({ id: "payment-2", amount: 300 });
    mockPrisma.payment.aggregate
      .mockResolvedValueOnce({ _sum: { amount: "200.00" } })
      .mockResolvedValue({ _sum: { amount: "500.00" } });

    await new CrmService().createPayment(
      "org-1",
      "invoice-1",
      { amount: 300, paymentDate: "2026-07-02T00:00:00.000Z", method: "card" },
      "user-1",
      "owner"
    );

    expect(mockPrisma.invoice.update).toHaveBeenCalledWith({
      where: { id: "invoice-1" },
      data: { status: "paid", paidAt: expect.any(Date) },
    });
    expect(recordPaidEventMock).toHaveBeenCalledWith(
      expect.objectContaining({
        orgId: "org-1",
        invoiceId: "invoice-1",
        actorUserId: "user-1",
        paymentId: "payment-2",
        previousStatus: "viewed",
        recordedPaymentTotal: "500.00",
      })
    );
  });

  it("does not count a non-recorded payment toward reconciliation", async () => {
    mockPrisma.$queryRaw.mockResolvedValue([
      { id: "invoice-1", project_id: "project-1", invoice_number: 1, status: "sent", amount: "500.00", recipient_email: null },
    ]);
    mockPrisma.payment.create.mockResolvedValue({ id: "payment-pending", amount: 500 });
    mockPrisma.payment.aggregate.mockResolvedValue({ _sum: { amount: null } });

    await new CrmService().createPayment("org-1", "invoice-1", {
      amount: 500,
      paymentDate: "2026-07-03T00:00:00.000Z",
      method: "card",
      status: "pending",
    }, undefined, "admin");

    expect(mockPrisma.invoice.update).not.toHaveBeenCalled();
  });

  it("reconciles a fully covered overdue invoice without adding a persisted overdue state", async () => {
    mockPrisma.$queryRaw.mockResolvedValue([
      { id: "invoice-1", project_id: "project-1", invoice_number: 1, status: "overdue", amount: "500.00", recipient_email: null },
    ]);
    mockPrisma.payment.create.mockResolvedValue({ id: "payment-overdue", amount: 500 });
    mockPrisma.payment.aggregate
      .mockResolvedValueOnce({ _sum: { amount: null } })
      .mockResolvedValue({ _sum: { amount: "500.00" } });

    await new CrmService().createPayment(
      "org-1",
      "invoice-1",
      { amount: 500, paymentDate: "2026-07-03T00:00:00.000Z", method: "card" },
      "user-1",
      "owner"
    );

    expect(mockPrisma.invoice.update).toHaveBeenCalledWith({
      where: { id: "invoice-1" },
      data: { status: "paid", paidAt: expect.any(Date) },
    });
    expect(recordPaidEventMock).toHaveBeenCalledWith(expect.objectContaining({ previousStatus: "overdue" }));
  });

  it("does not allow a non-billing actor to trigger the paid transition", async () => {
    mockPrisma.$queryRaw.mockResolvedValue([
      { id: "invoice-1", project_id: "project-1", invoice_number: 1, status: "sent", amount: "500.00", recipient_email: null },
    ]);
    mockPrisma.payment.create.mockResolvedValue({ id: "payment-technician", amount: 500 });
    mockPrisma.payment.aggregate.mockResolvedValue({ _sum: { amount: "500.00" } });

    await expect(
      new CrmService().createPayment(
        "org-1",
        "invoice-1",
        { amount: 500, paymentDate: "2026-07-04T00:00:00.000Z", method: "card" },
        "user-1",
        "technician"
      )
    ).rejects.toMatchObject({ statusCode: 403 });
    expect(mockPrisma.invoice.update).not.toHaveBeenCalled();
    expect(recordPaidEventMock).not.toHaveBeenCalled();
  });


  it.each(["paid", "voided", "void"])(
    "rejects payment recording for a terminal %s invoice before creating a payment",
    async (status) => {
      mockPrisma.$queryRaw.mockResolvedValue([
        { id: "invoice-1", project_id: "project-1", invoice_number: 1, status, amount: "500.00", recipient_email: null },
      ]);

      await expect(
        new CrmService().createPayment("org-1", "invoice-1", {
          amount: 100,
          paymentDate: "2026-07-05T00:00:00.000Z",
          method: "card",
        }, undefined, "admin")
      ).rejects.toMatchObject({ statusCode: 409 });
      expect(mockPrisma.payment.create).not.toHaveBeenCalled();
    }
  );

  it("rejects a recorded payment that exceeds the remaining balance", async () => {
    mockPrisma.$queryRaw.mockResolvedValue([
      { id: "invoice-1", project_id: "project-1", invoice_number: 1, status: "sent", amount: "500.00", recipient_email: null },
    ]);
    mockPrisma.payment.aggregate.mockResolvedValue({ _sum: { amount: "400.00" } });

    await expect(
      new CrmService().createPayment("org-1", "invoice-1", {
        amount: 100.01,
        paymentDate: "2026-07-05T00:00:00.000Z",
        method: "card",
      }, undefined, "admin")
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(mockPrisma.payment.create).not.toHaveBeenCalled();
  });

  it("rejects zero, negative, and non-finite payment amounts before opening a transaction", async () => {
    for (const amount of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      await expect(
        new CrmService().createPayment("org-1", "invoice-1", {
          amount,
          paymentDate: "2026-07-03T00:00:00.000Z",
          method: "card",
        })
      ).rejects.toMatchObject({ statusCode: 400 });
    }
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
  });

  it("replays a keyed payment instead of double-recording, even after the invoice flipped to paid", async () => {
    const key = "9a8b7c6d-5e4f-4321-8abc-0123456789ab";
    const input = { amount: 200, paymentDate: "2026-07-01T00:00:00.000Z", method: "cash" };
    mockPrisma.$queryRaw.mockResolvedValue([
      { id: "invoice-1", project_id: "project-1", invoice_number: 1, status: "sent", amount: "500.00", recipient_email: null },
    ]);
    mockPrisma.payment.create.mockResolvedValue({ id: "payment-1", amount: 200 });
    mockPrisma.payment.aggregate
      .mockResolvedValueOnce({ _sum: { amount: null } })
      .mockResolvedValue({ _sum: { amount: "200.00" } });

    const first = await new CrmService().createPaymentWithIdempotency("org-1", "invoice-1", input, key, "user-1", "owner");
    expect(first.replayed).toBe(false);
    const createData = mockPrisma.payment.create.mock.calls[0][0].data;
    expect(createData.createRequestKey).toBe(key);
    expect(createData.createRequestHash).toEqual(expect.any(String));

    // Retry after a lost response: invoice now reads paid (terminal), but
    // the same key + details must return the committed row, not a 409
    // that invites recording the payment a second time.
    mockPrisma.$queryRaw.mockResolvedValue([
      { id: "invoice-1", project_id: "project-1", invoice_number: 1, status: "paid", amount: "500.00", recipient_email: null },
    ]);
    mockPrisma.payment.findFirst.mockResolvedValue({
      id: "payment-1",
      amount: 200,
      createRequestKey: key,
      createRequestHash: createData.createRequestHash,
    });

    const replay = await new CrmService().createPaymentWithIdempotency("org-1", "invoice-1", input, key, "user-1", "owner");
    expect(replay).toEqual({ payment: expect.objectContaining({ id: "payment-1" }), replayed: true });
    expect(mockPrisma.payment.create).toHaveBeenCalledTimes(1);
    expect(mockPrisma.payment.findFirst).toHaveBeenCalledWith({
      where: { orgId: "org-1", invoiceId: "invoice-1", createRequestKey: key },
    });
  });

  it("refuses the same payment key with different details", async () => {
    mockPrisma.$queryRaw.mockResolvedValue([
      { id: "invoice-1", project_id: "project-1", invoice_number: 1, status: "sent", amount: "500.00", recipient_email: null },
    ]);
    mockPrisma.payment.findFirst.mockResolvedValue({
      id: "payment-1",
      amount: 200,
      createRequestKey: "9a8b7c6d-5e4f-4321-8abc-0123456789ab",
      createRequestHash: "a-different-hash",
    });

    await expect(
      new CrmService().createPaymentWithIdempotency(
        "org-1",
        "invoice-1",
        { amount: 250, paymentDate: "2026-07-01T00:00:00.000Z", method: "cash" },
        "9a8b7c6d-5e4f-4321-8abc-0123456789ab",
        "user-1",
        "owner"
      )
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(mockPrisma.payment.create).not.toHaveBeenCalled();
  });

  it("caps manual payments net of succeeded refunds so a refunded balance can be repaid", async () => {
    // Invoice $500, gross recorded $500, succeeded refund $200: net $300,
    // balance due $200. The gross cap refused this replacement payment.
    mockPrisma.$queryRaw.mockResolvedValue([
      { id: "invoice-1", project_id: "project-1", invoice_number: 1, status: "partially_paid", amount: "500.00", recipient_email: null },
    ]);
    mockPrisma.payment.create.mockResolvedValue({ id: "payment-repay", amount: 200 });
    mockPrisma.payment.aggregate
      .mockResolvedValueOnce({ _sum: { amount: "500.00" } })
      .mockResolvedValue({ _sum: { amount: "700.00" } });
    mockPrisma.paymentRefund.aggregate.mockResolvedValue({ _sum: { amountCents: 20000n } });

    await new CrmService().createPayment(
      "org-1",
      "invoice-1",
      { amount: 200, paymentDate: "2026-07-06T00:00:00.000Z", method: "cash" },
      "user-1",
      "owner"
    );

    expect(mockPrisma.paymentRefund.aggregate).toHaveBeenCalledWith({
      where: { orgId: "org-1", status: "succeeded", payment: { invoiceId: "invoice-1" } },
      _sum: { amountCents: true },
    });
    // Net total ($700 gross - $200 refunded) covers the invoice: paid flip
    // and audit event carry the net figure, not the gross.
    expect(mockPrisma.invoice.update).toHaveBeenCalledWith({
      where: { id: "invoice-1" },
      data: { status: "paid", paidAt: expect.any(Date) },
    });
    expect(recordPaidEventMock).toHaveBeenCalledWith(
      expect.objectContaining({ paymentId: "payment-repay", recordedPaymentTotal: "500.00" })
    );
  });

  it("still refuses a repayment above the refund-reopened balance", async () => {
    mockPrisma.$queryRaw.mockResolvedValue([
      { id: "invoice-1", project_id: "project-1", invoice_number: 1, status: "partially_paid", amount: "500.00", recipient_email: null },
    ]);
    mockPrisma.payment.aggregate.mockResolvedValue({ _sum: { amount: "500.00" } });
    mockPrisma.paymentRefund.aggregate.mockResolvedValue({ _sum: { amountCents: 20000n } });

    await expect(
      new CrmService().createPayment(
        "org-1",
        "invoice-1",
        { amount: 200.01, paymentDate: "2026-07-06T00:00:00.000Z", method: "cash" },
        "user-1",
        "owner"
      )
    ).rejects.toMatchObject({ statusCode: 409, message: expect.stringContaining("remaining balance of 200.00") });
    expect(mockPrisma.payment.create).not.toHaveBeenCalled();
  });
});
