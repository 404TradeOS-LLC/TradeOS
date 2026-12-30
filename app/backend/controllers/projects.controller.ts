import { Request, Response } from "express";
import { Prisma } from "../../generated/prisma/client";
import { z } from "zod";
import { prisma } from "../../db/client";
import { ApiError } from "../middleware/errorHandler";
import { requireAuthContext, requireOrgId, requirePermissions } from "../requestContext";
import { toEstimateDTO } from "../../modules/estimate-engine/service";
import { calculateInvoiceFinancials, toInvoicePaymentDTO } from "../../modules/invoices/presentation";
import { InvoicesService } from "../../modules/invoices/service";
import { ActivityTimelineService } from "../../modules/intelligence/service";
import { buildProjectIntake } from "../../modules/project-intake/service";
import { canTransitionProjectStatus, hasPermission, normalizeProjectStatus, projectStatuses, siteVisitVoiceNoteStatuses } from "../../domain";

// Lightweight CRUD for customers/projects. Not one of the 8 specified core
// modules — this is plumbing required so the Estimate Engine has a projectId
// to attach to, since estimates.project_id is not-null in the schema.

const activityService = new ActivityTimelineService();

function toProjectDTO<T extends { status: string; budgetAmount?: unknown; qualifiedAt?: Date | string | null }>(
  project: T
): Omit<T, "status" | "budgetAmount" | "qualifiedAt"> & {
  status: ReturnType<typeof normalizeProjectStatus>;
  budgetAmount: number | null;
  qualifiedAt: string | null;
} {
  return {
    ...project,
    status: normalizeProjectStatus(project.status),
    // Decimal serializes as a string in JSON; consumers get a number (or
    // null when no budget is recorded), never a string amount.
    budgetAmount: toNullableNumber(project.budgetAmount),
    qualifiedAt: project.qualifiedAt ? new Date(project.qualifiedAt).toISOString() : null,
  };
}

// Lead-qualification opportunity facts, shared by create/update/qualify.
// Budget is a contractor-recorded amount (never an estimate); timeline and
// source are short contractor-entered labels ("Spring 2026", "Referral").
const leadBudgetSchema = z.number().finite().min(0).max(999_999_999_999.99);
const leadTimelineSchema = z.string().trim().min(1).max(200);
const leadSourceSchema = z.string().trim().min(1).max(120);

const projectSchema = z.object({
  orgId: z.guid().optional(),
  customerId: z.guid().optional(),
  name: z.string().trim().min(1),
  jobType: z.string().optional(),
  siteAddress: z.string().optional(),
  simpleScope: z.string().optional(),
  regionId: z.guid().optional(),
  budgetAmount: leadBudgetSchema.optional(),
  timeline: leadTimelineSchema.optional(),
  source: leadSourceSchema.optional(),
});

const projectUpdateSchema = z.object({
  name: z.string().trim().min(1).optional(),
  jobType: z.string().optional(),
  siteAddress: z.string().optional(),
  simpleScope: z.string().optional(),
  regionId: z.guid().optional(),
  // Nullable so the opportunity card / Edit project can clear a recorded
  // value back to "not recorded"; omitted leaves it untouched.
  budgetAmount: leadBudgetSchema.nullable().optional(),
  timeline: leadTimelineSchema.nullable().optional(),
  source: leadSourceSchema.nullable().optional(),
  // Nullable so Edit project can unlink ("No customer linked"); a guid must
  // name a customer in the same organization (verified in update below).
  customerId: z.guid().nullable().optional(),
});

// Qualify Lead: optionally record/refresh the opportunity facts in the same
// call. qualifiedAt is always server-stamped; clients never supply it.
const projectQualifySchema = z.object({
  budgetAmount: leadBudgetSchema.nullable().optional(),
  timeline: leadTimelineSchema.nullable().optional(),
  source: leadSourceSchema.nullable().optional(),
});

const siteVisitDetailsSchema = z.object({
  arrivalAt: z.string().datetime().optional(),
  departureAt: z.string().datetime().optional(),
  gps: z.string().trim().optional(),
  customerNotes: z.string().trim().optional(),
  materialsNeeded: z.array(z.string().trim().min(1)).optional(),
  safetyNotes: z.array(z.string().trim().min(1)).optional(),
  punchList: z.array(z.string().trim().min(1)).optional(),
  voiceNoteStatus: z.enum(siteVisitVoiceNoteStatuses).optional(),
  // Schedule prep notes, preserved here when capture completes a scheduled
  // visit so finishing the visit never overwrites what was written to
  // prepare for it (the capture scope notes take over `notes`).
  prepNotes: z.string().trim().optional(),
  // ProjectFile ids uploaded during this visit's capture — the explicit
  // photo↔visit link (legacy rows without it stay project-level photos).
  photoFileIds: z.array(z.guid()).max(50).optional(),
  // Client-generated idempotency key for one capture submission: a retry
  // after a photo-upload failure (visit already saved) reuses the saved
  // visit instead of creating a duplicate.
  captureRequestKey: z.string().trim().min(8).max(128).optional(),
});

