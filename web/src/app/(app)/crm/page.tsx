import type { Metadata } from "next";
import Link from "next/link";
import { CrmOverview } from "@/components/crm/crm-overview";
import { PageHeader } from "@/components/shared/page-header";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import {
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
import { loadCrmPageData } from "@/lib/customer-page-load";

export const metadata: Metadata = {
  title: "CRM | TradeOS",
  description: "Leads, customers, follow-ups, and proposal pipeline derived from the TradeOS records that already own the work.",
};

function resultValue<T>(result: PromiseSettledResult<T>, fallback: T): T {
  return result.status === "fulfilled" ? result.value : fallback;
}

export default async function CrmPage() {
  const token = await getSessionToken();
  if (!token) {
    return <EmptyState title="Sign in to view CRM" description="Your customer and pre-job work appear here after authentication." />;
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

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="CRM"
        description="Leads, customers, follow-ups, and the proposal path without a second opportunity database."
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
      />
    </div>
  );
}
