import { AlertTriangle, CheckCircle2, RefreshCw, WifiOff } from "lucide-react";
import { cn } from "@/lib/utils";

export type FieldSyncStatus = "synced" | "queued" | "syncing" | "conflict" | "offline";

interface FieldSyncStateProps {
  status: FieldSyncStatus;
  /** Caller-supplied detail, e.g. "3 notes waiting" or the conflict reason.
   *  The component claims no capability: it renders exactly the state the
   *  owning surface passes in. */
  detail?: string;
  className?: string;
}

const STATUS_META: Record<
  FieldSyncStatus,
  { label: string; icon: typeof CheckCircle2; className: string; spin?: boolean }
> = {
  synced: { label: "Synced", icon: CheckCircle2, className: "text-success" },
  queued: { label: "Queued to sync", icon: RefreshCw, className: "text-muted-foreground" },
  syncing: { label: "Syncing…", icon: RefreshCw, className: "text-info", spin: true },
  conflict: { label: "Sync conflict — review needed", icon: AlertTriangle, className: "text-warning" },
  offline: { label: "Offline — changes stay on this device", icon: WifiOff, className: "text-warning" },
};

/**
 * Figma `FieldSyncState` (514:12880) — named code counterpart, built dark
 * 2026-12-29, unused by any surface yet.
 *
 * Capability truth (Dec 29 gap B §1): the field outbox queues job notes
 * only, dark/gated; photo/document uploads, transitions, and expenses are
 * NOT queued, pending the offline decision packet. This indicator is
 * presentational only and must not be mounted anywhere it would advertise
 * sync the backend does not perform. State is text + icon, never color
 * alone; changes announce via `role="status"`. The syncing spinner honors
 * reduced-motion.
 */
export function FieldSyncState({ status, detail, className }: FieldSyncStateProps) {
  const meta = STATUS_META[status];
  const Icon = meta.icon;
  return (
    <span
      data-slot="field-sync-state"
      data-sync-status={status}
      role="status"
      className={cn("inline-flex items-center gap-1.5 text-xs font-medium", meta.className, className)}
    >
      <Icon
        aria-hidden="true"
        className={cn("size-3.5 shrink-0", meta.spin ? "animate-spin motion-reduce:animate-none" : undefined)}
      />
      <span>
        {meta.label}
        {detail ? <span className="font-normal text-muted-foreground"> · {detail}</span> : null}
      </span>
    </span>
  );
}
