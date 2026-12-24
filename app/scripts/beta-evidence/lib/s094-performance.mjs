// S094 — pure contract for the critical workflow performance budgets
// Beta Evidence scenario.
//
// Budgets live in app/backend/slo.ts (`PERFORMANCE_BUDGETS`) and are
// published on GET /ready as `slo.performanceBudgets`; this module is the
// exact expected table plus the nearest-rank percentile / verdict math
// mirrored from `evaluatePerformanceBudget`, so the scenario, the
// artifact validator, and unit tests judge samples identically. Journey
// p95 budgets are the S076 values (never loosened here); p50 starts at
// half the p95. Below a budget's sample floor the verdict is `no_data`,
// never a pass. A breach fails the scenario and names the budget, the
// measured percentile, the raw sample count, and the regression owner.
//
// Cold Costbook search is measured as first-hit per distinct query term
// (catalog/cache cold for that term). True serverless instance cold start
// cannot be seeded from an evidence runner — forcing a cold instance
// would need deployment/platform control outside this scenario — so that
// leg is recorded gap-exact (INSTANCE_COLD_GAP) instead of asserted
// around, per the S068/S069/S077/S081 precedent.

export const BUDGET_OWNER = "Billy Showalter (founder)";

export const BUDGET_THRESHOLD_ACTION =
  "Owner reviews the breaching journey in the hourly PR-queue/incident process, " +
  "files or prioritizes a repair PR, and records the verdict; no page or notification is sent.";

function failureThreshold(p50BudgetMs, p95BudgetMs, sampleFloor) {
  return (
    `Fail when nearest-rank p50 > ${p50BudgetMs} ms or p95 > ${p95BudgetMs} ms ` +
    `over at least ${sampleFloor} samples; below ${sampleFloor} samples the verdict ` +
    `is no_data, never a pass.`
  );
}

function expectedBudget(budget, kind, journeyId, name, p50BudgetMs, p95BudgetMs, sampleFloor) {
  return {
    budget,
    kind,
    journeyId,
    name,
    p50BudgetMs,
    p95BudgetMs,
    sampleFloor,
    regressionOwner: BUDGET_OWNER,
    failureThreshold: failureThreshold(p50BudgetMs, p95BudgetMs, sampleFloor),
    thresholdAction: BUDGET_THRESHOLD_ACTION,
  };
}

// Exact budget registry expected on /ready, mirroring PERFORMANCE_BUDGETS
// in app/backend/slo.ts. Order matters: the summary preserves registry
// order (journeys in S076 order, then Costbook, then rendered).
export const EXPECTED_PERFORMANCE_BUDGETS = [
  expectedBudget("journey-today-and-projects", "journey", "today-and-projects", "Today board and project workspace (authenticated read)", 1000, 2000, 20),
  expectedBudget("journey-customers", "journey", "customers", "Customer records (authenticated read)", 750, 1500, 20),
  expectedBudget("journey-estimates", "journey", "estimates", "Estimate building and pricing (authenticated read)", 1500, 3000, 20),
  expectedBudget("journey-proposals-contracts", "journey", "proposals-contracts", "Proposals and contracts (authenticated read)", 1250, 2500, 20),
  expectedBudget("journey-invoices-payments", "journey", "invoices-payments", "Invoices and payment recording (authenticated read)", 1000, 2000, 20),
  expectedBudget("journey-jobs-schedule", "journey", "jobs-schedule", "Jobs, scheduling, and field execution (authenticated read)", 1250, 2500, 20),
  expectedBudget("journey-account-settings", "journey", "account-settings", "Account, onboarding, and settings (authenticated read)", 750, 1500, 20),
  expectedBudget("costbook-search-cold", "costbook-search-cold", "estimates", "Costbook search, cold first-hit per distinct term", 2000, 4000, 10),
  expectedBudget("costbook-search-warm", "costbook-search-warm", "estimates", "Costbook search, warm repeat query", 1500, 3000, 20),
  expectedBudget("costbook-search-concurrent", "costbook-search-concurrent", "estimates", "Costbook search, concurrent (10 in flight)", 1500, 3000, 30),
  expectedBudget("rendered-today-1440", "rendered-loading", "today-and-projects", "Rendered Today loading at 1440px viewport", 2500, 5000, 5),
  expectedBudget("rendered-today-390", "rendered-loading", "today-and-projects", "Rendered Today loading at 390px viewport", 2500, 5000, 5),
];

export const EXPECTED_BUDGET_KEYS = [
  "budget",
  "failureThreshold",
  "journeyId",
  "kind",
  "name",
  "p50BudgetMs",
  "p95BudgetMs",
  "regressionOwner",
  "sampleFloor",
  "thresholdAction",
];

