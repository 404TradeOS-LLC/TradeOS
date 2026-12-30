import { extractPdfText, extractPdfTextStreams } from "./helpers/extract-pdf-text";
import { renderContractPdf } from "../modules/contracts/pdf";
import { renderInvoicePdf } from "../modules/invoices/pdf";
import type { DocumentFrameBrand } from "../modules/documents/frame";

/** Real PDF pages: `/Type /Page` objects, excluding the `/Pages` tree node. */
function countPdfPages(pdf: Buffer): number {
  return (pdf.toString("latin1").match(/\/Type\s*\/Page(?![A-Za-z])/g) ?? []).length;
}

/** `PAGE 01 / 03` stamps in document order. */
function pageStamps(pdf: Buffer): string[] {
  return [...extractPdfText(pdf).matchAll(/PAGE \d+ \/ \d+/g)].map((match) => match[0]);
}

const brand: DocumentFrameBrand = {
  companyName: "Canonical Builders",
  tagline: "Built to last",
  logoUrl: "https://cdn.example.com/logo.svg",
  colors: { primary: "#123456", secondary: "#f8fafc", accent: "#fedcba" },
  typography: {
    style: "Professional",
    headingFontFamily: "Helvetica-Bold",
    bodyFontFamily: "Helvetica",
    accentFontFamily: "Helvetica-Bold",
  },
  websiteUrl: "https://canonical.example.com",
  phone: "317-555-0100",
  email: "hello@canonical.example.com",
  addressLine1: "1 Main Street",
  addressLine2: "Suite 2",
  city: "Terre Haute",
  state: "IN",
  postalCode: "47802",
  licenseNumber: "LIC-1",
  insuranceSummary: "Insured",
  bondingSummary: "Bonded",
  serviceAreas: [],
  certifications: [],
  showPoweredByTradeOS: true,
  showLicenseNumber: true,
  showInsuranceSummary: true,
};

describe("trusted contractor raster image in PDF headers", () => {
  const safePng = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR4nGPYX2ONFTEMLQkAqeRdgcrsUtEAAAAASUVORK5CYII=", "base64");
  it("embeds an approved PNG in an invoice without removing the company name", async () => {
    const pdf = await renderInvoicePdf({
      id: "ff7fc701-a4e4-4531-8677-a80cab7e9468", invoiceNumber: 21, type: "full", status: "draft",
      amount: 100, subtotal: 100, taxPct: 0, taxAmount: 0, paidAmount: 0, balanceDue: 100,
      dueDate: null, createdAt: new Date("2026-10-01T12:00:00.000Z"), percentComplete: null,
      project: { name: "Test Job", siteAddress: null, customer: null }, lineItems: [],
    }, { brand, logoImage: safePng });
    expect(pdf.toString("latin1")).toContain("/Subtype /Image");
    expect(extractPdfText(pdf)).toContain("Canonical Builders");
  });
  it("embeds a safe PNG in a contract and falls back for an untrusted payload", async () => {
    const contract = {
      status: "draft", termsText: "Contract terms", contractAmount: 100,
      scopeOfWork: "Scope", signerName: null, signedAt: null,
      createdAt: new Date("2026-10-01T12:00:00.000Z"),
      project: { name: "Test Job", siteAddress: null, customer: null },
    };
    const included = await renderContractPdf(contract, { brand, logoImage: safePng });
    const rejected = await renderContractPdf(contract, { brand, logoImage: Buffer.from("<svg/>") });
    expect(included.toString("latin1")).toContain("/Subtype /Image");
    expect(rejected.toString("latin1")).not.toContain("/Subtype /Image");
    expect(extractPdfText(rejected)).toContain("Canonical Builders");
  });
});

