import { NextFunction, Request, Response, Router } from "express";
import { z } from "zod";
import { fieldSyncController } from "../controllers/fieldSync.controller";
import { asyncHandler } from "../middleware/asyncHandler";

// Field offline photo receipt + office review (dark, 2026-12-30).
// Every handler 404s while FIELD_JOBS_FIELD_TARGET_ENABLED /
// FIELD_SYNC_RECEIPT_ENABLED are off or the production fence trips.
const uuidPathParam = (_req: Request, _res: Response, next: NextFunction, value: string) => {
  try {
    z.guid().parse(value);
    next();
  } catch (error) {
    next(error);
  }
};

export const fieldSyncRouter = Router();
fieldSyncRouter.param("recordId", uuidPathParam);
fieldSyncRouter.post("/photos", asyncHandler(fieldSyncController.receivePhoto));
fieldSyncRouter.get("/office-review", asyncHandler(fieldSyncController.listOfficeReview));
fieldSyncRouter.post(
  "/office-review/:recordId/decision",
  asyncHandler(fieldSyncController.decideOfficeReview),
);
