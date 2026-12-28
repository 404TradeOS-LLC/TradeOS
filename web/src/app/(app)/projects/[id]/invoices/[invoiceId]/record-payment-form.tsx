"use client";

import { useActionState } from "react";
import { recordInvoicePaymentAction } from "@/app/actions/invoices";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { formatInvoiceCurrency } from "@/lib/document-workflow";

function getLocalDateInputValue(): string {
  const today = new Date();
  return [today.getFullYear(), String(today.getMonth() + 1).padStart(2, "0"), String(today.getDate()).padStart(2, "0")].join("-");
}

export function RecordPaymentForm({ projectId, invoiceId, balanceDue, createRequestKey }: { projectId: string; invoiceId: string; balanceDue: number; createRequestKey: string }) {
  const [state, formAction, pending] = useActionState(recordInvoicePaymentAction, undefined);

  return (
    <form id="record-payment" action={formAction} className="scroll-mt-24 grid gap-4 rounded-xl border border-border/60 bg-muted/20 p-4">
      <input type="hidden" name="invoiceId" value={invoiceId} />
      <input type="hidden" name="projectId" value={projectId} />
      {/* One idempotency key per open form: a double-submit or retry of
          this form replays the recorded payment instead of duplicating it.
          defaultValue (uncontrolled, proposal-form precedent) keeps the
          key stable across server re-renders of the detail page. */}
      <input type="hidden" name="createRequestKey" defaultValue={createRequestKey} />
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
            className="h-9 rounded-md border border-input bg-background px-3 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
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
