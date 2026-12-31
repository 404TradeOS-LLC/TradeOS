const supplierFindFirst = jest.fn();
const materialFindMany = jest.fn();
const supplierProductUpsert = jest.fn();
const supplierProductFindUnique = jest.fn();
const observationFindUnique = jest.fn();
const observationCreateMany = jest.fn();
const activityCreate = jest.fn();

const mockTransaction = {
  supplier: { findFirst: supplierFindFirst },
  material: { findMany: materialFindMany },
  supplierProduct: {
    upsert: supplierProductUpsert,
    findUnique: supplierProductFindUnique,
  },
  supplierPriceObservation: {
    findUnique: observationFindUnique,
    createMany: observationCreateMany,
  },
  activityEvent: { create: activityCreate },
};

jest.mock("../db/client", () => ({
  basePrisma: {},
  prisma: {
    supplierPriceObservation: { findMany: jest.fn(), groupBy: jest.fn() },
    supplierProduct: { findMany: jest.fn() },
  },
}));

jest.mock("../db/requestSession", () => ({
  runInDatabaseTransaction: jest.fn((_client, operation: (tx: typeof mockTransaction) => unknown) => operation(mockTransaction)),
}));

import { RegionalSupplierEvidenceService } from "../modules/regional-supplier-evidence/service";

const input = {
  orgId: "org-a",
  supplierId: "supplier-a",
  sourceFile: "manual-validation.csv",
  products: [{
    supplierProductKey: "SKU-1",
    name: "2x4x8 SPF Stud",
    canonicalMaterialKey: "LUMBER.SPF.2X4.8FT.STUD",
  }],
  observations: [{
    observationKey: "lowes-0215-2026-10-02-SKU-1",
    supplierProductKey: "SKU-1",
    marketCode: "47802",
    storeName: "Terre Haute #0215",
    postalCode: "47802",
    observedAt: new Date("2026-10-02T12:00:00.000Z"),
    priceStatus: "priced" as const,
    effectivePrice: 4.18,
    normalizedUnitPrice: 4.18,
    normalizedUnit: "EACH",
    sourceConfidence: "high" as const,
  }],
};

