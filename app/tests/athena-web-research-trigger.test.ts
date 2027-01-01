// Q3 automatic in-chat web-research trigger (dark). Recorded fixtures
// only: the research runner is injected, no live web/model/spend.
// Trigger discipline: corpus hit => zero research calls; flag off =>
// zero research calls; corpus miss + flag on => exactly one automatic
// call, finding rendered deterministically with the D2 label verbatim.
const executions = new Map<string, Record<string, unknown>>();
const fakeTx = {
  athenaExecution: {
    create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
      executions.set(String(data.id), { ...data });
    }),
    update: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
      const existing = executions.get(where.id);
      if (existing) executions.set(where.id, { ...existing, ...data });
    }),
    findFirst: jest.fn(async ({ where }: { where: { id: string } }) => executions.get(where.id) ?? null),
  },
  athenaExecutionTransition: { create: jest.fn(async () => undefined) },
  athenaTelemetryRecordRow: {
    create: jest.fn(async () => undefined),
    createMany: jest.fn(async () => ({ count: 0 })),
  },
  athenaGenerationRun: { create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({ ...data, createdAt: new Date() })) },
  $queryRaw: jest.fn(async () => [{ spend_usd: { toNumber: () => 0 } }]),
};

jest.mock("../db/client", () => ({
  prisma: fakeTx,
  basePrisma: {
    $transaction: jest.fn(async (callback: (tx: unknown) => Promise<unknown>) => callback(fakeTx)),
  },
}));

import {
  classifyWebResearchTrigger,
  deriveCorpusOutcome,
  renderAutomaticWebResearchFinding,
  webResearchOutcomeWarning,
} from "../modules/athena-kernel/webResearchTrigger";
import type {
  WebResearchFinding,
  WebResearchInput,
  WebResearchOutcome,
} from "../modules/athena-kernel/webResearchService";
import { WEB_RESEARCH_UNVERIFIED_LABEL } from "../modules/athena-kernel/webResearchPolicy";

import { AthenaKernelService } from "../modules/athena-kernel/service";
import { createAthenaContextRegistry } from "../modules/athena-context-engine/registry";
import { createTestContextProvider } from "../modules/athena-context-engine/fixtures/testContextProvider";
import { OSHA_SCAFFOLD_PASSAGE } from "../modules/knowledge-runtime/documentFixtures";
import { getRolePermissions } from "../domain";

const FINDING: WebResearchFinding = {
  id: "finding-1",
  orgId: "org-1",
  status: "pending_confirmation",
  label: WEB_RESEARCH_UNVERIFIED_LABEL,
  claim: "HardiePlank lap siding fasteners are spaced per the manufacturer instructions.",
  citations: [
    {
      sourceUrl: "https://example.invalid/grounding/1",
      publisher: "jameshardie.com",
      title: "Install instructions",
      tier: 1,
      excerpt: "Fastener spacing per instructions.",
      retrievedAt: "2026-12-25T17:00:00.000Z",
    },
  ],
  searchSuggestionsHtml: null,
  query: "hardie plank fastener spacing install",
  questionClass: "install_spec",
  retrievedAt: "2026-12-25T17:00:00.000Z",
  expiresAt: "2027-01-24T17:00:00.000Z",
  confirmationRequired: true,
  pricedLineAllowed: false,
  customerFacingAllowed: false,
};

function knowledgeRegistry(documents: unknown[] | undefined) {
  const registry = createAthenaContextRegistry();
  registry.register(
    createTestContextProvider({
      id: "tradeos.athena.context.knowledge-engine",
      section: "knowledgeEngine",
      activation: "lazy_intent",
      allowedIntents: ["knowledge_lookup"],
      maxBytes: 32_768,
      // E1: documents undefined = search failed/did not run (key absent);
      // [] = searched, genuine miss.
      data: { stats: {}, trades: [], results: [], ...(documents ? { documents } : {}) },
      itemCount: documents?.length ?? 0,
    }),
  );
  return registry;
}

async function chat(options: {
  message: string;
  documents: unknown[] | undefined;
  env: NodeJS.ProcessEnv;
  outcome: WebResearchOutcome;
}) {
  const runner = jest.fn(async (_input: WebResearchInput) => options.outcome);
  const generateDraft = jest.fn(async () => ({
    text: "Fixture draft answer.",
    provider: "fake",
    model: "test",
  }));
  const result = await new AthenaKernelService().handleRequest({
    request: { message: options.message, requestSource: "http" },
    actor: {
      userId: "user-1",
      orgId: "org-1",
      role: "owner",
      permissions: [...getRolePermissions("owner")],
    },
    requestId: "req-trigger",
    env: options.env,
    provider: { generateDraft },
    contextRegistry: knowledgeRegistry(options.documents),
    runWebResearchAutomatic: runner,
  });
  return { result, runner, generateDraft };
}

const FLAG_ON = {
  ATHENA_PROVIDER_MODE: "fake",
  ATHENA_DRAFT_RESPONSES_ENABLED: "true",
  ATHENA_WEB_RESEARCH_ENABLED: "true",
} as NodeJS.ProcessEnv;

const QUESTION = "What fastener spacing does HardiePlank lap siding installation need?";

describe("classifyWebResearchTrigger", () => {
  it("classifies install, code, compatibility, and method questions", () => {
    expect(classifyWebResearchTrigger(QUESTION)?.questionClass).toBe("install_spec");
    expect(
      classifyWebResearchTrigger("What clearance does a breaker panel need per code in Indiana?")
        ?.questionClass,
    ).toBe("code_permit");
    expect(
      classifyWebResearchTrigger("Can I use rigid foam insulation over existing vinyl siding?")
        ?.questionClass,
    ).toBe("product_compatibility");
  });

  it("refuses pricing, customer, scheduling, mutation, and general chat", () => {
    for (const message of [
      "How much does HardiePlank siding cost per square?",
      "What is the customer phone number for the siding job?",
      "Schedule the siding install for Friday?",
      "Send the estimate to the customer?",
      "How are you doing today?",
      "Summarize my active jobs?",
    ]) {
      expect(classifyWebResearchTrigger(message)).toBeNull();
    }
  });
});

