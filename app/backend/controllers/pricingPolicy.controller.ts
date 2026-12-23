import { Request, Response } from "express";
import { z } from "zod";
import { PricingPolicyService } from "../../modules/pricing-policy/service";
import { requireAuthContext, requireOrgId, requirePermissions } from "../requestContext";

const service = new PricingPolicyService();

const percent = z.coerce.number().finite().min(0).max(999.99);
const createSchema = z
  .object({
    mode: z.enum(["markup", "targetMargin"]),
    markupPct: percent.optional(),
    targetMarginPct: z.coerce.number().finite().min(0).lt(100).optional(),
    overheadPct: percent.optional(),
    effectiveFrom: z.string().datetime({ offset: true }).optional(),
    activate: z.boolean().optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.mode === "markup" && value.markupPct === undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["markupPct"], message: "markupPct is required for markup mode" });
    }
    if (value.mode === "markup" && value.targetMarginPct !== undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["targetMarginPct"], message: "targetMarginPct must be omitted for markup mode" });
    }
    if (value.mode === "targetMargin" && value.targetMarginPct === undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["targetMarginPct"], message: "targetMarginPct is required for target-margin mode" });
    }
    if (value.mode === "targetMargin" && value.markupPct !== undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["markupPct"], message: "markupPct must be omitted for target-margin mode" });
    }
  });

const rollbackSchema = z
  .object({ effectiveFrom: z.string().datetime({ offset: true }).optional() })
  .strict();

function actor(req: Request) {
  const auth = requireAuthContext(req);
  return { userId: auth.userId, orgId: requireOrgId(req), role: auth.role };
}

export const pricingPolicyController = {
  /** Governing suggestion (policy > legacy fallback > none). */
  async getSuggestion(req: Request, res: Response) {
    res.json(await service.getSuggestion(actor(req)));
  },
  async listVersions(req: Request, res: Response) {
    res.json({ versions: await service.listVersions(actor(req)) });
  },
  async listAudit(req: Request, res: Response) {
    res.json({ audit: await service.listAudit(actor(req)) });
  },
  async create(req: Request, res: Response) {
    const policy = await service.createPolicy(actor(req), createSchema.parse(req.body));
    res.status(201).json(policy);
  },
  async activate(req: Request, res: Response) {
    res.json(await service.activatePolicy(actor(req), req.params.id));
  },
  async rollback(req: Request, res: Response) {
    const input = rollbackSchema.parse(req.body ?? {});
    const policy = await service.rollbackPolicy(actor(req), req.params.id, input);
    res.status(201).json(policy);
  },
  /** Explicit author apply to a draft estimate; never automatic. */
  async applyToEstimate(req: Request, res: Response) {
    requirePermissions(req, ["crm.write"]);
    const body = z.object({ policyId: z.guid() }).strict().parse(req.body);
    res.json(await service.applyToEstimate(actor(req), req.params.id, body.policyId));
  },
};
