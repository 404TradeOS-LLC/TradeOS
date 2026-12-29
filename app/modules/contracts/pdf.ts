import { loadPDFDocument } from "../documents/pdfkit-loader";
import { drawValidatedPdfLogo } from "../documents/pdf-logo";
import type { DocumentFrameBrand } from "../documents/frame";
import { formatDocumentCurrency, formatDocumentDate, formatDocumentStatus } from "../documents/format";
import {
  COPPERLINE_INK,
  COPPERLINE_MUTED,
  bounds,
  drawMetaGrid,
  drawSectionHeading,
  drawStageLine,
  ensureSpace,
  readableAccentTitleColor,
  registerCopperlineFonts,
  repeatHeaderOnNewPages,
  stampPageNumbers,
  type CopperlineFonts,
} from "../documents/pdf-copperline";

export interface ContractPdfMilestone {
  label: string;
  amountCents: number | null;
  amountPercent: number | null;
  dueTrigger: string | null;
  dueDate: string | null;
}

interface ContractForPdf {
  status: string;
  paymentMilestones?: ContractPdfMilestone[];
  paymentTermsNote?: string | null;
  termsText: string;
  contractAmount?: number | null;
  scopeOfWork?: string | null;
  signerName: string | null;
  signedAt: Date | null;
  createdAt: Date;
  project: { name: string; siteAddress: string | null; customer: { name: string } | null };
}

export async function renderContractPdf(contract: ContractForPdf, opts: { brand: DocumentFrameBrand; logoImage?: Buffer | null }): Promise<Buffer> {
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
    repeatHeaderOnNewPages(doc, () => drawContractHeader(doc, brand, fonts, opts.logoImage));

    drawContractHeader(doc, brand, fonts, opts.logoImage);
    drawTitleRow(doc, brand, fonts, contract);
    drawMetaGrid(doc, fonts, [
      { label: "Project", value: contract.project.name },
      { label: "Customer", value: contract.project.customer?.name ?? "Customer" },
      { label: "Contract Date", value: formatDocumentDate(contract.createdAt) },
      { label: "Agreed Amount", value: contract.contractAmount != null ? formatDocumentCurrency(contract.contractAmount) : "Amount unavailable" },
    ]);
    if (contract.project.siteAddress) {
      // drawMetaGrid leaves doc.x inside the right card; anchor here.
      doc.font(fonts.body).fontSize(9).fillColor(COPPERLINE_MUTED).text(`Site: ${contract.project.siteAddress}`, bounds(doc).left, doc.y);
      doc.fillColor(COPPERLINE_INK);
      doc.moveDown(0.6);
    }
    drawDatumNavigation(doc, fonts, contract);
    drawScopeAndFinancial(doc, fonts, contract);
    drawPaymentSchedule(doc, fonts, contract);
    drawTermsAndAction(doc, fonts, contract);
    drawSignatureBlocks(doc, brand, fonts, contract);
    drawTrustFooter(doc, brand, fonts);

    stampPageNumbers(doc, fonts);
    doc.end();
  });
}

function drawContractHeader(doc: any, brand: DocumentFrameBrand, fonts: CopperlineFonts, logoImage?: Buffer | null): void {
  const contact = [brand.phone, brand.email, brand.websiteUrl].filter(Boolean).join("   •   ");
  doc.save();
  doc.roundedRect(50, 38, doc.page.width - 100, 74, 14).fill(brand.colors.primary);
  doc.restore();
  drawValidatedPdfLogo(doc, logoImage, { x: doc.page.width - 116, y: 49, width: 50, height: 50 });
  const headerForeground = getHeaderForeground(brand.colors.primary);
  doc.fillColor(headerForeground).font(fonts.displayBold).fontSize(20).text(brand.companyName, 66, 54, { width: 300 });
  if (brand.tagline) doc.font(fonts.body).fontSize(9).text(brand.tagline, 66, 80, { width: 300 });
  if (contact) doc.font(fonts.body).fontSize(8).text(contact, 66, 96, { width: doc.page.width - 132 });
  doc.moveDown(0.5);
  doc.font(fonts.body).fontSize(14).fillColor(brand.colors.accent);
  doc.y = 132;
}

/** Document title row with status (contract body `430:5041`). */
function drawTitleRow(doc: any, brand: DocumentFrameBrand, fonts: CopperlineFonts, contract: ContractForPdf): void {
  const { left, right } = bounds(doc);
  const y = doc.y;
  doc.font(fonts.displayBold).fontSize(14).fillColor(readableAccentTitleColor(brand.colors.accent)).text("Contract", left, y, { align: "left" });
  doc
    .font(fonts.bodyBold)
    .fontSize(11)
    .fillColor(COPPERLINE_MUTED)
    .text(formatDocumentStatus(contract.status), left, y, { align: "right", width: right - left });
  doc.fillColor(COPPERLINE_INK);
  doc.y = y + 22;
  doc.moveDown(0.8);
}

/**
 * Datum Navigation stage line (contract body `425:45419`): the contract
 * lifecycle derived from its status. Signed and voided are terminal;
 * anything else is pending signature.
 */
