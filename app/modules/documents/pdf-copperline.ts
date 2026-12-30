/**
 * Copperline document primitives shared by the invoice, proposal and
 * contract PDF renderers (F9 PDF fidelity, DES-10 v5 gaps F9-G1…F9-G10).
 *
 * Design source: Copperline family frame `425:44533` — Foundations
 * `425:44534` (Space Grotesk display + Inter body, 80/15/5
 * neutral/paper/copper), Line Item Table `425:47478`, Financial Summary
 * `425:47477`, Document Footer `425:47483`, Print/PDF rules `425:47142`
 * (0.67 in safe margin; REPEAT contractor + project header; KEEP section
 * title with first row; CONT. repeat table headings; NO SPLIT signature +
 * legal blocks; 100% K graphite legible).
 *
 * Fonts are bundled under `fonts/` (OFL; see `fonts/README.md`) and loaded
 * with `fs.readFileSync` relative to this module. If a file cannot be read
 * or registration throws, every renderer falls back to PDFKit's built-in
 * Helvetica instead of failing the download — a missing asset must never
 * break a customer document.
 *
 * The Vercel serverless bundle must include the font files: see
 * `app/vercel.json` `includeFiles` (`modules/documents/fonts/**`) and
 * `app/tests/vercel-pdfkit-bundle.test.ts`.
 */
import fs from "node:fs";
import path from "node:path";
import { drawValidatedPdfLogo } from "./pdf-logo";

export const COPPERLINE_MARGIN = 48; // 0.67 in safe margin (48.24 pt)
export const COPPERLINE_INK = "#0f172a";
export const COPPERLINE_MUTED = "#475569";
export const COPPERLINE_RULE = "#cbd5e1";
export const COPPERLINE_RULE_LIGHT = "#e2e8f0";
export const COPPERLINE_PANEL = "#f8fafc";
export const COPPERLINE_SOFT = "#fff7ed";
/**
 * Burnished copper (brand package). Print rules only, never a fill: the
 * approved paper style is a white page with copper rules and no large
 * dark fills (Dec 26 print-fix; replaces the full-width near-black
 * header band repeated on every page).
 */
export const COPPERLINE_COPPER = "#C98460";
export interface CopperlineAccent { accent: string; tint: string; textOnAccent: string }
/** Header/line color (Billy Dec 26, Settings-changeable; default copper).
 * Refuses near-black (print rule: no large dark fills) and near-white
 * (invisible on paper); derives light tint + contrast-safe bar text. */
export function resolveCopperlineAccent(input?: string | null): CopperlineAccent | null {
  const m = /^#([0-9a-f]{6})$/i.exec((input ?? "").trim());
  if (!m) return null;
  const [r,g,b] = [0,2,4].map(i=>parseInt(m[1].slice(i,i+2),16));
  const lum = (0.299*r+0.587*g+0.114*b)/255;
  if (lum < 0.12 || lum > 0.92) return null;
  const mix = (c:number)=>Math.round(c+(255-c)*0.85).toString(16).padStart(2,"0");
  return { accent:`#${m[1].toUpperCase()}`, tint:`#${mix(r)}${mix(g)}${mix(b)}`.toUpperCase(),
    textOnAccent: lum > 0.55 ? "#1a1a1a" : "#FFFFFF" };
}
export const copperlineAccentOrDefault = (input?: string|null): CopperlineAccent =>
  resolveCopperlineAccent(input) ?? resolveCopperlineAccent(COPPERLINE_COPPER)!;

/** D2 label, verbatim. Never paraphrase. */
export const COPPERLINE_UNVERIFIED_LABEL =
  "unverified — reference data, confirm before quoting";

/**
 * The D2 label owed by a frozen claim tag, or null. Snapshot labels are
 * internal claim tags (`[claim: unverified — …]` / `[claim: stale — …]`);
 * paper carries the verbatim D2 wording ONCE and never the raw tag beside
 * it — printing both duplicated the warning ("[claim: unverified …] —
 * unverified — reference data …", Dec 27 pixel pass D3). A verified or
 * absent label owes nothing: renderers must not invent a label where no
 * claim state exists.
 */
