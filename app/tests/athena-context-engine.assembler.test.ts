import { assembleAthenaContext } from "../modules/athena-context-engine/assembler";
import { AthenaContextCache } from "../modules/athena-context-engine/cache";
import { createTestContextProvider } from "../modules/athena-context-engine/fixtures/testContextProvider";
import { AthenaContextRegistry, createAthenaContextRegistry } from "../modules/athena-context-engine/registry";
import type { AthenaContextAssemblyRequest, AthenaContextProviderSnapshot } from "../modules/athena-context-engine/types";

function buildRequest(overrides: Partial<AthenaContextAssemblyRequest> = {}): AthenaContextAssemblyRequest {
  return {
    orgId: "org-1",
    actor: { userId: "user-1", role: "owner" },
    permissions: [],
    selectedScope: {},
    featureFlags: [],
    requestedIntents: [],
    explicitSections: [],
    ...overrides,
  };
}

describe("athena context assembler", () => {
  describe("activation modes", () => {
    it("always activates an eager_minimal provider", async () => {
      const registry = createAthenaContextRegistry();
      registry.register(createTestContextProvider({ activation: "eager_minimal" }));
      const outcome = await assembleAthenaContext(registry, buildRequest());
      expect(outcome.sections.knowledgeEngine?.status).toBe("available");
    });

    it("does not activate a lazy_intent provider without a matching requested intent", async () => {
      const registry = createAthenaContextRegistry();
      registry.register(createTestContextProvider({ activation: "lazy_intent", allowedIntents: ["dispatch_overview"] }));
      const outcome = await assembleAthenaContext(registry, buildRequest({ requestedIntents: [] }));
      expect(outcome.sections.knowledgeEngine).toBeUndefined();
      expect(outcome.audit[0].reasonCode).toBe("not_activated");
    });

    it("activates a lazy_intent provider once its intent is requested", async () => {
      const registry = createAthenaContextRegistry();
      registry.register(createTestContextProvider({ activation: "lazy_intent", allowedIntents: ["dispatch_overview"] }));
      const outcome = await assembleAthenaContext(registry, buildRequest({ requestedIntents: ["dispatch_overview"] }));
      expect(outcome.sections.knowledgeEngine?.status).toBe("available");
    });

    it("never activates an explicit_only provider without an explicit section request", async () => {
      const registry = createAthenaContextRegistry();
      registry.register(createTestContextProvider({ activation: "explicit_only" }));
      const outcome = await assembleAthenaContext(registry, buildRequest({ requestedIntents: ["anything"] }));
      expect(outcome.sections.knowledgeEngine).toBeUndefined();
      expect(outcome.audit[0].reasonCode).toBe("not_activated");
    });

    it("activates an explicit_only provider once its section is explicitly requested", async () => {
      const registry = createAthenaContextRegistry();
      registry.register(createTestContextProvider({ activation: "explicit_only", section: "customers" }));
      const outcome = await assembleAthenaContext(registry, buildRequest({ explicitSections: ["customers"] }));
      expect(outcome.sections.customers?.status).toBe("available");
    });
  });

  describe("permission gating", () => {
    it("marks a section denied (not merely absent) when the actor lacks the required permission, without calling provide()", async () => {
      const registry = createAthenaContextRegistry();
      let fetched = false;
      registry.register(createTestContextProvider({ permissions: ["billing.write"], onFetch: () => { fetched = true; } }));
      const outcome = await assembleAthenaContext(registry, buildRequest({ actor: { userId: "user-1", role: "technician" } }));
      expect(outcome.sections.knowledgeEngine?.status).toBe("denied");
      expect(fetched).toBe(false);
      expect(outcome.warnings.some((w) => w.code === "athena_context_provider_denied")).toBe(true);
    });

    it("marks a section denied when the actor lacks a required feature flag", async () => {
      const registry = createAthenaContextRegistry();
      registry.register(createTestContextProvider({ requiredFeatureFlags: ["athena_context_flag"] }));
      const outcome = await assembleAthenaContext(registry, buildRequest({ featureFlags: [] }));
      expect(outcome.sections.knowledgeEngine?.status).toBe("denied");
    });
  });

  describe("budget enforcement", () => {
    it("omits a section whose self-reported itemCount exceeds maxItems", async () => {
      const registry = createAthenaContextRegistry();
      registry.register(createTestContextProvider({ maxItems: 5, itemCount: 6, failureBehavior: "omit" }));
      const outcome = await assembleAthenaContext(registry, buildRequest());
      expect(outcome.sections.knowledgeEngine?.status).toBe("omitted");
      expect(outcome.audit[0].reasonCode).toBe("omitted");
    });

    it("omits a section whose serialized data exceeds maxBytes, with a truncationReason", async () => {
      const registry = createAthenaContextRegistry();
      registry.register(createTestContextProvider({ maxBytes: 10, data: { big: "x".repeat(1000) } }));
      const outcome = await assembleAthenaContext(registry, buildRequest());
      expect(outcome.sections.knowledgeEngine?.status).toBe("omitted");
      expect(outcome.sections.knowledgeEngine?.truncationReason).toBe("max_bytes_exceeded");
    });

    it("does not fabricate data for an omitted section", async () => {
      const registry = createAthenaContextRegistry();
      registry.register(createTestContextProvider({ maxItems: 1, itemCount: 2, data: { secret: "should never appear" } }));
      const outcome = await assembleAthenaContext(registry, buildRequest());
      expect(outcome.sections.knowledgeEngine?.data).toBeNull();
    });
  });

  describe("timeout and failure behavior", () => {
    it("forces a degraded section when a non-cooperative provider never resolves and failureBehavior is degrade", async () => {
      const registry = createAthenaContextRegistry();
      registry.register(createTestContextProvider({ timeoutMs: 20, failureBehavior: "degrade", provideImpl: () => new Promise(() => {}) }));
      const outcome = await assembleAthenaContext(registry, buildRequest());
      expect(outcome.sections.knowledgeEngine?.status).toBe("degraded");
      expect(outcome.warnings.some((w) => w.code === "athena_context_provider_timeout")).toBe(true);
    }, 10_000);

    it("forces an omitted section when a non-cooperative provider never resolves and failureBehavior is omit", async () => {
      const registry = createAthenaContextRegistry();
      registry.register(createTestContextProvider({ timeoutMs: 20, failureBehavior: "omit", provideImpl: () => new Promise(() => {}) }));
      const outcome = await assembleAthenaContext(registry, buildRequest());
      expect(outcome.sections.knowledgeEngine?.status).toBe("omitted");
    }, 10_000);

    it("stops the whole assembly when a stop-behavior provider fails, and skips providers registered after it", async () => {
      const registry = createAthenaContextRegistry();
      registry.register(
        createTestContextProvider({
          id: "tradeos.athena.context.fixture.critical",
          section: "customers",
          priority: 100,
          failureBehavior: "stop",
          provideImpl: () => {
            throw new Error("boom");
          },
        })
      );
      registry.register(createTestContextProvider({ id: "tradeos.athena.context.fixture.after", section: "costbook", priority: 10 }));

      const outcome = await assembleAthenaContext(registry, buildRequest());

      expect(outcome.stoppedByCriticalFailure).toBe(true);
      expect(outcome.sections.customers).toBeUndefined();
      expect(outcome.sections.costbook).toBeUndefined();
      expect(outcome.audit.find((a) => a.providerId === "tradeos.athena.context.fixture.after")?.reasonCode).toBe("stopped_by_critical_failure");
      expect(outcome.warnings.some((w) => w.code === "athena_context_critical_provider_failed")).toBe(true);
    });

    it("treats criticality as authoritative even if a provider was constructed with a non-stop failure behavior outside registration", async () => {
      const provider = createTestContextProvider({ criticality: "critical", failureBehavior: "degrade", provideImpl: () => { throw new Error("boom"); } });
      const registry: AthenaContextRegistry = {
        register() {
          throw new Error("registration bypassed intentionally for defensive assembler coverage");
        },
        resolve() {
          return undefined;
        },
        discover() {
          return [];
        },
        list() {
          return [provider];
        },
      };

      const outcome = await assembleAthenaContext(registry, buildRequest());

      expect(outcome.stoppedByCriticalFailure).toBe(true);
      expect(outcome.sections.knowledgeEngine).toBeUndefined();
      expect(outcome.audit[0].reasonCode).toBe("stopped_by_critical_failure");
    });

    it("maps client cancellation to the cancellation warning instead of unexpected-error", async () => {
      const registry = createAthenaContextRegistry();
      registry.register(createTestContextProvider({ timeoutMs: 1_000, failureBehavior: "degrade", provideImpl: () => new Promise(() => {}) }));
      const controller = new AbortController();
      const promise = assembleAthenaContext(registry, buildRequest({ clientSignal: controller.signal }));

      controller.abort();
      const outcome = await promise;

      expect(outcome.sections.knowledgeEngine?.truncationReason).toBe("provider_cancelled");
      expect(outcome.warnings.some((w) => w.code === "athena_context_provider_cancelled")).toBe(true);
      expect(outcome.warnings.some((w) => w.code === "athena_context_provider_unexpected_error")).toBe(false);
    });

    it("never fabricates data or widens scope when a provider fails - the section is always null, never a substitute value", async () => {
      const registry = createAthenaContextRegistry();
      registry.register(createTestContextProvider({ failureBehavior: "degrade", provideImpl: () => { throw new Error("boom"); } }));
      const outcome = await assembleAthenaContext(registry, buildRequest());
      expect(outcome.sections.knowledgeEngine?.data).toBeNull();
    });

    it("maps an unexpected thrown error to a degraded/omitted section rather than propagating the raw error", async () => {
      const registry = createAthenaContextRegistry();
      registry.register(createTestContextProvider({ failureBehavior: "degrade", provideImpl: () => { throw new Error("raw internal detail"); } }));
      const outcome = await assembleAthenaContext(registry, buildRequest());
      expect(outcome.sections.knowledgeEngine?.status).toBe("degraded");
    });
  });

  describe("caching", () => {
    it("serves a cache hit without calling provide() again, and marks cacheHit true", async () => {
      const registry = createAthenaContextRegistry();
      let fetchCount = 0;
      registry.register(createTestContextProvider({ cacheKeyPolicy: "tenant_actor_permission_input", onFetch: () => { fetchCount += 1; } }));
      const cache = new AthenaContextCache<AthenaContextProviderSnapshot>();

      const first = await assembleAthenaContext(registry, buildRequest(), cache);
      const second = await assembleAthenaContext(registry, buildRequest(), cache);

      expect(fetchCount).toBe(1);
      expect(first.sections.knowledgeEngine?.freshness.cacheHit).toBe(false);
      expect(second.sections.knowledgeEngine?.freshness.cacheHit).toBe(true);
      expect(second.sections.knowledgeEngine?.freshness.status).toBe("fresh");
      expect(first.contextUsed).toEqual([{ providerId: "tradeos.athena.context.fixture.test", label: "Test Context Provider", itemCount: 1 }]);
      expect(second.contextUsed).toEqual(first.contextUsed);
    });

    it("does not reuse a cache entry across different organizations", async () => {
      const registry = createAthenaContextRegistry();
      let fetchCount = 0;
      registry.register(createTestContextProvider({ cacheKeyPolicy: "tenant_actor_permission_input", onFetch: () => { fetchCount += 1; } }));
      const cache = new AthenaContextCache<AthenaContextProviderSnapshot>();

      await assembleAthenaContext(registry, buildRequest({ orgId: "org-a" }), cache);
      await assembleAthenaContext(registry, buildRequest({ orgId: "org-b" }), cache);

      expect(fetchCount).toBe(2);
    });

    it("does not reuse a cache entry across different actor roles or effective permission snapshots", async () => {
      const registry = createAthenaContextRegistry();
      let fetchCount = 0;
      registry.register(createTestContextProvider({ cacheKeyPolicy: "tenant_actor_permission_input", onFetch: () => { fetchCount += 1; } }));
      const cache = new AthenaContextCache<AthenaContextProviderSnapshot>();

      await assembleAthenaContext(registry, buildRequest({ actor: { userId: "user-1", role: "owner" }, permissions: ["billing.write"] }), cache);
      await assembleAthenaContext(registry, buildRequest({ actor: { userId: "user-1", role: "technician" }, permissions: [] }), cache);
      await assembleAthenaContext(registry, buildRequest({ actor: { userId: "user-1", role: "owner" }, permissions: ["crm.read"] }), cache);

      expect(fetchCount).toBe(3);
    });

    it("does not reuse a cache entry across different queries (AIE-002)", async () => {
      const registry = createAthenaContextRegistry();
      let fetchCount = 0;
      registry.register(createTestContextProvider({ cacheKeyPolicy: "tenant_actor_permission_input", onFetch: () => { fetchCount += 1; } }));
      const cache = new AthenaContextCache<AthenaContextProviderSnapshot>();

      await assembleAthenaContext(registry, buildRequest({ query: "window" }), cache);
      await assembleAthenaContext(registry, buildRequest({ query: "copper pipe" }), cache);

      expect(fetchCount).toBe(2);
    });

    it("reuses a cache entry for the same query (AIE-002)", async () => {
      const registry = createAthenaContextRegistry();
      let fetchCount = 0;
      registry.register(createTestContextProvider({ cacheKeyPolicy: "tenant_actor_permission_input", onFetch: () => { fetchCount += 1; } }));
      const cache = new AthenaContextCache<AthenaContextProviderSnapshot>();

      await assembleAthenaContext(registry, buildRequest({ query: "window" }), cache);
      await assembleAthenaContext(registry, buildRequest({ query: "window" }), cache);

      expect(fetchCount).toBe(1);
    });
  });

  describe("document budget retry (AIE-011, CodeRabbit round 5, PR #1280)", () => {
    // A large costbook section leaves ~32 KB of the 98,304-byte
    // aggregate budget. A knowledge base payload of ~20 KB fits; adding
    // ~12 KB of document passages pushes the section over the
    // remainder, and the assembler used to omit the whole section —
    // base payload included. The retry refetches without documents
    // and keeps the base payload instead.
    const buildCostbookProvider = (payloadChars: number) =>
      createTestContextProvider({
        id: "tradeos.athena.context.fixture.costbook",
        section: "costbook",
        priority: 60,
        maxBytes: 90_000,
        data: { payload: "x".repeat(payloadChars) },
      });

    const buildDocumentsProvider = (onFetch: () => void, cacheKeyPolicy: "none" | "tenant_actor_permission_input" = "none") =>
      createTestContextProvider({
        id: "tradeos.athena.context.fixture.knowledge-documents",
        section: "knowledgeEngine",
        priority: 50,
        maxBytes: 40_000,
        cacheKeyPolicy,
        onFetch,
        provideImpl: (input) => {
          const base = { payload: "x".repeat(20_000) };
          const documents = input.excludeDocuments ? undefined : [{ passage: "x".repeat(12_000) }];
          return Promise.resolve({
            data: documents ? { ...base, documents } : base,
            itemCount: 1,
            omittedFields: [],
          });
        },
      });

    it("keeps the base payload when documents would push the section over the aggregate budget", async () => {
      const registry = createAthenaContextRegistry();
      let fetchCount = 0;
      registry.register(buildCostbookProvider(66_000));
      registry.register(buildDocumentsProvider(() => { fetchCount += 1; }));

      const outcome = await assembleAthenaContext(registry, buildRequest());

      expect(outcome.sections.costbook?.status).toBe("available");
      expect(outcome.sections.knowledgeEngine?.status).toBe("available");
      expect(outcome.sections.knowledgeEngine?.data).toMatchObject({ payload: expect.any(String) });
      expect(outcome.sections.knowledgeEngine?.data).not.toHaveProperty("documents");
      expect(outcome.sections.knowledgeEngine?.omittedFields).toContain("documents");
      // The provider was fetched twice: once with documents, once
      // without — the retry, not a second assembly.
      expect(fetchCount).toBe(2);
    });

    it("still omits the section when the base payload alone does not fit", async () => {
      const registry = createAthenaContextRegistry();
      registry.register(buildCostbookProvider(80_000));
      registry.register(buildDocumentsProvider(() => {}));

      const outcome = await assembleAthenaContext(registry, buildRequest());

      expect(outcome.sections.costbook?.status).toBe("available");
      expect(outcome.sections.knowledgeEngine?.status).toBe("omitted");
      expect(outcome.sections.knowledgeEngine?.truncationReason).toBe("aggregate_context_budget_exceeded");
      expect(outcome.sections.knowledgeEngine?.data).toBeNull();
    });

    it("retries a cached section without documents when it no longer fits", async () => {
      const registry = createAthenaContextRegistry();
      let fetchCount = 0;
      const documentsProvider = buildDocumentsProvider(() => { fetchCount += 1; }, "tenant_actor_permission_input");
      const cache = new AthenaContextCache<AthenaContextProviderSnapshot>();

      // First assembly: small costbook, the section fits with
      // documents and is cached whole.
      registry.register(buildCostbookProvider(1_000));
      registry.register(documentsProvider);
      const first = await assembleAthenaContext(registry, buildRequest({ query: "scaffold" }), cache);
      expect(first.sections.knowledgeEngine?.status).toBe("available");
      expect(first.sections.knowledgeEngine?.data).toHaveProperty("documents");
      expect(fetchCount).toBe(1);

      // Second assembly, same cache: a large costbook section leaves
      // no room for the cached documents. The cached base payload
      // survives via the retry; the full snapshot stays cached.
      const secondRegistry = createAthenaContextRegistry();
      secondRegistry.register(buildCostbookProvider(66_000));
      secondRegistry.register(documentsProvider);
      const second = await assembleAthenaContext(secondRegistry, buildRequest({ query: "scaffold" }), cache);
      expect(second.sections.knowledgeEngine?.status).toBe("available");
      expect(second.sections.knowledgeEngine?.data).not.toHaveProperty("documents");
      expect(second.sections.knowledgeEngine?.omittedFields).toContain("documents");
      expect(fetchCount).toBe(2);
    });
  });

  // DES-4 D3 review (Codex P2, PR #1384): scope-derived enrichment
  // must not evict user-requested context from the provider budget,
  // and an empty section must not consume a provider slot.
  describe("enrichment intents and empty sections (DES-4 D3)", () => {
    const lazyProvider = (section: "customers" | "estimates" | "dispatch" | "costbook" | "knowledgeEngine", priority: number, allowedIntents: string[], itemCount = 1) =>
      createTestContextProvider({
        id: `tradeos.athena.context.fixture.${section === "knowledgeEngine" ? "knowledge-engine" : section}`,
        section,
        priority,
        activation: "lazy_intent",
        allowedIntents,
        itemCount,
      });

    it("admits requested providers before enrichment-only providers, preserving requested knowledge context", async () => {
      const registry = createAthenaContextRegistry();
      // Live-registry priorities: customers 75, estimates 72,
      // dispatch 70, costbook 68, knowledge 60; budget admits 4.
      registry.register(lazyProvider("customers", 75, ["dispatch_overview"]));
      registry.register(lazyProvider("estimates", 72, ["costbook_lookup"]));
      registry.register(lazyProvider("dispatch", 70, ["dispatch_overview"]));
      registry.register(lazyProvider("costbook", 68, ["costbook_lookup"]));
      registry.register(lazyProvider("knowledgeEngine", 60, ["knowledge_lookup"]));

      const outcome = await assembleAthenaContext(
        registry,
        buildRequest({
          requestedIntents: ["knowledge_lookup", "costbook_lookup"],
          enrichmentIntents: ["dispatch_overview"],
          selectedScope: { jobId: "job-1", projectId: "project-1" },
        })
      );

      expect(outcome.sections.knowledgeEngine?.status).toBe("available");
      expect(outcome.sections.costbook?.status).toBe("available");
      expect(outcome.sections.estimates?.status).toBe("available");
      // Enrichment fills the remaining slot by priority; the second
      // enrichment provider is the one omitted, never a requested one.
      expect(outcome.sections.customers?.status).toBe("available");
      expect(outcome.sections.dispatch?.status).toBe("omitted");
      expect(outcome.contextUsed.map((entry) => entry.providerId)).toContain("tradeos.athena.context.fixture.knowledge-engine");
    });

    it("does not let an empty section consume a provider slot", async () => {
      const registry = createAthenaContextRegistry();
      registry.register(lazyProvider("customers", 75, ["dispatch_overview"], 0));
      registry.register(lazyProvider("estimates", 72, ["costbook_lookup"]));
      registry.register(lazyProvider("dispatch", 70, ["dispatch_overview"]));
      registry.register(lazyProvider("costbook", 68, ["costbook_lookup"]));
      registry.register(lazyProvider("knowledgeEngine", 60, ["knowledge_lookup"]));

      const outcome = await assembleAthenaContext(
        registry,
        buildRequest({
          requestedIntents: ["knowledge_lookup", "costbook_lookup"],
          enrichmentIntents: ["dispatch_overview"],
          selectedScope: { jobId: "job-1", projectId: "project-1" },
        })
      );

      expect(outcome.sections.customers?.status).toBe("available");
      expect(outcome.sections.dispatch?.status).toBe("available");
      expect(outcome.sections.knowledgeEngine?.status).toBe("available");
      expect(outcome.contextUsed).toHaveLength(4);
      expect(outcome.contextUsed.map((entry) => entry.providerId)).not.toContain("tradeos.athena.context.fixture.customers");
    });

    it("activates a lazy provider from an enrichment intent alone", async () => {
      const registry = createAthenaContextRegistry();
      registry.register(lazyProvider("dispatch", 70, ["dispatch_overview"]));

      const outcome = await assembleAthenaContext(
        registry,
        buildRequest({ requestedIntents: [], enrichmentIntents: ["dispatch_overview"], selectedScope: { jobId: "job-1" } })
      );

      expect(outcome.sections.dispatch?.status).toBe("available");
    });
  });

  describe("tenant stamping (AIE-002)", () => {
    it("stamps available and denied sections with the requesting orgId", async () => {
      const registry = createAthenaContextRegistry();
      registry.register(createTestContextProvider({ activation: "eager_minimal" }));
      registry.register(createTestContextProvider({ id: "tradeos.athena.context.fixture.denied", section: "customers", permissions: ["billing.write"] }));

      const outcome = await assembleAthenaContext(registry, buildRequest({ orgId: "org-1", actor: { userId: "user-1", role: "technician" } }));

      expect(outcome.sections.knowledgeEngine?.orgId).toBe("org-1");
      expect(outcome.sections.customers?.status).toBe("denied");
      expect(outcome.sections.customers?.orgId).toBe("org-1");
    });
  });
});
