import { NextFunction, Request, Response, Router } from "express";
import { z } from "zod";
import { equipmentDatabaseController as ctrl } from "../controllers/equipmentDatabase.controller";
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

export const equipmentDatabaseRouter = Router();
equipmentDatabaseRouter.param("id", uuidPathParam);

equipmentDatabaseRouter.get("/", asyncHandler(ctrl.list));
equipmentDatabaseRouter.get("/:id", asyncHandler(ctrl.getById));
equipmentDatabaseRouter.post("/", asyncHandler(ctrl.create));
equipmentDatabaseRouter.patch("/:id", asyncHandler(ctrl.update));
equipmentDatabaseRouter.delete("/:id", asyncHandler(ctrl.remove));
equipmentDatabaseRouter.post("/calculate", asyncHandler(ctrl.calculate));
