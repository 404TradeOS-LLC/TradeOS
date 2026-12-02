"use client";

import type { ReactNode } from "react";
import { useMediaQuery } from "@/hooks/use-media-query";
import type { Proposal } from "@/lib/api";
import {
  formatPreviewDate,
  parseProposalPaymentSchedule,
  previewIssuedDate,
  proposalPreviewPrice,
  proposalPreviewTitle,
} from "@/lib/proposal-preview";

// Beta fix-list item #14 (Dec 1, 2026): the proposal PDF runs off the right
// edge on phones. The PDF is a US Letter page (612pt ≈ 816 CSS px) and the
// preview embedded it in a full-width <iframe>; a phone browser's PDF
// viewer does not fit-to-width inside an iframe, so the letter page renders
// at native width inside the 390px frame. The PDF bytes are fine — the
// embed is the broken path — so below the md breakpoint this viewer does
// not mount the iframe at all and instead renders the same proposal content
// as reflowable HTML (same sections, same price text, same date shape as
// the PDF). At md and up the iframe PDF preview is unchanged, and the
// letter PDF itself is untouched for print/download. The swap uses the
// SSR-safe useMediaQuery hook: server rendering and the first client render
// show the HTML view, desktop swaps in the iframe after mount, and the
// iframe is never fetched on a phone.
export interface ProposalPdfPreviewProject {
  name: string;
  siteAddress: string | null;
  customerName: string | null;
  customerEmail: string | null;
}

interface ProposalPdfPreviewViewerProps {
  proposal: Proposal;
  project: ProposalPdfPreviewProject;
  pdfUrl: string;
  // Codex review repair (beta item #14): values the letter PDF derives
  // from the estimate and the organization brand, which the bare proposal
  // record does not carry. All optional: when the preview page could not
  // load them, the viewer falls back to the proposal record exactly as
  // before, so a failed estimate/brand read never breaks the preview.
  // - estimateScope: scope text derived from the estimate's line items
  //   (same derivation as renderEstimateProposalPdf), used only when the
  //   proposal has no explicit scopeOfWork.
  // - estimateCreatedAt: the estimate's creation date; the PDF prints it
  //   as the issued date for estimate-backed proposals.
  // - resolvedCompanyName: the brand-precedence company name the PDF
  //   header prints (Brand Studio display name, then legacy settings,
  //   then the stored proposal name).
  estimateScope?: string | null;
  estimateCreatedAt?: string | null;
  resolvedCompanyName?: string | null;
}

// Same default as DEFAULT_TERMS in app/modules/proposal-generator/service.ts.
const DEFAULT_TERMS =
  "This proposal is valid for 30 days from the date issued. A deposit may be required to secure labor and materials. Any changes to the scope of work described in this proposal will be documented and priced separately before additional work proceeds.";

