import { betaBrowserLaunchOptions, safeEvidenceError } from "./lib/browser-runtime.mjs";
// S062 — certify Universal Create continuity over the shipped app-nav
// Create sheet: Estimate is first and scope-led, every entry preserves
// origin/context (context-free intent queues and Project-scoped
// destinations), Customer creation lands on the created record
// (/customers/<id>, never the list), context-free Job preserves
// intent=job through Project creation into /projects/<id>/jobs/new,
// Estimate-from-scope carries the typed scope into the estimate
// workflow, and the technician role sees no creation workflows and is
// refused at the API. Certification prerequisites S052/S056/S058 are
// DONE; S062 flips IN_REVIEW -> DONE only on this retained evidence
// PASS (dispatched after s063). This script never
// persists storage state and never logs credentials. Missing fixtures
// fail closed; no identity is substituted.
//
// Defect traps authored against (packet rules): the Create eyebrow is
// CSS-uppercased in innerText (asserted case-insensitively); "Create"
// labels collide across the dock trigger, sheet options, and page CTAs,
// so every locator is scoped to the Create options nav or an exact
// href and counted before clicking; created ids are read from the
// redirect URL, never parsed from rendered text.

import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { assertApprovedRcUrl } from "./lib/rc-target.mjs";
import { VIEWPORTS } from "./lib/evidence-artifacts.mjs";
import { verifyForeignProjectIsolation } from "./lib/foreign-project.mjs";
import {
  bodyText,
  captureSurface,
  createApi,
  denied,
  expectCount,
  innerTextIncludes,
  masked,
  seedCustomerProject,
  signIn,
  uuidPattern,
} from "./lib/scenario-session.mjs";

const baseUrlInput = process.env.BETA_RC_BASE_URL_RESOLVED;
const ownerEmail = process.env.BETA_SMOKE_EMAIL;
const ownerPassword = process.env.BETA_SMOKE_PASSWORD;
// The S056 synthetic technician fixture is reused unchanged for the
// wrong-role negative; no new fixture secret is invented.
const technicianEmail = process.env.BETA_S056_TECHNICIAN_EMAIL;
const technicianPassword = process.env.BETA_S056_TECHNICIAN_PASSWORD;
const foreignProjectId = process.env.BETA_FOREIGN_PROJECT_ID;
const foreignOwnerEmail = process.env.BETA_FOREIGN_OWNER_EMAIL;
const foreignOwnerPassword = process.env.BETA_FOREIGN_OWNER_PASSWORD;
const foreignOwnerOrgId = process.env.BETA_FOREIGN_OWNER_ORG_ID;
const expectedOrg = process.env.BETA_SMOKE_ORG_LABEL;
const expectedOrgId = process.env.BETA_SMOKE_ORG_ID;
const runId = process.env.BETA_RUN_ID;
const allowMutations = process.env.BETA_ALLOW_MUTATIONS === "true";
const requiredViewportNames = ["1440", "1024", "768", "390"];
const evidenceViewports = VIEWPORTS.filter((viewport) => requiredViewportNames.includes(viewport.name));
const outDir = process.env.BETA_EVIDENCE_DIR || "../artifacts/beta-evidence";

function fail(message) {
  console.error(`::error::[s062-universal-create-evidence] ${message}`);
  process.exit(1);
}

