// Athena actuals learning (Q4) service against an in-memory Prisma
// fake + fake governed memory (RLS/trigger behavior is
// integration-tested in athena-actuals-learning.rls.integration.ts).
// Covers: dark gate, default ON, opt-out stops capture, recorded
// acknowledgement, confirmed-closeout capture only, tenant scoping of
// every query, profile aggregates via athena-memory kinds, cold-start
// profile silence, per-job exclusion, and forget.
type Row = Record<string, any>;

const state: {
  settings: Map<string, Row>;
  facts: Row[];
  jobs: Row[];
  estimates: Row[];
  expenses: Row[];
  changeOrders: Row[];
  seq: number;
} = {
  settings: new Map(),
  facts: [],
  jobs: [],
  estimates: [],
  expenses: [],
  changeOrders: [],
  seq: 0,
};

function matches(row: Row, where: Row = {}): boolean {
  return Object.entries(where).every(([key, value]) => {
    if (value && typeof value === "object" && !(value instanceof Date)) {
      if ("not" in value) return row[key] !== value.not;
      if ("OR" in value) return true;
      return true;
    }
    return row[key] === value;
  });
}

const mockPrisma: any = {
  organizationSettings: {
    findUnique: jest.fn(async ({ where }: any) => state.settings.get(where.orgId) ?? null),
    upsert: jest.fn(async ({ where, update, create }: any) => {
      const existing = state.settings.get(where.orgId);
      const row = existing ? { ...existing, ...update } : { ...create };
      state.settings.set(where.orgId, row);
      return row;
    }),
  },
  athenaJobActual: {
    count: jest.fn(async ({ where }: any) => state.facts.filter((r) => matches(r, where)).length),
    findMany: jest.fn(async ({ where }: any) => state.facts.filter((r) => matches(r, where))),
    upsert: jest.fn(async ({ where, update, create }: any) => {
      const key = where.orgId_jobId;
      const existing = state.facts.find((r) => r.orgId === key.orgId && r.jobId === key.jobId);
      if (existing) {
        Object.assign(existing, update);
        return existing;
      }
      const row = { id: `fact-${++state.seq}`, ...create };
      state.facts.push(row);
      return row;
    }),
    deleteMany: jest.fn(async ({ where }: any) => {
      const before = state.facts.length;
      state.facts = state.facts.filter((r) => !matches(r, where));
      return { count: before - state.facts.length };
    }),
  },
  job: {
    findFirst: jest.fn(async ({ where }: any) =>
      state.jobs.find((r) => r.id === where.id && r.orgId === where.orgId) ?? null,
    ),
  },
  estimate: {
    findFirst: jest.fn(async ({ where }: any) => {
      const row = state.estimates.find((r) => r.id === where.id);
      if (!row) return null;
      // Mirror the org guard: estimate must belong to the org or be
      // legacy-null-org (project check happens in the service).
      const orgs = (where.OR ?? []).map((c: Row) => c.orgId);
      return orgs.includes(row.orgId) ? row : null;
    }),
  },
  jobExpense: {
    findMany: jest.fn(async ({ where }: any) =>
      state.expenses.filter((r) => r.orgId === where.orgId && r.jobId === where.jobId),
    ),
  },
  changeOrder: {
    findMany: jest.fn(async ({ where }: any) =>
      state.changeOrders.filter((r) => r.projectId === where.projectId && r.status === where.status),
    ),
  },
};

mockPrisma.$queryRaw = jest.fn(async () => [{ id: "org" }]);
jest.mock("../db/client", () => ({ prisma: mockPrisma, basePrisma: mockPrisma }));
jest.mock("../db/requestSession", () => ({
  runInDatabaseTransaction: async (_client: unknown, operation: (tx: unknown) => Promise<unknown>) =>
    operation(mockPrisma),
}));

import { AthenaActualsLearningService } from "../modules/athena-actuals-learning/service";

