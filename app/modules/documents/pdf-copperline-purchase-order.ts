/**
 * Copperline Purchase Order — DARK, pure renderer (Dec 30, 2026).
 *
 * The last TARGET document type in the Copperline family (Figma Portal
 * page, PO frames 397:157-159 + 400:1285-1286): a vendor-facing order
 * commitment. Renderer only — no route, no send path, no persistence, no
 * PO model, no flag enablement, no money movement. Callers pass plain
 * data and get PDF bytes. Wiring this to a route, a vendor, or a send
 * path is a separate gated step.
 *
 * Style (Billy Dec 26): print-friendly white page, header/line color from
 * Settings (default copper #C98460, accent bar + derived tint, never a
 * large dark fill). Cover default OFF (vendor doc, like Change Order),
 * opt-in with a {projectId, fileId} picture ref only.
 *
 * Logo (#870): bytes only, resolved by the caller from the tenant storage
 * reference. This module never fetches a user-supplied URL — no option
 * type here has a URL field. Missing/invalid bytes (incl. SVG, rejected
 * for PDF v1) fall back to the company name / house sketch.
 *
 * Money: cent-exact everywhere (invoice/money-family rule, Dec 21) — a
 * PO is an order commitment to a supplier, not a proposal, so nothing
 * rounds to whole dollars. Amounts parse to integer cents; the subtotal
 * is the exact sum of visible lines and renders only when every visible
 * line carries an amount; the total is subtotal + tax + freight −
 * discount and renders only when every component is supplied. Any absent
 * amount renders "Amount unavailable", never an invented $0.
 *
 * D2: a line resting on unverified/stale reference data carries the
 * verbatim label beside it (label, never block).
 *
 * Remove-entirely: any line with disposition "removed" is filtered before
 * rendering — absent from the table, the counts, and every total.
 *
 * Terms: configured text only, else the gated labelled placeholder
 * (resolveCopperlineTerms pattern); nothing is hardcoded — in particular
 * no vendor instructions are invented. The "PO number on invoices /
 * packing slips" footer note renders only when terms are supplied.
 */
import { loadPDFDocument } from "./pdfkit-loader";
import {
  formatDocumentDate,
  formatDocumentStatus,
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
import { formatCents, parseMoneyToCents } from "./pdf-copperline-money";
import {
  resolveCopperlineTerms,
  type CopperlineRemainingBrand,
  type CopperlineTermsConfig,
} from "./pdf-copperline-remaining";

export interface PurchaseOrderOptions {
  brand: CopperlineRemainingBrand;
  /** Logo bytes from the tenant storage reference (#870). Never a URL. */
  logoImage?: Buffer | null;
  /** Cover page; default OFF (vendor doc), opt-in. */
  includeCover?: boolean;
  /** Cover picture bytes resolved from storage via coverImageRef. */
  coverImage?: Buffer | null;
  coverImageRef?: CopperlineCoverImageRef | null;
  terms?: CopperlineTermsConfig | null;
}

export interface PurchaseOrderLine {
  sku?: string | null;
  description: string;
  quantity?: number | null;
  unitOfMeasure?: string | null;
  /** Cent-exact; line amount = supplied lineAmount, else quantity × unitPrice. */
  unitPrice?: number | string | null;
  lineAmount?: number | string | null;
  disposition?: "included" | "removed";
  unverified?: boolean;
  claimLabel?: string | null;
}

export interface PurchaseOrderInput {
  poNumber?: number | string | null;
  status?: string | null;
  orderDate?: Date | null;
  requiredDate?: Date | null;
  vendor: {
    name: string;
    contactLines?: string[];
    /** Vendor account reference, exactly as supplied. */
    accountRef?: string | null;
  };
  shipTo: {
    name: string;
    addressLines?: string[];
    siteContact?: string | null;
  };
  projectName?: string | null;
  projectRef?: string | null;
  /** Buyer / authorized-by name, exactly as supplied. */
  buyer?: string | null;
  paymentTerms?: string | null;
  deliveryTerms?: string | null;
  deliveryMethod?: string | null;
  lines: PurchaseOrderLine[];
  taxAmount?: number | string | null;
  freightAmount?: number | string | null;
  discountAmount?: number | string | null;
  notes?: string | null;
}

/** Numeric unit price, or null when absent/blank/non-finite (never $0). */
function parseUnitPrice(value: number | string | null | undefined): number | null {
  if (value == null) return null;
  // Number("") and Number(" ") are 0 — a blank price is absent, not free.
  if (typeof value === "string" && value.trim() === "") return null;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

/** Quantity display at supplied precision (0.125 stays 0.125, not 0.13). */
function formatQuantity(value: number): string {
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 6 }).format(value);
}

