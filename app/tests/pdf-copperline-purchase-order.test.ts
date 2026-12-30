jest.mock("../db/client", () => ({ prisma: {} }));
import {
  renderPurchaseOrderPdf,
  type PurchaseOrderInput,
  type PurchaseOrderOptions,
} from "../modules/documents/pdf-copperline-purchase-order";
import { COPPERLINE_TERMS_PLACEHOLDER } from "../modules/documents/pdf-copperline-remaining";
import { extractPdfText } from "./helpers/extract-pdf-text";

// Copperline Purchase Order lane (Dec 30): dark pure renderer, synthetic only.
const opts: PurchaseOrderOptions = {
  brand: {
    companyName: "Demo — Copperline Builders LLC",
    contactLines: ["100 Example Way, Demo Town, IN 47800", "812-555-0100", "hello@example.com"],
    accent: "#C98460",
  },
};
const base: PurchaseOrderInput = {
  poNumber: 1042,
  status: "issued",
  orderDate: new Date("2026-12-30T12:00:00Z"),
  requiredDate: new Date("2027-01-06T12:00:00Z"),
  vendor: {
    name: "Demo Supply Co",
    contactLines: ["900 Example Industrial Pkwy", "orders@example.com"],
    accountRef: "DEMO-ACCT-7",
  },
  shipTo: {
    name: "Demo — Maple Street Bath",
    addressLines: ["200 Example Lane, Demo Town, IN 47800"],
    siteContact: "Demo Site Lead, 812-555-0101",
  },
  projectName: "Demo — Maple Street Bath",
  projectRef: "DEMO-PROJ-1",
  buyer: "Demo Buyer",
  paymentTerms: "Net 30 (demo)",
  deliveryMethod: "Vendor delivery (demo)",
  lines: [
    { sku: "DEMO-SKU-1", description: "Demo tile backer board", quantity: 10, unitOfMeasure: "ea", unitPrice: 12.35 },
    { sku: "DEMO-SKU-2", description: "Demo thinset mortar", quantity: 3, unitOfMeasure: "bag", unitPrice: "18.99", unverified: true },
    { description: "REMOVED-SECRET-LINE", quantity: 1, unitPrice: 7777.77, disposition: "removed" },
  ],
  taxAmount: 12.34,
  freightAmount: 25,
  discountAmount: 5.5,
};
const D2 = "unverified — reference data, confirm before quoting";
const safePng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR4nGPYX2ONFTEMLQkAqeRdgcrsUtEAAAAASUVORK5CYII=",
  "base64",
);
const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>');

