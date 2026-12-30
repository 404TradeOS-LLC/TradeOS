import { loadPDFDocument } from "../documents/pdfkit-loader";
import {
  drawDocumentEstimator,
  resolveDocumentEstimator,
  type DocumentEstimatorInput,
} from "../documents/estimator";
import { drawValidatedPdfLogo, isDecodablePngImage, validatePdfLogoBytes } from "../documents/pdf-logo";
import { prisma } from "../../db/client";
import { ApiError } from "../../backend/middleware/errorHandler";
import { getDocumentBrand, resolveIncludeCover } from "../documents/branding";
import { loadOrganizationPdfLogo } from "../documents/pdf-logo-storage";
import { loadCoverImageBytes } from "../documents/pdf-cover-image-storage";
import { isValidSignatureDataUrl } from "../proposals/signatureValidation";
import { frozenSnapshotTextState, type SendSnapshot } from "../proposals/sendClaims";
import type { DocumentFrameBrand } from "../documents/frame";
import { formatDocumentCurrency, formatDocumentDate, formatDocumentNumber, formatDocumentWholeDollars } from "../documents/format";
import {
  COPPERLINE_MARGIN,
  bounds,
  copperlineD2Label,
  drawCopperlineCover,
  drawCopperlinePrintHeader,
  stripCopperlineClaimMarkers,
  drawFinancialSummary,
  drawInfoCard,
  drawLineItemTable,
  drawSectionHeading,
  ensureSpace,
  registerCopperlineFonts,
  repeatHeaderOnNewPages,
  stampPageNumbers,
  type CopperlineCoverImageRef,
  type CopperlineFonts,
} from "../documents/pdf-copperline";
import { GenerateProjectProposalInput, GenerateProposalInput, ProposalAcceptance, ProposalDocument } from "./types";

// Dec 27, 2026 (Billy): no terms section for now. Proposal PDFs render no
// Terms & Conditions section and no placeholder sections (exclusions /
// timeline / warranty / payment schedule / scope) when the underlying
// content was not supplied — a send-blocked placeholder must not render
// on a customer document. Supplied real content still renders. The
// termsAndConditions input is still accepted for API compatibility but
// is not printed until Billy reopens terms.

const BRAND = {
  ink: "#0f172a",
  muted: "#475569",
  line: "#cbd5e1",
  accent: "#c2410c",
  soft: "#fff7ed",
  panel: "#f8fafc",
};

export class ProposalGeneratorService {
  async generateProposal(input: GenerateProposalInput): Promise<ProposalDocument> {
    const estimate = await prisma.estimate.findFirst({
      where: { id: input.estimateId, orgId: input.orgId },
      include: {
        lineItems: { orderBy: { sortOrder: "asc" } },
        project: {
          include: {
            customer: true,
            organization: true,
            warrantyRecords: { orderBy: { createdAt: "asc" } },
          },
        },
      },
    });
    if (!estimate) throw new ApiError(404, `Estimate ${input.estimateId} not found`);

    const brand = await getDocumentBrand(input.orgId, input.companyName ?? estimate.project.organization?.name ?? "Your Company Name");
    // Frozen company name wins over current Brand Studio settings:
    // getDocumentBrand treats its argument as a fallback only.
    // An explicitly frozen blank/null company name suppresses the live
    // branding fallback; only an absent (legacy) field keeps it.
    const frozenCompanyName = frozenSnapshotTextState(input.verifiedSnapshot, "companyName", undefined);
    if (frozenCompanyName !== undefined) brand.companyName = frozenCompanyName ?? "";
    const logoImage = await loadOrganizationPdfLogo(input.orgId);
    // Cover picture: {projectId, fileId} only, bytes resolved from tenant
    // storage pinned to this estimate's project (#870; never a URL).
    const coverImage = input.coverImage
      ?? await loadCoverImageBytes(input.orgId, input.coverImageRef, estimate.projectId);
    const snapshot = input.verifiedSnapshot;
    const buffer = await renderEstimateProposalPdf(estimate, {
      brand,
      logoImage,
      showLineItemDetail: input.showLineItemDetail ?? false,
      includeCover: input.includeCover,
      coverImage,
      coverImageRef: input.coverImageRef,
      // No placeholder terms (Dec 27): absent/null terms render no section.
      termsAndConditions: input.termsAndConditions ?? "",
      scopeOfWork: input.scopeOfWork,
      assumptions: input.assumptions,
      exclusions: input.exclusions,
      timeline: input.timeline,
      // A frozen snapshot wins entirely — including its nulls: a price
      // added to the proposal after send must not appear until a
      // re-gated resend freezes a new snapshot.
      priceLow: snapshot ? snapshot.priceLow : input.priceLow,
      priceHigh: snapshot ? snapshot.priceHigh : input.priceHigh,
      finalPrice: snapshot ? snapshot.finalPrice : input.finalPrice,
      paymentScheduleJson: input.paymentScheduleJson,
      paymentTermsNote: input.paymentTermsNote,
      acceptance: input.acceptance,
      estimator: input.estimator,
      verifiedSnapshot: snapshot,
    });

    return {
      buffer,
      filename: `proposal-${estimate.project.name.replace(/\s+/g, "-").toLowerCase()}-v${estimate.version}.pdf`,
      contentType: "application/pdf",
    };
  }

