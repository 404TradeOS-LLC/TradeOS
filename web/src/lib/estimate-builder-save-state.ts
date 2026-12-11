/**
 * Save-state helpers for the estimate builder (issue #1392).
 *
 * Finalize checklist: the two review attestations are server state,
 * but rendering only the server value meant a tick stayed invisible —
 * and Finalize stayed blocked — until the PATCH plus a follow-up GET
 * both landed; when the refresh failed, the saved tick appeared only
 * after a reload. The builder now writes the tick into the estimate
 * query cache optimistically (per field, so one box's save or
 * rollback never disturbs the other), confirms it with the PATCH
 * response's own field, and rolls that field back on failure. The
 * server finalize gate is unchanged and remains authoritative: an
 * optimistic tick can enable the button a beat early, but the
 * backend still refuses to finalize an unreviewed estimate.
 *
 * Line adds: the backend dedupes on (estimateId, sourceKey), but the
 * catalog add minted a fresh key per click and the custom add sent
 * none, so a double-submit during a slow save created a duplicate
 * line. One line intent (one payload fingerprint) now keeps one
 * sourceKey across double-clicks and retries until it succeeds; the
 * builder clears the intent on success so an identical intentional
 * add afterwards is a genuinely new line, and a changed payload is a
 * new intent with a new key.
 */

export type ChecklistField = "exclusionsReviewedAt" | "priceSourcesReviewedAt";

export type ChecklistState = Record<ChecklistField, string | null>;

/** Set one attestation field to an explicit value, preserving the rest. */
export function applyChecklistValue<T extends ChecklistState>(
  estimate: T | undefined,
  field: ChecklistField,
  value: string | null,
): T | undefined {
  if (!estimate) return estimate;
  if (estimate[field] === value) return estimate;
  return { ...estimate, [field]: value };
}

/** Optimistic tick/untick: reviewed stamps `nowIso`, unreviewed clears. */
export function applyChecklistAttestation<T extends ChecklistState>(
  estimate: T | undefined,
  field: ChecklistField,
  reviewed: boolean,
  nowIso: string,
): T | undefined {
  return applyChecklistValue(estimate, field, reviewed ? nowIso : null);
}

export interface LineIntent {
  fingerprint: string;
  sourceKey: string;
}

/**
 * Stable fingerprint for one line-add payload. JSON encoding keeps
 * field boundaries and types distinct ("Cabinets 1" + 1400 never
 * collides with "Cabinets" + 11400).
 */
export function lineIntentFingerprint(
  parts: readonly (string | number | boolean | null | undefined)[],
): string {
  return JSON.stringify(parts);
}

/**
 * Reuse the current intent's sourceKey when the payload is unchanged
 * (double-click, retry after a lost response); mint a new key for a
 * new or changed payload.
 */
export function resolveLineIntent(
  current: LineIntent | null,
  fingerprint: string,
  createSourceKey: () => string,
): LineIntent {
  if (current && current.fingerprint === fingerprint) return current;
  return { fingerprint, sourceKey: createSourceKey() };
}
