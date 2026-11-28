import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

async function readSource(path: string): Promise<string> {
  return readFile(new URL(path, import.meta.url), "utf8");
}

test("estimate builder aside renders the decision rail from already-loaded data (DES-10)", async () => {
  const builder = await readSource("./builder.tsx");

  // One rail, inside the decision-support aside, fed by the existing
  // clarification query and the same readiness summary the Price stage
  // renders — no new fetch, no second summary pass.
  const aside = builder.slice(builder.indexOf('<aside'), builder.indexOf("</aside>"));
  assert.equal((aside.match(/<EstimateDecisionRail/g) ?? []).length, 1);
  assert.match(aside, /clarification=\{clarification\.data\}/);
  // The rail gets the query's loading/error/enabled state, not just its
  // data — `undefined` data alone cannot tell "still loading" from
  // "disabled" or "failed", and the rail must not claim a check is
  // running when it isn't.
  assert.match(aside, /clarificationQuery=\{\{/);
  assert.match(aside, /isPending: clarification\.isPending/);
  assert.match(aside, /isError: clarification\.isError/);
  assert.match(aside, /enabled: Boolean\(persistedScope\.trim\(\)\)/);
  assert.match(aside, /summary=\{priceReadinessSummary\}/);
  assert.match(aside, /activeStage=\{activeStage\}/);
  assert.match(aside, /isDraft=\{isDraft\}/);
  assert.match(aside, /disabled=\{scopeSavePending \|\| clarificationBusy\}/);
  assert.match(aside, /onReviewFootings=\{reviewFootingsFromRail\}/);
  assert.match(aside, /onGoToStage=\{\(stage\) => void goToStage\(stage\)\}/);
  assert.equal((builder.match(/summarizePriceReadiness\(estimate\.lineItems\)/g) ?? []).length, 1);

  // The footing action navigates to Scope (saving a dirty scope first,
  // like the stage nav) or focuses the scope-check action when already
  // on Scope.
  assert.match(builder, /const reviewFootingsFromRail = \(\) => \{/);
  assert.match(builder, /if \(activeStage !== "scope"\) \{\s*void goToStage\("scope"\);/);
  assert.match(builder, /scopeCheckTrigger\.current\?\.focus\(\)/);
});

test("decision rail is desktop-only and states Figma copy without inventing verification", async () => {
  const rail = await readSource("../../../../../../components/estimate/estimate-decision-rail.tsx");
  const lib = await readSource("../../../../../../lib/estimate-decision-rail.ts");

  // Figma mobile frames carry no rail: the section stays hidden below lg
  // even on the Scope stage, where the aside itself is visible on mobile.
  assert.match(rail, /<section aria-label="Estimate decisions" className="hidden space-y-4 border-t border-border pt-5 lg:block">/);
  // Nothing renders when there is no footing question, no saved lines,
  // and the estimate is finalized — an empty rail is not a decision.
  assert.match(rail, /if \(!footing && !pricing && !isDraft\) return null;/);
  // The draft item is a draft-only statement: a finalized estimate must
  // never read as a draft.
  assert.match(rail, /\{isDraft \? \(/);
  assert.match(rail, /Changes remain a draft until you approve them\./);
  // Figma rail copy (frames 378:440 / 383:302 / 378:441 / 378:442 / 378:443).
  assert.match(rail, /Athena \/ Embedded in your estimate/);
  assert.match(rail, /\{state\.subcopy\}/);
  // The two rail subcopies live in the derivation, keyed to whether the
  // footing question still needs an answer — not to the stage alone.
  assert.match(lib, /One answer\. Then editable items\./);
  assert.match(lib, /Scope understood\. Items stay editable\./);
  assert.match(rail, /Existing footing suitability is unknown\. Replacement is unconfirmed — review before pricing it\./);
  assert.match(rail, /Footing replacement is unconfirmed until a site check — review before pricing it\./);
  // The rail never claims an exclusion: saving an answer persists it,
  // it neither removes line items nor records an exclusion, so the copy
  // stays in the same uncertainty wording the Scope stage uses.
  assert.doesNotMatch(rail, /not included in the estimate|remains excluded/);
  assert.match(rail, /Pricing source ≠ verified price/);
  assert.match(rail, /Source, region and freshness stay visible\. Athena never marks a price verified without evidence\./);
  // The pricing action renders only when the derivation supplies one —
  // the Price stage has none, so there is no dead button there.
  assert.match(rail, /\{pricingAction \? \(/);
  // The footing action renders only on a draft: the builder's
  // scope-check trigger exists only while `isDraft`, so a finalized
  // estimate must never show a "Reopen clarification" button whose
  // click cannot reopen anything.
  assert.match(rail, /\{footing\.status !== "checking" && isDraft \? \(/);
  // A disabled or failed clarification query omits the footing item
  // instead of rendering "Checking scope…" forever: the derivation
  // consults the query's enabled/pending/error state, not just whether
  // the data is undefined.
  assert.match(lib, /clarificationQuery: DecisionRailClarificationQuery/);
  assert.match(lib, /clarificationQuery\.enabled && clarificationQuery\.isPending && !clarificationQuery\.isError/);
  // No verified-price claim anywhere: "current" supplier prices are
  // never upgraded into a verification.
  assert.doesNotMatch(rail, /is verified|Verified/);
});

test("decision rail footing states mirror the shipped clarification summary", async () => {
  const rail = await readSource("../../../../../../components/estimate/estimate-decision-rail.tsx");
  const summary = await readSource("../../../../../../components/estimate-assist/estimate-scope-clarification.tsx");

  // Same status words the Scope stage already uses, so the rail and the
  // stage never disagree about the same persisted answer.
  assert.match(rail, /Review required/);
  assert.match(rail, /Assumption kept/);
  assert.match(rail, /Reopen clarification/);
  assert.match(rail, /Review footing assumption/);
  assert.match(summary, /Site-check assumption kept\./);
  assert.match(summary, /No answer yet\./);
});
