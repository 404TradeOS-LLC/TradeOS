/**
 * Copperline remaining customer documents — DARK, pure renderers (Dec 26, 2026).
 *
 * Selections sign-off, Project Schedule and Change Order: the last
 * renderer-only types in the Copperline promotion (field a50a4c52b and
 * money fab1d2840 cover the rest; Credit Note stays NOT built behind its
 * accounting/money gate). No live route, no send path, no persistence, no
 * approval workflow: callers pass plain data and get PDF bytes. Wiring any
 * of these to a route, portal approval, or a customer is a separate gated
 * step.
 *
 * Style (Billy Dec 26): print-friendly white page, header/line color from
 * Settings (default copper #C98460, accent bar + derived tint, never a
 * large dark fill), cover kept with a leave-out option where a cover is
 * apt (Selections/Schedule default ON like the proposal; Change Order
 * default OFF, opt-in), cover picture = project blueprint/photo bytes
 * resolved by the caller from storage via {projectId, fileId} only.
 *
 * Logo (#870): bytes only, resolved by the caller from the tenant storage
 * reference. This module never fetches a user-supplied URL — no option
 * type here has a URL field. Missing/invalid bytes (incl. SVG, rejected
 * for PDF v1) fall back to the company name / house sketch.
 *
 * Money: proposal-family presentation — totals and allowances are rounded
 * whole dollars (Billy Dec 21); per-unit detail stays cent-exact. Invoice
 * surfaces stay cent-exact elsewhere; nothing here is an invoice. Absent
 * amounts render "Amount unavailable", never an invented $0.
 *
 * D2: a line resting on unverified/stale reference data carries the
 * verbatim label beside it (label, never block).
 *
 * Remove-entirely: any item/milestone/line with disposition "removed" is
 * filtered before rendering — it appears nowhere, not in a section, not
 * in a count, not in a total.
 *
 * Terms / estimator: gated configurable placeholders. Nothing is
 * hardcoded (in particular no source-estimate/Riverside wording): terms
 * render only when configured text is supplied, or when a caller
 * explicitly enables the labelled placeholder (synthetic/demo use). The
 * estimator block follows the D10 hybrid (Billy Dec 30): frozen at
 * issue > per-document override > Settings default, name + mobile +
 * email under the "Estimator" label; absent everywhere renders nothing
 * unless the labelled placeholder is explicitly enabled.
 */
import { loadPDFDocument } from "./pdfkit-loader";
import {
  documentEstimatorLines,
  resolveDocumentEstimator,
  type DocumentEstimator,
  type DocumentEstimatorInput,
} from "./estimator";
import {
  formatDocumentCurrency,
  formatDocumentDate,
  formatDocumentNumber,
  formatDocumentStatus,
  formatDocumentWholeDollars,
} from "./format";
import {
  COPPERLINE_INK,
  COPPERLINE_MARGIN,
  COPPERLINE_MUTED,
  COPPERLINE_RULE_LIGHT,
  COPPERLINE_UNVERIFIED_LABEL,
  bounds,
  copperlineAccentOrDefault,
  copperlineD2Label,
  drawCopperlineCover,
  drawCopperlinePrintHeader,
  drawFinancialSummary,
  drawMetaGrid,
  drawSectionHeading,
  ensureSpace,
  isCopperlineCoverImageRef,
  registerCopperlineFonts,
  repeatHeaderOnNewPages,
  stampPageNumbers,
  type CopperlineAccent,
  type CopperlineCoverImageRef,
  type CopperlineFonts,
} from "./pdf-copperline";

export interface CopperlineRemainingBrand {
  companyName: string;
  /** Contact lines under the company name (address / phone / email). */
  contactLines?: string[];
  /** Header/line color from Settings; default copper #C98460. */
  accent?: string | null;
}

/** Gated terms: configured text wins; placeholder only when enabled. */
export interface CopperlineTermsConfig {
  /** Configured terms text (Settings/per-document). Empty = not configured. */
  text?: string | null;
  /** Explicitly render the labelled placeholder (synthetic/demo only). */
  showPlaceholder?: boolean;
}

