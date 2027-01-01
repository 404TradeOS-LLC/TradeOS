import type { PrismaClient } from "../generated/prisma/client";
import {
  ABC_CATALOG_DELTA_MAX_WINDOW_MS,
  ABC_CATALOG_DELTA_OVERLAP_MS,
  ABC_CATALOG_DOCUMENTED_PROVIDER_DRIFT_ITEMS,
  ABC_CATALOG_IMPORT_MIN_FREE_BYTES,
  AbcCatalogImportError,
  expectedPageItemCount,
  hierarchyPathKey,
  isDeltaPaginationConsistent,
  mapCatalogItem,
  mapHierarchyLevels,
  resolveDeltaSince,
  runDeltaCatalogImport,
  runFullCatalogImport,
  toleratedFinalPageDrift,
  type AbcCatalogImportCatalog,
  type AbcCatalogImportReport,
} from "../modules/supplier-integration/abcCatalogImport";
import { ABC_CATALOG_IMPORT_CLIENT_OPTIONS, classifyImportError, formatImportFailure, parseArgs, sanitizeReportForStdout } from "../scripts/run-abc-catalog-import";

// Unit tests for the Phase 2 importer (issue #735). The database is an
// in-memory fake implementing exactly the Prisma calls the service makes;
// the live-DB proof (same flows against real Postgres + RLS) lives in
// app/tests/abcCatalogImport.integration.ts. The fake carries throwing
// `supplierProduct` / `material` spies: the service has no access to those
// models, and any call would fail the test.

const CAPACITY_BYTES = 10 * 1024 * 1024 * 1024;
const USED_BYTES = 1024 * 1024 * 1024;

function rawItem(itemNumber: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    itemNumber,
    itemDescription: `Description for ${itemNumber}`,
    familyId: "FAM1",
    familyName: "Family",
    supplierName: "Maker",
    status: "Active",
    isDimensional: false,
    uoms: [{ name: "Bundle", code: "BD", description: "stocking" }],
    dimensions: null,
    color: null,
    finish: null,
    weights: [],
    variations: [],
    prop65Warnings: [],
    hierarchy: {
      productGroup: {
        code: "PG1", label: "Group", name: "Group Name",
        category: {
          code: "CA1", label: "Cat", name: "Cat Name",
          productType: {
            code: "PT1", label: "Type", name: "Type Name",
            materialComposition: {
              code: "MC1", label: "Mat", name: "Mat Name",
              warranty: {
                code: "WA1", label: "Warr", name: "Warr Name",
                brandLine: { code: "BL1", label: "Brand", name: "Brand Name" },
              },
            },
          },
        },
      },
    },
    ...overrides,
  };
}

function hierarchyEntry(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    productGroup: {
      code: "PGH", label: "H Group", name: "H Group Name",
      category: {
        code: "CAH", label: "H Cat", name: "H Cat Name",
        productType: {
          code: "PTH", label: "H Type", name: "H Type Name",
          materialComposition: {
            code: "MCH", label: "H Mat", name: "H Mat Name",
            warranty: {
              code: "WAH", label: "H Warr", name: "H Warr Name",
              brandLine: { code: "BLH", label: "H Brand", name: "H Brand Name" },
            },
          },
        },
      },
    },
    ...overrides,
  };
}

interface FakeDb {
  db: unknown;
  tx: Record<string, any>;
  items: Map<string, Record<string, any>>;
  hierarchy: Map<string, Record<string, any>>;
  runs: Map<string, Record<string, any>>;
  getState: () => Record<string, any> | null;
  seedState: (row: Record<string, any> | null) => void;
  calls: { supplierProduct: jest.Mock; material: jest.Mock };
  failUpsertOnce: { current: boolean };
}

function createFakeDb(opts: { usedBytes?: bigint } = {}): FakeDb {
  const items = new Map<string, Record<string, any>>();
  const hierarchy = new Map<string, Record<string, any>>();
  const runs = new Map<string, Record<string, any>>();
  let state: Record<string, any> | null = null;
  let runSeq = 0;
  const calls = { supplierProduct: jest.fn(), material: jest.fn() };
  const failUpsertOnce = { current: false };
  const tx: Record<string, any> = {
    $queryRaw: jest.fn(async () => []),
    $executeRaw: jest.fn(async () => 1),
    abcCatalogItem: {
      findMany: jest.fn(async ({ where }: any) => {
        const numbers: string[] = where?.itemNumber?.in ?? [];
        return [...items.values()]
          .filter((row) => numbers.includes(row.itemNumber))
          .map((row) => ({ itemNumber: row.itemNumber, contentHash: row.contentHash, isDisplayable: row.isDisplayable }));
      }),
      upsert: jest.fn(async ({ where, create, update }: any) => {
        if (failUpsertOnce.current) {
          failUpsertOnce.current = false;
          throw new Error("database connection lost");
        }
        const existing = items.get(where.itemNumber);
        if (existing) {
          const next = { ...existing, ...update };
          items.set(where.itemNumber, next);
          return next;
        }
        const row = { ...create };
        items.set(where.itemNumber, row);
        return row;
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const existing = items.get(where.itemNumber);
        if (!existing) throw new Error("record not found");
        const next = { ...existing, ...data };
        items.set(where.itemNumber, next);
        return next;
      }),
      count: jest.fn(async () => items.size),
    },
    abcCatalogHierarchy: {
      findUnique: jest.fn(async ({ where }: any) => hierarchy.get(where.pathKey) ?? null),
      findMany: jest.fn(async ({ where }: any) => {
        const keys: string[] = where?.pathKey?.in ?? [];
        return [...hierarchy.values()]
          .filter((row) => keys.includes(row.pathKey))
          .map((row) => ({ pathKey: row.pathKey, levels: row.levels }));
      }),
      upsert: jest.fn(async ({ where, create, update }: any) => {
        const existing = hierarchy.get(where.pathKey);
        if (existing) {
          const next = { ...existing, ...update };
          hierarchy.set(where.pathKey, next);
          return next;
        }
        const row = { ...create };
        hierarchy.set(where.pathKey, row);
        return row;
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const existing = hierarchy.get(where.pathKey);
        if (!existing) throw new Error("record not found");
        const next = { ...existing, ...data };
        hierarchy.set(where.pathKey, next);
        return next;
      }),
    },
    abcCatalogSyncRun: {
      create: jest.fn(async ({ data }: any) => {
        const row = {
          id: `run-${++runSeq}`,
          startedAt: new Date(),
          finishedAt: null,
          providerTotalItems: null,
          providerTotalPages: null,
          pagesProcessed: 0,
          itemsSeen: 0,
          itemsAdded: 0,
          itemsUpdated: 0,
          itemsDeactivated: 0,
          itemsFailed: 0,
          checkpointPage: null,
          hierarchyCheckpointPage: 0,
          hierarchyTotalItems: null,
          hierarchyTotalPages: null,
          hierarchyPathsSeen: 0,
          hierarchyAdded: 0,
          hierarchyUpdated: 0,
          hierarchySkipped: 0,
          correlationId: null,
          error: null,
          ...data,
        };
        runs.set(row.id, row);
        return row;
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const existing = runs.get(where.id);
        if (!existing) throw new Error("run not found");
        const next = { ...existing, ...data };
        runs.set(where.id, next);
        return next;
      }),
      findUnique: jest.fn(async ({ where }: any) => runs.get(where.id) ?? null),
      findFirst: jest.fn(async ({ where }: any) =>
        [...runs.values()].find((row) =>
          (!where.kind || row.kind === where.kind) &&
          (!where.status || row.status === where.status)) ?? null,
      ),
    },
    abcCatalogSyncState: {
      upsert: jest.fn(async ({ create, update }: any) => {
        state = state ? { ...state, ...update } : { ...create };
        return state;
      }),
      findUnique: jest.fn(async () => state),
    },
  };
  const db: Record<string, any> = {
    $queryRaw: jest.fn(async () => [{ size: opts.usedBytes ?? BigInt(USED_BYTES) }]),
    $transaction: jest.fn(async (fn: (t: unknown) => Promise<unknown>) => fn(tx)),
    supplierProduct: {
      create: (...args: unknown[]) => calls.supplierProduct(...args),
      update: (...args: unknown[]) => calls.supplierProduct(...args),
      upsert: (...args: unknown[]) => calls.supplierProduct(...args),
    },
    material: {
      create: (...args: unknown[]) => calls.material(...args),
      update: (...args: unknown[]) => calls.material(...args),
      upsert: (...args: unknown[]) => calls.material(...args),
    },
  };
  return {
    db, tx, items, hierarchy, runs,
    getState: () => state,
    seedState: (row) => { state = row; },
    calls, failUpsertOnce,
  };
}

function fakeCatalog(
  pages: Array<{ items: Record<string, unknown>[]; totalItems: number; totalPages: number }>,
  hierarchyPages: Array<{ entries: unknown[]; totalItems: number; totalPages: number }> = [
    { entries: [hierarchyEntry()], totalItems: 1, totalPages: 1 },
  ],
): AbcCatalogImportCatalog {
  return {
    listRaw: jest.fn(async ({ pageNumber }: { pageNumber: number }) => {
      const page = pages[pageNumber - 1];
      if (!page) throw new Error("unexpected page " + pageNumber);
      return {
        items: page.items,
        pagination: { itemsPerPage: 1000, pageNumber, totalPages: page.totalPages, totalItems: page.totalItems },
        source: "ABC Supply",
        environment: "sandbox",
        pricing: "not-requested",
        persisted: false,
      };
    }) as unknown as AbcCatalogImportCatalog["listRaw"],
    listHierarchyRaw: jest.fn(async (pageNumber: number) => {
      const page = hierarchyPages[pageNumber - 1];
      if (!page) throw new Error("unexpected hierarchy page " + pageNumber);
      return {
        hierarchies: page.entries,
        pagination: { itemsPerPage: 50, pageNumber, totalPages: page.totalPages, totalItems: page.totalItems },
        source: "ABC Supply",
        environment: "sandbox",
        pricing: "not-requested",
        persisted: false,
      };
    }) as unknown as AbcCatalogImportCatalog["listHierarchyRaw"],
  };
}

/** Collect every object key at any depth (values never inspected). */
function collectKeys(value: unknown, depth = 0, out: string[] = []): string[] {
  if (depth > 10 || value === null || typeof value !== "object") return out;
  if (Array.isArray(value)) {
    for (const entry of value) collectKeys(entry, depth + 1, out);
    return out;
  }
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    out.push(key);
    collectKeys(entry, depth + 1, out);
  }
  return out;
}

