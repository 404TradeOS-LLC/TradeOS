import test from "node:test";
import assert from "node:assert/strict";
import {
  bucketBarPercent, formatCents, moneyCsvSkipLabel, moneyRange, receiptCoveragePercent,
  type MoneyReport,
} from "./money-model.ts";

const report = (withReceipt: number, count: number): MoneyReport => ({
  from: "2026-12-01", to: "2026-12-30", currency: "USD",
  expenses: {
    count, totalCents: 0, contractorPaidCents: 0, customerPaidCents: 0,
    withReceiptCount: withReceipt, withoutReceiptCount: count - withReceipt,
    byCategory: [], byVendor: [], byMonth: [],
  },
  paymentsReceived: { count: 0, totalCents: 0, byMethod: [], byMonth: [] },
  profitCents: null, profitStatus: "not_derivable_from_expenses_and_payments_alone",
});

test("formatCents is cent-exact USD", () => {
  assert.equal(formatCents(4280), "$42.80");
  assert.equal(formatCents(-500), "-$5.00");
  assert.equal(formatCents(0), "$0.00");
});

test("receipt coverage handles empty expenses", () => {
  assert.equal(receiptCoveragePercent(report(0, 0)), null);
  assert.equal(receiptCoveragePercent(report(3, 4)), 75);
});

test("range presets are inclusive UTC calendar ranges", () => {
  const today = new Date(Date.UTC(2026, 11, 30));
  assert.deepEqual(moneyRange("30d", today), { preset: "30d", from: "2026-12-01", to: "2026-12-30" });
  assert.deepEqual(moneyRange("ytd", today), { preset: "ytd", from: "2026-01-01", to: "2026-12-30" });
  assert.equal(moneyRange("bogus", today).preset, "90d");
});

test("bucket bars scale to the largest bucket", () => {
  const buckets = [
    { key: "a", count: 1, totalCents: 10000 },
    { key: "b", count: 1, totalCents: 2500 },
  ];
  assert.equal(bucketBarPercent(buckets[0], buckets), 100);
  assert.equal(bucketBarPercent(buckets[1], buckets), 25);
  assert.equal(bucketBarPercent(buckets[0], []), 0);
});

test("csv commit skip reasons are human labels", () => {
  assert.match(moneyCsvSkipLabel("duplicate_in_file"), /duplicate/);
  assert.match(moneyCsvSkipLabel("income_row"), /payment flow/);
  assert.match(moneyCsvSkipLabel("missing_or_zero_amount"), /amount/);
  assert.equal(moneyCsvSkipLabel("other_code"), "other_code");
});
