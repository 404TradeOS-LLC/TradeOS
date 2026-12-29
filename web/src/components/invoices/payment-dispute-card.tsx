import { AlertTriangle, ExternalLink, ShieldAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDateTime, formatInvoiceCurrency } from "@/lib/document-workflow";

/**
 * S103 payment dispute — owner/admin card + banner (design approved
 * 2026-12-26, sandbox-only/dark; the API returns enabled:false while
 * the livemode fence is off and this never renders then).
 *
 * Embedded design calls:
 * - Evidence is handled in Stripe via link-out; TradeOS collects none.
 * - The customer portal stays silent while a dispute is open — this
 *   card is staff-only and says so.
 * - Re-requesting payment after a lost dispute is gated on an explicit
 *   confirmation and never auto-sends; the form records the gate only.
 */
export interface InvoiceDispute {
  id: string;
  providerDisputeId: string;
  amountCents: number;
  reasonLabel: string;
  status: string;
  state: "action_needed" | "under_review" | "won" | "lost" | "closed_other";
  open: boolean;
  evidenceDueBy: string | null;
  openedAt: string;
  closedAt: string | null;
  reRequestedAt: string | null;
  reRequest: { ok: boolean; reason?: string };
}

const STATE_COPY: Record<InvoiceDispute["state"], { badge: string; headline: string; detail: string }> = {
  action_needed: {
    badge: "Action needed",
    headline: "Payment disputed — evidence needed in Stripe",
    detail:
      "The customer's bank is holding this amount. Respond with evidence in Stripe before the deadline; TradeOS does not collect evidence.",
  },
  under_review: {
    badge: "Under review",
    headline: "Payment disputed — bank is reviewing",
    detail: "Evidence is with the bank. No action is needed unless Stripe asks for more.",
  },
  won: {
    badge: "Won",
    headline: "Dispute won",
    detail: "The bank decided in your favor and the payment stands.",
  },
  lost: {
    badge: "Lost",
    headline: "Dispute lost — balance reopened",
    detail:
      "The disputed amount was reversed and this invoice balance is due again. Nothing has been sent to the customer.",
  },
  closed_other: {
    badge: "Closed",
    headline: "Dispute closed",
    detail: "This dispute is closed with no balance change from the dispute itself.",
  },
};

export function PaymentDisputeBanner({ disputes }: { disputes: InvoiceDispute[] }) {
  const open = disputes.filter((d) => d.open);
  if (open.length === 0) return null;
  const actionNeeded = open.some((d) => d.state === "action_needed");
  return (
    <div
      role="alert"
      className="rounded-xl border border-destructive/40 bg-destructive/10 p-4"
      data-testid="payment-dispute-banner"
    >
      <p className="flex items-center gap-2 font-medium text-foreground">
        <ShieldAlert className="size-4 text-destructive" aria-hidden="true" />
        {actionNeeded
          ? "A payment on this invoice is disputed — respond in Stripe before the evidence deadline."
          : "A payment on this invoice is disputed and under bank review."}
      </p>
      <p className="mt-1 text-sm text-muted-foreground">
        The customer portal stays silent while the dispute is open: online payment is hidden there and no
        dispute message is shown or sent.
      </p>
    </div>
  );
}

export function PaymentDisputeCard({
  dispute,
  projectId,
  invoiceId,
  stripeLinkAction,
  reRequestAction,
}: {
  dispute: InvoiceDispute;
  projectId: string;
  invoiceId: string;
  stripeLinkAction: (formData: FormData) => Promise<void>;
  reRequestAction: (formData: FormData) => Promise<void>;
}) {
  const copy = STATE_COPY[dispute.state];
  return (
    <Card className="border-destructive/30" data-testid="payment-dispute-card">
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <AlertTriangle className="size-4 text-destructive" aria-hidden="true" />
              {copy.headline}
            </CardTitle>
            <CardDescription>{copy.detail}</CardDescription>
          </div>
          <Badge variant={dispute.open ? "destructive" : "outline"}>{copy.badge}</Badge>
        </div>
      </CardHeader>
      <CardContent className="grid gap-4 text-sm">
        <dl className="grid gap-3 sm:grid-cols-3">
          <div>
            <dt className="text-xs uppercase tracking-[0.14em] text-muted-foreground">Disputed amount</dt>
            <dd className="mt-1 font-mono font-medium tabular-nums">
              {formatInvoiceCurrency(dispute.amountCents / 100)}
            </dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-[0.14em] text-muted-foreground">Reason</dt>
            <dd className="mt-1 font-medium">{dispute.reasonLabel}</dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-[0.14em] text-muted-foreground">
              {dispute.open ? "Evidence due" : "Closed"}
            </dt>
            <dd className="mt-1 font-medium">
              {dispute.open
                ? dispute.evidenceDueBy
                  ? formatDateTime(dispute.evidenceDueBy)
                  : "See Stripe for the deadline"
                : dispute.closedAt
                  ? formatDateTime(dispute.closedAt)
                  : "—"}
            </dd>
          </div>
        </dl>
        <p className="text-xs text-muted-foreground">
          Stripe dispute <span className="font-mono">{dispute.providerDisputeId}</span> · opened{" "}
          {formatDateTime(dispute.openedAt)} · visible to owners and admins only.
        </p>

        {dispute.open ? (
          <form action={stripeLinkAction}>
            <input type="hidden" name="disputeId" value={dispute.id} />
            <Button type="submit" className="w-full sm:w-auto">
              Respond in Stripe
              <ExternalLink className="size-4" aria-hidden="true" />
            </Button>
            <p className="mt-2 text-xs text-muted-foreground">
              Opens your Stripe dashboard (single-use link). Evidence is submitted there, not in TradeOS.
            </p>
          </form>
        ) : null}

        {dispute.state === "lost" && dispute.reRequestedAt ? (
          <p className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm">
            Re-request confirmed {formatDateTime(dispute.reRequestedAt)}. Nothing was sent automatically —
            send the invoice again manually when you are ready.
          </p>
        ) : null}

        {dispute.state === "lost" && !dispute.reRequestedAt && dispute.reRequest.ok ? (
          <form action={reRequestAction} className="grid gap-3 rounded-lg border border-border p-3">
            <input type="hidden" name="disputeId" value={dispute.id} />
            <input type="hidden" name="projectId" value={projectId} />
            <input type="hidden" name="invoiceId" value={invoiceId} />
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" name="confirm" value="true" required className="mt-1" />
              <span>
                I confirm I want to re-request this payment from the customer. This records my decision
                only — it does <strong>not</strong> send anything automatically.
              </span>
            </label>
            <Button type="submit" variant="outline" className="w-full sm:w-auto">
              Confirm re-request (sends nothing)
            </Button>
          </form>
        ) : null}
      </CardContent>
    </Card>
  );
}
