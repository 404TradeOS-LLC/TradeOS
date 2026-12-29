import { betaBrowserLaunchOptions, safeEvidenceError } from "./lib/browser-runtime.mjs";
// S102 — certify deposit + payment-schedule terms over HTTP + browser on
// the synthetic TEST Org (staging only): negative schedules refused with
// no partial write, percent + fixed + remainder authoring summing
// cent-exact to the proposal total, send freezing the customer package,
// a post-send live edit never reaching the portal, acceptance freezing
// the sent schedule into a billing plan (deposit due on acceptance,
// past fixed-date milestone due at read time), deposit-due visibility
// contractor-side and in the portal (rounded whole dollars), milestone
// bill -> partial payment -> paid transitions, accepted terms immutable,
// contract snapshot carrying the schedule exact, and technician /
// foreign-tenant / unauthenticated / portal-other-customer denial.
//
// Honesty boundary: legs main cannot support — splitting one payment
// across milestones, a fixed-date cron sweep, the contract-PDF schedule
// section, a direct DB RLS probe — are recorded verbatim as gap records
// (lib/s102-payment-terms.mjs), never asserted around. The contract PDF
// is probed live, so that gap retires itself if the section lands.
// Synthetic records only (example.invalid customer); no payment
// collection (S103 owns portal self-pay, hard-gated). No storage state
// is persisted; no credential or portal token is logged or reported.

import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { assertApprovedRcUrl, deriveEnvironmentFromUrl } from "./lib/rc-target.mjs";
import { pdfProseIncludes, verifyContractPdfDownload } from "./lib/contract-pdf.mjs";
import {
  assessGapRecords,
  assessPlan,
  assessPortalDisplay,
  assessTerms,
  displayDollars,
  expectedScheduleCents,
  fingerprintsEqual,
  gapRecord,
  scheduleFingerprint,
} from "./lib/s102-payment-terms.mjs";
import {
  captureSurface,
  createApi,
  denied,
  masked,
  resolveTechnician,
  signIn,
  uuidPattern,
} from "./lib/scenario-session.mjs";
import { VIEWPORTS } from "./lib/evidence-artifacts.mjs";

const baseUrlInput = process.env.BETA_RC_BASE_URL_RESOLVED;
const ownerEmail = process.env.BETA_SMOKE_EMAIL;
const ownerPassword = process.env.BETA_SMOKE_PASSWORD;
const technicianEmail = process.env.BETA_S056_TECHNICIAN_EMAIL;
const technicianPassword = process.env.BETA_S056_TECHNICIAN_PASSWORD;
const foreignOwnerEmail = process.env.BETA_FOREIGN_OWNER_EMAIL;
const foreignOwnerPassword = process.env.BETA_FOREIGN_OWNER_PASSWORD;
const foreignOwnerOrgId = process.env.BETA_FOREIGN_OWNER_ORG_ID;
const expectedOrg = process.env.BETA_SMOKE_ORG_LABEL;
const expectedOrgId = process.env.BETA_SMOKE_ORG_ID;
const runId = process.env.BETA_RUN_ID;
const allowMutations = process.env.BETA_ALLOW_MUTATIONS === "true";
const outDir = process.env.BETA_EVIDENCE_DIR || "../artifacts/beta-evidence";

function fail(message) {
  console.error(`::error::[s102-payment-terms-evidence] ${message}`);
  process.exit(1);
}

for (const [name, value] of Object.entries({
  BETA_RC_BASE_URL_RESOLVED: baseUrlInput,
  BETA_SMOKE_EMAIL: ownerEmail,
  BETA_SMOKE_PASSWORD: ownerPassword,
  BETA_S056_TECHNICIAN_EMAIL: technicianEmail,
  BETA_S056_TECHNICIAN_PASSWORD: technicianPassword,
  BETA_FOREIGN_OWNER_EMAIL: foreignOwnerEmail,
  BETA_FOREIGN_OWNER_PASSWORD: foreignOwnerPassword,
  BETA_FOREIGN_OWNER_ORG_ID: foreignOwnerOrgId,
  BETA_SMOKE_ORG_LABEL: expectedOrg,
  BETA_SMOKE_ORG_ID: expectedOrgId,
  BETA_RUN_ID: runId,
})) {
  if (!value) fail(`${name} is required for S102 payment-terms evidence.`);
}
if (!uuidPattern.test(expectedOrgId)) {
  fail("BETA_SMOKE_ORG_ID must pin the synthetic TEST Org UUID before S102 capture.");
}
if (!uuidPattern.test(foreignOwnerOrgId) || foreignOwnerOrgId.toLowerCase() === expectedOrgId.toLowerCase()) {
  fail("BETA_FOREIGN_OWNER_ORG_ID must identify a distinct foreign fixture tenant before S102 capture.");
}
if (!allowMutations) fail("BETA_ALLOW_MUTATIONS=true is required for S102 payment-terms evidence.");
if (process.env.BETA_USE_TEST_ORG !== "true") {
  fail("BETA_USE_TEST_ORG=true is required: S102 mutations run only under the pinned synthetic TEST Org credential pair, never an arbitrary configured org.");
}

