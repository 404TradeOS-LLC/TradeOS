// Athena web-research tool (Slice S-B, approved design Dec 23, 2026).
//
// Registered dark in createProductionAthenaToolRegistry (Slice S-C): its
// required feature flag reaches discovery/execution only while
// ATHENA_WEB_RESEARCH_ENABLED is on, and the service additionally refuses
// unless the per-org opt-in (default OFF), a corpus miss, PII-safe query
// admission, and the atomic D4 budget reservation all pass — registration
// alone can never spend. S-D gates launch on eval floor 1.0 + staging
// evidence.
//
// Read-only by construction: the result is a pending-confirmation finding
// with the D2 label verbatim. There is no action, price, or tool-parameter
// output; nothing here can price a line, face a customer, save a record,
// or send anything. Input carries no customer fields, so no customer PII
// can ride into the outbound query through this schema.

import { z } from "zod";
import { defineTool, successResult, warning } from "../../athena-tool-sdk";
import type { AthenaToolDefinition, AthenaWarning } from "../../athena-tool-sdk";
import {
  WEB_RESEARCH_TOOL_ID,
  runWebResearch,
  type WebResearchDependencies,
  type WebResearchOutcome,
} from "../../athena-kernel/webResearchService";

export { WEB_RESEARCH_TOOL_ID };

export const webResearchInputSchema = z
  .object({
    question: z.string().trim().min(8).max(500),
    questionClass: z.enum(["install_spec", "code_permit", "product_compatibility", "method"]),
    // Trigger discipline (D1 automatic on miss): the caller asserts the
    // corpus outcome; anything but miss/low_confidence refuses in-service.
    corpusOutcome: z.enum(["miss", "low_confidence", "hit", "not_searched"]),
    jurisdiction: z.string().trim().min(2).max(80).optional(),
    product: z.string().trim().min(2).max(120).optional(),
  })
  .strict();

export type WebResearchInput = z.infer<typeof webResearchInputSchema>;
export type WebResearchToolData = WebResearchOutcome;

export interface WebResearchToolDependencies {
  /** Resolve service deps for the authenticated execution scope (S-C wiring). */
  resolveDependencies: (scope: { orgId: string; actorUserId: string }) => WebResearchDependencies;
}

const REFUSAL_SUMMARIES: Record<string, string> = {
  "corpus-hit": "Not researched: the knowledge corpus already covers this.",
  "corpus-not-searched": "Not researched: the knowledge corpus has not been searched yet.",
  "global-flag-off": "Web research is not enabled.",
  "org-not-opted-in": "Web research is not enabled for this organization.",
  "daily-count-cap-reached": "Web research daily limit reached for this organization.",
  "sub-budget-exhausted": "Web research budget for today is used up.",
  "daily-cap-exhausted": "Athena's daily budget for today is used up.",
  "daily-cap-disabled": "Web research is not enabled.",
  "query-empty-after-redaction":
    "Not researched: the question did not contain enough technical subject to build a PII-safe query. Name the product, material, or code topic and try again.",
};

export function createWebResearchTool(
  deps: WebResearchToolDependencies,
): AthenaToolDefinition<WebResearchInput, WebResearchToolData> {
  return defineTool({
    id: WEB_RESEARCH_TOOL_ID,
    version: "1.0.0",
    owner: "athena-tools-research",
    name: "Research the web (unverified)",
    category: "costbook",
    description:
      "Last-resort cited web research after a knowledge-corpus miss, for install specs, code/permit rules, product compatibility, and methods only. Never for pricing, customer data, or scheduling. Returns an unverified finding pending contractor confirmation; it cannot price, save, or send anything.",
    permissions: ["costbook.read"],
    risk: "low",
    confirmationPolicy: "never",
    timeoutMs: 30_000,
    idempotency: "not_supported",
    compensationPolicy: "none",
    requiredFeatureFlags: ["athena-web-research"],
    inputSchema: webResearchInputSchema,
    async execute(input, _aiContext, execution) {
      const outcome = await runWebResearch(
        {
          orgId: execution.orgId,
          actorUserId: execution.actor.id,
          requestId: execution.requestId,
          traceId: execution.traceId,
          question: input.question,
          questionClass: input.questionClass,
          corpusOutcome: input.corpusOutcome,
          jurisdiction: input.jurisdiction,
          product: input.product,
          signal: execution.cancellationSignal,
          deadline: execution.deadline,
        },
        deps.resolveDependencies({ orgId: execution.orgId, actorUserId: execution.actor.id }),
      );
      const telemetry = { traceId: execution.traceId, executionId: execution.executionId };
      if (outcome.status === "finding") {
        const { finding } = outcome;
        const citations = finding.citations
          .map((citation) => `[Tier ${citation.tier}] ${citation.publisher} — ${citation.sourceUrl}`)
          .join("\n");
        return successResult<WebResearchToolData>({
          summary: `Web — ${finding.label}\n${finding.claim}\n${citations}\nConfirm before using this in any draft; it cannot price a line or go to a customer unconfirmed.`,
          data: outcome,
          telemetry,
        });
      }
      const warnings: AthenaWarning[] = [
        warning({
          code: `athena_web_research_${outcome.status}`,
          message:
            outcome.status === "refused"
              ? (REFUSAL_SUMMARIES[outcome.reason] ?? "Web research was refused.")
              : outcome.status === "rejected"
                ? "Web research found no usable Tier 1/2 source for this; nothing was saved as a finding."
                : "Web research is temporarily unavailable.",
        }),
      ];
      return successResult<WebResearchToolData>({
        summary: warnings[0].message,
        data: outcome,
        telemetry,
        warnings,
      });
    },
  });
}
