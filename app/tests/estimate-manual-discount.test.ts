/**
 * Lane A (Dec 26, 2026): manual contractor-entered discount / stated
 * total. Exact Crowell case: 9 labor lines, 27h × $30 = $810, Billy's
 * stated total $800 → Discount −$10.00, total $800.00 everywhere.
 * The Athena stated-total parser refusal (§12) is untouched and is
 * covered by athena-stated-total.test.ts; here we only prove manual
 * discount is refused ON Athena stated-total estimates.
 */

const crowellLines = [
  { description: "Contents / furniture cleanout — all rooms, to dumpster", quantity: 8 },
  { description: "Upstairs carpet removal, approx. 600 sq ft", quantity: 4 },
  { description: "Remove 2 toilets", quantity: 2 },
  { description: "Remove half knee wall", quantity: 2 },
  { description: "Kitchen countertops + sink removal", quantity: 3 },
  { description: "Remove 2 upstairs bathroom vanities", quantity: 3 },
  { description: "Appliances pulled carefully for resale", quantity: 2 },
  { description: "Protect downstairs flooring", quantity: 1 },
  { description: "Final broom sweep / debris pass", quantity: 2 },
].map((line, index) => ({
  id: `line-${index + 1}`,
  estimateId: "estimate-1",
  costItemId: null,
  assemblyId: null,
  description: line.description,
  quantity: line.quantity,
  unitOfMeasure: "HR",
  unitCost: 30,
  lineCost: line.quantity * 30,
  sortOrder: index + 1,
  section: "Labor",
  costType: "labor",
  taxable: false,
  sourceKey: null,
}));

interface FakeEstimate {
  id: string;
  orgId: string;
  projectId: string;
  version: number;
  status: string;
  overheadPct: number;
  profitPct: number;
  targetMarginPct: number | null;
  subtotalCost: number;
  totalPrice: number;
  taxPct: number;
  taxAmount: number;
  pricingBasis: string;
  statedTotal: number | null;
  discountAmount: number;
  manualStatedTotal: number | null;
  exclusionsReviewedAt: Date | null;
  priceSourcesReviewedAt: Date | null;
  priceSourcesReviewedRevision: string | null;
  createdAt: Date;
  lineItems: typeof crowellLines;
}

let estimate: FakeEstimate;

function freshEstimate(overrides: Partial<FakeEstimate> = {}): FakeEstimate {
  return {
    id: "estimate-1",
    orgId: "org-1",
    projectId: "project-1",
    version: 1,
    status: "draft",
    overheadPct: 0,
    profitPct: 0,
    targetMarginPct: null,
    subtotalCost: 810,
    totalPrice: 810,
    taxPct: 0,
    taxAmount: 0,
    pricingBasis: "catalog",
    statedTotal: null,
    discountAmount: 0,
    manualStatedTotal: null,
    exclusionsReviewedAt: new Date(),
    priceSourcesReviewedAt: new Date(),
    priceSourcesReviewedRevision: priceReviewRevision(crowellLines),
    createdAt: new Date("2026-12-26T00:00:00Z"),
    lineItems: crowellLines.map((line) => ({ ...line })),
    ...overrides,
  };
}

const mockPrisma = {
  estimate: {
    findFirst: jest.fn(async () => estimate),
    update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
      // Prisma ignores undefined fields; mirror that.
      for (const [key, value] of Object.entries(data)) {
        if (value !== undefined) (estimate as unknown as Record<string, unknown>)[key] = value;
      }
      return estimate;
    }),
  },
  proposal: { updateMany: jest.fn(async () => ({ count: 0 })) },
  changeOrder: { findMany: jest.fn(async () => []) },
  changeOrderBilling: { groupBy: jest.fn(async () => []) },
  organization: { findUnique: jest.fn(async () => null) },
};

