const mockService = {
  createDivision: jest.fn(),
  createCategory: jest.fn(),
  createSubcategory: jest.fn(),
  searchOrgCostItems: jest.fn(),
  withReferenceResults: jest.fn(),
  getById: jest.fn(),
  create: jest.fn(),
  update: jest.fn(),
  delete: jest.fn(),
};

// S094 short-transaction split: the search controller establishes the
// validated session actor and runs the org query inside
// runInDatabaseTransaction, then merges reference rows after it returns.
// The fakes record the boundary order so the tests can prove the merge
// (and serialization) happen outside the transaction.
const txBoundary: string[] = [];
const sessionActors: unknown[] = [];
const txClients: unknown[] = [];

jest.mock("../modules/cost-database/service", () => ({
  CostDatabaseService: jest.fn().mockImplementation(() => mockService),
}));

// S094 round 2: the search short transaction takes its client from the
// fan-out round-robin; the fake records which pool client was handed in.
const mockNextFanoutPoolClient = jest.fn(() => ({ fake: "fanoutPoolClient" }));
jest.mock("../db/client", () => ({
  basePrisma: { fake: "basePrisma" },
  prisma: {},
  nextFanoutPoolClient: mockNextFanoutPoolClient,
}));

jest.mock("../db/requestSession", () => ({
  runWithSessionActor: jest.fn(async (actor: unknown, operation: () => Promise<unknown>) => {
    sessionActors.push(actor);
    txBoundary.push("actor-established");
    return operation();
  }),
  runInDatabaseTransaction: jest.fn(async (client: unknown, operation: () => Promise<unknown>) => {
    txClients.push(client);
    txBoundary.push("tx-open");
    try {
      return await operation();
    } finally {
      txBoundary.push("tx-closed");
    }
  }),
}));

import { costDatabaseController } from "../backend/controllers/costDatabase.controller";

function response() {
  return {
    json: jest.fn(),
    status: jest.fn().mockReturnThis(),
    send: jest.fn(),
  };
}

function authedRequest(options: { role?: string; body?: unknown; params?: Record<string, string>; query?: Record<string, unknown> } = {}) {
  return {
    body: options.body ?? {},
    params: options.params ?? {},
    query: options.query ?? {},
    orgId: "org-from-auth",
    auth: {
      userId: "user-1",
      orgId: "org-from-auth",
      role: options.role ?? "admin",
    },
  } as never;
}

// Migration 20260812120000_add_costbook_hierarchy_foundation tightened
// divisions/categories/subcategories write RLS to the Costbook manage
// boundary (owner/admin only). These legacy create routes previously had no
// app-level permission check and relied entirely on RLS, so a role that lost
// database write access here must now get a clean 403 instead of a raw RLS
// failure.
describe("costDatabaseController legacy hierarchy create routes", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockService.createDivision.mockResolvedValue({ id: "division-1" });
    mockService.createCategory.mockResolvedValue({ id: "category-1" });
    mockService.createSubcategory.mockResolvedValue({ id: "subcategory-1" });
  });

  it("denies legacy division creation to roles without costbook.write", async () => {
    await expect(
      costDatabaseController.createDivision(
        authedRequest({ role: "estimator", body: { code: "ELEC", name: "Electrical" } }),
        response() as never
      )
    ).rejects.toThrow("You do not have permission");

    expect(mockService.createDivision).not.toHaveBeenCalled();
  });

  it("allows legacy division creation for owner/admin", async () => {
    const res = response();

    await costDatabaseController.createDivision(
      authedRequest({ body: { code: "ELEC", name: "Electrical" } }),
      res as never
    );

    expect(mockService.createDivision).toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(201);
  });

  it("denies legacy category creation to roles without costbook.write", async () => {
    await expect(
      costDatabaseController.createCategory(
        authedRequest({ role: "technician", body: { divisionId: "20000000-0000-0000-0000-000000000001", code: "WIRE", name: "Wiring" } }),
        response() as never
      )
    ).rejects.toThrow("You do not have permission");

    expect(mockService.createCategory).not.toHaveBeenCalled();
  });

  it("denies legacy subcategory creation to roles without costbook.write", async () => {
    await expect(
      costDatabaseController.createSubcategory(
        authedRequest({ role: "dispatcher", body: { categoryId: "30000000-0000-0000-0000-000000000001", code: "ROMEX", name: "Romex" } }),
        response() as never
      )
    ).rejects.toThrow("You do not have permission");

    expect(mockService.createSubcategory).not.toHaveBeenCalled();
  });
});

