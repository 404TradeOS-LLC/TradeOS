"use client";

import { useActionState, useState } from "react";
import { acceptPortalProposalAction, declinePortalProposalAction, requestChangesPortalProposalAction } from "@/app/actions/proposals";
import { SignaturePad } from "@/components/contracts/signature-pad";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

/**
 * DES-10-F7: governed public-portal approval + signature. The customer
 * answers from a redeemed magic-link session — no staff login. Acceptance
 * requires all three: the review confirmation (Figma 361:119: "I have
 * reviewed the scope, allowances and terms."), the printed full name, and
 * a drawn signature. A typed name alone is not attributable, so the
 * submit stays disabled until the pad holds ink, and the server re-checks
 * every requirement. Declining is the same governed path minus the
 * signature, with an optional reason recorded in the audit event.
 */
export function PortalProposalApprovalForm({ proposalId, projectId, expectedUpdatedAt, requestChangesEnabled = false }: { proposalId: string; projectId: string; expectedUpdatedAt?: string; requestChangesEnabled?: boolean }) {
  const [acceptState, acceptAction, acceptPending] = useActionState(acceptPortalProposalAction, undefined);
  const [declineState, declineAction, declinePending] = useActionState(declinePortalProposalAction, undefined);
  const [requestChangesState, requestChangesAction, requestChangesPending] = useActionState(requestChangesPortalProposalAction, undefined);
  const [changeNote, setChangeNote] = useState("");
  const [reviewed, setReviewed] = useState(false);
  const [signerName, setSignerName] = useState("");
  const [hasSignature, setHasSignature] = useState(false);
  const isPending = acceptPending || declinePending || requestChangesPending;
  const canAccept = reviewed && signerName.trim().length > 0 && hasSignature && !isPending;

  return (
    <div className="flex flex-col gap-6">
      <form action={acceptAction} className="flex flex-col gap-4">
        <input type="hidden" name="proposalId" value={proposalId} />
        <input type="hidden" name="projectId" value={projectId} />
        {expectedUpdatedAt ? <input type="hidden" name="expectedUpdatedAt" value={expectedUpdatedAt} /> : null}
        <label className="flex items-start gap-3 text-sm">
          <input
            type="checkbox"
            name="reviewed"
            value="true"
            checked={reviewed}
            onChange={(event) => setReviewed(event.target.checked)}
            className="mt-1"
          />
          <span>I have reviewed the scope, allowances, and terms.</span>
        </label>
        <div className="flex flex-col gap-2">
          <Label htmlFor="portal-signer-name">Full name</Label>
          <Input
            id="portal-signer-name"
            name="signerName"
            value={signerName}
            onChange={(event) => setSignerName(event.target.value)}
            required
            autoComplete="name"
          />
        </div>
        <div className="flex flex-col gap-2">
          <p className="text-sm leading-none font-medium">Drawn signature</p>
          <SignaturePad inputName="signatureDataUrl" onSignatureChange={setHasSignature} />
          <p className="text-xs text-muted-foreground">
            Your signature is recorded with this proposal, together with the name above and the portal link it was signed from.
          </p>
        </div>
        {acceptState?.error && <p role="alert" className="text-sm text-destructive">{acceptState.error}</p>}
        <Button type="submit" disabled={!canAccept}>
          {acceptPending ? "Recording acceptance…" : "Accept proposal"}
        </Button>
      </form>

      <form action={declineAction} className="flex flex-col gap-4 border-t border-border/60 pt-6">
        <input type="hidden" name="proposalId" value={proposalId} />
        <input type="hidden" name="projectId" value={projectId} />
        {expectedUpdatedAt ? <input type="hidden" name="expectedUpdatedAt" value={expectedUpdatedAt} /> : null}
        <div className="flex flex-col gap-2">
          <Label htmlFor="portal-decline-reason">Decline reason (optional)</Label>
          <Textarea id="portal-decline-reason" name="reason" maxLength={500} rows={3} />
        </div>
        {declineState?.error && <p role="alert" className="text-sm text-destructive">{declineState.error}</p>}
        <Button type="submit" variant="outline" disabled={isPending}>
          {declinePending ? "Recording decline…" : "Decline proposal"}
        </Button>
      </form>

      {requestChangesEnabled ? (
        <form action={requestChangesAction} className="flex flex-col gap-4 border-t border-border/60 pt-6">
          <input type="hidden" name="proposalId" value={proposalId} />
          <input type="hidden" name="projectId" value={projectId} />
          {expectedUpdatedAt ? <input type="hidden" name="expectedUpdatedAt" value={expectedUpdatedAt} /> : null}
          <div className="flex flex-col gap-2">
            <Label htmlFor="portal-change-note">Request changes</Label>
            <p className="text-xs text-muted-foreground">
              Not ready to accept or decline? Tell your contractor what to revise. This does not accept the proposal and no payment is due.
            </p>
            <Textarea
              id="portal-change-note"
              name="note"
              maxLength={1000}
              rows={4}
              required
              value={changeNote}
              onChange={(event) => setChangeNote(event.target.value)}
              placeholder="What should change — scope, materials, timing, or price?"
            />
          </div>
          {requestChangesState?.error && <p role="alert" className="text-sm text-destructive">{requestChangesState.error}</p>}
          <Button type="submit" variant="secondary" disabled={isPending || changeNote.trim().length === 0}>
            {requestChangesPending ? "Recording request…" : "Request changes"}
          </Button>
        </form>
      ) : null}
    </div>
  );
}
