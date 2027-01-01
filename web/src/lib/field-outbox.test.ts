import test from "node:test";
import assert from "node:assert/strict";
import {
  FIELD_OUTBOX_MAX_ATTEMPTS,
  FIELD_OUTBOX_MAX_ENTRIES,
  applyFieldOutboxOutcome,
  classifyFieldOutboxFlush,
  enqueueFieldNote,
  fieldOutboxRetryDelayMs,
  fieldOutboxStorageKey,
  isFieldOutboxEntryStale,
  parseFieldOutbox,
  removeFieldOutboxEntry,
  sendableFieldOutboxEntries,
  serializeFieldOutbox,
  type FieldOutboxEntry,
} from "./field-outbox.ts";

const NOW = new Date("2026-12-26T23:40:00.000Z");

function note(overrides: Partial<FieldOutboxEntry> = {}): FieldOutboxEntry {
  return {
    kind: "job-note",
    clientMutationId: "mut-1",
    jobId: "job-1",
    body: "Gate code changed, office please update.",
    queuedAt: "2026-12-26T23:00:00.000Z",
    attempts: 0,
    ...overrides,
  };
}

test("outbox storage key is scoped per user", () => {
  assert.equal(fieldOutboxStorageKey("user-1"), "tradeos-field-outbox:user-1");
  assert.equal(fieldOutboxStorageKey("  user-1  "), "tradeos-field-outbox:user-1");
  assert.equal(fieldOutboxStorageKey(null), "tradeos-field-outbox");
  assert.equal(fieldOutboxStorageKey(""), "tradeos-field-outbox");
});

test("enqueue appends a trimmed note without mutating the input", () => {
  const before: FieldOutboxEntry[] = [];
  const result = enqueueFieldNote(before, {
    clientMutationId: "mut-1",
    jobId: "job-1",
    body: "  Left the side gate latched.  ",
    queuedAt: NOW.toISOString(),
  });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(before.length, 0);
  assert.equal(result.entries.length, 1);
  assert.equal(result.entry.body, "Left the side gate latched.");
  assert.equal(result.entry.attempts, 0);
});

test("enqueue refuses empty, oversized, duplicate, and over-cap notes", () => {
  const base = { clientMutationId: "mut-1", jobId: "job-1", queuedAt: NOW.toISOString() };
  assert.deepEqual(enqueueFieldNote([], { ...base, body: "   " }), { ok: false, reason: "empty" });
  assert.deepEqual(enqueueFieldNote([], { ...base, body: "x".repeat(5_001) }), {
    ok: false,
    reason: "too-long",
  });
  assert.deepEqual(
    enqueueFieldNote([note()], { ...base, body: note().body }),
    { ok: false, reason: "duplicate" },
  );
  // Same id, different content is a conflict to surface, not a
  // silent duplicate drop (mirrors the server replay scope check).
  assert.deepEqual(enqueueFieldNote([note()], { ...base, body: "again" }), {
    ok: false,
    reason: "conflict",
  });
  assert.deepEqual(
    enqueueFieldNote([note()], { ...base, jobId: "job-2", body: note().body }),
    { ok: false, reason: "conflict" },
  );
  const full = Array.from({ length: FIELD_OUTBOX_MAX_ENTRIES }, (_, i) =>
    note({ clientMutationId: `mut-${i}` }),
  );
  assert.deepEqual(
    enqueueFieldNote(full, { ...base, clientMutationId: "mut-new", body: "one more" }),
    { ok: false, reason: "full" },
  );
});

test("serialize/parse round-trips entries including parked state", () => {
  const entries = [note(), note({ clientMutationId: "mut-2", attempts: 2, parkedReason: "Job closed." })];
  assert.deepEqual(parseFieldOutbox(serializeFieldOutbox(entries)), entries);
});

