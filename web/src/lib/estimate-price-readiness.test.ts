import assert from "node:assert/strict";
import test from "node:test";
import {
  LOW_GROSS_MARGIN_THRESHOLD_PCT,
  OWNER_STATED_LABEL,
  OWNER_STATED_MARGIN_NOTE,
  allowanceCountFor,
  isAllowanceLine,
  isLowGrossMargin,
  isStatedTotalLaborOnly,
  priceReadinessCountsFor,
  summarizePriceReadiness,
  type PriceReadinessLine,
} from "./estimate-price-readiness.ts";

const line = (partial: Partial<PriceReadinessLine>): PriceReadinessLine => ({
  priceReadiness: null,
  costType: "material",
  description: "Line",
  unitOfMeasure: "EA",
  lineCost: 100,
  ...partial,
});

test("low-margin threshold is 10% gross margin", () => {
  assert.equal(LOW_GROSS_MARGIN_THRESHOLD_PCT, 10);
  assert.equal(isLowGrossMargin(9.9), true);
  assert.equal(isLowGrossMargin(0), true);
  assert.equal(isLowGrossMargin(-4), true);
  assert.equal(isLowGrossMargin(10), false);
  assert.equal(isLowGrossMargin(28.9), false);
  assert.equal(isLowGrossMargin(Number.NaN), false);
});

test("summary counts missing and to-review lines separately", () => {
  const summary = summarizePriceReadiness([
    line({ priceReadiness: "missing", description: "Sink" }),
    line({ priceReadiness: "missing", description: "Paint" }),
    line({ priceReadiness: "unverified", description: "Faucet" }),
    line({ priceReadiness: "warn", description: "Pipe" }),
    line({ priceReadiness: "reject", description: "Wire" }),
    line({ priceReadiness: "current", description: "Lumber" }),
    line({ priceReadiness: null, description: "Labor" }),
    line({ description: "Unevaluated custom" }),
    line({ priceReadiness: undefined, description: "Failed lookup" }),
  ]);
  assert.equal(summary.total, 9);
  assert.equal(summary.missing, 2);
  assert.equal(summary.unverified, 1);
  assert.equal(summary.stale, 2);
  assert.equal(summary.toReview, 3);
  assert.equal(summary.unchecked, 1);
  assert.deepEqual(summary.missingLines, ["Sink", "Paint"]);
  assert.deepEqual(summary.toReviewLines, ["Faucet", "Pipe", "Wire"]);
  assert.deepEqual(summary.uncheckedLines, ["Failed lookup"]);
});

test("summary distinguishes unchecked lines from lines with no supplier signal", () => {
  const summary = summarizePriceReadiness([
    // undefined: the readiness lookup failed, so the line was never checked.
    line({ priceReadiness: undefined, description: "Lookup failed", costType: "material" }),
    // null: no supplier price backs the line, so no signal applies.
    line({ priceReadiness: null, description: "Custom labor", costType: "labor" }),
  ]);
  assert.equal(summary.unchecked, 1);
  assert.deepEqual(summary.uncheckedLines, ["Lookup failed"]);
  assert.equal(summary.missing, 0);
  assert.equal(summary.toReview, 0);
  assert.deepEqual(priceReadinessCountsFor(summary, "material"), { missing: 0, toReview: 0, unchecked: 1 });
  assert.deepEqual(priceReadinessCountsFor(summary, "labor"), { missing: 0, toReview: 0, unchecked: 0 });
});

test("summary is empty when no line needs a review", () => {
  const summary = summarizePriceReadiness([
    line({ priceReadiness: "current" }),
    line({ priceReadiness: null }),
    line({}),
  ]);
  assert.equal(summary.missing, 0);
  assert.equal(summary.toReview, 0);
  assert.equal(summary.unchecked, 0);
  assert.deepEqual(summary.missingLines, []);
  assert.deepEqual(summary.toReviewLines, []);
  assert.deepEqual(summary.uncheckedLines, []);
  assert.deepEqual(summary.byCostType, {});
});

test("summary counts current supplier prices and no-supplier-evidence lines separately", () => {
  const summary = summarizePriceReadiness([
    line({ priceReadiness: "current", description: "Lumber" }),
    line({ priceReadiness: "current", description: "Decking" }),
    line({ priceReadiness: null, description: "Labor" }),
    line({ priceReadiness: "missing", description: "Sink" }),
    line({ priceReadiness: "warn", description: "Pipe" }),
    line({ priceReadiness: undefined, description: "Failed lookup" }),
  ]);
  assert.equal(summary.total, 6);
  assert.equal(summary.supplierCurrent, 2);
  assert.deepEqual(summary.supplierCurrentLines, ["Lumber", "Decking"]);
  assert.equal(summary.noSupplierEvidence, 1);
  assert.deepEqual(summary.noSupplierEvidenceLines, ["Labor"]);
  // The new buckets are disjoint from the existing ones: every line lands
  // in exactly one bucket.
  assert.equal(summary.missing, 1);
  assert.equal(summary.toReview, 1);
  assert.equal(summary.unchecked, 1);
  assert.equal(
    summary.supplierCurrent + summary.noSupplierEvidence + summary.missing + summary.toReview + summary.unchecked,
    summary.total,
  );
});

