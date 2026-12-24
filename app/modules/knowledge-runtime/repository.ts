import { getCachedKnowledgeRepositorySnapshot, resetKnowledgeRuntimeCache } from "./cache";
import { loadKnowledgeEngineSnapshot } from "./loader";
import { KnowledgeAssemblyRecord, KnowledgeCostItemRecord, KnowledgeRepositorySnapshot, KnowledgeSearchInput, KnowledgeSearchResult, KnowledgeStats, KnowledgeTrade, RawKnowledgeAssembly, RawKnowledgeCostItem } from "./types";
import { round2 } from "../estimate-engine/formulas";
import { CostDataProvenanceStatus, isCostDataProvenanceStatus, normalizeCostDataProvenanceStatus } from "../costbook/provenance";
import { costbookCandidateConfidence, CostbookCandidateConfidence } from "../costbook/candidateCostItem";
import { KnowledgeCostItemProvenanceMetadata } from "./types";

const TRADE_ALIASES: Record<string, string[]> = {
  "Tree Service": ["tree", "stump", "grind", "grinding", "arborist", "brush", "debris"],
  Concrete: ["concrete", "driveway", "patio", "slab", "flatwork", "broom"],
  Deck: ["deck", "decking", "railing", "stairs", "ledger", "joist", "composite"],
  Roofing: ["roof", "roofing", "shingle", "tear-off", "reroof", "flashing", "ridge", "sheathing"],
  Bathroom: ["bathroom", "bath", "shower", "vanity", "toilet", "tile"],
  Kitchen: ["kitchen", "cabinet", "countertop", "backsplash", "appliance"],
  Landscaping: ["landscape", "mulch", "planting", "sod", "retaining", "paver"],
  Excavation: ["excavate", "grading", "grade", "dig", "site prep", "lot"],
  Siding: ["siding", "soffit", "fascia", "hardie", "smartside"],
};

// AIE-009: function and question words that never identify a knowledge
// record. Mirrors the house stopword list in the Athena costbook provider
// (CATALOG_SEARCH_STOPWORDS in app/modules/athena-context-engine/providers/
// costbookProvider.ts), extended for contractor scope text — "and" scored
// 14 points per matched keyword before this list existed. Only words
// tokenize() can emit (three letters or more) are listed.
const KNOWLEDGE_SEARCH_STOPWORDS = new Set([
  "about", "after", "all", "and", "any", "been", "before", "being", "between",
  "but", "can", "cost", "costing", "costs", "could", "did", "does", "during",
  "each", "find", "for", "from", "get", "give", "has", "have", "here", "how",
  "into", "its", "look", "many", "much", "not", "over", "per", "please",
  "price", "prices", "pricing", "show", "should", "tell", "than", "that",
  "the", "their", "them", "then", "there", "they", "this", "through",
  "under", "upon", "was", "were", "what", "whats", "when", "where", "which",
  "who", "whom", "whose", "why", "will", "with", "within", "without", "would",
  "you", "your",
]);

export function getKnowledgeRepositorySnapshot(): KnowledgeRepositorySnapshot {
  return getCachedKnowledgeRepositorySnapshot(() => {
    const source = loadKnowledgeEngineSnapshot();
    const trades = source.tradeProgress.map((entry) => {
      const normalizedName = normalizeTradeName(entry.category);
      return {
        id: slugify(normalizedName),
        name: normalizedName,
        itemCount: entry.itemCount,
        status: entry.status,
        coverage: entry.coverage,
        notes: entry.notes,
        keywords: buildTradeKeywords(normalizedName, entry.notes),
        provenanceStatus: normalizeCostDataProvenanceStatus(entry.provenanceStatus),
      } satisfies KnowledgeTrade;
    });

    const schemaRefs = source.schemaFiles;
    const costItems = source.costItems.map((item) => toCostItemRecord(item, trades, schemaRefs));
    const itemById = new Map(costItems.map((item) => [item.id, item]));
    const assemblies = [
      ...source.assemblies.map((assembly) => toAssemblyRecord(assembly, trades, schemaRefs, itemById)),
      ...source.assemblyIndex.map((entry) => toAssemblyIndexRecord(entry.group, entry.category, entry.count, entry.description, trades, schemaRefs)),
    ];
    const taxonomyKeywords = buildTaxonomyKeywords(source.taxonomyText, trades);
    const indexedKeywordCount = new Set(
      [...taxonomyKeywords, ...assemblies.flatMap((assembly) => assembly.keywords), ...costItems.flatMap((item) => item.keywords)]
    ).size;

    const sourceFileCount =
      source.schemaFiles.length +
      source.knowledgeAssemblyFiles.length +
      source.knowledgeCostItemFiles.length +
      4;

    return {
      paths: source.paths,
      stats: {
        readOnly: true,
        assembliesCount: assemblies.length,
        costItemsCount: costItems.length,
        tradesCount: trades.length,
        schemaCount: schemaRefs.length,
        indexedKeywordCount,
        sourceFileCount,
        loadWarnings: source.loadWarnings,
        sources: {
          exportsDir: source.paths.exportsDir,
          knowledgeDir: source.paths.knowledgeDir,
          schemasDir: source.paths.schemasDir,
        },
      } satisfies KnowledgeStats,
      trades,
      assemblies,
      costItems,
      taxonomyKeywords,
    };
  });
}

