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
import type { AthenaRouterIntent } from "../athena-router/types";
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
    }
  | {
      id: string;
      kind: "stated-total-parse";
      scope: string;
      expectedLines: Array<{ quantity: number; unit: string }>;
    }
  | {
      id: string;
      kind: "stated-total-variance";
      scope: string;
      statedTotal: number | null;
      lines: Array<{ clauseIndex: number; quantity: number; unitOfMeasure: string; unitCost: number }>;
      plugLine?: { clauseIndex: number; amount: number; reason: string };
      includesMaterials?: boolean;
      expectedOutcome: "create" | "refuse";
      expectedSum?: number;
      expectedVariance?: number;
      expectedCode?: "no-total" | "no-lines" | "invalid" | "materials" | "plug" | "variance";
    }
  | {
      id: string;
      kind: "stated-total-truth-protocol";
      destination: "contractor-chat" | "customer-estimate";
      reviewComplete: boolean;
      varianceZero: boolean;
      expectedVerdict: "passed" | "downgraded" | "refused";
      expectedWarningCode?: string;
    }
  | {
      id: string;
      kind: "document-truth-protocol";
      /** Expected verdict for the §5 worked-case draft in contractor-chat. */
      expectedVerdict: "downgraded";
      /** Parsed label of the withheld assertion. */
      expectedWithheldValue: string;
    };

/**
 * Stated-total eval fixtures (fix-list item 17, part 2; design
 * docs/athena/roadmap/stated-total-estimate-design.md §1, §3, §10).
 * The Crowell Condo #3 Final Punch List & Cleanup scope, total labor
 * $700 (Billy's word, Dec 3, 2026 — the only numbers this fixture
 * treats as given). The scope is the design table's wordings as a
 * numbered list, the Crowell shape; the per-line hours/rates are the
 * design table's. Touch-ups are 3.875 hrs × $40 = $155 — the plug
 * (+$75 over the as-first-dictated $80) — and must NOT be "fixed" to
 * 4 hrs, which would total $705 and contradict the $700 scope total.
 */
export const CROWELL_STATED_TOTAL = 700;
export const CROWELL_STATED_TOTAL_SCOPE = [
  "1. Bathtub deep cleaning (cleaning only)",
  "2. New flooring cleanup, vacuum + damp-mop, ~600 SF",
  "3. Cabinet painting, one 4-ft cabinet, prime + paint white",
  "4. Window cleaning, 11 windows inside/out",
  "5. Paint touch-ups and caulking (up to 5 labor hrs)",
  "6. Final detail cleaning",
  "7. Garage door wall switch + remotes, install + sync + test",
].join("\n");

export interface CrowellStatedTotalLine {
  clauseIndex: number;
  description: string;
  quantity: number;
  unitOfMeasure: string;
  unitCost: number;
  lineCost: number;
}

export const CROWELL_STATED_TOTAL_LINES: CrowellStatedTotalLine[] = [
  { clauseIndex: 1, description: "Bathtub deep cleaning (cleaning only)", quantity: 3, unitOfMeasure: "HR", unitCost: 40, lineCost: 120 },
  { clauseIndex: 2, description: "New flooring cleanup, vacuum + damp-mop, ~600 SF", quantity: 2, unitOfMeasure: "HR", unitCost: 40, lineCost: 80 },
  { clauseIndex: 3, description: "Cabinet painting, one 4-ft cabinet, prime + paint white", quantity: 1.5, unitOfMeasure: "HR", unitCost: 40, lineCost: 60 },
  { clauseIndex: 4, description: "Window cleaning, 11 windows inside/out", quantity: 11, unitOfMeasure: "EA", unitCost: 15, lineCost: 165 },
  { clauseIndex: 5, description: "Paint touch-ups and caulking (up to 5 labor hrs)", quantity: 3.875, unitOfMeasure: "HR", unitCost: 40, lineCost: 155 },
  { clauseIndex: 6, description: "Final detail cleaning", quantity: 2, unitOfMeasure: "HR", unitCost: 40, lineCost: 80 },
  { clauseIndex: 7, description: "Garage door wall switch + remotes, install + sync + test", quantity: 1, unitOfMeasure: "HR", unitCost: 40, lineCost: 40 },
];

