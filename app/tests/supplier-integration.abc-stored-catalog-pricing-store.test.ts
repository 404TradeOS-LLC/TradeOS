import type { AuthContext } from "../backend/auth/context";
import { runWithSessionActor } from "../db/requestSession";
import { PrismaStoredCatalogPricingStore } from "../modules/supplier-integration/abcStoredCatalog";

/**
 * Unit coverage for the Prisma pricing store behind the stored-catalog
 * read service. The store's queries are mocked at the db/client boundary;
 * the live RLS behavior is covered by
 * app/tests/abc-stored-catalog-rls.integration.ts (needs real role URLs).
 */

jest.mock("../db/client", () => {
  const queryRaw = jest.fn(async () => []);
  const tx = {
    supplier: { findMany: jest.fn() },
    supplierProduct: { findMany: jest.fn() },
    supplierPriceObservation: { findMany: jest.fn() },
    $queryRaw: queryRaw,
  };
  return {
    prisma: tx,
    basePrisma: {
      $transaction: jest.fn(async (fn: (t: unknown) => unknown) => fn(tx)),
    },
  };
});

const mockedClient = jest.requireMock("../db/client") as {
  basePrisma: { $transaction: jest.Mock };
  prisma: {
    supplier: { findMany: jest.Mock };
    supplierProduct: { findMany: jest.Mock };
    supplierPriceObservation: { findMany: jest.Mock };
    $queryRaw: jest.Mock;
  };
};

const ACTOR: AuthContext = {
  userId: "user-1",
  orgId: "org-1",
  role: "owner",
  canonicalRole: "owner",
  permissions: ["costbook.read"],
  email: "owner@example.com",
};

const store = new PrismaStoredCatalogPricingStore();

beforeEach(() => {
  jest.clearAllMocks();
});

describe("PrismaStoredCatalogPricingStore", () => {
  it("fails closed without a validated session actor or request transaction", async () => {
    await expect(store.findAbcSupplierIds("org-1")).rejects.toThrow(
      "stored catalog pricing store requires a validated session actor",
    );
    expect(mockedClient.basePrisma.$transaction).not.toHaveBeenCalled();
  });

  it("resolves the org's ABC suppliers", async () => {
    mockedClient.prisma.supplier.findMany.mockResolvedValue([{ id: "supplier-1" }]);
    const ids = await runWithSessionActor(ACTOR, () => store.findAbcSupplierIds("org-1"));
    expect(ids).toEqual(["supplier-1"]);
    expect(mockedClient.prisma.supplier.findMany).toHaveBeenCalledWith({
      where: { orgId: "org-1", apiIntegrationKey: "ABC_SUPPLY" },
      select: { id: true },
    });
  });

  it("resolves products by exact sku under the org's ABC suppliers", async () => {
    mockedClient.prisma.supplierProduct.findMany.mockResolvedValue([
      { id: "product-1", sku: "0654210", purchaseUnit: "BD" },
    ]);
    const products = await runWithSessionActor(ACTOR, () =>
      store.findProductsBySku("org-1", ["supplier-1"], ["0654210"]),
    );
    expect(products).toEqual([{ id: "product-1", sku: "0654210", purchaseUnit: "BD" }]);
    expect(mockedClient.prisma.supplierProduct.findMany).toHaveBeenCalledWith({
      where: { orgId: "org-1", supplierId: { in: ["supplier-1"] }, sku: { in: ["0654210"] } },
      select: { id: true, sku: true, purchaseUnit: true },
    });
  });

  it("selects one latest observation per product in the database", async () => {
    mockedClient.prisma.$queryRaw.mockResolvedValue([
      {
        supplierProductId: "product-1",
        priceStatus: "priced",
        regularPrice: 44.85,
        salePrice: null,
        rebatePrice: null,
        effectivePrice: 44.85,
        normalizedUnitPrice: 44.85,
        normalizedUnit: "BD",
        purchaseUnit: "BD",
        observedAt: new Date("2026-12-01T00:00:00.000Z"),
        sourceUrl: null,
        sourceFile: "abc-47802.csv",
        currency: "USD",
        sourceConfidence: "high",
      },
      {
        supplierProductId: "product-2",
        priceStatus: "priced",
        regularPrice: 55.5,
        salePrice: null,
        rebatePrice: null,
        effectivePrice: 55.5,
        normalizedUnitPrice: 55.5,
        normalizedUnit: "BD",
        purchaseUnit: "BD",
        observedAt: new Date("2026-12-05T00:00:00.000Z"),
        sourceUrl: null,
        sourceFile: "abc-47802.csv",
        currency: "USD",
        sourceConfidence: "high",
      },
    ]);
    const observations = await runWithSessionActor(ACTOR, () =>
      store.findLatestObservations("org-1", ["product-1", "product-2"]),
    );
    // DISTINCT ON (supplier_product_id) with the latest-first ordering,
    // in SQL — not Prisma `distinct`, which the generator emulates in
    // memory without nativeDistinct and would transfer every matching
    // observation row. A product with many observations cannot crowd
    // another product's latest row out of the result.
    // The RLS session setup issues its own $queryRaw (set_config) on the
    // same mocked transaction before the store query runs; find the
    // DISTINCT ON call among them.
    expect(mockedClient.prisma.supplierPriceObservation.findMany).not.toHaveBeenCalled();
    const distinctOnCall = mockedClient.prisma.$queryRaw.mock.calls.find(
      ([arg]) =>
        typeof (arg as { sql?: unknown }).sql === "string" &&
        (arg as { sql: string }).sql.includes("DISTINCT ON (supplier_product_id)"),
    );
    expect(distinctOnCall).toBeDefined();
    const [sql] = distinctOnCall as [{ sql: string; values: unknown[] }];
    expect(sql.sql).toContain("DISTINCT ON (supplier_product_id)");
    expect(sql.sql).toContain("ORDER BY supplier_product_id, observed_at DESC, created_at DESC");
    // Raw SQL does not apply Prisma's @@map: the query must name the
    // physical table supplier_price_observations, not the quoted model
    // name "SupplierPriceObservation" (schema.prisma @@map), which does
    // not exist in Postgres — the quoted name made every pricing read
    // fail closed as pricing-unavailable (PR #1331, CodeRabbit re-review).
    expect(sql.sql).toContain("FROM supplier_price_observations");
    expect(sql.sql).not.toContain('"SupplierPriceObservation"');
    // Bound IDs are cast to uuid: Prisma binds string parameters as
    // text and Postgres rejects `uuid = text` — without the cast every
    // priced read fails closed as pricing-unavailable.
    expect(sql.sql).toContain("::uuid");
    expect(sql.values).toEqual(expect.arrayContaining(["org-1", "product-1", "product-2"]));
    expect(observations).toHaveLength(2);
    expect(observations[0].supplierProductId).toBe("product-1");
    expect(observations[0].normalizedUnit).toBe("BD");
    expect(observations[1].supplierProductId).toBe("product-2");
    expect(observations[1].effectivePrice).toBe(55.5);
  });
});