describe("PDF logo precedence (#870)", () => {
  // Brand Studio's resolved logoUrl falls back to the TradeOS master logo
  // for an unbranded org. A PDF must never embed that resolver result (or
  // any URL) as the org logo: only loader bytes may become an image.
  const masterLogoBrand: DocumentFrameBrand = { ...brand, logoUrl: "/brand/horizontal-light-1600.png" };
  const externalLogoBrand: DocumentFrameBrand = { ...brand, logoUrl: "https://cdn.example.com/logo.png" };

  it("never embeds Brand Studio's resolved logo URL in an invoice or contract", async () => {
    const invoicePdf = await renderInvoicePdf({
      id: "ff7fc701-a4e4-4531-8677-a80cab7e9468", invoiceNumber: 21, type: "full", status: "draft",
      amount: 100, subtotal: 100, taxPct: 0, taxAmount: 0, paidAmount: 0, balanceDue: 100,
      dueDate: null, createdAt: new Date("2026-10-01T12:00:00.000Z"), percentComplete: null,
      project: { name: "Test Job", siteAddress: null, customer: null }, lineItems: [],
    }, { brand: masterLogoBrand });
    expect(invoicePdf.toString("latin1")).not.toContain("/Subtype /Image");
    expect(extractPdfText(invoicePdf)).toContain("Canonical Builders");

    const contractPdf = await renderContractPdf({
      status: "draft", termsText: "Contract terms", contractAmount: 100,
      scopeOfWork: "Scope", signerName: null, signedAt: null,
      createdAt: new Date("2026-10-01T12:00:00.000Z"),
      project: { name: "Test Job", siteAddress: null, customer: null },
    }, { brand: externalLogoBrand });
    expect(contractPdf.toString("latin1")).not.toContain("/Subtype /Image");
    expect(extractPdfText(contractPdf)).toContain("Canonical Builders");
  });

  it("respects the disabled optional platform mark in the invoice footer", async () => {
    const pdf = await renderInvoicePdf({
      id: "ff7fc701-a4e4-4531-8677-a80cab7e9468", invoiceNumber: 21, type: "full", status: "draft",
      amount: 100, subtotal: 100, taxPct: 0, taxAmount: 0, paidAmount: 0, balanceDue: 100,
      dueDate: null, createdAt: new Date("2026-10-01T12:00:00.000Z"), percentComplete: null,
      project: { name: "Test Job", siteAddress: null, customer: null }, lineItems: [],
    }, { brand: { ...brand, showPoweredByTradeOS: false } });
    expect(extractPdfText(pdf)).not.toContain("Powered by TradeOS");
    expect(extractPdfText(pdf)).toContain("Canonical Builders");
  });
});

