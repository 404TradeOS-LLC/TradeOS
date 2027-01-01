"use client";

import { updateProposalAction } from "@/app/actions/proposals";
import { PaymentScheduleFields } from "@/components/proposals/payment-schedule-fields";
import { useProposalRevision, useReconcilingProposalAction } from "@/components/proposals/proposal-revision";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { Proposal } from "@/lib/api";

export function ProposalReviewForm({ projectId, proposal }: { projectId: string; proposal: Proposal }) {
  const [state, formAction, isPending] = useReconcilingProposalAction(updateProposalAction);
  // The revision token is pinned by ProposalRevisionProvider to the
  // values this editor rendered: page revalidation must not silently
  // adopt a newer revision under stale uncontrolled field values. It
  // advances only after this page's own successful save or
  // selection/allowance change, adopting the exact revision that
  // guarded write returned — so a second save works, unsaved fields
  // survive a child change, and another writer's edit still 409s.
  const { revision: renderedUpdatedAt } = useProposalRevision();

  return (
    <form action={formAction} className="grid gap-5" onReset={(event) => event.preventDefault()}>
      <input type="hidden" name="projectId" value={projectId} />
      <input type="hidden" name="proposalId" value={proposal.id} />
      {/* Optimistic concurrency: the revision this editor rendered. A
          stale save is refused instead of overwriting a newer edit. */}
      {renderedUpdatedAt ? <input type="hidden" name="expectedUpdatedAt" value={renderedUpdatedAt} /> : null}

      <div className="grid gap-5 md:grid-cols-2">
        <div className="flex flex-col gap-2">
          <Label htmlFor="companyName">Company name</Label>
          <Input id="companyName" name="companyName" defaultValue={proposal.companyName ?? ""} />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="timeline">Estimated timeline</Label>
          <Input id="timeline" name="timeline" defaultValue={proposal.timeline ?? ""} />
        </div>
      </div>

      <div className="grid gap-5 md:grid-cols-3">
        <div className="flex flex-col gap-2">
          <Label htmlFor="priceLow">Low range</Label>
          <Input id="priceLow" name="priceLow" defaultValue={proposal.priceLow ?? ""} inputMode="decimal" />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="priceHigh">High range</Label>
          <Input id="priceHigh" name="priceHigh" defaultValue={proposal.priceHigh ?? ""} inputMode="decimal" />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="finalPrice">Final price</Label>
          <Input id="finalPrice" name="finalPrice" defaultValue={proposal.finalPrice ?? ""} inputMode="decimal" />
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor="scopeOfWork">Scope of work</Label>
        <Textarea id="scopeOfWork" name="scopeOfWork" rows={8} defaultValue={proposal.scopeOfWork ?? ""} />
      </div>

      <div className="grid gap-5 md:grid-cols-2">
        <div className="flex flex-col gap-2">
          <Label htmlFor="assumptions">Assumptions</Label>
          <Textarea id="assumptions" name="assumptions" rows={8} defaultValue={proposal.assumptions ?? ""} />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="exclusions">Exclusions</Label>
          <Textarea id="exclusions" name="exclusions" rows={8} defaultValue={proposal.exclusions ?? ""} />
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor="termsAndConditions">Terms and conditions</Label>
        <Textarea id="termsAndConditions" name="termsAndConditions" rows={6} defaultValue={proposal.termsAndConditions ?? ""} />
      </div>

      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" name="showLineItemDetail" defaultChecked={proposal.showLineItemDetail} />
        Show line-item detail on the proposal
      </label>

      {/* D10 per-document estimator override, edited where the document
          is reviewed: inherit the Settings default, hide the block on
          this proposal, or name a different estimator for it. Frozen
          at send; a post-send edit shows only after a resend. */}
      <fieldset className="grid gap-3">
        <legend className="text-sm font-medium">Estimator on this proposal</legend>
        <div className="flex flex-col gap-2">
          <Label htmlFor="estimatorOverrideMode">Estimator</Label>
          <select
            id="estimatorOverrideMode"
            name="estimatorOverrideMode"
            className="min-h-11 rounded-md border bg-background px-3 text-sm"
            defaultValue={
              proposal.estimatorOverride == null
                ? "inherit"
                : "suppressed" in proposal.estimatorOverride
                  ? "suppress"
                  : "custom"
            }
          >
            <option value="inherit">Use Settings default</option>
            <option value="custom">Different estimator for this proposal</option>
            <option value="suppress">No estimator on this proposal</option>
          </select>
        </div>
        <div className="grid gap-5 md:grid-cols-3">
          <div className="flex flex-col gap-2">
            <Label htmlFor="estimatorOverrideName">Estimator name</Label>
            <Input id="estimatorOverrideName" name="estimatorOverrideName" defaultValue={proposal.estimatorOverride && "name" in proposal.estimatorOverride ? proposal.estimatorOverride.name : ""} />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="estimatorOverrideMobile">Estimator mobile</Label>
            <Input id="estimatorOverrideMobile" name="estimatorOverrideMobile" defaultValue={proposal.estimatorOverride && "name" in proposal.estimatorOverride ? proposal.estimatorOverride.mobile ?? "" : ""} />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="estimatorOverrideEmail">Estimator email</Label>
            <Input id="estimatorOverrideEmail" name="estimatorOverrideEmail" defaultValue={proposal.estimatorOverride && "name" in proposal.estimatorOverride ? proposal.estimatorOverride.email ?? "" : ""} />
          </div>
        </div>
      </fieldset>

      <PaymentScheduleFields
        schedule={Array.isArray(proposal.paymentScheduleJson) ? (proposal.paymentScheduleJson as Array<{ label: string; amountPercent: number; notes?: string }>) : []}
        terms={proposal.paymentTerms ?? null}
        preserveEmpty
        totalCents={proposal.finalPrice != null ? Math.round(Number(proposal.finalPrice) * 100) : null}
      />

      {state?.error && <p role="alert" className="text-sm text-destructive">{state.error}</p>}

      <Button type="submit" disabled={isPending} className="w-full md:w-auto">
        {isPending ? "Saving proposal…" : "Save proposal"}
      </Button>
    </form>
  );
}
