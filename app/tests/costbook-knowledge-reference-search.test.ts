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
} from "../modules/costbook/knowledgeReferenceSearch";
import type { CatalogQuery } from "../modules/shared/catalog-query";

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
  });

  describe("CostDatabaseService.listPage", () => {
    it("shows reference rows as the page for a bare text search on an empty org", async () => {
      const service = new CostDatabaseService();
      const page = await service.listPage(catalogQuery({ q: "window" }), ORG_ID);

      expect(page.items.length).toBeGreaterThan(0);
      expect(page.total).toBe(page.items.length);
      expect(page.nextCursor).toBeNull();
      expect(page.items.every((row) => row.source === "knowledge-reference")).toBe(true);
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