describe("deriveCorpusOutcome", () => {
  it("hit only on an admitted document passage; unsearched never misses", () => {
    expect(deriveCorpusOutcome({ documents: [{}] }, true)).toBe("hit");
    expect(deriveCorpusOutcome({ documents: [], results: [{}] }, true)).toBe("miss");
    expect(deriveCorpusOutcome(undefined, false)).toBe("not_searched");
    expect(deriveCorpusOutcome(null, true)).toBe("not_searched");
  });

  // Dark-gate E1 (#1738): corpus-search failure is not a miss.
  it("E1: absent/malformed/error documents derive not_searched, never miss", () => {
    expect(deriveCorpusOutcome({ stats: {}, trades: [], results: [] }, true)).toBe("not_searched");
    expect(deriveCorpusOutcome({ documents: undefined }, true)).toBe("not_searched");
    expect(deriveCorpusOutcome({ documents: "error" }, true)).toBe("not_searched");
    expect(deriveCorpusOutcome({ documents: [], error: "db down" }, true)).toBe("not_searched");
    expect(deriveCorpusOutcome({ documents: [] }, true)).toBe("miss");
  });
});

describe("automatic in-chat trigger (kernel)", () => {
  beforeEach(() => {
    executions.clear();
    jest.clearAllMocks();
  });

  it("corpus miss + flag on: one automatic call, deterministic D2-labelled finding, no draft", async () => {
    const { result, runner, generateDraft } = await chat({
      message: QUESTION,
      documents: [],
      env: FLAG_ON,
      outcome: { status: "finding", finding: FINDING },
    });
    expect(runner).toHaveBeenCalledTimes(1);
    expect(runner.mock.calls[0]?.[0]).toMatchObject({
      corpusOutcome: "miss",
      questionClass: "install_spec",
      orgId: "org-1",
    });
    expect(generateDraft).not.toHaveBeenCalled();
    expect(result.success).toBe(true);
    expect(result.message).toContain("Not in my corpus");
    expect(result.message).toContain("unverified — reference data, confirm before quoting");
    expect(result.message).toContain("[Tier 1] jameshardie.com");
    expect(result.webResearch).toMatchObject({
      status: "finding",
      findingId: "finding-1",
      confirmationRequired: true,
    });
  });

  it("corpus hit: zero research calls, normal draft", async () => {
    const { result, runner, generateDraft } = await chat({
      message: QUESTION,
      documents: [OSHA_SCAFFOLD_PASSAGE],
      env: FLAG_ON,
      outcome: { status: "finding", finding: FINDING },
    });
    expect(runner).not.toHaveBeenCalled();
    expect(generateDraft).toHaveBeenCalled();
    expect(result.webResearch).toBeUndefined();
  });

  it("E1: corpus-search failure (documents absent) fires zero research, warns as failure", async () => {
    const { result, runner, generateDraft } = await chat({
      message: QUESTION,
      documents: undefined,
      env: FLAG_ON,
      outcome: { status: "finding", finding: FINDING },
    });
    expect(runner).not.toHaveBeenCalled();
    expect(generateDraft).toHaveBeenCalled();
    expect(result.webResearch).toBeUndefined();
    expect(result.warnings[0]?.message).toContain("could not be searched");
  });

  it("flag off (default): zero research calls even on a corpus miss", async () => {
    const { runner, generateDraft } = await chat({
      message: QUESTION,
      documents: [],
      env: {
        ATHENA_PROVIDER_MODE: "fake",
        ATHENA_DRAFT_RESPONSES_ENABLED: "true",
      } as NodeJS.ProcessEnv,
      outcome: { status: "finding", finding: FINDING },
    });
    expect(runner).not.toHaveBeenCalled();
    expect(generateDraft).toHaveBeenCalled();
  });

  it("budget/opt-in refusal falls through to draft with not-web-verified warning", async () => {
    const { result, runner, generateDraft } = await chat({
      message: QUESTION,
      documents: [],
      env: FLAG_ON,
      outcome: { status: "refused", reason: "sub-budget-exhausted" },
    });
    expect(runner).toHaveBeenCalledTimes(1);
    expect(generateDraft).toHaveBeenCalled();
    expect(result.warnings[0]?.code).toBe("athena_web_research_not_verified");
    expect(result.warnings[0]?.message).toContain("not web-verified");
  });

  it("router/planner path also triggers automatically on miss", async () => {
    const { result, runner } = await chat({
      message: QUESTION,
      documents: [],
      env: { ...FLAG_ON, ATHENA_ROUTER_PLANNER_ENABLED: "true" } as NodeJS.ProcessEnv,
      outcome: { status: "finding", finding: FINDING },
    });
    expect(runner).toHaveBeenCalledTimes(1);
    expect(result.webResearch?.status).toBe("finding");
  });
});

describe("rendering", () => {
  it("finding render carries label, expiry, and confirmation; warnings name the refusal", () => {
    const rendered = renderAutomaticWebResearchFinding(FINDING);
    expect(rendered).toContain(WEB_RESEARCH_UNVERIFIED_LABEL);
    expect(rendered).toContain("cannot price a line");
    expect(
      webResearchOutcomeWarning({ status: "refused", reason: "org-not-opted-in" }),
    ).toContain("not enabled for this organization");
  });
});
