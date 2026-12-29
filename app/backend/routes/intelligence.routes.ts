import { Router } from "express";
import { intelligenceController } from "../controllers/intelligence.controller";
import { asyncHandler } from "../middleware/asyncHandler";

// Only the endpoints with a verified in-repo caller remain: financial
// summary (web/src/lib/api.ts), global search + recent items (command
// palette via web/src/lib/intelligence.ts), and activity read/write
// (web/src/lib/api.ts, web/src/app/actions/proposals.ts). The caller-less
// notifications/attachments/comments/tags/tag-assignments/saved-views/
// feature-flags surface (21 endpoints, including the feature-flags write)
// was removed in the Dec 27 backend-deletions audit; the service classes
// in app/modules/intelligence remain for internal callers.
export const intelligenceRouter = Router();

intelligenceRouter.get("/financial-summary", asyncHandler(intelligenceController.financialSummary));
intelligenceRouter.get("/search", asyncHandler(intelligenceController.search));
intelligenceRouter.get("/activity", asyncHandler(intelligenceController.listActivity));
intelligenceRouter.post("/activity", asyncHandler(intelligenceController.createActivity));

intelligenceRouter.get("/recent-items", asyncHandler(intelligenceController.listRecentItems));
intelligenceRouter.post("/recent-items", asyncHandler(intelligenceController.recordRecentItem));
