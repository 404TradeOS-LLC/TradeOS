import { NextFunction, Request, Response, Router } from "express";
import { z } from "zod";
import { asyncHandler } from "../middleware/asyncHandler";
import { aiEstimateRateLimit } from "../middleware/aiEstimateRateLimit";
import { aiEstimateAssistController as ctrl } from "../controllers/aiEstimateAssist.controller";

// Same UUID path-param gate as jobs/expenses/crew-groups/invoices/proposals
// routes (#1427): a malformed ID (e.g. /undefined) is a client error —
// reject with the central Zod 400 before it reaches Prisma's UUID column
// and falls through to a generic 500.
const uuidPathParam = (_req: Request, _res: Response, next: NextFunction, value: string) => {
  try {
    z.guid().parse(value);
    next();
  } catch (error) {
    next(error);
  }
};

export const aiEstimateAssistRouter = Router();
aiEstimateAssistRouter.param("id", uuidPathParam);

aiEstimateAssistRouter.get("/:id/ai-estimator/clarification", asyncHandler(ctrl.getScopeClarification));
aiEstimateAssistRouter.get("/:id/ai-estimator/interpretation", asyncHandler(ctrl.getScopeInterpretation));
aiEstimateAssistRouter.put("/:id/ai-estimator/clarification", asyncHandler(ctrl.saveScopeClarification));
aiEstimateAssistRouter.post("/:id/ai-suggestions", asyncHandler(ctrl.generate));
aiEstimateAssistRouter.post("/:id/ai-suggestions/apply", asyncHandler(ctrl.apply));
aiEstimateAssistRouter.post("/:id/ai-estimator/draft", aiEstimateRateLimit, asyncHandler(ctrl.draftStructuredEstimate));
aiEstimateAssistRouter.post("/:id/ai-estimator/apply", aiEstimateRateLimit, asyncHandler(ctrl.applyStructuredEstimate));
