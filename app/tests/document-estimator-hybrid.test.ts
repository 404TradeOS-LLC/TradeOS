jest.mock("../db/client", () => ({ prisma: {} }));
import {
  documentEstimatorFromSettings,
  estimatorOverrideForStorage,
  estimatorOverrideFromJson,
  estimatorOverrideToDto,
  documentEstimatorFromSnapshot,
  freezeDocumentEstimator,
  resolveDocumentEstimator,
} from "../modules/documents/estimator";
import { renderScopeOfWorkPdf } from "../modules/documents/pdf-copperline-field";
import { renderPaymentReceiptPdf } from "../modules/documents/pdf-copperline-money";
import { resolveCopperlineEstimatorLines } from "../modules/documents/pdf-copperline-remaining";
import { renderContractPdf } from "../modules/contracts/pdf";
import { renderInvoicePdf } from "../modules/invoices/pdf";
import { renderEstimateProposalPdf } from "../modules/proposal-generator/service";
import type { DocumentFrameBrand } from "../modules/documents/frame";
import { extractPdfText } from "./helpers/extract-pdf-text";

// D10 estimator hybrid (Billy Dec 30): Settings default < per-document
// override < frozen at issue; label "Estimator", name + mobile + email.
// Synthetic only; nothing sent, no persistence exercised here.
const settingsDefault = { name: "Demo Settings Estimator", mobile: "812-555-0111", email: "settings@example.com" };
const override = { name: "Demo Override Estimator", mobile: "812-555-0122", email: "override@example.com" };
const frozen = { name: "Demo Frozen Estimator", mobile: "812-555-0133", email: "frozen@example.com" };

const brand: DocumentFrameBrand = {
  companyName: "Demo — Copperline Builders LLC", tagline: "", logoUrl: null,
  colors: { primary: "#222426", secondary: "#F7F5F1", accent: "#C98460" },
  typography: { style: "Professional", headingFontFamily: "Helvetica-Bold", bodyFontFamily: "Helvetica", accentFontFamily: "Helvetica-Bold" },
  websiteUrl: "", phone: "812-555-0100", email: "hello@example.com",
  addressLine1: "", addressLine2: "", city: "", state: "", postalCode: "",
  licenseNumber: "", insuranceSummary: "", bondingSummary: "",
  serviceAreas: [], certifications: [], showPoweredByTradeOS: false,
  estimatorDefault: settingsDefault,
};

