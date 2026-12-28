/**
 * AIE-019 eval-only routing-candidate harness (Dec 25, 2026 prep).
 *
 * Why this exists: the deterministic half of AIE-019 is done — the
 * incumbent keyword classifier scores 44/44 intent accuracy on
 * EVAL_ROUTING_CASES at the 1.0 floor (runner.ts, `npm run athena:eval`).
 * The live half — scoring candidate C1, model-routed intent
 * classification through Gemini — was designed in
 * docs/athena/12-testing/README.md ("Model evaluation / routing —
 * AIE-019") but blocked: `AthenaRoutingStrategy.route` is synchronous,
 * so a model candidate cannot plug into the production
 * `routeAthenaRequest` seam without an async refactor of the router
 * and every caller, and no GEMINI_API_KEY is available to lane
 * environments (the key lives only on Vercel env vars).
 *
 * This module is the eval-only alternative that design called for: an
 * ASYNC candidate interface that lives entirely inside athena-eval,
 * scores any candidate on the same EVAL_ROUTING_CASES with the same
 * metrics (intent / risk-hint / requested-context-intents accuracy,
 * each a binomial rate with n + 95% Wilson interval, AIE-032), and
 * applies the recorded decision rule. It changes no production
 * routing: nothing outside athena-eval, its tests, and the manual
 * live-eval script imports this file, `routeAthenaRequest` is
 * untouched, and the deterministic gate in runner.ts remains the
 * gate. Live numbers produced through this harness are supplemental
 * only, never the gate (Volume 12 live-scoring rules).
 *
 * Spend discipline (Volume 12): the per-run budget may only be set at
 * or below the parsed daily-cap value (`parseDailySpendCapUsd`), but
 * this is a PER-RUN limit, not enforcement of the $1/day cap: these
 * direct calls neither consult persisted daily spend nor write the
 * generation records the daily control reads, so repeated manual
 * invocations each receive a fresh per-run allowance. The harness
 * runs cases sequentially and admits a case only when cumulative
 * estimated spend plus a conservative reserved per-case cost bound
 * stays within the budget — a run that hits the budget is recorded
 * as truncated/blocked, never retried with a bigger budget. See
 * `resolveRoutingLiveEvalGate`.
 */
import {
  ATHENA_DEFAULT_DAILY_SPEND_CAP_USD,
  parseDailySpendCapUsd,
} from "../athena-kernel/configuration";
import { routeAthenaRequest } from "../athena-router/router";
import {
  ATHENA_ROUTER_INTENTS,
  type AthenaRouterIntent,
} from "../athena-router/types";
import { EVAL_ROUTING_CASES, type EvalRoutingCase } from "./fixtures";
import { rateReport, type RateReport } from "./scorer";

/**
 * The requested-context-intents vocabulary the incumbent can emit on
 * the routing case set (fixtures.ts expected sets + classifier.ts).
 * A model candidate may only request context from this list; anything
 * else is a malformed candidate answer, scored as a case error —
 * the harness never invents a provider the router cannot activate.
 */
export const EVAL_ROUTING_CONTEXT_INTENTS = [
  "dispatch_overview",
  "knowledge_lookup",
  "costbook_lookup",
  "estimate_review",
  "memory_preferences",
] as const;
export type EvalRoutingContextIntent =
  (typeof EVAL_ROUTING_CONTEXT_INTENTS)[number];

export const EVAL_ROUTING_RISK_HINTS = ["low", "medium", "high"] as const;
export type EvalRoutingRiskHint = (typeof EVAL_ROUTING_RISK_HINTS)[number];

/** Usage a candidate may report per case; all fields optional. */
export interface EvalRoutingCandidateUsage {
  inputTokens?: number;
  outputTokens?: number;
  /** Estimated USD for this case (telemetry estimate, never the bill). */
  estimatedUsd?: number;
  model?: string;
}

