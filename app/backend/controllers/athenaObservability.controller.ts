import { Request, Response } from "express";
import { z } from "zod";
import { isAthenaObservabilityEnabled } from "../../modules/athena-kernel/flags";
import { getCostSummary, getDailySpendVisibility, getEventHealth, getModelMetrics, getMonthlySpendVisibility, getOverviewMetrics, getToolMetrics } from "../../modules/athena-observability/metricsService";
import { getTrace, getTraceByRequest, searchTraces } from "../../modules/athena-observability/traceService";
import { getSourceReviews } from "../../modules/athena-observability/sourceReviews";
import { listAthenaAlerts } from "../../modules/athena-observability/alerts";
import { athenaSecurityAuditEventTypes } from "../../modules/athena-audit/types";
import { createPrismaAthenaAuditStore } from "../../modules/athena-audit/store";
import { requireOrgId, requireRoles } from "../requestContext";
import { ApiError } from "../middleware/errorHandler";

// A10 Observability HTTP surface (docs/athena/roadmap/
// A10-observability-implementation-plan.md "Trace query service",
// "Operator authorization"). Every handler here follows the same three-step
// shape every other Athena controller uses: feature flag gate, then
// authorization, then Zod-validated input - and nothing here queries Prisma
// directly, only the athena-observability service functions (query/
// aggregation layer owns all persistence access).
//
// Authorization is deliberately narrower than existing
// requireOrgAdmin()/current_app_can_administer() (which also admits
// 'dispatcher' - see app/backend/requestContext.ts and the athena_alerts RLS
// policy comment in the A10 migration): observability exposes cost, traces,
// and error detail across the whole organization, which this repo treats as
// owner/admin-only operator data, not a role every admin-adjacent role
// should see by default.
function requireObservabilityAccess(req: Request) {
  if (!isAthenaObservabilityEnabled()) {
    throw new ApiError(404, `Route not found: ${req.method} ${req.path}`);
  }
  const auth = requireRoles(req, ["owner", "admin"]);
  const orgId = requireOrgId(req);
  return { auth, orgId };
}

// Both schemas below reject an inverted (`from >= to`) or unbounded window
// so a caller can never force resolveWindow/searchTraces into an
// unbounded/inverted findMany or span scan. The check only applies when
// both bounds are supplied: windowQuerySchema's single-bound cases are
// always resolved into an exact 24h window by resolveWindow below, so they
// can never exceed MAX_WINDOW_MS on their own.
const MAX_WINDOW_MS = 90 * 24 * 60 * 60 * 1000; // 90 days

function validateWindowBounds(data: { from?: string; to?: string }, ctx: z.RefinementCtx): void {
  if (data.from === undefined || data.to === undefined) return;
  const fromMs = new Date(data.from).getTime();
  const toMs = new Date(data.to).getTime();
  if (fromMs >= toMs) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "`from` must be earlier than `to`", path: ["from"] });
    return;
  }
  if (toMs - fromMs > MAX_WINDOW_MS) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "window between `from` and `to` must not exceed 90 days", path: ["to"] });
  }
}

const windowQuerySchema = z
  .object({
    from: z.string().datetime().optional(),
    to: z.string().datetime().optional(),
  })
  .superRefine(validateWindowBounds);

function resolveWindow(query: { from?: string; to?: string }): { from: string; to: string } {
  const to = query.to ?? new Date().toISOString();
  const from = query.from ?? new Date(new Date(to).getTime() - 24 * 60 * 60 * 1000).toISOString();
  return { from, to };
}

const auditStore = createPrismaAthenaAuditStore();
const securityEventQuerySchema = z
  .object({
    eventType: z.enum(athenaSecurityAuditEventTypes).optional(),
    actorUserId: z.guid().optional(),
    outcome: z.enum(["allowed", "denied", "attempted", "succeeded", "failed"]).optional(),
    from: z.string().datetime().optional(),
    to: z.string().datetime().optional(),
    limit: z.coerce.number().int().min(1).max(200).optional(),
  })
  .superRefine(validateWindowBounds);

const athenaKernelStateSchema = z.enum([
  "created",
  "context_building",
  "routing",
  "planning",
  "policy_check",
  "awaiting_approval",
  "executing",
  "degraded",
  "needs_clarification",
  "partially_succeeded",
  "succeeded",
  "failed",
  "denied",
  "expired",
  "cancelled",
]);

