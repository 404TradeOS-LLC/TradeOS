const invoiceFindFirstMock = jest.fn();
const invoiceUpdateMock = jest.fn();
const invoiceDeliveryCreateMock = jest.fn();
const activityRecordMock = jest.fn();
const paymentFindFirstMock = jest.fn();
const txQueryRawMock = jest.fn();

// The transaction client `void()` runs in: the row lock comes from
// `$queryRaw`, the payment check and status update from the same client.
const mockTx = {
  $queryRaw: txQueryRawMock,
  payment: { findFirst: paymentFindFirstMock },
  invoice: { update: invoiceUpdateMock },
};

const mockPrisma = {
  $transaction: jest.fn((callback: (tx: typeof mockTx) => unknown) => callback(mockTx)),
  invoice: {
    findFirst: invoiceFindFirstMock,
    update: invoiceUpdateMock,
  },
  invoiceDelivery: {
    create: invoiceDeliveryCreateMock,
  },
  payment: {
    findFirst: paymentFindFirstMock,
  },
  contract: {
    findMany: jest.fn().mockResolvedValue([]),
  },
};

jest.mock("../db/client", () => ({ prisma: mockPrisma, basePrisma: mockPrisma }));
jest.mock("../modules/documents/branding", () => ({
  getDocumentBrand: jest.fn(async () => ({})),
  resolveOrganizationCompanyName: jest.fn(async () => "Acme Builders"),
  getOrganizationEstimatorDefault: jest.fn(async () => null),
}));
jest.mock("../modules/intelligence/service", () => ({
  ActivityTimelineService: jest.fn().mockImplementation(() => ({ record: activityRecordMock })),
}));
jest.mock("../domain/contracts", () => ({
  hasPermission: jest.fn(() => true),
  legacyInvoiceStatusMap: {},
  normalizeInvoiceStatus: jest.fn((status: string) => (status === "void" ? "voided" : status)),
}));
jest.mock("../modules/invoices/pdf", () => ({ renderInvoicePdf: jest.fn() }));

import { InvoicesService } from "../modules/invoices/service";

const baseInvoice = {
  id: "invoice-1",
  projectId: "project-1",
  estimateId: null,
  proposalId: null,
  invoiceNumber: 7,
  type: "full",
  status: "sent",
  percentComplete: null,
  amount: 500,
  dueDate: null,
  sentAt: new Date("2026-08-01T00:00:00.000Z"),
  paidAt: null,
  createdAt: new Date("2026-08-01T00:00:00.000Z"),
  lineItems: [],
  deliveries: [],
  project: {
    orgId: "org-1",
    customer: { email: "customer@example.com" },
  },
};

// The locked row `void()` reads inside the transaction: same shape as the
// payment writer's lock (`lockInvoiceForPaymentReconciliation`).
const lockedSentInvoice = {
  id: "invoice-1",
  project_id: "project-1",
  org_id: "org-1",
  invoice_number: 7,
  status: "sent",
  recipient_email: "customer@example.com",
};

