jest.mock("../db/client", () => ({ prisma: {} }));
import {
  renderChangeOrderPdf,
  renderProjectSchedulePdf,
  renderSelectionsSignOffPdf,
  resolveCopperlineEstimatorLines,
  resolveCopperlineTerms,
  COPPERLINE_TERMS_PLACEHOLDER,
  type CopperlineRemainingOptions,
} from "../modules/documents/pdf-copperline-remaining";
import {
  isCoverImagePathExtension,
  isGeneratedCoverImagePath,
  loadCoverImageBytes,
} from "../modules/documents/pdf-cover-image-storage";
import { extractPdfText } from "./helpers/extract-pdf-text";

// Copperline remaining lane (Dec 26): Selections / Schedule / Change Order
// renderers + cover-picture storage resolution. Synthetic only.
const opts: CopperlineRemainingOptions = {
  brand: {
    companyName: "Demo — Copperline Builders LLC",
    contactLines: ["100 Example Way, Demo Town, IN 47800", "812-555-0100", "hello@example.com"],
    accent: "#C98460",
  },
};
const base = {
  projectName: "Demo — Maple Street Bath",
  customerName: "Demo Customer",
  siteAddress: "200 Example Lane",
  date: new Date("2026-12-26T12:00:00Z"),
};
const D2 = "unverified — reference data, confirm before quoting";
const safePng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR4nGPYX2ONFTEMLQkAqeRdgcrsUtEAAAAASUVORK5CYII=",
  "base64",
);
const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>');

describe("selections sign-off", () => {
  it("renders items, whole-dollar allowance total, D2, sign-off; removed item absent everywhere", async () => {
    const pdf = await renderSelectionsSignOffPdf({
      ...base, status: "action_required",
      items: [
        { label: "Demo tile", chosenOption: "Demo matte tile", status: "confirmed", allowanceAmount: 1200.49 },
        { label: "Demo vanity", status: "action_required", dueDate: new Date("2027-01-05T12:00:00Z"), allowanceAmount: 800, unverified: true },
        { label: "REMOVED-SECRET-SELECTION", allowanceAmount: 9999, disposition: "removed" },
      ],
      allowances: [{ description: "Demo fixtures allowance", amount: 500.51 }],
    }, opts);
    const text = extractPdfText(pdf);
    // pdftotext reads the full title; the jest glyph helper splits the hyphen run.
    expect(text).toContain("Selections");
    expect(text).toContain("Submitted By:"); // cover default ON
    expect(text).toContain("Demo tile");
    expect(text).toContain(D2);
    expect(text).toContain("$2,501"); // 1200.49+800+500.51 whole dollars, removed excluded
    expect(text).not.toContain("REMOVED-SECRET-SELECTION");
    expect(text).not.toContain("$9,999");
    expect(text).toContain("signature / date");
  });
  it("cover leave-out option: no cover page", async () => {
    const pdf = await renderSelectionsSignOffPdf(
      { ...base, items: [] }, { ...opts, includeCover: false });
    expect(extractPdfText(pdf)).not.toContain("Submitted By:");
  });
});

describe("project schedule", () => {
  it("renders sequence, TBC dates never invented, removed milestone absent", async () => {
    const pdf = await renderProjectSchedulePdf({
      ...base,
      milestones: [
        { title: "Demo demolition", trade: "Demo", startDate: new Date("2027-01-04T12:00:00Z"), endDate: new Date("2027-01-05T12:00:00Z"), status: "scheduled" },
        { title: "Demo tile install", customerAction: "Confirm tile selection" },
        { title: "REMOVED-SECRET-MILESTONE", disposition: "removed" },
      ],
      caveats: ["Demo caveat: sequence may shift with inspections."],
    }, opts);
    const text = extractPdfText(pdf);
    expect(text).toContain("Project Schedule");
    expect(text).toContain("1. Demo demolition");
    expect(text).toContain("2. Demo tile install");
    expect(text).toContain("Date to be confirmed");
    expect(text).toContain("Customer: Confirm tile selection");
    expect(text).not.toContain("REMOVED-SECRET-MILESTONE");
  });
});

describe("change order", () => {
  it("whole-dollar total, cent-exact unit detail, revised total, D2, removed line excluded", async () => {
    const pdf = await renderChangeOrderPdf({
      ...base, coNumber: 3, status: "pending",
      description: "Demo added niche in shower wall.",
      reason: "Demo customer request.",
      originalContractAmount: 10000,
      scheduleImpactDays: 1,
      lines: [
        { description: "Demo niche framing", quantity: 1, unitOfMeasure: "ea", unitCost: 450.25, unverified: true },
        { description: "Demo tile patch", quantity: 2, unitOfMeasure: "ea", unitCost: 100 },
        { description: "REMOVED-SECRET-LINE", quantity: 1, unitCost: 7777, disposition: "removed" },
      ],
    }, opts);
    const text = extractPdfText(pdf);
    expect(text).toContain("Change Order #3");
    expect(text).not.toContain("Submitted By:"); // CO cover default OFF
    expect(text).toContain("$450.25"); // unit detail cent-exact
    expect(text).toContain("$650"); // total whole dollars (650.25 rounds)
    expect(text).toContain("$10,650"); // revised contract total
    expect(text).toContain(D2);
    expect(text).toContain("Adds 1 day");
    expect(text).not.toContain("REMOVED-SECRET-LINE");
    expect(text).not.toContain("7,777");
  });
  it("cover opt-in + picture bytes render; URL-shaped ref drops picture, no throw", async () => {
    const ref = { projectId: "demo-project", fileId: "demo-file" };
    const withCover = await renderChangeOrderPdf(
      { ...base, description: "Demo change.", lines: [] },
      { ...opts, includeCover: true, coverImage: safePng, coverImageRef: ref });
    expect(extractPdfText(withCover)).toContain("Submitted By:");
    const badRef = await renderChangeOrderPdf(
      { ...base, description: "Demo change.", lines: [] },
      { ...opts, includeCover: true, coverImage: svg,
        coverImageRef: { ...ref, url: "https://example.com/x.svg" } as any });
    expect(extractPdfText(badRef)).toContain("Submitted By:");
  });
  it("absent amounts are unavailable, never invented $0", async () => {
    const pdf = await renderChangeOrderPdf(
      { ...base, description: "Demo unpriced change.", lines: [{ description: "Demo TBD line" }] }, opts);
    const text = extractPdfText(pdf);
    expect(text).toContain("Amount unavailable");
    expect(text).not.toContain("$0");
  });
});

