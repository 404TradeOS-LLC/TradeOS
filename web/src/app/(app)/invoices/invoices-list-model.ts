/**
 * Pure presentation model for the org-wide Invoices list page
 * (pages audit Dec 27, 2026 §8: the missing `/invoices` list on the
 * existing queue backend, plus readable payment history).
 *
 * No money math lives here: `amount`, `paidAmount`, and `balanceDue`
 * are server-derived by `InvoicesService.listOrganizationQueue` /
 * `calculateInvoiceFinancials` and are only summed for a clearly
 * page-scoped summary strip, in integer cents so the displayed sum
 * never drifts from the rows above it. Nothing in this module sends,
 * records, voids, or marks anything paid.
 */

export type InvoiceListTab = "open" | "overdue" | "drafts" | "paid" | "all";

export const INVOICE_LIST_TABS: Array<{ id: InvoiceListTab; label: string; helper: string }> = [
  { id: "open", label: "Open", helper: "Sent and still owed" },
  { id: "overdue", label: "Overdue", helper: "Past due with a balance" },
  { id: "drafts", label: "Drafts", helper: "Not sent yet" },
  { id: "paid", label: "Paid", helper: "Settled invoices" },
  { id: "all", label: "All", helper: "Every invoice" },
];

export function parseInvoiceListTab(value: string | string[] | undefined): InvoiceListTab {
  const raw = Array.isArray(value) ? value[0] : value;
  return INVOICE_LIST_TABS.some((tab) => tab.id === raw) ? (raw as InvoiceListTab) : "open";
}

/**
 * Queue-backend filters per tab. "Open" is the chase list Billy asked
 * for ("who owes me money"): sent/viewed/partially-paid/overdue
 * invoices that still carry a balance. Drafts are deliberately not
 * "owed" — nothing has been sent — so they get their own tab instead
 * of inflating the open balance.
 */
export function invoiceTabQueueParams(tab: InvoiceListTab): {
  status?: string;
  overdue?: boolean;
  unpaid?: boolean;
} {
  switch (tab) {
    case "open":
      return { status: "sent,viewed,partially_paid,overdue", unpaid: true };
    case "overdue":
      return { overdue: true };
    case "drafts":
      return { status: "draft" };
    case "paid":
      return { status: "paid" };
    case "all":
      return {};
  }
}

/** Structural subset of `InvoiceQueueItem` (web/src/lib/api.ts). */
export interface InvoiceListItem {
  id: string;
  documentNumber: number;
  projectId: string;
  projectName: string;
  customerName: string | null;
  status: string;
  amount: number;
  paidAmount: number;
  balanceDue: number;
  dueDate: string | null;
  updatedAt: string;
  milestoneKind?: string | null;
  milestoneLabel?: string | null;
}

export interface InvoiceRowPresentation {
  /** Status for the badge: one status, shown once per row. */
  displayStatus: string;
  /**
   * Secondary status fact the badge alone would hide — e.g. an overdue
   * invoice that is also partially paid (audit §5.1: display status
   * ranks overdue above partially_paid, so the part-payment vanished).
   */
  statusNote: string | null;
  /** Label above the big money figure; the figure itself is server-derived. */
  balanceLabel: string;
  /** Paid share of the total, 0–100, for the progress bar. Null when no total. */
  paidPercent: number | null;
  isOverdue: boolean;
}