/** @deprecated Use DocumentEstimator (name + mobile + email); `phone`
 * remains accepted as the mobile alias for existing callers. */
export type CopperlineEstimator = DocumentEstimator;

export interface CopperlineRemainingOptions {
  brand: CopperlineRemainingBrand;
  /** Logo bytes from the tenant storage reference (#870). Never a URL. */
  logoImage?: Buffer | null;
  /** Cover page; default per document (see header comment). */
  includeCover?: boolean;
  /** Cover picture bytes resolved from storage via coverImageRef. */
  coverImage?: Buffer | null;
  coverImageRef?: CopperlineCoverImageRef | null;
  terms?: CopperlineTermsConfig | null;
  /**
   * D10 estimator hybrid: per-document override (null suppresses the
   * Settings default), frozen-at-issue value (outranks both), and the
   * Settings default. Absent everywhere = omitted unless the labelled
   * placeholder is explicitly enabled (synthetic/demo only).
   */
  estimator?: DocumentEstimatorInput;
  frozenEstimator?: DocumentEstimatorInput;
  estimatorDefault?: DocumentEstimatorInput;
  showEstimatorPlaceholder?: boolean;
}

export const COPPERLINE_TERMS_PLACEHOLDER =
  "Placeholder — terms are not configured yet. Configure payment, warranty and change terms in Settings before sending this document.";
export const COPPERLINE_ESTIMATOR_PLACEHOLDER =
  "Placeholder — estimator is not configured yet. Choose the estimator source in Settings before sending this document.";

/** Terms to render, or null. Configured text only, else gated placeholder. */
export function resolveCopperlineTerms(
  terms: CopperlineTermsConfig | null | undefined,
): string | null {
  const text = terms?.text?.trim();
  if (text) return text;
  return terms?.showPlaceholder ? COPPERLINE_TERMS_PLACEHOLDER : null;
}

/** Estimator lines to render, or null. Hybrid resolution
 * (frozen > override > Settings default); an explicit null layer
 * suppresses even the placeholder. Else the gated placeholder. */
export function resolveCopperlineEstimatorLines(
  opts: Pick<
    CopperlineRemainingOptions,
    "estimator" | "frozenEstimator" | "estimatorDefault" | "showEstimatorPlaceholder"
  >,
): string[] | null {
  const lines = documentEstimatorLines(resolveDocumentEstimator({
    frozen: opts.frozenEstimator,
    override: opts.estimator,
    settingsDefault: opts.estimatorDefault,
  }));
  if (lines) return lines;
  const suppressed = opts.frozenEstimator === null || opts.estimator === null;
  return !suppressed && opts.showEstimatorPlaceholder
    ? [COPPERLINE_ESTIMATOR_PLACEHOLDER]
    : null;
}

type Disposition = "included" | "removed";

interface RemainingDocBase {
  id?: string | null;
  status?: string | null;
  projectName: string;
  customerName?: string | null;
  siteAddress?: string | null;
  date?: Date | null;
  notes?: string | null;
}

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------

export interface SelectionSignOffItem {
  label: string;
  detail?: string | null;
  /** Chosen option, when the customer has picked one. */
  chosenOption?: string | null;
  status?: "action_required" | "confirmed" | string | null;
  dueDate?: Date | null;
  /** Allowance carried for this selection (whole-dollar presentation). */
  allowanceAmount?: number | null;
  disposition?: Disposition;
  unverified?: boolean;
  claimLabel?: string | null;
}

export interface SelectionsSignOffInput extends RemainingDocBase {
  items: SelectionSignOffItem[];
  /** Standalone allowances not tied to a selection row. */
  allowances?: Array<{
    description: string;
    amount?: number | null;
    disposition?: Disposition;
    unverified?: boolean;
    claimLabel?: string | null;
  }>;
}

