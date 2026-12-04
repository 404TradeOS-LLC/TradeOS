import { extractPdfText, extractPdfTextStreams } from "./helpers/extract-pdf-text";
import { renderContractPdf } from "../modules/contracts/pdf";
import { renderInvoicePdf } from "../modules/invoices/pdf";
import type { DocumentFrameBrand } from "../modules/documents/frame";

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
      invoiceNumber: 21, type: "full", status: "draft",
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

describe("branded PDF renderers", () => {
  it("returns a valid branded invoice PDF without changing invoice semantics", async () => {
    const pdf = await renderInvoicePdf(
      {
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
    expect(text).toContain("Subtotal");
    expect(text).toContain("Tax (11.11%)");
    expect(text).toContain("Payments applied");
    expect(text).toContain("Balance due");
  });

  it("keeps the invoice summary heading and all totals on one page at a page break", async () => {
    const pdf = await renderInvoicePdf({
      invoiceNumber: 22, type: "full", status: "sent",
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

  it("renders the contract title row with status, metadata grid, datum navigation, scope + financial, customer action and two signature blocks", async () => {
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
    expect(text).toContain("$8,500.00");
    expect(text).toContain("Created");
    expect(text).toContain("Pending signature");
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
      invoiceNumber: 22, type: "full", status: "sent",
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
