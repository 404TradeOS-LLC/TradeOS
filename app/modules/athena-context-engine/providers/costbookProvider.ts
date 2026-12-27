import { getPriceCheckSubject } from "../../athena-router/priceCheck";
import type { AuthContext } from "../../../backend/auth/context";
import { getRolePermissions } from "../../../domain";
import { CostbookService } from "../../costbook/service";
import {
  KNOWLEDGE_REFERENCE_SOURCE,
  mergeReferenceResults,
  searchReferenceCostItems,
} from "../../costbook/knowledgeReferenceSearch";
import type { CostDataProvenanceStatus } from "../../costbook/provenance";
import type { AthenaContextProviderDefinition, AthenaContextProviderFetchResult } from "../types";

export interface AthenaCostbookContextData {
  workspace: {
    organizationId: string;
    initialized: boolean;
    status: string;
    counts: {
      categories: number;
      costItems: number;
      laborRates: number;
      materials: number;
      equipment: number;
      assemblies: number;
    };
    canRead: boolean;
    canWrite: boolean;
    canManage: boolean;
  };
  materials: Array<{
    materialId: string;
    name: string;
    unitOfMeasure: string;
    unitCost: number;
    /**
     * AIE-003 Slice 1: the datum's recorded date, carried to the claim
     * builder as the evidence `asOfDate`. The renderer ignores it — its
     * allowlist is unchanged — and org materials carry no provenance
     * field, so the builder defaults them to `unverified-legacy` until
     * AIE-006/AIE-015 provenance lands.
     */
    lastPriceUpdate?: string | null;
  }>;
  /**
   * AIE-003 Slice 1 (§3.1, §6.2): reference rows dropped by the #1236
   * name-dedup, retained read-only so the claim builder can see a
   * competing price for the same material. Never rendered to the model
   * (the renderer reads `materials` only) and never counted in
   * `itemCount`. A competing row can establish a conflict but must not
   * authorize a model assertion — see claims.ts.
   */
  competingEvidence?: Array<{
    materialId: string;
    name: string;
    unitOfMeasure: string;
    referenceUnitCost: number | null;
    source: "knowledge-reference";
    orgId: null;
    provenanceStatus: CostDataProvenanceStatus;
  }>;
}

const COSTBOOK_ITEM_LIMIT = 5;

// Question scaffolding words that never identify a catalog material.
// "What is the price of copper pipe?" must search for "copper pipe", not
// for the whole sentence: listMaterialsPage matches one case-insensitive
// substring against name/SKU, so the full question matches nothing.
const CATALOG_SEARCH_STOPWORDS = new Set([
  "what",
  "whats",
  "is",
  "are",
  "was",
  "were",
  "the",
  "a",
  "an",
  "of",
  "for",
  "to",
  "in",
  "on",
  "at",
  "per",
  "each",
  "by",
  "with",
  "price",
  "prices",
  "pricing",
  "cost",
  "costs",
  "costing",
  "how",
  "much",
  "many",
  "does",
  "do",
  "did",
  "can",
  "could",
  "would",
  "should",
  "you",
  "i",
  "me",
  "my",
  "we",
  "us",
  "give",
  "show",
  "tell",
  "get",
  "find",
  "look",
  "up",
  "please",
  "there",
  "here",
  "this",
  "that",
  "it",
  "its",
  "and",
  "or",
]);

/**
 * Extracts catalog search terms from a natural-language question, longest
 * (most specific) first: the full cleaned phrase, then each remaining
 * content word. Returns [] when the question carries no content word, in
 * which case the caller falls back to the unfiltered sample.
 */
export function extractCatalogSearchTerms(question: string): string[] {
  const words = question
    .toLowerCase()
    .replace(/[^a-z0-9\-\s]/g, " ")
    .split(/\s+/)
    .filter((word) => word.length > 1 && !/^\d+$/.test(word) && !CATALOG_SEARCH_STOPWORDS.has(word));
  if (words.length === 0) return [];
  const phrase = words.join(" ");
  return words.length === 1 ? [phrase] : [phrase, ...words];
}

