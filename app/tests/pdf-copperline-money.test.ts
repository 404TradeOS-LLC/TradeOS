import fs from "node:fs";
import path from "node:path";
import { inflateSync } from "node:zlib";
import {
  COPPERLINE_MONEY_UNVERIFIED_LABEL,
  formatCents,
  parseMoneyToCents,
  creditNoteReasonLabel,
  renderAccountStatementPdf,
  renderCreditNotePdf,
  renderPaymentReceiptPdf,
  type CopperlineMoneyOptions,
} from "../modules/documents/pdf-copperline-money";
import { extractPdfText } from "./helpers/extract-pdf-text";

// Synthetic renovation example only — no real customer, no real amounts.
const opts: CopperlineMoneyOptions = {
  brand: {
    companyName: "Example Renovations LLC",
    tagline: "Kitchens, baths, condo turnover",
    phone: "812-555-0100",
    email: "hello@example.com",
    accent: "#C98460",
  },
  logoImage: null,
};

function contentStreams(pdf: Buffer): string {
  const chunks: string[] = [];
  let index = 0;
  while (true) {
    const start = pdf.indexOf("stream\n", index);
    if (start === -1) break;
    const end = pdf.indexOf("\nendstream", start);
    if (end === -1) break;
    try {
      chunks.push(inflateSync(pdf.subarray(start + 7, end)).toString("latin1"));
    } catch {
      // Font/image streams are not content; skip undecodable ones.
    }
    index = end + 10;
  }
  return chunks.join("\n");
}