test("parse tolerates corrupt, foreign, and partially invalid storage", () => {
  assert.deepEqual(parseFieldOutbox(null), []);
  assert.deepEqual(parseFieldOutbox("not json"), []);
  assert.deepEqual(parseFieldOutbox(JSON.stringify({ version: 99, entries: [note()] })), []);
  assert.deepEqual(parseFieldOutbox(JSON.stringify({ version: 1, entries: "nope" })), []);
  const mixed = JSON.stringify({
    version: 1,
    entries: [
      note(),
      { kind: "job-transition", clientMutationId: "mut-x", jobId: "job-1" },
      note({ clientMutationId: "mut-1", body: "duplicate id" }),
      note({ clientMutationId: "mut-3", body: "" }),
      note({ clientMutationId: "mut-4", queuedAt: "not-a-date" }),
      note({ clientMutationId: "mut-5", attempts: -1 }),
    ],
  });
  const parsed = parseFieldOutbox(mixed);
  assert.deepEqual(
    parsed.map((entry) => entry.clientMutationId),
    ["mut-1"],
  );
  // The stored duplicate id carried a different body, so the retained
  // entry parks for review instead of auto-sending either version.
  assert.match(parsed[0].parkedReason ?? "", /conflicts/);
});

test("parse drops an exact stored duplicate without parking the original", () => {
  const raw = JSON.stringify({ version: 1, entries: [note(), note()] });
  const parsed = parseFieldOutbox(raw);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].parkedReason, undefined);
});

test("sendable entries are oldest-first and skip parked and stale notes", () => {
  const entries = [
    note({ clientMutationId: "newer", queuedAt: "2026-12-26T23:30:00.000Z" }),
    note({ clientMutationId: "older", queuedAt: "2026-12-26T22:00:00.000Z" }),
    note({ clientMutationId: "parked", parkedReason: "Refused." }),
    note({ clientMutationId: "stale", queuedAt: "2026-12-01T00:00:00.000Z" }),
    note({ clientMutationId: "exhausted", attempts: FIELD_OUTBOX_MAX_ATTEMPTS }),
  ];
  assert.deepEqual(
    sendableFieldOutboxEntries(entries, NOW).map((entry) => entry.clientMutationId),
    ["older", "newer"],
  );
  assert.equal(isFieldOutboxEntryStale(entries[3], NOW), true);
  assert.equal(isFieldOutboxEntryStale(entries[0], NOW), false);
});

test("flush classification: sent, retry, park on refusal, park at attempt cap", () => {
  assert.deepEqual(classifyFieldOutboxFlush(note(), {}), { type: "sent" });
  assert.deepEqual(classifyFieldOutboxFlush(note(), { transportFailed: true }), { type: "retry" });
  assert.deepEqual(classifyFieldOutboxFlush(note(), { serverError: "Job not found." }), {
    type: "park",
    reason: "Job not found.",
  });
  // Audit FLOW-2: transient server failure retries, never parks.
  assert.deepEqual(
    classifyFieldOutboxFlush(note(), { serverError: "Unable to save this note.", serverRetryable: true }),
    { type: "retry" },
  );
  const lastAttempt = note({ attempts: FIELD_OUTBOX_MAX_ATTEMPTS - 1 });
  const outcome = classifyFieldOutboxFlush(lastAttempt, { transportFailed: true });
  assert.equal(outcome.type, "park");
});

test("applying outcomes removes sent, counts retries, and parks refusals", () => {
  const entries = [note(), note({ clientMutationId: "mut-2" })];
  assert.deepEqual(
    applyFieldOutboxOutcome(entries, "mut-1", { type: "sent" }).map((e) => e.clientMutationId),
    ["mut-2"],
  );
  const retried = applyFieldOutboxOutcome(entries, "mut-1", { type: "retry" });
  assert.equal(retried[0].attempts, 1);
  assert.equal(retried[0].parkedReason, undefined);
  const parked = applyFieldOutboxOutcome(entries, "mut-2", { type: "park", reason: "Refused." });
  assert.equal(parked[1].parkedReason, "Refused.");
  assert.equal(entries[0].attempts, 0, "input is not mutated");
  assert.deepEqual(removeFieldOutboxEntry(entries, "missing"), entries);
});

test("retry delay backs off exponentially and caps at five minutes", () => {
  assert.equal(fieldOutboxRetryDelayMs(0), 5_000);
  assert.equal(fieldOutboxRetryDelayMs(1), 10_000);
  assert.equal(fieldOutboxRetryDelayMs(3), 40_000);
  assert.equal(fieldOutboxRetryDelayMs(20), 5 * 60_000);
});
