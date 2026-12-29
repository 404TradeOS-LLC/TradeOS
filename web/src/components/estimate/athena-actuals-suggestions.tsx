"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { ClientApiError, clientFetch } from "@/lib/clientApi";
import {
  ACTUALS_LEARNING_PATH,
  ACTUALS_SUGGESTION_LABEL,
  parseActualsSuggestions,
  type ActualsSuggestions,
} from "@/lib/athena-actuals-learning";

/**
 * Ask-first suggestion surfacing (Q4) for the estimate builder.
 * Read-only fetch; the server stays silent while dark, opted out, or
 * cold-start (<3 confirmed jobs), and parseActualsSuggestions refuses
 * anything without the exact label / requiresAccept / silentApply:
 * false. Nothing here applies a value on render — the markup habit
 * applies only when the author taps it, through the builder's
 * existing pricing-mode mutation. Variance heads-ups are information
 * with basis, never an auto-added allowance.
 */
function useActualsSuggestions(currentMarkupPct: number) {
  return useQuery({
    queryKey: ["settings", "athena-learning", "suggestions", currentMarkupPct],
    queryFn: async (): Promise<ActualsSuggestions | null> => {
      try {
        return parseActualsSuggestions(
          await clientFetch<unknown>(
            `${ACTUALS_LEARNING_PATH}/suggestions?currentMarkupPct=${currentMarkupPct}`,
          ),
        );
      } catch (error) {
        // Non-manager 403 is a confirmed no-surface answer.
        if (error instanceof ClientApiError && error.status === 403) return null;
        throw error;
      }
    },
    staleTime: 60_000,
    retry: false,
  });
}

function formatPct(pct: number): string {
  return `${Number.isInteger(pct) ? pct : pct.toFixed(1)}%`;
}

/** Third markup option beside 0% / org default (or pricing policy). */
export function AthenaActualsMarkupOption({
  currentMarkupPct,
  applying,
  onApply,
}: {
  currentMarkupPct: number;
  applying: boolean;
  onApply: (markupPct: number) => void;
}) {
  const { data } = useActualsSuggestions(currentMarkupPct);
  const markup = data?.markup;
  if (!markup) return null;
  return (
    <span className="flex flex-wrap items-center gap-2">
      <Button
        type="button"
        variant="outline"
        className="min-h-11"
        disabled={applying}
        onClick={() => onApply(markup.suggestedPct)}
      >
        {applying ? "Applying…" : `Apply your ${formatPct(markup.suggestedPct)} habit`}
      </Button>
      <span className="text-xs text-muted-foreground">
        {ACTUALS_SUGGESTION_LABEL} · {markup.basis}
      </span>
    </span>
  );
}

/** Variance / forgotten-category heads-ups, dismissible per session. */
export function AthenaActualsVarianceHeadsUps({
  currentMarkupPct,
}: {
  currentMarkupPct: number;
}) {
  const { data } = useActualsSuggestions(currentMarkupPct);
  const [dismissed, setDismissed] = useState(false);
  const headsUps = data?.varianceHeadsUps ?? [];
  if (dismissed || headsUps.length === 0) return null;
  return (
    <div
      className="flex flex-wrap items-center gap-3 rounded-lg border border-border/70 bg-muted/20 p-3 text-sm"
      role="status"
      aria-label="Athena history heads-up"
    >
      <div className="min-w-0 flex-1">
        <p className="font-medium">{ACTUALS_SUGGESTION_LABEL}</p>
        <ul className="mt-1 list-disc pl-5 text-muted-foreground">
          {headsUps.map((headsUp) => (
            <li key={`${headsUp.costType}-${headsUp.kind}`}>{headsUp.basis}.</li>
          ))}
        </ul>
        <p className="mt-1 text-muted-foreground">
          Nothing is added for you — adjust the estimate yourself if this history applies.
        </p>
      </div>
      <Button
        type="button"
        variant="ghost"
        className="min-h-11"
        onClick={() => setDismissed(true)}
        aria-label="Dismiss Athena history heads-up"
      >
        Dismiss
      </Button>
    </div>
  );
}
