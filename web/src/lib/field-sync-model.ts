/**
 * Field sync model — Jobs/Field TARGET foundational slice (dark,
 * 2026-12-29, gated by web/src/lib/field-target-config.ts).
 *
 * This is the shared state model the Figma TARGET frames name
 * (FieldRecord / FieldSyncState / PhotoEvidence, symbols
 * 514:12876/12880/12883) and the Dec 29 offline decision packet
 * specifies: queue by data class, park-and-review on conflict, never
 * last-writer-wins, photos never auto-deleted.
 *
 * Pure and storage-agnostic, like field-outbox.ts: no IndexedDB, no
 * network, no sends. It defines envelopes, quota, dependency order,
 * conflict classification, sync summary, and office-review derivation
 * so the durable store + server receipt slices can land behind the
 * same flag without re-deciding semantics. The only live data source
 * today is the notes outbox, mapped in via fieldSyncItemsFromNotes.
 *
 * Tenant isolation: every envelope carries userId + orgId scope.
 * Items from another scope are count-only (see partitionFieldSyncScope)
 * — their content is never surfaced to, or sent by, the current scope.
 */
import {
  FIELD_OUTBOX_MAX_ATTEMPTS,
  isFieldOutboxEntryStale,
  type FieldOutboxEntry,
} from "./field-outbox.ts";

/** Data classes, queued by danger (packet tiers). Money/lifecycle kinds
 * (job transitions, expenses, time) and sends/deletes are deliberately
 * absent: they are Tier 3 / never-queue and need their own decisions. */
export type FieldRecordKind =
  | "job-note"
  | "photo"
  | "task-status"
  | "measurement"
  | "issue"
  | "decision"
  | "material";

export const FIELD_RECORD_TIER: Record<FieldRecordKind, 0 | 1 | 2> = {
  "job-note": 0,
  photo: 1,
  "task-status": 2,
  measurement: 2,
  issue: 2,
  decision: 2,
  material: 2,
};

export type FieldSyncState =
  | "queued"
  | "sending"
  | "confirmed"
  | "retry"
  | "parked";

export interface FieldSyncScope {
  userId: string;
  orgId: string;
}

export interface FieldSyncItem {
  kind: FieldRecordKind;
  clientMutationId: string;
  scope: FieldSyncScope;
  /** Link target. jobId for job-scoped kinds; projectId for site-visit photos. */
  jobId?: string;
  projectId?: string;
  /** clientMutationId of an envelope that must confirm first (e.g. a
   * photo linked to a still-queued site visit). Flush is
   * dependency-ordered, not pure FIFO. */
  dependsOn?: string;
  queuedAt: string;
  attempts: number;
  state: FieldSyncState;
  parkedReason?: string;
  /** Photo evidence metadata. Bytes live in the blob store slice; the
   * envelope carries only size + content hash for dedupe/quota. */
  photo?: { byteSize: number; contentHash: string; mimeType: string };
  /** Human label copied from the capture surface; never generated text. */
  label: string;
}

export const FIELD_SYNC_MAX_PHOTOS = 60;
export const FIELD_SYNC_MAX_QUEUED_BYTES = 150 * 1024 * 1024;
/** Post-downscale per-photo cap, matching the Site Visit transport. */
export const FIELD_SYNC_MAX_PHOTO_BYTES = 4 * 1024 * 1024;
export const FIELD_SYNC_MAX_ATTEMPTS = FIELD_OUTBOX_MAX_ATTEMPTS;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const KINDS = new Set<string>(Object.keys(FIELD_RECORD_TIER));
const STATES = new Set<string>(["queued", "sending", "confirmed", "retry", "parked"]);

