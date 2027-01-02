/**
 * Model-aware Gemini spend estimation (Jan 2, 2027 audit:
 * ~/workspace/your_files/athena-gemini-audit-jan2/).
 *
 * The trap this closes: ATHENA_GEMINI_MODEL is env-overridable, but the
 * estimator hardcoded Flash-Lite rates. An override to a model Google
 * silently routes to a pricier tier (gemini-3.5-flash -> 3.6 Flash at
 * $1.50/$7.50 per 1M, Jan 1, 2027) would undercount the $1/day cap by
 * ~3-5x. Rates below are Jan 1, 2027 paid-tier standard prices from the
 * audit; estimatedUsd remains a telemetry estimate, never the bill.
 */
export interface GeminiModelPrice {
  inputUsdPerMillion: number;
  outputUsdPerMillion: number;
  /** Model Google actually bills, when routing differs from the name sent. */
  billedAs?: string;
}

export const GEMINI_MODEL_PRICES: Readonly<Record<string, GeminiModelPrice>> = {
  "gemini-3.5-flash-lite": { inputUsdPerMillion: 0.3, outputUsdPerMillion: 2.5 },
  // Silent deprecation routing (audit Jan 2, 2027): billed as 3.6 Flash.
  "gemini-3.5-flash": { inputUsdPerMillion: 1.5, outputUsdPerMillion: 7.5, billedAs: "gemini-3.6-flash" },
  "gemini-3.6-flash": { inputUsdPerMillion: 1.5, outputUsdPerMillion: 7.5 },
  "gemini-3.7-flash": { inputUsdPerMillion: 1.5, outputUsdPerMillion: 7.5, billedAs: "gemini-3.8-flash" },
  "gemini-3.8-flash": { inputUsdPerMillion: 1.5, outputUsdPerMillion: 7.5 },
  "gemini-3-flash-preview": { inputUsdPerMillion: 0.5, outputUsdPerMillion: 3.0 },
};

/**
 * Unknown model: fail closed. Priced at 10x the highest known tier so an
 * unpriced override exhausts the daily cap quickly instead of spending
 * invisibly at lite rates. This is a guard bound, not a price claim.
 */
export const GEMINI_UNKNOWN_MODEL_PRICE: GeminiModelPrice = {
  inputUsdPerMillion: 15,
  outputUsdPerMillion: 75,
};

export function geminiPriceForModel(model: string): GeminiModelPrice & { known: boolean } {
  const price = GEMINI_MODEL_PRICES[model.trim().toLowerCase()];
  return price ? { ...price, known: true } : { ...GEMINI_UNKNOWN_MODEL_PRICE, known: false };
}

export function estimateGeminiUsd(
  model: string,
  inputTokens: number | undefined,
  outputTokens: number | undefined,
): number | undefined {
  if (inputTokens === undefined || outputTokens === undefined) return undefined;
  const price = geminiPriceForModel(model);
  return (
    (inputTokens * price.inputUsdPerMillion) / 1_000_000 +
    (outputTokens * price.outputUsdPerMillion) / 1_000_000
  );
}
