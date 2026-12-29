import test from "node:test";
import assert from "node:assert/strict";
import {
  CATALOG_STALE_PRICE_LABEL,
  catalogPriceAge,
  formatPriceDelta,
  freshnessInDays,
  freshnessLabel,
  getResearchReviewCapabilities,
  isOpenForReview,
  isPromotable,
  matchStatusLabel,
  provenanceExplanation,
  provenanceLabel,
  reviewStatusBadgeToken,
  reviewStatusLabel,
  selectResearchCandidate,
} from "./research-review-model.ts";

test("read-only Costbook roles get no review or promote controls", () => {
  assert.deepEqual(getResearchReviewCapabilities(false, false), {
    canIngest: false,
    canReview: false,
    canPromote: false,
    showActions: false,
  });
});

test("costbook.write alone may submit a candidate but never decide on one", () => {
  assert.deepEqual(getResearchReviewCapabilities(true, false), {
    canIngest: true,
    canReview: false,
    canPromote: false,
    showActions: false,
  });
});

test("costbook.manage may review and promote", () => {
  assert.deepEqual(getResearchReviewCapabilities(true, true), {
    canIngest: true,
    canReview: true,
    canPromote: true,
    showActions: true,
  });
});

test("only undecided candidates are open for review", () => {
  assert.equal(isOpenForReview({ reviewStatus: "candidate" }), true);
  assert.equal(isOpenForReview({ reviewStatus: "needs-review" }), true);
  assert.equal(isOpenForReview({ reviewStatus: "approved" }), false);
  assert.equal(isOpenForReview({ reviewStatus: "rejected" }), false);
});

test("only an approved, not-yet-promoted candidate is promotable", () => {
  assert.equal(isPromotable({ reviewStatus: "approved", promotedCostItemId: null }), true);
  assert.equal(isPromotable({ reviewStatus: "approved", promotedCostItemId: "cost-item-1" }), false);
  assert.equal(isPromotable({ reviewStatus: "candidate", promotedCostItemId: null }), false);
  assert.equal(isPromotable({ reviewStatus: "rejected", promotedCostItemId: null }), false);
});

test("a rejected candidate is never promotable, which keeps rejection durable in the UI", () => {
  assert.equal(isPromotable({ reviewStatus: "rejected", promotedCostItemId: null }), false);
  assert.equal(isOpenForReview({ reviewStatus: "rejected" }), false);
});

test("provenance labels never claim a price is verified or current", () => {
  for (const status of ["documented", "unverified-legacy", "placeholder"] as const) {
    const label = provenanceLabel(status);
    const explanation = provenanceExplanation(status);
    assert.doesNotMatch(label, /\bverified\b/i, `${status} label must not read as verified`);
    assert.doesNotMatch(explanation, /current market pricing\b(?!\.)/i);
  }
  assert.match(provenanceLabel("unverified-legacy"), /Unverified/);
  assert.match(provenanceExplanation("documented"), /Not a claim of current local market pricing/);
  assert.match(provenanceExplanation("placeholder"), /stand-in/);
});

test("review statuses map onto contractor-legible labels", () => {
  assert.equal(reviewStatusLabel("candidate"), "New");
  assert.equal(reviewStatusLabel("needs-review"), "Needs review");
  assert.equal(reviewStatusLabel("approved"), "Approved");
  assert.equal(reviewStatusLabel("rejected"), "Rejected");
});

test("review statuses map onto known StatusBadge tones", () => {
  assert.equal(reviewStatusBadgeToken("approved"), "approved");
  assert.equal(reviewStatusBadgeToken("rejected"), "rejected");
  assert.equal(reviewStatusBadgeToken("needs-review"), "needs_attention");
  assert.equal(reviewStatusBadgeToken("candidate"), "pending");
});

test("match statuses are stated plainly, including the ones that block promotion", () => {
  assert.equal(matchStatusLabel("new-candidate"), "No existing match");
  assert.equal(matchStatusLabel("probable-match"), "Probable match");
  assert.equal(matchStatusLabel("ambiguous-match"), "Ambiguous match");
  assert.equal(matchStatusLabel("conflict"), "Unit conflict");
});

