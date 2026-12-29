import { clientFetch } from "./clientApi.ts";

/**
 * Settings Knowledge Engine live panel — web client for
 * GET /knowledge/documents/stats. Read-only aggregate counts over
 * the shared document index; the payload is validated before it is
 * rendered so a malformed or older-API response shows as
 * unavailable, never as plausible-looking zeros.
 *
 * Freshness semantics match the citation labels: a passage past its
 * authority kind's recheck window is stale and its citation reads
 * `Stale — last verified YYYY-MM-DD` with that passage's own
 * last-verified date. Unverified passages (no/future source check,
 * or a code-like authority with no effective start) are a separate
 * count and are never folded into the stale count.
 */

export interface KnowledgeDocumentCollectionCount {
  collectionKey: string;
  currentPassages: number;
  documents: number;
}

export type KnowledgeAuthorityKind =
  | "regulation"
  | "amendment"
  | "ordinance"
  | "agency-guidance"
  | "manufacturer-guidance"
  | "other";

/** Recheck windows by authority kind; mirrors the API's DOCUMENT_RECHECK_DAYS. */
export const KNOWLEDGE_RECHECK_WINDOW_DAYS: Record<KnowledgeAuthorityKind, number> = {
  regulation: 30,
  amendment: 30,
  ordinance: 30,
  "agency-guidance": 180,
  "manufacturer-guidance": 180,
  other: 180,
};

export interface KnowledgeDocumentAuthorityCount {
  authorityKind: KnowledgeAuthorityKind;
  recheckWindowDays: number;
  currentPassages: number;
  documents: number;
  stalePassages: number;
  staleDocuments: number;
  unverifiedPassages: number;
  nextRecheckDeadlineAt: string | null;
}

export interface KnowledgeDocumentFreshness {
  stalePassages: number;
  staleDocuments: number;
  oldestStaleSourceCheckedAt: string | null;
  newestStaleSourceCheckedAt: string | null;
  unverifiedPassages: number;
  unverifiedDocuments: number;
  nextRecheckDeadlineAt: string | null;
  passagesDueAtNextDeadline: number;
  documentsDueAtNextDeadline: number;
  nextDeadlineSourceCheckedEarliestAt: string | null;
  nextDeadlineSourceCheckedLatestAt: string | null;
  byAuthority: KnowledgeDocumentAuthorityCount[];
}

