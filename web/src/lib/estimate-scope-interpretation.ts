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