describe("branded PDF renderers", () => {
  it("returns a valid branded invoice PDF without changing invoice semantics", async () => {
    const pdf = await renderInvoicePdf(
      {
        id: "4616fefb-71c6-4ef3-945a-4e07cf7fe317",
        invoiceNumber: 7,
        type: "full",
        status: "sent",
        amount: 1250,
        subtotal: 1125,
        taxPct: 11.1111,
        taxAmount: 125,
        paidAmount: 200,
        balanceDue: 1050,
        dueDate: new Date("2026-09-01T00:00:00.000Z"),
        createdAt: new Date("2026-08-24T00:00:00.000Z"),
        percentComplete: null,
        project: { name: "Main Street", siteAddress: "1 Main St", customer: { name: "Customer", email: "customer@example.com" } },
        lineItems: [{ description: "Labor", quantity: 1, unitOfMeasure: "job", unitPrice: 1250, lineTotal: 1250 }],
      },
      { brand }
    );

    expect(pdf.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    expect(pdf.length).toBeGreaterThan(500);
    const text = extractPdfText(pdf);
    expect(text).toContain("Canonical Builders");
    expect(text).toContain("317-555-0100");
    expect(text).toContain("Invoice #7");
    expect(text).toContain("License LIC-1");
    expect(text).toContain("Insured");
    // The brand opts the footer in: "Powered by TradeOS" is printed.
    expect(text).toContain("Powered by TradeOS");
    expect(text).toContain("Subtotal");
    expect(text).toContain("Tax (11.11%)");
    expect(text).toContain("Payments applied");
    expect(text).toContain("Balance due");
  });

  it("keeps the invoice summary heading and all totals on one page at a page break", async () => {
    const pdf = await renderInvoicePdf({
      id: "29558649-d7ec-4c63-84d1-9b9c0f08fa8b", invoiceNumber: 22, type: "full", status: "sent",
      amount: 220, subtotal: 200, taxPct: 10, taxAmount: 20, paidAmount: 100, balanceDue: 120,
      dueDate: null, createdAt: new Date("2026-10-01T12:00:00.000Z"), percentComplete: null,
      project: { name: "Test Job", siteAddress: null, customer: null },
      lineItems: Array.from({ length: 40 }, (_, index) => ({
        description: `Labor item ${index + 1}`, quantity: 1, unitOfMeasure: "job", unitPrice: 5, lineTotal: 5,
      })),
    }, { brand });

    const streams = extractPdfTextStreams(pdf);
    const lineItemsPage = streams.find((stream) => stream.includes("Labor item 40"));
    const summaryPage = streams.find((stream) => stream.includes("Invoice summary"));
    expect(lineItemsPage).toBeDefined();
    expect(summaryPage).toBeDefined();
    for (const label of ["Subtotal  $200.00", "Tax (10%)  $20.00", "Total  $220.00", "Payments applied  $100.00", "Balance due  $120.00"]) {
      expect(summaryPage).toContain(label);
    }
    expect(summaryPage).not.toBe(lineItemsPage);
  });

  it("returns a valid branded contract PDF without changing signature semantics", async () => {
    const pdf = await renderContractPdf(
      {
        status: "signed",
        termsText: "Existing contract terms.",
        contractAmount: 8500,
        signerName: "Customer",
        signedAt: new Date("2026-08-24T00:00:00.000Z"),
        createdAt: new Date("2026-08-23T00:00:00.000Z"),
        project: { name: "Main Street", siteAddress: "1 Main St", customer: { name: "Customer" } },
      },
      { brand }
    );

    expect(pdf.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    expect(pdf.length).toBeGreaterThan(500);
    const text = extractPdfText(pdf);
    expect(text).toContain("Canonical Builders");
    expect(text).toContain("Signed by: Customer");
    expect(text).toContain("Signed on:");
  });

  it("uses deterministic UTC dates and explicit empty-data fallbacks", async () => {
    const pdf = await renderInvoicePdf(
      {
        id: "aaaaaaaa-0000-4000-8000-000000000008",
        invoiceNumber: 8,
        type: "full",
        status: "draft",
        amount: Number.NaN,
        subtotal: Number.NaN,
        taxPct: 0,
        taxAmount: 0,
        paidAmount: 0,
        balanceDue: Number.NaN,
        dueDate: new Date("invalid"),
        createdAt: new Date("2026-08-24T23:30:00-05:00"),
        percentComplete: null,
        project: { name: "Empty Project", siteAddress: null, customer: null },
        lineItems: [],
      },
      { brand }
    );

    const text = extractPdfText(pdf);
    expect(text).toContain("INVOICE DATE");
    expect(text).toContain("2026-08-25");
    expect(text).toContain("DUE DATE");
    expect(text).toContain("Date unavailable");
    expect(text).toContain("No line items recorded.");
    expect(text).toContain("Amount unavailable");
    expect(text).not.toContain("NaN");
  });

  it("keeps long and special-character contract content renderable", async () => {
    const terms = `Terms & conditions <approved> ${"Long paragraph with special characters — homeowner’s scope. ".repeat(180)}END_MARKER`;
    const pdf = await renderContractPdf(
      {
        status: "pending_signature",
        termsText: terms,
        signerName: null,
        signedAt: null,
        createdAt: new Date("2026-08-24T00:00:00.000Z"),
        project: { name: "O'Brien & Sons <Main St>", siteAddress: null, customer: null },
      },
      { brand }
    );

    expect(pdf.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    expect(pdf.length).toBeGreaterThan(1000);
    const text = extractPdfText(pdf);
    expect(text).toContain("O'Brien & Sons");
    expect(text).toContain("Terms & conditions");
    expect(text).toContain("END_MARKER");
    expect(text).toContain("Signature:");
  });
});

describe("Copperline invoice and contract sections (F9)", () => {
  it("renders the invoice title row with status, metadata grid, payment focus, line-item table, payment schedule and page numbers", async () => {
    const pdf = await renderInvoicePdf(
      {
        id: "aaaaaaaa-0000-4000-8000-000000000007",
        invoiceNumber: 7,
        type: "full",
        status: "sent",
        amount: 1250,
        subtotal: 1125,
        taxPct: 11.1111,
        taxAmount: 125,
        paidAmount: 200,
        balanceDue: 1050,
        dueDate: new Date("2026-09-01T00:00:00.000Z"),
        createdAt: new Date("2026-08-24T00:00:00.000Z"),
        percentComplete: null,
        project: { name: "Main Street", siteAddress: "1 Main St", customer: { name: "Customer", email: "customer@example.com" } },
        lineItems: [{ description: "Labor", quantity: 1, unitOfMeasure: "job", unitPrice: 1250, lineTotal: 1250 }],
      },
      { brand }
    );

    const text = extractPdfText(pdf);
    expect(text).toContain("Invoice #7");
    expect(text).toContain("Sent");
    expect(text).toContain("PROJECT");
    expect(text).toContain("Main Street");
    expect(text).toContain("INVOICE DATE");
    expect(text).toContain("2026-08-24");
    expect(text).toContain("DUE DATE");
    expect(text).toContain("2026-09-01");
    expect(text).toContain("Site: 1 Main St");
    expect(text).toContain("PAYMENT FOCUS");
    expect(text).toContain("$1,050.00");
    expect(text).toContain("DESCRIPTION");
    expect(text).toContain("AMOUNT");
    expect(text).toContain("Labor");
    expect(text).toContain("1 job @ $1,250.00");
    expect(text).toContain("Payment Schedule");
    expect(text).toContain("Due 2026-09-01");
    expect(text).toContain("Invoice summary");
    expect(text).toMatch(/PAGE 01 \/ 0\d/);
  });

  it("renders the contract title row with status, metadata grid, scope + financial, customer action and two signature blocks (no stage line, D9 Dec 30)", async () => {
    const pdf = await renderContractPdf(
      {
        status: "signed",
        termsText: "Existing contract terms.",
        contractAmount: 8500,
        scopeOfWork: "Scope",
        signerName: "Customer",
        signedAt: new Date("2026-08-24T00:00:00.000Z"),
        createdAt: new Date("2026-08-23T00:00:00.000Z"),
        project: { name: "Main Street", siteAddress: "1 Main St", customer: { name: "Customer" } },
      },
      { brand }
    );

    const text = extractPdfText(pdf);
    expect(text).toContain("Contract");
    expect(text).toContain("Signed");
    expect(text).toContain("PROJECT");
    expect(text).toContain("Main Street");
    expect(text).toContain("AGREED AMOUNT");
    expect(text).toContain("$8,500");
    expect(text).not.toContain("$8,500.00");
    // D9 (Billy Dec 30): internal stage line dropped from the customer document.
    expect(text).not.toContain("Pending signature");
    expect(text).not.toContain("Created →");
    expect(text).toContain("Scope of work");
    expect(text).toContain("FINANCIAL");
    expect(text).toContain("Agreed amount");
    expect(text).toContain("Terms");
    expect(text).toContain("Existing contract terms.");
    expect(text).toContain("CUSTOMER ACTION");
    expect(text).toContain("Signed — no further action required.");
    expect(text).toContain("Signatures");
    expect(text).toContain("CONTRACTOR");
    expect(text).toContain("CUSTOMER");
    expect(text).toContain("Signed by: Customer");
    expect(text).toContain("Signed on:");
    expect(text).toMatch(/PAGE 01 \/ 0\d/);
  });

  it("renders the frozen payment-milestone snapshot whole-dollar (S102), and nothing without one", async () => {
    const base = {
      status: "signed",
      termsText: "Existing contract terms.",
      contractAmount: 7105.07,
      scopeOfWork: "Scope",
      signerName: "Customer",
      signedAt: new Date("2026-08-24T00:00:00.000Z"),
      createdAt: new Date("2026-08-23T00:00:00.000Z"),
      project: { name: "Main Street", siteAddress: "1 Main St", customer: { name: "Customer" } },
    };
    const pdf = await renderContractPdf(
      {
        ...base,
        paymentMilestones: [
          { label: "Deposit", amountCents: 213152, amountPercent: null, dueTrigger: "on_acceptance", dueDate: null },
          { label: "Progress", amountCents: 284203, amountPercent: null, dueTrigger: "fixed_date", dueDate: "2027-01-15" },
          { label: "Balance on completion", amountCents: 213152, amountPercent: null, dueTrigger: "on_completion", dueDate: null },
        ],
        paymentTermsNote: "Deposit due on signing.",
      },
      { brand }
    );
    const text = extractPdfText(pdf);
    expect(text).toContain("Payment schedule");
    expect(text).toContain("Deposit (on acceptance)");
    expect(text).toMatch(/\$2,132(?!\.\d)/);
    expect(text).toContain("Progress (fixed date 2027-01-15)");
    expect(text).toMatch(/\$2,842(?!\.\d)/);
    expect(text).toContain("Deposit due on signing.");
    expect(text).not.toContain("213152");

    const legacy = extractPdfText(await renderContractPdf(base, { brand }));
    expect(legacy).not.toContain("Payment schedule");

    // Embedded line breaks in a label must not create a page-tall row
    // that strands the amount on a continuation page.
    const multiline = extractPdfText(
      await renderContractPdf(
        {
          ...base,
          paymentMilestones: [
            {
              label: `Progress${"\n".repeat(59)}payment`,
              amountCents: 284203,
              amountPercent: null,
              dueTrigger: "manual",
              dueDate: null,
            },
          ],
          paymentTermsNote: null,
        },
        { brand },
      ),
    );
    expect(multiline).toContain("Progress payment");
    expect(multiline).toMatch(/\$2,842(?!\.\d)/);
  });

  it("renders the unsigned contract with a pending-signature stage and blank signature lines", async () => {
    const pdf = await renderContractPdf(
      {
        status: "pending_signature",
        termsText: "Contract terms",
        contractAmount: null,
        scopeOfWork: null,
        signerName: null,
        signedAt: null,
        createdAt: new Date("2026-08-24T00:00:00.000Z"),
        project: { name: "Main Street", siteAddress: null, customer: { name: "Customer" } },
      },
      { brand }
    );

    const text = extractPdfText(pdf);
    expect(text).toContain("Pending Signature");
    expect(text).toContain("Amount unavailable");
    expect(text).toContain("Please review and sign this contract.");
    expect(text).toContain("Signature:");
    expect(text).toMatch(/PAGE 01 \/ 0\d/);
  });

  it("repeats the brand header and stamps page numbers on multi-page invoices", async () => {
    const pdf = await renderInvoicePdf({
      id: "aaaaaaaa-0000-4000-8000-000000000022", invoiceNumber: 22, type: "full", status: "sent",
      amount: 220, subtotal: 200, taxPct: 10, taxAmount: 20, paidAmount: 100, balanceDue: 120,
      dueDate: null, createdAt: new Date("2026-10-01T00:00:00.000Z"), percentComplete: null,
      project: { name: "Test Job", siteAddress: null, customer: null },
      lineItems: Array.from({ length: 40 }, (_, index) => ({
        description: `Labor item ${index + 1}`, quantity: 1, unitOfMeasure: "job", unitPrice: 5, lineTotal: 5,
      })),
    }, { brand });

    const text = extractPdfText(pdf);
    expect(text).toContain("PAGE 01");
    expect(text).toContain("PAGE 02");
    // The brand header repeats on every page (F9-G7).
    const streams = extractPdfTextStreams(pdf);
    expect(streams.filter((stream) => stream.includes("Canonical Builders")).length).toBeGreaterThan(1);
  });
});

describe("F9 invoice PDF fidelity fixes (#870)", () => {
  type FixtureLineItem = { description: string; quantity: number; unitOfMeasure: string; unitPrice: number; lineTotal: number };
  const fixtureInvoice = (overrides: { lineItems?: FixtureLineItem[] } = {}) => ({
    id: "ff7fc701-a4e4-4531-8677-a80cab7e9468",
    invoiceNumber: 1,
    type: "full",
    status: "draft",
    amount: 1000,
    subtotal: 1000,
    taxPct: 0,
    taxAmount: 0,
    paidAmount: 0,
    balanceDue: 1000,
    dueDate: null,
    createdAt: new Date("2026-12-10T00:00:00.000Z"),
    percentComplete: null,
    project: {
      name: "Invoice handoff fixture — synthetic",
      siteAddress: "123 Synthetic Way, Terre Haute, IN",
      customer: { name: "Test Fictional Homeowner", email: "test-fictional@example.com" },
    },
    lineItems: [{ description: "Synthetic deck work", quantity: 1, unitOfMeasure: "EA", unitPrice: 1000, lineTotal: 1000 }],
    ...overrides,
  });

  it("titles a full invoice as Final and does not print the raw server UUID (Dec 27 D5/D8)", async () => {
    const pdf = await renderInvoicePdf(fixtureInvoice(), { brand });
    const text = extractPdfText(pdf);
    expect(text).toContain("Final Invoice #1");
    expect(text).not.toContain("ff7fc701-a4e4-4531-8677-a80cab7e9468");
  });

  it("does not emit a trailing footer-only page, and the printed page count matches the file (F9 §11.3)", async () => {
    // The Dec 9 staging case: a 1-line $1,000 invoice shipped as 2 pages
    // (page 2 header + stamp only) while the stamp read "PAGE 01 / 01".
    const shortPdf = await renderInvoicePdf(fixtureInvoice(), { brand });
    expect(countPdfPages(shortPdf)).toBe(1);
    expect(pageStamps(shortPdf)).toEqual(["PAGE 01 / 01"]);
  });

  it("stamps every page of a multi-page invoice with the correct sequential total (F9 §11.3)", async () => {
    const longPdf = await renderInvoicePdf(
      fixtureInvoice({
        lineItems: Array.from({ length: 40 }, (_, index) => ({
          description: `Labor item ${index + 1}`,
          quantity: 1,
          unitOfMeasure: "job",
          unitPrice: 5,
          lineTotal: 5,
        })),
      }),
      { brand }
    );
    const total = countPdfPages(longPdf);
    expect(total).toBeGreaterThan(1);
    expect(pageStamps(longPdf)).toEqual(
      Array.from(
        { length: total },
        (_, index) => `PAGE ${String(index + 1).padStart(2, "0")} / ${String(total).padStart(2, "0")}`
      )
    );
  });

  it("keeps the printed page count honest as content grows toward the page break (F9 §11.3)", async () => {
    // Sweep line counts across the page-break boundary: no count may gain
    // a trailing page, and every file page must carry exactly one stamp
    // with the true total — the trust footer spilling past the bottom
    // margin would show up here as pages > stamps.
    for (const lineCount of [1, 5, 10, 15, 20, 25, 30, 35, 40]) {
      const pdf = await renderInvoicePdf(
        fixtureInvoice({
          lineItems: Array.from({ length: lineCount }, (_, index) => ({
            description: `Labor item ${index + 1}`,
            quantity: 1,
            unitOfMeasure: "job",
            unitPrice: 5,
            lineTotal: 5,
          })),
        }),
        { brand }
      );
      const total = countPdfPages(pdf);
      expect(pageStamps(pdf)).toEqual(
        Array.from(
          { length: total },
          (_, index) => `PAGE ${String(index + 1).padStart(2, "0")} / ${String(total).padStart(2, "0")}`
        )
      );
    }
  });
});
