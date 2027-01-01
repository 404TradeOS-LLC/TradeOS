import {
  computeInvoiceBalanceCents,
  deriveInvoicePaymentStatus,
  dollarsToCentsExact,
} from "../modules/invoices/balance";
import { calculateInvoiceFinancials } from "../modules/invoices/presentation";
import { BILLING_BALANCE_FIXTURES } from "./fixtures/billing-balance-fixtures";

/**
 * Office = portal on every shared fixture: presentation (office),
 * computeInvoiceBalanceCents (portal charge balance), and
 * deriveInvoicePaymentStatus (portal status recompute) must agree.
 * Queue SQL mirrors the same clamping (pinned in
 * invoices.queue.paid-balance.test.ts).
 */
describe("shared billing balance fixtures (office = portal)", () => {
  for (const fixture of BILLING_BALANCE_FIXTURES) {
    it(fixture.name, () => {
      const succeededRefundCents = fixture.payments.flatMap((payment) =>
        (payment.refunds ?? [])
          .filter((refund) => refund.status === "succeeded")
          .map((refund) => refund.amountCents),
      );
      const balance = computeInvoiceBalanceCents({
        amountCents: dollarsToCentsExact(fixture.amount),
        recordedPaymentCents: fixture.payments.map((payment) => dollarsToCentsExact(payment.amount)),
        succeededRefundCents,
        status: fixture.status,
      });
      expect(balance.paidCents).toBe(fixture.expectedPaidCents);
      expect(balance.balanceCents).toBe(fixture.expectedBalanceCents);
      expect(deriveInvoicePaymentStatus(dollarsToCentsExact(fixture.amount), balance.netPaidCents)).toBe(
        fixture.expectedDerivedStatus,
      );

      const office = calculateInvoiceFinancials(fixture.amount, fixture.status, fixture.payments);
      expect(Math.round(office.paidAmount * 100)).toBe(fixture.expectedPaidCents);
      expect(Math.round(office.balanceDue * 100)).toBe(fixture.expectedBalanceCents);
    });
  }
});
