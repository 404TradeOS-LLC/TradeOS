import { costbookController } from "../backend/controllers/costbook.controller";
import {
  AbcCustomerEligibilityError,
  AbcStoredCatalogDisabledError,
  AbcStoredCatalogNotFoundError,
  AbcStoredCatalogUnavailableError,
} from "../modules/supplier-integration/abcStoredCatalog";

const mockService = {
  search: jest.fn(),
  getItem: jest.fn(),
  listHierarchy: jest.fn(),
};

jest.mock("../modules/supplier-integration/abcStoredCatalog", () => {
  const actual = jest.requireActual("../modules/supplier-integration/abcStoredCatalog");
  return { ...actual, getStoredCatalogService: jest.fn(() => mockService) };
});

function response() {
  return {
    json: jest.fn(),
    status: jest.fn().mockReturnThis(),
    setHeader: jest.fn(),
  };
}

function authedRequest(options: {
  role?: string;
  auth?: false;
  params?: Record<string, string>;
  query?: Record<string, string>;
} = {}) {
  const req: Record<string, unknown> = {
    params: options.params ?? {},
    query: options.query ?? {},
  };
  if (options.auth !== false) {
    req.auth = { userId: "user-1", orgId: "org-1", role: options.role ?? "admin" };
    req.orgId = "org-1";
  }
  return req as never;
}

/**
 * HTTP-level coverage for the three stored-catalog controller methods
 * (#1331, CodeRabbit Validation Evidence). The service is mocked; the
 * controller's own permission gate, Cache-Control, error mapping, and
 * Zod validation are exercised for real. Error bodies assert exactly what
 * sendStoredCatalogError returns — notably the disabled 503 carries no
 * `retryable` flag while the unavailable 503 carries `retryable: true`.
 */