for (const [name, value] of Object.entries({
  BETA_RC_BASE_URL_RESOLVED: baseUrlInput,
  BETA_SMOKE_EMAIL: ownerEmail,
  BETA_SMOKE_PASSWORD: ownerPassword,
  BETA_S056_TECHNICIAN_EMAIL: technicianEmail,
  BETA_S056_TECHNICIAN_PASSWORD: technicianPassword,
  BETA_FOREIGN_PROJECT_ID: foreignProjectId,
  BETA_FOREIGN_OWNER_EMAIL: foreignOwnerEmail,
  BETA_FOREIGN_OWNER_PASSWORD: foreignOwnerPassword,
  BETA_FOREIGN_OWNER_ORG_ID: foreignOwnerOrgId,
  BETA_SMOKE_ORG_LABEL: expectedOrg,
  BETA_SMOKE_ORG_ID: expectedOrgId,
  BETA_RUN_ID: runId,
})) {
  if (!value) fail(`${name} is required for S062 Universal Create evidence.`);
}
if (!uuidPattern.test(foreignProjectId)) {
  fail("BETA_FOREIGN_PROJECT_ID must identify a known foreign project fixture before S062 capture.");
}
if (!allowMutations) fail("BETA_ALLOW_MUTATIONS=true is required for S062 Universal Create evidence.");
if (evidenceViewports.length !== requiredViewportNames.length) {
  fail("Required S062 evidence viewports 1440/1024/768/390 are not available in the canonical viewport set.");
}

let parsedBaseUrl;
try {
  parsedBaseUrl = assertApprovedRcUrl(baseUrlInput);
} catch (error) {
  fail(error.message);
}

await fs.mkdir(outDir, { recursive: true });

const checks = {
  ownerIdentityVerified: false,
  contextProjectSeeded: false,
  createMenuEstimateFirst: false,
  createMenuContextFreeHrefs: false,
  createMenu1440: false,
  createMenu1024: false,
  createMenu768: false,
  createMenu390: false,
  athenaEntryGateConsistent: false,
  estimateFromScopeContinuity: false,
  customerCreateLandsOnRecord: false,
  customerRecordRefreshPersists: false,
  jobIntentSurvivesProjectCreate: false,
  invoiceIntentQueueContext: false,
  changeOrderIntentQueueContext: false,
  taskIntentQueueContext: false,
  scheduleEntryLandsOnDispatch: false,
  projectContextHrefsPreserved: false,
  projectContextJobLandsOnJobForm: false,
  technicianIdentityVerified: false,
  technicianCreateMenuRefused: false,
  technicianCreateApiForbidden: false,
  foreignProjectFixtureVerified: false,
  foreignProjectInvisibleNonActionable: false,
};

const report = {
  generatedAt: new Date().toISOString(),
  runId,
  baseUrl: parsedBaseUrl.origin,
  expectedOrganization: expectedOrg,
  expectedOrganizationId: expectedOrgId,
  owner: null,
  technician: null,
  records: {},
  athenaEntryPresent: null,
  foreignProjectFixture: null,
  screenshots: [],
  checks,
  result: "FAIL",
};

function check(name, condition, message) {
  if (!condition) throw new Error(message);
  checks[name] = true;
}

const api = createApi(parsedBaseUrl);
const suffix = String(runId).replace(/[^a-zA-Z0-9-]/g, "-");
const contextProjectName = `S062 Context Project ${suffix}`;
const estimateProjectName = `S062 Estimate Project ${suffix}`;
const estimateScope = `S062 scope-first estimate ${suffix}: replace the failed component and verify operation.`;
const createdCustomerName = `S062 Created Customer ${suffix}`;
const createdCustomerEmail = `s062-created-${suffix}@example.invalid`;
const jobProjectName = `S062 Job Project ${suffix}`;

async function openCreateMenu(page) {
  const trigger = page.getByRole("button", { name: "Create", exact: true });
  await expectCount(trigger, 1, "S062 Create dock trigger");
  await trigger.click();
  const nav = page.locator('nav[aria-label="Create options"]');
  await nav.waitFor({ state: "visible", timeout: 30_000 });
  return nav;
}

async function createMenuLinks(nav) {
  const links = nav.locator("a");
  const count = await links.count();
  const entries = [];
  for (let index = 0; index < count; index += 1) {
    const link = links.nth(index);
    entries.push({
      href: await link.getAttribute("href"),
      text: (await link.innerText()).trim(),
    });
  }
  return entries;
}