let parsedBaseUrl;
try {
  parsedBaseUrl = assertApprovedRcUrl(baseUrlInput);
} catch (error) {
  fail(error.message);
}
if (deriveEnvironmentFromUrl(parsedBaseUrl.origin) !== "staging") {
  fail("S102 payment-terms evidence is staging-only: it authors schedules, accepts a proposal, bills milestones, and records payments, and must never run against a preview or production target.");
}

await fs.mkdir(outDir, { recursive: true });

const checks = {
  stagingTargetVerified: false,
  ownerIdentityVerified: false,
  technicianIdentityVerified: false,
  foreignOwnerIdentityVerified: false,
  estimateFinalizedCentExact: false,
  negativeSchedulesRefusedNoPartialWrite: false,
  termsAuthoredCentExact: false,
  proposalSentFrozenTerms: false,
  postSendEditPersistedLive: false,
  editAfterSendPortalStillFrozen: false,
  acceptanceFreezesBillingPlan: false,
  depositDueVisibility: false,
  fixedDateDueReadTime: false,
  portalScheduleRoundedWholeDollars: false,
  milestoneBillPartialPayTransitions: false,
  acceptedTermsImmutable409: false,
  contractSnapshotScheduleExact: false,
  contractPdfScheduleOrGapRecorded: false,
  technicianWriteDenied403: false,
  foreignTenantDenied: false,
  unauthenticatedDenied401: false,
  portalOwnOrgOnly: false,
  browserSurfaces1440: false,
  browserSurfaces390: false,
  observabilityGapsRecorded: false,
};

const legs = {
  paymentSplittingAcrossMilestones: false,
  fixedDateCronSweep: false,
  contractPdfScheduleSection: false,
  directRlsProbe: false,
};
const gaps = [];

const report = {
  generatedAt: new Date().toISOString(),
  runId,
  baseUrl: parsedBaseUrl.origin,
  expectedOrganization: expectedOrg,
  expectedOrganizationId: expectedOrgId,
  owner: null,
  records: {},
  amountsCents: {},
  negativeProbes: [],
  denialProbes: [],
  contractPdf: null,
  legs,
  gaps,
  screenshots: [],
  checks,
  result: "FAIL",
};

function check(name, condition, message) {
  if (!condition) throw new Error(message);
  checks[name] = true;
}

const api = createApi(parsedBaseUrl);
const cents = (value) => Math.round(Number(value) * 100);
const suffix = String(runId).replace(/[^a-zA-Z0-9-]/g, "-").toLowerCase();
const customerName = `S102 Schedule Customer ${suffix}`;
const customerEmail = `s102-${suffix}@example.invalid`;
const projectName = `S102 Schedule Project ${suffix}`;
const scope = `S102 certification scope ${suffix}: remove glued-down linoleum and install the flooring material allowance.`;
// The canonical fixed-price estimate (S054/S058): 510000c subtotal cost,
// +10% overhead, 20% markup, 7% tax on the taxable share = 710507c.
const totalCents = 710507;
const depositBp = 2500;
const fixedCents = 200001;
const expected = expectedScheduleCents(totalCents, { depositBp, fixedCents });
const pastDueDate = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
const labels = {
  deposit: `S102 deposit ${suffix}`,
  fixed: `S102 progress ${suffix}`,
  final: `S102 balance ${suffix}`,
};
const scheduleV1 = {
  rows: [
    { kind: "deposit", label: labels.deposit, basis: "percent", percentBp: depositBp, dueTrigger: "on_acceptance" },
    { kind: "milestone", label: labels.fixed, basis: "fixed", fixedCents, dueTrigger: "fixed_date", dueDate: pastDueDate },
    { kind: "final", label: labels.final, basis: "remainder", dueTrigger: "on_completion" },
  ],
  paymentTermsNote: `S102 schedule note ${suffix}`,
};
// Post-send live edit: same total, different split. The portal and the
// acceptance freeze must keep showing/billing V1, never this.
const scheduleV2 = {
  rows: [
    { kind: "deposit", label: labels.deposit, basis: "percent", percentBp: 3000, dueTrigger: "on_acceptance" },
    { kind: "milestone", label: labels.fixed, basis: "fixed", fixedCents, dueTrigger: "fixed_date", dueDate: pastDueDate },
    { kind: "final", label: labels.final, basis: "remainder", dueTrigger: "on_completion" },
  ],
  paymentTermsNote: `S102 edited note ${suffix}`,
};
const probeSignatureDataUrl =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=";
const viewports = VIEWPORTS.filter((viewport) => ["1440", "390"].includes(viewport.name));

