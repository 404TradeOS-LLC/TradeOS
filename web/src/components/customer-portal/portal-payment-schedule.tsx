import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatStatusLabel } from "@/components/shared/status-badge";
import type { PaymentTerms, ProjectBillingPlan } from "@/lib/api";

function dollars(value: number): string {
  return `$${value.toLocaleString("en-US")}`;
}

function roundedDollars(cents: number): number {
  const sign = cents < 0 ? -1 : 1;
  return sign * Math.floor((Math.abs(cents) + 50) / 100);
}

/**
 * S102 portal schedule: rounded whole dollars (Billy, 2026-12-21). Rounded
 * rows may appear to sum ±$1 against the rounded total — expected; the
 * cent-exact ledger lives in the API, never eyeballed here. No pay button
 * in S102 (portal self-pay is S103, hard-gated).
 */
export function PortalPaymentSchedule({
  terms,
  plan,
}: {
  terms?: PaymentTerms | null;
  plan?: ProjectBillingPlan | null;
}) {
  if (plan) {
    return (
      <Card>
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
        <CardContent>
          <ul className="grid gap-3 text-sm">
            {plan.milestones.map((milestone) => (
              <li key={milestone.id} className="flex flex-wrap items-baseline justify-between gap-3 rounded-lg border border-border/60 p-3">
                <span>
                  <span className="font-medium">{milestone.label}</span>
                  <span className="text-muted-foreground">
                    {" "}· {formatStatusLabel(milestone.status)}
                    {milestone.dueDate ? ` · due ${milestone.dueDate}` : ""}
                  </span>
                  {milestone.notes && (
                    <span className="block text-muted-foreground">{milestone.notes}</span>
                  )}
                </span>
                <span>{dollars(milestone.displayAmountDollars)}</span>
              </li>
            ))}
          </ul>
          {plan.paymentTermsNote && (
            <p className="mt-3 text-sm text-muted-foreground">{plan.paymentTermsNote}</p>
          )}
        </CardContent>
      </Card>
    );
  }
  if (!terms) return null;
  return (
    <Card>
      <CardHeader><CardTitle>Payment schedule</CardTitle></CardHeader>
      <CardContent>
        <ul className="grid gap-3 text-sm">
          {terms.rows.map((row) => (
            <li key={`${row.label}-${row.sortOrder}`} className="flex flex-wrap items-baseline justify-between gap-3 rounded-lg border border-border/60 p-3">
              <span>
                <span className="font-medium">{row.label}</span>
                <span className="text-muted-foreground">
                  {" "}· {row.dueTrigger.replaceAll("_", " ")}
                  {row.dueDate ? ` · due ${row.dueDate}` : ""}
                </span>
                {row.notes && (
                  <span className="block text-muted-foreground">{row.notes}</span>
                )}
              </span>
              <span>{dollars(roundedDollars(row.amountCents))}</span>
            </li>
          ))}
        </ul>
        {terms.paymentTermsNote && (
          <p className="mt-3 text-sm text-muted-foreground">{terms.paymentTermsNote}</p>
        )}
      </CardContent>
    </Card>
  );
}
