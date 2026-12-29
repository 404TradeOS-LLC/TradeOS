import { extractPdfText } from "./helpers/extract-pdf-text";

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const ORG_NAME = "404 TradeOS LLC";
const DOCUMENT_COMPANY = "Demo Contractor Co.";

const getProfileMock = jest.fn();
const getDocumentSettingsMock = jest.fn();
const getPreviewMock = jest.fn();
const mockPrisma = {
  organization: { findUnique: jest.fn() },
  organizationSettings: { findUnique: jest.fn() },
  brandProfile: { findUnique: jest.fn() },
  proposal: { findFirst: jest.fn() },
  estimate: { findFirst: jest.fn() },
  invoice: { findFirst: jest.fn() },
  settingsAssetUpload: { findUnique: jest.fn() },
};

jest.mock("../db/client", () => ({ prisma: mockPrisma }));
jest.mock("../modules/brand-studio/service", () => {
  const actual = jest.requireActual("../modules/brand-studio/service");
  return {
    ...actual,
    BrandStudioService: jest.fn().mockImplementation(() => ({
      getProfile: getProfileMock,
      getDocumentSettings: getDocumentSettingsMock,
      getPreview: getPreviewMock,
    })),
  };
});
jest.mock("../modules/intelligence/service", () => ({
  ActivityTimelineService: jest.fn().mockImplementation(() => ({
    record: jest.fn().mockResolvedValue(undefined),
  })),
}));

import { ProposalGeneratorService } from "../modules/proposal-generator/service";
import { InvoicesService } from "../modules/invoices/service";

function mockUnconfiguredOrgBrand() {
  mockPrisma.organization.findUnique.mockResolvedValue({
    name: ORG_NAME,
    phone: null,
    email: null,
    address: null,
    logoUrl: null,
  });
  mockPrisma.organizationSettings.findUnique.mockResolvedValue({ settingsJson: {} });
  mockPrisma.brandProfile.findUnique.mockResolvedValue(null);
  // The real BrandStudioService backfills an unconfigured display name
  // with the organization record name — that backfill is exactly what used
  // to shadow the document's own company name.
  getProfileMock.mockResolvedValue({
    companyDisplayName: ORG_NAME,
    tagline: "",
    logoUrl: "",
    logoDarkUrl: "",
    logoLightUrl: "",
    primaryColor: "",
    secondaryColor: "",
    accentColor: "",
    websiteUrl: "",
    phone: "",
    email: "",
    addressLine1: "",
    addressLine2: "",
    city: "",
    state: "",
    postalCode: "",
    licenseNumber: "",
    insuranceSummary: "",
    bondingSummary: "",
  });
  getDocumentSettingsMock.mockResolvedValue({ showPoweredByTradeOS: false, showLicenseNumber: true, showInsuranceSummary: true });
  getPreviewMock.mockResolvedValue({
    resolvedLogoUrls: { logoUrl: null },
    validatedColors: { primary: "#0f172a", secondary: "#f8fafc", accent: "#c2410c" },
    typography: {
      style: "Professional",
      headingFontFamily: "sans-serif",
      bodyFontFamily: "sans-serif",
      accentFontFamily: "monospace",
    },
  });
}

const project = {
  name: "Demo Unit A — Condo Turnover",
  siteAddress: null,
  customer: { name: "Demo Unit A", email: null },
  organization: { name: ORG_NAME, phone: null, email: null, address: null },
};

