jest.mock("../db/client", () => ({ prisma: {} }));
import {
  includeCoverDefaultFromCoverMode,
  resolveIncludeCover,
} from "../modules/documents/branding";
import { renderEstimateProposalPdf } from "../modules/proposal-generator/service";
import { extractPdfText } from "./helpers/extract-pdf-text";
import type { DocumentFrameBrand } from "../modules/documents/frame";

// Document settings (Figma 1503:3243/3372, Dec 27): org include-cover
// default bound to defaultCoverMode (none/editorial, no migration);
// precedence explicit input > org default > ON. Synthetic only.
const brand: DocumentFrameBrand = {
  companyName: "Demo Construction", tagline: "", logoUrl: null,
  colors: { primary: "#222426", secondary: "#F7F5F1", accent: "#C98460" },
  typography: { style: "Professional", headingFontFamily: "Helvetica-Bold", bodyFontFamily: "Helvetica", accentFontFamily: "Helvetica-Bold" },
  websiteUrl: "https://example.com", phone: "812-555-0100", email: "demo@example.com",
  addressLine1: "100 Example Way", addressLine2: "", city: "Demo Town", state: "IN", postalCode: "47800",
  licenseNumber: "", insuranceSummary: "", bondingSummary: "", serviceAreas: [], certifications: [],
  showPoweredByTradeOS: false, showLicenseNumber: false, showInsuranceSummary: false,
};
const estimate = {
  version: 1, totalPrice: 12400, subtotalCost: 12400, taxAmount: 0,
  createdAt: new Date("2026-12-27T12:00:00Z"),
  project: { name: "Demo — Kitchen Remodel", siteAddress: "200 Example Lane",
    customer: { name: "Demo Customer", email: "demo@example.com" },
    organization: { name: brand.companyName, phone: null, email: null, address: null } },
  lineItems: [{ description: "Demo — Cabinetry & hardware", quantity: 1, unitOfMeasure: "job", lineCost: 12400 }],
};

describe("include-cover org default + precedence", () => {
  it("defaultCoverMode mapping: none off, everything else on, default ON", () => {
    expect(includeCoverDefaultFromCoverMode("none")).toBe(false);
    expect(includeCoverDefaultFromCoverMode("editorial")).toBe(true);
    expect(includeCoverDefaultFromCoverMode("minimal")).toBe(true);
    expect(includeCoverDefaultFromCoverMode("photo-forward")).toBe(true);
    expect(includeCoverDefaultFromCoverMode("")).toBe(true);
    expect(includeCoverDefaultFromCoverMode(null)).toBe(true);
    expect(includeCoverDefaultFromCoverMode(undefined)).toBe(true);
  });

  it("precedence: explicit input > org default > ON", () => {
    expect(resolveIncludeCover(true, { includeCoverDefault: false })).toBe(true);
    expect(resolveIncludeCover(false, { includeCoverDefault: true })).toBe(false);
    expect(resolveIncludeCover(undefined, { includeCoverDefault: false })).toBe(false);
    expect(resolveIncludeCover(undefined, { includeCoverDefault: true })).toBe(true);
    expect(resolveIncludeCover(undefined, { defaultCoverMode: "none" })).toBe(false);
    expect(resolveIncludeCover(undefined, { defaultCoverMode: "editorial" })).toBe(true);
    expect(resolveIncludeCover(undefined, {})).toBe(true);
    expect(resolveIncludeCover(undefined, null)).toBe(true);
    expect(resolveIncludeCover(undefined, undefined)).toBe(true);
  });

  it("org default off (none) renders no cover; explicit true wins over it", async () => {
    const orgOff = { ...brand, includeCoverDefault: false, defaultCoverMode: "none" };
    const noCover = await renderEstimateProposalPdf(estimate as any, {
      brand: orgOff, showLineItemDetail: false, termsAndConditions: "Demo terms.",
    });
    expect(extractPdfText(noCover)).not.toContain("Submitted By:");

    const explicitOn = await renderEstimateProposalPdf(estimate as any, {
      brand: orgOff, showLineItemDetail: false, termsAndConditions: "Demo terms.",
      includeCover: true,
    });
    expect(extractPdfText(explicitOn)).toContain("Submitted By:");
  });

  it("org default on renders cover; explicit false wins over it", async () => {
    const orgOn = { ...brand, includeCoverDefault: true, defaultCoverMode: "editorial" };
    const withCover = await renderEstimateProposalPdf(estimate as any, {
      brand: orgOn, showLineItemDetail: false, termsAndConditions: "Demo terms.",
    });
    expect(extractPdfText(withCover)).toContain("Submitted By:");

    const explicitOff = await renderEstimateProposalPdf(estimate as any, {
      brand: orgOn, showLineItemDetail: false, termsAndConditions: "Demo terms.",
      includeCover: false,
    });
    expect(extractPdfText(explicitOff)).not.toContain("Submitted By:");
  });
});
