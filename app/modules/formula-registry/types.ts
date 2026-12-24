/**
 * Formula registry foundation types.
 *
 * Billy decided the calculator/formula-registry origin for the 31 held
 * construction calculations on 2026-12-23. Every definition in this
 * slice is HELD: no formula is exposed to Athena, a customer surface,
 * or an estimate until Billy approves the exact set as registry
 * definitions (reviewer of record). There is deliberately no
 * environment flag or runtime switch that can enable a held formula;
 * approval lands as a reviewed code change recording the exact set.
 *
 * Arithmetic is deterministic TypeScript in registry.ts — never an LLM
 * and never evaluation of the display `expression` string.
 */

/** D2 label (AIE-003): on every result, held refusal included. */
export const FORMULA_D2_LABEL =
  "unverified — reference data, confirm before quoting";

/** Safety banner carried by every registry result and refusal. */
export const FORMULA_SAFETY_BANNER =
  "UNVERIFIED — REFERENCE DATA, CONFIRM BEFORE QUOTING. " +
  "Do NOT use this formula to choose or size a wire, beam, footing, pier, " +
  "or protective system, and do not treat it as regulatory sizing or " +
  "engineering approval. Product yield/coverage and labor rates require " +
  "the exact product source and dated evidence. Never place a result in " +
  "a customer-facing estimate draft without review.";

/**
 * The only status in the foundation slice. A future approval slice adds
 * an approved status together with Billy's exact-set approval record;
 * until then nothing in this module can compute for a caller.
 */
export type FormulaStatus = "held_pending_exact_set_approval";

export type FormulaInputGuard =
  | "positive"
  | "nonNegative"
  | "positiveInteger"
  /** Decimal ratio strictly below 1 (target gross margin). */
  | "decimalLessThanOne";

export interface FormulaInputSpec {
  name: string;
  unit: string;
  guard: FormulaInputGuard;
}

export interface FormulaSupportingReference {
  publisher: string;
  title: string;
  url: string;
  /** Supporting link only; not a page containing the formula. */
  relationship: "linked_conversion_or_method_reference";
  /** 180-day link recheck date confirmed 2026-12-23; stale-labelled after. */
  recheckBy: string;
}

export interface FormulaProvenance {
  origin: "collector_derived";
  archiveRecordId: string;
  archiveSha256: string;
  contentSha256: string;
  collectedOn: string;
  recordStatus: string;
  supportingReference: FormulaSupportingReference | null;
}

export interface FormulaDefinition {
  id: string;
  version: number;
  status: FormulaStatus;
  trade: string;
  title: string;
  /** Display/provenance only. Never parsed or evaluated at runtime. */
  expression: string;
  inputs: readonly FormulaInputSpec[];
  outputUnit: string;
  applicabilityNote: string;
  workedExample: {
    inputs: Readonly<Record<string, number>>;
    expected: number;
    inputOrigin: "synthetic_example";
  };
  provenance: FormulaProvenance;
}

/** Caller-supplied values keyed by input name. */
export type FormulaInputs = Readonly<Record<string, unknown>>;

export interface FormulaHeldRefusal {
  ok: false;
  code: "held_pending_exact_set_approval" | "unknown_formula";
  formulaId: string;
  status: FormulaStatus | null;
  message: string;
  labels: readonly [typeof FORMULA_D2_LABEL];
  banner: typeof FORMULA_SAFETY_BANNER;
  requiresReview: true;
  customerFacing: false;
}

export interface FormulaEvalCaseResult {
  caseId: string;
  formulaId: string;
  kind: "worked_example" | "domain_guard" | "held_gate" | "banner";
  passed: boolean;
  detail: string;
}

export interface FormulaRegistryEvalReport {
  /** Regression floor for this registry: every case must pass. */
  floor: 1.0;
  total: number;
  passed: number;
  accuracy: number;
  pass: boolean;
  cases: readonly FormulaEvalCaseResult[];
}
