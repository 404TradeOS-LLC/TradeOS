/**
 * Athena material-intake prototype (review-only draft, not for merge as-is).
 *
 * Turns a jobsite photo or handwritten note into a DRAFT material list:
 * quantities + waste, priced only from Costbook supplier observations.
 * Nothing here writes to an estimate, customer, or invoice record; a draft
 * list reaches a customer-facing estimate only after Billy reviews it.
 *
 * Pricing honesty rules (AIE-003 D1/D2):
 * - Supplier material prices are current for 90 days from observation.
 * - Older observations are labelled stale, never silently refreshed.
 * - Unmatched lines stay unpriced; no price is ever invented.
 */

export type MaterialIntakeSource = "jobsite_photo" | "handwritten_note";

/** One material line as extracted from a photo or note by the provider. */
export interface ExtractedMaterialItem {
  description: string;
  quantity: number;
  unit: string;
  /** Waste allowance percent proposed by extraction; defaults applied in service. */
  wastePct?: number;
  /** Extraction confidence 0..1; low confidence forces a review label. */
  confidence: number;
}

export interface MaterialIntakeExtraction {
  source: MaterialIntakeSource;
  items: ExtractedMaterialItem[];
  /** Free-text observations the extractor could not quantify. */
  unquantifiedNotes: string[];
}

/**
 * Extraction boundary. Production wiring would call the configured Gemini
 * provider (same path as existing jobsite photo analysis); the prototype
 * ships fixture extractors so proof runs with zero model spend.
 */
export interface MaterialIntakeExtractor {
  extract(input: { source: MaterialIntakeSource; payload: string }): Promise<MaterialIntakeExtraction>;
}

export type DraftLinePriceState = "current" | "stale" | "unmatched";

export interface DraftMaterialLine {
  description: string;
  quantity: number;
  unit: string;
  wastePct: number;
  /** Quantity including waste, rounded up to whole purchase units. */
  quantityWithWaste: number;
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
  } | null;
  /** Visible review labels; empty only for current, high-confidence lines. */
  labels: string[];
}

export interface DraftMaterialList {
  source: MaterialIntakeSource;
  /** Always true in the prototype: Billy reviews before any estimate use. */
  requiresReview: true;
  /** Always false: a draft list is never customer-facing. */
  customerFacing: false;
  lines: DraftMaterialLine[];
  unquantifiedNotes: string[];
  /** Sum of priced lines only; unpriced lines are excluded and counted. */
  pricedSubtotal: number;
  unpricedLineCount: number;
  staleLineCount: number;
}
