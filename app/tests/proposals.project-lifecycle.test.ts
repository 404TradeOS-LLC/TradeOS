const mockPrisma = {
  estimate: { findFirst: jest.fn() },
  project: { update: jest.fn(), updateMany: jest.fn() },
  proposal: {
    create: jest.fn(),
    findFirst: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
  },
  proposalDelivery: { create: jest.fn() },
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
  // Beta item #11: ProposalsService.create resolves the org's configured
  // company name from these three tables; they default to unconfigured
  // (undefined) so the create stores the fallback company name.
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

const mockActivityRecord = jest.fn();

jest.mock("../db/client", () => ({ prisma: mockPrisma }));
jest.mock("../modules/intelligence/service", () => ({
  ActivityTimelineService: jest.fn().mockImplementation(() => ({ record: mockActivityRecord })),
}));
jest.mock("../modules/proposal-generator/service", () => ({
  ProposalGeneratorService: jest.fn().mockImplementation(() => ({})),
}));
jest.mock("../modules/athena-events/service", () => ({
  getDefaultAthenaEventService: jest.fn(() => ({ publish: jest.fn() })),
}));

import { ProposalsService } from "../modules/proposals/service";

function proposalRow(status: string) {
  return {
    id: "proposal-1",
    projectId: "project-1",
    estimateId: "estimate-1",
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
    deliveries: [],
    project: { orgId: "org-1", customer: { email: "customer@example.com" } },
  };
}

describe("proposal-driven Project lifecycle behavior", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockActivityRecord.mockResolvedValue(undefined);
  });

  it("moves estimate-backed proposal creation to canonical estimating", async () => {
    mockPrisma.estimate.findFirst.mockResolvedValue({ id: "estimate-1", projectId: "project-1", orgId: "org-1", status: "ready", totalPrice: 0 });
    mockPrisma.proposal.create.mockResolvedValue(proposalRow("draft"));

    const service = new ProposalsService();
    await service.create({ orgId: "org-1", estimateId: "estimate-1" });

    // Lane B: guarded updateMany — only pre-award statuses may move.
    expect(mockPrisma.project.updateMany).toHaveBeenCalledWith({
      where: {
        id: "project-1",
        orgId: "org-1",
        status: { in: expect.arrayContaining(["lead", "estimating", "on_hold"]) },
      },
      data: { status: "estimating" },
    });
    expect(mockPrisma.project.updateMany.mock.calls[0][0].where.status.in).not.toContain("awarded");
    expect(mockPrisma.project.update).not.toHaveBeenCalled();
  });

  it("moves declined proposals back to canonical estimating", async () => {
    mockPrisma.proposal.findFirst
      .mockResolvedValueOnce(proposalRow("sent"))
      .mockResolvedValueOnce(proposalRow("declined"));
    mockPrisma.proposal.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.proposalDelivery.create.mockResolvedValue({});

    const service = new ProposalsService();
    await service.reject("proposal-1", "org-1", "owner-1");

    // Lane B: guarded updateMany — only pre-award statuses may move.
    expect(mockPrisma.project.updateMany).toHaveBeenCalledWith({
      where: {
        id: "project-1",
        orgId: "org-1",
        status: { in: expect.arrayContaining(["lead", "estimating", "on_hold"]) },
      },
      data: { status: "estimating" },
    });
    expect(mockPrisma.project.updateMany.mock.calls[0][0].where.status.in).not.toContain("awarded");
    expect(mockPrisma.project.update).not.toHaveBeenCalled();
  });

  it("moves duplicated proposals to canonical estimating", async () => {
    const override = { name: "Demo Override Estimator", mobile: "812-555-0122", email: null };
    mockPrisma.proposal.findFirst
      .mockResolvedValueOnce({ ...proposalRow("sent"), estimatorOverrideJson: override })
      // The duplicate reloads the copy after copying the children.
      .mockResolvedValueOnce({ ...proposalRow("draft"), id: "proposal-2", estimatorOverrideJson: override, selections: [], allowances: [] });
    mockPrisma.proposal.create.mockResolvedValue({ ...proposalRow("draft"), id: "proposal-2" });

    const service = new ProposalsService();
    const duplicated = await service.duplicate("proposal-1", "org-1");

    // D10: the copy carries the estimator override, not the Settings default.
    expect(mockPrisma.proposal.create.mock.calls[0][0].data.estimatorOverrideJson).toEqual(override);
    expect(duplicated.estimatorOverride).toEqual(override);

    // Lane B: guarded updateMany — only pre-award statuses may move.
    expect(mockPrisma.project.updateMany).toHaveBeenCalledWith({
      where: {
        id: "project-1",
        orgId: "org-1",
        status: { in: expect.arrayContaining(["lead", "estimating", "on_hold"]) },
      },
      data: { status: "estimating" },
    });
    expect(mockPrisma.project.updateMany.mock.calls[0][0].where.status.in).not.toContain("awarded");
    expect(mockPrisma.project.update).not.toHaveBeenCalled();
  });

  // Lane B: send/reject/resend/duplicate/create must never un-award a
  // won project. The fake project store mirrors Prisma semantics:
  // update() writes unconditionally, updateMany() only when the
  // where-status predicate matches the stored status.
  function fakeProjectStore(initialStatus: string) {
    const store = { status: initialStatus };
    mockPrisma.project.update.mockImplementation(async ({ data }: any) => {
      store.status = data.status;
      return { id: "project-1", status: store.status };
    });
    mockPrisma.project.updateMany.mockImplementation(async ({ where, data }: any) => {
      const allowed: string[] | undefined = where?.status?.in;
      if (allowed && !allowed.includes(store.status)) return { count: 0 };
      if (where?.status && typeof where.status === "string" && where.status !== store.status) return { count: 0 };
      store.status = data.status;
      return { count: 1 };
    });
    return store;
  }

  it.each(["awarded", "won", "active", "completed", "archived"])(
    "rejecting a proposal does not un-award a %s project (Lane B)",
    async (projectStatus) => {
      const store = fakeProjectStore(projectStatus);
      mockPrisma.proposal.findFirst
        .mockResolvedValueOnce(proposalRow("sent"))
        .mockResolvedValueOnce(proposalRow("declined"));
      mockPrisma.proposal.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.proposalDelivery.create.mockResolvedValue({});

      await new ProposalsService().reject("proposal-1", "org-1", "owner-1");

      expect(store.status).toBe(projectStatus);
    },
  );

  it("duplicating a proposal does not un-award an awarded project (Lane B)", async () => {
    const store = fakeProjectStore("awarded");
    mockPrisma.proposal.findFirst
      .mockResolvedValueOnce(proposalRow("accepted"))
      .mockResolvedValueOnce({ ...proposalRow("draft"), id: "proposal-2", selections: [], allowances: [] });
    mockPrisma.proposal.create.mockResolvedValue({ ...proposalRow("draft"), id: "proposal-2" });

    await new ProposalsService().duplicate("proposal-1", "org-1");

    expect(store.status).toBe("awarded");
  });

  it("creating a proposal does not un-award an awarded project (Lane B)", async () => {
    const store = fakeProjectStore("awarded");
    mockPrisma.estimate.findFirst.mockResolvedValue({ id: "estimate-1", projectId: "project-1", orgId: "org-1", status: "ready", totalPrice: 800 });
    mockPrisma.proposal.create.mockResolvedValue(proposalRow("draft"));

    await new ProposalsService().create({ orgId: "org-1", estimateId: "estimate-1" });

    expect(store.status).toBe("awarded");
  });

  it("creating a proposal still moves a lead project to estimating (Lane B)", async () => {
    const store = fakeProjectStore("lead");
    mockPrisma.estimate.findFirst.mockResolvedValue({ id: "estimate-1", projectId: "project-1", orgId: "org-1", status: "ready", totalPrice: 800 });
    mockPrisma.proposal.create.mockResolvedValue(proposalRow("draft"));

    await new ProposalsService().create({ orgId: "org-1", estimateId: "estimate-1" });

    expect(store.status).toBe("estimating");
  });
});
