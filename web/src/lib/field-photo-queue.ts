/**
 * Field photo queue — IndexedDB store (dark, 2026-12-30).
 *
 * Phase 2 of the Dec 29 offline packet: photos captured on-device
 * (downscaled first, see prepareSiteVisitPhoto) persist as blob +
 * envelope in IndexedDB so closing the tab or losing signal in a
 * dead zone no longer loses evidence. Semantics come from the shared
 * pure model (field-sync-model.ts): quota 60 photos / 150MB / 4MB
 * per photo, dependency-ordered flush, park-and-review verdicts,
 * photos never auto-deleted.
 *
 * Tenant isolation: every envelope and blob is scoped userId+orgId.
 * Reads for the current scope return other scopes as a count only;
 * sign-out purge removes the departing scope's field-day cache, and
 * account switch purges other scopes' field-day caches while keeping
 * their queued photos unsendable (count-only) until that account
 * signs back in — evidence is never deleted by another account.
 *
 * Storage is behind a small adapter interface: IndexedDB in the
 * browser, an in-memory adapter for tests. Corrupt stored envelopes
 * degrade to absent (parseFieldSyncItem), never throw.
 */
import {
  enqueueFieldSyncItem,
  parseFieldSyncItem,
  partitionFieldSyncScope,
  planFieldSyncFlush,
  classifyFieldSyncVerdict,
  applyFieldSyncOutcome,
  type FieldSyncItem,
  type FieldSyncScope,
  type FieldSyncServerVerdict,
} from "./field-sync-model.ts";

export interface QueuedFieldPhoto {
  item: FieldSyncItem;
  fileName: string;
}

export interface FieldDayCacheEntry {
  scope: FieldSyncScope;
  cachedAt: string;
  /** Today's jobs only: no money figures, no other customers. */
  jobs: Array<{
    jobId: string;
    projectId: string | null;
    title: string;
    status: string;
    scheduledStart: string | null;
    address: string | null;
    customerName: string | null;
  }>;
}

export const FIELD_DAY_CACHE_TTL_MS = 18 * 60 * 60 * 1000;

export function parseFieldDayCache(value: unknown): FieldDayCacheEntry | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const entry = value as Record<string, unknown>;
  const scope = entry.scope as Record<string, unknown> | undefined;
  if (!scope || typeof scope.userId !== "string" || !scope.userId) return null;
  if (typeof scope.orgId !== "string" || !scope.orgId) return null;
  if (typeof entry.cachedAt !== "string" || Number.isNaN(Date.parse(entry.cachedAt))) return null;
  if (!Array.isArray(entry.jobs)) return null;
  const jobs: FieldDayCacheEntry["jobs"] = [];
  for (const raw of entry.jobs) {
    if (typeof raw !== "object" || raw === null) return null;
    const job = raw as Record<string, unknown>;
    if (typeof job.jobId !== "string" || !job.jobId) return null;
    if (typeof job.title !== "string" || typeof job.status !== "string") return null;
    jobs.push({
      jobId: job.jobId,
      projectId: typeof job.projectId === "string" ? job.projectId : null,
      title: job.title,
      status: job.status,
      scheduledStart: typeof job.scheduledStart === "string" ? job.scheduledStart : null,
      address: typeof job.address === "string" ? job.address : null,
      customerName: typeof job.customerName === "string" ? job.customerName : null,
    });
  }
  return {
    scope: { userId: scope.userId, orgId: scope.orgId },
    cachedAt: entry.cachedAt,
    jobs,
  };
}

export function isFieldDayCacheFresh(entry: FieldDayCacheEntry, now: Date): boolean {
  const cachedAt = new Date(entry.cachedAt);
  const age = now.getTime() - cachedAt.getTime();
  // A field day ends at local midnight: yesterday's assignments must
  // not present as today's even inside the TTL window.
  return (
    age >= 0 &&
    age <= FIELD_DAY_CACHE_TTL_MS &&
    cachedAt.toDateString() === now.toDateString()
  );
}

