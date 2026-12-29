import { clientFetch } from "./clientApi.ts";

/**
 * Settings Knowledge Engine live panel — web client for
 * GET /knowledge/documents/stats. Read-only aggregate counts over
 * the shared document index; the payload is validated before it is
 * rendered so a malformed or older-API response shows as
 * unavailable, never as plausible-looking zeros.
 */

export interface KnowledgeDocumentCollectionCount {
  collectionKey: string;
  currentPassages: number;
  documents: number;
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

/** Returns the stats only when every field is well-formed; otherwise null. */
export function parseKnowledgeDocumentStats(value: unknown): KnowledgeDocumentStats | null {
  if (typeof value !== "object" || value === null) return null;
  const stats = value as Record<string, unknown>;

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

  const visibility = stats.visibility as Record<string, unknown> | null;
  if (
    typeof visibility !== "object" ||
    visibility === null ||
    visibility.scope !== "approved-current-and-superseded" ||
    visibility.withdrawnAndUnapprovedVisible !== false
  ) {
    return null;
  }

  if (!Array.isArray(stats.byCollection)) return null;
  const byCollection: KnowledgeDocumentCollectionCount[] = [];
  for (const entry of stats.byCollection) {
    if (typeof entry !== "object" || entry === null) return null;
    const row = entry as Record<string, unknown>;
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
    byCollection,
    collectionsTruncated: stats.collectionsTruncated,
    visibility: {
      scope: "approved-current-and-superseded",
      withdrawnAndUnapprovedVisible: false,
    },
    generatedAt: stats.generatedAt,
  };
}

export async function fetchKnowledgeDocumentStats(): Promise<KnowledgeDocumentStats> {
  const payload = await clientFetch<unknown>("/knowledge/documents/stats");
  const stats = parseKnowledgeDocumentStats(payload);
  if (!stats) {
    throw new Error("Knowledge Engine counts returned an unexpected shape.");
  }
  return stats;
}
