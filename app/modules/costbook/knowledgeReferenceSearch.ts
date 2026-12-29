import { ApiError } from "../../backend/middleware/errorHandler";
import { searchKnowledge } from "../knowledge-runtime/repository";
import type { KnowledgeSearchResult } from "../knowledge-runtime/types";
import {
  catalogFilterKey,
  decodeCatalogCursor,
  encodeCatalogCursor,
  type CatalogOrder,
  type CatalogPage,
  type CatalogQuery,
} from "../shared/catalog-query";
import type { CostDataProvenanceStatus } from "./provenance";
import type { CostItemDTO } from "../cost-database/types";
import type { AssemblyDTO } from "../assemblies-database/types";

/**
 * Knowledge Engine reference fallback for Costbook search (beta item #5).
 *
 * The Dec 1 staging test exposed a dataset mismatch: Athena Review counts
 * the vendored Knowledge Engine dataset (293 assemblies / 1,802 cost
 * items), but Costbook search queried only the org-scoped `costItem` /
 * `assembly` tables — empty on a fresh org, so "window" returned nothing
 * even though the vendored data holds 45 matching items and 2 matching
 * assemblies. The org tables are still the pricing authority; the vendored
 * dataset is shared reference data, not tenant data, so surfacing it
 * cannot leak one org's rows to another.
 *
 * Contract:
 * - Org rows always come first. Reference rows only fill the remainder
 *   (search) or only appear when a bare text search finds no org rows at
 *   all (browse list pages).
 * - Reference rows are read-only by construction: synthetic `knowledge:`
 *   ids (no DB row exists behind them), `orgId: null`, empty code /
 *   subcategory, and an explicit `source: "knowledge-reference"` marker
 *   the UI must honor — no edit, deactivate, install, or add-to-estimate
 *   action may accept one. Importing a reference row into the org's
 *   Costbook stays with the existing research-review promotion flow.
 * - Pricing is never presented as verified: `provenanceStatus` is copied
 *   from the corpus record (the 2026-09-08 audit found 1,795 of 1,795
 *   items carry no item-level source trail, so this is
 *   "unverified-legacy" in practice — except the seven founder-rate
 *   punch-list lines added Dec 3, 2026, which carry "documented") and
 *   `referenceUnitCost` is the corpus total unit cost only when it is a
 *   finite positive number, otherwise null.
 *
 * Pure: no Prisma, no organization, no I/O beyond the cached Knowledge
 * Engine snapshot `searchKnowledge` already loads. The loader resolves
 * the vendored `costbook.json` + `assembly-index.json` once per process
 * (see `app/modules/knowledge-runtime/loader.ts` + `cache.ts`).
 */

export const KNOWLEDGE_REFERENCE_SOURCE = "knowledge-reference" as const;
export type KnowledgeReferenceSource = typeof KNOWLEDGE_REFERENCE_SOURCE;

export const KNOWLEDGE_REFERENCE_ID_PREFIX = "knowledge:";

/** A `knowledge:<corpus-id>` id names a vendored reference row, never a DB row. */
export function isKnowledgeReferenceId(id: string): boolean {
  return id.startsWith(KNOWLEDGE_REFERENCE_ID_PREFIX);
}

export function toKnowledgeReferenceId(knowledgeId: string): string {
  return `${KNOWLEDGE_REFERENCE_ID_PREFIX}${knowledgeId}`;
}

function referenceUnitCost(result: KnowledgeSearchResult): number | null {
  const raw = result.metadata?.totalUnitCost;
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0) return null;
  return raw;
}

function provenanceStatus(result: KnowledgeSearchResult): CostDataProvenanceStatus {
  return result.provenanceStatus;
}

/** Corpus sourceDate when the record carries one; null otherwise (never invented). */
function priceAsOf(result: KnowledgeSearchResult): string | null {
  const raw = result.metadata?.sourceDate;
  return typeof raw === "string" && /^\d{4}-\d{2}-\d{2}/.test(raw) ? raw.slice(0, 10) : null;
}

export function toReferenceCostItem(result: KnowledgeSearchResult): CostItemDTO {
  return {
    id: toKnowledgeReferenceId(result.id),
    orgId: null,
    subcategoryId: "",
    code: "",
    name: result.name,
    unitOfMeasure: result.unitOfMeasure ?? "",
    productionRate: null,
    laborRateId: null,
    materialId: null,
    equipmentId: null,
    subcontractorId: null,
    isActive: true,
    source: KNOWLEDGE_REFERENCE_SOURCE,
    provenanceStatus: provenanceStatus(result),
    referenceUnitCost: referenceUnitCost(result),
    priceAsOf: priceAsOf(result),
  };
}

export function toReferenceAssembly(result: KnowledgeSearchResult): AssemblyDTO {
  return {
    id: toKnowledgeReferenceId(result.id),
    orgId: null,
    code: "",
    name: result.name,
    unitOfMeasure: result.unitOfMeasure ?? "",
    description: result.description,
    isTemplate: false,
    isActive: true,
    installedRecipeId: null,
    installedRecipeVersion: null,
    installedAt: null,
    currentRecipeVersion: null,
    updateAvailable: false,
    wasteOverridePct: null,
    productionRateFactor: null,
    source: KNOWLEDGE_REFERENCE_SOURCE,
    provenanceStatus: provenanceStatus(result),
    priceAsOf: priceAsOf(result),
  };
}