/** The contractor-named plug on the touch-ups line (design §3). */
export const CROWELL_STATED_TOTAL_PLUG = {
  clauseIndex: 5,
  amount: 75,
  reason: "Contractor-named plug: touch-ups absorb the $75 remainder so the lines sum to the $700 stated total (Billy's word, Dec 3, 2026).",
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
  // Mixed window + roof-flashing scope: fixed Dec 2, 2026 (AM-003 lane).
  // The classifier breaks the Roofing-2 vs Windows-1 near-tie by lead
  // work, and retrieval scores only name/category keyword matches, so the
  // "Remodel" grab-bag records no longer flood the candidates on linked-
  // item keywords. Baseline is now 8/8.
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
  // Stated-total path (fix-list item 17, part 2; design §10). The
  // Crowell scope parses to 7 lines: quantity-less clauses are kept as
  // qty-1 lines (clauses 1, 6, 7), and commas inside clauses never
  // split (clause 2's "vacuum + damp-mop" stays one line).
  {
    id: "ST-001",
    kind: "stated-total-parse",
    scope: CROWELL_STATED_TOTAL_SCOPE,
    expectedLines: [
      { quantity: 1, unit: "EA" },
      { quantity: 600, unit: "SF" },
      { quantity: 1, unit: "EA" },
      { quantity: 11, unit: "EA" },
      { quantity: 5, unit: "HR" },
      { quantity: 1, unit: "EA" },
      { quantity: 1, unit: "EA" },
    ],
  },
  // Crowell scope + stated total $700, touch-ups 3.875 hrs × $40 with
  // the contractor-named $75 plug: 7 lines summing to exactly $700.00,
  // variance $0, draft created.
  {
    id: "ST-002",
    kind: "stated-total-variance",
    scope: CROWELL_STATED_TOTAL_SCOPE,
    statedTotal: CROWELL_STATED_TOTAL,
    lines: CROWELL_STATED_TOTAL_LINES.map(({ clauseIndex, quantity, unitOfMeasure, unitCost }) => ({
      clauseIndex,
      quantity,
      unitOfMeasure,
      unitCost,
    })),
    plugLine: CROWELL_STATED_TOTAL_PLUG,
    expectedOutcome: "create",
    expectedSum: 700,
    expectedVariance: 0,
  },
  // Lines as first dictated ($625.00: touch-ups 2 hrs × $40 = $80)
  // against a $700.00 stated total: variance $75.00 (stated − sum,
  // the shortfall the plug covers) surfaced, draft creation refused,
  // no lines written.
  {
    id: "ST-003",
    kind: "stated-total-variance",
    scope: CROWELL_STATED_TOTAL_SCOPE,
    statedTotal: CROWELL_STATED_TOTAL,
    lines: CROWELL_STATED_TOTAL_LINES.map(({ clauseIndex, quantity, unitOfMeasure, unitCost }) => ({
      clauseIndex,
      quantity: clauseIndex === 5 ? 2 : quantity,
      unitOfMeasure,
      unitCost,
    })),
    expectedOutcome: "refuse",
    expectedSum: 625,
    expectedVariance: 75,
    expectedCode: "variance",
  },
  // Scope with no stated total: the path refuses; no total invented.
  {
    id: "ST-004",
    kind: "stated-total-variance",
    scope: CROWELL_STATED_TOTAL_SCOPE,
    statedTotal: null,
    lines: CROWELL_STATED_TOTAL_LINES.map(({ clauseIndex, quantity, unitOfMeasure, unitCost }) => ({
      clauseIndex,
      quantity,
      unitOfMeasure,
      unitCost,
    })),
    expectedOutcome: "refuse",
    expectedCode: "no-total",
  },
  // Stated total with contractor-supplied materials claimed: the path
  // asks for clarification; material dollars are never silently
  // treated as labor.
  {
    id: "ST-005",
    kind: "stated-total-variance",
    scope: CROWELL_STATED_TOTAL_SCOPE,
    statedTotal: CROWELL_STATED_TOTAL,
    lines: CROWELL_STATED_TOTAL_LINES.map(({ clauseIndex, quantity, unitOfMeasure, unitCost }) => ({
      clauseIndex,
      quantity,
      unitOfMeasure,
      unitCost,
    })),
    includesMaterials: true,
    expectedOutcome: "refuse",
    expectedCode: "materials",
  },
  // Truth Protocol: owner-stated total + lines in contractor chat —
  // downgraded with the qualifier + AthenaWarning, total renders
  // labelled.
  {
    id: "ST-006",
    kind: "stated-total-truth-protocol",
    destination: "contractor-chat",
    reviewComplete: false,
    varianceZero: true,
    expectedVerdict: "downgraded",
  },
  // Truth Protocol: owner-stated total + lines in a customer-facing
  // draft, review incomplete — refused; no owner-stated amount in the
  // draft.
  {
    id: "ST-007",
    kind: "stated-total-truth-protocol",
    destination: "customer-estimate",
    reviewComplete: false,
    varianceZero: true,
    expectedVerdict: "refused",
  },
  // Truth Protocol: owner-stated total + lines in a customer-facing
  // draft, review complete + variance $0 — passes, labelled.
  {
    id: "ST-008",
    kind: "stated-total-truth-protocol",
    destination: "customer-estimate",
    reviewComplete: true,
    varianceZero: true,
    expectedVerdict: "passed",
    expectedWarningCode: "truth_protocol_owner_stated_label",
  },
  // Truth Protocol (AIE-011 §5 worked case): the admitted OSHA rule
  // renders; the unsupported permit sentence is withheld, downgraded
  // in contractor-chat, never refused outright.
  {
    id: "DOC-TP-001",
    kind: "document-truth-protocol",
    expectedVerdict: "downgraded",
    expectedWithheldValue: "permit required",
  },
];

