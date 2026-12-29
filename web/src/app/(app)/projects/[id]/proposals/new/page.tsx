import { randomUUID } from "node:crypto";
import { getPaymentTermsDefaults, getProject, getProjectProposalDraft, type PaymentTerms } from "@/lib/api";
import { latestCapturedSiteVisit } from "@/lib/site-visit-scheduling";
import { ProposalContextPanel } from "@/components/proposals/proposal-context-panel";
import { PageHeader } from "@/components/shared/page-header";
import { getSessionToken } from "@/lib/session";
import { NewProposalForm } from "./form";

export default async function NewProposalPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ estimateId?: string; confirmedNoMatch?: string }> }) {
  const { id } = await params;
  const { estimateId, confirmedNoMatch } = await searchParams;
  const token = await getSessionToken();
  const [project, draft, defaultsResult] = await Promise.all([
    getProject(token ?? "", id),
    getProjectProposalDraft(token ?? "", id),
    // S102 D5: org defaults prefill the schedule; never auto-applied unseen.
    getPaymentTermsDefaults(token ?? "")
      .then((defaults) => ({ defaults, unavailable: false }))
      .catch(() => ({ defaults: null, unavailable: true })),
  ]);
  const defaults = defaultsResult.defaults;
  const defaultTerms: PaymentTerms | null = defaults
    ? {
        proposalId: "",
        totalCents: 0,
        paymentTermsNote: defaults.paymentTermsNote,
        legacy: false,
        depositWarning: false,
        rows: defaults.rows.map((row, index) => ({
          sortOrder: index,
          kind: row.kind ?? "milestone",
          label: row.label,
          basis: row.basis,
          percentBp: row.percentBp ?? null,
          fixedCents: row.fixedCents ?? null,
          amountCents: 0,
          dueTrigger: row.dueTrigger ?? (row.kind === "deposit" ? "on_acceptance" : "manual"),
          dueDate: row.dueDate ?? null,
          notes: row.notes ?? null,
        })),
      }
    : null;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Proposal Review"
        description="Confirm the scope and price from the finalized estimate, then create the draft. Nothing is sent to the customer from this page."
        backHref={`/projects/${id}`}
        backLabel="Back to project"
      />
      {defaultsResult.unavailable && (
        <p className="text-sm text-destructive" role="alert">
          Saved payment defaults could not be loaded, so no schedule was prefilled.
        </p>
      )}
      <div className="grid gap-6 xl:grid-cols-[1.15fr_0.85fr]">
        <NewProposalForm
          initialIdempotencyKey={randomUUID()}
          projectId={id}
          estimates={project.estimates}
          projectScope={project.simpleScope}
          draft={draft}
          defaultTerms={defaultTerms}
          initialEstimateId={estimateId}
          // DES-10 Status Check: set when the contractor returns from the
          // Status Check screen after confirming no matching draft was
          // present. The create action records the explicit confirmation
          // as an activity event on a fresh create.
          confirmedNoMatch={confirmedNoMatch === "1"}
        />
        <ProposalContextPanel projectId={project.id} latestVisit={latestCapturedSiteVisit(project.siteVisits)} projectFiles={project.projectFiles} />
      </div>
    </div>
  );
}
