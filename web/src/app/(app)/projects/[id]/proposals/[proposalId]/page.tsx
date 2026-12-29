import Link from "next/link";
import { notFound } from "next/navigation";
import { ActivityTimeline } from "@/components/shared/activity-timeline";
import { ConnectionLine } from "@/components/motion/connection-line";
import { ProposalAcceptanceCard } from "@/components/proposals/proposal-acceptance-card";
import { ProposalContextPanel } from "@/components/proposals/proposal-context-panel";
import { ProposalLifecyclePanel } from "@/components/proposals/proposal-lifecycle-panel";
import { ProposalReviewForm } from "@/components/proposals/proposal-review-form";
import { ProposalRevisionProvider } from "@/components/proposals/proposal-revision";
import { ProposalSelectionsAllowances } from "@/components/proposals/proposal-selections-allowances";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { SummaryMetricCard } from "@/components/shared/summary-metric-card";
import { EmptyState } from "@/components/ui/empty-state";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getProject, getProposal } from "@/lib/api";
import { latestCapturedSiteVisit } from "@/lib/site-visit-scheduling";
import { buildProposalTimeline, formatInvoiceCurrency, getProposalDisplayStatus } from "@/lib/document-workflow";
import { PROPOSAL_REPLAY_NOTICE, isValidIdempotencyKey } from "@/lib/proposal-status-check";
import { ClearProposalAttemptKey } from "@/components/proposals/clear-proposal-attempt-key";
import { getSessionToken } from "@/lib/session";

