/**
 * athena:perf fixtures — recorded runs the gate measures against the real
 * seams. No network, no live model calls, no randomness.
 *
 * Recorded production numbers (measured Dec 3, 2026 on origin/main
 * 0dffa062; update with the measurement + reason if the code moves):
 * - PERF_RECORDED_INTENT_FANOUT pins the kernel's per-intent tool
 *   discovery (`app/modules/athena-kernel/service.ts`,
 *   `selectDiscoveredCandidateTools` + `DISPATCH_OVERVIEW_TOOL_IDS`):
 *   dispatch_overview offers 2 tools, code references 1, every other
 *   intent 0. The mutate intent plans a clarifying question instead of
 *   tool calls. These are pinned fixture values, not live reads — the
 *   same pattern as EVAL_ROUTING_CASES — so if kernel discovery changes,
 *   update this table with the new measurement and the reason.
 * - PERF_PRODUCTION_TOOL_COUNT counts the tools
 *   `createProductionAthenaToolRegistry()` registers
 *   (`app/modules/athena-tools/registry.ts`): 5 estimator + 5 dispatcher
 *   + 1 scheduling + 4 office + 4 field + 4 costbook = 23 (recounted
 *   2026-12-14 when assign-crew registered; the Dec 3 pin of 21 had
 *   already drifted by one when the stated-total estimator tool landed).
 *   The 2026-11-25 regression planned the whole catalog with empty
 *   input; the planner comment there still says "20" (stale).
 */
import type { AthenaContextSectionName } from "../athena-context-engine/types";

export interface PerfRecordedIntentFanout {
  intent: string;
  riskHint: "low" | "medium" | "high";
  /** Tools the kernel's discovery offers for this intent. */
  discoveredToolCalls: number;
  /** Clarifying-question steps the planner builds for this intent. */
  clarifyingQuestions: number;
}

export const PERF_RECORDED_INTENT_FANOUT: readonly PerfRecordedIntentFanout[] = [
  { intent: "draft_response", riskHint: "low", discoveredToolCalls: 0, clarifyingQuestions: 0 },
  { intent: "dispatch_overview", riskHint: "low", discoveredToolCalls: 2, clarifyingQuestions: 0 },
  { intent: "knowledge_lookup", riskHint: "low", discoveredToolCalls: 0, clarifyingQuestions: 0 },
  { intent: "code_references", riskHint: "low", discoveredToolCalls: 1, clarifyingQuestions: 0 },
  { intent: "mutate_business_record", riskHint: "high", discoveredToolCalls: 0, clarifyingQuestions: 1 },
];

/** Registered production tools (see the header comment for the count). */
export const PERF_PRODUCTION_TOOL_COUNT = 23;

/** Sections for the baseline context assembly (4 providers, at the budget). */
export const PERF_BASELINE_CONTEXT_SECTIONS: readonly AthenaContextSectionName[] = [
  "knowledgeEngine",
  "dispatch",
  "customers",
  "estimates",
];

/** Sections for the provider-count overflow assembly (5 providers, 1 over). */
export const PERF_OVERFLOW_CONTEXT_SECTIONS: readonly AthenaContextSectionName[] = [
  "knowledgeEngine",
  "dispatch",
  "weather",
  "calendar",
  "customers",
];

/** Per-provider payload for the aggregate-bytes overflow assembly. */
export const PERF_AGGREGATE_OVERFLOW_DATA_BYTES = 40_000;
/** Per-provider maxBytes for that assembly: high enough that only the aggregate rule can fire. */
export const PERF_AGGREGATE_OVERFLOW_PROVIDER_MAX_BYTES = 100_000;

/**
 * Token-only aggregate boundary: two sections whose serialized sizes sum
 * exactly to the aggregate byte budget (49,153 + 49,151 = 98,304) but
 * whose separately rounded token estimates sum past the token budget
 * (ceil(49,153/4) + ceil(49,151/4) = 12,289 + 12,288 = 24,577 > 24,576).
 * Bytes alone would admit both; only the token guard can omit the second.
 */
export const PERF_TOKEN_ONLY_SECTION_BYTES: readonly [number, number] = [49_153, 49_151];

/** Small payload used by the baseline / overflow assemblies. */
export const PERF_SMALL_DATA = { note: "perf fixture" };

/**
 * Model-input admission probe: the knowledgeEngine description starts at
 * this length and is calibrated from the probe measurement (see the
 * runner), exactly like the AIE-003 Slice 2 test sizes its section.
 */
export const PERF_MODEL_ADMISSION_PROBE_DESCRIPTION_LENGTH = 1_000;
/** Bytes under the aggregate budget the admitted case targets. */
export const PERF_MODEL_ADMISSION_HEADROOM_BYTES = 30;
/** Bytes the over-budget case adds past the admitted case. */
export const PERF_MODEL_ADMISSION_OVERAGE_BYTES = 100;
