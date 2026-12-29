import { extractPdfText as pdfText } from "./helpers/extract-pdf-text";

jest.mock("../db/client", () => ({ prisma: {} }));
import { renderEstimateProposalPdf, renderProjectProposalPdf } from "../modules/proposal-generator/service";
import type { SendSnapshot } from "../modules/proposals/sendClaims";

// Send-path design §5: a frozen verified snapshot renders its own lines
// (with per-line labels) and its own total label instead of the live
// estimate/proposal amounts. An estimate edit after send must be
// invisible to the customer until a re-gated resend freezes a new
// snapshot. Drafts and legacy sent proposals (no snapshot) fall back
// to the live render.

const brand = {
  companyName: "Canonical Builders", tagline: "", logoUrl: null,
  colors: { primary: "#202225", secondary: "#ffffff", accent: "#C98460" },
  typography: { style: "Professional", headingFontFamily: "Helvetica", bodyFontFamily: "Helvetica", accentFontFamily: "Helvetica" },
  websiteUrl: "", phone: "", email: "", addressLine1: "", addressLine2: "", city: "", state: "", postalCode: "",
  licenseNumber: "", insuranceSummary: "", bondingSummary: "", serviceAreas: [], certifications: [],
  showPoweredByTradeOS: false, showLicenseNumber: false, showInsuranceSummary: false,
};

const LINE_LABEL = "[claim: unverified \u2014 no recorded source/date]";
const TOTAL_LABEL = "[claim: unverified \u2014 no recorded source/date]";

function snapshot(overrides: Partial<SendSnapshot> = {}): SendSnapshot {
  return {
    version: 1,
    proposalId: "proposal-1",
    estimateId: "estimate-1",
    checkedAt: "2026-12-04T12:00:00.000Z",
    lines: [
      {
        lineId: "line-1",
        description: "Copper Pipe",
        quantity: 2,
        unitOfMeasure: "FT",
        lineCost: 20,
        label: LINE_LABEL,
      },
    ],
    total: 20,
    totalLabel: TOTAL_LABEL,
    finalPrice: 20,
    priceLow: null,
    priceHigh: null,
    rangeLabels: { low: null, high: null },
    allowances: [],
    ...overrides,
  };
}

const estimate = {
  version: 1, totalPrice: 20, createdAt: new Date("2026-12-01T00:00:00.000Z"),
  project: {
    name: "Copper re-pipe", siteAddress: "7175 Robertson Rd",
    customer: { name: "TEST Customer", email: "test-customer@example.invalid" },
    organization: { name: "Canonical Builders", phone: null, email: null, address: null },
  },
  // Live lines were edited after the send froze the snapshot.
  lineItems: [{ description: "Copper Pipe (edited after send)", quantity: 5, unitOfMeasure: "FT", lineCost: 50 }],
};
const estimateArgs = {
  brand, showLineItemDetail: false, termsAndConditions: "Terms", finalPrice: 20,
};

const projectProposal = {
  companyName: "Canonical Builders",
  scopeOfWork: "Copper re-pipe",
  assumptions: "Assumptions",
  exclusions: "Exclusions",
  timeline: "Two weeks",
  priceLow: null,
  priceHigh: null,
  finalPrice: 8500,
  paymentScheduleJson: [],
  termsAndConditions: "Terms",
  createdAt: new Date("2026-12-01T00:00:00.000Z"),
  signerName: null,
  signerEmail: null,
  signatureDataUrl: null,
  signedAt: null,
  project: {
    name: "Copper re-pipe", siteAddress: "7175 Robertson Rd",
    customer: { name: "TEST Customer", email: "test-customer@example.invalid" },
    organization: { name: "Canonical Builders", phone: null, email: null, address: null },
  },
};

describe("Proposal PDF verified-snapshot labels", () => {
  it("renders the frozen snapshot lines and labels, not the edited live lines", async () => {
    const pdf = await renderEstimateProposalPdf(estimate, {
      ...estimateArgs,
      verifiedSnapshot: snapshot(),
    });
    const text = pdfText(pdf);
    expect(text).toContain("Copper Pipe");
    expect(text).not.toContain("edited after send");
    // Dec 27 D3: paper carries the verbatim D2 label once per labelled
    // amount (line + total), never the raw internal claim tag.
    expect(text).not.toContain("[claim:");
    expect(text).not.toContain("no recorded source/date");
    expect(text.split("unverified \u2014 reference data, confirm before quoting").length - 1).toBe(2);
    expect(text).toContain("$20.00");
  });

  it("falls back to the live render without a snapshot (drafts / legacy sends)", async () => {
    const pdf = await renderEstimateProposalPdf(estimate, estimateArgs);
    const text = pdfText(pdf);
    expect(text).toContain("edited after send");
    expect(text).not.toContain("no recorded source/date");
  });

  it("renders the frozen headline price and total label on the project proposal PDF", async () => {
    const frozen = snapshot({
      lines: [],
      total: 9000,
      finalPrice: 9000,
      totalLabel: "[claim: unverified \u2014 contractor-stated \u2014 confirm before quoting]",
    });
    const pdf = await renderProjectProposalPdf(projectProposal, brand, null, { verifiedSnapshot: frozen });
    const text = pdfText(pdf);
    expect(text).toContain("$9,000");
    expect(text).not.toContain("$9,000.00");
    expect(text).not.toContain("$8,500");
    expect(text).not.toContain("[claim:");
    expect(text).not.toContain("contractor-stated");
    expect(text).toContain("unverified \u2014 reference data, confirm before quoting");
  });

  it("frozen null text suppresses renderer defaults on both PDF paths; no placeholder defaults (Dec 27)", async () => {
    // A present frozen null means the customer was sent no text for the
    // field: substituting DEFAULT_TERMS / default assumptions etc. would
    // put words in the PDF the contractor never froze. A legacy snapshot
    // without the text fields keeps the live/default fallback.
    const frozenNulls = snapshot({
      companyName: "",
      scopeOfWork: null,
      assumptions: null,
      exclusions: null,
      timeline: null,
      termsAndConditions: null,
    });
    const projectText = pdfText(
      await renderProjectProposalPdf(projectProposal, brand, null, { verifiedSnapshot: frozenNulls })
    );
    expect(projectText).not.toContain("valid for 30 days");
    expect(projectText).not.toContain("currently documented site conditions");
    expect(projectText).not.toContain("Exclusions will be finalized");
    expect(projectText).not.toContain("Scheduling to be confirmed");
    // Live text edited after send stays invisible too.
    expect(projectText).not.toContain("Two weeks");

    const estimateText = pdfText(
      await renderEstimateProposalPdf(estimate, {
        ...estimateArgs,
        termsAndConditions: "",
        scopeOfWork: null,
        assumptions: null,
        exclusions: null,
        timeline: null,
        verifiedSnapshot: frozenNulls,
      })
    );
    expect(estimateText).not.toContain("valid for 30 days");
    expect(estimateText).not.toContain("currently documented site conditions");
    expect(estimateText).not.toContain("Exclusions will be finalized");
    expect(estimateText).not.toContain("Scheduling to be confirmed");

    const legacyText = pdfText(
      await renderProjectProposalPdf(
        { ...projectProposal, assumptions: null, exclusions: null, timeline: null, termsAndConditions: null },
        brand,
        null,
        { verifiedSnapshot: snapshot() }
      )
    );
    // Dec 27 no-placeholder rule: legacy absence also prints no defaults.
    expect(legacyText).not.toContain("valid for 30 days");
    expect(legacyText).not.toContain("currently documented site conditions");
  });
});
