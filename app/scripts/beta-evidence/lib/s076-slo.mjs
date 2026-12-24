// S076 — pure contract for the SLO / error-budget Beta Evidence scenario.
//
// The deployed registry summary on GET /ready (`slo.journeys` +
// `slo.dependencies`, app/backend/slo.ts `sloRegistrySummary` /
// `buildDependencySignals`) is the only SLO surface a staging evidence
// runner can observe over HTTP. Journey signal emission
// (`slo.journey_completed` structured log lines) and threshold evaluation
// (`evaluateJourney`) are server-side only: no HTTP endpoint, response
// header, or runner-accessible log stream exposes them, and this scenario
// must not invent one. The scenario therefore asserts exactly what is
// observable — the registry/threshold/owner table at the exact deployed
// SHA, dependency signals, leakage-negative shape, authenticated journey
// probes accepted, and unauthenticated journey probes refused 401 (the
// emission guard's input) — and records the emission/evaluation gap
// verbatim in the retained report instead of asserting around it.
// Emission shape and evaluation semantics at the same SHA are proven by
// app/tests/slo.test.ts; the DONE decision weighs both together.

export const SLO_OWNER = "Billy Showalter (founder)";

export const SLO_THRESHOLD_ACTION =
  "Owner reviews the breaching journey in the hourly PR-queue/incident process, " +
  "files or prioritizes a repair PR, and records the verdict; no page or notification is sent.";

// Exact registry summary expected on /ready, mirroring SLO_JOURNEYS in
// app/backend/slo.ts. Order matters: the summary preserves registry order.
export const EXPECTED_SLO_JOURNEYS = [
  { journey: "today-and-projects", name: "Today board and project workspace", owner: SLO_OWNER, availabilityTarget: 0.995, errorBudgetRate: 0.005, windowDays: 30, latencyP95BudgetMs: 2000, dependencies: ["database", "schema"] },
  { journey: "customers", name: "Customer records", owner: SLO_OWNER, availabilityTarget: 0.995, errorBudgetRate: 0.005, windowDays: 30, latencyP95BudgetMs: 1500, dependencies: ["database", "schema"] },
  { journey: "estimates", name: "Estimate building and pricing", owner: SLO_OWNER, availabilityTarget: 0.99, errorBudgetRate: 0.01, windowDays: 30, latencyP95BudgetMs: 3000, dependencies: ["database", "schema"] },
  { journey: "proposals-contracts", name: "Proposals and contracts", owner: SLO_OWNER, availabilityTarget: 0.995, errorBudgetRate: 0.005, windowDays: 30, latencyP95BudgetMs: 2500, dependencies: ["database", "schema"] },
  { journey: "invoices-payments", name: "Invoices and payment recording", owner: SLO_OWNER, availabilityTarget: 0.995, errorBudgetRate: 0.005, windowDays: 30, latencyP95BudgetMs: 2000, dependencies: ["database", "schema"] },
  { journey: "jobs-schedule", name: "Jobs, scheduling, and field execution", owner: SLO_OWNER, availabilityTarget: 0.99, errorBudgetRate: 0.01, windowDays: 30, latencyP95BudgetMs: 2500, dependencies: ["database", "schema"] },
  { journey: "account-settings", name: "Account, onboarding, and settings", owner: SLO_OWNER, availabilityTarget: 0.99, errorBudgetRate: 0.01, windowDays: 30, latencyP95BudgetMs: 1500, dependencies: ["database", "schema"] },
];

export const EXPECTED_JOURNEY_KEYS = [
  "availabilityTarget",
  "dependencies",
  "errorBudgetRate",
  "journey",
  "latencyP95BudgetMs",
  "name",
  "owner",
  "windowDays",
];

// Allowlisted `slo.journey_completed` signal keys (SloJourneySignal in
// app/backend/slo.ts), recorded in the report as the contract the staging
// probes feed. The signal itself is not HTTP-observable (see gap below).
export const EXPECTED_SIGNAL_KEYS = [
  "durationMs",
  "journey",
  "latencyBreached",
  "latencyP95BudgetMs",
  "method",
  "outcome",
  "statusClass",
  "statusCode",
  "timestamp",
];

