import { randomUUID } from "node:crypto";
import type { Request, Response } from "express";
import { z } from "zod";
import { runWithSessionActor } from "../../db/requestSession";
import { createAthenaGenerationRecord } from "../../modules/athena-generation/store";
import { resolveAthenaConfiguration } from "../../modules/athena-kernel/configuration";
import { getAthenaOrganizationPolicy } from "../../modules/athena-kernel/organizationPolicy";
import {
  getMonthlySpendStatus,
  parseDailySpendCapUsd,
  reserveDailySpend,
  settleSpendReservation,
} from "../../modules/athena-kernel/spendCap";
import { GEMINI_DEFAULT_MODEL } from "../../modules/athena-kernel/configuration";
import { MaterialIntakeExtractionError } from "../../modules/athena-material-intake/extraction";
import { runMaterialIntake } from "../../modules/athena-material-intake/intake";
import {
  createSupabaseStoredObjectReader,
  resolveProjectPhotoForIntake,
} from "../../modules/athena-material-intake/storedPhoto";
import { isAthenaPhotoIntakeEnabled } from "../../modules/athena-transport/service";
import { ApiError } from "../middleware/errorHandler";
import { requireAuthContext, requireOrgId, requirePermissions } from "../requestContext";

/**
 * POST /api/v1/athena/material-intake/extract — Athena Q2 live extraction
 * route slice (design: docs/athena/roadmap/
 * athena-material-intake-live-extraction-design.md §8.4).
 *
 * Dark posture, two independent flags:
 * - ATHENA_PHOTO_INTAKE_ENABLED gates the intake surface itself: while
 *   off this route 404s and the web panel never renders. (The flag name
 *   predates the note-text path; it gates the whole material-intake
 *   surface, photo and note alike.)
 * - ATHENA_MATERIAL_INTAKE_LIVE_EXTRACTION_ENABLED gates the live Gemini
 *   call inside the extractor. With the surface on and live extraction
 *   off/unconfigured/over the spend cap, the response is the labelled
 *   fixture sample (provenance "fixture" + fallbackReason) — that is
 *   what makes the staging proof sequence possible without ever
 *   presenting sample data as the user's photo/note.
 *
 * Mounted before databaseSession like /chat (athenaMaterialIntakeRouter):
 * the storage download + Gemini wait must not hold the request-scoped
 * RLS transaction. The validated session actor is established here and
 * every DB touch (photo-row lookup, spend-cap read, usage-ledger write)
 * opens its own short RLS session from it.
 *
 * Stored-photo only (#870): the body carries project/file ids, never a
 * URL or storage path; the path is read from the org-scoped ProjectFile
 * row and legacy fileUrl-only rows are refused. Nothing here writes to
 * an estimate, customer, or invoice — the draft requires human review.
 */

export const athenaMaterialIntakeRequestSchema = z
  .object({
    source: z.enum(["jobsite_photo", "handwritten_note"]),
    projectId: z.guid().optional(),
    fileId: z.guid().optional(),
    noteText: z.string().trim().min(1).max(4_000).optional(),
  })
  .strict()
  .superRefine((body, ctx) => {
    const hasPhoto = Boolean(body.projectId && body.fileId);
    const hasPartialPhoto = Boolean(body.projectId) !== Boolean(body.fileId);
    if (hasPartialPhoto) {
      ctx.addIssue({
        code: "custom",
        message: "projectId and fileId must be supplied together.",
      });
      return;
    }
    if (body.source === "jobsite_photo") {
      if (!hasPhoto) {
        ctx.addIssue({
          code: "custom",
          message: "A stored project photo (projectId + fileId) is required for photo extraction.",
        });
      }
      if (body.noteText) {
        ctx.addIssue({ code: "custom", message: "noteText is only accepted for handwritten_note." });
      }
    } else if (hasPhoto === Boolean(body.noteText)) {
      ctx.addIssue({
        code: "custom",
        message: "Supply exactly one of a stored note photo (projectId + fileId) or noteText.",
      });
    }
  });

function generationRetentionDays(env: NodeJS.ProcessEnv = process.env): number {
  const parsed = Number(env.ATHENA_GENERATION_RETENTION_DAYS);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 90;
}

