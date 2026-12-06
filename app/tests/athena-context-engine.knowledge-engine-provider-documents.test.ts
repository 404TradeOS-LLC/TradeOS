// AIE-011 — knowledgeEngine provider: document lookup deadline and
// byte budget (CodeRabbit round on PR #1280).
//
// The assembler races provide() against the provider's 2000 ms
// timeout and omits the whole section when its serialized data
// exceeds maxBytes. A slow document lookup must therefore omit
// documents only — never take down stats/trades/results — and
// documents must be added only while the payload stays within
// budget, so they can never evict existing context.
import { createKnowledgeEngineProvider } from "../modules/athena-context-engine/providers/knowledgeEngineProvider";
import { searchDocumentRows } from "../modules/knowledge-runtime/documentSearch";
import { OSHA_SCAFFOLD_PASSAGE } from "../modules/knowledge-runtime/documentFixtures";
import type { DocumentPassageRow } from "../modules/knowledge-runtime/documentSearch";

jest.mock("../modules/knowledge-runtime/documentSearch", () => ({
  ...jest.requireActual("../modules/knowledge-runtime/documentSearch"),
  searchDocumentRows: jest.fn(),
}));

const mockedSearch = searchDocumentRows as jest.Mock;

function request(query?: string) {
  return {
    orgId: "org-1",
    actor: { userId: "user-1", role: "owner" as const },
    selectedScope: {},
    deadline: new Date(Date.now() + 5_000),
    cancellationSignal: new AbortController().signal,
    ...(query ? { query } : {}),
  };
}

describe("knowledgeEngine provider document lookup (AIE-011)", () => {
  afterEach(() => {
    jest.useRealTimers();
    mockedSearch.mockReset();
  });

  it("returns stats/trades/results when the document lookup outruns its deadline", async () => {
    // A lookup that never settles: without its own deadline,
    // provide() would hang until the assembler's 2000 ms timeout
    // dropped the whole section.
    mockedSearch.mockImplementation(() => new Promise<DocumentPassageRow[]>(() => undefined));
    jest.useFakeTimers();
    const provider = createKnowledgeEngineProvider();
    const pending = provider.provide(request("window"));
    await jest.advanceTimersByTimeAsync(1_500);
    const result = await pending;
    expect(result.data.stats).toBeDefined();
    expect(result.data.trades.length).toBeGreaterThan(0);
    expect(result.data.results).toBeDefined();
    expect(result.data.documents).toBeUndefined();
  });

  it("omits documents only when the lookup rejects", async () => {
    mockedSearch.mockRejectedValue(new Error("no database session"));
    const provider = createKnowledgeEngineProvider();
    const result = await provider.provide(request("window"));
    expect(result.data.stats).toBeDefined();
    expect(result.data.trades.length).toBeGreaterThan(0);
    expect(result.data.results).toBeDefined();
    expect(result.data.documents).toBeUndefined();
  });

  it("drops document rows that would push the section over maxBytes, keeping stats/trades/results", async () => {
    const big = (id: string): DocumentPassageRow => ({
      ...OSHA_SCAFFOLD_PASSAGE,
      passageId: id,
      bodyText: `rule ${id} ` + "x".repeat(8_000),
    });
    const rows = [
      big("10000000-0000-4000-8000-000000000041"),
      big("10000000-0000-4000-8000-000000000042"),
      big("10000000-0000-4000-8000-000000000043"),
    ];
    mockedSearch.mockResolvedValue(rows);
    const provider = createKnowledgeEngineProvider();
    const result = await provider.provide(request("window"));
    expect(result.data.stats).toBeDefined();
    expect(result.data.trades.length).toBeGreaterThan(0);
    expect(result.data.results).toBeDefined();
    expect(Buffer.byteLength(JSON.stringify(result.data), "utf8")).toBeLessThanOrEqual(32_768);
    // Rows are kept in relevance order while they fit; the rest are
    // dropped whole, never truncated — so at least one row fits, at
    // least one is dropped, the kept rows are a prefix of the input,
    // and each kept row's body is intact.
    expect(result.data.documents).toBeDefined();
    const kept = result.data.documents ?? [];
    expect(kept.length).toBeGreaterThanOrEqual(1);
    expect(kept.length).toBeLessThan(rows.length);
    expect(kept[0]?.passageId).toBe(rows[0].passageId);
    expect(kept[0]?.bodyText).toBe(rows[0].bodyText);
  });

  it("keeps small document rows within budget", async () => {
    mockedSearch.mockResolvedValue([
      OSHA_SCAFFOLD_PASSAGE,
      { ...OSHA_SCAFFOLD_PASSAGE, passageId: "10000000-0000-4000-8000-000000000042" },
    ]);
    const provider = createKnowledgeEngineProvider();
    const result = await provider.provide(request("scaffold"));
    expect(result.data.documents).toHaveLength(2);
    expect(Buffer.byteLength(JSON.stringify(result.data), "utf8")).toBeLessThanOrEqual(32_768);
  });

  // Jurisdiction scoping + statement timeout (AIE-011, CodeRabbit
  // round on PR #1280): the provider parses the question's location
  // and searches only the jurisdictions that govern it, and the
  // lookup carries a database-side deadline 100 ms inside its own.
  it("scopes the document search to the question's location", async () => {
    mockedSearch.mockResolvedValue([OSHA_SCAFFOLD_PASSAGE]);
    const provider = createKnowledgeEngineProvider();
    const result = await provider.provide(request("What permits do I need in Vigo County, IN?"));
    expect(result.data.documents).toHaveLength(1);
    expect(mockedSearch).toHaveBeenCalledWith({
      query: "What permits do I need in Vigo County, IN?",
      limit: 5,
      jurisdictions: ["US", "US-IN", "US-IN-VIGO"],
      statementTimeoutMs: 1400,
    });
  });

  it("passes no jurisdiction filter for a question with no parseable location", async () => {
    mockedSearch.mockResolvedValue([OSHA_SCAFFOLD_PASSAGE]);
    const provider = createKnowledgeEngineProvider();
    await provider.provide(request("scaffold fall protection"));
    const input = mockedSearch.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(input).not.toHaveProperty("jurisdictions");
    expect(input.statementTimeoutMs).toBe(1400);
  });
});
