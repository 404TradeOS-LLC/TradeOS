import {
  costbookUnitDatabaseValues,
  normalizeCostbookUnit,
} from "../modules/costbook/canonicalProductMatcher";
import { analyzeCandidateMatch } from "../modules/costbook/candidateMatch";
import { normalizeKnowledgeCostItem } from "../modules/costbook/knowledgeCandidateNormalizer";
import {
  deriveEcecBurdenedLaborCost,
  laborBenchmarkFreshness,
  resolveOewsBenchmark,
  STALE_LABOR_RATE_LABEL,
  TERRE_HAUTE_OEWS_2025_CORE_TRADES,
} from "../modules/costbook/laborBenchmarks";
import { resolvePrice, type PriceEvidenceCandidate } from "../modules/costbook/priceResolver";
import {
  assemblyMaterialCostFreshness,
  pricedAssemblyComponentFreshness,
  pricedAssemblyComponentsWithFreshness,
  PRICED_ASSEMBLY_COMPONENTS,
  PRICED_ASSEMBLY_PASS2_OBSERVED_AT,
  PRICED_ASSEMBLY_SOURCE_OBSERVED_AT,
  PRICED_ASSEMBLY_STALE_LABEL,
} from "../modules/costbook/pricedAssemblies";
import { SUPPLIER_PRICES_47802 } from "../modules/costbook/supplierPrices47802";
import type { KnowledgeCostItemRecord } from "../modules/knowledge-runtime/types";

describe("Costbook UOM aliases ($/LF corpus rows compare)", () => {
  it("strips the $/ price prefix and maps exact renames only", () => {
    expect(normalizeCostbookUnit("$/LF")).toBe("LINEAR_FT");
    expect(normalizeCostbookUnit("LF")).toBe("LINEAR_FT");
    expect(normalizeCostbookUnit("linear feet")).toBe("LINEAR_FT");
    expect(normalizeCostbookUnit("$/SF")).toBe("SQ_FT");
    expect(normalizeCostbookUnit("$/EA")).toBe("EACH");
    expect(normalizeCostbookUnit("$/GAL")).toBe("GALLON");
    // Conversions are never merged: 100 SF = 1 SQ stays two units.
    expect(normalizeCostbookUnit("$/SQ")).toBe("SQ");
    expect(normalizeCostbookUnit("SQ")).not.toBe(normalizeCostbookUnit("SF"));
  });

  it("every $/-spelled corpus row now normalizes to its bare-spelling unit", () => {
    const dollarRows = SUPPLIER_PRICES_47802.filter((row) => row.unit.startsWith("$/"));
    // 574 rows in $/LF + $/SF + $/SQ + $/EA, plus $/PAIR/$/BOX/$/BAG/$/GAL.
    expect(dollarRows.length).toBe(584);
    for (const row of dollarRows) {
      expect(normalizeCostbookUnit(row.unit)).toBe(normalizeCostbookUnit(row.unit.slice(2)));
      expect(normalizeCostbookUnit(row.unit)).not.toContain("$");
    }
  });

  it("database unit values include the $/ spellings a stored row may carry", () => {
    expect(costbookUnitDatabaseValues("LF")).toEqual(
      expect.arrayContaining(["LINEAR_FT", "LF", "$/LF", "$/LINEAR_FT"])
    );
    expect(costbookUnitDatabaseValues("$/SQ")).toEqual(
      expect.arrayContaining(["SQ", "$/SQ", "SQUARE"])
    );
    expect(costbookUnitDatabaseValues("SF")).not.toContain("SQ");
  });

  it("price resolver matches a $/LF candidate against a requested LF", () => {
    const candidate: PriceEvidenceCandidate = {
      id: "dollar-lf",
      canonicalMaterialKey: "LUMBER.SPF.2X4",
      price: 0.52,
      currency: "USD",
      unit: "$/LF",
      evidenceTier: "RECENT_RETAIL_VALIDATION",
      confidence: "MEDIUM",
      observedAt: new Date("2026-12-01T00:00:00.000Z"),
      tenantId: "org-a",
      source: "regional_supplier_evidence",
      verifiedVsInferred: "observed",
    };
    const resolved = resolvePrice({
      tenantId: "org-a",
      canonicalMaterialKey: candidate.canonicalMaterialKey,
      unit: "LF",
      now: new Date("2026-12-15T00:00:00.000Z"),
      candidates: [candidate],
    });
    expect(resolved?.selectedPrice).toBe(0.52);
    expect(resolved?.unit).toBe("LINEAR_FT");
  });

  it("candidate match treats $/LF vs LF as comparable, SF vs SQ as conflict", () => {
    const subject = {
      itemName: "Steel Stud Install",
      unitOfMeasure: "$/LF",
      proposedUnitCost: 2.5,
    };
    const existing = {
      id: "ci-1",
      code: "CI-001",
      name: "Steel Stud Install",
      unitOfMeasure: "LF",
      currentUnitCost: 2,
      isActive: true,
    };
    expect(analyzeCandidateMatch(subject, [existing]).status).toBe("probable-match");
    expect(
      analyzeCandidateMatch({ ...subject, unitOfMeasure: "SF" }, [
        { ...existing, unitOfMeasure: "SQ" },
      ]).status
    ).toBe("conflict");
  });

  it("knowledge normalizer canonicalizes $/LF but still blocks unknown units", () => {
    const record = (unitOfMeasure: string): KnowledgeCostItemRecord =>
      ({
        id: "rec-1",
        name: "Steel Stud Install",
        category: "Framing",
        trade: "Framing",
        unitOfMeasure,
        description: null,
        keywords: [],
        metadata: {
          source: "knowledge-engine",
          laborCost: 1,
          materialCost: 1,
          equipmentCost: 0,
          totalUnitCost: 2,
          schemaRefs: [],
          provenanceStatus: "documented",
          sourceName: "Published unit price book",
          sourceUrl: "https://example.gov/unit-prices/2026",
          sourceDate: "2026-06-01",
          retrievedAt: "2026-09-01T00:00:00.000Z",
          confidence: "medium",
        },
      }) as unknown as KnowledgeCostItemRecord;

    const ready = normalizeKnowledgeCostItem(record("$/LF"));
    expect(ready.outcome).toBe("ready");
    if (ready.outcome === "ready") expect(ready.candidate.unitOfMeasure).toBe("LF");

    const blocked = normalizeKnowledgeCostItem(record("GAL"));
    expect(blocked.outcome).toBe("blocked");
    expect(blocked.classification.blockReasons).toContain("unsupported-unit");
  });
});

