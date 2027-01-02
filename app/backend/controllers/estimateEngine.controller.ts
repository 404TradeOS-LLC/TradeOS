import { Request, Response } from "express";
import { prisma } from "../../db/client";
import { ApiError } from "../middleware/errorHandler";
import { sanitizeDownloadFilename } from "../../modules/documents/format";
import { buildEstimateMaterialsList } from "../../modules/estimate-engine/materials-list";
import { renderEstimateMaterialsPdf } from "../../modules/estimate-engine/materials-pdf";

import { z } from "zod";
import { TransactionalEstimateEngineService } from "../../modules/athena-events/transactionalPublishers";
import { ActivityTimelineService } from "../../modules/intelligence/service";
import { requireOrgId, requirePermissions } from "../requestContext";
import { commaSeparatedEnum } from "../queryParams";
import { estimateStatuses } from "../../domain";
import { estimateCostTypes } from "../../modules/estimate-engine/types";
import { finiteNonnegative, finitePositive } from "../moneySchemas";

const service = new TransactionalEstimateEngineService();

// Lane B (Dec 26 job-add audit): estimate money/percent fields must be
// finite and inside their column bounds — quantity/unitCost are
// Decimal(12, 4), percents Decimal(5, 2). z.coerce would otherwise
// accept "Infinity" and overflow values that only fail at the DB.
// Bounds mirror the existing costbook/ai-estimate-assist conventions;
// the service re-checks for non-HTTP callers.
const percentField = finiteNonnegative.max(999.99);
const quantityField = finitePositive.max(1_000_000);
const unitCostField = finiteNonnegative.max(99_999_999.9999);
const activityService = new ActivityTimelineService();

export const estimateListQueueQuerySchema = z.object({
  status: commaSeparatedEnum(z.enum(estimateStatuses)),
  updatedAfter: z.string().datetime().optional(),
  updatedBefore: z.string().datetime().optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
  cursor: z.string().optional(),
}).strict();

export const estimateCreateSchema = z.object({
  projectId: z.guid(),
  overheadPct: percentField.optional(),
}).strict();

export const estimateAddLineItemSchema = z
  .object({
    costItemId: z.guid().optional(),
    assemblyId: z.guid().optional(),
    quantity: quantityField,
    description: z.string().trim().min(1).max(500).optional(),
    section: z.string().trim().min(1).max(120).optional(),
    costType: z.enum(estimateCostTypes).optional(),
    unitOfMeasure: z.string().trim().min(1).max(40).optional(),
    // Catalog unit costs may carry sub-cent precision; totals round
    // where they are formed, not at this boundary.
    unitCost: unitCostField.optional(),
    taxable: z.boolean().optional(),
    sourceKey: z.string().trim().min(1).max(200).optional(),
  })
  .strict()
  .refine((v) => {
    if (v.costItemId || v.assemblyId) return Boolean(v.costItemId) !== Boolean(v.assemblyId);
    // Walkthrough P2 (Dec 9, 2026): a custom labor line may omit the
    // unit cost — the service resolves the org's default labor rate
    // from Settings > Pricing, or rejects with a clear 400 when none
    // is configured. Non-labor custom lines still require a unit cost.
    return Boolean(v.description && v.unitOfMeasure && (v.unitCost != null || v.costType === "labor"));
  }, {
    message: "Provide one catalog item or a custom description, unit, and unit cost (labor lines may use the organization's default labor rate)",
  });

export const estimateUpdateLineItemSchema = z.object({
  description: z.string().trim().min(1).max(500).optional(),
  section: z.string().trim().min(1).max(120).optional(),
  costType: z.enum(estimateCostTypes).optional(),
  unitOfMeasure: z.string().trim().min(1).max(40).optional(),
  quantity: quantityField.optional(),
  unitCost: unitCostField.optional(),
  taxable: z.boolean().optional(),
}).strict().refine((value) => Object.keys(value).length > 0, { message: "At least one line item field is required" });

const manualMoneyField = z.coerce.number().finite().min(0).max(999_999_999_999.99);

export const estimateUpdateSchema = z.object({
  overheadPct: z.number().finite().min(0).max(999.99).optional(),
  taxPct: z.number().finite().min(0).max(100).optional(),
  // Manual discount/stated-total money (Lane A): finite and inside the
  // Decimal(14,2) column bound; service re-checks + owns over-discount refusal.
  discountAmount: manualMoneyField.nullable().optional(),
  manualStatedTotal: manualMoneyField.nullable().optional(),
  exclusionsReviewed: z.boolean().optional(),
  priceSourcesReviewed: z.boolean().optional(),
}).strict().refine((value) => Object.keys(value).length > 0, { message: "At least one estimate setting is required" });

