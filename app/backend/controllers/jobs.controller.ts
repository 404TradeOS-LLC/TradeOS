import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { Request, Response } from "express";
import { z } from "zod";
import { prisma } from "../../db/client";
import { ApiError } from "../middleware/errorHandler";
import { requireAuthContext, requireOrgId, requirePermissions, requireRoles } from "../requestContext";
import { jobStatuses } from "../../domain/contracts";
import { jobAssignmentRoles, jobPriorities } from "../../modules/jobs/types";
import { JobsService } from "../../modules/jobs/service";

const service = new JobsService();

const uuidArray = z.array(z.guid()).optional();

const createJobSchema = z.object({
  projectId: z.guid(),
  customerId: z.guid(),
  serviceAddressId: z.guid(),
  title: z.string().trim().min(1),
  description: z.string().trim().optional(),
  jobType: z.string().trim().min(1),
  priority: z.enum(jobPriorities).optional(),
  scheduledStart: z.string().datetime().optional(),
  scheduledEnd: z.string().datetime().optional(),
  arrivalWindowStart: z.string().datetime().optional(),
  arrivalWindowEnd: z.string().datetime().optional(),
  estimatedDurationMinutes: z.coerce.number().int().positive().optional(),
  technicianIds: uuidArray,
  equipmentIds: uuidArray,
  overrideConflict: z.boolean().optional(),
  overrideReason: z.string().trim().optional(),
});

const convertAcceptedProposalSchema = z.object({
  serviceAddressId: z.guid(),
}).strict();

const updateJobSchema = z.object({
  projectId: z.guid().optional(),
  customerId: z.guid().optional(),
  serviceAddressId: z.guid().optional(),
  title: z.string().trim().min(1).optional(),
  description: z.string().trim().optional(),
  jobType: z.string().trim().min(1).optional(),
  priority: z.enum(jobPriorities).optional(),
  equipmentIds: uuidArray,
});

const scheduleSchema = z.object({
  scheduledStart: z.string().datetime(),
  scheduledEnd: z.string().datetime(),
  arrivalWindowStart: z.string().datetime().optional(),
  arrivalWindowEnd: z.string().datetime().optional(),
  estimatedDurationMinutes: z.coerce.number().int().positive().optional(),
  overrideConflict: z.boolean().optional(),
  overrideReason: z.string().trim().optional(),
  // DEV-22(c): rescheduling a dispatched job reverses its dispatch; the
  // caller must confirm the reversal explicitly.
  confirmDispatchReversal: z.boolean().optional(),
  expectedUpdatedAt: z.string().datetime().optional(),
});

const assignmentSchema = z.object({
  userId: z.guid(),
  assignmentRole: z.enum(jobAssignmentRoles),
  isLead: z.boolean().optional(),
  overrideConflict: z.boolean().optional(),
  overrideReason: z.string().trim().optional(),
});

const assignmentUpdateSchema = z.object({
  assignmentRole: z.enum(jobAssignmentRoles).optional(),
  isLead: z.boolean().optional(),
  overrideConflict: z.boolean().optional(),
  overrideReason: z.string().trim().optional(),
});

const reasonSchema = z.object({
  reason: z.string().trim().optional(),
});

// Transition endpoints (dispatch/start-travel/arrive/pause/resume/complete/
// cancel) accept the caller's last-read job revision so the service can
// reject a write that raced a newer change. Reopen extends this shape.
const transitionSchema = reasonSchema.extend({
  expectedUpdatedAt: z.string().datetime().optional(),
});

const reopenSchema = transitionSchema.extend({
  status: z.enum(["unscheduled", "scheduled"]).optional(),
});

// z.coerce.boolean() is `Boolean(value)` under the hood, so any nonempty
// query string - including the literal string "false" - coerces to `true`.
// `unassigned` needs a genuine assigned/unassigned/omitted tri-state (the
// dispatcher UI sends `unassigned=false` for "Assigned"), so it gets a
// strict parser instead: only the exact strings "true"/"false" are
// accepted, anything else fails validation (ZodError -> the existing
// centralized 400 handling), consistent with how the rest of this schema
// already rejects malformed values rather than silently coercing them.
const strictOptionalBooleanParam = z
  .enum(["true", "false"])
  .transform((value) => value === "true")
  .optional();

