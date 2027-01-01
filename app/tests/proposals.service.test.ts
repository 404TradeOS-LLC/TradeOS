const mockPrisma = {
  estimate: {
    findFirst: jest.fn(),
  },
  project: {
    findFirst: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
  },
  proposal: {
    create: jest.fn(),
    findMany: jest.fn(),
    findFirst: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
  },
  proposalDelivery: {
    create: jest.fn(),
  },
  proposalSelection: {
    create: jest.fn(),
    createMany: jest.fn(),
    findMany: jest.fn().mockResolvedValue([]),
  },
  proposalAllowance: {
    create: jest.fn(),
    createMany: jest.fn(),
    findMany: jest.fn().mockResolvedValue([]),
  },
  contract: {
    findFirst: jest.fn(),
  },
  costItem: {
    findFirst: jest.fn(),
    findMany: jest.fn(),
  },
  assembly: {
    findFirst: jest.fn(),
  },
  assemblyItem: {
    findMany: jest.fn().mockResolvedValue([]),
  },
  organization: {
    findUnique: jest.fn(),
  },
  organizationSettings: {
    findUnique: jest.fn(),
  },
  brandProfile: {
    findUnique: jest.fn(),
  },
};

const mockProposalGenerator = {
  generateProposal: jest.fn(),
  generateProjectProposal: jest.fn(),
};

const mockAthenaEventService = {
  publish: jest.fn(),
};

const mockActivityRecord = jest.fn().mockResolvedValue(undefined);

const proposalUpdatedAt = new Date("2026-11-13T12:00:00.000Z");

// Beta item #7: staff acceptance requires a drawn signature. The fixture
// is the same minimal real PNG the portal acceptance tests use — 8 PNG
// magic bytes, so it passes the shared `isValidSignatureDataUrl` rule.
const STAFF_SIGNATURE_DATA_URL = "data:image/png;base64,iVBORw0KGgo=";
const STAFF_ACCEPT_INPUT = { signerName: "Jamie Carter", signatureDataUrl: STAFF_SIGNATURE_DATA_URL };

function proposalRow(status: string) {
  return {
    id: "proposal-1",
    projectId: "project-1",
    estimateId: "estimate-1",
    idempotencyKey: "9a8b7c6d-5e4f-4321-8abc-0123456789ab",
    status,
    companyName: null,
    showLineItemDetail: false,
    scopeOfWork: null,
    assumptions: null,
    exclusions: null,
    timeline: null,
    priceLow: null,
    priceHigh: null,
    finalPrice: null,
    paymentScheduleJson: null,
    pdfUrl: null,
    termsAndConditions: null,
    sentAt: new Date(),
    viewedAt: null,
    respondedAt: null,
    createdAt: new Date(),
    updatedAt: proposalUpdatedAt,
    deliveries: [],
    project: { orgId: "org-1", customer: { id: "customer-1", email: "customer@example.com" } },
  };
}

jest.mock("../db/client", () => ({ prisma: mockPrisma }));
jest.mock("../modules/proposal-generator/service", () => ({
  ProposalGeneratorService: jest.fn().mockImplementation(() => mockProposalGenerator),
}));
jest.mock("../modules/intelligence/service", () => ({
  ActivityTimelineService: jest.fn().mockImplementation(() => ({
    record: mockActivityRecord,
  })),
}));
jest.mock("../modules/athena-events/service", () => ({
  getDefaultAthenaEventService: jest.fn(() => mockAthenaEventService),
}));
const mockEnqueueDocumentEmail = jest.fn(async () => ({ id: "outbox-1", dedupeKey: "proposal-sent-test" }));
jest.mock("../modules/email/documentDelivery", () => ({
  assertDocumentEmailConfigured: jest.fn(),
  capDocumentEmailLines: (lines: unknown[]) => ({ lines, omittedLineCount: 0 }),
  DocumentEmailNotConfiguredError: class DocumentEmailNotConfiguredError extends Error {},
  enqueueDocumentEmail: (...args: unknown[]) => mockEnqueueDocumentEmail(...(args as [])),
}));

import { ProposalsService } from "../modules/proposals/service";
import { priceReviewRevision } from "../modules/estimate-engine/priceReviewRevision";
import * as requestSession from "../db/requestSession";

