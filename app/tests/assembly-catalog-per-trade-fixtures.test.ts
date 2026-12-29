import {
  assessCatalogComponentMapping,
  type AssemblyCatalogComponent,
  type AssemblyCatalogCostItemKind,
  type CatalogMappingCandidate,
} from "../modules/assemblies-database/catalog";
import { EXPANDED_ASSEMBLY_CATALOG } from "../modules/assemblies-database/tradeosCatalogAdapter";

/**
 * Per-trade fixture matrix for the expanded assembly catalog (issue #518).
 *
 * The starter-catalog suite pins counts and a few named recipes; this suite
 * pins the trade dimension so a recipe added, removed, or re-traded in any
 * one trade fails loudly instead of silently shifting catalog coverage.
 * Every trade also gets a representative fixture recipe whose every slot is
 * exercised against a synthetic compatible Cost Item mapping (and a
 * wrong-unit mapping that must be rejected), proving the trade's recipes
 * are actually mappable, not just present.
 *
 * NAHB phase 6000 (Completion and Inspection) is out of scope for v1
 * (founder decision, 2026-12-24): no recipe may claim it. Adding phase-6000
 * coverage later must update this suite deliberately.
 */

// Exact trade -> recipe count over the full 107-recipe expanded catalog
// (14 reviewed starters + 88 research + 2 kitchen-gap + 3 openings/appliance).
// Trade strings are pinned as-is, including the known near-duplicate variants
// ("Finish Carpentry" vs "Finish carpentry", "Site Work" vs "Sitework",
// "Windows" vs "Window Installation"): normalizing them is a deliberate
// catalog change that must update this matrix in the same commit.
const EXPECTED_TRADE_COUNTS: Readonly<Record<string, number>> = {
  "Appliance Installation": 1,
  Carpentry: 2,
  Concrete: 8,
  Decks: 7,
  Demolition: 6,
  Drywall: 5,
  Electrical: 5,
  Fencing: 2,
  "Finish Carpentry": 7,
  "Finish carpentry": 1,
  Flooring: 4,
  Foundations: 1,
  Framing: 10,
  "Garage Door Installation": 1,
  HVAC: 4,
  Insulation: 4,
  Masonry: 2,
  Painting: 5,
  Plumbing: 5,
  Roofing: 13,
  "Sheet Metal": 1,
  Siding: 5,
  "Site Work": 2,
  Sitework: 1,
  Tile: 2,
  Waterproofing: 1,
  "Window Installation": 1,
  Windows: 1,
};

// One representative fixture per trade: the first recipe of that trade in
// catalog order. Pinned by id so reordering the catalog cannot quietly swap
// which recipe a trade's fixture exercises.
const EXPECTED_TRADE_FIXTURES: Readonly<Record<string, string>> = {
  "Appliance Installation": "appliances:dishwasher-built-in-existing-ready",
  Carpentry: "wall-2x4-16oc",
  Concrete: "slab-four-inch",
  Decks: "deck-pressure-treated",
  Demolition: "tradeos:demo-drywall-stud-bare",
  Drywall: "drywall-half-inch",
  Electrical: "receptacle",
  Fencing: "tradeos:fence-wood-privacy-6ft-pt",
  "Finish Carpentry": "tradeos:door-interior-prehung-hc",
  "Finish carpentry": "baseboard",
  Flooring: "lvp-floor",
  Foundations: "tradeos:found-pier-helical-steel",
  Framing: "tradeos:framing-wall-int-2x4-16oc",
  "Garage Door Installation": "openings:garage-door-section-steel",
  HVAC: "mini-split-single-zone",
  Insulation: "tradeos:insul-batt-fiberglass-r13-2x4",
  Masonry: "tradeos:masonry-cmu-stemwall-8in-reinforced",
  Painting: "paint-interior-wall",
  Plumbing: "toilet-replace",
  Roofing: "roof-asphalt-shingle",
  "Sheet Metal": "tradeos:roofing-gutters-seamless-aluminum-5in",
  Siding: "vinyl-siding",
  "Site Work": "tradeos:earthwork-trench-excavation-mini",
  Sitework: "site-excavation",
  Tile: "tradeos:tile-floor-porcelain-12x24",
  Waterproofing: "tradeos:waterproofing-foundation-spray-bituminous",
  "Window Installation": "openings:window-vinyl-new-construction-flanged",
  Windows: "tradeos:window-vinyl-retrofit-dh",
};

const KIND_FIELDS: Partial<Record<AssemblyCatalogCostItemKind, keyof CatalogMappingCandidate>> = {
  labor: "laborRateId",
  material: "materialId",
  equipment: "equipmentId",
  subcontractor: "subcontractorId",
};

