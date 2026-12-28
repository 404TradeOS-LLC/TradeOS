import { betaBrowserLaunchOptions, safeEvidenceError } from "./lib/browser-runtime.mjs";
// S063 — certify the CRM lead/proposal-pipeline workspace over the
// shipped /crm overview: seven seeded Lead projects prove loaded
// records stay reachable past the five-per-lane desktop slice (Show
// more expansion) and in the mobile lane disclosure, follow-up
// ownership discloses Assigned to/Unassigned, a sent proposal renders
// in Proposal Sent with the whole-dollar CRM amount, an accepted
// proposal's awarded Project link lands on the canonical Project,
// refresh persists, and a foreign project stays invisible and
// non-actionable with positive control. Certification prerequisites
// S052 and S054 are DONE; S063 flips IN_REVIEW → DONE only on a
// retained mode=full PASS at the exact staging SHA containing this
// scenario. This script never persists storage state and never logs
// credentials. Missing fixtures fail closed; no identity is substituted.
//
// Defect traps authored against (packet rules): section eyebrows are
// CSS-uppercased in innerText (FOLLOW-UPS / CUSTOMERS / PROPOSAL
// PIPELINE — asserted case-insensitively); proposal amounts render
// whole-dollar (maximumFractionDigits 0), never the cent-exact API
// amount; customer/project names repeat across lanes, follow-ups, and
// the hidden responsive duplicate, so locators are exact-href scoped
// and visibility-filtered before counting or clicking.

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
  createApi,
  denied,
  expectCount,
  formatUsdWholeDollar,
  innerTextIncludes,
  masked,
  seedCustomerProject,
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
  console.error(`::error::[s063-crm-evidence] ${message}`);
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
  if (!value) fail(`${name} is required for S063 CRM evidence.`);
}
if (!uuidPattern.test(foreignProjectId)) {
  fail("BETA_FOREIGN_PROJECT_ID must identify a known foreign project fixture before S063 capture.");
}
if (!allowMutations) fail("BETA_ALLOW_MUTATIONS=true is required for S063 CRM evidence.");
if (evidenceViewports.length !== requiredViewportNames.length) {
  fail("Required S063 evidence viewports 1440/1024/768/390 are not available in the canonical viewport set.");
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
  leadLaneSeededBeyondFive: false,
  followUpsSeededAssignedUnassigned: false,
  sentProposalSeeded: false,
  acceptedProposalAwardsProject: false,
  crmOverview1440: false,
  crmOverview1024: false,
  crmOverview768: false,
  crmOverview390: false,
  followUpOwnershipDisclosed: false,
  recentCustomerReachable: false,
  pipelineLanesVisible: false,
  sentProposalWholeDollarAmount: false,
  leadRecordsReachableDesktop: false,
  leadRecordsReachableMobile: false,
  awardedLinkLandsOnProject: false,
  refreshPreservesCrm: false,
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
const leadCount = 7;
const leadProjectName = (index) => `S063 Lead ${index} ${suffix}`;
const sentProjectName = `S063 Sent Project ${suffix}`;
const awardedProjectName = `S063 Awarded Project ${suffix}`;
const assignedFollowUpTitle = `S063 Assigned Follow-up ${suffix}`;
const unassignedFollowUpTitle = `S063 Unassigned Follow-up ${suffix}`;
const assigneeName = `S063 Owner ${suffix}`;
const unitCost = 1234.56;
// Staff-recorded acceptance requires a drawn signature image; this is
// the same 1x1 PNG probe the S054 scenario uses.
const signatureDataUrl =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=";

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

  // Seven Lead projects in one lane: past the five-card desktop slice,
  // so reachability requires the Show more expansion (desktop) and the
  // lane disclosure (mobile). Unique names per record (locator rule).
  const leadProjects = [];
  for (let index = 1; index <= leadCount; index += 1) {
    const seeded = await seedCustomerProject(api, ownerContext, {
      suffix,
      label: "S063",
      addressLine: `630 CRM Pipeline Way ${index}`,
      scope: `S063 CRM certification lead scope ${index} ${suffix}`,
      customerName: `S063 Lead Customer ${index} ${suffix}`,
      projectName: leadProjectName(index),
      emailTag: `lead-${index}-${suffix}`,
    });
    leadProjects.push(seeded);
  }
  const leadReads = [];
  for (const seeded of leadProjects) {
    leadReads.push(await api(ownerContext, "GET", `/api/proxy/projects/${seeded.projectId}`));
  }
  check(
    "leadLaneSeededBeyondFive",
    leadReads.every((read) => read.status === 200 && read.body?.status === "lead"),
    `lead project status assertion failed: ${leadReads.map((read) => read.body?.status ?? read.status).join(",")}`,
  );
  report.records.leadProjectIds = leadProjects.map((seeded) => seeded.projectId);

  // Follow-ups: assigned + unassigned, far-past due dates sort first in
  // the bounded 50-task feed so accumulated evidence tasks cannot crowd
  // them out of the loaded set.
  const assignedTask = await seedProjectTask(api, ownerContext, {
    label: "S063",
    projectId: leadProjects[0].projectId,
    title: assignedFollowUpTitle,
    assignedTo: assigneeName,
    dueDate: taskDueDateIso("2020-01-02"),
  });
  const unassignedTask = await seedProjectTask(api, ownerContext, {
    label: "S063",
    projectId: leadProjects[1].projectId,
    title: unassignedFollowUpTitle,
    dueDate: taskDueDateIso("2020-01-03"),
  });
  check(
    "followUpsSeededAssignedUnassigned",
    assignedTask.assignedTo === assigneeName && !unassignedTask.assignedTo,
    "follow-up ownership seeding assertion failed",
  );
  report.records.assignedTaskId = assignedTask.id;
  report.records.unassignedTaskId = unassignedTask.id;

  // Sent proposal project (Proposal Sent lane, whole-dollar amount).
  const sentSeed = await seedCustomerProject(api, ownerContext, {
    suffix,
    label: "S063",
    addressLine: "631 CRM Pipeline Way",
    scope: `S063 CRM certification sent scope ${suffix}`,
    customerName: `S063 Sent Customer ${suffix}`,
    projectName: sentProjectName,
    emailTag: `sent-${suffix}`,
  });
  const sentProposalSeed = await seedProposalFromFinalizedEstimate(api, ownerContext, {
    label: "S063",
    projectId: sentSeed.projectId,
    scope: `S063 CRM certification sent scope ${suffix}`,
    lineDescription: `S063 CRM sent line ${suffix}`,
    unitCost,
  });
  const sentProposal = await api(ownerContext, "POST", `/api/proxy/proposals/${sentProposalSeed.proposal.id}/send`, {});
  check(
    "sentProposalSeeded",
    sentProposal.status === 200 &&
      sentProposal.body?.status === "sent" &&
      cents(sentProposal.body?.finalPrice) === cents(unitCost),
    `sent proposal assertion failed: HTTP ${sentProposal.status}`,
  );
  report.records.sentProjectId = sentSeed.projectId;
  report.records.sentProposalId = sentProposalSeed.proposal.id;

  // Awarded project: sent then staff-accepted, which awards the Project.
  const awardedSeed = await seedCustomerProject(api, ownerContext, {
    suffix,
    label: "S063",
    addressLine: "632 CRM Pipeline Way",
    scope: `S063 CRM certification awarded scope ${suffix}`,
    customerName: `S063 Awarded Customer ${suffix}`,
    projectName: awardedProjectName,
    emailTag: `awarded-${suffix}`,
  });
  const awardedProposalSeed = await seedProposalFromFinalizedEstimate(api, ownerContext, {
    label: "S063",
    projectId: awardedSeed.projectId,
    scope: `S063 CRM certification awarded scope ${suffix}`,
    lineDescription: `S063 CRM awarded line ${suffix}`,
    unitCost,
  });
  const awardedSent = await api(ownerContext, "POST", `/api/proxy/proposals/${awardedProposalSeed.proposal.id}/send`, {});
  if (awardedSent.status !== 200) {
    throw new Error(`S063 awarded-path proposal send failed: HTTP ${awardedSent.status}`);
  }
  const accepted = await api(ownerContext, "POST", `/api/proxy/proposals/${awardedProposalSeed.proposal.id}/accept`, {
    signerName: `S063 Awarded Customer ${suffix}`,
    signatureDataUrl,
  });
  const awardedProject = await api(ownerContext, "GET", `/api/proxy/projects/${awardedSeed.projectId}`);
  check(
    "acceptedProposalAwardsProject",
    accepted.status === 200 &&
      accepted.body?.status === "accepted" &&
      awardedProject.status === 200 &&
      awardedProject.body?.status === "awarded",
    `accepted proposal award assertion failed: accept HTTP ${accepted.status}, project status=${awardedProject.body?.status ?? "missing"}`,
  );
  report.records.awardedProjectId = awardedSeed.projectId;
  report.records.awardedProposalId = awardedProposalSeed.proposal.id;
  report.records.awardedCustomerId = awardedSeed.customerId;

  // Overview at every retained width. Eyebrows are CSS-uppercased;
  // captureSurface compares case-insensitively.
  const overviewTexts = [
    "CRM",
    "Follow-ups",
    "What needs a relationship touch?",
    assignedFollowUpTitle,
    unassignedFollowUpTitle,
    "Customers",
    "Relationship records",
    "Proposal pipeline",
    "Pre-job work, derived from canonical records",
    "Lead",
    "Ready to Estimate",
    "Estimating",
    "Proposal Sent",
    "Awarded",
    sentProjectName,
    awardedProjectName,
    "Open awarded Project",
  ];
  let overviewText = "";
  for (const viewport of evidenceViewports) {
    await ownerPage.goto(new URL("/crm", parsedBaseUrl).toString(), {
      waitUntil: "networkidle",
      timeout: 60_000,
    });
    // Below xl the pipeline lanes are closed disclosures: lane labels
    // render in summaries, but card names are not in innerText until a
    // lane is opened (proven separately at 390px below).
    const expectedTexts = viewport.width >= 1280
      ? overviewTexts
      : overviewTexts.filter((text) => ![sentProjectName, awardedProjectName, "Open awarded Project"].includes(text));
    await captureSurface({
      page: ownerPage, viewport, sequence: "10a", checkpointName: "s063-crm-overview",
      expectedTexts, outDir, report,
    });
    checks[`crmOverview${viewport.name}`] = true;
    if (viewport.name === "1440") overviewText = await bodyText(ownerPage);
  }

  check(
    "followUpOwnershipDisclosed",
    innerTextIncludes(overviewText, `Assigned to ${assigneeName}`) &&
      innerTextIncludes(overviewText, "Unassigned"),
    "CRM follow-ups do not disclose assigned and unassigned ownership",
  );

  // Newest customer is in the recent-customers slice and reachable by
  // exact href (names repeat across pipeline cards and follow-ups).
  const awardedCustomerLink = ownerPage.locator(`a[href="/customers/${awardedSeed.customerId}"]:visible`);
  await expectCount(awardedCustomerLink, 1, "S063 recent customer link");
  check("recentCustomerReachable", true, "recent customer link was not uniquely reachable");

  check(
    "pipelineLanesVisible",
    ["Lead", "Ready to Estimate", "Estimating", "Proposal Sent", "Awarded"].every((lane) =>
      innerTextIncludes(overviewText, lane),
    ),
    "CRM pipeline lanes are not all visible at 1440px",
  );

  // Whole-dollar CRM amount: $1,235 rendered, never $1,234.56.
  check(
    "sentProposalWholeDollarAmount",
    innerTextIncludes(overviewText, `Proposal sent · ${formatUsdWholeDollar(unitCost)}`) &&
      !innerTextIncludes(overviewText, "$1,234.56"),
    `CRM sent proposal amount is not whole-dollar rendered (${formatUsdWholeDollar(unitCost)})`,
  );

  // Desktop reachability past five: expand every Show more disclosure
  // inside the pipeline section, then every seeded Lead card is visible
  // exactly once (the mobile duplicate is hidden at 1440px).
  const viewport1440 = evidenceViewports.find((entry) => entry.name === "1440");
  await ownerPage.setViewportSize({ width: viewport1440.width, height: viewport1440.height });
  await ownerPage.goto(new URL("/crm", parsedBaseUrl).toString(), {
    waitUntil: "networkidle",
    timeout: 60_000,
  });
  const pipeline = ownerPage.locator("#pipeline");
  const showMore = pipeline.locator("summary").filter({ hasText: /Show \d+ more/ });
  const showMoreCount = await showMore.count();
  for (let index = 0; index < showMoreCount; index += 1) {
    const summary = showMore.nth(index);
    if (await summary.isVisible()) await summary.click();
  }
  await ownerPage.waitForLoadState("networkidle");
  for (const seeded of leadProjects) {
    await expectCount(
      ownerPage.locator(`#pipeline a[href="/projects/${seeded.projectId}"]:visible`),
      1,
      `S063 desktop lead card ${seeded.projectId}`,
    );
  }
  const expandedText = await bodyText(ownerPage);
  await captureSurface({
    page: ownerPage, viewport: viewport1440, sequence: "10b", checkpointName: "s063-crm-pipeline-expanded",
    expectedTexts: [leadProjectName(1), leadProjectName(leadCount)], outDir, report,
  });
  check(
    "leadRecordsReachableDesktop",
    leadProjects.every((_, index) => innerTextIncludes(expandedText, leadProjectName(index + 1))),
    "not every seeded Lead record is reachable on desktop after expansion",
  );

  // Awarded link lands on the canonical Project (exact href, counted).
  const awardedLink = ownerPage.locator(`#pipeline a[href="/projects/${awardedSeed.projectId}"]:visible`);
  await expectCount(awardedLink, 1, "S063 awarded project link");
  await awardedLink.click();
  await ownerPage.waitForURL(new RegExp(`/projects/${awardedSeed.projectId}$`), { timeout: 60_000 });
  await ownerPage.waitForLoadState("networkidle");
  const awardedText = await bodyText(ownerPage);
  check(
    "awardedLinkLandsOnProject",
    innerTextIncludes(awardedText, awardedProjectName),
    "awarded CRM link did not land on the canonical awarded Project",
  );

  // Mobile reachability: lane disclosures below xl; open the Lead lane
  // and prove every seeded Lead card is visible exactly once.
  const viewport390 = evidenceViewports.find((entry) => entry.name === "390");
  await ownerPage.setViewportSize({ width: viewport390.width, height: viewport390.height });
  await ownerPage.goto(new URL("/crm", parsedBaseUrl).toString(), {
    waitUntil: "networkidle",
    timeout: 60_000,
  });
  // Lane summaries render in PIPELINE_STAGES order; Lead is first. The
  // label text is asserted before clicking so a reordered lane fails
  // named instead of opening the wrong disclosure.
  const leadSummary = ownerPage.locator("#pipeline summary:visible").first();
  const leadSummaryText = (await leadSummary.innerText()).trim();
  if (!innerTextIncludes(leadSummaryText, "Lead")) {
    throw new Error(`S063 mobile first pipeline lane is not Lead: "${leadSummaryText}"`);
  }
  await leadSummary.click();
  await ownerPage.waitForLoadState("networkidle");
  for (const seeded of leadProjects) {
    await expectCount(
      ownerPage.locator(`#pipeline a[href="/projects/${seeded.projectId}"]:visible`),
      1,
      `S063 mobile lead card ${seeded.projectId}`,
    );
  }
  await captureSurface({
    page: ownerPage, viewport: viewport390, sequence: "10c", checkpointName: "s063-crm-mobile-pipeline",
    expectedTexts: [leadProjectName(1), leadProjectName(leadCount), "Proposal pipeline"],
    outDir, report,
  });
  check("leadRecordsReachableMobile", true, "mobile Lead lane did not expose every seeded record");

  // Refresh persistence.
  await ownerPage.reload({ waitUntil: "networkidle", timeout: 60_000 });
  const refreshedText = await bodyText(ownerPage);
  check(
    "refreshPreservesCrm",
    new URL(ownerPage.url()).pathname === "/crm" &&
      innerTextIncludes(refreshedText, assignedFollowUpTitle) &&
      innerTextIncludes(refreshedText, awardedProjectName),
    "CRM overview did not survive refresh with seeded records",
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
  const foreignTaskCreate = await api(ownerContext, "POST", `/api/proxy/projects/${foreignProjectId}/tasks`, {
    title: `S063 foreign follow-up probe ${suffix}`,
  });
  const crmTextAfterForeign = await bodyText(ownerPage);
  check(
    "foreignProjectInvisibleNonActionable",
    denied(foreignRead.status) &&
      denied(foreignTaskCreate.status) &&
      !innerTextIncludes(crmTextAfterForeign, foreignProjectId),
    `foreign project was reachable: read HTTP ${foreignRead.status}, task create HTTP ${foreignTaskCreate.status}`,
  );

  const missing = Object.entries(checks).filter(([, passed]) => passed !== true).map(([name]) => name);
  if (missing.length > 0) {
    throw new Error(`S063 checks did not all pass: ${missing.join(", ")}`);
  }
  report.result = "PASS";
} catch (error) {
  failure = new Error(safeEvidenceError(error));
  report.error = safeEvidenceError(error);
} finally {
  for (const context of contexts) await context.close().catch(() => {});
  await browser.close().catch(() => {});
  await fs.writeFile(path.join(outDir, "s063-crm-report.json"), `${JSON.stringify(report, null, 2)}\n`);
}

if (failure) {
  console.error(`::error::[s063-crm-evidence] ${failure.message}`);
  process.exit(1);
}
console.log("S063 CRM evidence PASS — follow-up ownership, pipeline lanes, whole-dollar sent amount, >5 Lead reachability desktop/mobile, awarded Project link, refresh, and foreign-project negative verified");