const baseOptions = {
  dbCapacityBytes: CAPACITY_BYTES,
  now: () => new Date("2026-11-27T00:00:00.000Z"),
  log: () => undefined,
};

async function runImport(
  fake: FakeDb,
  catalog: AbcCatalogImportCatalog,
  options: Record<string, unknown> = {},
): Promise<AbcCatalogImportReport> {
  return runFullCatalogImport(fake.db as unknown as PrismaClient, catalog, {
    ...baseOptions,
    ...options,
  });
}

// Delta fixtures (issue #735 acceptance item 5): a daily delta whose
// watermark is one day old, so `since` is watermark minus the 1 h overlap.
const DELTA_NOW = new Date("2026-12-24T12:00:00.000Z");
const DELTA_WATERMARK = new Date("2026-12-23T12:00:00.000Z");
const DELTA_SINCE = "2026-12-23T11:00:00.000Z";

function seedDeltaBaseline(fake: FakeDb, overrides: Record<string, unknown> = {}): void {
  fake.seedState({
    id: "abc-catalog",
    lastFullSyncAt: new Date("2026-12-14T00:00:00.000Z"),
    lastDeltaAt: DELTA_WATERMARK,
    lastSeenTotalItems: 262865,
    lastSeenTotalPages: 263,
    lastSuccessfulRunId: null,
    ...overrides,
  });
}

async function runDelta(
  fake: FakeDb,
  catalog: AbcCatalogImportCatalog,
  options: Record<string, unknown> = {},
): Promise<AbcCatalogImportReport> {
  return runDeltaCatalogImport(fake.db as unknown as PrismaClient, catalog, {
    dbCapacityBytes: CAPACITY_BYTES,
    now: () => DELTA_NOW,
    log: () => undefined,
    ...options,
  });
}

describe("abc catalog import mapping (issue #735, Phase 2)", () => {
  it("maps exactly the stored fields and hashes them deterministically", () => {
    const mapped = mapCatalogItem(rawItem("ABC-001") as never);
    expect(mapped.itemNumber).toBe("ABC-001");
    expect(mapped.description).toBe("Description for ABC-001");
    expect(mapped.manufacturer).toBe("Maker");
    expect(mapped.isDisplayable).toBe(true);
    expect(mapped.contentHash).toMatch(/^[0-9a-f]{64}$/);
    expect(mapCatalogItem(rawItem("ABC-001") as never).contentHash).toBe(mapped.contentHash);
    expect(mapCatalogItem(rawItem("ABC-001", { itemDescription: "Changed" }) as never).contentHash)
      .not.toBe(mapped.contentHash);
    // No price anywhere in the mapped row: keys only, never values.
    expect(collectKeys(mapped).some((key) => /price/i.test(key))).toBe(false);
  });

  it("stores Inactive items as not displayable and other statuses too", () => {
    expect(mapCatalogItem(rawItem("ABC-002", { status: "Inactive" }) as never).isDisplayable).toBe(false);
    expect(mapCatalogItem(rawItem("ABC-003", { status: "Discontinued" }) as never).isDisplayable).toBe(false);
    expect(mapCatalogItem(rawItem("ABC-004", { status: "active" }) as never).isDisplayable).toBe(true);
  });

  it("preserves empty hierarchy level nodes instead of failing", () => {
    const hierarchy = {
      productGroup: {
        code: "PG1", label: "Group",
        category: { code: "CA1", label: "Cat", productType: { code: "", label: "", materialComposition: { code: "MC1", label: "Mat" } } },
      },
    };
    const levels = mapHierarchyLevels(hierarchy);
    expect(levels).toHaveLength(4);
    expect(levels?.[2]).toEqual({ level: "productType", code: "", label: "", name: null });
    expect(hierarchyPathKey(levels ?? [])).toBe("PG1/CA1//MC1//");
    expect(mapHierarchyLevels(null)).toBeNull();
    expect(mapHierarchyLevels("not-an-object")).toBeNull();
    expect(mapHierarchyLevels({})).toBeNull();
  });

  it("refuses any price-like key in the stored payload", () => {
    expect(() =>
      mapCatalogItem(rawItem("ABC-005", { uoms: [{ code: "BD", unitPrice: 12.5 }] }) as never),
    ).toThrow(AbcCatalogImportError);
  });

  it("refuses a price-like key nested deeper than any fixed scan depth", () => {
    // Eleven nested `meta` objects put `unitPrice` past the depth a
    // capped scan would reach; the scan must cover the whole value.
    let deep: Record<string, unknown> = { unitPrice: 1 };
    for (let i = 0; i < 11; i++) deep = { meta: deep };
    expect(() =>
      mapCatalogItem(rawItem("ABC-006", { uoms: [deep] }) as never),
    ).toThrow(AbcCatalogImportError);
  });
});

