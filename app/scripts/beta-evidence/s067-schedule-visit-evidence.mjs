import { betaBrowserLaunchOptions, safeEvidenceError } from "./lib/browser-runtime.mjs";
// S067 — certify scheduling calendar and Site Visit continuity over the
// already-shipped contracts, reusing the S056 dispatch fixture chain
// (synthetic technician + foreign-tenant job, no new secret): create,
// schedule, and reschedule share the canonical Job time/conflict rules
// (a conflicting move is refused and leaves the Job untouched), the
// scheduled Job renders in Dispatch Day and Week and on the Project,
// linked Site Visit capture opened from the Project Job context forwards
// jobId through Finish Visit and persists it, the Project history labels
// the linked Job, project-only intake is preserved without Job context,
// invalid/foreign Job context is refused before it can link a visit,
// and Today/Dispatch/Project/Field surfaces refresh consistently after
// the capture. Date seeding is relative to the organization's today
// (dispatch-summary range, America/Indianapolis org timezone) so Day
// view assertions do not flake at midnight boundaries. This script
// never persists storage state and never logs credentials.

import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { assertApprovedRcUrl } from "./lib/rc-target.mjs";
import { waitForSiteVisitByNotes } from "./lib/site-visit-poll.mjs";
import { VIEWPORTS } from "./lib/evidence-artifacts.mjs";
import {
  bodyText,
  captureSurface,
  createApi,
  denied,
  expectCount,
  findConflictFreeWindow,
  innerTextIncludes,
  masked,
  resolveTechnician,
  seedCustomerProject,
  seedJob,
  signIn,
  uuidPattern,
} from "./lib/scenario-session.mjs";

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
const requiredViewportNames = ["1440", "1024", "768", "390"];
const evidenceViewports = VIEWPORTS.filter((viewport) => requiredViewportNames.includes(viewport.name));
const outDir = process.env.BETA_EVIDENCE_DIR || "../artifacts/beta-evidence";

