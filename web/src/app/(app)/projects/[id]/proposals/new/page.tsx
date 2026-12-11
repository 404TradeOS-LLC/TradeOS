import { randomUUID } from "node:crypto";
import { getProject, getProjectProposalDraft } from "@/lib/api";
import { latestCapturedSiteVisit } from "@/lib/site-visit-scheduling";
import { ProposalContextPanel } from "@/components/proposals/proposal-context-panel";
import { PageHeader } from "@/components/shared/page-header";
import { getSessionToken } from "@/lib/session";
import { NewProposalForm } from "./form";

export default async function NewProposalPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ estimateId?: string; confirmedNoMatch?: string }> }) {
  const { id } = await params;
  const { estimateId, confirmedNoMatch } = await searchParams;
  const token = await getSessionToken();
  const [project, draft] = await Promise.all([getProject(token ?? "", id), getProjectProposalDraft(token ?? "", id)]);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Proposal Review"
        description="Start with the AI draft, then tighten language, exclusions, and pricing before sending anything to the customer."
        backHref={`/projects/${id}`}
        backLabel="Back to project"
      />
      <div className="grid gap-6 xl:grid-cols-[1.15fr_0.85fr]">
        <NewProposalForm
          initialIdempotencyKey={randomUUID()}
          projectId={id}
          estimates={project.estimates}
          draft={draft}
          initialEstimateId={estimateId}
          // DES-10 Status Check: set when the contractor returns from the
          // Status Check screen after confirming no matching draft was
          // present. The create action records the explicit confirmation
          // as an activity event on a fresh create.
          confirmedNoMatch={confirmedNoMatch === "1"}
        />
        <ProposalContextPanel projectId={project.id} latestVisit={latestCapturedSiteVisit(project.siteVisits)} projectFiles={project.projectFiles} />
      </div>
    </div>
  );
}
