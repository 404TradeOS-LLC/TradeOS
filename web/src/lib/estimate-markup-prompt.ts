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

/**
 * Pricing editor synchronization (PR #1400 review repair).
 *
 * The Price step's editor initializes its mode/percentage from the
 * estimate once and stays mounted while its stage is hidden, so a
 * pricing change made outside the editor — the markup prompt's one-tap
 * Apply — left the editor showing the stale 0%, and pressing Apply
 * there silently removed the markup just accepted. The editor adopts
 * a changed server pricing state only when it still matches the last
 * server state it saw (no unsaved divergence to clobber).
 */
export type PricingMode = "markup" | "targetMargin";

export interface PricingEditorState {
  mode: PricingMode;
  value: string;
}

export function serverPricingState(
  profitPct: number | null | undefined,
  targetMarginPct: number | null | undefined,
): PricingEditorState {
  return {
    mode: targetMarginPct != null ? "targetMargin" : "markup",
    value: String(targetMarginPct ?? profitPct ?? 0),
  };
}

function samePricingValue(a: string, b: string): boolean {
  if (a === b) return true;
  // Compare by numeric value, not raw text: saving "0.0" stores 0, and
  // the editor retaining "0.0" must not read as an unsaved edit when
  // the prompt applies markup. Empty/invalid input stays distinct.
  if (a.trim() === "" || b.trim() === "") return false;
  const parsedA = Number(a);
  const parsedB = Number(b);
  return Number.isFinite(parsedA) && Number.isFinite(parsedB) && parsedA === parsedB;
}

function samePricingState(a: PricingEditorState, b: PricingEditorState): boolean {
  return a.mode === b.mode && samePricingValue(a.value, b.value);
}

export function syncPricingEditorState(
  editor: PricingEditorState,
  lastServer: PricingEditorState,
  server: PricingEditorState,
): { editor: PricingEditorState; lastServer: PricingEditorState } {
  if (samePricingState(server, lastServer)) return { editor, lastServer };
  return {
    editor: samePricingState(editor, lastServer) ? server : editor,
    lastServer: server,
  };
}

/**
 * Pricing-response cache reconciliation (PR #1400 repair, extended to
 * the PricingPanel's own Apply / overhead-tax save).
 *
 * A confirmed pricing write returns the repriced estimate, but the
 * builder display reads the cached estimate detail. Relying on the
 * follow-up detail GET alone means a slow, stale, or failed refresh
 * leaves the pre-apply total on screen — the applied price only
 * appears after a reload, while Finalize would lock the saved total
 * unseen. Merging the confirmed response into the cached detail
 * first makes the applied price visible immediately; the refresh
 * still runs afterwards and remains the full-record authority.
 *
 * The write response carries pricing fields only, so the cached line
 * items are preserved. Review-checklist attestations are likewise
 * preserved when the response predates a tick the cache already
 * shows: a pricing response is not authority over the checklist,
 * and the follow-up refresh reconciles the stored timestamps.
 */
export interface EstimateDetailCacheShape {
  lineItems: unknown;
  exclusionsReviewedAt: string | null;
  priceSourcesReviewedAt: string | null;
}

export function reconcileEstimatePricingResponse<
  Detail extends EstimateDetailCacheShape,
  Updated extends Partial<EstimateDetailCacheShape>,
>(current: Detail | undefined, updated: Updated): Detail | undefined {
  if (!current) return current;
  return {
    ...current,
    ...updated,
    lineItems: current.lineItems,
    exclusionsReviewedAt: updated.exclusionsReviewedAt ?? current.exclusionsReviewedAt,
    priceSourcesReviewedAt: updated.priceSourcesReviewedAt ?? current.priceSourcesReviewedAt,
  };
}
