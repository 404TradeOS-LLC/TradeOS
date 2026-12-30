import test from "node:test";
import assert from "node:assert/strict";
import {
  cacheFieldDay,
  createMemoryFieldQueueStore,
  discardQueuedPhoto,
  enqueueFieldPhoto,
  flushFieldPhotos,
  listQueuedPhotos,
  purgeAllFieldDayCachesIfPresent,
  purgeFieldScopeCache,
  readCachedFieldDay,
  resetQueuedPhotoForResend,
  type FieldDayCacheEntry,
} from "./field-photo-queue.ts";

const scope = { userId: "user-1", orgId: "org-1" };
const otherScope = { userId: "user-2", orgId: "org-1" };
const PROJECT = "10000000-0000-0000-0000-000000000001";
const JOB = "10000000-0000-0000-0000-000000000002";

function photoBlob(text = "jpeg-bytes"): Blob {
  return new Blob([text], { type: "image/jpeg" });
}

async function enqueue(store: ReturnType<typeof createMemoryFieldQueueStore>, overrides = {}) {
  return enqueueFieldPhoto(store, scope, {
    blob: photoBlob(),
    fileName: "photo.jpg",
    label: "Kitchen photo",
    jobId: JOB,
    projectId: PROJECT,
    ...overrides,
  });
}

test("enqueue hashes, scopes, and persists blob + envelope", async () => {
  const store = createMemoryFieldQueueStore();
  const result = await enqueue(store);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.match(result.item.photo!.contentHash, /^[0-9a-f]{64}$/);
  assert.equal(result.item.state, "queued");
  const listed = await listQueuedPhotos(store, scope);
  assert.equal(listed.mine.length, 1);
  assert.equal(listed.mine[0].fileName, "photo.jpg");
  assert.ok(await store.getBlob(result.item.clientMutationId));
});

test("other accounts see a count only and cannot discard or send", async () => {
  const store = createMemoryFieldQueueStore();
  const result = await enqueue(store);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  const listed = await listQueuedPhotos(store, otherScope);
  assert.equal(listed.mine.length, 0);
  assert.equal(listed.otherScopeCount, 1);
  assert.equal(await discardQueuedPhoto(store, otherScope, result.item.clientMutationId), false);
  let sends = 0;
  const flushed = await flushFieldPhotos(store, otherScope, async () => {
    sends += 1;
    return { type: "accepted" };
  });
  assert.equal(sends, 0);
  assert.equal(flushed.confirmed, 0);
});

test("flush confirms on deduped replay and deletes blob + envelope", async () => {
  const store = createMemoryFieldQueueStore();
  const result = await enqueue(store);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  const flushed = await flushFieldPhotos(store, scope, async () => ({
    type: "accepted",
    deduped: true,
  }));
  assert.equal(flushed.confirmed, 1);
  assert.equal((await listQueuedPhotos(store, scope)).mine.length, 0);
  assert.equal(await store.getBlob(result.item.clientMutationId), null);
});

test("parked verdict preserves the photo bytes as evidence", async () => {
  const store = createMemoryFieldQueueStore();
  const result = await enqueue(store);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  const flushed = await flushFieldPhotos(store, scope, async () => ({
    type: "target-gone",
    serverSummary: "The job was completed while offline.",
  }));
  assert.equal(flushed.parked, 1);
  const listed = await listQueuedPhotos(store, scope);
  assert.equal(listed.mine[0].item.state, "parked");
  assert.ok(await store.getBlob(result.item.clientMutationId));
  // Parked items do not resend on the next flush.
  let sends = 0;
  await flushFieldPhotos(store, scope, async () => {
    sends += 1;
    return { type: "accepted" };
  });
  assert.equal(sends, 0);
});

test("auth expiry halts the flush and keeps the queue intact", async () => {
  const store = createMemoryFieldQueueStore();
  await enqueue(store);
  await enqueue(store, { blob: photoBlob("other-bytes") });
  let sends = 0;
  const flushed = await flushFieldPhotos(store, scope, async () => {
    sends += 1;
    return { type: "auth-expired" };
  });
  assert.equal(flushed.halted, true);
  assert.equal(sends, 1);
  assert.equal((await listQueuedPhotos(store, scope)).mine.length, 2);
});

test("transport failure retries, then parks at the attempt cap", async () => {
  const store = createMemoryFieldQueueStore();
  await enqueue(store);
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const flushed = await flushFieldPhotos(store, scope, async () => ({
      type: "transport-failed",
    }));
    assert.equal(flushed.retry, 1);
  }
  const flushed = await flushFieldPhotos(store, scope, async () => ({
    type: "transport-failed",
  }));
  assert.equal(flushed.parked, 1);
  assert.equal((await listQueuedPhotos(store, scope)).mine[0].item.state, "parked");
});

