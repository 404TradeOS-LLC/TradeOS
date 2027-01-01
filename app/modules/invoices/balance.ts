/**
 * Single owner of invoice balance arithmetic (engineering audit Jan 1,
 * 2027): office queue SQL, portal charge balance, portal status
 * recompute, and office presentation previously each computed
 * paid/balance with subtly different clamping. All paths now share
 * this cent-based arithmetic; the queue keeps filtering in SQL and
 * mirrors these semantics there (pinned by shared fixtures).
 *
 * Semantics:
 * - netPaid = recorded payments - succeeded refunds (unclamped).
 * - paid = max(netPaid, 0): refunds/credits beyond payments never
 *   make paid negative or inflate the balance past the invoice amount.
 * - balance = 0 when persisted status is "paid" (mark-paid path may
 *   have no Payment row), else max(amount - paid, 0): overpayment
 *   never exposes a negative balance.
 */
export interface InvoiceBalanceInput {
  amountCents: number;
  recordedPaymentCents: readonly number[];
  succeededRefundCents: readonly number[];
  /** Persisted invoice status; "paid" is authoritative for balance. */
  status?: string;
}

export interface InvoiceBalance {
  grossPaidCents: number;
  refundedCents: number;
  netPaidCents: number;
  paidCents: number;
  balanceCents: number;
}

export function computeInvoiceBalanceCents(input: InvoiceBalanceInput): InvoiceBalance {
  const grossPaidCents = input.recordedPaymentCents.reduce((sum, cents) => sum + cents, 0);
  const refundedCents = input.succeededRefundCents.reduce((sum, cents) => sum + cents, 0);
  const netPaidCents = grossPaidCents - refundedCents;
  const paidCents = Math.max(netPaidCents, 0);
  const balanceCents =
    input.status === "paid" ? 0 : Math.max(input.amountCents - paidCents, 0);
  return { grossPaidCents, refundedCents, netPaidCents, paidCents, balanceCents };
}

/**
 * Payment-driven status derivation (portal recompute). A zero-dollar
 * invoice is never derived "paid" from payments alone.
 */
export function deriveInvoicePaymentStatus(
  amountCents: number,
  netPaidCents: number,
): "paid" | "partially_paid" | "sent" {
  if (amountCents > 0 && netPaidCents >= amountCents) return "paid";
  if (netPaidCents > 0) return "partially_paid";
  return "sent";
}

/** Decimal dollars (string/number from Prisma) -> integer cents, exact. */
export function dollarsToCentsExact(value: string | number): number {
  const text = typeof value === "number" ? value.toFixed(2) : value.trim();
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) throw new Error(`Cannot convert amount to cents: ${text}`);
  const cents = Number(match[2]) * 100 + Number((match[3] ?? "").padEnd(2, "0"));
  return match[1] === "-" ? -cents : cents;
}