describe("ProposalsService", () => {
  afterEach(() => jest.restoreAllMocks());

  beforeEach(() => {
    jest.clearAllMocks();
    mockAthenaEventService.publish.mockResolvedValue({
      event: {},
      deliveriesCreated: 0,
      deduplicated: false,
    });
    // Beta item #11: no brand configured anywhere by default, so the
    // company default falls through to the organization record name (or
    // the caller-supplied fallback). Tests opt into a configured name
    // explicitly.
    mockPrisma.organization.findUnique.mockResolvedValue(null);
    mockPrisma.organizationSettings.findUnique.mockResolvedValue(null);
    mockPrisma.brandProfile.findUnique.mockResolvedValue(null);
  });

  it("rejects proposal creation from a draft estimate", async () => {
    mockPrisma.estimate.findFirst.mockResolvedValue({ id: "estimate-1", projectId: "project-1", orgId: "org-1", status: "draft", totalPrice: 0 });

    const service = new ProposalsService();
    await expect(service.create({ orgId: "org-1", estimateId: "estimate-1" })).rejects.toMatchObject({ statusCode: 409, details: { code: "estimate_not_finalized" } });
    expect(mockPrisma.proposal.create).not.toHaveBeenCalled();
  });

  it("rejects reusing an idempotency key with different details, with the stable key-reuse code", async () => {
    const input = { orgId: "org-1", estimateId: "estimate-1", finalPrice: 7125.37 };
    mockPrisma.estimate.findFirst.mockResolvedValue({
      id: "estimate-1", projectId: "project-1", orgId: "org-1", status: "ready", totalPrice: 7125.37,
    });
    // Same key, different request hash: the stored attempt is a different
    // create, so this is key reuse — not a replay and not a fresh create.
    mockPrisma.proposal.findFirst.mockResolvedValue({
      ...proposalRow("draft"),
      idempotencyKey: "9a8b7c6d-5e4f-4321-8abc-0123456789ab",
      idempotencyHash: "0".repeat(64),
    });

    const service = new ProposalsService();
    await expect(
      service.createWithIdempotency(input, "9a8b7c6d-5e4f-4321-8abc-0123456789ab"),
    ).rejects.toMatchObject({ statusCode: 409, details: { code: "idempotency_key_reused" } });
    expect(mockPrisma.proposal.create).not.toHaveBeenCalled();
  });

  it("persists a finalized estimate total as the proposal final price", async () => {
    mockPrisma.estimate.findFirst.mockResolvedValue({
      id: "estimate-1",
      projectId: "project-1",
      orgId: "org-1",
      status: "ready",
      totalPrice: 7125.37,
    });
    mockPrisma.proposal.create.mockResolvedValue({
      id: "proposal-1",
      projectId: "project-1",
      estimateId: "estimate-1",
      status: "draft",
      priceLow: null,
      priceHigh: null,
      finalPrice: 7125.37,
      deliveries: [],
    });

    const service = new ProposalsService();
    await service.create({ orgId: "org-1", estimateId: "estimate-1" });

    expect(mockPrisma.proposal.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          projectId: "project-1",
          estimateId: "estimate-1",
          priceLow: undefined,
          priceHigh: undefined,
          finalPrice: 7125.37,
        }),
      })
    );
  });

  it("preserves explicit estimate-backed ranges without creating a contradictory final price", async () => {
    mockPrisma.estimate.findFirst.mockResolvedValue({
      id: "estimate-1",
      projectId: "project-1",
      orgId: "org-1",
      status: "ready",
      totalPrice: 12000,
    });
    mockPrisma.proposal.create.mockResolvedValue({ id: "proposal-1", projectId: "project-1", estimateId: "estimate-1", status: "draft", deliveries: [] });

    const service = new ProposalsService();
    await service.create({ orgId: "org-1", estimateId: "estimate-1", priceLow: 10000, priceHigh: 15000 });

    expect(mockPrisma.proposal.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ priceLow: 10000, priceHigh: 15000, finalPrice: null }),
      })
    );
  });

  it("inherits the project scope on estimate-backed create when no scope is supplied", async () => {
    mockPrisma.estimate.findFirst.mockResolvedValue({
      id: "estimate-1", projectId: "project-1", orgId: "org-1", status: "ready", totalPrice: 970,
      project: { simpleScope: "Demo and cleanout, cabinets stay." },
    });
    mockPrisma.proposal.create.mockResolvedValue({ id: "proposal-1", projectId: "project-1", estimateId: "estimate-1", status: "draft", deliveries: [] });

    await new ProposalsService().create({ orgId: "org-1", estimateId: "estimate-1" });

    expect(mockPrisma.proposal.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ scopeOfWork: "Demo and cleanout, cabinets stay." }),
      })
    );
  });

  it("keeps caller-supplied scope on estimate-backed create instead of inheriting", async () => {
    mockPrisma.estimate.findFirst.mockResolvedValue({
      id: "estimate-1", projectId: "project-1", orgId: "org-1", status: "ready", totalPrice: 970,
    });
    mockPrisma.proposal.create.mockResolvedValue({ id: "proposal-1", projectId: "project-1", estimateId: "estimate-1", status: "draft", deliveries: [] });

    await new ProposalsService().create({ orgId: "org-1", estimateId: "estimate-1", scopeOfWork: "Edited scope." });

    expect(mockPrisma.proposal.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ scopeOfWork: "Edited scope." }) })
    );
  });

  it("returns the original proposal for a repeated key and unchanged payload", async () => {
    const input = { orgId: "org-1", estimateId: "estimate-1", finalPrice: 7125.37 };
    mockPrisma.estimate.findFirst.mockResolvedValue({
      id: "estimate-1", projectId: "project-1", orgId: "org-1", status: "ready", totalPrice: 7125.37,
    });
    mockPrisma.proposal.findFirst.mockResolvedValueOnce(null).mockImplementationOnce(async () => ({
      ...proposalRow("draft"),
      idempotencyHash: mockPrisma.proposal.create.mock.calls[0][0].data.idempotencyHash,
    }));
    mockPrisma.proposal.create.mockResolvedValue({ ...proposalRow("draft"), id: "proposal-1" });

    const service = new ProposalsService();
    const first = await service.createWithIdempotency(input, "9a8b7c6d-5e4f-4321-8abc-0123456789ab");
    const replay = await service.createWithIdempotency(input, "9a8b7c6d-5e4f-4321-8abc-0123456789ab");

    expect(first.replayed).toBe(false);
    expect(replay).toMatchObject({ replayed: true, proposal: { id: "proposal-1" } });
    expect(mockPrisma.proposal.create).toHaveBeenCalledTimes(1);
  });

  it("records a status-check confirmation event on a fresh create with confirmedNoMatch", async () => {
    const input = { orgId: "org-1", estimateId: "estimate-1", finalPrice: 7125.37, confirmedNoMatch: true };
    mockPrisma.estimate.findFirst.mockResolvedValue({
      id: "estimate-1", projectId: "project-1", orgId: "org-1", status: "ready", totalPrice: 7125.37,
    });
    mockPrisma.proposal.findFirst.mockResolvedValue(null);
    mockPrisma.proposal.create.mockResolvedValue({ ...proposalRow("draft"), id: "proposal-1" });

    const service = new ProposalsService();
    const result = await service.createWithIdempotency(input, "9a8b7c6d-5e4f-4321-8abc-0123456789ab");

    expect(result.replayed).toBe(false);
    expect(mockActivityRecord).toHaveBeenCalledTimes(1);
    expect(mockActivityRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        orgId: "org-1",
        entityType: "project",
        entityId: "project-1",
        eventType: "proposal.status_check_confirmed",
      }),
    );
  });

  it("records a status-check confirmation event on an unkeyed create with confirmedNoMatch", async () => {
    const input = { orgId: "org-1", estimateId: "estimate-1", finalPrice: 7125.37, confirmedNoMatch: true };
    mockPrisma.estimate.findFirst.mockResolvedValue({
      id: "estimate-1", projectId: "project-1", orgId: "org-1", status: "ready", totalPrice: 7125.37,
    });
    mockPrisma.proposal.create.mockResolvedValue({ ...proposalRow("draft"), id: "proposal-1" });

    const service = new ProposalsService();
    const result = await service.create(input);

    expect(result.id).toBe("proposal-1");
    expect(mockActivityRecord).toHaveBeenCalledTimes(1);
    expect(mockActivityRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        orgId: "org-1",
        entityType: "project",
        entityId: "project-1",
        eventType: "proposal.status_check_confirmed",
      }),
    );
  });

  it("does not record a confirmation event on an unkeyed create without the flag", async () => {
    const input = { orgId: "org-1", estimateId: "estimate-1", finalPrice: 7125.37 };
    mockPrisma.estimate.findFirst.mockResolvedValue({
      id: "estimate-1", projectId: "project-1", orgId: "org-1", status: "ready", totalPrice: 7125.37,
    });
    mockPrisma.proposal.create.mockResolvedValue({ ...proposalRow("draft"), id: "proposal-1" });

    await new ProposalsService().create(input);

    expect(mockActivityRecord).not.toHaveBeenCalled();
  });

  it("does not record a second confirmation event on replay", async () => {
    const input = { orgId: "org-1", estimateId: "estimate-1", finalPrice: 7125.37, confirmedNoMatch: true };
    mockPrisma.estimate.findFirst.mockResolvedValue({
      id: "estimate-1", projectId: "project-1", orgId: "org-1", status: "ready", totalPrice: 7125.37,
    });
    mockPrisma.proposal.findFirst.mockResolvedValueOnce(null).mockImplementationOnce(async () => ({
      ...proposalRow("draft"),
      idempotencyHash: mockPrisma.proposal.create.mock.calls[0][0].data.idempotencyHash,
    }));
    mockPrisma.proposal.create.mockResolvedValue({ ...proposalRow("draft"), id: "proposal-1" });

    const service = new ProposalsService();
    await service.createWithIdempotency(input, "9a8b7c6d-5e4f-4321-8abc-0123456789ab");
    await service.createWithIdempotency(input, "9a8b7c6d-5e4f-4321-8abc-0123456789ab");

    expect(mockActivityRecord).toHaveBeenCalledTimes(1);
  });

  it("does not record a confirmation event without the flag", async () => {
    const input = { orgId: "org-1", estimateId: "estimate-1", finalPrice: 7125.37 };
    mockPrisma.estimate.findFirst.mockResolvedValue({
      id: "estimate-1", projectId: "project-1", orgId: "org-1", status: "ready", totalPrice: 7125.37,
    });
    mockPrisma.proposal.findFirst.mockResolvedValue(null);
    mockPrisma.proposal.create.mockResolvedValue({ ...proposalRow("draft"), id: "proposal-1" });

    await new ProposalsService().createWithIdempotency(input, "9a8b7c6d-5e4f-4321-8abc-0123456789ab");

    expect(mockActivityRecord).not.toHaveBeenCalled();
  });

  it("confirmedNoMatch does not change the idempotency hash", async () => {
    const base = { orgId: "org-1", estimateId: "estimate-1", finalPrice: 7125.37 };
    mockPrisma.estimate.findFirst.mockResolvedValue({
      id: "estimate-1", projectId: "project-1", orgId: "org-1", status: "ready", totalPrice: 7125.37,
    });
    mockPrisma.proposal.findFirst.mockResolvedValueOnce(null).mockImplementationOnce(async () => ({
      ...proposalRow("draft"),
      idempotencyHash: mockPrisma.proposal.create.mock.calls[0][0].data.idempotencyHash,
    }));
    mockPrisma.proposal.create.mockResolvedValue({ ...proposalRow("draft"), id: "proposal-1" });

    const service = new ProposalsService();
    const first = await service.createWithIdempotency(base, "9a8b7c6d-5e4f-4321-8abc-0123456789ab");
    const replay = await service.createWithIdempotency(
      { ...base, confirmedNoMatch: true },
      "9a8b7c6d-5e4f-4321-8abc-0123456789ab",
    );

    expect(first.replayed).toBe(false);
    expect(replay.replayed).toBe(true);
    expect(mockPrisma.proposal.create).toHaveBeenCalledTimes(1);
    expect(mockActivityRecord).not.toHaveBeenCalled();
  });

  it("an idempotency replay returns the original proposal's selections, allowances, and allowances total", async () => {
    const input = { orgId: "org-1", estimateId: "estimate-1", finalPrice: 7125.37 };
    const selection = {
      id: "selection-1", proposalId: "proposal-1", label: "PENDANTS", detail: null, status: "action_required",
      dueDate: null, sortOrder: 0, createdAt: new Date(), updatedAt: new Date(),
    };
    const allowance = {
      id: "allowance-1", proposalId: "proposal-1", description: "PENDANT LIGHTING", amount: 1200,
      sortOrder: 0, createdAt: new Date(), updatedAt: new Date(),
    };
    mockPrisma.estimate.findFirst.mockResolvedValue({
      id: "estimate-1", projectId: "project-1", orgId: "org-1", status: "ready", totalPrice: 7125.37,
    });
    mockPrisma.proposal.findFirst.mockResolvedValueOnce(null).mockImplementationOnce(async () => ({
      ...proposalRow("draft"),
      idempotencyHash: mockPrisma.proposal.create.mock.calls[0][0].data.idempotencyHash,
      selections: [selection],
      allowances: [allowance],
    }));
    mockPrisma.proposal.create.mockResolvedValue({ ...proposalRow("draft"), id: "proposal-1" });

    const service = new ProposalsService();
    const first = await service.createWithIdempotency(input, "9a8b7c6d-5e4f-4321-8abc-0123456789ab");
    const replay = await service.createWithIdempotency(input, "9a8b7c6d-5e4f-4321-8abc-0123456789ab");

    // The fresh create has no children yet, so its empty defaults stand.
    expect(first.proposal.selections).toEqual([]);
    expect(first.proposal.allowancesTotal).toBe(0);
    // The replay returns the original proposal with its children loaded.
    expect(replay.replayed).toBe(true);
    expect(replay.proposal.selections).toHaveLength(1);
    expect(replay.proposal.selections[0]).toMatchObject({ label: "PENDANTS" });
    expect(replay.proposal.allowances).toHaveLength(1);
    expect(replay.proposal.allowancesTotal).toBe(1200);
  });

  it("listByProject returns selections and allowances with the display-only total", async () => {
    const selection = {
      id: "selection-1", proposalId: "proposal-1", label: "PENDANTS", detail: null, status: "action_required",
      dueDate: null, sortOrder: 0, createdAt: new Date(), updatedAt: new Date(),
    };
    const allowance = {
      id: "allowance-1", proposalId: "proposal-1", description: "PENDANT LIGHTING", amount: 1200,
      sortOrder: 0, createdAt: new Date(), updatedAt: new Date(),
    };
    mockPrisma.proposal.findMany.mockResolvedValue([
      { ...proposalRow("draft"), selections: [selection], allowances: [allowance] },
    ]);

    const rows = await new ProposalsService().listByProject("project-1", "org-1");

    expect(rows).toHaveLength(1);
    expect(rows[0].selections).toHaveLength(1);
    expect(rows[0].selections[0]).toMatchObject({ label: "PENDANTS" });
    expect(rows[0].allowances).toHaveLength(1);
    expect(rows[0].allowancesTotal).toBe(1200);
  });

  it("rejects key reuse when the proposal payload changes", async () => {
    mockPrisma.estimate.findFirst.mockResolvedValue({
      id: "estimate-1", projectId: "project-1", orgId: "org-1", status: "ready", totalPrice: 7125.37,
    });
    mockPrisma.proposal.findFirst.mockResolvedValue({ ...proposalRow("draft"), idempotencyHash: "a".repeat(64) });

    await expect(new ProposalsService().createWithIdempotency(
      { orgId: "org-1", estimateId: "estimate-1", finalPrice: 1 },
      "9a8b7c6d-5e4f-4321-8abc-0123456789ab"
    )).rejects.toMatchObject({ statusCode: 409 });
    expect(mockPrisma.proposal.create).not.toHaveBeenCalled();
  });

  it("resolves a concurrent unique-key insert to the committed proposal", async () => {
    const input = { orgId: "org-1", estimateId: "estimate-1" };
    let requestHash = "";
    const transactionCommands = jest.fn().mockResolvedValue(undefined);
    jest.spyOn(requestSession, "getRequestDatabaseClient").mockReturnValue({
      $executeRawUnsafe: transactionCommands,
    } as never);
    mockPrisma.estimate.findFirst.mockResolvedValue({
      id: "estimate-1", projectId: "project-1", orgId: "org-1", status: "ready", totalPrice: 7125.37,
    });
    mockPrisma.proposal.findFirst.mockResolvedValueOnce(null).mockImplementationOnce(async () => ({
      ...proposalRow("draft"),
      id: "proposal-race",
      idempotencyHash: requestHash,
    }));
    mockPrisma.proposal.create.mockImplementationOnce(async (args: { data: { idempotencyHash: string } }) => {
      requestHash = args.data.idempotencyHash;
      throw { code: "P2002" };
    });

    const result = await new ProposalsService().createWithIdempotency(
      input,
      "9a8b7c6d-5e4f-4321-8abc-0123456789ab"
    );

    expect(result).toMatchObject({ replayed: true, proposal: { id: "proposal-race" } });
    expect(transactionCommands).toHaveBeenNthCalledWith(1, expect.stringMatching(/^SAVEPOINT "proposal_create_/));
    expect(transactionCommands).toHaveBeenNthCalledWith(2, expect.stringMatching(/^ROLLBACK TO SAVEPOINT "proposal_create_/));
    expect(transactionCommands).toHaveBeenNthCalledWith(3, expect.stringMatching(/^RELEASE SAVEPOINT "proposal_create_/));
    expect(mockPrisma.project.update).not.toHaveBeenCalled();
  });

  it("rejects inverted/non-finite proposal money at the service layer, including merged update ranges (Lane B)", async () => {
    // Create with priceLow > priceHigh never reaches the insert.
    await expect(
      new ProposalsService().create({ orgId: "org-1", estimateId: "estimate-1", priceLow: 900, priceHigh: 800 }),
    ).rejects.toMatchObject({ statusCode: 400 });
    await expect(
      new ProposalsService().create({ orgId: "org-1", estimateId: "estimate-1", finalPrice: Number.POSITIVE_INFINITY }),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(mockPrisma.proposal.create).not.toHaveBeenCalled();

    // Partial update: raising only priceLow above the stored priceHigh
    // is inverted once merged, even though the payload alone is not.
    mockPrisma.proposal.findFirst.mockResolvedValue({ ...proposalRow("draft"), priceLow: 700, priceHigh: 800 });
    await expect(
      new ProposalsService().update("proposal-1", { priceLow: 900 }, "org-1"),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(mockPrisma.proposal.updateMany).not.toHaveBeenCalled();
  });

  it("rejects edits to an accepted proposal", async () => {
    mockPrisma.proposal.findFirst.mockResolvedValue(proposalRow("accepted"));
    mockPrisma.proposal.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      new ProposalsService().update("proposal-1", { finalPrice: 7200 }, "org-1")
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(mockPrisma.proposal.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ status: { not: "accepted" }, contracts: { none: {} } }),
      })
    );
    expect(mockPrisma.proposal.update).not.toHaveBeenCalled();
  });

  it("refuses a stale-editor update with the revision-conflict code", async () => {
    mockPrisma.proposal.findFirst.mockResolvedValue(proposalRow("draft"));

    await expect(
      new ProposalsService().update(
        "proposal-1",
        { finalPrice: 7200, expectedUpdatedAt: "2026-11-13T11:00:00.000Z" },
        "org-1",
      )
    ).rejects.toMatchObject({ statusCode: 409, details: { code: "proposal_revision_conflict" } });
    expect(mockPrisma.proposal.updateMany).not.toHaveBeenCalled();
  });

  it("refuses lifecycle transitions presenting a stale revision (#1728)", async () => {
    const stale = "2026-11-13T11:00:00.000Z";
    mockPrisma.proposal.findFirst.mockResolvedValue(proposalRow("sent"));
    await expect(
      new ProposalsService().reject("proposal-1", "org-1", "owner-1", stale),
    ).rejects.toMatchObject({ statusCode: 409, details: { code: "proposal_revision_conflict" } });

    mockPrisma.proposal.findFirst.mockResolvedValue(proposalRow("draft"));
    await expect(
      new ProposalsService().send("proposal-1", "org-1", "owner-1", stale),
    ).rejects.toMatchObject({ statusCode: 409, details: { code: "proposal_revision_conflict" } });

    mockPrisma.proposal.findFirst.mockResolvedValue(proposalRow("sent"));
    await expect(
      new ProposalsService().resend("proposal-1", "org-1", "owner-1", stale),
    ).rejects.toMatchObject({ statusCode: 409, details: { code: "proposal_revision_conflict" } });

    expect(mockPrisma.proposal.updateMany).not.toHaveBeenCalled();
  });

  it("predicates the update on the expected revision when it matches", async () => {
    mockPrisma.proposal.findFirst.mockResolvedValue(proposalRow("draft"));
    mockPrisma.proposal.updateMany.mockResolvedValue({ count: 1 });

    await new ProposalsService().update(
      "proposal-1",
      { finalPrice: 7200, expectedUpdatedAt: proposalUpdatedAt.toISOString() },
      "org-1",
    );

    expect(mockPrisma.proposal.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ updatedAt: proposalUpdatedAt }),
      })
    );
  });

  it("sends a draft proposal and stamps sentAt", async () => {
    mockPrisma.proposal.findFirst
      .mockResolvedValueOnce({
        id: "proposal-1",
        projectId: "project-1",
        status: "draft",
        updatedAt: new Date("2026-11-13T12:00:00.000Z"),
        paymentScheduleJson: [
          { label: "Deposit", amountPercent: 50 },
          { label: "Final", amountPercent: 50 },
        ],
        deliveries: [],
        project: { orgId: "org-1", customer: { email: "customer@example.com" } },
      })
      .mockResolvedValueOnce({
        id: "proposal-1",
        projectId: "project-1",
        estimateId: "estimate-1",
        status: "sent",
        companyName: null,
        showLineItemDetail: false,
        scopeOfWork: null,
        assumptions: null,
        exclusions: null,
        timeline: null,
        priceLow: null,
        priceHigh: null,
        finalPrice: null,
        paymentScheduleJson: [{ label: "Deposit", amountPercent: 50 }, { label: "Final", amountPercent: 50 }],
        pdfUrl: null,
        termsAndConditions: null,
        sentAt: new Date(),
        viewedAt: null,
        respondedAt: null,
        createdAt: new Date(),
        deliveries: [
          {
            id: "delivery-1",
            proposalId: "proposal-1",
            eventType: "proposal.sent",
            deliveryChannel: "app",
            recipientEmail: "customer@example.com",
            actorUserId: "owner-1",
            metadataJson: { previousStatus: "draft", newStatus: "sent" },
            occurredAt: new Date(),
            createdAt: new Date(),
          },
        ],
        project: { orgId: "org-1", customer: { email: "customer@example.com" } },
      });
    mockPrisma.proposal.update.mockResolvedValue({
      id: "proposal-1",
      projectId: "project-1",
      estimateId: "estimate-1",
      status: "sent",
      companyName: null,
      showLineItemDetail: false,
      termsAndConditions: null,
      sentAt: new Date(),
      viewedAt: null,
      respondedAt: null,
      createdAt: new Date(),
      deliveries: [],
    });

    mockPrisma.proposal.updateMany.mockResolvedValue({ count: 1 });
    const service = new ProposalsService();
    const proposal = await service.send("proposal-1", "org-1", "owner-1");

    expect(proposal.status).toBe("sent");
    expect(proposal.sentAt).not.toBeNull();
    expect(proposal.deliveries[0]?.eventType).toBe("proposal.sent");
    expect(mockPrisma.proposal.updateMany).toHaveBeenCalledWith({
      where: { id: "proposal-1", status: "draft", project: { orgId: "org-1" }, updatedAt: proposalUpdatedAt },
      data: { status: "sent", sentAt: expect.any(Date) },
    });
    expect(mockPrisma.proposal.update).not.toHaveBeenCalled();
    expect(mockEnqueueDocumentEmail).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "proposal_sent", orgId: "org-1", to: "customer@example.com" }),
    );
    expect(mockPrisma.proposalDelivery.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          eventType: "proposal.sent",
          deliveryChannel: "email",
          metadataJson: expect.objectContaining({ emailOutboxId: "outbox-1" }),
        }),
      }),
    );
    expect(mockPrisma.project.updateMany).toHaveBeenCalledWith({
      where: { id: "project-1", orgId: "org-1", status: { in: expect.arrayContaining(["lead", "estimating", "on_hold"]) } },
      data: { status: "estimating" },
    });
  });

  it("rejects a Send that loses a draft transition without publishing or changing the project", async () => {
    mockPrisma.proposal.findFirst.mockResolvedValueOnce({
      ...proposalRow("draft"),
      paymentScheduleJson: null,
    });
    mockPrisma.proposal.updateMany.mockResolvedValueOnce({ count: 0 });

    await expect(new ProposalsService().send("proposal-1", "org-1", "owner-1"))
      .rejects.toMatchObject({ statusCode: 409 });
    expect(mockPrisma.proposal.updateMany).toHaveBeenCalledWith({
      where: { id: "proposal-1", status: "draft", project: { orgId: "org-1" }, updatedAt: proposalUpdatedAt },
      data: { status: "sent", sentAt: expect.any(Date) },
    });
    expect(mockPrisma.proposalDelivery.create).not.toHaveBeenCalled();
    expect(mockPrisma.project.update).not.toHaveBeenCalled();
    expect(mockAthenaEventService.publish).not.toHaveBeenCalled();
  });

  it("guards offline acceptance against draft terms changed since validation", async () => {
    mockPrisma.proposal.findFirst.mockResolvedValueOnce({
      ...proposalRow("draft"),
      finalPrice: 1500,
      scopeOfWork: "Install a sign",
    });
    // The unified send gate runs before the conditional transition: the
    // estimate total must agree with the proposal price or the gate
    // refuses first. An empty, price-matching estimate passes it.
    mockPrisma.estimate.findFirst.mockResolvedValue({
      id: "estimate-1", orgId: "org-1", projectId: "project-1",
      pricingBasis: "catalog", statedTotal: null, totalPrice: 1500, lineItems: [],
    });
    mockPrisma.proposal.updateMany.mockResolvedValueOnce({ count: 0 });

    await expect(new ProposalsService().acceptOffline("proposal-1", {
      channel: "phone",
      note: "Customer reviewed and approved written terms by phone.",
    }, "org-1", "owner-1")).rejects.toMatchObject({ statusCode: 409 });
    expect(mockPrisma.proposal.updateMany).toHaveBeenCalledWith({
      where: { id: "proposal-1", status: "draft", project: { orgId: "org-1" }, updatedAt: proposalUpdatedAt },
      data: { status: "accepted", respondedAt: expect.any(Date) },
    });
    expect(mockPrisma.proposalDelivery.create).not.toHaveBeenCalled();
    expect(mockPrisma.project.update).not.toHaveBeenCalled();
  });

  it("sends relational terms whose legacy mirror rounds a row to 0% (S102)", async () => {
    // $1 booking fee + remainder on $50,000: valid relational terms whose
    // rounded legacy mirror is 0%/100%. The mirror must not veto the send.
    const mirror = [
      { label: "Booking fee", amountPercent: 0 },
      { label: "Balance", amountPercent: 100 },
    ];
    const draft = {
      ...proposalRow("draft"),
      finalPrice: 50000,
      scopeOfWork: "Build the addition",
      paymentScheduleJson: mirror,
    };
    const scope = {
      id: "proposal-1",
      projectId: "project-1",
      status: "draft",
      finalPrice: "50000.00",
      paymentScheduleJson: mirror,
      project: { orgId: "org-1" },
      contracts: [],
    };
    const relationalTerms = {
      id: "terms-1",
      orgId: "org-1",
      proposalId: "proposal-1",
      totalCents: 5000000n,
      paymentTermsNote: null,
      rows: [
        {
          kind: "deposit", label: "Booking fee", basis: "fixed", percentBp: null,
          fixedCents: 100n, dueTrigger: "on_acceptance", dueDate: null, notes: null,
        },
        {
          kind: "final", label: "Balance", basis: "remainder", percentBp: null,
          fixedCents: null, dueTrigger: "on_completion", dueDate: null, notes: null,
        },
      ],
    };
    const prismaAny = mockPrisma as unknown as Record<string, unknown>;
    prismaAny.proposalPaymentTerms = { findUnique: jest.fn().mockResolvedValue(relationalTerms) };
    prismaAny.billingPlan = { findFirst: jest.fn().mockResolvedValue(null) };
    prismaAny.billingMilestone = { findFirst: jest.fn().mockResolvedValue(null) };
    try {
      mockPrisma.estimate.findFirst.mockResolvedValue({
        id: "estimate-1", orgId: "org-1", projectId: "project-1",
        pricingBasis: "catalog", statedTotal: null, totalPrice: 50000, lineItems: [],
      });
      mockPrisma.proposal.findFirst
        .mockResolvedValueOnce(draft)
        .mockResolvedValueOnce(scope)
        .mockResolvedValueOnce({ ...draft, status: "sent", sentAt: new Date() })
        .mockResolvedValueOnce(scope);
      mockPrisma.proposal.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.proposalDelivery.create.mockResolvedValue({ id: "delivery-1" });
      mockPrisma.project.update.mockResolvedValue({});

      const proposal = await new ProposalsService().send("proposal-1", "org-1", "owner-1");

      expect(proposal.status).toBe("sent");
      expect(mockPrisma.proposalDelivery.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            metadataJson: expect.objectContaining({
              paymentTerms: expect.objectContaining({
                totalCents: 5000000,
                legacy: false,
                rows: [
                  expect.objectContaining({ label: "Booking fee", amountCents: 100 }),
                  expect.objectContaining({ label: "Balance", amountCents: 4999900 }),
                ],
              }),
            }),
          }),
        }),
      );
    } finally {
      delete prismaAny.proposalPaymentTerms;
      delete prismaAny.billingPlan;
      delete prismaAny.billingMilestone;
    }
  });

  it("rejects sending a proposal that has already been sent", async () => {
    mockPrisma.proposal.findFirst.mockResolvedValue({ id: "proposal-1", status: "sent" });

    const service = new ProposalsService();
    await expect(service.send("proposal-1", "org-1")).rejects.toThrow("already been sent");
  });

  it("rejects sending a proposal with no customer linked", async () => {
    mockPrisma.proposal.findFirst.mockResolvedValue({
      ...proposalRow("draft"),
      project: { orgId: "org-1", customer: null },
    });

    const service = new ProposalsService();
    await expect(service.send("proposal-1", "org-1", "owner-1")).rejects.toMatchObject({ statusCode: 409 });
    await expect(service.send("proposal-1", "org-1", "owner-1")).rejects.toThrow("Link a customer");
    expect(mockPrisma.proposal.updateMany).not.toHaveBeenCalled();
    expect(mockPrisma.proposalDelivery.create).not.toHaveBeenCalled();
    expect(mockPrisma.project.update).not.toHaveBeenCalled();
    expect(mockAthenaEventService.publish).not.toHaveBeenCalled();
  });

  it("rejects sending a proposal whose customer has no email address", async () => {
    mockPrisma.proposal.findFirst
      .mockResolvedValueOnce({
        ...proposalRow("draft"),
        project: { orgId: "org-1", customer: { id: "customer-1", email: null } },
      })
      .mockResolvedValueOnce({
        ...proposalRow("draft"),
        project: { orgId: "org-1", customer: { id: "customer-1", email: "   " } },
      });

    const service = new ProposalsService();
    await expect(service.send("proposal-1", "org-1", "owner-1")).rejects.toMatchObject({ statusCode: 409 });
    await expect(service.send("proposal-1", "org-1", "owner-1")).rejects.toThrow("Link a customer");
    expect(mockPrisma.proposal.updateMany).not.toHaveBeenCalled();
    expect(mockPrisma.proposalDelivery.create).not.toHaveBeenCalled();
    expect(mockPrisma.project.update).not.toHaveBeenCalled();
    expect(mockAthenaEventService.publish).not.toHaveBeenCalled();
  });

  it("rejects resending a proposal with no customer linked", async () => {
    mockPrisma.proposal.findFirst.mockResolvedValue({
      ...proposalRow("sent"),
      project: { orgId: "org-1", customer: null },
    });

    await expect(new ProposalsService().resend("proposal-1", "org-1", "owner-1")).rejects.toMatchObject({ statusCode: 409 });
    expect(mockPrisma.proposal.update).not.toHaveBeenCalled();
    expect(mockPrisma.proposalDelivery.create).not.toHaveBeenCalled();
    expect(mockPrisma.project.update).not.toHaveBeenCalled();
  });

  it("accepts a sent proposal", async () => {
    mockPrisma.proposal.findFirst
      .mockResolvedValueOnce({
        id: "proposal-1",
        projectId: "project-1",
        status: "sent",
        deliveries: [],
        project: { orgId: "org-1", customer: { email: "customer@example.com" } },
      })
      .mockResolvedValueOnce({
        id: "proposal-1",
        projectId: "project-1",
        estimateId: "estimate-1",
        status: "accepted",
        companyName: null,
        showLineItemDetail: false,
        scopeOfWork: null,
        assumptions: null,
        exclusions: null,
        timeline: null,
        priceLow: null,
        priceHigh: null,
        finalPrice: null,
        paymentScheduleJson: null,
        pdfUrl: null,
        termsAndConditions: null,
        sentAt: new Date(),
        viewedAt: null,
        respondedAt: new Date(),
        signerName: "Jamie Carter",
        signerEmail: "customer@example.com",
        signatureDataUrl: STAFF_SIGNATURE_DATA_URL,
        signedAt: new Date(),
        createdAt: new Date(),
        deliveries: [],
        project: { orgId: "org-1", customer: { email: "customer@example.com" } },
      });
    mockPrisma.proposal.updateMany.mockResolvedValue({ count: 1 });

    const service = new ProposalsService();
    const proposal = await service.accept("proposal-1", "org-1", "owner-1", STAFF_ACCEPT_INPUT);

    expect(proposal.status).toBe("accepted");
    expect(proposal.signerName).toBe("Jamie Carter");
    expect(proposal.signerEmail).toBe("customer@example.com");
    expect(proposal.signatureDataUrl).toBe(STAFF_SIGNATURE_DATA_URL);
    expect(proposal.signedAt).toBeInstanceOf(Date);
    expect(mockPrisma.proposal.updateMany).toHaveBeenCalledWith({
      where: { id: "proposal-1", status: "sent", project: { orgId: "org-1" } },
      data: expect.objectContaining({
        status: "accepted",
        respondedAt: expect.any(Date),
        signerName: "Jamie Carter",
        signerEmail: "customer@example.com",
        signatureDataUrl: STAFF_SIGNATURE_DATA_URL,
        signedAt: expect.any(Date),
      }),
    });
    expect(mockPrisma.proposalDelivery.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          eventType: "proposal.accepted",
          metadataJson: {
            previousStatus: "sent",
            newStatus: "accepted",
            signerName: "Jamie Carter",
            source: "staff_recorded", paymentTerms: null,
          },
        }),
      })
    );
    expect(mockPrisma.project.update).toHaveBeenCalledWith({ where: { id: "project-1" }, data: { status: "awarded" } });
  });

  it("rejects staff acceptance without a signer name or a drawn signature", async () => {
    const service = new ProposalsService();
    for (const input of [
      undefined,
      { signerName: "", signatureDataUrl: STAFF_SIGNATURE_DATA_URL },
      { signerName: "   ", signatureDataUrl: STAFF_SIGNATURE_DATA_URL },
      { signerName: "Jamie Carter", signatureDataUrl: "" },
      // A typed name alone is not attributable.
      { signerName: "Jamie Carter", signatureDataUrl: "Jamie Carter" },
      // One zero byte: decodes, but is not an image.
      { signerName: "Jamie Carter", signatureDataUrl: "data:image/png;base64,AA==" },
      // Base64-encoded prose: decodes, but has no PNG magic bytes.
      { signerName: "Jamie Carter", signatureDataUrl: "data:image/png;base64,aGVsbG8gd29ybGQ=" },
      // PNG bytes declared as JPEG: the magic bytes must match the type.
      { signerName: "Jamie Carter", signatureDataUrl: "data:image/jpeg;base64,iVBORw0KGgo=" },
    ]) {
      // The service validates the signer record before loading the row,
      // so no findFirst stub is needed for these rejections.
      await expect(service.accept("proposal-1", "org-1", "owner-1", input as never)).rejects.toMatchObject({ statusCode: 400 });
    }
    expect(mockPrisma.proposal.updateMany).not.toHaveBeenCalled();
    expect(mockPrisma.proposalDelivery.create).not.toHaveBeenCalled();
    expect(mockPrisma.project.update).not.toHaveBeenCalled();
  });

  it("marks a sent proposal viewed with an organization-scoped conditional transition", async () => {
    mockPrisma.proposal.findFirst
      .mockResolvedValueOnce(proposalRow("sent"))
      .mockResolvedValueOnce(proposalRow("viewed"));
    mockPrisma.proposal.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.proposalDelivery.create.mockResolvedValue({});

    const service = new ProposalsService();
    const proposal = await service.markViewed("proposal-1", "org-1", "owner-1");

    expect(proposal.status).toBe("viewed");
    expect(mockPrisma.proposal.updateMany).toHaveBeenCalledWith({
      where: { id: "proposal-1", status: "sent", project: { orgId: "org-1" } },
      data: expect.objectContaining({ status: "viewed", viewedAt: expect.any(Date) }),
    });
    expect(mockPrisma.proposalDelivery.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ eventType: "proposal.viewed", actorUserId: "owner-1" }),
      })
    );
  });

  it("uses the observed status as the compare-and-swap value for acceptance", async () => {
    mockPrisma.proposal.findFirst
      .mockResolvedValueOnce(proposalRow("viewed"))
      .mockResolvedValueOnce(proposalRow("accepted"));
    mockPrisma.proposal.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.proposalDelivery.create.mockResolvedValue({});

    const service = new ProposalsService();
    await service.accept("proposal-1", "org-1", "owner-1", STAFF_ACCEPT_INPUT);

    expect(mockPrisma.proposal.updateMany).toHaveBeenCalledWith({
      where: { id: "proposal-1", status: "viewed", updatedAt: proposalUpdatedAt, project: { orgId: "org-1" } },
      data: expect.objectContaining({
        status: "accepted",
        respondedAt: expect.any(Date),
        signerName: "Jamie Carter",
        signatureDataUrl: STAFF_SIGNATURE_DATA_URL,
        signedAt: expect.any(Date),
      }),
    });
    expect(mockPrisma.proposalDelivery.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          eventType: "proposal.accepted",
          metadataJson: { previousStatus: "viewed", newStatus: "accepted", signerName: "Jamie Carter", source: "staff_recorded", paymentTerms: null },
        }),
      })
    );
  });

  it("records an in-person draft acceptance with audit metadata without falsely sending", async () => {
    const draft = { ...proposalRow("draft"), sentAt: null, finalPrice: 1500, scopeOfWork: "Install a sign" };
    const accepted = { ...proposalRow("accepted"), sentAt: null, finalPrice: 1500, scopeOfWork: "Install a sign" };
    mockPrisma.proposal.findFirst.mockResolvedValueOnce(draft).mockResolvedValueOnce(accepted);
    // The unified send gate runs before the status flip: the estimate
    // total must agree with the proposal price or the gate refuses first.
    mockPrisma.estimate.findFirst.mockResolvedValue({
      id: "estimate-1", orgId: "org-1", projectId: "project-1",
      pricingBasis: "catalog", statedTotal: null, totalPrice: 1500, lineItems: [],
    });
    mockPrisma.proposal.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.proposalDelivery.create.mockResolvedValue({});

    const result = await new ProposalsService().acceptOffline("proposal-1", {
      channel: "in_person", note: "Customer reviewed the written estimate and approved on site.",
    }, "org-1", "owner-1");

    expect(result.status).toBe("accepted");
    expect(result.sentAt).toBeNull();
    expect(mockPrisma.proposal.updateMany).toHaveBeenCalledWith({
      where: { id: "proposal-1", status: "draft", project: { orgId: "org-1" }, updatedAt: proposalUpdatedAt },
      data: { status: "accepted", respondedAt: expect.any(Date) },
    });
    expect(mockPrisma.proposalDelivery.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        eventType: "proposal.accepted",
        actorUserId: "owner-1",
        recipientEmail: null,
        // The gated transition freezes the verified snapshot in the
        // delivery event alongside the acceptance audit fields.
        metadataJson: expect.objectContaining({
          previousStatus: "draft", newStatus: "accepted",
          acceptanceChannel: "in_person",
          acceptanceNote: "Customer reviewed the written estimate and approved on site.",
          source: "staff_recorded_offline",
          verifiedSnapshot: expect.objectContaining({ total: 1500 }),
        }),
      }),
    });
    expect(mockPrisma.project.update).toHaveBeenCalledWith({ where: { id: "project-1" }, data: { status: "awarded" } });
    expect(mockAthenaEventService.publish).not.toHaveBeenCalledWith(expect.objectContaining({ type: "ProposalSent" }));
  });

  it("rejects offline acceptance of sent, viewed, or accepted proposals", async () => {
    const service = new ProposalsService();
    for (const status of ["sent", "viewed", "accepted", "declined"]) {
      mockPrisma.proposal.findFirst.mockResolvedValueOnce({ ...proposalRow(status), finalPrice: 1500, scopeOfWork: "Install a sign" });
      await expect(service.acceptOffline("proposal-1", { channel: "phone", note: "Customer approved the proposal by phone." }, "org-1", "owner-1"))
        .rejects.toMatchObject({ statusCode: 409 });
    }
    expect(mockPrisma.proposal.updateMany).not.toHaveBeenCalled();
  });

  it("requires a finalized price and approved written scope for offline acceptance", async () => {
    const service = new ProposalsService();
    for (const patch of [{ finalPrice: null, scopeOfWork: "Sign install" }, { finalPrice: 0, scopeOfWork: "Sign install" }, { finalPrice: 1500, scopeOfWork: "  " }]) {
      mockPrisma.proposal.findFirst.mockResolvedValueOnce({ ...proposalRow("draft"), ...patch });
      await expect(service.acceptOffline("proposal-1", { channel: "in_person", note: "Customer approved these terms in person." }, "org-1", "owner-1")).rejects.toMatchObject({ statusCode: 409 });
    }
    expect(mockPrisma.proposal.updateMany).not.toHaveBeenCalled();
  });

  it("rejects offline acceptance when the payment schedule does not total 100%", async () => {
    mockPrisma.proposal.findFirst.mockResolvedValueOnce({
      ...proposalRow("draft"),
      finalPrice: 1500,
      scopeOfWork: "Install a sign",
      paymentScheduleJson: [{ label: "Deposit", amountPercent: 50 }],
    });
    await expect(new ProposalsService().acceptOffline("proposal-1", {
      channel: "phone", note: "Customer approved the signed amount over the phone.",
    }, "org-1", "owner-1")).rejects.toMatchObject({ statusCode: 400 });
    expect(mockPrisma.proposal.updateMany).not.toHaveBeenCalled();
    expect(mockPrisma.proposalDelivery.create).not.toHaveBeenCalled();
    expect(mockPrisma.project.update).not.toHaveBeenCalled();
  });

  it("fails closed on a concurrent draft acceptance without recording duplicate activity", async () => {
    mockPrisma.proposal.findFirst.mockResolvedValueOnce({ ...proposalRow("draft"), finalPrice: 1500, scopeOfWork: "Install sign" });
    mockPrisma.proposal.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(new ProposalsService().acceptOffline("proposal-1", {
      channel: "phone", note: "Customer approved the signed amount over the phone.",
    }, "org-1", "owner-1")).rejects.toMatchObject({ statusCode: 409 });
    expect(mockPrisma.proposalDelivery.create).not.toHaveBeenCalled();
    expect(mockPrisma.project.update).not.toHaveBeenCalled();
  });

  it("rejects accepting a proposal still in draft", async () => {
    mockPrisma.proposal.findFirst.mockResolvedValue({ id: "proposal-1", status: "draft" });

    const service = new ProposalsService();
    await expect(service.accept("proposal-1", "org-1", undefined, STAFF_ACCEPT_INPUT)).rejects.toThrow("cannot be accepted");
  });

  it("persists a canonical declined status and emits a canonical decline event", async () => {
    mockPrisma.proposal.findFirst
      .mockResolvedValueOnce(proposalRow("sent"))
      .mockResolvedValueOnce(proposalRow("declined"));
    mockPrisma.proposal.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.proposalDelivery.create.mockResolvedValue({});

    const service = new ProposalsService();
    const proposal = await service.reject("proposal-1", "org-1", "owner-1");

    expect(proposal.status).toBe("declined");
    expect(mockPrisma.proposal.updateMany).toHaveBeenCalledWith({
      where: { id: "proposal-1", status: "sent", updatedAt: proposalUpdatedAt, project: { orgId: "org-1" } },
      data: expect.objectContaining({ status: "declined", respondedAt: expect.any(Date) }),
    });
    expect(mockPrisma.proposalDelivery.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          eventType: "proposal.declined",
          metadataJson: { previousStatus: "sent", newStatus: "declined" },
        }),
      })
    );
  });

  it("keeps historical rejected rows terminal while returning canonical declined", async () => {
    mockPrisma.proposal.findFirst.mockResolvedValue(proposalRow("rejected"));

    const service = new ProposalsService();
    const proposal = await service.markViewed("proposal-1", "org-1");

    expect(proposal.status).toBe("declined");
    expect(mockPrisma.proposal.update).not.toHaveBeenCalled();
  });

  it("fails closed when a competing acceptance wins the conditional transition", async () => {
    mockPrisma.proposal.findFirst.mockResolvedValueOnce(proposalRow("sent"));
    mockPrisma.proposal.updateMany.mockResolvedValue({ count: 0 });

    const service = new ProposalsService();
    await expect(service.accept("proposal-1", "org-1", "owner-1", STAFF_ACCEPT_INPUT)).rejects.toMatchObject({ statusCode: 409 });
    expect(mockPrisma.proposalDelivery.create).not.toHaveBeenCalled();
    expect(mockPrisma.project.update).not.toHaveBeenCalled();
  });

  it("resends a viewed proposal and stamps a fresh sentAt timestamp", async () => {
    mockPrisma.proposal.findFirst
      .mockResolvedValueOnce({
        id: "proposal-1",
        projectId: "project-1",
        status: "viewed",
        deliveries: [],
        project: { orgId: "org-1", customer: { email: "customer@example.com" } },
      })
      .mockResolvedValueOnce({
        id: "proposal-1",
        projectId: "project-1",
        estimateId: "estimate-1",
        status: "sent",
        companyName: null,
        showLineItemDetail: false,
        scopeOfWork: null,
        assumptions: null,
        exclusions: null,
        timeline: null,
        priceLow: null,
        priceHigh: null,
        finalPrice: null,
        paymentScheduleJson: null,
        pdfUrl: null,
        termsAndConditions: null,
        sentAt: new Date(),
        viewedAt: new Date(),
        respondedAt: null,
        createdAt: new Date(),
        deliveries: [],
        project: { orgId: "org-1", customer: { email: "customer@example.com" } },
      });
    mockPrisma.proposal.updateMany.mockResolvedValue({ count: 1 });

    const service = new ProposalsService();
    const proposal = await service.resend("proposal-1", "org-1", "owner-1");
    expect(mockEnqueueDocumentEmail).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "proposal_sent", orgId: "org-1", to: "customer@example.com" }),
    );

    expect(proposal.status).toBe("sent");
    expect(mockPrisma.proposalDelivery.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          eventType: "proposal.resent",
        }),
      })
    );
    expect(mockPrisma.project.updateMany).toHaveBeenCalledWith({
      where: { id: "project-1", orgId: "org-1", status: { in: expect.arrayContaining(["lead", "estimating", "on_hold"]) } },
      data: { status: "estimating" },
    });
  });

  it("duplicates an existing proposal back into draft status", async () => {
    const copy = {
      id: "proposal-2",
      projectId: "project-1",
      estimateId: "estimate-1",
      status: "draft",
      companyName: "Acme Co",
      showLineItemDetail: true,
      scopeOfWork: "Scope",
      assumptions: "Assumptions",
      exclusions: "Exclusions",
      timeline: "2 weeks",
      priceLow: 1000,
      priceHigh: 1200,
      finalPrice: 1150,
      paymentScheduleJson: [{ label: "Deposit", amountPercent: 50 }, { label: "Completion", amountPercent: 50 }],
      pdfUrl: null,
      termsAndConditions: "Terms",
      sentAt: null,
      viewedAt: null,
      respondedAt: null,
      createdAt: new Date(),
      deliveries: [],
    };
    mockPrisma.proposal.findFirst
      .mockResolvedValueOnce({
        id: "proposal-1",
        projectId: "project-1",
        estimateId: "estimate-1",
        status: "sent",
        companyName: "Acme Co",
        showLineItemDetail: true,
        scopeOfWork: "Scope",
        assumptions: "Assumptions",
        exclusions: "Exclusions",
        timeline: "2 weeks",
        priceLow: 1000,
        priceHigh: 1200,
        finalPrice: 1150,
        paymentScheduleJson: [{ label: "Deposit", amountPercent: 50 }, { label: "Completion", amountPercent: 50 }],
        termsAndConditions: "Terms",
      })
      // The duplicate reloads the copy after copying the children, so the
      // returned DTO is the fresh draft — not the sent source row.
      .mockResolvedValueOnce({ ...copy, selections: [], allowances: [] });
    mockPrisma.proposal.create.mockResolvedValue(copy);

    const service = new ProposalsService();
    const proposal = await service.duplicate("proposal-1", "org-1");

    expect(proposal.status).toBe("draft");
    expect(mockPrisma.proposal.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          projectId: "project-1",
          estimateId: "estimate-1",
          companyName: "Acme Co",
          scopeOfWork: "Scope",
        }),
      })
    );
  });

  it("generates a PDF using the proposal's stored options", async () => {
    mockPrisma.proposal.findFirst.mockResolvedValue({
      id: "proposal-1",
      estimateId: "estimate-1",
      status: "draft",
      companyName: "Acme Co",
      showLineItemDetail: true,
      termsAndConditions: "Custom terms",
      scopeOfWork: undefined,
      assumptions: undefined,
      exclusions: undefined,
      timeline: undefined,
      priceLow: 10000,
      priceHigh: 15000,
      finalPrice: 12000,
      paymentScheduleJson: undefined,
    });
    mockProposalGenerator.generateProposal.mockResolvedValue({ buffer: Buffer.from("pdf"), filename: "p.pdf", contentType: "application/pdf" });

    const service = new ProposalsService();
    await service.getPdf("proposal-1", "org-1");

    expect(mockProposalGenerator.generateProposal).toHaveBeenCalledWith({
      estimateId: "estimate-1",
      orgId: "org-1",
      companyName: "Acme Co",
      showLineItemDetail: true,
      termsAndConditions: "Custom terms",
      scopeOfWork: undefined,
      assumptions: undefined,
      exclusions: undefined,
      timeline: undefined,
      priceLow: 10000,
      priceHigh: 15000,
      finalPrice: 12000,
      paymentScheduleJson: undefined,
      paymentTermsNote: null,
      acceptance: {
        signerName: null,
        signerEmail: null,
        signatureDataUrl: null,
        signedAt: null,
      },
    });
  });

  it("generates a project-first PDF when the proposal has no estimate", async () => {
    mockPrisma.proposal.findFirst.mockResolvedValueOnce({
      id: "proposal-project-1",
      estimateId: null,
      status: "draft",
      companyName: "Acme Co",
      showLineItemDetail: false,
      termsAndConditions: "Custom terms",
    });
    mockProposalGenerator.generateProjectProposal.mockResolvedValue({
      buffer: Buffer.from("pdf"),
      filename: "project-draft.pdf",
      contentType: "application/pdf",
    });

    const service = new ProposalsService();
    await service.getPdf("proposal-project-1", "org-1");

    expect(mockProposalGenerator.generateProjectProposal).toHaveBeenCalledWith({
      proposalId: "proposal-project-1",
      orgId: "org-1",
      verifiedSnapshot: undefined,
      paymentScheduleJson: undefined,
      paymentTermsNote: undefined,
    });
  });

  it("passes the frozen payment-terms note to the proposal PDF (S102)", async () => {
    mockPrisma.proposal.findFirst.mockResolvedValue({
      id: "proposal-1",
      estimateId: "estimate-1",
      status: "sent",
      companyName: "Acme Co",
      showLineItemDetail: false,
      termsAndConditions: null,
      priceLow: null,
      priceHigh: null,
      finalPrice: 7105.07,
      paymentScheduleJson: undefined,
      deliveries: [
        {
          metadataJson: {
            paymentTerms: {
              totalCents: 710507,
              paymentTermsNote: "Deposit due on signing.",
              rows: [
                { sortOrder: 0, kind: "deposit", label: "Deposit", basis: "percent", percentBp: 3000, fixedCents: null, amountCents: 213152, dueTrigger: "on_acceptance", dueDate: null, notes: null },
                { sortOrder: 1, kind: "final", label: "Balance", basis: "remainder", percentBp: null, fixedCents: null, amountCents: 497355, dueTrigger: "on_completion", dueDate: null, notes: null },
              ],
            },
          },
        },
      ],
    });
    mockProposalGenerator.generateProposal.mockResolvedValue({ buffer: Buffer.from("pdf"), filename: "p.pdf", contentType: "application/pdf" });
    const service = new ProposalsService();
    await service.getPdf("proposal-1", "org-1");
    expect(mockProposalGenerator.generateProposal).toHaveBeenCalledWith(
      expect.objectContaining({ paymentTermsNote: "Deposit due on signing." }),
    );
  });

  it("creates a project-first proposal draft from site visit context", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({
      id: "project-1",
      name: "Smith Residence Roof Replacement",
      orgId: "org-1",
      jobType: "roofing",
      simpleScope: "Replace existing shingle roof and haul away debris.",
      siteAddress: "123 Main St",
      organization: { name: "Acme Roofing" },
      customer: { name: "Jane Smith" },
      siteVisits: [
        {
          notes: "Visible leak near chimney. Approx 2200 square feet.",
          transcript: null,
          measurementsJson: { squareFeet: 2200 },
        },
      ],
    });
    mockPrisma.proposal.create.mockResolvedValue({
      id: "proposal-2",
      projectId: "project-1",
      estimateId: null,
      status: "draft",
      companyName: "Acme Roofing",
      showLineItemDetail: false,
      scopeOfWork: "draft scope",
      assumptions: "draft assumptions",
      exclusions: "draft exclusions",
      timeline: "draft timeline",
      priceLow: "9900.00",
      priceHigh: "18700.00",
      finalPrice: null,
      paymentScheduleJson: [],
      pdfUrl: null,
      termsAndConditions: null,
      sentAt: null,
      viewedAt: null,
      respondedAt: null,
      createdAt: new Date(),
    });

    const service = new ProposalsService();
    const proposal = await service.create({ orgId: "org-1", projectId: "project-1" });

    expect(proposal.projectId).toBe("project-1");
    expect(proposal.estimateId).toBeNull();
    expect(mockPrisma.project.findFirst).toHaveBeenCalled();
    expect(mockPrisma.project.updateMany).toHaveBeenCalledWith({
      where: { id: "project-1", orgId: "org-1", status: { in: expect.arrayContaining(["lead", "estimating", "on_hold"]) } },
      data: { status: "estimating" },
    });
    expect(mockPrisma.proposal.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          projectId: "project-1",
          estimateId: null,
          companyName: "Acme Roofing",
        }),
      })
    );
  });

  it("previews a project-first draft with AI context from the latest site visit", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({
      id: "project-1",
      name: "Smith Residence Roof Replacement",
      orgId: "org-1",
      jobType: "roofing",
      simpleScope: "Replace existing shingle roof and haul away debris.",
      siteAddress: "123 Main St",
      organization: { name: "Acme Roofing" },
      customer: { name: "Jane Smith" },
      siteVisits: [
        {
          notes: "Visible leak near chimney. Approx 2200 square feet.",
          transcript: null,
          measurementsJson: { squareFeet: 2200 },
          confidenceScore: "90",
          missingInfoJson: ["project address"],
          aiQuestionsJson: ["Will tear-off and disposal be included in the base proposal?"],
        },
      ],
    });

    const service = new ProposalsService();
    const preview = await service.previewProjectDraft("project-1", "org-1");

    expect(preview.companyName).toBe("Acme Roofing");
    // Schedule-only follow-ups (capturedAt NULL) must not replace the latest
    // captured visit as proposal field context.
    expect(mockPrisma.project.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      include: expect.objectContaining({
        siteVisits: { where: { capturedAt: { not: null } }, orderBy: { createdAt: "desc" }, take: 1 },
      }),
    }));
    expect(preview.normalizedJobType).toBe("roofing");
    expect(preview.confidenceScore).toBe(90);
    expect(preview.aiQuestions).toContain("Will tear-off and disposal be included in the base proposal?");
    expect(preview.paymentSchedule).toHaveLength(3);
  });

  it("previews the org's configured Brand Studio company name instead of the organization record name (beta item #11)", async () => {
    // Beta staging run Dec 1: the form defaulted to the organization
    // record name ("404 TradeOS LLC") while the org trades as
    // "Demo Contractor Co." — the same name the PDFs print after #1227.
    // The form default and the PDF rendering must agree.
    mockPrisma.project.findFirst.mockResolvedValue({
      id: "project-1",
      name: "Demo Unit A — Condo Turnover",
      orgId: "org-1",
      jobType: "remodel",
      simpleScope: "Condo turnover punch list.",
      siteAddress: "1 Demo Way",
      organization: { name: "404 TradeOS LLC" },
      customer: { name: "Demo Unit A" },
      siteVisits: [],
    });
    mockPrisma.brandProfile.findUnique.mockResolvedValue({ companyDisplayName: "Demo Contractor Co." });
    mockPrisma.organization.findUnique.mockResolvedValue({ name: "404 TradeOS LLC", phone: null, email: null, address: null, logoUrl: null });

    const service = new ProposalsService();
    const preview = await service.previewProjectDraft("project-1", "org-1");

    expect(preview.companyName).toBe("Demo Contractor Co.");
  });

  it("previews the legacy settings company name when no Brand Studio name is configured (beta item #11)", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({
      id: "project-1",
      name: "Smith Residence Roof Replacement",
      orgId: "org-1",
      jobType: "roofing",
      simpleScope: "Replace existing shingle roof and haul away debris.",
      siteAddress: "123 Main St",
      organization: { name: "404 TradeOS LLC" },
      customer: { name: "Jane Smith" },
      siteVisits: [],
    });
    mockPrisma.organizationSettings.findUnique.mockResolvedValue({ settingsJson: { companyName: "Demo Contractor Co." } });
    mockPrisma.organization.findUnique.mockResolvedValue({ name: "404 TradeOS LLC", phone: null, email: null, address: null, logoUrl: null });

    const service = new ProposalsService();
    const preview = await service.previewProjectDraft("project-1", "org-1");

    expect(preview.companyName).toBe("Demo Contractor Co.");
  });

  it("keeps an explicit company name ahead of the org default on preview (beta item #11)", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({
      id: "project-1",
      name: "Smith Residence Roof Replacement",
      orgId: "org-1",
      jobType: "roofing",
      simpleScope: "Replace existing shingle roof and haul away debris.",
      siteAddress: "123 Main St",
      organization: { name: "404 TradeOS LLC" },
      customer: { name: "Jane Smith" },
      siteVisits: [],
    });
    mockPrisma.brandProfile.findUnique.mockResolvedValue({ companyDisplayName: "Demo Contractor Co." });

    const service = new ProposalsService();
    const preview = await service.previewProjectDraft("project-1", "org-1", "Acme Roofing");

    expect(preview.companyName).toBe("Acme Roofing");
    expect(mockPrisma.brandProfile.findUnique).not.toHaveBeenCalled();
  });

  it("stores the org's configured company name on an estimate-backed create without one (beta item #11)", async () => {
    mockPrisma.estimate.findFirst.mockResolvedValue({
      id: "estimate-1",
      projectId: "project-1",
      orgId: "org-1",
      status: "ready",
      totalPrice: 604,
    });
    mockPrisma.brandProfile.findUnique.mockResolvedValue({ companyDisplayName: "Demo Contractor Co." });
    mockPrisma.organization.findUnique.mockResolvedValue({ name: "404 TradeOS LLC", phone: null, email: null, address: null, logoUrl: null });
    mockPrisma.proposal.create.mockResolvedValue({ id: "proposal-1", projectId: "project-1", estimateId: "estimate-1", status: "draft", deliveries: [] });

    const service = new ProposalsService();
    await service.create({ orgId: "org-1", estimateId: "estimate-1" });

    expect(mockPrisma.proposal.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ companyName: "Demo Contractor Co." }) }),
    );
  });

  it("stores the org's configured company name on a project-first create without one (beta item #11)", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({
      id: "project-1",
      name: "Demo Unit A — Condo Turnover",
      orgId: "org-1",
      jobType: "remodel",
      simpleScope: "Condo turnover punch list.",
      siteAddress: "1 Demo Way",
      organization: { name: "404 TradeOS LLC" },
      customer: { name: "Demo Unit A" },
      siteVisits: [],
    });
    mockPrisma.brandProfile.findUnique.mockResolvedValue({ companyDisplayName: "Demo Contractor Co." });
    mockPrisma.organization.findUnique.mockResolvedValue({ name: "404 TradeOS LLC", phone: null, email: null, address: null, logoUrl: null });
    mockPrisma.proposal.create.mockResolvedValue({ id: "proposal-1", projectId: "project-1", estimateId: null, status: "draft", deliveries: [] });

    const service = new ProposalsService();
    await service.create({ orgId: "org-1", projectId: "project-1" });

    expect(mockPrisma.proposal.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ companyName: "Demo Contractor Co." }) }),
    );
  });

  it("rejects sending a proposal when the payment schedule does not total 100 percent", async () => {
    mockPrisma.proposal.findFirst.mockResolvedValue({
      id: "proposal-1",
      projectId: "project-1",
      status: "draft",
      paymentScheduleJson: [{ label: "Deposit", amountPercent: 60 }],
    });

    const service = new ProposalsService();
    await expect(service.send("proposal-1", "org-1")).rejects.toThrow("Payment schedule must total 100%");
    expect(mockPrisma.proposal.update).not.toHaveBeenCalled();
  });

  it("uses a valid custom payment schedule when creating a proposal", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({
      id: "project-1",
      name: "Smith Residence Roof Replacement",
      orgId: "org-1",
      jobType: "roofing",
      simpleScope: "Replace existing shingle roof and haul away debris.",
      siteAddress: "123 Main St",
      organization: { name: "Acme Roofing" },
      customer: { name: "Jane Smith" },
      siteVisits: [],
    });
    mockPrisma.proposal.create.mockResolvedValue({
      id: "proposal-3",
      projectId: "project-1",
      estimateId: null,
      status: "draft",
      companyName: "Acme Roofing",
      showLineItemDetail: false,
      scopeOfWork: "draft scope",
      assumptions: "draft assumptions",
      exclusions: "draft exclusions",
      timeline: "draft timeline",
      priceLow: null,
      priceHigh: null,
      finalPrice: null,
      paymentScheduleJson: [],
      pdfUrl: null,
      termsAndConditions: null,
      sentAt: null,
      viewedAt: null,
      respondedAt: null,
      createdAt: new Date(),
    });

    const service = new ProposalsService();
    await service.create({
      orgId: "org-1",
      projectId: "project-1",
      paymentScheduleJson: [
        { label: "Deposit", amountPercent: 40 },
        { label: "Completion", amountPercent: 60 },
      ],
    });

    expect(mockPrisma.proposal.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          paymentScheduleJson: [
            { label: "Deposit", amountPercent: 40 },
            { label: "Completion", amountPercent: 60 },
          ],
        }),
      })
    );
  });
});