  async generateProjectProposal(input: GenerateProjectProposalInput): Promise<ProposalDocument> {
    const proposal = await prisma.proposal.findFirst({
      where: { id: input.proposalId, project: input.orgId ? { orgId: input.orgId } : undefined },
      include: {
        project: {
          include: {
            organization: true,
            customer: true,
            warrantyRecords: { orderBy: { createdAt: "asc" } },
          },
        },
        selections: { orderBy: { sortOrder: "asc" } },
        allowances: { orderBy: { sortOrder: "asc" } },
        estimate: { include: { lineItems: { orderBy: { sortOrder: "asc" } } } },
      },
    });
    if (!proposal) throw new ApiError(404, `Proposal ${input.proposalId} not found`);

    const brand = await getDocumentBrand(input.orgId, frozenSnapshotTextState(input.verifiedSnapshot, "companyName", proposal.companyName) ?? proposal.project.organization?.name ?? "Your Company Name");
    const frozenCompanyName = frozenSnapshotTextState(input.verifiedSnapshot, "companyName", undefined);
    if (frozenCompanyName !== undefined) brand.companyName = frozenCompanyName ?? "";
    const logoImage = await loadOrganizationPdfLogo(input.orgId);
    const coverImage = input.coverImage
      ?? await loadCoverImageBytes(input.orgId, input.coverImageRef, proposal.projectId);
    // A caller-supplied schedule is the S102 frozen package (possibly []
    // for frozen-no-terms); only legacy/no-freeze renders read live terms.
    let paymentScheduleJson = input.paymentScheduleJson;
    let paymentTermsNote = input.paymentTermsNote;
    if (paymentScheduleJson === undefined) {
      const { PaymentTermsService } = await import("../payment-terms/service");
      const terms = await new PaymentTermsService().getTermsSafe(input.proposalId, input.orgId);
      paymentScheduleJson = terms
        ? terms.rows.map((row) => ({
            label: row.label,
            amountCents: row.amountCents,
            dueTrigger: row.dueTrigger,
            dueDate: row.dueDate,
            notes: row.notes ?? undefined,
          }))
        : undefined;
      paymentTermsNote = terms?.paymentTermsNote ?? null;
    }
    const buffer = await renderProjectProposalPdf(proposal, brand, logoImage, {
      verifiedSnapshot: input.verifiedSnapshot,
      paymentScheduleJson,
      paymentTermsNote,
      includeCover: input.includeCover,
      coverImage,
      coverImageRef: input.coverImageRef,
      estimator: input.estimator,
    });
    return {
      buffer,
      filename: `proposal-${proposal.project.name.replace(/\s+/g, "-").toLowerCase()}-draft.pdf`,
      contentType: "application/pdf",
    };
  }
}

interface WarrantyRecordForPdf {
  title: string;
  coverageText: string;
  startsAt: Date | null;
  endsAt: Date | null;
}

interface EstimateWithRelations {
  version: number;
  totalPrice: unknown;
  subtotalCost?: unknown;
  taxAmount?: unknown;
  discountAmount?: unknown;
  createdAt: Date;
  project: {
    name: string;
    siteAddress: string | null;
    customer: { name: string; email: string | null } | null;
    organization: { name: string; phone: string | null; email: string | null; address: string | null } | null;
    warrantyRecords?: WarrantyRecordForPdf[];
  };
  lineItems: { description: string; quantity: unknown; unitOfMeasure: string; lineCost: unknown }[];
}

interface ProposalWithRelations {
  companyName: string | null;
  scopeOfWork: string | null;
  showLineItemDetail?: boolean;
  assumptions: string | null;
  exclusions: string | null;
  timeline: string | null;
  priceLow: unknown;
  priceHigh: unknown;
  finalPrice: unknown;
  paymentScheduleJson: unknown;
  termsAndConditions: string | null;
  createdAt: Date;
  signerName: string | null;
  signerEmail: string | null;
  signatureDataUrl: string | null;
  signedAt: Date | null;
  selections?: { label: string; detail: string | null; status: string; dueDate: Date | null }[];
  allowances?: { description: string; amount: unknown }[];
  estimate?: {
    subtotalCost: unknown;
    taxAmount: unknown;
    totalPrice: unknown;
    discountAmount?: unknown;
    lineItems: { description: string; quantity: unknown; unitOfMeasure: string; lineCost: unknown }[];
  } | null;
  project: {
    name: string;
    siteAddress: string | null;
    customer: { name: string; email: string | null } | null;
    organization: { name: string; phone: string | null; email: string | null; address: string | null } | null;
    warrantyRecords?: WarrantyRecordForPdf[];
  };
}

