import test from "node:test";
import assert from "node:assert/strict";
import {
  FIELD_SYNC_MAX_PHOTO_BYTES,
  applyFieldSyncOutcome,
  buildFieldOfficeReview,
  classifyFieldSyncVerdict,
  enqueueFieldSyncItem,
  fieldSyncItemsFromNotes,
  parseFieldSyncItem,
  partitionFieldSyncScope,
  planFieldSyncFlush,
  summarizeFieldSync,
  validateFieldOfficeReviewDecision,
  type FieldSyncItem,
} from "./field-sync-model.ts";
import { isFieldTargetEnabled } from "./field-target-config.ts";

const SCOPE = { userId: "user-1", orgId: "org-1" };
const NOW = new Date("2026-12-29T23:40:00.000Z");

function item(overrides: Partial<FieldSyncItem> = {}): FieldSyncItem {
  return {
    kind: "photo",
    clientMutationId: "mut-1",
    scope: SCOPE,
    jobId: "job-1",
    queuedAt: "2026-12-29T22:00:00.000Z",
    attempts: 0,
    state: "queued",
    photo: { byteSize: 1_000_000, contentHash: "hash-1", mimeType: "image/jpeg" },
    label: "Roof damage, north slope",
    ...overrides,
  };
}

test("gate is off by default and production fence is host-independent", () => {
  assert.equal(isFieldTargetEnabled({}), false);
  assert.equal(isFieldTargetEnabled({ FIELD_JOBS_FIELD_TARGET_ENABLED: "true" }), true);
  assert.equal(
    isFieldTargetEnabled({ FIELD_JOBS_FIELD_TARGET_ENABLED: "true", VERCEL_ENV: "production" }),
    false,
  );
  // Render-shaped production: no VERCEL_ENV, explicit marker trips fence.
  assert.equal(
    isFieldTargetEnabled({ FIELD_JOBS_FIELD_TARGET_ENABLED: "true", TRADEOS_ENVIRONMENT: "production" }),
    false,
  );
  assert.equal(
    isFieldTargetEnabled({ FIELD_JOBS_FIELD_TARGET_ENABLED: "true", TRADEOS_ENVIRONMENT: "staging" }),
    true,
  );
});

test("parse rejects corrupt, money/lifecycle kinds, and oversized photos", () => {
  assert.equal(parseFieldSyncItem(null), null);
  assert.equal(parseFieldSyncItem(item({ kind: "expense" as never })), null);
  assert.equal(parseFieldSyncItem(item({ kind: "job-transition" as never })), null);
  assert.equal(
    parseFieldSyncItem(item({ photo: { byteSize: FIELD_SYNC_MAX_PHOTO_BYTES + 1, contentHash: "h", mimeType: "image/jpeg" } })),
    null,
  );
  assert.equal(parseFieldSyncItem(item({ state: "parked" })), null); // parked needs reason
  assert.ok(parseFieldSyncItem(item()));
});

test("enqueue enforces scope, duplicate vs conflict, and photo quota", () => {
  assert.deepEqual(
    enqueueFieldSyncItem([], SCOPE, item({ scope: { userId: "user-2", orgId: "org-1" } })),
    { ok: false, reason: "scope-mismatch" },
  );
  assert.deepEqual(
    enqueueFieldSyncItem([], SCOPE, item({ scope: { userId: "user-1", orgId: "org-2" } })),
    { ok: false, reason: "scope-mismatch" },
  );
  const first = enqueueFieldSyncItem([], SCOPE, item());
  assert.equal(first.ok, true);
  if (!first.ok) return;
  assert.deepEqual(enqueueFieldSyncItem(first.items, SCOPE, item()), { ok: false, reason: "duplicate" });
  assert.deepEqual(
    enqueueFieldSyncItem(first.items, SCOPE, item({ label: "different" })),
    { ok: false, reason: "conflict" },
  );
  const full = Array.from({ length: 60 }, (_, i) => item({ clientMutationId: `mut-${i}` }));
  assert.deepEqual(
    enqueueFieldSyncItem(full, SCOPE, item({ clientMutationId: "mut-new" })),
    { ok: false, reason: "photo-quota" },
  );
});

test("other-scope items are count-only, never surfaced", () => {
  const { mine, otherScopeCount } = partitionFieldSyncScope(
    [item(), item({ clientMutationId: "mut-2", scope: { userId: "user-2", orgId: "org-1" } })],
    SCOPE,
  );
  assert.equal(mine.length, 1);
  assert.equal(otherScopeCount, 1);
});

