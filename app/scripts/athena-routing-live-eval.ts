import "dotenv/config";
import { resolveGeminiModel } from "../modules/athena-kernel/configuration";
import {
  GEMINI_API_BASE_URL,
  GEMINI_USD_PER_MILLION_INPUT_TOKENS,
  GEMINI_USD_PER_MILLION_OUTPUT_TOKENS,
} from "../modules/athena-kernel/provider";
import { EVAL_ROUTING_ACCURACY_FLOOR } from "../modules/athena-eval/runner";
import {
  compareRoutingCandidates,
  createIncumbentRoutingCandidate,
  createModelRoutingCandidate,
  formatRoutingCandidateReport,
  resolveRoutingLiveEvalGate,
  runRoutingCandidateEval,
  type EvalRoutingModelGeneration,
} from "../modules/athena-eval/routingCandidate";

/**
 * AIE-019 live C1 comparison — MANUAL ONLY, supplemental, never the
 * gate (docs/athena/12-testing/README.md "Model evaluation / routing
 * — AIE-019"). Scores model-routed intent classification (candidate
 * C1, current Gemini model) on the same 44 EVAL_ROUTING_CASES the
 * deterministic gate scores the incumbent on, through the eval-only
 * harness in modules/athena-eval/routingCandidate.ts. Production
 * routing is untouched: the candidate is not an
 * AthenaRoutingStrategy and is never registered with
 * routeAthenaRequest (whose synchronous seam is what blocked this
 * comparison in the first place).
 *
 * Fail-closed: refuses to run unless ATHENA_ROUTING_LIVE_EVAL=1 and
 * GEMINI_API_KEY is present, and the PER-RUN budget stays at or
 * below the daily-cap value (ATHENA_DAILY_SPEND_CAP_USD, default $1)
 * with no cap change. This is a per-run limit only: persisted daily
 * spend is neither consulted nor recorded, so repeated invocations
 * each receive a fresh per-run allowance — it does not enforce the
 * $1/day cap. Cases run sequentially; the harness admits a case
 * only when spend so far plus a conservative reserved per-case
 * bound fits the budget, and a truncated or below-floor run is
 * recorded as blocked — never retried with a bigger budget. There
 * is no per-case retry either: a provider error scores that case
 * wrong, so spend is never burned invisibly. CI never sets the
 * opt-in.
 *
 * Run (from app/, in an environment that actually has the key):
 *   ATHENA_ROUTING_LIVE_EVAL=1 npm run athena:eval:routing-live
 *
 * Exit codes: 0 = comparison completed at or above the
 * deterministic floor (supplemental, not a gate); 2 = gate refused
 * (no opt-in / no key / over cap); 3 = blocked (budget-truncated,
 * incomplete spend accounting, or below the deterministic floor).
 */

// Classification answers are one small JSON object; 256 output
// tokens is generous headroom and bounds per-case spend well under
// the draft path's 1,024. Temperature 0: routing is a classification,
// and the incumbent it is compared against is deterministic.
const ROUTING_LIVE_EVAL_MAX_OUTPUT_TOKENS = 256;
const ROUTING_LIVE_EVAL_TIMEOUT_MS = 30_000;
// Conservative per-case reservation bound: the fixed classification
// prompt plus a fixture message is well under 8,192 input tokens,
// and output is capped above. The harness reserves this bound
// before admitting each case, so estimated spend cannot cross the
// per-run budget by starting one call too many; unmeasured usage is
// charged at the bound instead of reading as free.
const ROUTING_LIVE_EVAL_RESERVED_CASE_USD =
  (8192 / 1_000_000) * GEMINI_USD_PER_MILLION_INPUT_TOKENS +
  (ROUTING_LIVE_EVAL_MAX_OUTPUT_TOKENS / 1_000_000) *
    GEMINI_USD_PER_MILLION_OUTPUT_TOKENS;

interface GeminiGenerateContentResponse {
  candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number;
    totalTokenCount?: number;
  };
  modelVersion?: string;
}