async function clickCreateOption(page, label) {
  const nav = await openCreateMenu(page);
  const option = nav.locator("a").filter({ hasText: label });
  await expectCount(option, 1, `S062 Create option "${label}"`);
  await option.click();
  await page.waitForLoadState("networkidle");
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
  check(
    "ownerIdentityVerified",
    ownerSettings.status === 200 &&
      ownerSettings.body?.currentRole === "owner" &&
      ownerSettings.body?.orgId === expectedOrgId,
    `smoke owner settings assertion failed: HTTP ${ownerSettings.status}, role=${ownerSettings.body?.currentRole ?? "missing"}`,
  );
  report.owner = { identity: masked(ownerEmail), role: ownerSettings.body.currentRole };

  const contextSeed = await seedCustomerProject(api, ownerContext, {
    suffix,
    label: "S062",
    addressLine: "620 Universal Create Way",
    scope: `S062 Universal Create certification scope ${suffix}`,
    customerName: `S062 Context Customer ${suffix}`,
    projectName: contextProjectName,
    emailTag: `context-${suffix}`,
  });
  const contextProjectId = contextSeed.projectId;
  report.records.contextCustomerId = contextSeed.customerId;
  report.records.contextProjectId = contextProjectId;
  check("contextProjectSeeded", uuidPattern.test(contextProjectId), "context project seeding failed");

  // Context-free menu from Today: Estimate first, exact href contract.
  await ownerPage.goto(new URL("/dashboard", parsedBaseUrl).toString(), {
    waitUntil: "networkidle",
    timeout: 60_000,
  });
  const nav = await openCreateMenu(ownerPage);
  const entries = await createMenuLinks(nav);
  const byLabel = new Map(entries.map((entry) => [entry.text.split("\n")[0].trim(), entry.href]));
  check(
    "createMenuEstimateFirst",
    entries.length >= 7 &&
      innerTextIncludes(entries[0].text, "New Estimate") &&
      innerTextIncludes(entries[0].text, "plain-language scope"),
    `Create menu first entry is not scope-led Estimate: ${entries[0]?.text ?? "none"}`,
  );
  const expectedHrefs = {
    "New Estimate": "/projects/new?intent=estimate#simpleScope",
    "New Job": "/projects?intent=job",
    "New Customer": "/customers/new",
    "New Invoice": "/projects?intent=invoice",
    "New Task": "/projects?intent=task",
    "Change Order": "/projects?intent=change-order",
    Schedule: "/dispatch?view=all&status=unscheduled",
  };
  const hrefFailures = Object.entries(expectedHrefs).filter(([label, href]) => byLabel.get(label) !== href);
  check(
    "createMenuContextFreeHrefs",
    hrefFailures.length === 0,
    `context-free Create href mismatch: ${hrefFailures.map(([label]) => label).join(", ")}`,
  );

  // Athena entry is capability-gated: present with page context, or
  // absent consistently with the header Ask Athena control.
  const athenaHref = byLabel.get("Ask Athena") ?? null;
  report.athenaEntryPresent = athenaHref !== null;
  const headerAthenaCount = await ownerPage.getByRole("link", { name: "Ask Athena", exact: true }).count();
  check(
    "athenaEntryGateConsistent",
    athenaHref !== null
      ? athenaHref === "/athena?page=%2Fdashboard"
      : headerAthenaCount === 0,
    `Athena Create entry gate inconsistent: menu href=${athenaHref}, header links=${headerAthenaCount}`,
  );

  // Menu screenshots at every retained width (sheet stays open across
  // resizes; eyebrow CREATE is CSS-uppercased, asserted insensitively).
  for (const viewport of evidenceViewports) {
    await captureSurface({
      page: ownerPage, viewport, sequence: "09x", checkpointName: "s062-create-menu",
      expectedTexts: ["Create", "What are you starting?", "New Estimate", "New Job", "New Customer"],
      outDir, report,
    });
    checks[`createMenu${viewport.name}`] = true;
  }
  const viewport1440 = evidenceViewports.find((entry) => entry.name === "1440");
  const viewport390 = evidenceViewports.find((entry) => entry.name === "390");
  await ownerPage.setViewportSize({ width: viewport1440.width, height: viewport1440.height });
  await ownerPage.keyboard.press("Escape").catch(() => {});
  await ownerPage.goto(new URL("/dashboard", parsedBaseUrl).toString(), {
    waitUntil: "networkidle",
    timeout: 60_000,
  });

  // Estimate from scope: typed scope carries through Project creation
  // into the estimate workflow for the created Project.
  await clickCreateOption(ownerPage, "New Estimate");
  if (!ownerPage.url().includes("/projects/new?intent=estimate")) {
    throw new Error(`Estimate entry landed on ${new URL(ownerPage.url()).pathname}, expected /projects/new?intent=estimate`);
  }
  await ownerPage.locator('[name="name"]').fill(estimateProjectName);
  await ownerPage.locator('[name="simpleScope"]').fill(estimateScope);
  const estimateSubmit = ownerPage.getByRole("button", { name: "Create & start estimate", exact: true });
  await expectCount(estimateSubmit, 1, "S062 estimate submit");
  await estimateSubmit.click();
  await ownerPage.waitForURL(/\/projects\/[a-f0-9-]{36}\/estimates\/[a-f0-9-]{36}/, { timeout: 60_000 });
  await ownerPage.waitForLoadState("networkidle");
  const estimateMatch = /\/projects\/([a-f0-9-]{36})\/estimates\/([a-f0-9-]{36})/.exec(new URL(ownerPage.url()).pathname);
  const estimateProjectId = estimateMatch?.[1] ?? "";
  const estimateId = estimateMatch?.[2] ?? "";
  const estimateProject = await api(ownerContext, "GET", `/api/proxy/projects/${estimateProjectId}`);
  const estimateRead = await api(ownerContext, "GET", `/api/proxy/estimates/${estimateId}`);
  check(
    "estimateFromScopeContinuity",
    uuidPattern.test(estimateProjectId) &&
      uuidPattern.test(estimateId) &&
      estimateProject.status === 200 &&
      estimateProject.body?.name === estimateProjectName &&
      estimateProject.body?.simpleScope === estimateScope &&
      estimateRead.status === 200 &&
      estimateRead.body?.projectId === estimateProjectId,
    "Estimate-from-scope did not carry scope into the created Project estimate",
  );
  report.records.estimateProjectId = estimateProjectId;
  report.records.estimateId = estimateId;

  // Customer: full create lands on the created record, not the list.
  await ownerPage.goto(new URL("/dashboard", parsedBaseUrl).toString(), {
    waitUntil: "networkidle",
    timeout: 60_000,
  });
  await clickCreateOption(ownerPage, "New Customer");
  if (new URL(ownerPage.url()).pathname !== "/customers/new") {
    throw new Error(`Customer entry landed on ${new URL(ownerPage.url()).pathname}, expected /customers/new`);
  }
  await ownerPage.locator('[name="name"]').fill(createdCustomerName);
  await ownerPage.locator('[name="email"]').fill(createdCustomerEmail);
  const customerSubmit = ownerPage.getByRole("button", { name: "Create customer", exact: true });
  await expectCount(customerSubmit, 1, "S062 customer submit");
  await customerSubmit.click();
  await ownerPage.waitForURL(/\/customers\/[a-f0-9-]{36}$/, { timeout: 60_000 });
  await ownerPage.waitForLoadState("networkidle");
  const createdCustomerId = new URL(ownerPage.url()).pathname.split("/").pop() ?? "";
  const createdCustomer = await api(ownerContext, "GET", `/api/proxy/customers/${createdCustomerId}`);
  const customerText = await bodyText(ownerPage);
  check(
    "customerCreateLandsOnRecord",
    uuidPattern.test(createdCustomerId) &&
      createdCustomer.status === 200 &&
      createdCustomer.body?.name === createdCustomerName &&
      innerTextIncludes(customerText, createdCustomerName),
    "Customer creation did not land on the created Customer record",
  );
  report.records.createdCustomerId = createdCustomerId;
  for (const viewport of [viewport1440, viewport390]) {
    await captureSurface({
      page: ownerPage, viewport, sequence: "09y", checkpointName: "s062-customer-record",
      expectedTexts: [createdCustomerName], outDir, report,
    });
  }
  await ownerPage.reload({ waitUntil: "networkidle", timeout: 60_000 });
  const refreshedCustomerText = await bodyText(ownerPage);
  check(
    "customerRecordRefreshPersists",
    new URL(ownerPage.url()).pathname === `/customers/${createdCustomerId}` &&
      innerTextIncludes(refreshedCustomerText, createdCustomerName),
    "created Customer record did not survive refresh",
  );
  await ownerPage.setViewportSize({ width: viewport1440.width, height: viewport1440.height });

  // Context-free Job: intent queue, then intent survives Project
  // creation into the Job form for the new Project.
  await ownerPage.goto(new URL("/dashboard", parsedBaseUrl).toString(), {
    waitUntil: "networkidle",
    timeout: 60_000,
  });
  await clickCreateOption(ownerPage, "New Job");
  const jobQueueUrl = new URL(ownerPage.url());
  const jobQueueText = await bodyText(ownerPage);
  const contextJobRow = ownerPage.locator(`a[href="/projects/${contextProjectId}/jobs/new"]:visible`);
  await expectCount(contextJobRow, 1, "S062 job intent context project row");
  if (
    jobQueueUrl.pathname !== "/projects" ||
    jobQueueUrl.searchParams.get("intent") !== "job" ||
    !innerTextIncludes(jobQueueText, "Create field job")
  ) {
    throw new Error("Job entry did not land on the intent=job Project queue");
  }
  const newProjectForJob = ownerPage.locator('a[href="/projects/new?intent=job"]:visible');
  await expectCount(newProjectForJob, 1, "S062 new project for job link");
  await newProjectForJob.click();
  await ownerPage.waitForLoadState("networkidle");
  await ownerPage.locator('[name="name"]').fill(jobProjectName);
  await ownerPage.locator('[name="simpleScope"]').fill(`S062 job continuity scope ${suffix}`);
  const projectSubmit = ownerPage.getByRole("button", { name: "Create project", exact: true });
  await expectCount(projectSubmit, 1, "S062 job project submit");
  await projectSubmit.click();
  await ownerPage.waitForURL(/\/projects\/[a-f0-9-]{36}\/jobs\/new$/, { timeout: 60_000 });
  await ownerPage.waitForLoadState("networkidle");
  const jobProjectId = /\/projects\/([a-f0-9-]{36})\/jobs\/new$/.exec(new URL(ownerPage.url()).pathname)?.[1] ?? "";
  const jobFormText = await bodyText(ownerPage);
  check(
    "jobIntentSurvivesProjectCreate",
    uuidPattern.test(jobProjectId) &&
      jobProjectId !== contextProjectId &&
      innerTextIncludes(jobFormText, "Create field job"),
    "intent=job did not survive Project creation into the Job form",
  );
  report.records.jobProjectId = jobProjectId;
  await captureSurface({
    page: ownerPage, viewport: viewport390, sequence: "09z", checkpointName: "s062-job-continuity",
    expectedTexts: ["Create field job"], outDir, report,
  });
  await ownerPage.setViewportSize({ width: viewport1440.width, height: viewport1440.height });

  // Remaining context-free entries land on their intent queues with the
  // context Project row pointing at the scoped destination. Financial
  // mutations are not completed here (S058 owns invoice proof).
  const queueEntries = [
    ["New Invoice", "invoice", "Create invoice", `/projects/${contextProjectId}/invoices/new`, "invoiceIntentQueueContext"],
    ["Change Order", "change-order", "Create change order", `/projects/${contextProjectId}?tab=change-orders`, "changeOrderIntentQueueContext"],
    ["New Task", "task", "Create task", `/projects/${contextProjectId}?tab=tasks#title`, "taskIntentQueueContext"],
  ];
  for (const [label, intent, heading, rowHref, checkName] of queueEntries) {
    await ownerPage.goto(new URL("/dashboard", parsedBaseUrl).toString(), {
      waitUntil: "networkidle",
      timeout: 60_000,
    });
    await clickCreateOption(ownerPage, label);
    const queueUrl = new URL(ownerPage.url());
    const queueText = await bodyText(ownerPage);
    const row = ownerPage.locator(`a[href="${rowHref}"]:visible`);
    await expectCount(row, 1, `S062 ${intent} intent context project row`);
    check(
      checkName,
      queueUrl.pathname === "/projects" &&
        queueUrl.searchParams.get("intent") === intent &&
        innerTextIncludes(queueText, heading) &&
        innerTextIncludes(queueText, contextProjectName),
      `${label} entry did not land on the ${intent} intent queue with context`,
    );
  }

  // Schedule lands on Dispatch unscheduled work.
  await ownerPage.goto(new URL("/dashboard", parsedBaseUrl).toString(), {
    waitUntil: "networkidle",
    timeout: 60_000,
  });
  await clickCreateOption(ownerPage, "Schedule");
  const scheduleUrl = new URL(ownerPage.url());
  const scheduleText = await bodyText(ownerPage);
  check(
    "scheduleEntryLandsOnDispatch",
    scheduleUrl.pathname === "/dispatch" &&
      scheduleUrl.searchParams.get("status") === "unscheduled" &&
      innerTextIncludes(scheduleText, "Planning tray"),
    "Schedule entry did not land on Dispatch unscheduled work",
  );

  // Project context: menu hrefs scope to the open Project.
  await ownerPage.goto(new URL(`/projects/${contextProjectId}`, parsedBaseUrl).toString(), {
    waitUntil: "networkidle",
    timeout: 60_000,
  });
  const contextNav = await openCreateMenu(ownerPage);
  const contextEntries = await createMenuLinks(contextNav);
  const contextByLabel = new Map(contextEntries.map((entry) => [entry.text.split("\n")[0].trim(), entry.href]));
  const expectedContextHrefs = {
    "New Job": `/projects/${contextProjectId}/jobs/new`,
    "New Invoice": `/projects/${contextProjectId}/invoices/new`,
    "New Task": `/projects/${contextProjectId}?tab=tasks#title`,
    "Change Order": `/projects/${contextProjectId}?tab=change-orders`,
  };
  const contextFailures = Object.entries(expectedContextHrefs).filter(
    ([label, href]) => contextByLabel.get(label) !== href,
  );
  const contextAthenaHref = contextByLabel.get("Ask Athena") ?? null;
  check(
    "projectContextHrefsPreserved",
    contextFailures.length === 0 &&
      (contextAthenaHref === null ||
        contextAthenaHref.includes(`projectId=${contextProjectId}`)),
    `Project-context Create href mismatch: ${contextFailures.map(([label]) => label).join(", ")}`,
  );
  const contextJobOption = contextNav.locator("a").filter({ hasText: "New Job" });
  await expectCount(contextJobOption, 1, "S062 Project-context New Job option");
  await contextJobOption.click();
  await ownerPage.waitForURL(new RegExp(`/projects/${contextProjectId}/jobs/new$`), { timeout: 60_000 });
  await ownerPage.waitForLoadState("networkidle");
  const contextJobText = await bodyText(ownerPage);
  check(
    "projectContextJobLandsOnJobForm",
    innerTextIncludes(contextJobText, "Create field job"),
    "Project-context Job entry did not land on the Project Job form",
  );

  // Technician wrong-role negative: no creation workflows in the menu
  // (Athena advisory entry excepted) and API writes forbidden.
  const technicianContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  contexts.push(technicianContext);
  const technicianPage = await technicianContext.newPage();
  await signIn(technicianPage, parsedBaseUrl, technicianEmail, technicianPassword, "S062 technician");
  const technicianSettings = await api(technicianContext, "GET", "/api/proxy/settings");
  check(
    "technicianIdentityVerified",
    technicianSettings.status === 200 &&
      technicianSettings.body?.currentRole === "technician" &&
      technicianSettings.body?.orgId === expectedOrgId,
    `technician settings assertion failed: HTTP ${technicianSettings.status}, role=${technicianSettings.body?.currentRole ?? "missing"}`,
  );
  report.technician = { identity: masked(technicianEmail), role: "technician" };
  const technicianNav = await openCreateMenu(technicianPage);
  const technicianEntries = await createMenuLinks(technicianNav);
  const technicianLabels = technicianEntries.map((entry) => entry.text.split("\n")[0].trim());
  const technicianMenuText = await bodyText(technicianPage);
  check(
    "technicianCreateMenuRefused",
    technicianLabels.every((label) => label === "Ask Athena") &&
      (technicianLabels.length > 0 ||
        innerTextIncludes(technicianMenuText, "No creation workflows are available")),
    `technician Create menu exposes creation workflows: ${technicianLabels.join(", ")}`,
  );
  const technicianCustomer = await api(technicianContext, "POST", "/api/proxy/customers", {
    name: `S062 Technician Probe ${suffix}`,
    email: `s062-technician-probe-${suffix}@example.invalid`,
  });
  const technicianProject = await api(technicianContext, "POST", "/api/proxy/projects", {
    name: `S062 Technician Project Probe ${suffix}`,
  });
  check(
    "technicianCreateApiForbidden",
    denied(technicianCustomer.status) && denied(technicianProject.status),
    `technician create was not refused: customer HTTP ${technicianCustomer.status}, project HTTP ${technicianProject.status}`,
  );

  // Foreign tenant negative with positive control.
  const foreignContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  contexts.push(foreignContext);
  const foreignPage = await foreignContext.newPage();
  await signIn(foreignPage, parsedBaseUrl, foreignOwnerEmail, foreignOwnerPassword, "foreign owner");
  const fixtureProof = await verifyForeignProjectIsolation({
    baseUrl: parsedBaseUrl.origin,
    projectId: foreignProjectId,
    expectedOwnerOrgId: foreignOwnerOrgId,
    smokeRequest: ownerContext.request,
    ownerRequest: foreignContext.request,
  });
  report.foreignProjectFixture = fixtureProof;
  check(
    "foreignProjectFixtureVerified",
    fixtureProof.fixtureVerified === true && fixtureProof.passed === true,
    "foreign project fixture positive control failed",
  );
  const foreignRead = await api(ownerContext, "GET", `/api/proxy/projects/${foreignProjectId}`);
  check(
    "foreignProjectInvisibleNonActionable",
    denied(foreignRead.status),
    `foreign project was reachable: read HTTP ${foreignRead.status}`,
  );

  const missing = Object.entries(checks).filter(([, passed]) => passed !== true).map(([name]) => name);
  if (missing.length > 0) {
    throw new Error(`S062 checks did not all pass: ${missing.join(", ")}`);
  }
  report.result = "PASS";
} catch (error) {
  failure = new Error(safeEvidenceError(error));
  report.error = safeEvidenceError(error);
} finally {
  for (const context of contexts) await context.close().catch(() => {});
  await browser.close().catch(() => {});
  await fs.writeFile(path.join(outDir, "s062-universal-create-report.json"), `${JSON.stringify(report, null, 2)}\n`);
}

if (failure) {
  console.error(`::error::[s062-universal-create-evidence] ${failure.message}`);
  process.exit(1);
}
console.log("S062 Universal Create evidence PASS — Estimate-first menu, context-free and Project-scoped hrefs, scope/customer/job continuity, intent queues, Schedule landing, technician refusal, and foreign-project negative verified (S058 prerequisite DONE; S062 DONE waits this retained evidence, dispatched after s063)");
