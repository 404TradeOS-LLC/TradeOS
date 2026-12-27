/**
 * Copperline money documents — DARK, pure renderers (Dec 26, 2026).
 *
 * Payment Receipt and Account Statement, built under Billy's Dec 26
 * git/npm approval for this lane (local-only, unpushed). No live route,
 * no send path, no persistence, no ledger writes: callers pass plain
 * recorded data and get PDF bytes. These documents RECORD money that
 * already moved; they never move, allocate, or adjust it. Wiring either
 * to a route/customer is a separate, gated step.
 *
 * Credit Note is deliberately NOT built here. A credit note is an
 * accounting instrument (credit model, invoice-application rules, tax
 * and balance treatment) and needs Billy's accounting/money word first —
 * see docs/copperline-credit-note-spec-dec26.md. This tap approved the
 * git/npm lane only.
 *
 * Style (approved Copperline promotion, matching the field lane
 * a50a4c52b): print-friendly white page, copper #C98460 rules, NO large
 * dark/black fills or header band, so a copy prints clean on a jobsite
 * printer.
 *
 * Logo (#870): bytes only, resolved by the caller from the tenant's
 * storage reference. This module never fetches a user-supplied URL —
 * the brand type deliberately has no logoUrl field. Missing/invalid
 * bytes fall back to the company name in text (drawValidatedPdfLogo
 * returns false, header stands).
 *
 * Money: cent-exact everywhere (invoice-family rule, Billy Dec 21).
 * Amounts are parsed to integer cents; statement totals are exact sums
 * of the supplied rows. Nothing here invents an amount, date, method,
 * or balance — absent values render an explicit unavailable state or
 * are omitted, never $0.00 and never today. Unverified reference
 * claims carry the D2 label verbatim.
 *
 * Scope items, when supplied, follow field-lane disposition semantics:
 * "removed" is remove-entirely — filtered before any rendering so it
 * cannot leak into a section, count, or total.
 */
