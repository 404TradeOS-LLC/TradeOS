import type { Request, Response } from "express";

const getByIdMock = jest.fn();
jest.mock("../modules/project-takeoff/service", () => ({
  ProjectTakeoffService: jest.fn().mockImplementation(() => ({ getById: getByIdMock })),
}));

import { athenaAssemblyAdvisoryController } from "../backend/controllers/athenaAssemblyAdvisory.controller";

const PROJECT_ID = "00000000-0000-4000-8000-0000000000aa";
const TAKEOFF_ID = "00000000-0000-4000-8000-0000000000bb";

function request(): Request {
  return {
    method: "POST",
    path: "/assembly-advisory/takeoff-line",
    orgId: "org-1",
    auth: { userId: "user-1", orgId: "org-1", role: "owner", canonicalRole: "owner" },
    body: { projectId: PROJECT_ID, takeoffId: TAKEOFF_ID, lineKey: "roof", query: "asphalt shingle roofing" },
  } as unknown as Request;
}

describe("issue #518 Athena assembly advisory controller", () => {
  const original = process.env.ATHENA_ASSEMBLY_ADVISORY_ENABLED;
  afterEach(() => {
    jest.clearAllMocks();
    if (original === undefined) delete process.env.ATHENA_ASSEMBLY_ADVISORY_ENABLED;
    else process.env.ATHENA_ASSEMBLY_ADVISORY_ENABLED = original;
  });

  it("404s while dark and never reads the takeoff", async () => {
    delete process.env.ATHENA_ASSEMBLY_ADVISORY_ENABLED;
    const res = { json: jest.fn() } as unknown as Response;
    await expect(
      athenaAssemblyAdvisoryController.takeoffLineSuggestions(request(), res),
    ).rejects.toMatchObject({ statusCode: 404 });
    expect(getByIdMock).not.toHaveBeenCalled();
    expect(res.json).not.toHaveBeenCalled();
  });

  it("when enabled, advises on the stored current-revision line, read-only", async () => {
    process.env.ATHENA_ASSEMBLY_ADVISORY_ENABLED = "true";
    getByIdMock.mockResolvedValue({
      currentRevision: 2,
      revisions: [
        { revision: 1, lines: [{ key: "roof", label: "Old roof", quantity: 10, unit: "SF", assemblyId: null }] },
        { revision: 2, lines: [{ key: "roof", label: "Roof", quantity: 2400, unit: "SF", assemblyId: null }] },
      ],
    });
    const res = { json: jest.fn() } as unknown as Response;
    await athenaAssemblyAdvisoryController.takeoffLineSuggestions(request(), res);
    expect(getByIdMock).toHaveBeenCalledWith(
      { orgId: "org-1", userId: "user-1" },
      PROJECT_ID,
      TAKEOFF_ID,
    );
    const payload = (res.json as jest.Mock).mock.calls[0][0];
    expect(payload.status).toBe("suggestions");
    expect(payload.askFirst).toBe(true);
    expect(payload.customerFacing).toBe(false);
    expect(payload.label).toBe("unverified — reference data, confirm before quoting");
    expect(
      payload.suggestions.some(
        (s: { templateId: string; previewQuantity: number }) =>
          s.templateId === "roof-asphalt-shingle" && s.previewQuantity === 24,
      ),
    ).toBe(true);
  });

  it("404s for a line key not on the current revision", async () => {
    process.env.ATHENA_ASSEMBLY_ADVISORY_ENABLED = "true";
    getByIdMock.mockResolvedValue({ currentRevision: 1, revisions: [{ revision: 1, lines: [] }] });
    const res = { json: jest.fn() } as unknown as Response;
    await expect(
      athenaAssemblyAdvisoryController.takeoffLineSuggestions(request(), res),
    ).rejects.toMatchObject({ statusCode: 404 });
  });
});