export interface ProjectScheduleMilestone {
  title: string;
  detail?: string | null;
  trade?: string | null;
  startDate?: Date | null;
  endDate?: Date | null;
  /** Free-text window when no firm dates exist, e.g. "Week of …". */
  windowLabel?: string | null;
  status?: string | null;
  /** What the customer must do/decide before this milestone, if anything. */
  customerAction?: string | null;
  disposition?: Disposition;
  unverified?: boolean;
  claimLabel?: string | null;
}

export interface ProjectScheduleInput extends RemainingDocBase {
  milestones: ProjectScheduleMilestone[];
  /** Sequence/weather caveats exactly as supplied; nothing invented. */
  caveats?: string[];
}

export interface ChangeOrderLine {
  description: string;
  quantity?: number | null;
  unitOfMeasure?: string | null;
  /** Per-unit detail stays cent-exact; the CO total is whole dollars. */
  unitCost?: number | null;
  lineCost?: number | null;
  disposition?: Disposition;
  unverified?: boolean;
  claimLabel?: string | null;
}

export interface ChangeOrderInput extends RemainingDocBase {
  coNumber?: number | string | null;
  description: string;
  reason?: string | null;
  lines: ChangeOrderLine[];
  scheduleImpactDays?: number | null;
  /** Original contract amount; revised total renders only when supplied. */
  originalContractAmount?: number | null;
}

// ---------------------------------------------------------------------------
// Shared chrome
// ---------------------------------------------------------------------------

function accentOf(opts: CopperlineRemainingOptions): CopperlineAccent {
  return copperlineAccentOrDefault(opts.brand.accent);
}

function drawHeader(
  doc: any,
  fonts: CopperlineFonts,
  opts: CopperlineRemainingOptions,
  subtitle: string,
): void {
  drawCopperlinePrintHeader(doc, fonts, {
    companyName: opts.brand.companyName,
    subtitle,
    contact: (opts.brand.contactLines ?? []).filter(Boolean).join("   •   ") || null,
    accent: accentOf(opts).accent,
    logoImage: opts.logoImage,
  });
}

function drawTitleRow(
  doc: any,
  fonts: CopperlineFonts,
  title: string,
  input: RemainingDocBase,
): void {
  const { left, right } = bounds(doc);
  const y = doc.y;
  doc.font(fonts.displayBold).fontSize(16).fillColor(COPPERLINE_INK)
    .text(title, left, y, { width: right - left - 140 });
  if (input.status) {
    doc.font(fonts.bodyBold).fontSize(10).fillColor(COPPERLINE_MUTED)
      .text(formatDocumentStatus(input.status), left, y + 3, { align: "right", width: right - left });
  }
  doc.y = Math.max(doc.y, y + 22);
  doc.fillColor(COPPERLINE_INK);
  doc.x = left;
  doc.moveDown(0.6);
}

function drawParagraph(doc: any, fonts: CopperlineFonts, text: string, muted = false): void {
  const { left, right } = bounds(doc);
  // Measured keep: reserve the paragraph's real height (+ moveDown),
  // not a fixed 28pt — the fixed reserve stranded the Selections
  // estimator email on its own page (D5, Dec 29 doc 06 p3) even when
  // the line itself fit. Long paragraphs still flow across pages via
  // PDFKit's own line wrapping when taller than a page.
  const height = doc.font(fonts.body).fontSize(10).heightOfString(text, { width: right - left });
  ensureSpace(doc, Math.min(height + 6, 28));
  doc.font(fonts.body).fontSize(10)
    .fillColor(muted ? COPPERLINE_MUTED : COPPERLINE_INK)
    .text(text, left, doc.y, { width: right - left });
  doc.fillColor(COPPERLINE_INK);
  doc.x = left;
  doc.moveDown(0.5);
}

