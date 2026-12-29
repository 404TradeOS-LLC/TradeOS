import Link from "next/link";
import { CalendarClock } from "lucide-react";
import { DispatchJobActions } from "@/components/dispatch/dispatch-job-actions";
import { AssignedTechnicians } from "@/components/shared/assigned-technicians";
import { StatusBadge } from "@/components/shared/status-badge";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import type { DispatchJob, OrganizationProjectTask, OrganizationSiteVisit } from "@/lib/api";
import { dayKeyLabel, groupWeekEntries, taskDueDateKey, type JobDayEntry } from "@/lib/dispatch-schedule";
import { formatScheduleInZone } from "@/lib/document-workflow";
import { buildSiteVisitCaptureHref } from "@/lib/site-visit-continuity";
import { cn } from "@/lib/utils";

export type ScheduleMode = "day" | "week" | "crew";

interface ScheduleBoardProps {
  mode: ScheduleMode;
  scheduledJobs: DispatchJob[];
  scheduledTotal: number;
  /** Dated tasks due inside the visible range; rendered in week mode (#1396). */
  datedTasks?: OrganizationProjectTask[];
  /** Site visits scheduled inside the visible range; rendered in week mode (#1401). */
  scheduledSiteVisits?: OrganizationSiteVisit[];
  /** Visible range bounds (rangeEnd exclusive); used to clip multi-day spans. */
  rangeStart?: string;
  rangeEnd?: string;
  unscheduledJobs: DispatchJob[];
  unscheduledTotal: number;
  timezone: string;
  canManageInvoiceReadiness: boolean;
  canManageSchedule: boolean;
  canCaptureSiteVisits: boolean;
}

function crewGroup(job: DispatchJob): { key: string; label: string } {
  if (job.assignedTechnicians.length === 0) {
    return { key: "unassigned", label: "Unassigned" };
  }

  const technicians = [...job.assignedTechnicians].sort((left, right) => left.userId.localeCompare(right.userId));
  return {
    key: technicians.map((technician) => technician.userId).join("|"),
    label: technicians.map((technician) => technician.name).join(" + "),
  };
}

function localDateKey(iso: string, timezone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(iso));
}

function localDayLabel(iso: string, timezone: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    weekday: "long",
    month: "short",
    day: "numeric",
  }).format(new Date(iso));
}

function bySchedule(left: DispatchJob, right: DispatchJob) {
  return (left.scheduledStart ?? "").localeCompare(right.scheduledStart ?? "");
}

function groupJobs(jobs: DispatchJob[], mode: ScheduleMode, timezone: string) {
  const groups = new Map<string, { label: string; jobs: DispatchJob[] }>();

  for (const job of [...jobs].sort(bySchedule)) {
    if (!job.scheduledStart) continue;
    const grouping =
      mode === "week"
        ? { key: localDateKey(job.scheduledStart, timezone), label: localDayLabel(job.scheduledStart, timezone) }
        : crewGroup(job);
    const current = groups.get(grouping.key) ?? { label: grouping.label, jobs: [] };
    current.jobs.push(job);
    groups.set(grouping.key, current);
  }

  return [...groups.entries()].map(([key, group]) => ({
    key,
    label: group.label,
    jobs: group.jobs,
  }));
}

function spanLabel(entry: JobDayEntry<DispatchJob>): string | null {
  if (entry.totalDays <= 1) return null;
  const parts = [`Multi-day · Day ${entry.dayIndex} of ${entry.totalDays}`];
  if (entry.continuesBefore) parts.push("started before this week");
  if (entry.continuesAfter) parts.push("continues into next week");
  return parts.join(" · ");
}

