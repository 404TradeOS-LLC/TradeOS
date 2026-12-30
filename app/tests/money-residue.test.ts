import {
  MoneyReportsService,
  assertBankSyncProviderConfigured,
  assertMoneySurfaceEnabled,
  buildMoneyReport,
  getBankSyncStatus,
  isBankSyncEnabled,
  isMoneyReportsEnabled,
  isReceiptOcrIntakeEnabled,
  parseReceiptOcrText,
  type ReportExpenseRow,
  type ReportPaymentRow,
} from "../modules/money/service";
import {
  bankSyncActionSchema,
  moneyReportQuerySchema,
  receiptOcrIntakeSchema,
} from "../backend/controllers/money.controller";

const ORG = "org-1";
const expense = (over: Partial<ReportExpenseRow> = {}): ReportExpenseRow => ({
  orgId: ORG, amountCents: 1000, category: "material", vendor: "ABC Supply",
  paymentResponsibility: "contractor", receiptStoragePath: "org/job/receipt-x.png",
  incurredOn: new Date(Date.UTC(2026, 11, 2)), voidedAt: null, ...over,
});
const payment = (over: Partial<ReportPaymentRow> = {}): ReportPaymentRow => ({
  orgId: ORG, amount: "250.00", method: "cash", status: "recorded",
  paymentDate: new Date(Date.UTC(2026, 11, 3)), ...over,
});

describe("money flags are dark by default", () => {
  it("only the exact string 'true' enables a surface", () => {
    for (const env of [{}, { MONEY_REPORTS_ENABLED: "1" }, { MONEY_REPORTS_ENABLED: "TRUE" }]) {
      expect(isMoneyReportsEnabled(env)).toBe(false);
    }
    expect(isMoneyReportsEnabled({ MONEY_REPORTS_ENABLED: "true" })).toBe(true);
    expect(isReceiptOcrIntakeEnabled({})).toBe(false);
    expect(isBankSyncEnabled({ BANK_SYNC_ENABLED: "yes" })).toBe(false);
  });
  it("a dark surface answers 404", () => {
    expect(() => assertMoneySurfaceEnabled(false)).toThrow(
      expect.objectContaining({ statusCode: 404 }),
    );
    expect(() => assertMoneySurfaceEnabled(true)).not.toThrow();
  });
});

describe("buildMoneyReport", () => {
  it("aggregates existing expenses/payments and never claims profit", () => {
    const report = buildMoneyReport({
      orgId: ORG, from: "2026-12-01", to: "2026-12-31",
      expenses: [
        expense(),
        expense({ amountCents: 500, category: "labor", vendor: "", receiptStoragePath: null }),
        expense({ amountCents: 700, paymentResponsibility: "customer" }),
      ],
      payments: [payment(), payment({ amount: 100.5, method: "check" })],
    });
    expect(report.expenses).toMatchObject({
      count: 3, totalCents: 2200, contractorPaidCents: 1500,
      customerPaidCents: 700, withReceiptCount: 2, withoutReceiptCount: 1,
    });
    expect(report.expenses.byVendor[0]).toEqual({ key: "ABC Supply", count: 2, totalCents: 1700 });
    expect(report.expenses.byMonth).toEqual([{ key: "2026-12", count: 3, totalCents: 2200 }]);
    expect(report.paymentsReceived.totalCents).toBe(35050);
    expect(report.profitCents).toBeNull();
  });

  it("drops other-tenant, voided, and non-recorded rows (defense in depth)", () => {
    const report = buildMoneyReport({
      orgId: ORG, from: "2026-12-01", to: "2026-12-31",
      expenses: [
        expense({ orgId: "org-2", amountCents: 99999 }),
        expense({ voidedAt: new Date(), amountCents: 8888 }),
        expense(),
      ],
      payments: [
        payment({ orgId: "org-2", amount: "999.00" }),
        payment({ status: "voided", amount: "888.00" }),
        payment(),
      ],
    });
    expect(report.expenses.totalCents).toBe(1000);
    expect(report.paymentsReceived.totalCents).toBe(25000);
  });
});

