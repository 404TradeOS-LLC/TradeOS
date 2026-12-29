import { buildRecipeSnapshot, parseRecipeSnapshot } from "../modules/estimate-engine/recipeSnapshot";

const assembly = {
  id: "assembly-1",
  code: "03 30 00-TOS-001",
  name: "4 in. concrete slab",
  installedRecipeId: "slab-four-inch",
  installedRecipeVersion: 3,
  wasteOverridePct: "7.50",
  productionRateFactor: null,
};

const items = [
  {
    recipeComponentKey: "concrete",
    costItemId: "cost-item-1",
    childAssemblyId: null,
    quantityPerUnit: "0.01296",
    costItem: { code: "CONC-4000", name: "Ready-mix 4000 psi", unitOfMeasure: "CY" },
    childAssembly: null,
  },
  {
    recipeComponentKey: null,
    costItemId: null,
    childAssemblyId: "assembly-child",
    quantityPerUnit: 2,
    costItem: null,
    childAssembly: { installedRecipeId: "base-prep", installedRecipeVersion: 1, unitOfMeasure: "SF" },
  },
];

describe("estimate-line recipe snapshot (#518)", () => {
  it("captures recipe id/version, overrides, and the component mapping", () => {
    const snapshot = buildRecipeSnapshot(assembly, items, new Date("2026-12-25T00:00:00Z"));
    expect(snapshot).toMatchObject({
      assemblyId: "assembly-1",
      recipeId: "slab-four-inch",
      recipeVersion: 3,
      wasteOverridePct: 7.5,
      productionRateFactor: null,
      capturedAt: "2026-12-25T00:00:00.000Z",
    });
    expect(snapshot.components).toEqual([
      expect.objectContaining({
        componentKey: "concrete",
        costItemId: "cost-item-1",
        costItemCode: "CONC-4000",
        quantityPerUnit: 0.01296,
        unitOfMeasure: "CY",
      }),
      expect.objectContaining({
        componentKey: null,
        childAssemblyId: "assembly-child",
        childRecipeId: "base-prep",
        childRecipeVersion: 1,
        quantityPerUnit: 2,
      }),
    ]);
  });

  it("manual assembly snapshots with null recipe fields", () => {
    const snapshot = buildRecipeSnapshot(
      { ...assembly, installedRecipeId: null, installedRecipeVersion: null },
      [],
    );
    expect(snapshot.recipeId).toBeNull();
    expect(snapshot.recipeVersion).toBeNull();
    expect(snapshot.components).toEqual([]);
  });

  it("round-trips through JSON and rejects malformed values as null", () => {
    const snapshot = buildRecipeSnapshot(assembly, items);
    expect(parseRecipeSnapshot(JSON.parse(JSON.stringify(snapshot)))).toEqual(snapshot);
    expect(parseRecipeSnapshot(null)).toBeNull();
    expect(parseRecipeSnapshot("slab")).toBeNull();
    expect(parseRecipeSnapshot({ assemblyId: "a", components: "nope" })).toBeNull();
    expect(
      parseRecipeSnapshot({ assemblyId: "a", components: [{ quantityPerUnit: "x" }] }),
    ).toBeNull();
  });
});
