"use client";

import { useActionState } from "react";
import { clearPaymentTermsDefaultsAction, savePaymentTermsDefaultsAction } from "@/app/actions/payment-terms";
import { PaymentScheduleFields } from "@/components/proposals/payment-schedule-fields";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { PaymentTerms, PaymentTermsDefaults } from "@/lib/api";

/**
 * S102 D5: org payment-schedule defaults. Saved defaults prefill new
 * proposals where the contractor reviews/edits them — they are never
 * silently auto-applied to a customer-facing proposal.
 */
export function PaymentTermsDefaultsForm({ defaults, unavailable = false, readOnly = false }: { defaults: PaymentTermsDefaults | null; unavailable?: boolean; readOnly?: boolean }) {
  const [state, action, pending] = useActionState(savePaymentTermsDefaultsAction, undefined);
  const [clearState, clearAction, clearPending] = useActionState(clearPaymentTermsDefaultsAction, undefined);
  const terms: PaymentTerms | null = defaults
    ? {
        proposalId: "",
        totalCents: 0,
        paymentTermsNote: defaults.paymentTermsNote,
        legacy: false,
        depositWarning: false,
        rows: defaults.rows.map((row, index) => ({
          sortOrder: index,
          kind: row.kind ?? "milestone",
          label: row.label,
          basis: row.basis,
          percentBp: row.percentBp ?? null,
          fixedCents: row.fixedCents ?? null,
          amountCents: 0,
          dueTrigger: row.dueTrigger ?? (row.kind === "deposit" ? "on_acceptance" : "manual"),
          dueDate: row.dueDate ?? null,
          notes: row.notes ?? null,
        })),
      }
    : null;

  return (
    <Card id="payment-terms-defaults" data-tour="tour-deposit-schedule" className="mx-auto mb-4 w-full max-w-7xl scroll-mt-6 border-border/70">
      <CardHeader>
        <CardTitle>Payment schedule defaults</CardTitle>
        <CardDescription>
          Your usual deposit and milestone schedule. New proposals start prefilled with these
          rows for you to review — nothing is applied to a customer proposal unseen.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {unavailable && (
          <p className="mb-4 text-sm text-destructive" role="alert">
            Saved payment defaults could not be loaded. Editing is disabled so the stored
            schedule is not overwritten — reload to try again.
          </p>
        )}
        <form action={action} className="grid gap-4">
          <fieldset disabled={unavailable || readOnly} className="grid gap-4">
          <PaymentScheduleFields key={defaults ? "saved" : "cleared"} schedule={[]} terms={terms} />
          {state?.error && !(clearState?.success && !defaults) && (
            <p className="text-sm text-destructive" role="alert">
              {state.error}
            </p>
          )}
          {state?.success && !(clearState?.success && !defaults) && (
            <p className="text-sm text-muted-foreground" role="status">
              {state.success}
            </p>
          )}
          <div>
            <Button type="submit" disabled={pending}>
              {pending ? "Saving defaults…" : "Save payment defaults"}
            </Button>
          </div>
          </fieldset>
        </form>
        {clearState?.error && !(state?.success && defaults) && (
          <p className="mt-4 text-sm text-destructive" role="alert">
            {clearState.error}
          </p>
        )}
        {clearState?.success && !(state?.success && defaults) && (
          <p className="mt-4 text-sm text-muted-foreground" role="status">
            {clearState.success}
          </p>
        )}
        {defaults && !unavailable && (
          <form action={clearAction} className="mt-4 grid gap-2">
            <div>
              <Button type="submit" variant="ghost" disabled={clearPending}>
                {clearPending ? "Clearing defaults…" : "Clear saved defaults"}
              </Button>
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
