import { betaBrowserLaunchOptions, safeEvidenceError } from "./lib/browser-runtime.mjs";
// S056 — certify project-to-job scheduling and dispatch end to end using the
// smoke owner identity plus a dedicated synthetic technician fixture:
// job creation from a project with its service address, schedule, technician
// assignment, deterministic conflict preview, conflicting-schedule refusal,
// reschedule persistence, dispatch visibility in Dispatch and in the
// technician's Field view, accept/decline, owner-versus-technician permission
// boundaries, and cross-tenant denial for a foreign job fixture.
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
const technicianEmail = process.env.BETA_S056_TECHNICIAN_EMAIL;
const technicianPassword = process.env.BETA_S056_TECHNICIAN_PASSWORD;
const foreignJobId = process.env.BETA_FOREIGN_JOB_ID;
const expectedOrg = process.env.BETA_SMOKE_ORG_LABEL;
const expectedOrgId = process.env.BETA_SMOKE_ORG_ID;
const runId = process.env.BETA_RUN_ID;
const allowMutations = process.env.BETA_ALLOW_MUTATIONS === "true";
const outDir = process.env.BETA_EVIDENCE_DIR || "../artifacts/beta-evidence";
const requiredViewportNames = ["1440", "768", "390"];
const evidenceViewports = VIEWPORTS.filter((viewport) => requiredViewportNames.includes(viewport.name));
const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

