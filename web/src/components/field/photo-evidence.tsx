import { ImagePlus } from "lucide-react";
import { FieldSyncState, type FieldSyncStatus } from "@/components/field/field-sync-state";
import { cn } from "@/lib/utils";

interface PhotoEvidenceProps {
  /** Accessible description of what the photo shows. Required — evidence
   *  photos are never decorative, so there is no empty-alt path. */
  alt: string;
  /** Image source for an already-stored photo. Omit while the photo exists
   *  only as a queued capture; the placeholder states that plainly instead
   *  of rendering a broken image. */
  src?: string;
  caption?: string;
  capturedLabel?: string;
  syncStatus?: FieldSyncStatus;
  syncDetail?: string;
  className?: string;
}

/**
 * Figma `PhotoEvidence` (514:12883) — named code counterpart, built dark
 * 2026-12-29, unused by any surface yet.
 *
 * Presentational only: no capture, queue, or upload. Photo queue/sync/
 * conflict is explicitly not built, pending the offline decision packet
 * (Dec 29 gap B §1) — do not mount this anywhere it would imply a photo
 * was taken, queued, or confirmed when the backend did not do so. The
 * caller owns the src (stored object reference, never a user-supplied URL
 * fetched at render — same rule as document logos).
 */
export function PhotoEvidence({
  alt,
  src,
  caption,
  capturedLabel,
  syncStatus,
  syncDetail,
  className,
}: PhotoEvidenceProps) {
  return (
    <figure data-slot="photo-evidence" className={cn("grid gap-1.5", className)}>
      {src ? (
        // Plain img on purpose: evidence photos come from stored object
        // references at unknown dimensions; next/image optimization is an
        // adoption-time decision for the owning surface.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt={alt}
          loading="lazy"
          className="aspect-[4/3] w-full rounded-lg border border-border/60 object-cover"
        />
      ) : (
        <div
          role="img"
          aria-label={alt}
          className="flex aspect-[4/3] w-full flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-border bg-muted/40 p-3 text-center text-xs text-muted-foreground"
        >
          <ImagePlus aria-hidden="true" className="size-5" />
          <span>Photo not uploaded yet</span>
        </div>
      )}
      {caption || capturedLabel || syncStatus ? (
        <figcaption className="grid gap-0.5 text-xs">
          {caption ? <span className="text-foreground">{caption}</span> : null}
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {capturedLabel ? <span className="text-muted-foreground">{capturedLabel}</span> : null}
            {syncStatus ? <FieldSyncState status={syncStatus} detail={syncDetail} /> : null}
          </span>
        </figcaption>
      ) : null}
    </figure>
  );
}
