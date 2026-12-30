import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface ControlDockItem {
  href: string;
  label: string;
  icon?: ReactNode;
  active?: boolean;
  /** Center Create slot: copper-filled, per the canonical dock pattern
   *  (Today · Dispatch · Create · Work · More, Create centered). */
  center?: boolean;
}

interface ControlDockProps {
  items: ControlDockItem[];
  ariaLabel?: string;
  className?: string;
}

/**
 * Figma `ControlDock` (268:83) — named, presentational code counterpart,
 * built dark 2026-12-29, NOT wired into the app shell.
 *
 * The live dock remains `shared/app-nav.tsx` markup (inseparable from nav
 * state: Create sheet, route active states) with geometry tokenized as
 * `--control-dock-*` in globals.css. This component extracts only the
 * presentational contract — five slots, centered copper Create, 44px+
 * targets, dock-height token — so a future app-nav refactor (or a
 * story/preview surface) has a named target. It renders nothing on its own
 * and changes no live navigation. The Figma "Dispatch" vs code "Schedule"
 * label choice stays Billy's (Dec 29 gap A §5); labels are caller-supplied.
 */
export function ControlDock({ items, ariaLabel = "Primary", className }: ControlDockProps) {
  return (
    <nav
      data-slot="control-dock"
      aria-label={ariaLabel}
      className={cn(
        "flex items-stretch justify-between gap-1 rounded-2xl border border-border bg-card p-1.5 shadow-lg",
        "min-h-[var(--control-dock-height)]",
        className
      )}
    >
      {items.map((item) => (
        <Link
          key={`${item.href}-${item.label}`}
          href={item.href}
          aria-current={item.active ? "page" : undefined}
          className={cn(
            "flex min-h-11 min-w-11 flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-2 text-xs font-medium outline-none transition-colors",
            "focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring",
            item.center
              ? "bg-primary text-primary-foreground hover:bg-primary/80"
              : item.active
                ? "bg-accent text-accent-foreground"
                : "text-muted-foreground hover:bg-muted/40 hover:text-foreground"
          )}
        >
          {item.icon ? (
            <span aria-hidden="true" className="flex items-center [&>svg]:size-5">
              {item.icon}
            </span>
          ) : null}
          <span className="truncate">{item.label}</span>
        </Link>
      ))}
    </nav>
  );
}
