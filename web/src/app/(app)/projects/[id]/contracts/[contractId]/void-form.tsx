"use client";

import { useActionState, useState } from "react";
import { voidContractAction } from "@/app/actions/contracts";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

/**
 * Void is destructive and was one click. It now takes a deliberate
 * second step with a stated reason, which is recorded in the contract
 * audit trail.
 */
export function VoidContractForm({ contractId, projectId }: { contractId: string; projectId: string }) {
  const [state, formAction, isPending] = useActionState(voidContractAction, undefined);
  const [confirming, setConfirming] = useState(false);
  const [reason, setReason] = useState("");

  if (!confirming) {
    return (
      <Button type="button" variant="destructive" onClick={() => setConfirming(true)}>
        Void contract
      </Button>
    );
  }

  return (
    <form action={formAction} className="flex flex-col gap-3 rounded-xl border border-destructive/40 p-4">
      <input type="hidden" name="contractId" value={contractId} />
      <input type="hidden" name="projectId" value={projectId} />
      <p className="text-sm font-medium">Void this contract?</p>
      <p className="text-sm text-muted-foreground">
        The customer will no longer be able to sign it. This cannot be undone from here, and your reason is recorded
        in the audit trail.
      </p>
      <div className="flex flex-col gap-2">
        <Label htmlFor="voidReason">Reason for voiding (required)</Label>
        <Textarea
          id="voidReason"
          name="reason"
          required
          minLength={3}
          maxLength={500}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          placeholder="e.g. Superseded by a revised agreement"
        />
      </div>
      {state?.error && <p role="alert" className="text-sm text-destructive">{state.error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="destructive" disabled={isPending || reason.trim().length < 3}>
          {isPending ? "Voiding…" : "Confirm void"}
        </Button>
        <Button type="button" variant="outline" disabled={isPending} onClick={() => setConfirming(false)}>
          Keep contract
        </Button>
      </div>
    </form>
  );
}
