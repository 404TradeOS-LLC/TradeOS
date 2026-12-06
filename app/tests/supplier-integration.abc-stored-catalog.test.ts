import type { Pool } from "pg";
import {
  AbcCustomerEligibilityError,
  AbcStoredCatalogDisabledError,
  AbcStoredCatalogNotFoundError,
  AbcStoredCatalogService,
  AbcStoredCatalogUnavailableError,
  escapeLikePattern,
  isStoredCatalogReadEnabled,
  validateReaderUrl,
  validateWriterUrl,
  type StoredCatalogItem,
  type StoredCatalogPricingStore,
} from "../modules/supplier-integration/abcStoredCatalog";

const ENABLED_ENV = { ABC_CATALOG_STORED_READ_ENABLED: "true" } as NodeJS.ProcessEnv;
const READER_URL =
  "postgres://tradeos_abc_catalog_reader@tradeos-abc-catalog-staging.cedar.cloud.layerbase.dev:5432/tradeos_abc_catalog_staging?sslmode=verify-full";

function itemRow(itemNumber: string, overrides: Record<string, unknown> = {}) {
  return {
    item_number: itemNumber,
    description: "Test Shingle " + itemNumber,
    marketing_description: "Marketing " + itemNumber,
    manufacturer: "Manufacturer A",
    family_id: "PFam_123",
    family_name: "Shingles",
    status: "Active",
    is_dimensional: false,
    uoms: [{ code: "BD", description: "stocking" }],
    dimensions: null,
    color: null,
    finish: null,
    variations: [],
    prop65_warnings: [],
    hierarchy_path: [
      { level: "productGroup", code: "PG1", label: "Roofing", name: null },
      { level: "category", code: "", label: "", name: null },
      { level: "productType", code: "PT1", label: "Shingles", name: null },
    ],
    ...overrides,
  };
}

function hierarchyRow(overrides: Record<string, unknown> = {}) {
  return {
    level1_code: "PG1",
    level1_label: "Roofing",
    level2_code: "C1",
    level2_label: "Category",
    level3_code: "",
    level3_label: "",
    level4_code: null,
    level4_label: null,
    level5_code: null,
    level5_label: null,
    level6_code: null,
    level6_label: null,
    ...overrides,
  };
}

interface FakeClient {
  query: jest.Mock;
  release: jest.Mock;
}

function fakePool(handler: (text: string, values?: unknown[]) => { rows: Record<string, unknown>[] }, connectError?: Error) {
  const calls: Array<{ text: string; values?: unknown[] }> = [];
  const client: FakeClient = {
    query: jest.fn(async (text: string, values?: unknown[]) => {
      calls.push({ text, values });
      return handler(text, values);
    }),
    release: jest.fn(),
  };
  const pool = {
    connect: jest.fn(async () => {
      if (connectError) throw connectError;
      return client;
    }),
    on: jest.fn(),
    end: jest.fn(),
  } as unknown as Pool;
  return { pool, client, calls };
}

function fakeStore(overrides: Partial<StoredCatalogPricingStore> = {}): StoredCatalogPricingStore {
  return {
    findAbcSupplierIds: jest.fn(async () => ["supplier-1"]),
    findProductsBySku: jest.fn(async () => []),
    findLatestObservations: jest.fn(async () => []),
    ...overrides,
  };
}

function serviceWith(pool: Pool, store: StoredCatalogPricingStore, env: NodeJS.ProcessEnv = ENABLED_ENV, now?: () => number) {
  return new AbcStoredCatalogService({ env, pool, pricingStore: store, now });
}

function countHandler(total: number) {
  return (text: string) => {
    if (text.startsWith("SELECT COUNT")) return { rows: [{ count: String(total) }] };
    return { rows: [] };
  };
}

