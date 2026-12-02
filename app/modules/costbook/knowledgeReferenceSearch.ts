import { searchKnowledge } from "../knowledge-runtime/repository";
import type { KnowledgeSearchResult } from "../knowledge-runtime/types";
import type { CostDataProvenanceStatus } from "./provenance";
import type { CostItemDTO } from "../cost-database/types";
import type { AssemblyDTO } from "../assemblies-database/types";

/**
 * Knowledge Engine reference fallback for Costbook search (beta item #5).
 *
 * The Dec 1 staging test exposed a dataset mismatch: Athena Review counts
 * the vendored Knowledge Engine dataset (293 assemblies / 1,795 cost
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
 *   "unverified-legacy" in practice) and `referenceUnitCost` is the
 *   corpus total unit cost only when it is a finite positive number,
 *   otherwise null.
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
