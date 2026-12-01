/**
 * Beta fix-list item #4 — "Athena produced zero usable lines, then wrong
 * suggestions." Regression coverage for scope-derived draft lines and
 * per-item quantity attribution in the structured estimator.
 *
 * Beta scope (staging run Dec 1, 2026): cleaning 11 windows; top and side
 * weatherstripping on two garage doors; replacing one entry-door bottom
 * seal; cleaning and painting a small 8x8 patio. The draft then produced
 * 0 usable lines and 6 unrelated package suggestions, one of which
 * ("Full Kitchen Finish Package - 200 SF") carried qty 64 — the patio's
 * area — into an unrelated package.
 */
const mockGenerationRunFindFirst = jest.fn();
const mockGenerationRunCreate = jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({
  ...data,
  createdAt: new Date(),
  completedAt: data.completedAt ?? null,
  estimatedUsd: undefined,
}));
const mockGenerationReviewCreate = jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({
  ...data,
  createdAt: new Date(),
}));

const mockPrisma = {
  $queryRaw: jest.fn(),
  $executeRaw: jest.fn(),
  estimate: {
    findFirst: jest.fn(),
  },
  estimateScopeClarification: { findFirst: jest.fn() },
  estimateLineItem: {
    findFirst: jest.fn(),
  },
  athenaGenerationRun: {
    create: mockGenerationRunCreate,
    findFirst: mockGenerationRunFindFirst,
  },
  athenaGenerationReview: {
    create: mockGenerationReviewCreate,
  },
};

const mockKnowledgeRuntime = {
  matchScope: jest.fn(),
};

const mockEstimateEngine = {
  addLineItem: jest.fn(),
};

const mockActivityService = {
  record: jest.fn(),
};

const mockCostDatabase = {
  getById: jest.fn(),
  search: jest.fn(),
  getUnitCost: jest.fn(),
};

const mockAssembliesDatabase = {
  getById: jest.fn(),
  search: jest.fn(),
  getAssemblyUnitCost: jest.fn(),
};
const mockRunInDatabaseTransaction = jest.fn((_client, operation: () => Promise<unknown>) => operation());

jest.mock("../db/client", () => ({ basePrisma: mockPrisma, prisma: mockPrisma }));
jest.mock("../db/requestSession", () => ({
  runInDatabaseTransaction: mockRunInDatabaseTransaction,
}));
jest.mock("../modules/knowledge-runtime/service", () => ({
  KnowledgeRuntimeService: jest.fn().mockImplementation(() => mockKnowledgeRuntime),
}));
jest.mock("../modules/estimate-engine/service", () => ({
  EstimateEngineService: jest.fn().mockImplementation(() => mockEstimateEngine),
}));
jest.mock("../modules/intelligence/service", () => ({
  ActivityTimelineService: jest.fn().mockImplementation(() => mockActivityService),
}));
jest.mock("../modules/cost-database/service", () => ({
  CostDatabaseService: jest.fn().mockImplementation(() => mockCostDatabase),
}));
jest.mock("../modules/assemblies-database/service", () => ({
  AssembliesDatabaseService: jest.fn().mockImplementation(() => mockAssembliesDatabase),
}));

import { StructuredAIEstimatorService } from "../modules/ai-estimate-assist/structuredEstimator";

const reviewTokenSecret = "structured-estimator-scope-lines-test-secret";
const originalNodeEnv = process.env.NODE_ENV;

const BETA_SCOPE =
  "cleaning 11 windows; top and side weatherstripping on two garage doors; replacing one entry-door bottom seal; cleaning and painting a small 8x8 patio";

