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
 * Credit Note renderer added Dec 27, 2026 after Billy approved all 7
 * accounting recommendations (invoice-linked; positive "Credit" with
 * ledger-supplied balances; tax mirrors the original invoice; fixed
 * reasons + note; credit-on-account only, refunds separate; CN series
 * with void-and-reissue; dedicated model LATER). Renderer only: no
 * model, migration, route, send path, or ledger effect — those remain
 * separately gated. See docs/copperline-credit-note-spec-dec26.md.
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
  drawFinancialSummary,
  drawMetaGrid,
  drawSectionHeading,
  ensureSpace,
  readableAccentTitleColor,
  registerCopperlineFonts,
  stripCopperlineClaimMarkers,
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
  /**
   * D10 estimator hybrid: `estimator` is the per-document override
   * (null suppresses), `frozenEstimator` the value frozen at issue
   * (outranks both), `estimatorDefault` the Settings default.
   * All absent = no Estimator block.
   */
  estimator?: DocumentEstimatorInput;
  frozenEstimator?: DocumentEstimatorInput;
  estimatorDefault?: DocumentEstimatorInput;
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
  rawTitle: string,
  rawDetail?: string | null,
  rawUnverified?: boolean,
): void {
  // D2 exactly once: strip any claim tag / D2 label the caller embedded
  // in title or detail, then print the verbatim label a single time
  // when owed (Dec 27 pixel pass D3 duplication).
  const titleStripped = stripCopperlineClaimMarkers(rawTitle);
  const detailStripped = rawDetail ? stripCopperlineClaimMarkers(rawDetail) : null;
  const title = titleStripped.text || rawTitle;
  const detail = detailStripped?.text || null;
  const unverified = Boolean(rawUnverified || titleStripped.owesD2 || detailStripped?.owesD2);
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
function drawScopeSections(doc: any, fonts: CopperlineFonts, items: MoneyScopeItem[], accentColor?: string | null): void {
  if (items.length === 0) return;
  const included = items.filter((item) => item.disposition === "included");
  const excluded = items.filter((item) => item.disposition === "excluded");
  drawSectionHeading(doc, fonts, "Work Covered", 40, accentColor);
  if (included.length === 0) {
    drawParagraph(doc, fonts, "No covered work recorded.", true);
  } else {
    for (const item of included) drawItemLine(doc, fonts, item.title, item.detail, item.unverified);
  }
  if (excluded.length > 0) {
    drawSectionHeading(doc, fonts, "Exclusions", 32, accentColor);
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
    drawSectionHeading(doc, fonts, "Amount Received", 40, opts.brand.accent);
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
    drawScopeSections(doc, fonts, scopeItems, opts.brand.accent);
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

    drawSectionHeading(doc, fonts, "Activity", 40, opts.brand.accent);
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
        const descriptionStripped = stripCopperlineClaimMarkers(entry.description);
        const referenceStripped = entry.reference
          ? stripCopperlineClaimMarkers(entry.reference.trim())
          : null;
        const label =
          entry.kind === "payment"
            ? `Payment — ${descriptionStripped.text || entry.description}`
            : descriptionStripped.text || entry.description;
        const owesD2 = Boolean(
          entry.unverified || descriptionStripped.owesD2 || referenceStripped?.owesD2,
        );
        const detailParts = [
          referenceStripped?.text || null,
          owesD2 ? COPPERLINE_MONEY_UNVERIFIED_LABEL : null,
        ]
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

    drawSectionHeading(doc, fonts, "Summary", 40, opts.brand.accent);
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
    drawScopeSections(doc, fonts, scopeItems, opts.brand.accent);
    drawParagraph(
      doc,
      fonts,
      "This statement summarizes recorded invoices and payments for the period above. It does not change any invoice or balance.",
      true,
    );
  });
}