export function copperlineD2Label(claimLabel: string | null | undefined): string | null {
  if (!claimLabel) return null;
  return /unverified|stale/i.test(claimLabel) ? COPPERLINE_UNVERIFIED_LABEL : null;
}

/**
 * Strip internal claim markers (`[claim: …]`) and any already-present D2
 * label from customer-facing text, reporting whether a D2 label is owed
 * so the renderer can print it exactly once. Callers that embed a claim
 * tag in a description/detail and also pass `unverified: true` otherwise
 * print the warning two or three times on one line.
 */
export function stripCopperlineClaimMarkers(text: string): { text: string; owesD2: boolean } {
  let owesD2 = copperlineD2Label(text) !== null;
  let cleaned = text.replace(/\[claim:[^\]]*\]/gi, (tag) => {
    if (copperlineD2Label(tag)) owesD2 = true;
    return "";
  });
  cleaned = cleaned.split(COPPERLINE_UNVERIFIED_LABEL).join("");
  cleaned = cleaned
    .replace(/\s+—\s*(?=—|$)/g, "")
    .replace(/^\s*—\s*/, "")
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([.,;:])/g, "$1")
    .trim();
  return { text: cleaned, owesD2 };
}

/**
 * Accent color safe to render as title text on the white page (D-870-2).
 * A near-white accent (e.g. the ivory #F7F5F1 from the TradeOS brand
 * package) is plausible user input but invisible as a title, so light
 * accents fall back to ink. Uses the same perceived-brightness threshold
 * as the header-foreground guards in the invoice/contract renderers.
 */
export function readableAccentTitleColor(accent: string): string {
  const match = /^#([0-9a-f]{6})$/i.exec(accent.trim());
  if (!match) return COPPERLINE_INK;
  const red = Number.parseInt(match[1].slice(0, 2), 16);
  const green = Number.parseInt(match[1].slice(2, 4), 16);
  const blue = Number.parseInt(match[1].slice(4, 6), 16);
  return (red * 299 + green * 587 + blue * 114) / 1000 >= 150 ? COPPERLINE_INK : accent;
}

export interface CopperlineFonts {
  /** Space Grotesk Medium — display headings, titles. */
  display: string;
  /** Space Grotesk Bold — display headings, emphasized titles. */
  displayBold: string;
  /** Inter Regular — body text. */
  body: string;
  /** Inter Bold — emphasized body text. */
  bodyBold: string;
}

const HELVETICA_FONTS: CopperlineFonts = {
  display: "Helvetica-Bold",
  displayBold: "Helvetica-Bold",
  body: "Helvetica",
  bodyBold: "Helvetica-Bold",
};

const FONT_FILES: ReadonlyArray<{ name: keyof CopperlineFonts; file: string }> = [
  { name: "display", file: "SpaceGrotesk-Medium.ttf" },
  { name: "displayBold", file: "SpaceGrotesk-Bold.ttf" },
  { name: "body", file: "Inter-Regular.ttf" },
  { name: "bodyBold", file: "Inter-Bold.ttf" },
];

const FONT_NAMES: Record<keyof CopperlineFonts, string> = {
  display: "SpaceGrotesk-Medium",
  displayBold: "SpaceGrotesk-Bold",
  body: "Inter-Regular",
  bodyBold: "Inter-Bold",
};

let cachedBuffers: Record<keyof CopperlineFonts, Buffer> | null | undefined;

function loadCopperlineFontBuffers(): Record<keyof CopperlineFonts, Buffer> | null {
  if (cachedBuffers !== undefined) return cachedBuffers;
  try {
    const buffers = {} as Record<keyof CopperlineFonts, Buffer>;
    for (const entry of FONT_FILES) {
      buffers[entry.name] = fs.readFileSync(path.join(__dirname, "fonts", entry.file));
    }
    cachedBuffers = buffers;
    return buffers;
  } catch {
    // A missing or unreadable font file must never break a PDF download.
    cachedBuffers = null;
    return null;
  }
}

