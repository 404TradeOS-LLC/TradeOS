import { inflateSync } from "node:zlib";
import { extractPdfText } from "./helpers/extract-pdf-text";

jest.mock("../db/client", () => ({ prisma: {} }));
import { renderContractPdf } from "../modules/contracts/pdf";
import { renderInvoicePdf } from "../modules/invoices/pdf";
import { renderEstimateProposalPdf, renderProjectProposalPdf } from "../modules/proposal-generator/service";
import { COPPERLINE_UNVERIFIED_LABEL } from "../modules/documents/pdf-copperline";
import { formatDocumentWholeDollars } from "../modules/documents/format";
import type { DocumentFrameBrand } from "../modules/documents/frame";
import type { SendSnapshot } from "../modules/proposals/sendClaims";

// Dec 26 Copperline print-fix: white header + copper rule (no full-width
// near-black band repeated every page), proposal/contract whole-dollar
// totals (Billy Dec 21), invoice cent-exact, verbatim D2 label where an
// unverified/stale claim appears, #870 logo-by-reference only.
// Synthetic example data only — no real customer, no real amounts.

// Brand primary is the near-black default that used to fill the band;
// the print header must ignore it as a fill regardless.
const brand: DocumentFrameBrand = {
  companyName: "Example Renovations LLC",
  tagline: "Kitchens, baths, condo turnover",
  logoUrl: "https://cdn.example.com/logo.svg",
  colors: { primary: "#0f172a", secondary: "#f8fafc", accent: "#C98460" },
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

const safePng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR4nGPYX2ONFTEMLQkAqeRdgcrsUtEAAAAASUVORK5CYII=",
  "base64",
);
const svgBytes = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="#000"/></svg>',
);

function contentStreams(pdf: Buffer): string[] {
  // Frame by declared /Length — compressed bytes can contain the
  // literal "stream\n" / "\nendstream" delimiters.
  const chunks: string[] = [];
  const latin = pdf.toString("latin1");
  for (const match of latin.matchAll(/\/Length (\d+)[^>]*>>\r?\nstream\r?\n/g)) {
    const start = match.index + match[0].length;
    try {
      chunks.push(inflateSync(pdf.subarray(start, start + Number(match[1]))).toString("latin1"));
    } catch {
      // Font/image streams are not content; skip undecodable ones.
    }
  }
  return chunks;
}

interface FilledPath {
  color: [number, number, number];
  width: number;
  height: number;
}

/**
 * Every filled path in the content streams with its fill color and
 * bounding box. Text glyphs are not path fills, so ink-colored text
 * does not register — only painted shapes (the old header band, light
 * panels) do.
 */
function filledPaths(pdf: Buffer): FilledPath[] {
  const paths: FilledPath[] = [];
  for (const stream of contentStreams(pdf)) {
    let color: [number, number, number] = [0, 0, 0];
    let points: Array<[number, number]> = [];
    const tokens = stream.split(/\s+/).filter(Boolean);
    const numbers: number[] = [];
    for (const token of tokens) {
      const value = Number(token);
      if (Number.isFinite(value) && /^-?[\d.]+$/.test(token)) {
        numbers.push(value);
        continue;
      }
      if ((token === "rg" || token === "scn") && numbers.length >= 3) {
        color = [numbers[numbers.length - 3], numbers[numbers.length - 2], numbers[numbers.length - 1]];
      } else if ((token === "m" || token === "l") && numbers.length >= 2) {
        points.push([numbers[numbers.length - 2], numbers[numbers.length - 1]]);
      } else if (token === "c" && numbers.length >= 6) {
        for (let i = numbers.length - 6; i < numbers.length; i += 2) points.push([numbers[i], numbers[i + 1]]);
      } else if (token === "re" && numbers.length >= 4) {
        const [x, y, w, h] = numbers.slice(-4);
        points.push([x, y], [x + w, y + h]);
      } else if (token === "f" || token === "f*" || token === "B" || token === "b") {
        if (points.length > 0) {
          const xs = points.map(([x]) => x);
          const ys = points.map(([, y]) => y);
          paths.push({
            color,
            width: Math.max(...xs) - Math.min(...xs),
            height: Math.max(...ys) - Math.min(...ys),
          });
        }
        points = [];
      } else if (token === "S" || token === "s" || token === "n") {
        points = [];
      }
      numbers.length = 0;
    }
  }
  return paths;
}

/** A large dark fill: the old header band's signature. */
function largeDarkFills(pdf: Buffer): FilledPath[] {
  return filledPaths(pdf).filter(
    (path) => path.width > 400 && path.height > 40 && Math.max(...path.color) < 0.25,
  );
}

