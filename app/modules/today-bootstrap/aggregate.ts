// S094 Today bootstrap aggregate (prep Dec 25, 2026 — local, unpushed).
//
// Why: rendered Today p50 sat at ~2637/2511 ms vs the 2500 ms budget
// (retained run 51603340965) after round-3 pool widening. The remaining
// cost is fan-out width: ~14 authenticated GETs each pay auth
// resolution + a request-scoped RLS transaction and queue on
// single-connection pools. This aggregate collapses the queue reads
// into ONE authenticated request / ONE RLS transaction, running the
// exact same service calls loadTodayData (web/src/lib/today-data.ts)
// fires today, sequentially, each section savepoint-isolated so one
// failing source marks only itself unavailable — the same
// independent-failure semantics Today renders per source today.
// Budgets/sample floors unchanged; no Today content change intended:
// section payloads are the individual endpoints' payloads verbatim.
//
// This module is pure orchestration (injectable loaders) so it is
// unit-testable without the service graph; service.ts wires the real
// services. Role gating mirrors today-data.ts exactly (which is
// stricter than some controllers, e.g. commercial queues stay hidden
// from field roles even though billing.read would allow the raw
// queue endpoints) — the aggregate must never widen exposure.
import {
  hasPermission,
  normalizeRole,
  type EstimateStatus,
} from "../../domain/contracts";

export type TodaySection<T> =
  | { state: "ready"; data: T }
  | { state: "unavailable" }
  | { state: "restricted" };

export interface TodayBootstrapActor {
  userId: string;
  orgId: string;
  role: string;
}

export interface DispatchSummaryLike {
  todayRangeUtc: { start: string; end: string };
  weekRangeUtc: { start: string; end: string };
  generatedAt: string;
}

export interface JobPageLike {
  items: unknown[];
  total: number;
}

export interface TodayBootstrapLoaders {
  settings: () => Promise<unknown>;
  dispatchSummary: () => Promise<DispatchSummaryLike>;
  /** One page of the dispatch job list; aggregate pages to the 500 cap. */
  jobsPage: (filters: {
    scheduledFrom?: string;
    scheduledTo?: string;
    needsAttention?: boolean;
    page: number;
    pageSize: number;
  }) => Promise<JobPageLike>;
  assignedJobTasks: (limit: number) => Promise<unknown>;
  organizationProjectTasks: (limit: number) => Promise<unknown>;
  proposalQueue: (filters: {
    unsigned: true;
    staleBefore?: string;
    limit: number;
  }) => Promise<unknown>;
  estimateQueue: (filters: {
    statuses: EstimateStatus[];
    limit: number;
  }) => Promise<unknown>;
  dueBillingMilestones: (limit: number) => Promise<unknown>;
  invoiceQueue: (filters: { overdue: true; limit: number }) => Promise<unknown>;
  athenaApprovals: (filters: { status: "pending"; limit: number }) => Promise<unknown>;
  scheduleConflicts: (filters: {
    scheduledFrom: string;
    scheduledTo: string;
  }) => Promise<unknown>;
}

export interface TodayBootstrapOptions {
  includeRecentUnsigned?: boolean;
  /** Athena kernel enabled (capabilities); approvals section gate. */
  athenaEnabled: boolean;
  now?: Date;
}

export type SectionRunner = <T>(name: string, run: () => Promise<T>) => Promise<T>;

const LIMIT = 50;
const JOB_PAGE_LIMIT = 5;
const JOB_PAGE_SIZE = 100;
// Mirrors STALE_PROPOSAL_DAYS in web needs-attention-model.ts.
const STALE_PROPOSAL_DAYS = 14;

function inclusiveEndBoundary(exclusiveEndIso: string): string {
  return new Date(new Date(exclusiveEndIso).getTime() - 1).toISOString();
}

export interface JobSectionData {
  items: unknown[];
  total: number;
  complete: boolean;
}

