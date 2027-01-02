/** Pure presentation model for the Money reports page (dark). */

export interface MoneyBucket { key: string; count: number; totalCents: number }

export interface MoneyReport {
  from: string;
  to: string;
  currency: "USD";
  expenses: {
    count: number; totalCents: number; contractorPaidCents: number;
    customerPaidCents: number; withReceiptCount: number; withoutReceiptCount: number;
    byCategory: MoneyBucket[]; byVendor: MoneyBucket[]; byMonth: MoneyBucket[];
  };
  paymentsReceived: {
    count: number; totalCents: number; byMethod: MoneyBucket[]; byMonth: MoneyBucket[];
  };
  profitCents: null;
  profitStatus: string;
}

export function formatCents(cents: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency", currency: "USD",
  }).format(cents / 100);
}

/** Receipt coverage 0-100, or null when there are no expenses. */
export function receiptCoveragePercent(report: MoneyReport): number | null {
  if (report.expenses.count === 0) return null;
  return Math.round((report.expenses.withReceiptCount / report.expenses.count) * 100);
}

export type MoneyRangePreset = "30d" | "90d" | "ytd";

export function moneyRange(preset: string | undefined, today = new Date()): {
  preset: MoneyRangePreset; from: string; to: string;
} {
  const to = today.toISOString().slice(0, 10);
  if (preset === "30d" || preset === "ytd") {
    const from = preset === "ytd"
      ? `${today.getUTCFullYear()}-01-01`
      : new Date(today.getTime() - 29 * 86_400_000).toISOString().slice(0, 10);
    return { preset, from, to };
  }
  return {
    preset: "90d",
    from: new Date(today.getTime() - 89 * 86_400_000).toISOString().slice(0, 10),
    to,
  };
}

/** Bar width percent relative to the largest bucket (min visible sliver). */
export function bucketBarPercent(bucket: MoneyBucket, buckets: MoneyBucket[]): number {
  const max = Math.max(0, ...buckets.map((b) => Math.abs(b.totalCents)));
  if (max === 0) return 0;
  return Math.max(2, Math.round((Math.abs(bucket.totalCents) / max) * 100));
}

/** Human label for a CSV-commit skipped-row reason (server reason codes). */
export function moneyCsvSkipLabel(reason: string): string {
  switch (reason) {
    case "duplicate_in_file": return "duplicate row in this file";
    case "income_row": return "income row — record payments through the payment flow";
    case "missing_date": return "missing or unreadable date";
    case "missing_or_zero_amount": return "missing or zero amount";
    case "missing_description": return "missing description";
    case "commit_row_limit": return "over the 500-row commit limit — split the file";
    case "conflict_or_invalid": return "conflicts with an existing expense or invalid";
    default: return reason;
  }
}
