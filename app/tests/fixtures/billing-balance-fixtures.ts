/**
 * Shared cent-based billing-balance fixtures (engineering audit Jan 1,
 * 2027). Office presentation, portal charge balance, portal status
 * recompute, and office queue SQL must all agree on these cases —
 * refund, credit, milestone, overpayment, and zero-dollar included.
 */
export interface BillingBalanceFixture {
  name: string;
  amount: string;
  status: string;
  payments: { amount: string; refunds?: { amountCents: number; status: string }[] }[];
  expectedPaidCents: number;
  expectedBalanceCents: number;
  expectedDerivedStatus: "paid" | "partially_paid" | "sent";
}

export const BILLING_BALANCE_FIXTURES: BillingBalanceFixture[] = [
  {
    name: "unpaid",
    amount: "100.00", status: "sent", payments: [],
    expectedPaidCents: 0, expectedBalanceCents: 10000, expectedDerivedStatus: "sent",
  },
  {
    name: "partial payment",
    amount: "100.00", status: "partially_paid", payments: [{ amount: "40.00" }],
    expectedPaidCents: 4000, expectedBalanceCents: 6000, expectedDerivedStatus: "partially_paid",
  },
  {
    name: "paid in full",
    amount: "100.00", status: "paid", payments: [{ amount: "100.00" }],
    expectedPaidCents: 10000, expectedBalanceCents: 0, expectedDerivedStatus: "paid",
  },
  {
    name: "persisted paid with no payment row (mark-paid path)",
    amount: "500.00", status: "paid", payments: [],
    expectedPaidCents: 0, expectedBalanceCents: 0, expectedDerivedStatus: "sent",
  },
  {
    name: "partial refund reopens balance",
    amount: "100.00", status: "partially_paid",
    payments: [{ amount: "100.00", refunds: [{ amountCents: 4000, status: "succeeded" }] }],
    expectedPaidCents: 6000, expectedBalanceCents: 4000, expectedDerivedStatus: "partially_paid",
  },
  {
    name: "full refund (credit) reopens full balance",
    amount: "100.00", status: "sent",
    payments: [{ amount: "100.00", refunds: [{ amountCents: 10000, status: "succeeded" }] }],
    expectedPaidCents: 0, expectedBalanceCents: 10000, expectedDerivedStatus: "sent",
  },
  {
    name: "refund exceeding payments never inflates balance past amount",
    amount: "100.00", status: "sent",
    payments: [{ amount: "30.00", refunds: [{ amountCents: 5000, status: "succeeded" }] }],
    expectedPaidCents: 0, expectedBalanceCents: 10000, expectedDerivedStatus: "sent",
  },
  {
    name: "pending/failed refunds do not move balance",
    amount: "100.00", status: "paid",
    payments: [{ amount: "100.00", refunds: [{ amountCents: 4000, status: "failed" }, { amountCents: 1000, status: "pending" }] }],
    expectedPaidCents: 10000, expectedBalanceCents: 0, expectedDerivedStatus: "paid",
  },
  {
    name: "milestone invoice paid in two installments",
    amount: "2500.00", status: "partially_paid",
    payments: [{ amount: "1000.00" }, { amount: "1500.00" }],
    expectedPaidCents: 250000, expectedBalanceCents: 0, expectedDerivedStatus: "paid",
  },
  {
    name: "milestone installment then partial refund",
    amount: "2500.00", status: "partially_paid",
    payments: [
      { amount: "1000.00", refunds: [{ amountCents: 25000, status: "succeeded" }] },
      { amount: "500.00" },
    ],
    expectedPaidCents: 125000, expectedBalanceCents: 125000, expectedDerivedStatus: "partially_paid",
  },
  {
    name: "overpayment clamps balance to zero",
    amount: "100.00", status: "sent", payments: [{ amount: "125.00" }],
    expectedPaidCents: 12500, expectedBalanceCents: 0, expectedDerivedStatus: "paid",
  },
  {
    name: "zero-dollar invoice never derives paid",
    amount: "0.00", status: "draft", payments: [],
    expectedPaidCents: 0, expectedBalanceCents: 0, expectedDerivedStatus: "sent",
  },
  {
    name: "cent-exact odd amounts",
    amount: "7105.07", status: "partially_paid",
    payments: [{ amount: "0.10" }, { amount: "0.20" }],
    expectedPaidCents: 30, expectedBalanceCents: 710477, expectedDerivedStatus: "partially_paid",
  },
];
