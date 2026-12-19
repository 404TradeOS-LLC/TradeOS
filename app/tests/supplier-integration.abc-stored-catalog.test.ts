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

  it("rejects a reader URL with duplicate or ambiguous sslmode values", () => {
    const base = "postgres://tradeos_abc_catalog_reader@tradeos-abc-catalog-staging.cedar.cloud.layerbase.dev:5432/tradeos_abc_catalog_staging";
    // The validator reads the first sslmode; pg-connection-string reads
    // the last — a duplicate could pass the check and connect without TLS.
    expect(validateReaderUrl(base + "?sslmode=verify-full&sslmode=disable").ok).toBe(false);
    expect(validateReaderUrl(base + "?sslmode=verify-full&sslmode=verify-full").ok).toBe(false);
    expect(validateReaderUrl(base + "?uselibpqcompat=true&sslmode=verify-full&sslmode=require").ok).toBe(false);
    expect(validateReaderUrl(base + "?sslmode=verify-full&sslmode=prefer").ok).toBe(false);
  });

  it("rejects a reader URL with a host query override", () => {
    const base = "postgres://tradeos_abc_catalog_reader@tradeos-abc-catalog-staging.cedar.cloud.layerbase.dev:5432/tradeos_abc_catalog_staging";
    // pg-connection-string lets a `host` query value override the URL
    // authority host, so this URL would pass the host checks and then
    // connect to other.example.com.
    expect(validateReaderUrl(base + "?sslmode=verify-full&host=other.example.com").ok).toBe(false);
    expect(validateWriterUrl(base + "?sslmode=verify-full&host=other.example.com").ok).toBe(false);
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
    // One snapshot for the whole read: COUNT + page SELECT share a
    // REPEATABLE READ, READ ONLY transaction.
    expect(texts[0]).toBe("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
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
    // The `%` operator is the arm the trigram GIN index serves; the
    // similarity() filter keeps the strict cutoff. The threshold is set
    // in the same transaction before the count runs.
    expect(select?.text).toContain(" % $1 AND similarity(");
    // The haystack must be parenthesized before `%`: `%` binds tighter
    // than `||`, so an unparenthesized haystack applies the trigram
    // operator only to the last coalesce() and the boolean result is
    // concatenated onto the preceding text — the whole condition then
    // fails with a SQL type error and every default text search
    // returns catalog-unavailable (verified against PostgreSQL 16 +
    // pg_trgm before this fix).
    expect(select?.text).toContain("coalesce(family_name, '')) % $1 AND similarity(");
    expect(select?.text).toContain("item_number = $1");
    expect(select?.text).toContain("ORDER BY (item_number = $1) DESC");
    expect(select?.values).toEqual(["shingle", 10, 10]);
    const threshold = calls.find((call) => call.text.includes("pg_trgm.similarity_threshold"));
    expect(threshold?.text).toContain("SET LOCAL pg_trgm.similarity_threshold = '0.3'");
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

  it("reports a retryable unavailable state when the eligibility store cannot connect", async () => {
    const { pool } = fakePool(() => ({ rows: [] }));
    const connectionError = Object.assign(new Error("connection terminated unexpectedly"), { code: "ECONNRESET" });
    const store = fakeStore({ findAbcSupplierIds: jest.fn(async () => { throw connectionError; }) });
    const service = serviceWith(pool, store);
    let caught: unknown;
    try {
      await service.search("org-1", { pageNumber: 1, itemsPerPage: 25 });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(AbcStoredCatalogUnavailableError);
    expect((caught as AbcStoredCatalogUnavailableError).retryable).toBe(true);
    // A failed eligibility lookup never reaches the catalog.
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("does not mask a non-connection eligibility failure as unavailable", async () => {
    const { pool } = fakePool(() => ({ rows: [] }));
    const store = fakeStore({
      findAbcSupplierIds: jest.fn(async () => {
        throw new Error("stored catalog pricing store requires a validated session actor");
      }),
    });
    const service = serviceWith(pool, store);
    await expect(service.search("org-1", { pageNumber: 1, itemsPerPage: 25 })).rejects.toThrow(
      "requires a validated session actor",
    );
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

  it("recomputes the remaining budget before each statement under one deadline", async () => {
    const rows = [itemRow("0654210"), itemRow("100012")];
    let tick = 0;
    const now = () => 1_000_000 + tick++ * 1_000;
    const { pool, calls } = fakePool((text) => {
      if (text.startsWith("SELECT COUNT")) return { rows: [{ count: "2" }] };
      if (text.includes("FROM public.abc_catalog_items")) return { rows };
      return { rows: [] };
    });
    const service = serviceWith(pool, fakeStore(), ENABLED_ENV, now);
    await service.search("org-1", { pageNumber: 1, itemsPerPage: 25 });

    // One 8 s deadline from the first now() call (1_000_000 + 8_000);
    // each statement's SET LOCAL carries the remaining budget, so the
    // count and page timeouts strictly decrease instead of each getting
    // a fresh 8 s (or 6 s) allowance. The similarity-threshold SET LOCAL
    // is the first budgeted statement (6 s), then count (5 s), then page
    // (4 s).
    const setLocals = calls.filter((call) => call.text.startsWith("SET LOCAL statement_timeout"));
    expect(setLocals).toHaveLength(3);
    const timeouts = setLocals.map((call) => Number(/(\d+)ms/.exec(call.text)?.[1] ?? NaN));
    expect(timeouts).toEqual([6000, 5000, 4000]);
    expect(calls[calls.length - 1].text).toBe("COMMIT");
  });

  it("fails closed when the request budget is already exhausted", async () => {
    let calls = 0;
    const now = () => (calls++ === 0 ? 1_000_000 : 1_009_000);
    const { pool, client } = fakePool(() => ({ rows: [] }));
    const service = serviceWith(pool, fakeStore(), ENABLED_ENV, now);
    await expect(service.search("org-1", { pageNumber: 1, itemsPerPage: 25 })).rejects.toBeInstanceOf(AbcStoredCatalogUnavailableError);
    // The service sends `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY`,
    // not `BEGIN` — asserting on "BEGIN" alone would pass even if a
    // transaction had been opened. An exhausted request must send no SQL.
    expect(client.query).not.toHaveBeenCalled();
    expect(client.release).toHaveBeenCalled();
  });

  it("discards the connection when COMMIT stalls past the remaining budget", async () => {
    // COMMIT is raced against the remaining request budget (not the
    // pool's 8 s query_timeout): the page is read with 300 ms of
    // budget left and COMMIT never resolves, so the race rejects
    // after 300 ms and the unconfirmed client is discarded instead
    // of holding the sole catalog connection until the pool timeout.
    const stamps = [1_000_000, 1_001_000, 1_002_000, 1_003_000, 1_004_000, 1_007_700, 1_008_000];
    let calls = 0;
    const now = () => stamps[calls++] ?? 1_008_000;
    const { pool, client } = fakePool((text) => {
      if (text.startsWith("SELECT COUNT")) return { rows: [{ count: "1" }] };
      if (text.includes("FROM public.abc_catalog_items")) return { rows: [itemRow("0654210")] };
      if (text === "COMMIT") return new Promise<never>(() => undefined) as unknown as { rows: Record<string, unknown>[] };
      return { rows: [] };
    });
    const service = serviceWith(pool, fakeStore(), ENABLED_ENV, now);
    const started = Date.now();
    await expect(service.search("org-1", { pageNumber: 1, itemsPerPage: 25 })).rejects.toBeInstanceOf(AbcStoredCatalogUnavailableError);
    // Bounded by the 300 ms remaining budget, not the pool's 8 s timeout.
    expect(Date.now() - started).toBeLessThan(5000);
    expect(client.query).toHaveBeenCalledWith("COMMIT");
    expect(client.release).toHaveBeenCalledWith(expect.any(Error));
  });

  it("discards the connection when BEGIN stalls past the remaining budget", async () => {
    // BEGIN is raced against the remaining request budget (not the
    // pool's 8 s query_timeout): after a slow connect only 300 ms of
    // budget is left and BEGIN never resolves, so the race rejects
    // after 300 ms and the client is discarded instead of holding the
    // sole catalog connection until the pool timeout. No catalog
    // statement is ever sent.
    const stamps = [1_000_000, 1_007_700, 1_008_000];
    let calls = 0;
    const now = () => stamps[calls++] ?? 1_008_000;
    const { pool, client } = fakePool((text) => {
      if (text.startsWith("BEGIN")) return new Promise<never>(() => undefined) as unknown as { rows: Record<string, unknown>[] };
      return { rows: [] };
    });
    const service = serviceWith(pool, fakeStore(), ENABLED_ENV, now);
    const started = Date.now();
    await expect(service.search("org-1", { pageNumber: 1, itemsPerPage: 25 })).rejects.toBeInstanceOf(AbcStoredCatalogUnavailableError);
    // Bounded by the 300 ms remaining budget, not the pool's 8 s timeout.
    expect(Date.now() - started).toBeLessThan(5000);
    expect(client.query).toHaveBeenCalledWith("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    expect(client.query).toHaveBeenCalledTimes(1);
    expect(client.release).toHaveBeenCalledWith(expect.any(Error));
  });

  it("discards the connection when ROLLBACK stalls past the remaining budget", async () => {
    // The page query fails with 100 ms of budget left and ROLLBACK never
    // resolves: without a bound on ROLLBACK the service would wait out
    // the pool's 8 s query_timeout and answer after the 8 s deadline.
    // Racing ROLLBACK against the remaining budget keeps the retryable
    // response inside the deadline and discards the unconfirmed client.
    const stamps = [1_000_000, 1_001_000, 1_002_000, 1_003_000, 1_007_900, 1_008_500];
    let calls = 0;
    const now = () => stamps[calls++] ?? 1_008_500;
    const { pool, client } = fakePool((text) => {
      if (text.startsWith("SELECT COUNT")) throw new Error("page query failed");
      if (text === "ROLLBACK") return new Promise<never>(() => undefined) as unknown as { rows: Record<string, unknown>[] };
      return { rows: [] };
    });
    const service = serviceWith(pool, fakeStore(), ENABLED_ENV, now);
    await expect(service.search("org-1", { pageNumber: 1, itemsPerPage: 25 })).rejects.toBeInstanceOf(AbcStoredCatalogUnavailableError);
    expect(client.query).toHaveBeenCalledWith("ROLLBACK");
    expect(client.release).toHaveBeenCalledWith(expect.any(Error));
  });

  it("discards the connection when ROLLBACK fails while time remains", async () => {
    // ROLLBACK rejects with ~7 s of budget left: the deadline check
    // alone would plain-release a possibly mid-transaction client back
    // to the pool. An unconfirmed rollback always discards the client,
    // even when the deadline has not expired; plain release is only
    // for a confirmed rollback.
    const now = () => 1_000_000;
    const { pool, client } = fakePool((text) => {
      if (text.startsWith("SELECT COUNT")) throw new Error("page query failed");
      if (text === "ROLLBACK") throw new Error("rollback failed");
      return { rows: [] };
    });
    const service = serviceWith(pool, fakeStore(), ENABLED_ENV, now);
    await expect(service.search("org-1", { pageNumber: 1, itemsPerPage: 25 })).rejects.toBeInstanceOf(AbcStoredCatalogUnavailableError);
    expect(client.query).toHaveBeenCalledWith("ROLLBACK");
    expect(client.release).toHaveBeenCalledWith(expect.any(Error));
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
        normalizedUnit: "BD",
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

  it("prefers the observed sale price over the regular price when no effective price exists", async () => {
    // Same precedence as the Costbook resolver
    // (app/modules/costbook/pricing.ts): effectivePrice ?? salePrice ??
    // regularPrice. A sale of 80 against a regular 100 must surface 80,
    // not 100.
    const { pool } = fakePool(countHandler(1));
    const store = fakeStore({
      findProductsBySku: jest.fn(async () => [{ id: "product-1", sku: "0654210", purchaseUnit: "BD" }]),
      findLatestObservations: jest.fn(async () => [{
        supplierProductId: "product-1",
        priceStatus: "priced",
        regularPrice: 100,
        salePrice: 80,
        rebatePrice: null,
        effectivePrice: null,
        normalizedUnitPrice: 100,
        normalizedUnit: "BD",
        purchaseUnit: "BD",
        observedAt: new Date("2026-12-01T00:00:00.000Z"),
        sourceUrl: null,
        sourceFile: "abc-47802.csv",
        currency: "USD",
        sourceConfidence: "high",
      }]),
    });
    const service = serviceWith(pool, store);
    const enriched = await service.enrichItems("org-1", ["supplier-1"], items());
    expect(enriched.items[0].priceStatus).toBe("priced");
    expect(enriched.items[0].pricing?.price).toBe(80);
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
    // Both duplicate candidates carry priced observations: if the
    // service regressed to picking either duplicate, the item would
    // price from that candidate — so the fixture must prove the item
    // stays unpriced AND that neither candidate ID reaches the
    // observation lookup at all.
    const pricedObservationFor = (supplierProductId: string) => ({
      supplierProductId,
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
    });
    const store = fakeStore({
      findProductsBySku: jest.fn(async () => [
        { id: "product-1", sku: "0654210", purchaseUnit: "BD" },
        { id: "product-2", sku: "0654210", purchaseUnit: "BD" },
      ]),
      findLatestObservations: jest.fn(async () => [
        pricedObservationFor("product-1"),
        pricedObservationFor("product-2"),
      ]),
    });
    const service = serviceWith(pool, store);
    const enriched = await service.enrichItems("org-1", ["supplier-1"], items());
    expect(enriched.items[0].priceStatus).toBe("unpriced");
    expect(enriched.items[0].pricing).toBeNull();
    expect(store.findLatestObservations).not.toHaveBeenCalled();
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
        normalizedUnit: null,
        purchaseUnit: "BD",
        observedAt: new Date("2026-12-05T00:00:00.000Z"),
        sourceUrl: null,
        sourceFile: "abc-47802.csv",
        currency: "USD",
        sourceConfidence: "high",
      }, {
        // Older priced observation for the same product: the latest row
        // wins, so code that skips the unavailable latest row and falls
        // back to this older price must fail this test (#1331 nitpick).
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
        normalizedUnit: "EA",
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

  it("labels a normalized-unit fallback with its normalized unit, not the purchase unit", async () => {
    const { pool } = fakePool(countHandler(0));
    const store = fakeStore({
      findProductsBySku: jest.fn(async () => [{ id: "product-1", sku: "0654210", purchaseUnit: "BOX" }]),
      findLatestObservations: jest.fn(async () => [{
        supplierProductId: "product-1",
        priceStatus: "priced",
        regularPrice: null,
        salePrice: null,
        rebatePrice: null,
        effectivePrice: null,
        normalizedUnitPrice: 3,
        normalizedUnit: "EA",
        purchaseUnit: "BOX",
        observedAt: new Date("2026-12-05T00:00:00.000Z"),
        sourceUrl: null,
        sourceFile: "abc-47802.csv",
        currency: "USD",
        sourceConfidence: "high",
      }]),
    });
    const service = serviceWith(pool, store);
    const enriched = await service.enrichItems("org-1", ["supplier-1"], items());
    expect(enriched.items[0].priceStatus).toBe("priced");
    expect(enriched.items[0].pricing).toEqual({
      price: 3,
      currency: "USD",
      purchaseUnit: "EA",
      observedAt: "2026-12-05T00:00:00.000Z",
      source: "abc-47802.csv",
      sourceConfidence: "high",
    });
  });

  it("returns the price without a unit label when a normalized fallback carries no normalized unit", async () => {
    const { pool } = fakePool(countHandler(0));
    const store = fakeStore({
      findProductsBySku: jest.fn(async () => [{ id: "product-1", sku: "0654210", purchaseUnit: "BOX" }]),
      findLatestObservations: jest.fn(async () => [{
        supplierProductId: "product-1",
        priceStatus: "priced",
        regularPrice: null,
        salePrice: null,
        rebatePrice: null,
        effectivePrice: null,
        normalizedUnitPrice: 3,
        normalizedUnit: null,
        purchaseUnit: "BOX",
        observedAt: new Date("2026-12-05T00:00:00.000Z"),
        sourceUrl: null,
        sourceFile: "abc-47802.csv",
        currency: "USD",
        sourceConfidence: "high",
      }]),
    });
    const service = serviceWith(pool, store);
    const enriched = await service.enrichItems("org-1", ["supplier-1"], items());
    expect(enriched.items[0].priceStatus).toBe("priced");
    expect(enriched.items[0].pricing?.price).toBe(3);
    expect(enriched.items[0].pricing?.purchaseUnit).toBeNull();
  });

  it("prices every product's latest observation even when one product has many rows", async () => {
    const { pool } = fakePool(countHandler(0));
    const secondItem = { ...items()[0], itemNumber: "100012", name: "Test Shingle 100012" };
    const observation = (id: string, day: string, price: number) => ({
      supplierProductId: id,
      priceStatus: "priced",
      regularPrice: price,
      salePrice: null,
      rebatePrice: null,
      effectivePrice: price,
      normalizedUnitPrice: price,
      normalizedUnit: "BD",
      purchaseUnit: "BD",
      observedAt: new Date(day),
      sourceUrl: null,
      sourceFile: "abc-47802.csv",
      currency: "USD",
      sourceConfidence: "high",
    });
    const store = fakeStore({
      findProductsBySku: jest.fn(async () => [
        { id: "product-1", sku: "0654210", purchaseUnit: "BD" },
        { id: "product-2", sku: "100012", purchaseUnit: "BD" },
      ]),
      // The real store returns one latest row per product, latest first;
      // the fake returns product-1's history latest-first with distinct
      // prices, so the join must take the newest row, not a stale one.
      findLatestObservations: jest.fn(async () => [
        observation("product-1", "2026-11-03T00:00:00.000Z", 12),
        observation("product-1", "2026-11-02T00:00:00.000Z", 11),
        observation("product-1", "2026-11-01T00:00:00.000Z", 10),
        observation("product-2", "2026-12-05T00:00:00.000Z", 55.5),
      ]),
    });
    const service = serviceWith(pool, store);
    const enriched = await service.enrichItems("org-1", ["supplier-1"], [items()[0], secondItem]);
    expect(enriched.items[0].priceStatus).toBe("priced");
    expect(enriched.items[0].pricing?.price).toBe(12);
    expect(enriched.items[0].pricing?.observedAt).toBe("2026-11-03T00:00:00.000Z");
    expect(enriched.items[1].priceStatus).toBe("priced");
    expect(enriched.items[1].pricing?.price).toBe(55.5);
    expect(enriched.items[1].pricing?.observedAt).toBe("2026-12-05T00:00:00.000Z");
  });

  it("isolates prices between orgs for the same item at the enrichment seam", async () => {
    const { pool } = fakePool(countHandler(0));
    const observationFor = (org: string, price: number) => ({
      supplierProductId: "product-" + org,
      priceStatus: "priced",
      regularPrice: price,
      salePrice: null,
      rebatePrice: null,
      effectivePrice: price,
      normalizedUnitPrice: price,
      normalizedUnit: "BD",
      purchaseUnit: "BD",
      observedAt: new Date("2026-12-05T00:00:00.000Z"),
      sourceUrl: null,
      sourceFile: org + ".csv",
      currency: "USD",
      sourceConfidence: "high",
    });
    // The fake store models the real Prisma store: org-scoped queries
    // return rows only for the requesting org.
    const storeFor = (org: string, price: number) => fakeStore({
      findProductsBySku: jest.fn(async (orgId: string) =>
        orgId === org ? [{ id: "product-" + org, sku: "0654210", purchaseUnit: "BD" }] : []),
      findLatestObservations: jest.fn(async (orgId: string) =>
        orgId === org ? [observationFor(org, price)] : []),
    });
    const service = serviceWith(pool, storeFor("org-1", 44.85));
    const orgOne = await service.enrichItems("org-1", ["supplier-1"], items());
    expect(orgOne.items[0].priceStatus).toBe("priced");
    expect(orgOne.items[0].pricing?.price).toBe(44.85);
    expect(orgOne.items[0].pricing?.source).toBe("org-1.csv");
    // The same service, asked for another org, must not reuse org-1's
    // mapping: the org-scoped store returns nothing for org-2.
    const orgTwo = await service.enrichItems("org-2", ["supplier-2"], items());
    expect(orgTwo.items[0].priceStatus).toBe("unpriced");
    expect(orgTwo.items[0].pricing).toBeNull();
    const serviceTwo = serviceWith(pool, storeFor("org-2", 99));
    const orgTwoPriced = await serviceTwo.enrichItems("org-2", ["supplier-2"], items());
    expect(orgTwoPriced.items[0].pricing?.price).toBe(99);
    expect(orgTwoPriced.items[0].pricing?.source).toBe("org-2.csv");
  });

  it("returns reference items labelled pricing-unavailable when enrichment fails", async () => {
    const { pool } = fakePool(countHandler(0));
    const store = fakeStore({
      findProductsBySku: jest.fn(async () => { throw new Error("supabase down"); }),
    });
    const service = serviceWith(pool, store);
    const errorSpy = jest.spyOn(console, "error").mockImplementation(() => undefined);
    const enriched = await service.enrichItems("org-1", ["supplier-1"], items());
    // Audit finding 11: the cause is logged server-side, shape unchanged.
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining("abc_stored_catalog.pricing_enrichment_failed"));
    errorSpy.mockRestore();
    expect(enriched.pricingStatus).toBe("pricing-unavailable");
    expect(enriched.items[0].priceStatus).toBe("pricing-unavailable");
    expect(enriched.items[0].pricing).toBeNull();
  });
});