describe("MoneyReportsService tenant scoping", () => {
  it("filters every query by orgId, excludes voided/non-recorded, bounds dates", async () => {
    const db = {
      jobExpense: { findMany: jest.fn(async (_args: any) => [expense()]) },
      payment: { findMany: jest.fn(async (_args: any) => [payment()]) },
    };
    const service = new MoneyReportsService(db as never);
    const report = await service.getReport(
      ORG, new Date(Date.UTC(2026, 11, 1)), new Date(Date.UTC(2026, 11, 31)),
    );
    expect(report.expenses.totalCents).toBe(1000);
    const expenseWhere = (db.jobExpense.findMany.mock.calls[0][0] as any).where;
    expect(expenseWhere).toMatchObject({ orgId: ORG, voidedAt: null });
    expect(expenseWhere.incurredOn.lt).toEqual(new Date(Date.UTC(2027, 0, 1)));
    const paymentWhere = (db.payment.findMany.mock.calls[0][0] as any).where;
    expect(paymentWhere).toMatchObject({ orgId: ORG, status: "recorded" });
  });

  it("rejects inverted ranges and fails closed past the row cap", async () => {
    const many = Array.from({ length: 10_001 }, () => expense());
    const db = {
      jobExpense: { findMany: jest.fn(async (_args: any) => many) },
      payment: { findMany: jest.fn(async (_args: any) => [] as ReportPaymentRow[]) },
    };
    const service = new MoneyReportsService(db as never);
    await expect(service.getReport(
      ORG, new Date(Date.UTC(2026, 11, 31)), new Date(Date.UTC(2026, 11, 1)),
    )).rejects.toMatchObject({ statusCode: 400 });
    await expect(service.getReport(
      ORG, new Date(Date.UTC(2026, 11, 1)), new Date(Date.UTC(2026, 11, 31)),
    )).rejects.toMatchObject({ statusCode: 422 });
  });
});

describe("parseReceiptOcrText", () => {
  it("parses a review draft and creates nothing", () => {
    const draft = parseReceiptOcrText([
      "Jones and Sons", "12/02/2026", "Shingles 40.00", "Subtotal 40.00",
      "Tax 2.80", "TOTAL $42.80",
    ].join("\n"));
    expect(draft).toMatchObject({
      requiresHumanReview: true, createsExpense: false, vendor: "Jones and Sons",
      incurredOn: "2026-12-02", totalCents: 4280, taxCents: 280, subtotalCents: 4000,
    });
    expect(draft.warnings).toEqual([]);
  });

  it("warns instead of inventing missing or inconsistent fields", () => {
    const draft = parseReceiptOcrText("Subtotal 10.00\nTax 1.00\nTotal 99.00");
    expect(draft.vendor).toBeNull();
    expect(draft.incurredOn).toBeNull();
    expect(draft.warnings.join(" ")).toMatch(/does not equal/);
    expect(parseReceiptOcrText("no numbers here").totalCents).toBeNull();
    expect(
      parseReceiptOcrText("Store\nTotal 42.80\nTotal savings 5.00").totalCents,
    ).toBe(4280);
    expect(parseReceiptOcrText("Store\nTotal -5.00").warnings.join(" ")).toMatch(/not positive/);
  });
});

describe("bank sync scaffold fails closed", () => {
  it("reports no provider and accepts no credentials, flag on or off", () => {
    expect(getBankSyncStatus({})).toMatchObject({
      enabled: false, providerConfigured: false, credentialsAccepted: false,
      moneyMovement: false, status: "disabled",
    });
    expect(getBankSyncStatus({ BANK_SYNC_ENABLED: "true" }).status)
      .toBe("provider_not_configured");
    expect(() => assertBankSyncProviderConfigured()).toThrow(
      expect.objectContaining({ statusCode: 503 }),
    );
  });
  it("rejects credential-shaped bodies and unknown fields everywhere", () => {
    expect(() => bankSyncActionSchema.parse({ username: "x", password: "y" })).toThrow();
    expect(bankSyncActionSchema.parse({})).toEqual({});
    expect(() => receiptOcrIntakeSchema.parse({ imageUrl: "https://x" })).toThrow();
    expect(() => moneyReportQuerySchema.parse({ from: "2026-02-30" })).toThrow();
    expect(() => moneyReportQuerySchema.parse({ orgId: "org-2" })).toThrow();
  });
});

