import test from "node:test";
import assert from "node:assert/strict";
import { proposalInvestmentLabels, resolveProposalInvestment, resolveProposalSnapshotText } from "./proposal-investment.ts";
import type { ProposalInvestmentSource } from "./proposal-investment.ts";
import type { ProposalSendSnapshot } from "@/lib/api";

// Send-path design §2/§5: the customer portal renders the frozen
// verified snapshot's amounts and D2 labels — the same record the
// proposal PDF renders — instead of the live proposal amounts.
const CONTRACTOR_STATED = "[claim: unverified \u2014 contractor-stated \u2014 confirm before quoting]";
const REFERENCE = "[claim: unverified \u2014 reference data, confirm before quoting]";
const STALE = "[claim: stale \u2014 price older than 90 days]";

function snapshot(overrides: Partial<ProposalSendSnapshot> = {}): ProposalSendSnapshot {
  return {
    version: 1,
    proposalId: "proposal-1",
    estimateId: "estimate-1",
    checkedAt: "2026-12-06T12:00:00.000Z",
    lines: [],
    total: 9000,
    totalLabel: null,
    finalPrice: null,
    priceLow: null,
    priceHigh: null,
    rangeLabels: { low: null, high: null },
    allowances: [],
    ...overrides,
  };
}

test("a snapshot's frozen finalPrice wins over a live amount edited after send", () => {
  const display = resolveProposalInvestment({
    finalPrice: 8500,
    priceLow: null,
    priceHigh: null,
    sendSnapshot: snapshot({ finalPrice: 9000, totalLabel: REFERENCE }),
  });
  assert.deepEqual(display, { kind: "final", amount: 9000, amountLabel: null, totalLabel: REFERENCE });
});

test("a snapshot range renders both frozen endpoints with their labels", () => {
  const display = resolveProposalInvestment({
    finalPrice: null,
    priceLow: 100,
    priceHigh: 999,
    sendSnapshot: snapshot({
      priceLow: 5000,
      priceHigh: 7000,
      rangeLabels: { low: CONTRACTOR_STATED, high: CONTRACTOR_STATED },
      totalLabel: REFERENCE,
    }),
  });
  assert.deepEqual(display, {
    kind: "range",
    low: 5000,
    high: 7000,
    lowLabel: CONTRACTOR_STATED,
    highLabel: CONTRACTOR_STATED,
    totalLabel: REFERENCE,
  });
});

test("a verified snapshot carries no labels", () => {
  const display = resolveProposalInvestment({
    finalPrice: null,
    priceLow: 5000,
    priceHigh: 7000,
    sendSnapshot: snapshot({ priceLow: 5000, priceHigh: 7000 }),
  });
  assert.deepEqual(display, {
    kind: "range",
    low: 5000,
    high: 7000,
    lowLabel: null,
    highLabel: null,
    totalLabel: null,
  });
  assert.deepEqual(proposalInvestmentLabels(display), []);
});

test("without a snapshot the live amounts render, without labels", () => {
  assert.deepEqual(
    resolveProposalInvestment({ finalPrice: 9000, priceLow: null, priceHigh: null }),
    { kind: "final", amount: 9000, amountLabel: null, totalLabel: null },
  );
  assert.deepEqual(
    resolveProposalInvestment({ finalPrice: null, priceLow: 5000, priceHigh: 7000 }),
    { kind: "range", low: 5000, high: 7000, lowLabel: null, highLabel: null, totalLabel: null },
  );
});

test("a lone endpoint renders as a single amount with that endpoint's label", () => {
  const lowOnly: ProposalInvestmentSource = {
    finalPrice: null,
    priceLow: 5000,
    priceHigh: null,
    sendSnapshot: snapshot({ priceLow: 5000, rangeLabels: { low: CONTRACTOR_STATED, high: null } }),
  };
  assert.deepEqual(resolveProposalInvestment(lowOnly), {
    kind: "final",
    amount: 5000,
    amountLabel: CONTRACTOR_STATED,
    totalLabel: null,
  });
  const highOnly: ProposalInvestmentSource = {
    finalPrice: null,
    priceLow: null,
    priceHigh: 7000,
  };
  assert.deepEqual(resolveProposalInvestment(highOnly), {
    kind: "final",
    amount: 7000,
    amountLabel: null,
    totalLabel: null,
  });
});

