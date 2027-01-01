import type { Metadata } from "next";
import { EmptyState } from "@/components/ui/empty-state";
import { FieldTaskStatusEditor } from "@/components/field/field-task-status-editor";
import { FieldJobActions } from "@/components/field/field-job-actions";
import { FieldNoteForm } from "@/components/field/field-note-form";
import { FieldConnectivityNotice } from "@/components/field/field-connectivity-notice";
import { FieldServiceWorkerRegistration } from "@/components/field/field-service-worker-registration";
import { isFieldOfflineQueueEnabled } from "@/lib/field-offline-config";
import { isFieldTargetEnabled } from "@/lib/field-target-config";
import { FieldSyncCenter } from "@/components/field/field-sync-center";
import { JobExpenseSection } from "@/components/field/job-expense-section";
import { StatusBadge } from "@/components/shared/status-badge";
import { LifecycleLine } from "@/components/motion/lifecycle-line";
import { JOB_LIFECYCLE_STAGES, jobLifecycle } from "@/lib/motion/adapters";
import {
  getFieldJob,
  getJobCostSummary,
  listFieldJobs,
  listJobExpenses,
  ApiClientError,
  type FieldJobDetail,
  type JobCostSummary,
  type JobExpense,
} from "@/lib/api";
import { getCachedAthenaCapabilities, getCachedDispatchSummary, getCachedOrganizationSettings } from "@/lib/cached-org-reads";
import { formatScheduleInZone } from "@/lib/document-workflow";
import {
  firstSearchParam,
  getFieldWorkspaceLabels,
  resolveFieldJobLoad,
  resolveFieldJobMembership,
  resolveRequestedFieldJobId,
  resolveSelectedFieldJobId,
} from "@/lib/field-workspace";
import { getSessionToken } from "@/lib/session";

export const metadata: Metadata = {
  title: "My field day | TradeOS",
  description: "A focused mobile workspace for technicians to see today's jobs, act on the current job, and report back to the office.",
};

function formatAddress(address: FieldJobDetail["serviceAddress"]) {
  if (!address) return "Service address unavailable";
  return [address.addressLine1, address.addressLine2, `${address.city}, ${address.state} ${address.postalCode}`].filter(Boolean).join(", ");
}

