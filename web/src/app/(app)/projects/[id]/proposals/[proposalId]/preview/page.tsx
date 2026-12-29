import Link from "next/link";
import { StatusBadge } from "@/components/shared/status-badge";
import { ProposalPdfPreviewViewer } from "@/components/proposals/proposal-pdf-preview-viewer";
import { ProposalCoverOptions } from "@/components/proposals/proposal-cover-options";
import { coverModeIncludesCover } from "@/lib/brand-studio";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { SummaryMetricCard } from "@/components/shared/summary-metric-card";
import {
  getBrandStudioDocumentSettings,
  getBrandStudioProfile,
  getEstimate,
  getProject,
  getProposal,
} from "@/lib/api";
import { getCachedOrganizationSettings } from "@/lib/cached-org-reads";
import {
  deriveEstimateScope,
  resolvePreviewCompanyName,
} from "@/lib/proposal-preview";
import { getSessionToken } from "@/lib/session";

export default async function ProposalPreviewPage({
  params,
}: {
  params: Promise<{ id: string; proposalId: string }>;
}) {
  const { id: projectId, proposalId } = await params;
  const token = await getSessionToken();
  const [project, proposal] = await Promise.all([getProject(token ?? "", projectId), getProposal(token ?? "", proposalId)]);
  const pdfUrl = `/api/documents/proposals/${proposal.id}/pdf?disposition=inline`;

  // Codex review repair (beta item #14): the phone view must print what
  // the letter PDF prints. The PDF derives the scope from the estimate's
  // line items, prints the estimate's creation date as the issued date,
  // and resolves the company name through the brand precedence — none of
  // which the bare proposal record carries. Load them here; every read is
  // best-effort (allSettled) so a failed estimate/brand read degrades to
  // the previous proposal-record rendering instead of breaking the page.
  const [estimateResult, brandResult, settingsResult, documentSettingsResult] =
    await Promise.allSettled([
      proposal.estimateId
        ? getEstimate(token ?? "", proposal.estimateId)
        : Promise.resolve(null),
      getBrandStudioProfile(token ?? ""),
      getCachedOrganizationSettings(token ?? ""),
      getBrandStudioDocumentSettings(token ?? ""),
    ]);
  const estimate =
    estimateResult.status === "fulfilled" ? estimateResult.value : null;
  const estimateScope =
    estimate != null && !proposal.scopeOfWork
      ? deriveEstimateScope(
          estimate.lineItems,
          proposal.showLineItemDetail,
        )
      : null;
  const resolvedCompanyName = resolvePreviewCompanyName({
    brandDisplayName:
      brandResult.status === "fulfilled"
        ? brandResult.value.companyDisplayName
        : null,
    legacyCompanyName:
      settingsResult.status === "fulfilled"
        ? (settingsResult.value.settings.companyName ?? null)
        : null,
    proposalCompanyName: proposal.companyName,
  });

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-2">
          <Link href={`/projects/${projectId}/proposals/${proposalId}`} className="text-sm text-muted-foreground underline">
            ← Back to proposal review
          </Link>
          <h1 className="text-3xl font-semibold tracking-tight">Proposal PDF Preview</h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            This is the client-facing PDF for {project.customer?.name ?? "the customer"}. Project-first drafts and estimate-backed proposals both render here.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <StatusBadge status={proposal.status} />
          <a href={pdfUrl} target="_blank" rel="noreferrer" className={buttonVariants({ variant: "outline" })}>
            Open in new tab
          </a>
        </div>
      </div>

      <Card className="border-border/70">
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle>{proposal.estimateId ? "Estimate-backed PDF" : "Project draft PDF"}</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="mb-4 grid gap-3 md:grid-cols-3">
            <SummaryMetricCard label="Customer" value={project.customer?.name ?? "Not linked"} />
            <SummaryMetricCard
              label="Price"
              value={proposal.finalPrice !== null ? formatCurrency(proposal.finalPrice) : proposal.priceHigh !== null ? formatCurrency(proposal.priceHigh) : "In progress"}
            />
            <SummaryMetricCard label="Timeline" value={proposal.timeline ?? "Not set"} />
          </div>
          {/* Beta item #14: on phones the preview renders the proposal as
              reflowable HTML instead of the letter-width PDF iframe, which
              ran off the right edge at ~390px. Desktop keeps the iframe. */}
          {/* Cover options (Dec 27): per-estimate picture picker,
              {projectId, fileId} only. Files are stripped to
              id/fileName/fileType — no fileUrl/storagePath crosses. */}
          <ProposalCoverOptions
            projectId={projectId}
            files={project.projectFiles.map((file) => ({
              id: file.id,
              fileName: file.fileName,
              fileType: file.fileType,
            }))}
            initialIncludeCover={
              documentSettingsResult.status === "fulfilled"
                ? coverModeIncludesCover(documentSettingsResult.value.defaultCoverMode)
                : true
            }
            pdfUrl={pdfUrl}
          />
          <ProposalPdfPreviewViewer
            proposal={proposal}
            project={{
              name: project.name,
              siteAddress: project.siteAddress,
              customerName: project.customer?.name ?? null,
              customerEmail: project.customer?.email ?? null,
            }}
            pdfUrl={pdfUrl}
            estimateScope={estimateScope}
            estimateCreatedAt={estimate?.createdAt ?? null}
            resolvedCompanyName={resolvedCompanyName}
          />
        </CardContent>
      </Card>
    </div>
  );
}

function formatCurrency(value: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(value);
}
