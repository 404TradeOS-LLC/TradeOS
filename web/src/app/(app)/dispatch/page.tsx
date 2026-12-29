import type { Metadata } from "next";
import { DispatchFilterBar } from "@/components/dispatch/dispatch-filter-bar";
import { DispatchPagination } from "@/components/dispatch/dispatch-pagination";
import { ScheduleBoard, ScheduleModeNav, type ScheduleMode } from "@/components/dispatch/schedule-board";
import { DispatchSummaryStrip } from "@/components/dispatch/dispatch-summary-strip";
import { DispatchWorkQueueTable } from "@/components/dispatch/dispatch-work-queue-table";
import { CrewGroupsPanel } from "@/components/dispatch/crew-groups-panel";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import {
  ApiClientError,
  listCrewGroups,
  listJobsForDispatch,
  listOrganizationProjectTasks,
  listOrganizationSiteVisits,
  toInclusiveEndBoundary,
  type CrewGroup,
  type DispatchJob,
  type DispatchJobListParams,
  type DispatchSummary,
  type OrganizationProjectTask,
  type OrganizationSiteVisit,
} from "@/lib/api";
import { getCachedDispatchSummary, getCachedOrganizationSettings } from "@/lib/cached-org-reads";
import { taskDueWindow } from "@/lib/dispatch-schedule";
import { getSessionToken } from "@/lib/session";
import { canCaptureSiteVisit } from "@/lib/site-visit-continuity";

export const metadata: Metadata = {
  title: "Schedule | TradeOS",
  description: "Schedule and dispatch real Jobs using organization-timezone windows, technician assignments, and the existing conflict engine.",
};

const PAGE_SIZE = 25;
const BOARD_PAGE_SIZE = 100;

interface DispatchSearchParams {
  mode?: string;
  view?: string;
  status?: string;
  scheduled?: string;
  assigned?: string;
  q?: string;
  page?: string;
}

function toErrorMessage(error: unknown, fallback: string) {
  if (error instanceof ApiClientError) return error.message || fallback;
  return fallback;
}

function buildDispatchHref(query: DispatchSearchParams, overrides: Partial<DispatchSearchParams>): string {
  const merged = { ...query, ...overrides };
  const params = new URLSearchParams();
  if (merged.mode && merged.mode !== "day") params.set("mode", merged.mode);
  if (merged.view) params.set("view", merged.view);
  if (merged.status) params.set("status", merged.status);
  if (merged.scheduled && merged.scheduled !== "all") params.set("scheduled", merged.scheduled);
  if (merged.assigned && merged.assigned !== "all") params.set("assigned", merged.assigned);
  if (merged.q) params.set("q", merged.q);
  if (merged.page && merged.page !== "1") params.set("page", merged.page);
  const qs = params.toString();
  return qs ? `/dispatch?${qs}` : "/dispatch";
}

function resolveScheduleMode(query: DispatchSearchParams): ScheduleMode | null {
  const queueRequested = Boolean(query.view || query.status || query.scheduled || query.assigned || query.q || query.page);
  if (queueRequested) return null;
  if (query.mode === "week") return "week";
  if (query.mode === "crew") return "crew";
  return "day";
}