function drawBulletList(doc: any, fonts: CopperlineFonts, items: string[], emptyText: string): void {
  const { left, right } = bounds(doc);
  const clean = items.map((item) => item.trim()).filter(Boolean);
  if (clean.length === 0) return drawParagraph(doc, fonts, emptyText, true);
  for (const item of clean) {
    const height = doc.font(fonts.body).fontSize(10).heightOfString(item, { width: right - left - 16 });
    ensureSpace(doc, height + 8);
    const y = doc.y;
    doc.font(fonts.body).fontSize(10).fillColor(COPPERLINE_MUTED).text("•", left, y);
    doc.fillColor(COPPERLINE_INK).text(item, left + 16, y, { width: right - left - 16 });
    doc.x = left;
    doc.moveDown(0.35);
  }
  doc.moveDown(0.3);
}

/** Accent table header bar (old-estimate style): accent fill, contrast text. */
function drawTableBar(
  doc: any,
  fonts: CopperlineFonts,
  accent: CopperlineAccent,
  columns: Array<{ label: string; x: number; width: number; align?: "left" | "right" }>,
): void {
  const { left, right } = bounds(doc);
  ensureSpace(doc, 30);
  const y = doc.y;
  doc.save();
  doc.rect(left, y, right - left, 20).fill(accent.accent);
  doc.restore();
  for (const col of columns) {
    doc.font(fonts.bodyBold).fontSize(8.5).fillColor(accent.textOnAccent)
      .text(col.label, col.x, y + 5.5, { width: col.width, align: col.align ?? "left" });
  }
  doc.fillColor(COPPERLINE_INK);
  doc.x = left;
  doc.y = y + 26;
}

/** Light-tint section bar with a right-aligned value (section subtotal). */
function drawTintBar(
  doc: any,
  fonts: CopperlineFonts,
  accent: CopperlineAccent,
  label: string,
  rightValue?: string | null,
): void {
  const { left, right } = bounds(doc);
  ensureSpace(doc, 28);
  const y = doc.y;
  doc.save();
  doc.rect(left, y, right - left, 19).fill(accent.tint);
  doc.restore();
  doc.font(fonts.bodyBold).fontSize(9.5).fillColor(COPPERLINE_INK)
    .text(label, left + 8, y + 4.5, { width: right - left - 130 });
  if (rightValue) {
    doc.text(rightValue, left, y + 4.5, { width: right - left - 8, align: "right" });
  }
  doc.x = left;
  doc.y = y + 25;
}

function drawD2(doc: any, fonts: CopperlineFonts, item: { unverified?: boolean; claimLabel?: string | null }): void {
  const label = item.unverified ? COPPERLINE_UNVERIFIED_LABEL : copperlineD2Label(item.claimLabel);
  if (!label) return;
  const { left, right } = bounds(doc);
  ensureSpace(doc, 16);
  doc.font(fonts.body).fontSize(8.5).fillColor(COPPERLINE_MUTED)
    .text(label, left, doc.y, { width: right - left });
  doc.fillColor(COPPERLINE_INK);
  doc.x = left;
  doc.moveDown(0.3);
}

function drawRowRule(doc: any): void {
  const { left, right } = bounds(doc);
  doc.save();
  doc.strokeColor(COPPERLINE_RULE_LIGHT).lineWidth(0.5).moveTo(left, doc.y).lineTo(right, doc.y).stroke();
  doc.restore();
  doc.moveDown(0.45);
}

function drawSignatureBlock(doc: any, fonts: CopperlineFonts, labels: string[], accentColor?: string | null): void {
  const { left, right } = bounds(doc);
  ensureSpace(doc, 44 + labels.length * 52);
  drawSectionHeading(doc, fonts, "Sign-off", 40, accentColor);
  const colWidth = (right - left - 24) / 2;
  labels.forEach((label, index) => {
    const x = left + (index % 2) * (colWidth + 24);
    if (index % 2 === 0 && index > 0) doc.y += 52;
    const y = doc.y;
    doc.save();
    doc.strokeColor(COPPERLINE_MUTED).lineWidth(0.5).moveTo(x, y + 26).lineTo(x + colWidth, y + 26).stroke();
    doc.restore();
    doc.font(fonts.body).fontSize(8.5).fillColor(COPPERLINE_MUTED)
      .text(`${label} — signature / date`, x, y + 30, { width: colWidth });
    doc.x = left;
    doc.y = index % 2 === 1 || index === labels.length - 1 ? y + 52 : y;
  });
  doc.fillColor(COPPERLINE_INK);
  doc.x = left;
}

