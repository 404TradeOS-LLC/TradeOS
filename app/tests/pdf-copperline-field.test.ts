import fs from "node:fs";
import path from "node:path";
import { inflateSync } from "node:zlib";
import {
  COPPERLINE_FIELD_UNVERIFIED_LABEL,
  renderHandoverPdf,
  renderScopeOfWorkPdf,
  renderSiteVisitReportPdf,
  renderWorkOrderPdf,
  type CopperlineFieldOptions,
} from "../modules/documents/pdf-copperline-field";
import { extractPdfText } from "./helpers/extract-pdf-text";

// Synthetic renovation example only — no real customer, no real amounts.
const opts: CopperlineFieldOptions = {
  brand: {
    companyName: "Example Renovations LLC",
    tagline: "Kitchens, baths, condo turnover",
    phone: "812-555-0100",
    email: "hello@example.com",
    accent: "#C98460",
  },
  logoImage: null,
};

const base = {
  projectName: "Example Condo Turnover (synthetic)",
  customerName: "Example Customer",
  siteAddress: "100 Example St, Terre Haute, IN 47802",
  date: new Date("2026-12-26T12:00:00Z"),
  status: "draft",
};

const scopeInput = {
  ...base,
  items: [
    { title: "Demo and cleanout of kitchen", detail: "Remove cabinets and counters; owner dumpster.", area: "Kitchen", disposition: "included" as const },
    { title: "Drywall patch and finish", detail: "Patch, tape, mud, sand; paint-ready.", area: "Drywall", disposition: "included" as const },
    { title: "Tile backsplash install", detail: "Customer-supplied tile.", area: "Kitchen", disposition: "included" as const, unverified: true },
    { title: "Window replacement", detail: "Existing windows stay.", disposition: "excluded" as const },
    { title: "Roof replacement", detail: "Not in this phase.", disposition: "excluded" as const },
    // Remove-entirely: must not appear anywhere, in any section.
    { title: "SECRET-REMOVED hot tub install", detail: "SECRET-REMOVED detail", area: "SECRET-REMOVED area", disposition: "removed" as const },
  ],
  assumptions: ["Water shutoff accessible on site."],
};

function contentStreams(pdf: Buffer): string {
  const chunks: string[] = [];
  let index = 0;
  while (true) {
    const start = pdf.indexOf("stream\n", index);
    if (start === -1) break;
    const end = pdf.indexOf("\nendstream", start);
    if (end === -1) break;
    try {
      chunks.push(inflateSync(pdf.subarray(start + 7, end)).toString("latin1"));
    } catch {
      // Font/image streams are not content; skip undecodable ones.
    }
    index = end + 10;
  }
  return chunks.join("\n");
}