function ScheduleJobCard({
  job,
  timezone,
  canManageInvoiceReadiness,
  canManageSchedule,
  canCaptureSiteVisits,
  spanEntry,
}: {
  job: DispatchJob;
  timezone: string;
  canManageInvoiceReadiness: boolean;
  canManageSchedule: boolean;
  canCaptureSiteVisits: boolean;
  spanEntry?: JobDayEntry<DispatchJob>;
}) {
  const span = spanEntry ? spanLabel(spanEntry) : null;
  return (
    <article className="border-b border-border/60 py-3 last:border-b-0">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="truncate font-medium text-foreground">{job.title}</div>
          <div className="mt-0.5 truncate text-sm text-muted-foreground">
            {job.customer?.name ?? "No customer linked"}
            {job.project ? ` · ${job.project.name}` : ""}
          </div>
        </div>
        <StatusBadge status={job.status} />
      </div>

      <div className="mt-2 grid gap-2 text-sm sm:grid-cols-2">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Schedule</p>
          <p className="mt-1 text-foreground">
            {job.scheduledStart ? formatScheduleInZone(job.scheduledStart, timezone) : "Unscheduled"}
          </p>
        </div>
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Crew</p>
          <div className="mt-1 text-foreground">
            <AssignedTechnicians technicians={job.assignedTechnicians} />
          </div>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        {span ? (
          <span className="inline-flex items-center rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 text-xs font-medium text-accent-foreground">
            {span}
          </span>
        ) : null}
        {job.priority ? <StatusBadge status={job.priority} /> : null}
        {job.isOverdue ? <StatusBadge status="overdue" /> : null}
        {job.needsAttention ? <StatusBadge status="needs_attention" /> : null}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <DispatchJobActions job={job} canManageInvoiceReadiness={canManageInvoiceReadiness} canManageSchedule={canManageSchedule} timezone={timezone} />
        {canCaptureSiteVisits && job.project && !job.archivedAt ? (
          <Link
            href={buildSiteVisitCaptureHref(job.project.id, job.id)}
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            Capture site visit
          </Link>
        ) : null}
      </div>
    </article>
  );
}

function ScheduleTaskCard({ task }: { task: OrganizationProjectTask }) {
  // Due dates are date-only (stored UTC midnight): label the stored
  // calendar day, never a timezone-shifted instant.
  const dueKey = task.dueDate ? taskDueDateKey(task.dueDate) : null;
  return (
    <article className="border-b border-dashed border-border/60 py-3 last:border-b-0">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center rounded-full border border-border bg-muted px-2 py-0.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Task
            </span>
            <span className="truncate font-medium text-foreground">{task.title}</span>
          </div>
          <div className="mt-0.5 truncate text-sm text-muted-foreground">
            {task.customerName ?? "No customer linked"} · {task.projectName}
            {task.jobTitle ? ` · ${task.jobTitle}` : ""}
          </div>
        </div>
        <StatusBadge status={task.status} />
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-3 text-sm">
        <span className="text-foreground">
          Due {dueKey ? dayKeyLabel(dueKey) : "—"}
        </span>
        {task.assignedTo ? <span className="text-muted-foreground">{task.assignedTo}</span> : null}
        <Link
          href={`/projects/${task.projectId}`}
          className="font-medium text-accent-foreground hover:underline"
        >
          Open project
        </Link>
      </div>
    </article>
  );
}

function ScheduleSiteVisitCard({
  visit,
  timezone,
}: {
  visit: OrganizationSiteVisit;
  timezone: string;
}) {
  return (
    <article className="border-b border-dotted border-border/60 py-3 last:border-b-0">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center rounded-full border border-accent-foreground/20 bg-accent px-2 py-0.5 text-xs font-semibold uppercase tracking-wide text-accent-foreground">
              Site visit
            </span>
            <span className="truncate font-medium text-foreground">
              {visit.customerName ?? "No customer linked"}
            </span>
          </div>
          <div className="mt-0.5 truncate text-sm text-muted-foreground">
            {visit.projectName}
            {visit.jobTitle ? ` · ${visit.jobTitle}` : ""}
          </div>
        </div>
        <StatusBadge status={visit.capturedAt ? "captured" : "scheduled"} />
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-3 text-sm">
        <span className="text-foreground">{formatScheduleInZone(visit.scheduledAt, timezone)}</span>
        <Link
          href={`/projects/${visit.projectId}?tab=site-visits`}
          className="font-medium text-accent-foreground hover:underline"
        >
          Open project
        </Link>
        {visit.jobId ? (
          <Link
            href={`/projects/${visit.projectId}/jobs/${visit.jobId}`}
            className="font-medium text-accent-foreground hover:underline"
          >
            Open job
          </Link>
        ) : null}
      </div>
    </article>
  );
}