// ---------------------------------------------------------------------------
// 3. Credit Note — DARK renderer only (Billy approved all 7 accounting
//    recommendations Dec 27, 2026; dedicated model/migration is a later,
//    separately gated lane and does NOT exist yet).
//
//    4.1 Invoice-linked: a credit applies to a specific invoice; any
//        unapplied remainder is shown explicitly as credit on account.
//    4.2 Positive labelled "Credit" with balance before / credit applied /
//        balance after. Balances are supplied by the caller's ledger —
//        the renderer never computes them; an absent balance renders
//        "Amount unavailable", never an invented figure.
//    4.3 Tax mirrors the original invoice: tax reversed is its own line,
//        supplied from the original invoice snapshot (no rate assumed).
//    4.4 Fixed reason list + optional free-text note.
//    4.5 Credit-on-account only. A refund (money back) is a separate
//        instrument/flow; this document never returns money.
//    4.6 Own CN numbering series, supplied by the caller (never generated
//        here); issued notes are immutable — mistakes void and reissue,
//        and the void/reissue linkage is printed when supplied.
//    4.7 Dedicated model later. Nothing here persists or allocates.
// ---------------------------------------------------------------------------

/** Fixed credit-note reasons (4.4). Billy may add/rename in the model lane. */
export const CREDIT_NOTE_REASONS = {
  overpayment: "Overpayment",
  scope_reduction: "Scope reduction",
  damage_goodwill: "Damage / goodwill",
  billing_error: "Billing error",
} as const;

export type CreditNoteReason = keyof typeof CREDIT_NOTE_REASONS;

export interface CreditNoteLine {
  description: string;
  detail?: string | null;
  /**
   * Credited amount for this line, positive, BEFORE tax reversed.
   * Absent renders "Amount unavailable" and is excluded from totals.
   */
  amount?: number | string | null;
  /**
   * Tax reversed for this line, mirroring the tax the original invoice
   * charged on it (4.3). Absent means no tax figure was supplied for
   * the line — never assumed to be zero-tax or any rate.
   */
  taxAmount?: number | string | null;
  /** Remove-entirely: filtered before rendering and before totals. */
  disposition?: MoneyScopeDisposition;
  unverified?: boolean;
}

export interface CreditNoteInput extends MoneyDocBase {
  /** Specific invoice this credit applies to, by human number (4.1). */
  invoiceNumber?: string | null;
  /** Original invoice total as recorded; omitted when absent. */
  invoiceTotal?: number | string | null;
  /** Fixed reason (4.4); absent/unknown renders "Reason not recorded". */
  reason?: CreditNoteReason | string | null;
  /** Optional free-text note carrying the specifics (4.4). */
  reasonNote?: string | null;
  /** Credited lines, positive amounts. Removed lines leak nowhere. */
  lines?: CreditNoteLine[];
  /**
   * Total credit as recorded by the ledger, positive. Used when no
   * priced lines are supplied; when priced lines exist the printed
   * total is their exact integer-cent sum plus tax reversed, so the
   * document always foots to its own lines.
   */
  creditAmount?: number | string | null;
  /**
   * Total tax reversed as recorded (4.3), when not carried per line.
   * Printed as its own line; absent (and no per-line tax) prints no
   * tax row — never $0.00 and never an assumed rate.
   */
  taxReversed?: number | string | null;
  /** Ledger balance before this credit; absent = "Amount unavailable". */
  balanceBefore?: number | string | null;
  /** Portion of the credit applied to the linked invoice, as recorded. */
  creditApplied?: number | string | null;
  /** Ledger balance after this credit; absent = "Amount unavailable". */
  balanceAfter?: number | string | null;
  /**
   * Unapplied remainder held as credit on account (4.1), as recorded.
   * Shown explicitly when supplied; omitted when absent.
   */
  unappliedCredit?: number | string | null;
  /** Voided note this note reissues (4.6), by CN number. */
  replacesCreditNumber?: string | null;
  /** Replacement note, when this note itself was voided (4.6). */
  reissuedAsCreditNumber?: string | null;
  /** True when any figure rests on unverified reference data (D2). */
  unverified?: boolean;
}

export function creditNoteReasonLabel(reason: string | null | undefined): string {
  // Own-property check only: inherited names ("toString", "constructor",
  // "__proto__") are unknown reasons, not labels.
  if (reason && Object.hasOwn(CREDIT_NOTE_REASONS, reason)) {
    return CREDIT_NOTE_REASONS[reason as CreditNoteReason];
  }
  return "Reason not recorded";
}