jest.mock("../db/client", () => ({ prisma: mockPrisma }));
jest.mock("../modules/cost-database/service", () => ({
  CostDatabaseService: jest.fn().mockImplementation(() => ({})),
}));
jest.mock("../modules/assemblies-database/service", () => ({
  AssembliesDatabaseService: jest.fn().mockImplementation(() => ({})),
}));
jest.mock("../modules/intelligence/service", () => ({
  ActivityTimelineService: jest.fn().mockImplementation(() => ({ record: jest.fn(async () => undefined) })),
}));
jest.mock("../modules/email/documentDelivery", () => ({
  assertDocumentEmailConfigured: jest.fn(),
  capDocumentEmailLines: (lines: unknown[]) => ({ lines, omittedLineCount: 0 }),
  DocumentEmailNotConfiguredError: class DocumentEmailNotConfiguredError extends Error {},
  enqueueDocumentEmail: jest.fn(async () => ({ id: "outbox-1" })),
}));
jest.mock("../modules/documents/branding", () => ({
  ...jest.requireActual("../modules/documents/branding"),
  getDocumentBrand: jest.fn(async () => ({})),
  resolveOrganizationCompanyName: jest.fn(async () => "Acme Builders"),
}));

import { EstimateEngineService } from "../modules/estimate-engine/service";
import { priceReviewRevision } from "../modules/estimate-engine/priceReviewRevision";
import {
  isManualDiscountEnabled,
  manualDiscountRefusal,
  resolveManualDiscount,
} from "../modules/estimate-engine/manualDiscount";
import { buildSendClaimsForEstimate } from "../modules/proposals/sendClaims";
import { renderEstimateProposalPdf, renderProjectProposalPdf } from "../modules/proposal-generator/service";
import { InvoicesService } from "../modules/invoices/service";
import { extractPdfText } from "./helpers/extract-pdf-text";

const FLAG = "ESTIMATE_MANUAL_DISCOUNT_ENABLED";
const service = new EstimateEngineService();

beforeEach(() => {
  jest.clearAllMocks();
  estimate = freshEstimate();
  process.env[FLAG] = "true";
  // restore implementations cleared by clearAllMocks
  mockPrisma.estimate.findFirst.mockImplementation(async () => estimate);
  mockPrisma.estimate.update.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => {
    for (const [key, value] of Object.entries(data)) {
      if (value !== undefined) (estimate as unknown as Record<string, unknown>)[key] = value;
    }
    return estimate;
  });
  mockPrisma.proposal.updateMany.mockResolvedValue({ count: 0 });
});

afterAll(() => {
  delete process.env[FLAG];
});

describe("manual discount pure resolution", () => {
  it("flag is default OFF and exact-true only", () => {
    expect(isManualDiscountEnabled({})).toBe(false);
    expect(isManualDiscountEnabled({ [FLAG]: "1" })).toBe(false);
    expect(isManualDiscountEnabled({ [FLAG]: "true" })).toBe(true);
  });

  it("Crowell: stated total $800 against $810 gross derives a $10 discount", () => {
    expect(resolveManualDiscount({ grossPreTaxTotalPrice: 810, manualStatedTotal: 800 })).toEqual({
      ok: true,
      discountAmount: 10,
      manualStatedTotal: 800,
    });
  });

  it("zero discount and discount = gross are allowed", () => {
    expect(resolveManualDiscount({ grossPreTaxTotalPrice: 810, discountAmount: 0 })).toMatchObject({ ok: true, discountAmount: 0 });
    expect(resolveManualDiscount({ grossPreTaxTotalPrice: 810, discountAmount: 810 })).toMatchObject({ ok: true, discountAmount: 810 });
    expect(resolveManualDiscount({ grossPreTaxTotalPrice: 810, manualStatedTotal: 0 })).toMatchObject({ ok: true, discountAmount: 810 });
  });

  it("over-discount, negative, NaN, Infinity, stated-above-gross, and both-fields are refused", () => {
    for (const input of [
      { grossPreTaxTotalPrice: 810, discountAmount: 810.01 },
      { grossPreTaxTotalPrice: 810, discountAmount: -10 },
      { grossPreTaxTotalPrice: 810, discountAmount: Number.NaN },
      { grossPreTaxTotalPrice: 810, discountAmount: Number.POSITIVE_INFINITY },
      { grossPreTaxTotalPrice: 810, manualStatedTotal: 900 },
      { grossPreTaxTotalPrice: 810, manualStatedTotal: -1 },
      { grossPreTaxTotalPrice: 810, manualStatedTotal: Number.NaN },
      { grossPreTaxTotalPrice: 810, discountAmount: 10, manualStatedTotal: 800 },
      { grossPreTaxTotalPrice: 810, discountAmount: 1_000_000_000_000 },
    ]) {
      expect(resolveManualDiscount(input).ok).toBe(false);
    }
  });

  it("recalculation guard refuses a stored discount past the new gross", () => {
    expect(manualDiscountRefusal(10, 810)).toBeNull();
    expect(manualDiscountRefusal(10, 5)).toMatch(/exceed the sell price/);
    expect(manualDiscountRefusal(Number.NaN, 810)).toMatch(/invalid discount/);
  });
});

