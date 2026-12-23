const runSupplierPriceSyncJob = jest.fn();
jest.mock("../modules/supplier-integration/worker", () => ({ runSupplierPriceSyncJob }));
// S077 run ledger: recording is injected/asserted explicitly below; the
// default must not attempt a real database session in unit tests.
jest.mock("../modules/operations/jobRuns", () => ({
  recordBackgroundJobRun: jest.fn().mockResolvedValue(undefined),
}));

const scheduledTask = { stop: jest.fn() };
const cronValidate = jest.fn().mockReturnValue(true);
const cronSchedule = jest.fn().mockReturnValue(scheduledTask);
jest.mock("node-cron", () => ({ validate: cronValidate, schedule: cronSchedule }));

import {
  parseSupplierPriceSyncJobSpecs,
  runSupplierPriceSyncJobs,
  startSupplierPriceSyncScheduler,
} from "../modules/supplier-integration/scheduler";

const validSpec = {
  orgId: "00000000-0000-0000-0000-000000000001",
  userId: "00000000-0000-0000-0000-000000000002",
  supplierId: "00000000-0000-0000-0000-000000000003",
  label: "Acme",
};

describe("parseSupplierPriceSyncJobSpecs", () => {
  it("returns an empty array when unset or blank", () => {
    expect(parseSupplierPriceSyncJobSpecs(undefined)).toEqual([]);
    expect(parseSupplierPriceSyncJobSpecs("   ")).toEqual([]);
  });

  it("parses a valid JSON array of job specs", () => {
    expect(parseSupplierPriceSyncJobSpecs(JSON.stringify([validSpec]))).toEqual([validSpec]);
  });

  it("rejects malformed JSON", () => {
    expect(() => parseSupplierPriceSyncJobSpecs("not json")).toThrow("must be valid JSON");
  });

  it("rejects a spec missing required fields", () => {
    expect(() => parseSupplierPriceSyncJobSpecs(JSON.stringify([{ orgId: "not-a-uuid" }]))).toThrow("malformed");
  });
});

describe("runSupplierPriceSyncJobs", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("runs every spec and isolates failures from one another", async () => {
    const secondSpec = { ...validSpec, supplierId: "00000000-0000-0000-0000-000000000004", label: "Beta" };
    runSupplierPriceSyncJob
      .mockRejectedValueOnce(new Error("Background job identity must have an active organization membership"))
      .mockResolvedValueOnce({ proposed: 2, skipped: 1 });

    const recordRun = jest.fn().mockResolvedValue(undefined);
    const outcomes = await runSupplierPriceSyncJobs([validSpec, secondSpec], {
      recordRun: recordRun as never,
      feedConfigured: () => true,
    });

    expect(outcomes).toEqual([
      expect.objectContaining({ spec: validSpec, status: "terminal_failure", failureCode: "background_identity_invalid", error: "background_identity_invalid", attempt: 1, nextAttemptAt: null }),
      expect.objectContaining({ spec: secondSpec, status: "succeeded", result: { proposed: 2, skipped: 1 }, attempt: 1 }),
    ]);
    expect(runSupplierPriceSyncJob).toHaveBeenCalledTimes(2);
    // S077 run ledger: one row per spec with outcome + correlation.
    expect(recordRun).toHaveBeenCalledTimes(2);
    expect(recordRun).toHaveBeenCalledWith(expect.objectContaining({
      jobName: "supplier-price-sync", status: "terminal_failure", triggerSource: "cron",
    }));
    expect(recordRun).toHaveBeenCalledWith(expect.objectContaining({
      jobName: "supplier-price-sync", status: "succeeded", counts: { proposed: 2, skipped: 1 },
    }));
  });

  it("records skipped_unconfigured instead of a silent no-op success", async () => {
    runSupplierPriceSyncJob.mockResolvedValueOnce({ proposed: 0, skipped: 0 });
    const recordRun = jest.fn().mockResolvedValue(undefined);
    const outcomes = await runSupplierPriceSyncJobs([validSpec], {
      recordRun: recordRun as never,
      feedConfigured: () => false,
      triggerSource: "operator",
      triggeredByUserId: "operator-1",
    });
    expect(outcomes[0].status).toBe("succeeded");
    expect(recordRun).toHaveBeenCalledWith(expect.objectContaining({
      status: "skipped_unconfigured", failureCode: "feed_unconfigured",
      triggerSource: "operator", triggeredByUserId: "operator-1",
    }));
  });
});

describe("startSupplierPriceSyncScheduler", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    cronValidate.mockReturnValue(true);
    delete process.env.SUPPLIER_PRICE_SYNC_CRON_SCHEDULE;
    delete process.env.SUPPLIER_PRICE_SYNC_JOBS;
  });

  it("no-ops when no schedule or job specs are configured", () => {
    expect(startSupplierPriceSyncScheduler({ jobSpecs: [validSpec] })).toBeUndefined();
    expect(startSupplierPriceSyncScheduler({ schedule: "0 * * * *" })).toBeUndefined();
    expect(cronSchedule).not.toHaveBeenCalled();
  });

  it("throws on an invalid cron expression instead of silently failing", () => {
    cronValidate.mockReturnValue(false);
    expect(() =>
      startSupplierPriceSyncScheduler({ schedule: "not a cron expression", jobSpecs: [validSpec] })
    ).toThrow("not a valid cron expression");
  });

  it("schedules the job and runs every spec on each tick", async () => {
    const task = startSupplierPriceSyncScheduler({ schedule: "0 * * * *", jobSpecs: [validSpec] });

    expect(task).toBe(scheduledTask);
    expect(cronSchedule).toHaveBeenCalledWith("0 * * * *", expect.any(Function));

    runSupplierPriceSyncJob.mockResolvedValue({ proposed: 1, skipped: 0 });
    const tickFn = cronSchedule.mock.calls[0][1] as () => void;
    tickFn();
    await Promise.resolve();
    await Promise.resolve();

    expect(runSupplierPriceSyncJob).toHaveBeenCalledWith(validSpec);
  });

  it("reports outcomes via onTick", async () => {
    const onTick = jest.fn();
    startSupplierPriceSyncScheduler({ schedule: "0 * * * *", jobSpecs: [validSpec], onTick });

    runSupplierPriceSyncJob.mockResolvedValue({ proposed: 0, skipped: 0 });
    const tickFn = cronSchedule.mock.calls[0][1] as () => void;
    tickFn();
    await new Promise((resolve) => setImmediate(resolve));

    expect(onTick).toHaveBeenCalledWith([expect.objectContaining({ spec: validSpec, result: { proposed: 0, skipped: 0 }, status: "succeeded", attempt: 1 })]);
  });
});
