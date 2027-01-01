import { Request, Response } from "express";
import { z } from "zod";
import { isValidSignatureDataUrl } from "../../modules/proposals/signatureValidation";
import { TransactionalProposalsService } from "../../modules/athena-events/transactionalPublishers";
import { requireAuthContext, requireOrgId, requirePermissions } from "../requestContext";
import { commaSeparatedEnum, strictOptionalBoolean } from "../queryParams";
import { proposalStatuses } from "../../domain";
import { sanitizeDownloadFilename } from "../../modules/documents/format";
import { paymentTermsSchema } from "./paymentTerms.controller";
import { nonnegativeMoney } from "../moneySchemas";

const service = new TransactionalProposalsService();

export const proposalListQueueQuerySchema = z.object({
  status: commaSeparatedEnum(z.enum(proposalStatuses)),
  sent: strictOptionalBoolean,
  viewed: strictOptionalBoolean,
  unsigned: strictOptionalBoolean,
  staleBefore: z.string().datetime().optional(),
  updatedAfter: z.string().datetime().optional(),
  updatedBefore: z.string().datetime().optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
  cursor: z.string().optional(),
}).strict();

// Audit lane 06 F14: proposal prices accepted negatives (and any
// fractional cent). Prices are cent-exact and nonnegative; a range
// whose low exceeds its high is refused when both are supplied.
const proposalPrice = nonnegativeMoney.max(999_999_999_999.99).nullable().optional();
function refinePriceRange(
  value: { priceLow?: number | null; priceHigh?: number | null },
  ctx: z.RefinementCtx,
) {
  if (value.priceLow != null && value.priceHigh != null && value.priceLow > value.priceHigh) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["priceLow"], message: "priceLow must not exceed priceHigh" });
  }
}

const estimatorOverrideSchema = z.union([
  z.object({ suppressed: z.literal(true) }).strict(),
  z.object({
    name: z.string().trim().min(1).max(200),
    mobile: z.string().trim().max(50).nullable().optional(),
    email: z.string().trim().max(320).nullable().optional(),
  }).strict(),
]).nullable().optional();

export const proposalCreateSchema = z.object({
  estimateId: z.guid().optional(),
  projectId: z.guid().optional(),
  companyName: z.string().optional(),
  showLineItemDetail: z.boolean().optional(),
  scopeOfWork: z.string().optional(),
  assumptions: z.string().optional(),
  exclusions: z.string().optional(),
  timeline: z.string().optional(),
  priceLow: proposalPrice,
  priceHigh: proposalPrice,
  finalPrice: proposalPrice,
  paymentScheduleJson: z.unknown().optional(),
  estimatorOverride: estimatorOverrideSchema,
  paymentTerms: paymentTermsSchema.nullable().optional(),
  termsAndConditions: z.string().optional(),
  // DES-10 Status Check: the contractor explicitly confirmed on the Status
  // Check screen that no proposal for this project and estimate was present
  // in the loaded list, then created again. Recorded as an activity event
  // on a fresh create; excluded from the idempotency hash in the service.
  confirmedNoMatch: z.boolean().optional(),
}).strict().superRefine((value, ctx) => {
  if (!value.estimateId && !value.projectId) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["estimateId"], message: "Either estimateId or projectId is required" });
  }
  refinePriceRange(value, ctx);
});

export const proposalUpdateSchema = z.object({
  companyName: z.string().optional(),
  showLineItemDetail: z.boolean().optional(),
  scopeOfWork: z.string().optional(),
  assumptions: z.string().optional(),
  exclusions: z.string().optional(),
  timeline: z.string().optional(),
  priceLow: proposalPrice,
  priceHigh: proposalPrice,
  finalPrice: proposalPrice,
  paymentScheduleJson: z.unknown().optional(),
  estimatorOverride: estimatorOverrideSchema,
  paymentTerms: paymentTermsSchema.nullable().optional(),
  termsAndConditions: z.string().optional(),
  // Optimistic concurrency: the revision the editor rendered. The
  // service refuses a stale save with 409 proposal_revision_conflict.
  expectedUpdatedAt: z.string().datetime().optional(),
}).strict().superRefine(refinePriceRange);

