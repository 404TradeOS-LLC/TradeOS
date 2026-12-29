"use client";

import { useActionState, useEffect, useRef } from "react";
import { recordInvoicePaymentAction } from "@/app/actions/invoices";
import { getIdempotencyKeyStorage, resolvePaymentIdempotencyKey } from "@/lib/payment-idempotency";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { formatInvoiceCurrency } from "@/lib/document-workflow";

function getLocalDateInputValue(): string {
  const today = new Date();
  return [today.getFullYear(), String(today.getMonth() + 1).padStart(2, "0"), String(today.getDate()).padStart(2, "0")].join("-");
}

export function RecordPaymentForm({ projectId, invoiceId, balanceDue, createRequestKey, confirmedPaymentKey = null }: { projectId: string; invoiceId: string; balanceDue: number; createRequestKey: string; confirmedPaymentKey?: string | null }) {
  const [state, formAction, pending] = useActionState(recordInvoicePaymentAction, undefined);
  // Tier-1 item 4: one idempotency key per payment attempt, stable
  // across retries until confirmed. The page mints a fresh seed per
  // server render and the action revalidates the page on every outcome
  // (including an unconfirmed attempt that may already be committed),
  // so the seed alone cannot be the submitted key: the resolved attempt
  // key is persisted in sessionStorage keyed by invoice
  // (payment-idempotency.ts, DES-10 proposal precedent) and written to
  // the hidden input on mount and on every re-render. The in-memory ref
  // keeps the same key across revalidation even when storage is
  // blocked. Only the confirmed attempt's key — carried back on the
  // success redirect — rotates to the fresh seed, so the next distinct
  // payment never replays the confirmed one.
  const keyInputRef = useRef<HTMLInputElement>(null);
  const attemptKeyRef = useRef<{ invoiceId: string; key: string } | null>(null);
  useEffect(() => {
    const held = attemptKeyRef.current;
    const key =
      held && held.invoiceId === invoiceId && held.key !== confirmedPaymentKey
        ? held.key
        : resolvePaymentIdempotencyKey(invoiceId, createRequestKey, getIdempotencyKeyStorage(), confirmedPaymentKey);
    attemptKeyRef.current = { invoiceId, key };
    if (keyInputRef.current) keyInputRef.current.value = key;
  }, [invoiceId, createRequestKey, confirmedPaymentKey]);

  return (
    <form
      id="record-payment"
      action={formAction}
      // Returned errors are fulfilled actions, so React resets
      // uncontrolled fields — reverting the hidden key to the
      // revalidated page's fresh seed and wiping the entered payment.
      // Keep both: a retry resubmits the same attempt (same key, same
      // details) so the server replays instead of double-recording.
      onReset={(event) => event.preventDefault()}
      className="scroll-mt-24 grid gap-4 rounded-xl border border-border/60 bg-muted/20 p-4"
    >
      <input type="hidden" name="invoiceId" value={invoiceId} />
      <input type="hidden" name="projectId" value={projectId} />
      <input ref={keyInputRef} type="hidden" name="createRequestKey" defaultValue={createRequestKey} />
      <div>
        <h3 className="font-medium">Record Payment</h3>
        <p className="mt-1 text-sm text-muted-foreground">Log a deposit, progress payment, or other money you have already received for this invoice.</p>
        <p className="mt-1 text-sm text-muted-foreground">Current balance: {formatInvoiceCurrency(balanceDue)}</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="grid gap-2">
          <Label htmlFor="paymentAmount">Amount</Label>
          <Input id="paymentAmount" name="amount" type="number" min="0.01" step="0.01" placeholder="0.00" required />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="paymentDate">Payment date</Label>
          <Input id="paymentDate" name="paymentDate" type="date" defaultValue={getLocalDateInputValue()} required />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="paymentMethod">Method</Label>
          <select
            id="paymentMethod"
            name="method"
            defaultValue="check"
            className="h-9 rounded-md border border-input bg-background px-3 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring"
            required
          >
            <option value="check">Check</option>
            <option value="cash">Cash</option>
            <option value="card">Card</option>
            <option value="bank_transfer">Bank transfer</option>
            <option value="other">Other</option>
          </select>
        </div>
        <div className="grid gap-2">
          <Label htmlFor="paymentReference">Reference <span className="text-muted-foreground">(optional)</span></Label>
          <Input id="paymentReference" name="reference" maxLength={160} placeholder="Check number or transaction ID" />
        </div>
      </div>
      <div className="grid gap-2">
        <Label htmlFor="paymentNotes">Notes <span className="text-muted-foreground">(optional)</span></Label>
        <Textarea id="paymentNotes" name="notes" rows={2} maxLength={2000} placeholder="Deposit received at jobsite…" />
      </div>
      {state?.error ? (
        <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 p-3">
          <p className="text-sm font-medium text-foreground">Payment Failure</p>
          <p className="mt-1 text-sm text-muted-foreground">{state.error}</p>
        </div>
      ) : null}
      <Button type="submit" disabled={pending} className="w-full sm:w-auto sm:justify-self-end">
        {pending ? "Recording…" : "Record Payment"}
      </Button>
    </form>
  );
}
