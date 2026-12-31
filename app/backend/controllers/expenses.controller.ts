import { Request, Response } from "express";
import { z } from "zod";
import { requireExactRoles, requireOrgId, requirePermissions } from "../requestContext";
import { JobExpensesService } from "../../modules/expenses/service";
import { expenseCategories, expensePaymentResponsibilities } from "../../modules/expenses/types";

const service = new JobExpensesService();

// Local YYYY-MM-DD calendar date is stored at UTC midnight, not device-local.
const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "incurredOn must be a YYYY-MM-DD date").refine(
  (value) => {
    const [year, month, day] = value.split("-").map(Number);
    const parsed = new Date(Date.UTC(year, month - 1, day));
    return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day;
  },
  { message: "incurredOn must be a real calendar date" },
);

const amount = z.number().int().positive().max(2147483647);
const payer = z.enum(expensePaymentResponsibilities);
const category = z.enum(expenseCategories);
export const createExpenseSchema = z.object({
  amountCents: amount,
  currency: z.literal("USD").optional(),
  description: z.string().trim().max(2000).optional(),
  idempotencyKey: z.guid().optional(),
  category,
  paymentResponsibility: payer.optional(),
  vendor: z.string().trim().max(200).optional(),
  receiptNote: z.string().trim().max(2000).optional(),
  incurredOn: dateOnly,
  quantity: z.number().positive().max(1_000_000).nullable().optional(),
  unitRateCents: z.number().int().min(0).max(2147483647).nullable().optional(),
  unit: z.string().trim().max(32).optional(),
  changeOrderId: z.guid().nullable().optional(),
}).strict();
export const updateExpenseSchema = z.object({
  amountCents: amount.optional(),
  description: z.string().trim().max(2000).optional(),
  category: category.optional(),
  paymentResponsibility: payer.optional(),
  vendor: z.string().trim().max(200).optional(),
  receiptNote: z.string().trim().max(2000).optional(),
  incurredOn: dateOnly.optional(),
  quantity: z.number().positive().max(1_000_000).nullable().optional(),
  unitRateCents: z.number().int().min(0).max(2147483647).nullable().optional(),
  unit: z.string().trim().max(32).optional(),
  changeOrderId: z.guid().nullable().optional(),
}).strict();

export const expenseReceiptSchema = z.object({
  receiptStoragePath: z.string().min(1).max(500),
  receiptFileName: z.string().trim().min(1).max(200),
  receiptContentType: z.enum(["image/png", "image/jpeg", "application/pdf"]),
  receiptSizeBytes: z.number().int().min(1).max(4 * 1024 * 1024),
}).strict();

function toIncurredDate(value: string): Date {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

export const expensesController = {
  async list(req: Request, res: Response) {
    requirePermissions(req, ["billing.read"]);
    res.json(await service.list(req.params.jobId, requireOrgId(req)));
  },
  async getById(req: Request, res: Response) {
    requirePermissions(req, ["billing.read"]);
    res.json(await service.getById(req.params.expenseId, requireOrgId(req), req.params.jobId));
  },
  // Project Expenses-tab batch read (GET /api/v1/projects/:id/job-expenses):
  // one response for every job on the project instead of 2 requests per job.
  // Same authenticated org scope as the per-job reads; no new permission.
  async listByProject(req: Request, res: Response) {
    res.json(await service.listByProject(req.params.id, requireOrgId(req)));
  },
  async getSummary(req: Request, res: Response) {
    requirePermissions(req, ["billing.read"]);
    res.json(await service.getJobCostSummary(req.params.jobId, requireOrgId(req)));
  },
  async getAuditEvents(req: Request, res: Response) {
    requirePermissions(req, ["billing.read"]);
    res.json(await service.listAuditEvents(req.params.expenseId, requireOrgId(req), req.params.jobId));
  },
  async create(req: Request, res: Response) {
    // Expense writes: field/office roles only. Legacy viewer is read-only;
    // legacy estimator is denied here matching jobs-RLS visibility (estimator
    // cannot see unassigned jobs, so DB expense writes fail closed).
    // (exact-role gate: normalization to technician must not escalate it).
    const auth = requireExactRoles(req, ["owner", "admin", "dispatcher", "technician"]);
    const body = createExpenseSchema.parse(req.body);
    res.status(201).json(await service.create({
      orgId: requireOrgId(req), jobId: req.params.jobId, actorUserId: auth.userId,
      amountCents: body.amountCents, currency: body.currency,
      description: body.description, idempotencyKey: body.idempotencyKey,
      category: body.category, paymentResponsibility: body.paymentResponsibility,
      vendor: body.vendor, receiptNote: body.receiptNote,
      incurredOn: toIncurredDate(body.incurredOn),
      quantity: body.quantity, unitRateCents: body.unitRateCents,
      unit: body.unit, changeOrderId: body.changeOrderId,
    }));
  },
  async update(req: Request, res: Response) {
    const auth = requireExactRoles(req, ["owner", "admin", "dispatcher", "technician"]);
    const body = updateExpenseSchema.parse(req.body);
    res.json(await service.update({
      id: req.params.expenseId, orgId: requireOrgId(req), jobId: req.params.jobId,
      actorUserId: auth.userId, amountCents: body.amountCents,
      description: body.description, category: body.category,
      paymentResponsibility: body.paymentResponsibility, vendor: body.vendor,
      receiptNote: body.receiptNote,
      incurredOn: body.incurredOn ? toIncurredDate(body.incurredOn) : undefined,
      quantity: body.quantity, unitRateCents: body.unitRateCents,
      unit: body.unit, changeOrderId: body.changeOrderId,
    }));
  },
  async attachReceipt(req: Request, res: Response) {
    const auth = requireExactRoles(req, ["owner", "admin", "dispatcher", "technician"]);
    const body = expenseReceiptSchema.parse(req.body);
    res.json(await service.attachReceipt({
      id: req.params.expenseId, jobId: req.params.jobId, orgId: requireOrgId(req),
      actorUserId: auth.userId, ...body,
    }));
  },
  async remove(req: Request, res: Response) {
    // Voiding an expense is a money action: owner/admin only. Dispatcher is
    // scheduler-only; technician/viewer cannot void.
    const auth = requireExactRoles(req, ["owner", "admin"]);
    const body = z.object({ reason: z.string().trim().max(500).optional() }).strict().parse(req.body ?? {});
    await service.remove(req.params.expenseId, requireOrgId(req), req.params.jobId, auth.userId, body.reason);
    res.status(204).send();
  },
};
