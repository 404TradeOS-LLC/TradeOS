/**
 * Field outbox — the pure core of the dark field offline slice
 * (2026-12-26, gated by web/src/lib/field-offline-config.ts).
 *
 * Scope is deliberately narrow: job notes only. A note is append-only,
 * carries no money, no lifecycle transition, and no revision token, so
 * sending it late cannot corrupt job state. Job transitions (which carry
 * an expectedUpdatedAt revision and 409 on conflict), expenses (money),
 * and photo/document uploads (blobs) are NOT queued here; they need the
 * product decisions recorded in
 * docs/field-offline-decision-packet-2026-12-26.md first.
 *
 * Known limitation, accepted only while the gate is dark outside
 * production: the notes endpoint has no client-mutation-id dedupe, so a
 * flush that reaches the server but whose response is lost can produce a
 * duplicate note on retry. Entries are therefore only created when the
 * device already knows it is offline (nothing was sent yet), retries are
 * capped, and a server dedupe key is an enablement gate in the packet.
 *
 * Everything here is pure and storage-agnostic so it is unit-testable
 * without a browser; the component layer owns localStorage and events.
 */

export const FIELD_OUTBOX_STORAGE_KEY = "tradeos-field-outbox";
export const FIELD_OUTBOX_VERSION = 1;
export const FIELD_OUTBOX_MAX_ENTRIES = 50;
export const FIELD_OUTBOX_MAX_ATTEMPTS = 5;
export const FIELD_OUTBOX_NOTE_MAX_LENGTH = 5_000;
/** Entries older than this are surfaced as stale instead of auto-sent. */
export const FIELD_OUTBOX_STALE_MS = 7 * 24 * 60 * 60 * 1000;

export interface FieldOutboxNote {
  kind: "job-note";
  /** Client-generated id; dedupes enqueue and is the future server dedupe key. */
  clientMutationId: string;
  jobId: string;
  body: string;
  /** ISO timestamp of when the contractor wrote it on the device. */
  queuedAt: string;
  attempts: number;
  /** Set when the entry needs a human decision instead of another retry. */
  parkedReason?: string;
}

export type FieldOutboxEntry = FieldOutboxNote;

/**
 * Storage is scoped to the authenticated user, like the Today hero
 * preference, so a second account on the same browser never inherits —
 * or sends — the first account's queued notes.
 */
export function fieldOutboxStorageKey(userScope?: string | null): string {
  const scope = userScope?.trim();
  return scope ? `${FIELD_OUTBOX_STORAGE_KEY}:${scope}` : FIELD_OUTBOX_STORAGE_KEY;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseEntry(value: unknown): FieldOutboxEntry | null {
  if (!isRecord(value)) return null;
  if (value.kind !== "job-note") return null;
  const { clientMutationId, jobId, body, queuedAt, attempts, parkedReason } = value;
  if (typeof clientMutationId !== "string" || !clientMutationId.trim()) return null;
  if (typeof jobId !== "string" || !jobId.trim()) return null;
  if (typeof body !== "string" || !body.trim() || body.length > FIELD_OUTBOX_NOTE_MAX_LENGTH) return null;
  if (typeof queuedAt !== "string" || Number.isNaN(Date.parse(queuedAt))) return null;
  if (typeof attempts !== "number" || !Number.isInteger(attempts) || attempts < 0) return null;
  if (parkedReason !== undefined && typeof parkedReason !== "string") return null;
  return {
    kind: "job-note",
    clientMutationId,
    jobId,
    body,
    queuedAt,
    attempts,
    ...(parkedReason ? { parkedReason } : {}),
  };
}

/**
 * Parse a stored outbox. Corrupt or foreign data yields an empty queue
 * rather than throwing into the field workspace; individually invalid
 * entries are dropped, valid siblings survive.
 */
export function parseFieldOutbox(raw: string | null | undefined): FieldOutboxEntry[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!isRecord(parsed) || parsed.version !== FIELD_OUTBOX_VERSION) return [];
  if (!Array.isArray(parsed.entries)) return [];
  const entries: FieldOutboxEntry[] = [];
  const seen = new Set<string>();
  for (const value of parsed.entries) {
    const entry = parseEntry(value);
    if (!entry || seen.has(entry.clientMutationId)) continue;
    seen.add(entry.clientMutationId);
    entries.push(entry);
    if (entries.length >= FIELD_OUTBOX_MAX_ENTRIES) break;
  }
  return entries;
}

