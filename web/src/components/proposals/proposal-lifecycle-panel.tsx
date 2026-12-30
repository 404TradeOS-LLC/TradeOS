"use client";

import { useActionState, useState } from "react";
import { useProposalRevision, useReconcilingProposalAction } from "@/components/proposals/proposal-revision";
import Link from "next/link";
import { createContractAction } from "@/app/actions/contracts";
import { acceptOfflineProposalAction, duplicateProposalAction, rejectProposalAction, resendProposalAction, sendProposalAction } from "@/app/actions/proposals";
import { StaffProposalAcceptanceForm } from "@/components/proposals/staff-proposal-acceptance-form";
import { StatusBadge } from "@/components/shared/status-badge";
import { Timeline } from "@/components/shared/timeline";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { Proposal } from "@/lib/api";
import { buildProposalTimeline, formatDateTime, getProposalDisplayStatus } from "@/lib/document-workflow";

interface ProposalLifecyclePanelProps {
  projectId: string;
  proposal: Proposal;
  // The project's linked customer (from the detail page's project load).
  // Send/resend are blocked without one — beta fix-list item #6: a proposal
  // must never flip to "sent" with no recipient.
  customer: { name: string; email: string | null } | null;
}

export function ProposalLifecyclePanel({ projectId, proposal, customer }: ProposalLifecyclePanelProps) {
  // Lifecycle forms present the editor's pinned revision and reconcile
  // the post-transition revision (#1728); this panel must render inside
  // ProposalRevisionProvider, shared with the editor.
  const { revision } = useProposalRevision();
  const [sendState, sendFormAction, sendPending] = useReconcilingProposalAction(sendProposalAction);
  const [resendState, resendFormAction, resendPending] = useReconcilingProposalAction(resendProposalAction);
  const [offlineState, offlineFormAction, offlinePending] = useReconcilingProposalAction(acceptOfflineProposalAction);
  const [rejectState, rejectFormAction, rejectPending] = useReconcilingProposalAction(rejectProposalAction);
  const [contractState, contractFormAction, contractPending] = useActionState(createContractAction, undefined);
  const [duplicateState, duplicateFormAction, duplicatePending] = useActionState(duplicateProposalAction, undefined);

  const isPending = sendPending || resendPending || offlinePending || rejectPending || contractPending || duplicatePending;
  const displayStatus = getProposalDisplayStatus(proposal);
  const timeline = buildProposalTimeline(proposal);
  // Beta fix-list item #6: Send needs a real recipient. A linked customer
  // without an email address is the same as no customer — there is nowhere
  // to send the proposal to.
  const recipientEmail = customer?.email?.trim() || null;
  const recipient = customer && recipientEmail ? { name: customer.name, email: recipientEmail } : null;
  const [confirmingSend, setConfirmingSend] = useState(false);

  return (
    <Card className="border-border/70">
      <CardHeader>
        <CardTitle>Workflow actions</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="rounded-xl border border-border/60 bg-muted/20 p-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-sm font-medium">Current stage</div>
              <p className="mt-1 text-sm text-muted-foreground">{getStatusDescription(displayStatus)}</p>
            </div>
            <StatusBadge status={displayStatus} />
          </div>
        </div>

        <Timeline
          items={timeline.map((item) => ({ label: item.title, value: formatDateTime(item.at), active: item.active }))}
        />

        {proposal.status === "draft" && (
          <form action={sendFormAction} className="space-y-3">
            <HiddenFields projectId={projectId} proposalId={proposal.id} expectedUpdatedAt={revision} />
            {recipient ? (
              confirmingSend ? (
                <div className="space-y-3 rounded-lg border border-border/70 bg-muted/20 p-4">
                  <p className="text-sm">
                    Send this proposal to <span className="font-medium">{recipient.name}</span> (
                    <span className="font-medium">{recipient.email}</span>)?
                  </p>
                  <div className="flex gap-2">
                    <Button type="submit" className="flex-1" disabled={isPending}>
                      {sendPending ? "Sending…" : "Confirm send"}
                    </Button>
                    <Button type="button" variant="outline" className="flex-1" disabled={isPending} onClick={() => setConfirmingSend(false)}>
                      Cancel
                    </Button>
                  </div>
                </div>
              ) : (
                <>
                  <p className="text-sm text-muted-foreground">
                    Sends to {recipient.name} ({recipient.email}).
                  </p>
                  <Button type="button" className="w-full" disabled={isPending} onClick={() => setConfirmingSend(true)}>
                    Send to customer
                  </Button>
                </>
              )
            ) : (
              <>
                <Button type="submit" className="w-full" disabled>
                  Send to customer
                </Button>
                <p className="text-sm text-muted-foreground">
                  Link a customer first — this project has {customer ? "a customer with no email address" : "no customer linked"} to send
                  to.{" "}
                  <Link href={`/projects/${projectId}/edit`} className="font-medium text-foreground underline">
                    Link a customer in Edit project
                  </Link>
                </p>
              </>
            )}
            {sendState?.error && <p role="alert" className="text-sm text-destructive">{sendState.error}</p>}
          </form>
        )}

        {proposal.status === "draft" && (
          <form action={offlineFormAction} className="space-y-3 rounded-lg border border-border/70 bg-muted/20 p-4">
            <HiddenFields projectId={projectId} proposalId={proposal.id} expectedUpdatedAt={revision} />
            <div>
              <p className="font-medium">Customer accepted outside TradeOS</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Use only after the customer has actually approved the final written scope and price.
                This records an internal approval; it does not email the proposal or create a customer signature.
              </p>
            </div>
            <label className="grid gap-1 text-sm font-medium">
              How did the customer approve?
              <select name="channel" defaultValue="" required className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm">
                <option value="" disabled>Choose an approval method</option>
                <option value="in_person">In person</option>
                <option value="phone">Phone</option>
                <option value="signed_document">Signed copy received outside TradeOS</option>
              </select>
            </label>
            <label className="grid gap-1 text-sm font-medium">
              Approval note
              <textarea
                name="note"
                minLength={10}
                maxLength={500}
                required
                rows={3}
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                placeholder="Who approved the written scope and price, and when?"
              />
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" name="confirmed" value="true" required className="mt-1" />
              <span>I confirm the customer approved the scope and final price outside TradeOS.</span>
            </label>
            <Button type="submit" variant="secondary" className="w-full" disabled={isPending}>
              {offlinePending ? "Recording acceptance…" : "Record offline acceptance"}
            </Button>
            {offlineState?.error && <p role="alert" className="text-sm text-destructive">{offlineState.error}</p>}
          </form>
        )}

        {(proposal.status === "sent" || proposal.status === "viewed") && (
          <div className="space-y-3">
            <form action={resendFormAction} className="space-y-3">
              <HiddenFields projectId={projectId} proposalId={proposal.id} expectedUpdatedAt={revision} />
              {recipient ? (
                <p className="text-sm text-muted-foreground">
                  Resends to {recipient.name} ({recipient.email}).
                </p>
              ) : (
                <p className="text-sm text-muted-foreground">
                  The linked customer was removed or has no email address — link a customer with an email before resending.{" "}
                  <Link href={`/projects/${projectId}/edit`} className="font-medium text-foreground underline">
                    Link a customer in Edit project
                  </Link>
                </p>
              )}
              <Button type="submit" variant="outline" className="w-full" disabled={isPending || !recipient}>
                {resendPending ? "Resending…" : "Resend proposal"}
              </Button>
              {resendState?.error && <p role="alert" className="text-sm text-destructive">{resendState.error}</p>}
            </form>
            <StaffProposalAcceptanceForm projectId={projectId} proposalId={proposal.id} />
            <form action={rejectFormAction} className="space-y-3">
              <HiddenFields projectId={projectId} proposalId={proposal.id} expectedUpdatedAt={revision} />
              <Button type="submit" variant="outline" className="w-full" disabled={isPending}>
                {rejectPending ? "Saving…" : "Mark declined"}
              </Button>
              {rejectState?.error && <p role="alert" className="text-sm text-destructive">{rejectState.error}</p>}
            </form>
          </div>
        )}

        {proposal.status === "accepted" && (
          <form action={contractFormAction} className="space-y-3">
            <HiddenFields projectId={projectId} proposalId={proposal.id} expectedUpdatedAt={revision} />
            <Button type="submit" className="w-full" disabled={isPending}>
              {contractPending ? "Creating…" : "Create contract"}
            </Button>
            <p className="text-sm text-muted-foreground">Carry the approved scope and terms directly into a signable contract.</p>
            {contractState?.error && <p role="alert" className="text-sm text-destructive">{contractState.error}</p>}
          </form>
        )}

        {proposal.status === "accepted" && (
          <div className="space-y-2">
            <Link
              href={`/projects/${projectId}/jobs/new?proposalId=${proposal.id}`}
              className={buttonVariants({ variant: "secondary", className: "w-full" })}
            >
              Create field job from accepted proposal
            </Link>
            <p className="text-sm text-muted-foreground">
              Confirm the service address and carry the approved scope and price into an unscheduled job.
              Scheduling and crew assignment remain separate actions.
            </p>
          </div>
        )}

        {proposal.status === "changes_requested" && (
          <div className="space-y-3">
            <div className="space-y-2 rounded-lg border border-border/70 bg-muted/20 p-4 text-sm">
              <p className="font-medium">Customer requested changes{proposal.changesRequestedAt ? ` on ${formatDateTime(proposal.changesRequestedAt)}` : ""}</p>
              {proposal.changeRequestNote ? <p className="whitespace-pre-wrap text-muted-foreground">{proposal.changeRequestNote}</p> : null}
              <p className="text-xs text-muted-foreground">Revise the proposal, then resend it for a fresh accept / decline / request-changes response. Nothing was accepted and no payment is due.</p>
            </div>
            <form action={resendFormAction} className="space-y-3">
              <HiddenFields projectId={projectId} proposalId={proposal.id} expectedUpdatedAt={revision} />
              <Button type="submit" variant="outline" className="w-full" disabled={isPending || !recipient}>
                {resendPending ? "Resending…" : "Resend revised proposal"}
              </Button>
              {resendState?.error && <p role="alert" className="text-sm text-destructive">{resendState.error}</p>}
            </form>
            <form action={duplicateFormAction} className="space-y-3">
              <HiddenFields projectId={projectId} proposalId={proposal.id} expectedUpdatedAt={revision} />
              <Button type="submit" variant="outline" className="w-full" disabled={isPending}>
                {duplicatePending ? "Duplicating…" : "Duplicate proposal into new draft"}
              </Button>
              {duplicateState?.error && <p role="alert" className="text-sm text-destructive">{duplicateState.error}</p>}
            </form>
          </div>
        )}

        {proposal.status === "declined" && (
          <form action={duplicateFormAction} className="space-y-3">
            <HiddenFields projectId={projectId} proposalId={proposal.id} expectedUpdatedAt={revision} />
            <Button type="submit" variant="outline" className="w-full" disabled={isPending}>
              {duplicatePending ? "Duplicating…" : "Duplicate proposal into new draft"}
            </Button>
            <p className="text-sm text-muted-foreground">Revise scope or pricing on a clean copy and resend when you are ready to re-engage.</p>
            {duplicateState?.error && <p role="alert" className="text-sm text-destructive">{duplicateState.error}</p>}
          </form>
        )}
      </CardContent>
    </Card>
  );
}

