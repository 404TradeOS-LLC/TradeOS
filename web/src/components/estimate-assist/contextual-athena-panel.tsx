"use client";

import { useState } from "react";
import Link from "next/link";
import { AlertTriangle, Check, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { clientFetch } from "@/lib/clientApi";
import { isEstimateScopeReviewCurrent, type EstimateScopeReview } from "@/lib/estimate-scope-review";

interface ContextualSuggestion {
  id: string;
  kind: "assembly" | "costItem" | "scope";
  code: string;
  title: string;
  rationale: string;
  quantity: number;
  unit: string;
  confidence: number;
  provenanceStatus: "documented" | "unverified-legacy" | "placeholder";
  resolution: {
    target: { id: string; kind: "assembly" | "costItem"; name: string; code: string; unitOfMeasure: string } | null;
    reason: string;
  };
  /**
   * "scope-parse" lines are the contractor's own described items (beta
   * item #4): no costbook target, no price yet — they add as $0 custom
   * lines. Absent on suggestions produced before the scope-lines slice.
   */
  source?: "knowledge-runtime" | "scope-parse";
  /** Human-review notes, e.g. a quantity that defaulted to 1. */
  reviewWarnings?: string[];
}

interface SuggestionsResponse {
  suggestions: ContextualSuggestion[];
}

export function ContextualAthenaPanel({
  estimateId,
  scopeOfWork,
  projectId,
  isDraft,
  headingId = "contextual-athena-heading",
  onAdded,
  currentTotalMinor,
  onOpenFullReview,
  fullReviewPending = false,
}: {
  estimateId: string;
  scopeOfWork: string;
  projectId: string;
  isDraft: boolean;
  headingId?: string;
  onAdded?: (reason?: string, previousTotalMinor?: number | null) => void;
  currentTotalMinor?: number | null;
  onOpenFullReview?: () => void;
  fullReviewPending?: boolean;
}) {
  const [suggestions, setSuggestions] = useState<ContextualSuggestion[]>([]);
  const [state, setState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [error, setError] = useState<string | null>(null);
  const [addingId, setAddingId] = useState<string | null>(null);
  const [addedIds, setAddedIds] = useState<Set<string>>(new Set());
  const [reviewedScope, setReviewedScope] = useState<EstimateScopeReview | null>(null);
  const currentScope = { projectId, estimateId, scope: scopeOfWork.trim() };
  const reviewIsCurrent = isEstimateScopeReviewCurrent(reviewedScope, currentScope);
  const canApplySuggestions = isDraft && state === "ready" && reviewIsCurrent && addingId === null;

  async function addSuggestion(suggestion: ContextualSuggestion) {
    const isScopeLine = suggestion.source === "scope-parse";
    const target = suggestion.resolution.target;
    if (!canApplySuggestions || addedIds.has(suggestion.id)) return;
    if (!isScopeLine && !target) return;
    // Capture the pre-write total before the add runs: a refresh that
    // lands before the write resolves would otherwise snapshot the new
    // total as the previous total.
    const previousTotalMinor = currentTotalMinor ?? null;
    setAddingId(suggestion.id);
    setError(null);
    try {
      // Scope lines have no costbook target: they add as $0 custom lines
      // (description + unit + unit cost are all required for a custom
      // line), priced in the builder afterwards. Targeted suggestions
      // keep the existing catalog-item add.
      let requestBody: Record<string, unknown>;
      if (isScopeLine) {
        requestBody = {
          description: suggestion.title,
          quantity: suggestion.quantity,
          unitOfMeasure: suggestion.unit,
          unitCost: 0,
          section: "Athena suggestions",
          sourceKey: `athena:suggestion-scope:${suggestion.id}`,
        };
      } else if (target) {
        requestBody = {
          [suggestion.kind === "assembly" ? "assemblyId" : "costItemId"]: target.id,
          quantity: suggestion.quantity,
          section: "Athena suggestions",
          sourceKey: `athena:suggestion:${suggestion.id}`,
        };
      } else {
        return;
      }
      await clientFetch(`/estimates/${estimateId}/line-items`, {
        method: "POST",
        body: JSON.stringify(requestBody),
      });
      setAddedIds((current) => new Set(current).add(suggestion.id));
      // Each add carries its own repricing reason (adapter 2 contract):
      // a scope line is a custom line priced later in the builder.
      if (isScopeLine) {
        onAdded?.("Scope line added as a custom line — add a unit price in the builder", previousTotalMinor);
      } else {
        onAdded?.("Athena suggestion added", previousTotalMinor);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Athena suggestion could not be added.");
    } finally {
      setAddingId(null);
    }
  }

  async function askAthena() {
    if (!scopeOfWork.trim() || state === "loading" || addingId !== null) return;
    const reviewRequest = { projectId, estimateId, scope: scopeOfWork.trim() };
    setState("loading");
    setError(null);
    try {
      const response = await clientFetch<SuggestionsResponse>(`/estimates/${estimateId}/ai-suggestions`, {
        method: "POST",
        body: JSON.stringify({ scopeOfWork: reviewRequest.scope }),
      });
      setSuggestions(response.suggestions ?? []);
      setReviewedScope(reviewRequest);
      setState("ready");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Athena could not review this scope.");
      setState("error");
    }
  }

  return (
    <section className="border border-primary/30 bg-primary/5 p-4" aria-labelledby={headingId}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2">
          <Sparkles className="mt-0.5 size-4 shrink-0 text-accent-foreground" aria-hidden="true" />
          <div>
            <h2 id={headingId} className="font-semibold text-foreground">Athena context</h2>
            <p className="mt-1 text-sm text-muted-foreground">Suggest assemblies and Costbook matches from this scope. Nothing is added until you review it.</p>
          </div>
        </div>
        <Button type="button" size="sm" onClick={askAthena} disabled={state === "loading" || addingId !== null || !scopeOfWork.trim()}>
          {state === "loading" ? "Reviewing…" : state === "ready" ? "Refresh" : "Ask Athena"}
        </Button>
      </div>

      {!scopeOfWork.trim() ? <p className="mt-3 text-sm text-muted-foreground">Add a short scope to unlock suggestions.</p> : null}

      {reviewedScope && !reviewIsCurrent ? (
        <p className="mt-3 text-sm text-warning" role="status">
          The scope or estimate changed. Ask Athena again before adding these suggestions.
        </p>
      ) : null}

      {error ? (
        <p className="mt-3 flex items-start gap-2 text-sm text-destructive" role="alert">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          {error}
        </p>
      ) : null}

      {state === "ready" && reviewIsCurrent && suggestions.length === 0 ? <p className="mt-3 text-sm text-muted-foreground">No confident Costbook matches yet. Review the scope or add a custom line.</p> : null}

      {suggestions.length > 0 ? (
        <div className="mt-4 divide-y divide-primary/20 border-t border-primary/20">
          {suggestions.slice(0, 4).map((suggestion) => {
            const isScopeLine = suggestion.source === "scope-parse";
            const setupRequired = suggestion.kind === "assembly" && !suggestion.resolution.target;
            return (
              <div key={suggestion.id} className="space-y-2 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-foreground">{suggestion.title}</span>
                  <Badge variant="outline">{isScopeLine ? "Scope" : suggestion.kind === "assembly" ? "Assembly" : "Cost item"}</Badge>
                  <Badge variant="outline">{suggestion.confidence}%</Badge>
                </div>
                <p className="text-sm text-muted-foreground">{suggestion.rationale}</p>
                {suggestion.reviewWarnings?.map((warning) => (
                  <p key={warning} className="text-xs text-warning" role="status">{warning}</p>
                ))}
                <div className={cn("text-xs", setupRequired ? "text-warning" : "text-muted-foreground")}>
                  {setupRequired ? "Assembly available — setup required." : suggestion.resolution.target ? `Matched to ${suggestion.resolution.target.name} · ${suggestion.resolution.target.code}` : suggestion.resolution.reason}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <p className="text-xs text-muted-foreground">{suggestion.quantity} {suggestion.unit} suggested · review before adding</p>
                  {isDraft && (isScopeLine || suggestion.resolution.target) ? (
                    <Button
                      type="button"
                      size="sm"
                      variant={addedIds.has(suggestion.id) ? "outline" : "secondary"}
                      onClick={() => addSuggestion(suggestion)}
                      disabled={!canApplySuggestions || addedIds.has(suggestion.id)}
                    >
                      {addedIds.has(suggestion.id) ? <><Check className="size-4" aria-hidden="true" />Added</> : addingId === suggestion.id ? "Adding…" : "Add to estimate"}
                    </Button>
                  ) : null}
                </div>
                {suggestion.provenanceStatus === "placeholder" ? <p className="text-xs text-warning">Pricing evidence is placeholder data; verify before applying.</p> : suggestion.provenanceStatus === "unverified-legacy" ? <p className="text-xs text-warning">Unverified pricing — confirm the Costbook source before applying.</p> : null}
              </div>
            );
          })}
        </div>
      ) : null}

      {onOpenFullReview ? (
        <Button type="button" variant="link" className="mt-3 h-auto min-h-11 justify-start whitespace-normal p-0 text-left" onClick={onOpenFullReview} disabled={fullReviewPending || addingId !== null}>
          {fullReviewPending ? "Saving scope…" : "Open full review workspace →"}
        </Button>
      ) : (
        <Link href={`/projects/${projectId}/estimates/${estimateId}/assist`} className="mt-3 inline-flex min-h-11 items-center text-sm font-medium text-accent-foreground underline-offset-4 hover:underline">
          Open full review workspace →
        </Link>
      )}
    </section>
  );
}