describe("abc catalog full import (issue #735, Phase 2)", () => {
  it("imports two pages, seeds hierarchy, and reports a succeeded run", async () => {
    const fake = createFakeDb();
    const catalog = fakeCatalog([
      { items: [rawItem("ABC-101"), rawItem("ABC-102", { status: "Inactive" })], totalItems: 3, totalPages: 2 },
      { items: [rawItem("ABC-103")], totalItems: 3, totalPages: 2 },
    ]);
    const report = await runImport(fake, catalog);

    expect(report.status).toBe("succeeded");
    expect(report.providerTotalItems).toBe(3);
    expect(report.itemsSeen).toBe(3);
    expect(report.itemsAdded).toBe(3);
    expect(report.itemsUpdated).toBe(0);
    expect(report.itemsDeactivated).toBe(1);
    expect(report.checkpointPage).toBe(2);
    expect(report.hierarchyPathsSeen).toBeGreaterThanOrEqual(1);
    expect(fake.items.size).toBe(3);
    expect(fake.items.get("ABC-102")?.isDisplayable).toBe(false);
    expect(fake.items.get("ABC-101")?.isDisplayable).toBe(true);
    const run = fake.runs.get(report.runId ?? "");
    expect(run?.status).toBe("succeeded");
    expect(run?.checkpointPage).toBe(2);
    expect(fake.getState()?.lastSuccessfulRunId).toBe(report.runId);
    expect(fake.getState()?.lastSeenTotalItems).toBe(3);
    // No tenant-model writes, ever.
    expect(fake.calls.supplierProduct).not.toHaveBeenCalled();
    expect(fake.calls.material).not.toHaveBeenCalled();
    // No price keys stored in any row.
    for (const row of fake.items.values()) {
      expect(collectKeys(row).some((key) => /price/i.test(key))).toBe(false);
    }
  });

  it("produces 0 adds / 0 updates on a second identical run", async () => {
    const fake = createFakeDb();
    const pages = [
      { items: [rawItem("ABC-201"), rawItem("ABC-202")], totalItems: 2, totalPages: 1 },
    ];
    const first = await runImport(fake, fakeCatalog(pages));
    expect(first.itemsAdded).toBe(2);
    const second = await runImport(fake, fakeCatalog(pages));
    expect(second.status).toBe("succeeded");
    expect(second.itemsSeen).toBe(2);
    expect(second.itemsAdded).toBe(0);
    expect(second.itemsUpdated).toBe(0);
    expect(second.itemsDeactivated).toBe(0);
    expect(second.hierarchyAdded).toBe(0);
    expect(second.hierarchyUpdated).toBe(0);
  });

  it("counts a changed item as one update and a reactivation correctly", async () => {
    const fake = createFakeDb();
    const firstPages = [{ items: [rawItem("ABC-301", { status: "Inactive" })], totalItems: 1, totalPages: 1 }];
    await runImport(fake, fakeCatalog(firstPages));
    expect(fake.items.get("ABC-301")?.isDisplayable).toBe(false);
    const changedPages = [{ items: [rawItem("ABC-301", { status: "Active", itemDescription: "New description" })], totalItems: 1, totalPages: 1 }];
    const second = await runImport(fake, fakeCatalog(changedPages));
    expect(second.itemsUpdated).toBe(1);
    expect(second.itemsAdded).toBe(0);
    expect(second.itemsDeactivated).toBe(0);
    expect(fake.items.get("ABC-301")?.isDisplayable).toBe(true);
    expect(fake.items.get("ABC-301")?.description).toBe("New description");
  });

  it("resumes a bounded partial run from its checkpoint without duplicates", async () => {
    const fake = createFakeDb();
    const pages = [
      { items: [rawItem("ABC-401")], totalItems: 3, totalPages: 3 },
      { items: [rawItem("ABC-402")], totalItems: 3, totalPages: 3 },
      { items: [rawItem("ABC-403")], totalItems: 3, totalPages: 3 },
    ];
    const bounded = await runImport(fake, fakeCatalog(pages), { maxPages: 1 });
    expect(bounded.status).toBe("partial");
    expect(bounded.checkpointPage).toBe(1);
    expect(bounded.itemsSeen).toBe(1);
    expect(bounded.error).toMatch(/catalog_import_bounded_stop/);
    const resumed = await runImport(fake, fakeCatalog(pages), { resumeRunId: bounded.runId ?? "" });
    expect(resumed.status).toBe("succeeded");
    expect(resumed.runId).toBe(bounded.runId);
    // Counts are cumulative for the run: 1 page from the bounded attempt
    // plus 2 pages from the resume.
    expect(resumed.itemsSeen).toBe(3);
    expect(resumed.itemsAdded).toBe(3);
    expect(resumed.pagesProcessed).toBe(3);
    expect(fake.items.size).toBe(3);
    expect(fake.runs.get(bounded.runId ?? "")?.checkpointPage).toBe(3);
  });

  it("skips the hierarchy re-seed when resuming past a committed item checkpoint", async () => {
    const fake = createFakeDb();
    const pages = [
      { items: [rawItem("ABC-411")], totalItems: 3, totalPages: 3 },
      { items: [rawItem("ABC-412")], totalItems: 3, totalPages: 3 },
      { items: [rawItem("ABC-413")], totalItems: 3, totalPages: 3 },
    ];
    // The seed runs before item page 1, so committing item pages 1-2
    // proves the hierarchy seed already completed in this attempt.
    const bounded = await runImport(fake, fakeCatalog(pages), { maxPages: 2 });
    expect(bounded.status).toBe("partial");
    expect(bounded.checkpointPage).toBe(2);
    // Regression (run 49243603358): the resume re-seeded hierarchy from
    // page 1, died on hierarchy page 143/183, and never reached the
    // remaining item pages past checkpoint 219. A resume past a
    // committed checkpoint must not touch the hierarchy endpoint at
    // all — even one that would stall or fail — and must start at
    // checkpoint + 1.
    const resumeCatalog = fakeCatalog(pages);
    (resumeCatalog.listHierarchyRaw as jest.Mock).mockRejectedValue(
      new Error("hierarchy endpoint stalled"),
    );
    const lines: string[] = [];
    const resumed = await runImport(fake, resumeCatalog, {
      resumeRunId: bounded.runId ?? "",
      log: (line: string) => {
        lines.push(line);
      },
    });
    expect(resumed.status).toBe("succeeded");
    expect(resumeCatalog.listHierarchyRaw).not.toHaveBeenCalled();
    expect(resumeCatalog.listRaw).toHaveBeenCalledTimes(1);
    expect(resumeCatalog.listRaw).toHaveBeenCalledWith(
      expect.objectContaining({ pageNumber: 3 }),
    );
    // Hierarchy counts are cumulative on the run row now: the first
    // attempt's seeded path carries into the resumed report.
    expect(resumed.hierarchyPathsSeen).toBe(1);
    expect(resumed.hierarchyCheckpointPage).toBe(1);
    expect(resumed.itemsSeen).toBe(3);
    expect(resumed.checkpointPage).toBe(3);
    expect(fake.items.size).toBe(3);
    expect(lines.some((line) =>
      line.includes("resume checkpoint 2") &&
      line.includes("skipping re-seed") &&
      line.includes("starting at item page 3"))).toBe(true);
  });

  it("resumes a mid-seed stall from the hierarchy checkpoint, not page 1", async () => {
    const fake = createFakeDb();
    const pages = [{ items: [rawItem("ABC-421")], totalItems: 1, totalPages: 1 }];
    // First attempt dies in the hierarchy seed (page 2 of 2 stalls), so no
    // item page commits — but seed page 1 committed and checkpointed.
    // Regression (run 49282504286, hierarchy page 161/183): without a seed
    // checkpoint every retry re-seeded from page 1 into the same provider
    // degradation zone. The resume must fetch seed page 2 only.
    const stalling = fakeCatalog(pages, [
      { entries: [hierarchyEntry()], totalItems: 2, totalPages: 2 },
    ]);
    await expect(runImport(fake, stalling)).rejects.toMatchObject({
      code: "catalog_import_failed",
    });
    const failed = [...fake.runs.values()].find((row) => row.status === "failed");
    expect(failed?.checkpointPage ?? 0).toBe(0);
    expect(failed?.hierarchyCheckpointPage).toBe(1);
    expect(failed?.hierarchyTotalItems).toBe(2);
    expect(failed?.hierarchyTotalPages).toBe(2);
    const resumeCatalog = fakeCatalog(pages, [
      { entries: [hierarchyEntry()], totalItems: 2, totalPages: 2 },
      {
        entries: [hierarchyEntry({ productGroup: { code: "PG2", label: "Group 2" } })],
        totalItems: 2,
        totalPages: 2,
      },
    ]);
    const resumed = await runImport(fake, resumeCatalog, {
      resumeRunId: failed?.id ?? "",
    });
    expect(resumed.status).toBe("succeeded");
    expect(resumeCatalog.listHierarchyRaw).toHaveBeenCalledTimes(1);
    expect(resumeCatalog.listHierarchyRaw).toHaveBeenCalledWith(2, 50);
    // Cumulative across attempts: page 1's path plus page 2's.
    expect(resumed.hierarchyPathsSeen).toBe(2);
    expect(resumed.hierarchyCheckpointPage).toBe(2);
    expect(resumed.itemsSeen).toBe(1);
    expect(fake.items.size).toBe(1);
    expect(fake.runs.get(failed?.id ?? "")?.hierarchyCheckpointPage).toBe(2);
  });

  it("does not double-count hierarchy counters when a seed page transaction fails", async () => {
    const fake = createFakeDb();
    const pages = [{ items: [rawItem("ABC-424")], totalItems: 1, totalPages: 1 }];
    const hierarchyPages = [
      { entries: [hierarchyEntry()], totalItems: 2, totalPages: 2 },
      {
        entries: [hierarchyEntry({ productGroup: { code: "PG2", label: "Group 2" } })],
        totalItems: 2,
        totalPages: 2,
      },
    ];
    // Seed page 1 commits; the page-2 transaction dies on its hierarchy
    // read. The failed page's counters must not persist beside page 1's
    // checkpoint, or the resume restores them and counts page 2 twice.
    const originalFindMany = fake.tx.abcCatalogHierarchy.findMany;
    let hierarchyReads = 0;
    fake.tx.abcCatalogHierarchy.findMany = jest.fn(async (args: any) => {
      hierarchyReads += 1;
      if (hierarchyReads === 2) throw new Error("database connection lost");
      return originalFindMany(args);
    });
    await expect(runImport(fake, fakeCatalog(pages, hierarchyPages))).rejects.toMatchObject({
      code: "catalog_import_failed",
    });
    const failed = [...fake.runs.values()].find((row) => row.status === "failed");
    expect(failed?.hierarchyCheckpointPage).toBe(1);
    expect(failed?.hierarchyPathsSeen).toBe(1);
    expect(failed?.hierarchyAdded).toBe(1);
    expect(failed?.hierarchyUpdated).toBe(0);
    expect(failed?.hierarchySkipped).toBe(0);
    const resumed = await runImport(fake, fakeCatalog(pages, hierarchyPages), {
      resumeRunId: failed?.id ?? "",
    });
    expect(resumed.status).toBe("succeeded");
    expect(resumed.hierarchyCheckpointPage).toBe(2);
    // Two seed pages, one path each — counted once, not three times.
    // hierarchyAdded also carries the item page's own payload path.
    expect(resumed.hierarchyPathsSeen).toBe(2);
    expect(resumed.hierarchyAdded).toBe(3);
    expect(fake.runs.get(failed?.id ?? "")?.hierarchyPathsSeen).toBe(2);
  });

  it("fails closed on hierarchy drift against the pinned seed totals", async () => {
    const fake = createFakeDb();
    const pages = [{ items: [rawItem("ABC-422")], totalItems: 1, totalPages: 1 }];
    const stalling = fakeCatalog(pages, [
      { entries: [hierarchyEntry()], totalItems: 2, totalPages: 2 },
    ]);
    await expect(runImport(fake, stalling)).rejects.toMatchObject({
      code: "catalog_import_failed",
    });
    const failed = [...fake.runs.values()].find((row) => row.status === "failed");
    // Provider hierarchy grew between attempts: the resume must refuse
    // rather than stitch two different seed listings together, and the
    // hierarchy checkpoint stays where the first attempt left it.
    const drifted = fakeCatalog(pages, [
      { entries: [hierarchyEntry()], totalItems: 3, totalPages: 3 },
      { entries: [hierarchyEntry()], totalItems: 3, totalPages: 3 },
    ]);
    await expect(
      runImport(fake, drifted, { resumeRunId: failed?.id ?? "" }),
    ).rejects.toMatchObject({ code: "catalog_import_hierarchy_drift" });
    const row = fake.runs.get(failed?.id ?? "");
    expect(row?.hierarchyCheckpointPage).toBe(1);
    expect(row?.hierarchyTotalPages).toBe(2);
    expect(drifted.listRaw).not.toHaveBeenCalled();
    expect(fake.items.size).toBe(0);
  });

  it("skips the seed when the hierarchy checkpoint covers every seed page", async () => {
    const fake = createFakeDb();
    const pages = [{ items: [rawItem("ABC-423")], totalItems: 1, totalPages: 1 }];
    // Seed completes, then item page 1 stalls: item checkpoint stays 0
    // but the hierarchy checkpoint proves the seed committed.
    const stallingItems = fakeCatalog([], [
      { entries: [hierarchyEntry()], totalItems: 1, totalPages: 1 },
    ]);
    await expect(runImport(fake, stallingItems)).rejects.toMatchObject({
      code: "catalog_import_failed",
    });
    const failed = [...fake.runs.values()].find((row) => row.status === "failed");
    expect(failed?.checkpointPage ?? 0).toBe(0);
    expect(failed?.hierarchyCheckpointPage).toBe(1);
    const resumeCatalog = fakeCatalog(pages);
    (resumeCatalog.listHierarchyRaw as jest.Mock).mockRejectedValue(
      new Error("hierarchy endpoint stalled"),
    );
    const resumed = await runImport(fake, resumeCatalog, {
      resumeRunId: failed?.id ?? "",
    });
    expect(resumed.status).toBe("succeeded");
    expect(resumeCatalog.listHierarchyRaw).not.toHaveBeenCalled();
    expect(resumed.hierarchyPathsSeen).toBe(1);
    expect(resumed.itemsSeen).toBe(1);
  });

  it("refuses to start a second run while one is live, but resumes it", async () => {
    const fake = createFakeDb();
    const pages = [{ items: [rawItem("ABC-501")], totalItems: 1, totalPages: 1 }];
    const bounded = await runImport(fake, fakeCatalog(pages), { maxPages: 1 });
    // A bounded run ends partial; simulate a killed run by leaving a run
    // in `running` state with a checkpoint.
    const live = fake.runs.get(bounded.runId ?? "");
    if (live) live.status = "running";
    await expect(runImport(fake, fakeCatalog(pages))).rejects.toThrow(AbcCatalogImportError);
    await expect(runImport(fake, fakeCatalog(pages))).rejects.toMatchObject({ code: "catalog_import_already_running" });
    const resumed = await runImport(fake, fakeCatalog(pages), { resumeRunId: bounded.runId ?? "" });
    expect(resumed.status).toBe("succeeded");
  });

  it("dry-run counts without writing anything", async () => {
    const fake = createFakeDb();
    const pages = [
      { items: [rawItem("ABC-601"), rawItem("ABC-602", { status: "Inactive" })], totalItems: 2, totalPages: 1 },
    ];
    const report = await runImport(fake, fakeCatalog(pages), { dryRun: true });
    expect(report.status).toBe("succeeded");
    expect(report.dryRun).toBe(true);
    expect(report.runId).toBeNull();
    expect(report.itemsSeen).toBe(2);
    expect(report.itemsAdded).toBe(2);
    expect(report.itemsDeactivated).toBe(1);
    expect(fake.items.size).toBe(0);
    expect(fake.runs.size).toBe(0);
    expect(fake.getState()).toBeNull();
    expect(fake.calls.supplierProduct).not.toHaveBeenCalled();
  });

  it("dry-run logs per-page progress so a stall leaves a signal", async () => {
    const fake = createFakeDb();
    const pages = [
      { items: [rawItem("ABC-601"), rawItem("ABC-602", { status: "Inactive" })], totalItems: 2, totalPages: 1 },
    ];
    const lines: string[] = [];
    const report = await runImport(fake, fakeCatalog(pages), {
      dryRun: true,
      log: (line: string) => {
        lines.push(line);
      },
    });
    expect(report.status).toBe("succeeded");
    // Counts only — no item content, tokens, or payloads in the lines.
    expect(lines).toContain("[abc-catalog-import] hierarchy page 1/1 counted (dry run): 1 paths seen");
    expect(lines).toContain("[abc-catalog-import] page 1/1 counted (dry run): seen 2, +2/~0");
    expect(lines.some((line) => line.includes("dry run headroom ok"))).toBe(true);
  });

  it("aborts as partial on provider total drift with the checkpoint preserved", async () => {
    const fake = createFakeDb();
    const drifting = fakeCatalog([
      { items: [rawItem("ABC-701")], totalItems: 2, totalPages: 2 },
      { items: [rawItem("ABC-702")], totalItems: 3, totalPages: 2 },
    ]);
    const report = await runImport(fake, drifting);
    expect(report.status).toBe("partial");
    expect(report.checkpointPage).toBe(1);
    expect(report.itemsSeen).toBe(1);
    expect(report.error).toMatch(/catalog_import_pagination_drift/);
    expect(fake.items.size).toBe(1);
  });

  it("computes the expected page count only when the totals fit the 1000-item contract", () => {
    expect(expectedPageItemCount(1, 258494, 259)).toBe(1000);
    expect(expectedPageItemCount(259, 258494, 259)).toBe(494);
    expect(expectedPageItemCount(1, 1000, 1)).toBe(1000);
    expect(expectedPageItemCount(1, 1500, 2)).toBe(1000);
    expect(expectedPageItemCount(2, 1500, 2)).toBe(500);
    // Totals that cannot come from 1000-item pages have no baseline.
    expect(expectedPageItemCount(1, 3, 2)).toBeNull();
    expect(expectedPageItemCount(2, 3, 2)).toBeNull();
  });

  it("aborts as partial on a truncated non-final page, checkpoint preserved", async () => {
    const fake = createFakeDb();
    const fullPage = Array.from({ length: 1000 }, (_, i) => rawItem(`ABC-S${String(i).padStart(4, "0")}`));
    const shortPage = Array.from({ length: 500 }, (_, i) => rawItem(`ABC-T${String(i).padStart(4, "0")}`));
    const catalog = fakeCatalog([
      { items: fullPage, totalItems: 2500, totalPages: 3 },
      { items: shortPage, totalItems: 2500, totalPages: 3 },
      { items: shortPage, totalItems: 2500, totalPages: 3 },
    ]);
    const report = await runImport(fake, catalog);
    expect(report.status).toBe("partial");
    expect(report.error).toMatch(/catalog_import_short_page/);
    expect(report.checkpointPage).toBe(1);
    expect(report.itemsSeen).toBe(1000);
    expect(fake.items.size).toBe(1000);
  });

  it("aborts as partial when the only page is short of the stated total", async () => {
    const fake = createFakeDb();
    const catalog = fakeCatalog([
      { items: [rawItem("ABC-S001")], totalItems: 1000, totalPages: 1 },
    ]);
    const report = await runImport(fake, catalog);
    expect(report.status).toBe("partial");
    expect(report.error).toMatch(/catalog_import_short_page/);
    expect(report.checkpointPage).toBe(0);
    expect(report.itemsSeen).toBe(0);
    expect(fake.items.size).toBe(0);
  });

  it("accepts a short final page that matches the stated total", async () => {
    const fake = createFakeDb();
    const fullPage = Array.from({ length: 1000 }, (_, i) => rawItem(`ABC-U${String(i).padStart(4, "0")}`));
    const finalPage = Array.from({ length: 500 }, (_, i) => rawItem(`ABC-V${String(i).padStart(4, "0")}`));
    const catalog = fakeCatalog([
      { items: fullPage, totalItems: 1500, totalPages: 2 },
      { items: finalPage, totalItems: 1500, totalPages: 2 },
    ]);
    const report = await runImport(fake, catalog);
    expect(report.status).toBe("succeeded");
    expect(report.itemsSeen).toBe(1500);
    expect(report.providerDriftItems).toBe(0);
    expect(report.checkpointPage).toBe(2);
  });

  it("tolerates only a final-page shortfall within the documented drift", () => {
    expect(ABC_CATALOG_DOCUMENTED_PROVIDER_DRIFT_ITEMS).toBe(3);
    expect(toleratedFinalPageDrift(1, 1, 1000, 1000)).toBe(0);
    expect(toleratedFinalPageDrift(259, 259, 494, 491)).toBe(3);
    expect(toleratedFinalPageDrift(259, 259, 494, 490)).toBeNull();
    expect(toleratedFinalPageDrift(2, 3, 1000, 999)).toBeNull();
    expect(toleratedFinalPageDrift(1, 1, 1000, 1001)).toBeNull();
  });

  it("succeeds when the final page is short by exactly the documented drift", async () => {
    const fake = createFakeDb();
    const page1 = Array.from({ length: 1000 }, (_, i) => rawItem(`ABC-X${String(i).padStart(4, "0")}`));
    const page2 = Array.from({ length: 1000 }, (_, i) => rawItem(`ABC-Y${String(i).padStart(4, "0")}`));
    const finalPage = [rawItem("ABC-Z01"), rawItem("ABC-Z02")];
    const catalog = fakeCatalog([
      { items: page1, totalItems: 2005, totalPages: 3 },
      { items: page2, totalItems: 2005, totalPages: 3 },
      { items: finalPage, totalItems: 2005, totalPages: 3 },
    ]);
    const report = await runImport(fake, catalog);
    expect(report.status).toBe("succeeded");
    expect(report.itemsSeen).toBe(2002);
    expect(report.providerDriftItems).toBe(3);
    expect(report.checkpointPage).toBe(3);
    expect(fake.items.size).toBe(2002);
  });

  it("aborts as partial when the final page is short by more than the documented drift", async () => {
    const fake = createFakeDb();
    const page1 = Array.from({ length: 1000 }, (_, i) => rawItem(`ABC-X${String(i).padStart(4, "0")}`));
    const page2 = Array.from({ length: 1000 }, (_, i) => rawItem(`ABC-Y${String(i).padStart(4, "0")}`));
    const finalPage = [rawItem("ABC-Z01"), rawItem("ABC-Z02")];
    const catalog = fakeCatalog([
      { items: page1, totalItems: 2006, totalPages: 3 },
      { items: page2, totalItems: 2006, totalPages: 3 },
      { items: finalPage, totalItems: 2006, totalPages: 3 },
    ]);
    const report = await runImport(fake, catalog);
    expect(report.status).toBe("partial");
    expect(report.error).toMatch(/catalog_import_short_page/);
    expect(report.providerDriftItems).toBe(0);
    expect(report.checkpointPage).toBe(2);
    expect(report.itemsSeen).toBe(2000);
    expect(fake.items.size).toBe(2000);
  });

  it("aborts as partial when a non-final page is short by the drift amount", async () => {
    const fake = createFakeDb();
    const shortPage = Array.from({ length: 997 }, (_, i) => rawItem(`ABC-X${String(i).padStart(4, "0")}`));
    const catalog = fakeCatalog([
      { items: shortPage, totalItems: 2500, totalPages: 3 },
      { items: shortPage, totalItems: 2500, totalPages: 3 },
      { items: shortPage, totalItems: 2500, totalPages: 3 },
    ]);
    const report = await runImport(fake, catalog);
    expect(report.status).toBe("partial");
    expect(report.error).toMatch(/catalog_import_short_page/);
    expect(report.providerDriftItems).toBe(0);
    expect(report.checkpointPage).toBe(0);
    expect(report.itemsSeen).toBe(0);
    expect(fake.items.size).toBe(0);
  });

  it("restores the tolerated drift when resuming a run interrupted after the final page committed", async () => {
    const fake = createFakeDb();
    const page1 = Array.from({ length: 1000 }, (_, i) => rawItem(`ABC-X${String(i).padStart(4, "0")}`));
    const page2 = Array.from({ length: 1000 }, (_, i) => rawItem(`ABC-Y${String(i).padStart(4, "0")}`));
    const finalPage = [rawItem("ABC-Z01"), rawItem("ABC-Z02")];
    const catalog = fakeCatalog([
      { items: page1, totalItems: 2005, totalPages: 3 },
      { items: page2, totalItems: 2005, totalPages: 3 },
      { items: finalPage, totalItems: 2005, totalPages: 3 },
    ]);
    // Bounded write commits pages 1-2, then stops with a checkpoint.
    const bounded = await runImport(fake, catalog, { maxPages: 2 });
    expect(bounded.status).toBe("partial");
    expect(bounded.checkpointPage).toBe(2);
    // Simulate the interruption: the final page committed (checkpoint 3,
    // 2002 seen) but the success update never ran, so the run is still
    // resumable and the drift was never recorded on the report.
    const live = fake.runs.get(bounded.runId ?? "");
    expect(live).toBeDefined();
    if (live) {
      live.checkpointPage = 3;
      live.pagesProcessed = 3;
      live.itemsSeen = 2002;
      live.itemsAdded = 2002;
    }
    const resumed = await runImport(fake, catalog, { resumeRunId: bounded.runId ?? "" });
    expect(resumed.status).toBe("succeeded");
    expect(resumed.itemsSeen).toBe(2002);
    expect(resumed.providerDriftItems).toBe(3);
    expect(resumed.checkpointPage).toBe(3);
  });

  it("dry-run tolerates a final page short by the documented drift", async () => {
    const fake = createFakeDb();
    const page1 = Array.from({ length: 1000 }, (_, i) => rawItem(`ABC-X${String(i).padStart(4, "0")}`));
    const page2 = Array.from({ length: 1000 }, (_, i) => rawItem(`ABC-Y${String(i).padStart(4, "0")}`));
    const finalPage = [rawItem("ABC-Z01"), rawItem("ABC-Z02")];
    const catalog = fakeCatalog([
      { items: page1, totalItems: 2005, totalPages: 3 },
      { items: page2, totalItems: 2005, totalPages: 3 },
      { items: finalPage, totalItems: 2005, totalPages: 3 },
    ]);
    const report = await runImport(fake, catalog, { dryRun: true });
    expect(report.status).toBe("succeeded");
    expect(report.itemsSeen).toBe(2002);
    expect(report.providerDriftItems).toBe(3);
    expect(fake.items.size).toBe(0);
  });

  it("dry-run aborts as partial when the final page is short beyond the drift", async () => {
    const fake = createFakeDb();
    const page1 = Array.from({ length: 1000 }, (_, i) => rawItem(`ABC-X${String(i).padStart(4, "0")}`));
    const page2 = Array.from({ length: 1000 }, (_, i) => rawItem(`ABC-Y${String(i).padStart(4, "0")}`));
    const finalPage = [rawItem("ABC-Z01"), rawItem("ABC-Z02")];
    const catalog = fakeCatalog([
      { items: page1, totalItems: 2006, totalPages: 3 },
      { items: page2, totalItems: 2006, totalPages: 3 },
      { items: finalPage, totalItems: 2006, totalPages: 3 },
    ]);
    const report = await runImport(fake, catalog, { dryRun: true });
    expect(report.status).toBe("partial");
    expect(report.error).toMatch(/catalog_import_short_page/);
    expect(report.providerDriftItems).toBe(0);
    expect(fake.items.size).toBe(0);
  });

  it("dry-run bounded by max-pages ends partial with a bounded stop", async () => {
    const fake = createFakeDb();
    const pages = [
      { items: [rawItem("ABC-W01")], totalItems: 2, totalPages: 2 },
      { items: [rawItem("ABC-W02")], totalItems: 2, totalPages: 2 },
    ];
    const report = await runImport(fake, fakeCatalog(pages), { dryRun: true, maxPages: 1 });
    expect(report.status).toBe("partial");
    expect(report.error).toMatch(/catalog_import_bounded_stop/);
    expect(report.itemsSeen).toBe(1);
    expect(report.runId).toBeNull();
    expect(fake.items.size).toBe(0);
    expect(fake.runs.size).toBe(0);
  });

  it("revalidates page 1 when resuming a run that failed before any page committed", async () => {
    const fake = createFakeDb();
    const empty = fakeCatalog([{ items: [], totalItems: 0, totalPages: 0 }]);
    await expect(runImport(fake, empty)).rejects.toMatchObject({
      code: "catalog_import_empty_provider_response",
    });
    const failed = [...fake.runs.values()].find((row) => row.status === "failed");
    expect(failed?.checkpointPage).toBe(0);
    expect(failed?.providerTotalItems).toBe(0);
    // Without the revalidation, the resume would restore totals 0/0, skip
    // every item page, and succeed vacuously.
    const resumed = await runImport(
      fake,
      fakeCatalog([{ items: [rawItem("ABC-X01")], totalItems: 1, totalPages: 1 }]),
      { resumeRunId: failed?.id ?? "" },
    );
    expect(resumed.status).toBe("succeeded");
    expect(resumed.runId).toBe(failed?.id);
    expect(resumed.itemsSeen).toBe(1);
    expect(resumed.providerTotalItems).toBe(1);
    expect(fake.items.size).toBe(1);
  });

  it("takes the ownership lock, budgets page transactions, and batches hierarchy reads", async () => {
    const fake = createFakeDb();
    const pages = [
      { items: [rawItem("ABC-Y01")], totalItems: 2, totalPages: 2 },
      { items: [rawItem("ABC-Y02")], totalItems: 2, totalPages: 2 },
    ];
    const report = await runImport(fake, fakeCatalog(pages));
    expect(report.status).toBe("succeeded");
    const queryRawCalls = (fake.tx.$queryRaw as jest.Mock).mock.calls;
    expect(queryRawCalls.some(([arg]: any[]) =>
      JSON.stringify(arg).includes("app.abc_catalog_ingestion"))).toBe(true);
    const executeRawCalls = (fake.tx.$executeRaw as jest.Mock).mock.calls;
    expect(executeRawCalls.some(([arg]: any[]) =>
      JSON.stringify(arg).includes("pg_advisory_xact_lock"))).toBe(true);
    const txCalls = ((fake.db as Record<string, any>).$transaction as jest.Mock).mock.calls;
    expect(txCalls.some(([, options]: any[]) => options?.timeout === 120_000)).toBe(true);
    // No per-item hierarchy read: distinct paths are read once per page.
    expect(fake.tx.abcCatalogHierarchy.findUnique).not.toHaveBeenCalled();
    expect(fake.tx.abcCatalogHierarchy.findMany).toHaveBeenCalled();
  });

  it("budgets the hierarchy-seed page transaction like the item-page transaction", async () => {
    const fake = createFakeDb();
    // The item carries no hierarchy, so the only hierarchy upserts in the
    // run come from the seed page. That page transaction must carry the
    // same 120 s budget as the item-page transaction: Prisma defaults an
    // interactive transaction to 5 s, and a slow seed page against the
    // remote database exceeds it — live run 47599876745 failed exactly
    // there ("Transaction not found", hierarchy seed page 7, 350 paths
    // seen) while the dry run, which never writes, passed.
    const pages = [
      { items: [rawItem("ABC-H01", { hierarchy: null })], totalItems: 1, totalPages: 1 },
    ];
    const txMock = (fake.db as Record<string, any>).$transaction as jest.Mock;
    const hierarchyUpsert = fake.tx.abcCatalogHierarchy.upsert as jest.Mock;
    const seedTransactions: Array<{ timeout?: number; maxWait?: number }> = [];
    txMock.mockImplementation(async (fn: any, options: any) => {
      const before = hierarchyUpsert.mock.calls.length;
      const out = await fn(fake.tx);
      if (hierarchyUpsert.mock.calls.length > before) {
        seedTransactions.push({ timeout: options?.timeout, maxWait: options?.maxWait });
      }
      return out;
    });
    const report = await runImport(fake, fakeCatalog(pages));
    expect(report.status).toBe("succeeded");
    expect(report.hierarchyPathsSeen).toBe(1);
    expect(seedTransactions).toHaveLength(1);
    expect(seedTransactions[0].timeout).toBe(120_000);
    expect(seedTransactions[0].maxWait).toBe(10_000);
  });

  it("fails closed on an empty first page and retains stored data", async () => {
    const fake = createFakeDb();
    await runImport(fake, fakeCatalog([
      { items: [rawItem("ABC-801")], totalItems: 1, totalPages: 1 },
    ]));
    expect(fake.items.size).toBe(1);
    const empty = fakeCatalog([
      { items: [], totalItems: 0, totalPages: 0 },
    ]);
    await expect(runImport(fake, empty)).rejects.toMatchObject({ code: "catalog_import_empty_provider_response" });
    expect(fake.items.size).toBe(1);
    expect(fake.items.get("ABC-801")?.description).toBe("Description for ABC-801");
    const failedRuns = [...fake.runs.values()].filter((row) => row.status === "failed");
    expect(failedRuns).toHaveLength(1);
  });

  it("captures per-item failures without aborting the sync", async () => {
    const fake = createFakeDb();
    const pages = [
      {
        items: [
          rawItem("ABC-901"),
          rawItem("ABC-902", { uoms: [{ code: "BD", listPrice: 9.99 }] }),
          rawItem("ABC-903"),
        ],
        totalItems: 3,
        totalPages: 1,
      },
    ];
    const report = await runImport(fake, fakeCatalog(pages));
    expect(report.status).toBe("succeeded");
    expect(report.itemsSeen).toBe(3);
    expect(report.itemsAdded).toBe(2);
    expect(report.itemsFailed).toBe(1);
    expect(report.error).toMatch(/failed_items: 1/);
    // The stdout report is counts only — the failing item number stays in
    // the run row's audit record, never in the report.
    expect(report.error).not.toContain("ABC-902");
    expect(fake.runs.get(report.runId ?? "")?.error).toContain("ABC-902");
    expect(fake.items.has("ABC-902")).toBe(false);
    expect(fake.items.size).toBe(2);
  });

  it("aborts the run (not the item) when a page transaction fails", async () => {
    const fake = createFakeDb();
    const pages = [
      { items: [rawItem("ABC-A01")], totalItems: 2, totalPages: 2 },
      { items: [rawItem("ABC-A02")], totalItems: 2, totalPages: 2 },
    ];
    const first = await runImport(fake, fakeCatalog(pages), { maxPages: 1 });
    expect(first.status).toBe("partial");
    fake.failUpsertOnce.current = true;
    await expect(runImport(fake, fakeCatalog(pages), { resumeRunId: first.runId ?? "" }))
      .rejects.toMatchObject({ code: "catalog_import_failed" });
    const run = fake.runs.get(first.runId ?? "");
    expect(run?.status).toBe("failed");
    expect(run?.checkpointPage).toBe(1);
    expect(fake.items.size).toBe(1);
    // Resume after the transient DB failure completes the import.
    const resumed = await runImport(fake, fakeCatalog(pages), { resumeRunId: first.runId ?? "" });
    expect(resumed.status).toBe("succeeded");
    expect(fake.items.size).toBe(2);
  });

  it("preserves the underlying cause and failure context when the hierarchy seed fails", async () => {
    const fake = createFakeDb();
    // Two hierarchy pages; the second fetch throws a plain provider error,
    // like run 46478347416 failing in the hierarchy pre-pass: the run must
    // fail with the generic code but keep the diagnosable cause.
    const catalog = fakeCatalog(
      [{ items: [rawItem("ABC-F01")], totalItems: 1, totalPages: 1 }],
      [{ entries: [hierarchyEntry()], totalItems: 2, totalPages: 2 }],
    );
    let thrown: unknown;
    try {
      await runImport(fake, catalog);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toMatchObject({ code: "catalog_import_failed" });
    expect((thrown as Error).message).toContain("unexpected hierarchy page 2");
    expect((thrown as Error).message).toContain("(phase: hierarchy seed; page 2; checkpoint 0; hierarchy checkpoint 1; hierarchy paths seen 1)");
    const failedRuns = [...fake.runs.values()].filter((row) => row.status === "failed");
    expect(failedRuns).toHaveLength(1);
    expect(failedRuns[0].error).toContain("unexpected hierarchy page 2");
    expect(failedRuns[0].error).toContain("phase: hierarchy seed; page 2");
  });

  it("records the failing item page and underlying cause when a page transaction fails", async () => {
    const fake = createFakeDb();
    const pages = [
      { items: [rawItem("ABC-G01")], totalItems: 2, totalPages: 2 },
      { items: [rawItem("ABC-G02")], totalItems: 2, totalPages: 2 },
    ];
    const first = await runImport(fake, fakeCatalog(pages), { maxPages: 1 });
    expect(first.status).toBe("partial");
    fake.failUpsertOnce.current = true;
    let thrown: unknown;
    try {
      await runImport(fake, fakeCatalog(pages), { resumeRunId: first.runId ?? "" });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toMatchObject({ code: "catalog_import_failed" });
    expect((thrown as Error).message).toContain("database connection lost");
    // Checkpoint 1 proves the seed committed in the first attempt, so the
    // resume skips the re-seed; hierarchy counts restore cumulatively.
    expect((thrown as Error).message).toContain("(phase: item pages; page 2; checkpoint 1; hierarchy checkpoint 1; hierarchy paths seen 1)");
    const run = fake.runs.get(first.runId ?? "");
    expect(run?.status).toBe("failed");
    expect(run?.error).toContain("database connection lost");
    expect(run?.error).toContain("phase: item pages; page 2");
  });

  it("skips malformed hierarchy entries and still succeeds", async () => {
    const fake = createFakeDb();
    const catalog = fakeCatalog(
      [{ items: [rawItem("ABC-B01")], totalItems: 1, totalPages: 1 }],
      [{ entries: ["not-an-object", { somethingElse: true }, hierarchyEntry()], totalItems: 3, totalPages: 1 }],
    );
    const report = await runImport(fake, catalog);
    expect(report.status).toBe("succeeded");
    expect(report.hierarchyPathsSeen).toBe(1);
    expect(report.hierarchySkipped).toBe(2);
    expect(report.hierarchyAdded).toBeGreaterThanOrEqual(1);
  });

  it("fails the headroom gate before any provider call", async () => {
    const fake = createFakeDb({ usedBytes: BigInt(CAPACITY_BYTES - 255 * 1024 * 1024) });
    const catalog = fakeCatalog([
      { items: [rawItem("ABC-C01")], totalItems: 1, totalPages: 1 },
    ]);
    await expect(runImport(fake, catalog)).rejects.toMatchObject({ code: "catalog_import_insufficient_headroom" });
    expect(catalog.listRaw).not.toHaveBeenCalled();
    expect(fake.items.size).toBe(0);
    const failedRuns = [...fake.runs.values()].filter((row) => row.status === "failed");
    expect(failedRuns).toHaveLength(1);
    expect(failedRuns[0].error).toMatch(/catalog_import_insufficient_headroom/);
  });

  it("accepts a 2 GiB database with the new default reserve and pauses before the next page", async () => {
    const MiB = 1024 * 1024;
    const capacity = 2 * 1024 * MiB;
    const fake = createFakeDb();
    const usage = (fake.db as { $queryRaw: jest.Mock }).$queryRaw;
    usage.mockResolvedValue([{ size: BigInt(capacity - 255 * MiB) }]);
    for (let check = 0; check < 3; check++) {
      usage.mockResolvedValueOnce([{ size: BigInt(capacity - 256 * MiB) }]);
    }
    const pages = [
      { items: Array.from({ length: 1000 }, (_, i) => rawItem(`ABC-CAP-${i}`)), totalItems: 1001, totalPages: 2 },
      { items: [rawItem("ABC-CAP-LAST")], totalItems: 1001, totalPages: 2 },
    ];
    const catalog = fakeCatalog(pages);
    const paused = await runImport(fake, catalog, { dbCapacityBytes: capacity });
    expect(paused).toMatchObject({
      status: "partial", checkpointPage: 1, itemsSeen: 1000, databaseFreeBytes: 255 * MiB,
    });
    expect(paused.error).toContain("catalog_import_capacity_pause");
    expect(catalog.listRaw).toHaveBeenCalledTimes(1);
    expect(fake.items.has("ABC-CAP-LAST")).toBe(false);
    expect(fake.runs.get(paused.runId!)).toMatchObject({ status: "partial", checkpointPage: 1 });
    expect(fake.getState()).toBeNull();

    usage.mockResolvedValue([{ size: BigInt(capacity - 300 * MiB) }]);
    const resumed = fakeCatalog(pages);
    expect(await runImport(fake, resumed, { dbCapacityBytes: capacity, resumeRunId: paused.runId! }))
      .toMatchObject({ status: "succeeded", checkpointPage: 2, itemsSeen: 1001 });
    expect(resumed.listRaw).toHaveBeenCalledTimes(1);
    expect(resumed.listRaw).toHaveBeenCalledWith(expect.objectContaining({ pageNumber: 2 }));
    expect(fake.items.size).toBe(1001);
  });

  it("rejects an override that would disable the reserve", async () => {
    const fake = createFakeDb();
    const catalog = fakeCatalog([]);
    await expect(runImport(fake, catalog, { dbMinFreeBytes: 0 }))
      .rejects.toMatchObject({ code: "catalog_import_invalid_headroom_reserve" });
    expect(catalog.listHierarchyRaw).not.toHaveBeenCalled();
    expect(catalog.listRaw).not.toHaveBeenCalled();
  });

  it("fails closed when no database capacity is configured", async () => {
    const fake = createFakeDb();
    const catalog = fakeCatalog([
      { items: [rawItem("ABC-D01")], totalItems: 1, totalPages: 1 },
    ]);
    const saved = process.env.ABC_CATALOG_DB_CAPACITY_BYTES;
    delete process.env.ABC_CATALOG_DB_CAPACITY_BYTES;
    try {
      await expect(runFullCatalogImport(fake.db as unknown as PrismaClient, catalog, {
        now: () => new Date("2026-11-27T00:00:00.000Z"),
        log: () => undefined,
      })).rejects.toMatchObject({ code: "catalog_import_headroom_unconfigured" });
    } finally {
      if (saved !== undefined) process.env.ABC_CATALOG_DB_CAPACITY_BYTES = saved;
    }
    expect(catalog.listRaw).not.toHaveBeenCalled();
  });

  it("rejects resuming a succeeded run", async () => {
    const fake = createFakeDb();
    const pages = [{ items: [rawItem("ABC-E01")], totalItems: 1, totalPages: 1 }];
    const done = await runImport(fake, fakeCatalog(pages));
    expect(done.status).toBe("succeeded");
    await expect(runImport(fake, fakeCatalog(pages), { resumeRunId: done.runId ?? "" }))
      .rejects.toMatchObject({ code: "catalog_import_run_already_succeeded" });
  });
});

describe("abc catalog delta import (issue #735, acceptance item 5)", () => {
  it("resolves since as watermark minus overlap and fails closed without a baseline", () => {
    const state = {
      lastFullSyncAt: null,
      lastDeltaAt: DELTA_WATERMARK,
      lastSuccessfulRunId: null,
    };
    const resolved = resolveDeltaSince(state, null, DELTA_NOW);
    expect(resolved.baselineAt).toEqual(DELTA_WATERMARK);
    expect(resolved.since.toISOString()).toBe(DELTA_SINCE);
    expect(ABC_CATALOG_DELTA_OVERLAP_MS).toBe(60 * 60 * 1000);
    expect(() => resolveDeltaSince(null, null, DELTA_NOW))
      .toThrow(/catalog_import_delta_no_baseline/);
    expect(() => resolveDeltaSince(
      { lastFullSyncAt: null, lastDeltaAt: null, lastSuccessfulRunId: null }, null, DELTA_NOW,
    )).toThrow(/full catalog import first/);
  });

  it("refuses a gap over 7 days naming the full reload, and allows exactly 7 days", () => {
    // The live shape on 2026-12-24: full import landed 2026-12-14, no
    // delta since — the provider window cannot cover the gap.
    const stale = {
      lastFullSyncAt: new Date("2026-12-14T00:00:00.000Z"),
      lastDeltaAt: null,
      lastSuccessfulRunId: null,
    };
    expect(() => resolveDeltaSince(stale, null, DELTA_NOW))
      .toThrow(/catalog_import_delta_gap_too_large.*full-reconciliation reload/);
    // Boundary: since exactly 7 days before now is still inside the window.
    const boundaryWatermark = new Date(
      DELTA_NOW.getTime() - ABC_CATALOG_DELTA_MAX_WINDOW_MS + ABC_CATALOG_DELTA_OVERLAP_MS,
    );
    const ok = resolveDeltaSince(
      { lastFullSyncAt: null, lastDeltaAt: boundaryWatermark, lastSuccessfulRunId: null },
      null,
      DELTA_NOW,
    );
    expect(DELTA_NOW.getTime() - ok.since.getTime()).toBe(ABC_CATALOG_DELTA_MAX_WINDOW_MS);
    // One millisecond older and the delta is refused.
    expect(() => resolveDeltaSince(
      {
        lastFullSyncAt: null,
        lastDeltaAt: new Date(boundaryWatermark.getTime() - 1),
        lastSuccessfulRunId: null,
      },
      null,
      DELTA_NOW,
    )).toThrow(/catalog_import_delta_gap_too_large/);
    // A future watermark is refused, never queried.
    expect(() => resolveDeltaSince(
      {
        lastFullSyncAt: null,
        lastDeltaAt: new Date(DELTA_NOW.getTime() + 2 * ABC_CATALOG_DELTA_OVERLAP_MS),
        lastSuccessfulRunId: null,
      },
      null,
      DELTA_NOW,
    )).toThrow(/catalog_import_delta_baseline_in_future/);
  });

  it("baselines the first delta on the full run's start, not its finish", () => {
    const fullRun = {
      id: "run-full",
      kind: "full",
      startedAt: new Date("2026-12-23T06:00:00.000Z"),
    };
    const state = {
      lastFullSyncAt: new Date("2026-12-23T12:00:00.000Z"),
      lastDeltaAt: null,
      lastSuccessfulRunId: "run-full",
    };
    // Items modified during the full import after their page fetched
    // carry modified times after 06:00; since must reach back to 05:00.
    expect(resolveDeltaSince(state, fullRun, DELTA_NOW).since.toISOString())
      .toBe("2026-12-23T05:00:00.000Z");
    // A later delta watermark wins over the full baseline.
    const withDelta = { ...state, lastDeltaAt: DELTA_WATERMARK };
    expect(resolveDeltaSince(withDelta, fullRun, DELTA_NOW).since.toISOString())
      .toBe(DELTA_SINCE);
  });

  it("applies an Active -> Inactive tombstone without deleting the row or touching full totals", async () => {
    const fake = createFakeDb();
    seedDeltaBaseline(fake);
    const stored = mapCatalogItem(rawItem("ABC-D01") as never);
    fake.items.set("ABC-D01", {
      itemNumber: "ABC-D01",
      status: "Active",
      isDisplayable: true,
      contentHash: stored.contentHash,
    });
    const catalog = fakeCatalog([
      { items: [rawItem("ABC-D01", { status: "Inactive" }), rawItem("ABC-D02")], totalItems: 2, totalPages: 1 },
    ]);
    const report = await runDelta(fake, catalog);

    expect(report.kind).toBe("delta");
    expect(report.status).toBe("succeeded");
    expect(report.deltaSince).toBe(DELTA_SINCE);
    expect(report.deltaWatermarkAt).toBe(DELTA_NOW.toISOString());
    expect(report.itemsSeen).toBe(2);
    expect(report.itemsUpdated).toBe(1);
    expect(report.itemsAdded).toBe(1);
    expect(report.itemsDeactivated).toBe(1);
    // Tombstone is an upsert: the row survives, hidden from browse.
    expect(fake.items.get("ABC-D01")?.status).toBe("Inactive");
    expect(fake.items.get("ABC-D01")?.isDisplayable).toBe(false);
    expect(fake.items.size).toBe(2);
    // Every page query carried the since filter; no hierarchy seed.
    expect(catalog.listRaw).toHaveBeenCalledWith(expect.objectContaining({
      pageNumber: 1,
      sinceLastModifiedDateTime: DELTA_SINCE,
    }));
    expect(catalog.listHierarchyRaw).not.toHaveBeenCalled();
    const run = fake.runs.get(report.runId ?? "");
    expect(run?.kind).toBe("delta");
    expect(run?.status).toBe("succeeded");
    expect(run?.startedAt).toEqual(DELTA_NOW);
    // Watermark = run start; full-catalog totals and full sync untouched.
    expect(fake.getState()?.lastDeltaAt).toEqual(DELTA_NOW);
    expect(fake.getState()?.lastSuccessfulRunId).toBe(report.runId);
    expect(fake.getState()?.lastSeenTotalItems).toBe(262865);
    expect(fake.getState()?.lastSeenTotalPages).toBe(263);
    expect(fake.getState()?.lastFullSyncAt).toEqual(new Date("2026-12-14T00:00:00.000Z"));
    expect(fake.calls.supplierProduct).not.toHaveBeenCalled();
    expect(fake.calls.material).not.toHaveBeenCalled();
  });

  it("treats an empty delta as success and still advances the watermark", async () => {
    const fake = createFakeDb();
    seedDeltaBaseline(fake);
    const catalog = fakeCatalog([{ items: [], totalItems: 0, totalPages: 0 }]);
    const report = await runDelta(fake, catalog);
    expect(report.status).toBe("succeeded");
    expect(report.itemsSeen).toBe(0);
    expect(report.providerTotalItems).toBe(0);
    expect(fake.getState()?.lastDeltaAt).toEqual(DELTA_NOW);
    expect(fake.items.size).toBe(0);
  });

  it("fails closed on a >7-day gap before any provider call or run row", async () => {
    const fake = createFakeDb();
    seedDeltaBaseline(fake, { lastDeltaAt: null });
    const catalog = fakeCatalog([{ items: [rawItem("ABC-D03")], totalItems: 1, totalPages: 1 }]);
    await expect(runDelta(fake, catalog)).rejects.toMatchObject({
      code: "catalog_import_delta_gap_too_large",
    });
    expect(catalog.listRaw).not.toHaveBeenCalled();
    expect(fake.runs.size).toBe(0);
    expect(fake.getState()?.lastDeltaAt).toBeNull();
  });

  it("fails closed with no baseline at all", async () => {
    const fake = createFakeDb();
    const catalog = fakeCatalog([{ items: [], totalItems: 0, totalPages: 0 }]);
    await expect(runDelta(fake, catalog)).rejects.toMatchObject({
      code: "catalog_import_delta_no_baseline",
    });
    expect(catalog.listRaw).not.toHaveBeenCalled();
    expect(fake.runs.size).toBe(0);
  });

  it("never tolerates a short final delta page and leaves the watermark untouched", async () => {
    const fake = createFakeDb();
    seedDeltaBaseline(fake);
    // 2000 items / 2 pages fits the 1000-item contract; a final page
    // short by 1 is within the full import's documented drift but a
    // delta must not skip the missing changed item.
    const pageOne = Array.from({ length: 1000 }, (_, i) => rawItem(`ABC-E${String(i).padStart(4, "0")}`));
    const pageTwo = Array.from({ length: 999 }, (_, i) => rawItem(`ABC-F${String(i).padStart(4, "0")}`));
    const catalog = fakeCatalog([
      { items: pageOne, totalItems: 2000, totalPages: 2 },
      { items: pageTwo, totalItems: 2000, totalPages: 2 },
    ]);
    const report = await runDelta(fake, catalog);
    expect(report.status).toBe("partial");
    expect(report.error).toMatch(/catalog_import_short_page/);
    expect(report.checkpointPage).toBe(1);
    expect(report.providerDriftItems).toBe(0);
    expect(fake.getState()?.lastDeltaAt).toEqual(DELTA_WATERMARK);
  });

  it("reconciles delta totals before advancing the watermark (#1731)", async () => {
    // Consistency unit: more items than the pages can hold at
    // 1000/page is impossible; smaller provider pages stay allowed.
    expect(isDeltaPaginationConsistent(1001, 1)).toBe(false);
    expect(isDeltaPaginationConsistent(1000, 1)).toBe(true);
    expect(isDeltaPaginationConsistent(3, 2)).toBe(true);
    expect(isDeltaPaginationConsistent(0, 0)).toBe(true);
    expect(isDeltaPaginationConsistent(0, 1)).toBe(true);
    expect(isDeltaPaginationConsistent(5, 0)).toBe(false);

    // Bot repro: totalItems=1001, totalPages=1, 1000 returned. The
    // per-page expectation caps at 1000, so without reconciliation
    // this succeeded and advanced the watermark past the missing item.
    const fake = createFakeDb();
    seedDeltaBaseline(fake);
    const page = Array.from({ length: 1000 }, (_, i) => rawItem(`ABC-G${String(i).padStart(4, "0")}`));
    const report = await runDelta(fake, fakeCatalog([
      { items: page, totalItems: 1001, totalPages: 1 },
    ]));
    expect(report.status).toBe("partial");
    expect(report.error).toMatch(/catalog_import_pagination_drift/);
    expect(fake.getState()?.lastDeltaAt).toEqual(DELTA_WATERMARK);
    expect(fake.items.size).toBe(0);

    // Cumulative bar: totals claiming smaller pages skip the per-page
    // check, so 1+1 seen against totalItems=3 must still not succeed.
    const fake2 = createFakeDb();
    seedDeltaBaseline(fake2);
    const short = await runDelta(fake2, fakeCatalog([
      { items: [rawItem("ABC-H01")], totalItems: 3, totalPages: 2 },
      { items: [rawItem("ABC-H02")], totalItems: 3, totalPages: 2 },
    ]));
    expect(short.status).toBe("partial");
    expect(short.error).toMatch(/catalog_import_delta_total_mismatch/);
    expect(short.itemsSeen).toBe(2);
    expect(fake2.getState()?.lastDeltaAt).toEqual(DELTA_WATERMARK);

    // Dry-run delta mirrors the reconciliation.
    const fake3 = createFakeDb();
    seedDeltaBaseline(fake3);
    const dry = await runDelta(fake3, fakeCatalog([
      { items: [rawItem("ABC-H03")], totalItems: 3, totalPages: 2 },
      { items: [rawItem("ABC-H04")], totalItems: 3, totalPages: 2 },
    ]), { dryRun: true });
    expect(dry.status).toBe("partial");
    expect(dry.error).toMatch(/catalog_import_delta_total_mismatch/);
    expect(fake3.getState()?.lastDeltaAt).toEqual(DELTA_WATERMARK);
  });

  it("ends partial without advancing the watermark when an item fails to store", async () => {
    const fake = createFakeDb();
    seedDeltaBaseline(fake);
    const catalog = fakeCatalog([
      {
        items: [
          rawItem("ABC-D04"),
          rawItem("ABC-D05", { status: "Inactive", uoms: [{ code: "BD", unitPrice: 1 }] }),
        ],
        totalItems: 2,
        totalPages: 1,
      },
    ]);
    const report = await runDelta(fake, catalog);
    expect(report.status).toBe("partial");
    expect(report.error).toMatch(/catalog_import_delta_items_failed/);
    expect(report.error).not.toContain("ABC-D05");
    expect(report.itemsFailed).toBe(1);
    expect(fake.items.has("ABC-D04")).toBe(true);
    expect(fake.getState()?.lastDeltaAt).toEqual(DELTA_WATERMARK);
    const run = fake.runs.get(report.runId ?? "");
    expect(run?.status).toBe("partial");
    // The run row keeps the failing item number for the operator.
    expect(run?.error).toContain("ABC-D05");
  });

  it("resumes a bounded delta from its checkpoint with the same since and original watermark", async () => {
    const fake = createFakeDb();
    seedDeltaBaseline(fake);
    const pages = [
      { items: [rawItem("ABC-D06"), rawItem("ABC-D07")], totalItems: 3, totalPages: 2 },
      { items: [rawItem("ABC-D08", { status: "Inactive" })], totalItems: 3, totalPages: 2 },
    ];
    const bounded = await runDelta(fake, fakeCatalog(pages), { maxPages: 1 });
    expect(bounded.status).toBe("partial");
    expect(bounded.checkpointPage).toBe(1);
    expect(bounded.error).toContain("--delta --resume");
    expect(fake.getState()?.lastDeltaAt).toEqual(DELTA_WATERMARK);

    const resumeCatalog = fakeCatalog(pages);
    const resumed = await runDelta(fake, resumeCatalog, {
      resumeRunId: bounded.runId ?? "",
      // Resumed a day later: the watermark written is still the
      // original run start, so changes during the interruption stay
      // inside the next delta's window.
      now: () => new Date("2026-12-25T12:00:00.000Z"),
    });
    expect(resumed.status).toBe("succeeded");
    expect(resumed.itemsSeen).toBe(3);
    expect(resumed.itemsAdded).toBe(3);
    expect(resumed.itemsDeactivated).toBe(1);
    expect(resumed.deltaSince).toBe(DELTA_SINCE);
    expect(resumed.deltaWatermarkAt).toBe(DELTA_NOW.toISOString());
    expect(resumeCatalog.listRaw).toHaveBeenCalledTimes(1);
    expect(resumeCatalog.listRaw).toHaveBeenCalledWith(expect.objectContaining({
      pageNumber: 2,
      sinceLastModifiedDateTime: DELTA_SINCE,
    }));
    expect(fake.getState()?.lastDeltaAt).toEqual(DELTA_NOW);
  });

  it("refuses to resume a delta after a later sync advanced the baseline", async () => {
    const fake = createFakeDb();
    seedDeltaBaseline(fake);
    const pages = [
      { items: [rawItem("ABC-D09")], totalItems: 2, totalPages: 2 },
      { items: [rawItem("ABC-D10")], totalItems: 2, totalPages: 2 },
    ];
    const bounded = await runDelta(fake, fakeCatalog(pages), { maxPages: 1 });
    // A fresh delta (or full reload) succeeded in the meantime.
    seedDeltaBaseline(fake, { lastDeltaAt: new Date("2026-12-24T18:00:00.000Z") });
    await expect(runDelta(fake, fakeCatalog(pages), {
      resumeRunId: bounded.runId ?? "",
      now: () => new Date("2026-12-25T12:00:00.000Z"),
    })).rejects.toMatchObject({ code: "catalog_import_delta_baseline_moved" });
    expect(fake.runs.get(bounded.runId ?? "")?.status).toBe("partial");
  });

  it("refuses a delta while a full run is live, and a full while a delta is live", async () => {
    const fake = createFakeDb();
    seedDeltaBaseline(fake);
    fake.runs.set("run-live-full", {
      id: "run-live-full", kind: "full", status: "running",
      startedAt: DELTA_NOW, checkpointPage: 10,
    });
    const catalog = fakeCatalog([{ items: [], totalItems: 0, totalPages: 0 }]);
    await expect(runDelta(fake, catalog)).rejects.toMatchObject({
      code: "catalog_import_already_running",
    });
    fake.runs.delete("run-live-full");
    fake.runs.set("run-live-delta", {
      id: "run-live-delta", kind: "delta", status: "running",
      startedAt: DELTA_NOW, checkpointPage: 0,
    });
    await expect(runImport(fake, catalog)).rejects.toMatchObject({
      code: "catalog_import_already_running",
    });
  });

  it("refuses to resume a full run as a delta", async () => {
    const fake = createFakeDb();
    seedDeltaBaseline(fake);
    fake.runs.set("run-full-partial", {
      id: "run-full-partial", kind: "full", status: "partial",
      startedAt: DELTA_WATERMARK, checkpointPage: 3,
      providerTotalItems: 10, providerTotalPages: 5,
      pagesProcessed: 3, itemsSeen: 3, itemsAdded: 3, itemsUpdated: 0,
      itemsDeactivated: 0, itemsFailed: 0, hierarchyCheckpointPage: 0,
      hierarchyTotalItems: null, hierarchyTotalPages: null,
      hierarchyPathsSeen: 0, hierarchyAdded: 0, hierarchyUpdated: 0,
      hierarchySkipped: 0,
    });
    await expect(runDelta(fake, fakeCatalog([]), { resumeRunId: "run-full-partial" }))
      .rejects.toMatchObject({ code: "catalog_import_wrong_run_kind" });
  });

  it("dry-run delta counts with the since filter and writes nothing", async () => {
    const fake = createFakeDb();
    seedDeltaBaseline(fake);
    const catalog = fakeCatalog([
      { items: [rawItem("ABC-D11", { status: "Inactive" })], totalItems: 1, totalPages: 1 },
    ]);
    const report = await runDelta(fake, catalog, { dryRun: true });
    expect(report.status).toBe("succeeded");
    expect(report.dryRun).toBe(true);
    expect(report.runId).toBeNull();
    expect(report.deltaSince).toBe(DELTA_SINCE);
    expect(report.itemsDeactivated).toBe(1);
    expect(catalog.listRaw).toHaveBeenCalledWith(expect.objectContaining({
      sinceLastModifiedDateTime: DELTA_SINCE,
    }));
    expect(catalog.listHierarchyRaw).not.toHaveBeenCalled();
    expect(fake.items.size).toBe(0);
    expect(fake.runs.size).toBe(0);
    expect(fake.getState()?.lastDeltaAt).toEqual(DELTA_WATERMARK);
  });

  it("dry-run delta on an empty window succeeds; dry-run delta past the gap is refused", async () => {
    const fake = createFakeDb();
    seedDeltaBaseline(fake);
    const empty = await runDelta(
      fake,
      fakeCatalog([{ items: [], totalItems: 0, totalPages: 0 }]),
      { dryRun: true },
    );
    expect(empty.status).toBe("succeeded");
    expect(empty.itemsSeen).toBe(0);

    seedDeltaBaseline(fake, { lastDeltaAt: null });
    await expect(runDelta(
      fake,
      fakeCatalog([{ items: [], totalItems: 0, totalPages: 0 }]),
      { dryRun: true },
    )).rejects.toMatchObject({ code: "catalog_import_delta_gap_too_large" });
  });
});

describe("abc catalog import CLI (issue #735, Phase 2)", () => {
  it("parses the bounded, resume, and dry-run flags", () => {
    expect(parseArgs(["--dry-run", "--max-pages", "3"])).toEqual({
      kind: "full",
      dryRun: true,
      maxPages: 3,
    });
    expect(parseArgs(["--resume", "run-1", "--correlation-id", "abc", "--db-capacity-bytes", "42"])).toEqual({
      kind: "full",
      dryRun: false,
      maxPages: 0,
      resumeRunId: "run-1",
      correlationId: "abc",
      dbCapacityBytes: 42,
    });
    expect(parseArgs(["--delta", "--dry-run"])).toEqual({
      kind: "delta",
      dryRun: true,
      maxPages: 0,
    });
    expect(parseArgs(["--delta", "--resume", "run-2"])).toEqual({
      kind: "delta",
      dryRun: false,
      maxPages: 0,
      resumeRunId: "run-2",
    });
    expect(parseArgs(["--db-min-free-bytes", "268435456"]).dbMinFreeBytes).toBe(268435456);
    expect(() => parseArgs(["--db-min-free-bytes", "0"])).toThrow("invalid_import_arguments");
    expect(() => parseArgs(["--bogus"])).toThrow("invalid_import_arguments");
    expect(() => parseArgs(["--max-pages", "-1"])).toThrow("invalid_import_arguments");
  });

  it("keeps the seed-resilient provider request budget (issue #735, Phase 2)", () => {
    // Run 46499886501 (2026-11-30) died on seed page 117/182 after both
    // attempts timed out at 120 s; sandbox pages were taking 40–160 s.
    // The budget must outlast the slowest observed page: 3 attempts at
    // 180 s, inside the client's maxAttempts ≤ 5 guardrail.
    expect(ABC_CATALOG_IMPORT_CLIENT_OPTIONS).toEqual({ requestTimeoutMs: 180_000, maxAttempts: 3 });
  });

  it("classifies importer and provider failures without leaking detail", () => {
    expect(classifyImportError(new AbcCatalogImportError("catalog_import_headroom_unconfigured"))).toBe(
      "catalog_import_headroom_unconfigured",
    );
    expect(classifyImportError(new Error("ABC catalog provider denied request: HTTP 403"))).toBe("provider_denied");
    expect(classifyImportError(new Error("Duplicate ABC item number in provider page"))).toBe("provider_duplicate_item");
    expect(classifyImportError(new Error("something else entirely"))).toBe("import_or_provider_failure");
  });

  it("formats the failure line with the code and the underlying cause", () => {
    expect(
      formatImportFailure(
        new AbcCatalogImportError(
          "catalog_import_failed",
          "catalog_import_failed: database connection lost (phase: item pages; page 2; checkpoint 1; hierarchy paths seen 1)",
        ),
      ),
    ).toBe(
      "ABC shared-catalog import failed: catalog_import_failed: database connection lost (phase: item pages; page 2; checkpoint 1; hierarchy paths seen 1)",
    );
    expect(formatImportFailure(new Error("ABC catalog provider denied request: HTTP 403"))).toBe(
      "ABC shared-catalog import failed: provider_denied: ABC catalog provider denied request: HTTP 403",
    );
    expect(formatImportFailure(new AbcCatalogImportError("catalog_import_headroom_unconfigured"))).toBe(
      "ABC shared-catalog import failed: catalog_import_headroom_unconfigured",
    );
    // Raw transport errors are sanitized: no tokens or credentials leak.
    const leaked = formatImportFailure(
      new Error("fetch failed: https://user:s3cret@example.com/catalog Bearer abc123token"),
    );
    expect(leaked).toContain("Bearer ***");
    expect(leaked).toContain("://***@");
    expect(leaked).not.toContain("s3cret");
    expect(leaked).not.toContain("abc123token");
  });

  it("sanitizes failed item numbers out of the stdout report copy", () => {
    const report = {
      runId: "run-1",
      kind: "full",
      status: "succeeded",
      dryRun: false,
      correlationId: "abc",
      deltaSince: null,
      deltaWatermarkAt: null,
      providerTotalItems: 3,
      providerTotalPages: 1,
      pagesProcessed: 1,
      itemsSeen: 3,
      providerDriftItems: 0,
      itemsAdded: 2,
      itemsUpdated: 0,
      itemsDeactivated: 0,
      itemsFailed: 1,
      hierarchyPathsSeen: 0,
      hierarchyAdded: 0,
      hierarchyUpdated: 0,
      hierarchySkipped: 0,
      checkpointPage: 1,
      hierarchyCheckpointPage: 1,
      hierarchyTotalItems: 1,
      hierarchyTotalPages: 1,
      databaseUsedBytes: null,
      databaseFreeBytes: null,
      error: "failed_items: 1; first item numbers: ABC-902",
    } as const;
    const sanitized = sanitizeReportForStdout(report);
    expect(sanitized.error).toBe("failed_items: 1");
    expect(sanitized.error).not.toContain("ABC-902");
    expect(sanitized.runId).toBe("run-1");
    expect(sanitized.itemsFailed).toBe(1);
    // The caller's report is untouched — the database audit record keeps it.
    expect(report.error).toContain("ABC-902");
  });

  it("defaults to a 256 MiB database reserve", () => {
    expect(ABC_CATALOG_IMPORT_MIN_FREE_BYTES).toBe(256 * 1024 * 1024);
  });
});
