import {
  getKnowledgeRepositorySnapshot,
  resetKnowledgeRepositoryCache,
  searchKnowledge,
  searchKnowledgeRecords,
} from "../modules/knowledge-runtime/repository";
import type { KnowledgeCostItemRecord } from "../modules/knowledge-runtime/types";

// S094 (costbook-search-concurrent): reference search is memoized per
// (type, trade, limit, query words) over the immutable vendored snapshot
// and each record's tokens are precomputed once. These tests pin the
// exact pre-change output (golden values captured from origin/main
// before the repair) and the memo's isolation guarantees, so the
// optimization cannot silently change scoring, order, or confidence.

function summarize(results: ReturnType<typeof searchKnowledge>) {
  return results.map((result) => ({
    id: result.id,
    name: result.name,
    confidence: result.confidence,
    matchedKeywords: result.matchedKeywords,
  }));
}

describe("knowledge-runtime search memo (S094)", () => {
  afterEach(() => {
    resetKnowledgeRepositoryCache();
  });

  it("preserves exact scoring, order, and confidence for representative queries", () => {
    expect(summarize(searchKnowledge({ query: "window", type: "costItem", limit: 5 }))).toEqual([
      { id: "bdbaea08-801c-4ca3-ab26-958b5a17d49d", name: "Basement Egress Window Well System", confidence: 60, matchedKeywords: ["window"] },
      { id: "b3b9aa0b-652a-4b51-9ae7-b7cfaabe6ad5", name: "Custom Wood Arch Top Window", confidence: 60, matchedKeywords: ["window"] },
      { id: "bd87377d-a0d9-40f3-8171-24fbfaa67ec0", name: "Garden Window Unit - 3x2 Kitchen Accent", confidence: 60, matchedKeywords: ["window"] },
      { id: "3e7cfe78-9322-49a2-9982-46fb32883366", name: "Glass Block Window - Pre-Assembled 32x16", confidence: 60, matchedKeywords: ["window"] },
      { id: "c9079393-b176-4672-83bc-3643a0634b64", name: "Mullion Install - Window Tight Join", confidence: 60, matchedKeywords: ["window"] },
    ]);
    expect(summarize(searchKnowledge({ query: "concrete driveway", type: "costItem", limit: 3 }))).toEqual([
      { id: "e72af5cc-8291-41ac-bd90-f61c1486d188", name: "Concrete Driveway - 6 Inch Heavy Duty", confidence: 74, matchedKeywords: ["concrete", "driveway"] },
      { id: "806ee056-259e-493c-bec8-4c930b636a39", name: "Anchor Rod Install - Hilti Adhesive", confidence: 30, matchedKeywords: ["concrete"] },
      { id: "15181360-6a32-465f-b4af-3659ebdaa303", name: "Bollard Light - Concrete 3 Ft EA", confidence: 30, matchedKeywords: ["concrete"] },
    ]);
    // Plural query keyword still matches singular record keywords (AM-003).
    expect(summarize(searchKnowledge({ query: "windows", type: "costItem", limit: 2 }))).toEqual([
      { id: "bdbaea08-801c-4ca3-ab26-958b5a17d49d", name: "Basement Egress Window Well System", confidence: 42, matchedKeywords: ["windows"] },
      { id: "b3b9aa0b-652a-4b51-9ae7-b7cfaabe6ad5", name: "Custom Wood Arch Top Window", confidence: 42, matchedKeywords: ["windows"] },
    ]);
    expect(summarize(searchKnowledge({ query: "window", type: "assembly", limit: 5 }))).toEqual([
      { id: "81717c8e-903d-4f43-93cb-759238260e83", name: "Basement Egress Window - Per Opening", confidence: 50, matchedKeywords: ["window"] },
      { id: "d407fc17-c12b-4e8e-ae61-4a32cc1ef334", name: "Full House Window & Entry Door Package", confidence: 50, matchedKeywords: ["window"] },
    ]);
  });

  it("returns identical results on memo hits, with copy isolation", () => {
    const first = searchKnowledge({ query: "copper pipe", type: "costItem", limit: 5 });
    const second = searchKnowledge({ query: "copper pipe", type: "costItem", limit: 5 });
    expect(second).toEqual(first);
    expect(second).not.toBe(first);
    expect(second[0]).not.toBe(first[0]);

    // Mutating a returned result must not poison the memo or the snapshot.
    first[0].name = "Mutated";
    first[0].matchedKeywords.push("mutated");
    (first[0].metadata as Record<string, unknown>).totalUnitCost = -1;
    ((first[0].metadata as Record<string, unknown>).schemaRefs as string[]).push("mutated");

    const third = searchKnowledge({ query: "copper pipe", type: "costItem", limit: 5 });
    expect(third).toEqual(second);
    expect(third[0].name).not.toBe("Mutated");
  });

  it("keys the memo on normalized query words, type, trade, and limit", () => {
    const plain = searchKnowledge({ query: "window", type: "costItem", limit: 5 });
    // Same query words after tokenization: identical scoring by construction.
    expect(searchKnowledge({ query: "  Window!  ", type: "costItem", limit: 5 })).toEqual(plain);
    // A repeated word is a different phrase and must not hit the same entry.
    const repeated = searchKnowledge({ query: "window window", type: "costItem", limit: 5 });
    expect(repeated).not.toEqual(plain);
    expect(repeated).toEqual(
      searchKnowledgeRecords(getKnowledgeRepositorySnapshot().costItems, "window window", 5)
    );
    // Limit and type are part of the key.
    expect(searchKnowledge({ query: "window", type: "costItem", limit: 2 })).toEqual(plain.slice(0, 2));
    expect(searchKnowledge({ query: "window", type: "assembly", limit: 5 })).not.toEqual(plain);
    // Trade filter is part of the key and still filters.
    const traded = searchKnowledge({ query: "window", type: "costItem", limit: 50, trade: "Roofing" });
    expect(traded.every((result) => result.trade === "Roofing")).toBe(true);
    expect(searchKnowledge({ query: "window", type: "costItem", limit: 5 })).toEqual(plain);
  });

  it("stays correct after eviction pressure and after a cache reset", () => {
    const expected = searchKnowledge({ query: "deck railing", type: "costItem", limit: 5 });
    for (let index = 0; index < 200; index += 1) {
      searchKnowledge({ query: `window filler${index}`, type: "costItem", limit: 5 });
    }
    expect(searchKnowledge({ query: "deck railing", type: "costItem", limit: 5 })).toEqual(expected);

    resetKnowledgeRepositoryCache();
    expect(searchKnowledge({ query: "deck railing", type: "costItem", limit: 5 })).toEqual(expected);
  });

  it("pre-tokenized index reflects record mutation instead of serving stale tokens", () => {
    const record: KnowledgeCostItemRecord = {
      id: "fixture-mutation",
      name: "Copper Pipe",
      category: "Plumbing",
      trade: null,
      unitOfMeasure: "LF",
      description: "Copper pipe per linear foot",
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
    };
    expect(searchKnowledgeRecords([record], "copper", 3)).toHaveLength(1);
    record.name = "Steel Stud";
    record.category = "Framing";
    record.description = "Steel stud per linear foot";
    expect(searchKnowledgeRecords([record], "copper", 3)).toEqual([]);
    expect(searchKnowledgeRecords([record], "steel", 3)).toHaveLength(1);
  });
});
