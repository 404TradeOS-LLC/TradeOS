import "server-only";
import { apiFetch } from "@/lib/api";

export type DocumentAuthorityKind =
  | "regulation"
  | "amendment"
  | "ordinance"
  | "agency-guidance"
  | "manufacturer-guidance"
  | "other";

export type DocumentFreshnessStatus = "current" | "stale" | "superseded" | "unverified";

export interface DocumentFreshness {
  status: DocumentFreshnessStatus;
  label: string;
  lastVerified: string | null;
  supersededByRevisionId: string | null;
}

export interface DocumentSearchResult {
  passageId: string;
  documentId: string;
  revisionId: string;
  passageOrdinal: number;
  title: string;
  publisher: string;
  canonicalUrl: string;
  sourceLocator: string;
  snippet: string;
  edition: string | null;
  authorityKind: DocumentAuthorityKind;
  jurisdictionKey: string;
  applicabilityTags: string[];
  tradeTags: string[];
  productKeys: string[];
  publishedOn: string | null;
  effectiveFrom: string | null;
  effectiveTo: string | null;
  freshness: DocumentFreshness;
  rank: number;
}

export interface DocumentSearchPage {
  results: DocumentSearchResult[];
  nextCursor: string | null;
  totalAdmitted: number;
}

export interface DocumentSearchQuery {
  q: string;
  trade?: string;
  authorityKind?: DocumentAuthorityKind;
  jurisdiction?: string;
  edition?: string;
  product?: string;
}

/**
 * AIE-011 §6 — the catalog References view reads through the same
 * server-side search service Athena uses. Read-only; the response
 * carries snippets and citation metadata, never full rows.
 */
export function getCostbookDocumentReferences(
  token: string,
  query: DocumentSearchQuery,
): Promise<DocumentSearchPage> {
  const params = new URLSearchParams({ q: query.q });
  if (query.trade) params.set("trade", query.trade);
  if (query.authorityKind) params.set("authorityKind", query.authorityKind);
  if (query.jurisdiction) params.set("jurisdiction", query.jurisdiction);
  if (query.edition) params.set("edition", query.edition);
  if (query.product) params.set("product", query.product);
  return apiFetch<DocumentSearchPage>(`/api/v1/knowledge/documents/search?${params.toString()}`, {
    token,
    cache: "no-store",
  });
}