const listJobsQuerySchema = z.object({
  status: z.enum(jobStatuses).optional(),
  priority: z.enum(jobPriorities).optional(),
  projectId: z.guid().optional(),
  customerId: z.guid().optional(),
  technicianId: z.guid().optional(),
  scheduledFrom: z.string().datetime().optional(),
  scheduledTo: z.string().datetime().optional(),
  archived: strictOptionalBooleanParam,
  search: z.string().trim().optional(),
  unassigned: strictOptionalBooleanParam,
  needsAttention: strictOptionalBooleanParam,
  readyForInvoice: strictOptionalBooleanParam,
  page: z.coerce.number().int().positive().optional(),
  pageSize: z.coerce.number().int().positive().max(100).optional(),
});

const scheduleConflictsQuerySchema = z.object({
  technicianId: z.guid().optional(),
  scheduledFrom: z.string().datetime(),
  scheduledTo: z.string().datetime(),
});

const noteSchema = z
  .object({
    body: z.string().trim().min(1),
    // Offline outbox dedupe (dark, 2026-12-26): present only when the
    // field client flushes a note queued on-device. See
    // docs/field-offline-decision-packet-2026-12-26.md.
    clientMutationId: z.guid().optional(),
  })
  // A queued note is bounded by the on-device outbox (5,000 chars);
  // enforce the same bound server-side for the dedupe path only, so
  // the online note contract is unchanged.
  .refine((value) => !value.clientMutationId || value.body.length <= 5_000, {
    message: "Queued notes are limited to 5,000 characters",
    path: ["body"],
  });

function noteBodyHash(body: string): Buffer {
  return createHash("sha256").update(body, "utf8").digest();
}

/**
 * Dedupe scope check (audit finding, 2026-12-27): the unique key is
 * (orgId, clientMutationId), so a replayed id alone does not prove
 * this request is the same note. Returning the existing row without
 * verifying job, author, and body would silently drop a different
 * note that reused the id (the client removes it from the outbox as
 * "sent") and could hand one job's/author's note body to another.
 * A mismatch is a definitive refusal (409): the outbox parks the
 * entry for human review instead of retrying or discarding it. The
 * error deliberately carries none of the existing note's content.
 */
function assertNoteReplayMatches(
  existing: { entityType: string; entityId: string; authorUserId: string | null; body: string },
  expected: { jobId: string; authorUserId: string; body: string },
): void {
  const bodyMatches = timingSafeEqual(noteBodyHash(existing.body), noteBodyHash(expected.body));
  if (
    existing.entityType !== "job" ||
    existing.entityId !== expected.jobId ||
    existing.authorUserId !== expected.authorUserId ||
    !bodyMatches
  ) {
    throw new ApiError(
      409,
      "This saved note conflicts with a note already recorded. Review it before resending.",
    );
  }
}

