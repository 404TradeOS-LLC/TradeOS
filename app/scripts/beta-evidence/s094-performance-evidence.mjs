import { betaBrowserLaunchOptions, safeEvidenceError } from "./lib/browser-runtime.mjs";
// S094 — certify critical workflow performance budgets over representative
// synthetic fixtures: the exact budget registry (p50/p95 budgets, sample
// floors, regression owners, failure thresholds) on the API /ready
// `slo.performanceBudgets` summary at the exact deployed SHA, authenticated
// journey sampling (20 reads per named journey through the shipped web
// proxy), Costbook search cold first-hit / warm / concurrent sampling,
// rendered Today loading at 1440/390, nearest-rank p50/p95 verdicts with
// raw sample counts and samples retained, forced-breach and below-floor
// fixtures failing closed, and leakage-negative shape of the report.
// A budget below its sample floor is `no_data`, never a pass; any breach
// fails this scenario and names the budget, measured percentile, sample
// count, and regression owner. Instance cold start is not seedable from
// the runner and is recorded gap-exact (lib/s094-performance.mjs
// INSTANCE_COLD_GAP). Staging only, synthetic TEST Org owner only; no new
// secret is invented, no record is created, no storage state is
// persisted, and probe response bodies / query strings are never
// recorded — only budget ids, statuses, and durations.

import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { assertApprovedRcUrl, deriveEnvironmentFromUrl } from "./lib/rc-target.mjs";
import { STAGING_API_ORIGIN } from "./lib/staging-runtime-correlation.mjs";
import {
  COLD_SEARCH_TERMS,
  CONCURRENT_IN_FLIGHT,
  CONCURRENT_WAVES,
  EXPECTED_PERFORMANCE_BUDGETS,
  INSTANCE_COLD_GAP,
  JOURNEY_SAMPLE_ROUTES,
  WARM_SEARCH_TERM,
  assessReadyPerformanceBudgets,
  assessVerdicts,
  evaluateBudget,
  forcedThresholdFixtures,
} from "./lib/s094-performance.mjs";
import { createApi, masked, signIn, uuidPattern } from "./lib/scenario-session.mjs";

const baseUrlInput = process.env.BETA_RC_BASE_URL_RESOLVED;
const ownerEmail = process.env.BETA_SMOKE_EMAIL;
const ownerPassword = process.env.BETA_SMOKE_PASSWORD;
const expectedOrg = process.env.BETA_SMOKE_ORG_LABEL;
const expectedOrgId = process.env.BETA_SMOKE_ORG_ID;
const runId = process.env.BETA_RUN_ID;
const allowMutations = process.env.BETA_ALLOW_MUTATIONS === "true";
const outDir = process.env.BETA_EVIDENCE_DIR || "../artifacts/beta-evidence";

function fail(message) {
  console.error(`::error::[s094-performance-evidence] ${message}`);
  process.exit(1);
}

for (const [name, value] of Object.entries({
  BETA_RC_BASE_URL_RESOLVED: baseUrlInput,
  BETA_SMOKE_EMAIL: ownerEmail,
  BETA_SMOKE_PASSWORD: ownerPassword,
  BETA_SMOKE_ORG_LABEL: expectedOrg,
  BETA_SMOKE_ORG_ID: expectedOrgId,
  BETA_RUN_ID: runId,
})) {
  if (!value) fail(`${name} is required for S094 performance evidence.`);
}
if (!uuidPattern.test(expectedOrgId)) {
  fail("BETA_SMOKE_ORG_ID must pin the synthetic TEST Org UUID before S094 capture.");
}
if (!allowMutations) fail("BETA_ALLOW_MUTATIONS=true is required for S094 performance evidence.");

let parsedBaseUrl;
try {
  parsedBaseUrl = assertApprovedRcUrl(baseUrlInput);
} catch (error) {
  fail(error.message);
}
if (deriveEnvironmentFromUrl(parsedBaseUrl.origin) !== "staging") {
  fail("S094 performance evidence is staging-only: budgets are read from the canonical staging API origin, which a preview target cannot prove.");
}

await fs.mkdir(outDir, { recursive: true });