/** Validate one stored envelope. Invalid/corrupt yields null, never throws. */
export function parseFieldSyncItem(value: unknown): FieldSyncItem | null {
  if (!isRecord(value)) return null;
  const { kind, clientMutationId, scope, jobId, projectId, dependsOn, queuedAt, attempts, state, parkedReason, photo, label } = value;
  if (typeof kind !== "string" || !KINDS.has(kind)) return null;
  if (typeof clientMutationId !== "string" || !clientMutationId.trim()) return null;
  if (!isRecord(scope) || typeof scope.userId !== "string" || !scope.userId.trim()) return null;
  if (typeof scope.orgId !== "string" || !scope.orgId.trim()) return null;
  if (jobId !== undefined && (typeof jobId !== "string" || !jobId.trim())) return null;
  if (projectId !== undefined && (typeof projectId !== "string" || !projectId.trim())) return null;
  if (!jobId && !projectId) return null;
  if (dependsOn !== undefined && (typeof dependsOn !== "string" || !dependsOn.trim())) return null;
  if (dependsOn === clientMutationId) return null;
  if (typeof queuedAt !== "string" || Number.isNaN(Date.parse(queuedAt))) return null;
  if (typeof attempts !== "number" || !Number.isInteger(attempts) || attempts < 0) return null;
  if (typeof state !== "string" || !STATES.has(state)) return null;
  if (parkedReason !== undefined && typeof parkedReason !== "string") return null;
  if (state === "parked" && !parkedReason) return null;
  if (typeof label !== "string" || !label.trim()) return null;
  let parsedPhoto: FieldSyncItem["photo"];
  if (kind === "photo") {
    if (!isRecord(photo)) return null;
    const { byteSize, contentHash, mimeType } = photo;
    if (typeof byteSize !== "number" || !Number.isInteger(byteSize) || byteSize <= 0) return null;
    if (byteSize > FIELD_SYNC_MAX_PHOTO_BYTES) return null;
    if (typeof contentHash !== "string" || !contentHash.trim()) return null;
    if (typeof mimeType !== "string" || !mimeType.startsWith("image/")) return null;
    parsedPhoto = { byteSize, contentHash, mimeType };
  } else if (photo !== undefined) {
    return null;
  }
  return {
    kind: kind as FieldRecordKind,
    clientMutationId,
    scope: { userId: scope.userId, orgId: scope.orgId },
    ...(jobId ? { jobId: jobId as string } : {}),
    ...(projectId ? { projectId: projectId as string } : {}),
    ...(dependsOn ? { dependsOn: dependsOn as string } : {}),
    queuedAt,
    attempts,
    state: state as FieldSyncState,
    ...(parkedReason ? { parkedReason: parkedReason as string } : {}),
    ...(parsedPhoto ? { photo: parsedPhoto } : {}),
    label,
  };
}

export type EnqueueFieldSyncResult =
  | { ok: true; items: FieldSyncItem[] }
  | { ok: false; reason: "invalid" | "duplicate" | "conflict" | "photo-quota" | "byte-quota" | "scope-mismatch" };

function sameEnvelope(a: FieldSyncItem, b: FieldSyncItem): boolean {
  return (
    a.kind === b.kind &&
    a.jobId === b.jobId &&
    a.projectId === b.projectId &&
    a.dependsOn === b.dependsOn &&
    a.label === b.label &&
    a.photo?.contentHash === b.photo?.contentHash &&
    a.photo?.byteSize === b.photo?.byteSize
  );
}

/**
 * Append an envelope for the current scope. Cross-scope enqueue is
 * refused outright; same id + same content is a duplicate, same id +
 * different content is a conflict to surface (mirrors server replay
 * scope checks). Photo count/byte quotas are honest caps, checked
 * before queueing so capture UI can say "reconnect to send first".
 */
export function enqueueFieldSyncItem(
  items: readonly FieldSyncItem[],
  scope: FieldSyncScope,
  input: unknown,
): EnqueueFieldSyncResult {
  const item = parseFieldSyncItem(input);
  if (!item) return { ok: false, reason: "invalid" };
  if (item.scope.userId !== scope.userId || item.scope.orgId !== scope.orgId) {
    return { ok: false, reason: "scope-mismatch" };
  }
  const existing = items.find((entry) => entry.clientMutationId === item.clientMutationId);
  if (existing) {
    return { ok: false, reason: sameEnvelope(existing, item) ? "duplicate" : "conflict" };
  }
  if (item.kind === "photo") {
    const photos = items.filter((entry) => entry.kind === "photo" && entry.state !== "confirmed");
    if (photos.length >= FIELD_SYNC_MAX_PHOTOS) return { ok: false, reason: "photo-quota" };
    const queuedBytes = photos.reduce((sum, entry) => sum + (entry.photo?.byteSize ?? 0), 0);
    if (queuedBytes + (item.photo?.byteSize ?? 0) > FIELD_SYNC_MAX_QUEUED_BYTES) {
      return { ok: false, reason: "byte-quota" };
    }
  }
  return { ok: true, items: [...items, item] };
}

/**
 * Split stored items by scope. Other-scope items are returned as a
 * count only — no content crosses accounts on a shared device, and
 * the current scope can never send them.
 */
export function partitionFieldSyncScope(
  items: readonly FieldSyncItem[],
  scope: FieldSyncScope,
): { mine: FieldSyncItem[]; otherScopeCount: number } {
  const mine: FieldSyncItem[] = [];
  let otherScopeCount = 0;
  for (const item of items) {
    if (item.scope.userId === scope.userId && item.scope.orgId === scope.orgId) mine.push(item);
    else otherScopeCount += 1;
  }
  return { mine, otherScopeCount };
}

/**
 * Dependency-ordered flush plan: an item is sendable only when its
 * dependency is confirmed or absent from the queue (already sent),
 * it is not parked/confirmed/sending, and attempts remain. Cycles
 * and self-dependencies park instead of looping. Oldest first within
 * each dependency level.
 */
