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
const MONEY_RE_G = /(-?)\$?\s{0,3}(\d[\d,]{0,14}\.\d{2})\b/g;

/**
 * OCR commonly reads 0 as O and 1 as l/I inside amounts ("42.8O",
 * "$l2.00"). Normalize only digit-adjacent confusions so vendor text is
 * untouched; the draft still requires human review.
 */
function normalizeOcrMoney(line: string): string {
  return line
    .replace(/(\d)[Oo](?=[\d.,\s]|$)/g, "$10")
    .replace(/(^|[\s$])[lI](?=\d)/g, "$11")
    .replace(/(\d),(?=\d{2}\b)/g, "$1.");
}

function moneyMatches(line: string): number[] {
  const out: number[] = [];
  const normalized = normalizeOcrMoney(line);
  for (const match of normalized.matchAll(MONEY_RE_G)) {
    // A rate is not money: "Sales Tax $2.80 (7.00%)" taxes 2.80, not 7.00.
    let after = (match.index ?? 0) + match[0].length;
    while (normalized[after] === " ") after++;
    if (normalized[after] === "%") continue;
    const cents = Math.round(Number(match[2].replace(/,/g, "")) * 100);
    if (Number.isSafeInteger(cents)) out.push(match[1] === "-" ? -cents : cents);
  }
  return out;
}

/** Last amount on the line: "Sales Tax 7.00% 2.80" means tax is 2.80. */
function parseMoneyCents(line: string): number | null {
  const all = moneyMatches(line);
  return all.length ? all[all.length - 1] : null;
}

const RECEIPT_MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

function validReceiptDate(y: number, m: number, d: number): string | null {
  if (y < 1990 || y > 2100) return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) {
    return null;
  }
  return date.toISOString().slice(0, 10);
}

function parseReceiptDate(text: string): string | null {
  // Collect every candidate and take the first VALID one by position:
  // an order number like 12-34-56 must not shadow the real receipt date.
  const candidates: Array<{ index: number; value: string | null }> = [];
  for (const m of text.matchAll(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/g)) {
    candidates.push({ index: m.index, value: validReceiptDate(Number(m[1]), Number(m[2]), Number(m[3])) });
  }
  for (const m of text.matchAll(/\b(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})\b/g)) {
    const year = Number(m[3]) < 100 ? 2000 + Number(m[3]) : Number(m[3]);
    candidates.push({ index: m.index, value: validReceiptDate(year, Number(m[1]), Number(m[2])) });
  }
  for (const m of text.matchAll(/\b([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})\b/g)) {
    const month = RECEIPT_MONTHS[m[1].slice(0, 3).toLowerCase()];
    if (month) candidates.push({ index: m.index, value: validReceiptDate(Number(m[3]), month, Number(m[2])) });
  }
  for (const m of text.matchAll(/\b(\d{1,2})\s+([A-Za-z]{3,9})\.?\s+(\d{4})\b/g)) {
    const month = RECEIPT_MONTHS[m[2].slice(0, 3).toLowerCase()];
    if (month) candidates.push({ index: m.index, value: validReceiptDate(Number(m[3]), month, Number(m[1])) });
  }
  candidates.sort((a, b) => a.index - b.index);
  return candidates.find((c) => c.value !== null)?.value ?? null;
}

const PAYMENT_METHODS: Array<[RegExp, string]> = [
  [/\bvisa\b/i, "visa"],
  [/\bmastercard\b/i, "mastercard"],
  [/\bamex|american express\b/i, "amex"],
  [/\bdiscover\b/i, "discover"],
  [/\bdebit\b/i, "debit"],
  [/\bcash\b/i, "cash"],
  [/\bcheck\b/i, "check"],
];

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
  let largestCandidate: number | null = null;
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
      /\b(grand\s{1,3}total|total\s{1,3}due|amount\s{1,3}due|balance\s{1,3}due|amount\s{1,3}paid|total\s{1,3}usd|total)\b/i.test(line)
    ) {
      totalCents = cents;
    } else if (
      cents > 0 &&
      !/\b(savings?|discount|change|tendered|cash|card|points?|subtotal|tax|vat)\b/i.test(line)
    ) {
      // Fallback candidate only (medium confidence, warned) when no
      // explicit total line exists.
      if (largestCandidate === null || cents > largestCandidate) largestCandidate = cents;
    }
  }
  let totalConfidence: ReceiptIntakeDraftDTO["confidence"]["totalCents"] =
    totalCents !== null && totalCents > 0 ? "high" : "none";
  if (totalCents === null && largestCandidate !== null) {
    totalCents = largestCandidate;
    totalConfidence = "medium";
    warnings.push("No total line found; using the largest amount as a guess — verify it.");
  }
  if (totalCents === null) warnings.push("No total line found; enter the amount manually.");
  if (totalCents !== null && totalCents <= 0) {
    warnings.push("Parsed total is not positive (refund/void?); verify before saving.");
  }
  // Derive the missing third figure only when the other two are explicit.
  if (subtotalCents === null && totalCents !== null && totalCents > 0 && taxCents !== null && taxCents >= 0 && taxCents < totalCents) {
    subtotalCents = totalCents - taxCents;
    warnings.push("Subtotal derived as total minus tax; verify it.");
  } else if (taxCents === null && totalCents !== null && subtotalCents !== null && totalCents > subtotalCents) {
    taxCents = totalCents - subtotalCents;
    warnings.push("Tax derived as total minus subtotal; verify it.");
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
    (l) => !MONEY_RE.test(normalizeOcrMoney(l)) &&
      !/\b(total|tax|subtotal|receipt|invoice|thank|welcome)\b/i.test(l) &&
      !/^store\s*#/i.test(l) && !/^(tel|phone)\s*[:#]/i.test(l) &&
      !/^(www\.|https?:)/i.test(l) &&
      !/^\d{1,6}\s+\w+\s+(st|street|ave|avenue|rd|road|blvd|dr|drive|ln|lane)\b/i.test(l) &&
      !/\b\d{3}[-.]\d{3}[-.]\d{4}\b/.test(l) &&
      parseReceiptDate(l) === null,
  );
  const vendor = vendorLine
    ? vendorLine.replace(/\s+#\d{1,8}\s*$/, "").trim().slice(0, 200) || null
    : null;
  if (!vendor) warnings.push("No vendor line found; enter the vendor manually.");

  const tenderText = lines.filter((l) => !/\baccept/i.test(l)).join("\n");
  const paymentMethod = PAYMENT_METHODS
    .map(([pattern, name]) => ({ name, index: tenderText.search(pattern) }))
    .filter((m) => m.index >= 0)
    .sort((a, b) => a.index - b.index)[0]?.name ?? null;
  const last4 = /(?:\*{2,}|x{2,}|ending\s{1,3}in)\s{0,3}(\d{4})\b/i.exec(ocrText)?.[1] ?? null;

  return {
    requiresHumanReview: true,
    createsExpense: false,
    vendor,
    incurredOn,
    totalCents,
    taxCents,
    subtotalCents,
    paymentMethod,
    cardLast4: last4,
    confidence: {
      vendor: vendor ? "medium" : "none",
      incurredOn: incurredOn ? "high" : "none",
      totalCents: totalConfidence,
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
