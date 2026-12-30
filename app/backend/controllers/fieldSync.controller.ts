import { Request, Response } from "express";
import { randomUUID, timingSafeEqual } from "crypto";
import { z } from "zod";
import { prisma } from "../../db/client";
import { ApiError } from "../middleware/errorHandler";
import { requireAuthContext, requireOrgId, requirePermissions, requireRoles } from "../requestContext";
import { hasPermission } from "../../domain";
import { ActivityTimelineService } from "../../modules/intelligence/service";
import { isFieldSyncReceiptEnabled } from "../../modules/field-sync/config";

/**
 * Field offline photo receipt + office review (dark, 2026-12-30).
 *
 * The phone queues downscaled photos in IndexedDB and flushes one per
 * request through the web server action, which uploads the bytes to
 * the private project-files bucket first, then posts the receipt
 * here. This controller is the dedupe/tenant authority:
 *
 * - Gate off (either flag, or production fence) = 404.
 * - Project (and job, when named) must belong to the session org;
 *   technicians additionally need an active assignment, mirroring
 *   field photo capture (assertFieldCaptureAccess precedent).
 * - Replay of (orgId, clientMutationId) verifies submitter, project,
 *   job, and content hash; a mismatch is a 409 the device parks for
 *   review — never a silent drop, never an overwrite. The error
 *   carries none of the existing record's content.
 * - A job that completed/cancelled/archived while the device was
 *   offline parks the receipt for office review with the photo
 *   preserved as a project file; nothing is dropped.
 * - Inserts use createMany skipDuplicates (ON CONFLICT DO NOTHING) so
 *   a concurrent replay never aborts the request-scoped transaction
 *   (the #1732 note-dedupe lesson).
 *
 * Office review decisions (apply / discard-with-reason) are
 * office-role only, audit-logged as activity events, and discard
 * never deletes the stored photo — it is evidence.
 */

const activityService = new ActivityTimelineService();

const MAX_PHOTO_BYTES = 4 * 1024 * 1024;

const photoReceiptSchema = z.object({
  clientMutationId: z.guid(),
  projectId: z.guid(),
  jobId: z.guid().optional(),
  label: z.string().trim().min(1).max(300),
  contentHash: z.string().regex(/^[0-9a-f]{64}$/),
  byteSize: z.number().int().positive().max(MAX_PHOTO_BYTES),
  mimeType: z
    .string()
    .regex(/^image\/[a-z0-9.+-]+$/i)
    .refine((value) => value.toLowerCase() !== "image/svg+xml", {
      message: "SVG photos are not accepted",
    }),
  fileName: z.string().trim().min(1).max(255),
  fileUrl: z.string().url(),
  storagePath: z.string().min(1),
  queuedAt: z.string().datetime(),
});

const reviewDecisionSchema = z
  .object({
    action: z.enum(["apply", "discard"]),
    reason: z.string().trim().max(1000).optional(),
  })
  .refine((value) => value.action !== "discard" || Boolean(value.reason?.trim()), {
    message: "Discarding a photo requires a reason. Photos are never auto-deleted.",
    path: ["reason"],
  });

// Same generated-object shape the project-files create path requires
// (audit finding 9): `<projectId>/<uuid>-<sanitized-name>` in the
// private bucket, with the matching Supabase object URL.
const GENERATED_PROJECT_FILE_OBJECT_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-[a-zA-Z0-9._-]+$/;

function assertStorageContainment(
  projectId: string,
  input: { fileUrl: string; storagePath: string },
): void {
  const reject = () => {
    throw new ApiError(400, "Project file storage location is not valid for this project.");
  };
  if (!input.storagePath.startsWith(`${projectId}/`)) reject();
  if (!GENERATED_PROJECT_FILE_OBJECT_PATTERN.test(input.storagePath.slice(projectId.length + 1))) {
    reject();
  }
  let url: URL;
  try {
    url = new URL(input.fileUrl);
  } catch {
    return reject();
  }
  const expectedPathnames = new Set([
    `/storage/v1/object/authenticated/project-files/${input.storagePath}`,
    `/storage/v1/object/public/project-files/${input.storagePath}`,
  ]);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !expectedPathnames.has(url.pathname)
  ) {
    reject();
  }
  const configuredOrigin = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (configuredOrigin) {
    try {
      if (new URL(configuredOrigin).origin !== url.origin) reject();
    } catch (error) {
      if (error instanceof ApiError) throw error;
    }
  }
}

function hashMatches(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  return left.length === right.length && timingSafeEqual(left, right);
}

type ReceiptRow = {
  id: string;
  submittedById: string;
  projectId: string;
  jobId: string | null;
  projectFileId: string | null;
  contentHash: string;
  status: string;
  parkedReason: string | null;
};

