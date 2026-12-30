import { ApiError } from "../../backend/middleware/errorHandler";
import { prisma } from "../../db/client";
import type {
  BankSyncStatusDTO,
  MoneyBucket,
  MoneyReportDTO,
  ReceiptIntakeDraftDTO,
} from "./types";

type Env = Record<string, string | undefined>;

const flagOn = (env: Env, name: string) => env[name] === "true";
export const isMoneyReportsEnabled = (env: Env = process.env) =>
  flagOn(env, "MONEY_REPORTS_ENABLED");
export const isReceiptOcrIntakeEnabled = (env: Env = process.env) =>
  flagOn(env, "RECEIPT_OCR_INTAKE_ENABLED");
export const isBankSyncEnabled = (env: Env = process.env) =>
  flagOn(env, "BANK_SYNC_ENABLED");

/** Dark surfaces answer 404 so an OFF flag exposes no new API surface. */
export function assertMoneySurfaceEnabled(enabled: boolean): void {
  if (!enabled) throw new ApiError(404, "Not found");
}

// ---------------------------------------------------------------- reports

export interface ReportExpenseRow {
  orgId: string;
  amountCents: number;
  category: string;
  vendor: string;
  paymentResponsibility: string;
  receiptStoragePath: string | null;
  incurredOn: Date;
  voidedAt: Date | null;
}

export interface ReportPaymentRow {
  orgId: string;
  /** Prisma Decimal in production; number/string in tests. */
  amount: { toString(): string } | number | string;
  method: string;
  status: string;
  paymentDate: Date;
}

const MAX_REPORT_ROWS = 10_000;
const MAX_RANGE_DAYS = 366 * 5;

function bucketize(
  rows: ReadonlyArray<{ key: string; cents: number }>,
): MoneyBucket[] {
  const map = new Map<string, MoneyBucket>();
  for (const row of rows) {
    const bucket = map.get(row.key) ?? { key: row.key, count: 0, totalCents: 0 };
    bucket.count += 1;
    bucket.totalCents += row.cents;
    map.set(row.key, bucket);
  }
  return [...map.values()].sort(
    (a, b) => b.totalCents - a.totalCents || a.key.localeCompare(b.key),
  );
}

const monthKey = (d: Date) => d.toISOString().slice(0, 7);

/** Decimal dollars -> integer cents, rejecting anything non-finite/huge. */
export function dollarsToCents(amount: ReportPaymentRow["amount"]): number {
  const value = Number(amount.toString());
  const cents = Math.round(value * 100);
  if (!Number.isFinite(value) || !Number.isSafeInteger(cents)) {
    throw new ApiError(422, "A payment amount cannot be represented in cents");
  }
  return cents;
}

/**
 * Pure aggregation over rows the caller already org-scoped. Rows from a
 * different org, voided expenses, and non-recorded payments are dropped
 * here too (defense in depth behind the query filter and forced RLS).
 */
export function buildMoneyReport(input: {
  orgId: string;
  from: string;
  to: string;
  expenses: ReportExpenseRow[];
  payments: ReportPaymentRow[];
}): MoneyReportDTO {
  const expenses = input.expenses.filter(
    (e) => e.orgId === input.orgId && e.voidedAt === null,
  );
  const payments = input.payments.filter(
    (p) => p.orgId === input.orgId && p.status === "recorded",
  );
  const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
  const paymentCents = payments.map((p) => dollarsToCents(p.amount));
  const withReceipt = expenses.filter((e) => e.receiptStoragePath).length;

  return {
    orgId: input.orgId,
    from: input.from,
    to: input.to,
    currency: "USD",
    expenses: {
      count: expenses.length,
      totalCents: sum(expenses.map((e) => e.amountCents)),
      contractorPaidCents: sum(
        expenses
          .filter((e) => e.paymentResponsibility !== "customer")
          .map((e) => e.amountCents),
      ),
      customerPaidCents: sum(
        expenses
          .filter((e) => e.paymentResponsibility === "customer")
          .map((e) => e.amountCents),
      ),
      withReceiptCount: withReceipt,
      withoutReceiptCount: expenses.length - withReceipt,
      byCategory: bucketize(
        expenses.map((e) => ({ key: e.category || "uncategorized", cents: e.amountCents })),
      ),
      byVendor: bucketize(
        expenses.map((e) => ({ key: e.vendor.trim() || "(no vendor)", cents: e.amountCents })),
      ),
      byMonth: bucketize(
        expenses.map((e) => ({ key: monthKey(e.incurredOn), cents: e.amountCents })),
      ).sort((a, b) => a.key.localeCompare(b.key)),
    },
    paymentsReceived: {
      count: payments.length,
      totalCents: sum(paymentCents),
      byMethod: bucketize(
        payments.map((p, i) => ({ key: p.method || "unknown", cents: paymentCents[i] })),
      ),
      byMonth: bucketize(
        payments.map((p, i) => ({ key: monthKey(p.paymentDate), cents: paymentCents[i] })),
      ).sort((a, b) => a.key.localeCompare(b.key)),
    },
    profitCents: null,
    profitStatus: "not_derivable_from_expenses_and_payments_alone",
  };
}

