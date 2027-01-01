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
 * Freshness counts mirror `freshnessForPassage` in documentSearch.ts
 * exactly, so the panel can never disagree with the label a citation
 * carries: a current passage is stale only when it has a recorded,
 * non-future source check, a known effective start (code-like
 * authorities), and `now - source_checked_at` exceeds its authority
 * kind's recheck window (`DOCUMENT_RECHECK_DAYS`: 30 days for
 * regulation/amendment/ordinance, 180 for guidance/other). Passages
 * failing the check-date/applicability preconditions are counted as
 * unverified, never as stale — their citation label is the
 * unverified one, and the stale label is
 * `Stale — last verified YYYY-MM-DD` with each passage's own
 * last-verified date. The next recheck deadline is the earliest
 * `source_checked_at + window` among current, verifiable passages
 * not yet past it, with the size of the cohort flipping at that
 * instant, so the panel can warn before a cohort goes stale instead
 * of only reporting it afterwards.
 *
 * Aggregate-only: no passage body, title, or URL leaves the database
 * through this path. Nothing here mutates; there are no embeddings
 * or cache controls behind it.
 */
import { Prisma } from "../../generated/prisma/client";
import { prisma } from "../../db/client";
import {
  DOCUMENT_MATERIAL_EFFECTIVE_START_KINDS,
  DOCUMENT_RECHECK_DAYS,
  ELECTRICAL_GOVERNING_EFFECTIVE_FROM,
  ELECTRICAL_REGISTER_EFFECTIVE_FROM,
  ELECTRICAL_TRANSITION_GOVERNS_UNTIL,
  PLUMBING_LSA_26_128_EFFECTIVE_FROM,
  type DocumentAuthorityKind,
} from "./documentSearch";

export interface KnowledgeDocumentCollectionCount {
  collectionKey: string;
  /** Approved, current passages in this collection. */
  currentPassages: number;
  /** Distinct documents among those passages. */
  documents: number;
}

export interface KnowledgeDocumentAuthorityCount {
  authorityKind: DocumentAuthorityKind;
  /** Recheck window for this kind, from `DOCUMENT_RECHECK_DAYS`. */
  recheckWindowDays: number;
  /** Approved, current passages of this authority kind. */
  currentPassages: number;
  /** Distinct documents among those passages. */
  documents: number;
  /** Current passages past the recheck window (citation-labelled stale). */
  stalePassages: number;
  /** Distinct documents among the stale passages. */
  staleDocuments: number;
  /** Current passages whose freshness cannot be verified (see module doc). */
  unverifiedPassages: number;
  /** Earliest upcoming recheck deadline for this kind, or null when none. */
  nextRecheckDeadlineAt: string | null;
}

