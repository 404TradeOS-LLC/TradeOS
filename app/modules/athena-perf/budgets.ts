/**
 * athena:perf budget table — every budget the `npm run athena:perf` gate
 * enforces, with the source of each number.
 *
 * Sourcing rule (Volume 12, "Performance budgets — athena:perf"): a number
 * is copied from the code or design doc that already carries it, and the
 * gate fails if the recorded number and the code's number ever drift apart
 * (see BUD-001 in the runner). A number with no source anywhere in the repo
 * is NOT invented silently: it is recorded here with status "proposed",
 * with the explicit reasoning, and marked PROPOSED in Volume 12 so a
 * founder can correct it. Only one budget in this table is proposed:
 * max plan tool-call steps — the A5/A6 plans and
 * docs/athena/13-deployment/README.md all say "must define max plan steps,
 * max tool calls" without giving a number, and a repo-wide search finds
 * no number to copy.
 *
 * No live-model calls, no network, no database: the gate measures the real
 * seams (context assembler, budget admission, planner, lifecycle, spend-cap
 * parsing, Fake provider) against fixture/recorded runs and fails closed
 * when a budget is exceeded.
 */
import { ATHENA_CONTEXT_BUDGET, ATHENA_PROVIDER_AGGREGATE_BUDGET } from "../athena-context-engine/budget";
import { ATHENA_DEFAULT_MAX_ROUND_TRIPS } from "../athena-kernel/lifecycle";
import { GEMINI_DEFAULT_MODEL, GEMINI_MAX_OUTPUT_TOKENS } from "../athena-kernel/provider";
import { ATHENA_MAX_MESSAGE_LENGTH } from "../athena-kernel/service";
import { ATHENA_DEFAULT_DAILY_SPEND_CAP_USD } from "../athena-kernel/spendCap";
import { ATHENA_MAX_PLAN_TOOL_CALL_STEPS } from "../athena-planner/planner";

export type PerfBudgetFamily = "context" | "planner" | "model" | "tool-fanout";
export type PerfBudgetStatus = "enforced" | "proposed";

export interface PerfBudget {
  id: string;
  family: PerfBudgetFamily;
  name: string;
  /** The number recorded in the design docs (Volume 12). */
  documented: number | string;
  /** The value the code actually carries — the gate fails if these differ. */
  code: number | string;
  unit: string;
  status: PerfBudgetStatus;
  source: string;
}