function HiddenFields({
  projectId,
  proposalId,
  expectedUpdatedAt,
}: {
  projectId: string;
  proposalId: string;
  expectedUpdatedAt?: string;
}) {
  return (
    <>
      <input type="hidden" name="proposalId" value={proposalId} />
      <input type="hidden" name="projectId" value={projectId} />
      {expectedUpdatedAt ? (
        <input type="hidden" name="expectedUpdatedAt" value={expectedUpdatedAt} />
      ) : null}
    </>
  );
}

function getStatusDescription(status: string) {
  switch (status) {
    case "draft":
      return "Finish the proposal and send the PDF, or record a verified in-person/phone acceptance without sending it.";
    case "sent":
      return "The proposal has been issued. Update the record as soon as the customer responds.";
    case "viewed":
      return "The customer has reviewed the proposal. This is a good moment to follow up and close open questions.";
    case "accepted":
      return "The customer approved the proposal. Next, generate the contract so production handoff stays attached to the same project.";
    case "changes_requested":
      return "The customer asked for a revision. Update scope or pricing, then resend for a fresh response.";
    case "declined":
      return "The current draft did not move forward. Use the project context to revise and resend a stronger version.";
    case "expired":
      return "The sent proposal aged beyond the validity window. Resend it or duplicate a fresh draft before re-engaging the customer.";
    default:
      return "Review the current proposal state and keep the workflow moving.";
  }
}
