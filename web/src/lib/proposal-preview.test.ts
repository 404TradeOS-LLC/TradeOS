import test from "node:test";
import assert from "node:assert/strict";
import {
  deriveEstimateScope,
  formatPreviewCurrency,
  formatPreviewDate,
  formatPreviewNumber,
  parseProposalPaymentSchedule,
  previewIssuedDate,
  proposalPreviewPrice,
  proposalPreviewTitle,
  resolvePreviewCompanyName,
} from "./proposal-preview.ts";

test("formatPreviewCurrency mirrors the PDF currency text", () => {
  assert.equal(formatPreviewCurrency(604), "$604.00");
  assert.equal(formatPreviewCurrency(7105.07), "$7,105.07");
  assert.equal(formatPreviewCurrency(null), "Not set");
  assert.equal(formatPreviewCurrency(undefined), "Not set");
  assert.equal(formatPreviewCurrency(Number.NaN), "Not set");
});

test("formatPreviewDate mirrors the PDF UTC date text", () => {
  assert.equal(formatPreviewDate("2026-12-01T16:27:00.000Z"), "2026-12-01");
  assert.equal(formatPreviewDate(null), "Date unavailable");
  assert.equal(formatPreviewDate("not-a-date"), "Date unavailable");
});

test("proposalPreviewTitle follows the estimate-backed / draft split", () => {
  assert.equal(
    proposalPreviewTitle({ estimateId: "estimate-v1" }),
    "Client Proposal",
  );
  assert.equal(proposalPreviewTitle({ estimateId: null }), "Client Proposal Draft");
});

test("proposalPreviewPrice mirrors both PDF price blocks", () => {
  const estimate = { estimateId: "estimate-v1" } as const;
  const draft = { estimateId: null } as const;
  assert.deepEqual(
    proposalPreviewPrice({ ...estimate, finalPrice: 604, priceLow: null, priceHigh: null }),
    { primary: "$604.00", secondary: "Proposal price" },
  );
  assert.deepEqual(
    proposalPreviewPrice({ ...draft, finalPrice: 604, priceLow: null, priceHigh: null }),
    { primary: "$604.00", secondary: "Final quoted price" },
  );
  assert.deepEqual(
    proposalPreviewPrice({ ...estimate, finalPrice: null, priceLow: 500, priceHigh: 700 }),
    { primary: "$500.00–$700.00", secondary: "Proposal price range" },
  );
  assert.deepEqual(
    proposalPreviewPrice({ ...estimate, finalPrice: null, priceLow: 500, priceHigh: 500 }),
    { primary: "$500.00", secondary: "Proposal price range" },
  );
  assert.deepEqual(
    proposalPreviewPrice({ ...estimate, finalPrice: null, priceLow: 500, priceHigh: null }),
    { primary: "$500.00", secondary: "Proposal price range" },
  );
  assert.deepEqual(
    proposalPreviewPrice({ ...draft, finalPrice: null, priceLow: 500, priceHigh: null }),
    { primary: "$500.00 - Not set", secondary: "Early planning range" },
  );
  assert.deepEqual(
    proposalPreviewPrice({ ...estimate, finalPrice: null, priceLow: null, priceHigh: null }),
    { primary: "Pricing in progress", secondary: "Lump-sum project price" },
  );
  assert.deepEqual(
    proposalPreviewPrice({ ...draft, finalPrice: null, priceLow: null, priceHigh: null }),
    { primary: "Pricing in progress", secondary: "Draft pending pricing review" },
  );
});

test("parseProposalPaymentSchedule keeps only well-formed rows", () => {
  assert.deepEqual(parseProposalPaymentSchedule(null), []);
  assert.deepEqual(parseProposalPaymentSchedule("Deposit 50%"), []);
  assert.deepEqual(
    parseProposalPaymentSchedule([
      { label: "Deposit to schedule", amountPercent: 50, notes: "Due at acceptance." },
      { label: "Due on completion", amountPercent: 50 },
      { label: "", amountPercent: 10 },
      { label: "No percent" },
      { label: "Bad percent", amountPercent: "50" },
      "not an object",
      null,
    ]),
    [
      { label: "Deposit to schedule", amountPercent: 50, notes: "Due at acceptance." },
      { label: "Due on completion", amountPercent: 50 },
    ],
  );
});

// Codex review repair (beta item #14): the phone view must print what the
// letter PDF prints — estimate-derived scope, estimate issued date, and the
// brand-precedence company name — instead of the placeholder / proposal
// date / stored name.
test("formatPreviewNumber mirrors the PDF number text", () => {
  assert.equal(formatPreviewNumber(11), "11");
  assert.equal(formatPreviewNumber(2.5), "2.5");
  assert.equal(formatPreviewNumber(0.125), "0.13");
  assert.equal(formatPreviewNumber(null), "—");
  assert.equal(formatPreviewNumber(Number.NaN), "—");
});

test("deriveEstimateScope mirrors the PDF projectSummary", () => {
  const lines = [
    { description: "Replace 11 windows", quantity: 11, unitOfMeasure: "EA" },
    { description: "8x8 patio slab", quantity: 64, unitOfMeasure: "SF" },
  ];
  assert.equal(
    deriveEstimateScope(lines, true),
    "Replace 11 windows — 11 EA\n8x8 patio slab — 64 SF",
  );
  assert.equal(
    deriveEstimateScope(lines, false),
    "• Replace 11 windows\n• 8x8 patio slab",
  );
  assert.equal(deriveEstimateScope([], true), "");
  assert.equal(deriveEstimateScope([], false), "");
});

test("resolvePreviewCompanyName follows the PDF brand precedence", () => {
  assert.equal(
    resolvePreviewCompanyName({
      brandDisplayName: "Brand Studio Co.",
      legacyCompanyName: "Legacy Co.",
      proposalCompanyName: "Stored Co.",
    }),
    "Brand Studio Co.",
  );
  assert.equal(
    resolvePreviewCompanyName({
      brandDisplayName: "  ",
      legacyCompanyName: "Legacy Co.",
      proposalCompanyName: "Stored Co.",
    }),
    "Legacy Co.",
  );
  assert.equal(
    resolvePreviewCompanyName({
      brandDisplayName: null,
      legacyCompanyName: "",
      proposalCompanyName: "Stored Co.",
    }),
    "Stored Co.",
  );
  assert.equal(
    resolvePreviewCompanyName({
      brandDisplayName: null,
      legacyCompanyName: null,
      proposalCompanyName: null,
    }),
    "Your Company Name",
  );
});

test("previewIssuedDate prints the estimate date for estimate-backed proposals", () => {
  assert.deepEqual(
    previewIssuedDate({
      estimateId: "estimate-v1",
      estimateCreatedAt: "2026-11-20T09:00:00.000Z",
      proposalCreatedAt: "2026-12-01T11:14:00.000Z",
    }),
    { label: "Issued", date: "2026-11-20" },
  );
  // Estimate could not be loaded: keep the Issued label, fall back to the
  // proposal date as the closest available value.
  assert.deepEqual(
    previewIssuedDate({
      estimateId: "estimate-v1",
      estimateCreatedAt: null,
      proposalCreatedAt: "2026-12-01T11:14:00.000Z",
    }),
    { label: "Issued", date: "2026-12-01" },
  );
  assert.deepEqual(
    previewIssuedDate({
      estimateId: null,
      estimateCreatedAt: null,
      proposalCreatedAt: "2026-12-01T11:14:00.000Z",
    }),
    { label: "Drafted", date: "2026-12-01" },
  );
});