export function planFieldSyncFlush(
  items: readonly FieldSyncItem[],
): { sendable: FieldSyncItem[]; blockedByDependency: FieldSyncItem[]; cyclic: FieldSyncItem[] } {
  const byId = new Map(items.map((item) => [item.clientMutationId, item]));
  const sendable: FieldSyncItem[] = [];
  const blockedByDependency: FieldSyncItem[] = [];
  const cyclic: FieldSyncItem[] = [];
  const eligible = items.filter(
    (item) =>
      (item.state === "queued" || item.state === "retry") &&
      item.attempts < FIELD_SYNC_MAX_ATTEMPTS,
  );
  for (const item of eligible) {
    if (!item.dependsOn) {
      sendable.push(item);
      continue;
    }
    // Walk the dependency chain: a cycle anywhere parks the item.
    const seen = new Set<string>([item.clientMutationId]);
    let cursor: FieldSyncItem | undefined = byId.get(item.dependsOn);
    let cycle = false;
    while (cursor?.dependsOn) {
      if (seen.has(cursor.clientMutationId)) { cycle = true; break; }
      seen.add(cursor.clientMutationId);
      cursor = byId.get(cursor.dependsOn);
    }
    if (cycle) { cyclic.push(item); continue; }
    const dependency = byId.get(item.dependsOn);
    if (!dependency || dependency.state === "confirmed") sendable.push(item);
    else blockedByDependency.push(item);
  }
  const oldestFirst = (a: FieldSyncItem, b: FieldSyncItem) =>
    Date.parse(a.queuedAt) - Date.parse(b.queuedAt) ||
    a.clientMutationId.localeCompare(b.clientMutationId);
  return {
    sendable: sendable.sort(oldestFirst),
    blockedByDependency: blockedByDependency.sort(oldestFirst),
    cyclic: cyclic.sort(oldestFirst),
  };
}

export type FieldSyncServerVerdict =
  /** Server stored it. deduped=true only when a replay matched an
   * already-committed receipt — the device deletes its copy only
   * then (two-phase confirm; a first 201 can precede commit). */
  | { type: "accepted"; deduped?: boolean }
  /** Endpoint disabled/deferred: halt without consuming retry budget. */
  | { type: "deferred"; reason: string }
  /** Same clientMutationId, different content: refuse, park. */
  | { type: "content-conflict" }
  /** Revision moved since capture (office acted): park-and-review. */
  | { type: "stale-revision"; serverSummary: string }
  /** Link target deleted/closed/inaccessible: park, preserve evidence. */
  | { type: "target-gone"; serverSummary: string }
  /** Session expired mid-flush: stop, keep queue, never resend as another user. */
  | { type: "auth-expired" }
  /** No verdict (offline/timeout): retry with backoff, capped. */
  | { type: "transport-failed" };

export type FieldSyncOutcome =
  | { state: "confirmed" }
  | { state: "retry" }
  | { state: "parked"; reason: string }
  | { state: "halt-flush"; reason: string };

/** Classify one send attempt. Conflicts always park; nothing overwrites. */
export function classifyFieldSyncVerdict(
  item: FieldSyncItem,
  verdict: FieldSyncServerVerdict,
): FieldSyncOutcome {
  switch (verdict.type) {
    case "accepted":
      return { state: "confirmed" };
    case "deferred":
      return { state: "halt-flush", reason: verdict.reason };
    case "auth-expired":
      return { state: "halt-flush", reason: "Sign in again to finish sending. Nothing was sent under another account." };
    case "transport-failed":
      return item.attempts + 1 >= FIELD_SYNC_MAX_ATTEMPTS
        ? { state: "parked", reason: "Couldn't confirm this reached the office. Review it before resending." }
        : { state: "retry" };
    case "content-conflict":
      return { state: "parked", reason: "This saved item conflicts with one the office already has. Review before resending." };
    case "stale-revision":
      return { state: "parked", reason: `The office record changed while you were offline. ${verdict.serverSummary}` };
    case "target-gone":
      return { state: "parked", reason: `The record this belongs to is no longer available. ${verdict.serverSummary}` };
  }
}

export function applyFieldSyncOutcome(
  items: readonly FieldSyncItem[],
  clientMutationId: string,
  outcome: FieldSyncOutcome,
): FieldSyncItem[] {
  if (outcome.state === "halt-flush") return [...items];
  return items.map((item) => {
    if (item.clientMutationId !== clientMutationId) return item;
    if (outcome.state === "confirmed") return { ...item, state: "confirmed" as const, attempts: item.attempts + 1 };
    if (outcome.state === "parked") {
      return { ...item, state: "parked" as const, attempts: item.attempts + 1, parkedReason: outcome.reason };
    }
    return { ...item, state: "retry" as const, attempts: item.attempts + 1 };
  });
}