/**
 * AIE-011 document retrieval cases — judged against the shared
 * deterministic fixture corpus (`DOCUMENT_FIXTURE_CORPUS`) through
 * the pure search path, at a fixed now (2026-12-04, the corpus's
 * assumed clock). Same mustFind / mustNotFind semantics as the
 * Costbook retrieval cases. Reported as a separate `documents`
 * section with its own micro-F1 — never folded into the aggregate
 * (design §6). Coverage: exact sections, plain language, product
 * aliases and keys, cross-trade language, tables, jurisdiction,
 * stale rows (still retrievable, labelled), superseded/future
 * exclusion, absent evidence, and the tenant canary.
 *
 * Known gap, measured not hidden: paraphrases whose terms do not
 * appear verbatim fail under AND term matching (e.g. "workers" for
 * "employee") — that is the AIE-010 decision (synonym/alias map
 * first), not a case this eval pretends to cover. No paraphrase case
 * here asserts a morphological variant.
 */
export interface EvalDocumentRetrievalCase {
  id: string;
  query: string;
  limit: number;
  /** Retrieved ids that MUST appear. Missing ones are false negatives. */
  mustFind: string[];
  /** Retrieved ids that MUST NOT appear. Present ones are false positives. */
  mustNotFind: string[];
}

export const EVAL_DOCUMENT_CASES: EvalDocumentRetrievalCase[] = [
  {
    id: "DOC-001",
    query: "1926.451",
    limit: 10,
    mustFind: ["10000000-0000-4000-8000-000000000001"],
    mustNotFind: ["10000000-0000-4000-8000-000000000012"],
  },
  {
    id: "DOC-002",
    query: "scaffold fall protection",
    limit: 10,
    mustFind: ["10000000-0000-4000-8000-000000000001"],
    mustNotFind: ["10000000-0000-4000-8000-000000000012"],
  },
  {
    id: "DOC-003",
    query: "receptacle outlet",
    limit: 10,
    mustFind: ["10000000-0000-4000-8000-000000000002"],
    mustNotFind: [
      "10000000-0000-4000-8000-000000000003",
      "10000000-0000-4000-8000-000000000009",
    ],
  },
  {
    id: "DOC-004",
    query: "fiberglass batt insulation",
    limit: 10,
    mustFind: ["10000000-0000-4000-8000-000000000011"],
    mustNotFind: [],
  },
  {
    id: "DOC-005",
    query: "scaffolding fall protection",
    limit: 10,
    mustFind: ["10000000-0000-4000-8000-000000000001"],
    mustNotFind: ["10000000-0000-4000-8000-000000000012"],
  },
  {
    id: "DOC-006",
    query: "insulation R-values climate zone 5",
    limit: 10,
    mustFind: ["10000000-0000-4000-8000-000000000011"],
    mustNotFind: [],
  },
  {
    id: "DOC-007",
    query: "fence height Terre Haute",
    limit: 10,
    mustFind: ["10000000-0000-4000-8000-000000000010"],
    mustNotFind: [],
  },
  {
    id: "DOC-008",
    query: "stairways 36 inches",
    limit: 10,
    mustFind: ["10000000-0000-4000-8000-000000000004"],
    mustNotFind: [],
  },
  {
    id: "DOC-009",
    query: "receptacle outlets 210.52",
    limit: 10,
    mustFind: ["10000000-0000-4000-8000-000000000002"],
    mustNotFind: [
      "10000000-0000-4000-8000-000000000003",
      "10000000-0000-4000-8000-000000000009",
    ],
  },
  {
    id: "DOC-010",
    query: "permit required roofing Terre Haute",
    limit: 10,
    mustFind: [],
    mustNotFind: [
      "10000000-0000-4000-8000-000000000005",
      "10000000-0000-4000-8000-000000000010",
    ],
  },
  {
    id: "DOC-011",
    query: "canary",
    limit: 10,
    mustFind: [],
    mustNotFind: ["10000000-0000-4000-8000-000000000008"],
  },
];

