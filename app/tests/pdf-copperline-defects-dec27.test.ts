import { extractPdfText } from "./helpers/extract-pdf-text";

jest.mock("../db/client", () => ({ prisma: {} }));
import { renderContractPdf } from "../modules/contracts/pdf";
import { renderInvoicePdf } from "../modules/invoices/pdf";
import { renderEstimateProposalPdf } from "../modules/proposal-generator/service";
import {
  renderAccountStatementPdf,
  renderPaymentReceiptPdf,
} from "../modules/documents/pdf-copperline-money";
import {
  COPPERLINE_UNVERIFIED_LABEL,
  copperlineD2Label,
  stripCopperlineClaimMarkers,
} from "../modules/documents/pdf-copperline";
import type { DocumentFrameBrand } from "../modules/documents/frame";

// Dec 27, 2026 Copperline pixel-pass defects present in the #1669 stack
// (money + credit note on the pre-print-fix proposal/invoice/contract
// renderers). Synthetic example data only — no real customer, amounts,
// sends, or production data. Billy Dec 27: no terms section for now,
// estimator hybrid and phased rollout are separate canonical decisions
// (not redesigned here).

const brand: DocumentFrameBrand = {
  companyName: "Example Renovations LLC",
  tagline: "Kitchens, baths, condo turnover",
  logoUrl: null,
  colors: { primary: "#222426", secondary: "#f8fafc", accent: "#C98460" },
  typography: {
    style: "Professional",
    headingFontFamily: "Helvetica-Bold",
    bodyFontFamily: "Helvetica",
    accentFontFamily: "Helvetica-Bold",
  },
  websiteUrl: "https://example.com",
  phone: "812-555-0100",
  email: "hello@example.com",
  addressLine1: "100 Example St",
  addressLine2: "",
  city: "Terre Haute",
  state: "IN",
  postalCode: "47802",
  licenseNumber: "",
  insuranceSummary: "",
  bondingSummary: "",
  serviceAreas: [],
  certifications: [],
  showPoweredByTradeOS: false,
  showLicenseNumber: false,
  showInsuranceSummary: false,
};

const flat = (text: string) => text.replace(/\s+/g, " ");
const count = (text: string, needle: string) => flat(text).split(needle).length - 1;

// The pixel-pass capture fixture: lines sum to $850.40 while the stored
// subtotal said $900.40 (root cause: capture fixture inconsistency —
// the print-fix test fixture's first line is $500.25, footing to
// $900.40 — compounded by a renderer that printed the stored subtotal
// without footing it to the displayed lines).
const estimate = {
  version: 1,
  totalPrice: 970.49,
  subtotalCost: 900.4,
  taxAmount: 70.09,
  createdAt: new Date("2026-12-26T12:00:00Z"),
  project: {
    name: "Example Condo Turnover (synthetic)",
    siteAddress: "100 Example St, Terre Haute, IN 47802",
    customer: { name: "Example Customer", email: "customer@example.com" },
    organization: { name: "Example Renovations LLC", phone: null, email: null, address: null },
    warrantyRecords: [],
  },
  lineItems: [
    { description: "Demo and cleanout of kitchen", quantity: 1, unitOfMeasure: "job", lineCost: 450.25 },
    { description: "Tile backsplash install", quantity: 1, unitOfMeasure: "job", lineCost: 400.15 },
  ],
};

describe("D2/D3 proposal: no terms section, no placeholder sections, footing subtotal", () => {
  it("prints a subtotal that foots to the displayed lines, not the stale stored subtotal", async () => {
    const text = extractPdfText(
      await renderEstimateProposalPdf(estimate, {
        brand,
        showLineItemDetail: true,
        termsAndConditions: "Example terms. This proposal is valid for 30 days.",
        scopeOfWork: "Kitchen demo and cleanout, tile backsplash install.",
        finalPrice: 970.49,
      }),
    );
    expect(text).toContain("$450.25");
    expect(text).toContain("$400.15");
    // Whole-dollar summary (Billy Dec 21): footing subtotal $850, not stale $900.
    expect(text).toContain("$850");
    expect(text).not.toContain("$850.40");
    expect(text).not.toContain("$900");
  });

  it("renders no terms section and no placeholder sections when content is unsupplied", async () => {
    const text = extractPdfText(
      await renderEstimateProposalPdf(estimate, {
        brand,
        showLineItemDetail: true,
        termsAndConditions: "Example terms. This proposal is valid for 30 days.",
        scopeOfWork: "Kitchen demo and cleanout.",
        finalPrice: 970.49,
      }),
    );
    expect(text).not.toContain("Terms & Conditions");
    expect(text).not.toContain("Example terms");
    expect(text).not.toContain("valid for 30 days");
    expect(text).not.toContain("Exclusions will be finalized");
    expect(text).not.toContain("Scheduling to be confirmed");
    expect(text).not.toContain("Payment schedule to be finalized");
    expect(text).not.toContain("Warranty terms to be confirmed");
    expect(text).not.toContain("Exclusions");
    expect(text).not.toContain("Estimated Timeline");
    expect(text).not.toContain("Warranty and Next Steps");
  });

  it("still renders supplied real exclusions/timeline/assumptions", async () => {
    const text = extractPdfText(
      await renderEstimateProposalPdf(estimate, {
        brand,
        showLineItemDetail: false,
        termsAndConditions: "",
        scopeOfWork: "Kitchen demo.",
        assumptions: "Example supplied assumption.",
        exclusions: "Example supplied exclusion.",
        timeline: "Example supplied timeline.",
        finalPrice: 970.49,
      }),
    );
    expect(text).toContain("Example supplied assumption.");
    expect(text).toContain("Example supplied exclusion.");
    expect(text).toContain("Example supplied timeline.");
  });
});

