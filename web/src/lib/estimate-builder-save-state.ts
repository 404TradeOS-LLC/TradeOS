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

/**
 * Overlay checklist fields written after a refresh GET started onto
 * that refresh's payload. The refresh (line-add, pricing) fetches
 * directly and replaces the whole cache entry, so a response read
 * before a checklist PATCH landed would overwrite the confirmed
 * timestamp with `null` and leave the saved box unchecked. Fields
 * written since the refresh started keep their current cache value;
 * everything else (lines, totals) comes from the fresh payload.
 */
export function mergeChecklistFieldsWrittenSince<T extends ChecklistState>(
  fresh: T,
  current: T | undefined,
  fieldsWrittenSince: readonly ChecklistField[],
): T {
  if (!current || fieldsWrittenSince.length === 0) return fresh;
  let merged = fresh;
  for (const field of fieldsWrittenSince) {
    merged = applyChecklistValue(merged, field, current[field]) ?? merged;
  }
  return merged;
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
