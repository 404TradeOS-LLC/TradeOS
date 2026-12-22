import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { resolveFrameCssPath } from "../modules/documents/frame";
import { renderChangeOrderFrameHtml, renderEstimateFrameHtml, renderMaintenanceGuideFrameHtml, renderWarrantyFrameHtml } from "../modules/documents/templates";

const brand = {
  companyName: "Acme Exteriors",
  tagline: "Storm-ready crews",
  logoUrl: "https://cdn.example.com/logo.svg",
  colors: {
    primary: "#123456",
    secondary: "#F5F5F4",
    accent: "#D97706",
  },
  typography: {
    style: "Professional",
    headingFontFamily: '"IBM Plex Sans", sans-serif',
    bodyFontFamily: '"Inter", sans-serif',
    accentFontFamily: '"IBM Plex Mono", monospace',
  },
  websiteUrl: "https://acme.example.com",
  phone: "317-555-0100",
  email: "sales@acme.example.com",
  addressLine1: "123 Main St",
  addressLine2: "Suite 500",
  city: "Indianapolis",
  state: "IN",
  postalCode: "46204",
  licenseNumber: "LIC-44",
  insuranceSummary: "2M aggregate",
  bondingSummary: "Available",
  serviceAreas: ["Indianapolis"],
  certifications: ["GAF Master Elite"],
  showPoweredByTradeOS: false,
};

