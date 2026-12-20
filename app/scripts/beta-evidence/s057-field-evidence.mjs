import { betaBrowserLaunchOptions, safeEvidenceError } from "./lib/browser-runtime.mjs";
// S057 — certify the technician's mobile field day end to end over the
// already-shipped contract, reusing the S056 synthetic technician and
// foreign-tenant fixtures: assigned-only visibility with readable job
// context at 390/768 (1440 extra), permitted lifecycle actions
// (start-travel/arrive/pause/resume/complete) succeeding from eligible
// states and refused from ineligible ones, attributable field notes,
// retry-safe errors (repeated/stale actions fail closed without corrupting
// state or duplicating audit events), assignment scoping for unassigned and
// cross-tenant jobs through the API and the Field workspace, audit events
// per transition, and owner/technician role separation.
// This script never persists storage state and never logs credentials.
// Missing fixtures fail closed; no identity is ever substituted.

import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { assertApprovedRcUrl } from "./lib/rc-target.mjs";
import {
  VIEWPORTS,
  assessResponsiveQuality,
  assessScreenshotTruth,
  screenshotFileName,
} from "./lib/evidence-artifacts.mjs";

const baseUrlInput = process.env.BETA_RC_BASE_URL_RESOLVED;
const ownerEmail = process.env.BETA_SMOKE_EMAIL;
const ownerPassword = process.env.BETA_SMOKE_PASSWORD;
// The S056 synthetic technician fixture is reused unchanged for S057; the
// secret names stay the S056 names so no new fixture secret is invented.
const technicianEmail = process.env.BETA_S056_TECHNICIAN_EMAIL;
const technicianPassword = process.env.BETA_S056_TECHNICIAN_PASSWORD;
const foreignJobId = process.env.BETA_FOREIGN_JOB_ID;
const expectedOrg = process.env.BETA_SMOKE_ORG_LABEL;
const expectedOrgId = process.env.BETA_SMOKE_ORG_ID;
const runId = process.env.BETA_RUN_ID;
const allowMutations = process.env.BETA_ALLOW_MUTATIONS === "true";
const requiredViewportNames = ["1440", "768", "390"];
const evidenceViewports = VIEWPORTS.filter((viewport) => requiredViewportNames.includes(viewport.name));
const outDir = process.env.BETA_EVIDENCE_DIR || "../artifacts/beta-evidence";
const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

function fail(message) {
  console.error(`::error::[s057-field-evidence] ${message}`);
  process.exit(1);
}

for (const [name, value] of Object.entries({
  BETA_RC_BASE_URL_RESOLVED: baseUrlInput,
  BETA_SMOKE_EMAIL: ownerEmail,
  BETA_SMOKE_PASSWORD: ownerPassword,
  BETA_S056_TECHNICIAN_EMAIL: technicianEmail,
  BETA_S056_TECHNICIAN_PASSWORD: technicianPassword,
  BETA_FOREIGN_JOB_ID: foreignJobId,
  BETA_SMOKE_ORG_LABEL: expectedOrg,
  BETA_SMOKE_ORG_ID: expectedOrgId,
  BETA_RUN_ID: runId,
})) {
  if (!value) fail(`${name} is required for S057 field evidence.`);
}
if (!uuidPattern.test(foreignJobId)) {
  fail("BETA_FOREIGN_JOB_ID must identify a known foreign job fixture before S057 capture.");
}
if (!allowMutations) fail("BETA_ALLOW_MUTATIONS=true is required for S057 field evidence.");
if (evidenceViewports.length !== requiredViewportNames.length) {
  fail("Required S057 evidence viewports 1440/768/390 are not available in the canonical viewport set.");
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
  technicianIdentityVerified: false,
  assignedJobDispatched: false,
  technicianSeesOnlyAssignedWork: false,
  unassignedFieldWorkspaceHidden: false,
  fieldContextReadable390: false,
  fieldContextReadable768: false,
  fieldContextReadable1440: false,
  ineligibleActionsRefusedFromDispatched: false,
  startTravelSucceeds: false,
  repeatedStartTravelRefused409: false,
  staleRevisionRefused409: false,
  arriveSucceeds: false,
  pauseWithoutReasonRefused400: false,
  fieldNotePersistsAttributable: false,
  pauseSucceeds: false,
  completeFromPausedRefused409: false,
  resumeSucceeds: false,
  completeSucceeds: false,
  repeatedCompleteRefused409: false,
  auditEventsRecordedPerTransition: false,
  unassignedJobNonActionable: false,
  foreignJobInvisibleNonActionable: false,
  technicianManagerActionsForbidden403: false,
  ownerSeesAllWorkAndNote: false,
  fieldCompletedContext390: false,
  fieldCompletedContext768: false,
  fieldUiLifecycle390: false,
  fieldUiLifecycle768: false,
  fieldUiRefusedActionVisible: false,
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
  window: null,
  screenshots: [],
  checks,
  result: "FAIL",
};

