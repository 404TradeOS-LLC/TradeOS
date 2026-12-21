import { betaBrowserLaunchOptions, safeEvidenceError } from "./lib/browser-runtime.mjs";
// S061 — certify the Today page structural completion over the shipped
// TodayExperience surface (hero / operational indicators / Needs You /
// Today's Work / Day timeline / Coming up / Continue working / Quick
// create), reconciling the #585 Now/Needs you/Coming up/Money rhythm
// with the current panels. Seeds run-scoped synthetic state through the
// shipped API (job scheduled inside the org day, overdue task, sent
// proposal, overdue invoice, tomorrow job) so the action-led panels
// render real records, then asserts structure at 1440/1024/768/390, no
// duplicate KPI/panel regions, seeded records on the full Needs You /
// Today's Work lists, refresh persistence, truthful restricted-source
// diagnostics, and a foreign-project tenant negative with positive
// control. Certification prerequisite S060 is DONE (2026-12-22); S061
// flips IN_REVIEW -> DONE only on this retained evidence PASS. This script
// never persists storage state and never logs credentials. Missing
// fixtures fail closed; no identity is substituted.

import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { assertApprovedRcUrl } from "./lib/rc-target.mjs";
import { VIEWPORTS } from "./lib/evidence-artifacts.mjs";
import { verifyForeignProjectIsolation } from "./lib/foreign-project.mjs";
import {
  bodyText,
  captureSurface,
  cents,
  countOccurrences,
  createApi,
  denied,
  formatUsdCentExact,
  innerTextIncludes,
  masked,
  orgDateKey,
  seedCustomerProject,
  seedJob,
  seedProjectTask,
  seedProposalFromFinalizedEstimate,
  signIn,
  taskDueDateIso,
  uuidPattern,
} from "./lib/scenario-session.mjs";

const baseUrlInput = process.env.BETA_RC_BASE_URL_RESOLVED;
const ownerEmail = process.env.BETA_SMOKE_EMAIL;
const ownerPassword = process.env.BETA_SMOKE_PASSWORD;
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
  console.error(`::error::[s061-today-evidence] ${message}`);
  process.exit(1);
}

