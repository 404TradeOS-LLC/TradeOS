import {
  deriveSchedule,
  displayDollars,
  dollarsToCents,
  legacyScheduleToRows,
  percentRowCents,
} from "../modules/payment-terms/math";

describe("S102 schedule math", () => {
  it("derives the $7,105.07 worked example cent-exact (spec §4)", () => {
    const derived = deriveSchedule(710507, {
      rows: [
        { kind: "deposit", label: "Deposit", basis: "percent", percentBp: 3000, dueTrigger: "on_acceptance" },
        { kind: "milestone", label: "Progress", basis: "percent", percentBp: 4000, dueTrigger: "on_job_start" },
        { kind: "final", label: "Balance on completion", basis: "remainder", dueTrigger: "on_completion" },
      ],
    });
    expect(derived.rows.map((row) => row.amountCents)).toEqual([213152, 284203, 213152]);
    expect(derived.rows.reduce((sum, row) => sum + row.amountCents, 0)).toBe(710507);
    // Portal rounded display may appear ±$1 off; accepted per 2026-12-21.
    expect(derived.rows.map((row) => displayDollars(row.amountCents))).toEqual([2132, 2842, 2132]);
    expect(displayDollars(derived.totalCents)).toBe(7105);
  });

  it("rounds half-up at .5 cent boundaries in integer arithmetic", () => {
    expect(percentRowCents(100001, 5000)).toBe(50001); // 50000.5 -> 50001
    expect(percentRowCents(710507, 3000)).toBe(213152); // 213152.1 -> 213152
    expect(percentRowCents(710507, 4000)).toBe(284203); // 284202.8 -> 284203
    expect(displayDollars(150)).toBe(2);
    expect(displayDollars(149)).toBe(1);
    expect(displayDollars(-150)).toBe(-2);
  });

  it("supports fixed deposit + percent + remainder mixed schedules", () => {
    const derived = deriveSchedule(1000000, {
      rows: [
        { kind: "deposit", label: "Deposit", basis: "fixed", fixedCents: 250000 },
        { label: "Progress", basis: "percent", percentBp: 5000 },
        { kind: "final", label: "Balance", basis: "remainder" },
      ],
    });
    expect(derived.rows.map((row) => row.amountCents)).toEqual([250000, 500000, 250000]);
    expect(derived.rows[0].dueTrigger).toBe("on_acceptance");
  });

  it("refuses a sum mismatch with SCHEDULE_SUM_MISMATCH and the delta named", () => {
    let error: { statusCode?: number; message?: string; details?: { code?: string; deltaCents?: number } } = {};
    try {
      deriveSchedule(1000000, {
        rows: [
          { kind: "deposit", label: "Deposit", basis: "fixed", fixedCents: 250000 },
          { label: "Progress", basis: "percent", percentBp: 5000 },
        ],
      });
    } catch (caught) {
      error = caught as typeof error;
    }
    expect(error.statusCode).toBe(400);
    expect(error.details?.code).toBe("SCHEDULE_SUM_MISMATCH");
    expect(error.details?.deltaCents).toBe(250000);
    expect(error.message).toContain("$2,500.00 unallocated");
  });

  it("refuses over-allocation and a non-positive remainder", () => {
    expect(() =>
      deriveSchedule(100000, {
        rows: [
          { label: "A", basis: "percent", percentBp: 6000 },
          { label: "B", basis: "percent", percentBp: 6000 },
        ],
      }),
    ).toThrow(/over-allocated/);
    expect(() =>
      deriveSchedule(100000, {
        rows: [
          { label: "A", basis: "fixed", fixedCents: 100000 },
          { label: "Balance", basis: "remainder" },
        ],
      }),
    ).toThrow(/Schedule totals/);
  });

  it("requires a positive final price (range-only proposals refused)", () => {
    let code: string | undefined;
    try {
      deriveSchedule(null, { rows: [{ label: "All", basis: "percent", percentBp: 10000 }] });
    } catch (caught) {
      code = (caught as { details?: { code?: string } }).details?.code;
    }
    expect(code).toBe("SCHEDULE_REQUIRES_FINAL_PRICE");
    expect(() => deriveSchedule(0, { rows: [{ label: "All", basis: "remainder" }] })).toThrow(
      /Set a final price/,
    );
  });

  it("enforces row shape: one deposit first, remainder last, 1-12 rows, labels", () => {
    expect(() =>
      deriveSchedule(100000, {
        rows: [
          { label: "A", basis: "percent", percentBp: 5000 },
          { kind: "deposit", label: "Deposit", basis: "percent", percentBp: 5000 },
        ],
      }),
    ).toThrow(/deposit must be the first/);
    expect(() =>
      deriveSchedule(100000, {
        rows: [
          { label: "Balance", basis: "remainder" },
          { label: "A", basis: "percent", percentBp: 5000 },
        ],
      }),
    ).toThrow(/remainder \(balance\) row must be the last/);
    expect(() => deriveSchedule(100000, { rows: [] })).toThrow(/1-12 rows/);
    expect(() =>
      deriveSchedule(100000, { rows: [{ label: " ", basis: "remainder" }] }),
    ).toThrow(/label/);
    expect(() =>
      deriveSchedule(100000, {
        rows: [{ label: "A", basis: "percent", percentBp: 5000, fixedCents: 10 }],
      }),
    ).toThrow(/both percent and fixed/);
  });

  it("validates due triggers and fixed dates", () => {
    expect(() =>
      deriveSchedule(100000, {
        rows: [{ label: "A", basis: "remainder", dueTrigger: "fixed_date" }],
      }),
    ).toThrow(/needs a due date/);
    const derived = deriveSchedule(100000, {
      rows: [{ label: "A", basis: "remainder", dueTrigger: "fixed_date", dueDate: "2027-01-15" }],
    });
    expect(derived.rows[0].dueDate).toBe("2027-01-15");
    expect(() =>
      deriveSchedule(100000, {
        rows: [{ label: "A", basis: "remainder", dueTrigger: "manual", dueDate: "2027-01-15" }],
      }),
    ).toThrow(/only carry a due date/);
  });

  it("warns above a 50% deposit without capping it (D3)", () => {
    const derived = deriveSchedule(100000, {
      rows: [
        { kind: "deposit", label: "Deposit", basis: "percent", percentBp: 6000 },
        { kind: "final", label: "Balance", basis: "remainder" },
      ],
    });
    expect(derived.depositWarning).toBe(true);
    const at50 = deriveSchedule(100000, {
      rows: [
        { kind: "deposit", label: "Deposit", basis: "percent", percentBp: 5000 },
        { kind: "final", label: "Balance", basis: "remainder" },
      ],
    });
    expect(at50.depositWarning).toBe(false);
  });

  it("converts legacy percent schedules and refuses non-100% legacy totals", () => {
    const rows = legacyScheduleToRows([
      { label: "Deposit to schedule", amountPercent: 30, notes: "Due at acceptance." },
      { label: "Due on completion", amountPercent: 70 },
    ]);
    expect(rows?.[0]).toMatchObject({ kind: "deposit", basis: "percent", percentBp: 3000, dueTrigger: "on_acceptance" });
    expect(rows?.[1]).toMatchObject({ kind: "final", basis: "remainder" });
    const derived = deriveSchedule(710507, { rows: rows ?? [] });
    expect(derived.rows.reduce((sum, row) => sum + row.amountCents, 0)).toBe(710507);
    const broken = legacyScheduleToRows([{ label: "Deposit", amountPercent: 50 }]);
    expect(() => deriveSchedule(100000, { rows: broken ?? [] })).toThrow(/unallocated/);
    expect(legacyScheduleToRows(null)).toBeNull();
    expect(legacyScheduleToRows([])).toBeNull();
  });

  it("converts decimal dollars to cents without float drift", () => {
    expect(dollarsToCents("7105.07")).toBe(710507);
    expect(dollarsToCents(7105.07)).toBe(710507);
    expect(dollarsToCents({ toString: () => "0.005" })).toBe(1);
    expect(dollarsToCents(null)).toBeNull();
    expect(dollarsToCents("abc")).toBeNull();
  });
});
