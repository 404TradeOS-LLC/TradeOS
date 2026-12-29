const mockPrisma = {
  $transaction: jest.fn(),
  costItem: {
    findFirst: jest.fn(),
    findMany: jest.fn(),
    count: jest.fn(),
  },
  assembly: {
    findFirst: jest.fn(),
    findMany: jest.fn(),
    count: jest.fn(),
  },
  assemblyItem: {
    findMany: jest.fn(),
  },
};

jest.mock("../db/client", () => ({ prisma: mockPrisma, basePrisma: mockPrisma }));

import { CostDatabaseService } from "../modules/cost-database/service";
import { AssembliesDatabaseService } from "../modules/assemblies-database/service";
import {
  isKnowledgeReferenceId,
  searchReferenceAssemblies,
  searchReferenceCostItems,
  sortReferenceRows,
} from "../modules/costbook/knowledgeReferenceSearch";
import type { CatalogQuery } from "../modules/shared/catalog-query";
import type { CostItemDTO } from "../modules/cost-database/types";

const ORG_ID = "org-empty";

function orgCostItem(overrides: Record<string, unknown> = {}) {
  return {
    id: "cost-item-org-1",
    orgId: ORG_ID,
    subcategoryId: "sub-1",
    code: "ORG-001",
    name: "Org Window Item",
    unitOfMeasure: "EA",
    productionRate: null,
    laborRateId: null,
    materialId: null,
    equipmentId: null,
    subcontractorId: null,
    isActive: true,
    ...overrides,
  };
}

function orgAssembly(overrides: Record<string, unknown> = {}) {
  return {
    id: "assembly-org-1",
    orgId: ORG_ID,
    code: "ORG-ASM-001",
    name: "Org Window Assembly",
    unitOfMeasure: "EA",
    description: "Org assembly",
    isTemplate: false,
    isActive: true,
    installedRecipeId: null,
    installedRecipeVersion: null,
    installedAt: null,
    currentRecipeVersion: null,
    updateAvailable: false,
    wasteOverridePct: null,
    productionRateFactor: null,
    ...overrides,
  };
}

function catalogQuery(overrides: Partial<CatalogQuery> = {}): CatalogQuery {
  return { limit: 25, sort: "name", order: "asc", filters: {}, ...overrides };
}

