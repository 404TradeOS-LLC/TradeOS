// Athena web-research Slice S-A policy tests (approved design Dec 23, 2026).
// S-A is inert policy: no grounding call, no tool, no store. These fixtures
// pin the gates S-B must pass — trigger discipline (D1), server source-tier
// filter (D2), 30-day expiry (D3), 25%/$1 + 20/day fail-closed budget (D4),
// and both default-OFF switches. Eval floor for launch is 1.0 (S-D); every
// refusal leg below must stay refused.
import { getAthenaFlags, isAthenaWebResearchEnabled } from "../modules/athena-kernel/flags";
import {
  WEB_RESEARCH_MAX_PER_ORG_PER_DAY,
  WEB_RESEARCH_UNVERIFIED_LABEL,
  classifyWebResearchSource,
  evaluateWebResearchBudget,
  evaluateWebResearchGate,
  filterWebResearchCitations,
  isWebResearchExcerptBounded,
  isWebResearchFindingFresh,
} from "../modules/athena-kernel/webResearchPolicy";

const baseBudget = {
  dailyCapUsd: 1,
  orgSpentTodayUsd: 0,
  researchSpentTodayUsd: 0,
  researchCountToday: 0,
};

describe("web-research kill switch (S-A)", () => {
  it("defaults OFF and only literal true enables it", () => {
    expect(getAthenaFlags({} as NodeJS.ProcessEnv).webResearchEnabled).toBe(false);
    expect(isAthenaWebResearchEnabled({} as NodeJS.ProcessEnv)).toBe(false);
    expect(isAthenaWebResearchEnabled({ ATHENA_WEB_RESEARCH_ENABLED: "1" } as NodeJS.ProcessEnv)).toBe(false);
    expect(isAthenaWebResearchEnabled({ ATHENA_WEB_RESEARCH_ENABLED: "yes" } as NodeJS.ProcessEnv)).toBe(false);
    expect(isAthenaWebResearchEnabled({ ATHENA_WEB_RESEARCH_ENABLED: "true" } as NodeJS.ProcessEnv)).toBe(true);
  });

  it("enabling web research enables nothing else", () => {
    const flags = getAthenaFlags({ ATHENA_WEB_RESEARCH_ENABLED: "true" } as NodeJS.ProcessEnv);
    expect(flags.kernelEnabled).toBe(false);
    expect(flags.actionEngineEnabled).toBe(false);
    expect(flags.routerPlannerEnabled).toBe(false);
  });
});

describe("source-tier classification (D2 server post-filter)", () => {
  it.each([
    "https://www.lpcorp.com/resources/product-literature/smartside/installation-instructions/lp-smartside-lap-siding",
    "https://www.jameshardie.com/installation-instructions-technical-docs/",
    "https://www.owenscorning.com/dms/10025646",
    "https://www.rockwool.com/north-america/products/safensound/",
    "https://brandportal.rockwool.com/original/gallery/39052/files/original/x.pdf",
    "https://www.osha.gov/construction",
    "https://www.in.gov/dhs/fire-and-building-safety/",
  ])("Tier 1 usable: %s", (url) => {
    const result = classifyWebResearchSource(url);
    expect(result.tier).toBe(1);
    expect(result.usable).toBe(true);
  });

  it("Hardie CDN space is Tier 1, the shared CDN as a whole is not", () => {
    expect(
      classifyWebResearchSource(
        "https://assets.ctfassets.net/dzi2asncd44t/7hA8l1cEnpXgBLi5TPrZZx/abc/quick-start-hz5-us-en.pdf",
      ).tier,
    ).toBe(1);
    const otherTenant = classifyWebResearchSource(
      "https://assets.ctfassets.net/someoneelse/abc/doc.pdf",
    );
    expect(otherTenant.usable).toBe(false);
    expect(otherTenant.tier).toBe(3);
  });

  it.each([
    "https://www.apawood.org/publication-search",
    "https://www.nrca.net/technical",
    "https://extension.purdue.edu/article",
  ])("Tier 2 usable: %s", (url) => {
    const result = classifyWebResearchSource(url);
    expect(result.tier).toBe(2);
    expect(result.usable).toBe(true);
  });

  it.each([
    ["https://www.reddit.com/r/Carpentry/comments/x", "blocked"],
    ["https://bit.ly/abc123", "blocked"],
    ["http://www.lpcorp.com/insecure", "blocked"],
    ["https://user:pass@www.lpcorp.com/x", "blocked"],
    ["not a url", "blocked"],
    ["https://example.com/blog/install-guide", 3],
    ["https://lpcorp.com.evil.example/x", 3],
    ["https://notlpcorp.com/x", 3],
  ] as const)("never usable: %s", (url, tier) => {
    const result = classifyWebResearchSource(url);
    expect(result.tier).toBe(tier);
    expect(result.usable).toBe(false);
  });

  it("filter discards a finding whose citations are all unusable", () => {
    const filtered = filterWebResearchCitations([
      { sourceUrl: "https://www.reddit.com/r/x" },
      { sourceUrl: "https://unknown-blog.example/post" },
    ]);
    expect(filtered.hasUsableSource).toBe(false);
    expect(filtered.usable).toHaveLength(0);
    expect(filtered.discarded).toHaveLength(2);
  });

  it("filter keeps Tier 1/2 citations in order and drops the rest", () => {
    const filtered = filterWebResearchCitations([
      { sourceUrl: "https://unknown.example/a" },
      { sourceUrl: "https://www.osha.gov/b" },
      { sourceUrl: "https://www.apawood.org/c" },
    ]);
    expect(filtered.hasUsableSource).toBe(true);
    expect(filtered.usable.map((entry) => entry.classification.tier)).toEqual([1, 2]);
  });
});