export function resetKnowledgeRepositoryCache() {
  resetKnowledgeRuntimeCache();
  searchMemo = null;
}

// S094 (costbook-search-concurrent): the vendored snapshot is immutable for
// the life of a process, so a repeat search over it is a pure function of
// (type, trade, limit, query words). Memoize that pure result in a bounded
// LRU instead of re-scoring all 1,802 cost items / 293 assemblies per
// request — under 10-in-flight load the re-scoring CPU ran inside the
// request-scoped database transaction and serialized on the sole pooled
// connection. This is not org-result caching (no tenant data is involved:
// the corpus is shared reference data) and not in-flight coalescing (each
// request still runs its own org query; only the deterministic reference
// scoring is reused). Entries are frozen and every return is a copy, so a
// caller mutating a result cannot poison later searches. The memo is keyed
// to the snapshot object identity: a cache reset rebuilds the snapshot and
// the stale memo is dropped with it.
const SEARCH_MEMO_MAX_ENTRIES = 128;
let searchMemo: {
  snapshot: KnowledgeRepositorySnapshot;
  entries: Map<string, readonly KnowledgeSearchResult[]>;
} | null = null;

function copySearchResults(results: readonly KnowledgeSearchResult[]): KnowledgeSearchResult[] {
  return results.map((result) => ({
    ...result,
    matchedKeywords: [...result.matchedKeywords],
    metadata: {
      ...result.metadata,
      ...(Array.isArray(result.metadata.schemaRefs)
        ? { schemaRefs: [...(result.metadata.schemaRefs as string[])] }
        : {}),
    },
  }));
}

export function searchKnowledge(input: KnowledgeSearchInput): KnowledgeSearchResult[] {
  const repository = getKnowledgeRepositorySnapshot();
  const limit = input.limit ?? 10;
  const trade = input.trade?.trim().toLowerCase();

  // The query-words sequence is the exact input scoring derives from:
  // queryKeywords (deduped, length >= 3, stopword-filtered) and both phrase
  // bonuses are pure functions of it, so two raw queries with the same words
  // ("Window!" / "window") score identically, while "window window" (a
  // different phrase) keys differently. Words are [a-z0-9]+ by construction,
  // so the control-character separators cannot collide with word content.
  const queryWords = tokenizeToWords(input.query);
  const memoKey = [input.type ?? "all", trade ?? "", String(limit), queryWords.join("\u0001")].join("\u0002");

  if (!searchMemo || searchMemo.snapshot !== repository) {
    searchMemo = { snapshot: repository, entries: new Map() };
  }
  const memoized = searchMemo.entries.get(memoKey);
  if (memoized) {
    // Refresh LRU recency.
    searchMemo.entries.delete(memoKey);
    searchMemo.entries.set(memoKey, memoized);
    return copySearchResults(memoized);
  }

  const records =
    input.type === "assembly"
      ? repository.assemblies
      : input.type === "costItem"
        ? repository.costItems
        : [...repository.assemblies, ...repository.costItems];

  const filteredRecords = trade ? records.filter((record) => record.trade?.toLowerCase() === trade) : records;

  const results = searchKnowledgeRecords(filteredRecords, input.query, limit);
  const frozen = Object.freeze(
    copySearchResults(results).map((result) =>
      Object.freeze({ ...result, matchedKeywords: Object.freeze(result.matchedKeywords) })
    )
  ) as readonly KnowledgeSearchResult[];
  searchMemo.entries.set(memoKey, frozen);
  while (searchMemo.entries.size > SEARCH_MEMO_MAX_ENTRIES) {
    const oldest = searchMemo.entries.keys().next().value;
    if (oldest === undefined) break;
    searchMemo.entries.delete(oldest);
  }
  return copySearchResults(frozen);
}