const offlineAcceptanceSchema = z.object({
  channel: z.enum(["in_person", "phone", "signed_document"]),
  note: z.string().trim().min(10).max(500),
  confirmed: z.literal(true),
  expectedUpdatedAt: z.string().datetime().optional(),
}).strict();

// Lifecycle transitions (send/resend/decline) accept the revision the
// staff page rendered (#1728): a stale token refuses with 409
// proposal_revision_conflict instead of transitioning over another
// writer's edit, and the response revision is then safe for the
// mounted editor to adopt. Omitted keeps the previous behavior.
const lifecycleSchema = z.object({
  expectedUpdatedAt: z.string().datetime().optional(),
}).strict();

// Beta fix-list item #7 (first slice): staff acceptance of a sent/viewed
// proposal requires the customer's printed name plus a drawn signature,
// the same record the governed portal path writes (DES-10-F7). A typed
// name alone is not attributable, so the signature must be a base64
// raster image that decodes to bytes starting with the magic bytes of
// the declared type (see modules/proposals/signatureValidation.ts). The
// signer email is re-derived server-side from the linked customer
// record, never a request value.
const acceptProposalSchema = z.object({
  expectedUpdatedAt: z.string().datetime().optional(),
  signerName: z.string().trim().min(1).max(200),
  signatureDataUrl: z
    .string()
    .max(2_000_000)
    .refine(isValidSignatureDataUrl, { message: "A drawn signature is required" }),
}).strict();

// DES-10-F8: Copperline proposal sections 03 (selections) and 04
// (allowances). Statuses mirror the Figma badges: ACTION REQUIRED and
// CONFIRMED. Due dates arrive as ISO datetimes; the web forms convert a
// date-picker value before sending.
const selectionStatusSchema = z.enum(["action_required", "confirmed"]);

// Optimistic concurrency for child writes: the proposal revision the
// staff editor rendered. A stale token refuses with 409
// proposal_revision_conflict; the response carries proposalUpdatedAt
// (the parent revision after the bump) for the editor to adopt.
const childExpectedUpdatedAt = z.string().datetime().optional();

const createSelectionSchema = z.object({
  label: z.string().trim().min(1).max(120),
  detail: z.string().trim().max(500).nullable().optional(),
  status: selectionStatusSchema.optional(),
  dueDate: z.string().datetime().nullable().optional(),
  expectedUpdatedAt: childExpectedUpdatedAt,
}).strict();

const updateSelectionSchema = z.object({
  label: z.string().trim().min(1).max(120).optional(),
  detail: z.string().trim().max(500).nullable().optional(),
  status: selectionStatusSchema.optional(),
  dueDate: z.string().datetime().nullable().optional(),
  expectedUpdatedAt: childExpectedUpdatedAt,
}).strict();

const deleteChildSchema = z.object({
  expectedUpdatedAt: childExpectedUpdatedAt,
}).strict();

export const proposalCreateAllowanceSchema = z.object({
  description: z.string().trim().min(1).max(200),
  amount: nonnegativeMoney,
  expectedUpdatedAt: childExpectedUpdatedAt,
}).strict();

export const proposalUpdateAllowanceSchema = z.object({
  description: z.string().trim().min(1).max(200).optional(),
  amount: nonnegativeMoney.optional(),
  expectedUpdatedAt: childExpectedUpdatedAt,
}).strict();

