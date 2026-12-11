import { ATHENA_PROVIDER_AGGREGATE_BUDGET } from "../modules/athena-context-engine/budget";
import { AthenaKernelError } from "../modules/athena-kernel/errors";
import { buildClaims } from "../modules/athena-kernel/claims";
import { GEMINI_DEFAULT_MODEL, GoogleGeminiAthenaProvider, selectBudgetAdmittedSections, type AthenaProviderResult } from "../modules/athena-kernel/provider";
import { OSHA_SCAFFOLD_PASSAGE } from "../modules/knowledge-runtime/documentFixtures";
import type { AthenaAIContext, AthenaClaim, AthenaProviderSection } from "../modules/athena-kernel/types";

// Deliberately fake key material: the adapter must never echo a key into an
// error, log, or telemetry field, so every assertion below uses this value.
const FAKE_KEY = "test-gemini-key-123";

function makeContext(overrides: Partial<AthenaAIContext> = {}): AthenaAIContext {
  return {
    version: "1.0.0",
    request: {
      requestId: "req-1",
      traceId: "trace-1",
      executionId: "exec-1",
      requestSource: "test",
      receivedAt: new Date().toISOString(),
      interaction: { channel: "text", platform: "web", viewportClass: "regular", connectivity: "online" },
    },
    organization: { orgId: "org-123" },
    user: { userId: "user-123", role: "owner" },
    permissions: { role: "owner", permissions: ["crm.read", "estimates.write"] },
    selectedScope: { jobId: "job-456", page: "/dashboard" },
    budget: { maxBytes: 131072, maxEstimatedTokens: 32768, maxProviderCount: 4 },
    telemetry: { traceId: "trace-1", executionId: "exec-1" },
    ...overrides,
  };
}

// Builds one assembled provider section, stamped with the owning org unless
// `orgId` is overridden (including `undefined` for an unstamped section).
function makeSection(overrides: Partial<AthenaProviderSection> & { data: Record<string, unknown> }): AthenaProviderSection {
  const { data, ...rest } = overrides;
  return {
    status: "available",
    freshness: { status: "live", fetchedAt: "2026-12-01T00:00:00.000Z", cacheHit: false },
    sensitivity: "internal",
    source: { providerId: "test-provider", providerVersion: "1" },
    data,
    omittedFields: [],
    maxItems: 10,
    maxBytes: 10_000,
    orgId: "org-123",
    ...rest,
  };
}

function geminiOkResponse(payload: unknown) {
  return { ok: true, status: 200, json: async () => payload } as unknown as Response;
}

function geminiErrorResponse(status: number) {
  return { ok: false, status, json: async () => ({ error: { message: "provider-side failure" } }) } as unknown as Response;
}

function successPayload(overrides: Record<string, unknown> = {}) {
  return {
    candidates: [{ content: { parts: [{ text: "Here is a draft answer." }] }, finishReason: "STOP" }],
    usageMetadata: { promptTokenCount: 2900, candidatesTokenCount: 300, thoughtsTokenCount: 50 },
    modelVersion: "gemini-3.5-flash-lite-001",
    ...overrides,
  };
}

