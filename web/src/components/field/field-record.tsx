import type { ReactNode } from "react";
import { FieldSyncState, type FieldSyncStatus } from "@/components/field/field-sync-state";
import { cn } from "@/lib/utils";

interface FieldRecordProps {
  /** Record kind in contractor language, e.g. "Note", "Measurement", "Issue". */
  kindLabel: string;
  title: string;
  detail?: string;
  /** Caller-formatted capture time, e.g. "Dec 29, 2:14 PM". */
  capturedLabel?: string;
  syncStatus?: FieldSyncStatus;
  syncDetail?: string;
  trailing?: ReactNode;
  className?: string;
}

/**
 * Figma `FieldRecord` (514:12876) — named code counterpart, built dark
 * 2026-12-29, unused by any surface yet.
 *
 * Presentational shell for one captured field record. It creates, queues,
 * and uploads nothing: the field capture/offline system remains TARGET
 * pending the offline decision packet (Dec 29 gap B §1), and contract
 * tests reject advertising capture capability that does not exist. Adopt
 * only alongside a real capture surface, with states from that surface.
 */
export function FieldRecord({
  kindLabel,
  title,
  detail,
  capturedLabel,
  syncStatus,
  syncDetail,
  trailing,
  className,
}: FieldRecordProps) {
  return (
    <article
      data-slot="field-record"
      className={cn("grid gap-1 rounded-lg border border-border/60 p-3 text-sm", className)}
    >
      <div className="flex min-w-0 items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{kindLabel}</p>
          <h3 className="truncate font-medium">{title}</h3>
        </div>
        {trailing ? <span className="flex shrink-0 items-center gap-2">{trailing}</span> : null}
      </div>
      {detail ? <p className="text-muted-foreground">{detail}</p> : null}
      {capturedLabel || syncStatus ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {capturedLabel ? <span className="text-xs text-muted-foreground">{capturedLabel}</span> : null}
          {syncStatus ? <FieldSyncState status={syncStatus} detail={syncDetail} /> : null}
        </div>
      ) : null}
    </article>
  );
}
