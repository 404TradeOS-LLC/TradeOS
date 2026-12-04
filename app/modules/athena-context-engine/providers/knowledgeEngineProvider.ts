import { getPriceCheckSubject } from "../../athena-router/priceCheck";
import { createHash } from "node:crypto";
import { KnowledgeRuntimeService } from "../../knowledge-runtime/service";
import { KnowledgeSearchResult, KnowledgeStats, KnowledgeTrade } from "../../knowledge-runtime/types";
import {
  searchDocumentRows,
  type DocumentPassageRow,
} from "../../knowledge-runtime/documentSearch";
import { AthenaContextProviderDefinition, AthenaContextProviderFetchResult } from "../types";

// First-party knowledgeEngine context provider (docs/athena/roadmap/
// A3-context-engine-implementation-plan.md "A3 Scope"). Wraps the existing
// KnowledgeRuntimeService rather than reading Knowledge Runtime files
// directly - Athena never bypasses an application service for data it
// already has a service for. Non-tenant reference data (costbook/assembly/
// trade knowledge), so sensitivity stays "public" and no RLS/actor-scoping
// is involved.
//
// AIE-002: when the assembler threads the user's question through
// (`query`), the provider adds query-matched reference results on top of
// the always-useful summary metadata (stats + trade list), so the model
// sees the actual items the question is about instead of catalog counts
// alone. Without a query the provider keeps the old stats/trades-only
// shape. The results are additive: existing consumers of stats/trades are
// unaffected.
export interface AthenaKnowledgeEngineContextData {
  stats: KnowledgeStats;
  trades: KnowledgeTrade[];
  results?: KnowledgeSearchResult[];
  /**
   * AIE-011: admitted document passages for the question, full rows
   * (the model needs the rule text to quote it; the claim builder
   * needs the quotable phrase). In-process service call — never HTTP
   * loopback, never direct DB from the model. Current revisions only,
   * bounded to 5; the API's snippet-only surface does not apply here.
   * The runtime RLS policy requires an authenticated request session
   * (`app.org_id` set); outside one the query returns zero rows and
   * this degrades to no documents, never an error.
   */
  documents?: DocumentPassageRow[];
}

const knowledgeRuntimeService = new KnowledgeRuntimeService();

/** AIE-011: how many document passages ride on one section. */
const DOCUMENT_RESULT_LIMIT = 5;

// knowledge-runtime/loader.ts has no content hash or version today (LOW-1,
// docs/athena/reviews/A1-parallel-readiness-review.md). Computing a hash of
// the loaded stats/trades snapshot here gives a real, honest sourceHash
// instead of fabricating a plausible-looking version string - it changes
// whenever the underlying Knowledge Engine content changes, even though it
// isn't a hash of the raw source files themselves.
function computeSourceHash(
  stats: KnowledgeStats,
  trades: KnowledgeTrade[],
  results?: KnowledgeSearchResult[],
  documents?: DocumentPassageRow[]
): string {
  return createHash("sha256")
    .update(JSON.stringify({ stats, trades, results: results ?? [], documents: documents ?? [] }))
    .digest("hex")
    .slice(0, 16);
}

export function createKnowledgeEngineProvider(overrides: Partial<AthenaContextProviderDefinition<AthenaKnowledgeEngineContextData>> = {}): AthenaContextProviderDefinition<AthenaKnowledgeEngineContextData> {
  return {
    id: "tradeos.athena.context.knowledge-engine",
    version: "1.0.0",
    owner: "athena-context-engine",
    name: "Knowledge Engine Context",
    priority: 60,
    section: "knowledgeEngine",
    description: "Read-only Knowledge Runtime stats, trade catalog, and query-matched reference results. Non-tenant reference data.",
    permissions: [],
    activation: "lazy_intent",
    allowedIntents: ["knowledge_lookup"],
    freshnessTtlMs: 5 * 60_000,
    timeoutMs: 2_000,
    maxItems: 200,
    maxBytes: 32_768,
    sensitivity: "public",
    cacheKeyPolicy: "tenant_actor_permission_input",
    criticality: "optional",
    failureBehavior: "degrade",
    async provide(input): Promise<AthenaContextProviderFetchResult<AthenaKnowledgeEngineContextData>> {
      const stats = knowledgeRuntimeService.getStats();
      const trades = knowledgeRuntimeService.listTrades();
      const question = input.query?.trim();
      const query = question ? getPriceCheckSubject(question) ?? question : undefined;
      // AIE-002: with a question, return the reference items the question
      // matches (cost items first, then assemblies) alongside the summary
      // metadata. The assembler includes the query in this provider's cache
      // key, so a different question never reuses these rows.
      const results = query
        ? [...knowledgeRuntimeService.searchCostItems(query, 10), ...knowledgeRuntimeService.searchAssemblies(query, 5)]
        : undefined;
      // AIE-011: with a question, also return the admitted document
      // passages the question matches, in-process through the shared
      // document search service. Documents are additive and this
      // provider is optional/degrade: a document-search failure (no
      // database session, query error) omits documents only and never
      // takes down the stats/trades/KE results.
      let documents: DocumentPassageRow[] | undefined;
      if (query) {
        try {
          const rows = await searchDocumentRows({ query, limit: DOCUMENT_RESULT_LIMIT });
          documents = rows.length > 0 ? rows : undefined;
        } catch {
          documents = undefined;
        }
      }
      return {
        data: { stats, trades, ...(results ? { results } : {}), ...(documents ? { documents } : {}) },
        itemCount: trades.length + (results?.length ?? 0) + (documents?.length ?? 0),
        omittedFields: [],
        sourceHash: computeSourceHash(stats, trades, results, documents),
      };
    },
    ...overrides,
  };
}
