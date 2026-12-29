import { Request, Response } from "express";
import { z } from "zod";
import { PaymentTermsService } from "../../modules/payment-terms/service";
import { requireAuthContext, requireOrgId, requirePermissions } from "../requestContext";

const service = new PaymentTermsService();

export const paymentTermsRowSchema = z
  .object({
    kind: z.enum(["deposit", "milestone", "final"]).optional(),
    label: z.string().trim().min(1).max(120),
    basis: z.enum(["percent", "fixed", "remainder"]),
    percentBp: z.number().int().min(1).max(10000).nullable().optional(),
    fixedCents: z.number().int().positive().nullable().optional(),
    dueTrigger: z
      .enum(["on_acceptance", "on_job_start", "on_completion", "fixed_date", "manual"])
      .optional(),
    dueDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable()
      .optional(),
    notes: z.string().trim().max(500).nullable().optional(),
  })
  .strict();

export const paymentTermsSchema = z
  .object({
    rows: z.array(paymentTermsRowSchema).min(1).max(12),
    paymentTermsNote: z.string().trim().max(2000).nullable().optional(),
  })
  .strict();

const waiveSchema = z.object({ reason: z.string().trim().min(3).max(500) }).strict();

const splitSchema = z
  .object({
    firstAmountCents: z.number().int().positive(),
    firstLabel: z.string().trim().min(1).max(120).optional(),
    secondLabel: z.string().trim().min(1).max(120).optional(),
  })
  .strict();

export const paymentTermsController = {
  async getTerms(req: Request, res: Response) {
    requirePermissions(req, ["billing.read"]);
    res.json(await service.getTerms(req.params.id, requireOrgId(req)));
  },
  async putTerms(req: Request, res: Response) {
    requirePermissions(req, ["documents.manage"]);
    const input = paymentTermsSchema.parse(req.body);
    res.json(await service.putTerms(req.params.id, input, requireOrgId(req)));
  },
  async deleteTerms(req: Request, res: Response) {
    requirePermissions(req, ["documents.manage"]);
    await service.deleteTerms(req.params.id, requireOrgId(req));
    res.status(204).send();
  },
  async getProjectBillingPlan(req: Request, res: Response) {
    requirePermissions(req, ["billing.read"]);
    res.json(await service.getBillingPlanForProject(req.params.id, requireOrgId(req)));
  },
  async getProjectBillingPlans(req: Request, res: Response) {
    requirePermissions(req, ["billing.read"]);
    res.json(await service.listBillingPlansForProject(req.params.id, requireOrgId(req)));
  },
  async listDueMilestones(req: Request, res: Response) {
    requirePermissions(req, ["billing.read"]);
    const limit = Number(req.query.limit ?? 50);
    res.json(await service.listDueMilestones(requireOrgId(req), Number.isFinite(limit) ? limit : 50));
  },
  async billMilestone(req: Request, res: Response) {
    requirePermissions(req, ["billing.write"]);
    const auth = requireAuthContext(req);
    const result = await service.billMilestone(req.params.milestoneId, requireOrgId(req), {
      userId: auth.userId,
      role: auth.role,
    });
    res.status(result.replayed ? 200 : 201).json(result);
  },
  async markMilestoneDue(req: Request, res: Response) {
    requirePermissions(req, ["billing.write"]);
    res.json(
      await service.markMilestoneDue(
        req.params.milestoneId,
        requireOrgId(req),
        requireAuthContext(req).userId,
      ),
    );
  },
  async waiveMilestone(req: Request, res: Response) {
    requirePermissions(req, ["billing.write"]);
    const { reason } = waiveSchema.parse(req.body);
    res.json(
      await service.waiveMilestone(
        req.params.milestoneId,
        requireOrgId(req),
        reason,
        requireAuthContext(req).userId,
      ),
    );
  },
  async splitMilestone(req: Request, res: Response) {
    requirePermissions(req, ["billing.write"]);
    const input = splitSchema.parse(req.body);
    res.status(201).json(
      await service.splitMilestone(req.params.milestoneId, requireOrgId(req), input, requireAuthContext(req).userId),
    );
  },
  async getOrgDefaults(req: Request, res: Response) {
    requirePermissions(req, ["billing.read"]);
    res.json(await service.getOrgDefaults(requireOrgId(req)));
  },
  async putOrgDefaults(req: Request, res: Response) {
    requirePermissions(req, ["documents.manage"]);
    const input = paymentTermsSchema.parse(req.body);
    res.json(
      await service.putOrgDefaults(requireOrgId(req), {
        rows: input.rows,
        paymentTermsNote: input.paymentTermsNote ?? null,
      }),
    );
  },
  async deleteOrgDefaults(req: Request, res: Response) {
    requirePermissions(req, ["documents.manage"]);
    await service.deleteOrgDefaults(requireOrgId(req));
    res.status(204).send();
  },
};