describe("parseReceiptOcrText provider-free improvements (Dec 30)", () => {
  it("reads tax amount after a rate, named dates, tender and masked card", () => {
    const draft = parseReceiptOcrText([
      "MENARDS #3312", "1234 Wabash Ave", "Dec 2, 2026 4:15 PM",
      "Lumber 40.00", "Subtotal 40.00", "Sales Tax 7.00% 2.80",
      "Amount Paid $42.80", "VISA ****1234",
    ].join("\n"));
    expect(draft).toMatchObject({
      vendor: "MENARDS", incurredOn: "2026-12-02", totalCents: 4280,
      taxCents: 280, subtotalCents: 4000, paymentMethod: "visa", cardLast4: "1234",
    });
    expect(draft.warnings).toEqual([]);
  });

  it("normalizes OCR digit confusions and derives subtotal with a warning", () => {
    const draft = parseReceiptOcrText("Jones and Sons\n12-02-26\nTax 2.8O\nTOTAL $42.80");
    expect(draft).toMatchObject({ incurredOn: "2026-12-02", taxCents: 280, subtotalCents: 4000 });
    expect(draft.warnings.join(" ")).toMatch(/derived/);
  });

  it("falls back to largest amount at medium confidence, warned", () => {
    const draft = parseReceiptOcrText("Shell\nFuel 45.10\nCoffee 2.00");
    expect(draft.totalCents).toBe(4510);
    expect(draft.confidence.totalCents).toBe("medium");
    expect(draft.warnings.join(" ")).toMatch(/largest amount/);
  });
});

describe("parseReceiptOcrText bot-review regressions (PR #1778)", () => {
  it("split-tender footers do not overwrite the purchase total", () => {
    const draft = parseReceiptOcrText("Store\nTotal 100.00\nCash Total 40.00\nCard Total 60.00");
    expect(draft.totalCents).toBe(10000);
  });
  it("a trailing tax rate is not the tax amount", () => {
    const draft = parseReceiptOcrText("Store\nSubtotal 40.00\nSales Tax $2.80 (7.00%)\nTotal 42.80");
    expect(draft.taxCents).toBe(280);
  });
  it("a merchant name containing 'Store' is still the vendor", () => {
    const draft = parseReceiptOcrText("The Container Store\n12/02/2026\nTOTAL 42.80\nVISA ****1234");
    expect(draft.vendor).toBe("The Container Store");
  });
});

describe("parseReceiptOcrText CodeRabbit regressions (PR #1778)", () => {
  it("spaced percent rate is not the tax amount", () => {
    expect(parseReceiptOcrText("Store\nTax 2.80 (7.00 %)\nTotal 42.80").taxCents).toBe(280);
  });
  it("an invalid date candidate does not shadow the real date", () => {
    expect(parseReceiptOcrText("Order 12-34-56\n12/02/2026\nTOTAL 42.80").incurredOn)
      .toBe("2026-12-02");
  });
  it("merchant names starting with Store are kept", () => {
    expect(parseReceiptOcrText("Store Supply Warehouse\n12/02/2026\nTOTAL 42.80").vendor)
      .toBe("Store Supply Warehouse");
  });
  it("accepted-card footers do not override the cash tender", () => {
    const draft = parseReceiptOcrText(
      "Store\nTOTAL 42.80\nCash 50.00\nChange 7.20\nWe accept VISA and Mastercard",
    );
    expect(draft.paymentMethod).toBe("cash");
  });
});
