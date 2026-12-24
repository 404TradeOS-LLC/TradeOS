import {
  frozenPaymentScheduleRows,
  latestFrozenPaymentTerms,
} from "../modules/payment-terms/snapshot";

const frozenPackage = {
  totalCents: 710507,
  paymentTermsNote: "Deposit due on signing.",
  rows: [
    {
      sortOrder: 0,
      kind: "deposit",
      label: "Deposit",
      basis: "percent",
      percentBp: 3000,
      fixedCents: null,
      amountCents: 213152,
      dueTrigger: "on_acceptance",
      dueDate: null,
      notes: null,
    },
    {
      sortOrder: 1,
      kind: "final",
      label: "Balance on completion",
      basis: "remainder",
      percentBp: null,
      fixedCents: null,
      amountCents: 497355,
      dueTrigger: "on_completion",
      dueDate: null,
      notes: "Due at walkthrough.",
    },
  ],
};

describe("S102 frozen payment-terms snapshot", () => {
  it("uses the latest gated package and ignores viewed/declined events", () => {
    const state = latestFrozenPaymentTerms(
      [
        { metadata: { newStatus: "viewed" } },
        { metadataJson: { paymentTerms: frozenPackage } },
        {
          metadataJson: {
            paymentTerms: {
              ...frozenPackage,
              rows: frozenPackage.rows.map((row) => ({ ...row, label: "Old terms" })),
            },
          },
        },
      ],
      "proposal-1",
    );

    expect(state.found).toBe(true);
    expect(state.terms?.proposalId).toBe("proposal-1");
    expect(state.terms?.totalCents).toBe(710507);
    expect(state.terms?.rows.map((row) => row.amountCents)).toEqual([213152, 497355]);
    expect(state.terms?.depositWarning).toBe(false);
    expect(frozenPaymentScheduleRows(state.terms)).toEqual([
      expect.objectContaining({ label: "Deposit", amountCents: 213152, dueTrigger: "on_acceptance" }),
      expect.objectContaining({ label: "Balance on completion", amountCents: 497355 }),
    ]);
  });

  it("distinguishes frozen-no-terms from a legacy proposal with no freeze", () => {
    expect(latestFrozenPaymentTerms([{ metadata: { paymentTerms: null } }], "p")).toEqual({
      found: true,
      terms: null,
    });
    expect(latestFrozenPaymentTerms([{ metadata: { newStatus: "sent" } }], "p")).toEqual({
      found: false,
      terms: null,
    });
    expect(latestFrozenPaymentTerms([], "p")).toEqual({ found: false, terms: null });
  });

  it("suppresses malformed or non-summing frozen packages instead of leaking live edits", () => {
    const malformed = latestFrozenPaymentTerms(
      [
        {
          metadata: {
            paymentTerms: {
              ...frozenPackage,
              rows: frozenPackage.rows.map((row, index) =>
                index === 1 ? { ...row, amountCents: row.amountCents + 1 } : row,
              ),
            },
          },
        },
      ],
      "proposal-1",
    );
    expect(malformed).toEqual({ found: true, terms: null, malformed: true });
    expect(frozenPaymentScheduleRows(malformed.terms)).toEqual([]);
  });

  it("derives the >50% deposit warning from frozen cents", () => {
    const state = latestFrozenPaymentTerms(
      [
        {
          metadata: {
            paymentTerms: {
              totalCents: 100000,
              paymentTermsNote: null,
              rows: [
                { ...frozenPackage.rows[0], percentBp: 6000, amountCents: 60000 },
                { ...frozenPackage.rows[1], amountCents: 40000 },
              ],
            },
          },
        },
      ],
      "proposal-1",
    );
    expect(state.terms?.depositWarning).toBe(true);
  });
});
