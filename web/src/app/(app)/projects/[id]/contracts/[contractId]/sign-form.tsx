"use client";

import { useActionState, useState } from "react";
import { signContractAction } from "@/app/actions/contracts";
import { SignaturePad } from "@/components/contracts/signature-pad";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function SignContractForm({ contractId, projectId, portal = false }: { contractId: string; projectId: string; portal?: boolean }) {
  const [state, formAction, isPending] = useActionState(signContractAction, undefined);
  const [attested, setAttested] = useState(false);
  const [signerName, setSignerName] = useState("");

  // Staff signing is governed in-person signing: the customer signs on
  // this device and staff explicitly attest they were present. Signing
  // for an absent customer is not offered — use the portal link.
  const staffReady = portal || (attested && signerName.trim().length > 0);

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <input type="hidden" name="contractId" value={contractId} />
      <input type="hidden" name="projectId" value={projectId} />
      <input type="hidden" name="portal" value={portal ? "true" : "false"} />
      {!portal && (
        <p className="text-sm text-muted-foreground">
          In-person signing: hand this device to the customer to type their name and draw their signature. If the
          customer is not with you, use the customer portal link instead — do not sign on their behalf.
        </p>
      )}
      <div className="flex flex-col gap-2">
        <Label htmlFor="signerName">{portal ? "Signer name" : "Customer's typed name"}</Label>
        <Input
          id="signerName"
          name="signerName"
          required
          value={signerName}
          onChange={(event) => setSignerName(event.target.value)}
          autoComplete="off"
        />
      </div>
      {/* Portal signing attributes the signature to the customer
          record's email server-side; the portal schema is strict and
          does not accept a signerEmail key. */}
      {!portal && (
        <div className="flex flex-col gap-2">
          <Label htmlFor="signerEmail">Signer email</Label>
          <Input id="signerEmail" name="signerEmail" type="email" />
        </div>
      )}
      <div className="flex flex-col gap-2">
        <Label>Drawn signature{portal ? "" : " (required)"}</Label>
        <SignaturePad inputName="signatureDataUrl" />
      </div>
      {!portal && (
        <label className="flex min-h-11 cursor-pointer items-start gap-2 text-sm">
          <input
            type="checkbox"
            name="customerPresentAttested"
            value="true"
            required
            checked={attested}
            onChange={(event) => setAttested(event.target.checked)}
            className="mt-0.5"
          />
          <span>
            I attest the customer named above is present with me and personally typed their name and drew this
            signature. This attestation is recorded in the contract audit trail.
          </span>
        </label>
      )}
      {state?.error && <p role="alert" className="text-sm text-destructive">{state.error}</p>}
      <Button type="submit" disabled={isPending || !staffReady}>
        {isPending ? "Signing…" : portal ? "Sign contract" : "Record in-person signature"}
      </Button>
    </form>
  );
}
