// Customer-estimate send-path claim rebuilding (design
// docs/athena/roadmap/customer-estimate-send-path-design.md §3, §10).
//
// The builder resolves each line in the design's kind order against
// mocked Prisma rows: catalog lines against the DB catalog (drift =
// kind 4, deleted/foreign row = Gate 1 no-claim), owner-stated lines
// via the #1276 rebuild, no-ref lines as contractor-stated. The
// pricing services run against the same mocked client, so the drift
// comparison exercises the real `getUnitCost` / `getAssemblyUnitCost`
// arithmetic.
const mockPrisma = {
  costItem: {
    findFirst: jest.fn(),
    findMany: jest.fn(),
  },
  assembly: {
    findFirst: jest.fn(),
  },
  assemblyItem: {
    findMany: jest.fn(),
  },
};

jest.mock("../db/client", () => ({ prisma: mockPrisma }));

import { buildSendClaimsForEstimate, frozenSnapshotText, parseVerifiedSnapshot } from "../modules/proposals/sendClaims";
import { priceReviewRevision } from "../modules/estimate-engine/priceReviewRevision";
import {
  SOURCE_AUTHORITY_REGISTRY,
  type SourceAuthorityEntry,
} from "../modules/athena-kernel/sourceRegistry";

/** A reviewed catalog entry for tests: the seed's ABC family is `pending`, so the verified path is exercised through an injected entry — never by promoting the seed. */
function reviewedAbcEntry(overrides: Partial<SourceAuthorityEntry> = {}): SourceAuthorityEntry {
  return {
    id: "test-abc-catalog",
    family: "abc-catalog",
    title: "ABC Supply sandbox catalog (test entry)",
    authority: "ABC Supply",
    authorityUrl: "https://www.abcsupply.com/",
    status: "reviewed",
    provenanceStatus: "documented",
    reviewer: "test-reviewer",
    reviewedAt: "2026-11-08",
    asOfDate: "2026-12-01",
    revalidateAfterDays: 90,
    priceKind: "material",
    reviews: [{ reviewer: "test-reviewer", reviewedAt: "2026-11-08", decision: "approved" }],
    scope: { suppliers: ["ABC Supply"], note: "Test-only ABC catalog entry." },
    ...overrides,
  };
}

function mockCatalogMaterialWithSupplier(supplierName: string) {
  mockPrisma.costItem.findMany.mockResolvedValue([
    { id: "cost-item-1", material: { lastPriceUpdate: RECENT_PRICE, supplier: { name: supplierName } } },
  ]);
  mockPrisma.costItem.findFirst.mockResolvedValue(materialCostItemRow());
}

const NOW = new Date("2026-12-04T12:00:00.000Z");
const ORG_ID = "org-1";
const REVIEWED_AT = new Date("2026-12-03T12:00:00.000Z");
const RECENT_PRICE = new Date("2026-12-01T00:00:00.000Z");

function estimateRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "estimate-1",
    orgId: ORG_ID,
    pricingBasis: "catalog",
    statedTotal: null,
    totalPrice: 20,
    exclusionsReviewedAt: REVIEWED_AT,
    priceSourcesReviewedAt: REVIEWED_AT,
    priceSourcesReviewedRevision: priceReviewRevision([{ id: "line-1", description: "Copper Pipe", quantity: 2, unitOfMeasure: "FT", unitCost: 10, lineCost: 20, costItemId: "cost-item-1", assemblyId: null, sourceKey: null, costType: "material", sortOrder: 1 }]),
    createdAt: new Date("2026-12-01T00:00:00.000Z"),
    ...overrides,
  };
}

function lineRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "line-1",
    description: "Copper Pipe",
    quantity: 2,
    unitOfMeasure: "FT",
    unitCost: 10,
    lineCost: 20,
    costItemId: "cost-item-1",
    assemblyId: null,
    sourceKey: null,
    costType: "material",
    sortOrder: 1,
    ...overrides,
  };
}

function materialCostItemRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "cost-item-1",
    productionRate: null,
    laborRate: null,
    material: { unitCost: 10, wasteFactorPct: 0, lastPriceUpdate: RECENT_PRICE },
    equipment: null,
    ...overrides,
  };
}

function mockCatalogMaterial() {
  mockPrisma.costItem.findMany.mockResolvedValue([
    { id: "cost-item-1", material: { lastPriceUpdate: RECENT_PRICE } },
  ]);
  mockPrisma.costItem.findFirst.mockResolvedValue(materialCostItemRow());
}

function proposalAmounts(overrides: Record<string, unknown> = {}) {
  return {
    finalPrice: 20,
    priceLow: null,
    priceHigh: null,
    allowances: [],
    ...overrides,
  };
}

describe("buildSendClaimsForEstimate", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockPrisma.assemblyItem.findMany.mockResolvedValue([]);
  });

  it("builds an org-record claim for a catalog line whose price still matches", async () => {
    mockCatalogMaterial();
    const build = await buildSendClaimsForEstimate({
      proposalId: "proposal-1",
      estimate: estimateRow(),
      lines: [lineRow()],
      proposalAmounts: proposalAmounts(),
      orgId: ORG_ID,
      now: NOW,
    });

    expect(build.refused).toEqual([]);
    expect(build.claims).toHaveLength(1);
    const [claim] = build.claims;
    expect(claim.evidence[0]?.kind).toBe("org-record");
    expect(claim.evidence[0]?.sourceId).toBe("cost-item-1");
    // Measured provenance finding: DB catalog rows carry no stored
    // provenance, so the claim caps at unverified ("no recorded
    // source/date") even though the material price is 3 days old.
    expect(claim.state).toBe("unverified");
    expect(claim.reason).toBe("no recorded source/date");
    expect(build.perLine[0]).toMatchObject({
      lineId: "line-1",
      state: "unverified",
      label: "[claim: unverified — no recorded source/date]",
    });
    expect(build.draftText).toContain("Copper Pipe — $20.00");
    expect(build.draftText).toContain("Total: $20.00");
    expect(build.total.state).toBe("unverified");
    expect(build.total.label).toBe("[claim: unverified — no recorded source/date]");
    expect(build.snapshot.lines).toHaveLength(1);
    expect(build.snapshot.total).toBe(20);
  });

  it("keeps a dated catalog line unverified, never stale, while provenance is unrecorded", async () => {
    mockPrisma.costItem.findMany.mockResolvedValue([
      { id: "cost-item-1", material: { lastPriceUpdate: new Date("2026-08-01T00:00:00.000Z") } },
    ]);
    mockPrisma.costItem.findFirst.mockResolvedValue(
      materialCostItemRow({ material: { unitCost: 10, wasteFactorPct: 0, lastPriceUpdate: new Date("2026-08-01T00:00:00.000Z") } })
    );
    const build = await buildSendClaimsForEstimate({
      proposalId: "proposal-1",
      estimate: estimateRow(),
      lines: [lineRow()],
      proposalAmounts: proposalAmounts(),
      orgId: ORG_ID,
      now: NOW,
    });

    // Rule 3 (provenance) fires before Rule 4 (staleness): an
    // undocumented price never reaches the staleness check, so the
    // stale label is covered at the verifier level instead — unless
    // the AIE-006 registry vouches for the row (see the registry
    // tests below), which is the one path that makes a service-level
    // stale-material fixture achievable.
    expect(build.claims[0]?.state).toBe("unverified");
    expect(build.claims[0]?.reason).toBe("no recorded source/date");
  });

  it("verifies a catalog line whose supplier resolves to a reviewed registry entry (AIE-006)", async () => {
    mockCatalogMaterialWithSupplier("ABC Supply");
    const build = await buildSendClaimsForEstimate({
      proposalId: "proposal-1",
      estimate: estimateRow(),
      lines: [lineRow()],
      proposalAmounts: proposalAmounts(),
      orgId: ORG_ID,
      now: NOW,
      registryEntries: [reviewedAbcEntry(), ...SOURCE_AUTHORITY_REGISTRY],
    });

    expect(build.refused).toEqual([]);
    expect(build.claims).toHaveLength(1);
    const [claim] = build.claims;
    expect(claim.state).toBe("verified");
    expect(claim.reason).toBeUndefined();
    expect(claim.evidence).toHaveLength(2);
    expect(claim.evidence[0]).toMatchObject({ kind: "org-record", sourceId: "cost-item-1", provenanceStatus: "documented" });
    expect(claim.evidence[1]).toMatchObject({
      kind: "reviewed-registry",
      sourceId: "registry:test-abc-catalog",
      provenanceStatus: "documented",
      // The row's lastPriceUpdate wins over the entry date, in full
      // ISO form (the mock stores it as a Date).
      asOfDate: "2026-12-01T00:00:00.000Z",
      // End of the revalidate-by day, not midnight: the claim stays
      // fresh for the whole revalidate-by day.
      expiresAt: "2027-02-06T23:59:59.999Z",
    });
    expect(build.perLine[0]).toMatchObject({ lineId: "line-1", state: "verified", label: null });
    expect(build.total.state).toBe("verified");
  });

  it("keeps a composite cost unverified even when its material leg is reviewed (AIE-006)", async () => {
    // $10 reviewed ABC material + $20 undated labor = a $30 unit cost
    // the material evidence alone cannot vouch for. The material-only
    // verified path stays, but this composite line must not promote.
    mockPrisma.costItem.findMany.mockResolvedValue([
      { id: "cost-item-1", material: { lastPriceUpdate: RECENT_PRICE, supplier: { name: "ABC Supply" } } },
    ]);
    mockPrisma.costItem.findFirst.mockResolvedValue(
      materialCostItemRow({
        productionRate: 1,
        laborRate: { baseHourlyRate: 20, burdenPct: 0, active: true, region: null },
      })
    );
    const build = await buildSendClaimsForEstimate({
      proposalId: "proposal-1",
      estimate: estimateRow({ totalPrice: 30 }),
      lines: [lineRow({ quantity: 1, unitCost: 30, lineCost: 30 })],
      proposalAmounts: proposalAmounts({ finalPrice: 30 }),
      orgId: ORG_ID,
      now: NOW,
      registryEntries: [reviewedAbcEntry(), ...SOURCE_AUTHORITY_REGISTRY],
    });

    expect(build.refused).toEqual([]);
    expect(build.claims).toHaveLength(1);
    const [claim] = build.claims;
    // The drift check still passed ($30 == $10 material + $20 labor),
    // but the claim carries no registry evidence and stays unverified.
    expect(claim.state).toBe("unverified");
    expect(claim.reason).toBe("no recorded source/date");
    expect(claim.evidence).toHaveLength(1);
    expect(claim.evidence[0]?.kind).toBe("org-record");
    expect(build.total.state).toBe("unverified");
  });

  it("ages a catalog line on the registry entry's declared window, not the line unit (AIE-006)", async () => {
    // A "day" line classifies as labor by unit (365-day window), but
    // the reviewed entry declares a 90-day material window: a material
    // price 111 days old is stale, not verified.
    const OLD_PRICE = new Date("2026-08-15T00:00:00.000Z");
    mockPrisma.costItem.findMany.mockResolvedValue([
      { id: "cost-item-1", material: { lastPriceUpdate: OLD_PRICE, supplier: { name: "ABC Supply" } } },
    ]);
    mockPrisma.costItem.findFirst.mockResolvedValue(
      materialCostItemRow({ material: { unitCost: 10, wasteFactorPct: 0, lastPriceUpdate: OLD_PRICE } })
    );
    const build = await buildSendClaimsForEstimate({
      proposalId: "proposal-1",
      estimate: estimateRow({ totalPrice: 10 }),
      lines: [lineRow({ quantity: 1, unitOfMeasure: "day", unitCost: 10, lineCost: 10 })],
      proposalAmounts: proposalAmounts({ finalPrice: 10 }),
      orgId: ORG_ID,
      now: NOW,
      registryEntries: [reviewedAbcEntry(), ...SOURCE_AUTHORITY_REGISTRY],
    });

    expect(build.refused).toEqual([]);
    expect(build.claims).toHaveLength(1);
    expect(build.claims[0]?.state).toBe("stale");
    expect(build.claims[0]?.reason).toBe("price older than 90 days");
  });

  it("keeps a catalog line unverified when its supplier's family is only pending in the seed registry (AIE-006)", async () => {
    mockCatalogMaterialWithSupplier("ABC Supply");
    const build = await buildSendClaimsForEstimate({
      proposalId: "proposal-1",
      estimate: estimateRow(),
      lines: [lineRow()],
      proposalAmounts: proposalAmounts(),
      orgId: ORG_ID,
      now: NOW,
    });

    // No registryEntries passed, so the seed applies — and the seed's
    // ABC family is pending (no review pass exists), so the row
    // resolves to nothing and the claim caps at unverified, unchanged
    // from v1.
    expect(build.claims[0]?.state).toBe("unverified");
    expect(build.claims[0]?.evidence).toHaveLength(1);
    expect(build.claims[0]?.evidence[0]?.kind).toBe("org-record");
  });

  it("marks a catalog line stale when its registry entry lapsed, even though the price is fresh (AIE-006, D1)", async () => {
    mockCatalogMaterialWithSupplier("ABC Supply");
    const build = await buildSendClaimsForEstimate({
      proposalId: "proposal-1",
      estimate: estimateRow(),
      lines: [lineRow()],
      proposalAmounts: proposalAmounts(),
      orgId: ORG_ID,
      now: NOW,
      registryEntries: [
        reviewedAbcEntry({ reviewedAt: "2026-08-01", asOfDate: "2026-09-15", reviews: [{ reviewer: "test-reviewer", reviewedAt: "2026-08-01", decision: "approved" }] }),
        ...SOURCE_AUTHORITY_REGISTRY,
      ],
    });

    // The row price (2026-12-01) is 3 days old — inside the 90-day
    // D1 window — but the entry's revalidate-by date (2026-10-30)
    // passed, so the claim is stale on the review's expiry, not the
    // price's age. This is the D1-staleness-fires-for-DB-rows path.
    expect(build.claims[0]?.state).toBe("stale");
    expect(build.claims[0]?.reason).toBe("evidence expired 2026-10-30");
  });

  it("refuses a catalog line edited after application as drift, naming the fix", async () => {
    mockCatalogMaterial();
    const build = await buildSendClaimsForEstimate({
      proposalId: "proposal-1",
      estimate: estimateRow({ totalPrice: 24 }),
      lines: [lineRow({ unitCost: 12, lineCost: 24 })],
      proposalAmounts: proposalAmounts({ finalPrice: 24 }),
      orgId: ORG_ID,
      now: NOW,
    });

    expect(build.claims).toHaveLength(0);
    expect(build.perLine[0]).toMatchObject({ lineId: "line-1", state: "drift" });
    expect(build.refused).toHaveLength(1);
    expect(build.refused[0]).toMatchObject({
      lineId: "line-1",
      subject: "Copper Pipe",
      value: "$24.00",
    });
    expect(build.refused[0]?.reason).toContain("no longer matches its catalog source");
    expect(build.refused[0]?.reason).toContain("$12.00");
    expect(build.refused[0]?.reason).toContain("$10.00");
    expect(build.refused[0]?.fix).toContain("Restore the catalog price");
  });

  it("refuses a line whose catalog row was deleted (Gate 1: no claim)", async () => {
    mockPrisma.costItem.findMany.mockResolvedValue([]);
    mockPrisma.costItem.findFirst.mockResolvedValue(null);
    const build = await buildSendClaimsForEstimate({
      proposalId: "proposal-1",
      estimate: estimateRow(),
      lines: [lineRow()],
      proposalAmounts: proposalAmounts(),
      orgId: ORG_ID,
      now: NOW,
    });

    expect(build.claims).toHaveLength(0);
    expect(build.perLine[0]).toMatchObject({ lineId: "line-1", state: "no-claim" });
    expect(build.refused).toHaveLength(1);
    expect(build.refused[0]?.reason).toContain("no catalog record found");
  });

  it("loads catalog rows org-scoped, so a foreign-org row yields no claim", async () => {
    mockPrisma.costItem.findMany.mockResolvedValue([]);
    mockPrisma.costItem.findFirst.mockResolvedValue(null);
    const build = await buildSendClaimsForEstimate({
      proposalId: "proposal-1",
      estimate: estimateRow(),
      lines: [lineRow()],
      proposalAmounts: proposalAmounts(),
      orgId: ORG_ID,
      now: NOW,
    });

    expect(mockPrisma.costItem.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ orgId: ORG_ID }) })
    );
    expect(build.perLine[0]?.state).toBe("no-claim");
  });

  it("builds an org-record claim for an assembly line at its current rolled-up price", async () => {
    mockPrisma.assemblyItem.findMany.mockResolvedValue([{ costItemId: "cost-item-1", childAssemblyId: null, quantityPerUnit: 1 }]);
    mockPrisma.assembly.findFirst.mockResolvedValue({
      id: "assembly-1",
      orgId: ORG_ID,
      wasteOverridePct: null,
      productionRateFactor: null,
    });
    mockPrisma.costItem.findMany.mockResolvedValue([
      { id: "cost-item-1", material: { lastPriceUpdate: RECENT_PRICE } },
    ]);
    mockPrisma.costItem.findFirst.mockResolvedValue(materialCostItemRow());
    const build = await buildSendClaimsForEstimate({
      proposalId: "proposal-1",
      estimate: estimateRow({ totalPrice: 10 }),
      lines: [
        lineRow({
          id: "line-1",
          description: "Stud wall assembly",
          quantity: 1,
          unitOfMeasure: "EA",
          unitCost: 10,
          lineCost: 10,
          costItemId: null,
          assemblyId: "assembly-1",
          costType: "other",
        }),
      ],
      proposalAmounts: proposalAmounts({ finalPrice: 10 }),
      orgId: ORG_ID,
      now: NOW,
    });

    expect(build.refused).toEqual([]);
    expect(build.claims).toHaveLength(1);
    expect(build.claims[0]?.evidence[0]).toMatchObject({ kind: "org-record", sourceId: "assembly-1" });
    expect(build.claims[0]?.state).toBe("unverified");
  });

  it("refuses an assembly line whose roll-up moved as drift", async () => {
    mockPrisma.assemblyItem.findMany.mockResolvedValue([{ costItemId: "cost-item-1", childAssemblyId: null, quantityPerUnit: 1 }]);
    mockPrisma.assembly.findFirst.mockResolvedValue({
      id: "assembly-1",
      orgId: ORG_ID,
      wasteOverridePct: null,
      productionRateFactor: null,
    });
    mockPrisma.costItem.findMany.mockResolvedValue([
      { id: "cost-item-1", material: { lastPriceUpdate: RECENT_PRICE } },
    ]);
    mockPrisma.costItem.findFirst.mockResolvedValue(materialCostItemRow());
    const build = await buildSendClaimsForEstimate({
      proposalId: "proposal-1",
      estimate: estimateRow({ totalPrice: 12 }),
      lines: [
        lineRow({
          id: "line-1",
          description: "Stud wall assembly",
          quantity: 1,
          unitOfMeasure: "EA",
          unitCost: 12,
          lineCost: 12,
          costItemId: null,
          assemblyId: "assembly-1",
          costType: "other",
        }),
      ],
      proposalAmounts: proposalAmounts({ finalPrice: 12 }),
      orgId: ORG_ID,
      now: NOW,
    });

    expect(build.perLine[0]).toMatchObject({ state: "drift" });
    expect(build.refused).toHaveLength(1);
    expect(build.refused[0]?.reason).toContain("no longer matches its catalog source");
  });

  it("builds a contractor-stated claim for a line with no catalog reference", async () => {
    const build = await buildSendClaimsForEstimate({
      proposalId: "proposal-1",
      estimate: estimateRow({ totalPrice: 120 }),
      lines: [
        lineRow({
          id: "line-1",
          description: "Bathtub deep cleaning (cleaning only)",
          quantity: 3,
          unitOfMeasure: "HR",
          unitCost: 40,
          lineCost: 120,
          costItemId: null,
          costType: "labor",
        }),
      ],
      proposalAmounts: proposalAmounts({ finalPrice: 120 }),
      orgId: ORG_ID,
      now: NOW,
    });

    expect(build.refused).toEqual([]);
    expect(build.claims).toHaveLength(1);
    expect(build.claims[0]?.evidence[0]?.kind).toBe("owner-stated");
    expect(build.claims[0]?.state).toBe("unverified");
    // The claim reason is the lowercase OWNER_STATED_REASON; the
    // capitalised OWNER_STATED_LABEL is display wording only.
    expect(build.claims[0]?.reason).toBe("contractor-stated — confirm before quoting");
    expect(build.perLine[0]?.label).toBe("[claim: unverified — contractor-stated — confirm before quoting]");
  });

  it("rebuilds a stated-total estimate through the #1276 rebuild, unchanged", async () => {
    const descriptions = [
      "Bathtub deep cleaning (cleaning only)",
      "New flooring cleanup, vacuum + damp-mop, ~600 SF",
      "Cabinet painting, one 4-ft cabinet, prime + paint white",
      "Window cleaning, 11 windows inside/out",
      "Paint touch-ups and caulking (up to 5 labor hrs)",
      "Final detail cleaning",
      "Garage door wall switch + remotes, install + sync + test",
    ];
    const amounts = [120, 80, 60, 165, 155, 80, 40];
    const quantities = [3, 2, 1.5, 11, 3.875, 2, 1];
    const lines = descriptions.map((description, index) => ({
      id: `line-${index + 1}`,
      description,
      quantity: quantities[index],
      unitOfMeasure: index === 3 ? "EA" : "HR",
      unitCost: index === 3 ? 15 : 40,
      lineCost: amounts[index],
      costItemId: null,
      assemblyId: null,
      sourceKey: `athena:stated-total:v1:estimate-1:${index + 1}`,
      costType: "labor",
      sortOrder: index + 1,
    }));
    const build = await buildSendClaimsForEstimate({
      proposalId: "proposal-1",
      estimate: estimateRow({ pricingBasis: "stated-total", statedTotal: 700, totalPrice: 700, priceSourcesReviewedRevision: priceReviewRevision(lines) }),
      lines,
      proposalAmounts: proposalAmounts({ finalPrice: 700 }),
      orgId: ORG_ID,
      now: NOW,
    });

    expect(build.refused).toEqual([]);
    expect(build.reviewComplete).toBe(true);
    expect(build.varianceZero).toBe(true);
    expect(build.claims).toHaveLength(8); // 7 lines + the stated total
    expect(build.perLine).toHaveLength(7);
    expect(build.perLine.every((outcome) => outcome.state === "unverified")).toBe(true);
    expect(build.total.label).toBe("[claim: unverified — contractor-stated — confirm before quoting]");
    expect(build.draftText).toContain("Total: $700.00");
  });

  it("refuses when finalPrice disagrees with the estimate total", async () => {
    mockCatalogMaterial();
    const build = await buildSendClaimsForEstimate({
      proposalId: "proposal-1",
      estimate: estimateRow(),
      lines: [lineRow()],
      proposalAmounts: proposalAmounts({ finalPrice: 25 }),
      orgId: ORG_ID,
      now: NOW,
    });

    expect(build.refused).toHaveLength(1);
    expect(build.refused[0]).toMatchObject({
      subject: "Proposal price",
      value: "$25.00",
    });
    expect(build.refused[0]?.reason).toContain("does not match the estimate total $20.00");
  });

  it("builds contractor-stated claims for a no-estimate proposal's range and allowance", async () => {
    const build = await buildSendClaimsForEstimate({
      proposalId: "proposal-1",
      estimate: null,
      lines: [],
      proposalAmounts: {
        finalPrice: null,
        priceLow: 100,
        priceHigh: 200,
        allowances: [{ id: "allow-1", description: "Appliance allowance", amount: 500 }],
      },
      orgId: ORG_ID,
      now: NOW,
    });

    // No estimate → no checklist → reviewComplete false: the amounts
    // are verified on their own claims but cannot pass the review gate
    // until a review attestation exists for them (see PR body).
    expect(build.reviewComplete).toBe(false);
    expect(build.claims).toHaveLength(3);
    expect(build.claims.every((claim) => claim.evidence[0]?.kind === "owner-stated")).toBe(true);
    expect(build.draftText).toContain("Price low — $100.00");
    expect(build.draftText).toContain("Price high — $200.00");
    expect(build.draftText).toContain("Allowance: Appliance allowance — $500.00");
    expect(build.draftText).not.toContain("Total:");
    expect(build.snapshot.rangeLabels.low).toBe("[claim: unverified — contractor-stated — confirm before quoting]");
    expect(build.snapshot.allowances).toHaveLength(1);
  });

  it("passes with nothing to check for a proposal with no amounts at all", async () => {
    const build = await buildSendClaimsForEstimate({
      proposalId: "proposal-1",
      estimate: null,
      lines: [],
      proposalAmounts: { finalPrice: null, priceLow: null, priceHigh: null, allowances: [] },
      orgId: ORG_ID,
      now: NOW,
    });

    expect(build.claims).toHaveLength(0);
    expect(build.refused).toEqual([]);
    expect(build.draftText).toBe("");
    expect(build.snapshot.lines).toHaveLength(0);
  });
  it("freezes customer-visible text into the snapshot alongside the amounts", async () => {
    const build = await buildSendClaimsForEstimate({
      proposalId: "proposal-1",
      estimate: null,
      lines: [],
      proposalAmounts: { finalPrice: 970, priceLow: null, priceHigh: null, allowances: [] },
      proposalText: {
        companyName: "Example Contracting",
        showLineItemDetail: true,
        scopeOfWork: "Demo and cleanout.",
        assumptions: null,
        exclusions: "Cabinets stay.",
        timeline: "2 to 5 working days",
        termsAndConditions: null,
      },
      orgId: ORG_ID,
      now: NOW,
    });

    expect(build.snapshot.scopeOfWork).toBe("Demo and cleanout.");
    expect(build.snapshot.timeline).toBe("2 to 5 working days");
    expect(build.snapshot.assumptions).toBeNull();
    expect(build.snapshot.showLineItemDetail).toBe(true);
    // Frozen null wins over a later live edit; absent field (legacy
    // snapshot) falls back to live.
    expect(frozenSnapshotText(build.snapshot, "assumptions", "Edited after send")).toBeNull();
    expect(frozenSnapshotText(build.snapshot, "scopeOfWork", "Edited after send")).toBe("Demo and cleanout.");
    const legacy = parseVerifiedSnapshot({
      verifiedSnapshot: { version: 1, proposalId: "proposal-1", lines: [] },
    });
    expect(legacy).not.toBeNull();
    expect(frozenSnapshotText(legacy, "scopeOfWork", "Live scope")).toBe("Live scope");
    // Malformed frozen text normalizes to frozen null, never a non-string.
    const malformed = parseVerifiedSnapshot({
      verifiedSnapshot: { version: 1, proposalId: "proposal-1", lines: [], scopeOfWork: 42 },
    });
    expect(malformed?.scopeOfWork).toBeNull();
  });

});
