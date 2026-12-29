import Link from "next/link";
import { FileText, Plus } from "lucide-react";
import { listEstimateQueue, type EstimateQueueItem } from "@/lib/api";
import { getSessionToken } from "@/lib/session";
import { formatCurrency } from "@/lib/document-workflow";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { EmptyState } from "@/components/ui/empty-state";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  ESTIMATE_LIST_TABS,
  estimateTabCountLabel,
  estimateTabLabel,
  estimateTabQueueParams,
  parseEstimateListTab,
  type EstimateListTab,
} from "./estimates-list-model";

export const metadata = {
  title: "Estimates | TradeOS",
  description: "Build, review, and send contractor estimates.",
};

/**
 * Org-wide Estimates list (pages audit Dec 27, 2026). This page used
 * to hard-code the draft/ready statuses, so the moment an estimate was
 * sent it disappeared from the list — sent/viewed/approved work was
 * reachable only through its project. It now has the same status-tab
 * parity as the invoices list (#1682) over the existing organization
 * queue backend: All (default, no status filter), Draft & ready,
 * Sent, Approved, and Closed. Read-only; amounts are server-derived.
 */

function tabHref(tab: EstimateListTab): string {
  return tab === "all" ? "/estimates" : `/estimates?tab=${tab}`;
}

function listHref(tab: EstimateListTab, cursor: string): string {
  const params = new URLSearchParams();
  if (tab !== "all") params.set("tab", tab);
  params.set("cursor", cursor);
  return `/estimates?${params.toString()}`;
}

function EstimateRow({ estimate }: { estimate: EstimateQueueItem }) {
  return (
    <Link
      href={`/projects/${estimate.projectId}/estimates/${estimate.id}`}
      className="group grid gap-3 border-b border-border/60 px-4 py-4 transition-colors last:border-b-0 hover:bg-muted/30 md:grid-cols-[minmax(0,1fr)_auto_auto] md:items-center"
    >
      <div className="min-w-0">
        <p className="truncate font-medium text-foreground group-hover:text-accent-foreground">{estimate.projectName}</p>
        <p className="mt-1 truncate text-sm text-muted-foreground">{estimate.customerName ?? "No customer linked"} · Updated {new Date(estimate.updatedAt).toLocaleDateString()}</p>
      </div>
      <StatusBadge status={estimate.status} />
      <div className="flex items-center justify-between gap-3 md:justify-end">
        <span className="font-mono text-sm font-semibold text-foreground">{formatCurrency(estimate.amount)}</span>
        <span aria-hidden="true" className="text-lg text-muted-foreground transition-transform group-hover:translate-x-0.5">→</span>
      </div>
    </Link>
  );
}

export default async function EstimatesPage({
  searchParams,
}: {
  searchParams: Promise<{ cursor?: string; tab?: string }>;
}) {
  const token = await getSessionToken();
  let estimates: EstimateQueueItem[] = [];
  let loadError: string | null = null;
  let total = 0;
  let nextCursor: string | null = null;
  const { cursor, tab: tabParam } = await searchParams;
  const tab = parseEstimateListTab(tabParam);

  if (token) {
    try {
      const queue = await listEstimateQueue(token, {
        ...estimateTabQueueParams(tab),
        limit: 50,
        cursor,
      });
      estimates = queue.items;
      total = queue.total;
      nextCursor = queue.nextCursor;
    } catch {
      loadError = "Estimates are temporarily unavailable. Try again in a moment.";
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        dataTour="tour-estimate-costbook"
        title="Estimates"
        description="Turn plain-language scope into clear, profitable work."
        action={
          <Link href="/projects/new?intent=estimate#simpleScope" className={cn(buttonVariants({ variant: "default" }), "shrink-0")}>
            <Plus className="size-4" aria-hidden="true" />
            Estimate from scope
          </Link>
        }
      />

      <nav aria-label="Estimate status" className="flex flex-wrap gap-2">
        {ESTIMATE_LIST_TABS.map((entry) => (
          <Link
            key={entry.id}
            href={tabHref(entry.id)}
            aria-current={tab === entry.id ? "page" : undefined}
            title={entry.helper}
            className={cn(
              "inline-flex min-h-11 items-center rounded-lg border px-3 py-2 text-sm font-medium outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring",
              tab === entry.id
                ? "border-primary/40 bg-primary/10 text-foreground"
                : "border-border/70 text-muted-foreground hover:border-border hover:text-foreground",
            )}
          >
            {entry.label}
          </Link>
        ))}
      </nav>

      {loadError ? (
        <div role="alert" className="border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-warning">{loadError}</div>
      ) : estimates.length === 0 ? (
        <EmptyState
          icon={FileText}
          title={tab === "all" ? "No estimates yet" : `No ${estimateTabLabel(tab).toLowerCase()} estimates`}
          description={
            tab === "all"
              ? "Start with the work in front of you. A short scope is enough to create the first estimate."
              : "Nothing is in this status right now. The All tab shows every estimate, whatever its status."
          }
          action={
            tab === "all" ? (
              <Link href="/projects/new?intent=estimate#simpleScope" className={buttonVariants({ variant: "default" })}>
                Create an estimate
              </Link>
            ) : (
              <Link href="/estimates" className={buttonVariants({ variant: "default" })}>
                Show all estimates
              </Link>
            )
          }
        />
      ) : (
        <section aria-labelledby="estimate-queue-heading" className="overflow-hidden border border-border/70 bg-card">
          <div className="flex items-center justify-between border-b border-border/70 px-4 py-3">
            <div>
              <h2 id="estimate-queue-heading" className="font-semibold text-foreground">
                {tab === "all" ? "All estimates" : `${estimateTabLabel(tab)} estimates`}
              </h2>
              <p className="text-sm text-muted-foreground">{estimateTabCountLabel(tab, total)}{cursor ? " · next page" : ""}</p>
            </div>
            <span className="hidden text-xs font-medium uppercase tracking-[0.16em] text-muted-foreground sm:inline">Scope → price → send</span>
          </div>
          {estimates.map((estimate) => <EstimateRow key={estimate.id} estimate={estimate} />)}
          {nextCursor ? (
            <div className="border-t border-border/70 px-4 py-3 text-right">
              <Link href={listHref(tab, nextCursor)} className="text-sm font-medium text-accent-foreground hover:underline">
                Load older estimates →
              </Link>
            </div>
          ) : null}
        </section>
      )}
    </div>
  );
}
