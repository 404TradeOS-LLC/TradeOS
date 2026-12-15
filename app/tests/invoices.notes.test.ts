// Invoice notes contract tests: the customer-facing note (owner-supplies
// terms etc.) round-trips through the real serializer, and legacy rows
// without the column value serialize as null instead of undefined.
const mockPrisma = {
  invoice: { findFirst: jest.fn(), findMany: jest.fn() },
  contract: { findMany: jest.fn() },
};

jest.mock("../db/client", () => ({ prisma: mockPrisma, basePrisma: mockPrisma }));
jest.mock("../modules/intelligence/service", () => ({
  ActivityTimelineService: jest.fn().mockImplementation(() => ({
    record: jest.fn().mockResolvedValue(undefined),
  })),
}));

import { toInvoiceDTO } from "../modules/invoices/service";

function invoiceRow(notes?: string | null) {
  return {
    id: "invoice-1",
    projectId: "project-1",
    estimateId: null,
    proposalId: null,
    invoiceNumber: 1,
    type: "full",
    status: "draft",
    percentComplete: null,
    amount: 970,
    subtotal: 970,
    taxPct: 0,
    taxAmount: 0,
    dueDate: null,
    notes,
    sentAt: null,
    viewedAt: null,
    paidAt: null,
    createdAt: new Date("2026-12-14T00:00:00.000Z"),
    payments: [],
    deliveries: [],
  };
}

describe("invoice notes serializer", () => {
  it("carries notes through toInvoiceDTO", () => {
    const dto = toInvoiceDTO(invoiceRow("Labor only — owner supplies paint."));
    expect(dto.notes).toBe("Labor only — owner supplies paint.");
  });

  it("serializes missing/null notes as null", () => {
    expect(toInvoiceDTO(invoiceRow(null)).notes).toBeNull();
    expect(toInvoiceDTO(invoiceRow(undefined)).notes).toBeNull();
  });
});
