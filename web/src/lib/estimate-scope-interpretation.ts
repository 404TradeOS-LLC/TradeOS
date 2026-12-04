import { clientFetch } from "./clientApi";
import type { EstimateScopeClarification } from "./estimate-scope-clarification";

// ATHENA UNDERSTOOD (Option A, 2026-11-30): the saved scope
// re-interpreted on read. The backend re-derives this deterministically
// from the project's saved scope on every GET — nothing is persisted, so
// the summary the assist page shows is always reproducible from the
// saved scope. Mirrors
// `SavedScopeInterpretation` in
// `app/modules/ai-estimate-assist/types.ts`.

export interface ParsedScopeQuantity {
  type: "area" | "length" | "volume" | "count" | "squares" | "hours" | "dimension";
  value: number;
  unit: "SF" | "LF" | "CY" | "EA" | "SQ" | "HR";
  sourceText: string;
}

export interface ParsedContractorScope {
  normalizedText: string;
  detectedTrade: string | null;
  quantities: ParsedScopeQuantity[];
  materials: string[];
  siteConstraints: string[];
  missingInformation: string[];
}

export interface SavedScopeInterpretation {
  estimateId: string;
  scopeOfWork: string;
  parsedScope: ParsedContractorScope | null;
  clarification: EstimateScopeClarification | null;
  detectedTrade: string | null;
  confidenceScore: number;
}

// ATHENA UNDERSTOOD in the builder Scope stage (2026-11-30): client-side
// read of the same endpoint the assist page reads server-side
// (`GET /api/v1/estimates/:id/ai-estimator/interpretation`). No draft is
// generated, nothing is persisted, and no LLM is called — the backend
// replays the deterministic parse over the stored scope. Goes through the
// same-origin proxy like the clarification read in
// `./estimate-scope-clarification.ts`; the caller shows the same
// nonblocking notice + retry as the clarification read on failure,
// never a blocking error.
export async function getSavedScopeInterpretation(estimateId: string) {
  const response = await clientFetch<{ interpretation: SavedScopeInterpretation }>(
    `/estimates/${encodeURIComponent(estimateId)}/ai-estimator/interpretation`,
    { cache: "no-store" },
  );
  return response.interpretation;
}