/**
 * Register the Copperline fonts on a fresh PDFKit document. Returns the
 * font names the renderers must pass to `doc.font(...)`. Falls back to
 * Helvetica for all four slots when the files are missing or registration
 * throws, so rendering stays consistent instead of half-custom.
 */
export function registerCopperlineFonts(doc: {
  registerFont: (name: string, src: Buffer) => unknown;
}): CopperlineFonts {
  const buffers = loadCopperlineFontBuffers();
  if (!buffers) return HELVETICA_FONTS;
  try {
    for (const entry of FONT_FILES) {
      doc.registerFont(FONT_NAMES[entry.name], buffers[entry.name]);
    }
    return { ...FONT_NAMES };
  } catch {
    return HELVETICA_FONTS;
  }
}

export function bounds(doc: any): { left: number; right: number } {
  return {
    left: doc.page.margins.left,
    right: doc.page.width - doc.page.margins.right,
  };
}

/**
 * Add a page when fewer than `needed` points remain in the content area.
 * The header-repeat listener (see `repeatHeaderOnNewPages`) redraws the
 * brand header on the new page.
 */
export function ensureSpace(doc: any, needed: number): void {
  if (doc.y + needed > doc.page.height - doc.page.margins.bottom) {
    doc.addPage();
  }
}

/**
 * Redraw the brand header at the top of every page added after the first.
 * Register once per document, before drawing the first-page header; the
 * `redraw` closure draws the header bar and leaves `doc.y` below it.
 * `redraw` must not call `addPage` itself.
 */
export function repeatHeaderOnNewPages(doc: any, redraw: () => void): void {
  doc.on("pageAdded", () => {
    // Preserve the interrupted content's text style: a page break
    // inside a paragraph must continue in its original font/size/color,
    // not the header's. doc.y (below the header) is kept explicitly —
    // it is a JS cursor, not graphics state.
    // PDFKit save/restore covers graphics state only, not its JS
    // font/size/fill-color state — capture and reapply those too.
    const fontName = doc._font?.name;
    const fontSize = doc._fontSize;
    const fillColor = doc._fillColor;
    doc.save();
    redraw();
    const y = doc.y;
    doc.restore();
    doc.y = y;
    if (fontName) doc.font(fontName);
    if (typeof fontSize === "number") doc.fontSize(fontSize);
    if (Array.isArray(fillColor) && fillColor[0] != null) {
      doc.fillColor(fillColor[0], fillColor[1]);
    }
  });
}

export interface CopperlinePrintHeader {
  companyName: string;
  /** Document label under the company name, e.g. "CLIENT PROPOSAL". */
  subtitle?: string | null;
  /** Tagline/contact line under the subtitle, muted. */
  contact?: string | null;
  /** Right-aligned text (e.g. tagline) shown only when no logo draws. */
  rightText?: string | null;
  /** Accent for the subtitle; guarded for readability on white. */
  accent?: string | null;
  /**
   * Logo bytes resolved by the caller from the tenant's storage
   * reference (#870). Never a URL: this module fetches nothing, and
   * missing/invalid bytes (including SVG, rejected for PDF v1) fall
   * back to the company name in text.
   */
  logoImage?: Buffer | null;
}

/**
 * The Copperline print header (Dec 26 print-fix): white page, ink
 * company name, accent subtitle, muted contact, and a 2 pt copper rule
 * across the content width. No filled band — the previous full-width
 * near-black header repeated on every page was the family's largest
 * ink cost and contradicted the cited print spec (80/15/5 paper
 * variant). Leaves `doc.y` below the rule, `doc.x` at the left margin.
 * Safe to redraw on continuation pages via `repeatHeaderOnNewPages`.
 */