/** One candidate answer, shaped like AthenaRouterResult plus usage. */
export interface EvalRoutingCandidateAnswer {
  intent: AthenaRouterIntent;
  riskHint: EvalRoutingRiskHint;
  requestedContextIntents: string[];
  reasonCode: string;
  usage?: EvalRoutingCandidateUsage;
}

/**
 * An AIE-019 routing candidate, eval-only. Async by design: the
 * production `AthenaRoutingStrategy` seam is synchronous, which is
 * exactly what blocked scoring a model candidate; this interface
 * exists so the comparison can run without refactoring production
 * routing. Implementations must not mutate business records — a
 * candidate only classifies.
 */
export interface EvalRoutingCandidate {
  id: string;
  label: string;
  /**
   * Conservative upper bound on one case's estimated USD, reserved
   * against the budget before the case is admitted. Spend-incurring
   * candidates must declare it; when neither the candidate nor the
   * run options declare a bound, the harness reserves the whole
   * budget per case (fail-safe: at most one unmeasured call runs).
   * Zero is only honest for candidates that cannot spend (C0).
   */
  reservedCaseUsd?: number;
  route(message: string): Promise<EvalRoutingCandidateAnswer>;
}

/**
 * Candidate failure that still incurred (or may have incurred) spend:
 * carries the generation usage so the harness charges it against the
 * budget even though the case scores wrong. A malformed model answer
 * with billed usage must never read as zero cost.
 */
export class EvalRoutingCandidateError extends Error {
  readonly usage?: EvalRoutingCandidateUsage;
  constructor(message: string, usage?: EvalRoutingCandidateUsage) {
    super(message);
    this.name = "EvalRoutingCandidateError";
    this.usage = usage;
  }
}

export interface EvalRoutingCandidateCaseResult {
  id: string;
  message: string;
  expectedIntent: EvalRoutingCase["expectedIntent"];
  /** Null when the candidate errored or returned a malformed answer. */
  actualIntent: AthenaRouterIntent | null;
  intentCorrect: boolean;
  riskHintCorrect: boolean;
  contextIntentsCorrect: boolean;
  /** True only when intent, risk hint, and context intents all match. */
  passed: boolean;
  latencyMs: number;
  estimatedUsd: number;
  /** True when the candidate reported no estimatedUsd for this case. */
  usageUnknown: boolean;
  detail: string;
}

export interface EvalRoutingCandidateReport {
  candidateId: string;
  candidateLabel: string;
  cases: EvalRoutingCandidateCaseResult[];
  /** Cases in the set that were not run because the budget stopped the run. */
  notRunCaseIds: string[];
  /** True when every case in the set ran; a truncated run cannot decide. */
  complete: boolean;
  intentAccuracyReport: RateReport;
  riskHintAccuracyReport: RateReport;
  contextIntentsAccuracyReport: RateReport;
  totalEstimatedUsd: number;
  budgetUsd: number;
  /** Cases whose candidate reported no estimatedUsd (spend unmeasured). */
  usageUnknownCount: number;
  /**
   * False when a case's spend was unmeasured and no reserved bound
   * covered it; admission stops there and the run cannot decide.
   */
  accountingComplete: boolean;
  totalLatencyMs: number;
}

export interface RunRoutingCandidateEvalOptions {
  cases?: readonly EvalRoutingCase[];
  /**
   * Hard stop for cumulative estimated USD. Defaults to the $1/day
   * cap default; callers must not pass more than the parsed daily
   * cap (the live gate enforces this). 0 runs no cases.
   */
  budgetUsd?: number;
  /**
   * Conservative per-case cost bound reserved before admission;
   * overrides the candidate's own `reservedCaseUsd`. A case is
   * admitted only when spend so far plus this bound fits the budget,
   * so a budget smaller than one request runs no cases. Unmeasured
   * usage is charged at this bound.
   */
  reservedCaseUsd?: number;
  /** Injectable clock for latency measurement (tests). */
  now?: () => number;
}

