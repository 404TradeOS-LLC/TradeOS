"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { clientFetch, ClientApiError } from "@/lib/clientApi";
import { PageHeader } from "@/components/shared/page-header";
import { EstimateScopeClarificationForm, ScopeClarificationSummary } from "@/components/estimate-assist/estimate-scope-clarification";
import { getEstimateScopeClarification, type EstimateScopeClarification } from "@/lib/estimate-scope-clarification";
import { getSavedScopeInterpretation, type SavedScopeInterpretation } from "@/lib/estimate-scope-interpretation";
import { ContextualAthenaPanel } from "@/components/estimate-assist/contextual-athena-panel";
import { assessCostItemMapping, type StarterCatalogComponent, type StarterCatalogTemplate } from "@/components/costbook/assembly-catalog-model";
import { MappingResolveChecklist } from "@/components/costbook/mapping-resolve-checklist";
import type { CostItemCatalogRecord } from "@/components/costbook/cost-item-catalog-actions";
import { StatusBadge } from "@/components/shared/status-badge";
import { StickyTaskAction } from "@/components/shared/sticky-task-action";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FeedbackState } from "@/components/ui/feedback-state";
import { Textarea } from "@/components/ui/textarea";
import type { Estimate, EstimateLinePriceReadiness } from "@/lib/api";
import type { OrganizationSettingsResponse } from "@/lib/settings";
import { cn } from "@/lib/utils";
import { markerGeometry, type MarkerGeometry } from "@/lib/motion/lifecycle";
import { PriceDelta } from "@/components/motion/price-delta";
import { nextRecalculationSnapshot, toMinorUnits } from "@/lib/motion/price-delta";
import type { RecalculationSnapshot } from "@/lib/motion/price-delta";
import { groupSavedDirectCosts } from "@/lib/estimate-direct-costs";
import { CUSTOM_UNIT_SUGGESTIONS, isHourlyUnitOfMeasure } from "@/lib/estimate-units";
import { allowanceCountFor, isLowGrossMargin, isStatedTotalLaborOnly, OWNER_STATED_LABEL, OWNER_STATED_MARGIN_NOTE, priceReadinessCountsFor, statedTotalVariance as computeStatedTotalVariance, summarizePriceReadiness } from "@/lib/estimate-price-readiness";
import { canAddReviewedEstimateCatalogItem } from "@/lib/estimate-catalog-review";
import { applyChecklistAttestation, applyChecklistValue, lineIntentFingerprint, mergeChecklistFieldsWrittenSince, resolveLineIntent, type ChecklistField, type LineIntent } from "@/lib/estimate-builder-save-state";
import { createEstimateReviewNavigator } from "@/lib/estimate-review-navigation";
import { createEstimatePricingFreshness, markupPromptState, reconcileEstimatePricingResponse, serverPricingState, syncPercentEditorState, syncPricingEditorState, type EstimatePricingFreshness, type PricingMode } from "@/lib/estimate-markup-prompt";
import { describePricingValues, fetchPricingPolicyResolution, policySuggestionFrom } from "@/lib/pricing-policy";
import { EstimateCodesHints } from "@/components/estimate/estimate-codes-hints";
import { AthenaActualsMarkupOption, AthenaActualsVarianceHeadsUps } from "@/components/estimate/athena-actuals-suggestions";
import { EstimateDecisionRail } from "@/components/estimate/estimate-decision-rail";
import { EstimateMaterialsPanel } from "@/components/estimate/estimate-materials-panel";
import { EstimateCrewPlanPanel } from "@/components/estimate/estimate-crew-plan-panel";

interface LineItem {
  id: string;
  costItemId: string | null;
  assemblyId: string | null;
  description: string;
  quantity: number;
  unitOfMeasure: string;
  unitCost: number;
  lineCost: number;
  section: string;
  costType: "labor" | "material" | "equipment" | "disposal" | "subcontractor" | "other";
  taxable: boolean;
  /** Price-readiness signal attached by the estimate detail endpoint (DES-10-F3). */
  priceReadiness?: EstimateLinePriceReadiness;
}

interface EstimateDetail extends Estimate {
  lineItems: LineItem[];
}

interface PickerResult {
  id: string;
  name: string;
  code: string;
  unitOfMeasure: string;
  kind: "costItem" | "assembly" | "starterAssembly" | "referenceCostItem" | "referenceAssembly";
  description?: string | null;
  starterTemplate?: StarterCatalogTemplate;
  /**
   * Present on reference rows: shared Knowledge Engine reference data
   * (beta item #5), read-only — a `knowledge:` id has no DB row behind it
   * and can never be committed to an estimate until it is imported into
   * the org Costbook.
   */
  source?: "organization" | "knowledge-reference";
  /** Knowledge Engine total unit cost for a reference row; null when the corpus carries no usable price. */
  referenceUnitCost?: number | null;
}

interface AssemblyPreviewData {
  unitCost: number;
  componentCount: number;
  priced?: boolean;
  unpricedComponentCount?: number;
  priceAsOf?: string | null;
  priceFreshness?: { state: string; label: string } | null;
  items: Array<{
    id: string;
    componentName: string;
    componentCode: string;
    componentUnitOfMeasure: string;
    quantityPerUnit: number;
    componentType: "cost_item" | "assembly";
  }>;
  total: number;
}

// Post-mutation estimate refresh for EstimateBuilder mutations.
// Estimate detail is mutable money/lines data
// and the proxy never browser-caches GET /estimates/{id} (a 30 s cache
// on this read returned pre-edit lines to the staging beta-evidence
// script while the UI showed the fresh ones, Dec 4 2026) — but a
// TanStack invalidation still cannot clear the browser HTTP cache, so
// keep fetching with `cache: "no-store"` and writing the result into
// the query cache directly (the pattern `onRefreshFinalizedEstimate`
// already uses). That way a future allowlist change cannot reintroduce
// the stale read. The initial/navigation load uses the plain queryFn,
// so a repeat navigation fetches fresh (one Fluid invocation); the
// 30 s TanStack staleTime still dedupes refetches within a session.
// A failed refresh rejects; callers swallow it, leaving the last known
// estimate visible — the same as a failed background refetch, which
// TanStack reports without replacing the displayed data.
// Ordering: saves are not serialized (line-item removal, pricing
// changes, and the review checklist can each trigger a refresh), and
// cancelQueries only cancels the query's own fetch — not the direct
// clientFetch below. One shared freshness tracker per estimate
// sequences refresh GETs AND pricing-mutation responses by start
// order: a refresh applies only while it is still the latest GET,
// and neither a refresh nor a pricing response may overwrite a
// snapshot already confirmed by a later-started write or GET (a
// delayed Apply response must not regress the newer total an
// overhead/tax save plus its detail GET already confirmed).
const estimatePricingFreshness = new Map<string, EstimatePricingFreshness>();

function pricingFreshnessFor(estimateId: string): EstimatePricingFreshness {
  let freshness = estimatePricingFreshness.get(estimateId);
  if (!freshness) {
    freshness = createEstimatePricingFreshness();
    estimatePricingFreshness.set(estimateId, freshness);
  }
  return freshness;
}

// Checklist writes coordinate with the refresh sequencing above: each
// optimistic tick, PATCH confirmation, and rollback stamps its field,
// and a refresh that started before the stamp overlays the current
// cache value for that field instead of replacing it with its older
// GET payload (which read `null` before the PATCH landed). Without
// this, a line-add/pricing refresh in flight during a checklist save
// left the saved box unchecked and Finalize disabled until a reload.
const estimateChecklistWriteStamps = new Map<string, Partial<Record<ChecklistField, number>>>();
let estimateChecklistWriteCounter = 0;

function recordChecklistWrite(estimateId: string, field: ChecklistField) {
  const stamps = estimateChecklistWriteStamps.get(estimateId) ?? {};
  stamps[field] = ++estimateChecklistWriteCounter;
  estimateChecklistWriteStamps.set(estimateId, stamps);
}

async function refreshEstimateQuery(queryClient: QueryClient, estimateId: string) {
  const freshness = pricingFreshnessFor(estimateId);
  const guard = freshness.beginRefresh({ ...estimateChecklistWriteStamps.get(estimateId) });
  await queryClient.cancelQueries({ queryKey: ["estimate", estimateId], exact: true });
  const fetched = await clientFetch<EstimateDetail>(`/estimates/${estimateId}`, { cache: "no-store" });
  if (!freshness.shouldApplyRefresh(guard)) return;
  const stampsNow = estimateChecklistWriteStamps.get(estimateId) ?? {};
  const fieldsWrittenSince = (Object.keys(stampsNow) as ChecklistField[]).filter(
    (field) => stampsNow[field] !== guard.checklistStampsAtStart[field],
  );
  const fresh = mergeChecklistFieldsWrittenSince(
    fetched,
    queryClient.getQueryData<EstimateDetail>(["estimate", estimateId]),
    fieldsWrittenSince,
  );
  queryClient.setQueryData(["estimate", estimateId], fresh);
}

export function EstimateBuilder({ projectId, projectName, estimateId, simpleScope, customerName, jobType, confirmedNoMatch = false }: { projectId: string; projectName: string; estimateId: string; simpleScope?: string | null; customerName?: string | null; jobType?: string | null; confirmedNoMatch?: boolean }) {
  // DES-10 Status Check: set when the contractor returns from the Status
  // Check screen after confirming no matching draft was present. The
  // create-proposal links carry the flag so the create action records the
  // explicit confirmation as an activity event.
  const proposalNewHref = `/projects/${projectId}/proposals/new?estimateId=${estimateId}${confirmedNoMatch ? "&confirmedNoMatch=1" : ""}`;
  const queryClient = useQueryClient();
  const router = useRouter();
  const reviewNavigator = useRef(createEstimateReviewNavigator());
  const reviewContext = useRef<{ projectId: string; estimateId: string } | null>(null);
  const [reviewNavigationPending, setReviewNavigationPending] = useState(false);
  // Clarification saving is owned here, not in the stage flow, so the
  // header "Athena review" action and the contextual review action both
  // wait for a pending clarification save instead of navigating away
  // while the form is still saving (the note would be lost on unmount).
  const [clarificationBusy, setClarificationBusy] = useState(false);

  useEffect(() => {
    reviewContext.current = { projectId, estimateId };
    return () => { reviewContext.current = null; };
  }, [projectId, estimateId]);
  const estimateKey = ["estimate", estimateId];
  const [activeStage, setActiveStage] = useState<EstimateStage>("scope");
  const [scopeDraft, setScopeDraft] = useState(simpleScope ?? "");
  const [persistedScope, setPersistedScope] = useState(simpleScope ?? "");

  const saveScope = useMutation({
    mutationFn: (scope: string) =>
      clientFetch(`/projects/${projectId}`, {
        method: "PATCH",
        body: JSON.stringify({ simpleScope: scope }),
      }),
    onSuccess: (_data, savedScope) => setPersistedScope(savedScope),
  });

  const { data: estimate, isLoading, isError, error } = useQuery({
    queryKey: estimateKey,
    queryFn: () => clientFetch<EstimateDetail>(`/estimates/${estimateId}`),
    // Fluid plan 2.4: 15 s → 30 s. Mutation refreshes go through
    // refreshEstimateQuery, which bypasses the browser HTTP cache, so a
    // local edit still shows immediately; only a second tab's edit can
    // lag up to 30 s.
    staleTime: 30_000,
  });

  // Issue #1395 (owner decision Dec 11, 2026): new estimates start at 0%
  // markup; the org default from Settings > Pricing is offered as a
  // one-tap prompt value, never seeded silently. Dismissal is session
  // state only — drafting is never blocked.
  const [markupPromptDismissed, setMarkupPromptDismissed] = useState(false);
  const { data: orgMarkupDefault } = useQuery({
    queryKey: ["settings", "markup-default"],
    queryFn: async (): Promise<string> => {
      const response = await clientFetch<OrganizationSettingsResponse>("/settings");
      return response.settings?.markupPercent ?? "";
    },
    staleTime: 60_000,
  });
  // S081: a governing organization pricing policy replaces the legacy
  // default as the prompt's one-tap suggestion. Pending and failed
  // reads are NOT confirmed absence — the legacy default is offered
  // only after resolution confirms no policy governs, and a failure
  // shows a retryable notice (manual pricing stays available).
  // Technician 403 is a confirmed no-surface answer, so it resolves
  // to the legacy path. Never auto-applied — the author taps.
  const pricingPolicyQuery = useQuery({
    queryKey: ["settings", "pricing-policy"],
    queryFn: async () => {
      try {
        return policySuggestionFrom(await fetchPricingPolicyResolution());
      } catch (error) {
        if (error instanceof ClientApiError && error.status === 403) return null;
        throw error;
      }
    },
    staleTime: 60_000,
    retry: false,
  });
  const pricingPolicySuggestion = pricingPolicyQuery.data ?? null;
  const pricingPolicyResolution = pricingPolicyQuery.isError
    ? "failed"
    : pricingPolicyQuery.isPending
      ? "pending"
      : "resolved";
  const [lastRecalculation, setLastRecalculation] = useState<RecalculationSnapshot | null>(null);
  // Mirror of lastRecalculation for the async refetch-completion check in
  // invalidate(): state alone cannot identify whether a later edit has
  // superseded the snapshot by the time a refetch lands.
  const lastRecalculationRef = useRef<RecalculationSnapshot | null>(null);

  const invalidate = (reason?: string, previousTotalMinor?: number | null) => {
    // Previous-totals source for the Price stage delta: each pricing
    // mutation captures its pre-write total in onMutate and passes it
    // here, so the snapshot is the last server-confirmed total even when
    // an independent refresh lands before the mutation response. Callers
    // without a captured total fall back to the current query record
    // (the pre-existing behavior). Only pricing mutations pass a reason;
    // finalize and scope saves do not.
    // A pricing-mode Apply passes a reason too: changing the percentage
    // reprices the estimate. A pure mode switch with an equivalent
    // percentage moves no total, so the delta render guard (the total
    // must move) prevents a fabricated repricing.
    if (reason && estimate) {
      const next = nextRecalculationSnapshot({
        currentTotalMinor: previousTotalMinor ?? toMinorUnits(estimate.totalPrice),
        reason,
        pending: lastRecalculationRef.current,
      });
      lastRecalculationRef.current = next;
      setLastRecalculation(next);
      if (next) {
        // Track refetch completion independently of whether the total
        // moved: a price-neutral save leaves a pending snapshot against
        // an unchanged total, and the old total-equality proxy could not
        // tell "refetch pending" from "refetch landed". Once this save's
        // refetch lands with the total still equal to the baseline, the
        // snapshot can never render — clear it so it does not suppress
        // the next price-changing edit's delta. A moved total keeps its
        // snapshot (that is the delta on display), and a snapshot
        // superseded by a later edit is never cleared by an older
        // refetch. A failed or skipped refetch leaves the snapshot in
        // place (the pre-existing behavior), never invents a clearing.
        // An ambiguous snapshot is cleared on any successful refetch:
        // the pending changes are reconciled into the fresh total, no
        // per-edit delta is ever shown for it, and the next edit must
        // snapshot the new baseline normally.
        const mine = next;
        const startedAt = Date.now();
        const refetch = refreshEstimateQuery(queryClient, estimateId);
        void refetch.then(() => {
          if (lastRecalculationRef.current !== mine) return;
          const queryState = queryClient.getQueryState(estimateKey);
          if (!queryState || queryState.error != null || (queryState.dataUpdatedAt ?? 0) < startedAt) return;
          const fresh = queryClient.getQueryData<EstimateDetail>(estimateKey);
          const freshMinor = fresh ? toMinorUnits(fresh.totalPrice) : null;
          if (freshMinor !== null && (mine.ambiguous || freshMinor === mine.previousTotalMinor)) {
            lastRecalculationRef.current = null;
            setLastRecalculation(null);
          }
        }).catch(() => undefined);
        return;
      }
    }
    void refreshEstimateQuery(queryClient, estimateId).catch(() => undefined);
  };

  const applySuggestedMarkup = useMutation({
    // Legacy suggestion applies through pricing-mode as before; a
    // policy suggestion applies the exact policy version (server
    // records the applied snapshot, 409 if stale/non-draft).
    mutationFn: (suggestion: { kind: "legacy"; markupPct: number } | { kind: "policy"; policyId: string }) =>
      suggestion.kind === "policy"
        ? clientFetch<Estimate>(`/estimates/${estimateId}/pricing-policy/apply`, {
            method: "POST",
            body: JSON.stringify({ policyId: suggestion.policyId }),
          })
        : clientFetch<Estimate>(`/estimates/${estimateId}/pricing-mode`, {
            method: "POST",
            body: JSON.stringify({ mode: "markup", markupPct: suggestion.markupPct }),
          }),
    onMutate: () => ({
      previousTotalMinor: estimate ? toMinorUnits(estimate.totalPrice) : null,
      // Freshness guard + checklist stamps at mutation start: a
      // delayed response must not overwrite a newer confirmed
      // snapshot or a checklist tick/clear made while in flight.
      pricingGuard: pricingFreshnessFor(estimateId).beginPricing({
        ...estimateChecklistWriteStamps.get(estimateId),
      }),
    }),
    onSuccess: (updated, variables, context) => {
      // Reconcile the confirmed pricing response into the cache before
      // refreshing: if the detail GET then fails, the prompt and Review
      // must not keep showing the pre-apply 0% total while Finalize
      // locks the saved total unseen. Line items are preserved — the
      // pricing-mode response carries pricing fields only. A response
      // that started before an already-confirmed newer snapshot is
      // discarded instead; the refresh below still reconciles.
      if (context && pricingFreshnessFor(estimateId).shouldApplyPricingResponse(context.pricingGuard)) {
        queryClient.setQueryData<EstimateDetail>(estimateKey, (current) =>
          reconcileEstimatePricingResponse(
            current,
            updated,
            context.pricingGuard,
            estimateChecklistWriteStamps.get(estimateId),
          ),
        );
      }
      if (variables.kind === "policy") {
        invalidate("Pricing policy applied", context?.previousTotalMinor);
      } else {
        invalidate("Markup applied", context?.previousTotalMinor);
      }
    },
    onError: (_error, variables) => {
      // A stale policy (409: superseded since the prompt loaded) must
      // not keep being offered; refetch the current suggestion.
      if (variables.kind === "policy") {
        void queryClient.invalidateQueries({ queryKey: ["settings", "pricing-policy"] });
      }
    },
  });

  const removeLineItem = useMutation({
    mutationFn: (lineItemId: string) => clientFetch(`/estimates/${estimateId}/line-items/${lineItemId}`, { method: "DELETE" }),
    // Capture the pre-write total before the delete runs: a refresh that
    // lands before onSuccess would otherwise snapshot the new total.
    onMutate: () => ({ previousTotalMinor: estimate ? toMinorUnits(estimate.totalPrice) : null }),
    onSuccess: (_data, _variables, context) => invalidate("Line item removed", context?.previousTotalMinor),
  });

  const finalize = useMutation({
    mutationFn: () => clientFetch(`/estimates/${estimateId}/finalize`, { method: "POST" }),
    // No reason: finalizing locks the version without changing the price,
    // and react-query must never feed the mutation result in as a reason.
    onSuccess: () => invalidate(),
  });

  const runningTotals = useMemo(() => {
    if (!estimate) return null;
    const subtotalCost = estimate.subtotalCost;
    const costAfterOverhead = estimate.costAfterOverhead ?? subtotalCost * (1 + estimate.overheadPct / 100);
    const preTaxTotalPrice = estimate.preTaxTotalPrice ?? estimate.totalPrice - (estimate.taxAmount ?? 0);
    const totalPrice = estimate.totalPrice;
    const grossProfit = preTaxTotalPrice - costAfterOverhead;
    const markupPct = costAfterOverhead > 0 ? (grossProfit / costAfterOverhead) * 100 : 0;
    const marginPct = preTaxTotalPrice > 0 ? (grossProfit / preTaxTotalPrice) * 100 : 0;

    return {
      subtotalCost,
      costAfterOverhead,
      preTaxTotalPrice,
      totalPrice,
      taxAmount: estimate.taxAmount ?? 0,
      grossProfit,
      markupPct,
      marginPct,
      lineItemCount: estimate.lineItems.length,
    };
  }, [estimate]);

  if (isLoading) return <p className="text-sm text-muted-foreground">Loading estimate…</p>;
  if (isError) return <p role="alert" className="text-sm text-destructive">Unable to load this estimate. {error instanceof Error ? error.message : "Check your session and try again."}</p>;
  if (!estimate || !runningTotals) return <p className="text-sm text-muted-foreground">Estimate not found.</p>;

  const isDraft = estimate.status === "draft";

  // Markup prompt "Set markup" navigation must honor the same
  // dirty-scope guard as the stage nav (EstimateStageFlow.goToStage):
  // leaving Scope with unsaved edits saves first, and a failed save
  // keeps the contractor on Scope instead of stranding the edit and
  // silently disabling Finalize.
  const goToPriceStage = async () => {
    if (activeStage === "price" || saveScope.isPending || clarificationBusy) return;
    if (activeStage === "scope" && isDraft && scopeDraft.trim() !== persistedScope.trim()) {
      try {
        await saveScope.mutateAsync(scopeDraft.trim());
      } catch {
        return;
      }
    }
    setActiveStage("price");
  };

  // DES-10-F5 identity header (existing data only): the customer name comes
  // from the project record's customer, and the job description is the saved
  // project scope with the project job type as fallback. Either line renders
  // nothing when its source data is absent. There is no sequential estimate
  // number in the data model (Estimate carries only a uuid id and a
  // per-project version), so no number is invented here — the title shows
  // the per-project version as `ESTIMATE #{version}` (F5-A, Billy's decision
  // 2026-11-26; no new-series format).
  const jobDescription = persistedScope.trim() || jobType?.trim() || null;

  const openFullReview = () => {
    if (saveScope.isPending || clarificationBusy) return;
    void reviewNavigator.current({
      scope: scopeDraft,
      persistedScope,
      isDraft,
      saveScope: (scope) => saveScope.mutateAsync(scope),
      navigate: () => router.push(`/projects/${projectId}/estimates/${estimateId}/assist`),
      onPendingChange: setReviewNavigationPending,
      isCurrent: () => reviewContext.current?.projectId === projectId && reviewContext.current?.estimateId === estimateId,
    });
  };

  // Last repricing delta for the Price stage. Rendered only when the
  // saved total actually moved; a no-change save shows nothing, and an
  // ambiguous baseline (two or more edits against the same total before
  // the refetch) shows nothing either — the combined change cannot be
  // attributed to one edit.
  const currentTotalMinor = toMinorUnits(runningTotals.totalPrice);
  const recalculationDelta =
    lastRecalculation && !lastRecalculation.ambiguous && currentTotalMinor !== null && currentTotalMinor !== lastRecalculation.previousTotalMinor
      ? { previousTotalMinor: lastRecalculation.previousTotalMinor, currentTotalMinor, reason: lastRecalculation.reason }
      : null;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={`ESTIMATE #${estimate.version}`}
        description="Shape the scope, price the work, and send a clear proposal from one focused workspace."
        breadcrumbs={[
          { label: projectName, href: `/projects/${projectId}` },
          { label: `ESTIMATE #${estimate.version}` },
        ]}
        action={
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Link href={`/projects/${projectId}/estimates/compare`} className={buttonVariants({ variant: "outline" })}>
              Compare versions
            </Link>
            <Button type="button" variant="outline" className="min-h-11" onClick={openFullReview} disabled={reviewNavigationPending || saveScope.isPending || clarificationBusy}>
              {reviewNavigationPending ? "Saving scope…" : "Athena review"}
            </Button>
            {isDraft ? (
              <span className={buttonVariants({ variant: "outline" })} aria-disabled="true">
                Finalize to create proposal
              </span>
            ) : (
              <Link href={proposalNewHref} className={buttonVariants({ variant: "outline" })}>
                Create proposal
              </Link>
            )}
            <StatusBadge status={estimate.status} />
          </div>
        }
      />

      {customerName || jobDescription ? (
        <div className="min-w-0 space-y-0.5" aria-label="Estimate identity">
          {customerName ? <p className="min-w-0 truncate text-sm font-medium text-foreground">{customerName}</p> : null}
          {jobDescription ? <p className="line-clamp-2 text-sm text-muted-foreground">{jobDescription}</p> : null}
        </div>
      ) : null}

      <div className="hidden grid-cols-2 gap-x-5 gap-y-3 border-y border-border/70 bg-muted/20 px-3 py-3 sm:grid-cols-3 sm:px-4 lg:grid lg:grid-cols-5" aria-label="Estimate summary">
        <SummaryValue label="Job cost" value={formatCurrency(runningTotals.subtotalCost)} />
        <SummaryValue label="Markup" value={`${formatPercent(estimate.targetMarginPct != null ? runningTotals.markupPct : estimate.profitPct ?? 0)} · ${formatCurrency(runningTotals.grossProfit)}`} />
        <SummaryValue label="Sell price" value={formatCurrency(runningTotals.preTaxTotalPrice)} />
        <SummaryValue label="Gross profit" value={formatCurrency(runningTotals.grossProfit)} tone={runningTotals.grossProfit >= 0 ? "positive" : "negative"} />
        <SummaryValue label="Margin" value={formatPercent(runningTotals.marginPct)} tone={runningTotals.marginPct >= 0 ? "positive" : "negative"} />
      </div>

      {(() => {
        const prompt = markupPromptState({
          status: estimate.status,
          profitPct: estimate.profitPct,
          targetMarginPct: estimate.targetMarginPct,
          orgDefaultMarkupPercent: orgMarkupDefault,
          policySuggestion: pricingPolicySuggestion,
          policyResolution: pricingPolicyResolution,
          appliedPricingPolicyId: estimate.appliedPricingPolicyId,
          pricingBasis: estimate.pricingBasis,
          dismissed: markupPromptDismissed,
        });
        // Lane A: a manual discount/stated total means the contractor
        // already stated the price — the 0%-markup prompt must not
        // push a one-tap change that breaks the stated total.
        if (!prompt.show || (estimate.discountAmount ?? 0) > 0) return null;
        const policy = prompt.policySuggestion;
        return (
          <div className="flex flex-wrap items-center gap-3 rounded-lg border border-primary/40 bg-primary/5 p-3 text-sm" role="status" aria-label="Markup prompt">
            <p className="min-w-0 flex-1">
              <span className="font-medium">Markup is 0%.</span>{" "}
              <span className="text-muted-foreground">
                {policy
                  ? `Apply your pricing policy${policy.policyVersion != null ? ` v${policy.policyVersion}` : ""} (${describePricingValues(policy)}), or set pricing in the Price step.`
                  : prompt.policyUnavailable
                    ? "Your pricing policy could not be loaded, so no default is offered. Retry, or set pricing manually in the Price step."
                    : prompt.suggestedMarkupPct != null
                      ? `Apply your ${formatPercent(prompt.suggestedMarkupPct)} default from Settings > Pricing, or set markup in the Price step.`
                      : "Set your markup in the Price step so the total includes profit."}
              </span>
            </p>
            {policy ? (
              <Button
                type="button"
                className="min-h-11"
                onClick={() => applySuggestedMarkup.mutate({ kind: "policy", policyId: policy.policyId as string })}
                disabled={applySuggestedMarkup.isPending}
              >
                {applySuggestedMarkup.isPending
                  ? "Applying…"
                  : `Apply policy${policy.policyVersion != null ? ` v${policy.policyVersion}` : ""}`}
              </Button>
            ) : prompt.suggestedMarkupPct != null ? (
              <Button
                type="button"
                className="min-h-11"
                onClick={() => applySuggestedMarkup.mutate({ kind: "legacy", markupPct: prompt.suggestedMarkupPct as number })}
                disabled={applySuggestedMarkup.isPending}
              >
                {applySuggestedMarkup.isPending ? "Applying…" : `Apply ${formatPercent(prompt.suggestedMarkupPct)} markup`}
              </Button>
            ) : (
              <Button type="button" variant="outline" className="min-h-11" onClick={() => void goToPriceStage()}>
                Set markup
              </Button>
            )}
            <AthenaActualsMarkupOption
              currentMarkupPct={estimate.profitPct ?? 0}
              applying={applySuggestedMarkup.isPending}
              onApply={(markupPct) => applySuggestedMarkup.mutate({ kind: "legacy", markupPct })}
            />
            {prompt.policyUnavailable ? (
              <Button
                type="button"
                variant="outline"
                className="min-h-11"
                onClick={() => void pricingPolicyQuery.refetch()}
                disabled={pricingPolicyQuery.isFetching}
              >
                {pricingPolicyQuery.isFetching ? "Retrying…" : "Retry policy"}
              </Button>
            ) : null}
            <Button type="button" variant="ghost" className="min-h-11" onClick={() => setMarkupPromptDismissed(true)} aria-label="Dismiss markup prompt">
              Dismiss
            </Button>
            {applySuggestedMarkup.isError ? (
              <p className="w-full text-sm text-destructive" role="alert">
                {applySuggestedMarkup.error instanceof Error ? applySuggestedMarkup.error.message : "Failed to apply markup. Try again from the Price step."}
              </p>
            ) : null}
          </div>
        );
      })()}

      {estimate.status === "draft" ? (
        <AthenaActualsVarianceHeadsUps currentMarkupPct={estimate.profitPct ?? 0} />
      ) : null}

      {removeLineItem.isError ? (
        <FeedbackState
          kind="mutation-failure"
          title="Item removal was not confirmed"
          description="Refresh the estimate to check whether the item was removed before trying again. Your other saved items remain available."
          reference={removeLineItem.error instanceof Error ? removeLineItem.error.message : undefined}
          action={<Button type="button" variant="outline" onClick={() => void invalidate()}>Refresh estimate</Button>}
        />
      ) : null}

      <EstimateStageFlow
        projectId={projectId}
        projectName={projectName}
        simpleScope={scopeDraft}
        persistedScope={persistedScope}
        onScopeChange={(value) => {
          saveScope.reset();
          setScopeDraft(value);
        }}
        onSaveScope={async () => {
          try {
            await saveScope.mutateAsync(scopeDraft.trim());
            return true;
          } catch {
            return false;
          }
        }}
        onOpenFullReview={openFullReview}
        fullReviewPending={reviewNavigationPending || saveScope.isPending || clarificationBusy}
        clarificationBusy={clarificationBusy}
        onClarificationBusyChange={setClarificationBusy}
        onRefreshFinalizedEstimate={async () => {
          const fresh = await clientFetch<EstimateDetail>(`/estimates/${estimateId}`, { cache: "no-store" });
          if (fresh.status === "draft") throw new Error("Finalized estimate was not returned.");
          await queryClient.cancelQueries({ queryKey: estimateKey, exact: true });
          queryClient.setQueryData(estimateKey, fresh);
        }}
        scopeDirty={scopeDraft.trim() !== persistedScope.trim()}
        scopeSavePending={saveScope.isPending}
        scopeSaveSuccess={saveScope.isSuccess}
        scopeSaveError={saveScope.isError ? (saveScope.error instanceof Error ? saveScope.error.message : "Unable to save scope.") : null}
        estimate={estimate}
        runningTotals={runningTotals}
        estimateId={estimateId}
        isDraft={isDraft}
        activeStage={activeStage}
        onStageChange={setActiveStage}
        onUpdated={invalidate}
        onRemoveLineItem={(lineItemId) => removeLineItem.mutate(lineItemId)}
        removeLineItemPending={removeLineItem.isPending}
        onFinalize={() => { if (!saveScope.isPending && scopeDraft.trim() === persistedScope.trim()) finalize.mutate(); }}
        finalizePending={finalize.isPending || saveScope.isPending}
        finalizeError={finalize.isError ? (finalize.error instanceof Error ? finalize.error.message : "Unable to finalize estimate. Review the items and try again.") : null}
        recalculationDelta={recalculationDelta}
        confirmedNoMatch={confirmedNoMatch}
      />
    </div>
  );
}