function mapsHref(address: FieldJobDetail["serviceAddress"]) {
  if (!address) return null;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(formatAddress(address))}`;
}

function errorMessage(error: unknown) {
  return error instanceof ApiClientError ? error.message : "Unable to load the field workspace.";
}

const FIELD_STATUS_PRIORITY: Record<FieldJobDetail["status"], number> = {
  on_site: 0,
  traveling: 1,
  paused: 2,
  dispatched: 3,
  scheduled: 4,
  unscheduled: 5,
  completed: 6,
  cancelled: 7,
};

function prioritizeFieldJobs(jobs: Awaited<ReturnType<typeof listFieldJobs>>) {
  return [...jobs].sort((left, right) => FIELD_STATUS_PRIORITY[left.status] - FIELD_STATUS_PRIORITY[right.status]);
}

export default async function FieldPage({
  searchParams,
}: {
  searchParams: Promise<{ job?: string | string[]; updated?: string | string[] }>;
}) {
  const token = await getSessionToken();
  if (!token) return <EmptyState title="Sign in to view your field day" description="Your assigned jobs appear here after authentication." />;

  const query = await searchParams;
  const settings = await getCachedOrganizationSettings(token);
  // Field gate (founder decision 2026-11-03): technician, owner, admin, and
  // dispatcher pass; manager and any other role stay denied. Keep this list
  // aligned with getProjectFieldJobHref in web/src/lib/field-workspace.ts.
  if (!["technician", "owner", "admin", "dispatcher"].includes(settings.currentRole)) {
    return <EmptyState title="Technician workspace" description="This workspace is available to technician, owner, admin, and dispatcher accounts. Open Schedule for organization scheduling and coordination." />;
  }

  // Same capability gate as the app-shell navigation: do not advertise the
  // Athena workspace when the kernel is disabled. A failed check hides the
  // link (fail closed, like the shell's server resolution); the route itself
  // still renders on a failed check and surfaces the backend error.
  const athenaCapabilities = await getCachedAthenaCapabilities(token).catch(() => null);
  const athenaEnabled = athenaCapabilities?.kernelEnabled === true;

  let jobs: Awaited<ReturnType<typeof listFieldJobs>> = [];
  let loadError: string | null = null;
  try {
    const summary = await getCachedDispatchSummary(token);
    jobs = prioritizeFieldJobs(await listFieldJobs(token, summary.todayRangeUtc));
  } catch (error) {
    loadError = errorMessage(error);
  }

  const requestedJobId = resolveRequestedFieldJobId(query.job);
  const updated = firstSearchParam(query.updated);
  if (loadError && !requestedJobId) {
    return <EmptyState title="Couldn't load your field day" description={loadError} />;
  }

  const selectedId = resolveSelectedFieldJobId(query.job, jobs);
  let selectedJob: FieldJobDetail | null = null;
  let selectedError: string | null = null;

  if (selectedId) {
    try {
      const resolved = resolveFieldJobLoad({ job: await getFieldJob(token, selectedId) });
      selectedJob = resolved.job;
      selectedError = resolved.error;
    } catch (error) {
      const resolved = resolveFieldJobLoad<FieldJobDetail>({ error: errorMessage(error) });
      selectedJob = resolved.job;
      selectedError = resolved.error;
    }
  }

  const membership = resolveFieldJobMembership({
    requestedJobId,
    selectedJobId: selectedJob?.id ?? null,
    todayJobIds: jobs.map((job) => job.id),
    listFailed: Boolean(loadError),
  });

  // Job costs degrade independently: a failed expense read never blocks the
  // rest of the job view, and the add form below still saves.
  let jobExpenses: JobExpense[] = [];
  let jobCostSummary: JobCostSummary | null = null;
  let jobExpenseError: string | null = null;
  if (selectedJob) {
    try {
      const [listed, rollup] = await Promise.all([
        listJobExpenses(token, selectedJob.id),
        getJobCostSummary(token, selectedJob.id),
      ]);
      jobExpenses = listed;
      jobCostSummary = rollup;
    } catch {
      jobExpenseError = "Job costs couldn't load.";
    }
  }
  const labels = getFieldWorkspaceLabels(membership);
  const selectedOutsideToday = membership === "outside_today";
  const visibleJobs = selectedJob
    ? [selectedJob, ...jobs.filter((job) => job.id !== selectedJob.id)]
    : jobs;
  const timezone = settings.settings.timezone || "UTC";
  // Dark slice (2026-12-26): on-device note outbox + connectivity
  // banner, only where FIELD_OFFLINE_QUEUE_ENABLED is on outside
  // production. Gate off = shipped field behavior, nothing advertised.
  const offlineQueueEnabled =
    isFieldOfflineQueueEnabled() && Boolean(settings.currentUserId);
  // Dark TARGET slice (2026-12-29): sync center (Field Today) behind
  // its own flag; gate off = no surface, nothing advertised.
  const fieldTargetEnabled =
    isFieldTargetEnabled() && Boolean(settings.currentUserId);
  const addressLink = mapsHref(selectedJob?.serviceAddress ?? null);
  // Job progress renders only for linear-progression statuses. Paused,
  // unscheduled, and cancelled have no progression position, so the
  // StatusBadge above remains the sole truth for those states.
  const selectedJobLifecycle = selectedJob ? jobLifecycle(selectedJob.status) : null;

  return (
    <div className="mx-auto grid w-full max-w-4xl gap-4 pb-28 sm:gap-5 min-[1900px]:pb-6">
      <header className="grid gap-1">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent-foreground">Field day</p>
        <div className="flex items-end justify-between gap-3">
          <div className="min-w-0">
            <h1 className="font-heading text-2xl font-semibold tracking-tight sm:text-3xl">
              {labels.heading}
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {loadError
                ? "Today’s assigned job list is unavailable."
                : `${jobs.length} assigned job${jobs.length === 1 ? "" : "s"} today · current job first`}
            </p>
          </div>
          <a href="/dispatch" className="hidden shrink-0 text-sm font-medium text-accent-foreground hover:underline sm:block">Open Schedule</a>
        </div>
      </header>

      {offlineQueueEnabled ? (
        <>
          <FieldServiceWorkerRegistration />
          <FieldConnectivityNotice userScope={settings.currentUserId ?? ""} />
        </>
      ) : null}

      {fieldTargetEnabled ? (
        <FieldSyncCenter
          userScope={settings.currentUserId ?? ""}
          orgScope={settings.orgId}
          jobsLoadFailed={Boolean(loadError)}
          selectedJobId={selectedId}
          jobs={jobs.map((job) => ({
            jobId: job.id,
            projectId: job.project?.id ?? null,
            title: job.title,
            status: job.status,
            scheduledStart: job.scheduledStart,
            address: job.project?.siteAddress ?? null,
            customerName: job.customer?.name ?? null,
          }))}
        />
      ) : null}

      {updated ? (
        <p className="rounded-xl border border-success/20 bg-success/10 px-4 py-3 text-sm text-success" role="status">
          Job updated successfully.
        </p>
      ) : null}

      {loadError && selectedJob ? (
        <p className="rounded-xl border border-warning/30 bg-warning/10 px-4 py-3 text-sm text-warning" role="status">
          Today’s assigned job list couldn’t load. You’re viewing the assigned job you opened directly.
        </p>
      ) : null}

      {selectedOutsideToday ? (
        <p className="rounded-xl border border-info/30 bg-info/10 px-4 py-3 text-sm text-info" role="status">
          This assigned job is outside today’s list. You’re viewing it because it was opened directly.
        </p>
      ) : null}

      {!selectedId ? (
        <EmptyState title="No assigned jobs today" description="Your dispatcher has not assigned work for today. This view only shows jobs assigned to your authenticated technician account." />
      ) : selectedError ? (
        <EmptyState title="Couldn't load this job" description={selectedError} />
      ) : selectedJob ? (
        <>
          <nav aria-label="Field jobs" className="flex gap-2 overflow-x-auto pb-1">
            {visibleJobs.map((job) => (
              <a
                key={job.id}
                href={`/field?job=${encodeURIComponent(job.id)}`}
                aria-current={job.id === selectedId ? "page" : undefined}
                className={`min-h-11 min-w-[10rem] shrink-0 rounded-xl border px-3 py-2.5 transition-colors ${
                  job.id === selectedId ? "border-copper bg-copper/10" : "border-border/70 bg-card hover:bg-muted/50"
                }`}
              >
                <span className="block truncate text-xs text-muted-foreground">#{job.jobNumber}</span>
                <span className="mt-0.5 block truncate text-sm font-medium">{job.title}</span>
                <span className="mt-1 block text-xs text-muted-foreground">
                  {job.scheduledStart ? formatScheduleInZone(job.scheduledStart, timezone) : "Unscheduled"}
                </span>
              </a>
            ))}
          </nav>

          <section aria-labelledby="current-job-heading" className="grid gap-4">
            <section className="overflow-hidden rounded-2xl border border-border/70 bg-card">
              <header className="flex items-start justify-between gap-3 border-b border-border/60 px-4 py-4 sm:px-5">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-muted-foreground">#{selectedJob.jobNumber} · {selectedJob.jobType}</p>
                  <h2 id="current-job-heading" className="mt-1 truncate font-heading text-xl font-semibold tracking-tight sm:text-2xl">
                    {selectedJob.title}
                  </h2>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {selectedJob.customer?.name ?? "No customer linked"} · {selectedJob.project?.name ?? "No project linked"}
                  </p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-2">
                  <StatusBadge status={selectedJob.status} />
                  {selectedJob.project?.id && athenaEnabled ? (
                    <a href={`/projects/${selectedJob.project.id}/jobs/${selectedJob.id}/athena`} className="inline-flex min-h-11 items-center text-sm font-medium text-accent-foreground hover:underline">
                      Ask Athena
                    </a>
                  ) : null}
                </div>
              </header>

              <div className="grid gap-4 p-4 sm:p-5">
                {selectedJobLifecycle ? (
                  <div>
                    <LifecycleLine
                      label="Job progress"
                      stages={JOB_LIFECYCLE_STAGES}
                      current={selectedJobLifecycle.current}
                      completed={selectedJobLifecycle.completed}
                    />
                  </div>
                ) : null}
                <div className="grid gap-3 sm:grid-cols-2">
                  <section className="rounded-xl border border-border/70 bg-background/70 p-3" aria-label="Job schedule">
                    <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                      {labels.schedule}
                    </p>
                    <p className="mt-1 text-sm font-medium">
                      {selectedJob.scheduledStart ? formatScheduleInZone(selectedJob.scheduledStart, timezone) : "Unscheduled"}
                    </p>
                    {selectedJob.arrivalWindowStart && selectedJob.arrivalWindowEnd ? (
                      <p className="mt-1 text-xs text-muted-foreground">
                        Arrival {formatScheduleInZone(selectedJob.arrivalWindowStart, timezone)} – {formatScheduleInZone(selectedJob.arrivalWindowEnd, timezone)}
                      </p>
                    ) : null}
                    {selectedJob.actualStart ? (
                      <p className="mt-1 text-xs text-muted-foreground">Started {formatScheduleInZone(selectedJob.actualStart, timezone)}</p>
                    ) : null}
                  </section>

                  <section className="rounded-xl border border-border/70 bg-background/70 p-3" aria-label="Job location">
                    <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">Location</p>
                    <p className="mt-1 text-sm font-medium">{formatAddress(selectedJob.serviceAddress)}</p>
                    {addressLink ? (
                      <a href={addressLink} target="_blank" rel="noreferrer" className="mt-2 inline-flex min-h-11 items-center text-xs font-semibold text-accent-foreground hover:underline">
                        Open directions
                      </a>
                    ) : null}
                  </section>
                </div>

                {selectedJob.status === "completed" ? (
                  <section className="rounded-xl border border-success/30 bg-success/10 p-4" aria-label="Field completion">
                    <p className="text-xs font-semibold uppercase tracking-[0.14em] text-success">Field complete</p>
                    <p className="mt-1 text-sm font-medium text-foreground">Field work is complete.</p>
                    <p className="mt-1 text-xs leading-5 text-muted-foreground">
                      {selectedJob.readyForInvoiceAt
                        ? "The office has marked this job ready for invoice."
                        : "Ready for invoice is a separate office handoff; completing field work does not create or send an invoice."}
                    </p>
                  </section>
                ) : null}

                <section className="rounded-xl border border-border/70 bg-background/70 p-3">
                  <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                    {selectedJob.status === "completed" ? "Completed work" : "Work briefing"}
                  </p>
                  <p className="mt-1 whitespace-pre-wrap text-sm leading-6">
                    {selectedJob.description || "No additional briefing was provided."}
                  </p>
                </section>

                <section className="rounded-xl border border-border/70 bg-background/70 p-3" aria-labelledby="shared-job-tasks-heading">
                  <h3 id="shared-job-tasks-heading" className="text-sm font-semibold">Shared job tasks</h3>
                  <p className="mt-1 text-xs text-muted-foreground">Tasks attached to this job. Update tasks personally assigned to you, or report progress and blockers in Job notes.</p>
                  {selectedJob.tasks ? selectedJob.tasks.length ? (
                    <ul className="mt-3 grid gap-3">
                      {selectedJob.tasks.map((task) => (
                        <li key={task.id} className="rounded-lg border border-border/60 p-3">
                          <div className="flex flex-wrap items-center justify-between gap-2"><p className="min-w-0 break-words text-sm font-medium">{task.title}</p><StatusBadge status={task.status} /></div>
                          <p className="mt-1 text-xs text-muted-foreground">{task.assignedTo || "No responsible party recorded"}{task.dueDate ? ` · Due ${new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(task.dueDate))}` : " · No due date"}</p>
                          {task.canUpdateStatus === true && typeof task.assignedUserId === "string" && task.assignedUserId === settings.currentUserId && task.updatedAt && selectedJob.project?.id && !["completed", "cancelled"].includes(selectedJob.status) ? <FieldTaskStatusEditor key={`${task.id}:${task.updatedAt}`} task={{ projectId: selectedJob.project.id, jobId: selectedJob.id, taskId: task.id, status: task.status, updatedAt: task.updatedAt, access: "assigned-field" }} /> : null}
                          {task.notes ? <p className="mt-2 whitespace-pre-wrap break-words text-sm text-muted-foreground">{task.notes}</p> : null}
                        </li>
                      ))}
                    </ul>
                  ) : <p className="mt-3 text-sm text-muted-foreground">No tasks attached to this job.</p> : <p className="mt-3 text-sm text-muted-foreground">Task details are unavailable. Other job details remain usable.</p>}
                </section>

                {selectedJob.equipment.length > 0 ? (
                  <details className="rounded-xl border border-border/70 bg-background/70">
                    <summary className="cursor-pointer list-none px-3 py-3 text-sm font-medium">
                      Equipment <span className="ml-1 text-muted-foreground">({selectedJob.equipment.length})</span>
                    </summary>
                    <ul className="grid gap-2 border-t border-border/60 px-3 py-3 text-sm text-muted-foreground">
                      {selectedJob.equipment.map((item) => (
                        <li key={item.id}>{item.name}{item.serialNumber ? ` · ${item.serialNumber}` : ""}</li>
                      ))}
                    </ul>
                  </details>
                ) : null}
              </div>
            </section>

            {selectedJob.status !== "completed" && selectedJob.status !== "cancelled" ? (
              <section className="grid gap-2" aria-labelledby="field-action-heading">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">Field action</p>
                  <h3 id="field-action-heading" className="mt-1 font-heading text-lg font-medium">What happens next?</h3>
                </div>
                <FieldJobActions job={selectedJob} offlineQueueEnabled={offlineQueueEnabled} />
              </section>
            ) : null}

            <section className="grid gap-4 rounded-2xl border border-border/70 bg-card p-4 sm:p-5" aria-labelledby="report-back-heading">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">Report back</p>
                <h3 id="report-back-heading" className="mt-1 font-heading text-lg font-medium">Job notes</h3>
                <p className="mt-1 text-sm text-muted-foreground">Leave the office the field context it actually needs.</p>
              </div>

              {selectedJob.notes.length > 0 ? (
                <div className="grid gap-2">
                  <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">Recent notes</p>
                  {selectedJob.notes.map((note) => (
                    <article key={note.id} className="rounded-xl bg-muted/40 p-3">
                      <p className="whitespace-pre-wrap text-sm">{note.body}</p>
                      <p className="mt-2 text-xs text-muted-foreground">{formatScheduleInZone(note.createdAt, timezone)}</p>
                    </article>
                  ))}
                </div>
              ) : (
                <p className="rounded-xl bg-muted/30 px-3 py-3 text-sm text-muted-foreground">No field notes yet.</p>
              )}

              <div className="border-t border-border/70 pt-4">
                <FieldNoteForm jobId={selectedJob.id} offlineQueueEnabled={offlineQueueEnabled} userScope={settings.currentUserId ?? ""} />
              </div>
            </section>

            <JobExpenseSection
              jobId={selectedJob.id}
              expenses={jobExpenses}
              summary={jobCostSummary}
              loadError={jobExpenseError}
              defaultIncurredOn={new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(new Date())}
            />
          </section>
        </>
      ) : null}
    </div>
  );
}
