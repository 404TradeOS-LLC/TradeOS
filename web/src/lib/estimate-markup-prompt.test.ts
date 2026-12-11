import assert from "node:assert/strict";
import test from "node:test";
import { markupPromptState, parseOrgDefaultMarkupPct } from "./estimate-markup-prompt.ts";

test("new draft at 0% markup prompts, offering the org default one-tap", () => {
  const state = markupPromptState({
    status: "draft",
    profitPct: 0,
    targetMarginPct: null,
    orgDefaultMarkupPercent: "18",
    dismissed: false,
  });
  assert.equal(state.show, true);
  assert.equal(state.suggestedMarkupPct, 18);
});

test("dismissing the prompt leaves markup at 0% and hides the prompt", () => {
  const state = markupPromptState({
    status: "draft",
    profitPct: 0,
    targetMarginPct: null,
    orgDefaultMarkupPercent: "18",
    dismissed: true,
  });
  assert.equal(state.show, false);
});

test("no prompt once markup is set (existing estimates unchanged)", () => {
  const state = markupPromptState({
    status: "draft",
    profitPct: 18,
    targetMarginPct: null,
    orgDefaultMarkupPercent: "18",
    dismissed: false,
  });
  assert.equal(state.show, false);
});

test("no prompt when a target margin is set instead of markup", () => {
  const state = markupPromptState({
    status: "draft",
    profitPct: 0,
    targetMarginPct: 25,
    orgDefaultMarkupPercent: "18",
    dismissed: false,
  });
  assert.equal(state.show, false);
});

test("no prompt on finalized estimates", () => {
  const state = markupPromptState({
    status: "ready",
    profitPct: 0,
    targetMarginPct: null,
    orgDefaultMarkupPercent: "18",
    dismissed: false,
  });
  assert.equal(state.show, false);
});

test("prompt still shows with no org default, without a one-tap value", () => {
  for (const orgDefaultMarkupPercent of ["", null, undefined, "0", "-5", "abc"]) {
    const state = markupPromptState({
      status: "draft",
      profitPct: 0,
      targetMarginPct: null,
      orgDefaultMarkupPercent,
      dismissed: false,
    });
    assert.equal(state.show, true);
    assert.equal(state.suggestedMarkupPct, null);
  }
});

test("parseOrgDefaultMarkupPct accepts numeric and decimal values", () => {
  assert.equal(parseOrgDefaultMarkupPct(15), 15);
  assert.equal(parseOrgDefaultMarkupPct("12.5"), 12.5);
  assert.equal(parseOrgDefaultMarkupPct(" 20 "), 20);
});