const siteVisitSchema = z.object({
  jobId: z.guid().optional(),
  // Planned instant for a future visit. Distinct from detailsJson.arrivalAt
  // (when the contractor actually arrived); null clears a schedule on update.
  scheduledAt: z.string().datetime().nullable().optional(),
  // Explicit Finish Visit submission. Distinguishes completing a visit
  // (notes/photos only is a valid capture) from a scheduling/prep edit;
  // the server stamps capturedAt, clients never supply the instant.
  complete: z.boolean().optional(),
  transcript: z.string().optional(),
  notes: z.string().optional(),
  detailsJson: siteVisitDetailsSchema.optional(),
  measurementsJson: z.record(z.string(), z.unknown()).optional(),
}).superRefine((input, ctx) => {
  const arrivalAt = input.detailsJson?.arrivalAt;
  const departureAt = input.detailsJson?.departureAt;
  if (arrivalAt && departureAt && Date.parse(departureAt) < Date.parse(arrivalAt)) {
    ctx.addIssue({ code: "custom", path: ["detailsJson", "departureAt"], message: "Departure must be at or after arrival." });
  }
});

const siteVisitUpdateSchema = siteVisitSchema;

// Org-wide scheduled-visits feed for calendar surfaces (#1401), analogous to
// the org task feed's dueFrom/dueTo window (#1396). Bounds are inclusive
// instants; callers convert an exclusive range end before querying.
const siteVisitListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).optional(),
  scheduledFrom: z.string().datetime().optional(),
  scheduledTo: z.string().datetime().optional(),
});

const projectFileSchema = z.object({
  fileType: z.string().min(1),
  fileUrl: z.string().url(),
  fileName: z.string().min(1),
  storagePath: z.string().optional(),
});

// Audit finding 9 (Step 5): project-file metadata create must not accept an
// arbitrary storagePath/fileUrl. Download/delete already refuse cross-project
// paths, but a stored arbitrary URL was rendered for legacy-shaped rows
// (stored-URL injection within the org). The only legitimate producers
// (Documents upload, intake photos in web/src/app/actions/projects.ts) always
// send the server-generated path `<projectId>/<uuid>-<sanitized-name>` in the
// declared private bucket plus its matching Supabase object URL, so create
// now requires exactly that shape for this project. No in-repo caller posts
// legacy URL-only metadata.
const GENERATED_PROJECT_FILE_OBJECT_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-[a-zA-Z0-9._-]+$/;

function assertProjectFileStorageContainment(
  projectId: string,
  input: { fileUrl: string; storagePath?: string }
): void {
  const reject = () => {
    throw new ApiError(400, "Project file storage location is not valid for this project.");
  };
  const { storagePath } = input;
  if (!storagePath || !storagePath.startsWith(`${projectId}/`)) reject();
  if (!GENERATED_PROJECT_FILE_OBJECT_PATTERN.test(storagePath!.slice(projectId.length + 1))) reject();

  let url: URL;
  try {
    url = new URL(input.fileUrl);
  } catch {
    return reject();
  }
  const expectedPathnames = new Set([
    `/storage/v1/object/authenticated/project-files/${storagePath}`,
    `/storage/v1/object/public/project-files/${storagePath}`,
  ]);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !url.hostname.endsWith(".supabase.co") ||
    !expectedPathnames.has(url.pathname)
  ) {
    reject();
  }
  // When the backend knows its Supabase origin, the URL must be that origin,
  // not merely some Supabase project.
  const configuredOrigin = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (configuredOrigin) {
    try {
      if (new URL(configuredOrigin).origin !== url.origin) reject();
    } catch (error) {
      if (error instanceof ApiError) throw error;
      // Unparseable configured origin: the shape checks above still apply.
    }
  }
}

// Combines whatever scope-bearing text exists for a project/site-visit into
// one string for buildProjectIntake()'s keyword classifier — simpleScope is
// the primary signal, but notes/transcript often contain trade-identifying
// detail simpleScope doesn't (e.g. "tear off and reroof" mentioned on-site).
// Field capture gate (audit finding 19): crm.write roles (owner/admin/
// dispatcher/estimator) capture anywhere in the org as before. A technician
// (raw role only — legacy viewer must not escalate) may capture photos /
// site visits only on a project where they hold an active assignment to a
// non-archived job (the named job when one is supplied). Scheduling stays
// with dispatch: callers reject schedule-only technician writes separately.
async function assertFieldCaptureAccess(req: Request, projectId: string, jobId?: string | null) {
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
      job: { projectId, archivedAt: null, ...(jobId ? { id: jobId } : {}) },
    },
    select: { id: true },
  });
  if (!assignment) {
    throw new ApiError(403, "Technicians may only capture on jobs they are assigned to");
  }
  return auth;
}

function buildIntakeScopeText(...parts: Array<string | null | undefined>): string {
  return parts.filter((part): part is string => Boolean(part && part.trim())).join(". ");
}

// The web app's SiteVisit.missingInfoJson contract predates buildProjectIntake()'s
// richer { field, reason, importance } shape and still expects plain strings
// (see web/src/lib/api.ts). Flatten to the human-readable reason here so the
// existing UI keeps working; the full structured breakdown is still available
// via intakeResultJson.missingInformation for any consumer that wants it.
function toMissingInfoStrings(missingInformation: ReturnType<typeof buildProjectIntake>["missingInformation"]): string[] {
  return missingInformation.map((item) => item.reason);
}