describe("abcStoredCatalog controller (#1331)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("search returns 200 with Cache-Control: no-store and passes auth.orgId to the service", async () => {
    const page = { items: [], pageNumber: 1, itemsPerPage: 25, totalPages: 0, totalItems: 0 };
    mockService.search.mockResolvedValue(page);
    const res = response();
    await costbookController.abcStoredCatalog(
      authedRequest({ query: { q: "shingle" } }) as never,
      res as never,
    );
    expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "no-store");
    expect(mockService.search).toHaveBeenCalledWith("org-1", {
      pageNumber: 1,
      itemsPerPage: 25,
      q: "shingle",
      searchBy: undefined,
      familyId: undefined,
    });
    expect(res.json).toHaveBeenCalledWith(page);
  });

  it("detail returns 200 with Cache-Control: no-store for the opaque item number", async () => {
    const item = { itemNumber: "AB.123" };
    mockService.getItem.mockResolvedValue(item);
    const res = response();
    await costbookController.abcStoredCatalogItem(
      authedRequest({ params: { itemNumber: "AB.123" } }) as never,
      res as never,
    );
    expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "no-store");
    expect(mockService.getItem).toHaveBeenCalledWith("org-1", "AB.123");
    expect(res.json).toHaveBeenCalledWith(item);
  });

  it("hierarchy returns 200 with Cache-Control: no-store", async () => {
    const hierarchy = { paths: [], pageNumber: 1, itemsPerPage: 25, totalPages: 0, totalItems: 0 };
    mockService.listHierarchy.mockResolvedValue(hierarchy);
    const res = response();
    await costbookController.abcStoredCatalogHierarchy(authedRequest() as never, res as never);
    expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "no-store");
    expect(mockService.listHierarchy).toHaveBeenCalledWith("org-1", 1, 25);
    expect(res.json).toHaveBeenCalledWith(hierarchy);
  });

  it.each([
    ["search", "abcStoredCatalog", "search", new AbcStoredCatalogDisabledError()],
    ["detail", "abcStoredCatalogItem", "getItem", new AbcStoredCatalogDisabledError()],
    ["hierarchy", "abcStoredCatalogHierarchy", "listHierarchy", new AbcStoredCatalogDisabledError()],
  ])("%s maps a disabled service to 503 abc_stored_catalog_disabled without retryable", async (
    _label,
    method,
    serviceMethod,
    error,
  ) => {
    (mockService[serviceMethod as keyof typeof mockService] as jest.Mock).mockRejectedValue(error);
    const res = response();
    const req =
      method === "abcStoredCatalogItem"
        ? authedRequest({ params: { itemNumber: "0654210" } })
        : authedRequest();
    await (costbookController[method as keyof typeof costbookController] as (req: never, res: never) => Promise<void>)(req as never, res as never);
    expect(res.status).toHaveBeenCalledWith(503);
    expect(res.json).toHaveBeenCalledWith({
      error: "abc_stored_catalog_disabled",
      message: "ABC stored catalog reads are not enabled",
    });
    expect(res.json.mock.calls[0][0]).not.toHaveProperty("retryable");
  });

  it.each([
    ["search", "abcStoredCatalog", "search"],
    ["detail", "abcStoredCatalogItem", "getItem"],
    ["hierarchy", "abcStoredCatalogHierarchy", "listHierarchy"],
  ])("%s maps an unavailable service to 503 abc_stored_catalog_unavailable with retryable: true", async (
    _label,
    method,
    serviceMethod,
  ) => {
    (mockService[serviceMethod as keyof typeof mockService] as jest.Mock).mockRejectedValue(
      new AbcStoredCatalogUnavailableError("pool connect failed"),
    );
    const res = response();
    const req =
      method === "abcStoredCatalogItem"
        ? authedRequest({ params: { itemNumber: "0654210" } })
        : authedRequest();
    await (costbookController[method as keyof typeof costbookController] as (req: never, res: never) => Promise<void>)(req as never, res as never);
    expect(res.status).toHaveBeenCalledWith(503);
    expect(res.json).toHaveBeenCalledWith({
      error: "abc_stored_catalog_unavailable",
      message: "ABC stored catalog is unavailable",
      retryable: true,
    });
  });

  it.each([
    ["search", "abcStoredCatalog", "search"],
    ["detail", "abcStoredCatalogItem", "getItem"],
    ["hierarchy", "abcStoredCatalogHierarchy", "listHierarchy"],
  ])("%s maps an ineligible org to 403 abc_customer_eligibility_required", async (
    _label,
    method,
    serviceMethod,
  ) => {
    (mockService[serviceMethod as keyof typeof mockService] as jest.Mock).mockRejectedValue(
      new AbcCustomerEligibilityError(),
    );
    const res = response();
    const req =
      method === "abcStoredCatalogItem"
        ? authedRequest({ params: { itemNumber: "0654210" } })
        : authedRequest();
    await (costbookController[method as keyof typeof costbookController] as (req: never, res: never) => Promise<void>)(req as never, res as never);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith({
      error: "abc_customer_eligibility_required",
      message: "This workspace is not an ABC customer workspace",
    });
  });

  it("detail maps an unknown item to 404 abc_stored_catalog_item_not_found", async () => {
    mockService.getItem.mockRejectedValue(new AbcStoredCatalogNotFoundError("NOPE-1"));
    const res = response();
    await costbookController.abcStoredCatalogItem(
      authedRequest({ params: { itemNumber: "NOPE-1" } }) as never,
      res as never,
    );
    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({
      error: "abc_stored_catalog_item_not_found",
      message: "ABC stored catalog item not found",
    });
  });

  it.each([
    ["search", "abcStoredCatalog", "search"],
    ["detail", "abcStoredCatalogItem", "getItem"],
    ["hierarchy", "abcStoredCatalogHierarchy", "listHierarchy"],
  ])("%s denies a caller without costbook.read before any service call", async (
    _label,
    method,
    serviceMethod,
  ) => {
    const res = response();
    const req =
      method === "abcStoredCatalogItem"
        ? authedRequest({ role: "viewer", params: { itemNumber: "0654210" } })
        : authedRequest({ role: "viewer" });
    await expect(
      (costbookController[method as keyof typeof costbookController] as (req: never, res: never) => Promise<void>)(req as never, res as never),
    ).rejects.toMatchObject({ statusCode: 403 });
    expect(mockService[serviceMethod as keyof typeof mockService]).not.toHaveBeenCalled();
    expect(res.json).not.toHaveBeenCalled();
  });

  it.each([
    ["search", "abcStoredCatalog"],
    ["detail", "abcStoredCatalogItem"],
    ["hierarchy", "abcStoredCatalogHierarchy"],
  ])("%s rejects unauthenticated requests before any service call", async (_label, method) => {
    const res = response();
    const req =
      method === "abcStoredCatalogItem"
        ? authedRequest({ auth: false, params: { itemNumber: "0654210" } })
        : authedRequest({ auth: false });
    await expect(
      (costbookController[method as keyof typeof costbookController] as (req: never, res: never) => Promise<void>)(req as never, res as never),
    ).rejects.toMatchObject({ statusCode: 401 });
    expect(mockService.search).not.toHaveBeenCalled();
    expect(mockService.getItem).not.toHaveBeenCalled();
    expect(mockService.listHierarchy).not.toHaveBeenCalled();
  });

  it.each([
    ["search", "abcStoredCatalog", "search"],
    ["detail", "abcStoredCatalogItem", "getItem"],
    ["hierarchy", "abcStoredCatalogHierarchy", "listHierarchy"],
  ])("%s rethrows unmapped errors to the central handler", async (_label, method, serviceMethod) => {
    (mockService[serviceMethod as keyof typeof mockService] as jest.Mock).mockRejectedValue(
      new Error("boom"),
    );
    const res = response();
    const req =
      method === "abcStoredCatalogItem"
        ? authedRequest({ params: { itemNumber: "0654210" } })
        : authedRequest();
    await expect(
      (costbookController[method as keyof typeof costbookController] as (req: never, res: never) => Promise<void>)(req as never, res as never),
    ).rejects.toThrow("boom");
    expect(res.status).not.toHaveBeenCalled();
    expect(res.json).not.toHaveBeenCalled();
  });

  it("rejects a blank or over-long item number", async () => {
    const res = response();
    await expect(
      costbookController.abcStoredCatalogItem(
        authedRequest({ params: { itemNumber: "" } }) as never,
        res as never,
      ),
    ).rejects.toThrow();
    await expect(
      costbookController.abcStoredCatalogItem(
        authedRequest({ params: { itemNumber: "A".repeat(82) } }) as never,
        res as never,
      ),
    ).rejects.toThrow();
    expect(mockService.getItem).not.toHaveBeenCalled();
  });

  it("rejects invalid page and limit values", async () => {
    const res = response();
    await expect(
      costbookController.abcStoredCatalog(
        authedRequest({ query: { page: "0" } }) as never,
        res as never,
      ),
    ).rejects.toThrow();
    await expect(
      costbookController.abcStoredCatalog(
        authedRequest({ query: { limit: "101" } }) as never,
        res as never,
      ),
    ).rejects.toThrow();
    await expect(
      costbookController.abcStoredCatalogHierarchy(
        authedRequest({ query: { limit: "51" } }) as never,
        res as never,
      ),
    ).rejects.toThrow();
    expect(mockService.search).not.toHaveBeenCalled();
    expect(mockService.listHierarchy).not.toHaveBeenCalled();
  });

  it("rejects q on the hierarchy route: hierarchy accepts only page and limit", async () => {
    const res = response();
    await expect(
      costbookController.abcStoredCatalogHierarchy(
        authedRequest({ query: { q: "shingle" } }) as never,
        res as never,
      ),
    ).rejects.toThrow();
    expect(mockService.listHierarchy).not.toHaveBeenCalled();
  });
});

