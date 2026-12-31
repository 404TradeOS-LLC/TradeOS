import { Request, Response } from "express";
import { z } from "zod";
import { requireExactRoles, requireOrgId } from "../requestContext";
import { ApiError } from "../middleware/errorHandler";
import {
  BetaTenantLifecycleService, isBetaTenantLifecycleEnabled,
  lifecycleStatuses, lifecycleSteps,
} from "../../modules/beta-lifecycle/service";

const service = new BetaTenantLifecycleService();
const assertEnabled = () => { if (!isBetaTenantLifecycleEnabled()) throw new ApiError(404, "Not found"); };

export const recordLifecycleStepSchema = z.object({
  step: z.enum(lifecycleSteps),
  status: z.enum(lifecycleStatuses),
  note: z.string().trim().max(1000).optional(),
}).strict();

export const betaLifecycleController = {
  async getState(req: Request, res: Response) {
    assertEnabled();
    requireExactRoles(req, ["owner", "admin"]);
    res.json(await service.getState(requireOrgId(req)));
  },
  async recordStep(req: Request, res: Response) {
    assertEnabled();
    const auth = requireExactRoles(req, ["owner", "admin"]);
    const body = recordLifecycleStepSchema.parse(req.body);
    res.status(201).json(await service.recordStep({
      orgId: requireOrgId(req), actorUserId: auth.userId, ...body,
    }));
  },
};
