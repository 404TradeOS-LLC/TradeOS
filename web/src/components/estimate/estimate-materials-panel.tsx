"use client";

import { useQuery } from "@tanstack/react-query";
import { clientFetch } from "@/lib/clientApi";
import type { EstimateDetail } from "@/lib/api";
import { estimateMaterialsPreview } from "@/lib/estimate-materials";
import { buttonVariants } from "@/components/ui/button";

/** Read-only customer handoff: estimate editing remains in the existing builder. */
export function EstimateMaterialsPanel({ estimateId, projectId }: { estimateId: string; projectId: string }) {
  const { data, isPending, isError } = useQuery({
    queryKey: ["estimate", estimateId],
    queryFn: () => clientFetch<EstimateDetail>(`/estimates/${estimateId}`),
    staleTime: 15_000,
  });
  const preview = estimateMaterialsPreview(data?.lineItems ?? []);
  const available = data?.projectId === projectId && !preview.requiresReview && preview.items.length > 0;
  const downloadPath = `/api/documents/estimates/${estimateId}/materials/pdf`;

  return (
    <section aria-label="Customer materials checklist" className="rounded-xl border border-border bg-card p-4 sm:p-5">
      {/* Stacked on phones: a wrapping row let the min-w-0 text column shrink
          to ~110px beside the PDF buttons at 390px instead of wrapping them
          below. Side-by-side only from sm up, with a readable text floor. */}
      <div className="flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between">
        <div className="min-w-0 sm:min-w-64 sm:flex-1">
          <h2 className="font-semibold text-foreground">Customer materials checklist</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Create a shopping list from saved material lines, with quantities and no internal prices.
          </p>
          {isPending ? <p className="mt-2 text-sm text-muted-foreground">Loading saved materials…</p> : null}
          {isError ? <p className="mt-2 text-sm text-destructive" role="alert">Materials could not be loaded. Try reloading the estimate.</p> : null}
          {data && data.projectId !== projectId ? (
            <p className="mt-2 text-sm text-destructive" role="alert">This estimate does not belong to the current project.</p>
          ) : null}
          {data && data.projectId === projectId && preview.requiresReview ? (
            <p className="mt-2 text-sm text-warning" role="alert">Review the saved material quantities and descriptions before downloading.</p>
          ) : null}
          {data && data.projectId === projectId && !preview.requiresReview && preview.items.length === 0 ? (
            <p className="mt-2 text-sm text-muted-foreground">No explicit material lines are available to create the checklist.</p>
          ) : null}
        </div>
        {available ? (
          <div className="flex w-full gap-2 sm:w-auto sm:flex-wrap">
            <a className={`${buttonVariants({ variant: "outline" })} min-h-11 flex-1 sm:flex-none`} href={`${downloadPath}?disposition=inline`} target="_blank" rel="noopener noreferrer">
              Preview PDF
            </a>
            <a className={`${buttonVariants({ variant: "default" })} min-h-11 flex-1 sm:flex-none`} href={downloadPath}>
              Download PDF
            </a>
          </div>
        ) : null}
      </div>
      {available ? (
        <details className="mt-3 border-t border-border pt-3">
          <summary className="cursor-pointer text-sm font-medium text-foreground">
            Review {preview.items.length} material {preview.items.length === 1 ? "line" : "lines"}
          </summary>
          <ul className="mt-3 space-y-2 text-sm text-foreground">
            {preview.items.map((item, index) => (
              <li key={index} className="flex justify-between gap-4">
                <span className="min-w-0">
                  <span className="block text-xs text-muted-foreground">{item.section}</span>
                  <span className="block">{item.description}</span>
                </span>
                <span className="shrink-0 font-medium">{item.quantity} {item.unitOfMeasure}</span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {data && data.projectId === projectId && preview.unexpandedAssemblyCount > 0 ? (
        <p className="mt-3 text-xs text-warning" role="status">
          {preview.unexpandedAssemblyCount} assembly line(s) may contain additional materials and are not expanded into shopping quantities.
        </p>
      ) : null}
    </section>
  );
}
