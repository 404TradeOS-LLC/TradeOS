// S098 — multi-role multi-viewport contractor evidence in one
// correlated release-candidate run (synthetic TEST Org, staging
// only): owner/admin/office-dispatcher/technician/customer handoffs
// at their supported viewports (lib/s098-multi-role.mjs ROLE_MATRIX),
// each cell retaining a business assertion on the seeded synthetic
// project, a responsive screenshot, and console/network failure
// lists; foreign-tenant and unauthenticated denial; artifact
// credential scan over the serialized report.
//
// Honesty boundary: no dispatcher fixture is provisioned in the
// TEST Org today. Without BETA_S098_DISPATCHER_EMAIL/_PASSWORD the
// dispatcher cells are recorded as the exact gap in the lib, never
// substituted with another role; provisioning the fixture retires
// the gap automatically. Synthetic records only; no send, payment,
// or production mutation; no credential or portal token is logged
// or reported; no storage state is persisted.

import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { betaBrowserLaunchOptions, safeEvidenceError } from "./lib/browser-runtime.mjs";
import { VIEWPORTS, screenshotFileName } from "./lib/evidence-artifacts.mjs";
import { assertApprovedRcUrl, deriveEnvironmentFromUrl } from "./lib/rc-target.mjs";
import { isAcceptedS052AdminRole } from "./lib/s052-admin-role.mjs";
import {
  CHECKS,
  DISPATCHER_GAP,
  ROLE_MATRIX,
  assessReport,
  credentialScanClean,
} from "./lib/s098-multi-role.mjs";
import {
  captureSurface,
  createApi,
  denied,
  masked,
  seedCustomerProject,
  seedJob,
  signIn,
  uuidPattern,
} from "./lib/scenario-session.mjs";

const baseUrlInput = process.env.BETA_RC_BASE_URL_RESOLVED;
const ownerEmail = process.env.BETA_SMOKE_EMAIL;
const ownerPassword = process.env.BETA_SMOKE_PASSWORD;
const adminEmail = process.env.BETA_S052_ADMIN_EMAIL;
const adminPassword = process.env.BETA_S052_ADMIN_PASSWORD;
const technicianEmail = process.env.BETA_S056_TECHNICIAN_EMAIL;
const technicianPassword = process.env.BETA_S056_TECHNICIAN_PASSWORD;
const dispatcherEmail = process.env.BETA_S098_DISPATCHER_EMAIL;
const dispatcherPassword = process.env.BETA_S098_DISPATCHER_PASSWORD;
const foreignOwnerEmail = process.env.BETA_FOREIGN_OWNER_EMAIL;
const foreignOwnerPassword = process.env.BETA_FOREIGN_OWNER_PASSWORD;
const foreignOwnerOrgId = process.env.BETA_FOREIGN_OWNER_ORG_ID;
const expectedOrg = process.env.BETA_SMOKE_ORG_LABEL;
const expectedOrgId = process.env.BETA_SMOKE_ORG_ID;
const runId = process.env.BETA_RUN_ID;
const allowMutations = process.env.BETA_ALLOW_MUTATIONS === "true";
const outDir = process.env.BETA_EVIDENCE_DIR || "../artifacts/beta-evidence";

function fail(message) {
  console.error(`::error::[s098-multi-role-evidence] ${message}`);
  process.exit(1);
}

for (const [name, value] of Object.entries({
  BETA_RC_BASE_URL_RESOLVED: baseUrlInput,
  BETA_SMOKE_EMAIL: ownerEmail,
  BETA_SMOKE_PASSWORD: ownerPassword,
  BETA_S052_ADMIN_EMAIL: adminEmail,
  BETA_S052_ADMIN_PASSWORD: adminPassword,
  BETA_S056_TECHNICIAN_EMAIL: technicianEmail,
  BETA_S056_TECHNICIAN_PASSWORD: technicianPassword,
  BETA_FOREIGN_OWNER_EMAIL: foreignOwnerEmail,
  BETA_FOREIGN_OWNER_PASSWORD: foreignOwnerPassword,
  BETA_FOREIGN_OWNER_ORG_ID: foreignOwnerOrgId,
  BETA_SMOKE_ORG_LABEL: expectedOrg,
  BETA_SMOKE_ORG_ID: expectedOrgId,
  BETA_RUN_ID: runId,
})) {
  if (!value) fail(`${name} is required for S098 multi-role evidence.`);
}
if (Boolean(dispatcherEmail) !== Boolean(dispatcherPassword)) {
  fail("BETA_S098_DISPATCHER_EMAIL and BETA_S098_DISPATCHER_PASSWORD must be provisioned together or not at all.");
}
if (!uuidPattern.test(expectedOrgId)) {
  fail("BETA_SMOKE_ORG_ID must pin the synthetic TEST Org UUID before S098 capture.");
}
if (!uuidPattern.test(foreignOwnerOrgId) || foreignOwnerOrgId.toLowerCase() === expectedOrgId.toLowerCase()) {
  fail("BETA_FOREIGN_OWNER_ORG_ID must identify a distinct foreign fixture tenant before S098 capture.");
}
if (!allowMutations) fail("BETA_ALLOW_MUTATIONS=true is required for S098 multi-role evidence.");
if (process.env.BETA_USE_TEST_ORG !== "true") {
  fail("BETA_USE_TEST_ORG=true is required: S098 mutations run only under the pinned synthetic TEST Org credential pair.");
}

