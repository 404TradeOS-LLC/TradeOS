import { betaBrowserLaunchOptions, safeEvidenceError } from "./lib/browser-runtime.mjs";
// S060 — certify the Today command board against the live sources that
// own Job/schedule, task, estimate/proposal, and invoice state, reusing
// the S056 technician + foreign-job fixture chain (no new secret):
// seed run-unique synthetic source records through shipped contracts,
// then prove Today counts/labels/amounts/destinations agree with those
// records at 1440/1024/768/390, each board entry navigates to its
// canonical source record, a source mutation (task completed, invoice
// voided) is reflected on refresh without stale counts, empty/filter
// states are truthful, technician (field) visibility omits commercial
// queues, and foreign-tenant records are absent and denied.
//
// Count truth in the shared TEST Org is baseline-relative and
// source-cross-checked, never absolute: the board must either show the
// exact seeded delta / source value, or the unavailable marker "—"
// with a source notice (partial coverage at the 50-record queue caps).
// A partial count presented as a total fails. Independent source
// failure cannot be induced against the server-rendered board from the
// browser (source reads are server-side), so that leg is recorded as
// an exact gap in the report while the shipped restricted/unavailable
// source labelling is asserted rendered. A stale proposal likewise
// cannot be seeded fresh (stale = sent 14+ days ago); the scenario
// proves the truthful negative — a just-sent proposal is absent from
// the overview stale queue and labelled "Unsigned", never "Stale", on
// Needs You — and records the stale-positive leg as an exact gap.
// This script never persists storage state and never logs credentials.