describe("estimator hybrid resolution", () => {
  it("precedence: frozen > override > Settings default", () => {
    expect(resolveDocumentEstimator({ frozen, override, settingsDefault })?.name).toBe(frozen.name);
    expect(resolveDocumentEstimator({ override, settingsDefault })?.name).toBe(override.name);
    expect(resolveDocumentEstimator({ settingsDefault })?.name).toBe(settingsDefault.name);
    expect(resolveDocumentEstimator({})).toBeNull();
  });
  it("explicit null suppresses lower layers (frozen null, override null)", () => {
    expect(resolveDocumentEstimator({ frozen: null, override, settingsDefault })).toBeNull();
    expect(resolveDocumentEstimator({ override: null, settingsDefault })).toBeNull();
  });
  it("blank name is no estimator; phone is the mobile alias; values trimmed", () => {
    expect(resolveDocumentEstimator({ override: { name: "  " }, settingsDefault })).toBeNull();
    expect(resolveDocumentEstimator({
      override: { name: " Demo ", phone: " 812-555-0199 ", email: " " },
    })).toEqual({ name: "Demo", mobile: "812-555-0199", email: null });
  });
  it("freeze copies the resolved value; settings/snapshot parsing is strict", () => {
    expect(freezeDocumentEstimator({ override, settingsDefault })).toEqual(override);
    expect(freezeDocumentEstimator({ settingsDefault: null })).toBeNull();
    expect(documentEstimatorFromSettings({
      estimatorName: "Demo", estimatorMobile: "812-555-0101", estimatorEmail: "d@example.com",
    })).toEqual({ name: "Demo", mobile: "812-555-0101", email: "d@example.com" });
    expect(documentEstimatorFromSettings({ estimatorName: 42 })).toBeNull();
    expect(documentEstimatorFromSettings(null)).toBeNull();
    // Snapshot tri-state: absent = legacy fall-through, null = suppress.
    expect(documentEstimatorFromSnapshot({})).toBeUndefined();
    expect(documentEstimatorFromSnapshot({ estimator: null })).toBeNull();
    expect(documentEstimatorFromSnapshot({ estimator: frozen })).toEqual(frozen);
    expect(documentEstimatorFromSnapshot({ estimator: "junk" })).toBeNull();
  });
  it("persisted override tri-state: inherit / suppress / named; junk inherits", () => {
    // Stored column: null = inherit, {suppressed} = hide, named = override.
    expect(estimatorOverrideFromJson(null)).toBeUndefined();
    expect(estimatorOverrideFromJson({ suppressed: true })).toBeNull();
    expect(estimatorOverrideFromJson(override)).toEqual(override);
    expect(estimatorOverrideFromJson("junk")).toBeUndefined();
    expect(estimatorOverrideFromJson({ name: "  " })).toBeUndefined();
    // DTO round-trip keeps the three states distinct.
    expect(estimatorOverrideToDto(null)).toBeNull();
    expect(estimatorOverrideToDto({ suppressed: true })).toEqual({ suppressed: true });
    expect(estimatorOverrideToDto(override)).toEqual(override);
    // Storage: undefined leaves, null clears, named needs a name.
    expect(estimatorOverrideForStorage(undefined)).toBeUndefined();
    expect(estimatorOverrideForStorage(null)).toBeNull();
    expect(estimatorOverrideForStorage({ suppressed: true })).toEqual({ suppressed: true });
    expect(estimatorOverrideForStorage({ name: " Demo ", mobile: " 812-555-0122 ", email: null }))
      .toEqual({ name: "Demo", mobile: "812-555-0122", email: null });
    expect(() => estimatorOverrideForStorage({ name: " ", mobile: null, email: null })).toThrow();
    // Frozen at send: stored override beats Settings; suppressed freezes null.
    expect(freezeDocumentEstimator({
      override: estimatorOverrideFromJson(override), settingsDefault,
    })).toEqual(override);
    expect(freezeDocumentEstimator({
      override: estimatorOverrideFromJson({ suppressed: true }), settingsDefault,
    })).toBeNull();
    expect(freezeDocumentEstimator({
      override: estimatorOverrideFromJson(null), settingsDefault,
    })).toEqual(settingsDefault);
  });
  it("remaining renderers share the hybrid; explicit null kills the placeholder", () => {
    expect(resolveCopperlineEstimatorLines({ estimatorDefault: settingsDefault }))
      .toEqual([settingsDefault.name, settingsDefault.mobile, settingsDefault.email]);
    expect(resolveCopperlineEstimatorLines({ estimator: null, showEstimatorPlaceholder: true }))
      .toBeNull();
    expect(resolveCopperlineEstimatorLines({ showEstimatorPlaceholder: true })?.[0])
      .toContain("Placeholder");
  });
});