function fail(message) {
  console.error(`::error::[s067-schedule-visit-evidence] ${message}`);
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
  if (!value) fail(`${name} is required for S067 schedule visit evidence.`);
}
if (!uuidPattern.test(foreignJobId)) {
  fail("BETA_FOREIGN_JOB_ID must identify a known foreign job fixture before S067 capture.");
}
if (!allowMutations) fail("BETA_ALLOW_MUTATIONS=true is required for S067 schedule visit evidence.");
if (evidenceViewports.length !== requiredViewportNames.length) {
  fail("Required S067 evidence viewports 1440/1024/768/390 are not available in the canonical viewport set.");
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
  jobScheduledAndAssigned: false,
  conflictPreviewOverlap: false,
  conflictingScheduleRefused409: false,
  conflictingRescheduleRefused409: false,
  reschedulePersisted: false,
  dispatchDayContainsJob: false,
  dispatchWeekContainsJob1440: false,
  dispatchWeekContainsJob1024: false,
  dispatchWeekContainsJob768: false,
  dispatchWeekContainsJob390: false,
  projectJobCaptureLinkForwardsContext: false,
  linkedVisitJobIdPersisted: false,
  linkedVisitHistoryLabelled390: false,
  linkedVisitHistoryLabelled768: false,
  projectOnlyVisitPreserved: false,
  invalidJobContextWarnedProjectOnly: false,
  foreignJobVisitCreateDenied: false,
  technicianVisitCreateForbidden: false,
  surfacesRefreshAfterCapture: false,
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

function check(name, condition, message) {
  if (!condition) throw new Error(message);
  checks[name] = true;
}

const api = createApi(parsedBaseUrl);
const suffix = String(runId).replace(/[^a-zA-Z0-9-]/g, "-");
const jobTitle = `S067 Schedule Job ${suffix}`;
const siblingJobTitle = `S067 Sibling Job ${suffix}`;
const serviceAddressLine = "670 Schedule Evidence Way";
const linkedNotes = `S067 linked visit notes ${suffix}: measured the work area with the customer.`;
const projectOnlyNotes = `S067 project-only visit notes ${suffix}: intake without a scheduled job.`;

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

  const technicianUserId = await resolveTechnician(api, ownerContext, technicianEmail);
  report.technician = { identity: masked(technicianEmail), role: "technician", userId: technicianUserId };

  // Five-hour conflict-free span inside the org's today (preferred) or
  // tomorrow: Job A T..T+1, sibling B T+2..T+3, refused move onto B,
  // accepted move to T+4..T+5. Day view requires the span inside today;
  // the finder prefers today and the check below names the condition
  // honestly instead of silently weakening to Week-only.
  const window = await findConflictFreeWindow(api, ownerContext, technicianUserId, { durationHours: 1, spanHours: 5 });
  const hourMs = 60 * 60 * 1000;
  const at = (hours) => new Date(window.start + hours * hourMs).toISOString();
  report.window = { start: at(0), rescheduledStart: at(4), rescheduledEnd: at(5), withinToday: window.withinToday };
  if (!window.withinToday) {
    throw new Error("S067 requires a conflict-free span inside the organization today for Dispatch Day evidence; none was available");
  }

  const { customerId, serviceAddressId, projectId } = await seedCustomerProject(api, ownerContext, {
    suffix,
    label: "S067",
    addressLine: serviceAddressLine,
    scope: `S067 scheduling and visit continuity certification scope ${suffix}`,
  });
  report.records = { customerId, projectId, serviceAddressId };

  const job = await seedJob(api, ownerContext, {
    label: "S067", projectId, customerId, serviceAddressId, title: jobTitle,
    description: `S067 scheduled work briefing ${suffix}`,
  });
  const jobId = job.id;
  report.records.jobId = jobId;
  report.records.jobNumber = job.jobNumber;
  const sibling = await seedJob(api, ownerContext, {
    label: "S067", projectId, customerId, serviceAddressId, title: siblingJobTitle,
  });
  const siblingJobId = sibling.id;
  report.records.siblingJobId = siblingJobId;

  for (const targetJobId of [jobId, siblingJobId]) {
    const assignment = await api(ownerContext, "POST", `/api/proxy/jobs/${targetJobId}/assignments`, {
      userId: technicianUserId,
      assignmentRole: "technician",
      isLead: targetJobId === jobId,
    });
    if (assignment.status !== 201 || !uuidPattern.test(assignment.body?.id ?? "")) {
      throw new Error(`S067 technician assignment failed: HTTP ${assignment.status}`);
    }
  }
  const scheduled = await api(ownerContext, "PUT", `/api/proxy/jobs/${jobId}/schedule`, {
    scheduledStart: at(0),
    scheduledEnd: at(1),
  });
  const siblingScheduled = await api(ownerContext, "PUT", `/api/proxy/jobs/${siblingJobId}/schedule`, {
    scheduledStart: at(2),
    scheduledEnd: at(3),
  });
  check(
    "jobScheduledAndAssigned",
    scheduled.status === 200 && scheduled.body?.status === "scheduled" &&
      siblingScheduled.status === 200 && siblingScheduled.body?.status === "scheduled",
    `schedule assertion failed: HTTP ${scheduled.status}/${siblingScheduled.status}`,
  );

  // Canonical conflict rules: the preview names the overlapping Job, a
  // conflicting schedule write is refused, and a conflicting move
  // (reschedule onto the sibling) is refused with the Job untouched.
  const overlap = await api(
    ownerContext,
    "GET",
    `/api/proxy/schedule/conflicts?technicianId=${technicianUserId}` +
      `&scheduledFrom=${encodeURIComponent(at(0))}&scheduledTo=${encodeURIComponent(at(1))}`,
  );
  check(
    "conflictPreviewOverlap",
    overlap.status === 200 &&
      (overlap.body?.conflicts ?? []).some(
        (conflict) => conflict.conflictingJobId === jobId && conflict.technicianId === technicianUserId,
      ),
    `overlapping conflict preview did not report the scheduled job: HTTP ${overlap.status}`,
  );

  const probeJob = await seedJob(api, ownerContext, {
    label: "S067", projectId, customerId, serviceAddressId, title: `S067 Conflict Probe ${suffix}`,
  });
  const probeAssignment = await api(ownerContext, "POST", `/api/proxy/jobs/${probeJob.id}/assignments`, {
    userId: technicianUserId,
    assignmentRole: "technician",
  });
  if (probeAssignment.status !== 201) {
    throw new Error(`S067 conflict probe assignment failed: HTTP ${probeAssignment.status}`);
  }
  const conflictingSchedule = await api(ownerContext, "PUT", `/api/proxy/jobs/${probeJob.id}/schedule`, {
    scheduledStart: at(0),
    scheduledEnd: at(1),
  });
  const probeAfter = await api(ownerContext, "GET", `/api/proxy/jobs/${probeJob.id}`);
  check(
    "conflictingScheduleRefused409",
    conflictingSchedule.status === 409 && probeAfter.body?.status === "unscheduled",
    `conflicting schedule returned HTTP ${conflictingSchedule.status}, expected 409 with the probe left unscheduled`,
  );

  const conflictingMove = await api(ownerContext, "POST", `/api/proxy/jobs/${jobId}/reschedule`, {
    scheduledStart: at(2),
    scheduledEnd: at(3),
  });
  const afterConflictingMove = await api(ownerContext, "GET", `/api/proxy/jobs/${jobId}`);
  check(
    "conflictingRescheduleRefused409",
    conflictingMove.status === 409 &&
      Date.parse(afterConflictingMove.body?.scheduledStart ?? "") === window.start,
    `conflicting reschedule returned HTTP ${conflictingMove.status}, expected 409 with the original window intact`,
  );

  const rescheduled = await api(ownerContext, "POST", `/api/proxy/jobs/${jobId}/reschedule`, {
    scheduledStart: at(4),
    scheduledEnd: at(5),
  });
  const reread = await api(ownerContext, "GET", `/api/proxy/jobs/${jobId}`);
  check(
    "reschedulePersisted",
    rescheduled.status === 200 &&
      reread.status === 200 &&
      Date.parse(reread.body?.scheduledStart ?? "") === window.start + 4 * hourMs &&
      Date.parse(reread.body?.scheduledEnd ?? "") === window.start + 5 * hourMs,
    `reschedule persistence assertion failed: HTTP ${rescheduled.status}/${reread.status}`,
  );

  // Dispatch Day (org today) and Week (rolling seven days) both render
  // the rescheduled Job. Dispatch labels/headers are CSS-uppercased in
  // innerText; captureSurface compares case-insensitively and locators
  // are scoped by exact job title text.
  for (const viewportName of ["1440", "390"]) {
    const viewport = evidenceViewports.find((entry) => entry.name === viewportName);
    await ownerPage.setViewportSize({ width: viewport.width, height: viewport.height });
    await ownerPage.goto(new URL("/dispatch", parsedBaseUrl).toString(), {
      waitUntil: "networkidle",
      timeout: 60_000,
    });
    const dayText = await bodyText(ownerPage);
    if (!innerTextIncludes(dayText, jobTitle)) {
      throw new Error(`Dispatch Day view at ${viewportName}px does not contain the rescheduled job`);
    }
  }
  checks.dispatchDayContainsJob = true;

  for (const viewport of evidenceViewports) {
    await ownerPage.goto(new URL("/dispatch?mode=week", parsedBaseUrl).toString(), {
      waitUntil: "networkidle",
      timeout: 60_000,
    });
    await captureSurface({
      page: ownerPage, viewport, sequence: "09l", checkpointName: "s067-dispatch-week",
      expectedTexts: [jobTitle], outDir, report,
    });
    checks[`dispatchWeekContainsJob${viewport.name}`] = true;
  }

  // Linked capture from the Project Job context: the row link carries
  // the Job id into intake, and the intake surface names the linkage.
  await ownerPage.setViewportSize({ width: 1440, height: 1000 });
  await ownerPage.goto(new URL(`/projects/${projectId}`, parsedBaseUrl).toString(), {
    waitUntil: "networkidle",
    timeout: 60_000,
  });
  const captureLink = ownerPage.locator(`a[href="/projects/${projectId}/intake?job=${jobId}"]`);
  await expectCount(captureLink, 1, "S067 Project Job capture-site-visit link");
  await captureLink.click();
  await ownerPage.waitForURL(new RegExp(`/projects/${projectId}/intake\\?job=${jobId}$`), { timeout: 60_000 });
  // The row link is a Next.js soft navigation into a route with a
  // loading.tsx skeleton ("Loading Site Visit"): the URL updates (and
  // networkidle can resolve on the prefetched shell) before the linked
  // Job section and capture form render, so a one-shot body read races
  // the skeleton (run 50909342731 failed here with the link and URL
  // correct and every earlier check green; same pattern as S066 run
  // 50908133187). Wait for the rendered linkage — title, linked-capture
  // copy, and hidden jobId together — or a terminal unavailable/error
  // state, so a genuine product failure still fails with the landed
  // text attached instead of a bare conflated message.
  await ownerPage
    .waitForFunction(
      ({ title, expectedJobId }) => {
        const text = document.body?.innerText ?? "";
        const lower = text.toLowerCase();
        const hidden = document.querySelector('input[name="jobId"]');
        return (
          (lower.includes(title.toLowerCase()) &&
            lower.includes("finish visit will keep this capture linked to the job.") &&
            hidden?.value === expectedJobId) ||
          /scheduled job context is unavailable|couldn't load|unable to load/i.test(text)
        );
      },
      { title: jobTitle, expectedJobId: jobId },
      { timeout: 60_000 },
    )
    .catch(() => {});
  const intakeText = await bodyText(ownerPage);
  const hiddenJobId = await ownerPage.locator('input[name="jobId"]').first().inputValue().catch(() => null);
  const intakeExcerpt = intakeText.replace(/\s+/g, " ").slice(0, 300);
  check(
    "projectJobCaptureLinkForwardsContext",
    innerTextIncludes(intakeText, jobTitle) &&
      innerTextIncludes(intakeText, "Finish Visit will keep this capture linked to the Job.") &&
      hiddenJobId === jobId,
    "linked intake did not forward the Job context into the capture form " +
      `(url=${ownerPage.url()}, hiddenJobId=${hiddenJobId ?? "missing"}, landed="${intakeExcerpt}")`,
  );

  // Finish the linked visit through the shipped form; the persisted
  // record must carry jobId (read back through the API, never parsed
  // from rendered text). createSiteVisitAction redirects back to this
  // same intake URL, so waitForURL on it is satisfied before the click
  // and networkidle can resolve before the create commits — run
  // 50987591947 read the pre-save list exactly that way (HTTP 200,
  // jobId=missing, every earlier check green). Poll the authoritative
  // list until the visit with these exact notes persists; the assertion
  // below is unchanged, and a genuine create failure still fails it,
  // now with the form alert attached when one rendered.
  await ownerPage.getByLabel("Field notes", { exact: true }).fill(linkedNotes);
  const finishButton = ownerPage.getByRole("button", { name: "Finish Visit", exact: true });
  await expectCount(finishButton, 1, "S067 Finish Visit button");
  await finishButton.click();

  const visitsAfterLinked = await waitForSiteVisitByNotes(
    () => api(ownerContext, "GET", `/api/proxy/projects/${projectId}/site-visits`),
    linkedNotes,
  );
  const linkedVisit = visitsAfterLinked.visit;
  const linkedAlert = linkedVisit
    ? ""
    : ((await ownerPage.locator('[role="alert"]').first().innerText().catch(() => "")) || "").replace(/\s+/g, " ").slice(0, 200);
  check(
    "linkedVisitJobIdPersisted",
    visitsAfterLinked.status === 200 &&
      Boolean(linkedVisit) &&
      uuidPattern.test(linkedVisit.id ?? "") &&
      linkedVisit.jobId === jobId,
    `linked visit assertion failed: list HTTP ${visitsAfterLinked.status ?? "unreachable"}, ` +
      `attempts=${visitsAfterLinked.attempts}, visits=${visitsAfterLinked.visitCount ?? "unknown"}, ` +
      `jobId=${linkedVisit?.jobId ?? "missing"}${linkedAlert ? `, form alert="${linkedAlert}"` : ""}`,
  );
  report.records.linkedVisitId = linkedVisit.id;

  // History label on the Project site-visits tab at the mobile widths.
  for (const viewportName of ["390", "768"]) {
    const viewport = evidenceViewports.find((entry) => entry.name === viewportName);
    await ownerPage.goto(new URL(`/projects/${projectId}?tab=site-visits`, parsedBaseUrl).toString(), {
      waitUntil: "networkidle",
      timeout: 60_000,
    });
    await captureSurface({
      page: ownerPage, viewport, sequence: "09m", checkpointName: "s067-visit-history",
      expectedTexts: ["Linked Job", jobTitle], outDir, report,
    });
    checks[`linkedVisitHistoryLabelled${viewportName}`] = true;
  }

  // Project-only intake is preserved: no Job context, no hidden jobId,
  // and the saved visit carries jobId null with the history label
  // "Project-only visit".
  await ownerPage.goto(new URL(`/projects/${projectId}/intake`, parsedBaseUrl).toString(), {
    waitUntil: "networkidle",
    timeout: 60_000,
  });
  const projectOnlyHidden = await ownerPage.locator('form input[name="jobId"]').count();
  await ownerPage.getByLabel("Field notes", { exact: true }).fill(projectOnlyNotes);
  await ownerPage.getByRole("button", { name: "Finish Visit", exact: true }).click();
  // Same redirect-to-self completion race as the linked leg above: poll
  // for the persisted record instead of trusting the URL/networkidle.
  const visitsAfterProjectOnly = await waitForSiteVisitByNotes(
    () => api(ownerContext, "GET", `/api/proxy/projects/${projectId}/site-visits`),
    projectOnlyNotes,
  );
  const projectOnlyVisit = visitsAfterProjectOnly.visit;
  await ownerPage.goto(new URL(`/projects/${projectId}?tab=site-visits`, parsedBaseUrl).toString(), {
    waitUntil: "networkidle",
    timeout: 60_000,
  });
  const historyText = await bodyText(ownerPage);
  check(
    "projectOnlyVisitPreserved",
    projectOnlyHidden === 0 &&
      Boolean(projectOnlyVisit) &&
      (projectOnlyVisit.jobId === null || projectOnlyVisit.jobId === undefined) &&
      innerTextIncludes(historyText, "Project-only visit"),
    "project-only intake was not preserved without Job context",
  );
  report.records.projectOnlyVisitId = projectOnlyVisit.id;

  // Invalid/foreign Job context: intake warns and stays project-only
  // (no linked section, no hidden jobId to forward), and the API
  // refuses to create a visit linked to the foreign Job.
  await ownerPage.goto(new URL(`/projects/${projectId}/intake?job=${foreignJobId}`, parsedBaseUrl).toString(), {
    waitUntil: "networkidle",
    timeout: 60_000,
  });
  const invalidText = await bodyText(ownerPage);
  const invalidHidden = await ownerPage.locator('form input[name="jobId"]').count();
  check(
    "invalidJobContextWarnedProjectOnly",
    innerTextIncludes(invalidText, "Scheduled Job context is unavailable for this Project. This Site Visit will remain Project-only.") &&
      invalidHidden === 0,
    "invalid Job context did not degrade to a warned project-only capture",
  );

  const foreignVisitCreate = await api(ownerContext, "POST", `/api/proxy/projects/${projectId}/site-visits`, {
    jobId: foreignJobId,
    notes: `S067 foreign job visit probe ${suffix}`,
  });
  const foreignJobRead = await api(ownerContext, "GET", `/api/proxy/jobs/${foreignJobId}`);
  check(
    "foreignJobVisitCreateDenied",
    denied(foreignVisitCreate.status) && denied(foreignJobRead.status),
    `foreign job visit create returned HTTP ${foreignVisitCreate.status}, read HTTP ${foreignJobRead.status}`,
  );

  // Technician boundary: capture is an owner/admin/dispatcher action;
  // the technician's visit create is forbidden even on their own Job.
  const technicianContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  contexts.push(technicianContext);
  const technicianPage = await technicianContext.newPage();
  await signIn(technicianPage, parsedBaseUrl, technicianEmail, technicianPassword, "S067 technician");
  const technicianSettings = await api(technicianContext, "GET", "/api/proxy/settings");
  check(
    "technicianIdentityVerified",
    technicianSettings.status === 200 &&
      technicianSettings.body?.currentRole === "technician" &&
      technicianSettings.body?.orgId === expectedOrgId &&
      technicianSettings.body?.currentUserId === technicianUserId,
    `technician settings assertion failed: HTTP ${technicianSettings.status}, role=${technicianSettings.body?.currentRole ?? "missing"}`,
  );
  const technicianVisitCreate = await api(technicianContext, "POST", `/api/proxy/projects/${projectId}/site-visits`, {
    jobId,
    notes: `S067 technician visit probe ${suffix}`,
  });
  check(
    "technicianVisitCreateForbidden",
    technicianVisitCreate.status === 403,
    `technician site-visit create returned HTTP ${technicianVisitCreate.status}, expected 403`,
  );

  // Surfaces refresh consistently after capture: Dispatch queue search,
  // Project overview Job row, Field workspace for the technician, and
  // Today (owner dashboard) all still resolve the same Job/Project.
  await ownerPage.goto(new URL(`/dispatch?view=all&q=${encodeURIComponent(jobTitle)}`, parsedBaseUrl).toString(), {
    waitUntil: "networkidle",
    timeout: 60_000,
  });
  const dispatchQueueText = await bodyText(ownerPage);
  await technicianPage.goto(new URL(`/field?job=${jobId}`, parsedBaseUrl).toString(), {
    waitUntil: "networkidle",
    timeout: 60_000,
  });
  const fieldText = await bodyText(technicianPage);
  await ownerPage.goto(new URL("/dashboard", parsedBaseUrl).toString(), {
    waitUntil: "networkidle",
    timeout: 60_000,
  });
  const todayText = await bodyText(ownerPage);
  check(
    "surfacesRefreshAfterCapture",
    innerTextIncludes(dispatchQueueText, jobTitle) &&
      innerTextIncludes(fieldText, jobTitle) &&
      innerTextIncludes(todayText, jobTitle) &&
      !/couldn't load|unable to load|workspace access unavailable/i.test(todayText),
    "Dispatch/Field/Today surfaces did not refresh consistently after capture",
  );

  const missing = Object.entries(checks).filter(([, passed]) => passed !== true).map(([name]) => name);
  if (missing.length > 0) {
    throw new Error(`S067 checks did not all pass: ${missing.join(", ")}`);
  }
  report.result = "PASS";
} catch (error) {
  failure = new Error(safeEvidenceError(error));
  report.error = safeEvidenceError(error);
} finally {
  for (const context of contexts) await context.close().catch(() => {});
  await browser.close().catch(() => {});
  await fs.writeFile(path.join(outDir, "s067-schedule-visit-report.json"), `${JSON.stringify(report, null, 2)}\n`);
}

if (failure) {
  console.error(`::error::[s067-schedule-visit-evidence] ${failure.message}`);
  process.exit(1);
}
console.log("S067 schedule visit evidence PASS — canonical conflict rules, Day/Week dispatch, linked visit jobId forwarding, history label, project-only intake, and foreign/technician negatives verified");