describe("Labor 12-month D1 enforcement", () => {
  it("ages a month reference period from its first day, stale past 365 days", () => {
    expect(laborBenchmarkFreshness("2025-05", new Date("2026-05-01T00:00:00.000Z"))).toMatchObject({
      asOfDate: "2025-05-01",
      ageDays: 365,
      stale: false,
      staleLabel: null,
    });
    expect(laborBenchmarkFreshness("2025-05", new Date("2026-05-02T00:00:00.000Z"))).toMatchObject({
      ageDays: 366,
      stale: true,
      staleLabel: STALE_LABOR_RATE_LABEL,
    });
    expect(laborBenchmarkFreshness("", new Date("2026-12-27T00:00:00.000Z")).stale).toBe(true);
  });

  it("resolved May-2025 OEWS benchmarks carry the stale label in Dec 2026", () => {
    const resolved = resolveOewsBenchmark(
      TERRE_HAUTE_OEWS_2025_CORE_TRADES,
      "47-2031",
      new Date("2026-12-27T00:00:00.000Z")
    );
    expect(resolved?.freshness).toMatchObject({
      referencePeriod: "2025-05",
      stale: true,
      staleLabel: STALE_LABOR_RATE_LABEL,
    });
  });

  it("burdened cost ages on the oldest input and undated base wages fail closed", () => {
    const now = new Date("2026-12-27T00:00:00.000Z");
    const staleBase = deriveEcecBurdenedLaborCost(29.75, {
      baseReferencePeriod: "2025-05",
      now,
    });
    expect(staleBase.freshness.stale).toBe(true);
    expect(staleBase.inferenceNotes).toContain(STALE_LABOR_RATE_LABEL);

    const undated = deriveEcecBurdenedLaborCost(29.75, { now });
    expect(undated.freshness.stale).toBe(true);

    const fresh = deriveEcecBurdenedLaborCost(29.75, {
      baseReferencePeriod: "2026-06",
      now,
    });
    expect(fresh.freshness).toMatchObject({ stale: false, staleLabel: null });
    expect(fresh.burdenedCost).toBe(45.59);
  });
});

describe("pricedAssemblies per-row date/stale label", () => {
  const now = new Date("2026-12-27T00:00:00.000Z");

  it("every row carries a date; pass-2 rows carry their own stamp", () => {
    const rows = pricedAssemblyComponentsWithFreshness(now);
    expect(rows).toHaveLength(PRICED_ASSEMBLY_COMPONENTS.length);
    for (const row of rows) {
      expect([PRICED_ASSEMBLY_SOURCE_OBSERVED_AT, PRICED_ASSEMBLY_PASS2_OBSERVED_AT]).toContain(
        row.observedAt
      );
    }
    expect(rows.filter((row) => row.observedAt === PRICED_ASSEMBLY_PASS2_OBSERVED_AT)).toHaveLength(18);
  });

  it("Sep-2026 source rows are stale-labelled at Dec 27; Oct pass-2 rows are not yet", () => {
    const source = PRICED_ASSEMBLY_COMPONENTS.find((row) => !row.observedAt)!;
    expect(pricedAssemblyComponentFreshness(source, now)).toMatchObject({
      observedAt: "2026-09-13",
      stale: true,
      staleLabel: PRICED_ASSEMBLY_STALE_LABEL,
    });
    const pass2 = PRICED_ASSEMBLY_COMPONENTS.find((row) => row.observedAt)!;
    expect(pricedAssemblyComponentFreshness(pass2, now)).toMatchObject({
      observedAt: "2026-10-18",
      stale: false,
      staleLabel: null,
    });
    // Rollups age from the oldest possible input.
    expect(assemblyMaterialCostFreshness(now)).toMatchObject({
      observedAt: "2026-09-13",
      stale: true,
    });
  });
});
