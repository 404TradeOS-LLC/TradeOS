import { NextFunction, Request, Response, Router } from "express";
import { z } from "zod";
import { asyncHandler } from "../middleware/asyncHandler";
import { knowledgeRuntimeController as ctrl } from "../controllers/knowledgeRuntime.controller";

// Same UUID path-param gate as jobs/expenses/crew-groups/invoices/proposals
// routes (#1427): a malformed ID (e.g. /undefined) is a client error —
// reject with the central Zod 400 before it reaches Prisma's UUID column
// and falls through to a generic 500.
const uuidPathParam = (_req: Request, _res: Response, next: NextFunction, value: string) => {
  try {
    // The controller's schema trims passageId before validating, so trim
    // here too — a whitespace-padded valid UUID must still reach it.
    z.guid().parse(value.trim());
    next();
  } catch (error) {
    next(error);
  }
};

export const knowledgeRuntimeRouter = Router();
knowledgeRuntimeRouter.param("passageId", uuidPathParam);

knowledgeRuntimeRouter.get("/stats", asyncHandler(ctrl.stats));
knowledgeRuntimeRouter.get("/trades", asyncHandler(ctrl.trades));
knowledgeRuntimeRouter.get("/search", asyncHandler(ctrl.search));
knowledgeRuntimeRouter.post("/match", asyncHandler(ctrl.match));

// AIE-011 document intelligence (§6): shared document index. Guarded
// by costbook.read in the controller, independent of legacy search.
knowledgeRuntimeRouter.get("/documents/search", asyncHandler(ctrl.searchDocuments));
// Registered before /documents/:passageId so "stats" is never parsed
// as a passage UUID by the param gate above.
knowledgeRuntimeRouter.get("/documents/stats", asyncHandler(ctrl.documentStats));
knowledgeRuntimeRouter.get("/documents/:passageId", asyncHandler(ctrl.getDocumentCitation));

// Compatibility aliases for the first runtime wiring pass.
knowledgeRuntimeRouter.get("/assemblies/search", asyncHandler(ctrl.searchAssemblies));
knowledgeRuntimeRouter.get("/cost-items/search", asyncHandler(ctrl.searchCostItems));
knowledgeRuntimeRouter.post("/match-scope", asyncHandler(ctrl.matchScope));
