import assert from "node:assert/strict";
import test from "node:test";
import {
  assessGapRecords,
  assessPlan,
  assessPortalDisplay,
  assessTerms,
  displayDollars,
  expectedScheduleCents,
  fingerprintsEqual,
  gapRecord,
  percentRowCents,
  scheduleFingerprint,
} from "./s102-payment-terms.mjs";

const PROPOSAL = "11111111-1111-4111-8111-111111111111";
const PROJECT = "22222222-2222-4222-8222-222222222222";
const PLAN = "33333333-3333-4333-8333-333333333333";
const TOTAL = 710507;

const terms = {
  proposalId: PROPOSAL,
  totalCents: TOTAL,
  paymentTermsNote: "note",
  legacy: false,
  depositWarning: false,
  rows: [
    { sortOrder: 0, kind: "deposit", label: "Deposit", basis: "percent", percentBp: 2500, fixedCents: null, amountCents: 177627, dueTrigger: "on_acceptance", dueDate: null, notes: null },
    { sortOrder: 1, kind: "milestone", label: "Progress", basis: "fixed", percentBp: null, fixedCents: 200001, amountCents: 200001, dueTrigger: "fixed_date", dueDate: "2026-12-24", notes: null },
    { sortOrder: 2, kind: "final", label: "Balance", basis: "remainder", percentBp: null, fixedCents: null, amountCents: 332879, dueTrigger: "on_completion", dueDate: null, notes: null },
  ],
};

const milestone = (index, overrides = {}) => ({
  id: `44444444-4444-4444-8444-44444444444${index}`,
  planId: PLAN,
  sortOrder: index,
  kind: terms.rows[index].kind,
  label: terms.rows[index].label,
  amountCents: terms.rows[index].amountCents,
  displayAmountDollars: displayDollars(terms.rows[index].amountCents),
  dueTrigger: terms.rows[index].dueTrigger,
  dueDate: terms.rows[index].dueDate,
  dueAt: index === 2 ? null : "2026-12-25T00:00:00.000Z",
  status: index === 2 ? "scheduled" : "due",
  invoiceId: null,
  changeOrderId: null,
  paidCents: 0,
  balanceCents: terms.rows[index].amountCents,
  unappliedCents: 0,
  waiveReason: null,
  notes: null,
  ...overrides,
});

const plan = {
  id: PLAN,
  projectId: PROJECT,
  proposalId: PROPOSAL,
  jobId: null,
  totalCents: TOTAL,
  displayTotalDollars: 7105,
  paymentTermsNote: "note",
  acceptedAt: "2026-12-25T00:00:00.000Z",
  milestones: [milestone(0), milestone(1), milestone(2)],
  billedCents: 0,
  paidCents: 0,
  depositDue: true,
};

test("schedule math mirrors the server derivation", () => {
  assert.equal(percentRowCents(TOTAL, 2500), 177627);
  assert.deepEqual(expectedScheduleCents(TOTAL, { depositBp: 2500, fixedCents: 200001 }), {
    depositCents: 177627,
    fixedCents: 200001,
    remainderCents: 332879,
    totalCents: TOTAL,
  });
  assert.equal(expectedScheduleCents(TOTAL, { depositBp: 9000, fixedCents: 200001 }), null);
  assert.equal(displayDollars(177627), 1776);
  assert.equal(displayDollars(200001), 2000);
  assert.equal(displayDollars(332879), 3329);
  assert.equal(displayDollars(TOTAL), 7105);
});

test("exact PaymentTermsDTO passes; drifted shapes fail", () => {
  assert.deepEqual(assessTerms(terms, { proposalId: PROPOSAL, totalCents: TOTAL }), []);
  assert.ok(assessTerms({ ...terms, extra: 1 }).length > 0);
  assert.ok(assessTerms(terms, { proposalId: PROJECT }).length > 0);
  assert.ok(assessTerms({ ...terms, legacy: true }).length > 0);
  const short = structuredClone(terms);
  short.rows[2].amountCents -= 1;
  assert.ok(assessTerms(short).some((p) => p.includes("cent-exact")));
  const wrongPercent = structuredClone(terms);
  wrongPercent.rows[0].amountCents += 100;
  wrongPercent.rows[2].amountCents -= 100;
  assert.ok(assessTerms(wrongPercent).some((p) => p.includes("derived")));
  const depositSecond = structuredClone(terms);
  depositSecond.rows[0].kind = "milestone";
  depositSecond.rows[1].kind = "deposit";
  assert.ok(assessTerms(depositSecond).length > 0);
});

