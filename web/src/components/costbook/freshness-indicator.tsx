import { cn } from "@/lib/utils";

export type FreshnessState = "fresh" | "stale" | "unknown";

interface FreshnessIndicatorProps {
  state: FreshnessState;
  /** Caller-supplied evidence text, e.g. "Updated Mar 4, 2026" or the D2
   *  stale label. Required: freshness is never shown as a bare colored dot,
   *  and this component never invents a date or a confidence verdict. */
  label: string;
  className?: string;
}

const DOT_CLASS: Record<FreshnessState, string> = {
  fresh: "bg-success",
  stale: "bg-warning",
  unknown: "bg-muted-foreground",
};

const TEXT_CLASS: Record<FreshnessState, string> = {
  fresh: "text-muted-foreground",
  stale: "font-medium text-warning",
  unknown: "font-medium text-warning",
};

/**
 * Figma `FreshnessIndicator` (519:14275) — named code counterpart, built
 * dark 2026-12-29, unused by any surface yet.
 *
 * Pricing freshness semantics stay owned by `PricingProvenance` (supplier +
 * update date + AIE-003 D1/D2 stale downgrade); this is only the small
 * inline indicator for surfaces that need the state without the full
 * provenance block. State is always carried by text, never color alone;
 * stale/unknown announce via `role="status"` like PricingProvenance does.
 */
export function FreshnessIndicator({ state, label, className }: FreshnessIndicatorProps) {
  return (
    <span
      data-slot="freshness-indicator"
      data-freshness={state}
      role={state === "fresh" ? undefined : "status"}
      className={cn("inline-flex items-center gap-1.5 text-xs", TEXT_CLASS[state], className)}
    >
      <span aria-hidden="true" className={cn("size-2 shrink-0 rounded-full", DOT_CLASS[state])} />
      <span>{label}</span>
    </span>
  );
}
