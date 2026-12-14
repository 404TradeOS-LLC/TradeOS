import { Request, Response } from "express";
import { ZodError } from "zod";

// Follow-up sweep from #1427 (query params): the permit-task / fee-review
// list endpoints took ?projectId= and the CRM notes list took ?entityId=
// raw, so a malformed (non-UUID) value reached Prisma's UUID column and
// fell through to a generic 500. They must reject with the central Zod 400
// (a ZodError here; errorHandler maps it) before the service is called.
const mockPermitList = jest.fn(async () => ({ ok: "permit" }));
const mockFeeList = jest.fn(async () => ({ ok: "fee" }));
const mockListNotes = jest.fn(async () => [{ ok: "note" }]);

jest.mock("../modules/costbook/codes/permitTasks.service", () => ({
  CodesPermitTasksService: jest.fn().mockImplementation(() => ({ list: mockPermitList })),
}));
jest.mock("../modules/costbook/codes/feeReviews.service", () => ({
  CodesFeeReviewsService: jest.fn().mockImplementation(() => ({ list: mockFeeList })),
}));
jest.mock("../modules/crm/service", () => ({
  CrmService: jest.fn().mockImplementation(() => ({ listNotes: mockListNotes })),
}));
jest.mock("../modules/intelligence/service", () => ({
  ActivityTimelineService: jest.fn().mockImplementation(() => ({})),
}));
jest.mock("../backend/requestContext", () => ({
  requireOrgId: () => "f2f5503b-f40b-4c96-a041-140f185ee3ff",
  requirePermissions: () => ({ role: "admin", userId: "f2f5503b-f40b-4c96-a041-140f185ee3ff" }),
  requireRoles: () => ({ role: "admin", userId: "f2f5503b-f40b-4c96-a041-140f185ee3ff" }),
  requireAuthContext: () => ({ role: "admin", userId: "f2f5503b-f40b-4c96-a041-140f185ee3ff" }),
  requireOrgAdmin: () => ({ role: "admin", userId: "f2f5503b-f40b-4c96-a041-140f185ee3ff" }),
}));

import { codesFeeReviewsController } from "../backend/controllers/costbookCodesFeeReviews.controller";
import { codesPermitTasksController } from "../backend/controllers/costbookCodesPermitTasks.controller";
import { crmNotesController } from "../backend/controllers/crm.controller";

const VALID_ID = "f2f5503b-f40b-4c96-a041-140f185ee3ff";

function mockRes() {
  const res = { json: jest.fn(), status: jest.fn() } as unknown as Response & { json: jest.Mock };
  (res.status as jest.Mock).mockReturnValue(res);
  return res;
}

describe("malformed UUID query params (#1427 sweep)", () => {
  beforeEach(() => jest.clearAllMocks());

  it("permit-tasks list rejects a malformed projectId before the service", async () => {
    const req = { query: { projectId: "undefined" } } as unknown as Request;
    await expect(codesPermitTasksController.list(req, mockRes())).rejects.toBeInstanceOf(ZodError);
    expect(mockPermitList).not.toHaveBeenCalled();
  });

  it("permit-tasks list still requires projectId and accepts a well-formed UUID", async () => {
    await expect(
      codesPermitTasksController.list({ query: {} } as unknown as Request, mockRes())
    ).rejects.toMatchObject({ statusCode: 400 });
    const res = mockRes();
    await codesPermitTasksController.list({ query: { projectId: VALID_ID } } as unknown as Request, res);
    expect(mockPermitList).toHaveBeenCalledWith(expect.any(String), "admin", expect.any(String), VALID_ID);
    expect(res.json).toHaveBeenCalledWith({ ok: "permit" });
  });

  it("fee-reviews list rejects a malformed projectId before the service", async () => {
    const req = { query: { projectId: "undefined" } } as unknown as Request;
    await expect(codesFeeReviewsController.list(req, mockRes())).rejects.toBeInstanceOf(ZodError);
    expect(mockFeeList).not.toHaveBeenCalled();
  });

  it("fee-reviews list accepts a well-formed UUID", async () => {
    const res = mockRes();
    await codesFeeReviewsController.list({ query: { projectId: VALID_ID } } as unknown as Request, res);
    expect(mockFeeList).toHaveBeenCalledWith(expect.any(String), VALID_ID);
    expect(res.json).toHaveBeenCalledWith({ ok: "fee" });
  });

  it("crm notes list rejects a malformed entityId before the service", async () => {
    const req = { query: { entityType: "customer", entityId: "undefined" } } as unknown as Request;
    await expect(crmNotesController.list(req, mockRes())).rejects.toBeInstanceOf(ZodError);
    expect(mockListNotes).not.toHaveBeenCalled();
  });

  it("crm notes list accepts a well-formed UUID", async () => {
    const res = mockRes();
    await crmNotesController.list(
      { query: { entityType: "customer", entityId: VALID_ID } } as unknown as Request,
      res
    );
    expect(mockListNotes).toHaveBeenCalledWith(expect.any(String), "customer", VALID_ID);
    expect(res.json).toHaveBeenCalledWith([{ ok: "note" }]);
  });
});