// Authenticated read route sampled per journey budget, through the shipped
// web proxy (same routes the S076 probes certify). Bodies are discarded
// unrecorded by the scenario; only status and duration are retained.
export const JOURNEY_SAMPLE_ROUTES = [
  { budget: "journey-today-and-projects", route: "/api/proxy/projects" },
  { budget: "journey-customers", route: "/api/proxy/customers" },
  { budget: "journey-estimates", route: "/api/proxy/estimates" },
  { budget: "journey-proposals-contracts", route: "/api/proxy/proposals" },
  { budget: "journey-invoices-payments", route: "/api/proxy/invoices" },
  { budget: "journey-jobs-schedule", route: "/api/proxy/jobs" },
  { budget: "journey-account-settings", route: "/api/proxy/settings" },
];

// Distinct first-hit terms for cold search sampling (generic trade terms,
// no customer data). Each term is queried exactly once in the cold leg so
// every sample is a first hit for that term; warm/concurrent legs repeat
// one term. Query strings themselves are never recorded in the report.
export const COLD_SEARCH_TERMS = [
  "shingle",
  "drywall",
  "concrete",
  "lumber",
  "insulation",
  "siding",
  "faucet",
  "breaker",
  "paint",
  "tile",
];
export const WARM_SEARCH_TERM = "shingle";
export const CONCURRENT_IN_FLIGHT = 10;
export const CONCURRENT_WAVES = 3;

export const INSTANCE_COLD_GAP = {
  code: "costbook-instance-cold-not-seedable",
  leg: "costbook-search-cold",
  detail:
    "Cold search is measured as first-hit per distinct query term. True serverless " +
    "instance cold start cannot be seeded from the evidence runner (it would require " +
    "deployment/platform control outside this scenario), so instance-cold latency is " +
    "not exercised and not asserted; the cold budget verdict covers first-hit term " +
    "latency only.",
};

