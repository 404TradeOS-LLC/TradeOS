import { NextFunction, Request, Response, Router } from "express";
import { z } from "zod";
import { operationsController } from "../controllers/operations.controller";
import { asyncHandler } from "../middleware/asyncHandler";

// S077 operator controls, mounted at /api/v1/operations after requireAuth
// and before databaseSession (see server.ts). No arbitrary cron invocation;
// manual triggers are exactly these named, guarded actions.
const uuidPathParam = (_req: Request, _res: Response, next: NextFunction, value: string) => {
  try {
    z.guid().parse(value);
    next();
  } catch (error) {
    next(error);
  }
};

export const operationsRouter = Router();
operationsRouter.param("id", uuidPathParam);
operationsRouter.get("/status", asyncHandler(operationsController.status));
operationsRouter.get("/email-outbox", asyncHandler(operationsController.listEmailOutbox));
operationsRouter.post("/email-outbox/:id/dispatch-now", asyncHandler(operationsController.dispatchEmailNow));
operationsRouter.post("/email-outbox/:id/mark-reviewed", asyncHandler(operationsController.markEmailReviewed));
operationsRouter.get("/athena-deliveries", asyncHandler(operationsController.listAthenaDeliveries));
operationsRouter.get("/athena-dead-letters", asyncHandler(operationsController.listAthenaDeadLetters));
operationsRouter.get("/athena-dead-letters/:id", asyncHandler(operationsController.getAthenaDeadLetter));
operationsRouter.post("/athena-dead-letters/:id/replay", asyncHandler(operationsController.replayAthenaDeadLetter));
operationsRouter.post("/athena-deliveries/dispatch-now", asyncHandler(operationsController.dispatchAthenaNow));
operationsRouter.get("/job-runs", asyncHandler(operationsController.listJobRuns));
operationsRouter.post("/supplier-sync/rerun", asyncHandler(operationsController.rerunSupplierSync));