export interface KnowledgeDocumentStats {
  readOnly: true;
  currentPassages: number;
  supersededPassages: number;
  currentDocuments: number;
  collections: number;
  publisherSources: number;
  lastIngestedAt: string | null;
  lastSourceCheckedAt: string | null;
  freshness: KnowledgeDocumentFreshness;
  byCollection: KnowledgeDocumentCollectionCount[];
  collectionsTruncated: boolean;
  visibility: {
    scope: "approved-current-and-superseded";
    withdrawnAndUnapprovedVisible: false;
  };
  generatedAt: string;
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isTimestampOrNull(value: unknown): value is string | null {
  return value === null || (typeof value === "string" && !Number.isNaN(Date.parse(value)));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

const FRESHNESS_COUNT_FIELDS = [
  "stalePassages",
  "staleDocuments",
  "unverifiedPassages",
  "unverifiedDocuments",
  "passagesDueAtNextDeadline",
  "documentsDueAtNextDeadline",
] as const;

const FRESHNESS_TIMESTAMP_FIELDS = [
  "oldestStaleSourceCheckedAt",
  "newestStaleSourceCheckedAt",
  "nextRecheckDeadlineAt",
  "nextDeadlineSourceCheckedEarliestAt",
  "nextDeadlineSourceCheckedLatestAt",
] as const;

function parseFreshness(
  value: unknown,
  currentPassages: number
): KnowledgeDocumentFreshness | null {
  if (!isRecord(value)) return null;
  for (const field of FRESHNESS_COUNT_FIELDS) {
    if (!isCount(value[field])) return null;
  }
  for (const field of FRESHNESS_TIMESTAMP_FIELDS) {
    if (!isTimestampOrNull(value[field])) return null;
  }
  const freshness = value as unknown as KnowledgeDocumentFreshness;

  // Cross-field invariants the API guarantees; a payload breaking
  // them is malformed, not a panel state worth rendering.
  if (freshness.stalePassages + freshness.unverifiedPassages > currentPassages) return null;
  if (freshness.passagesDueAtNextDeadline > currentPassages) return null;
  if ((freshness.stalePassages === 0) !== (freshness.oldestStaleSourceCheckedAt === null)) {
    return null;
  }
  if ((freshness.stalePassages === 0) !== (freshness.newestStaleSourceCheckedAt === null)) {
    return null;
  }
  if ((freshness.nextRecheckDeadlineAt === null) !== (freshness.passagesDueAtNextDeadline === 0)) {
    return null;
  }
  if (
    (freshness.nextRecheckDeadlineAt === null) !==
    (freshness.nextDeadlineSourceCheckedEarliestAt === null)
  ) {
    return null;
  }
  if (
    (freshness.nextRecheckDeadlineAt === null) !==
    (freshness.nextDeadlineSourceCheckedLatestAt === null)
  ) {
    return null;
  }

  if (!Array.isArray(value.byAuthority)) return null;
  const byAuthority: KnowledgeDocumentAuthorityCount[] = [];
  const seenKinds = new Set<string>();
  for (const entry of value.byAuthority) {
    if (!isRecord(entry)) return null;
    const kind = entry.authorityKind;
    if (typeof kind !== "string" || !(kind in KNOWLEDGE_RECHECK_WINDOW_DAYS)) return null;
    if (seenKinds.has(kind)) return null;
    seenKinds.add(kind);
    const authorityKind = kind as KnowledgeAuthorityKind;
    if (entry.recheckWindowDays !== KNOWLEDGE_RECHECK_WINDOW_DAYS[authorityKind]) return null;
    for (const field of [
      "currentPassages",
      "documents",
      "stalePassages",
      "staleDocuments",
      "unverifiedPassages",
    ] as const) {
      if (!isCount(entry[field])) return null;
    }
    if (!isTimestampOrNull(entry.nextRecheckDeadlineAt)) return null;
    const row = entry as unknown as KnowledgeDocumentAuthorityCount;
    if (row.stalePassages + row.unverifiedPassages > row.currentPassages) return null;
    byAuthority.push({
      authorityKind,
      recheckWindowDays: row.recheckWindowDays,
      currentPassages: row.currentPassages,
      documents: row.documents,
      stalePassages: row.stalePassages,
      staleDocuments: row.staleDocuments,
      unverifiedPassages: row.unverifiedPassages,
      nextRecheckDeadlineAt: row.nextRecheckDeadlineAt,
    });
  }
  // The breakdown covers every current passage exactly once.
  const sum = (pick: (row: KnowledgeDocumentAuthorityCount) => number) =>
    byAuthority.reduce((total, row) => total + pick(row), 0);
  if (sum((row) => row.currentPassages) !== currentPassages) return null;
  if (sum((row) => row.stalePassages) !== freshness.stalePassages) return null;
  if (sum((row) => row.unverifiedPassages) !== freshness.unverifiedPassages) return null;

  return { ...freshness, byAuthority };
}

/** Returns the stats only when every field is well-formed; otherwise null. */
export function parseKnowledgeDocumentStats(value: unknown): KnowledgeDocumentStats | null {
  if (!isRecord(value)) return null;
  const stats = value;

  if (stats.readOnly !== true) return null;
  for (const field of [
    "currentPassages",
    "supersededPassages",
    "currentDocuments",
    "collections",
    "publisherSources",
  ] as const) {
    if (!isCount(stats[field])) return null;
  }
  if (!isTimestampOrNull(stats.lastIngestedAt)) return null;
  if (!isTimestampOrNull(stats.lastSourceCheckedAt)) return null;
  if (typeof stats.collectionsTruncated !== "boolean") return null;
  if (typeof stats.generatedAt !== "string" || Number.isNaN(Date.parse(stats.generatedAt))) return null;

  const freshness = parseFreshness(stats.freshness, stats.currentPassages as number);
  if (!freshness) return null;

  const visibility = stats.visibility;
  if (
    !isRecord(visibility) ||
    visibility.scope !== "approved-current-and-superseded" ||
    visibility.withdrawnAndUnapprovedVisible !== false
  ) {
    return null;
  }

  if (!Array.isArray(stats.byCollection)) return null;
  const byCollection: KnowledgeDocumentCollectionCount[] = [];
  for (const entry of stats.byCollection) {
    if (!isRecord(entry)) return null;
    const row = entry;
    if (typeof row.collectionKey !== "string" || row.collectionKey.length === 0) return null;
    if (!isCount(row.currentPassages) || !isCount(row.documents)) return null;
    byCollection.push({
      collectionKey: row.collectionKey,
      currentPassages: row.currentPassages,
      documents: row.documents,
    });
  }

  return {
    readOnly: true,
    currentPassages: stats.currentPassages as number,
    supersededPassages: stats.supersededPassages as number,
    currentDocuments: stats.currentDocuments as number,
    collections: stats.collections as number,
    publisherSources: stats.publisherSources as number,
    lastIngestedAt: stats.lastIngestedAt,
    lastSourceCheckedAt: stats.lastSourceCheckedAt,
    freshness,
    byCollection,
    collectionsTruncated: stats.collectionsTruncated,
    visibility: {
      scope: "approved-current-and-superseded",
      withdrawnAndUnapprovedVisible: false,
    },
    generatedAt: stats.generatedAt,
  };
}

/** How far ahead the panel warns about an upcoming recheck deadline. */
export const KNOWLEDGE_RECHECK_WARNING_DAYS = 14;

export interface KnowledgeFreshnessNotice {
  kind: "stale" | "deadline" | "unverified";
  headline: string;
  detail: string;
}

function formatCount(value: number): string {
  return value.toLocaleString("en-US");
}

function isoDatePart(value: string): string {
  return new Date(value).toISOString().slice(0, 10);
}

/**
 * The stale citation label for a cohort: the literal
 * `Stale — last verified YYYY-MM-DD` when every passage in the
 * cohort shares one last-verified date, otherwise the date range
 * with each passage carrying its own date.
 */
function staleLabelForCohort(earliestAt: string, latestAt: string): string {
  const earliest = isoDatePart(earliestAt);
  const latest = isoDatePart(latestAt);
  if (earliest === latest) return `“Stale — last verified ${earliest}”`;
  return `“Stale — last verified …” with each passage's own last-verified date (${earliest} to ${latest})`;
}

/**
 * Warning notices for the panel, derived only from the measured
 * freshness counts: already-stale passages, a recheck deadline
 * inside the warning window (with the cohort that flips at that
 * instant), and unverified passages counted separately from stale.
 * An all-current corpus with no near deadline yields no notices.
 */
export function knowledgeFreshnessNotices(
  stats: KnowledgeDocumentStats,
  now: Date = new Date(stats.generatedAt)
): KnowledgeFreshnessNotice[] {
  const { freshness } = stats;
  const notices: KnowledgeFreshnessNotice[] = [];

  if (freshness.stalePassages > 0 && freshness.oldestStaleSourceCheckedAt && freshness.newestStaleSourceCheckedAt) {
    notices.push({
      kind: "stale",
      headline: `${formatCount(freshness.stalePassages)} passages (${formatCount(freshness.staleDocuments)} documents) are stale`,
      detail:
        `Their citations read ${staleLabelForCohort(freshness.oldestStaleSourceCheckedAt, freshness.newestStaleSourceCheckedAt)}. ` +
        "Stale material stays searchable and citable with that label — it is a warning, not a removal — until it is recollected and rechecked.",
    });
  }

  if (freshness.nextRecheckDeadlineAt) {
    const deadlineMs = Date.parse(freshness.nextRecheckDeadlineAt);
    const warningMs = KNOWLEDGE_RECHECK_WARNING_DAYS * 24 * 60 * 60 * 1000;
    if (deadlineMs >= now.getTime() && deadlineMs - now.getTime() <= warningMs) {
      const cohortLabel =
        freshness.nextDeadlineSourceCheckedEarliestAt && freshness.nextDeadlineSourceCheckedLatestAt
          ? staleLabelForCohort(
              freshness.nextDeadlineSourceCheckedEarliestAt,
              freshness.nextDeadlineSourceCheckedLatestAt
            )
          : "“Stale — last verified …”";
      notices.push({
        kind: "deadline",
        headline: `Recheck deadline approaching: ${freshness.nextRecheckDeadlineAt}`,
        detail:
          `${formatCount(freshness.passagesDueAtNextDeadline)} passages (${formatCount(freshness.documentsDueAtNextDeadline)} documents) ` +
          `flip to ${cohortLabel} just after that instant unless their sources are rechecked first.`,
      });
    }
  }

  if (freshness.unverifiedPassages > 0) {
    notices.push({
      kind: "unverified",
      headline: `${formatCount(freshness.unverifiedPassages)} passages (${formatCount(freshness.unverifiedDocuments)} documents) are unverified`,
      detail:
        "Their freshness cannot be confirmed (no recorded source check, a future-dated check, or a code-like authority with no effective start). " +
        "They are counted separately from stale passages and their citations carry the unverified label, not the stale one.",
    });
  }

  return notices;
}

export async function fetchKnowledgeDocumentStats(): Promise<KnowledgeDocumentStats> {
  const payload = await clientFetch<unknown>("/knowledge/documents/stats");
  const stats = parseKnowledgeDocumentStats(payload);
  if (!stats) {
    throw new Error("Knowledge Engine counts returned an unexpected shape.");
  }
  return stats;
}
