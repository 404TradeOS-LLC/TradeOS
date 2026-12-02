import { searchKnowledgeRecords } from "../modules/knowledge-runtime/repository";
import { rerankByTradeAndScope } from "../modules/knowledge-runtime/matcher";
import type { KnowledgeCostItemRecord, KnowledgeSearchResult } from "../modules/knowledge-runtime/types";

function makeSearchResult(overrides: Partial<KnowledgeSearchResult> & { name: string }): KnowledgeSearchResult {
  const { name, ...rest } = overrides;
  return {
    id: `fixture-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
    type: "assembly",
    name,
    category: "Site Work",
    trade: null,
    unitOfMeasure: "job",
    description: name,
    confidence: 50,
    matchedKeywords: [],
    rationale: "fixture",
    metadata: {},
    provenanceStatus: "unverified-legacy",
    ...rest,
  };
}

function makeCostItem(overrides: Partial<KnowledgeCostItemRecord> & { name: string }): KnowledgeCostItemRecord {
  const { name, ...rest } = overrides;
  return {
    id: `fixture-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
    name,
    category: "Painting",
    trade: null,
    unitOfMeasure: "SF",
    description: name,
    keywords: [],
    metadata: {
      source: "knowledge-engine",
      laborCost: 1,
      materialCost: 0,
      equipmentCost: 0,
      totalUnitCost: 1,
      schemaRefs: [],
      provenanceStatus: "unverified-legacy",
    },
    ...rest,
  };
}

// AIE-009 remainder, slice 1: the knowledge-runtime matcher scores common
// words as keywords — "and" is worth 14 points in scoreRecord, so a scope
// full of function words matches unrelated records. Stopwords must never
// score as keywords.
describe("knowledge-runtime search scoring: stopwords", () => {
  const patchAndPaint = makeCostItem({
    name: "Patch and Paint Walls",
    category: "Painting",
    description: "Patch and paint walls",
    keywords: ["patch", "and", "paint", "walls", "painting"],
  });

  test("a stopword-only query matches nothing", () => {
    expect(searchKnowledgeRecords([patchAndPaint], "and", 3)).toEqual([]);
  });

  test("stopwords do not score as matched keywords", () => {
    const [result] = searchKnowledgeRecords([patchAndPaint], "patch and paint", 3);
    expect(result).toBeDefined();
    expect(result.matchedKeywords).toEqual(["patch", "paint"]);
    // 2 content keywords x 14 + 30 name-phrase bonus + 6 description hit.
    // Before the fix this scored 78 with matchedKeywords ["patch", "and", "paint"].
    expect(result.confidence).toBe(64);
  });

  test("a natural-language question still matches on its content words", () => {
    const copperPipe = makeCostItem({
      name: "Copper Pipe",
      category: "Plumbing",
      description: "Copper pipe per linear foot",
      keywords: ["copper", "pipe", "plumbing"],
    });
    const [result] = searchKnowledgeRecords([copperPipe], "what is the price of copper pipe", 3);
    expect(result).toBeDefined();
    expect(result.matchedKeywords).toEqual(["copper", "pipe"]);
  });

  test("a genuine single keyword still matches", () => {
    const wallpaper = makeCostItem({
      name: "Wallpaper Removal",
      category: "Surface preparation",
      description: "Strip wallpaper and dispose of scraps",
      keywords: ["wallpaper", "removal", "strip", "dispose", "scraps"],
    });
    const results = searchKnowledgeRecords([wallpaper], "wallpaper", 3);
    expect(results).toHaveLength(1);
    expect(results[0].matchedKeywords).toEqual(["wallpaper"]);
  });
});

// AIE-009 remainder, slice 2: the rerank boosted on raw substrings —
// "street" contains "tree", "overhaul" contains "haul", and a "Decking"
// category contains the trade "Deck". Boosts must come from whole-word
// (or whole-phrase) matches only, so a partial word can no longer outrank
// the record the scope actually names.
describe("rerankByTradeAndScope: whole-word boosts", () => {
  test("'street' does not earn the 'tree' boost", () => {
    const results = rerankByTradeAndScope(
      [
        makeSearchResult({ name: "Zebra Tree Removal" }),
        makeSearchResult({ name: "Aardvark Street Sweeping" }),
      ],
      null,
      "Remove a tree stump",
      5
    );
    expect(results.map((entry) => entry.name)).toEqual([
      "Zebra Tree Removal",
      "Aardvark Street Sweeping",
    ]);
  });

  test("'overhaul' does not earn the 'haul' boost", () => {
    const results = rerankByTradeAndScope(
      [
        makeSearchResult({ name: "Zebra Haul-Off Service" }),
        makeSearchResult({ name: "Aardvark Overhaul Labor" }),
      ],
      null,
      "haul off the debris",
      5
    );
    expect(results.map((entry) => entry.name)).toEqual([
      "Zebra Haul-Off Service",
      "Aardvark Overhaul Labor",
    ]);
  });

  test("'Decking' does not earn the 'Deck' category boost", () => {
    const results = rerankByTradeAndScope(
      [
        makeSearchResult({ name: "Zebra Deck Work", category: "Deck", trade: "Deck" }),
        makeSearchResult({ name: "Aardvark Deck Work", category: "Decking", trade: "Deck" }),
      ],
      "Deck",
      "rebuild the deck",
      5
    );
    expect(results.map((entry) => entry.name)).toEqual([
      "Zebra Deck Work",
      "Aardvark Deck Work",
    ]);
  });
});