test("a snapshot with no amounts hides live amounts added after send", () => {
  const display = resolveProposalInvestment({
    finalPrice: 9000,
    priceLow: 5000,
    priceHigh: 7000,
    sendSnapshot: snapshot(),
  });
  assert.deepEqual(display, { kind: "none", totalLabel: null });
});

test("no amounts and no snapshot renders as unset", () => {
  assert.deepEqual(
    resolveProposalInvestment({ finalPrice: null, priceLow: null, priceHigh: null }),
    { kind: "none", totalLabel: null },
  );
});

test("identical endpoint and total labels render once; distinct labels keep order", () => {
  const same = resolveProposalInvestment({
    finalPrice: null,
    priceLow: 5000,
    priceHigh: 7000,
    sendSnapshot: snapshot({
      priceLow: 5000,
      priceHigh: 7000,
      rangeLabels: { low: CONTRACTOR_STATED, high: CONTRACTOR_STATED },
      totalLabel: CONTRACTOR_STATED,
    }),
  });
  assert.deepEqual(proposalInvestmentLabels(same), [
    `Low and high: ${CONTRACTOR_STATED}`,
    CONTRACTOR_STATED,
  ]);

  const distinct = resolveProposalInvestment({
    finalPrice: null,
    priceLow: 5000,
    priceHigh: 7000,
    sendSnapshot: snapshot({
      priceLow: 5000,
      priceHigh: 7000,
      rangeLabels: { low: STALE, high: CONTRACTOR_STATED },
      totalLabel: REFERENCE,
    }),
  });
  assert.deepEqual(proposalInvestmentLabels(distinct), [
    `Low: ${STALE}`,
    `High: ${CONTRACTOR_STATED}`,
    REFERENCE,
  ]);
});

test("a stale range label passes through unchanged", () => {
  const display = resolveProposalInvestment({
    finalPrice: null,
    priceLow: 5000,
    priceHigh: 7000,
    sendSnapshot: snapshot({
      priceLow: 5000,
      priceHigh: 7000,
      rangeLabels: { low: STALE, high: null },
    }),
  });
  assert.deepEqual(proposalInvestmentLabels(display), [`Low: ${STALE}`]);
});

test("a high-only range warning names its endpoint, distinct from a low-only warning", () => {
  const highOnly = resolveProposalInvestment({
    finalPrice: null,
    priceLow: 5000,
    priceHigh: 7000,
    sendSnapshot: snapshot({
      priceLow: 5000,
      priceHigh: 7000,
      rangeLabels: { low: null, high: CONTRACTOR_STATED },
    }),
  });
  assert.deepEqual(proposalInvestmentLabels(highOnly), [`High: ${CONTRACTOR_STATED}`]);
  const lowOnly = resolveProposalInvestment({
    finalPrice: null,
    priceLow: 5000,
    priceHigh: 7000,
    sendSnapshot: snapshot({
      priceLow: 5000,
      priceHigh: 7000,
      rangeLabels: { low: CONTRACTOR_STATED, high: null },
    }),
  });
  assert.deepEqual(proposalInvestmentLabels(lowOnly), [`Low: ${CONTRACTOR_STATED}`]);
  assert.notEqual(proposalInvestmentLabels(highOnly)[0], proposalInvestmentLabels(lowOnly)[0]);
});

test("frozen snapshot scope/timeline win over live post-send edits", () => {
  const source = { sendSnapshot: snapshot({ scopeOfWork: "Sent scope", timeline: "Sent timeline" }) };
  assert.equal(resolveProposalSnapshotText(source, "scopeOfWork", "Edited scope"), "Sent scope");
  assert.equal(resolveProposalSnapshotText(source, "timeline", "Edited timeline"), "Sent timeline");
});

test("a frozen null stays null; a legacy snapshot without text falls back to live", () => {
  assert.equal(
    resolveProposalSnapshotText({ sendSnapshot: snapshot({ scopeOfWork: null }) }, "scopeOfWork", "Edited scope"),
    null,
  );
  assert.equal(
    resolveProposalSnapshotText({ sendSnapshot: snapshot() }, "scopeOfWork", "Live scope"),
    "Live scope",
  );
  assert.equal(resolveProposalSnapshotText({ sendSnapshot: null }, "scopeOfWork", "Live scope"), "Live scope");
});