describe("document frame templates", () => {
  it("renders estimate html with frame shell and line items", () => {
    const html = renderEstimateFrameHtml({
      brand,
      estimate: {
        version: 3,
        createdAt: new Date("2026-07-03T18:00:00.000Z"),
        projectName: "Oak Street Roof Replacement",
        projectAddress: "44 Oak St, Carmel, IN",
        customerName: "Jordan Rivers",
        customerEmail: "jordan@example.com",
        subtotalCost: 12000,
        totalPrice: 16800,
        lineItems: [{ description: "Roof tear-off", quantity: 24, unitOfMeasure: "SQ", unitCost: 310, lineCost: 7440 }],
      },
    });

    expect(html).toContain("Estimate v3");
    expect(html).toContain("Roof tear-off");
    expect(html).toContain("frame-page");
    expect(html).toContain("Acme Exteriors");
  });

  it("renders change order html with amount and scope summary", () => {
    const html = renderChangeOrderFrameHtml({
      brand,
      changeOrder: {
        coNumber: 2,
        createdAt: new Date("2026-07-03T18:00:00.000Z"),
        status: "approved",
        description: "Add chimney flashing rebuild.",
        amount: 1450,
        scheduleImpactDays: 2,
        projectName: "Oak Street Roof Replacement",
        projectAddress: "44 Oak St, Carmel, IN",
        customerName: "Jordan Rivers",
        customerEmail: "jordan@example.com",
        lineItems: [{ description: "Flashing rebuild", quantity: 1, unitCost: 1450, lineCost: 1450 }],
      },
    });

    expect(html).toContain("Change Order #2");
    expect(html).toContain("Add chimney flashing rebuild.");
    expect(html).toContain("$1,450.00");
  });

  it("renders warranty and maintenance guides as print-ready html", () => {
    const warrantyHtml = renderWarrantyFrameHtml({
      brand,
      warranty: {
        projectName: "Oak Street Roof Replacement",
        projectAddress: "44 Oak St, Carmel, IN",
        customerName: "Jordan Rivers",
        customerEmail: "jordan@example.com",
        effectiveDate: new Date("2026-07-03T18:00:00.000Z"),
        expiryDate: new Date("2031-07-03T18:00:00.000Z"),
        workmanshipCoverage: "Five-year workmanship support on installation labor.",
        manufacturerCoverage: "Manufacturer-backed shingle system warranty per registered package.",
        exclusions: ["Storm damage", "Unapproved third-party penetrations"],
        supportProcess: "Email photos and a description of the issue to schedule an inspection.",
        requiredDocuments: ["Final invoice", "Closeout photos"],
      },
    });
    const maintenanceHtml = renderMaintenanceGuideFrameHtml({
      brand,
      guide: {
        projectName: "Oak Street Roof Replacement",
        projectAddress: "44 Oak St, Carmel, IN",
        customerName: "Jordan Rivers",
        customerEmail: "jordan@example.com",
        generatedAt: new Date("2026-07-03T18:00:00.000Z"),
        systemLabel: "Roof Maintenance Guide",
        seasonalChecklist: ["Clear debris from valleys"],
        annualChecklist: ["Book annual inspection"],
        warningSigns: ["Granule loss near downspouts"],
        recommendedPartners: ["Acme service team"],
      },
    });

    expect(warrantyHtml).toContain("Warranty Coverage Guide");
    expect(warrantyHtml).toContain("Five-year workmanship support");
    expect(warrantyHtml).toContain("Expires");
    expect(warrantyHtml).toContain("2031-07-03");
    expect(maintenanceHtml).toContain("Roof Maintenance Guide");
    expect(maintenanceHtml).toContain("Clear debris from valleys");
  });

  it("renders a null warranty effective date as Not recorded, never a fallback date", () => {
    const warrantyHtml = renderWarrantyFrameHtml({
      brand,
      warranty: {
        projectName: "Oak Street Roof Replacement",
        projectAddress: "44 Oak St, Carmel, IN",
        customerName: "Jordan Rivers",
        customerEmail: "jordan@example.com",
        effectiveDate: null,
        expiryDate: null,
        workmanshipCoverage: "Five-year workmanship support on installation labor.",
        manufacturerCoverage: "Manufacturer-backed shingle system warranty per registered package.",
        exclusions: ["Storm damage"],
        supportProcess: "Email photos and a description of the issue to schedule an inspection.",
        requiredDocuments: ["Final invoice", "Closeout photos"],
      },
    });

    expect(warrantyHtml).toContain("Not recorded");
    expect(warrantyHtml).not.toContain("Date unavailable");
  });

  it("renders a recorded warranty expiry and a null expiry as Not recorded, never an invented date", () => {
    const withExpiry = renderWarrantyFrameHtml({
      brand,
      warranty: {
        projectName: "Oak Street Roof Replacement",
        projectAddress: "44 Oak St, Carmel, IN",
        customerName: "Jordan Rivers",
        customerEmail: "jordan@example.com",
        effectiveDate: new Date("2026-07-03T18:00:00.000Z"),
        expiryDate: new Date("2027-07-03T18:00:00.000Z"),
        workmanshipCoverage: "One-year workmanship support on installation labor.",
        manufacturerCoverage: "Manufacturer-backed shingle system warranty per registered package.",
        exclusions: ["Storm damage"],
        supportProcess: "Email photos and a description of the issue to schedule an inspection.",
        requiredDocuments: ["Final invoice"],
      },
    });
    expect(withExpiry).toContain("Expires");
    expect(withExpiry).toContain("2027-07-03");

    const withoutExpiry = renderWarrantyFrameHtml({
      brand,
      warranty: {
        projectName: "Oak Street Roof Replacement",
        projectAddress: "44 Oak St, Carmel, IN",
        customerName: "Jordan Rivers",
        customerEmail: "jordan@example.com",
        effectiveDate: new Date("2026-07-03T18:00:00.000Z"),
        expiryDate: null,
        workmanshipCoverage: "One-year workmanship support on installation labor.",
        manufacturerCoverage: "Manufacturer-backed shingle system warranty per registered package.",
        exclusions: ["Storm damage"],
        supportProcess: "Email photos and a description of the issue to schedule an inspection.",
        requiredDocuments: ["Final invoice"],
      },
    });
    expect(withoutExpiry).toContain("Expires");
    expect(withoutExpiry).toContain("Not recorded");
    expect(withoutExpiry).not.toContain("2027-07-03");
  });

  it("fails closed for unsafe frame colors, fonts, and logo URLs", () => {
    const html = renderEstimateFrameHtml({
      brand: {
        ...brand,
        logoUrl: "javascript:alert(1)",
        colors: { primary: "url(javascript:alert(1))", secondary: "#F5F5F4", accent: "#D97706" },
        typography: {
          ...brand.typography,
          headingFontFamily: "}; background:url(javascript:alert(1)); /*",
        },
      },
      estimate: {
        version: 1,
        createdAt: new Date("2026-07-03T18:00:00.000Z"),
        projectName: "Safe Output",
        projectAddress: "1 Main St",
        customerName: "Customer",
        customerEmail: "customer@example.com",
        subtotalCost: 100,
        totalPrice: 100,
        lineItems: [],
      },
    });

    expect(html).not.toContain("javascript:");
    expect(html).toContain("--frame-primary: #0f172a;");
    expect(html).toContain("--frame-heading-font: Arial, sans-serif;");
  });

  it("honors document trust-signal visibility settings", () => {
    const html = renderEstimateFrameHtml({
      brand: { ...brand, showLicenseNumber: false, showInsuranceSummary: false },
      estimate: {
        version: 1,
        createdAt: new Date("2026-07-03T18:00:00.000Z"),
        projectName: "Visibility Test",
        projectAddress: "1 Main St",
        customerName: "Customer",
        customerEmail: "customer@example.com",
        subtotalCost: 100,
        totalPrice: 100,
        lineItems: [],
      },
    });

    expect(html).not.toContain("LIC-44");
    expect(html).not.toContain("2M aggregate");
    expect(html).toContain("Available");
  });

  it("uses deterministic UTC dates and safe numeric fallbacks", () => {
    const html = renderEstimateFrameHtml({
      brand,
      estimate: {
        version: 1,
        createdAt: new Date("2026-08-24T23:30:00-05:00"),
        projectName: "Safe Output",
        projectAddress: "",
        customerName: "Customer",
        customerEmail: "",
        subtotalCost: Number.NaN,
        totalPrice: Number.POSITIVE_INFINITY,
        lineItems: [{ description: "Work", quantity: Number.NaN, unitOfMeasure: "job", unitCost: Number.NaN, lineCost: Number.NaN }],
      },
    });

    expect(html).toContain("2026-08-25");
    expect(html).toContain("Amount unavailable");
    expect(html).toContain("—");
    expect(html).not.toContain("NaN");
    expect(html).not.toContain("Infinity");
  });

  it("renders an explicit empty-table state", () => {
    const html = renderEstimateFrameHtml({
      brand,
      estimate: {
        version: 1,
        createdAt: new Date("2026-08-24T00:00:00.000Z"),
        projectName: "Empty Estimate",
        projectAddress: "1 Main St",
        customerName: "Customer",
        customerEmail: "customer@example.com",
        subtotalCost: 0,
        totalPrice: 0,
        lineItems: [],
      },
    });

    expect(html).toContain("No line items recorded.");
  });
});