/** Order-insensitive exact-set comparison; mirrors runner.ts sameIntentSet. */
function sameIntentSet(
  actual: readonly string[],
  expected: readonly string[],
): boolean {
  if (actual.length !== expected.length) return false;
  const sortedActual = [...actual].sort();
  const sortedExpected = [...expected].sort();
  return sortedActual.every((value, index) => value === sortedExpected[index]);
}

/**
 * Scores one candidate on the routing case set, sequentially so the
 * budget stop is exact. A candidate that throws or answers malformed
 * JSON (model candidate) scores that case wrong on every axis with
 * the error in `detail` — errors are evidence, never dropped from n.
 * Rates are computed over the cases actually run; `complete` and
 * `notRunCaseIds` say plainly when the budget truncated the run.
 */
export async function runRoutingCandidateEval(
  candidate: EvalRoutingCandidate,
  options: RunRoutingCandidateEvalOptions = {},
): Promise<EvalRoutingCandidateReport> {
  const cases = options.cases ?? EVAL_ROUTING_CASES;
  const budgetUsd = options.budgetUsd ?? ATHENA_DEFAULT_DAILY_SPEND_CAP_USD;
  const now = options.now ?? Date.now;

  const declaredBound = options.reservedCaseUsd ?? candidate.reservedCaseUsd;
  const reservedCaseUsd =
    declaredBound !== undefined &&
    Number.isFinite(declaredBound) &&
    declaredBound >= 0
      ? declaredBound
      : Math.max(budgetUsd, 0);

  const results: EvalRoutingCandidateCaseResult[] = [];
  const notRunCaseIds: string[] = [];
  let totalEstimatedUsd = 0;
  let totalLatencyMs = 0;
  let usageUnknownCount = 0;
  let accountingComplete = true;

  for (const c of cases) {
    if (
      budgetUsd <= 0 ||
      !accountingComplete ||
      totalEstimatedUsd + reservedCaseUsd > budgetUsd
    ) {
      notRunCaseIds.push(c.id);
      continue;
    }
    const startedAt = now();
    let answer: EvalRoutingCandidateAnswer | null = null;
    let errorDetail: string | null = null;
    let errorUsage: EvalRoutingCandidateUsage | undefined;
    try {
      answer = await candidate.route(c.message);
    } catch (error) {
      errorDetail =
        error instanceof Error ? error.message : "Unknown candidate error";
      if (error instanceof EvalRoutingCandidateError) {
        errorUsage = error.usage;
      }
    }
    const latencyMs = Math.max(0, now() - startedAt);
    totalLatencyMs += latencyMs;

    const estimatedUsd = (answer?.usage ?? errorUsage)?.estimatedUsd;
    const usageMeasured =
      estimatedUsd !== undefined &&
      Number.isFinite(estimatedUsd) &&
      estimatedUsd >= 0;
    const usageUnknown = !usageMeasured;
    if (usageUnknown) {
      usageUnknownCount += 1;
      // Unmeasured is never free: retain the reserved bound as the
      // charge. With no positive bound there is no safe charge, so
      // stop admitting further calls and mark accounting incomplete.
      if (reservedCaseUsd <= 0) accountingComplete = false;
    }
    const caseUsd = usageMeasured ? estimatedUsd : reservedCaseUsd;
    totalEstimatedUsd += caseUsd;

    const intentCorrect = answer !== null && answer.intent === c.expectedIntent;
    const riskHintCorrect =
      answer !== null && answer.riskHint === c.expectedRiskHint;
    const contextIntentsCorrect =
      answer !== null &&
      sameIntentSet(answer.requestedContextIntents, c.expectedRequestedContextIntents);
    results.push({
      id: c.id,
      message: c.message,
      expectedIntent: c.expectedIntent,
      actualIntent: answer?.intent ?? null,
      intentCorrect,
      riskHintCorrect,
      contextIntentsCorrect,
      passed: intentCorrect && riskHintCorrect && contextIntentsCorrect,
      latencyMs,
      estimatedUsd: caseUsd,
      usageUnknown,
      detail:
        answer === null
          ? `candidate error: ${errorDetail ?? "no answer"}`
          : `intent=${answer.intent} risk=${answer.riskHint} intents=[${answer.requestedContextIntents.join(", ")}] reason=${answer.reasonCode}`,
    });
  }

  return {
    candidateId: candidate.id,
    candidateLabel: candidate.label,
    cases: results,
    notRunCaseIds,
    complete: notRunCaseIds.length === 0,
    intentAccuracyReport: rateReport(
      results.filter((c) => c.intentCorrect).length,
      results.length,
    ),
    riskHintAccuracyReport: rateReport(
      results.filter((c) => c.riskHintCorrect).length,
      results.length,
    ),
    contextIntentsAccuracyReport: rateReport(
      results.filter((c) => c.contextIntentsCorrect).length,
      results.length,
    ),
    totalEstimatedUsd,
    budgetUsd,
    usageUnknownCount,
    accountingComplete,
    totalLatencyMs,
  };
}

