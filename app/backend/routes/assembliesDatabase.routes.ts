import { NextFunction, Request, Response, Router } from "express";
import { z } from "zod";
import { assembliesDatabaseController as ctrl } from "../controllers/assembliesDatabase.controller";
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

// :templateId is a starter-catalog slug (e.g. "site-excavation"), not a
// UUID, so it is intentionally not gated.
export const assembliesDatabaseRouter = Router();
assembliesDatabaseRouter.param("id", uuidPathParam);
assembliesDatabaseRouter.param("itemId", uuidPathParam);

assembliesDatabaseRouter.get("/search", asyncHandler(ctrl.search));
assembliesDatabaseRouter.get("/templates", asyncHandler(ctrl.templates));
assembliesDatabaseRouter.get("/starter-catalog", asyncHandler(ctrl.starterCatalog));
assembliesDatabaseRouter.get("/starter-catalog/:templateId/mapping-suggestions", asyncHandler(ctrl.mappingSuggestions));
assembliesDatabaseRouter.post("/starter-catalog/install", asyncHandler(ctrl.installStarterCatalog));
assembliesDatabaseRouter.get("/", asyncHandler(ctrl.list));
assembliesDatabaseRouter.get("/:id/recipe-upgrade", asyncHandler(ctrl.previewRecipeUpgrade));
assembliesDatabaseRouter.post("/:id/recipe-upgrade", asyncHandler(ctrl.confirmRecipeUpgrade));
assembliesDatabaseRouter.get("/:id/unit-cost", asyncHandler(ctrl.getUnitCost));
assembliesDatabaseRouter.get("/:id/items", asyncHandler(ctrl.listItems));
assembliesDatabaseRouter.get("/:id", asyncHandler(ctrl.getById));
assembliesDatabaseRouter.post("/", asyncHandler(ctrl.create));
assembliesDatabaseRouter.patch("/:id", asyncHandler(ctrl.update));
assembliesDatabaseRouter.delete("/:id", asyncHandler(ctrl.remove));
assembliesDatabaseRouter.post("/:id/items", asyncHandler(ctrl.addItem));
assembliesDatabaseRouter.delete("/:id/items/:itemId", asyncHandler(ctrl.removeItem));
