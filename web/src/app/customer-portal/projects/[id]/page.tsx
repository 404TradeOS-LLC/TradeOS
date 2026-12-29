import { PortalPaymentSchedule } from "@/components/customer-portal/portal-payment-schedule";
import Link from "next/link";
import {
  CheckCircle2,
  ChevronRight,
  CircleDollarSign,
  FileCheck2,
  FileText,
  Info,
  LockKeyhole,
  ReceiptText,
} from "lucide-react";
import { StatusBadge } from "@/components/shared/status-badge";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { getPortalProject, buildCloseoutChecklistArtifacts, listPortalProjectMessages } from "@/lib/api";
import { ProjectMessageThreadPanel } from "@/components/projects/project-message-thread";
import { sendPortalProjectMessageAction } from "@/app/actions/customer-portal";
import { projectMessagingEnabled } from "@/lib/project-messaging";
import {
  formatCurrency,
  formatDate,
  formatInvoiceCurrency,
  getInvoiceDisplayStatus,
  getProposalDisplayStatus,
} from "@/lib/document-workflow";
import { cn } from "@/lib/utils";
import {
  closeoutArtifactStateLabel,
  closeoutStatusLabel,
} from "@/lib/closeout-status-labels";
import { resolveProposalInvestment, resolveProposalSnapshotText } from "@/lib/proposal-investment";

function customerGreeting(name: string | null | undefined) {
  const first = name?.trim().split(/\s+/)[0];
  return first ? `Hi ${first},` : "Welcome,";
}

function contractNeedsSignature(status: string) {
  return status !== "signed" && status !== "voided";
}


function DocumentRow({
  icon,
  label,
  status,
  summary,
  note,
  href,
  action,
}: {
  icon: React.ReactNode;
  label: string;
  status: React.ReactNode;
  summary: string;
  note: string;
  href: string;
  action: string;
}) {
  return (
    <Link
      href={href}
      className="group flex min-h-24 items-center gap-3 px-4 py-4 outline-none transition-colors hover:bg-muted/30 focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring sm:px-5"
    >
      <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-border/70 bg-muted/30 text-muted-foreground">
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-foreground">{label}</span>
          {status}
        </span>
        <span className="mt-1 block text-sm text-muted-foreground">{summary}</span>
        <span className="mt-1 hidden text-xs text-muted-foreground sm:block">{note}</span>
      </span>
      <span className="hidden shrink-0 text-sm font-medium text-foreground md:block">{action}</span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
    </Link>
  );
}