describe("EstimateEngineService manual discount (Crowell exact)", () => {
  it("27h × $30 = $810, stated total $800 → discount $10, total $800.00, variance $0", async () => {
    expect(crowellLines.reduce((sum, line) => sum + line.quantity, 0)).toBe(27);
    const dto = await service.updateEstimate({ estimateId: "estimate-1", orgId: "org-1", manualStatedTotal: 800 });
    expect(dto.discountAmount).toBe(10);
    expect(dto.manualStatedTotal).toBe(800);
    expect(dto.manualStatedTotalVariance).toBe(0);
    expect(dto.subtotalCost).toBe(810);
    expect(dto.preTaxTotalPrice).toBe(800);
    expect(dto.totalPrice).toBe(800);
    expect(dto.manualDiscountEnabled).toBe(true);
    // Lines/hours preserved exactly.
    expect(estimate.lineItems).toHaveLength(9);
    expect(estimate.lineItems.reduce((sum, line) => sum + line.lineCost, 0)).toBe(810);
  });

  it("direct discount $10 foots to $800.00 with no anchor", async () => {
    const dto = await service.updateEstimate({ estimateId: "estimate-1", orgId: "org-1", discountAmount: 10 });
    expect(dto.totalPrice).toBe(800);
    expect(dto.manualStatedTotal).toBeNull();
    expect(dto.manualStatedTotalVariance).toBeNull();
  });

  it("discount = subtotal totals $0; zero discount clears", async () => {
    const zeroed = await service.updateEstimate({ estimateId: "estimate-1", orgId: "org-1", discountAmount: 810 });
    expect(zeroed.totalPrice).toBe(0);
    const cleared = await service.updateEstimate({ estimateId: "estimate-1", orgId: "org-1", discountAmount: 0 });
    expect(cleared.discountAmount).toBe(0);
    expect(cleared.totalPrice).toBe(810);
  });

  it("over-discount / negative / NaN / Infinity are refused in the service", async () => {
    for (const discountAmount of [811, -10, Number.NaN, Number.POSITIVE_INFINITY]) {
      await expect(
        service.updateEstimate({ estimateId: "estimate-1", orgId: "org-1", discountAmount })
      ).rejects.toMatchObject({ statusCode: 400 });
    }
    await expect(
      service.updateEstimate({ estimateId: "estimate-1", orgId: "org-1", manualStatedTotal: 900 })
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(estimate.discountAmount).toBe(0);
    expect(estimate.totalPrice).toBe(810);
  });

  it("flag OFF refuses setting a discount but always allows clearing", async () => {
    estimate = freshEstimate({ discountAmount: 10, manualStatedTotal: 800, totalPrice: 800 });
    delete process.env[FLAG];
    await expect(
      service.updateEstimate({ estimateId: "estimate-1", orgId: "org-1", discountAmount: 20 })
    ).rejects.toMatchObject({ statusCode: 403 });
    const cleared = await service.updateEstimate({ estimateId: "estimate-1", orgId: "org-1", discountAmount: 0 });
    expect(cleared.discountAmount).toBe(0);
    expect(cleared.totalPrice).toBe(810);
    expect(cleared.manualDiscountEnabled).toBe(false);
  });

  it("a stored discount still foots while the flag is dark (recalculate applies it)", async () => {
    estimate = freshEstimate({ discountAmount: 10, manualStatedTotal: 800 });
    delete process.env[FLAG];
    const dto = await service.recalculate("estimate-1", "org-1");
    expect(dto.totalPrice).toBe(800);
  });

  it("manual discount is refused on Athena stated-total estimates (§12 untouched)", async () => {
    estimate = freshEstimate({ pricingBasis: "stated-total", statedTotal: 810 });
    await expect(
      service.updateEstimate({ estimateId: "estimate-1", orgId: "org-1", discountAmount: 10 })
    ).rejects.toMatchObject({ statusCode: 409 });
  });

  it("editing lines after discount recomputes and shows honest variance", async () => {
    await service.updateEstimate({ estimateId: "estimate-1", orgId: "org-1", manualStatedTotal: 800 });
    // Contractor adds an hour: lines now sum $840, fixed $10 discount.
    estimate.lineItems[0] = { ...estimate.lineItems[0], quantity: 9, lineCost: 270 };
    const dto = await service.recalculate("estimate-1", "org-1");
    expect(dto.subtotalCost).toBe(840);
    expect(dto.totalPrice).toBe(830);
    expect(dto.manualStatedTotalVariance).toBe(-30);
    // Re-entering the stated total re-derives the discount.
    const rederived = await service.updateEstimate({ estimateId: "estimate-1", orgId: "org-1", manualStatedTotal: 800 });
    expect(rederived.discountAmount).toBe(40);
    expect(rederived.totalPrice).toBe(800);
    expect(rederived.manualStatedTotalVariance).toBe(0);
  });

  it("an edit that would push the discount past the sell price is refused clearly", async () => {
    await service.updateEstimate({ estimateId: "estimate-1", orgId: "org-1", discountAmount: 800 });
    estimate.lineItems = estimate.lineItems.slice(0, 1); // gross now $240 < $800 discount
    await expect(service.recalculate("estimate-1", "org-1")).rejects.toMatchObject({ statusCode: 409 });
  });

  it("tax allocates on the discounted price", async () => {
    estimate = freshEstimate({
      taxPct: 10,
      lineItems: crowellLines.map((line) => ({ ...line, taxable: true })),
    });
    const dto = await service.updateEstimate({ estimateId: "estimate-1", orgId: "org-1", manualStatedTotal: 800 });
    expect(dto.preTaxTotalPrice).toBe(800);
    expect(dto.taxAmount).toBe(80);
    expect(dto.totalPrice).toBe(880);
  });

  it("finalize keeps the $800 total and proposal price sync", async () => {
    await service.updateEstimate({ estimateId: "estimate-1", orgId: "org-1", manualStatedTotal: 800 });
    const finalized = await service.finalize("estimate-1", "org-1");
    expect(finalized.status).toBe("ready");
    expect(finalized.totalPrice).toBe(800);
    expect(mockPrisma.proposal.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { finalPrice: 800 } })
    );
  });
});

