"use client";

import { useActionState } from "react";
import Link from "next/link";
import {
  billMilestoneAction,
  markMilestoneDueAction,
  splitMilestoneAction,
  waiveMilestoneAction,
} from "@/app/actions/payment-terms";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import type { BillingMilestone, ProjectBillingPlan } from "@/lib/api";
import { formatInvoiceCurrency } from "@/lib/document-workflow";

const STATUS_LABELS: Record<BillingMilestone["status"], string> = {
  scheduled: "Scheduled",
  due: "Due",
  invoiced: "Invoiced",
  partially_paid: "Partially paid",
  paid: "Paid",
  waived: "Waived",
  void: "Void",
};

function MilestoneActions({ projectId, milestone }: { projectId: string; milestone: BillingMilestone }) {
  const [billState, billAction, billPending] = useActionState(billMilestoneAction, undefined);
  const [dueState, dueAction, duePending] = useActionState(markMilestoneDueAction, undefined);
  const [waiveState, waiveAction, waivePending] = useActionState(waiveMilestoneAction, undefined);
  const [splitState, splitAction, splitPending] = useActionState(splitMilestoneAction, undefined);
  const error = billState?.error ?? dueState?.error ?? waiveState?.error ?? splitState?.error;
  const billable =
    !milestone.invoiceId &&
    milestone.status !== "waived" &&
    milestone.status !== "void" &&
    milestone.amountCents > 0;
  const markable = milestone.status === "scheduled";
  const waivable = ["scheduled", "due"].includes(milestone.status);
  const splittable =
    waivable && !milestone.invoiceId && milestone.amountCents > 1 && !milestone.changeOrderId;

  if (!billable && !markable && !waivable && !splittable) return null;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        {billable && (
          <form action={billAction}>
            <input type="hidden" name="projectId" value={projectId} />
            <input type="hidden" name="milestoneId" value={milestone.id} />
            <Button type="submit" size="sm" disabled={billPending}>
              {billPending ? "Creating invoice…" : "Create invoice"}
            </Button>
          </form>
        )}
        {markable && (
          <form action={dueAction}>
            <input type="hidden" name="projectId" value={projectId} />
            <input type="hidden" name="milestoneId" value={milestone.id} />
            <Button type="submit" size="sm" variant="outline" disabled={duePending}>
              Mark due
            </Button>
          </form>
        )}
      </div>
      {splittable && (
        <form action={splitAction} className="flex gap-2">
          <input type="hidden" name="projectId" value={projectId} />
          <input type="hidden" name="milestoneId" value={milestone.id} />
          <Input
            name="firstAmount"
            type="number"
            min="0.01"
            step="0.01"
            placeholder="First part $"
            aria-label={`First part amount to split from ${milestone.label}`}
            className="h-9"
          />
          <Button type="submit" size="sm" variant="ghost" disabled={splitPending}>
            {splitPending ? "Splitting…" : "Split"}
          </Button>
        </form>
      )}
      {waivable && (
        <form action={waiveAction} className="flex gap-2">
          <input type="hidden" name="projectId" value={projectId} />
          <input type="hidden" name="milestoneId" value={milestone.id} />
          <Input name="reason" placeholder="Waive reason" aria-label={`Waive reason for ${milestone.label}`} className="h-9" />
          <Button type="submit" size="sm" variant="ghost" disabled={waivePending}>
            Waive
          </Button>
        </form>
      )}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </div>
  );
}

/**
 * S102 billing plan: the frozen accepted schedule. Contractor view is
 * cent-exact; deposit-due is badged so money owed is never buried. Due
 * state is visibility only — billing is always a contractor tap (D4).
 */
export function BillingPlanCard({ plan, canWriteBilling = false }: { plan: ProjectBillingPlan; canWriteBilling?: boolean }) {
  return (
    <Card id={`billing-plan-${plan.id}`} className="scroll-mt-6 border-border/70">
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-3">
          Payment schedule
          {plan.depositDue && (
            <span className="rounded-full border border-warning/40 bg-warning/10 px-2.5 py-0.5 text-xs font-medium">
              Deposit due
            </span>
          )}
        </CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4">
        <div className="grid gap-3 text-sm sm:grid-cols-3">
          <div>
            <div className="text-xs uppercase tracking-[0.2em] text-muted-foreground">Plan total</div>
            <div className="mt-1 font-medium">{formatInvoiceCurrency(plan.totalCents / 100)}</div>
          </div>
          <div>
            <div className="text-xs uppercase tracking-[0.2em] text-muted-foreground">Billed</div>
            <div className="mt-1 font-medium">{formatInvoiceCurrency(plan.billedCents / 100)}</div>
          </div>
          <div>
            <div className="text-xs uppercase tracking-[0.2em] text-muted-foreground">Paid</div>
            <div className="mt-1 font-medium">{formatInvoiceCurrency(plan.paidCents / 100)}</div>
          </div>
        </div>
        <ul className="grid gap-3 text-sm">
          {plan.milestones.map((milestone) => (
            <li key={milestone.id} className="grid gap-2 rounded-lg border border-border/60 p-3">
              <div className="flex flex-wrap items-baseline justify-between gap-3">
                <span className="font-medium">
                  {milestone.label}
                  {milestone.kind === "deposit" ? " (deposit)" : ""}
                </span>
                <span>{formatInvoiceCurrency(milestone.amountCents / 100)}</span>
              </div>
              <div className="text-muted-foreground">
                {STATUS_LABELS[milestone.status]} · {milestone.dueTrigger.replaceAll("_", " ")}
                {milestone.dueDate ? ` · ${milestone.dueDate}` : ""}
                {milestone.paidCents > 0
                  ? ` · paid ${formatInvoiceCurrency(milestone.paidCents / 100)}, balance ${formatInvoiceCurrency(milestone.balanceCents / 100)}`
                  : ""}
                {milestone.unappliedCents > 0
                  ? ` · ${formatInvoiceCurrency(milestone.unappliedCents / 100)} unapplied overpayment`
                  : ""}
                {milestone.waiveReason ? ` · waived: ${milestone.waiveReason}` : ""}
              </div>
              {milestone.invoiceId && (
                <Link
                  href={`/projects/${plan.projectId}/invoices/${milestone.invoiceId}`}
                  className="text-sm underline underline-offset-4"
                >
                  View invoice
                </Link>
              )}
              {canWriteBilling && <MilestoneActions projectId={plan.projectId} milestone={milestone} />}
            </li>
          ))}
        </ul>
        {plan.paymentTermsNote && <p className="text-sm text-muted-foreground">{plan.paymentTermsNote}</p>}
      </CardContent>
    </Card>
  );
}
