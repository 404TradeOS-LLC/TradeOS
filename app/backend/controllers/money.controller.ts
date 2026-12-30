import { Request, Response } from "express";
import { z } from "zod";
import { requireExactRoles, requireOrgId, requirePermissions } from "../requestContext";
import { ApiError } from "../middleware/errorHandler";
import {
  MoneyReportsService,
  assertBankSyncProviderConfigured,
  assertMoneySurfaceEnabled,
  getBankSyncStatus,
  isBankSyncEnabled,
  isMoneyReportsEnabled,
  isReceiptOcrIntakeEnabled,
  parseReceiptOcrText,
} from "../../modules/money/service";
import {
  MAX_CSV_CHARS,
  isMoneyCsvImportEnabled,
  parseMoneyCsv,
} from "../../modules/money/csvImport";
import { commitMoneyCsv, isMoneyCsvCommitEnabled } from "../../modules/money/csvCommit";
import { JobExpensesService } from "../../modules/expenses/service";
import {
  expenseCategories,
  expensePaymentResponsibilities,
} from "../../modules/expenses/types";

const service = new MoneyReportsService();
const expensesService = new JobExpensesService();

const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const [y, m, d] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(y, m - 1, d));
  return parsed.getUTCFullYear() === y && parsed.getUTCMonth() === m - 1 &&
    parsed.getUTCDate() === d;
}, { message: "must be a real YYYY-MM-DD calendar date" });

export const moneyReportQuerySchema = z.object({
  from: dateOnly.optional(),
  to: dateOnly.optional(),
}).strict();

// Text the caller already OCR'd (device/paste). Image upload without a
// chosen OCR provider fails closed below; no provider is called here.
export const receiptOcrIntakeSchema = z.object({
  ocrText: z.string().min(1).max(20_000).optional(),
}).strict();

// CSV text the caller exported themselves. Preview only: no record is
// written and no provider or bank credential is involved.
export const moneyCsvImportSchema = z.object({
  csvText: z.string().min(1).max(MAX_CSV_CHARS),
}).strict();

// Commit reviewed expense rows to ONE caller-chosen job. Own flag
// (MONEY_CSV_COMMIT_ENABLED), production-fenced; income rows are skipped,
// never recorded as payments. See app/modules/money/csvCommit.ts.
export const moneyCsvCommitSchema = z.object({
  csvText: z.string().min(1).max(MAX_CSV_CHARS),
  jobId: z.guid(),
  category: z.enum(expenseCategories).optional(),
  paymentResponsibility: z.enum(expensePaymentResponsibilities).optional(),
}).strict();

// Bank credentials must never reach this scaffold: any field is rejected.
export const bankSyncActionSchema = z.object({}).strict();

const toUtcDate = (value: string) => {
  const [y, m, d] = value.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};

export const moneyController = {
  async getReport(req: Request, res: Response) {
    assertMoneySurfaceEnabled(isMoneyReportsEnabled());
    requirePermissions(req, ["billing.read"]);
    const query = moneyReportQuerySchema.parse(req.query);
    const today = new Date();
    const to = query.to
      ? toUtcDate(query.to)
      : new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
    const from = query.from
      ? toUtcDate(query.from)
      : new Date(to.getTime() - 89 * 86_400_000);
    res.json(await service.getReport(requireOrgId(req), from, to));
  },

  async receiptOcrIntake(req: Request, res: Response) {
    assertMoneySurfaceEnabled(isReceiptOcrIntakeEnabled());
    requirePermissions(req, ["billing.write"]);
    const body = receiptOcrIntakeSchema.parse(req.body ?? {});
    if (!body.ocrText?.trim()) {
      throw new ApiError(
        503,
        "Receipt OCR provider is not configured: submit OCR text for a review draft, or choose a provider first",
      );
    }
    res.json(parseReceiptOcrText(body.ocrText));
  },

  async csvImportPreview(req: Request, res: Response) {
    assertMoneySurfaceEnabled(isMoneyCsvImportEnabled());
    requirePermissions(req, ["billing.write"]);
    const body = moneyCsvImportSchema.parse(req.body ?? {});
    res.json(parseMoneyCsv(body.csvText));
  },

  async csvImportCommit(req: Request, res: Response) {
    assertMoneySurfaceEnabled(isMoneyCsvCommitEnabled());
    // Recording expenses: same exact-role gate as expense creation
    // (legacy viewer read-only; estimator denied, matching jobs-RLS).
    const auth = requireExactRoles(req, ["owner", "admin", "dispatcher", "technician"]);
    const body = moneyCsvCommitSchema.parse(req.body ?? {});
    res.json(await commitMoneyCsv(
      {
        orgId: requireOrgId(req),
        jobId: body.jobId,
        actorUserId: auth.userId,
        csvText: body.csvText,
        category: body.category,
        paymentResponsibility: body.paymentResponsibility,
      },
      { createExpense: (input) => expensesService.create(input) },
    ));
  },

  async bankSyncStatus(req: Request, res: Response) {
    assertMoneySurfaceEnabled(isBankSyncEnabled());
    requirePermissions(req, ["billing.read"]);
    res.json(getBankSyncStatus());
  },

  async bankSyncConnect(req: Request, res: Response) {
    assertMoneySurfaceEnabled(isBankSyncEnabled());
    requirePermissions(req, ["billing.write"]);
    bankSyncActionSchema.parse(req.body ?? {});
    assertBankSyncProviderConfigured();
    res.status(503).json({ error: "Bank sync is not available" });
  },

  async bankSyncRun(req: Request, res: Response) {
    assertMoneySurfaceEnabled(isBankSyncEnabled());
    requirePermissions(req, ["billing.write"]);
    bankSyncActionSchema.parse(req.body ?? {});
    assertBankSyncProviderConfigured();
    res.status(503).json({ error: "Bank sync is not available" });
  },
};