function drawDatumNavigation(doc: any, fonts: CopperlineFonts, contract: ContractForPdf): void {
  const status = contract.status;
  if (status === "voided") {
    drawStageLine(doc, fonts, ["Created", "Pending signature", "Voided"], 2);
    return;
  }
  drawStageLine(doc, fonts, ["Created", "Pending signature", "Signed"], status === "signed" ? 2 : 1);
}

/**
 * Scope and price (contract body `425:45480`): the scope text with the
 * Financial section beside it. The financial panel is fixed-height, so
 * the section ends below whichever column is taller.
 */
function drawScopeAndFinancial(doc: any, fonts: CopperlineFonts, contract: ContractForPdf): void {
  const { left, right } = bounds(doc);
  const gap = 12;
  const scopeWidth = Math.floor((right - left - gap) * 0.62);
  const financialX = left + scopeWidth + gap;
  const financialWidth = right - financialX;
  const scopeText = contract.scopeOfWork?.trim() || "Scope of work to be finalized.";
  const scopeHeight =
    doc.font(fonts.displayBold).fontSize(12).heightOfString("Scope of work") +
    14 +
    doc.font(fonts.body).fontSize(10).heightOfString(scopeText, { width: scopeWidth, lineGap: 3 });
  const financialHeight = 96;
  const blockHeight = Math.max(scopeHeight, financialHeight);
  ensureSpace(doc, blockHeight + 16);
  const top = doc.y;
  const startPage = doc.page;

  // Scope column.
  doc.font(fonts.displayBold).fontSize(12).fillColor(COPPERLINE_INK).text("Scope of work", left, top, { width: scopeWidth });
  doc.font(fonts.body).fontSize(10).fillColor(COPPERLINE_INK).text(scopeText, left, top + 22, { width: scopeWidth, lineGap: 3 });
  const scopeEndY = doc.y;

  // Financial column.
  doc.save();
  doc.roundedRect(financialX, top, financialWidth, financialHeight, 14).fill("#f8fafc");
  doc.roundedRect(financialX, top, financialWidth, financialHeight, 14).stroke("#cbd5e1");
  doc.restore();
  doc.font(fonts.displayBold).fontSize(9).fillColor("#c2410c").text("FINANCIAL", financialX + 14, top + 12, { characterSpacing: 1.3 });
  doc
    .font(fonts.bodyBold)
    .fontSize(16)
    .fillColor(COPPERLINE_INK)
    .text(
      contract.contractAmount != null ? formatDocumentCurrency(contract.contractAmount) : "Amount unavailable",
      financialX + 14,
      top + 34,
      { width: financialWidth - 28 },
    );
  doc
    .font(fonts.body)
    .fontSize(9)
    .fillColor(COPPERLINE_MUTED)
    .text("Agreed amount", financialX + 14, top + 66, { width: financialWidth - 28 });

  doc.fillColor(COPPERLINE_INK);
  // A long scope flows across pages: continue after the scope text. A
  // short scope stays on the first page: continue below the taller of
  // the scope text and the financial panel.
  doc.y = (doc.page === startPage ? Math.max(scopeEndY, top + financialHeight) : scopeEndY) + 12;
}

/**
 * Payment schedule (S102): the milestone snapshot frozen at contract
 * creation, rendered whole-dollar like the proposal/portal customer
 * surfaces (2026-12-21 decision; cent-exact ledger stays API-side).
 * Absent snapshot (legacy contract) renders nothing — no invented rows.
 */
function drawPaymentSchedule(doc: any, fonts: CopperlineFonts, contract: ContractForPdf): void {
  const milestones = contract.paymentMilestones ?? [];
  const note = contract.paymentTermsNote?.trim() ? contract.paymentTermsNote.trim() : null;
  if (milestones.length === 0 && !note) return;
  drawSectionHeading(doc, fonts, "Payment schedule", 60);
  const { left, right } = bounds(doc);
  for (const milestone of milestones) {
    const amount =
      milestone.amountCents !== null
        ? `$${(Math.sign(milestone.amountCents) * Math.floor((Math.abs(milestone.amountCents) + 50) / 100)).toLocaleString("en-US")}`
        : `${milestone.amountPercent ?? 0}%`;
    const due = milestone.dueTrigger
      ? ` (${milestone.dueTrigger.replaceAll("_", " ")}${milestone.dueDate ? ` ${milestone.dueDate}` : ""})`
      : "";
    const labelText = `${milestone.label.replace(/\s+/g, " ").trim()}${due}`;
    const labelWidth = right - left - 110;
    doc.font(fonts.body).fontSize(10);
    const labelHeight = doc.heightOfString(labelText, { width: labelWidth });
    const rowHeight = Math.max(labelHeight, 16);
    ensureSpace(doc, rowHeight + 6);
    const y = doc.y;
    doc.font(fonts.body).fontSize(10).fillColor(COPPERLINE_INK).text(labelText, left, y, { width: labelWidth });
    const labelEndY = doc.y;
    doc.font(fonts.bodyBold).fontSize(10).fillColor(COPPERLINE_INK).text(amount, left, y, { align: "right", width: right - left });
    doc.y = Math.max(labelEndY, y + rowHeight);
    doc.moveDown(0.3);
  }
  if (note) {
    doc.font(fonts.body).fontSize(10).fillColor(COPPERLINE_MUTED).text(note, left, doc.y, { lineGap: 3 });
    doc.fillColor(COPPERLINE_INK);
  }
  doc.moveDown(1);
}