export function presentInvoiceRow(item: InvoiceListItem, now = Date.now()): InvoiceRowPresentation {
  const dueTime = item.dueDate ? new Date(item.dueDate).getTime() : null;
  const pastDue = dueTime != null && !Number.isNaN(dueTime) && dueTime < now;
  const settled = item.status === "paid" || (item.balanceDue <= 0 && item.paidAmount > 0);
  const voided = item.status === "voided" || item.status === "void";
  const partiallyPaid = item.paidAmount > 0 && item.balanceDue > 0 && !voided;
  const isOverdue = !settled && !voided && item.status !== "draft" && pastDue && item.balanceDue > 0;

  let displayStatus = item.status;
  if (voided) displayStatus = "voided";
  else if (settled) displayStatus = "paid";
  else if (isOverdue) displayStatus = "overdue";
  else if (partiallyPaid) displayStatus = "partially_paid";

  let statusNote: string | null = null;
  if (isOverdue && partiallyPaid) statusNote = "Partially paid";
  else if (item.status === "draft") statusNote = "Not sent yet";
  else if (item.status === "viewed" && !settled) statusNote = "Customer viewed it";
  else if (settled && item.paidAmount <= 0 && item.amount > 0) {
    // Mark-paid without a payment row: status says paid, recorded money
    // does not. Say so plainly instead of implying a payment exists.
    statusNote = "Marked paid — no payment recorded";
  }

  const balanceLabel = voided
    ? "Voided total"
    : settled
      ? "Paid in full"
      : item.status === "draft"
        ? "Draft total"
        : "Balance due";

  const paidPercent =
    item.amount > 0 ? Math.min(100, Math.max(0, Math.round((item.paidAmount / item.amount) * 100))) : null;

  return { displayStatus, statusNote, balanceLabel, paidPercent, isOverdue };
}

function toCents(value: number): number {
  return Math.round(value * 100);
}

export interface InvoicePageSummary {
  count: number;
  /** Page-scoped sums in cents — never presented as org-wide totals. */
  balanceDueCents: number;
  paidCents: number;
  overdueCount: number;
}

export function summarizeInvoicePage(items: InvoiceListItem[], now = Date.now()): InvoicePageSummary {
  let balanceDueCents = 0;
  let paidCents = 0;
  let overdueCount = 0;
  for (const item of items) {
    // Voided invoices owe nothing and their recorded payments (void is
    // blocked once payments exist) must not inflate the strip.
    if (item.status !== "voided" && item.status !== "void") {
      balanceDueCents += toCents(item.balanceDue);
      paidCents += toCents(item.paidAmount);
    }
    if (presentInvoiceRow(item, now).isOverdue) overdueCount += 1;
  }
  return { count: items.length, balanceDueCents, paidCents, overdueCount };
}

/** Structural subset of `InvoicePayment` (web/src/lib/api.ts). */
export interface PaymentHistoryEntry {
  id: string;
  amount: number;
  paymentDate: string;
  method: string;
  createdAt: string;
}

const PAYMENT_METHOD_LABELS: Record<string, string> = {
  cash: "Cash",
  check: "Check",
  cheque: "Check",
  card: "Card",
  credit_card: "Credit card",
  debit_card: "Debit card",
  ach: "ACH / bank transfer",
  bank_transfer: "Bank transfer",
  wire: "Wire transfer",
  zelle: "Zelle",
  venmo: "Venmo",
  paypal: "PayPal",
  stripe: "Online card payment",
  online: "Online payment",
  other: "Other",
};

export function paymentMethodLabel(method: string): string {
  const key = method.trim().toLowerCase().replaceAll(" ", "_");
  if (PAYMENT_METHOD_LABELS[key]) return PAYMENT_METHOD_LABELS[key];
  if (!key) return "Payment";
  return key.replaceAll("_", " ").replace(/\b\w/g, (char) => char.toUpperCase());
}

/** Newest payment first; recorded-at breaks same-day ties. Input is not mutated. */
export function sortPaymentHistory(payments: PaymentHistoryEntry[]): PaymentHistoryEntry[] {
  return [...payments].sort((a, b) => {
    const byDate = new Date(b.paymentDate).getTime() - new Date(a.paymentDate).getTime();
    if (byDate !== 0) return byDate;
    return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
  });
}

export interface PaymentHistorySummary {
  count: number;
  /** Gross sum of the recorded payment rows shown, in cents. */
  recordedTotalCents: number;
  /**
   * True when the gross recorded total differs from the server-derived
   * paid-to-date (succeeded refunds reduce paid-to-date; a mark-paid
   * without a payment row raises it). The panel explains the gap
   * instead of letting two different "paid" figures sit unexplained.
   */
  differsFromPaidToDate: boolean;
}

export function summarizePaymentHistory(
  payments: PaymentHistoryEntry[],
  paidAmount: number,
): PaymentHistorySummary {
  const recordedTotalCents = payments.reduce((sum, payment) => sum + toCents(payment.amount), 0);
  return {
    count: payments.length,
    recordedTotalCents,
    differsFromPaidToDate: recordedTotalCents !== toCents(paidAmount),
  };
}
