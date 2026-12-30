/**
 * Copperline field/scope documents — DARK, pure renderers (Dec 26, 2026).
 *
 * Scope of Work, Work Order, Site Visit Report and Handover, ranked by
 * renovation value: (1) Scope of Work defines what is in/out and prevents
 * disputes on every kitchen/bath/condo-turnover job; (2) Work Order is the
 * crew-facing daily execution sheet (demo/cleanout, drywall, tile, punch);
 * (3) Site Visit Report captures conditions before pricing so estimates
 * rest on evidence; (4) Handover closes the job with punch + sign-off.
 *
 * No live route, no send path, no persistence: callers pass plain data and
 * get PDF bytes. Wiring any of these to a route/customer is a separate,
 * gated step.
 *
 * Style (approved Copperline promotion): print-friendly white page, copper
 * rules, NO large dark/black fills (unlike the legacy invoice header band),
 * so a field copy prints clean on a jobsite printer.
 *
 * Logo (#870): bytes only, resolved by the caller from the tenant's storage
 * reference. This module never fetches a user-supplied URL — the brand type
 * deliberately has no logoUrl field. Missing/invalid bytes fall back to the
 * company name in text (drawValidatedPdfLogo returns false, header stands).
 *
 * Money: field documents carry no amounts. Nothing here invents a price,
 * warranty term, or date — absent values render an explicit empty state.
 * Unverified reference claims carry the D2 label verbatim.
 */
import { loadPDFDocument } from "./pdfkit-loader";
import {
  drawDocumentEstimator,
  resolveDocumentEstimator,
  type DocumentEstimatorInput,
} from "./estimator";
import { drawValidatedPdfLogo } from "./pdf-logo";
import { formatDocumentDate, formatDocumentStatus } from "./format";
import {
  COPPERLINE_INK,
  COPPERLINE_MUTED,
  COPPERLINE_RULE_LIGHT,
  bounds,
  drawMetaGrid,
  drawSectionHeading,
  ensureSpace,
  readableAccentTitleColor,
  registerCopperlineFonts,
  repeatHeaderOnNewPages,
  stampPageNumbers,
  type CopperlineFonts,
} from "./pdf-copperline";

/** D2 label, verbatim. Never paraphrase. */
export const COPPERLINE_FIELD_UNVERIFIED_LABEL =
  "unverified — reference data, confirm before quoting";

/** Burnished copper rule color (brand package copper). Rules only, never a fill. */
export const COPPERLINE_FIELD_COPPER = "#C98460";

export interface CopperlineFieldBrand {
  companyName: string;
  tagline?: string | null;
  phone?: string | null;
  email?: string | null;
  websiteUrl?: string | null;
  /** Accent for title text; guarded for readability on white. */
  accent?: string | null;
}

export interface CopperlineFieldOptions {
  /**
   * D10 estimator hybrid: `estimator` is the per-document override
   * (null suppresses), `frozenEstimator` the value frozen at issue
   * (outranks both), `estimatorDefault` the Settings default.
   * All absent = no Estimator block.
   */
  estimator?: DocumentEstimatorInput;
  frozenEstimator?: DocumentEstimatorInput;
  estimatorDefault?: DocumentEstimatorInput;
  brand: CopperlineFieldBrand;
  /** Logo bytes from the tenant storage reference (#870). Never a URL. */
  logoImage?: Buffer | null;
}

interface FieldDocBase {
  /** Record identity printed under the title, when one exists. */
  id?: string | null;
  status?: string | null;
  projectName: string;
  customerName?: string | null;
  siteAddress?: string | null;
  /** Document date; absent renders "Date unavailable", never today. */
  date?: Date | null;
  notes?: string | null;
}

/**
 * Scope disposition semantics:
 * - "included": work being done; listed under Included Work.
 * - "excluded": explicitly NOT being done; listed ONLY under Exclusions,
 *   never as work.
 * - "removed": remove-entirely. The item must not appear anywhere in the
 *   document — not as work, not as an exclusion, not in a count. Filtering
 *   happens before any rendering so it cannot leak through a section.
 */
