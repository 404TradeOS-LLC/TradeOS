import type { EstimateScopeClarification } from "./estimate-scope-clarification";
import type { PriceReadinessSummary } from "./estimate-price-readiness";

/**
 * Decision rail for the estimate builder aside (DES-10, Figma frames
 * 378:440 / 383:302 / 378:441 / 378:442 / 378:443).
 *
 * Pure derivation over data the builder already loads: the persisted
 * scope clarification (DES-10-F1) and the price-readiness summary
 * (DES-10-F3). Nothing here fetches, invents a price, or gates
 * finalization — the rail is display plus navigation to the stage where
 * the decision is made.
 *
 * The rail is desktop-only in Figma (the mobile frames carry no rail),
 * so the component renders `hidden lg:block`.
 */

/** Estimate stages, mirroring the builder's `EstimateStage` union. */
export type DecisionRailStage = "scope" | "items" | "price" | "review";

export type DecisionRailFooting =
  | { status: "checking" }
  | { status: "unanswered" }
  | {
      status: "answered";
      answerKind: "details" | "site_check_assumption";
      /** Free-text detail, only when the answer kind is `details`. */
      detail: string | null;
    };

export interface DecisionRailPricingAction {
  label: string;
  targetStage: "items" | "price";
}

export interface DecisionRailState {
  /** Null when the scope raises no footing question (e.g. a non-deck estimate). */
  footing: DecisionRailFooting | null;
  /** Null when the estimate has no saved lines yet. */
  pricing: {
    /** Omission-check line, reusing the Price stage's shipped wording. */
    detail: string;
    /** Null on the Price stage: the readiness signals are already in the main column. */
    action: DecisionRailPricingAction | null;
  } | null;
  subcopy: string;
}

export function decisionRailState({
  clarification,
  summary,
  activeStage,
}: {
  /** `undefined` while the clarification query is still loading. */
  clarification: EstimateScopeClarification | null | undefined;
  summary: PriceReadinessSummary;
  activeStage: DecisionRailStage;
}): DecisionRailState {
  const footing: DecisionRailFooting | null =
    clarification === null
      ? null
      : clarification === undefined
        ? { status: "checking" }
        : clarification.answer === null
          ? { status: "unanswered" }
          : {
              status: "answered",
              answerKind: clarification.answer.kind,
              detail: clarification.answer.kind === "details" ? clarification.answer.detail : null,
            };

  const attention = summary.missing + summary.toReview;
  const pricing: DecisionRailState["pricing"] =
    summary.total === 0
      ? null
      : {
          detail:
            summary.unchecked > 0
              ? `Omission check incomplete · ${summary.unchecked} ${summary.unchecked === 1 ? "price" : "prices"} could not be checked${attention > 0 ? ` · ${summary.missing} missing · ${summary.toReview} to review` : ""}.`
              : attention > 0
                ? `Omission check: ${summary.missing} missing · ${summary.toReview} to review.`
                : "Omission check complete · no missing or stale prices.",
          action:
            activeStage === "scope"
              ? { label: "Open estimate items", targetStage: "items" }
              : activeStage === "items"
                ? { label: "Review pricing gap", targetStage: "price" }
                : activeStage === "review"
                  ? { label: "Resolve pricing", targetStage: "price" }
                  : null,
        };

  return {
    footing,
    pricing,
    // Figma's two rail subcopies, keyed to whether the footing question
    // still needs an answer — not to the stage alone, so an unanswered
    // question on Items never reads as "Scope understood".
    subcopy:
      footing !== null && footing.status !== "answered"
        ? "One answer. Then editable items."
        : "Scope understood. Items stay editable.",
  };
}
