/**
 * Strict Zod money routers (whole-app audit Dec 27, lane 03 finding 3
 * + lane 06 F8/F14).
 *
 * Money-router body/query schemas reject unknown keys instead of
 * silently stripping them (the drift class behind the settings
 * partial-PATCH and stated-total gaps), body money fields are real
 * cent-exact numbers (no string/boolean/null coercion, no fractional
 * cents, no negatives), and the invoice lineTotal the web progress
 * scaler sends is accepted and verified instead of stripped.
 * Valid first-party payloads parse unchanged.
 */
import { invoiceCreateSchema, invoiceListQueueQuerySchema, invoiceUpdateSchema } from "../backend/controllers/invoices.controller";
import {
  proposalCreateAllowanceSchema,
  proposalCreateSchema,
  proposalListQueueQuerySchema,
  proposalUpdateAllowanceSchema,
  proposalUpdateSchema,
} from "../backend/controllers/proposals.controller";
import {
  estimateAddLineItemSchema,
  estimateCreateSchema,
  estimateListQueueQuerySchema,
  estimatePricingModeSchema,
  estimateUpdateLineItemSchema,
  estimateUpdateSchema,
} from "../backend/controllers/estimateEngine.controller";
import {
  changeOrderAddLineItemSchema,
  changeOrderCreateSchema,
  changeOrderUpdateSchema,
} from "../backend/controllers/changeOrders.controller";
import { contractCreateSchema, contractSignSchema } from "../backend/controllers/contracts.controller";
import { paymentRecordSchema } from "../backend/controllers/crm.controller";
import { createExpenseSchema, expenseReceiptSchema, updateExpenseSchema } from "../backend/controllers/expenses.controller";
import {
  portalAcceptProposalSchema,
  portalContractSignSchema,
  portalDeclineProposalSchema,
} from "../backend/controllers/customerPortal.controller";

const guid = "3f6b2f2e-6f2a-4c1e-9a1a-0123456789ab";
const line = { description: "Drywall", quantity: 2, unitOfMeasure: "each", unitPrice: 10.5 };

describe("invoices", () => {
  it("accepts a valid manual progress payload including residual lineTotal (F8)", () => {
    // 3 x $0.01 at 50%: scaled qty 0.5, lineTotals $0.01/$0.01/$0.00
    // after the residual lands on the largest line; sum $0.02 foots.
    const parsed = invoiceCreateSchema.parse({
      projectId: guid,
      type: "progress",
      percentComplete: 50,
      lineItems: [
        { description: "A", quantity: 0.5, unitOfMeasure: "each", unitPrice: 0.01, lineTotal: 0.01 },
        { description: "B", quantity: 0.5, unitOfMeasure: "each", unitPrice: 0.01, lineTotal: 0.01 },
        { description: "C", quantity: 0.5, unitOfMeasure: "each", unitPrice: 0.01, lineTotal: 0 },
      ],
    });
    expect(parsed.lineItems?.map((l) => l.lineTotal)).toEqual([0.01, 0.01, 0]);
  });

  it("rejects unknown keys at every level", () => {
    expect(() => invoiceCreateSchema.parse({ projectId: guid, amount: 100 })).toThrow();
    expect(() => invoiceCreateSchema.parse({ projectId: guid, lineItems: [{ ...line, discount: 5 }] })).toThrow();
    expect(() => invoiceUpdateSchema.parse({ notes: "x", status: "paid" })).toThrow();
    expect(() => invoiceListQueueQuerySchema.parse({ status: "sent", orgId: guid })).toThrow();
  });

  it("rejects wrong types instead of coercing them into money", () => {
    for (const unitPrice of ["10.50", true, null, ""]) {
      expect(() => invoiceCreateSchema.parse({ projectId: guid, lineItems: [{ ...line, unitPrice }] })).toThrow();
    }
    expect(() => invoiceCreateSchema.parse({ projectId: guid, percentComplete: "50" })).toThrow();
    expect(() => invoiceCreateSchema.parse({ projectId: guid, lineItems: [{ ...line, quantity: "2" }] })).toThrow();
  });

  it("rejects negative and fractional-cent amounts", () => {
    expect(() => invoiceCreateSchema.parse({ projectId: guid, lineItems: [{ ...line, unitPrice: -1 }] })).toThrow();
    expect(() => invoiceCreateSchema.parse({ projectId: guid, lineItems: [{ ...line, unitPrice: 10.005 }] })).toThrow();
    expect(() => invoiceCreateSchema.parse({ projectId: guid, lineItems: [{ ...line, quantity: 0 }] })).toThrow();
    expect(() => invoiceCreateSchema.parse({ projectId: guid, lineItems: [{ ...line, lineTotal: -21 }] })).toThrow();
  });

  it("rejects a lineTotal that does not match quantity x unitPrice beyond rounding", () => {
    expect(() =>
      invoiceCreateSchema.parse({ projectId: guid, lineItems: [{ ...line, lineTotal: 1 }] }),
    ).toThrow(/lineTotal/);
  });

  it("accepts progress-scaler residual distributed across multiple lines", () => {
    // 10 x (0.1 x $10.03): products $1.003 each, cent-rounded $1.00,
    // $0.03 residual distributed as +$0.01 on three lines.
    const lines = Array.from({ length: 10 }, (_, i) => ({
      description: `L${i}`,
      quantity: 0.1,
      unitOfMeasure: "each",
      unitPrice: 10.03,
      lineTotal: i < 3 ? 1.01 : 1.0,
    }));
    expect(invoiceCreateSchema.parse({ projectId: guid, lineItems: lines }).lineItems).toHaveLength(10);
  });

  it("rejects many lines each deviating within the per-line bound in aggregate", () => {
    const lines = Array.from({ length: 100 }, (_, i) => ({
      description: `L${i}`,
      quantity: 1,
      unitOfMeasure: "each",
      unitPrice: 1,
      lineTotal: 0,
    }));
    expect(() => invoiceCreateSchema.parse({ projectId: guid, lineItems: lines })).toThrow(/lineTotal/);
  });

  it("accepts valid queue query and update payloads", () => {
    expect(invoiceListQueueQuerySchema.parse({ status: "sent,overdue", limit: "10" }).limit).toBe(10);
    expect(invoiceUpdateSchema.parse({ lineItems: [line], dueDate: null, notes: null }).lineItems).toHaveLength(1);
    expect(() => invoiceUpdateSchema.parse({ lineItems: [] })).toThrow();
  });
});

