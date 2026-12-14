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
 *
 * Freshness (PR #1443 review repair): pricing writes are not
 * serialized — Apply, the overhead/tax save, and the markup prompt
 * can be in flight together, each button checking only its own
 * pending state — and a delayed response carries the complete
 * pricing snapshot from when its write committed. Without a guard,
 * that older snapshot replaces a newer total already confirmed by a
 * later-started write or detail GET, and a failed follow-up refresh
 * leaves the regressed total on screen. Every pricing mutation and
 * refresh GET therefore takes a start sequence from one shared
 * tracker per estimate; a response confirms only when no
 * later-started snapshot has already confirmed, so an
 * earlier-started response can never overwrite a newer confirmed
 * snapshot. The guard also captures the checklist per-field write
 * stamps at mutation start: a field written while the pricing
 * write was in flight (a tick OR a clear) keeps its current cached
 * value instead of the response's older timestamp, while a field
 * with no intervening write adopts the response value.
 */
export interface EstimateDetailCacheShape {
  lineItems: unknown;
  exclusionsReviewedAt: string | null;
  priceSourcesReviewedAt: string | null;
}

export type EstimateChecklistField = "exclusionsReviewedAt" | "priceSourcesReviewedAt";

/** Per-field checklist write stamps (see estimate-builder-save-state). */
export type ChecklistWriteStamps = Partial<Record<EstimateChecklistField, number>>;

export interface PricingReconciliationGuard {
  /** Start sequence within the estimate's shared freshness tracker. */
  sequence: number;
  /** Checklist write stamps captured when the mutation/GET started. */
  checklistStampsAtStart: ChecklistWriteStamps;
}

export interface EstimatePricingFreshness {
  /** Take a guard for a pricing mutation starting now. */
  beginPricing(checklistStampsAtStart: ChecklistWriteStamps): PricingReconciliationGuard;
  /** Take a guard for a detail refresh GET starting now. */
  beginRefresh(checklistStampsAtStart: ChecklistWriteStamps): PricingReconciliationGuard;
  /**
   * Whether a pricing response may write its snapshot into the cache.
   * False when a later-started pricing response or refresh already
   * confirmed a newer snapshot; the caller discards the stale
   * response and keeps the newer total. Confirming raises the
   * watermark to this guard's sequence.
   */
  shouldApplyPricingResponse(guard: PricingReconciliationGuard): boolean;
  /**
   * Whether a refresh GET may write its payload into the cache.
   * False when a newer refresh has started (the pre-existing GET
   * ordering) or a later-started pricing response already confirmed
   * a newer snapshot than this GET could have read. Confirming
   * raises the watermark to this guard's sequence.
   */
  shouldApplyRefresh(guard: PricingReconciliationGuard): boolean;
}

export function createEstimatePricingFreshness(): EstimatePricingFreshness {
  let nextSequence = 0;
  let latestRefreshSequence = 0;
  let latestConfirmedSequence = 0;
  const begin = (checklistStampsAtStart: ChecklistWriteStamps): PricingReconciliationGuard => ({
    sequence: ++nextSequence,
    checklistStampsAtStart: { ...checklistStampsAtStart },
  });
  return {
    beginPricing: begin,
    beginRefresh(checklistStampsAtStart) {
      const guard = begin(checklistStampsAtStart);
      latestRefreshSequence = guard.sequence;
      return guard;
    },
    shouldApplyPricingResponse(guard) {
      if (guard.sequence < latestConfirmedSequence) return false;
      latestConfirmedSequence = guard.sequence;
      return true;
    },
    shouldApplyRefresh(guard) {
      if (guard.sequence !== latestRefreshSequence) return false;
      if (guard.sequence < latestConfirmedSequence) return false;
      latestConfirmedSequence = guard.sequence;
      return true;
    },
  };
}

export function reconcileEstimatePricingResponse<
  Detail extends EstimateDetailCacheShape,
  Updated extends Partial<EstimateDetailCacheShape>,
>(
  current: Detail | undefined,
  updated: Updated,
  guard?: PricingReconciliationGuard,
  checklistStampsNow?: ChecklistWriteStamps,
): Detail | undefined {
  if (!current) return current;
  // A checklist field written after the pricing mutation started
  // (tick or clear) is newer than anything the response can carry:
  // retain the current cached value. With no intervening write the
  // response value is adopted, except that a null response field
  // never unchecks a tick the cache already shows.
  const checklistValue = (field: EstimateChecklistField): string | null => {
    if (guard && checklistStampsNow?.[field] !== guard.checklistStampsAtStart[field]) {
      return current[field];
    }
    return updated[field] ?? current[field];
  };
  return {
    ...current,
    ...updated,
    lineItems: current.lineItems,
    exclusionsReviewedAt: checklistValue("exclusionsReviewedAt"),
    priceSourcesReviewedAt: checklistValue("priceSourcesReviewedAt"),
  };
}