export default async function CustomerPortalProjectPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ message?: string; messageError?: string }>;
}) {
  const { id } = await params;
  const resolvedSearchParams = await searchParams;
  let project: Awaited<ReturnType<typeof getPortalProject>> | undefined;
  let accessUnavailable = false;
  try {
    project = await getPortalProject(id);
  } catch {
    accessUnavailable = true;
  }
  if (accessUnavailable || !project) return <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center gap-4 px-6"><h1 className="text-2xl font-semibold">Portal access required</h1><p className="text-muted-foreground">Open the customer portal invitation from your contractor to continue.</p></main>;
  // In-app messaging is dark behind PROJECT_MESSAGING_ENABLED; while off
  // (or if the thread read fails) no panel renders.
  const messageThread = projectMessagingEnabled()
    ? await listPortalProjectMessages(id).catch(() => null)
    : null;
  const proposal = project.proposals[0] ?? null;
  // Frozen send snapshot wins over live amounts/text (pages audit §5.3):
  // a post-send staff edit must not change what the customer sees here
  // while the proposal page and PDF still show the sent record.
  const proposalInvestment = proposal ? resolveProposalInvestment(proposal) : null;
  const proposalAmountSummary =
    proposalInvestment?.kind === "final"
      ? formatCurrency(proposalInvestment.amount)
      : proposalInvestment?.kind === "range"
        ? `${formatCurrency(proposalInvestment.low)} - ${formatCurrency(proposalInvestment.high)}`
        : formatCurrency(null);
  const contract = project.contracts[0] ?? null;
  const needsSignature = contract ? contractNeedsSignature(contract.status) : false;

  const activeInvoices = project.invoices.filter((invoice) => invoice.status !== "voided");
  const invoiceTotal = activeInvoices.reduce((sum, invoice) => sum + invoice.amount, 0);
  const recordedPaid = activeInvoices.reduce((sum, invoice) => sum + invoice.paidAmount, 0);
  const balanceDue = activeInvoices.reduce((sum, invoice) => sum + invoice.balanceDue, 0);
  const paymentCount = activeInvoices.reduce((sum, invoice) => sum + invoice.payments.length, 0);

  return (
    <main className="min-h-screen bg-background">
      <div className="border-b border-border/70 bg-card">
        <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-4 px-4 py-4 sm:px-6">
          <div className="min-w-0">
            <p className="font-heading text-base font-semibold text-foreground">TradeOS Customer Portal</p>
            <p className="mt-0.5 hidden text-xs text-muted-foreground sm:block">Secure project documents shared by your contractor</p>
          </div>
          <Badge variant="outline" className="gap-1.5 border-success/30 bg-success/10 text-success">
            <LockKeyhole className="size-3.5" aria-hidden="true" />
            Secure customer session
          </Badge>
        </div>
      </div>

      <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-4 py-6 sm:px-6 sm:py-8">
        <header className="border-b border-border/70 pb-5">
          <Link href="/customer-portal" className="text-sm text-muted-foreground underline-offset-4 hover:underline">
            ← All projects
          </Link>
          <p className="mt-5 text-xs font-semibold uppercase tracking-[0.2em] text-accent-foreground">Customer portal</p>
          <h1 className="mt-1 font-heading text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
            {customerGreeting(project.customer?.name)}
          </h1>
          <p className="mt-2 font-heading text-xl font-medium text-foreground">{project.name}</p>
          <p className="mt-1 text-sm text-muted-foreground">{project.siteAddress ?? "Address to be confirmed"}</p>
        </header>

        <section className="rounded-2xl border border-border/70 bg-card p-4 sm:p-5" aria-labelledby="shared-documents-heading">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 id="shared-documents-heading" className="text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                Shared documents
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">Proposal · Contract · Invoice</p>
            </div>
            <p className="text-xs text-muted-foreground">Only items your contractor has shared appear here.</p>
          </div>

          {needsSignature && contract ? (
            <div className="mt-4 flex flex-col gap-4 rounded-xl border border-success/30 bg-success/10 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 gap-3">
                <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-success" aria-hidden="true" />
                <div>
                  <p className="font-medium text-foreground">Your contract is ready for review and signature</p>
                  <p className="mt-1 text-sm text-muted-foreground">Review the agreed amount, scope, and terms before signing.</p>
                </div>
              </div>
              <Link href={`/customer-portal/contracts/${contract.id}`} className={cn(buttonVariants(), "shrink-0")}>
                Review & Sign Contract
              </Link>
            </div>
          ) : null}
        </section>

        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
          <section className="overflow-hidden rounded-2xl border border-border/70 bg-card" aria-labelledby="project-documents-heading">
            <div className="border-b border-border/70 px-4 py-4 sm:px-5">
              <h2 id="project-documents-heading" className="text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                Project documents
              </h2>
            </div>

            <div className="divide-y divide-border/60">
              {proposal ? (
                <DocumentRow
                  icon={<FileText className="size-4" />}
                  label="Proposal"
                  status={<StatusBadge status={getProposalDisplayStatus(proposal)} />}
                  summary={[
                    proposalAmountSummary,
                    proposal ? resolveProposalSnapshotText(proposal, "timeline", proposal.timeline) : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  note="Public proposal review is read-only in the current portal."
                  href={`/customer-portal/proposals/${proposal.id}`}
                  action="Review"
                />
              ) : (
                <div className="px-4 py-5 text-sm text-muted-foreground sm:px-5">No proposal has been shared yet.</div>
              )}

              {contract ? (
                <DocumentRow
                  icon={<FileCheck2 className="size-4" />}
                  label="Contract"
                  status={<StatusBadge status={contract.status} />}
                  summary={
                    contract.contractAmount == null
                      ? "Agreement amount pending"
                      : `${formatInvoiceCurrency(contract.contractAmount)} agreed amount · immutable scope snapshot`
                  }
                  note={
                    needsSignature
                      ? "Customer signature is supported for this pending contract."
                      : contract.status === "signed"
                        ? "Open the contract to review the signed agreement."
                        : "This contract was voided and is retained for document history."
                  }
                  href={`/customer-portal/contracts/${contract.id}`}
                  action={needsSignature ? "Review & Sign" : "Review"}
                />
              ) : (
                <div className="px-4 py-5 text-sm text-muted-foreground sm:px-5">No contract has been shared yet.</div>
              )}

              {project.invoices.length > 0 ? (
                project.invoices.map((invoice) => (
                  <DocumentRow
                    key={invoice.id}
                    icon={<ReceiptText className="size-4" />}
                    label={`Invoice #${invoice.invoiceNumber}`}
                    status={<StatusBadge status={getInvoiceDisplayStatus(invoice)} />}
                    summary={`${formatInvoiceCurrency(invoice.amount)} total · ${formatInvoiceCurrency(invoice.paidAmount)} recorded paid · ${formatInvoiceCurrency(invoice.balanceDue)} balance due`}
                    note="Payment history is shown; public payment processing is not available."
                    href={`/customer-portal/invoices/${invoice.id}`}
                    action="View Invoice"
                  />
                ))
              ) : (
                <div className="px-4 py-5 text-sm text-muted-foreground sm:px-5">No invoices have been issued yet.</div>
              )}
            </div>
          </section>

          <aside className="grid content-start gap-4">
            {(project.billingPlans ?? (project.billingPlan ? [project.billingPlan] : [])).map((plan) => (
              <PortalPaymentSchedule key={plan.id} plan={plan} />
            ))}
            <section className="rounded-2xl border border-border/70 bg-card p-4 sm:p-5">
              <div className="flex items-center gap-2">
                <CircleDollarSign className="size-4 text-muted-foreground" aria-hidden="true" />
                <h2 className="text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">Money</h2>
              </div>

              <div className="mt-4 grid gap-4">
                <div>
                  <p className="text-xs text-muted-foreground">Invoice total</p>
                  <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-foreground">{formatInvoiceCurrency(invoiceTotal)}</p>
                </div>
                <div className="border-t border-border/60 pt-3">
                  <p className="text-xs text-muted-foreground">Recorded paid</p>
                  <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-foreground">{formatInvoiceCurrency(recordedPaid)}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {paymentCount} payment{paymentCount === 1 ? "" : "s"} recorded on active invoices
                  </p>
                </div>
                <div className="border-t border-border/60 pt-3">
                  <p className="text-xs text-muted-foreground">Balance due</p>
                  <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-foreground">{formatInvoiceCurrency(balanceDue)}</p>
                </div>
              </div>
              {project.invoices.some((invoice) => invoice.status === "voided") ? (
                <p className="mt-3 text-xs text-muted-foreground">Voided invoices remain in document history but are excluded from the current Money totals.</p>
              ) : null}
            </section>

            <section className="rounded-2xl border border-info/25 bg-info/5 p-4">
              <div className="flex gap-3">
                <Info className="mt-0.5 size-4 shrink-0 text-info" aria-hidden="true" />
                <div>
                  <p className="text-sm font-medium text-foreground">Current portal capability</p>
                  <p className="mt-1 text-xs leading-5 text-muted-foreground">
                    {messageThread
                      ? "This secure portal covers project documents and in-app messages with your contractor. Project progress/photos, schedule updates, and customer change-order approval are not current public portal capabilities."
                      : "This secure portal currently covers project documents. Messaging, project progress/photos, schedule updates, customer change-order approval, and Pay Now are not current public portal capabilities."}
                  </p>
                </div>
              </div>
            </section>
          </aside>
        </div>

        {resolvedSearchParams.message === "sent" ? (
          <p role="status" className="rounded-lg border border-success/20 bg-success/10 px-4 py-3 text-sm text-success">
            Message sent. Your contractor sees it in their project workspace.
          </p>
        ) : resolvedSearchParams.messageError ? (
          <p role="alert" className="rounded-lg border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-foreground">
            The message could not be sent, so nothing was recorded. Try again in a moment.
          </p>
        ) : null}

        {messageThread ? (
          <ProjectMessageThreadPanel
            projectId={project.id}
            thread={messageThread}
            viewerKind="customer"
            canSend
            sendAction={sendPortalProjectMessageAction}
          />
        ) : null}

        <section className="rounded-2xl border border-border/70 bg-card p-4 sm:p-5" aria-labelledby="closeout-handoff-heading">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 id="closeout-handoff-heading" className="text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                Closeout handoff
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">Read-only — the same closeout truth your contractor sees.</p>
            </div>
          </div>

          {project.closeout ? (
            <div className="mt-4 grid gap-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium text-foreground">Closeout status</span>
                <StatusBadge status={closeoutStatusLabel(project.closeout.status)} />
              </div>

              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">Artifact checklist</p>
                <div className="mt-2 grid gap-2">
                  {buildCloseoutChecklistArtifacts(project.closeout.checklist).map((artifact) => (
                    <div key={artifact.key} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/60 bg-muted/20 p-3">
                      <span className="text-sm font-medium text-foreground">
                        {artifact.label}
                        {artifact.detail ? <span className="block text-xs font-normal text-muted-foreground">{artifact.detail}</span> : null}
                      </span>
                      <StatusBadge status={closeoutArtifactStateLabel(artifact.state)} />
                    </div>
                  ))}
                </div>
              </div>

              <p className="text-sm text-muted-foreground">
                Punch items: {project.closeout.resolvedPunchCount} resolved · {project.closeout.openPunchCount} open
              </p>

              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">Warranties</p>
                {project.closeout.warranties.length === 0 ? (
                  <p className="mt-2 text-sm text-muted-foreground">No warranty recorded for this project</p>
                ) : (
                  <div className="mt-2 grid gap-2">
                    {project.closeout.warranties.map((warranty) => (
                      <div key={warranty.id} className="rounded-xl border border-border/60 bg-muted/20 p-3">
                        <p className="text-sm font-medium text-foreground">{warranty.title}</p>
                        <p className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground">{warranty.coverageText}</p>
                        {/* The recorded expiry, exactly as stored: no
                            endsAt means no expiry was recorded — never an
                            invented date. */}
                        <p className="mt-1 text-sm text-muted-foreground">
                          Coverage ends {warranty.endsAt ? formatDate(warranty.endsAt) : "Not recorded"}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {project.closeout.documentHref ? (
                <Link href={project.closeout.documentHref} className={cn(buttonVariants({ variant: "outline" }), "w-fit")}>
                  View closeout document
                </Link>
              ) : null}
            </div>
          ) : (
            <p className="mt-4 text-sm text-muted-foreground">Your contractor hasn&apos;t shared a closeout handoff for this project yet.</p>
          )}
        </section>
      </div>
    </main>
  );
}