describe("stored-catalog router mounting (#1331)", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const server = fs.readFileSync(path.resolve(__dirname, "../backend/server.ts"), "utf8");
  const routes = fs.readFileSync(
    path.resolve(__dirname, "../backend/routes/costbook.routes.ts"),
    "utf8",
  );

  it("mounts costbookStoredCatalogRouter at /api/v1/costbook after requireAuth and before databaseSession", () => {
    const requireAuthAt = server.indexOf('app.use("/api/v1", requireAuth)');
    const storedCatalogAt = server.indexOf('app.use("/api/v1/costbook", costbookStoredCatalogRouter)');
    const databaseSessionAt = server.indexOf('app.use("/api/v1", databaseSession)');
    expect(requireAuthAt).toBeGreaterThanOrEqual(0);
    expect(storedCatalogAt).toBeGreaterThan(requireAuthAt);
    expect(databaseSessionAt).toBeGreaterThan(storedCatalogAt);
  });

  it("registers the three stored-catalog GET paths on costbookStoredCatalogRouter, not costbookRouter", () => {
    expect(routes).toContain(
      'costbookStoredCatalogRouter.get("/abc/stored-catalog"',
    );
    expect(routes).toContain(
      'costbookStoredCatalogRouter.get("/abc/stored-catalog/items/:itemNumber"',
    );
    expect(routes).toContain(
      'costbookStoredCatalogRouter.get("/abc/stored-catalog/hierarchy"',
    );
    expect(routes).not.toContain('costbookRouter.get("/abc/stored-catalog"');
  });
});