export async function renderEstimateProposalPdf(
  estimate: EstimateWithRelations,
  opts: { brand: DocumentFrameBrand; showLineItemDetail: boolean; termsAndConditions: string; scopeOfWork?: string | null; assumptions?: string | null; exclusions?: string | null; timeline?: string | null; priceLow?: number | null; priceHigh?: number | null; finalPrice?: number | null; paymentScheduleJson?: unknown; paymentTermsNote?: string | null; logoImage?: Buffer | null; includeCover?: boolean; coverImage?: Buffer | null; coverImageRef?: CopperlineCoverImageRef | null; acceptance?: ProposalAcceptance; projectImages?: Buffer[] | null; verifiedSnapshot?: SendSnapshot; estimator?: DocumentEstimatorInput }
): Promise<Buffer> {
  const PDFDocument = await loadPDFDocument();
  return new Promise((resolve, reject) => {
    // F9-G8: 0.67 in safe margin. bufferPages: true so page numbers
    // (PAGE 01 / 03) can be stamped once the total is known (F9-G9).
    const doc = new PDFDocument({ margin: COPPERLINE_MARGIN, size: "LETTER", bufferPages: true });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const fonts = registerCopperlineFonts(doc);
    // F9-G7: the brand header repeats on every page added after the first.
    repeatHeaderOnNewPages(doc, () => drawHeader(doc, fonts, opts.brand, "Client Proposal", opts.logoImage));
    // Send-path design §5: a frozen snapshot renders its own lines
    // (with per-line labels) instead of the live estimate lines. The
    // F9 scope table renders the frozen lines below a custom scope
    // narrative when one is set, so the per-line labels always have a
    // line to attach to; the total label renders on the money panel.
    const snapshotLines = opts.verifiedSnapshot?.lines;
    const scopeLineItems = snapshotLines
      ? snapshotLines.map((li) => ({
          // D2 once: the frozen claim tag is internal syntax; paper
          // carries the verbatim D2 label only (Dec 27 pixel pass D3).
          description: paperLineDescription(li.description, li.label),
          quantity: li.quantity,
          unitOfMeasure: li.unitOfMeasure,
          lineCost: li.lineCost,
        }))
      : estimate.lineItems;

    if (!drawCoverPage(doc, fonts, opts.brand, estimate.project.name, opts)) {
      drawHeader(doc, fonts, opts.brand, "Client Proposal", opts.logoImage);
    }
    writeContactRail(doc, fonts, opts.brand);
    drawProjectMetaGrid(doc, fonts, {
      customerName: estimate.project.customer?.name ?? "Customer",
      customerEmail: estimate.project.customer?.email ?? null,
      projectName: estimate.project.name,
      projectAddress: estimate.project.siteAddress,
      dateLabel: `Issued ${formatDocumentDate(estimate.createdAt)}`,
      statusLabel: `Estimate v${estimate.version}`,
    });
    writeCaptionedProjectImage(doc, fonts, estimate.project, opts.projectImages);
    const priceRange = opts.finalPrice == null && (opts.priceLow != null || opts.priceHigh != null) ? formatPriceRange(opts.priceLow, opts.priceHigh) : null;
    const primaryPrice = opts.finalPrice != null ? formatCurrency(opts.finalPrice) : priceRange ?? "Pricing in progress";
    drawMoneyPanel(doc, fonts, {
      title: "Investment",
      primary: primaryPrice,
      secondary: opts.finalPrice != null ? "Proposal price" : priceRange ? "Proposal price range" : "Lump-sum project price",
      note: snapshotPriceNote(opts.verifiedSnapshot),
    });
    const estimateSummary = discountSummaryRows({
      subtotalCost: displayedLinesSubtotal(scopeLineItems) ?? estimate.subtotalCost,
      taxAmount: estimate.taxAmount,
      totalPrice: opts.finalPrice ?? estimate.totalPrice,
      discountAmount: estimate.discountAmount,
      snapshot: opts.verifiedSnapshot,
    });
    drawFinancialSummary(doc, fonts, [
      { label: "SUBTOTAL", amount: estimateSummary.subtotal },
      // No estimate-level allowance data exists: "—" rather than an
      // invented $0.00 (F9-G4). DISCOUNT is real when a manual
      // discount exists (Lane A) and the rows foot to TOTAL.
      { label: "ALLOWANCE", amount: "—" },
      { label: "DISCOUNT", amount: estimateSummary.discount },
      { label: "TAX", amount: estimateSummary.tax },
      { label: "TOTAL", amount: opts.finalPrice != null ? formatCurrency(opts.finalPrice) : summaryAmount(estimate.totalPrice) },
    ]);
    writeScopeSection(doc, fonts, opts.scopeOfWork, scopeLineItems, opts.showLineItemDetail);
    writePhotoBlock(doc, fonts, opts.projectImages);
    // Selections and allowances live on proposals, not estimates: the
    // estimate path has no data for the section (F9-G3, project path only).
    if (opts.assumptions?.trim()) writeTextSection(doc, fonts, "Assumptions", opts.assumptions);
    if (opts.exclusions?.trim()) writeTextSection(doc, fonts, "Exclusions", opts.exclusions);
    if (opts.timeline?.trim()) writeTextSection(doc, fonts, "Estimated Timeline", opts.timeline);
    writePaymentScheduleSection(doc, fonts, opts.paymentScheduleJson, opts.paymentTermsNote);
    writeWarrantySection(doc, fonts, estimate.project.warrantyRecords);
    writeTextSection(doc, fonts, "Pricing Notes", "This estimate is presented as a client-facing proposal and may be refined if field conditions or selections change.");
    // D10 hybrid: frozen send snapshot > per-document override >
    // Settings default (brand.estimatorDefault).
    drawDocumentEstimator(doc, fonts, resolveDocumentEstimator({
      frozen: opts.verifiedSnapshot?.estimator,
      override: opts.estimator,
      settingsDefault: opts.brand.estimatorDefault,
    }), opts.brand.colors.accent);
    writeAcceptanceBlock(doc, fonts, opts.acceptance);
    drawTrustFooter(doc, fonts, opts.brand);
    stampPageNumbers(doc, fonts);
    doc.end();
  });
}

function formatPriceRange(low: number | null | undefined, high: number | null | undefined): string {
  const lowValue = low ?? high;
  const highValue = high ?? low;
  if (lowValue == null && highValue == null) return formatCurrency(0);
  if (lowValue == null || highValue == null || lowValue === highValue) return formatCurrency(lowValue ?? highValue ?? 0);
  return `${formatCurrency(Math.min(lowValue, highValue))}–${formatCurrency(Math.max(lowValue, highValue))}`;
}