test("flush plan is dependency-ordered and parks cycles", () => {
  const visit = item({ kind: "issue", photo: undefined, clientMutationId: "visit-1", label: "Site visit" });
  const photo = item({ dependsOn: "visit-1" });
  const free = item({ clientMutationId: "mut-free", queuedAt: "2026-12-29T21:00:00.000Z" });
  const plan = planFieldSyncFlush([photo, visit, free]);
  assert.deepEqual(plan.sendable.map((i) => i.clientMutationId), ["mut-free", "visit-1"]);
  assert.deepEqual(plan.blockedByDependency.map((i) => i.clientMutationId), ["mut-1"]);

  const confirmed = planFieldSyncFlush([{ ...visit, state: "confirmed" }, photo]);
  assert.deepEqual(confirmed.sendable.map((i) => i.clientMutationId), ["mut-1"]);

  const a = item({ clientMutationId: "a", dependsOn: "b" });
  const b = item({ clientMutationId: "b", dependsOn: "a" });
  const cyclic = planFieldSyncFlush([a, b]);
  assert.equal(cyclic.sendable.length, 0);
  assert.equal(cyclic.cyclic.length, 2);
});

test("conflicts park, auth expiry halts, transport retries then parks", () => {
  assert.deepEqual(classifyFieldSyncVerdict(item(), { type: "accepted" }), { state: "confirmed" });
  assert.equal(classifyFieldSyncVerdict(item(), { type: "content-conflict" }).state, "parked");
  assert.equal(
    classifyFieldSyncVerdict(item(), { type: "stale-revision", serverSummary: "Job completed." }).state,
    "parked",
  );
  assert.equal(
    classifyFieldSyncVerdict(item(), { type: "target-gone", serverSummary: "Job deleted." }).state,
    "parked",
  );
  const halt = classifyFieldSyncVerdict(item(), { type: "auth-expired" });
  assert.equal(halt.state, "halt-flush");
  assert.deepEqual(applyFieldSyncOutcome([item()], "mut-1", halt), [item()]);
  assert.equal(classifyFieldSyncVerdict(item(), { type: "transport-failed" }).state, "retry");
  assert.equal(
    classifyFieldSyncVerdict(item({ attempts: 4 }), { type: "transport-failed" }).state,
    "parked",
  );
});

test("summary copy never claims queued items are saved server-side", () => {
  const summary = summarizeFieldSync([item(), item({ clientMutationId: "mut-2", state: "parked", parkedReason: "Conflict." })]);
  assert.equal(summary.counts.queued, 1);
  assert.equal(summary.counts.parked, 1);
  assert.equal(summary.queuedPhotoBytes, 2_000_000);
  assert.match(summary.headline, /office review/);
  assert.match(summarizeFieldSync([item()]).headline, /saved on this phone/);
});

test("notes outbox maps into sync items; stale notes park for review", () => {
  const items = fieldSyncItemsFromNotes(
    [
      { kind: "job-note", clientMutationId: "n-1", jobId: "job-1", body: "Gate latched.", queuedAt: "2026-12-29T22:00:00.000Z", attempts: 0 },
      { kind: "job-note", clientMutationId: "n-2", jobId: "job-1", body: "Old note.", queuedAt: "2026-12-01T22:00:00.000Z", attempts: 1 },
    ],
    SCOPE,
    NOW,
  );
  assert.equal(items[0].state, "queued");
  assert.equal(items[1].state, "parked");
  assert.match(items[1].parkedReason ?? "", /7 days/);
});

test("office review lists parked oldest-first; photo discard needs a reason", () => {
  const parkedPhoto = item({ state: "parked", parkedReason: "Target gone." });
  const parkedNote = item({
    kind: "job-note", photo: undefined, clientMutationId: "mut-0",
    queuedAt: "2026-12-29T20:00:00.000Z", state: "parked", parkedReason: "Conflict.", label: "Note",
  });
  const review = buildFieldOfficeReview([parkedPhoto, parkedNote, item({ clientMutationId: "mut-9" })]);
  assert.deepEqual(review.map((r) => r.clientMutationId), ["mut-0", "mut-1"]);
  assert.equal(review[1].discardRequiresReason, true);
  assert.equal(review[1].href, "/field?job=job-1");
  assert.equal(validateFieldOfficeReviewDecision(parkedPhoto, { action: "discard" }).ok, false);
  assert.equal(validateFieldOfficeReviewDecision(parkedPhoto, { action: "discard", reason: "Duplicate of office copy." }).ok, true);
  assert.equal(validateFieldOfficeReviewDecision(item(), { action: "apply" }).ok, false);
});
