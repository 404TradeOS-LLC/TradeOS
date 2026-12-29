import { Request, Response } from "express";
import { z } from "zod";
import { AthenaActualsLearningService } from "../../modules/athena-actuals-learning/service";
import { requireAuthContext, requireOrgId } from "../requestContext";

const service = new AthenaActualsLearningService();

const acknowledgeSchema = z
  .object({ choice: z.enum(["keep_on", "turn_off"]) })
  .strict();
const setEnabledSchema = z.object({ enabled: z.boolean() }).strict();
const confirmSchema = z
  .object({ decision: z.enum(["complete", "not_yet", "exclude", "allow"]) })
  .strict();

function actor(req: Request) {
  const auth = requireAuthContext(req);
  return { userId: auth.userId, orgId: requireOrgId(req), role: auth.role };
}

// Athena actuals learning (Q4), dark behind
// ATHENA_ACTUALS_LEARNING_ENABLED. Status/opt-out/forget stay
// reachable while dark; capture does not run while dark. Owner/admin
// enforced in the service, mirrored by forced RLS on facts.
export const athenaActualsLearningController = {
  async getStatus(req: Request, res: Response) {
    res.json(await service.getStatus(actor(req)));
  },
  async acknowledgeNotice(req: Request, res: Response) {
    const body = acknowledgeSchema.parse(req.body);
    res.json(await service.acknowledgeNotice(actor(req), body.choice));
  },
  async setEnabled(req: Request, res: Response) {
    const body = setEnabledSchema.parse(req.body);
    res.json(await service.setEnabled(actor(req), body.enabled));
  },
  async confirmJobActuals(req: Request, res: Response) {
    const body = confirmSchema.parse(req.body);
    res.json(await service.confirmJobActuals(actor(req), req.params.jobId, body.decision));
  },
  async getSuggestions(req: Request, res: Response) {
    const currentMarkupPct = Number(req.query.currentMarkupPct);
    res.json(await service.getSuggestions(actor(req), {
      currentMarkupPct: Number.isFinite(currentMarkupPct) ? currentMarkupPct : undefined,
    }));
  },
  async forgetPricingHistory(req: Request, res: Response) {
    res.json(await service.forgetPricingHistory(actor(req)));
  },
};