for (const [name, value] of Object.entries({
  BETA_RC_BASE_URL_RESOLVED: baseUrlInput,
  BETA_SMOKE_EMAIL: ownerEmail,
  BETA_SMOKE_PASSWORD: ownerPassword,
  BETA_FOREIGN_PROJECT_ID: foreignProjectId,
  BETA_FOREIGN_OWNER_EMAIL: foreignOwnerEmail,
  BETA_FOREIGN_OWNER_PASSWORD: foreignOwnerPassword,
  BETA_FOREIGN_OWNER_ORG_ID: foreignOwnerOrgId,
  BETA_SMOKE_ORG_LABEL: expectedOrg,
  BETA_SMOKE_ORG_ID: expectedOrgId,
  BETA_RUN_ID: runId,
})) {
  if (!value) fail(`${name} is required for S061 Today evidence.`);
}
if (!uuidPattern.test(foreignProjectId)) {
  fail("BETA_FOREIGN_PROJECT_ID must identify a known foreign project fixture before S061 capture.");
}
if (!allowMutations) fail("BETA_ALLOW_MUTATIONS=true is required for S061 Today evidence.");
if (evidenceViewports.length !== requiredViewportNames.length) {
  fail("Required S061 evidence viewports 1440/1024/768/390 are not available in the canonical viewport set.");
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
  todayJobScheduledInOrgDay: false,
  overdueTaskSeeded: false,
  sentProposalSeeded: false,
  overdueInvoiceSeededCentExact: false,
  upcomingJobSeededTomorrow: false,
  overviewStructure1440: false,
  overviewStructure1024: false,
  overviewStructure768: false,
  overviewStructure390: false,
  noDuplicateRegions: false,
  comingUpSeededJob: false,
  needsYouSeededRecords: false,
  needsYouInvoiceBalanceCentExact: false,
  todayWorkSeededJob: false,
  refreshPreservesToday: false,
  truthfulRestrictedDiagnostics: false,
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
  records: {},
  window: null,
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
const customerName = `S061 Customer ${suffix}`;
const projectName = `S061 Project ${suffix}`;
const todayJobTitle = `S061 Today Job ${suffix}`;
const upcomingJobTitle = `S061 Upcoming Job ${suffix}`;
const overdueTaskTitle = `S061 Overdue Task ${suffix}`;
const scope = `S061 Today certification scope ${suffix}`;
const unitCost = 1234.56;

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

  // Org day boundary from the shipped dispatch summary: seeding relative
  // to the runner clock flakes at midnight in America/Indianapolis.
  const summary = await api(ownerContext, "GET", "/api/proxy/jobs/dispatch-summary");
  const todayStart = Date.parse(summary.body?.todayRangeUtc?.start ?? "");
  const todayEnd = Date.parse(summary.body?.todayRangeUtc?.end ?? "");
  const timeZone = summary.body?.timezone?.value ?? "UTC";
  if (summary.status !== 200 || !Number.isFinite(todayStart) || !Number.isFinite(todayEnd)) {
    throw new Error(`dispatch summary assertion failed: HTTP ${summary.status}`);
  }
  const hourMs = 60 * 60 * 1000;
  const now = Date.now();
  // Inside the org day with a full 2h span; prefer a future start, fall
  // back to early today when the run starts late in the org day.
  const todayJobStart = Math.min(
    Math.max(todayStart + hourMs, now + 30 * 60 * 1000),
    todayEnd - 2 * hourMs,
  );
  const upcomingJobStart = todayEnd + hourMs;
  report.window = {
    timeZone,
    todayRangeUtc: summary.body.todayRangeUtc,
    todayJobStart: new Date(todayJobStart).toISOString(),
    upcomingJobStart: new Date(upcomingJobStart).toISOString(),
    orgToday: orgDateKey(todayStart, timeZone),
  };

  const { customerId, serviceAddressId, projectId } = await seedCustomerProject(api, ownerContext, {
    suffix,
    label: "S061",
    addressLine: "610 Today Command Way",
    scope,
  });
  report.records = { customerId, projectId, serviceAddressId };

  const todayJob = await seedJob(api, ownerContext, {
    label: "S061", projectId, customerId, serviceAddressId, title: todayJobTitle,
  });
  const scheduledToday = await api(ownerContext, "PUT", `/api/proxy/jobs/${todayJob.id}/schedule`, {
    scheduledStart: new Date(todayJobStart).toISOString(),
    scheduledEnd: new Date(todayJobStart + 2 * hourMs).toISOString(),
  });
  check(
    "todayJobScheduledInOrgDay",
    scheduledToday.status === 200 && scheduledToday.body?.status === "scheduled",
    `today job schedule failed: HTTP ${scheduledToday.status}`,
  );
  report.records.todayJobId = todayJob.id;

  const upcomingJob = await seedJob(api, ownerContext, {
    label: "S061", projectId, customerId, serviceAddressId, title: upcomingJobTitle,
  });
  const scheduledUpcoming = await api(ownerContext, "PUT", `/api/proxy/jobs/${upcomingJob.id}/schedule`, {
    scheduledStart: new Date(upcomingJobStart).toISOString(),
    scheduledEnd: new Date(upcomingJobStart + 2 * hourMs).toISOString(),
  });
  check(
    "upcomingJobSeededTomorrow",
    scheduledUpcoming.status === 200 && scheduledUpcoming.body?.status === "scheduled",
    `upcoming job schedule failed: HTTP ${scheduledUpcoming.status}`,
  );
  report.records.upcomingJobId = upcomingJob.id;

  // Far-past due date sorts first in the bounded 50-task org feed
  // (dueDate asc), so accumulated evidence tasks cannot crowd it out.
  const overdueTask = await seedProjectTask(api, ownerContext, {
    label: "S061",
    projectId,
    title: overdueTaskTitle,
    dueDate: taskDueDateIso("2020-01-02"),
  });
  check(
    "overdueTaskSeeded",
    overdueTask.projectId === projectId && overdueTask.status !== "completed",
    "overdue task seeding assertion failed",
  );
  report.records.overdueTaskId = overdueTask.id;

  const { estimateId, proposal } = await seedProposalFromFinalizedEstimate(api, ownerContext, {
    label: "S061",
    projectId,
    scope,
    lineDescription: `S061 Today line ${suffix}`,
    unitCost,
  });
  report.records.estimateId = estimateId;
  report.records.proposalId = proposal.id;
  const sentProposal = await api(ownerContext, "POST", `/api/proxy/proposals/${proposal.id}/send`, {});
  check(
    "sentProposalSeeded",
    sentProposal.status === 200 &&
      sentProposal.body?.status === "sent" &&
      cents(sentProposal.body?.finalPrice) === cents(unitCost),
    `proposal send failed: HTTP ${sentProposal.status}`,
  );

  // Money rhythm: overdue invoice from the finalized estimate, past due
  // date, issued. Today renders the balance cent-exact
  // (formatInvoiceCurrency, minimumFractionDigits 2) — unlike CRM's
  // whole-dollar proposal amounts; assert the exact rendered shape.
  const invoice = await api(ownerContext, "POST", "/api/proxy/invoices", {
    projectId,
    estimateId,
    dueDate: taskDueDateIso("2020-01-03"),
  });
  if (invoice.status !== 201 || !uuidPattern.test(invoice.body?.id ?? "")) {
    throw new Error(`S061 invoice creation failed: HTTP ${invoice.status}`);
  }
  report.records.invoiceId = invoice.body.id;
  report.records.invoiceNumber = invoice.body.documentNumber ?? invoice.body.invoiceNumber ?? null;
  const sentInvoice = await api(ownerContext, "POST", `/api/proxy/invoices/${invoice.body.id}/send`, {});
  check(
    "overdueInvoiceSeededCentExact",
    sentInvoice.status === 200 &&
      cents(sentInvoice.body?.balanceDue) === cents(unitCost),
    `invoice send failed: HTTP ${sentInvoice.status}, balanceCents=${cents(sentInvoice.body?.balanceDue)}`,
  );

  // Overview structure at every retained width. Eyebrows render
  // CSS-uppercased in innerText (COMMAND CENTER / YOUR DAY. UNDER
  // CONTROL. / START SOMETHING); captureSurface compares
  // case-insensitively. Panel headings are normal-case. Hero-style
  // picker (#1574): the preference is per-user localStorage, so this
  // fresh evidence profile renders the Plain text default; the
  // asserted eyebrow ("Your day. Under control.") and toolbar
  // ("Command center") render in every hero style (plain / job-photo
  // / photo-strip / status), so these assertions are style-invariant
  // and need no storage seeding.
  const overviewTexts = [
    "Command center",
    "Your day. Under control.",
    "Overview",
    "Needs You",
    "Today’s Work",
    "Active jobs",
    "People scheduled",
    "Tasks due today",
    "Pending approvals",
    "Schedule conflicts",
    "Day timeline",
    "Coming up",
    "Start something",
    "New estimate",
    "New job",
    "New customer",
  ];
  let overviewText = "";
  for (const viewport of evidenceViewports) {
    await ownerPage.goto(new URL("/dashboard", parsedBaseUrl).toString(), {
      waitUntil: "networkidle",
      timeout: 60_000,
    });
    await captureSurface({
      page: ownerPage, viewport, sequence: "09v", checkpointName: "s061-today-overview",
      expectedTexts: overviewTexts, outDir, report,
    });
    checks[`overviewStructure${viewport.name}`] = true;
    if (viewport.name === "1440") overviewText = await bodyText(ownerPage);
  }

  // No duplicate regions: each KPI label and structural panel renders
  // exactly once on the overview (the pre-#585 duplicate task/activity/
  // KPI/widget wall must not return). "Needs You" and "Today’s Work"
  // legitimately repeat across nav/stat/panel, so they are excluded.
  const singletons = [
    "Active jobs",
    "People scheduled",
    "Tasks due today",
    "Pending approvals",
    "Schedule conflicts",
    "Day timeline",
    "Coming up",
    "Start something",
    "Queue summary",
  ];
  const duplicateFailures = singletons.filter((label) => {
    // "Queue summary" belongs to the Needs You view, never the overview.
    // "Active jobs" appears exactly twice since the canonical-frames
    // finish (#1563): the Operational indicators panel subline plus the
    // stat itself. Any other count means a duplicated/missing region.
    const expected = label === "Queue summary" ? 0 : label === "Active jobs" ? 2 : 1;
    return countOccurrences(overviewText, label) !== expected;
  });
  check(
    "noDuplicateRegions",
    duplicateFailures.length === 0,
    `duplicate/missing Today regions: ${duplicateFailures.join(", ")}`,
  );

  check(
    "comingUpSeededJob",
    innerTextIncludes(overviewText, upcomingJobTitle),
    "Coming up panel does not contain the seeded tomorrow job",
  );

  // Truthful diagnostics: restricted sources are disclosed, not hidden,
  // and the hero never claims all-clear while seeded attention exists.
  check(
    "truthfulRestrictedDiagnostics",
    innerTextIncludes(overviewText, "Workspace capabilities and access") &&
      !innerTextIncludes(overviewText, "No unresolved items in the available attention sources"),
    "Today restricted-source diagnostics missing or hero falsely claims all-clear",
  );

  // Full Needs You list (overview slices to four): seeded overdue task,
  // awaiting-signature proposal, and overdue invoice all reachable.
  await ownerPage.goto(new URL("/dashboard/needs-you", parsedBaseUrl).toString(), {
    waitUntil: "networkidle",
    timeout: 60_000,
  });
  const needsYouText = await bodyText(ownerPage);
  check(
    "needsYouSeededRecords",
    innerTextIncludes(needsYouText, overdueTaskTitle) &&
      innerTextIncludes(needsYouText, "Overdue task") &&
      innerTextIncludes(needsYouText, `${projectName} · awaiting signature`) &&
      innerTextIncludes(needsYouText, "overdue") &&
      innerTextIncludes(needsYouText, projectName),
    "Needs You does not contain the seeded task/proposal/invoice records",
  );
  check(
    "needsYouInvoiceBalanceCentExact",
    innerTextIncludes(needsYouText, `${formatUsdCentExact(unitCost)} due`),
    `Needs You invoice balance is not rendered cent-exact (${formatUsdCentExact(unitCost)} due)`,
  );

  // Full Today's Work list at desktop and mobile widths.
  for (const viewportName of ["1440", "390"]) {
    const viewport = evidenceViewports.find((entry) => entry.name === viewportName);
    await ownerPage.goto(new URL("/dashboard/work", parsedBaseUrl).toString(), {
      waitUntil: "networkidle",
      timeout: 60_000,
    });
    await captureSurface({
      page: ownerPage, viewport, sequence: "09w", checkpointName: "s061-today-work",
      expectedTexts: ["Today’s Work", todayJobTitle, projectName], outDir, report,
    });
  }
  check("todayWorkSeededJob", true, "Today's Work capture did not contain the seeded job");

  // Refresh persistence on the overview.
  await ownerPage.goto(new URL("/dashboard", parsedBaseUrl).toString(), {
    waitUntil: "networkidle",
    timeout: 60_000,
  });
  await ownerPage.reload({ waitUntil: "networkidle", timeout: 60_000 });
  const refreshedText = await bodyText(ownerPage);
  check(
    "refreshPreservesToday",
    new URL(ownerPage.url()).pathname === "/dashboard" &&
      innerTextIncludes(refreshedText, "Coming up") &&
      innerTextIncludes(refreshedText, upcomingJobTitle),
    "Today overview did not survive refresh with seeded Coming up state",
  );

  // Foreign tenant negative with positive control: the fixture exists in
  // a distinct tenant, and the smoke owner is denied it at the API.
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
  const foreignTasks = await api(ownerContext, "GET", `/api/proxy/projects/${foreignProjectId}/tasks`);
  check(
    "foreignProjectInvisibleNonActionable",
    denied(foreignRead.status) && denied(foreignTasks.status),
    `foreign project was reachable: read HTTP ${foreignRead.status}, tasks HTTP ${foreignTasks.status}`,
  );

  const missing = Object.entries(checks).filter(([, passed]) => passed !== true).map(([name]) => name);
  if (missing.length > 0) {
    throw new Error(`S061 checks did not all pass: ${missing.join(", ")}`);
  }
  report.result = "PASS";
} catch (error) {
  failure = new Error(safeEvidenceError(error));
  report.error = safeEvidenceError(error);
} finally {
  for (const context of contexts) await context.close().catch(() => {});
  await browser.close().catch(() => {});
  await fs.writeFile(path.join(outDir, "s061-today-report.json"), `${JSON.stringify(report, null, 2)}\n`);
}

if (failure) {
  console.error(`::error::[s061-today-evidence] ${failure.message}`);
  process.exit(1);
}
console.log("S061 Today evidence PASS — overview structure at four widths, no duplicate regions, seeded Needs You/Today's Work/Coming up records, cent-exact invoice balance, refresh, truthful diagnostics, and foreign-project negative verified (S060 prerequisite DONE; S061 DONE waits this retained evidence)");
