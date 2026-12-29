import { Request, Response } from "express";
import { z } from "zod";
import { ChangeOrdersService } from "../../modules/change-orders/service";
import { requireAuthContext, requireOrgId, requirePermissions } from "../requestContext";
import { finitePositive, finiteSigned, signedMoney } from "../moneySchemas";

const service = new ChangeOrdersService();

export const changeOrderCreateSchema = z.object({
  projectId: z.guid(),
  estimateId: z.guid().optional(),
  description: z.string().min(1),
  scheduleImpactDays: z.number().int().min(0).optional(),
  // Optional price at creation; a non-zero amount creates the change order
  // with a single 1 x amount line item so the total is priced immediately.
  // Negative is a credit change order (S102 D6), cent-exact, never coerced.
  amount: signedMoney.optional(),
}).strict();

export const changeOrderUpdateSchema = z.object({
  description: z.string().min(1).optional(),
  scheduleImpactDays: z.number().int().min(0).nullable().optional(),
}).strict();

export const changeOrderAddLineItemSchema = z
  .object({
    costItemId: z.guid().optional(),
    description: z.string().min(1).optional(),
    quantity: finitePositive,
    // Negative unitCost is a credit line; quantity stays positive.
    // Sub-cent precision allowed; totals round where formed.
    unitCost: finiteSigned.optional(),
  })
  .strict()
  .refine((v) => Boolean(v.costItemId) || (Boolean(v.description) && v.unitCost != null), {
    message: "Provide costItemId or both description and unitCost",
  });

export const changeOrdersController = {
  async listByProject(req: Request, res: Response) {
    requirePermissions(req, ["billing.read"]);
    res.json(await service.listByProject(req.params.projectId, requireOrgId(req)));
  },
  async getById(req: Request, res: Response) {
    requirePermissions(req, ["billing.read"]);
    res.json(await service.getById(req.params.id, requireOrgId(req)));
  },
  async create(req: Request, res: Response) {
    requirePermissions(req, ["billing.write"]);
    res.status(201).json(await service.create({ ...changeOrderCreateSchema.parse(req.body), orgId: requireOrgId(req) }));
  },
  async update(req: Request, res: Response) {
    requirePermissions(req, ["billing.write"]);
    res.json(await service.update(req.params.id, { ...changeOrderUpdateSchema.parse(req.body), orgId: requireOrgId(req) }));
  },
  async addLineItem(req: Request, res: Response) {
    requirePermissions(req, ["billing.write"]);
    const body = changeOrderAddLineItemSchema.parse(req.body);
    res.status(201).json(await service.addLineItem({ ...body, changeOrderId: req.params.id, orgId: requireOrgId(req) }));
  },
  async removeLineItem(req: Request, res: Response) {
    requirePermissions(req, ["billing.write"]);
    await service.removeLineItem(req.params.id, req.params.lineItemId, requireOrgId(req));
    res.status(204).send();
  },
  async remove(req: Request, res: Response) {
    requirePermissions(req, ["billing.write"]);
    await service.delete(req.params.id, requireOrgId(req));
    res.status(204).send();
  },
  async approve(req: Request, res: Response) {
    requirePermissions(req, ["billing.write"]);
    res.json(await service.approve(req.params.id, requireOrgId(req), requireAuthContext(req).userId));
  },
  async reject(req: Request, res: Response) {
    requirePermissions(req, ["billing.write"]);
    res.json(await service.reject(req.params.id, requireOrgId(req), requireAuthContext(req).userId));
  },
};
