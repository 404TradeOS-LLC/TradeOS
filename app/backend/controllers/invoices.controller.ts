import { Request, Response } from "express";
import { z } from "zod";
import { basePrisma } from "../../db/client";
import { runWithDatabaseSession } from "../../db/requestSession";
import { InvoicesService } from "../../modules/invoices/service";
import { sanitizeDownloadFilename } from "../../modules/documents/format";
import { requireAuthContext, requireOrgId, requirePermissions } from "../requestContext";
import { commaSeparatedEnum, strictOptionalBoolean } from "../queryParams";
import { finitePositive, nonnegativeMoney } from "../moneySchemas";
import { invoiceStatuses } from "../../domain";

const service = new InvoicesService();

/**
 * FLOW-1 (Jan 1 audit): invoice writes must commit BEFORE the HTTP
 * response, never inside the generic response-bound database session
 * (which commits on response finish and drops commit errors once
 * headers are sent — a send could ack success, then roll back).
 * Same pattern as recoverable create: these routes mount before
 * databaseSession (see invoices.routes.ts) and each write runs in its
 * own tenant-scoped session whose commit precedes res.json. A commit
 * failure now surfaces as an error response the caller can retry.
 */
function commitBeforeResponse<T>(req: Request, operation: () => Promise<T>): Promise<T> {
  const auth = requireAuthContext(req);
  return runWithDatabaseSession(basePrisma, auth, operation);
}

export const invoiceListQueueQuerySchema = z.object({
  status: commaSeparatedEnum(z.enum(invoiceStatuses)),
  sent: strictOptionalBoolean,
  overdue: strictOptionalBoolean,
  partiallyPaid: strictOptionalBoolean,
  unpaid: strictOptionalBoolean,
  updatedAfter: z.string().datetime().optional(),
  updatedBefore: z.string().datetime().optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
  cursor: z.string().optional(),
}).strict();

// Audit lane 06 F8: the web progress scaler sends a cent-rounded
// lineTotal with the rounding residual on the largest line, but this
// schema had no lineTotal field, so Zod stripped it and the persisted
// lines could mis-foot the invoice amount by cents. Accept it now,
// cent-exact, and verify it against quantity x unitPrice below: the
// only legitimate deviation is rounding (each line <= half a cent,
// plus the residual the largest line absorbs, <= half a cent per
// line), so an arbitrary caller-supplied total is still refused.
export const invoiceLineItemSchema = z.object({
  description: z.string().min(1),
  quantity: finitePositive,
  unitOfMeasure: z.string().min(1),
  unitPrice: nonnegativeMoney,
  lineTotal: nonnegativeMoney.optional(),
}).strict();

const lineItemsSchema = z.array(invoiceLineItemSchema).superRefine((lines, ctx) => {
  // Per-line cent rounding deviates <= half a cent; the progress
  // scaler may distribute the footing residual across several lines
  // (<= half a cent per line). The aggregate supplied total must
  // still match the aggregate product within rounding, so the
  // per-line allowance cannot compound across many lines.
  const deviations = lines.map((line) =>
    line.lineTotal === undefined ? null : line.lineTotal - line.quantity * line.unitPrice,
  );
  deviations.forEach((deviation, index) => {
    if (deviation === null) return;
    const roundingBound = 0.005 + 0.005 * lines.length;
    if (Math.abs(deviation) > roundingBound + 1e-9) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [index, "lineTotal"],
        message: "lineTotal must equal quantity x unitPrice within rounding",
      });
    }
  });
  const supplied = deviations.filter((deviation) => deviation !== null);
  if (supplied.length > 0) {
    const aggregateDeviation = supplied.reduce((sum, deviation) => sum + deviation, 0);
    const aggregateBound = 0.005 * supplied.length + 0.005 * lines.length;
    if (Math.abs(aggregateDeviation) > aggregateBound + 1e-9) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["lineTotal"],
        message: "line totals must equal quantity x unitPrice within rounding in aggregate",
      });
    }
  }
});

// Cumulative billing-cap override: only the reason crosses the wire. Who
// is the authenticated actor and the overage is server-derived, so a
// caller cannot authorize a smaller overage than the one recorded.
const billingCapOverrideSchema = z.object({
  reason: z.string().trim().min(8).max(500),
}).strict();

const estimatorOverrideSchema = z.union([
  z.object({ suppressed: z.literal(true) }).strict(),
  z.object({
    name: z.string().trim().min(1).max(200),
    mobile: z.string().trim().max(50).nullable().optional(),
    email: z.string().trim().max(320).nullable().optional(),
  }).strict(),
]).nullable().optional();