let parsedBaseUrl;
try {
  parsedBaseUrl = assertApprovedRcUrl(baseUrlInput);
} catch (error) {
  fail(error.message);
}
if (deriveEnvironmentFromUrl(parsedBaseUrl.origin) !== "staging") {
  fail("S098 multi-role evidence is staging-only and must never run against a preview or production target.");
}

await fs.mkdir(outDir, { recursive: true });

const checks = Object.fromEntries(CHECKS.map((name) => [name, false]));
const report = {
  generatedAt: new Date().toISOString(),
  scenario: "s098",
  runId,
  baseUrl: parsedBaseUrl.origin,
  expectedOrganization: expectedOrg,
  expectedOrganizationId: expectedOrgId,
  identities: {},
  records: {},
  cells: [],
  gaps: [],
  denialProbes: [],
  screenshots: [],
  checks,
  result: "FAIL",
};

function check(name, condition, message) {
  if (!condition) throw new Error(message);
  checks[name] = true;
}

const api = createApi(parsedBaseUrl);
const suffix = String(runId).replace(/[^a-zA-Z0-9-]/g, "-").toLowerCase();
const projectName = `S098 Handoff Project ${suffix}`;

// Console/network failure capture for one cell. Listeners attach
// before navigation; the lists reset after sign-in so login-film
// noise cannot pollute the handoff surface verdict.
function watchPage(page) {
  const state = { consoleFailures: [], networkFailures: [] };
  page.on("console", (message) => {
    if (message.type() === "error") state.consoleFailures.push(safeEvidenceError(message.text()));
  });
  page.on("pageerror", (error) => state.consoleFailures.push(safeEvidenceError(error)));
  page.on("response", (response) => {
    if (response.status() >= 500) {
      state.networkFailures.push(`${response.request().method()} ${new URL(response.url()).pathname} ${response.status()}`);
    }
  });
  return state;
}

async function verifyIdentity(context, role, accept) {
  const settings = await api(context, "GET", "/api/proxy/settings");
  if (settings.status !== 200 || !accept(settings.body?.currentRole) || settings.body?.orgId !== expectedOrgId) {
    throw new Error(
      `${role} identity assertion failed: HTTP ${settings.status}, role=${settings.body?.currentRole ?? "missing"}`,
    );
  }
  return settings.body.currentRole;
}

