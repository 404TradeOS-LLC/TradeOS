/**
 * Estimate markup prompt (issue #1395, owner decision Dec 11, 2026).
 *
 * New estimates start at 0% markup — the org's default markup from
 * Settings > Pricing is never seeded silently. While a draft estimate sits
 * at 0% markup (and no target margin is set), the builder prompts the user
 * to set markup explicitly, offering the org default as a one-tap value.
 * The prompt is dismissible and never blocks drafting.
 */

export interface MarkupPromptInput {
  status: string;
  profitPct: number | null | undefined;
  targetMarginPct: number | null | undefined;
  /** Raw Settings > Pricing markupPercent value (string in the settings API). */
  orgDefaultMarkupPercent: string | number | null | undefined;
  dismissed: boolean;
}

export interface MarkupPromptState {
  show: boolean;
  /** One-tap value from Settings > Pricing, or null when unset/invalid/zero. */
  suggestedMarkupPct: number | null;
}

export function parseOrgDefaultMarkupPct(
  value: string | number | null | undefined,
): number | null {
  if (value == null) return null;
  const parsed = typeof value === "number" ? value : Number(value.trim());
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export function markupPromptState(input: MarkupPromptInput): MarkupPromptState {
  const suggestedMarkupPct = parseOrgDefaultMarkupPct(input.orgDefaultMarkupPercent);
  const atZeroMarkup =
    (input.profitPct ?? 0) === 0 && (input.targetMarginPct ?? null) == null;
  return {
    show: input.status === "draft" && atZeroMarkup && !input.dismissed,
    suggestedMarkupPct,
  };
}
