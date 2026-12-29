import test from "node:test";
import assert from "node:assert/strict";
import {
  buildPaymentIdempotencyStorageKey,
  clearPaymentIdempotencyKey,
  isValidIdempotencyKey,
  resolvePaymentIdempotencyKey,
} from "./payment-idempotency.ts";

// Tier-1 item 4: the record-payment form's idempotency key regenerated
// on revalidation (fresh server seed + React form reset), so a retry of
// an unconfirmed attempt submitted a new key and could double-record.
// These tests pin the attempt-key lifecycle: stable across retries
// until confirmed, rotated only by the confirmed attempt's landing.

const SEED = "11111111-2222-4333-8444-555555555555";
const NEXT_SEED = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const THIRD_SEED = "99999999-8888-4777-a666-555555555555";

function memoryStorage(initial: Record<string, string> = {}) {
  const store = new Map(Object.entries(initial));
  return {
    store,
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
  };
}

test("storage key is scoped by invoice", () => {
  assert.equal(buildPaymentIdempotencyStorageKey("invoice-1"), "tradeos:payment-idempotency:invoice-1");
});

test("first resolve adopts and persists the seed as the attempt key", () => {
  const storage = memoryStorage();
  assert.equal(resolvePaymentIdempotencyKey("invoice-1", SEED, storage), SEED);
  assert.equal(storage.store.get(buildPaymentIdempotencyStorageKey("invoice-1")), SEED);
});

test("retry after revalidation reuses the stored key, not the fresh seed", () => {
  const storage = memoryStorage();
  const attemptKey = resolvePaymentIdempotencyKey("invoice-1", SEED, storage);
  // The action revalidates the detail page on failure/unconfirmed, so
  // the re-rendered form receives a brand-new seed. The retry must
  // still submit the original attempt key so the server replays.
  assert.equal(resolvePaymentIdempotencyKey("invoice-1", NEXT_SEED, storage), attemptKey);
  assert.equal(resolvePaymentIdempotencyKey("invoice-1", THIRD_SEED, storage), attemptKey);
});

test("a different invoice resolves its own key", () => {
  const storage = memoryStorage();
  assert.equal(resolvePaymentIdempotencyKey("invoice-1", SEED, storage), SEED);
  assert.equal(resolvePaymentIdempotencyKey("invoice-2", NEXT_SEED, storage), NEXT_SEED);
});

test("confirmed attempt rotates to the fresh seed for the next payment", () => {
  const storage = memoryStorage();
  const attemptKey = resolvePaymentIdempotencyKey("invoice-1", SEED, storage);
  // Success redirect lands with the confirmed key; the still-open form
  // (partial payment) must not resubmit it for the next payment.
  assert.equal(resolvePaymentIdempotencyKey("invoice-1", NEXT_SEED, storage, attemptKey), NEXT_SEED);
  assert.equal(storage.store.get(buildPaymentIdempotencyStorageKey("invoice-1")), NEXT_SEED);
  // Reloading the same landing URL keeps the rotated key stable.
  assert.equal(resolvePaymentIdempotencyKey("invoice-1", THIRD_SEED, storage, attemptKey), NEXT_SEED);
});

test("an older confirmed landing never retires a newer attempt's key", () => {
  const storage = memoryStorage({ [buildPaymentIdempotencyStorageKey("invoice-1")]: NEXT_SEED });
  assert.equal(resolvePaymentIdempotencyKey("invoice-1", THIRD_SEED, storage, SEED), NEXT_SEED);
  clearPaymentIdempotencyKey("invoice-1", storage, SEED);
  assert.equal(storage.store.get(buildPaymentIdempotencyStorageKey("invoice-1")), NEXT_SEED);
});

test("clear removes only the confirmed key (paid-in-full landing)", () => {
  const storage = memoryStorage({ [buildPaymentIdempotencyStorageKey("invoice-1")]: SEED });
  clearPaymentIdempotencyKey("invoice-1", storage, SEED);
  assert.equal(storage.store.has(buildPaymentIdempotencyStorageKey("invoice-1")), false);
  // No confirmed key carried: nothing is cleared.
  const untouched = memoryStorage({ [buildPaymentIdempotencyStorageKey("invoice-1")]: SEED });
  clearPaymentIdempotencyKey("invoice-1", untouched, null);
  assert.equal(untouched.store.get(buildPaymentIdempotencyStorageKey("invoice-1")), SEED);
});

test("invalid stored value is replaced by the seed", () => {
  const storage = memoryStorage({ [buildPaymentIdempotencyStorageKey("invoice-1")]: "not-a-uuid" });
  assert.equal(resolvePaymentIdempotencyKey("invoice-1", SEED, storage), SEED);
});

test("no storage falls back to the seed, never the confirmed key", () => {
  assert.equal(resolvePaymentIdempotencyKey("invoice-1", SEED, null), SEED);
  const rotated = resolvePaymentIdempotencyKey("invoice-1", SEED, null, SEED);
  assert.notEqual(rotated, SEED);
  assert.ok(isValidIdempotencyKey(rotated));
});

test("storage failures fall back to the seed instead of throwing", () => {
  const blocked = {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("blocked");
    },
    removeItem: () => {
      throw new Error("blocked");
    },
  };
  assert.equal(resolvePaymentIdempotencyKey("invoice-1", SEED, blocked), SEED);
  clearPaymentIdempotencyKey("invoice-1", blocked, SEED);
});
