"use client";

import Link from "next/link";
import { ShieldCheck, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * Lane F stack 3 — one Athena pipeline in the builder.
 *
 * This panel used to run a second, legacy pipeline (`POST
 * /ai-suggestions` + one-at-a-time adds, including $0 scope lines)
 * beside the structured Athena Estimate Review (`ai-estimator/draft`
 * + reviewed `ai-estimator/apply`). Two pipelines over the same scope
 * produced different lines and different pricing outcomes.
 *
 * The builder aside is now a launcher/status surface only: the
 * structured review workspace is the single pipeline. Nothing is
 * generated or added from here, so the D2 rule (unverified reference
 * pricing stays labelled "confirm before quoting" and is reviewed
 * before it can enter a customer estimate) and the review-first
 * apply gates live in exactly one place and are not weakened.
 */
export function ContextualAthenaPanel({
  estimateId,
  scopeOfWork,
  projectId,
  isDraft,
  headingId = "contextual-athena-heading",
  onOpenFullReview,
  fullReviewPending = false,
}: {
  estimateId: string;
  scopeOfWork: string;
  projectId: string;
  isDraft: boolean;
  headingId?: string;
  onOpenFullReview?: () => void;
  fullReviewPending?: boolean;
}) {
  const hasScope = scopeOfWork.trim().length > 0;
  const assistHref = `/projects/${projectId}/estimates/${estimateId}/assist`;

  return (
    <section className="border border-primary/30 bg-primary/5 p-4" aria-labelledby={headingId}>
      <div className="flex items-start gap-2">
        <Sparkles className="mt-0.5 size-4 shrink-0 text-accent-foreground" aria-hidden="true" />
        <div>
          <h2 id={headingId} className="font-semibold text-foreground">Athena Estimate Review</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            One review workspace drafts lines from this scope — assemblies, Costbook
            matches, and your own scope items. You accept, edit, or reject each line
            before anything is added.
          </p>
        </div>
      </div>

      <p className="mt-3 text-sm text-muted-foreground" role="status">
        {!hasScope
          ? "Add a short scope to unlock the review."
          : isDraft
            ? "Scope ready. Opening the review saves the scope, then Athena drafts from it."
            : "This estimate is no longer a draft, so Athena cannot add lines. The review stays available to inspect."}
      </p>

      <p className="mt-3 flex items-start gap-2 text-xs text-muted-foreground">
        <ShieldCheck className="mt-0.5 size-4 shrink-0 text-accent-foreground" aria-hidden="true" />
        <span>
          Unverified reference pricing stays labelled “unverified — reference data,
          confirm before quoting” in the review and never enters the estimate
          without your explicit accept.
        </span>
      </p>

      {onOpenFullReview ? (
        <Button
          type="button"
          className="mt-4 min-h-11 w-full"
          onClick={onOpenFullReview}
          disabled={fullReviewPending || !hasScope}
        >
          {fullReviewPending ? "Saving scope…" : "Open Athena Estimate Review"}
        </Button>
      ) : (
        <Link
          href={assistHref}
          aria-disabled={!hasScope}
          className="mt-4 inline-flex min-h-11 w-full items-center justify-center bg-primary px-4 text-sm font-medium text-primary-foreground underline-offset-4 hover:underline"
        >
          Open Athena Estimate Review
        </Link>
      )}
    </section>
  );
}