/** Copper #C98460 stroke ops (the header/section rules). */
function copperRuleCount(pdf: Buffer): number {
  const stream = contentStreams(pdf).join("\n");
  return (stream.match(/0\.78\d* 0\.51\d* 0\.37\d* SCN/g) ?? []).length;
}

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
  },
  lineItems: [
    { description: "Drywall patch and finish", quantity: 1, unitOfMeasure: "job", lineCost: 500.25 },
    { description: "Tile backsplash install", quantity: 1, unitOfMeasure: "job", lineCost: 400.15 },
  ],
};
const estimateOpts = {
  brand,
  showLineItemDetail: true,
  termsAndConditions: "Example terms.",
  scopeOfWork: "Example scope.",
  finalPrice: 970.49,
};

const contract = {
  status: "draft",
  termsText: "Example contract terms.",
  contractAmount: 8500.49,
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

function invoice(type: "progress" | "final", claimLabel?: string | null) {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    invoiceNumber: 7,
    type,
    status: "sent",
    amount: 1250.99,
    subtotal: 1150.99,
    taxPct: 0,
    taxAmount: 100.0,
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
        claimLabel: claimLabel ?? null,
      },
    ],
  };
}

describe("Copperline print header (white + copper rule, no black band)", () => {
  it("proposal, contract and invoice carry no large dark fill and do carry copper rules", async () => {
    const pdfs = [
      await renderEstimateProposalPdf(estimate, estimateOpts),
      await renderContractPdf(contract, { brand }),
      await renderInvoicePdf(invoice("final"), { brand }),
      await renderInvoicePdf(invoice("progress"), { brand }),
    ];
    for (const pdf of pdfs) {
      expect(largeDarkFills(pdf)).toEqual([]);
      expect(copperRuleCount(pdf)).toBeGreaterThanOrEqual(1);
      expect(extractPdfText(pdf)).toContain("Example Renovations LLC");
    }
  });

  it("the white header repeats on continuation pages without the band returning", async () => {
    const longTerms = Array.from({ length: 60 }, (_, i) => `Example term line ${i + 1} with enough words to wrap across the page width.`).join("\n");
    const pdf = await renderContractPdf({ ...contract, termsText: longTerms }, { brand });
    const text = extractPdfText(pdf);
    expect(text).toMatch(/PAGE 01 \/ 0[2-9]/);
    // Header (company name + copper rule) redrawn on every page.
    expect(text.split("Example Renovations LLC").length - 1).toBeGreaterThanOrEqual(2);
    expect(copperRuleCount(pdf)).toBeGreaterThanOrEqual(2);
    expect(largeDarkFills(pdf)).toEqual([]);
  });
});

describe("whole-dollar proposal/contract totals, cent-exact invoice (Dec 21)", () => {
  it("formats whole dollars rounded, never cents", () => {
    expect(formatDocumentWholeDollars(970.49)).toBe("$970");
    expect(formatDocumentWholeDollars(970.5)).toBe("$971");
    expect(formatDocumentWholeDollars(8500)).toBe("$8,500");
    expect(formatDocumentWholeDollars(null)).toBe("Amount unavailable");
  });

  it("proposal totals are whole dollars; line-item detail stays cent-exact", async () => {
    const text = extractPdfText(await renderEstimateProposalPdf(estimate, estimateOpts));
    expect(text).toContain("$970");
    expect(text).not.toContain("$970.49");
    expect(text).toContain("$900");
    expect(text).not.toContain("$900.40");
    // Line detail is not silently rounded.
    expect(text).toContain("$500.25");
  });

  it("contract agreed amount is whole dollars", async () => {
    const text = extractPdfText(await renderContractPdf(contract, { brand }));
    expect(text).toContain("$8,500");
    expect(text).not.toContain("$8,500.49");
    expect(text).not.toContain("$8,500.00");
  });

  it("progress and final invoices stay cent-exact everywhere", async () => {
    for (const type of ["progress", "final"] as const) {
      const text = extractPdfText(await renderInvoicePdf(invoice(type), { brand }));
      expect(text).toContain("$1,050.37");
      expect(text).toContain("$1,250.99");
      expect(text).toContain("$200.62");
    }
    const progress = extractPdfText(await renderInvoicePdf(invoice("progress"), { brand }));
    expect(progress).toContain("50% complete");
  });
});

