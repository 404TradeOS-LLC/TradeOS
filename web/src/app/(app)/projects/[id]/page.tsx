import { LeadOverview } from "@/components/projects/lead-overview";
import { BillingPlanCard } from "@/components/projects/billing-plan-card";
import { ProjectHeader } from "@/components/projects/project-header";
import { ProjectSidebar } from "@/components/projects/project-sidebar";
import { ProjectWorkspace } from "@/components/projects/project-workspace";
import { ProjectWorkspaceTabs, resolveProjectWorkspaceTab } from "@/components/projects/project-workspace-tabs";
import { ProjectTakeoffPanel } from "@/components/projects/project-takeoff-panel";
import { ProjectMessageThreadPanel } from "@/components/projects/project-message-thread";
import { sendProjectMessageAction } from "@/app/actions/projects";
import { projectMessagingEnabled } from "@/lib/project-messaging";
import { getProjectTaskAssignees, getProject, getProjectBillingPlans, getProjectCloseout, listProjectJobExpenses, listProjectMessages, listPunchItems, listWarranties, ApiClientError } from "@/lib/api";
import { getCachedOrganizationSettings } from "@/lib/cached-org-reads";
import { buildStatusCheckUrl, isValidIdempotencyKey, PROPOSAL_STATUS_CHECK_LIST_ERROR } from "@/lib/proposal-status-check";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { PageHeader } from "@/components/shared/page-header";
import type { ProjectCloseoutData, ProjectJobExpensesData } from "@/components/projects/workspace-types";
import { resolveExpenseDefaultIncurredOn } from "@/lib/job-expenses";
import { getSessionToken } from "@/lib/session";
import { latestCapturedSiteVisit } from "@/lib/site-visit-scheduling";
import Link from "next/link";
import { hasPermission } from "@/domain";

const JOB_MANAGER_ROLES = new Set(["owner", "admin", "dispatcher"]);

async function loadProjectJobExpensesData(
  token: string,
  projectId: string,
  jobs: Array<{ id: string }>,
): Promise<ProjectJobExpensesData[]> {
  try {
    const entries = await listProjectJobExpenses(token, projectId);
    const byJobId = new Map(entries.map((entry) => [entry.jobId, entry]));
    return jobs.map((job) => {
      const entry = byJobId.get(job.id);
      return entry
        ? { jobId: job.id, expenses: entry.expenses, summary: entry.summary, loadError: null }
        : { jobId: job.id, expenses: [], summary: null, loadError: "Job costs couldn't load." };
    });
  } catch {
    return jobs.map((job) => ({
      jobId: job.id, expenses: [], summary: null, loadError: "Job costs couldn't load.",
    }));
  }
}

async function loadProjectCloseoutData(token: string, projectId: string): Promise<ProjectCloseoutData> {
  // Each request's availability is tracked separately: only a closeout 404
  // means "no record yet". Any other failure leaves its section flagged
  // unavailable so the tab reports it instead of rendering an empty state
  // ("Start closeout" / "No warranty recorded") for a record that exists.
  let closeoutPayload: Awaited<ReturnType<typeof getProjectCloseout>> | null = null;
  let closeoutUnavailable = false;
  try {
    closeoutPayload = await getProjectCloseout(token, projectId);
  } catch (err) {
    if (!(err instanceof ApiClientError && err.status === 404)) closeoutUnavailable = true;
  }
  const [punchItems, warranties] = await Promise.all([
    listPunchItems(token, projectId).catch(() => null),
    listWarranties(token, projectId).catch(() => null),
  ]);
  return {
    // The backend returns { closeout, checklist } as one payload; the
    // checklist is the backend's computed readiness verdict, not a field
    // on the closeout row.
    closeout: closeoutPayload?.closeout ?? null,
    checklist: closeoutPayload?.checklist ?? null,
    punchItems: punchItems ?? [],
    warranties: warranties ?? [],
    closeoutUnavailable,
    punchItemsUnavailable: punchItems === null,
    warrantiesUnavailable: warranties === null,
  };
}

