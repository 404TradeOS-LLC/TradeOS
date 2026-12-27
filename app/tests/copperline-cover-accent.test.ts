jest.mock("../db/client", () => ({ prisma: {} }));
import { renderEstimateProposalPdf } from "../modules/proposal-generator/service";
import {
  isCopperlineCoverImageRef,
  resolveCopperlineAccent,
  copperlineAccentOrDefault,
} from "../modules/documents/pdf-copperline";
import { extractPdfText } from "./helpers/extract-pdf-text";
import type { DocumentFrameBrand } from "../modules/documents/frame";

// Billy Dec 26 23:38-23:39: keep cover, option to leave out; cover
// picture (blueprint/photo, storage bytes only); header/line color
// changeable in Settings (default copper). Synthetic only.
const brand: DocumentFrameBrand = {
  companyName: "Demo — Copperline Builders LLC", tagline: "", logoUrl: null,
  colors: { primary: "#222426", secondary: "#F7F5F1", accent: "#C98460" },
  typography: { style: "Professional", headingFontFamily: "Helvetica-Bold", bodyFontFamily: "Helvetica", accentFontFamily: "Helvetica-Bold" },
  websiteUrl: "https://example.com", phone: "812-555-0100", email: "hello@example.com",
  addressLine1: "100 Example Way", addressLine2: "", city: "Demo Town", state: "IN", postalCode: "47800",
  licenseNumber: "", insuranceSummary: "", bondingSummary: "", serviceAreas: [], certifications: [],
  showPoweredByTradeOS: false, showLicenseNumber: false, showInsuranceSummary: false,
};
const estimate = {
  version: 1, totalPrice: 800, subtotalCost: 800, taxAmount: 0,
  createdAt: new Date("2026-12-26T12:00:00Z"),
  project: { name: "Demo — Maple Street Roof", siteAddress: "200 Example Lane",
    customer: { name: "Demo Customer", email: "demo@example.com" },
    organization: { name: brand.companyName, phone: null, email: null, address: null } },
  lineItems: [{ description: "Demo roofing labor", quantity: 1, unitOfMeasure: "job", lineCost: 800 }],
};
const base = { brand, showLineItemDetail: false, termsAndConditions: "Demo terms." };
const safePng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR4nGPYX2ONFTEMLQkAqeRdgcrsUtEAAAAASUVORK5CYII=", "base64");
const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>');

describe("cover toggle + picture + accent", () => {
  it("cover default ON: Submitted By present, extra page", async () => {
    const withCover = await renderEstimateProposalPdf(estimate as any, { ...base });
    const noCover = await renderEstimateProposalPdf(estimate as any, { ...base, includeCover: false });
    expect(extractPdfText(withCover)).toContain("Submitted By:");
    expect(extractPdfText(noCover)).not.toContain("Submitted By:");
    expect(withCover.length).toBeGreaterThan(noCover.length);
  });
  it("cover picture bytes render; SVG/invalid fall back without throwing", async () => {
    for (const coverImage of [safePng, svg, Buffer.from("not an image"), null]) {
      const pdf = await renderEstimateProposalPdf(estimate as any, {
        ...base, coverImage,
        coverImageRef: { projectId: "demo-project", fileId: "demo-file" },
      });
      expect(extractPdfText(pdf)).toContain("Submitted By:");
    }
  });
  it("cover ref is {projectId,fileId} only — URL/path refs refused", () => {
    expect(isCopperlineCoverImageRef({ projectId: "p", fileId: "f" })).toBe(true);
    expect(isCopperlineCoverImageRef({ projectId: "p", fileId: "f", url: "https://example.com/x.png" })).toBe(false);
    expect(isCopperlineCoverImageRef("https://example.com/x.png")).toBe(false);
    expect(isCopperlineCoverImageRef(null)).toBe(false);
  });
  it("accent: default copper, tint derived, near-black/white refused", () => {
    expect(copperlineAccentOrDefault(null).accent).toBe("#C98460");
    expect(copperlineAccentOrDefault("bogus").accent).toBe("#C98460");
    const blue = resolveCopperlineAccent("#2F5D8A")!;
    expect(blue.accent).toBe("#2F5D8A");
    expect(blue.tint).not.toBe(blue.accent);
    expect(blue.textOnAccent).toBe("#FFFFFF");
    expect(resolveCopperlineAccent("#0a0a0a")).toBeNull();
    expect(resolveCopperlineAccent("#fafafa")).toBeNull();
    expect(resolveCopperlineAccent("red")).toBeNull();
  });
});