describe("stored catalog staging switch + reader URL (#735)", () => {
  it("is disabled without the explicit flag", () => {
    expect(isStoredCatalogReadEnabled({})).toBe(false);
    expect(isStoredCatalogReadEnabled({ ABC_CATALOG_STORED_READ_ENABLED: "false" })).toBe(false);
  });

  it("is disabled on Vercel Production even with the flag", () => {
    expect(isStoredCatalogReadEnabled({ ABC_CATALOG_STORED_READ_ENABLED: "true", VERCEL_ENV: "production" })).toBe(false);
    expect(isStoredCatalogReadEnabled({ ABC_CATALOG_STORED_READ_ENABLED: "true", APP_ENVIRONMENT: "production" })).toBe(false);
    expect(isStoredCatalogReadEnabled({ ABC_CATALOG_STORED_READ_ENABLED: "true", APP_ENVIRONMENT: "prod" })).toBe(false);
  });

  it("is enabled with the flag on Preview or locally", () => {
    expect(isStoredCatalogReadEnabled({ ABC_CATALOG_STORED_READ_ENABLED: "true", VERCEL_ENV: "preview" })).toBe(true);
    expect(isStoredCatalogReadEnabled({ ABC_CATALOG_STORED_READ_ENABLED: "true" })).toBe(true);
  });

  it("rejects a missing, non-postgres, non-Layerbase, or unverified-TLS reader URL", () => {
    expect(validateReaderUrl(undefined).ok).toBe(false);
    expect(validateReaderUrl("https://example.com/db").ok).toBe(false);
    expect(validateReaderUrl("postgres://reader@db.example.com:5432/catalog?sslmode=verify-full").ok).toBe(false);
    expect(validateReaderUrl("postgres://reader@db.abcdefghijklmnopqrst.supabase.co:5432/postgres?sslmode=verify-full").ok).toBe(false);
    expect(validateReaderUrl("postgres://reader@tradeos-abc-catalog-staging.cedar.cloud.layerbase.dev:5432/tradeos_abc_catalog_staging").ok).toBe(false);
    expect(validateReaderUrl("postgres://reader@tradeos-abc-catalog-staging.cedar.cloud.layerbase.dev:5432/tradeos_abc_catalog_staging?sslmode=require").ok).toBe(false);
  });

  it("rejects a reader URL pointing at the application database host", () => {
    const appUrl = "postgres://postgres@db.abcdefghijklmnopqrst.supabase.co:5432/postgres?sslmode=verify-full";
    expect(validateReaderUrl("postgres://reader@db.abcdefghijklmnopqrst.supabase.co:5432/catalog?sslmode=verify-full", appUrl).ok).toBe(false);
  });

  it("accepts a verified-TLS Layerbase reader URL", () => {
    expect(validateReaderUrl(READER_URL)).toEqual({ ok: true, url: READER_URL });
  });

  it("rejects the pooler host for the reader but accepts it for the writer", () => {
    const poolerUrl =
      "postgres://tradeos_abc_catalog_reader@tradeos-abc-catalog-staging-bald-dust-pooler.cedar.cloud.layerbase.dev:5432/tradeos_abc_catalog_staging?sslmode=verify-full";
    expect(validateReaderUrl(poolerUrl).ok).toBe(false);
    expect(validateWriterUrl(poolerUrl)).toEqual({ ok: true, url: poolerUrl });
  });

  it("escapes LIKE wildcards in item-number search input", () => {
    expect(escapeLikePattern("100%_\\")).toBe("100\\%\\_\\\\");
  });
});

