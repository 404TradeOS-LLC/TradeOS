import test from "node:test";
import assert from "node:assert/strict";
import {
  formatPreviewCurrency,
  formatPreviewDate,
  parseProposalPaymentSchedule,
  proposalPreviewPrice,
  proposalPreviewTitle,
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
