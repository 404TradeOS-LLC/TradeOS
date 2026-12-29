import { Router } from "express";
import { costDatabaseController as ctrl } from "../controllers/costDatabase.controller";
import { asyncHandler } from "../middleware/asyncHandler";

/**
 * Cost-item search alias (S094, costbook-search-concurrent), mounted in
 * server.ts after requireAuth but BEFORE databaseSession — the same
 * short-transaction split as costbookCostItemSearchRouter in
 * costbook.routes.ts, for the /cost-database namespace alias of the same
 * handler. The controller establishes the validated session actor and
 * runs the one org-scoped query in its own short RLS transaction; the
 * reference merge runs after it commits. Do not move this route back
 * behind databaseSession.
 *
 * This is the only remaining /api/v1/cost-database endpoint: the estimate
 * builder and AI estimate assist call it from web. The caller-less legacy
 * CRUD duplicates (divisions/categories/subcategories, cost-item
 * get/unit-cost/create/update/delete/bulk-import) were removed in the
 * Dec 27 backend-deletions audit; the canonical stack is
 * /api/v1/costbook/* on the same controller/service.
 */
export const costDatabaseSearchRouter = Router();
costDatabaseSearchRouter.get("/cost-items/search", asyncHandler(ctrl.search));
