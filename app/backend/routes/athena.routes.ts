import { NextFunction, Request, Response, Router } from "express";
import { z } from "zod";
import { athenaApprovalsController } from "../controllers/athenaApprovals.controller";
import { athenaAssemblyAdvisoryController } from "../controllers/athenaAssemblyAdvisory.controller";
import { athenaController } from "../controllers/athena.controller";
import { athenaConversationsController } from "../controllers/athenaConversations.controller";
import { athenaMaterialIntakeController } from "../controllers/athenaMaterialIntake.controller";
import { athenaTransportController } from "../controllers/athenaTransport.controller";
import { athenaMemoryController } from "../controllers/athenaMemory.controller";
import { athenaTalkthroughController } from "../controllers/athenaTalkthrough.controller";
import { athenaWebResearchController } from "../controllers/athenaWebResearch.controller";
import { asyncHandler } from "../middleware/asyncHandler";
import { athenaChatRateLimit } from "../middleware/athenaChatRateLimit";

// Fluid PR-4: POST /chat runs outside the request-scoped RLS transaction so
// the Gemini wait holds no pool connection. This router is mounted before
// databaseSession in server.ts (same pattern as the costbook codes-ingestion
// route, issue #946). The controller establishes the validated session actor
// and every Athena persist opens its own short RLS session from it; the
// remaining Athena routes stay behind databaseSession unchanged.
export const athenaChatRouter = Router();
// Per-user chat rate limit (lane5 security residue): dark behind
// ATHENA_CHAT_RATE_LIMIT_ENABLED (inert unless exactly "true"), keyed
// orgId:userId from the requireAuth context that runs before this
// router in server.ts. Bounds request rate against the Gemini spend
// surface; the daily spend cap itself is unchanged.
athenaChatRouter.post("/chat", athenaChatRateLimit, asyncHandler(athenaController.chat));

// S094: GET /capabilities answers from deployment configuration only —
// it reads no database rows — so it mounts before databaseSession like
// /chat instead of paying a request-scoped RLS transaction (BEGIN +
// set_config + COMMIT on the shared pool's sole connection) on every
// app-shell load. requireAuth still runs first and the controller still
// asserts the authenticated actor; only the empty transaction is gone.
export const athenaCapabilitiesRouter = Router();
athenaCapabilitiesRouter.get("/capabilities", asyncHandler(athenaController.capabilities));

// Athena Q2 material intake: the storage download + Gemini extraction wait
// must not hold the request-scoped RLS transaction, so this mounts before
// databaseSession like /chat. Dark behind ATHENA_PHOTO_INTAKE_ENABLED
// (controller 404s while off); live extraction additionally requires
// ATHENA_MATERIAL_INTAKE_LIVE_EXTRACTION_ENABLED inside the extractor.
export const athenaMaterialIntakeRouter = Router();
athenaMaterialIntakeRouter.post(
  "/material-intake/extract",
  asyncHandler(athenaMaterialIntakeController.extract),
);
// Stored-photo transport resolve (dark behind ATHENA_PHOTO_INTAKE_ENABLED):
// metadata-only verification that a stored reference resolves server-side;
// bytes/base64/path never return to the client. Same pre-databaseSession
// mount — the storage download holds no RLS transaction.
athenaMaterialIntakeRouter.post(
  "/transport/stored-photo/resolve",
  asyncHandler(athenaTransportController.resolveStoredPhoto),
);

// Athena Q3 web research (Slice S-C): the grounding wait must not hold the
// request-scoped RLS transaction, so the research POST mounts before
// databaseSession like /chat. Dark behind ATHENA_WEB_RESEARCH_ENABLED
// (controller 404s while off); per-org opt-in defaults OFF inside.
export const athenaWebResearchRouter = Router();
athenaWebResearchRouter.post(
  "/web-research/research",
  asyncHandler(athenaWebResearchController.research),
);

// Talk-through estimate: pure replay of the contractor's turns, no
// database read/write, so it mounts before databaseSession like
// /capabilities. Dark behind ATHENA_TALKTHROUGH_ESTIMATE_ENABLED
// (404 while off); chat discount enforces
// ESTIMATE_MANUAL_DISCOUNT_ENABLED inside the session.
export const athenaTalkthroughRouter = Router();
athenaTalkthroughRouter.post("/talkthrough/turns", asyncHandler(athenaTalkthroughController.turns));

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

export const athenaRouter = Router();
athenaRouter.param("approvalId", uuidPathParam);
athenaRouter.param("conversationId", uuidPathParam);
athenaRouter.param("findingId", uuidPathParam);
athenaRouter.get("/organization-policy", asyncHandler(athenaController.getOrganizationPolicy));
athenaRouter.patch("/organization-policy", asyncHandler(athenaController.updateOrganizationPolicy));
athenaRouter.get("/memory/personal", asyncHandler(athenaMemoryController.listPersonal));
// Q3 finding review queue (Slice S-C), dark behind the same flag.
athenaRouter.get("/web-research/findings", asyncHandler(athenaWebResearchController.listFindings));
athenaRouter.post(
  "/web-research/findings/:findingId/transition",
  asyncHandler(athenaWebResearchController.transitionFinding),
);
athenaRouter.get("/approvals", asyncHandler(athenaApprovalsController.list));
athenaRouter.get("/approvals/:approvalId", asyncHandler(athenaApprovalsController.get));
athenaRouter.post("/approvals", asyncHandler(athenaApprovalsController.submit));
athenaRouter.post("/approvals/:approvalId/review", asyncHandler(athenaApprovalsController.review));
// Durable multi-turn conversations: dark behind ATHENA_CONVERSATIONS_ENABLED
// (controller 404s when off, same posture as voice). Behind databaseSession
// RLS like the rest of this router; see athenaConversations.controller.
athenaRouter.post("/conversations", asyncHandler(athenaConversationsController.create));
athenaRouter.get("/conversations", asyncHandler(athenaConversationsController.list));
athenaRouter.get("/conversations/:conversationId", asyncHandler(athenaConversationsController.get));
athenaRouter.post("/conversations/:conversationId/turns", asyncHandler(athenaConversationsController.appendTurn));
athenaRouter.post("/conversations/:conversationId/archive", asyncHandler(athenaConversationsController.archive));
athenaRouter.delete("/conversations/:conversationId", asyncHandler(athenaConversationsController.remove));
// Issue #518 assembly advisory: ask-first catalog suggestions for a stored
// takeoff line. Dark behind ATHENA_ASSEMBLY_ADVISORY_ENABLED (controller
// 404s when off); read-only, behind databaseSession RLS like this router.
athenaRouter.post(
  "/assembly-advisory/takeoff-line",
  asyncHandler(athenaAssemblyAdvisoryController.takeoffLineSuggestions),
);