export function drawCopperlinePrintHeader(
  doc: any,
  fonts: CopperlineFonts,
  header: CopperlinePrintHeader,
): void {
  const { left, right } = bounds(doc);
  const top = doc.page.margins.top - 10;
  const textWidth = right - left - 64;
  // Logo sits right when valid storage-reference bytes were supplied;
  // otherwise the company name alone carries identity.
  const hasLogo = drawValidatedPdfLogo(doc, header.logoImage, {
    x: right - 52,
    y: top,
    width: 52,
    height: 52,
  });
  // Name column stays 300 pt (the pre-print-fix header geometry): long
  // company names wrap above the subtitle instead of running under the
  // logo, and the rule sits below the measured text either way.
  doc
    .font(fonts.displayBold)
    .fontSize(22)
    .fillColor(COPPERLINE_INK)
    .text(header.companyName, left, top, { width: Math.min(300, textWidth) });
  let cursorY = doc.y + 2;
  if (header.subtitle) {
    doc
      .font(fonts.body)
      .fontSize(11)
      .fillColor(readableAccentTitleColor(header.accent ?? COPPERLINE_COPPER))
      .text(header.subtitle, left, cursorY, { characterSpacing: 1.4, width: textWidth });
    cursorY = doc.y + 2;
  }
  if (header.contact) {
    doc
      .font(fonts.body)
      .fontSize(8.5)
      .fillColor(COPPERLINE_MUTED)
      .text(header.contact, left, cursorY, { width: textWidth });
    cursorY = doc.y + 2;
  }
  if (!hasLogo && header.rightText) {
    doc
      .font(fonts.body)
      .fontSize(10)
      .fillColor(COPPERLINE_MUTED)
      .text(header.rightText, right - 180, top + 4, { width: 180, align: "right" });
  }
  const ruleY = Math.max(cursorY + 6, top + 58);
  doc.save();
  doc.strokeColor(copperlineAccentOrDefault(header.accent).accent).lineWidth(2).moveTo(left, ruleY).lineTo(right, ruleY).stroke();
  doc.restore();
  doc.fillColor(COPPERLINE_INK);
  doc.x = left;
  doc.y = ruleY + 18;
}

/**
 * Stamp `PAGE 01 / 03` footers on every buffered page. Call after all
 * content is drawn and before `doc.end()`. Requires the document to have
 * been created with `bufferPages: true`. The stamp sits in the bottom
 * margin (28 pt from the page bottom), clear of the content area.
 *
 * F9 §11.3: the stamp must never create a page of its own. PDFKit 0.20
 * line-wraps `text()` against the page's bottom margin
 * (`maxY = height - margins.bottom`): stamping at height - 28, below that
 * line, made the wrapper open a new page for the stamp itself — and the
 * `pageAdded` header listener redrew the brand header there — so a short
 * invoice shipped as 2 pages (page 2 header + stamp only) while the stamp
 * still read "PAGE 01 / 01" (the total was read before the stamp added
 * the page). Relax the bottom margin for the stamp only, and restore it
 * per page, so stamping cannot trigger a page break.
 */
export function stampPageNumbers(doc: any, fonts: CopperlineFonts): void {
  const range = doc.bufferedPageRange();
  const { left, right } = bounds(doc);
  const total = range.count;
  for (let pageIndex = range.start; pageIndex < range.start + range.count; pageIndex++) {
    doc.switchToPage(pageIndex);
    const page = doc.page;
    const previousBottomMargin = page.margins.bottom;
    page.margins.bottom = 16;
    try {
      doc
        .font(fonts.body)
        .fontSize(8)
        .fillColor(COPPERLINE_MUTED)
        .text(
          `PAGE ${String(pageIndex + 1).padStart(2, "0")} / ${String(total).padStart(2, "0")}`,
          left,
          doc.page.height - 28,
          { align: "center", width: right - left },
        );
    } finally {
      page.margins.bottom = previousBottomMargin;
    }
  }
  doc.fillColor(COPPERLINE_INK);
}

export interface CopperlineLineItemRow {
  /** Line title, e.g. "Labor — bathtub deep clean". */
  description: string;
  /** Subtitle source line, e.g. "1 job @ $1,250.00". */
  source?: string | null;
  /** Formatted amount, e.g. "$1,250.00". */
  amount: string;
}