test("price deltas are signed and show a percentage when one exists", () => {
  assert.equal(formatPriceDelta(0.5, 25), "+$0.50 (+25.0%)");
  assert.equal(formatPriceDelta(-0.5, -25), "-$0.50 (-25.0%)");
});

test("a delta with no comparable percentage omits it rather than inventing one", () => {
  assert.equal(formatPriceDelta(3, null), "+$3.00");
});

test("nothing is shown when there is no current price to compare against", () => {
  assert.equal(formatPriceDelta(null, null), null);
});

test("freshness is measured in whole days from the source's own observation date", () => {
  const now = new Date("2026-09-12T00:00:00.000Z");
  assert.equal(freshnessInDays("2026-09-12", now), 0);
  assert.equal(freshnessInDays("2026-09-11", now), 1);
  assert.equal(freshnessInDays("2026-09-01", now), 11);
});

test("freshness reports unknown rather than guessing for an unparseable date", () => {
  assert.equal(freshnessInDays("not-a-date"), null);
  assert.equal(freshnessLabel("not-a-date"), "Unknown");
});

test("stale research is labelled in plain language", () => {
  const now = new Date("2026-09-12T00:00:00.000Z");
  assert.equal(freshnessLabel("2026-09-12", now), "Today");
  assert.equal(freshnessLabel("2026-09-11", now), "1 day old");
  assert.equal(freshnessLabel("2026-06-01", now), "103 days old");
  assert.equal(freshnessLabel("2024-01-01", now), "Over 2 years old");
});

test("catalog price age: within the D1 90-day window reads current, past it stale", () => {
  const now = new Date("2026-12-27T00:00:00.000Z");
  assert.deepEqual(catalogPriceAge("2026-12-20T00:00:00.000Z", now), { state: "current", ageDays: 7 });
  assert.deepEqual(catalogPriceAge("2026-09-28T00:00:00.000Z", now), { state: "current", ageDays: 90 });
  assert.deepEqual(catalogPriceAge("2026-09-27T00:00:00.000Z", now), { state: "stale", ageDays: 91 });
  // Exactly 90 days is current; 1ms past the window is stale (display age still floors to 90).
  assert.deepEqual(catalogPriceAge("2026-09-27T23:59:59.999Z", now), { state: "stale", ageDays: 90 });
  // The Dec 12-13 lapsed brand lines (observed mid-September) are stale in January.
  assert.equal(catalogPriceAge("2026-09-14T00:00:00.000Z", new Date("2027-01-15T00:00:00.000Z")).state, "stale");
});

test("catalog price age: missing, unparseable, or future dates are unknown, never current", () => {
  const now = new Date("2026-12-27T00:00:00.000Z");
  assert.deepEqual(catalogPriceAge(null, now), { state: "unknown", ageDays: null });
  assert.deepEqual(catalogPriceAge("not-a-date", now), { state: "unknown", ageDays: null });
  assert.deepEqual(catalogPriceAge("2027-01-01T00:00:00.000Z", now), { state: "unknown", ageDays: null });
  assert.match(CATALOG_STALE_PRICE_LABEL, /unverified reference data, confirm before quoting/);
});

test("deep-linked candidate beyond the loaded page resolves by ID, never to the first row (#1736)", () => {
  const page = [{ id: "first" }, { id: "second" }];
  // On-page deep link.
  assert.equal(selectResearchCandidate(page, "second", null)?.id, "second");
  // Beyond the first 25 / outside the search context: fetched by ID.
  assert.equal(selectResearchCandidate(page, "beyond-page", { id: "beyond-page" })?.id, "beyond-page");
  // Fetch failed or returned a different candidate: no selection, so no
  // decision controls render for the wrong candidate.
  assert.equal(selectResearchCandidate(page, "beyond-page", null), null);
  assert.equal(selectResearchCandidate(page, "beyond-page", { id: "first" }), null);
  // No deep link: default to the first row; empty page: nothing.
  assert.equal(selectResearchCandidate(page, undefined, null)?.id, "first");
  assert.equal(selectResearchCandidate([], undefined, null), null);
  assert.equal(selectResearchCandidate([], "only", { id: "only" })?.id, "only");
});