import { loadPDFDocument } from "./pdfkit-loader";
import { drawValidatedPdfLogo } from "./pdf-logo";
import { formatDocumentDate, formatDocumentStatus } from "./format";
import {
  COPPERLINE_INK,
  COPPERLINE_MUTED,
  COPPERLINE_RULE_LIGHT,
  bounds,
  drawFinancialSummary,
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
export const COPPERLINE_MONEY_UNVERIFIED_LABEL =
  "unverified — reference data, confirm before quoting";

/** Burnished copper rule color (brand package copper). Rules only, never a fill. */
export const COPPERLINE_MONEY_COPPER = "#C98460";

export interface CopperlineMoneyBrand {
  companyName: string;
  tagline?: string | null;
  phone?: string | null;
  email?: string | null;
  websiteUrl?: string | null;
  /** Accent for title text; guarded for readability on white. */
  accent?: string | null;
}

export interface CopperlineMoneyOptions {
  brand: CopperlineMoneyBrand;
  /** Logo bytes from the tenant storage reference (#870). Never a URL. */
  logoImage?: Buffer | null;
}

/**
 * Scope disposition semantics (field lane):
 * - "included": work covered; listed under Work Covered.
 * - "excluded": explicitly NOT covered; listed ONLY under Exclusions.
 * - "removed": remove-entirely. Must not appear anywhere in the
 *   document — not as work, not as an exclusion, not in a count.
 */
export type MoneyScopeDisposition = "included" | "excluded" | "removed";

export interface MoneyScopeItem {
  title: string;
  detail?: string | null;
  disposition: MoneyScopeDisposition;
  /** True when the line rests on unverified reference data (D2 label). */
  unverified?: boolean;
}

interface MoneyDocBase {
  /** Human document number (receipt/statement no.), when one exists. */
  documentNumber?: string | null;
  status?: string | null;
  projectName?: string | null;
  customerName?: string | null;
  siteAddress?: string | null;
  /** Document date; absent renders "Date unavailable", never today. */
  date?: Date | null;
  notes?: string | null;
  scopeItems?: MoneyScopeItem[];
}

export interface PaymentReceiptInput extends MoneyDocBase {
  /** Amount received, exactly as recorded. Absent = unavailable, never $0. */
  amountReceived?: number | string | null;
  /** Payment method as recorded (cash, check, card…); never assumed. */
  method?: string | null;
  /** Check/reference number as recorded, when one exists. */
  reference?: string | null;
  /** Date the payment was received; absent renders unavailable. */
  paymentDate?: Date | null;
  /** Invoice this payment was recorded against, by human number. */
  invoiceNumber?: string | null;
  /** Invoice total as recorded; omitted from the summary when absent. */
  invoiceTotal?: number | string | null;
  /**
   * Balance remaining AFTER this payment, as recorded by the caller's
   * ledger. The renderer never computes it (allocation is accounting,
   * not presentation); omitted when absent.
   */
  balanceRemaining?: number | string | null;
  /** True when any figure rests on unverified reference data (D2). */
  unverified?: boolean;
}

export type StatementEntryKind = "invoice" | "payment";

export interface AccountStatementEntry {
  kind: StatementEntryKind;
  /** Entry date; absent renders "Date unavailable", never today. */
  date?: Date | null;
  /** Human reference, e.g. invoice number or payment reference. */
  reference?: string | null;
  description: string;
  /** Positive amount as recorded; payments render in parentheses. */
  amount?: number | string | null;
  /** Remove-entirely: filtered before rendering and before totals. */
  disposition?: MoneyScopeDisposition;
  unverified?: boolean;
}

export interface AccountStatementInput extends MoneyDocBase {
  /** Statement period start/end as recorded; absent renders unavailable. */
  periodStart?: Date | null;
  periodEnd?: Date | null;
  /**
   * Opening balance as recorded by the caller's ledger. Absent means
   * the statement covers from a zero opening ONLY if the caller says
   * so by passing 0; absent renders unavailable and the closing
   * balance is then labelled as net activity, not a balance owed.
   */
  openingBalance?: number | string | null;
  entries: AccountStatementEntry[];
}

// ---------------------------------------------------------------------------
// Money parsing/formatting: integer cents, cent-exact, no float drift.
// ---------------------------------------------------------------------------

/** Parse a recorded amount to integer cents; null when not a finite amount. */
export function parseMoneyToCents(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const text = String(value).trim().replace(/[$,]/g, "");
  if (!/^-?\d+(\.\d{1,2})?$/.test(text)) {
    // Fall back for values like 970.1 from a Decimal serialization.
    const numeric = Number(text);
    return Number.isFinite(numeric) && text !== "" ? Math.round(numeric * 100) : null;
  }
  const negative = text.startsWith("-");
  const [dollars, fraction = ""] = text.replace("-", "").split(".");
  const cents = Number(dollars) * 100 + Number(fraction.padEnd(2, "0"));
  return negative ? -cents : cents;
}

export function formatCents(cents: number | null): string {
  if (cents === null) return "Amount unavailable";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(cents / 100);
}

function formatAmount(value: number | string | null | undefined): string {
  return formatCents(parseMoneyToCents(value));
}

// ---------------------------------------------------------------------------
// Shared chrome: white header, copper rule, title row, meta grid, footer.
// Mirrors the field lane (a50a4c52b) so the family prints as one set.
// ---------------------------------------------------------------------------

function drawMoneyHeader(
  doc: any,
  brand: CopperlineMoneyBrand,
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
  doc.strokeColor(COPPERLINE_MONEY_COPPER).lineWidth(2).moveTo(left, ruleY).lineTo(right, ruleY).stroke();
  doc.restore();
  doc.fillColor(COPPERLINE_INK);
  doc.x = left;
  doc.y = ruleY + 14;
}

function drawTitleRow(
  doc: any,
  brand: CopperlineMoneyBrand,
  fonts: CopperlineFonts,
  title: string,
  input: MoneyDocBase,
): void {
  const { left, right } = bounds(doc);
  const y = doc.y;
  doc
    .font(fonts.displayBold)
    .fontSize(15)
    .fillColor(readableAccentTitleColor(brand.accent ?? COPPERLINE_MONEY_COPPER))
    .text(title, left, y, { width: right - left - 140 });
  if (input.status) {
    doc
      .font(fonts.bodyBold)
      .fontSize(10)
      .fillColor(COPPERLINE_MUTED)
      .text(formatDocumentStatus(input.status), left, y + 2, { align: "right", width: right - left });
  }
  doc.y = Math.max(doc.y, y + 20);
  if (input.documentNumber) {
    doc
      .font(fonts.body)
      .fontSize(8)
      .fillColor(COPPERLINE_MUTED)
      .text(`No. ${input.documentNumber}`, left, doc.y);
  }
  doc.fillColor(COPPERLINE_INK);
  doc.x = left;
  doc.moveDown(0.7);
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
      .text(COPPERLINE_MONEY_UNVERIFIED_LABEL, left, doc.y + 1, { width: right - left });
  }
  doc.fillColor(COPPERLINE_INK);
  doc.x = left;
  doc.moveDown(0.3);
  doc.save();
  doc.strokeColor(COPPERLINE_RULE_LIGHT).lineWidth(0.5).moveTo(left, doc.y).lineTo(right, doc.y).stroke();
  doc.restore();
  doc.moveDown(0.45);
}

