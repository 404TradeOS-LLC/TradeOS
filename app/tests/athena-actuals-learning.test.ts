// Athena actuals learning (Q4) — pure policy/variance tests.
// Ports the approved prototype's 11 cases and adds consent/default
// handling: dark flag, default ON incl. existing orgs, equal-weight
// opt-out record, notice owed, synthetic detection, ask-first gate.
import {
  ACTUALS_NOTICE_COPY,
  ACTUALS_NOTICE_VERSION,
  ACTUALS_SUGGESTION_LABEL,
  actualsNoticeOwed,
  isActualsLearningEnabled,
  isSyntheticActualsSubject,
  mergeActualsConsentState,
  parseActualsConsentState,
  resolveActualsOrgEnabled,
} from "../modules/athena-actuals-learning/policy";
import {
  aggregateSignals,
  computeJobVariance,
  effectiveMarkupPct,
  freshnessWeight,
  markupSuggestion,
  median,
  type ActualsJobFact,
} from "../modules/athena-actuals-learning/variance";

const lines = [
  { costType: "material", lineCost: 1000 },
  { costType: "labor", lineCost: 800 },
  { costType: "disposal", lineCost: 100 },
];
const expenses = [
  { category: "material", amountCents: 115000, paymentResponsibility: "contractor", voidedAt: null },
  { category: "labor", amountCents: 76000, paymentResponsibility: "contractor", voidedAt: null },
  { category: "equipment", amountCents: 5000, paymentResponsibility: "contractor", voidedAt: null },
  { category: "material", amountCents: 99900, paymentResponsibility: "contractor", voidedAt: "2026-12-01" },
  { category: "material", amountCents: 20000, paymentResponsibility: "customer", voidedAt: null },
];

describe("variance math (prototype parity)", () => {
  it("variance by cost type; voided + customer-responsibility excluded", () => {
    const v = computeJobVariance({ estimateLines: lines, expenses });
    expect(v.byType.material.variancePct).toBe(15);
    expect(v.byType.labor.variancePct).toBe(-5);
    expect(v.byType.disposal.variancePct).toBe(-100);
    expect(v.excluded).toEqual({ voided: 1, customerResponsibility: 1 });
    expect(v.estimatedCents).toBe(190000);
    expect(v.actualCents).toBe(196000);
  });

  it("unestimated spend flagged, variancePct null — never Infinity", () => {
    const v = computeJobVariance({ estimateLines: lines, expenses });
    expect(v.byType.equipment.unestimatedSpend).toBe(true);
    expect(v.byType.equipment.variancePct).toBeNull();
  });

  it("change orders adjust baseline so scope growth is not estimating error", () => {
    const v = computeJobVariance({ estimateLines: lines, expenses, changeOrderCents: 10000 });
    expect(v.variancePct).toBe(3.16);
    expect(v.adjustedVariancePct).toBe(-2);
  });

  it("effective markup ex-tax; null on zero cost base", () => {
    expect(effectiveMarkupPct({ subtotalCost: 1000, totalPrice: 1180 })).toBe(18);
    expect(effectiveMarkupPct({ subtotalCost: 1000, totalPrice: 1250, taxAmount: 70 })).toBe(18);
    expect(effectiveMarkupPct({ subtotalCost: 0, totalPrice: 500 })).toBeNull();
  });

  it("D1 freshness: material 90d full, decays to 0 at 180d; labor 365d", () => {
    expect(freshnessWeight("material", 90)).toBe(1);
    expect(freshnessWeight("material", 135)).toBe(0.5);
    expect(freshnessWeight("material", 180)).toBe(0);
    expect(freshnessWeight("labor", 365)).toBe(1);
    expect(freshnessWeight("labor", 730)).toBe(0);
  });

  it("median basics", () => {
    expect(median([])).toBeNull();
    expect(median([3, 1, 2])).toBe(2);
    expect(median([10, 20])).toBe(15);
  });
});

const NOW = new Date("2026-12-21");
let seq = 0;
const job = (over: Partial<ActualsJobFact> = {}): ActualsJobFact => ({
  jobId: `job-${++seq}`,
  isSynthetic: false,
  actualsComplete: true,
  closedAt: "2026-12-01",
  markupPct: 18,
  vendors: ["Jones and Sons"],
  variance: computeJobVariance({ estimateLines: lines, expenses }),
  ...over,
});

