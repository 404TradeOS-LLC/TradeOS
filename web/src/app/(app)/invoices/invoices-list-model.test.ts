import assert from "node:assert/strict";
import test from "node:test";
import {
  invoiceTabQueueParams,
  parseInvoiceListTab,
  paymentMethodLabel,
  presentInvoiceRow,
  sortPaymentHistory,
  summarizeInvoicePage,
  summarizePaymentHistory,
  type InvoiceListItem,
} from "./invoices-list-model.ts";

const NOW = new Date("2026-12-27T12:00:00.000Z").getTime();

function item(overrides: Partial<InvoiceListItem>): InvoiceListItem {
  return {
    id: "inv-1",
    documentNumber: 7,
    projectId: "proj-1",
    projectName: "Condo Four",
    customerName: "Demo Customer",
    status: "sent",
    amount: 970,
    paidAmount: 0,
    balanceDue: 970,
    dueDate: "2027-01-10T00:00:00.000Z",
    updatedAt: "2026-12-20T00:00:00.000Z",
    ...overrides,
  };
}

test("parseInvoiceListTab defaults to open and rejects unknown tabs", () => {
  assert.equal(parseInvoiceListTab(undefined), "open");
  assert.equal(parseInvoiceListTab("overdue"), "overdue");
  assert.equal(parseInvoiceListTab("nonsense"), "open");
  assert.equal(parseInvoiceListTab(["paid", "open"]), "paid");
});

test("tab filters use only existing queue-backend predicates", () => {
  // Open = sent and still owed; drafts are not "owed" and stay out.
  assert.deepEqual(invoiceTabQueueParams("open"), {
    status: "sent,viewed,partially_paid,overdue",
    unpaid: true,
  });
  assert.deepEqual(invoiceTabQueueParams("overdue"), { overdue: true });
  assert.deepEqual(invoiceTabQueueParams("drafts"), { status: "draft" });
  assert.deepEqual(invoiceTabQueueParams("paid"), { status: "paid" });
  assert.deepEqual(invoiceTabQueueParams("all"), {});
});

test("overdue + partially paid shows both facts, not just Overdue", () => {
  const row = presentInvoiceRow(
    item({ status: "sent", paidAmount: 200, balanceDue: 770, dueDate: "2026-12-01T00:00:00.000Z" }),
    NOW,
  );
  assert.equal(row.displayStatus, "overdue");
  assert.equal(row.statusNote, "Partially paid");
  assert.equal(row.balanceLabel, "Balance due");
  assert.equal(row.isOverdue, true);
  assert.equal(row.paidPercent, 21);
});

test("draft is never presented as money owed", () => {
  const row = presentInvoiceRow(
    item({ status: "draft", dueDate: "2026-12-01T00:00:00.000Z" }),
    NOW,
  );
  assert.equal(row.displayStatus, "draft");
  assert.equal(row.statusNote, "Not sent yet");
  assert.equal(row.balanceLabel, "Draft total");
  assert.equal(row.isOverdue, false);
});

test("settled by payments reads paid even before the status flips", () => {
  const row = presentInvoiceRow(item({ status: "sent", paidAmount: 970, balanceDue: 0 }), NOW);
  assert.equal(row.displayStatus, "paid");
  assert.equal(row.balanceLabel, "Paid in full");
  assert.equal(row.paidPercent, 100);
});

test("mark-paid without a payment row says so instead of implying one", () => {
  const row = presentInvoiceRow(item({ status: "paid", paidAmount: 0, balanceDue: 0 }), NOW);
  assert.equal(row.displayStatus, "paid");
  assert.equal(row.statusNote, "Marked paid — no payment recorded");
});

test("voided rows carry no balance label or progress", () => {
  const row = presentInvoiceRow(item({ status: "void", balanceDue: 970 }), NOW);
  assert.equal(row.displayStatus, "voided");
  assert.equal(row.balanceLabel, "Voided total");
  assert.equal(row.isOverdue, false);
});

test("page summary is cent-exact and excludes voided rows", () => {
  const summary = summarizeInvoicePage(
    [
      item({ id: "a", amount: 100.1, paidAmount: 0.2, balanceDue: 99.9, dueDate: "2026-12-01T00:00:00.000Z" }),
      item({ id: "b", amount: 50, paidAmount: 50, balanceDue: 0, status: "paid" }),
      item({ id: "c", amount: 999, paidAmount: 0, balanceDue: 999, status: "voided" }),
    ],
    NOW,
  );
  assert.equal(summary.count, 3);
  assert.equal(summary.balanceDueCents, 9990);
  assert.equal(summary.paidCents, 5020);
  assert.equal(summary.overdueCount, 1);
});

test("payment history sorts newest first without mutating the payload", () => {
  const payments = [
    { id: "p1", amount: 200, paymentDate: "2026-12-14T00:00:00.000Z", method: "cash", createdAt: "2026-12-14T18:00:00.000Z" },
    { id: "p2", amount: 300, paymentDate: "2026-12-20T00:00:00.000Z", method: "check", createdAt: "2026-12-20T18:00:00.000Z" },
    { id: "p3", amount: 100, paymentDate: "2026-12-20T00:00:00.000Z", method: "cash", createdAt: "2026-12-21T09:00:00.000Z" },
  ];
  assert.deepEqual(
    sortPaymentHistory(payments).map((payment) => payment.id),
    ["p3", "p2", "p1"],
  );
  assert.deepEqual(
    payments.map((payment) => payment.id),
    ["p1", "p2", "p3"],
  );
});

test("payment method labels are readable and unknown methods pass through", () => {
  assert.equal(paymentMethodLabel("cash"), "Cash");
  assert.equal(paymentMethodLabel("credit_card"), "Credit card");
  assert.equal(paymentMethodLabel("ach"), "ACH / bank transfer");
  assert.equal(paymentMethodLabel("money_order"), "Money Order");
  assert.equal(paymentMethodLabel(""), "Payment");
});

test("recorded total vs paid-to-date gap is flagged, not hidden", () => {
  const payments = [
    { id: "p1", amount: 200, paymentDate: "2026-12-14T00:00:00.000Z", method: "cash", createdAt: "2026-12-14T18:00:00.000Z" },
  ];
  assert.deepEqual(summarizePaymentHistory(payments, 200), {
    count: 1,
    recordedTotalCents: 20000,
    differsFromPaidToDate: false,
  });
  // A succeeded refund reduced paid-to-date below the recorded rows.
  assert.equal(summarizePaymentHistory(payments, 150).differsFromPaidToDate, true);
  // Mark-paid without a payment row: paid-to-date with no history.
  assert.equal(summarizePaymentHistory([], 970).differsFromPaidToDate, true);
});