test("null readiness never reads as a regional pricing basis", () => {
  // Null only means the line has no backing material dates. That covers
  // a manually priced custom line (custom unit cost entered directly,
  // no regional calculation) and a line whose source was deleted — neither
  // establishes a regional pricing basis, so the summary must not carry
  // a regional-basis bucket at all.
  const summary = summarizePriceReadiness([
    line({ priceReadiness: null, description: "Custom handrail", costType: "labor" }),
    line({ priceReadiness: null, description: "Deleted-source trim", costType: "material" }),
    line({ priceReadiness: "current", description: "Lumber" }),
  ]);
  assert.equal(summary.noSupplierEvidence, 2);
  assert.deepEqual(summary.noSupplierEvidenceLines, ["Custom handrail", "Deleted-source trim"]);
  assert.equal("regionalBasis" in summary, false);
  assert.equal("regionalBasisLines" in summary, false);
  assert.equal(summary.supplierCurrent, 1);
});

test("summary groups counts by cost type for the breakdown", () => {
  const summary = summarizePriceReadiness([
    line({ priceReadiness: "missing", costType: "material" }),
    line({ priceReadiness: "warn", costType: "material" }),
    line({ priceReadiness: "reject", costType: "labor" }),
    line({ priceReadiness: "current", costType: "labor" }),
  ]);
  assert.deepEqual(priceReadinessCountsFor(summary, "material"), { missing: 1, toReview: 1, unchecked: 0 });
  assert.deepEqual(priceReadinessCountsFor(summary, "labor"), { missing: 0, toReview: 1, unchecked: 0 });
  assert.deepEqual(priceReadinessCountsFor(summary, "equipment"), { missing: 0, toReview: 0, unchecked: 0 });
});

test("allowance lines are lump-sum lines by unit, including aliases", () => {
  assert.equal(isAllowanceLine({ unitOfMeasure: "LS" }), true);
  assert.equal(isAllowanceLine({ unitOfMeasure: "ls" }), true);
  assert.equal(isAllowanceLine({ unitOfMeasure: "Lump Sum" }), true);
  assert.equal(isAllowanceLine({ unitOfMeasure: "ALLOWANCE" }), true);
  assert.equal(isAllowanceLine({ unitOfMeasure: "  ls  " }), true);
  assert.equal(isAllowanceLine({ unitOfMeasure: "SF" }), false);
  assert.equal(isAllowanceLine({ unitOfMeasure: "LF" }), false);
  assert.equal(isAllowanceLine({ unitOfMeasure: "EA" }), false);
  assert.equal(isAllowanceLine({ unitOfMeasure: "" }), false);
});

test("summary totals allowance lines and names them in estimate order", () => {
  const summary = summarizePriceReadiness([
    line({ unitOfMeasure: "LS", lineCost: 350, description: "Permit allowance", costType: "other" }),
    line({ unitOfMeasure: "SF", lineCost: 816, description: "Decking", costType: "material" }),
    line({ unitOfMeasure: "LS", lineCost: 275, description: "Jobsite cleanup", costType: "other" }),
    line({ unitOfMeasure: "LS", lineCost: 1892, description: "Deck framing", costType: "labor" }),
  ]);
  assert.equal(summary.allowances, 3);
  assert.equal(summary.allowanceTotal, 2517);
  assert.deepEqual(summary.allowanceLines, ["Permit allowance", "Jobsite cleanup", "Deck framing"]);
  assert.equal(summary.unsetAllowances, 0);
  assert.deepEqual(summary.unsetAllowanceLines, []);
});

test("summary flags allowance lines with no amount set", () => {
  const summary = summarizePriceReadiness([
    line({ unitOfMeasure: "LS", lineCost: 350, description: "Permit allowance", costType: "other" }),
    line({ unitOfMeasure: "LS", lineCost: 0, description: "Unpriced allowance", costType: "other" }),
    line({ unitOfMeasure: "EA", lineCost: 0, description: "Zero-priced item", costType: "material" }),
  ]);
  assert.equal(summary.allowances, 2);
  assert.equal(summary.allowanceTotal, 350);
  assert.equal(summary.unsetAllowances, 1);
  assert.deepEqual(summary.unsetAllowanceLines, ["Unpriced allowance"]);
});

