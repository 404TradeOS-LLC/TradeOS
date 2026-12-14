import { NextFunction, Request, Response, Router } from "express";
import { z } from "zod";
import { brandStudioController } from "../controllers/brandStudio.controller";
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

export const brandStudioRouter = Router();
brandStudioRouter.param("assetId", uuidPathParam);

brandStudioRouter.get("/profile", asyncHandler(brandStudioController.getProfile));
brandStudioRouter.put("/profile", asyncHandler(brandStudioController.updateProfile));
brandStudioRouter.get("/assets", asyncHandler(brandStudioController.listAssets));
brandStudioRouter.post("/assets", asyncHandler(brandStudioController.createAsset));
brandStudioRouter.delete("/assets/:assetId", asyncHandler(brandStudioController.deleteAsset));
brandStudioRouter.get("/document-settings", asyncHandler(brandStudioController.getDocumentSettings));
brandStudioRouter.put("/document-settings", asyncHandler(brandStudioController.updateDocumentSettings));
brandStudioRouter.get("/preview", asyncHandler(brandStudioController.getPreview));