export function ProposalPdfPreviewViewer({
  proposal,
  project,
  pdfUrl,
  estimateScope,
  estimateCreatedAt,
  resolvedCompanyName,
}: ProposalPdfPreviewViewerProps) {
  const showPdf = useMediaQuery("(min-width: 768px)");

  if (showPdf) {
    return (
      <div className="overflow-hidden rounded-2xl border border-border/70 bg-muted/20">
        <iframe
          data-testid="proposal-pdf-iframe"
          src={pdfUrl}
          title="Proposal PDF Preview"
          className="h-[78vh] w-full bg-white"
        />
      </div>
    );
  }

  const price = proposalPreviewPrice(proposal);
  const schedule = parseProposalPaymentSchedule(proposal.paymentScheduleJson);
  const issued = previewIssuedDate({
    estimateId: proposal.estimateId,
    estimateCreatedAt: estimateCreatedAt ?? null,
    proposalCreatedAt: proposal.createdAt,
  });
  // Same precedence as the PDF: Brand Studio / legacy settings name (when
  // the page resolved one) wins over the proposal's stored name.
  const companyName =
    resolvedCompanyName ?? proposal.companyName ?? "Your Company Name";
  // Same scope as the PDF: the explicit scope when set, else the
  // estimate-derived summary for estimate-backed proposals, else the
  // placeholder (also what the project-draft PDF prints).
  const scopeOfWork =
    proposal.scopeOfWork ??
    (estimateScope != null && estimateScope.trim() !== ""
      ? estimateScope
      : null) ??
    "Scope of work to be finalized after field verification.";
  const signed =
    proposal.signerName != null ||
    proposal.signedAt != null ||
    proposal.signatureDataUrl != null;

  return (
    <div
      data-testid="proposal-mobile-view"
      className="flex min-w-0 flex-col gap-5 rounded-2xl border border-border/70 bg-muted/20 p-4"
    >
      <p className="text-xs text-muted-foreground">
        Phone-friendly view — the PDF itself is unchanged.{" "}
        <a
          href={pdfUrl}
          target="_blank"
          rel="noreferrer"
          className="underline"
        >
          Open the PDF in a new tab
        </a>{" "}
        for the print layout.
      </p>

      <div className="min-w-0 space-y-1 break-words">
        <p className="text-lg font-semibold leading-tight">{companyName}</p>
        <p className="text-sm font-medium uppercase tracking-[0.14em] text-muted-foreground">
          {proposalPreviewTitle(proposal)}
        </p>
        <p className="text-xs text-muted-foreground">
          {issued.label} {issued.date}
        </p>
      </div>

      <div className="grid min-w-0 gap-3">
        <div className="min-w-0 rounded-xl border border-border/60 bg-background p-4">
          <div className="text-xs uppercase tracking-[0.18em] text-muted-foreground">
            Customer
          </div>
          <div className="mt-2 break-words font-medium">
            {project.customerName ?? "Customer"}
          </div>
          {project.customerEmail ? (
            <div className="mt-1 break-words text-sm text-muted-foreground">
              {project.customerEmail}
            </div>
          ) : null}
        </div>
        <div className="min-w-0 rounded-xl border border-border/60 bg-background p-4">
          <div className="text-xs uppercase tracking-[0.18em] text-muted-foreground">
            Project
          </div>
          <div className="mt-2 break-words font-medium">{project.name}</div>
          <div className="mt-1 break-words text-sm text-muted-foreground">
            {project.siteAddress ?? "No address saved"}
          </div>
        </div>
      </div>

      <div className="min-w-0 rounded-xl border border-orange-200 bg-orange-50 p-4 dark:border-orange-900/60 dark:bg-orange-950/40">
        <div className="text-xs uppercase tracking-[0.18em] text-orange-700 dark:text-orange-300">
          Investment
        </div>
        <div className="mt-2 break-words text-2xl font-semibold">
          {price.primary}
        </div>
        <div className="mt-1 text-sm text-muted-foreground">
          {price.secondary}
        </div>
      </div>

      <ProposalSection title="Scope of Work">{scopeOfWork}</ProposalSection>
      <ProposalSection title="Assumptions">
        {proposal.assumptions ??
          "This proposal assumes currently documented site conditions and available access."}
      </ProposalSection>
      <ProposalSection title="Exclusions">
        {proposal.exclusions ??
          "Exclusions will be finalized before issue."}
      </ProposalSection>
      <ProposalSection title="Estimated Timeline">
        {proposal.timeline ??
          "Scheduling to be confirmed after scope approval."}
      </ProposalSection>
      <ProposalSection title="Payment Schedule">
        {schedule.length === 0
          ? "Payment schedule to be finalized before proposal issue."
          : schedule
              .map(
                (entry) =>
                  `${entry.label} — ${entry.amountPercent}%${entry.notes ? `\n${entry.notes}` : ""}`,
              )
              .join("\n\n")}
      </ProposalSection>
      <ProposalSection title="Terms & Conditions">
        {proposal.termsAndConditions ?? DEFAULT_TERMS}
      </ProposalSection>

      <section className="min-w-0 space-y-2 rounded-xl border border-border/60 bg-background p-4">
        <h2 className="text-sm font-semibold">Acceptance</h2>
        <p className="text-sm text-muted-foreground">
          Signing below indicates acceptance of the scope, assumptions,
          exclusions, pricing structure, and terms described in this proposal.
        </p>
        {signed ? (
          <>
            {proposal.signatureDataUrl ? (
              <div className="rounded-lg bg-white p-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={proposal.signatureDataUrl}
                  alt="Captured customer signature"
                  className="h-16 w-auto max-w-full"
                />
              </div>
            ) : null}
            <p className="break-words text-sm">
              Accepted by {proposal.signerName ?? "the customer"}
              {proposal.signedAt
                ? ` on ${formatPreviewDate(proposal.signedAt)}`
                : ""}
              .
            </p>
          </>
        ) : (
          <div className="space-y-4 pt-2 text-sm text-muted-foreground">
            <p className="border-b border-border pb-1">Accepted by</p>
            <p className="border-b border-border pb-1">Date</p>
          </div>
        )}
      </section>
    </div>
  );
}

function ProposalSection({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="min-w-0 space-y-2">
      <h2 className="text-sm font-semibold">{title}</h2>
      <p className="whitespace-pre-wrap break-words text-sm text-muted-foreground">
        {children}
      </p>
    </section>
  );
}