function drawEstimatorAndTerms(
  doc: any,
  fonts: CopperlineFonts,
  opts: CopperlineRemainingOptions,
): void {
  const estimatorLines = resolveCopperlineEstimatorLines(opts);
  if (estimatorLines) {
    // D5 keep-together (Billy Dec 30): reserve the whole estimator
    // block — heading plus every line — before drawing any of it, so
    // the block never splits across a page break and strands the
    // email alone under the next page's header (Dec 29 doc 06 p3).
    const { left, right } = bounds(doc);
    // Reserve the block's measured height exactly (heading title +
    // its 0.35/0.55 moveDowns; each line + its 0.5 moveDown). A padded
    // reserve pushed the whole block to a sparse page 3 on the doc 06
    // fixture even though the drawn block fit page 2.
    doc.font(fonts.displayBold).fontSize(12);
    const headingHeight =
      doc.heightOfString("Estimator") + 0.9 * doc.currentLineHeight();
    doc.font(fonts.body).fontSize(10);
    const lineGap = 0.5 * doc.currentLineHeight();
    const linesHeight = estimatorLines.reduce(
      (sum, line) => sum + doc.heightOfString(line, { width: right - left }) + lineGap,
      0,
    );
    ensureSpace(doc, headingHeight + linesHeight);
    drawSectionHeading(doc, fonts, "Estimator", 24, opts.brand.accent);
    for (const line of estimatorLines) drawParagraph(doc, fonts, line);
  }
  const terms = resolveCopperlineTerms(opts.terms);
  if (terms) {
    drawSectionHeading(doc, fonts, "Terms", 24, opts.brand.accent);
    drawParagraph(doc, fonts, terms);
  }
}

async function renderRemainingDoc(
  opts: CopperlineRemainingOptions,
  title: string,
  subtitle: string,
  documentType: string,
  input: RemainingDocBase,
  coverDefault: boolean,
  drawBody: (doc: any, fonts: CopperlineFonts, accent: CopperlineAccent) => void,
): Promise<Buffer> {
  const PDFDocument = await loadPDFDocument();
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: COPPERLINE_MARGIN, size: "LETTER", bufferPages: true });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    const fonts = registerCopperlineFonts(doc);
    const accent = accentOf(opts);
    // Header repeats on content pages only: register after the cover so a
    // cover page never carries the print header.
    const drewCover = drawCopperlineCover(doc, fonts, {
      includeCover: opts.includeCover ?? coverDefault,
      documentType,
      jobName: input.projectName,
      jobNumber: input.id ?? null,
      companyName: opts.brand.companyName,
      submittedByLines: opts.brand.contactLines ?? [],
      logoImage: opts.logoImage,
      // Picture bytes only ever accompany a {projectId, fileId} ref; a
      // ref of any other shape (URL/path) drops the picture entirely.
      coverImage: isCopperlineCoverImageRef(opts.coverImageRef) ? opts.coverImage : null,
      coverImageRef: isCopperlineCoverImageRef(opts.coverImageRef) ? opts.coverImageRef : null,
      accent: accent.accent,
    });
    if (drewCover) doc.addPage();
    repeatHeaderOnNewPages(doc, () => drawHeader(doc, fonts, opts, subtitle));
    drawHeader(doc, fonts, opts, subtitle);
    drawTitleRow(doc, fonts, title, input);
    drawMetaGrid(doc, fonts, [
      { label: "Project", value: input.projectName },
      { label: "Customer", value: input.customerName ?? "Customer not recorded" },
      { label: "Site", value: input.siteAddress ?? "Site address not recorded" },
      { label: "Date", value: formatDocumentDate(input.date) },
    ]);
    drawBody(doc, fonts, accent);
    if (input.notes) {
      drawSectionHeading(doc, fonts, "Notes", 24, opts.brand.accent);
      drawParagraph(doc, fonts, input.notes);
    }
    drawEstimatorAndTerms(doc, fonts, opts);
    stampPageNumbers(doc, fonts);
    doc.end();
  });
}

