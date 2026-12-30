import { Router } from "express";
import { moneyController } from "../controllers/money.controller";
import { asyncHandler } from "../middleware/asyncHandler";

// Mounted at /api/v1/money behind requireAuth + databaseSession.
// Every handler is dark by default (own env flag, OFF unless "true")
// and answers 404 while OFF. See app/modules/money/types.ts.
export const moneyRouter = Router();
moneyRouter.get("/reports/summary", asyncHandler(moneyController.getReport));
moneyRouter.post("/receipt-ocr/intake", asyncHandler(moneyController.receiptOcrIntake));
moneyRouter.post("/csv-import/preview", asyncHandler(moneyController.csvImportPreview));
moneyRouter.post("/csv-import/commit", asyncHandler(moneyController.csvImportCommit));
moneyRouter.get("/bank-sync/status", asyncHandler(moneyController.bankSyncStatus));
moneyRouter.post("/bank-sync/connect", asyncHandler(moneyController.bankSyncConnect));
moneyRouter.post("/bank-sync/sync", asyncHandler(moneyController.bankSyncRun));