/**
 * The Copperline Line Item Table (`425:47478`): DESCRIPTION / SOURCE +
 * AMOUNT headings, title + subtitle source line per row, 1 px rules.
 * Headings repeat on continuation pages (the CONT. rule) and the heading
 * is kept with the first row (the KEEP rule). Renders
 * "No line items recorded." when `rows` is empty.
 */
export function drawLineItemTable(doc: any, fonts: CopperlineFonts, rows: CopperlineLineItemRow[]): void {
  const { left, right } = bounds(doc);
  const descWidth = Math.floor((right - left) * 0.72);
  const amountX = left + descWidth + 12;
  const amountWidth = right - amountX;

  const drawHeading = () => {
    const headingY = doc.y;
    doc
      .font(fonts.displayBold)
      .fontSize(8.5)
      .fillColor(COPPERLINE_MUTED)
      .text("DESCRIPTION", left, headingY, { characterSpacing: 1.2, width: descWidth });
    doc.text("AMOUNT", amountX, headingY, { align: "right", width: amountWidth });
    doc.y = headingY + doc.font(fonts.displayBold).fontSize(8.5).heightOfString("DESCRIPTION");
    doc.moveDown(0.4);
    drawRule(doc, left, right);
    doc.moveDown(0.5);
  };

  const rowHeight = (row: CopperlineLineItemRow) => {
    let height = doc.font(fonts.body).fontSize(10).heightOfString(row.description, { width: descWidth });
    if (row.source) {
      height += 2 + doc.font(fonts.body).fontSize(8.5).heightOfString(row.source, { width: descWidth });
    }
    return height + 10;
  };

  if (rows.length === 0) {
    ensureSpace(doc, 40);
    drawHeading();
    doc.font(fonts.body).fontSize(10).fillColor(COPPERLINE_INK).text("No line items recorded.");
    doc.moveDown(1);
    // The heading's last call sits at the AMOUNT column; reset so the
    // next section starts at the left margin, not the amount column.
    doc.x = left;
    return;
  }

  // KEEP: heading + first row stay together.
  ensureSpace(doc, 24 + rowHeight(rows[0]));
  drawHeading();

  for (const row of rows) {
    const height = rowHeight(row);
    if (doc.y + height > doc.page.height - doc.page.margins.bottom) {
      doc.addPage();
      drawHeading();
    }
    const rowTop = doc.y;
    doc.font(fonts.body).fontSize(10).fillColor(COPPERLINE_INK).text(row.description, left, rowTop, { width: descWidth });
    if (row.source) {
      doc.font(fonts.body).fontSize(8.5).fillColor(COPPERLINE_MUTED).text(row.source, left, doc.y + 2, { width: descWidth });
    }
    doc
      .font(fonts.body)
      .fontSize(10)
      .fillColor(COPPERLINE_INK)
      .text(row.amount, amountX, rowTop, { align: "right", width: amountWidth });
    doc.y = rowTop + height - 10;
    doc.moveDown(0.35);
    drawRule(doc, left, right, COPPERLINE_RULE_LIGHT);
    doc.moveDown(0.45);
  }
  doc.moveDown(0.4);
  // The last row's amount sits at the AMOUNT column; reset so the next
  // section starts at the left margin, not the amount column.
  doc.x = left;
}

export interface CopperlineSummaryRow {
  label: string;
  /** Formatted amount, or "—" when the source carries no value. */
  amount: string;
  /** The TOTAL row: bold, larger, with a rule above it. */
  emphasized?: boolean;
}

/**
 * The Copperline Financial Summary (`425:47477`):
 * SUBTOTAL / ALLOWANCE / DISCOUNT / TAX / TOTAL. Rows whose source carries
 * no value render "—" rather than an invented $0.00.
 */
