import { betaBrowserLaunchOptions, safeEvidenceError } from "./lib/browser-runtime.mjs";
// S066 — certify the mobile job action workspace over the already-shipped
// contract, reusing the S056 synthetic technician and foreign-tenant job
// fixtures (no new secret): a technician-visible Project Job row links to
// /field?job=<id>, explicit selection is preserved through the
// assignment-scoped Field workspace at 390/768 (1440/1024 retained for
// batch consistency), compact schedule/address/instructions/notes/status
// context and the single state-aware next action render truthfully,
// refresh preserves the selection, unassigned and foreign jobs stay
// hidden and non-actionable, an archived job is non-actionable with no
// Project field link, and repeated `job` parameters normalize to the
// first value. This script never persists storage state and never logs
// credentials. Missing fixtures fail closed; no identity is substituted.

import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { assertApprovedRcUrl } from "./lib/rc-target.mjs";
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
// The S056 synthetic technician fixture is reused unchanged for S066; the
// secret names stay the S056 names so no new fixture secret is invented.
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
  console.error(`::error::[s066-field-workspace-evidence] ${message}`);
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
  if (!value) fail(`${name} is required for S066 field workspace evidence.`);
}
if (!uuidPattern.test(foreignJobId)) {
  fail("BETA_FOREIGN_JOB_ID must identify a known foreign job fixture before S066 capture.");
}
if (!allowMutations) fail("BETA_ALLOW_MUTATIONS=true is required for S066 field workspace evidence.");
if (evidenceViewports.length !== requiredViewportNames.length) {
  fail("Required S066 evidence viewports 1440/1024/768/390 are not available in the canonical viewport set.");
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
  projectJobRowLinksToField390: false,
  projectJobRowLinksToField768: false,
  fieldContextReadable390: false,
  fieldContextReadable768: false,
  fieldContextReadable1024: false,
  fieldContextReadable1440: false,
  singleNextActionStateAware: false,
  refreshPreservesSelection: false,
  repeatedJobParamNormalized: false,
  unassignedJobHiddenNonActionable: false,
  foreignJobHiddenNonActionable: false,
  archivedJobNonActionable: false,
  archivedJobHasNoProjectFieldLink: false,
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
const customerName = `S066 Customer ${suffix}`;
const projectName = `S066 Project ${suffix}`;
const jobTitle = `S066 Field Job ${suffix}`;
const unassignedJobTitle = `S066 Unassigned Job ${suffix}`;
const archivedJobTitle = `S066 Archived Job ${suffix}`;
const serviceAddressLine = "660 Field Workspace Way";
const briefing = `S066 work briefing ${suffix}: inspect the failed component and report back.`;
const noteBody = `S066 field note ${suffix}: gate code confirmed with the customer.`;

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

  const window = await findConflictFreeWindow(api, ownerContext, technicianUserId, { durationHours: 2, spanHours: 2 });
  const hourMs = 60 * 60 * 1000;
  const at = (hours) => new Date(window.start + hours * hourMs).toISOString();
  report.window = { start: at(0), scheduledEnd: at(2), withinToday: window.withinToday };

  const { customerId, serviceAddressId, projectId } = await seedCustomerProject(api, ownerContext, {
    suffix,
    label: "S066",
    addressLine: serviceAddressLine,
    scope: `S066 mobile job action workspace certification scope ${suffix}`,
  });
  report.records = { customerId, projectId, serviceAddressId };

  const job = await seedJob(api, ownerContext, {
    label: "S066", projectId, customerId, serviceAddressId, title: jobTitle, description: briefing,
  });
  const jobId = job.id;
  report.records.jobId = jobId;
  report.records.jobNumber = job.jobNumber;

  const unassignedJob = await seedJob(api, ownerContext, {
    label: "S066", projectId, customerId, serviceAddressId, title: unassignedJobTitle,
  });
  const unassignedJobId = unassignedJob.id;
  report.records.unassignedJobId = unassignedJobId;

  const archivedJob = await seedJob(api, ownerContext, {
    label: "S066", projectId, customerId, serviceAddressId, title: archivedJobTitle,
  });
  const archivedJobId = archivedJob.id;
  report.records.archivedJobId = archivedJobId;

  const scheduled = await api(ownerContext, "PUT", `/api/proxy/jobs/${jobId}/schedule`, {
    scheduledStart: at(0),
    scheduledEnd: at(2),
  });
  if (scheduled.status !== 200 || scheduled.body?.status !== "scheduled") {
    throw new Error(`S066 job schedule failed: HTTP ${scheduled.status}`);
  }
  // The archived sibling is assigned to the technician before archiving so
  // the negative proves archived state — not missing assignment — is what
  // makes it non-actionable.
  for (const [targetJobId, isLead] of [[jobId, true], [archivedJobId, false]]) {
    const assignment = await api(ownerContext, "POST", `/api/proxy/jobs/${targetJobId}/assignments`, {
      userId: technicianUserId,
      assignmentRole: "technician",
      isLead,
    });
    if (assignment.status !== 201 || !uuidPattern.test(assignment.body?.id ?? "")) {
      throw new Error(`S066 technician assignment failed: HTTP ${assignment.status}`);
    }
    if (targetJobId === jobId) report.records.assignmentId = assignment.body.id;
  }
  const dispatched = await api(ownerContext, "POST", `/api/proxy/jobs/${jobId}/dispatch`, {});
  check(
    "assignedJobDispatched",
    dispatched.status === 200 &&
      dispatched.body?.status === "dispatched" &&
      dispatched.body?.serviceAddress?.addressLine1 === serviceAddressLine,
    `dispatch assertion failed: HTTP ${dispatched.status}`,
  );

  // A field note from the owner side so the compact context assertion
  // covers notes, not only schedule/address/briefing.
  const note = await api(ownerContext, "POST", `/api/proxy/jobs/${jobId}/notes`, { body: noteBody });
  if (note.status !== 201 && note.status !== 200) {
    throw new Error(`S066 field note seeding failed: HTTP ${note.status}`);
  }

  // Archive the sibling through the shipped job remove contract
  // (DELETE /jobs/:id sets archivedAt; it never forces a terminal status).
  const archived = await api(ownerContext, "DELETE", `/api/proxy/jobs/${archivedJobId}`);
  const archivedRead = await api(ownerContext, "GET", `/api/proxy/jobs/${archivedJobId}?archived=true`);
  if (archived.status !== 204 || typeof archivedRead.body?.archivedAt !== "string") {
    throw new Error(`S066 archive assertion failed: HTTP ${archived.status}/${archivedRead.status}`);
  }

  // Technician boundary: own identity, then the Project Job row itself.
  const technicianContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  contexts.push(technicianContext);
  const technicianPage = await technicianContext.newPage();
  await signIn(technicianPage, parsedBaseUrl, technicianEmail, technicianPassword, "S066 technician");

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
    `/api/proxy/jobs/${jobId}/assignments/${report.records.assignmentId}/accept`,
    {},
  );
  if (accepted.status !== 200 || typeof accepted.body?.acceptedAt !== "string") {
    throw new Error(`assignment accept assertion failed: HTTP ${accepted.status}`);
  }

  // Project Job row → /field?job=<id> at the acceptance widths. The row
  // link is scoped by its exact href and counted before clicking; the
  // archived sibling must have no such link on the same page.
  for (const viewportName of ["390", "768"]) {
    const viewport = evidenceViewports.find((entry) => entry.name === viewportName);
    await technicianPage.setViewportSize({ width: viewport.width, height: viewport.height });
    await technicianPage.goto(new URL(`/projects/${projectId}`, parsedBaseUrl).toString(), {
      waitUntil: "networkidle",
      timeout: 60_000,
    });
    const fieldLink = technicianPage.locator(`a[href="/field?job=${jobId}"]`);
    await expectCount(fieldLink, 1, `S066 Project Job row field link at ${viewportName}px`);
    const linkText = (await fieldLink.innerText()).trim();
    if (!innerTextIncludes(linkText, "Open field job")) {
      throw new Error(`S066 Project Job row link at ${viewportName}px is not labelled "Open field job": "${linkText}"`);
    }
    await captureSurface({
      page: technicianPage, viewport, sequence: "09j", checkpointName: "s066-project-job-row",
      expectedTexts: [jobTitle, "Open field job"], outDir, report,
    });
    await fieldLink.click();
    await technicianPage.waitForURL(new RegExp(`/field\\?job=${jobId}$`), { timeout: 60_000 });
    // The row link is a Next.js soft navigation into a route with a
    // loading.tsx skeleton: the URL updates (and networkidle can resolve
    // on the prefetched shell) before the selected job renders, so a
    // one-shot body read races the skeleton (run 50908133187 failed at
    // 390px with the link, label, and URL all correct). Wait for the
    // rendered job title — or a terminal error state, so a genuine
    // product failure still fails fast with the landed text attached.
    await technicianPage
      .waitForFunction(
        (title) => {
          const text = document.body?.innerText ?? "";
          return (
            text.toLowerCase().includes(title.toLowerCase()) ||
            /couldn't load this job|no assigned jobs/i.test(text)
          );
        },
        jobTitle,
        { timeout: 60_000 },
      )
      .catch(() => {});
    const landedText = await bodyText(technicianPage);
    if (!innerTextIncludes(landedText, jobTitle)) {
      const excerpt = landedText.replace(/\s+/g, " ").slice(0, 300);
      throw new Error(
        `S066 Project Job row at ${viewportName}px did not land on the selected Field job ` +
          `(url=${technicianPage.url()}, landed="${excerpt}")`,
      );
    }
    checks[`projectJobRowLinksToField${viewportName}`] = true;
  }

  // Archived sibling: no Project field link (checked on the technician's
  // Project view, where the active job's link was just proven present).
  await technicianPage.goto(new URL(`/projects/${projectId}`, parsedBaseUrl).toString(), {
    waitUntil: "networkidle",
    timeout: 60_000,
  });
  const archivedLinkCount = await technicianPage.locator(`a[href="/field?job=${archivedJobId}"]`).count();
  check(
    "archivedJobHasNoProjectFieldLink",
    archivedLinkCount === 0,
    `archived job still exposes a Project field link (${archivedLinkCount} found)`,
  );

  // Compact context + next action at every retained width. Section labels
  // are CSS-uppercased in innerText (FIELD DAY / WORK BRIEFING / REPORT
  // BACK); captureSurface compares case-insensitively.
  const contextTexts = [
    jobTitle, customerName, projectName, serviceAddressLine, briefing, noteBody,
    "Field day", "Work briefing", "What happens next?", "Start travel",
  ];
  for (const viewport of evidenceViewports) {
    await technicianPage.goto(new URL(`/field?job=${jobId}`, parsedBaseUrl).toString(), {
      waitUntil: "networkidle",
      timeout: 60_000,
    });
    await captureSurface({
      page: technicianPage, viewport, sequence: "09k", checkpointName: "s066-field-workspace",
      expectedTexts: contextTexts, outDir, report,
    });
    checks[`fieldContextReadable${viewport.name}`] = true;
  }

  // Single state-aware next action: from dispatched exactly one primary
  // transition (Start travel) is offered; later-state actions are absent.
  const startTravelCount = await technicianPage.getByRole("button", { name: "Start travel", exact: true }).count();
  const laterActionCounts = [];
  for (const name of ["Arrived", "Pause work", "Resume work", "Complete job"]) {
    laterActionCounts.push(await technicianPage.getByRole("button", { name, exact: true }).count());
  }
  check(
    "singleNextActionStateAware",
    startTravelCount === 1 && laterActionCounts.every((count) => count === 0),
    `next-action assertion failed: Start travel=${startTravelCount}, later actions=${laterActionCounts.join(",")}`,
  );

  // Refresh preserves the explicit selection.
  await technicianPage.reload({ waitUntil: "networkidle", timeout: 60_000 });
  const refreshedText = await bodyText(technicianPage);
  check(
    "refreshPreservesSelection",
    new URL(technicianPage.url()).searchParams.get("job") === jobId &&
      innerTextIncludes(refreshedText, jobTitle) &&
      innerTextIncludes(refreshedText, "Start travel"),
    "Field workspace selection did not survive refresh",
  );

  // Repeated `job` parameters normalize to the first value: the assigned
  // job renders when it is first, and the unassigned job stays hidden
  // when it is first (the second value never rescues the selection).
  await technicianPage.goto(new URL(`/field?job=${jobId}&job=${unassignedJobId}`, parsedBaseUrl).toString(), {
    waitUntil: "networkidle",
    timeout: 60_000,
  });
  const repeatedFirstText = await bodyText(technicianPage);
  await technicianPage.goto(new URL(`/field?job=${unassignedJobId}&job=${jobId}`, parsedBaseUrl).toString(), {
    waitUntil: "networkidle",
    timeout: 60_000,
  });
  const repeatedSecondText = await bodyText(technicianPage);
  check(
    "repeatedJobParamNormalized",
    innerTextIncludes(repeatedFirstText, jobTitle) &&
      !innerTextIncludes(repeatedSecondText, unassignedJobTitle) &&
      /couldn't load this job|no assigned jobs/i.test(repeatedSecondText),
    "repeated job parameter did not normalize to the first value",
  );

  // Unassigned sibling: hidden in Field, denied through the API.
  await technicianPage.goto(new URL(`/field?job=${unassignedJobId}`, parsedBaseUrl).toString(), {
    waitUntil: "networkidle",
    timeout: 60_000,
  });
  const unassignedText = await bodyText(technicianPage);
  const unassignedRead = await api(technicianContext, "GET", `/api/proxy/jobs/${unassignedJobId}`);
  const unassignedTravel = await api(technicianContext, "POST", `/api/proxy/jobs/${unassignedJobId}/start-travel`, {});
  check(
    "unassignedJobHiddenNonActionable",
    !innerTextIncludes(unassignedText, unassignedJobTitle) &&
      /couldn't load this job|no assigned jobs/i.test(unassignedText) &&
      denied(unassignedRead.status) &&
      denied(unassignedTravel.status),
    `unassigned job was reachable: read HTTP ${unassignedRead.status}, start-travel HTTP ${unassignedTravel.status}`,
  );

  // Foreign job: hidden in Field, denied through the API for both the
  // technician and the smoke owner.
  await technicianPage.goto(new URL(`/field?job=${foreignJobId}`, parsedBaseUrl).toString(), {
    waitUntil: "networkidle",
    timeout: 60_000,
  });
  const foreignText = await bodyText(technicianPage);
  const foreignTechRead = await api(technicianContext, "GET", `/api/proxy/jobs/${foreignJobId}`);
  const foreignTechTravel = await api(technicianContext, "POST", `/api/proxy/jobs/${foreignJobId}/start-travel`, {});
  const foreignOwnerRead = await api(ownerContext, "GET", `/api/proxy/jobs/${foreignJobId}`);
  check(
    "foreignJobHiddenNonActionable",
    /couldn't load this job|no assigned jobs/i.test(foreignText) &&
      denied(foreignTechRead.status) &&
      denied(foreignTechTravel.status) &&
      denied(foreignOwnerRead.status),
    `foreign job was reachable: technician read HTTP ${foreignTechRead.status}, start-travel HTTP ${foreignTechTravel.status}, owner read HTTP ${foreignOwnerRead.status}`,
  );

  // Archived assigned job: the Field workspace refuses it as archived
  // and offers no next action; the API refuses the transition too.
  await technicianPage.goto(new URL(`/field?job=${archivedJobId}`, parsedBaseUrl).toString(), {
    waitUntil: "networkidle",
    timeout: 60_000,
  });
  const archivedText = await bodyText(technicianPage);
  const archivedActionCount = await technicianPage.getByRole("button", { name: "Start travel", exact: true }).count();
  const archivedTravel = await api(technicianContext, "POST", `/api/proxy/jobs/${archivedJobId}/start-travel`, {});
  check(
    "archivedJobNonActionable",
    innerTextIncludes(archivedText, "This job is archived. Open an active assigned job instead.") &&
      !innerTextIncludes(archivedText, archivedJobTitle) &&
      archivedActionCount === 0 &&
      archivedTravel.status !== 200,
    `archived job was actionable: start-travel HTTP ${archivedTravel.status}, actions=${archivedActionCount}`,
  );

  const missing = Object.entries(checks).filter(([, passed]) => passed !== true).map(([name]) => name);
  if (missing.length > 0) {
    throw new Error(`S066 checks did not all pass: ${missing.join(", ")}`);
  }
  report.result = "PASS";
} catch (error) {
  failure = new Error(safeEvidenceError(error));
  report.error = safeEvidenceError(error);
} finally {
  for (const context of contexts) await context.close().catch(() => {});
  await browser.close().catch(() => {});
  await fs.writeFile(path.join(outDir, "s066-field-workspace-report.json"), `${JSON.stringify(report, null, 2)}\n`);
}

if (failure) {
  console.error(`::error::[s066-field-workspace-evidence] ${failure.message}`);
  process.exit(1);
}
console.log("S066 field workspace evidence PASS — Project Job row continuity, compact context, single next action, refresh, repeated-param normalization, and assignment/tenant/archived negatives verified");
