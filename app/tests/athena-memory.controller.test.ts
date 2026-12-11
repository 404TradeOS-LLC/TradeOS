import type { Request, Response } from "express";
import { athenaMemoryController } from "../backend/controllers/athenaMemory.controller";
import { createAthenaMemoryService } from "../modules/athena-memory/service";

jest.mock("../modules/athena-memory/service", () => {
  const list = jest.fn();
  return { createAthenaMemoryService: () => ({ list }) };
});

const list = jest.mocked(createAthenaMemoryService().list);
const actor = { orgId: "own-org", userId: "own-user", role: "technician" };

function response() {
  return { set: jest.fn(), json: jest.fn() };
}

describe("personal Athena memory endpoint", () => {
  beforeEach(() => list.mockReset());

  it("reads the authenticated member's current workspace and projects safe fields", async () => {
    const res = response();
    list.mockResolvedValue([{
      id: "memory-1",
      scope: "user",
      kind: "preference.response_style",
      value: "Concise",
      source: { kind: "user_message", id: "internal-id", trusted: true },
      retention: { tier: "standard", expiresAt: "2027-01-01T00:00:00Z", legalHold: true },
      updatedAt: "2026-12-05T00:00:00Z",
      metadata: { internal: "excluded" },
    } as never]);

    await athenaMemoryController.listPersonal({
      auth: actor, orgId: actor.orgId, query: { orgId: "foreign-org", userId: "peer", scope: "organization" },
    } as unknown as Request, res as unknown as Response);

    expect(list).toHaveBeenCalledWith({ actor, orgId: actor.orgId, subjectId: actor.userId, scope: "user", limit: 51 });
    expect(res.set).toHaveBeenCalledWith("Cache-Control", "private, no-store");
    expect(res.json).toHaveBeenCalledWith({
      memories: [{
        id: "memory-1",
        kind: "preference.response_style",
        value: "Concise",
        sourceKind: "user_message",
        updatedAt: "2026-12-05T00:00:00Z",
        expiresAt: "2027-01-01T00:00:00Z",
      }],
      hasMore: false,
    });
  });

  it.each([
    { apiKey: "synthetic-secret-placeholder" },
    "Previous connection: redis://:example-password@cache.example/jobs",
  ])("withholds credential-shaped values from legacy personal memories (%j)", async (value) => {
    const res = response();
    list.mockResolvedValue([{
      id: "legacy-1",
      kind: "credential-test",
      value,
      source: { kind: "user_message" },
      retention: { tier: "standard" },
      updatedAt: "2026-12-05T00:00:00Z",
    } as never]);

    await athenaMemoryController.listPersonal({ auth: actor, orgId: actor.orgId } as unknown as Request, res as unknown as Response);

    expect(res.json).toHaveBeenCalledWith({
      memories: [expect.objectContaining({ id: "legacy-1", value: "[redacted]" })],
      hasMore: false,
    });
  });

  it("withholds credential-shaped kind and source kind labels", async () => {
    const res = response();
    list.mockResolvedValue([{
      id: "legacy-labels",
      kind: "Bearer example-kind",
      value: "Concise",
      source: { kind: "Bearer example-source" },
      retention: { tier: "standard" },
      updatedAt: "2026-12-05T00:00:00Z",
    } as never]);

    await athenaMemoryController.listPersonal({ auth: actor, orgId: actor.orgId } as unknown as Request, res as unknown as Response);

    expect(res.json).toHaveBeenCalledWith({
      memories: [expect.objectContaining({
        id: "legacy-labels",
        kind: "[redacted]",
        value: "Concise",
        sourceKind: "[redacted]",
      })],
      hasMore: false,
    });
  });

  it("rejects unauthenticated and mismatched workspace requests before loading memory", async () => {
    const res = response() as unknown as Response;
    await expect(athenaMemoryController.listPersonal({} as Request, res)).rejects.toMatchObject({ statusCode: 401 });
    await expect(athenaMemoryController.listPersonal({ auth: actor, orgId: "foreign-org" } as unknown as Request, res))
      .rejects.toMatchObject({ statusCode: 403 });
    expect(list).not.toHaveBeenCalled();
  });
});
