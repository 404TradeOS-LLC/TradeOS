// Data audit Jan 1, 2027 — quote-input protection regressions:
// (1) supplier approval stamps the evidence observation date, never
// approval time; undated approves unverified; changed material or
// unit mismatch refuses 409. (2) Single-supplier mixed comparison
// units refuse a unit-less lookup. (3) Price-review attestation is
// bound to the priced-line revision. (4) Tile-demo contractor bags
// 0.11 EA/SF (5.5 lb/SF / 50 lb per bag), not the inverted 0.02.
const transaction = {
  $executeRaw: jest.fn().mockResolvedValue(0),
  supplierPriceUpdate: { findFirst: jest.fn(), updateMany: jest.fn() },
  material: { findFirst: jest.fn(), update: jest.fn() },
  materialPriceAudit: { create: jest.fn() },
};
const mockPrisma = {
  supplierPriceObservation: { findMany: jest.fn() },
  $transaction: jest.fn((op: (c: typeof transaction) => unknown) => op(transaction)),
};
jest.mock("../db/client", () => ({ prisma: mockPrisma, basePrisma: mockPrisma }));

import { SupplierIntegrationService } from "../modules/supplier-integration/service";
import { CostbookPricingService } from "../modules/costbook/pricing";
import { priceReviewIsCurrent, priceReviewRevision } from "../modules/estimate-engine/priceReviewRevision";
import { TRADEOS_ASSEMBLIES } from "../modules/costbook/tradeosAssemblies";

const actor = { userId: "admin-1", orgId: "org-1", role: "admin" as const };
const observedAt = new Date("2026-09-01T12:00:00.000Z");
const materialUpdatedAt = new Date("2026-08-15T12:00:00.000Z");

function queueApprove(queued: Record<string, unknown>, material: Record<string, unknown>) {
  transaction.supplierPriceUpdate.findFirst.mockResolvedValue({
    id: "queue-1", orgId: "org-1", materialId: "material-1",
    currentUnitCost: 150, proposedUnitCost: 165, status: "pending",
    source: "supplier-feed", observedAt, evidenceId: "ev-1", unit: "EA",
    expectedMaterialUpdatedAt: materialUpdatedAt, ...queued,
  });
  transaction.material.findFirst.mockResolvedValue({
    id: "material-1", orgId: "org-1", name: "Widget", unitCost: 150,
    unitOfMeasure: "EA", updatedAt: materialUpdatedAt, ...material,
  });
  transaction.supplierPriceUpdate.updateMany.mockReturnValue({ count: 1 });
}

describe("supplier approval evidence binding", () => {
  beforeEach(() => jest.clearAllMocks());

  it("stamps the observation date, not approval time", async () => {
    queueApprove({}, {});
    await new SupplierIntegrationService().approve("queue-1", "org-1", actor);
    expect(transaction.material.update).toHaveBeenCalledWith({
      where: { id: "material-1" },
      data: { unitCost: 165, lastPriceUpdate: observedAt },
    });
  });

  it("undated evidence approves as unverified (NULL price date)", async () => {
    queueApprove({ observedAt: null, evidenceId: null }, {});
    await new SupplierIntegrationService().approve("queue-1", "org-1", actor);
    expect(transaction.material.update).toHaveBeenCalledWith({
      where: { id: "material-1" },
      data: { unitCost: 165, lastPriceUpdate: null },
    });
  });

  it("refuses 409 when the material changed since enqueue", async () => {
    queueApprove({}, { unitCost: 155, updatedAt: new Date("2026-12-01T00:00:00.000Z") });
    await expect(new SupplierIntegrationService().approve("queue-1", "org-1", actor))
      .rejects.toMatchObject({ statusCode: 409 });
    expect(transaction.material.update).not.toHaveBeenCalled();
  });

  it("refuses 409 on queued unit mismatch", async () => {
    queueApprove({ unit: "ROLL" }, {});
    await expect(new SupplierIntegrationService().approve("queue-1", "org-1", actor))
      .rejects.toMatchObject({ statusCode: 409 });
    expect(transaction.material.update).not.toHaveBeenCalled();
  });
});

describe("single-supplier mixed-unit lookup", () => {
  beforeEach(() => jest.clearAllMocks());

  it("refuses when one supplier's evidence mixes comparison units and no unit was named", async () => {
    const row = (id: string, normalizedUnit: string, price: number) => ({
      id, normalizedUnitPrice: price, effectivePrice: price, salePrice: null,
      regularPrice: null, currency: "USD", normalizedUnit, purchaseUnit: normalizedUnit,
      sourceConfidence: "high", observedAt: new Date("2026-12-20T12:00:00.000Z"),
      storeName: "Terre Haute", marketCode: "terre-haute-in", city: "Terre Haute",
      state: "IN", postalCode: "47802", sourceUrl: "https://example.test/x",
      supplierProduct: {
        name: "Legacy widget", description: null, packageDescription: null,
        purchaseUnit: normalizedUnit, supplier: { id: "supplier-a", name: "Supplier A" },
      },
    });
    mockPrisma.supplierPriceObservation.findMany.mockResolvedValue([
      row("obs-each", "EACH", 4.25),
      row("obs-roll", "ROLL", 38.0),
    ]);
    await expect(new CostbookPricingService().resolveCanonicalPrice("org-1", {
      canonicalMaterialKey: "LEGACY-WIDGET",
      now: new Date("2027-01-01T12:00:00.000Z"),
    })).resolves.toBeNull();
  });
});

describe("price-review revision binding", () => {
  const line = {
    id: "line-1", description: "Copper Pipe", quantity: 2, unitOfMeasure: "FT",
    unitCost: 10, lineCost: 20, costItemId: "cost-1", assemblyId: null,
    sourceKey: null, costType: "material", sortOrder: 1,
  };
  const reviewedAt = new Date("2026-12-30T12:00:00.000Z");

  it("is current only for the exact lines reviewed", () => {
    const revision = priceReviewRevision([line]);
    expect(priceReviewIsCurrent(reviewedAt, revision, [line])).toBe(true);
    expect(priceReviewIsCurrent(reviewedAt, revision, [{ ...line, unitCost: 11, lineCost: 22 }])).toBe(false);
    expect(priceReviewIsCurrent(reviewedAt, revision, [{ ...line, quantity: 3, lineCost: 30 }])).toBe(false);
    expect(priceReviewIsCurrent(reviewedAt, revision, [line, { ...line, id: "line-2", sortOrder: 2 }])).toBe(false);
  });

  it("legacy unbound attestation never counts as current", () => {
    expect(priceReviewIsCurrent(reviewedAt, null, [line])).toBe(false);
    expect(priceReviewIsCurrent(null, priceReviewRevision([line]), [line])).toBe(false);
  });
});

describe("tile-demo recipe", () => {
  it("contractor bags are 0.11 EA/SF (5.5 lb/SF over 50 lb per bag)", () => {
    const assembly = TRADEOS_ASSEMBLIES.find((a) => a.id === "demo-flooring-tile-porcelain-thinset");
    expect(assembly).toBeDefined();
    const bags = assembly!.components.find((c) => c.key === "mat_contractor_bags_tile");
    expect(bags?.quantityPerUnit).toBe(0.11);
    expect(bags?.calculationBasis).toContain("0.11 EA/SF");
  });
});