describe("InvoicesService.void", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    paymentFindFirstMock.mockResolvedValue(null);
    txQueryRawMock.mockResolvedValue([lockedSentInvoice]);
  });

  it("persists raw 'void' while returning canonical voided status and activity metadata", async () => {
    invoiceFindFirstMock.mockResolvedValueOnce({ ...baseInvoice, status: "void", project: undefined });
    invoiceUpdateMock.mockResolvedValue({ ...baseInvoice, status: "void" });
    invoiceDeliveryCreateMock.mockResolvedValue({ id: "delivery-1" });
    activityRecordMock.mockResolvedValue(undefined);

    const result = await new InvoicesService().void("invoice-1", "org-1", "user-1", "owner");

    expect(invoiceUpdateMock).toHaveBeenCalledWith({
      where: { id: "invoice-1" },
      data: { status: "void" },
    });
    expect(invoiceDeliveryCreateMock).toHaveBeenCalledWith({
      data: expect.objectContaining({
        orgId: "org-1",
        invoiceId: "invoice-1",
        eventType: "invoice.voided",
        metadataJson: expect.objectContaining({ previousStatus: "sent", newStatus: "voided" }),
      }),
    });
    expect(result.status).toBe("voided");
  });

  it("locks the invoice row first, inside one transaction, before checking payments or updating", async () => {
    invoiceFindFirstMock.mockResolvedValueOnce({ ...baseInvoice, status: "void", project: undefined });
    invoiceUpdateMock.mockResolvedValue({ ...baseInvoice, status: "void" });
    invoiceDeliveryCreateMock.mockResolvedValue({ id: "delivery-1" });
    activityRecordMock.mockResolvedValue(undefined);

    await new InvoicesService().void("invoice-1", "org-1", "user-1", "owner");

    // The void runs inside a transaction…
    expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1);
    // …locks the row first (FOR UPDATE), and only then reads payments and
    // writes the status — the same lock-first order as the payment writer,
    // so a concurrent payment cannot slip between the check and the update.
    expect(txQueryRawMock).toHaveBeenCalledTimes(1);
    const lockOrder = txQueryRawMock.mock.invocationCallOrder[0];
    expect(lockOrder).toBeLessThan(paymentFindFirstMock.mock.invocationCallOrder[0]);
    expect(lockOrder).toBeLessThan(invoiceUpdateMock.mock.invocationCallOrder[0]);
    expect(paymentFindFirstMock.mock.invocationCallOrder[0]).toBeLessThan(invoiceUpdateMock.mock.invocationCallOrder[0]);
    // The lock is the only read of the invoice before the update: the old
    // unlocked `findOrThrow` read is gone (the single `findFirst` call is
    // the post-commit `getById`).
    expect(invoiceFindFirstMock).toHaveBeenCalledTimes(1);
  });

  it("returns 404 when the locked row does not exist", async () => {
    txQueryRawMock.mockResolvedValue([]);

    await expect(new InvoicesService().void("invoice-1", "org-1", "user-1", "owner")).rejects.toThrow("Invoice invoice-1 not found");
    expect(invoiceUpdateMock).not.toHaveBeenCalled();
    expect(invoiceDeliveryCreateMock).not.toHaveBeenCalled();
    expect(activityRecordMock).not.toHaveBeenCalled();
  });

  it("rejects voiding an already-void invoice instead of recording a duplicate event", async () => {
    txQueryRawMock.mockResolvedValue([{ ...lockedSentInvoice, status: "void" }]);

    await expect(new InvoicesService().void("invoice-1", "org-1", "user-1", "owner")).rejects.toThrow(
      "has already been voided"
    );
    expect(paymentFindFirstMock).not.toHaveBeenCalled();
    expect(invoiceUpdateMock).not.toHaveBeenCalled();
    expect(invoiceDeliveryCreateMock).not.toHaveBeenCalled();
    expect(activityRecordMock).not.toHaveBeenCalled();
  });

  // Option A design doc §6: void releases a voided invoice's change-order
  // amounts for re-billing, but void does not reverse recorded payments —
  // releasing a partially-paid invoice's CO share while its payment stands
  // would let the customer pay twice for that share. Void is blocked when
  // recorded payments exist; paid invoices are already blocked above.
  it("rejects voiding an invoice with recorded payments instead of releasing its change-order amounts", async () => {
    paymentFindFirstMock.mockResolvedValue({ id: "payment-1" });

    await expect(new InvoicesService().void("invoice-1", "org-1", "user-1", "owner")).rejects.toThrow(
      "recorded payment"
    );
    expect(invoiceUpdateMock).not.toHaveBeenCalled();
    expect(invoiceDeliveryCreateMock).not.toHaveBeenCalled();
    expect(activityRecordMock).not.toHaveBeenCalled();
  });
});
