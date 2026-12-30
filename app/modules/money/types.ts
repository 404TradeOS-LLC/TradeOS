/**
 * Money residue (Figma Money page, target-only until Dec 29 2026):
 * global expense/payment reports, receipt OCR intake, and bank sync.
 *
 * Everything here ships DARK. Each surface has its own env flag, OFF
 * unless the value is exactly "true":
 *   MONEY_REPORTS_ENABLED, RECEIPT_OCR_INTAKE_ENABLED, BANK_SYNC_ENABLED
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