/** Work Covered / Exclusions from scope items; removed filtered upstream. */
function drawScopeSections(doc: any, fonts: CopperlineFonts, items: MoneyScopeItem[]): void {
  if (items.length === 0) return;
  const included = items.filter((item) => item.disposition === "included");
  const excluded = items.filter((item) => item.disposition === "excluded");
  drawSectionHeading(doc, fonts, "Work Covered", 40);
  if (included.length === 0) {
    drawParagraph(doc, fonts, "No covered work recorded.", true);
  } else {
    for (const item of included) drawItemLine(doc, fonts, item.title, item.detail, item.unverified);
  }
  if (excluded.length > 0) {
    drawSectionHeading(doc, fonts, "Exclusions", 32);
    drawParagraph(doc, fonts, "The following are not covered by this document.", true);
    for (const item of excluded) drawItemLine(doc, fonts, item.title, item.detail, item.unverified);
  }
}

async function renderMoneyDoc(
  opts: CopperlineMoneyOptions,
  title: string,
  input: MoneyDocBase,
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
    repeatHeaderOnNewPages(doc, () => drawMoneyHeader(doc, opts.brand, fonts, opts.logoImage));
    drawMoneyHeader(doc, opts.brand, fonts, opts.logoImage);
    drawTitleRow(doc, opts.brand, fonts, title, input);
    drawBody(doc, fonts);
    if (input.notes) {
      drawSectionHeading(doc, fonts, "Notes");
      drawParagraph(doc, fonts, input.notes);
    }
    stampPageNumbers(doc, fonts);
    doc.end();
  });
}

// ---------------------------------------------------------------------------
// 1. Payment Receipt — records a payment already received. No allocation,
//    no balance computation: every figure is exactly as recorded.
// ---------------------------------------------------------------------------