export default async function ProjectDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string; estimateStart?: string; statusCheck?: string; estimateId?: string; key?: string; statusError?: string; updated?: string; cleanupFailed?: string; lead?: string; leadError?: string; message?: string; messageError?: string }>;
}) {
  const [{ id }, resolvedSearchParams] = await Promise.all([params, searchParams]);
  const token = await getSessionToken();
  const activeTab = resolveProjectWorkspaceTab(resolvedSearchParams.tab);
  // DES-10 status check: the proposals tab renders the recovery-guidance
  // card when the form links here with statusCheck=1. The estimate id
  // scopes the match rule (project + estimate); a missing or malformed id
  // means an intake-only attempt, which matches intake drafts only.
  const statusCheckRequested = activeTab === "proposal-contract" && resolvedSearchParams.statusCheck === "1";
  const statusCheckEstimateId =
    resolvedSearchParams.estimateId && isValidIdempotencyKey(resolvedSearchParams.estimateId)
      ? resolvedSearchParams.estimateId
      : null;
  // The form carries the resolved attempt key on the check URL so the
  // recovery screen can retire exactly this attempt when the contractor
  // opens the matching draft. An invalid or missing key is dropped, never
  // echoed.
  const statusCheckKey =
    resolvedSearchParams.key && isValidIdempotencyKey(resolvedSearchParams.key)
      ? resolvedSearchParams.key
      : null;
  const projectRequest = getProject(token ?? "", id);
  // Attach the rejection handler now, not in the later try block: if the
  // project load fails while the settings/assignee requests are still
  // pending, the rejection would otherwise sit unhandled. The later await
  // still throws the original error.
  void projectRequest.catch(() => {});
  // DES-10 status check: settle the settings request without letting its
  // rejection mask a project-load failure. On a status check the project
  // failure IS the list failure the recovery card is for, so it is
  // handled first; a settings-only failure still propagates once the
  // project has loaded. The settings await is deliberately not inside
  // the project try block — a settings failure is not a list failure and
  // must never render the list-error copy.
  const [settingsOutcome, assignees] = await Promise.all([
    getCachedOrganizationSettings(token ?? "").then(
      (value) => ({ ok: true as const, value }),
      (error: unknown) => ({ ok: false as const, error }),
    ),
    getProjectTaskAssignees(token ?? "", id).catch(() => ({ canAssign: false, members: [] })),
  ]);
  // DES-10 status check (S6): the proposals list loads with the project,
  // so a failed project load IS the list failing to load. On a status
  // check, say so and offer a reload instead of the generic error page;
  // anything else keeps the existing failure behavior.
  let project: Awaited<typeof projectRequest>;
  try {
    project = await projectRequest;
  } catch (err) {
    if (statusCheckRequested) {
      return (
        <div className="flex flex-col gap-6">
          <PageHeader
            title="Check proposal status"
            description="Use the loaded Project proposals list to check before creating again. This guide does not fetch or infer a result."
            backHref={`/projects/${id}`}
            backLabel="Back to project"
          />
          <Card className="border-border/70">
            <CardContent className="flex flex-col items-start gap-3 p-5">
              <p className="text-sm text-foreground">{PROPOSAL_STATUS_CHECK_LIST_ERROR}</p>
              <Link
                href={buildStatusCheckUrl(id, statusCheckEstimateId, statusCheckKey)}
                className={buttonVariants({ variant: "outline", className: "min-h-11" })}
              >
                Reload the list
              </Link>
            </CardContent>
          </Card>
        </div>
      );
    }
    throw err;
  }
  if (!settingsOutcome.ok) throw settingsOutcome.error;
  const settings = settingsOutcome.value;
  // Closeout data is loaded only for the Closeout tab, and each call degrades
  // independently: a missing closeout record (or an unreachable closeout
  // service) stays local to the tab instead of failing the whole workspace.
  const closeoutData: ProjectCloseoutData | null =
    activeTab === "closeout"
      ? await loadProjectCloseoutData(token ?? "", id)
      : null;
  // Expense data is loaded only for the Expenses tab, in one batch
  // read for every job on the project (previously 2 requests per job,
  // unbounded as jobs accumulate). A failed read flags every section
  // unavailable instead of inventing a zero total, and the add form
  // still saves. Tenant isolation is the API's org-scoped project
  // guard; the per-job endpoints remain for the Field mount.
  const jobExpensesData: ProjectJobExpensesData[] | null =
    activeTab === "expenses"
      ? await loadProjectJobExpensesData(token ?? "", id, project.jobs)
      : null;
  // Expense-only default date, computed only for the Expenses tab so it
  // can never break unrelated tabs; the helper falls back to UTC for an
  // empty or invalid stored timezone instead of throwing.
  const expenseDefaultIncurredOn =
    activeTab === "expenses"
      ? resolveExpenseDefaultIncurredOn(settings.settings.timezone)
      : "";
  // S102: frozen payment schedule + deposit-due visibility. Degrades to
  // absent on any failure (older API, no plan) instead of breaking the page.
  const billingPlans = await getProjectBillingPlans(token ?? "", id);
  const expenseUpdatedNotice =
    activeTab === "expenses" && resolvedSearchParams.updated === "1" ? (
      <p role="status" className="rounded-lg border border-success/20 bg-success/10 px-4 py-3 text-sm text-success">
        Expense saved.
      </p>
    ) : null;
  // Presentation gate only; the PATCH /api/v1/projects/:id endpoint and the
  // updateProjectAction independently require crm.write and tenant scope.
  const canEditProject = ["owner", "admin", "dispatcher", "estimator"].includes(settings.currentRole);
  // In-app messaging is dark behind PROJECT_MESSAGING_ENABLED; while off
  // (or if the thread read fails) no panel renders and the page is
  // unchanged. A failed read never invents an empty thread.
  const messageThread =
    projectMessagingEnabled() && activeTab === "overview"
      ? await listProjectMessages(token ?? "", id).catch(() => null)
      : null;
  const messageNotice =
    resolvedSearchParams.message === "sent" ? (
      <p role="status" className="rounded-lg border border-success/20 bg-success/10 px-4 py-3 text-sm text-success">
        Message sent. It appears in your customer&apos;s portal thread.
      </p>
    ) : resolvedSearchParams.messageError ? (
      <p role="alert" className="rounded-lg border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-foreground">
        The message could not be sent, so nothing was recorded. Try again in a moment.
      </p>
    ) : null;
  const estimateStartNotice = resolvedSearchParams.estimateStart === "review" ? (
    <p role="alert" className="rounded-lg border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-foreground">
      Project saved. The estimate request could not be confirmed. Check this Project’s estimates before starting another one.
    </p>
  ) : null;
  // Fixed copy per code from updateProjectStatusAction; the raw API message
  // is never echoed. A rejected status change must explain itself on the
  // project page instead of crashing it.
  const statusErrorNotice =
    resolvedSearchParams.statusError === "transition" ? (
      <p role="alert" className="rounded-lg border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-foreground">
        That status change isn’t available from this project’s current status, so nothing was changed. Pick one of the
        statuses offered in Lifecycle status.
      </p>
    ) : resolvedSearchParams.statusError === "failed" ? (
      <p role="alert" className="rounded-lg border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-foreground">
        The status change could not be saved, so nothing was changed. Try again in a moment.
      </p>
    ) : null;
  const cleanupFailedNotice =
    resolvedSearchParams.cleanupFailed === "1" ? (
      <p role="alert" className="rounded-lg border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-foreground">
        File removed from the project, but storage cleanup didn’t finish. No retry needed — retrying the
        delete can’t finish cleanup; the remaining file is queued for cleanup.
      </p>
    ) : null;
  // Fixed copy per code from the lead opportunity/qualify actions.
  const leadNotice =
    resolvedSearchParams.lead === "qualified" ? (
      <p role="status" className="rounded-lg border border-success/20 bg-success/10 px-4 py-3 text-sm text-success">
        Lead qualified. Budget, timeline, and source are recorded on the Project.
      </p>
    ) : resolvedSearchParams.lead === "opportunity-saved" ? (
      <p role="status" className="rounded-lg border border-success/20 bg-success/10 px-4 py-3 text-sm text-success">
        Opportunity details saved.
      </p>
    ) : resolvedSearchParams.leadError === "budget" ? (
      <p role="alert" className="rounded-lg border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-foreground">
        Budget must be a non-negative amount, so nothing was changed.
      </p>
    ) : resolvedSearchParams.leadError === "failed" ? (
      <p role="alert" className="rounded-lg border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-foreground">
        The lead update could not be saved, so nothing was changed. Try again in a moment.
      </p>
    ) : null;
  const showCanonicalLeadOverview =
    activeTab === "overview" &&
    project.estimates.length === 0 &&
    project.proposals.length === 0 &&
    project.contracts.length === 0 &&
    project.jobs.length === 0 &&
    (project.status === "lead" || (project.status === "estimating" && latestCapturedSiteVisit(project.siteVisits)));

  if (showCanonicalLeadOverview) {
    return (
      <div className="flex flex-col gap-4">
        {estimateStartNotice}
        {statusErrorNotice}
        {leadNotice}
        {messageNotice}
        <LeadOverview
          project={project}
          customer={project.customer}
          estimates={project.estimates}
          siteVisits={project.siteVisits}
          projectFiles={project.projectFiles}
          canEditProject={canEditProject}
          timeZone={settings.settings.timezone || "America/Indiana/Indianapolis"}
          messageThread={messageThread}
        />
      </div>
    );
  }

  const actions = [
    ...(canEditProject
      ? [{ href: `/projects/${project.id}/edit`, label: "Edit project", variant: "secondary" as const }]
      : []),
    ...(JOB_MANAGER_ROLES.has(settings.currentRole)
      ? [{ href: `/projects/${project.id}/jobs/new`, label: "Create job" }]
      : []),
    { href: `/projects/${project.id}/intake`, label: "Open field intake", variant: "secondary" as const },
    { href: `/projects/${project.id}?tab=change-orders`, label: "Open change orders", variant: "secondary" as const },
  ];

  return (
    <div className="flex flex-col gap-6">
      {estimateStartNotice}
      {statusErrorNotice}
      {messageNotice}
      {cleanupFailedNotice}
      {expenseUpdatedNotice}
      <ProjectHeader
        project={project}
        subtitle={project.simpleScope ?? "Move this job from estimate into full project execution."}
        actions={actions}
      />

      <ProjectWorkspaceTabs projectId={project.id} activeTab={activeTab} />

      {/* Billing-plan (S102) cards live on Invoices only — money actions
          no longer float above every tab. */}
      {activeTab === "invoices"
        ? billingPlans.map((plan) => (
            <BillingPlanCard key={plan.id} plan={plan} canWriteBilling={hasPermission(settings.currentRole, "billing.write")} />
          ))
        : null}

      <div className={activeTab === "overview" ? "grid gap-6 xl:grid-cols-[1.2fr_0.8fr]" : "grid gap-6"}>
        <ProjectWorkspace
          activeTab={activeTab}
          project={project}
          customer={project.customer}
          estimates={project.estimates}
          siteVisits={project.siteVisits}
          projectFiles={project.projectFiles}
          proposals={project.proposals}
          invoices={project.invoices}
          contracts={project.contracts}
          changeOrders={project.changeOrders}
          tasks={project.tasks}
          jobs={project.jobs}
          currentRole={settings.currentRole}
          currentUserId={settings.currentUserId}
          timeZone={settings.settings.timezone || "America/Indiana/Indianapolis"}
          taskMembers={assignees.members}
          canAssignTaskIdentity={assignees.canAssign}
          closeoutData={closeoutData}
          jobExpensesData={jobExpensesData}
          expenseDefaultIncurredOn={expenseDefaultIncurredOn}
          statusCheck={statusCheckRequested}
          statusCheckEstimateId={statusCheckEstimateId}
          statusCheckKey={statusCheckKey}
        />

        {/* Sidebar is Overview-only; on other tabs it duplicated the tab
            content (metrics/notes/photos/documents/activity). */}
        {activeTab === "overview" ? (
        <ProjectSidebar
          project={project}
          customer={project.customer}
          siteVisits={project.siteVisits}
          proposals={project.proposals}
          estimates={project.estimates}
          projectFiles={project.projectFiles}
          invoices={project.invoices}
          contracts={project.contracts}
          changeOrders={project.changeOrders}
          tasks={project.tasks}
          jobs={project.jobs}
        />
        ) : null}
      </div>

      {activeTab === "overview" && messageThread ? (
        <ProjectMessageThreadPanel
          projectId={project.id}
          thread={messageThread}
          viewerKind="staff"
          canSend={canEditProject && Boolean(project.customer)}
          sendAction={sendProjectMessageAction}
          sendDisabledReason={
            !project.customer
              ? "Link a customer to this project before messaging them in-app."
              : "Your role can read this thread but not send messages."
          }
        />
      ) : null}

      {activeTab === "overview" ? (
        <ProjectTakeoffPanel
          projectId={project.id}
          estimates={project.estimates.map((estimate) => ({
            id: estimate.id,
            version: estimate.version,
            status: estimate.status,
          }))}
          canWrite={canEditProject}
        />
      ) : null}
    </div>
  );
}
