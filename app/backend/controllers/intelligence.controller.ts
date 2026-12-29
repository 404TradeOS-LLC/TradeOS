import { Request, Response } from "express";
import { z } from "zod";
import { requireAuthContext, requireOrgId, requirePermissions } from "../requestContext";
import {
  ActivityTimelineService,
  GlobalSearchService,
  RecentlyViewedService,
} from "../../modules/intelligence/service";
import { intelligenceEntityTypes } from "../../modules/intelligence/types";
import { FinancialSummaryService } from "../../modules/intelligence/financialSummary";

// Only the caller-backed handlers remain (see intelligence.routes.ts).
// The notifications/attachments/comments/tags/saved-views/feature-flags
// handlers were removed with their caller-less routes in the Dec 27
// backend-deletions audit; the underlying service classes stay in
// app/modules/intelligence for internal callers.
const searchService = new GlobalSearchService();
const activityService = new ActivityTimelineService();
const recentItemsService = new RecentlyViewedService();
const financialSummaryService = new FinancialSummaryService();

const entityTypeSchema = z.enum(intelligenceEntityTypes);

const searchQuerySchema = z.object({
  q: z.string().trim().default(""),
  limit: z.coerce.number().int().min(1).max(50).optional(),
  entityTypes: z
    .string()
    .optional()
    .transform((value) => (value ? value.split(",").map((item) => item.trim()).filter(Boolean) : undefined))
    .pipe(z.array(entityTypeSchema).optional()),
});

const activityQuerySchema = z.object({
  entityType: entityTypeSchema.optional(),
  entityId: z.guid().optional(),
  eventType: z.string().trim().optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

const createActivitySchema = z.object({
  entityType: entityTypeSchema,
  entityId: z.guid(),
  eventType: z.string().trim().min(1).max(120),
  title: z.string().trim().min(1).max(160),
  description: z.string().trim().max(2000).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
  occurredAt: z.string().datetime().optional(),
});

const recordRecentItemSchema = z.object({
  entityType: entityTypeSchema,
  entityId: z.guid(),
  title: z.string().trim().min(1).max(160),
  subtitle: z.string().trim().max(240).optional(),
  href: z.string().trim().min(1).max(240),
  keywords: z.array(z.string().trim().min(1).max(80)).optional(),
  updatedAt: z.string().datetime().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const intelligenceController = {
  async financialSummary(req: Request, res: Response) {
    requirePermissions(req, ["billing.read"]);
    res.json(await financialSummaryService.getOrganizationSummary(requireOrgId(req)));
  },

  async search(req: Request, res: Response) {
    const query = searchQuerySchema.parse(req.query);
    res.json(
      await searchService.search(requireOrgId(req), {
        query: query.q,
        limit: query.limit,
        entityTypes: query.entityTypes,
      })
    );
  },

  async listActivity(req: Request, res: Response) {
    const query = activityQuerySchema.parse(req.query);
    if (!query.entityType || query.entityType === "task") {
      requirePermissions(req, ["crm.read"]);
    }
    res.json(await activityService.list({ orgId: requireOrgId(req), ...query }));
  },

  async createActivity(req: Request, res: Response) {
    const auth = requireAuthContext(req);
    const body = createActivitySchema.parse(req.body);
    res.status(201).json(
      await activityService.record({
        orgId: requireOrgId(req),
        entityType: body.entityType,
        entityId: body.entityId,
        eventType: body.eventType,
        title: body.title,
        description: body.description,
        actorUserId: auth.userId,
        metadata: body.metadata,
        occurredAt: body.occurredAt ? new Date(body.occurredAt) : undefined,
      })
    );
  },

  async listRecentItems(req: Request, res: Response) {
    const auth = requireAuthContext(req);
    const limit = req.query.limit ? z.coerce.number().int().min(1).max(25).parse(req.query.limit) : undefined;
    res.json(await recentItemsService.list(requireOrgId(req), auth.userId, limit));
  },

  async recordRecentItem(req: Request, res: Response) {
    const auth = requireAuthContext(req);
    const body = recordRecentItemSchema.parse(req.body);
    res.status(201).json(await recentItemsService.record({ orgId: requireOrgId(req), userId: auth.userId, ...body }));
  },
};
