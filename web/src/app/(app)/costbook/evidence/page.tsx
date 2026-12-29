import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, BookOpenText, ExternalLink, FlaskConical, History, Package, Search } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import {
  mergeEvidenceRows,
  normalizeEvidenceSourceFilter,
  normalizeEvidenceView,
  normalizeSourceTypeFilter,
  type EvidenceSourceFilter,
  type EvidenceView,
  type SourceTypeFilter,
} from "@/components/costbook/evidence-queue-model";
import { getCostbookWorkspace } from "@/lib/api";
import {
  getCostbookCandidateSummary,
  getCostbookPriceHistory,
  getRegionalSupplierEvidenceSummary,
  listCostbookCandidates,
  listRegionalSupplierEvidence,
} from "@/lib/costbook-api";
import { getCostbookCodeReferences } from "@/lib/costbook-codes";
import { getCostbookDocumentReferences } from "@/lib/costbook-documents";
import { getSessionToken } from "@/lib/session";
import { cn } from "@/lib/utils";

export const metadata: Metadata = {
  title: "Pricing evidence | Costbook | TradeOS",
  description:
    "One review queue for researched candidates and supplier observations, plus sources and price history. Evidence is not Costbook pricing until a governed decision promotes it.",
};

/**
 * Merged evidence surface (pages audit §8, beyond the #1675 hub tiers):
 * research candidates + supplier observations are one review list with a
 * source filter; References + Codes & Permits are one Sources search with
 * a type filter; Price History is a manager-only tab here. The governed
 * decision surfaces (approve/reject/promote, canonical-match confirm) and
 * the advanced source filters stay on their existing routes, deep-linked
 * from each row — no backend, permission, or price rule changes.
 */

type EvidenceQuery = {
  view?: string | string[];
  source?: string | string[];
  type?: string | string[];
  q?: string | string[];
};

const QUEUE_PAGE_SIZE = 50;

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function viewHref(view: EvidenceView, params: Record<string, string | undefined> = {}): string {
  const search = new URLSearchParams();
  if (view !== "queue") search.set("view", view);
  for (const [key, value] of Object.entries(params)) {
    if (value) search.set(key, value);
  }
  const suffix = search.size > 0 ? `?${search.toString()}` : "";
  return `/costbook/evidence${suffix}`;
}

export default async function CostbookEvidencePage({
  searchParams,
}: {
  searchParams: Promise<EvidenceQuery>;
}) {
  const token = await getSessionToken();
  const query = await searchParams;
  const view = normalizeEvidenceView(first(query.view));
  const q = first(query.q)?.trim() || undefined;

  if (!token) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="Pricing evidence" description="Review evidence before researched pricing becomes Costbook pricing." backHref="/costbook" backLabel="Costbook" />
        <EmptyState title="Sign in required" description="You need an authenticated Costbook session." />
      </div>
    );
  }

  let canManage = false;
  let workspaceError: string | null = null;
  try {
    const workspace = await getCostbookWorkspace(token);
    canManage = workspace.permissions.canManage;
  } catch (error) {
    workspaceError = error instanceof Error ? error.message : "Costbook workspace is unavailable.";
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Pricing evidence"
        description="One queue for researched candidates and supplier observations. Evidence is not the current price — nothing here becomes Costbook pricing until a governed decision promotes it, and a missing price stays a gap."
        backHref="/costbook"
        backLabel="Costbook"
      />

      <nav aria-label="Pricing evidence views" className="flex gap-1 overflow-x-auto border-b border-border/70">
        <ViewTab view="queue" active={view === "queue"} label="Review queue" icon={FlaskConical} />
        <ViewTab view="sources" active={view === "sources"} label="Sources" icon={BookOpenText} />
        {canManage ? (
          <ViewTab view="history" active={view === "history"} label="Price history" icon={History} />
        ) : null}
      </nav>

      {workspaceError ? (
        <EmptyState title="Couldn't load Costbook workspace" description={workspaceError} />
      ) : view === "sources" ? (
        <SourcesView token={token} q={q} type={normalizeSourceTypeFilter(first(query.type))} />
      ) : view === "history" ? (
        <HistoryView token={token} canManage={canManage} />
      ) : (
        <QueueView
          token={token}
          q={q}
          source={normalizeEvidenceSourceFilter(first(query.source))}
        />
      )}
    </div>
  );
}