/** Knowledge Engine cost-item matches for a query, best confidence first. Empty for a blank query. */
export function searchReferenceCostItems(query: string, limit: number): CostItemDTO[] {
  if (!query.trim()) return [];
  return searchKnowledge({ query, type: "costItem", limit }).map(toReferenceCostItem);
}

/** Knowledge Engine assembly matches for a query, best confidence first. Empty for a blank query. */
export function searchReferenceAssemblies(query: string, limit: number): AssemblyDTO[] {
  if (!query.trim()) return [];
  return searchKnowledge({ query, type: "assembly", limit }).map(toReferenceAssembly);
}

/**
 * Every Knowledge Engine match for a query, in confidence order. The
 * corpus is vendored and in-memory (1,802 items / 289 assemblies), so
 * fetching the full match set and paging in memory is cheap — and it is
 * the only way to report a true total and a continuation cursor instead
 * of silently treating the first page as the entire result set.
 */
export function searchAllReferenceCostItems(query: string): CostItemDTO[] {
  if (!query.trim()) return [];
  return searchKnowledge({ query, type: "costItem", limit: Number.MAX_SAFE_INTEGER }).map(toReferenceCostItem);
}

/** Every Knowledge Engine assembly match for a query, in confidence order. */
export function searchAllReferenceAssemblies(query: string): AssemblyDTO[] {
  if (!query.trim()) return [];
  return searchKnowledge({ query, type: "assembly", limit: Number.MAX_SAFE_INTEGER }).map(toReferenceAssembly);
}

type ReferenceRow = { id: string; name: string; code: string };

/**
 * Apply the catalog page's requested ordering to reference rows. Name and
 * code sort on the row values; `createdAt`/`updatedAt` have no meaning for
 * reference rows (no DB row, no timestamps), so they degrade to name
 * order rather than to the confidence order the corpus search returns.
 * `id` is the deterministic tie-breaker, matching the org catalog pages.
 */
export function sortReferenceRows<T extends ReferenceRow>(rows: T[], sort: string, order: CatalogOrder): T[] {
  const direction = order === "desc" ? -1 : 1;
  const key = (row: T): string => (sort === "code" ? row.code : row.name);
  return [...rows].sort((a, b) => {
    const byKey = key(a).localeCompare(key(b));
    if (byKey !== 0) return direction * byKey;
    // Same key (e.g. every reference code is "") falls through to name,
    // then to id — so the order is total and a cursor can resume it.
    if (sort === "code") {
      const byName = a.name.localeCompare(b.name);
      if (byName !== 0) return direction * byName;
    }
    return direction * a.id.localeCompare(b.id);
  });
}

/**
 * Page a full reference match set the way `pageCatalogRows` pages org
 * rows: true total, only the requested slice, and an opaque continuation
 * cursor (same versioned format, bound to the same query) while more
 * references remain. The cursor resumes after the (name, id) pair it
 * encodes; a cursor from another query, sort, or direction is a 400,
 * mirroring the org catalog behavior.
 */
export function pageReferenceResults<T extends ReferenceRow>(rows: T[], query: CatalogQuery): CatalogPage<T> {
  const sorted = sortReferenceRows(rows, query.sort, query.order);
  let start = 0;
  if (query.cursor) {
    const cursor = decodeCatalogCursor(query.cursor);
    if (cursor.s !== query.sort || cursor.o !== query.order || cursor.f !== catalogFilterKey(query)) {
      throw new ApiError(400, "Pagination cursor does not match the requested catalog query");
    }
    const index = sorted.findIndex((row) => row.id === cursor.i && row.name === cursor.k);
    if (index === -1) throw new ApiError(400, "Invalid pagination cursor");
    start = index + 1;
  }
  const pageRows = sorted.slice(start, start + query.limit);
  const hasMore = start + query.limit < sorted.length;
  const last = pageRows[pageRows.length - 1];
  return {
    items: pageRows,
    total: sorted.length,
    nextCursor: hasMore && last ? encodeCatalogCursor(query, last.name, last.id) : null,
  };
}

function normalizeName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}

/**
 * Org rows first, then reference rows that name something the org does not
 * already have, up to `take` total. Name-dedup is deliberate: a tenant's
 * own priced row for "Window Rough Opening Frame-Out" must win over the
 * reference row of the same name, and the reference row must not appear
 * twice under two spellings of the same name.
 */
export function mergeReferenceResults<T extends { name: string }>(orgRows: T[], referenceRows: T[], take: number): T[] {
  const merged = [...orgRows];
  if (merged.length >= take) return merged.slice(0, take);
  const seen = new Set(orgRows.map((row) => normalizeName(row.name)));
  for (const row of referenceRows) {
    if (merged.length >= take) break;
    const key = normalizeName(row.name);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(row);
  }
  return merged;
}