export interface FieldSyncSummary {
  counts: Record<FieldSyncState, number>;
  queuedPhotoBytes: number;
  oldestQueuedAt: string | null;
  /** Honest aggregate copy: queued is never "saved" server-side. */
  headline: string;
}

export function summarizeFieldSync(items: readonly FieldSyncItem[]): FieldSyncSummary {
  const counts: Record<FieldSyncState, number> = {
    queued: 0, sending: 0, confirmed: 0, retry: 0, parked: 0,
  };
  let queuedPhotoBytes = 0;
  let oldestQueuedAt: string | null = null;
  for (const item of items) {
    counts[item.state] += 1;
    if (item.kind === "photo" && item.state !== "confirmed") {
      queuedPhotoBytes += item.photo?.byteSize ?? 0;
    }
    if (item.state === "queued" || item.state === "retry") {
      if (!oldestQueuedAt || Date.parse(item.queuedAt) < Date.parse(oldestQueuedAt)) {
        oldestQueuedAt = item.queuedAt;
      }
    }
  }
  const waiting = counts.queued + counts.retry + counts.sending;
  const headline =
    counts.parked > 0
      ? `${counts.parked} item${counts.parked === 1 ? "" : "s"} need office review`
      : waiting > 0
        ? `${waiting} item${waiting === 1 ? "" : "s"} saved on this phone — sends when you reconnect`
        : "Everything from the field has reached the office";
  return { counts, queuedPhotoBytes, oldestQueuedAt, headline };
}

/** Map today's live notes outbox into sync items for the sync center.
 * Stale notes surface as parked-for-review, matching outbox behavior. */
export function fieldSyncItemsFromNotes(
  entries: readonly FieldOutboxEntry[],
  scope: FieldSyncScope,
  now: Date,
): FieldSyncItem[] {
  return entries.map((entry) => {
    const stale = isFieldOutboxEntryStale(entry, now);
    const parkedReason = entry.parkedReason ?? (stale ? "Saved more than 7 days ago. Review before sending." : undefined);
    return {
      kind: "job-note" as const,
      clientMutationId: entry.clientMutationId,
      scope,
      jobId: entry.jobId,
      queuedAt: entry.queuedAt,
      attempts: entry.attempts,
      state: parkedReason ? ("parked" as const) : entry.attempts > 0 ? ("retry" as const) : ("queued" as const),
      ...(parkedReason ? { parkedReason } : {}),
      label: entry.body.length > 80 ? `${entry.body.slice(0, 80)}…` : entry.body,
    };
  });
}

export interface FieldOfficeReviewItem {
  clientMutationId: string;
  kind: FieldRecordKind;
  label: string;
  jobId?: string;
  projectId?: string;
  queuedAt: string;
  reason: string;
  /** Photos are evidence: discard always needs a reason, never auto. */
  discardRequiresReason: boolean;
  href: string | null;
}

/** Parked items become the office-review lane, oldest first. */
export function buildFieldOfficeReview(items: readonly FieldSyncItem[]): FieldOfficeReviewItem[] {
  return items
    .filter((item) => item.state === "parked")
    .sort((a, b) => Date.parse(a.queuedAt) - Date.parse(b.queuedAt) || a.clientMutationId.localeCompare(b.clientMutationId))
    .map((item) => ({
      clientMutationId: item.clientMutationId,
      kind: item.kind,
      label: item.label,
      ...(item.jobId ? { jobId: item.jobId } : {}),
      ...(item.projectId ? { projectId: item.projectId } : {}),
      queuedAt: item.queuedAt,
      reason: item.parkedReason ?? "Needs review.",
      discardRequiresReason: item.kind === "photo",
      href: item.jobId ? `/field?job=${encodeURIComponent(item.jobId)}` : item.projectId ? `/projects/${encodeURIComponent(item.projectId)}` : null,
    }));
}

export type FieldOfficeReviewDecision =
  | { action: "apply" }
  | { action: "discard"; reason?: string };

/** Validate an office decision before any server write exists.
 * Discarding a photo without a reason is refused; apply is only
 * valid for parked items (confirmed/queued items are not reviewable). */
export function validateFieldOfficeReviewDecision(
  item: FieldSyncItem,
  decision: FieldOfficeReviewDecision,
): { ok: true } | { ok: false; reason: string } {
  if (item.state !== "parked") return { ok: false, reason: "Only parked items can be reviewed." };
  if (decision.action === "discard" && item.kind === "photo" && !decision.reason?.trim()) {
    return { ok: false, reason: "Discarding a photo requires a reason. Photos are never auto-deleted." };
  }
  return { ok: true };
}
