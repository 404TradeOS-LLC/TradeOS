import type { Metadata } from "next";
import Link from "next/link";
import { CrmOverview } from "@/components/crm/crm-overview";
import { CustomerDirectory } from "@/components/customers/customer-directory";
import { PageHeader } from "@/components/shared/page-header";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import {
  getOrganizationSettings,
  listActivityEvents,
  listCustomers,
  listOrganizationProjectTasks,
  listProjects,
  listProposalQueue,
  type ActivityEvent,
  type Customer,
  type OrganizationProjectTask,
  type Project,
  type ProposalQueueItem,
} from "@/lib/api";
import { getSessionToken } from "@/lib/session";
import { hasPermission } from "@/domain";
import {
  isCrmPipelineCardActionsEnabled,
  pipelineCardActionNotice,
} from "@/lib/crm-pipeline-card-actions";
import { loadCrmPageData } from "@/lib/customer-page-load";
import { logActionError } from "@/lib/action-errors";

export const metadata: Metadata = {
  title: "Customers | TradeOS",
  description: "Leads, customers, follow-ups, and proposal pipeline derived from the TradeOS records that already own the work.",
};

function resultValue<T>(result: PromiseSettledResult<T>, fallback: T): T {
  return result.status === "fulfilled" ? result.value : fallback;
}

export default async function CrmPage({
  searchParams,
}: {
  searchParams: Promise<{ pipelineAction?: string }>;
}) {
  const token = await getSessionToken();
  if (!token) {
    return <EmptyState title="Sign in to view Customers" description="Your customer and pre-job work appear here after authentication." />;
  }

  // All five sources share one bounded cancellation signal (see
  // customer-page-load.ts): a hung fetch rejects after the bound and lands
  // in the per-source fallback banner below instead of hanging the page.
  const [projectsResult, customersResult, tasksResult, proposalsResult, siteVisitsResult] = await loadCrmPageData(token, {
    listProjects: (authToken, signal) => listProjects(authToken, { signal }),
    listCustomers: (authToken, signal) => listCustomers(authToken, { signal }),
    listOrganizationProjectTasks: (authToken, signal) =>
      listOrganizationProjectTasks(authToken, { limit: 50, includeCompleted: false, signal }),
    listProposalQueue: (authToken, signal) => listProposalQueue(authToken, { limit: 50, signal }),
    listActivityEvents: (authToken, signal) =>
      listActivityEvents(authToken, { entityType: "project", eventType: "site_visit.created", limit: 100, signal }),
  });

  const projects = resultValue<Project[]>(projectsResult, []);
  const customers = resultValue<Customer[]>(customersResult, []);
  const followUps = resultValue<OrganizationProjectTask[]>(tasksResult, []);
  const proposalQueue = resultValue(proposalsResult, { items: [] as ProposalQueueItem[], nextCursor: null, total: 0 });
  const proposals = proposalQueue.items;
  const siteVisitEvents = resultValue<ActivityEvent[]>(siteVisitsResult, []);

  const sourceErrors: string[] = [];
  // Pipeline lanes are derived from the newest proposal and site-visit
  // activity per project (#1397). Both reads are capped, so say so when
  // the cap is hit instead of silently misclassifying older projects
  // into an earlier lane.
  if (proposalQueue.nextCursor || proposalQueue.total > proposals.length) {
    sourceErrors.push(
      `Proposal pipeline is based on the ${proposals.length} most recently updated proposals of ${proposalQueue.total}; projects with only older proposals may sit in an earlier lane.`
    );
  }
  if (siteVisitEvents.length >= 100) {
    sourceErrors.push(
      "Site-visit milestones are based on the 100 most recent site visits; older visits may not move a project to Ready to Estimate."
    );
  }
  if (projectsResult.status === "rejected") sourceErrors.push("Projects are temporarily unavailable.");
  if (customersResult.status === "rejected") sourceErrors.push("Customers are temporarily unavailable.");
  if (tasksResult.status === "rejected") sourceErrors.push("Follow-ups are temporarily unavailable.");
  if (proposalsResult.status === "rejected") sourceErrors.push("Proposal pipeline status is temporarily unavailable.");
  if (siteVisitsResult.status === "rejected") sourceErrors.push("Site-visit milestones are temporarily unavailable.");

  // Dark in-card pipeline actions: the role read happens only when the
  // flag is on, so flag-off rendering (and its reads) is unchanged. A
  // failed settings read fails closed — no card controls — while the
  // backend still re-checks crm.write on every commit.
  const pipelineCardActionsEnabled = isCrmPipelineCardActionsEnabled();
  let canActOnPipeline = false;
  let notice: string | null = null;
  if (pipelineCardActionsEnabled) {
    notice = pipelineCardActionNotice((await searchParams).pipelineAction);
    try {
      const settings = await getOrganizationSettings(token);
      canActOnPipeline = hasPermission(settings.currentRole, "crm.write");
    } catch (err) {
      logActionError(err, { action: "crmPipelineCardActionsRole" });
      canActOnPipeline = false;
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Customers"
        description="Follow-ups, the proposal path, and every customer record in one place — no second opportunity database."
        action={
          <div className="flex flex-wrap gap-2">
            <Link href="/customers/new" className={buttonVariants({ variant: "outline" })}>New customer</Link>
            <Link href="/projects/new" className={buttonVariants()}>New lead</Link>
          </div>
        }
      />
      <CrmOverview
        projects={projects}
        customers={customers}
        followUps={followUps}
        proposals={proposals}
        siteVisitEvents={siteVisitEvents}
        sourceErrors={sourceErrors}
        pipelineCardActionsEnabled={pipelineCardActionsEnabled}
        canActOnPipeline={canActOnPipeline}
        pipelineActionNotice={notice}
      />
      {/* Merged landing (Dec 27 pages audit §8): the searchable directory
          that used to be the separate /customers page lives here; that
          route redirects to this section. A failed customer read must not
          render an empty directory — the source banner above already
          names the failure, and an empty list would fake "no customers". */}
      {customersResult.status === "fulfilled" ? (
        <section id="customers" aria-labelledby="customer-directory-heading" className="flex flex-col gap-4">
          <div>
            <h2 id="customer-directory-heading" className="font-heading text-xl font-semibold">All customers</h2>
            <p className="mt-1 text-sm text-muted-foreground">Search every customer record; open one for work, money, files, and contact details.</p>
          </div>
          <CustomerDirectory customers={customers} />
        </section>
      ) : null}
    </div>
  );
}