describe("customer PDFs carry the document company name (beta item #3)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUnconfiguredOrgBrand();
  });

  it("proposal PDF prints the stored proposal company name, not the org record name", async () => {
    mockPrisma.proposal.findFirst.mockResolvedValue({
      id: "prop-1",
      companyName: DOCUMENT_COMPANY,
      scopeOfWork: "Condo turnover scope",
      assumptions: null,
      exclusions: null,
      timeline: null,
      priceLow: null,
      priceHigh: null,
      finalPrice: 604,
      paymentScheduleJson: null,
      termsAndConditions: null,
      createdAt: new Date("2026-12-01T12:00:00Z"),
      signerName: null,
      signerEmail: null,
      signatureDataUrl: null,
      signedAt: null,
      project,
    });

    const doc = await new ProposalGeneratorService().generateProjectProposal({ proposalId: "prop-1", orgId: ORG_ID });
    const text = extractPdfText(doc.buffer);
    expect(text).toContain(DOCUMENT_COMPANY);
    expect(text).not.toContain(ORG_NAME);
  });

  it("estimate-linked proposal PDF prints the caller-supplied company name, not the org record name", async () => {
    mockPrisma.estimate.findFirst.mockResolvedValue({
      version: 1,
      totalPrice: 604,
      createdAt: new Date("2026-12-01T12:00:00Z"),
      project,
      lineItems: [{ description: "Condo turnover", quantity: 1, unitOfMeasure: "job", lineCost: 604 }],
    });

    const doc = await new ProposalGeneratorService().generateProposal({
      estimateId: "est-1",
      orgId: ORG_ID,
      companyName: DOCUMENT_COMPANY,
      finalPrice: 604,
    });
    const text = extractPdfText(doc.buffer);
    expect(text).toContain(DOCUMENT_COMPANY);
    expect(text).not.toContain(ORG_NAME);
  });

  it("invoice PDF inherits the linked proposal company name, not the org record name", async () => {
    mockPrisma.invoice.findFirst.mockResolvedValue({
      id: "inv-1",
      invoiceNumber: 1,
      type: "full",
      status: "draft",
      amount: 604,
      subtotal: 604,
      taxPct: 0,
      taxAmount: 0,
      dueDate: new Date("2026-12-15T12:00:00Z"),
      createdAt: new Date("2026-12-01T12:00:00Z"),
      percentComplete: null,
      proposalId: "prop-1",
      projectId: "project-1",
      project,
      lineItems: [{ description: "Condo turnover", quantity: 1, unitOfMeasure: "job", unitPrice: 604, lineTotal: 604 }],
      payments: [],
    });
    mockPrisma.proposal.findFirst.mockResolvedValue({ companyName: DOCUMENT_COMPANY });

    const doc = await new InvoicesService().getPdf("inv-1", ORG_ID);
    const text = extractPdfText(doc.buffer);
    expect(text).toContain(DOCUMENT_COMPANY);
    expect(text).not.toContain(ORG_NAME);
  });

  it("invoice PDF without a linked proposal keeps the org record name", async () => {
    mockPrisma.invoice.findFirst.mockResolvedValue({
      id: "inv-1",
      invoiceNumber: 1,
      type: "full",
      status: "draft",
      amount: 604,
      subtotal: 604,
      taxPct: 0,
      taxAmount: 0,
      dueDate: new Date("2026-12-15T12:00:00Z"),
      createdAt: new Date("2026-12-01T12:00:00Z"),
      percentComplete: null,
      proposalId: null,
      projectId: "project-1",
      project,
      lineItems: [{ description: "Condo turnover", quantity: 1, unitOfMeasure: "job", unitPrice: 604, lineTotal: 604 }],
      payments: [],
    });

    const doc = await new InvoicesService().getPdf("inv-1", ORG_ID);
    const text = extractPdfText(doc.buffer);
    expect(text).toContain(ORG_NAME);
    expect(mockPrisma.proposal.findFirst).not.toHaveBeenCalled();
  });

  it("an explicitly configured Brand Studio display name still wins over the document name", async () => {
    mockPrisma.brandProfile.findUnique.mockResolvedValue({ companyDisplayName: "Brand Studio Co." });
    getProfileMock.mockResolvedValue({
      companyDisplayName: "Brand Studio Co.",
      tagline: "",
      logoUrl: "",
      logoDarkUrl: "",
      logoLightUrl: "",
      primaryColor: "",
      secondaryColor: "",
      accentColor: "",
      websiteUrl: "",
      phone: "",
      email: "",
      addressLine1: "",
      addressLine2: "",
      city: "",
      state: "",
      postalCode: "",
      licenseNumber: "",
      insuranceSummary: "",
      bondingSummary: "",
    });
    mockPrisma.proposal.findFirst.mockResolvedValue({
      id: "prop-1",
      companyName: DOCUMENT_COMPANY,
      scopeOfWork: "Condo turnover scope",
      assumptions: null,
      exclusions: null,
      timeline: null,
      priceLow: null,
      priceHigh: null,
      finalPrice: 604,
      paymentScheduleJson: null,
      termsAndConditions: null,
      createdAt: new Date("2026-12-01T12:00:00Z"),
      signerName: null,
      signerEmail: null,
      signatureDataUrl: null,
      signedAt: null,
      project,
    });

    const doc = await new ProposalGeneratorService().generateProjectProposal({ proposalId: "prop-1", orgId: ORG_ID });
    const text = extractPdfText(doc.buffer);
    expect(text).toContain("Brand Studio Co.");
    expect(text).not.toContain(DOCUMENT_COMPANY);
  });

  it("an explicitly frozen blank company name suppresses live branding on both proposal PDF paths", async () => {
    const frozenBlank = {
      version: 1 as const,
      proposalId: "prop-1",
      estimateId: "est-1",
      checkedAt: "2026-12-28T12:00:00.000Z",
      lines: [],
      total: 604,
      totalLabel: null,
      finalPrice: 604,
      priceLow: null,
      priceHigh: null,
      rangeLabels: { low: null, high: null },
      allowances: [],
      companyName: "",
    };
    mockPrisma.proposal.findFirst.mockResolvedValue({
      id: "prop-1",
      companyName: DOCUMENT_COMPANY,
      scopeOfWork: "Condo turnover scope",
      assumptions: null,
      exclusions: null,
      timeline: null,
      priceLow: null,
      priceHigh: null,
      finalPrice: 604,
      paymentScheduleJson: null,
      termsAndConditions: null,
      createdAt: new Date("2026-12-01T12:00:00Z"),
      signerName: null,
      signerEmail: null,
      signatureDataUrl: null,
      signedAt: null,
      project,
    });
    const projectDoc = await new ProposalGeneratorService().generateProjectProposal({
      proposalId: "prop-1",
      orgId: ORG_ID,
      verifiedSnapshot: frozenBlank,
    });
    expect(extractPdfText(projectDoc.buffer)).not.toContain(ORG_NAME);
    expect(extractPdfText(projectDoc.buffer)).not.toContain(DOCUMENT_COMPANY);

    mockPrisma.estimate.findFirst.mockResolvedValue({
      version: 1,
      totalPrice: 604,
      createdAt: new Date("2026-12-01T12:00:00Z"),
      project,
      lineItems: [{ description: "Condo turnover", quantity: 1, unitOfMeasure: "job", lineCost: 604 }],
    });
    const estimateDoc = await new ProposalGeneratorService().generateProposal({
      estimateId: "est-1",
      orgId: ORG_ID,
      companyName: "",
      finalPrice: 604,
      verifiedSnapshot: frozenBlank,
    });
    expect(extractPdfText(estimateDoc.buffer)).not.toContain(ORG_NAME);
  });
});