function assertReplayMatches(
  existing: ReceiptRow,
  expected: { submittedById: string; projectId: string; jobId: string | null; contentHash: string },
): void {
  if (
    existing.submittedById !== expected.submittedById ||
    existing.projectId !== expected.projectId ||
    existing.jobId !== expected.jobId ||
    !hashMatches(existing.contentHash, expected.contentHash)
  ) {
    throw new ApiError(
      409,
      "This saved photo conflicts with one the office already has. Review it before resending.",
    );
  }
}

function receiptResponse(row: ReceiptRow & { clientMutationId: string }, deduped: boolean) {
  return {
    id: row.id,
    clientMutationId: row.clientMutationId,
    projectFileId: row.projectFileId,
    status: row.status,
    parkedReason: row.parkedReason,
    deduped,
    // Device verdict vocabulary (field-sync-model): accepted/applied
    // confirm; parked stays on-device as evidence for office review.
    verdict: row.status === "parked" ? "parked" : row.status === "discarded" ? "discarded" : "accepted",
  };
}

async function assertCaptureAccess(req: Request, projectId: string, jobId?: string) {
  const auth = requireAuthContext(req);
  if (hasPermission(auth.role, "crm.write")) return auth;
  if (auth.role !== "technician") {
    throw new ApiError(403, "You do not have permission to perform this action");
  }
  const assignment = await prisma.jobAssignment.findFirst({
    where: {
      orgId: requireOrgId(req),
      userId: auth.userId,
      removedAt: null,
      declinedAt: null,
      // Archived jobs stay reachable: queued evidence for a job the
      // office archived while the phone was offline parks for office
      // review below instead of being refused (CodeRabbit #1787).
      job: { projectId, ...(jobId ? { id: jobId } : {}) },
    },
    select: { id: true },
  });
  if (!assignment) {
    throw new ApiError(403, "Technicians may only capture on jobs they are assigned to");
  }
  return auth;
}