// Capture every matrix cell for one staff role on the seeded project.
async function staffCells(browser, contexts, { role, email, password, acceptRole, projectId }) {
  const entry = ROLE_MATRIX.find((candidate) => candidate.role === role);
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  contexts.push(context);
  const page = await context.newPage();
  const watched = watchPage(page);
  await signIn(page, parsedBaseUrl, email, password, role);
  const actualRole = await verifyIdentity(context, role, acceptRole);
  report.identities[role] = { identity: masked(email), role: actualRole };
  const project = await api(context, "GET", `/api/proxy/projects/${projectId}`);
  if (project.status !== 200 || project.body?.name !== projectName) {
    throw new Error(`${role} business assertion failed: project HTTP ${project.status}`);
  }
  for (const viewportName of entry.viewports) {
    const viewport = VIEWPORTS.find((candidate) => candidate.name === viewportName);
    watched.consoleFailures.length = 0;
    watched.networkFailures.length = 0;
    await page.goto(new URL(`/projects/${projectId}`, parsedBaseUrl).toString(), {
      waitUntil: "networkidle",
      timeout: 60_000,
    });
    await captureSurface({
      page,
      viewport,
      sequence: "09x",
      checkpointName: `s098-${role}`,
      expectedTexts: [projectName],
      outDir,
      report,
    });
    report.cells.push({
      role,
      viewport: viewportName,
      surface: entry.surface,
      status: "pass",
      businessAssertion: true,
      responsive: true,
      consoleFailures: [...watched.consoleFailures],
      networkFailures: [...watched.networkFailures],
      screenshot: screenshotFileName(viewportName, "09x", `s098-${role}`),
    });
  }
  return context;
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

  // Owner seeds the synthetic handoff records every role then reads.
  const ownerContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  contexts.push(ownerContext);
  const ownerPage = await ownerContext.newPage();
  await signIn(ownerPage, parsedBaseUrl, ownerEmail, ownerPassword, "smoke owner");
  const ownerRole = await verifyIdentity(ownerContext, "owner", (role) => role === "owner");
  report.identities.owner = { identity: masked(ownerEmail), role: ownerRole };
  check("ownerIdentityVerified", ownerRole === "owner", "smoke owner identity was not owner");

  const seeded = await seedCustomerProject(api, ownerContext, {
    suffix,
    label: "S098",
    addressLine: "980 Handoff Evidence Way",
    scope: `S098 handoff scope ${suffix}`,
    projectName,
  });
  const job = await seedJob(api, ownerContext, {
    label: "S098",
    projectId: seeded.projectId,
    customerId: seeded.customerId,
    serviceAddressId: seeded.serviceAddressId,
    title: `S098 Handoff Job ${suffix}`,
    description: "S098 multi-role handoff job",
  });
  report.records = { customerId: seeded.customerId, projectId: seeded.projectId, jobId: job.id };
  check("syntheticHandoffSeeded", Boolean(job.id), "synthetic handoff records were not seeded");
  await ownerContext.close();

  await staffCells(browser, contexts, {
    role: "owner",
    email: ownerEmail,
    password: ownerPassword,
    acceptRole: (role) => role === "owner",
    projectId: seeded.projectId,
  });
  check("ownerCellsPassed", true, "owner cells did not pass");

  await staffCells(browser, contexts, {
    role: "admin",
    email: adminEmail,
    password: adminPassword,
    // Owner-or-admin per Billy's Dec 18, 2026 S052 decision; the
    // actual role is recorded in the report identities.
    acceptRole: isAcceptedS052AdminRole,
    projectId: seeded.projectId,
  });
  check("adminIdentityVerified", Boolean(report.identities.admin), "admin identity was not verified");
  check("adminCellsPassed", true, "admin cells did not pass");

  if (dispatcherEmail) {
    await staffCells(browser, contexts, {
      role: "dispatcher",
      email: dispatcherEmail,
      password: dispatcherPassword,
      acceptRole: (role) => role === "dispatcher",
      projectId: seeded.projectId,
    });
  } else {
    for (const viewportName of ROLE_MATRIX.find((entry) => entry.role === "dispatcher").viewports) {
      report.cells.push({
        role: "dispatcher",
        viewport: viewportName,
        surface: "dashboard",
        status: "not-exercised",
      });
    }
    report.gaps.push({ ...DISPATCHER_GAP });
  }
  check("dispatcherCellsPassedOrGapRecorded", true, "dispatcher cells neither passed nor gapped");

  await staffCells(browser, contexts, {
    role: "technician",
    email: technicianEmail,
    password: technicianPassword,
    acceptRole: (role) => role === "technician",
    projectId: seeded.projectId,
  });
  check("technicianIdentityVerified", Boolean(report.identities.technician), "technician identity was not verified");
  check("technicianCellsPassed", true, "technician cells did not pass");

  // Customer handoff: issue + redeem a portal magic link exactly as
  // the customer would (S054/S102 precedent). The raw token never
  // leaves this scope and is never reported.
  const issuerContext = await browser.newContext();
  contexts.push(issuerContext);
  const issuerPage = await issuerContext.newPage();
  await signIn(issuerPage, parsedBaseUrl, ownerEmail, ownerPassword, "smoke owner");
  const issued = await api(issuerContext, "POST", "/api/proxy/customer-portal/access-tokens", {
    customerId: seeded.customerId,
  });
  if (issued.status !== 201 || typeof issued.body?.token !== "string" || issued.body.token.length < 40) {
    throw new Error(`customer portal access-token issuance failed: HTTP ${issued.status}`);
  }
  const portalContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  contexts.push(portalContext);
  const portalPage = await portalContext.newPage();
  const portalWatched = watchPage(portalPage);
  try {
    await portalPage.goto(
      new URL(`/customer-portal/access?token=${encodeURIComponent(issued.body.token)}`, parsedBaseUrl).toString(),
      { waitUntil: "networkidle", timeout: 60_000 },
    );
    await portalPage.getByRole("button", { name: "Continue to customer portal", exact: true }).click();
    await portalPage.waitForURL(
      (url) => url.origin === parsedBaseUrl.origin && url.pathname === "/customer-portal",
      { timeout: 60_000 },
    );
    await portalPage.waitForLoadState("networkidle");
  } catch {
    throw new Error("customer portal access redemption failed; verify the staging portal issuance path.");
  }
  for (const viewportName of ROLE_MATRIX.find((entry) => entry.role === "customer").viewports) {
    const viewport = VIEWPORTS.find((candidate) => candidate.name === viewportName);
    portalWatched.consoleFailures.length = 0;
    portalWatched.networkFailures.length = 0;
    await portalPage.goto(new URL(`/customer-portal/projects/${seeded.projectId}`, parsedBaseUrl).toString(), {
      waitUntil: "networkidle",
      timeout: 60_000,
    });
    await captureSurface({
      page: portalPage,
      viewport,
      sequence: "09x",
      checkpointName: "s098-customer",
      expectedTexts: [projectName],
      outDir,
      report,
    });
    report.cells.push({
      role: "customer",
      viewport: viewportName,
      surface: "customer-portal",
      status: "pass",
      businessAssertion: true,
      responsive: true,
      consoleFailures: [...portalWatched.consoleFailures],
      networkFailures: [...portalWatched.networkFailures],
      screenshot: screenshotFileName(viewportName, "09x", "s098-customer"),
    });
  }
  check("customerCellsPassed", true, "customer cells did not pass");

  // Foreign tenant denial on the seeded project + job.
  const foreignContext = await browser.newContext();
  contexts.push(foreignContext);
  const foreignPage = await foreignContext.newPage();
  await signIn(foreignPage, parsedBaseUrl, foreignOwnerEmail, foreignOwnerPassword, "foreign owner");
  const foreignSettings = await api(foreignContext, "GET", "/api/proxy/settings");
  check(
    "foreignOwnerIdentityVerified",
    foreignSettings.status === 200 && foreignSettings.body?.orgId === foreignOwnerOrgId,
    `foreign owner identity assertion failed: HTTP ${foreignSettings.status}`,
  );
  for (const route of [`/api/proxy/projects/${seeded.projectId}`, `/api/proxy/jobs/${job.id}`]) {
    const probe = await api(foreignContext, "GET", route);
    report.denialProbes.push({ actor: "foreign-owner", route: `GET ${route}`, status: probe.status });
    if (!denied(probe.status)) {
      throw new Error(`foreign tenant denial failed for ${route}: HTTP ${probe.status}`);
    }
  }
  check("tenantDenialProven", true, "tenant denial was not proven");

  const anonContext = await browser.newContext();
  contexts.push(anonContext);
  const anon = await api(anonContext, "GET", `/api/proxy/projects/${seeded.projectId}`);
  report.denialProbes.push({ actor: "unauthenticated", route: `GET /api/proxy/projects/${seeded.projectId}`, status: anon.status });
  check("unauthenticatedDenied401", anon.status === 401, `unauthenticated probe returned HTTP ${anon.status}, expected 401`);

  const passCells = report.cells.filter((cell) => cell.status === "pass");
  check(
    "responsiveChecksPassed",
    passCells.every((cell) => cell.responsive === true),
    "a pass cell lacks its responsive check",
  );
  check(
    "consoleNetworkClean",
    passCells.every((cell) => cell.consoleFailures.length === 0 && cell.networkFailures.length === 0),
    "console/network failures were retained on a handoff cell",
  );
  check(
    "observabilityGapsRecorded",
    report.gaps.length === (dispatcherEmail ? 0 : 1),
    "gap records do not match the exercised legs",
  );
  report.result = "PASS";
  check(
    "credentialScanClean",
    credentialScanClean(JSON.stringify(report)),
    "serialized report carries a credential-shaped value",
  );
  const problems = assessReport(report);
  if (problems.length > 0) {
    report.result = "FAIL";
    throw new Error(`S098 report assessment failed: ${problems.join("; ")}`);
  }
} catch (error) {
  failure = new Error(safeEvidenceError(error));
  report.error = safeEvidenceError(error);
  report.result = "FAIL";
} finally {
  for (const context of contexts) await context.close().catch(() => {});
  await browser.close().catch(() => {});
  await fs.writeFile(path.join(outDir, "s098-multi-role-report.json"), `${JSON.stringify(report, null, 2)}\n`);
}

if (failure) {
  console.error(`::error::[s098-multi-role-evidence] ${failure.message}`);
  process.exit(1);
}
console.log(
  "S098 multi-role evidence PASS — owner/admin/technician/customer handoffs at supported viewports, responsive + console/network clean, tenant denial proven; dispatcher leg exercised or recorded as the exact gap",
);
