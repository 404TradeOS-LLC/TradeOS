/**
 * Beta fix-list item #4, follow-up #4b — legacy `POST /ai-suggestions`
 * has the same scope-global quantity leak and no scope lines as the
 * structured draft path PR #1231 fixed.
 *
 * Beta scope (staging run Dec 1, 2026): cleaning 11 windows; top and side
 * weatherstripping on two garage doors; replacing one entry-door bottom
 * seal; cleaning and painting a small 8x8 patio. The legacy path drafted
 * zero scope lines and stamped the patio's 64 SF onto the unrelated
 * "Full Kitchen Finish Package - 200 SF" package.
 */
const mockPrisma = {
  estimate: {
    findFirst: jest.fn(),
  },
  estimateLineItem: {
    findFirst: jest.fn(),
  },
};

const mockKnowledgeRuntime = {
  matchScope: jest.fn(),
};

const mockEstimateEngine = {
  addLineItem: jest.fn(),
};

const mockAssembliesDatabase = {
  getById: jest.fn(),
  search: jest.fn(),
};

const mockCostDatabase = {
  getById: jest.fn(),
  search: jest.fn(),
};

jest.mock("../db/client", () => ({ prisma: mockPrisma }));
jest.mock("../modules/knowledge-runtime/service", () => ({
  KnowledgeRuntimeService: jest.fn().mockImplementation(() => mockKnowledgeRuntime),
}));
jest.mock("../modules/estimate-engine/service", () => ({
  EstimateEngineService: jest.fn().mockImplementation(() => mockEstimateEngine),
}));
jest.mock("../modules/assemblies-database/service", () => ({
  AssembliesDatabaseService: jest.fn().mockImplementation(() => mockAssembliesDatabase),
}));
jest.mock("../modules/cost-database/service", () => ({
  CostDatabaseService: jest.fn().mockImplementation(() => mockCostDatabase),
}));

import { AIEstimateAssistService } from "../modules/ai-estimate-assist/service";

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
    ],
    matchedCostItems: [
      {
        id: "ke-window-cleaning",
        type: "costItem",
        name: "Window Cleaning Service",
        category: "Painting",
        trade: "Painting",
        unitOfMeasure: "EA",
        description: "",
        confidence: 78,
        matchedKeywords: ["cleaning"],
        rationale: "Matched cleaning keyword.",
        metadata: {},
      },
    ],
    missingInputs: [],
    humanReviewWarnings: [],
  };
}