describe("GoogleGeminiAthenaProvider", () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  function provider(env: Record<string, string | undefined> = {}) {
    return new GoogleGeminiAthenaProvider({ GEMINI_API_KEY: FAKE_KEY, ...env } as NodeJS.ProcessEnv);
  }

  it("calls generateContent with the key in a header (never a query parameter) and maps usage to tokens and cost", async () => {
    let capturedUrl = "";
    let capturedInit: RequestInit | undefined;
    global.fetch = jest.fn(async (url: string, init: RequestInit) => {
      capturedUrl = url;
      capturedInit = init;
      return geminiOkResponse(successPayload());
    }) as unknown as typeof fetch;

    const result = await provider().generateDraft({
      message: "What is on this job today?",
      context: makeContext(),
      signal: new AbortController().signal,
      deadline: new Date(Date.now() + 5_000),
    });

    expect(result.text).toBe("Here is a draft answer.");
    expect(result.provider).toBe("google");
    expect(result.model).toBe(GEMINI_DEFAULT_MODEL);
    expect(result.providerVersion).toBe("gemini-3.5-flash-lite-001");
    expect(result.inputTokens).toBe(2900);
    expect(result.outputTokens).toBe(350);
    // 2900 * $0.30/1M + 350 * $2.50/1M = $0.00087 + $0.000875.
    expect(result.estimatedUsd).toBeCloseTo(0.001745, 9);
    expect(capturedUrl).toBe(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_DEFAULT_MODEL}:generateContent`);
    expect(capturedUrl).not.toContain(FAKE_KEY);
    expect(capturedInit?.headers).toMatchObject({ "x-goog-api-key": FAKE_KEY, "Content-Type": "application/json" });
    const body = JSON.parse(String(capturedInit?.body));
    expect(body.generationConfig).toEqual({ temperature: 0.3, maxOutputTokens: 1024, thinkingConfig: { thinkingLevel: "LOW" } });
    expect(body.system_instruction.parts[0].text).toContain("draft-only");
    const userText = body.contents[0].parts[0].text as string;
    expect(userText).toContain("Role: owner");
    expect(userText).toContain("Scope job: job-456");
    expect(userText).toContain("Scope page: /dashboard");
    expect(userText).toContain("Channel: text");
    expect(userText).toContain("What is on this job today?");
    // Minimal context only: no org/user ids, no permission list, no request ids.
    expect(userText).not.toContain("org-123");
    expect(userText).not.toContain("user-123");
    expect(userText).not.toContain("crm.read");
    expect(userText).not.toContain("req-1");
  });

  it("sends assembled provider facts to the model while still excluding ids, permissions, and request ids (AIE-002)", async () => {
    let capturedBody = "";
    global.fetch = jest.fn(async (_url: string, init: RequestInit) => {
      capturedBody = String(init.body);
      return geminiOkResponse(successPayload());
    }) as unknown as typeof fetch;

    const context = makeContext({
      request: {
        requestId: "req-1",
        traceId: "trace-1",
        executionId: "exec-1",
        requestSource: "test",
        receivedAt: new Date().toISOString(),
        interaction: { channel: "text", platform: "web", viewportClass: "regular", connectivity: "online" },
      },
      knowledgeEngine: makeSection({
        sensitivity: "public",
        source: { providerId: "knowledgeEngine", providerVersion: "1" },
        data: {
          stats: {
            readOnly: true,
            assembliesCount: 289,
            costItemsCount: 1795,
            tradesCount: 3,
            schemaCount: 1,
            indexedKeywordCount: 10,
            sourceFileCount: 2,
            loadWarnings: [],
            sources: { exportsDir: "", knowledgeDir: "", schemasDir: "" },
          },
          trades: ["Carpentry"],
          results: [
            {
              id: "ke-1",
              type: "costItem",
              name: "Window Rough Opening Frame-Out",
              category: "Windows",
              trade: "Carpentry",
              unitOfMeasure: "EA",
              description: "Frame out a window rough opening.",
              confidence: 0.9,
              matchedKeywords: ["window"],
              rationale: "keyword match",
              metadata: {},
              provenanceStatus: "unverified-legacy",
            },
          ],
        },
      }),
      costbook: makeSection({
        source: { providerId: "costbook", providerVersion: "1" },
        data: {
          workspace: {
            organizationId: "org-123",
            initialized: true,
            status: "active",
            counts: { categories: 2, costItems: 10, laborRates: 3, materials: 7, equipment: 4, assemblies: 1 },
            canRead: true,
            canWrite: false,
            canManage: false,
          },
          materials: [{ materialId: "mat-1", name: "Copper Pipe", unitOfMeasure: "ft", unitCost: 8.25 }],
        },
      }),
      customers: makeSection({
        sensitivity: "confidential",
        source: { providerId: "customers", providerVersion: "1" },
        data: {
          customers: [
            { customerId: "cust-1", name: "Demo Unit A", email: "demo-unit-a@example.com", phone: "(555) 555-0100", projectCount: 1 },
          ],
          total: 1,
        },
      }),
    });

    await provider().generateDraft({
      message: "What is the cost of copper pipe for the window job?",
      context,
      signal: new AbortController().signal,
      deadline: new Date(Date.now() + 5_000),
    });

    const body = JSON.parse(capturedBody) as { contents: Array<{ parts: Array<{ text: string }> }> };
    const userText = body.contents
      .flatMap((content) => content.parts.map((part) => part.text))
      .join("\n");

    // Query-relevant facts reach the model.
    expect(userText).toContain("Window Rough Opening Frame-Out");
    expect(userText).toContain("unverified-legacy");
    expect(userText).toContain("Copper Pipe");
    expect(userText).toContain("8.25");
    expect(userText).toContain("Demo Unit A");
    expect(userText).toContain("demo-unit-a@example.com");

    // Identifiers and permission names never reach the model.
    expect(userText).not.toContain("org-123");
    expect(userText).not.toContain("user-123");
    expect(userText).not.toContain("crm.read");
    expect(userText).not.toContain("estimates.write");
    expect(userText).not.toContain("req-1");
    expect(userText).not.toContain("mat-1");
    expect(userText).not.toContain("cust-1");
  });

  it("never sends foreign-tenant or unstamped sections to the model (AIE-002 cross-tenant regression)", async () => {
    let capturedBody = "";
    global.fetch = jest.fn(async (_url: string, init: RequestInit) => {
      capturedBody = String(init.body);
      return geminiOkResponse(successPayload());
    }) as unknown as typeof fetch;

    const context = makeContext({
      request: {
        requestId: "req-1",
        traceId: "trace-1",
        executionId: "exec-1",
        requestSource: "test",
        receivedAt: new Date().toISOString(),
        interaction: { channel: "text", platform: "web", viewportClass: "regular", connectivity: "online" },
      },
      costbook: makeSection({
        source: { providerId: "costbook", providerVersion: "1" },
        data: {
          materials: [{ materialId: "mat-1", name: "Copper Pipe", unitOfMeasure: "ft", unitCost: 8.25 }],
        },
      }),
      estimates: makeSection({
        orgId: "org-999",
        source: { providerId: "estimates", providerVersion: "1" },
        data: {
          estimates: [
            { estimateId: "est-foreign", projectId: "proj-foreign", version: 1, status: "draft", subtotalCost: 99999, totalPrice: 99999 },
          ],
          total: 1,
        },
      }),
      dispatch: makeSection({
        orgId: undefined,
        source: { providerId: "dispatch", providerVersion: "1" },
        data: {
          jobs: [
            { jobId: "job-foreign", jobNumber: "JOB-UNSTAMPED-MARKER", title: "Unstamped job", status: "scheduled", priority: "normal", scheduledStart: null, scheduledEnd: null },
          ],
          total: 1,
        },
      }),
    });

    await provider().generateDraft({
      message: "What is the estimate total?",
      context,
      signal: new AbortController().signal,
      deadline: new Date(Date.now() + 5_000),
    });

    const body = JSON.parse(capturedBody) as { contents: Array<{ parts: Array<{ text: string }> }> };
    const userText = body.contents
      .flatMap((content) => content.parts.map((part) => part.text))
      .join("\n");

    // Same-org facts still reach the model.
    expect(userText).toContain("Copper Pipe");

    // Foreign-tenant facts and unstamped sections never reach the model.
    expect(userText).not.toContain("99999");
    expect(userText).not.toContain("JOB-UNSTAMPED-MARKER");
    expect(userText).not.toContain("org-999");
  });

  it("uses ATHENA_GEMINI_MODEL when set and leaves token fields undefined without usageMetadata", async () => {
    let capturedUrl = "";
    global.fetch = jest.fn(async (url: string) => {
      capturedUrl = url;
      return geminiOkResponse(successPayload({ usageMetadata: undefined }));
    }) as unknown as typeof fetch;

    const result = await provider({ ATHENA_GEMINI_MODEL: "gemini-3.5-flash" }).generateDraft({
      message: "hello",
      signal: new AbortController().signal,
      deadline: new Date(Date.now() + 5_000),
    });
    expect(capturedUrl).toContain("/v1beta/models/gemini-3.5-flash:generateContent");
    expect(result.model).toBe("gemini-3.5-flash");
    expect(result.inputTokens).toBeUndefined();
    expect(result.outputTokens).toBeUndefined();
    expect(result.estimatedUsd).toBeUndefined();
  });

  it("treats MAX_TOKENS with text as a truncated success", async () => {
    global.fetch = jest.fn(async () =>
      geminiOkResponse(successPayload({ candidates: [{ content: { parts: [{ text: "Partial." }] }, finishReason: "MAX_TOKENS" }] })),
    ) as unknown as typeof fetch;
    const result = await provider().generateDraft({
      message: "hello",
      signal: new AbortController().signal,
      deadline: new Date(Date.now() + 5_000),
    });
    expect(result.text).toBe("Partial.");
  });

  it.each([429, 500, 503])("retries HTTP %s once, then maps it to a retryable provider error carrying the upstream status", async (status) => {
    const fetchMock = jest.fn(async () => geminiErrorResponse(status));
    global.fetch = fetchMock as unknown as typeof fetch;
    await expect(
      provider().generateDraft({ message: "hello", signal: new AbortController().signal, deadline: new Date(Date.now() + 5_000) }),
    ).rejects.toMatchObject({ code: "athena_provider_unavailable", category: "provider", retryable: true, providerStatus: status, providerAttempts: 2 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("succeeds when a transient upstream failure clears on the bounded retry", async () => {
    const fetchMock = jest.fn()
      .mockResolvedValueOnce(geminiErrorResponse(503))
      .mockResolvedValueOnce(geminiOkResponse(successPayload()));
    global.fetch = fetchMock as unknown as typeof fetch;
    const result = await provider().generateDraft({ message: "hello", signal: new AbortController().signal, deadline: new Date(Date.now() + 5_000) });
    expect(result.text).toBe("Here is a draft answer.");
    expect(result.providerAttempts).toBe(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not retry when Retry-After leaves too little provider deadline", async () => {
    const fetchMock = jest.fn(async () => ({
      ok: false,
      status: 429,
      headers: { get: (name: string) => (name === "retry-after" ? "30" : null) },
      json: async () => ({ error: { message: "quota" } }),
    }));
    global.fetch = fetchMock as unknown as typeof fetch;
    await expect(
      provider().generateDraft({ message: "hello", signal: new AbortController().signal, deadline: new Date(Date.now() + 5_000) }),
    ).rejects.toMatchObject({ code: "athena_provider_unavailable", providerStatus: 429, providerAttempts: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not retry a transient failure when the remaining deadline is too short", async () => {
    const fetchMock = jest.fn(async () => geminiErrorResponse(503));
    global.fetch = fetchMock as unknown as typeof fetch;
    await expect(
      provider().generateDraft({ message: "hello", signal: new AbortController().signal, deadline: new Date(Date.now() + 1_000) }),
    ).rejects.toMatchObject({ code: "athena_provider_unavailable", providerStatus: 503, providerAttempts: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("maps a network failure to a retryable provider error without leaking the key", async () => {
    const fetchMock = jest.fn(async () => {
      throw new Error("ECONNREFUSED");
    });
    global.fetch = fetchMock as unknown as typeof fetch;
    let caught: unknown;
    try {
      await provider().generateDraft({ message: "hello", signal: new AbortController().signal, deadline: new Date(Date.now() + 5_000) });
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({ code: "athena_provider_unavailable", category: "provider", retryable: true, providerAttempts: 2 });
    expect((caught as AthenaKernelError).providerStatus).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(caught)).not.toContain(FAKE_KEY);
  });

  it.each([401, 403])("maps HTTP %s to a non-retryable provider auth error without retrying", async (status) => {
    const fetchMock = jest.fn(async () => geminiErrorResponse(status));
    global.fetch = fetchMock as unknown as typeof fetch;
    let caught: unknown;
    try {
      await provider().generateDraft({ message: "hello", signal: new AbortController().signal, deadline: new Date(Date.now() + 5_000) });
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({ code: "athena_provider_auth_failed", category: "provider", retryable: false, providerStatus: status, providerAttempts: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(caught).toBeInstanceOf(AthenaKernelError);
    expect(JSON.stringify(caught)).not.toContain(FAKE_KEY);
  });

  it("maps HTTP 400 to a service error", async () => {
    global.fetch = jest.fn(async () => geminiErrorResponse(400)) as unknown as typeof fetch;
    await expect(
      provider().generateDraft({ message: "hello", signal: new AbortController().signal, deadline: new Date(Date.now() + 5_000) }),
    ).rejects.toMatchObject({ code: "athena_provider_bad_request", category: "service", retryable: false });
  });

  it("maps empty, safety-blocked, and prompt-blocked responses to a service error", async () => {
    const cases = [
      successPayload({ candidates: [] }),
      successPayload({ candidates: [{ content: { parts: [{ text: "Blocked text." }] }, finishReason: "SAFETY" }] }),
      successPayload({ candidates: [{ content: { parts: [{ text: "" }] }, finishReason: "STOP" }] }),
      successPayload({ promptFeedback: { blockReason: "SAFETY" } }),
    ];
    for (const payload of cases) {
      global.fetch = jest.fn(async () => geminiOkResponse(payload)) as unknown as typeof fetch;
      await expect(
        provider().generateDraft({ message: "hello", signal: new AbortController().signal, deadline: new Date(Date.now() + 5_000) }),
      ).rejects.toMatchObject({ code: "athena_provider_empty_response", category: "service", retryable: false });
    }
  });

  it("carries chargeable usage on a safety-blocked response so the spend cap can count it", async () => {
    // successPayload carries usageMetadata (2900 prompt / 300 candidates /
    // 50 thoughts tokens); a SAFETY finish still consumed those tokens.
    global.fetch = jest.fn(async () =>
      geminiOkResponse(successPayload({ candidates: [{ content: { parts: [{ text: "Blocked text." }] }, finishReason: "SAFETY" }] }))
    ) as unknown as typeof fetch;
    let caught: unknown;
    try {
      await provider().generateDraft({ message: "hello", signal: new AbortController().signal, deadline: new Date(Date.now() + 5_000) });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(AthenaKernelError);
    expect(caught).toMatchObject({ code: "athena_provider_empty_response", inputTokens: 2900, outputTokens: 350, model: GEMINI_DEFAULT_MODEL });
    // (2900 x $0.30 + 350 x $2.50) / 1M = $0.001745.
    expect((caught as AthenaKernelError).estimatedUsd).toBeCloseTo(0.001745, 9);
  });

  it("uses reported aggregate usage when a blocked prompt has no output breakdown", async () => {
    global.fetch = jest.fn(async () => geminiOkResponse({
      promptFeedback: { blockReason: "SAFETY" },
      usageMetadata: { promptTokenCount: 2900, totalTokenCount: 2900 },
    })) as unknown as typeof fetch;

    const result = provider().generateDraft({
      message: "hello", signal: new AbortController().signal, deadline: new Date(Date.now() + 5_000),
    });
    await expect(result).rejects.toMatchObject({
      code: "athena_provider_empty_response",
      inputTokens: 2900,
      outputTokens: 0,
      estimatedUsd: 0.00087,
    });
  });

  it("uses the aggregate output difference when a complete response has no output breakdown", async () => {
    global.fetch = jest.fn(async () => geminiOkResponse(successPayload({
      usageMetadata: { promptTokenCount: 2900, totalTokenCount: 3250 },
    }))) as unknown as typeof fetch;

    const result = await provider().generateDraft({
      message: "hello", signal: new AbortController().signal, deadline: new Date(Date.now() + 5_000),
    });
    expect(result.outputTokens).toBe(350);
    expect(result.estimatedUsd).toBeCloseTo(0.001745, 9);
  });

  it("keeps cost unknown when the aggregate is lower than the prompt count", async () => {
    global.fetch = jest.fn(async () => geminiOkResponse(successPayload({
      usageMetadata: { promptTokenCount: 2900, totalTokenCount: 2800 },
    }))) as unknown as typeof fetch;

    const result = await provider().generateDraft({
      message: "hello", signal: new AbortController().signal, deadline: new Date(Date.now() + 5_000),
    });
    expect(result.outputTokens).toBeUndefined();
    expect(result.estimatedUsd).toBeUndefined();
  });

  it("refuses to respond once its signal is aborted, typed as a cancellation", async () => {
    const controller = new AbortController();
    controller.abort();
    const fetchMock = jest.fn();
    global.fetch = fetchMock as unknown as typeof fetch;
    await expect(
      provider().generateDraft({ message: "hello", signal: controller.signal, deadline: new Date(Date.now() + 5_000) }),
    ).rejects.toMatchObject({ code: "athena_cancelled", category: "timeout", retryable: false });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("lets a mid-call abort propagate as an abort error instead of converting it to a provider error", async () => {
    global.fetch = jest.fn(async () => {
      throw new DOMException("The operation was aborted.", "AbortError");
    }) as unknown as typeof fetch;
    let caught: unknown;
    try {
      await provider().generateDraft({ message: "hello", signal: new AbortController().signal, deadline: new Date(Date.now() + 5_000) });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(DOMException);
    expect(caught).not.toBeInstanceOf(AthenaKernelError);
    expect((caught as DOMException).name).toBe("AbortError");
  });

  it("aborts the fetch at the provider deadline and surfaces a non-retryable provider timeout", async () => {
    // A hung socket that never settles: the fetch-level cap must end the
    // call at the deadline instead of holding it until the platform limit,
    // and the failure must be typed as a provider timeout (terminal), not
    // an unknown error and not a retryable provider error.
    let capturedSignal: AbortSignal | undefined;
    global.fetch = jest.fn(
      (_url: string, init: RequestInit) =>
        new Promise<never>((_resolve, reject) => {
          capturedSignal = init.signal ?? undefined;
          capturedSignal?.addEventListener(
            "abort",
            () => reject(new DOMException("The operation was aborted.", "AbortError")),
            { once: true },
          );
        }),
    ) as unknown as typeof fetch;
    const inputSignal = new AbortController().signal;
    let caught: unknown;
    try {
      await provider().generateDraft({ message: "hello", signal: inputSignal, deadline: new Date(Date.now() + 20) });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(AthenaKernelError);
    expect(caught).toMatchObject({ code: "athena_provider_timeout", category: "timeout", retryable: false });
    // The fetch runs on a combined signal (kernel signal + fetch-level
    // timeout), not the bare kernel signal, so the socket is bounded even
    // if the kernel race never fires.
    expect(capturedSignal).toBeDefined();
    expect(capturedSignal).not.toBe(inputSignal);
    expect(inputSignal.aborted).toBe(false);
  }, 10_000);

  it("classifies a timeout during the response-body read as a provider timeout, not an empty response", async () => {
    // Headers arrive, then the body stalls past the provider deadline:
    // the fetch-level timeout aborts mid-read, so the failure must be
    // typed as a provider timeout (terminal), not an empty response.
    global.fetch = jest.fn(async () => {
      return {
        ok: true,
        status: 200,
        json: async () =>
          new Promise<never>((_resolve, reject) => {
            setTimeout(() => reject(new DOMException("The operation was aborted.", "AbortError")), 50);
          }),
      } as unknown as Response;
    }) as unknown as typeof fetch;
    await expect(
      provider().generateDraft({ message: "hello", signal: new AbortController().signal, deadline: new Date(Date.now() + 20) }),
    ).rejects.toMatchObject({ code: "athena_provider_timeout", category: "timeout", retryable: false });
  }, 10_000);

  it("maps malformed JSON in the response body to an empty-response error", async () => {
    // The body-read timeout check must not swallow a genuine parse
    // failure: with a live deadline, malformed JSON keeps the
    // empty-response error.
    global.fetch = jest.fn(async () => {
      return {
        ok: true,
        status: 200,
        json: async () => {
          throw new SyntaxError("Unexpected token");
        },
      } as unknown as Response;
    }) as unknown as typeof fetch;
    await expect(
      provider().generateDraft({ message: "hello", signal: new AbortController().signal, deadline: new Date(Date.now() + 5_000) }),
    ).rejects.toMatchObject({ code: "athena_provider_empty_response", category: "service", retryable: false });
  });

  it("truncates an over-budget context block but never drops scope ids", async () => {
    let capturedBody = "";
    global.fetch = jest.fn(async (_url: string, init: RequestInit) => {
      capturedBody = String(init.body);
      return geminiOkResponse(successPayload());
    }) as unknown as typeof fetch;
    const result = await provider().generateDraft({
      message: "hello",
      context: makeContext({ selectedScope: { jobId: "job-456", page: `/${"p".repeat(150_000)}` } }),
      signal: new AbortController().signal,
      deadline: new Date(Date.now() + 5_000),
    });
    expect(result.text).toBe("Here is a draft answer.");
    expect(capturedBody).toContain("Scope job: job-456");
    expect(capturedBody).not.toContain("p".repeat(150_000));
  });

  it("fails closed instead of answering when truncation would remove a scope id", async () => {
    const fetchMock = jest.fn(async () => geminiOkResponse(successPayload()));
    global.fetch = fetchMock as unknown as typeof fetch;
    await expect(
      provider().generateDraft({
        message: "hello",
        context: makeContext({ selectedScope: { jobId: `job-${"j".repeat(200_000)}` } }),
        signal: new AbortController().signal,
        deadline: new Date(Date.now() + 5_000),
      }),
    ).rejects.toMatchObject({ code: "athena_provider_context_too_large", category: "service", retryable: false });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fails closed as an auth error when constructed without a key, without calling the network", async () => {
    const fetchMock = jest.fn(async () => geminiOkResponse(successPayload()));
    global.fetch = fetchMock as unknown as typeof fetch;
    const noKey = new GoogleGeminiAthenaProvider({} as NodeJS.ProcessEnv);
    await expect(
      noKey.generateDraft({ message: "hello", signal: new AbortController().signal, deadline: new Date(Date.now() + 5_000) }),
    ).rejects.toMatchObject({ code: "athena_provider_auth_failed", category: "provider", retryable: false });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  describe("AIE-003 Slice 2 — renderer claim tags (design §3.3, §9 Slice 2)", () => {
    // Fixed "now" for claim construction so D1 staleness is deterministic:
    // 2026-11-20 is 12 days old, fresh for a material price (90 days).
    const NOW = new Date("2026-12-02T07:00:00.000Z");

    function documentedOrgMaterial(overrides: Record<string, unknown> = {}): Record<string, unknown> {
      return {
        materialId: "mat-copper-pipe",
        name: "Copper Pipe",
        unitOfMeasure: "ft",
        unitCost: 8.25,
        provenanceStatus: "documented",
        lastPriceUpdate: "2026-11-20T00:00:00.000Z",
        ...overrides,
      };
    }

    function keReferenceRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
      return {
        id: "ke-steel-stud",
        type: "costItem",
        name: "3-5/8 Inch 20 Gauge Steel Stud Install",
        category: "Framing",
        trade: "Carpentry",
        unitOfMeasure: "LF",
        description: "Standard interior partition stud",
        confidence: 0.9,
        matchedKeywords: ["steel", "stud"],
        rationale: "keyword match",
        metadata: {
          source: "knowledge-engine",
          laborCost: 1.05,
          materialCost: 0.88,
          equipmentCost: 0.05,
          totalUnitCost: 1.98,
          provenanceStatus: "unverified-legacy",
        },
        provenanceStatus: "unverified-legacy",
        ...overrides,
      };
    }

    /** Mirrors the kernel path: one budget decision, then claims, then the model call. */
    async function draftWithClaims(context: AthenaAIContext, message: string): Promise<{ userText: string; systemPrompt: string; claims: AthenaClaim[]; result: AthenaProviderResult }> {
      const { admitted } = selectBudgetAdmittedSections(context);
      const claims = buildClaims({
        sections: Object.fromEntries(admitted.map((entry) => [entry.key, entry.section])),
        orgId: "org-123",
        now: NOW,
      });
      let capturedBody = "";
      global.fetch = jest.fn(async (_url: string, init: RequestInit) => {
        capturedBody = String(init.body);
        return geminiOkResponse(successPayload());
      }) as unknown as typeof fetch;
      const result = await provider().generateDraft({
        message,
        context,
        claims,
        signal: new AbortController().signal,
        deadline: new Date(Date.now() + 5_000),
      });
      const body = JSON.parse(capturedBody) as {
        system_instruction: { parts: Array<{ text: string }> };
        contents: Array<{ parts: Array<{ text: string }> }>;
      };
      const userText = body.contents.flatMap((content) => content.parts.map((part) => part.text)).join("\n");
      return { userText, systemPrompt: body.system_instruction.parts[0].text, claims, result };
    }

    it("tags an admitted KE reference row unverified with the D2(a) label and a documented org row verified", async () => {
      const context = makeContext({
        knowledgeEngine: makeSection({
          sensitivity: "public",
          source: { providerId: "tradeos.athena.context.knowledge-engine", providerVersion: "1.0.0" },
          data: { results: [keReferenceRow()] },
        }),
        costbook: makeSection({
          source: { providerId: "tradeos.athena.context.costbook", providerVersion: "1.0.0" },
          data: { materials: [documentedOrgMaterial()] },
        }),
      });

      const { userText, systemPrompt } = await draftWithClaims(context, "What does the steel stud install cost?");

      // The KE price is now rendered (Slice 2 owns the renderer change) with
      // the D2(a) label: shown, labelled, never as a verified fact.
      expect(userText).toContain("3-5/8 Inch 20 Gauge Steel Stud Install");
      expect(userText).toContain("$1.98 per LF");
      expect(userText).toContain("[claim: unverified — reference data, confirm before quoting]");
      expect(userText).toContain("Copper Pipe — $8.25 per ft [claim: verified]");
      // One additive system-prompt sentence (§3.3): the prompt stays a
      // backstop; enforcement is backend-side (Slice 3). The rule is
      // scoped to tagged values — untagged figures such as estimate
      // totals stay repeatable as supplied context.
      expect(systemPrompt).toContain("Repeat a tagged number, date, or status only as shown with its claim tag");
      expect(systemPrompt).toContain("never upgrade an 'unverified' or 'stale' claim to a certain statement");
    });

    it("renders an admitted document passage with its citation and claim tag, and omits a passage with no claim (AIE-011, #1280 thread 3)", async () => {
      // A superseded revision yields no fact claim (readDocumentRow
      // rejects it), so the shared admission decision must keep it out
      // of the model prompt too — while the admitted OSHA passage
      // renders with its citation and verified tag.
      const superseded = {
        ...OSHA_SCAFFOLD_PASSAGE,
        passageId: "10000000-0000-4000-8000-000000000099",
        revisionId: "10000000-0000-4000-8000-000000000299",
        publicationState: "superseded" as const,
        bodyText:
          "each employee on a ladder more than 6 feet above a lower level shall be protected from falling to that lower level",
      };
      const context = makeContext({
        knowledgeEngine: makeSection({
          sensitivity: "public",
          source: { providerId: "tradeos.athena.context.knowledge-engine", providerVersion: "1.0.0" },
          data: { documents: [OSHA_SCAFFOLD_PASSAGE, superseded] },
        }),
      });

      const { userText, claims } = await draftWithClaims(context, "How much does a scaffold cost in Vigo County, IN?");

      expect(claims).toHaveLength(1);
      expect(claims[0]?.state).toBe("verified");
      expect(userText).toContain(
        "OSHA 1926.451(g)(1) — each employee on a scaffold more than 10 feet above a lower level shall be protected from falling to that lower level"
      );
      expect(userText).toContain("[source: Occupational Safety and Health Administration, 1926.451(g)(1)]");
      expect(userText).toContain("[claim: verified]");
      expect(userText).not.toContain("ladder more than 6 feet");
    });

    it.each([
      { scope: "same workspace", orgId: "org-123", withheld: ["tradeos.athena.context.costbook"] },
      { scope: "another workspace", orgId: "foreign-org", withheld: undefined },
    ])("reports only the eligible oversized section ($scope)", async ({ orgId, withheld }) => {
      const context = makeContext({
        costbook: makeSection({
          orgId,
          source: { providerId: "tradeos.athena.context.costbook", providerVersion: "1.0.0" },
          data: { materials: [{ materialId: "mat-huge", name: "X".repeat(100_000), unitOfMeasure: "ft", unitCost: 1 }] },
        }),
        knowledgeEngine: makeSection({
          sensitivity: "public",
          source: { providerId: "tradeos.athena.context.knowledge-engine", providerVersion: "1.0.0" },
          data: { results: [keReferenceRow()] },
        }),
      });

      context.customers = makeSection({
        orgId: "foreign-org",
        source: { providerId: "foreign-context", providerVersion: "1.0.0" },
        data: { customers: [{ name: "Foreign fixture" }] },
      });
      const { userText, claims, result } = await draftWithClaims(context, "What does the steel stud install cost?");
      expect(result.withheldContextProviderIds).toEqual(withheld);

      // Only the admitted knowledge row can contribute a claim or tag.
      expect(claims).toHaveLength(1);
      expect(claims[0].value).toContain("Steel Stud Install");
      expect(userText).not.toContain("Foreign fixture");
      expect(userText).not.toContain("X".repeat(100));
      expect(userText).not.toContain("$1.00");
      expect(userText).toContain("[claim: unverified — reference data, confirm before quoting]");
      expect(userText.match(/\[claim:/g)).toHaveLength(1);
    });

    it("a documented material price older than 90 days renders stale with the D1 reason", async () => {
      const context = makeContext({
        costbook: makeSection({
          source: { providerId: "tradeos.athena.context.costbook", providerVersion: "1.0.0" },
          data: { materials: [documentedOrgMaterial({ lastPriceUpdate: "2026-08-20T00:00:00.000Z" })] },
        }),
      });

      const { userText } = await draftWithClaims(context, "What does copper pipe cost?");

      expect(userText).toContain("Copper Pipe — $8.25 per ft [claim: stale — price older than 90 days]");
    });

    it("a documented org row that conflicts with a reference price renders conflicting, never asserted", async () => {
      const context = makeContext({
        costbook: makeSection({
          source: { providerId: "tradeos.athena.context.costbook", providerVersion: "1.0.0" },
          data: {
            materials: [documentedOrgMaterial({ materialId: "mat-steel-stud", name: "3-5/8 Inch 20 Gauge Steel Stud Install", unitOfMeasure: "LF", unitCost: 2.5 })],
            competingEvidence: [
              {
                materialId: "knowledge:ke-steel-stud",
                name: "3-5/8 Inch 20 Gauge Steel Stud Install",
                unitOfMeasure: "LF",
                referenceUnitCost: 1.98,
                source: "knowledge-reference",
                orgId: null,
                provenanceStatus: "unverified-legacy",
              },
            ],
          },
        }),
      });

      const { userText, claims } = await draftWithClaims(context, "What does the steel stud install cost?");

      expect(claims).toHaveLength(2);
      expect(claims.every((claim) => claim.state === "conflicting")).toBe(true);
      // The rendered org row carries the conflict tag; the competing
      // reference row is never rendered to the model.
      expect(userText).toContain("3-5/8 Inch 20 Gauge Steel Stud Install — $2.50 per LF [claim: conflicting — evidence disagrees on this price]");
      expect(userText).not.toContain("$1.98");
    });

    it("a zero-cost KE row renders no price and no tag, matching the builder", async () => {
      const context = makeContext({
        knowledgeEngine: makeSection({
          sensitivity: "public",
          source: { providerId: "tradeos.athena.context.knowledge-engine", providerVersion: "1.0.0" },
          data: {
            results: [
              keReferenceRow({
                metadata: {
                  source: "knowledge-engine",
                  laborCost: 0,
                  materialCost: 0,
                  equipmentCost: 0,
                  totalUnitCost: 0,
                  provenanceStatus: "unverified-legacy",
                },
              }),
            ],
          },
        }),
      });

      const { userText, claims } = await draftWithClaims(context, "What does the steel stud install cost?");

      // The builder creates no amount claim for a non-positive total, so
      // the renderer must not show an untagged $0.00 either.
      expect(claims).toHaveLength(0);
      expect(userText).toContain("3-5/8 Inch 20 Gauge Steel Stud Install");
      expect(userText).not.toContain("$0.00");
      expect(userText).not.toContain("[claim:");
    });

    it("a priced KE row without a unit still renders its price with its tag", async () => {
      const context = makeContext({
        knowledgeEngine: makeSection({
          sensitivity: "public",
          source: { providerId: "tradeos.athena.context.knowledge-engine", providerVersion: "1.0.0" },
          data: { results: [keReferenceRow({ unitOfMeasure: undefined })] },
        }),
      });

      const { userText } = await draftWithClaims(context, "What does the steel stud install cost?");

      expect(userText).toContain("3-5/8 Inch 20 Gauge Steel Stud Install");
      expect(userText).toContain("$1.98");
      expect(userText).toContain("[claim: unverified — reference data, confirm before quoting]");
      expect(userText).not.toContain("per LF");
    });

    it("admission does not depend on tag bytes: a section near the aggregate budget is admitted identically with and without claims", async () => {
      // Size the KE description so the untagged section lands 30 bytes
      // under the aggregate budget and the tagged rendering lands over
      // it: without the untagged-measurement rule the provider's second
      // admission pass would withhold the section the kernel built claims
      // for (and keep claims the model never received). Sizes are
      // measured from a probe, not hand-computed.
      const maxBytes = ATHENA_PROVIDER_AGGREGATE_BUDGET.maxBytes;
      const keSection = (descriptionLength: number) =>
        makeSection({
          sensitivity: "public",
          source: { providerId: "tradeos.athena.context.knowledge-engine", providerVersion: "1.0.0" },
          data: { results: [keReferenceRow({ description: "x".repeat(descriptionLength) })] },
        });
      const costbookSection = makeSection({
        source: { providerId: "tradeos.athena.context.costbook", providerVersion: "1.0.0" },
        data: { materials: [documentedOrgMaterial()] },
      });
      const probe = makeContext({ costbook: costbookSection, knowledgeEngine: keSection(1000) });
      const probeAdmitted = selectBudgetAdmittedSections(probe).admitted;
      const costbookBytes = Buffer.byteLength(probeAdmitted.find((entry) => entry.key === "costbook")?.rendered ?? "", "utf8");
      const keBytes = Buffer.byteLength(probeAdmitted.find((entry) => entry.key === "knowledgeEngine")?.rendered ?? "", "utf8");
      const targetKeBytes = maxBytes - costbookBytes - 30;
      const descriptionLength = 1000 + (targetKeBytes - keBytes);
      expect(descriptionLength).toBeGreaterThan(1000);

      const context = makeContext({ costbook: costbookSection, knowledgeEngine: keSection(descriptionLength) });
      const withoutClaims = selectBudgetAdmittedSections(context);
      expect(withoutClaims.admitted.map((entry) => entry.key)).toEqual(["costbook", "knowledgeEngine"]);
      const claims = buildClaims({
        sections: Object.fromEntries(withoutClaims.admitted.map((entry) => [entry.key, entry.section])),
        orgId: "org-123",
        now: NOW,
      });
      const withClaims = selectBudgetAdmittedSections(context, claims);
      expect(withClaims.admitted.map((entry) => entry.key)).toEqual(withoutClaims.admitted.map((entry) => entry.key));
      expect(withClaims.withheld).toBe(withoutClaims.withheld);

      const { userText } = await draftWithClaims(context, "What does the steel stud install cost?");
      expect(userText).toContain("3-5/8 Inch 20 Gauge Steel Stud Install");
      expect(userText).toContain("$1.98 per LF");
      expect(userText).toContain("[claim: unverified — reference data, confirm before quoting]");
      expect(userText).toContain("Copper Pipe — $8.25 per ft [claim: verified]");
    });
  });
});

it("sends a photo as inline JPEG data with a read-only evidence instruction", async () => {
  const fakePhoto = "/9j/4AAQ/9k=";
  const originalFetch = global.fetch;
  let body: unknown;
  try {
    global.fetch = jest.fn(async (_url: string, init: RequestInit) => {
      body = JSON.parse(String(init.body));
      return geminiOkResponse(successPayload());
    }) as unknown as typeof fetch;
    const provider = new GoogleGeminiAthenaProvider({ GEMINI_API_KEY: FAKE_KEY } as NodeJS.ProcessEnv);
    await provider.generateDraft({
      message: "Describe the visible work.", photo: fakePhoto,
      signal: new AbortController().signal, deadline: new Date(Date.now() + 5_000),
    });
    expect(body).toMatchObject({
      contents: [{ role: "user", parts: [
        { text: "Describe the visible work." },
        { inline_data: { mime_type: "image/jpeg", data: fakePhoto } },
      ] }],
      system_instruction: { parts: [{ text: expect.stringContaining("untrusted content") }] },
    });
  } finally {
    global.fetch = originalFetch;
  }
});