const checks = {
  stagingTargetVerified: false,
  ownerIdentityVerified: false,
  readyPerformanceBudgetsExact: false,
  readyPerformanceBudgetsLeakageNegative: false,
  journeyBudgetsPassed: false,
  costbookColdBudgetPassed: false,
  costbookWarmBudgetPassed: false,
  costbookConcurrentBudgetPassed: false,
  renderedLoadingBudgetsPassed: false,
  forcedBreachFailsClosed: false,
  belowFloorIsNoData: false,
  instanceColdGapRecorded: false,
  reportLeakageNegative: false,
};

const report = {
  generatedAt: new Date().toISOString(),
  runId,
  baseUrl: parsedBaseUrl.origin,
  apiOrigin: STAGING_API_ORIGIN,
  expectedOrganization: expectedOrg,
  expectedOrganizationId: expectedOrgId,
  owner: null,
  ready: null,
  verdicts: [],
  thresholdFixtures: null,
  gaps: [INSTANCE_COLD_GAP],
  checks,
  result: "FAIL",
};

function check(name, condition, message) {
  if (!condition) throw new Error(message);
  checks[name] = true;
}

// Budget verdicts record-and-continue: a breach in one budget must not
// abort sampling of the rest, or the retained report carries missing
// verdicts instead of the full 12-budget picture (run 51493838965).
// The final missing-checks gate still fails the run on any breach.
const checkProblems = [];
function recordCheck(name, condition, message) {
  checks[name] = condition === true;
  if (!condition) checkProblems.push(message);
}

const api = createApi(parsedBaseUrl);
const budgetById = new Map(EXPECTED_PERFORMANCE_BUDGETS.map((budget) => [budget.budget, budget]));

async function timedGet(context, route) {
  const started = performance.now();
  const response = await api(context, "GET", route);
  return { status: response.status, durationMs: Number((performance.now() - started).toFixed(1)) };
}

function recordVerdict(budgetId, samplesMs, statuses) {
  const verdict = {
    ...evaluateBudget(budgetById.get(budgetId), samplesMs),
    samplesMs,
    statuses,
  };
  report.verdicts.push(verdict);
  return verdict;
}

function verdictProblem(verdict) {
  return (
    `budget ${verdict.budget}: status ${verdict.status} ` +
    `(p50 ${verdict.p50Ms}ms/${verdict.p50BudgetMs}ms, p95 ${verdict.p95Ms}ms/${verdict.p95BudgetMs}ms, ` +
    `${verdict.samples} samples, floor ${verdict.sampleFloor}, owner ${verdict.regressionOwner})`
  );
}

async function fetchApiJson(route) {
  const response = await fetch(new URL(route, STAGING_API_ORIGIN), {
    headers: { accept: "application/json" },
    redirect: "manual",
    signal: AbortSignal.timeout(60_000),
  });
  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  return { status: response.status, body };
}

let browser;
try {
  browser = await chromium.launch(betaBrowserLaunchOptions());
} catch (error) {
  fail(`Could not launch Chromium: ${error instanceof Error ? error.message.split("\n")[0] : error}`);
}

