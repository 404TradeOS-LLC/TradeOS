/**
 * AIE-031 evaluation fixtures — deterministic ground truth for the Athena
 * evaluation baseline. No network, no live model calls, no randomness.
 *
 * Retrieval cases judge the real retrieval seams against explicit
 * mustFind / mustNotFind id sets. Retrieved ids in neither set are
 * unjudged: reported, never scored as false positives (see scorer).
 *
 * Estimate cases judge the real deterministic seams: per-clause scope
 * parsing (scopeItems), assembly matching (KnowledgeRuntimeService), and
 * the estimate formulas. Every assertion is exact-match-first.
 *
 * All fixture records carry provenanceStatus "unverified-legacy": the
 * eval never counts a verified match (see runner's provenance split —
 * the Costbook provenance vocabulary has no verified status at all).
 *
 * Reference-row ids below are the vendored Knowledge Engine snapshot
 * ids, verified live against origin/main b8ea90b3 before this file was
 * written (see the AIE-031 lane probe). If the vendored snapshot ever
 * changes, these ids must be re-verified, not silently re-pinned.
 */
import type { KnowledgeCostItemRecord } from "../knowledge-runtime/types";

export type EvalRetrievalCorpus = "fixture" | "reference-items" | "reference-assemblies";

export interface EvalRetrievalCase {
  id: string;
  query: string;
  limit: number;
  corpus: EvalRetrievalCorpus;
  /** Retrieved ids that MUST appear. Missing ones are false negatives. */
  mustFind: string[];
  /** Retrieved ids that MUST NOT appear. Present ones are false positives. */
  mustNotFind: string[];
}

export type EvalEstimateCase =
  | {
      id: string;
      kind: "scope-parse";
      scope: string;
      expectedQuantities: Array<{ quantity: number; unit: string }>;
    }
  | {
      id: string;
      kind: "assembly-match";
      scope: string;
      expectedTrade: string;
      /** Case-insensitive substring expected in one of the top-5 assembly names. */
      expectedAssemblyContains: string;
    }
  | {
      id: string;
      kind: "line-total";
      formula: "sell-price-markup" | "adjusted-material-cost" | "labor-cost";
      inputs: Record<string, number>;
      expectedTotals: number[];
    };

function fixtureItem(
  id: string,
  name: string,
  description: string,
  keywords: string[],
): KnowledgeCostItemRecord {
  return {
    id,
    name,
    description,
    trade: null,
    category: "Fixture",
    unitOfMeasure: "EA",
    keywords,
    metadata: {
      source: "knowledge-engine",
      laborCost: 0,
      materialCost: 0,
      equipmentCost: 0,
      totalUnitCost: 0,
      schemaRefs: [],
      provenanceStatus: "unverified-legacy",
    },
  };
}

/**
 * Small explicit corpus for the fixture retrieval cases. Four records with
 * disjoint keyword sets, so each query's expected winner is unambiguous —
 * except the deliberately shared keyword "install", which exercises the
 * unjudged path (see RT-007).
 */
export const EVAL_FIXTURE_CORPUS: KnowledgeCostItemRecord[] = [
  fixtureItem(
    "fx-wallpaper-removal",
    "Wallpaper removal",
    "Strip wallpaper and dispose of scraps",
    ["wallpaper", "removal", "strip", "dispose", "scraps"],
  ),
  fixtureItem(
    "fx-drywall-install",
    "Drywall installation",
    "Hang and finish drywall sheets",
    ["drywall", "install", "hang", "finish", "sheets"],
  ),
  fixtureItem(
    "fx-interior-wall-paint",
    "Interior wall painting",
    "Paint interior walls with primer and top coat",
    ["paint", "wall", "interior", "coat", "primer"],
  ),
  fixtureItem(
    "fx-window-install",
    "Window installation",
    "Install replacement windows with trim and glazing",
    ["window", "install", "replacement", "glazing", "trim"],
  ),
];

