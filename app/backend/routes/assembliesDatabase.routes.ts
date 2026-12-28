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

// Legacy /api/v1/assemblies alias: only the endpoints with a verified
// in-repo caller remain (estimate builder / takeoff / AI assist in web,
// beta-evidence scripts in app/scripts). The canonical stack is
// /api/v1/costbook/assemblies (costbook.routes.ts), which mounts the full
// CRUD surface on the same controller. Caller-less duplicates (templates,
// mapping-suggestions, recipe-upgrade, get-by-id, update, delete,
// remove-item) were removed in the Dec 27 backend-deletions audit; see the
// held draft PR for the external-client risk note.
export const assembliesDatabaseRouter = Router();
assembliesDatabaseRouter.param("id", uuidPathParam);
assembliesDatabaseRouter.param("itemId", uuidPathParam);

assembliesDatabaseRouter.get("/search", asyncHandler(ctrl.search));
assembliesDatabaseRouter.get("/starter-catalog", asyncHandler(ctrl.starterCatalog));
assembliesDatabaseRouter.post("/starter-catalog/install", asyncHandler(ctrl.installStarterCatalog));
assembliesDatabaseRouter.get("/", asyncHandler(ctrl.list));
assembliesDatabaseRouter.get("/:id/unit-cost", asyncHandler(ctrl.getUnitCost));
assembliesDatabaseRouter.get("/:id/items", asyncHandler(ctrl.listItems));
assembliesDatabaseRouter.post("/", asyncHandler(ctrl.create));
assembliesDatabaseRouter.post("/:id/items", asyncHandler(ctrl.addItem));
