// Tier-1 item 4 (2026-12-29): one idempotency key per manual
// record-payment attempt, stable across retries until the attempt is
// confirmed recorded.
//
// The invoice detail page mints a fresh seed key on every server render
// (`createRequestKey={randomUUID()}`). The record-payment action
// revalidates that page on every outcome — including an unconfirmed
// attempt whose payment may already be committed — and React resets the
// uncontrolled form when the action returns an error, so the hidden
// input reverted to the re-rendered seed. A retry then submitted a
// brand-new key and the server could not replay the original payment:
// the same money could be recorded twice.
//
// The fix mirrors the DES-10 proposal attempt key: the resolved key is
// persisted in sessionStorage keyed by invoice, so revalidation,
// form reset, and page reload all reuse the original attempt key. The
// key rotates only once the attempt is confirmed: the action's success
// redirect carries the confirmed key, and resolving against it replaces
// exactly that key with the fresh seed (a newer attempt's key is never
// retired by an older landing URL).

import {
  getIdempotencyKeyStorage,
  isValidIdempotencyKey,
  type IdempotencyKeyStorage,
} from "./proposal-status-check.ts";

export { getIdempotencyKeyStorage, isValidIdempotencyKey };
export type { IdempotencyKeyStorage };

export function buildPaymentIdempotencyStorageKey(invoiceId: string): string {
  return `tradeos:payment-idempotency:${invoiceId}`;
}

/**
 * Resolve the key this form submits.
 *
 * - A stored key wins over the per-render seed, so a retry after
 *   revalidation/reset/reload replays instead of duplicating.
 * - When the stored key is the confirmed attempt's key (the success
 *   redirect carried it back), the attempt is done: the fresh seed
 *   becomes the next attempt's key and replaces it in storage.
 * - With nothing stored (or an invalid stored value), the seed is
 *   adopted and persisted as the attempt key — unless the seed itself
 *   is the confirmed key, in which case a fresh key is minted so a
 *   confirmed attempt can never be resubmitted.
 * - Storage failures fall back to the seed instead of throwing; the
 *   form's in-memory attempt ref still keeps the key stable across
 *   revalidation within the open page.
 */
export function resolvePaymentIdempotencyKey(
  invoiceId: string,
  seed: string,
  storage: IdempotencyKeyStorage | null,
  confirmedKey?: string | null,
): string {
  const freshKey = () => (seed !== confirmedKey && isValidIdempotencyKey(seed) ? seed : crypto.randomUUID());
  if (!storage) return freshKey();
  const storageKey = buildPaymentIdempotencyStorageKey(invoiceId);
  let stored: string | null = null;
  try {
    stored = storage.getItem(storageKey);
  } catch {
    return freshKey();
  }
  if (stored && isValidIdempotencyKey(stored) && stored !== confirmedKey) return stored;
  const next = freshKey();
  try {
    storage.setItem(storageKey, next);
  } catch {
    return seed !== confirmedKey ? seed : next;
  }
  return next;
}

/**
 * Retire a confirmed attempt's key when the form itself is no longer
 * rendered (the payment paid the invoice in full). Storage is removed
 * only when its current value still matches the confirmed key, so
 * revisiting an older landing URL after a newer attempt started cannot
 * delete the newer attempt's key. Best-effort: storage failures are
 * swallowed.
 */
export function clearPaymentIdempotencyKey(
  invoiceId: string,
  storage: IdempotencyKeyStorage | null,
  confirmedKey?: string | null,
): void {
  if (!storage || !confirmedKey) return;
  const storageKey = buildPaymentIdempotencyStorageKey(invoiceId);
  let stored: string | null = null;
  try {
    stored = storage.getItem(storageKey);
  } catch {
    return;
  }
  if (stored !== confirmedKey) return;
  try {
    storage.removeItem(storageKey);
  } catch {
    // Best-effort: a failed removal leaves the confirmed key stored;
    // the next form resolve rotates it via the confirmed-key check.
  }
}
