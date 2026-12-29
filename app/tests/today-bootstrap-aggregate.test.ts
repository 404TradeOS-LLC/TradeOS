// S094 Today bootstrap aggregate: role gating mirrors today-data.ts,
// per-section independent failure, job pagination cap, exact filters.
import {
  aggregateTodayBootstrap,
  type TodayBootstrapLoaders,
} from "../modules/today-bootstrap/aggregate";

const SUMMARY = {
  todayRangeUtc: { start: "2026-12-25T05:00:00.000Z", end: "2026-12-26T05:00:00.000Z" },
  weekRangeUtc: { start: "2026-12-21T05:00:00.000Z", end: "2026-12-28T05:00:00.000Z" },
  generatedAt: "2026-12-25T17:00:00.000Z",
};

function fakeLoaders(overrides: Partial<TodayBootstrapLoaders> = {}) {
  const calls: Record<string, unknown[]> = {};
  const record =
    <T,>(name: string, value: T) =>
    async (...args: unknown[]): Promise<T> => {
      (calls[name] ??= []).push(args);
      return value;
    };
  const loaders: TodayBootstrapLoaders = {
    settings: record("settings", { currentRole: "owner" }),
    dispatchSummary: record("dispatchSummary", SUMMARY),
    jobsPage: record("jobsPage", { items: [{ id: "j1" }], total: 1 }),
    assignedJobTasks: record("assignedJobTasks", []),
    organizationProjectTasks: record("organizationProjectTasks", []),
    proposalQueue: record("proposalQueue", { items: [], total: 0 }),
    estimateQueue: record("estimateQueue", { items: [], total: 0 }),
    dueBillingMilestones: record("dueBillingMilestones", []),
    invoiceQueue: record("invoiceQueue", { items: [], total: 0 }),
    athenaApprovals: record("athenaApprovals", []),
    scheduleConflicts: record("scheduleConflicts", { conflicts: [] }),
    ...overrides,
  };
  return { loaders, calls };
}

const OWNER = { userId: "u1", orgId: "org1", role: "owner" };
const TECH = { userId: "u2", orgId: "org1", role: "technician" };

describe("today bootstrap aggregate (S094)", () => {
  test("owner: every section ready, filters mirror loadTodayData", async () => {
    const { loaders, calls } = fakeLoaders();
    const result = await aggregateTodayBootstrap(OWNER, loaders, {
      athenaEnabled: true,
      now: new Date(SUMMARY.generatedAt),
    });
    for (const section of Object.values(result.sections)) {
      expect(section.state).toBe(
        section === result.sections.proposalsUnsigned ? "restricted" : "ready",
      );
    }
    // Schedule window: inclusive end boundary (end - 1ms).
    expect(calls.jobsPage[0]).toEqual([
      {
        scheduledFrom: SUMMARY.todayRangeUtc.start,
        scheduledTo: "2026-12-26T04:59:59.999Z",
        page: 1,
        pageSize: 100,
      },
    ]);
    // Overdue: needsAttention bounded by summary instant, no lower bound.
    expect(calls.jobsPage[1]).toEqual([
      { needsAttention: true, scheduledTo: SUMMARY.generatedAt, page: 1, pageSize: 100 },
    ]);
    // Stale proposals: unsigned + 14-day cutoff from generatedAt.
    expect(calls.proposalQueue[0]).toEqual([
      { unsigned: true, staleBefore: "2026-12-11T17:00:00.000Z", limit: 50 },
    ]);
    expect(calls.estimateQueue[0]).toEqual([{ statuses: ["draft", "ready"], limit: 50 }]);
    expect(calls.invoiceQueue[0]).toEqual([{ overdue: true, limit: 50 }]);
    expect(calls.athenaApprovals[0]).toEqual([{ status: "pending", limit: 200 }]);
    expect(calls.scheduleConflicts[0]).toEqual([
      { scheduledFrom: SUMMARY.todayRangeUtc.start, scheduledTo: SUMMARY.weekRangeUtc.end },
    ]);
    expect(calls.assignedJobTasks).toBeUndefined();
  });

  test("technician: commercial/approvals/conflicts restricted, assigned tasks only", async () => {
    const { loaders, calls } = fakeLoaders();
    const result = await aggregateTodayBootstrap(TECH, loaders, { athenaEnabled: true });
    expect(result.sections.tasks.state).toBe("ready");
    expect(calls.assignedJobTasks).toHaveLength(1);
    expect(calls.organizationProjectTasks).toBeUndefined();
    for (const name of [
      "proposals",
      "estimates",
      "billingMilestones",
      "invoices",
      "approvals",
      "conflicts",
    ] as const) {
      expect(result.sections[name].state).toBe("restricted");
    }
    // Restricted loaders never run (no widened exposure, no wasted reads).
    expect(calls.proposalQueue).toBeUndefined();
    expect(calls.invoiceQueue).toBeUndefined();
    expect(calls.athenaApprovals).toBeUndefined();
  });

  test("summary failure: job sections unavailable, independent sections still ready", async () => {
    const { loaders } = fakeLoaders({
      dispatchSummary: async () => {
        throw new Error("boom");
      },
    });
    const result = await aggregateTodayBootstrap(OWNER, loaders, { athenaEnabled: true });
    expect(result.sections.dispatchSummary.state).toBe("unavailable");
    expect(result.sections.schedule.state).toBe("unavailable");
    expect(result.sections.overdueJobs.state).toBe("unavailable");
    expect(result.sections.upcomingJobs.state).toBe("unavailable");
    expect(result.sections.conflicts.state).toBe("unavailable");
    expect(result.sections.tasks.state).toBe("ready");
    expect(result.sections.invoices.state).toBe("ready");
  });

  test("one section failure does not poison the rest; no error detail leaks", async () => {
    const { loaders } = fakeLoaders({
      invoiceQueue: async () => {
        throw new Error("secret db detail");
      },
    });
    const result = await aggregateTodayBootstrap(OWNER, loaders, { athenaEnabled: true });
    expect(result.sections.invoices).toEqual({ state: "unavailable" });
    expect(JSON.stringify(result)).not.toContain("secret db detail");
    expect(result.sections.proposals.state).toBe("ready");
  });

  test("job pagination caps at 500 and reports incomplete coverage", async () => {
    const { loaders, calls } = fakeLoaders({
      jobsPage: async (filters) => {
        (calls.jobsPage ??= []).push([filters]);
        return {
          items: Array.from({ length: 100 }, (_, i) => ({ id: `${filters.page}-${i}` })),
          total: 900,
        };
      },
    });
    const result = await aggregateTodayBootstrap(OWNER, loaders, { athenaEnabled: false });
    expect(result.sections.schedule.state).toBe("ready");
    if (result.sections.schedule.state === "ready") {
      expect(result.sections.schedule.data.items).toHaveLength(500);
      expect(result.sections.schedule.data.total).toBe(900);
      expect(result.sections.schedule.data.complete).toBe(false);
    }
    // Approvals restricted while Athena kernel is off, even for owner.
    expect(result.sections.approvals.state).toBe("restricted");
  });

  test("includeRecentUnsigned adds the unsigned proposal section", async () => {
    const { loaders, calls } = fakeLoaders();
    const result = await aggregateTodayBootstrap(OWNER, loaders, {
      athenaEnabled: true,
      includeRecentUnsigned: true,
    });
    expect(result.sections.proposalsUnsigned.state).toBe("ready");
    expect(calls.proposalQueue[1]).toEqual([{ unsigned: true, limit: 50 }]);
  });
});