describe("terms / estimator gated placeholders", () => {
  it("nothing renders by default; configured text wins; placeholder only when enabled", () => {
    expect(resolveCopperlineTerms(undefined)).toBeNull();
    expect(resolveCopperlineTerms({ text: "  " })).toBeNull();
    expect(resolveCopperlineTerms({ text: "Demo configured terms." })).toBe("Demo configured terms.");
    expect(resolveCopperlineTerms({ showPlaceholder: true })).toBe(COPPERLINE_TERMS_PLACEHOLDER);
    expect(resolveCopperlineEstimatorLines({})).toBeNull();
    expect(resolveCopperlineEstimatorLines({ estimator: { name: "Demo Estimator", phone: "812-555-0101" } }))
      .toEqual(["Demo Estimator", "812-555-0101"]);
    expect(resolveCopperlineEstimatorLines({ showEstimatorPlaceholder: true })?.[0])
      .toContain("Placeholder");
  });
  it("placeholder text appears in PDF only when explicitly enabled", async () => {
    const plain = extractPdfText(await renderProjectSchedulePdf({ ...base, milestones: [] }, opts));
    expect(plain).not.toContain("Placeholder");
    const gated = extractPdfText(await renderProjectSchedulePdf(
      { ...base, milestones: [] },
      { ...opts, terms: { showPlaceholder: true }, showEstimatorPlaceholder: true }));
    expect(gated).toContain("terms are not configured yet");
    expect(gated).toContain("estimator is not configured yet");
  });
});

describe("cover-picture storage resolution", () => {
  const orgId = "11111111-1111-4111-8111-111111111111";
  const projectId = "22222222-2222-4222-8222-222222222222";
  const fileId = "33333333-3333-4333-8333-333333333333";
  const path = `${projectId}/44444444-4444-4444-8444-444444444444-blueprint.png`;
  const record = { id: fileId, projectId, fileType: "photo", fileName: "blueprint.png", storagePath: path };

  it("path shape + extension gates (SVG refused)", () => {
    expect(isGeneratedCoverImagePath(projectId, path)).toBe(true);
    expect(isGeneratedCoverImagePath(projectId, `${projectId}/../secret.png`)).toBe(false);
    expect(isGeneratedCoverImagePath(projectId, "other/blueprint.png")).toBe(false);
    expect(isCoverImagePathExtension(path)).toBe(true);
    expect(isCoverImagePathExtension("x/photo.JPG")).toBe(true);
    expect(isCoverImagePathExtension("x/plan.svg")).toBe(false);
    expect(isCoverImagePathExtension("x/plan.pdf")).toBe(false);
  });
  it("resolves validated bytes by {projectId,fileId} only", async () => {
    const bytes = await loadCoverImageBytes(orgId, { projectId, fileId }, projectId, {
      findFile: async () => record,
      readObject: async ({ bucket, path: p }) => {
        expect(bucket).toBe("project-files");
        expect(p).toBe(path);
        return { bytes: safePng, contentType: "image/png" };
      },
    });
    expect(bytes).toEqual(safePng);
  });
  it("refuses: other project, legacy URL-only row, SVG path, SVG bytes, URL ref", async () => {
    const deps = (rec: any, obj: any) => ({
      findFile: async () => rec,
      readObject: async () => obj,
    });
    const pngObj = { bytes: safePng, contentType: "image/png" };
    await expect(loadCoverImageBytes(orgId, { projectId, fileId },
      "55555555-5555-4555-8555-555555555555", deps(record, pngObj))).resolves.toBeNull();
    await expect(loadCoverImageBytes(orgId, { projectId, fileId }, projectId,
      deps({ ...record, storagePath: null }, pngObj))).resolves.toBeNull();
    await expect(loadCoverImageBytes(orgId, { projectId, fileId }, projectId,
      deps({ ...record, storagePath: path.replace(".png", ".svg") }, pngObj))).resolves.toBeNull();
    await expect(loadCoverImageBytes(orgId, { projectId, fileId }, projectId,
      deps(record, { bytes: svg, contentType: "image/svg+xml" }))).resolves.toBeNull();
    await expect(loadCoverImageBytes(orgId,
      { projectId, fileId, url: "https://example.com/x.png" } as any, projectId,
      deps(record, pngObj))).resolves.toBeNull();
    await expect(loadCoverImageBytes(undefined, { projectId, fileId }, projectId,
      deps(record, pngObj))).resolves.toBeNull();
  });
});