/** Exact decimal parts of a finite number/string, or null when unparseable. */
function decimalParts(value: number | string): { digits: bigint; scale: number } | null {
  const text = String(value).trim();
  const match = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(text);
  if (!match || (match[2] === "" && !match[3])) return null;
  const fraction = match[3] ?? "";
  let digits = BigInt((match[2] || "0") + fraction);
  let scale = fraction.length - Number(match[4] ?? 0);
  if (scale < 0) {
    digits *= 10n ** BigInt(-scale);
    scale = 0;
  }
  return { digits: match[1] === "-" ? -digits : digits, scale };
}

/**
 * quantity × unitPrice in integer cents, decimal-safe: binary floats put
 * exact half-cents below the boundary (0.5 × $0.29 = 14.4999…¢ → $0.14,
 * not $0.15), so multiply BigInt-scaled decimals and round half-up once.
 */
function quantityTimesPriceCents(quantity: number, unitPrice: number | string): number | null {
  const q = decimalParts(quantity);
  const p = decimalParts(unitPrice);
  if (!q || !p) return null;
  const product = q.digits * p.digits; // dollars × 10^(q.scale + p.scale)
  const scale = q.scale + p.scale;
  if (scale <= 2) return Number(product * 10n ** BigInt(2 - scale));
  const divisor = 10n ** BigInt(scale - 2);
  const negative = product < 0n;
  const abs = negative ? -product : product;
  const cents = (abs + divisor / 2n) / divisor;
  return Number(negative ? -cents : cents);
}

/** Line amount in integer cents, or null when not fully priced. */
function lineAmountCents(line: PurchaseOrderLine): number | null {
  const supplied = parseMoneyToCents(line.lineAmount);
  if (supplied !== null) return supplied;
  // Multiply at full precision, round once to cents: sub-cent unit prices
  // (e.g. per-pound material) must not lose precision before the multiply.
  if (parseUnitPrice(line.unitPrice) === null) return null;
  if (line.quantity == null || !Number.isFinite(line.quantity)) return null;
  return quantityTimesPriceCents(line.quantity, line.unitPrice as number | string);
}

/** Unit price display: cent-exact, keeping sub-cent precision when supplied. */
function formatUnitPrice(value: number | string | null | undefined): string {
  const numeric = parseUnitPrice(value);
  if (numeric === null) return "—";
  const cents = Math.round(numeric * 100);
  if (Math.abs(numeric * 100 - cents) < 1e-9) return formatCents(cents);
  return new Intl.NumberFormat("en-US", {
    style: "currency", currency: "USD",
    minimumFractionDigits: 2, maximumFractionDigits: 4,
  }).format(numeric);
}

function drawHeader(
  doc: any,
  fonts: CopperlineFonts,
  opts: PurchaseOrderOptions,
): void {
  drawCopperlinePrintHeader(doc, fonts, {
    companyName: opts.brand.companyName,
    subtitle: "PURCHASE ORDER",
    contact: (opts.brand.contactLines ?? []).filter(Boolean).join("   •   ") || null,
    accent: copperlineAccentOrDefault(opts.brand.accent).accent,
    logoImage: opts.logoImage,
  });
}

function drawParagraph(doc: any, fonts: CopperlineFonts, text: string, muted = false): void {
  const { left, right } = bounds(doc);
  ensureSpace(doc, 28);
  doc.font(fonts.body).fontSize(10)
    .fillColor(muted ? COPPERLINE_MUTED : COPPERLINE_INK)
    .text(text, left, doc.y, { width: right - left });
  doc.fillColor(COPPERLINE_INK);
  doc.x = left;
  doc.moveDown(0.5);
}

/** Two side-by-side labelled blocks (Vendor / Ship To). */
function drawPartyBlocks(
  doc: any,
  fonts: CopperlineFonts,
  accent: CopperlineAccent,
  blocks: Array<{ label: string; lines: string[] }>,
): void {
  const { left, right } = bounds(doc);
  const colWidth = (right - left - 24) / 2;
  const heights = blocks.map((block) =>
    block.lines.reduce(
      (sum, line, index) =>
        sum + doc.font(index === 0 ? fonts.bodyBold : fonts.body)
          .fontSize(index === 0 ? 11 : 10)
          .heightOfString(line, { width: colWidth }) + 3,
      0,
    ),
  );
  ensureSpace(doc, Math.max(...heights) + 30);
  const top = doc.y;
  blocks.forEach((block, column) => {
    const x = left + column * (colWidth + 24);
    doc.font(fonts.bodyBold).fontSize(8.5).fillColor(accent.accent)
      .text(block.label.toUpperCase(), x, top, { width: colWidth, characterSpacing: 1.2 });
    let y = top + 16;
    block.lines.forEach((line, index) => {
      doc.font(index === 0 ? fonts.bodyBold : fonts.body)
        .fontSize(index === 0 ? 11 : 10)
        .fillColor(index === 0 ? COPPERLINE_INK : COPPERLINE_MUTED)
        .text(line, x, y, { width: colWidth });
      y = doc.y + 3;
    });
  });
  doc.fillColor(COPPERLINE_INK);
  doc.x = left;
  doc.y = top + 16 + Math.max(...heights) + 10;
}

