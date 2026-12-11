import fs from "node:fs";
import path from "node:path";
import PDFDocument from "pdfkit";
import {
  drawFinancialSummary,
  drawLineItemTable,
  COPPERLINE_INK,
  readableAccentTitleColor,
  registerCopperlineFonts,
  stampPageNumbers,
} from "../modules/documents/pdf-copperline";
import { extractPdfText } from "./helpers/extract-pdf-text";

const FONTS_DIR = path.resolve(__dirname, "../modules/documents/fonts");

function renderDoc(draw: (doc: any, fonts: ReturnType<typeof registerCopperlineFonts>) => void): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 48, size: "LETTER", bufferPages: true });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    const fonts = registerCopperlineFonts(doc);
    draw(doc, fonts);
    stampPageNumbers(doc, fonts);
    doc.end();
  });
}

describe("Copperline fonts (F9-G1)", () => {
  it("bundles the four subset TTFs with their OFL licenses", () => {
    for (const file of ["SpaceGrotesk-Medium.ttf", "SpaceGrotesk-Bold.ttf", "Inter-Regular.ttf", "Inter-Bold.ttf"]) {
      const bytes = fs.readFileSync(path.join(FONTS_DIR, file));
      // TrueType magic 0x00010000.
      expect(bytes.subarray(0, 4).toString("hex")).toBe("00010000");
      expect(bytes.length).toBeGreaterThan(10_000);
    }
    expect(fs.existsSync(path.join(FONTS_DIR, "OFL-Space-Grotesk.txt"))).toBe(true);
    expect(fs.existsSync(path.join(FONTS_DIR, "OFL-Inter.txt"))).toBe(true);
    expect(fs.readFileSync(path.join(FONTS_DIR, "OFL-Inter.txt"), "utf8")).toContain("SIL OPEN FONT LICENSE");
  });

  it("registers the Copperline fonts and renders readable text with them", async () => {
    const pdf = await renderDoc((doc, fonts) => {
      expect(fonts).toEqual({
        display: "SpaceGrotesk-Medium",
        displayBold: "SpaceGrotesk-Bold",
        body: "Inter-Regular",
        bodyBold: "Inter-Bold",
      });
      doc.font(fonts.displayBold).fontSize(14).text("Copperline Heading — test • bullet", 48, 100);
      doc.font(fonts.body).fontSize(10).text("Body text with an em dash — and a quote ’.", 48, 130);
    });
    const text = extractPdfText(pdf);
    expect(text).toContain("Copperline Heading");
    expect(text).toContain("test");
    expect(text).toContain("Body text with an em dash");
    expect(text).toContain("PAGE 01 / 01");
  });

  it("falls back to Helvetica when registration throws", () => {
    const throwingDoc = {
      registerFont: () => {
        throw new Error("no font file");
      },
    };
    expect(registerCopperlineFonts(throwingDoc as any)).toEqual({
      display: "Helvetica-Bold",
      displayBold: "Helvetica-Bold",
      body: "Helvetica",
      bodyBold: "Helvetica-Bold",
    });
  });
});

describe("Copperline Line Item Table and Financial Summary (F9-G2, F9-G4)", () => {
  it("renders headings, subtitle source lines, rules and the 5-row summary", async () => {
    const pdf = await renderDoc((doc, fonts) => {
      drawLineItemTable(doc, fonts, [
        { description: "Cabinet prep", source: "1 job", amount: "$7,105.07" },
        { description: "Pendant lighting", source: "3 ea @ $120.00", amount: "$360.00" },
      ]);
      drawFinancialSummary(doc, fonts, [
        { label: "SUBTOTAL", amount: "$7,465.07" },
        { label: "ALLOWANCE", amount: "$850.00" },
        { label: "DISCOUNT", amount: "—" },
        { label: "TAX", amount: "$0.00" },
        { label: "TOTAL", amount: "$8,315.07", emphasized: true },
      ]);
    });
    const text = extractPdfText(pdf);
    expect(text).toContain("DESCRIPTION");
    expect(text).toContain("AMOUNT");
    expect(text).toContain("Cabinet prep");
    expect(text).toContain("1 job");
    expect(text).toContain("3 ea @ $120.00");
    expect(text).toContain("$7,105.07");
    expect(text).toContain("SUBTOTAL");
    expect(text).toContain("$7,465.07");
    expect(text).toContain("ALLOWANCE");
    expect(text).toContain("$850.00");
    expect(text).toContain("DISCOUNT");
    expect(text).toContain("TOTAL");
    expect(text).toContain("$8,315.07");
  });

  it("renders the empty state instead of an empty table", async () => {
    const pdf = await renderDoc((doc, fonts) => {
      drawLineItemTable(doc, fonts, []);
    });
    expect(extractPdfText(pdf)).toContain("No line items recorded.");
  });
  it("guards near-white accents out of title text (D-870-2)", () => {
    expect(readableAccentTitleColor("#F7F5F1")).toBe(COPPERLINE_INK);
    expect(readableAccentTitleColor("#ffffff")).toBe(COPPERLINE_INK);
    expect(readableAccentTitleColor("#C98460")).toBe("#C98460");
    expect(readableAccentTitleColor("#222426")).toBe("#222426");
    expect(readableAccentTitleColor("not-a-color")).toBe(COPPERLINE_INK);
  });
});