export function serializeFieldOutbox(entries: readonly FieldOutboxEntry[]): string {
  return JSON.stringify({ version: FIELD_OUTBOX_VERSION, entries: entries.slice(0, FIELD_OUTBOX_MAX_ENTRIES) });
}

export type EnqueueResult =
  | { ok: true; entries: FieldOutboxEntry[]; entry: FieldOutboxEntry }
  | { ok: false; reason: "empty" | "too-long" | "full" | "duplicate" };

/** Append a note to the outbox. Never mutates the input array. */
export function enqueueFieldNote(
  entries: readonly FieldOutboxEntry[],
  input: { clientMutationId: string; jobId: string; body: string; queuedAt: string },
): EnqueueResult {
  const body = input.body.trim();
  if (!body) return { ok: false, reason: "empty" };
  if (body.length > FIELD_OUTBOX_NOTE_MAX_LENGTH) return { ok: false, reason: "too-long" };
  if (entries.some((entry) => entry.clientMutationId === input.clientMutationId)) {
    return { ok: false, reason: "duplicate" };
  }
  if (entries.length >= FIELD_OUTBOX_MAX_ENTRIES) return { ok: false, reason: "full" };
  const entry: FieldOutboxNote = {
    kind: "job-note",
    clientMutationId: input.clientMutationId,
    jobId: input.jobId,
    body,
    queuedAt: input.queuedAt,
    attempts: 0,
  };
  return { ok: true, entries: [...entries, entry], entry };
}

export function removeFieldOutboxEntry(
  entries: readonly FieldOutboxEntry[],
  clientMutationId: string,
): FieldOutboxEntry[] {
  return entries.filter((entry) => entry.clientMutationId !== clientMutationId);
}

export function isFieldOutboxEntryStale(entry: FieldOutboxEntry, now: Date): boolean {
  return now.getTime() - Date.parse(entry.queuedAt) > FIELD_OUTBOX_STALE_MS;
}

/** Entries eligible for an automatic send attempt, oldest first. */
export function sendableFieldOutboxEntries(
  entries: readonly FieldOutboxEntry[],
  now: Date,
): FieldOutboxEntry[] {
  return entries
    .filter((entry) => !entry.parkedReason && !isFieldOutboxEntryStale(entry, now))
    .sort((a, b) => Date.parse(a.queuedAt) - Date.parse(b.queuedAt));
}

export type FieldOutboxFlushOutcome =
  /** Server accepted it; remove from the outbox. */
  | { type: "sent" }
  /** Transport failed before a verdict; keep queued and retry later. */
  | { type: "retry" }
  /** Server refused it; retrying unchanged will not help. Park for review. */
  | { type: "park"; reason: string };

/**
 * Classify one flush attempt. `serverError` is the message returned by
 * the server action (a definitive refusal: validation, permission, job
 * gone); `transportFailed` means the request never got a verdict.
 * Retries are capped — after FIELD_OUTBOX_MAX_ATTEMPTS transport
 * failures the entry parks instead of retrying forever, because each
 * ambiguous retry risks a duplicate note until server dedupe exists.
 */
export function classifyFieldOutboxFlush(
  entry: FieldOutboxEntry,
  result: { serverError?: string | null; transportFailed?: boolean },
): FieldOutboxFlushOutcome {
  if (result.serverError) return { type: "park", reason: result.serverError };
  if (result.transportFailed) {
    if (entry.attempts + 1 >= FIELD_OUTBOX_MAX_ATTEMPTS) {
      return {
        type: "park",
        reason: "Couldn't confirm this note reached the office. Check the job before resending.",
      };
    }
    return { type: "retry" };
  }
  return { type: "sent" };
}

/** Apply a flush outcome, returning the next outbox. Never mutates input. */
export function applyFieldOutboxOutcome(
  entries: readonly FieldOutboxEntry[],
  clientMutationId: string,
  outcome: FieldOutboxFlushOutcome,
): FieldOutboxEntry[] {
  if (outcome.type === "sent") return removeFieldOutboxEntry(entries, clientMutationId);
  return entries.map((entry) => {
    if (entry.clientMutationId !== clientMutationId) return entry;
    if (outcome.type === "park") {
      return { ...entry, attempts: entry.attempts + 1, parkedReason: outcome.reason };
    }
    return { ...entry, attempts: entry.attempts + 1 };
  });
}

/** Exponential backoff between flush passes, capped at five minutes. */
export function fieldOutboxRetryDelayMs(attempts: number): number {
  const exponent = Math.min(Math.max(attempts, 0), 8);
  return Math.min(5_000 * 2 ** exponent, 5 * 60_000);
}