export interface FieldQueueStore {
  listEnvelopes(): Promise<unknown[]>;
  putEnvelope(item: FieldSyncItem, fileName: string): Promise<void>;
  /** Atomic conditional update: writes only if the envelope still
   * exists (single transaction), so a concurrent flush that
   * confirmed+deleted it is never resurrected. */
  updateEnvelopeIfPresent(item: FieldSyncItem, fileName: string): Promise<boolean>;
  deleteEnvelope(clientMutationId: string): Promise<void>;
  putBlob(clientMutationId: string, scope: FieldSyncScope, blob: Blob): Promise<void>;
  getBlob(clientMutationId: string): Promise<Blob | null>;
  deleteBlob(clientMutationId: string): Promise<void>;
  putFieldDay(entry: FieldDayCacheEntry): Promise<void>;
  getFieldDay(scope: FieldSyncScope): Promise<unknown>;
  deleteFieldDay(scope: FieldSyncScope): Promise<void>;
  listFieldDayScopes(): Promise<FieldSyncScope[]>;
}

function scopeKey(scope: FieldSyncScope): string {
  return `${scope.userId}:${scope.orgId}`;
}

/** In-memory adapter: tests and non-IndexedDB fallback (queue then
 * lasts only for the page session; copy stays honest about that). */
export function createMemoryFieldQueueStore(): FieldQueueStore {
  const envelopes = new Map<string, { item: FieldSyncItem; fileName: string }>();
  const blobs = new Map<string, Blob>();
  const fieldDays = new Map<string, FieldDayCacheEntry>();
  return {
    async listEnvelopes() {
      return [...envelopes.values()].map((entry) => ({ ...entry.item, fileName: entry.fileName }));
    },
    async putEnvelope(item, fileName) {
      envelopes.set(item.clientMutationId, { item, fileName });
    },
    async updateEnvelopeIfPresent(item, fileName) {
      if (!envelopes.has(item.clientMutationId)) return false;
      envelopes.set(item.clientMutationId, { item, fileName });
      return true;
    },
    async deleteEnvelope(clientMutationId) {
      envelopes.delete(clientMutationId);
    },
    async putBlob(clientMutationId, _scope, blob) {
      blobs.set(clientMutationId, blob);
    },
    async getBlob(clientMutationId) {
      return blobs.get(clientMutationId) ?? null;
    },
    async deleteBlob(clientMutationId) {
      blobs.delete(clientMutationId);
    },
    async putFieldDay(entry) {
      fieldDays.set(scopeKey(entry.scope), entry);
    },
    async getFieldDay(scope) {
      return fieldDays.get(scopeKey(scope)) ?? null;
    },
    async deleteFieldDay(scope) {
      fieldDays.delete(scopeKey(scope));
    },
    async listFieldDayScopes() {
      return [...fieldDays.values()].map((entry) => entry.scope);
    },
  };
}

const DB_NAME = "tradeos-field-queue";
const DB_VERSION = 1;

function openFieldQueueDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("outbox")) db.createObjectStore("outbox", { keyPath: "clientMutationId" });
      if (!db.objectStoreNames.contains("blobs")) db.createObjectStore("blobs", { keyPath: "clientMutationId" });
      if (!db.objectStoreNames.contains("fieldDay")) db.createObjectStore("fieldDay", { keyPath: "scopeKey" });
      if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta", { keyPath: "key" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function idbRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function idbStore(
  mode: IDBTransactionMode,
  storeName: string,
  run: (store: IDBObjectStore) => Promise<unknown>,
): Promise<unknown> {
  const db = await openFieldQueueDb();
  try {
    const tx = db.transaction(storeName, mode);
    const result = await run(tx.objectStore(storeName));
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    return result;
  } finally {
    db.close();
  }
}

