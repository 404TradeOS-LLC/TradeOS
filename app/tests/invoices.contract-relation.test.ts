// Invoice -> contract relation contract tests.
//
// Invoices carry no contract foreign key; #1409 linked Estimate/Proposal
// on invoice detail and left Contract unlinked for lack of a selection
// rule. The rule (Forge's recommendation under Billy's Dec 7, 2026
// use-the-recommendation rule): most recent signed contract on the
// invoice's project; equally recent signed contracts are ambiguous and
// no signed contract is "none" — both resolve to no contract so the UI
// links the project's contracts list instead of guessing.
//
// These tests assert the real serializer/service output (toInvoiceDTO
// and InvoicesService.getById/listByProject over mocked DB rows), not
// mocked payload fields.

const mockPrisma = {
  invoice: {
    findFirst: jest.fn(),
    findMany: jest.fn(),
  },
  contract: {
    findMany: jest.fn(),
  },
};

jest.mock("../db/client", () => ({ prisma: mockPrisma, basePrisma: mockPrisma }));
jest.mock("../modules/documents/branding", () => ({
  getDocumentBrand: jest.fn(async () => ({})),
  resolveOrganizationCompanyName: jest.fn(async () => "Acme Builders"),
  getOrganizationEstimatorDefault: jest.fn(async () => null),
}));
jest.mock("../modules/intelligence/service", () => ({
  ActivityTimelineService: jest.fn().mockImplementation(() => ({
    record: jest.fn().mockResolvedValue(undefined),
  })),
}));

import { InvoicesService, toInvoiceDTO } from "../modules/invoices/service";
import { resolveInvoiceContractRelation } from "../modules/invoices/presentation";

const signedOlder = {
  id: "contract-older",
  status: "signed",
  signedAt: new Date("2026-08-01T00:00:00.000Z"),
  createdAt: new Date("2026-07-20T00:00:00.000Z"),
};
const signedNewer = {
  id: "contract-newer",
  status: "signed",
  signedAt: new Date("2026-09-01T00:00:00.000Z"),
  createdAt: new Date("2026-08-20T00:00:00.000Z"),
};

function invoiceRow() {
  return {
    id: "invoice-1",
    projectId: "project-1",
    estimateId: "estimate-1",
    proposalId: "proposal-1",
    invoiceNumber: 3,
    type: "full",
    status: "sent",
    percentComplete: null,
    amount: 500,
    subtotal: 500,
    taxPct: 0,
    taxAmount: 0,
    dueDate: null,
    sentAt: new Date("2026-09-02T00:00:00.000Z"),
    paidAt: null,
    createdAt: new Date("2026-09-02T00:00:00.000Z"),
    lineItems: [],
    payments: [],
    deliveries: [],
  };
}

describe("resolveInvoiceContractRelation", () => {
  it("resolves the most recently signed contract", () => {
    expect(resolveInvoiceContractRelation([signedOlder, signedNewer])).toEqual({
      resolution: "resolved",
      contractId: "contract-newer",
      status: "signed",
      signedAt: signedNewer.signedAt,
    });
  });

  it("ignores unsigned and voided contracts even when newer", () => {
    const relation = resolveInvoiceContractRelation([
      signedOlder,
      { id: "contract-draft", status: "draft", signedAt: null, createdAt: new Date("2026-10-01T00:00:00.000Z") },
      { id: "contract-sent", status: "pending_signature", signedAt: null, createdAt: new Date("2026-10-02T00:00:00.000Z") },
      {
        id: "contract-voided",
        status: "voided",
        signedAt: new Date("2026-10-03T00:00:00.000Z"),
        createdAt: new Date("2026-10-03T00:00:00.000Z"),
      },
    ]);
    expect(relation).toMatchObject({ resolution: "resolved", contractId: "contract-older" });
  });

  it("is ambiguous when signed contracts tie for most recent", () => {
    const tied = { ...signedNewer, id: "contract-tied" };
    expect(resolveInvoiceContractRelation([signedNewer, tied])).toEqual({
      resolution: "ambiguous",
      contractId: null,
      status: null,
      signedAt: null,
    });
  });

  it("is none when no signed contract exists", () => {
    expect(resolveInvoiceContractRelation([])).toEqual({
      resolution: "none",
      contractId: null,
      status: null,
      signedAt: null,
    });
    expect(
      resolveInvoiceContractRelation([
        { id: "contract-draft", status: "draft", signedAt: null, createdAt: new Date() },
      ])
    ).toMatchObject({ resolution: "none", contractId: null });
  });

  it("ranks a legacy signed contract without signedAt by createdAt", () => {
    const legacy = {
      id: "contract-legacy",
      status: "signed",
      signedAt: null,
      createdAt: new Date("2026-09-15T00:00:00.000Z"),
    };
    expect(resolveInvoiceContractRelation([signedNewer, legacy])).toEqual({
      resolution: "resolved",
      contractId: "contract-legacy",
      status: "signed",
      signedAt: null,
    });
  });
});

describe("invoice serializer contract relation", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("toInvoiceDTO carries the resolved relation and defaults to none", () => {
    const relation = resolveInvoiceContractRelation([signedOlder, signedNewer]);
    expect(toInvoiceDTO(invoiceRow(), relation).contractRelation).toEqual(relation);
    expect(toInvoiceDTO(invoiceRow()).contractRelation).toEqual({
      resolution: "none",
      contractId: null,
      status: null,
      signedAt: null,
    });
  });

  it("getById resolves tenant-scoped through the invoice's project", async () => {
    mockPrisma.invoice.findFirst.mockResolvedValue(invoiceRow());
    mockPrisma.contract.findMany.mockResolvedValue([signedOlder, signedNewer]);

    const invoice = await new InvoicesService().getById("invoice-1", "org-1");

    expect(invoice.contractRelation).toEqual({
      resolution: "resolved",
      contractId: "contract-newer",
      status: "signed",
      signedAt: signedNewer.signedAt,
    });
    expect(mockPrisma.contract.findMany).toHaveBeenCalledWith({
      where: { projectId: "project-1", project: { orgId: "org-1" } },
      select: { id: true, status: true, signedAt: true, createdAt: true },
    });
  });

  it("getById reports ambiguous instead of picking a tied contract", async () => {
    mockPrisma.invoice.findFirst.mockResolvedValue(invoiceRow());
    mockPrisma.contract.findMany.mockResolvedValue([signedNewer, { ...signedNewer, id: "contract-tied" }]);

    const invoice = await new InvoicesService().getById("invoice-1", "org-1");

    expect(invoice.contractRelation).toMatchObject({ resolution: "ambiguous", contractId: null });
  });

  it("listByProject carries the same relation on every invoice", async () => {
    mockPrisma.invoice.findMany.mockResolvedValue([invoiceRow(), { ...invoiceRow(), id: "invoice-2" }]);
    mockPrisma.contract.findMany.mockResolvedValue([signedNewer]);

    const invoices = await new InvoicesService().listByProject("project-1", "org-1");

    expect(invoices.map((invoice) => invoice.contractRelation?.contractId)).toEqual([
      "contract-newer",
      "contract-newer",
    ]);
    expect(mockPrisma.contract.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { projectId: "project-1", project: { orgId: "org-1" } } })
    );
  });
});
