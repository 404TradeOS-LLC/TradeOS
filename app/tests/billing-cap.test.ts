import {
  dollarsToBillingCents,
  evaluateBillingCap,
  formatBillingCents,
} from "../domain/billingCap";

describe("cumulative billing cap math", () => {
  it("converts dollars to cents cent-exactly, including Decimal-like values", () => {
    expect(dollarsToBillingCents(1200)).toBe(120000);
    expect(dollarsToBillingCents("100.01")).toBe(10001);
    expect(dollarsToBillingCents({ toString: () => "970.00" })).toBe(97000);
    expect(dollarsToBillingCents("-65.50")).toBe(-6550);
    expect(dollarsToBillingCents("0.005")).toBe(1);
    expect(dollarsToBillingCents(null)).toBeNull();
    expect(dollarsToBillingCents("not money")).toBeNull();
    expect(dollarsToBillingCents(Number.NaN)).toBeNull();
  });

  it("caps progress + full at the basis: 50% then full is 50% over", () => {
    const evaluation = evaluateBillingCap({
      basis: { kind: "estimate_total", amountCents: 120000 },
      approvedChangeOrderCents: 0,
      priorBilledCents: 60000,
      invoiceCents: 120000,
    });
    expect(evaluation.withinCap).toBe(false);
    expect(evaluation.capCents).toBe(120000);
    expect(evaluation.cumulativeCents).toBe(180000);
    expect(evaluation.remainingBeforeCents).toBe(60000);
    expect(evaluation.overageCents).toBe(60000);
  });

  it("approved change orders raise the cap; a deductive one lowers it", () => {
    const raised = evaluateBillingCap({
      basis: { kind: "contract", amountCents: 120000 },
      approvedChangeOrderCents: 20000,
      priorBilledCents: 120000,
      invoiceCents: 20000,
    });
    expect(raised.withinCap).toBe(true);
    expect(raised.capCents).toBe(140000);

    const lowered = evaluateBillingCap({
      basis: { kind: "contract", amountCents: 120000 },
      approvedChangeOrderCents: -10000,
      priorBilledCents: 0,
      invoiceCents: 120000,
    });
    expect(lowered.withinCap).toBe(false);
    expect(lowered.overageCents).toBe(10000);
  });

  it("is cent-exact at the boundary: exactly at cap passes, one cent over fails", () => {
    const atCap = evaluateBillingCap({
      basis: { kind: "estimate_stated_total", amountCents: 10001 },
      approvedChangeOrderCents: 0,
      priorBilledCents: 5001,
      invoiceCents: 5000,
    });
    expect(atCap.withinCap).toBe(true);
    expect(atCap.overageCents).toBe(0);

    const oneCentOver = evaluateBillingCap({
      basis: { kind: "estimate_stated_total", amountCents: 10001 },
      approvedChangeOrderCents: 0,
      priorBilledCents: 5002,
      invoiceCents: 5000,
    });
    expect(oneCentOver.withinCap).toBe(false);
    expect(oneCentOver.overageCents).toBe(1);
  });

  it("formats cents for cap messages", () => {
    expect(formatBillingCents(123456)).toBe("$1,234.56");
    expect(formatBillingCents(1)).toBe("$0.01");
    expect(formatBillingCents(-6550)).toBe("-$65.50");
  });
});
