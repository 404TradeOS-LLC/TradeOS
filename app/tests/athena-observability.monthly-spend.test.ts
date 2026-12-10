import type { Request, Response } from "express";
import { athenaObservabilityController } from "../backend/controllers/athenaObservability.controller";
import { getMonthlySpendStatus } from "../modules/athena-kernel/spendCap";

jest.mock("../modules/athena-kernel/spendCap", () => ({
  ...jest.requireActual("../modules/athena-kernel/spendCap"),
  getMonthlySpendStatus: jest.fn(),
}));

const spend = jest.mocked(getMonthlySpendStatus);
const now = new Date("2026-12-20T12:00:00Z");

function read(role: string, json: jest.Mock) {
  return athenaObservabilityController.monthlySpend({
    method: "GET", path: "/api/v1/athena/observability/monthly-spend",
    orgId: "trusted", auth: { orgId: "trusted", userId: "operator", role },
    query: { orgId: "foreign" },
  } as unknown as Request, { json } as unknown as Response);
}

describe("Athena monthly spend visibility", () => {
  beforeEach(() => {
    jest.replaceProperty(process, "env", {
      ...process.env, ATHENA_OBSERVABILITY_ENABLED: "true", ATHENA_KERNEL_ENABLED: "true",
      ATHENA_DRAFT_RESPONSES_ENABLED: "true", ATHENA_PROVIDER_MODE: "google", GEMINI_API_KEY: "synthetic",
    });
    jest.useFakeTimers({ now });
    spend.mockReset();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it("returns the signed-in workspace's estimate and UTC reset", async () => {
    process.env.ATHENA_MONTHLY_SPEND_CAP_USD = "2.5";
    spend.mockResolvedValue({ spentUsd: 2.6, capUsd: 2.5, reached: true });
    const json = jest.fn();
    await read("owner", json);
    expect(spend).toHaveBeenCalledWith({ orgId: "trusted", capUsd: 2.5, now });
    expect(json).toHaveBeenCalledWith({
      state: "reached", estimatedSpendUsd: 2.6, capUsd: 2.5, resetsAt: "2027-01-01T00:00:00.000Z",
    });
  });

  it.each([["", "unconfigured"], ["invalid", "invalid"]])("exposes a %s configuration without reading the ledger", async (raw, state) => {
    process.env.ATHENA_MONTHLY_SPEND_CAP_USD = raw;
    const json = jest.fn();
    await read("admin", json);
    expect(json).toHaveBeenCalledWith({ state });
    expect(spend).not.toHaveBeenCalled();
  });

  it("respects existing owner/admin and observability gates", async () => {
    await expect(read("dispatcher", jest.fn())).rejects.toMatchObject({ statusCode: 403 });
    process.env.ATHENA_OBSERVABILITY_ENABLED = "false";
    await expect(read("owner", jest.fn())).rejects.toMatchObject({ statusCode: 404 });
    expect(spend).not.toHaveBeenCalled();
  });
});