export async function renderProjectProposalPdf(
  proposal: ProposalWithRelations,
  brand: DocumentFrameBrand,
  logoImage?: Buffer | null,
  opts?: { projectImages?: Buffer[] | null; verifiedSnapshot?: SendSnapshot; paymentScheduleJson?: unknown; paymentTermsNote?: string | null; includeCover?: boolean; coverImage?: Buffer | null; coverImageRef?: CopperlineCoverImageRef | null; estimator?: DocumentEstimatorInput },
): Promise<Buffer> {
  const PDFDocument = await loadPDFDocument();
  return new Promise((resolve, reject) => {
    // F9-G8: 0.67 in safe margin. bufferPages: true so page numbers
    // (PAGE 01 / 03) can be stamped once the total is known (F9-G9).
    const doc = new PDFDocument({ margin: COPPERLINE_MARGIN, size: "LETTER", bufferPages: true });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const fonts = registerCopperlineFonts(doc);
    // F9-G7: the brand header repeats on every page added after the first.
    repeatHeaderOnNewPages(doc, () => drawHeader(doc, fonts, brand, "Client Proposal Draft", logoImage));

    if (!drawCoverPage(doc, fonts, brand, proposal.project.name, { ...opts, logoImage })) {
      drawHeader(doc, fonts, brand, "Client Proposal Draft", logoImage);
    }
    writeContactRail(doc, fonts, brand);
    drawProjectMetaGrid(doc, fonts, {
      customerName: proposal.project.customer?.name ?? "Customer",
      customerEmail: proposal.project.customer?.email ?? null,
      projectName: proposal.project.name,
      projectAddress: proposal.project.siteAddress,
      dateLabel: `Drafted ${formatDocumentDate(proposal.createdAt)}`,
      statusLabel: "Working proposal",
    });
    writeCaptionedProjectImage(doc, fonts, proposal.project, opts?.projectImages);
    drawMoneyPanel(doc, fonts, {
      title: "Investment Snapshot",
      primary: opts?.verifiedSnapshot ? snapshotPrimaryPrice(opts.verifiedSnapshot) : choosePrimaryPrice(proposal),
      secondary: chooseSecondaryPrice(proposal),
      note: snapshotPriceNote(opts?.verifiedSnapshot),
    });
    // A frozen snapshot wins entirely (send-path design §5): its
    // allowances and lines render with their labels, not the live rows
    // a post-send edit may have changed.
    const snapshotAllowances = opts?.verifiedSnapshot?.allowances;
    const allowanceRows = snapshotAllowances
      ? snapshotAllowances.map((item) => ({ description: item.description, amount: item.amount, label: item.label }))
      : (proposal.allowances ?? []).map((item) => ({ description: item.description, amount: item.amount, label: null }));
    const allowanceTotal = allowanceRows.reduce((sum, item) => sum + (toNullableNumber(item.amount) ?? 0), 0);
    const hasAllowances = allowanceRows.length > 0;
    const proposalSummary = discountSummaryRows({
      subtotalCost: displayedLinesSubtotal(proposal.estimate?.lineItems) ?? proposal.estimate?.subtotalCost,
      taxAmount: proposal.estimate?.taxAmount,
      totalPrice: toNullableNumber(proposal.finalPrice) ?? proposal.estimate?.totalPrice,
      discountAmount: proposal.estimate?.discountAmount,
      snapshot: opts?.verifiedSnapshot,
    });
    drawFinancialSummary(doc, fonts, [
      { label: "SUBTOTAL", amount: proposalSummary.subtotal },
      { label: "ALLOWANCE", amount: hasAllowances ? formatDocumentWholeDollars(allowanceTotal) : "—" },
      { label: "DISCOUNT", amount: proposalSummary.discount },
      { label: "TAX", amount: proposalSummary.tax },
      {
        label: "TOTAL",
        amount:
          // Send-path design §5: a frozen snapshot's total wins over the
          // live proposal price, like the money panel above — an edit
          // after send must be invisible to the customer.
          opts?.verifiedSnapshot
            ? snapshotPrimaryPrice(opts.verifiedSnapshot)
            : toNullableNumber(proposal.finalPrice) !== null
              ? formatCurrency(toNullableNumber(proposal.finalPrice))
              : toNullableNumber(proposal.estimate?.totalPrice) !== null
                ? formatCurrency(toNullableNumber(proposal.estimate?.totalPrice))
                : "Pricing in progress",
      },
    ]);
    // Frozen snapshot text wins over the live row (pages audit §5.3):
    // a post-send scope edit is invisible until a re-gated resend.
    writeScopeSection(
      doc,
      fonts,
      frozenSnapshotTextState(opts?.verifiedSnapshot, "scopeOfWork", proposal.scopeOfWork),
      opts?.verifiedSnapshot
        ? opts.verifiedSnapshot.lines.map((li) => ({
            description: paperLineDescription(li.description, li.label),
            quantity: li.quantity,
            unitOfMeasure: li.unitOfMeasure,
            lineCost: li.lineCost,
          }))
        : proposal.estimate?.lineItems ?? null,
      opts?.verifiedSnapshot?.showLineItemDetail ?? proposal.showLineItemDetail ?? false,
    );
    writePhotoBlock(doc, fonts, opts?.projectImages);
    writeSelectionsAndAllowances(doc, fonts, proposal.selections ?? [], allowanceRows);
    // Frozen text wins; no placeholder defaults on paper (Dec 27).
    const frozenAssumptions = frozenSnapshotTextState(opts?.verifiedSnapshot, "assumptions", proposal.assumptions);
    if (frozenAssumptions?.trim()) writeTextSection(doc, fonts, "Assumptions", frozenAssumptions);
    const frozenExclusions = frozenSnapshotTextState(opts?.verifiedSnapshot, "exclusions", proposal.exclusions);
    if (frozenExclusions?.trim()) writeTextSection(doc, fonts, "Exclusions", frozenExclusions);
    const frozenTimeline = frozenSnapshotTextState(opts?.verifiedSnapshot, "timeline", proposal.timeline);
    if (frozenTimeline?.trim()) writeTextSection(doc, fonts, "Estimated Timeline", frozenTimeline);
    writePaymentScheduleSection(doc, fonts, opts?.paymentScheduleJson ?? proposal.paymentScheduleJson, opts?.paymentTermsNote);
    writeWarrantySection(doc, fonts, proposal.project.warrantyRecords);
    const frozenTerms = frozenSnapshotTextState(opts?.verifiedSnapshot, "termsAndConditions", proposal.termsAndConditions);
    if (frozenTerms?.trim()) writeTextSection(doc, fonts, "Terms & Conditions", frozenTerms);
    drawDocumentEstimator(doc, fonts, resolveDocumentEstimator({
      frozen: opts?.verifiedSnapshot?.estimator,
      override: opts?.estimator,
      settingsDefault: brand.estimatorDefault,
    }), brand.colors.accent);
    writeAcceptanceBlock(doc, fonts, {
      signerName: proposal.signerName ?? null,
      signerEmail: proposal.signerEmail ?? null,
      signatureDataUrl: proposal.signatureDataUrl ?? null,
      signedAt: proposal.signedAt ?? null,
    });
    drawTrustFooter(doc, fonts, brand);
    stampPageNumbers(doc, fonts);
    doc.end();
  });
}

/** Customer-paper line description: internal claim markers stripped,
 *  the verbatim D2 label appended exactly once when owed. */
function paperLineDescription(description: string, claimLabel: string | null | undefined): string {
  const stripped = stripCopperlineClaimMarkers(description);
  const owesD2 = stripped.owesD2 || copperlineD2Label(claimLabel) !== null;
  const base = stripped.text || description.trim();
  return owesD2 ? `${base} — ${copperlineD2Label("unverified")}` : base;
}

/** Sum of the displayed line costs in exact cents, or null when there
 *  are no lines or any line cost is not a finite number. */
function displayedLinesSubtotal(
  lines: { lineCost: unknown }[] | null | undefined,
): number | null {
  if (!lines || lines.length === 0) return null;
  let cents = 0;
  for (const line of lines) {
    const value = toNullableNumber(line.lineCost);
    if (value === null || !Number.isFinite(value)) return null;
    cents += Math.round(value * 100);
  }
  return cents / 100;
}

/**
 * Financial-summary rows with a manual discount (Lane A). When a
 * discount exists the summary must foot exactly:
 * SUBTOTAL (gross pre-tax sell price) − DISCOUNT + TAX = TOTAL.
 * The gross subtotal is derived from the authoritative total
 * (total − tax + discount) rather than subtotalCost, which is job
 * cost and does not foot against a marked-up sell price. With no
 * discount the legacy rows render unchanged (subtotalCost, "—").
 * A frozen send snapshot's discount/tax/total win over live reads.
 */
