import { NextFunction, Request, Response, Router } from "express";
import { z } from "zod";
import { athenaObservabilityController } from "../controllers/athenaObservability.controller";
import { asyncHandler } from "../middleware/asyncHandler";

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

export const athenaObservabilityRouter = Router();
athenaObservabilityRouter.param("traceId", uuidPathParam);
athenaObservabilityRouter.param("requestId", uuidPathParam);
athenaObservabilityRouter.get("/overview", asyncHandler(athenaObservabilityController.overview));
athenaObservabilityRouter.get("/traces", asyncHandler(athenaObservabilityController.searchTraces));
athenaObservabilityRouter.get("/traces/by-trace/:traceId", asyncHandler(athenaObservabilityController.getTrace));
athenaObservabilityRouter.get("/traces/by-request/:requestId", asyncHandler(athenaObservabilityController.getTraceByRequest));
athenaObservabilityRouter.get("/source-reviews", asyncHandler(athenaObservabilityController.sourceReviews));
athenaObservabilityRouter.get("/tools", asyncHandler(athenaObservabilityController.toolMetrics));
athenaObservabilityRouter.get("/models", asyncHandler(athenaObservabilityController.modelMetrics));
athenaObservabilityRouter.get("/cost", asyncHandler(athenaObservabilityController.costSummary));
athenaObservabilityRouter.get("/daily-spend", asyncHandler(athenaObservabilityController.dailySpend));
athenaObservabilityRouter.get("/monthly-spend", asyncHandler(athenaObservabilityController.monthlySpend));
athenaObservabilityRouter.get("/events", asyncHandler(athenaObservabilityController.eventHealth));
athenaObservabilityRouter.get("/alerts", asyncHandler(athenaObservabilityController.alerts));
athenaObservabilityRouter.get("/security-events", asyncHandler(athenaObservabilityController.securityEvents));