export function ScheduleModeNav({ mode }: { mode: ScheduleMode | "attention" | "queue" }) {
  // Two screens, four tabs: the board (Day / Week / Week by crew) and
  // the Queue (attention/all/invoice-ready live in its View filter).
  const links = [
    { label: "Day", href: "/dispatch", active: mode === "day" },
    { label: "Week", href: "/dispatch?mode=week", active: mode === "week" },
    { label: "Week by crew", href: "/dispatch?mode=crew", active: mode === "crew" },
    { label: "Queue", href: "/dispatch?view=attention", active: mode === "attention" || mode === "queue" },
  ];

  return (
    <nav aria-label="Schedule views" className="flex gap-5 overflow-x-auto border-b border-border/70">
      {links.map((link) => (
        <Link
          key={link.label}
          href={link.href}
          aria-current={link.active ? "page" : undefined}
          className={cn(
            "min-h-11 shrink-0 border-b-2 px-1 py-2.5 text-sm font-medium transition-colors",
            link.active
              ? "border-primary text-foreground"
              : "border-transparent text-muted-foreground hover:border-border hover:text-foreground"
          )}
        >
          {link.label}
        </Link>
      ))}
    </nav>
  );
}

export function ScheduleBoard({
  mode,
  scheduledJobs,
  scheduledTotal,
  datedTasks = [],
  scheduledSiteVisits = [],
  rangeStart,
  rangeEnd,
  unscheduledJobs,
  unscheduledTotal,
  timezone,
  canManageInvoiceReadiness,
  canManageSchedule,
  canCaptureSiteVisits,
}: ScheduleBoardProps) {
  const groups = groupJobs(scheduledJobs, mode, timezone);
  // Week mode is the calendar: multi-day jobs repeat on every occupied day
  // (clipped to the visible range) and dated tasks render alongside (#1396).
  const weekGroups =
    mode === "week" && rangeStart && rangeEnd
      ? groupWeekEntries(scheduledJobs, datedTasks, timezone, rangeStart, rangeEnd, scheduledSiteVisits)
      : null;
  const weekEntryCount = weekGroups?.reduce((sum, group) => sum + group.entries.length, 0) ?? 0;
  const visibleUnscheduledJobs = unscheduledJobs.slice(0, 6);
  const rangeLabel = mode === "day" ? "Today" : "This week";

  return (
    <div className="grid gap-6 lg:grid-cols-[240px_minmax(0,1fr)]">
      <aside className="order-2 min-w-0 border-b border-border/70 lg:order-1 pb-5 lg:sticky lg:top-20 lg:self-start lg:border-b-0 lg:border-r lg:pb-0 lg:pr-5" aria-labelledby="unscheduled-heading">
        <div className="flex items-end justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Planning tray</p>
            <h2 id="unscheduled-heading" className="mt-1 font-heading text-lg font-semibold">Unscheduled</h2>
          </div>
          <span className="text-sm font-semibold text-accent-foreground">{unscheduledTotal}</span>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">Real Jobs waiting for a schedule slot.</p>

        <div className="mt-3 divide-y divide-border/60">
          {unscheduledJobs.length === 0 ? (
            <p className="py-4 text-sm text-muted-foreground">No unscheduled jobs.</p>
          ) : (
            visibleUnscheduledJobs.map((job) => (
              <div key={job.id} className="py-3">
                <div className="font-medium text-foreground">{job.title}</div>
                <div className="mt-1 text-xs text-muted-foreground">
                  {job.customer?.name ?? "No customer linked"} · #{job.jobNumber}
                </div>
                <div className="mt-2">
                  <DispatchJobActions job={job} canManageInvoiceReadiness={canManageInvoiceReadiness} canManageSchedule={canManageSchedule} timezone={timezone} />
                </div>
              </div>
            ))
          )}
        </div>

        {unscheduledTotal > visibleUnscheduledJobs.length ? (
          <p className="mt-3 text-xs text-muted-foreground">
            Showing {visibleUnscheduledJobs.length} of {unscheduledTotal} unscheduled jobs.
          </p>
        ) : null}

        <Link href="/dispatch?view=all&status=unscheduled" className={cn(buttonVariants({ variant: "outline", size: "sm" }), "mt-4 w-full justify-center")}>
          Open all unscheduled
        </Link>
      </aside>

      <section className="order-1 min-w-0 space-y-4 lg:order-2" aria-labelledby="schedule-board-heading">
        <header className="flex flex-wrap items-end justify-between gap-3 border-b border-border/70 pb-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">{rangeLabel}</p>
            <h2 id="schedule-board-heading" className="mt-1 font-heading text-xl font-semibold">
              {mode === "week" ? "Scheduled work by day" : mode === "crew" ? "This week by crew" : "Today by crew"}
            </h2>
          </div>
          <div className="text-right text-xs text-muted-foreground">
            <div>
              {scheduledTotal} scheduled job{scheduledTotal === 1 ? "" : "s"}
              {datedTasks.length > 0
                ? ` · ${datedTasks.length} dated task${datedTasks.length === 1 ? "" : "s"}`
                : ""}
              {scheduledSiteVisits.length > 0
                ? ` · ${scheduledSiteVisits.length} site visit${scheduledSiteVisits.length === 1 ? "" : "s"}`
                : ""}
            </div>
            <div>Times use {timezone}</div>
          </div>
        </header>

        {scheduledJobs.length === 0 && weekEntryCount === 0 && datedTasks.length === 0 && scheduledSiteVisits.length === 0 ? (
          <EmptyState
            icon={CalendarClock}
            title={mode === "day" ? "Nothing scheduled today" : "No scheduled work in this view"}
            description="Schedule an awarded Job from the Unscheduled tray or widen the view."
          />
        ) : weekGroups ? (
          <div className="grid gap-4">
            {weekGroups.map((group) => (
              <section key={group.key} className="min-w-0 border-t border-border/70 pt-4 first:border-t-0 first:pt-0">
                <div className="flex items-center justify-between gap-3 pb-1">
                  <h3 className="font-heading text-base font-semibold">{group.label}</h3>
                  <span className="text-xs text-muted-foreground">
                    {group.entries.length} item{group.entries.length === 1 ? "" : "s"}
                  </span>
                </div>
                <div className="mt-1">
                  {group.entries.map((entry) =>
                    entry.kind === "job" ? (
                      <ScheduleJobCard
                        key={`${entry.job.id}-${entry.dayKey}`}
                        job={entry.job}
                        timezone={timezone}
                        canManageInvoiceReadiness={canManageInvoiceReadiness}
                        canManageSchedule={canManageSchedule}
                        canCaptureSiteVisits={canCaptureSiteVisits}
                        spanEntry={entry}
                      />
                    ) : entry.kind === "site-visit" ? (
                      <ScheduleSiteVisitCard
                        key={entry.visit.id}
                        visit={entry.visit}
                        timezone={timezone}
                      />
                    ) : (
                      <ScheduleTaskCard key={entry.task.id} task={entry.task} />
                    )
                  )}
                </div>
              </section>
            ))}
          </div>
        ) : (
          <div className="grid gap-4">
            {groups.map((group) => (
              <section key={group.key} className="min-w-0 border-t border-border/70 pt-4 first:border-t-0 first:pt-0">
                <div className="flex items-center justify-between gap-3 pb-1">
                  <h3 className="font-heading text-base font-semibold">{group.label}</h3>
                  <span className="text-xs text-muted-foreground">{group.jobs.length} job{group.jobs.length === 1 ? "" : "s"}</span>
                </div>
                <div className="mt-1">
                  {group.jobs.map((job) => (
                    <ScheduleJobCard
                      key={job.id}
                      job={job}
                      timezone={timezone}
                      canManageInvoiceReadiness={canManageInvoiceReadiness}
                      canManageSchedule={canManageSchedule}
                      canCaptureSiteVisits={canCaptureSiteVisits}
                    />
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}

        {mode !== "week" && (datedTasks.length > 0 || scheduledSiteVisits.length > 0) ? (
          <section className="min-w-0 border-t border-border/70 pt-4" aria-label="Tasks and site visits">
            <h3 className="font-heading text-base font-semibold">Tasks &amp; site visits</h3>
            <div className="mt-1">
              {scheduledSiteVisits.map((visit) => (
                <ScheduleSiteVisitCard key={visit.id} visit={visit} timezone={timezone} />
              ))}
              {datedTasks.map((task) => (
                <ScheduleTaskCard key={task.id} task={task} />
              ))}
            </div>
          </section>
        ) : null}

        {scheduledTotal > scheduledJobs.length ? (
          <p className="text-xs text-muted-foreground">
            Showing {scheduledJobs.length} of {scheduledTotal} scheduled jobs in this bounded workspace.
          </p>
        ) : null}

        <p className="border-t border-border/70 pt-3 text-sm text-muted-foreground">
          Schedule and reschedule writes use the existing conflict-aware Job contract. Check conflicts before saving when timing or assignment may overlap; authorized overrides still require the existing reason and backend policy.
        </p>
      </section>
    </div>
  );
}