export function createIndexedDbFieldQueueStore(): FieldQueueStore {
  return {
    async listEnvelopes() {
      return (await idbStore("readonly", "outbox", (store) =>
        idbRequest(store.getAll()),
      )) as unknown[];
    },
    async putEnvelope(item, fileName) {
      await idbStore("readwrite", "outbox", (store) =>
        idbRequest(store.put({ ...item, fileName })),
      );
    },
    async updateEnvelopeIfPresent(item, fileName) {
      // Get + conditional put inside ONE readwrite transaction:
      // IndexedDB serializes it against a concurrent delete.
      return (await idbStore("readwrite", "outbox", async (store) => {
        const existing = await idbRequest(store.get(item.clientMutationId));
        if (!existing) return false;
        await idbRequest(store.put({ ...item, fileName }));
        return true;
      })) as boolean;
    },
    async deleteEnvelope(clientMutationId) {
      await idbStore("readwrite", "outbox", (store) =>
        idbRequest(store.delete(clientMutationId)),
      );
    },
    async putBlob(clientMutationId, scope, blob) {
      await idbStore("readwrite", "blobs", (store) =>
        idbRequest(store.put({ clientMutationId, scopeKey: scopeKey(scope), blob })),
      );
    },
    async getBlob(clientMutationId) {
      const row = (await idbStore("readonly", "blobs", (store) =>
        idbRequest(store.get(clientMutationId)),
      )) as { blob?: Blob } | undefined;
      return row?.blob instanceof Blob ? row.blob : null;
    },
    async deleteBlob(clientMutationId) {
      await idbStore("readwrite", "blobs", (store) =>
        idbRequest(store.delete(clientMutationId)),
      );
    },
    async putFieldDay(entry) {
      await idbStore("readwrite", "fieldDay", (store) =>
        idbRequest(store.put({ ...entry, scopeKey: scopeKey(entry.scope) })),
      );
    },
    async getFieldDay(scope) {
      return idbStore("readonly", "fieldDay", (store) =>
        idbRequest(store.get(scopeKey(scope))),
      );
    },
    async deleteFieldDay(scope) {
      await idbStore("readwrite", "fieldDay", (store) =>
        idbRequest(store.delete(scopeKey(scope))),
      );
    },
    async listFieldDayScopes() {
      const rows = (await idbStore("readonly", "fieldDay", (store) =>
        idbRequest(store.getAll()),
      )) as Array<{ scope?: FieldSyncScope }>;
      return rows.flatMap((row) => (row.scope ? [row.scope] : []));
    },
  };
}

let sharedStore: FieldQueueStore | null = null;

/** Browser store singleton. No IndexedDB = no durable queue:
 * throw so capture fails honestly instead of reporting a photo
 * "saved on this phone" in session-only memory. The in-memory
 * adapter remains available explicitly for tests. */
export function fieldQueueStore(): FieldQueueStore {
  if (typeof indexedDB === "undefined") {
    throw new Error(
      "This browser cannot save photos on the device. Reconnect and send the photo directly.",
    );
  }
  if (!sharedStore) sharedStore = createIndexedDbFieldQueueStore();
  return sharedStore;
}

export async function sha256Hex(blob: Blob): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function listQueuedPhotos(
  store: FieldQueueStore,
  scope: FieldSyncScope,
): Promise<{ mine: QueuedFieldPhoto[]; otherScopeCount: number }> {
  const raw = await store.listEnvelopes();
  const parsed: QueuedFieldPhoto[] = [];
  for (const entry of raw) {
    const item = parseFieldSyncItem(entry);
    if (!item || item.kind !== "photo") continue;
    const fileName =
      typeof (entry as Record<string, unknown>).fileName === "string"
        ? ((entry as Record<string, unknown>).fileName as string)
        : "field-photo.jpg";
    parsed.push({ item, fileName });
  }
  const { mine, otherScopeCount } = partitionFieldSyncScope(
    parsed.map((entry) => entry.item),
    scope,
  );
  const mineIds = new Set(mine.map((item) => item.clientMutationId));
  return {
    mine: parsed.filter((entry) => mineIds.has(entry.item.clientMutationId)),
    otherScopeCount,
  };
}

export type EnqueuePhotoResult =
  | { ok: true; item: FieldSyncItem }
  | { ok: false; reason: string };

const ENQUEUE_REASON_COPY: Record<string, string> = {
  invalid: "That photo could not be saved on this phone.",
  duplicate: "That photo is already queued.",
  conflict: "That photo conflicts with one already queued. Review it in the sync center.",
  "photo-quota": "Photo storage is full (60 photos). Reconnect to send before capturing more.",
  "byte-quota": "Photo storage is full. Reconnect to send before capturing more.",
  "scope-mismatch": "That photo belongs to a different account and was not queued.",
};

/**
 * Enqueue one already-downscaled photo: hash, quota/scope checks via
 * the shared model, then blob + envelope persisted together. The
 * envelope is written last so a crash mid-enqueue leaves at worst an
 * orphan blob, never a queued item with no bytes.
 */