/**
 * Capture writes merge into the stored detailsJson instead of replacing it:
 * fields the simplified capture form no longer sends (arrival/departure,
 * GPS, customer/safety notes, prepNotes) stay readable on the record, and
 * photoFileIds accumulate across retries/edits instead of resetting.
 */
function mergeSiteVisitDetails(
  existing: Record<string, unknown> | null,
  input: Record<string, unknown> | undefined
): Record<string, unknown> | undefined {
  if (!existing && !input) return undefined;
  const merged: Record<string, unknown> = { ...(existing ?? {}), ...(input ?? {}) };
  const existingPhotos = Array.isArray(existing?.photoFileIds) ? existing.photoFileIds : [];
  const inputPhotos = Array.isArray(input?.photoFileIds) ? input.photoFileIds : [];
  if (existingPhotos.length > 0 || inputPhotos.length > 0) {
    merged.photoFileIds = [...new Set([...existingPhotos, ...inputPhotos])];
  }
  return merged;
}

const projectListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

export const projectsController = {
  async list(req: Request, res: Response) {
    requirePermissions(req, ["crm.read"]);
    const { limit } = projectListQuerySchema.parse(req.query);
    const rows = await prisma.project.findMany({
      where: { orgId: requireOrgId(req) },
      orderBy: { createdAt: "desc" },
      ...(limit !== undefined ? { take: limit } : {}),
    });
    res.json(rows.map((row) => toProjectDTO(row)));
  },
  async create(req: Request, res: Response) {
    requirePermissions(req, ["crm.write"]);
    const auth = requireAuthContext(req);
    const body = projectSchema.parse(req.body);
    // Same org-scope rule as update: a supplied customer must exist in this
    // organization, so a new project can never start linked to a foreign or
    // deleted customer.
    if (body.customerId) {
      const customer = await prisma.customer.findFirst({
        where: { id: body.customerId, orgId: requireOrgId(req), deletedAt: null },
      });
      if (!customer) throw new ApiError(404, `Customer ${body.customerId} not found`);
    }
    const project = await prisma.project.create({ data: { ...body, orgId: requireOrgId(req) } });
    await activityService.record({
      orgId: requireOrgId(req),
      entityType: "project",
      entityId: project.id,
      eventType: "project.created",
      title: `Project created: ${project.name}`,
      actorUserId: auth.userId,
    });
    res.status(201).json(toProjectDTO(project));
  },
  async getById(req: Request, res: Response) {
    requirePermissions(req, ["crm.read"]);
    const row = await prisma.project.findFirst({
      where: { id: req.params.id, orgId: requireOrgId(req) },
      include: {
        customer: true,
        estimates: { orderBy: { version: "desc" } },
        siteVisits: { orderBy: { createdAt: "desc" } },
        projectFiles: { orderBy: { createdAt: "desc" } },
        // Payload narrowing (lane-5 quality remainder): the project
        // workspace lists proposals/contracts by id/status/amount/dates
        // only — the drawn signature (up to 2MB/row), signer IP/UA, the
        // idempotency hash, contract terms and the immutable snapshot are
        // detail-page data served by the proposal/contract endpoints, so
        // they are not fetched here. The response mapping below restores
        // the omitted keys as null so existing consumers keep their shape.
        proposals: {
          orderBy: { createdAt: "desc" },
          omit: { signatureDataUrl: true, signatureIpReported: true, signatureUserAgentReported: true, idempotencyHash: true },
          include: { deliveries: { orderBy: { occurredAt: "desc" } } },
        },
        invoices: {
          orderBy: { createdAt: "desc" },
          include: {
            lineItems: { orderBy: { sortOrder: "asc" } },
            payments: {
              where: { status: "recorded" },
              orderBy: [{ paymentDate: "desc" }, { createdAt: "desc" }],
              include: { refunds: { where: { status: "succeeded" }, select: { amountCents: true, status: true } } },
            },
            deliveries: { orderBy: { occurredAt: "desc" } },
          },
        },
        contracts: {
          orderBy: { createdAt: "desc" },
          omit: { signatureDataUrl: true, signatureIpReported: true, signatureUserAgentReported: true, termsText: true, snapshotJson: true },
          include: { events: { orderBy: { occurredAt: "desc" } } },
        },
        changeOrders: { orderBy: { createdAt: "desc" }, include: { lineItems: { orderBy: { sortOrder: "asc" } } } },
        tasks: { orderBy: [{ status: "asc" }, { dueDate: "asc" }, { createdAt: "desc" }] },
        jobs: { orderBy: [{ archivedAt: "asc" }, { scheduledStart: "asc" }, { createdAt: "desc" }] },
      },
    });
    if (!row) throw new ApiError(404, `Project ${req.params.id} not found`);
    // Per-change-order billed/remaining amounts for the New invoice form
    // preview (Option A ledger): the form lists remaining amounts and marks
    // fully-billed change orders as excluded, so the preview matches what
    // the next invoice will actually bill.
    const changeOrderBilling = await new InvoicesService().getChangeOrderBillingRemaining(req.params.id, requireOrgId(req));
    const billingByChangeOrderId = new Map(changeOrderBilling.map((billing) => [billing.changeOrderId, billing]));
    // estimates carry Decimal fields, which Prisma/JSON serialize as strings —
    // normalize through the same DTO mapper the estimate-engine module uses so
    // every consumer of "an estimate" sees the same numeric shape.
    res.json({
      ...toProjectDTO(row),
      title: row.name,
      projectAddress: row.siteAddress,
      estimates: row.estimates.map(toEstimateDTO),
      siteVisits: (row.siteVisits ?? []).map((visit) => ({ ...visit, confidenceScore: toNullableNumber(visit.confidenceScore) })),
      // Keys omitted from the query above, restored as null (never the
      // stored values) so the payload shape is unchanged for consumers.
      proposals: (row.proposals ?? []).map((proposal) => ({
        ...proposal,
        signatureDataUrl: null,
        signatureIpReported: null,
        signatureUserAgentReported: null,
        idempotencyHash: null,
      })),
      contracts: (row.contracts ?? []).map((contract) => ({
        ...contract,
        signatureDataUrl: null,
        signatureIpReported: null,
        signatureUserAgentReported: null,
        termsText: null,
        snapshotJson: null,
      })),
      changeOrders: (row.changeOrders ?? []).map((changeOrder) => ({
        ...changeOrder,
        amount: toNullableNumber(changeOrder.amount) ?? 0,
        billedAmount: billingByChangeOrderId.get(changeOrder.id)?.billedAmount ?? 0,
        // `getChangeOrderBillingRemaining` maps over every change order on
        // this same project, so the map cannot miss: a missing row would
        // mean a change order appeared between the two reads, and the
        // fail-closed preview is $0 remaining (excluded), never the full
        // approved amount.
        remainingAmount: billingByChangeOrderId.get(changeOrder.id)?.remainingAmount ?? 0,
        lineItems: (changeOrder.lineItems ?? []).map((lineItem) => ({
          ...lineItem,
          quantity: toNullableNumber(lineItem.quantity) ?? 0,
          unitCost: toNullableNumber(lineItem.unitCost) ?? 0,
          lineCost: toNullableNumber(lineItem.lineCost) ?? 0,
        })),
      })),
      invoices: (row.invoices ?? []).map((invoice) => ({
        ...invoice,
        amount: toNullableNumber(invoice.amount) ?? 0,
        subtotal: toNullableNumber(invoice.subtotal) ?? toNullableNumber(invoice.amount) ?? 0,
        taxPct: toNullableNumber(invoice.taxPct) ?? 0,
        taxAmount: toNullableNumber(invoice.taxAmount) ?? 0,
        ...calculateInvoiceFinancials(invoice.amount, invoice.status, invoice.payments ?? []),
        payments: (invoice.payments ?? []).map(toInvoicePaymentDTO),
        percentComplete: toNullableNumber(invoice.percentComplete),
        lineItems: (invoice.lineItems ?? []).map((lineItem) => ({
          ...lineItem,
          quantity: toNullableNumber(lineItem.quantity) ?? 0,
          unitPrice: toNullableNumber(lineItem.unitPrice) ?? 0,
          lineTotal: toNullableNumber(lineItem.lineTotal) ?? 0,
        })),
      })),
      jobs: (row.jobs ?? []).map((job) => ({
        id: job.id,
        jobNumber: job.jobNumber,
        title: job.title,
        jobType: job.jobType,
        status: job.status,
        priority: job.priority,
        scheduledStart: job.scheduledStart?.toISOString() ?? null,
        scheduledEnd: job.scheduledEnd?.toISOString() ?? null,
        archivedAt: job.archivedAt?.toISOString() ?? null,
      })),
    });
  },
  async update(req: Request, res: Response) {
    requirePermissions(req, ["crm.write"]);
    const body = projectUpdateSchema.parse(req.body);
    const existing = await prisma.project.findFirst({ where: { id: req.params.id, orgId: requireOrgId(req) } });
    if (!existing) throw new ApiError(404, `Project ${req.params.id} not found`);
    // A linked customer must exist in this organization. Without this check
    // a guid from another tenant (or a deleted customer) would either link a
    // foreign customer or fail closed on the foreign key — both wrong.
    // `null` unlinks; `undefined` leaves the link untouched.
    if (body.customerId) {
      const customer = await prisma.customer.findFirst({
        where: { id: body.customerId, orgId: requireOrgId(req), deletedAt: null },
      });
      if (!customer) throw new ApiError(404, `Customer ${body.customerId} not found`);
    }
    res.json(toProjectDTO(await prisma.project.update({ where: { id: req.params.id }, data: body })));
  },
  // Qualify Lead: stamps qualifiedAt on the Project-backed lead (status is
  // untouched — lead -> estimating still happens on Site Visit capture /
  // estimate work). Idempotent: re-qualifying refreshes the opportunity
  // facts but keeps the original qualifiedAt and records no second event.
  async qualify(req: Request, res: Response) {
    requirePermissions(req, ["crm.write"]);
    const auth = requireAuthContext(req);
    const body = projectQualifySchema.parse(req.body ?? {});
    const existing = await prisma.project.findFirst({ where: { id: req.params.id, orgId: requireOrgId(req) } });
    if (!existing) throw new ApiError(404, `Project ${req.params.id} not found`);
    const currentStatus = normalizeProjectStatus(existing.status);
    if (currentStatus !== "lead" && currentStatus !== "estimating") {
      throw new ApiError(409, `Project ${req.params.id} cannot be qualified from status ${currentStatus}`);
    }
    const firstQualification = !existing.qualifiedAt;
    const project = await prisma.project.update({
      where: { id: req.params.id },
      data: {
        ...body,
        ...(firstQualification ? { qualifiedAt: new Date() } : {}),
      },
    });
    if (firstQualification) {
      await activityService.record({
        orgId: requireOrgId(req),
        entityType: "project",
        entityId: project.id,
        eventType: "project.lead_qualified",
        title: "Lead qualified",
        actorUserId: auth.userId,
        metadata: {
          budgetAmount: toNullableNumber(project.budgetAmount),
          timeline: project.timeline ?? null,
          source: project.source ?? null,
        },
      });
    }
    res.json(toProjectDTO(project));
  },
  async updateStatus(req: Request, res: Response) {
    requirePermissions(req, ["crm.write"]);
    const auth = requireAuthContext(req);
    const schema = z.object({
      status: z.enum(projectStatuses),
    });
    const { status } = schema.parse(req.body);
    const existing = await prisma.project.findFirst({ where: { id: req.params.id, orgId: requireOrgId(req) } });
    if (!existing) throw new ApiError(404, `Project ${req.params.id} not found`);
    const currentStatus = normalizeProjectStatus(existing.status);
    if (!canTransitionProjectStatus(currentStatus, status)) {
      throw new ApiError(409, `Project ${req.params.id} cannot transition from ${currentStatus} to ${status}`);
    }
    const project = await prisma.project.update({ where: { id: req.params.id }, data: { status } });
    await activityService.record({
      orgId: requireOrgId(req),
      entityType: "project",
      entityId: project.id,
      eventType: "project.status_changed",
      title: `Project status changed to ${status}`,
      actorUserId: auth.userId,
      metadata: { previousStatus: existing.status, nextStatus: status },
    });
    res.json(toProjectDTO(project));
  },
};

