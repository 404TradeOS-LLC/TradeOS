import Link from "next/link";
import { Plus, Receipt } from "lucide-react";
import { getInvoice, listInvoiceQueue, type Invoice, type InvoiceQueueItem } from "@/lib/api";
import { getSessionToken } from "@/lib/session";
import { formatInvoiceCurrency } from "@/lib/document-workflow";
import { PageHeader } from "@/components/shared/page-header";
import { isMoneyReportsUiEnabled } from "@/lib/money-config";
import { StatusBadge } from "@/components/shared/status-badge";
import { EmptyState } from "@/components/ui/empty-state";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  INVOICE_LIST_TABS,
  invoiceTabQueueParams,
  parseInvoiceListTab,
  paymentMethodLabel,
  presentInvoiceRow,
  sortPaymentHistory,
  summarizeInvoicePage,
  summarizePaymentHistory,
  type InvoiceListTab,
} from "./invoices-list-model";

export const metadata = {
  title: "Invoices | TradeOS",
  description: "Who owes you money: open, overdue, draft, and paid invoices in one list.",
};

/**
 * Org-wide Invoices list (pages audit Dec 27, 2026 §8). Until now there
 * was no `/invoices` route: money lived in per-project detail pages and
 * dashboard cards, so "who owes me money" meant remembering the project.
 * This page is a read-only view over the existing organization queue
 * backend (`GET /api/v1/invoices`, `billing.read`) — it sends nothing,
 * records no payment, and changes no money math. Every amount shown is
 * server-derived and cent-exact (`formatInvoiceCurrency`), matching the
 * invoice detail page instead of the whole-dollar dashboard cards.
 *
 * Payment history is on demand (`?payments=<invoiceId>`): one detail
 * read for the invoice Billy tapped, never one read per row. The staff
 * detail page still does not list payments (audit §4.1); wiring this
 * panel into it is sequenced after draft #1676 (detail-page traps) so
 * the two lanes stay file-disjoint.
 */

const PAGE_LIMIT = 50;

function tabHref(tab: InvoiceListTab): string {
  return tab === "open" ? "/invoices" : `/invoices?tab=${tab}`;
}

function listHref(tab: InvoiceListTab, extra: { cursor?: string; payments?: string }): string {
  const params = new URLSearchParams();
  if (tab !== "open") params.set("tab", tab);
  if (extra.cursor) params.set("cursor", extra.cursor);
  if (extra.payments) params.set("payments", extra.payments);
  const qs = params.toString();
  return qs ? `/invoices?${qs}` : "/invoices";
}

/**
 * Due dates and payment dates are calendar dates stored at UTC
 * midnight; formatting them in the viewer's timezone shifts the day
 * (audit §5.8). Render the stored calendar day.
 */
function formatCalendarDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(parsed);
}