export function searchKnowledgeRecords(
  records: Array<KnowledgeAssemblyRecord | KnowledgeCostItemRecord>,
  query: string,
  limit: number
): KnowledgeSearchResult[] {
  const queryWords = tokenizeToWords(query);
  if (queryWords.length === 0) return [];

  // AIE-009: function and question words never identify a record — "and"
  // scored 14 points per matched keyword before this filter, so a scope
  // full of connectives matched unrelated packages. Filter them from the
  // keyword set only; queryWords stays whole so a real phrase such as
  // "kitchen and bath" still earns its name/category phrase bonus below.
  const queryKeywords = tokenize(query).filter((keyword) => !KNOWLEDGE_SEARCH_STOPWORDS.has(keyword));
  const hasContentWord = queryWords.some((word) => !KNOWLEDGE_SEARCH_STOPWORDS.has(word));

  const results: KnowledgeSearchResult[] = [];
  for (const record of records) {
    const index = searchIndexFor(record);
    // AM-003: a keyword match counts only when the record's own NAME or
    // CATEGORY names it. Assembly keywords also carry every linked
    // line item's keywords, so a grab-bag "Remodel – Bathroom – 203"
    // package matched "install, roof, flashing" at 14 points each
    // through one flashing line item and outranked the package the
    // scope actually names. The trade signal is not lost: the +10 trade
    // bonus below still fires on the record's trade keywords.
    const matchedKeywords = queryKeywords.filter((keyword) => keywordSetMatches(index.identityKeywords, keyword));
    const confidence = scoreRecord(index, queryWords, queryKeywords, matchedKeywords, hasContentWord);
    if (confidence <= 0) continue;
    results.push({
      id: record.id,
      type: "metadata" in record && "lineItemsCount" in record.metadata ? "assembly" : "costItem",
      name: record.name,
      category: record.category,
      trade: record.trade,
      unitOfMeasure: record.unitOfMeasure,
      description: record.description,
      confidence,
      matchedKeywords,
      rationale: buildSearchRationale(record.name, record.trade, matchedKeywords),
      metadata: record.metadata,
      provenanceStatus: record.metadata.provenanceStatus,
    } satisfies KnowledgeSearchResult);
  }

  return results
    .sort((a, b) => b.confidence - a.confidence || a.name.localeCompare(b.name))
    .slice(0, limit);
}

// S094: pre-tokenized per-record search index. Scoring previously
// re-tokenized every record's name/category/description and rebuilt its
// trade keywords on every query (1,802 records x 10 concurrent searches).
// The index is computed once per record object and held in a WeakMap, so
// snapshot records keep it for the process life and ad-hoc fixture records
// (Athena eval corpus) release it with the record. The source strings are
// retained and compared on every use: if a caller mutates a record's
// name/category/description/trade after first search, the index rebuilds
// instead of serving stale tokens.
interface RecordSearchIndex {
  name: string;
  category: string;
  description: string;
  trade: string | null;
  nameWords: string[];
  categoryWords: string[];
  identityKeywords: ReadonlySet<string>;
  descriptionWords: ReadonlySet<string>;
  tradeKeywords: ReadonlySet<string> | null;
}

const recordSearchIndexes = new WeakMap<object, RecordSearchIndex>();