describe("signal gating (cold start, synthetic, stale)", () => {
  it("cold start: <3 jobs -> nothing suggestible, suggestion null", () => {
    const s = aggregateSignals([job(), job()], { now: NOW });
    expect(s.markup.suggestible).toBe(false);
    expect(markupSuggestion(s)).toBeNull();
  });

  it("synthetic + incomplete-actuals jobs never teach", () => {
    const s = aggregateSignals(
      [job(), job(), job({ isSynthetic: true, markupPct: 90 }), job({ actualsComplete: false, markupPct: 90 })],
      { now: NOW },
    );
    expect(s.jobCount).toBe(2);
    expect(s.excludedSyntheticOrIncomplete).toBe(2);
    expect(s.markup.medianPct).toBe(18);
  });

  it("3+ real jobs -> median markup suggestion, ask-first, D2-labelled", () => {
    const s = aggregateSignals(
      [job({ markupPct: 15 }), job({ markupPct: 18 }), job({ markupPct: 20 })],
      { now: NOW },
    );
    const sug = markupSuggestion(s, { orgDefaultMarkupPct: 10, currentMarkupPct: 0 });
    expect(sug?.suggestedPct).toBe(18);
    expect(sug?.requiresAccept).toBe(true);
    expect(sug?.silentApply).toBe(false);
    expect(sug?.label).toBe(ACTUALS_SUGGESTION_LABEL);
    expect(sug?.label).toContain("confirm before quoting");
    expect(s.varianceByType.material.medianVariancePct).toBe(15);
    expect(s.varianceByType.material.suggestible).toBe(true);
    expect(s.topVendors).toEqual([{ vendor: "jones and sons", jobs: 3 }]);
  });

  it("no nag when current markup already matches habit", () => {
    const s = aggregateSignals([job(), job(), job()], { now: NOW });
    expect(markupSuggestion(s, { currentMarkupPct: 17.5 })).toBeNull();
  });

  it("stale material variance (>180d) dropped, labor still counts", () => {
    const old = [job({ closedAt: "2026-01-01" }), job({ closedAt: "2026-01-01" }), job({ closedAt: "2026-01-01" })];
    const s = aggregateSignals(old, { now: NOW });
    expect(s.varianceByType.material.sampleJobs).toBe(0);
    expect(s.varianceByType.material.suggestible).toBe(false);
    expect(s.varianceByType.labor.sampleJobs).toBe(3);
  });
});

describe("dark flag + default-on consent policy", () => {
  it("flag is dark unless exactly 'true'", () => {
    expect(isActualsLearningEnabled({} as NodeJS.ProcessEnv)).toBe(false);
    expect(isActualsLearningEnabled({ ATHENA_ACTUALS_LEARNING_ENABLED: "1" } as NodeJS.ProcessEnv)).toBe(false);
    expect(isActualsLearningEnabled({ ATHENA_ACTUALS_LEARNING_ENABLED: "TRUE" } as NodeJS.ProcessEnv)).toBe(false);
    expect(isActualsLearningEnabled({ ATHENA_ACTUALS_LEARNING_ENABLED: "true" } as NodeJS.ProcessEnv)).toBe(true);
  });

  it("org default is ON when no consent state exists (existing beta orgs included)", () => {
    expect(resolveActualsOrgEnabled(parseActualsConsentState({}))).toBe(true);
    expect(resolveActualsOrgEnabled(parseActualsConsentState(null))).toBe(true);
    expect(resolveActualsOrgEnabled(parseActualsConsentState({ athenaActualsLearning: {} }))).toBe(true);
  });

  it("only an explicit opt-out turns learning off", () => {
    const off = parseActualsConsentState({ athenaActualsLearning: { enabled: false } });
    expect(resolveActualsOrgEnabled(off)).toBe(false);
    const on = parseActualsConsentState({ athenaActualsLearning: { enabled: true } });
    expect(resolveActualsOrgEnabled(on)).toBe(true);
    // Malformed values never silently opt an org in or out of record:
    // non-boolean enabled is ignored, default ON applies.
    const malformed = parseActualsConsentState({ athenaActualsLearning: { enabled: "no" } });
    expect(resolveActualsOrgEnabled(malformed)).toBe(true);
  });

  it("notice is owed until the current version is acknowledged", () => {
    expect(actualsNoticeOwed({})).toBe(true);
    expect(
      actualsNoticeOwed({
        acknowledgement: {
          noticeVersion: "older",
          acknowledgedAt: "2026-12-01T00:00:00.000Z",
          acknowledgedBy: "user-1",
          choice: "keep_on",
        },
      }),
    ).toBe(true);
    expect(
      actualsNoticeOwed({
        acknowledgement: {
          noticeVersion: ACTUALS_NOTICE_VERSION,
          acknowledgedAt: "2026-12-24T00:00:00.000Z",
          acknowledgedBy: "user-1",
          choice: "turn_off",
        },
      }),
    ).toBe(false);
  });

  it("consent merge preserves unrelated settings keys", () => {
    const merged = mergeActualsConsentState(
      { markupPercent: "18", athenaActualsLearning: { excludedJobIds: ["job-1"] } },
      { enabled: false },
    );
    expect(merged.markupPercent).toBe("18");
    expect(parseActualsConsentState(merged)).toEqual({
      enabled: false,
      excludedJobIds: ["job-1"],
    });
  });

  it("notice copy carries equal-weight actions and the forget control", () => {
    expect(ACTUALS_NOTICE_COPY.existingOrg.keepOnAction).toBe("Got it — keep learning on");
    expect(ACTUALS_NOTICE_COPY.existingOrg.turnOffAction).toBe("Turn learning off");
    expect(ACTUALS_NOTICE_COPY.settings.forgetAction).toBe("Forget my pricing history");
    expect(ACTUALS_NOTICE_COPY.closeout.completeAction).toBe("Yes, costs are complete");
    expect(ACTUALS_NOTICE_COPY.suggestionLabel).toBe("Your history — confirm before quoting");
  });

  it("synthetic subjects are detected (example.com, 555, Demo prefix)", () => {
    expect(isSyntheticActualsSubject({ customerEmail: "demo@example.com" })).toBe(true);
    expect(isSyntheticActualsSubject({ customerPhone: "812-555-0101" })).toBe(true);
    expect(isSyntheticActualsSubject({ projectName: "Demo — Bathroom" })).toBe(true);
    expect(
      isSyntheticActualsSubject({
        customerName: "Real Customer",
        customerEmail: "real@customer.example.org",
        customerPhone: "812-236-7128",
        projectName: "Bathroom remodel",
      }),
    ).toBe(false);
  });
});