export default async function DispatchPage({ searchParams }: { searchParams: Promise<DispatchSearchParams> }) {
  const [token, query] = await Promise.all([getSessionToken(), searchParams]);
  const scheduleMode = resolveScheduleMode(query);

  let summary: DispatchSummary | null = null;
  let loadError: string | null = null;
  let canManageInvoiceReadiness = false;
  // Same manager set the jobs service enforces (MANAGER_ROLES).
  let canManageSchedule = false;
  let canCaptureSiteVisits = false;
  let crewGroups: CrewGroup[] = [];
  let crewGroupsError: string | null = null;
  let crewSiteVisits: OrganizationSiteVisit[] = [];
  let canManageCrewGroups = false;

  let scheduledJobs: DispatchJob[] = [];
  let scheduledTotal = 0;
  let datedTasks: OrganizationProjectTask[] = [];
  let scheduledSiteVisits: OrganizationSiteVisit[] = [];
  let boardRange: { start: string; end: string } | null = null;
  let unscheduledJobs: DispatchJob[] = [];
  let unscheduledTotal = 0;

  if (!token) {
    loadError = "You need to be signed in to view the schedule workspace.";
  } else {
    try {
      const [dispatchSummary, settings] = await Promise.all([getCachedDispatchSummary(token), getCachedOrganizationSettings(token)]);
      summary = dispatchSummary;
      canManageInvoiceReadiness = ["owner", "admin", "dispatcher"].includes(settings.currentRole);
      canManageSchedule = canManageInvoiceReadiness;
      canManageCrewGroups = canManageInvoiceReadiness;
      canCaptureSiteVisits = canCaptureSiteVisit(settings.currentRole);

      if (scheduleMode) {
        const range = scheduleMode === "day" ? dispatchSummary.todayRangeUtc : dispatchSummary.weekRangeUtc;
        boardRange = range;
        const scheduledTo = toInclusiveEndBoundary(range.end);
        const [scheduledResult, unscheduledResult] = await Promise.all([
          listJobsForDispatch(token, {
            scheduledFrom: range.start,
            scheduledTo,
            page: 1,
            pageSize: BOARD_PAGE_SIZE,
          }),
          listJobsForDispatch(token, {
            status: "unscheduled",
            page: 1,
            pageSize: BOARD_PAGE_SIZE,
          }),
        ]);

        scheduledJobs = scheduledResult.items;
        scheduledTotal = scheduledResult.total;
        {
          // Dated tasks belong on the calendar in every board mode
          // (week #1396; day/crew so "nothing scheduled" is never false). A task-feed
          // failure must not blank the whole board, so it degrades to
          // jobs-only rather than failing the page.
          try {
            // Task due dates are date-only values stored at UTC midnight,
            // so the query window must be the visible local dates in that
            // representation — the instant bounds would exclude tasks due
            // on the first visible date west of UTC.
            const dueWindow = taskDueWindow(range.start, range.end, dispatchSummary.timezone.value);
            datedTasks = await listOrganizationProjectTasks(token, {
              limit: 50,
              dueFrom: dueWindow.dueFrom,
              dueTo: dueWindow.dueTo,
            });
          } catch {
            datedTasks = [];
          }
          // Scheduled site visits belong on the week calendar too (#1401).
          // scheduledAt is a true instant, so the window is the range
          // instants themselves (inclusive end via toInclusiveEndBoundary,
          // matching jobs). A visit-feed failure degrades to no visits
          // rather than failing the page, same as the task feed.
          try {
            scheduledSiteVisits = await listOrganizationSiteVisits(token, {
              limit: 100,
              scheduledFrom: range.start,
              scheduledTo: toInclusiveEndBoundary(range.end),
            });
          } catch {
            scheduledSiteVisits = [];
          }
        }
        unscheduledJobs = unscheduledResult.items;
        unscheduledTotal = unscheduledResult.total;
        // Crew-group management lives with the Week-by-crew board it
        // feeds, not buried under the queue. Manager-only data; a load
        // failure degrades to the panel's error state.
        if (scheduleMode === "crew" && canManageCrewGroups) {
          try {
            crewGroups = await listCrewGroups(token);
          } catch (error) {
            crewGroupsError = toErrorMessage(error, "Unable to load crew groups.");
          }
          crewSiteVisits = scheduledSiteVisits;
        }
      }
    } catch (error) {
      loadError = toErrorMessage(error, "Unable to load scheduling data from the backend.");
    }
  }

  const requestedPage = Number.parseInt(query.page ?? "1", 10);
  const page = Number.isFinite(requestedPage) && requestedPage > 0 ? requestedPage : 1;
  const view = query.view === "all" || query.view === "invoice-ready" ? query.view : "attention";

  const params: DispatchJobListParams = { page, pageSize: PAGE_SIZE };
  if (!scheduleMode) {
    if (view === "attention") params.needsAttention = true;
    if (view === "invoice-ready") {
      params.status = "completed";
      params.readyForInvoice = false;
    }
    if (query.status) params.status = query.status;
    if (query.q) params.search = query.q;
    if (query.assigned === "unassigned") params.unassigned = true;
    if (query.assigned === "assigned") params.unassigned = false;

    if (summary && query.scheduled === "today") {
      params.scheduledFrom = summary.todayRangeUtc.start;
      params.scheduledTo = toInclusiveEndBoundary(summary.todayRangeUtc.end);
    } else if (summary && query.scheduled === "week") {
      params.scheduledFrom = summary.weekRangeUtc.start;
      params.scheduledTo = toInclusiveEndBoundary(summary.weekRangeUtc.end);
    }
  }

  let jobs: Awaited<ReturnType<typeof listJobsForDispatch>>["items"] = [];
  let total = 0;

  if (token && !loadError && !scheduleMode) {
    try {
      const result = await listJobsForDispatch(token, params);
      jobs = result.items;
      total = result.total;
    } catch (error) {
      loadError = toErrorMessage(error, "Unable to load jobs from the backend.");
    }
  }

  const isFiltered = Boolean(
    view !== "all" ||
      query.status ||
      query.q ||
      (query.assigned && query.assigned !== "all") ||
      (query.scheduled && query.scheduled !== "all") ||
      page > 1
  );

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        dataTour="tour-job"
        title="Schedule"
        description="Plan real Jobs, technician assignments, and dispatch timing from one workspace. Schedule writes stay on the existing conflict-aware Job contract."
      />

      <ScheduleModeNav mode={scheduleMode ?? (view === "attention" ? "attention" : "queue")} />

      {loadError ? (
        <EmptyState title="Couldn't load schedule data" description={loadError} />
      ) : scheduleMode && summary ? (
        <>
        <ScheduleBoard
          mode={scheduleMode}
          scheduledJobs={scheduledJobs}
          scheduledTotal={scheduledTotal}
          datedTasks={datedTasks}
          scheduledSiteVisits={scheduledSiteVisits}
          rangeStart={boardRange?.start}
          rangeEnd={boardRange?.end}
          unscheduledJobs={unscheduledJobs}
          unscheduledTotal={unscheduledTotal}
          timezone={summary.timezone.value}
          canManageInvoiceReadiness={canManageInvoiceReadiness}
          canManageSchedule={canManageSchedule}
          canCaptureSiteVisits={canCaptureSiteVisits}
        />
        {scheduleMode === "crew" && canManageCrewGroups ? (
          <CrewGroupsPanel initialGroups={crewGroups} loadError={crewGroupsError} jobs={[...scheduledJobs, ...unscheduledJobs.filter((job) => !scheduledJobs.some((s) => s.id === job.id))]} siteVisits={crewSiteVisits} />
        ) : null}
        </>
      ) : (
        <>
          {summary ? <DispatchSummaryStrip summary={summary} /> : null}
          <DispatchFilterBar view={view} status={query.status} scheduled={query.scheduled} assigned={query.assigned} q={query.q} />
          <DispatchWorkQueueTable
            jobs={jobs}
            isFiltered={isFiltered}
            total={total}
            timezone={summary?.timezone.value ?? "UTC"}
            canManageInvoiceReadiness={canManageInvoiceReadiness}
            canManageSchedule={canManageSchedule}
          />
          <DispatchPagination
            page={page}
            pageSize={PAGE_SIZE}
            total={total}
            buildHref={(targetPage) => buildDispatchHref(query, { page: String(targetPage) })}
          />
        </>
      )}
    </div>
  );
}
