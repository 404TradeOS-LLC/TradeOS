import { createHash } from "node:crypto";
import {
  normalizeCostDataProvenanceStatus,
  type CostDataProvenanceStatus,
} from "../../costbook/provenance";

/**
 * S086 — Athena estimate action completion (dark).
 *
 * The governed plan/approval layer between Athena and the Estimate
 * Engine, which remains authoritative: Athena may *prepare* a reviewable
 * estimate/assembly action, but this module never writes a price. A plan
 * is applyable only when every line carries documented provenance and a
 * real price, a human approval is bound to the exact plan hash, the
 * caller holds permission, and the target estimate is still the draft
 * version the plan was prepared against. Unverified-legacy or
 * placeholder pricing (the D2 "unverified — reference data, confirm
 * before quoting" class) can be shown in a plan for review but can never
 * be applied through it — no autonomous unreviewed price write exists.
 *
 * Dark behind its own flag, fenced out of production. No route, tool
 * registration, or Estimate Engine call is added here. ARCH-1
 * (2027-01-01): SCAFFOLDING-UNWIRED — flipping the flag enables no
 * user journey; excluded from enablement until a caller is wired +
 * staging-proven.
 */

type Env = Record<string, string | undefined>;
export const isGovernedEstimateActionsEnabled = (env: Env = process.env) =>
  env.ATHENA_GOVERNED_ESTIMATE_ACTIONS_ENABLED === "true" &&
  env.VERCEL_ENV !== "production" &&
  env.TRADEOS_ENVIRONMENT !== "production";

export const UNVERIFIED_REFERENCE_LABEL =
  "unverified — reference data, confirm before quoting";

export interface GovernedEstimateActionLine {
  /** Costbook item/assembly reference the line was priced from. */
  costbookRef: string;
  description: string;
  quantity: number;
  unitOfMeasure: string;
  /** Null means unpriced (e.g. call-for-pricing); never coerced to zero. */
  unitPriceCents: number | null;
  provenanceStatus?: string;
  /** Human-readable why-this-price explanation shown at review. */
  explanation: string;
}

export interface GovernedEstimateActionPlanInput {
  orgId: string;
  actorUserId: string;
  estimateId: string;
  /** Estimate version the plan was prepared against (stale-plan guard). */
  expectedEstimateVersion: number;
  lines: readonly GovernedEstimateActionLine[];
}

export interface GovernedEstimateActionPlanLine extends GovernedEstimateActionLine {
  provenanceStatus: CostDataProvenanceStatus;
  lineTotalCents: number | null;
  /** Reasons this line blocks application; empty when applyable. */
  blockers: string[];
}

export interface GovernedEstimateActionPlan {
  /** Deterministic hash of org+estimate+version+lines; approval binds to it. */
  planHash: string;
  /** Stable replay key: re-preparing the same plan yields the same key. */
  idempotencyKey: string;
  orgId: string;
  estimateId: string;
  expectedEstimateVersion: number;
  lines: GovernedEstimateActionPlanLine[];
  /** Sum of priced lines only; null when any line is unpriced. */
  totalCents: number | null;
  approvalRequired: true;
  /** True only when every line is documented and priced. */
  applyableAfterApproval: boolean;
  audit: {
    action: "athena.estimate_action.plan_prepared";
    actorUserId: string;
    lineCount: number;
    blockedLineCount: number;
  };
}

function canonicalPlanJson(input: GovernedEstimateActionPlanInput): string {
  return JSON.stringify({
    orgId: input.orgId,
    estimateId: input.estimateId,
    expectedEstimateVersion: input.expectedEstimateVersion,
    lines: input.lines.map((line) => ({
      costbookRef: line.costbookRef,
      description: line.description,
      quantity: line.quantity,
      unitOfMeasure: line.unitOfMeasure,
      unitPriceCents: line.unitPriceCents,
      provenanceStatus: normalizeCostDataProvenanceStatus(line.provenanceStatus),
      explanation: line.explanation,
    })),
  });
}