export async function enqueueFieldPhoto(
  store: FieldQueueStore,
  scope: FieldSyncScope,
  input: {
    blob: Blob;
    fileName: string;
    label: string;
    jobId?: string;
    projectId: string;
    clientMutationId?: string;
    now?: Date;
  },
): Promise<EnqueuePhotoResult> {
  const contentHash = await sha256Hex(input.blob);
  const item: FieldSyncItem = {
    kind: "photo",
    clientMutationId: input.clientMutationId ?? crypto.randomUUID(),
    scope,
    ...(input.jobId ? { jobId: input.jobId } : {}),
    projectId: input.projectId,
    queuedAt: (input.now ?? new Date()).toISOString(),
    attempts: 0,
    state: "queued",
    photo: { byteSize: input.blob.size, contentHash, mimeType: input.blob.type || "image/jpeg" },
    label: input.label,
  };
  const { mine } = await listQueuedPhotos(store, scope);
  const result = enqueueFieldSyncItem(
    mine.map((entry) => entry.item),
    scope,
    item,
  );
  if (!result.ok) return { ok: false, reason: ENQUEUE_REASON_COPY[result.reason] ?? ENQUEUE_REASON_COPY.invalid };
  await store.putBlob(item.clientMutationId, scope, input.blob);
  await store.putEnvelope(item, input.fileName);
  return { ok: true, item };
}

export type FieldPhotoSender = (
  photo: QueuedFieldPhoto,
  blob: Blob,
) => Promise<FieldSyncServerVerdict>;

export interface FlushFieldPhotosResult {
  confirmed: number;
  parked: number;
  retry: number;
  halted: boolean;
  haltReason?: string;
}

/**
 * Flush sendable photos one request at a time, dependency-ordered.
 * Confirmed items delete blob + envelope (server receipt is the
 * truth); parked items keep their bytes as evidence; transport
 * failure retries with the model's attempt cap; auth expiry halts
 * the whole flush so nothing sends under another account.
 */
export async function flushFieldPhotos(
  store: FieldQueueStore,
  scope: FieldSyncScope,
  send: FieldPhotoSender,
): Promise<FlushFieldPhotosResult> {
  const { mine } = await listQueuedPhotos(store, scope);
  const byId = new Map(mine.map((entry) => [entry.item.clientMutationId, entry]));
  const plan = planFieldSyncFlush(mine.map((entry) => entry.item));
  const result: FlushFieldPhotosResult = { confirmed: 0, parked: 0, retry: 0, halted: false };

  for (const item of plan.cyclic) {
    const parked: FieldSyncItem = {
      ...item,
      state: "parked",
      parkedReason: "This saved photo depends on itself and needs office review.",
    };
    await store.putEnvelope(parked, byId.get(item.clientMutationId)?.fileName ?? "field-photo.jpg");
    result.parked += 1;
  }

  let items = mine.map((entry) => entry.item);
  for (const item of plan.sendable) {
    const entry = byId.get(item.clientMutationId);
    if (!entry) continue;
    const blob = await store.getBlob(item.clientMutationId);
    if (!blob) {
      const parked: FieldSyncItem = {
        ...item,
        state: "parked",
        parkedReason: "The saved photo bytes are missing on this phone. Review before discarding.",
      };
      await store.putEnvelope(parked, entry.fileName);
      result.parked += 1;
      continue;
    }
    let verdict: FieldSyncServerVerdict;
    try {
      verdict = await send(entry, blob);
    } catch {
      verdict = { type: "transport-failed" };
    }
    // Two-phase confirm: a first accepted receipt may precede the
    // server transaction commit, so keep the device copy and replay
    // on the next flush; only a deduped replay (proof the receipt
    // committed) deletes blob + envelope. A rolled-back receipt
    // simply re-creates on replay and confirms on the next one.
    if (verdict.type === "accepted" && !verdict.deduped) {
      const confirming: FieldSyncItem = { ...item, state: "retry", attempts: 0 };
      delete confirming.parkedReason;
      if (await store.updateEnvelopeIfPresent(confirming, entry.fileName)) {
        result.retry += 1;
      }
      continue;
    }
    const outcome = classifyFieldSyncVerdict(item, verdict);
    if (outcome.state === "halt-flush") {
      result.halted = true;
      result.haltReason = outcome.reason;
      break;
    }
    items = applyFieldSyncOutcome(items, item.clientMutationId, outcome);
    const updated = items.find((candidate) => candidate.clientMutationId === item.clientMutationId);
    if (!updated) continue;
    if (outcome.state === "confirmed") {
      await store.deleteEnvelope(item.clientMutationId);
      await store.deleteBlob(item.clientMutationId);
      result.confirmed += 1;
    } else {
      // Atomic conditional update: a concurrent flush that
      // confirmed+deleted this envelope is never resurrected.
      const written = await store.updateEnvelopeIfPresent(updated, entry.fileName);
      if (!written) continue;
      if (outcome.state === "parked") result.parked += 1;
      else result.retry += 1;
    }
  }
  return result;
}

