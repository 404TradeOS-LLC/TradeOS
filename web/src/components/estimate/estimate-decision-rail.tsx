"use client";

import { Button } from "@/components/ui/button";
import type { EstimateScopeClarification } from "@/lib/estimate-scope-clarification";
import type { PriceReadinessSummary } from "@/lib/estimate-price-readiness";
import { decisionRailState, type DecisionRailClarificationQuery, type DecisionRailStage } from "@/lib/estimate-decision-rail";

/**
 * Decision rail in the estimate builder aside (DES-10, Figma frames
 * 378:440 / 383:302 / 378:441 / 378:442 / 378:443).
 *
 * Three items, all derived from data the builder already loads:
 * footings (the persisted DES-10-F1 scope clarification), pricing source
 * (the DES-10-F3 price-readiness summary), and draft status. Display
 * plus navigation only — nothing here reprices a line or gates
 * finalization, and the footing item is omitted entirely when the scope
 * raises no footing question.
 *
 * Desktop-only: the Figma mobile frames carry no rail, so the section is
 * `hidden lg:block` even on the Scope stage, where the aside itself is
 * visible on mobile.
 */
export function EstimateDecisionRail({
  clarification,
  clarificationQuery,
  summary,
  activeStage,
  isDraft,
  disabled,
  onReviewFootings,
  onGoToStage,
}: {
  clarification: EstimateScopeClarification | null | undefined;
  /** Loading / error / enabled state of the builder's clarification query. */
  clarificationQuery: DecisionRailClarificationQuery;
  summary: PriceReadinessSummary;
  activeStage: DecisionRailStage;
  isDraft: boolean;
  disabled: boolean;
  onReviewFootings: () => void;
  onGoToStage: (stage: DecisionRailStage) => void;
}) {
  const state = decisionRailState({ clarification, clarificationQuery, summary, activeStage });
  const { footing, pricing } = state;
  const pricingAction = pricing?.action ?? null;
  if (!footing && !pricing && !isDraft) return null;
  return (
    <section aria-label="Estimate decisions" className="hidden space-y-4 border-t border-border pt-5 lg:block">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent-foreground">Athena / Embedded in your estimate</p>
        <p className="mt-1 text-sm text-muted-foreground">{state.subcopy}</p>
      </div>
      <ul className="space-y-4">
        {footing ? (
          <li className="space-y-1">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Footings</p>
            <p className="text-sm font-medium">
              {footing.status === "checking"
                ? "Checking scope…"
                : footing.status === "unanswered"
                  ? "Review required"
                  : footing.answerKind === "details"
                    ? "Detail recorded"
                    : "Assumption kept"}
            </p>
            {footing.status === "answered" && footing.answerKind === "details" && footing.detail ? (
              <p className="whitespace-pre-wrap break-words text-sm text-muted-foreground">{footing.detail}</p>
            ) : (
              <p className="text-sm text-muted-foreground">
                {footing.status === "checking"
                  ? "Checking the saved scope for a footing question."
                  : footing.status === "unanswered"
                    ? "Existing footing suitability is unknown. Replacement is unconfirmed — review before pricing it."
                    : "Footing replacement is unconfirmed until a site check — review before pricing it."}
              </p>
            )}
            {footing.status !== "checking" && isDraft ? (
              <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={onReviewFootings}>
                {footing.status === "answered" ? "Reopen clarification" : "Review footing assumption"}
              </Button>
            ) : null}
          </li>
        ) : null}
        {pricing ? (
          <li className="space-y-1">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Pricing source</p>
            <p className="text-sm font-medium">Pricing source ≠ verified price</p>
            <p className="text-sm text-muted-foreground">Source, region and freshness stay visible. Athena never marks a price verified without evidence.</p>
            <p className="text-sm text-muted-foreground">{pricing.detail}</p>
            {pricingAction ? (
              <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => onGoToStage(pricingAction.targetStage)}>
                {pricingAction.label}
              </Button>
            ) : null}
          </li>
        ) : null}
        {isDraft ? (
          <li className="space-y-1">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Draft</p>
            <p className="text-sm text-muted-foreground">Changes remain a draft until you approve them.</p>
          </li>
        ) : null}
      </ul>
    </section>
  );
}