export function drawFinancialSummary(doc: any, fonts: CopperlineFonts, rows: CopperlineSummaryRow[]): void {
  const { left, right } = bounds(doc);
  // KEEP: heading-free block still starts with at least two rows together.
  ensureSpace(doc, 56);
  for (const row of rows) {
    const rowHeight = row.emphasized ? 26 : 18;
    ensureSpace(doc, rowHeight + (row.emphasized ? 10 : 0));
    if (row.emphasized) {
      drawRule(doc, left, right);
      doc.moveDown(0.4);
    }
    const textY = doc.y;
    doc
      .font(fonts.displayBold)
      .fontSize(row.emphasized ? 11 : 9)
      .fillColor(row.emphasized ? COPPERLINE_INK : COPPERLINE_MUTED)
      .text(row.label, left, textY, { characterSpacing: 1.2 });
    doc
      .font(row.emphasized ? fonts.bodyBold : fonts.body)
      .fontSize(row.emphasized ? 12 : 10)
      .fillColor(COPPERLINE_INK)
      .text(row.amount, left, textY, { align: "right", width: right - left });
    doc.y = textY + rowHeight;
  }
  doc.moveDown(0.6);
  doc.x = left;
}

/**
 * A labeled info card matching the proposal meta grid: accent small-caps
 * title, body lines, panel fill + hairline border.
 */
export function drawInfoCard(
  doc: any,
  fonts: CopperlineFonts,
  x: number,
  y: number,
  width: number,
  height: number,
  title: string,
  lines: string[],
): void {
  doc.save();
  doc.roundedRect(x, y, width, height, 14).fill(COPPERLINE_PANEL);
  doc.roundedRect(x, y, width, height, 14).stroke(COPPERLINE_RULE);
  doc.restore();
  doc.font(fonts.displayBold).fontSize(9).fillColor("#c2410c").text(title.toUpperCase(), x + 14, y + 12, {
    characterSpacing: 1.3,
  });
  doc.font(fonts.body).fontSize(11).fillColor(COPPERLINE_INK);
  let cursorY = y + 32;
  for (const line of lines) {
    doc.text(line, x + 14, cursorY, { width: width - 28 });
    cursorY = doc.y + 6;
  }
}

/**
 * The 4-item Customer Project Metadata grid: two labeled cards per row.
 * Cell height is measured from the longest cell so both cards in a row
 * match. `items` are rendered in order, two per row.
 */
export function drawMetaGrid(
  doc: any,
  fonts: CopperlineFonts,
  items: ReadonlyArray<{ label: string; value: string }>,
): void {
  const { left, right } = bounds(doc);
  const gap = 12;
  const boxWidth = (right - left - gap) / 2;
  const cellHeight = (value: string) =>
    Math.max(64, 32 + doc.font(fonts.body).fontSize(11).heightOfString(value, { width: boxWidth - 28 }) + 14);
  for (let index = 0; index < items.length; index += 2) {
    const pair = items.slice(index, index + 2);
    const height = Math.max(...pair.map((item) => cellHeight(item.value)));
    ensureSpace(doc, height + 12);
    const top = doc.y;
    pair.forEach((item, column) => {
      drawInfoCard(doc, fonts, left + column * (boxWidth + gap), top, boxWidth, height, item.label, [item.value]);
    });
    doc.y = top + height + 12;
  }
  // drawInfoCard's last text sits inside the right card; reset so the
  // next line starts at the left margin.
  doc.x = left;
}

/**
 * A section heading in the Copperline style: display-bold title with a
 * hairline rule beneath, kept with the first `firstRowHeight` points of
 * content (the KEEP rule). Leaves `doc.y` below the rule.
 */