function betaMatchScope() {
  return {
    detectedTrade: "Painting",
    confidenceScore: 62,
    assumptions: [],
    rationale: ["Matched painting keywords."],
    missingInformation: [],
    reviewWarnings: [],
    matchedAssemblies: [
      {
        id: "ke-kitchen-package",
        type: "assembly",
        name: "Full Kitchen Finish Package - 200 SF",
        category: "Remodel",
        trade: "Remodel",
        unitOfMeasure: "SF",
        description: "",
        confidence: 80,
        matchedKeywords: ["painting"],
        rationale: "Matched painting keyword.",
        metadata: {},
      },
      {
        id: "ke-remodel-painting-112",
        type: "assembly",
        name: "Remodel – Painting – 112",
        category: "Remodel",
        trade: "Painting",
        unitOfMeasure: null,
        description: "",
        confidence: 72,
        matchedKeywords: ["painting"],
        rationale: "Matched painting keyword.",
        metadata: {},
      },
    ],
    matchedCostItems: [
      {
        id: "ke-door-paint",
        type: "costItem",
        name: "Exterior Door Paint - Steel Entry",
        category: "Painting",
        trade: "Painting",
        unitOfMeasure: "EA",
        description: "",
        confidence: 86,
        matchedKeywords: ["entry", "door", "painting"],
        rationale: "Matched entry door painting keywords.",
        metadata: {},
      },
      {
        id: "ke-cabinet-paint",
        type: "costItem",
        name: "Cabinet Painting - Interior Per Door",
        category: "Painting",
        trade: "Painting",
        unitOfMeasure: "EA",
        description: "",
        confidence: 58,
        matchedKeywords: ["door", "painting"],
        rationale: "Matched door painting keywords.",
        metadata: {},
      },
    ],
    missingInputs: [],
    humanReviewWarnings: [],
  };
}

