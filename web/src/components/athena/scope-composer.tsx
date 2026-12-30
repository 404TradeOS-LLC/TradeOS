"use client";

import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

interface ScopeComposerProps {
  /** Called with the trimmed scope text. This component sends nothing and
   *  writes nothing — the owning surface decides what a submission means
   *  (Athena composer, estimate assist, talk-through review). */
  onSubmitScope: (scope: string) => void;
  label?: string;
  placeholder?: string;
  submitLabel?: string;
  hint?: string;
  defaultValue?: string;
  pending?: boolean;
  disabled?: boolean;
  className?: string;
}

/**
 * Figma `ScopeComposer` (307:23) — named code counterpart, built dark
 * 2026-12-29, unused by any surface yet.
 *
 * Scope entry today lives inside the Athena workspace composer,
 * estimate-assist, and the dark talk-through review; the Dec 27 Today
 * simplification deliberately removed a standalone ScopeComposer from
 * Today (Dec 29 gap A §1/§9), so this extraction does not restore it
 * there. It is the reusable presentational shell — labelled textarea,
 * hint, submit gated on non-empty text — for whichever surface adopts it
 * after its own enablement proof. No flag, no network, no persistence.
 */
export function ScopeComposer({
  onSubmitScope,
  label = "Give Athena a rough scope",
  placeholder = "Price the next job — describe the work, rough sizes, and anything unusual…",
  submitLabel = "Start estimate",
  hint,
  defaultValue = "",
  pending = false,
  disabled = false,
  className,
}: ScopeComposerProps) {
  const [value, setValue] = useState(defaultValue);
  const fieldId = useId();
  const hintId = useId();
  const canSubmit = value.trim().length > 0 && !pending && !disabled;

  return (
    <form
      data-slot="scope-composer"
      className={cn("grid gap-2", className)}
      onSubmit={(event) => {
        event.preventDefault();
        if (canSubmit) onSubmitScope(value.trim());
      }}
    >
      <Label htmlFor={fieldId}>{label}</Label>
      <Textarea
        id={fieldId}
        value={value}
        onChange={(event) => setValue(event.target.value)}
        placeholder={placeholder}
        disabled={disabled || pending}
        aria-describedby={hint ? hintId : undefined}
        rows={4}
      />
      {hint ? (
        <p id={hintId} className="text-xs text-muted-foreground">
          {hint}
        </p>
      ) : null}
      <div className="flex justify-end">
        <Button type="submit" disabled={!canSubmit} aria-busy={pending || undefined}>
          {pending ? "Working…" : submitLabel}
        </Button>
      </div>
    </form>
  );
}