export function drawSectionHeading(doc: any, fonts: CopperlineFonts, title: string, firstRowHeight = 24, accentColor?: string | null): void {
  const { left, right } = bounds(doc);
  const titleHeight = doc.font(fonts.displayBold).fontSize(12).heightOfString(title);
  ensureSpace(doc, titleHeight + 8 + firstRowHeight);
  // Anchor at the left margin: PDFKit's text() with no x inherits
  // doc.x, and the Line Item Table leaves it at the AMOUNT column —
  // without this, headings after a table start mid-page and wrap in
  // the narrow remainder (found by the project-path layout test).
  doc.font(fonts.displayBold).fontSize(12).fillColor(COPPERLINE_INK).text(title, left, doc.y);
  doc.x = left;
  doc.moveDown(0.35);
  // Copper rule (print style: rules carry the accent, never fills).
  doc.save();
  doc.strokeColor(resolveCopperlineAccent(accentColor)?.accent ?? COPPERLINE_COPPER).lineWidth(1.5).moveTo(left, doc.y).lineTo(right, doc.y).stroke();
  doc.restore();
  doc.moveDown(0.55);
}

/**
 * The contract Datum Navigation stage line (`425:45419`): the lifecycle
 * stages joined by arrows, current stage in accent, completed stages in
 * ink, upcoming stages muted. `currentIndex` is the index of the current
 * stage; pass the voided stage list when the contract is voided.
 */
export function drawStageLine(doc: any, fonts: CopperlineFonts, stages: string[], currentIndex: number): void {
  const { left } = bounds(doc);
  doc.font(fonts.body).fontSize(9);
  let x = left;
  const y = doc.y;
  stages.forEach((stage, index) => {
    const isCurrent = index === currentIndex;
    const color = isCurrent ? "#c2410c" : index < currentIndex ? COPPERLINE_INK : COPPERLINE_MUTED;
    doc
      .font(isCurrent ? fonts.bodyBold : fonts.body)
      .fontSize(9)
      .fillColor(color);
    doc.text(stage, x, y, { continued: true });
    x = doc.x;
    if (index < stages.length - 1) {
      doc.font(fonts.body).fontSize(9).fillColor(COPPERLINE_MUTED);
      doc.text("  →  ", x, y, { continued: true });
      x = doc.x;
    }
  });
  doc.text("", x, y);
  doc.fillColor(COPPERLINE_INK);
  doc.moveDown(1);
  doc.x = left;
}

function drawRule(doc: any, left: number, right: number, color: string = COPPERLINE_RULE): void {
  doc.save();
  doc.strokeColor(color).lineWidth(0.5).moveTo(left, doc.y).lineTo(right, doc.y).stroke();
  doc.restore();
}

/** Stored project photo/blueprint reference for the cover picture.
 * Bytes are resolved by the caller from tenant storage by this
 * {projectId, fileId} pair only — never a user-supplied URL (#870). */
export interface CopperlineCoverImageRef { projectId: string; fileId: string }

export function isCopperlineCoverImageRef(v: unknown): v is CopperlineCoverImageRef {
  if (!v || typeof v !== "object") return false;
  const r = v as Record<string, unknown>;
  return typeof r.projectId === "string" && r.projectId.length > 0 &&
    typeof r.fileId === "string" && r.fileId.length > 0 &&
    !("url" in r) && !("path" in r);
}

export interface CopperlineCover {
  /** Billy Dec 26: keep the cover, option to leave it out. Default ON. */
  includeCover?: boolean;
  /**
   * Small document-type label above the job name (Billy Dec 30, D7):
   * e.g. "Proposal", "Selections Sign-Off". Covers previously named
   * only the job/company, so PDFs in a customer's downloads folder
   * were indistinguishable. Absent = no label (legacy callers).
   */
  documentType?: string | null;
  jobName: string;
  jobNumber?: string | null;
  companyName: string;
  submittedByLines?: string[];
  logoImage?: Buffer | null;
  /** Cover picture bytes (project photo/blueprint) resolved from storage
   * via coverImageRef. PNG/JPEG only; SVG rejected per PDF v1 rules.
   * Missing/invalid -> house-sketch placeholder panel. Never fetched. */
  coverImage?: Buffer | null;
  coverImageRef?: CopperlineCoverImageRef | null;
  /** Header/line color from Settings; default copper #C98460. */
  accent?: string | null;
}