function ViewTab({
  view,
  active,
  label,
  icon: Icon,
}: {
  view: EvidenceView;
  active: boolean;
  label: string;
  icon: typeof FlaskConical;
}) {
  return (
    <Link
      href={viewHref(view)}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex min-w-fit items-center gap-2 border-b-2 px-3 py-3 text-sm font-medium outline-none transition focus-visible:ring-3 focus-visible:ring-ring/50",
        active ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"
      )}
    >
      <Icon className="size-4" aria-hidden="true" />
      {label}
    </Link>
  );
}

async function QueueView({
  token,
  q,
  source,
}: {
  token: string;
  q?: string;
  source: EvidenceSourceFilter;
}) {
  const [candidatesResult, observationsResult, candidateSummaryResult, supplierSummaryResult] =
    await Promise.allSettled([
      source === "supplier"
        ? Promise.resolve(null)
        : listCostbookCandidates(token, { limit: QUEUE_PAGE_SIZE, q }),
      source === "research"
        ? Promise.resolve(null)
        : listRegionalSupplierEvidence(token, { limit: QUEUE_PAGE_SIZE, q }),
      getCostbookCandidateSummary(token),
      getRegionalSupplierEvidenceSummary(token),
    ]);

  const candidates =
    candidatesResult.status === "fulfilled" ? candidatesResult.value?.items ?? [] : [];
  const observations =
    observationsResult.status === "fulfilled" ? observationsResult.value ?? [] : [];
  const rows = mergeEvidenceRows(candidates, observations, source);
  const pendingResearch =
    candidateSummaryResult.status === "fulfilled"
      ? candidateSummaryResult.value.pendingReview
      : null;
  const supplierNeedsReview =
    supplierSummaryResult.status === "fulfilled"
      ? supplierSummaryResult.value.needsReview
      : null;

  const failures: string[] = [];
  if (candidatesResult.status === "rejected") failures.push("Research candidates couldn't be loaded.");
  if (observationsResult.status === "rejected") failures.push("Supplier observations couldn't be loaded.");

  return (
    <div className="flex flex-col gap-4">
      <section aria-label="Review queue summary" className="grid gap-3 sm:grid-cols-2">
        <SummaryTile
          label="Research awaiting decision"
          value={pendingResearch === null ? "—" : String(pendingResearch)}
          hint="Approve, reject, then explicitly promote"
        />
        <SummaryTile
          label="Supplier observations needing review"
          value={supplierNeedsReview === null ? "—" : String(supplierNeedsReview)}
          hint="Confirming identity never applies a supplier price"
        />
      </section>

      <div className="flex flex-col gap-3 rounded-xl border border-border/70 bg-card p-4">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by evidence source">
          <SourcePill active={source === "all"} href={viewHref("queue", { q })} label="All evidence" />
          <SourcePill
            active={source === "research"}
            href={viewHref("queue", { source: "research", q })}
            label="Research candidates"
          />
          <SourcePill
            active={source === "supplier"}
            href={viewHref("queue", { source: "supplier", q })}
            label="Supplier observations"
          />
        </div>
        <form method="get" action="/costbook/evidence" className="flex flex-col gap-3 sm:flex-row">
          {source !== "all" ? <input type="hidden" name="source" value={source} /> : null}
          <label className="relative flex-1">
            <span className="sr-only">Search pricing evidence</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <input
              name="q"
              defaultValue={q}
              placeholder="Search item, product, or canonical key…"
              className="h-11 w-full rounded-xl border border-input bg-background pl-10 pr-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
            />
          </label>
          <button type="submit" className={cn(buttonVariants(), "h-11")}>
            Search queue
          </button>
        </form>
        <p className="text-xs leading-5 text-muted-foreground">
          Showing up to {QUEUE_PAGE_SIZE} rows per source, decisions needed first. Stale or unverified
          evidence keeps its label — confirm before quoting. ABC Supply stays a sandbox with no prices:{" "}
          <Link href="/costbook/abc-catalog" className="font-medium text-foreground underline-offset-4 hover:underline">
            ABC sandbox catalog — no prices
          </Link>
          .
        </p>
      </div>

      {failures.length > 0 ? (
        <div role="alert" className="rounded-xl border border-border/70 bg-card p-4 text-sm text-muted-foreground">
          {failures.join(" ")} The other source below is still shown; no placeholder evidence was generated.
        </div>
      ) : null}

      {rows.length === 0 ? (
        <EmptyState
          title="No evidence waiting in this view"
          description="Researched candidates need a cited source to enter the queue, and supplier observations appear once imported. Missing evidence is a gap, not a price."
        />
      ) : (
        <section aria-label="Merged pricing evidence queue" className="overflow-hidden rounded-xl border border-border/70 bg-card">
          <div className="divide-y divide-border/70">
            {rows.map((row) => (
              <Link
                key={row.id}
                href={row.href}
                className="grid gap-3 p-4 outline-none transition hover:bg-muted/30 focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50 md:grid-cols-[minmax(0,1fr)_180px_150px]"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-background px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                      {row.source === "research" ? (
                        <FlaskConical className="size-3" aria-hidden="true" />
                      ) : (
                        <Package className="size-3" aria-hidden="true" />
                      )}
                      {row.sourceLabel}
                    </span>
                    <span className="text-xs font-medium text-foreground">{row.statusLabel}</span>
                    {row.needsAction ? (
                      <span className="text-xs font-medium text-foreground">Decision needed</span>
                    ) : null}
                  </div>
                  <p className="mt-1 truncate text-sm font-medium text-foreground">{row.title}</p>
                  <p className="mt-1 truncate text-xs text-muted-foreground">{row.subtitle}</p>
                  <p className="mt-1 text-xs text-muted-foreground">{row.trustLabel}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Evidence price</p>
                  <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-foreground">{row.priceLabel}</p>
                  <p className="text-xs text-muted-foreground">{row.dateLabel}</p>
                </div>
                <div className="flex items-center gap-1 text-sm font-medium text-foreground md:justify-end">
                  {row.actionLabel}
                  <ArrowRight className="size-4" aria-hidden="true" />
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function SourcePill({ active, href, label }: { active: boolean; href: string; label: string }) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        buttonVariants({ variant: active ? "default" : "outline", size: "sm" })
      )}
    >
      {label}
    </Link>
  );
}

function SummaryTile({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div className="rounded-xl border border-border/70 bg-card p-4">
      <p className="text-xs uppercase tracking-[0.14em] text-muted-foreground">{label}</p>
      <p className="mt-2 font-mono text-2xl tabular-nums text-foreground">{value}</p>
      <p className="mt-1 text-xs text-muted-foreground">{hint}</p>
    </div>
  );
}

async function SourcesView({
  token,
  q,
  type,
}: {
  token: string;
  q?: string;
  type: SourceTypeFilter;
}) {
  const wantReferences = type !== "codes";
  const wantCodes = type !== "references";

  const [referencesResult, codesResult] = await Promise.allSettled([
    wantReferences && q
      ? getCostbookDocumentReferences(token, { q })
      : Promise.resolve(null),
    wantCodes
      ? getCostbookCodeReferences(token, { state: "IN", q })
      : Promise.resolve(null),
  ]);

  const references =
    referencesResult.status === "fulfilled" ? referencesResult.value : null;
  const codes = codesResult.status === "fulfilled" ? codesResult.value : null;
  const failures: string[] = [];
  if (referencesResult.status === "rejected") failures.push("Reference passages couldn't be loaded.");
  if (codesResult.status === "rejected") failures.push("Code references couldn't be loaded.");

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 rounded-xl border border-border/70 bg-card p-4">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by source type">
          <SourcePill active={type === "all"} href={viewHref("sources", { q })} label="All sources" />
          <SourcePill
            active={type === "references"}
            href={viewHref("sources", { type: "references", q })}
            label="References"
          />
          <SourcePill
            active={type === "codes"}
            href={viewHref("sources", { type: "codes", q })}
            label="Codes & permits"
          />
        </div>
        <form method="get" action="/costbook/evidence" className="flex flex-col gap-3 sm:flex-row">
          <input type="hidden" name="view" value="sources" />
          {type !== "all" ? <input type="hidden" name="type" value={type} /> : null}
          <label className="relative flex-1">
            <span className="sr-only">Search sources</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <input
              name="q"
              defaultValue={q}
              maxLength={500}
              placeholder="e.g. 210.52, scaffold fall protection, sign permit"
              className="h-11 w-full rounded-xl border border-input bg-background pl-10 pr-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
            />
          </label>
          <button type="submit" className={cn(buttonVariants(), "h-11")}>
            Find sources
          </button>
        </form>
        <p className="text-xs leading-5 text-muted-foreground">
          A passage is a reference, not a price, and absence here does not mean no requirement exists —
          verify what applies with the authority having jurisdiction. Advanced filters stay on the{" "}
          <Link href="/costbook/references" className="font-medium text-foreground underline-offset-4 hover:underline">
            References
          </Link>{" "}
          and{" "}
          <Link href="/costbook/codes" className="font-medium text-foreground underline-offset-4 hover:underline">
            Codes &amp; Permits
          </Link>{" "}
          pages.
        </p>
      </div>

      {failures.length > 0 ? (
        <div role="alert" className="rounded-xl border border-border/70 bg-card p-4 text-sm text-muted-foreground">
          {failures.join(" ")}
        </div>
      ) : null}

      {wantReferences && !q ? (
        <EmptyState
          title="Search to see reference passages"
          description="Enter a code section or topic above. Code & permit sources for Indiana are listed below without a search."
        />
      ) : null}

      {references ? (
        <section aria-label="Reference document passages" className="overflow-hidden rounded-xl border border-border/70 bg-card">
          <div className="border-b border-border/70 p-4">
            <h2 className="font-semibold text-foreground">References</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              {references.totalAdmitted} approved passage{references.totalAdmitted === 1 ? "" : "s"} admitted
              {references.results.length < references.totalAdmitted
                ? ` · showing ${references.results.length}`
                : ""}
              . Stale passages keep their freshness label.
            </p>
          </div>
          {references.results.length === 0 ? (
            <p className="p-4 text-sm text-muted-foreground">
              No approved passages match this search. Check the authority having jurisdiction directly.
            </p>
          ) : (
            <div className="divide-y divide-border/70">
              {references.results.map((item) => (
                <article key={item.passageId} className="flex flex-col gap-3 p-4 sm:flex-row sm:justify-between">
                  <div className="min-w-0">
                    <p className="text-xs text-muted-foreground">
                      {item.publisher} · {item.sourceLocator}
                    </p>
                    <h3 className="mt-1 text-sm font-semibold text-foreground">{item.title}</h3>
                    <p className="mt-1 text-xs font-medium text-foreground">
                      {item.freshness.label}
                      {item.freshness.lastVerified ? ` · Last verified ${item.freshness.lastVerified}` : ""}
                    </p>
                    <p className="mt-2 text-sm leading-6 text-muted-foreground">{item.snippet}</p>
                  </div>
                  <a
                    className={cn(buttonVariants({ variant: "outline" }), "shrink-0 self-start")}
                    href={item.canonicalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Official source <ExternalLink className="ml-2 size-4" aria-hidden="true" />
                  </a>
                </article>
              ))}
            </div>
          )}
        </section>
      ) : null}

      {codes ? (
        <section aria-label="Codes and permits references" className="overflow-hidden rounded-xl border border-border/70 bg-card">
          <div className="border-b border-border/70 p-4">
            <h2 className="font-semibold text-foreground">Codes &amp; permits</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              {codes.disclaimer} {codes.total} reference{codes.total === 1 ? "" : "s"} found · applicability
              unverified · no permit status, fee, or approved design inferred.
            </p>
          </div>
          {codes.items.length === 0 ? (
            <p className="p-4 text-sm text-muted-foreground">
              No reviewed sources for this selection. Absence here does not mean no permit is required.
            </p>
          ) : (
            <div className="divide-y divide-border/70">
              {codes.items.map((item) => (
                <article key={item.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:justify-between">
                  <div className="min-w-0">
                    <p className="text-xs text-muted-foreground">
                      {item.citation} · {item.county ? `${item.county} County` : "Indiana statewide"}
                    </p>
                    <h3 className="mt-1 text-sm font-semibold text-foreground">{item.title}</h3>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {item.issuer} · Source reviewed {item.reviewedAt}
                      {item.sourceDate ? ` · Source dated ${item.sourceDate}` : ""}
                    </p>
                    <p className="mt-2 text-sm leading-6 text-muted-foreground">{item.summary}</p>
                    <p className="mt-2 text-sm leading-6 text-foreground">
                      <span className="font-semibold">Next:</span> {item.nextAction}
                    </p>
                  </div>
                  <a
                    className={cn(buttonVariants({ variant: "outline" }), "shrink-0 self-start")}
                    href={item.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Official source <ExternalLink className="ml-2 size-4" aria-hidden="true" />
                  </a>
                </article>
              ))}
            </div>
          )}
        </section>
      ) : null}
    </div>
  );
}

async function HistoryView({ token, canManage }: { token: string; canManage: boolean }) {
  if (!canManage) {
    return (
      <EmptyState
        title="Manage access required"
        description="Material price audit history is restricted to Costbook managers."
      />
    );
  }

  let history: Awaited<ReturnType<typeof getCostbookPriceHistory>> | null = null;
  let loadError: string | null = null;
  try {
    history = await getCostbookPriceHistory(token, {});
  } catch (error) {
    loadError = error instanceof Error ? error.message : "Price history is unavailable.";
  }

  if (!history) {
    return <EmptyState title="Couldn't load price history" description={loadError ?? "Price history is unavailable."} />;
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">
        Actual Material price changes, kept separate from immutable Estimate pricing snapshots. Full
        pagination stays on the{" "}
        <Link href="/costbook/price-history" className="font-medium text-foreground underline-offset-4 hover:underline">
          Price History
        </Link>{" "}
        page.
      </p>
      <section aria-label="Material price changes" className="overflow-hidden rounded-xl border border-border/70 bg-card">
        <div className="border-b border-border/70 p-4">
          <h2 className="font-semibold text-foreground">Material price changes</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Audited mutations from manual edits and approved supplier proposals · {history.materialChanges.total} total
          </p>
        </div>
        {history.materialChanges.items.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground">No audited Material price changes yet.</p>
        ) : (
          <div className="divide-y divide-border/70">
            {history.materialChanges.items.map((row) => (
              <div key={row.id} className="grid gap-2 p-4 sm:grid-cols-[1fr_auto] sm:items-center">
                <div>
                  <p className="font-medium text-foreground">{row.materialName}</p>
                  <p className="text-xs text-muted-foreground">
                    {row.source} · {new Date(row.createdAt).toLocaleString()}
                  </p>
                </div>
                <div className="font-mono text-sm tabular-nums">
                  {money(row.oldUnitCost)} → {money(row.newUnitCost)}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
      <section aria-label="Estimate pricing snapshots" className="overflow-hidden rounded-xl border border-border/70 bg-card">
        <div className="border-b border-border/70 p-4">
          <h2 className="font-semibold text-foreground">Estimate pricing snapshots</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Consumed historical prices, not price-change events. Later catalog edits do not rewrite them ·{" "}
            {history.estimateSnapshots.total} total
          </p>
        </div>
        {history.estimateSnapshots.items.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground">No catalog-backed Estimate snapshots yet.</p>
        ) : (
          <div className="divide-y divide-border/70">
            {history.estimateSnapshots.items.map((row) => (
              <div key={row.id} className="grid gap-2 p-4 sm:grid-cols-[1fr_auto] sm:items-center">
                <div>
                  <p className="font-medium text-foreground">{row.description}</p>
                  <p className="text-xs text-muted-foreground">
                    {row.sourceType === "cost_item" ? "Cost Item" : "Assembly"} · Estimate {row.estimateId} ·{" "}
                    {new Date(row.createdAt).toLocaleString()}
                  </p>
                </div>
                <div className="text-right font-mono text-sm tabular-nums">
                  <div>
                    {row.quantity} {row.unitOfMeasure} × {money(row.unitCost)}
                  </div>
                  <div className="font-semibold">{money(row.lineCost)}</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function money(value: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value);
}