type MoneyDb = {
  jobExpense: { findMany(args: unknown): Promise<ReportExpenseRow[]> };
  payment: { findMany(args: unknown): Promise<ReportPaymentRow[]> };
};

export class MoneyReportsService {
  constructor(private readonly db: MoneyDb = prisma as unknown as MoneyDb) {}

  async getReport(orgId: string, from: Date, toInclusive: Date): Promise<MoneyReportDTO> {
    if (!orgId) throw new ApiError(401, "Organization context is required");
    const days = (toInclusive.getTime() - from.getTime()) / 86_400_000;
    if (!(days >= 0) || days > MAX_RANGE_DAYS) {
      throw new ApiError(400, "Report range must be from <= to and at most 5 years");
    }
    const toExclusive = new Date(toInclusive.getTime() + 86_400_000);
    // Org filter is explicit on every query (RLS is the second layer).
    // One extra row past the cap proves overflow; a too-large range
    // fails closed with 422 instead of returning silently wrong totals.
    const [expenses, payments] = await Promise.all([
      this.db.jobExpense.findMany({
        where: { orgId, voidedAt: null, incurredOn: { gte: from, lt: toExclusive } },
        select: {
          orgId: true, amountCents: true, category: true, vendor: true,
          paymentResponsibility: true, receiptStoragePath: true,
          incurredOn: true, voidedAt: true,
        },
        orderBy: { incurredOn: "asc" },
        take: MAX_REPORT_ROWS + 1,
      }),
      this.db.payment.findMany({
        where: { orgId, status: "recorded", paymentDate: { gte: from, lt: toExclusive } },
        select: { orgId: true, amount: true, method: true, status: true, paymentDate: true },
        orderBy: { paymentDate: "asc" },
        take: MAX_REPORT_ROWS + 1,
      }),
    ]);
    if (expenses.length > MAX_REPORT_ROWS || payments.length > MAX_REPORT_ROWS) {
      throw new ApiError(422, "Report range contains too many records; narrow the range");
    }
    return buildMoneyReport({
      orgId,
      from: from.toISOString().slice(0, 10),
      to: toInclusive.toISOString().slice(0, 10),
      expenses,
      payments,
    });
  }
}

// ------------------------------------------------------- receipt OCR intake

// Bounded quantifiers only: user-supplied OCR text must not drive
// backtracking regexes (CodeQL js/redos, Dec 30 2026).
const MONEY_RE = /(-?)\$?\s{0,3}(\d[\d,]{0,14}\.\d{2})\b/;

function parseMoneyCents(line: string): number | null {
  const match = MONEY_RE.exec(line);
  if (!match) return null;
  const cents = Math.round(Number(match[2].replace(/,/g, "")) * 100);
  if (!Number.isSafeInteger(cents)) return null;
  return match[1] === "-" ? -cents : cents;
}

function parseReceiptDate(text: string): string | null {
  const iso = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(text);
  const us = /\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/.exec(text);
  const parts = iso
    ? [Number(iso[1]), Number(iso[2]), Number(iso[3])]
    : us
      ? [Number(us[3]), Number(us[1]), Number(us[2])]
      : null;
  if (!parts) return null;
  const [y, m, d] = parts;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) {
    return null;
  }
  return date.toISOString().slice(0, 10);
}