describe("stored catalog reads (fake pool)", () => {
  it("searches the stored catalog with stable item-number paging and a per-request statement timeout", async () => {
    const rows = [itemRow("0654210"), itemRow("100012")];
    const { pool, calls } = fakePool((text) => {
      if (text.startsWith("SELECT COUNT")) return { rows: [{ count: "2" }] };
      if (text.includes("FROM public.abc_catalog_items")) return { rows };
      return { rows: [] };
    });
    const service = serviceWith(pool, fakeStore());
    const page = await service.search("org-1", { pageNumber: 1, itemsPerPage: 25 });

    expect(page.pagination).toEqual({ itemsPerPage: 25, pageNumber: 1, totalPages: 1, totalItems: 2 });
    expect(page.items.map((item) => item.itemNumber)).toEqual(["0654210", "100012"]);
    expect(page.items[0].priceStatus).toBe("unpriced");
    expect(page.items[0].store).toBe("stored-catalog");
    expect(page.items[0].persisted).toBe(true);
    expect(page.pricing).toBe("tenant-observation");
    expect(page.pricingStatus).toBe("ok");

    const texts = calls.map((call) => call.text);
    expect(texts[0]).toBe("BEGIN");
    const setLocal = texts.find((text) => text.startsWith("SET LOCAL"));
    expect(setLocal).toBeDefined();
    const timeoutMs = Number(/(\d+)ms/.exec(setLocal ?? "")?.[1] ?? NaN);
    expect(timeoutMs).toBeGreaterThan(0);
    expect(timeoutMs).toBeLessThanOrEqual(8000);
    expect(texts[texts.length - 1]).toBe("COMMIT");

    const select = calls.find((call) => call.text.includes("FROM public.abc_catalog_items") && !call.text.startsWith("SELECT COUNT"));
    expect(select?.text).toContain("is_displayable");
    expect(select?.text).toContain("lower(status) = 'active'");
    expect(select?.text).toContain("ORDER BY item_number ASC");
    expect(select?.text).toContain("LIMIT $1 OFFSET $2");
    expect(select?.values).toEqual([25, 0]);
  });

  it("searches by description with trigram similarity and exact-number-first ranking", async () => {
    const { pool, calls } = fakePool(countHandler(0));
    const service = serviceWith(pool, fakeStore());
    await service.search("org-1", { pageNumber: 2, itemsPerPage: 10, q: "shingle" });

    const select = calls.find((call) => call.text.includes("FROM public.abc_catalog_items") && !call.text.startsWith("SELECT COUNT"));
    expect(select?.text).toContain("similarity(");
    expect(select?.text).toContain("item_number = $1");
    expect(select?.text).toContain("ORDER BY (item_number = $1) DESC");
    expect(select?.values).toEqual(["shingle", 10, 10]);
  });

  it("searches by item number with an escaped ILIKE pattern", async () => {
    const { pool, calls } = fakePool(countHandler(0));
    const service = serviceWith(pool, fakeStore());
    await service.search("org-1", { pageNumber: 1, itemsPerPage: 25, q: "100%_1", searchBy: "itemNumber" });

    const select = calls.find((call) => call.text.includes("FROM public.abc_catalog_items") && !call.text.startsWith("SELECT COUNT"));
    expect(select?.text).toContain("item_number ILIKE $1");
    expect(select?.values?.[0]).toBe("%100\\%\\_1%");
  });

  it("filters by family id", async () => {
    const { pool, calls } = fakePool(countHandler(0));
    const service = serviceWith(pool, fakeStore());
    await service.search("org-1", { pageNumber: 1, itemsPerPage: 25, familyId: "PFam_123" });

    const select = calls.find((call) => call.text.includes("FROM public.abc_catalog_items") && !call.text.startsWith("SELECT COUNT"));
    expect(select?.text).toContain("family_id = $1");
    expect(select?.values).toEqual(["PFam_123", 25, 0]);
  });

  it("returns detail with hierarchy labels and skips empty hierarchy nodes", async () => {
    const { pool } = fakePool((text) => {
      if (text.includes("FROM public.abc_catalog_items")) return { rows: [itemRow("0654210")] };
      return { rows: [] };
    });
    const service = serviceWith(pool, fakeStore());
    const detail = await service.getItem("org-1", "0654210");

    expect(detail.itemNumber).toBe("0654210");
    expect(detail.name).toBe("Test Shingle 0654210");
    expect(detail.marketingDescription).toBe("Marketing 0654210");
    expect(detail.hierarchyLabels).toEqual(["Roofing", "Shingles"]);
    expect(detail.hierarchyPath).toEqual([
      { level: "productGroup", code: "PG1", label: "Roofing" },
      { level: "productType", code: "PT1", label: "Shingles" },
    ]);
  });

  it("returns 404 for a missing or inactive stored item", async () => {
    const { pool } = fakePool(() => ({ rows: [] }));
    const service = serviceWith(pool, fakeStore());
    await expect(service.getItem("org-1", "999999")).rejects.toBeInstanceOf(AbcStoredCatalogNotFoundError);
  });

  it("lists hierarchy paths in stable path_key order, skipping empty levels", async () => {
    const { pool, calls } = fakePool((text) => {
      if (text.startsWith("SELECT COUNT")) return { rows: [{ count: "1" }] };
      if (text.includes("FROM public.abc_catalog_hierarchy")) return { rows: [hierarchyRow()] };
      return { rows: [] };
    });
    const service = serviceWith(pool, fakeStore());
    const page = await service.listHierarchy("org-1", 1, 25);

    expect(page.paths).toEqual([
      [
        { level: "productGroup", code: "PG1", label: "Roofing" },
        { level: "category", code: "C1", label: "Category" },
      ],
    ]);
    expect(page.pagination.totalItems).toBe(1);
    const select = calls.find((call) => call.text.includes("FROM public.abc_catalog_hierarchy") && !call.text.startsWith("SELECT COUNT"));
    expect(select?.text).toContain("ORDER BY path_key ASC");
  });

  it("refuses reads when the switch is off without touching the pool", async () => {
    const { pool } = fakePool(() => ({ rows: [] }));
    const service = serviceWith(pool, fakeStore(), {});
    await expect(service.search("org-1", { pageNumber: 1, itemsPerPage: 25 })).rejects.toBeInstanceOf(AbcStoredCatalogDisabledError);
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("denies ineligible orgs at the boundary before any catalog query", async () => {
    const { pool } = fakePool(() => ({ rows: [] }));
    const store = fakeStore({ findAbcSupplierIds: jest.fn(async () => []) });
    const service = serviceWith(pool, store);
    await expect(service.search("org-1", { pageNumber: 1, itemsPerPage: 25 })).rejects.toBeInstanceOf(AbcCustomerEligibilityError);
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("reports a retryable unavailable state when the pool cannot connect", async () => {
    const { pool } = fakePool(() => ({ rows: [] }), new Error("connect ECONNREFUSED 127.0.0.1:5432"));
    const service = serviceWith(pool, fakeStore());
    let caught: unknown;
    try {
      await service.search("org-1", { pageNumber: 1, itemsPerPage: 25 });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(AbcStoredCatalogUnavailableError);
    expect((caught as AbcStoredCatalogUnavailableError).retryable).toBe(true);
  });

  it("rolls back and reports unavailable on a statement timeout", async () => {
    const timeoutError = Object.assign(new Error("canceling statement due to statement timeout"), { code: "57014" });
    const { pool, client } = fakePool((text) => {
      if (text.startsWith("SELECT COUNT")) throw timeoutError;
      return { rows: [] };
    });
    const service = serviceWith(pool, fakeStore());
    await expect(service.search("org-1", { pageNumber: 1, itemsPerPage: 25 })).rejects.toBeInstanceOf(AbcStoredCatalogUnavailableError);
    expect(client.query).toHaveBeenCalledWith("ROLLBACK");
    expect(client.release).toHaveBeenCalled();
  });

  it("fails closed when the request budget is already exhausted", async () => {
    let calls = 0;
    const now = () => (calls++ === 0 ? 1_000_000 : 1_009_000);
    const { pool, client } = fakePool(() => ({ rows: [] }));
    const service = serviceWith(pool, fakeStore(), ENABLED_ENV, now);
    await expect(service.search("org-1", { pageNumber: 1, itemsPerPage: 25 })).rejects.toBeInstanceOf(AbcStoredCatalogUnavailableError);
    expect(client.query).not.toHaveBeenCalledWith("BEGIN");
    expect(client.release).toHaveBeenCalled();
  });
});

describe("application-level price join", () => {
  function pricedStore() {
    return fakeStore({
      findProductsBySku: jest.fn(async () => [{ id: "product-1", sku: "0654210", purchaseUnit: "BD" }]),
      findLatestObservations: jest.fn(async () => [{
        supplierProductId: "product-1",
        priceStatus: "priced",
        regularPrice: 44.85,
        salePrice: null,
        rebatePrice: null,
        effectivePrice: 44.85,
        normalizedUnitPrice: 44.85,
        purchaseUnit: "BD",
        observedAt: new Date("2026-12-01T00:00:00.000Z"),
        sourceUrl: null,
        sourceFile: "abc-47802.csv",
        currency: "USD",
        sourceConfidence: "high",
      }]),
    });
  }

  function items(): StoredCatalogItem[] {
    return [{
      itemNumber: "0654210",
      name: "Test Shingle",
      familyId: "PFam_123",
      familyName: "Shingles",
      manufacturer: "Manufacturer A",
      isDimensional: false,
      uoms: [],
      dimensions: null,
      color: null,
      finish: null,
      variations: [],
      prop65Warnings: [],
      hierarchyLabels: [],
      source: "ABC Supply",
      environment: "sandbox",
      store: "stored-catalog",
      persisted: true,
      priceStatus: "unpriced",
      pricing: null,
    }];
  }

  it("prices an item from the org's latest priced observation, preserving source, date and unit", async () => {
    const { pool } = fakePool(countHandler(1));
    const service = serviceWith(pool, pricedStore());
    const enriched = await service.enrichItems("org-1", ["supplier-1"], items());
    expect(enriched.pricingStatus).toBe("ok");
    expect(enriched.items[0].priceStatus).toBe("priced");
    expect(enriched.items[0].pricing).toEqual({
      price: 44.85,
      currency: "USD",
      purchaseUnit: "BD",
      observedAt: "2026-12-01T00:00:00.000Z",
      source: "abc-47802.csv",
      sourceConfidence: "high",
    });
    // Leading zeros are preserved: the exact opaque item number is the join key.
    expect(enriched.items[0].itemNumber).toBe("0654210");
  });

  it("leaves an unmapped item unpriced", async () => {
    const { pool } = fakePool(countHandler(0));
    const service = serviceWith(pool, fakeStore());
    const enriched = await service.enrichItems("org-1", ["supplier-1"], items());
    expect(enriched.items[0].priceStatus).toBe("unpriced");
    expect(enriched.items[0].pricing).toBeNull();
  });

  it("leaves an ambiguously mapped sku unpriced", async () => {
    const { pool } = fakePool(countHandler(0));
    const store = fakeStore({
      findProductsBySku: jest.fn(async () => [
        { id: "product-1", sku: "0654210", purchaseUnit: "BD" },
        { id: "product-2", sku: "0654210", purchaseUnit: "BD" },
      ]),
    });
    const service = serviceWith(pool, store);
    const enriched = await service.enrichItems("org-1", ["supplier-1"], items());
    expect(enriched.items[0].priceStatus).toBe("unpriced");
  });

  it("does not match a sku by numeric normalization", async () => {
    const { pool } = fakePool(countHandler(0));
    const store = fakeStore({
      findProductsBySku: jest.fn(async () => [{ id: "product-1", sku: "654210", purchaseUnit: "BD" }]),
    });
    const service = serviceWith(pool, store);
    const enriched = await service.enrichItems("org-1", ["supplier-1"], items());
    expect(enriched.items[0].priceStatus).toBe("unpriced");
    expect(store.findProductsBySku).toHaveBeenCalledWith("org-1", ["supplier-1"], ["0654210"]);
  });

  it("leaves an item unpriced when the latest observation is not priced, even if an older one was", async () => {
    const { pool } = fakePool(countHandler(0));
    const store = fakeStore({
      findProductsBySku: jest.fn(async () => [{ id: "product-1", sku: "0654210", purchaseUnit: "BD" }]),
      findLatestObservations: jest.fn(async () => [{
        supplierProductId: "product-1",
        priceStatus: "unavailable",
        regularPrice: null,
        salePrice: null,
        rebatePrice: null,
        effectivePrice: null,
        normalizedUnitPrice: null,
        purchaseUnit: "BD",
        observedAt: new Date("2026-12-05T00:00:00.000Z"),
        sourceUrl: null,
        sourceFile: "abc-47802.csv",
        currency: "USD",
        sourceConfidence: "high",
      }]),
    });
    const service = serviceWith(pool, store);
    const enriched = await service.enrichItems("org-1", ["supplier-1"], items());
    expect(enriched.items[0].priceStatus).toBe("unpriced");
  });

  it("never attaches another product's observation", async () => {
    const { pool } = fakePool(countHandler(0));
    const store = fakeStore({
      findProductsBySku: jest.fn(async () => [{ id: "product-1", sku: "0654210", purchaseUnit: "BD" }]),
      findLatestObservations: jest.fn(async () => [{
        supplierProductId: "product-other-org",
        priceStatus: "priced",
        regularPrice: 1.23,
        salePrice: null,
        rebatePrice: null,
        effectivePrice: 1.23,
        normalizedUnitPrice: 1.23,
        purchaseUnit: "EA",
        observedAt: new Date("2026-12-05T00:00:00.000Z"),
        sourceUrl: null,
        sourceFile: "other.csv",
        currency: "USD",
        sourceConfidence: "high",
      }]),
    });
    const service = serviceWith(pool, store);
    const enriched = await service.enrichItems("org-1", ["supplier-1"], items());
    expect(enriched.items[0].priceStatus).toBe("unpriced");
    expect(store.findLatestObservations).toHaveBeenCalledWith("org-1", ["product-1"]);
  });

  it("returns reference items labelled pricing-unavailable when enrichment fails", async () => {
    const { pool } = fakePool(countHandler(0));
    const store = fakeStore({
      findProductsBySku: jest.fn(async () => { throw new Error("supabase down"); }),
    });
    const service = serviceWith(pool, store);
    const enriched = await service.enrichItems("org-1", ["supplier-1"], items());
    expect(enriched.pricingStatus).toBe("pricing-unavailable");
    expect(enriched.items[0].priceStatus).toBe("pricing-unavailable");
    expect(enriched.items[0].pricing).toBeNull();
  });
});
