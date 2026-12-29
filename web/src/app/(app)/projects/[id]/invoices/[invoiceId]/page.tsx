import { randomUUID } from "node:crypto";
import Link from "next/link";
import {
  CircleDollarSign,
  FileText,
  Info,
} from "lucide-react";
import { ActivityTimeline } from "@/components/shared/activity-timeline";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { LifecycleLine } from "@/components/motion/lifecycle-line";
import { INVOICE_LIFECYCLE_STAGES, invoiceLifecycle } from "@/lib/motion/adapters";
import { LineItemRow } from "@/components/shared/line-item-row";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { apiFetch, getEstimate, getInvoice, getProject } from "@/lib/api";
import { getCachedOrganizationSettings } from "@/lib/cached-org-reads";
import {
  buildInvoiceTimeline,
  formatDate,
  formatDateTime,
  formatInvoiceCurrency,
  getInvoiceDisplayStatus,
} from "@/lib/document-workflow";
import { getLatestPaymentFailure, isInvoicePayableStatus } from "@/lib/invoice-presentation";
import { getSessionToken } from "@/lib/session";
import { RecordPaymentForm } from "./record-payment-form";
import { ClearPaymentAttemptKey } from "@/components/invoices/clear-payment-attempt-key";
import {
  PaymentDisputeBanner,
  PaymentDisputeCard,
  type InvoiceDispute,
} from "@/components/invoices/payment-dispute-card";
import { confirmDisputeReRequestAction, openDisputeProviderAction } from "./dispute-actions";
import { InvoiceTopActions } from "./top-actions";
import { ConfirmableInvoiceAction } from "./terminal-actions";

function invoiceTypeLabel(type: "full" | "progress") {
  return type === "progress" ? "Progress invoice" : "Final invoice";
}

function MoneyMetric({
  label,
  value,
  helper,
  emphasis = false,
  mobileHero = false,
}: {
  label: string;
  value: string;
  helper?: string;
  emphasis?: boolean;
  mobileHero?: boolean;
}) {
  // DES-7 mobile composition: on phone width the open Balance due is the
  // hero metric — first in the stack and larger — while `sm` and up keep
  // the three-column summary exactly as before (order and size restored).
  const containerClass = mobileHero
    ? "order-first rounded-xl border border-primary/40 bg-primary/10 p-5 sm:order-none sm:border-primary/25 sm:bg-primary/5 sm:p-4"
    : emphasis
      ? "rounded-xl border border-primary/25 bg-primary/5 p-4"
      : "rounded-xl border border-border/70 bg-card p-4";
  return (
    <div className={containerClass}>
      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">{label}</p>
      <p className={`mt-1 font-mono font-semibold tabular-nums text-foreground ${mobileHero ? "text-4xl sm:text-2xl" : "text-2xl"}`}>{value}</p>
      {helper ? <p className="mt-1 text-xs text-muted-foreground">{helper}</p> : null}
    </div>
  );
}