export type ScopeDisposition = "included" | "excluded" | "removed";

export interface ScopeOfWorkItem {
  title: string;
  detail?: string | null;
  /** Trade/area grouping, e.g. "Kitchen", "Drywall", "Flooring". */
  area?: string | null;
  disposition: ScopeDisposition;
  /** True when the line rests on unverified reference data (D2 label). */
  unverified?: boolean;
}

export interface ScopeOfWorkInput extends FieldDocBase {
  items: ScopeOfWorkItem[];
  assumptions?: string[];
}

export interface WorkOrderTask {
  title: string;
  detail?: string | null;
  area?: string | null;
  done?: boolean;
}

export interface WorkOrderInput extends FieldDocBase {
  tasks: WorkOrderTask[];
  assignedTo?: string | null;
  scheduledFor?: Date | null;
  materials?: string[];
  safetyNotes?: string[];
}

export interface SiteVisitObservation {
  area: string;
  condition?: string | null;
  note?: string | null;
  /** Photo reference label only (e.g. "Photo 3"); bytes are not embedded. */
  photoRef?: string | null;
  unverified?: boolean;
}

export interface SiteVisitReportInput extends FieldDocBase {
  visitedBy?: string | null;
  observations: SiteVisitObservation[];
  measurements?: Array<{ label: string; value: string }>;
  accessNotes?: string[];
  followUps?: string[];
}

export interface HandoverInput extends FieldDocBase {
  completedItems: string[];
  punchItems?: string[];
  /** Care/warranty notes exactly as supplied; nothing is invented. */
  careNotes?: string[];
  accessReturned?: string[];
}

// ---------------------------------------------------------------------------
// Shared chrome: white header, copper rule, title row, meta grid, footer.
// ---------------------------------------------------------------------------

function drawFieldHeader(
  doc: any,
  brand: CopperlineFieldBrand,
  fonts: CopperlineFonts,
  logoImage?: Buffer | null,
): void {
  const { left, right } = bounds(doc);
  const top = doc.page.margins.top - 10;
  // Logo sits right when valid bytes were supplied; otherwise the company
  // name alone carries identity. No placeholder box, no fetched URL.
  drawValidatedPdfLogo(doc, logoImage, { x: right - 52, y: top, width: 52, height: 40 });
  doc
    .font(fonts.displayBold)
    .fontSize(18)
    .fillColor(COPPERLINE_INK)
    .text(brand.companyName, left, top, { width: right - left - 64 });
  const contact = [brand.tagline, brand.phone, brand.email, brand.websiteUrl]
    .filter(Boolean)
    .join("   •   ");
  if (contact) {
    doc.font(fonts.body).fontSize(8.5).fillColor(COPPERLINE_MUTED).text(contact, left, doc.y + 2, {
      width: right - left - 64,
    });
  }
  const ruleY = Math.max(doc.y + 8, top + 48);
  doc.save();
  doc.strokeColor(COPPERLINE_FIELD_COPPER).lineWidth(2).moveTo(left, ruleY).lineTo(right, ruleY).stroke();
  doc.restore();
  doc.fillColor(COPPERLINE_INK);
  doc.x = left;
  doc.y = ruleY + 14;
}

function drawTitleRow(
  doc: any,
  brand: CopperlineFieldBrand,
  fonts: CopperlineFonts,
  title: string,
  input: FieldDocBase,
): void {
  const { left, right } = bounds(doc);
  const y = doc.y;
  doc
    .font(fonts.displayBold)
    .fontSize(15)
    .fillColor(readableAccentTitleColor(brand.accent ?? COPPERLINE_FIELD_COPPER))
    .text(title, left, y, { width: right - left - 140 });
  if (input.status) {
    doc
      .font(fonts.bodyBold)
      .fontSize(10)
      .fillColor(COPPERLINE_MUTED)
      .text(formatDocumentStatus(input.status), left, y + 2, { align: "right", width: right - left });
  }
  doc.y = Math.max(doc.y, y + 20);
  if (input.id) {
    doc.font(fonts.body).fontSize(8).fillColor(COPPERLINE_MUTED).text(`ID ${input.id}`, left, doc.y);
  }
  doc.fillColor(COPPERLINE_INK);
  doc.x = left;
  doc.moveDown(0.7);
}