export const invoiceCreateSchema = z.object({
  projectId: z.guid(),
  estimateId: z.guid().optional(),
  proposalId: z.guid().optional(),
  type: z.enum(["full", "progress"]).optional(),
  percentComplete: z.number().finite().min(0).max(100).optional(),
  dueDate: z.string().optional(),
  notes: z.string().max(2000).optional(),
  lineItems: lineItemsSchema.optional(),
  billingCapOverride: billingCapOverrideSchema.optional(),
  estimatorOverride: estimatorOverrideSchema,
}).strict();

export const invoiceUpdateSchema = z.object({
  lineItems: lineItemsSchema.pipe(z.array(invoiceLineItemSchema).min(1)).optional(),
  dueDate: z.string().nullable().optional(),
  notes: z.string().max(2000).nullable().optional(),
  billingCapOverride: billingCapOverrideSchema.optional(),
  estimatorOverride: estimatorOverrideSchema,
}).strict();

export const invoicesController = {
  async listByProject(req: Request, res: Response) {
    requirePermissions(req, ["billing.read"]);
    res.json(await service.listByProject(req.params.projectId, requireOrgId(req)));
  },
  async listOrganizationQueue(req: Request, res: Response) {
    requirePermissions(req, ["billing.read"]);
    const query = invoiceListQueueQuerySchema.parse(req.query);
    res.json(
      await service.listOrganizationQueue({
        orgId: requireOrgId(req),
        statuses: query.status,
        sent: query.sent,
        overdue: query.overdue,
        partiallyPaid: query.partiallyPaid,
        unpaid: query.unpaid,
        updatedAfter: query.updatedAfter,
        updatedBefore: query.updatedBefore,
        limit: query.limit,
        cursor: query.cursor,
      })
    );
  },
  async getById(req: Request, res: Response) {
    requirePermissions(req, ["billing.read"]);
    res.json(await service.getById(req.params.id, requireOrgId(req)));
  },
  async create(req: Request, res: Response) {
    const auth = requireAuthContext(req);
    const input = { ...invoiceCreateSchema.parse(req.body), orgId: requireOrgId(req), actorUserId: auth.userId, actorRole: auth.role };
    res.status(201).json(await commitBeforeResponse(req, () => service.create(input)));
  },
  async createRecoverable(req: Request, res: Response) {
    const auth = requireAuthContext(req);
    const input = { ...invoiceCreateSchema.parse(req.body), orgId: requireOrgId(req), actorUserId: auth.userId, actorRole: auth.role };
    const key = z.guid().parse(req.headers["idempotency-key"]).toLowerCase();
    const create = () => runWithDatabaseSession(basePrisma, auth, () => service.createWithIdempotency(input, key));
    const { invoice, replayed } = await create().catch((error: unknown) => {
      // A fresh tenant-scoped snapshot can see the concurrent winner.
      if (error && typeof error === "object" && "code" in error && (error.code === "P2002" || error.code === "P2034")) {
        return create();
      }
      throw error;
    });
    res.setHeader("Idempotency-Replayed", String(replayed));
    res.status(replayed ? 200 : 201).json(invoice);
  },
  async update(req: Request, res: Response) {
    const auth = requireAuthContext(req);
    const body = invoiceUpdateSchema.parse(req.body);
    res.json(
      await commitBeforeResponse(req, () =>
        service.update({ id: req.params.id, orgId: requireOrgId(req), actorUserId: auth.userId, actorRole: auth.role, ...body })
      )
    );
  },
  async getPdf(req: Request, res: Response) {
    requirePermissions(req, ["billing.read"]);
    const doc = await service.getPdf(req.params.id, requireOrgId(req));
    res.setHeader("Content-Type", doc.contentType);
    res.setHeader("Content-Disposition", `attachment; filename="${sanitizeDownloadFilename(doc.filename)}"`);
    res.send(doc.buffer);
  },
  async send(req: Request, res: Response) {
    const auth = requireAuthContext(req);
    res.json(await commitBeforeResponse(req, () => service.send(req.params.id, requireOrgId(req), auth.userId, auth.role)));
  },
  async markPaid(req: Request, res: Response) {
    const auth = requireAuthContext(req);
    res.json(await commitBeforeResponse(req, () => service.markPaid(req.params.id, requireOrgId(req), auth.userId, auth.role)));
  },
  async recordPaymentFailure(req: Request, res: Response) {
    const auth = requirePermissions(req, ["billing.write"]);
    const body = z.object({ reason: z.string().min(1).max(500) }).strict().parse(req.body);
    await commitBeforeResponse(req, () =>
      service.recordPaymentFailure(req.params.id, requireOrgId(req), body.reason, auth.userId, auth.role)
    );
    res.status(204).send();
  },
  async void(req: Request, res: Response) {
    const auth = requireAuthContext(req);
    res.json(await commitBeforeResponse(req, () => service.void(req.params.id, requireOrgId(req), auth.userId, auth.role)));
  },
};