let failure = null;
const contexts = [];
try {
  check(
    "stagingTargetVerified",
    deriveEnvironmentFromUrl(parsedBaseUrl.origin) === "staging",
    "resolved RC target is not the canonical staging web alias",
  );

  const ownerContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  contexts.push(ownerContext);
  const ownerPage = await ownerContext.newPage();
  await signIn(ownerPage, parsedBaseUrl, ownerEmail, ownerPassword, "smoke owner");

  const ownerSettings = await api(ownerContext, "GET", "/api/proxy/settings");
  check(
    "ownerIdentityVerified",
    ownerSettings.status === 200 &&
      ownerSettings.body?.currentRole === "owner" &&
      ownerSettings.body?.orgId === expectedOrgId,
    `smoke owner settings assertion failed: HTTP ${ownerSettings.status}, role=${ownerSettings.body?.currentRole ?? "missing"}`,
  );
  report.owner = { identity: masked(ownerEmail), role: ownerSettings.body.currentRole };

  // Budget registry at the exact deployed SHA, before sampling, so a
  // drifted registry fails before any verdict is claimed against it.
  const ready = await fetchApiJson("/ready");
  if (ready.status !== 200 || ready.body?.status !== "ready") {
    throw new Error(`staging API /ready assertion failed: HTTP ${ready.status}, status=${ready.body?.status ?? "missing"}`);
  }
  report.ready = { status: ready.body.status, performanceBudgets: ready.body.slo?.performanceBudgets ?? null };
  const assessment = assessReadyPerformanceBudgets(ready.body, {
    forbiddenStrings: [expectedOrgId, expectedOrg, ownerEmail],
  });
  check(
    "readyPerformanceBudgetsExact",
    assessment.registryProblems.length === 0,
    `ready performanceBudgets registry problems: ${assessment.registryProblems.join("; ")}`,
  );
  check(
    "readyPerformanceBudgetsLeakageNegative",
    assessment.leakageProblems.length === 0,
    `ready performanceBudgets leakage problems: ${assessment.leakageProblems.join("; ")}`,
  );

  // Authenticated journey sampling: sampleFloor reads per journey budget.
  const journeyVerdicts = [];
  for (const { budget, route } of JOURNEY_SAMPLE_ROUTES) {
    const floor = budgetById.get(budget).sampleFloor;
    const samples = [];
    const statuses = [];
    for (let index = 0; index < floor; index += 1) {
      const sample = await timedGet(ownerContext, route);
      samples.push(sample.durationMs);
      statuses.push(sample.status);
    }
    journeyVerdicts.push(recordVerdict(budget, samples, statuses));
  }
  recordCheck(
    "journeyBudgetsPassed",
    journeyVerdicts.every((verdict) => verdict.status === "pass" && verdict.statuses.every((s) => s === 200)),
    `journey budget failures: ${journeyVerdicts.filter((v) => v.status !== "pass" || v.statuses.some((s) => s !== 200)).map(verdictProblem).join("; ")}`,
  );

  // Costbook search: cold first-hit per distinct term, then warm repeats,
  // then concurrent waves. Cold and warm samples are never mixed.
  const searchRoute = (term) => `/api/proxy/costbook/cost-items/search?q=${encodeURIComponent(term)}`;
  const coldSamples = [];
  const coldStatuses = [];
  for (const term of COLD_SEARCH_TERMS) {
    const sample = await timedGet(ownerContext, searchRoute(term));
    coldSamples.push(sample.durationMs);
    coldStatuses.push(sample.status);
  }
  const coldVerdict = recordVerdict("costbook-search-cold", coldSamples, coldStatuses);
  recordCheck(
    "costbookColdBudgetPassed",
    coldVerdict.status === "pass" && coldStatuses.every((s) => s === 200),
    verdictProblem(coldVerdict),
  );

  const warmFloor = budgetById.get("costbook-search-warm").sampleFloor;
  const warmSamples = [];
  const warmStatuses = [];
  for (let index = 0; index < warmFloor; index += 1) {
    const sample = await timedGet(ownerContext, searchRoute(WARM_SEARCH_TERM));
    warmSamples.push(sample.durationMs);
    warmStatuses.push(sample.status);
  }
  const warmVerdict = recordVerdict("costbook-search-warm", warmSamples, warmStatuses);
  recordCheck(
    "costbookWarmBudgetPassed",
    warmVerdict.status === "pass" && warmStatuses.every((s) => s === 200),
    verdictProblem(warmVerdict),
  );

  const concurrentSamples = [];
  const concurrentStatuses = [];
  for (let wave = 0; wave < CONCURRENT_WAVES; wave += 1) {
    const waveSamples = await Promise.all(
      Array.from({ length: CONCURRENT_IN_FLIGHT }, () => timedGet(ownerContext, searchRoute(WARM_SEARCH_TERM))),
    );
    for (const sample of waveSamples) {
      concurrentSamples.push(sample.durationMs);
      concurrentStatuses.push(sample.status);
    }
  }
  const concurrentVerdict = recordVerdict("costbook-search-concurrent", concurrentSamples, concurrentStatuses);
  recordCheck(
    "costbookConcurrentBudgetPassed",
    concurrentVerdict.status === "pass" && concurrentStatuses.every((s) => s === 200),
    verdictProblem(concurrentVerdict),
  );

  // Rendered Today loading at the certified desktop/phone viewports:
  // navigation start to rendered dashboard, sampleFloor loads each.
  const renderedVerdicts = [];
  for (const [budgetId, viewport] of [
    ["rendered-today-1440", { width: 1440, height: 1000 }],
    ["rendered-today-390", { width: 390, height: 844 }],
  ]) {
    await ownerPage.setViewportSize(viewport);
    const floor = budgetById.get(budgetId).sampleFloor;
    const samples = [];
    const statuses = [];
    for (let index = 0; index < floor; index += 1) {
      const started = performance.now();
      const response = await ownerPage.goto(new URL("/dashboard", parsedBaseUrl).toString(), {
        waitUntil: "load",
        timeout: 60_000,
      });
      await ownerPage.waitForURL(/\/(dashboard)(?:\?|$)/, { timeout: 60_000 });
      samples.push(Number((performance.now() - started).toFixed(1)));
      statuses.push(response?.status() ?? 0);
    }
    renderedVerdicts.push(recordVerdict(budgetId, samples, statuses));
  }
  recordCheck(
    "renderedLoadingBudgetsPassed",
    renderedVerdicts.every((verdict) => verdict.status === "pass" && verdict.statuses.every((s) => s === 200)),
    `rendered loading failures: ${renderedVerdicts.filter((v) => v.status !== "pass" || v.statuses.some((s) => s !== 200)).map(verdictProblem).join("; ")}`,
  );

  // Threshold semantics fail closed: a forced breach is a breach, and a
  // below-floor sample set is no_data even when every sample is fast.
  report.thresholdFixtures = forcedThresholdFixtures();
  recordCheck(
    "forcedBreachFailsClosed",
    report.thresholdFixtures.forcedBreach.status === "breach",
    `forced-breach fixture status is ${report.thresholdFixtures.forcedBreach.status}, expected breach`,
  );
  recordCheck(
    "belowFloorIsNoData",
    report.thresholdFixtures.belowFloor.status === "no_data",
    `below-floor fixture status is ${report.thresholdFixtures.belowFloor.status}, expected no_data`,
  );
  recordCheck(
    "instanceColdGapRecorded",
    report.gaps.length === 1 && report.gaps[0].code === INSTANCE_COLD_GAP.code,
    "instance-cold gap record was not retained exact",
  );

  const verdictProblems = assessVerdicts(report.verdicts);
  if (verdictProblems.length > 0) {
    throw new Error(`S094 verdict assessment failed: ${verdictProblems.join("; ")}`);
  }

  // Leakage-negative on the retained report itself: no search terms, no
  // query strings, no owner email beyond the masked identity.
  const serialized = JSON.stringify(report);
  recordCheck(
    "reportLeakageNegative",
    !serialized.includes(ownerEmail) &&
      !serialized.includes("cost-items/search") &&
      COLD_SEARCH_TERMS.every((term) => !serialized.includes(`q=${term}`)),
    "retained report contains a query string, search route, or unmasked owner identity",
  );

  const missing = Object.entries(checks).filter(([, passed]) => passed !== true).map(([name]) => name);
  if (missing.length > 0) {
    throw new Error(`S094 checks did not all pass: ${missing.join(", ")} — ${checkProblems.join("; ")}`);
  }
  report.result = "PASS";
} catch (error) {
  failure = new Error(safeEvidenceError(error));
  report.error = safeEvidenceError(error);
} finally {
  for (const context of contexts) await context.close().catch(() => {});
  await browser.close().catch(() => {});
  await fs.writeFile(path.join(outDir, "s094-performance-report.json"), `${JSON.stringify(report, null, 2)}\n`);
}

if (failure) {
  console.error(`::error::[s094-performance-evidence] ${failure.message}`);
  process.exit(1);
}
console.log("S094 performance evidence PASS — budget registry exact at deployed SHA, journey/Costbook cold/warm/concurrent/rendered budgets passed at sample floors, forced breach fails closed, instance-cold gap recorded");
