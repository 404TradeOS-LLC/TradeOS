import { Request, Response } from "express";

const getSuggestionMock = jest.fn();
const listVersionsMock = jest.fn();
const listAuditMock = jest.fn();
const createPolicyMock = jest.fn();
const activatePolicyMock = jest.fn();
const rollbackPolicyMock = jest.fn();
const applyToEstimateMock = jest.fn();

jest.mock("../modules/pricing-policy/service", () => ({
  PricingPolicyService: jest.fn().mockImplementation(() => ({
    getSuggestion: getSuggestionMock,
    listVersions: listVersionsMock,
    listAudit: listAuditMock,
    createPolicy: createPolicyMock,
    activatePolicy: activatePolicyMock,
    rollbackPolicy: rollbackPolicyMock,
    applyToEstimate: applyToEstimateMock,
  })),
}));

import { pricingPolicyController } from "../backend/controllers/pricingPolicy.controller";

const POLICY_ID = "550e8400-e29b-41d4-a716-446655440000";

function buildResponse() {
  return {
    status: jest.fn().mockReturnThis(),
    json: jest.fn().mockReturnThis(),
  } as unknown as Response & { status: jest.Mock; json: jest.Mock };
}

function buildRequest(role: string | null, body: unknown = {}) {
  return {
    body,
    params: { id: POLICY_ID },
    orgId: role ? "org-1" : undefined,
    auth: role ? { userId: "user-1", orgId: "org-1", role, canonicalRole: role } : undefined,
  } as unknown as Request;
}

describe("pricingPolicyController", () => {
  beforeEach(() => jest.clearAllMocks());

  it("passes the session actor (never body org/role) to the service", async () => {
    createPolicyMock.mockResolvedValue({ id: POLICY_ID, version: 1 });
    const res = buildResponse();
    await pricingPolicyController.create(
      buildRequest("owner", { mode: "markup", markupPct: 25, overheadPct: 10, activate: true }),
      res,
    );
    expect(createPolicyMock).toHaveBeenCalledWith(
      { userId: "user-1", orgId: "org-1", role: "owner" },
      { mode: "markup", markupPct: 25, overheadPct: 10, activate: true },
    );
    expect(res.status).toHaveBeenCalledWith(201);
  });

  it.each([
    { mode: "markup", markupPct: -1 },
    { mode: "targetMargin", targetMarginPct: 100 },
    { mode: "markup", markupPct: 20, overheadPct: -1 },
    { mode: "markup" },
    { mode: "markup", markupPct: 20, targetMarginPct: 30 },
    { mode: "markup", markupPct: 20, taxPct: 7 },
    // Rounds to 100.00 in numeric(5,2): a 400 here, never a stored
    // value tripping the column CHECK as a 500.
    { mode: "targetMargin", targetMarginPct: 99.995 },
    { mode: "markup", markupPct: 999.995 },
    { mode: "markup", markupPct: 20, overheadPct: 999.995 },
    // Non-number JSON values must reject, never coerce to 0:
    // null/"" /false would otherwise activate a silent 0% policy.
    { mode: "markup", markupPct: null, activate: true },
    { mode: "markup", markupPct: "" },
    { mode: "markup", markupPct: false },
    { mode: "markup", markupPct: "20" },
    { mode: "targetMargin", targetMarginPct: null },
    { mode: "markup", markupPct: 20, overheadPct: null },
  ])("rejects invalid create body %j before the service", async (body) => {
    await expect(pricingPolicyController.create(buildRequest("owner", body), buildResponse())).rejects.toThrow();
    expect(createPolicyMock).not.toHaveBeenCalled();
  });

  it("unauthenticated requests are 401", async () => {
    await expect(pricingPolicyController.getSuggestion(buildRequest(null), buildResponse())).rejects.toMatchObject({
      statusCode: 401,
    });
    expect(getSuggestionMock).not.toHaveBeenCalled();
  });

  it("technician cannot apply a policy (crm.write gate); dispatcher can", async () => {
    await expect(
      pricingPolicyController.applyToEstimate(buildRequest("technician", { policyId: POLICY_ID }), buildResponse()),
    ).rejects.toMatchObject({ statusCode: 403 });
    expect(applyToEstimateMock).not.toHaveBeenCalled();

    applyToEstimateMock.mockResolvedValue({ id: "estimate-1" });
    const res = buildResponse();
    await pricingPolicyController.applyToEstimate(buildRequest("dispatcher", { policyId: POLICY_ID }), res);
    expect(applyToEstimateMock).toHaveBeenCalledWith(
      { userId: "user-1", orgId: "org-1", role: "dispatcher" },
      POLICY_ID,
      POLICY_ID,
    );
    expect(res.json).toHaveBeenCalledWith({ id: "estimate-1" });
  });

  it("rollback parses optional effectiveFrom and returns 201", async () => {
    rollbackPolicyMock.mockResolvedValue({ id: POLICY_ID, version: 3 });
    const res = buildResponse();
    await pricingPolicyController.rollback(buildRequest("admin", {}), res);
    expect(rollbackPolicyMock).toHaveBeenCalledWith(
      { userId: "user-1", orgId: "org-1", role: "admin" },
      POLICY_ID,
      {},
    );
    expect(res.status).toHaveBeenCalledWith(201);
  });
});