function discountSummaryRows(input: {
  subtotalCost: unknown;
  taxAmount: unknown;
  totalPrice: unknown;
  discountAmount: unknown;
  snapshot?: SendSnapshot;
}): { subtotal: string; discount: string; tax: string } {
  const snapshot = input.snapshot;
  const discount = snapshot ? (snapshot.discountAmount ?? 0) : (toNullableNumber(input.discountAmount) ?? 0);
  const tax = snapshot ? (snapshot.taxAmount ?? 0) : toNullableNumber(input.taxAmount);
  if (!(discount > 0)) {
    return { subtotal: summaryAmount(input.subtotalCost), discount: "—", tax: summaryAmount(input.taxAmount) };
  }
  const total = snapshot ? snapshot.total : toNullableNumber(input.totalPrice);
  const grossSubtotal = total !== null ? total - (tax ?? 0) + discount : null;
  return {
    subtotal: grossSubtotal !== null ? formatDocumentWholeDollars(grossSubtotal) : summaryAmount(input.subtotalCost),
    discount: `-${formatDocumentWholeDollars(discount)}`,
    tax: tax !== null ? formatDocumentWholeDollars(tax) : "—",
  };
}

/** A summary row amount: a real number formats; a missing value is "—",
 *  never an invented $0.00. */
function summaryAmount(value: unknown): string {
  const number = toNullableNumber(value);
  return number === null ? "—" : formatDocumentWholeDollars(number);
}

/**
 * A line description carrying its frozen claim tag plus, for
 * unverified/stale claims, the verbatim D2 label — paper labels what
 * the portal labels. No label on the claim = nothing invented.
 */
function withClaimLabel(description: string, label: string | null | undefined): string {
  if (!label) return description;
  const d2Label = copperlineD2Label(label);
  return d2Label ? `${description} ${label} — ${d2Label}` : `${description} ${label}`;
}

/**
 * The note under the money panel for a frozen snapshot price: the total
 * claim tag and/or range tags, each with the verbatim D2 label when the
 * claim is unverified/stale. Null when the snapshot carries no label.
 */
function snapshotPriceNote(snapshot: SendSnapshot | undefined): string | null {
  if (!snapshot) return null;
  const tags = [snapshot.totalLabel, snapshot.rangeLabels?.low, snapshot.rangeLabels?.high].filter(
    (tag, index, all): tag is string => Boolean(tag) && all.indexOf(tag) === index,
  );
  if (tags.length === 0) return null;
  // D2 once (Dec 27 D3): raw internal claim tags never print on paper;
  // a D2-owing tag renders as the verbatim D2 label only.
  const d2Label = tags.map((tag) => copperlineD2Label(tag)).find(Boolean);
  if (d2Label) return d2Label;
  const cleaned = tags.map((tag) => stripCopperlineClaimMarkers(tag).text).filter(Boolean);
  return cleaned.length ? cleaned.join(" · ") : null;
}

/** Cover (default ON, Billy Dec 26) then page break; header listener draws page 2 header. */
function drawCoverPage(doc: any, fonts: CopperlineFonts, brand: DocumentFrameBrand, jobName: string,
  opts?: { includeCover?: boolean; coverImage?: Buffer | null; coverImageRef?: CopperlineCoverImageRef | null; logoImage?: Buffer | null }): boolean {
  const drew = drawCopperlineCover(doc, fonts, {
    // D7 (Billy Dec 30): small document-type label on the cover.
    documentType: "Proposal",
    // Precedence: explicit per-document input > org default
    // (Brand Studio defaultCoverMode via getDocumentBrand) > ON.
    includeCover: resolveIncludeCover(opts?.includeCover, brand),
    jobName,
    companyName: brand.companyName,
    submittedByLines: [brand.addressLine1, brand.addressLine2, brand.phone, brand.email].filter(Boolean) as string[],
    logoImage: opts?.logoImage,
    coverImage: opts?.coverImage,
    coverImageRef: opts?.coverImageRef,
    accent: brand.colors.accent,
  });
  if (drew) doc.addPage();
  return drew;
}

function drawHeader(doc: any, fonts: CopperlineFonts, brand: DocumentFrameBrand, title: string, logoImage?: Buffer | null) {
  drawCopperlinePrintHeader(doc, fonts, {
    companyName: brand.companyName,
    subtitle: title.toUpperCase(),
    rightText: brand.tagline || null,
    accent: brand.colors.accent,
    logoImage,
  });
}

function writeContactRail(doc: any, fonts: CopperlineFonts, brand: DocumentFrameBrand) {
  const address = [brand.addressLine1, brand.addressLine2, [brand.city, brand.state].filter(Boolean).join(", "), brand.postalCode]
    .filter(Boolean)
    .join(", ");
  const lines = [brand.phone, brand.email, brand.websiteUrl, address].filter(Boolean) as string[];
  if (lines.length === 0) return;
  doc.font(fonts.body).fontSize(9).fillColor(BRAND.muted).text(lines.join("   •   "), { align: "left" });
  doc.fillColor(BRAND.ink);
  doc.moveDown(1);
}

function drawProjectMetaGrid(
  doc: any,
  fonts: CopperlineFonts,
  data: {
    customerName: string;
    customerEmail: string | null;
    projectName: string;
    projectAddress: string | null;
    dateLabel: string;
    statusLabel: string;
  }
) {
  const { left, right } = bounds(doc);
  const gap = 12;
  const boxWidth = (right - left - gap) / 2;
  const customerLines = [data.customerName, data.customerEmail].filter(Boolean).map((line) => normalizeLineBreaks(line!));
  const projectLines = [data.projectName, data.projectAddress ?? "No address saved"].map(normalizeLineBreaks);
  doc.font(fonts.body).fontSize(11);
  const cardHeight = (lines: string[]) => Math.max(84, 32 + lines.reduce(
    (height, line) => height + doc.heightOfString(line, { width: boxWidth - 28 }) + 6, 0
  ) + 8);
  const boxHeight = Math.max(cardHeight(customerLines), cardHeight(projectLines));
  ensureSpace(doc, boxHeight + 40);
  const top = doc.y;

  drawInfoCard(doc, fonts, left, top, boxWidth, boxHeight, "Customer", customerLines);
  drawInfoCard(doc, fonts, left + boxWidth + gap, top, boxWidth, boxHeight, "Project", projectLines);
  doc.y = top + boxHeight + 12;
  doc.font(fonts.body).fontSize(9).fillColor(BRAND.muted).text(`${data.dateLabel}   •   ${data.statusLabel}`, left, doc.y);
  doc.fillColor(BRAND.ink);
  doc.moveDown(1.2);
}

