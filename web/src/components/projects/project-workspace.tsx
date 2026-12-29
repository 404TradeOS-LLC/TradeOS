import { hasPermission } from "../../../../app/domain/contracts";
import { ConfirmSubmitButton } from "@/components/projects/confirm-submit-button";
import { ProjectTaskAssignmentForm } from "@/components/projects/project-task-assignment-form";
import Link from "next/link";
import type { ReactNode } from "react";
import { createEstimateAction, deleteProjectTaskAction, duplicateEstimateAction, rejectChangeOrderAction, updateProjectNotesAction, updateProjectStatusAction, updateProjectTaskStatusAction, approveChangeOrderAction } from "@/app/actions/projects";
import { ChangeOrderLineItemForm, ChangeOrderCreateForm } from "@/components/projects/change-order-forms";
import { AthenaActualsCloseoutPrompt } from "@/components/projects/athena-actuals-closeout-prompt";
import { CloseoutStartForm, DeleteWarrantyForm, MarkCloseoutReadyForm, PunchItemCreateForm, PunchItemTransitionForm, RecordCloseoutHandoffForm, WarrantyCreateForm } from "@/components/projects/closeout-forms";
import type { ProjectCloseoutData, ProjectJobExpensesData } from "@/components/projects/workspace-types";
import { JobExpenseSection } from "@/components/field/job-expense-section";
import { ProjectDocumentDelete } from "@/components/projects/project-document-delete";
import { ProjectDocumentUpload } from "@/components/projects/project-document-upload";
import { ProjectPhotoPanel } from "@/components/projects/project-photo-panel";
import { ProjectStatusTimeline } from "@/components/projects/project-status-timeline";
import { ProjectTaskForm } from "@/components/projects/project-task-form";
import { ProjectWorkspaceTab } from "@/components/projects/project-workspace-tabs";
import { ProposalStatusCheckCard } from "@/components/projects/proposal-status-check-card";
import { ProposalStatusCheckReturnForm } from "@/components/projects/proposal-status-check-return-form";
import { ActivityTimeline } from "@/components/shared/activity-timeline";
import { NotificationCenter } from "@/components/shared/notification-center";
import { StatusBadge } from "@/components/shared/status-badge";
import { SummaryMetricCard } from "@/components/shared/summary-metric-card";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import type { ChangeOrder, ChangeOrderLineItem, Customer, Estimate, Invoice, JobSummary, Project, ProjectDetailContract, ProjectFile, ProjectTask, Proposal, PunchItem, SiteVisit, WarrantyRecord } from "@/lib/api";
import { buildCloseoutChecklistArtifacts } from "@/lib/api";
import { findMatchingProposal, buildRecoveredProposalUrl } from "@/lib/proposal-status-check";
import {
  buildProjectActivity,
  buildProjectNotifications,
  formatCurrency,
  formatDate,
  formatDateTime,
  getInvoiceDisplayStatus,
  getProposalDisplayStatus,
} from "@/lib/document-workflow";
import { projectStatuses, getStatusLabel, canTransitionProjectStatus } from "@/domain";
import { getProjectFieldJobHref } from "@/lib/field-workspace";
import { buildProjectFileAccessUrl } from "@/lib/project-file-access";
import {
  closeoutArtifactStateLabel,
  closeoutStatusLabel,
} from "@/lib/closeout-status-labels";
import { buildSiteVisitCaptureHref, canCaptureSiteVisit } from "@/lib/site-visit-continuity";
import { isCapturedSiteVisit, latestCapturedSiteVisit } from "@/lib/site-visit-scheduling";
import { formatScheduleInZone } from "@/lib/document-workflow";

type DetailedChangeOrder = ChangeOrder & { lineItems: ChangeOrderLineItem[] };

interface ProjectWorkspaceProps {
  activeTab: ProjectWorkspaceTab;
  project: Project;
  customer: Customer | null;
  estimates: Estimate[];
  siteVisits: SiteVisit[];
  projectFiles: ProjectFile[];
  proposals: Proposal[];
  invoices: Array<Invoice & { lineItems: unknown[] }>;
  contracts: ProjectDetailContract[];
  changeOrders: DetailedChangeOrder[];
  tasks: ProjectTask[];
  jobs?: JobSummary[];
  currentRole: string;
  currentUserId?: string;
  timeZone: string;
  canAssignTaskIdentity?: boolean;
  taskMembers?: Array<{ userId: string; fullName: string | null; email: string; status: string }>;
  closeoutData?: ProjectCloseoutData | null;
  // Per-job expense data for the Expenses tab (null on other tabs).
  jobExpensesData?: ProjectJobExpensesData[] | null;
  expenseDefaultIncurredOn?: string;
  // DES-10 status check: when true, the proposals tab renders the
  // recovery-guidance card above the loaded list for the attempt's
  // estimate (null = intake-only attempt).
  statusCheck?: boolean;
  statusCheckEstimateId?: string | null;
  // The resolved attempt key carried on the check URL, so the matching
  // draft's link can retire exactly this attempt when opened (null =
  // no key carried, in which case opening the match clears nothing).
  statusCheckKey?: string | null;
}