test("duplicate enqueue of the same mutation is refused", async () => {
  const store = createMemoryFieldQueueStore();
  const id = "10000000-0000-0000-0000-000000000003";
  assert.equal((await enqueue(store, { clientMutationId: id })).ok, true);
  const again = await enqueue(store, { clientMutationId: id });
  assert.equal(again.ok, false);
});

function fieldDay(entryScope = scope, cachedAt = new Date().toISOString()): FieldDayCacheEntry {
  return {
    scope: entryScope,
    cachedAt,
    jobs: [
      {
        jobId: JOB,
        projectId: PROJECT,
        title: "Kitchen remodel",
        status: "on_site",
        scheduledStart: null,
        address: "1 Main St",
        customerName: "Customer",
      },
    ],
  };
}

test("cached field day is scope-bound, TTL-bound, and purged on sign-out", async () => {
  const store = createMemoryFieldQueueStore();
  const now = new Date();
  await cacheFieldDay(store, fieldDay(scope, now.toISOString()));
  assert.equal((await readCachedFieldDay(store, scope, now))?.jobs.length, 1);
  assert.equal(await readCachedFieldDay(store, otherScope, now), null);
  const stale = new Date(now.getTime() + 19 * 60 * 60 * 1000);
  assert.equal(await readCachedFieldDay(store, scope, stale), null);

  await purgeFieldScopeCache(store, scope);
  assert.equal(await readCachedFieldDay(store, scope, now), null);
});

test("account switch purges other scopes' field-day caches, keeps queue count-only", async () => {
  const store = createMemoryFieldQueueStore();
  await enqueue(store);
  await cacheFieldDay(store, fieldDay(scope));
  await cacheFieldDay(store, fieldDay(otherScope));
  const now = new Date();
  assert.equal(await readCachedFieldDay(store, scope, now), null);
  assert.ok(await readCachedFieldDay(store, otherScope, now));
  assert.equal((await listQueuedPhotos(store, otherScope)).otherScopeCount, 1);
});

test("purge-all is a no-op without IndexedDB (never creates the database)", async () => {
  await purgeAllFieldDayCachesIfPresent();
});

test("parked photo can be reset for resend with a fresh attempt budget", async () => {
  const store = createMemoryFieldQueueStore();
  await enqueue(store);
  await flushFieldPhotos(store, scope, async () => ({
    type: "target-gone",
    serverSummary: "Job archived.",
  }));
  const parked = (await listQueuedPhotos(store, scope)).mine[0];
  assert.equal(parked.item.state, "parked");
  assert.equal(await resetQueuedPhotoForResend(store, otherScope, parked.item.clientMutationId), false);
  assert.equal(await resetQueuedPhotoForResend(store, scope, parked.item.clientMutationId), true);
  const reset = (await listQueuedPhotos(store, scope)).mine[0];
  assert.equal(reset.item.state, "queued");
  assert.equal(reset.item.attempts, 0);
  assert.equal(reset.item.parkedReason, undefined);
});

test("cached field day expires at local midnight inside the TTL", async () => {
  const store = createMemoryFieldQueueStore();
  const cachedAt = new Date();
  cachedAt.setHours(23, 30, 0, 0);
  await cacheFieldDay(store, fieldDay(scope, cachedAt.toISOString()));
  const nextMorning = new Date(cachedAt.getTime() + 2 * 60 * 60 * 1000);
  assert.equal(await readCachedFieldDay(store, scope, nextMorning), null);
});

test("first accepted receipt keeps the device copy until a deduped replay", async () => {
  const store = createMemoryFieldQueueStore();
  const result = await enqueue(store);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  const first = await flushFieldPhotos(store, scope, async () => ({ type: "accepted" }));
  assert.equal(first.confirmed, 0);
  assert.equal((await listQueuedPhotos(store, scope)).mine.length, 1);
  assert.ok(await store.getBlob(result.item.clientMutationId));
  const second = await flushFieldPhotos(store, scope, async () => ({
    type: "accepted",
    deduped: true,
  }));
  assert.equal(second.confirmed, 1);
  assert.equal((await listQueuedPhotos(store, scope)).mine.length, 0);
});

test("deferred verdict halts without consuming the retry budget", async () => {
  const store = createMemoryFieldQueueStore();
  await enqueue(store);
  for (let i = 0; i < 6; i += 1) {
    const flushed = await flushFieldPhotos(store, scope, async () => ({
      type: "deferred",
      reason: "Field sync is not enabled yet.",
    }));
    assert.equal(flushed.halted, true);
  }
  const listed = await listQueuedPhotos(store, scope);
  assert.equal(listed.mine[0].item.state, "queued");
  assert.equal(listed.mine[0].item.attempts, 0);
});