import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { assertApprovedRcUrl } from "./lib/rc-target.mjs";
import { VIEWPORTS } from "./lib/evidence-artifacts.mjs";
import { needsYouSeededDelta, orgDateKey, shiftDateKey, statDeltaIsTruthful, statIsTruthful } from "./lib/s060-today.mjs";
import {
  bodyText,
  captureSurface,
  createApi,
  denied,
  expectCount,
  findConflictFreeWindow,
  formatUsdCentExact,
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
  console.error(`::error::[s060-today-evidence] ${message}`);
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
  if (!value) fail(`${name} is required for S060 Today evidence.`);
}
if (!uuidPattern.test(foreignJobId)) {
  fail("BETA_FOREIGN_JOB_ID must identify a known foreign job fixture before S060 capture.");
}
if (!allowMutations) fail("BETA_ALLOW_MUTATIONS=true is required for S060 Today evidence.");
if (evidenceViewports.length !== requiredViewportNames.length) {
  fail("Required S060 evidence viewports 1440/1024/768/390 are not available in the canonical viewport set.");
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
  baselineStatsCaptured: false,
  todayJobScheduledAssigned: false,
  upcomingJobScheduled: false,
  tasksSeededDueTodayOverdueBlocked: false,
  estimateAndProposalSeeded: false,
  overdueInvoiceSeededSent: false,
  dashboardTodayBoard1440: false,
  dashboardTodayBoard1024: false,
  dashboardTodayBoard768: false,
  dashboardTodayBoard390: false,
  dashboardStatsAgreeWithSources: false,
  dashboardProgressEstimatePresent: false,
  dashboardRecentProposalNotStale: false,
  upcomingContainsSeededJob: false,
  needsYouSeededAttentionLabelled: false,
  needsYouQueueSummaryTruthful: false,
  emptyFilterStateTruthful: false,
  jobDestinationCanonical: false,
  taskDestinationCanonical: false,
  invoiceDestinationCanonical: false,
  estimateDestinationCanonical: false,
  proposalDestinationCanonical: false,
  mutationRefreshTaskCompleted: false,
  mutationRefreshInvoiceVoided: false,
  technicianFieldPresentation: false,
  foreignJobAbsentAndDenied: false,
  sourceDegradationGapRecorded: false,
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
  baseline: null,
  afterSeed: null,
  gaps: [
    "independent source failure: Today source reads are server-side (loadTodayData), so a single-source outage cannot be induced from the browser against staging synthetics; shipped restricted/unavailable source labelling is asserted rendered instead, and no new degradation policy is built (founder decision per plan).",
    "stale-proposal positive: stale means sent 14+ days ago (STALE_PROPOSAL_DAYS), which cannot be seeded fresh through shipped contracts; the truthful negative (just-sent proposal absent from overview, labelled Unsigned on Needs You) is asserted instead.",
  ],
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
const todayJobTitle = `S060 Today Job ${suffix}`;
const upcomingJobTitle = `S060 Upcoming Job ${suffix}`;
const dueTodayTaskTitle = `S060 Due Today Task ${suffix}`;
const overdueTaskTitle = `S060 Overdue Task ${suffix}`;
const blockedTaskTitle = `S060 Blocked Task ${suffix}`;
const invoiceAmount = 612.34;

async function goto(page, route) {
  await page.goto(new URL(route, parsedBaseUrl).toString(), { waitUntil: "networkidle", timeout: 60_000 });
}

/** Rendered stat strip: label -> value text ("—" when unknown). */
async function readStats(page) {
  return page.evaluate(() => {
    const stats = {};
    for (const el of document.querySelectorAll(".today-stat")) {
      const paragraphs = el.querySelectorAll("p");
      if (paragraphs.length >= 2) stats[paragraphs[1].textContent.trim()] = paragraphs[0].textContent.trim();
    }
    return stats;
  });
}

async function sourceNoticePresent(page) {
  const text = await bodyText(page);
  return /sources need a refresh|Some attention sources are unavailable/i.test(text);
}

/**
 * Wait until the rendered body text carries every expected string.
 * A soft navigation updates the URL before the destination's server
 * content replaces its loading skeleton (the invoice detail route
 * ships a loading.tsx), so reading bodyText immediately after
 * waitForURL races the skeleton and can never see the record. The
 * wait only bounds the race: callers still assert the same strings
 * afterwards, so a destination that never renders them still fails.
 */
async function waitForBodyText(page, expectedTexts) {
  await page
    .waitForFunction(
      (texts) =>
        texts.every((text) =>
          (document.body?.innerText ?? "").toLowerCase().includes(text.toLowerCase()),
        ),
      expectedTexts,
      { timeout: 30_000 },
    )
    .catch(() => {});
}

/**
 * Restricted-source labels ("Commercial queues", "Site visits", ...)
 * render inside the closed "Workspace capabilities and access"
 * disclosure; innerText excludes collapsed <details> content, so the
 * disclosure must be expanded before those labels can be asserted.
 */
async function expandCapabilitiesDisclosure(page) {
  const summary = page
    .locator("summary")
    .filter({ hasText: "Workspace capabilities and access" })
    .first();
  await summary.scrollIntoViewIfNeeded();
  await summary.click();
}

/** Open a board row's context dialog and return its canonical link href. */
async function dialogHref(page, opener, actionText) {
  await opener.scrollIntoViewIfNeeded();
  await opener.click();
  const dialog = page.locator("dialog[open]");
  await dialog.waitFor({ state: "visible", timeout: 30_000 });
  const link = dialog.locator("a").filter({ hasText: actionText }).first();
  const href = await link.getAttribute("href");
  await dialog.locator('button[aria-label="Close workspace"]').click();
  await page.waitForFunction(() => !document.querySelector("dialog[open]"), undefined, { timeout: 30_000 });
  return href;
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

  const technicianUserId = await resolveTechnician(api, ownerContext, technicianEmail);
  report.technician = { identity: masked(technicianEmail), role: "technician", userId: technicianUserId };

  // Baseline before seeding: shared TEST Org counts are only ever
  // asserted as exact seeded deltas or cross-checked source values.
  await goto(ownerPage, "/dashboard");
  const baselineStats = await readStats(ownerPage);
  const baselineSummary = await api(ownerContext, "GET", "/api/proxy/jobs/dispatch-summary");
  check(
    "baselineStatsCaptured",
    baselineSummary.status === 200 &&
      typeof baselineStats["Active jobs"] === "string" &&
      typeof baselineStats["Needs you"] === "string" &&
      typeof baselineStats["Tasks due today"] === "string",
    `baseline Today stats assertion failed: summary HTTP ${baselineSummary.status}, stats=${JSON.stringify(baselineStats)}`,
  );
  report.baseline = { stats: baselineStats, activeJobs: baselineSummary.body.activeJobs };
  const timeZone = baselineSummary.body?.timezone?.value || "UTC";
  const todayKey = orgDateKey(Date.now(), timeZone);
  const yesterdayKey = shiftDateKey(todayKey, -1);
  const tomorrowKey = shiftDateKey(todayKey, 1);

  const { customerId, serviceAddressId, projectId } = await seedCustomerProject(api, ownerContext, {
    suffix,
    label: "S060",
    addressLine: "600 Today Evidence Way",
    scope: `S060 Today command board certification scope ${suffix}`,
  });
  report.records = { customerId, projectId, serviceAddressId };
  const projectName = `S060 Project ${suffix}`;

  // Today job: conflict-free span inside the org today, assigned to the
  // technician so field presentation and people-scheduled have truth.
  const window = await findConflictFreeWindow(api, ownerContext, technicianUserId, { durationHours: 1, spanHours: 1 });
  if (!window.withinToday) {
    throw new Error("S060 requires a conflict-free span inside the organization today; none was available");
  }
  const todayJob = await seedJob(api, ownerContext, {
    label: "S060", projectId, customerId, serviceAddressId, title: todayJobTitle,
    description: `S060 today work briefing ${suffix}`,
  });
  const assignment = await api(ownerContext, "POST", `/api/proxy/jobs/${todayJob.id}/assignments`, {
    userId: technicianUserId, assignmentRole: "technician", isLead: true,
  });
  const scheduled = await api(ownerContext, "PUT", `/api/proxy/jobs/${todayJob.id}/schedule`, {
    scheduledStart: new Date(window.start).toISOString(),
    scheduledEnd: new Date(window.start + 60 * 60 * 1000).toISOString(),
  });
  check(
    "todayJobScheduledAssigned",
    assignment.status === 201 && scheduled.status === 200 && scheduled.body?.status === "scheduled",
    `today job seed failed: assignment HTTP ${assignment.status}, schedule HTTP ${scheduled.status}`,
  );
  report.records.todayJobId = todayJob.id;
  report.records.todayJobNumber = todayJob.jobNumber;

  // Upcoming job: first minute of tomorrow (inside the org week),
  // unassigned so no technician conflict can refuse it. Coming up is a
  // six-row preview sorted by start, so seeding at the earliest
  // tomorrow start ranks the seeded job first deterministically —
  // accumulated org jobs starting later tomorrow cannot push it out
  // of the preview (same capped-preview class as runs 51017430544 /
  // 51087472064).
  const upcomingJob = await seedJob(api, ownerContext, {
    label: "S060", projectId, customerId, serviceAddressId, title: upcomingJobTitle,
  });
  const upcomingStart = window.todayEnd + 60 * 1000;
  const upcomingScheduled = await api(ownerContext, "PUT", `/api/proxy/jobs/${upcomingJob.id}/schedule`, {
    scheduledStart: new Date(upcomingStart).toISOString(),
    scheduledEnd: new Date(upcomingStart + 60 * 60 * 1000).toISOString(),
  });
  check(
    "upcomingJobScheduled",
    upcomingScheduled.status === 200 && upcomingScheduled.body?.status === "scheduled",
    `upcoming job schedule failed: HTTP ${upcomingScheduled.status}`,
  );
  report.records.upcomingJobId = upcomingJob.id;

  // Tasks: due today (linked to the today job + technician, so field
  // presentation carries it), overdue, and blocked. Due dates are org
  // calendar dates; midday UTC keeps the stored date unambiguous.
  async function seedTask(title, dueKey, extra = {}) {
    const created = await api(ownerContext, "POST", `/api/proxy/projects/${projectId}/tasks`, {
      title, dueDate: `${dueKey}T12:00:00.000Z`, ...extra,
    });
    if (created.status !== 201 || !uuidPattern.test(created.body?.id ?? "")) {
      throw new Error(`S060 task "${title}" creation failed: HTTP ${created.status}`);
    }
    return created.body;
  }
  const dueTodayTask = await seedTask(dueTodayTaskTitle, todayKey, {
    jobId: todayJob.id, assignedUserId: technicianUserId,
  });
  const overdueTask = await seedTask(overdueTaskTitle, yesterdayKey);
  const blockedTask = await seedTask(blockedTaskTitle, tomorrowKey);
  const blocked = await api(ownerContext, "PATCH", `/api/proxy/projects/${projectId}/tasks/${blockedTask.id}`, {
    status: "blocked",
  });
  check(
    "tasksSeededDueTodayOverdueBlocked",
    blocked.status === 200 && blocked.body?.status === "blocked",
    `blocked task seed failed: HTTP ${blocked.status}, status=${blocked.body?.status ?? "missing"}`,
  );
  report.records.dueTodayTaskId = dueTodayTask.id;
  report.records.overdueTaskId = overdueTask.id;
  report.records.blockedTaskId = blockedTask.id;

  // Estimate chain: finalize one estimate for a just-sent proposal,
  // leave a second draft for Continue-working progress.
  const estimate = await api(ownerContext, "POST", "/api/proxy/estimates", { projectId });
  if (estimate.status !== 201 || !uuidPattern.test(estimate.body?.id ?? "")) {
    throw new Error(`S060 estimate creation failed: HTTP ${estimate.status}`);
  }
  const estimateId = estimate.body.id;
  const line = await api(ownerContext, "POST", `/api/proxy/estimates/${estimateId}/line-items`, {
    description: "S060 certification line", quantity: 1, unitCost: 500,
    unitOfMeasure: "job", section: "Scope", costType: "labor",
  });
  const checklist = await api(ownerContext, "PATCH", `/api/proxy/estimates/${estimateId}`, {
    exclusionsReviewed: true, priceSourcesReviewed: true,
  });
  const finalized = await api(ownerContext, "POST", `/api/proxy/estimates/${estimateId}/finalize`, {});
  const proposal = await api(ownerContext, "POST", "/api/proxy/proposals", {
    estimateId, scopeOfWork: `S060 Today certification scope ${suffix}`,
  });
  if (proposal.status !== 201 || !uuidPattern.test(proposal.body?.id ?? "")) {
    throw new Error(`S060 proposal creation failed: HTTP ${proposal.status}`);
  }
  const sentProposal = await api(ownerContext, "POST", `/api/proxy/proposals/${proposal.body.id}/send`, {});
  const draftEstimate = await api(ownerContext, "POST", "/api/proxy/estimates", { projectId });
  // The create response is an EstimateDTO: the per-project number is
  // `version` (the queue DTO renames it `revision`, and Today renders
  // `ESTIMATE #<revision>` from that queue row). Reading `.revision`
  // here yielded undefined, so the Continue-working assertion searched
  // for "ESTIMATE #undefined" and could never pass (run 51087472064).
  check(
    "estimateAndProposalSeeded",
    line.status === 201 && checklist.status === 200 && finalized.status === 200 &&
      sentProposal.status === 200 && sentProposal.body?.status === "sent" &&
      draftEstimate.status === 201 && draftEstimate.body?.status === "draft" &&
      Number.isInteger(draftEstimate.body?.version),
    `estimate/proposal seed failed: line HTTP ${line.status}, finalize HTTP ${finalized.status}, ` +
      `send HTTP ${sentProposal.status}, draft HTTP ${draftEstimate.status}, ` +
      `draft version=${draftEstimate.body?.version ?? "missing"}`,
  );
  report.records.estimateId = estimateId;
  report.records.proposalId = proposal.body.id;
  report.records.draftEstimateId = draftEstimate.body.id;
  report.records.draftEstimateVersion = draftEstimate.body.version;

  // Overdue invoice: direct line items, past due date, sent so the
  // derived overdue state and balance are Today attention truth.
  const invoice = await api(ownerContext, "POST", "/api/proxy/invoices", {
    projectId,
    dueDate: `${yesterdayKey}T12:00:00.000Z`,
    lineItems: [{ description: `S060 overdue line ${suffix}`, quantity: 1, unitOfMeasure: "job", unitPrice: invoiceAmount }],
  });
  if (invoice.status !== 201 || !uuidPattern.test(invoice.body?.id ?? "")) {
    throw new Error(`S060 invoice creation failed: HTTP ${invoice.status}`);
  }
  const sentInvoice = await api(ownerContext, "POST", `/api/proxy/invoices/${invoice.body.id}/send`, {});
  check(
    "overdueInvoiceSeededSent",
    sentInvoice.status === 200 && sentInvoice.body?.status === "overdue" &&
      Math.round(Number(sentInvoice.body?.balanceDue) * 100) === Math.round(invoiceAmount * 100),
    `overdue invoice seed failed: send HTTP ${sentInvoice.status}, status=${sentInvoice.body?.status ?? "missing"}, ` +
      `balanceDue=${sentInvoice.body?.balanceDue ?? "missing"}`,
  );
  report.records.invoiceId = invoice.body.id;
  report.records.invoiceNumber = invoice.body.invoiceNumber;

  // Dashboard at all four widths: stat labels render on the overview;
  // screenshots retained per width. The overview preview slices
  // Today's Work to six rows sorted by start (tasks sort last), so in
  // a busy org neither the seeded job (earlier-starting org jobs can
  // outrank it) nor the due-today task is guaranteed a preview row —
  // both are asserted on the full /dashboard/work surface at the same
  // widths instead (run 51017430544 proved the preview assertion
  // cannot hold in the shared TEST Org).
  for (const viewport of evidenceViewports) {
    await goto(ownerPage, "/dashboard");
    await captureSurface({
      page: ownerPage, viewport, sequence: "09v", checkpointName: "s060-today-board",
      expectedTexts: ["Today's Work", "Tasks due today", "Needs you"],
      outDir, report,
    });
    await goto(ownerPage, "/dashboard/work");
    const workText = await bodyText(ownerPage);
    check(
      `dashboardTodayBoard${viewport.name}`,
      innerTextIncludes(workText, todayJobTitle) && innerTextIncludes(workText, dueTodayTaskTitle),
      `full Today's Work at ${viewport.name}px does not carry the seeded job and due-today task`,
    );
  }

  // Continue working is a four-row preview of the draft/ready estimate
  // queue, newest-activity-first (listOrganizationQueue orders by
  // updatedAt desc; today-experience slices progress to 4). Re-touch
  // the seeded draft immediately before the overview read so it ranks
  // first deterministically: in the shared TEST Org, draft/ready
  // estimates touched by other work between seeding and this read
  // could otherwise push it out of the preview. The checklist PATCH
  // is the shipped contract already used above; it records the review
  // time and bumps updatedAt without changing status or totals.
  const draftRetouched = await api(ownerContext, "PATCH", `/api/proxy/estimates/${draftEstimate.body.id}`, {
    exclusionsReviewed: true,
  });
  if (draftRetouched.status !== 200 || draftRetouched.body?.status !== "draft") {
    throw new Error(`S060 draft estimate re-touch failed: HTTP ${draftRetouched.status}, status=${draftRetouched.body?.status ?? "missing"}`);
  }

  // Stat agreement: Active jobs equals the dispatch-summary source and
  // the exact +2 seeded delta; Tasks due today +1 and Needs you +3
  // (overdue task, blocked task, overdue invoice), +4 once the seeded
  // today Job's start has passed and it adds its overdue-work row
  // (needsYouSeededDelta; run 51029851349), or the noticed "—".
  await ownerPage.setViewportSize({ width: 1440, height: 1000 });
  await goto(ownerPage, "/dashboard");
  const afterStats = await readStats(ownerPage);
  const afterSummary = await api(ownerContext, "GET", "/api/proxy/jobs/dispatch-summary");
  const notice = await sourceNoticePresent(ownerPage);
  report.afterSeed = { stats: afterStats, activeJobs: afterSummary.body?.activeJobs ?? null, sourceNotice: notice };
  check(
    "dashboardStatsAgreeWithSources",
    afterSummary.status === 200 &&
      statIsTruthful(afterStats["Active jobs"], afterSummary.body.activeJobs, notice) &&
      afterSummary.body.activeJobs - baselineSummary.body.activeJobs === 2 &&
      statDeltaIsTruthful(baselineStats["Tasks due today"], afterStats["Tasks due today"], 1, notice) &&
      statDeltaIsTruthful(baselineStats["Needs you"], afterStats["Needs you"], needsYouSeededDelta(window.start, Date.now()), notice) &&
      (afterStats["People scheduled"] === "—" ? notice : Number(afterStats["People scheduled"]) >= 1),
    `dashboard stat agreement failed: baseline=${JSON.stringify(baselineStats)} after=${JSON.stringify(afterStats)} ` +
      `summaryActive=${afterSummary.body?.activeJobs} notice=${notice}`,
  );

  const dashboardText = await bodyText(ownerPage);
  check(
    "dashboardProgressEstimatePresent",
    innerTextIncludes(dashboardText, "Continue working") &&
      innerTextIncludes(dashboardText, `${projectName} · ESTIMATE #${draftEstimate.body.version}`),
    "Continue working does not carry the seeded draft estimate",
  );
  check(
    "dashboardRecentProposalNotStale",
    !innerTextIncludes(dashboardText, `${projectName} · follow-up needed`),
    "just-sent proposal is mislabelled as a stale follow-up on the overview",
  );
  check(
    "upcomingContainsSeededJob",
    innerTextIncludes(dashboardText, "Coming up") && innerTextIncludes(dashboardText, upcomingJobTitle),
    "Coming up does not carry the seeded upcoming job",
  );

  // Destinations (dialog canonical links). The job row is opened from
  // the full Today's Work surface — the overview preview may not carry
  // it (six-row slice, above); the estimate row lives on the overview.
  await goto(ownerPage, "/dashboard/work");
  const jobHref = await dialogHref(ownerPage, ownerPage.locator("button.today-work-row").filter({ hasText: todayJobTitle }).first(), "Open work");
  check(
    "jobDestinationCanonical",
    jobHref === `/dispatch?view=all&q=${encodeURIComponent(todayJob.jobNumber)}`,
    `today job destination is ${jobHref ?? "missing"}, expected dispatch queue for ${todayJob.jobNumber}`,
  );
  await goto(ownerPage, "/dashboard");
  const estimateHref = await dialogHref(ownerPage, ownerPage.locator("button").filter({ hasText: `${projectName} · ESTIMATE #${draftEstimate.body.version}` }).first(), "Continue estimate");
  check(
    "estimateDestinationCanonical",
    estimateHref === `/projects/${projectId}/estimates/${draftEstimate.body.id}`,
    `estimate destination is ${estimateHref ?? "missing"}`,
  );

  // Needs You: seeded attention rows labelled with source truth and
  // the invoice amount cent-exact; search scopes to this run's records.
  await goto(ownerPage, "/dashboard/needs-you");
  const search = ownerPage.getByLabel("Search attention items");
  await search.fill(suffix);
  await ownerPage.waitForFunction(
    (title) => (document.body?.innerText ?? "").includes(title),
    overdueTaskTitle,
    { timeout: 30_000 },
  );
  const needsYouText = await bodyText(ownerPage);
  check(
    "needsYouSeededAttentionLabelled",
    innerTextIncludes(needsYouText, overdueTaskTitle) &&
      innerTextIncludes(needsYouText, "Overdue task") &&
      innerTextIncludes(needsYouText, blockedTaskTitle) &&
      innerTextIncludes(needsYouText, "Blocked task") &&
      innerTextIncludes(needsYouText, `Invoice #${invoice.body.invoiceNumber} overdue`) &&
      innerTextIncludes(needsYouText, `${formatUsdCentExact(invoiceAmount)} due`) &&
      innerTextIncludes(needsYouText, `${projectName} · awaiting signature`) &&
      innerTextIncludes(needsYouText, "Unsigned") &&
      !innerTextIncludes(needsYouText, `${projectName} · follow-up needed`),
    "Needs You seeded rows are missing or mislabelled",
  );
  const queueSummary = ownerPage.locator('aside[aria-label="Queue summary"]');
  const queueText = (await queueSummary.innerText().catch(() => "")).trim();
  check(
    "needsYouQueueSummaryTruthful",
    /Overdue invoices/.test(queueText) &&
      /Stale proposals/.test(queueText) &&
      (/loaded|Unavailable/.test(queueText) || /\d+ things? actually waiting on you/.test(queueText)),
    `queue summary is missing or untruthful: "${queueText.replace(/\s+/g, " ").slice(0, 200)}"`,
  );
  for (const viewportName of ["1440", "390"]) {
    const viewport = evidenceViewports.find((entry) => entry.name === viewportName);
    await captureSurface({
      page: ownerPage, viewport, sequence: "09w", checkpointName: "s060-needs-you",
      expectedTexts: [overdueTaskTitle, `Invoice #${invoice.body.invoiceNumber} overdue`],
      outDir, report,
    });
  }

  // Empty/filter state: a scope with no seeded work says so truthfully
  // and offers the clear-filter action; clearing restores the queue.
  await search.fill(`s060-no-match-${suffix}`);
  await ownerPage.waitForFunction(
    () => (document.body?.innerText ?? "").includes("No items match these filters."),
    undefined,
    { timeout: 30_000 },
  );
  const clearButton = ownerPage.getByRole("button", { name: "All actions", exact: true });
  await expectCount(clearButton, 1, "S060 clear-filters action");
  await clearButton.click();
  await ownerPage.waitForFunction(
    (title) => (document.body?.innerText ?? "").includes(title),
    overdueTaskTitle,
    { timeout: 30_000 },
  );
  checks.emptyFilterStateTruthful = true;

  // Remaining destinations: task + proposal via dialog, invoice via
  // its direct Record payment link, each landing on the source record.
  const taskHref = await dialogHref(ownerPage, ownerPage.getByRole("button", { name: `Update task: ${overdueTaskTitle}` }), "Update task");
  check(
    "taskDestinationCanonical",
    taskHref === `/projects/${projectId}?tab=tasks`,
    `overdue task destination is ${taskHref ?? "missing"}`,
  );
  const proposalHref = await dialogHref(ownerPage, ownerPage.getByRole("button", { name: `Review proposal: ${projectName} · awaiting signature` }), "Review proposal");
  check(
    "proposalDestinationCanonical",
    proposalHref === `/projects/${projectId}/proposals/${proposal.body.id}`,
    `proposal destination is ${proposalHref ?? "missing"}`,
  );
  const invoiceLink = ownerPage.locator(
    `a[href="/projects/${projectId}/invoices/${invoice.body.id}#record-payment"]`,
  );
  await expectCount(invoiceLink, 1, "S060 overdue invoice Record payment link");
  await invoiceLink.click();
  await ownerPage.waitForURL(new RegExp(`/projects/${projectId}/invoices/${invoice.body.id}`), { timeout: 60_000 });
  // waitForURL resolves on the soft-navigation URL change while the
  // invoice route's loading skeleton is still rendered; wait for the
  // seeded record itself (run 51093746967 read the skeleton and
  // failed this leg with the amount format already exact).
  await waitForBodyText(ownerPage, [
    `Invoice #${invoice.body.invoiceNumber}`,
    formatUsdCentExact(invoiceAmount),
  ]);
  const invoicePageText = await bodyText(ownerPage);
  check(
    "invoiceDestinationCanonical",
    innerTextIncludes(invoicePageText, `Invoice #${invoice.body.invoiceNumber}`) &&
      innerTextIncludes(invoicePageText, formatUsdCentExact(invoiceAmount)) &&
      (await ownerPage.locator("#record-payment").count()) === 1,
    "invoice destination did not land on the seeded invoice with its amount",
  );

  // Mutation refresh: completing the overdue task removes it from
  // Needs You on reload (no stale row); voiding the invoice does the
  // same for the overdue-invoice row. Search scopes both assertions.
  const completed = await api(ownerContext, "PATCH", `/api/proxy/projects/${projectId}/tasks/${overdueTask.id}`, {
    status: "completed",
  });
  if (completed.status !== 200 || completed.body?.status !== "completed") {
    throw new Error(`S060 overdue task completion failed: HTTP ${completed.status}`);
  }
  await goto(ownerPage, "/dashboard/needs-you");
  await ownerPage.getByLabel("Search attention items").fill(suffix);
  // Wait for the searched queue to settle on the post-mutation truth
  // (blocked row present, completed row gone) instead of reading the
  // pre-filter list; the assertion below is unchanged.
  await ownerPage
    .waitForFunction(
      ([blocked, completed]) => {
        const text = document.body?.innerText ?? "";
        return text.includes(blocked) && !text.includes(completed);
      },
      [blockedTaskTitle, overdueTaskTitle],
      { timeout: 30_000 },
    )
    .catch(() => {});
  const afterCompleteText = await bodyText(ownerPage);
  check(
    "mutationRefreshTaskCompleted",
    !innerTextIncludes(afterCompleteText, overdueTaskTitle) &&
      innerTextIncludes(afterCompleteText, blockedTaskTitle),
    "completed overdue task still renders on Needs You after refresh",
  );

  const voided = await api(ownerContext, "POST", `/api/proxy/invoices/${invoice.body.id}/void`, {});
  if (voided.status !== 200 || voided.body?.status !== "voided") {
    throw new Error(`S060 invoice void failed: HTTP ${voided.status}`);
  }
  await goto(ownerPage, "/dashboard/needs-you");
  await ownerPage.getByLabel("Search attention items").fill(suffix);
  await ownerPage
    .waitForFunction(
      ([blocked, voidedRow]) => {
        const text = document.body?.innerText ?? "";
        return text.includes(blocked) && !text.includes(voidedRow);
      },
      [blockedTaskTitle, `Invoice #${invoice.body.invoiceNumber} overdue`],
      { timeout: 30_000 },
    )
    .catch(() => {});
  const afterVoidText = await bodyText(ownerPage);
  check(
    "mutationRefreshInvoiceVoided",
    !innerTextIncludes(afterVoidText, `Invoice #${invoice.body.invoiceNumber} overdue`) &&
      innerTextIncludes(afterVoidText, blockedTaskTitle),
    "voided invoice still renders as overdue on Needs You after refresh",
  );

  // Technician field presentation: assigned job + linked task present,
  // commercial queues (invoice/proposal/estimate) absent, restricted
  // commercial notice rendered in the capabilities disclosure.
  const technicianContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  contexts.push(technicianContext);
  const technicianPage = await technicianContext.newPage();
  await signIn(technicianPage, parsedBaseUrl, technicianEmail, technicianPassword, "S060 technician");
  const technicianSettings = await api(technicianContext, "GET", "/api/proxy/settings");
  check(
    "technicianIdentityVerified",
    technicianSettings.status === 200 &&
      technicianSettings.body?.currentRole === "technician" &&
      technicianSettings.body?.orgId === expectedOrgId &&
      technicianSettings.body?.currentUserId === technicianUserId,
    `technician settings assertion failed: HTTP ${technicianSettings.status}, role=${technicianSettings.body?.currentRole ?? "missing"}`,
  );
  await goto(technicianPage, "/dashboard");
  // The restricted "Commercial queues" label lives inside the closed
  // capabilities disclosure, which innerText excludes until expanded.
  await expandCapabilitiesDisclosure(technicianPage);
  await waitForBodyText(technicianPage, ["Commercial queues"]);
  const technicianText = await bodyText(technicianPage);
  const technicianHtml = await technicianPage.content();
  // Assigned job + task asserted on the full work surface: the
  // overview preview slices Today's Work to six start-sorted rows
  // (tasks last), so neither is guaranteed a preview row.
  await goto(technicianPage, "/dashboard/work");
  const technicianWorkText = await bodyText(technicianPage);
  await goto(technicianPage, "/dashboard");
  check(
    "technicianFieldPresentation",
    innerTextIncludes(technicianText, "Field crew") &&
      innerTextIncludes(technicianText, "My active jobs") &&
      innerTextIncludes(technicianWorkText, todayJobTitle) &&
      innerTextIncludes(technicianWorkText, dueTodayTaskTitle) &&
      !innerTextIncludes(technicianText, `Invoice #${invoice.body.invoiceNumber}`) &&
      !innerTextIncludes(technicianText, "awaiting signature") &&
      !innerTextIncludes(technicianText, "Continue working") &&
      innerTextIncludes(technicianText, "Commercial queues") &&
      !technicianHtml.includes(foreignJobId),
    "technician Today presentation does not match field permissions",
  );
  const viewport390 = evidenceViewports.find((entry) => entry.name === "390");
  await captureSurface({
    page: technicianPage, viewport: viewport390, sequence: "09x", checkpointName: "s060-technician-today",
    expectedTexts: ["Field crew", "My active jobs"],
    outDir, report,
  });

  // Cross-tenant: the foreign job is neither linked nor readable from
  // the smoke tenant (positive control lives in tenant-isolation).
  await goto(ownerPage, "/dashboard");
  const ownerHtml = await ownerPage.content();
  const foreignRead = await api(ownerContext, "GET", `/api/proxy/jobs/${foreignJobId}`);
  check(
    "foreignJobAbsentAndDenied",
    !ownerHtml.includes(foreignJobId) && denied(foreignRead.status),
    `foreign job leaked into Today or read returned HTTP ${foreignRead.status}`,
  );

  // Shipped source labelling: restricted sources render truthfully in
  // the capabilities disclosure; the independent-failure gap is exact
  // in report.gaps (asserted present, never silently skipped).
  // Expand the capabilities disclosure: the restricted "Site visits"
  // label and its message are collapsed <details> content that
  // innerText excludes (the work-panel subtitle alone must not be
  // what satisfies this leg).
  await expandCapabilitiesDisclosure(ownerPage);
  await waitForBodyText(ownerPage, ["Site visits"]);
  const ownerText = await bodyText(ownerPage);
  check(
    "sourceDegradationGapRecorded",
    innerTextIncludes(ownerText, "Workspace capabilities and access") &&
      innerTextIncludes(ownerText, "Site visits") &&
      innerTextIncludes(ownerText, "organization-wide visit schedule is not available") &&
      report.gaps.length === 2 &&
      report.gaps[0].includes("independent source failure"),
    "restricted source labelling missing or degradation gap not recorded",
  );

  const missing = Object.entries(checks).filter(([, passed]) => passed !== true).map(([name]) => name);
  if (missing.length > 0) {
    throw new Error(`S060 checks did not all pass: ${missing.join(", ")}`);
  }
  report.result = "PASS";
} catch (error) {
  failure = new Error(safeEvidenceError(error));
  report.error = safeEvidenceError(error);
} finally {
  for (const context of contexts) await context.close().catch(() => {});
  await browser.close().catch(() => {});
  await fs.writeFile(path.join(outDir, "s060-today-report.json"), `${JSON.stringify(report, null, 2)}\n`);
}

if (failure) {
  console.error(`::error::[s060-today-evidence] ${failure.message}`);
  process.exit(1);
}
console.log("S060 Today evidence PASS — counts/labels/amounts/destinations agree with seeded sources at 1440/1024/768/390, mutation refresh, empty state, technician presentation, and foreign denial verified; independent-failure and stale-proposal-positive gaps recorded exact");