function InvoiceRow({
  item,
  tab,
  cursor,
  paymentsOpen,
}: {
  item: InvoiceQueueItem;
  tab: InvoiceListTab;
  cursor?: string;
  paymentsOpen: boolean;
}) {
  const row = presentInvoiceRow(item);
  const due = formatCalendarDate(item.dueDate);
  const detailHref = `/projects/${item.projectId}/invoices/${item.id}`;
  // Always offer history: after a full refund net paidAmount returns to 0
  // and status leaves "paid", but the payment records still exist.
  const showPaymentsLink = true;

  return (
    <article className="grid gap-3 border-b border-border/60 px-4 py-4 last:border-b-0 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Link
            href={detailHref}
            className="font-medium text-foreground outline-none transition-colors hover:text-accent-foreground focus-visible:ring-3 focus-visible:ring-ring"
          >
            Invoice #{item.documentNumber}
            {item.customerName ? <span className="text-muted-foreground"> · {item.customerName}</span> : null}
          </Link>
          <StatusBadge status={row.displayStatus} />
          {row.statusNote ? <span className="text-sm text-muted-foreground">{row.statusNote}</span> : null}
        </div>
        <p className="mt-1 truncate text-sm text-muted-foreground">
          {item.projectName}
          {item.milestoneLabel ? ` · ${item.milestoneLabel}` : ""}
          {due ? ` · ${row.isOverdue ? "Was due" : "Due"} ${due}` : " · No due date"}
        </p>
        {item.paidAmount > 0 && row.displayStatus !== "paid" ? (
          <p className="mt-1 text-sm text-muted-foreground">
            {formatInvoiceCurrency(item.paidAmount)} paid of {formatInvoiceCurrency(item.amount)} total
          </p>
        ) : null}
        {row.paidPercent != null && item.paidAmount > 0 && row.displayStatus !== "voided" ? (
          <div
            className="mt-2 h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-muted"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={row.paidPercent}
            aria-label={`${row.paidPercent}% paid`}
          >
            <div className="h-full rounded-full bg-copper" style={{ width: `${row.paidPercent}%` }} />
          </div>
        ) : null}
      </div>

      <div className="flex items-end justify-between gap-4 md:flex-col md:items-end">
        <div className="md:text-right">
          <p className="text-xs font-medium uppercase tracking-[0.14em] text-muted-foreground">{row.balanceLabel}</p>
          <p
            className={cn(
              "font-mono text-lg font-semibold",
              row.isOverdue ? "text-destructive" : "text-foreground",
            )}
          >
            {formatInvoiceCurrency(row.displayStatus === "paid" ? item.amount : item.balanceDue)}
          </p>
          {row.displayStatus === "paid" && item.paidAmount > 0 ? (
            <p className="text-sm text-muted-foreground">{formatInvoiceCurrency(item.paidAmount)} recorded paid</p>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {showPaymentsLink ? (
            <Link
              href={paymentsOpen ? listHref(tab, { cursor }) : listHref(tab, { cursor, payments: item.id })}
              aria-expanded={paymentsOpen}
              className="inline-flex min-h-11 items-center rounded-lg px-3 text-sm font-medium text-accent-foreground outline-none transition-colors hover:bg-muted/40 focus-visible:ring-3 focus-visible:ring-ring"
            >
              {paymentsOpen ? "Hide payments" : "Payment history"}
            </Link>
          ) : null}
          <Link
            href={detailHref}
            aria-label={`Open invoice #${item.documentNumber}`}
            className="inline-flex min-h-11 items-center rounded-lg px-3 text-sm font-medium text-foreground outline-none transition-colors hover:bg-muted/40 focus-visible:ring-3 focus-visible:ring-ring"
          >
            Open →
          </Link>
        </div>
      </div>
    </article>
  );
}

function PaymentHistoryPanel({
  invoice,
  queueItem,
  closeHref,
}: {
  invoice: Invoice;
  queueItem: InvoiceQueueItem | undefined;
  closeHref: string;
}) {
  const payments = sortPaymentHistory(invoice.payments);
  const summary = summarizePaymentHistory(payments, invoice.paidAmount);

  return (
    <section
      aria-labelledby="payment-history-heading"
      className="overflow-hidden border border-border/70 bg-card"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border/70 px-4 py-3">
        <div>
          <h2 id="payment-history-heading" className="font-semibold text-foreground">
            Payment history — Invoice #{invoice.invoiceNumber}
            {queueItem?.customerName ? (
              <span className="font-normal text-muted-foreground"> · {queueItem.customerName}</span>
            ) : null}
          </h2>
          <p className="text-sm text-muted-foreground">
            {summary.count === 0
              ? "No recorded payments yet."
              : `${summary.count} recorded payment${summary.count === 1 ? "" : "s"} · ${formatInvoiceCurrency(summary.recordedTotalCents / 100)} recorded`}
            {" · "}
            {formatInvoiceCurrency(invoice.paidAmount)} paid to date · {formatInvoiceCurrency(invoice.balanceDue)}{" "}
            balance due
          </p>
          {summary.differsFromPaidToDate ? (
            <p className="mt-1 text-sm text-muted-foreground">
              Paid to date can differ from the recorded total after a refund, or when an invoice was marked paid
              without a payment row.
            </p>
          ) : null}
        </div>
        <Link
          href={closeHref}
          className="inline-flex min-h-11 shrink-0 items-center rounded-lg px-3 text-sm font-medium text-accent-foreground outline-none transition-colors hover:bg-muted/40 focus-visible:ring-3 focus-visible:ring-ring"
        >
          Close
        </Link>
      </div>
      {payments.length === 0 ? (
        <p className="px-4 py-4 text-sm text-muted-foreground">
          Nothing has been recorded against this invoice. Record a payment from the invoice page when money comes
          in.
        </p>
      ) : (
        <ul>
          {payments.map((payment) => {
            const paidOn = formatCalendarDate(payment.paymentDate);
            const recordedOn = formatCalendarDate(payment.createdAt);
            return (
              <li
                key={payment.id}
                className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-border/60 px-4 py-3 text-sm last:border-b-0"
              >
                <div className="min-w-0">
                  <span className="font-medium text-foreground">{paymentMethodLabel(payment.method)}</span>
                  <span className="text-muted-foreground">
                    {paidOn ? ` · ${paidOn}` : ""}
                    {recordedOn && recordedOn !== paidOn ? ` · recorded ${recordedOn}` : ""}
                  </span>
                </div>
                <span className="font-mono font-semibold text-foreground">
                  {formatInvoiceCurrency(payment.amount)}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      <div className="border-t border-border/70 px-4 py-3">
        <Link
          href={`/projects/${invoice.projectId}/invoices/${invoice.id}`}
          className="text-sm font-medium text-accent-foreground outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring"
        >
          Open invoice #{invoice.invoiceNumber} →
        </Link>
      </div>
    </section>
  );
}

const EMPTY_COPY: Record<InvoiceListTab, { title: string; description: string }> = {
  open: {
    title: "Nothing owed right now",
    description: "Sent invoices with a balance will show up here. Drafts that have not gone out yet live under Drafts.",
  },
  overdue: {
    title: "Nothing overdue",
    description: "No sent invoice is past its due date with a balance. Open shows everything still owed.",
  },
  drafts: {
    title: "No draft invoices",
    description: "Invoices you start but do not send yet will wait here. Create one from its project when work is ready to bill.",
  },
  paid: {
    title: "No paid invoices yet",
    description: "Invoices settled in full will show up here with their payment history.",
  },
  all: {
    title: "No invoices yet",
    description: "Create the first invoice from a project when work is ready to bill.",
  },
};

export default async function InvoicesPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; cursor?: string; payments?: string }>;
}) {
  const { tab: tabParam, cursor, payments: paymentsId } = await searchParams;
  const tab = parseInvoiceListTab(tabParam);
  const token = await getSessionToken();

  let items: InvoiceQueueItem[] = [];
  let total = 0;
  let nextCursor: string | null = null;
  let loadError: string | null = null;
  let historyInvoice: Invoice | null = null;
  let historyError: string | null = null;

  if (token) {
    const [queueResult, historyResult] = await Promise.allSettled([
      listInvoiceQueue(token, { ...invoiceTabQueueParams(tab), limit: PAGE_LIMIT, cursor }),
      paymentsId ? getInvoice(token, paymentsId) : Promise.resolve(null),
    ]);
    if (queueResult.status === "fulfilled") {
      items = queueResult.value.items;
      total = queueResult.value.total;
      nextCursor = queueResult.value.nextCursor;
    } else {
      loadError =
        "Invoices could not be loaded. Try again in a moment — if your role does not include billing, ask an owner or admin.";
    }
    if (paymentsId) {
      if (historyResult.status === "fulfilled") {
        historyInvoice = historyResult.value;
      } else {
        historyError = "That invoice's payment history could not be loaded.";
      }
    }
  } else {
    loadError = "Invoices could not be loaded. Sign in again and retry.";
  }

  const summary = summarizeInvoicePage(items);
  const activeTab = INVOICE_LIST_TABS.find((entry) => entry.id === tab) ?? INVOICE_LIST_TABS[0];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Invoices"
        description="Who owes you money, what is overdue, and what has actually been paid — across every project."
        action={
          <div className="flex flex-wrap items-center gap-2">
          {isMoneyReportsUiEnabled() ? (
            <Link href="/money" className={cn(buttonVariants({ variant: "outline" }), "shrink-0")}>
              Money reports
            </Link>
          ) : null}
          <Link href="/projects" className={cn(buttonVariants({ variant: "default" }), "shrink-0")}>
            <Plus className="size-4" aria-hidden="true" />
            New invoice from a project
          </Link>
          </div>
        }
      />

      <nav aria-label="Invoice filters" className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1">
        {INVOICE_LIST_TABS.map((entry) => (
          <Link
            key={entry.id}
            href={tabHref(entry.id)}
            aria-current={entry.id === tab ? "page" : undefined}
            title={entry.helper}
            className={cn(
              "inline-flex min-h-11 shrink-0 items-center rounded-lg border px-3.5 text-sm font-medium outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring",
              entry.id === tab
                ? "border-primary/30 bg-primary/10 text-foreground"
                : "border-transparent text-muted-foreground hover:border-border/80 hover:text-foreground",
            )}
          >
            {entry.label}
          </Link>
        ))}
      </nav>

      {historyError ? (
        <div role="alert" className="border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-warning">
          {historyError}{" "}
          <Link href={listHref(tab, { cursor })} className="font-medium underline">
            Dismiss
          </Link>
        </div>
      ) : historyInvoice ? (
        <PaymentHistoryPanel
          invoice={historyInvoice}
          queueItem={items.find((item) => item.id === historyInvoice.id)}
          closeHref={listHref(tab, { cursor })}
        />
      ) : null}

      {loadError ? (
        <div role="alert" className="border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-warning">
          {loadError}
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          icon={Receipt}
          title={EMPTY_COPY[tab].title}
          description={EMPTY_COPY[tab].description}
          action={
            tab === "drafts" || tab === "all" ? (
              <Link href="/projects" className={buttonVariants({ variant: "default" })}>
                Go to projects
              </Link>
            ) : (
              <Link href={tabHref(tab === "open" ? "drafts" : "open")} className={buttonVariants({ variant: "outline" })}>
                {tab === "open" ? "Check drafts" : "See open invoices"}
              </Link>
            )
          }
        />
      ) : (
        <section aria-labelledby="invoice-list-heading" className="overflow-hidden border border-border/70 bg-card">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-border/70 px-4 py-3">
            <div>
              <h2 id="invoice-list-heading" className="font-semibold text-foreground">
                {activeTab.label} invoices
              </h2>
              <p className="text-sm text-muted-foreground">
                {total} {activeTab.label.toLowerCase()} invoice{total === 1 ? "" : "s"}
                {cursor ? " · next page" : ""} · newest activity first
              </p>
            </div>
            <p className="text-sm text-muted-foreground">
              {tab === "paid" ? (
                <>
                  Paid on this page{" "}
                  <span className="font-mono font-semibold text-foreground">
                    {formatInvoiceCurrency(summary.paidCents / 100)}
                  </span>
                </>
              ) : (
                <>
                  Balance due on this page{" "}
                  <span className="font-mono font-semibold text-foreground">
                    {formatInvoiceCurrency(summary.balanceDueCents / 100)}
                  </span>
                  {summary.overdueCount > 0 && tab !== "overdue" ? (
                    <span className="text-destructive"> · {summary.overdueCount} overdue</span>
                  ) : null}
                </>
              )}
            </p>
          </div>
          {items.map((item) => (
            <InvoiceRow
              key={item.id}
              item={item}
              tab={tab}
              cursor={cursor}
              paymentsOpen={paymentsId === item.id}
            />
          ))}
          {nextCursor ? (
            <div className="border-t border-border/70 px-4 py-3 text-right">
              <Link
                href={listHref(tab, { cursor: nextCursor })}
                className="inline-flex min-h-11 items-center text-sm font-medium text-accent-foreground outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring"
              >
                Load older invoices →
              </Link>
            </div>
          ) : null}
        </section>
      )}
    </div>
  );
}