/**
 * Sign-out purge: remove the departing scope's cached field day
 * (customer names/addresses must not rest on a shared device).
 * Queued photos are evidence and are NOT deleted on sign-out; they
 * stay count-only and unsendable until the same account signs back
 * in (packet: purge caches, block sending another scope's queue).
 * Only an explicit user discard or office-review decision removes a
 * queued photo.
 */
export async function purgeFieldScopeCache(
  store: FieldQueueStore,
  scope: FieldSyncScope,
): Promise<void> {
  await store.deleteFieldDay(scope);
}

/**
 * Explicit resend of one of their own parked photos (e.g. transport
 * attempts exhausted): back to queued with a fresh attempt budget.
 * Bytes are untouched; the server dedupe makes a resend safe even if
 * an earlier attempt actually landed.
 */
export async function resetQueuedPhotoForResend(
  store: FieldQueueStore,
  scope: FieldSyncScope,
  clientMutationId: string,
): Promise<boolean> {
  const { mine } = await listQueuedPhotos(store, scope);
  const entry = mine.find((candidate) => candidate.item.clientMutationId === clientMutationId);
  if (!entry || entry.item.state !== "parked") return false;
  const reset: FieldSyncItem = { ...entry.item, state: "queued", attempts: 0 };
  delete reset.parkedReason;
  await store.putEnvelope(reset, entry.fileName);
  return true;
}

/** Explicit user discard of one of their own queued photos. */
export async function discardQueuedPhoto(
  store: FieldQueueStore,
  scope: FieldSyncScope,
  clientMutationId: string,
): Promise<boolean> {
  const { mine } = await listQueuedPhotos(store, scope);
  if (!mine.some((entry) => entry.item.clientMutationId === clientMutationId)) return false;
  await store.deleteEnvelope(clientMutationId);
  await store.deleteBlob(clientMutationId);
  return true;
}

export async function purgeOtherScopeFieldDays(
  store: FieldQueueStore,
  scope: FieldSyncScope,
): Promise<void> {
  for (const other of await store.listFieldDayScopes()) {
    if (other.userId !== scope.userId || other.orgId !== scope.orgId) {
      await store.deleteFieldDay(other);
    }
  }
}

export async function cacheFieldDay(
  store: FieldQueueStore,
  entry: FieldDayCacheEntry,
): Promise<void> {
  await purgeOtherScopeFieldDays(store, entry.scope);
  await store.putFieldDay(entry);
}

export async function readCachedFieldDay(
  store: FieldQueueStore,
  scope: FieldSyncScope,
  now: Date,
): Promise<FieldDayCacheEntry | null> {
  const parsed = parseFieldDayCache(await store.getFieldDay(scope));
  if (!parsed) return null;
  if (parsed.scope.userId !== scope.userId || parsed.scope.orgId !== scope.orgId) return null;
  return isFieldDayCacheFresh(parsed, now) ? parsed : null;
}

/**
 * Sign-out purge for every scope's cached field day, only when the
 * queue database already exists (never creates it for users who
 * never opened the field queue). Queued photos are preserved
 * count-only; see purgeFieldScopeCache.
 */
export async function purgeAllFieldDayCachesIfPresent(): Promise<void> {
  if (typeof indexedDB === "undefined" || typeof indexedDB.databases !== "function") return;
  const databases = await indexedDB.databases();
  if (!databases.some((db) => db.name === DB_NAME)) return;
  const store = fieldQueueStore();
  for (const scope of await store.listFieldDayScopes()) {
    await store.deleteFieldDay(scope);
  }
}
