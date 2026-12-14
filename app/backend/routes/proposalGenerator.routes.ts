import { NextFunction, Request, Response, Router } from "express";
import { z } from "zod";
import { proposalGeneratorController as ctrl } from "../controllers/proposalGenerator.controller";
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

export const proposalGeneratorRouter = Router();
proposalGeneratorRouter.param("id", uuidPathParam);

// Ad-hoc, non-persisted PDF preview straight from an estimate (no Proposal
// row created). Lives under /preview to avoid colliding with the persisted
// Proposal resource's own /:id routes mounted at the same /api/v1/proposals
// prefix (see proposals.routes.ts).
proposalGeneratorRouter.post("/preview/:id", asyncHandler(ctrl.generate));
