import assert from "node:assert/strict";
import test from "node:test";
import { decisionRailState } from "./estimate-decision-rail.ts";
import { summarizePriceReadiness, type PriceReadinessLine } from "./estimate-price-readiness.ts";
import type { EstimateScopeClarification } from "./estimate-scope-clarification.ts";

const line = (partial: Partial<PriceReadinessLine>): PriceReadinessLine => ({
  priceReadiness: "current",
  costType: "material",
  description: "Line",
  unitOfMeasure: "EA",
  lineCost: 100,
  ...partial,
});

const clarification = (partial: Partial<EstimateScopeClarification>): EstimateScopeClarification => ({
  questionKey: "existing-deck-footing-site-check.v1",
  question: "Have the footings been checked?",
  revision: 0,
  answer: null,
  ...partial,
});

const query = (partial: Partial<{ isPending: boolean; isError: boolean; enabled: boolean }> = {}) => ({
  isPending: false,
  isError: false,
  enabled: true,
  ...partial,
});

const emptySummary = summarizePriceReadiness([]);

test("footing item is omitted when the scope raises no footing question", () => {
  const state = decisionRailState({ clarification: null, clarificationQuery: query(), summary: emptySummary, activeStage: "scope" });
  assert.equal(state.footing, null);
  assert.equal(state.pricing, null);
  assert.equal(state.subcopy, "Scope understood. Items stay editable.");
});

test("footing item reports checking while the clarification query loads", () => {
  const state = decisionRailState({
    clarification: undefined,
    clarificationQuery: query({ isPending: true }),
    summary: emptySummary,
    activeStage: "items",
  });
  assert.deepEqual(state.footing, { status: "checking" });
  assert.equal(state.subcopy, "One answer. Then editable items.");
});

test("footing item is omitted when the clarification query is disabled or failed", () => {
  // Disabled: empty saved scope, so no check can run — a disabled query
  // still reports isPending, so this must not read as "checking".
  const disabled = decisionRailState({
    clarification: undefined,
    clarificationQuery: query({ isPending: true, enabled: false }),
    summary: emptySummary,
    activeStage: "items",
  });
  assert.equal(disabled.footing, null);
  assert.equal(disabled.subcopy, "Scope understood. Items stay editable.");

  // Failed: retry is off, so nothing is running and nothing will
  // recover on its own — the builder's main column owns the retry.
  const failed = decisionRailState({
    clarification: undefined,
    clarificationQuery: query({ isError: true }),
    summary: emptySummary,
    activeStage: "items",
  });
  assert.equal(failed.footing, null);
  assert.equal(failed.subcopy, "Scope understood. Items stay editable.");
});

test("footing item distinguishes unanswered from both answered kinds", () => {
  const unanswered = decisionRailState({
    clarification: clarification({ answer: null }),
    clarificationQuery: query(),
    summary: emptySummary,
    activeStage: "scope",
  });
  assert.deepEqual(unanswered.footing, { status: "unanswered" });
  assert.equal(unanswered.subcopy, "One answer. Then editable items.");

  const assumed = decisionRailState({
    clarification: clarification({ answer: { kind: "site_check_assumption" } }),
    clarificationQuery: query(),
    summary: emptySummary,
    activeStage: "scope",
  });
  assert.deepEqual(assumed.footing, { status: "answered", answerKind: "site_check_assumption", detail: null });
  assert.equal(assumed.subcopy, "Scope understood. Items stay editable.");

  const detailed = decisionRailState({
    clarification: clarification({ answer: { kind: "details", detail: "24 in × 12 in, sound concrete." } }),
    clarificationQuery: query(),
    summary: emptySummary,
    activeStage: "scope",
  });
  assert.deepEqual(detailed.footing, {
    status: "answered",
    answerKind: "details",
    detail: "24 in × 12 in, sound concrete.",
  });
});

test("pricing item is omitted with no saved lines and reuses the Price stage omission wording", () => {
  const empty = decisionRailState({ clarification: null, clarificationQuery: query(), summary: emptySummary, activeStage: "scope" });
  assert.equal(empty.pricing, null);

  const clean = decisionRailState({
    clarification: null,
    clarificationQuery: query(),
    summary: summarizePriceReadiness([line({ priceReadiness: "current" })]),
    activeStage: "scope",
  });
  assert.equal(clean.pricing?.detail, "Omission check complete · no missing or stale prices.");

  const attention = decisionRailState({
    clarification: null,
    clarificationQuery: query(),
    summary: summarizePriceReadiness([
      line({ priceReadiness: "missing", description: "Sink" }),
      line({ priceReadiness: "warn", description: "Pipe" }),
    ]),
    activeStage: "scope",
  });
  assert.equal(attention.pricing?.detail, "Omission check: 1 missing · 1 to review.");

  const unchecked = decisionRailState({
    clarification: null,
    clarificationQuery: query(),
    summary: summarizePriceReadiness([line({ priceReadiness: undefined, description: "Failed lookup" })]),
    activeStage: "scope",
  });
  assert.equal(
    unchecked.pricing?.detail,
    "Omission check incomplete · 1 price could not be checked.",
  );
});

test("pricing action is stage-aware and absent on the Price stage", () => {
  const summary = summarizePriceReadiness([line({ priceReadiness: "missing" })]);
  const scope = decisionRailState({ clarification: null, clarificationQuery: query(), summary, activeStage: "scope" });
  assert.deepEqual(scope.pricing?.action, { label: "Open estimate items", targetStage: "items" });
  const items = decisionRailState({ clarification: null, clarificationQuery: query(), summary, activeStage: "items" });
  assert.deepEqual(items.pricing?.action, { label: "Review pricing gap", targetStage: "price" });
  const review = decisionRailState({ clarification: null, clarificationQuery: query(), summary, activeStage: "review" });
  assert.deepEqual(review.pricing?.action, { label: "Resolve pricing", targetStage: "price" });
  // Already on Price: the readiness signals are in the main column, so
  // there is no invented label and no dead button.
  const price = decisionRailState({ clarification: null, clarificationQuery: query(), summary, activeStage: "price" });
  assert.equal(price.pricing?.action, null);
});