describe("proposal send gate + PDF footing with discount", () => {
  const sendLines = crowellLines.map((line) => ({
    id: line.id,
    description: line.description,
    quantity: line.quantity,
    unitOfMeasure: line.unitOfMeasure,
    unitCost: line.unitCost,
    lineCost: line.lineCost,
    costItemId: null,
    assemblyId: null,
    sourceKey: null,
    costType: "labor",
    sortOrder: line.sortOrder,
  }));

  it("send claims carry the Discount and freeze it in the snapshot; $800 finalPrice passes", async () => {
    const build = await buildSendClaimsForEstimate({
      proposalId: "proposal-1",
      estimate: {
        id: "estimate-1",
        orgId: "org-1",
        pricingBasis: "catalog",
        statedTotal: null,
        totalPrice: 800,
        discountAmount: 10,
        taxAmount: 0,
        exclusionsReviewedAt: new Date(),
        priceSourcesReviewedAt: new Date(),
        createdAt: new Date("2026-12-26T00:00:00Z"),
      },
      lines: sendLines,
      proposalAmounts: { finalPrice: 800, priceLow: null, priceHigh: null, allowances: [] },
      orgId: "org-1",
    });
    expect(build.refused).toEqual([]);
    expect(build.draftText).toContain("Discount — $10.00");
    expect(build.draftText).toContain("Total: $800.00");
    expect(build.snapshot.discountAmount).toBe(10);
    expect(build.snapshot.total).toBe(800);
    expect(build.snapshot.finalPrice).toBe(800);
  });

  it("an $810 proposal price over the discounted $800 estimate is still drift-refused", async () => {
    const build = await buildSendClaimsForEstimate({
      proposalId: "proposal-1",
      estimate: {
        id: "estimate-1",
        orgId: "org-1",
        pricingBasis: "catalog",
        statedTotal: null,
        totalPrice: 800,
        discountAmount: 10,
        taxAmount: 0,
        exclusionsReviewedAt: new Date(),
        priceSourcesReviewedAt: new Date(),
        createdAt: new Date("2026-12-26T00:00:00Z"),
      },
      lines: sendLines,
      proposalAmounts: { finalPrice: 810, priceLow: null, priceHigh: null, allowances: [] },
      orgId: "org-1",
    });
    expect(build.refused.length).toBeGreaterThan(0);
  });

  const brand = {
    companyName: "Canonical Builders", tagline: "", logoUrl: null,
    colors: { primary: "#202225", secondary: "#ffffff", accent: "#C98460" },
    typography: { style: "Professional", headingFontFamily: "Helvetica", bodyFontFamily: "Helvetica", accentFontFamily: "Helvetica" },
    websiteUrl: "", phone: "", email: "", addressLine1: "", addressLine2: "", city: "", state: "", postalCode: "",
    licenseNumber: "", insuranceSummary: "", bondingSummary: "", serviceAreas: [], certifications: [],
    showPoweredByTradeOS: false, showLicenseNumber: false, showInsuranceSummary: false,
  };
  const project = {
    name: "7927 S Sweetleaf St — Demo & Cleanout",
    siteAddress: "7927 S Sweetleaf St, Terre Haute, IN",
    customer: { name: "John Crowell", email: null },
    organization: { name: "Canonical Builders", phone: null, email: null, address: null },
  };

  it("estimate-path PDF summary foots whole dollars: SUBTOTAL $810 − DISCOUNT $10 + TAX $0 = TOTAL $800", async () => {
    const pdf = await renderEstimateProposalPdf(
      {
        version: 1,
        totalPrice: 800,
        subtotalCost: 810,
        taxAmount: 0,
        discountAmount: 10,
        createdAt: new Date("2026-12-26T00:00:00Z"),
        project,
        lineItems: crowellLines,
      },
      { brand, showLineItemDetail: true, termsAndConditions: "Terms", finalPrice: 800 }
    );
    const text = extractPdfText(pdf);
    expect(text).toContain("SUBTOTAL");
    expect(text).toContain("$810");
    expect(text).toContain("DISCOUNT");
    expect(text).toContain("-$10");
    expect(text).toContain("$800");
  });

  it("project-path PDF summary foots the same way", async () => {
    const pdf = await renderProjectProposalPdf(
      {
        companyName: null, scopeOfWork: null, assumptions: null, exclusions: null, timeline: null,
        priceLow: null, priceHigh: null, finalPrice: 800, paymentScheduleJson: null, termsAndConditions: null,
        createdAt: new Date("2026-12-26T00:00:00Z"), signerName: null, signerEmail: null,
        signatureDataUrl: null, signedAt: null, project,
        estimate: { subtotalCost: 810, taxAmount: 0, totalPrice: 800, discountAmount: 10, lineItems: crowellLines },
      },
      brand
    );
    const text = extractPdfText(pdf);
    expect(text).toContain("-$10");
    expect(text).toContain("$810");
    expect(text).toContain("$800");
  });
});

