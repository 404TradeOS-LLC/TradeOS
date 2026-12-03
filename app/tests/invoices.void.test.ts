const invoiceFindFirstMock = jest.fn();
const invoiceUpdateMock = jest.fn();
const invoiceDeliveryCreateMock = jest.fn();
const activityRecordMock = jest.fn();
const paymentFindFirstMock = jest.fn();

const mockPrisma = {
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
};

jest.mock("../db/client", () => ({ prisma: mockPrisma }));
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

describe("InvoicesService.void", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    paymentFindFirstMock.mockResolvedValue(null);
  });

  it("persists raw 'void' while returning canonical voided status and activity metadata", async () => {
    invoiceFindFirstMock
      .mockResolvedValueOnce(baseInvoice)
      .mockResolvedValueOnce({ ...baseInvoice, status: "void", project: undefined });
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

  it("rejects voiding an already-void invoice instead of recording a duplicate event", async () => {
    invoiceFindFirstMock.mockResolvedValue({ ...baseInvoice, status: "void" });

    await expect(new InvoicesService().void("invoice-1", "org-1", "user-1", "owner")).rejects.toThrow(
      "has already been voided"
    );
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
    invoiceFindFirstMock.mockResolvedValue(baseInvoice);
    paymentFindFirstMock.mockResolvedValue({ id: "payment-1" });

    await expect(new InvoicesService().void("invoice-1", "org-1", "user-1", "owner")).rejects.toThrow(
      "recorded payment"
    );
    expect(invoiceUpdateMock).not.toHaveBeenCalled();
    expect(invoiceDeliveryCreateMock).not.toHaveBeenCalled();
    expect(activityRecordMock).not.toHaveBeenCalled();
  });
});