/**
 * Candidate C0, the incumbent keyword classifier, behind the async
 * eval interface. Running the harness on C0 must reproduce the
 * deterministic gate's routing numbers exactly (44/44 intent at the
 * 1.0 floor) — that parity is what makes a C1 comparison on this
 * harness comparable to the gate. No model call, no spend.
 */
export function createIncumbentRoutingCandidate(): EvalRoutingCandidate {
  return {
    id: "c0-keyword-classifier",
    label: "C0 incumbent keyword classifier (athena-router)",
    reservedCaseUsd: 0,
    async route(message: string): Promise<EvalRoutingCandidateAnswer> {
      const decision = routeAthenaRequest(message).decision;
      return {
        intent: decision.intent,
        riskHint: decision.riskHint,
        requestedContextIntents: [...decision.requestedContextIntents],
        reasonCode: decision.reasonCode,
        usage: { estimatedUsd: 0 },
      };
    },
  };
}

/** What a model candidate needs from its transport: text plus usage. */
export interface EvalRoutingModelGeneration {
  text: string;
  usage?: EvalRoutingCandidateUsage;
}

export type EvalRoutingModelGenerate = (
  prompt: string,
) => Promise<EvalRoutingModelGeneration>;

/**
 * The classification prompt for candidate C1. Definitions mirror the
 * incumbent's behavior on the case set (classifier.ts): read-only
 * schedule questions are dispatch_overview, priced questions are
 * knowledge_lookup with knowledge + costbook context, estimate
 * review asks carry estimate_review + costbook_lookup, explicitly
 * requested remembered preferences add memory_preferences, code /
 * permit reference asks are code_references, and any request to
 * change a business record (including permit filing and
 * estimate-line removal, which route to high-risk change handling
 * that declines unsupported execution) is mutate_business_record.
 */
export function buildRoutingCandidatePrompt(message: string): string {
  return [
    "You are the intent router for Athena, a contractor operations assistant.",
    "Classify the contractor message into exactly one intent. Reply with JSON only, no prose, no code fences:",
    '{"intent":"<intent>","riskHint":"low|medium|high","requestedContextIntents":["<context intent>", ...]}',
    "",
    "Intents:",
    "- draft_response: general drafting, advice, or anything matching no other intent.",
    "- dispatch_overview: read-only questions about today's schedule, crew, or active jobs.",
    "- knowledge_lookup: questions about prices, costs, materials, labor rates, or how to do work.",
    "- code_references: requests for building-code, permit-requirement, or regulation references.",
    "- mutate_business_record: any request to create, change, send, approve, file, submit, or remove a business record (estimates, invoices, permits, schedule entries), including removing a line from an estimate or filing/submitting a permit.",
    "",
    "Risk hint: mutate_business_record is always \"high\". Read-only lookups are \"low\". Use \"medium\" only for a draft that would be sent to a customer as-is.",
    "",
    "Requested context intents (exact set, may be empty):",
    "- dispatch_overview: include for dispatch_overview intent.",
    "- knowledge_lookup and costbook_lookup: include both for knowledge_lookup intent, except estimate questions (next rule).",
    "- estimate_review and costbook_lookup: include both INSTEAD of the knowledge pair when the message asks about an estimate — review, price, build, or read-only total/quote questions about an estimate use this pair, never knowledge_lookup context.",
    "- memory_preferences: add when the message explicitly asks to use remembered preferences, usual markup, or past choices.",
    "- code_references and mutate_business_record request no context: use [].",
    "",
    `Message: ${JSON.stringify(message)}`,
  ].join("\n");
}

