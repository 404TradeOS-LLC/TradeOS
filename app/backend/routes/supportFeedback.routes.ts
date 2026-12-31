import { Router } from "express";
import { supportFeedbackController } from "../controllers/supportFeedback.controller";
import { asyncHandler } from "../middleware/asyncHandler";
// Mounted at /api/v1/support-feedback behind requireAuth + databaseSession.
// Dark: SUPPORT_FEEDBACK_ENABLED OFF by default, 404 while OFF.
export const supportFeedbackRouter = Router();
supportFeedbackRouter.post("/", asyncHandler(supportFeedbackController.create));
supportFeedbackRouter.get("/queue", asyncHandler(supportFeedbackController.listQueue));
supportFeedbackRouter.patch("/:id", asyncHandler(supportFeedbackController.triage));