export const athenaMaterialIntakeController = {
  async extract(req: Request, res: Response): Promise<void> {
    if (!isAthenaPhotoIntakeEnabled()) {
      throw new ApiError(404, `Route not found: ${req.method} ${req.path}`);
    }
    const auth = requireAuthContext(req);
    const orgId = requireOrgId(req);
    if (auth.orgId !== orgId) throw new ApiError(403, "Workspace access is required");
    // Draft pricing exposes Costbook supplier prices; same read bar as
    // ai-estimate-assist.
    requirePermissions(req, ["billing.read"]);
    const body = athenaMaterialIntakeRequestSchema.parse(req.body ?? {});

    await runWithSessionActor(auth, async () => {
      try {
        const result = await runMaterialIntake(
          { orgId, userId: auth.userId },
          body,
          {
            checkOrganizationPolicy: () => getAthenaOrganizationPolicy(auth),
            // Audit OPS-3: atomic reserve-before-call (same ledger
            // path as Athena chat) instead of check-then-record, so
            // parallel extractions cannot overshoot the daily cap.
            // The monthly deployment-budget guard stays a read check
            // ahead of the reservation: invalid/zero/exhausted blocks.
            reserveSpend: async () => {
              const monthly = resolveAthenaConfiguration(process.env).monthlySpend;
              if (monthly.state === "invalid") return { reached: true };
              if (monthly.state === "configured") {
                if (monthly.capUsd <= 0) return { reached: true };
                const now = new Date();
                let status = await getMonthlySpendStatus({ orgId, capUsd: monthly.capUsd, now });
                const after = new Date();
                if (
                  after.getUTCFullYear() !== now.getUTCFullYear() ||
                  after.getUTCMonth() !== now.getUTCMonth()
                ) {
                  status = await getMonthlySpendStatus({
                    orgId,
                    capUsd: monthly.capUsd,
                    now: after,
                  });
                }
                if (status.reached) return { reached: true };
              }
              const requestId =
                typeof res.locals.requestId === "string" ? res.locals.requestId : randomUUID();
              const reservationId = await reserveDailySpend({
                orgId,
                requestId,
                traceId: randomUUID(),
                provider: "google",
                model: GEMINI_DEFAULT_MODEL,
                capUsd: parseDailySpendCapUsd(process.env),
                retentionExpiresAt: new Date(
                  Date.now() + generationRetentionDays() * 24 * 60 * 60 * 1000,
                ),
              });
              return reservationId
                ? { reached: false, reservationId }
                : { reached: true };
            },
            resolvePhoto: (input) =>
              resolveProjectPhotoForIntake({ orgId, userId: auth.userId }, input, {
                readObject: createSupabaseStoredObjectReader(),
              }),
            settleUsage: async (record) => {
              if (record.reservationId) {
                await settleSpendReservation({
                  reservationId: record.reservationId,
                  status: record.status,
                  model: record.model,
                  inputTokens: record.inputTokens,
                  outputTokens: record.outputTokens,
                  estimatedUsd: record.estimatedUsd,
                  latencyMs: record.latencyMs,
                  provenance: { surface: "material-intake", source: record.source },
                  completedAt: new Date(),
                });
                return;
              }
              // No reservation (defensive): ledger the chargeable
              // call directly so it still counts against the cap.
              if (record.status === "cancelled") return;
              const requestId =
                typeof res.locals.requestId === "string" ? res.locals.requestId : randomUUID();
              await createAthenaGenerationRecord({
                orgId: record.orgId,
                actorUserId: record.userId,
                requestId,
                traceId: randomUUID(),
                provider: "google",
                model: record.model ?? "unknown",
                status: record.status,
                inputTokens: record.inputTokens,
                outputTokens: record.outputTokens,
                estimatedUsd: record.estimatedUsd,
                latencyMs: record.latencyMs,
                toolNames: ["athena-material-intake"],
                provenance: { surface: "material-intake", source: record.source },
                retentionExpiresAt: new Date(
                  Date.now() + generationRetentionDays() * 24 * 60 * 60 * 1000,
                ),
                completedAt: new Date(),
              });
            },
          },
        );
        res.set("Cache-Control", "private, no-store");
        res.json(result);
      } catch (error) {
        if (error instanceof MaterialIntakeExtractionError) {
          const status = error.code.endsWith("_not_found") ? 404 : 400;
          throw new ApiError(status, error.message);
        }
        throw error;
      }
    });
  },
};
