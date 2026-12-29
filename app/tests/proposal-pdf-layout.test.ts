import { extractPdfTextRuns } from "./helpers/extract-pdf-text";

jest.mock("../db/client", () => ({ prisma: {} }));
import { renderEstimateProposalPdf, renderProjectProposalPdf } from "../modules/proposal-generator/service";
import { extractPdfText } from "./helpers/extract-pdf-text";

// Text runs with page coordinates, CMap-decoded so runs set in the
// Copperline fonts (Space Grotesk / Inter) read as characters, not
// glyph IDs. See tests/helpers/extract-pdf-text.ts.
const runs = extractPdfTextRuns;

const brand = {
  companyName: "Canonical Builders", tagline: "", logoUrl: null,
  colors: { primary: "#202225", secondary: "#ffffff", accent: "#C98460" },
  typography: { style: "Professional", headingFontFamily: "Helvetica", bodyFontFamily: "Helvetica", accentFontFamily: "Helvetica" },
  websiteUrl: "", phone: "", email: "", addressLine1: "", addressLine2: "", city: "", state: "", postalCode: "",
  licenseNumber: "", insuranceSummary: "", bondingSummary: "", serviceAreas: [], certifications: [],
  showPoweredByTradeOS: false, showLicenseNumber: false, showInsuranceSummary: false,
};
const fixture = {
  version: 1, totalPrice: 7105.07, createdAt: new Date("2026-11-13T12:00:00Z"),
  project: {
    name: "RC Evidence Remodel local-beta_pdf-1794597604-768", siteAddress: "100 Evidence Way",
    customer: { name: "Acme Test Customer local-beta_pdf-1794597604-768", email: "rc-evidence-local-beta_pdf-1794597604-768@example.invalid" },
    organization: { name: "Canonical Builders", phone: null, email: null, address: null },
  },
  lineItems: [{ description: "Cabinet prep", quantity: 1, unitOfMeasure: "job", lineCost: 7105.07 }],
};
const options = { brand, showLineItemDetail: false, termsAndConditions: "Terms", finalPrice: 7105.07 };

describe("Proposal PDF saved-input layout", () => {
  it.each([false, true])("keeps a wrapped company name above the proposal title (logo: %s)", async (withLogo) => {
    const wrappedBrand = { ...brand, companyName: "Example Deck & Construction", tagline: "Built for everyday use", phone: "317-555-0100" };
    const logoImage = withLogo
      ? Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR4nGPYX2ONFTEMLQkAqeRdgcrsUtEAAAAASUVORK5CYII=", "base64")
      : null;
    const projectProposal = {
      companyName: null, scopeOfWork: null, assumptions: null, exclusions: null, timeline: null,
      priceLow: null, priceHigh: null, finalPrice: 7105.07, paymentScheduleJson: null, termsAndConditions: null,
      createdAt: fixture.createdAt, signerName: null, signerEmail: null, signatureDataUrl: null, signedAt: null,
      project: fixture.project,
    };
    // Header geometry only: with the cover on (the default), the cover's
    // centered company/phone runs precede the header runs in the stream
    // and the find() calls below would measure the cover, not the header.
    // Cover-default behavior is covered by copperline-cover-accent and
    // copperline-document-settings tests.
    const examples = [
      { pdf: await renderEstimateProposalPdf(fixture, { ...options, brand: wrappedBrand, logoImage, includeCover: false }), title: "CLIENT PROPOSAL" },
      { pdf: await renderProjectProposalPdf(projectProposal, wrappedBrand, logoImage, { includeCover: false }), title: "CLIENT PROPOSAL DRAFT" },
    ];
    for (const { pdf, title } of examples) {
      const text = runs(pdf);
      const companyEnd = text.find((run) => run.text === "Construction")!;
      const titleRun = text.find((run) => run.text === title)!;
      const contact = text.find((run) => run.text === wrappedBrand.phone)!;
      expect(companyEnd).toBeDefined();
      expect(titleRun).toBeDefined();
      expect(contact).toBeDefined();
      expect(companyEnd.y - titleRun.y).toBeGreaterThan(15);
      expect(titleRun.y - contact.y).toBeGreaterThan(20);
      // F9-G8: the Copperline safe margin is 0.67 in (48 pt).
      expect(contact.x).toBe(48);
    }
  });

  it("places email/address below wrapped names and the price below all metadata", async () => {
    const text = runs(await renderEstimateProposalPdf(fixture, options));
    const customerEnd = text.find((run) => run.x < 300 && run.text === "beta_pdf-1794597604-768")!;
    // Inter is narrower than Helvetica, so the email's first line now
    // holds more of the address than the old "rc-evidence-local-" break.
    const emailStart = text.find((run) => run.text === "rc-evidence-local-beta_pdf-1794597604-7")!;
    const projectEnd = text.find((run) => run.x > 300 && run.text === "beta_pdf-1794597604-768")!;
    const address = text.find((run) => run.text === "100 Evidence Way")!;
    expect(customerEnd).toBeDefined();
    expect(emailStart).toBeDefined();
    expect(projectEnd).toBeDefined();
    expect(address).toBeDefined();
    // PDF y decreases down the page. Each 11pt line must finish before
    // the next field begins, including the wrapped name's final line.
    expect(customerEnd.y - emailStart.y).toBeGreaterThan(11);
    expect(projectEnd.y - address.y).toBeGreaterThan(11);
    const emailBottom = Math.min(...text.filter((run) => run.text.includes("@example.invalid")).map((run) => run.y));
    const investment = text.find((run) => run.text === "INVESTMENT")!;
    expect(investment).toBeDefined();
    expect(emailBottom - investment.y).toBeGreaterThan(25);
    expect(text.map((run) => run.text).join("\n")).toContain("$7,105.07");
  });

  it.each(["\r\n", "\r", "\u2028", "\u2029"])("renders saved %j breaks without control glyphs", async (separator) => {
    const render = async (lineBreak: string) => runs(await renderEstimateProposalPdf(fixture, {
      ...options,
      scopeOfWork: ["First paragraph.", "", "Second paragraph."].join(lineBreak),
      assumptions: ["First assumption.", "Second assumption."].join(lineBreak),
      exclusions: ["First exclusion.", "Second exclusion."].join(lineBreak),
    })).map((run) => run.text);
    expect(await render(separator)).toEqual(await render("\n"));
  });
});

