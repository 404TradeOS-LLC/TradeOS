import { loadPDFDocument } from "../documents/pdfkit-loader";
import {
  drawDocumentEstimator,
  resolveDocumentEstimator,
  type DocumentEstimatorInput,
} from "../documents/estimator";
import type { DocumentFrameBrand } from "../documents/frame";
import { formatDocumentDate, formatDocumentStatus, formatDocumentWholeDollars } from "../documents/format";
import {
  COPPERLINE_INK,
  COPPERLINE_MUTED,
  bounds,
  copperlineD2Label,
  drawCopperlinePrintHeader,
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

export async function renderContractPdf(
  contract: ContractForPdf,
  opts: {
    brand: DocumentFrameBrand;
    logoImage?: Buffer | null;
    /**
     * Frozen claim tag for the agreed amount, when the caller knows the
     * amount rests on unverified/stale reference data. Absent = no label
     * is invented; present = the verbatim D2 label prints with the amount.
     */
    amountClaimLabel?: string | null;
    /**
     * D10 estimator hybrid: per-document override (null suppresses).
     * `frozenEstimator` is the value frozen in the contract snapshot at
     * creation and outranks the override; the Settings default rides
     * `brand.estimatorDefault`. All absent = no Estimator block.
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
    repeatHeaderOnNewPages(doc, () => drawContractHeader(doc, brand, fonts, opts.logoImage));

    drawContractHeader(doc, brand, fonts, opts.logoImage);
    drawTitleRow(doc, brand, fonts, contract);
    drawMetaGrid(doc, fonts, [
      { label: "Project", value: contract.project.name },
      { label: "Customer", value: contract.project.customer?.name ?? "Customer" },
      { label: "Contract Date", value: formatDocumentDate(contract.createdAt) },
      { label: "Agreed Amount", value: contract.contractAmount != null ? formatDocumentWholeDollars(contract.contractAmount) : "Amount unavailable" },
    ]);
    if (contract.project.siteAddress) {
      // drawMetaGrid leaves doc.x inside the right card; anchor here.
      doc.font(fonts.body).fontSize(9).fillColor(COPPERLINE_MUTED).text(`Site: ${contract.project.siteAddress}`, bounds(doc).left, doc.y);
      doc.fillColor(COPPERLINE_INK);
      doc.moveDown(0.6);
    }
    drawDatumNavigation(doc, fonts, contract);
    drawScopeAndFinancial(doc, fonts, contract, opts.amountClaimLabel);
    drawPaymentSchedule(doc, fonts, contract, brand.colors.accent);
    drawTermsAndAction(doc, fonts, contract, brand.colors.accent);
    drawDocumentEstimator(doc, fonts, resolveDocumentEstimator({
      frozen: opts.frozenEstimator,
      override: opts.estimator,
      settingsDefault: brand.estimatorDefault,
    }), brand.colors.accent);
    drawSignatureBlocks(doc, brand, fonts, contract);
    drawTrustFooter(doc, brand, fonts);

    stampPageNumbers(doc, fonts);
    doc.end();
  });
}

function drawContractHeader(doc: any, brand: DocumentFrameBrand, fonts: CopperlineFonts, logoImage?: Buffer | null): void {
  const contact = [brand.phone, brand.email, brand.websiteUrl].filter(Boolean).join("   •   ");
  drawCopperlinePrintHeader(doc, fonts, {
    companyName: brand.companyName,
    subtitle: brand.tagline || null,
    contact: contact || null,
    accent: brand.colors.accent,
    logoImage,
  });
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
function drawScopeAndFinancial(doc: any, fonts: CopperlineFonts, contract: ContractForPdf, amountClaimLabel?: string | null): void {
  const { left, right } = bounds(doc);
  const gap = 12;
  const scopeWidth = Math.floor((right - left - gap) * 0.62);
  const financialX = left + scopeWidth + gap;
  const financialWidth = right - financialX;
  // No supplied scope: the column carries no placeholder text (Dec 27).
  const scopeText = contract.scopeOfWork?.trim() || "";
  const scopeHeight =
    doc.font(fonts.displayBold).fontSize(12).heightOfString("Scope of work") +
    14 +
    doc.font(fonts.body).fontSize(10).heightOfString(scopeText, { width: scopeWidth, lineGap: 3 });
  const d2Label = copperlineD2Label(amountClaimLabel);
  const financialHeight = d2Label ? 124 : 96;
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
      contract.contractAmount != null ? formatDocumentWholeDollars(contract.contractAmount) : "Amount unavailable",
      financialX + 14,
      top + 34,
      { width: financialWidth - 28 },
    );
  doc
    .font(fonts.body)
    .fontSize(9)
    .fillColor(COPPERLINE_MUTED)
    .text("Agreed amount", financialX + 14, top + 66, { width: financialWidth - 28 });
  if (d2Label) {
    doc
      .font(fonts.body)
      .fontSize(8.5)
      .fillColor(COPPERLINE_MUTED)
      .text(d2Label, financialX + 14, top + 84, { width: financialWidth - 28 });
  }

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
function drawPaymentSchedule(doc: any, fonts: CopperlineFonts, contract: ContractForPdf, accentColor?: string | null): void {
  const milestones = contract.paymentMilestones ?? [];
  const note = contract.paymentTermsNote?.trim() ? contract.paymentTermsNote.trim() : null;
  if (milestones.length === 0 && !note) return;
  drawSectionHeading(doc, fonts, "Payment schedule", 60, accentColor);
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
function drawTermsAndAction(doc: any, fonts: CopperlineFonts, contract: ContractForPdf, accentColor?: string | null): void {
  // Contract terms are real contract body and render verbatim when
  // supplied; an empty terms text renders no section at all rather
  // than a "Terms unavailable." placeholder (Dec 27).
  const termsText = contract.termsText?.trim();
  if (termsText) {
    drawSectionHeading(doc, fonts, "Terms", 60, accentColor);
    doc.font(fonts.body).fontSize(10).fillColor(COPPERLINE_INK).text(termsText, bounds(doc).left, doc.y, { lineGap: 3 });
    doc.moveDown(1);
  }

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
  drawSectionHeading(doc, fonts, "Signatures", 40, brand.colors.accent);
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