describe("D3 D2 label exactly once", () => {
  it("copperlineD2Label maps unverified/stale tags to the verbatim label only", () => {
    expect(copperlineD2Label("[claim: unverified — no recorded source/date]")).toBe(
      COPPERLINE_UNVERIFIED_LABEL,
    );
    expect(copperlineD2Label("[claim: stale — price older than 90 days]")).toBe(
      COPPERLINE_UNVERIFIED_LABEL,
    );
    expect(copperlineD2Label("[claim: verified]")).toBeNull();
    expect(copperlineD2Label(null)).toBeNull();
  });

  it("stripCopperlineClaimMarkers removes tag + embedded label and reports the debt", () => {
    const stripped = stripCopperlineClaimMarkers(
      `Tile install [claim: unverified — no recorded source/date] — ${COPPERLINE_UNVERIFIED_LABEL}`,
    );
    expect(stripped.text).toBe("Tile install");
    expect(stripped.owesD2).toBe(true);
  });

  it("money scope line with embedded tag + unverified flag prints D2 once", async () => {
    const text = extractPdfText(
      await renderPaymentReceiptPdf(
        {
          customerName: "Example Customer",
          projectName: "Example Project (synthetic)",
          amountReceived: 485,
          scopeItems: [
            {
              title: `Tile backsplash install [claim: unverified — no recorded source/date] — ${COPPERLINE_UNVERIFIED_LABEL}`,
              disposition: "included",
              unverified: true,
            },
          ],
        },
        { brand: { companyName: "Example Renovations LLC" } },
      ),
    );
    expect(text).not.toContain("[claim:");
    expect(count(text, COPPERLINE_UNVERIFIED_LABEL)).toBe(1);
  });

  it("statement entry with embedded tag prints D2 once", async () => {
    const text = extractPdfText(
      await renderAccountStatementPdf(
        {
          customerName: "Example Customer",
          entries: [
            {
              kind: "invoice",
              description: `Invoice #7 [claim: stale — price older than 90 days]`,
              reference: COPPERLINE_UNVERIFIED_LABEL,
              amount: 970,
              unverified: true,
            },
          ],
        },
        { brand: { companyName: "Example Renovations LLC" } },
      ),
    );
    expect(text).not.toContain("[claim:");
    expect(count(text, COPPERLINE_UNVERIFIED_LABEL)).toBe(1);
  });
});

function invoice(type: string) {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    invoiceNumber: 7,
    type,
    status: "sent",
    amount: 1250.99,
    subtotal: 1150.99,
    taxPct: 0,
    taxAmount: 100,
    paidAmount: 200.62,
    balanceDue: 1050.37,
    dueDate: new Date("2027-01-09T12:00:00Z"),
    notes: null,
    createdAt: new Date("2026-12-26T12:00:00Z"),
    percentComplete: type === "progress" ? 50 : null,
    project: {
      name: "Example Condo Turnover (synthetic)",
      siteAddress: "100 Example St",
      customer: { name: "Example Customer", email: "customer@example.com" },
    },
    lineItems: [
      {
        description: "Drywall patch and finish",
        quantity: 1,
        unitOfMeasure: "job",
        unitPrice: 1250.99,
        lineTotal: 1250.99,
      },
    ],
  };
}

describe("D5/D8 invoice: no raw UUID, Progress/Final titling", () => {
  it("progress invoice is titled Progress and prints no UUID", async () => {
    const text = extractPdfText(await renderInvoicePdf(invoice("progress"), { brand }));
    expect(text).toContain("Progress Invoice #7");
    expect(text).toContain("Progress Billing: 50% complete");
    expect(text).not.toContain("00000000-0000-4000-8000-000000000001");
  });

  it("final/full invoice is titled Final and prints no UUID", async () => {
    for (const type of ["final", "full"]) {
      const text = extractPdfText(await renderInvoicePdf(invoice(type), { brand }));
      expect(text).toContain("Final Invoice #7");
      expect(text).not.toContain("00000000-0000-4000-8000-000000000001");
    }
  });
});

describe("contract terms: real body renders, empty renders no placeholder", () => {
  const contract = {
    status: "draft",
    contractAmount: 8500,
    scopeOfWork: "Example scope of work.",
    signerName: null,
    signedAt: null,
    createdAt: new Date("2026-12-26T12:00:00Z"),
    project: {
      name: "Example Condo Turnover (synthetic)",
      siteAddress: "100 Example St",
      customer: { name: "Example Customer" },
    },
  };

  it("supplied contract terms render verbatim", async () => {
    const text = extractPdfText(
      await renderContractPdf({ ...contract, termsText: "Example contract terms." }, { brand }),
    );
    expect(text).toContain("Example contract terms.");
  });

  it("empty contract terms render no Terms section and no placeholder", async () => {
    const text = extractPdfText(
      await renderContractPdf({ ...contract, termsText: "  " }, { brand }),
    );
    expect(text).not.toContain("Terms unavailable");
    expect(flat(text)).not.toMatch(/\bTerms\b/);
  });
});
