import { assertValidProviderDefinition } from "../modules/athena-context-engine/registry";
import { assertValidContextProviderFetchResult } from "../modules/athena-context-engine/resultValidation";
import { createKnowledgeEngineProvider } from "../modules/athena-context-engine/providers/knowledgeEngineProvider";

describe("knowledgeEngine context provider", () => {
  it("is a valid provider definition", () => {
    expect(() => assertValidProviderDefinition(createKnowledgeEngineProvider())).not.toThrow();
  });

  it("declares public sensitivity and no permission requirement", () => {
    const provider = createKnowledgeEngineProvider();
    expect(provider.sensitivity).toBe("public");
    expect(provider.permissions).toEqual([]);
    expect(provider.section).toBe("knowledgeEngine");
  });

  it("fetches stats and trades through KnowledgeRuntimeService, producing a valid fetch result", async () => {
    const provider = createKnowledgeEngineProvider();
    const result = await provider.provide({
      orgId: "org-1",
      actor: { userId: "user-1", role: "owner" },
      selectedScope: {},
      deadline: new Date(Date.now() + 5_000),
      cancellationSignal: new AbortController().signal,
    });

    expect(() => assertValidContextProviderFetchResult(result)).not.toThrow();
    expect(result.data.stats.readOnly).toBe(true);
    expect(result.data.trades.length).toBeGreaterThan(0);
    expect(result.itemCount).toBe(result.data.trades.length);
  });

  it("returns query-matched reference results alongside stats and trades (AIE-002)", async () => {
    const provider = createKnowledgeEngineProvider();
    const request = { orgId: "org-1", actor: { userId: "user-1", role: "owner" as const }, selectedScope: {}, deadline: new Date(Date.now() + 5_000), cancellationSignal: new AbortController().signal };

    const withoutQuery = await provider.provide(request);
    expect(withoutQuery.data.results).toBeUndefined();

    const withQuery = await provider.provide({ ...request, query: "window" });
    for (const query of ["Price check on window?", "What's window running these days?"]) {
      const priceCheck = await provider.provide({ ...request, query });
      expect(priceCheck.data.results).toEqual(withQuery.data.results);
    }

    expect(() => assertValidContextProviderFetchResult(withQuery)).not.toThrow();
    expect(withQuery.data.results).toBeDefined();
    expect(withQuery.data.results!.length).toBeGreaterThan(0);
    expect(withQuery.data.results!.length).toBeLessThanOrEqual(15);
    expect(withQuery.data.results!.some((result) => result.name.toLowerCase().includes("window") || result.matchedKeywords.some((keyword) => keyword.toLowerCase().includes("window")))).toBe(true);
    expect(withQuery.itemCount).toBe(withQuery.data.trades.length + withQuery.data.results!.length);
    // Query-matched rows change the provenance hash, so a cached no-query
    // snapshot can never stand in for a queried one.
    expect(withQuery.sourceHash).not.toBe(withoutQuery.sourceHash);
  });

  it("includes a real, deterministic sourceHash rather than a fabricated version string", async () => {
    const provider = createKnowledgeEngineProvider();
    const request = { orgId: "org-1", actor: { userId: "user-1", role: "owner" as const }, selectedScope: {}, deadline: new Date(Date.now() + 5_000), cancellationSignal: new AbortController().signal };
    const first = await provider.provide(request);
    const second = await provider.provide(request);
    expect(first.sourceHash).toBeDefined();
    expect(first.sourceHash).toBe(second.sourceHash);
  });
});