test("allowance total is null when an allowance line cost is invalid", () => {
  const summary = summarizePriceReadiness([
    line({ unitOfMeasure: "LS", lineCost: Number.NaN, description: "Broken allowance" }),
  ]);
  assert.equal(summary.allowances, 1);
  assert.equal(summary.allowanceTotal, null);
  assert.equal(summary.unsetAllowances, 1);
});

test("allowance counts group by cost type for the breakdown", () => {
  const summary = summarizePriceReadiness([
    line({ unitOfMeasure: "LS", lineCost: 350, costType: "other" }),
    line({ unitOfMeasure: "LS", lineCost: 275, costType: "other" }),
    line({ unitOfMeasure: "LS", lineCost: 988, costType: "labor" }),
    line({ unitOfMeasure: "SF", lineCost: 816, costType: "material" }),
  ]);
  assert.equal(allowanceCountFor(summary, "other"), 2);
  assert.equal(allowanceCountFor(summary, "labor"), 1);
  assert.equal(allowanceCountFor(summary, "material"), 0);
  assert.equal(allowanceCountFor(summary, "equipment"), 0);
});

test("summary has no allowances when no line is lump-sum", () => {
  const summary = summarizePriceReadiness([
    line({ priceReadiness: "current" }),
    line({ priceReadiness: null }),
  ]);
  assert.equal(summary.allowances, 0);
  assert.equal(summary.allowanceTotal, 0);
  assert.equal(summary.unsetAllowances, 0);
  assert.deepEqual(summary.allowanceLines, []);
  assert.deepEqual(summary.allowancesByCostType, {});
});

test("owner-stated lines are counted separately and never as no-supplier-evidence", () => {
  const summary = summarizePriceReadiness([
    line({ priceReadiness: "owner-stated", description: "Tub deep clean", costType: "labor" }),
    line({ priceReadiness: "owner-stated", description: "Final detail cleaning", costType: "labor" }),
    line({ priceReadiness: "current", description: "Lumber" }),
    line({ priceReadiness: null, description: "Custom handrail", costType: "labor" }),
  ]);
  assert.equal(summary.total, 4);
  assert.equal(summary.ownerStated, 2);
  assert.deepEqual(summary.ownerStatedLines, ["Tub deep clean", "Final detail cleaning"]);
  // Owner-stated is provenance, not a missing supplier price.
  assert.equal(summary.noSupplierEvidence, 1);
  assert.deepEqual(summary.noSupplierEvidenceLines, ["Custom handrail"]);
  assert.equal(
    summary.supplierCurrent + summary.noSupplierEvidence + summary.missing + summary.toReview + summary.unchecked + summary.ownerStated,
    summary.total,
  );
});

test("isStatedTotalLaborOnly suppresses the Low-margin badge only for stated-total labor-only estimates", () => {
  const ownerLabor = (description: string) =>
    line({ priceReadiness: "owner-stated", description, costType: "labor" });
  const statedTotalLines = [ownerLabor("Tub deep clean"), ownerLabor("Final detail cleaning")];
  assert.equal(isStatedTotalLaborOnly("stated-total", statedTotalLines), true);
  // A catalog line on the same estimate keeps the flag.
  assert.equal(
    isStatedTotalLaborOnly("stated-total", [
      ...statedTotalLines,
      line({ priceReadiness: "current", description: "Lumber", costType: "material" }),
    ]),
    false,
  );
  // A material owner-stated line is not labor-only.
  assert.equal(
    isStatedTotalLaborOnly("stated-total", [
      ownerLabor("Tub deep clean"),
      line({ priceReadiness: "owner-stated", description: "Owner-supplied tub", costType: "material" }),
    ]),
    false,
  );
  // Catalog estimates never suppress, and an empty estimate has no lines to suppress for.
  assert.equal(isStatedTotalLaborOnly("catalog", statedTotalLines), false);
  assert.equal(isStatedTotalLaborOnly("stated-total", []), false);
  assert.equal(isStatedTotalLaborOnly(undefined, statedTotalLines), false);
});

test("owner-stated label and margin note carry the contractor-stated wording", () => {
  assert.equal(OWNER_STATED_LABEL, "Contractor-stated — confirm before quoting");
  assert.equal(OWNER_STATED_MARGIN_NOTE, "Contractor rate — margin not applicable");
});

test("stated-total variance uses the line-sum basis, not the marked-up total (Lane B)", async () => {
  const { statedTotalVariance } = await import("./estimate-price-readiness.ts");
  // Lines sum to the $800 stated total; overhead/markup/tax may push
  // totalPrice to $880, but the backend finalize gate compares the
  // stated total against Σ lineAmounts (subtotalCost) — variance $0.
  assert.equal(statedTotalVariance(800, 800), 0);
  // The $810 trap: 27 HR at $30 against an $800 stated total.
  assert.equal(statedTotalVariance(800, 810), -10);
  assert.equal(statedTotalVariance(800, 799.999), 0);
});