/** One scope owner for desktop and mobile; both share the same parent draft/save state. */
function EstimateScopeEditor({ value, onChange, onSave, isDraft, pending, saved, error }: {
  value: string;
  onChange: (value: string) => void;
  onSave: () => Promise<boolean>;
  isDraft: boolean;
  pending: boolean;
  saved: boolean;
  error: string | null;
}) {
  const inputId = useId();
  const helpId = `${inputId}-help`;
  const errorId = `${inputId}-error`;
  return (
    <section className="space-y-3 border-b border-border/70 pb-4" aria-label="Estimate scope editor" aria-busy={pending}>
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor={inputId}>Describe the work in your own words</Label>
        {saved && !pending ? <span role="status" className="text-xs font-medium text-success">Saved</span> : null}
      </div>
      <p id={helpId} className="text-sm text-muted-foreground">Save the Project scope here, then review it with Athena. Suggestions are added only with your approval.</p>
      <Textarea
        id={inputId}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        rows={5}
        maxLength={5000}
        className="min-h-32 resize-none"
        disabled={!isDraft || pending}
        aria-label="Estimate scope"
        aria-describedby={error ? `${helpId} ${errorId}` : helpId}
        placeholder="Describe what you’re building or fixing…"
      />
      <Button type="button" variant="outline" onClick={() => void onSave()} disabled={!isDraft || pending || !value.trim()}>
        {pending ? "Saving scope…" : "Save scope"}
      </Button>
      {!isDraft ? <p className="text-xs text-muted-foreground">Finalized estimates keep their pricing snapshot; duplicate the estimate to revise it.</p> : null}
      {error ? <p id={errorId} className="text-sm text-destructive" role="alert">{error} Your scope is still in the editor. Try saving again.</p> : null}
    </section>
  );
}

type EstimateStage = "scope" | "items" | "price" | "review";

