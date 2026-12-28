import { betaBrowserLaunchOptions, safeEvidenceError } from "./lib/browser-runtime.mjs";
// Perf budgets for pages beyond S094 Today/Costbook — PREP, report-only
// by default, NOT registered in the beta-evidence runner/validator/
// workflow. Samples rendered loading (5 loads × 1440/390) and browser-
// visible /api/proxy request counts for each page in lib/perf-pages.mjs
// on the synthetic TEST Org, staging only. Verdicts use S094 math
// (below floor = no_data, never a pass). PERF_PAGES_GATE=true turns
// breaches on non-reportOnly pages into a failing exit; adoption into
// PERFORMANCE_BUDGETS + the s094 scenario is a separate reviewed PR
// after the first report-only staging run. Fixture ids are discovered
// in-memory from list reads and never recorded; only budget ids, route
// templates, statuses, durations, and request counts are retained.

import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { assertApprovedRcUrl, deriveEnvironmentFromUrl } from "./lib/rc-target.mjs";
import { PAGE_BUDGETS, UNBUDGETED_PAGES, VIEWPORTS, assessPageVerdicts, evaluatePageSamples } from "./lib/perf-pages.mjs";
import { createApi, masked, signIn, uuidPattern } from "./lib/scenario-session.mjs";

const baseUrlInput = process.env.BETA_RC_BASE_URL_RESOLVED;
const ownerEmail = process.env.BETA_SMOKE_EMAIL;
const ownerPassword = process.env.BETA_SMOKE_PASSWORD;
const expectedOrgId = process.env.BETA_SMOKE_ORG_ID;
const runId = process.env.BETA_RUN_ID;
const gate = process.env.PERF_PAGES_GATE === "true";
const outDir = process.env.BETA_EVIDENCE_DIR || "../artifacts/beta-evidence";

function fail(message) {
  console.error(`::error::[perf-pages-evidence] ${message}`);
  process.exit(1);
}
for (const [name, value] of Object.entries({
  BETA_RC_BASE_URL_RESOLVED: baseUrlInput,
  BETA_SMOKE_EMAIL: ownerEmail,
  BETA_SMOKE_PASSWORD: ownerPassword,
  BETA_SMOKE_ORG_ID: expectedOrgId,
  BETA_RUN_ID: runId,
})) {
  if (!value) fail(`${name} is required for perf-pages evidence.`);
}
if (!uuidPattern.test(expectedOrgId)) fail("BETA_SMOKE_ORG_ID must pin the synthetic TEST Org UUID.");
let parsedBaseUrl;
try {
  parsedBaseUrl = assertApprovedRcUrl(baseUrlInput);
} catch (error) {
  fail(error.message);
}
if (deriveEnvironmentFromUrl(parsedBaseUrl.origin) !== "staging") {
  fail("perf-pages evidence is staging-only.");
}
await fs.mkdir(outDir, { recursive: true });

const report = {
  generatedAt: new Date().toISOString(),
  runId,
  baseUrl: parsedBaseUrl.origin,
  mode: gate ? "gate" : "report-only",
  owner: null,
  verdicts: [],
  proxyRequestCounts: [],
  gaps: [],
  unbudgeted: UNBUDGETED_PAGES,
  result: "FAIL",
};
const api = createApi(parsedBaseUrl);