export function createCostbookProvider(
  overrides: Partial<AthenaContextProviderDefinition<AthenaCostbookContextData>> = {},
  costbookService: Pick<CostbookService, "getWorkspace" | "listMaterials" | "listMaterialsPage"> = new CostbookService()
): AthenaContextProviderDefinition<AthenaCostbookContextData> {
  return {
    id: "tradeos.athena.context.costbook",
    version: "1.0.0",
    owner: "athena-context-engine",
    name: "Costbook Context",
    priority: 68,
    section: "costbook",
    description: "Costbook workspace and material records from the Costbook service boundary. With a question, catalog search terms are extracted from it and materials are searched by name/SKU; without one, the first materials are returned as a sample.",
    permissions: ["costbook.read"],
    activation: "lazy_intent",
    allowedIntents: ["costbook_lookup", "estimate_review", "estimate_update"],
    freshnessTtlMs: 0,
    timeoutMs: 3_000,
    maxItems: COSTBOOK_ITEM_LIMIT + 1,
    maxBytes: 65_536,
    sensitivity: "internal",
    cacheKeyPolicy: "none",
    criticality: "optional",
    failureBehavior: "degrade",
    async provide(input): Promise<AthenaContextProviderFetchResult<AthenaCostbookContextData>> {
      const auth: AuthContext = {
        userId: input.actor.userId,
        orgId: input.orgId,
        role: input.actor.role,
        canonicalRole: input.actor.role,
        permissions: getRolePermissions(input.actor.role),
      };
      const question = input.query?.trim();
      const query = question ? getPriceCheckSubject(question) ?? question : undefined;
      // AIE-002: with a question, search the org catalog by name/SKU
      // instead of returning the first 5 materials regardless of what was
      // asked. The search is org-scoped inside the Costbook service, so the
      // tenant boundary is unchanged. The raw question is never passed as
      // the search term: listMaterialsPage is a single substring match, so
      // "What is the price of copper pipe?" would match nothing. Extract
      // catalog terms first (full phrase, then single words) and stop at
      // the first term that returns rows. Without a query, or a question
      // with no content word, keep the first-5 sample behavior.
      const searchTerms = query ? extractCatalogSearchTerms(query) : [];
      const searchMaterials = async () => {
        for (const term of searchTerms) {
          const page = await costbookService.listMaterialsPage(input.orgId, { limit: COSTBOOK_ITEM_LIMIT, q: term, sort: "name", order: "asc", filters: {} });
          if (page.items.length > 0) return { items: page.items, term };
        }
        return { items: [], term: null as string | null };
      };
      const materialsPromise: Promise<{ items: Array<{ id: string; name: string; unitOfMeasure: string; unitCost: number; lastPriceUpdate: string | null }>; term: string | null }> =
        searchTerms.length > 0 ? searchMaterials() : costbookService.listMaterialsPage(input.orgId, { limit: COSTBOOK_ITEM_LIMIT, sort: "name", order: "asc", filters: {} }).then((page) => ({ items: page.items, term: null as string | null }));
      const [workspace, { items: materials, term: matchedTerm }] = await Promise.all([costbookService.getWorkspace(auth), materialsPromise]);
      // AIE-003 Slice 1 (§6.2): retain the reference rows the #1236
      // name-dedup drops, as read-only competing evidence for the claim
      // builder. The merge runs with a take large enough that the page
      // limit never drops a row — only a name collision with an org row
      // removes a reference row from the merged set, so exactly the
      // colliding rows land in `competingEvidence`. Reference rows that
      // name something the org does not have are not competing evidence:
      // they already reach the model (and the claim builder) through the
      // Knowledge Engine section for the same query.
      const competingEvidence =
        matchedTerm === null
          ? []
          : (() => {
              const referenceRows = searchReferenceCostItems(matchedTerm, 50);
              if (referenceRows.length === 0) return [];
              const merged = mergeReferenceResults<{ id: string; name: string }>(materials, referenceRows, materials.length + referenceRows.length);
              const mergedIds = new Set(merged.map((row) => row.id));
              return referenceRows
                .filter((row) => !mergedIds.has(row.id))
                .map((row) => ({
                  materialId: row.id,
                  name: row.name,
                  unitOfMeasure: row.unitOfMeasure,
                  referenceUnitCost: row.referenceUnitCost ?? null,
                  source: KNOWLEDGE_REFERENCE_SOURCE,
                  orgId: null as null,
                  provenanceStatus: row.provenanceStatus ?? "unverified-legacy",
                }));
            })();
      return {
        data: {
          workspace: {
            organizationId: workspace.organizationId,
            initialized: workspace.initialized,
            status: workspace.status,
            counts: workspace.counts,
            canRead: workspace.permissions.canRead,
            canWrite: workspace.permissions.canWrite,
            canManage: workspace.permissions.canManage,
          },
          materials: materials.slice(0, COSTBOOK_ITEM_LIMIT).map((material) => ({
            materialId: material.id,
            name: material.name,
            unitOfMeasure: material.unitOfMeasure,
            unitCost: material.unitCost,
            lastPriceUpdate: material.lastPriceUpdate,
          })),
          ...(competingEvidence.length > 0 ? { competingEvidence } : {}),
        },
        itemCount: Math.min(materials.length, COSTBOOK_ITEM_LIMIT) + 1,
        omittedFields: ["materials.supplierName", "workspace.areas"],
      };
    },
    ...overrides,
  };
}