/**
 * Terms and decision (contract body `425:45492`): the terms text, then
 * the Customer-action panel. Stacked rather than side-by-side columns:
 * terms text can run for pages, and a side column would strand the
 * action panel on the first page while terms flow on.
 */
function drawTermsAndAction(doc: any, fonts: CopperlineFonts, contract: ContractForPdf): void {
  drawSectionHeading(doc, fonts, "Terms", 60);
  doc.font(fonts.body).fontSize(10).fillColor(COPPERLINE_INK).text(contract.termsText?.trim() || "Terms unavailable.", bounds(doc).left, doc.y, { lineGap: 3 });
  doc.moveDown(1);

  const action =
    contract.status === "signed"
      ? "Signed — no further action required. Keep this contract with the project record."
      : contract.status === "voided"
        ? "This contract has been voided. No signature is required."
        : "Please review and sign this contract. Your signature confirms the scope, terms, and agreed amount.";
  const { left, right } = bounds(doc);
  ensureSpace(doc, 76);
  const y = doc.y;
  doc.save();
  doc.roundedRect(left, y, right - left, 64, 14).fill("#fff7ed");
  doc.roundedRect(left, y, right - left, 64, 14).stroke("#fdba74");
  doc.restore();
  doc.font(fonts.displayBold).fontSize(9).fillColor("#c2410c").text("CUSTOMER ACTION", left + 14, y + 12, { characterSpacing: 1.3 });
  doc.font(fonts.body).fontSize(10).fillColor(COPPERLINE_INK).text(action, left + 14, y + 32, { width: right - left - 28 });
  doc.fillColor(COPPERLINE_INK);
  doc.y = y + 80;
}

/**
 * Two side-by-side signature blocks (contract body `425:45385`):
 * contractor + customer. NO SPLIT: the whole block is kept together
 * (F9-G7); the proposal acceptance block already had this guard.
 */
function drawSignatureBlocks(doc: any, brand: DocumentFrameBrand, fonts: CopperlineFonts, contract: ContractForPdf): void {
  const { left, right } = bounds(doc);
  const gap = 12;
  const blockWidth = (right - left - gap) / 2;
  const blockHeight = 92;
  // KEEP + NO SPLIT: heading and both blocks stay on one page.
  ensureSpace(doc, 24 + blockHeight);
  drawSectionHeading(doc, fonts, "Signatures", 40);
  const top = doc.y;
  drawOneSignatureBlock(doc, fonts, left, top, blockWidth, blockHeight, `Contractor — ${brand.companyName}`, null, null);
  const customerName = contract.project.customer?.name ?? "Customer";
  if (contract.status === "signed" && contract.signerName && contract.signedAt) {
    drawOneSignatureBlock(doc, fonts, left + blockWidth + gap, top, blockWidth, blockHeight, `Customer — ${customerName}`, contract.signerName, contract.signedAt);
  } else {
    drawOneSignatureBlock(doc, fonts, left + blockWidth + gap, top, blockWidth, blockHeight, `Customer — ${customerName}`, null, null);
  }
  doc.fillColor(COPPERLINE_INK);
  doc.y = top + blockHeight + 12;
}

function drawOneSignatureBlock(
  doc: any,
  fonts: CopperlineFonts,
  x: number,
  y: number,
  width: number,
  height: number,
  title: string,
  signerName: string | null,
  signedAt: Date | null,
): void {
  doc.save();
  doc.roundedRect(x, y, width, height, 14).stroke("#cbd5e1");
  doc.restore();
  doc.font(fonts.displayBold).fontSize(9).fillColor("#c2410c").text(title.toUpperCase(), x + 14, y + 12, { characterSpacing: 1.1, width: width - 28 });
  if (signerName && signedAt) {
    doc.font(fonts.body).fontSize(10).fillColor(COPPERLINE_INK);
    doc.text(`Signed by: ${signerName}`, x + 14, y + 36, { width: width - 28 });
    doc.text(`Signed on: ${formatDocumentDate(signedAt)}`, x + 14, y + 54, { width: width - 28 });
  } else {
    doc.font(fonts.body).fontSize(10).fillColor(COPPERLINE_INK);
    doc.text("Signature: ____________________________", x + 14, y + 40, { width: width - 28 });
    doc.text("Date: ____________________________", x + 14, y + 62, { width: width - 28 });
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

function getHeaderForeground(color: string): string {
  const match = /^#([0-9a-f]{6})$/i.exec(color);
  if (!match) return "white";
  const red = Number.parseInt(match[1].slice(0, 2), 16);
  const green = Number.parseInt(match[1].slice(2, 4), 16);
  const blue = Number.parseInt(match[1].slice(4, 6), 16);
  return (red * 299 + green * 587 + blue * 114) / 1000 >= 150 ? COPPERLINE_INK : "white";
}
