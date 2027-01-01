import { getPriceCheckSubject } from "../../athena-router/priceCheck";
import { createHash } from "node:crypto";
import { deriveDocumentSearchQuery, parseCodeReferenceQuery } from "../../athena-router/codeReferences";
import { KnowledgeRuntimeService } from "../../knowledge-runtime/service";
import { KnowledgeSearchResult, KnowledgeStats, KnowledgeTrade } from "../../knowledge-runtime/types";
import {
  excerptPassageForFact,
  jurisdictionKeysForLocation,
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
   *
   * Dark-gate E1 (#1738): `documents: []` means the corpus search
   * RAN and admitted nothing (a genuine miss); `documents` ABSENT
   * means the search did not run or failed (no query, assembler
   * excludeDocuments retry, lookup error/timeout). The web-research
   * trigger keys on that distinction — failure must never read as
   * a miss and spend on spurious research.
   */
  documents?: DocumentPassageRow[];
}

const knowledgeRuntimeService = new KnowledgeRuntimeService();

/** AIE-011: how many document passages ride on one section. */
const DOCUMENT_RESULT_LIMIT = 5;

/**
 * AIE-011 (CodeRabbit round 5 on PR #1280): candidates fetched
 * before the quotability filter. The claim builder yields no fact
 * claim for a passage whose normalized body is empty or longer
 * than DOCUMENT_FACT_MAX_BODY_LENGTH, so fetching only five rows
 * lets five long passages consume every slot and starve a sixth,
 * quotable one that never reaches the claim builder. Fetch up to
 * 25 (the search service's candidate cap), keep the first five
 * quotable rows, and leave long passages searchable in Costbook
 * References — only this provider's Athena cap is affected.
 */
const DOCUMENT_CANDIDATE_LIMIT = 25;

/**
 * AIE-011: the provider's own timeout, and the document lookup's
 * deadline inside it. The assembler races `provide()` against
 * `timeoutMs` and drops the whole section on expiry — stats, trades,
 * and query-matched results with it — so the document query gets a
 * shorter deadline of its own (500 ms of headroom) and its expiry
 * resolves to "documents omitted", never to a failed provider. The
 * database also ends the lookup itself 100 ms before that deadline
 * (`statementTimeoutMs`, AIE-011 CodeRabbit round on PR #1280): the
 * provider's wait was abandoned while the query kept running on the
 * interactive transaction wrapping context assembly, holding the
 * kernel's commit past the turn's deadline. The statement timeout
 * cancels the query server-side (confined to a savepoint, so the
 * enclosing transaction survives); the timer below stays as the
 * backstop for a lookup slow to start.
 */
const PROVIDER_TIMEOUT_MS = 2_000;
const DOCUMENT_SEARCH_TIMEOUT_MS = PROVIDER_TIMEOUT_MS - 500;
const DOCUMENT_SEARCH_STATEMENT_TIMEOUT_MS = DOCUMENT_SEARCH_TIMEOUT_MS - 100;

/** The provider's section byte budget (the assembler omits the whole
 *  section when `JSON.stringify(data)` exceeds this). */
const PROVIDER_MAX_BYTES = 32_768;

function searchDocumentsWithinDeadline(
  query: string,
  jurisdictions?: string[],
): Promise<DocumentPassageRow[] | undefined> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(undefined), DOCUMENT_SEARCH_TIMEOUT_MS);
    searchDocumentRows({
      query,
      limit: DOCUMENT_CANDIDATE_LIMIT,
      // AIE-011 jurisdiction (CodeRabbit round on PR #1280): only
      // passages whose jurisdiction governs the question's location
      // are admitted — a passage from another municipality can no
      // longer rank in and verify as the rule for the wrong place.
      // Without a parsed location there is nothing to scope by, so
      // no filter is passed (current behavior).
      ...(jurisdictions ? { jurisdictions } : {}),
      statementTimeoutMs: DOCUMENT_SEARCH_STATEMENT_TIMEOUT_MS,
    }).then(
      (rows) => {
        clearTimeout(timer);
        resolve(rows);
      },
      () => {
        clearTimeout(timer);
        resolve(undefined);
      }
    );
  });
}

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
    timeoutMs: PROVIDER_TIMEOUT_MS,
    maxItems: 200,
    maxBytes: PROVIDER_MAX_BYTES,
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
      // database session, query error) or a lookup that outruns its
      // own deadline omits documents only and never takes down the
      // stats/trades/KE results.
      //
      // Documents must not evict existing context within this
      // provider's own payload: rows are added in relevance order
      // only while the payload stays within PROVIDER_MAX_BYTES. A
      // row that does not fit is dropped whole — never truncated,
      // since the claim builder must quote the passage exactly —
      // and later (smaller) rows are still considered. The
      // assembler's aggregate budget is separate: when documents
      // would push the whole section over it, the assembler retries
      // this provider with excludeDocuments and keeps the base
      // payload instead of omitting the section (CodeRabbit round
      // 5, PR #1280).
      let documents: DocumentPassageRow[] | undefined;
      if (query && !input.excludeDocuments) {
        // The question's location scopes the document search: a
        // parsed state/county yields the federal + state + county
        // jurisdiction keys, and only passages under those keys are
        // admitted. A question with no parseable location is
        // unscoped (the kernel asks for the state on code questions,
        // so those get scoped once the user answers).
        const location = parseCodeReferenceQuery(query);
        const jurisdictions = location
          ? jurisdictionKeysForLocation(location.state, location.county, location.city)
          : undefined;
        // AIE-011 (CodeRabbit round on PR #1280): the location scopes
        // the search through the jurisdiction filter only — sending
        // it as search terms rejects every passage that does not name
        // the place, including the federal passages that govern it
        // (a federal scaffold passage never mentions Vigo County).
        // Derive the retrieval terms separately; the original message
        // still reaches generation through the kernel, and the
        // cost-item/assembly search above still uses the full query.
        const rows = await searchDocumentsWithinDeadline(deriveDocumentSearchQuery(query), jurisdictions);
        if (rows) {
          // Search ran (E1): documents is an array from here, empty
          // when nothing was admitted/quotable/within budget — a
          // genuine miss. rows === undefined (error/timeout) leaves
          // documents absent: not searched, never a miss.
          // Quotability first, cap second (CodeRabbit round 5): a
          // passage the claim builder cannot quote (empty, or
          // longer than the fact-claim bound) must not consume one
          // of the five Athena slots — keep the first five
          // quotable rows in relevance order, then apply the byte
          // budget to those.
          // Long public-regulation passages excerpt to a quotable
          // subsection window instead of being dropped (data audit
          // Jan 1: 43.8% of the corpus exceeds the fact bound).
          const quotable = rows
            .map((row) => excerptPassageForFact(row, deriveDocumentSearchQuery(query)))
            .filter((row): row is DocumentPassageRow => row !== null)
            .slice(0, DOCUMENT_RESULT_LIMIT);
          const baseData = { stats, trades, ...(results ? { results } : {}) };
          const kept: DocumentPassageRow[] = [];
          for (const row of quotable) {
            const withRow = Buffer.byteLength(
              JSON.stringify({ ...baseData, documents: [...kept, row] }),
              "utf8"
            );
            if (withRow <= PROVIDER_MAX_BYTES) kept.push(row);
          }
          documents = kept;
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
