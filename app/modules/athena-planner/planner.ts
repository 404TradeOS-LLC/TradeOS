import { randomUUID } from "node:crypto";
import type { AthenaToolRegistry } from "../athena-tool-registry/registry";
import { AthenaPlannerError } from "./errors";
import { AthenaPlan, AthenaPlanCandidateTool, AthenaPlanRouterInput, AthenaPlanStatus, AthenaPlanStep } from "./types";

// A5 Planner (docs/athena/04-system-architecture/README.md "Planner":
// "Produce a step plan using registered tools" / must not "Invent tools or
// bypass policy"). Deterministic, no model call - the planner decides plan
// shape from the router's classification, never from raw message text.
// Authorization and risk-based approval are athena-permissions (A4) and the
// kernel's policy_check stage's job, not this module's - a plan referencing
// tool_call steps is deliberately left "draft" (not "ready") until that
// evaluation runs, per the architecture diagram's Planner -> Security and
// Approval Policy ordering.
export interface AthenaPlanBuildInput {
  routerResult: AthenaPlanRouterInput;
  // Candidates are the tools the caller offers for this intent - the
  // planner plans every supplied candidate (and throws on an unregistered
  // one). The kernel is the only caller: it offers explicitly supplied
  // candidateTools as-is, and offers discovered tools only after filtering
  // them by intent (2026-11-25 regression - offering every discovered tool
  // for every question planned all 21 production tools with empty input and
  // failed the first step's schema validation). Non-empty in production
  // since A12 registered real business tools.
  candidateTools: AthenaPlanCandidateTool[];
  toolRegistry: Pick<AthenaToolRegistry, "resolve">;
  planId?: string;
}

// The router's own mutate_business_record intent value (athena-router/types.ts),
// referenced by its literal string rather than an imported type - C004
// types AthenaPlan.intent as a plain string, and coupling the planner to the
// router's exact intent union would make every future router intent a
// planner change too, when only this one value actually needs special
// handling here.
const MUTATE_BUSINESS_RECORD_INTENT = "mutate_business_record";

function buildClarifyingQuestionStep(): AthenaPlanStep {
  return { kind: "clarifying_question", stepId: randomUUID(), question: "Athena can't make this change yet - no registered tool is available for it." };
}

function buildToolCallSteps(candidates: readonly AthenaPlanCandidateTool[], toolRegistry: Pick<AthenaToolRegistry, "resolve">): AthenaPlanStep[] {
  return candidates.map((candidate) => {
    const resolution = toolRegistry.resolve(candidate.toolId, candidate.toolVersion);
    if (resolution.outcome !== "found") {
      throw new AthenaPlannerError(`Cannot reference an unregistered tool in a plan: ${candidate.toolId}@${candidate.toolVersion} (${resolution.outcome})`);
    }
    return { kind: "tool_call", stepId: randomUUID(), toolId: candidate.toolId, toolVersion: candidate.toolVersion, summary: candidate.summary, input: candidate.input ?? {} };
  });
}

// Max tool-call steps per plan (athena:perf budget, PROPOSED — see
// app/modules/athena-perf/budgets.ts for the sourcing and reasoning: no
// number exists in repo docs, so this value is a proposal a founder may
// correct). The planner plans every supplied candidate and throws on an
// unregistered one; without this cap it would also plan an unbounded
// candidate list (the 2026-11-25 regression planned all 21 registered
// production tools with empty input). Enforced in buildAthenaPlan below:
// a plan that would exceed the budget fails closed instead of building.
export const ATHENA_MAX_PLAN_TOOL_CALL_STEPS = 8;

export function buildAthenaPlan(input: AthenaPlanBuildInput): AthenaPlan {
  const planId = input.planId ?? randomUUID();
  const { intent, riskHint } = input.routerResult;

  // Mutate intent with no discovered candidate stays a clarification (the
  // kernel denies it by policy). With candidates - today only the
  // exactly-parsed assign-crew / assign-technician discovery - the plan
  // carries draft tool_call steps at high risk; per-step permission,
  // security-risk, confirmation, and action-engine gates in the kernel
  // are unchanged and decide execution.
  if (intent === MUTATE_BUSINESS_RECORD_INTENT && input.candidateTools.length === 0) {
    return {
      version: "1.0.0",
      planId,
      status: "needs_clarification",
      intent,
      risk: "high",
      steps: [buildClarifyingQuestionStep()],
      requiredApprovals: [],
      assumptions: ["No registered tool exists for this capability."],
    };
  }

  const steps = buildToolCallSteps(input.candidateTools, input.toolRegistry);
  // athena:perf budget (fail-closed): a plan that would exceed the
  // max-tool-call-steps budget is never built. The kernel offers at most
  // 2 tools per intent today, so this fires only on an unbounded or
  // mis-scoped candidate list — the request fails instead of fanning out
  // to a 21-tool plan.
  const toolCallSteps = steps.filter((step) => step.kind === "tool_call").length;
  if (toolCallSteps > ATHENA_MAX_PLAN_TOOL_CALL_STEPS) {
    throw new AthenaPlannerError(
      `Cannot build a plan with ${toolCallSteps} tool_call steps: exceeds the max plan tool-call budget of ${ATHENA_MAX_PLAN_TOOL_CALL_STEPS} (athena:perf)`,
    );
  }
  // No steps means nothing further to evaluate - trivially ready. Any real
  // tool_call step stays "draft" until the kernel's policy_check stage
  // evaluates it (athena-permissions), never "ready" from the planner alone.
  const status: AthenaPlanStatus = steps.length === 0 ? "ready" : "draft";

  return {
    version: "1.0.0",
    planId,
    status,
    intent,
    risk: riskHint,
    steps,
    requiredApprovals: [],
    assumptions: [],
  };
}
