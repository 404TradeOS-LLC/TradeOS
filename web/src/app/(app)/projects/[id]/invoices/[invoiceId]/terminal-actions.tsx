"use client";

import { useActionState, useState } from "react";
import { markInvoicePaidAction, sendInvoiceAction, voidInvoiceAction } from "@/app/actions/invoices";
import { Button } from "@/components/ui/button";

/**
 * Confirm-before-terminal invoice actions (audit Dec 27, invoices
 * §5.3/§5.4). Send / Mark-paid / Void were single-tap submits with no
 * confirmation and unhandled server-action throws. Each now takes an
 * explicit second tap naming the consequence (the proposal lifecycle
 * panel's confirmingSend pattern), and a backend refusal (403 role,
 * 409 state, missing customer email) renders inline instead of
 * throwing to an error page. Role gating happens in the page, which
 * only renders these for billing.write roles; the backend guard is
 * unchanged and remains authoritative.
 */
const ACTIONS = {
  send: sendInvoiceAction,
  markPaid: markInvoicePaidAction,
  void: voidInvoiceAction,
} as const;

export type InvoiceTerminalActionKind = keyof typeof ACTIONS;

export function ConfirmableInvoiceAction({
  kind,
  projectId,
  invoiceId,
  label,
  confirmLabel,
  pendingLabel,
  confirmBody,
  variant = "default",
  className = "w-full",
}: {
  kind: InvoiceTerminalActionKind;
  projectId: string;
  invoiceId: string;
  label: string;
  confirmLabel: string;
  pendingLabel: string;
  confirmBody: string;
  variant?: "default" | "outline" | "destructive";
  className?: string;
}) {
  const [state, formAction, pending] = useActionState(ACTIONS[kind], undefined);
  const [confirming, setConfirming] = useState(false);

  if (!confirming) {
    return (
      <div className="grid gap-2">
        <Button type="button" variant={variant} className={`min-h-11 ${className}`} onClick={() => setConfirming(true)}>
          {label}
        </Button>
        {state?.error ? (
          <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-foreground">
            {state.error}
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <form action={formAction} className="grid gap-3 rounded-lg border border-border/70 bg-muted/20 p-4">
      <input type="hidden" name="invoiceId" value={invoiceId} />
      <input type="hidden" name="projectId" value={projectId} />
      <p className="text-sm text-foreground">{confirmBody}</p>
      {state?.error ? (
        <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-foreground">
          {state.error}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button type="submit" variant={variant} className="min-h-11 flex-1" disabled={pending}>
          {pending ? pendingLabel : confirmLabel}
        </Button>
        <Button type="button" variant="outline" className="min-h-11 flex-1" disabled={pending} onClick={() => setConfirming(false)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