function drawD2(doc: any, fonts: CopperlineFonts, line: PurchaseOrderLine): void {
  const label = line.unverified ? COPPERLINE_UNVERIFIED_LABEL : copperlineD2Label(line.claimLabel);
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
  ensureSpace(doc, 44 + 52);
  drawSectionHeading(doc, fonts, "Sign-off", 40, accentColor);
  const colWidth = (right - left - 24) / 2;
  const y = doc.y;
  labels.forEach((label, index) => {
    const x = left + index * (colWidth + 24);
    doc.save();
    doc.strokeColor(COPPERLINE_MUTED).lineWidth(0.5).moveTo(x, y + 26).lineTo(x + colWidth, y + 26).stroke();
    doc.restore();
    doc.font(fonts.body).fontSize(8.5).fillColor(COPPERLINE_MUTED)
      .text(`${label} — signature / date`, x, y + 30, { width: colWidth });
  });
  doc.fillColor(COPPERLINE_INK);
  doc.x = left;
  doc.y = y + 52;
}

export function renderPurchaseOrderPdf(
  input: PurchaseOrderInput,
  opts: PurchaseOrderOptions,
): Promise<Buffer> {
  const lines = input.lines.filter((line) => line.disposition !== "removed");
  const lineCents = lines.map(lineAmountCents);
  const subtotalCents =
    lines.length > 0 && lineCents.every((cents) => cents !== null)
      ? lineCents.reduce((sum, cents) => sum + (cents as number), 0)
      : null;
  const taxCents = parseMoneyToCents(input.taxAmount);
  const freightCents = parseMoneyToCents(input.freightAmount);
  const discountCents = parseMoneyToCents(input.discountAmount);
  const totalCents =
    subtotalCents !== null && taxCents !== null && freightCents !== null && discountCents !== null
      ? subtotalCents + taxCents + freightCents - discountCents
      : null;
  const terms = resolveCopperlineTerms(opts.terms);
  const title = input.poNumber != null ? `Purchase Order #${input.poNumber}` : "Purchase Order";

  return (async () => {
    const PDFDocument = await loadPDFDocument();
    return new Promise<Buffer>((resolve, reject) => {
      const doc = new PDFDocument({ margin: COPPERLINE_MARGIN, size: "LETTER", bufferPages: true });
      const chunks: Buffer[] = [];
      doc.on("data", (chunk: Buffer) => chunks.push(chunk));
      doc.on("end", () => resolve(Buffer.concat(chunks)));
      doc.on("error", reject);
      const fonts = registerCopperlineFonts(doc);
      const accent = copperlineAccentOrDefault(opts.brand.accent);
      // Header repeats on content pages only: register after the cover so a
      // cover page never carries the print header.
      const drewCover = drawCopperlineCover(doc, fonts, {
        includeCover: opts.includeCover ?? false,
        jobName: input.projectName ?? title,
        jobNumber: input.poNumber != null ? `PO #${input.poNumber}` : null,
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
      repeatHeaderOnNewPages(doc, () => drawHeader(doc, fonts, opts));
      drawHeader(doc, fonts, opts);

      const { left, right } = bounds(doc);
      const titleY = doc.y;
      doc.font(fonts.displayBold).fontSize(16).fillColor(COPPERLINE_INK)
        .text(title, left, titleY, { width: right - left - 140 });
      const titleBottom = doc.y;
      if (input.status) {
        doc.font(fonts.bodyBold).fontSize(10).fillColor(COPPERLINE_MUTED)
          .text(formatDocumentStatus(input.status), left, titleY + 3, { align: "right", width: right - left });
      }
      doc.y = Math.max(titleBottom, doc.y, titleY + 22);
      doc.fillColor(COPPERLINE_INK);
      doc.x = left;
      doc.moveDown(0.6);

      drawPartyBlocks(doc, fonts, accent, [
        {
          label: "Vendor",
          lines: [
            input.vendor.name,
            ...(input.vendor.contactLines ?? []).filter(Boolean),
            ...(input.vendor.accountRef ? [`Account: ${input.vendor.accountRef}`] : []),
          ],
        },
        {
          label: "Ship To",
          lines: [
            input.shipTo.name,
            ...(input.shipTo.addressLines ?? []).filter(Boolean),
            ...(input.shipTo.siteContact ? [`Site contact: ${input.shipTo.siteContact}`] : []),
          ],
        },
      ]);

      drawMetaGrid(doc, fonts, [
        { label: "Order Date", value: formatDocumentDate(input.orderDate) },
        { label: "Required Date", value: formatDocumentDate(input.requiredDate) },
        {
          label: "Project",
          value: [input.projectName, input.projectRef].filter(Boolean).join(" — ") || "Project not recorded",
        },
        { label: "Buyer", value: input.buyer ?? "Buyer not recorded" },
        { label: "Payment Terms", value: input.paymentTerms ?? "Not recorded" },
        {
          label: "Delivery",
          value: [input.deliveryMethod, input.deliveryTerms].filter(Boolean).join(" — ") || "Not recorded",
        },
      ]);

      // Line table: accent header bar (old-estimate style).
      ensureSpace(doc, 30);
      const barY = doc.y;
      doc.save();
      doc.rect(left, barY, right - left, 20).fill(accent.accent);
      doc.restore();
      const columns: Array<{ label: string; x: number; width: number; align?: "left" | "right" }> = [
        { label: "Item", x: left + 8, width: 222 },
        { label: "Quantity", x: left + 240, width: 70 },
        { label: "Unit Price", x: left + 320, width: 80 },
        { label: "Amount", x: right - 88, width: 80, align: "right" },
      ];
      for (const col of columns) {
        doc.font(fonts.bodyBold).fontSize(8.5).fillColor(accent.textOnAccent)
          .text(col.label, col.x, barY + 5.5, { width: col.width, align: col.align ?? "left" });
      }
      doc.fillColor(COPPERLINE_INK);
      doc.x = left;
      doc.y = barY + 26;

      if (lines.length === 0) drawParagraph(doc, fonts, "No order lines recorded.", true);
      lines.forEach((line, index) => {
        const heading = line.sku ? `${line.sku} — ${line.description}` : line.description;
        const headingHeight = doc.font(fonts.bodyBold).fontSize(10.5)
          .heightOfString(heading, { width: 232 });
        ensureSpace(doc, Math.max(40, headingHeight + 24));
        const y = doc.y;
        doc.font(fonts.bodyBold).fontSize(10.5).fillColor(COPPERLINE_INK)
          .text(heading, left, y, { width: 232 });
        let rowBottom = doc.y;
        doc.font(fonts.body).fontSize(10)
          .text(line.quantity == null ? "—"
            : `${formatQuantity(line.quantity)}${line.unitOfMeasure ? ` ${line.unitOfMeasure}` : ""}`,
            left + 240, y, { width: 70 });
        rowBottom = Math.max(rowBottom, doc.y);
        doc.text(formatUnitPrice(line.unitPrice), left + 320, y, { width: 80 });
        rowBottom = Math.max(rowBottom, doc.y);
        doc.font(fonts.bodyBold)
          .text(formatCents(lineCents[index]), right - 88, y, { width: 80, align: "right" });
        doc.y = Math.max(rowBottom, doc.y, y + 16);
        doc.x = left;
        drawD2(doc, fonts, line);
        drawRowRule(doc);
      });

      drawFinancialSummary(doc, fonts, [
        { label: "SUBTOTAL", amount: formatCents(subtotalCents) },
        { label: "TAX", amount: formatCents(taxCents) },
        { label: "FREIGHT", amount: formatCents(freightCents) },
        { label: "DISCOUNT", amount: discountCents === null ? formatCents(null) : `(${formatCents(discountCents)})` },
        { label: "TOTAL", amount: formatCents(totalCents), emphasized: true },
      ]);

      if (input.notes) {
        drawSectionHeading(doc, fonts, "Notes", 24, accent.accent);
        drawParagraph(doc, fonts, input.notes);
      }
      if (terms) {
        drawSectionHeading(doc, fonts, "Terms", 24, accent.accent);
        drawParagraph(doc, fonts, terms);
        // Vendor instruction only alongside configured terms text (the
        // gated placeholder does not count) — never invented.
        if (input.poNumber != null && opts.terms?.text?.trim()) {
          drawParagraph(doc, fonts,
            `Reference Purchase Order #${input.poNumber} on all invoices and packing slips.`, true);
        }
      }
      drawSignatureBlock(doc, fonts, ["Authorized by", "Vendor acknowledgement"], accent.accent);
      stampPageNumbers(doc, fonts);
      doc.end();
    });
  })();
}