describe("costDatabaseController CostItem permissions", () => {
  const itemId = "40000000-0000-4000-8000-000000000001";
  const subcategoryId = "50000000-0000-4000-8000-000000000001";

  beforeEach(() => {
    jest.clearAllMocks();
    txBoundary.length = 0;
    sessionActors.length = 0;
    txClients.length = 0;
    mockNextFanoutPoolClient.mockClear();
    mockService.searchOrgCostItems.mockResolvedValue([{ id: "org-item-1" }]);
    mockService.withReferenceResults.mockImplementation((orgItems: unknown) => {
      txBoundary.push("reference-merge");
      return orgItems;
    });
    mockService.getById.mockResolvedValue({ id: itemId });
    mockService.create.mockResolvedValue({ id: itemId });
    mockService.update.mockResolvedValue({ id: itemId });
    mockService.delete.mockResolvedValue(undefined);
  });

  it("allows a read-only Costbook actor to search CostItems", async () => {
    const res = response();

    await costDatabaseController.search(
      authedRequest({ role: "technician", query: { q: "wire" } }),
      res as never
    );

    expect(mockService.searchOrgCostItems).toHaveBeenCalledWith("wire", "org-from-auth");
    expect(mockService.withReferenceResults).toHaveBeenCalledWith([{ id: "org-item-1" }], "wire");
    expect(res.json).toHaveBeenCalledWith([{ id: "org-item-1" }]);
  });

  // S094: the org query runs inside the short RLS transaction established
  // from the validated actor; the reference merge runs only after that
  // transaction has closed, so no pooled connection is held across it.
  it("runs the org query inside the short transaction and merges reference rows after it closes", async () => {
    const res = response();

    await costDatabaseController.search(
      authedRequest({ role: "technician", query: { q: "wire" } }),
      res as never
    );

    expect(sessionActors).toEqual([
      expect.objectContaining({ userId: "user-1", orgId: "org-from-auth", role: "technician" }),
    ]);
    expect(txBoundary).toEqual(["actor-established", "tx-open", "tx-closed", "reference-merge"]);
    // S094 round 2: the short transaction's client comes from the
    // fan-out round-robin, not always the shared pool.
    expect(mockNextFanoutPoolClient).toHaveBeenCalledTimes(1);
    expect(txClients).toEqual([{ fake: "fanoutPoolClient" }]);
  });

  it("denies search to a role without costbook.read before any database work", async () => {
    await expect(
      costDatabaseController.search(
        authedRequest({ role: "viewer", query: { q: "wire" } }),
        response() as never
      )
    ).rejects.toThrow("You do not have permission");

    expect(mockService.searchOrgCostItems).not.toHaveBeenCalled();
    expect(sessionActors).toEqual([]);
    expect(txBoundary).toEqual([]);
  });

  it("denies CostItem create to a read-only Costbook actor", async () => {
    await expect(
      costDatabaseController.create(
        authedRequest({
          role: "technician",
          body: { subcategoryId, code: "CI-1", name: "Cost Item", unitOfMeasure: "EA" },
        }),
        response() as never
      )
    ).rejects.toThrow("You do not have permission");

    expect(mockService.create).not.toHaveBeenCalled();
  });

  it("allows owner/admin CostItem create and injects the authenticated organization", async () => {
    const res = response();

    await costDatabaseController.create(
      authedRequest({ body: { subcategoryId, code: "CI-1", name: "Cost Item", unitOfMeasure: "EA" } }),
      res as never
    );

    expect(mockService.create).toHaveBeenCalledWith({
      subcategoryId,
      code: "CI-1",
      name: "Cost Item",
      unitOfMeasure: "EA",
      orgId: "org-from-auth",
    });
    expect(res.status).toHaveBeenCalledWith(201);
  });

  it("rejects caller-controlled organization ids from CostItem create", async () => {
    await expect(
      costDatabaseController.create(
        authedRequest({
          body: { subcategoryId, code: "CI-1", name: "Cost Item", unitOfMeasure: "EA", orgId: "other-org" },
        }),
        response() as never
      )
    ).rejects.toThrow();

    expect(mockService.create).not.toHaveBeenCalled();
  });

  it("requires costbook.manage when a CostItem PATCH changes isActive", async () => {
    await expect(
      costDatabaseController.update(
        authedRequest({ role: "estimator", params: { id: itemId }, body: { isActive: false } }),
        response() as never
      )
    ).rejects.toThrow("You do not have permission");

    expect(mockService.update).not.toHaveBeenCalled();
  });

  it("allows an ordinary CostItem edit with costbook.write", async () => {
    const res = response();

    await costDatabaseController.update(
      authedRequest({ params: { id: itemId }, body: { name: "Updated Cost Item" } }),
      res as never
    );

    expect(mockService.update).toHaveBeenCalledWith(itemId, { name: "Updated Cost Item" }, "org-from-auth");
  });

  it("requires costbook.manage for CostItem deactivation", async () => {
    await expect(
      costDatabaseController.remove(
        authedRequest({ role: "technician", params: { id: itemId } }),
        response() as never
      )
    ).rejects.toThrow("You do not have permission");

    expect(mockService.delete).not.toHaveBeenCalled();
  });
});

