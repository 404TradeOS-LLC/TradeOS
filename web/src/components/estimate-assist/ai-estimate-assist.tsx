"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Check,
  Layers3,
  Lightbulb,
  Mic,
  Paperclip,
  RefreshCw,
  Search,
  Sparkles,
  WandSparkles,
  X,
} from "lucide-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import type {
  AIEstimateProvenanceDetail,
  AIEstimateSuggestion,
  StructuredAIEstimateDraft,
  StructuredAIEstimateDraftLineItem,
  CostDataProvenanceStatus,
  EstimateDetail,
  KnowledgeScopeMatch,
  KnowledgeSearchResult,
  KnowledgeStats,
  KnowledgeTrade,
} from "@/lib/api";
import { clientFetch, ClientApiError } from "@/lib/clientApi";
import { createEstimateApplySession, isDefinitiveEstimateApplyStatus, snapshotEstimateApply } from "@/lib/estimate-apply-session";
import {
  EstimateApplyVerificationError,
  verifyEstimateApplyAcknowledgement,
  type VerifiedEstimateApplyLine,
} from "@/lib/estimate-apply-verification";
import { ResolveSequence } from "@/components/motion/resolve-sequence";
import { ScopeClarificationSummary } from "./estimate-scope-clarification";
import { computeQuantityMath } from "@/lib/quantity-math";
import { draftCategories } from "@/lib/motion/adapters";
import type { SavedScopeInterpretation } from "@/lib/estimate-scope-interpretation";

type SuggestionStatus = "pending" | "accepted" | "rejected";

interface EstimateTargetOption {
  id: string;
  kind: "assembly" | "costItem";
  code: string;
  name: string;
  unitOfMeasure: string;
  matchMethod?: "id" | "exact-name" | "contains-name";
  matchScore?: number;
}

interface SuggestionDraft extends AIEstimateSuggestion {
  status: SuggestionStatus;
  description: string;
  selectedTarget: EstimateTargetOption | null;
  originalTargetId?: string | null;
  originalTargetKind?: "assembly" | "costItem" | null;
  // Beta item #4: a line transcribed from the scope itself — no costbook
  // target, no price yet. It applies as a custom line, so it is ready to
  // apply once accepted, with no target to resolve.
  isScopeLine: boolean;
  // Priced-custom lines (Dec 9 walkthrough P0): a knowledge line whose
  // target never resolved but whose corpus record carries a price. The
  // server applies it as a priced custom line, so it is ready to apply
  // once accepted — same as a scope line, but priced.
  unitCost?: number;
}

interface ApplySuggestionsResponse {
  applied: Array<{ draftLineItemId: string; lineItemId: string; quantity: number; description: string }>;
  skipped: Array<{ draftLineItemId: string; status: string; reason: string; lineItemId?: string; quantity?: number; description?: string }>;
  verified: VerifiedEstimateApplyLine[];
}

const EXAMPLE_PROMPTS = [
  "Replace 28 squares of architectural shingles, synthetic underlayment, ridge vent, and chimney flashing on a two-story house.",
  "Build a 12x16 pressure-treated deck with stairs, guard rails, and concrete footings.",
  "Remove a 60 foot oak tree, grind the stump, and haul away debris.",
];

function matchMethodLabel(matchMethod: "id" | "exact-name" | "contains-name") {
  if (matchMethod === "id") return "Matched by exact ID";
  if (matchMethod === "exact-name") return "Matched by exact name";
  return "Matched by partial name";
}

function confidenceTone(confidence: number) {
  if (confidence >= 90) return "default";
  if (confidence >= 80) return "secondary";
  return "outline";
}

function provenanceStatusLabel(status: CostDataProvenanceStatus): string {
  if (status === "documented") return "Documented source";
  if (status === "placeholder") return "Placeholder pricing";
  return "Unverified pricing";
}

function provenanceStatusTone(status: CostDataProvenanceStatus): "default" | "secondary" | "outline" | "destructive" {
  if (status === "documented") return "default";
  if (status === "placeholder") return "destructive";
  return "outline";
}

function readProvenanceStatus(metadata: Record<string, unknown>): CostDataProvenanceStatus | null {
  const value = metadata.provenanceStatus;
  return value === "documented" || value === "unverified-legacy" || value === "placeholder" ? value : null;
}

function ProvenanceBadge({ status }: { status: CostDataProvenanceStatus }) {
  return (
    <Badge variant={provenanceStatusTone(status)} title="Trust state of the underlying Knowledge Engine pricing — never implies verified/current/local pricing on its own.">
      {provenanceStatusLabel(status)}
    </Badge>
  );
}

function ProvenanceSourceNote({ detail }: { detail?: AIEstimateProvenanceDetail }) {
  if (!detail || (!detail.sourceName && !detail.sourceUrl && !detail.confidence)) return null;
  return (
    <p className="text-sm text-muted-foreground">
      Source:{" "}
      {detail.sourceUrl ? (
        <a href={detail.sourceUrl} target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-foreground">
          {detail.sourceName ?? detail.sourceUrl}
        </a>
      ) : (
        (detail.sourceName ?? "cited, no URL provided")
      )}
      {detail.sourceDate ? ` · ${detail.sourceDate}` : ""}
      {detail.confidence ? ` · ${detail.confidence} confidence` : ""}
    </p>
  );
}

function toDraft(suggestion: AIEstimateSuggestion): SuggestionDraft {
  return {
    ...suggestion,
    status: "pending",
    description: suggestion.title,
    originalTargetId: suggestion.resolution.target?.id ?? null,
    originalTargetKind: suggestion.resolution.target?.kind ?? null,
    // Legacy scope lines are scope lines too: mark them from their
    // source so the workspace badges them "From your scope" and applies
    // them with their reviewed unit, like structured scope lines.
    isScopeLine: suggestion.source === "scope-parse",
    selectedTarget: suggestion.resolution.target
      ? {
          id: suggestion.resolution.target.id,
          kind: suggestion.resolution.target.kind,
          code: suggestion.resolution.target.code,
          name: suggestion.resolution.target.name,
          unitOfMeasure: suggestion.resolution.target.unitOfMeasure,
          matchMethod: suggestion.resolution.target.matchMethod,
          matchScore: suggestion.resolution.target.matchScore,
        }
      : null,
  };
}