function drawBaseMeta(doc: any, fonts: CopperlineFonts, input: FieldDocBase, extra: Array<{ label: string; value: string }> = []): void {
  drawMetaGrid(doc, fonts, [
    { label: "Project", value: input.projectName },
    { label: "Customer", value: input.customerName ?? "Customer not recorded" },
    { label: "Site", value: input.siteAddress ?? "Site address not recorded" },
    { label: "Date", value: formatDocumentDate(input.date) },
    ...extra,
  ]);
}

function drawParagraph(doc: any, fonts: CopperlineFonts, text: string, muted = false): void {
  const { left, right } = bounds(doc);
  ensureSpace(doc, 28);
  doc
    .font(fonts.body)
    .fontSize(10)
    .fillColor(muted ? COPPERLINE_MUTED : COPPERLINE_INK)
    .text(text, left, doc.y, { width: right - left });
  doc.fillColor(COPPERLINE_INK);
  doc.x = left;
  doc.moveDown(0.5);
}

function drawBulletList(doc: any, fonts: CopperlineFonts, items: string[], emptyText: string): void {
  const { left, right } = bounds(doc);
  const clean = items.map((item) => item.trim()).filter(Boolean);
  if (clean.length === 0) {
    drawParagraph(doc, fonts, emptyText, true);
    return;
  }
  for (const item of clean) {
    const height = doc.font(fonts.body).fontSize(10).heightOfString(item, { width: right - left - 16 });
    ensureSpace(doc, height + 8);
    const y = doc.y;
    doc.font(fonts.body).fontSize(10).fillColor(COPPERLINE_FIELD_COPPER).text("•", left, y);
    doc.fillColor(COPPERLINE_INK).text(item, left + 16, y, { width: right - left - 16 });
    doc.x = left;
    doc.moveDown(0.35);
  }
  doc.moveDown(0.3);
}

function drawItemLine(
  doc: any,
  fonts: CopperlineFonts,
  title: string,
  detail?: string | null,
  unverified?: boolean,
): void {
  const { left, right } = bounds(doc);
  const titleHeight = doc.font(fonts.bodyBold).fontSize(10.5).heightOfString(title, { width: right - left });
  const detailHeight = detail
    ? doc.font(fonts.body).fontSize(9.5).heightOfString(detail, { width: right - left })
    : 0;
  ensureSpace(doc, titleHeight + detailHeight + (unverified ? 14 : 0) + 10);
  doc.font(fonts.bodyBold).fontSize(10.5).fillColor(COPPERLINE_INK).text(title, left, doc.y, {
    width: right - left,
  });
  if (detail) {
    doc.font(fonts.body).fontSize(9.5).fillColor(COPPERLINE_MUTED).text(detail, left, doc.y + 1, {
      width: right - left,
    });
  }
  if (unverified) {
    doc
      .font(fonts.body)
      .fontSize(8.5)
      .fillColor(COPPERLINE_MUTED)
      .text(COPPERLINE_FIELD_UNVERIFIED_LABEL, left, doc.y + 1, { width: right - left });
  }
  doc.fillColor(COPPERLINE_INK);
  doc.x = left;
  doc.moveDown(0.3);
  doc.save();
  doc.strokeColor(COPPERLINE_RULE_LIGHT).lineWidth(0.5).moveTo(left, doc.y).lineTo(right, doc.y).stroke();
  doc.restore();
  doc.moveDown(0.45);
}

function drawSignatureBlock(doc: any, fonts: CopperlineFonts, labels: string[], accentColor?: string | null): void {
  const { left, right } = bounds(doc);
  // NO SPLIT: signatures stay together on one page.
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
    doc.font(fonts.body).fontSize(8.5).fillColor(COPPERLINE_MUTED).text(`${label} — signature / date`, x, y + 30, {
      width: colWidth,
    });
    doc.x = left;
    if (index % 2 === 1 || index === labels.length - 1) doc.y = y + 52;
    else doc.y = y;
  });
  doc.fillColor(COPPERLINE_INK);
  doc.x = left;
}