/**
 * Deterministic parse of OCR text the caller already obtained (device OCR,
 * pasted text). No external OCR provider is called, nothing is stored,
 * and the result is a draft for human review — never an expense. A future
 * provider (Billy's choice: vendor, spend, key custody) plugs in ahead of
 * this parser; until then image-only intake fails closed in the controller.
 */
export function parseReceiptOcrText(ocrText: string): ReceiptIntakeDraftDTO {
  const lines = ocrText.slice(0, 20000).split(/\r?\n/).slice(0, 500).map((l) => l.trim().slice(0, 500)).filter(Boolean);
  const warnings: string[] = [];

  let totalCents: number | null = null;
  let taxCents: number | null = null;
  let subtotalCents: number | null = null;
  for (const line of lines) {
    const cents = parseMoneyCents(line);
    if (cents === null) continue;
    if (/\bsub\s{0,3}-?\s{0,3}total\b/i.test(line)) subtotalCents = cents;
    else if (/\b(tax|vat)\b/i.test(line)) taxCents = cents;
    // Last explicit total wins: receipts print it after line items.
    // Savings/discount/change footers ("Total savings 5.00") are not the
    // amount paid; never let them overwrite the payable total.
    else if (
      !/\b(savings?|discount|change|tendered|cash|card|points?)\b/i.test(line) &&
      /\b(grand\s{1,3}total|total\s{1,3}due|amount\s{1,3}due|balance\s{1,3}due|total)\b/i.test(line)
    ) {
      totalCents = cents;
    }
  }
  if (totalCents === null) warnings.push("No total line found; enter the amount manually.");
  if (totalCents !== null && totalCents <= 0) {
    warnings.push("Parsed total is not positive (refund/void?); verify before saving.");
  }
  if (
    totalCents !== null && subtotalCents !== null && taxCents !== null &&
    Math.abs(subtotalCents + taxCents - totalCents) > 1
  ) {
    warnings.push("Subtotal + tax does not equal the parsed total; verify all three.");
  }

  const incurredOn = parseReceiptDate(ocrText);
  if (!incurredOn) warnings.push("No receipt date found; enter the date manually.");

  const vendorLine = lines.find(
    (l) => !MONEY_RE.test(l) && !/\b(total|tax|subtotal|receipt|invoice)\b/i.test(l) &&
      parseReceiptDate(l) === null,
  );
  const vendor = vendorLine ? vendorLine.slice(0, 200) : null;
  if (!vendor) warnings.push("No vendor line found; enter the vendor manually.");

  return {
    requiresHumanReview: true,
    createsExpense: false,
    vendor,
    incurredOn,
    totalCents,
    taxCents,
    subtotalCents,
    confidence: {
      vendor: vendor ? "medium" : "none",
      incurredOn: incurredOn ? "high" : "none",
      totalCents: totalCents !== null && totalCents > 0 ? "high" : "none",
    },
    warnings,
  };
}

// ---------------------------------------------------------------- bank sync

/**
 * Future provider contract. No adapter is registered and none can be
 * enabled by configuration alone: choosing a provider (e.g. Plaid vs.
 * manual CSV import), its spend, and credential custody are Billy gates.
 * Until an adapter lands behind this interface, connect/sync fail closed.
 */
export interface BankSyncProvider {
  readonly name: string;
}

const registeredBankSyncProvider: BankSyncProvider | null = null;

export function getBankSyncStatus(env: Env = process.env): BankSyncStatusDTO {
  const enabled = isBankSyncEnabled(env);
  return {
    enabled,
    providerConfigured: false,
    provider: null,
    credentialsAccepted: false,
    moneyMovement: false,
    status: enabled ? "provider_not_configured" : "disabled",
  };
}

export function assertBankSyncProviderConfigured(): never {
  if (!registeredBankSyncProvider) {
    throw new ApiError(
      503,
      "Bank sync is not configured: no provider has been chosen, and bank credentials are not accepted",
    );
  }
  throw new ApiError(503, "Bank sync is not available");
}
