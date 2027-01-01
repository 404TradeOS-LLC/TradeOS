"use client";

/**
 * Field sync center — Field Today TARGET surface (dark, 2026-12-29;
 * photo queue + cached field day 2026-12-30). Mounted on /field only
 * behind FIELD_JOBS_FIELD_TARGET_ENABLED outside production.
 *
 * Reads the per-user notes outbox plus the IndexedDB photo queue
 * through the shared FieldSyncState model. Capture downscales before
 * queueing (prepareSiteVisitPhoto), flush is one photo per request
 * on reconnect/foreground/manual Send now (iOS has no Background
 * Sync — copy says "sends when you reconnect", never "saved"
 * server-side until the receipt confirms). Today's jobs are cached
 * per user+org for offline viewing with an "as of" banner; other
 * accounts' queues surface as a count only and can never send here.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  fieldOutboxServerSnapshot,
  fieldOutboxSnapshot,
  subscribeFieldOutbox,
} from "@/components/field/field-outbox-client";
import {
  fieldSyncItemsFromNotes,
  summarizeFieldSync,
  type FieldSyncItem,
  type FieldSyncScope,
  type FieldSyncServerVerdict,
  type FieldSyncState,
} from "@/lib/field-sync-model";
import {
  cacheFieldDay,
  discardQueuedPhoto,
  enqueueFieldPhoto,
  fieldQueueStore,
  flushFieldPhotos,
  isFieldDayCacheFresh,
  listQueuedPhotos,
  readCachedFieldDay,
  resetQueuedPhotoForResend,
  type FieldDayCacheEntry,
  type QueuedFieldPhoto,
} from "@/lib/field-photo-queue";
import { prepareSiteVisitPhoto } from "@/lib/site-visit-photo-upload";
import { flushFieldPhotoAction } from "@/app/actions/field-sync";
import { useOnlineStatus } from "./use-online-status";

const STATE_LABEL: Record<FieldSyncState, string> = {
  queued: "Queued",
  sending: "Sending",
  confirmed: "Confirmed",
  retry: "Will retry",
  parked: "Needs office review",
};

export interface FieldSyncCenterJob {
  jobId: string;
  projectId: string | null;
  title: string;
  status: string;
  scheduledStart: string | null;
  address: string | null;
  customerName: string | null;
}

export function FieldSyncCenter({
  userScope,
  orgScope,
  jobs = [],
  jobsLoadFailed = false,
  selectedJobId = null,
}: {
  userScope: string;
  orgScope?: string;
  jobs?: FieldSyncCenterJob[];
  /** Assignment read failed: jobs is a placeholder, never cache it
   * over the last good field day (audit FLOW-2). */
  jobsLoadFailed?: boolean;
  selectedJobId?: string | null;
}) {
  const scope: FieldSyncScope = { userId: userScope, orgId: orgScope ?? "current-org" };
  const entries = useSyncExternalStore(
    subscribeFieldOutbox,
    () => fieldOutboxSnapshot(userScope),
    fieldOutboxServerSnapshot,
  );
  const [photos, setPhotos] = useState<QueuedFieldPhoto[]>([]);
  const [otherScopeCount, setOtherScopeCount] = useState(0);
  const [cachedDay, setCachedDay] = useState<FieldDayCacheEntry | null>(null);
  const online = useOnlineStatus();
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const flushingRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const noteItems = fieldSyncItemsFromNotes(entries, scope, new Date());
  const items: FieldSyncItem[] = [...noteItems, ...photos.map((photo) => photo.item)];
  const summary = summarizeFieldSync(items);
  // An explicitly selected job is never silently replaced with a
  // different job; fallback to the first assigned job only when no
  // selection was made.
  const captureJob = selectedJobId
    ? (jobs.find((job) => job.jobId === selectedJobId && job.projectId) ?? null)
    : (jobs.find((job) => job.projectId) ?? null);

  const refresh = useCallback(async () => {
    try {
      const store = fieldQueueStore();
      const listed = await listQueuedPhotos(store, scope);
      setPhotos(listed.mine);
      setOtherScopeCount(listed.otherScopeCount);
      setCachedDay(await readCachedFieldDay(store, scope, new Date()));
    } catch {
      // IndexedDB unavailable (private mode): notes outbox still shows.
    }
    // scope is derived from stable props
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userScope, orgScope]);

  const flush = useCallback(async () => {
    if (flushingRef.current || !navigator.onLine) return;
    flushingRef.current = true;
    try {
      const result = await flushFieldPhotos(fieldQueueStore(), scope, async (photo, blob) => {
        const formData = new FormData();
        formData.set("photo", new File([blob], photo.fileName, { type: blob.type || "image/jpeg" }));
        formData.set("projectId", photo.item.projectId ?? "");
        if (photo.item.jobId) formData.set("jobId", photo.item.jobId);
        formData.set("clientMutationId", photo.item.clientMutationId);
        formData.set("label", photo.item.label);
        formData.set("queuedAt", photo.item.queuedAt);
        formData.set("queuedByUserId", scope.userId);
        const receipt = await flushFieldPhotoAction(formData);
        const verdict: FieldSyncServerVerdict =
          receipt.verdict === "accepted"
            ? { type: "accepted", deduped: receipt.deduped }
            : receipt.verdict === "deferred"
              ? { type: "deferred", reason: receipt.message }
            : receipt.verdict === "parked"
              ? { type: "target-gone", serverSummary: receipt.message }
              : receipt.verdict === "content-conflict"
                ? { type: "content-conflict" }
                : receipt.verdict === "auth-expired"
                  ? { type: "auth-expired" }
                  : { type: "transport-failed" };
        return verdict;
      });
      if (result.halted && result.haltReason) setNotice(result.haltReason);
      else if (result.confirmed > 0) {
        setNotice(`${result.confirmed} photo${result.confirmed === 1 ? "" : "s"} confirmed by the office.`);
      }
    } catch {
      // Flush failures leave the queue intact for the next trigger.
    } finally {
      flushingRef.current = false;
      await refresh();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refresh, userScope, orgScope]);

  useEffect(() => {
    // Bootstrap synchronizes the view with the on-device IndexedDB queue.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh().then(() => flush());
    const onOnline = () => {
      void flush();
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void flush();
    };
    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisible);
    if (navigator.storage?.persist) void navigator.storage.persist().catch(() => false);
    return () => {
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refresh, flush]);

  // Cache today's field day for offline viewing (per user+org, no
  // money figures). Only the server-rendered assignment list is
  // cached; other scopes' caches are purged on account switch.
  useEffect(() => {
    if (jobsLoadFailed) return;
    // Cache even an empty assignment list: a successful empty
    // response replaces yesterday's cached day instead of leaving it.
    // A failed read (jobsLoadFailed) must not overwrite the cache.
    void cacheFieldDay(fieldQueueStore(), {
      scope,
      cachedAt: new Date().toISOString(),
      jobs,
    })
      .then(() => refresh())
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobs, jobsLoadFailed, refresh, userScope, orgScope]);

  async function onCapture(files: FileList | null) {
    if (!files || files.length === 0 || !captureJob?.projectId) return;
    setBusy(true);
    setNotice(null);
    const store = fieldQueueStore();
    let queued = 0;
    const errors: string[] = [];
    for (const file of [...files]) {
      try {
        const prepared = await prepareSiteVisitPhoto(file);
        const result = await enqueueFieldPhoto(store, scope, {
          blob: prepared,
          fileName: prepared.name,
          label: `${captureJob.title} photo`,
          jobId: captureJob.jobId,
          projectId: captureJob.projectId,
        });
        if (result.ok) queued += 1;
        else errors.push(result.reason);
      } catch (error) {
        errors.push(error instanceof Error ? error.message : "That photo could not be saved on this phone.");
      }
    }
    setBusy(false);
    if (fileInputRef.current) fileInputRef.current.value = "";
    setNotice(
      [
        queued > 0
          ? `${queued} photo${queued === 1 ? "" : "s"} saved on this phone — sends when you reconnect.`
          : null,
        ...errors,
      ]
        .filter(Boolean)
        .join(" "),
    );
    await refresh();
    void flush();
  }

  async function onDiscard(clientMutationId: string) {
    await discardQueuedPhoto(fieldQueueStore(), scope, clientMutationId);
    await refresh();
  }

  async function onResend(clientMutationId: string) {
    if (await resetQueuedPhotoForResend(fieldQueueStore(), scope, clientMutationId)) {
      await refresh();
      void flush();
    }
  }

  // Re-evaluate cache freshness while mounted so a field day that
  // ends (midnight/TTL) stops presenting as current.
  const [nowTick, setNowTick] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNowTick(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const showCachedDay =
    !online &&
    cachedDay !== null &&
    cachedDay.jobs.length > 0 &&
    isFieldDayCacheFresh(cachedDay, new Date(nowTick));

  return (
    <section
      aria-label="Field sync center"
      className="rounded-xl border border-border/70 bg-background/75 p-4"
    >
      <h2 className="text-sm font-semibold uppercase tracking-[0.16em] text-muted-foreground">
        Sync center
      </h2>
      <p className="mt-1 text-sm font-medium">{summary.headline}</p>
      {summary.queuedPhotoBytes > 0 ? (
        <p className="mt-1 text-xs text-muted-foreground">
          {(summary.queuedPhotoBytes / (1024 * 1024)).toFixed(1)}MB of photos saved on this phone.
        </p>
      ) : null}
      {otherScopeCount > 0 ? (
        <p className="mt-1 text-xs text-muted-foreground">
          {otherScopeCount} item{otherScopeCount === 1 ? "" : "s"} from another account on this
          phone — sign back in to that account to send. Nothing from that account is shown here.
        </p>
      ) : null}
      {notice ? (
        <p className="mt-2 text-sm text-muted-foreground" role="status">
          {notice}
        </p>
      ) : null}

      <div className="mt-3 flex flex-wrap gap-2">
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          aria-label="Add field photos"
          onChange={(event) => void onCapture(event.target.files)}
        />
        <button
          type="button"
          disabled={busy || !captureJob}
          onClick={() => fileInputRef.current?.click()}
          className="min-h-11 rounded-lg border border-border/70 px-3 py-2 text-sm font-medium disabled:opacity-50"
        >
          {busy ? "Saving photos…" : captureJob ? `Add photo — ${captureJob.title}` : "Add photo"}
        </button>
        <button
          type="button"
          disabled={!online}
          onClick={() => void flush()}
          className="min-h-11 rounded-lg border border-border/70 px-3 py-2 text-sm font-medium disabled:opacity-50"
        >
          Send now
        </button>
      </div>
      {!captureJob ? (
        <p className="mt-2 text-xs text-muted-foreground">
          Photos queue against today&apos;s assigned job once one is scheduled.
        </p>
      ) : null}

      {showCachedDay ? (
        <div className="mt-3 rounded-lg border border-border/60 p-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Offline — today&apos;s jobs as of{" "}
            {new Date(cachedDay.cachedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
          </p>
          <ul className="mt-2 grid gap-2">
            {cachedDay.jobs.map((job) => (
              <li key={job.jobId} className="text-sm">
                <span className="font-medium">{job.title}</span>
                {job.customerName ? <span className="text-muted-foreground"> · {job.customerName}</span> : null}
                {job.address ? <span className="block text-xs text-muted-foreground">{job.address}</span> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {items.length === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">
          Notes and photos you save offline will appear here until the office confirms them.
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
              {item.kind === "photo" && item.state === "parked" ? (
                <button
                  type="button"
                  onClick={() => void onResend(item.clientMutationId)}
                  className="min-h-11 text-xs font-medium text-muted-foreground underline-offset-4 hover:underline"
                >
                  Send again
                </button>
              ) : null}
              {item.kind === "photo" && item.state === "parked" ? (
                <button
                  type="button"
                  onClick={() => void onDiscard(item.clientMutationId)}
                  className="min-h-11 text-xs font-medium text-muted-foreground underline-offset-4 hover:underline"
                >
                  Discard photo
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