// First id from a list-shaped proxy response, whatever the envelope.
// Returns null (gap-exact skip) rather than inventing a fixture.
function firstId(body, keys = ["id"]) {
  const items = Array.isArray(body) ? body : (body?.items ?? body?.data ?? []);
  if (!Array.isArray(items) || items.length === 0) return null;
  for (const key of keys) if (items[0]?.[key]) return items[0][key];
  return null;
}
function firstPair(body, idKey) {
  const items = Array.isArray(body) ? body : (body?.items ?? body?.data ?? []);
  const item = Array.isArray(items) ? items.find((entry) => entry?.[idKey] && entry?.projectId) : null;
  return item ? { id: item[idKey], projectId: item.projectId } : null;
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
  const ownerContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  contexts.push(ownerContext);
  const ownerPage = await ownerContext.newPage();
  await signIn(ownerPage, parsedBaseUrl, ownerEmail, ownerPassword, "smoke owner");
  const ownerSettings = await api(ownerContext, "GET", "/api/proxy/settings");
  if (ownerSettings.status !== 200 || ownerSettings.body?.currentRole !== "owner" || ownerSettings.body?.orgId !== expectedOrgId) {
    throw new Error(`smoke owner settings assertion failed: HTTP ${ownerSettings.status}`);
  }
  report.owner = { identity: masked(ownerEmail), role: ownerSettings.body.currentRole };

  // Discover synthetic fixtures in-memory (never recorded).
  const [projects, customers, estimates, proposals, invoices, jobs] = await Promise.all([
    api(ownerContext, "GET", "/api/proxy/projects"),
    api(ownerContext, "GET", "/api/proxy/customers"),
    api(ownerContext, "GET", "/api/proxy/estimates"),
    api(ownerContext, "GET", "/api/proxy/proposals"),
    api(ownerContext, "GET", "/api/proxy/invoices"),
    api(ownerContext, "GET", "/api/proxy/jobs"),
  ]);
  const projectId = firstId(projects.body);
  const fixtures = {
    project: projectId ? `/projects/${projectId}` : null,
    customer: firstId(customers.body) ? `/customers/${firstId(customers.body)}` : null,
    estimate: firstPair(estimates.body, "id")
      ? `/projects/${firstPair(estimates.body, "id").projectId}/estimates/${firstPair(estimates.body, "id").id}`
      : null,
    proposal: firstPair(proposals.body, "id")
      ? `/projects/${firstPair(proposals.body, "id").projectId}/proposals/${firstPair(proposals.body, "id").id}`
      : null,
    invoice: firstPair(invoices.body, "id")
      ? `/projects/${firstPair(invoices.body, "id").projectId}/invoices/${firstPair(invoices.body, "id").id}`
      : null,
    job: firstPair(jobs.body, "id")
      ? `/projects/${firstPair(jobs.body, "id").projectId}/jobs/${firstPair(jobs.body, "id").id}`
      : null,
  };

  for (const pageDef of PAGE_BUDGETS) {
    const route = pageDef.fixture ? fixtures[pageDef.fixture] : pageDef.route;
    if (!route) {
      report.gaps.push({
        code: `perf-pages-fixture-missing-${pageDef.id}`,
        leg: pageDef.id,
        detail: `No synthetic ${pageDef.fixture} fixture discoverable on the TEST Org; ${pageDef.route} not sampled and not asserted.`,
      });
      continue;
    }
    for (const viewport of VIEWPORTS) {
      await ownerPage.setViewportSize({ width: viewport.width, height: viewport.height });
      const samples = [];
      const statuses = [];
      const proxyCounts = [];
      for (let index = 0; index < pageDef.budgets[0].sampleFloor; index += 1) {
        let proxyCount = 0;
        const onRequest = (request) => {
          if (new URL(request.url()).pathname.startsWith("/api/proxy/")) proxyCount += 1;
        };
        ownerPage.on("request", onRequest);
        const started = performance.now();
        const response = await ownerPage.goto(new URL(route, parsedBaseUrl).toString(), {
          waitUntil: "load",
          timeout: 60_000,
        });
        ownerPage.off("request", onRequest);
        samples.push(Number((performance.now() - started).toFixed(1)));
        statuses.push(response?.status() ?? 0);
        proxyCounts.push(proxyCount);
      }
      const verdict = evaluatePageSamples(pageDef, viewport.suffix, samples);
      report.verdicts.push({ ...verdict, route: pageDef.route, samplesMs: samples, statuses });
      report.proxyRequestCounts.push({
        budget: verdict.budget,
        route: pageDef.route,
        counts: proxyCounts,
        max: Math.max(...proxyCounts),
        cap: pageDef.proxyRequestCap,
        serverFanoutCap: pageDef.serverFanoutCap,
      });
    }
  }

  const problems = assessPageVerdicts(report.verdicts, { gate });
  // Leakage-negative: no fixture id, no unmasked owner identity.
  const serialized = JSON.stringify(report);
  const leaked = [ownerEmail, projectId, firstId(customers.body)].filter(
    (value) => value && serialized.includes(value),
  );
  if (leaked.length > 0) problems.push("retained report contains a fixture id or unmasked owner identity");
  if (problems.length > 0) throw new Error(`perf-pages assessment failed: ${problems.join("; ")}`);
  report.result = "PASS";
} catch (error) {
  failure = new Error(safeEvidenceError(error));
  report.error = safeEvidenceError(error);
} finally {
  for (const context of contexts) await context.close().catch(() => {});
  await browser.close().catch(() => {});
  await fs.writeFile(path.join(outDir, "perf-pages-report.json"), `${JSON.stringify(report, null, 2)}\n`);
}
if (failure) {
  console.error(`::error::[perf-pages-evidence] ${failure.message}`);
  process.exit(1);
}
console.log(
  `perf-pages evidence PASS (${report.mode}) — ${report.verdicts.length} page/viewport verdicts, ${report.gaps.length} fixture gaps recorded`,
);