export async function aggregateTodayBootstrap(
  actor: TodayBootstrapActor,
  loaders: TodayBootstrapLoaders,
  options: TodayBootstrapOptions,
  runSection: SectionRunner = (_name, run) => run(),
) {
  const canonicalRole = normalizeRole(actor.role);
  const field = canonicalRole === "technician";
  const manager = hasPermission(actor.role, "dispatch.manage");
  const owner = canonicalRole === "owner" || canonicalRole === "admin";
  const commercial = !field && hasPermission(actor.role, "crm.write");
  const billing = commercial && hasPermission(actor.role, "billing.write");
  const generatedAt = (options.now ?? new Date()).toISOString();
  const staleBefore = new Date(
    Date.parse(generatedAt) - STALE_PROPOSAL_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();

  async function section<T>(
    name: string,
    allowed: boolean,
    run: () => Promise<T>,
  ): Promise<TodaySection<T>> {
    if (!allowed) return { state: "restricted" };
    try {
      return { state: "ready", data: await runSection(name, run) };
    } catch {
      // No error detail crosses the aggregate boundary; Today renders
      // the same per-source "could not load" state as a failed GET.
      return { state: "unavailable" };
    }
  }

  async function allJobPages(filters: {
    scheduledFrom?: string;
    scheduledTo?: string;
    needsAttention?: boolean;
  }): Promise<JobSectionData> {
    const items: unknown[] = [];
    let page = 1;
    let total = 0;
    do {
      const response = await loaders.jobsPage({
        ...filters,
        page,
        pageSize: JOB_PAGE_SIZE,
      });
      items.push(...response.items);
      total = response.total;
      page++;
      if (response.items.length === 0) break;
    } while (items.length < total && page <= JOB_PAGE_LIMIT);
    return { items, total, complete: items.length >= total };
  }

  // Settings + summary first: summary ranges bound the job sections,
  // exactly as loadTodayData sequences them. Sequential throughout —
  // one connection, no intra-transaction query concurrency.
  const settings = await section("settings", true, loaders.settings);
  const dispatchSummary = await section(
    "dispatchSummary",
    true,
    loaders.dispatchSummary,
  );
  const summary = dispatchSummary.state === "ready" ? dispatchSummary.data : null;

  const schedule = summary
    ? await section("schedule", true, () =>
        allJobPages({
          scheduledFrom: summary.todayRangeUtc.start,
          scheduledTo: inclusiveEndBoundary(summary.todayRangeUtc.end),
        }),
      )
    : ({ state: "unavailable" } as TodaySection<JobSectionData>);
  const overdueJobs = summary
    ? await section("jobs-overdue", true, () =>
        allJobPages({ needsAttention: true, scheduledTo: summary.generatedAt }),
      )
    : ({ state: "unavailable" } as TodaySection<JobSectionData>);
  const upcomingJobs = summary
    ? await section("upcoming", true, () =>
        Date.parse(summary.todayRangeUtc.end) >= Date.parse(summary.weekRangeUtc.end)
          ? Promise.resolve({ items: [], total: 0, complete: true })
          : allJobPages({
              scheduledFrom: summary.todayRangeUtc.end,
              scheduledTo: inclusiveEndBoundary(summary.weekRangeUtc.end),
            }),
      )
    : ({ state: "unavailable" } as TodaySection<JobSectionData>);

  const tasks = await section("tasks", commercial || field, () =>
    field
      ? loaders.assignedJobTasks(LIMIT)
      : loaders.organizationProjectTasks(LIMIT),
  );
  const proposals = await section("proposals", commercial, () =>
    loaders.proposalQueue({ unsigned: true, staleBefore, limit: LIMIT }),
  );
  const proposalsUnsigned = options.includeRecentUnsigned
    ? await section("proposals-unsigned", commercial, () =>
        loaders.proposalQueue({ unsigned: true, limit: LIMIT }),
      )
    : ({ state: "restricted" } as TodaySection<unknown>);
  const estimates = await section("estimates", commercial, () =>
    loaders.estimateQueue({ statuses: ["draft", "ready"], limit: LIMIT }),
  );
  const billingMilestones = await section("billing-milestones", billing, () =>
    loaders.dueBillingMilestones(LIMIT),
  );
  const invoices = await section("invoices", billing, () =>
    loaders.invoiceQueue({ overdue: true, limit: LIMIT }),
  );
  const approvals = await section(
    "approvals",
    owner && options.athenaEnabled,
    () => loaders.athenaApprovals({ status: "pending", limit: 200 }),
  );
  const conflicts =
    manager && summary
      ? await section("conflicts", true, () =>
          loaders.scheduleConflicts({
            scheduledFrom: summary.todayRangeUtc.start,
            scheduledTo: summary.weekRangeUtc.end,
          }),
        )
      : manager
        ? ({ state: "unavailable" } as TodaySection<unknown>)
        : ({ state: "restricted" } as TodaySection<unknown>);

  return {
    generatedAt,
    sections: {
      settings,
      dispatchSummary,
      schedule,
      overdueJobs,
      upcomingJobs,
      tasks,
      proposals,
      proposalsUnsigned,
      estimates,
      billingMilestones,
      invoices,
      approvals,
      conflicts,
    },
  };
}