function drawMoneyPanel(doc: any, fonts: CopperlineFonts, input: { title: string; primary: string; secondary: string; note?: string | null }) {
  const { left, right } = bounds(doc);
  const y = doc.y;
  doc.save();
  doc.roundedRect(left, y, right - left, 74, 16).fill(BRAND.soft);
  doc.roundedRect(left, y, right - left, 74, 16).stroke("#fdba74");
  doc.restore();
  doc.font(fonts.displayBold).fontSize(10).fillColor(BRAND.accent).text(input.title.toUpperCase(), left + 16, y + 12, {
    characterSpacing: 1.4,
  });
  doc.font(fonts.bodyBold).fontSize(24).fillColor(BRAND.ink).text(input.primary, left + 16, y + 30);
  doc.font(fonts.body).fontSize(10).fillColor(BRAND.muted).text(input.secondary, left + 16, y + 58);
  doc.fillColor(BRAND.ink);
  doc.y = y + 92;
  if (input.note) {
    // D2/claim note under the panel: wraps instead of overflowing the
    // fixed-height panel, and the section below starts after it.
    doc.font(fonts.body).fontSize(8.5).fillColor(BRAND.muted).text(input.note, left, doc.y, { width: right - left });
    doc.fillColor(BRAND.ink);
    doc.moveDown(0.8);
  }
}

/**
 * Scope and included work (proposal body `425:45177`): the scope narrative
 * when the caller supplied one, then the Line Item Table (F9-G2) from the
 * estimate lines. The old bullet/plain-line folding of lines into scope
 * text is gone.
 */
function writeScopeSection(
  doc: any,
  fonts: CopperlineFonts,
  scopeOfWork: string | null | undefined,
  lineItems: { description: string; quantity: unknown; unitOfMeasure: string; lineCost: unknown }[] | null | undefined,
  showLineItemDetail: boolean,
) {
  const narrative = normalizeLineBreaks(scopeOfWork ?? "").trim();
  const lines = lineItems ?? [];
  if (!narrative && lines.length === 0) {
    // No supplied scope: omit the section rather than printing a
    // placeholder on a customer document (Dec 27).
    return;
  }
  drawSectionHeading(doc, fonts, "Scope of Work", 40);
  if (narrative) {
    doc.font(fonts.body).fontSize(10.5).fillColor(BRAND.ink).text(narrative, bounds(doc).left, doc.y, { lineGap: 3, align: "left" });
    doc.moveDown(1);
  }
  if (lines.length > 0) {
    drawLineItemTable(
      doc,
      fonts,
      lines.map((li) => ({
        description: paperLineDescription(li.description, null),
        source: showLineItemDetail
          ? `${formatDocumentNumber(li.quantity)} ${li.unitOfMeasure} — ${formatDocumentCurrency(li.lineCost)}`
          : `${formatDocumentNumber(li.quantity)} ${li.unitOfMeasure}`,
        amount: formatDocumentCurrency(li.lineCost),
      })),
    );
  }
}

/**
 * Captioned project image (proposal body `425:45164`): the first supplied
 * project image with the project name as its caption. Data-gated: the
 * renderers take image bytes as an input (`projectImages`); no service
 * loader exists yet, because project file storage paths are
 * client-supplied and unvalidated — fetching one with the service key
 * could reach another tenant's object. Until a validated path contract
 * exists, the section is omitted when no bytes are supplied.
 */
function writeCaptionedProjectImage(
  doc: any,
  fonts: CopperlineFonts,
  project: { name: string; siteAddress: string | null },
  projectImages?: Buffer[] | null,
) {
  const first = validProjectImage(projectImages?.[0]);
  if (!first) return;
  const { left, right } = bounds(doc);
  ensureSpace(doc, 240);
  const y = doc.y;
  const drawn = drawValidatedPdfLogo(doc, first, { x: left, y, width: right - left, height: 200 });
  if (!drawn) return;
  doc.font(fonts.body).fontSize(9).fillColor(BRAND.muted).text(
    [project.name, project.siteAddress].filter(Boolean).join(" — "),
    left,
    y + 208,
    { width: right - left },
  );
  doc.fillColor(BRAND.ink);
  doc.y = y + 232;
}

/** Photo Block (proposal body `425:47615`): up to three further project
 *  images in a row. Data-gated like the captioned image above. */
function writePhotoBlock(doc: any, fonts: CopperlineFonts, projectImages?: Buffer[] | null) {
  const rest = (projectImages ?? []).slice(1, 4).map(validProjectImage).filter((image): image is Buffer => image !== null);
  if (rest.length === 0) return;
  const { left, right } = bounds(doc);
  ensureSpace(doc, 130);
  drawSectionHeading(doc, fonts, "Project Photos", 100);
  const gap = 12;
  const width = (right - left - gap * (rest.length - 1)) / rest.length;
  const y = doc.y;
  rest.forEach((image, index) => {
    drawValidatedPdfLogo(doc, image, { x: left + index * (width + gap), y, width, height: 90 });
  });
  doc.y = y + 106;
}

/**
 * Selections and allowances (proposal body `425:45223`): real proposal
 * data — ProposalSelection rows (label, chosen detail or the "Choose by"
 * prompt, ACTION REQUIRED / CONFIRMED) and ProposalAllowance rows
 * (description + amount). Omitted when the proposal carries neither.
 */
