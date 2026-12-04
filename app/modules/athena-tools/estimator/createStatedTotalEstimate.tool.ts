import { z } from "zod";
import type { EstimateEngineService } from "../../estimate-engine/service";
import { defineTool } from "../../athena-tool-sdk/defineTool";
import { eventRef } from "../../athena-tool-sdk/events";
import { successResult } from "../../athena-tool-sdk/results";
import type { AthenaToolDefinition } from "../../athena-tool-sdk/types";

// Stated-total estimate tool (fix-list item 17, part 2; design
// docs/athena/roadmap/stated-total-estimate-design.md §8). A NEW tool,
// not an extension of `create-estimate`: that tool's contract (empty
// draft, `projectId` + `overheadPct` only) is deliberately minimal and
// used by other flows, and overloading it with a total, lines, and
// allocation would change its semantics. This tool carries its own input
// schema and its own `draft_only` compensation policy, and is
// independently testable.
//
// The contractor states a total; Athena builds scope lines from the
// stored or pasted scope text; the contractor supplies per-line hours or
// amounts; Athena sums, verifies against the stated total, and surfaces
// any variance. The service validates the variance before any write and
// refuses to create when variance ≠ $0 — a refused creation writes
// nothing. Draft only: the tool cannot send, finalize, invoice, or mark
// anything paid. Its service dependency is explicit constructor
// injection (never a global locator), matching create-estimate's posture.

const statedTotalLineSchema = z.object({
  /** 1-based clause position in the parsed scope. */
  clauseIndex: z.number().int().min(1),
  /** Optional override; defaults to the parsed clause's text. */
  description: z.string().trim().min(1).max(500).optional(),
  /** Contractor-stated hours or count. */
  quantity: z.number().finite().positive(),
  unitOfMeasure: z.string().trim().min(1).max(10),
  /** Contractor-stated rate. */
  unitCost: z.number().finite().min(0),
  costType: z.enum(["labor", "material", "equipment", "disposal", "subcontractor", "other"]).optional(),
  /** Contractor-named plug recorded on this line, if any. */
  plug: z.object({
    amount: z.number().finite().positive(),
    reason: z.string().trim().min(1).max(500),
  }).optional(),
});

export const estimateStatedTotalInputSchema = z.object({
  projectId: z.guid(),
  statedTotal: z.object({
    amount: z.number().finite().positive(),
    currency: z.literal("USD").default("USD"),
  }),
  /** Scope text; falls back to the project's stored simpleScope. */
  scopeText: z.string().trim().min(1).max(20000).optional(),
  /** Per-line hours/amounts as supplied by the contractor. Required for
   *  creation: the path never invents a line amount. */
  lines: z.array(statedTotalLineSchema).min(1).max(200).optional(),
  /** Contractor-named plug line (clause index + amount + reason).
   *  Athena never invents a plug. */
  plugLine: z.object({
    clauseIndex: z.number().int().min(1),
    amount: z.number().finite().positive(),
    reason: z.string().trim().min(1).max(500),
  }).optional(),
  /** Contractor-supplied materials inside the stated total: out of scope
   *  for v1 — the path asks for clarification instead of silently
   *  treating material dollars as labor. */
  includesMaterials: z.boolean().optional(),
  /** ISO statement date; defaults to now. Also the claims asOfDate. */
  statedAt: z.string().datetime({ offset: true }).optional(),
});
export type EstimateStatedTotalInput = z.infer<typeof estimateStatedTotalInputSchema>;

export interface EstimateStatedTotalLineData {
  clauseIndex: number;
  description: string;
  quantity: number;
  unitOfMeasure: string;
  unitCost: number;
  lineCost: number;
  sourceKey: string;
  plug?: { amount: number; reason: string };
}

export interface EstimateStatedTotalData {
  id: string;
  orgId: string | null;
  projectId: string;
  version: number;
  status: string;
  pricingBasis: "stated-total";
  statedTotal: { amount: number; currency: string; statedBy: string | null; statedAt: string };
  totalPrice: number;
  variance: { stated: number; sum: number; difference: number };
  lines: EstimateStatedTotalLineData[];
}

export interface EstimateStatedTotalToolDeps {
  estimateEngine: Pick<EstimateEngineService, "createStatedTotal">;
}

export function createStatedTotalEstimateTool(deps: EstimateStatedTotalToolDeps): AthenaToolDefinition<EstimateStatedTotalInput, EstimateStatedTotalData> {
  return defineTool({
    id: "tradeos.athena.tools.estimator.create-stated-total-estimate",
    version: "1.0.0",
    owner: "athena-tools-estimator",
    description: "Creates a draft estimate from a contractor-stated total: builds scope lines from the project's scope text, prices them from the contractor's per-line hours or amounts, and verifies the lines sum to the stated total before creating anything.",
    permissions: ["billing.write"],
    risk: "low",
    confirmationPolicy: "contextual",
    timeoutMs: 5_000,
    idempotency: "optional",
    compensationPolicy: "draft_only",
    inputSchema: estimateStatedTotalInputSchema,
    async execute(input, _aiContext, execution) {
      const telemetry = { traceId: execution.traceId, executionId: execution.executionId };

      const result = await deps.estimateEngine.createStatedTotal({
        orgId: execution.orgId,
        projectId: input.projectId,
        statedTotal: input.statedTotal,
        scopeText: input.scopeText,
        lines: input.lines ?? [],
        plugLine: input.plugLine,
        includesMaterials: input.includesMaterials,
        statedBy: execution.actor.id,
        statedAt: input.statedAt,
      });

      return successResult<EstimateStatedTotalData>({
        summary: `Created stated-total draft estimate v${result.estimate.version} for project ${result.estimate.projectId}: ${result.lines.length} owner-stated lines summing to $${result.variance.sum.toFixed(2)} against a stated total of $${result.variance.stated.toFixed(2)} (variance $0.00). Contractor-stated — confirm before quoting.`,
        data: {
          id: result.estimate.id,
          orgId: result.estimate.orgId,
          projectId: result.estimate.projectId,
          version: result.estimate.version,
          status: result.estimate.status,
          pricingBasis: "stated-total",
          statedTotal: result.statedTotal,
          totalPrice: result.estimate.totalPrice,
          variance: result.variance,
          lines: result.lines.map((line) => ({
            clauseIndex: line.clauseIndex,
            description: line.description,
            quantity: line.quantity,
            unitOfMeasure: line.unitOfMeasure,
            unitCost: line.unitCost,
            lineCost: line.lineCost,
            sourceKey: line.sourceKey,
            ...(line.plug !== undefined ? { plug: line.plug } : {}),
          })),
        },
        telemetry,
        events: result.athenaEvent ? [eventRef(result.athenaEvent.type, result.athenaEvent.id)] : [],
      });
    },
  });
}