describe("estimator block on every renderer family", () => {
  it("proposal: Settings default prints; frozen snapshot outranks override+Settings", async () => {
    const estimate = {
      version: 1, totalPrice: 800, subtotalCost: 800, taxAmount: 0,
      createdAt: new Date("2026-12-30T12:00:00Z"),
      project: { name: "Demo Project", siteAddress: null,
        customer: { name: "Demo Customer", email: null },
        organization: { name: brand.companyName, phone: null, email: null, address: null } },
      lineItems: [{ description: "Demo labor", quantity: 1, unitOfMeasure: "job", lineCost: 800 }],
    };
    const base = { brand, showLineItemDetail: false, termsAndConditions: "", includeCover: false };
    const fromSettings = extractPdfText(await renderEstimateProposalPdf(estimate as any, { ...base }));
    expect(fromSettings).toContain("Estimator");
    expect(fromSettings).toContain(settingsDefault.name);
    expect(fromSettings).toContain(settingsDefault.mobile);
    expect(fromSettings).toContain(settingsDefault.email);

    const frozenPdf = extractPdfText(await renderEstimateProposalPdf(estimate as any, {
      ...base, estimator: override,
      verifiedSnapshot: { estimator: frozen } as any,
    }));
    expect(frozenPdf).toContain(frozen.name);
    expect(frozenPdf).not.toContain(override.name);
    expect(frozenPdf).not.toContain(settingsDefault.name);

    const suppressed = extractPdfText(await renderEstimateProposalPdf(estimate as any, {
      ...base, estimator: null,
    }));
    expect(suppressed).not.toContain(settingsDefault.name);
  });

  it("contract + invoice: brand Settings default, override wins, frozen wins", async () => {
    const contract = {
      status: "draft", termsText: "Demo terms", contractAmount: 100,
      scopeOfWork: "Demo scope", signerName: null, signedAt: null,
      createdAt: new Date("2026-12-30T12:00:00Z"),
      project: { name: "Demo Project", siteAddress: null, customer: null },
    };
    const contractText = extractPdfText(await renderContractPdf(contract, { brand }));
    expect(contractText).toContain("Estimator");
    expect(contractText).toContain(settingsDefault.email);
    const contractFrozen = extractPdfText(await renderContractPdf(contract, {
      brand, estimator: override, frozenEstimator: frozen,
    }));
    expect(contractFrozen).toContain(frozen.name);
    expect(contractFrozen).not.toContain(override.name);

    const invoice = {
      id: "demo-invoice", invoiceNumber: 7, type: "full", status: "draft",
      amount: 100, subtotal: 100, taxPct: 0, taxAmount: 0, paidAmount: 0,
      balanceDue: 100, dueDate: null, createdAt: new Date("2026-12-30T12:00:00Z"),
      percentComplete: null,
      project: { name: "Demo Project", siteAddress: null, customer: null },
      lineItems: [],
    };
    const invoiceText = extractPdfText(await renderInvoicePdf(invoice, { brand, estimator: override }));
    expect(invoiceText).toContain("Estimator");
    expect(invoiceText).toContain(override.name);
    expect(invoiceText).not.toContain(settingsDefault.name);
    const invoiceNone = extractPdfText(await renderInvoicePdf(invoice, {
      brand: { ...brand, estimatorDefault: null },
    }));
    expect(invoiceNone).not.toContain("Estimator");
  });

  it("field + money (dark renderers): override/default/frozen plumbing", async () => {
    const fieldBrand = { companyName: "Demo Builders", accent: "#C98460" };
    const fieldText = extractPdfText(await renderScopeOfWorkPdf(
      { projectName: "Demo Project", items: [{ title: "Demo work", disposition: "included" }] },
      { brand: fieldBrand, estimatorDefault: settingsDefault },
    ));
    expect(fieldText).toContain("Estimator");
    expect(fieldText).toContain(settingsDefault.mobile);

    const moneyText = extractPdfText(await renderPaymentReceiptPdf(
      { projectName: "Demo Project", amountReceived: 100 },
      { brand: fieldBrand, estimator: override, frozenEstimator: frozen, estimatorDefault: settingsDefault },
    ));
    expect(moneyText).toContain(frozen.name);
    expect(moneyText).not.toContain(override.name);

    const moneyNone = extractPdfText(await renderPaymentReceiptPdf(
      { projectName: "Demo Project", amountReceived: 100 },
      { brand: fieldBrand },
    ));
    expect(moneyNone).not.toContain("Estimator");
  });
});