describe("Proposal PDF Copperline sections (F9)", () => {
  it("renders the Line Item Table and the 5-row Financial Summary (estimate path)", async () => {
    const pdf = await renderEstimateProposalPdf(
      {
        ...fixture,
        subtotalCost: 6500,
        taxAmount: 605.07,
      },
      options,
    );
    const text = extractPdfText(pdf);
    expect(text).toContain("DESCRIPTION");
    expect(text).toContain("AMOUNT");
    expect(text).toContain("Cabinet prep");
    expect(text).toContain("1 job");
    expect(text).toContain("$7,105.07");
    expect(text).toContain("SUBTOTAL");
    // Subtotal foots to displayed lines (7105.07 -> whole $7,105), not stale subtotalCost.
    expect(text).toContain("$7,105");
    expect(text).not.toContain("$6,500");
    expect(text).not.toContain("$6,500.00");
    expect(text).toContain("TAX");
    expect(text).toContain("$605");
    expect(text).toContain("TOTAL");
    // No estimate-level allowance or discount data: both rows render
    // "—", not an invented $0.00.
    expect((text.match(/—/g) || []).length).toBeGreaterThanOrEqual(2);
    expect(text).toMatch(/PAGE 01 \/ 0\d/);
  });

  it("renders selections, allowances, warranty and photos (project path)", async () => {
    const projectProposal = {
      companyName: null,
      scopeOfWork: null,
      assumptions: null,
      exclusions: null,
      timeline: null,
      priceLow: null,
      priceHigh: null,
      finalPrice: 7105.07,
      paymentScheduleJson: null,
      termsAndConditions: null,
      createdAt: fixture.createdAt,
      signerName: null,
      signerEmail: null,
      signatureDataUrl: null,
      signedAt: null,
      selections: [
        { label: "CABINET FINISH", detail: "Rift white oak · clear matte", status: "confirmed", dueDate: null },
        { label: "PENDANTS", detail: null, status: "action_required", dueDate: new Date("2026-10-09T00:00:00.000Z") },
      ],
      allowances: [{ description: "PENDANT LIGHTING", amount: 850 }],
      estimate: {
        subtotalCost: 6255.07,
        taxAmount: 0,
        totalPrice: 7105.07,
        lineItems: [{ description: "Cabinet prep", quantity: 1, unitOfMeasure: "job", lineCost: 7105.07 }],
      },
      project: {
        ...fixture.project,
        warrantyRecords: [
          { title: "Workmanship warranty", coverageText: "Two-year workmanship coverage.", startsAt: new Date("2026-11-13T00:00:00.000Z"), endsAt: new Date("2028-11-13T00:00:00.000Z") },
        ],
      },
    };
    const safePng = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR4nGPYX2ONFTEMLQkAqeRdgcrsUtEAAAAASUVORK5CYII=", "base64");
    const pdf = await renderProjectProposalPdf(projectProposal, brand, null, { projectImages: [safePng, safePng] });
    const text = extractPdfText(pdf);
    expect(text).toContain("Selections and Allowances");
    expect(text).toContain("CABINET FINISH");
    expect(text).toContain("Rift white oak");
    expect(text).toContain("CONFIRMED");
    expect(text).toContain("Choose by 2026-10-09");
    expect(text).toContain("ACTION REQUIRED");
    expect(text).toContain("PENDANT LIGHTING");
    expect(text).toContain("$850");
    expect(text).not.toContain("$850.00");
    expect(text).toContain("Warranty and Next Steps");
    expect(text).toContain("Workmanship warranty");
    expect(text).toContain("Two-year workmanship coverage.");
    expect(text).toContain("Project Photos");
    expect(pdf.toString("latin1")).toContain("/Subtype /Image");
    expect(text).toContain("SUBTOTAL");
    expect(text).not.toContain("$6,255.07");
    // Regression: the heading must sit at the left margin (48 pt), not
    // at the Line Item Table's AMOUNT column — PDFKit's text() with no
    // x inherits doc.x, and the table leaves it mid-page.
    const heading = runs(pdf).find((run) => run.text === "Selections and Allowances");
    expect(heading).toBeDefined();
    expect(heading!.x).toBe(48);
  });

  it("omits the photo sections when no project image bytes are supplied", async () => {
    const pdf = await renderEstimateProposalPdf(fixture, options);
    const text = extractPdfText(pdf);
    expect(text).not.toContain("Project Photos");
  });
});