const visible = <T extends { disposition?: Disposition }>(items: T[]): T[] =>
  items.filter((item) => item.disposition !== "removed");

// ---------------------------------------------------------------------------
// 1. Selections sign-off
// ---------------------------------------------------------------------------

export function renderSelectionsSignOffPdf(
  input: SelectionsSignOffInput,
  opts: CopperlineRemainingOptions,
): Promise<Buffer> {
  const items = visible(input.items);
  const allowances = visible(input.allowances ?? []);
  const allowanceTotal =
    items.reduce((sum, i) => sum + (i.allowanceAmount ?? 0), 0) +
    allowances.reduce((sum, a) => sum + (a.amount ?? 0), 0);
  const hasAllowance = items.some((i) => i.allowanceAmount != null) || allowances.length > 0;
  return renderRemainingDoc(opts, "Selections Sign-off", "SELECTIONS", "Selections Sign-Off", input, true, (doc, fonts, accent) => {
    const { left, right } = bounds(doc);
    drawParagraph(
      doc, fonts,
      "Selections below are confirmed by signature. Items marked action required still need a customer choice by the date shown.",
      true,
    );
    drawTableBar(doc, fonts, accent, [
      { label: "Selection", x: left + 8, width: 250 },
      { label: "Status", x: left + 270, width: 110 },
      { label: "Allowance", x: right - 108, width: 100, align: "right" },
    ]);
    if (items.length === 0) drawParagraph(doc, fonts, "No selections recorded.", true);
    for (const item of items) {
      const detail = [item.detail, item.chosenOption ? `Chosen: ${item.chosenOption}` : null,
        item.dueDate ? `Decide by ${formatDocumentDate(item.dueDate)}` : null]
        .map((p) => p?.trim()).filter(Boolean).join(" — ");
      ensureSpace(doc, 44);
      const y = doc.y;
      doc.font(fonts.bodyBold).fontSize(10.5).fillColor(COPPERLINE_INK)
        .text(item.label, left, y, { width: 262 });
      let rowBottom = doc.y;
      doc.font(fonts.body).fontSize(9.5).fillColor(COPPERLINE_MUTED)
        .text(formatDocumentStatus(item.status ?? "action_required"), left + 270, y, { width: 110 });
      rowBottom = Math.max(rowBottom, doc.y);
      doc.font(fonts.bodyBold).fontSize(10.5).fillColor(COPPERLINE_INK)
        .text(item.allowanceAmount == null ? "—" : formatDocumentWholeDollars(item.allowanceAmount),
          right - 108, y, { width: 100, align: "right" });
      doc.y = Math.max(rowBottom, doc.y, y + 16);
      if (detail) {
        doc.font(fonts.body).fontSize(9.5).fillColor(COPPERLINE_MUTED)
          .text(detail, left, doc.y + 1, { width: right - left });
        doc.moveDown(0.3);
      }
      doc.x = left;
      drawD2(doc, fonts, item);
      drawRowRule(doc);
    }
    if (allowances.length > 0) {
      drawTintBar(doc, fonts, accent, "Allowances");
      for (const allowance of allowances) {
        ensureSpace(doc, 30);
        const y = doc.y;
        doc.font(fonts.body).fontSize(10).fillColor(COPPERLINE_INK)
          .text(allowance.description, left, y, { width: right - left - 120 });
        const rowBottom = doc.y;
        doc.font(fonts.bodyBold).text(
          allowance.amount == null ? "Amount unavailable" : formatDocumentWholeDollars(allowance.amount),
          right - 108, y, { width: 100, align: "right" });
        doc.y = Math.max(rowBottom, doc.y, y + 16);
        doc.x = left;
        drawD2(doc, fonts, allowance);
        drawRowRule(doc);
      }
    }
    if (hasAllowance) {
      drawFinancialSummary(doc, fonts, [
        { label: "TOTAL ALLOWANCE", amount: formatDocumentWholeDollars(allowanceTotal), emphasized: true },
      ]);
      drawParagraph(doc, fonts,
        "Allowances are carried amounts for the selections above; differences are settled by change order.", true);
    }
    drawSignatureBlock(doc, fonts, ["Customer", "Contractor"], accent.accent);
  });
}