export default async function InvoiceDetailPage({ params, searchParams }: { params: Promise<{ id: string; invoiceId: string }>; searchParams: Promise<{ paymentRecorded?: string; key?: string }> }) {
  const { id: projectId, invoiceId } = await params;
  // Tier-1 item 4: only the record-payment action's confirmed success
  // redirect carries this marker + the attempt key it confirmed. The
  // form rotates that exact key for the next payment; when the payment
  // paid the invoice in full (no form rendered), the clear component
  // retires it. Ordinary visits carry no marker and never touch the
  // stored attempt key, so an unconfirmed attempt keeps its key.
  const { paymentRecorded, key: confirmedPaymentKeyParam } = await searchParams;
  const confirmedPaymentKey = paymentRecorded === "1" && confirmedPaymentKeyParam ? confirmedPaymentKeyParam : null;
  const token = await getSessionToken();
  const [project, invoice, settings] = await Promise.all([
    getProject(token ?? "", projectId),
    getInvoice(token ?? "", invoiceId),
    getCachedOrganizationSettings(token ?? ""),
  ]);

  // Keep this list in exact lockstep with the backend billing.write role grant.
  // page.test.ts intentionally fails if either side changes independently.
  const canRecordPayment = ["owner", "admin", "dispatcher", "estimator"].includes(settings.currentRole);
  // The edit surface uses the same billing.write grant: the backend 403s any
  // other role, so the link is offered only to roles that can complete it.
  const canEditInvoice = ["owner", "admin", "dispatcher", "estimator"].includes(settings.currentRole);
  const timeline = buildInvoiceTimeline(invoice);
  const displayStatus = getInvoiceDisplayStatus(invoice);
  // F9 §11.5: a progress invoice names the estimate it bills against.
  // The estimate is fetched only when the invoice links one; a missing
  // or unresolvable estimate leaves the label without the reference
  // rather than breaking the detail page.
  const estimate =
    invoice.type === "progress" && invoice.estimateId
      ? await getEstimate(token ?? "", invoice.estimateId).catch(() => null)
      : null;
  // Invoice progress renders only when the record supports an exact
  // mapping: overdue/voided have no progression position, and a paid
  // status with a non-zero balance is an inconsistency the line must
  // not present as complete. The badge and timeline remain authoritative.
  // The stage is derived from the payment-aware display status, not the
  // raw record status: a partial payment leaves the backend status as
  // "sent" while the badge already reads Partially Paid.
  const invoiceLifecycleState = invoiceLifecycle({ ...invoice, status: displayStatus });
  const paymentCount = invoice.payments.length;
  const hasOpenBalance = invoice.balanceDue > 0;
  // partially_paid (portal part-payment, S103) must keep the remainder
  // recordable/markable — see INVOICE_PAYABLE_STATUSES.
  const canShowPaymentEntry = canRecordPayment && hasOpenBalance && isInvoicePayableStatus(invoice.status);
  const isDraft = invoice.status === "draft";
  const isPaid = invoice.status === "paid";
  const isVoided = invoice.status === "voided";
  // Send / Mark-paid / Void share the billing.write grant; roles the
  // backend would 403 get no terminal controls at all (audit §5.3).
  const canManageBilling = canRecordPayment;
  const canMarkPaidWithoutPayment = canManageBilling && isInvoicePayableStatus(invoice.status);
  // Backend void refuses once any payment is recorded (a voided +
  // re-billed partial would double-charge); mirror that here instead
  // of offering a button that only throws.
  const hasRecordedPayments = paymentCount > 0;
  const canVoidInvoice = canManageBilling && !isPaid && !isVoided && !hasRecordedPayments;
  const showNextActionPanel = isDraft || (hasOpenBalance && !isPaid && !isVoided);
  const showMoreBillingActions = canMarkPaidWithoutPayment || canVoidInvoice || (canManageBilling && hasRecordedPayments && !isPaid && !isVoided);
  const sentLabel = invoice.sentAt ? `Sent ${formatDate(invoice.sentAt)}` : "Not sent yet";
  const dueLabel = invoice.dueDate ? `Due ${formatDate(invoice.dueDate)}` : "No due date";
  // Canonical Money frame 40:2 Money Summary has a 4th "Billing"
  // metric: Final / Full contract value, or Progress with the percent
  // billed. Derived from the same type/percentComplete truth the
  // Billing card's Type cell already shows; no new fetch.
  const billingMetricValue = invoice.type === "progress" ? "Progress" : "Final";
  const billingMetricHelper =
    invoice.type === "progress"
      ? invoice.percentComplete != null
        ? `${invoice.percentComplete}% complete billed`
        : "Progress billing"
      : "Full contract value";
  // DES-7 (d): a failed manual record-payment attempt is the Payment
  // Failure state. The banner below shows it with the recorded reason
  // while it is the latest payment outcome; a later successful recorded
  // payment (or mark-paid) supersedes it.
  const latestPaymentFailure = getLatestPaymentFailure(invoice);
  // Contract relation (resolved server-side): the most recent signed
  // contract on the project links directly. Ambiguous (equally recent
  // signed contracts) or none deliberately links to the project's
  // contracts list instead of guessing which agreement governs.
  // S103 disputes (design 2026-12-26): owner/admin card + banner only,
  // sandbox-dark — the API returns enabled:false while the livemode
  // fence is off, and any failure hides the surface entirely.
  const canSeeDisputes = ["owner", "admin"].includes(settings.currentRole);
  const disputeResult =
    canSeeDisputes && token
      ? await apiFetch<{ enabled: boolean; disputes: InvoiceDispute[] }>(
          `/api/v1/portal-payments/invoices/${invoiceId}/disputes`,
          { token },
        ).catch(() => null)
      : null;
  const disputes = disputeResult?.enabled ? disputeResult.disputes : [];
  const contractRelation = invoice.contractRelation;
  const resolvedContractId =
    contractRelation?.resolution === "resolved" ? contractRelation.contractId : null;

  return (
    <div className="flex flex-col gap-5">
      {confirmedPaymentKey && !canShowPaymentEntry ? (
        <ClearPaymentAttemptKey invoiceId={invoice.id} confirmedKey={confirmedPaymentKey} />
      ) : null}
      <PageHeader
        title={`Invoice #${invoice.invoiceNumber}`}
        breadcrumbs={[
          { label: project.name, href: `/projects/${projectId}` },
          { label: `Invoice #${invoice.invoiceNumber}` },
        ]}
        description={`${project.customer?.name ?? "No customer linked"} · ${invoiceTypeLabel(invoice.type)} · ${sentLabel} · ${dueLabel}`}
        action={<StatusBadge status={displayStatus} />}
      />

      <InvoiceTopActions
        isDraft={isDraft}
        canSend={canManageBilling}
        projectId={projectId}
        invoiceId={invoice.id}
        invoiceNumber={invoice.invoiceNumber}
        customerEmail={project.customer?.email ?? null}
        balanceLabel={formatInvoiceCurrency(invoice.balanceDue)}
      />

      <PaymentDisputeBanner disputes={disputes} />

      {disputes.map((dispute) => (
        <PaymentDisputeCard
          key={dispute.id}
          dispute={dispute}
          projectId={projectId}
          invoiceId={invoice.id}
          stripeLinkAction={openDisputeProviderAction}
          reRequestAction={confirmDisputeReRequestAction}
        />
      ))}

      {latestPaymentFailure ? (
        <div role="alert" className="rounded-xl border border-destructive/40 bg-destructive/10 p-4">
          <p className="font-medium text-foreground">Payment Failure</p>
          <p className="mt-1 text-sm text-muted-foreground">
            The last attempt to record a payment failed on {formatDateTime(latestPaymentFailure.at)}: {latestPaymentFailure.reason} The
            invoice balance is unchanged — try recording the payment again.
          </p>
        </div>
      ) : null}

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="Invoice financial summary">
        <MoneyMetric label="Invoice total" value={formatInvoiceCurrency(invoice.amount)} />
        <MoneyMetric
          label="Paid"
          value={formatInvoiceCurrency(invoice.paidAmount)}
          helper={`${paymentCount} recorded payment${paymentCount === 1 ? "" : "s"}`}
        />
        <MoneyMetric
          label="Balance due"
          value={formatInvoiceCurrency(invoice.balanceDue)}
          helper={dueLabel}
          emphasis={hasOpenBalance}
          mobileHero={hasOpenBalance && !isVoided}
        />
        <MoneyMetric label="Billing" value={billingMetricValue} helper={billingMetricHelper} />
      </section>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="grid content-start gap-5">
          <Card className="border-border/70">
            <CardHeader className="border-b border-border/60">
              <CardTitle className="text-base">Billing</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4 pt-5 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Type</p>
                <p className="mt-1 text-sm font-medium text-foreground">{invoiceTypeLabel(invoice.type)}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {invoice.type === "progress" && invoice.percentComplete != null
                    ? `${invoice.percentComplete}% complete billed${estimate ? ` · ESTIMATE #${estimate.version}` : ""}`
                    : "Full contract value"}
                </p>
              </div>
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Customer</p>
                <p className="mt-1 text-sm font-medium text-foreground">{project.customer?.name ?? "No customer linked"}</p>
                <p className="mt-1 text-xs text-muted-foreground">{project.customer?.email ?? "No customer email saved"}</p>
              </div>
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Job</p>
                <Link href={`/projects/${projectId}`} className="mt-1 block text-sm font-medium text-foreground underline-offset-4 hover:underline">
                  {project.name}
                </Link>
                <p className="mt-1 text-xs text-muted-foreground">{project.siteAddress ?? "No site address saved"}</p>
              </div>
              {invoice.estimateId ? (
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Estimate</p>
                  <Link
                    href={`/projects/${projectId}/estimates/${invoice.estimateId}`}
                    className="mt-1 block text-sm font-medium text-foreground underline-offset-4 hover:underline"
                  >
                    {estimate ? `Estimate #${estimate.version}` : "Linked estimate"}
                  </Link>
                  <p className="mt-1 text-xs text-muted-foreground">Billed from this estimate</p>
                </div>
              ) : null}
              {invoice.proposalId ? (
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Proposal</p>
                  <Link
                    href={`/projects/${projectId}/proposals/${invoice.proposalId}`}
                    className="mt-1 block text-sm font-medium text-foreground underline-offset-4 hover:underline"
                  >
                    Linked proposal
                  </Link>
                  <p className="mt-1 text-xs text-muted-foreground">Sent to the customer as this proposal</p>
                </div>
              ) : null}
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Contract</p>
                {resolvedContractId ? (
                  <>
                    <Link
                      href={`/projects/${projectId}/contracts/${resolvedContractId}`}
                      className="mt-1 block text-sm font-medium text-foreground underline-offset-4 hover:underline"
                    >
                      Signed contract
                    </Link>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {contractRelation?.signedAt
                        ? `Signed ${formatDate(contractRelation.signedAt)}`
                        : "Most recent signed contract for this job"}
                    </p>
                  </>
                ) : (
                  <>
                    <Link
                      href={`/projects/${projectId}?tab=contracts`}
                      className="mt-1 block text-sm font-medium text-foreground underline-offset-4 hover:underline"
                    >
                      View project contracts
                    </Link>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {contractRelation?.resolution === "ambiguous"
                        ? "Multiple signed contracts — open the list to pick the governing one"
                        : "No signed contract for this job yet"}
                    </p>
                  </>
                )}
              </div>
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Status</p>
                <div className="mt-1"><StatusBadge status={displayStatus} /></div>
                {invoice.viewedAt ? (
                  <p className="mt-1 text-xs text-muted-foreground">Viewed {formatDateTime(invoice.viewedAt)}</p>
                ) : null}
                {invoiceLifecycleState ? (
                  <div className="mt-3">
                    <LifecycleLine
                      label="Invoice progress"
                      stages={INVOICE_LIFECYCLE_STAGES}
                      current={invoiceLifecycleState.current}
                      completed={invoiceLifecycleState.completed}
                    />
                  </div>
                ) : null}
                <p className="mt-1 text-xs text-muted-foreground">{dueLabel}</p>
              </div>
            </CardContent>
          </Card>
          {invoice.notes ? (
            <Card className="border-border/70">
              <CardHeader className="border-b border-border/60">
                <CardTitle className="text-base">Notes for the customer</CardTitle>
              </CardHeader>
              <CardContent className="pt-5">
                <p className="whitespace-pre-wrap text-sm text-foreground">{invoice.notes}</p>
                <p className="mt-2 text-xs text-muted-foreground">Printed on the invoice PDF.</p>
              </CardContent>
            </Card>
          ) : null}

          <Card className="border-border/70">
            <CardHeader className="border-b border-border/60">
              <CardTitle className="text-base">Work performed</CardTitle>
            </CardHeader>
            <CardContent className="pt-4">
              {invoice.lineItems.length > 0 ? (
                <div className="flex flex-col gap-2">
                  {invoice.lineItems.map((line) => (
                    <LineItemRow
                      key={line.id}
                      description={line.description}
                      amount={formatInvoiceCurrency(line.lineTotal)}
                      className="border-none px-0 py-2"
                    />
                  ))}
                </div>
              ) : (
                <p className="py-4 text-sm text-muted-foreground">No invoice line items are available.</p>
              )}

              <div className="ml-auto mt-3 grid w-full max-w-sm gap-2 border-t border-border/70 pt-4 text-sm">
                <div className="flex justify-between gap-3">
                  <span className="text-muted-foreground">Subtotal</span>
                  <span className="font-mono tabular-nums">{formatInvoiceCurrency(invoice.subtotal)}</span>
                </div>
                {invoice.taxAmount > 0 ? (
                  <div className="flex justify-between gap-3">
                    <span className="text-muted-foreground">Tax{invoice.taxPct > 0 ? ` (${invoice.taxPct}%)` : ""}</span>
                    <span className="font-mono tabular-nums">{formatInvoiceCurrency(invoice.taxAmount)}</span>
                  </div>
                ) : null}
                <div className="flex justify-between gap-3">
                  <span className="text-muted-foreground">Invoice total</span>
                  <span className="font-mono font-medium tabular-nums">{formatInvoiceCurrency(invoice.amount)}</span>
                </div>
                <div className="flex justify-between gap-3">
                  <span className="text-muted-foreground">Paid</span>
                  <span className="font-mono tabular-nums">− {formatInvoiceCurrency(invoice.paidAmount)}</span>
                </div>
                <div className="flex justify-between gap-3 border-t border-border/60 pt-2 font-semibold">
                  <span>Balance due</span>
                  <span className="font-mono tabular-nums">{formatInvoiceCurrency(invoice.balanceDue)}</span>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card className="border-border/70">
            <CardHeader>
              <CardTitle className="text-base">Payment history</CardTitle>
            </CardHeader>
            <CardContent>
              {invoice.payments.length ? (
                invoice.payments.map((payment) => (
                  <div key={payment.id} className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border/60 py-3 text-sm last:border-0">
                    <div>
                      <span className="font-mono font-medium tabular-nums">{formatInvoiceCurrency(payment.amount)}</span>
                      <span className="text-muted-foreground"> · {payment.method} · {formatDate(payment.paymentDate)}</span>
                    </div>
                    <span className="text-xs text-muted-foreground">Recorded</span>
                  </div>
                ))
              ) : (
                <p className="text-sm text-muted-foreground">No recorded payments yet.</p>
              )}
              {hasOpenBalance && invoice.paidAmount > 0 && !isVoided ? (
                <p className="mt-3 text-sm text-foreground">
                  Partially paid — {formatInvoiceCurrency(invoice.balanceDue)} remains due. Record the remainder below or mark the invoice paid.
                </p>
              ) : null}
            </CardContent>
          </Card>

          <ActivityTimeline title="Invoice activity" items={timeline} />
        </div>

        <aside className="grid content-start gap-4 xl:sticky xl:top-20 xl:self-start">
          {showNextActionPanel ? (
            <Card className="border-primary/25">
              <CardHeader>
                <div className="flex items-center gap-2">
                  <CircleDollarSign className="size-4 text-accent-foreground" aria-hidden="true" />
                  <CardTitle className="text-base">Next action</CardTitle>
                </div>
              </CardHeader>
              <CardContent className="grid gap-3">
                {isDraft ? (
                  <div>
                    <p className="text-lg font-semibold text-foreground">{hasOpenBalance ? formatInvoiceCurrency(invoice.balanceDue) : "Ready to send"}</p>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {hasOpenBalance
                        ? `Draft balance · ${dueLabel}`
                        : "Zero-dollar drafts can still be sent when the invoice is intentionally informational."}
                    </p>
                  </div>
                ) : (
                  <div>
                    <p className="font-mono text-2xl font-semibold tabular-nums text-foreground">
                      {formatInvoiceCurrency(invoice.balanceDue)}
                    </p>
                    <p className="mt-1 text-sm text-muted-foreground">
                      remains due · {dueLabel} · {paymentCount} recorded payment{paymentCount === 1 ? "" : "s"}
                    </p>
                  </div>
                )}

                {isDraft && canManageBilling ? (
                  <div className="max-xl:hidden">
                    <ConfirmableInvoiceAction
                      kind="send"
                      projectId={projectId}
                      invoiceId={invoice.id}
                      label="Send invoice"
                      confirmLabel="Confirm send"
                      pendingLabel="Sending…"
                      confirmBody={`Send invoice #${invoice.invoiceNumber} (${formatInvoiceCurrency(invoice.balanceDue)}) to ${project.customer?.email ?? "the customer"}? The customer will be able to view and pay it from the portal.`}
                    />
                  </div>
                ) : null}
                {isDraft && !canManageBilling ? (
                  <p className="text-sm text-muted-foreground">Your current role can review billing but cannot send invoices.</p>
                ) : null}

                {isDraft && canEditInvoice ? (
                  <Link href={`/projects/${projectId}/invoices/${invoice.id}/edit`} className={buttonVariants({ variant: "outline", className: "w-full" })}>
                    Edit invoice
                  </Link>
                ) : null}

                {canShowPaymentEntry ? (
                  <RecordPaymentForm projectId={projectId} invoiceId={invoice.id} balanceDue={invoice.balanceDue} createRequestKey={randomUUID()} confirmedPaymentKey={confirmedPaymentKey} />
                ) : null}

                {!canRecordPayment && isInvoicePayableStatus(invoice.status) ? (
                  <p className="text-sm text-muted-foreground">Your current role can review billing but cannot record payments.</p>
                ) : null}
              </CardContent>
            </Card>
          ) : isVoided ? (
            <Card className="border-border/70 bg-muted/20">
              <CardContent className="pt-5">
                <p className="font-medium text-foreground">Invoice voided</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  This invoice is terminal and is not presented as money that still needs collection.
                </p>
              </CardContent>
            </Card>
          ) : (
            <Card className="border-success/25 bg-success/5">
              <CardContent className="pt-5">
                <p className="font-medium text-foreground">No balance remains due</p>
                <p className="mt-1 text-sm text-muted-foreground">Invoice payment state is derived from recorded-payment and invoice status truth.</p>
              </CardContent>
            </Card>
          )}

          <div className="rounded-xl border border-info/25 bg-info/5 p-4">
            <div className="flex gap-3">
              <Info className="mt-0.5 size-4 shrink-0 text-info" aria-hidden="true" />
              <div>
                <p className="text-sm font-medium text-foreground">Record Payment tracks money received</p>
                <p className="mt-1 text-xs leading-5 text-muted-foreground">
                  It records payment activity on this invoice. It does not mean TradeOS processed the customer&apos;s payment.
                </p>
              </div>
            </div>
          </div>

          <Card className="border-border/70">
            <CardHeader>
              <CardTitle className="text-base">Document</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-2">
              <a
                href={`/api/documents/invoices/${invoice.id}/pdf`}
                target="_blank"
                rel="noreferrer"
                className={buttonVariants({ variant: "outline", className: "max-xl:hidden" })}
              >
                <FileText className="size-4" aria-hidden="true" />
                Open PDF
              </a>
              {invoice.viewedAt ? (
                <p className="text-xs text-muted-foreground">Viewed by the customer {formatDateTime(invoice.viewedAt)}.</p>
              ) : (
                <p className="text-xs text-muted-foreground">Not viewed by the customer yet — the portal view is recorded when the customer opens this invoice.</p>
              )}
            </CardContent>
          </Card>

          {showMoreBillingActions ? (
            <details className="rounded-xl border border-border/70 bg-card p-4">
              <summary className="cursor-pointer text-sm font-medium text-foreground">More billing actions</summary>
              <div className="mt-4 grid gap-2">
                {canMarkPaidWithoutPayment ? (
                  <ConfirmableInvoiceAction
                    kind="markPaid"
                    projectId={projectId}
                    invoiceId={invoice.id}
                    label="Mark paid without recording a payment"
                    confirmLabel="Confirm mark paid"
                    pendingLabel="Marking paid…"
                    variant="outline"
                    confirmBody={`Mark invoice #${invoice.invoiceNumber} paid with ${formatInvoiceCurrency(invoice.balanceDue)} still showing as balance due? No payment will be recorded, so recorded money and status will differ. Record the payment instead if money was received.`}
                  />
                ) : null}

                {canVoidInvoice ? (
                  <ConfirmableInvoiceAction
                    kind="void"
                    projectId={projectId}
                    invoiceId={invoice.id}
                    label="Void invoice"
                    confirmLabel="Confirm void"
                    pendingLabel="Voiding…"
                    variant="destructive"
                    confirmBody={`Void invoice #${invoice.invoiceNumber} (${formatInvoiceCurrency(invoice.amount)})? This is terminal — the invoice stops being collectible and can only be replaced by creating a new one.`}
                  />
                ) : null}
                {canManageBilling && hasRecordedPayments && !isPaid && !isVoided ? (
                  <p className="text-sm text-muted-foreground">
                    This invoice cannot be voided because a payment is recorded against it. Record the remaining balance or mark it paid instead.
                  </p>
                ) : null}
              </div>
            </details>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