describe("invoice from a discounted estimate", () => {
  it("lines keep stated amounts, Discount −$10 line, amount $800.00", async () => {
    const invoices = new InvoicesService() as unknown as {
      resolveLineItems: (
        input: Record<string, unknown>,
        type: string,
        proposalFinalPrice?: unknown
      ) => Promise<{ amount: number; lineItems: Array<{ description: string; lineTotal?: number }> }>;
    };
    estimate = freshEstimate({ status: "ready", discountAmount: 10, manualStatedTotal: 800, totalPrice: 800 });
    const pricing = await invoices.resolveLineItems(
      { orgId: "org-1", projectId: "project-1", estimateId: "estimate-1" },
      "full",
      800
    );
    expect(pricing.amount).toBe(800);
    expect(pricing.lineItems).toHaveLength(10);
    const discountLine = pricing.lineItems.find((line) => line.description === "Discount");
    expect(discountLine?.lineTotal).toBe(-10);
    const scopeSum = pricing.lineItems
      .filter((line) => line.description !== "Discount")
      .reduce((sum, line) => sum + (line.lineTotal ?? 0), 0);
    expect(scopeSum).toBe(810);
    expect(pricing.lineItems.reduce((sum, line) => sum + (line.lineTotal ?? 0), 0)).toBe(800);
  });
});
