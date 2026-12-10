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
import {
  extractScopeExclusions,
  parseScopeItems,
  parseScopeItemsForStatedTotal,
} from "../modules/ai-estimate-assist/scopeItems";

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

describe("scope parsing — CodeRabbit #1371 threads 1, 2, 3, 6", () => {
  it("keeps the work quantity when a limit caps it (thread 1)", () => {
    const items = parseScopeItems("1. Install 2 windows; no more than 3 hours");
    expect(items).toHaveLength(1);
    expect(items[0]?.quantity).toBe(2);
    expect(items[0]?.unit).toBe("EA");
    expect(items[0]?.text).toMatch(/no more than 3 hours/);
  });

  it("keeps the work quantity for a spelled-out limit (thread 1)", () => {
    const items = parseScopeItems("1. Install two windows; no more than three hours");
    expect(items).toHaveLength(1);
    expect(items[0]?.quantity).toBe(2);
    expect(items[0]?.unit).toBe("EA");
  });

  it("still reads 'up to five labor hours' as the work amount (thread 1 guard)", () => {
    const items = parseScopeItems("1. Paint touch-ups: spot-touch up wall paint. Includes up to five labor hours.");
    expect(items).toHaveLength(1);
    expect(items[0]?.quantity).toBe(5);
    expect(items[0]?.unit).toBe("HR");
  });

  it("keeps an ambiguous leading work instruction in the stated-total path (thread 2)", () => {
    const items = parseScopeItemsForStatedTotal("Clean the bathtub\n1. Paint the cabinet");
    expect(items).toHaveLength(2);
    expect(items[0]?.text).toBe("Clean the bathtub");
    expect(items[1]?.text).toBe("Paint the cabinet");
  });

  it("still drops a genuine leading title in the stated-total path (thread 2 guard)", () => {
    const items = parseScopeItemsForStatedTotal("Final Punch List & Cleanup\n1. Paint the cabinet");
    expect(items).toHaveLength(1);
    expect(items[0]?.text).toBe("Paint the cabinet");
  });

  it("limits 'not included' matching to the excluded subject (thread 3)", () => {
    const items = parseScopeItems("1. Paint one cabinet but cabinet interiors are not included.");
    const exclusions = extractScopeExclusions(items);
    expect(exclusions).toHaveLength(1);
    // "cabinet" stays positive (the painting is work); only the interiors
    // are excluded — so cabinet-painting candidates stay eligible.
    expect(exclusions[0]?.tokens).toEqual(["interiors"]);
    expect(exclusions[0]?.concepts).toEqual([["interiors"]]);
  });

  it("does not treat a limit as an excluded work item (threads 1 + 3)", () => {
    const items = parseScopeItems("1. Install 2 windows; no more than 3 hours");
    expect(extractScopeExclusions(items)).toHaveLength(0);
  });

  it("keeps exclusion concepts separate per or/and part (thread 6)", () => {
    const items = parseScopeItems(
      "7. Garage door wall switch: Install one owner-supplied wall switch using existing wiring. No opener replacement or new wiring."
    );
    const exclusions = extractScopeExclusions(items);
    expect(exclusions).toHaveLength(1);
    // "wiring" is positive (the switch install uses it) and "new" is too
    // short to be a content token, so the second part contributes nothing;
    // the opener concept stays whole.
    expect(exclusions[0]?.concepts).toEqual([["opener", "replacement"]]);
  });

  it("keeps a window-replacement exclusion as one two-token concept (thread 6)", () => {
    const items = parseScopeItems("1. Wash the windows. No window replacement.");
    const exclusions = extractScopeExclusions(items);
    expect(exclusions).toHaveLength(1);
    expect(exclusions[0]?.concepts).toEqual([["window", "replacement"]]);
  });

  it("keeps every subject of a coordinated exclusion (CodeRabbit #1371, 09:33 review)", () => {
    const items = parseScopeItems("1. Paint 200 SF. Window cleaning and cabinet painting are not included.");
    const exclusions = extractScopeExclusions(items);
    expect(exclusions).toHaveLength(1);
    // Both coordinated subjects are excluded — "window cleaning" must not
    // survive to let a window-cleaning candidate through the filter.
    expect(exclusions[0]?.concepts).toEqual([
      ["window", "cleaning"],
      ["cabinet", "painting"],
    ]);
  });

  it("still excludes only the interiors when positive work leads with 'and' (CodeRabbit #1371, 09:33 review)", () => {
    const items = parseScopeItems("1. Paint one cabinet and cabinet interiors are not included.");
    const exclusions = extractScopeExclusions(items);
    expect(exclusions).toHaveLength(1);
    // "Paint one cabinet" is the positive work; only the interiors are
    // excluded — cabinet-painting candidates stay eligible.
    expect(exclusions[0]?.tokens).toEqual(["interiors"]);
    expect(exclusions[0]?.concepts).toEqual([["interiors"]]);
  });

  it("keeps an unnumbered trailing exclusion on the work item (CodeRabbit #1371, 09:33 review)", () => {
    const items = parseScopeItems("Install 2 windows; no window replacement");
    expect(items).toHaveLength(1);
    expect(items[0]?.quantity).toBe(2);
    expect(items[0]?.unit).toBe("EA");
    const exclusions = extractScopeExclusions(items);
    expect(exclusions).toHaveLength(1);
    expect(exclusions[0]?.concepts).toEqual([["window", "replacement"]]);
  });

  it("keeps a leading unnumbered exclusion on the following work item (CodeRabbit #1371, 09:33 review)", () => {
    const items = parseScopeItems("No window replacement; install 2 windows");
    expect(items).toHaveLength(1);
    expect(items[0]?.quantity).toBe(2);
    expect(items[0]?.unit).toBe("EA");
    const exclusions = extractScopeExclusions(items);
    expect(exclusions).toHaveLength(1);
    expect(exclusions[0]?.concepts).toEqual([["window", "replacement"]]);
  });
});