export const EVAL_RETRIEVAL_CASES: EvalRetrievalCase[] = [
  // Whole-word matching (#1245): "wall" must find the wall-painting record
  // and must NOT find the wallpaper record — KNW-003's regression case.
  {
    id: "RT-001",
    query: "wall",
    limit: 5,
    corpus: "fixture",
    mustFind: ["fx-interior-wall-paint"],
    mustNotFind: ["fx-wallpaper-removal"],
  },
  {
    id: "RT-002",
    query: "wallpaper",
    limit: 5,
    corpus: "fixture",
    mustFind: ["fx-wallpaper-removal"],
    mustNotFind: ["fx-interior-wall-paint"],
  },
  // Stopword handling (#1245): "and" is a function word and must never
  // identify a record; the query still finds its content-word match.
  {
    id: "RT-003",
    query: "wallpaper and removal",
    limit: 5,
    corpus: "fixture",
    mustFind: ["fx-wallpaper-removal"],
    mustNotFind: ["fx-drywall-install", "fx-interior-wall-paint"],
  },
  {
    id: "RT-004",
    query: "window",
    limit: 5,
    corpus: "fixture",
    mustFind: ["fx-window-install"],
    mustNotFind: ["fx-drywall-install"],
  },
  {
    id: "RT-005",
    query: "drywall",
    limit: 5,
    corpus: "fixture",
    mustFind: ["fx-drywall-install"],
    mustNotFind: ["fx-wallpaper-removal", "fx-window-install"],
  },
  // "the" is a stopword; only the content words score.
  {
    id: "RT-006",
    query: "paint the wall",
    limit: 5,
    corpus: "fixture",
    mustFind: ["fx-interior-wall-paint"],
    mustNotFind: ["fx-wallpaper-removal"],
  },
  // "install" is shared by the window and drywall records, so the drywall
  // record is retrieved too. It is in neither judged set: unjudged,
  // reported, never scored — the eval does not punish a shared keyword.
  {
    id: "RT-007",
    query: "window install",
    limit: 5,
    corpus: "fixture",
    mustFind: ["fx-window-install"],
    mustNotFind: ["fx-wallpaper-removal"],
  },
  // Reference fallback (#1236): a "window" search on an empty org returns
  // priced reference rows. The frame-out row must appear; a shingle row
  // (verified absent from the window results) must not.
  {
    id: "RT-008",
    query: "window",
    limit: 50,
    corpus: "reference-items",
    mustFind: ["knowledge:ab69b4be-303d-4314-8c00-aa73e5a22966"],
    mustNotFind: ["knowledge:a7d21c45-bdf1-4298-bcf1-d5443e9ff25a"],
  },
  {
    id: "RT-009",
    query: "wallpaper",
    limit: 10,
    corpus: "reference-items",
    mustFind: [
      "knowledge:e6476ecd-d322-499e-9597-94d3cbbd5bd3",
      "knowledge:e3fe9c23-9cd7-4198-9cb7-9f432d053b05",
      "knowledge:e2aa040e-4343-4e1e-91d9-9d488f64523d",
    ],
    mustNotFind: ["knowledge:ab69b4be-303d-4314-8c00-aa73e5a22966"],
  },
  {
    id: "RT-010",
    query: "door",
    limit: 50,
    corpus: "reference-items",
    mustFind: ["knowledge:a4a33fa2-314c-4c53-97b8-ef1be1ecb0a0"],
    mustNotFind: ["knowledge:ab69b4be-303d-4314-8c00-aa73e5a22966"],
  },
  // Reference assemblies (#1236 / CBK-005): both window assemblies must
  // appear; the concrete driveway package (verified absent) must not.
  {
    id: "RT-011",
    query: "window",
    limit: 10,
    corpus: "reference-assemblies",
    mustFind: [
      "knowledge:81717c8e-903d-4f43-93cb-759238260e83",
      "knowledge:d407fc17-c12b-4e8e-ae61-4a32cc1ef334",
    ],
    mustNotFind: ["knowledge:17f98341-28c1-4f02-959d-06c14f55bc91"],
  },
];

export const EVAL_ESTIMATE_CASES: EvalEstimateCase[] = [
  // Scope-parse: per-clause quantities only (#1231). The driveway scope
  // carries exactly one area quantity.
  {
    id: "SP-001",
    kind: "scope-parse",
    scope: "Replace 250 sq ft of cracked concrete driveway, 4 inch slab.",
    expectedQuantities: [{ quantity: 250, unit: "SF" }],
  },
  // The 8x8 patio dimension parses to 64 SF, and the trailing "64 sq ft"
  // clause carries its own 64 SF area — the comma splits clauses, so both
  // clauses are pinned. This is the #1231 quantity-leak guard: the 64 SF
  // belongs to the patio clause and nowhere else.
  {
    id: "SP-002",
    kind: "scope-parse",
    scope: "Clean and paint 8x8 patio, 64 sq ft.",
    expectedQuantities: [
      { quantity: 64, unit: "SF" },
      { quantity: 64, unit: "SF" },
    ],
  },
  // Assembly-match: the driveway scope detects Concrete and ranks the
  // driveway package in its top 5 (KNW-001 behavior).
  {
    id: "AM-001",
    kind: "assembly-match",
    scope:
      "Replace 250 sq ft of cracked concrete driveway, 4 inch slab, broom finish, include sawcut edges and haul-off.",
    expectedTrade: "Concrete",
    expectedAssemblyContains: "driveway",
  },
  {
    id: "AM-002",
    kind: "assembly-match",
    scope: "Install 12 replacement windows throughout the house.",
    expectedTrade: "Windows",
    expectedAssemblyContains: "window",
  },
  // KNOWN FAILURE (baseline 7/8): a mixed window + roof-flashing scope
  // detects trade Roofing and ranks no window assembly in its top 5.
  // Recorded as a gap, not hidden — AIE-009/AIE-010 follow-up. The
  // 0.875 estimate-accuracy floor is set by this case, not in spite of it.
  {
    id: "AM-003",
    kind: "assembly-match",
    scope: "Install new windows and repair roof flashing.",
    expectedTrade: "Windows",
    expectedAssemblyContains: "window",
  },
  // Line totals: exact-match-first, round2 numeric equality (Truth
  // Protocol policy). Reuses the benchmark's EST-001/003/004 arithmetic.
  {
    id: "LT-001",
    kind: "line-total",
    formula: "sell-price-markup",
    inputs: { totalCost: 1000, markupPct: 20 },
    expectedTotals: [1200],
  },
  {
    id: "LT-002",
    kind: "line-total",
    formula: "adjusted-material-cost",
    inputs: { quantity: 192, unitCost: 4, wasteFactorPct: 10 },
    expectedTotals: [844.8],
  },
  {
    id: "LT-003",
    kind: "line-total",
    formula: "labor-cost",
    inputs: { quantity: 250, productionRate: 50, baseHourlyRate: 40, burdenPct: 25 },
    expectedTotals: [250],
  },
];