/** A synthetic Cost Item candidate that satisfies the slot's unit + kind. */
function compatibleCandidate(component: AssemblyCatalogComponent): CatalogMappingCandidate {
  const candidate: CatalogMappingCandidate = {
    unitOfMeasure: component.compatibleUnits[0],
    laborRateId: null,
    materialId: null,
    equipmentId: null,
    subcontractorId: null,
  };
  // "allowance" is the no-linked-record kind and "composite" is >1 linked
  // record; every current slot also allows at least one single-record kind,
  // which is the simplest fixture that proves the slot is mappable.
  const singleKind = component.allowedCostItemKinds.find((kind) => KIND_FIELDS[kind]);
  expect(singleKind).toBeDefined();
  candidate[KIND_FIELDS[singleKind!]!] = "fixture-cost-item";
  return candidate;
}

function recipesByTrade() {
  const byTrade = new Map<string, typeof EXPANDED_ASSEMBLY_CATALOG[number][]>();
  for (const recipe of EXPANDED_ASSEMBLY_CATALOG) {
    const rows = byTrade.get(recipe.trade) ?? [];
    rows.push(recipe);
    byTrade.set(recipe.trade, rows);
  }
  return byTrade;
}

describe("assembly catalog per-trade fixtures (issue #518)", () => {
  it("pins the exact trade matrix over all 107 expanded recipes", () => {
    const byTrade = recipesByTrade();
    const counts = Object.fromEntries(
      [...byTrade.entries()].map(([trade, rows]) => [trade, rows.length]),
    );
    expect(counts).toEqual(EXPECTED_TRADE_COUNTS);
    expect(Object.values(EXPECTED_TRADE_COUNTS).reduce((sum, n) => sum + n, 0)).toBe(107);
    expect(EXPANDED_ASSEMBLY_CATALOG).toHaveLength(107);
  });

  it("gives every trade a pinned representative fixture recipe", () => {
    const byTrade = recipesByTrade();
    expect(Object.keys(EXPECTED_TRADE_FIXTURES).sort()).toEqual([...byTrade.keys()].sort());
    for (const [trade, fixtureId] of Object.entries(EXPECTED_TRADE_FIXTURES)) {
      expect(byTrade.get(trade)?.[0]?.id).toBe(fixtureId);
    }
  });

  it("keeps every recipe in every trade installable and structurally complete", () => {
    for (const recipe of EXPANDED_ASSEMBLY_CATALOG) {
      expect(recipe.trade.trim().length).toBeGreaterThan(0);
      // Research/gap recipes carry blockingReasons; reviewed starters do not.
      // Either way, nothing in the shipped catalog may be install-blocked.
      const blocking = "blockingReasons" in recipe ? recipe.blockingReasons : [];
      expect(blocking).toEqual([]);
      expect(recipe.components.length).toBeGreaterThanOrEqual(2);
      expect(new Set(recipe.components.map((component) => component.key)).size)
        .toBe(recipe.components.length);
      for (const component of recipe.components) {
        expect(component.quantityPerUnit).toBeGreaterThan(0);
        expect(component.compatibleUnits.length).toBeGreaterThan(0);
        expect(component.allowedCostItemKinds.length).toBeGreaterThan(0);
      }
    }
  });

  it("maps every slot of every trade's fixture recipe, and rejects a wrong unit", () => {
    const byTrade = recipesByTrade();
    for (const [trade, fixtureId] of Object.entries(EXPECTED_TRADE_FIXTURES)) {
      const fixture = byTrade.get(trade)!.find((recipe) => recipe.id === fixtureId)!;
      for (const component of fixture.components) {
        const candidate = compatibleCandidate(component);
        expect(assessCatalogComponentMapping(component, candidate).compatible).toBe(true);
        // A unit the slot does not declare must never map 1:1, in any trade.
        const wrongUnit = component.compatibleUnits.includes("DAY") ? "BAG" : "DAY";
        const rejected = assessCatalogComponentMapping(component, {
          ...candidate,
          unitOfMeasure: wrongUnit,
        });
        expect(rejected.compatible).toBe(false);
        expect(rejected.reasons.join(" ")).toMatch(/expects/);
      }
    }
  });

  it("holds NAHB phase 6000 out of scope for v1", () => {
    const phases = new Set(
      EXPANDED_ASSEMBLY_CATALOG
        .map((recipe) => ("nahbPhase" in recipe ? recipe.nahbPhase : null))
        .filter((phase): phase is string => phase !== null),
    );
    expect(phases).toEqual(new Set(["1000", "2000", "3000", "4000", "5000"]));
    expect(phases.has("6000")).toBe(false);
  });

  it("covers the Masonry trade under CSI division 04", () => {
    // Division 04 recipes exist in the catalog; the CSI_DIVISIONS constant
    // gap is tracked separately in the #518 catalog-prep branch, so this
    // suite pins the recipes' own classification without duplicating it.
    const masonry = recipesByTrade().get("Masonry")!;
    expect(masonry.map((recipe) => recipe.id)).toEqual([
      "tradeos:masonry-cmu-stemwall-8in-reinforced",
      "tradeos:masonry-brick-veneer-residential",
    ]);
    expect(masonry.every((recipe) => recipe.csiDivision === "04")).toBe(true);
  });
});
