const mockTransaction = {
  $queryRaw: jest.fn(),
  customerPortalAccessToken: {
    create: jest.fn(),
    findFirst: jest.fn(),
    updateMany: jest.fn(),
  },
  customerPortalSession: {
    create: jest.fn(),
    findFirst: jest.fn(),
    updateMany: jest.fn(),
  },
  customer: { findFirst: jest.fn() },
};

const mockBasePrisma = {
  $transaction: jest.fn(async (callback: (transaction: typeof mockTransaction) => unknown) => callback(mockTransaction)),
};

const mockPrisma = {
  customer: { findFirst: jest.fn() },
  project: { findFirst: jest.fn(), findMany: jest.fn() },
  proposal: { findFirst: jest.fn() },
  invoice: { findFirst: jest.fn() },
  contract: { findFirst: jest.fn() },
  customerPortalAccessToken: { create: jest.fn(), findFirst: jest.fn(), updateMany: jest.fn() },
  customerPortalSession: { updateMany: jest.fn() },
};

jest.mock("../db/client", () => ({ basePrisma: mockBasePrisma, prisma: mockPrisma }));
jest.mock("../modules/proposals/service", () => ({ ProposalsService: jest.fn().mockImplementation(() => ({})) }));
jest.mock("../modules/invoices/service", () => ({ InvoicesService: jest.fn().mockImplementation(() => ({})) }));
jest.mock("../modules/contracts/service", () => ({ ContractsService: jest.fn().mockImplementation(() => ({})) }));
jest.mock("../modules/closeout/service", () => ({ CloseoutService: jest.fn().mockImplementation(() => ({})) }));

// S074: issuance enqueues a sealed outbox row in the issuance transaction
// and schedules immediate dispatch of that exact token (never re-issued).
const mockEnqueueEmailOutbox = jest.fn(async () => ({ id: "outbox-1", dedupeKey: "dedupe-1" }));
const mockDispatchOutboxRow = jest.fn(async () => ({ claimed: 1, sent: 1, retryScheduled: 0, deadLettered: 0, skippedConfiguration: false }));
const mockScheduleEmailInBackground = jest.fn((send: () => Promise<void>) => {
  void send();
});
jest.mock("../modules/email/service", () => ({
  scheduleEmailInBackground: mockScheduleEmailInBackground,
}));
jest.mock("../db/emailOutboxStore", () => ({
  enqueueEmailOutbox: mockEnqueueEmailOutbox,
  emailOutboxStore: {},
}));
jest.mock("../modules/email/outboxDispatcher", () => ({
  dispatchEmailOutboxRowImmediately: mockDispatchOutboxRow,
}));

import { ApiError } from "../backend/middleware/errorHandler";
import { CustomerPortalService, hashPortalSecret } from "../modules/customer-portal/service";

