import { Request, Response } from "express";
import { z } from "zod";
import { requireExactRoles, requireOrgId } from "../requestContext";
import { ApiError } from "../middleware/errorHandler";
import {
  SupportFeedbackService, feedbackCategories, feedbackSeverities,
  feedbackStatuses, isSupportFeedbackEnabled,
} from "../../modules/support-feedback/service";

const service = new SupportFeedbackService();
const assertEnabled = () => { if (!isSupportFeedbackEnabled()) throw new ApiError(404, "Not found"); };

export const createFeedbackSchema = z.object({
  severity: z.enum(feedbackSeverities),
  category: z.enum(feedbackCategories),
  workflowLocation: z.string().trim().min(1).max(200),
  message: z.string().trim().min(1).max(4000),
  diagnosticsConsent: z.boolean().optional(),
  diagnostics: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
}).strict();

export const triageFeedbackSchema = z.object({
  status: z.enum(feedbackStatuses).optional(),
  ownerUserId: z.guid().nullable().optional(),
  resolution: z.string().trim().max(2000).optional(),
}).strict();

export const supportFeedbackController = {
  async create(req: Request, res: Response) {
    assertEnabled();
    const auth = requireExactRoles(req, ["owner", "admin", "dispatcher", "estimator", "technician"]);
    const body = createFeedbackSchema.parse(req.body);
    res.status(201).json(await service.create({
      orgId: requireOrgId(req), reporterUserId: auth.userId, ...body,
    }));
  },
  async listQueue(req: Request, res: Response) {
    assertEnabled();
    requireExactRoles(req, ["owner", "admin"]);
    const query = z.object({ status: z.enum(feedbackStatuses).optional() }).strict().parse(req.query);
    res.json(await service.listQueue(requireOrgId(req), query.status));
  },
  async triage(req: Request, res: Response) {
    assertEnabled();
    const auth = requireExactRoles(req, ["owner", "admin"]);
    const body = triageFeedbackSchema.parse(req.body);
    res.json(await service.triage({
      orgId: requireOrgId(req), actorUserId: auth.userId, id: req.params.id, ...body,
    }));
  },
};