const ownerA = { userId: "user-a", orgId: "org-a", role: "owner" };
const ownerB = { userId: "user-b", orgId: "org-b", role: "owner" };
const techA = { userId: "user-tech", orgId: "org-a", role: "technician" };
const NOW = new Date("2026-12-24T12:00:00.000Z");

function fakeMemory() {
  const records = new Map<string, Row>();
  return {
    records,
    remember: jest.fn(async (input: Row) => {
      records.set(`${input.orgId}:${input.kind}`, input);
      return { decision: "store", reasonCode: "athena_memory_created" };
    }),
    forgetByKey: jest.fn(async (input: Row) => {
      const existed = records.delete(`${input.orgId}:${input.kind}`);
      return { deletedCount: existed ? 1 : 0 };
    }),
  };
}

function seedJob(orgId: string, suffix: string, over: Row = {}) {
  const jobId = `job-${orgId}-${suffix}`;
  const estimateId = `est-${orgId}-${suffix}`;
  const projectId = `proj-${orgId}-${suffix}`;
  state.jobs.push({
    id: jobId,
    orgId,
    projectId,
    title: `Bathroom ${suffix}`,
    status: "completed",
    completedAt: new Date("2026-12-20T00:00:00.000Z"),
    customer: { name: "Real Customer", email: "real@customer.example.org", phone: "812-236-7128" },
    project: { id: projectId, name: `Bathroom ${suffix}` },
    sourceProposal: { id: `prop-${orgId}-${suffix}`, estimateId, finalPrice: 2242 },
    ...over,
  });
  state.estimates.push({
    id: estimateId,
    orgId,
    projectId,
    subtotalCost: 1900,
    totalPrice: 2242,
    taxAmount: 0,
    overheadPct: 10,
    profitPct: 8,
    lineItems: [
      { costType: "material", lineCost: 1000 },
      { costType: "labor", lineCost: 800 },
      { costType: "disposal", lineCost: 100 },
    ],
  });
  state.expenses.push(
    {
      id: `exp-${orgId}-${suffix}-1`,
      orgId,
      jobId,
      amountCents: 115000,
      category: "material",
      vendor: "Jones and Sons",
      paymentResponsibility: "contractor",
      voidedAt: null,
    },
    {
      id: `exp-${orgId}-${suffix}-2`,
      orgId,
      jobId,
      amountCents: 76000,
      category: "labor",
      vendor: "",
      paymentResponsibility: "contractor",
      voidedAt: null,
    },
  );
  return jobId;
}

function service(memory = fakeMemory(), env: Row = { ATHENA_ACTUALS_LEARNING_ENABLED: "true" }) {
  return {
    svc: new AthenaActualsLearningService({
      memory: memory as never,
      env: env as NodeJS.ProcessEnv,
      now: () => NOW,
    }),
    memory,
  };
}

beforeEach(() => {
  state.settings.clear();
  state.facts = [];
  state.jobs = [];
  state.estimates = [];
  state.expenses = [];
  state.changeOrders = [];
  jest.clearAllMocks();
});

