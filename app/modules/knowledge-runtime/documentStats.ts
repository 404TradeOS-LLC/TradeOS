/**
 * Read-only live counts for the Settings Knowledge Engine panel.
 *
 * The counts come from the same `knowledge_document_passage` table the
 * document search reads, under the same request-scoped RLS policy:
 * only approved passages in `current` or `superseded` publication
 * state are visible to the runtime role. Withdrawn and unapproved
 * rows are invisible by design, so this module never reports a
 * withdrawn/unapproved count — a `0` there would be a fabricated
 * claim, not a measurement. The response carries that limitation
 * explicitly (`visibility`) so the UI can state it instead of
 * implying the corpus has no withdrawn material.
 *
 * Aggregate-only: no passage body, title, or URL leaves the database
 * through this path. Nothing here mutates; there are no embeddings
 * or cache controls behind it.
 */
import { Prisma } from "@prisma/client";
import { prisma } from "../../db/client";

export interface KnowledgeDocumentCollectionCount {
  collectionKey: string;
  /** Approved, current passages in this collection. */
  currentPassages: number;
  /** Distinct documents among those passages. */
  documents: number;
}

export interface KnowledgeDocumentStats {
  readOnly: true;
  /** Approved passages in `current` publication state (runtime-visible). */
  currentPassages: number;
  /** Approved passages in `superseded` state (research-only, runtime-visible). */
  supersededPassages: number;
  /** Distinct documents among current passages. */
  currentDocuments: number;
  /** Distinct collections among current passages. */
  collections: number;
  /** Distinct publisher sources among current passages. */
  publisherSources: number;
  /** Newest `ingested_at` among runtime-visible passages, or null when empty. */
  lastIngestedAt: string | null;
  /** Newest `source_checked_at` among current passages, or null when none recorded. */
  lastSourceCheckedAt: string | null;
  /** Per-collection current counts, largest first, capped; see `collectionsTruncated`. */
  byCollection: KnowledgeDocumentCollectionCount[];
  /** True when more collections exist than `byCollection` lists. */
  collectionsTruncated: boolean;
  visibility: {
    /** Rows the runtime role can see; withdrawn/unapproved are excluded by RLS. */
    scope: "approved-current-and-superseded";
    withdrawnAndUnapprovedVisible: false;
  };
  generatedAt: string;
}

/** Cap on per-collection rows returned; the total `collections` count stays exact. */
export const DOCUMENT_STATS_COLLECTION_LIMIT = 50;

interface DocumentStatsSummaryRow {
  current_passages: bigint | number | string;
  superseded_passages: bigint | number | string;
  current_documents: bigint | number | string;
  collections: bigint | number | string;
  publisher_sources: bigint | number | string;
  last_ingested_at: Date | string | null;
  last_source_checked_at: Date | string | null;
}

interface DocumentStatsCollectionRow {
  collection_key: string;
  current_passages: bigint | number | string;
  documents: bigint | number | string;
}

function toCount(value: bigint | number | string, field: string): number {
  const count = typeof value === "bigint" ? Number(value) : Number(value);
  if (!Number.isSafeInteger(count) || count < 0) {
    throw new Error(`knowledge document stats: invalid ${field} count`);
  }
  return count;
}

function toIsoTimestamp(value: Date | string | null): string | null {
  if (value === null) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/**
 * Pure shaping of the two aggregate result sets. Kept separate from
 * the query so the honest-empty and truncation behavior is unit
 * tested without a database: an empty corpus reports real zeros
 * (measured), while a malformed count throws instead of rendering
 * as a plausible-looking number.
 */
export function shapeKnowledgeDocumentStats(
  summary: DocumentStatsSummaryRow,
  collectionRows: readonly DocumentStatsCollectionRow[],
  generatedAt: Date = new Date()
): KnowledgeDocumentStats {
  const collections = toCount(summary.collections, "collections");
  const byCollection = collectionRows
    .map((row) => ({
      collectionKey: row.collection_key,
      currentPassages: toCount(row.current_passages, "collection current_passages"),
      documents: toCount(row.documents, "collection documents"),
    }))
    .sort(
      (a, b) =>
        b.currentPassages - a.currentPassages ||
        (a.collectionKey < b.collectionKey ? -1 : a.collectionKey > b.collectionKey ? 1 : 0)
    )
    .slice(0, DOCUMENT_STATS_COLLECTION_LIMIT);

  return {
    readOnly: true,
    currentPassages: toCount(summary.current_passages, "current_passages"),
    supersededPassages: toCount(summary.superseded_passages, "superseded_passages"),
    currentDocuments: toCount(summary.current_documents, "current_documents"),
    collections,
    publisherSources: toCount(summary.publisher_sources, "publisher_sources"),
    lastIngestedAt: toIsoTimestamp(summary.last_ingested_at),
    lastSourceCheckedAt: toIsoTimestamp(summary.last_source_checked_at),
    byCollection,
    collectionsTruncated: collections > byCollection.length,
    visibility: {
      scope: "approved-current-and-superseded",
      withdrawnAndUnapprovedVisible: false,
    },
    generatedAt: generatedAt.toISOString(),
  };
}

/**
 * Live aggregate read. The WHERE clauses restate the admission rule
 * (approved + current/superseded) as defense in depth on top of RLS,
 * mirroring `fetchDocumentCandidates` in documentSearch.ts.
 */
export async function getKnowledgeDocumentStats(
  client: typeof prisma = prisma,
  now: Date = new Date()
): Promise<KnowledgeDocumentStats> {
  // Sequential, not Promise.all: the request-scoped session runs over
  // the shared pool, and parallel queries on it serialize anyway
  // (S094) — two awaited aggregates keep the ordering obvious.
  const summaryRows = await client.$queryRaw<DocumentStatsSummaryRow[]>(Prisma.sql`
      SELECT
        count(*) FILTER (WHERE publication_state = 'current') AS current_passages,
        count(*) FILTER (WHERE publication_state = 'superseded') AS superseded_passages,
        count(DISTINCT document_id) FILTER (WHERE publication_state = 'current') AS current_documents,
        count(DISTINCT collection_key) FILTER (WHERE publication_state = 'current') AS collections,
        count(DISTINCT publisher_source_key) FILTER (WHERE publication_state = 'current') AS publisher_sources,
        max(ingested_at) AS last_ingested_at,
        max(source_checked_at) FILTER (WHERE publication_state = 'current') AS last_source_checked_at
      FROM public.knowledge_document_passage
      WHERE review_state = 'approved'
        AND publication_state IN ('current', 'superseded')
    `);
  const collectionRows = await client.$queryRaw<DocumentStatsCollectionRow[]>(Prisma.sql`
      SELECT
        collection_key,
        count(*) AS current_passages,
        count(DISTINCT document_id) AS documents
      FROM public.knowledge_document_passage
      WHERE review_state = 'approved'
        AND publication_state = 'current'
      GROUP BY collection_key
      ORDER BY count(*) DESC, collection_key ASC
      LIMIT ${DOCUMENT_STATS_COLLECTION_LIMIT}
    `);

  const summary = summaryRows[0] ?? {
    current_passages: 0,
    superseded_passages: 0,
    current_documents: 0,
    collections: 0,
    publisher_sources: 0,
    last_ingested_at: null,
    last_source_checked_at: null,
  };
  return shapeKnowledgeDocumentStats(summary, collectionRows, now);
}