describe("scope parsing — CodeRabbit #1371 second review", () => {
  it("does not turn a numbered exclusion-only clause into a work line", () => {
    const items = parseScopeItems("1. Wash 2 windows\n2. No window replacement.");
    expect(items).toHaveLength(1);
    expect(items[0]?.quantity).toBe(2);
    expect(items[0]?.unit).toBe("EA");
    const exclusions = extractScopeExclusions(items);
    expect(exclusions).toHaveLength(1);
    expect(exclusions[0]?.concepts).toEqual([["window", "replacement"]]);
  });

  it("still keeps a quantity-less numbered work item at 1 EA (numbered-exclusion guard)", () => {
    const items = parseScopeItems("1. Wash 2 windows\n2. Final detail cleaning");
    expect(items).toHaveLength(2);
    expect(items[1]?.quantity).toBe(1);
    expect(items[1]?.unit).toBe("EA");
  });

  it("carries an exclusion past a discarded title to the next work clause", () => {
    const items = parseScopeItems("Final Punch List & Cleanup\nNo window replacement\n1. Wash 11 windows\n2. Paint 200 SF");
    expect(items).toHaveLength(2);
    const exclusions = extractScopeExclusions(items);
    expect(exclusions).toHaveLength(1);
    expect(exclusions[0]?.concepts).toEqual([["window", "replacement"]]);
  });

  it("keeps appended exclusions as separate concepts", () => {
    const items = parseScopeItems("1. Wash 11 windows; no waxing; no window replacement");
    const exclusions = extractScopeExclusions(items);
    expect(exclusions).toHaveLength(2);
    expect(exclusions[0]?.concepts).toEqual([["waxing"]]);
    expect(exclusions[1]?.concepts).toEqual([["window", "replacement"]]);
  });

  it("does not let a unit lookahead cross a sentence boundary", () => {
    const items = parseScopeItems("1. Wash two windows. Hours of work TBD.");
    expect(items).toHaveLength(1);
    expect(items[0]?.quantity).toBe(2);
    expect(items[0]?.unit).toBe("EA");
  });

  it("blanks a 'not to exceed' cap instead of taking it as the work quantity", () => {
    const items = parseScopeItems("1. Install 2 switches, not to exceed 3 hours");
    expect(items).toHaveLength(1);
    expect(items[0]?.quantity).toBe(2);
    expect(items[0]?.unit).toBe("EA");
    expect(extractScopeExclusions(items)).toHaveLength(0);
  });
});