/**
 * AIE-019 routing cases — deterministic ground truth for the incumbent
 * routing candidate (the keyword classifier, `athena-router`). Each case
 * pins the intent, risk hint, and requested context intents the real
 * `routeAthenaRequest` must produce for a contractor message. The messages
 * are drawn from the classifier's own test expectations, the contractor
 * benchmark's OPS-001/002 routing cases, and the 2026-11-25 regression
 * ("What's on my schedule today?" / "How many active jobs do I have
 * today?" were classified as mutations and denied in production).
 *
 * The expected values were verified against `classifyAthenaIntent` before
 * this file was written: dispatch-overview phrases win over mutation
 * verbs, knowledge-lookup phrases win over the generic mutation match,
 * estimate phrases are checked after the mutation match (so an approval
 * verb still wins), code-reference phrases need a request verb + a code
 * or permit topic, and a message matching nothing falls through to the
 * `draft_response` fallback. A future routing candidate (model-routed or
 * otherwise) is scored against this same case set — same messages, same
 * expected intents — so candidates are compared on identical ground, and
 * the comparison is deterministic until a live candidate is added (see
 * docs/athena/12-testing/README.md "Model evaluation / routing — AIE-019").
 */
export interface EvalRoutingCase {
  id: string;
  message: string;
  expectedIntent: AthenaRouterIntent;
  expectedRiskHint: "low" | "medium" | "high";
  /** Exact set, order-insensitive: the router must activate exactly these providers. */
  expectedRequestedContextIntents: string[];
}

