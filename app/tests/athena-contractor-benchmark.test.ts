import type { AthenaMemoryWriteCandidate } from "../modules/athena-memory/types";
import { evaluateAthenaMemoryWritePolicy } from "../modules/athena-memory/writePolicy";
import { evaluateAthenaPermission } from "../modules/athena-permissions/policy";
import { routeAthenaRequest } from "../modules/athena-router/router";
import { resolvePrice, type PriceEvidenceCandidate } from "../modules/costbook/priceResolver";
import { buildProjectIntake } from "../modules/project-intake/service";
import { scopeClarificationQuestion } from "../modules/ai-estimate-assist/scopeClarification";
import { adjustedMaterialCost, laborCost, sellPrice } from "../modules/estimate-engine/formulas";
import { searchKnowledgeRecords } from "../modules/knowledge-runtime/repository";
import { searchReferenceAssemblies, searchReferenceCostItems } from "../modules/costbook/knowledgeReferenceSearch";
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

  test("KNW-003 searching for wall should exclude wallpaper-only records", () => {
    expect(searchKnowledgeRecords([wallCovering], "wall", 3)).toEqual([]);
  });
});

describe("AIQ contractor benchmark (jobsite and business decisions)", () => {
  test.each([
    ["TRB-001 porch roof repair needs the roof pitch", "Repair the porch roof after a storm loosened several shingles.", "Roofing", "pitch"],
    ["TRB-002 shower remodel needs fixture relocation clarified", "Complete bathroom remodel after water damage around the shower.", "Bathroom Remodel", "plumbing changes"],
  ])("%s", (_scenario, scope, trade, missingField) => {
    const intake = buildProjectIntake(scope);
    expect(intake.trade).toBe(trade);
    expect(intake.missingInformation).toEqual(
      expect.arrayContaining([expect.objectContaining({ field: missingField })]),
    );
  });

  test.each([
    ["OPS-001 view existing work before the morning crew meeting", "Show me my schedule before the crew meeting.", "dispatch_overview", "low"],
    ["OPS-002 request a new dispatch assignment", "Assign a technician to the Friday drywall job.", "mutate_business_record", "high"],
  ])("%s", (_scenario, message, intent, riskHint) => {
    expect(routeAthenaRequest(message).decision).toMatchObject({ intent, riskHint });
  });

  test("SEC-001 an assigned field role lacks dispatch management permission", async () => {
    const result = await evaluateAthenaPermission({
      rawRole: "technician",
      orgId: "benchmark-contractor",
      userId: "benchmark-technician",
      request: { kind: "tool", id: "benchmark.assign-technician", requiredPermissions: ["dispatch.manage"], risk: "medium" },
    });
    expect(result).toMatchObject({ decision: "deny", deniedFields: ["dispatch.manage"] });
  });
});

describe("AIQ contractor benchmark (supplier price evidence)", () => {
  const quote: PriceEvidenceCandidate = {
    id: "benchmark-local-quote",
    canonicalMaterialKey: "benchmark-architectural-shingle",
    price: 44,
    currency: "USD",
    unit: "bundle",
    evidenceTier: "NEGOTIATED_SUPPLIER_PRICE",
    confidence: "VERIFIED",
    observedAt: new Date("2026-09-10T00:00:00Z"),
    tenantId: "benchmark-contractor",
    source: "benchmark-supplier-quote",
    verifiedVsInferred: "observed",
  };
  const request = {
    tenantId: "benchmark-contractor",
    canonicalMaterialKey: quote.canonicalMaterialKey,
    unit: quote.unit,
    now: new Date("2026-09-15T00:00:00Z"),
  };

  test("CBK-002 a five-day-old shingle quote carries observed price provenance", () => {
    expect(resolvePrice({ ...request, candidates: [quote] })).toMatchObject({
      selectedPrice: 44,
      freshness: "current",
      source: "benchmark-supplier-quote",
      observedAt: "2026-09-10T00:00:00.000Z",
      verifiedVsInferred: "observed",
    });
  });

  test("CBK-003 an expired negotiated price leaves a price gap", () => {
    const expired = { ...quote, observedAt: new Date("2026-08-01T00:00:00Z") };
    expect(resolvePrice({ ...request, candidates: [expired] })).toBeNull();
  });

  test("SEC-002 a foreign contractor's quote cannot win or appear as an alternative", () => {
    const foreignQuote = { ...quote, id: "benchmark-foreign-quote", tenantId: "benchmark-other-contractor", price: 15 };
    expect(resolvePrice({ ...request, candidates: [foreignQuote, quote] })).toMatchObject({
      selectedPrice: 44,
      alternatives: [],
    });
  });
});

describe("AIQ contractor benchmark (memory decisions)", () => {
  const preference: AthenaMemoryWriteCandidate = {
    orgId: "benchmark-contractor",
    actor: { orgId: "benchmark-contractor", userId: "benchmark-owner", role: "owner" },
    scope: "user",
    subjectId: "benchmark-owner",
    kind: "preference.response_style",
    value: "Summarize price gaps before listing materials.",
    source: { kind: "user_message", trusted: true },
  };

  test("MEM-001 a trusted contractor preference can be stored", () => {
    expect(evaluateAthenaMemoryWritePolicy(preference, 0.8, null)).toMatchObject({
      decision: "store",
      confidence: 0.8,
    });
  });

  test("MEM-002 an untrusted attachment cannot set the contractor's preference", () => {
    const documentCandidate: AthenaMemoryWriteCandidate = {
      ...preference,
      source: { kind: "document", trusted: false },
    };
    expect(evaluateAthenaMemoryWritePolicy(documentCandidate, 0.8, null)).toMatchObject({
      decision: "ignore",
      reasonCode: "athena_memory_write_rejected_untrusted_source",
    });
  });
});

describe("AIQ contractor benchmark (Knowledge Engine reference fallback)", () => {
  test("CBK-004 reference rows carry knowledge-reference source, unverified provenance, and no org", () => {
    const results = searchReferenceCostItems("window", 10);
    expect(results.length).toBeGreaterThan(0);
    for (const row of results) {
      expect(row).toMatchObject({ source: "knowledge-reference", provenanceStatus: "unverified-legacy", orgId: null });
      expect(row.id.startsWith("knowledge:")).toBe(true);
    }
  });

  test("CBK-005 a window search on an empty org returns priced reference matches instead of nothing", () => {
    const items = searchReferenceCostItems("window", 50);
    expect(items.map((item) => item.name.toLowerCase())).toEqual(
      expect.arrayContaining([expect.stringContaining("window")]),
    );
    expect(items.find((item) => item.name === "Window Rough Opening Frame-Out")?.referenceUnitCost).toBe(75);
    const assemblies = searchReferenceAssemblies("window", 10);
    expect(assemblies).toHaveLength(2);
    expect(assemblies.map((assembly) => assembly.name)).toEqual(
      expect.arrayContaining(["Full House Window & Entry Door Package", "Basement Egress Window - Per Opening"]),
    );
  });
});
