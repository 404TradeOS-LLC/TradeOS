import { Router } from "express";
import { todayBootstrapController } from "../controllers/todayBootstrap.controller";
import { asyncHandler } from "../middleware/asyncHandler";

// S094: one authenticated aggregate for the Today queue reads,
// mounted behind requireAuth + databaseSession like every queue GET
// it collapses. Deliberately NOT on the read fan-out allowlist yet:
// it holds one connection for the sequential section run, and
// read-after-write ordering (round-3 note in databaseSession.ts)
// must be re-proven on staging before it leaves the shared pool.
export const todayRouter = Router();
todayRouter.get("/bootstrap", asyncHandler(todayBootstrapController.get));