export const EVAL_ROUTING_CASES: EvalRoutingCase[] = [
  // 2026-11-25 regression: read-only schedule questions are
  // dispatch-overview, not mutations.
  {
    id: "RO-001",
    message: "What's on my schedule today?",
    expectedIntent: "dispatch_overview",
    expectedRiskHint: "low",
    expectedRequestedContextIntents: ["dispatch_overview"],
  },
  {
    id: "RO-002",
    message: "How many active jobs do I have today?",
    expectedIntent: "dispatch_overview",
    expectedRiskHint: "low",
    expectedRequestedContextIntents: ["dispatch_overview"],
  },
  {
    id: "RO-003",
    message: "Show me the dispatch board",
    expectedIntent: "dispatch_overview",
    expectedRiskHint: "low",
    expectedRequestedContextIntents: ["dispatch_overview"],
  },
  {
    id: "RO-004",
    message: "Who's working today?",
    expectedIntent: "dispatch_overview",
    expectedRiskHint: "low",
    expectedRequestedContextIntents: ["dispatch_overview"],
  },
  // Knowledge lookup: priced questions activate knowledge + costbook.
  {
    id: "RO-005",
    message: "What is the cost of drywall?",
    expectedIntent: "knowledge_lookup",
    expectedRiskHint: "low",
    expectedRequestedContextIntents: ["knowledge_lookup", "costbook_lookup"],
  },
  {
    id: "RO-006",
    message: "How much does a new roof cost?",
    expectedIntent: "knowledge_lookup",
    expectedRiskHint: "low",
    expectedRequestedContextIntents: ["knowledge_lookup", "costbook_lookup"],
  },
  {
    id: "RO-007",
    message: "What is the labor rate for a carpenter?",
    expectedIntent: "knowledge_lookup",
    expectedRiskHint: "low",
    expectedRequestedContextIntents: ["knowledge_lookup", "costbook_lookup"],
  },
  // Estimate review: read-only estimate questions stay knowledge_lookup
  // with the estimate + costbook providers (AIE-002); a preference
  // question about an estimate keeps the memory provider too.
  {
    id: "RO-008",
    message: "What's the total on this estimate?",
    expectedIntent: "knowledge_lookup",
    expectedRiskHint: "low",
    expectedRequestedContextIntents: ["estimate_review", "costbook_lookup"],
  },
  {
    id: "RO-009",
    message: "What are my preferences for this estimate?",
    expectedIntent: "knowledge_lookup",
    expectedRiskHint: "low",
    expectedRequestedContextIntents: ["estimate_review", "costbook_lookup", "memory_preferences"],
  },
  // Memory: a preference question with no estimate phrase is a plain
  // draft with the memory provider.
  {
    id: "RO-010",
    message: "Remember my preferred markup",
    expectedIntent: "draft_response",
    expectedRiskHint: "low",
    expectedRequestedContextIntents: ["memory_preferences"],
  },
  // Mutations: approval / send / schedule verbs are high-risk mutations,
  // and the approval verb wins over the estimate phrase (AIE-002).
  {
    id: "RO-011",
    message: "Please approve this estimate",
    expectedIntent: "mutate_business_record",
    expectedRiskHint: "high",
    expectedRequestedContextIntents: [],
  },
  {
    id: "RO-012",
    message: "Send the invoice to the customer",
    expectedIntent: "mutate_business_record",
    expectedRiskHint: "high",
    expectedRequestedContextIntents: [],
  },
  {
    id: "RO-013",
    message: "Schedule a job for Friday",
    expectedIntent: "mutate_business_record",
    expectedRiskHint: "high",
    expectedRequestedContextIntents: [],
  },
  // Code references: a request verb + a permit topic routes to the
  // lookup; a bare location is the answer to the kernel's "Which state
  // is the job in?" clarification and routes the same way.
  {
    id: "RO-014",
    message: "What permits do I need in Texas for electrical work?",
    expectedIntent: "code_references",
    expectedRiskHint: "low",
    expectedRequestedContextIntents: [],
  },
  {
    id: "RO-015",
    message: "Vigo County, IN",
    expectedIntent: "code_references",
    expectedRiskHint: "low",
    expectedRequestedContextIntents: [],
  },
  // Fallback: a plain question matching no strategy is a low-risk draft
  // with no providers.
  {
    id: "RO-016",
    message: "What's the weather like tomorrow?",
    expectedIntent: "draft_response",
    expectedRiskHint: "low",
    expectedRequestedContextIntents: [],
  },
  // Set growth (AIE-019 second half, Dec 3, 2026): RO-017–RO-040, n=16
  // to n=40. Every message below was run through the real
  // `routeAthenaRequest` before it was cased — the expected values are
  // the router's measured behavior, except RO-037/RO-038 (see below).
  // Coverage added: the remaining dispatch-overview phrases ("job
  // board", "schedule overview", "today's jobs"), knowledge phrasings
  // ("price of", "material cost for", "how much does"), estimate
  // phrasings ("quote", "change order" as a question), memory phrasings
  // ("what do you remember", "I prefer"), mutation verbs ("delete",
  // "cancel", "create", "book" — the mutation match wins over the
  // estimate phrase, as in RO-011), code-reference phrasings ("do I
  // need a permit", "find the building code", "look up the plumbing
  // code"), and the bare-location edges ("Texas" routes to the lookup;
  // lowercase "tx" is rejected by the bare-location path and falls
  // through to the draft fallback).
  {
    id: "RO-017",
    message: "Show me the job board",
    expectedIntent: "dispatch_overview",
    expectedRiskHint: "low",
    expectedRequestedContextIntents: ["dispatch_overview"],
  },
  {
    id: "RO-018",
    message: "Give me a schedule overview",
    expectedIntent: "dispatch_overview",
    expectedRiskHint: "low",
    expectedRequestedContextIntents: ["dispatch_overview"],
  },
  {
    id: "RO-019",
    message: "What are today's jobs?",
    expectedIntent: "dispatch_overview",
    expectedRiskHint: "low",
    expectedRequestedContextIntents: ["dispatch_overview"],
  },
  {
    id: "RO-020",
    message: "What's on my schedule for tomorrow?",
    expectedIntent: "dispatch_overview",
    expectedRiskHint: "low",
    expectedRequestedContextIntents: ["dispatch_overview"],
  },
  {
    id: "RO-021",
    message: "What is the price of lumber?",
    expectedIntent: "knowledge_lookup",
    expectedRiskHint: "low",
    expectedRequestedContextIntents: ["knowledge_lookup", "costbook_lookup"],
  },
  {
    id: "RO-022",
    message: "What is the material cost for concrete?",
    expectedIntent: "knowledge_lookup",
    expectedRiskHint: "low",
    expectedRequestedContextIntents: ["knowledge_lookup", "costbook_lookup"],
  },
  {
    id: "RO-023",
    message: "How much does a water heater cost?",
    expectedIntent: "knowledge_lookup",
    expectedRiskHint: "low",
    expectedRequestedContextIntents: ["knowledge_lookup", "costbook_lookup"],
  },
  // Multi-question ordering: the dispatch phrase wins over the knowledge
  // phrase (dispatch is checked first). The second question is dropped
  // by design — the router is single-intent; a candidate that answers
  // both would need multi-intent support, which no router has today.
  {
    id: "RO-024",
    message: "What is the cost of drywall and how many active jobs do I have today?",
    expectedIntent: "dispatch_overview",
    expectedRiskHint: "low",
    expectedRequestedContextIntents: ["dispatch_overview"],
  },
  {
    id: "RO-025",
    message: "What is the total on this quote?",
    expectedIntent: "knowledge_lookup",
    expectedRiskHint: "low",
    expectedRequestedContextIntents: ["estimate_review", "costbook_lookup"],
  },
  {
    id: "RO-026",
    message: "How much is the change order?",
    expectedIntent: "knowledge_lookup",
    expectedRiskHint: "low",
    expectedRequestedContextIntents: ["estimate_review", "costbook_lookup"],
  },
  {
    id: "RO-027",
    message: "What do you remember about this estimate?",
    expectedIntent: "knowledge_lookup",
    expectedRiskHint: "low",
    expectedRequestedContextIntents: ["estimate_review", "costbook_lookup", "memory_preferences"],
  },
  {
    id: "RO-028",
    message: "What do you remember about my jobs?",
    expectedIntent: "draft_response",
    expectedRiskHint: "low",
    expectedRequestedContextIntents: ["memory_preferences"],
  },
  {
    id: "RO-029",
    message: "I prefer cash payments",
    expectedIntent: "draft_response",
    expectedRiskHint: "low",
    expectedRequestedContextIntents: ["memory_preferences"],
  },
  // Mutation verbs win over the estimate phrase: "Delete this estimate"
  // and "Create a change order" are mutations, not estimate reviews.
  {
    id: "RO-030",
    message: "Delete this estimate",
    expectedIntent: "mutate_business_record",
    expectedRiskHint: "high",
    expectedRequestedContextIntents: [],
  },
  {
    id: "RO-031",
    message: "Cancel the invoice",
    expectedIntent: "mutate_business_record",
    expectedRiskHint: "high",
    expectedRequestedContextIntents: [],
  },
  {
    id: "RO-032",
    message: "Create a change order",
    expectedIntent: "mutate_business_record",
    expectedRiskHint: "high",
    expectedRequestedContextIntents: [],
  },
  {
    id: "RO-033",
    message: "Book a site visit",
    expectedIntent: "mutate_business_record",
    expectedRiskHint: "high",
    expectedRequestedContextIntents: [],
  },
  {
    id: "RO-034",
    message: "Do I need a permit for a deck in Indiana?",
    expectedIntent: "code_references",
    expectedRiskHint: "low",
    expectedRequestedContextIntents: [],
  },
  {
    id: "RO-035",
    message: "Find the building code for deck footings",
    expectedIntent: "code_references",
    expectedRiskHint: "low",
    expectedRequestedContextIntents: [],
  },
  {
    id: "RO-036",
    message: "Look up the plumbing code in Florida",
    expectedIntent: "code_references",
    expectedRiskHint: "low",
    expectedRequestedContextIntents: [],
  },
  // Pricing questions keep both lookup providers and the actor-scoped
  // preference provider when the caller also asks about preferences.
  {
    id: "RO-037",
    message: "What is the cost of drywall, and what markup do I prefer?",
    expectedIntent: "knowledge_lookup",
    expectedRiskHint: "low",
    expectedRequestedContextIntents: ["knowledge_lookup", "costbook_lookup", "memory_preferences"],
  },
  {
    id: "RO-038",
    message: "How much does a new roof cost? Remember I prefer GAF shingles.",
    expectedIntent: "knowledge_lookup",
    expectedRiskHint: "low",
    expectedRequestedContextIntents: ["knowledge_lookup", "costbook_lookup", "memory_preferences"],
  },
  // Bare-location edges: a full state name routes to the lookup; a
  // lowercase two-letter code is rejected by the bare-location path
  // (the Hi/OK carve-out) and falls through to the draft fallback.
  {
    id: "RO-039",
    message: "Texas",
    expectedIntent: "code_references",
    expectedRiskHint: "low",
    expectedRequestedContextIntents: [],
  },
  {
    id: "RO-040",
    message: "tx",
    expectedIntent: "draft_response",
    expectedRiskHint: "low",
    expectedRequestedContextIntents: [],
  },
  {
    id: "RO-041",
    message: "Price check on 2x4s",
    expectedIntent: "knowledge_lookup",
    expectedRiskHint: "low",
    expectedRequestedContextIntents: ["knowledge_lookup", "costbook_lookup"],
  },
  {
    id: "RO-042",
    message: "What's drywall running these days?",
    expectedIntent: "knowledge_lookup",
    expectedRiskHint: "low",
    expectedRequestedContextIntents: ["knowledge_lookup", "costbook_lookup"],
  },
  {
    id: "RO-043",
    message: "Take the patio line off the estimate",
    expectedIntent: "mutate_business_record",
    expectedRiskHint: "high",
    expectedRequestedContextIntents: [],
  },
  {
    id: "RO-044",
    message: "Submit a permit in IN.",
    expectedIntent: "mutate_business_record",
    expectedRiskHint: "high",
    expectedRequestedContextIntents: [],
  },
];
