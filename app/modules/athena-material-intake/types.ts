/**
 * Athena material intake — live photo/note extraction (successor to the
 * #1513 fixture-backed prototype; design:
 * docs/athena/roadmap/athena-material-intake-live-extraction-design.md).
 *
 * Turns a jobsite photo or handwritten note into a DRAFT material list:
 * quantities + waste, priced only from Costbook supplier observations.
 * Nothing here writes to an estimate, customer, or invoice record; a draft
 * list reaches a customer-facing estimate only after a human reviews it.
 *
 * Pricing honesty rules (AIE-003 D1/D2):
 * - Supplier material prices are current for 90 days from observation
 *   (labor, when it is ever priced here, is current for 12 months — this
 *   module prices materials only, so labor lines stay unpriced gaps).
 * - Older observations are labelled stale + unverified, never silently
 *   refreshed; a fresh observation always wins over a stale one.
 * - Unmatched or unit-mismatched lines stay unpriced; no price is ever
 *   invented, and a price the model tries to supply is dropped.
 */

export type MaterialIntakeSource = "jobsite_photo" | "handwritten_note";

/** Where an extraction actually came from. Fixture output is sample data,
 * never the user's photo/note, and must be labelled as such wherever it
 * is shown. */
export type ExtractionProvenance = "gemini" | "fixture";

export type ExtractionFallbackReason =
  | "flag-off"
  | "provider-not-google"
  | "credentials-missing"
  | "spend-cap-reached"
  | "spend-check-failed"
  | "organization-drafts-paused"
  | "organization-policy-unavailable"
  | "provider-error";

/** One material line as extracted from a photo or note by the provider. */
export interface ExtractedMaterialItem {
  description: string;
  quantity: number;
  unit: string;
  /** Waste allowance percent proposed by extraction; defaults applied in service. */
  wastePct?: number;
  /** Extraction confidence 0..1; low confidence forces a review label. */
  confidence: number;
  /** Short visible-evidence note from the extractor (what it saw/read). */
  evidence?: string;
}

export interface MaterialIntakeExtraction {
  source: MaterialIntakeSource;
  items: ExtractedMaterialItem[];
  /** Free-text observations the extractor could not quantify. */
  unquantifiedNotes: string[];
  provenance: ExtractionProvenance;
  /** Model id when provenance is "gemini"; absent for fixtures. */
  model?: string;
  /** Why fixture data was used; absent on a live extraction. */
  fallbackReason?: ExtractionFallbackReason;
  /** Non-fatal honesty warnings (dropped prices, merged duplicates, …). */
  warnings: string[];
  /** Chargeable usage for the spend ledger; absent for fixtures. */
  usage?: { inputTokens?: number; outputTokens?: number; estimatedUsd?: number };
}

export interface MaterialIntakeInput {
  source: MaterialIntakeSource;
  /**
   * Base64 JPEG (no data: prefix), prepared client-side by
   * web/src/lib/athena-photo.ts (metadata stripped, ≤700k chars).
   * Required for jobsite_photo; for handwritten_note it is a photo of
   * the note and noteText may be omitted.
   */
  photoBase64?: string;
  /** Transcribed/typed note text. Required for handwritten_note when no
   * photo of the note is supplied. Treated as untrusted content. */
  noteText?: string;
}

/**
 * Extraction boundary. The live implementation is the Gemini vision
 * extractor in extraction.ts, gated by
 * ATHENA_MATERIAL_INTAKE_LIVE_EXTRACTION_ENABLED; fixture extractors keep
 * proof runs at zero model spend and are the labelled fallback whenever
 * live extraction is off, unconfigured, over the spend cap, or failing.
 */
export interface MaterialIntakeExtractor {
  extract(input: MaterialIntakeInput): Promise<MaterialIntakeExtraction>;
}

export type DraftLinePriceState = "current" | "stale" | "unmatched";

export interface DraftMaterialLine {
  description: string;
  quantity: number;
  unit: string;
  wastePct: number;
  /** Quantity including waste, rounded up to whole purchase units. */
  quantityWithWaste: number;
  confidence: number;
  evidence?: string;
  priceState: DraftLinePriceState;
  /** Costbook unit price; null when unmatched (never invented). */
  unitPrice: number | null;
  priceUnit: string | null;
  /** quantityWithWaste * unitPrice; null when unmatched. */
  lineTotal: number | null;
  /** Costbook trace for priced lines; null when unmatched. */
  costbookTrace: {
    supplier: string;
    productKey: string;
    productName: string;
    observedAt: string;
    ageDays: number;
    matchScore: number;
  } | null;
  /** Visible review labels; empty only for current, high-confidence lines. */
  labels: string[];
}

export interface DraftMaterialList {
  source: MaterialIntakeSource;
  /** Always true: a human reviews before any estimate use (D2). */
  requiresReview: true;
  /** Always false: a draft list is never customer-facing. */
  customerFacing: false;
  provenance: ExtractionProvenance;
  fallbackReason?: ExtractionFallbackReason;
  warnings: string[];
  lines: DraftMaterialLine[];
  unquantifiedNotes: string[];
  /** Sum of priced lines only; unpriced lines are excluded and counted. */
  pricedSubtotal: number;
  unpricedLineCount: number;
  staleLineCount: number;
}