describe("payments (crm)", () => {
  const payment = { amount: 200, paymentDate: "2026-07-01T00:00:00.000Z", method: "cash" };
  it("accepts a valid cent-exact payment", () => {
    expect(paymentRecordSchema.parse(payment).amount).toBe(200);
    expect(paymentRecordSchema.parse({ ...payment, amount: 200.01 }).amount).toBe(200.01);
  });
  it("rejects sub-cent, negative, zero, string, and unknown-key payments (F8)", () => {
    expect(() => paymentRecordSchema.parse({ ...payment, amount: 200.005 })).toThrow();
    expect(() => paymentRecordSchema.parse({ ...payment, amount: -5 })).toThrow();
    expect(() => paymentRecordSchema.parse({ ...payment, amount: 0 })).toThrow();
    expect(() => paymentRecordSchema.parse({ ...payment, amount: "200" })).toThrow();
    expect(() => paymentRecordSchema.parse({ ...payment, invoiceId: guid })).toThrow();
  });
});

describe("proposals", () => {
  it("accepts valid create/update payloads", () => {
    expect(proposalCreateSchema.parse({ projectId: guid, finalPrice: 970 }).finalPrice).toBe(970);
    expect(proposalUpdateSchema.parse({ priceLow: 900, priceHigh: 1000, finalPrice: null }).priceLow).toBe(900);
    expect(proposalListQueueQuerySchema.parse({ sent: "true" }).sent).toBe(true);
  });
  it("accepts cent-exact prices at Decimal(14,2) scale", () => {
    expect(proposalUpdateSchema.parse({ finalPrice: 134218992.83 }).finalPrice).toBe(134218992.83);
    expect(() => proposalUpdateSchema.parse({ finalPrice: 134218992.835 })).toThrow();
  });
  it("rejects unknown keys, negatives, fractional cents, and inverted ranges (F14)", () => {
    expect(() => proposalCreateSchema.parse({ projectId: guid, discount: 10 })).toThrow();
    expect(() => proposalCreateSchema.parse({ projectId: guid, finalPrice: -1 })).toThrow();
    expect(() => proposalUpdateSchema.parse({ finalPrice: 10.005 })).toThrow();
    expect(() => proposalUpdateSchema.parse({ priceLow: 1000, priceHigh: 900 })).toThrow(/priceLow/);
    expect(() => proposalCreateSchema.parse({ finalPrice: 100 })).toThrow(/estimateId/);
    expect(() => proposalListQueueQuerySchema.parse({ bogus: "1" })).toThrow();
  });
  it("allowances are strict and cent-exact", () => {
    expect(proposalCreateAllowanceSchema.parse({ description: "Tile", amount: 125.5 }).amount).toBe(125.5);
    expect(() => proposalCreateAllowanceSchema.parse({ description: "Tile", amount: 125.505 })).toThrow();
    expect(() => proposalUpdateAllowanceSchema.parse({ amount: -1 })).toThrow();
    expect(() => proposalCreateAllowanceSchema.parse({ description: "Tile", amount: 1, note: "x" })).toThrow();
  });
});

