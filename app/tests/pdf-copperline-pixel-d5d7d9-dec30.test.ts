jest.mock("../db/client", () => ({ prisma: {} }));
import {
  renderChangeOrderPdf,
  renderProjectSchedulePdf,
  renderSelectionsSignOffPdf,
  type CopperlineRemainingOptions,
} from "../modules/documents/pdf-copperline-remaining";
import { renderContractPdf } from "../modules/contracts/pdf";
import { renderEstimateProposalPdf } from "../modules/proposal-generator/service";
import { extractPdfText, extractPdfTextStreams } from "./helpers/extract-pdf-text";
import type { DocumentFrameBrand } from "../modules/documents/frame";

// Billy Dec 30, 2026 accepted Forge pixel recommendations D5/D7/D9
// (design-pixel-accept-dec30 packet): D5 Selections estimator email
// orphan page-break, D7 small document-type label on cover pages,
// D9 drop the contract stage line. Synthetic fixtures only.
const opts: CopperlineRemainingOptions = {
  brand: {
    companyName: "Demo — Copperline Builders LLC",
    contactLines: ["100 Example Way, Demo Town, IN 47800", "812-555-0100", "hello@example.com"],
    accent: "#C98460",
  },
  estimator: { name: "Demo Estimator", phone: "812-555-0101", email: "estimator@example.com" },
};
const base = {
  projectName: "Demo — Maple Street Bath",
  customerName: "Demo Customer",
  siteAddress: "200 Example Lane",
  date: new Date("2026-12-26T12:00:00Z"),
};

const brand: DocumentFrameBrand = {
  companyName: "Demo — Copperline Builders LLC", tagline: "", logoUrl: null,
  colors: { primary: "#222426", secondary: "#F7F5F1", accent: "#C98460" },
  typography: { style: "Professional", headingFontFamily: "Helvetica-Bold", bodyFontFamily: "Helvetica", accentFontFamily: "Helvetica-Bold" },
  websiteUrl: "https://example.com", phone: "812-555-0100", email: "hello@example.com",
  addressLine1: "100 Example Way", addressLine2: "", city: "Demo Town", state: "IN", postalCode: "47800",
  licenseNumber: "", insuranceSummary: "", bondingSummary: "", serviceAreas: [], certifications: [],
  showPoweredByTradeOS: false, showLicenseNumber: false, showInsuranceSummary: false,
};

describe("D5 estimator block keep-together", () => {
  it("selections: estimator email never orphans alone on its own page (Dec 29 doc 06 fixture)", async () => {
    const pdf = await renderSelectionsSignOffPdf({
      ...base, status: "action_required",
      items: [
        { label: "Demo tile", chosenOption: "Demo matte tile", status: "confirmed", allowanceAmount: 1200.49 },
        { label: "Demo vanity", status: "action_required", dueDate: new Date("2027-01-05T12:00:00Z"), allowanceAmount: 800, unverified: true },
      ],
      allowances: [{ description: "Demo fixtures allowance", amount: 500.51 }],
    }, opts);
    const streams = extractPdfTextStreams(pdf);
    const emailPage = streams.find((stream) => stream.includes("estimator@example.com"));
    expect(emailPage).toBeDefined();
    // The whole estimator block stays together: heading, name and phone
    // travel with the email instead of stranding it under a bare header.
    expect(emailPage).toContain("Estimator");
    expect(emailPage).toContain("Demo Estimator");
    expect(emailPage).toContain("812-555-0101");
    // Doc 06 re-capture Dec 30: the block fits page 2 — no page 3.
    expect(extractPdfText(pdf)).toContain("PAGE 02 / 02");
  });
});

describe("D7 cover document-type label", () => {
  it("selections cover names the document type; no-cover variant has no label", async () => {
    const withCover = await renderSelectionsSignOffPdf({ ...base, items: [] }, opts);
    expect(extractPdfTextStreams(withCover)[0]).toContain("SELECTIONS SIGN-OFF");
    const noCover = await renderSelectionsSignOffPdf(
      { ...base, items: [] }, { ...opts, includeCover: false });
    expect(extractPdfText(noCover)).not.toContain("SELECTIONS SIGN-OFF");
  });

  it("schedule and change-order covers name their document type", async () => {
    const schedule = await renderProjectSchedulePdf({ ...base, milestones: [] }, opts);
    expect(extractPdfTextStreams(schedule)[0]).toContain("PROJECT SCHEDULE");
    const changeOrder = await renderChangeOrderPdf(
      { ...base, coNumber: 3, description: "Demo change.", lines: [] },
      { ...opts, includeCover: true });
    expect(extractPdfTextStreams(changeOrder)[0]).toContain("CHANGE ORDER");
  });

  it("proposal cover names the document type", async () => {
    const estimate = {
      version: 1, totalPrice: 800, subtotalCost: 800, taxAmount: 0,
      createdAt: new Date("2026-12-26T12:00:00Z"),
      project: { name: "Demo — Maple Street Roof", siteAddress: "200 Example Lane",
        customer: { name: "Demo Customer", email: "demo@example.com" },
        organization: { name: brand.companyName, phone: null, email: null, address: null } },
      lineItems: [{ description: "Demo roofing labor", quantity: 1, unitOfMeasure: "job", lineCost: 800 }],
    };
    const pdf = await renderEstimateProposalPdf(estimate as any, {
      brand, showLineItemDetail: false, termsAndConditions: "Demo terms.",
    });
    expect(extractPdfTextStreams(pdf)[0]).toContain("PROPOSAL");
  });
});

describe("D9 contract stage line dropped", () => {
  const contract = (status: string) => ({
    status,
    termsText: "Existing contract terms.",
    contractAmount: 8500,
    scopeOfWork: "Scope",
    signerName: status === "signed" ? "Customer" : null,
    signedAt: status === "signed" ? new Date("2026-08-24T00:00:00.000Z") : null,
    createdAt: new Date("2026-08-23T00:00:00.000Z"),
    project: { name: "Main Street", siteAddress: "1 Main St", customer: { name: "Customer" } },
  });

  it.each(["signed", "pending_signature", "voided"])(
    "%s contract carries no internal stage line, status still shown",
    async (status) => {
      const text = extractPdfText(await renderContractPdf(contract(status), { brand }));
      // Stage-line wording (lowercase "signature"); the title-row status
      // ("Pending Signature") is customer-facing and stays.
      expect(text).not.toContain("Pending signature");
      expect(text).not.toContain("Created →");
      expect(text).toContain("Contract");
      expect(text).toContain("Scope of work");
    },
  );
});