export const estimatePricingModeSchema = z.object({
  mode: z.enum(["markup", "targetMargin"]),
  markupPct: percentField.optional(),
  targetMarginPct: z.number().finite().min(0).max(99.99).optional(),
}).strict().superRefine((value, ctx) => {
  if (value.mode === "markup" && value.markupPct == null) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["markupPct"], message: "markupPct is required for markup mode" });
  if (value.mode === "targetMargin" && value.targetMarginPct == null) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["targetMarginPct"], message: "targetMarginPct is required for target-margin mode" });
});

export const estimateCrewPlanSchema = z.object({
  plan: z.object({
    helperCount: z.number().int().min(0).max(10),
    helperDays: z.number().finite().min(0).max(365),
    notes: z.string().max(2000).optional(),
    allocations: z.array(z.object({
      description: z.string().trim().min(1).max(500),
      section: z.string().trim().min(1).max(120).optional(),
      leadHours: z.number().finite().min(0).max(10_000),
      helperHours: z.number().finite().min(0).max(10_000),
    }).strict()).max(1000),
  }).strict().nullable(),
}).strict();

export const estimateEngineController = {
  async create(req: Request, res: Response) {
    const auth = requirePermissions(req, ["crm.write"]);
    const estimate = await service.create({ ...estimateCreateSchema.parse(req.body), orgId: requireOrgId(req) });
    await activityService.record({
      orgId: requireOrgId(req),
      entityType: "estimate",
      entityId: estimate.id,
      eventType: "estimate.created",
      title: `Estimate v${estimate.version} created`,
      actorUserId: auth.userId,
      // Lead handoff summary (no visit notes): proves which recorded lead
      // facts carried into this draft's creation.
      metadata: {
        projectId: estimate.projectId,
        leadQualified: Boolean(estimate.leadContext?.qualifiedAt),
        leadBudgetAmount: estimate.leadContext?.budgetAmount ?? null,
        leadTimeline: estimate.leadContext?.timeline ?? null,
        leadSource: estimate.leadContext?.source ?? null,
        siteVisitId: estimate.leadContext?.latestSiteVisit?.id ?? null,
      },
    });
    res.status(201).json(estimate);
  },

  async getById(req: Request, res: Response) {
    requirePermissions(req, ["crm.read"]);
    res.json(await service.getById(req.params.id, requireOrgId(req)));
  },

  async getMaterialsPdf(req: Request, res: Response) {
    requirePermissions(req, ["crm.read"]);
    const orgId = requireOrgId(req);
    const estimate = await service.getById(req.params.id, orgId);
    let shoppingList;
    try {
      shoppingList = buildEstimateMaterialsList(estimate.lineItems);
    } catch {
      throw new ApiError(409, "Review saved material descriptions and quantities before downloading");
    }
    if (shoppingList.items.length === 0) {
      throw new ApiError(409, "No individual material lines are saved on this estimate; add or review materials before downloading");
    }

    const project = await prisma.project.findFirst({
      where: { id: estimate.projectId, orgId },
      select: { name: true, siteAddress: true, customer: { select: { name: true } } },
    });
    if (!project) throw new ApiError(404, "Project not found");

    const buffer = await renderEstimateMaterialsPdf({
      ...shoppingList,
      projectName: project.name,
      siteAddress: project.siteAddress,
      customerName: project.customer?.name ?? null,
      estimateVersion: estimate.version,
    });
    const safeProjectName = sanitizeDownloadFilename(project.name).replace(/[^a-zA-Z0-9._-]+/g, "-").slice(0, 60);
    const filename = `materials-${safeProjectName || "project"}-estimate-v${estimate.version}.pdf`;
    const disposition = req.query.disposition === "inline" ? "inline" : "attachment";
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `${disposition}; filename="${filename}"`);
    res.send(buffer);
  },

  async getCrewPlan(req: Request, res: Response) {
    requirePermissions(req, ["crm.read"]);
    res.json(await service.getCrewPlan(req.params.id, requireOrgId(req)));
  },

  async updateCrewPlan(req: Request, res: Response) {
    const auth = requirePermissions(req, ["crm.write"]);
    const body = estimateCrewPlanSchema.parse(req.body);
    const result = await service.updateCrewPlan(req.params.id, requireOrgId(req), body.plan);
    await activityService.record({
      orgId: requireOrgId(req),
      entityType: "estimate",
      entityId: req.params.id,
      eventType: "estimate.crew_plan_updated",
      title: body.plan ? "Internal crew plan updated" : "Internal crew plan cleared",
      actorUserId: auth.userId,
      metadata: { helperCount: result.saved?.helperCount ?? null, helperDays: result.saved?.helperDays ?? null },
    });
    res.json(result);
  },

  async listByProject(req: Request, res: Response) {
    requirePermissions(req, ["crm.read"]);
    res.json(await service.listByProject(req.params.projectId, requireOrgId(req)));
  },

  async listOrganizationQueue(req: Request, res: Response) {
    requirePermissions(req, ["crm.read"]);
    const query = estimateListQueueQuerySchema.parse(req.query);
    res.json(
      await service.listOrganizationQueue({
        orgId: requireOrgId(req),
        statuses: query.status,
        updatedAfter: query.updatedAfter,
        updatedBefore: query.updatedBefore,
        limit: query.limit,
        cursor: query.cursor,
      })
    );
  },

  async addLineItem(req: Request, res: Response) {
    const auth = requirePermissions(req, ["crm.write"]);
    const body = estimateAddLineItemSchema.parse(req.body);
    const lineItem = await service.addLineItem({ estimateId: req.params.id, ...body, orgId: requireOrgId(req) });
    await activityService.record({
      orgId: requireOrgId(req),
      entityType: "estimate",
      entityId: req.params.id,
      eventType: "estimate.line_item_added",
      title: "Estimate line item added",
      actorUserId: auth.userId,
      metadata: {
        lineItemId: lineItem.id,
        costItemId: body.costItemId ?? null,
        assemblyId: body.assemblyId ?? null,
        quantity: body.quantity,
      },
    });
    res.status(201).json(lineItem);
  },

  async updateLineItem(req: Request, res: Response) {
    const auth = requirePermissions(req, ["crm.write"]);
    const body = estimateUpdateLineItemSchema.parse(req.body);
    const lineItem = await service.updateLineItem({ estimateId: req.params.id, lineItemId: req.params.lineItemId, ...body, orgId: requireOrgId(req) });
    await activityService.record({
      orgId: requireOrgId(req), entityType: "estimate", entityId: req.params.id,
      eventType: "estimate.line_item_updated", title: "Estimate line item updated", actorUserId: auth.userId,
      metadata: { lineItemId: lineItem.id },
    });
    res.json(lineItem);
  },

  async updateEstimate(req: Request, res: Response) {
    const auth = requirePermissions(req, ["crm.write"]);
    const body = estimateUpdateSchema.parse(req.body);
    const estimate = await service.updateEstimate({ estimateId: req.params.id, ...body, orgId: requireOrgId(req) });
    await activityService.record({
      orgId: requireOrgId(req), entityType: "estimate", entityId: estimate.id,
      eventType: "estimate.settings_updated", title: "Estimate settings updated", actorUserId: auth.userId,
      metadata: body,
    });
    res.json(estimate);
  },

  async removeLineItem(req: Request, res: Response) {
    const auth = requirePermissions(req, ["crm.write"]);
    const { estimateId } = await service.removeLineItem(req.params.lineItemId, requireOrgId(req), req.params.id);
    await activityService.record({
      orgId: requireOrgId(req),
      entityType: "estimate",
      entityId: estimateId,
      eventType: "estimate.line_item_removed",
      title: "Estimate line item removed",
      actorUserId: auth.userId,
      metadata: { lineItemId: req.params.lineItemId },
    });
    res.status(204).send();
  },

  async setPricingMode(req: Request, res: Response) {
    const auth = requirePermissions(req, ["crm.write"]);
    const body = estimatePricingModeSchema.parse(req.body);
    const estimate = await service.setPricingMode({ estimateId: req.params.id, ...body, orgId: requireOrgId(req) });
    await activityService.record({
      orgId: requireOrgId(req),
      entityType: "estimate",
      entityId: estimate.id,
      eventType: "estimate.pricing_mode_updated",
      title: "Estimate pricing mode updated",
      actorUserId: auth.userId,
      metadata: {
        mode: body.mode,
        markupPct: body.markupPct ?? null,
        targetMarginPct: body.targetMarginPct ?? null,
      },
    });
    res.json(estimate);
  },

  async finalize(req: Request, res: Response) {
    const auth = requirePermissions(req, ["crm.write"]);
    const estimate = await service.finalize(req.params.id, requireOrgId(req));
    await activityService.record({
      orgId: requireOrgId(req),
      entityType: "estimate",
      entityId: estimate.id,
      eventType: "estimate.finalized",
      title: "Estimate finalized",
      actorUserId: auth.userId,
      metadata: { status: estimate.status },
    });
    res.json(estimate);
  },

  async duplicate(req: Request, res: Response) {
    const auth = requirePermissions(req, ["crm.write"]);
    const duplicate = await service.duplicateFromVersion(req.params.id, requireOrgId(req));
    await activityService.record({
      orgId: requireOrgId(req),
      entityType: "estimate",
      entityId: duplicate.id,
      eventType: "estimate.duplicated",
      title: `Estimate duplicated to v${duplicate.version}`,
      actorUserId: auth.userId,
      metadata: { sourceEstimateId: req.params.id, projectId: duplicate.projectId },
    });
    res.status(201).json(duplicate);
  },
};
