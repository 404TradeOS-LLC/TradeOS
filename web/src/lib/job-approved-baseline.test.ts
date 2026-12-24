import assert from "node:assert/strict";
import test from "node:test";
import { formatApprovedMoney, readApprovedJobBaseline } from "./job-approved-baseline.ts";

test("renders the frozen approved price and scope without recomputing from Costbook", () => {
  const source = {
    version: 1,
    proposalId: "proposal-1",
    estimateId: "estimate-1",
    scopeOfWork: "Cabinets and trim",
    assumptions: "Oak substrate",
    exclusions: "Countertop",
    timeline: "Five days",
    finalPrice: "7125.37",
    priceLow: "6500.00",
    priceHigh: "7500.00",
    paymentScheduleJson: [{ label: "Finish", amountPercent: 100 }],
    termsAndConditions: "Net 15",
  };
  const approved = readApprovedJobBaseline(source);
  assert.equal(approved?.scopeOfWork, "Cabinets and trim");
  assert.equal(approved?.finalPrice, "7125.37");
  assert.equal(formatApprovedMoney(approved?.finalPrice ?? null), "$7,125.37");
  assert.equal(approved?.paymentMilestones[0].label, "Finish");
  assert.equal(source.finalPrice, "7125.37");
});
test("standalone jobs or invalid versions cannot invent an accepted baseline", () => {
  for (const input of [null, {}, [], { proposalId: "proposal-1", version: 3 }, { version: 1, proposalId: "" }]) {
    assert.equal(readApprovedJobBaseline(input), null);
  }
});
test("missing or invalid approved money remains unavailable, not zero", () => {
  const input = { version: 1, proposalId: "proposal-1", finalPrice: "Infinity", priceLow: "-1000", priceHigh: "NaN" };
  const output = readApprovedJobBaseline(input);
  assert.equal(output?.finalPrice, null);
  assert.equal(output?.priceLow, null);
  assert.equal(output?.priceHigh, null);
  assert.equal(formatApprovedMoney(output?.finalPrice ?? null), "Not finalized");
});
test("only valid milestone percentages are presented", () => {
  const output = readApprovedJobBaseline({
    version: 1, proposalId: "proposal-1",
    paymentScheduleJson: [
      { label: "Start", amountPercent: 50 },
      { label: "Bad", amountPercent: -200 },
      { label: "", amountPercent: 50 },
      { label: "Finish", amountPercent: 50 },
    ],
  });
  assert.deepEqual(output?.paymentMilestones, [
    { label: "Start", amountPercent: 50, amountCents: null, kind: null },
    { label: "Finish", amountPercent: 50, amountCents: null, kind: null },
  ]);
});
test("exposes the frozen accepted customer and service address", () => {
  // DEV-22(b): the baseline records who and where the proposal was
  // accepted for; the live job row stays editable for field ops.
  const output = readApprovedJobBaseline({
    version: 1,
    proposalId: "proposal-1",
    customerId: "customer-1",
    serviceAddressId: "address-1",
    serviceAddress: {
      id: "address-1",
      label: "Primary",
      addressLine1: "123 Main St",
      addressLine2: null,
      city: "Indianapolis",
      state: "IN",
      postalCode: "46201",
      country: "US",
    },
  });
  assert.equal(output?.acceptedCustomerId, "customer-1");
  assert.equal(output?.acceptedServiceAddressId, "address-1");
  assert.deepEqual(output?.acceptedServiceAddress, {
    id: "address-1",
    label: "Primary",
    addressLine1: "123 Main St",
    addressLine2: null,
    city: "Indianapolis",
    state: "IN",
    postalCode: "46201",
    country: "US",
  });
});
test("older baselines without frozen identity read as null, never invented", () => {
  const withoutFreeze = readApprovedJobBaseline({ version: 1, proposalId: "proposal-1" });
  assert.equal(withoutFreeze?.acceptedCustomerId, null);
  assert.equal(withoutFreeze?.acceptedServiceAddressId, null);
  assert.equal(withoutFreeze?.acceptedServiceAddress, null);
  const malformedAddress = readApprovedJobBaseline({
    version: 1,
    proposalId: "proposal-1",
    serviceAddress: { id: "address-1", addressLine1: "123 Main St" },
  });
  assert.equal(malformedAddress?.acceptedServiceAddress, null);
});

test("S102 v2 baselines present cent-exact milestones with deposit kind", () => {
  const output = readApprovedJobBaseline({
    version: 2,
    proposalId: "proposal-1",
    billingPlanId: "plan-1",
    finalPrice: "7105.07",
    paymentMilestones: [
      { label: "Deposit", kind: "deposit", amountCents: 213152, dueTrigger: "on_acceptance", dueDate: null },
      { label: "Balance", kind: "final", amountCents: 497355, dueTrigger: "on_completion", dueDate: null },
      { label: "Broken", kind: "milestone", amountCents: 1.5 },
    ],
  });
  assert.deepEqual(output?.paymentMilestones, [
    { label: "Deposit", amountPercent: null, amountCents: 213152, kind: "deposit" },
    { label: "Balance", amountPercent: null, amountCents: 497355, kind: "final" },
  ]);
});