export function buildGovernedEstimateActionPlan(
  input: GovernedEstimateActionPlanInput,
): GovernedEstimateActionPlan {
  const planHash = createHash("sha256").update(canonicalPlanJson(input)).digest("hex");
  const lines: GovernedEstimateActionPlanLine[] = input.lines.map((line) => {
    const provenanceStatus = normalizeCostDataProvenanceStatus(line.provenanceStatus);
    const blockers: string[] = [];
    if (!line.costbookRef?.trim()) blockers.push("costbookRef is required");
    if (!line.explanation?.trim()) blockers.push("explanation is required for review");
    if (!Number.isFinite(line.quantity) || line.quantity <= 0) {
      blockers.push("quantity must be positive");
    }
    if (line.unitPriceCents === null || !Number.isInteger(line.unitPriceCents) || line.unitPriceCents <= 0) {
      blockers.push("line is unpriced; an unpriced line can never be applied as zero");
    }
    if (provenanceStatus !== "documented") {
      blockers.push(`${UNVERIFIED_REFERENCE_LABEL} (${provenanceStatus})`);
    }
    const priced =
      line.unitPriceCents !== null && Number.isInteger(line.unitPriceCents) && line.unitPriceCents > 0;
    const rawTotal =
      priced && Number.isFinite(line.quantity) && line.quantity > 0
        ? Math.round(line.quantity * (line.unitPriceCents as number))
        : null;
    // Money bounds: a non-finite or unsafe-integer total is never an
    // approvable amount, however finite the individual inputs were.
    const lineTotalCents =
      rawTotal !== null && Number.isSafeInteger(rawTotal) && rawTotal > 0 ? rawTotal : null;
    if (priced && lineTotalCents === null) {
      blockers.push("line total is outside supported money bounds");
    }
    return { ...line, provenanceStatus, lineTotalCents, blockers };
  });
  const blockedLineCount = lines.filter((line) => line.blockers.length > 0).length;
  return {
    planHash,
    idempotencyKey: `athena-estimate-action:${planHash}`,
    orgId: input.orgId,
    estimateId: input.estimateId,
    expectedEstimateVersion: input.expectedEstimateVersion,
    lines,
    totalCents: (() => {
      if (lines.length === 0 || lines.some((line) => line.lineTotalCents === null)) return null;
      const total = lines.reduce((sum, line) => sum + (line.lineTotalCents as number), 0);
      return Number.isSafeInteger(total) && total > 0 ? total : null;
    })(),
    approvalRequired: true,
    applyableAfterApproval: lines.length > 0 && blockedLineCount === 0,
    audit: {
      action: "athena.estimate_action.plan_prepared",
      actorUserId: input.actorUserId,
      lineCount: lines.length,
      blockedLineCount,
    },
  };
}

export type GovernedEstimateApplyDenial =
  | "flag_disabled"
  | "permission_denied"
  | "plan_not_applyable"
  | "approval_missing"
  | "approval_plan_mismatch"
  | "plan_content_mismatch"
  | "estimate_not_draft"
  | "estimate_version_stale"
  | "already_applied";

export interface GovernedEstimateApplyDecision {
  allowed: boolean;
  denial?: GovernedEstimateApplyDenial;
  /** Present only when allowed; the caller hands this to Estimate Engine. */
  applyRequest?: {
    estimateId: string;
    expectedEstimateVersion: number;
    idempotencyKey: string;
    totalCents: number;
    approvedBy: string;
  };
  audit: {
    action: "athena.estimate_action.apply_decided";
    planHash: string;
    allowed: boolean;
    denial?: GovernedEstimateApplyDenial;
  };
}

/**
 * The single apply gate. Every denial path is explicit and fail-closed;
 * approval must name a human and bind to this exact plan hash, so
 * editing any line after approval invalidates the approval.
 */
export function decideGovernedEstimateApply(
  plan: GovernedEstimateActionPlan,
  context: {
    env?: Env;
    permissionAllowed: boolean;
    approval?: { approvedBy: string; approvedAt: string; planHash: string };
    estimateStatus: string;
    currentEstimateVersion: number;
    /** Idempotency keys already applied, for replay suppression. */
    appliedIdempotencyKeys?: ReadonlySet<string>;
  },
): GovernedEstimateApplyDecision {
  const deny = (denial: GovernedEstimateApplyDenial): GovernedEstimateApplyDecision => ({
    allowed: false,
    denial,
    audit: { action: "athena.estimate_action.apply_decided", planHash: plan.planHash, allowed: false, denial },
  });

  if (!isGovernedEstimateActionsEnabled(context.env ?? process.env)) return deny("flag_disabled");
  if (!context.permissionAllowed) return deny("permission_denied");
  // Revalidate contents, never trust stored derived fields: the plan
  // object is mutable, so rebuild it from its own lines and require the
  // hash, idempotency key, totals, and eligibility to reproduce exactly.
  // Any post-approval edit (lines, explanation, totals, target) fails here.
  const rebuilt = buildGovernedEstimateActionPlan({
    orgId: plan.orgId,
    actorUserId: plan.audit.actorUserId,
    estimateId: plan.estimateId,
    expectedEstimateVersion: plan.expectedEstimateVersion,
    lines: plan.lines,
  });
  if (
    rebuilt.planHash !== plan.planHash ||
    rebuilt.idempotencyKey !== plan.idempotencyKey ||
    rebuilt.totalCents !== plan.totalCents ||
    rebuilt.applyableAfterApproval !== plan.applyableAfterApproval
  ) {
    return deny("plan_content_mismatch");
  }
  if (!rebuilt.applyableAfterApproval || rebuilt.totalCents === null) return deny("plan_not_applyable");
  if (!context.approval?.approvedBy?.trim() || !context.approval.approvedAt?.trim()) {
    return deny("approval_missing");
  }
  if (context.approval.planHash !== plan.planHash) return deny("approval_plan_mismatch");
  if (context.estimateStatus !== "draft") return deny("estimate_not_draft");
  if (context.currentEstimateVersion !== plan.expectedEstimateVersion) {
    return deny("estimate_version_stale");
  }
  if (context.appliedIdempotencyKeys?.has(plan.idempotencyKey)) return deny("already_applied");

  return {
    allowed: true,
    applyRequest: {
      estimateId: plan.estimateId,
      expectedEstimateVersion: plan.expectedEstimateVersion,
      idempotencyKey: plan.idempotencyKey,
      totalCents: rebuilt.totalCents,
      approvedBy: context.approval.approvedBy,
    },
    audit: { action: "athena.estimate_action.apply_decided", planHash: plan.planHash, allowed: true },
  };
}