describe("Costbook Knowledge Engine reference fallback (beta item #5)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockPrisma.costItem.findMany.mockResolvedValue([]);
    mockPrisma.costItem.count.mockResolvedValue(0);
    mockPrisma.assembly.findMany.mockResolvedValue([]);
    mockPrisma.assembly.count.mockResolvedValue(0);
  });

  describe("reference search helpers", () => {
    it("finds window cost items in the vendored dataset", () => {
      const results = searchReferenceCostItems("window", 50);
      expect(results.length).toBeGreaterThan(0);
      expect(results.map((row) => row.name)).toEqual(
        expect.arrayContaining(["Window Rough Opening Frame-Out"]),
      );
      for (const row of results) {
        expect(row.source).toBe("knowledge-reference");
        expect(row.orgId).toBeNull();
        expect(isKnowledgeReferenceId(row.id)).toBe(true);
        expect(["documented", "unverified-legacy", "placeholder"]).toContain(row.provenanceStatus);
      }
    });

    it("prices the window frame-out from the corpus total unit cost", () => {
      const results = searchReferenceCostItems("window rough opening", 10);
      const frameOut = results.find((row) => row.name === "Window Rough Opening Frame-Out");
      expect(frameOut).toBeDefined();
      expect(frameOut?.referenceUnitCost).toBe(75);
      expect(frameOut?.unitOfMeasure).toBe("EA");
    });

    it("finds the two window assemblies in the vendored dataset", () => {
      const results = searchReferenceAssemblies("window", 50);
      expect(results.map((row) => row.name)).toEqual(
        expect.arrayContaining(["Full House Window & Entry Door Package", "Basement Egress Window - Per Opening"]),
      );
      for (const row of results) {
        expect(row.source).toBe("knowledge-reference");
        expect(row.orgId).toBeNull();
        expect(isKnowledgeReferenceId(row.id)).toBe(true);
      }
    });

    it("returns nothing for a blank query", () => {
      expect(searchReferenceCostItems("   ", 10)).toEqual([]);
      expect(searchReferenceAssemblies("", 10)).toEqual([]);
    });
  });

  describe("CostDatabaseService.search", () => {
    it("returns reference results on an empty org instead of nothing", async () => {
      const service = new CostDatabaseService();
      const results = await service.search("window", ORG_ID);

      expect(results.length).toBeGreaterThan(0);
      expect(results.map((row) => row.name)).toEqual(
        expect.arrayContaining(["Window Rough Opening Frame-Out"]),
      );
      expect(results.every((row) => row.source === "knowledge-reference")).toBe(true);
    });

    it("keeps org rows first and never duplicates one by name", async () => {
      mockPrisma.costItem.findMany.mockResolvedValue([
        orgCostItem({ name: "Window Rough Opening Frame-Out", code: "ORG-WIN-1" }),
      ]);
      const service = new CostDatabaseService();
      const results = await service.search("window", ORG_ID);

      expect(results[0].id).toBe("cost-item-org-1");
      expect(results[0].source).toBeUndefined();
      const names = results.map((row) => row.name.toLowerCase());
      expect(names.filter((name) => name === "window rough opening frame-out")).toHaveLength(1);
      expect(results.some((row) => row.source === "knowledge-reference")).toBe(true);
    });

    it("returns only org rows for a blank query", async () => {
      mockPrisma.costItem.findMany.mockResolvedValue([orgCostItem()]);
      const service = new CostDatabaseService();
      const results = await service.search("", ORG_ID);
      expect(results).toHaveLength(1);
      expect(results[0].source).toBeUndefined();
    });

    it("fills the page after name-dedup even when the top reference duplicates an org row", async () => {
      // The top-ranked "window" reference is an org row's name; fetching
      // only the remaining slots would drop it in dedup and return 49.
      const topReferenceName = searchReferenceCostItems("window", 1)[0].name;
      const orgRows = Array.from({ length: 49 }, (_value, index) =>
        orgCostItem({
          id: `cost-item-org-${index + 1}`,
          name: index === 0 ? topReferenceName : `Org Window Item ${String(index + 1).padStart(2, "0")}`,
          code: `ORG-WIN-${index + 1}`,
        }),
      );
      mockPrisma.costItem.findMany.mockResolvedValue(orgRows);
      const service = new CostDatabaseService();
      const results = await service.search("window", ORG_ID);

      expect(results).toHaveLength(50);
      expect(results.slice(0, 49).every((row) => row.source === undefined)).toBe(true);
      expect(results[49].source).toBe("knowledge-reference");
      const names = results.map((row) => row.name.toLowerCase());
      expect(names.filter((name) => name === topReferenceName.toLowerCase())).toHaveLength(1);
    });

    it("returns org rows only when includeReference is false", async () => {
      const service = new CostDatabaseService();
      const results = await service.search("window", ORG_ID, { includeReference: false });
      expect(results).toEqual([]);
    });

    // S094: the org query selects only the fields the DTO exposes, so
    // notes/timestamps never leave the database for a search response.
    // #518 adds the two dated-price relations the DTO's D1/D2
    // priceFreshness signal is derived from — still no raw timestamps
    // in the response, only the derived state/label/ages.
    it("selects only DTO fields in the org search query", async () => {
      const service = new CostDatabaseService();
      await service.searchOrgCostItems("window", ORG_ID);

      expect(mockPrisma.costItem.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ orgId: ORG_ID, isActive: true }),
          orderBy: { name: "asc" },
          take: 50,
          select: {
            id: true,
            orgId: true,
            subcategoryId: true,
            code: true,
            name: true,
            unitOfMeasure: true,
            productionRate: true,
            laborRateId: true,
            materialId: true,
            equipmentId: true,
            subcontractorId: true,
            isActive: true,
            material: { select: { lastPriceUpdate: true } },
            laborRate: { select: { updatedAt: true } },
            equipment: { select: { updatedAt: true } },
            subcontractor: { select: { updatedAt: true } },
          },
        })
      );
    });
  });

  describe("AssembliesDatabaseService.search", () => {
    it("returns reference assemblies on an empty org instead of nothing", async () => {
      const service = new AssembliesDatabaseService();
      const results = await service.search("window", ORG_ID);

      expect(results.map((row) => row.name)).toEqual(
        expect.arrayContaining(["Full House Window & Entry Door Package", "Basement Egress Window - Per Opening"]),
      );
      expect(results.every((row) => row.source === "knowledge-reference")).toBe(true);
    });

    it("keeps org assemblies first and never duplicates one by name", async () => {
      mockPrisma.assembly.findMany.mockResolvedValue([
        orgAssembly({ name: "Full House Window & Entry Door Package", code: "ORG-WIN-ASM" }),
      ]);
      const service = new AssembliesDatabaseService();
      const results = await service.search("window", ORG_ID);

      expect(results[0].id).toBe("assembly-org-1");
      expect(results[0].source).toBeUndefined();
      const names = results.map((row) => row.name.toLowerCase());
      expect(names.filter((name) => name === "full house window & entry door package")).toHaveLength(1);
    });

    it("fills the page after name-dedup even when the top reference duplicates an org row", async () => {
      const topReferenceName = searchReferenceAssemblies("window", 1)[0].name;
      const orgRows = Array.from({ length: 49 }, (_value, index) =>
        orgAssembly({
          id: `assembly-org-${index + 1}`,
          name: index === 0 ? topReferenceName : `Org Window Assembly ${String(index + 1).padStart(2, "0")}`,
          code: `ORG-WIN-ASM-${index + 1}`,
        }),
      );
      mockPrisma.assembly.findMany.mockResolvedValue(orgRows);
      const service = new AssembliesDatabaseService();
      const results = await service.search("window", ORG_ID);

      expect(results).toHaveLength(50);
      expect(results.slice(0, 49).every((row) => row.source === undefined)).toBe(true);
      expect(results[49].source).toBe("knowledge-reference");
      const names = results.map((row) => row.name.toLowerCase());
      expect(names.filter((name) => name === topReferenceName.toLowerCase())).toHaveLength(1);
    });

    it("returns org rows only when includeReference is false", async () => {
      const service = new AssembliesDatabaseService();
      const results = await service.search("window", ORG_ID, { includeReference: false });
      expect(results).toEqual([]);
    });
  });

  describe("CostDatabaseService.listPage", () => {
    it("shows reference rows as the page for a bare text search on an empty org", async () => {
      const service = new CostDatabaseService();
      const page = await service.listPage(catalogQuery({ q: "window" }), ORG_ID);

      // "window" matches more than one page of reference items: the page
      // reports the full match count and a continuation cursor, not the
      // truncated first page as the whole result set.
      const expectedTotal = searchReferenceCostItems("window", Number.MAX_SAFE_INTEGER).length;
      expect(expectedTotal).toBeGreaterThan(25);
      expect(page.total).toBe(expectedTotal);
      expect(page.items).toHaveLength(25);
      expect(page.nextCursor).not.toBeNull();
      expect(page.items.every((row) => row.source === "knowledge-reference")).toBe(true);
    });

    it("pages through every reference match with the continuation cursor", async () => {
      const service = new CostDatabaseService();
      // Page until the cursor runs out instead of assuming a page count:
      // the "window" match set is 55 after the AM-003 plural fix (five
      // Windows-category items and two "windows"-in-notes items the old
      // exact match missed), so it spans three pages of 25, not two.
      const seen: CostItemDTO[] = [];
      let cursor: string | null = null;
      let total: number | null = null;
      do {
        const page = await service.listPage(
          catalogQuery({ q: "window", limit: 25, ...(cursor ? { cursor } : {}) }),
          ORG_ID,
        );
        if (total === null) total = page.total;
        expect(page.total).toBe(total);
        seen.push(...page.items);
        cursor = page.nextCursor;
      } while (cursor !== null);

      expect(seen).toHaveLength(total);
      const seenIds = new Set(seen.map((row) => row.id));
      expect(seenIds.size).toBe(total);
    });

    it("honors the requested catalog sort for reference pages", async () => {
      const service = new CostDatabaseService();
      const page = await service.listPage(catalogQuery({ q: "window", limit: 25, sort: "name", order: "desc" }), ORG_ID);

      const all = searchReferenceCostItems("window", Number.MAX_SAFE_INTEGER);
      const expected = sortReferenceRows(all, "name", "desc").slice(0, 25).map((row) => row.name);
      expect(page.items.map((row) => row.name)).toEqual(expected);
      expect(page.total).toBe(all.length);
    });

    it("does not fall back without a text query", async () => {
      const service = new CostDatabaseService();
      const page = await service.listPage(catalogQuery(), ORG_ID);
      expect(page.items).toEqual([]);
      expect(page.total).toBe(0);
    });

    it("does not fall back when a subcategory filter is set", async () => {
      const service = new CostDatabaseService();
      const page = await service.listPage(
        catalogQuery({ q: "window", filters: { subcategoryId: "sub-1" } }),
        ORG_ID,
      );
      expect(page.items).toEqual([]);
    });

    it("does not fall back for inactive-only views", async () => {
      const service = new CostDatabaseService();
      const page = await service.listPage(catalogQuery({ q: "window", filters: { active: false } }), ORG_ID);
      expect(page.items).toEqual([]);
    });

    it("does not fall back when org rows match", async () => {
      mockPrisma.costItem.findMany.mockResolvedValue([orgCostItem()]);
      mockPrisma.costItem.count.mockResolvedValue(1);
      const service = new CostDatabaseService();
      const page = await service.listPage(catalogQuery({ q: "window" }), ORG_ID);
      expect(page.items).toHaveLength(1);
      expect(page.total).toBe(1);
      expect(page.items[0].source).toBeUndefined();
    });
  });

  describe("AssembliesDatabaseService.listPage", () => {
    it("shows reference assemblies as the page for a bare text search on an empty org", async () => {
      const service = new AssembliesDatabaseService();
      const page = await service.listPage(ORG_ID, catalogQuery({ q: "window" }));

      expect(page.items.length).toBeGreaterThan(0);
      expect(page.total).toBe(page.items.length);
      expect(page.nextCursor).toBeNull();
      expect(page.items.every((row) => row.source === "knowledge-reference")).toBe(true);
    });

    it("pages through reference assemblies with a true total and cursor", async () => {
      // "window" has two assembly matches: limit=1 must report total 2
      // with a continuation cursor, not total 1 with no way to reach the
      // second match.
      const service = new AssembliesDatabaseService();
      const first = await service.listPage(ORG_ID, catalogQuery({ q: "window", limit: 1 }));
      expect(first.total).toBe(2);
      expect(first.items).toHaveLength(1);
      expect(first.nextCursor).not.toBeNull();
      const second = await service.listPage(ORG_ID, catalogQuery({ q: "window", limit: 1, cursor: first.nextCursor as string }));
      expect(second.total).toBe(2);
      expect(second.items).toHaveLength(1);
      expect(second.nextCursor).toBeNull();
      expect(second.items[0].id).not.toBe(first.items[0].id);
    });

    it("does not fall back for a template-filtered search", async () => {
      const service = new AssembliesDatabaseService();
      const page = await service.listPage(ORG_ID, catalogQuery({ q: "window", filters: { isTemplate: true } }));
      expect(page.items).toEqual([]);
      expect(page.total).toBe(0);
    });

    it("does not fall back for the template-only listing", async () => {
      const service = new AssembliesDatabaseService();
      const page = await service.listTemplatesPage(ORG_ID, catalogQuery({ q: "window" }));
      expect(page.items).toEqual([]);
      expect(page.total).toBe(0);
    });

    it("does not fall back without a text query", async () => {
      const service = new AssembliesDatabaseService();
      const page = await service.listPage(ORG_ID, catalogQuery());
      expect(page.items).toEqual([]);
    });
  });
});