function searchIndexFor(record: KnowledgeAssemblyRecord | KnowledgeCostItemRecord): RecordSearchIndex {
  const cached = recordSearchIndexes.get(record);
  if (
    cached &&
    cached.name === record.name &&
    cached.category === record.category &&
    cached.description === record.description &&
    cached.trade === record.trade
  ) {
    return cached;
  }
  const index: RecordSearchIndex = {
    name: record.name,
    category: record.category,
    description: record.description,
    trade: record.trade,
    nameWords: tokenizeToWords(record.name),
    categoryWords: tokenizeToWords(record.category),
    identityKeywords: new Set([...tokenize(record.name), ...tokenize(record.category)]),
    descriptionWords: new Set(tokenizeToWords(record.description)),
    tradeKeywords: record.trade != null ? tradeKeywordSet(record.trade) : null,
  };
  recordSearchIndexes.set(record, index);
  return index;
}

// buildTradeKeywords is a pure function of the trade name; the corpus has a
// handful of trades, so cache the set per trade instead of rebuilding it
// for every record on every query. Bounded: ad-hoc fixture trades cannot
// grow it without limit.
const TRADE_KEYWORD_CACHE_MAX_ENTRIES = 256;
const tradeKeywordSets = new Map<string, ReadonlySet<string>>();

function tradeKeywordSet(trade: string): ReadonlySet<string> {
  const cached = tradeKeywordSets.get(trade);
  if (cached) return cached;
  const keywords: ReadonlySet<string> = new Set(buildTradeKeywords(trade));
  if (tradeKeywordSets.size >= TRADE_KEYWORD_CACHE_MAX_ENTRIES) tradeKeywordSets.clear();
  tradeKeywordSets.set(trade, keywords);
  return keywords;
}

// Exact O(1) form of keywordsMatch(queryKeyword, candidate) over a set:
// a candidate matches when it equals the query keyword, equals it minus a
// trailing "s" (query plural, candidate singular), or equals it plus "s"
// (candidate plural, query singular) — the same three cases keywordsMatch
// enumerates, with no other stemming.
function keywordSetMatches(candidates: ReadonlySet<string>, queryKeyword: string): boolean {
  if (candidates.has(queryKeyword)) return true;
  if (queryKeyword.endsWith("s") && candidates.has(queryKeyword.slice(0, -1))) return true;
  return candidates.has(`${queryKeyword}s`);
}

function toAssemblyRecord(
  assembly: RawKnowledgeAssembly,
  trades: KnowledgeTrade[],
  schemaRefs: string[],
  itemById: Map<string, KnowledgeCostItemRecord>
): KnowledgeAssemblyRecord {
  const linkedItems = (assembly.lineItems ?? [])
    .map((lineItem) => (lineItem.costBookItemId ? itemById.get(lineItem.costBookItemId) : null))
    .filter((value): value is KnowledgeCostItemRecord => Boolean(value));
  const trade = inferTrade(assembly.name, assembly.category, linkedItems.map((item) => item.trade).filter((value): value is string => Boolean(value)), trades);
  const description = linkedItems.length
    ? `Assembly package in ${assembly.category} covering ${linkedItems.slice(0, 3).map((item) => item.name).join(", ")}.`
    : `Assembly package in ${assembly.category}.`;

  return {
    id: assembly.id,
    name: assembly.name,
    category: assembly.category,
    trade,
    unitOfMeasure: inferAssemblyUnit(assembly.name),
    description,
    keywords: uniqueStrings([
      ...tokenize(assembly.name),
      ...tokenize(assembly.category),
      ...linkedItems.flatMap((item) => item.keywords),
      ...(trade ? buildTradeKeywords(trade) : []),
    ]),
    metadata: {
      source: "knowledge-engine",
      lineItemsCount: assembly.lineItems?.length ?? 0,
      schemaRefs: schemaRefs.filter((schema) => schema.includes("assembly")),
      ...resolveAssemblyProvenance(assembly, trade, trades),
    },
  };
}

/**
 * Assembly-level counterpart to resolveItemProvenance() (see below), mirroring the
 * same field set added to assembly.schema.json (2026-09-10). Additive: the canonical
 * export carries none of these per-assembly fields today, so this currently always
 * resolves to exactly the same trade-derived provenanceStatus and no optional fields.
 */