export const siteVisitsController = {
  // Org-wide scheduled site visits for calendar surfaces (#1401), analogous
  // to the org task feed (#1396): crm.read, org-scoped through the project
  // relation inside the existing auth/RLS session stack, bounded limit,
  // inclusive scheduledAt window. Only visits with a scheduled time are
  // returned — arrival actuals are never presented as appointments.
  // Captured visits keep their scheduled slot (like completed jobs on the
  // board); capturedAt rides along so the UI can label them honestly.
  async listByOrganization(req: Request, res: Response) {
    requirePermissions(req, ["crm.read"]);
    const query = siteVisitListQuerySchema.parse(req.query);
    const scheduledFrom = query.scheduledFrom ? new Date(query.scheduledFrom) : undefined;
    const scheduledTo = query.scheduledTo ? new Date(query.scheduledTo) : undefined;
    if (scheduledFrom && scheduledTo && scheduledTo < scheduledFrom) {
      throw new ApiError(400, "scheduledTo must be at or after scheduledFrom");
    }
    const visits = await prisma.siteVisit.findMany({
      where: {
        project: { orgId: requireOrgId(req) },
        scheduledAt: {
          not: null,
          ...(scheduledFrom ? { gte: scheduledFrom } : {}),
          ...(scheduledTo ? { lte: scheduledTo } : {}),
        },
      },
      select: {
        id: true,
        projectId: true,
        jobId: true,
        scheduledAt: true,
        capturedAt: true,
        project: {
          select: {
            id: true,
            name: true,
            status: true,
            customer: { select: { name: true } },
          },
        },
        job: { select: { id: true, title: true } },
      },
      orderBy: [{ scheduledAt: "asc" }, { id: "asc" }],
      take: query.limit ?? 100,
    });
    res.json(
      visits.map((visit) => ({
        id: visit.id,
        projectId: visit.projectId,
        jobId: visit.jobId,
        scheduledAt: visit.scheduledAt?.toISOString() ?? null,
        capturedAt: visit.capturedAt?.toISOString() ?? null,
        projectName: visit.project.name,
        projectStatus: normalizeProjectStatus(visit.project.status),
        customerName: visit.project.customer?.name ?? null,
        jobTitle: visit.job?.title ?? null,
      }))
    );
  },

  async listByProject(req: Request, res: Response) {
    requirePermissions(req, ["crm.read"]);
    const project = await prisma.project.findFirst({ where: { id: req.params.id, orgId: requireOrgId(req) } });
    if (!project) throw new ApiError(404, `Project ${req.params.id} not found`);

    const visits = await prisma.siteVisit.findMany({
      where: { projectId: project.id },
      orderBy: { createdAt: "desc" },
    });
    res.json(visits.map((visit) => ({ ...visit, confidenceScore: toNullableNumber(visit.confidenceScore) })));
  },

  async create(req: Request, res: Response) {
    requirePermissions(req, ["crm.read"]);
    const project = await prisma.project.findFirst({ where: { id: req.params.id, orgId: requireOrgId(req) } });
    if (!project) throw new ApiError(404, `Project ${req.params.id} not found`);

    const input = siteVisitSchema.parse(req.body);
    const auth = await assertFieldCaptureAccess(req, project.id, input.jobId);
    if (auth.role === "technician" && input.scheduledAt && !input.complete &&
        !input.detailsJson?.arrivalAt && !input.detailsJson?.departureAt &&
        !input.transcript?.trim() && !(input.measurementsJson && Object.keys(input.measurementsJson).length > 0)) {
      throw new ApiError(403, "Scheduling site visits requires dispatch access");
    }
    if (input.jobId) {
      const job = await prisma.job.findFirst({ where: { id: input.jobId, orgId: requireOrgId(req), projectId: project.id, archivedAt: null } });
      if (!job) throw new ApiError(404, `Job ${input.jobId} not found`);
    }
    // Idempotent capture retry: the visit is saved before its photos upload,
    // so a photo failure leaves a captured visit behind. The capture form
    // carries one captureRequestKey per submission; a retry with the same
    // key reuses (and refreshes) that visit instead of duplicating it.
    const captureRequestKey = input.detailsJson?.captureRequestKey;
    if (captureRequestKey) {
      const existing = await prisma.siteVisit.findFirst({
        where: {
          projectId: project.id,
          detailsJson: { path: ["captureRequestKey"], equals: captureRequestKey },
        },
      });
      if (existing) {
        const mergedNotes = input.notes ?? existing.notes;
        const mergedTranscript = input.transcript ?? existing.transcript;
        const mergedDetails = mergeSiteVisitDetails(asRecord(existing.detailsJson), input.detailsJson);
        const intakeResult = input.complete
          ? buildProjectIntake(buildIntakeScopeText(project.simpleScope, mergedNotes, mergedTranscript))
          : null;
        const reused = await prisma.siteVisit.update({
          where: { id: existing.id },
          data: {
            jobId: input.jobId ?? existing.jobId,
            transcript: mergedTranscript,
            notes: mergedNotes,
            detailsJson: toInputJson(mergedDetails),
            measurementsJson: toInputJson(
              input.measurementsJson
                ? { ...(asRecord(existing.measurementsJson) ?? {}), ...input.measurementsJson }
                : asRecord(existing.measurementsJson) ?? undefined
            ),
            ...(intakeResult
              ? {
                  aiQuestionsJson: toInputJson(intakeResult.followUpQuestions),
                  missingInfoJson: toInputJson(toMissingInfoStrings(intakeResult.missingInformation)),
                  confidenceScore: intakeResult.confidenceScore.score,
                  intakeResultJson: toInputJson(intakeResult),
                }
              : {}),
          },
        });
        res.status(200).json({ ...reused, confidenceScore: toNullableNumber(reused.confidenceScore) });
        return;
      }
    }
    const scheduledAt = input.scheduledAt ? new Date(input.scheduledAt) : null;
    const hasCaptureEvidence = Boolean(
      input.detailsJson?.arrivalAt ||
      input.detailsJson?.departureAt ||
      input.transcript?.trim() ||
      (input.measurementsJson && Object.keys(input.measurementsJson).length > 0)
    );
    // Scheduling a visit is not capturing one: it must not advance a lead to
    // estimating or fabricate intake analysis/confidence. Prep notes may
    // ride along without turning the plan into field evidence. Capture is
    // explicit (`complete`), evidenced, or an unscheduled legacy capture
    // create — never inferred from the scheduled time passing.
    const captured = Boolean(input.complete || hasCaptureEvidence || !scheduledAt);
    const scheduleOnly = !captured;
    const intakeResult = scheduleOnly
      ? null
      : buildProjectIntake(buildIntakeScopeText(project.simpleScope, input.notes, input.transcript));

    const visit = await prisma.siteVisit.create({
      data: {
        projectId: project.id,
        jobId: input.jobId,
        scheduledAt,
        capturedAt: captured ? new Date() : null,
        transcript: input.transcript,
        notes: input.notes,
        detailsJson: toInputJson(input.detailsJson),
        measurementsJson: toInputJson(input.measurementsJson),
        aiQuestionsJson: intakeResult ? toInputJson(intakeResult.followUpQuestions) : undefined,
        missingInfoJson: intakeResult ? toInputJson(toMissingInfoStrings(intakeResult.missingInformation)) : undefined,
        confidenceScore: intakeResult?.confidenceScore.score,
        intakeResultJson: intakeResult ? toInputJson(intakeResult) : undefined,
      },
    });

    // Technician capture must not write the project row (projects RLS is
    // operations-writer only); lead advancement stays with crm.write roles.
    if (intakeResult && auth.role !== "technician" && !project.jobType && intakeResult.trade) {
      await prisma.project.update({ where: { id: project.id }, data: { jobType: intakeResult.trade, status: "estimating" } });
    } else if (intakeResult && auth.role !== "technician" && normalizeProjectStatus(project.status) === "lead") {
      await prisma.project.update({ where: { id: project.id }, data: { status: "estimating" } });
    }

    await activityService.record({
      orgId: requireOrgId(req),
      entityType: "project",
      entityId: project.id,
      eventType: scheduleOnly ? "site_visit.scheduled" : "site_visit.created",
      title: scheduleOnly ? "Site visit scheduled" : "Site visit captured",
      description: input.notes ?? input.transcript ?? undefined,
      actorUserId: auth.userId,
      metadata: {
        siteVisitId: visit.id,
        scheduledAt: scheduledAt?.toISOString() ?? null,
        confidenceScore: toNullableNumber(visit.confidenceScore),
      },
    });

    res.status(201).json({ ...visit, confidenceScore: toNullableNumber(visit.confidenceScore) });
  },

  async update(req: Request, res: Response) {
    requirePermissions(req, ["crm.read"]);
    const existing = await prisma.siteVisit.findFirst({
      where: {
        id: req.params.siteVisitId,
        ...(req.params.id ? { projectId: req.params.id } : {}),
        project: { orgId: requireOrgId(req) },
      },
      include: { project: true },
    });
    if (!existing) throw new ApiError(404, `Site visit ${req.params.siteVisitId} not found`);

    const input = siteVisitUpdateSchema.parse(req.body);
    const captureAuth = await assertFieldCaptureAccess(req, existing.projectId, existing.jobId ?? input.jobId);
    if (captureAuth.role === "technician") {
      // Capture only: no rescheduling, no reassigning the visit to another job.
      const nextScheduled = input.scheduledAt === undefined ? existing.scheduledAt : input.scheduledAt ? new Date(input.scheduledAt) : null;
      if ((nextScheduled?.getTime() ?? null) !== (existing.scheduledAt?.getTime() ?? null)) {
        throw new ApiError(403, "Scheduling site visits requires dispatch access");
      }
      if (input.jobId && input.jobId !== existing.jobId) {
        throw new ApiError(403, "Technicians may only capture on jobs they are assigned to");
      }
    }
    if (input.jobId) {
      const job = await prisma.job.findFirst({
        where: { id: input.jobId, orgId: requireOrgId(req), projectId: existing.projectId, archivedAt: null },
      });
      if (!job) throw new ApiError(404, `Job ${input.jobId} not found`);
    }
    // Merge, never replace: a capture/edit that omits measurements or
    // details fields (the simplified form sends only scope + punch/materials)
    // must not erase what is already stored on the visit.
    const mergedMeasurements = (input.measurementsJson
      ? { ...(asRecord(existing.measurementsJson) ?? {}), ...input.measurementsJson }
      : asRecord(existing.measurementsJson) ?? undefined) as Record<string, unknown> | undefined;
    const mergedNotes = input.notes ?? existing.notes;
    const mergedTranscript = input.transcript ?? existing.transcript;
    let mergedDetails = mergeSiteVisitDetails(asRecord(existing.detailsJson), input.detailsJson);
    const mergedArrivalAt = typeof mergedDetails?.arrivalAt === "string" ? mergedDetails.arrivalAt : null;
    const mergedDepartureAt = typeof mergedDetails?.departureAt === "string" ? mergedDetails.departureAt : null;
    if (mergedArrivalAt && mergedDepartureAt && Date.parse(mergedDepartureAt) < Date.parse(mergedArrivalAt)) {
      throw new ApiError(400, "Departure must be at or after arrival.");
    }
    const scheduledAt = input.scheduledAt === undefined
      ? existing.scheduledAt
      : input.scheduledAt
        ? new Date(input.scheduledAt)
        : null;
    const hasCaptureEvidence = Boolean(
      mergedArrivalAt ||
      mergedDepartureAt ||
      mergedTranscript?.trim() ||
      (mergedMeasurements && Object.keys(mergedMeasurements).length > 0)
    );
    // Persisted completion state decides pending vs captured. A scheduled
    // visit stays pending past its appointment time until Finish Visit
    // (`complete: true`, notes/photos only included) or capture evidence
    // completes it; a prep-notes edit or reschedule leaves it pending.
    // Rows predating scheduling (no scheduledAt, no capturedAt) are legacy
    // captures and keep re-classifying on edit.
    const existingDetails = asRecord(existing.detailsJson);
    const hadCaptureEvidence = Boolean(
      existingDetails?.arrivalAt ||
      existingDetails?.departureAt ||
      existing.transcript?.trim() ||
      (asRecord(existing.measurementsJson) && Object.keys(asRecord(existing.measurementsJson) as object).length > 0)
    );
    const wasCaptured = Boolean(
      existing.capturedAt || hadCaptureEvidence || existing.confidenceScore != null || existing.intakeResultJson || !existing.scheduledAt
    );
    const captured = Boolean(wasCaptured || input.complete || hasCaptureEvidence);
    // Completing a scheduled visit: its `notes` held schedule prep notes.
    // Capture scope notes take over `notes`, so preserve the prep text in
    // detailsJson.prepNotes instead of overwriting it. A prep-notes edit
    // (not captured) and an edit of an already-captured visit leave this
    // alone — the first is still prep, the second already preserved it.
    if (
      captured &&
      !wasCaptured &&
      existing.notes?.trim() &&
      input.notes !== undefined &&
      input.notes !== existing.notes &&
      !mergedDetails?.prepNotes
    ) {
      mergedDetails = { ...(mergedDetails ?? {}), prepNotes: existing.notes };
    }
    const scheduleOnly = !captured;
    const intakeResult = scheduleOnly
      ? null
      : buildProjectIntake(buildIntakeScopeText(existing.project.simpleScope, mergedNotes, mergedTranscript));

    const updated = await prisma.siteVisit.update({
      where: { id: existing.id },
      data: {
        jobId: input.jobId ?? existing.jobId,
        scheduledAt,
        ...(captured && !wasCaptured ? { capturedAt: new Date() } : {}),
        transcript: mergedTranscript,
        notes: mergedNotes,
        detailsJson: toInputJson(mergedDetails),
        measurementsJson: toInputJson(mergedMeasurements),
        ...(intakeResult
          ? {
              aiQuestionsJson: toInputJson(intakeResult.followUpQuestions),
              missingInfoJson: toInputJson(toMissingInfoStrings(intakeResult.missingInformation)),
              confidenceScore: intakeResult.confidenceScore.score,
              intakeResultJson: toInputJson(intakeResult),
            }
          : {}),
      },
    });

    // Completing a previously schedule-only visit is the capture moment:
    // advance the lead and emit the captured milestone CRM keys on, exactly
    // as a direct capture create does.
    const completedScheduledVisit = Boolean(!wasCaptured && captured && intakeResult);
    if (completedScheduledVisit && intakeResult && captureAuth.role !== "technician") {
      if (!existing.project.jobType && intakeResult.trade) {
        await prisma.project.update({ where: { id: existing.projectId }, data: { jobType: intakeResult.trade, status: "estimating" } });
      } else if (normalizeProjectStatus(existing.project.status) === "lead") {
        await prisma.project.update({ where: { id: existing.projectId }, data: { status: "estimating" } });
      }
      const auth = requireAuthContext(req);
      await activityService.record({
        orgId: requireOrgId(req),
        entityType: "project",
        entityId: existing.projectId,
        eventType: "site_visit.created",
        title: "Site visit captured",
        description: mergedNotes ?? mergedTranscript ?? undefined,
        actorUserId: auth.userId,
        metadata: { siteVisitId: existing.id, scheduledAt: scheduledAt?.toISOString() ?? null, confidenceScore: toNullableNumber(updated.confidenceScore) },
      });
    }

    if (input.scheduledAt !== undefined && !completedScheduledVisit) {
      const auth = requireAuthContext(req);
      await activityService.record({
        orgId: requireOrgId(req),
        entityType: "project",
        entityId: existing.projectId,
        eventType: "site_visit.rescheduled",
        title: scheduledAt ? "Site visit rescheduled" : "Site visit schedule cleared",
        actorUserId: auth.userId,
        metadata: { siteVisitId: existing.id, scheduledAt: scheduledAt?.toISOString() ?? null },
      });
    }

    res.json({ ...updated, confidenceScore: toNullableNumber(updated.confidenceScore) });
  },
};

