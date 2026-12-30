import type { ReactNode } from "react";
import {
  FreshnessIndicator,
  type FreshnessState,
} from "@/components/costbook/freshness-indicator";
import { cn } from "@/lib/utils";

interface SupplierPriceRowProps {
  supplierName: string;
  /** Formatted price as recorded (caller-formatted), or null when no price is
   *  recorded. Null renders "No price recorded" — never a zero price and never an
   *  invented figure (Costbook rule: unknown gap, no invented price). */
  priceLabel: string | null;
  /** Unit of measure as recorded (e.g. "BD", "each"). */
  unitLabel?: string;
  skuLabel?: string;
  freshness?: { state: FreshnessState; label: string };
  trailing?: ReactNode;
  className?: string;
}

/**
 * Figma `SupplierPriceRow` (519:14276) — named code counterpart, built dark
 * 2026-12-29, unused by any surface yet.
 *
 * Presentational only: it formats nothing and fetches nothing. Supplier
 * price evidence (provenance, stale downgrade) stays with
 * `PricingProvenance`; live supplier pricing stays gated on ABC production
 * (issue 719). Adoption belongs with that surface, using recorded values only.
 */
export function SupplierPriceRow({
  supplierName,
  priceLabel,
  unitLabel,
  skuLabel,
  freshness,
  trailing,
  className,
}: SupplierPriceRowProps) {
  return (
    <div
      data-slot="supplier-price-row"
      className={cn(
        "flex items-center justify-between gap-3 rounded-lg border border-border/60 p-3 text-sm",
        className
      )}
    >
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="truncate font-medium">{supplierName}</span>
        {skuLabel ? <span className="truncate text-xs text-muted-foreground">{skuLabel}</span> : null}
        {freshness ? <FreshnessIndicator state={freshness.state} label={freshness.label} /> : null}
      </span>
      <span className="flex shrink-0 items-center gap-2">
        {priceLabel ? (
          <span className="text-right">
            <span className="font-mono font-medium tabular-nums">{priceLabel}</span>
            {unitLabel ? <span className="text-muted-foreground"> / {unitLabel}</span> : null}
          </span>
        ) : (
          <span className="text-muted-foreground">No price recorded</span>
        )}
        {trailing}
      </span>
    </div>
  );
}