describe("budget gate (D4: 25% of $1/org/day, max 20/day/org, fail-closed)", () => {
  it("allows a first query inside both budgets and pre-charges the estimate", () => {
    const decision = evaluateWebResearchBudget(baseBudget);
    expect(decision.allowed).toBe(true);
    if (decision.allowed) {
      expect(decision.subBudgetUsd).toBeCloseTo(0.25);
      expect(decision.remainingResearchUsd).toBeCloseTo(0.25 - 0.014);
    }
  });

  it("refuses when the 25% sub-budget would be crossed, even with daily cap left", () => {
    expect(
      evaluateWebResearchBudget({ ...baseBudget, researchSpentTodayUsd: 0.24 }),
    ).toEqual({ allowed: false, reason: "sub-budget-exhausted" });
  });

  it("refuses at the 20/day/org count cap", () => {
    expect(
      evaluateWebResearchBudget({
        ...baseBudget,
        researchCountToday: WEB_RESEARCH_MAX_PER_ORG_PER_DAY,
      }),
    ).toEqual({ allowed: false, reason: "daily-count-cap-reached" });
    expect(
      evaluateWebResearchBudget({
        ...baseBudget,
        researchCountToday: WEB_RESEARCH_MAX_PER_ORG_PER_DAY - 1,
      }).allowed,
    ).toBe(true);
  });

  it("refuses when the org daily cap is exhausted by non-research spend", () => {
    expect(
      evaluateWebResearchBudget({ ...baseBudget, orgSpentTodayUsd: 0.99 }),
    ).toEqual({ allowed: false, reason: "daily-cap-exhausted" });
  });

  it("cap=0 is a kill switch", () => {
    expect(evaluateWebResearchBudget({ ...baseBudget, dailyCapUsd: 0 })).toEqual({
      allowed: false,
      reason: "daily-cap-disabled",
    });
  });

  it.each([
    { dailyCapUsd: Number.NaN },
    { dailyCapUsd: -1 },
    { orgSpentTodayUsd: Number.POSITIVE_INFINITY },
    { researchSpentTodayUsd: -0.01 },
    { researchCountToday: 1.5 },
    { researchCountToday: -1 },
    { estimatedQueryCostUsd: 0 },
    { estimatedQueryCostUsd: Number.NaN },
  ])("fails closed on invalid input %o", (patch) => {
    expect(evaluateWebResearchBudget({ ...baseBudget, ...patch })).toEqual({
      allowed: false,
      reason: "invalid-input",
    });
  });
});

describe("full gate (D1 trigger discipline + both switches)", () => {
  const open = { ...baseBudget, globalEnabled: true, orgOptedIn: true, corpusMiss: true };

  it("allows only flag on + org opted in + corpus miss + budget available", () => {
    expect(evaluateWebResearchGate(open).allowed).toBe(true);
  });

  it("corpus hit produces zero research calls (automatic-on-miss discipline)", () => {
    expect(evaluateWebResearchGate({ ...open, corpusMiss: false })).toEqual({
      allowed: false,
      reason: "corpus-hit",
    });
  });

  it("global flag off refuses regardless of opt-in and miss", () => {
    expect(evaluateWebResearchGate({ ...open, globalEnabled: false })).toEqual({
      allowed: false,
      reason: "global-flag-off",
    });
  });

  it("org not opted in refuses regardless of flag and miss", () => {
    expect(evaluateWebResearchGate({ ...open, orgOptedIn: false })).toEqual({
      allowed: false,
      reason: "org-not-opted-in",
    });
  });
});

describe("finding freshness and excerpt bound (D3 + rights)", () => {
  const now = new Date("2026-12-24T12:00:00.000Z");

  it("fresh at 30 days, stale after", () => {
    expect(isWebResearchFindingFresh(new Date("2026-11-24T12:00:00.000Z"), now)).toBe(true);
    expect(isWebResearchFindingFresh(new Date("2026-11-24T11:59:59.000Z"), now)).toBe(false);
    expect(isWebResearchFindingFresh(new Date("2026-12-24T12:00:00.000Z"), now)).toBe(true);
  });

  it("future or invalid timestamps are never fresh", () => {
    expect(isWebResearchFindingFresh(new Date("2026-12-25T00:00:00.000Z"), now)).toBe(false);
    expect(isWebResearchFindingFresh(new Date("invalid"), now)).toBe(false);
  });

  it("excerpt must be non-empty and at most 300 chars", () => {
    expect(isWebResearchExcerptBounded("x".repeat(300))).toBe(true);
    expect(isWebResearchExcerptBounded("x".repeat(301))).toBe(false);
    expect(isWebResearchExcerptBounded("")).toBe(false);
  });

  it("D2 label is verbatim", () => {
    expect(WEB_RESEARCH_UNVERIFIED_LABEL).toBe(
      "unverified — reference data, confirm before quoting",
    );
  });
});