export const PERF_BUDGETS: readonly PerfBudget[] = [
  {
    id: "context-c001-bytes",
    family: "context",
    name: "C001 context budget, bytes",
    documented: 131_072,
    code: ATHENA_CONTEXT_BUDGET.maxBytes,
    unit: "bytes",
    status: "enforced",
    source: "app/modules/athena-context-engine/budget.ts ATHENA_CONTEXT_BUDGET; docs/athena/contracts/README.md C001; docs/athena/07-context-engine/README.md",
  },
  {
    id: "context-c001-tokens",
    family: "context",
    name: "C001 context budget, estimated tokens",
    documented: 32_768,
    code: ATHENA_CONTEXT_BUDGET.maxEstimatedTokens,
    unit: "estimated tokens (~4 chars each)",
    status: "enforced",
    source: "app/modules/athena-context-engine/budget.ts ATHENA_CONTEXT_BUDGET; docs/athena/07-context-engine/README.md (32,768, at ~4 chars per token)",
  },
  {
    id: "context-c001-providers",
    family: "context",
    name: "C001 context budget, provider count",
    documented: 4,
    code: ATHENA_CONTEXT_BUDGET.maxProviderCount,
    unit: "providers",
    status: "enforced",
    source: "app/modules/athena-context-engine/budget.ts ATHENA_CONTEXT_BUDGET",
  },
  {
    id: "context-provider-aggregate-bytes",
    family: "context",
    name: "Provider aggregate budget, bytes",
    documented: 98_304,
    code: ATHENA_PROVIDER_AGGREGATE_BUDGET.maxBytes,
    unit: "bytes",
    status: "enforced",
    source: "app/modules/athena-context-engine/budget.ts ATHENA_PROVIDER_AGGREGATE_BUDGET (reserves headroom for the kernel-owned envelope)",
  },
  {
    id: "context-provider-aggregate-tokens",
    family: "context",
    name: "Provider aggregate budget, estimated tokens",
    documented: 24_576,
    code: ATHENA_PROVIDER_AGGREGATE_BUDGET.maxEstimatedTokens,
    unit: "estimated tokens (~4 chars each)",
    status: "enforced",
    source: "app/modules/athena-context-engine/budget.ts ATHENA_PROVIDER_AGGREGATE_BUDGET",
  },
  {
    id: "context-provider-aggregate-count",
    family: "context",
    name: "Provider aggregate budget, provider count",
    documented: 4,
    code: ATHENA_PROVIDER_AGGREGATE_BUDGET.maxProviderCount,
    unit: "providers",
    status: "enforced",
    source: "app/modules/athena-context-engine/budget.ts ATHENA_PROVIDER_AGGREGATE_BUDGET; enforced by app/modules/athena-context-engine/assembler.ts",
  },
  {
    id: "planner-round-trips",
    family: "planner",
    name: "Clarification/degraded round-trip cap",
    documented: 2,
    code: ATHENA_DEFAULT_MAX_ROUND_TRIPS,
    unit: "round trips",
    status: "enforced",
    source: "app/modules/athena-kernel/lifecycle.ts ATHENA_DEFAULT_MAX_ROUND_TRIPS (MEDIUM-3, docs/athena/reviews/A1-parallel-readiness-review.md); overridable via ATHENA_MAX_LIFECYCLE_ROUND_TRIPS",
  },
  {
    id: "planner-max-tool-call-steps",
    family: "tool-fanout",
    name: "Max tool-call steps per plan",
    documented: 8,
    code: ATHENA_MAX_PLAN_TOOL_CALL_STEPS,
    unit: "tool_call steps",
    status: "proposed",
    source:
      "PROPOSED — no number exists in repo docs (A5/A6 plans and docs/athena/13-deployment/README.md say 'must define max plan steps, max tool calls' without giving one). " +
      "Reasoning: measured production discovery offers at most 2 tools per intent (dispatch_overview; 1 for code references, 0 otherwise — " +
      "app/modules/athena-kernel/service.ts selectDiscoveredCandidateTools), while the 2026-11-25 regression planned all 21 registered " +
      "production tools with empty input and failed step validation. 8 is 4x today's measured max (headroom for multi-tool intents to grow) " +
      "and well below the 21-tool unbounded failure mode. Runtime-enforced in app/modules/athena-planner/planner.ts (fail-closed throw); " +
      "a founder may correct the number — record the new number here and in Volume 12 with the reason.",
  },
  {
    id: "model-max-output-tokens",
    family: "model",
    name: "Gemini max output tokens per draft",
    documented: 1_024,
    code: GEMINI_MAX_OUTPUT_TOKENS,
    unit: "output tokens",
    status: "enforced",
    source: "app/modules/athena-kernel/provider.ts GEMINI_MAX_OUTPUT_TOKENS (enforced in the Gemini adapter request; the gate asserts the constant — no live call is made)",
  },
  {
    id: "model-default",
    family: "model",
    name: "Default Gemini model",
    documented: "gemini-3.5-flash-lite",
    code: GEMINI_DEFAULT_MODEL,
    unit: "model id",
    status: "enforced",
    source: "app/modules/athena-kernel/provider.ts GEMINI_DEFAULT_MODEL",
  },
  {
    id: "model-daily-spend-cap-usd",
    family: "model",
    name: "Daily Gemini spend cap, default",
    documented: 1,
    code: ATHENA_DEFAULT_DAILY_SPEND_CAP_USD,
    unit: "USD per org per UTC day",
    status: "enforced",
    source: "app/modules/athena-kernel/spendCap.ts ATHENA_DEFAULT_DAILY_SPEND_CAP_USD (founder-approved 2026-11-26; 0 is the kill switch; overridable via ATHENA_DAILY_SPEND_CAP_USD)",
  },
  {
    id: "model-max-message-length",
    family: "model",
    name: "Max request message length",
    documented: 4_000,
    code: ATHENA_MAX_MESSAGE_LENGTH,
    unit: "characters",
    status: "enforced",
    source: "app/modules/athena-kernel/service.ts ATHENA_MAX_MESSAGE_LENGTH (kernel request validation rejects longer messages)",
  },
];
