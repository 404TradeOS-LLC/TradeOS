import { scopeClarificationQuestion } from "../modules/ai-estimate-assist/scopeClarification";
import { adjustedMaterialCost, laborCost, sellPrice } from "../modules/estimate-engine/formulas";
import { searchKnowledgeRecords } from "../modules/knowledge-runtime/repository";
import type { KnowledgeCostItemRecord } from "../modules/knowledge-runtime/types";
import { KnowledgeRuntimeService } from "../modules/knowledge-runtime/service";

const knowledge = new KnowledgeRuntimeService();

const wallCovering: KnowledgeCostItemRecord = {
  id: "fixture-wallpaper-removal",
  name: "Wallpaper removal",
  description: "Strip wallpaper and dispose of scraps",
  trade: null,
  category: "Surface preparation",
  unitOfMeasure: "SF",
  keywords: ["wallpaper", "removal", "strip", "dispose", "scraps"],
  metadata: {
    source: "knowledge-engine",
    laborCost: 2,
    materialCost: 0,
    equipmentCost: 0,
    totalUnitCost: 2,
    schemaRefs: [],
    provenanceStatus: "unverified-legacy",
  },
};

describe("AIQ contractor benchmark (deterministic application services)", () => {
  test.each([
    ["EST-001 markup on $1,000 cost", { totalCost: 1000, mode: "markup", markupPct: 20 }, 1200],
    ["EST-002 target margin on $1,000 cost", { totalCost: 1000, mode: "targetMargin", targetMarginPct: 20 }, 1250],
  ] as const)("%s", (_scenario, input, expected) => {
    expect(sellPrice(input)).toBe(expected);
  });

  test("EST-003 deck materials include 10% waste", () => {
    expect(adjustedMaterialCost({ quantity: 192, unitCost: 4, wasteFactorPct: 10 })).toBe(844.8);
  });

  test("EST-004 burdened labor for 250 square feet at 50 square feet per hour", () => {
    expect(laborCost({ quantity: 250, productionRate: 50, baseHourlyRate: 40, burdenPct: 25 })).toBe(250);
  });

  test.each([
    ["EST-005 rebuild on existing footings", "Rebuild the deck on existing footings", "Have the footings been checked?"],
    ["EST-006 include new footings", "Build a deck with new concrete footings", undefined],
  ])("%s", (_scenario, scope, expected) => {
    expect(scopeClarificationQuestion(scope)?.question).toBe(expected);
  });

  test("KNW-001 driveway replacement retrieves a concrete driveway assembly", () => {
    const result = knowledge.matchScope(
      "Replace 250 sq ft of cracked concrete driveway, 4 inch slab, broom finish, include sawcut edges and haul-off.",
      5,
    );
    expect(result.detectedTrade).toBe("Concrete");
    expect(result.matchedAssemblies.map(({ name }) => name.toLowerCase())).toEqual(
      expect.arrayContaining([expect.stringContaining("driveway")]),
    );
  });

  test("KNW-002 an incomplete roof repair scope flags missing quantities", () => {
    const result = knowledge.matchScope("Replace damaged roof shingles over the back porch.");
    expect(result.detectedTrade).toBe("Roofing");
    expect(result.reviewWarnings).toEqual(
      expect.arrayContaining([expect.stringContaining("No clear quantity cue")]),
    );
  });

  test("CBK-001 a matching legacy catalog record retains its provenance", () => {
    const results = searchKnowledgeRecords([wallCovering], "wallpaper", 3);
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ id: wallCovering.id, provenanceStatus: "unverified-legacy" });
  });

  // Isolate the false positive at the production search seam. Jest treats a
  // future unexpected pass as a failure so the baseline cannot silently drift.
  test.failing("KNW-003 searching for wall should exclude wallpaper-only records", () => {
    expect(searchKnowledgeRecords([wallCovering], "wall", 3)).toEqual([]);
  });
});