export default async function ProposalDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; proposalId: string }>;
  searchParams: Promise<{ replayed?: string; created?: string; recovered?: string; key?: string }>;
}) {
  const [{ id: projectId, proposalId }, resolvedSearchParams] = await Promise.all([params, searchParams]);
  const token = await getSessionToken();
  const [project, proposal] = await Promise.all([getProject(token ?? "", projectId), getProposal(token ?? "", proposalId)]);
  // A proposal belongs to exactly one project. A URL pairing project A with
  // proposal B must not render A's customer in B's send confirmation — the
  // lifecycle panel sends the loaded proposal, not the loaded project.
  if (proposal.projectId !== project.id) notFound();
  const paymentSchedule = Array.isArray(proposal.paymentScheduleJson) ? proposal.paymentScheduleJson : [];
  const timeline = buildProposalTimeline(proposal);
  const displayStatus = getProposalDisplayStatus(proposal);
  // Status-aware layout (pages audit §8): draft/declined work in the
  // editor; sent/viewed lead with what the customer has and keep the
  // editor collapsed behind the resend warning; accepted is immutable,
  // so no editor renders at all (the backend refuses those writes).
  const editorOpen = proposal.status === "draft" || proposal.status === "declined";
  const editorCollapsed = proposal.status === "sent" || proposal.status === "viewed";
  // Staff snapshot shows the frozen amounts the customer sees, not live
  // edits that have not been resent.
  // Drafts (no snapshot yet) show the live fields as entered; once sent,
  // the card shows the frozen record the customer has.
  // Read each metric from its own frozen field: a single range
  // endpoint displays as one amount but is not a final price.
  const snapshotLow = proposal.sendSnapshot ? proposal.sendSnapshot.priceLow : proposal.priceLow;
  const snapshotHigh = proposal.sendSnapshot ? proposal.sendSnapshot.priceHigh : proposal.priceHigh;
  const snapshotFinal = proposal.sendSnapshot ? proposal.sendSnapshot.finalPrice : proposal.finalPrice;
  // DES-10 status check (S2): a replay must never look identical to a
  // fresh create. The redirect lands here with ?replayed=1 and the notice
  // says the draft already existed. Both landing markers also clear the
  // resolved attempt key so a later new attempt mints fresh. A recovery
  // landing (?recovered=1, opened from the status-check screen's matching
  // draft) resolves the attempt the same way. Every landing carries the
  // resolved attempt's key; the clearer removes storage only when its
  // current value still matches that key, so revisiting an older landing
  // URL after a newer attempt started cannot delete the newer key.
  const showReplayNotice = resolvedSearchParams.replayed === "1";
  const clearAttemptKey =
    showReplayNotice || resolvedSearchParams.created === "1" || resolvedSearchParams.recovered === "1";
  const resolvedKey =
    resolvedSearchParams.key && isValidIdempotencyKey(resolvedSearchParams.key)
      ? resolvedSearchParams.key
      : null;

  return (
    <div className="flex flex-col gap-6">
      {clearAttemptKey && (
        <ClearProposalAttemptKey projectId={projectId} estimateId={proposal.estimateId} resolvedKey={resolvedKey} />
      )}
      {showReplayNotice && (
        <p role="status" className="rounded-lg border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-foreground">
          {PROPOSAL_REPLAY_NOTICE}
        </p>
      )}
      <PageHeader
        title="Proposal Review"
        description="Review the final scope, pricing, and payment milestones before the proposal goes out. Keep this page as the source of truth from internal review through customer decision."
        breadcrumbs={[{ label: project.name, href: `/projects/${projectId}` }, { label: "Proposal Review" }]}
        action={<StatusBadge status={displayStatus} />}
      />

      {/* Send/resend/accept first: reachable in one phone scroll at
          every status instead of eight cards down (pages audit §2.4). */}
      {/* One pinned revision token shared by the lifecycle panel, the
          editor, and the selections/allowances forms; keyed by proposal
          so navigating to another proposal remounts with its revision.
          Lifecycle actions present the pinned token and reconcile the
          post-transition revision (#1728). */}
      <ProposalRevisionProvider key={proposal.id} initialUpdatedAt={proposal.updatedAt}>
      <ProposalLifecyclePanel projectId={projectId} proposal={proposal} customer={project.customer} />

      <div className="grid gap-6 xl:grid-cols-[1.15fr_0.85fr]">
        <div className="grid gap-6">
          {editorOpen && (
            <Card className="border-border/70">
              <CardHeader>
                <CardTitle>{proposal.status === "declined" ? "Revise proposal" : "Draft editor"}</CardTitle>
              </CardHeader>
              <CardContent>
                <ProposalReviewForm projectId={projectId} proposal={proposal} />
              </CardContent>
            </Card>
          )}
          {editorCollapsed && (
            <details className="rounded-xl border border-border/70 bg-card">
              <summary className="min-h-11 cursor-pointer px-6 py-4 font-semibold">
                Edit proposal — changes reach the customer only after you resend
              </summary>
              <div className="px-6 pb-6">
                <ProposalReviewForm projectId={projectId} proposal={proposal} />
              </div>
            </details>
          )}
          {proposal.status === "accepted" && (
            <Card className="border-border/70">
              <CardHeader>
                <CardTitle>Accepted proposal</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-muted-foreground">
                  This proposal is accepted and can no longer be edited. Use a change order or duplicate it for a new revision.
                </p>
              </CardContent>
            </Card>
          )}

          <ProposalSelectionsAllowances projectId={projectId} proposal={proposal} />
        </div>

        <div className="grid gap-6">
          <Card className="border-border/70 bg-muted/10">
            <CardHeader>
              <CardTitle>Proposal snapshot</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 text-sm">
              <div>
                <div className="text-xs uppercase tracking-[0.2em] text-muted-foreground">Customer</div>
                <div className="mt-1 font-medium">{project.customer?.name ?? "No customer linked"}</div>
              </div>
              <div>
                <div className="text-xs uppercase tracking-[0.2em] text-muted-foreground">Project address</div>
                <div className="mt-1">{project.siteAddress ?? "No address saved"}</div>
              </div>
              <div>
                <div className="text-xs uppercase tracking-[0.2em] text-muted-foreground">Next milestone</div>
                <div className="mt-1 font-medium">{getNextMilestone(displayStatus)}</div>
              </div>
              {proposal.estimateId ? (
                <div>
                  <div className="text-xs uppercase tracking-[0.2em] text-muted-foreground">Source</div>
                  <div className="mt-1">
                    <ConnectionLine sourceLabel="Estimate" destinationLabel="Proposal" status="confirmed" />
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Created from an estimate. The proposal draft exists as its own record; previewing it never creates a second document.
                  </p>
                </div>
              ) : null}
              <div className="grid gap-3 md:grid-cols-3 xl:grid-cols-1">
                <SummaryMetricCard label="Low" value={formatInvoiceCurrency(snapshotLow)} />
                <SummaryMetricCard label="High" value={formatInvoiceCurrency(snapshotHigh)} />
                <SummaryMetricCard label={proposal.sendSnapshot ? "Final (as sent)" : "Final"} value={formatInvoiceCurrency(snapshotFinal)} />
              </div>
              <div className="flex flex-col gap-3">
                <Link href={`/projects/${projectId}/proposals/${proposal.id}/preview`} className={buttonVariants()}>
                  Preview PDF
                </Link>
                <a
                  href={`/api/documents/proposals/${proposal.id}/pdf`}
                  target="_blank"
                  rel="noreferrer"
                  className={buttonVariants({ variant: "outline" })}
                >
                  Download PDF
                </a>
              </div>
            </CardContent>
          </Card>

          <ProposalAcceptanceCard proposal={proposal} />

          <ActivityTimeline title="Proposal activity" items={timeline} />

          <details className="rounded-xl border border-border/70 bg-card">
            <summary className="min-h-11 cursor-pointer px-6 py-4 font-semibold">Payment schedule</summary>
            <div className="px-6 pb-6">
              {proposal.paymentTerms ? (
                <ul className="space-y-3 text-sm">
                  {proposal.paymentTerms.rows.map((row) => (
                    <li key={`${row.label}-${row.sortOrder}`} className="rounded-lg border border-border/60 p-3">
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="font-medium">
                          {row.label}
                          {row.kind === "deposit" ? " (deposit)" : ""}
                        </span>
                        <span>{formatInvoiceCurrency(row.amountCents / 100)}</span>
                      </div>
                      <div className="text-muted-foreground">
                        {row.basis === "percent" && row.percentBp !== null
                          ? `${row.percentBp / 100}% · `
                          : row.basis === "remainder"
                            ? "Balance · "
                            : ""}
                        {row.dueTrigger.replaceAll("_", " ")}
                        {row.dueDate ? ` · ${row.dueDate}` : ""}
                      </div>
                      {row.notes && <div className="mt-1 text-muted-foreground">{row.notes}</div>}
                    </li>
                  ))}
                  {proposal.paymentTerms.paymentTermsNote && (
                    <li className="text-muted-foreground">{proposal.paymentTerms.paymentTermsNote}</li>
                  )}
                </ul>
              ) : paymentSchedule.length === 0 ? (
                <EmptyState title="No payment schedule saved." description="Add milestone payments before sending the proposal." />
              ) : (
                <ul className="space-y-3 text-sm">
                  {paymentSchedule.map((entry, index) => {
                    const item = entry as { label?: string; amountPercent?: number; notes?: string };
                    return (
                      <li key={`${item.label ?? "payment"}-${index}`} className="rounded-lg border border-border/60 p-3">
                        <div className="font-medium">{item.label ?? `Payment ${index + 1}`}</div>
                        <div className="text-muted-foreground">{item.amountPercent ?? 0}%</div>
                        {item.notes && <div className="mt-1 text-muted-foreground">{item.notes}</div>}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </details>

          <details className="rounded-xl border border-border/70">
            <summary className="min-h-11 cursor-pointer px-6 py-4 font-semibold">Intake context &amp; photos</summary>
            <ProposalContextPanel projectId={project.id} latestVisit={latestCapturedSiteVisit(project.siteVisits)} projectFiles={project.projectFiles} />
          </details>
        </div>
      </div>
      </ProposalRevisionProvider>
    </div>
  );
}

function getNextMilestone(status: string) {
  switch (status) {
    case "draft":
      return "Issue the proposal to the customer";
    case "sent":
      return "Track the customer response";
    case "viewed":
      return "Follow up and close the decision";
    case "accepted":
      return "Create the contract and hand off to a field job";
    case "declined":
      return "Revise and resend a stronger draft";
    case "expired":
      return "Reissue or duplicate a fresh proposal";
    default:
      return "Review the current state";
  }
}
