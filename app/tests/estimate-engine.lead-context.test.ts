const mockPrisma = {
  project: { findFirst: jest.fn() },
  estimate: { count: jest.fn(), create: jest.fn() },
  siteVisit: { findFirst: jest.fn() },
};

jest.mock("../db/client", () => ({ prisma: mockPrisma }));
jest.mock("../modules/cost-database/service", () => ({
  CostDatabaseService: jest.fn().mockImplementation(() => ({ getUnitCost: jest.fn() })),
}));
jest.mock("../modules/assemblies-database/service", () => ({
  AssembliesDatabaseService: jest.fn().mockImplementation(() => ({ getAssemblyUnitCost: jest.fn() })),
}));
jest.mock("../modules/athena-events/service", () => ({
  getDefaultAthenaEventService: jest.fn(() => ({
    publish: jest.fn().mockResolvedValue({ event: { type: "EstimateStarted", id: "event-1" } }),
  })),
}));

import { EstimateEngineService } from "../modules/estimate-engine/service";

describe("EstimateEngineService.create lead handoff context", () => {
  beforeEach(() => jest.clearAllMocks());

  it("carries budget/timeline/source/qualifiedAt/scope and the latest captured visit", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({
      id: "project-1",
      orgId: "org-1",
      status: "estimating",
      budgetAmount: "25000.00",
      timeline: "Spring 2027",
      source: "Referral",
      qualifiedAt: new Date("2026-12-22T12:00:00.000Z"),
      simpleScope: "Replace cabinets and counters.",
      jobType: "Remodel",
      siteAddress: "123 Main St",
    });
    mockPrisma.estimate.count.mockResolvedValue(0);
    mockPrisma.estimate.create.mockResolvedValue({
      id: "estimate-1",
      orgId: "org-1",
      projectId: "project-1",
      version: 1,
      status: "draft",
      overheadPct: 0,
      profitPct: 0,
      targetMarginPct: null,
      subtotalCost: 0,
      totalPrice: 0,
      taxPct: 0,
      taxAmount: 0,
    });
    mockPrisma.siteVisit.findFirst.mockResolvedValue({
      id: "visit-1",
      capturedAt: new Date("2026-12-21T15:00:00.000Z"),
      notes: "Cabinets are stock sizes.",
      measurementsJson: { squareFeet: 180 },
      missingInfoJson: ["Confirm countertop material."],
      aiQuestionsJson: ["Keep the existing sink location?"],
      confidenceScore: "82.00",
    });

    const result = await new EstimateEngineService().create({ projectId: "project-1", orgId: "org-1" });

    expect(result.leadContext).toEqual({
      budgetAmount: 25000,
      timeline: "Spring 2027",
      source: "Referral",
      qualifiedAt: "2026-12-22T12:00:00.000Z",
      simpleScope: "Replace cabinets and counters.",
      jobType: "Remodel",
      siteAddress: "123 Main St",
      latestSiteVisit: {
        id: "visit-1",
        capturedAt: "2026-12-21T15:00:00.000Z",
        notes: "Cabinets are stock sizes.",
        measurements: { squareFeet: 180 },
        missingInfo: ["Confirm countertop material."],
        aiQuestions: ["Keep the existing sink location?"],
        confidenceScore: 82,
      },
    });
    // Context only: creation writes no line items from visit findings.
    expect(mockPrisma.estimate.create.mock.calls[0][0].data).not.toHaveProperty("lineItems");
  });

  it("returns null facts for an unqualified lead with no captured visit", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({ id: "project-1", orgId: "org-1", status: "lead" });
    mockPrisma.estimate.count.mockResolvedValue(0);
    mockPrisma.estimate.create.mockResolvedValue({
      id: "estimate-1", orgId: "org-1", projectId: "project-1", version: 1, status: "draft",
      overheadPct: 0, profitPct: 0, targetMarginPct: null, subtotalCost: 0, totalPrice: 0, taxPct: 0, taxAmount: 0,
    });
    mockPrisma.siteVisit.findFirst.mockResolvedValue(null);

    const result = await new EstimateEngineService().create({ projectId: "project-1", orgId: "org-1" });
    expect(result.leadContext?.budgetAmount).toBeNull();
    expect(result.leadContext?.qualifiedAt).toBeNull();
    expect(result.leadContext?.latestSiteVisit).toBeNull();
  });
});
