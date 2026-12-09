import { assertValidProviderDefinition } from "../modules/athena-context-engine/registry";
import { assertValidContextProviderFetchResult } from "../modules/athena-context-engine/resultValidation";
import { createCostbookProvider } from "../modules/athena-context-engine/providers/costbookProvider";
import type { CostbookService } from "../modules/costbook/service";

function baseInput(overrides: Partial<{ orgId: string; actor: { userId: string; role: "owner" | "admin" | "dispatcher" | "technician" }; query?: string }> = {}) {
  return {
    orgId: "org-1",
    actor: { userId: "user-1", role: "owner" as const },
    selectedScope: {},
    deadline: new Date(Date.now() + 5_000),
    cancellationSignal: new AbortController().signal,
    ...overrides,
  };
}

describe("costbook context provider", () => {
  it("is a valid provider definition", () => {
    const provider = createCostbookProvider();
    expect(() => assertValidProviderDefinition(provider)).not.toThrow();
    expect(provider.section).toBe("costbook");
  });

  it("returns workspace state and a narrowed material sample", async () => {
    const costbookService: Pick<CostbookService, "getWorkspace" | "listMaterials" | "listMaterialsPage"> = {
      async getWorkspace(auth) {
        expect(auth.orgId).toBe("org-1");
        return {
          organizationId: auth.orgId,
          initialized: true,
          status: "active",
          permissions: { canRead: true, canWrite: true, canManage: false },
          counts: { categories: 2, costItems: 10, laborRates: 3, materials: 7, equipment: 4, assemblies: 1 },
          areas: [],
        };
      },
      async listMaterials() {
        return [
          {
            id: "material-1",
            organizationId: "org-1",
            sku: null,
            name: "Copper Pipe",
            unitOfMeasure: "ft",
            unitCost: 8.25,
            wasteFactorPct: 0,
            supplierId: null,
            supplierName: "Sensitive",
            lastPriceUpdate: null,
            createdAt: "2026-08-14T00:00:00.000Z",
            updatedAt: "2026-08-14T00:00:00.000Z",
          },
        ] as never;
      },
      async listMaterialsPage() {
        throw new Error("listMaterialsPage must not be called without a query");
      },
    };
    const provider = createCostbookProvider({}, costbookService);

    const result = await provider.provide(baseInput());

    expect(() => assertValidContextProviderFetchResult(result)).not.toThrow();
    expect(result.data.workspace.status).toBe("active");
    expect(result.data.materials[0]).toMatchObject({ materialId: "material-1", name: "Copper Pipe" });
    expect(result.omittedFields).toContain("materials.supplierName");
  });

  it("searches materials by query instead of returning the first materials (AIE-002)", async () => {
    const calls: Array<{ orgId: string; q?: string }> = [];
    const costbookService: Pick<CostbookService, "getWorkspace" | "listMaterials" | "listMaterialsPage"> = {
      async getWorkspace(auth) {
        return {
          organizationId: auth.orgId,
          initialized: true,
          status: "active",
          permissions: { canRead: true, canWrite: true, canManage: false },
          counts: { categories: 2, costItems: 10, laborRates: 3, materials: 7, equipment: 4, assemblies: 1 },
          areas: [],
        };
      },
      async listMaterials() {
        throw new Error("listMaterials must not be called when a query is present");
      },
      async listMaterialsPage(orgId, query) {
        calls.push({ orgId, q: query.q });
        return {
          items: [
            {
              id: "material-2",
              organizationId: orgId,
              sku: null,
              name: "Copper Elbow",
              unitOfMeasure: "ea",
              unitCost: 3.5,
              wasteFactorPct: 0,
              supplierId: null,
              supplierName: "Sensitive",
              lastPriceUpdate: null,
              createdAt: "2026-08-14T00:00:00.000Z",
              updatedAt: "2026-08-14T00:00:00.000Z",
            },
          ],
          total: 1,
          nextCursor: null,
        } as never;
      },
    };
    const provider = createCostbookProvider({}, costbookService);

    const result = await provider.provide(baseInput({ query: "copper elbow" }));

    expect(() => assertValidContextProviderFetchResult(result)).not.toThrow();
    expect(calls).toEqual([{ orgId: "org-1", q: "copper elbow" }]);
    expect(result.data.materials).toHaveLength(1);
    expect(result.data.materials[0]).toMatchObject({ materialId: "material-2", name: "Copper Elbow", unitCost: 3.5 });
  });

  it.each([
    "What is the price of copper pipe?",
    "Price check on copper pipe?",
    "What's copper pipe running these days?",
  ])("extracts catalog search terms from a full question instead of passing the sentence to the substring search (AIE-002 review) (%s)", async (query) => {
    const calls: Array<{ orgId: string; q?: string }> = [];
    const costbookService: Pick<CostbookService, "getWorkspace" | "listMaterials" | "listMaterialsPage"> = {
      async getWorkspace(auth) {
        return {
          organizationId: auth.orgId,
          initialized: true,
          status: "active",
          permissions: { canRead: true, canWrite: true, canManage: false },
          counts: { categories: 2, costItems: 10, laborRates: 3, materials: 7, equipment: 4, assemblies: 1 },
          areas: [],
        };
      },
      async listMaterials() {
        throw new Error("listMaterials must not be called when a searchable question is present");
      },
      async listMaterialsPage(orgId, query) {
        calls.push({ orgId, q: query.q });
        // A substring search for the whole question would match nothing;
        // the extracted "copper pipe" term matches the catalog row.
        const items =
          query.q === "copper pipe"
            ? [
                {
                  id: "material-3",
                  organizationId: orgId,
                  sku: "CP-1",
                  name: "Copper Pipe",
                  unitOfMeasure: "ft",
                  unitCost: 8.25,
                  wasteFactorPct: 0,
                  supplierId: null,
                  supplierName: "Sensitive",
                  lastPriceUpdate: null,
                  createdAt: "2026-08-14T00:00:00.000Z",
                  updatedAt: "2026-08-14T00:00:00.000Z",
                },
              ]
            : [];
        return { items, total: items.length, nextCursor: null } as never;
      },
    };
    const provider = createCostbookProvider({}, costbookService);

    const result = await provider.provide(baseInput({ query }));

    expect(calls).toEqual([{ orgId: "org-1", q: "copper pipe" }]);
    expect(result.data.materials).toHaveLength(1);
    expect(result.data.materials[0]).toMatchObject({ materialId: "material-3", name: "Copper Pipe", unitCost: 8.25 });
  });

  it("falls back to single content words when the cleaned phrase matches nothing, and to the sample when a question has no content word (AIE-002 review)", async () => {
    const calls: Array<{ orgId: string; q?: string }> = [];
    const costbookService: Pick<CostbookService, "getWorkspace" | "listMaterials" | "listMaterialsPage"> = {
      async getWorkspace(auth) {
        return {
          organizationId: auth.orgId,
          initialized: true,
          status: "active",
          permissions: { canRead: true, canWrite: true, canManage: false },
          counts: { categories: 2, costItems: 10, laborRates: 3, materials: 7, equipment: 4, assemblies: 1 },
          areas: [],
        };
      },
      async listMaterials() {
        return [
          {
            id: "material-1",
            organizationId: "org-1",
            sku: null,
            name: "Copper Pipe",
            unitOfMeasure: "ft",
            unitCost: 8.25,
            wasteFactorPct: 0,
            supplierId: null,
            supplierName: "Sensitive",
            lastPriceUpdate: null,
            createdAt: "2026-08-14T00:00:00.000Z",
            updatedAt: "2026-08-14T00:00:00.000Z",
          },
        ] as never;
      },
      async listMaterialsPage(orgId, query) {
        calls.push({ orgId, q: query.q });
        const items =
          query.q === "copper"
            ? [
                {
                  id: "material-3",
                  organizationId: orgId,
                  sku: "CP-1",
                  name: "Copper Pipe",
                  unitOfMeasure: "ft",
                  unitCost: 8.25,
                  wasteFactorPct: 0,
                  supplierId: null,
                  supplierName: "Sensitive",
                  lastPriceUpdate: null,
                  createdAt: "2026-08-14T00:00:00.000Z",
                  updatedAt: "2026-08-14T00:00:00.000Z",
                },
              ]
            : [];
        return { items, total: items.length, nextCursor: null } as never;
      },
    };
    const provider = createCostbookProvider({}, costbookService);

    const fallbackResult = await provider.provide(baseInput({ query: "What is the cost of copper pipe for the kitchen?" }));
    expect(calls).toEqual([
      { orgId: "org-1", q: "copper pipe kitchen" },
      { orgId: "org-1", q: "copper" },
    ]);
    expect(fallbackResult.data.materials).toHaveLength(1);
    expect(fallbackResult.data.materials[0]).toMatchObject({ materialId: "material-3", name: "Copper Pipe" });

    calls.length = 0;
    const sampleResult = await provider.provide(baseInput({ query: "What is the price?" }));
    expect(calls).toEqual([]);
    expect(sampleResult.data.materials).toHaveLength(1);
    expect(sampleResult.data.materials[0]).toMatchObject({ materialId: "material-1", name: "Copper Pipe" });
  });
});