describe("D2 label verbatim where unverified/stale claims appear", () => {
  it("the constant is the verbatim D2 wording", () => {
    expect(COPPERLINE_UNVERIFIED_LABEL).toBe("unverified — reference data, confirm before quoting");
  });

  it("proposal snapshot lines and total carry the verbatim label", async () => {
    const snapshot: SendSnapshot = {
      version: 1,
      proposalId: "proposal-example",
      estimateId: "estimate-example",
      checkedAt: "2026-12-26T12:00:00.000Z",
      lines: [
        {
          lineId: "line-1",
          description: "Tile backsplash install",
          quantity: 1,
          unitOfMeasure: "job",
          lineCost: 400.15,
          label: "[claim: unverified — no recorded source/date]",
        },
      ],
      total: 970.49,
      totalLabel: "[claim: unverified — no recorded source/date]",
      finalPrice: 970.49,
      priceLow: null,
      priceHigh: null,
      rangeLabels: { low: null, high: null },
      allowances: [],
    };
    const text = extractPdfText(
      await renderEstimateProposalPdf(estimate, { ...estimateOpts, verifiedSnapshot: snapshot }),
    );
    expect(flat(text)).toContain(COPPERLINE_UNVERIFIED_LABEL);
    expect(text).toContain("$970");
  });

  it("project proposal snapshot allowances carry the verbatim label and whole dollars", async () => {
    const snapshot: SendSnapshot = {
      version: 1,
      proposalId: "proposal-example",
      estimateId: "estimate-example",
      checkedAt: "2026-12-26T12:00:00.000Z",
      lines: [],
      total: 970.49,
      totalLabel: null,
      finalPrice: 970.49,
      priceLow: null,
      priceHigh: null,
      rangeLabels: { low: null, high: null },
      allowances: [
        {
          id: "allowance-1",
          description: "Pendant lighting allowance",
          amount: 850.49,
          label: "[claim: stale — price older than 90 days]",
        },
      ],
    };
    const proposal = {
      companyName: null,
      scopeOfWork: "Example scope.",
      assumptions: null,
      exclusions: null,
      timeline: null,
      priceLow: null,
      priceHigh: null,
      finalPrice: 970.49,
      paymentScheduleJson: null,
      termsAndConditions: null,
      createdAt: new Date("2026-12-26T12:00:00Z"),
      signerName: null,
      signerEmail: null,
      signatureDataUrl: null,
      signedAt: null,
      selections: [],
      allowances: [{ description: "Live allowance edited after send", amount: 1 }],
      estimate: null,
      project: estimate.project,
    };
    const text = extractPdfText(await renderProjectProposalPdf(proposal, brand, null, { verifiedSnapshot: snapshot }));
    expect(flat(text)).toContain(COPPERLINE_UNVERIFIED_LABEL);
    expect(text).toContain("$850");
    expect(text).not.toContain("$850.49");
    expect(text).not.toContain("edited after send");
  });

  it("contract and invoice label only when a claim label is supplied — nothing invented", async () => {
    const labelledContract = extractPdfText(
      await renderContractPdf(contract, { brand, amountClaimLabel: "[claim: unverified — no recorded source/date]" }),
    );
    expect(flat(labelledContract)).toContain(COPPERLINE_UNVERIFIED_LABEL);
    const plainContract = extractPdfText(await renderContractPdf(contract, { brand }));
    expect(plainContract).not.toContain(COPPERLINE_UNVERIFIED_LABEL);

    const labelledInvoice = extractPdfText(
      await renderInvoicePdf(invoice("final", "[claim: stale — price older than 90 days]"), { brand }),
    );
    expect(flat(labelledInvoice)).toContain(COPPERLINE_UNVERIFIED_LABEL);
    const plainInvoice = extractPdfText(await renderInvoicePdf(invoice("final"), { brand }));
    expect(plainInvoice).not.toContain(COPPERLINE_UNVERIFIED_LABEL);

    const plainProposal = extractPdfText(await renderEstimateProposalPdf(estimate, estimateOpts));
    expect(plainProposal).not.toContain(COPPERLINE_UNVERIFIED_LABEL);
  });
});

describe("logo #870: storage-reference bytes only, company-name fallback, SVG rejected", () => {
  it("embeds validated PNG bytes and keeps the company name", async () => {
    for (const pdf of [
      await renderEstimateProposalPdf(estimate, { ...estimateOpts, logoImage: safePng }),
      await renderContractPdf(contract, { brand, logoImage: safePng }),
      await renderInvoicePdf(invoice("final"), { brand, logoImage: safePng }),
    ]) {
      expect(pdf.toString("latin1")).toContain("/Subtype /Image");
      expect(extractPdfText(pdf)).toContain("Example Renovations LLC");
    }
  });

  it("rejects SVG bytes and falls back to the company name (brand logoUrl is never fetched)", async () => {
    for (const pdf of [
      await renderEstimateProposalPdf(estimate, { ...estimateOpts, logoImage: svgBytes }),
      await renderContractPdf(contract, { brand, logoImage: svgBytes }),
      await renderInvoicePdf(invoice("final"), { brand, logoImage: svgBytes }),
      await renderInvoicePdf(invoice("final"), { brand, logoImage: null }),
    ]) {
      expect(pdf.toString("latin1")).not.toContain("/Subtype /Image");
      expect(extractPdfText(pdf)).toContain("Example Renovations LLC");
    }
  });
});