export function resolveAssemblyProvenance(
  assembly: RawKnowledgeAssembly,
  trade: string | null,
  trades: KnowledgeTrade[]
): KnowledgeCostItemProvenanceMetadata {
  const provenanceStatus = isCostDataProvenanceStatus(assembly.provenanceStatus)
    ? assembly.provenanceStatus
    : resolveTradeProvenanceStatus(trade, trades);

  const metadata: KnowledgeCostItemProvenanceMetadata = { provenanceStatus };
  const sourceName = nonEmptyString(assembly.sourceName);
  const sourceUrl = nonEmptyString(assembly.sourceUrl);
  const sourceIdentifier = nonEmptyString(assembly.sourceIdentifier);
  const sourceDate = nonEmptyString(assembly.sourceDate);
  const retrievedAt = nonEmptyString(assembly.retrievedAt);
  const reviewedBy = nonEmptyString(assembly.reviewedBy);
  const reviewedAt = nonEmptyString(assembly.reviewedAt);
  if (sourceName) metadata.sourceName = sourceName;
  if (sourceUrl) metadata.sourceUrl = sourceUrl;
  if (sourceIdentifier) metadata.sourceIdentifier = sourceIdentifier;
  if (sourceDate) metadata.sourceDate = sourceDate;
  if (retrievedAt) metadata.retrievedAt = retrievedAt;
  if (reviewedBy) metadata.reviewedBy = reviewedBy;
  if (reviewedAt) metadata.reviewedAt = reviewedAt;
  if (isCostbookCandidateConfidence(assembly.confidence)) metadata.confidence = assembly.confidence;
  return metadata;
}

function toCostItemRecord(item: RawKnowledgeCostItem, trades: KnowledgeTrade[], schemaRefs: string[]): KnowledgeCostItemRecord {
  const laborCost = toNumber(item.laborCost);
  const materialCost = toNumber(item.materialCost);
  const equipmentCost = toNumber(item.equipmentCost);
  const trade = inferTrade(item.name, item.category, [], trades);

  return {
    id: item.id,
    name: item.name,
    category: item.category,
    trade,
    unitOfMeasure: item.unit ?? null,
    description: item.notes?.trim() || `${item.category} cost item.`,
    keywords: uniqueStrings([
      ...tokenize(item.name),
      ...tokenize(item.category),
      ...tokenize(item.notes ?? ""),
      ...(trade ? buildTradeKeywords(trade) : []),
    ]),
    metadata: {
      source: "knowledge-engine",
      laborCost,
      materialCost,
      equipmentCost,
      totalUnitCost: round2(laborCost + materialCost + equipmentCost),
      schemaRefs: schemaRefs.filter((schema) => schema.includes("cost-item")),
      ...resolveItemProvenance(item, trade, trades),
    },
  };
}

/**
 * Resolves an item's own provenance/source metadata when the raw record
 * carries well-formed values, falling back to the item's trade-level
 * provenanceStatus otherwise (see resolveTradeProvenanceStatus). Additive:
 * the canonical export carries none of these per-item fields today, so this
 * currently always resolves to exactly the same trade-derived
 * provenanceStatus and no optional fields - see
 * docs/reports/COSTBOOK_ITEM_PROVENANCE_METADATA_2026-09-09.md.
 */
export function resolveItemProvenance(
  item: RawKnowledgeCostItem,
  trade: string | null,
  trades: KnowledgeTrade[]
): KnowledgeCostItemProvenanceMetadata {
  const provenanceStatus = isCostDataProvenanceStatus(item.provenanceStatus)
    ? item.provenanceStatus
    : resolveTradeProvenanceStatus(trade, trades);

  const metadata: KnowledgeCostItemProvenanceMetadata = { provenanceStatus };
  const sourceName = nonEmptyString(item.sourceName);
  const sourceUrl = nonEmptyString(item.sourceUrl);
  const sourceIdentifier = nonEmptyString(item.sourceIdentifier);
  const sourceDate = nonEmptyString(item.sourceDate);
  const retrievedAt = nonEmptyString(item.retrievedAt);
  const reviewedBy = nonEmptyString(item.reviewedBy);
  const reviewedAt = nonEmptyString(item.reviewedAt);
  if (sourceName) metadata.sourceName = sourceName;
  if (sourceUrl) metadata.sourceUrl = sourceUrl;
  if (sourceIdentifier) metadata.sourceIdentifier = sourceIdentifier;
  if (sourceDate) metadata.sourceDate = sourceDate;
  if (retrievedAt) metadata.retrievedAt = retrievedAt;
  if (reviewedBy) metadata.reviewedBy = reviewedBy;
  if (reviewedAt) metadata.reviewedAt = reviewedAt;
  if (isCostbookCandidateConfidence(item.confidence)) metadata.confidence = item.confidence;
  return metadata;
}