// S094 short-transaction split: both search aliases must mount after
// requireAuth and before databaseSession (stored-catalog precedent), and
// neither may remain registered on the in-session routers.
describe("cost-item search router mounting (S094)", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const server = fs.readFileSync(path.resolve(__dirname, "../backend/server.ts"), "utf8");
  const costbookRoutes = fs.readFileSync(
    path.resolve(__dirname, "../backend/routes/costbook.routes.ts"),
    "utf8"
  );
  const costDatabaseRoutes = fs.readFileSync(
    path.resolve(__dirname, "../backend/routes/costDatabase.routes.ts"),
    "utf8"
  );

  it("mounts both search routers after requireAuth and before databaseSession", () => {
    const requireAuthAt = server.indexOf('app.use("/api/v1", requireAuth)');
    const costbookSearchAt = server.indexOf('app.use("/api/v1/costbook", costbookCostItemSearchRouter)');
    const costDatabaseSearchAt = server.indexOf('app.use("/api/v1/cost-database", costDatabaseSearchRouter)');
    const databaseSessionAt = server.indexOf('app.use("/api/v1", databaseSession)');
    expect(requireAuthAt).toBeGreaterThanOrEqual(0);
    expect(costbookSearchAt).toBeGreaterThan(requireAuthAt);
    expect(costDatabaseSearchAt).toBeGreaterThan(requireAuthAt);
    expect(databaseSessionAt).toBeGreaterThan(costbookSearchAt);
    expect(databaseSessionAt).toBeGreaterThan(costDatabaseSearchAt);
  });

  it("registers GET /cost-items/search only on the pre-session routers", () => {
    expect(costbookRoutes).toContain('costbookCostItemSearchRouter.get("/cost-items/search"');
    expect(costbookRoutes).not.toContain('costbookRouter.get("/cost-items/search"');
    expect(costDatabaseRoutes).toContain('costDatabaseSearchRouter.get("/cost-items/search"');
    expect(costDatabaseRoutes).not.toContain('costDatabaseRouter.get("/cost-items/search"');
  });
});
