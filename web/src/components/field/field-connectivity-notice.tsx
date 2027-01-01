"use client";

import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { WifiOff } from "lucide-react";
import { flushFieldJobNoteAction } from "@/app/actions/field";
import { Button } from "@/components/ui/button";
import {
  applyFieldOutboxOutcome,
  classifyFieldOutboxFlush,
  fieldOutboxRetryDelayMs,
  isFieldOutboxEntryStale,
  removeFieldOutboxEntry,
  sendableFieldOutboxEntries,
} from "@/lib/field-outbox";
import {
  fieldOutboxServerSnapshot,
  fieldOutboxSnapshot,
  loadFieldOutbox,
  saveFieldOutbox,
  subscribeFieldOutbox,
} from "./field-outbox-client";
import { useOnlineStatus } from "./use-online-status";

/**
 * Connectivity banner + outbox flusher for the dark field offline slice.
 * Rendered only when FIELD_OFFLINE_QUEUE_ENABLED is on outside
 * production (web/src/lib/field-offline-config.ts); with the gate off
 * this component is never mounted and field behavior is unchanged.
 *
 * Copy states the shipped truth: only job notes queue on this device.
 * Job actions, task updates, expenses, and photos still need a
 * connection, and a queued note is not saved until the flush confirms.
 */
export function FieldConnectivityNotice({ userScope }: { userScope: string }) {
  const online = useOnlineStatus();
  const router = useRouter();
  const entries = useSyncExternalStore(
    subscribeFieldOutbox,
    () => fieldOutboxSnapshot(userScope),
    fieldOutboxServerSnapshot,
  );
  const flushing = useRef(false);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flush = useCallback(async () => {
    if (flushing.current || !navigator.onLine) return;
    const sendable = sendableFieldOutboxEntries(loadFieldOutbox(userScope), new Date());
    if (sendable.length === 0) return;
    // A flush starting now supersedes any scheduled retry.
    if (retryTimer.current) {
      clearTimeout(retryTimer.current);
      retryTimer.current = null;
    }
    flushing.current = true;
    let sentAny = false;
    let retryAttempts: number | null = null;
    try {
      for (const entry of sendable) {
        let outcome;
        try {
          const result = await flushFieldJobNoteAction(entry.jobId, entry.body, entry.clientMutationId);
          outcome = classifyFieldOutboxFlush(entry, {
            serverError: result?.error ?? null,
            serverRetryable: result?.retryable === true,
          });
        } catch {
          outcome = classifyFieldOutboxFlush(entry, { transportFailed: true });
        }
        const next = applyFieldOutboxOutcome(loadFieldOutbox(userScope), entry.clientMutationId, outcome);
        saveFieldOutbox(userScope, next);
        if (outcome.type === "sent") sentAny = true;
        // A transport failure means the connection is not really back;
        // stop rather than burning attempts on every queued note.
        if (outcome.type === "retry") {
          retryAttempts = entry.attempts + 1;
          break;
        }
      }
    } finally {
      flushing.current = false;
      if (sentAny) router.refresh();
      // Schedule the next attempt (#1732 late-bot P2): a retry outcome
      // only increments attempts — entries.length does not change, so
      // the effect below never re-runs and the note would sit at
      // "sending…" until another online event or remount. Bounded by
      // the existing backoff (cap 5 min) and attempt cap (the entry
      // parks at FIELD_OUTBOX_MAX_ATTEMPTS instead of retrying).
      if (retryAttempts !== null) {
        if (retryTimer.current) clearTimeout(retryTimer.current);
        retryTimer.current = setTimeout(() => {
          retryTimer.current = null;
          void flush();
        }, fieldOutboxRetryDelayMs(retryAttempts));
      }
    }
  }, [router, userScope]);

  useEffect(() => {
    if (online) void flush();
  }, [flush, online, entries.length]);

  // Never fire a scheduled retry after unmount.
  useEffect(
    () => () => {
      if (retryTimer.current) clearTimeout(retryTimer.current);
    },
    [],
  );

  const now = new Date();
  const queued = entries.filter((entry) => !entry.parkedReason && !isFieldOutboxEntryStale(entry, now));
  const needsReview = entries.filter(
    (entry) => entry.parkedReason || isFieldOutboxEntryStale(entry, now),
  );

  if (online && entries.length === 0) return null;

  return (
    <div className="grid gap-2">
      {!online ? (
        <p
          role="status"
          className="flex items-start gap-2 rounded-xl border border-warning/30 bg-warning/10 px-4 py-3 text-sm text-warning"
        >
          <WifiOff size={16} className="mt-0.5 shrink-0" aria-hidden />
          <span>
            You&apos;re offline. Job notes you write are saved on this device and sent when you
            reconnect. Job actions, task updates, expenses, and photos still need a connection.
          </span>
        </p>
      ) : null}

      {queued.length > 0 ? (
        <p role="status" className="rounded-xl border border-info/30 bg-info/10 px-4 py-3 text-sm text-info">
          {queued.length} note{queued.length === 1 ? "" : "s"} saved on this device,{" "}
          {online ? "sending…" : "waiting to send when you reconnect."}
        </p>
      ) : null}

      {needsReview.map((entry) => (
        <div
          key={entry.clientMutationId}
          role="alert"
          className="grid gap-2 rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          <p>
            A saved note couldn&apos;t be sent
            {entry.parkedReason ? `: ${entry.parkedReason}` : " because it is over a week old."}
          </p>
          <p className="whitespace-pre-wrap break-words text-foreground">{entry.body}</p>
          <div>
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              onClick={() => {
                saveFieldOutbox(userScope, removeFieldOutboxEntry(loadFieldOutbox(userScope), entry.clientMutationId));
              }}
            >
              Discard saved note
            </Button>
          </div>
        </div>
      ))}
    </div>
  );
}