export const proposalsController = {
  async listByProject(req: Request, res: Response) {
    requirePermissions(req, ["billing.read"]);
    res.json(await service.listByProject(req.params.projectId, requireOrgId(req)));
  },
  async listOrganizationQueue(req: Request, res: Response) {
    requirePermissions(req, ["billing.read"]);
    const query = proposalListQueueQuerySchema.parse(req.query);
    res.json(
      await service.listOrganizationQueue({
        orgId: requireOrgId(req),
        statuses: query.status,
        sent: query.sent,
        viewed: query.viewed,
        unsigned: query.unsigned,
        staleBefore: query.staleBefore,
        updatedAfter: query.updatedAfter,
        updatedBefore: query.updatedBefore,
        limit: query.limit,
        cursor: query.cursor,
      })
    );
  },
  async getById(req: Request, res: Response) {
    requirePermissions(req, ["billing.read"]);
    res.json(await service.getById(req.params.id, requireOrgId(req)));
  },
  async previewProjectDraft(req: Request, res: Response) {
    requirePermissions(req, ["billing.read"]);
    res.json(await service.previewProjectDraft(req.params.projectId, requireOrgId(req), req.query.companyName?.toString()));
  },
  async create(req: Request, res: Response) {
    requirePermissions(req, ["documents.manage"]);
    const input = { ...proposalCreateSchema.parse(req.body), orgId: requireOrgId(req) };
    const rawIdempotencyKey = req.headers["idempotency-key"];
    // Keep older web bundles and external clients working during independent
    // web/API deployments. First-party forms always send a key; unkeyed legacy
    // creates retain the original non-idempotent behavior.
    if (rawIdempotencyKey === undefined) {
      res.status(201).json(await service.create(input));
      return;
    }
    const idempotencyKey = z.guid().parse(rawIdempotencyKey);
    const result = await service.createWithIdempotency(input, idempotencyKey);
    res.setHeader("Idempotency-Replayed", result.replayed ? "true" : "false");
    res.status(result.replayed ? 200 : 201).json(result.proposal);
  },
  async update(req: Request, res: Response) {
    requirePermissions(req, ["documents.manage"]);
    res.json(await service.update(req.params.id, proposalUpdateSchema.parse(req.body), requireOrgId(req)));
  },
  async getPdf(req: Request, res: Response) {
    requirePermissions(req, ["billing.read"]);
    // Staff cover options: includeCover=true|false and a stored
    // reference coverProjectId+coverFileId only — never a URL (#870).
    const coverQuery = z.object({
      disposition: z.string().optional(),
      includeCover: z.enum(["true", "false"]).optional(),
      coverProjectId: z.string().min(1).max(200).optional(),
      coverFileId: z.string().min(1).max(200).optional(),
    }).strict().parse(req.query);
    if (Boolean(coverQuery.coverProjectId) !== Boolean(coverQuery.coverFileId)) {
      throw new z.ZodError([{ code: "custom", path: ["coverFileId"], message: "coverProjectId and coverFileId must be sent together" }]);
    }
    const doc = await service.getPdf(req.params.id, requireOrgId(req), {
      includeCover: coverQuery.includeCover === undefined ? undefined : coverQuery.includeCover === "true",
      coverImageRef: coverQuery.coverProjectId && coverQuery.coverFileId
        ? { projectId: coverQuery.coverProjectId, fileId: coverQuery.coverFileId }
        : undefined,
    });
    res.setHeader("Content-Type", doc.contentType);
    const disposition = req.query.disposition === "inline" ? "inline" : "attachment";
    res.setHeader("Content-Disposition", `${disposition}; filename="${sanitizeDownloadFilename(doc.filename)}"`);
    res.send(doc.buffer);
  },
  async listSelections(req: Request, res: Response) {
    requirePermissions(req, ["billing.read"]);
    res.json(await service.listSelections(req.params.id, requireOrgId(req)));
  },
  async createSelection(req: Request, res: Response) {
    requirePermissions(req, ["documents.manage"]);
    const input = createSelectionSchema.parse(req.body);
    res.status(201).json(await service.createSelection(req.params.id, input, requireOrgId(req)));
  },
  async updateSelection(req: Request, res: Response) {
    requirePermissions(req, ["documents.manage"]);
    const input = updateSelectionSchema.parse(req.body);
    res.json(await service.updateSelection(req.params.selectionId, req.params.id, input, requireOrgId(req)));
  },
  async deleteSelection(req: Request, res: Response) {
    requirePermissions(req, ["documents.manage"]);
    const { expectedUpdatedAt } = deleteChildSchema.parse(req.body ?? {});
    // 200 (not 204): the body carries the parent proposal's new revision
    // so the staff editor can adopt it after its own child change.
    res.json(await service.deleteSelection(req.params.selectionId, req.params.id, requireOrgId(req), expectedUpdatedAt));
  },
  async listAllowances(req: Request, res: Response) {
    requirePermissions(req, ["billing.read"]);
    res.json(await service.listAllowances(req.params.id, requireOrgId(req)));
  },
  async createAllowance(req: Request, res: Response) {
    requirePermissions(req, ["documents.manage"]);
    const input = proposalCreateAllowanceSchema.parse(req.body);
    res.status(201).json(await service.createAllowance(req.params.id, input, requireOrgId(req)));
  },
  async updateAllowance(req: Request, res: Response) {
    requirePermissions(req, ["documents.manage"]);
    const input = proposalUpdateAllowanceSchema.parse(req.body);
    res.json(await service.updateAllowance(req.params.allowanceId, req.params.id, input, requireOrgId(req)));
  },
  async deleteAllowance(req: Request, res: Response) {
    requirePermissions(req, ["documents.manage"]);
    const { expectedUpdatedAt } = deleteChildSchema.parse(req.body ?? {});
    res.json(await service.deleteAllowance(req.params.allowanceId, req.params.id, requireOrgId(req), expectedUpdatedAt));
  },
  async send(req: Request, res: Response) {
    requirePermissions(req, ["documents.manage"]);
    const { expectedUpdatedAt } = lifecycleSchema.parse(req.body ?? {});
    res.json(await service.send(req.params.id, requireOrgId(req), requireAuthContext(req).userId, expectedUpdatedAt));
  },
  async resend(req: Request, res: Response) {
    requirePermissions(req, ["documents.manage"]);
    const { expectedUpdatedAt } = lifecycleSchema.parse(req.body ?? {});
    res.json(await service.resend(req.params.id, requireOrgId(req), requireAuthContext(req).userId, expectedUpdatedAt));
  },
  async markViewed(req: Request, res: Response) {
    requirePermissions(req, ["documents.manage"]);
    res.json(await service.markViewed(req.params.id, requireOrgId(req), requireAuthContext(req).userId));
  },
  async accept(req: Request, res: Response) {
    requirePermissions(req, ["documents.manage"]);
    const { signerName, signatureDataUrl, expectedUpdatedAt } = acceptProposalSchema.parse(req.body);
    res.json(await service.accept(req.params.id, requireOrgId(req), requireAuthContext(req).userId, { signerName, signatureDataUrl, expectedUpdatedAt }));
  },
  async acceptOffline(req: Request, res: Response) {
    requirePermissions(req, ["documents.manage"]);
    const { channel, note, expectedUpdatedAt } = offlineAcceptanceSchema.parse(req.body);
    res.json(await service.acceptOffline(
      req.params.id, { channel, note, expectedUpdatedAt }, requireOrgId(req), requireAuthContext(req).userId
    ));
  },
  async reject(req: Request, res: Response) {
    requirePermissions(req, ["documents.manage"]);
    const { expectedUpdatedAt } = lifecycleSchema.parse(req.body ?? {});
    res.json(await service.reject(req.params.id, requireOrgId(req), requireAuthContext(req).userId, expectedUpdatedAt));
  },
  async duplicate(req: Request, res: Response) {
    requirePermissions(req, ["documents.manage"]);
    res.status(201).json(await service.duplicate(req.params.id, requireOrgId(req)));
  },
};
