"use client";

import { useId, useState } from "react";
import { useProposalRevision, useReconcilingProposalAction } from "@/components/proposals/proposal-revision";
import { acceptProposalAction } from "@/app/actions/proposals";
import { SignaturePad } from "@/components/contracts/signature-pad";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/**
 * Beta fix-list item #7 (first slice): staff-recorded proposal
 * acceptance captures who accepted. The beta run showed a one-click
 * "Mark accepted" with no signer, so the acceptance carried no proof of
 * who accepted — and the staff portal preview's "Accept proposal" had
 * the same gap. This form requires all
 * three, mirroring the governed portal approval form (DES-10-F7): the
 * customer's printed name, a drawn signature, and staff confirmation
 * that the customer provided them. A typed name alone is not
 * attributable, so the submit stays disabled until the pad holds ink,
 * and the server action re-checks every requirement before the backend
 * records the same signer record the portal path writes (name +
 * signature + signed timestamp, shown by the acceptance card on the
 * staff proposal page and in the portal post-acceptance view).
 *
 * This is bounded in-app acceptance evidence (ADR-007), not a legal
 * e-signature claim: no signer identity is verified, and no signer
 * IP/user-agent is recorded — those would be the staff member's, not
 * the signer's.
 */
export function StaffProposalAcceptanceForm({
  projectId,
  proposalId,
  submitLabel = "Mark accepted",
}: {
  projectId: string;
  proposalId: string;
  submitLabel?: string;
}) {
  const { revision } = useProposalRevision();
  const [acceptState, acceptAction, acceptPending] = useReconcilingProposalAction(acceptProposalAction);
  const [signerName, setSignerName] = useState("");
  const [hasSignature, setHasSignature] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const nameInputId = useId();
  const canAccept = signerName.trim().length > 0 && hasSignature && confirmed && !acceptPending;

  return (
    <form action={acceptAction} className="space-y-3 rounded-lg border border-border/70 bg-muted/20 p-4">
      <input type="hidden" name="proposalId" value={proposalId} />
      <input type="hidden" name="projectId" value={projectId} />
      {revision ? <input type="hidden" name="expectedUpdatedAt" value={revision} /> : null}
      <div>
        <p className="font-medium">Record customer acceptance</p>
        <p className="mt-1 text-xs text-muted-foreground">
          Capture the name and signature the customer provided. This records the acceptance with proof — the signed
          record shows on the proposal and in the portal.
        </p>
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor={nameInputId}>Customer full name</Label>
        <Input
          id={nameInputId}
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
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          name="confirmed"
          value="true"
          checked={confirmed}
          onChange={(event) => setConfirmed(event.target.checked)}
          required
          className="mt-1"
        />
        <span>The customer provided this name and signature.</span>
      </label>
      {acceptState?.error && <p role="alert" className="text-sm text-destructive">{acceptState.error}</p>}
      <Button type="submit" className="w-full" disabled={!canAccept}>
        {acceptPending ? "Recording acceptance…" : submitLabel}
      </Button>
    </form>
  );
}