export async function ProjectWorkspace({
  activeTab,
  project,
  customer,
  estimates,
  siteVisits,
  projectFiles,
  proposals,
  invoices,
  contracts,
  changeOrders,
  tasks,
  jobs = [],
  currentRole,
  currentUserId,
  timeZone,
  taskMembers = [],
  canAssignTaskIdentity = false,
  closeoutData = null,
  jobExpensesData = null,
  expenseDefaultIncurredOn = "",
  statusCheck = false,
  statusCheckEstimateId = null,
  statusCheckKey = null,
}: ProjectWorkspaceProps) {
  const activity = buildProjectActivity({ ...project, customer, estimates, siteVisits, projectFiles, proposals, invoices, contracts, changeOrders, tasks });
  const notifications = buildProjectNotifications({ ...project, proposals, contracts, invoices });
  const latestVisit = latestCapturedSiteVisit(siteVisits);
  const photoCount = projectFiles.filter((file) => file.fileType === "photo").length;
  const nonPhotoFiles = projectFiles.filter((file) => file.fileType !== "photo");
  const openTasks = tasks.filter((task) => task.status !== "completed");
  const canCrmWrite = hasPermission(currentRole, "crm.write");
  const canBillingWrite = hasPermission(currentRole, "billing.write");
  const canManageDocuments = hasPermission(currentRole, "documents.manage");
  const isManager = ["owner", "admin", "dispatcher"].includes(currentRole);
  // Identity assignment is the assignment that can act in /field; the
  // free-text label is only a fallback. Resolve the member's real name so
  // an identity-assigned task/punch item never reads "unassigned".
  const assigneeName = (assignedUserId: string | null | undefined, assignedTo: string | null | undefined) => {
    const member = assignedUserId ? taskMembers.find((entry) => entry.userId === assignedUserId) : undefined;
    return member?.fullName ?? member?.email ?? assignedTo ?? null;
  };
  const revenuePipeline = proposals
    .filter((proposal) => ["sent", "viewed", "accepted"].includes(getProposalDisplayStatus(proposal)))
    .reduce((sum, proposal) => sum + (proposal.finalPrice ?? proposal.priceHigh ?? proposal.priceLow ?? 0), 0);

  switch (activeTab) {
    case "overview":
      return (
        <div className="grid gap-6">
          <FieldDashboard projectId={project.id} />
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-6">
            <SummaryMetricCard label="Estimates" value={String(estimates.length)} />
            <SummaryMetricCard label="Site visits" value={String(siteVisits.length)} />
            <SummaryMetricCard label="Jobs" value={String(jobs.length)} />
            <SummaryMetricCard label="Open tasks" value={String(openTasks.length)} />
            <SummaryMetricCard label="Change orders" value={String(changeOrders.length)} />
            <SummaryMetricCard label="Pipeline" value={formatCurrency(revenuePipeline)} />
          </div>
          <div className="grid gap-6 lg:grid-cols-[1.15fr_0.85fr]">
            <ProjectStatusTimeline
              project={project}
              hasIntake={Boolean(latestVisit)}
              hasProposal={proposals.length > 0}
              hasContract={contracts.length > 0}
              hasInvoice={invoices.length > 0}
            />
            <Card className="border-border/70">
              <CardHeader>
                <CardTitle>Lifecycle status</CardTitle>
              </CardHeader>
              <CardContent>
                {canCrmWrite ? (
                <form action={updateProjectStatusAction} className="flex flex-col gap-3 sm:flex-row sm:items-center">
                  <input type="hidden" name="projectId" value={project.id} />
                  <select
                    aria-label="Lifecycle status"
                    name="status"
                    defaultValue={project.status}
                    className="h-10 rounded-md border border-input bg-background px-3 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring"
                  >
                    {/* Only offer transitions the backend accepts (current
                        status plus valid next states). Offering every status
                        let contractors pick a transition the API rejects. */}
                    {projectStatuses
                      .filter((status) => canTransitionProjectStatus(project.status, status))
                      .map((status) => (
                      <option key={status} value={status}>
                        {getStatusLabel(status)}
                      </option>
                    ))}
                  </select>
                  <button type="submit" className={buttonVariants({ variant: "outline" })}>
                    Update status
                  </button>
                </form>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    Current status: <span className="font-medium text-foreground">{getStatusLabel(project.status)}</span>. Your role can view this project but cannot change its status.
                  </p>
                )}
                <div className="mt-4 grid gap-3 text-sm text-muted-foreground">
                  <div>Customer: <span className="font-medium text-foreground">{customer?.name ?? "No customer linked"}</span></div>
                  <div>Jobsite: <span className="font-medium text-foreground">{project.siteAddress ?? "No address yet"}</span></div>
                  <div>Photos: <span className="font-medium text-foreground">{photoCount}</span></div>
                </div>
              </CardContent>
            </Card>
          </div>
          {jobs.length > 0 ? (
            <Card className="border-border/70">
              <CardHeader>
                <CardTitle>Scheduled jobs</CardTitle>
                <p className="text-sm text-muted-foreground">Read-only summary of jobs scheduled against this project.</p>
              </CardHeader>
              <CardContent className="space-y-3">
                {jobs.map((job) => {
                  const fieldHref = getProjectFieldJobHref(currentRole, job);
                  const siteVisitHref =
                    canCaptureSiteVisit(currentRole) && job.scheduledStart && !job.archivedAt
                      ? buildSiteVisitCaptureHref(project.id, job.id)
                      : null;
                  return (
                    <div key={job.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border/60 bg-muted/20 p-4">
                      <div>
                        <div className="font-medium text-foreground">
                          {isManager ? (
                            <Link href={`/projects/${project.id}/jobs/${job.id}`} className="hover:underline">
                              {job.title}
                            </Link>
                          ) : (
                            job.title
                          )}{" "}
                          <span className="font-mono text-xs tabular-nums text-muted-foreground">#{job.jobNumber}</span>
                          {job.archivedAt ? <span className="ml-2 text-xs font-medium text-muted-foreground">Archived</span> : null}
                        </div>
                        <div className="mt-1 text-sm text-muted-foreground">
                          {job.scheduledStart ? formatDateTime(job.scheduledStart) : "Not yet scheduled"}
                          {job.scheduledEnd ? ` – ${formatDateTime(job.scheduledEnd)}` : ""}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <StatusBadge status={job.status} />
                        {siteVisitHref ? (
                          <Link href={siteVisitHref} className={buttonVariants({ variant: "outline", size: "sm" })}>
                            Capture site visit
                          </Link>
                        ) : null}
                        <Link href={`/projects/${project.id}?tab=expenses`} className={buttonVariants({ variant: "outline", size: "sm" })}>
                          Expenses
                        </Link>
                        {fieldHref ? (
                          <Link href={fieldHref} className={buttonVariants({ variant: "outline", size: "sm" })}>
                            Open field job
                          </Link>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </CardContent>
            </Card>
          ) : null}
          <ProjectNotesSection
            project={project}
            customer={customer}
            latestVisit={latestVisit}
            canWrite={hasPermission(currentRole, "crm.write")}
          />
          <SiteVisitsSection
            project={project}
            siteVisits={siteVisits}
            jobs={jobs}
            timeZone={timeZone}
          />
          <div className="grid gap-6" id="project-activity">
            <NotificationCenter title="Operational activity" items={notifications} />
            <ActivityTimeline title="Project activity" items={activity} />
          </div>
        </div>
      );
    case "estimate":
      return (
        <Card className="border-border/70">
          <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-4">
            <div>
              <CardTitle>Estimate</CardTitle>
              <p className="mt-1 text-sm text-muted-foreground">Current estimate and every prior version tied to this project.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              {estimates.length >= 2 ? (
                <Link href={`/projects/${project.id}/estimates/compare`} className={buttonVariants({ variant: "outline" })}>
                  Compare versions
                </Link>
              ) : null}
              {canCrmWrite ? (
                <form action={createEstimateAction}>
                  <input type="hidden" name="projectId" value={project.id} />
                  <button type="submit" className={buttonVariants()}>
                    New estimate
                  </button>
                </form>
              ) : null}
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            {estimates.length === 0 ? (
              <EmptyState
                title="No estimates yet"
                description="Create the first estimate so this project can move into proposal review and the customer approval flow."
                action={
                  canCrmWrite ? (
                    <form action={createEstimateAction}>
                      <input type="hidden" name="projectId" value={project.id} />
                      <button type="submit" className={buttonVariants()}>
                        Create first estimate
                      </button>
                    </form>
                  ) : undefined
                }
              />
            ) : (
              estimates.map((estimate) => (
                <div
                  key={estimate.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/60 bg-muted/20 p-4"
                >
                  <div>
                    <Link href={`/projects/${project.id}/estimates/${estimate.id}`} className="font-medium text-foreground hover:underline">
                      ESTIMATE #{estimate.version}
                    </Link>
                    <div className="text-sm text-muted-foreground">
                      {formatCurrency(estimate.totalPrice)}{estimate.pricingBasis === "stated-total" ? " • Contractor-stated total" : ""}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge status={estimate.status} />
                    {canCrmWrite ? (
                      <form action={duplicateEstimateAction}>
                        <input type="hidden" name="projectId" value={project.id} />
                        <input type="hidden" name="estimateId" value={estimate.id} />
                        <ConfirmSubmitButton
                          confirmMessage={`Duplicate ESTIMATE #${estimate.version}? This creates a new estimate version on this project.`}
                          className={buttonVariants({ variant: "outline", size: "sm" })}
                        >
                          Duplicate
                        </ConfirmSubmitButton>
                      </form>
                    ) : null}
                    <Link href={`/projects/${project.id}/estimates/${estimate.id}`} className={buttonVariants({ variant: "ghost", size: "sm" })}>
                      Open
                    </Link>
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      );
    case "proposal-contract": {
      // DES-10 status check: the guidance card renders above the loaded
      // list (a render means loaded — the tab is server-rendered), the
      // matching row carries a text marker, and the explicit no-match
      // confirmation appears below the list only when nothing matched.
      const attemptEstimateId = statusCheck ? statusCheckEstimateId : null;
      const match = statusCheck ? findMatchingProposal(proposals, attemptEstimateId, statusCheckKey) : null;
      const attemptEstimate = attemptEstimateId
        ? estimates.find((estimate) => estimate.id === attemptEstimateId)
        : undefined;
      return (
        <div className="grid gap-6">
          {statusCheck && (
            <ProposalStatusCheckCard
              projectId={project.id}
              projectName={project.name}
              customerName={customer?.name ?? null}
              estimateLabel={
                attemptEstimate ? `ESTIMATE #${attemptEstimate.version} · ${attemptEstimate.status}` : null
              }
              match={match ? { id: match.id } : null}
            />
          )}
          <ListSection
            title="Proposals"
            description="Customer-facing scope and pricing history."
            empty="No proposals yet. Build the first draft when the estimate is ready for customer review."
            action={
              // DES-10 status check: while a status check is open, the
              // confirmation return form below is the only create path —
              // the direct link carries no estimate, attempt key, or
              // confirmation flag, so it could create a second draft the
              // list did not show. Ordinary proposals-tab visits keep it.
              statusCheck || !canManageDocuments ? undefined : (
                <Link href={`/projects/${project.id}/proposals/new`} className={buttonVariants()}>
                  Build proposal draft
                </Link>
              )
            }
            items={proposals.map((proposal) => ({
              id: proposal.id,
              title: (() => {
                const linked = proposal.estimateId ? estimates.find((estimate) => estimate.id === proposal.estimateId) : undefined;
                return linked ? `Proposal — ESTIMATE #${linked.version}` : "Proposal draft";
              })(),
              subtitle: `${formatCurrency(proposal.finalPrice ?? proposal.priceHigh ?? proposal.priceLow)} • ${formatDateTime(proposal.createdAt)}`,
              // DES-10 status check: opening the confirmed matching draft
              // retires the resolved attempt — the link carries the
              // recovery marker and the attempt key, so the detail page
              // clears exactly this attempt's key (never a newer one).
              // Other rows keep the plain detail URL.
              href:
                match?.id === proposal.id
                  ? buildRecoveredProposalUrl(project.id, proposal.id, statusCheckKey)
                  : `/projects/${project.id}/proposals/${proposal.id}`,
              badge: getProposalDisplayStatus(proposal),
              marker: match?.id === proposal.id ? "This is your draft" : undefined,
            }))}
          />
          {statusCheck && !match && (
            <ProposalStatusCheckReturnForm projectId={project.id} estimateId={attemptEstimateId} />
          )}
          <ListSection
            title="Contracts"
            description="Signed and pending project agreements."
            empty="No contracts yet. Create one from an accepted proposal to move the job into execution."
            action={
              statusCheck || !canManageDocuments ? undefined : (
                <Link href={`/projects/${project.id}/proposals/new`} className={buttonVariants({ variant: "outline" })}>
                  Build proposal draft
                </Link>
              )
            }
            items={contracts.map((contract) => ({
              id: contract.id,
              title: "Project contract",
              subtitle: contract.signedAt ? `Signed ${formatDateTime(contract.signedAt)}` : `Created ${formatDateTime(contract.createdAt)}`,
              href: `/projects/${project.id}/contracts/${contract.id}`,
              badge: contract.status,
            }))}
          />
        </div>
      );
    }
    case "invoices":
      return (
        <ListSection
          title="Invoices"
          description="Billing history and outstanding balances."
          empty="No invoices yet. Create one after the contract or approved work scope is ready to bill."
          action={
            canBillingWrite ? (
              <Link href={`/projects/${project.id}/invoices/new`} className={buttonVariants()}>
                New invoice
              </Link>
            ) : undefined
          }
          items={invoices.map((invoice) => ({
            id: invoice.id,
            title: `Invoice #${invoice.invoiceNumber}`,
            subtitle: `${formatCurrency(invoice.amount)} • due ${formatDate(invoice.dueDate)}`,
            href: `/projects/${project.id}/invoices/${invoice.id}`,
            badge: getInvoiceDisplayStatus(invoice),
          }))}
        />
      );
    case "expenses":
      return (
        <div className="grid gap-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h2 className="font-heading text-xl font-medium">Expenses</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Actual job costs for this project — the same expenses and totals as the Field page, without leaving the project.
              </p>
              {jobs.length > 0 ? (
                <p className="mt-2 text-sm text-muted-foreground">
                  {(() => {
                    const summaries = jobs.map((job) => jobExpensesData?.find((entry) => entry.jobId === job.id)?.summary ?? null);
                    const loaded = summaries.filter((summary): summary is NonNullable<typeof summary> => summary !== null);
                    if (loaded.length === 0) return "Project total unavailable — job costs could not be loaded.";
                    const total = loaded.reduce((sum, summary) => sum + summary.actualCents, 0) / 100;
                    return loaded.length < jobs.length
                      ? `Project total so far: ${formatCurrency(total)} across ${loaded.length} of ${jobs.length} jobs (the rest could not be loaded).`
                      : `Project total: ${formatCurrency(total)} across ${jobs.length} ${jobs.length === 1 ? "job" : "jobs"}.`;
                  })()}
                </p>
              ) : null}
            </div>
            {jobs.length > 0 && isManager ? (
              <Link href={`/projects/${project.id}/jobs/new`} className={buttonVariants({ variant: "outline" })}>
                Create job
              </Link>
            ) : null}
          </div>
          {jobs.length === 0 ? (
            <EmptyState
              title="No job yet"
              description="Expenses are recorded against a job. Create a job for this project, then record materials, labor, and other actual costs here."
              action={
                isManager ? (
                  <Link href={`/projects/${project.id}/jobs/new`} className={buttonVariants()}>
                    Create job
                  </Link>
                ) : undefined
              }
            />
          ) : (
            jobs.map((job) => {
              const data = jobExpensesData?.find((entry) => entry.jobId === job.id);
              return (
                <div key={job.id} className="grid gap-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <h3 className="font-medium text-foreground">
                      {job.title}{" "}
                      <span className="font-mono text-xs tabular-nums text-muted-foreground">#{job.jobNumber}</span>
                    </h3>
                    <StatusBadge status={job.status} />
                  </div>
                  <JobExpenseSection
                    jobId={job.id}
                    expenses={data?.expenses ?? []}
                    summary={data?.summary ?? null}
                    loadError={data ? data.loadError : "Job costs couldn't load."}
                    defaultIncurredOn={expenseDefaultIncurredOn}
                    returnProjectId={project.id}
                  />
                </div>
              );
            })
          )}
        </div>
      );
    case "photos-documents":
      return (
        <div className="grid gap-6">
          <ProjectPhotoPanel
            projectFiles={projectFiles}
            projectId={project.id}
            editable={hasPermission(currentRole, "crm.write")}
            title="Field photos"
            emptyMessage="No project photos saved yet. Use the intake flow or field dashboard to add proof from the jobsite."
          />
          {hasPermission(currentRole, "crm.write") ? (
            <ProjectDocumentUpload projectId={project.id} />
          ) : (
            <p className="text-sm text-muted-foreground">Your role can view photos and documents but cannot upload or delete them.</p>
          )}
          {/* Uploaded files only. Proposals/contracts/invoices already live
              in their own tabs; re-listing them here as "generated
              documents" was a third copy of the same records. */}
          <DocumentBucket
            title="Uploaded documents"
            items={nonPhotoFiles.map((file) => ({
              id: file.id,
              title: file.fileName,
              subtitle: `${file.fileType} • ${formatDateTime(file.createdAt)}`,
              href: buildProjectFileAccessUrl(project.id, file),
              // Same crm.write gate the backend enforces on the metadata
              // delete; read-only roles keep the download-only list.
              action: hasPermission(currentRole, "crm.write") ? (
                <ProjectDocumentDelete projectId={project.id} fileId={file.id} fileName={file.fileName} />
              ) : undefined,
            }))}
            empty="No uploaded documents yet."
          />
        </div>
      );
    case "tasks":
      return (
        <div className="grid gap-6">
          {hasPermission(currentRole, "crm.write") ? <ProjectTaskForm projectId={project.id} jobs={jobs} members={taskMembers} canAssignIdentity={canAssignTaskIdentity} /> : null}
          <div className="grid gap-4">
            {tasks.length === 0 ? (
              <EmptyState
                title="No tasks yet"
                description="Add the first field or office task so the team knows what must happen next on this job."
              />
            ) : (
              [...tasks]
                .sort((a, b) => {
                  const aDone = a.status === "completed" ? 1 : 0;
                  const bDone = b.status === "completed" ? 1 : 0;
                  if (aDone !== bDone) return aDone - bDone;
                  return (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999");
                })
                .map((task) => (
                <Card key={task.id} className="border-border/70">
                  <CardContent className="flex flex-col gap-4 pt-6">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium text-foreground">{task.title}</span>
                          <StatusBadge status={task.status} />
                          <StatusBadge status={task.priority} />
                        </div>
                        <div className="text-sm text-muted-foreground">
                          Assigned to {assigneeName(task.assignedUserId, task.assignedTo) ?? "unassigned"} • due {formatDate(task.dueDate)} • created {formatDate(task.createdAt)}
                        </div>
                        {task.notes && <p className="text-sm text-muted-foreground">{task.notes}</p>}
                      </div>
                      {hasPermission(currentRole, "crm.write") ? <div className="flex flex-wrap gap-2">
                        {task.status !== "in_progress" && task.status !== "completed" ? (
                          <form action={updateProjectTaskStatusAction}>
                            <input type="hidden" name="projectId" value={project.id} />
                            <input type="hidden" name="taskId" value={task.id} />
                            <input type="hidden" name="status" value="in_progress" />
                            <button type="submit" className={buttonVariants({ variant: "outline" })}>
                              Start
                            </button>
                          </form>
                        ) : null}
                        {task.status !== "completed" ? (
                          <form action={updateProjectTaskStatusAction}>
                            <input type="hidden" name="projectId" value={project.id} />
                            <input type="hidden" name="taskId" value={task.id} />
                            <input type="hidden" name="status" value="completed" />
                            <button type="submit" className={buttonVariants({ variant: "outline" })}>
                              Complete
                            </button>
                          </form>
                        ) : null}
                        <form action={deleteProjectTaskAction}>
                          <input type="hidden" name="projectId" value={project.id} />
                          <input type="hidden" name="taskId" value={task.id} />
                          <ConfirmSubmitButton
                            confirmMessage={`Remove task "${task.title}"? This permanently deletes the task and cannot be undone.`}
                            className={buttonVariants({ variant: "ghost" })}
                          >
                            Remove
                          </ConfirmSubmitButton>
                        </form>
                      </div> : null}
                    </div>
                    {canAssignTaskIdentity ? <ProjectTaskAssignmentForm key={`${task.id}:${task.updatedAt}`} task={task} jobs={jobs} members={taskMembers} /> : null}
                  </CardContent>
                </Card>
              ))
            )}
          </div>
        </div>
      );
    case "change-orders":
      return (
        <div className="grid gap-6">
          {hasPermission(currentRole, "billing.write") ? (
          <ChangeOrderCreateForm
            projectId={project.id}
            estimateOptions={estimates.map((estimate) => ({ id: estimate.id, label: `ESTIMATE #${estimate.version} • ${formatCurrency(estimate.totalPrice)}` }))}
          />
          ) : (
            <p className="text-sm text-muted-foreground">Your role can view change orders but cannot create, edit, approve, or reject them.</p>
          )}
          {changeOrders.length === 0 ? (
            <EmptyState
              title="No change orders yet"
              description="If the scope changes after approval or work starts, create a change order here so price and schedule impacts stay documented."
            />
          ) : (
            changeOrders.map((changeOrder) => {
              const baseEstimate = estimates.find((estimate) => estimate.id === changeOrder.estimateId) ?? null;
              return (
                <Card key={changeOrder.id} className="border-border/70">
                  <CardHeader>
                    <CardTitle className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <span>CO-{changeOrder.coNumber}</span>
                        <StatusBadge status={changeOrder.status} />
                      </div>
                      <div className="text-sm font-normal text-muted-foreground">{formatCurrency(changeOrder.amount)}</div>
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="grid gap-4">
                    <InfoPairs
                      pairs={[
                        { label: "Description", value: changeOrder.description },
                        { label: "Original estimate", value: baseEstimate ? formatCurrency(baseEstimate.totalPrice) : "Not linked" },
                        { label: "Cost delta", value: formatCurrency(changeOrder.amount) },
                        { label: "Schedule impact", value: changeOrder.scheduleImpactDays != null ? `${changeOrder.scheduleImpactDays} day(s)` : "No impact recorded" },
                        { label: "Approval history", value: changeOrder.approvedAt ? `Approved ${formatDateTime(changeOrder.approvedAt)}` : changeOrder.rejectedAt ? `Rejected ${formatDateTime(changeOrder.rejectedAt)}` : "Draft" },
                      ]}
                    />
                    <div className="grid gap-3">
                      {changeOrder.lineItems.length === 0 ? (
                        <div className="rounded-xl border border-border/60 bg-muted/20 p-4 text-sm text-muted-foreground">No line items yet.</div>
                      ) : (
                        changeOrder.lineItems.map((lineItem) => (
                          <div key={lineItem.id} className="rounded-xl border border-border/60 bg-muted/20 p-4">
                            <div className="flex flex-wrap items-center justify-between gap-3">
                              <div>
                                <div className="font-medium text-foreground">{lineItem.description}</div>
                                <div className="text-sm text-muted-foreground">
                                  {lineItem.quantity} × {formatCurrency(lineItem.unitCost)}
                                </div>
                              </div>
                              <div className="font-medium text-foreground">{formatCurrency(lineItem.lineCost)}</div>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                    {changeOrder.status === "draft" && hasPermission(currentRole, "billing.write") && <ChangeOrderLineItemForm projectId={project.id} changeOrderId={changeOrder.id} />}
                    <div className="flex flex-wrap gap-2">
                      {changeOrder.status === "draft" && hasPermission(currentRole, "billing.write") && (
                        <>
                          <form action={approveChangeOrderAction}>
                            <input type="hidden" name="projectId" value={project.id} />
                            <input type="hidden" name="changeOrderId" value={changeOrder.id} />
                            <button type="submit" className={buttonVariants()}>
                              Approve
                            </button>
                          </form>
                          <form action={rejectChangeOrderAction}>
                            <input type="hidden" name="projectId" value={project.id} />
                            <input type="hidden" name="changeOrderId" value={changeOrder.id} />
                            <button type="submit" className={buttonVariants({ variant: "outline" })}>
                              Reject
                            </button>
                          </form>
                        </>
                      )}
                    </div>
                  </CardContent>
                </Card>
              );
            })
          )}
        </div>
      );
    case "closeout":
      return (
        <CloseoutTab
          project={project}
          jobs={jobs}
          contracts={contracts}
          invoices={invoices}
          projectFiles={projectFiles}
          taskMembers={taskMembers}
          closeoutData={closeoutData}
          canWrite={canCrmWrite}
          canManage={isManager}
          currentRole={currentRole}
          currentUserId={currentUserId}
          assigneeName={assigneeName}
        />
      );
    default:
      return null;
  }
}


function SiteVisitsSection({
  project,
  siteVisits,
  jobs,
  timeZone,
}: {
  project: Project;
  siteVisits: SiteVisit[];
  jobs: JobSummary[];
  timeZone: string;
}) {
  return (
    <section className="grid gap-6" id="project-site-visits" aria-label="Site visits">
      <h2 className="font-heading text-xl font-medium">Site visits</h2>
      <div className="grid gap-6">
        <Card className="border-border/70">
          <CardHeader>
            <CardTitle>Site visit module</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center justify-between gap-4">
            <div className="text-sm text-muted-foreground">Read-only history. Scheduling, rescheduling, and capture happen on the Site Visit page — photos, scope notes, and punch/materials.</div>
            <Link href={`/projects/${project.id}/intake`} className={buttonVariants()}>
              Open Site Visit
            </Link>
          </CardContent>
        </Card>
        {siteVisits.length === 0 ? (
          <EmptyState
            title="No site visits saved yet"
            description="Schedule and capture the first visit on the Site Visit page so photos and scope notes are available before the estimate is finalized."
            action={
              <Link href={`/projects/${project.id}/intake`} className={buttonVariants()}>
                Open Site Visit
              </Link>
            }
          />
        ) : (
          siteVisits.map((visit) => {
            const linkedJob = visit.jobId ? jobs.find((job) => job.id === visit.jobId) ?? null : null;
            return (
              <Card key={visit.id} className="border-border/70">
                <CardHeader>
                  <CardTitle className="flex flex-wrap items-center justify-between gap-3">
                    <span>{visit.scheduledAt && !isCapturedSiteVisit(visit) ? `Visit scheduled ${formatScheduleInZone(visit.scheduledAt, timeZone)}` : `Visit recorded ${formatDateTime(visit.createdAt)}`}</span>
                    <StatusBadge status={project.status} />
                  </CardTitle>
                </CardHeader>
                <CardContent className="grid gap-4">
                  <div>
                    <Link
                      href={visit.jobId ? buildSiteVisitCaptureHref(project.id, visit.jobId, visit.id) : `/projects/${project.id}/intake?visit=${encodeURIComponent(visit.id)}`}
                      className={buttonVariants({ variant: "outline", size: "sm" })}
                    >
                      {visit.scheduledAt && !isCapturedSiteVisit(visit) ? "Capture or reschedule on Site Visit" : "Open Site Visit"}
                    </Link>
                  </div>
                  <div className="grid gap-4 lg:grid-cols-2">
                  <InfoPairs
                    pairs={[
                      {
                        label: "Linked Job",
                        value: linkedJob
                          ? `${linkedJob.title} #${linkedJob.jobNumber}`
                          : visit.jobId
                            ? "Linked Job unavailable"
                            : "Project-only visit",
                      },
                      { label: "Scheduled", value: visit.scheduledAt ? `${formatScheduleInZone(visit.scheduledAt, timeZone)} (${timeZone})` : "Not scheduled" },
                      { label: "Arrival", value: formatDateTime(visit.detailsJson?.arrivalAt ?? null) },
                      { label: "Departure", value: formatDateTime(visit.detailsJson?.departureAt ?? null) },
                      { label: "Confidence", value: visit.confidenceScore != null ? `${visit.confidenceScore}%` : "Not scored" },
                    ]}
                  />
                  <InfoPairs
                    pairs={[
                      { label: "Scope notes", value: visit.notes ?? "No scope notes" },
                      { label: "Prep notes", value: visit.detailsJson?.prepNotes ?? "No prep notes" },
                      { label: "Transcript", value: visit.transcript ?? "No transcript" },
                      { label: "Customer notes", value: visit.detailsJson?.customerNotes ?? "No customer notes" },
                      { label: "Materials needed", value: joinList(visit.detailsJson?.materialsNeeded) },
                      { label: "Safety notes", value: joinList(visit.detailsJson?.safetyNotes) },
                      { label: "Punch list", value: joinList(visit.detailsJson?.punchList) },
                    ]}
                  />
                  </div>
                </CardContent>
              </Card>
            );
          })
        )}
      </div>
    </section>
  );
}

function ProjectNotesSection({
  project,
  customer,
  latestVisit,
  canWrite,
}: {
  project: Project;
  customer: Customer | null;
  latestVisit: SiteVisit | null;
  canWrite: boolean;
}) {
  return (
    <section className="grid gap-6 md:grid-cols-2" id="project-notes" aria-label="Project notes">
      <Card className="border-border/70">
        <CardHeader>
          <CardTitle>Project notes</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {canWrite ? (
            <form action={updateProjectNotesAction} className="grid gap-3">
              <input type="hidden" name="projectId" value={project.id} />
              <label className="grid gap-2 text-sm font-medium text-foreground">
                Scope / notes
                <textarea
                  name="simpleScope"
                  defaultValue={project.simpleScope ?? ""}
                  rows={5}
                  className="rounded-md border border-input bg-background px-3 py-2 text-sm font-normal shadow-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring"
                  placeholder="Job summary, scope notes, and anything the crew should know."
                />
              </label>
              <div>
                <button type="submit" className={buttonVariants({ variant: "outline" })}>
                  Save notes
                </button>
              </div>
            </form>
          ) : (
            <p className="whitespace-pre-wrap text-sm text-muted-foreground">{project.simpleScope ?? "No project notes yet."}</p>
          )}
          <div>
            <div className="text-xs uppercase tracking-[0.18em] text-muted-foreground">Latest field notes</div>
            <p className="mt-2 whitespace-pre-wrap text-sm text-muted-foreground">{latestVisit?.notes ?? "No site visit notes yet."}</p>
          </div>
        </CardContent>
      </Card>
      <Card className="border-border/70">
        <CardHeader>
          <CardTitle>Customer notes</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm text-muted-foreground">
          {latestVisit?.detailsJson?.customerNotes ? (
            <div>
              <div className="text-xs uppercase tracking-[0.18em]">From latest site visit</div>
              <p className="mt-1 whitespace-pre-wrap">{latestVisit.detailsJson.customerNotes}</p>
            </div>
          ) : null}
          {customer?.notes && customer.notes !== latestVisit?.detailsJson?.customerNotes ? (
            <div>
              <div className="text-xs uppercase tracking-[0.18em]">On the customer record</div>
              <p className="mt-1 whitespace-pre-wrap">{customer.notes}</p>
            </div>
          ) : null}
          {!latestVisit?.detailsJson?.customerNotes && !customer?.notes ? <p>No customer notes saved yet.</p> : null}
          <Link href={`/projects/${project.id}/intake`} className={buttonVariants({ variant: "outline" })}>
            Update through site visit
          </Link>
        </CardContent>
      </Card>
    </section>
  );
}

function CloseoutTab({
  project,
  jobs,
  contracts,
  invoices,
  projectFiles,
  taskMembers,
  closeoutData,
  canWrite,
  canManage,
  currentRole,
  currentUserId,
  assigneeName,
}: {
  project: Project;
  jobs: JobSummary[];
  contracts: ProjectDetailContract[];
  invoices: Invoice[];
  projectFiles: ProjectFile[];
  taskMembers: Array<{ userId: string; fullName: string | null; email: string; status: string }>;
  closeoutData: ProjectCloseoutData | null;
  // Backend gates mirrored so no form renders that would 403 on submit:
  // crm.write for closeout/punch/warranty writes, manager roles
  // (owner/admin/dispatcher) additionally for ready/handoff.
  canWrite: boolean;
  canManage: boolean;
  currentRole: string;
  currentUserId?: string;
  assigneeName: (assignedUserId: string | null | undefined, assignedTo: string | null | undefined) => string | null;
}) {
  if (!closeoutData) {
    return (
      <EmptyState
        title="Closeout data unavailable"
        description="Closeout information could not be loaded for this project. Refresh the page to try again."
      />
    );
  }
  if (closeoutData.closeoutUnavailable) {
    return (
      <EmptyState
        title="Closeout could not be loaded"
        description="The closeout service did not answer. Punch items, warranties, and the closeout record are unavailable right now — the rest of the project workspace is unaffected."
      />
    );
  }

  const { closeout, checklist, punchItems, warranties } = closeoutData;
  const hasCompletedJob = jobs.some((job) => job.status === "completed");
  const openPunchItems = punchItems.filter((item) => item.status === "open" || item.status === "in_progress");
  const resolvedPunchItems = punchItems.filter((item) => item.status === "resolved" || item.status === "verified");
  // The backend's readiness verdict, rendered verbatim: completed job,
  // agreement basis (a signed contract is not required), final invoice,
  // payment-balance warning, open punch items.
  const missingForReady = checklist?.missing ?? [];
  const checklistArtifacts = checklist ? buildCloseoutChecklistArtifacts(checklist) : [];
  const closeoutDocumentHref = `/api/documents/closeout/projects/${project.id}/closeout/document`;

  return (
    <div className="grid gap-6">
      <h2 className="font-heading text-lg font-semibold text-foreground">Closeout and warranty</h2>
      {!canWrite ? (
        <p className="text-sm text-muted-foreground">Your role can view closeout, punch items, and warranties but cannot change them.</p>
      ) : null}
      <AthenaActualsCloseoutPrompt jobs={jobs} />
      {closeout ? (
        checklist ? (
        <Card className="border-border/70">
          <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-4">
            <div>
              <CardTitle>Closeout status</CardTitle>
              <p className="mt-1 text-sm text-muted-foreground">
                {closeout.status === "handed_off"
                  ? `Handed off${closeout.handedOffAt ? ` ${formatDateTime(closeout.handedOffAt)}` : ""}.`
                  : closeout.status === "ready"
                    ? `Ready for handoff${closeout.completedAt ? ` since ${formatDateTime(closeout.completedAt)}` : ""}.`
                    : "Draft — work through the checklist and punch list below."}
              </p>
            </div>
            <StatusBadge status={closeoutStatusLabel(closeout.status)} />
          </CardHeader>
          <CardContent className="grid gap-4">
            <InfoPairs
              pairs={[
                { label: "Completed job", value: checklist.completedJobs.count > 0 ? "Yes — a job on this project is completed" : "No completed job yet" },
                { label: "Open punch items", value: String(checklist.openPunchCount) },
                { label: "Ready to hand off", value: checklist.ready ? "Yes" : "No — see missing items below" },
              ]}
            />
            <div>
              <div className="text-xs uppercase tracking-[0.18em] text-muted-foreground">Artifact checklist</div>
              <div className="mt-2 grid gap-2">
                {checklistArtifacts.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No required artifacts listed for this closeout.</p>
                ) : (
                  checklistArtifacts.map((artifact) => (
                    <div key={artifact.key} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/60 bg-muted/20 p-4">
                      <span className="text-sm font-medium text-foreground">
                        {artifact.label}
                        {artifact.detail ? <span className="block text-xs font-normal text-muted-foreground">{artifact.detail}</span> : null}
                      </span>
                      <StatusBadge status={closeoutArtifactStateLabel(artifact.state)} />
                    </div>
                  ))
                )}
              </div>
            </div>
            {closeout.status === "draft" ? (
              <div className="grid gap-3">
                {missingForReady.length > 0 ? (
                  <div className="rounded-xl border border-warning/40 bg-warning/10 p-4 text-sm text-foreground">
                    <div className="font-medium">Not ready yet — still missing:</div>
                    <ul className="mt-2 list-disc pl-5 text-muted-foreground">
                      {missingForReady.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {canManage ? (
                  <div>
                    <MarkCloseoutReadyForm projectId={project.id} disabled={!checklist.ready} unpaidBalance={checklist.finalInvoice.unpaidBalance ?? 0} />
                  </div>
                ) : null}
              </div>
            ) : null}
            {closeout.status === "ready" && canManage ? (
              <RecordCloseoutHandoffForm projectId={project.id} unpaidBalance={checklist.finalInvoice.unpaidBalance ?? 0} />
            ) : null}
            <div>
              <a href={closeoutDocumentHref} target="_blank" rel="noreferrer" className={buttonVariants({ variant: "outline" })}>
                View closeout document
              </a>
            </div>
          </CardContent>
        </Card>
        ) : (
          <EmptyState
            title="Closeout checklist could not be loaded"
            description="The closeout record exists, but its readiness checklist did not load. Refresh the page to try again."
          />
        )
      ) : canWrite ? (
        <CloseoutStartForm projectId={project.id} hasCompletedJob={hasCompletedJob} />
      ) : null}

      <Card className="border-border/70">
        <CardHeader>
          <CardTitle>Punch list</CardTitle>
          <p className="mt-1 text-sm text-muted-foreground">
            {openPunchItems.length} open · {resolvedPunchItems.length} resolved or verified
          </p>
        </CardHeader>
        <CardContent className="grid gap-4">
          {canWrite ? (
          <PunchItemCreateForm
            projectId={project.id}
            jobOptions={jobs.map((job) => ({ id: job.id, label: `${job.title} #${job.jobNumber}` }))}
            memberOptions={taskMembers.map((member) => ({ userId: member.userId, label: member.fullName ?? member.email }))}
          />
          ) : null}
          {closeoutData.punchItemsUnavailable ? (
            <p className="text-sm text-muted-foreground">Punch items could not be loaded right now — refresh the page to try again.</p>
          ) : punchItems.length === 0 ? (
            <p className="text-sm text-muted-foreground">No punch items yet.</p>
          ) : (
            punchItems.map((item) => <PunchItemRow key={item.id} projectId={project.id} item={item} jobs={jobs} canWrite={canWrite} canResolve={canManage || (currentRole === "technician" && !!currentUserId && item.assignedUserId === currentUserId)} assigneeName={assigneeName} />)
          )}
        </CardContent>
      </Card>

      <Card className="border-border/70">
        <CardHeader>
          <CardTitle>Warranties</CardTitle>
          <p className="mt-1 text-sm text-muted-foreground">Only warranties the contractor actually gave are recorded here.</p>
        </CardHeader>
        <CardContent className="grid gap-4">
          {canWrite ? (
          <WarrantyCreateForm
            projectId={project.id}
            sourceOptions={[
              ...contracts.map((contract) => ({
                id: contract.id,
                label: `Contract — ${contract.status}${contract.signedAt ? `, signed ${formatDate(contract.signedAt)}` : ""}`,
                type: "contract" as const,
              })),
              ...invoices.map((invoice) => ({
                id: invoice.id,
                label: `Invoice #${invoice.invoiceNumber}`,
                type: "invoice" as const,
              })),
            ]}
          />
          ) : null}
          {closeoutData.warrantiesUnavailable ? (
            <p className="text-sm text-muted-foreground">Warranties could not be loaded right now — refresh the page to try again.</p>
          ) : warranties.length === 0 ? (
            <p className="text-sm text-muted-foreground">No warranty recorded for this project</p>
          ) : (
            warranties.map((warranty) => <WarrantyRow key={warranty.id} projectId={project.id} warranty={warranty} canWrite={canWrite} />)
          )}
        </CardContent>
      </Card>

      <DocumentBucket
        title="Warranty-related files"
        items={projectFiles
          .filter((file) => ["contracts", "specifications", "permits", "document"].includes(file.fileType))
          .map((file) => ({
            id: file.id,
            title: file.fileName,
            subtitle: file.fileType,
            href: buildProjectFileAccessUrl(project.id, file),
          }))}
        empty="No warranty-supporting documents uploaded yet."
      />
    </div>
  );
}

function PunchItemRow({ projectId, item, jobs, canWrite, canResolve, assigneeName }: { projectId: string; item: PunchItem; jobs: JobSummary[]; canWrite: boolean; canResolve: boolean; assigneeName: (assignedUserId: string | null | undefined, assignedTo: string | null | undefined) => string | null }) {
  const linkedJob = item.jobId ? jobs.find((job) => job.id === item.jobId) ?? null : null;
  return (
    <div className="rounded-xl border border-border/60 bg-muted/20 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-foreground">{item.title}</span>
            <StatusBadge status={item.status} />
            <StatusBadge status={item.priority} />
          </div>
          <div className="mt-1 text-sm text-muted-foreground">
            {item.description ?? "No description recorded"}
            {linkedJob ? ` • ${linkedJob.title} #${linkedJob.jobNumber}` : ""}
            {assigneeName(item.assignedUserId, item.assignedTo) ? ` • Assigned to ${assigneeName(item.assignedUserId, item.assignedTo)}` : " • Unassigned"}
            {item.dueDate ? ` • Due ${formatDate(item.dueDate)}` : ""}
            {item.resolvedAt ? ` • Resolved ${formatDateTime(item.resolvedAt)}` : ""}
          </div>
        </div>
        {(canWrite || canResolve) ? (<div className="flex flex-wrap gap-2">
          {canResolve && (item.status === "open" || item.status === "in_progress") && (
            <PunchItemTransitionForm projectId={projectId} punchItemId={item.id} transition="resolve" />
          )}
          {canWrite && item.status === "resolved" && (
            <>
              <PunchItemTransitionForm projectId={projectId} punchItemId={item.id} transition="verify" />
              <PunchItemTransitionForm projectId={projectId} punchItemId={item.id} transition="reopen" />
            </>
          )}
          {canWrite && item.status === "verified" && (
            <PunchItemTransitionForm projectId={projectId} punchItemId={item.id} transition="reopen" />
          )}
        </div>) : null}
      </div>
    </div>
  );
}

function WarrantyRow({ projectId, warranty, canWrite }: { projectId: string; warranty: WarrantyRecord; canWrite: boolean }) {
  return (
    <div className="rounded-xl border border-border/60 bg-muted/20 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-foreground">{warranty.title}</span>
            <StatusBadge status={warranty.sourceType} />
          </div>
          <p className="whitespace-pre-wrap text-sm text-muted-foreground">{warranty.coverageText}</p>
          <div className="text-sm text-muted-foreground">
            Starts {warranty.startsAt ? formatDate(warranty.startsAt) : "No start date recorded"}
            {" • "}
            Ends {warranty.endsAt ? formatDate(warranty.endsAt) : "No end date recorded"}
          </div>
        </div>
        {canWrite ? <DeleteWarrantyForm projectId={projectId} warrantyId={warranty.id} warrantyTitle={warranty.title} /> : null}
      </div>
    </div>
  );
}

function FieldDashboard({ projectId }: { projectId: string }) {
  const actions = [
    { label: "Open field intake", href: `/projects/${projectId}/intake` },
    { label: "Project notes", href: `/projects/${projectId}?tab=overview#project-notes` },
    { label: "Photos & documents", href: `/projects/${projectId}?tab=photos-documents` },
    { label: "Change orders", href: `/projects/${projectId}?tab=change-orders` },
    { label: "View estimate", href: `/projects/${projectId}?tab=estimate` },
  ];

  return (
    <Card className="border-border/70 bg-gradient-to-br from-card via-card to-muted/25">
      <CardHeader>
        <CardTitle>Field dashboard</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {actions.map((action) => (
          <Link
            key={action.label}
            href={action.href}
            className="flex min-h-20 items-center justify-center rounded-2xl border border-border/70 bg-background px-4 py-5 text-center text-base font-semibold text-foreground transition-colors hover:bg-muted/60"
          >
            {action.label}
          </Link>
        ))}
      </CardContent>
    </Card>
  );
}

function ListSection({
  title,
  description,
  empty,
  items,
  action,
}: {
  title: string;
  description: string;
  empty: string;
  items: Array<{ id: string; title: string; subtitle: string; href: string; badge?: string; marker?: string }>;
  action?: ReactNode;
}) {
  return (
    <Card className="border-border/70">
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-4">
        <div>
          <CardTitle>{title}</CardTitle>
          <p className="mt-1 text-sm text-muted-foreground">{description}</p>
        </div>
        {action}
      </CardHeader>
      <CardContent className="space-y-3">
        {items.length === 0 ? (
          <p className="text-sm text-muted-foreground">{empty}</p>
        ) : (
          items.map((item) => (
            <Link key={item.id} href={item.href} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/60 bg-muted/20 p-4 hover:bg-muted/40">
              <div>
                <div className="font-medium text-foreground">{item.title}</div>
                <div className="text-sm text-muted-foreground">{item.subtitle}</div>
                {item.marker ? (
                  <div className="proposal-status-check-marker mt-1 text-sm font-medium text-foreground">
                    {item.marker}
                  </div>
                ) : null}
              </div>
              {item.badge ? <StatusBadge status={item.badge} /> : null}
            </Link>
          ))
        )}
      </CardContent>
    </Card>
  );
}

function DocumentBucket({
  title,
  items,
  empty,
}: {
  title: string;
  items: Array<{ id: string; title: string; subtitle: string; href: string; action?: ReactNode }>;
  empty: string;
}) {
  return (
    <Card className="border-border/70">
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {items.length === 0 ? (
          <p className="text-sm text-muted-foreground">{empty}</p>
        ) : (
          items.map((item) => (
            <div
              key={item.id}
              className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-border/60 bg-muted/20 p-4 hover:bg-muted/40"
            >
              <a href={item.href} className="min-w-0 flex-1">
                <div className="font-medium text-foreground">{item.title}</div>
                <div className="text-sm text-muted-foreground">{item.subtitle}</div>
              </a>
              {item.action}
            </div>
          ))
        )}
      </CardContent>
    </Card>
  );
}

function InfoPairs({ pairs }: { pairs: Array<{ label: string; value: string }> }) {
  return (
    <div className="grid gap-3">
      {pairs.map((pair) => (
        <div key={pair.label} className="rounded-xl border border-border/60 bg-muted/20 p-4">
          <div className="text-xs uppercase tracking-[0.18em] text-muted-foreground">{pair.label}</div>
          <div className="mt-2 text-sm text-foreground">{pair.value}</div>
        </div>
      ))}
    </div>
  );
}

function joinList(values: string[] | undefined) {
  if (!values || values.length === 0) return "None recorded";
  return values.join(", ");
}