function writeSelectionsAndAllowances(
  doc: any,
  fonts: CopperlineFonts,
  selections: { label: string; detail: string | null; status: string; dueDate: Date | null }[],
  allowances: { description: string; amount: unknown; label?: string | null }[],
) {
  if (selections.length === 0 && allowances.length === 0) return;
  drawSectionHeading(doc, fonts, "Selections and Allowances", 40);
  const { left, right } = bounds(doc);
  for (const selection of selections) {
    const detail = selection.detail?.trim() ||
      (selection.dueDate ? `Choose by ${formatDocumentDate(selection.dueDate)}` : "Decision pending");
    const status = selection.status === "confirmed" ? "CONFIRMED" : "ACTION REQUIRED";
    ensureSpace(doc, 44);
    doc.font(fonts.displayBold).fontSize(10).fillColor(BRAND.ink).text(selection.label, left, doc.y, { width: right - left });
    doc.font(fonts.body).fontSize(10).fillColor(BRAND.ink).text(`${detail}  •  ${status}`, left, doc.y);
    doc.moveDown(0.7);
  }
  for (const allowance of allowances) {
    const description = withClaimLabel(allowance.description, allowance.label);
    const { left, right } = bounds(doc);
    const descriptionHeight = doc
      .font(fonts.body)
      .fontSize(10)
      .heightOfString(description, { width: (right - left) * 0.7 });
    ensureSpace(doc, descriptionHeight + 8);
    const y = doc.y;
    doc.font(fonts.body).fontSize(10).fillColor(BRAND.ink).text(description, left, y, { width: (right - left) * 0.7 });
    doc
      .font(fonts.body)
      .fontSize(10)
      .fillColor(BRAND.ink)
      .text(formatDocumentWholeDollars(allowance.amount), left, y, { align: "right", width: right - left });
    doc.y = y + descriptionHeight + 8;
  }
  doc.moveDown(0.6);
}

/** Warranty and next steps (proposal body `425:45338`): the project's
 *  warranty records when they exist; omitted entirely when none exist
 *  (no placeholder section, Dec 27). */
function writeWarrantySection(doc: any, fonts: CopperlineFonts, records?: WarrantyRecordForPdf[]) {
  const list = records ?? [];
  if (list.length === 0) {
    // No warranty records: no placeholder warranty section (Dec 27).
    return;
  }
  drawSectionHeading(doc, fonts, "Warranty and Next Steps", 40);
  const { left } = bounds(doc);
  for (const record of list) {
    ensureSpace(doc, 60);
    doc.font(fonts.displayBold).fontSize(10).fillColor(BRAND.ink).text(record.title, left, doc.y);
    const dates = [record.startsAt, record.endsAt].map((date) => (date ? formatDocumentDate(date) : null)).filter(Boolean);
    const detail = [record.coverageText.trim(), dates.length ? `Coverage: ${dates.join(" – ")}` : ""].filter(Boolean).join("\n");
    doc.font(fonts.body).fontSize(10).fillColor(BRAND.ink).text(detail, left, doc.y, { lineGap: 3 });
    doc.moveDown(0.7);
  }
}


function writeTextSection(doc: any, fonts: CopperlineFonts, title: string, content: string) {
  const normalized = normalizeLineBreaks(content).trim();
  if (!normalized) return;
  drawSectionHeading(doc, fonts, title, 40);
  const { left } = bounds(doc);
  doc.font(fonts.body).fontSize(10.5).fillColor(BRAND.ink).text(normalized, left, doc.y, {
    lineGap: 3,
    align: "left",
  });
  doc.moveDown(1.1);
}

function normalizeLineBreaks(text: string): string {
  // PDFKit splits on LF; raw CR and Unicode paragraph separators otherwise
  // enter the standard-font hex text operators as visible control glyphs.
  return text.replace(/\r\n|\r|\u2028|\u2029/g, "\n");
}

function writePaymentScheduleSection(
  doc: any,
  fonts: CopperlineFonts,
  paymentScheduleJson: unknown,
  paymentTermsNote?: string | null,
) {
  const paymentSchedule = Array.isArray(paymentScheduleJson) ? paymentScheduleJson : [];
  const note = paymentTermsNote?.trim() ? paymentTermsNote.trim() : null;
  const scheduleContent =
    paymentSchedule.length === 0
      ? ""
      : paymentSchedule
          .map((item) => {
            const entry = item as {
              label?: string;
              amountPercent?: number;
              amountCents?: number;
              dueTrigger?: string;
              dueDate?: string | null;
              notes?: string;
            };
            // S102 customer PDF: rounded whole dollars (2026-12-21); the
            // cent-exact ledger is API-asserted, never eyeballed here.
            const amount =
              typeof entry.amountCents === "number"
                ? `$${(Math.sign(entry.amountCents) * Math.floor((Math.abs(entry.amountCents) + 50) / 100)).toLocaleString("en-US")}`
                : `${entry.amountPercent ?? 0}%`;
            const due = entry.dueTrigger
              ? ` (${entry.dueTrigger.replaceAll("_", " ")}${entry.dueDate ? ` ${entry.dueDate}` : ""})`
              : "";
            return `${entry.label ?? "Payment"} — ${amount}${due}${entry.notes ? `\n${entry.notes}` : ""}`;
          })
          .join("\n\n");
  const content = [scheduleContent, note].filter(Boolean).join("\n\n");
  writeTextSection(doc, fonts, "Payment Schedule", content);
}

// The recorded portal signature is embedded only after the same integrity
// validation that guards storage: the data URL must pass the signature
// magic-bytes check, and the decoded bytes must pass the PDF image byte
// validation (PNG/JPEG magic bytes + dimension bounds). A PNG additionally
// proves its pixel stream decodes here: PDFKit inflates IDAT asynchronously
// and throws inflate/filter errors inside the zlib callback — outside any
// try/catch around doc.image — so a header-valid PNG with corrupt pixel
// data would hang or crash the process instead of falling back. Bytes that
// fail any check — including stored GIF/WebP, which PDFKit cannot embed —
// fall back to name and date text. JPEGs need no pixel pre-validation:
// PDFKit embeds their DCT data directly and any marker error throws
// synchronously from doc.image, inside the try/catch below.
function decodeValidatedSignatureImage(dataUrl: string | null | undefined): Buffer | null {
  if (!isValidSignatureDataUrl(dataUrl)) return null;
  const payload = dataUrl.slice(dataUrl.indexOf(",") + 1);
  const bytes = validatePdfLogoBytes(Buffer.from(payload, "base64"));
  if (!bytes) return null;
  if (bytes[0] === 0x89 && !isDecodablePngImage(bytes)) return null;
  return bytes;
}

/** Project images pass the same byte validation as the tenant logo
 *  (magic bytes + dimension bounds + PNG pixel proof); anything else is
 *  skipped, never embedded. */