function fail(message) {
  console.error(`::error::[s056-dispatch-evidence] ${message}`);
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
  if (!value) fail(`${name} is required for S056 dispatch evidence.`);
}
if (!uuidPattern.test(foreignJobId)) {
  fail("BETA_FOREIGN_JOB_ID must identify a known foreign job fixture before S056 capture.");
}
if (!allowMutations) fail("BETA_ALLOW_MUTATIONS=true is required for S056 dispatch evidence.");
if (evidenceViewports.length !== requiredViewportNames.length) {
  fail("Required S056 evidence viewports 1440/768/390 are not available in the canonical viewport set.");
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
  customerProjectAddressCreated: false,
  jobCreatedWithServiceAddress: false,
  jobScheduled: false,
  technicianAssigned: false,
  conflictPreviewOverlap: false,
  conflictPreviewAdjacentClear: false,
  conflictingScheduleRefused409: false,
  assignmentAccepted: false,
  assignmentDeclined: false,
  technicianScheduleMutationForbidden403: false,
  technicianUnassignedJobHidden: false,
  reschedulePersisted: false,
  jobDispatched: false,
  dispatchPageContainsJob: false,
  fieldViewContainsJob: false,
  foreignJobReadDenied: false,
  foreignJobScheduleDenied: false,
  foreignJobAssignDenied: false,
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
    await page.goto(new URL("/login", parsedBaseUrl).toString(), { waitUntil: "networkidle", timeout: 60_000 });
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

async function captureSurface(page, viewport, sequence, checkpointName, expectedText) {
  await page.setViewportSize({ width: viewport.width, height: viewport.height });
  await page.waitForLoadState("networkidle");
  const bodyText = (await page.locator("body").innerText()).trim();
  if (!bodyText.includes(expectedText)) {
    throw new Error(`${checkpointName} at ${viewport.name}px does not contain the dispatched job`);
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
  await page.screenshot({ path: path.join(screenshotDir, file), fullPage: false });
  report.screenshots.push({ viewport: viewport.name, checkpoint: checkpointName, file });
}

const suffix = String(runId).replace(/[^a-zA-Z0-9-]/g, "-");
const customerName = `S056 Dispatch Customer ${suffix}`;
const projectName = `S056 Dispatch Project ${suffix}`;
const jobTitle = `S056 Dispatch Job ${suffix}`;
const secondJobTitle = `S056 Conflict Job ${suffix}`;
const serviceAddressLine = "560 Dispatch Evidence Way";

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

  // Pick a conflict-free six-hour span inside the organization's today (or
  // tomorrow if today is fully booked for this technician) so the overlap,
  // adjacent, and reschedule assertions are deterministic across reruns:
  // job T..T+2, adjacent preview T+2..T+4, reschedule target T+4..T+6.
  const summary = await api(ownerContext, "GET", "/api/proxy/jobs/dispatch-summary");
  const todayStart = Date.parse(summary.body?.todayRangeUtc?.start ?? "");
  if (summary.status !== 200 || !Number.isFinite(todayStart)) {
    throw new Error(`dispatch summary assertion failed: HTTP ${summary.status}`);
  }
  const hourMs = 60 * 60 * 1000;
  let windowStart = null;
  for (const dayOffset of [0, 24]) {
    for (let hour = 0; hour <= 17 && windowStart === null; hour += 1) {
      const candidate = todayStart + (dayOffset + hour) * hourMs;
      const probe = await api(
        ownerContext,
        "GET",
        `/api/proxy/schedule/conflicts?technicianId=${technicianUserId}` +
          `&scheduledFrom=${encodeURIComponent(new Date(candidate).toISOString())}` +
          `&scheduledTo=${encodeURIComponent(new Date(candidate + 6 * hourMs).toISOString())}`,
      );
      if (probe.status === 200 && Array.isArray(probe.body?.conflicts) && probe.body.conflicts.length === 0) {
        windowStart = candidate;
      }
    }
    if (windowStart !== null) break;
  }
  if (windowStart === null) {
    throw new Error("no conflict-free six-hour window found for the S056 technician fixture today or tomorrow");
  }
  const at = (hours) => new Date(windowStart + hours * hourMs).toISOString();
  report.window = { start: at(0), scheduledEnd: at(2), rescheduledStart: at(4), rescheduledEnd: at(6) };

  // Customer + service address + project through the shipped API proxy
  // contracts (crm.controller customer/serviceAddress schemas,
  // projects.controller project schema).
  const customer = await api(ownerContext, "POST", "/api/proxy/customers", {
    name: customerName,
    email: `s056-${suffix}@example.invalid`,
  });
  if (customer.status !== 201 || !uuidPattern.test(customer.body?.id ?? "")) {
    throw new Error(`S056 customer creation failed: HTTP ${customer.status}`);
  }
  const customerId = customer.body.id;

  const address = await api(ownerContext, "POST", `/api/proxy/customers/${customerId}/service-addresses`, {
    label: "S056 jobsite",
    addressLine1: serviceAddressLine,
    city: "Terre Haute",
    state: "IN",
    postalCode: "47802",
    isPrimary: true,
  });
  if (address.status !== 201 || !uuidPattern.test(address.body?.id ?? "")) {
    throw new Error(`S056 service address creation failed: HTTP ${address.status}`);
  }
  const serviceAddressId = address.body.id;

  const project = await api(ownerContext, "POST", "/api/proxy/projects", {
    customerId,
    name: projectName,
    jobType: "S056 certification",
    siteAddress: serviceAddressLine,
    simpleScope: `S056 scheduling and dispatch certification scope ${suffix}`,
  });
  if (project.status !== 201 || !uuidPattern.test(project.body?.id ?? "") || project.body?.customerId !== customerId) {
    throw new Error(`S056 project creation failed: HTTP ${project.status}`);
  }
  const projectId = project.body.id;
  checks.customerProjectAddressCreated = true;
  report.records = { customerId, projectId, serviceAddressId };

  // Job creation from the project carries the exact service address.
  const job = await api(ownerContext, "POST", "/api/proxy/jobs", {
    projectId,
    customerId,
    serviceAddressId,
    title: jobTitle,
    jobType: "S056 certification",
  });
  if (job.status !== 201 || !uuidPattern.test(job.body?.id ?? "")) {
    throw new Error(`S056 job creation failed: HTTP ${job.status}`);
  }
  const jobId = job.body.id;
  const jobNumber = job.body.jobNumber;
  check(
    "jobCreatedWithServiceAddress",
    job.body.projectId === projectId &&
      job.body.customerId === customerId &&
      job.body.serviceAddressId === serviceAddressId &&
      job.body.serviceAddress?.addressLine1 === serviceAddressLine &&
      job.body.status === "unscheduled",
    "created job did not persist project/customer/service-address context",
  );
  report.records.jobId = jobId;
  report.records.jobNumber = jobNumber;

  const secondJob = await api(ownerContext, "POST", "/api/proxy/jobs", {
    projectId,
    customerId,
    serviceAddressId,
    title: secondJobTitle,
    jobType: "S056 certification",
  });
  if (secondJob.status !== 201 || !uuidPattern.test(secondJob.body?.id ?? "")) {
    throw new Error(`S056 second job creation failed: HTTP ${secondJob.status}`);
  }
  const secondJobId = secondJob.body.id;
  report.records.secondJobId = secondJobId;

  // Schedule, then assign the technician.
  const scheduled = await api(ownerContext, "PUT", `/api/proxy/jobs/${jobId}/schedule`, {
    scheduledStart: at(0),
    scheduledEnd: at(2),
  });
  check(
    "jobScheduled",
    scheduled.status === 200 &&
      scheduled.body?.status === "scheduled" &&
      Date.parse(scheduled.body?.scheduledStart ?? "") === windowStart &&
      Date.parse(scheduled.body?.scheduledEnd ?? "") === windowStart + 2 * hourMs,
    `job schedule assertion failed: HTTP ${scheduled.status}`,
  );

  const assignment = await api(ownerContext, "POST", `/api/proxy/jobs/${jobId}/assignments`, {
    userId: technicianUserId,
    assignmentRole: "technician",
    isLead: true,
  });
  check(
    "technicianAssigned",
    assignment.status === 201 &&
      uuidPattern.test(assignment.body?.id ?? "") &&
      assignment.body?.userId === technicianUserId &&
      assignment.body?.acceptedAt === null &&
      assignment.body?.declinedAt === null,
    `technician assignment assertion failed: HTTP ${assignment.status}`,
  );
  const assignmentId = assignment.body.id;
  report.records.assignmentId = assignmentId;

  // Deterministic conflict preview: an overlapping window reports this job,
  // the exactly-adjacent window reports no conflict for this technician.
  const overlap = await api(
    ownerContext,
    "GET",
    `/api/proxy/schedule/conflicts?technicianId=${technicianUserId}` +
      `&scheduledFrom=${encodeURIComponent(at(1))}&scheduledTo=${encodeURIComponent(at(3))}`,
  );
  check(
    "conflictPreviewOverlap",
    overlap.status === 200 &&
      (overlap.body?.conflicts ?? []).some(
        (conflict) => conflict.conflictingJobId === jobId && conflict.technicianId === technicianUserId,
      ),
    `overlapping conflict preview did not report the scheduled job: HTTP ${overlap.status}`,
  );
  const adjacent = await api(
    ownerContext,
    "GET",
    `/api/proxy/schedule/conflicts?technicianId=${technicianUserId}` +
      `&scheduledFrom=${encodeURIComponent(at(2))}&scheduledTo=${encodeURIComponent(at(4))}`,
  );
  check(
    "conflictPreviewAdjacentClear",
    adjacent.status === 200 && Array.isArray(adjacent.body?.conflicts) && adjacent.body.conflicts.length === 0,
    `adjacent conflict preview was not clear: HTTP ${adjacent.status}`,
  );

  // Technician boundary: own identity, Field visibility of the assigned job,
  // invisibility of the unassigned second job, accept, and a refused
  // schedule mutation (technicians are not dispatch managers).
  const technicianContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  contexts.push(technicianContext);
  const technicianPage = await technicianContext.newPage();
  await signIn(technicianPage, technicianEmail, technicianPassword, "S056 technician");

  const technicianSettings = await api(technicianContext, "GET", "/api/proxy/settings");
  check(
    "technicianIdentityVerified",
    technicianSettings.status === 200 &&
      technicianSettings.body?.currentRole === "technician" &&
      technicianSettings.body?.orgId === expectedOrgId &&
      technicianSettings.body?.currentUserId === technicianUserId,
    `technician settings assertion failed: HTTP ${technicianSettings.status}, role=${technicianSettings.body?.currentRole ?? "missing"}`,
  );

  const unassignedRead = await api(technicianContext, "GET", `/api/proxy/jobs/${secondJobId}`);
  const unassignedList = await api(
    technicianContext,
    "GET",
    `/api/proxy/jobs?search=${encodeURIComponent(secondJobTitle)}`,
  );
  check(
    "technicianUnassignedJobHidden",
    (unassignedRead.status === 403 || unassignedRead.status === 404) &&
      unassignedList.status === 200 &&
      !(unassignedList.body?.items ?? []).some((item) => item.id === secondJobId),
    `technician could see the unassigned second job: read HTTP ${unassignedRead.status}, list HTTP ${unassignedList.status}`,
  );

  const accepted = await api(
    technicianContext,
    "POST",
    `/api/proxy/jobs/${jobId}/assignments/${assignmentId}/accept`,
    {},
  );
  check(
    "assignmentAccepted",
    accepted.status === 200 && typeof accepted.body?.acceptedAt === "string" && accepted.body?.declinedAt === null,
    `assignment accept assertion failed: HTTP ${accepted.status}`,
  );

  const technicianSchedule = await api(technicianContext, "PUT", `/api/proxy/jobs/${jobId}/schedule`, {
    scheduledStart: at(4),
    scheduledEnd: at(6),
  });
  check(
    "technicianScheduleMutationForbidden403",
    technicianSchedule.status === 403,
    `technician schedule mutation returned HTTP ${technicianSchedule.status}, expected 403`,
  );

  // Scheduling the second job into the technician's occupied window is a
  // deterministic 409, never a silent overlap or override.
  const secondAssignment = await api(ownerContext, "POST", `/api/proxy/jobs/${secondJobId}/assignments`, {
    userId: technicianUserId,
    assignmentRole: "technician",
  });
  if (secondAssignment.status !== 201 || !uuidPattern.test(secondAssignment.body?.id ?? "")) {
    throw new Error(`second job technician assignment failed: HTTP ${secondAssignment.status}`);
  }
  const secondAssignmentId = secondAssignment.body.id;
  report.records.secondAssignmentId = secondAssignmentId;

  const conflicting = await api(ownerContext, "PUT", `/api/proxy/jobs/${secondJobId}/schedule`, {
    scheduledStart: at(1),
    scheduledEnd: at(3),
  });
  const secondAfterConflict = await api(ownerContext, "GET", `/api/proxy/jobs/${secondJobId}`);
  check(
    "conflictingScheduleRefused409",
    conflicting.status === 409 &&
      secondAfterConflict.status === 200 &&
      secondAfterConflict.body?.status === "unscheduled" &&
      secondAfterConflict.body?.scheduledStart === null,
    `conflicting schedule returned HTTP ${conflicting.status}, expected 409 with the job left unscheduled`,
  );

  // Decline path: the technician declines the second assignment and loses
  // visibility of that job again.
  const declined = await api(
    technicianContext,
    "POST",
    `/api/proxy/jobs/${secondJobId}/assignments/${secondAssignmentId}/decline`,
    { reason: "S056 certification decline" },
  );
  const declinedRead = await api(technicianContext, "GET", `/api/proxy/jobs/${secondJobId}`);
  check(
    "assignmentDeclined",
    declined.status === 200 &&
      typeof declined.body?.declinedAt === "string" &&
      (declinedRead.status === 403 || declinedRead.status === 404),
    `assignment decline assertion failed: HTTP ${declined.status}, re-read HTTP ${declinedRead.status}`,
  );

  // Reschedule persists across a fresh authenticated read.
  const rescheduled = await api(ownerContext, "POST", `/api/proxy/jobs/${jobId}/reschedule`, {
    scheduledStart: at(4),
    scheduledEnd: at(6),
  });
  const reread = await api(ownerContext, "GET", `/api/proxy/jobs/${jobId}`);
  check(
    "reschedulePersisted",
    rescheduled.status === 200 &&
      reread.status === 200 &&
      reread.body?.status === "scheduled" &&
      Date.parse(reread.body?.scheduledStart ?? "") === windowStart + 4 * hourMs &&
      Date.parse(reread.body?.scheduledEnd ?? "") === windowStart + 6 * hourMs &&
      reread.body?.serviceAddressId === serviceAddressId,
    `reschedule persistence assertion failed: HTTP ${rescheduled.status}/${reread.status}`,
  );

  const dispatched = await api(ownerContext, "POST", `/api/proxy/jobs/${jobId}/dispatch`, {});
  const scheduleList = await api(
    ownerContext,
    "GET",
    `/api/proxy/schedule?technicianId=${technicianUserId}` +
      `&scheduledFrom=${encodeURIComponent(at(4))}&scheduledTo=${encodeURIComponent(at(6))}`,
  );
  check(
    "jobDispatched",
    dispatched.status === 200 &&
      dispatched.body?.status === "dispatched" &&
      scheduleList.status === 200 &&
      (scheduleList.body?.items ?? []).some((item) => item.id === jobId && item.status === "dispatched"),
    `dispatch assertion failed: HTTP ${dispatched.status}, schedule list HTTP ${scheduleList.status}`,
  );

  // Cross-tenant denial: the foreign job fixture is unreachable for read,
  // schedule, and assignment through the authenticated proxy.
  const foreignRead = await api(ownerContext, "GET", `/api/proxy/jobs/${foreignJobId}`);
  check(
    "foreignJobReadDenied",
    foreignRead.status === 403 || foreignRead.status === 404,
    `foreign job read returned HTTP ${foreignRead.status}, expected 403/404`,
  );
  const foreignSchedule = await api(ownerContext, "PUT", `/api/proxy/jobs/${foreignJobId}/schedule`, {
    scheduledStart: at(4),
    scheduledEnd: at(6),
  });
  check(
    "foreignJobScheduleDenied",
    foreignSchedule.status === 403 || foreignSchedule.status === 404,
    `foreign job schedule returned HTTP ${foreignSchedule.status}, expected 403/404`,
  );
  const foreignAssign = await api(ownerContext, "POST", `/api/proxy/jobs/${foreignJobId}/assignments`, {
    userId: technicianUserId,
    assignmentRole: "technician",
  });
  check(
    "foreignJobAssignDenied",
    foreignAssign.status === 403 || foreignAssign.status === 404,
    `foreign job assignment returned HTTP ${foreignAssign.status}, expected 403/404`,
  );

  // Dispatch visibility for the owner/dispatcher at the retained viewports.
  // The queue search pins the exact run-scoped job regardless of which day
  // the conflict-free window landed on.
  for (const viewport of evidenceViewports) {
    await ownerPage.goto(
      new URL(`/dispatch?view=all&q=${encodeURIComponent(jobTitle)}`, parsedBaseUrl).toString(),
      { waitUntil: "networkidle", timeout: 60_000 },
    );
    await captureSurface(ownerPage, viewport, "09a", "s056-dispatch", jobTitle);
  }
  checks.dispatchPageContainsJob = true;

  // Field visibility for the assigned technician at the same viewports. The
  // job deep link selects the assigned job even when the conflict-free
  // window fell on tomorrow rather than the org's today.
  for (const viewport of evidenceViewports) {
    await technicianPage.goto(new URL(`/field?job=${jobId}`, parsedBaseUrl).toString(), {
      waitUntil: "networkidle",
      timeout: 60_000,
    });
    await captureSurface(technicianPage, viewport, "09b", "s056-field", jobTitle);
  }
  checks.fieldViewContainsJob = true;

  const missing = Object.entries(checks).filter(([, passed]) => passed !== true).map(([name]) => name);
  if (missing.length > 0) {
    throw new Error(`S056 checks did not all pass: ${missing.join(", ")}`);
  }
  report.result = "PASS";
} catch (error) {
  failure = new Error(safeEvidenceError(error));
  report.error = safeEvidenceError(error);
} finally {
  for (const context of contexts) await context.close().catch(() => {});
  await browser.close().catch(() => {});
  await fs.writeFile(path.join(outDir, "s056-dispatch-report.json"), `${JSON.stringify(report, null, 2)}\n`);
}

if (failure) {
  console.error(`::error::[s056-dispatch-evidence] ${failure.message}`);
  process.exit(1);
}
console.log("S056 dispatch evidence PASS — scheduling, conflicts, dispatch, Field visibility, and tenant denial verified");
