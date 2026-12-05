import { athenaObservabilityController } from "../backend/controllers/athenaObservability.controller";
import { getDailySpendStatus } from "../modules/athena-kernel/spendCap";

jest.mock("../modules/athena-kernel/spendCap", () => ({
  ...jest.requireActual("../modules/athena-kernel/spendCap"),
  getDailySpendStatus: jest.fn(),
}));

const spend = jest.mocked(getDailySpendStatus);

function request(role = "owner") {
  return {
    method: "GET",
    path: "/api/v1/athena/observability/daily-spend",
    orgId: "trusted-org",
    auth: { userId: "operator", orgId: "trusted-org", role },
    query: { orgId: "foreign-org" },
  } as unknown as Parameters<typeof athenaObservabilityController.overview>[0];
}

function readDailySpend(req: ReturnType<typeof request>, res: unknown) {
  return athenaObservabilityController.dailySpend(req, res as never);
}

describe("Athena observability daily spend", () => {
  const now = new Date("2026-12-05T12:00:00Z");

  beforeEach(() => {
    jest.replaceProperty(process, "env", {
      ...process.env,
      ATHENA_OBSERVABILITY_ENABLED: "true",
      ATHENA_KERNEL_ENABLED: "true",
      ATHENA_DRAFT_RESPONSES_ENABLED: "true",
      ATHENA_PROVIDER_MODE: "google",
      ATHENA_DAILY_SPEND_CAP_USD: "2.5",
      GEMINI_API_KEY: "synthetic-test-key",
    });
    jest.useFakeTimers({ now });
    spend.mockReset();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it("reports the runtime circuit breaker for the authenticated organization and UTC day", async () => {
    spend.mockResolvedValue({
      spentUsd: 2.6, capUsd: 2.5, reached: true, dayStartUtc: new Date("2026-12-05T00:00:00Z"),
    });
    const json = jest.fn();

    await readDailySpend(request(), { json });

    expect(spend).toHaveBeenCalledWith({ orgId: "trusted-org", capUsd: 2.5, now });
    expect(json).toHaveBeenCalledWith({
      state: "reached",
      estimatedSpendUsd: 2.6,
      capUsd: 2.5,
      resetsAt: "2026-12-06T00:00:00.000Z",
    });
  });

  it("does not query usage when real Gemini drafts are inactive", async () => {
    process.env.ATHENA_PROVIDER_MODE = "fake";
    const json = jest.fn();

    await readDailySpend(request("admin"), { json });

    expect(json).toHaveBeenCalledWith({ state: "inactive" });
    expect(spend).not.toHaveBeenCalled();
  });

  it("reports the existing zero-dollar Gemini stop as reached", async () => {
    process.env.ATHENA_DAILY_SPEND_CAP_USD = "0";
    spend.mockResolvedValue({
      spentUsd: 0, capUsd: 0, reached: true, dayStartUtc: new Date("2026-12-05T00:00:00Z"),
    });
    const json = jest.fn();

    await readDailySpend(request(), { json });

    expect(spend).toHaveBeenCalledWith({ orgId: "trusted-org", capUsd: 0, now });
    expect(json).toHaveBeenCalledWith(expect.objectContaining({ state: "reached", capUsd: 0 }));
  });

  it("keeps the feature disabled response ahead of the ledger", async () => {
    process.env.ATHENA_OBSERVABILITY_ENABLED = "false";

    await expect(readDailySpend(request(), { json: jest.fn() }))
      .rejects.toMatchObject({ statusCode: 404 });
    expect(spend).not.toHaveBeenCalled();
  });

  it("blocks a dispatcher from seeing organization-wide spend", async () => {
    await expect(readDailySpend(request("dispatcher"), { json: jest.fn() }))
      .rejects.toMatchObject({ statusCode: 403 });
    expect(spend).not.toHaveBeenCalled();
  });
});
