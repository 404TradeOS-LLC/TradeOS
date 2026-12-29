/**
 * AIE-011 document endpoints — controller boundary tests.
 * Proves the costbook.read guard runs before any service call, the
 * query schema parses (including the "false" string for
 * includeHistorical), and citation detail never confirms a hidden
 * row. The live Postgres path is covered by the RLS integration
 * tests (CI-only).
 */
const mockAuth = { userId: "user-1", orgId: "org-1", role: "viewer" };

let mockPermissionsAllowed = true;
const mockRequirePermissions = jest.fn((_req: unknown, _permissions: string[]) => {
  if (!mockPermissionsAllowed) {
    throw new Error("You do not have permission");
  }
  return mockAuth;
});

jest.mock("../backend/requestContext", () => ({
  requireAuthContext: jest.fn(() => mockAuth),
  requirePermissions: mockRequirePermissions,
}));

const mockSearchDocuments = jest.fn();
const mockGetDocumentPassageById = jest.fn();

jest.mock("../modules/knowledge-runtime/documentSearch", () => ({
  searchDocuments: mockSearchDocuments,
  getDocumentPassageById: mockGetDocumentPassageById,
}));

const mockGetKnowledgeDocumentStats = jest.fn();

jest.mock("../modules/knowledge-runtime/documentStats", () => ({
  getKnowledgeDocumentStats: mockGetKnowledgeDocumentStats,
}));

import { knowledgeRuntimeController } from "../backend/controllers/knowledgeRuntime.controller";
import { OSHA_SCAFFOLD_PASSAGE } from "../modules/knowledge-runtime/documentFixtures";

function response() {
  return {
    json: jest.fn(),
    status: jest.fn().mockReturnThis(),
    send: jest.fn(),
  };
}

function request(query: Record<string, unknown>, params: Record<string, unknown> = {}) {
  return { query, params, orgId: mockAuth.orgId, auth: mockAuth } as never;
}

describe("AIE-011 document endpoints", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockPermissionsAllowed = true;
    mockSearchDocuments.mockResolvedValue({ results: [], nextCursor: null, totalAdmitted: 0 });
    mockGetDocumentPassageById.mockResolvedValue(OSHA_SCAFFOLD_PASSAGE);
    mockGetKnowledgeDocumentStats.mockResolvedValue({ readOnly: true, currentPassages: 9222 });
  });

  it("guards document search with costbook.read before calling the service", async () => {
    const res = response();
    await knowledgeRuntimeController.searchDocuments(request({ q: "scaffold" }), res as never);

    expect(mockRequirePermissions).toHaveBeenCalledTimes(1);
    expect(mockRequirePermissions).toHaveBeenCalledWith(expect.anything(), ["costbook.read"]);
    expect(mockSearchDocuments).toHaveBeenCalledTimes(1);
    expect(mockSearchDocuments).toHaveBeenCalledWith(
      expect.objectContaining({ query: "scaffold", includeHistorical: false, limit: 10 })
    );
    expect(res.json).toHaveBeenCalledWith({ results: [], nextCursor: null, totalAdmitted: 0 });
  });

  it("parses includeHistorical=true and the string 'false' as false", async () => {
    const res = response();
    await knowledgeRuntimeController.searchDocuments(
      request({ q: "receptacle", includeHistorical: "true", limit: "5" }),
      res as never
    );
    expect(mockSearchDocuments).toHaveBeenCalledWith(
      expect.objectContaining({ includeHistorical: true, limit: 5 })
    );

    jest.clearAllMocks();
    await knowledgeRuntimeController.searchDocuments(
      request({ q: "receptacle", includeHistorical: "false" }),
      res as never
    );
    expect(mockSearchDocuments).toHaveBeenCalledWith(expect.objectContaining({ includeHistorical: false }));
  });

  it("passes filters through and rejects an empty query", async () => {
    const res = response();
    await knowledgeRuntimeController.searchDocuments(
      request({ q: "fence", jurisdiction: "US-IN-TERRE-HAUTE", authorityKind: "ordinance" }),
      res as never
    );
    expect(mockSearchDocuments).toHaveBeenCalledWith(
      expect.objectContaining({
        jurisdiction: "US-IN-TERRE-HAUTE",
        authorityKind: "ordinance",
      })
    );

    await expect(
      knowledgeRuntimeController.searchDocuments(request({ q: "   " }), res as never)
    ).rejects.toThrow();
    expect(mockSearchDocuments).toHaveBeenCalledTimes(1);
  });

  it("does not call the service when the permission check fails", async () => {
    mockPermissionsAllowed = false;
    const res = response();
    await expect(
      knowledgeRuntimeController.searchDocuments(request({ q: "scaffold" }), res as never)
    ).rejects.toThrow("You do not have permission");
    expect(mockSearchDocuments).not.toHaveBeenCalled();
  });

  it("returns citation detail for an approved current passage", async () => {
    const res = response();
    await knowledgeRuntimeController.getDocumentCitation(
      request({}, { passageId: OSHA_SCAFFOLD_PASSAGE.passageId }),
      res as never
    );
    expect(mockRequirePermissions).toHaveBeenCalledWith(expect.anything(), ["costbook.read"]);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        passageId: OSHA_SCAFFOLD_PASSAGE.passageId,
        sourceLocator: "1926.451(g)(1)",
        publisher: "Occupational Safety and Health Administration",
      })
    );
  });

  it("returns 404 for a missing passage and for a withdrawn one, identically", async () => {
    const res = response();
    mockGetDocumentPassageById.mockResolvedValue(null);
    await knowledgeRuntimeController.getDocumentCitation(
      request({}, { passageId: "10000000-0000-4000-8000-000000000099" }),
      res as never
    );
    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({ error: "Document passage not found" });

    jest.clearAllMocks();
    mockGetDocumentPassageById.mockResolvedValue({ ...OSHA_SCAFFOLD_PASSAGE, publicationState: "withdrawn" });
    await knowledgeRuntimeController.getDocumentCitation(
      request({}, { passageId: OSHA_SCAFFOLD_PASSAGE.passageId }),
      res as never
    );
    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({ error: "Document passage not found" });
  });

  it("guards document stats with costbook.read before reading live counts", async () => {
    const res = response();
    await knowledgeRuntimeController.documentStats(request({}), res as never);

    expect(mockRequirePermissions).toHaveBeenCalledWith(expect.anything(), ["costbook.read"]);
    expect(mockGetKnowledgeDocumentStats).toHaveBeenCalledTimes(1);
    expect(res.json).toHaveBeenCalledWith({ readOnly: true, currentPassages: 9222 });

    mockPermissionsAllowed = false;
    jest.clearAllMocks();
    await expect(
      knowledgeRuntimeController.documentStats(request({}), response() as never)
    ).rejects.toThrow("You do not have permission");
    expect(mockGetKnowledgeDocumentStats).not.toHaveBeenCalled();
  });

  it("rejects a non-UUID passage id", async () => {
    const res = response();
    await expect(
      knowledgeRuntimeController.getDocumentCitation(request({}, { passageId: "not-a-uuid" }), res as never)
    ).rejects.toThrow();
  });
});
