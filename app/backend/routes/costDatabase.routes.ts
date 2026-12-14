import { NextFunction, Request, Response, Router } from "express";
import { z } from "zod";
import { costDatabaseController as ctrl } from "../controllers/costDatabase.controller";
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

export const costDatabaseRouter = Router();
costDatabaseRouter.param("subcategoryId", uuidPathParam);
costDatabaseRouter.param("id", uuidPathParam);

costDatabaseRouter.get("/divisions", asyncHandler(ctrl.listDivisions));
costDatabaseRouter.post("/divisions", asyncHandler(ctrl.createDivision));
costDatabaseRouter.post("/categories", asyncHandler(ctrl.createCategory));
costDatabaseRouter.post("/subcategories", asyncHandler(ctrl.createSubcategory));
costDatabaseRouter.get("/subcategories/:subcategoryId/cost-items", asyncHandler(ctrl.listSubcategoryCostItems));

costDatabaseRouter.get("/cost-items/search", asyncHandler(ctrl.search));
costDatabaseRouter.get("/cost-items/:id", asyncHandler(ctrl.getById));
costDatabaseRouter.get("/cost-items/:id/unit-cost", asyncHandler(ctrl.getUnitCost));
costDatabaseRouter.post("/cost-items", asyncHandler(ctrl.create));
costDatabaseRouter.patch("/cost-items/:id", asyncHandler(ctrl.update));
costDatabaseRouter.delete("/cost-items/:id", asyncHandler(ctrl.remove));
costDatabaseRouter.post("/cost-items/bulk-import", asyncHandler(ctrl.bulkImport));