export const fieldSyncController = {
  async receivePhoto(req: Request, res: Response) {
    if (!isFieldSyncReceiptEnabled()) throw new ApiError(404, "Not found");
    requirePermissions(req, ["crm.read"]);
    const orgId = requireOrgId(req);
    const input = photoReceiptSchema.parse(req.body);
    const auth = await assertCaptureAccess(req, input.projectId, input.jobId);

    const project = await prisma.project.findFirst({
      where: { id: input.projectId, orgId },
      select: { id: true },
    });
    if (!project) throw new ApiError(404, "Project not found");

    let job: { id: string; status: string; archivedAt: Date | null } | null = null;
    if (input.jobId) {
      job = await prisma.job.findFirst({
        where: { id: input.jobId, orgId, projectId: project.id },
        select: { id: true, status: true, archivedAt: true },
      });
      if (!job) throw new ApiError(404, "Job not found on this project");
    }

    const expected = {
      submittedById: auth.userId,
      projectId: project.id,
      jobId: job?.id ?? null,
      contentHash: input.contentHash,
    };

    const existing = await prisma.fieldSyncRecord.findFirst({
      where: { orgId, clientMutationId: input.clientMutationId },
    });
    if (existing) {
      assertReplayMatches(existing, expected);
      res.status(200).json(receiptResponse(existing, true));
      return;
    }

    assertStorageContainment(project.id, input);

    const targetGone =
      job !== null &&
      (job.archivedAt !== null || job.status === "completed" || job.status === "cancelled");
    const status = targetGone ? "parked" : "accepted";
    const parkedReason = targetGone
      ? `The job was ${job!.archivedAt ? "archived" : job!.status} while this photo was saved on the phone. The photo is preserved for office review.`
      : null;

    // Conflict-safe inserts: a concurrent flush of the same mutation
    // must not abort the request transaction (see header). The file
    // lands first so the receipt can reference the winning row.
    const fileId = randomUUID();
    await prisma.projectFile.createMany({
      data: [
        {
          id: fileId,
          orgId,
          clientMutationId: input.clientMutationId,
          contentHash: input.contentHash,
          projectId: project.id,
          fileType: "photo",
          fileUrl: input.fileUrl,
          fileName: input.fileName,
          storagePath: input.storagePath,
        },
      ],
      skipDuplicates: true,
    });
    const file = await prisma.projectFile.findFirst({
      where: { orgId, clientMutationId: input.clientMutationId },
      select: { id: true, projectId: true, contentHash: true },
    });
    if (!file || file.projectId !== project.id || !file.contentHash || !hashMatches(file.contentHash, input.contentHash)) {
      throw new ApiError(
        409,
        "This saved photo conflicts with one the office already has. Review it before resending.",
      );
    }

    await prisma.fieldSyncRecord.createMany({
      data: [
        {
          id: randomUUID(),
          orgId,
          submittedById: auth.userId,
          clientMutationId: input.clientMutationId,
          kind: "photo",
          projectId: project.id,
          jobId: job?.id ?? null,
          projectFileId: file.id,
          label: input.label,
          contentHash: input.contentHash,
          byteSize: input.byteSize,
          mimeType: input.mimeType,
          status,
          parkedReason,
          queuedAt: new Date(input.queuedAt),
        },
      ],
      skipDuplicates: true,
    });
    const recorded = await prisma.fieldSyncRecord.findFirst({
      where: { orgId, clientMutationId: input.clientMutationId },
    });
    if (!recorded) {
      throw new ApiError(409, "This saved photo could not be reconciled. Review it before resending.");
    }
    assertReplayMatches(recorded, expected);
    const deduped = recorded.projectFileId !== file.id || file.id !== fileId;

    if (!deduped) {
      await activityService.record({
        orgId,
        entityType: "project",
        entityId: project.id,
        eventType: status === "parked" ? "field_sync.photo_parked" : "field_sync.photo_received",
        title:
          status === "parked"
            ? `Field photo parked for office review: ${input.label}`
            : `Field photo received: ${input.label}`,
        actorUserId: auth.userId,
        metadata: {
          fieldSyncRecordId: recorded.id,
          projectFileId: file.id,
          jobId: job?.id ?? null,
          clientMutationId: input.clientMutationId,
          queuedAt: input.queuedAt,
        },
      });
    }

    res.status(deduped ? 200 : 201).json(receiptResponse(recorded, deduped));
  },

  async listOfficeReview(req: Request, res: Response) {
    if (!isFieldSyncReceiptEnabled()) throw new ApiError(404, "Not found");
    requireRoles(req, ["owner", "admin", "dispatcher", "estimator"]);
    const rows = await prisma.fieldSyncRecord.findMany({
      where: { orgId: requireOrgId(req), status: "parked" },
      orderBy: [{ queuedAt: "asc" }, { createdAt: "asc" }],
      take: 100,
    });
    res.json(
      rows.map((row) => ({
        id: row.id,
        clientMutationId: row.clientMutationId,
        kind: row.kind,
        label: row.label,
        projectId: row.projectId,
        jobId: row.jobId,
        projectFileId: row.projectFileId,
        queuedAt: row.queuedAt.toISOString(),
        reason: row.parkedReason ?? "Needs review.",
        discardRequiresReason: row.kind === "photo",
        // Office-accessible destination: /field rejects archived
        // jobs, which are exactly the parked receipts under review.
        href: `/projects/${encodeURIComponent(row.projectId)}`,
      })),
    );
  },

  async decideOfficeReview(req: Request, res: Response) {
    if (!isFieldSyncReceiptEnabled()) throw new ApiError(404, "Not found");
    const auth = requireRoles(req, ["owner", "admin", "dispatcher", "estimator"]);
    const orgId = requireOrgId(req);
    const input = reviewDecisionSchema.parse(req.body);
    const recordId = z.guid().parse(req.params.recordId);

    const record = await prisma.fieldSyncRecord.findFirst({
      where: { id: recordId, orgId },
    });
    if (!record) throw new ApiError(404, "Field review item not found");
    if (record.status !== "parked") {
      throw new ApiError(409, "Only parked items can be reviewed.");
    }

    // Status check inside the write: a concurrent decision matches
    // nothing and 409s before any audit event is recorded.
    const reviewedAt = new Date();
    const status = input.action === "apply" ? "applied" : "discarded";
    const { count } = await prisma.fieldSyncRecord.updateMany({
      where: { id: record.id, orgId, status: "parked" },
      data: {
        status,
        reviewedById: auth.userId,
        reviewedAt,
        discardReason: input.action === "discard" ? input.reason!.trim() : null,
      },
    });
    if (count === 0) throw new ApiError(409, "Only parked items can be reviewed.");

    await activityService.record({
      orgId,
      entityType: "project",
      entityId: record.projectId,
      eventType:
        input.action === "apply" ? "field_sync.review_applied" : "field_sync.review_discarded",
      title:
        input.action === "apply"
          ? `Field photo applied from office review: ${record.label}`
          : `Field photo discarded from office review: ${record.label}`,
      description: input.action === "discard" ? input.reason!.trim() : undefined,
      actorUserId: auth.userId,
      metadata: {
        fieldSyncRecordId: record.id,
        projectFileId: record.projectFileId,
        jobId: record.jobId,
        submittedById: record.submittedById,
        // Discard never deletes the stored photo; it stays on the
        // project as evidence with this decision as its audit trail.
        photoPreserved: true,
      },
    });

    res.json({ id: record.id, status, reviewedAt: reviewedAt.toISOString() });
  },
};