export function renderPaymentReceiptPdf(
  input: PaymentReceiptInput,
  opts: CopperlineMoneyOptions,
): Promise<Buffer> {
  // Remove-entirely scope items are dropped before anything renders.
  const scopeItems = (input.scopeItems ?? []).filter((item) => item.disposition !== "removed");
  return renderMoneyDoc(opts, "Payment Receipt", input, (doc, fonts) => {
    drawMetaGrid(doc, fonts, [
      { label: "Received From", value: input.customerName ?? "Customer not recorded" },
      { label: "Project", value: input.projectName ?? "Project not recorded" },
      { label: "Payment Date", value: formatDocumentDate(input.paymentDate ?? input.date) },
      { label: "Method", value: input.method?.trim() || "Method not recorded" },
      { label: "Reference", value: input.reference?.trim() || "No reference recorded" },
      { label: "Invoice", value: input.invoiceNumber?.trim() || "Invoice not recorded" },
    ]);
    drawSectionHeading(doc, fonts, "Amount Received", 40);
    const rows: Array<{ label: string; amount: string; emphasized?: boolean }> = [];
    if (input.invoiceTotal !== null && input.invoiceTotal !== undefined) {
      rows.push({ label: "INVOICE TOTAL", amount: formatAmount(input.invoiceTotal) });
    }
    rows.push({
      label: "AMOUNT RECEIVED",
      amount: formatAmount(input.amountReceived),
      emphasized: input.balanceRemaining === null || input.balanceRemaining === undefined,
    });
    if (input.balanceRemaining !== null && input.balanceRemaining !== undefined) {
      rows.push({
        label: "BALANCE REMAINING",
        amount: formatAmount(input.balanceRemaining),
        emphasized: true,
      });
    }
    drawFinancialSummary(doc, fonts, rows);
    if (input.unverified) {
      drawParagraph(doc, fonts, COPPERLINE_MONEY_UNVERIFIED_LABEL, true);
    }
    drawScopeSections(doc, fonts, scopeItems);
    drawParagraph(
      doc,
      fonts,
      "Thank you. This receipt records the payment above as received; it does not change any invoice or balance.",
      true,
    );
  });
}

// ---------------------------------------------------------------------------
// 2. Account Statement — read-only presentation of recorded invoices and
//    payments. Totals are exact integer-cent sums of the supplied rows;
//    no aging buckets, no due-date or late-fee logic (accounting policy
//    is not presentation and is not invented here).
// ---------------------------------------------------------------------------

