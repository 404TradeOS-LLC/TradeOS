import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface StickyTaskActionProps {
  /** Label of the single dominant action (Figma StickyTaskAction Button label). */
  label: string;
  /** Disables the action (e.g. nothing valid to save yet). */
  disabled?: boolean;
  /** Button type. Use "submit" when the action submits the enclosing form. */
  type?: "button" | "submit";
  /** Click handler for non-submit actions. */
  onClick?: () => void;
  /** Optional supporting guidance rendered below the action (Figma hint variant: Shown). */
  hint?: ReactNode;
  /** Extra classes merged onto the sticky shell (e.g. container bleed). */
  className?: string;
}

/**
 * StickyTaskAction — the canonical Figma component (master file
 * xImUa9CYUjx3Cb3zTrkfnY, node 268:93) as a shared code component.
 *
 * One dominant mobile action above the Control Dock with safe-area clearance
 * (`.stitch/DESIGN.md` §10–11): the shell sticks to
 * `bottom-[var(--control-dock-clearance)]` — the measured dock height from
 * globals.css plus 0.75rem of breathing room and the device safe area
 * (parking at the bare dock height left only ~3.5px between bar and dock
 * pill, Dec 11 2026 #1393) — and renders one full-width primary Button
 * (`min-h-11`, the 44px touch target) with an optional supporting hint below
 * it. The shell stays sticky at every width where the Control Dock is
 * visible and goes static only at min-[1900px], where the dock hides and
 * the header Primary nav appears; going static at `md` left the in-flow
 * button sliding under the still-fixed dock at tablet widths, where the
 * dock intercepted its taps. The button shrinks to natural width at `md`.
 *
 * Use only when one bottom action materially advances the current mobile
 * task (Save Expense, Approve Change, Record Payment, Use in Estimate,
 * continue to next estimate stage). If the content already contains a strong
 * primary CTA, do not add a second one merely because mobile has room.
 *
 * Convergence notes vs Figma: the Figma frame is a fixed 358px wide with a
 * 36px button and an 8px centered hint; production is fluid-width, keeps the
 * 44px minimum touch target, and uses the existing `text-xs` muted hint
 * style. The Athena workspace composer is intentionally not migrated:
 * assessed 2026-11-23 (after PR #1029 merged) and it does not fit — it is
 * a multi-element form (Textarea + Send + scope disclosure), not a single
 * dominant action; StickyTaskAction has no slot for the input, its shell
 * wraps only the action while the composer sticks as a whole form, and it
 * expresses one sticky mode while the composer has two (page and sheet).
 * Forcing it would split the form or change the mobile layout.
 */
export function StickyTaskAction({
  label,
  disabled = false,
  type = "button",
  onClick,
  hint,
  className,
}: StickyTaskActionProps) {
  return (
    <div
      className={cn(
        "sticky bottom-[var(--control-dock-clearance)] z-10 border-t border-border/70 bg-card/95 pt-4 pb-3 backdrop-blur min-[1900px]:static min-[1900px]:z-auto min-[1900px]:border-0 min-[1900px]:bg-transparent min-[1900px]:pt-0 min-[1900px]:pb-0 min-[1900px]:backdrop-blur-none",
        className,
      )}
    >
      <Button type={type} disabled={disabled} onClick={onClick} className="min-h-11 w-full md:w-auto">
        {label}
      </Button>
      {hint ? <p className="mt-2 text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}
