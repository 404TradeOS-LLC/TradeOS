import { Router } from "express";
import { toursController as ctrl } from "../controllers/tours.controller";
import { asyncHandler } from "../middleware/asyncHandler";

export const toursRouter = Router();

// S101: per-user guided first-run tour state, mirroring the onboarding
// route shape. GET always returns a state (synthetic not_started when the
// user has no row yet) plus the server-computed dashboard offer.
toursRouter.get("/first-run/state", asyncHandler(ctrl.getState));
toursRouter.patch("/first-run/state", asyncHandler(ctrl.saveProgress));
toursRouter.post("/first-run/skip", asyncHandler(ctrl.skip));
toursRouter.post("/first-run/complete", asyncHandler(ctrl.complete));
toursRouter.post("/first-run/relaunch", asyncHandler(ctrl.relaunch));