// ---------------------------------------------------------------------------
// 2. Project Schedule (customer)
// ---------------------------------------------------------------------------

export function renderProjectSchedulePdf(
  input: ProjectScheduleInput,
  opts: CopperlineRemainingOptions,
): Promise<Buffer> {
  const milestones = visible(input.milestones);
  return renderRemainingDoc(opts, "Project Schedule", "PROJECT SCHEDULE", "Project Schedule", input, true, (doc, fonts, accent) => {
    const { left, right } = bounds(doc);
    drawParagraph(doc, fonts,
      "Planned sequence for this project. Dates marked to be confirmed are not yet scheduled.", true);
    drawTableBar(doc, fonts, accent, [
      { label: "Milestone", x: left + 8, width: 240 },
      { label: "When", x: left + 260, width: 140 },
      { label: "Status", x: right - 108, width: 100, align: "right" },
    ]);
    if (milestones.length === 0) drawParagraph(doc, fonts, "No milestones recorded.", true);
    milestones.forEach((milestone, index) => {
      const when = milestone.windowLabel?.trim()
        || (milestone.startDate
          ? milestone.endDate && milestone.endDate.getTime() !== milestone.startDate.getTime()
            ? `${formatDocumentDate(milestone.startDate)} – ${formatDocumentDate(milestone.endDate)}`
            : formatDocumentDate(milestone.startDate)
          : "Date to be confirmed");
      const detail = [milestone.trade, milestone.detail,
        milestone.customerAction ? `Customer: ${milestone.customerAction}` : null]
        .map((p) => p?.trim()).filter(Boolean).join(" — ");
      ensureSpace(doc, 44);
      const y = doc.y;
      doc.font(fonts.bodyBold).fontSize(10.5).fillColor(COPPERLINE_INK)
        .text(`${index + 1}. ${milestone.title}`, left, y, { width: 252 });
      let rowBottom = doc.y;
      doc.font(fonts.body).fontSize(9.5).fillColor(COPPERLINE_MUTED)
        .text(when, left + 260, y, { width: 140 });
      rowBottom = Math.max(rowBottom, doc.y);
      doc.font(fonts.body).fontSize(9.5)
        .text(milestone.status ? formatDocumentStatus(milestone.status) : "Planned",
          right - 108, y, { width: 100, align: "right" });
      doc.y = Math.max(rowBottom, doc.y, y + 16);
      if (detail) {
        doc.font(fonts.body).fontSize(9.5).fillColor(COPPERLINE_MUTED)
          .text(detail, left, doc.y + 1, { width: right - left });
        doc.moveDown(0.3);
      }
      doc.x = left;
      drawD2(doc, fonts, milestone);
      drawRowRule(doc);
    });
    drawSectionHeading(doc, fonts, "Schedule Notes", 24, accent.accent);
    drawBulletList(doc, fonts, input.caveats ?? [], "No schedule notes recorded.");
    drawSignatureBlock(doc, fonts, ["Customer acknowledgement", "Contractor"], accent.accent);
  });
}

// ---------------------------------------------------------------------------
// 3. Change Order
// ---------------------------------------------------------------------------

