"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  fetchKnowledgeDocumentStats,
  knowledgeFreshnessNotices,
  type KnowledgeAuthorityKind,
  type KnowledgeDocumentStats,
} from "@/lib/knowledge-engine-stats";

/**
 * Settings > Knowledge Engine: read-only live counts from
 * GET /knowledge/documents/stats (the shared document index Athena
 * cites). There are no embeddings/cache controls behind this panel —
 * it reports what is published, and says plainly what the runtime
 * cannot see (withdrawn/unapproved rows are excluded by RLS, so no
 * count is claimed for them). Freshness is shown with the same
 * semantics as the citation labels: stale passages (past their
 * authority kind's recheck window) are counted and warned about,
 * an approaching recheck deadline names the cohort that flips to
 * the stale label at that instant, and unverified passages are a
 * separate count, never folded into stale. A failed or malformed
 * read shows as unavailable with a retry, never as zeros.
 */
export function KnowledgeEnginePanel({
  onNavigate,
}: {
  onNavigate?: (event: { preventDefault(): void }) => void;
}) {
  const [state, setState] = useState<
    | { kind: "loading" }
    | { kind: "error" }
    | { kind: "ready"; stats: KnowledgeDocumentStats }
  >({ kind: "loading" });

  const load = useCallback(async () => {
    setState({ kind: "loading" });
    try {
      setState({ kind: "ready", stats: await fetchKnowledgeDocumentStats() });
    } catch {
      setState({ kind: "error" });
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void fetchKnowledgeDocumentStats()
      .then((stats) => {
        if (!cancelled) setState({ kind: "ready", stats });
      })
      .catch(() => {
        if (!cancelled) setState({ kind: "error" });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <Card className="rounded-[24px] border-border/70">
      <CardHeader>
        <div className="flex flex-wrap items-center gap-2">
          <CardTitle>Knowledge Engine — live index</CardTitle>
          <Badge variant="outline">Read-only</Badge>
        </div>
        <CardDescription>
          Approved reference passages Athena can cite, counted live from the shared
          document index. This panel changes nothing; embeddings and cache controls
          are not available in workspace settings.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {state.kind === "loading" ? (
          <p role="status" className="text-sm text-muted-foreground">
            Loading live counts…
          </p>
        ) : state.kind === "error" ? (
          <div className="space-y-3">
            <p role="alert" className="text-sm text-muted-foreground">
              Live counts are unavailable right now. That is a read failure, not an
              empty index — no counts are shown rather than showing zeros.
            </p>
            <Button type="button" variant="outline" className="min-h-10" onClick={() => void load()}>
              Retry
            </Button>
          </div>
        ) : (
          <KnowledgeEngineStats stats={state.stats} />
        )}
        <div className="flex flex-wrap gap-2">
          <Link
            href="/costbook/references"
            onNavigate={onNavigate}
            className={buttonVariants({ variant: "outline", className: "min-h-10" })}
          >
            Open References
          </Link>
        </div>
      </CardContent>
    </Card>
  );
}

function formatCount(value: number): string {
  return value.toLocaleString("en-US");
}

function formatTimestamp(value: string | null): string {
  if (!value) return "Not recorded";
  return new Date(value).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

const AUTHORITY_LABELS: Record<KnowledgeAuthorityKind, string> = {
  regulation: "Regulation",
  amendment: "Amendment",
  ordinance: "Ordinance",
  "agency-guidance": "Agency guidance",
  "manufacturer-guidance": "Manufacturer guidance",
  other: "Other",
};

function KnowledgeEngineStats({ stats }: { stats: KnowledgeDocumentStats }) {
  const { freshness } = stats;
  const notices = knowledgeFreshnessNotices(stats);
  const summary: Array<{ label: string; value: string }> = [
    { label: "Current passages", value: formatCount(stats.currentPassages) },
    { label: "Documents", value: formatCount(stats.currentDocuments) },
    { label: "Collections", value: formatCount(stats.collections) },
    { label: "Publisher sources", value: formatCount(stats.publisherSources) },
    { label: "Stale passages", value: formatCount(freshness.stalePassages) },
    { label: "Unverified passages", value: formatCount(freshness.unverifiedPassages) },
    {
      label: "Next recheck deadline",
      value: freshness.nextRecheckDeadlineAt
        ? formatTimestamp(freshness.nextRecheckDeadlineAt)
        : "None upcoming",
    },
    { label: "Superseded passages (research only)", value: formatCount(stats.supersededPassages) },
    { label: "Last passage ingested", value: formatTimestamp(stats.lastIngestedAt) },
    { label: "Last source check", value: formatTimestamp(stats.lastSourceCheckedAt) },
  ];

  return (
    <div className="space-y-4">
      {stats.currentPassages === 0 ? (
        <p role="status" className="text-sm text-muted-foreground">
          The index currently holds no approved current passages. Athena has no
          published reference material to cite until a collection is published.
        </p>
      ) : null}
      {notices.length > 0 ? (
        <div role="alert" className="space-y-2 rounded-xl border border-border/70 px-3 py-2">
          {notices.map((notice) => (
            <div key={notice.kind} className="space-y-0.5">
              <p className="text-sm font-medium text-foreground">{notice.headline}</p>
              <p className="text-sm text-muted-foreground">{notice.detail}</p>
            </div>
          ))}
        </div>
      ) : null}
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {summary.map((item) => (
          <div key={item.label} className="rounded-xl border border-border/70 px-3 py-2">
            <dt className="text-xs font-medium text-muted-foreground">{item.label}</dt>
            <dd className="mt-0.5 text-lg font-semibold text-foreground">{item.value}</dd>
          </div>
        ))}
      </dl>

      {freshness.byAuthority.length > 0 ? (
        <div className="space-y-2">
          <h3 className="text-sm font-medium text-foreground">
            Freshness by authority kind
          </h3>
          <ul className="divide-y divide-border/70 rounded-xl border border-border/70">
            {freshness.byAuthority.map((row) => (
              <li
                key={row.authorityKind}
                className="flex flex-wrap items-baseline justify-between gap-2 px-3 py-2 text-sm"
              >
                <span className="text-foreground">
                  {AUTHORITY_LABELS[row.authorityKind]}
                  <span className="text-muted-foreground">
                    {" "}
                    · recheck every {formatCount(row.recheckWindowDays)} days
                  </span>
                </span>
                <span className="text-muted-foreground">
                  {formatCount(row.currentPassages)} passages · {formatCount(row.documents)}{" "}
                  documents · {formatCount(row.stalePassages)} stale ·{" "}
                  {formatCount(row.unverifiedPassages)} unverified
                  {row.nextRecheckDeadlineAt
                    ? ` · next deadline ${formatTimestamp(row.nextRecheckDeadlineAt)}`
                    : ""}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {stats.byCollection.length > 0 ? (
        <div className="space-y-2">
          <h3 className="text-sm font-medium text-foreground">Current passages by collection</h3>
          <ul className="divide-y divide-border/70 rounded-xl border border-border/70">
            {stats.byCollection.map((row) => (
              <li
                key={row.collectionKey}
                className="flex flex-wrap items-baseline justify-between gap-2 px-3 py-2 text-sm"
              >
                <span className="font-mono text-xs text-foreground">{row.collectionKey}</span>
                <span className="text-muted-foreground">
                  {formatCount(row.currentPassages)} passages · {formatCount(row.documents)} documents
                </span>
              </li>
            ))}
          </ul>
          {stats.collectionsTruncated ? (
            <p className="text-xs text-muted-foreground">
              Showing the largest collections; {formatCount(stats.collections)} collections
              are published in total.
            </p>
          ) : null}
        </div>
      ) : null}

      <p className="text-xs text-muted-foreground">
        Counts cover approved current and superseded passages — the rows the runtime
        is allowed to read. Withdrawn and unapproved material is not visible to the
        runtime, so no count is claimed for it. Counted{" "}
        {formatTimestamp(stats.generatedAt)}.
      </p>
    </div>
  );
}