describe("estimates", () => {
  it("accepts valid payloads; catalog unitCost may be sub-cent", () => {
    expect(estimateCreateSchema.parse({ projectId: guid }).projectId).toBe(guid);
    const added = estimateAddLineItemSchema.parse({
      description: "Screws", unitOfMeasure: "each", quantity: 100, unitCost: 0.033,
    });
    expect(added.unitCost).toBe(0.033);
    expect(estimateUpdateSchema.parse({ overheadPct: 10, taxPct: 7 }).taxPct).toBe(7);
    expect(estimatePricingModeSchema.parse({ mode: "markup", markupPct: 15 }).markupPct).toBe(15);
    expect(estimateListQueueQuerySchema.parse({ limit: "5" }).limit).toBe(5);
  });
  it("rejects unknown keys and coerced numbers", () => {
    expect(() => estimateCreateSchema.parse({ projectId: guid, markupPct: 10 })).toThrow();
    expect(() => estimateCreateSchema.parse({ projectId: guid, overheadPct: "10" })).toThrow();
    expect(() =>
      estimateAddLineItemSchema.parse({ description: "x", unitOfMeasure: "each", quantity: 1, unitCost: 1, lineTotal: 1 }),
    ).toThrow();
    expect(() => estimateUpdateLineItemSchema.parse({ unitCost: -1 })).toThrow();
    expect(() => estimateUpdateSchema.parse({ markupPct: 10 })).toThrow();
    expect(() => estimatePricingModeSchema.parse({ mode: "markup", markupPct: "15" })).toThrow();
    expect(() => estimateListQueueQuerySchema.parse({ projectId: guid })).toThrow();
  });
});

describe("change orders", () => {
  it("accepts valid payloads", () => {
    expect(changeOrderCreateSchema.parse({ projectId: guid, description: "Add outlet", amount: 250 }).amount).toBe(250);
    expect(changeOrderUpdateSchema.parse({ scheduleImpactDays: null }).scheduleImpactDays).toBeNull();
    expect(changeOrderAddLineItemSchema.parse({ description: "Outlet", quantity: 1, unitCost: 12.345 }).unitCost).toBe(12.345);
    // Credit change orders (S102 D6): signed amount/unitCost accepted.
    expect(changeOrderCreateSchema.parse({ projectId: guid, description: "Credit", amount: -250 }).amount).toBe(-250);
    expect(changeOrderAddLineItemSchema.parse({ description: "Credit", quantity: 1, unitCost: -12.345 }).unitCost).toBe(-12.345);
  });
  it("rejects unknown keys, fractional-cent amount, coerced numbers", () => {
    expect(() => changeOrderCreateSchema.parse({ projectId: guid, description: "x", total: 250 })).toThrow();
    expect(() => changeOrderCreateSchema.parse({ projectId: guid, description: "x", amount: 250.005 })).toThrow();
    expect(() => changeOrderCreateSchema.parse({ projectId: guid, description: "x", amount: "250" })).toThrow();
    expect(() => changeOrderCreateSchema.parse({ projectId: guid, description: "x", scheduleImpactDays: "2" })).toThrow();
    expect(() => changeOrderAddLineItemSchema.parse({ description: "x", quantity: 1, unitCost: "-1" })).toThrow();
  });
});

describe("contracts and portal money surfaces", () => {
  it("accepts valid payloads", () => {
    expect(contractCreateSchema.parse({ proposalId: guid }).proposalId).toBe(guid);
    expect(contractSignSchema.parse({ signerName: "John", signatureDataUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==", customerPresentAttested: true }).signerName).toBe("John");
    expect(portalDeclineProposalSchema.parse({ reason: "Too high" }).reason).toBe("Too high");
    expect(portalContractSignSchema.parse({ signerName: "John" }).signerName).toBe("John");
  });
  it("rejects unknown keys (e.g. a smuggled agreed amount)", () => {
    expect(() => contractCreateSchema.parse({ proposalId: guid, agreedAmount: 1 })).toThrow();
    expect(() => contractSignSchema.parse({ signerName: "John", agreedAmount: 1 })).toThrow();
    expect(() => portalContractSignSchema.parse({ signerName: "John", finalPrice: 1 })).toThrow();
    expect(() => portalDeclineProposalSchema.parse({ finalPrice: 1 })).toThrow();
    const signatureDataUrl = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==";
    expect(portalAcceptProposalSchema.parse({ signerName: "John", signatureDataUrl }).signerName).toBe("John");
    const rejected = portalAcceptProposalSchema.safeParse({ signerName: "John", signatureDataUrl, finalPrice: 1 });
    expect(rejected.success).toBe(false);
    if (!rejected.success) {
      expect(rejected.error.issues.some((issue) => issue.code === "unrecognized_keys")).toBe(true);
    }
  });
});

describe("expenses (already strict; pinned)", () => {
  const expense = { amountCents: 1234, category: "material", incurredOn: "2026-12-27" };
  it("accepts integer cents and rejects fractional/string/unknown", () => {
    expect(createExpenseSchema.parse(expense).amountCents).toBe(1234);
    expect(() => createExpenseSchema.parse({ ...expense, amountCents: 12.34 })).toThrow();
    expect(() => createExpenseSchema.parse({ ...expense, amountCents: "1234" })).toThrow();
    expect(() => createExpenseSchema.parse({ ...expense, amount: 12.34 })).toThrow();
    expect(() => updateExpenseSchema.parse({ amountCents: -5 })).toThrow();
    expect(() =>
      expenseReceiptSchema.parse({
        receiptStoragePath: "a/b.png", receiptFileName: "b.png",
        receiptContentType: "image/png", receiptSizeBytes: 10, amountCents: 1,
      }),
    ).toThrow();
  });
});