// One authenticated read probe per named journey, through the shipped web
// proxy (which forwards to /api/v1/<route> behind requireAuth, so the
// request carries the auth context the emission guard keys on).
export const JOURNEY_PROBES = [
  { journey: "today-and-projects", route: "/api/proxy/projects" },
  { journey: "customers", route: "/api/proxy/customers" },
  { journey: "estimates", route: "/api/proxy/estimates" },
  { journey: "proposals-contracts", route: "/api/proxy/proposals" },
  { journey: "invoices-payments", route: "/api/proxy/invoices" },
  { journey: "jobs-schedule", route: "/api/proxy/jobs" },
  { journey: "account-settings", route: "/api/proxy/settings" },
];

// Unauthenticated probes hit the API origin directly: the emission guard
// lives in the API requestLogger, so a web-proxy 401 that never reaches
// the API would prove nothing about it.
export const UNAUTHENTICATED_PROBES = [
  { journey: "today-and-projects", route: "/api/v1/projects" },
  { journey: "customers", route: "/api/v1/customers" },
];

export const OBSERVABILITY_GAP = {
  signalEmission: "not-http-observable",
  thresholdEvaluation: "not-http-observable",
  detail:
    "slo.journey_completed signals are structured server log lines and evaluateJourney " +
    "runs server-side over those signals; neither is exposed over HTTP or to the evidence " +
    "runner. This scenario asserts the /ready slo registry/dependency surface and the " +
    "authenticated/unauthenticated probe inputs at the exact deployed SHA only. Signal " +
    "shape, emission guarding, and threshold evaluation semantics at the same SHA are " +
    "proven by app/tests/slo.test.ts, not by this retained run.",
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
 * Assess a /ready payload's `slo` subtree against the exact S076 contract.
 * Returns categorized problems so the scenario can gate each claim
 * separately; an empty category means that claim held. `forbiddenStrings`
 * are run-specific values (org id/label, probe marker, owner email) that
 * must never appear in the summary.
 */
export function assessReadySlo(payload, { forbiddenStrings = [] } = {}) {
  const registryProblems = [];
  const dependencyProblems = [];
  const thresholdProblems = [];
  const leakageProblems = [];

  const slo = payload?.slo;
  // S094 added the performanceBudgets registry beside journeys/dependencies;
  // its exact budget table is assessed by lib/s094-performance.mjs, while
  // this assessor requires its presence and leakage-checks the whole slo
  // subtree below.
  if (!sameKeys(slo, ["dependencies", "journeys", "performanceBudgets"])) {
    registryProblems.push("ready slo summary must carry exactly { journeys, dependencies, performanceBudgets }");
    return { registryProblems, dependencyProblems, thresholdProblems, leakageProblems };
  }
  if (!Array.isArray(slo.performanceBudgets) || slo.performanceBudgets.length === 0) {
    registryProblems.push("ready slo performanceBudgets must be a non-empty budget registry array");
  }

  const journeys = slo.journeys;
  if (!Array.isArray(journeys) || journeys.length !== EXPECTED_SLO_JOURNEYS.length) {
    registryProblems.push(
      `ready slo journeys must list exactly ${EXPECTED_SLO_JOURNEYS.length} named journeys`,
    );
  } else {
    journeys.forEach((actual, index) => {
      const expected = EXPECTED_SLO_JOURNEYS[index];
      if (!sameKeys(actual, EXPECTED_JOURNEY_KEYS)) {
        registryProblems.push(`journey ${expected.journey}: keys must be exactly the allowlisted registry keys`);
        return;
      }
      for (const field of ["journey", "name", "owner", "availabilityTarget", "errorBudgetRate", "windowDays", "latencyP95BudgetMs"]) {
        if (actual[field] !== expected[field]) {
          registryProblems.push(`journey ${expected.journey}: ${field} is ${JSON.stringify(actual[field])}, expected ${JSON.stringify(expected[field])}`);
        }
      }
      if (JSON.stringify(actual.dependencies) !== JSON.stringify(expected.dependencies)) {
        registryProblems.push(`journey ${expected.journey}: dependencies must be exactly ["database", "schema"]`);
      }
      // Threshold configuration consistency, derived from the deployed
      // values themselves (not the expected table): the published error
      // budget must be the complement of the availability target over the
      // published rolling window.
      const derivedBudget = Number((1 - actual.availabilityTarget).toFixed(6));
      if (actual.errorBudgetRate !== derivedBudget) {
        thresholdProblems.push(`journey ${expected.journey}: errorBudgetRate ${actual.errorBudgetRate} is not 1 - availabilityTarget (${derivedBudget})`);
      }
      if (actual.windowDays !== 30) {
        thresholdProblems.push(`journey ${expected.journey}: windowDays must be the 30-day rolling window`);
      }
      if (!(actual.latencyP95BudgetMs > 0)) {
        thresholdProblems.push(`journey ${expected.journey}: latencyP95BudgetMs must be a positive budget`);
      }
    });
  }

  const dependencies = slo.dependencies;
  if (!Array.isArray(dependencies) || dependencies.length !== 2) {
    dependencyProblems.push("ready slo dependencies must list exactly database and schema");
  } else {
    const [database, schema] = dependencies;
    if (!sameKeys(database, ["dependency", "latencyMs", "owner", "status", "thresholdAction"])) {
      dependencyProblems.push("database dependency signal keys must be exactly { dependency, status, latencyMs, owner, thresholdAction }");
    } else {
      if (database.dependency !== "database" || database.status !== "ok") {
        dependencyProblems.push(`database dependency signal must report ok, got ${JSON.stringify(database.status)}`);
      }
      if (!Number.isFinite(database.latencyMs) || database.latencyMs < 0) {
        dependencyProblems.push("database dependency signal latencyMs must be a finite non-negative probe latency");
      }
      if (database.owner !== SLO_OWNER || database.thresholdAction !== SLO_THRESHOLD_ACTION) {
        dependencyProblems.push("database dependency signal must carry the named owner and threshold action");
      }
    }
    if (!sameKeys(schema, ["dependency", "owner", "status", "thresholdAction"])) {
      dependencyProblems.push("schema dependency signal keys must be exactly { dependency, status, owner, thresholdAction }");
    } else {
      if (schema.dependency !== "schema" || schema.status !== "ok") {
        dependencyProblems.push(`schema dependency signal must report ok, got ${JSON.stringify(schema.status)}`);
      }
      if (schema.owner !== SLO_OWNER || schema.thresholdAction !== SLO_THRESHOLD_ACTION) {
        dependencyProblems.push("schema dependency signal must carry the named owner and threshold action");
      }
    }
  }

  // Leakage-negative: the serialized summary is registry constants and
  // check status/latency only — no ids, emails, URLs, query strings,
  // project ref, or run-specific values may appear anywhere in it.
  const serialized = JSON.stringify(slo);
  if (UUID_PATTERN.test(serialized)) leakageProblems.push("ready slo summary contains a UUID-shaped value");
  if (EMAIL_PATTERN.test(serialized)) leakageProblems.push("ready slo summary contains an email-shaped value");
  if (/https?:\/\//i.test(serialized)) leakageProblems.push("ready slo summary contains a URL");
  if (serialized.includes("?")) leakageProblems.push("ready slo summary contains a query-string marker");
  if (/projectRef|token|secret|password|authorization|cookie/i.test(serialized)) {
    leakageProblems.push("ready slo summary contains a credential/project-ref-shaped key or value");
  }
  for (const forbidden of forbiddenStrings) {
    if (forbidden && serialized.includes(forbidden)) {
      leakageProblems.push("ready slo summary contains a run-specific forbidden value");
    }
  }

  return { registryProblems, dependencyProblems, thresholdProblems, leakageProblems };
}