const traceSearchQuerySchema = z
  .object({
    traceId: z.guid().optional(),
    requestId: z.guid().optional(),
    executionId: z.guid().optional(),
    status: athenaKernelStateSchema.optional(),
    toolId: z.string().trim().max(200).optional(),
    model: z.string().trim().max(200).optional(),
    provider: z.string().trim().max(200).optional(),
    actorUserId: z.guid().optional(),
    from: z.string().datetime().optional(),
    to: z.string().datetime().optional(),
    limit: z.coerce.number().int().min(1).max(200).optional(),
    cursor: z.guid().optional(),
  })
  .superRefine(validateWindowBounds);

export const athenaObservabilityController = {
  async dailySpend(req: Request, res: Response): Promise<void> {
    const { orgId } = requireObservabilityAccess(req);
    res.json(await getDailySpendVisibility(orgId));
  },

  async monthlySpend(req: Request, res: Response): Promise<void> {
    const { orgId } = requireObservabilityAccess(req);
    res.json(await getMonthlySpendVisibility(orgId));
  },

  async overview(req: Request, res: Response): Promise<void> {
    const { orgId } = requireObservabilityAccess(req);
    const query = windowQuerySchema.parse(req.query);
    const window = resolveWindow(query);
    res.json(await getOverviewMetrics({ orgId, ...window }));
  },

  async searchTraces(req: Request, res: Response): Promise<void> {
    const { orgId } = requireObservabilityAccess(req);
    const query = traceSearchQuerySchema.parse(req.query);
    res.json(await searchTraces({ orgId, ...query }));
  },

  async getTrace(req: Request, res: Response): Promise<void> {
    const { orgId } = requireObservabilityAccess(req);
    const traceId = z.guid().parse(req.params.traceId);
    const trace = await getTrace(orgId, traceId);
    if (!trace) {
      throw new ApiError(404, "Trace not found");
    }
    res.json(trace);
  },

  async getTraceByRequest(req: Request, res: Response): Promise<void> {
    const { orgId } = requireObservabilityAccess(req);
    const requestId = z.guid().parse(req.params.requestId);
    const trace = await getTraceByRequest(orgId, requestId);
    if (!trace) {
      throw new ApiError(404, "Trace not found");
    }
    res.json(trace);
  },

  async sourceReviews(req: Request, res: Response): Promise<void> {
    requireObservabilityAccess(req);
    res.json({ sources: getSourceReviews() });
  },

  async toolMetrics(req: Request, res: Response): Promise<void> {
    const { orgId } = requireObservabilityAccess(req);
    const query = windowQuerySchema.parse(req.query);
    const window = resolveWindow(query);
    res.json(await getToolMetrics({ orgId, ...window }));
  },

  async modelMetrics(req: Request, res: Response): Promise<void> {
    const { orgId } = requireObservabilityAccess(req);
    const query = windowQuerySchema.parse(req.query);
    const window = resolveWindow(query);
    res.json(await getModelMetrics({ orgId, ...window }));
  },

  async costSummary(req: Request, res: Response): Promise<void> {
    const { orgId } = requireObservabilityAccess(req);
    const query = windowQuerySchema.parse(req.query);
    const window = resolveWindow(query);
    res.json(await getCostSummary({ orgId, ...window }));
  },

  async eventHealth(req: Request, res: Response): Promise<void> {
    const { orgId } = requireObservabilityAccess(req);
    const query = windowQuerySchema.parse(req.query);
    const window = resolveWindow(query);
    res.json(await getEventHealth({ orgId, ...window }));
  },

  async alerts(req: Request, res: Response): Promise<void> {
    const { orgId } = requireObservabilityAccess(req);
    const status = z.enum(["active", "resolved"]).optional().parse(req.query.status);
    res.json(await listAthenaAlerts({ orgId, status }));
  },

  async securityEvents(req: Request, res: Response): Promise<void> {
    const { orgId } = requireObservabilityAccess(req);
    const query = securityEventQuerySchema.parse(req.query);
    const events = await auditStore.listSecurityEvents({
      organizationId: orgId,
      eventTypes: query.eventType ? [query.eventType] : undefined,
      actorUserId: query.actorUserId,
      outcome: query.outcome,
      from: query.from ? new Date(query.from) : undefined,
      to: query.to ? new Date(query.to) : undefined,
      limit: query.limit,
    });
    res.json(events);
  },
};