function masked(email) {
  return String(email).replace(/^(.).*(@.*)$/, "$1***$2");
}

function check(name, condition, message) {
  if (!condition) throw new Error(message);
  checks[name] = true;
}

// The shipped proxy rejects mutations with a missing or foreign Origin
// (S059 lesson); Playwright API requests carry no Origin by default, so
// every mutation sends the same-origin value explicitly.
const sameOriginHeaders = { origin: parsedBaseUrl.origin };

async function api(context, method, route, data) {
  const response = await context.request.fetch(new URL(route, parsedBaseUrl).toString(), {
    method,
    ...(data !== undefined ? { data } : {}),
    ...(method === "GET" ? {} : { headers: sameOriginHeaders }),
    timeout: 60_000,
  });
  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  return { status: response.status(), body };
}

async function signIn(page, email, password, label) {
  try {
    // Watch the login-film intro from the start of navigation (same
    // readiness handling as auth-setup.mjs): the default-motion film holds
    // .entry-content inert for four seconds, and filling during that
    // interval does not populate React credential state.
    await page.addInitScript(() => {
      const noteIntroState = () => {
        const entry = document.querySelector(".entry-content");
        if (!entry) return;
        if (entry.hasAttribute("inert")) {
          window.__tradeosLoginFilmSeen = true;
        } else if (window.__tradeosLoginFilmSeen === true) {
          window.__tradeosLoginFilmFinished = true;
        }
      };
      new MutationObserver(noteIntroState).observe(document, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["inert"],
      });
      noteIntroState();
    });
    await page.goto(new URL("/login", parsedBaseUrl).toString(), { waitUntil: "networkidle", timeout: 60_000 });
    await page.waitForFunction(
      () => {
        const el = document.querySelector(".entry-content");
        if (!el || el.hasAttribute("inert")) return false;
        if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return true;
        return window.__tradeosLoginFilmFinished === true;
      },
      undefined,
      { timeout: 30_000 },
    );
    await page.locator('[name="email"]').fill(email);
    await page.locator('[name="password"]').fill(password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForURL(/\/(dashboard|finish-setup)(?:\?|$)/, { timeout: 60_000 });
  } catch {
    // Playwright locator errors can include fill arguments. Never publish a
    // login failure that could contain the fixture password.
    throw new Error(`${label} sign-in failed; verify the dedicated nonproduction identity.`);
  }
  if (new URL(page.url()).pathname !== "/dashboard") {
    throw new Error(`${label} identity did not reach dashboard; landed on ${new URL(page.url()).pathname}`);
  }
}

async function captureSurface(page, viewport, sequence, checkpointName, expectedTexts) {
  await page.setViewportSize({ width: viewport.width, height: viewport.height });
  await page.waitForLoadState("networkidle");
  const bodyText = (await page.locator("body").innerText()).trim();
  for (const expectedText of expectedTexts) {
    if (!bodyText.includes(expectedText)) {
      throw new Error(`${checkpointName} at ${viewport.name}px does not contain "${expectedText}"`);
    }
  }
  const truth = assessScreenshotTruth({
    pathname: new URL(page.url()).pathname,
    title: await page.title(),
    bodyText,
    checkpoint: checkpointName,
  });
  const dimensions = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  const quality = assessResponsiveQuality({ viewport: viewport.name, ...dimensions });
  if (!truth.ok) throw new Error(`${checkpointName} screenshot truth failed: ${truth.problems.join("; ")}`);
  if (!quality.ok) throw new Error(`${checkpointName} responsive gate failed: ${quality.problems.join("; ")}`);
  const screenshotDir = path.join(outDir, viewport.name, "screenshots");
  await fs.mkdir(screenshotDir, { recursive: true });
  const file = screenshotFileName(viewport.name, sequence, checkpointName);
  // Full-page capture: the briefing and field notes sit below the fold at
  // 390/768, and the retained image must itself contain the context the
  // check claims, not only the DOM text behind it.
  await page.screenshot({ path: path.join(screenshotDir, file), fullPage: true });
  report.screenshots.push({ viewport: viewport.name, checkpoint: checkpointName, file });
}

