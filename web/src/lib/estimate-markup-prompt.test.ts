import assert from "node:assert/strict";
import test from "node:test";
import {
  createEstimatePricingFreshness,
  markupPromptState,
  parseOrgDefaultMarkupPct,
  reconcileEstimatePricingResponse,
  serverPricingState,
  syncPercentEditorState,
  syncPricingEditorState,
  validPricingPolicySuggestion,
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

const policySuggestion = {
  mode: "markup",
  markupPct: 22,
  targetMarginPct: null,
  overheadPct: 10,
  policyId: "policy-3",
  policyVersion: 3,
} as const;

test("active pricing policy is offered in place of the legacy org default", () => {
  const state = markupPromptState({
    status: "draft",
    profitPct: 0,
    targetMarginPct: null,
    orgDefaultMarkupPercent: "18",
    policySuggestion,
    dismissed: false,
  });
  assert.equal(state.show, true);
  assert.equal(state.suggestedMarkupPct, 22, "policy markup wins over legacy 18");
  assert.deepEqual(state.policySuggestion, policySuggestion);
});

test("policy at 0% markup with overhead is still offered (not treated as unset)", () => {
  const zeroMarkupPolicy = { ...policySuggestion, markupPct: 0 };
  const state = markupPromptState({
    status: "draft",
    profitPct: 0,
    targetMarginPct: null,
    orgDefaultMarkupPercent: "18",
    policySuggestion: zeroMarkupPolicy,
    dismissed: false,
  });
  assert.equal(state.show, true);
  assert.equal(state.suggestedMarkupPct, 0);
  assert.deepEqual(state.policySuggestion, zeroMarkupPolicy);
});

test("target-margin policy is offered with no markup one-tap value", () => {
  const marginPolicy = {
    mode: "targetMargin",
    markupPct: null,
    targetMarginPct: 30,
    overheadPct: 5,
    policyId: "policy-4",
    policyVersion: 4,
  } as const;
  const state = markupPromptState({
    status: "draft",
    profitPct: 0,
    targetMarginPct: null,
    orgDefaultMarkupPercent: "18",
    policySuggestion: marginPolicy,
    dismissed: false,
  });
  assert.equal(state.show, true);
  assert.equal(state.suggestedMarkupPct, null, "legacy 18 is not offered alongside the policy");
  assert.deepEqual(state.policySuggestion, marginPolicy);
});

test("no policy suggestion leaves legacy behavior unchanged", () => {
  for (const absent of [undefined, null]) {
    const state = markupPromptState({
      status: "draft",
      profitPct: 0,
      targetMarginPct: null,
      orgDefaultMarkupPercent: "18",
      policySuggestion: absent,
      dismissed: false,
    });
    assert.equal(state.show, true);
    assert.equal(state.suggestedMarkupPct, 18);
    assert.equal(state.policySuggestion, null);
  }
});

test("invalid policy suggestion falls back to the legacy default, never clamped", () => {
  const invalid = [
    { ...policySuggestion, policyId: null },
    { ...policySuggestion, markupPct: null },
    { ...policySuggestion, markupPct: -5 },
    { ...policySuggestion, markupPct: Number.NaN },
    { ...policySuggestion, overheadPct: -1 },
    { ...policySuggestion, mode: "targetMargin", markupPct: null, targetMarginPct: 100 },
    { ...policySuggestion, mode: "targetMargin", markupPct: null, targetMarginPct: null },
  ] as const;
  for (const suggestion of invalid) {
    assert.equal(validPricingPolicySuggestion(suggestion), null);
    const state = markupPromptState({
      status: "draft",
      profitPct: 0,
      targetMarginPct: null,
      orgDefaultMarkupPercent: "18",
      policySuggestion: suggestion,
      dismissed: false,
    });
    assert.equal(state.policySuggestion, null);
    assert.equal(state.suggestedMarkupPct, 18, "legacy default offered instead");
  }
});

test("policy prompt still respects draft/zero/dismissed gating", () => {
  const base = {
    profitPct: 0,
    targetMarginPct: null,
    orgDefaultMarkupPercent: "18",
    policySuggestion,
    dismissed: false,
  };
  assert.equal(markupPromptState({ ...base, status: "ready" }).show, false);
  assert.equal(markupPromptState({ ...base, status: "draft", profitPct: 22 }).show, false);
  assert.equal(markupPromptState({ ...base, status: "draft", targetMarginPct: 30 }).show, false);
  assert.equal(markupPromptState({ ...base, status: "draft", dismissed: true }).show, false);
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

test("applied pricing response replaces the cached total without a reload", () => {
  // The builder renders totals from the cached estimate detail. Before
  // this reconciliation the PricingPanel Apply discarded its confirmed
  // response, so a slow/stale/failed refresh GET left the pre-apply
  // total on screen until a reload.
  const lineItems = [{ id: "line-1", description: "Framing", lineCost: 1000 }];
  const cached = {
    id: "estimate-1",
    profitPct: 0,
    targetMarginPct: null,
    overheadPct: 0,
    taxPct: 0,
    taxAmount: 0,
    preTaxTotalPrice: 1000,
    totalPrice: 1000,
    exclusionsReviewedAt: "2026-12-14T12:00:00.000Z",
    priceSourcesReviewedAt: null,
    lineItems,
  };
  const applied = reconcileEstimatePricingResponse(cached, {
    id: "estimate-1",
    profitPct: 18,
    targetMarginPct: null,
    overheadPct: 0,
    taxPct: 0,
    taxAmount: 0,
    preTaxTotalPrice: 1180,
    totalPrice: 1180,
    // The write response was read before the checklist tick the cache
    // already shows; it must not uncheck the box.
    exclusionsReviewedAt: null,
    priceSourcesReviewedAt: null,
  });
  assert.ok(applied);
  assert.equal(applied.profitPct, 18);
  assert.equal(applied.totalPrice, 1180, "applied price is visible from cache immediately");
  assert.equal(applied.lineItems, lineItems, "pricing response carries no lines; cached lines survive");
  assert.equal(applied.exclusionsReviewedAt, "2026-12-14T12:00:00.000Z");
  assert.equal(cached.totalPrice, 1000, "cached record is not mutated in place");
});

test("pricing reconciliation adopts confirmed checklist timestamps and tolerates an empty cache", () => {
  const cached = {
    totalPrice: 1000,
    exclusionsReviewedAt: null,
    priceSourcesReviewedAt: null,
    lineItems: [],
  };
  const applied = reconcileEstimatePricingResponse(cached, {
    totalPrice: 1070,
    exclusionsReviewedAt: "2026-12-14T12:05:00.000Z",
    priceSourcesReviewedAt: "2026-12-14T12:06:00.000Z",
  });
  assert.equal(applied?.totalPrice, 1070);
  assert.equal(applied?.exclusionsReviewedAt, "2026-12-14T12:05:00.000Z");
  assert.equal(applied?.priceSourcesReviewedAt, "2026-12-14T12:06:00.000Z");
  assert.equal(reconcileEstimatePricingResponse(undefined, { totalPrice: 1070 }), undefined);
});

test("checklist clear during an in-flight pricing write survives its response", () => {
  // Both attestations were checked when Apply started; while the
  // pricing write was in flight the user cleared exclusions (its
  // write stamp advanced, cache now null). The delayed response
  // still carries the old timestamp and must not recheck the box.
  // Price sources had no intervening write, so its response value
  // is adopted as before.
  const freshness = createEstimatePricingFreshness();
  const guard = freshness.beginPricing({ exclusionsReviewedAt: 3, priceSourcesReviewedAt: 4 });
  const cached = {
    totalPrice: 1000,
    exclusionsReviewedAt: null,
    priceSourcesReviewedAt: "2026-12-14T12:00:00.000Z",
    lineItems: [],
  };
  assert.equal(freshness.shouldApplyPricingResponse(guard), true);
  const applied = reconcileEstimatePricingResponse(
    cached,
    {
      totalPrice: 1180,
      exclusionsReviewedAt: "2026-12-14T11:00:00.000Z",
      priceSourcesReviewedAt: "2026-12-14T12:00:00.000Z",
    },
    guard,
    { exclusionsReviewedAt: 5, priceSourcesReviewedAt: 4 },
  );
  assert.equal(applied?.totalPrice, 1180, "pricing total still reconciles");
  assert.equal(applied?.exclusionsReviewedAt, null, "newer clear is preserved");
  assert.equal(applied?.priceSourcesReviewedAt, "2026-12-14T12:00:00.000Z");
});

test("delayed earlier pricing response does not regress a newer confirmed total", () => {
  // Apply (18% markup, $1,180) starts first; the overhead/tax save
  // (10% overhead, $1,298) starts second and its response lands
  // first. The delayed Apply snapshot must be discarded, not spread
  // over the newer confirmed total.
  const freshness = createEstimatePricingFreshness();
  const applyGuard = freshness.beginPricing({});
  const settingsGuard = freshness.beginPricing({});
  let cached = {
    totalPrice: 1000,
    exclusionsReviewedAt: null,
    priceSourcesReviewedAt: null,
    lineItems: [],
  };
  assert.equal(freshness.shouldApplyPricingResponse(settingsGuard), true);
  cached = reconcileEstimatePricingResponse(cached, { totalPrice: 1298 }, settingsGuard, {}) ?? cached;
  assert.equal(cached.totalPrice, 1298);
  assert.equal(
    freshness.shouldApplyPricingResponse(applyGuard),
    false,
    "earlier-started response is stale once a newer snapshot confirmed",
  );
  assert.equal(cached.totalPrice, 1298, "newer total retained");
});

test("pricing response does not overwrite a newer confirmed detail GET", () => {
  // Same regression through the refresh path: the settings save's
  // detail GET confirms $1,298 before the delayed Apply response
  // arrives.
  const freshness = createEstimatePricingFreshness();
  const applyGuard = freshness.beginPricing({});
  const refreshGuard = freshness.beginRefresh({});
  assert.equal(freshness.shouldApplyRefresh(refreshGuard), true);
  assert.equal(freshness.shouldApplyPricingResponse(applyGuard), false);
});

test("in-order pricing responses and refreshes still apply; stale refresh is discarded", () => {
  const freshness = createEstimatePricingFreshness();
  const staleRefresh = freshness.beginRefresh({});
  const applyGuard = freshness.beginPricing({});
  // Earlier-started refresh landing after the pricing response
  // confirmed must not regress the applied total.
  assert.equal(freshness.shouldApplyPricingResponse(applyGuard), true);
  assert.equal(freshness.shouldApplyRefresh(staleRefresh), false);
  // The follow-up refresh started after Apply still applies, and a
  // pricing write started after it applies on top.
  const followUpRefresh = freshness.beginRefresh({});
  assert.equal(freshness.shouldApplyRefresh(followUpRefresh), true);
  const nextApply = freshness.beginPricing({});
  assert.equal(freshness.shouldApplyPricingResponse(nextApply), true);
  // A refresh superseded by a newer refresh start stays discarded
  // (the pre-existing GET ordering).
  const olderRefresh = freshness.beginRefresh({});
  const newerRefresh = freshness.beginRefresh({});
  assert.equal(freshness.shouldApplyRefresh(olderRefresh), false);
  assert.equal(freshness.shouldApplyRefresh(newerRefresh), true);
});

test("already-applied 0% policy is not re-offered", () => {
  const zeroMarkupPolicy = { ...policySuggestion, markupPct: 0 };
  const state = markupPromptState({
    status: "draft",
    profitPct: 0,
    targetMarginPct: null,
    orgDefaultMarkupPercent: "18",
    policySuggestion: zeroMarkupPolicy,
    appliedPricingPolicyId: "policy-3",
    dismissed: false,
  });
  assert.equal(state.show, false);
});

test("pending/failed policy read never offers the legacy default as confirmed absence", () => {
  for (const policyResolution of ["pending", "failed"] as const) {
    const state = markupPromptState({
      status: "draft",
      profitPct: 0,
      targetMarginPct: null,
      orgDefaultMarkupPercent: "18",
      policySuggestion: null,
      policyResolution,
      dismissed: false,
    });
    assert.equal(state.show, true, "manual pricing prompt stays available");
    assert.equal(state.suggestedMarkupPct, null, "legacy 18% is not offered unresolved");
    assert.equal(state.policySuggestion, null);
    assert.equal(state.policyUnavailable, policyResolution === "failed");
  }
  const resolved = markupPromptState({
    status: "draft",
    profitPct: 0,
    targetMarginPct: null,
    orgDefaultMarkupPercent: "18",
    policySuggestion: null,
    policyResolution: "resolved",
    dismissed: false,
  });
  assert.equal(resolved.suggestedMarkupPct, 18, "confirmed absence keeps the legacy fallback");
  assert.equal(resolved.policyUnavailable, false);
});

test("overhead editor syncs pristine state after policy apply, preserves unsaved edits", () => {
  // Draft at 0% overhead; policy apply confirms 5% server-side.
  assert.deepEqual(syncPercentEditorState("0", "0", "5"), { editor: "5", lastServer: "5" });
  // Numeric-equal text is pristine, not an unsaved edit.
  assert.deepEqual(syncPercentEditorState("0.0", "0", "5"), { editor: "5", lastServer: "5" });
  // Deliberate unsaved edit survives; lastServer still advances so a
  // later tax-only save sends the edited overhead, never stale 0.
  assert.deepEqual(syncPercentEditorState("7", "0", "5"), { editor: "7", lastServer: "5" });
  // No server change: untouched.
  assert.deepEqual(syncPercentEditorState("7", "5", "5"), { editor: "7", lastServer: "5" });
});

test("no markup prompt on a stated-total draft: the contractor rate is the price (Lane B)", () => {
  const stated = markupPromptState({
    status: "draft",
    profitPct: 0,
    targetMarginPct: null,
    orgDefaultMarkupPercent: "18",
    pricingBasis: "stated-total",
    dismissed: false,
  });
  assert.equal(stated.show, false);
  // Catalog and mixed drafts keep the prompt.
  for (const pricingBasis of ["catalog", "mixed", null, undefined]) {
    const state = markupPromptState({
      status: "draft",
      profitPct: 0,
      targetMarginPct: null,
      orgDefaultMarkupPercent: "18",
      pricingBasis,
      dismissed: false,
    });
    assert.equal(state.show, true, `pricingBasis=${String(pricingBasis)}`);
  }
});