export const jobsController = {
  async createFromAcceptedProposal(req: Request, res: Response) {
    const auth = requireAuthContext(req);
    const body = convertAcceptedProposalSchema.parse(req.body);
    res.json(await service.createFromAcceptedProposal({
      orgId: requireOrgId(req),
      actor: auth,
      proposalId: z.guid().parse(req.params.proposalId),
      serviceAddressId: body.serviceAddressId,
    }));
  },

  async create(req: Request, res: Response) {
    const auth = requireAuthContext(req);
    const body = createJobSchema.parse(req.body);
    res.status(201).json(
      await service.create({
        orgId: requireOrgId(req),
        actor: auth,
        projectId: body.projectId,
        customerId: body.customerId,
        serviceAddressId: body.serviceAddressId,
        title: body.title,
        description: body.description,
        jobType: body.jobType,
        priority: body.priority,
        scheduledStart: body.scheduledStart ? new Date(body.scheduledStart) : undefined,
        scheduledEnd: body.scheduledEnd ? new Date(body.scheduledEnd) : undefined,
        arrivalWindowStart: body.arrivalWindowStart ? new Date(body.arrivalWindowStart) : undefined,
        arrivalWindowEnd: body.arrivalWindowEnd ? new Date(body.arrivalWindowEnd) : undefined,
        estimatedDurationMinutes: body.estimatedDurationMinutes,
        technicianIds: body.technicianIds,
        equipmentIds: body.equipmentIds,
        overrideConflict: body.overrideConflict,
        overrideReason: body.overrideReason,
      })
    );
  },

  async list(req: Request, res: Response) {
    const auth = requireAuthContext(req);
    const query = listJobsQuerySchema.parse(req.query);
    res.json(
      await service.list({
        orgId: requireOrgId(req),
        auth,
        status: query.status,
        priority: query.priority,
        projectId: query.projectId,
        customerId: query.customerId,
        technicianId: query.technicianId,
        scheduledFrom: query.scheduledFrom ? new Date(query.scheduledFrom) : undefined,
        scheduledTo: query.scheduledTo ? new Date(query.scheduledTo) : undefined,
        archived: query.archived,
        search: query.search,
        unassigned: query.unassigned,
        needsAttention: query.needsAttention,
        readyForInvoice: query.readyForInvoice,
        page: query.page,
        pageSize: query.pageSize,
      })
    );
  },

  async dispatchSummary(req: Request, res: Response) {
    const auth = requireAuthContext(req);
    res.json(await service.getDispatchSummary(requireOrgId(req), auth));
  },

  async getById(req: Request, res: Response) {
    const auth = requireAuthContext(req);
    res.json(await service.getById(requireOrgId(req), req.params.jobId, auth));
  },

  async update(req: Request, res: Response) {
    const auth = requireAuthContext(req);
    const body = updateJobSchema.parse(req.body);
    res.json(
      await service.update(req.params.jobId, {
        orgId: requireOrgId(req),
        actor: auth,
        projectId: body.projectId,
        customerId: body.customerId,
        serviceAddressId: body.serviceAddressId,
        title: body.title,
        description: body.description,
        jobType: body.jobType,
        priority: body.priority,
        equipmentIds: body.equipmentIds,
      })
    );
  },

  async remove(req: Request, res: Response) {
    const auth = requireAuthContext(req);
    await service.archive(req.params.jobId, {
      orgId: requireOrgId(req),
      actor: auth,
    });
    res.status(204).send();
  },

  async schedule(req: Request, res: Response) {
    const auth = requireAuthContext(req);
    const body = scheduleSchema.parse(req.body);
    res.json(
      await service.schedule(req.params.jobId, {
        orgId: requireOrgId(req),
        actor: auth,
        scheduledStart: new Date(body.scheduledStart),
        scheduledEnd: new Date(body.scheduledEnd),
        arrivalWindowStart: body.arrivalWindowStart ? new Date(body.arrivalWindowStart) : undefined,
        arrivalWindowEnd: body.arrivalWindowEnd ? new Date(body.arrivalWindowEnd) : undefined,
        estimatedDurationMinutes: body.estimatedDurationMinutes,
        overrideConflict: body.overrideConflict,
        overrideReason: body.overrideReason,
        confirmDispatchReversal: body.confirmDispatchReversal,
        expectedUpdatedAt: body.expectedUpdatedAt ? new Date(body.expectedUpdatedAt) : undefined,
      })
    );
  },

  async reschedule(req: Request, res: Response) {
    const auth = requireAuthContext(req);
    const body = scheduleSchema.parse(req.body);
    res.json(
      await service.reschedule(req.params.jobId, {
        orgId: requireOrgId(req),
        actor: auth,
        scheduledStart: new Date(body.scheduledStart),
        scheduledEnd: new Date(body.scheduledEnd),
        arrivalWindowStart: body.arrivalWindowStart ? new Date(body.arrivalWindowStart) : undefined,
        arrivalWindowEnd: body.arrivalWindowEnd ? new Date(body.arrivalWindowEnd) : undefined,
        estimatedDurationMinutes: body.estimatedDurationMinutes,
        overrideConflict: body.overrideConflict,
        overrideReason: body.overrideReason,
        confirmDispatchReversal: body.confirmDispatchReversal,
        expectedUpdatedAt: body.expectedUpdatedAt ? new Date(body.expectedUpdatedAt) : undefined,
      })
    );
  },

  async dispatch(req: Request, res: Response) {
    const auth = requireAuthContext(req);
    const body = transitionSchema.parse(req.body);
    res.json(await service.dispatch(req.params.jobId, { orgId: requireOrgId(req), actor: auth, reason: body.reason, expectedUpdatedAt: body.expectedUpdatedAt ? new Date(body.expectedUpdatedAt) : undefined }));
  },

  async startTravel(req: Request, res: Response) {
    const auth = requireAuthContext(req);
    const body = transitionSchema.parse(req.body);
    res.json(await service.startTravel(req.params.jobId, { orgId: requireOrgId(req), actor: auth, reason: body.reason, expectedUpdatedAt: body.expectedUpdatedAt ? new Date(body.expectedUpdatedAt) : undefined }));
  },

  async arrive(req: Request, res: Response) {
    const auth = requireAuthContext(req);
    const body = transitionSchema.parse(req.body);
    res.json(await service.arrive(req.params.jobId, { orgId: requireOrgId(req), actor: auth, reason: body.reason, expectedUpdatedAt: body.expectedUpdatedAt ? new Date(body.expectedUpdatedAt) : undefined }));
  },

  async pause(req: Request, res: Response) {
    const auth = requireAuthContext(req);
    const body = transitionSchema.parse(req.body);
    res.json(await service.pause(req.params.jobId, { orgId: requireOrgId(req), actor: auth, reason: body.reason, expectedUpdatedAt: body.expectedUpdatedAt ? new Date(body.expectedUpdatedAt) : undefined }));
  },

  async resume(req: Request, res: Response) {
    const auth = requireAuthContext(req);
    const body = transitionSchema.parse(req.body);
    res.json(await service.resume(req.params.jobId, { orgId: requireOrgId(req), actor: auth, reason: body.reason, expectedUpdatedAt: body.expectedUpdatedAt ? new Date(body.expectedUpdatedAt) : undefined }));
  },

  async complete(req: Request, res: Response) {
    const auth = requireAuthContext(req);
    const body = transitionSchema.parse(req.body);
    res.json(await service.complete(req.params.jobId, { orgId: requireOrgId(req), actor: auth, reason: body.reason, expectedUpdatedAt: body.expectedUpdatedAt ? new Date(body.expectedUpdatedAt) : undefined }));
  },

  async cancel(req: Request, res: Response) {
    const auth = requireAuthContext(req);
    const body = transitionSchema.parse(req.body);
    res.json(await service.cancel(req.params.jobId, { orgId: requireOrgId(req), actor: auth, reason: body.reason, expectedUpdatedAt: body.expectedUpdatedAt ? new Date(body.expectedUpdatedAt) : undefined }));
  },

  async reopen(req: Request, res: Response) {
    const auth = requireAuthContext(req);
    const body = reopenSchema.parse(req.body);
    res.json(
      await service.reopen(req.params.jobId, {
        orgId: requireOrgId(req),
        actor: auth,
        reason: body.reason,
        status: body.status,
        expectedUpdatedAt: body.expectedUpdatedAt ? new Date(body.expectedUpdatedAt) : undefined,
      })
    );
  },

  async readyForInvoice(req: Request, res: Response) {
    const auth = requireAuthContext(req);
    const body = transitionSchema.parse(req.body);
    res.json(await service.readyForInvoice(req.params.jobId, { orgId: requireOrgId(req), actor: auth, reason: body.reason, expectedUpdatedAt: body.expectedUpdatedAt ? new Date(body.expectedUpdatedAt) : undefined }));
  },

  async listAssignments(req: Request, res: Response) {
    const auth = requireAuthContext(req);
    res.json(await service.listAssignments(req.params.jobId, requireOrgId(req), auth));
  },

  async addAssignment(req: Request, res: Response) {
    const auth = requireAuthContext(req);
    const body = assignmentSchema.parse(req.body);
    res.status(201).json(
      await service.addAssignment(req.params.jobId, {
        orgId: requireOrgId(req),
        actor: auth,
        userId: body.userId,
        assignmentRole: body.assignmentRole,
        isLead: body.isLead,
        overrideConflict: body.overrideConflict,
        overrideReason: body.overrideReason,
      })
    );
  },

  async updateAssignment(req: Request, res: Response) {
    const auth = requireAuthContext(req);
    const body = assignmentUpdateSchema.parse(req.body);
    res.json(
      await service.updateAssignment(req.params.jobId, req.params.assignmentId, {
        orgId: requireOrgId(req),
        actor: auth,
        assignmentRole: body.assignmentRole,
        isLead: body.isLead,
        overrideConflict: body.overrideConflict,
        overrideReason: body.overrideReason,
      })
    );
  },

  async removeAssignment(req: Request, res: Response) {
    const auth = requireAuthContext(req);
    const body = reasonSchema.parse(req.body);
    await service.removeAssignment(req.params.jobId, req.params.assignmentId, {
      orgId: requireOrgId(req),
      actor: auth,
      reason: body.reason,
    });
    res.status(204).send();
  },

  async acceptAssignment(req: Request, res: Response) {
    const auth = requireAuthContext(req);
    const body = reasonSchema.parse(req.body);
    res.json(
      await service.acceptAssignment(req.params.jobId, req.params.assignmentId, {
        orgId: requireOrgId(req),
        actor: auth,
        reason: body.reason,
      })
    );
  },

  async declineAssignment(req: Request, res: Response) {
    const auth = requireAuthContext(req);
    const body = reasonSchema.parse(req.body);
    res.json(
      await service.declineAssignment(req.params.jobId, req.params.assignmentId, {
        orgId: requireOrgId(req),
        actor: auth,
        reason: body.reason,
      })
    );
  },

  async listNotes(req: Request, res: Response) {
    requireRoles(req, ["owner", "admin", "dispatcher", "technician"]);
    const auth = requireAuthContext(req);
    await service.getById(requireOrgId(req), req.params.jobId, auth);
    res.json(
      await prisma.comment.findMany({
        where: { orgId: requireOrgId(req), entityType: "job", entityId: req.params.jobId },
        orderBy: { createdAt: "desc" },
      })
    );
  },

  async addNote(req: Request, res: Response) {
    // notes.write: owner/admin/dispatcher/technician; legacy viewer is
    // read-only and must not create notes (#1700).
    const auth = requirePermissions(req, ["notes.write"]);
    const body = noteSchema.parse(req.body);
    const orgId = requireOrgId(req);
    await service.getById(orgId, req.params.jobId, auth);
    // Idempotent replay: a flush whose response was lost retries with
    // the same clientMutationId and must land the note exactly once —
    // but only when job, author, and body all match the recorded
    // note (see assertNoteReplayMatches); a reused id with different
    // content is rejected, never silently treated as sent.
    if (body.clientMutationId) {
      const existing = await prisma.comment.findFirst({
        where: { orgId, clientMutationId: body.clientMutationId },
      });
      if (existing) {
        assertNoteReplayMatches(existing, {
          jobId: req.params.jobId,
          authorUserId: auth.userId,
          body: body.body,
        });
        res.status(200).json(existing);
        return;
      }
    }
    if (body.clientMutationId) {
      // Conflict-safe insert (#1732 late-bot P2): a plain create that
      // loses the (org_id, client_mutation_id) race raises P2002
      // inside the request-scoped transaction, leaving it aborted —
      // the follow-up winner read then fails instead of returning
      // the already-saved note, and the outbox parks it as a refusal.
      // INSERT ... ON CONFLICT DO NOTHING (createMany skipDuplicates,
      // same pattern as expenses) never aborts the transaction: a
      // concurrent winner is waited on, then read back and put
      // through the same replay scope check as the pre-flight.
      const inserted = await prisma.comment.createMany({
        data: [{
          id: randomUUID(),
          orgId,
          entityType: "job",
          entityId: req.params.jobId,
          body: body.body,
          authorUserId: auth.userId,
          clientMutationId: body.clientMutationId,
        }],
        skipDuplicates: true,
      });
      const recorded = await prisma.comment.findFirst({
        where: { orgId, clientMutationId: body.clientMutationId },
      });
      if (!recorded) {
        throw new ApiError(409, "This saved note could not be reconciled. Review it before resending.");
      }
      assertNoteReplayMatches(recorded, {
        jobId: req.params.jobId,
        authorUserId: auth.userId,
        body: body.body,
      });
      res.status(inserted.count > 0 ? 201 : 200).json(recorded);
      return;
    }
    res.status(201).json(
      await prisma.comment.create({
        data: {
          orgId,
          entityType: "job",
          entityId: req.params.jobId,
          body: body.body,
          authorUserId: auth.userId,
          clientMutationId: null,
        },
      })
    );
  },
};

export const scheduleController = {
  async list(req: Request, res: Response) {
    const auth = requireAuthContext(req);
    const query = listJobsQuerySchema.parse(req.query);
    res.json(
      await service.listSchedule({
        orgId: requireOrgId(req),
        auth,
        status: query.status,
        priority: query.priority,
        projectId: query.projectId,
        customerId: query.customerId,
        technicianId: query.technicianId,
        scheduledFrom: query.scheduledFrom ? new Date(query.scheduledFrom) : undefined,
        scheduledTo: query.scheduledTo ? new Date(query.scheduledTo) : undefined,
        archived: false,
        search: query.search,
        page: query.page,
        pageSize: query.pageSize,
      })
    );
  },

  async conflicts(req: Request, res: Response) {
    const auth = requireAuthContext(req);
    const query = scheduleConflictsQuerySchema.parse(req.query);
    res.json(
      await service.getScheduleConflicts({
        orgId: requireOrgId(req),
        actor: auth,
        technicianId: query.technicianId,
        scheduledFrom: new Date(query.scheduledFrom),
        scheduledTo: new Date(query.scheduledTo),
      })
    );
  },
};