export function renderCreditNotePdf(
  input: CreditNoteInput,
  opts: CopperlineMoneyOptions,
): Promise<Buffer> {
  // Remove-entirely lines/scope items are dropped before rendering AND
  // before totals, so they cannot leak into a row, count, or sum.
  const lines = (input.lines ?? []).filter((line) => line.disposition !== "removed");
  const scopeItems = (input.scopeItems ?? []).filter((item) => item.disposition !== "removed");
  const isVoid = (input.status ?? "").trim().toLowerCase() === "void";

  // Exact integer-cent sums of the supplied lines. Unpriced lines are
  // counted and disclosed, never silently treated as $0.
  let linesCents = 0;
  let pricedLines = 0;
  let unpricedLines = 0;
  let lineTaxCents = 0;
  let pricedLinesWithTax = 0;
  for (const line of lines) {
    const cents = parseMoneyToCents(line.amount);
    const taxCents = parseMoneyToCents(line.taxAmount);
    // Credit is a positive representation (4.2): a negative line amount
    // or tax figure is invalid input, never a negative credit row.
    if ((cents !== null && cents < 0) || (taxCents !== null && taxCents < 0)) {
      throw new Error(
        `Credit note line amounts and tax amounts must not be negative: ${line.description}`,
      );
    }
    if (cents === null) {
      // Unpriced lines are excluded from totals entirely — including
      // any tax figure they carry — matching the printed disclosure.
      unpricedLines += 1;
      continue;
    }
    linesCents += cents;
    pricedLines += 1;
    if (taxCents !== null) {
      lineTaxCents += taxCents;
      pricedLinesWithTax += 1;
    }
  }
  const recordedTaxCents = parseMoneyToCents(input.taxReversed);
  // Per-line tax is authoritative only when complete (every priced line
  // carries a tax figure; absent tax never means zero). Partial line tax
  // falls back to the recorded aggregate; with neither, the tax reversal
  // is incomplete and the credit total cannot foot — both print as
  // unavailable rather than presenting a partial sum as complete.
  const hasCompleteLineTax = pricedLines > 0 && pricedLinesWithTax === pricedLines;
  const hasPartialLineTax = pricedLinesWithTax > 0 && !hasCompleteLineTax;
  const taxIncomplete = hasPartialLineTax && recordedTaxCents === null;
  const taxCents = hasCompleteLineTax ? lineTaxCents : recordedTaxCents;
  // Total credit: exact sum of priced lines + tax reversed when lines
  // are priced; otherwise the ledger-recorded credit amount verbatim.
  const creditCents = taxIncomplete
    ? null
    : pricedLines > 0
      ? linesCents + (taxCents ?? 0)
      : parseMoneyToCents(input.creditAmount);

  return renderMoneyDoc(opts, "Credit Note", input, (doc, fonts) => {
    if (isVoid) {
      drawParagraph(
        doc,
        fonts,
        input.reissuedAsCreditNumber?.trim()
          ? `VOID — this credit note was voided and reissued as ${input.reissuedAsCreditNumber.trim()}. It applies no credit.`
          : "VOID — this credit note was voided. It applies no credit.",
      );
    }
    drawMetaGrid(doc, fonts, [
      { label: "Credit To", value: input.customerName ?? "Customer not recorded" },
      { label: "Project", value: input.projectName ?? "Project not recorded" },
      { label: "Credit Date", value: formatDocumentDate(input.date) },
      { label: "Invoice", value: input.invoiceNumber?.trim() || "Invoice not recorded" },
      { label: "Reason", value: creditNoteReasonLabel(input.reason) },
      {
        label: "Credit Note",
        value: input.documentNumber?.trim() || "Number not recorded",
      },
    ]);
    if (input.reasonNote?.trim()) {
      drawParagraph(doc, fonts, input.reasonNote.trim(), true);
    }
    if (input.replacesCreditNumber?.trim()) {
      drawParagraph(
        doc,
        fonts,
        `Reissues voided credit note ${input.replacesCreditNumber.trim()}.`,
        true,
      );
    }

    if (lines.length > 0) {
      drawSectionHeading(doc, fonts, "Credited Items", 40, opts.brand.accent);
      for (const line of lines) {
        const amountText = formatAmount(line.amount);
        const title = `${line.description} — ${amountText}`;
        const taxLineCents = parseMoneyToCents(line.taxAmount);
        const detailParts = [
          line.detail?.trim(),
          // Unpriced lines are excluded from totals entirely, tax
          // included — do not print their tax as if it were reversed.
          taxLineCents !== null && parseMoneyToCents(line.amount) !== null
            ? `Tax reversed ${formatCents(taxLineCents)}`
            : null,
        ]
          .filter(Boolean)
          .join("   •   ");
        drawItemLine(doc, fonts, title, detailParts || null, line.unverified);
      }
      if (unpricedLines > 0) {
        drawParagraph(
          doc,
          fonts,
          `${unpricedLines} ${unpricedLines === 1 ? "line has" : "lines have"} no recorded amount and ${unpricedLines === 1 ? "is" : "are"} excluded from the totals below.`,
          true,
        );
      }
    }

    drawSectionHeading(doc, fonts, "Credit", 40, opts.brand.accent);
    // On a voided note every retained credit/balance figure is
    // historical only — the note applies no credit (4.6).
    const hist = isVoid ? " (VOID — HISTORICAL)" : "";
    const rows: Array<{ label: string; amount: string; emphasized?: boolean }> = [];
    if (input.invoiceTotal !== null && input.invoiceTotal !== undefined) {
      rows.push({ label: "INVOICE TOTAL", amount: formatAmount(input.invoiceTotal) });
    }
    if (pricedLines > 0 && (taxCents !== null || taxIncomplete)) {
      rows.push({ label: `CREDIT BEFORE TAX${hist}`, amount: formatCents(linesCents) });
      // Tax mirrors the original invoice (4.3): its own printed line.
      // Incomplete line tax with no recorded aggregate prints unavailable,
      // never a partial sum presented as the complete reversal.
      rows.push({ label: `TAX REVERSED${hist}`, amount: formatCents(taxCents) });
    } else if (pricedLines === 0 && taxCents !== null) {
      rows.push({ label: `TAX REVERSED${hist}`, amount: formatCents(taxCents) });
    }
    // Positive labelled "Credit" (4.2) — never a negative invoice line.
    rows.push({
      label: `CREDIT${hist}`,
      amount: formatCents(creditCents),
      emphasized: true,
    });
    // Balances are the ledger's, printed verbatim (4.2). Absent renders
    // "Amount unavailable" — the renderer never computes a balance.
    rows.push({ label: `BALANCE BEFORE${hist}`, amount: formatAmount(input.balanceBefore) });
    rows.push({
      label: `CREDIT APPLIED TO INVOICE${hist}`,
      amount: formatAmount(input.creditApplied),
    });
    if (input.unappliedCredit !== null && input.unappliedCredit !== undefined) {
      rows.push({
        label: `CREDIT ON ACCOUNT (UNAPPLIED)${hist}`,
        amount: formatAmount(input.unappliedCredit),
      });
    }
    rows.push({
      label: `BALANCE AFTER${hist}`,
      amount: formatAmount(input.balanceAfter),
      emphasized: true,
    });
    drawFinancialSummary(doc, fonts, rows);
    if (taxIncomplete) {
      drawParagraph(
        doc,
        fonts,
        "Tax reversal is incomplete: tax was recorded for only some credited lines and no total tax reversed was supplied, so the tax reversed and credit total are unavailable rather than partial.",
        true,
      );
    }
    if (input.unverified) {
      drawParagraph(doc, fonts, COPPERLINE_MONEY_UNVERIFIED_LABEL, true);
    }
    drawScopeSections(doc, fonts, scopeItems, opts.brand.accent);
    drawParagraph(
      doc,
      fonts,
      isVoid
        ? "This voided credit note applies no credit and records no credit on account. The figures above are historical only. It is not a refund and returns no money; any refund is handled separately."
        : "This credit note records credit on account against the invoice above. It is not a refund and returns no money; any refund is handled separately.",
      true,
    );
  });
}