function nonEmptyString(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function isCostbookCandidateConfidence(value: string | undefined): value is CostbookCandidateConfidence {
  return typeof value === "string" && (costbookCandidateConfidence as readonly string[]).includes(value);
}

function toAssemblyIndexRecord(
  group: string,
  category: string,
  count: number,
  description: string,
  trades: KnowledgeTrade[],
  schemaRefs: string[]
): KnowledgeAssemblyRecord {
  const trade = inferTrade(group, `${category} ${description}`, [], trades) ?? normalizeTradeName(group);

  return {
    id: `assembly-index:${slugify(group)}`,
    name: `${group} Assembly Group`,
    category,
    trade,
    unitOfMeasure: "job",
    description,
    keywords: uniqueStrings([
      ...tokenize(group),
      ...tokenize(category),
      ...tokenize(description),
      ...buildTradeKeywords(trade),
    ]),
    metadata: {
      source: "knowledge-engine",
      lineItemsCount: count,
      schemaRefs: schemaRefs.filter((schema) => schema.includes("assembly")),
      provenanceStatus: resolveTradeProvenanceStatus(trade, trades),
    },
  };
}

/**
 * A record's provenance is resolved from its inferred trade rather than
 * carried on the flat Knowledge Engine item/assembly itself (the canonical
 * export has no per-item provenance fields today — see the 2026-09-08
 * audit). A record whose trade could not be inferred at all gets the same
 * safe default as an unrecognized trade: "unverified-legacy", never
 * "documented" by omission.
 */
export function resolveTradeProvenanceStatus(tradeName: string | null, trades: KnowledgeTrade[]): CostDataProvenanceStatus {
  if (!tradeName) return normalizeCostDataProvenanceStatus(undefined);
  const trade = trades.find((candidate) => candidate.name === tradeName);
  return trade ? trade.provenanceStatus : normalizeCostDataProvenanceStatus(undefined);
}

function normalizeTradeName(value: string) {
  return value === "Flatwork" ? "Concrete" : value;
}

/**
 * Deterministic, word-boundary/token-aware trade classifier.
 *
 * Replaces a prior raw-substring implementation that matched trade names
 * and aliases anywhere inside the input text, including inside unrelated
 * words (e.g. trade "Trim" matched inside "trimming"), and picked
 * whichever trade happened to appear earliest in trades.find()'s array
 * order when more than one trade's name/alias matched - an
 * order-dependent result with no relationship to which match was more
 * specific. See docs/reports/KNOWLEDGE_TRADE_INFERENCE_AUDIT_2026-09-08.md
 * for the full before/after corpus audit this rewrite was built against.
 *
 * Strategy:
 *   1. Tokenize the input into whole words (same tokenizer used for
 *      search keywords), so matching is case-insensitive and punctuation
 *      cannot join or split words unexpectedly.
 *   2. A trade or alias phrase (itself tokenized) "matches" only when its
 *      exact token sequence appears contiguously in the input tokens -
 *      never a raw substring test, so "trim" cannot match inside
 *      "trimming" and multi-word names like "Tree Service" or
 *      "General Conditions" require both words adjacent, not merely
 *      present anywhere in the text.
 *   3. Every trade is checked (not just the first in array order); the
 *      trade's own name is a higher-priority match than one of its
 *      aliases, and a longer (more specific) phrase outranks a shorter
 *      one at the same priority level.
 *   4. `category` is checked before `name` and, if it names any trade at
 *      all, wins outright (uniquely or ambiguously) without ever
 *      consulting `name`. For the canonical corpus, `category` is
 *      curated ground truth (it already equals a real trade name for
 *      essentially every legacy cost item), while `name` is a free-text
 *      description that can incidentally contain a different trade's
 *      word (e.g. "Wall Straightening And Plumbing" filed under category
 *      "Framing"). `name` is consulted only when `category` names no
 *      trade at all - the situation for every assembly, whose `category`
 *      is a descriptive label like "Assemblies - Bathroom", not a trade.
 *   5. If candidateTrades (the actual trades of an assembly's own linked
 *      cost items) has a single most-common value, that outranks both
 *      of the above - it is grounded in real linked data, not inference.
 *   6. When more than one trade ties for the single highest-ranked
 *      match within whichever field was consulted, the result is
 *      ambiguous: return null rather than guess. A record with no match
 *      at all also returns null. Callers already treat a null trade as
 *      "could not be determined" (see resolveTradeProvenanceStatus and
 *      every trade?/trade === null check in this file and matcher.ts) -
 *      this function has never guaranteed a non-null result, so
 *      returning null more often is a safe, compatible change in the
 *      failure direction.
 */
export function inferTrade(name: string, category: string, candidateTrades: string[], trades: KnowledgeTrade[]): string | null {
  const dominantCandidateTrade = pickDominantCandidateTrade(candidateTrades);
  if (dominantCandidateTrade) return dominantCandidateTrade;

  // `category` is curated ground truth for the canonical Knowledge Engine
  // corpus - for every legacy cost item it already equals a real trade
  // name exactly - while `name` is a free-text description that can
  // incidentally contain another trade's word (e.g. "Wall Straightening
  // And Plumbing" filed under category "Framing"). Resolving against
  // category first, and only falling through to name when category
  // itself named no trade at all, uses the more authoritative field
  // instead of treating both as one undifferentiated bag of words.
  const categoryMatch = resolveTextMatch(category, trades);
  if (categoryMatch.status !== "none") {
    return categoryMatch.status === "unique" ? categoryMatch.tradeName : null;
  }

  const nameMatch = resolveTextMatch(name, trades);
  return nameMatch.status === "unique" ? nameMatch.tradeName : null;
}

type TextMatchResult = { status: "none" } | { status: "ambiguous" } | { status: "unique"; tradeName: string };

function resolveTextMatch(text: string, trades: KnowledgeTrade[]): TextMatchResult {
  const inputTokens = tokenizeToWords(text);
  if (inputTokens.length === 0) return { status: "none" };

  type Match = { tradeName: string; priority: 1 | 0; phraseLength: number };
  const matches: Match[] = [];

  for (const trade of trades) {
    const nameTokens = tokenizeToWords(trade.name);
    if (nameTokens.length > 0 && containsSubsequence(inputTokens, nameTokens)) {
      matches.push({ tradeName: trade.name, priority: 1, phraseLength: nameTokens.length });
    }

    for (const alias of TRADE_ALIASES[trade.name] ?? []) {
      const aliasTokens = tokenizeToWords(alias);
      if (aliasTokens.length > 0 && containsSubsequence(inputTokens, aliasTokens)) {
        matches.push({ tradeName: trade.name, priority: 0, phraseLength: aliasTokens.length });
      }
    }
  }

  if (matches.length === 0) return { status: "none" };

  const bestByTrade = new Map<string, Match>();
  for (const match of matches) {
    const existing = bestByTrade.get(match.tradeName);
    if (!existing || match.priority > existing.priority || (match.priority === existing.priority && match.phraseLength > existing.phraseLength)) {
      bestByTrade.set(match.tradeName, match);
    }
  }

  const ranked = [...bestByTrade.values()].sort(
    (a, b) => b.priority - a.priority || b.phraseLength - a.phraseLength || a.tradeName.localeCompare(b.tradeName)
  );
  const [best, runnerUp] = ranked;
  const isAmbiguous = runnerUp != null && runnerUp.priority === best.priority && runnerUp.phraseLength === best.phraseLength;

  return isAmbiguous ? { status: "ambiguous" } : { status: "unique", tradeName: best.tradeName };
}

/**
 * candidateTrades are the actual, already-resolved trades of an
 * assembly's own linked cost items - real linked data, not text
 * inference. A single trade with strictly more occurrences than every
 * other is a reliable, order-independent signal; a tie (including a
 * tie among all-distinct single occurrences) is ambiguous and falls
 * through to text-based matching instead of picking arbitrarily.
 */
function pickDominantCandidateTrade(candidateTrades: string[]): string | null {
  const nonEmpty = candidateTrades.filter(Boolean);
  if (nonEmpty.length === 0) return null;

  const counts = new Map<string, number>();
  for (const trade of nonEmpty) counts.set(trade, (counts.get(trade) ?? 0) + 1);

  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const [[topTrade, topCount], second] = ranked;
  return !second || topCount > second[1] ? topTrade : null;
}

// Exported for matcher.ts (AIE-009): the rerank needs the same token and
// phrase primitives the repository scores with, so a boost is judged on the
// same words the search matched on.
export function containsSubsequence(haystack: string[], needle: string[]): boolean {
  if (needle.length > haystack.length) return false;
  outer: for (let start = 0; start <= haystack.length - needle.length; start += 1) {
    for (let offset = 0; offset < needle.length; offset += 1) {
      if (haystack[start + offset] !== needle[offset]) continue outer;
    }
    return true;
  }
  return false;
}

export function tokenizeToWords(value: string): string[] {
  return normalizeText(value)
    .split(/[^a-z0-9]+/g)
    .filter((token) => token.length > 0);
}

function buildTaxonomyKeywords(taxonomyText: string, trades: KnowledgeTrade[]) {
  return uniqueStrings([
    ...tokenize(taxonomyText),
    ...trades.flatMap((trade) => trade.keywords),
  ]);
}

function buildTradeKeywords(trade: string, notes?: string) {
  const normalized = normalizeTradeName(trade);
  return uniqueStrings([
    ...tokenize(normalized),
    ...tokenize(notes ?? ""),
    ...(TRADE_ALIASES[normalized] ?? []),
  ]);
}

function scoreRecord(
  index: RecordSearchIndex,
  queryWords: string[],
  queryKeywords: string[],
  matchedKeywords: string[],
  hasContentWord: boolean
) {
  let score = matchedKeywords.length * 14;
  // AIE-009: the phrase bonus needs a content word — a stopword-only query
  // such as "and" otherwise still scores +30 on any record whose name
  // contains "and" as a word. "kitchen and bath" keeps its bonus: the
  // phrase contains content words.
  if (hasContentWord && containsSubsequence(index.nameWords, queryWords)) score += 30;
  if (hasContentWord && containsSubsequence(index.categoryWords, queryWords)) score += 12;
  const tradeKeywords = index.tradeKeywords;
  if (tradeKeywords && queryKeywords.some((keyword) => keywordSetMatches(tradeKeywords, keyword))) score += 10;
  if (queryKeywords.some((keyword) => keywordSetMatches(index.descriptionWords, keyword))) score += 6;

  return Math.min(99, score);
}

// AM-003: plural-insensitive keyword equality — a scope saying "windows"
// must match a record keyworded "window" (and a description word "window").
// Exact match first; otherwise a trailing-"s" singular/plural pair. No
// stemming beyond that: "roofing" still does not match "roof".
export function keywordsMatch(queryKeyword: string, candidateKeyword: string): boolean {
  if (queryKeyword === candidateKeyword) return true;
  if (queryKeyword.endsWith("s") && queryKeyword.slice(0, -1) === candidateKeyword) return true;
  if (candidateKeyword.endsWith("s") && candidateKeyword.slice(0, -1) === queryKeyword) return true;
  return false;
}

function buildSearchRationale(name: string, trade: string | null, matchedKeywords: string[]) {
  if (matchedKeywords.length > 0) {
    return `Matched ${name} on ${matchedKeywords.join(", ")}${trade ? ` within ${trade}` : ""}.`;
  }

  return trade ? `Closest deterministic ${trade} match from the read-only Knowledge Engine.` : "Closest deterministic match from the read-only Knowledge Engine.";
}

function inferAssemblyUnit(name: string) {
  const normalized = normalizeText(name);
  if (normalized.includes(" sf") || normalized.includes(" square foot")) return "SF";
  if (normalized.includes(" lf") || normalized.includes(" linear foot")) return "LF";
  if (normalized.includes(" package")) return "job";
  return null;
}

function toNumber(value: unknown) {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function tokenize(value: string) {
  return uniqueStrings(
    normalizeText(value)
      .split(/[^a-z0-9]+/g)
      .filter((token) => token.length >= 3)
  );
}

function normalizeText(value: string) {
  return value.toLowerCase();
}

function uniqueStrings(values: string[]) {
  return Array.from(new Set(values.filter(Boolean)));
}

function slugify(value: string) {
  return normalizeText(value).replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
}