describe("Copperline money documents (dark renderers)", () => {
  it("money parsing is cent-exact with no float drift", () => {
    expect(parseMoneyToCents("970.00")).toBe(97000);
    expect(parseMoneyToCents(0.1)).toBe(10);
    expect(parseMoneyToCents("1,234.56")).toBe(123456);
    expect(parseMoneyToCents(null)).toBeNull();
    expect(parseMoneyToCents("not money")).toBeNull();
    expect(formatCents(97000)).toBe("$970.00");
    expect(formatCents(null)).toBe("Amount unavailable");
    // The classic float trap: 0.1 + 0.2 must total exactly $0.30.
    expect(formatCents((parseMoneyToCents(0.1) ?? 0) + (parseMoneyToCents(0.2) ?? 0))).toBe("$0.30");
  });

  it("receipt records payment as supplied; removed scope leaks nowhere", async () => {
    const pdf = await renderPaymentReceiptPdf(
      {
        documentNumber: "R-1001",
        status: "recorded",
        customerName: "Example Customer",
        projectName: "Example Condo Turnover (synthetic)",
        paymentDate: new Date("2026-12-26T12:00:00Z"),
        method: "Check",
        reference: "Check 1042",
        invoiceNumber: "INV-2001",
        invoiceTotal: "970.00",
        amountReceived: "485.00",
        balanceRemaining: "485.00",
        scopeItems: [
          { title: "Demo and cleanout of kitchen", disposition: "included" },
          { title: "Tile backsplash install", disposition: "included", unverified: true },
          { title: "Window replacement", disposition: "excluded" },
          { title: "SECRET-REMOVED hot tub install", disposition: "removed" },
        ],
      },
      opts,
    );
    const text = extractPdfText(pdf);
    expect(text).toContain("Payment Receipt");
    expect(text).toContain("$970.00");
    expect(text).toContain("$485.00");
    expect(text).toContain("Check 1042");
    expect(text).toContain("INV-2001");
    expect(text).not.toContain("SECRET-REMOVED");
    // Excluded work appears only after the Exclusions heading.
    expect(text.indexOf("Window replacement")).toBeGreaterThan(text.indexOf("Exclusions"));
    expect(text.slice(text.indexOf("Work Covered"), text.indexOf("Exclusions"))).not.toContain(
      "Window replacement",
    );
    // D2 label verbatim on the unverified line.
    expect(text).toContain(COPPERLINE_MONEY_UNVERIFIED_LABEL);
    expect(COPPERLINE_MONEY_UNVERIFIED_LABEL).toBe(
      "unverified — reference data, confirm before quoting",
    );
  });

  it("receipt invents nothing: absent amount/method/date render unavailable", async () => {
    const text = extractPdfText(
      await renderPaymentReceiptPdf({ customerName: "Example Customer" }, opts),
    );
    expect(text).toContain("Amount unavailable");
    expect(text).toContain("Method not recorded");
    expect(text).toContain("Date unavailable");
    expect(text).not.toContain("$0.00");
    expect(text).not.toContain("BALANCE REMAINING");
  });

  it("statement totals are exact sums; removed entries excluded from rows and totals", async () => {
    const text = extractPdfText(
      await renderAccountStatementPdf(
        {
          documentNumber: "S-3001",
          customerName: "Example Customer",
          projectName: "Example Condo Turnover (synthetic)",
          date: new Date("2026-12-26T12:00:00Z"),
          periodStart: new Date("2026-12-01T12:00:00Z"),
          periodEnd: new Date("2026-12-26T12:00:00Z"),
          openingBalance: "100.00",
          entries: [
            { kind: "invoice", date: new Date("2026-12-05T12:00:00Z"), reference: "INV-2001", description: "Condo turnover invoice", amount: "970.00" },
            { kind: "invoice", date: new Date("2026-12-10T12:00:00Z"), reference: "INV-2002", description: "Punch list invoice", amount: "0.10" },
            { kind: "payment", date: new Date("2026-12-12T12:00:00Z"), reference: "Check 1042", description: "Partial payment", amount: "485.00" },
            { kind: "payment", date: new Date("2026-12-13T12:00:00Z"), description: "Second partial", amount: "0.20" },
            // Remove-entirely: must not appear or count toward totals.
            { kind: "invoice", description: "SECRET-REMOVED invoice", amount: "9999.99", disposition: "removed" },
          ],
        },
        opts,
      ),
    );
    expect(text).toContain("Account Statement");
    expect(text).not.toContain("SECRET-REMOVED");
    expect(text).not.toContain("$9,999.99");
    expect(text).toContain("$970.10"); // total invoiced: 970.00 + 0.10
    expect(text).toContain("($485.20)"); // total paid: 485.00 + 0.20
    expect(text).toContain("$584.90"); // balance: 100.00 + 970.10 - 485.20
    expect(text).toContain("BALANCE DUE");
  });

  it("statement without opening balance shows net activity, never an invented balance due", async () => {
    const text = extractPdfText(
      await renderAccountStatementPdf(
        {
          customerName: "Example Customer",
          entries: [
            { kind: "invoice", description: "Turnover invoice", amount: "500.00", unverified: true },
            { kind: "payment", description: "Cash payment", amount: "200.00" },
            { kind: "invoice", description: "Unpriced adjustment line" },
          ],
        },
        opts,
      ),
    );
    expect(text).toContain("NET ACTIVITY THIS PERIOD");
    expect(text).toContain("$300.00");
    expect(text).not.toContain("BALANCE DUE");
    expect(text).toContain("Amount unavailable");
    expect(text).toContain("excluded from the totals");
    expect(text).toContain(COPPERLINE_MONEY_UNVERIFIED_LABEL);
  });

  it("print-friendly: copper rule present, no near-black header band fill", async () => {
    const pdf = await renderPaymentReceiptPdf(
      { customerName: "Example Customer", amountReceived: "10.00", method: "Cash" },
      opts,
    );
    const streams = contentStreams(pdf);
    // No pure-black nonstroking fill anywhere in the content streams.
    expect(streams).not.toMatch(/(^|\s)0 0 0 rg/);
    expect(streams).not.toMatch(/(^|\s)0 0 0 (scn|SCN)/);
    // Copper rule color present as a stroke (0.788 0.517 0.376 ≈ #C98460).
    expect(streams).toMatch(/0\.788\d* 0\.517\d* 0\.376\d* SCN/);

    const source = fs.readFileSync(
      path.resolve(__dirname, "../modules/documents/pdf-copperline-money.ts"),
      "utf8",
    );
    expect(source).not.toMatch(/fetch\(|https?\.get|brand\.logoUrl/);
    expect(source).not.toMatch(/#000000|#000\b/);
    // No filled shapes in this module at all (meta-card panel fill is the
    // shared primitive's light #f8fafc, not a dark band).
    expect(source).not.toMatch(/\.fill\(/);
  });

  it("invalid logo bytes fall back to company name; no URL is ever fetched", async () => {
    const text = extractPdfText(
      await renderPaymentReceiptPdf(
        { customerName: "Example Customer", amountReceived: "10.00" },
        { ...opts, logoImage: Buffer.from("not an image") },
      ),
    );
    expect(text).toContain("Example Renovations LLC");
    expect(text).toContain("Payment Receipt");
  });


  it("credit note: invoice-linked positive Credit, tax mirrors original, balances verbatim", async () => {
    const text = extractPdfText(
      await renderCreditNotePdf(
        {
          documentNumber: "CN-0001",
          status: "issued",
          customerName: "Example Customer",
          projectName: "Example Condo Turnover (synthetic)",
          date: new Date("2026-12-27T12:00:00Z"),
          invoiceNumber: "INV-2001",
          invoiceTotal: "970.00",
          reason: "scope_reduction",
          reasonNote: "Window replacement removed from scope by agreement (synthetic).",
          lines: [
            { description: "Window replacement credit", amount: "0.10", taxAmount: "0.01" },
            { description: "Trim allowance credit", amount: "0.20", taxAmount: "0.02", unverified: true },
            { description: "SECRET-REMOVED credit", amount: "9999.99", taxAmount: "999.99", disposition: "removed" },
          ],
          balanceBefore: "485.00",
          creditApplied: "0.33",
          balanceAfter: "484.67",
          unappliedCredit: "0.00",
        },
        opts,
      ),
    );
    expect(text).toContain("Credit Note");
    expect(text).toContain("CN-0001");
    expect(text).toContain("INV-2001");
    expect(text).toContain("Scope reduction");
    expect(text).not.toContain("SECRET-REMOVED");
    expect(text).not.toContain("$9,999.99");
    // Cent-exact footing: 0.10 + 0.20 = $0.30 before tax; tax 0.01 + 0.02.
    expect(text).toContain("$0.30");
    expect(text).toContain("TAX REVERSED");
    expect(text).toContain("$0.03");
    expect(text).toContain("CREDIT");
    expect(text).toContain("$0.33"); // positive credit total, never negative
    expect(text).not.toContain("-$0.33");
    expect(text).not.toContain("($0.33)");
    // Ledger balances printed verbatim.
    expect(text).toContain("BALANCE BEFORE");
    expect(text).toContain("$485.00");
    expect(text).toContain("CREDIT APPLIED TO INVOICE");
    expect(text).toContain("BALANCE AFTER");
    expect(text).toContain("$484.67");
    expect(text).toContain("CREDIT ON ACCOUNT (UNAPPLIED)");
    // On-account only: explicitly not a refund (4.5).
    expect(text).toContain("not a refund");
    // D2 verbatim on the unverified line.
    expect(text).toContain(COPPERLINE_MONEY_UNVERIFIED_LABEL);
  });

  it("credit note invents nothing: absent balances/amount/reason render unavailable, no tax row, no $0", async () => {
    const text = extractPdfText(
      await renderCreditNotePdf({ customerName: "Example Customer" }, opts),
    );
    expect(text).toContain("Credit Note");
    expect(text).toContain("Amount unavailable");
    expect(text).toContain("Invoice not recorded");
    expect(text).toContain("Reason not recorded");
    expect(text).toContain("Date unavailable");
    expect(text).toContain("BALANCE BEFORE");
    expect(text).toContain("BALANCE AFTER");
    expect(text).not.toContain("$0.00");
    expect(text).not.toContain("TAX REVERSED");
    expect(text).not.toContain("CREDIT ON ACCOUNT");
    expect(creditNoteReasonLabel("billing_error")).toBe("Billing error");
    expect(creditNoteReasonLabel("damage_goodwill")).toBe("Damage / goodwill");
    expect(creditNoteReasonLabel("overpayment")).toBe("Overpayment");
    expect(creditNoteReasonLabel("made_up_reason")).toBe("Reason not recorded");
    expect(creditNoteReasonLabel(null)).toBe("Reason not recorded");
  });

  it("credit note without priced lines prints the recorded credit and recorded tax reversal", async () => {
    const text = extractPdfText(
      await renderCreditNotePdf(
        {
          documentNumber: "CN-0002",
          customerName: "Example Customer",
          invoiceNumber: "INV-2001",
          reason: "billing_error",
          creditAmount: "125.50",
          taxReversed: "8.78",
          balanceBefore: "200.00",
          creditApplied: "125.50",
          balanceAfter: "74.50",
          replacesCreditNumber: "CN-0000",
        },
        opts,
      ),
    );
    expect(text).toContain("$125.50");
    expect(text).toContain("TAX REVERSED");
    expect(text).toContain("$8.78");
    expect(text).toContain("$74.50");
    // Void-and-reissue linkage printed (4.6).
    expect(text).toContain("Reissues voided credit note CN-0000");
  });

  it("voided credit note says VOID, applies no credit, names its replacement", async () => {
    const text = extractPdfText(
      await renderCreditNotePdf(
        {
          documentNumber: "CN-0000",
          status: "void",
          customerName: "Example Customer",
          invoiceNumber: "INV-2001",
          reason: "billing_error",
          creditAmount: "10.00",
          reissuedAsCreditNumber: "CN-0002",
        },
        opts,
      ),
    );
    expect(text).toContain("VOID");
    expect(text).toContain("reissued as CN-0002");
    expect(text).toContain("applies no credit");
  });

  it("credit note review regressions: inherited reasons, negatives, partial/unpriced tax, void history", async () => {
    // Inherited Object.prototype names are unknown reasons, not labels.
    expect(creditNoteReasonLabel("toString")).toBe("Reason not recorded");
    expect(creditNoteReasonLabel("constructor")).toBe("Reason not recorded");
    expect(creditNoteReasonLabel("__proto__")).toBe("Reason not recorded");
    // Negative line amount / tax is rejected, never a negative credit.
    expect(() =>
      renderCreditNotePdf(
        { lines: [{ description: "Bad line", amount: "-0.10" }] },
        opts,
      ),
    ).toThrow(/must not be negative/);
    expect(() =>
      renderCreditNotePdf(
        { lines: [{ description: "Bad tax", amount: "10.00", taxAmount: "-0.70" }] },
        opts,
      ),
    ).toThrow(/must not be negative/);
    // Partial line tax: the recorded aggregate is authoritative.
    const partialWithAggregate = extractPdfText(
      await renderCreditNotePdf(
        {
          invoiceNumber: "INV-2001",
          lines: [
            { description: "Line one", amount: "100.00", taxAmount: "7.00" },
            { description: "Line two", amount: "100.00" },
          ],
          taxReversed: "14.00",
        },
        opts,
      ),
    );
    expect(partialWithAggregate).toContain("$14.00");
    expect(partialWithAggregate).toContain("$214.00");
    expect(partialWithAggregate).not.toContain("$207.00");
    // Partial line tax with no aggregate: unavailable, never partial-as-complete.
    const partialNoAggregate = extractPdfText(
      await renderCreditNotePdf(
        {
          invoiceNumber: "INV-2001",
          lines: [
            { description: "Line one", amount: "100.00", taxAmount: "7.00" },
            { description: "Line two", amount: "100.00" },
          ],
        },
        opts,
      ),
    );
    expect(partialNoAggregate).toContain("Tax reversal is incomplete");
    expect(partialNoAggregate).toContain("Amount unavailable");
    expect(partialNoAggregate).not.toContain("$207.00");
    // Unpriced line excluded entirely, including its tax.
    const unpricedTax = extractPdfText(
      await renderCreditNotePdf(
        {
          invoiceNumber: "INV-2001",
          lines: [
            { description: "Priced line", amount: "100.00", taxAmount: "7.00" },
            { description: "Unpriced line", taxAmount: "70.00" },
          ],
        },
        opts,
      ),
    );
    expect(unpricedTax).toContain("excluded from the totals below");
    expect(unpricedTax).toContain("$107.00");
    expect(unpricedTax).not.toContain("$77.00");
    expect(unpricedTax).not.toContain("$177.00");
    // Voided note: retained figures are labelled historical, closing
    // wording does not claim active credit on account.
    const voided = extractPdfText(
      await renderCreditNotePdf(
        {
          status: "void",
          invoiceNumber: "INV-2001",
          creditAmount: "10.00",
          creditApplied: "10.00",
          balanceBefore: "100.00",
          balanceAfter: "90.00",
        },
        opts,
      ),
    );
    expect(voided).toContain("HISTORICAL");
    expect(voided).toContain("applies no credit");
    expect(voided).not.toContain("records credit on account against");
  });

  it("credit note print-friendly: copper rule, no black fill; invalid logo falls back", async () => {
    const pdf = await renderCreditNotePdf(
      { customerName: "Example Customer", invoiceNumber: "INV-2001", creditAmount: "10.00" },
      { ...opts, logoImage: Buffer.from("not an image") },
    );
    const streams = contentStreams(pdf);
    expect(streams).not.toMatch(/(^|\s)0 0 0 rg/);
    expect(streams).toMatch(/0\.788\d* 0\.517\d* 0\.376\d* SCN/);
    expect(extractPdfText(pdf)).toContain("Example Renovations LLC");
  });

  it("writes synthetic captures when COPPERLINE_CAPTURE_DIR is set", async () => {
    const dir = process.env.COPPERLINE_CAPTURE_DIR;
    if (!dir) return;
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, "payment-receipt.pdf"),
      await renderPaymentReceiptPdf(
        {
          documentNumber: "R-1001",
          status: "recorded",
          customerName: "Example Customer",
          projectName: "Example Condo Turnover (synthetic)",
          paymentDate: new Date("2026-12-26T12:00:00Z"),
          method: "Check",
          reference: "Check 1042",
          invoiceNumber: "INV-2001",
          invoiceTotal: "970.00",
          amountReceived: "485.00",
          balanceRemaining: "485.00",
          scopeItems: [
            { title: "Demo and cleanout of kitchen", detail: "Remove cabinets and counters; owner dumpster.", disposition: "included" },
            { title: "Drywall patch and finish", detail: "Patch, tape, mud, sand; paint-ready.", disposition: "included" },
            { title: "Window replacement", detail: "Existing windows stay.", disposition: "excluded" },
          ],
        },
        opts,
      ),
    );
    fs.writeFileSync(
      path.join(dir, "account-statement.pdf"),
      await renderAccountStatementPdf(
        {
          documentNumber: "S-3001",
          customerName: "Example Customer",
          projectName: "Example Condo Turnover (synthetic)",
          date: new Date("2026-12-26T12:00:00Z"),
          periodStart: new Date("2026-12-01T12:00:00Z"),
          periodEnd: new Date("2026-12-26T12:00:00Z"),
          openingBalance: "100.00",
          entries: [
            { kind: "invoice", date: new Date("2026-12-05T12:00:00Z"), reference: "INV-2001", description: "Condo turnover invoice", amount: "970.00" },
            { kind: "invoice", date: new Date("2026-12-10T12:00:00Z"), reference: "INV-2002", description: "Punch list invoice", amount: "125.50" },
            { kind: "payment", date: new Date("2026-12-12T12:00:00Z"), reference: "Check 1042", description: "Partial payment", amount: "485.00" },
          ],
        },
        opts,
      ),
    );

    fs.writeFileSync(
      path.join(dir, "credit-note.pdf"),
      await renderCreditNotePdf(
        {
          documentNumber: "CN-0001",
          status: "issued",
          customerName: "Example Customer",
          projectName: "Example Condo Turnover (synthetic)",
          date: new Date("2026-12-27T12:00:00Z"),
          invoiceNumber: "INV-2001",
          invoiceTotal: "970.00",
          reason: "scope_reduction",
          reasonNote: "Window replacement removed from scope by agreement (synthetic).",
          lines: [
            { description: "Window replacement credit", detail: "Existing windows stay.", amount: "120.00", taxAmount: "8.40" },
            { description: "Trim allowance credit", amount: "5.50", taxAmount: "0.39" },
          ],
          balanceBefore: "485.00",
          creditApplied: "134.29",
          balanceAfter: "350.71",
          unappliedCredit: "0.00",
        },
        opts,
      ),
    );
  });
});