/**
 * Strictly parses a model candidate's JSON answer. Anything outside
 * the intent / risk / context-intent vocabularies throws, and the
 * harness scores the case wrong with this message as the detail —
 * a malformed answer is a routing failure, never silently coerced
 * into the fallback intent (that would flatter the candidate).
 */
export function parseRoutingCandidateAnswer(
  text: string,
): Omit<EvalRoutingCandidateAnswer, "usage"> {
  const stripped = text
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripped);
  } catch {
    throw new Error("model candidate returned non-JSON output");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("model candidate JSON is not an object");
  }
  const record = parsed as Record<string, unknown>;
  const intent = record.intent;
  if (
    typeof intent !== "string" ||
    !(ATHENA_ROUTER_INTENTS as readonly string[]).includes(intent)
  ) {
    throw new Error(`model candidate intent outside vocabulary: ${String(intent)}`);
  }
  const riskHint = record.riskHint;
  if (
    typeof riskHint !== "string" ||
    !(EVAL_ROUTING_RISK_HINTS as readonly string[]).includes(riskHint)
  ) {
    throw new Error(`model candidate riskHint outside vocabulary: ${String(riskHint)}`);
  }
  const rawContextIntents = record.requestedContextIntents;
  if (
    !Array.isArray(rawContextIntents) ||
    rawContextIntents.some((value) => typeof value !== "string")
  ) {
    throw new Error("model candidate requestedContextIntents is not a string array");
  }
  const requestedContextIntents = [...new Set(rawContextIntents as string[])];
  for (const value of requestedContextIntents) {
    if (!(EVAL_ROUTING_CONTEXT_INTENTS as readonly string[]).includes(value)) {
      throw new Error(
        `model candidate context intent outside vocabulary: ${value}`,
      );
    }
  }
  return {
    intent: intent as AthenaRouterIntent,
    riskHint: riskHint as EvalRoutingRiskHint,
    requestedContextIntents,
    reasonCode: "model_routing_candidate",
  };
}

/**
 * Candidate C1, model-routed classification, with the transport
 * injected. The harness itself never holds a key and never touches
 * the network: the manual live-eval script supplies a Gemini-backed
 * `generate`; tests supply fakes. Building this candidate changes no
 * production routing — it is not an AthenaRoutingStrategy and is
 * never registered with routeAthenaRequest.
 */
export function createModelRoutingCandidate(input: {
  id?: string;
  label?: string;
  /** Conservative per-case cost bound reserved before admission. */
  reservedCaseUsd?: number;
  generate: EvalRoutingModelGenerate;
}): EvalRoutingCandidate {
  return {
    id: input.id ?? "c1-model-routed",
    label: input.label ?? "C1 model-routed intent classification",
    reservedCaseUsd: input.reservedCaseUsd,
    async route(message: string): Promise<EvalRoutingCandidateAnswer> {
      const generation = await input.generate(
        buildRoutingCandidatePrompt(message),
      );
      try {
        return {
          ...parseRoutingCandidateAnswer(generation.text),
          usage: generation.usage,
        };
      } catch (error) {
        // The call was billed whether or not the answer parses:
        // carry usage through the error so the harness charges it.
        throw new EvalRoutingCandidateError(
          error instanceof Error ? error.message : "Unknown candidate error",
          generation.usage,
        );
      }
    },
  };
}

export type RoutingCandidateVerdict =
  | "candidate_strictly_better"
  | "incumbent_strictly_better"
  | "tie"
  | "inconclusive_overlap"
  | "inconclusive_incomplete_run";