describe("RegionalSupplierEvidenceService immutable observation history", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    supplierFindFirst.mockResolvedValue({ id: "supplier-a" });
    materialFindMany.mockResolvedValue([]);
    supplierProductUpsert.mockResolvedValue({ id: "product-1" });
    supplierProductFindUnique.mockResolvedValue(null);
    observationCreateMany.mockResolvedValue({ count: 1 });
  });

  it("auto-links only an unambiguous pilot product during supplier evidence import", async () => {
    observationFindUnique.mockResolvedValue(null);
    observationCreateMany.mockResolvedValue({ count: 1 });

    await new RegionalSupplierEvidenceService().ingest({
      ...input,
      products: [{
        supplierProductKey: "SKU-1",
        name: "2x4 x 8 ft SPF stud",
      }],
    });

    expect(supplierProductUpsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        orgId: "org-a",
        supplierProductKey: "SKU-1",
        canonicalMaterialKey: "LUMBER.SPF.2X4.8FT.STUD",
      }),
      update: expect.not.objectContaining({
        canonicalMaterialKey: expect.anything(),
      }),
    }));
    expect(activityCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        orgId: "org-a",
        entityType: "supplier_product",
        entityId: "product-1",
        eventType: "costbook.supplier_product.canonical_match_auto_linked",
        actorUserId: null,
        metadataJson: expect.objectContaining({
          actorType: "system",
          canonicalMaterialKey: "LUMBER.SPF.2X4.8FT.STUD",
          matchScore: 1,
        }),
      }),
    });
  });

  it("stores supplier classifications on import without clearing them on a later code-free replay", async () => {
    observationFindUnique.mockResolvedValue(null);
    await new RegionalSupplierEvidenceService().ingest({
      ...input,
      products: [{
        supplierProductKey: "SKU-1",
        name: "architectural shingles bundle",
        unspsc: "30151508",
      }],
    });
    expect(supplierProductUpsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        unspsc: "30151508",
        omniclass23: null,
        canonicalMaterialKey: "ROOFING.SHINGLE.ARCHITECTURAL.BUNDLE",
      }),
      update: expect.objectContaining({ unspsc: "30151508" }),
    }));

    supplierProductUpsert.mockClear();
    await new RegionalSupplierEvidenceService().ingest({
      ...input,
      products: [{ supplierProductKey: "SKU-1", name: "architectural shingles bundle" }],
    });
    expect(supplierProductUpsert).toHaveBeenCalledWith(expect.objectContaining({
      update: expect.objectContaining({ unspsc: undefined, omniclass23: undefined }),
    }));
  });

  it("crosswalks an incoming supplier canonical key into the TradeOS identity", async () => {
    observationFindUnique.mockResolvedValue(null);

    await new RegionalSupplierEvidenceService().ingest({
      ...input,
      products: [{
        supplierProductKey: "SKU-1",
        name: "2 x 4 x 92-5/8 in. Construction/Framing Lumber",
        canonicalMaterialKey: "LUMBER-SPF-2X4-92-5_8IN-STUD",
      }],
    });

    expect(supplierProductUpsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        canonicalMaterialKey: "LUMBER.SPF.STUD.2X4.92_5_8IN",
      }),
      update: expect.not.objectContaining({
        canonicalMaterialKey: expect.anything(),
      }),
    }));
  });

  it.each([
    "LUMBER.SPF.2X4.8FT.STUD",
    "LUMBER.SPF.STUD.2X4.96IN",
    "LUMBER-SPF-2X4-8FT-STUD",
  ])("stores imported 8 ft stud evidence %s under the governed pilot key (#1412)", async (incomingKey) => {
    observationFindUnique.mockResolvedValue(null);

    await new RegionalSupplierEvidenceService().ingest({
      ...input,
      products: [{
        supplierProductKey: "SKU-1",
        name: "2 in. x 4 in. x 8 ft. SPF Stud",
        canonicalMaterialKey: incomingKey,
      }],
    });

    expect(supplierProductUpsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        canonicalMaterialKey: "LUMBER.SPF.2X4.8FT.STUD",
      }),
    }));
  });

  it("keeps a conflicting re-import from clearing a human-reviewed canonical link", async () => {
    observationFindUnique.mockResolvedValue(null);

    await new RegionalSupplierEvidenceService().ingest({
      ...input,
      products: [{
        supplierProductKey: "SKU-1",
        name: "2 in. x 4 in. x 104-5/8 in. #2 Stud Grade KD-HT Precut Stud",
        canonicalMaterialKey: "LUMBER-SPF-2X4-92_5_8-STUD",
      }],
    });

    expect(supplierProductUpsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        canonicalMaterialKey: null,
      }),
      update: expect.not.objectContaining({
        canonicalMaterialKey: expect.anything(),
      }),
    }));
  });

  it("creates a new observation and never mutates an existing history row", async () => {
    observationFindUnique.mockResolvedValue(null);
    observationCreateMany.mockResolvedValue({ count: 1 });

    await new RegionalSupplierEvidenceService().ingest(input);

    expect(observationCreateMany).toHaveBeenCalledTimes(1);
    expect(observationCreateMany).toHaveBeenCalledWith({
      data: expect.objectContaining({
        orgId: "org-a",
        supplierProductId: "product-1",
        observationKey: "lowes-0215-2026-10-02-SKU-1",
        effectivePrice: 4.18,
      }),
      skipDuplicates: true,
    });
  });

  it("treats an exact replay as idempotent without writing", async () => {
    observationFindUnique.mockResolvedValue({
      id: "obs-1",
      orgId: "org-a",
      supplierProductId: "product-1",
      observationKey: "lowes-0215-2026-10-02-SKU-1",
      marketCode: "47802",
      storeName: "Terre Haute #0215",
      city: null,
      state: null,
      postalCode: "47802",
      observedAt: new Date("2026-10-02T12:00:00.000Z"),
      sourceUrl: null,
      sourceFile: "manual-validation.csv",
      sourceRow: null,
      currency: "USD",
      priceStatus: "priced",
      regularPrice: null,
      salePrice: null,
      rebatePrice: null,
      effectivePrice: 4.18,
      purchaseUnit: null,
      packageQuantity: null,
      normalizedUnitPrice: 4.18,
      normalizedUnit: "EACH",
      eligibilityReason: null,
      sourceConfidence: "high",
    });

    await new RegionalSupplierEvidenceService().ingest(input);
    expect(observationCreateMany).not.toHaveBeenCalled();
  });

  it("accepts an identical observation when a concurrent insert wins the unique key", async () => {
    const exact = {
      id: "obs-race",
      orgId: "org-a",
      supplierProductId: "product-1",
      observationKey: "lowes-0215-2026-10-02-SKU-1",
      marketCode: "47802",
      storeName: "Terre Haute #0215",
      city: null,
      state: null,
      postalCode: "47802",
      observedAt: new Date("2026-10-02T12:00:00.000Z"),
      sourceUrl: null,
      sourceFile: "manual-validation.csv",
      sourceRow: null,
      currency: "USD",
      priceStatus: "priced",
      regularPrice: null,
      salePrice: null,
      rebatePrice: null,
      effectivePrice: 4.18,
      purchaseUnit: null,
      packageQuantity: null,
      normalizedUnitPrice: 4.18,
      normalizedUnit: "EACH",
      eligibilityReason: null,
      sourceConfidence: "high",
    };
    observationFindUnique.mockResolvedValueOnce(null).mockResolvedValueOnce(exact);
    observationCreateMany.mockResolvedValueOnce({ count: 0 });

    await expect(new RegionalSupplierEvidenceService().ingest(input)).resolves.toMatchObject({
      observationsUpserted: 1,
    });
    expect(observationFindUnique).toHaveBeenCalledTimes(2);
  });

  it("rejects changed evidence under the same observation key", async () => {
    observationFindUnique.mockResolvedValue({
      orgId: "org-a",
      supplierProductId: "product-1",
      observationKey: "lowes-0215-2026-10-02-SKU-1",
      marketCode: "47802",
      storeName: "Terre Haute #0215",
      city: null,
      state: null,
      postalCode: "47802",
      observedAt: new Date("2026-10-02T12:00:00.000Z"),
      sourceUrl: null,
      sourceFile: "manual-validation.csv",
      sourceRow: null,
      currency: "USD",
      priceStatus: "priced",
      regularPrice: null,
      salePrice: null,
      rebatePrice: null,
      effectivePrice: 3.99,
      purchaseUnit: null,
      packageQuantity: null,
      normalizedUnitPrice: 3.99,
      normalizedUnit: "EACH",
      eligibilityReason: null,
      sourceConfidence: "high",
    });

    await expect(new RegionalSupplierEvidenceService().ingest(input)).rejects.toMatchObject({ statusCode: 409 });
    expect(observationCreateMany).not.toHaveBeenCalled();
  });

  it("rejects priced Carter evidence before any write (catalog-only, S082)", async () => {
    supplierFindFirst.mockResolvedValue({ id: "supplier-a", name: "Carter Lumber" });
    await expect(new RegionalSupplierEvidenceService().ingest(input)).rejects.toMatchObject({ statusCode: 422 });
    expect(supplierProductUpsert).not.toHaveBeenCalled();
    expect(observationCreateMany).not.toHaveBeenCalled();
  });

  it("preserves unavailable Carter evidence without inventing a price", async () => {
    supplierFindFirst.mockResolvedValue({ id: "supplier-a", name: "Carter Lumber" });
    observationFindUnique.mockResolvedValue(null);
    const result = await new RegionalSupplierEvidenceService().ingest({
      ...input,
      observations: [{
        observationKey: "carter-obs-1",
        supplierProductKey: "SKU-1",
        observedAt: new Date("2026-10-02T12:00:00.000Z"),
        priceStatus: "unavailable" as const,
      }],
    });
    expect(result.unavailableObservations).toBe(1);
    expect(observationCreateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ priceStatus: "unavailable", effectivePrice: null }),
    }));
  });
});