export function renderChangeOrderPdf(
  input: ChangeOrderInput,
  opts: CopperlineRemainingOptions,
): Promise<Buffer> {
  const lines = visible(input.lines);
  const lineTotal = (line: ChangeOrderLine): number | null =>
    line.lineCost ?? (line.quantity != null && line.unitCost != null ? line.quantity * line.unitCost : null);
  const total = lines.reduce((sum, line) => sum + (lineTotal(line) ?? 0), 0);
  const hasTotal = lines.length > 0 && lines.every((line) => lineTotal(line) != null);
  const title = input.coNumber != null ? `Change Order #${input.coNumber}` : "Change Order";
  return renderRemainingDoc(opts, title, "CHANGE ORDER", "Change Order", input, false, (doc, fonts, accent) => {
    const { left, right } = bounds(doc);
    drawSectionHeading(doc, fonts, "Change", 24, accent.accent);
    drawParagraph(doc, fonts, input.description);
    if (input.reason) drawParagraph(doc, fonts, `Reason: ${input.reason}`, true);
    drawTableBar(doc, fonts, accent, [
      { label: "Item", x: left + 8, width: 230 },
      { label: "Quantity", x: left + 250, width: 80 },
      { label: "Unit Price", x: left + 340, width: 80 },
      { label: "Amount", x: right - 88, width: 80, align: "right" },
    ]);
    if (lines.length === 0) drawParagraph(doc, fonts, "No priced lines recorded.", true);
    for (const line of lines) {
      ensureSpace(doc, 40);
      const y = doc.y;
      doc.font(fonts.bodyBold).fontSize(10.5).fillColor(COPPERLINE_INK)
        .text(line.description, left, y, { width: 242 });
      let rowBottom = doc.y;
      doc.font(fonts.body).fontSize(10)
        .text(line.quantity == null ? "—"
          : `${formatDocumentNumber(line.quantity)}${line.unitOfMeasure ? ` ${line.unitOfMeasure}` : ""}`,
          left + 250, y, { width: 80 });
      rowBottom = Math.max(rowBottom, doc.y);
      doc.text(line.unitCost == null ? "—" : formatDocumentCurrency(line.unitCost),
        left + 340, y, { width: 80 });
      rowBottom = Math.max(rowBottom, doc.y);
      const amount = lineTotal(line);
      doc.font(fonts.bodyBold)
        .text(amount == null ? "Amount unavailable" : formatDocumentWholeDollars(amount),
          right - 88, y, { width: 80, align: "right" });
      doc.y = Math.max(rowBottom, doc.y, y + 16);
      doc.x = left;
      drawD2(doc, fonts, line);
      drawRowRule(doc);
    }
    const summary: Array<{ label: string; amount: string; emphasized?: boolean }> = [
      { label: "CHANGE ORDER TOTAL", amount: hasTotal ? formatDocumentWholeDollars(total) : "Amount unavailable", emphasized: true },
    ];
    if (input.originalContractAmount != null) {
      summary.unshift(
        { label: "ORIGINAL CONTRACT", amount: formatDocumentWholeDollars(input.originalContractAmount) },
      );
      if (hasTotal) {
        summary.push({
          label: "REVISED CONTRACT TOTAL",
          amount: formatDocumentWholeDollars(input.originalContractAmount + total),
          emphasized: true,
        });
      }
    }
    drawFinancialSummary(doc, fonts, summary);
    drawSectionHeading(doc, fonts, "Schedule Impact", 24, accent.accent);
    drawParagraph(doc, fonts,
      input.scheduleImpactDays == null
        ? "Schedule impact not recorded."
        : input.scheduleImpactDays === 0
          ? "No change to the project schedule."
          : `Adds ${input.scheduleImpactDays} day${Math.abs(input.scheduleImpactDays) === 1 ? "" : "s"} to the project schedule.`);
    drawParagraph(doc, fonts,
      "Work in this change order proceeds after customer signature. Amounts above are whole dollars; any resulting invoice is cent-exact.", true);
    drawSignatureBlock(doc, fonts, ["Customer approval", "Contractor"], accent.accent);
  });
}
