import { randomUUID } from "node:crypto";
import type { Request, Response } from "express";
import { z } from "zod";
import { runWithSessionActor } from "../../db/requestSession";
import { isAthenaWebResearchEnabled } from "../../modules/athena-kernel/flags";
import {
  listWebResearchFindings,
  transitionWebResearchFinding,
} from "../../modules/athena-kernel/webResearchFindings";
import { runWebResearch } from "../../modules/athena-kernel/webResearchService";
import { createProductionWebResearchDependencies } from "../../modules/athena-kernel/webResearchStore";
import { ApiError } from "../middleware/errorHandler";
import { requirePermissions } from "../requestContext";

// Athena web-research Slice S-C routes (approved design Dec 23, 2026).
//
// Dark posture: every route 404s while ATHENA_WEB_RESEARCH_ENABLED is off
// (default), and the web panel/settings toggle stay hidden via the
// capabilities transport flag. Flag on is still not enablement: the
// per-org opt-in (organizationPolicy.allowWebResearch, default OFF),
// corpus-miss assertion, PII-safe query admission, and the atomic D4
// budget reservation all gate the grounding call inside the service.
//
// POST /web-research/research mounts before databaseSession like /chat
// (the grounding wait must not hold the request-scoped RLS transaction);
// the findings queue routes stay behind databaseSession. The request body
// carries no customer fields — strict schema, same as the tool — and the
// outbound query is built server-side from admitted technical subject
// data only, never from the raw question.

export const athenaWebResearchRequestSchema = z
  .object({
    question: z.string().trim().min(8).max(500),
    questionClass: z.enum(["install_spec", "code_permit", "product_compatibility", "method"]),
    corpusOutcome: z.enum(["miss", "low_confidence", "hit", "not_searched"]),
    jurisdiction: z.string().trim().min(2).max(80).optional(),
    product: z.string().trim().min(2).max(120).optional(),
  })
  .strict();

const findingStatusSchema = z.enum([
  "pending_confirmation",
  "confirmed",
  "discarded",
  "in_review",
]);

const transitionSchema = z
  .object({ action: z.enum(["confirm", "discard", "review"]) })
  .strict();

function requireWebResearchEnabled(req: Request): void {
  if (!isAthenaWebResearchEnabled()) {
    throw new ApiError(404, `Route not found: ${req.method} ${req.path}`);
  }
}

export const athenaWebResearchController = {
  async research(req: Request, res: Response): Promise<void> {
    requireWebResearchEnabled(req);
    const auth = requirePermissions(req, ["costbook.read"]);
    const body = athenaWebResearchRequestSchema.parse(req.body);
    await runWithSessionActor(auth, async () => {
      const controller = new AbortController();
      const onResponseClose = () => {
        if (!res.writableEnded) controller.abort();
      };
      res.once("close", onResponseClose);
      try {
        const outcome = await runWebResearch(
          {
            orgId: auth.orgId,
            actorUserId: auth.userId,
            requestId: typeof res.locals.requestId === "string" ? res.locals.requestId : randomUUID(),
            traceId: randomUUID(),
            question: body.question,
            questionClass: body.questionClass,
            corpusOutcome: body.corpusOutcome,
            jurisdiction: body.jurisdiction,
            product: body.product,
            signal: controller.signal,
            deadline: new Date(Date.now() + 30_000),
          },
          createProductionWebResearchDependencies(auth),
        );
        res.json(outcome);
      } finally {
        res.removeListener("close", onResponseClose);
      }
    });
  },

  async listFindings(req: Request, res: Response): Promise<void> {
    requireWebResearchEnabled(req);
    const auth = requirePermissions(req, ["costbook.read"]);
    const status = req.query.status === undefined
      ? undefined
      : findingStatusSchema.parse(req.query.status);
    res.json({ findings: await listWebResearchFindings(auth, status) });
  },

  async transitionFinding(req: Request, res: Response): Promise<void> {
    requireWebResearchEnabled(req);
    const auth = requirePermissions(req, ["costbook.read"]);
    const body = transitionSchema.parse(req.body);
    const finding = await transitionWebResearchFinding(
      auth,
      String(req.params.findingId),
      body.action,
    );
    res.json({ finding });
  },
};