export interface KnowledgeDocumentFreshness {
  /** Current passages past their recheck window at `generatedAt`. */
  stalePassages: number;
  /** Distinct documents among the stale passages. */
  staleDocuments: number;
  /** Oldest `source_checked_at` among stale passages (the oldest stale label date). */
  oldestStaleSourceCheckedAt: string | null;
  /** Newest `source_checked_at` among stale passages. */
  newestStaleSourceCheckedAt: string | null;
  /**
   * Current passages that are unverified rather than stale/current:
   * no recorded check, a future-dated check, or a code-like authority
   * with no effective start. Counted separately so they are never
   * folded into the stale count.
   */
  unverifiedPassages: number;
  unverifiedDocuments: number;
  /**
   * Earliest upcoming recheck deadline among current, verifiable
   * passages (`source_checked_at + window`, not yet past at
   * `generatedAt`), or null when every verifiable passage is already
   * stale or none exists. Passages flip to the stale label just
   * after this instant unless rechecked first.
   */
  nextRecheckDeadlineAt: string | null;
  /** Passages whose deadline is exactly `nextRecheckDeadlineAt`. */
  passagesDueAtNextDeadline: number;
  /** Distinct documents among the passages due at the next deadline. */
  documentsDueAtNextDeadline: number;
  /** Earliest `source_checked_at` in the next-deadline cohort. */
  nextDeadlineSourceCheckedEarliestAt: string | null;
  /** Latest `source_checked_at` in the next-deadline cohort. */
  nextDeadlineSourceCheckedLatestAt: string | null;
  /** Per-authority-kind breakdown, largest current count first. */
  byAuthority: KnowledgeDocumentAuthorityCount[];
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
  /** Stale/unverified counts, next recheck deadline, per-authority breakdown. */
  freshness: KnowledgeDocumentFreshness;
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

type CountValue = bigint | number | string;

interface DocumentStatsSummaryRow {
  current_passages: CountValue;
  superseded_passages: CountValue;
  current_documents: CountValue;
  collections: CountValue;
  publisher_sources: CountValue;
  last_ingested_at: Date | string | null;
  last_source_checked_at: Date | string | null;
  stale_passages: CountValue;
  stale_documents: CountValue;
  oldest_stale_source_checked_at: Date | string | null;
  newest_stale_source_checked_at: Date | string | null;
  unverified_passages: CountValue;
  unverified_documents: CountValue;
  next_recheck_deadline_at: Date | string | null;
  passages_due_at_next_deadline: CountValue;
  documents_due_at_next_deadline: CountValue;
  next_deadline_source_checked_earliest_at: Date | string | null;
  next_deadline_source_checked_latest_at: Date | string | null;
}

interface DocumentStatsCollectionRow {
  collection_key: string;
  current_passages: CountValue;
  documents: CountValue;
}

interface DocumentStatsAuthorityRow {
  authority_kind: string;
  current_passages: CountValue;
  documents: CountValue;
  stale_passages: CountValue;
  stale_documents: CountValue;
  unverified_passages: CountValue;
  next_recheck_deadline_at: Date | string | null;
}

function toCount(value: CountValue, field: string): number {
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

function toAuthorityKind(value: string): DocumentAuthorityKind {
  if (!(value in DOCUMENT_RECHECK_DAYS)) {
    // An authority kind outside the importer enum has no defined
    // recheck window; failing the read is honest, inventing a window
    // (or labelling the passages current) is not.
    throw new Error(`knowledge document stats: unknown authority_kind ${value}`);
  }
  return value as DocumentAuthorityKind;
}

/**
 * Pure shaping of the aggregate result sets. Kept separate from the
 * query so the honest-empty and truncation behavior is unit tested
 * without a database: an empty corpus reports real zeros (measured),
 * while a malformed count throws instead of rendering as a
 * plausible-looking number.
 */
export function shapeKnowledgeDocumentStats(
  summary: DocumentStatsSummaryRow,
  collectionRows: readonly DocumentStatsCollectionRow[],
  authorityRows: readonly DocumentStatsAuthorityRow[] = [],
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

  const byAuthority = authorityRows
    .map((row) => {
      const authorityKind = toAuthorityKind(row.authority_kind);
      return {
        authorityKind,
        recheckWindowDays: DOCUMENT_RECHECK_DAYS[authorityKind],
        currentPassages: toCount(row.current_passages, "authority current_passages"),
        documents: toCount(row.documents, "authority documents"),
        stalePassages: toCount(row.stale_passages, "authority stale_passages"),
        staleDocuments: toCount(row.stale_documents, "authority stale_documents"),
        unverifiedPassages: toCount(row.unverified_passages, "authority unverified_passages"),
        nextRecheckDeadlineAt: toIsoTimestamp(row.next_recheck_deadline_at),
      };
    })
    .sort(
      (a, b) =>
        b.currentPassages - a.currentPassages ||
        (a.authorityKind < b.authorityKind ? -1 : a.authorityKind > b.authorityKind ? 1 : 0)
    );

  return {
    readOnly: true,
    currentPassages: toCount(summary.current_passages, "current_passages"),
    supersededPassages: toCount(summary.superseded_passages, "superseded_passages"),
    currentDocuments: toCount(summary.current_documents, "current_documents"),
    collections,
    publisherSources: toCount(summary.publisher_sources, "publisher_sources"),
    lastIngestedAt: toIsoTimestamp(summary.last_ingested_at),
    lastSourceCheckedAt: toIsoTimestamp(summary.last_source_checked_at),
    freshness: {
      stalePassages: toCount(summary.stale_passages, "stale_passages"),
      staleDocuments: toCount(summary.stale_documents, "stale_documents"),
      oldestStaleSourceCheckedAt: toIsoTimestamp(summary.oldest_stale_source_checked_at),
      newestStaleSourceCheckedAt: toIsoTimestamp(summary.newest_stale_source_checked_at),
      unverifiedPassages: toCount(summary.unverified_passages, "unverified_passages"),
      unverifiedDocuments: toCount(summary.unverified_documents, "unverified_documents"),
      nextRecheckDeadlineAt: toIsoTimestamp(summary.next_recheck_deadline_at),
      passagesDueAtNextDeadline: toCount(
        summary.passages_due_at_next_deadline,
        "passages_due_at_next_deadline"
      ),
      documentsDueAtNextDeadline: toCount(
        summary.documents_due_at_next_deadline,
        "documents_due_at_next_deadline"
      ),
      nextDeadlineSourceCheckedEarliestAt: toIsoTimestamp(
        summary.next_deadline_source_checked_earliest_at
      ),
      nextDeadlineSourceCheckedLatestAt: toIsoTimestamp(
        summary.next_deadline_source_checked_latest_at
      ),
      byAuthority,
    },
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
 * SQL fragments classifying current passages exactly as
 * `freshnessForPassage` does. The window CASE is generated from
 * `DOCUMENT_RECHECK_DAYS` so the aggregate and the citation label
 * share one source of truth; an authority kind outside the enum
 * yields a NULL window, lands in the unverified bucket, and then
 * fails shaping (`toAuthorityKind`) rather than being miscounted.
 */
export function classifiedCurrentPassagesSql(now: Date): Prisma.Sql {
  const windowCases = Prisma.join(
    (Object.entries(DOCUMENT_RECHECK_DAYS) as Array<[DocumentAuthorityKind, number]>).map(
      ([kind, days]) => Prisma.sql`WHEN ${kind} THEN ${days}`
    ),
    " "
  );
  const materialStartKinds = Prisma.join([...DOCUMENT_MATERIAL_EFFECTIVE_START_KINDS]);
  return Prisma.sql`
    SELECT
      document_id,
      authority_kind,
      source_checked_at,
      (source_checked_at + (recheck_window_days * interval '1 day')) AS recheck_deadline_at,
      -- Passage-level overrides, mirroring freshnessForPassage
      -- precedence exactly (UX-2): undated plumbing and electrical
      -- transition rows are unverified; superseded plumbing rows are
      -- stale even when their check clock looks fresh. Constants are
      -- imported from documentSearch so label and aggregate share
      -- one source of truth.
      (
        NOT is_governing_electrical_expired
        AND (
        is_undated_plumbing
        OR is_electrical_transition
        OR (
          NOT is_superseded_plumbing
          AND (
            recheck_window_days IS NULL
            OR source_checked_at IS NULL
            OR source_checked_at > ${now}::timestamptz
            OR (authority_kind IN (${materialStartKinds}) AND effective_from IS NULL)
          )
        )
        )
      ) AS is_unverified,
      (
        is_superseded_plumbing
        OR is_governing_electrical_expired
        OR (
          NOT is_undated_plumbing
          AND NOT is_electrical_transition
          AND recheck_window_days IS NOT NULL
          AND source_checked_at IS NOT NULL
          AND source_checked_at <= ${now}::timestamptz
          AND NOT (authority_kind IN (${materialStartKinds}) AND effective_from IS NULL)
          AND ${now}::timestamptz - source_checked_at > recheck_window_days * interval '1 day'
        )
      ) AS is_stale
    FROM (
      SELECT
        document_id,
        authority_kind,
        source_checked_at,
        effective_from,
        (title ~ '^675 IAC 16-1\\.4-' AND effective_from IS NULL)
          AS is_undated_plumbing,
        (
          title ~ '^675 IAC 17-1\\.9-'
          AND effective_from IS NOT NULL
          AND effective_from >= ${ELECTRICAL_REGISTER_EFFECTIVE_FROM}::date
          AND ${now}::date < ${ELECTRICAL_TRANSITION_GOVERNS_UNTIL}::date
        ) AS is_electrical_transition,
        (
          title ~ '^675 IAC 16-1\\.4-'
          AND effective_from IS NOT NULL
          AND effective_from < ${PLUMBING_LSA_26_128_EFFECTIVE_FROM}::date
        ) AS is_superseded_plumbing,
        (
          title ~ '^675 IAC 17-1\\.8-'
          AND effective_from IS NOT NULL
          AND effective_from <= ${ELECTRICAL_GOVERNING_EFFECTIVE_FROM}::date
          AND ${now}::date >= ${ELECTRICAL_TRANSITION_GOVERNS_UNTIL}::date
        ) AS is_governing_electrical_expired,
        CASE authority_kind ${windowCases} ELSE NULL END AS recheck_window_days
      FROM public.knowledge_document_passage
      WHERE review_state = 'approved'
        AND publication_state = 'current'
    ) AS windowed
  `;
}

/**
 * Live aggregate read. The WHERE clauses restate the admission rule
 * (approved + current/superseded) as defense in depth on top of RLS,
 * mirroring `fetchDocumentCandidates` in documentSearch.ts. Freshness
 * is classified against the same `now` stamped as `generatedAt`, so
 * the counts and the timestamp they were measured at agree.
 */
export async function getKnowledgeDocumentStats(
  client: typeof prisma = prisma,
  now: Date = new Date()
): Promise<KnowledgeDocumentStats> {
  // Sequential, not Promise.all: the request-scoped session runs over
  // the shared pool, and parallel queries on it serialize anyway
  // (S094) — awaited aggregates keep the ordering obvious.
  const summaryRows = await client.$queryRaw<DocumentStatsSummaryRow[]>(Prisma.sql`
      WITH classified AS (${classifiedCurrentPassagesSql(now)}),
      next_deadline AS (
        SELECT min(recheck_deadline_at) AS deadline_at
        FROM classified
        WHERE NOT is_unverified AND NOT is_stale
          AND recheck_deadline_at >= ${now}::timestamptz
      )
      SELECT
        (SELECT count(*) FROM public.knowledge_document_passage
          WHERE review_state = 'approved' AND publication_state = 'current')
          AS current_passages,
        (SELECT count(*) FROM public.knowledge_document_passage
          WHERE review_state = 'approved' AND publication_state = 'superseded')
          AS superseded_passages,
        (SELECT count(DISTINCT document_id) FROM classified) AS current_documents,
        (SELECT count(DISTINCT collection_key) FROM public.knowledge_document_passage
          WHERE review_state = 'approved' AND publication_state = 'current')
          AS collections,
        (SELECT count(DISTINCT publisher_source_key) FROM public.knowledge_document_passage
          WHERE review_state = 'approved' AND publication_state = 'current')
          AS publisher_sources,
        (SELECT max(ingested_at) FROM public.knowledge_document_passage
          WHERE review_state = 'approved'
            AND publication_state IN ('current', 'superseded'))
          AS last_ingested_at,
        (SELECT max(source_checked_at) FROM classified) AS last_source_checked_at,
        (SELECT count(*) FROM classified WHERE is_stale) AS stale_passages,
        (SELECT count(DISTINCT document_id) FROM classified WHERE is_stale)
          AS stale_documents,
        (SELECT min(source_checked_at) FROM classified WHERE is_stale)
          AS oldest_stale_source_checked_at,
        (SELECT max(source_checked_at) FROM classified WHERE is_stale)
          AS newest_stale_source_checked_at,
        (SELECT count(*) FROM classified WHERE is_unverified) AS unverified_passages,
        (SELECT count(DISTINCT document_id) FROM classified WHERE is_unverified)
          AS unverified_documents,
        (SELECT deadline_at FROM next_deadline) AS next_recheck_deadline_at,
        (SELECT count(*) FROM classified, next_deadline
          WHERE NOT is_unverified AND NOT is_stale AND recheck_deadline_at = deadline_at)
          AS passages_due_at_next_deadline,
        (SELECT count(DISTINCT document_id) FROM classified, next_deadline
          WHERE NOT is_unverified AND NOT is_stale AND recheck_deadline_at = deadline_at)
          AS documents_due_at_next_deadline,
        (SELECT min(source_checked_at) FROM classified, next_deadline
          WHERE NOT is_unverified AND NOT is_stale AND recheck_deadline_at = deadline_at)
          AS next_deadline_source_checked_earliest_at,
        (SELECT max(source_checked_at) FROM classified, next_deadline
          WHERE NOT is_unverified AND NOT is_stale AND recheck_deadline_at = deadline_at)
          AS next_deadline_source_checked_latest_at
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
  const authorityRows = await client.$queryRaw<DocumentStatsAuthorityRow[]>(Prisma.sql`
      WITH classified AS (${classifiedCurrentPassagesSql(now)})
      SELECT
        authority_kind,
        count(*) AS current_passages,
        count(DISTINCT document_id) AS documents,
        count(*) FILTER (WHERE is_stale) AS stale_passages,
        count(DISTINCT document_id) FILTER (WHERE is_stale) AS stale_documents,
        count(*) FILTER (WHERE is_unverified) AS unverified_passages,
        min(recheck_deadline_at) FILTER (
          WHERE NOT is_unverified AND NOT is_stale AND recheck_deadline_at >= ${now}::timestamptz
        ) AS next_recheck_deadline_at
      FROM classified
      GROUP BY authority_kind
      ORDER BY count(*) DESC, authority_kind ASC
    `);

  const summary = summaryRows[0] ?? {
    current_passages: 0,
    superseded_passages: 0,
    current_documents: 0,
    collections: 0,
    publisher_sources: 0,
    last_ingested_at: null,
    last_source_checked_at: null,
    stale_passages: 0,
    stale_documents: 0,
    oldest_stale_source_checked_at: null,
    newest_stale_source_checked_at: null,
    unverified_passages: 0,
    unverified_documents: 0,
    next_recheck_deadline_at: null,
    passages_due_at_next_deadline: 0,
    documents_due_at_next_deadline: 0,
    next_deadline_source_checked_earliest_at: null,
    next_deadline_source_checked_latest_at: null,
  };
  return shapeKnowledgeDocumentStats(summary, collectionRows, authorityRows, now);
}