export const projectFilesController = {
  async listByProject(req: Request, res: Response) {
    requirePermissions(req, ["crm.read"]);
    const project = await prisma.project.findFirst({ where: { id: req.params.id, orgId: requireOrgId(req) } });
    if (!project) throw new ApiError(404, `Project ${req.params.id} not found`);

    res.json(await prisma.projectFile.findMany({ where: { projectId: project.id }, orderBy: { createdAt: "desc" } }));
  },

  async create(req: Request, res: Response) {
    requirePermissions(req, ["crm.read"]);
    const project = await prisma.project.findFirst({ where: { id: req.params.id, orgId: requireOrgId(req) } });
    if (!project) throw new ApiError(404, `Project ${req.params.id} not found`);

    const input = projectFileSchema.parse(req.body);
    const auth = await assertFieldCaptureAccess(req, project.id);
    if (auth.role === "technician" && input.fileType !== "photo" && !input.fileType.startsWith("image/")) {
      throw new ApiError(403, "Technicians may only upload photos on assigned jobs");
    }
    assertProjectFileStorageContainment(project.id, input);
    const file = await prisma.projectFile.create({
      data: {
        projectId: project.id,
        ...input,
      },
    });
    await activityService.record({
      orgId: requireOrgId(req),
      entityType: file.fileType.startsWith("image") ? "photo" : "document",
      entityId: file.id,
      eventType: "project_file.uploaded",
      title: `File uploaded: ${file.fileName}`,
      actorUserId: auth.userId,
      metadata: { projectId: project.id, storagePath: file.storagePath, fileType: file.fileType },
    });
    res.status(201).json(file);
  },

  async remove(req: Request, res: Response) {
    requirePermissions(req, ["crm.write"]);
    const project = await prisma.project.findFirst({ where: { id: req.params.id, orgId: requireOrgId(req) } });
    if (!project) throw new ApiError(404, `Project ${req.params.id} not found`);

    const file = await prisma.projectFile.findFirst({
      where: {
        id: req.params.fileId,
        projectId: project.id,
      },
    });
    if (!file) throw new ApiError(404, `Project file ${req.params.fileId} not found`);

    await prisma.projectFile.delete({ where: { id: file.id } });
    res.status(204).send();
  },
};

function toNullableNumber(value: unknown) {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") return value;
  if (typeof value === "string") return Number(value);
  if (typeof value === "object" && value && "toString" in value) return Number(String(value));
  return null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function toInputJson(value: unknown) {
  return value as Prisma.InputJsonValue | undefined;
}
