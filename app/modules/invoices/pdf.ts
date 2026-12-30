import { loadPDFDocument } from "../documents/pdfkit-loader";
import {
  drawDocumentEstimator,
  resolveDocumentEstimator,
  type DocumentEstimatorInput,
} from "../documents/estimator";
import type { DocumentFrameBrand } from "../documents/frame";
import { formatDocumentCurrency, formatDocumentDate, formatDocumentNumber, formatDocumentStatus } from "../documents/format";
import {
  COPPERLINE_INK,
  COPPERLINE_MUTED,
  bounds,
  copperlineD2Label,
  drawCopperlinePrintHeader,
  drawLineItemTable,
  drawMetaGrid,
  drawSectionHeading,
  ensureSpace,
  readableAccentTitleColor,
  registerCopperlineFonts,
  repeatHeaderOnNewPages,
  stampPageNumbers,
  type CopperlineFonts,
} from "../documents/pdf-copperline";

interface InvoiceForPdf {
  /** Server invoice ID (UUID). Retained on the input for traceability
   * by callers, but NOT printed: the raw UUID under the invoice number
   * is customer-facing noise (Dec 27 pixel pass D5, superseding the
   * F9 §11.1 print-the-ID rule). The human invoice number is the
   * customer-facing identity. */
  id: string;
  invoiceNumber: number;
  type: string;
  status: string;
  amount: number;
  subtotal: number;
  taxPct: number;
  taxAmount: number;
  paidAmount: number;
  balanceDue: number;
  dueDate: Date | null;
  notes?: string | null;
  createdAt: Date;
  percentComplete: number | null;
  project: { name: string; siteAddress: string | null; customer: { name: string; email: string | null } | null };
  lineItems: {
    description: string;
    quantity: number;
    unitOfMeasure: string;
    unitPrice: number;
    lineTotal: number;
    /**
     * Frozen claim tag when the line price rests on unverified/stale
     * reference data; the verbatim D2 label then prints with the line.
     * Absent = no label invented. Amounts stay cent-exact either way.
     */
    claimLabel?: string | null;
  }[];
}

export async function renderInvoicePdf(
  invoice: InvoiceForPdf,
  opts: {
    brand: DocumentFrameBrand;
    logoImage?: Buffer | null;
    /**
     * D10 estimator hybrid: per-document override (null suppresses);
     * `frozenEstimator` outranks it when a caller froze one at issue;
     * the Settings default rides `brand.estimatorDefault`. The invoice
     * record has no snapshot column yet, so service renders resolve
     * override > Settings default (freeze-at-issue persistence is the
     * documented remainder, needs a gated migration).
     */
    estimator?: DocumentEstimatorInput;
    frozenEstimator?: DocumentEstimatorInput;
  },
): Promise<Buffer> {
  const PDFDocument = await loadPDFDocument();
  return new Promise((resolve, reject) => {
    // bufferPages: true so page numbers (PAGE 01 / 03) can be stamped
    // once the total page count is known (F9-G9).
    const doc = new PDFDocument({ margin: 50, bufferPages: true });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const brand = opts.brand;
    const fonts = registerCopperlineFonts(doc);
    // F9-G7: the brand header repeats on every page added after the first.
    repeatHeaderOnNewPages(doc, () => drawInvoiceHeader(doc, brand, fonts, opts.logoImage));

    drawInvoiceHeader(doc, brand, fonts, opts.logoImage);
    drawTitleRow(doc, brand, fonts, invoice);
    drawMetaGrid(doc, fonts, [
      { label: "Project", value: invoice.project.name },
      { label: "Customer", value: invoice.project.customer?.name ?? "Customer" },
      { label: "Invoice Date", value: formatDocumentDate(invoice.createdAt) },
      { label: "Due Date", value: invoice.dueDate ? formatDocumentDate(invoice.dueDate) : "Date unavailable" },
    ]);
    // drawMetaGrid leaves doc.x inside the right card; anchor these
    // lines at the left margin (same doc.x leak as the table).
    const { left } = bounds(doc);
    if (invoice.project.siteAddress) {
      doc.font(fonts.body).fontSize(9).fillColor(COPPERLINE_MUTED).text(`Site: ${invoice.project.siteAddress}`, left, doc.y);
      doc.fillColor(COPPERLINE_INK);
      doc.moveDown(0.6);
    }
    if (invoice.project.customer?.email) {
      doc.font(fonts.body).fontSize(9).fillColor(COPPERLINE_MUTED).text(`Email: ${invoice.project.customer.email}`, left, doc.y);
      doc.fillColor(COPPERLINE_INK);
      doc.moveDown(0.6);
    }
    if (invoice.type === "progress" && invoice.percentComplete != null) {
      doc.font(fonts.body).fontSize(10).fillColor(COPPERLINE_INK).text(`Progress Billing: ${formatDocumentNumber(invoice.percentComplete)}% complete`, left, doc.y);
      doc.moveDown(0.6);
    }

    drawPaymentFocus(doc, fonts, invoice);
    drawSectionHeading(doc, fonts, "Scope", 40, brand.colors.accent);
    drawLineItemTable(
      doc,
      fonts,
      invoice.lineItems.map((li) => {
        const d2Label = copperlineD2Label(li.claimLabel);
        return {
          description: d2Label ? `${li.description} — ${d2Label}` : li.description,
          source: `${formatDocumentNumber(li.quantity)} ${li.unitOfMeasure} @ ${formatDocumentCurrency(li.unitPrice)}`,
          amount: formatDocumentCurrency(li.lineTotal),
        };
      }),
    );
    drawPaymentSchedule(doc, fonts, invoice, brand.colors.accent);
    if (invoice.notes) drawInvoiceNotes(doc, fonts, invoice.notes, brand.colors.accent);
    // No Terms section: the invoice record carries no terms text, and the
    // design's "Due within 7 calendar days…" copy is Figma copy, not a
    // product fact — rendering it would put payment terms in the
    // contractor's mouth. A terms field is the follow-up (see PR body).
    drawInvoiceSummary(doc, fonts, invoice);
    drawDocumentEstimator(doc, fonts, resolveDocumentEstimator({
      frozen: opts.frozenEstimator,
      override: opts.estimator,
      settingsDefault: brand.estimatorDefault,
    }), brand.colors.accent);
    drawTrustFooter(doc, brand, fonts);

    stampPageNumbers(doc, fonts);
    doc.end();
  });
}

