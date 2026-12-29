import { NextFunction, Request, Response, Router } from "express";
import { z } from "zod";
import { settingsController } from "../controllers/settings.controller";
import { pricingPolicyController } from "../controllers/pricingPolicy.controller";
import { athenaActualsLearningController } from "../controllers/athenaActualsLearning.controller";
import { asyncHandler } from "../middleware/asyncHandler";

export const settingsRouter = Router();

// S081 pricing-policy ids are UUIDs; reject malformed ids with the
// central Zod 400 instead of a Prisma 500 (same gate as estimates).
const uuidPathParam = (_req: Request, _res: Response, next: NextFunction, value: string) => {
  try {
    z.guid().parse(value);
    next();
  } catch (error) {
    next(error);
  }
};
settingsRouter.param("id", uuidPathParam);
settingsRouter.param("jobId", uuidPathParam);

settingsRouter.get("/", asyncHandler(settingsController.get));
settingsRouter.patch("/", asyncHandler(settingsController.update));
settingsRouter.get("/assets/:assetKey", asyncHandler(settingsController.getAsset));
settingsRouter.post("/assets", asyncHandler(settingsController.recordAsset));
settingsRouter.delete("/assets/:assetKey", asyncHandler(settingsController.clearAsset));

// S081 persisted organization pricing policy. Suggestion read is
// dispatcher+; version/audit management and all writes are owner/admin
// (enforced in the service, mirrored by forced RLS).
settingsRouter.get("/pricing-policy", asyncHandler(pricingPolicyController.getSuggestion));
settingsRouter.get("/pricing-policy/versions", asyncHandler(pricingPolicyController.listVersions));
settingsRouter.get("/pricing-policy/audit", asyncHandler(pricingPolicyController.listAudit));
settingsRouter.post("/pricing-policy", asyncHandler(pricingPolicyController.create));
settingsRouter.post("/pricing-policy/:id/activate", asyncHandler(pricingPolicyController.activate));
settingsRouter.post("/pricing-policy/:id/rollback", asyncHandler(pricingPolicyController.rollback));

// Athena actuals learning (Q4), dark behind
// ATHENA_ACTUALS_LEARNING_ENABLED: status (counts + notice copy),
// recorded acknowledgement, equal-weight opt-out toggle, closeout
// confirmation, "Forget my pricing history", and read-only ask-first
// suggestions (silent while dark/opted out/cold-start). Owner/admin
// only (service-enforced, RLS-mirrored).
settingsRouter.get("/athena-learning", asyncHandler(athenaActualsLearningController.getStatus));
settingsRouter.post("/athena-learning/acknowledge", asyncHandler(athenaActualsLearningController.acknowledgeNotice));
settingsRouter.patch("/athena-learning", asyncHandler(athenaActualsLearningController.setEnabled));
settingsRouter.post("/athena-learning/jobs/:jobId/confirm", asyncHandler(athenaActualsLearningController.confirmJobActuals));
settingsRouter.get("/athena-learning/suggestions", asyncHandler(athenaActualsLearningController.getSuggestions));
settingsRouter.post("/athena-learning/forget", asyncHandler(athenaActualsLearningController.forgetPricingHistory));