// Issue + redeem a portal magic link exactly as the customer would
// (S054 precedent). The raw token never leaves this function scope.
async function openPortalSession(browser, ownerContext, customerId, contexts) {
  const issued = await api(ownerContext, "POST", "/api/proxy/customer-portal/access-tokens", { customerId });
  if (issued.status !== 201 || typeof issued.body?.token !== "string" || issued.body.token.length < 40) {
    throw new Error(`customer portal access-token issuance failed: HTTP ${issued.status}`);
  }
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  contexts.push(context);
  const page = await context.newPage();
  try {
    await page.goto(
      new URL(`/customer-portal/access?token=${encodeURIComponent(issued.body.token)}`, parsedBaseUrl).toString(),
      { waitUntil: "networkidle", timeout: 60_000 },
    );
    await page.getByRole("button", { name: "Continue to customer portal", exact: true }).click();
    await page.waitForURL(
      (url) => url.origin === parsedBaseUrl.origin && url.pathname === "/customer-portal",
      { timeout: 60_000 },
    );
    await page.waitForLoadState("networkidle");
  } catch {
    throw new Error("customer portal access redemption failed; verify the staging portal issuance path.");
  }
  return { context, page };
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

  // Seed the canonical priced estimate -> finalized -> proposal.
  const customer = await api(ownerContext, "POST", "/api/proxy/customers", {
    name: customerName,
    email: customerEmail,
  });
  if (customer.status !== 201 || !uuidPattern.test(customer.body?.id ?? "")) {
    throw new Error(`S102 customer creation failed: HTTP ${customer.status}`);
  }
  const customerId = customer.body.id;
  const project = await api(ownerContext, "POST", "/api/proxy/projects", {
    customerId,
    name: projectName,
    jobType: "S102 certification",
    siteAddress: "100 S102 Evidence Way",
    simpleScope: scope,
  });
  if (project.status !== 201 || !uuidPattern.test(project.body?.id ?? "")) {
    throw new Error(`S102 project creation failed: HTTP ${project.status}`);
  }
  const projectId = project.body.id;
  const estimate = await api(ownerContext, "POST", "/api/proxy/estimates", { projectId });
  if (estimate.status !== 201 || !uuidPattern.test(estimate.body?.id ?? "")) {
    throw new Error(`S102 estimate creation failed: HTTP ${estimate.status}`);
  }
  const estimateId = estimate.body.id;
  for (const line of [
    { description: "Remove glued-down linoleum", quantity: 850, unitCost: 1.25, unitOfMeasure: "SF", section: "Demolition", costType: "labor" },
    { description: "Flooring material allowance", quantity: 850, unitCost: 4.75, unitOfMeasure: "SF", section: "Reconstruction / Finish", costType: "material", taxable: true },
  ]) {
    const added = await api(ownerContext, "POST", `/api/proxy/estimates/${estimateId}/line-items`, line);
    if (added.status !== 201) throw new Error(`S102 estimate line "${line.description}" failed: HTTP ${added.status}`);
  }
  const overheadTax = await api(ownerContext, "PATCH", `/api/proxy/estimates/${estimateId}`, { overheadPct: 10, taxPct: 7 });
  if (overheadTax.status !== 200) throw new Error(`S102 overhead/tax save failed: HTTP ${overheadTax.status}`);
  const markup = await api(ownerContext, "POST", `/api/proxy/estimates/${estimateId}/pricing-mode`, { mode: "markup", markupPct: 20 });
  if (markup.status !== 200) throw new Error(`S102 markup save failed: HTTP ${markup.status}`);
  const checklist = await api(ownerContext, "PATCH", `/api/proxy/estimates/${estimateId}`, {
    exclusionsReviewed: true,
    priceSourcesReviewed: true,
  });
  if (checklist.status !== 200) throw new Error(`S102 readiness checklist save failed: HTTP ${checklist.status}`);
  const finalized = await api(ownerContext, "POST", `/api/proxy/estimates/${estimateId}/finalize`, {});
  const finalizedEstimate = await api(ownerContext, "GET", `/api/proxy/estimates/${estimateId}`);
  check(
    "estimateFinalizedCentExact",
    finalized.status === 200 &&
      finalizedEstimate.body?.status === "ready" &&
      cents(finalizedEstimate.body?.totalPrice) === totalCents,
    `estimate finalization assertion failed: finalize HTTP ${finalized.status}, totalCents=${cents(finalizedEstimate.body?.totalPrice)}`,
  );

  const proposal = await api(ownerContext, "POST", "/api/proxy/proposals", { estimateId, scopeOfWork: scope });
  if (proposal.status !== 201 || !uuidPattern.test(proposal.body?.id ?? "") ||
      cents(proposal.body?.finalPrice) !== totalCents) {
    throw new Error(`S102 proposal creation failed: HTTP ${proposal.status}, finalPriceCents=${cents(proposal.body?.finalPrice)}`);
  }
  const proposalId = proposal.body.id;
  report.records = { customerId, projectId, estimateId, proposalId };
  report.amountsCents = { totalCents, ...expected };

  const getTerms = (context) => api(context, "GET", `/api/proxy/proposals/${proposalId}/payment-terms`);
  const putTerms = (context, body) => api(context, "PUT", `/api/proxy/proposals/${proposalId}/payment-terms`, body);

  // Negatives first, on the draft: every invalid schedule refused 400
  // and the stored terms stay absent — no partial write, ever.
  const negativeBodies = [
    ["rows-over-total", { rows: [
      { kind: "deposit", label: labels.deposit, basis: "fixed", fixedCents: totalCents + 1, dueTrigger: "on_acceptance" },
      { kind: "final", label: labels.final, basis: "remainder", dueTrigger: "on_completion" },
    ] }],
    ["sum-mismatch-percent-only", { rows: [
      { kind: "deposit", label: labels.deposit, basis: "percent", percentBp: 5000, dueTrigger: "on_acceptance" },
    ] }],
    ["percent-over-100", { rows: [
      { kind: "deposit", label: labels.deposit, basis: "percent", percentBp: 10001, dueTrigger: "on_acceptance" },
    ] }],
    ["percent-zero", { rows: [
      { kind: "deposit", label: labels.deposit, basis: "percent", percentBp: 0, dueTrigger: "on_acceptance" },
      { kind: "final", label: labels.final, basis: "remainder", dueTrigger: "on_completion" },
    ] }],
    ["fixed-zero", { rows: [
      { kind: "deposit", label: labels.deposit, basis: "fixed", fixedCents: 0, dueTrigger: "on_acceptance" },
      { kind: "final", label: labels.final, basis: "remainder", dueTrigger: "on_completion" },
    ] }],
    ["fixed-negative", { rows: [
      { kind: "deposit", label: labels.deposit, basis: "fixed", fixedCents: -500, dueTrigger: "on_acceptance" },
      { kind: "final", label: labels.final, basis: "remainder", dueTrigger: "on_completion" },
    ] }],
  ];
  for (const [name, body] of negativeBodies) {
    const probe = await putTerms(ownerContext, body);
    report.negativeProbes.push({ name, status: probe.status });
    if (probe.status !== 400) {
      throw new Error(`negative schedule "${name}" returned HTTP ${probe.status}, expected 400`);
    }
  }
  const termsAfterNegatives = await getTerms(ownerContext);
  check(
    "negativeSchedulesRefusedNoPartialWrite",
    termsAfterNegatives.status === 200 && termsAfterNegatives.body === null,
    `terms after negative probes: HTTP ${termsAfterNegatives.status}, body ${termsAfterNegatives.body === null ? "null" : "present"} — a refused schedule left a partial write`,
  );

  // Author V1: percent deposit + fixed progress + remainder balance.
  const authored = await putTerms(ownerContext, scheduleV1);
  const authoredProblems = assessTerms(authored.body, { proposalId, totalCents });
  const reread = await getTerms(ownerContext);
  const rereadProblems = assessTerms(reread.body, { proposalId, totalCents });
  const amountsOf = (terms) => (terms?.rows ?? []).map((row) => row.amountCents);
  check(
    "termsAuthoredCentExact",
    authored.status === 200 && authoredProblems.length === 0 &&
      reread.status === 200 && rereadProblems.length === 0 &&
      JSON.stringify(amountsOf(authored.body)) ===
        JSON.stringify([expected.depositCents, expected.fixedCents, expected.remainderCents]) &&
      fingerprintsEqual(scheduleFingerprint(reread.body.rows), scheduleFingerprint(authored.body.rows)),
    `terms authoring assertion failed: HTTP ${authored.status}/${reread.status}, problems=${[...authoredProblems, ...rereadProblems].join("; ")}, amounts=${amountsOf(authored.body).join(",")}`,
  );
  const frozenRows = authored.body.rows;

  // Proposal authoring surface at both retained widths (packet leg 6).
  for (const viewport of viewports) {
    await ownerPage.goto(
      new URL(`/projects/${projectId}/proposals/${proposalId}`, parsedBaseUrl).toString(),
      { waitUntil: "networkidle", timeout: 60_000 },
    );
    await captureSurface({
      page: ownerPage,
      viewport,
      sequence: "09s",
      checkpointName: "s102-proposal-schedule",
      expectedTexts: [projectName, "Payment schedule", "Deposit / first payment"],
      outDir,
      report,
    });
  }

  // Send freezes the customer package; a later live edit (V2) must not
  // reach the portal or the acceptance freeze.
  const sent = await api(ownerContext, "POST", `/api/proxy/proposals/${proposalId}/send`, {});
  check(
    "proposalSentFrozenTerms",
    sent.status === 200 && sent.body?.status === "sent",
    `proposal send failed: HTTP ${sent.status}, status=${sent.body?.status ?? "missing"}`,
  );
  const edited = await putTerms(ownerContext, scheduleV2);
  if (edited.status !== 200) throw new Error(`post-send live terms edit failed: HTTP ${edited.status}`);
  const liveAfterEdit = await api(ownerContext, "GET", `/api/proxy/proposals/${proposalId}/payment-terms`);
  check(
    "postSendEditPersistedLive",
    liveAfterEdit.status === 200 &&
      liveAfterEdit.body?.paymentTermsNote === scheduleV2.paymentTermsNote &&
      liveAfterEdit.body?.rows?.[0]?.percentBp === 3000,
    `post-send edit did not persist live: HTTP ${liveAfterEdit.status}, note=${liveAfterEdit.body?.paymentTermsNote ?? "missing"}`,
  );

  const portal = await openPortalSession(browser, ownerContext, customerId, contexts);
  const portalProposal = await api(portal.context, "GET", `/api/customer-portal/proposals/${proposalId}`);
  const portalTermsProblems = assessTerms(portalProposal.body?.paymentTerms, { proposalId, totalCents });
  const portalDisplayProblems = assessPortalDisplay(portalProposal.body?.paymentScheduleDisplay, frozenRows);
  check(
    "editAfterSendPortalStillFrozen",
    portalProposal.status === 200 && portalTermsProblems.length === 0 &&
      fingerprintsEqual(scheduleFingerprint(portalProposal.body.paymentTerms.rows), scheduleFingerprint(frozenRows)) &&
      portalProposal.body.paymentTerms.paymentTermsNote === scheduleV1.paymentTermsNote,
    `portal terms after live edit: HTTP ${portalProposal.status}, problems=${portalTermsProblems.join("; ")} — post-send edit leaked to the customer`,
  );
  check(
    "portalScheduleRoundedWholeDollars",
    portalDisplayProblems.length === 0 &&
      portalProposal.body.paymentScheduleDisplay.totalDisplayDollars === displayDollars(totalCents),
    `portal display assertion failed: ${portalDisplayProblems.join("; ")}`,
  );

  // Staff-recorded acceptance freezes the SENT schedule into the plan.
  const accepted = await api(ownerContext, "POST", `/api/proxy/proposals/${proposalId}/accept`, {
    signerName: customerName,
    signatureDataUrl: probeSignatureDataUrl,
  });
  if (accepted.status !== 200 || accepted.body?.status !== "accepted") {
    throw new Error(`proposal acceptance failed: HTTP ${accepted.status}, status=${accepted.body?.status ?? "missing"}`);
  }
  const planRead = await api(ownerContext, "GET", `/api/proxy/projects/${projectId}/billing-plan`);
  const planProblems = assessPlan(planRead.body, { projectId, proposalId, totalCents });
  const plan = planRead.body;
  check(
    "acceptanceFreezesBillingPlan",
    planRead.status === 200 && planProblems.length === 0 &&
      fingerprintsEqual(scheduleFingerprint(plan.milestones), scheduleFingerprint(frozenRows)),
    `billing plan assertion failed: HTTP ${planRead.status}, problems=${planProblems.join("; ")} — plan does not match the sent schedule cent-exact`,
  );
  report.records.billingPlanId = plan.id;
  const [depositMilestone, fixedMilestone, finalMilestone] = plan.milestones;

  // Deposit due on acceptance + past fixed-date due at read time, both
  // visible in the org due queue; final (on_completion) stays scheduled.
  const dueQueue = await api(ownerContext, "GET", "/api/proxy/billing-milestones/due?limit=100");
  const dueRows = Array.isArray(dueQueue.body) ? dueQueue.body : [];
  const dueIds = new Set(dueRows.map((entry) => entry.id));
  // The org-wide due queue is bounded (100, deposits/older first) on a
  // shared TEST Org, so absence from a truncated queue proves nothing
  // about this run's milestones — the scoped billing-plan read above
  // is the authority for their status. Queue presence is asserted
  // only when the queue is provably untruncated; a scheduled final
  // milestone appearing in the queue fails either way.
  const dueQueueTruncated = dueRows.length >= 100;
  check(
    "depositDueVisibility",
    plan.depositDue === true && depositMilestone.status === "due" &&
      dueQueue.status === 200 &&
      (dueQueueTruncated || dueIds.has(depositMilestone.id)),
    `deposit-due assertion failed: depositDue=${plan.depositDue}, deposit status=${depositMilestone.status}, in due queue=${dueIds.has(depositMilestone.id)}, queueTruncated=${dueQueueTruncated}`,
  );
  check(
    "fixedDateDueReadTime",
    fixedMilestone.status === "due" &&
      (dueQueueTruncated || dueIds.has(fixedMilestone.id)) &&
      finalMilestone.status === "scheduled" && !dueIds.has(finalMilestone.id),
    `fixed-date assertion failed: fixed status=${fixedMilestone.status} inQueue=${dueIds.has(fixedMilestone.id)}, final status=${finalMilestone.status} inQueue=${dueIds.has(finalMilestone.id)}, queueTruncated=${dueQueueTruncated}`,
  );

  // Browser: contractor project page cent-exact + Deposit due badge,
  // portal project page rounded whole dollars, at 1440 and 390.
  for (const viewport of viewports) {
    await ownerPage.goto(new URL(`/projects/${projectId}`, parsedBaseUrl).toString(), {
      waitUntil: "networkidle",
      timeout: 60_000,
    });
    await captureSurface({
      page: ownerPage,
      viewport,
      sequence: "09t",
      checkpointName: "s102-billing-plan",
      expectedTexts: [
        "Payment schedule",
        "Deposit due",
        labels.deposit,
        `$${(expected.depositCents / 100).toLocaleString("en-US", { minimumFractionDigits: 2 })}`,
      ],
      outDir,
      report,
    });
    await portal.page.goto(new URL(`/customer-portal/projects/${projectId}`, parsedBaseUrl).toString(), {
      waitUntil: "networkidle",
      timeout: 60_000,
    });
    await captureSurface({
      page: portal.page,
      viewport,
      sequence: "09u",
      checkpointName: "s102-portal-schedule",
      expectedTexts: [
        "Payment schedule",
        "Deposit due",
        labels.deposit,
        // Whole dollars only: not a prefix of a cent-exact amount.
        new RegExp(
          `\\$${displayDollars(expected.depositCents).toLocaleString("en-US")}(?!\\.\\d)`,
        ),
      ],
      outDir,
      report,
    });
    checks[`browserSurfaces${viewport.name}`] = true;
  }

  // Accepted terms are immutable in place (409), plan untouched.
  const editAccepted = await putTerms(ownerContext, scheduleV1);
  const planAfterEditAttempt = await api(ownerContext, "GET", `/api/proxy/projects/${projectId}/billing-plan`);
  check(
    "acceptedTermsImmutable409",
    editAccepted.status === 409 &&
      fingerprintsEqual(scheduleFingerprint(planAfterEditAttempt.body?.milestones), scheduleFingerprint(frozenRows)),
    `edit of accepted terms returned HTTP ${editAccepted.status}, expected 409 with the plan unchanged`,
  );

  // Contract snapshot carries the accepted schedule exact; the PDF is
  // probed live for a schedule section (gap on main, retires itself).
  const contract = await api(ownerContext, "POST", "/api/proxy/contracts", { proposalId });
  if (contract.status !== 201 || !uuidPattern.test(contract.body?.id ?? "")) {
    throw new Error(`S102 contract creation failed: HTTP ${contract.status}`);
  }
  const contractId = contract.body.id;
  report.records.contractId = contractId;
  const snapshot = contract.body?.snapshot ?? null;
  const snapshotMilestones = snapshot?.paymentMilestones ?? null;
  check(
    "contractSnapshotScheduleExact",
    snapshot?.billingPlanId === plan.id &&
      Array.isArray(snapshotMilestones) &&
      fingerprintsEqual(
        scheduleFingerprint(snapshotMilestones),
        scheduleFingerprint(frozenRows),
      ),
    "contract snapshot does not carry the accepted schedule exact (billingPlanId/paymentMilestones)",
  );
  const contractPdf = await verifyContractPdfDownload({
    request: ownerContext.request,
    baseUrl: parsedBaseUrl.origin,
    contractId,
  });
  const pdfAmount = (centsValue) =>
    `$${(centsValue / 100).toLocaleString("en-US", { minimumFractionDigits: 2 })}`;
  const pdfHasSchedule =
    [labels.deposit, labels.fixed, labels.final].every((label) =>
      pdfProseIncludes(contractPdf.text, label),
    ) &&
    // Contract PDF schedule renders rounded whole dollars.
    [expected.depositCents, expected.fixedCents, expected.remainderCents].every((centsValue) =>
      pdfProseIncludes(contractPdf.text, `$${displayDollars(centsValue).toLocaleString("en-US")}`),
    );
  report.contractPdf = { bytes: contractPdf.bytes, sha256: contractPdf.sha256, scheduleSectionRendered: pdfHasSchedule };
  if (pdfHasSchedule) {
    legs.contractPdfScheduleSection = true;
  } else {
    gaps.push(gapRecord("contract-pdf-schedule-section-not-rendered"));
  }
  check(
    "contractPdfScheduleOrGapRecorded",
    pdfProseIncludes(contractPdf.text, projectName) &&
      pdfProseIncludes(contractPdf.text, scope) &&
      pdfProseIncludes(contractPdf.text, pdfAmount(totalCents)) &&
      cents(snapshot?.contractAmount) === totalCents,
    "contract PDF does not render project, scope, and amount truthfully",
  );

  // Milestone lifecycle: bill deposit -> invoiced; partial payment ->
  // partially_paid with cent-exact balance; remainder -> paid. The
  // fixed milestone stays due/unbilled throughout (no cross-allocation).
  const billed = await api(ownerContext, "POST", `/api/proxy/billing-milestones/${depositMilestone.id}/bill`, {});
  if (![200, 201].includes(billed.status) || !uuidPattern.test(billed.body?.invoiceId ?? "")) {
    throw new Error(`deposit milestone bill failed: HTTP ${billed.status}`);
  }
  const depositInvoiceId = billed.body.invoiceId;
  report.records.depositInvoiceId = depositInvoiceId;
  const planAfterBill = await api(ownerContext, "GET", `/api/proxy/projects/${projectId}/billing-plan`);
  const depositAfterBill = planAfterBill.body?.milestones?.find((m) => m.id === depositMilestone.id);
  const invoiceRead = await api(ownerContext, "GET", `/api/proxy/invoices/${depositInvoiceId}`);
  const partialCents = Math.floor(expected.depositCents / 2);
  const paymentBody = (amountCents, label) => ({
    amount: amountCents / 100,
    paymentDate: new Date().toISOString(),
    method: "S102 synthetic check",
    reference: `s102-${label}-${suffix}`,
  });
  const sentInvoice = await api(ownerContext, "POST", `/api/proxy/invoices/${depositInvoiceId}/send`, {});
  if (sentInvoice.status !== 200) throw new Error(`deposit invoice send failed: HTTP ${sentInvoice.status}`);
  const partial = await api(ownerContext, "POST", `/api/proxy/invoices/${depositInvoiceId}/payments`, paymentBody(partialCents, "partial"));
  const planAfterPartial = await api(ownerContext, "GET", `/api/proxy/projects/${projectId}/billing-plan`);
  const depositAfterPartial = planAfterPartial.body?.milestones?.find((m) => m.id === depositMilestone.id);
  const fixedAfterPartial = planAfterPartial.body?.milestones?.find((m) => m.id === fixedMilestone.id);
  const remainderPayment = await api(
    ownerContext,
    "POST",
    `/api/proxy/invoices/${depositInvoiceId}/payments`,
    paymentBody(expected.depositCents - partialCents, "remainder"),
  );
  const planAfterPaid = await api(ownerContext, "GET", `/api/proxy/projects/${projectId}/billing-plan`);
  const planAfterPaidProblems = assessPlan(planAfterPaid.body, { projectId, proposalId, totalCents });
  const depositAfterPaid = planAfterPaid.body?.milestones?.find((m) => m.id === depositMilestone.id);
  check(
    "milestoneBillPartialPayTransitions",
    depositAfterBill?.status === "invoiced" && depositAfterBill?.invoiceId === depositInvoiceId &&
      cents(invoiceRead.body?.amount) === expected.depositCents &&
      invoiceRead.body?.billingMilestoneId === depositMilestone.id &&
      partial.status === 201 &&
      depositAfterPartial?.status === "partially_paid" &&
      depositAfterPartial?.paidCents === partialCents &&
      depositAfterPartial?.balanceCents === expected.depositCents - partialCents &&
      fixedAfterPartial?.status === "due" && fixedAfterPartial?.paidCents === 0 &&
      remainderPayment.status === 201 &&
      depositAfterPaid?.status === "paid" &&
      depositAfterPaid?.paidCents === expected.depositCents &&
      depositAfterPaid?.balanceCents === 0 &&
      planAfterPaid.body?.depositDue === false &&
      planAfterPaidProblems.length === 0,
    `milestone transition assertion failed: billed=${depositAfterBill?.status}, partial HTTP ${partial.status} status=${depositAfterPartial?.status} paid=${depositAfterPartial?.paidCents}, remainder HTTP ${remainderPayment.status} status=${depositAfterPaid?.status}, problems=${planAfterPaidProblems.join("; ")}`,
  );

  // Technician: billing.read only — reads allowed, every write 403.
  await resolveTechnician(api, ownerContext, technicianEmail);
  const technicianContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  contexts.push(technicianContext);
  const technicianPage = await technicianContext.newPage();
  await signIn(technicianPage, parsedBaseUrl, technicianEmail, technicianPassword, "S056 technician");
  const technicianSettings = await api(technicianContext, "GET", "/api/proxy/settings");
  check(
    "technicianIdentityVerified",
    technicianSettings.status === 200 &&
      technicianSettings.body?.currentRole === "technician" &&
      technicianSettings.body?.orgId === expectedOrgId,
    `technician settings assertion failed: HTTP ${technicianSettings.status}, role=${technicianSettings.body?.currentRole ?? "missing"}`,
  );
  const technicianProbes = [];
  for (const [method, route, data] of [
    ["PUT", `/api/proxy/proposals/${proposalId}/payment-terms`, scheduleV1],
    ["DELETE", `/api/proxy/proposals/${proposalId}/payment-terms`, undefined],
    ["POST", `/api/proxy/billing-milestones/${fixedMilestone.id}/bill`, {}],
    ["POST", `/api/proxy/billing-milestones/${finalMilestone.id}/mark-due`, {}],
    ["POST", `/api/proxy/billing-milestones/${finalMilestone.id}/waive`, { reason: "S102 technician probe" }],
    ["PUT", "/api/proxy/settings/payment-terms-defaults", scheduleV1],
  ]) {
    const probe = await api(technicianContext, method, route, data);
    technicianProbes.push({ actor: "technician", route: `${method} ${route}`, status: probe.status });
  }
  report.denialProbes.push(...technicianProbes);
  check(
    "technicianWriteDenied403",
    technicianProbes.every((probe) => probe.status === 403),
    `technician payment-terms write probes returned ${technicianProbes.map((p) => p.status).join(",")}, expected 403 for all`,
  );

  // Foreign tenant: positive-control identity, run records invisible,
  // every read/write on run ids denied, own due queue carries none.
  const foreignContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  contexts.push(foreignContext);
  const foreignPage = await foreignContext.newPage();
  await signIn(foreignPage, parsedBaseUrl, foreignOwnerEmail, foreignOwnerPassword, "foreign owner");
  const foreignSettings = await api(foreignContext, "GET", "/api/proxy/settings");
  check(
    "foreignOwnerIdentityVerified",
    foreignSettings.status === 200 &&
      ["owner", "admin"].includes(foreignSettings.body?.currentRole) &&
      foreignSettings.body?.orgId === foreignOwnerOrgId,
    `foreign owner settings assertion failed: HTTP ${foreignSettings.status}, role=${foreignSettings.body?.currentRole ?? "missing"}`,
  );
  const foreignProbes = [];
  for (const [method, route, data] of [
    ["GET", `/api/proxy/proposals/${proposalId}/payment-terms`, undefined],
    ["PUT", `/api/proxy/proposals/${proposalId}/payment-terms`, scheduleV1],
    ["GET", `/api/proxy/projects/${projectId}/billing-plan`, undefined],
    ["GET", `/api/proxy/projects/${projectId}/billing-plans`, undefined],
    ["POST", `/api/proxy/billing-milestones/${fixedMilestone.id}/bill`, {}],
    ["POST", `/api/proxy/billing-milestones/${fixedMilestone.id}/mark-due`, {}],
    ["POST", `/api/proxy/billing-milestones/${fixedMilestone.id}/waive`, { reason: "S102 foreign probe" }],
  ]) {
    const probe = await api(foreignContext, method, route, data);
    // Org-filtered billing-plan reads return 200 with null/[] for a
    // foreign project (isolation working, nothing leaked); every
    // other probe must be a hard denial.
    const emptyScoped =
      method === "GET" &&
      route.includes("/billing-plan") &&
      probe.status === 200 &&
      (probe.body === null || (Array.isArray(probe.body) && probe.body.length === 0));
    foreignProbes.push({
      actor: "foreign-owner",
      route: `${method} ${route}`,
      status: probe.status,
      emptyScoped,
    });
  }
  const foreignDue = await api(foreignContext, "GET", "/api/proxy/billing-milestones/due?limit=100");
  report.denialProbes.push(...foreignProbes);
  const runMilestoneIds = new Set(plan.milestones.map((m) => m.id));
  check(
    "foreignTenantDenied",
    foreignProbes.every((probe) => denied(probe.status) || probe.emptyScoped) &&
      foreignDue.status === 200 &&
      (Array.isArray(foreignDue.body) ? foreignDue.body : []).every((entry) => !runMilestoneIds.has(entry.id)),
    `foreign tenant denial failed: probes=${foreignProbes.map((p) => p.status).join(",")}, due HTTP ${foreignDue.status}`,
  );

  // Portal other-customer: same org, different customer — run proposal
  // and project (and therefore schedule/plan) are invisible.
  const otherCustomer = await api(ownerContext, "POST", "/api/proxy/customers", {
    name: `S102 Other Customer ${suffix}`,
    email: `s102-other-${suffix}@example.invalid`,
  });
  if (otherCustomer.status !== 201 || !uuidPattern.test(otherCustomer.body?.id ?? "")) {
    throw new Error(`S102 other-customer creation failed: HTTP ${otherCustomer.status}`);
  }
  const otherPortal = await openPortalSession(browser, ownerContext, otherCustomer.body.id, contexts);
  const otherProposal = await api(otherPortal.context, "GET", `/api/customer-portal/proposals/${proposalId}`);
  const otherProject = await api(otherPortal.context, "GET", `/api/customer-portal/projects/${projectId}`);
  report.denialProbes.push(
    { actor: "portal-other-customer", route: "GET portal proposal (run id)", status: otherProposal.status },
    { actor: "portal-other-customer", route: "GET portal project (run id)", status: otherProject.status },
  );
  check(
    "portalOwnOrgOnly",
    denied(otherProposal.status) && denied(otherProject.status),
    `portal other-customer denial failed: proposal HTTP ${otherProposal.status}, project HTTP ${otherProject.status}`,
  );

  // Unauthenticated probes through the shipped proxy.
  const anonContext = await browser.newContext();
  contexts.push(anonContext);
  const anonProbes = [];
  for (const [method, route, data] of [
    ["GET", `/api/proxy/proposals/${proposalId}/payment-terms`, undefined],
    ["PUT", `/api/proxy/proposals/${proposalId}/payment-terms`, scheduleV1],
    ["GET", `/api/proxy/projects/${projectId}/billing-plan`, undefined],
    ["GET", "/api/proxy/billing-milestones/due", undefined],
    ["POST", `/api/proxy/billing-milestones/${fixedMilestone.id}/bill`, {}],
  ]) {
    const probe = await api(anonContext, method, route, data);
    anonProbes.push({ actor: "unauthenticated", route: `${method} ${route}`, status: probe.status });
  }
  report.denialProbes.push(...anonProbes);
  check(
    "unauthenticatedDenied401",
    anonProbes.every((probe) => probe.status === 401),
    `unauthenticated payment-terms probes returned ${anonProbes.map((p) => p.status).join(",")}, expected 401 for all`,
  );

  // Unbuilt legs: recorded exact, never asserted around.
  gaps.push(
    gapRecord("payment-splitting-not-built"),
    gapRecord("fixed-date-cron-sweep-not-built"),
    gapRecord("direct-rls-probe-not-available"),
  );
  const gapProblems = assessGapRecords(gaps, legs);
  check(
    "observabilityGapsRecorded",
    gapProblems.length === 0,
    `gap record problems: ${gapProblems.join("; ")}`,
  );

  const missing = Object.entries(checks).filter(([, passed]) => passed !== true).map(([name]) => name);
  if (missing.length > 0) {
    throw new Error(`S102 checks did not all pass: ${missing.join(", ")}`);
  }
  report.result = "PASS";
} catch (error) {
  failure = new Error(safeEvidenceError(error));
  report.error = safeEvidenceError(error);
} finally {
  for (const context of contexts) await context.close().catch(() => {});
  await browser.close().catch(() => {});
  await fs.writeFile(path.join(outDir, "s102-payment-terms-report.json"), `${JSON.stringify(report, null, 2)}\n`);
}

if (failure) {
  console.error(`::error::[s102-payment-terms-evidence] ${failure.message}`);
  process.exit(1);
}
console.log("S102 payment-terms evidence PASS — negative refusal, cent-exact authoring, frozen send/acceptance, deposit-due + fixed-date visibility, portal rounding, milestone bill/partial/paid, contract snapshot, browser surfaces, and denial probes verified; unbuilt legs recorded as exact gaps");