describe("dark + default-on handling", () => {
  it("status reports dark, org default ON, notice owed, cold start", async () => {
    const { svc } = service(fakeMemory(), {});
    const status = await svc.getStatus(ownerA);
    expect(status.enabledInEnvironment).toBe(false);
    expect(status.orgEnabled).toBe(true); // default ON, existing orgs included
    expect(status.noticeOwed).toBe(true);
    expect(status.confirmedJobs).toBe(0);
    expect(status.suggestionsReady).toBe(false);
  });

  it("capture does not run while dark", async () => {
    const jobId = seedJob("org-a", "1");
    const { svc, memory } = service(fakeMemory(), {});
    await expect(svc.confirmJobActuals(ownerA, jobId, "complete")).rejects.toMatchObject({
      statusCode: 404,
    });
    expect(state.facts).toHaveLength(0);
    expect(memory.remember).not.toHaveBeenCalled();
  });

  it("acknowledgement records version/timestamp/actor/choice; turn_off opts out", async () => {
    const { svc } = service();
    const status = await svc.acknowledgeNotice(ownerA, "turn_off");
    expect(status.orgEnabled).toBe(false);
    expect(status.noticeOwed).toBe(false);
    expect(status.acknowledgement).toEqual({
      noticeVersion: "2026-12-23.1",
      acknowledgedAt: NOW.toISOString(),
      acknowledgedBy: "user-a",
      choice: "turn_off",
    });
  });

  it("opt-out stops capture immediately", async () => {
    const jobId = seedJob("org-a", "1");
    const { svc } = service();
    await svc.setEnabled(ownerA, false);
    await expect(svc.confirmJobActuals(ownerA, jobId, "complete")).rejects.toMatchObject({
      statusCode: 409,
    });
    expect(state.facts).toHaveLength(0);
  });

  it("technician has no surface", async () => {
    const { svc } = service();
    await expect(svc.getStatus(techA)).rejects.toMatchObject({ statusCode: 403 });
    await expect(svc.forgetPricingHistory(techA)).rejects.toMatchObject({ statusCode: 403 });
  });
});

describe("confirmed-closeout capture", () => {
  it("only 'complete' teaches; fact carries variance, markup, provenance", async () => {
    const jobId = seedJob("org-a", "1");
    const { svc } = service();
    const notYet = await svc.confirmJobActuals(ownerA, jobId, "not_yet");
    expect(notYet.factId).toBeNull();
    expect(state.facts).toHaveLength(0);

    const done = await svc.confirmJobActuals(ownerA, jobId, "complete");
    expect(done.confirmedJobs).toBe(1);
    expect(state.facts).toHaveLength(1);
    const fact = state.facts[0];
    expect(fact.orgId).toBe("org-a");
    expect(fact.actualsComplete).toBe(true);
    expect(fact.actualsConfirmedBy).toBe("user-a");
    expect(fact.isSynthetic).toBe(false);
    expect(Number(fact.estimatedCents)).toBe(190000);
    expect(Number(fact.actualCents)).toBe(191000);
    expect(fact.effectiveMarkupPct).toBe(18);
    expect(fact.varianceByType.material.variancePct).toBe(15);
    expect(fact.vendors).toEqual(["jones and sons"]);
  });

  it("incomplete job and missing baseline are refused, never invented", async () => {
    const openJob = seedJob("org-a", "open", { status: "on_site", completedAt: null });
    const noBaseline = seedJob("org-a", "nb", { sourceProposal: null });
    const { svc } = service();
    await expect(svc.confirmJobActuals(ownerA, openJob, "complete")).rejects.toMatchObject({
      statusCode: 409,
    });
    await expect(svc.confirmJobActuals(ownerA, noBaseline, "complete")).rejects.toMatchObject({
      statusCode: 422,
    });
    expect(state.facts).toHaveLength(0);
  });

  it("synthetic job fact is stored flagged and never counts toward cold start", async () => {
    const jobId = seedJob("org-a", "demo", {
      customer: { name: "Demo — Customer", email: "demo@example.com", phone: "812-555-0101" },
    });
    const { svc } = service();
    const done = await svc.confirmJobActuals(ownerA, jobId, "complete");
    expect(state.facts[0].isSynthetic).toBe(true);
    expect(done.confirmedJobs).toBe(0);
  });

  it("cross-tenant job is invisible: org B cannot confirm org A's job", async () => {
    const jobId = seedJob("org-a", "1");
    const { svc } = service();
    await expect(svc.confirmJobActuals(ownerB, jobId, "complete")).rejects.toMatchObject({
      statusCode: 404,
    });
    expect(state.facts).toHaveLength(0);
  });
});