function EstimateStageFlow({
  projectId,
  projectName,
  simpleScope,
  persistedScope,
  onScopeChange,
  onSaveScope,
  onOpenFullReview,
  fullReviewPending,
  clarificationBusy,
  onClarificationBusyChange,
  onRefreshFinalizedEstimate,
  scopeDirty,
  scopeSavePending,
  scopeSaveSuccess,
  scopeSaveError,
  estimate,
  runningTotals,
  estimateId,
  isDraft,
  activeStage,
  onStageChange,
  onUpdated,
  onRemoveLineItem,
  removeLineItemPending,
  onFinalize,
  finalizePending,
  finalizeError,
  recalculationDelta,
  confirmedNoMatch = false,
}: {
  projectId: string;
  projectName: string;
  simpleScope: string;
  persistedScope: string;
  onScopeChange: (value: string) => void;
  onSaveScope: () => Promise<boolean>;
  onOpenFullReview: () => void;
  fullReviewPending: boolean;
  clarificationBusy: boolean;
  onClarificationBusyChange: (busy: boolean) => void;
  onRefreshFinalizedEstimate: () => Promise<void>;
  scopeDirty: boolean;
  scopeSavePending: boolean;
  scopeSaveSuccess: boolean;
  scopeSaveError: string | null;
  estimate: EstimateDetail;
  runningTotals: { subtotalCost: number; totalPrice: number; preTaxTotalPrice: number; taxAmount: number; marginPct: number; grossProfit: number; lineItemCount: number };
  estimateId: string;
  isDraft: boolean;
  activeStage: EstimateStage;
  onStageChange: (stage: EstimateStage) => void;
  onUpdated: (reason?: string, previousTotalMinor?: number | null) => void;
  onRemoveLineItem: (lineItemId: string) => void;
  removeLineItemPending: boolean;
  onFinalize: () => void;
  finalizePending: boolean;
  finalizeError: string | null;
  recalculationDelta: { previousTotalMinor: number; currentTotalMinor: number; reason: string } | null;
  // DES-10 Status Check: carried from the Status Check screen's "Return to
  // Estimate Review" action after the contractor confirmed no matching
  // draft was present. The finalized estimate's "Review proposal draft"
  // link carries the flag so the create action records the confirmation.
  confirmedNoMatch?: boolean;
}) {
  // DES-10-F2: the Review readiness checklist gates Finalize. The flags
  // are server state (persisted review attestations); the button stays
  // disabled until both are set, and the server enforces the same
  // preconditions in finalize() so a direct API call cannot bypass it.
  // There is no line-count gate: decision 22-B (Billy's word 2026-11-23)
  // allows finalizing a $0 estimate, so the button must not disable on
  // an empty line list.
  // DES-10 Status Check: the finalized estimate's "Review proposal draft"
  // link carries the confirmation flag when the contractor arrived from
  // the Status Check screen, so the create action records it.
  const proposalNewHref = `/projects/${projectId}/proposals/new?estimateId=${estimateId}${confirmedNoMatch ? "&confirmedNoMatch=1" : ""}`;
  const reviewChecklistComplete = estimate.exclusionsReviewedAt != null && estimate.priceSourcesReviewedAt != null;
  // Stated-total path (design §2–§3): the live variance against the
  // contractor-stated total, shown where the total renders. Basis is
  // the line sum (subtotalCost), matching the backend finalize gate —
  // not totalPrice, which adds overhead/markup/tax (Lane B).
  const statedTotalVariance =
    estimate.pricingBasis === "stated-total" && estimate.statedTotal != null
      ? computeStatedTotalVariance(estimate.statedTotal, runningTotals.subtotalCost)
      : null;
  // Decision rail (DES-10): the same readiness summary the Price stage
  // renders, computed once here so the aside needs no second pass.
  const priceReadinessSummary = summarizePriceReadiness(estimate.lineItems);
  const queryClient = useQueryClient();
  const scopeCheckHeadingId = useId();
  const clarificationKey = ["estimate-scope-clarification", estimateId, persistedScope.trim()];
  const clarification = useQuery({
    queryKey: clarificationKey,
    queryFn: () => getEstimateScopeClarification(estimateId),
    enabled: Boolean(persistedScope.trim()),
    retry: false,
  });
  // ATHENA UNDERSTOOD in the Scope stage (2026-11-30): the saved scope's
  // interpretation, re-derived on read by the same endpoint the assist
  // page reads server-side. Same failure rule as the clarification query
  // — a failed read shows the same nonblocking notice + retry as the
  // clarification's, never a blocking error state. Keyed on the trimmed
  // persisted scope so a saved scope change re-derives the summary; the
  // section is suppressed while the scope is dirty, so it never
  // describes unsaved text. The render also requires the response's
  // scopeOfWork to match the persisted scope, so a refetch can never
  // show another scope's parse (CodeRabbit #1203).
  const interpretationKey = ["estimate-scope-interpretation", estimateId, persistedScope.trim()];
  const interpretation = useQuery({
    queryKey: interpretationKey,
    queryFn: () => getSavedScopeInterpretation(estimateId),
    enabled: Boolean(persistedScope.trim()),
    retry: false,
  });
  const [openClarification, setOpenClarification] = useState<EstimateScopeClarification | null>(null);
  const scopeCheckTrigger = useRef<HTMLButtonElement>(null);
  const rememberClarification = (saved: EstimateScopeClarification) => {
    void queryClient.cancelQueries({ queryKey: clarificationKey, exact: true });
    queryClient.setQueryData(clarificationKey, saved);
  };
  const stages: Array<{ id: EstimateStage; label: string }> = [
    { id: "scope", label: "Scope" },
    { id: "items", label: "Items" },
    { id: "price", label: "Price" },
    { id: "review", label: "Review" },
  ];
  const stageIndex = stages.findIndex((stage) => stage.id === activeStage);
  const stageHeadingRefs = useRef<Partial<Record<EstimateStage, HTMLHeadingElement | null>>>({});
  const focusOnStageChange = useRef(false);
  // Advance contract (motion §06): a single copper marker moves to the
  // acknowledged active stage. Stage changes here are already acknowledged
  // (goToStage awaits a successful scope save before advancing), so the
  // marker never moves on a prediction. Geometry is measured from the live
  // buttons, so grid gaps and responsive widths stay correct; reduced
  // motion collapses the move to an instant swap via motion.css and the
  // global reduced-motion override. Focus behavior below is untouched.
  const stageNavRef = useRef<HTMLOListElement | null>(null);
  const stageButtonRefs = useRef<Partial<Record<EstimateStage, HTMLButtonElement | null>>>({});
  const [stageMarker, setStageMarker] = useState<MarkerGeometry | null>(null);

  useEffect(() => {
    const measure = () => {
      const nav = stageNavRef.current;
      const button = stageButtonRefs.current[activeStage];
      if (!nav || !button) return;
      const geometry = markerGeometry(
        { left: button.offsetLeft, width: button.offsetWidth },
        { left: nav.offsetLeft, width: nav.offsetWidth },
      );
      if (geometry) setStageMarker(geometry);
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [activeStage]);

  useEffect(() => {
    if (!focusOnStageChange.current) return;
    focusOnStageChange.current = false;
    stageHeadingRefs.current[activeStage]?.focus();
  }, [activeStage]);

  const goToStage = async (stage: EstimateStage) => {
    if (stage === activeStage || scopeSavePending || clarificationBusy) return;
    if (activeStage === "scope" && isDraft && scopeDirty) {
      const saved = await onSaveScope();
      if (!saved) return;
    }
    focusOnStageChange.current = true;
    onStageChange(stage);
  };

  // Decision rail footing action (DES-10): from another stage, navigate
  // to Scope — goToStage saves a dirty scope first, same as the stage
  // nav. Already on Scope, focus the scope-check action instead; the
  // stage heading already has focus from the navigation. When the
  // clarification form is open the trigger is hidden and the focus is a
  // no-op, which is correct — the contractor is already answering it.
  const reviewFootingsFromRail = () => {
    if (activeStage !== "scope") {
      void goToStage("scope");
      return;
    }
    scopeCheckTrigger.current?.focus();
    scopeCheckTrigger.current?.scrollIntoView({ block: "nearest" });
  };

  const advance = () => {
    const next = stages[stageIndex + 1];
    if (next) void goToStage(next.id);
  };

  return (
    <section className="space-y-4" aria-label="Estimate workflow">
      <EstimateOfflineNotice />
      <nav aria-label="Estimate stages">
        <div className="relative">
          <ol className="grid grid-cols-4 border-b border-border/70 lg:max-w-2xl lg:gap-5" ref={stageNavRef}>
            {stages.map((stage, index) => (
              <li key={stage.id} className="min-w-0">
                <button
                  ref={(node) => { stageButtonRefs.current[stage.id] = node; }}
                  type="button"
                  aria-current={activeStage === stage.id ? "step" : undefined}
                  onClick={() => void goToStage(stage.id)}
                  disabled={(scopeSavePending || clarificationBusy) && activeStage === "scope" && stage.id !== "scope"}
                  className={cn(
                    "min-h-11 w-full border-b-2 border-transparent px-1 text-xs font-semibold transition-colors lg:text-left lg:text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                    activeStage === stage.id ? "text-accent-foreground" : "text-muted-foreground"
                  )}
                >
                  <span className="mr-1 text-[10px] tabular-nums" aria-hidden="true">{index + 1}</span>
                  <span className="sr-only">Step {index + 1} of {stages.length}: </span>
                  {stage.label}
                </button>
              </li>
            ))}
          </ol>
          {stageMarker ? (
            <span
              aria-hidden="true"
              className="motion-advance-marker pointer-events-none absolute bottom-0 left-0 h-0.5 bg-primary"
              style={{ transform: `translateX(${stageMarker.left}px)`, width: `${stageMarker.width}px` }}
            />
          ) : null}
        </div>
      </nav>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(280px,0.42fr)]">
        <div className="min-w-0 bg-card px-4 py-6 sm:px-6">
          <div hidden={activeStage !== "scope"} className="space-y-4">
            <h2 ref={(node) => { stageHeadingRefs.current.scope = node; }} tabIndex={-1} className="font-heading text-xl font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">Start with the work.</h2>
            {openClarification ? (
              <EstimateScopeClarificationForm
                estimateId={estimateId}
                initial={openClarification}
                onBusyChange={onClarificationBusyChange}
                onSaved={rememberClarification}
                onBack={() => {
                  setOpenClarification(null);
                  requestAnimationFrame(() => scopeCheckTrigger.current?.focus());
                }}
                onFinalizedBack={async () => {
                  await onRefreshFinalizedEstimate();
                  setOpenClarification(null);
                  requestAnimationFrame(() => stageHeadingRefs.current.scope?.focus());
                }}
                onContinue={() => {
                  setOpenClarification(null);
                  void goToStage("items");
                }}
              />
            ) : null}
            <div hidden={openClarification !== null} className="space-y-4">
              <EstimateScopeEditor
                value={simpleScope}
                onChange={onScopeChange}
                onSave={onSaveScope}
                isDraft={isDraft}
                pending={scopeSavePending}
                saved={scopeSaveSuccess && !scopeDirty}
                error={scopeSaveError}
              />
              <div className="text-sm text-muted-foreground">
                Athena suggestions are review-first. Nothing is added automatically; open Athena review for deeper scope analysis.
              </div>
              {clarification.data && !scopeDirty ? (
                <section aria-labelledby={scopeCheckHeadingId} className="space-y-2 border-t border-border pt-3">
                  <h3 id={scopeCheckHeadingId} className="font-heading text-lg font-medium">
                    {clarification.data.answer ? "Saved footing review" : "One detail to confirm"}
                  </h3>
                  <ScopeClarificationSummary
                    clarification={clarification.data}
                    action={isDraft ? (
                      <Button
                        ref={scopeCheckTrigger}
                        type="button"
                        variant="outline"
                        size="lg"
                        className="min-h-11 w-full lg:w-auto"
                        onClick={() => setOpenClarification(clarification.data ?? null)}
                      >
                        {clarification.data.answer ? "Reopen clarification" : "Review footing assumption"}
                      </Button>
                    ) : null}
                  />
                </section>
              ) : null}
              {clarification.isError && !scopeDirty ? (
                <p className="text-sm text-destructive" role="alert">
                  Scope check could not load. <Button variant="link" className="min-h-11 px-1" onClick={() => void clarification.refetch()}>Retry scope check</Button>
                </p>
              ) : null}
              {interpretation.data?.parsedScope && !scopeDirty && interpretation.data.scopeOfWork.trim() === persistedScope.trim() ? (
                <ScopeInterpretationSummary interpretation={interpretation.data} />
              ) : null}
              {interpretation.isError && !scopeDirty ? (
                <p className="text-sm text-destructive" role="alert">
                  Athena summary could not load. <Button variant="link" className="min-h-11 px-1" onClick={() => void interpretation.refetch()}>Retry Athena summary</Button>
                </p>
              ) : null}
              <EstimateCodesHints estimateId={estimateId} />
              <StickyTaskAction label={scopeSavePending ? "Saving scope…" : "Continue to items"} onClick={advance} disabled={scopeSavePending} />
            </div>
          </div>

          <div hidden={activeStage !== "items"} className="space-y-4">
            <div>
              <h2 ref={(node) => { stageHeadingRefs.current.items = node; }} tabIndex={-1} className="font-heading text-xl font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">Estimate items</h2>
              <p className="mt-1 text-sm text-muted-foreground">{estimate.lineItems.length} saved lines · review sources, quantities and costs before pricing.</p>
            </div>
            {/* Billy 2026-12-25: materials checklist lives in Items/Review, not above the builder. */}
            {activeStage === "items" ? <EstimateMaterialsPanel estimateId={estimateId} projectId={projectId} /> : null}
            {isDraft ? <LineItemPicker estimateId={estimateId} onAdded={onUpdated} currentTotalMinor={toMinorUnits(runningTotals.totalPrice)} active={activeStage === "items"} /> : null}
            {estimate.lineItems.length === 0 ? (
              <p className="border-b border-border/70 py-4 text-sm text-muted-foreground">No line items yet.</p>
            ) : (
              <div className="space-y-4">
                <p className="text-xs text-muted-foreground">Saved internal costs. Review customer pricing in Price.</p>
                <div aria-hidden="true" className={cn("hidden gap-x-4 border-b border-border/70 pb-2 text-xs font-semibold text-muted-foreground lg:grid", estimateItemColumns)}>
                  <span>Item / pricing basis</span><span>Quantity</span><span className="text-right">Unit cost</span><span className="text-right">Line cost</span>
                </div>
                <ul aria-label="Saved estimate items" className="space-y-4">
                  {groupLineItems(estimate.lineItems).map(([section, sectionItems]) => (
                    <li key={section} className="space-y-2">
                      <h3 className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">{section}</h3>
                      <ul className="divide-y divide-border/70">
                        {sectionItems.map((lineItem) => (
                          <EditableLineItem
                            key={lineItem.id}
                            estimateId={estimateId}
                            lineItem={lineItem}
                            isDraft={isDraft}
                            onUpdated={onUpdated}
                            currentTotalMinor={toMinorUnits(runningTotals.totalPrice)}
                            onRemove={() => onRemoveLineItem(lineItem.id)}
                            removing={removeLineItemPending}
                          />
                        ))}
                      </ul>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <StickyTaskAction label="Continue to price" onClick={advance} />
          </div>

          <div hidden={activeStage !== "price"} className="space-y-4">
            <h2 ref={(node) => { stageHeadingRefs.current.price = node; }} tabIndex={-1} className="font-heading text-xl font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">Price the work</h2>
            <p className="text-sm text-muted-foreground">Use Apply or Save overhead / tax to save pricing changes. Review uses the saved estimate total.</p>
            {recalculationDelta ? (
              <PriceDelta
                previousMinor={recalculationDelta.previousTotalMinor}
                currentMinor={recalculationDelta.currentTotalMinor}
                currency="USD"
                reason={recalculationDelta.reason}
                label="Last recalculation"
              />
            ) : null}
            <PriceReadinessSignals
              lineItems={estimate.lineItems}
              marginPct={runningTotals.marginPct}
              pricingBasis={estimate.pricingBasis}
              onReviewPrices={() => void goToStage("items")}
            />
            <PricingProvenanceDisclosure
              lineItems={estimate.lineItems}
              onReviewPrices={() => void goToStage("items")}
            />
            <EstimateDirectCostBreakdown lineItems={estimate.lineItems} />
            <PricingPanel
              estimateId={estimateId}
              estimate={estimate}
              hasTaxableLineItems={estimate.lineItems.some((lineItem) => lineItem.taxable)}
              pricingModeLabel={estimate.targetMarginPct != null ? "Target margin" : "Markup"}
              isDraft={isDraft}
              onUpdated={onUpdated}
            />
            <StickyTaskAction label="Continue to review" onClick={advance} />
          </div>

          <div hidden={activeStage !== "review"} className="space-y-5">
            <div className="border-b border-border/70 pb-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Internal estimate review</p>
                  <h2 ref={(node) => { stageHeadingRefs.current.review = node; }} tabIndex={-1} className="mt-2 text-xl font-semibold text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">{projectName}</h2>
                </div>
                <StatusBadge status={estimate.status} />
              </div>
              <p className="mt-3 text-sm text-muted-foreground">{simpleScope?.trim() || "Estimate scope"}</p>
            </div>
            {activeStage === "review" ? <EstimateMaterialsPanel estimateId={estimateId} projectId={projectId} /> : null}
            {activeStage === "review" && estimate.crewPlanEnabled ? <EstimateCrewPlanPanel estimateId={estimateId} /> : null}
            <div className="space-y-3">
              <p className="text-xs text-muted-foreground">Internal line costs below are not a customer proposal. The customer-facing amount is the saved sell total.</p>
              {estimate.lineItems.map((lineItem) => (
                <div key={lineItem.id} className="flex items-start justify-between gap-4 border-b border-border/60 pb-3 text-sm">
                  <span className="min-w-0">{lineItem.description} <span className="text-muted-foreground">× {lineItem.quantity}</span></span>
                  <span className="shrink-0 font-mono font-semibold">{formatCurrency(lineItem.lineCost)}</span>
                </div>
              ))}
            </div>
            <div className="border-t border-border py-4">
              <div className="flex items-center justify-between gap-4 text-sm">
                <span className="text-muted-foreground">
                  {estimate.targetMarginPct != null
                    ? `Target margin (${formatPercent(estimate.targetMarginPct)})`
                    : `Markup (${formatPercent(estimate.profitPct ?? 0)})`}
                </span>
                <span className="font-mono tabular-nums">{formatCurrency(runningTotals.grossProfit)}</span>
              </div>
              {(estimate.discountAmount ?? 0) > 0 ? (
                <div className="mt-2 flex items-center justify-between gap-4 text-sm">
                  <span className="text-muted-foreground">Discount</span>
                  <span className="font-mono tabular-nums">-{formatCurrency(estimate.discountAmount ?? 0)}</span>
                </div>
              ) : null}
              <div className="mt-2 flex items-center justify-between gap-4 text-sm">
                <span className="text-muted-foreground">Pre-tax total</span>
                <span className="font-mono tabular-nums">{formatCurrency(runningTotals.preTaxTotalPrice)}</span>
              </div>
              <div className="mt-2 flex items-center justify-between gap-4 text-sm">
                <span className="text-muted-foreground">Tax</span>
                <span className="font-mono tabular-nums">{formatCurrency(runningTotals.taxAmount)}</span>
              </div>
              <div className="mt-3 flex items-center justify-between gap-4">
                <span className="font-medium">Estimate total</span>
                <span className="text-2xl font-semibold tabular-nums text-accent-foreground">{formatCurrency(runningTotals.totalPrice)}</span>
              </div>
              <p className="mt-2 text-sm text-muted-foreground">{formatPercent(runningTotals.marginPct)} gross margin · {runningTotals.lineItemCount} line items</p>
              {estimate.manualStatedTotal != null ? (
                <p className="mt-2 text-sm text-muted-foreground">
                  Stated total (before tax) {formatCurrency(estimate.manualStatedTotal)}
                  {estimate.manualStatedTotalVariance != null && estimate.manualStatedTotalVariance !== 0
                    ? ` · variance ${formatCurrency(estimate.manualStatedTotalVariance)} — lines or pricing changed after the total was stated; re-enter the stated total in the Price step to re-derive the discount`
                    : " · variance $0.00"}
                </p>
              ) : null}
              {estimate.pricingBasis === "stated-total" ? (
                <p className="mt-2 text-sm text-muted-foreground">
                  {OWNER_STATED_LABEL}
                  {estimate.statedTotal != null ? ` · stated total ${formatCurrency(estimate.statedTotal)}` : ""}
                  {statedTotalVariance !== null && statedTotalVariance !== 0
                    ? ` · variance ${formatCurrency(statedTotalVariance)} — finalize is blocked until the lines sum to the stated total`
                    : ""}
                </p>
              ) : null}
            </div>
            <EstimateCodesHints estimateId={estimateId} />
            {isDraft ? (
              <>
                <FootingAssumptionReview
                  clarification={clarification.data}
                  clarificationEnabled={Boolean(persistedScope.trim())}
                  clarificationPending={clarification.isPending}
                  clarificationFailed={clarification.isError}
                  onRetry={() => void clarification.refetch()}
                  onReviewInScope={() => void goToStage("scope")}
                />
                <PriceReadinessSignals
                  lineItems={estimate.lineItems}
                  marginPct={runningTotals.marginPct}
                  pricingBasis={estimate.pricingBasis}
                  onReviewPrices={() => void goToStage("items")}
                />
                <PricingProvenanceDisclosure lineItems={estimate.lineItems} onReviewPrices={() => void goToStage("items")} />
                <EstimateReviewChecklist
                  estimateId={estimateId}
                  exclusionsReviewedAt={estimate.exclusionsReviewedAt}
                  priceSourcesReviewedAt={estimate.priceSourcesReviewedAt}
                />
                <p className="text-sm text-muted-foreground">Finalizing locks this reviewed estimate version. The next step is creating the customer proposal. Nothing is sent to the customer by finalizing.</p>
                {finalizeError ? <EstimateFinalizationError message={finalizeError} /> : null}
                <StickyTaskAction label={finalizePending ? "Finalizing…" : finalizeError ? "Retry finalization" : "Finalize estimate"} onClick={onFinalize} disabled={finalizePending || !reviewChecklistComplete} />
              </>
            ) : (
              <Link href={proposalNewHref} className={buttonVariants({ variant: "default" }) + " flex min-h-11 w-full items-center justify-center"}>
                Review proposal draft
              </Link>
            )}
          </div>
        </div>
        <aside
          aria-label="Estimate decision support"
          className={cn("dark min-w-0 space-y-5 bg-background p-6 text-foreground lg:sticky lg:top-20", activeStage !== "scope" && "hidden lg:block")}
        >
          <div className="space-y-3 border-b border-primary/40 pb-5">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent-foreground">Athena / Estimate context</p>
            <p className="text-sm text-muted-foreground">{estimate.pricingBasis === "stated-total" ? "Contractor-stated total" : "Saved estimate total"}</p>
            <p className="font-mono text-3xl tabular-nums">{formatCurrency(runningTotals.totalPrice)}</p>
            {estimate.pricingBasis === "stated-total" && estimate.statedTotal != null ? (
              <p className="text-xs text-muted-foreground">
                {OWNER_STATED_LABEL} · stated {formatCurrency(estimate.statedTotal)}
                {statedTotalVariance !== null && statedTotalVariance !== 0
                  ? ` · variance ${formatCurrency(statedTotalVariance)} — the lines no longer sum to the stated total`
                  : " · variance $0.00"}
              </p>
            ) : null}
            <p className="text-xs text-muted-foreground">Saved pricing snapshot. Suggestions stay separate until you review and add them.</p>
          </div>
          <EstimateDecisionRail
            clarification={clarification.data}
            clarificationQuery={{
              isPending: clarification.isPending,
              isError: clarification.isError,
              enabled: Boolean(persistedScope.trim()),
            }}
            summary={priceReadinessSummary}
            activeStage={activeStage}
            isDraft={isDraft}
            disabled={scopeSavePending || clarificationBusy}
            onReviewFootings={reviewFootingsFromRail}
            onGoToStage={(stage) => void goToStage(stage)}
          />
          <ContextualAthenaPanel
            estimateId={estimateId}
            projectId={projectId}
            scopeOfWork={simpleScope}
            isDraft={isDraft}
            headingId="estimate-contextual-athena-heading"
            onOpenFullReview={onOpenFullReview}
            fullReviewPending={fullReviewPending}
          />
        </aside>
      </div>
    </section>
  );
}

/** Focus the visible recovery message only after an actual failed finalize write. */
function EstimateFinalizationError({ message }: { message: string }) {
  const noticeRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    const notice = noticeRef.current;
    // Keep focus out of hidden stages and never imply the failed write succeeded.
    if (!notice || notice.getClientRects().length === 0) return;
    notice.focus({ preventScroll: true });
    notice.scrollIntoView({ block: "center", behavior: "instant" });
  }, [message]);

  return (
    <p
      ref={noticeRef}
      role="alert"
      tabIndex={-1}
      className="w-full scroll-mb-44 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      Finalization failed. {message} Your saved draft remains available. Retry when ready.
    </p>
  );
}

/**
 * DES-10-F2 — Review readiness checklist (Figma 378:443 / 287:240).
 * Two persisted attestations gate `Finalize estimate`. There is no
 * line-count gate: decision 22-B (Billy's word 2026-11-23) allows
 * finalizing a $0 estimate, so the checklist attestation is the gate,
 * not the line count. The checked state is server state: each toggle
 * PATCHes the estimate through the existing draft-update path
 * (`exclusionsReviewed` / `priceSourcesReviewed`), so a completed
 * checklist survives a reload. Since issue #1392 (Dec 11 2026) the
 * tick also writes into the query cache optimistically, per field,
 * so the box and the Finalize gate reflect the tap immediately; the
 * PATCH response confirms the stored timestamp and a failed save
 * rolls that field back to the server value. The backend finalize
 * transition still enforces both attestations, so an optimistic tick
 * can never finalize an unreviewed estimate.
 *
 * Each attestation saves independently (beta item #13, Dec 1 2026):
 * the two boxes used to share one mutation and both were disabled
 * while either save was pending, so a fast tap on the second box
 * while the first save was still in flight was silently swallowed —
 * no PATCH, no checkmark, no feedback — and the box looked unsaved
 * until a reload. Each box now has its own mutation and is disabled
 * only while its own save is pending, with a per-item "Saving…"
 * state so every tap produces visible feedback; the server-confirmed
 * refresh then shows the tick as saved without a reload. The backend
 * updates only the field present in the PATCH and concurrent PATCHes
 * serialize on the estimate row lock, so two overlapping saves are
 * safe.
 *
 * Dec 9 2026 staging walkthrough (P1): ticking both boxes together
 * still lost the first checkbox, even with the independent saves —
 * each box had to be ticked separately with a wait. The independent
 * mutations and the sequence-guarded refresh were verified sound, so
 * the remaining failure was a transient save failure being terminal:
 * the two PATCHes run as concurrent transactions against a backend
 * pool with connection_limit=1, so one can fail with a transient
 * 5xx while the other succeeds, and a mutation with no retry left
 * that box unchecked. Worse, the shared error state was cleared by
 * the other box's success, so the failed box looked silently
 * unsaved — no error, no tick. Each save now retries once on a
 * transient failure (5xx or no HTTP status, i.e. the request never
 * reached the backend) and carries its own per-item error, so one
 * box's success can never clear — or hide — the other's failure.
 * 4xx failures never retry: a validation or not-a-draft rejection
 * would fail again unchanged.
 *
 * Shipped items only. Figma item 01 (reconcile the $1,670 difference)
 * depends on DES-10-F4 (no imported-draft concept exists). Item 02
 * (review the footing assumption) is the `FootingAssumptionReview`
 * section rendered above this checklist in the Review stage: its state
 * derives from the persisted DES-10-F1 clarification answer and it does
 * not gate finalization.
 */
/**
 * ATHENA UNDERSTOOD in the Scope stage (2026-11-30, Billy's word "Put it
 * in the builder Scope stage too"): the saved scope's parsed-scope
 * summary, re-derived on read by the same endpoint the assist route
 * reads server-side. Read-only display of deterministic parse data —
 * detected trade, quantities, materials, site constraints, missing
 * information — in the Figma one-line style ("192 sq ft · demolition &
 * disposal · PT framing and decking", frame 383:302). Quantities render
 * from the parser's own source text so the wording stays the
 * contractor's, never a re-mapped unit label. It never feeds
 * suggestions or apply: no button, no mutation, no draft input. Renders
 * nothing when the scope has no parsed scope or the parse carries
 * nothing to summarize. A failed read is disclosed by the nonblocking
 * notice at the call site (same pattern as the clarification's
 * "Scope check could not load"); the summary itself never renders
 * error UI.
 */
function ScopeInterpretationSummary({ interpretation }: { interpretation: SavedScopeInterpretation }) {
  const parsed = interpretation.parsedScope;
  if (parsed === null) return null;
  const summaryParts = [
    ...parsed.quantities.map((quantity) => (quantity.sourceText.trim() ? quantity.sourceText : `${quantity.value} ${quantity.unit}`)),
    ...parsed.materials,
  ];
  const detectedTrade = parsed.detectedTrade ?? interpretation.detectedTrade;
  if (
    summaryParts.length === 0 &&
    !detectedTrade &&
    parsed.siteConstraints.length === 0 &&
    parsed.missingInformation.length === 0
  ) {
    return null;
  }
  return (
    <section aria-label="Athena understood" className="space-y-2 border-t border-border pt-3">
      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent-foreground">Athena understood</p>
      {summaryParts.length > 0 ? <p className="text-sm">{summaryParts.join(" · ")}</p> : null}
      {detectedTrade ? (
        <p className="text-sm text-muted-foreground">
          Detected trade: {detectedTrade}
          {interpretation.confidenceScore ? ` · ${interpretation.confidenceScore}% confidence` : ""}
        </p>
      ) : null}
      {parsed.siteConstraints.length > 0 ? (
        <p className="text-sm text-muted-foreground">Site constraints: {parsed.siteConstraints.join("; ")}</p>
      ) : null}
      {parsed.missingInformation.length > 0 ? (
        <p className="text-sm text-muted-foreground">Still to confirm: {parsed.missingInformation.join("; ")}</p>
      ) : null}
    </section>
  );
}

/**
 * DES-10 Review item 02 — footing assumption (Figma 378:443 / 287:240).
 * A status row, not a third checkbox: the state derives from the
 * persisted DES-10-F1 clarification answer, so there is nothing to
 * attest by checking a box — a derived checkbox the contractor cannot
 * toggle would misread as an attestation. It does NOT gate finalization:
 * the two-item gate (decision 22-B) is unchanged, and making the footing
 * review gating needs a founder decision. Rendered only for drafts and
 * only when the scope raises a footing question; otherwise null. The
 * clarification query is disabled when no scope text is saved, so the
 * row also renders nothing in that case: with the query disabled its
 * data stays `undefined` and `isPending` stays true forever, and
 * rendering a "Checking scope…" row for a check that will never run
 * would be a permanent spinner.
 */
function FootingAssumptionReview({
  clarification,
  clarificationEnabled,
  clarificationPending,
  clarificationFailed,
  onRetry,
  onReviewInScope,
}: {
  clarification: EstimateScopeClarification | null | undefined;
  clarificationEnabled: boolean;
  clarificationPending: boolean;
  clarificationFailed: boolean;
  onRetry: () => void;
  onReviewInScope: () => void;
}) {
  if (!clarificationEnabled || clarification === null) return null;
  return (
    <section aria-label="Footing assumption review" className="space-y-3 rounded-lg border border-border/70 bg-muted/10 p-4">
      <div>
        <h3 className="text-sm font-semibold text-foreground">Review the footing assumption</h3>
        <p className="mt-1 text-xs text-muted-foreground">Footing replacement is unconfirmed — review before pricing replacement.</p>
      </div>
      {/* The status text lives in one persistent polite live region so a
        completed scope check is announced without moving focus; the
        Scope action stays outside it (CodeRabbit Minor on PR #1179).
        The failed load keeps its own assertive alert outside the polite
        region instead of nesting live regions. */}
      {clarificationFailed ? (
        <p className="text-sm text-destructive" role="alert">
          Scope check could not load. <Button variant="link" className="min-h-11 px-1" onClick={onRetry}>Retry scope check</Button>
        </p>
      ) : (
        <>
          <div role="status" className="space-y-3">
            {clarificationPending ? (
              <p className="text-sm text-muted-foreground">Checking scope…</p>
            ) : clarification?.answer ? (
              <>
                <p className="text-sm font-medium">{clarification.answer.kind === "details" ? "Detail recorded" : "Assumption kept"}</p>
                {clarification.answer.kind === "details" && clarification.answer.detail ? (
                  <p className="whitespace-pre-wrap break-words text-sm text-muted-foreground">{clarification.answer.detail}</p>
                ) : (
                  <p className="text-sm text-muted-foreground">Replacement stays unconfirmed until a site check — review before pricing it.</p>
                )}
              </>
            ) : (
              <>
                <p className="text-sm font-medium">No answer yet</p>
                <p className="text-sm text-muted-foreground">Existing footing suitability is unknown. Replacement is unconfirmed — review before pricing it.</p>
              </>
            )}
          </div>
          {clarificationPending ? null : (
            <Button type="button" variant="outline" size="sm" onClick={onReviewInScope}>Review in Scope</Button>
          )}
        </>
      )}
      <p className="text-xs text-muted-foreground">This review does not block finalizing — exclusions and price sources are the finalize gate.</p>
    </section>
  );
}

/**
 * Retryable checklist-save failure: a 5xx, or no HTTP status at all
 * (the request never reached the backend — network failure). 4xx
 * responses never retry: validation, auth, and not-a-draft
 * rejections would fail again unchanged. ClientApiError carries the
 * status; a bare network TypeError carries none.
 */
function isRetryableChecklistSaveError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const status = (error as { status?: unknown }).status;
  if (status === undefined) return true;
  return typeof status === "number" && status >= 500;
}

function EstimateReviewChecklist({
  estimateId,
  exclusionsReviewedAt,
  priceSourcesReviewedAt,
}: {
  estimateId: string;
  exclusionsReviewedAt: string | null;
  priceSourcesReviewedAt: string | null;
}) {
  const queryClient = useQueryClient();
  // Per-item errors (Dec 9 2026 walkthrough): a shared error was
  // cleared by the other box's success, so a failed save could look
  // silently unsaved. Each box owns its failure message.
  const [exclusionsError, setExclusionsError] = useState<string | null>(null);
  const [priceSourcesError, setPriceSourcesError] = useState<string | null>(null);
  const exclusionsId = useId();
  const priceSourcesId = useId();

  // Optimistic per-field save state (issue #1392, Dec 11 2026): the
  // tick writes into the estimate query cache immediately, so the box
  // and the Finalize gate reflect the tap without waiting on the
  // PATCH plus a follow-up GET (the old flow left the box unchecked
  // and Finalize blocked on slow saves, and a failed refresh showed
  // the saved tick only after a reload). Each mutation touches only
  // its own field: the PATCH response confirms that field's stored
  // timestamp, and a failed save rolls that field back without
  // disturbing the other box. No refresh GET follows the PATCH — the
  // response already carries the confirmed value, and a stale refresh
  // landing late could only revert the other box's tick. Each cache
  // write stamps its field (recordChecklistWrite) so a refresh already
  // in flight overlays the newer attestation instead of clobbering it
  // with its older GET payload. The server
  // finalize gate is unchanged and authoritative.
  const checklistMutation = (field: ChecklistField, bodyKey: "exclusionsReviewed" | "priceSourcesReviewed", setError: (message: string | null) => void) => ({
    mutationFn: (reviewed: boolean) =>
      clientFetch<Estimate>(`/estimates/${estimateId}`, {
        method: "PATCH",
        body: JSON.stringify({ [bodyKey]: reviewed }),
      }),
    onMutate: async (reviewed: boolean) => {
      await queryClient.cancelQueries({ queryKey: ["estimate", estimateId], exact: true });
      const previous = queryClient.getQueryData<EstimateDetail>(["estimate", estimateId])?.[field] ?? null;
      recordChecklistWrite(estimateId, field);
      queryClient.setQueryData<EstimateDetail>(["estimate", estimateId], (old) =>
        applyChecklistAttestation(old, field, reviewed, new Date().toISOString()),
      );
      return { previous };
    },
    onSuccess: (saved: Estimate) => {
      setError(null);
      recordChecklistWrite(estimateId, field);
      queryClient.setQueryData<EstimateDetail>(["estimate", estimateId], (old) =>
        applyChecklistValue(old, field, saved[field]),
      );
    },
    onError: (err: unknown, _reviewed: boolean, context: { previous: string | null } | undefined) => {
      recordChecklistWrite(estimateId, field);
      queryClient.setQueryData<EstimateDetail>(["estimate", estimateId], (old) =>
        applyChecklistValue(old, field, context?.previous ?? null),
      );
      setError(err instanceof Error ? err.message : "Unable to save the review checklist. Try again.");
    },
    // One bounded retry on a transient failure (Dec 9 2026
    // walkthrough): the two PATCHes run as concurrent transactions
    // against a backend pool with connection_limit=1, so one can fail
    // with a transient 5xx while the other succeeds. The PATCH only
    // sets its own field, so a retried save is idempotent; the
    // optimistic tick stays visible across the retry and rolls back
    // only if the retry also fails.
    retry: (failureCount: number, error: unknown) => failureCount < 1 && isRetryableChecklistSaveError(error),
    retryDelay: 500,
  });

  const saveExclusions = useMutation(checklistMutation("exclusionsReviewedAt", "exclusionsReviewed", setExclusionsError));
  const savePriceSources = useMutation(checklistMutation("priceSourcesReviewedAt", "priceSourcesReviewed", setPriceSourcesError));

  const complete = exclusionsReviewedAt != null && priceSourcesReviewedAt != null;

  return (
    <section aria-label="Review readiness checklist" className="space-y-3 rounded-lg border border-border/70 bg-muted/10 p-4">
      <div>
        <h3 className="text-sm font-semibold text-foreground">Before finalizing</h3>
        <p className="mt-1 text-xs text-muted-foreground">Finalizing stays blocked until exclusions and price sources have been reviewed.</p>
      </div>
      <div className="space-y-3">
        <div className="flex items-start gap-3">
          <Checkbox
            id={exclusionsId}
            checked={exclusionsReviewedAt != null}
            disabled={saveExclusions.isPending}
            onCheckedChange={(checked) => saveExclusions.mutate(checked === true)}
            className="mt-0.5"
          />
          <div className="min-w-0">
            <Label htmlFor={exclusionsId} className="text-sm font-medium">Exclusions reviewed</Label>
            <p className="mt-0.5 text-xs text-muted-foreground">Confirm the exclusions that will appear on the customer proposal have been reviewed. Exclusions are entered on the proposal form after finalizing.</p>
            {saveExclusions.isPending ? <p role="status" className="mt-0.5 text-xs text-muted-foreground">Saving…</p> : null}
            {exclusionsError ? <p role="alert" className="mt-0.5 text-xs text-destructive">{exclusionsError}</p> : null}
          </div>
        </div>
        <div className="flex items-start gap-3">
          <Checkbox
            id={priceSourcesId}
            checked={priceSourcesReviewedAt != null}
            disabled={savePriceSources.isPending}
            onCheckedChange={(checked) => savePriceSources.mutate(checked === true)}
            className="mt-0.5"
          />
          <div className="min-w-0">
            <Label htmlFor={priceSourcesId} className="text-sm font-medium">Price sources reviewed</Label>
            <p className="mt-0.5 text-xs text-muted-foreground">Confirm each line&apos;s Costbook price source was reviewed in Items before adding.</p>
            {savePriceSources.isPending ? <p role="status" className="mt-0.5 text-xs text-muted-foreground">Saving…</p> : null}
            {priceSourcesError ? <p role="alert" className="mt-0.5 text-xs text-destructive">{priceSourcesError}</p> : null}
          </div>
        </div>
      </div>
      {complete ? <p className="text-xs text-muted-foreground">Checklist complete — Finalize estimate is available.</p> : null}
    </section>
  );
}

/** Price readiness signals (DES-10-F3): missing / stale supplier prices, low margin, omission check. Display only — nothing here reprices a line or blocks finalization. */
function PriceReadinessSignals({
  lineItems,
  marginPct,
  pricingBasis,
  onReviewPrices,
}: {
  lineItems: LineItem[];
  marginPct: number;
  pricingBasis?: string | null;
  onReviewPrices: () => void;
}) {
  const summary = summarizePriceReadiness(lineItems);
  // Stated-total path (design §6): the Low-margin badge is suppressed
  // for stated-total labor-only estimates — the contractor's rate IS the
  // price, and the system holds no separate cost basis from which a
  // margin could be computed. The stored marginPct stays 0 in data.
  const statedTotalLaborOnly = isStatedTotalLaborOnly(pricingBasis, lineItems);
  const lowMargin = isLowGrossMargin(marginPct) && !statedTotalLaborOnly;
  const attentionCount = summary.missing + summary.toReview;
  const namedLines = (names: string[], limit = 3) =>
    names.length > limit ? `${names.slice(0, limit).join(", ")} +${names.length - limit} more` : names.join(", ");
  return (
    <section aria-label="Pricing readiness" className="space-y-3 rounded-lg border border-border/70 bg-muted/10 p-4">
      <div>
        <h3 className="text-sm font-semibold text-foreground">Pricing readiness</h3>
        <p className="mt-1 text-xs text-muted-foreground">Missing and stale supplier prices, and lump-sum allowance lines, on the saved lines. This check never changes a price.</p>
      </div>
      {attentionCount > 0 || summary.unchecked > 0 || lowMargin || summary.allowances > 0 || summary.ownerStated > 0 || statedTotalLaborOnly ? (
        <ul className="flex flex-wrap gap-2" aria-label="Price readiness signals">
          {summary.missing > 0 ? (
            <li><Badge variant="destructive">{summary.missing} missing {summary.missing === 1 ? "price" : "prices"}</Badge></li>
          ) : null}
          {summary.toReview > 0 ? (
            <li><Badge variant="outline">{summary.toReview} to review</Badge></li>
          ) : null}
          {summary.unchecked > 0 ? (
            <li><Badge variant="outline">{summary.unchecked} unchecked</Badge></li>
          ) : null}
          {summary.allowances > 0 ? (
            <li><Badge variant="outline">{summary.allowances} {summary.allowances === 1 ? "allowance" : "allowances"}{summary.allowanceTotal !== null ? ` · ${formatCurrency(summary.allowanceTotal)}` : ""}</Badge></li>
          ) : null}
          {summary.ownerStated > 0 ? (
            <li><Badge variant="outline">{summary.ownerStated} contractor-stated {summary.ownerStated === 1 ? "rate" : "rates"}</Badge></li>
          ) : null}
          {statedTotalLaborOnly ? (
            <li><Badge variant="outline">{OWNER_STATED_MARGIN_NOTE}</Badge></li>
          ) : null}
          {lowMargin ? (
            <li><Badge variant="outline">Low margin: {formatPercent(marginPct)}</Badge></li>
          ) : null}
        </ul>
      ) : null}
      {attentionCount > 0 ? (
        <div className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm text-warning" role="alert">
          <p>
            Supplier prices need action —{" "}
            {summary.missing > 0 ? `${namedLines(summary.missingLines)} ${summary.missing === 1 ? "has" : "have"} no recorded supplier cost.` : null}
            {summary.missing > 0 && summary.toReview > 0 ? " " : null}
            {summary.toReview > 0 ? `${namedLines(summary.toReviewLines)} ${summary.toReview === 1 ? "needs" : "need"} a price review.` : null}
          </p>
          <Button type="button" variant="outline" size="sm" className="mt-2" onClick={onReviewPrices}>
            Review in Items
          </Button>
        </div>
      ) : null}
      <p className="text-sm text-muted-foreground">
        {summary.unchecked > 0
          ? `Omission check incomplete · ${summary.unchecked} ${summary.unchecked === 1 ? "price" : "prices"} could not be checked${attentionCount > 0 ? ` · ${summary.missing} missing · ${summary.toReview} to review` : ""}.`
          : attentionCount > 0
            ? `Omission check: ${summary.missing} missing · ${summary.toReview} to review.`
            : "Omission check complete · no missing or stale prices."}
      </p>
      {summary.allowances > 0 ? (
        <p className="text-sm text-muted-foreground">
          Allowances: {summary.allowances} lump-sum {summary.allowances === 1 ? "line" : "lines"}
          {summary.allowanceTotal !== null ? ` · ${formatCurrency(summary.allowanceTotal)}` : ""}
          {summary.unsetAllowances > 0
            ? ` · ${summary.unsetAllowances} ${summary.unsetAllowances === 1 ? "has" : "have"} no amount set — ${namedLines(summary.unsetAllowanceLines)}.`
            : "."}
        </p>
      ) : null}
      {summary.ownerStated > 0 ? (
        <p className="text-sm text-muted-foreground">
          {OWNER_STATED_LABEL}: {summary.ownerStated} {summary.ownerStated === 1 ? "line" : "lines"} priced from the contractor&apos;s stated rates — {namedLines(summary.ownerStatedLines)}.
        </p>
      ) : null}
    </section>
  );
}

/** Pricing provenance disclosure (DES-10, Figma 378:442): what backs the saved prices. Display only — nothing here reprices a line, and no price is upgraded to "verified". The counts come from the same readiness summary as the signals above; source identity (Costbook / assembly / custom) is the per-line source the Items stage already shows. */
function PricingProvenanceDisclosure({
  lineItems,
  onReviewPrices,
}: {
  lineItems: LineItem[];
  onReviewPrices: () => void;
}) {
  const summary = summarizePriceReadiness(lineItems);
  const costbook = lineItems.filter((line) => line.costItemId !== null).length;
  const assemblies = lineItems.filter((line) => line.costItemId === null && line.assemblyId !== null).length;
  const custom = lineItems.length - costbook - assemblies;
  const parts: string[] = [];
  if (summary.supplierCurrent > 0) parts.push(`${summary.supplierCurrent} current supplier ${summary.supplierCurrent === 1 ? "price" : "prices"}`);
  if (summary.noSupplierEvidence > 0) parts.push(`${summary.noSupplierEvidence} ${summary.noSupplierEvidence === 1 ? "line" : "lines"} with no supplier evidence`);
  if (summary.ownerStated > 0) parts.push(`${summary.ownerStated} contractor-stated ${summary.ownerStated === 1 ? "rate" : "rates"}`);
  if (summary.toReview > 0) parts.push(`${summary.toReview} to review`);
  if (summary.missing > 0) parts.push(`${summary.missing} missing`);
  if (summary.unchecked > 0) parts.push(`${summary.unchecked} unchecked`);
  return (
    <section aria-label="Pricing provenance" className="space-y-3 rounded-lg border border-border/70 bg-muted/10 p-4">
      <div>
        <h3 className="text-sm font-semibold text-foreground">Pricing provenance</h3>
        <p className="mt-1 text-xs text-muted-foreground">What backs the saved prices on this estimate.</p>
      </div>
      {lineItems.length === 0 ? (
        <p className="text-sm text-muted-foreground">Add priced items in Items to see pricing provenance.</p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">{parts.join(" · ")}.</p>
          <p className="text-sm text-muted-foreground">
            Sources: {costbook} Costbook · {assemblies} assembly · {custom} custom.
          </p>
          <p className="text-sm text-muted-foreground">Source, region and freshness stay visible. Athena never marks a price verified without evidence.</p>
          <p className="text-sm text-muted-foreground">Per-line supplier name and price date are not attached to estimate lines — freshness is the readiness status above; source identity is shown per line in Items.</p>
          <Button type="button" variant="outline" size="sm" onClick={onReviewPrices}>
            Review in Items
          </Button>
        </>
      )}
    </section>
  );
}

/** Builder-wide offline notice (DES-10, Figma 287:201 / 1045:28935). Follows the Today / Field pattern (`navigator.onLine` + `online` / `offline` listeners): the notice shows on every stage while offline and clears on reconnect. The copy states the shipped truth — the builder's saves use TanStack Query's default mutation network mode, which PAUSES a save attempted offline and sends it on reconnect while the page stays open, so the notice tells the contractor to keep the page open rather than claiming nothing is queued. */
function EstimateOfflineNotice() {
  const [online, setOnline] = useState(true);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  if (online) return null;
  return (
    <p role="status" className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm text-warning">
      You&apos;re offline. Saves are held until you reconnect — keep this page open so they can send.
    </p>
  );
}

function EstimateDirectCostBreakdown({ lineItems }: { lineItems: LineItem[] }) {
  const amounts = groupSavedDirectCosts(lineItems);
  const readiness = summarizePriceReadiness(lineItems);
  return (
    <section aria-label="Internal direct cost breakdown" className="space-y-3 rounded-lg border border-border/70 bg-muted/10 p-4">
      <div>
        <h3 className="text-sm font-semibold text-foreground">Internal direct costs</h3>
        <p className="mt-1 text-xs text-muted-foreground">Saved line costs by type, excluding markup, overhead and tax. Not a customer proposal.</p>
      </div>
      {lineItems.length === 0 ? <p className="text-sm text-muted-foreground">Add priced items in Items to see the breakdown.</p> : (
        <dl className="space-y-2 text-sm">
          {amounts.map((item) => {
            const counts = priceReadinessCountsFor(readiness, item.type);
            const allowanceCount = allowanceCountFor(readiness, item.type);
            return (
              <div key={item.type} className="flex items-center justify-between gap-3">
                <dt>
                  {item.label}
                  {counts.missing > 0 || counts.toReview > 0 || counts.unchecked > 0 || allowanceCount > 0 ? (
                    <span className="text-muted-foreground">
                      {" · "}
                      {counts.missing > 0 ? `${counts.missing} missing` : ""}
                      {counts.missing > 0 && counts.toReview > 0 ? " · " : ""}
                      {counts.toReview > 0 ? `${counts.toReview} to review` : ""}
                      {(counts.missing > 0 || counts.toReview > 0) && counts.unchecked > 0 ? " · " : ""}
                      {counts.unchecked > 0 ? `${counts.unchecked} unchecked` : ""}
                      {(counts.missing > 0 || counts.toReview > 0 || counts.unchecked > 0) && allowanceCount > 0 ? " · " : ""}
                      {allowanceCount > 0 ? `${allowanceCount} ${allowanceCount === 1 ? "allowance" : "allowances"}` : ""}
                    </span>
                  ) : null}
                </dt>
                <dd className="font-mono tabular-nums">{item.amount === null ? "Unavailable" : formatCurrency(item.amount)}</dd>
              </div>
            );
          })}
        </dl>
      )}
    </section>
  );
}


function LineItemPicker({ estimateId, onAdded, currentTotalMinor, active }: { estimateId: string; onAdded: (reason?: string, previousTotalMinor?: number | null) => void; currentTotalMinor: number | null; active: boolean }) {
  const queryClient = useQueryClient();
  const catalogPanelId = useId();
  const customPanelId = useId();
  const customInputRef = useRef<HTMLInputElement>(null);
  const [entryMode, setEntryMode] = useState<"catalog" | "custom" | null>(null);
  const [catalogKind, setCatalogKind] = useState<"assemblies" | "costItems">("assemblies");
  const searchInputRef = useRef<HTMLInputElement>(null);
  const quantityInputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [selected, setSelected] = useState<PickerResult | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [quantity, setQuantity] = useState("1");
  const [section, setSection] = useState("Demolition");
  const [costType, setCostType] = useState<LineItem["costType"] | "">("");
  const [taxable, setTaxable] = useState(false);
  const [custom, setCustom] = useState({ description: "", unitOfMeasure: "EA", unitCost: "", quantity: "1", section: "Reconstruction / Finish", costType: "labor" as LineItem["costType"], taxable: false });
  const [error, setError] = useState<string | null>(null);

  // Walkthrough P2 (Dec 9, 2026): prefill the custom labor line's unit cost
  // with the org's default labor rate from Settings > Pricing. The prefill
  // is a starting point only — the rate stays editable per line, and the
  // backend applies the same default if a labor line is submitted without
  // a rate. The ref keeps a cleared field from being refilled after the
  // contractor deliberately empties it; it resets after each successful
  // add so the next fresh labor line is prefilled again.
  const { data: pricingDefaults } = useQuery({
    queryKey: ["organization-pricing-defaults"],
    queryFn: async (): Promise<{ laborRate: string }> => {
      const response = await clientFetch<OrganizationSettingsResponse>("/settings");
      return { laborRate: response.settings.laborRate ?? "" };
    },
    staleTime: 5 * 60 * 1000,
  });
  const defaultLaborRate = pricingDefaults?.laborRate.trim() ?? "";
  const defaultLaborRateAppliedRef = useRef<string | null>(null);
  // Line-add idempotency (issue #1392): one intent keeps one sourceKey
  // across double-clicks and retries until it succeeds, so the
  // backend (estimateId, sourceKey) dedupe can actually engage — the
  // catalog add used to mint a fresh key per click and the custom add
  // sent none, so a slow save plus a second tap duplicated the line.
  // The in-flight refs guard synchronously, before isPending state
  // re-renders the button disabled. Intents clear on success so an
  // identical intentional add afterwards is a new line.
  const catalogLineIntentRef = useRef<LineIntent | null>(null);
  const catalogLineAddInFlightRef = useRef(false);
  const customLineIntentRef = useRef<LineIntent | null>(null);
  const customLineAddInFlightRef = useRef(false);
  useEffect(() => {
    // The default is a per-hour rate: only prefill it for an hourly unit.
    // A labor line measured in SF, DAY, EA, or any other unit keeps a
    // blank cost so the contractor enters an explicit per-unit cost —
    // prefilling $40/hr as $40/SF would silently invent a price, and the
    // backend rejects the default for non-hourly units.
    if (custom.costType !== "labor" || custom.unitCost !== "" || !defaultLaborRate || !isHourlyUnitOfMeasure(custom.unitOfMeasure)) return;
    if (defaultLaborRateAppliedRef.current === defaultLaborRate) return;
    defaultLaborRateAppliedRef.current = defaultLaborRate;
    setCustom((prev) => (prev.costType === "labor" && prev.unitCost === "" && isHourlyUnitOfMeasure(prev.unitOfMeasure) ? { ...prev, unitCost: defaultLaborRate } : prev));
  }, [custom.costType, custom.unitCost, custom.unitOfMeasure, defaultLaborRate]);

  useEffect(() => {
    const timeout = setTimeout(() => setDebouncedQuery(query), 300);
    return () => clearTimeout(timeout);
  }, [query]);

  const { data: searchData, isFetching: searchPending, isError: searchFailed, error: searchError } = useQuery({
    queryKey: ["item-search", catalogKind, debouncedQuery],
    queryFn: async (): Promise<{ items: PickerResult[]; failedSources: string[] }> => {
      if (!debouncedQuery) return { items: [], failedSources: [] };
      const [costItemsResult, assembliesResult, starterCatalogResult] = await Promise.allSettled([
        catalogKind === "costItems" ? clientFetch<{ id: string; name: string; code: string; unitOfMeasure: string; source?: "organization" | "knowledge-reference"; referenceUnitCost?: number | null }[]>(
          `/cost-database/cost-items/search?q=${encodeURIComponent(debouncedQuery)}`
        ) : Promise.resolve([]),
        catalogKind === "assemblies" ? clientFetch<Array<{ id: string; name: string; code: string; unitOfMeasure: string; description?: string | null; source?: "organization" | "knowledge-reference" }>>(
          `/assemblies/search?q=${encodeURIComponent(debouncedQuery)}`
        ) : Promise.resolve([]),
        catalogKind === "assemblies" ? clientFetch<{
          items: StarterCatalogTemplate[];
        }>("/assemblies/starter-catalog") : Promise.resolve({ items: [] }),
      ]);
      const costItems = costItemsResult.status === "fulfilled" ? costItemsResult.value : [];
      const assemblies = assembliesResult.status === "fulfilled" ? assembliesResult.value : [];
      const normalizedQuery = debouncedQuery.trim().toLowerCase();
      const installedCodes = new Set(assemblies.map((assembly) => assembly.code));
      const starterAssemblies = starterCatalogResult.status === "fulfilled"
        ? starterCatalogResult.value.items
            .filter((template) => !installedCodes.has(template.code))
            .filter((template) =>
              [template.name, template.code, template.trade, template.description]
                .some((value) => value.toLowerCase().includes(normalizedQuery))
            )
            .slice(0, 12)
        : [];
      const items: PickerResult[] = [
        ...assemblies.map((assembly) => ({ ...assembly, kind: (assembly.source === "knowledge-reference" ? "referenceAssembly" : "assembly") as PickerResult["kind"] })),
        ...starterAssemblies.map((template) => ({
          id: template.id,
          name: template.name,
          code: template.code,
          unitOfMeasure: template.unitOfMeasure,
          description: template.description,
          kind: "starterAssembly" as const,
          starterTemplate: template,
        })),
        ...costItems.map((costItem) => ({ ...costItem, kind: (costItem.source === "knowledge-reference" ? "referenceCostItem" : "costItem") as PickerResult["kind"] })),
      ];
      if (
        items.length === 0 &&
        (catalogKind === "costItems" ? costItemsResult.status === "rejected" :
          assembliesResult.status === "rejected" && starterCatalogResult.status === "rejected")
      ) {
        throw new Error("Costbook search is unavailable. You can still add a custom line item.");
      }
      return {
        items,
        failedSources: [
          costItemsResult.status === "rejected" ? "cost items" : "",
          assembliesResult.status === "rejected" ? "assemblies" : "",
          starterCatalogResult.status === "rejected" ? "starter catalog" : "",
        ].filter(Boolean),
      };
    },
    enabled: entryMode === "catalog" && debouncedQuery.length > 0,
    staleTime: 5 * 60_000,
  });

  const orderedResults = useMemo(() => {
    const items = (searchData?.items ?? []).filter((item) => catalogKind === "costItems" ? item.kind === "costItem" || item.kind === "referenceCostItem" : item.kind !== "costItem" && item.kind !== "referenceCostItem");
    return [
      ...items.filter((result) => result.kind === "assembly"),
      ...items.filter((result) => result.kind === "starterAssembly"),
      ...items.filter((result) => result.kind === "referenceAssembly"),
      ...items.filter((result) => result.kind === "costItem"),
      ...items.filter((result) => result.kind === "referenceCostItem"),
    ];
  }, [searchData, catalogKind]);

  const activeResultIndex = orderedResults.length === 0 ? 0 : Math.min(activeIndex, orderedResults.length - 1);
  const activeResult = orderedResults[activeResultIndex] ?? null;
  const selectedAssemblyId = selected?.kind === "assembly" ? selected.id : null;
  const selectedCostItemId = selected?.kind === "costItem" ? selected.id : null;
  const { data: costItemPreview, isLoading: costItemPreviewLoading, isFetching: costItemPreviewFetching,
    isError: costItemPreviewFailed, error: costItemPreviewError } = useQuery({
    queryKey: ["cost-item-preview", selectedCostItemId],
    queryFn: () => {
      if (!selectedCostItemId) throw new Error("Select a Costbook item first.");
      return clientFetch<{ totalUnitCost: number; priced?: boolean; priceAsOf?: string | null; priceFreshness?: { state: string; label: string } | null }>(`/costbook/cost-items/${selectedCostItemId}/unit-cost`);
    },
    enabled: Boolean(selectedCostItemId), staleTime: 60_000,
  });

  const {
    data: assemblyPreview,
    isLoading: assemblyPreviewLoading,
    isFetching: assemblyPreviewFetching,
    isError: assemblyPreviewFailed,
    error: assemblyPreviewError,
  } = useQuery({
    queryKey: ["assembly-preview", selectedAssemblyId],
    queryFn: async (): Promise<AssemblyPreviewData> => {
      if (!selectedAssemblyId) throw new Error("Select an installed assembly first.");
      const [cost, components] = await Promise.all([
        clientFetch<{ unitCost: number; componentCount: number; priced?: boolean; unpricedComponentCount?: number; priceAsOf?: string | null; priceFreshness?: { state: string; label: string } | null }>(`/assemblies/${selectedAssemblyId}/unit-cost`),
        clientFetch<{
          items: AssemblyPreviewData["items"];
          total: number;
          nextCursor?: string | null;
        }>(`/assemblies/${selectedAssemblyId}/items?limit=6&sort=sortOrder&order=asc`),
      ]);
      return {
        unitCost: cost.unitCost,
        componentCount: cost.componentCount,
        priced: cost.priced,
        unpricedComponentCount: cost.unpricedComponentCount,
        priceAsOf: cost.priceAsOf,
        priceFreshness: cost.priceFreshness,
        items: components.items,
        total: components.total,
      };
    },
    enabled: Boolean(selectedAssemblyId),
    staleTime: 60_000,
  });

  // Real-time validity for inline feedback - errors show only once a field
  // has a value (never on the untouched "1" default), rather than only
  // surfacing on submit.
  const quantityInvalid = quantity !== "" && (!Number.isFinite(Number(quantity)) || Number(quantity) <= 0);
  const customQuantityInvalid = custom.quantity !== "" && (!Number.isFinite(Number(custom.quantity)) || Number(custom.quantity) <= 0);
  // A labor line may omit the unit cost only when its unit is hourly —
  // the per-hour default cannot price an SF/DAY/EA line, so that case
  // still counts as missing and keeps Add disabled until a cost is
  // entered (the backend rejects the default for non-hourly units).
  const customUnitIsHourly = isHourlyUnitOfMeasure(custom.unitOfMeasure);
  const customUnitCostMissing = !custom.unitCost.trim() && (custom.costType !== "labor" || !customUnitIsHourly);
  const customUnitCostInvalid = custom.unitCost !== "" && (!Number.isFinite(Number(custom.unitCost)) || Number(custom.unitCost) < 0);
  // Walkthrough P2 (Dec 9, 2026): a labor line may omit the unit cost, so
  // the cost gate no longer keeps Add disabled on a fresh (empty) form —
  // the description is now what holds it disabled until the line is
  // submittable. The submit guard in addCustomLineItem requires a
  // description too, so this keeps the button state matching it.
  const customDescriptionMissing = !custom.description.trim();

  useEffect(() => {
    if (entryMode === "catalog") searchInputRef.current?.focus();
    if (entryMode === "custom") customInputRef.current?.focus();
  }, [entryMode, catalogKind]);

  useEffect(() => {
    if (!active) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const isSearchShortcut = (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k";
      if (isSearchShortcut) {
        event.preventDefault();
        setEntryMode("catalog");
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [active]);

  const commitLineItem = (item?: PickerResult | null) => {
    if (catalogLineAddInFlightRef.current) return;
    const target = item ?? selected;
    if (!target) {
      setError("Pick a result from the list first.");
      return;
    }
    if (target.kind === "starterAssembly") {
      setError("Setup required. Map this starter recipe to your active Costbook items before it can be priced or added.");
      return;
    }
    if (target.kind === "referenceCostItem" || target.kind === "referenceAssembly") {
      setError("Reference data. Import this item into your Costbook before it can be priced or added.");
      return;
    }
    const qty = Number(quantity);
    if (!Number.isFinite(qty) || qty <= 0) {
      setError("Quantity must be a positive number");
      return;
    }
    if (!canAddReviewedLine) {
      setError("Review the selected item's stored Costbook cost before adding.");
      return;
    }
    const intent = resolveLineIntent(
      catalogLineIntentRef.current,
      lineIntentFingerprint(["catalog", target.kind, target.id, qty, section, costType || null, taxable]),
      () => `builder:${crypto.randomUUID()}`,
    );
    catalogLineIntentRef.current = intent;
    catalogLineAddInFlightRef.current = true;
    addLineItem.mutate({ item: target, quantity: qty, section, costType: costType || undefined, taxable, sourceKey: intent.sourceKey });
  };

  const addLineItem = useMutation({
    mutationFn: ({ item, quantity, section: itemSection, costType: itemCostType, taxable: itemTaxable, sourceKey }: { item: PickerResult; quantity: number; section: string; costType?: LineItem["costType"]; taxable: boolean; sourceKey: string }) => {
      if (item.kind === "starterAssembly") throw new Error("Starter assemblies must be mapped before they can be added.");
      if (item.kind === "referenceCostItem" || item.kind === "referenceAssembly") throw new Error("Reference data must be imported into your Costbook before it can be added.");
      return clientFetch(`/estimates/${estimateId}/line-items`, {
        method: "POST",
        body: JSON.stringify({
          [item.kind === "costItem" ? "costItemId" : "assemblyId"]: item.id,
          quantity,
          section: itemSection,
          ...(itemCostType ? { costType: itemCostType } : {}),
          taxable: itemTaxable,
          sourceKey,
        }),
      });
    },
    // Capture the pre-write total before the add runs: a refresh that
    // lands before onSuccess would otherwise snapshot the new total.
    onMutate: () => ({ previousTotalMinor: currentTotalMinor }),
    onSuccess: (_data, _variables, context) => {
      catalogLineIntentRef.current = null;
      setSelected(null);
      setQuery("");
      setQuantity("1");
      setSection("Demolition");
      setCostType("");
      setTaxable(false);
      setError(null);
      setActiveIndex(0);
      quantityInputRef.current?.blur();
      searchInputRef.current?.focus();
      onAdded("Line item added", context?.previousTotalMinor);
    },
    onError: (err) => setError(err instanceof Error ? err.message : "Failed to add line item"),
    // The intent survives an error so a retry of the same payload
    // reuses its sourceKey and the backend dedupes a save that
    // actually landed; only the in-flight guard releases.
    onSettled: () => { catalogLineAddInFlightRef.current = false; },
  });

  const previewUnitCost = selected?.kind === "costItem"
    ? costItemPreview?.totalUnitCost
    : selected?.kind === "assembly" ? assemblyPreview?.unitCost : undefined;
  const previewPending = selected?.kind === "costItem"
    ? costItemPreviewLoading || costItemPreviewFetching
    : selected?.kind === "assembly" ? assemblyPreviewLoading || assemblyPreviewFetching : true;
  const previewPriced = selected?.kind === "costItem"
    ? costItemPreview?.priced
    : selected?.kind === "assembly" ? assemblyPreview?.priced : undefined;
  const canAddReviewedLine = canAddReviewedEstimateCatalogItem({
    kind: selected?.kind ?? null, quantity, unitCost: previewUnitCost, priced: previewPriced, previewPending, adding: addLineItem.isPending,
  });

  const customAdd = useMutation({
    mutationFn: (payload: { description: string; unitOfMeasure: string; quantity: number; unitCost?: number; section: string; costType: LineItem["costType"]; taxable: boolean; sourceKey: string }) => clientFetch(`/estimates/${estimateId}/line-items`, { method: "POST", body: JSON.stringify(payload) }),
    // Capture the pre-write total before the add runs: a refresh that
    // lands before onSuccess would otherwise snapshot the new total.
    onMutate: () => ({ previousTotalMinor: currentTotalMinor }),
    onSuccess: (_data, _variables, context) => {
      customLineIntentRef.current = null;
      defaultLaborRateAppliedRef.current = null;
      setCustom({ description: "", unitOfMeasure: "EA", unitCost: "", quantity: "1", section: "Reconstruction / Finish", costType: "labor", taxable: false });
      setError(null);
      onAdded("Custom line item added", context?.previousTotalMinor);
    },
    onError: (err) => setError(err instanceof Error ? err.message : "Failed to add custom line item"),
    onSettled: () => { customLineAddInFlightRef.current = false; },
  });

  const openCatalog = (kind: typeof catalogKind) => {
    if (kind === catalogKind && entryMode === "catalog") {
      setEntryMode(null);
      return;
    }
    if (kind !== catalogKind) {
      setSelected(null);
      setQuery("");
      setDebouncedQuery("");
      setActiveIndex(0);
    }
    setCatalogKind(kind);
    setEntryMode("catalog");
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2" aria-label="Add estimate items">
        <Button type="button" variant="outline" className="min-h-11" aria-expanded={entryMode === "catalog" && catalogKind === "assemblies"} aria-controls={catalogPanelId} onClick={() => openCatalog("assemblies")}>Add assembly</Button>
        <Button type="button" variant="outline" className="min-h-11" aria-expanded={entryMode === "catalog" && catalogKind === "costItems"} aria-controls={catalogPanelId} onClick={() => openCatalog("costItems")}>Costbook</Button>
        <Button type="button" variant="outline" className="min-h-11" aria-expanded={entryMode === "custom"} aria-controls={customPanelId} onClick={() => setEntryMode(entryMode === "custom" ? null : "custom")}>Custom item</Button>
      </div>

      <div id={catalogPanelId} hidden={entryMode !== "catalog"} className="space-y-3 rounded-lg border border-border/70 bg-muted/10 p-3 sm:p-4">
        <Label htmlFor="item-search" className="text-sm font-medium">{catalogKind === "assemblies" ? "Search assemblies" : "Search Costbook items"}</Label>
        <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_120px_180px_auto] md:items-end">
          <div className="space-y-2">
            <Input
              ref={searchInputRef}
              id="item-search"
              className="h-11 lg:h-8"
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={!selected && orderedResults.length > 0}
              aria-controls={!selected ? "item-search-results" : undefined}
              aria-activedescendant={!selected && activeResult ? `item-search-option-${activeResult.kind}-${activeResult.id}` : undefined}
              placeholder="Search assemblies or cost items…"
              value={selected ? selected.name : query}
              onChange={(e) => {
                setSelected(null);
                setQuery(e.target.value);
                setError(null);
                setActiveIndex(0);
              }}
              onKeyDown={(event) => {
                if (event.key === "ArrowDown") {
                  event.preventDefault();
                  if (orderedResults.length === 0) return;
                  const nextIndex = Math.min(activeResultIndex + 1, orderedResults.length - 1);
                  setActiveIndex(nextIndex);
                  return;
                }
                if (event.key === "ArrowUp") {
                  event.preventDefault();
                  if (orderedResults.length === 0) return;
                  const nextIndex = Math.max(activeResultIndex - 1, 0);
                  setActiveIndex(nextIndex);
                  return;
                }
                if (event.key === "Enter") {
                  event.preventDefault();
                  if (selected) {
                    quantityInputRef.current?.focus();
                    return;
                  }
                  if (!activeResult) {
                    setError("Pick a result from the list first.");
                    return;
                  }
                  setSelected(activeResult);
                  setQuery(activeResult.name);
                  setError(null);
                  if (activeResult.kind !== "starterAssembly") quantityInputRef.current?.focus();
                  return;
                }
                if (event.key === "Escape") {
                  event.preventDefault();
                  setSelected(null);
                  setQuery("");
                  setError(null);
                  setActiveIndex(0);
                }
              }}
            />
            <p className="text-xs text-muted-foreground">Tip: press ⌘/Ctrl+K anywhere on the page to jump back here.</p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="costbook-section">Section</Label>
            <Input className="h-11 lg:h-8" id="costbook-section" value={section} onChange={(e) => setSection(e.target.value)} />
          </div>

          <div className="space-y-2">
            <Label htmlFor="quantity" className="text-sm font-medium">
              Quantity{selected ? ` (${selected.unitOfMeasure})` : ""}
            </Label>
            <Input
              ref={quantityInputRef}
              id="quantity"
              className="h-11 lg:h-8"
              type="number"
              min="0"
              step="any"
              value={quantity}
              aria-invalid={quantityInvalid}
              aria-describedby={quantityInvalid ? "quantity-error" : undefined}
              onChange={(e) => setQuantity(e.target.value)}

            />
            {quantityInvalid ? (
              <p id="quantity-error" className="text-xs text-destructive">
                Quantity must be a positive number.
              </p>
            ) : null}
          </div>

          <Button
            type="button"
            className="min-h-11"
            onClick={() => commitLineItem()}
            disabled={!canAddReviewedLine}
          >
            {addLineItem.isPending ? "Adding…" : selected?.kind === "starterAssembly" ? "Setup required" : selected?.kind === "referenceCostItem" || selected?.kind === "referenceAssembly" ? "Reference data" : "Add to estimate"}
          </Button>
        </div>

        <div className="grid gap-3 rounded-lg border border-border/70 bg-background/70 p-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_auto] lg:items-end">
          <div>
            <Label htmlFor="costbook-cost-type">Costbook cost type</Label>
            <select id="costbook-cost-type" className="flex h-11 w-full rounded-md border border-input bg-background px-3 text-sm" value={costType} onChange={(e) => setCostType(e.target.value as LineItem["costType"] | "")}>
              <option value="">Auto-detect</option>
              {costTypes.map((type) => <option key={type} value={type}>{type}</option>)}
            </select>
          </div>
          <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm"><input type="checkbox" checked={taxable} onChange={(e) => setTaxable(e.target.checked)} /> Costbook item is taxable</label>
          <p className="text-xs text-muted-foreground">These settings apply to the selected Costbook item.</p>
        </div>

        {!selected && orderedResults.length > 0 && (
          <div className="space-y-4">
            <div className="text-xs uppercase tracking-[0.2em] text-muted-foreground">Search results</div>
            <div id="item-search-results" role="listbox" aria-label="Costbook search results" className="max-h-72 space-y-4 overflow-auto pr-1">
              <ResultGroup
                title="Assemblies"
                description="Reusable packages and templates"
                results={orderedResults.filter((result) => result.kind === "assembly")}
                baseIndex={0}
                activeIndex={activeResultIndex}
                onSelect={(result, index) => {
                  setSelected(result);
                  setActiveIndex(index);
                  setQuery(result.name);
                  setError(null);
                  quantityInputRef.current?.focus();
                }}
              />
              <ResultGroup
                title="Starter assemblies"
                description="TradeOS starter recipes · setup required before estimating"
                results={orderedResults.filter((result) => result.kind === "starterAssembly")}
                baseIndex={orderedResults.filter((result) => result.kind === "assembly").length}
                activeIndex={activeResultIndex}
                onSelect={(result, index) => {
                  setSelected(result);
                  setActiveIndex(index);
                  setQuery(result.name);
                  setError(null);
                }}
              />
              <ResultGroup
                title="Reference assemblies"
                description="Shared reference data · import into your Costbook before use"
                results={orderedResults.filter((result) => result.kind === "referenceAssembly")}
                baseIndex={
                  orderedResults.filter((result) => result.kind === "assembly").length +
                  orderedResults.filter((result) => result.kind === "starterAssembly").length
                }
                activeIndex={activeResultIndex}
                onSelect={(result, index) => {
                  setSelected(result);
                  setActiveIndex(index);
                  setQuery(result.name);
                  setError(null);
                }}
              />
              <ResultGroup
                title="Cost items"
                description="Individual labor or material items"
                results={orderedResults.filter((result) => result.kind === "costItem")}
                baseIndex={
                  orderedResults.filter((result) => result.kind === "assembly").length +
                  orderedResults.filter((result) => result.kind === "starterAssembly").length +
                  orderedResults.filter((result) => result.kind === "referenceAssembly").length
                }
                activeIndex={activeResultIndex}
                onSelect={(result, index) => {
                  setSelected(result);
                  setActiveIndex(index);
                  setQuery(result.name);
                  setError(null);
                  quantityInputRef.current?.focus();
                }}
              />
              <ResultGroup
                title="Reference cost items"
                description="Shared reference data · import into your Costbook before use"
                results={orderedResults.filter((result) => result.kind === "referenceCostItem")}
                baseIndex={
                  orderedResults.filter((result) => result.kind === "assembly").length +
                  orderedResults.filter((result) => result.kind === "starterAssembly").length +
                  orderedResults.filter((result) => result.kind === "referenceAssembly").length +
                  orderedResults.filter((result) => result.kind === "costItem").length
                }
                activeIndex={activeResultIndex}
                onSelect={(result, index) => {
                  setSelected(result);
                  setActiveIndex(index);
                  setQuery(result.name);
                  setError(null);
                }}
              />
            </div>
          </div>
        )}

        {!selected && searchPending ? <p role="status" className="text-sm text-muted-foreground">Searching {catalogKind === "assemblies" ? "assemblies" : "Costbook"}…</p> : null}

        {!selected && debouncedQuery && !searchPending && orderedResults.length === 0 && !addLineItem.isPending && (
          <div className="rounded-lg border border-dashed border-border/70 px-4 py-6 text-sm text-muted-foreground">
            <p>{searchFailed ? searchError instanceof Error ? searchError.message : "Costbook search is unavailable." : "No matches yet. Try a broader assembly name or a cost item code."}</p>
            <p className="mt-2">Choose Custom item to add a line, or <Link href="/costbook/cost-items" className="font-medium text-foreground underline">add a Costbook item</Link> for reuse.</p>
          </div>
        )}

        {!selected && searchData?.failedSources?.length ? (
          <p className="rounded-lg border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-warning" role="alert">
            Search unavailable for {searchData.failedSources.join(" and ")}. Add a custom line item or try again.
          </p>
        ) : null}

        {selected && (
          <div className="space-y-3 rounded-lg border border-border/70 bg-background px-3 py-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={selected.kind === "assembly" ? "default" : selected.kind === "starterAssembly" || selected.kind === "referenceCostItem" || selected.kind === "referenceAssembly" ? "outline" : "secondary"}>
                {selected.kind === "assembly" ? "Installed assembly" : selected.kind === "starterAssembly" ? "Starter assembly" : selected.kind === "referenceCostItem" || selected.kind === "referenceAssembly" ? "Reference data" : "Cost item"}
              </Badge>
              <span className="font-medium">{selected.name}</span>
              <span className="text-muted-foreground">
                {selected.code} · {selected.unitOfMeasure}
              </span>
              <Button
                variant="ghost"
                size="sm"
                className="min-h-11"
                onClick={() => {
                  setSelected(null);
                  setQuery("");
                  setError(null);
                  searchInputRef.current?.focus();
                }}
              >
                Clear
              </Button>
            </div>


            {selected.kind === "costItem" ? (
              <div className="space-y-2 rounded-lg border border-primary/20 bg-primary/5 p-3" aria-live="polite">
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Costbook cost preview</p>
                {costItemPreviewLoading || costItemPreviewFetching ? (
                  <p className="text-sm text-muted-foreground">Resolving stored unit cost…</p>
                ) : costItemPreviewFailed ? (
                  <p className="text-sm text-warning" role="alert">
                    Cost preview unavailable. {costItemPreviewError instanceof Error ? costItemPreviewError.message : "Try again or choose a custom item."}
                  </p>
                ) : costItemPreview && costItemPreview.priced === false ? (
                  <p className="text-sm text-warning" role="alert">
                    Unpriced — this Costbook item has no priced labor, material, or equipment component, so it cannot be added at $0. Add a priced component in the Costbook, or use a custom line with an explicit unit cost.
                  </p>
                ) : costItemPreview && Number.isFinite(costItemPreview.totalUnitCost) && costItemPreview.totalUnitCost >= 0 ? (
                  <div className="text-sm">
                    <strong className="font-medium">{formatCurrency(costItemPreview.totalUnitCost)}</strong> / {selected.unitOfMeasure} stored cost
                    {costItemPreview.priceFreshness && costItemPreview.priceFreshness.state !== "current" ? (
                      <p className="mt-1 text-warning" role="alert">
                        {costItemPreview.priceFreshness.label}
                        {costItemPreview.priceAsOf ? ` · price as of ${costItemPreview.priceAsOf}` : ""}
                      </p>
                    ) : costItemPreview.priceAsOf ? (
                      <p className="mt-1 text-muted-foreground">Price as of {costItemPreview.priceAsOf}</p>
                    ) : null}
                    <p className="mt-1 text-muted-foreground">
                      {formatCurrency(costItemPreview.totalUnitCost * (Number(quantity) > 0 ? Number(quantity) : 0))} estimated direct job cost for {quantity || "0"} {selected.unitOfMeasure}.
                    </p>
                  </div>
                ) : <p className="text-sm text-warning">Cost preview is unavailable.</p>}
                <p className="text-xs text-muted-foreground">This is a stored Costbook cost, not a live supplier quote. Estimate Engine saves its own cost snapshot when you explicitly Add.</p>
              </div>
            ) : null}
            {selected.kind === "assembly" ? (
              <div className="grid gap-3 rounded-lg border border-primary/20 bg-primary/5 p-3 sm:grid-cols-[minmax(0,1fr)_auto]">
                <div className="space-y-2">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Assembly preview</p>
                    <p className="mt-1 text-sm text-muted-foreground">
                      Costbook recipe. Estimate Engine captures the pricing snapshot (with price date and freshness label) and assembly source when you explicitly add it.
                    </p>
                  </div>
                  {assemblyPreviewLoading ? <p className="text-sm text-muted-foreground">Resolving current assembly cost…</p> : null}
                  {assemblyPreviewFailed ? (
                    <p className="text-sm text-warning" role="alert">
                      Current cost preview is unavailable. {assemblyPreviewError instanceof Error ? assemblyPreviewError.message : "Try again before relying on this price."}
                    </p>
                  ) : null}
                  {assemblyPreview ? (
                    <div className="space-y-2">
                      <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                        <span><strong className="font-medium">{formatCurrency(assemblyPreview.unitCost)}</strong> / {selected.unitOfMeasure} stored cost</span>
                        <span className="text-muted-foreground">{assemblyPreview.componentCount} resolved component{assemblyPreview.componentCount === 1 ? "" : "s"}</span>
                      </div>
                      {assemblyPreview.priced === false ? (
                        <p className="text-sm text-warning" role="alert">
                          Unpriced — {assemblyPreview.componentCount === 0 ? "this assembly has no components" : `${assemblyPreview.unpricedComponentCount ?? 0} component(s) have no priced labor, material, or equipment`}, so it cannot be added at an incomplete price. Price the components in the Costbook, or use a custom line.
                        </p>
                      ) : assemblyPreview.priceFreshness && assemblyPreview.priceFreshness.state !== "current" ? (
                        <p className="text-sm text-warning" role="alert">
                          {assemblyPreview.priceFreshness.label}
                          {assemblyPreview.priceAsOf ? ` · oldest price as of ${assemblyPreview.priceAsOf}` : ""}
                        </p>
                      ) : assemblyPreview.priceAsOf ? (
                        <p className="text-sm text-muted-foreground">Oldest price as of {assemblyPreview.priceAsOf}</p>
                      ) : null}
                      <div className="text-sm">
                        Estimated job cost for {Number(quantity) > 0 ? Number(quantity) : 0} {selected.unitOfMeasure}:{" "}
                        <strong className="font-medium">
                          {formatCurrency(assemblyPreview.unitCost * (Number(quantity) > 0 ? Number(quantity) : 0))}
                        </strong>
                      </div>
                      {assemblyPreview.items.length > 0 ? (
                        <div className="grid gap-1 text-xs text-muted-foreground">
                          {assemblyPreview.items.map((item) => (
                            <div key={item.id} className="flex items-start justify-between gap-3">
                              <span>{item.componentName} · {item.componentCode}</span>
                              <span className="shrink-0 font-mono">{item.quantityPerUnit} {item.componentUnitOfMeasure}</span>
                            </div>
                          ))}
                          {assemblyPreview.total > assemblyPreview.items.length ? (
                            <div>{assemblyPreview.total - assemblyPreview.items.length} more component{assemblyPreview.total - assemblyPreview.items.length === 1 ? "" : "s"} in the recipe</div>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                  <p className="text-xs text-muted-foreground">
                    Source: organization Costbook assembly with stored resolved component costs, not a live supplier quote. Estimate Engine captures a new snapshot on Add.
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Quantity</p>
                  <p className="mt-1 font-mono text-lg font-semibold tabular-nums">{quantity || "0"} {selected.unitOfMeasure}</p>
                </div>
              </div>
            ) : null}

            {(selected.kind === "referenceCostItem" || selected.kind === "referenceAssembly") ? (
              <div className="space-y-1 rounded-lg border border-primary/20 bg-primary/5 p-3" aria-live="polite">
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Reference data</p>
                {selected.kind === "referenceCostItem" && selected.referenceUnitCost != null ? (
                  <p className="text-sm"><strong className="font-medium">{formatCurrency(selected.referenceUnitCost)}</strong> / {selected.unitOfMeasure} reference cost · unverified pricing</p>
                ) : (
                  <p className="text-sm text-muted-foreground">No reference price in the Knowledge Engine dataset for this row.</p>
                )}
                <p className="text-xs text-muted-foreground">Shared reference data, not your Costbook. Import it into your Costbook before it can be priced or added to this estimate.</p>
              </div>
            ) : null}

            {selected.kind === "starterAssembly" && selected.starterTemplate ? (
              <StarterAssemblySetup
                key={selected.id}
                template={selected.starterTemplate}
                quantity={quantity}
                onInstalled={(assembly) => {
                  setSelected({ ...assembly, kind: "assembly" });
                  setQuery(assembly.name);
                  setError(null);
                  void queryClient.invalidateQueries({ queryKey: ["item-search"] });
                }}
                onKeepDraft={() => {
                  setSelected(null);
                  setQuery("");
                  setError(null);
                  searchInputRef.current?.focus();
                }}
              />
            ) : null}
          </div>
        )}
      </div>

      <div id={customPanelId} hidden={entryMode !== "custom"}>
        <div className="grid gap-3 rounded-lg border border-border/70 bg-background/70 p-3 sm:grid-cols-2 lg:grid-cols-5 lg:items-start">
          <div className="space-y-1.5 sm:col-span-2 lg:col-span-2">
            <Label className="leading-5" htmlFor="custom-description">Custom line item</Label>
            <Input className="h-11 lg:h-8" ref={customInputRef} id="custom-description" placeholder="e.g. debris handling" value={custom.description} onChange={(e) => setCustom({ ...custom, description: e.target.value })} />
          </div>
          <div className="space-y-1.5">
            <Label className="leading-5" htmlFor="custom-quantity">Qty</Label>
            <Input
              className="h-11 lg:h-8"
              id="custom-quantity"
              type="number"
              min="0"
              step="any"
              value={custom.quantity}
              aria-invalid={customQuantityInvalid}
              aria-describedby={customQuantityInvalid ? "custom-quantity-error" : undefined}
              onChange={(e) => setCustom({ ...custom, quantity: e.target.value })}
            />
            {customQuantityInvalid ? (
              <p id="custom-quantity-error" className="mt-1 text-xs text-destructive">
                Must be positive.
              </p>
            ) : null}
          </div>
          <div className="space-y-1.5">
            <Label className="leading-5" htmlFor="custom-unit-cost">Unit cost</Label>
            <Input
              className="h-11 lg:h-8"
              id="custom-unit-cost"
              type="number"
              min="0"
              step="0.01"
              value={custom.unitCost}
              aria-invalid={customUnitCostInvalid}
              required
              aria-describedby={customUnitCostInvalid ? "custom-unit-cost-error" : "custom-unit-cost-help"}
              onChange={(e) => setCustom({ ...custom, unitCost: e.target.value })}
            />
            <p id="custom-unit-cost-help" className="mt-1 text-xs text-muted-foreground">
              {custom.costType === "labor" && customUnitIsHourly && defaultLaborRate && custom.unitCost === defaultLaborRate
                ? "Prefilled with your default labor rate from Settings > Pricing. Edit as needed."
                : custom.costType === "labor" && customUnitIsHourly && !custom.unitCost.trim() && defaultLaborRate
                  ? `Leave blank to use your default labor rate ($${defaultLaborRate}/hr) from Settings > Pricing.`
                  : custom.costType === "labor" && customUnitIsHourly && !custom.unitCost.trim()
                    ? "Enter a unit cost, or set a default labor rate in Settings > Pricing."
                    : "Enter a unit cost. Use 0 only when this item intentionally has no cost."}
            </p>
            {customUnitCostInvalid ? (
              <p id="custom-unit-cost-error" className="mt-1 text-xs text-destructive">
                Can&apos;t be negative.
              </p>
            ) : null}
          </div>
          <Button className="h-11 lg:mt-[26px]" type="button" variant="secondary" onClick={() => addCustomLineItem()} disabled={customAdd.isPending || customDescriptionMissing || customUnitCostMissing || customQuantityInvalid || customUnitCostInvalid}>
            {customAdd.isPending ? "Adding…" : "Add custom"}
          </Button>
          <div className="space-y-1.5">
            <Label className="leading-5" htmlFor="custom-unit">Unit</Label>
            <Input className="h-11 lg:h-8" id="custom-unit" list="custom-unit-suggestions" value={custom.unitOfMeasure} onChange={(e) => setCustom({ ...custom, unitOfMeasure: e.target.value })} />
            <datalist id="custom-unit-suggestions">
              {CUSTOM_UNIT_SUGGESTIONS.map((unit) => <option key={unit} value={unit} />)}
            </datalist>
          </div>
          <div className="space-y-1.5">
            <Label className="leading-5" htmlFor="custom-section">Section</Label>
            <Input className="h-11 lg:h-8" id="custom-section" value={custom.section} onChange={(e) => setCustom({ ...custom, section: e.target.value })} />
          </div>
          <div className="space-y-1.5">
            <Label className="leading-5" htmlFor="custom-cost-type">Cost type</Label>
            <select id="custom-cost-type" className="flex h-11 w-full rounded-md border border-input bg-background px-3 text-sm" value={custom.costType} onChange={(e) => setCustom({ ...custom, costType: e.target.value as LineItem["costType"] })}>
              {costTypes.map((type) => <option key={type} value={type}>{type}</option>)}
            </select>
          </div>
          <label className="flex min-h-11 items-center gap-2 text-sm lg:mt-[26px]"><input type="checkbox" checked={custom.taxable} onChange={(e) => setCustom({ ...custom, taxable: e.target.checked })} /> Taxable</label>
          <p className="text-xs text-muted-foreground sm:col-span-2 lg:col-span-5" role="status">
            {Number(custom.quantity) > 0 && custom.unitCost.trim() && Number.isFinite(Number(custom.unitCost)) && Number(custom.unitCost) >= 0
              ? `Line total preview: ${formatCurrency(Number(custom.quantity) * Number(custom.unitCost))} (${custom.quantity} × ${formatCurrency(Number(custom.unitCost))}). `
              : "Enter quantity and unit cost to preview the line total. A missing price is not zero. "}
            Adding saves this price on the estimate line; later Costbook changes won&apos;t silently change it.
          </p>
        </div>
      </div>

      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </div>
  );

  function addCustomLineItem() {
    if (customLineAddInFlightRef.current) return;
    const qty = Number(custom.quantity);
    // Walkthrough P2 (Dec 9, 2026): a custom labor line may omit the unit
    // cost — the backend resolves the org's default labor rate from
    // Settings > Pricing. Omit the field entirely so the backend default
    // path (not a 0) applies; non-labor lines still require a rate, as do
    // labor lines whose unit is not hourly (the per-hour default cannot
    // price them).
    const unitCost = custom.unitCost.trim() ? Number(custom.unitCost) : undefined;
    if (!custom.description.trim() || !custom.unitOfMeasure.trim() || (unitCost === undefined && (custom.costType !== "labor" || !isHourlyUnitOfMeasure(custom.unitOfMeasure))) || !Number.isFinite(qty) || qty <= 0 || (unitCost !== undefined && (!Number.isFinite(unitCost) || unitCost < 0))) {
      setError("Custom lines need a description, unit, positive quantity, and non-negative unit cost.");
      return;
    }
    const payload = { description: custom.description.trim(), unitOfMeasure: custom.unitOfMeasure.trim(), quantity: qty, ...(unitCost !== undefined ? { unitCost } : {}), section: custom.section.trim() || "General", costType: custom.costType, taxable: custom.taxable };
    const intent = resolveLineIntent(
      customLineIntentRef.current,
      lineIntentFingerprint(["custom", payload.description, payload.unitOfMeasure, payload.quantity, payload.unitCost ?? null, payload.section, payload.costType, payload.taxable]),
      () => `builder:${crypto.randomUUID()}`,
    );
    customLineIntentRef.current = intent;
    customLineAddInFlightRef.current = true;
    customAdd.mutate({ ...payload, sourceKey: intent.sourceKey });
  }

}

function StarterAssemblySetup({
  template,
  quantity,
  onInstalled,
  onKeepDraft,
}: {
  template: StarterCatalogTemplate;
  quantity: string;
  onInstalled: (assembly: { id: string; name: string; code: string; unitOfMeasure: string; description?: string | null }) => void;
  onKeepDraft: () => void;
}) {
  const [mappings, setMappings] = useState<Record<string, CostItemCatalogRecord>>({});
  const [error, setError] = useState<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    headingRef.current?.focus();
  }, []);
  const mappedIds = template.components.map((component) => mappings[component.key]?.id ?? "");
  const mappingComplete = mappedIds.every(Boolean);
  const duplicateMapping = mappingComplete && new Set(mappedIds).size !== mappedIds.length;
  const evidenceBlocked = Boolean(template.blockingReasons?.length);
  const incompatibleComponent = template.components.find((component) => {
    const item = mappings[component.key];
    return item && !assessCostItemMapping(component, item).compatible;
  });

  const preview = useQuery({
    queryKey: ["starter-assembly-cost-preview", template.id, ...mappedIds],
    queryFn: async () => {
      const resolved = await Promise.all(template.components.map(async (component) => {
        const item = mappings[component.key];
        if (!item) throw new Error(`Map ${component.label} before previewing cost.`);
        const result = await clientFetch<{ totalUnitCost: number }>(`/costbook/cost-items/${item.id}/unit-cost`);
        return { component, item, unitCost: result.totalUnitCost };
      }));
      const unitCost = resolved.reduce((total, row) => total + row.unitCost * row.component.quantityPerUnit, 0);
      return { unitCost, resolved };
    },
    enabled: !evidenceBlocked && mappingComplete && !duplicateMapping && !incompatibleComponent,
    staleTime: 60_000,
  });

  const install = useMutation({
    mutationFn: async () => {
      if (evidenceBlocked) throw new Error(`Research evidence must be repaired: ${template.blockingReasons?.join("; ")}`);
      if (!mappingComplete) throw new Error("Map every recipe slot before installing the assembly.");
      if (duplicateMapping) throw new Error("Use a different Costbook item for each recipe slot.");
      if (incompatibleComponent) throw new Error(`${incompatibleComponent.label} is mapped to an incompatible Costbook item.`);
      if (!previewReady) throw new Error("Review the mapped Costbook cost before installing.");
      return clientFetch<{ id: string; name: string; code: string; unitOfMeasure: string; description?: string | null }>(
        "/assemblies/starter-catalog/install",
        {
          method: "POST",
          body: JSON.stringify({
            templateId: template.id,
            expectedRecipeVersion: template.version,
            componentMappings: template.components.map((component) => ({
              componentKey: component.key,
              costItemId: mappings[component.key].id,
            })),
          }),
        }
      );
    },
    onSuccess: (assembly) => {
      setError(null);
      onInstalled(assembly);
    },
    onError: (err) => setError(err instanceof Error ? err.message : "Starter assembly could not be installed."),
  });

  const previewReady = !preview.isLoading && !preview.isFetching && !preview.isError &&
    preview.data !== undefined && Number.isFinite(preview.data.unitCost) && preview.data.unitCost >= 0;
  const outputQuantity = Number(quantity) > 0 ? Number(quantity) : 0;

  return (
    <section aria-label="Resolve required assembly mapping" className="space-y-4 rounded-lg border border-warning/40 bg-warning/10 p-3">
      <div>
        <h3 ref={headingRef} tabIndex={-1} className="font-medium text-foreground">Resolve required assembly mapping</h3>
        <p className="font-medium text-foreground">{evidenceBlocked ? "Research evidence pending — installation blocked." : "Setup required before this assembly can be priced or added."}</p>
        {evidenceBlocked ? <p role="alert" className="mt-1 text-sm text-warning">{template.blockingReasons?.join("; ")}</p> : null}
        <p className="mt-1 text-sm text-muted-foreground">
          Map each starter recipe slot to an active, compatible Costbook item. TradeOS will not invent those mappings or a price.
        </p>
      </div>

      <div className="grid gap-3">
        {template.components.map((component) => {
          const usedIds = new Set(Object.entries(mappings).filter(([key]) => key !== component.key).map(([, item]) => item.id));
          return (
            <StarterComponentMappingPicker
              key={component.key}
              component={component}
              value={mappings[component.key]}
              unavailableIds={usedIds}
              disabled={install.isPending}
              onSelect={(item) => {
                setMappings((current) => {
                  const next = { ...current };
                  if (item) next[component.key] = item;
                  else delete next[component.key];
                  return next;
                });
                setError(null);
              }}
            />
          );
        })}
      </div>

      <MappingResolveChecklist
        mappedCount={mappedIds.filter(Boolean).length}
        totalCount={template.components.length}
        incompatibleLabel={incompatibleComponent?.label ?? null}
        incompatibleReasons={incompatibleComponent && mappings[incompatibleComponent.key] ? assessCostItemMapping(incompatibleComponent, mappings[incompatibleComponent.key]).reasons : []}
        allMappedItemsActive={Object.values(mappings).every((item) => item.isActive)}
        duplicateMapping={duplicateMapping}
        pricingReady={previewReady}
      />

      <div className="grid gap-3 rounded-lg border border-border/70 bg-background/75 p-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Pre-install cost preview</p>
          {!mappingComplete ? (
            <p className="mt-1 text-sm text-muted-foreground">
              Map {template.components.length - mappedIds.filter(Boolean).length} more component{template.components.length - mappedIds.filter(Boolean).length === 1 ? "" : "s"} to resolve stored Costbook cost.
            </p>
          ) : duplicateMapping ? (
            <p className="mt-1 text-sm text-warning">Each recipe slot must use a different Costbook item.</p>
          ) : incompatibleComponent ? (
            <p className="mt-1 text-sm text-warning">{incompatibleComponent.label} needs a compatible unit and cost type.</p>
          ) : preview.isLoading ? (
            <p className="mt-1 text-sm text-muted-foreground">Resolving mapped Costbook costs…</p>
          ) : preview.isError ? (
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <p className="text-sm text-warning" role="alert">
                Cost preview unavailable. {preview.error instanceof Error ? preview.error.message : "Try again."}
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="min-h-11 sm:min-h-7"
                aria-label={preview.isFetching ? "Retrying Costbook cost preview" : "Retry Costbook cost preview"}
                disabled={preview.isFetching || install.isPending}
                onClick={() => void preview.refetch()}
              >
                {preview.isFetching ? "Retrying…" : "Retry preview"}
              </Button>
            </div>
          ) : preview.data ? (
            <div className="mt-2 grid gap-1 text-sm">
              <span><strong className="font-medium">{formatCurrency(preview.data.unitCost)}</strong> / {template.unitOfMeasure}</span>
              <span className="text-muted-foreground">
                {outputQuantity} {template.unitOfMeasure} job cost · {formatCurrency(preview.data.unitCost * outputQuantity)}
              </span>
            </div>
          ) : null}
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          className="min-h-11"
          onClick={() => install.mutate()}
          disabled={install.isPending || evidenceBlocked || !mappingComplete || duplicateMapping || Boolean(incompatibleComponent) || !previewReady}
        >
          {install.isPending ? "Resolving…" : "Resolve Cost item mappings"}
        </Button>
        <Button
          type="button"
          variant="outline"
          className="min-h-11"
          onClick={onKeepDraft}
          disabled={install.isPending}
        >
          Keep draft unchanged
        </Button>
      </div>

      <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {preview.isFetching ? "Refreshing Costbook cost preview…" : ""}
      </p>
      <div className="text-xs text-muted-foreground">
        <p>Measured by {template.measurementBasis.toLowerCase()}. {template.wasteGuidance}</p>
        <p className="mt-1">
          Provenance: {template.review.source}{template.review.status === "reviewed" && template.review.reviewedOn ? `, reviewed ${template.review.reviewedOn}` : " · research recipe requiring estimator review"}. {template.review.regionalBasis}
        </p>
        <p className="mt-1">Installation creates the tenant assembly only. Review its resolved cost, then use the separate Add action to write the estimate line.</p>
      </div>
      {error ? <p className="text-sm text-destructive" role="alert">{error}</p> : null}
    </section>
  );
}

function StarterComponentMappingPicker({
  component,
  value,
  unavailableIds,
  disabled,
  onSelect,
}: {
  component: StarterCatalogComponent;
  value?: CostItemCatalogRecord;
  unavailableIds: Set<string>;
  disabled: boolean;
  onSelect: (item: CostItemCatalogRecord | null) => void;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const resultsId = useId();
  const [activeId, setActiveId] = useState<string | null>(null);

  useEffect(() => {
    const timeout = window.setTimeout(() => setDebouncedQuery(query.trim()), 200);
    return () => window.clearTimeout(timeout);
  }, [query]);

  const search = useQuery({
    queryKey: ["starter-cost-item-search", component.key, debouncedQuery],
    queryFn: () => clientFetch<CostItemCatalogRecord[]>(`/costbook/cost-items/search?q=${encodeURIComponent(debouncedQuery)}`),
    enabled: open,
    staleTime: 60_000,
  });

  const displayValue = editing ? query : value ? `${value.code} · ${value.name}` : "";
  const assessment = value ? assessCostItemMapping(component, value) : null;
  const results = search.isError || search.isFetching || query.trim() !== debouncedQuery ? [] : search.data ?? [];
  const selectableResults = results.filter((item) => item.source !== "knowledge-reference" && !unavailableIds.has(item.id) && assessCostItemMapping(component, item).compatible);
  const activeItem = selectableResults.find((item) => item.id === activeId);
  const optionId = (id: string) => `${resultsId}-option-${id}`;

  const selectItem = (item: CostItemCatalogRecord) => {
    onSelect(item);
    setEditing(false);
    setQuery("");
    setOpen(false);
    setActiveId(null);
  };

  useEffect(() => {
    if (open && activeId) document.getElementById(`${resultsId}-option-${activeId}`)?.scrollIntoView({ block: "nearest" });
  }, [activeId, open, resultsId]);

  return (
    <div className="grid gap-2 rounded-lg border border-border/70 bg-background/75 p-3 sm:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] sm:items-start">
      <div>
        <p className="text-sm font-medium text-foreground">{component.label} · {component.quantityPerUnit}</p>
        <p className="mt-1 text-xs text-muted-foreground">{component.help}</p>
        <p className="mt-1 text-[11px] text-muted-foreground">
          Compatible: {component.compatibleUnits.join(", ")} · {component.allowedCostItemKinds.join(", ")}
        </p>
      </div>
      <div className="relative">
        <Input
          role="combobox"
          aria-label={`Map ${component.label}`}
          aria-expanded={open && !disabled}
          aria-controls={open && !disabled ? resultsId : undefined}
          aria-autocomplete="list"
          aria-activedescendant={open && !disabled && activeItem ? optionId(activeItem.id) : undefined}
          autoComplete="off"
          placeholder="Search active Costbook items…"
          value={displayValue}
          disabled={disabled}
          onFocus={() => { setOpen(true); setActiveId(null); }}
          onBlur={() => { setOpen(false); setActiveId(null); }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Escape") {
              event.preventDefault();
              setOpen(false);
              setActiveId(null);
            } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              setOpen(true);
              const index = open ? selectableResults.findIndex((item) => item.id === activeId) : -1;
              const next = index < 0
                ? event.key === "ArrowDown" ? 0 : selectableResults.length - 1
                : Math.max(0, Math.min(selectableResults.length - 1, index + (event.key === "ArrowDown" ? 1 : -1)));
              setActiveId(selectableResults[next]?.id ?? null);
            } else if (event.key === "Enter" && open) {
              event.preventDefault();
              if (activeItem) selectItem(activeItem);
            }
          }}
          onChange={(event) => {
            setActiveId(null);
            setEditing(true);
            setQuery(event.target.value);
            if (value) onSelect(null);
            setOpen(true);
          }}
        />
        {open && !disabled ? (
          <div id={resultsId} role="listbox" aria-label={`Costbook items for ${component.label}`} className="absolute z-30 mt-1 max-h-64 w-full min-w-[280px] overflow-y-auto rounded-md border border-border bg-popover p-1 shadow-lg">
            {search.isLoading || search.isFetching || query.trim() !== debouncedQuery ? (
              <p className="px-3 py-2 text-xs text-muted-foreground" role="status">Searching Costbook…</p>
            ) : search.isError ? (
              <p className="px-3 py-2 text-xs text-destructive" role="alert">Cost Items could not be loaded.</p>
            ) : results.length === 0 ? (
              <p className="px-3 py-2 text-xs text-muted-foreground">No active Cost Items found.</p>
            ) : (
              results.map((item) => {
                const itemAssessment = assessCostItemMapping(component, item);
                const unavailable = unavailableIds.has(item.id);
                // Reference rows cannot be mapped to a recipe slot: a slot
                // needs a real org CostItem id, and a `knowledge:` id has
                // no DB row behind it.
                const isReference = item.source === "knowledge-reference";
                const selectable = !unavailable && !isReference && itemAssessment.compatible;
                const detail = unavailable
                  ? "Already mapped to another slot"
                  : isReference
                    ? "Reference data — import it into your Costbook before mapping"
                    : itemAssessment.compatible
                      ? `${item.unitOfMeasure} · ${itemAssessment.kind}`
                      : itemAssessment.reasons.join(" · ");
                return (
                  <button
                    key={item.id}
                    id={optionId(item.id)}
                    type="button"
                    role="option"
                    tabIndex={-1}
                    aria-selected={value?.id === item.id}
                    disabled={!selectable}
                    className={cn("grid w-full gap-0.5 rounded-sm px-3 py-2 text-left text-sm hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50", activeItem?.id === item.id && "bg-muted ring-2 ring-inset ring-ring")}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => selectItem(item)}
                  >
                    <span className="font-medium text-foreground">{item.code} · {item.name}</span>
                    <span className="text-xs text-muted-foreground">{detail}</span>
                  </button>
                );
              })
            )}
          </div>
        ) : null}
        {assessment && !assessment.compatible ? <p className="mt-1 text-xs text-warning">{assessment.reasons.join(" · ")}</p> : null}
      </div>
    </div>
  );
}

const costTypes: LineItem["costType"][] = ["labor", "material", "equipment", "disposal", "subcontractor", "other"];

function groupLineItems(items: LineItem[]) {
  const grouped = new Map<string, LineItem[]>();
  for (const item of items) grouped.set(item.section || "General", [...(grouped.get(item.section || "General") ?? []), item]);
  return Array.from(grouped.entries());
}

const estimateItemColumns = "lg:grid-cols-[minmax(0,1fr)_5.5rem_6.25rem_7.25rem]";

function EditableLineItem({ estimateId, lineItem, isDraft, onUpdated, currentTotalMinor, onRemove, removing }: { estimateId: string; lineItem: LineItem; isDraft: boolean; onUpdated: (reason?: string, previousTotalMinor?: number | null) => void; currentTotalMinor: number | null; onRemove: () => void; removing: boolean }) {
  const editorId = useId();
  const costHelpId = `${editorId}-cost-help`;
  const [editing, setEditing] = useState(false);
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const [form, setForm] = useState({ description: lineItem.description, quantity: String(lineItem.quantity), unitCost: String(lineItem.unitCost), unitOfMeasure: lineItem.unitOfMeasure, section: lineItem.section, costType: lineItem.costType, taxable: lineItem.taxable });
  const [error, setError] = useState<string | null>(null);
  const update = useMutation({
    mutationFn: () => {
      const quantity = Number(form.quantity);
      const unitCost = Number(form.unitCost);
      if (!form.description.trim() || !form.unitOfMeasure.trim() || !form.unitCost.trim() || !Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(unitCost) || unitCost < 0) {
        throw new Error("Description and unit are required; quantity must be positive and unit cost is required and cannot be negative.");
      }
      return clientFetch(`/estimates/${estimateId}/line-items/${lineItem.id}`, { method: "PATCH", body: JSON.stringify({ ...form, quantity, unitCost }) });
    },
    // Capture the pre-write total before the update runs: a refresh that
    // lands before onSuccess would otherwise snapshot the new total.
    onMutate: () => ({ previousTotalMinor: currentTotalMinor }),
    onSuccess: (_data, _variables, context) => { setError(null); setEditing(false); onUpdated("Line item updated", context?.previousTotalMinor); },
    onError: (err) => setError(err instanceof Error ? err.message : "Failed to update line item"),
  });
  return <li aria-label={lineItem.description} className="border-b border-border/70 px-0 py-4 last:border-b-0">
    {editing && isDraft ? <div className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <div className="space-y-2"><Label htmlFor={`${editorId}-description`}>Description</Label><Input id={`${editorId}-description`} className="min-h-11 lg:min-h-8" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} aria-label="Description" /></div>
      <div className="space-y-2"><Label htmlFor={`${editorId}-section`}>Section</Label><Input id={`${editorId}-section`} className="min-h-11 lg:min-h-8" value={form.section} onChange={(e) => setForm({ ...form, section: e.target.value })} aria-label="Section" /></div>
      <div className="space-y-2"><Label htmlFor={`${editorId}-quantity`}>Quantity</Label><Input id={`${editorId}-quantity`} className="min-h-11 lg:min-h-8" type="number" min="0" step="any" value={form.quantity} onChange={(e) => setForm({ ...form, quantity: e.target.value })} aria-label="Quantity" /></div>
      <div className="space-y-2"><Label htmlFor={`${editorId}-unit-cost`}>Unit cost</Label><Input id={`${editorId}-unit-cost`} className="min-h-11 lg:min-h-8" type="number" min="0" step="0.01" value={form.unitCost} onChange={(e) => setForm({ ...form, unitCost: e.target.value })} aria-label="Unit cost" required aria-describedby={costHelpId} /></div>
      <div className="space-y-2"><Label htmlFor={`${editorId}-unit`}>Unit</Label><Input id={`${editorId}-unit`} className="min-h-11 lg:min-h-8" value={form.unitOfMeasure} onChange={(e) => setForm({ ...form, unitOfMeasure: e.target.value })} aria-label="Unit" /></div>
      <div className="space-y-2"><Label htmlFor={`${editorId}-cost-type`}>Cost type</Label><select id={`${editorId}-cost-type`} className="flex h-11 w-full rounded-md border border-input bg-background px-3 text-base lg:h-10 lg:text-sm" value={form.costType} onChange={(e) => setForm({ ...form, costType: e.target.value as LineItem["costType"] })}>{costTypes.map((type) => <option key={type} value={type}>{type}</option>)}</select></div>
      <label className="flex min-h-11 items-center gap-2 text-sm lg:min-h-7"><input type="checkbox" checked={form.taxable} onChange={(e) => setForm({ ...form, taxable: e.target.checked })} /> Taxable</label>
      <div className="flex gap-2"><Button className="min-h-11 lg:min-h-7" size="sm" onClick={() => update.mutate()} disabled={update.isPending || !form.unitCost.trim()}>{update.isPending ? "Saving…" : "Save"}</Button><Button className="min-h-11 lg:min-h-7" size="sm" variant="ghost" onClick={() => { setError(null); setEditing(false); }}>Cancel</Button></div>
      <p id={costHelpId} className="sm:col-span-2 lg:col-span-4 text-xs text-muted-foreground">Enter a unit cost. Use 0 only when this item intentionally has no cost.</p>
      {error && <p role="alert" className="sm:col-span-2 lg:col-span-4 text-sm text-destructive">{error}</p>}
    </div> : <div className="space-y-2">
      <div className={cn("grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-2", estimateItemColumns)}>
        <div className="min-w-0 space-y-1"><div className="break-words font-medium">{lineItem.description}</div><div className="text-sm text-muted-foreground lg:hidden">{lineItem.quantity} {lineItem.unitOfMeasure} × {formatCurrency(lineItem.unitCost)}</div></div>
        <div role="group" aria-label="Quantity" className="hidden min-w-0 break-words text-sm tabular-nums lg:block">{lineItem.quantity} {lineItem.unitOfMeasure}</div>
        <div role="group" aria-label="Unit cost" className="hidden min-w-0 break-all text-right font-mono text-sm tabular-nums lg:block">{formatCurrency(lineItem.unitCost)}</div>
        <div role="group" aria-label="Line cost" className="min-w-0 break-all text-right font-mono font-semibold tabular-nums">{formatCurrency(lineItem.lineCost)}</div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2 text-sm text-muted-foreground"><Badge variant="outline">{lineItem.costType}</Badge><Badge variant="outline">{lineItem.assemblyId ? "Assembly source" : lineItem.costItemId ? "Costbook source" : "Custom item"}</Badge>{lineItem.taxable && <Badge variant="secondary">taxable</Badge>}</div>
        {isDraft && (confirmingRemove ? (
          <div className="ml-auto flex flex-wrap items-center gap-1" role="group" aria-label={`Confirm removing ${lineItem.description}`}>
            <span className="text-sm text-foreground">Remove this line?</span>
            <Button className="min-h-11 lg:min-h-7" variant="destructive" size="sm" onClick={onRemove} disabled={removing}>{removing ? "Removing…" : "Confirm remove"}</Button>
            <Button className="min-h-11 lg:min-h-7" variant="ghost" size="sm" onClick={() => setConfirmingRemove(false)} disabled={removing}>Cancel</Button>
          </div>
        ) : (
          <div className="ml-auto flex gap-1"><Button className="min-h-11 lg:min-h-7" variant="ghost" size="sm" onClick={() => setEditing(true)}>Edit</Button><Button className="min-h-11 lg:min-h-7" variant="ghost" size="sm" onClick={() => setConfirmingRemove(true)} disabled={removing}>Remove</Button></div>
        ))}
      </div>
    </div>}
  </li>;
}

function PricingPanel({
  estimateId,
  estimate,
  hasTaxableLineItems,
  pricingModeLabel,
  isDraft,
  onUpdated,
}: {
  estimateId: string;
  estimate: Estimate;
  hasTaxableLineItems: boolean;
  pricingModeLabel: string;
  isDraft: boolean;
  onUpdated: (reason?: string, previousTotalMinor?: number | null) => void;
}) {
  const [mode, setMode] = useState<PricingMode>(() => serverPricingState(estimate.profitPct, estimate.targetMarginPct).mode);
  const [value, setValue] = useState(() => serverPricingState(estimate.profitPct, estimate.targetMarginPct).value);
  // This panel stays mounted while its stage is hidden, so a pricing
  // change made outside it (the markup prompt's one-tap Apply) must
  // resynchronize the editor — otherwise it still shows the stale 0%
  // and pressing Apply silently removes the markup just accepted.
  // Adopt the new server state only when the editor has no unsaved
  // divergence from the last server state it saw.
  const [lastServerPricing, setLastServerPricing] = useState(() =>
    serverPricingState(estimate.profitPct, estimate.targetMarginPct),
  );
  const serverPricing = serverPricingState(estimate.profitPct, estimate.targetMarginPct);
  if (serverPricing.mode !== lastServerPricing.mode || serverPricing.value !== lastServerPricing.value) {
    const synced = syncPricingEditorState({ mode, value }, lastServerPricing, serverPricing);
    if (synced.editor.mode !== mode) setMode(synced.editor.mode);
    if (synced.editor.value !== value) setValue(synced.editor.value);
    setLastServerPricing(synced.lastServer);
  }
  const [overhead, setOverhead] = useState(String(estimate.overheadPct ?? 0));
  // S081: applying a policy also changes overhead server-side. Sync
  // the mounted overhead editor with the confirmed value (pristine
  // state only, unsaved edits preserved) — otherwise a later
  // tax-only "Save overhead / tax" resubmits the stale overhead and
  // silently removes the applied policy's overhead and snapshot.
  const [lastServerOverhead, setLastServerOverhead] = useState(String(estimate.overheadPct ?? 0));
  const serverOverhead = String(estimate.overheadPct ?? 0);
  if (serverOverhead !== lastServerOverhead) {
    const synced = syncPercentEditorState(overhead, lastServerOverhead, serverOverhead);
    if (synced.editor !== overhead) setOverhead(synced.editor);
    setLastServerOverhead(synced.lastServer);
  }
  const [tax, setTax] = useState(String(estimate.taxPct ?? 0));
  // Manual discount / stated total (Lane A). Server flag gates the
  // field; an existing discount always shows so it can be cleared.
  const discountAmount = estimate.discountAmount ?? 0;
  const showManualDiscount = Boolean(estimate.manualDiscountEnabled) || discountAmount > 0;
  const [discountInput, setDiscountInput] = useState(discountAmount > 0 ? String(discountAmount) : "");
  const [statedTotalInput, setStatedTotalInput] = useState(
    estimate.manualStatedTotal != null ? String(estimate.manualStatedTotal) : "",
  );
  const [lastServerDiscount, setLastServerDiscount] = useState(discountAmount);
  if (discountAmount !== lastServerDiscount) {
    // Adopt the confirmed server discount when the editor still shows
    // the previous server value (pristine); unsaved typing is kept.
    if (discountInput === (lastServerDiscount > 0 ? String(lastServerDiscount) : "")) {
      setDiscountInput(discountAmount > 0 ? String(discountAmount) : "");
    }
    setLastServerDiscount(discountAmount);
  }
  const [error, setError] = useState<string | null>(null);
  // Stated-total drafts price at the contractor-stated total: a new
  // nonzero markup/margin/overhead/tax layer would price the customer
  // above it while the finalize variance gate still passes. The
  // backend refuses those edits (409); mirror it here so the controls
  // explain instead of failing on submit. Zeroing an existing layer
  // (repair) and resending current values stay allowed.
  const isStatedTotal = estimate.pricingBasis === "stated-total";
  const statedTotalPricingBlocked =
    isStatedTotal && Number(value) !== 0 && Number(value) !== (mode === "markup" ? estimate.profitPct ?? 0 : estimate.targetMarginPct ?? 0);
  const statedTotalSettingsBlocked =
    isStatedTotal &&
    ((Number(overhead) !== 0 && Number(overhead) !== (estimate.overheadPct ?? 0)) ||
      (Number(tax) !== 0 && Number(tax) !== (estimate.taxPct ?? 0)));
  const grossProfit = (estimate.preTaxTotalPrice ?? estimate.totalPrice - (estimate.taxAmount ?? 0)) - (estimate.costAfterOverhead ?? estimate.subtotalCost * (1 + estimate.overheadPct / 100));
  const costAfterOverhead = estimate.costAfterOverhead ?? estimate.subtotalCost * (1 + estimate.overheadPct / 100);
  const preTaxTotalPrice = estimate.preTaxTotalPrice ?? estimate.totalPrice - (estimate.taxAmount ?? 0);
  const currentMarkupPct = costAfterOverhead > 0 ? (grossProfit / costAfterOverhead) * 100 : 0;
  const currentMarginPct = preTaxTotalPrice > 0 ? (grossProfit / preTaxTotalPrice) * 100 : 0;
  const queryClient = useQueryClient();

  const setPricingMode = useMutation({
    mutationFn: () => {
      const numericValue = Number(value);
      if (!Number.isFinite(numericValue) || numericValue < 0) throw new Error("Enter a valid percentage");
      return clientFetch<Estimate>(`/estimates/${estimateId}/pricing-mode`, {
        method: "POST",
        body: JSON.stringify({
          mode,
          markupPct: mode === "markup" ? numericValue : undefined,
          targetMarginPct: mode === "targetMargin" ? numericValue : undefined,
        }),
      });
    },
    // Capture the pre-write total before the pricing write runs: a
    // refresh that lands before onSuccess would otherwise snapshot the
    // new total. The freshness guard + checklist stamps are captured
    // at the same start point.
    onMutate: () => ({
      previousTotalMinor: toMinorUnits(estimate.totalPrice),
      pricingGuard: pricingFreshnessFor(estimateId).beginPricing({
        ...estimateChecklistWriteStamps.get(estimateId),
      }),
    }),
    onSuccess: (updated, _variables, context) => {
      // Reconcile the confirmed pricing response into the cache before
      // refreshing, matching the markup prompt's Apply: discarding it
      // left the applied price invisible until a reload whenever the
      // follow-up detail GET was slow, stale, or failed. A delayed
      // response that started before an already-confirmed newer
      // snapshot (overhead/tax save + detail GET) is discarded so it
      // cannot regress the newer total; the refresh still runs.
      if (context && pricingFreshnessFor(estimateId).shouldApplyPricingResponse(context.pricingGuard)) {
        queryClient.setQueryData<EstimateDetail>(["estimate", estimateId], (current) =>
          reconcileEstimatePricingResponse(
            current,
            updated,
            context.pricingGuard,
            estimateChecklistWriteStamps.get(estimateId),
          ),
        );
      }
      setError(null);
      onUpdated("Pricing mode applied", context?.previousTotalMinor);
    },
    onError: (err) => setError(err instanceof Error ? err.message : "Failed to update pricing"),
  });

  const updateSettings = useMutation({
    mutationFn: () => {
      const overheadPct = Number(overhead);
      const taxPct = Number(tax);
      if (!Number.isFinite(overheadPct) || overheadPct < 0 || !Number.isFinite(taxPct) || taxPct < 0 || taxPct > 100) throw new Error("Enter valid overhead and tax percentages");
      return clientFetch<Estimate>(`/estimates/${estimateId}`, { method: "PATCH", body: JSON.stringify({ overheadPct, taxPct }) });
    },
    // Capture the pre-write total before the settings write runs: a
    // refresh that lands before onSuccess would otherwise snapshot the
    // new total. The freshness guard + checklist stamps are captured
    // at the same start point.
    onMutate: () => ({
      previousTotalMinor: toMinorUnits(estimate.totalPrice),
      pricingGuard: pricingFreshnessFor(estimateId).beginPricing({
        ...estimateChecklistWriteStamps.get(estimateId),
      }),
    }),
    onSuccess: (updated, _variables, context) => {
      // Same reconciliation as Apply above: the saved overhead/tax
      // total must show from the confirmed response, not only after
      // the follow-up detail GET lands — and the same freshness
      // guard discards it if a later-started snapshot already
      // confirmed a newer total.
      if (context && pricingFreshnessFor(estimateId).shouldApplyPricingResponse(context.pricingGuard)) {
        queryClient.setQueryData<EstimateDetail>(["estimate", estimateId], (current) =>
          reconcileEstimatePricingResponse(
            current,
            updated,
            context.pricingGuard,
            estimateChecklistWriteStamps.get(estimateId),
          ),
        );
      }
      setError(null);
      onUpdated("Overhead / tax saved", context?.previousTotalMinor);
    },
    onError: (err) => setError(err instanceof Error ? err.message : "Failed to update estimate settings"),
  });

  const updateManualDiscount = useMutation({
    mutationFn: (body: { discountAmount?: number | null; manualStatedTotal?: number | null }) =>
      clientFetch<Estimate>(`/estimates/${estimateId}`, { method: "PATCH", body: JSON.stringify(body) }),
    onMutate: () => ({
      previousTotalMinor: toMinorUnits(estimate.totalPrice),
      pricingGuard: pricingFreshnessFor(estimateId).beginPricing({
        ...estimateChecklistWriteStamps.get(estimateId),
      }),
    }),
    onSuccess: (updated, _variables, context) => {
      if (context && pricingFreshnessFor(estimateId).shouldApplyPricingResponse(context.pricingGuard)) {
        queryClient.setQueryData<EstimateDetail>(["estimate", estimateId], (current) =>
          reconcileEstimatePricingResponse(
            current,
            updated,
            context.pricingGuard,
            estimateChecklistWriteStamps.get(estimateId),
          ),
        );
      }
      setError(null);
      onUpdated("Discount updated", context?.previousTotalMinor);
    },
    onError: (err) => setError(err instanceof Error ? err.message : "Failed to update discount"),
  });
  const applyDiscountInput = () => {
    const value = Number(discountInput);
    if (discountInput.trim() === "" || !Number.isFinite(value) || value < 0) {
      setError("Enter a discount of $0 or more. Negative discounts (surcharges) are not supported — use markup to raise the price.");
      return;
    }
    updateManualDiscount.mutate({ discountAmount: value });
  };
  const applyStatedTotalInput = () => {
    const value = Number(statedTotalInput);
    if (statedTotalInput.trim() === "" || !Number.isFinite(value) || value < 0) {
      setError("Enter a stated total of $0 or more (before tax).");
      return;
    }
    updateManualDiscount.mutate({ manualStatedTotal: value });
  };

  return (
    <Card>
      <CardHeader>
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <CardTitle>Profit / markup</CardTitle>
            <CardDescription>Switch between markup and target margin without changing the estimate math.</CardDescription>
          </div>
          <Badge variant="outline">{pricingModeLabel}</Badge>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {isStatedTotal ? (
          <p className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm text-foreground" role="note">
            Contractor-stated total{estimate.statedTotal != null ? ` ${formatCurrency(estimate.statedTotal)}` : ""}: markup, overhead, and tax cannot be layered on top of the stated total. Adjust the lines to the stated total, or duplicate this estimate as a catalog estimate to price with markup. Setting a layer back to 0 is always allowed.
          </p>
        ) : null}
        <div className="grid grid-cols-2 gap-2">
          <Button type="button" variant={mode === "markup" ? "default" : "outline"} onClick={() => setMode("markup")}>
            Markup %
          </Button>
          <Button type="button" variant={mode === "targetMargin" ? "default" : "outline"} onClick={() => setMode("targetMargin")}>
            Target margin %
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          {mode === "markup"
            ? (() => {
                const pct = Number(value) || 20;
                const cost = 100;
                const price = cost * (1 + pct / 100);
                return `$${cost} cost at ${pct}% markup = $${price.toFixed(2)} price.`;
              })()
            : (() => {
                const pct = Math.min(Number(value) || 20, 99);
                const cost = 100;
                const price = cost / (1 - pct / 100);
                return `$${cost} cost at ${pct}% target margin = $${price.toFixed(2)} price.`;
              })()}
        </p>
        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
          <div className="space-y-2">
            <Label htmlFor="pricing-value">Percentage</Label>
            <Input id="pricing-value" type="number" min="0" step="any" value={value} onChange={(e) => setValue(e.target.value)} />
          </div>
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" onClick={() => setPricingMode.mutate()} disabled={!isDraft || setPricingMode.isPending || statedTotalPricingBlocked}>
              {setPricingMode.isPending ? "Applying…" : "Apply"}
            </Button>
            {setPricingMode.isSuccess && !setPricingMode.isPending ? (
              <span role="status" className="text-xs text-success">Saved</span>
            ) : null}
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-2"><Label htmlFor="overhead-value">Overhead %</Label><Input id="overhead-value" type="number" min="0" step="any" value={overhead} onChange={(e) => setOverhead(e.target.value)} disabled={!isDraft} /></div>
          <div className="space-y-2"><Label htmlFor="tax-value">Tax %</Label><Input id="tax-value" type="number" min="0" max="100" step="any" value={tax} onChange={(e) => setTax(e.target.value)} disabled={!isDraft} /></div>
        </div>
        <div className="flex items-center gap-2">
          <Button type="button" variant="outline" onClick={() => updateSettings.mutate()} disabled={!isDraft || updateSettings.isPending || statedTotalSettingsBlocked}>
            {updateSettings.isPending ? "Saving settings…" : "Save overhead / tax"}
          </Button>
          {updateSettings.isSuccess && !updateSettings.isPending ? <span role="status" className="text-xs text-success">Saved</span> : null}
        </div>
        {Number(tax) > 0 && !hasTaxableLineItems ? (
          <p className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm text-warning" role="alert">
            A tax rate is set, but no estimate line is marked taxable. Tax will calculate to $0.00 until you mark the applicable line items as taxable.
          </p>
        ) : null}
        {showManualDiscount ? (
          <div className="space-y-3 rounded-lg border border-border/70 p-3" aria-label="Manual discount">
            <div>
              <p className="text-sm font-medium">Discount / stated total</p>
              <p className="text-xs text-muted-foreground">
                Lines and hours stay as entered. Enter a discount, or state the total you quoted
                (before tax{estimate.taxPct ? "; tax is added on top" : ""}) and the discount is derived.
                The customer sees it as &ldquo;Discount&rdquo;.
              </p>
            </div>
            <div className="flex items-center justify-between gap-3 text-sm">
              <span className="text-muted-foreground">Sell price before discount</span>
              <span className="font-mono tabular-nums">{formatCurrency(preTaxTotalPrice + discountAmount)}</span>
            </div>
            {discountAmount > 0 ? (
              <div className="flex items-center justify-between gap-3 text-sm">
                <span className="text-muted-foreground">Discount</span>
                <span className="font-mono tabular-nums">-{formatCurrency(discountAmount)}</span>
              </div>
            ) : null}
            {estimate.manualStatedTotal != null ? (
              <p className="text-xs text-muted-foreground">
                Stated total (before tax) {formatCurrency(estimate.manualStatedTotal)}
                {estimate.manualStatedTotalVariance != null && estimate.manualStatedTotalVariance !== 0
                  ? ` · variance ${formatCurrency(estimate.manualStatedTotalVariance)} — lines or pricing changed after the total was stated`
                  : " · variance $0.00"}
              </p>
            ) : null}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="discount-value">Discount $</Label>
                <Input id="discount-value" type="number" min="0" step="0.01" inputMode="decimal" value={discountInput} onChange={(e) => setDiscountInput(e.target.value)} disabled={!isDraft} placeholder="0.00" />
                <Button type="button" variant="outline" onClick={applyDiscountInput} disabled={!isDraft || updateManualDiscount.isPending}>
                  {updateManualDiscount.isPending ? "Applying…" : "Apply discount"}
                </Button>
              </div>
              <div className="space-y-2">
                <Label htmlFor="stated-total-value">Stated total $ (before tax)</Label>
                <Input id="stated-total-value" type="number" min="0" step="0.01" inputMode="decimal" value={statedTotalInput} onChange={(e) => setStatedTotalInput(e.target.value)} disabled={!isDraft} placeholder="0.00" />
                <Button type="button" variant="outline" onClick={applyStatedTotalInput} disabled={!isDraft || updateManualDiscount.isPending}>
                  {updateManualDiscount.isPending ? "Applying…" : "Apply stated total"}
                </Button>
              </div>
            </div>
            {discountAmount > 0 ? (
              <Button type="button" variant="ghost" onClick={() => updateManualDiscount.mutate({ discountAmount: 0 })} disabled={!isDraft || updateManualDiscount.isPending}>
                Clear discount
              </Button>
            ) : null}
          </div>
        ) : null}
        <div className="rounded-lg border border-border/70 bg-muted/20 p-3 text-sm">
          <div className="flex items-center justify-between gap-3">
            <span className="text-muted-foreground">Current gross profit</span>
            <span className="font-medium">{formatCurrency(grossProfit)}</span>
          </div>
          <div className="mt-2 flex items-center justify-between gap-3">
            <span className="text-muted-foreground">Current margin</span>
            <span className="font-medium">{formatPercent(currentMarginPct)}</span>
          </div>
          <div className="mt-2 flex items-center justify-between gap-3">
            <span className="text-muted-foreground">Current markup</span>
            <span className="font-medium">{formatPercent(currentMarkupPct)}</span>
          </div>
          {discountAmount > 0 ? (
            <div className="mt-2 flex items-center justify-between gap-3">
              <span className="text-muted-foreground">Discount</span>
              <span className="font-medium">-{formatCurrency(discountAmount)}</span>
            </div>
          ) : null}
          <div className="mt-2 flex items-center justify-between gap-3 border-t border-border/70 pt-2">
            <span className="text-muted-foreground">Pre-tax total</span>
            <span className="font-medium">{formatCurrency(preTaxTotalPrice)}</span>
          </div>
          <div className="mt-2 flex items-center justify-between gap-3">
            <span className="text-muted-foreground">Tax{estimate.taxPct ? ` (${estimate.taxPct}%)` : ""}</span>
            <span className="font-medium">{formatCurrency(estimate.taxAmount ?? 0)}</span>
          </div>
          <div className="mt-2 flex items-center justify-between gap-3">
            <span className="text-muted-foreground">Customer total</span>
            <span className="font-medium">{formatCurrency(estimate.totalPrice)}</span>
          </div>
        </div>
        <p className="text-xs text-muted-foreground">
          Tax is allocated across taxable scope using the same estimate-wide pricing basis. Finalized estimates are read-only; duplicate the version from the project history to revise it.
        </p>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </CardContent>
    </Card>
  );
}

function SummaryValue({ label, value, tone }: { label: string; value: string; tone?: "positive" | "negative" }) {
  return (
    <div className="min-w-0">
      <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">{label}</div>
      <div className={cn("mt-1 truncate text-base font-semibold tabular-nums", tone === "positive" && "text-success", tone === "negative" && "text-destructive")}>{value}</div>
    </div>
  );
}


function ResultGroup({
  title,
  description,
  results,
  baseIndex,
  activeIndex,
  onSelect,
}: {
  title: string;
  description: string;
  results: PickerResult[];
  baseIndex: number;
  activeIndex: number;
  onSelect: (result: PickerResult, index: number) => void;
}) {
  if (results.length === 0) return null;

  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between gap-3">
        <div>
          <div className="text-sm font-medium">{title}</div>
          <div className="text-xs text-muted-foreground">{description}</div>
        </div>
        <div className="text-xs text-muted-foreground">{results.length}</div>
      </div>
      <div className="space-y-2">
        {results.map((result, offset) => {
          const index = baseIndex + offset;
          const isActive = index === activeIndex;
          return (
            <button
              key={`${result.kind}-${result.id}`}
              id={`item-search-option-${result.kind}-${result.id}`}
              role="option"
              aria-selected={isActive}
              type="button"
              className={cn(
                "flex w-full items-start justify-between gap-3 rounded-xl border px-3 py-2 text-left outline-none transition focus-visible:ring-3 focus-visible:ring-ring",
                isActive ? "border-primary bg-primary/5 shadow-(--elev-1)" : "border-border/70 bg-background hover:border-primary/40 hover:bg-muted/50"
              )}
              onClick={() => onSelect(result, index)}
            >
              <div className="space-y-1">
                <div className="font-medium">{result.name}</div>
                <div className="text-xs text-muted-foreground">
                  {result.code} · {result.unitOfMeasure}
                </div>
              </div>
              <Badge variant={result.kind === "assembly" ? "default" : result.kind === "starterAssembly" || result.kind === "referenceCostItem" || result.kind === "referenceAssembly" ? "outline" : "secondary"} className="shrink-0">
                {result.kind === "assembly" ? "Assembly" : result.kind === "starterAssembly" ? "Setup required" : result.kind === "referenceCostItem" || result.kind === "referenceAssembly" ? "Reference" : "Cost item"}
              </Badge>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function formatCurrency(value: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 }).format(value);
}

function formatPercent(value: number) {
  return `${value.toFixed(1)}%`;
}
