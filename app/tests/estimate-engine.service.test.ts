const mockPrisma = {
  project: {
    findFirst: jest.fn(),
  },
  estimate: {
    count: jest.fn(),
    create: jest.fn(),
    findFirst: jest.fn(),
    findMany: jest.fn(),
    update: jest.fn(),
  },
  proposal: {
    updateMany: jest.fn(),
  },
  costItem: {
    findFirst: jest.fn(),
  },
  assembly: {
    findFirst: jest.fn(),
  },
  estimateLineItem: {
    aggregate: jest.fn(),
    create: jest.fn(),
    createMany: jest.fn(),
    findFirst: jest.fn(),
    findUnique: jest.fn(),
    delete: jest.fn(),
  },
  organization: {
    findUnique: jest.fn(),
  },
};

const mockCostDatabase = {
  getUnitCost: jest.fn(),
};

const mockAssembliesDatabase = {
  getAssemblyUnitCost: jest.fn(),
};

jest.mock("../db/client", () => ({ prisma: mockPrisma }));
jest.mock("../modules/cost-database/service", () => ({
  CostDatabaseService: jest.fn().mockImplementation(() => mockCostDatabase),
}));
jest.mock("../modules/assemblies-database/service", () => ({
  AssembliesDatabaseService: jest.fn().mockImplementation(() => mockAssembliesDatabase),
}));

import { EstimateEngineService } from "../modules/estimate-engine/service";
import { priceReviewRevision } from "../modules/estimate-engine/priceReviewRevision";