describe("purchase order renderer (dark)", () => {
  it("renders title, PO number, vendor + ship-to, cent-exact math, D2; removed line absent everywhere", async () => {
    const pdf = await renderPurchaseOrderPdf(base, opts);
    const text = extractPdfText(pdf);
    expect(text).toContain("Purchase Order #1042");
    expect(text).toContain("PURCHASE ORDER");
    expect(text).not.toContain("Submitted By:"); // cover default OFF (vendor doc)
    expect(text).toContain("Demo Supply Co");
    expect(text).toContain("Account: DEMO-ACCT-7");
    expect(text).toContain("200 Example Lane");
    expect(text).toContain("Site contact: Demo Site Lead");
    expect(text).toContain("DEMO-SKU-1");
    expect(text).toContain(D2);
    // Cent-exact: 10×12.35=123.50, 3×18.99=56.97, subtotal 180.47,
    // total 180.47+12.34+25.00−5.50 = 212.31. Removed line excluded.
    expect(text).toContain("$123.50");
    expect(text).toContain("$56.97");
    expect(text).toContain("$180.47");
    expect(text).toContain("$12.34");
    expect(text).toContain("$212.31");
    expect(text).not.toContain("REMOVED-SECRET-LINE");
    expect(text).not.toContain("7,777");
    expect(text).toContain("Authorized by");
    expect(text).toContain("Vendor acknowledgement");
    // No terms supplied: no terms section, no invented vendor instruction.
    expect(text).not.toContain("packing slips");
    expect(text).not.toContain(COPPERLINE_TERMS_PLACEHOLDER);
  });

  it("absent amounts render unavailable, never invented $0; total needs every component", async () => {
    const pdf = await renderPurchaseOrderPdf(
      {
        ...base,
        taxAmount: null,
        freightAmount: undefined,
        discountAmount: null,
        lines: [
          { description: "Demo unpriced line", quantity: 2, unitOfMeasure: "ea" },
          { description: "Demo priced line", quantity: 1, unitPrice: 40 },
        ],
      },
      opts,
    );
    const text = extractPdfText(pdf);
    expect(text).toContain("Amount unavailable");
    expect(text).toContain("$40.00");
    expect(text).not.toContain("$0.00");
  });

  it("cover opt-in + picture bytes render; URL-shaped ref drops picture, no throw", async () => {
    const withCover = await renderPurchaseOrderPdf(base, {
      ...opts,
      includeCover: true,
      coverImage: safePng,
      coverImageRef: { projectId: "demo-project", fileId: "demo-file" },
    });
    expect(extractPdfText(withCover)).toContain("Submitted By:");
    const urlRef = await renderPurchaseOrderPdf(base, {
      ...opts,
      includeCover: true,
      coverImage: safePng,
      // Deliberately wrong shape: a URL must never be honored (#870).
      coverImageRef: { url: "https://example.com/cover.png" } as never,
    });
    expect(extractPdfText(urlRef)).toContain("Purchase Order #1042");
  });

  it("terms: configured text renders with PO-reference note; placeholder only when gated on", async () => {
    const configured = await renderPurchaseOrderPdf(base, {
      ...opts,
      terms: { text: "Demo configured PO terms." },
    });
    const configuredText = extractPdfText(configured);
    expect(configuredText).toContain("Demo configured PO terms.");
    expect(configuredText).toContain("Reference Purchase Order #1042 on all invoices and packing slips.");

    const placeholder = await renderPurchaseOrderPdf(base, {
      ...opts,
      terms: { showPlaceholder: true },
    });
    const placeholderText = extractPdfText(placeholder);
    expect(placeholderText).toContain("Placeholder");
    // Placeholder is not configured terms: no vendor instruction prints.
    expect(placeholderText).not.toContain("packing slips");
  });

  it("sub-cent unit price multiplies at full precision, rounds once to cents", async () => {
    const pdf = await renderPurchaseOrderPdf(
      {
        ...base,
        taxAmount: 0, freightAmount: 0, discountAmount: 0,
        lines: [{ description: "Demo bulk material", quantity: 100, unitOfMeasure: "lb", unitPrice: 0.4375 }],
      },
      opts,
    );
    const text = extractPdfText(pdf);
    expect(text).toContain("$0.4375"); // unit price at supplied precision
    expect(text).toContain("$43.75"); // 100 × 0.4375, not 100 × $0.44
  });

  it("blank unit price is absent, never $0; quantity keeps supplied precision", async () => {
    const pdf = await renderPurchaseOrderPdf(
      {
        ...base,
        taxAmount: null, freightAmount: null, discountAmount: null,
        lines: [
          { description: "Demo blank-priced line", quantity: 2, unitOfMeasure: "ea", unitPrice: "  " },
          { description: "Demo fractional line", quantity: 0.125, unitOfMeasure: "ton", unitPrice: 100 },
        ],
      },
      opts,
    );
    const text = extractPdfText(pdf);
    expect(text).toContain("Amount unavailable");
    expect(text).not.toContain("$0.00");
    expect(text).toContain("0.125 ton"); // not rounded to 0.13
    expect(text).toContain("$12.50"); // 0.125 × 100
  });

  it("half-cent line amounts round decimal-safely, not by binary float", async () => {
    const pdf = await renderPurchaseOrderPdf(
      {
        ...base,
        taxAmount: null, freightAmount: null, discountAmount: null,
        lines: [
          // 0.5 × 0.29 = $0.145 exactly → $0.15 (float gives 14.4999…¢).
          { description: "Demo half-cent line", quantity: 0.5, unitOfMeasure: "ea", unitPrice: 0.29 },
          // 3 × 1.005 = $3.015 exactly → $3.02 (float gives $3.01).
          { description: "Demo sub-cent line", quantity: 3, unitOfMeasure: "ea", unitPrice: "1.005" },
        ],
      },
      opts,
    );
    const text = extractPdfText(pdf);
    expect(text).toContain("$0.15");
    expect(text).toContain("$3.02");
    expect(text).toContain("$3.17"); // subtotal = exact sum of rounded lines
    expect(text).not.toContain("$0.14");
    expect(text).not.toContain("$3.01");
  });

  it("SVG logo bytes fall back without throwing (#870)", async () => {
    const pdf = await renderPurchaseOrderPdf(base, { ...opts, logoImage: svg });
    expect(extractPdfText(pdf)).toContain("Purchase Order #1042");
  });
});
