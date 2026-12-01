import { Request, Response } from "express";
import { z } from "zod";
import { AIEstimateAssistService } from "../../modules/ai-estimate-assist/service";
import { StructuredAIEstimatorService } from "../../modules/ai-estimate-assist/structuredEstimator";
import { requireAuthContext, requireOrgId, requirePermissions, requireRoles } from "../requestContext";

const service = new AIEstimateAssistService();
const structuredEstimator = new StructuredAIEstimatorService();

const saveClarificationSchema = z.object({
  questionKey: z.string().min(1).max(100),
  expectedRevision: z.number().int().min(0).max(2_147_483_646),
  answer: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("details"), detail: z.string().trim().min(1).max(1000) }).strict(),
    z.object({ kind: z.literal("site_check_assumption") }).strict(),
  ]),
}).strict();

export const aiEstimateAssistController = {
  async getScopeClarification(req: Request, res: Response) {
    requirePermissions(req, ["billing.read"]);
    const estimateId = z.guid().parse(req.params.id);
    res.json({ clarification: await service.getScopeClarification(estimateId, requireOrgId(req)) });
  },

  async saveScopeClarification(req: Request, res: Response) {
    requirePermissions(req, ["billing.write"]);
    const body = saveClarificationSchema.parse(req.body);
    const estimateId = z.guid().parse(req.params.id);
    res.json({ clarification: await service.saveScopeClarification({ ...body, estimateId, orgId: requireOrgId(req) }) });
  },

  async generate(req: Request, res: Response) {
    requirePermissions(req, ["crm.read"]);
    const schema = z.object({
      scopeOfWork: z.string().trim().optional().default(""),
    });
    const body = schema.parse(req.body);
    res.json(
      await service.generateSuggestions({
        estimateId: req.params.id,
        orgId: requireOrgId(req),
        scopeOfWork: body.scopeOfWork,
      })
    );
  },

  async apply(req: Request, res: Response) {
    requirePermissions(req, ["crm.write"]);
    const schema = z.object({
      suggestions: z.array(
        z.object({
          id: z.string().min(1),
          kind: z.enum(["assembly", "costItem", "scope"]),
          title: z.string().min(1),
          quantity: z.coerce.number().positive(),
          status: z.enum(["pending", "accepted", "rejected"]),
          description: z.string().optional(),
          targetId: z.guid().optional(),
          targetKind: z.enum(["assembly", "costItem"]).optional(),
          // "scope-parse" marks an accepted scope line (no target): it
          // applies as a $0 custom line instead of being skipped.
          source: z.enum(["knowledge-runtime", "scope-parse"]).optional(),
          // Unit for an accepted scope line; defaults to EA in the
          // service. Ignored for targeted lines.
          unit: z.string().trim().min(1).max(40).optional(),
        })
      ),
    });

    const body = schema.parse(req.body);
    res.json(
      await service.applySuggestions({
        estimateId: req.params.id,
        orgId: requireOrgId(req),
        suggestions: body.suggestions,
      })
    );
  },

  async getScopeInterpretation(req: Request, res: Response) {
    requirePermissions(req, ["billing.read"]);
    const estimateId = z.guid().parse(req.params.id);
    res.json({
      interpretation: await structuredEstimator.getSavedScopeInterpretation({
        estimateId,
        orgId: requireOrgId(req),
      }),
    });
  },

  async draftStructuredEstimate(req: Request, res: Response) {
    const auth = requirePermissions(req, ["billing.write"]);
    const schema = z.object({
      scopeOfWork: z.string().trim().max(10_000).optional().default(""),
      limit: z.coerce.number().int().min(1).max(10).optional(),
    }).strict();

    const body = schema.parse(req.body);
    const estimateId = z.guid().parse(req.params.id);
    res.json(
      await structuredEstimator.generateDraft({
        estimateId,
        orgId: requireOrgId(req),
        actorUserId: auth.userId,
        scopeOfWork: body.scopeOfWork,
        limit: body.limit,
      })
    );
  },

  async applyStructuredEstimate(req: Request, res: Response) {
    const auth = requireAuthContext(req);
    requirePermissions(req, ["billing.write"]);
    const schema = z.object({
      generationId: z.guid().optional(),
      lineItems: z.array(
        z.object({
          draftLineItemId: z.string().min(1).max(200),
          status: z.enum(["pending", "accepted", "rejected"]),
          reviewToken: z.string().min(1).max(2_000).optional(),
          targetId: z.guid().optional(),
          targetKind: z.enum(["assembly", "costItem"]).optional(),
          description: z.string().trim().max(500).optional(),
          quantity: z.coerce.number().finite().positive().max(1_000_000),
          // Scope lines (no target) apply as custom lines in this unit;
          // ignored for targeted lines, whose unit comes from the target.
          unitOfMeasure: z.enum(["EA", "SF", "LF", "CY", "SQ", "HR", "JOB"]).optional(),
        }).strict()
      ).max(50),
    }).strict();

    const body = schema.parse(req.body);
    if (body.generationId) {
      requireRoles(req, ["owner", "admin"]);
    }
    const estimateId = z.guid().parse(req.params.id);
    res.json(
      await structuredEstimator.applyReviewedDraft({
        estimateId,
        orgId: requireOrgId(req),
        actorUserId: auth.userId,
        generationId: body.generationId,
        lineItems: body.lineItems,
      })
    );
  },
};
