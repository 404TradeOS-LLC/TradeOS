import type { Request, Response } from "express";
import { z } from "zod";
import { runWithSessionActor } from "../../db/requestSession";
import {
  AthenaTransportError,
  isAthenaPhotoIntakeEnabled,
  resolveStoredPhotoForIntake,
} from "../../modules/athena-transport/service";
import { createSupabaseStoredPhotoReader } from "../../modules/athena-transport/storageReader";
import { ApiError } from "../middleware/errorHandler";
import { requireAuthContext, requireOrgId, requirePermissions } from "../requestContext";

/**
 * POST /api/v1/athena/transport/stored-photo/resolve — storage-reader
 * endpoint for the #1581 stored-photo transport contract (dark behind
 * ATHENA_PHOTO_INTAKE_ENABLED, 404 while off).
 *
 * The body carries a stored-photo REFERENCE (bucket + org-scoped path +
 * content type + size) only. A user-supplied URL is never fetched (#870):
 * validateStoredPhotoRef rejects URLs/traversal/foreign-org prefixes
 * before any storage read, then the Supabase reader downloads by
 * reference and the actual JPEG bytes + extraction budget are
 * re-validated server-side.
 *
 * The response is metadata only — resolved flag, mime type, byte length.
 * Photo bytes/base64 and the storage path never return to the client;
 * extraction/chat consume the resolved input server-side. This endpoint
 * exists so web/staging proof can verify a stored reference resolves
 * before wiring it into a send, without probing 404s or leaking bytes.
 *
 * Mounted before databaseSession like /chat and material-intake (the
 * storage download must not hold the request-scoped RLS transaction);
 * no DB rows are read here.
 */

export const athenaStoredPhotoResolveSchema = z
  .object({
    bucket: z.string().trim().max(100),
    path: z.string().trim().max(512),
    contentType: z.string().trim().max(100),
    sizeBytes: z.number().int(),
  })
  .strict();

export const athenaTransportController = {
  async resolveStoredPhoto(req: Request, res: Response): Promise<void> {
    if (!isAthenaPhotoIntakeEnabled()) {
      throw new ApiError(404, `Route not found: ${req.method} ${req.path}`);
    }
    const auth = requireAuthContext(req);
    const orgId = requireOrgId(req);
    if (auth.orgId !== orgId) throw new ApiError(403, "Workspace access is required");
    // Same read bar as material intake: resolving a photo is the first
    // step toward draft pricing over Costbook supplier prices.
    requirePermissions(req, ["billing.read"]);
    const body = athenaStoredPhotoResolveSchema.parse(req.body ?? {});

    await runWithSessionActor(auth, async () => {
      try {
        const input = await resolveStoredPhotoForIntake(
          { orgId, userId: auth.userId },
          body,
          createSupabaseStoredPhotoReader(),
        );
        res.set("Cache-Control", "private, no-store");
        res.json({
          resolved: true,
          source: input.source,
          mimeType: input.mimeType,
          byteLength: Buffer.from(input.photoBase64, "base64").length,
        });
      } catch (error) {
        if (error instanceof AthenaTransportError) {
          const status = error.code === "photo_not_found" ? 404 : 400;
          throw new ApiError(status, error.message);
        }
        throw error;
      }
    });
  },
};