describe("StructuredAIEstimatorService scope lines (beta item #4)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.NODE_ENV = originalNodeEnv;
    process.env.AI_ESTIMATOR_REVIEW_TOKEN_SECRET = reviewTokenSecret;
    delete process.env.AUTH_JWT_SECRET;
    delete process.env.AI_ESTIMATOR_REVIEW_TOKEN_TTL_MS;
    mockPrisma.estimate.findFirst.mockResolvedValue({
      id: "estimate-1",
      orgId: "org-1",
      projectId: "project-1",
      status: "draft",
      project: { simpleScope: null },
    });
    mockPrisma.estimateLineItem.findFirst.mockResolvedValue(null);
    mockPrisma.$executeRaw.mockResolvedValue(1);
    mockActivityService.record.mockResolvedValue({ id: "activity-1" });
    mockKnowledgeRuntime.matchScope.mockReturnValue(betaMatchScope());
    mockCostDatabase.getById.mockRejectedValue(new Error("not app-owned"));
    mockCostDatabase.search.mockResolvedValue([]);
    mockAssembliesDatabase.getById.mockRejectedValue(new Error("not app-owned"));
    mockAssembliesDatabase.search.mockResolvedValue([]);
  });

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv;
  });

  it("maps the beta punch-list scope to four scope lines with their own quantities", async () => {
    const result = await new StructuredAIEstimatorService().generateDraft({
      estimateId: "estimate-1",
      orgId: "org-1",
      scopeOfWork: BETA_SCOPE,
    });

    const scopeLines = result.lineItems.filter((line) => line.source === "scope-parse");
    expect(scopeLines).toHaveLength(4);
    expect(scopeLines.map((line) => [line.quantity, line.unitOfMeasure])).toEqual([
      [11, "EA"],
      [2, "EA"],
      [1, "EA"],
      [64, "SF"],
    ]);
    // Scope lines lead the draft — before any package suggestion.
    expect(result.lineItems.slice(0, 4)).toEqual(scopeLines);
    for (const line of scopeLines) {
      expect(line.targetId).toBeNull();
      expect(line.targetResolution.status).toBe("unresolved");
      expect(line.reviewToken).toBeNull();
      expect(line.unitCost).toBe(0);
      expect(line.lineCost).toBe(0);
    }
    expect(result.validation.status).toBe("needs_review");
    expect(result.validation.warnings).toEqual(
      expect.arrayContaining([expect.stringContaining("no pricing yet")])
    );
  });

  it("never carries the patio's 64 SF into an unrelated package suggestion", async () => {
    const result = await new StructuredAIEstimatorService().generateDraft({
      estimateId: "estimate-1",
      orgId: "org-1",
      scopeOfWork: BETA_SCOPE,
    });

    const kitchen = result.lineItems.find((line) => line.description === "Full Kitchen Finish Package - 200 SF");
    expect(kitchen).toBeDefined();
    expect(kitchen?.quantity).toBe(1);
    expect(kitchen?.unitOfMeasure).toBe("SF");
    expect(kitchen?.reviewWarnings).toEqual(
      expect.arrayContaining([expect.stringContaining("Quantity defaulted to 1 SF")])
    );
    // The 64 belongs to exactly one line: the patio scope line.
    expect(result.lineItems.filter((line) => line.quantity === 64)).toHaveLength(1);
    expect(result.lineItems.find((line) => line.quantity === 64)?.source).toBe("scope-parse");
  });

  it("maps a comma-separated punch list to one scope line per item", async () => {
    mockKnowledgeRuntime.matchScope.mockReturnValue({
      detectedTrade: null,
      confidenceScore: 40,
      assumptions: [],
      rationale: [],
      missingInformation: [],
      reviewWarnings: [],
      matchedAssemblies: [],
      matchedCostItems: [],
      missingInputs: [],
      humanReviewWarnings: [],
    });

    const result = await new StructuredAIEstimatorService().generateDraft({
      estimateId: "estimate-1",
      orgId: "org-1",
      scopeOfWork: "Clean 11 windows, replace 2 door seals, paint the 8x8 patio",
    });

    const scopeLines = result.lineItems.filter((line) => line.source === "scope-parse");
    expect(scopeLines.map((line) => [line.quantity, line.unitOfMeasure])).toEqual([
      [11, "EA"],
      [2, "EA"],
      [64, "SF"],
    ]);
    expect(result.validation.status).toBe("needs_review");
  });

  it("reads an 8×8 patio dimension written with the multiplication sign", async () => {
    mockKnowledgeRuntime.matchScope.mockReturnValue({
      detectedTrade: null,
      confidenceScore: 40,
      assumptions: [],
      rationale: [],
      missingInformation: [],
      reviewWarnings: [],
      matchedAssemblies: [],
      matchedCostItems: [],
      missingInputs: [],
      humanReviewWarnings: [],
    });

    const result = await new StructuredAIEstimatorService().generateDraft({
      estimateId: "estimate-1",
      orgId: "org-1",
      scopeOfWork: "cleaning and painting a small 8×8 patio",
    });

    const scopeLines = result.lineItems.filter((line) => line.source === "scope-parse");
    expect(scopeLines).toHaveLength(1);
    expect(scopeLines[0]?.quantity).toBe(64);
    expect(scopeLines[0]?.unitOfMeasure).toBe("SF");
  });

  it("does not turn measurements or storeys into scope-line counts", async () => {
    mockKnowledgeRuntime.matchScope.mockReturnValue({
      detectedTrade: null,
      confidenceScore: 40,
      assumptions: [],
      rationale: [],
      missingInformation: [],
      reviewWarnings: [],
      matchedAssemblies: [],
      matchedCostItems: [],
      missingInputs: [],
      humanReviewWarnings: [],
    });

    const result = await new StructuredAIEstimatorService().generateDraft({
      estimateId: "estimate-1",
      orgId: "org-1",
      scopeOfWork: "Remove a 60 foot oak tree on a two-story house",
    });

    expect(result.lineItems.filter((line) => line.source === "scope-parse")).toHaveLength(0);
    expect(result.validation.status).toBe("blocked");
  });

  it("keeps a related package's derived quantity when it attaches to its own clause", async () => {
    mockKnowledgeRuntime.matchScope.mockReturnValue({
      detectedTrade: "Concrete",
      confidenceScore: 88,
      assumptions: [],
      rationale: ["Matched driveway keywords."],
      missingInformation: [],
      reviewWarnings: [],
      matchedAssemblies: [
        {
          id: "driveway-assembly",
          type: "assembly",
          name: "Residential Driveway Base Package",
          category: "Concrete",
          trade: "Concrete",
          unitOfMeasure: "CY",
          description: "",
          confidence: 92,
          matchedKeywords: ["driveway"],
          rationale: "Strong driveway assembly match.",
          metadata: {},
        },
      ],
      matchedCostItems: [],
      missingInputs: [],
      humanReviewWarnings: [],
    });
    mockAssembliesDatabase.search.mockResolvedValue([
      {
        id: "assembly-db-1",
        orgId: "org-1",
        code: "ASM-DRIVEWAY",
        name: "Residential Driveway Base Package",
        unitOfMeasure: "CY",
        description: "",
        isTemplate: true,
        isActive: true,
      },
    ]);
    mockAssembliesDatabase.getAssemblyUnitCost.mockResolvedValue({ unitCost: 175, componentCount: 4 });

    const result = await new StructuredAIEstimatorService().generateDraft({
      estimateId: "estimate-1",
      orgId: "org-1",
      scopeOfWork: "Replace 250 sq ft concrete driveway with a 4 inch slab and haul-off.",
    });

    const knowledgeLine = result.lineItems.find((line) => line.source === "knowledge-runtime");
    expect(knowledgeLine).toEqual(
      expect.objectContaining({ targetId: "assembly-db-1", quantity: 3.09, unitOfMeasure: "CY" })
    );
    const scopeLine = result.lineItems.find((line) => line.source === "scope-parse");
    expect(scopeLine).toEqual(expect.objectContaining({ quantity: 250, unitOfMeasure: "SF" }));
  });

  it("applies accepted scope lines as custom estimate lines without a review token", async () => {
    mockEstimateEngine.addLineItem
      .mockResolvedValueOnce({ id: "line-1" })
      .mockResolvedValueOnce({ id: "line-2" })
      .mockResolvedValueOnce({ id: "line-3" })
      .mockResolvedValueOnce({ id: "line-4" });

    const result = await new StructuredAIEstimatorService().applyReviewedDraft({
      estimateId: "estimate-1",
      orgId: "org-1",
      lineItems: [
        { draftLineItemId: "scope-item-1", status: "accepted", quantity: 11, description: "cleaning 11 windows", unitOfMeasure: "EA" },
        { draftLineItemId: "scope-item-2", status: "accepted", quantity: 2, description: "top and side weatherstripping on two garage doors", unitOfMeasure: "EA" },
        { draftLineItemId: "scope-item-3", status: "accepted", quantity: 1, description: "replacing one entry-door bottom seal", unitOfMeasure: "EA" },
        { draftLineItemId: "scope-item-4", status: "accepted", quantity: 64, description: "cleaning and painting a small 8x8 patio", unitOfMeasure: "SF" },
      ],
    });

    expect(result.applied).toHaveLength(4);
    expect(result.skipped).toHaveLength(0);
    expect(mockEstimateEngine.addLineItem).toHaveBeenCalledTimes(4);
    expect(mockEstimateEngine.addLineItem).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        estimateId: "estimate-1",
        orgId: "org-1",
        quantity: 11,
        description: "cleaning 11 windows",
        unitOfMeasure: "EA",
        unitCost: 0,
        sourceKey: expect.stringMatching(/^ai-estimator:scope:v1:/),
      })
    );
    expect(mockEstimateEngine.addLineItem).toHaveBeenNthCalledWith(
      4,
      expect.objectContaining({ quantity: 64, description: "cleaning and painting a small 8x8 patio", unitOfMeasure: "SF", unitCost: 0 })
    );
    for (const call of mockEstimateEngine.addLineItem.mock.calls) {
      expect(call[0]).not.toHaveProperty("assemblyId");
      expect(call[0]).not.toHaveProperty("costItemId");
    }
  });

  it("skips an identical scope-line re-apply by source key instead of duplicating it", async () => {
    mockPrisma.estimateLineItem.findFirst.mockResolvedValueOnce({
      id: "existing-scope-line",
      quantity: 11,
      description: "cleaning 11 windows",
    });
    mockEstimateEngine.addLineItem.mockResolvedValue({ id: "line-new" });

    const result = await new StructuredAIEstimatorService().applyReviewedDraft({
      estimateId: "estimate-1",
      orgId: "org-1",
      lineItems: [
        { draftLineItemId: "scope-item-1", status: "accepted", quantity: 11, description: "cleaning 11 windows", unitOfMeasure: "EA" },
      ],
    });

    expect(result.applied).toHaveLength(0);
    expect(result.skipped).toHaveLength(1);
    expect(result.skipped[0]).toEqual(
      expect.objectContaining({ draftLineItemId: "scope-item-1", lineItemId: "existing-scope-line" })
    );
    expect(mockEstimateEngine.addLineItem).not.toHaveBeenCalled();
  });

  it("still skips an accepted line that names a target kind but no target", async () => {
    const result = await new StructuredAIEstimatorService().applyReviewedDraft({
      estimateId: "estimate-1",
      orgId: "org-1",
      lineItems: [
        { draftLineItemId: "scope-item-1", status: "accepted", quantity: 1, description: "cleaning 11 windows", targetKind: "costItem" },
      ],
    });

    expect(result.applied).toHaveLength(0);
    expect(result.skipped).toHaveLength(1);
    expect(result.skipped[0]?.reason).toMatch(/missing a validated estimate target/);
    expect(mockEstimateEngine.addLineItem).not.toHaveBeenCalled();
  });
});