describe("frame CSS resolution across execution layouts", () => {
  // Regression: S069 evidence run 50917554772 — staff + portal closeout
  // document 500'd ENOENT '/var/task/modules/documents/frame.css' even
  // after #1529 added frame.css to vercel.json includeFiles, because
  // @vercel/node keys bundled files relative to the repository root, so
  // the file lands at /var/task/app/modules/documents/frame.css.
  it("resolves the deployed Vercel layout (cwd=/var/task, file under app/)", () => {
    const taskRoot = fs.mkdtempSync(path.join(os.tmpdir(), "frame-css-task-"));
    try {
      const moduleDir = path.join(taskRoot, "app", "modules", "documents");
      fs.mkdirSync(moduleDir, { recursive: true });
      const cssPath = path.join(moduleDir, "frame.css");
      fs.writeFileSync(cssPath, ".frame-page {}");

      expect(resolveFrameCssPath(taskRoot, moduleDir)).toBe(cssPath);
    } finally {
      fs.rmSync(taskRoot, { recursive: true, force: true });
    }
  });

  it("propagates non-missing filesystem errors instead of masking them", () => {
    expect(() => resolveFrameCssPath("/tmp", "/tmp/bad\0dir")).toThrow(
      /Unable to inspect document frame CSS candidate/,
    );
  });

  it("resolves the compiled dist/ layout from the source tree", () => {
    const appRoot = fs.mkdtempSync(path.join(os.tmpdir(), "frame-css-dist-"));
    try {
      const sourceDir = path.join(appRoot, "modules", "documents");
      fs.mkdirSync(sourceDir, { recursive: true });
      const cssPath = path.join(sourceDir, "frame.css");
      fs.writeFileSync(cssPath, ".frame-page {}");
      const distModuleDir = path.join(appRoot, "dist", "modules", "documents");
      fs.mkdirSync(distModuleDir, { recursive: true });

      expect(resolveFrameCssPath(path.join(appRoot, "elsewhere"), distModuleDir)).toBe(cssPath);
    } finally {
      fs.rmSync(appRoot, { recursive: true, force: true });
    }
  });

  it("renders from a cwd with no modules/ tree (deployed-function shape)", () => {
    const emptyCwd = fs.mkdtempSync(path.join(os.tmpdir(), "frame-css-cwd-"));
    const originalCwd = process.cwd();
    try {
      process.chdir(emptyCwd);
      let html = "";
      jest.isolateModules(() => {
        // Fresh module registry so the frame CSS cache cannot mask a
        // cwd-dependent read.
        const fresh = require("../modules/documents/templates") as typeof import("../modules/documents/templates");
        html = fresh.renderEstimateFrameHtml({
          brand,
          estimate: {
            version: 1,
            createdAt: new Date("2026-07-03T18:00:00.000Z"),
            projectName: "Deployed Layout",
            projectAddress: "1 Main St",
            customerName: "Customer",
            customerEmail: "customer@example.com",
            subtotalCost: 100,
            totalPrice: 100,
            lineItems: [],
          },
        });
      });
      expect(html).toContain("frame-page");
      expect(html).toContain("color-scheme: light");
    } finally {
      process.chdir(originalCwd);
      fs.rmSync(emptyCwd, { recursive: true, force: true });
    }
  });
});
