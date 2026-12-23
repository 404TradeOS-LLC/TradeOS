import { betaBrowserLaunchOptions, safeEvidenceError } from "./lib/browser-runtime.mjs";
// S076 — certify the SLO / error-budget instrumentation over the surface a
// staging evidence runner can honestly observe: the exact named-journey
// registry (thresholds, owners, 30-day window) and dependency signals on
// the API /ready `slo` summary at the exact deployed SHA, leakage-negative
// shape of that summary, one authenticated read probe per named journey
// through the shipped web proxy (the emission guard's authenticated
// input), an authenticated client-error probe, and unauthenticated direct
// API journey probes refused 401 (the guard's no-emission input).
// `slo.journey_completed` signal emission and `evaluateJourney` threshold
// evaluation are server-side only and not HTTP-observable; the retained
// report records that gap verbatim (lib/s076-slo.mjs OBSERVABILITY_GAP)
// instead of asserting around it, and app/tests/slo.test.ts proves the
// emission/evaluation semantics at the same SHA. Staging only: the API
// origin is the canonical staging alias the runtime-correlation contract
// already pins, so a preview target fails closed rather than guessing an
// API host. Synthetic TEST Org owner only; no new secret is invented, no
// record is created by this module, no storage state is persisted, and
// probe response bodies (customer data) are never recorded.

import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { assertApprovedRcUrl, deriveEnvironmentFromUrl } from "./lib/rc-target.mjs";
import { STAGING_API_ORIGIN } from "./lib/staging-runtime-correlation.mjs";
import {
  EXPECTED_SIGNAL_KEYS,
  JOURNEY_PROBES,
  OBSERVABILITY_GAP,
  UNAUTHENTICATED_PROBES,
  assessReadySlo,
} from "./lib/s076-slo.mjs";
import { createApi, denied, masked, signIn, uuidPattern } from "./lib/scenario-session.mjs";

const baseUrlInput = process.env.BETA_RC_BASE_URL_RESOLVED;
const ownerEmail = process.env.BETA_SMOKE_EMAIL;
const ownerPassword = process.env.BETA_SMOKE_PASSWORD;
const expectedOrg = process.env.BETA_SMOKE_ORG_LABEL;
const expectedOrgId = process.env.BETA_SMOKE_ORG_ID;
const runId = process.env.BETA_RUN_ID;
const allowMutations = process.env.BETA_ALLOW_MUTATIONS === "true";
const outDir = process.env.BETA_EVIDENCE_DIR || "../artifacts/beta-evidence";

function fail(message) {
  console.error(`::error::[s076-slo-evidence] ${message}`);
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
  if (!value) fail(`${name} is required for S076 SLO evidence.`);
}
if (!uuidPattern.test(expectedOrgId)) {
  fail("BETA_SMOKE_ORG_ID must pin the synthetic TEST Org UUID before S076 capture.");
}
if (!allowMutations) fail("BETA_ALLOW_MUTATIONS=true is required for S076 SLO evidence.");

let parsedBaseUrl;
try {
  parsedBaseUrl = assertApprovedRcUrl(baseUrlInput);
} catch (error) {
  fail(error.message);
}
if (deriveEnvironmentFromUrl(parsedBaseUrl.origin) !== "staging") {
  fail("S076 SLO evidence is staging-only: the /ready slo summary is read from the canonical staging API origin, which a preview target cannot prove.");
}

await fs.mkdir(outDir, { recursive: true });

const checks = {
  stagingTargetVerified: false,
  ownerIdentityVerified: false,
  readySloRegistryExact: false,
  readySloDependenciesExact: false,
  thresholdConfigurationConsistent: false,
  readySloLeakageNegative: false,
  authenticatedJourneyProbesAccepted: false,
  authenticatedClientErrorProbeDenied: false,
  unauthenticatedJourneyProbesRefused401: false,
  observabilityGapRecorded: false,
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
  journeyProbes: [],
  clientErrorProbe: null,
  unauthenticatedProbes: [],
  expectedSignalKeys: EXPECTED_SIGNAL_KEYS,
  observabilityGap: OBSERVABILITY_GAP,
  checks,
  result: "FAIL",
};

function check(name, condition, message) {
  if (!condition) throw new Error(message);
  checks[name] = true;
}