describe("Copperline field documents (dark renderers)", () => {
  it("scope: removed items leak nowhere; exclusions stay out of Included Work", async () => {
    const text = extractPdfText(await renderScopeOfWorkPdf(scopeInput, opts));
    expect(text).toContain("Scope of Work");
    expect(text).toContain("Demo and cleanout of kitchen");
    expect(text).not.toContain("SECRET-REMOVED");
    const includedAt = text.indexOf("Included Work");
    const exclusionsAt = text.indexOf("Exclusions");
    expect(includedAt).toBeGreaterThanOrEqual(0);
    expect(exclusionsAt).toBeGreaterThan(includedAt);
    // Excluded work appears only after the Exclusions heading.
    expect(text.indexOf("Window replacement")).toBeGreaterThan(exclusionsAt);
    expect(text.indexOf("Roof replacement")).toBeGreaterThan(exclusionsAt);
    expect(text.slice(includedAt, exclusionsAt)).not.toContain("Window replacement");
    // D2 label verbatim on the unverified line.
    expect(text).toContain(COPPERLINE_FIELD_UNVERIFIED_LABEL);
    expect(COPPERLINE_FIELD_UNVERIFIED_LABEL).toBe(
      "unverified — reference data, confirm before quoting",
    );
  });

  it("work order, site visit and handover render synthetic renovation content", async () => {
    const workOrder = extractPdfText(
      await renderWorkOrderPdf(
        {
          ...base,
          assignedTo: "Example Crew",
          tasks: [
            { title: "Demo kitchen cabinets", area: "Kitchen", done: true },
            { title: "Hang and finish drywall", area: "Bath" },
            { title: "Punch list walk", area: "Whole unit" },
          ],
          materials: ["Drywall compound", "Tile thinset"],
          safetyNotes: ["Shut off water before demo."],
        },
        opts,
      ),
    );
    expect(workOrder).toContain("Work Order");
    expect(workOrder).toContain("[x] Demo kitchen cabinets");
    expect(workOrder).toContain("[ ] Hang and finish drywall");
    expect(workOrder).toContain("Shut off water before demo.");

    const siteVisit = extractPdfText(
      await renderSiteVisitReportPdf(
        {
          ...base,
          visitedBy: "Example Estimator",
          observations: [
            { area: "Bathroom", condition: "Subfloor soft at tub", note: "Check joists before tile.", photoRef: "Photo 3" },
            { area: "Siding", condition: "Two cracked panels", unverified: true },
          ],
          measurements: [{ label: "Kitchen floor", value: "10 ft x 12 ft" }],
          followUps: ["Confirm flooring selection."],
        },
        opts,
      ),
    );
    expect(siteVisit).toContain("Site Visit Report");
    expect(siteVisit).toContain("Subfloor soft at tub");
    expect(siteVisit).toContain("10 ft x 12 ft");
    expect(siteVisit).toContain(COPPERLINE_FIELD_UNVERIFIED_LABEL);

    const handover = extractPdfText(
      await renderHandoverPdf(
        {
          ...base,
          completedItems: ["Kitchen demo and cleanout", "Drywall finished and painted"],
          punchItems: ["Touch up hallway paint"],
          careNotes: ["Seal grout after 72 hours."],
          accessReturned: ["Unit keys (2)"],
        },
        opts,
      ),
    );
    expect(handover).toContain("Project Handover");
    expect(handover).toContain("Touch up hallway paint");
    expect(handover).toContain("Unit keys (2)");
    expect(handover).toContain("signature / date");
  });

  it("empty states are explicit on all four documents; no invented values", async () => {
    const scope = extractPdfText(await renderScopeOfWorkPdf({ projectName: "Empty (synthetic)", items: [] }, opts));
    expect(scope).toContain("No included work recorded.");
    expect(scope).toContain("No exclusions recorded.");
    expect(scope).toContain("No assumptions recorded.");
    expect(scope).toContain("Date unavailable");
    expect(scope).not.toContain("Amount unavailable");

    const workOrder = extractPdfText(await renderWorkOrderPdf({ projectName: "Empty (synthetic)", tasks: [] }, opts));
    expect(workOrder).toContain("No tasks recorded.");
    expect(workOrder).toContain("Not assigned");
    expect(workOrder).toContain("Not scheduled");

    const siteVisit = extractPdfText(
      await renderSiteVisitReportPdf({ projectName: "Empty (synthetic)", observations: [] }, opts),
    );
    expect(siteVisit).toContain("No observations recorded.");
    expect(siteVisit).toContain("No measurements recorded.");

    const handover = extractPdfText(
      await renderHandoverPdf({ projectName: "Empty (synthetic)", completedItems: [] }, opts),
    );
    expect(handover).toContain("No completed work recorded.");
    expect(handover).toContain("No punch items remaining recorded.");
    // No invented warranty language.
    expect(handover.toLowerCase()).not.toContain("warranty");
  });

  it("logo: missing/invalid bytes fall back to company name; valid PNG embeds", async () => {
    const noLogo = extractPdfText(await renderScopeOfWorkPdf(scopeInput, opts));
    expect(noLogo).toContain("Example Renovations LLC");

    const garbage = extractPdfText(
      await renderScopeOfWorkPdf(scopeInput, { ...opts, logoImage: Buffer.from("not an image at all........") }),
    );
    expect(garbage).toContain("Example Renovations LLC");
    expect(garbage).toContain("Scope of Work");

    // Repo-proven safe PNG fixture (documents.pdf.test.ts).
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR4nGPYX2ONFTEMLQkAqeRdgcrsUtEAAAAASUVORK5CYII=",
      "base64",
    );
    const withLogo = await renderScopeOfWorkPdf(scopeInput, { ...opts, logoImage: png });
    expect(extractPdfText(withLogo)).toContain("Example Renovations LLC");
    expect(withLogo.toString("latin1")).toContain("/Subtype /Image");
  });

  it("print style: white page, copper rules, no black fill, no URL fetch (#870)", async () => {
    const pdf = await renderWorkOrderPdf({ ...base, tasks: [{ title: "Paint trim" }] }, opts);
    const streams = contentStreams(pdf);
    // No pure-black nonstroking fill anywhere in the content streams.
    expect(streams).not.toMatch(/(^|\s)0 0 0 rg/);
    expect(streams).not.toMatch(/(^|\s)0 0 0 (scn|SCN)/);
    // Copper rule color present as a stroke (0.788 0.518 0.376 ≈ #C98460).
    expect(streams).toMatch(/0\.788\d* 0\.517\d* 0\.376\d* SCN/);

    const source = fs.readFileSync(
      path.resolve(__dirname, "../modules/documents/pdf-copperline-field.ts"),
      "utf8",
    );
    expect(source).not.toMatch(/fetch\(|https?\.get|brand\.logoUrl/);
    expect(source).not.toMatch(/#000000|#000\b/);
    // No filled shapes in this module at all (meta-card panel fill is the
    // shared primitive's light #f8fafc, not a dark band).
    expect(source).not.toMatch(/\.fill\(/);
  });

  it("writes synthetic captures when COPPERLINE_CAPTURE_DIR is set", async () => {
    const dir = process.env.COPPERLINE_CAPTURE_DIR;
    if (!dir) return;
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "scope-of-work.pdf"), await renderScopeOfWorkPdf(scopeInput, opts));
    fs.writeFileSync(
      path.join(dir, "work-order.pdf"),
      await renderWorkOrderPdf(
        { ...base, assignedTo: "Example Crew", tasks: [{ title: "Demo kitchen cabinets", area: "Kitchen", done: true }, { title: "Hang and finish drywall", area: "Bath" }, { title: "Lay LVP flooring", area: "Living" }], materials: ["Drywall compound", "Tile thinset"], safetyNotes: ["Shut off water before demo."] },
        opts,
      ),
    );
    fs.writeFileSync(
      path.join(dir, "site-visit-report.pdf"),
      await renderSiteVisitReportPdf(
        { ...base, visitedBy: "Example Estimator", observations: [{ area: "Bathroom", condition: "Subfloor soft at tub", note: "Check joists before tile.", photoRef: "Photo 3" }, { area: "Siding", condition: "Two cracked panels", unverified: true }], measurements: [{ label: "Kitchen floor", value: "10 ft x 12 ft" }], accessNotes: ["Lockbox on side door."], followUps: ["Confirm flooring selection."] },
        opts,
      ),
    );
    fs.writeFileSync(
      path.join(dir, "handover.pdf"),
      await renderHandoverPdf(
        { ...base, completedItems: ["Kitchen demo and cleanout", "Drywall finished and painted", "Tile backsplash installed"], punchItems: ["Touch up hallway paint"], careNotes: ["Seal grout after 72 hours."], accessReturned: ["Unit keys (2)"] },
        opts,
      ),
    );
  });
});