describe("CustomerPortalService", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("uses a one-way digest for portal secrets", () => {
    expect(hashPortalSecret("test-secret")).toBe("9caf06bb4436cdbfa20af9121a626bc1093c4f54b31c0fa937957856135345b6");
    expect(hashPortalSecret("test-secret")).not.toContain("test-secret");
  });

  it("schedules server-side delivery after issuing an access token", async () => {
    const expiresAt = new Date("2026-09-20T12:00:00.000Z");
    mockPrisma.customer.findFirst.mockResolvedValue({ id: "customer-a", email: "customer@example.com" });
    mockTransaction.customerPortalAccessToken.create.mockResolvedValue({
      id: "access-1",
      customerId: "customer-a",
      expiresAt,
    });
    const result = await new CustomerPortalService().issueAccessToken({
      orgId: "org-a",
      customerId: "customer-a",
      createdByUserId: "user-a",
    });

    expect(mockScheduleEmailInBackground).toHaveBeenCalledTimes(1);
    expect(mockEnqueueEmailOutbox).toHaveBeenCalledWith(
      mockTransaction,
      expect.objectContaining({
        kind: "customer_portal_access",
        orgId: "org-a",
        userId: null,
        payload: expect.objectContaining({ to: "customer@example.com", token: result.token }),
      }),
    );
    expect(mockDispatchOutboxRow).toHaveBeenCalledWith(expect.anything(), "outbox-1");
    expect(mockTransaction.customerPortalAccessToken.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ tokenHash: hashPortalSecret(result.token) }),
    }));
  });

  it("enqueues a portal access outbox row with the owning org", async () => {
    const expiresAt = new Date("2026-09-20T12:00:00.000Z");
    mockPrisma.customer.findFirst.mockResolvedValue({ id: "customer-a", email: "customer@example.com" });
    mockTransaction.customerPortalAccessToken.create.mockResolvedValue({
      id: "access-1",
      customerId: "customer-a",
      expiresAt,
    });
    await new CustomerPortalService().issueAccessToken({
      orgId: "10000000-0000-0000-0000-000000000001",
      customerId: "customer-a",
      createdByUserId: "user-a",
    });
    await new Promise((resolve) => setImmediate(resolve));

    expect(mockEnqueueEmailOutbox).toHaveBeenCalledWith(
      mockTransaction,
      expect.objectContaining({ kind: "customer_portal_access", orgId: "10000000-0000-0000-0000-000000000001", userId: null }),
    );
  });

  it("atomically consumes an unused access token before creating a session", async () => {
    const now = new Date();
    mockTransaction.customerPortalAccessToken.findFirst.mockResolvedValue({ id: "access-1", orgId: "org-a", customerId: "customer-a", expiresAt: now });
    mockTransaction.customerPortalAccessToken.updateMany.mockResolvedValue({ count: 1 });
    mockTransaction.customerPortalSession.create.mockResolvedValue({ id: "session-1", orgId: "org-a", customerId: "customer-a", expiresAt: now });

    const result = await new CustomerPortalService().redeemAccessToken("A".repeat(43));

    expect(mockTransaction.customerPortalAccessToken.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: "access-1", redeemedAt: null, revokedAt: null }),
    }));
    expect(mockTransaction.customerPortalSession.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ accessTokenId: "access-1", customerId: "customer-a", orgId: "org-a" }),
    }));
    expect(result.sessionToken).toEqual(expect.any(String));
  });

  it("rejects a second redemption when the compare-and-set update loses the race", async () => {
    mockTransaction.customerPortalAccessToken.findFirst.mockResolvedValue({ id: "access-1", orgId: "org-a", customerId: "customer-a", expiresAt: new Date() });
    mockTransaction.customerPortalAccessToken.updateMany.mockResolvedValue({ count: 0 });

    await expect(new CustomerPortalService().redeemAccessToken("B".repeat(43))).rejects.toThrow("already used");
    expect(mockTransaction.customerPortalSession.create).not.toHaveBeenCalled();
  });

  it("denies revoked and expired links before attempting a session write", async () => {
    mockTransaction.customerPortalAccessToken.findFirst.mockResolvedValue(null);
    for (const token of ["D".repeat(43), "E".repeat(43)]) {
      await expect(new CustomerPortalService().redeemAccessToken(token)).rejects.toThrow("invalid, expired, or already used");
    }
    expect(mockTransaction.customerPortalAccessToken.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ redeemedAt: null, revokedAt: null, expiresAt: { gt: expect.any(Date) } }),
    }));
    expect(mockTransaction.customerPortalSession.create).not.toHaveBeenCalled();
  });

  it("rejects malformed access and session values before querying for their hashes", async () => {
    const service = new CustomerPortalService();
    for (const secret of ["short", "?".repeat(43), "x".repeat(129)]) {
      await expect(service.redeemAccessToken(secret)).rejects.toThrow("Invalid access token");
      await expect(service.resolveSession(secret)).rejects.toThrow("Invalid portal session");
    }
    expect(mockBasePrisma.$transaction).not.toHaveBeenCalled();
  });

  it("revokes an access token and all sessions redeemed from it", async () => {
    mockPrisma.customerPortalAccessToken.findFirst.mockResolvedValue({ id: "access-1" });
    mockPrisma.customerPortalAccessToken.updateMany.mockResolvedValue({ count: 1 });

    await new CustomerPortalService().revokeAccessToken("org-a", "access-1");

    expect(mockPrisma.customerPortalAccessToken.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "access-1", orgId: "org-a", revokedAt: null },
    }));
    expect(mockPrisma.customerPortalSession.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { accessTokenId: "access-1", orgId: "org-a", revokedAt: null },
    }));
  });

  it("denies a project outside the portal customer's tenant and customer scope", async () => {
    mockPrisma.project.findFirst.mockResolvedValue(null);
    await expect(new CustomerPortalService().getProject({ sessionId: "s", accessTokenId: "a", orgId: "org-a", customerId: "customer-a" }, "project-b")).rejects.toThrow("Project project-b not found");
    expect(mockPrisma.project.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "project-b", orgId: "org-a", customerId: "customer-a" },
    }));
  });

  it("checks both organization and customer for every document and PDF before reading", async () => {
    const service = new CustomerPortalService() as any;
    service.proposals = { getById: jest.fn(), getPdf: jest.fn() };
    service.invoices = { getById: jest.fn(), getPdf: jest.fn() };
    service.contracts = { getById: jest.fn(), getPdf: jest.fn(), signAsPortalCustomer: jest.fn() };
    const context = { sessionId: "s", accessTokenId: "a", orgId: "org-a", customerId: "customer-a" };
    mockPrisma.proposal.findFirst.mockResolvedValue(null);
    mockPrisma.invoice.findFirst.mockResolvedValue(null);
    mockPrisma.contract.findFirst.mockResolvedValue(null);

    for (const [resource, method] of [
      ["proposal", "getProposal"], ["proposal", "getProposalPdf"],
      ["invoice", "getInvoice"], ["invoice", "getInvoicePdf"],
      ["contract", "getContract"], ["contract", "getContractPdf"], ["contract", "signContract"],
    ] as const) {
      await expect(service[method](context, `${resource}-b`, { signerName: "Customer" })).rejects.toThrow("not found");
      expect(mockPrisma[resource].findFirst).toHaveBeenCalledWith(expect.objectContaining({
        where: expect.objectContaining({ id: `${resource}-b`, project: { orgId: "org-a", customerId: "customer-a" } }),
      }));
    }
    expect(service.proposals.getPdf).not.toHaveBeenCalled();
    expect(service.invoices.getPdf).not.toHaveBeenCalled();
    expect(service.contracts.getPdf).not.toHaveBeenCalled();
    expect(service.contracts.signAsPortalCustomer).not.toHaveBeenCalled();
  });

  it("denies draft proposal and invoice detail as well as PDF", async () => {
    const service = new CustomerPortalService() as any;
    service.proposals = { getById: jest.fn().mockResolvedValue({ status: "draft" }) };
    service.invoices = { getById: jest.fn().mockResolvedValue({ status: "draft" }) };
    mockPrisma.proposal.findFirst.mockResolvedValue({ id: "proposal-a", status: "draft" });
    mockPrisma.invoice.findFirst.mockResolvedValue({ id: "invoice-a", status: "draft" });
    const context = { sessionId: "s", accessTokenId: "a", orgId: "org-a", customerId: "customer-a" };
    await expect(service.getProposal(context, "proposal-a")).rejects.toThrow("not found");
    await expect(service.getInvoice(context, "invoice-a")).rejects.toThrow("not found");
  });

  // DES-7 (c): the portal read is the mark-viewed writer — a sent invoice
  // viewed in the portal is recorded viewed, idempotently, while drafts
  // never reach the writer.
  it("marks a sent invoice viewed on portal read and returns the viewed record", async () => {
    const service = new CustomerPortalService() as any;
    const viewed = { id: "invoice-a", status: "viewed", viewedAt: new Date() };
    service.invoices = {
      getById: jest.fn().mockResolvedValue({ id: "invoice-a", status: "sent" }),
      markViewed: jest.fn().mockResolvedValue(viewed),
    };
    mockPrisma.invoice.findFirst.mockResolvedValue({ id: "invoice-a", status: "sent" });
    const context = { sessionId: "s", accessTokenId: "a", orgId: "org-a", customerId: "customer-a" };

    await expect(service.getInvoice(context, "invoice-a")).resolves.toEqual(viewed);
    expect(service.invoices.markViewed).toHaveBeenCalledWith("invoice-a", "org-a");
  });

  it("does not mark a draft invoice viewed", async () => {
    const service = new CustomerPortalService() as any;
    service.invoices = {
      getById: jest.fn().mockResolvedValue({ id: "invoice-a", status: "draft" }),
      markViewed: jest.fn(),
    };
    mockPrisma.invoice.findFirst.mockResolvedValue({ id: "invoice-a", status: "draft" });
    const context = { sessionId: "s", accessTokenId: "a", orgId: "org-a", customerId: "customer-a" };

    await expect(service.getInvoice(context, "invoice-a")).rejects.toThrow("not found");
    expect(service.invoices.markViewed).not.toHaveBeenCalled();
  });

  it("does not expose internal offline acceptance notes in customer-portal proposal responses", async () => {
    const service = new CustomerPortalService() as any;
    const staffNote = "Customer called staff privately; internal approval case ID 123";
    const accepted = {
      id: "proposal-a", status: "accepted", deliveries: [
        { id: "event-1", eventType: "proposal.accepted", actorUserId: "user-internal-123", recipientEmail: "private@example.invalid", metadata: {
          source: "staff_recorded_offline", acceptanceNote: staffNote, acceptanceChannel: "phone",
        } },
        { id: "event-2", eventType: "proposal.viewed", metadata: { previousStatus: "sent" } },
      ],
    };
    service.proposals = { getById: jest.fn().mockResolvedValue(accepted) };
    mockPrisma.proposal.findFirst.mockResolvedValue({ id: "proposal-a", status: "accepted" });

    const context = { sessionId: "s", accessTokenId: "a", orgId: "org-a", customerId: "customer-a" };
    const response = await service.getProposal(context, "proposal-a");

    expect(JSON.stringify(response)).not.toContain(staffNote);
    expect(JSON.stringify(response)).not.toContain("user-internal-123");
    expect(JSON.stringify(response)).not.toContain("private@example.invalid");
    expect(response.deliveries[0].actorUserId).toBeNull();
    expect(response.deliveries[0].recipientEmail).toBeNull();
    expect(response.deliveries[0].metadata).toEqual({ source: "staff_recorded_offline" });
    expect(response.deliveries[1].metadata).toEqual({ previousStatus: "sent" });
    expect(accepted.deliveries[0].metadata.acceptanceNote).toBe(staffNote); // keep internal record untouched
  });

  it("also redacts staff-only approval metadata from proposal summaries on the portal project", async () => {
    const service = new CustomerPortalService() as any;
    const staffNote = "Private staff conversation note not for the portal";
    service.proposals = {
      listByProject: jest.fn().mockResolvedValue([
        { id: "proposal-a", status: "accepted", deliveries: [
          { eventType: "proposal.accepted", actorUserId: "staff-private-id", recipientEmail: "staff-private@example.invalid", metadata: { source: "staff_recorded_offline", acceptanceNote: staffNote } },
        ] },
      ]),
    };
    service.invoices = { listByProject: jest.fn().mockResolvedValue([]) };
    service.contracts = { listByProject: jest.fn().mockResolvedValue([]) };
    // This project has no closeout yet: the handoff resolves to null.
    service.closeout = {
      getCloseoutByProject: jest.fn().mockRejectedValue(new ApiError(404, "Project project-a has no closeout")),
    };
    mockPrisma.project.findFirst.mockResolvedValue({ id: "project-a", name: "Synthetic job", status: "estimating", siteAddress: null });
    const context = { sessionId: "s", accessTokenId: "a", orgId: "org-a", customerId: "customer-a" };
    const response = await service.getProject(context, "project-a");
    expect(JSON.stringify(response)).not.toContain(staffNote);
    expect(JSON.stringify(response)).not.toContain("staff-private-id");
    expect(JSON.stringify(response)).not.toContain("staff-private@example.invalid");
    expect(response.proposals[0].deliveries[0].metadata).toEqual({ source: "staff_recorded_offline" });
  });

  // S069 portal handoff: the portal project carries the same closeout truth
  // staff see — status, the backend's computed checklist, the resolved/open
  // punch summary, warranties exactly as stored, and the portal-scoped
  // document link. Staff-only record fields never reach the portal.
  const closeoutChecklist = {
    completedJobs: { count: 1, ids: ["job-1"] },
    signedContract: { present: true, contractId: "contract-1" },
    agreement: { present: true, basis: "signed_contract", sourceId: "contract-1" },
    finalInvoice: {
      present: true,
      invoiceId: "invoice-1",
      status: "paid",
      amount: 100,
      paidAmount: 100,
      unpaidBalance: 0,
      unpaidInvoiceIds: [],
    },
    acceptedProposal: { status: "present", proposalId: "proposal-1" },
    acceptedEstimate: { status: "not_applicable", estimateId: null },
    openPunchCount: 1,
    missing: ["open punch items (1)"],
    warnings: [],
    ready: false,
  };

  function stubProjectLists(service: any) {
    service.proposals = { listByProject: jest.fn().mockResolvedValue([]) };
    service.invoices = { listByProject: jest.fn().mockResolvedValue([]) };
    service.contracts = { listByProject: jest.fn().mockResolvedValue([]) };
  }

  it("includes the project's closeout handoff on the portal project", async () => {
    const service = new CustomerPortalService() as any;
    stubProjectLists(service);
    service.closeout = {
      getCloseoutByProject: jest.fn().mockResolvedValue({
        closeout: { id: "closeout-1", status: "handed_off" },
        checklist: closeoutChecklist,
      }),
      listPunchItemsByProject: jest.fn().mockResolvedValue([
        { id: "punch-1", status: "verified" },
        { id: "punch-2", status: "open" },
      ]),
      listWarrantyRecordsByProject: jest.fn().mockResolvedValue([
        {
          id: "warranty-1", projectId: "project-a", orgId: "org-a", jobId: null, contractId: "contract-1", invoiceId: null,
          title: "Workmanship", coverageText: "Two years per contract.", sourceType: "contract", sourceId: "contract-1",
          startsAt: null, endsAt: null, createdById: "staff-1",
          createdAt: "2026-11-20T00:00:00.000Z", updatedAt: "2026-11-20T00:00:00.000Z",
        },
      ]),
    };
    mockPrisma.project.findFirst.mockResolvedValue({ id: "project-a", name: "Synthetic job", status: "completed", siteAddress: null });
    const context = { sessionId: "s", accessTokenId: "a", orgId: "org-a", customerId: "customer-a" };
    const response = await service.getProject(context, "project-a");

    expect(response.closeout.status).toBe("handed_off");
    expect(response.closeout.checklist).toEqual(closeoutChecklist);
    expect(response.closeout.resolvedPunchCount).toBe(1);
    expect(response.closeout.openPunchCount).toBe(1);
    expect(response.closeout.warranties).toEqual([
      {
        id: "warranty-1", projectId: "project-a", jobId: null, contractId: "contract-1", invoiceId: null,
        title: "Workmanship", coverageText: "Two years per contract.", sourceType: "contract", sourceId: "contract-1",
        startsAt: null, endsAt: null, createdAt: "2026-11-20T00:00:00.000Z", updatedAt: "2026-11-20T00:00:00.000Z",
      },
    ]);
    expect(response.closeout.documentHref).toBe("/api/customer-portal/projects/project-a/closeout/document");
    expect(JSON.stringify(response.closeout)).not.toContain("staff-1");
    expect(service.closeout.getCloseoutByProject).toHaveBeenCalledWith("project-a", "org-a", { portalCustomerId: "customer-a" });
    expect(service.closeout.listPunchItemsByProject).toHaveBeenCalledWith("project-a", "org-a");
    expect(service.closeout.listWarrantyRecordsByProject).toHaveBeenCalledWith("project-a", "org-a");
  });

  it("returns closeout null on the portal project when no closeout exists yet", async () => {
    const service = new CustomerPortalService() as any;
    stubProjectLists(service);
    service.closeout = {
      getCloseoutByProject: jest.fn().mockRejectedValue(new ApiError(404, "Project project-a has no closeout")),
      listPunchItemsByProject: jest.fn(),
      listWarrantyRecordsByProject: jest.fn(),
    };
    mockPrisma.project.findFirst.mockResolvedValue({ id: "project-a", name: "Synthetic job", status: "completed", siteAddress: null });
    const context = { sessionId: "s", accessTokenId: "a", orgId: "org-a", customerId: "customer-a" };

    const response = await service.getProject(context, "project-a");

    expect(response.closeout).toBeNull();
    expect(service.closeout.listPunchItemsByProject).not.toHaveBeenCalled();
    expect(service.closeout.listWarrantyRecordsByProject).not.toHaveBeenCalled();
  });

  it("serves the closeout document to the owning portal customer", async () => {
    const service = new CustomerPortalService() as any;
    const document = { html: "<!doctype html><html></html>", filename: "closeout-synthetic-job.html" };
    service.closeout = { getCloseoutDocumentHtml: jest.fn().mockResolvedValue(document) };
    mockPrisma.project.findFirst.mockResolvedValue({ id: "project-a", name: "Synthetic job", status: "completed", siteAddress: null });
    const context = { sessionId: "s", accessTokenId: "a", orgId: "org-a", customerId: "customer-a" };

    await expect(service.getCloseoutDocument(context, "project-a")).resolves.toEqual(document);
    expect(service.closeout.getCloseoutDocumentHtml).toHaveBeenCalledWith("project-a", "org-a", { portalCustomerId: "customer-a" });
  });

  it("denies another tenant's closeout document before any closeout read", async () => {
    const service = new CustomerPortalService() as any;
    service.closeout = { getCloseoutDocumentHtml: jest.fn() };
    mockPrisma.project.findFirst.mockResolvedValue(null);
    const context = { sessionId: "s", accessTokenId: "a", orgId: "org-a", customerId: "customer-a" };

    await expect(service.getCloseoutDocument(context, "project-b")).rejects.toThrow("Project project-b not found");
    expect(service.closeout.getCloseoutDocumentHtml).not.toHaveBeenCalled();
  });

  it("denies expired and revoked sessions before loading customer records", async () => {
    mockTransaction.customerPortalSession.findFirst.mockResolvedValue(null);
    await expect(new CustomerPortalService().resolveSession("F".repeat(43))).rejects.toThrow("invalid or expired");
    expect(mockTransaction.customerPortalSession.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ revokedAt: null, expiresAt: { gt: expect.any(Date) } }),
    }));
    expect(mockTransaction.customer.findFirst).not.toHaveBeenCalled();
  });

  it("does not expose draft proposal or invoice PDFs", async () => {
    const service = new CustomerPortalService() as any;
    service.proposals = { getPdf: jest.fn() };
    service.invoices = { getPdf: jest.fn() };
    mockPrisma.proposal.findFirst.mockResolvedValue({ id: "proposal-1", status: "draft" });
    mockPrisma.invoice.findFirst.mockResolvedValue({ id: "invoice-1", status: "draft" });
    const context = { sessionId: "s", accessTokenId: "a", orgId: "org-a", customerId: "customer-a" };

    await expect(service.getProposalPdf(context, "proposal-1")).rejects.toThrow("Proposal proposal-1 not found");
    await expect(service.getInvoicePdf(context, "invoice-1")).rejects.toThrow("Invoice invoice-1 not found");
    expect(service.proposals.getPdf).not.toHaveBeenCalled();
    expect(service.invoices.getPdf).not.toHaveBeenCalled();
  });

  it("rejects a session when the last-seen compare-and-set loses a revoke race", async () => {
    mockTransaction.customerPortalSession.findFirst.mockResolvedValue({
      id: "session-1",
      accessTokenId: "access-1",
      orgId: "org-a",
      customerId: "customer-a",
      expiresAt: new Date(Date.now() + 60_000),
    });
    mockTransaction.customer.findFirst.mockResolvedValue({ id: "customer-a" });
    mockTransaction.customerPortalSession.updateMany.mockResolvedValue({ count: 0 });

    await expect(new CustomerPortalService().resolveSession("C".repeat(43))).rejects.toThrow("revoked");
  });
});