const api = createApi(parsedBaseUrl);
const suffix = String(runId).replace(/[^a-zA-Z0-9-]/g, "-");
// Run-specific marker sent as a query value on one authenticated probe and
// one unauthenticated probe. Classification strips query strings before a
// signal is built; the marker must appear nowhere in the /ready slo
// summary or this report.
const probeMarker = `s076probe-${suffix}`;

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

  // Authenticated journey probes: one read per named journey through the
  // shipped proxy, so each request reaches the API behind requireAuth
  // with the auth context the emission guard keys on. Bodies are
  // discarded unrecorded; only journey/route/status are retained.
  for (const probe of JOURNEY_PROBES) {
    const route =
      probe.journey === "today-and-projects"
        ? `${probe.route}?s076_probe=${encodeURIComponent(probeMarker)}`
        : probe.route;
    const response = await api(ownerContext, "GET", route);
    report.journeyProbes.push({ journey: probe.journey, route: probe.route, status: response.status });
  }
  check(
    "authenticatedJourneyProbesAccepted",
    report.journeyProbes.length === JOURNEY_PROBES.length &&
      report.journeyProbes.every((probe) => probe.status === 200),
    `authenticated journey probes returned ${report.journeyProbes.map((probe) => `${probe.journey}=${probe.status}`).join(", ")}, expected 200 for all ${JOURNEY_PROBES.length} journeys`,
  );

  // Authenticated client error: a well-formed but nonexistent project id
  // is denied 403/404 with the auth context present — the client_error
  // population that is emitted but must not burn the error budget.
  const clientError = await api(
    ownerContext,
    "GET",
    "/api/proxy/projects/00000000-0000-4000-8000-000000000076",
  );
  report.clientErrorProbe = {
    journey: "today-and-projects",
    route: "/api/proxy/projects/<nonexistent-uuid>",
    status: clientError.status,
  };
  check(
    "authenticatedClientErrorProbeDenied",
    denied(clientError.status),
    `authenticated nonexistent-project probe returned HTTP ${clientError.status}, expected 403/404`,
  );

  // Unauthenticated journey probes against the API origin directly: no
  // auth context is set, so the emission guard must not emit. The 401 is
  // the observable input; non-emission itself is the recorded gap.
  for (const probe of UNAUTHENTICATED_PROBES) {
    const route =
      probe.journey === "today-and-projects"
        ? `${probe.route}?s076_probe=${encodeURIComponent(probeMarker)}`
        : probe.route;
    const response = await fetchApiJson(route);
    report.unauthenticatedProbes.push({ journey: probe.journey, route: probe.route, status: response.status });
  }
  check(
    "unauthenticatedJourneyProbesRefused401",
    report.unauthenticatedProbes.length === UNAUTHENTICATED_PROBES.length &&
      report.unauthenticatedProbes.every((probe) => probe.status === 401),
    `unauthenticated journey probes returned ${report.unauthenticatedProbes.map((probe) => `${probe.journey}=${probe.status}`).join(", ")}, expected 401 for all`,
  );

  // Readiness SLO summary: exact registry, dependency signals, threshold
  // configuration consistency, and leakage-negative shape. The retained
  // slo subtree is registry constants only, so it is safe to keep whole.
  const ready = await fetchApiJson("/ready");
  if (ready.status !== 200 || ready.body?.status !== "ready") {
    throw new Error(`staging API /ready assertion failed: HTTP ${ready.status}, status=${ready.body?.status ?? "missing"}`);
  }
  report.ready = { status: ready.body.status, slo: ready.body.slo ?? null };
  const assessment = assessReadySlo(ready.body, {
    forbiddenStrings: [expectedOrgId, expectedOrg, ownerEmail, probeMarker],
  });
  check(
    "readySloRegistryExact",
    assessment.registryProblems.length === 0,
    `ready slo registry problems: ${assessment.registryProblems.join("; ")}`,
  );
  check(
    "readySloDependenciesExact",
    assessment.dependencyProblems.length === 0,
    `ready slo dependency problems: ${assessment.dependencyProblems.join("; ")}`,
  );
  check(
    "thresholdConfigurationConsistent",
    assessment.thresholdProblems.length === 0,
    `ready slo threshold problems: ${assessment.thresholdProblems.join("; ")}`,
  );
  check(
    "readySloLeakageNegative",
    assessment.leakageProblems.length === 0 &&
      !JSON.stringify(report).includes(probeMarker),
    `ready slo leakage problems: ${assessment.leakageProblems.join("; ") || "probe marker reached the report"}`,
  );

  check(
    "observabilityGapRecorded",
    report.observabilityGap.signalEmission === "not-http-observable" &&
      report.observabilityGap.thresholdEvaluation === "not-http-observable" &&
      report.observabilityGap.detail.includes("slo.journey_completed") &&
      report.observabilityGap.detail.includes("evaluateJourney"),
    "observability gap for signal emission / threshold evaluation was not recorded exact",
  );

  const missing = Object.entries(checks).filter(([, passed]) => passed !== true).map(([name]) => name);
  if (missing.length > 0) {
    throw new Error(`S076 checks did not all pass: ${missing.join(", ")}`);
  }
  report.result = "PASS";
} catch (error) {
  failure = new Error(safeEvidenceError(error));
  report.error = safeEvidenceError(error);
} finally {
  for (const context of contexts) await context.close().catch(() => {});
  await browser.close().catch(() => {});
  await fs.writeFile(path.join(outDir, "s076-slo-report.json"), `${JSON.stringify(report, null, 2)}\n`);
}

if (failure) {
  console.error(`::error::[s076-slo-evidence] ${failure.message}`);
  process.exit(1);
}
console.log("S076 SLO evidence PASS — /ready registry/dependency/threshold/leakage contract and authenticated/unauthenticated journey probe inputs verified; signal emission and threshold evaluation recorded as not HTTP-observable");