describe("AIEstimateAssistService legacy scope lines (beta item #4b)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockAssembliesDatabase.getById.mockRejectedValue(new Error("not found"));
    mockAssembliesDatabase.search.mockResolvedValue([]);
    mockCostDatabase.getById.mockRejectedValue(new Error("not found"));
    mockCostDatabase.search.mockResolvedValue([]);
  });

  it("drafts the beta scope's four lines first, each with only its own quantity", async () => {
    mockPrisma.estimate.findFirst.mockResolvedValue({
      id: "estimate-1",
      orgId: "org-1",
      project: { simpleScope: null },
    });
    mockKnowledgeRuntime.matchScope.mockReturnValue(betaMatchScope());

    const result = await new AIEstimateAssistService().generateSuggestions({
      estimateId: "estimate-1",
      orgId: "org-1",
      scopeOfWork: BETA_SCOPE,
    });

    const scopeLines = result.suggestions.filter((suggestion) => suggestion.source === "scope-parse");
    expect(scopeLines).toHaveLength(4);
    // Scope lines lead the response, ahead of package candidates.
    expect(result.suggestions.slice(0, 4)).toEqual(scopeLines);
    expect(scopeLines.map((line) => [line.title, line.quantity, line.unit])).toEqual([
      ["cleaning 11 windows", 11, "EA"],
      ["top and side weatherstripping on two garage doors", 2, "EA"],
      ["replacing one entry-door bottom seal", 1, "EA"],
      ["cleaning and painting a small 8x8 patio", 64, "SF"],
    ]);
    for (const line of scopeLines) {
      expect(line.kind).toBe("scope");
      expect(line.confidence).toBe(100);
      expect(line.resolution.status).toBe("unresolved");
      expect(line.resolution.target).toBeNull();
      expect(line.reviewWarnings).toContain(
        "No pricing yet — add a unit price in the estimate builder after applying."
      );
    }
  });

  it("never carries the patio's 64 SF onto the unrelated kitchen package", async () => {
    mockPrisma.estimate.findFirst.mockResolvedValue({
      id: "estimate-1",
      orgId: "org-1",
      project: { simpleScope: null },
    });
    mockKnowledgeRuntime.matchScope.mockReturnValue(betaMatchScope());

    const result = await new AIEstimateAssistService().generateSuggestions({
      estimateId: "estimate-1",
      orgId: "org-1",
      scopeOfWork: BETA_SCOPE,
    });

    const kitchen = result.suggestions.find((suggestion) => suggestion.title === "Full Kitchen Finish Package - 200 SF");
    expect(kitchen).toBeDefined();
    expect(kitchen?.quantity).toBe(1);
    expect(kitchen?.source).toBe("knowledge-runtime");
    expect(kitchen?.reviewWarnings).toContain(
      "Quantity defaulted to 1 SF; confirm measurement before applying."
    );
    expect(result.suggestions.some((suggestion) => suggestion.quantity === 64 && suggestion.kind !== "scope")).toBe(false);
  });

  it("lets an attached candidate draw its quantity from its own clause", async () => {
    mockPrisma.estimate.findFirst.mockResolvedValue({
      id: "estimate-1",
      orgId: "org-1",
      project: { simpleScope: null },
    });
    mockKnowledgeRuntime.matchScope.mockReturnValue(betaMatchScope());

    const result = await new AIEstimateAssistService().generateSuggestions({
      estimateId: "estimate-1",
      orgId: "org-1",
      scopeOfWork: BETA_SCOPE,
    });

    const windowCleaning = result.suggestions.find((suggestion) => suggestion.title === "Window Cleaning Service");
    expect(windowCleaning).toBeDefined();
    // Shares the "cleaning" token with the windows clause, so it draws
    // that clause's own count — 11 EA — not the patio's 64 SF.
    expect(windowCleaning?.quantity).toBe(11);
    expect(windowCleaning?.reviewWarnings).toBeUndefined();
  });

  it("applies an accepted scope line as a $0 custom line in its reviewed unit", async () => {
    mockPrisma.estimate.findFirst.mockResolvedValue({
      id: "estimate-1",
      orgId: "org-1",
      status: "draft",
    });
    mockPrisma.estimateLineItem.findFirst.mockResolvedValue(null);
    mockEstimateEngine.addLineItem.mockResolvedValue({ id: "line-item-1" });

    const result = await new AIEstimateAssistService().applySuggestions({
      estimateId: "estimate-1",
      orgId: "org-1",
      suggestions: [
        {
          id: "scope-item-1",
          kind: "scope",
          source: "scope-parse",
          title: "cleaning 11 windows",
          quantity: 11,
          status: "accepted",
          description: "cleaning 11 windows",
          unit: "EA",
        },
      ],
    });

    expect(mockEstimateEngine.addLineItem).toHaveBeenCalledTimes(1);
    expect(mockEstimateEngine.addLineItem).toHaveBeenCalledWith({
      estimateId: "estimate-1",
      orgId: "org-1",
      quantity: 11,
      description: "cleaning 11 windows",
      sourceKey: expect.stringMatching(/^ai-estimator:scope:v1:[0-9a-f]{64}$/),
      unitOfMeasure: "EA",
      unitCost: 0,
    });
    expect(result.applied).toHaveLength(1);
    expect(result.applied[0]).toMatchObject({ suggestionId: "scope-item-1", lineItemId: "line-item-1" });
  });

  it("skips a scope line whose line already exists instead of applying it twice", async () => {
    mockPrisma.estimate.findFirst.mockResolvedValue({
      id: "estimate-1",
      orgId: "org-1",
      status: "draft",
    });
    mockPrisma.estimateLineItem.findFirst.mockResolvedValue({
      id: "line-item-1",
      quantity: 11,
      description: "cleaning 11 windows",
    });

    const result = await new AIEstimateAssistService().applySuggestions({
      estimateId: "estimate-1",
      orgId: "org-1",
      suggestions: [
        {
          id: "scope-item-1",
          kind: "scope",
          source: "scope-parse",
          title: "cleaning 11 windows",
          quantity: 11,
          status: "accepted",
          description: "cleaning 11 windows",
          unit: "EA",
        },
      ],
    });

    expect(mockEstimateEngine.addLineItem).not.toHaveBeenCalled();
    expect(result.applied).toHaveLength(0);
    expect(result.skipped[0]).toMatchObject({
      suggestionId: "scope-item-1",
      lineItemId: "line-item-1",
      reason: expect.stringContaining("already exists"),
    });
  });

  it("skips duplicate scope lines in one payload and lines with unsupported units", async () => {
    mockPrisma.estimate.findFirst.mockResolvedValue({
      id: "estimate-1",
      orgId: "org-1",
      status: "draft",
    });
    mockPrisma.estimateLineItem.findFirst.mockResolvedValue(null);
    mockEstimateEngine.addLineItem.mockResolvedValue({ id: "line-item-1" });

    const scopeLine = {
      id: "scope-item-1",
      kind: "scope" as const,
      source: "scope-parse" as const,
      title: "cleaning 11 windows",
      quantity: 11,
      status: "accepted" as const,
      description: "cleaning 11 windows",
      unit: "EA",
    };

    const result = await new AIEstimateAssistService().applySuggestions({
      estimateId: "estimate-1",
      orgId: "org-1",
      suggestions: [
        scopeLine,
        { ...scopeLine },
        {
          id: "scope-item-4",
          kind: "scope" as const,
          source: "scope-parse" as const,
          title: "cleaning and painting a small 8x8 patio",
          quantity: 64,
          status: "accepted" as const,
          description: "cleaning and painting a small 8x8 patio",
          unit: "ZZ",
        },
      ],
    });

    expect(mockEstimateEngine.addLineItem).toHaveBeenCalledTimes(1);
    expect(result.applied).toHaveLength(1);
    expect(result.skipped).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ suggestionId: "scope-item-1", reason: expect.stringContaining("Duplicate accepted scope line") }),
        expect.objectContaining({ suggestionId: "scope-item-4", reason: expect.stringContaining("unsupported unit") }),
      ])
    );
  });
});