// Drive one lifecycle transition through the shipped Field UI at the given
// width, so 390/768 browser evidence proves the controls themselves work —
// not only the API behind them. The server action redirects back to the
// job with updated=1 on success and renders a visible alert on refusal.
async function uiFieldAction(page, viewport, jobId, buttonName) {
  await page.setViewportSize({ width: viewport.width, height: viewport.height });
  await page.goto(new URL(`/field?job=${jobId}`, parsedBaseUrl).toString(), {
    waitUntil: "networkidle",
    timeout: 60_000,
  });
  await page.getByRole("button", { name: buttonName, exact: true }).click();
  await page.waitForURL(/\/field\?job=[^&]+&updated=1/, { timeout: 60_000 });
  await page.waitForLoadState("networkidle");
}

const suffix = String(runId).replace(/[^a-zA-Z0-9-]/g, "-");
const customerName = `S057 Field Customer ${suffix}`;
const projectName = `S057 Field Project ${suffix}`;
const jobTitle = `S057 Field Job ${suffix}`;
const unassignedJobTitle = `S057 Unassigned Job ${suffix}`;
const serviceAddressLine = "570 Field Evidence Way";
const briefing = `S057 work briefing ${suffix}: replace the failed component and report back.`;
const noteBody = `S057 field note ${suffix}: component replaced, site left clean.`;
const denied = (status) => status === 403 || status === 404;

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
  await signIn(ownerPage, ownerEmail, ownerPassword, "smoke owner");

  const ownerSettings = await api(ownerContext, "GET", "/api/proxy/settings");
  check(
    "ownerIdentityVerified",
    ownerSettings.status === 200 &&
      ownerSettings.body?.currentRole === "owner" &&
      ownerSettings.body?.orgId === expectedOrgId,
    `smoke owner settings assertion failed: HTTP ${ownerSettings.status}, role=${ownerSettings.body?.currentRole ?? "missing"}`,
  );
  report.owner = { identity: masked(ownerEmail), role: ownerSettings.body.currentRole };

  // Resolve the technician fixture before creating any record: the dedicated
  // technician identity must already be an active, assignable member of the
  // smoke organization. Absence is NOT READY, never a substitution.
  const assignable = await api(ownerContext, "GET", "/api/proxy/crew-groups/assignable-members");
  const technicianMember = (Array.isArray(assignable.body) ? assignable.body : []).find(
    (member) => String(member?.email ?? "").toLowerCase() === technicianEmail.toLowerCase(),
  );
  if (assignable.status !== 200 || !technicianMember || technicianMember.role !== "technician" || !uuidPattern.test(technicianMember.userId ?? "")) {
    throw new Error(
      "dedicated S056 technician fixture is not an active assignable technician member of the smoke organization",
    );
  }
  const technicianUserId = technicianMember.userId;
  report.technician = { identity: masked(technicianEmail), role: technicianMember.role, userId: technicianUserId };

  // Pick a conflict-free two-hour span inside the organization's today (or
  // tomorrow) so scheduling the assigned job is deterministic across reruns
  // even when earlier evidence runs left jobs on this technician.
  const summary = await api(ownerContext, "GET", "/api/proxy/jobs/dispatch-summary");
  const todayStart = Date.parse(summary.body?.todayRangeUtc?.start ?? "");
  if (summary.status !== 200 || !Number.isFinite(todayStart)) {
    throw new Error(`dispatch summary assertion failed: HTTP ${summary.status}`);
  }
  const hourMs = 60 * 60 * 1000;
  let windowStart = null;
  for (const dayOffset of [0, 24]) {
    for (let hour = 0; hour <= 21 && windowStart === null; hour += 1) {
      const candidate = todayStart + (dayOffset + hour) * hourMs;
      const probe = await api(
        ownerContext,
        "GET",
        `/api/proxy/schedule/conflicts?technicianId=${technicianUserId}` +
          `&scheduledFrom=${encodeURIComponent(new Date(candidate).toISOString())}` +
          `&scheduledTo=${encodeURIComponent(new Date(candidate + 2 * hourMs).toISOString())}`,
      );
      if (probe.status === 200 && Array.isArray(probe.body?.conflicts) && probe.body.conflicts.length === 0) {
        windowStart = candidate;
      }
    }
    if (windowStart !== null) break;
  }
  if (windowStart === null) {
    throw new Error("no conflict-free two-hour window found for the S057 technician fixture today or tomorrow");
  }
  const at = (hours) => new Date(windowStart + hours * hourMs).toISOString();
  report.window = { start: at(0), scheduledEnd: at(2) };

  // Customer + service address + project through the shipped API proxy
  // contracts, then the assigned job and an unassigned sibling job.
  const customer = await api(ownerContext, "POST", "/api/proxy/customers", {
    name: customerName,
    email: `s057-${suffix}@example.invalid`,
  });
  if (customer.status !== 201 || !uuidPattern.test(customer.body?.id ?? "")) {
    throw new Error(`S057 customer creation failed: HTTP ${customer.status}`);
  }
  const customerId = customer.body.id;

  const address = await api(ownerContext, "POST", `/api/proxy/customers/${customerId}/service-addresses`, {
    label: "S057 jobsite",
    addressLine1: serviceAddressLine,
    city: "Terre Haute",
    state: "IN",
    postalCode: "47802",
    isPrimary: true,
  });
  if (address.status !== 201 || !uuidPattern.test(address.body?.id ?? "")) {
    throw new Error(`S057 service address creation failed: HTTP ${address.status}`);
  }
  const serviceAddressId = address.body.id;

  const project = await api(ownerContext, "POST", "/api/proxy/projects", {
    customerId,
    name: projectName,
    jobType: "S057 certification",
    siteAddress: serviceAddressLine,
    simpleScope: `S057 mobile field execution certification scope ${suffix}`,
  });
  if (project.status !== 201 || !uuidPattern.test(project.body?.id ?? "") || project.body?.customerId !== customerId) {
    throw new Error(`S057 project creation failed: HTTP ${project.status}`);
  }
  const projectId = project.body.id;
  report.records = { customerId, projectId, serviceAddressId };

  const job = await api(ownerContext, "POST", "/api/proxy/jobs", {
    projectId,
    customerId,
    serviceAddressId,
    title: jobTitle,
    description: briefing,
    jobType: "S057 certification",
  });
  if (job.status !== 201 || !uuidPattern.test(job.body?.id ?? "")) {
    throw new Error(`S057 job creation failed: HTTP ${job.status}`);
  }
  const jobId = job.body.id;
  report.records.jobId = jobId;
  report.records.jobNumber = job.body.jobNumber;

  const unassignedJob = await api(ownerContext, "POST", "/api/proxy/jobs", {
    projectId,
    customerId,
    serviceAddressId,
    title: unassignedJobTitle,
    jobType: "S057 certification",
  });
  if (unassignedJob.status !== 201 || !uuidPattern.test(unassignedJob.body?.id ?? "")) {
    throw new Error(`S057 unassigned job creation failed: HTTP ${unassignedJob.status}`);
  }
  const unassignedJobId = unassignedJob.body.id;
  report.records.unassignedJobId = unassignedJobId;

  // Schedule, assign the technician, and dispatch: the job the technician
  // works is dispatched before the field day begins.
  const scheduled = await api(ownerContext, "PUT", `/api/proxy/jobs/${jobId}/schedule`, {
    scheduledStart: at(0),
    scheduledEnd: at(2),
  });
  if (scheduled.status !== 200 || scheduled.body?.status !== "scheduled") {
    throw new Error(`S057 job schedule failed: HTTP ${scheduled.status}`);
  }
  const assignment = await api(ownerContext, "POST", `/api/proxy/jobs/${jobId}/assignments`, {
    userId: technicianUserId,
    assignmentRole: "technician",
    isLead: true,
  });
  if (assignment.status !== 201 || !uuidPattern.test(assignment.body?.id ?? "")) {
    throw new Error(`S057 technician assignment failed: HTTP ${assignment.status}`);
  }
  const assignmentId = assignment.body.id;
  report.records.assignmentId = assignmentId;

  const dispatched = await api(ownerContext, "POST", `/api/proxy/jobs/${jobId}/dispatch`, {});
  check(
    "assignedJobDispatched",
    dispatched.status === 200 &&
      dispatched.body?.status === "dispatched" &&
      dispatched.body?.serviceAddress?.addressLine1 === serviceAddressLine &&
      typeof dispatched.body?.updatedAt === "string",
    `dispatch assertion failed: HTTP ${dispatched.status}`,
  );
  const dispatchedRevision = dispatched.body.updatedAt;

  // Technician boundary: own identity, assigned-only visibility.
  const technicianContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  contexts.push(technicianContext);
  const technicianPage = await technicianContext.newPage();
  await signIn(technicianPage, technicianEmail, technicianPassword, "S057 technician");

  const technicianSettings = await api(technicianContext, "GET", "/api/proxy/settings");
  check(
    "technicianIdentityVerified",
    technicianSettings.status === 200 &&
      technicianSettings.body?.currentRole === "technician" &&
      technicianSettings.body?.orgId === expectedOrgId &&
      technicianSettings.body?.currentUserId === technicianUserId,
    `technician settings assertion failed: HTTP ${technicianSettings.status}, role=${technicianSettings.body?.currentRole ?? "missing"}`,
  );

  const accepted = await api(
    technicianContext,
    "POST",
    `/api/proxy/jobs/${jobId}/assignments/${assignmentId}/accept`,
    {},
  );
  if (accepted.status !== 200 || typeof accepted.body?.acceptedAt !== "string") {
    throw new Error(`assignment accept assertion failed: HTTP ${accepted.status}`);
  }

  const assignedList = await api(
    technicianContext,
    "GET",
    `/api/proxy/jobs?search=${encodeURIComponent(jobTitle)}`,
  );
  const unassignedList = await api(
    technicianContext,
    "GET",
    `/api/proxy/jobs?search=${encodeURIComponent(unassignedJobTitle)}`,
  );
  const unassignedRead = await api(technicianContext, "GET", `/api/proxy/jobs/${unassignedJobId}`);
  check(
    "technicianSeesOnlyAssignedWork",
    assignedList.status === 200 &&
      (assignedList.body?.items ?? []).some((item) => item.id === jobId) &&
      unassignedList.status === 200 &&
      !(unassignedList.body?.items ?? []).some((item) => item.id === unassignedJobId) &&
      denied(unassignedRead.status),
    `technician assignment scoping failed: assigned list HTTP ${assignedList.status}, unassigned list HTTP ${unassignedList.status}, unassigned read HTTP ${unassignedRead.status}`,
  );

  // The Field workspace itself must not render the unassigned job, even via
  // a direct deep link.
  await technicianPage.goto(new URL(`/field?job=${unassignedJobId}`, parsedBaseUrl).toString(), {
    waitUntil: "networkidle",
    timeout: 60_000,
  });
  const unassignedFieldText = (await technicianPage.locator("body").innerText()).trim();
  check(
    "unassignedFieldWorkspaceHidden",
    !unassignedFieldText.includes(unassignedJobTitle) &&
      /couldn't load this job|no assigned jobs/i.test(unassignedFieldText),
    "Field workspace rendered the unassigned job for the technician",
  );

  // Readable job context at the retained widths: title, customer, project,
  // service address, briefing, and the next permitted action.
  const contextTexts = [jobTitle, customerName, projectName, serviceAddressLine, briefing, "Start travel"];
  for (const viewport of evidenceViewports) {
    await technicianPage.goto(new URL(`/field?job=${jobId}`, parsedBaseUrl).toString(), {
      waitUntil: "networkidle",
      timeout: 60_000,
    });
    await captureSurface(technicianPage, viewport, "09c", "s057-field-assigned", contextTexts);
    checks[`fieldContextReadable${viewport.name}`] = true;
  }

  // Ineligible actions from dispatched are refused 409 and leave the job
  // exactly as dispatched.
  const ineligible = [];
  for (const action of ["arrive", "pause", "resume", "complete"]) {
    const attempt = await api(technicianContext, "POST", `/api/proxy/jobs/${jobId}/${action}`, {
      reason: "S057 ineligible-state probe",
    });
    ineligible.push(`${action}:${attempt.status}`);
  }
  const afterIneligible = await api(technicianContext, "GET", `/api/proxy/jobs/${jobId}`);
  check(
    "ineligibleActionsRefusedFromDispatched",
    ineligible.every((entry) => entry.endsWith(":409")) &&
      afterIneligible.status === 200 &&
      afterIneligible.body?.status === "dispatched",
    `ineligible actions from dispatched were not all refused 409 (${ineligible.join(", ")}); status=${afterIneligible.body?.status ?? "missing"}`,
  );

  // Permitted lifecycle actions are driven through the shipped Field UI at
  // the acceptance widths (390: start travel, pause, complete; 768: arrive,
  // resume), with API reads verifying each persisted state. API probes below
  // keep covering refusal, retry, and scoping contracts.
  const viewport390 = evidenceViewports.find((viewport) => viewport.name === "390");
  const viewport768 = evidenceViewports.find((viewport) => viewport.name === "768");

  // Start travel from dispatched through the 390px Field UI, then prove a
  // repeat and a stale-revision write both fail closed without moving it.
  await uiFieldAction(technicianPage, viewport390, jobId, "Start travel");
  const traveling = await api(technicianContext, "GET", `/api/proxy/jobs/${jobId}`);
  check(
    "startTravelSucceeds",
    traveling.status === 200 && traveling.body?.status === "traveling",
    `start-travel assertion failed: HTTP ${traveling.status}, status=${traveling.body?.status ?? "missing"}`,
  );

  const repeatedTravel = await api(technicianContext, "POST", `/api/proxy/jobs/${jobId}/start-travel`, {});
  const afterRepeat = await api(technicianContext, "GET", `/api/proxy/jobs/${jobId}`);
  check(
    "repeatedStartTravelRefused409",
    repeatedTravel.status === 409 && afterRepeat.body?.status === "traveling",
    `repeated start-travel returned HTTP ${repeatedTravel.status}, expected 409 with status traveling`,
  );

  const staleArrive = await api(technicianContext, "POST", `/api/proxy/jobs/${jobId}/arrive`, {
    expectedUpdatedAt: dispatchedRevision,
  });
  const afterStale = await api(technicianContext, "GET", `/api/proxy/jobs/${jobId}`);
  check(
    "staleRevisionRefused409",
    staleArrive.status === 409 && afterStale.body?.status === "traveling",
    `stale-revision arrive returned HTTP ${staleArrive.status}, expected 409 with status traveling`,
  );

  await uiFieldAction(technicianPage, viewport768, jobId, "Arrived");
  const arrived = await api(technicianContext, "GET", `/api/proxy/jobs/${jobId}`);
  check(
    "arriveSucceeds",
    arrived.status === 200 && arrived.body?.status === "on_site" && typeof arrived.body?.actualStart === "string",
    `arrive assertion failed: HTTP ${arrived.status}, status=${arrived.body?.status ?? "missing"}`,
  );

  const pauseNoReason = await api(technicianContext, "POST", `/api/proxy/jobs/${jobId}/pause`, {});
  const afterPauseNoReason = await api(technicianContext, "GET", `/api/proxy/jobs/${jobId}`);
  check(
    "pauseWithoutReasonRefused400",
    pauseNoReason.status === 400 && afterPauseNoReason.body?.status === "on_site",
    `pause without reason returned HTTP ${pauseNoReason.status}, expected 400 with status on_site`,
  );

  // Browser-driven refused action at 390px: pausing without a reason in the
  // Field UI renders a visible alert and leaves the job on site.
  await technicianPage.setViewportSize({ width: viewport390.width, height: viewport390.height });
  await technicianPage.goto(new URL(`/field?job=${jobId}`, parsedBaseUrl).toString(), {
    waitUntil: "networkidle",
    timeout: 60_000,
  });
  await technicianPage.getByRole("button", { name: "Pause work", exact: true }).click();
  // Next.js also renders an empty route-announcer alert
  // (#__next-route-announcer__), which a bare [role="alert"]:visible
  // .first() matches ahead of the product alert (run 50679405560).
  // Match only the explicit pause-refusal copy, as s052 does.
  const pauseAlert = technicianPage.getByRole("alert").filter({
    hasText: /^Add a reason before pausing the job\.$/,
  });
  await pauseAlert.waitFor({ state: "visible", timeout: 30_000 });
  const pauseAlertText = (await pauseAlert.innerText()).trim();
  const afterUiPauseRefusal = await api(technicianContext, "GET", `/api/proxy/jobs/${jobId}`);
  check(
    "fieldUiRefusedActionVisible",
    /add a reason before pausing/i.test(pauseAlertText) && afterUiPauseRefusal.body?.status === "on_site",
    `UI pause refusal was not visible or moved the job: alert="${pauseAlertText}", status=${afterUiPauseRefusal.body?.status ?? "missing"}`,
  );

  // Field note through the 390px Field UI; it must persist and be
  // attributable to the technician through both the notes endpoint and the
  // job detail payload the Field workspace reads.
  await technicianPage.getByLabel("Job note", { exact: true }).fill(noteBody);
  await technicianPage.getByRole("button", { name: "Add note", exact: true }).click();
  await technicianPage.waitForURL(/\/field\?job=[^&]+&updated=1/, { timeout: 60_000 });
  await technicianPage.waitForLoadState("networkidle");
  const notesList = await api(technicianContext, "GET", `/api/proxy/jobs/${jobId}/notes`);
  const note = (Array.isArray(notesList.body) ? notesList.body : []).find((entry) => entry.body === noteBody);
  const detailWithNote = await api(technicianContext, "GET", `/api/proxy/jobs/${jobId}`);
  check(
    "fieldNotePersistsAttributable",
    notesList.status === 200 &&
      Boolean(note) &&
      uuidPattern.test(note.id ?? "") &&
      note.authorUserId === technicianUserId &&
      (detailWithNote.body?.notes ?? []).some(
        (entry) => entry.id === note.id && entry.authorUserId === technicianUserId,
      ),
    `field note assertion failed: list HTTP ${notesList.status}`,
  );
  report.records.noteId = note.id;

  // Pause with a reason through the 390px Field UI.
  await technicianPage.goto(new URL(`/field?job=${jobId}`, parsedBaseUrl).toString(), {
    waitUntil: "networkidle",
    timeout: 60_000,
  });
  await technicianPage.getByLabel("Pause reason", { exact: true }).fill("S057 certification pause: waiting on a part");
  await technicianPage.getByRole("button", { name: "Pause work", exact: true }).click();
  await technicianPage.waitForURL(/\/field\?job=[^&]+&updated=1/, { timeout: 60_000 });
  await technicianPage.waitForLoadState("networkidle");
  const paused = await api(technicianContext, "GET", `/api/proxy/jobs/${jobId}`);
  check(
    "pauseSucceeds",
    paused.status === 200 && paused.body?.status === "paused",
    `pause assertion failed: HTTP ${paused.status}, status=${paused.body?.status ?? "missing"}`,
  );

  const completeFromPaused = await api(technicianContext, "POST", `/api/proxy/jobs/${jobId}/complete`, {});
  const afterCompleteFromPaused = await api(technicianContext, "GET", `/api/proxy/jobs/${jobId}`);
  check(
    "completeFromPausedRefused409",
    completeFromPaused.status === 409 && afterCompleteFromPaused.body?.status === "paused",
    `complete from paused returned HTTP ${completeFromPaused.status}, expected 409 with status paused`,
  );

  await uiFieldAction(technicianPage, viewport768, jobId, "Resume work");
  const resumed = await api(technicianContext, "GET", `/api/proxy/jobs/${jobId}`);
  check(
    "resumeSucceeds",
    resumed.status === 200 && resumed.body?.status === "on_site",
    `resume assertion failed: HTTP ${resumed.status}, status=${resumed.body?.status ?? "missing"}`,
  );
  checks.fieldUiLifecycle768 = true;

  await uiFieldAction(technicianPage, viewport390, jobId, "Complete job");
  const completed = await api(technicianContext, "GET", `/api/proxy/jobs/${jobId}`);
  check(
    "completeSucceeds",
    completed.status === 200 &&
      completed.body?.status === "completed" &&
      completed.body?.completedById === technicianUserId &&
      typeof completed.body?.completedAt === "string" &&
      typeof completed.body?.actualEnd === "string",
    `complete assertion failed: HTTP ${completed.status}, status=${completed.body?.status ?? "missing"}`,
  );
  checks.fieldUiLifecycle390 = true;

  const repeatedComplete = await api(technicianContext, "POST", `/api/proxy/jobs/${jobId}/complete`, {});
  const afterRepeatedComplete = await api(technicianContext, "GET", `/api/proxy/jobs/${jobId}`);
  check(
    "repeatedCompleteRefused409",
    repeatedComplete.status === 409 &&
      afterRepeatedComplete.body?.status === "completed" &&
      afterRepeatedComplete.body?.completedAt === completed.body.completedAt,
    `repeated complete returned HTTP ${repeatedComplete.status}, expected 409 with the original completion intact`,
  );

  // Audit: exactly one activity event per field transition, each attributed
  // to the technician with previous/new status metadata. The refused
  // repeats above must not have duplicated any event.
  const ownerDetail = await api(ownerContext, "GET", `/api/proxy/jobs/${jobId}`);
  const activity = ownerDetail.body?.recentActivity ?? [];
  const expectedEvents = [
    ["job.travel_started", "dispatched", "traveling"],
    ["job.arrived", "traveling", "on_site"],
    ["job.paused", "on_site", "paused"],
    ["job.resumed", "paused", "on_site"],
    ["job.completed", "on_site", "completed"],
  ];
  check(
    "auditEventsRecordedPerTransition",
    ownerDetail.status === 200 &&
      expectedEvents.every(([eventType, previousStatus, newStatus]) => {
        const matches = activity.filter((entry) => entry.eventType === eventType);
        return (
          matches.length === 1 &&
          matches[0].actorUserId === technicianUserId &&
          matches[0].metadata?.previousStatus === previousStatus &&
          matches[0].metadata?.newStatus === newStatus
        );
      }),
    "audit activity did not carry exactly one technician-attributed event per field transition",
  );

  // Assignment scoping, mutation side: the unassigned sibling job is
  // non-actionable for the technician through every field route.
  const unassignedTravel = await api(technicianContext, "POST", `/api/proxy/jobs/${unassignedJobId}/start-travel`, {});
  const unassignedNote = await api(technicianContext, "POST", `/api/proxy/jobs/${unassignedJobId}/notes`, {
    body: "S057 unassigned note probe",
  });
  const unassignedNotes = await api(technicianContext, "GET", `/api/proxy/jobs/${unassignedJobId}/notes`);
  check(
    "unassignedJobNonActionable",
    denied(unassignedTravel.status) && denied(unassignedNote.status) && denied(unassignedNotes.status),
    `unassigned job was actionable: start-travel HTTP ${unassignedTravel.status}, note HTTP ${unassignedNote.status}, notes HTTP ${unassignedNotes.status}`,
  );

  // Cross-tenant: the foreign job fixture is invisible and non-actionable
  // for both the technician and the smoke owner.
  const foreignTechRead = await api(technicianContext, "GET", `/api/proxy/jobs/${foreignJobId}`);
  const foreignTechTravel = await api(technicianContext, "POST", `/api/proxy/jobs/${foreignJobId}/start-travel`, {});
  const foreignTechNote = await api(technicianContext, "POST", `/api/proxy/jobs/${foreignJobId}/notes`, {
    body: "S057 foreign note probe",
  });
  const foreignOwnerRead = await api(ownerContext, "GET", `/api/proxy/jobs/${foreignJobId}`);
  check(
    "foreignJobInvisibleNonActionable",
    denied(foreignTechRead.status) &&
      denied(foreignTechTravel.status) &&
      denied(foreignTechNote.status) &&
      denied(foreignOwnerRead.status),
    `foreign job was reachable: technician read HTTP ${foreignTechRead.status}, start-travel HTTP ${foreignTechTravel.status}, note HTTP ${foreignTechNote.status}, owner read HTTP ${foreignOwnerRead.status}`,
  );

  // Role separation, technician side: office/manager mutations stay 403
  // even on the technician's own assigned job.
  const techSchedule = await api(technicianContext, "PUT", `/api/proxy/jobs/${jobId}/schedule`, {
    scheduledStart: at(0),
    scheduledEnd: at(2),
  });
  const techDispatch = await api(technicianContext, "POST", `/api/proxy/jobs/${jobId}/dispatch`, {});
  const techCancel = await api(technicianContext, "POST", `/api/proxy/jobs/${jobId}/cancel`, {
    reason: "S057 technician cancel probe",
  });
  const techReopen = await api(technicianContext, "POST", `/api/proxy/jobs/${jobId}/reopen`, {});
  const techAssign = await api(technicianContext, "POST", `/api/proxy/jobs/${jobId}/assignments`, {
    userId: technicianUserId,
    assignmentRole: "technician",
  });
  check(
    "technicianManagerActionsForbidden403",
    [techSchedule, techDispatch, techCancel, techReopen, techAssign].every((entry) => entry.status === 403),
    `technician manager-action boundary failed: schedule HTTP ${techSchedule.status}, dispatch HTTP ${techDispatch.status}, cancel HTTP ${techCancel.status}, reopen HTTP ${techReopen.status}, assign HTTP ${techAssign.status}`,
  );

  // Role separation, owner side: the owner sees all work in the org,
  // including the unassigned job and the technician's field note.
  const ownerUnassigned = await api(ownerContext, "GET", `/api/proxy/jobs/${unassignedJobId}`);
  // `note` is the notes-list entry itself, so its id is note.id; its body
  // field is the note text string (reading an id off that string was
  // always undefined and failed this check on run 50682046113 despite
  // the owner read returning 200).
  const ownerSeesNote = (ownerDetail.body?.notes ?? []).some(
    (entry) => entry.id === note.id && entry.authorUserId === technicianUserId,
  );
  check(
    "ownerSeesAllWorkAndNote",
    ownerUnassigned.status === 200 && ownerUnassigned.body?.id === unassignedJobId && ownerSeesNote,
    `owner visibility assertion failed: unassigned read HTTP ${ownerUnassigned.status}, owner detail HTTP ${ownerDetail.status}, ownerSeesNote=${ownerSeesNote}`,
  );

  // Completed Field context at the acceptance widths.
  for (const viewport of evidenceViewports.filter((entry) => ["390", "768"].includes(entry.name))) {
    await technicianPage.goto(new URL(`/field?job=${jobId}`, parsedBaseUrl).toString(), {
      waitUntil: "networkidle",
      timeout: 60_000,
    });
    // The completion section's eyebrow label is CSS-uppercased, so
    // innerText carries it in all caps and a case-sensitive title-case
    // expectation can never match (run 50684433017, job title present,
    // 28/30). Assert the sentence-case line from the same
    // completed-only section instead.
    await captureSurface(technicianPage, viewport, "09d", "s057-field-completed", [
      jobTitle,
      "Field work is complete.",
      noteBody,
    ]);
    checks[`fieldCompletedContext${viewport.name}`] = true;
  }

  const missing = Object.entries(checks).filter(([, passed]) => passed !== true).map(([name]) => name);
  if (missing.length > 0) {
    throw new Error(`S057 checks did not all pass: ${missing.join(", ")}`);
  }
  report.result = "PASS";
} catch (error) {
  failure = new Error(safeEvidenceError(error));
  report.error = safeEvidenceError(error);
} finally {
  for (const context of contexts) await context.close().catch(() => {});
  await browser.close().catch(() => {});
  await fs.writeFile(path.join(outDir, "s057-field-report.json"), `${JSON.stringify(report, null, 2)}\n`);
}

if (failure) {
  console.error(`::error::[s057-field-evidence] ${failure.message}`);
  process.exit(1);
}
console.log("S057 field evidence PASS — assigned-only mobile field day, lifecycle, notes, retry safety, audit, and role separation verified");
