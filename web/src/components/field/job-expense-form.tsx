"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { addJobExpenseAction, type JobExpenseActionState } from "@/app/actions/job-expenses";
import { JOB_EXPENSE_CATEGORY_LABELS } from "@/lib/job-expenses";

export function JobExpenseForm({
  jobId, defaultIncurredOn, idempotencyKey, returnProjectId,
}: { jobId: string; defaultIncurredOn: string; idempotencyKey: string; returnProjectId?: string }) {
  // Field ids are job-scoped: the project workspace mounts one form per
  // job on the same page, and duplicate ids would break label wiring.
  const idPrefix = `expense-${jobId}`;
  const [state, action, pending] = useActionState(addJobExpenseAction, undefined satisfies JobExpenseActionState);
  return (
    <form action={action} className="grid gap-3">
      <input type="hidden" name="jobId" value={jobId} />
      <input type="hidden" name="idempotencyKey" value={idempotencyKey} />
      {returnProjectId ? <input type="hidden" name="returnProjectId" value={returnProjectId} /> : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="grid gap-1.5">
          <Label htmlFor={`${idPrefix}-amount`}>Amount (USD)</Label>
          <Input id={`${idPrefix}-amount`} name="amount" type="text" inputMode="decimal" placeholder="0.00"
            aria-label="Expense amount in dollars" required className="min-h-11" />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={`${idPrefix}-category`}>Category</Label>
          <select id={`${idPrefix}-category`} name="category" defaultValue="material" required
            className="min-h-11 rounded-md border border-input bg-background px-3 text-base md:text-sm">
            {Object.entries(JOB_EXPENSE_CATEGORY_LABELS).map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="grid gap-1.5">
          <Label htmlFor={`${idPrefix}-vendor`}>Vendor</Label>
          <Input id={`${idPrefix}-vendor`} name="vendor" type="text" maxLength={200}
            placeholder="Supplier or store (optional)" className="min-h-11" />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={`${idPrefix}-incurred`}>Date incurred</Label>
          <Input id={`${idPrefix}-incurred`} name="incurredOn" type="date"
            defaultValue={defaultIncurredOn} required className="min-h-11" />
        </div>
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={`${idPrefix}-payer`}>Who paid?</Label>
        <select id={`${idPrefix}-payer`} name="paymentResponsibility" defaultValue="contractor" required
          className="min-h-11 rounded-md border border-input bg-background px-3 text-base md:text-sm">
          <option value="contractor">I paid / business paid</option>
          <option value="customer">Customer paid / supplied</option>
        </select>
        <p className="text-xs text-muted-foreground">
          Customer-paid purchases remain visible but do not count toward business costs.
        </p>
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={`${idPrefix}-description`}>What was purchased or done?</Label>
        <Textarea id={`${idPrefix}-description`} name="description" rows={2} maxLength={2000}
          placeholder="e.g. Patio paint and brushes" aria-label="Expense description" />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={`${idPrefix}-note`}>Receipt note</Label>
        <Textarea id={`${idPrefix}-note`} name="receiptNote" rows={2} maxLength={2000}
          placeholder="Receipt number, explanation (optional)" aria-label="Receipt note" />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={`${idPrefix}-receipt`}>Receipt photo or PDF (optional)</Label>
        <Input id={`${idPrefix}-receipt`} name="receipt" type="file"
          accept="image/png,image/jpeg,application/pdf" className="min-h-11" />
        <p className="text-xs text-muted-foreground">
          JPEG, PNG or PDF, up to 4 MB. Stored privately with the job.
        </p>
      </div>
      {state?.error ? <p className="text-sm text-destructive" role="alert">{state.error}</p> : null}
      <Button type="submit" disabled={pending} className="min-h-11 w-full sm:w-auto sm:justify-self-end">
        {pending ? "Saving…" : "Add expense"}
      </Button>
    </form>
  );
}