async function main(): Promise<void> {
  const gate = resolveRoutingLiveEvalGate(process.env);
  if (!gate.allowed) {
    console.error("[athena-routing-live-eval] refused to run:");
    for (const reason of gate.reasons) console.error(`  - ${reason}`);
    console.error(
      "This is the expected state in lane/CI environments. The deterministic gate (npm run athena:eval) remains the gate; the live half runs only where a key exists, with explicit opt-in.",
    );
    process.exitCode = 2;
    return;
  }

  // Presence was verified by the gate; the value is used only as the
  // x-goog-api-key header (never a ?key= query parameter, never
  // logged), mirroring modules/athena-kernel/provider.ts.
  const apiKey = process.env.GEMINI_API_KEY as string;
  const model = resolveGeminiModel(process.env);

  const generate = async (
    prompt: string,
  ): Promise<EvalRoutingModelGeneration> => {
    const url = `${GEMINI_API_BASE_URL}/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0,
          maxOutputTokens: ROUTING_LIVE_EVAL_MAX_OUTPUT_TOKENS,
          thinkingConfig: { thinkingLevel: "LOW" },
        },
      }),
      signal: AbortSignal.timeout(ROUTING_LIVE_EVAL_TIMEOUT_MS),
    });
    if (!response.ok) {
      // Status only — response bodies can echo request details and
      // must never reach the report.
      throw new Error(`Gemini generateContent HTTP ${response.status}`);
    }
    const payload = (await response.json()) as GeminiGenerateContentResponse;
    const text = (payload.candidates?.[0]?.content?.parts ?? [])
      .map((part) => part.text ?? "")
      .join("");
    const inputTokens = payload.usageMetadata?.promptTokenCount;
    let outputTokens =
      payload.usageMetadata?.candidatesTokenCount !== undefined ||
      payload.usageMetadata?.thoughtsTokenCount !== undefined
        ? (payload.usageMetadata?.candidatesTokenCount ?? 0) +
          (payload.usageMetadata?.thoughtsTokenCount ?? 0)
        : undefined;
    // Aggregate fallback (mirrors the production provider): with no
    // output breakdown, validated total - prompt is the output count,
    // so calculable usage is never dropped to unmeasured.
    const totalTokens = payload.usageMetadata?.totalTokenCount;
    if (
      outputTokens === undefined &&
      inputTokens !== undefined &&
      Number.isSafeInteger(inputTokens) &&
      inputTokens >= 0 &&
      totalTokens !== undefined &&
      Number.isSafeInteger(totalTokens) &&
      totalTokens >= inputTokens
    ) {
      outputTokens = totalTokens - inputTokens;
    }
    const estimatedUsd =
      inputTokens !== undefined && outputTokens !== undefined
        ? (inputTokens / 1_000_000) * GEMINI_USD_PER_MILLION_INPUT_TOKENS +
          (outputTokens / 1_000_000) * GEMINI_USD_PER_MILLION_OUTPUT_TOKENS
        : undefined;
    return {
      text,
      usage: {
        inputTokens,
        outputTokens,
        estimatedUsd,
        model: payload.modelVersion ?? model,
      },
    };
  };

  const incumbent = await runRoutingCandidateEval(
    createIncumbentRoutingCandidate(),
    { budgetUsd: gate.budgetUsd },
  );
  console.log(formatRoutingCandidateReport(incumbent));
  console.log("");

  const candidate = await runRoutingCandidateEval(
    createModelRoutingCandidate({
      label: `C1 model-routed intent classification (${model})`,
      reservedCaseUsd: ROUTING_LIVE_EVAL_RESERVED_CASE_USD,
      generate,
    }),
    { budgetUsd: gate.budgetUsd },
  );
  console.log(formatRoutingCandidateReport(candidate));
  console.log("");

  const comparison = compareRoutingCandidates(incumbent, candidate);
  console.log(`Decision rule verdict: ${comparison.verdict}`);
  console.log(comparison.detail);
  console.log(
    "Supplemental only: no routing change follows from this run without the recorded decision (Volume 12).",
  );
  // Documented live procedure (Volume 12): a run below the
  // deterministic floor stops and is recorded as blocked, exactly
  // like a budget-truncated run — never a quiet pass. This live-run
  // status is separate from the unchanged deterministic CI gate.
  const belowFloor =
    candidate.intentAccuracyReport.rate < EVAL_ROUTING_ACCURACY_FLOOR;
  if (!candidate.complete || !candidate.accountingComplete || belowFloor) {
    console.log(
      `BLOCKED: ${!candidate.complete ? "budget-truncated run" : !candidate.accountingComplete ? "incomplete spend accounting" : `intent accuracy ${candidate.intentAccuracyReport.rate.toFixed(4)} below the deterministic floor ${EVAL_ROUTING_ACCURACY_FLOOR.toFixed(4)}`}; recorded as blocked, not retried with a bigger budget.`,
    );
    process.exitCode = 3;
  }
}

main().catch((error: unknown) => {
  console.error(
    `[athena-routing-live-eval] failed: ${error instanceof Error ? error.message : "unknown error"}`,
  );
  process.exitCode = 1;
});
