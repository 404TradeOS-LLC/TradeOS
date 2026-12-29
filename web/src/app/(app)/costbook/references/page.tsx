import type { Metadata } from "next";
import Link from "next/link";
import { BookOpenText, ExternalLink, Search } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import {
  getCostbookDocumentReferences,
  type DocumentAuthorityKind,
  type DocumentSearchPage,
} from "@/lib/costbook-documents";
import { getSessionToken } from "@/lib/session";

export const metadata: Metadata = {
  title: "References | Costbook | TradeOS",
  description: "Search approved reference documents — codes, ordinances, guides, and manufacturer references — before estimating.",
};

const authorityKinds: { value: DocumentAuthorityKind; label: string }[] = [
  { value: "regulation", label: "Regulation" },
  { value: "amendment", label: "Amendment" },
  { value: "ordinance", label: "Ordinance" },
  { value: "agency-guidance", label: "Agency guidance" },
  { value: "manufacturer-guidance", label: "Manufacturer guidance" },
  { value: "other", label: "Other" },
];

type ReferencesSearchParams = {
  q?: string | string[];
  trade?: string | string[];
  authorityKind?: string | string[];
  jurisdiction?: string | string[];
};

function first(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

export default async function DocumentReferencesPage({
  searchParams,
}: {
  searchParams: Promise<ReferencesSearchParams>;
}) {
  const token = await getSessionToken();
  const search = await searchParams;
  const q = first(search.q).trim();
  const trade = first(search.trade).trim();
  const authorityKind = first(search.authorityKind).trim();
  const jurisdiction = first(search.jurisdiction).trim();
  const authorityKindValue = authorityKinds.some((k) => k.value === authorityKind)
    ? (authorityKind as DocumentAuthorityKind)
    : undefined;

  let result: DocumentSearchPage | null = null;
  let error: string | null = null;

  if (token && q) {
    try {
      result = await getCostbookDocumentReferences(token, {
        q,
        trade: trade || undefined,
        authorityKind: authorityKindValue,
        jurisdiction: jurisdiction || undefined,
      });
    } catch {
      error = "TradeOS couldn't retrieve reference documents from the authenticated Costbook API.";
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="References"
        description="Approved reference documents — codes, ordinances, guides, and manufacturer references. Search the same shared index Athena cites; a passage shown here is the same revision Athena would cite."
        backHref="/costbook/evidence?view=sources"
        backLabel="Pricing evidence"
      />

      {!token ? (
        <EmptyState title="Sign in required" description="An authenticated Costbook session is required to view references." />
      ) : (
        <>
          <form
            action="/costbook/references"
            method="get"
            className="grid gap-3 rounded-xl border border-border/70 bg-card p-4 sm:grid-cols-[minmax(0,1fr)_180px] lg:grid-cols-[minmax(0,1fr)_180px_190px_180px_auto] lg:items-end"
          >
            <label className="grid gap-1 text-sm font-medium">
              Search references
              <span className="relative">
                <Search className="pointer-events-none absolute left-3 top-3.5 size-4 text-muted-foreground" aria-hidden="true" />
                <input name="q" defaultValue={q} maxLength={500} placeholder="e.g. 210.52, scaffold fall protection, insulation R-value"
                  className="h-11 w-full min-w-0 rounded-lg border border-input bg-background pl-10 pr-3 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50" />
              </span>
            </label>
            <label className="grid gap-1 text-sm font-medium">
              Trade
              <input name="trade" defaultValue={trade} maxLength={80} placeholder="e.g. electrical"
                className="h-11 min-w-0 rounded-lg border border-input bg-background px-3 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50" />
            </label>
            <label className="grid gap-1 text-sm font-medium">
              Authority kind
              <select name="authorityKind" defaultValue={authorityKindValue ?? ""}
                className="h-11 min-w-0 rounded-lg border border-input bg-background px-3 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
                <option value="">All kinds</option>
                {authorityKinds.map(({ value, label }) => <option value={value} key={value}>{label}</option>)}
              </select>
            </label>
            <label className="grid gap-1 text-sm font-medium">
              Jurisdiction
              <input name="jurisdiction" defaultValue={jurisdiction} maxLength={100} placeholder="e.g. terre-haute"
                className="h-11 min-w-0 rounded-lg border border-input bg-background px-3 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50" />
            </label>
            <button type="submit" className={buttonVariants({ variant: "default" }) + " h-11"}>Find passages</button>
          </form>

          <p className="text-sm text-muted-foreground">
            Only approved, current passages are shown. Stale passages carry their last-verified date; superseded editions stay out of this view unless a historical search asks for them. A passage is a reference, not a price — document approval never promotes a quoted amount.
          </p>

          {error ? (
            <EmptyState title="Couldn't load References" description={error} />
          ) : !q ? (
            <EmptyState title="Search the reference index"
              description="Enter a code section (e.g. 210.52), a topic (e.g. scaffold fall protection), or a product to find the approved passages that cover it." />
          ) : result ? (
            <>
              <div className="rounded-xl border border-border/70 bg-card p-4">
                <p className="text-sm font-semibold text-foreground">Verify what applies before bidding or building</p>
                <p className="mt-1 text-sm leading-6 text-muted-foreground">
                  {result.totalAdmitted} passage{result.totalAdmitted === 1 ? "" : "s"} admitted
                  {result.results.length < result.totalAdmitted ? ` · showing ${result.results.length}` : ""}.
                  Check the edition, jurisdiction, and freshness of each passage against the actual property and work — absence here does not mean no requirement exists.
                </p>
              </div>

              {result.results.length === 0 ? (
                <EmptyState title="No approved passages for this search"
                  description="TradeOS has no approved reference passage matching this query. Check the authority having jurisdiction directly; absence here does not mean no requirement exists." />
              ) : (
                <section aria-label="Reference document passages" className="overflow-hidden rounded-xl border border-border/70 bg-card">
                  <div className="divide-y divide-border/70">
                    {result.results.map((item) => (
                      <article key={item.passageId} className="p-4 sm:p-5">
                        <div className="flex flex-col gap-3 sm:flex-row sm:justify-between sm:gap-5">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 text-xs text-muted-foreground">
                              <BookOpenText className="size-4 shrink-0" aria-hidden="true" />
                              <span>{item.publisher} · {item.sourceLocator}</span>
                            </div>
                            <h2 className="mt-1 text-base font-semibold text-foreground">{item.title}</h2>
                            <p className="mt-1 text-xs text-muted-foreground">
                              {item.authorityKind} · {item.jurisdictionKey}
                              {item.edition ? ` · Edition ${item.edition}` : ""}
                              {item.publishedOn ? ` · Published ${item.publishedOn}` : ""}
                              {item.effectiveFrom ? ` · Effective ${item.effectiveFrom}` : ""}
                              {item.effectiveTo ? ` – ${item.effectiveTo}` : ""}
                            </p>
                            <p className="mt-1 text-xs font-medium text-foreground">
                              {item.freshness.label}
                              {item.freshness.lastVerified ? ` · Last verified ${item.freshness.lastVerified}` : ""}
                            </p>
                            <p className="mt-3 text-sm leading-6 text-muted-foreground">{item.snippet}</p>
                            {item.applicabilityTags.length > 0 ? (
                              <p className="mt-2 text-xs text-muted-foreground">
                                Applies to: {item.applicabilityTags.join(", ")}
                              </p>
                            ) : null}
                          </div>
                          <a className={buttonVariants({ variant: "outline" }) + " shrink-0 self-start"}
                            href={item.canonicalUrl} target="_blank" rel="noopener noreferrer">
                            Official source <ExternalLink className="ml-2 size-4" aria-hidden="true" />
                          </a>
                        </div>
                      </article>
                    ))}
                  </div>
                </section>
              )}
            </>
          ) : null}

          <p className="text-xs leading-5 text-muted-foreground">
            References is a read-only source index. It never changes Estimate line items, Costbook pricing, inspection status, or a customer proposal.
          </p>
          <Link href="/costbook" className="text-sm font-medium text-foreground underline-offset-4 hover:underline">Back to Costbook</Link>
        </>
      )}
    </div>
  );
}
