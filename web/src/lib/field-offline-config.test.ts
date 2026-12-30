import test from "node:test";
import assert from "node:assert/strict";
import { isFieldOfflineQueueEnabled } from "./field-offline-config.ts";

test("field offline queue is off unless explicitly enabled", () => {
  assert.equal(isFieldOfflineQueueEnabled({}), false);
  assert.equal(isFieldOfflineQueueEnabled({ FIELD_OFFLINE_QUEUE_ENABLED: "false" }), false);
  assert.equal(isFieldOfflineQueueEnabled({ FIELD_OFFLINE_QUEUE_ENABLED: "1" }), false);
  assert.equal(isFieldOfflineQueueEnabled({ FIELD_OFFLINE_QUEUE_ENABLED: "TRUE" }), false);
});

test("field offline queue enables outside production when switched on", () => {
  assert.equal(isFieldOfflineQueueEnabled({ FIELD_OFFLINE_QUEUE_ENABLED: "true" }), true);
  assert.equal(
    isFieldOfflineQueueEnabled({ FIELD_OFFLINE_QUEUE_ENABLED: "true", VERCEL_ENV: "preview" }),
    true,
  );
  assert.equal(
    isFieldOfflineQueueEnabled({ FIELD_OFFLINE_QUEUE_ENABLED: "true", VERCEL_ENV: "development" }),
    true,
  );
});

test("field offline queue stays dark in Vercel Production even when switched on", () => {
  assert.equal(
    isFieldOfflineQueueEnabled({ FIELD_OFFLINE_QUEUE_ENABLED: "true", VERCEL_ENV: "production" }),
    false,
  );
});

test("field offline queue fence is host-independent (Render production marker)", () => {
  assert.equal(
    isFieldOfflineQueueEnabled({ FIELD_OFFLINE_QUEUE_ENABLED: "true", TRADEOS_ENVIRONMENT: "production" }),
    false,
  );
  assert.equal(
    isFieldOfflineQueueEnabled({ FIELD_OFFLINE_QUEUE_ENABLED: "true", TRADEOS_ENVIRONMENT: "staging" }),
    true,
  );
});