describe("profile aggregates via governed memory", () => {
  it("cold start writes no profile; 3 confirmed jobs write markup/variance/supplier kinds", async () => {
    const { svc, memory } = service();
    const j1 = seedJob("org-a", "1");
    const j2 = seedJob("org-a", "2");
    const j3 = seedJob("org-a", "3");
    await svc.confirmJobActuals(ownerA, j1, "complete");
    await svc.confirmJobActuals(ownerA, j2, "complete");
    expect(memory.records.size).toBe(0); // silence under 3 jobs

    await svc.confirmJobActuals(ownerA, j3, "complete");
    const kinds = [...memory.records.keys()].sort();
    expect(kinds).toContain("org-a:pricing.markup_habit");
    expect(kinds).toContain("org-a:pricing.variance.material");
    expect(kinds).toContain("org-a:pricing.supplier_habits");
    const markup = memory.records.get("org-a:pricing.markup_habit")!;
    expect(markup.scope).toBe("organization");
    expect(markup.subjectId).toBe("org-a");
    expect(markup.source).toMatchObject({ kind: "application_record", trusted: true });
    expect(markup.value).toMatchObject({ medianPct: 18, sampleJobs: 3 });
    expect(markup.retention.tier).toBe("long_term");

    const status = await svc.getStatus(ownerA);
    expect(status.suggestionsReady).toBe(true);
  });

  it("profile is tenant-isolated: org B facts never enter org A aggregates", async () => {
    const { svc, memory } = service();
    for (const suffix of ["1", "2", "3"]) {
      await svc.confirmJobActuals(ownerA, seedJob("org-a", suffix), "complete");
    }
    // Org B has no confirmed jobs: its recomputation writes nothing
    // and forgets only its own kinds.
    await svc.recomputeProfile(ownerB);
    for (const key of memory.records.keys()) {
      expect(key.startsWith("org-a:")).toBe(true);
    }
    const statusB = await svc.getStatus(ownerB);
    expect(statusB.confirmedJobs).toBe(0);
    expect(statusB.suggestionsReady).toBe(false);
  });

  it("per-job exclusion removes the fact and refreshes the profile", async () => {
    const { svc, memory } = service();
    const jobs = ["1", "2", "3"].map((suffix) => seedJob("org-a", suffix));
    for (const jobId of jobs) await svc.confirmJobActuals(ownerA, jobId, "complete");
    expect(memory.records.has("org-a:pricing.markup_habit")).toBe(true);

    await svc.confirmJobActuals(ownerA, jobs[0], "exclude");
    expect(state.facts).toHaveLength(2);
    // Back under the cold-start floor: profile kind is forgotten.
    expect(memory.records.has("org-a:pricing.markup_habit")).toBe(false);
    await expect(svc.confirmJobActuals(ownerA, jobs[0], "complete")).rejects.toMatchObject({
      statusCode: 409,
    });
  });
});

describe("forget my pricing history", () => {
  it("deletes facts + profile, leaves source records and opt-out state", async () => {
    const { svc, memory } = service();
    for (const suffix of ["1", "2", "3"]) {
      await svc.confirmJobActuals(ownerA, seedJob("org-a", suffix), "complete");
    }
    expect(state.facts).toHaveLength(3);
    expect(memory.records.size).toBeGreaterThan(0);

    const outcome = await svc.forgetPricingHistory(ownerA);
    expect(outcome.deletedFacts).toBe(3);
    expect(outcome.deletedProfileRecords).toBeGreaterThan(0);
    expect(state.facts).toHaveLength(0);
    expect(memory.records.size).toBe(0);
    // Source jobs/expenses untouched.
    expect(state.jobs).toHaveLength(3);
    expect(state.expenses).toHaveLength(6);
  });

  it("forget works while dark and opted out", async () => {
    const { svc } = service(fakeMemory(), {});
    await svc.setEnabled(ownerA, false);
    await expect(svc.forgetPricingHistory(ownerA)).resolves.toEqual({
      deletedFacts: 0,
      deletedProfileRecords: 0,
    });
  });
});

