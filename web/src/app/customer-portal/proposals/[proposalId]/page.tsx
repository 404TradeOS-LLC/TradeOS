import Link from "next/link";
import { ActivityTimeline } from "@/components/shared/activity-timeline";
import { StatusBadge } from "@/components/shared/status-badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PortalProposalApprovalForm } from "@/components/proposals/portal-proposal-approval-form";
import { ProposalInvestment } from "@/components/proposals/proposal-investment";
import { ProposalSelectionsAllowancesReadonly } from "@/components/proposals/proposal-selections-allowances-readonly";
import { PortalPaymentSchedule } from "@/components/customer-portal/portal-payment-schedule";
import { getPortalProposal, getPortalProject } from "@/lib/api";
import { buildProposalTimeline, formatDateTime, getProposalDisplayStatus } from "@/lib/document-workflow";
import { resolveProposalSnapshotText } from "@/lib/proposal-investment";

export default async function CustomerPortalProposalPage({ params }: { params: Promise<{ proposalId: string }> }) {
  const { proposalId } = await params;
  let proposal: Awaited<ReturnType<typeof getPortalProposal>> | undefined;
  let project: Awaited<ReturnType<typeof getPortalProject>> | undefined;
  let accessUnavailable = false;
  try {
    proposal = await getPortalProposal(proposalId);
    project = await getPortalProject(proposal.projectId);
  } catch {
    accessUnavailable = true;
  }
  if (accessUnavailable || !proposal || !project) return <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center gap-4 px-6"><h1 className="text-2xl font-semibold">Portal access required</h1><p className="text-muted-foreground">Open the customer portal invitation from your contractor to continue.</p></main>;
  return <main className="mx-auto flex min-h-screen w-full max-w-5xl flex-col gap-6 px-6 py-10"><div className="space-y-3"><Link href={`/customer-portal/projects/${project.id}`} className="text-sm text-muted-foreground underline">← Back to project</Link><h1 className="text-3xl font-semibold tracking-tight">Proposal review</h1><div><StatusBadge status={getProposalDisplayStatus(proposal)} /></div></div><div className="grid gap-6 xl:grid-cols-[1.05fr_0.95fr]"><Card><CardHeader><CardTitle>Project summary</CardTitle></CardHeader><CardContent className="space-y-4 text-sm"><div><div className="text-xs uppercase tracking-[0.18em] text-muted-foreground">Project</div><div className="mt-1 font-medium">{project.name}</div></div><div><div className="text-xs uppercase tracking-[0.18em] text-muted-foreground">Scope of work</div><div className="mt-1 whitespace-pre-wrap text-muted-foreground">{resolveProposalSnapshotText(proposal, "scopeOfWork", proposal.scopeOfWork) ?? "Scope will be finalized before production."}</div></div><div><div className="text-xs uppercase tracking-[0.18em] text-muted-foreground">Investment</div><div className="mt-1"><ProposalInvestment proposal={proposal} /></div></div><div><div className="text-xs uppercase tracking-[0.18em] text-muted-foreground">Timeline</div><div className="mt-1 text-muted-foreground">{resolveProposalSnapshotText(proposal, "timeline", proposal.timeline) ?? "Scheduling to be confirmed"}</div></div></CardContent></Card><ActivityTimeline title="Proposal timeline" items={buildProposalTimeline(proposal)} /></div><ProposalSelectionsAllowancesReadonly selections={proposal.selections ?? []} allowances={proposal.allowances ?? []} allowancesTotal={proposal.allowancesTotal ?? (proposal.allowances ?? []).reduce((sum, allowance) => sum + allowance.amount, 0)} allowanceLabels={Object.fromEntries((proposal.sendSnapshot?.allowances ?? []).map((allowance) => [allowance.id, allowance.label]))} />
  <PortalPaymentSchedule terms={proposal.paymentTerms ?? null} />
  <Card>
    <CardHeader><CardTitle>Approval</CardTitle></CardHeader>
    <CardContent className="space-y-4">
      {(proposal.status === "sent" || proposal.status === "viewed") ? (
        <PortalProposalApprovalForm proposalId={proposal.id} projectId={project.id} expectedUpdatedAt={proposal.updatedAt} requestChangesEnabled={process.env.PORTAL_PROPOSAL_REQUEST_CHANGES_ENABLED === "true"} />
      ) : proposal.status === "accepted" ? (
        <div className="space-y-2 text-sm">
          <p className="text-muted-foreground">Accepted by {proposal.signerName ?? "the customer"}{proposal.signedAt ? ` on ${formatDateTime(proposal.signedAt)}` : ""}.</p>
          {proposal.signatureDataUrl ? (
            <>
              <div className="rounded-lg bg-white p-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={proposal.signatureDataUrl}
                  alt="Captured customer signature"
                  className="h-16 w-auto max-w-full"
                />
              </div>
              <p className="text-muted-foreground">The signature is recorded with this proposal, together with the portal link it was accepted from.</p>
            </>
          ) : null}
        </div>
      ) : proposal.status === "changes_requested" ? (
        <div className="space-y-2 text-sm">
          <p className="text-muted-foreground">Changes requested{proposal.changesRequestedAt ? ` on ${formatDateTime(proposal.changesRequestedAt)}` : proposal.respondedAt ? ` on ${formatDateTime(proposal.respondedAt)}` : ""}. Your contractor will revise and resend the proposal — nothing is accepted and no payment is due.</p>
          {proposal.changeRequestNote ? <p className="whitespace-pre-wrap text-muted-foreground">{proposal.changeRequestNote}</p> : null}
        </div>
      ) : proposal.status === "declined" ? (
        <div className="space-y-2 text-sm">
          <p className="text-muted-foreground">Declined{proposal.respondedAt ? ` on ${formatDateTime(proposal.respondedAt)}` : ""}.</p>
          {proposal.declinedReason ? <p className="whitespace-pre-wrap text-muted-foreground">{proposal.declinedReason}</p> : null}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">This proposal is not open for approval.</p>
      )}
    </CardContent>
  </Card>
  <Card><CardHeader><CardTitle>Document</CardTitle></CardHeader><CardContent><a href={`/api/customer-portal/proposals/${proposal.id}/pdf`} target="_blank" rel="noreferrer" className={buttonVariants({ variant: "outline" })}>Download proposal PDF</a></CardContent></Card></main>;
}
