import { NextFunction, Request, Response, Router } from "express";
import { z } from "zod";
import { requireProjectCustomerScope } from "../middleware/projectCustomerScope";

// Mounted immediately before projectsRouter. Only the two project relation
// write shapes pass through this guard; nested project routes keep their
// existing permission and validation behavior.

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

export const projectCustomerScopeRouter = Router();
projectCustomerScopeRouter.param("id", uuidPathParam);

function projectCustomerScopeHandler(req: Request, res: Response, next: NextFunction): void {
  requireProjectCustomerScope(req, res, next).catch(next);
}

projectCustomerScopeRouter.post("/", projectCustomerScopeHandler);
projectCustomerScopeRouter.patch("/:id", projectCustomerScopeHandler);