const UUID_PATTERN = /[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}/i;
const EMAIL_PATTERN = /[^\s"@]+@[^\s"@]+\.[^\s"@]+/;

function sortedKeys(value) {
  return value && typeof value === "object" && !Array.isArray(value)
    ? Object.keys(value).sort()
    : null;
}

function sameKeys(value, expected) {
  const actual = sortedKeys(value);
  return (
    actual !== null &&
    actual.length === expected.length &&
    actual.every((key, index) => key === expected[index])
  );
}

/**
 * Nearest-rank percentile, mirroring nearestRankPercentile in
 * app/backend/slo.ts. Null for an empty sample set.
 */
export function nearestRankPercentile(samplesMs, percentile) {
  if (!Array.isArray(samplesMs) || samplesMs.length === 0) return null;
  const sorted = [...samplesMs].sort((a, b) => a - b);
  const rank = Math.min(sorted.length, Math.max(1, Math.ceil((percentile / 100) * sorted.length)));
  return sorted[rank - 1] ?? null;
}

/**
 * Evaluate samples against one expected budget, mirroring
 * evaluatePerformanceBudget: below the sample floor is `no_data` (never a
 * pass); p50 or p95 over budget is `breach`; otherwise `pass`. Raw sample
 * count is retained on the verdict.
 */
export function evaluateBudget(budgetDef, samplesMs) {
  const p50Ms = nearestRankPercentile(samplesMs, 50);
  const p95Ms = nearestRankPercentile(samplesMs, 95);
  const status =
    samplesMs.length < budgetDef.sampleFloor
      ? "no_data"
      : (p50Ms !== null && p50Ms > budgetDef.p50BudgetMs) ||
          (p95Ms !== null && p95Ms > budgetDef.p95BudgetMs)
        ? "breach"
        : "pass";
  return {
    budget: budgetDef.budget,
    kind: budgetDef.kind,
    journeyId: budgetDef.journeyId,
    regressionOwner: budgetDef.regressionOwner,
    samples: samplesMs.length,
    sampleFloor: budgetDef.sampleFloor,
    p50Ms: p50Ms === null ? null : Number(p50Ms.toFixed(1)),
    p95Ms: p95Ms === null ? null : Number(p95Ms.toFixed(1)),
    p50BudgetMs: budgetDef.p50BudgetMs,
    p95BudgetMs: budgetDef.p95BudgetMs,
    failureThreshold: budgetDef.failureThreshold,
    thresholdAction: budgetDef.thresholdAction,
    status,
  };
}

/**
 * Forced-breach and below-floor fixtures: threshold semantics must fail
 * closed. Returns the fixture verdicts so the scenario can retain them.
 */
export function forcedThresholdFixtures() {
  const journey = EXPECTED_PERFORMANCE_BUDGETS[0];
  const breachSamples = Array.from({ length: journey.sampleFloor }, () => journey.p95BudgetMs + 1);
  const belowFloorSamples = Array.from({ length: journey.sampleFloor - 1 }, () => 1);
  return {
    forcedBreach: evaluateBudget(journey, breachSamples),
    belowFloor: evaluateBudget(journey, belowFloorSamples),
  };
}

/**
 * Assess a /ready payload's `slo.performanceBudgets` against the exact
 * expected registry. `forbiddenStrings` are run-specific values that must
 * never appear in the published registry.
 */
export function assessReadyPerformanceBudgets(payload, { forbiddenStrings = [] } = {}) {
  const registryProblems = [];
  const leakageProblems = [];
  const budgets = payload?.slo?.performanceBudgets;
  if (!Array.isArray(budgets) || budgets.length !== EXPECTED_PERFORMANCE_BUDGETS.length) {
    registryProblems.push(
      `ready slo performanceBudgets must list exactly ${EXPECTED_PERFORMANCE_BUDGETS.length} budgets`,
    );
    return { registryProblems, leakageProblems };
  }
  budgets.forEach((actual, index) => {
    const expected = EXPECTED_PERFORMANCE_BUDGETS[index];
    if (!sameKeys(actual, EXPECTED_BUDGET_KEYS)) {
      registryProblems.push(`budget ${expected.budget}: keys must be exactly the allowlisted registry keys`);
      return;
    }
    for (const field of EXPECTED_BUDGET_KEYS) {
      if (actual[field] !== expected[field]) {
        registryProblems.push(
          `budget ${expected.budget}: ${field} is ${JSON.stringify(actual[field])}, expected ${JSON.stringify(expected[field])}`,
        );
      }
    }
  });
  const serialized = JSON.stringify(budgets);
  if (UUID_PATTERN.test(serialized)) leakageProblems.push("ready performanceBudgets contains a UUID-shaped value");
  if (EMAIL_PATTERN.test(serialized)) leakageProblems.push("ready performanceBudgets contains an email-shaped value");
  if (/https?:\/\//i.test(serialized)) leakageProblems.push("ready performanceBudgets contains a URL");
  if (serialized.includes("?")) leakageProblems.push("ready performanceBudgets contains a query-string marker");
  if (/projectRef|token|secret|password|authorization|cookie/i.test(serialized)) {
    leakageProblems.push("ready performanceBudgets contains a credential/project-ref-shaped key or value");
  }
  for (const forbidden of forbiddenStrings) {
    if (forbidden && serialized.includes(forbidden)) {
      leakageProblems.push("ready performanceBudgets contains a run-specific forbidden value");
    }
  }
  return { registryProblems, leakageProblems };
}

/**
 * Assess retained per-budget verdicts: every expected budget present
 * exactly once, sample floor met, status pass, owner named. Returns
 * problem strings; empty means every budget passed at/above its floor.
 */
export function assessVerdicts(verdicts) {
  const problems = [];
  if (!Array.isArray(verdicts)) return ["verdicts must be an array"];
  const byBudget = new Map(verdicts.map((verdict) => [verdict?.budget, verdict]));
  for (const expected of EXPECTED_PERFORMANCE_BUDGETS) {
    const verdict = byBudget.get(expected.budget);
    if (!verdict) {
      problems.push(`budget ${expected.budget}: verdict missing`);
      continue;
    }
    if (verdict.samples < expected.sampleFloor) {
      problems.push(
        `budget ${expected.budget}: ${verdict.samples} samples below floor ${expected.sampleFloor} (no_data, never a pass)`,
      );
    }
    if (verdict.status !== "pass") {
      problems.push(
        `budget ${expected.budget}: status ${verdict.status} (p50 ${verdict.p50Ms}ms/${expected.p50BudgetMs}ms, ` +
          `p95 ${verdict.p95Ms}ms/${expected.p95BudgetMs}ms, ${verdict.samples} samples, owner ${verdict.regressionOwner})`,
      );
    }
    if (verdict.regressionOwner !== BUDGET_OWNER) {
      problems.push(`budget ${expected.budget}: regression owner is not named exact`);
    }
    // Recompute percentiles from retained raw samples when present so a
    // report cannot claim a percentile its samples do not support.
    if (Array.isArray(verdict.samplesMs)) {
      const recomputed = evaluateBudget(expected, verdict.samplesMs);
      if (
        recomputed.samples !== verdict.samples ||
        recomputed.p50Ms !== verdict.p50Ms ||
        recomputed.p95Ms !== verdict.p95Ms ||
        recomputed.status !== verdict.status
      ) {
        problems.push(`budget ${expected.budget}: retained samples do not reproduce the verdict`);
      }
    }
  }
  if (verdicts.length !== EXPECTED_PERFORMANCE_BUDGETS.length) {
    problems.push(`verdicts must cover exactly ${EXPECTED_PERFORMANCE_BUDGETS.length} budgets`);
  }
  return problems;
}
