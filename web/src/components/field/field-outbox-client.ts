"use client";

import {
  enqueueFieldNote,
  fieldOutboxStorageKey,
  parseFieldOutbox,
  serializeFieldOutbox,
  type EnqueueResult,
  type FieldOutboxEntry,
} from "@/lib/field-outbox";

/** Fired after any outbox write so the connectivity notice can re-read. */
export const FIELD_OUTBOX_CHANGED_EVENT = "tradeos-field-outbox-changed";

const EMPTY_OUTBOX: FieldOutboxEntry[] = [];
let snapshotCache: { key: string; raw: string | null; entries: FieldOutboxEntry[] } | null = null;

/**
 * useSyncExternalStore pair for the outbox. The snapshot is cached by
 * raw storage value so React sees a stable reference between writes.
 */
export function subscribeFieldOutbox(onChange: () => void): () => void {
  window.addEventListener(FIELD_OUTBOX_CHANGED_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(FIELD_OUTBOX_CHANGED_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

export function fieldOutboxSnapshot(userScope: string): FieldOutboxEntry[] {
  const key = fieldOutboxStorageKey(userScope);
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(key);
  } catch {
    return EMPTY_OUTBOX;
  }
  if (snapshotCache && snapshotCache.key === key && snapshotCache.raw === raw) {
    return snapshotCache.entries;
  }
  const entries = parseFieldOutbox(raw);
  snapshotCache = { key, raw, entries };
  return entries;
}

export function fieldOutboxServerSnapshot(): FieldOutboxEntry[] {
  return EMPTY_OUTBOX;
}

export function loadFieldOutbox(userScope: string): FieldOutboxEntry[] {
  try {
    return parseFieldOutbox(window.localStorage.getItem(fieldOutboxStorageKey(userScope)));
  } catch {
    // Storage can throw (private mode, quota, disabled cookies). A field
    // workspace that cannot read its outbox must still render.
    return [];
  }
}

export function saveFieldOutbox(userScope: string, entries: readonly FieldOutboxEntry[]): boolean {
  try {
    window.localStorage.setItem(fieldOutboxStorageKey(userScope), serializeFieldOutbox(entries));
  } catch {
    return false;
  }
  window.dispatchEvent(new Event(FIELD_OUTBOX_CHANGED_EVENT));
  return true;
}

export function queueFieldNote(
  userScope: string,
  input: { jobId: string; body: string },
): EnqueueResult & { stored?: boolean } {
  const result = enqueueFieldNote(loadFieldOutbox(userScope), {
    clientMutationId: crypto.randomUUID(),
    jobId: input.jobId,
    body: input.body,
    queuedAt: new Date().toISOString(),
  });
  if (!result.ok) return result;
  return { ...result, stored: saveFieldOutbox(userScope, result.entries) };
}