test("exact BillingPlanDTO passes; inconsistent plan fails", () => {
  assert.deepEqual(assessPlan(plan, { projectId: PROJECT, proposalId: PROPOSAL, totalCents: TOTAL }), []);
  assert.ok(assessPlan({ ...plan, depositDue: false }).length > 0);
  assert.ok(assessPlan({ ...plan, displayTotalDollars: 7106 }).length > 0);
  const paid = structuredClone(plan);
  paid.milestones[0].status = "partially_paid";
  paid.milestones[0].paidCents = 88813;
  paid.milestones[0].balanceCents = 177627 - 88813;
  paid.milestones[0].invoiceId = "55555555-5555-4555-8555-555555555555";
  paid.paidCents = 88813;
  paid.billedCents = 177627;
  paid.depositDue = false;
  assert.deepEqual(assessPlan(paid), []);
  assert.ok(assessPlan({ ...paid, billedCents: 0 }).length > 0);
  const badBalance = structuredClone(paid);
  badBalance.milestones[0].balanceCents += 1;
  assert.ok(assessPlan(badBalance).length > 0);
});

test("portal display must be rounded frozen rows, not live edits", () => {
  const display = {
    totalDisplayDollars: 7105,
    paymentTermsNote: "note",
    rows: terms.rows.map((row) => ({
      label: row.label,
      kind: row.kind,
      dueTrigger: row.dueTrigger,
      dueDate: row.dueDate,
      displayAmountDollars: displayDollars(row.amountCents),
      notes: null,
    })),
  };
  assert.deepEqual(assessPortalDisplay(display, terms.rows), []);
  const edited = structuredClone(display);
  edited.rows[0].displayAmountDollars = 2132; // 30% live edit leaking
  assert.ok(assessPortalDisplay(edited, terms.rows).length > 0);
  assert.ok(assessPortalDisplay(null, terms.rows).length > 0);
});

test("fingerprints distinguish the sent schedule from the live edit", () => {
  const sent = scheduleFingerprint(terms.rows);
  assert.ok(fingerprintsEqual(sent, scheduleFingerprint(plan.milestones)));
  const edited = structuredClone(terms.rows);
  edited[0].amountCents = 213152;
  edited[2].amountCents = 297354;
  assert.ok(!fingerprintsEqual(sent, scheduleFingerprint(edited)));
});

test("gap records are exact and leg-consistent", () => {
  const legs = {
    paymentSplittingAcrossMilestones: false,
    fixedDateCronSweep: false,
    contractPdfScheduleSection: false,
    directRlsProbe: false,
  };
  const gaps = [
    gapRecord("payment-splitting-not-built"),
    gapRecord("fixed-date-cron-sweep-not-built"),
    gapRecord("contract-pdf-schedule-section-not-rendered"),
    gapRecord("direct-rls-probe-not-available"),
  ];
  assert.deepEqual(assessGapRecords(gaps, legs), []);
  // Exercised contract-PDF leg must retire its gap.
  assert.ok(assessGapRecords(gaps, { ...legs, contractPdfScheduleSection: true }).length > 0);
  assert.deepEqual(
    assessGapRecords(gaps.slice(0, 2).concat(gaps[3]), { ...legs, contractPdfScheduleSection: true }),
    [],
  );
  // Missing, softened, duplicated, or unknown gaps all fail.
  assert.ok(assessGapRecords(gaps.slice(1), legs).length > 0);
  assert.ok(assessGapRecords([{ ...gaps[0], detail: "not built" }, ...gaps.slice(1)], legs).length > 0);
  assert.ok(assessGapRecords([...gaps, gaps[0]], legs).length > 0);
  assert.throws(() => gapRecord("nope"));
});
