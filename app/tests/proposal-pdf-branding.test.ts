import { extractPdfText as pdfText } from "./helpers/extract-pdf-text";

const mockPrisma = { estimate: { findFirst: jest.fn() } };
const mockGetDocumentBrand = jest.fn();

jest.mock("../db/client", () => ({ prisma: mockPrisma }));
// Only getDocumentBrand (the DB-backed brand load) is mocked. The pure
// helpers the proposal service also imports from this module
// (resolveIncludeCover) must stay real, or the service crashes with
// "resolveIncludeCover is not a function".
jest.mock("../modules/documents/branding", () => ({
  ...jest.requireActual("../modules/documents/branding"),
  getDocumentBrand: mockGetDocumentBrand,
}));

import { ProposalGeneratorService, renderEstimateProposalPdf } from "../modules/proposal-generator/service";

const brand = {
  companyName: "Canonical Builders",
  tagline: "Built to last",
  logoUrl: null,
  colors: { primary: "#202225", secondary: "#ffffff", accent: "#C98460" },
  typography: { style: "Professional", headingFontFamily: "Helvetica", bodyFontFamily: "Helvetica", accentFontFamily: "Helvetica" },
  websiteUrl: "", phone: "", email: "", addressLine1: "", addressLine2: "", city: "", state: "", postalCode: "",
  licenseNumber: "", insuranceSummary: "", bondingSummary: "", serviceAreas: [], certifications: [],
  showPoweredByTradeOS: false, showLicenseNumber: false, showInsuranceSummary: false,
};



describe("Trusted proposal logo bytes", () => {
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR4nGPYX2ONFTEMLQkAqeRdgcrsUtEAAAAASUVORK5CYII=", "base64");
  const estimate = {
    version: 1, totalPrice: 3000, createdAt: new Date("2026-10-01T12:00:00Z"),
    project: { name: "Kitchen", siteAddress: null, customer: { name: "Client", email: null }, organization: { name: "Canonical Builders", phone: null, email: null, address: null } },
    lineItems: [{ description: "Cabinet prep", quantity: 1, unitOfMeasure: "job", lineCost: 3000 }],
  };
  const args = {
    brand, showLineItemDetail: false, termsAndConditions: "Terms", finalPrice: 3000,
  };

  it("embeds bounded image bytes in the contractor-branded PDF", async () => {
    const pdf = await renderEstimateProposalPdf(estimate, { ...args, logoImage: png });
    expect(pdf.toString("latin1")).toContain("/Subtype /Image");
    expect(pdfText(pdf)).toContain("Canonical Builders");
  });

  it("omits invalid image bytes and preserves the fallback company name", async () => {
    const pdf = await renderEstimateProposalPdf(estimate, { ...args, logoImage: Buffer.from("http://evil.example.com") });
    expect(pdf.toString("latin1")).not.toContain("/Subtype /Image");
    expect(pdfText(pdf)).toContain("Canonical Builders");
  });

  it("never embeds Brand Studio's resolved logo URL as a proposal logo (#870)", async () => {
    const pdf = await renderEstimateProposalPdf(estimate, {
      ...args,
      brand: { ...brand, logoUrl: "/brand/horizontal-light-1600.png" },
    });
    expect(pdf.toString("latin1")).not.toContain("/Subtype /Image");
    expect(pdfText(pdf)).toContain("Canonical Builders");
  });
});

describe("Proposal PDF organization branding", () => {
  beforeEach(() => {
    mockGetDocumentBrand.mockResolvedValue(brand);
    mockPrisma.estimate.findFirst.mockResolvedValue({
      version: 1, totalPrice: 3000, createdAt: new Date("2026-10-01T12:00:00Z"),
      project: { name: "Kitchen", siteAddress: null, customer: { name: "Client", email: null }, organization: { name: "Canonical Builders" } },
      lineItems: [{ description: "Cabinet prep", quantity: 1, unitOfMeasure: "job", lineCost: 3000 }],
    });
  });
  afterEach(() => jest.clearAllMocks());

  it("keeps customer-facing proposal headers contractor-branded without forced platform advertising", async () => {
    const doc = await new ProposalGeneratorService().generateProposal({ estimateId: "est-1", orgId: "org-1", finalPrice: 3000 });
    const text = pdfText(doc.buffer);
    expect(text).toContain("Canonical Builders");
    expect(text).not.toContain("TRADEOS");
    expect(text).not.toContain("Powered by TradeOS");
  });

  it("respects the explicit powered-by setting in the proposal footer", async () => {
    mockGetDocumentBrand.mockResolvedValue({ ...brand, showPoweredByTradeOS: true });
    const doc = await new ProposalGeneratorService().generateProposal({ estimateId: "est-1", orgId: "org-1", finalPrice: 3000 });
    expect(pdfText(doc.buffer)).toContain("Powered by TradeOS");
  });
});