describe("ProposalsService customer-estimate send gate", () => {
  // Unified send gate (design §2–§8; replaces the #1276 stated-total-only
  // gate): proposal send is the wired customer-estimate Truth Protocol
  // boundary for catalog, stated-total, mixed, and hand-entered
  // estimates alike, and the same gate runs at the acceptOffline() and
  // resend() bypasses. An unverified amount never reaches a customer
  // without the review gate (DES-10-F2 checklist complete); a drifted
  // or missing catalog row refuses outright. The Crowell numbers are the
  // design's worked case: 7 lines summing to exactly $700.00, touch-ups
  // 3.875 hrs × $40 = $155.
  const CROWELL_DESCRIPTIONS = [
    "Bathtub deep cleaning (cleaning only)",
    "New flooring cleanup, vacuum + damp-mop, ~600 SF",
    "Cabinet painting, one 4-ft cabinet, prime + paint white",
    "Window cleaning, 11 windows inside/out",
    "Paint touch-ups and caulking (up to 5 labor hrs)",
    "Final detail cleaning",
    "Garage door wall switch + remotes, install + sync + test",
  ];
  const CROWELL_LINES = [
    { quantity: 3, unitOfMeasure: "HR", unitCost: 40, lineCost: 120 },
    { quantity: 2, unitOfMeasure: "HR", unitCost: 40, lineCost: 80 },
    { quantity: 1.5, unitOfMeasure: "HR", unitCost: 40, lineCost: 60 },
    { quantity: 11, unitOfMeasure: "EA", unitCost: 15, lineCost: 165 },
    { quantity: 3.875, unitOfMeasure: "HR", unitCost: 40, lineCost: 155 },
    { quantity: 2, unitOfMeasure: "HR", unitCost: 40, lineCost: 80 },
    { quantity: 1, unitOfMeasure: "HR", unitCost: 40, lineCost: 40 },
  ];

  function draftProposalRow() {
    return {
      id: "proposal-1",
      projectId: "project-1",
      estimateId: "estimate-1",
      status: "draft",
      updatedAt: proposalUpdatedAt,
      paymentScheduleJson: [
        { label: "Deposit", amountPercent: 50 },
        { label: "Final", amountPercent: 50 },
      ],
      deliveries: [],
      project: { orgId: "org-1", customer: { id: "customer-1", email: "customer@example.com" } },
    };
  }

  function statedTotalEstimateRow(
    overrides: {
      estimate?: Record<string, unknown>;
      lineItems?: Record<number, Record<string, unknown>>;
    } = {},
  ) {
    const lineItems = CROWELL_LINES.map((line, index) => ({
      id: `line-${index + 1}`,
      estimateId: "estimate-1",
      description: CROWELL_DESCRIPTIONS[index],
      quantity: line.quantity,
      unitOfMeasure: line.unitOfMeasure,
      unitCost: line.unitCost,
      lineCost: line.lineCost,
      sortOrder: index + 1,
      sourceKey: `athena:stated-total:v1:estimate-1:${index + 1}`,
      ...(overrides.lineItems?.[index] ?? {}),
    }));
    return {
      id: "estimate-1",
      orgId: "org-1",
      projectId: "project-1",
      pricingBasis: "stated-total",
      statedTotal: 700,
      exclusionsReviewedAt: new Date("2026-12-03T12:00:00.000Z"),
      priceSourcesReviewedAt: new Date("2026-12-03T12:00:00.000Z"),
      priceSourcesReviewedRevision: priceReviewRevision(lineItems),
      // The statement date for the rebuilt owner-stated claims; recent
      // so D1 staleness (12 months) never fires in the fixture.
      createdAt: new Date("2026-12-03T00:00:00.000Z"),
      lineItems,
      ...overrides.estimate,
    };
  }

  function mockSuccessfulSend() {
    mockPrisma.proposal.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.proposal.findFirst.mockResolvedValueOnce({
      ...proposalRow("sent"),
      estimateId: "estimate-1",
      sentAt: new Date(),
      deliveries: [
        {
          id: "delivery-1",
          proposalId: "proposal-1",
          eventType: "proposal.sent",
          deliveryChannel: "app",
          recipientEmail: "customer@example.com",
          actorUserId: "owner-1",
          metadataJson: { previousStatus: "draft", newStatus: "sent" },
          occurredAt: new Date(),
          createdAt: new Date(),
        },
      ],
    });
  }

  beforeEach(() => {
    jest.clearAllMocks();
    mockAthenaEventService.publish.mockResolvedValue({
      event: {},
      deliveriesCreated: 0,
      deduplicated: false,
    });
  });

  it("sends a reviewed stated-total proposal whose lines sum to the stated total", async () => {
    mockPrisma.proposal.findFirst.mockResolvedValueOnce(draftProposalRow());
    mockPrisma.estimate.findFirst.mockResolvedValue(statedTotalEstimateRow());
    mockSuccessfulSend();

    const proposal = await new ProposalsService().send("proposal-1", "org-1", "owner-1");
    expect(proposal.status).toBe("sent");
    expect(mockPrisma.proposal.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: "sent" }) }),
    );
  });

  it("refuses to send an unreviewed stated-total proposal and sends nothing", async () => {
    mockPrisma.proposal.findFirst.mockResolvedValueOnce(draftProposalRow());
    mockPrisma.estimate.findFirst.mockResolvedValue(
      statedTotalEstimateRow({ estimate: { exclusionsReviewedAt: null, priceSourcesReviewedAt: null } }),
    );

    await expect(new ProposalsService().send("proposal-1", "org-1", "owner-1")).rejects.toThrow(
      /cannot be sent/,
    );
    expect(mockPrisma.proposal.updateMany).not.toHaveBeenCalled();
    expect(mockPrisma.proposalDelivery.create).not.toHaveBeenCalled();
    expect(mockPrisma.project.update).not.toHaveBeenCalled();
  });

  it("refuses to send a reviewed stated-total proposal whose lines drifted from the stated total", async () => {
    mockPrisma.proposal.findFirst.mockResolvedValueOnce(draftProposalRow());
    // As first dictated: touch-ups 2 hrs × $40 = $80, lines sum $625.
    mockPrisma.estimate.findFirst.mockResolvedValue(
      statedTotalEstimateRow({ lineItems: { 4: { quantity: 2, lineCost: 80 } } }),
    );

    await expect(new ProposalsService().send("proposal-1", "org-1", "owner-1")).rejects.toThrow(
      /cannot be sent/,
    );
    expect(mockPrisma.proposal.updateMany).not.toHaveBeenCalled();
  });

  // Catalog fixtures for the unified gate: one material line priced
  // from the DB catalog at $10.00/FT, 2 FT = $20.00, estimate total
  // $20.00. The mock pricing services run against the same mocked
  // Prisma client, so the drift comparison exercises the real
  // `getUnitCost` arithmetic.
  const CATALOG_REVIEWED_AT = new Date("2026-12-03T12:00:00.000Z");
  const CATALOG_PRICE_AT = new Date("2026-12-01T00:00:00.000Z");

  function catalogLineRow(overrides: Record<string, unknown> = {}) {
    return {
      id: "line-1",
      estimateId: "estimate-1",
      description: "Copper Pipe",
      quantity: 2,
      unitOfMeasure: "FT",
      unitCost: 10,
      lineCost: 20,
      costItemId: "cost-item-1",
      assemblyId: null,
      sourceKey: null,
      costType: "material",
      sortOrder: 1,
      ...overrides,
    };
  }

  function catalogEstimateRow(overrides: Record<string, unknown> = {}) {
    return {
      id: "estimate-1",
      orgId: "org-1",
      projectId: "project-1",
      pricingBasis: "catalog",
      statedTotal: null,
      totalPrice: 20,
      exclusionsReviewedAt: CATALOG_REVIEWED_AT,
      priceSourcesReviewedAt: CATALOG_REVIEWED_AT,
      priceSourcesReviewedRevision: priceReviewRevision([catalogLineRow()]),
      createdAt: new Date("2026-12-01T00:00:00.000Z"),
      lineItems: [catalogLineRow()],
      ...overrides,
    };
  }

  function mockCatalogMaterial(unitCost = 10) {
    mockPrisma.costItem.findMany.mockResolvedValue([
      { id: "cost-item-1", material: { lastPriceUpdate: CATALOG_PRICE_AT } },
    ]);
    mockPrisma.costItem.findFirst.mockResolvedValue({
      id: "cost-item-1",
      productionRate: null,
      laborRate: null,
      material: { unitCost, wasteFactorPct: 0, lastPriceUpdate: CATALOG_PRICE_AT },
      equipment: null,
    });
  }

  function mockAcceptedOffline() {
    mockPrisma.proposal.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.proposal.findFirst.mockResolvedValueOnce({
      ...proposalRow("accepted"),
      estimateId: "estimate-1",
      respondedAt: new Date(),
      deliveries: [
        {
          id: "delivery-1",
          proposalId: "proposal-1",
          eventType: "proposal.accepted",
          deliveryChannel: "app",
          recipientEmail: null,
          actorUserId: "owner-1",
          metadataJson: { previousStatus: "draft", newStatus: "accepted" },
          occurredAt: new Date(),
          createdAt: new Date(),
        },
      ],
    });
  }

  it("passes a catalog estimate with nothing to check", async () => {
    mockPrisma.proposal.findFirst.mockResolvedValueOnce(draftProposalRow());
    mockPrisma.estimate.findFirst.mockResolvedValue({
      id: "estimate-1",
      orgId: "org-1",
      projectId: "project-1",
      pricingBasis: "catalog",
      statedTotal: null,
      lineItems: [],
    });
    mockSuccessfulSend();

    const proposal = await new ProposalsService().send("proposal-1", "org-1", "owner-1");
    expect(proposal.status).toBe("sent");
  });

  it("refuses a catalog estimate before review and sends nothing", async () => {
    mockCatalogMaterial();
    mockPrisma.proposal.findFirst.mockResolvedValueOnce({ ...draftProposalRow(), finalPrice: 20 });
    mockPrisma.estimate.findFirst.mockResolvedValue(
      catalogEstimateRow({ exclusionsReviewedAt: null, priceSourcesReviewedAt: null }),
    );

    await expect(new ProposalsService().send("proposal-1", "org-1", "owner-1")).rejects.toThrow(
      /cannot be sent/,
    );
    expect(mockPrisma.proposal.updateMany).not.toHaveBeenCalled();
    expect(mockPrisma.proposalDelivery.create).not.toHaveBeenCalled();
    expect(mockPrisma.project.update).not.toHaveBeenCalled();
    expect(mockActivityRecord).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "proposal.send_refused" }),
    );
  });

  it("sends a reviewed catalog estimate labelled and freezes the snapshot in the sent event", async () => {
    mockCatalogMaterial();
    mockPrisma.proposal.findFirst.mockResolvedValueOnce({ ...draftProposalRow(), finalPrice: 20 });
    mockPrisma.estimate.findFirst.mockResolvedValue(catalogEstimateRow());
    mockSuccessfulSend();

    const proposal = await new ProposalsService().send("proposal-1", "org-1", "owner-1");
    expect(proposal.status).toBe("sent");
    expect(mockPrisma.proposalDelivery.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          eventType: "proposal.sent",
          metadataJson: expect.objectContaining({
            verifiedSnapshot: expect.objectContaining({
              total: 20,
              lines: [
                expect.objectContaining({
                  lineId: "line-1",
                  label: "[claim: unverified — no recorded source/date]",
                }),
              ],
            }),
          }),
        }),
      }),
    );
  });

  it("refuses a catalog line edited after application as drift", async () => {
    mockCatalogMaterial();
    mockPrisma.proposal.findFirst.mockResolvedValueOnce({ ...draftProposalRow(), finalPrice: 24 });
    mockPrisma.estimate.findFirst.mockResolvedValue(
      catalogEstimateRow({
        totalPrice: 24,
        lineItems: [catalogLineRow({ unitCost: 12, lineCost: 24 })],
      }),
    );

    await expect(new ProposalsService().send("proposal-1", "org-1", "owner-1")).rejects.toThrow(
      /cannot be sent/,
    );
    expect(mockPrisma.proposal.updateMany).not.toHaveBeenCalled();
    expect(mockPrisma.proposalDelivery.create).not.toHaveBeenCalled();
  });

  it("refuses a catalog line whose row was deleted", async () => {
    mockPrisma.costItem.findMany.mockResolvedValue([]);
    mockPrisma.costItem.findFirst.mockResolvedValue(null);
    mockPrisma.proposal.findFirst.mockResolvedValueOnce({ ...draftProposalRow(), finalPrice: 20 });
    mockPrisma.estimate.findFirst.mockResolvedValue(catalogEstimateRow());

    await expect(new ProposalsService().send("proposal-1", "org-1", "owner-1")).rejects.toThrow(
      /cannot be sent/,
    );
    expect(mockPrisma.proposal.updateMany).not.toHaveBeenCalled();
  });

  it("loads catalog rows org-scoped, so a foreign-org row yields no claim and refuses", async () => {
    mockPrisma.costItem.findMany.mockResolvedValue([]);
    mockPrisma.costItem.findFirst.mockResolvedValue(null);
    mockPrisma.proposal.findFirst.mockResolvedValueOnce({ ...draftProposalRow(), finalPrice: 20 });
    mockPrisma.estimate.findFirst.mockResolvedValue(catalogEstimateRow());

    await expect(new ProposalsService().send("proposal-1", "org-1", "owner-1")).rejects.toThrow(
      /cannot be sent/,
    );
    expect(mockPrisma.costItem.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ orgId: "org-1" }) }),
    );
  });

  it("refuses when the proposal final price disagrees with the estimate total", async () => {
    mockCatalogMaterial();
    mockPrisma.proposal.findFirst.mockResolvedValueOnce({ ...draftProposalRow(), finalPrice: 25 });
    mockPrisma.estimate.findFirst.mockResolvedValue(catalogEstimateRow());

    await expect(new ProposalsService().send("proposal-1", "org-1", "owner-1")).rejects.toThrow(
      /cannot be sent/,
    );
    expect(mockPrisma.proposal.updateMany).not.toHaveBeenCalled();
  });

  it("sends a reviewed range-and-allowance proposal labelled", async () => {
    mockCatalogMaterial();
    mockPrisma.proposalAllowance.findMany.mockResolvedValueOnce([
      { id: "allow-1", description: "Appliance allowance", amount: 500 },
    ]);
    mockPrisma.proposal.findFirst.mockResolvedValueOnce({
      ...draftProposalRow(),
      finalPrice: 20,
      priceLow: 15,
      priceHigh: 25,
    });
    mockPrisma.estimate.findFirst.mockResolvedValue(catalogEstimateRow());
    mockSuccessfulSend();

    const proposal = await new ProposalsService().send("proposal-1", "org-1", "owner-1");
    expect(proposal.status).toBe("sent");
    expect(mockPrisma.proposalDelivery.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          metadataJson: expect.objectContaining({
            verifiedSnapshot: expect.objectContaining({
              allowances: [
                expect.objectContaining({
                  id: "allow-1",
                  label: "[claim: unverified — contractor-stated — confirm before quoting]",
                }),
              ],
            }),
          }),
        }),
      }),
    );
  });

  it("refuses a no-estimate range-and-allowance proposal: no checklist exists to review it", async () => {
    mockPrisma.proposal.findFirst.mockResolvedValueOnce({
      ...draftProposalRow(),
      estimateId: null,
      priceLow: 100,
      priceHigh: 200,
    });
    mockPrisma.proposalAllowance.findMany.mockResolvedValueOnce([
      { id: "allow-1", description: "Appliance allowance", amount: 500 },
    ]);
    mockPrisma.estimate.findFirst.mockResolvedValue(null);

    await expect(new ProposalsService().send("proposal-1", "org-1", "owner-1")).rejects.toThrow(
      /cannot be sent/,
    );
    expect(mockPrisma.proposal.updateMany).not.toHaveBeenCalled();
  });

  it("acceptOffline refuses an unreviewed catalog estimate", async () => {
    mockCatalogMaterial();
    mockPrisma.proposal.findFirst.mockResolvedValueOnce({
      ...draftProposalRow(),
      scopeOfWork: "Punch list scope",
      finalPrice: 20,
    });
    mockPrisma.estimate.findFirst.mockResolvedValue(
      catalogEstimateRow({ exclusionsReviewedAt: null, priceSourcesReviewedAt: null }),
    );

    await expect(
      new ProposalsService().acceptOffline(
        "proposal-1",
        { channel: "in_person", note: "Customer accepted in person at the site visit." },
        "org-1",
        "owner-1",
      ),
    ).rejects.toThrow(/cannot be sent/);
    expect(mockPrisma.proposal.updateMany).not.toHaveBeenCalled();
    expect(mockPrisma.proposalDelivery.create).not.toHaveBeenCalled();
  });

  it("acceptOffline accepts a reviewed catalog estimate and freezes the snapshot", async () => {
    mockCatalogMaterial();
    mockPrisma.proposal.findFirst.mockResolvedValueOnce({
      ...draftProposalRow(),
      scopeOfWork: "Punch list scope",
      finalPrice: 20,
    });
    mockPrisma.estimate.findFirst.mockResolvedValue(catalogEstimateRow());
    mockAcceptedOffline();

    const proposal = await new ProposalsService().acceptOffline(
      "proposal-1",
      { channel: "in_person", note: "Customer accepted in person at the site visit." },
      "org-1",
      "owner-1",
    );
    expect(proposal.status).toBe("accepted");
    expect(mockPrisma.proposalDelivery.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          eventType: "proposal.accepted",
          metadataJson: expect.objectContaining({
            verifiedSnapshot: expect.objectContaining({ total: 20 }),
          }),
        }),
      }),
    );
  });

  it("resend re-gates after an edit and refuses the drifted estimate", async () => {
    mockCatalogMaterial();
    mockPrisma.proposal.findFirst.mockResolvedValueOnce({
      ...proposalRow("sent"),
      estimateId: "estimate-1",
      finalPrice: 24,
    });
    mockPrisma.estimate.findFirst.mockResolvedValue(
      catalogEstimateRow({
        totalPrice: 24,
        lineItems: [catalogLineRow({ unitCost: 12, lineCost: 24 })],
      }),
    );

    await expect(new ProposalsService().resend("proposal-1", "org-1", "owner-1")).rejects.toThrow(
      /cannot be sent/,
    );
    expect(mockPrisma.proposal.update).not.toHaveBeenCalled();
    expect(mockPrisma.proposalDelivery.create).not.toHaveBeenCalled();
  });

  it("sends after a refused send is fixed by completing the review (idempotent retry)", async () => {
    mockCatalogMaterial();
    mockPrisma.proposal.findFirst
      .mockResolvedValueOnce({ ...draftProposalRow(), finalPrice: 20 })
      .mockResolvedValueOnce({ ...draftProposalRow(), finalPrice: 20 });
    mockPrisma.estimate.findFirst
      .mockResolvedValueOnce(
        catalogEstimateRow({ exclusionsReviewedAt: null, priceSourcesReviewedAt: null }),
      )
      .mockResolvedValueOnce(catalogEstimateRow());
    mockSuccessfulSend();

    await expect(new ProposalsService().send("proposal-1", "org-1", "owner-1")).rejects.toThrow(
      /cannot be sent/,
    );
    expect(mockPrisma.proposal.updateMany).not.toHaveBeenCalled();

    const proposal = await new ProposalsService().send("proposal-1", "org-1", "owner-1");
    expect(proposal.status).toBe("sent");
  });
});
