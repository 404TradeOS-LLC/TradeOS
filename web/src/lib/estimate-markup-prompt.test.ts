import assert from "node:assert/strict";
import test from "node:test";
import {
  markupPromptState,
  parseOrgDefaultMarkupPct,
  serverPricingState,
  syncPricingEditorState,
} from "./estimate-markup-prompt.ts";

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

test("pricing editor adopts markup applied outside it (prompt one-tap)", () => {
  const lastServer = serverPricingState(0, null);
  const synced = syncPricingEditorState(
    { mode: "markup", value: "0" },
    lastServer,
    serverPricingState(18, null),
  );
  assert.deepEqual(synced.editor, { mode: "markup", value: "18" });
  assert.deepEqual(synced.lastServer, { mode: "markup", value: "18" });
});

test("pricing editor keeps unsaved edits when the server state changes", () => {
  const synced = syncPricingEditorState(
    { mode: "markup", value: "25" },
    serverPricingState(0, null),
    serverPricingState(18, null),
  );
  assert.deepEqual(synced.editor, { mode: "markup", value: "25" });
  assert.deepEqual(synced.lastServer, { mode: "markup", value: "18" });
});

test("pricing editor sync is a no-op when the server state is unchanged", () => {
  const editor = { mode: "markup", value: "25" } as const;
  const lastServer = serverPricingState(0, null);
  const synced = syncPricingEditorState(editor, lastServer, serverPricingState(0, null));
  assert.equal(synced.editor, editor);
  assert.equal(synced.lastServer, lastServer);
});

test("pricing editor adopts prompt markup after saving 0.0 (numeric compare)", () => {
  const synced = syncPricingEditorState(
    { mode: "markup", value: "0.0" },
    serverPricingState(0, null),
    serverPricingState(18, null),
  );
  assert.deepEqual(synced.editor, { mode: "markup", value: "18" });
});

test("pricing editor keeps empty or invalid input as unsaved divergence", () => {
  for (const value of ["", "abc"]) {
    const synced = syncPricingEditorState(
      { mode: "markup", value },
      serverPricingState(0, null),
      serverPricingState(18, null),
    );
    assert.equal(synced.editor.value, value);
  }
});

test("serverPricingState prefers target margin when set", () => {
  assert.deepEqual(serverPricingState(0, 25), { mode: "targetMargin", value: "25" });
  assert.deepEqual(serverPricingState(null, null), { mode: "markup", value: "0" });
});