function drawInvoiceHeader(doc: any, brand: DocumentFrameBrand, fonts: CopperlineFonts, logoImage?: Buffer | null): void {
  const contact = [brand.phone, brand.email, brand.websiteUrl].filter(Boolean).join("   •   ");
  drawCopperlinePrintHeader(doc, fonts, {
    companyName: brand.companyName,
    subtitle: brand.tagline || null,
    contact: contact || null,
    accent: brand.colors.accent,
    logoImage,
  });
}

/**
 * Document title row with status (invoice body `430:4318`). The title
 * names the billing kind — "Progress Invoice #7" vs "Final Invoice #7"
 * (Dec 27 pixel pass D8: the two were pixel-identical but for one
 * percent line). Service types are "progress" | "full"; "final" is
 * accepted as the same final-billing kind. No raw UUID is printed
 * under the number (D5).
 */
function drawTitleRow(doc: any, brand: DocumentFrameBrand, fonts: CopperlineFonts, invoice: InvoiceForPdf): void {
  const { left, right } = bounds(doc);
  const y = doc.y;
  const kind = invoice.type === "progress" ? "Progress Invoice" : "Final Invoice";
  doc.font(fonts.displayBold).fontSize(14).fillColor(readableAccentTitleColor(brand.colors.accent)).text(`${kind} #${invoice.invoiceNumber}`, left, y, { align: "left" });
  doc
    .font(fonts.bodyBold)
    .fontSize(11)
    .fillColor(COPPERLINE_MUTED)
    .text(formatDocumentStatus(invoice.status), left, y, { align: "right", width: right - left });
  doc.fillColor(COPPERLINE_INK);
  doc.y = y + 22;
  doc.moveDown(0.8);
}

/** Payment focus block (invoice body `430:4342`): balance due + total. */
function drawPaymentFocus(doc: any, fonts: CopperlineFonts, invoice: InvoiceForPdf): void {
  const { left, right } = bounds(doc);
  ensureSpace(doc, 92);
  const y = doc.y;
  doc.save();
  doc.roundedRect(left, y, right - left, 74, 16).fill("#fff7ed");
  doc.roundedRect(left, y, right - left, 74, 16).stroke("#fdba74");
  doc.restore();
  doc.font(fonts.displayBold).fontSize(10).fillColor("#c2410c").text("PAYMENT FOCUS", left + 16, y + 12, { characterSpacing: 1.4 });
  doc.font(fonts.bodyBold).fontSize(24).fillColor(COPPERLINE_INK).text(formatDocumentCurrency(invoice.balanceDue), left + 16, y + 30);
  const due = invoice.dueDate ? `Due ${formatDocumentDate(invoice.dueDate)}` : "No due date set";
  doc
    .font(fonts.body)
    .fontSize(10)
    .fillColor(COPPERLINE_MUTED)
    .text(`Balance due  •  Total ${formatDocumentCurrency(invoice.amount)}  •  ${due}`, left + 16, y + 58);
  doc.fillColor(COPPERLINE_INK);
  doc.y = y + 92;
}