function structuredToDraft(line: StructuredAIEstimateDraftLineItem): SuggestionDraft {
  return {
    id: line.draftLineItemId,
    kind: line.targetKind ?? "costItem",
    code: line.targetCode ?? "UNRESOLVED",
    title: line.description,
    rationale: line.rationale,
    quantity: line.quantity,
    unit: line.unitOfMeasure,
    confidence: line.confidence,
    provenanceStatus: line.provenanceStatus,
    provenanceDetail: line.provenanceDetail,
    resolution: line.targetResolution,
    status: "pending",
    description: line.description,
    originalTargetId: line.targetId,
    originalTargetKind: line.targetKind,
    isScopeLine: line.source === "scope-parse",
    unitCost: line.unitCost,
    selectedTarget: line.targetId && line.targetName && line.targetCode
      ? { id: line.targetId, kind: line.targetKind ?? "costItem", code: line.targetCode, name: line.targetName, unitOfMeasure: line.unitOfMeasure }
      : null,
  };
}

export function AIEstimateAssist({
  projectId,
  estimateId,
  initialScopeOfWork,
  initialSuggestions,
  initialKnowledgeStats,
  initialKnowledgeTrades,
  initialKnowledgeMatch,
  initialStructuredDraft,
  initialScopeInterpretation,
  autoRunReview,
}: {
  projectId: string;
  estimateId: string;
  initialScopeOfWork: string;
  initialSuggestions: AIEstimateSuggestion[];
  initialKnowledgeStats: KnowledgeStats | null;
  initialKnowledgeTrades: KnowledgeTrade[];
  initialKnowledgeMatch: KnowledgeScopeMatch | null;
  initialStructuredDraft?: StructuredAIEstimateDraft | null;
  // ATHENA UNDERSTOOD (Option A, 2026-11-30): the saved scope's
  // interpretation, re-derived server-side on page load. It seeds the
  // "Interpreted scope" and "Athena understood" sections until a fresh
  // draft replaces it — it is never treated as a generated draft, and it
  // carries no line items, so it never feeds suggestions or apply.
  initialScopeInterpretation?: SavedScopeInterpretation | null;
  // DES-3 slice 3 — auto-run Athena review on landing from onboarding.
  // The assist page sets this only when the landing URL carries
  // ?autoReview=1; every other landing (including the builder's manual
  // "Athena review" button) leaves it unset and the review stays manual.
  autoRunReview?: boolean;
}) {
  const queryClient = useQueryClient();
  const [scopeOfWork, setScopeOfWork] = useState(initialScopeOfWork || "");
  const [suggestions, setSuggestions] = useState<SuggestionDraft[]>(initialStructuredDraft?.lineItems.map(structuredToDraft) ?? initialSuggestions.map(toDraft));
  const [structuredDraft, setStructuredDraft] = useState<StructuredAIEstimateDraft | null>(initialStructuredDraft ?? null);
  // Generation identity for the ResolveSequence reveal: incremented on
  // every successful regeneration, so a new generation replays the entry
  // transition even when it produces categories identical to the last
  // one. The server's optional generationId is not relied on — it may be
  // absent on older payloads.
  const [generationSequence, setGenerationSequence] = useState(0);
  const [knowledgeMatch, setKnowledgeMatch] = useState<KnowledgeScopeMatch | null>(initialKnowledgeMatch);
  const [searchMode, setSearchMode] = useState<"assemblies" | "cost-items">("assemblies");
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<KnowledgeSearchResult[]>([]);
  const [lastGeneratedAt, setLastGeneratedAt] = useState<string | null>(
    initialStructuredDraft || initialSuggestions.length > 0 ? "Loaded from Athena review" : null
  );
  const [applySummary, setApplySummary] = useState<ApplySuggestionsResponse | null>(null);
  const [applyState, setApplyState] = useState<"idle" | "pending" | "unconfirmed" | "rejected">("idle");
  const [applyError, setApplyError] = useState<string | null>(null);
  const applySession = useRef(createEstimateApplySession<ApplySuggestionsResponse>());
  const applyButton = useRef<HTMLButtonElement>(null);
  const restoreApplyFocus = useRef(false);
  const generationInFlight = useRef(false);
  const reviewContext = useRef<{ projectId: string; estimateId: string } | null>(null);

  useEffect(() => {
    reviewContext.current = { projectId, estimateId };
    return () => { reviewContext.current = null; };
  }, [projectId, estimateId]);

  useEffect(() => {
    if ((applyState !== "unconfirmed" && applyState !== "rejected") || !restoreApplyFocus.current) return;
    restoreApplyFocus.current = false;
    // Restore keyboard recovery only if the user has not focused another control.
    if (document.activeElement === document.body) applyButton.current?.focus();
  }, [applyState]);

  const isCurrentReview = () => reviewContext.current?.projectId === projectId && reviewContext.current?.estimateId === estimateId;
  const [submittedScope, setSubmittedScope] = useState<string | null>(null);

  const reviewStats = useMemo(() => {
    const accepted = suggestions.filter((suggestion) => suggestion.status === "accepted");
    const rejected = suggestions.filter((suggestion) => suggestion.status === "rejected");
    const pending = suggestions.filter((suggestion) => suggestion.status === "pending");
    // Scope lines apply as custom lines with no target to resolve, so an
    // accepted scope line is ready; only accepted package suggestions
    // without a target still need resolution — unless they carry a
    // reference price, in which case they apply as priced custom lines
    // (Dec 9 walkthrough P0) and are ready too.
    const acceptedReady = accepted.filter(
      (suggestion) =>
        suggestion.isScopeLine ||
        suggestion.selectedTarget ||
        (!suggestion.isScopeLine && !suggestion.selectedTarget && (suggestion.unitCost ?? 0) > 0)
    );
    const acceptedNeedsResolution = accepted.filter(
      (suggestion) => !suggestion.isScopeLine && !suggestion.selectedTarget && (suggestion.unitCost ?? 0) <= 0
    );

    return {
      acceptedCount: accepted.length,
      acceptedReadyCount: acceptedReady.length,
      acceptedNeedsResolutionCount: acceptedNeedsResolution.length,
      rejectedCount: rejected.length,
      pendingCount: pending.length,
      averageConfidence:
        suggestions.length === 0
          ? 0
          : suggestions.reduce((sum, suggestion) => sum + suggestion.confidence, 0) / suggestions.length,
    };
  }, [suggestions]);

  const regenerateSuggestions = useMutation({
    mutationFn: async () => {
      return clientFetch<StructuredAIEstimateDraft>(
        `/estimates/${estimateId}/ai-estimator/draft`,
        {
          method: "POST",
          body: JSON.stringify({ scopeOfWork }),
        }
      );
    },
    // Capture the submitted scope verbatim: while a new interpretation is
    // generating, the previous draft is invalidated, so the skeleton must
    // show what was actually submitted, not an edited textarea value.
    onMutate: () => setSubmittedScope(scopeOfWork),
    onSuccess: (payload) => {
      if (!isCurrentReview()) return;
      setStructuredDraft(payload);
      setGenerationSequence((n) => n + 1);
      setSuggestions(payload.lineItems.map(structuredToDraft));
      setKnowledgeMatch(null);
      setScopeOfWork(payload.scopeOfWork);
      setLastGeneratedAt(new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }));
      setApplySummary(null);
      setApplyError(null);
      setApplyState("idle");
    },
    onSettled: () => { generationInFlight.current = false; },
  });

  const searchKnowledge = useMutation({
    mutationFn: async () => {
      if (!searchQuery.trim()) return [];
      const params = new URLSearchParams({
        q: searchQuery.trim(),
        type: searchMode === "assemblies" ? "assembly" : "costItem",
        limit: "8",
      });
      return clientFetch<KnowledgeSearchResult[]>(`/knowledge/search?${params.toString()}`);
    },
    onSuccess: (payload) => {
      setSearchResults(payload);
    },
  });

  const applyAcceptedSuggestions = () => {
    if (generationInFlight.current || !acceptedReadyToApply) return;
    void applySession.current.apply({
      snapshot: snapshotEstimateApply(projectId, estimateId, {
        // Omit generationId so users with billing.write can apply reviewed lines without an owner/admin-only generation-record lookup.
        lineItems: suggestions.map((suggestion) => ({
          draftLineItemId: suggestion.id,
          quantity: suggestion.quantity,
          status: suggestion.status,
          description: suggestion.description,
          targetId: suggestion.selectedTarget?.id,
          targetKind: suggestion.selectedTarget?.kind,
          // Scope lines apply as custom lines in the draft's unit.
          unitOfMeasure: suggestion.isScopeLine ? suggestion.unit : undefined,
          reviewToken: suggestion.originalTargetId === suggestion.selectedTarget?.id && suggestion.originalTargetKind === suggestion.selectedTarget?.kind
            ? structuredDraft?.lineItems.find((line) => line.draftLineItemId === suggestion.id)?.reviewToken ?? undefined
            : undefined,
        })),
      }),
      isCurrent: isCurrentReview,
      isDefinitiveRejection: (error) => error instanceof ClientApiError && isDefinitiveEstimateApplyStatus(error.status),
      send: async (snapshot) => {
        const acknowledgement = await clientFetch<Omit<ApplySuggestionsResponse, "verified">>(`/estimates/${estimateId}/ai-estimator/apply`, {
          method: "POST",
          body: snapshot.body,
        });
        try {
          // Bypass the browser HTTP cache: the apply POST just changed
          // the estimate, and the cached GET would verify against the
          // pre-apply line items (see refreshEstimateQuery in
          // builder.tsx). Fetch the full detail (EstimateLineItem is a
          // SavedEstimateLineIdentity) and write it into the builder's
          // ["estimate", estimateId] query, so reopening the builder
          // within its 30 s staleTime shows the applied lines instead
          // of the pre-apply estimate.
          const estimate = await clientFetch<EstimateDetail>(`/estimates/${estimateId}`, { cache: "no-store" });
          const verified = verifyEstimateApplyAcknowledgement(acknowledgement, snapshot.body, estimate.lineItems);
          queryClient.setQueryData(["estimate", estimateId], estimate);
          return {
            ...acknowledgement,
            verified,
          };
        } catch (error) {
          throw error instanceof EstimateApplyVerificationError
            ? error
            : new EstimateApplyVerificationError("Apply was acknowledged, but the saved line could not be verified.", error);
        }
      },
      onPending: () => {
        restoreApplyFocus.current = document.activeElement === applyButton.current;
        setApplyState("pending");
        setApplyError(null);
        setApplySummary(null);
      },
      onSuccess: (payload) => {
        setApplySummary(payload);
        setApplyState("idle");
      },
      onError: (error) => {
        setApplyError(error instanceof Error ? error.message : "Unable to confirm the Apply response.");
        setApplyState(applySession.current.isLocked ? "unconfirmed" : "rejected");
      },
    });
  };

  const updateSuggestion = (id: string, updater: (current: SuggestionDraft) => SuggestionDraft) => {
    if (applySession.current.isLocked || generationInFlight.current) return;
    setApplyError(null);
    setApplyState("idle");
    setApplySummary(null);
    setSuggestions((current) => current.map((suggestion) => (suggestion.id === id ? updater(suggestion) : suggestion)));
  };

  const acceptedReadyToApply = suggestions.some(
    (suggestion) =>
      suggestion.status === "accepted" &&
      (suggestion.isScopeLine ||
        (suggestion.selectedTarget &&
          suggestion.originalTargetId === suggestion.selectedTarget.id &&
          suggestion.originalTargetKind === suggestion.selectedTarget.kind) ||
        (!suggestion.isScopeLine && !suggestion.selectedTarget && (suggestion.unitCost ?? 0) > 0))
  );
  const reviewLocked = applyState === "pending" || applyState === "unconfirmed" || regenerateSuggestions.isPending;

  // Stable enough for the auto-run effect's dependency list: the mutation
  // callback itself is stable (React Query v5 binds `mutate` to an
  // observer created once), but the result object identity changes with
  // mutation state, so the auto-run effect's ref guard — not this
  // identity — is the once-only guarantee.
  const runReview = useCallback(() => {
    if (applySession.current.isLocked || generationInFlight.current) return;
    generationInFlight.current = true;
    regenerateSuggestions.mutate();
  }, [regenerateSuggestions]);

  // DES-3 slice 3 — auto-run Athena review on landing from onboarding.
  // Fires exactly once: the ref guard survives re-renders (and React
  // StrictMode's double-effect in development), and the guards mirror
  // the manual button — non-empty scope, no draft yet, nothing already
  // generating. The scope guard precedes the once-guard so a blank scope
  // never consumes the single attempt. A failed auto-run surfaces
  // through the existing generation error alert and the manual "Run
  // Athena review" button stays available — the user is never stuck.
  const autoRunAttempted = useRef(false);
  useEffect(() => {
    if (!autoRunReview || autoRunAttempted.current) return;
    if (structuredDraft || !scopeOfWork.trim()) return;
    autoRunAttempted.current = true;
    runReview();
  }, [autoRunReview, structuredDraft, scopeOfWork, runReview]);

  // Revealed boundary: a draft counts as revealed only once its payload
  // has arrived and no newer generation is in flight. While generating,
  // the prior draft is invalidated and the skeleton shows the scope that
  // was actually submitted. Human acknowledgement (accept/apply) stays in
  // the review flow below; this sequence renders the interpretation only.
  // Before any draft exists, the saved scope's re-derived interpretation
  // stands in — same sections, same "Athena understood" box, but no line
  // items and no suggestion state until a real review runs.
  const interpretationPending = regenerateSuggestions.isPending;
  const interpretationDraft = interpretationPending ? null : (structuredDraft ?? initialScopeInterpretation ?? null);

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1.4fr)_minmax(320px,0.6fr)]">
      <fieldset disabled={reviewLocked} className="min-w-0 space-y-6">
        <legend className="sr-only">Scope and suggestion review</legend>
        <Card className="border-border/70 bg-muted/10">
          <CardHeader className="space-y-2">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <CardTitle>Scope of work</CardTitle>
                <CardDescription>Describe the job once, then let Athena draft a reviewed starting point for the estimate team.</CardDescription>
              </div>
              <Badge variant="outline" className="gap-1.5">
                <Sparkles className="size-3.5" />
                Review draft only
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <Textarea
              value={scopeOfWork}
              onChange={(event) => { if (!applySession.current.isLocked && !generationInFlight.current) setScopeOfWork(event.target.value); }}
              aria-label="Scope of work"
              placeholder="Describe the work, materials, constraints, access, demolition, finish details, and anything field notes already confirmed..."
              className="min-h-40 resize-y bg-background/80 text-base"
            />

            <div className="flex flex-wrap gap-2">
              {EXAMPLE_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => { if (!applySession.current.isLocked && !generationInFlight.current) setScopeOfWork(prompt); }}
                  className="rounded-full border border-border/70 bg-background px-3 py-1.5 text-left text-xs text-muted-foreground transition hover:border-primary/40 hover:text-foreground"
                >
                  {prompt}
                </button>
              ))}
            </div>

            <div className="grid gap-3 md:grid-cols-2">
              <div className="rounded-2xl border border-border/70 bg-background/80 p-4">
                <div className="flex items-center gap-2 text-sm font-medium text-foreground">
                  <Mic className="size-4 text-accent-foreground" />
                  Voice note workflow
                </div>
                <p className="mt-2 text-sm text-muted-foreground">
                  Typed scopes work now, and dictated field notes can be pasted into intake transcripts before review.
                </p>
              </div>
              <div className="rounded-2xl border border-dashed border-border/70 bg-background/80 p-4">
                <div className="flex items-center gap-2 text-sm font-medium text-foreground">
                  <Paperclip className="size-4 text-accent-foreground" />
                  Photo context
                </div>
                <p className="mt-2 text-sm text-muted-foreground">
                  Jobsite photos can stay attached to the project record while Athena uses scope and field notes for reviewed suggestions.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-muted-foreground">
                Leave the scope blank if needed. We will fall back to the project scope or the seeded sample scope for validation.
              </p>
              <Button onClick={runReview} disabled={reviewLocked || !scopeOfWork.trim()}>
                {regenerateSuggestions.isPending ? (
                  <>
                    <RefreshCw className="size-4 animate-spin" aria-hidden="true" />
                    Generating…
                  </>
                ) : (
                  <>
                    <WandSparkles className="size-4" />
                    Run Athena review
                  </>
                )}
              </Button>
            </div>
            {regenerateSuggestions.isError ? <p className="text-sm text-destructive" role="alert">{regenerateSuggestions.error instanceof Error ? regenerateSuggestions.error.message : "Unable to generate a structured estimate draft."}</p> : null}
          </CardContent>
        </Card>

        <Card className="border-border/70">
          <CardHeader className="space-y-2">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <CardTitle>Athena review pipeline</CardTitle>
                <CardDescription>
                  Review the detected trade, runtime matches, assumptions, missing inputs, and warnings before anything reaches the estimate. Generated drafts are review-only.
                </CardDescription>
              </div>
              {knowledgeMatch ? <Badge variant={confidenceTone(knowledgeMatch.confidenceScore)}>{knowledgeMatch.confidenceScore}% confidence</Badge> : null}
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {interpretationPending || interpretationDraft ? (
              <div className="space-y-2">
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Interpreted scope</p>
                <ResolveSequence
                  rawInput={interpretationDraft?.scopeOfWork ?? submittedScope ?? scopeOfWork}
                  categories={draftCategories(interpretationPending ? null : structuredDraft)}
                  revealed={interpretationDraft !== null}
                  generationKey={`generation-${generationSequence}`}
                />
              </div>
            ) : null}
            {interpretationDraft?.clarification ? (
              <div className="space-y-2 rounded-lg border border-border p-4">
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent-foreground">Athena understood</p>
                <ScopeClarificationSummary clarification={interpretationDraft.clarification} />
                <Link href={`/projects/${projectId}/estimates/${estimateId}`} className="inline-flex min-h-11 items-center text-sm text-accent-foreground underline underline-offset-4">Review clarification in Scope</Link>
              </div>
            ) : null}
            {structuredDraft ? (
              <div className="space-y-3 rounded-lg border border-primary/20 bg-primary/5 p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={structuredDraft.validation.status === "blocked" ? "destructive" : structuredDraft.validation.status === "needs_review" ? "outline" : "secondary"}>
                    {structuredDraft.validation.status === "ready_for_review" ? "Ready for review" : structuredDraft.validation.status === "needs_review" ? "Needs review" : "Setup required"}
                  </Badge>
                  {structuredDraft.detectedTrade ? <span className="text-sm text-muted-foreground">Detected trade: {structuredDraft.detectedTrade}</span> : null}
                  <span className="text-sm text-muted-foreground">{structuredDraft.confidenceScore}% confidence</span>
                </div>
                {structuredDraft.followUpQuestions && structuredDraft.followUpQuestions.length > 0 ? (
                  <div className="space-y-2 rounded-lg border border-warning/40 bg-warning/5 p-3" aria-label="Athena follow-up questions">
                    <p className="text-sm font-medium text-foreground">Athena asks first — quantities are not final until these are answered:</p>
                    {structuredDraft.followUpQuestions.map((followUp) => (
                      <div key={followUp.questionKey} className="text-sm">
                        <span className="font-medium text-foreground">{followUp.question}</span>{" "}
                        <span className="text-muted-foreground">{followUp.reason}</span>
                      </div>
                    ))}
                  </div>
                ) : null}
                {[...structuredDraft.validation.missingInformation, ...structuredDraft.validation.warnings].slice(0, 5).map((warning) => (
                  <p key={warning} className="flex items-start gap-2 text-sm text-muted-foreground"><AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />{warning}</p>
                ))}
              </div>
            ) : knowledgeMatch ? (
              <KnowledgeMatchPanel match={knowledgeMatch} />
            ) : (
              <div className="rounded-lg border border-dashed border-border/70 bg-muted/10 px-4 py-8 text-sm text-muted-foreground">
                Run the assist flow to see trade detection, matched assemblies, matched cost items, and estimator warnings.
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="border-border/70">
          <CardHeader className="space-y-2">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <CardTitle>Human review</CardTitle>
                <CardDescription>Accept, reject, or edit every suggestion. Nothing is committed until you explicitly apply accepted items.</CardDescription>
              </div>
              <div className="flex flex-wrap gap-2 text-xs">
                <Badge variant="outline">{suggestions.length} suggested</Badge>
                <Badge variant="secondary">{reviewStats.acceptedCount} accepted</Badge>
                <Badge variant="outline">{reviewStats.pendingCount} pending</Badge>
                <Badge variant="destructive">{reviewStats.rejectedCount} rejected</Badge>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {suggestions.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border/70 bg-muted/10 px-4 py-8 text-sm text-muted-foreground">
                No review draft yet. Run Athena review to build a contractor-facing draft from the scope.
              </div>
            ) : (
              suggestions.map((suggestion) => (
                <SuggestionCard
                  key={suggestion.id}
                  suggestion={suggestion}
                  onChange={(next) => updateSuggestion(suggestion.id, () => next)}
                  onAccept={() => updateSuggestion(suggestion.id, (current) => ({ ...current, status: "accepted" }))}
                  onReject={() => updateSuggestion(suggestion.id, (current) => ({ ...current, status: "rejected" }))}
                />
              ))
            )}
          </CardContent>
        </Card>
      </fieldset>

      <div className="space-y-6 xl:sticky xl:top-20 xl:self-start">
        <Card className="border-border/70 bg-muted/10">
          <CardHeader>
            <CardTitle>Estimate builder handoff</CardTitle>
            <CardDescription>Accepted suggestions flow into the existing Estimate Engine write path only after review.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-1">
              <SummaryTile label="Accepted and ready" value={String(reviewStats.acceptedReadyCount)} />
              <SummaryTile label="Needs target resolution" value={String(reviewStats.acceptedNeedsResolutionCount)} />
              <SummaryTile label="Average confidence" value={`${Math.round(reviewStats.averageConfidence)}%`} />
              <SummaryTile label="Last generated" value={lastGeneratedAt ?? "Ready"} />
            </div>

            <Button ref={applyButton} type="button" className="min-h-11 w-full" onClick={applyAcceptedSuggestions} disabled={applyState === "pending" || regenerateSuggestions.isPending || !acceptedReadyToApply}>
              {applyState === "pending" ? "Applying accepted suggestions…" : applyState === "unconfirmed" ? "Retry unchanged review" : `Add ${reviewStats.acceptedReadyCount} accepted suggestion${reviewStats.acceptedReadyCount === 1 ? "" : "s"} to estimate`}
            </Button>

            {applyState === "unconfirmed" || applyState === "rejected" ? (
              <p className="text-sm text-destructive" role="alert">
                {applyError}{applyState === "unconfirmed"
                  ? " Apply was not confirmed. Keep this review unchanged when retrying. Check Items before editing."
                  : " Apply was rejected. Correct the review and try again."}
              </p>
            ) : null}

            {applyState !== "idle" || applySummary ? (
              <Link href={`/projects/${projectId}/estimates/${estimateId}`} className={cn(buttonVariants({ variant: "outline" }), "min-h-11")}>
                Check saved Items
              </Link>
            ) : null}

            <p className="text-sm text-muted-foreground">
              Accepted scope lines are added as custom lines (price them in the estimate builder). Resolved suggestions are added as estimate line items through the existing engine. Suggestions priced from reference data are added as priced custom lines — confirm the price before quoting. Unresolved suggestions with no price stay review-only until you map them manually.
            </p>

            {applySummary ? (
              <div className="rounded-2xl border border-border/70 bg-background/80 p-4">
                <div className="text-sm font-medium text-foreground">Saved line verification</div>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <SummaryTile label="Saved & verified" value={String(applySummary.verified.length)} />
                  <SummaryTile label="Review only" value={String(applySummary.skipped.filter((entry) => !entry.lineItemId).length)} />
                </div>
                {applySummary.verified.length > 0 ? (
                  <ul aria-label="Verified saved estimate lines" className="mt-3 space-y-2">
                    {applySummary.verified.map((line) => (
                      <li key={line.lineItemId} className="rounded-lg border border-emerald-600/50 bg-emerald-50/50 px-3 py-2 text-sm dark:bg-emerald-950/20">
                        <div className="font-medium text-foreground">{line.description}</div>
                        <div className="text-muted-foreground">{line.quantity} {line.unitOfMeasure} · {line.targetKind === null ? "saved as a custom line from your scope" : `saved line matched the reviewed ${line.targetKind === "assembly" ? "assembly" : "cost item"}`}</div>
                      </li>
                    ))}
                  </ul>
                ) : null}
                {applySummary.skipped.length > 0 ? (
                  <div className="mt-3 space-y-2">
                    {applySummary.skipped.slice(0, 4).map((entry) => (
                      <div key={`${entry.draftLineItemId}-${entry.status}`} className="rounded-lg border border-border/60 bg-muted/20 px-3 py-2 text-sm text-muted-foreground">
                        <span className="font-medium text-foreground">{entry.draftLineItemId}</span>
                        <span> · {entry.reason}</span>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
          </CardContent>
        </Card>

        <Card className="border-border/70 bg-muted/10">
          <CardHeader>
            <CardTitle>Knowledge Engine runtime</CardTitle>
            <CardDescription>Read-only runtime data loaded straight from the migrated package files.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {initialKnowledgeStats ? (
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-1">
                <SummaryTile label="Assemblies" value={String(initialKnowledgeStats.assembliesCount)} />
                <SummaryTile label="Cost items" value={String(initialKnowledgeStats.costItemsCount)} />
                <SummaryTile label="Trades" value={String(initialKnowledgeStats.tradesCount)} />
                <SummaryTile label="Schemas" value={String(initialKnowledgeStats.schemaCount)} />
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">Knowledge runtime metadata is unavailable for this session.</p>
            )}
            <div className="rounded-xl border border-border/70 bg-background/80 p-4">
              <div className="flex items-center gap-2 text-sm font-medium text-foreground">
                <Layers3 className="size-4 text-accent-foreground" />
                Read-only bridge
              </div>
              <p className="mt-2 text-sm text-muted-foreground">
                This runtime loads exports, knowledge notes, and schemas without inventing prices or bypassing the estimate engine.
              </p>
            </div>
          </CardContent>
        </Card>

        <Card className="border-border/70">
          <CardHeader>
            <CardTitle>Trade list</CardTitle>
            <CardDescription>Current migrated trade coverage from the Knowledge Engine.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap gap-2">
              {initialKnowledgeTrades.slice(0, 12).map((trade) => (
                <Badge key={trade.id} variant="outline" className="px-3 py-1">
                  {trade.name} · {trade.coverage}
                </Badge>
              ))}
            </div>
            <p className="text-sm text-muted-foreground">
              Showing {Math.min(initialKnowledgeTrades.length, 12)} of {initialKnowledgeTrades.length} runtime trades.
            </p>
          </CardContent>
        </Card>

        <Card className="border-border/70">
          <CardHeader>
            <CardTitle>Knowledge search</CardTitle>
            <CardDescription>Inspect read-only runtime matches while you review the draft.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex gap-2">
              <Button type="button" variant={searchMode === "assemblies" ? "default" : "outline"} onClick={() => setSearchMode("assemblies")}>
                Assemblies
              </Button>
              <Button type="button" variant={searchMode === "cost-items" ? "default" : "outline"} onClick={() => setSearchMode("cost-items")}>
                Cost items
              </Button>
            </div>
            <div className="flex gap-2">
              <Input
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                aria-label={`Search ${searchMode === "assemblies" ? "assemblies" : "cost items"}`}
                placeholder={`Search ${searchMode === "assemblies" ? "assemblies" : "cost items"}...`}
              />
              <Button type="button" variant="outline" onClick={() => searchKnowledge.mutate()} disabled={!searchQuery.trim() || searchKnowledge.isPending}>
                {searchKnowledge.isPending ? <RefreshCw className="size-4 animate-spin" aria-hidden="true" /> : <Search className="size-4" />}
                Search
              </Button>
            </div>
            <SearchResultsList results={searchResults} emptyLabel="Run a knowledge search to inspect read-only matches." />
          </CardContent>
        </Card>

        <Card className="border-border/70">
          <CardHeader>
            <CardTitle>Next step</CardTitle>
            <CardDescription>Jump back into the builder after the reviewed handoff.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <Link href={`/projects/${projectId}/estimates/${estimateId}`} className={cn(buttonVariants({ variant: "outline" }), "justify-start")}>
              Open estimate builder
            </Link>
            <p className="text-sm text-muted-foreground">
              Athena helps with scope understanding and selection only. Pricing still comes exclusively from the estimate engine.
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function SuggestionCard({
  suggestion,
  onChange,
  onAccept,
  onReject,
}: {
  suggestion: SuggestionDraft;
  onChange: (next: SuggestionDraft) => void;
  onAccept: () => void;
  onReject: () => void;
}) {
  const [targetSearchMode, setTargetSearchMode] = useState<"assembly" | "costItem">(
    // Scope lines have no costbook target; the search tab is only for
    // mapping one manually, so it defaults to assemblies for them.
    suggestion.selectedTarget?.kind ?? (suggestion.kind === "scope" ? "assembly" : suggestion.kind)
  );
  const [targetSearchQuery, setTargetSearchQuery] = useState("");
  const [targetSearchResults, setTargetSearchResults] = useState<EstimateTargetOption[]>([]);
  // Reference rows the estimate-database search surfaced but the picker
  // cannot commit as targets (Dec 9 walkthrough P0): the server returns
  // them, the picker filters them out, and the user saw an empty list for
  // "garage door wall switch" with no explanation. The count is shown so
  // the search no longer reads as broken.
  const [targetSearchReferenceCount, setTargetSearchReferenceCount] = useState(0);

  const searchTargets = useMutation({
    mutationFn: async () => {
      if (!targetSearchQuery.trim()) return { rows: [], referenceCount: 0 };
      const path =
        targetSearchMode === "assembly"
          ? `/assemblies/search?q=${encodeURIComponent(targetSearchQuery.trim())}`
          : `/cost-database/cost-items/search?q=${encodeURIComponent(targetSearchQuery.trim())}`;

      const rows = await clientFetch<Array<{ id: string; name: string; code: string; unitOfMeasure: string; source?: "organization" | "knowledge-reference" }>>(path);
      // A suggestion target must be a real catalog row: reference rows
      // carry `knowledge:` ids with no DB row behind them and can never be
      // committed to an estimate.
      return {
        rows: rows.filter((row) => row.source !== "knowledge-reference").map((row) => ({
          id: row.id,
          kind: targetSearchMode,
          code: row.code,
          name: row.name,
          unitOfMeasure: row.unitOfMeasure,
        })),
        referenceCount: rows.filter((row) => row.source === "knowledge-reference").length,
      };
    },
    onSuccess: (payload) => {
      setTargetSearchResults(payload.rows);
      setTargetSearchReferenceCount(payload.referenceCount);
    },
  });

  const statusTone =
    suggestion.status === "accepted"
      ? "border-success/30 bg-success/5"
      : suggestion.status === "rejected"
        ? "border-destructive/30 bg-destructive/5"
        : "border-border/70 bg-background/80";

  return (
    <div className={cn("rounded-2xl border p-4 shadow-(--elev-1) transition-colors", statusTone)}>
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            {suggestion.isScopeLine ? (
              <Badge variant="secondary">From your scope</Badge>
            ) : (
              <Badge variant="outline">{suggestion.kind === "assembly" ? "Assembly suggestion" : "Cost item suggestion"}</Badge>
            )}
            <Badge variant={confidenceTone(suggestion.confidence)}>{suggestion.confidence}% confidence</Badge>
            <ProvenanceBadge status={suggestion.provenanceStatus} />
            <span className="text-xs uppercase tracking-[0.2em] text-muted-foreground">{suggestion.code}</span>
          </div>
          <div className="space-y-2">
            <Input
              value={suggestion.title}
              onChange={(event) => onChange({ ...suggestion, title: event.target.value, description: event.target.value })}
              aria-label="Suggestion title"
            />
            <p className="max-w-2xl text-sm text-muted-foreground">{suggestion.rationale}</p>
            <ProvenanceSourceNote detail={suggestion.provenanceDetail} />
          </div>
        </div>

        <div className="flex items-center gap-2 self-start rounded-full border border-border/70 bg-background/90 px-3 py-1 text-xs text-muted-foreground">
          <span className="font-medium text-foreground">
            {suggestion.status === "accepted" ? "Accepted" : suggestion.status === "rejected" ? "Rejected" : "Ready to review"}
          </span>
        </div>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-border/70 bg-background/90 p-4">
          <div className="text-xs uppercase tracking-[0.2em] text-muted-foreground">Estimator edits</div>
          <div className="mt-3 grid gap-3 sm:grid-cols-[140px_minmax(0,1fr)] sm:items-end">
            <div className="space-y-2">
              <div className="text-sm font-medium text-foreground">Quantity</div>
              <Input
                type="number"
                aria-label="Suggestion quantity"
                min="0.1"
                step="0.1"
                value={suggestion.quantity}
                onChange={(event) =>
                  onChange({
                    ...suggestion,
                    quantity: Math.max(0.1, Number(event.target.value || 0.1)),
                  })
                }
              />
            </div>
            <div className="space-y-2">
              <div className="text-sm font-medium text-foreground">Estimate description</div>
              <Input
                value={suggestion.description}
                onChange={(event) => onChange({ ...suggestion, description: event.target.value })}
                aria-label="Estimate description"
              />
            </div>
          </div>
          <div className="mt-3 text-sm text-muted-foreground">
            Suggested quantity {formatQuantity(suggestion.quantity)} {suggestion.unit}
          </div>
          {(() => {
            // Recalculates on quantity edit and on target swap: the
            // swapped item's unit drives waste default + rounding.
            const mathUnit = suggestion.selectedTarget?.unitOfMeasure ?? suggestion.unit;
            const math = computeQuantityMath(suggestion.quantity, mathUnit);
            return (
              <div className="mt-3 space-y-1 rounded-lg border border-border/60 bg-muted/20 p-3 text-sm" aria-label="Quantity waste math">
                <div className="font-medium text-foreground">Quantity math</div>
                {math.steps.map((step) => (
                  <div key={step} className="text-muted-foreground">{step}</div>
                ))}
                <div className="text-muted-foreground">
                  Purchase quantity with waste: {formatQuantity(math.totalQuantity)} {math.unit}. The estimate line keeps the base quantity until you edit it.
                </div>
              </div>
            );
          })()}
          {!suggestion.isScopeLine && (suggestion.unitCost ?? 0) > 0 ? (
            suggestion.selectedTarget ? (
              <div className="mt-1 text-sm text-muted-foreground">
                Target price {formatCurrency(suggestion.unitCost ?? 0)} / {suggestion.unit}
              </div>
            ) : (
              <div className="mt-1 text-sm text-muted-foreground">
                Reference price {formatCurrency(suggestion.unitCost ?? 0)} / {suggestion.unit} ·{" "}
                {suggestion.provenanceStatus === "documented"
                  ? "documented reference rate — applies as a priced custom line"
                  : "unverified reference data — confirm before quoting; applies as a priced custom line"}
              </div>
            )
          ) : null}
        </div>

        <div className="rounded-xl border border-border/70 bg-background/90 p-4">
          <div className="flex items-center gap-2 text-xs uppercase tracking-[0.2em] text-muted-foreground">
            <Lightbulb className="size-3.5" />
            Estimate target
          </div>
          {suggestion.selectedTarget ? (
            <div className="mt-3 rounded-xl border border-success/30 bg-success/5 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="secondary">{suggestion.selectedTarget.kind === "assembly" ? "Assembly" : "Cost item"}</Badge>
                {suggestion.selectedTarget.matchScore != null ? <Badge variant="outline">{suggestion.selectedTarget.matchScore}% match</Badge> : null}
                {suggestion.selectedTarget.matchMethod ? <Badge variant="outline">{matchMethodLabel(suggestion.selectedTarget.matchMethod)}</Badge> : null}
              </div>
              <div className="mt-2 text-sm font-medium text-foreground">{suggestion.selectedTarget.name}</div>
              <div className="mt-1 text-sm text-muted-foreground">
                {suggestion.selectedTarget.code} · {suggestion.selectedTarget.unitOfMeasure}
              </div>
            </div>
          ) : (
            <div className="mt-3 rounded-xl border border-dashed border-border/70 bg-muted/10 p-3 text-sm text-muted-foreground">
              {suggestion.resolution.reason}
            </div>
          )}

          <div className="mt-4 space-y-3">
            <div className="flex gap-2">
              <Button type="button" variant={targetSearchMode === "assembly" ? "default" : "outline"} onClick={() => setTargetSearchMode("assembly")}>
                Assembly
              </Button>
              <Button type="button" variant={targetSearchMode === "costItem" ? "default" : "outline"} onClick={() => setTargetSearchMode("costItem")}>
                Cost item
              </Button>
            </div>
            <div className="flex gap-2">
              <Input
                value={targetSearchQuery}
                onChange={(event) => setTargetSearchQuery(event.target.value)}
                aria-label={`Search ${targetSearchMode === "assembly" ? "assemblies" : "cost items"} in the estimate database`}
                placeholder={`Search ${targetSearchMode === "assembly" ? "assemblies" : "cost items"} in the estimate database`}
              />
              <Button type="button" variant="outline" aria-label="Search estimate database" onClick={() => searchTargets.mutate()} disabled={!targetSearchQuery.trim() || searchTargets.isPending}>
                {searchTargets.isPending ? <RefreshCw className="size-4 animate-spin" aria-hidden="true" /> : <Search className="size-4" />}
              </Button>
            </div>
            {targetSearchResults.length > 0 ? (
              <div className="space-y-2">
                {targetSearchResults.slice(0, 5).map((result) => (
                  <button
                    key={result.id}
                    type="button"
                    onClick={() => onChange({ ...suggestion, selectedTarget: result })}
                    className="w-full rounded-lg border border-border/60 bg-muted/20 px-3 py-2 text-left transition hover:border-primary/40 hover:bg-muted/40"
                  >
                    <div className="text-sm font-medium text-foreground">{result.name}</div>
                    <div className="text-sm text-muted-foreground">
                      {result.code} · {result.unitOfMeasure}
                    </div>
                  </button>
                ))}
              </div>
            ) : null}
            {targetSearchReferenceCount > 0 ? (
              <p className="text-sm text-muted-foreground">
                {targetSearchReferenceCount} reference match{targetSearchReferenceCount === 1 ? "" : "es"} found in the
                Knowledge Engine — install {targetSearchReferenceCount === 1 ? "it" : "them"} into your costbook to use{" "}
                {targetSearchReferenceCount === 1 ? "it" : "them"} as a target.
              </p>
            ) : null}
          </div>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        <Button type="button" onClick={onAccept} variant={suggestion.status === "accepted" ? "default" : "outline"}>
          <Check className="size-4" />
          Accept
        </Button>
        <Button type="button" onClick={onReject} variant={suggestion.status === "rejected" ? "destructive" : "ghost"}>
          <X className="size-4" />
          Reject
        </Button>
        <Button type="button" variant="ghost" onClick={() => onChange({ ...suggestion, status: "pending" })}>
          Reset
        </Button>
      </div>
    </div>
  );
}

function SummaryTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-border/70 bg-background/80 p-4">
      <div className="text-xs uppercase tracking-[0.2em] text-muted-foreground">{label}</div>
      <div className="mt-2 text-lg font-semibold text-foreground">{value}</div>
    </div>
  );
}

function KnowledgeMatchPanel({ match }: { match: KnowledgeScopeMatch }) {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <Badge variant="outline">Trade: {match.detectedTrade ?? "Needs review"}</Badge>
        <Badge variant={confidenceTone(match.confidenceScore)}>{match.confidenceScore}% confidence</Badge>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <MatchList title="Matched assemblies" results={match.matchedAssemblies} />
        <MatchList title="Matched cost items" results={match.matchedCostItems} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <InfoList title="Assumptions" items={match.assumptions} emptyLabel="No explicit runtime assumptions were generated." />
        <InfoList title="Missing inputs" items={match.missingInformation} emptyLabel="No obvious missing inputs were detected." />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <InfoList
          title="Review warnings"
          items={match.reviewWarnings}
          emptyLabel="No extra review warnings were generated."
          icon={<AlertTriangle className="size-4 text-warning" />}
        />
        <InfoList title="Rationale" items={match.rationale} emptyLabel="No rationale available." />
      </div>
    </div>
  );
}

function MatchList({ title, results }: { title: string; results: KnowledgeSearchResult[] }) {
  return (
    <div className="rounded-xl border border-border/70 bg-background/80 p-4">
      <div className="text-sm font-medium text-foreground">{title}</div>
      <div className="mt-3 space-y-3">
        {results.length === 0 ? (
          <p className="text-sm text-muted-foreground">No matches found.</p>
        ) : (
          results.map((result) => {
            const provenanceStatus = readProvenanceStatus(result.metadata);
            return (
              <div key={result.id} className="rounded-lg border border-border/60 bg-muted/20 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-foreground">{result.name}</span>
                  <Badge variant="outline">{result.confidence}%</Badge>
                  {provenanceStatus ? <ProvenanceBadge status={provenanceStatus} /> : null}
                </div>
                <p className="mt-1 text-sm text-muted-foreground">{result.rationale}</p>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

function InfoList({
  title,
  items,
  emptyLabel,
  icon,
}: {
  title: string;
  items: string[];
  emptyLabel: string;
  icon?: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-border/70 bg-background/80 p-4">
      <div className="flex items-center gap-2 text-sm font-medium text-foreground">
        {icon}
        {title}
      </div>
      <div className="mt-3 space-y-2">
        {items.length === 0 ? (
          <p className="text-sm text-muted-foreground">{emptyLabel}</p>
        ) : (
          items.map((item) => (
            <p key={item} className="text-sm text-muted-foreground">
              {item}
            </p>
          ))
        )}
      </div>
    </div>
  );
}

function SearchResultsList({ results, emptyLabel }: { results: KnowledgeSearchResult[]; emptyLabel: string }) {
  if (results.length === 0) {
    return <p className="text-sm text-muted-foreground">{emptyLabel}</p>;
  }

  return (
    <div className="space-y-3">
      {results.map((result) => {
        const provenanceStatus = readProvenanceStatus(result.metadata);
        return (
          <div key={result.id} className="rounded-lg border border-border/60 bg-muted/20 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium text-foreground">{result.name}</span>
              <Badge variant="outline">{result.type === "assembly" ? "Assembly" : "Cost item"}</Badge>
              <Badge variant={confidenceTone(result.confidence)}>{result.confidence}%</Badge>
              {provenanceStatus ? <ProvenanceBadge status={provenanceStatus} /> : null}
            </div>
            <p className="mt-1 text-sm text-muted-foreground">{result.rationale}</p>
          </div>
        );
      })}
    </div>
  );
}

function formatQuantity(value: number) {
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 }).format(value);
}

function formatCurrency(value: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value);
}


