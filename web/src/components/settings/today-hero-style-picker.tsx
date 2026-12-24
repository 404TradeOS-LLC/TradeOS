"use client";

import { Check } from "lucide-react";
import {
  TODAY_HERO_STYLES,
  setStoredTodayHeroStyle,
  type TodayHeroStyle,
} from "@/lib/today-hero-style";
import { useTodayHeroStyle } from "@/lib/use-today-hero-style";
import { cn } from "@/lib/utils";

/**
 * Personal Today hero style (Billy, 2026-12-23: "give those options in
 * settings"). Per-user device preference like theme — scoped to the
 * authenticated user, it changes only your Today screen, never the
 * organization's. Plain text is the approved canonical default.
 * Native radio inputs (shared name) provide arrow-key navigation and
 * roving tabIndex; the label is the 44px+ touch target.
 */
export function TodayHeroStylePicker({ userScope }: { userScope?: string | null }) {
  const current = useTodayHeroStyle(userScope);

  return (
    <section
      aria-labelledby="today-hero-style-heading"
      className="mx-auto mb-4 w-full max-w-7xl rounded-xl border border-border bg-card p-4 shadow-(--elev-1) sm:p-5"
    >
      <h2 id="today-hero-style-heading" className="font-heading text-base font-semibold">
        Today hero style
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        How the top of your Today screen looks. This is your personal preference on this
        device — it doesn&apos;t change anyone else&apos;s screen.
      </p>
      <div role="radiogroup" aria-label="Today hero style" className="mt-4 grid gap-2 sm:grid-cols-2">
        {TODAY_HERO_STYLES.map((style) => {
          const selected = current === style.id;
          return (
            <label
              key={style.id}
              className={cn(
                "flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border p-3 text-left transition-colors has-[:focus-visible]:outline-none has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50",
                selected
                  ? "border-primary bg-accent text-accent-foreground"
                  : "border-border bg-background hover:bg-muted",
              )}
            >
              <input
                type="radio"
                name="today-hero-style"
                value={style.id}
                checked={selected}
                onChange={() => setStoredTodayHeroStyle(style.id as TodayHeroStyle, userScope)}
                className="sr-only"
              />
              <span
                aria-hidden="true"
                className={cn(
                  "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border",
                  selected ? "border-primary bg-primary text-primary-foreground" : "border-border text-transparent",
                )}
              >
                <Check size={12} />
              </span>
              <span>
                <span className="block text-sm font-medium">{style.label}</span>
                <span className="mt-0.5 block text-xs leading-5 text-muted-foreground">
                  {style.description}
                </span>
              </span>
            </label>
          );
        })}
      </div>
    </section>
  );
}