async function renderFieldDoc(
  opts: CopperlineFieldOptions,
  title: string,
  input: FieldDocBase,
  drawBody: (doc: any, fonts: CopperlineFonts) => void,
): Promise<Buffer> {
  const PDFDocument = await loadPDFDocument();
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 48, size: "LETTER", bufferPages: true });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    const fonts = registerCopperlineFonts(doc);
    repeatHeaderOnNewPages(doc, () => drawFieldHeader(doc, opts.brand, fonts, opts.logoImage));
    drawFieldHeader(doc, opts.brand, fonts, opts.logoImage);
    drawTitleRow(doc, opts.brand, fonts, title, input);
    drawBody(doc, fonts);
    if (input.notes) {
      drawSectionHeading(doc, fonts, "Notes", 24, opts.brand.accent);
      drawParagraph(doc, fonts, input.notes);
    }
    drawDocumentEstimator(doc, fonts, resolveDocumentEstimator({
      frozen: opts.frozenEstimator,
      override: opts.estimator,
      settingsDefault: opts.estimatorDefault,
    }), opts.brand.accent);
    stampPageNumbers(doc, fonts);
    doc.end();
  });
}

// ---------------------------------------------------------------------------
// 1. Scope of Work
// ---------------------------------------------------------------------------

export function renderScopeOfWorkPdf(input: ScopeOfWorkInput, opts: CopperlineFieldOptions): Promise<Buffer> {
  // Remove-entirely items are dropped before anything renders: they cannot
  // leak into Included, Exclusions, counts, or grouping headings.
  const visible = input.items.filter((item) => item.disposition !== "removed");
  const included = visible.filter((item) => item.disposition === "included");
  const excluded = visible.filter((item) => item.disposition === "excluded");
  return renderFieldDoc(opts, "Scope of Work", input, (doc, fonts) => {
    drawBaseMeta(doc, fonts, input);
    drawSectionHeading(doc, fonts, "Included Work", 40, opts.brand.accent);
    if (included.length === 0) {
      drawParagraph(doc, fonts, "No included work recorded.", true);
    } else {
      let lastArea: string | null = null;
      for (const item of included) {
        const area = item.area?.trim() || null;
        if (area && area !== lastArea) {
          ensureSpace(doc, 30);
          const { left } = bounds(doc);
          doc
            .font(fonts.displayBold)
            .fontSize(9.5)
            .fillColor(COPPERLINE_MUTED)
            .text(area.toUpperCase(), left, doc.y, { characterSpacing: 1.2 });
          doc.fillColor(COPPERLINE_INK);
          doc.x = left;
          doc.moveDown(0.4);
          lastArea = area;
        }
        drawItemLine(doc, fonts, item.title, item.detail, item.unverified);
      }
    }
    drawSectionHeading(doc, fonts, "Exclusions", 32, opts.brand.accent);
    drawParagraph(
      doc,
      fonts,
      "The following are not part of this scope unless added in writing.",
      true,
    );
    if (excluded.length === 0) {
      drawParagraph(doc, fonts, "No exclusions recorded.", true);
    } else {
      for (const item of excluded) {
        drawItemLine(doc, fonts, item.title, item.detail, item.unverified);
      }
    }
    drawSectionHeading(doc, fonts, "Assumptions", 24, opts.brand.accent);
    drawBulletList(doc, fonts, input.assumptions ?? [], "No assumptions recorded.");
  });
}

// ---------------------------------------------------------------------------
// 2. Work Order
// ---------------------------------------------------------------------------

