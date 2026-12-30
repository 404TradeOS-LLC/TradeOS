const mockPrisma = {
  $queryRaw: jest.fn(),
  proposal: {
    findFirst: jest.fn(),
  },
  contract: {
    create: jest.fn(),
    findMany: jest.fn(),
    findFirst: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
  },
  contractEvent: {
    create: jest.fn(),
  },
  // D10: contract creation freezes the Settings estimator default.
  organizationSettings: {
    findUnique: jest.fn().mockResolvedValue(null),
  },
};

jest.mock("../db/client", () => ({ prisma: mockPrisma }));
jest.mock("../modules/contracts/pdf", () => ({
  renderContractPdf: jest.fn().mockResolvedValue(Buffer.from("pdf")),
}));
jest.mock("../modules/intelligence/service", () => ({
  ActivityTimelineService: jest.fn().mockImplementation(() => ({
    record: jest.fn().mockResolvedValue(undefined),
  })),
}));

import { ContractsService } from "../modules/contracts/service";

describe("ContractsService", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("creates a contract from an accepted proposal", async () => {
    mockPrisma.proposal.findFirst.mockResolvedValue({
      id: "proposal-1",
      projectId: "project-1",
      status: "accepted",
      termsAndConditions: "Custom terms",
      finalPrice: 8500,
      companyName: "Canonical Builders",
      scopeOfWork: "Build the agreed scope.",
      assumptions: "Normal site access.",
      exclusions: "Permits excluded.",
      timeline: "Four weeks",
      paymentScheduleJson: [{ label: "Deposit", amountPercent: 50 }],
    });
    mockPrisma.contract.create.mockResolvedValue({
      id: "contract-1",
      projectId: "project-1",
      proposalId: "proposal-1",
      status: "pending_signature",
      termsText: "Custom terms",
      contractAmount: 8500,
      snapshotJson: { contractAmount: 8500 },
      signerName: null,
      signerEmail: null,
      signatureDataUrl: null,
      signatureIpReported: null,
      signedAt: null,
      createdAt: new Date(),
    });
    mockPrisma.contract.findFirst.mockResolvedValue({
      id: "contract-1",
      projectId: "project-1",
      proposalId: "proposal-1",
      status: "pending_signature",
      termsText: "Custom terms",
      contractAmount: 8500,
      snapshotJson: { contractAmount: 8500, scopeOfWork: "Build the agreed scope." },
      signerName: null,
      signerEmail: null,
      signatureDataUrl: null,
      signatureIpReported: null,
      signatureUserAgentReported: null,
      signedAt: null,
      createdAt: new Date(),
      events: [{ id: "event-1", eventType: "contract.created", actorUserId: "user-1", recipientEmail: null, metadataJson: null, occurredAt: new Date(), createdAt: new Date() }],
      project: { id: "project-1", orgId: "org-1" },
    });

    const service = new ContractsService();
    const contract = await service.create({ orgId: "org-1", actorUserId: "user-1", actorRole: "admin", proposalId: "proposal-1" });

    expect(contract.status).toBe("sent");
    expect(contract.termsText).toBe("Custom terms");
    expect(contract.contractAmount).toBe(8500);
    expect(mockPrisma.contract.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ contractAmount: 8500, snapshotJson: expect.objectContaining({ scopeOfWork: "Build the agreed scope." }) }) })
    );
    expect(contract.events[0]?.eventType).toBe("contract.created");
  });

  it("snapshots the frozen accepted schedule, not the live mirror (S102)", async () => {
    mockPrisma.proposal.findFirst.mockResolvedValue({
      id: "proposal-1",
      projectId: "project-1",
      status: "accepted",
      termsAndConditions: "Custom terms",
      finalPrice: 1000,
      companyName: "Canonical Builders",
      scopeOfWork: "Build the agreed scope.",
      assumptions: "Edited after send",
      exclusions: null,
      timeline: null,
      // Live mirror edited to 50/50 after send; frozen package is 30/70.
      paymentScheduleJson: [
        { label: "Deposit", amountPercent: 50 },
        { label: "Balance", amountPercent: 50 },
      ],
      deliveries: [
        {
          metadataJson: {
            verifiedSnapshot: {
              version: 1,
              proposalId: "proposal-1",
              lines: [],
              scopeOfWork: "Frozen accepted scope.",
              assumptions: null,
              termsAndConditions: "Frozen terms",
            },
            paymentTerms: {
              totalCents: 100000,
              paymentTermsNote: null,
              rows: [
                { sortOrder: 0, kind: "deposit", label: "Deposit", basis: "percent", percentBp: 3000, fixedCents: null, amountCents: 30000, dueTrigger: "on_acceptance", dueDate: null, notes: null },
                { sortOrder: 1, kind: "final", label: "Balance", basis: "remainder", percentBp: null, fixedCents: null, amountCents: 70000, dueTrigger: "on_completion", dueDate: null, notes: null },
              ],
            },
          },
        },
      ],
    });
    mockPrisma.contract.create.mockResolvedValue({
      id: "contract-1", projectId: "project-1", proposalId: "proposal-1",
      status: "pending_signature", termsText: "Custom terms", contractAmount: 1000,
      snapshotJson: {}, signerName: null, signerEmail: null, signatureDataUrl: null,
      signatureIpReported: null, signedAt: null, createdAt: new Date(),
    });
    mockPrisma.contract.findFirst.mockResolvedValue({
      id: "contract-1", projectId: "project-1", proposalId: "proposal-1",
      status: "pending_signature", termsText: "Custom terms", contractAmount: 1000,
      snapshotJson: {}, signerName: null, signerEmail: null, signatureDataUrl: null,
      signatureIpReported: null, signatureUserAgentReported: null, signedAt: null,
      createdAt: new Date(), events: [], project: { id: "project-1", orgId: "org-1" },
    });
    const service = new ContractsService();
    await service.create({ orgId: "org-1", actorUserId: "user-1", actorRole: "admin", proposalId: "proposal-1" });
    const snapshot = mockPrisma.contract.create.mock.calls[0][0].data.snapshotJson;
    // Frozen text wins over unsent live edits, frozen null included.
    expect(snapshot.scopeOfWork).toBe("Frozen accepted scope.");
    expect(snapshot.assumptions).toBeNull();
    expect(mockPrisma.contract.create.mock.calls[0][0].data.termsText).toBe("Frozen terms");
    expect(snapshot.paymentSchedule).toEqual([
      expect.objectContaining({ label: "Deposit", amountCents: 30000 }),
      expect.objectContaining({ label: "Balance", amountCents: 70000 }),
    ]);
  });

  it("normalizes a historical pending_signature row to canonical sent on read", async () => {
    mockPrisma.contract.findFirst.mockResolvedValue({
      id: "contract-1",
      projectId: "project-1",
      proposalId: "proposal-1",
      status: "pending_signature",
      termsText: "Custom terms",
      signerName: null,
      signerEmail: null,
      signatureDataUrl: null,
      signatureIpReported: null,
      signatureUserAgentReported: null,
      signedAt: null,
      createdAt: new Date(),
      events: [],
      project: { id: "project-1", orgId: "org-1" },
    });

    const service = new ContractsService();
    const contract = await service.getById("contract-1", "org-1");

    expect(contract.status).toBe("sent");
  });

  it("rejects creating a contract from a proposal that hasn't been accepted", async () => {
    mockPrisma.proposal.findFirst.mockResolvedValue({ id: "proposal-1", projectId: "project-1", status: "sent" });

    const service = new ContractsService();
    await expect(service.create({ orgId: "org-1", actorRole: "admin", proposalId: "proposal-1" })).rejects.toThrow("must be accepted");
  });

  it("rejects creating a second contract for the same proposal", async () => {
    mockPrisma.proposal.findFirst.mockResolvedValue({
      id: "proposal-1",
      projectId: "project-1",
      status: "accepted",
      finalPrice: 8500,
      contracts: [{ id: "existing-contract" }],
    });

    await expect(new ContractsService().create({ orgId: "org-1", actorRole: "admin", proposalId: "proposal-1" })).rejects.toThrow(
      "already has contract existing-contract"
    );
    expect(mockPrisma.contract.create).not.toHaveBeenCalled();
  });

  it("rejects contract mutations for roles without documents.manage", async () => {
    const service = new ContractsService();

    await expect(service.create({ orgId: "org-1", actorRole: "technician", proposalId: "proposal-1" })).rejects.toThrow(
      "manage contracts"
    );
  });

  it("signs a pending contract and stamps signedAt", async () => {
    mockPrisma.contract.findFirst
      .mockResolvedValueOnce({
        id: "contract-1",
        projectId: "project-1",
        proposalId: "proposal-1",
        status: "pending_signature",
        signerEmail: null,
        events: [],
        project: { id: "project-1", orgId: "org-1" },
      })
      .mockResolvedValueOnce({
        id: "contract-1",
        projectId: "project-1",
        proposalId: "proposal-1",
        status: "signed",
        termsText: "Custom terms",
        signerName: "Jane Doe",
        signerEmail: "jane@example.com",
        signatureDataUrl: null,
        signatureIpReported: "127.0.0.1",
        signatureUserAgentReported: null,
        signedAt: new Date(),
        createdAt: new Date(),
        events: [{ id: "event-2", eventType: "contract.signed", actorUserId: "user-1", recipientEmail: "jane@example.com", metadataJson: null, occurredAt: new Date(), createdAt: new Date() }],
        project: { id: "project-1", orgId: "org-1" },
      });
    mockPrisma.contract.updateMany.mockResolvedValue({ count: 1 });

    const service = new ContractsService();
    const contract = await service.sign("contract-1", {
      orgId: "org-1",
      actorUserId: "user-1",
      actorRole: "admin",
      signerName: "Jane Doe",
      signerEmail: "jane@example.com",
      signatureDataUrl: "data:image/png;base64,iVBORw==",
      customerPresentAttested: true,
    });

    expect(contract.status).toBe("signed");
    expect(contract.signerName).toBe("Jane Doe");
    expect(mockPrisma.contractEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          eventType: "contract.signed",
          actorUserId: "user-1",
          metadataJson: expect.objectContaining({
            source: "staff_recorded_in_person",
            customerPresentAttested: true,
            attestedByUserId: "user-1",
            signerName: "Jane Doe",
          }),
        }),
      })
    );
    expect(mockPrisma.contract.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ signatureIpReported: null, signatureUserAgentReported: null }) })
    );
  });

  it("attributes a portal signature to the customer session without a staff actor", async () => {
    mockPrisma.contract.findFirst
      .mockResolvedValueOnce({
        id: "contract-portal",
        projectId: "project-1",
        proposalId: "proposal-1",
        status: "pending_signature",
        signerEmail: null,
        events: [],
        project: { id: "project-1", orgId: "org-1" },
      })
      .mockResolvedValueOnce({
        id: "contract-portal",
        projectId: "project-1",
        proposalId: "proposal-1",
        status: "signed",
        termsText: "Terms",
        contractAmount: 1200,
        snapshotJson: { scopeOfWork: "Scope" },
        signerName: "Customer",
        signerEmail: "customer@example.com",
        signatureDataUrl: null,
        signatureIpReported: "reported-ip",
        signatureUserAgentReported: "reported-agent",
        signedAt: new Date(),
        createdAt: new Date(),
        events: [],
        project: { id: "project-1", orgId: "org-1" },
      });
    mockPrisma.contract.updateMany.mockResolvedValue({ count: 1 });

    const contract = await new ContractsService().signAsPortalCustomer("contract-portal", {
      orgId: "org-1",
      customerId: "customer-1",
      portalSessionId: "session-1",
      signerName: "Customer",
      signerEmail: "customer@example.com",
      signatureIpReported: "reported-ip",
      signatureUserAgentReported: "reported-agent",
    });

    expect(contract.status).toBe("signed");
    expect(mockPrisma.contractEvent.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        actorUserId: undefined,
        metadataJson: expect.objectContaining({ actorType: "customer_portal", customerId: "customer-1", portalSessionId: "session-1" }),
      }),
    }));
  });

  it("fails closed when a competing signer changes the contract after the read", async () => {
    mockPrisma.contract.findFirst.mockResolvedValue({
      id: "contract-1",
      projectId: "project-1",
      proposalId: "proposal-1",
      status: "pending_signature",
      signerEmail: null,
      events: [],
      project: { id: "project-1", orgId: "org-1" },
    });
    mockPrisma.contract.updateMany.mockResolvedValue({ count: 0 });

    const service = new ContractsService();
    await expect(service.sign("contract-1", { orgId: "org-1", actorRole: "admin", signerName: "Jane Doe", signatureDataUrl: "data:image/png;base64,iVBORw==", customerPresentAttested: true })).rejects.toThrow(
      "changed before it could be signed"
    );
    expect(mockPrisma.contractEvent.create).not.toHaveBeenCalled();
  });

  it("rejects signing a contract that is already signed", async () => {
    mockPrisma.contract.findFirst.mockResolvedValue({
      id: "contract-1",
      projectId: "project-1",
      status: "signed",
      events: [],
      project: { id: "project-1", orgId: "org-1" },
    });

    const service = new ContractsService();
    await expect(service.sign("contract-1", { orgId: "org-1", actorRole: "admin", signerName: "Jane Doe", signatureDataUrl: "data:image/png;base64,iVBORw==", customerPresentAttested: true })).rejects.toThrow("cannot be signed");
  });

  it("rejects voiding a signed contract", async () => {
    mockPrisma.contract.findFirst.mockResolvedValue({
      id: "contract-1",
      projectId: "project-1",
      status: "signed",
      signerEmail: "jane@example.com",
      events: [],
      project: { id: "project-1", orgId: "org-1" },
    });

    const service = new ContractsService();
    await expect(service.void("contract-1", "org-1", "user-1", "admin", "Superseded by revised agreement")).rejects.toThrow("already been signed");
  });

  it("rejects voiding an already voided contract", async () => {
    mockPrisma.contract.findFirst.mockResolvedValue({
      id: "contract-1",
      projectId: "project-1",
      status: "voided",
      signerEmail: "jane@example.com",
      events: [],
      project: { id: "project-1", orgId: "org-1" },
    });

    const service = new ContractsService();
    await expect(service.void("contract-1", "org-1", "user-1", "admin", "Superseded by revised agreement")).rejects.toThrow("already been voided");
  });

  it("fails closed when a competing void changes the contract after the read", async () => {
    mockPrisma.contract.findFirst.mockResolvedValue({
      id: "contract-1",
      projectId: "project-1",
      proposalId: "proposal-1",
      status: "pending_signature",
      signerEmail: null,
      events: [],
      project: { id: "project-1", orgId: "org-1" },
    });
    mockPrisma.contract.updateMany.mockResolvedValue({ count: 0 });

    const service = new ContractsService();
    await expect(service.void("contract-1", "org-1", "user-1", "admin", "Superseded by revised agreement")).rejects.toThrow(
      "changed before it could be voided"
    );
    expect(mockPrisma.contractEvent.create).not.toHaveBeenCalled();
  });

  it("rejects staff signing without the customer-present attestation", async () => {
    const service = new ContractsService();
    await expect(
      service.sign("contract-1", {
        orgId: "org-1",
        actorRole: "admin",
        signerName: "Jane Doe",
        signatureDataUrl: "data:image/png;base64,iVBORw==",
        customerPresentAttested: false,
      })
    ).rejects.toThrow("customer is present");
    expect(mockPrisma.contract.updateMany).not.toHaveBeenCalled();
    expect(mockPrisma.contractEvent.create).not.toHaveBeenCalled();
  });

  it("rejects staff signing without a valid drawn signature", async () => {
    const service = new ContractsService();
    await expect(
      service.sign("contract-1", {
        orgId: "org-1",
        actorRole: "admin",
        signerName: "Jane Doe",
        signatureDataUrl: "data:image/png;base64,AA==",
        customerPresentAttested: true,
      })
    ).rejects.toThrow("drawn signature is required");
    expect(mockPrisma.contract.updateMany).not.toHaveBeenCalled();
  });

  it("rejects voiding without a reason", async () => {
    const service = new ContractsService();
    await expect(service.void("contract-1", "org-1", "user-1", "admin")).rejects.toThrow("reason");
    await expect(service.void("contract-1", "org-1", "user-1", "admin", "  ")).rejects.toThrow("reason");
    expect(mockPrisma.contract.updateMany).not.toHaveBeenCalled();
    expect(mockPrisma.contractEvent.create).not.toHaveBeenCalled();
  });

  it("voids with a reason recorded in the audit event", async () => {
    mockPrisma.contract.findFirst
      .mockResolvedValueOnce({
        id: "contract-1", projectId: "project-1", proposalId: "proposal-1",
        status: "pending_signature", signerEmail: null, events: [],
        project: { id: "project-1", orgId: "org-1" },
      })
      .mockResolvedValueOnce({
        id: "contract-1", projectId: "project-1", proposalId: "proposal-1",
        status: "voided", termsText: "Terms", signerName: null, signerEmail: null,
        signatureDataUrl: null, signatureIpReported: null, signatureUserAgentReported: null,
        signedAt: null, createdAt: new Date(), events: [],
        project: { id: "project-1", orgId: "org-1" },
      });
    mockPrisma.contract.updateMany.mockResolvedValue({ count: 1 });
    const contract = await new ContractsService().void(
      "contract-1", "org-1", "user-1", "admin", "  Customer cancelled before signing  "
    );
    expect(contract.status).toBe("voided");
    expect(mockPrisma.contractEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          eventType: "contract.voided",
          metadataJson: expect.objectContaining({ voidReason: "Customer cancelled before signing" }),
        }),
      })
    );
  });
});