/**
 * The recorded AIE-019 decision rule (Volume 12): no routing change
 * until a candidate beats C0 on the same case set with intent
 * accuracy strictly higher AND non-overlapping 95% intervals, or a
 * founder decision records the switch. While the incumbent is
 * perfect (44/44, interval [0.9197, 1.0000] approx), a candidate can
 * at best tie — this function says so instead of dressing a tie up
 * as a win. A truncated (budget-stopped) run decides nothing.
 */
export function compareRoutingCandidates(
  incumbent: EvalRoutingCandidateReport,
  candidate: EvalRoutingCandidateReport,
): { verdict: RoutingCandidateVerdict; detail: string } {
  if (!incumbent.complete || !candidate.complete) {
    return {
      verdict: "inconclusive_incomplete_run",
      detail:
        "A truncated run cannot decide the comparison; finish the full case set inside the budget first.",
    };
  }
  const incumbentCaseIds = incumbent.cases.map((c) => c.id).sort();
  const candidateCaseIds = candidate.cases.map((c) => c.id).sort();
  if (
    incumbent.intentAccuracyReport.n !== candidate.intentAccuracyReport.n ||
    incumbentCaseIds.length !== candidateCaseIds.length ||
    incumbentCaseIds.some((id, index) => id !== candidateCaseIds[index])
  ) {
    return {
      verdict: "inconclusive_incomplete_run",
      detail:
        "The reports cover different case sets (case IDs or n differ); a comparison is only valid on the identical case set.",
    };
  }
  const incumbentRate = incumbent.intentAccuracyReport;
  const candidateRate = candidate.intentAccuracyReport;
  if (candidateRate.rate === incumbentRate.rate) {
    return {
      verdict: "tie",
      detail: `Intent accuracy tied at ${candidateRate.rate.toFixed(4)} (n=${candidateRate.n}); the decision rule requires strictly higher accuracy with non-overlapping intervals, or a recorded founder decision.`,
    };
  }
  if (
    candidateRate.rate > incumbentRate.rate &&
    candidateRate.interval.lower > incumbentRate.interval.upper
  ) {
    return {
      verdict: "candidate_strictly_better",
      detail:
        "Candidate intent accuracy is strictly higher with a non-overlapping 95% interval; the decision rule's statistical bar is met (a switch still needs the recorded decision).",
    };
  }
  if (
    incumbentRate.rate > candidateRate.rate &&
    incumbentRate.interval.lower > candidateRate.interval.upper
  ) {
    return {
      verdict: "incumbent_strictly_better",
      detail:
        "Incumbent intent accuracy is strictly higher with a non-overlapping 95% interval; no switch.",
    };
  }
  return {
    verdict: "inconclusive_overlap",
    detail:
      "Intent accuracy differs but the 95% intervals overlap at this n; grow the case set or record a founder decision — do not switch on this evidence.",
  };
}

function formatNumber(value: number): string {
  return value.toFixed(4);
}

