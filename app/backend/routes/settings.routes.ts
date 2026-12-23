import { NextFunction, Request, Response, Router } from "express";
import { z } from "zod";
import { settingsController } from "../controllers/settings.controller";
import { pricingPolicyController } from "../controllers/pricingPolicy.controller";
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
