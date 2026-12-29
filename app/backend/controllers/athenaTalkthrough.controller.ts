import type { Request, Response } from "express";
import { z } from "zod";
import { replayTalkthrough } from "../../modules/athena-talkthrough/wiring";
import { ApiError } from "../middleware/errorHandler";
import { requireAuthContext, requireOrgId } from "../requestContext";

// Talk-through estimate wiring (Dec 26, 2026): scope dump dictated or
// typed in the Athena workspace -> one review screen -> builder write
// plan. Dark behind ATHENA_TALKTHROUGH_ESTIMATE_ENABLED (404 while
// off, same posture as voice/conversations); the chat discount path
// additionally enforces ESTIMATE_MANUAL_DISCOUNT_ENABLED inside the
// session, exactly like the builder API. Pure replay of the
// contractor's own turns — reads no rows, writes nothing, sends
// nothing — so it mounts before databaseSession like /capabilities.
const turnSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("scope"), text: z.string().trim().min(1).max(4_000) }).strict(),
  z.object({ kind: z.literal("adjust"), text: z.string().trim().min(1).max(4_000) }).strict(),
  z.object({
    kind: z.literal("blockers"),
    customerName: z.string().trim().min(1).max(200).optional(),
    address: z.string().trim().min(1).max(300).optional(),
    ratePerHour: z.number().finite().positive().max(100_000).optional(),
  }).strict(),
  z.object({ kind: z.literal("confirm") }).strict(),
]);

const bodySchema = z.object({ turns: z.array(turnSchema).min(1).max(12) }).strict();

export const athenaTalkthroughController = {
  async turns(req: Request, res: Response): Promise<void> {
    const auth = requireAuthContext(req);
    const orgId = requireOrgId(req);
    if (auth.orgId !== orgId) throw new ApiError(403, "Workspace access is required");
    const body = bodySchema.parse(req.body ?? {});
    const result = replayTalkthrough(body.turns);
    if (!result.ok) throw new ApiError(result.status, result.message);
    res.set("Cache-Control", "private, no-store");
    res.json({ review: result.review, writePlan: result.writePlan, flags: result.flags });
  },
};