export function renderAccountStatementPdf(
  input: AccountStatementInput,
  opts: CopperlineMoneyOptions,
): Promise<Buffer> {
  // Remove-entirely entries/scope items are dropped before rendering AND
  // before totals, so they cannot leak into a row, count, or sum.
  const entries = input.entries.filter((entry) => entry.disposition !== "removed");
  const scopeItems = (input.scopeItems ?? []).filter((item) => item.disposition !== "removed");
  return renderMoneyDoc(opts, "Account Statement", input, (doc, fonts) => {
    const period =
      input.periodStart || input.periodEnd
        ? `${formatDocumentDate(input.periodStart)} to ${formatDocumentDate(input.periodEnd)}`
        : "Period not recorded";
    drawMetaGrid(doc, fonts, [
      { label: "Account", value: input.customerName ?? "Customer not recorded" },
      { label: "Project", value: input.projectName ?? "Project not recorded" },
      { label: "Statement Date", value: formatDocumentDate(input.date) },
      { label: "Period", value: period },
    ]);

    drawSectionHeading(doc, fonts, "Activity", 40);
    const { left, right } = bounds(doc);
    const dateWidth = 78;
    const amountWidth = 110;
    const descX = left + dateWidth + 10;
    const descWidth = right - left - dateWidth - amountWidth - 20;
    const amountX = right - amountWidth;

    const drawHeading = () => {
      const y = doc.y;
      doc.font(fonts.displayBold).fontSize(8.5).fillColor(COPPERLINE_MUTED);
      doc.text("DATE", left, y, { characterSpacing: 1.2, width: dateWidth });
      doc.text("DESCRIPTION", descX, y, { characterSpacing: 1.2, width: descWidth });
      doc.text("AMOUNT", amountX, y, { align: "right", characterSpacing: 1.2, width: amountWidth });
      doc.y = y + 14;
      doc.save();
      doc.strokeColor(COPPERLINE_MONEY_COPPER).lineWidth(1).moveTo(left, doc.y).lineTo(right, doc.y).stroke();
      doc.restore();
      doc.fillColor(COPPERLINE_INK);
      doc.x = left;
      doc.moveDown(0.5);
    };

    let chargesCents = 0;
    let paymentsCents = 0;
    let unpriced = 0;
    for (const entry of entries) {
      const cents = parseMoneyToCents(entry.amount);
      if (cents === null) unpriced += 1;
      else if (entry.kind === "invoice") chargesCents += cents;
      else paymentsCents += cents;
    }

    if (entries.length === 0) {
      drawParagraph(doc, fonts, "No activity recorded for this statement.", true);
    } else {
      ensureSpace(doc, 60);
      drawHeading();
      for (const entry of entries) {
        const cents = parseMoneyToCents(entry.amount);
        const label =
          entry.kind === "payment" ? `Payment — ${entry.description}` : entry.description;
        const detailParts = [entry.reference?.trim(), entry.unverified ? COPPERLINE_MONEY_UNVERIFIED_LABEL : null]
          .filter(Boolean)
          .join("   •   ");
        const descHeight =
          doc.font(fonts.body).fontSize(10).heightOfString(label, { width: descWidth }) +
          (detailParts
            ? 2 + doc.font(fonts.body).fontSize(8.5).heightOfString(detailParts, { width: descWidth })
            : 0);
        if (doc.y + descHeight + 12 > doc.page.height - doc.page.margins.bottom) {
          doc.addPage();
          drawHeading();
        }
        const rowTop = doc.y;
        doc
          .font(fonts.body)
          .fontSize(9.5)
          .fillColor(COPPERLINE_MUTED)
          .text(formatDocumentDate(entry.date), left, rowTop, { width: dateWidth });
        doc.font(fonts.body).fontSize(10).fillColor(COPPERLINE_INK).text(label, descX, rowTop, {
          width: descWidth,
        });
        if (detailParts) {
          doc.font(fonts.body).fontSize(8.5).fillColor(COPPERLINE_MUTED).text(detailParts, descX, doc.y + 2, {
            width: descWidth,
          });
        }
        const amountText =
          cents === null
            ? "Amount unavailable"
            : entry.kind === "payment"
              ? `(${formatCents(cents)})`
              : formatCents(cents);
        doc
          .font(fonts.body)
          .fontSize(10)
          .fillColor(COPPERLINE_INK)
          .text(amountText, amountX, rowTop, { align: "right", width: amountWidth });
        doc.y = rowTop + descHeight;
        doc.x = left;
        doc.moveDown(0.35);
        doc.save();
        doc.strokeColor(COPPERLINE_RULE_LIGHT).lineWidth(0.5).moveTo(left, doc.y).lineTo(right, doc.y).stroke();
        doc.restore();
        doc.moveDown(0.45);
      }
    }

    drawSectionHeading(doc, fonts, "Summary", 40);
    const openingCents = parseMoneyToCents(input.openingBalance);
    const rows: Array<{ label: string; amount: string; emphasized?: boolean }> = [];
    if (openingCents !== null) {
      rows.push({ label: "OPENING BALANCE", amount: formatCents(openingCents) });
    }
    rows.push({ label: "TOTAL INVOICED", amount: formatCents(chargesCents) });
    rows.push({ label: "TOTAL PAID", amount: `(${formatCents(paymentsCents)})` });
    if (openingCents !== null) {
      rows.push({
        label: "BALANCE DUE",
        amount: formatCents(openingCents + chargesCents - paymentsCents),
        emphasized: true,
      });
    } else {
      // No recorded opening balance: present net activity only. Calling
      // this a balance due would invent accounting state.
      rows.push({
        label: "NET ACTIVITY THIS PERIOD",
        amount: formatCents(chargesCents - paymentsCents),
        emphasized: true,
      });
    }
    drawFinancialSummary(doc, fonts, rows);
    if (unpriced > 0) {
      drawParagraph(
        doc,
        fonts,
        `${unpriced} ${unpriced === 1 ? "entry has" : "entries have"} no recorded amount and ${unpriced === 1 ? "is" : "are"} excluded from the totals above.`,
        true,
      );
    }
    drawScopeSections(doc, fonts, scopeItems);
    drawParagraph(
      doc,
      fonts,
      "This statement summarizes recorded invoices and payments for the period above. It does not change any invoice or balance.",
      true,
    );
  });
}