/** Payment schedule section (invoice body `430:4380`). */
function drawPaymentSchedule(doc: any, fonts: CopperlineFonts, invoice: InvoiceForPdf, accentColor?: string | null): void {
  // No due date and nothing paid: omit the section rather than printing
  // a "to be confirmed" placeholder (Dec 27, no placeholder sections).
  if (!invoice.dueDate && invoice.paidAmount <= 0) return;
  drawSectionHeading(doc, fonts, "Payment Schedule", 24, accentColor);
  const { left } = bounds(doc);
  if (invoice.dueDate) {
    doc
      .font(fonts.body)
      .fontSize(10)
      .fillColor(COPPERLINE_INK)
      .text(`Due ${formatDocumentDate(invoice.dueDate)} — ${formatDocumentCurrency(invoice.balanceDue)}`, left, doc.y);
  }
  if (invoice.paidAmount > 0) {
    doc.font(fonts.body).fontSize(10).fillColor(COPPERLINE_INK).text(`Payments applied to date: ${formatDocumentCurrency(invoice.paidAmount)}`, left, doc.y);
  }
  doc.moveDown(1);
}

/** Customer-facing notes section, only when the contractor wrote one. */
function drawInvoiceNotes(doc: any, fonts: CopperlineFonts, notes: string, accentColor?: string | null): void {
  drawSectionHeading(doc, fonts, "Notes", 24, accentColor);
  const { left, right } = bounds(doc);
  doc.font(fonts.body).fontSize(10).fillColor(COPPERLINE_INK).text(notes, left, doc.y, { width: right - left });
  doc.moveDown(1);
}

function drawInvoiceSummary(doc: any, fonts: CopperlineFonts, invoice: InvoiceForPdf): void {
  // The summary block is correct by document type (F9-G4): Subtotal /
  // Tax / Total / Payments / Balance — kept exactly as before, including
  // the keep-together page-break guard.
  const summaryHeading = "Invoice summary";
  const totals = [{ text: `Subtotal  ${formatDocumentCurrency(invoice.subtotal)}`, fontSize: 10 }];
  if (invoice.taxAmount > 0) {
    const taxLabel = invoice.taxPct > 0 ? `Tax (${formatDocumentNumber(invoice.taxPct)}%)` : "Tax";
    totals.push({ text: `${taxLabel}  ${formatDocumentCurrency(invoice.taxAmount)}`, fontSize: 10 });
  }
  totals.push({ text: `Total  ${formatDocumentCurrency(invoice.amount)}`, fontSize: 11 });
  if (invoice.paidAmount > 0) {
    totals.push({ text: `Payments applied  ${formatDocumentCurrency(invoice.paidAmount)}`, fontSize: 10 });
  }
  totals.push({ text: `Balance due  ${formatDocumentCurrency(invoice.balanceDue)}`, fontSize: 12 });

  doc.moveDown(1.5);
  const headingHeight = doc.font(fonts.displayBold).fontSize(12).heightOfString(summaryHeading);
  const headingGap = doc.currentLineHeight(true) * 0.5;
  const summaryHeight = totals.reduce(
    (height, row) => height + doc.font(fonts.body).fontSize(row.fontSize).heightOfString(row.text),
    headingHeight + headingGap,
  );
  if (doc.y + summaryHeight > doc.page.height - doc.page.margins.bottom) {
    doc.addPage();
  }

  doc.font(fonts.displayBold).fontSize(12).fillColor("#c2410c").text(summaryHeading, bounds(doc).left, doc.y, { underline: true });
  doc.moveDown(0.5);
  doc.fillColor(COPPERLINE_INK);
  for (const row of totals) {
    doc.font(row.fontSize === 12 ? fonts.bodyBold : fonts.body).fontSize(row.fontSize).text(row.text, bounds(doc).left, doc.y, { align: "right", width: bounds(doc).right - bounds(doc).left });
  }
}

function drawTrustFooter(doc: any, brand: DocumentFrameBrand, fonts: CopperlineFonts): void {
  const trustSignals = [
    brand.showLicenseNumber !== false && brand.licenseNumber ? `License ${brand.licenseNumber}` : "",
    brand.showInsuranceSummary !== false && brand.insuranceSummary ? brand.insuranceSummary : "",
    brand.bondingSummary,
  ].filter(Boolean);
  if (trustSignals.length || brand.showPoweredByTradeOS) {
    doc.moveDown(2);
    // F9-G10 reconciled, not changed: "Powered by TradeOS" follows #870's
    // customer-controlled showPoweredByTradeOS behavior.
    const { left, right } = bounds(doc);
    doc.font(fonts.body).fontSize(8).fillColor(COPPERLINE_MUTED).text(
      [...trustSignals, brand.showPoweredByTradeOS ? "Powered by TradeOS" : ""].filter(Boolean).join("   •   "),
      left,
      doc.y,
      { align: "center", width: right - left }
    );
  }
}
