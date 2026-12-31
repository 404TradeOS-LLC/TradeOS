import { Router } from "express";
import { betaLifecycleController } from "../controllers/betaLifecycle.controller";
import { asyncHandler } from "../middleware/asyncHandler";
// Mounted at /api/v1/beta-lifecycle behind requireAuth + databaseSession.
// Dark: BETA_TENANT_LIFECYCLE_ENABLED OFF by default, 404 while OFF.
export const betaLifecycleRouter = Router();
betaLifecycleRouter.get("/", asyncHandler(betaLifecycleController.getState));
betaLifecycleRouter.post("/steps", asyncHandler(betaLifecycleController.recordStep));
