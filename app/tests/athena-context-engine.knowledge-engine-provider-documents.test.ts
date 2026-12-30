// AIE-011 — knowledgeEngine provider: document lookup deadline and
// byte budget (CodeRabbit round on PR #1280).
//
// The assembler races provide() against the provider's 2000 ms
// timeout and omits the whole section when its serialized data
// exceeds maxBytes. A slow document lookup must therefore omit
// documents only — never take down stats/trades/results — and
// documents must be added only while the payload stays within the
// provider's own budget. That keeps documents from evicting context
// within this provider's payload; the assembler's aggregate budget
// is separate, and the assembler retries without documents when the
// aggregate budget would drop the section (CodeRabbit round 5,
// PR #1280).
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

  it("drops document rows the claim builder cannot quote, keeping stats/trades/results", async () => {
    // CodeRabbit round 5: rows longer than the fact-claim bound
    // (500 chars) yield no claim, so they must not consume an
    // Athena slot — or the section byte budget. The section stays
    // within budget with stats/trades/results intact.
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
    // E1: the search ran and admitted nothing quotable — explicit
    // empty array (genuine miss), distinct from absent (failure).
    expect(result.data.documents).toEqual([]);
  });

  it("applies the five-result cap after the quotability check, so a sixth quotable passage is not starved", async () => {
    // CodeRabbit round 5: five higher-ranked 501-char passages
    // must not consume all five slots — the sixth, quotable passage
    // reaches the claim builder.
    const long = (id: string): DocumentPassageRow => ({
      ...OSHA_SCAFFOLD_PASSAGE,
      passageId: id,
      bodyText: "x".repeat(501),
    });
    const quotable: DocumentPassageRow = {
      ...OSHA_SCAFFOLD_PASSAGE,
      passageId: "10000000-0000-4000-8000-000000000046",
      bodyText: "each employee on a scaffold shall be protected from falling",
    };
    mockedSearch.mockResolvedValue([
      long("10000000-0000-4000-8000-000000000041"),
      long("10000000-0000-4000-8000-000000000042"),
      long("10000000-0000-4000-8000-000000000043"),
      long("10000000-0000-4000-8000-000000000044"),
      long("10000000-0000-4000-8000-000000000045"),
      quotable,
    ]);
    const provider = createKnowledgeEngineProvider();
    const result = await provider.provide(request("scaffold"));
    expect(result.data.documents).toHaveLength(1);
    expect(result.data.documents?.[0]?.passageId).toBe(quotable.passageId);
    // The fetch asks for candidates beyond the five-result cap, so
    // the quotable sixth row is available to keep.
    expect(mockedSearch).toHaveBeenCalledWith(
      expect.objectContaining({ limit: 25 })
    );
  });

  it("E1: a searched corpus with zero rows returns explicit empty documents (genuine miss)", async () => {
    mockedSearch.mockResolvedValue([]);
    const provider = createKnowledgeEngineProvider();
    const result = await provider.provide(request("scaffold"));
    expect(result.data.documents).toEqual([]);
  });

  it("skips the document search entirely when excludeDocuments is set (assembler retry)", async () => {
    const provider = createKnowledgeEngineProvider();
    const result = await provider.provide({ ...request("scaffold"), excludeDocuments: true });
    expect(mockedSearch).not.toHaveBeenCalled();
    expect(result.data.stats).toBeDefined();
    expect(result.data.trades.length).toBeGreaterThan(0);
    expect(result.data.results).toBeDefined();
    expect(result.data.documents).toBeUndefined();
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
  // The location is excluded from the search terms (CodeRabbit round
  // on PR #1280): sending it would reject the federal passages that
  // govern the place. The jurisdiction filter keeps the scope.
  it("scopes the document search to the question's location", async () => {
    mockedSearch.mockResolvedValue([OSHA_SCAFFOLD_PASSAGE]);
    const provider = createKnowledgeEngineProvider();
    const result = await provider.provide(request("What permits do I need in Vigo County, IN?"));
    expect(result.data.documents).toHaveLength(1);
    expect(mockedSearch).toHaveBeenCalledWith({
      query: "What permits do I need",
      limit: 25,
      jurisdictions: ["US", "US-IN", "US-IN-VIGO"],
      statementTimeoutMs: 1400,
    });
  });

  it("excludes the parsed location from the document search terms, so a federal passage is not rejected for missing it", async () => {
    // CodeRabbit round on PR #1280, thread 1 of 8: "How much does a
    // scaffold cost in Vigo County, IN?" sent the whole question as
    // the search query, so the federal scaffold passage was rejected
    // by the scorer for not containing "vigo" and "county" — even
    // though the jurisdiction filter had already admitted it. The
    // retrieval terms drop the location; the filter keeps the scope.
    mockedSearch.mockResolvedValue([OSHA_SCAFFOLD_PASSAGE]);
    const provider = createKnowledgeEngineProvider();
    const result = await provider.provide(request("How much does a scaffold cost in Vigo County, IN?"));
    expect(result.data.documents).toHaveLength(1);
    expect(mockedSearch).toHaveBeenCalledWith({
      query: "How much does a scaffold cost",
      limit: 25,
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
