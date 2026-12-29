import {
  ASSEMBLY_ADVISORY_D2_LABEL,
  isAssemblyAdvisoryEnabled,
  suggestCatalogAssembliesForTakeoffLine,
  type AdvisoryCatalogTemplate,
} from "../modules/athena-assembly-advisory/advisory";
import { EXPANDED_ASSEMBLY_CATALOG } from "../modules/assemblies-database/tradeosCatalogAdapter";

const D2 = "unverified — reference data, confirm before quoting";

function template(overrides: Partial<AdvisoryCatalogTemplate>): AdvisoryCatalogTemplate {
  return {
    id: "synthetic-1",
    code: "06 00 00-TOS-999",
    name: "Synthetic wall framing",
    unitOfMeasure: "SF",
    nahbGroup: "Framing",
    trade: "Carpentry",
    measurementBasis: "Square foot of wall",
    review: { status: "reviewed" },
    ...overrides,
  };
}

describe("issue #518 Athena assembly advisory (takeoff → catalog)", () => {
  it("is dark by default; only exact \"true\" enables it", () => {
    expect(isAssemblyAdvisoryEnabled({})).toBe(false);
    expect(isAssemblyAdvisoryEnabled({ ATHENA_ASSEMBLY_ADVISORY_ENABLED: "1" })).toBe(false);
    expect(isAssemblyAdvisoryEnabled({ ATHENA_ASSEMBLY_ADVISORY_ENABLED: "TRUE" })).toBe(false);
    expect(isAssemblyAdvisoryEnabled({ ATHENA_ASSEMBLY_ADVISORY_ENABLED: "true" })).toBe(true);
  });

  it("suggests compatible real catalog recipes, ask-first and D2-labelled, never silent-apply", () => {
    const result = suggestCatalogAssembliesForTakeoffLine(
      { key: "roof", label: "Roof", quantity: 2400, unit: "SF", assemblyId: null },
      { query: "asphalt shingle roofing", limit: 5 },
    );
    expect(result.status).toBe("suggestions");
    expect(result.askFirst).toBe(true);
    expect(result.customerFacing).toBe(false);
    expect(result.label).toBe(D2);
    expect(ASSEMBLY_ADVISORY_D2_LABEL).toBe(D2);

    const roofing = result.suggestions.find((s) => s.templateId === "roof-asphalt-shingle");
    expect(roofing).toBeDefined();
    // Exact area conversion preview: 2400 SF = 24 SQ.
    expect(roofing?.previewQuantity).toBe(24);
    expect(roofing?.unitOfMeasure).toBe("SQ");
    expect(roofing?.conversionApplied).toEqual({ from: "SF", to: "SQ" });

    for (const suggestion of result.suggestions) {
      expect(suggestion.label).toBe(D2);
      expect(suggestion.customerFacing).toBe(false);
      expect(suggestion.requiresReview).toBe(true);
      expect(suggestion.action).toBe("ask_first");
      expect(suggestion.autoInstall).toBe(false);
      expect(suggestion.autoMap).toBe(false);
      expect(suggestion.autoApply).toBe(false);
      expect(suggestion.question).toContain(D2);
      expect(suggestion.question).toContain("Nothing is installed, mapped, or priced until you review it");
      // No price or customer-facing claim rides along.
      expect(suggestion).not.toHaveProperty("price");
      expect(suggestion).not.toHaveProperty("unitCost");
    }
  });

  it("only suggests recipes whose output family matches the takeoff line", () => {
    const linear = suggestCatalogAssembliesForTakeoffLine(
      { key: "baseboard", label: "Baseboard", quantity: 58, unit: "LF", assemblyId: null },
      { limit: 20 },
    );
    expect(linear.status).toBe("suggestions");
    expect(linear.suggestions.length).toBeGreaterThan(0);
    for (const suggestion of linear.suggestions) {
      expect(suggestion.unitOfMeasure).toBe("LF");
      expect(suggestion.previewQuantity).toBe(58);
      expect(suggestion.conversionApplied).toBeNull();
    }
  });

  it("excludes phase 6000 (out of scope v1) and install-blocked recipes", () => {
    const catalog = [
      template({ id: "phase-6000", nahbPhase: "6000", nahbGroup: "Completion and Inspection" }),
      template({ id: "blocked", blockingReasons: ["Missing research source references: SRC-9999"] }),
      template({ id: "ok" }),
    ];
    const result = suggestCatalogAssembliesForTakeoffLine(
      { key: "wall", label: "Wall framing", quantity: 100, unit: "SF", assemblyId: null },
      { catalog },
    );
    expect(result.suggestions.map((s) => s.templateId)).toEqual(["ok"]);
  });

  it("never suggests over an existing contractor mapping", () => {
    const result = suggestCatalogAssembliesForTakeoffLine({
      key: "wall",
      label: "Wall",
      quantity: 100,
      unit: "SF",
      assemblyId: "00000000-0000-4000-8000-000000000001",
    });
    expect(result.status).toBe("already_mapped");
    expect(result.suggestions).toEqual([]);
    expect(result.reason).toContain("already mapped");
  });

  it("fails closed with a reason for unusable or non-takeoff units", () => {
    for (const line of [
      { key: "a", label: "A", quantity: 0, unit: "SF", assemblyId: null },
      { key: "b", label: "B", quantity: 5, unit: "HR", assemblyId: null },
      { key: "c", label: "C", quantity: 5, unit: "NOPE", assemblyId: null },
      // Lump-sum allowance has no catalog output unit: no silent substitute.
      { key: "d", label: "D", quantity: 1, unit: "LS", assemblyId: null },
    ]) {
      const result = suggestCatalogAssembliesForTakeoffLine(line);
      expect(result.status).toBe("no_compatible_catalog_recipe");
      expect(result.suggestions).toEqual([]);
      expect(result.reason).toBeTruthy();
      expect(result.label).toBe(D2);
    }
  });

  it("is deterministic and respects the limit cap", () => {
    const line = { key: "floor", label: "Floor", quantity: 500, unit: "SF", assemblyId: null };
    const first = suggestCatalogAssembliesForTakeoffLine(line, { limit: 100 });
    const second = suggestCatalogAssembliesForTakeoffLine(line, { limit: 100 });
    expect(first).toEqual(second);
    expect(first.suggestions.length).toBeLessThanOrEqual(20);
  });

  it("real expanded catalog carries no phase-6000 recipe into suggestions", () => {
    const phase6000 = EXPANDED_ASSEMBLY_CATALOG.filter(
      (t) => "nahbPhase" in t && t.nahbPhase === "6000",
    );
    // Billy scoped phase 6000 out of v1; if recipes land later the
    // advisory exclusion above (synthetic test) is the guard.
    expect(phase6000).toEqual([]);
  });
});