describe("EstimateEngineService", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("rejects non-finite/oversized money and percent fields before any write (Lane B)", async () => {
    const service = new EstimateEngineService();
    await expect(service.create({ orgId: "org-1", projectId: "project-1", overheadPct: Number.POSITIVE_INFINITY }))
      .rejects.toMatchObject({ statusCode: 400 });
    await expect(service.create({ orgId: "org-1", projectId: "project-1", overheadPct: 1000 }))
      .rejects.toMatchObject({ statusCode: 400 });
    await expect(service.addLineItem({
      estimateId: "estimate-1", orgId: "org-1", quantity: Number.POSITIVE_INFINITY,
      description: "Labor", unitOfMeasure: "HR", unitCost: 30, costType: "labor",
    })).rejects.toMatchObject({ statusCode: 400 });
    await expect(service.addLineItem({
      estimateId: "estimate-1", orgId: "org-1", quantity: 1,
      description: "Labor", unitOfMeasure: "HR", unitCost: 1e12, costType: "labor",
    })).rejects.toMatchObject({ statusCode: 400 });
    await expect(service.setPricingMode({ estimateId: "estimate-1", orgId: "org-1", mode: "markup", markupPct: 1000 }))
      .rejects.toMatchObject({ statusCode: 400 });
    await expect(service.updateEstimate({ estimateId: "estimate-1", orgId: "org-1", taxPct: Number.NaN }))
      .rejects.toMatchObject({ statusCode: 400 });
    expect(mockPrisma.estimate.create).not.toHaveBeenCalled();
    expect(mockPrisma.estimateLineItem.create).not.toHaveBeenCalled();
    expect(mockPrisma.estimate.update).not.toHaveBeenCalled();
  });

  it("snapshots unit cost when adding a line item and recalculates totals", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({ id: "project-1", orgId: "org-1" });
    mockPrisma.estimate.count.mockResolvedValue(0);
    mockPrisma.estimate.create.mockResolvedValue({
      id: "estimate-1",
      orgId: "org-1",
      projectId: "project-1",
      version: 1,
      status: "draft",
      overheadPct: 10,
      profitPct: 20,
      targetMarginPct: null,
      subtotalCost: 0,
      totalPrice: 0,
    });
    mockPrisma.costItem.findFirst.mockResolvedValue({
      id: "cost-item-1",
      orgId: "org-1",
      unitOfMeasure: "CY",
      name: "Excavation",
    });
    mockCostDatabase.getUnitCost.mockResolvedValue({ priced: true, totalUnitCost: 12.5 });
    mockPrisma.estimateLineItem.aggregate.mockResolvedValue({ _max: { sortOrder: 0 } });
    mockPrisma.estimateLineItem.create.mockResolvedValue({
      id: "line-1",
      estimateId: "estimate-1",
      costItemId: "cost-item-1",
      assemblyId: null,
      description: "Excavation",
      quantity: 2,
      unitOfMeasure: "CY",
      unitCost: 12.5,
      lineCost: 25,
      sortOrder: 1,
    });
    mockPrisma.estimate.findFirst.mockResolvedValue({
      id: "estimate-1",
      orgId: "org-1",
      projectId: "project-1",
      version: 1,
      status: "draft",
      overheadPct: 10,
      profitPct: 20,
      targetMarginPct: null,
      subtotalCost: 0,
      totalPrice: 0,
      lineItems: [{ lineCost: 25 }],
    });
    mockPrisma.estimate.update.mockResolvedValue({
      id: "estimate-1",
      orgId: "org-1",
      projectId: "project-1",
      version: 1,
      status: "draft",
      overheadPct: 10,
      profitPct: 20,
      targetMarginPct: null,
      subtotalCost: 25,
      totalPrice: 33,
    });

    const service = new EstimateEngineService();
    const lineItem = await service.addLineItem({
      estimateId: "estimate-1",
      orgId: "org-1",
      costItemId: "cost-item-1",
      quantity: 2,
    });

    expect(lineItem.unitCost).toBe(12.5);
    expect(lineItem.lineCost).toBe(25);
    expect(mockPrisma.estimate.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "estimate-1" },
        data: expect.objectContaining({ subtotalCost: 25, totalPrice: 33 }),
      })
    );
  });

  it("uses sourceKey to make idempotent line insertion replay-safe", async () => {
    mockPrisma.costItem.findFirst.mockResolvedValue({
      id: "cost-item-1",
      orgId: "org-1",
      unitOfMeasure: "EA",
      name: "Panel replacement",
    });
    mockCostDatabase.getUnitCost.mockResolvedValue({ priced: true, totalUnitCost: 250 });
    mockPrisma.estimateLineItem.aggregate.mockResolvedValue({ _max: { sortOrder: 3 } });
    mockPrisma.estimateLineItem.createMany.mockResolvedValue({ count: 0 });
    mockPrisma.estimateLineItem.findFirst.mockResolvedValue({
      id: "line-existing",
      estimateId: "estimate-1",
      costItemId: "cost-item-1",
      assemblyId: null,
      description: "Panel replacement",
      quantity: 1,
      unitOfMeasure: "EA",
      unitCost: 250,
      lineCost: 250,
      sortOrder: 4,
      sourceKey: "ai-estimator:v1:abc",
    });
    mockPrisma.estimate.findFirst.mockResolvedValue({
      id: "estimate-1",
      orgId: "org-1",
      projectId: "project-1",
      version: 1,
      status: "draft",
      overheadPct: 0,
      profitPct: 0,
      targetMarginPct: null,
      subtotalCost: 250,
      totalPrice: 250,
      lineItems: [{ lineCost: 250 }],
    });

    const lineItem = await new EstimateEngineService().addLineItem({
      estimateId: "estimate-1",
      orgId: "org-1",
      costItemId: "cost-item-1",
      quantity: 1,
      description: "Panel replacement",
      sourceKey: "ai-estimator:v1:abc",
    });

    expect(mockPrisma.estimateLineItem.createMany).toHaveBeenCalledWith({
      data: expect.objectContaining({ sourceKey: "ai-estimator:v1:abc" }),
      skipDuplicates: true,
    });
    expect(mockPrisma.estimate.update).not.toHaveBeenCalled();
    expect(lineItem.id).toBe("line-existing");
    expect(lineItem.sourceKey).toBe("ai-estimator:v1:abc");
  });

  it("recalculates totals after the first sourceKey-backed line insertion", async () => {
    mockPrisma.costItem.findFirst.mockResolvedValue({
      id: "cost-item-1",
      orgId: "org-1",
      unitOfMeasure: "EA",
      name: "Panel replacement",
    });
    mockCostDatabase.getUnitCost.mockResolvedValue({ priced: true, totalUnitCost: 250 });
    mockPrisma.estimateLineItem.aggregate.mockResolvedValue({ _max: { sortOrder: 3 } });
    mockPrisma.estimateLineItem.createMany.mockResolvedValue({ count: 1 });
    mockPrisma.estimateLineItem.findFirst.mockResolvedValue({
      id: "line-new",
      estimateId: "estimate-1",
      costItemId: "cost-item-1",
      assemblyId: null,
      description: "Panel replacement",
      quantity: 1,
      unitOfMeasure: "EA",
      unitCost: 250,
      lineCost: 250,
      sortOrder: 4,
      sourceKey: "ai-estimator:v1:first",
    });
    mockPrisma.estimate.findFirst.mockResolvedValue({
      id: "estimate-1",
      orgId: "org-1",
      projectId: "project-1",
      version: 1,
      status: "draft",
      overheadPct: 0,
      profitPct: 0,
      targetMarginPct: null,
      subtotalCost: 250,
      totalPrice: 250,
      lineItems: [{ lineCost: 250 }],
    });
    mockPrisma.estimate.update.mockResolvedValue({
      id: "estimate-1",
      orgId: "org-1",
      projectId: "project-1",
      version: 1,
      status: "draft",
      overheadPct: 0,
      profitPct: 0,
      targetMarginPct: null,
      subtotalCost: 250,
      totalPrice: 250,
    });

    const lineItem = await new EstimateEngineService().addLineItem({
      estimateId: "estimate-1",
      orgId: "org-1",
      costItemId: "cost-item-1",
      quantity: 1,
      description: "Panel replacement",
      sourceKey: "ai-estimator:v1:first",
    });

    expect(mockPrisma.estimateLineItem.createMany).toHaveBeenCalledWith({
      data: expect.objectContaining({ sourceKey: "ai-estimator:v1:first", sortOrder: 4 }),
      skipDuplicates: true,
    });
    expect(mockPrisma.estimate.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "estimate-1" },
        data: expect.objectContaining({ subtotalCost: 250, totalPrice: 250 }),
      })
    );
    expect(lineItem.id).toBe("line-new");
  });

  it("applies the org default labor rate to a custom labor line without a unit cost", async () => {
    mockPrisma.estimate.findFirst.mockResolvedValue({
      id: "estimate-1",
      orgId: "org-1",
      projectId: "project-1",
      version: 1,
      status: "draft",
      overheadPct: 0,
      profitPct: 0,
      targetMarginPct: null,
      taxPct: 0,
      subtotalCost: 0,
      totalPrice: 0,
      lineItems: [{ lineCost: 120 }],
    });
    mockPrisma.organization.findUnique.mockResolvedValue({ defaultLaborRate: 40, defaultMarkupPercent: null });
    mockPrisma.estimateLineItem.aggregate.mockResolvedValue({ _max: { sortOrder: 0 } });
    mockPrisma.estimateLineItem.create.mockResolvedValue({
      id: "line-1",
      estimateId: "estimate-1",
      costItemId: null,
      assemblyId: null,
      description: "Punch-list touch-ups",
      quantity: 3,
      unitOfMeasure: "HR",
      unitCost: 40,
      lineCost: 120,
      sortOrder: 1,
      section: "General",
      costType: "labor",
      taxable: false,
    });
    mockPrisma.estimate.update.mockResolvedValue({
      id: "estimate-1",
      orgId: "org-1",
      projectId: "project-1",
      version: 1,
      status: "draft",
      overheadPct: 0,
      profitPct: 0,
      targetMarginPct: null,
      subtotalCost: 120,
      totalPrice: 120,
    });

    const lineItem = await new EstimateEngineService().addLineItem({
      estimateId: "estimate-1",
      orgId: "org-1",
      description: "Punch-list touch-ups",
      quantity: 3,
      unitOfMeasure: "HR",
      costType: "labor",
    });

    expect(mockPrisma.organization.findUnique).toHaveBeenCalledWith({
      where: { id: "org-1" },
      select: { defaultLaborRate: true, defaultMarkupPercent: true },
    });
    expect(mockPrisma.estimateLineItem.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ unitCost: 40, lineCost: 120, costType: "labor" }) })
    );
    expect(lineItem.unitCost).toBe(40);
    expect(lineItem.lineCost).toBe(120);
  });

  it("rejects a custom labor line without a unit cost when no default labor rate is configured", async () => {
    mockPrisma.estimate.findFirst.mockResolvedValue({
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
      lineItems: [],
    });
    mockPrisma.organization.findUnique.mockResolvedValue(null);

    await expect(
      new EstimateEngineService().addLineItem({
        estimateId: "estimate-1",
        orgId: "org-1",
        description: "Punch-list touch-ups",
        quantity: 3,
        unitOfMeasure: "HR",
        costType: "labor",
      })
    ).rejects.toThrow("default labor rate in Settings > Pricing");
    expect(mockPrisma.estimateLineItem.create).not.toHaveBeenCalled();
  });

  it("rejects a custom labor line without a unit cost when its unit is not hourly", async () => {
    mockPrisma.estimate.findFirst.mockResolvedValue({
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
      lineItems: [],
    });
    mockPrisma.organization.findUnique.mockResolvedValue({ defaultLaborRate: 40, defaultMarkupPercent: null });

    await expect(
      new EstimateEngineService().addLineItem({
        estimateId: "estimate-1",
        orgId: "org-1",
        description: "Floor prep",
        quantity: 100,
        unitOfMeasure: "SF",
        costType: "labor",
      })
    ).rejects.toThrow("non-hourly unit");
    // The per-hour default is never even read for a non-hourly unit.
    expect(mockPrisma.organization.findUnique).not.toHaveBeenCalled();
    expect(mockPrisma.estimateLineItem.create).not.toHaveBeenCalled();
  });

  it("treats a negative stored default labor rate as unset", async () => {
    mockPrisma.estimate.findFirst.mockResolvedValue({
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
      lineItems: [],
    });
    mockPrisma.organization.findUnique.mockResolvedValue({ defaultLaborRate: -40, defaultMarkupPercent: null });

    await expect(
      new EstimateEngineService().addLineItem({
        estimateId: "estimate-1",
        orgId: "org-1",
        description: "Punch-list touch-ups",
        quantity: 3,
        unitOfMeasure: "HR",
        costType: "labor",
      })
    ).rejects.toThrow("default labor rate in Settings > Pricing");
    expect(mockPrisma.estimateLineItem.create).not.toHaveBeenCalled();
  });

  it("still requires an explicit unit cost for custom non-labor lines", async () => {
    mockPrisma.estimate.findFirst.mockResolvedValue({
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
      lineItems: [],
    });

    await expect(
      new EstimateEngineService().addLineItem({
        estimateId: "estimate-1",
        orgId: "org-1",
        description: "Primer",
        quantity: 1,
        unitOfMeasure: "GAL",
        costType: "material",
      })
    ).rejects.toThrow("Custom estimate lines require description, unit of measure, and unit cost");
    expect(mockPrisma.organization.findUnique).not.toHaveBeenCalled();
    expect(mockPrisma.estimateLineItem.create).not.toHaveBeenCalled();
  });

  it("keeps an explicit unit cost ahead of the org default labor rate", async () => {
    mockPrisma.estimate.findFirst.mockResolvedValue({
      id: "estimate-1",
      orgId: "org-1",
      projectId: "project-1",
      version: 1,
      status: "draft",
      overheadPct: 0,
      profitPct: 0,
      targetMarginPct: null,
      taxPct: 0,
      subtotalCost: 0,
      totalPrice: 0,
      lineItems: [{ lineCost: 150 }],
    });
    mockPrisma.estimateLineItem.aggregate.mockResolvedValue({ _max: { sortOrder: 0 } });
    mockPrisma.estimateLineItem.create.mockResolvedValue({
      id: "line-1",
      estimateId: "estimate-1",
      costItemId: null,
      assemblyId: null,
      description: "Window cleaning",
      quantity: 3,
      unitOfMeasure: "HR",
      unitCost: 50,
      lineCost: 150,
      sortOrder: 1,
      section: "General",
      costType: "labor",
      taxable: false,
    });
    mockPrisma.estimate.update.mockResolvedValue({
      id: "estimate-1",
      orgId: "org-1",
      projectId: "project-1",
      version: 1,
      status: "draft",
      overheadPct: 0,
      profitPct: 0,
      targetMarginPct: null,
      subtotalCost: 150,
      totalPrice: 150,
    });

    const lineItem = await new EstimateEngineService().addLineItem({
      estimateId: "estimate-1",
      orgId: "org-1",
      description: "Window cleaning",
      quantity: 3,
      unitOfMeasure: "HR",
      unitCost: 50,
      costType: "labor",
    });

    expect(mockPrisma.organization.findUnique).not.toHaveBeenCalled();
    expect(lineItem.unitCost).toBe(50);
  });

  it("starts a new estimate at 0% markup even when an org default markup is configured (issue #1395)", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({ id: "project-1", orgId: "org-1" });
    mockPrisma.estimate.count.mockResolvedValue(0);
    mockPrisma.organization.findUnique.mockResolvedValue({ defaultLaborRate: 40, defaultMarkupPercent: 15 });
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
    });

    const estimate = await new EstimateEngineService().create({ orgId: "org-1", projectId: "project-1" });

    // Owner decision Dec 11, 2026: the org default is offered as a
    // one-tap prompt value in the builder, never seeded silently.
    expect(mockPrisma.estimate.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ profitPct: 0 }) })
    );
    expect(estimate.profitPct).toBe(0);
  });

  it("starts a new estimate with zero markup when no default markup is configured", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({ id: "project-1", orgId: "org-1" });
    mockPrisma.estimate.count.mockResolvedValue(2);
    mockPrisma.organization.findUnique.mockResolvedValue(null);
    mockPrisma.estimate.create.mockResolvedValue({
      id: "estimate-3",
      orgId: "org-1",
      projectId: "project-1",
      version: 3,
      status: "draft",
      overheadPct: 0,
      profitPct: 0,
      targetMarginPct: null,
      subtotalCost: 0,
      totalPrice: 0,
    });

    await new EstimateEngineService().create({ orgId: "org-1", projectId: "project-1" });

    expect(mockPrisma.estimate.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ profitPct: 0 }) })
    );
  });

  it("starts a new estimate with zero markup when the stored default markup is negative", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({ id: "project-1", orgId: "org-1" });
    mockPrisma.estimate.count.mockResolvedValue(2);
    mockPrisma.organization.findUnique.mockResolvedValue({ defaultLaborRate: 40, defaultMarkupPercent: -150 });
    mockPrisma.estimate.create.mockResolvedValue({
      id: "estimate-3",
      orgId: "org-1",
      projectId: "project-1",
      version: 3,
      status: "draft",
      overheadPct: 0,
      profitPct: 0,
      targetMarginPct: null,
      subtotalCost: 0,
      totalPrice: 0,
    });

    await new EstimateEngineService().create({ orgId: "org-1", projectId: "project-1" });

    // A negative stored markup is never applied — a new estimate starts
    // at 0% regardless of the stored org default (issue #1395).
    expect(mockPrisma.estimate.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ profitPct: 0 }) })
    );
  });

  it("finalizes an estimate after recalculating totals", async () => {
    mockPrisma.estimate.findFirst.mockResolvedValue({
      id: "estimate-1",
      orgId: "org-1",
      projectId: "project-1",
      version: 1,
      status: "draft",
      overheadPct: 10,
      profitPct: 20,
      targetMarginPct: null,
      subtotalCost: 25,
      totalPrice: 33,
      exclusionsReviewedAt: new Date("2026-11-23T12:00:00.000Z"),
      priceSourcesReviewedAt: new Date("2026-11-23T12:00:00.000Z"),
      priceSourcesReviewedRevision: priceReviewRevision([{ quantity: 0, unitOfMeasure: "", unitCost: 0, lineCost: 25 }]),
      lineItems: [{ lineCost: 25 }],
    });
    mockPrisma.estimate.update
      .mockResolvedValueOnce({
        id: "estimate-1",
        orgId: "org-1",
        projectId: "project-1",
        version: 1,
        status: "draft",
        overheadPct: 10,
        profitPct: 20,
        targetMarginPct: null,
        subtotalCost: 25,
        totalPrice: 33,
      })
      .mockResolvedValueOnce({
        id: "estimate-1",
        orgId: "org-1",
        projectId: "project-1",
        version: 1,
        status: "ready",
        overheadPct: 10,
        profitPct: 20,
        targetMarginPct: null,
        subtotalCost: 25,
        totalPrice: 33,
      });

    const service = new EstimateEngineService();
    const estimate = await service.finalize("estimate-1", "org-1");

    expect(estimate.status).toBe("ready");
    expect(mockPrisma.estimate.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "estimate-1" },
        data: { status: "ready" },
      })
    );
    expect(mockPrisma.proposal.updateMany).toHaveBeenCalledWith({
      where: { estimateId: "estimate-1", finalPrice: null, priceLow: null, priceHigh: null },
      data: { finalPrice: 33 },
    });
  });

  it("refuses to finalize when exclusions have not been reviewed", async () => {
    mockPrisma.estimate.findFirst.mockResolvedValue({
      id: "estimate-1",
      orgId: "org-1",
      projectId: "project-1",
      version: 1,
      status: "draft",
      overheadPct: 10,
      profitPct: 20,
      targetMarginPct: null,
      subtotalCost: 25,
      totalPrice: 33,
      exclusionsReviewedAt: null,
      priceSourcesReviewedAt: new Date("2026-11-23T12:00:00.000Z"),
      priceSourcesReviewedRevision: priceReviewRevision([{ quantity: 0, unitOfMeasure: "", unitCost: 0, lineCost: 25 }]),
      lineItems: [{ lineCost: 25 }],
    });
    mockPrisma.estimate.update.mockResolvedValue({
      id: "estimate-1",
      orgId: "org-1",
      projectId: "project-1",
      version: 1,
      status: "draft",
      overheadPct: 10,
      profitPct: 20,
      targetMarginPct: null,
      subtotalCost: 25,
      totalPrice: 33,
    });

    await expect(new EstimateEngineService().finalize("estimate-1", "org-1")).rejects.toThrow(
      /cannot be finalized until exclusions has been reviewed/
    );
    expect(mockPrisma.estimate.update).not.toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: "ready" } })
    );
  });

  it("refuses to finalize when price sources have not been reviewed", async () => {
    mockPrisma.estimate.findFirst.mockResolvedValue({
      id: "estimate-1",
      orgId: "org-1",
      projectId: "project-1",
      version: 1,
      status: "draft",
      overheadPct: 10,
      profitPct: 20,
      targetMarginPct: null,
      subtotalCost: 25,
      totalPrice: 33,
      exclusionsReviewedAt: new Date("2026-11-23T12:00:00.000Z"),
      priceSourcesReviewedAt: null,
      lineItems: [{ lineCost: 25 }],
    });
    mockPrisma.estimate.update.mockResolvedValue({
      id: "estimate-1",
      orgId: "org-1",
      projectId: "project-1",
      version: 1,
      status: "draft",
      overheadPct: 10,
      profitPct: 20,
      targetMarginPct: null,
      subtotalCost: 25,
      totalPrice: 33,
    });

    await expect(new EstimateEngineService().finalize("estimate-1", "org-1")).rejects.toThrow(
      /cannot be finalized until price sources has been reviewed/
    );
  });

  it("finalizes a $0 estimate with no line items once the checklist is complete", async () => {
    // Decision 22-B (Billy's word 2026-11-23): no line-count gate —
    // a $0 estimate finalizes once the review attestations are set.
    mockPrisma.estimate.findFirst.mockResolvedValue({
      id: "estimate-1",
      orgId: "org-1",
      projectId: "project-1",
      version: 1,
      status: "draft",
      overheadPct: 10,
      profitPct: 20,
      targetMarginPct: null,
      subtotalCost: 0,
      totalPrice: 0,
      exclusionsReviewedAt: new Date("2026-11-23T12:00:00.000Z"),
      priceSourcesReviewedAt: new Date("2026-11-23T12:00:00.000Z"),
      priceSourcesReviewedRevision: priceReviewRevision([]),
      lineItems: [],
    });
    mockPrisma.estimate.update
      .mockResolvedValueOnce({
        id: "estimate-1",
        orgId: "org-1",
        projectId: "project-1",
        version: 1,
        status: "draft",
        overheadPct: 10,
        profitPct: 20,
        targetMarginPct: null,
        subtotalCost: 0,
        totalPrice: 0,
      })
      .mockResolvedValueOnce({
        id: "estimate-1",
        orgId: "org-1",
        projectId: "project-1",
        version: 1,
        status: "ready",
        overheadPct: 10,
        profitPct: 20,
        targetMarginPct: null,
        subtotalCost: 0,
        totalPrice: 0,
      });

    const estimate = await new EstimateEngineService().finalize("estimate-1", "org-1");

    expect(estimate.status).toBe("ready");
    expect(estimate.totalPrice).toBe(0);
    expect(mockPrisma.proposal.updateMany).toHaveBeenCalledWith({
      where: { estimateId: "estimate-1", finalPrice: null, priceLow: null, priceHigh: null },
      data: { finalPrice: 0 },
    });
  });

  it("records and clears review checklist attestations on draft update", async () => {
    const draftRow = {
      id: "estimate-1",
      orgId: "org-1",
      projectId: "project-1",
      version: 1,
      status: "draft",
      overheadPct: 10,
      profitPct: 0,
      targetMarginPct: null,
      subtotalCost: 0,
      totalPrice: 0,
      lineItems: [],
    };
    mockPrisma.estimate.findFirst.mockResolvedValue(draftRow);
    mockPrisma.estimate.update.mockResolvedValue(draftRow);

    const service = new EstimateEngineService();
    await service.updateEstimate({ estimateId: "estimate-1", orgId: "org-1", exclusionsReviewed: true, priceSourcesReviewed: false });

    expect(mockPrisma.estimate.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "estimate-1" },
        data: expect.objectContaining({ exclusionsReviewedAt: expect.any(Date), priceSourcesReviewedAt: null }),
      })
    );
  });

  it("duplicates an estimate into the next draft version with copied line items", async () => {
    mockPrisma.estimate.findFirst
      .mockResolvedValueOnce({
        id: "estimate-1",
        orgId: "org-1",
        projectId: "project-1",
        version: 1,
        status: "sent",
        overheadPct: 10,
        profitPct: 20,
        targetMarginPct: null,
        subtotalCost: 25,
        totalPrice: 33,
        lineItems: [
          {
            costItemId: "cost-item-1",
            assemblyId: null,
            description: "Excavation",
            quantity: 2,
            unitOfMeasure: "CY",
            unitCost: 12.5,
            lineCost: 25,
            sortOrder: 1,
          },
        ],
      })
      .mockResolvedValueOnce({
        id: "estimate-2",
        orgId: "org-1",
        projectId: "project-1",
        version: 2,
        status: "draft",
        overheadPct: 10,
        profitPct: 20,
        targetMarginPct: null,
        subtotalCost: 25,
        totalPrice: 33,
        lineItems: [
          {
            id: "line-2",
            estimateId: "estimate-2",
            costItemId: "cost-item-1",
            assemblyId: null,
            description: "Excavation",
            quantity: 2,
            unitOfMeasure: "CY",
            unitCost: 12.5,
            lineCost: 25,
            sortOrder: 1,
          },
        ],
      });
    mockPrisma.estimate.count.mockResolvedValue(1);
    mockPrisma.estimate.create.mockResolvedValue({
      id: "estimate-2",
      orgId: "org-1",
      projectId: "project-1",
      version: 2,
      status: "draft",
      overheadPct: 10,
      profitPct: 20,
      targetMarginPct: null,
      subtotalCost: 25,
      totalPrice: 33,
    });

    const service = new EstimateEngineService();
    const duplicate = await service.duplicateFromVersion("estimate-1", "org-1");

    expect(mockPrisma.estimate.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          projectId: "project-1",
          version: 2,
          status: "draft",
          lineItems: {
            create: [
              expect.objectContaining({
                description: "Excavation",
                quantity: 2,
                lineCost: 25,
              }),
            ],
          },
        }),
      })
    );
    expect(duplicate.version).toBe(2);
    expect(duplicate.status).toBe("draft");
    expect(duplicate.lineItems).toHaveLength(1);
  });
});