export function renderWorkOrderPdf(input: WorkOrderInput, opts: CopperlineFieldOptions): Promise<Buffer> {
  return renderFieldDoc(opts, "Work Order", input, (doc, fonts) => {
    drawBaseMeta(doc, fonts, input, [
      { label: "Assigned To", value: input.assignedTo ?? "Not assigned" },
      { label: "Scheduled", value: input.scheduledFor ? formatDocumentDate(input.scheduledFor) : "Not scheduled" },
    ]);
    drawSectionHeading(doc, fonts, "Tasks", 40, opts.brand.accent);
    if (input.tasks.length === 0) {
      drawParagraph(doc, fonts, "No tasks recorded.", true);
    } else {
      for (const task of input.tasks) {
        const mark = task.done ? "[x]" : "[ ]";
        const area = task.area?.trim() ? ` (${task.area.trim()})` : "";
        drawItemLine(doc, fonts, `${mark} ${task.title}${area}`, task.detail);
      }
    }
    drawSectionHeading(doc, fonts, "Materials", 24, opts.brand.accent);
    drawBulletList(doc, fonts, input.materials ?? [], "No materials recorded.");
    drawSectionHeading(doc, fonts, "Safety Notes", 24, opts.brand.accent);
    drawBulletList(doc, fonts, input.safetyNotes ?? [], "No safety notes recorded.");
    drawSignatureBlock(doc, fonts, ["Crew lead", "Customer / site contact"], opts.brand.accent);
  });
}

// ---------------------------------------------------------------------------
// 3. Site Visit Report
// ---------------------------------------------------------------------------

export function renderSiteVisitReportPdf(
  input: SiteVisitReportInput,
  opts: CopperlineFieldOptions,
): Promise<Buffer> {
  return renderFieldDoc(opts, "Site Visit Report", input, (doc, fonts) => {
    drawBaseMeta(doc, fonts, input, [
      { label: "Visited By", value: input.visitedBy ?? "Not recorded" },
    ]);
    drawSectionHeading(doc, fonts, "Observations", 40, opts.brand.accent);
    if (input.observations.length === 0) {
      drawParagraph(doc, fonts, "No observations recorded.", true);
    } else {
      for (const observation of input.observations) {
        const parts = [observation.condition, observation.note, observation.photoRef]
          .map((part) => part?.trim())
          .filter(Boolean);
        drawItemLine(doc, fonts, observation.area, parts.join(" — ") || null, observation.unverified);
      }
    }
    drawSectionHeading(doc, fonts, "Measurements", 24, opts.brand.accent);
    drawBulletList(
      doc,
      fonts,
      (input.measurements ?? []).map((m) => `${m.label}: ${m.value}`),
      "No measurements recorded.",
    );
    drawSectionHeading(doc, fonts, "Access Notes", 24, opts.brand.accent);
    drawBulletList(doc, fonts, input.accessNotes ?? [], "No access notes recorded.");
    drawSectionHeading(doc, fonts, "Follow-ups", 24, opts.brand.accent);
    drawBulletList(doc, fonts, input.followUps ?? [], "No follow-ups recorded.");
  });
}

// ---------------------------------------------------------------------------
// 4. Handover
// ---------------------------------------------------------------------------

export function renderHandoverPdf(input: HandoverInput, opts: CopperlineFieldOptions): Promise<Buffer> {
  return renderFieldDoc(opts, "Project Handover", input, (doc, fonts) => {
    drawBaseMeta(doc, fonts, input);
    drawSectionHeading(doc, fonts, "Completed Work", 40, opts.brand.accent);
    drawBulletList(doc, fonts, input.completedItems, "No completed work recorded.");
    drawSectionHeading(doc, fonts, "Punch Items Remaining", 24, opts.brand.accent);
    drawBulletList(doc, fonts, input.punchItems ?? [], "No punch items remaining recorded.");
    drawSectionHeading(doc, fonts, "Care Notes", 24, opts.brand.accent);
    drawBulletList(doc, fonts, input.careNotes ?? [], "No care notes recorded.");
    drawSectionHeading(doc, fonts, "Access Returned", 24, opts.brand.accent);
    drawBulletList(doc, fonts, input.accessReturned ?? [], "No access items recorded.");
    drawSignatureBlock(doc, fonts, ["Contractor", "Customer"], opts.brand.accent);
  });
}