describe("review fixes", () => {
  it("markup derives from accepted proposal price, not estimate price", async () => {
    const jobId = seedJob("org-a", "override", {
      acceptedBaselineJson: { finalPrice: "2100" },
    });
    const { svc } = service();
    await svc.confirmJobActuals(ownerA, jobId, "complete");
    expect(state.facts).toHaveLength(1);
    expect(Number(state.facts[0].effectiveMarkupPct)).toBeCloseTo(10.53, 2);
  });

  it("excluding a taught job while disabled forgets profile aggregates", async () => {
    const { svc, memory } = service();
    const ids = [seedJob("org-a", "1"), seedJob("org-a", "2"), seedJob("org-a", "3")];
    for (const id of ids) await svc.confirmJobActuals(ownerA, id, "complete");
    expect(memory.records.has("org-a:pricing.markup_habit")).toBe(true);
    await svc.setEnabled(ownerA, false);
    await svc.confirmJobActuals(ownerA, ids[0], "exclude");
    expect(memory.records.has("org-a:pricing.markup_habit")).toBe(false);
    expect(state.facts).toHaveLength(2);
  });
});

describe("ask-first suggestion surfacing (Q4 UI slice)", () => {
  async function seedConfirmed(svc: AthenaActualsLearningService, count: number) {
    const ids = Array.from({ length: count }, (_, i) => seedJob("org-a", String(i + 1)));
    for (const id of ids) await svc.confirmJobActuals(ownerA, id, "complete");
    return ids;
  }

  it("cold start (<3 confirmed jobs) is total silence", async () => {
    const { svc } = service();
    await seedConfirmed(svc, 2);
    const dto = await svc.getSuggestions(ownerA, { currentMarkupPct: 0 });
    expect(dto.confirmedJobs).toBe(2);
    expect(dto.markup).toBeNull();
    expect(dto.varianceHeadsUps).toEqual([]);
  });

  it("dark and opted-out are silent even with enough history", async () => {
    const { svc } = service();
    await seedConfirmed(svc, 3);
    const dark = service(fakeMemory(), {}).svc;
    expect((await dark.getSuggestions(ownerA)).markup).toBeNull();
    await svc.setEnabled(ownerA, false);
    const optedOut = await svc.getSuggestions(ownerA);
    expect(optedOut.markup).toBeNull();
    expect(optedOut.varianceHeadsUps).toEqual([]);
  });

  it("at >=3 jobs: labelled markup habit + variance heads-up, never silent-apply", async () => {
    const { svc } = service();
    await seedConfirmed(svc, 3);
    const dto = await svc.getSuggestions(ownerA, { currentMarkupPct: 0 });
    expect(dto.label).toBe("Your history — confirm before quoting");
    expect(dto.markup).toMatchObject({
      suggestedPct: 18,
      sampleJobs: 3,
      label: "Your history — confirm before quoting",
      requiresAccept: true,
      silentApply: false,
    });
    const material = dto.varianceHeadsUps.find((h) => h.costType === "material");
    expect(material).toMatchObject({
      kind: "variance",
      medianVariancePct: 15,
      sampleJobs: 3,
      label: "Your history — confirm before quoting",
      requiresAccept: true,
      silentApply: false,
    });
    // Current markup already at the habit: no nagging re-offer.
    expect((await svc.getSuggestions(ownerA, { currentMarkupPct: 18 })).markup).toBeNull();
  });

  it("another org's history never surfaces; technician has no surface", async () => {
    const { svc } = service();
    await seedConfirmed(svc, 3);
    const other = await svc.getSuggestions(ownerB, { currentMarkupPct: 0 });
    expect(other.confirmedJobs).toBe(0);
    expect(other.markup).toBeNull();
    await expect(svc.getSuggestions(techA)).rejects.toMatchObject({ statusCode: 403 });
  });

  it("status carries confirmed/excluded job ids for the closeout prompt", async () => {
    const { svc } = service();
    const ids = await seedConfirmed(svc, 1);
    await svc.confirmJobActuals(ownerA, "job-org-a-excluded", "exclude");
    const status = await svc.getStatus(ownerA);
    expect(status.confirmedJobIds).toEqual(ids);
    expect(status.excludedJobIds).toEqual(["job-org-a-excluded"]);
  });
});