/** Draw cover as current page; returns false when left out. Caller adds next page. */
export function drawCopperlineCover(doc: any, fonts: CopperlineFonts, cover: CopperlineCover): boolean {
  if (cover.includeCover === false) return false;
  const { left, right } = bounds(doc);
  const width = right - left;
  const cx = left + width / 2;
  let y = doc.page.margins.top + 16;
  const hasLogo = drawValidatedPdfLogo(doc, cover.logoImage, { x: cx - 90, y, width: 180, height: 64 });
  if (!hasLogo) {
    doc.font(fonts.displayBold).fontSize(20).fillColor(COPPERLINE_INK)
      .text(cover.companyName, left, y + 14, { width, align: "center" });
  }
  y += 92;
  // Picture panel: fit (no distortion/crop) inside print-safe box.
  const panelH = 220;
  doc.save();
  doc.roundedRect(left, y, width, panelH, 4).fill("#FAF6F1");
  doc.roundedRect(left, y, width, panelH, 4).stroke(copperlineAccentOrDefault(cover.accent).tint);
  doc.restore();
  const drewPicture = drawValidatedPdfLogo(doc, cover.coverImage, {
    x: left + 12, y: y + 12, width: width - 24, height: panelH - 24,
  });
  if (!drewPicture) drawHouseSketch(doc, left, y, width, panelH, copperlineAccentOrDefault(cover.accent).accent);
  y += panelH + 48;
  const documentType = cover.documentType?.trim();
  if (documentType) {
    // D7: small accent type label, same voice as the print-header
    // subtitle, centered above the job name.
    doc.font(fonts.body).fontSize(11)
      .fillColor(readableAccentTitleColor(cover.accent ?? COPPERLINE_COPPER))
      .text(documentType.toUpperCase(), left, y - 26, { width, align: "center", characterSpacing: 1.4 });
  }
  doc.font(fonts.displayBold).fontSize(19).fillColor(COPPERLINE_INK)
    .text(cover.jobName, left, y, { width, align: "center" });
  y = doc.y + 20;
  doc.font(fonts.body).fontSize(12).text("Submitted By:", left, y, { width, align: "center" });
  y = doc.y + 8;
  doc.font(fonts.bodyBold).fontSize(15).text(cover.companyName, left, y, { width, align: "center" });
  doc.font(fonts.body).fontSize(11.5);
  for (const line of cover.submittedByLines ?? []) {
    doc.text(line, left, doc.y + 2, { width, align: "center" });
  }
  if (cover.jobNumber) {
    doc.font(fonts.body).fontSize(8.5).fillColor(COPPERLINE_MUTED)
      .text(`${cover.jobNumber} - ${cover.jobName}`, left, doc.page.height - doc.page.margins.bottom - 14, { width: width - 40 });
  }
  doc.fillColor(COPPERLINE_INK);
  doc.x = left;
  return true;
}

function drawHouseSketch(doc: any, x: number, y: number, w: number, h: number, accent: string = COPPERLINE_COPPER): void {
  doc.save();
  const base = y + h - 34, wallTop = y + 84, cx = x + w / 2;
  doc.strokeColor("#3a3a3a").lineWidth(1.6);
  doc.rect(x + 52, wallTop, w - 104, base - wallTop).stroke();
  doc.moveTo(x + 52, base - 22).lineTo(x + w - 52, base - 22).stroke();
  doc.lineWidth(1.3).fillColor("#FFFFFF");
  const win = (wx: number, wy: number, ww: number, wh: number) => {
    doc.rect(wx, wy, ww, wh).fillAndStroke();
    doc.moveTo(wx + ww / 2, wy).lineTo(wx + ww / 2, wy + wh).stroke();
  };
  win(x + 84, wallTop + 22, 62, 52); win(x + w - 146, wallTop + 22, 62, 52);
  doc.rect(cx - 17, wallTop + 20, 34, base - 22 - wallTop - 20).fillAndStroke();
  doc.strokeColor(accent).lineWidth(2.4);
  doc.moveTo(x + 40, wallTop).lineTo(x + 110, y + 36).lineTo(x + w - 110, y + 36).lineTo(x + w - 40, wallTop).stroke();
  doc.restore();
}