function validProjectImage(bytes: Buffer | null | undefined): Buffer | null {
  const valid = validatePdfLogoBytes(bytes);
  if (!valid) return null;
  if (valid[0] === 0x89 && !isDecodablePngImage(valid)) return null;
  return valid;
}

function writeAcceptanceBlock(doc: any, fonts: CopperlineFonts, acceptance?: ProposalAcceptance) {
  const signed =
    acceptance != null &&
    (acceptance.signerName != null || acceptance.signedAt != null || acceptance.signatureDataUrl != null);
  const signatureImage = signed ? decodeValidatedSignatureImage(acceptance.signatureDataUrl) : null;
  // The signer label is drawn at 9pt in a 220pt column; a long
  // name wraps to several lines, so the signed block grows from the
  // measured label height instead of a fixed 156pt. Short names keep the
  // 156pt minimum and the previous geometry exactly.
  let blockHeight = 108;
  let nameLabel = "Accepted by";
  let dateLabel = "Date";
  if (signed) {
    nameLabel = acceptance.signerName ? `Accepted by ${acceptance.signerName}` : "Accepted by";
    dateLabel = acceptance.signedAt ? `Date ${formatDocumentDate(acceptance.signedAt)}` : "Date";
    doc.font(fonts.body).fontSize(9);
    const labelHeight = Math.max(
      doc.heightOfString(nameLabel, { width: 220 }),
      doc.heightOfString(dateLabel, { width: 120 }),
    );
    // Signature lines sit at y+104; labels start at y+110.
    blockHeight = Math.max(156, 110 + labelHeight + 16);
  }
  ensureSpace(doc, blockHeight + 24);
  const { left, right } = bounds(doc);
  const y = doc.y;
  doc.save();
  doc.roundedRect(left, y, right - left, blockHeight, 18).fill("#fff");
  doc.roundedRect(left, y, right - left, blockHeight, 18).stroke(BRAND.line);
  doc.restore();
  doc.font(fonts.displayBold).fontSize(12).fillColor(BRAND.ink).text("Acceptance", left + 16, y + 14);
  doc.font(fonts.body).fontSize(10).fillColor(BRAND.muted).text(
    "Signing below indicates acceptance of the scope and pricing structure described in this proposal.",
    left + 16,
    y + 34,
    { width: right - left - 32, lineGap: 2 }
  );
  if (signed) {
    if (signatureImage) {
      try {
        doc.image(signatureImage, left + 16, y + 62, { fit: [200, 32] });
      } catch {
        // An image whose bytes validate but which still fails to embed must
        // never break the PDF; the name and date below still record the
        // acceptance.
      }
    }
    drawSignatureLine(doc, fonts, left + 16, y + 104, 220, nameLabel);
    drawSignatureLine(doc, fonts, left + 256, y + 104, 120, dateLabel);
    doc.fillColor(BRAND.ink);
    doc.y = y + blockHeight + 16;
    return;
  }
  drawSignatureLine(doc, fonts, left + 16, y + 78, 220, "Accepted by");
  drawSignatureLine(doc, fonts, left + 256, y + 78, 120, "Date");
  doc.fillColor(BRAND.ink);
  doc.y = y + 124;
}

function drawTrustFooter(doc: any, fonts: CopperlineFonts, brand: DocumentFrameBrand) {
  const trustSignals = [
    brand.showLicenseNumber !== false && brand.licenseNumber ? `License ${brand.licenseNumber}` : "",
    brand.showInsuranceSummary !== false && brand.insuranceSummary ? brand.insuranceSummary : "",
    brand.bondingSummary,
    brand.showPoweredByTradeOS ? "Powered by TradeOS" : "",
  ].filter(Boolean);
  if (trustSignals.length === 0) return;
  ensureSpace(doc, 32);
  doc.moveDown(0.5);
  const { left, right } = bounds(doc);
  doc.font(fonts.body).fontSize(8).fillColor(BRAND.muted).text(trustSignals.join("   •   "), left, doc.y, { align: "center", width: right - left });
  doc.fillColor(BRAND.ink);
}

function drawSignatureLine(doc: any, fonts: CopperlineFonts, x: number, y: number, width: number, label: string) {
  doc.moveTo(x, y).lineTo(x + width, y).stroke(BRAND.line);
  doc.font(fonts.body).fontSize(9).fillColor(BRAND.muted).text(label, x, y + 6, { width });
}

function choosePrimaryPrice(proposal: ProposalWithRelations) {
  if (toNullableNumber(proposal.finalPrice) !== null) {
    return formatCurrency(toNullableNumber(proposal.finalPrice));
  }
  if (toNullableNumber(proposal.priceLow) !== null || toNullableNumber(proposal.priceHigh) !== null) {
    return `${formatCurrency(toNullableNumber(proposal.priceLow))} - ${formatCurrency(toNullableNumber(proposal.priceHigh))}`;
  }
  return "Pricing in progress";
}

function chooseSecondaryPrice(proposal: ProposalWithRelations) {
  if (toNullableNumber(proposal.finalPrice) !== null) return "Final quoted price";
  if (toNullableNumber(proposal.priceLow) !== null || toNullableNumber(proposal.priceHigh) !== null) return "Early planning range";
  return "Draft pending pricing review";
}

/** Frozen-snapshot headline price: the amounts as checked, never the live proposal row. */
function snapshotPrimaryPrice(snapshot: SendSnapshot): string {
  if (snapshot.finalPrice !== null) {
    return formatCurrency(snapshot.finalPrice);
  }
  if (snapshot.priceLow !== null || snapshot.priceHigh !== null) {
    return `${formatCurrency(snapshot.priceLow)} - ${formatCurrency(snapshot.priceHigh)}`;
  }
  return "Pricing in progress";
}
function toNullableNumber(value: unknown) {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") return value;
  if (typeof value === "string") return Number(value);
  if (typeof value === "object" && value && "toString" in value) return Number(String(value));
  return null;
}

/**
 * Headline proposal prices (final price, price range, frozen snapshot
 * price): rounded whole dollars per Billy's Dec 21 proposal/portal
 * rule. Line-item detail in the scope table stays cent-exact.
 */
function formatCurrency(value: number | null) {
  if (value === null || Number.isNaN(value)) return "Not set";
  return formatDocumentWholeDollars(value);
}