describe("EstimateEngineService.createStatedTotal", () => {
  // Stated-total path (fix-list item 17, part 2; design
  // docs/athena/roadmap/stated-total-estimate-design.md §3, §7, §8).
  // The Crowell numbers are the design's worked case (Billy's word,
  // Dec 3, 2026): 7 lines summing to exactly $700.00, touch-ups 3.875
  // hrs × $40 = $155 with the contractor-named $75 plug.
  const CROWELL_SCOPE = [
    "1. Bathtub deep cleaning (cleaning only)",
    "2. New flooring cleanup, vacuum + damp-mop, ~600 SF",
    "3. Cabinet painting, one 4-ft cabinet, prime + paint white",
    "4. Window cleaning, 11 windows inside/out",
    "5. Paint touch-ups and caulking (up to 5 labor hrs)",
    "6. Final detail cleaning",
    "7. Garage door wall switch + remotes, install + sync + test",
  ].join("\n");
  const CROWELL_LINE_COSTS = [120, 80, 60, 165, 155, 80, 40];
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
    { clauseIndex: 1, quantity: 3, unitOfMeasure: "HR", unitCost: 40 },
    { clauseIndex: 2, quantity: 2, unitOfMeasure: "HR", unitCost: 40 },
    { clauseIndex: 3, quantity: 1.5, unitOfMeasure: "HR", unitCost: 40 },
    { clauseIndex: 4, quantity: 11, unitOfMeasure: "EA", unitCost: 15 },
    { clauseIndex: 5, quantity: 3.875, unitOfMeasure: "HR", unitCost: 40 },
    { clauseIndex: 6, quantity: 2, unitOfMeasure: "HR", unitCost: 40 },
    { clauseIndex: 7, quantity: 1, unitOfMeasure: "HR", unitCost: 40 },
  ];
  const CROWELL_PLUG = {
    clauseIndex: 5,
    amount: 75,
    reason: "Contractor-named plug: touch-ups absorb the $75 remainder so the lines sum to the $700 stated total.",
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  function mockCrowellReads() {
    const lineRows = CROWELL_LINES.map((line, index) => ({
      id: `line-${index + 1}`,
      estimateId: "estimate-1",
      costItemId: null,
      assemblyId: null,
      description: CROWELL_DESCRIPTIONS[index],
      quantity: line.quantity,
      unitOfMeasure: line.unitOfMeasure,
      unitCost: line.unitCost,
      lineCost: CROWELL_LINE_COSTS[index],
      costType: "labor",
      sortOrder: index + 1,
      sourceKey: `athena:stated-total:v1:estimate-1:${index + 1}`,
      taxable: false,
    }));
    mockPrisma.estimate.findFirst.mockResolvedValue({
      id: "estimate-1",
      orgId: "org-1",
      projectId: "project-1",
      version: 1,
      status: "draft",
      overheadPct: 0,
      profitPct: 0,
      targetMarginPct: null,
      subtotalCost: 700,
      totalPrice: 700,
      taxPct: 0,
      taxAmount: 0,
      exclusionsReviewedAt: null,
      priceSourcesReviewedAt: null,
      pricingBasis: "stated-total",
      statedTotal: 700,
      lineItems: lineRows,
    });
    mockPrisma.estimate.update.mockResolvedValue({
      id: "estimate-1",
      orgId: "org-1",
      projectId: "project-1",
      version: 1,
      status: "draft",
      overheadPct: 0,
      profitPct: 0,
      targetMarginPct: null,
      subtotalCost: 700,
      totalPrice: 700,
      pricingBasis: "stated-total",
      statedTotal: 700,
    });
    mockPrisma.estimateLineItem.aggregate.mockResolvedValue({ _max: { sortOrder: 0 } });
    // Source-keyed lines take the idempotent insert path: createMany
    // with skipDuplicates, then a findFirst reconciliation per line.
    mockPrisma.estimateLineItem.createMany.mockResolvedValue({ count: 1 });
    mockPrisma.estimateLineItem.findFirst.mockImplementation(
      async ({ where }: { where: { estimateId: string; sourceKey: string } }) => ({
        id: `line-${where.sourceKey}`,
        estimateId: where.estimateId,
        costItemId: null,
        assemblyId: null,
        description: "reconciled line",
        quantity: 1,
        unitOfMeasure: "HR",
        unitCost: 40,
        lineCost: 40,
        costType: "labor",
        sortOrder: 1,
        sourceKey: where.sourceKey,
        taxable: false,
      }),
    );
    mockPrisma.estimateLineItem.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
      id: `line-${data.sourceKey}`,
      ...data,
      sortOrder: 1,
      taxable: false,
    }));
  }

  it("creates the Crowell draft: 7 owner-stated lines summing to $700, variance $0", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({ id: "project-1", orgId: "org-1", simpleScope: null });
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
      pricingBasis: "stated-total",
      statedTotal: 700,
    });
    mockCrowellReads();

    const service = new EstimateEngineService();
    const result = await service.createStatedTotal({
      orgId: "org-1",
      projectId: "project-1",
      statedTotal: { amount: 700, currency: "USD" },
      scopeText: CROWELL_SCOPE,
      lines: CROWELL_LINES,
      plugLine: CROWELL_PLUG,
      statedBy: "user-1",
      statedAt: "2026-12-03T00:00:00.000Z",
    });

    expect(result.estimate.pricingBasis).toBe("stated-total");
    expect(result.estimate.statedTotal).toBe(700);
    expect(result.variance).toEqual({ stated: 700, sum: 700, difference: 0 });
    expect(result.lines).toHaveLength(7);
    expect(result.lines.map((line) => line.lineCost)).toEqual(CROWELL_LINE_COSTS);
    expect(result.lines.map((line) => line.clauseIndex)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    const touchUps = result.lines.find((line) => line.clauseIndex === 5);
    expect(touchUps?.quantity).toBe(3.875);
    expect(touchUps?.plug).toEqual({ amount: 75, reason: CROWELL_PLUG.reason });
    expect(result.statedTotal).toEqual({
      amount: 700,
      currency: "USD",
      statedBy: "user-1",
      statedAt: "2026-12-03T00:00:00.000Z",
    });
    expect(mockPrisma.estimate.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ pricingBasis: "stated-total", statedTotal: 700, projectId: "project-1" }),
      }),
    );
    // Owner-stated lines have null catalog refs and the stated-total
    // source key; no catalog pricing is consulted. The source-keyed
    // insert is idempotent (createMany + skipDuplicates).
    expect(mockPrisma.estimateLineItem.createMany).toHaveBeenCalledTimes(7);
    for (const call of mockPrisma.estimateLineItem.createMany.mock.calls) {
      const data = call[0].data as Record<string, unknown>;
      expect(call[0].skipDuplicates).toBe(true);
      expect(data.costItemId).toBeUndefined();
      expect(data.assemblyId).toBeUndefined();
      expect(String(data.sourceKey)).toMatch(/^athena:stated-total:v1:estimate-1:[1-7]$/);
    }
    expect(mockPrisma.estimateLineItem.create).not.toHaveBeenCalled();
    expect(mockCostDatabase.getUnitCost).not.toHaveBeenCalled();
  });

  it("falls back to the project's stored simpleScope when no scope text is pasted", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({ id: "project-1", orgId: "org-1", simpleScope: CROWELL_SCOPE });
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
      pricingBasis: "stated-total",
      statedTotal: 700,
    });
    mockCrowellReads();

    const result = await new EstimateEngineService().createStatedTotal({
      orgId: "org-1",
      projectId: "project-1",
      statedTotal: { amount: 700, currency: "USD" },
      lines: CROWELL_LINES,
      plugLine: CROWELL_PLUG,
    });

    expect(result.lines).toHaveLength(7);
    expect(result.variance.difference).toBe(0);
  });

  it("refuses a variance creation and writes nothing: no estimate, no lines", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({ id: "project-1", orgId: "org-1", simpleScope: CROWELL_SCOPE });

    await expect(
      new EstimateEngineService().createStatedTotal({
        orgId: "org-1",
        projectId: "project-1",
        statedTotal: { amount: 700, currency: "USD" },
        scopeText: CROWELL_SCOPE,
        // As first dictated: touch-ups 2 hrs × $40 = $80, lines sum $625.
        lines: CROWELL_LINES.map((line) => (line.clauseIndex === 5 ? { ...line, quantity: 2 } : line)),
      }),
    ).rejects.toThrow(/variance \$75\.00/);
    expect(mockPrisma.estimate.create).not.toHaveBeenCalled();
    expect(mockPrisma.estimateLineItem.createMany).not.toHaveBeenCalled();
    expect(mockPrisma.estimateLineItem.create).not.toHaveBeenCalled();
    expect(mockPrisma.estimate.count).not.toHaveBeenCalled();
  });

  it("refuses a line naming a scope clause the parsed scope does not contain", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({ id: "project-1", orgId: "org-1", simpleScope: CROWELL_SCOPE });

    await expect(
      new EstimateEngineService().createStatedTotal({
        orgId: "org-1",
        projectId: "project-1",
        statedTotal: { amount: 700, currency: "USD" },
        scopeText: CROWELL_SCOPE,
        lines: [{ clauseIndex: 9, quantity: 1, unitOfMeasure: "HR", unitCost: 40 }],
      }),
    ).rejects.toThrow(/does not contain/);
    expect(mockPrisma.estimate.create).not.toHaveBeenCalled();
  });

  it("finalizes a stated-total estimate whose lines still sum to the stated total", async () => {
    mockPrisma.estimate.findFirst.mockResolvedValue({
      id: "estimate-1",
      orgId: "org-1",
      projectId: "project-1",
      version: 1,
      status: "draft",
      overheadPct: 0,
      profitPct: 0,
      targetMarginPct: null,
      subtotalCost: 700,
      totalPrice: 700,
      exclusionsReviewedAt: new Date("2026-12-03T12:00:00.000Z"),
      priceSourcesReviewedAt: new Date("2026-12-03T12:00:00.000Z"),
      priceSourcesReviewedRevision: priceReviewRevision([{ quantity: 0, unitOfMeasure: "", unitCost: 0, lineCost: 700 }]),
      pricingBasis: "stated-total",
      statedTotal: 700,
      lineItems: [{ lineCost: 700 }],
    });
    mockPrisma.estimate.update
      .mockResolvedValueOnce({
        id: "estimate-1",
        orgId: "org-1",
        projectId: "project-1",
        version: 1,
        status: "draft",
        overheadPct: 0,
        profitPct: 0,
        targetMarginPct: null,
        subtotalCost: 700,
        totalPrice: 700,
        pricingBasis: "stated-total",
        statedTotal: 700,
      })
      .mockResolvedValueOnce({
        id: "estimate-1",
        orgId: "org-1",
        projectId: "project-1",
        version: 1,
        status: "ready",
        overheadPct: 0,
        profitPct: 0,
        targetMarginPct: null,
        subtotalCost: 700,
        totalPrice: 700,
        pricingBasis: "stated-total",
        statedTotal: 700,
      });

    const estimate = await new EstimateEngineService().finalize("estimate-1", "org-1");
    expect(estimate.status).toBe("ready");
    expect(estimate.pricingBasis).toBe("stated-total");
    expect(estimate.statedTotal).toBe(700);
  });

  it("refuses manual markup/overhead/tax layered onto a stated-total draft, but allows zeroing", async () => {
    const statedRow = {
      id: "estimate-1",
      orgId: "org-1",
      projectId: "project-1",
      version: 1,
      status: "draft",
      overheadPct: 0,
      profitPct: 0,
      targetMarginPct: null,
      subtotalCost: 700,
      totalPrice: 700,
      taxPct: 0,
      taxAmount: 0,
      pricingBasis: "stated-total",
      statedTotal: 700,
      lineItems: [{ lineCost: 700 }],
    };
    mockPrisma.estimate.findFirst.mockResolvedValue(statedRow);
    mockPrisma.estimate.update.mockResolvedValue(statedRow);
    const service = new EstimateEngineService();

    await expect(service.setPricingMode({ estimateId: "estimate-1", orgId: "org-1", mode: "markup", markupPct: 20 }))
      .rejects.toMatchObject({ statusCode: 409 });
    await expect(service.setPricingMode({ estimateId: "estimate-1", orgId: "org-1", mode: "targetMargin", targetMarginPct: 30 }))
      .rejects.toMatchObject({ statusCode: 409 });
    await expect(service.updateEstimate({ estimateId: "estimate-1", orgId: "org-1", overheadPct: 10, taxPct: 0 }))
      .rejects.toMatchObject({ statusCode: 409 });
    await expect(service.updateEstimate({ estimateId: "estimate-1", orgId: "org-1", overheadPct: 0, taxPct: 7 }))
      .rejects.toMatchObject({ statusCode: 409 });
    expect(mockPrisma.estimate.update).not.toHaveBeenCalled();

    // Repair path: zeroing / resending current values stays allowed.
    await service.setPricingMode({ estimateId: "estimate-1", orgId: "org-1", mode: "markup", markupPct: 0 });
    await service.updateEstimate({ estimateId: "estimate-1", orgId: "org-1", overheadPct: 0, taxPct: 0 });
    expect(mockPrisma.estimate.update).toHaveBeenCalled();
  });

  it("refuses finalize when a stated-total draft carries a pricing layer, even with zero variance", async () => {
    mockPrisma.estimate.findFirst.mockResolvedValue({
      id: "estimate-1",
      orgId: "org-1",
      projectId: "project-1",
      version: 1,
      status: "draft",
      overheadPct: 0,
      profitPct: 20,
      targetMarginPct: null,
      subtotalCost: 700,
      totalPrice: 840,
      taxPct: 0,
      taxAmount: 0,
      exclusionsReviewedAt: new Date("2026-12-03T12:00:00.000Z"),
      priceSourcesReviewedAt: new Date("2026-12-03T12:00:00.000Z"),
      priceSourcesReviewedRevision: priceReviewRevision([{ quantity: 0, unitOfMeasure: "", unitCost: 0, lineCost: 700 }]),
      pricingBasis: "stated-total",
      statedTotal: 700,
      lineItems: [{ lineCost: 700 }],
    });
    mockPrisma.estimate.update.mockResolvedValue({
      id: "estimate-1", orgId: "org-1", projectId: "project-1", version: 1, status: "draft",
      overheadPct: 0, profitPct: 20, targetMarginPct: null, subtotalCost: 700, totalPrice: 840,
      pricingBasis: "stated-total", statedTotal: 700,
    });

    await expect(new EstimateEngineService().finalize("estimate-1", "org-1"))
      .rejects.toMatchObject({ statusCode: 409 });
  });

  it("returns both a labor and a material custom line on the detail read (beta-evidence lineItems contract)", async () => {
    // Staging beta evidence Dec 4 2026 (runs 47327889084, 47329739100)
    // failed here in spirit: the script's GET returned one line short
    // while the UI showed both lines at a $5,100 saved total. The cause
    // was the 30 s browser cache on GET /estimates/{id}, not this
    // service — but the detail read is the contract the evidence script
    // relies on, so pin it: both custom lines survive getById with
    // their descriptions and costs, and the subtotal is their sum.
    mockPrisma.estimate.findFirst.mockResolvedValue({
      id: "estimate-1",
      orgId: "org-1",
      projectId: "project-1",
      version: 1,
      status: "draft",
      overheadPct: 0,
      profitPct: 0,
      targetMarginPct: null,
      subtotalCost: 5100,
      totalPrice: 5100,
      taxPct: 0,
      taxAmount: 0,
      pricingBasis: "catalog",
      statedTotal: null,
      lineItems: [
        {
          id: "line-labor",
          estimateId: "estimate-1",
          costItemId: null,
          assemblyId: null,
          description: "Remove glued-down linoleum",
          quantity: 850,
          unitOfMeasure: "SF",
          unitCost: 1.25,
          lineCost: 1062.5,
          sortOrder: 1,
          sourceKey: null,
          section: "Demolition",
          costType: "labor",
          taxable: false,
        },
        {
          id: "line-material",
          estimateId: "estimate-1",
          costItemId: null,
          assemblyId: null,
          description: "Flooring material allowance",
          quantity: 850,
          unitOfMeasure: "SF",
          unitCost: 4.75,
          lineCost: 4037.5,
          sortOrder: 2,
          sourceKey: null,
          section: "Reconstruction / Finish",
          costType: "material",
          taxable: true,
        },
      ],
    });

    const detail = await new EstimateEngineService().getById("estimate-1", "org-1");

    expect(detail.lineItems).toHaveLength(2);
    expect(detail.lineItems.map((line) => line.description)).toEqual([
      "Remove glued-down linoleum",
      "Flooring material allowance",
    ]);
    expect(detail.lineItems[0].lineCost).toBe(1062.5);
    expect(detail.lineItems[1].lineCost).toBe(4037.5);
    expect(detail.lineItems[0].priceReadiness).toBeNull();
    expect(detail.lineItems[1].priceReadiness).toBeNull();
    expect(detail.subtotalCost).toBe(5100);
  });

  it("refuses to finalize a stated-total estimate whose lines drifted from the stated total", async () => {
    mockPrisma.estimate.findFirst.mockResolvedValue({
      id: "estimate-1",
      orgId: "org-1",
      projectId: "project-1",
      version: 1,
      status: "draft",
      overheadPct: 0,
      profitPct: 0,
      targetMarginPct: null,
      subtotalCost: 625,
      totalPrice: 625,
      exclusionsReviewedAt: new Date("2026-12-03T12:00:00.000Z"),
      priceSourcesReviewedAt: new Date("2026-12-03T12:00:00.000Z"),
      priceSourcesReviewedRevision: priceReviewRevision([{ quantity: 0, unitOfMeasure: "", unitCost: 0, lineCost: 625 }]),
      pricingBasis: "stated-total",
      statedTotal: 700,
      lineItems: [{ lineCost: 625 }],
    });
    mockPrisma.estimate.update.mockResolvedValue({
      id: "estimate-1",
      orgId: "org-1",
      projectId: "project-1",
      version: 1,
      status: "draft",
      overheadPct: 0,
      profitPct: 0,
      targetMarginPct: null,
      subtotalCost: 625,
      totalPrice: 625,
      pricingBasis: "stated-total",
      statedTotal: 700,
    });

    await expect(new EstimateEngineService().finalize("estimate-1", "org-1")).rejects.toThrow(
      /lines sum to \$625\.00 against a stated total of \$700\.00 \(variance \$75\.00\)/,
    );
    expect(mockPrisma.estimate.update).not.toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: "ready" } }),
    );
    expect(mockPrisma.proposal.updateMany).not.toHaveBeenCalled();
  });

  it("refuses unpriced catalog adds and snapshots stale pricing provenance (DATA-1)", async () => {
    const service = new EstimateEngineService();
    mockPrisma.estimate.findFirst.mockResolvedValue({ id: "estimate-1", orgId: "org-1", status: "draft" });
    mockPrisma.costItem.findFirst.mockResolvedValue({
      id: "cost-item-sub", orgId: "org-1", unitOfMeasure: "EA", name: "Subcontracted work", subcontractorId: "sub-1",
    });
    mockCostDatabase.getUnitCost.mockResolvedValue({ priced: false, totalUnitCost: 0, priceAsOf: null, priceFreshness: null });
    await expect(service.addLineItem({
      estimateId: "estimate-1", orgId: "org-1", costItemId: "cost-item-sub", quantity: 1,
    })).rejects.toMatchObject({ statusCode: 400 });
    expect(mockPrisma.estimateLineItem.create).not.toHaveBeenCalled();

    // Stale-but-priced adds succeed and persist the freshness snapshot.
    mockPrisma.costItem.findFirst.mockResolvedValue({
      id: "cost-item-stale", orgId: "org-1", unitOfMeasure: "EA", name: "Lumber", materialId: "mat-1",
    });
    const freshness = { state: "stale", label: "Stale price — unverified, reference data, confirm before quoting", supplierPriceAgeDays: 200, laborRateAgeDays: null };
    mockCostDatabase.getUnitCost.mockResolvedValue({ priced: true, totalUnitCost: 10, priceAsOf: "2026-06-15", priceFreshness: freshness });
    mockPrisma.estimateLineItem.aggregate.mockResolvedValue({ _max: { sortOrder: 0 } });
    mockPrisma.estimateLineItem.create.mockImplementation(async ({ data }: any) => ({
      id: "line-stale", sourceKey: null, ...data,
    }));
    mockPrisma.estimate.findFirst.mockResolvedValue({
      id: "estimate-1", orgId: "org-1", projectId: "project-1", version: 1, status: "draft",
      overheadPct: 0, profitPct: 0, targetMarginPct: null, subtotalCost: 0, totalPrice: 0,
      lineItems: [{ lineCost: 20 }],
    });
    mockPrisma.estimate.update.mockResolvedValue({ id: "estimate-1" });
    const line = await service.addLineItem({
      estimateId: "estimate-1", orgId: "org-1", costItemId: "cost-item-stale", quantity: 2,
    });
    expect(mockPrisma.estimateLineItem.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        unitCost: 10,
        pricingSnapshotJson: expect.objectContaining({
          source: "costItem", priced: true, priceAsOf: "2026-06-15",
          priceFreshness: expect.objectContaining({ state: "stale" }),
        }),
      }),
    });
    expect(line.pricingSnapshot?.priceFreshness?.state).toBe("stale");
  });

  it("refuses unpriced assembly adds (DATA-1)", async () => {
    const service = new EstimateEngineService();
    mockPrisma.estimate.findFirst.mockResolvedValue({ id: "estimate-1", orgId: "org-1", status: "draft" });
    mockPrisma.assembly.findFirst.mockResolvedValue({
      id: "assembly-1", orgId: "org-1", unitOfMeasure: "EA", name: "Wall", code: "W-1",
      installedRecipeId: null, installedRecipeVersion: null, wasteOverridePct: null, productionRateFactor: null,
    });
    mockAssembliesDatabase.getAssemblyUnitCost.mockResolvedValue({
      unitCost: 0, componentCount: 2, priced: false, unpricedComponentCount: 1, priceAsOf: null, priceFreshness: null,
    });
    await expect(service.addLineItem({
      estimateId: "estimate-1", orgId: "org-1", assemblyId: "assembly-1", quantity: 1,
    })).rejects.toMatchObject({ statusCode: 400 });
    expect(mockPrisma.estimateLineItem.create).not.toHaveBeenCalled();
  });
});
