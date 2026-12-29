"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createProposalAction } from "@/app/actions/proposals";
import { PaymentScheduleFields } from "@/components/proposals/payment-schedule-fields";
import { SummaryMetricCard } from "@/components/shared/summary-metric-card";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { Estimate, PaymentTerms, ProposalDraftPreview } from "@/lib/api";
import { resolveInitialProposalEstimateId, resolveProposalTextDefaults } from "@/lib/proposal-form-defaults";
import { buildStatusCheckUrl, getIdempotencyKeyStorage, readProposalIdempotencyKey, resolveProposalIdempotencyKey } from "@/lib/proposal-status-check";

export function NewProposalForm({
  initialIdempotencyKey,
  projectId,
  estimates,
  projectScope = null,
  draft,
  defaultTerms = null,
  initialEstimateId,
  confirmedNoMatch = false,
}: {
  initialIdempotencyKey: string;
  projectId: string;
  estimates: Estimate[];
  /** Project scope the builder's Scope stage wrote; estimate-backed creates inherit it. */
  projectScope?: string | null;
  draft: ProposalDraftPreview;
  defaultTerms?: PaymentTerms | null;
  initialEstimateId?: string;
  // DES-10 Status Check: the contractor confirmed on the Status Check
  // screen that no matching draft was present, then created again. The
  // create action records the confirmation as an activity event on a
  // fresh create. The form deliberately keeps resolving the stored
  // attempt key (see below): a retry replays the original attempt if
  // the draft exists, and records the confirmation only on a genuinely
  // fresh create — minting a fresh key here could duplicate a draft
  // the loaded list missed.
  confirmedNoMatch?: boolean;
}) {
  const [state, formAction, isPending] = useActionState(createProposalAction, undefined);
  const canCheckProjectProposals = Boolean(state && "statusCheck" in state && state.statusCheck);
  const outcome = state && "outcome" in state ? state.outcome : null;
  const errorRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (!state?.error) return;
    errorRef.current?.focus({ preventScroll: true });
    errorRef.current?.scrollIntoView({ block: "center", behavior: "instant" });
  }, [state]);
  const eligibleEstimates = estimates.filter((estimate) => estimate.status !== "draft");
  const hasEstimates = eligibleEstimates.length > 0;
  // Beta item #11: with no explicit estimate in the URL, preselect the
  // latest ready version instead of opening on "Use project intake only"
  // — a ready estimate is the finalized price the proposal should be
  // built on. An explicit URL estimate still wins (even a draft id, which
  // the form treats as intake because it is not submittable).
  const [selectedEstimateId, setSelectedEstimateId] = useState(() => resolveInitialProposalEstimateId(estimates, initialEstimateId));
  const selectedEstimate = eligibleEstimates.find((estimate) => estimate.id === selectedEstimateId);
  // The estimate the form effectively submits for: the selected estimate,
  // or intake when none is selected (a draft estimate id in the URL is
  // not submittable, so it counts as intake). Every identity-bound
  // behavior below uses this, not the raw select state.
  const effectiveEstimateId = selectedEstimate?.id ?? "";
  // Estimate-backed: inherit the project scope the estimate was built
  // from; intake-only: the intake draft prefills. The text fields below
  // remount on selection change (key) so the defaults follow the source.
  const textDefaults = resolveProposalTextDefaults({
    estimateSelected: Boolean(selectedEstimate),
    projectScope,
    draft,
  });
  // DES-10 status check: the recovery controls belong to the submitted
  // attempt. Snapshot the estimate the failed submission was for; if the
  // contractor picks a different estimate afterwards, the stale controls
  // disappear instead of checking the new estimate for the old attempt's
  // outcome. The main Create button stays available for the new
  // selection.
  const [submittedEstimateId, setSubmittedEstimateId] = useState<string | null>(null);
  const recoveryApplies = submittedEstimateId !== null && effectiveEstimateId === submittedEstimateId;
  // DES-10 status check: the confirmation belongs to the estimate the
  // contractor confirmed (or intake when no estimate was confirmed).
  // Submit the flag only while the current selection still matches that
  // identity — switching to a different estimate must not carry a
  // confirmation the contractor did not make for it.
  const submitConfirmedNoMatch = confirmedNoMatch && effectiveEstimateId === (initialEstimateId ?? "");
  // DES-10 status check: one idempotency key per create attempt, persisted
  // for that attempt (sessionStorage, keyed by project + estimate). The
  // page mints a seed per render only as a fallback; the resolved key is
  // what the hidden input submits, so a retry — from "Try again" or after
  // a page reload — reuses the original key and the server replays
  // instead of creating a duplicate draft. A different estimate resolves
  // its own key. The key is cleared once the attempt is confirmed created
  // or replayed (ClearProposalAttemptKey on the proposal detail page).
  // The input is uncontrolled: the effect writes the resolved key to the
  // DOM node directly (no setState in an effect), so the submitted value
  // is always the persisted attempt key while the server-rendered seed
  // stays the hydration value.
  const keyInputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (keyInputRef.current) {
      keyInputRef.current.value = resolveProposalIdempotencyKey(
        // The effective estimate identity, not the raw select state: a
        // draft estimate id in the URL submits as intake, so its key must
        // live in the intake slot — the status-check path reads that slot,
        // and a key stored under the draft id would be orphaned.
        projectId,
        effectiveEstimateId || null,
        initialIdempotencyKey,
        getIdempotencyKeyStorage(),
      );
    }
  }, [projectId, effectiveEstimateId, initialIdempotencyKey]);
  // DES-10 status check: the recovery screen must be able to retire
  // exactly this attempt when the contractor opens the matching draft, so
  // the check URL carries the resolved attempt key for the submitted
  // estimate (never the newly selected one — see recoveryApplies above).
  // The key is read from storage at click time (the form resolves it into
  // the hidden input on mount); with no stored key there is nothing to
  // retire, so the plain URL is used.
  const router = useRouter();
  const openStatusCheck = () => {
    const attemptKey = readProposalIdempotencyKey(
      projectId,
      effectiveEstimateId || null,
      getIdempotencyKeyStorage(),
    );
    router.push(buildStatusCheckUrl(projectId, effectiveEstimateId || null, attemptKey));
  };

  return (
    <Card className="border-border/70 bg-muted/10">
      <CardHeader>
        <CardTitle>Proposal Draft</CardTitle>
      </CardHeader>
      <CardContent>
        <form
          action={formAction}
          className="flex flex-col gap-5"
          // Snapshot the submitted estimate before the action runs, so
          // the recovery controls stay bound to that attempt (see
          // recoveryApplies above).
          onSubmit={() => {
            setSubmittedEstimateId(effectiveEstimateId);
          }}
          // Returned validation/API errors are fulfilled actions, so React
          // resets uncontrolled fields. Keep edits; successful creation redirects.
          onReset={(event) => event.preventDefault()}
        >
          <input type="hidden" name="projectId" value={projectId} />
          <input ref={keyInputRef} type="hidden" name="idempotencyKey" defaultValue={initialIdempotencyKey} />
          {submitConfirmedNoMatch ? <input type="hidden" name="confirmedNoMatch" value="1" /> : null}
          <div className="flex flex-col gap-2">
            <Label htmlFor="estimateId">Estimate</Label>
            <select
              id="estimateId"
              name="estimateId"
              value={selectedEstimate?.id ?? ""}
              onChange={(event) => setSelectedEstimateId(event.target.value)}
              aria-describedby="proposal-price-basis"
              className="h-9 rounded-md border border-input bg-transparent px-3 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <option value="">{hasEstimates ? "Use project intake only" : "No finalized estimates yet. Use project intake only."}</option>
              {eligibleEstimates.map((estimate) => (
                <option key={estimate.id} value={estimate.id}>
                  #{estimate.version} · {estimate.status} · ${estimate.totalPrice.toFixed(2)}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="companyName">Company name</Label>
            <Input id="companyName" name="companyName" defaultValue={draft.companyName} placeholder="Your Company Name" />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="timeline">Estimated timeline</Label>
            <Input key={`timeline-${effectiveEstimateId}`} id="timeline" name="timeline" defaultValue={textDefaults.timeline} placeholder="2 to 5 working days after scheduling" />
          </div>
          <div>
            <div role="status" aria-live="polite" aria-atomic="true">
              <SummaryMetricCard
                label={selectedEstimate ? "Proposal price" : "Intake range"}
                value={selectedEstimate ? formatCurrency(selectedEstimate.totalPrice) : `${formatCurrency(draft.priceLow)} - ${formatCurrency(draft.priceHigh)}`}
              />
            </div>
          </div>
          <p id="proposal-price-basis" className="text-sm text-muted-foreground">
            {selectedEstimate
              ? `Uses finalized ESTIMATE #${selectedEstimate.version}'s saved total. The proposal draft is created at this fixed price; nothing is sent to the customer.`
              : "Uses the saved project intake range. This form does not set a fixed proposal price; review pricing in the created draft before sending."}
          </p>
          {!selectedEstimate && (draft.missingInfo.length > 0 || draft.aiQuestions.length > 0) && (
            <div className="grid gap-5 md:grid-cols-2">
              <EmptyState
                title="Missing info to close"
                description={draft.missingInfo.length === 0 ? "Nothing critical missing." : ""}
                className="bg-background/70"
                action={
                  draft.missingInfo.length === 0 ? null : (
                    <ul className="space-y-2 text-sm text-muted-foreground">
                      {draft.missingInfo.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  )
                }
              />
              <EmptyState
                title="Suggested follow-up questions"
                description={draft.aiQuestions.length === 0 ? "No open questions from the latest intake." : ""}
                className="bg-background/70"
                action={
                  draft.aiQuestions.length === 0 ? null : (
                    <ul className="space-y-2 text-sm text-muted-foreground">
                      {draft.aiQuestions.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  )
                }
              />
            </div>
          )}
          <div className="flex flex-col gap-2">
            <Label htmlFor="scopeOfWork">Scope of work</Label>
            <Textarea key={`scope-${effectiveEstimateId}`} id="scopeOfWork" name="scopeOfWork" rows={8} defaultValue={textDefaults.scopeOfWork} placeholder={selectedEstimate ? "Scope from the project record appears here; edit before creating." : undefined} />
          </div>
          <div className="grid gap-5 md:grid-cols-2">
            <div className="flex flex-col gap-2">
              <Label htmlFor="assumptions">Assumptions</Label>
              <Textarea key={`assumptions-${effectiveEstimateId}`} id="assumptions" name="assumptions" rows={6} defaultValue={textDefaults.assumptions} />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="exclusions">Exclusions</Label>
              <Textarea key={`exclusions-${effectiveEstimateId}`} id="exclusions" name="exclusions" rows={6} defaultValue={textDefaults.exclusions} />
            </div>
          </div>
          <PaymentScheduleFields schedule={draft.paymentSchedule} terms={defaultTerms} />
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="showLineItemDetail" />
            Show line-item detail on the proposal
          </label>
          <div className="flex flex-col gap-2">
            <Label htmlFor="termsAndConditions">Terms &amp; conditions</Label>
            <Textarea id="termsAndConditions" name="termsAndConditions" rows={4} />
          </div>
          {state?.error && (
            <div className="rounded-md border border-destructive/30 bg-destructive/5 p-3">
              <p ref={errorRef} role="alert" tabIndex={-1} className="text-sm text-destructive focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
                {state.error}
              </p>
              {canCheckProjectProposals && recoveryApplies && (
                <div className="mt-3 flex flex-col items-start gap-2">
                  <p className="text-sm text-muted-foreground">
                    If you cannot confirm whether the draft was created, check this Project’s proposals before trying again.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" variant="outline" className="min-h-11" onClick={openStatusCheck}>
                      Check proposal status
                    </Button>
                    {outcome === "unknown" && (
                      <Button type="submit" variant="secondary" disabled={isPending} className="min-h-11">
                        Try again with the same details
                      </Button>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
          <Button type="submit" disabled={isPending}>
            {isPending ? "Creating…" : "Create proposal"}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

function formatCurrency(value: number | null) {
  if (value === null) return "Not set";
  if (!Number.isFinite(value)) return "Unavailable";
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
}
