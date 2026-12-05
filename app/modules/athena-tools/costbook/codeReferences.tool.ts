import { z } from "zod";
import { defineTool, successResult, warning } from "../../athena-tool-sdk";
import type { AthenaToolDefinition, AthenaWarning } from "../../athena-tool-sdk";
import { listCodeReferencesFromDb } from "../../costbook/codes/service";
import { selectRenderedCodeReferences } from "../../costbook/codes/registry";

export const costbookCodeReferencesInputSchema = z.object({
  state: z.string().regex(/^[A-Za-z]{2}$/).transform((state) => state.toUpperCase()),
  county: z.string().trim().min(1).max(80).optional(),
  topic: z.enum(["signage", "permits", "electrical", "structural", "right-of-way"]).optional(),
  q: z.string().trim().max(120).optional(),
}).strict();

export type CostbookCodeReferencesInput = z.infer<typeof costbookCodeReferencesInputSchema>;
export type CostbookCodeReferencesData = Awaited<ReturnType<typeof listCodeReferencesFromDb>>;

export const COSTBOOK_CODE_REFERENCES_TOOL_ID = "tradeos.athena.tools.costbook.code.references";

/** Research only: official references, no legal/engineering certification or tenant data. */
export function createCostbookCodeReferencesTool(): AthenaToolDefinition<
  CostbookCodeReferencesInput,
  CostbookCodeReferencesData
> {
  return defineTool({
    id: COSTBOOK_CODE_REFERENCES_TOOL_ID,
    version: "1.0.0",
    owner: "athena-tools-costbook",
    name: "Find codes and permits references",
    category: "costbook",
    description:
      "Searches the reviewed Costbook registry for zoning, building, electrical, signage and highway permitting. All citations are unverified for the parcel and must be confirmed with the authority; never asserts compliance, permit approval, fees, wiring or footing specifications.",
    permissions: ["costbook.read"],
    risk: "low",
    confirmationPolicy: "never",
    timeoutMs: 5_000,
    idempotency: "not_supported",
    compensationPolicy: "none",
    inputSchema: costbookCodeReferencesInputSchema,
    async execute(input, _aiContext, execution) {
      const data = await listCodeReferencesFromDb(input);
      const warnings: AthenaWarning[] = [];
      const localReferences = data.items.filter((item) => item.county !== null);
      if (!data.items.length) {
        warnings.push(warning({
          code: "athena_costbook_codes_no_sources",
          message: "No indexed code sources for this jurisdiction and search. Consult the authority directly.",
        }));
      }
      // County coverage is independent of topic/text-filtered results. A state-only
      // citation returned for electrical work does not imply Vigo zoning is absent.
      if (!input.county) {
        warnings.push(warning({
          code: "athena_costbook_codes_county_not_selected",
          message: "No county was selected, so local sources are excluded. Select a county and verify local requirements with the authority.",
        }));
      } else if (localReferences.length === 0) {
        const unfiltered = input.topic || input.q
          ? await listCodeReferencesFromDb({ state: input.state, county: input.county })
          : data;
        if (!unfiltered.items.some((item) => item.county !== null)) {
          warnings.push(warning({
            code: "athena_costbook_codes_local_unindexed",
            message: "No reviewed county references are indexed for this county. Verify local ordinances and permits with the authority.",
          }));
        }
      }
      // Show local citations first. Keep the chat text bounded even as the
      // registry grows, while retaining the tool's existing data envelope.
      // The ordering lives in `selectRenderedCodeReferences` so the AIE-006
      // registry builds `fact` claims from exactly the references shown.
      const references = selectRenderedCodeReferences(data.items);
      const citations = references.map((item) => `${item.citation} — ${item.sourceUrl}`).join("\n");
      const heading = data.total === 0
        ? "No reviewed references matched this search. Contact the authority having jurisdiction."
        : references.length < data.total
          ? `Showing ${references.length} of ${data.total} reviewed references. See Costbook Codes & Permits for the full list.`
          : `Found ${data.total} reviewed reference(s).`;
      return successResult<CostbookCodeReferencesData>({
        summary: [heading, citations, data.disclaimer].filter(Boolean).join("\n"),
        data,
        telemetry: { traceId: execution.traceId, executionId: execution.executionId },
        warnings,
      });
    },
  });
}
