"use client";

/**
 * Field sync center — Field Today TARGET surface (dark, 2026-12-29).
 * Mounted on /field only behind FIELD_JOBS_FIELD_TARGET_ENABLED
 * outside production. Reads the existing per-user notes outbox and
 * presents it through the shared FieldSyncState model; photo/task
 * envelopes join the same list when their capture slices land.
 * Honest copy contract: queued means "saved on this phone", never
 * "saved" server-side; confirmed only on server receipt. No sends
 * happen here — flushing stays with FieldConnectivityNotice.
 */
import { useSyncExternalStore } from "react";
import {
  fieldOutboxServerSnapshot,
  fieldOutboxSnapshot,
  subscribeFieldOutbox,
} from "@/components/field/field-outbox-client";
import {
  fieldSyncItemsFromNotes,
  summarizeFieldSync,
  type FieldSyncState,
} from "@/lib/field-sync-model";

const STATE_LABEL: Record<FieldSyncState, string> = {
  queued: "Queued",
  sending: "Sending",
  confirmed: "Confirmed",
  retry: "Will retry",
  parked: "Needs office review",
};

export function FieldSyncCenter({ userScope }: { userScope: string }) {
  const entries = useSyncExternalStore(
    subscribeFieldOutbox,
    () => fieldOutboxSnapshot(userScope),
    fieldOutboxServerSnapshot,
  );
  // Org id is not exposed to this client surface yet; scope is the
  // per-user outbox key today, org scoping lands with the store slice.
  const items = fieldSyncItemsFromNotes(
    entries,
    { userId: userScope, orgId: "current-org" },
    new Date(),
  );
  const summary = summarizeFieldSync(items);

  return (
    <section
      aria-label="Field sync center"
      className="rounded-xl border border-border/70 bg-background/75 p-4"
    >
      <h2 className="text-sm font-semibold uppercase tracking-[0.16em] text-muted-foreground">
        Sync center
      </h2>
      <p className="mt-1 text-sm font-medium">{summary.headline}</p>
      {items.length === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">
          Notes you save offline will appear here until the office confirms them.
        </p>
      ) : (
        <ul className="mt-3 grid gap-2">
          {items.map((item) => (
            <li
              key={item.clientMutationId}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-border/60 p-3"
            >
              <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {STATE_LABEL[item.state]}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm">{item.label}</span>
                {item.parkedReason ? (
                  <span className="block text-xs text-muted-foreground">{item.parkedReason}</span>
                ) : null}
              </span>
              <span className="text-xs text-muted-foreground">
                {new Date(item.queuedAt).toLocaleString()}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
