"use client";

import { useActionState, useState } from "react";
import { deleteCustomerAction } from "@/app/actions/customers";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/**
 * Removing a customer was one click with no confirmation. It now takes
 * a deliberate second step: type the customer's name to confirm. The
 * server action re-verifies the typed name against the stored record.
 */
export function RemoveCustomerForm({ customerId, customerName }: { customerId: string; customerName: string }) {
  const [state, formAction, isPending] = useActionState(deleteCustomerAction, undefined);
  const [confirming, setConfirming] = useState(false);
  const [confirmName, setConfirmName] = useState("");
  // Collapse internal whitespace: a stored name may contain a line
  // break that cannot be typed into this single-line input.
  const normalize = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase();
  const matches = normalize(confirmName) === normalize(customerName);

  if (!confirming) {
    return (
      <Button type="button" variant="destructive" onClick={() => setConfirming(true)}>
        Remove customer
      </Button>
    );
  }

  return (
    <form action={formAction} className="flex flex-col gap-3 rounded-xl border border-destructive/40 p-4">
      <input type="hidden" name="customerId" value={customerId} />
      <p className="text-sm font-medium">Remove {customerName}?</p>
      <p className="text-sm text-muted-foreground">
        This removes the customer record. Type the customer&apos;s name exactly to confirm.
      </p>
      <div className="flex flex-col gap-2">
        <Label htmlFor="confirmName">Type &ldquo;{customerName}&rdquo; to confirm</Label>
        <Input
          id="confirmName"
          name="confirmName"
          required
          value={confirmName}
          onChange={(event) => setConfirmName(event.target.value)}
          autoComplete="off"
        />
      </div>
      {state?.error && <p role="alert" className="text-sm text-destructive">{state.error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="destructive" disabled={isPending || !matches}>
          {isPending ? "Removing…" : "Confirm removal"}
        </Button>
        <Button type="button" variant="outline" disabled={isPending} onClick={() => setConfirming(false)}>
          Keep customer
        </Button>
      </div>
    </form>
  );
}