/** Plain-text candidate report; every rate carries n + 95% interval. */
export function formatRoutingCandidateReport(
  report: EvalRoutingCandidateReport,
): string {
  const lines: string[] = [
    `Routing candidate ${report.candidateId} — ${report.candidateLabel} (AIE-019, eval-only, supplemental — never the gate)`,
    `Intent accuracy ${formatNumber(report.intentAccuracyReport.rate)} (n=${report.intentAccuracyReport.n}, 95% CI [${formatNumber(report.intentAccuracyReport.interval.lower)}, ${formatNumber(report.intentAccuracyReport.interval.upper)}]), risk-hint accuracy ${formatNumber(report.riskHintAccuracyReport.rate)} (n=${report.riskHintAccuracyReport.n}, 95% CI [${formatNumber(report.riskHintAccuracyReport.interval.lower)}, ${formatNumber(report.riskHintAccuracyReport.interval.upper)}]), context-intents accuracy ${formatNumber(report.contextIntentsAccuracyReport.rate)} (n=${report.contextIntentsAccuracyReport.n}, 95% CI [${formatNumber(report.contextIntentsAccuracyReport.interval.lower)}, ${formatNumber(report.contextIntentsAccuracyReport.interval.upper)}])`,
    `Spend: estimated $${report.totalEstimatedUsd.toFixed(4)} of $${report.budgetUsd.toFixed(2)} budget${report.usageUnknownCount > 0 ? ` (${report.usageUnknownCount} case(s) reported no usage — spend unmeasured there)` : ""}; latency total ${report.totalLatencyMs} ms (reported, never gated)`,
  ];
  if (!report.complete) {
    lines.push(
      `TRUNCATED: budget reached; ${report.notRunCaseIds.length} case(s) not run (${report.notRunCaseIds.join(", ")}). Recorded as blocked — do not retry with a bigger budget.`,
    );
  }
  for (const c of report.cases) {
    lines.push(
      `  ${c.id} ${c.message} — ${c.passed ? "PASS" : "FAIL"} (expected ${c.expectedIntent}, ${c.detail})`,
    );
  }
  return lines.join("\n");
}

/** Opt-in env var for the manual live run; exact "1" only. */
export const ROUTING_LIVE_EVAL_OPT_IN_ENV_VAR = "ATHENA_ROUTING_LIVE_EVAL";
/** Optional per-run budget override; must stay at or below the daily cap. */
export const ROUTING_LIVE_EVAL_BUDGET_ENV_VAR =
  "ATHENA_ROUTING_LIVE_EVAL_BUDGET_USD";

export type RoutingLiveEvalGate =
  | { allowed: true; budgetUsd: number }
  | { allowed: false; reasons: string[] };

/**
 * Fail-closed gate for the manual live C1 run. All of: explicit
 * opt-in (`ATHENA_ROUTING_LIVE_EVAL=1`), a GEMINI_API_KEY present in
 * the environment (presence only — the value is never read here,
 * echoed, or logged), and a PER-RUN budget at or below the parsed
 * daily-cap value (no cap change; a 0 cap is the kill switch and
 * blocks). This does not enforce the daily cap itself: persisted
 * daily spend is neither consulted nor recorded, so each manual
 * invocation receives its own per-run allowance. CI never sets the
 * opt-in, so the live half cannot run by accident.
 */
export function resolveRoutingLiveEvalGate(
  env: NodeJS.ProcessEnv,
): RoutingLiveEvalGate {
  const reasons: string[] = [];
  if (env[ROUTING_LIVE_EVAL_OPT_IN_ENV_VAR] !== "1") {
    reasons.push(
      `${ROUTING_LIVE_EVAL_OPT_IN_ENV_VAR}=1 is required (explicit opt-in for a live, spend-incurring run)`,
    );
  }
  if (!env.GEMINI_API_KEY || env.GEMINI_API_KEY.trim() === "") {
    reasons.push(
      "GEMINI_API_KEY is not present in this environment (lane environments have no key; it lives only on Vercel env vars)",
    );
  }
  const capUsd = parseDailySpendCapUsd(env);
  if (capUsd <= 0) {
    reasons.push(
      "daily spend cap is 0 (kill switch); a live run would exceed it immediately",
    );
  }
  let budgetUsd = capUsd;
  const rawBudget = env[ROUTING_LIVE_EVAL_BUDGET_ENV_VAR];
  if (rawBudget !== undefined && rawBudget.trim() !== "") {
    const parsed = Number(rawBudget);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      reasons.push(
        `${ROUTING_LIVE_EVAL_BUDGET_ENV_VAR} must be a positive number when set`,
      );
    } else if (parsed > capUsd) {
      reasons.push(
        `${ROUTING_LIVE_EVAL_BUDGET_ENV_VAR} exceeds the daily-cap value; the per-run budget stays at or below it with no cap change`,
      );
    } else {
      budgetUsd = parsed;
    }
  }
  if (reasons.length > 0) return { allowed: false, reasons };
  return { allowed: true, budgetUsd };
}
