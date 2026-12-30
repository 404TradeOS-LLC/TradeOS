/**
 * Money residue (Figma Money page, target-only until Dec 29 2026):
 * global expense/payment reports, receipt OCR intake, and bank sync.
 *
 * Everything here ships DARK. Each surface has its own env flag, OFF
 * unless the value is exactly "true":
 *   MONEY_REPORTS_ENABLED, RECEIPT_OCR_INTAKE_ENABLED, BANK_SYNC_ENABLED,
 * MONEY_CSV_IMPORT_ENABLED, MONEY_CSV_COMMIT_ENABLED
 * No external provider, credential, spend, or money movement is wired:
 * receipt intake only parses OCR text the caller already has into a
 * human-review draft, and bank sync has no registered provider adapter,
 * so connect/sync fail closed even if its flag is turned on.
 */

export interface MoneyBucket {
  key: string;
  count: number;
  totalCents: number;
}

export interface MoneyReportDTO {
  orgId: string;
  /** Inclusive YYYY-MM-DD bounds (UTC calendar dates). */
  from: string;
  to: string;
  currency: "USD";
  expenses: {
    count: number;
    totalCents: number;
    contractorPaidCents: number;
    customerPaidCents: number;
    withReceiptCount: number;
    withoutReceiptCount: number;
    byCategory: MoneyBucket[];
    byVendor: MoneyBucket[];
    byMonth: MoneyBucket[];
  };
  paymentsReceived: {
    count: number;
    totalCents: number;
    byMethod: MoneyBucket[];
    byMonth: MoneyBucket[];
  };
  /**
   * Expenses and recorded payments in a window do not establish profit:
   * revenue is not attributed to jobs here and payment timing differs
   * from incurred timing. Mirrors JobCostSummaryDTO's null profit.
   */
  profitCents: null;
  profitStatus: "not_derivable_from_expenses_and_payments_alone";
}

export type ReceiptFieldConfidence = "high" | "medium" | "none";

export interface ReceiptIntakeDraftDTO {
  /** Always true: a parsed draft is never saved without human review. */
  requiresHumanReview: true;
  /** Always false: intake creates no expense and moves no money. */
  createsExpense: false;
  vendor: string | null;
  incurredOn: string | null;
  totalCents: number | null;
  taxCents: number | null;
  subtotalCents: number | null;
  /** Detected tender word (visa/cash/...), or null. Review draft only. */
  paymentMethod: string | null;
  /** Last 4 digits when the receipt prints them masked; never a full PAN. */
  cardLast4: string | null;
  confidence: {
    vendor: ReceiptFieldConfidence;
    incurredOn: ReceiptFieldConfidence;
    totalCents: ReceiptFieldConfidence;
  };
  warnings: string[];
}

export interface BankSyncStatusDTO {
  enabled: boolean;
  /** No provider adapter is registered; this cannot become true by config. */
  providerConfigured: false;
  provider: null;
  /** Bank credentials are never accepted by this scaffold. */
  credentialsAccepted: false;
  moneyMovement: false;
  status: "disabled" | "provider_not_configured";
}

export interface MoneyCsvRowDraft {
  /** 1-based line in the submitted CSV (header is line 1). */
  line: number;
  date: string | null;
  description: string;
  /** Signed: negative is money out (expense), positive is money in. */
  amountCents: number | null;
  direction: "expense" | "income" | null;
  category: string | null;
  /** Stable content hash so a later commit step can dedupe re-imports. */
  dedupeKey: string;
  duplicateOfLine: number | null;
  warnings: string[];
}

export interface MoneyCsvImportPreviewDTO {
  /** Always true: parsed rows are never saved without human review. */
  requiresHumanReview: true;
  /** Always false: preview creates no expense and moves no money. */
  createsExpense: false;
  writesRecords: false;
  rowCount: number;
  truncated: boolean;
  expenseCount: number;
  expenseTotalCents: number;
  incomeCount: number;
  incomeTotalCents: number;
  duplicateCount: number;
  warningCount: number;
  rows: MoneyCsvRowDraft[];
}

export interface MoneyCsvCommitRecordedRow {
  line: number;
  expenseId: string;
  amountCents: number;
  category: string;
}

export interface MoneyCsvCommitSkippedRow {
  line: number;
  /** duplicate_in_file | income_row | missing_date |
   *  missing_or_zero_amount | missing_description | commit_row_limit |
   *  conflict_or_invalid */
  reason: string;
  detail?: string;
}

/**
 * Result of committing reviewed CSV expense rows to one job. Recorded
 * rows include idempotent replays (same expenseId, nothing new created).
 * Income rows are never recorded as payments.
 */
export interface MoneyCsvCommitDTO {
  jobId: string;
  writesRecords: true;
  createsExpense: true;
  recordedCount: number;
  recordedTotalCents: number;
  skippedCount: number;
  truncated: boolean;
  recorded: MoneyCsvCommitRecordedRow[];
  skipped: MoneyCsvCommitSkippedRow[];
}
