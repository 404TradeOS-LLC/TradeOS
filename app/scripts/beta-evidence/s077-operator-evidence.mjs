import { betaBrowserLaunchOptions, safeEvidenceError } from "./lib/browser-runtime.mjs";
// S077 — certify retry/dead-letter operator controls over the surface a
// staging evidence runner can honestly observe: owner/admin redacted
// inspect of email outbox (invite/portal only), Athena deliveries/dead
// letters, and job runs; seeded synthetic invite + portal email rows;
// pending dispatch-now under concurrent duplicate click (single-send);
// terminal mark-reviewed with never-resend refusal; Athena dead-letter
// guarded replay single-flight when an unresolved dead letter exists;
// supplier re-run and the job-runs ledger; technician 403 and foreign
// tenant denial; unauthenticated 401; and the /athena/operations page
// at four viewports.
//
// Honesty boundary (S076 precedent, lib/s077-operations.mjs): no Athena
// subscriber is registered (S077 registers none), so a dead letter
// cannot be seeded over HTTP; operator_action_audit has no read
// endpoint, so append-only audit rows are not HTTP-observable (only
// audit-backed proxies: reviewed flag, resolution fields, refusal
// statuses); the mutation flag cannot be toggled mid-run, so the
// flag-off 404 leg is not exercised; supplier targets are
// env-configured, so a rerun may produce no run row. Every leg the real
// seeded state does not support is recorded verbatim as a gap record —
// never asserted around — and same-SHA unit/integration tests prove
// those semantics. Staging only, synthetic TEST Org only, existing
// S056 technician + foreign-owner fixtures reused (no new secret).
// Seeded recipients are example.invalid; issuance tokens returned by
// the invite/portal endpoints are discarded unrecorded, as is any
// dead-letter payload snapshot. No storage state is persisted.

import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { assertApprovedRcUrl, deriveEnvironmentFromUrl } from "./lib/rc-target.mjs";
import { VIEWPORTS } from "./lib/evidence-artifacts.mjs";
import {
  assessGapRecords,
  assessOperatorLists,
  classifyEmailLegs,
  gapRecord,
  summarizeDispatchAttempts,
} from "./lib/s077-operations.mjs";
import {
  captureSurface,
  createApi,
  masked,
  resolveTechnician,
  signIn,
  uuidPattern,
} from "./lib/scenario-session.mjs";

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
const requiredViewportNames = ["1440", "1024", "768", "390"];
const evidenceViewports = VIEWPORTS.filter((viewport) => requiredViewportNames.includes(viewport.name));
const outDir = process.env.BETA_EVIDENCE_DIR || "../artifacts/beta-evidence";

function fail(message) {
  console.error(`::error::[s077-operator-evidence] ${message}`);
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
  if (!value) fail(`${name} is required for S077 operator evidence.`);
}
if (!uuidPattern.test(expectedOrgId)) {
  fail("BETA_SMOKE_ORG_ID must pin the synthetic TEST Org UUID before S077 capture.");
}
if (!uuidPattern.test(foreignOwnerOrgId) || foreignOwnerOrgId.toLowerCase() === expectedOrgId.toLowerCase()) {
  fail("BETA_FOREIGN_OWNER_ORG_ID must identify a distinct foreign fixture tenant before S077 capture.");
}
if (!allowMutations) fail("BETA_ALLOW_MUTATIONS=true is required for S077 operator evidence.");
if (evidenceViewports.length !== requiredViewportNames.length) {
  fail("Required S077 evidence viewports 1440/1024/768/390 are not available in the canonical viewport set.");
}

let parsedBaseUrl;
try {
  parsedBaseUrl = assertApprovedRcUrl(baseUrlInput);
} catch (error) {
  fail(error.message);
}
if (deriveEnvironmentFromUrl(parsedBaseUrl.origin) !== "staging") {
  fail("S077 operator evidence is staging-only: operator mutations are enabled on staging for evidence and must never be exercised against a preview or production target.");
}

await fs.mkdir(outDir, { recursive: true });

const checks = {
  stagingTargetVerified: false,
  ownerIdentityVerified: false,
  technicianIdentityVerified: false,
  foreignOwnerIdentityVerified: false,
  mutationsFlagEnabled: false,
  operatorInspectRedacted: false,
  resetRowsInvisible: false,
  emailSeededRowsVisible: false,
  emailDispatchNowOrGapRecorded: false,
  emailMarkReviewedOrGapRecorded: false,
  emailTerminalNeverResentOrGapRecorded: false,
  athenaInspectRedacted: false,
  athenaReplayOrGapRecorded: false,
  jobRunsLedgerShape: false,
  supplierRerunOrGapRecorded: false,
  auditProxyAndGapRecorded: false,
  flagOffGapRecorded: false,
  technicianDenied403: false,
  foreignTenantDenied: false,
  unauthenticatedDenied401: false,
  operationsPage1440: false,
  operationsPage1024: false,
  operationsPage768: false,
  operationsPage390: false,
  observabilityGapsRecorded: false,
};

const legs = {
  emailDispatchNow: false,
  emailMarkReviewed: false,
  emailSingleSendProven: false,
  athenaReplay: false,
  supplierRerunProducedRun: false,
};
const gaps = [];

const report = {
  generatedAt: new Date().toISOString(),
  runId,
  baseUrl: parsedBaseUrl.origin,
  expectedOrganization: expectedOrg,
  expectedOrganizationId: expectedOrgId,
  owner: null,
  mutationsEnabled: null,
  seededEmail: [],
  dispatchAttempts: null,
  markReviewed: null,
  athena: null,
  supplierRerun: null,
  jobRunStatuses: [],
  denialProbes: [],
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
const suffix = String(runId).replace(/[^a-zA-Z0-9-]/g, "-").toLowerCase();
const inviteRecipient = `s077-invite-${suffix}@example.invalid`;
const portalRecipient = `s077-portal-${suffix}@example.invalid`;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function operatorLists(context) {
  const [email, deliveries, deadLetters, jobRuns] = await Promise.all([
    api(context, "GET", "/api/proxy/operations/email-outbox?limit=50"),
    api(context, "GET", "/api/proxy/operations/athena-deliveries?limit=50"),
    api(context, "GET", "/api/proxy/operations/athena-dead-letters?limit=50"),
    api(context, "GET", "/api/proxy/operations/job-runs?limit=50"),
  ]);
  return { email, deliveries, deadLetters, jobRuns };
}

function listBodies(lists) {
  return {
    email: lists.email.body,
    deliveries: lists.deliveries.body,
    deadLetters: lists.deadLetters.body,
    jobRuns: lists.jobRuns.body,
  };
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

  // Mutations must be enabled on staging for this run; a flag-off target
  // is an exact dispatch blocker, never a reason to weaken assertions.
  const status = await api(ownerContext, "GET", "/api/proxy/operations/status");
  report.mutationsEnabled = status.body?.mutationsEnabled ?? null;
  check(
    "mutationsFlagEnabled",
    status.status === 200 && status.body?.mutationsEnabled === true,
    `operator mutations are not enabled on staging (HTTP ${status.status}, mutationsEnabled=${status.body?.mutationsEnabled ?? "missing"}); enable OPERATOR_CONTROLS_MUTATIONS_ENABLED on the staging API after promotion+migration, then dispatch`,
  );

  // Seed synthetic invite + portal email rows through the shipped
  // issuance paths. Returned bearer tokens are discarded unrecorded.
  const seedStart = Date.now() - 2_000;
  const invite = await api(ownerContext, "POST", "/api/proxy/account/invites", {
    email: inviteRecipient,
    role: "technician",
  });
  if (invite.status !== 201) throw new Error(`team invite seeding failed: HTTP ${invite.status}`);
  const customer = await api(ownerContext, "POST", "/api/proxy/customers", {
    name: `S077 Operator Customer ${suffix}`,
    email: portalRecipient,
  });
  if (customer.status !== 201 || !uuidPattern.test(customer.body?.id ?? "")) {
    throw new Error(`portal customer seeding failed: HTTP ${customer.status}`);
  }
  const portal = await api(ownerContext, "POST", "/api/proxy/customer-portal/access-tokens", {
    customerId: customer.body.id,
  });
  if (portal.status !== 201) throw new Error(`portal access seeding failed: HTTP ${portal.status}`);

  // Poll until both seeded rows are visible and settled (issuance
  // dispatch runs after the response; sending is transient).
  let lists = null;
  let seededRows = [];
  for (let attempt = 0; attempt < 45; attempt += 1) {
    lists = await operatorLists(ownerContext);
    const rows = lists.email.body?.rows ?? [];
    seededRows = ["team_invite", "customer_portal_access"]
      .map((kind) => rows.find((row) => row.kind === kind && Date.parse(row.createdAt) >= seedStart))
      .filter(Boolean);
    if (seededRows.length === 2 && seededRows.every((row) => row.status !== "sending")) break;
    await sleep(2_000);
  }
  check(
    "emailSeededRowsVisible",
    lists.email.status === 200 && seededRows.length === 2 &&
      seededRows.every((row) => row.status !== "sending"),
    `seeded invite/portal rows not visible settled in operator list: found ${seededRows.length}/2, statuses=${seededRows.map((row) => row.status).join(",") || "none"}`,
  );
  report.seededEmail = seededRows.map((row) => ({
    id: row.id, kind: row.kind, status: row.status, attempts: row.attempts,
  }));

  // Redacted inspect over all four surfaces.
  const inspectProblems = assessOperatorLists(listBodies(lists), {
    forbiddenStrings: [inviteRecipient, portalRecipient, ownerEmail, technicianEmail, foreignOwnerEmail],
  });
  check(
    "operatorInspectRedacted",
    [lists.email, lists.deliveries, lists.deadLetters, lists.jobRuns].every((r) => r.status === 200) &&
      inspectProblems.length === 0,
    `operator inspect redaction/shape problems: ${inspectProblems.join("; ") || "non-200 list response"}`,
  );
  check(
    "athenaInspectRedacted",
    lists.deliveries.status === 200 && lists.deadLetters.status === 200 &&
      !(lists.deadLetters.body?.rows ?? []).some((row) => "payloadSnapshot" in row),
    "Athena delivery/dead-letter list inspect failed or leaked a payload snapshot",
  );
  check(
    "jobRunsLedgerShape",
    lists.jobRuns.status === 200 && Array.isArray(lists.jobRuns.body?.rows),
    `job-runs ledger list failed: HTTP ${lists.jobRuns.status}`,
  );
  report.jobRunStatuses = (lists.jobRuns.body?.rows ?? []).map((row) => `${row.jobName}:${row.status}`);

  // Password-reset rows are org-less and must never appear: seed one for
  // the synthetic technician fixture and prove the operator list gains
  // no row and carries no reset kind.
  const idsBeforeReset = new Set((lists.email.body?.rows ?? []).map((row) => row.id));
  const reset = await api(ownerContext, "POST", "/api/proxy/auth/password-reset/request", {
    email: technicianEmail,
  });
  await sleep(3_000);
  const afterReset = await api(ownerContext, "GET", "/api/proxy/operations/email-outbox?limit=50");
  const afterResetRows = afterReset.body?.rows ?? [];
  check(
    "resetRowsInvisible",
    reset.status === 200 && afterReset.status === 200 &&
      afterResetRows.every((row) => row.kind !== "password_reset") &&
      afterResetRows.every((row) => idsBeforeReset.has(row.id)),
    `password-reset row visibility assertion failed: reset HTTP ${reset.status}, list HTTP ${afterReset.status}`,
  );

  // Email legs over the real seeded state (fallback: any TEST Org row).
  let emailRows = afterResetRows;
  let { pending, terminal } = classifyEmailLegs(emailRows);
  const seededIds = new Set(seededRows.map((row) => row.id));
  const pendingRow = pending.find((row) => seededIds.has(row.id)) ?? pending[0] ?? null;
  let terminalRow = terminal.find((row) => seededIds.has(row.id)) ?? terminal[0] ?? null;
  let terminalRefusalProven = false;

  if (pendingRow) {
    const attempts = await Promise.all([
      api(ownerContext, "POST", `/api/proxy/operations/email-outbox/${pendingRow.id}/dispatch-now`, {}),
      api(ownerContext, "POST", `/api/proxy/operations/email-outbox/${pendingRow.id}/dispatch-now`, {}),
    ]);
    const summary = summarizeDispatchAttempts(attempts);
    report.dispatchAttempts = { rowId: pendingRow.id, kind: pendingRow.kind, ...summary };
    if (!(summary.accepted >= 1 && summary.sent <= 1 &&
        attempts.every((attempt) => attempt.status === 200 || attempt.status === 409))) {
      throw new Error(`concurrent dispatch-now single-send assertion failed: ${JSON.stringify(summary)}`);
    }
    legs.emailDispatchNow = true;
    // Settle, then re-read the row.
    for (let attempt = 0; attempt < 15; attempt += 1) {
      const reread = await api(ownerContext, "GET", "/api/proxy/operations/email-outbox?limit=50");
      emailRows = reread.body?.rows ?? emailRows;
      const row = emailRows.find((entry) => entry.id === pendingRow.id);
      if (row && row.status !== "sending") break;
      await sleep(2_000);
    }
    const dispatched = emailRows.find((entry) => entry.id === pendingRow.id);
    report.dispatchAttempts.afterStatus = dispatched?.status ?? null;
    legs.emailSingleSendProven = summary.sent === 1 && dispatched?.status === "sent";
    if (!legs.emailSingleSendProven) gaps.push(gapRecord("email-single-send-provider-not-proven"));
    ({ terminal } = classifyEmailLegs(emailRows));
    terminalRow = terminal.find((row) => row.id === pendingRow.id) ??
      terminal.find((row) => seededIds.has(row.id)) ?? terminal[0] ?? terminalRow;
  } else {
    gaps.push(gapRecord("email-pending-dispatch-now-not-exercised"));
  }
  check("emailDispatchNowOrGapRecorded", true, "unreachable");

  if (terminalRow) {
    const before = emailRows.find((row) => row.id === terminalRow.id) ?? terminalRow;
    const reviewed = await api(
      ownerContext, "POST", `/api/proxy/operations/email-outbox/${terminalRow.id}/mark-reviewed`, {},
    );
    const reviewedAgain = await api(
      ownerContext, "POST", `/api/proxy/operations/email-outbox/${terminalRow.id}/mark-reviewed`, {},
    );
    const resend = await api(
      ownerContext, "POST", `/api/proxy/operations/email-outbox/${terminalRow.id}/dispatch-now`, {},
    );
    const reread = await api(ownerContext, "GET", "/api/proxy/operations/email-outbox?limit=50");
    const after = (reread.body?.rows ?? []).find((row) => row.id === terminalRow.id);
    report.markReviewed = {
      rowId: terminalRow.id,
      kind: terminalRow.kind,
      status: before.status,
      reviewed: reviewed.body?.reviewed ?? null,
      alreadyReviewedOnRepeat: reviewedAgain.body?.alreadyReviewed ?? null,
      resendStatus: resend.status,
      reviewedInList: after?.reviewed ?? null,
    };
    if (!(reviewed.status === 200 && reviewed.body?.reviewed === true &&
        reviewedAgain.status === 200 && reviewedAgain.body?.alreadyReviewed === true &&
        after?.reviewed === true && after?.status === before.status)) {
      throw new Error(`mark-reviewed assertion failed: HTTP ${reviewed.status}/${reviewedAgain.status}`);
    }
    legs.emailMarkReviewed = true;
    terminalRefusalProven = resend.status === 409 && after?.status === before.status &&
      after?.attempts === before.attempts;
    if (!terminalRefusalProven) {
      throw new Error(`terminal email never-resend refusal failed: dispatch-now HTTP ${resend.status}`);
    }
  } else {
    gaps.push(gapRecord("email-terminal-mark-reviewed-not-exercised"));
  }
  check("emailMarkReviewedOrGapRecorded", true, "unreachable");
  check(
    "emailTerminalNeverResentOrGapRecorded",
    terminalRefusalProven || gaps.some((gap) => gap.code === "email-terminal-mark-reviewed-not-exercised"),
    "terminal never-resend was neither proven nor recorded as a gap",
  );

  // Athena leg: replay only when a real unresolved dead letter exists;
  // dispatch-now is exercised either way (own-org, audited).
  const deadLetters = lists.deadLetters.body?.rows ?? [];
  const unresolved = deadLetters.find((row) => !row.resolvedAt) ?? null;
  if (unresolved) {
    const detail = await api(ownerContext, "GET", `/api/proxy/operations/athena-dead-letters/${unresolved.id}`);
    if (detail.status !== 200 || !("payloadSnapshot" in (detail.body ?? {}))) {
      throw new Error(`dead-letter detail inspect failed: HTTP ${detail.status}`);
    }
    // Payload snapshot discarded unrecorded.
    const replay = await api(ownerContext, "POST", `/api/proxy/operations/athena-dead-letters/${unresolved.id}/replay`, {});
    const replayAgain = await api(ownerContext, "POST", `/api/proxy/operations/athena-dead-letters/${unresolved.id}/replay`, {});
    const dispatch = await api(ownerContext, "POST", "/api/proxy/operations/athena-deliveries/dispatch-now", { limit: 50 });
    const reread = await operatorLists(ownerContext);
    const after = (reread.deadLetters.body?.rows ?? []).find((row) => row.id === unresolved.id);
    report.athena = {
      deadLetterId: unresolved.id,
      replayDeliveryId: replay.body?.replayDeliveryId ?? null,
      secondReplayStatus: replayAgain.status,
      dispatchSummary: dispatch.body ?? null,
      resolution: after?.resolution ?? null,
    };
    if (!(replay.status === 200 && uuidPattern.test(replay.body?.replayDeliveryId ?? "") &&
        replayAgain.status === 409 && dispatch.status === 200 &&
        after?.resolution === "replayed" && after?.replayDeliveryId === replay.body.replayDeliveryId)) {
      throw new Error(`Athena guarded replay single-flight assertion failed: replay HTTP ${replay.status}, repeat HTTP ${replayAgain.status}`);
    }
    legs.athenaReplay = true;
  } else {
    const dispatch = await api(ownerContext, "POST", "/api/proxy/operations/athena-deliveries/dispatch-now", { limit: 50 });
    report.athena = { deadLetterId: null, dispatchSummary: dispatch.body ?? null };
    if (dispatch.status !== 200 || typeof dispatch.body?.processed !== "number") {
      throw new Error(`Athena dispatch-now assertion failed: HTTP ${dispatch.status}`);
    }
    gaps.push(gapRecord("athena-dead-letter-replay-not-exercised"));
  }
  check("athenaReplayOrGapRecorded", true, "unreachable");

  // Supplier re-run: env-configured targets of the TEST Org only. A
  // produced run must appear in the ledger (skipped_unconfigured is a
  // valid recorded outcome); zero targets is the recorded gap.
  const jobRunIdsBefore = new Set((lists.jobRuns.body?.rows ?? []).map((row) => row.id));
  const rerun = await api(ownerContext, "POST", "/api/proxy/operations/supplier-sync/rerun", {});
  if (rerun.status !== 200 || typeof rerun.body?.targets !== "number") {
    throw new Error(`supplier re-run assertion failed: HTTP ${rerun.status}`);
  }
  report.supplierRerun = rerun.body;
  if (rerun.body.targets > 0) {
    let produced = null;
    for (let attempt = 0; attempt < 15 && !produced; attempt += 1) {
      const reread = await api(ownerContext, "GET", "/api/proxy/operations/job-runs?limit=50");
      produced = (reread.body?.rows ?? []).find(
        (row) => row.jobName === "supplier-price-sync" && !jobRunIdsBefore.has(row.id),
      ) ?? null;
      if (!produced) await sleep(2_000);
    }
    if (!produced) throw new Error("supplier re-run produced no background_job_runs ledger row");
    report.supplierRerun.producedRunStatus = produced.status;
    legs.supplierRerunProducedRun = true;
  } else {
    gaps.push(gapRecord("supplier-rerun-no-configured-target"));
  }
  check("supplierRerunOrGapRecorded", true, "unreachable");

  // Audit proxies + always-recorded gaps.
  gaps.push(gapRecord("operator-audit-not-http-observable"));
  gaps.push(gapRecord("flag-off-mutation-404-not-exercised"));
  check(
    "auditProxyAndGapRecorded",
    (legs.emailMarkReviewed || legs.athenaReplay || legs.emailDispatchNow) &&
      gaps.some((gap) => gap.code === "operator-audit-not-http-observable"),
    "no audit-backed mutation proxy was exercised",
  );
  check(
    "flagOffGapRecorded",
    gaps.some((gap) => gap.code === "flag-off-mutation-404-not-exercised"),
    "flag-off gap was not recorded",
  );

  // Technician (low role) denial on every inspect surface + a mutation.
  await resolveTechnician(api, ownerContext, technicianEmail);
  const technicianContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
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
  for (const route of [
    "/api/proxy/operations/status",
    "/api/proxy/operations/email-outbox?limit=5",
    "/api/proxy/operations/athena-deliveries?limit=5",
    "/api/proxy/operations/athena-dead-letters?limit=5",
    "/api/proxy/operations/job-runs?limit=5",
  ]) {
    const probe = await api(technicianContext, "GET", route);
    technicianProbes.push({ actor: "technician", route, status: probe.status });
  }
  const technicianMutation = await api(
    technicianContext, "POST",
    `/api/proxy/operations/email-outbox/${seededRows[0].id}/dispatch-now`, {},
  );
  technicianProbes.push({ actor: "technician", route: "email dispatch-now", status: technicianMutation.status });
  report.denialProbes.push(...technicianProbes);
  check(
    "technicianDenied403",
    technicianProbes.every((probe) => probe.status === 403),
    `technician operator probes returned ${technicianProbes.map((p) => p.status).join(",")}, expected 403 for all`,
  );

  // Foreign tenant: positive-control identity, seeded rows invisible,
  // mutation on a seeded id refused 404 (org from session only).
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
  const foreignLists = await operatorLists(foreignContext);
  const foreignEmailIds = new Set((foreignLists.email.body?.rows ?? []).map((row) => row.id));
  const foreignMutation = await api(
    foreignContext, "POST",
    `/api/proxy/operations/email-outbox/${seededRows[0].id}/dispatch-now`, {},
  );
  const foreignMark = await api(
    foreignContext, "POST",
    `/api/proxy/operations/email-outbox/${seededRows[0].id}/mark-reviewed`, {},
  );
  report.denialProbes.push(
    { actor: "foreign-owner", route: "email dispatch-now (seeded id)", status: foreignMutation.status },
    { actor: "foreign-owner", route: "email mark-reviewed (seeded id)", status: foreignMark.status },
  );
  check(
    "foreignTenantDenied",
    foreignLists.email.status === 200 &&
      seededRows.every((row) => !foreignEmailIds.has(row.id)) &&
      foreignMutation.status === 404 && foreignMark.status === 404,
    `foreign tenant denial failed: seeded visible=${seededRows.some((row) => foreignEmailIds.has(row.id))}, mutation HTTP ${foreignMutation.status}/${foreignMark.status}`,
  );

  // Unauthenticated probe through the shipped proxy.
  const anonContext = await browser.newContext();
  contexts.push(anonContext);
  const anon = await api(anonContext, "GET", "/api/proxy/operations/status");
  report.denialProbes.push({ actor: "unauthenticated", route: "operations status", status: anon.status });
  check(
    "unauthenticatedDenied401",
    anon.status === 401,
    `unauthenticated operator probe returned HTTP ${anon.status}, expected 401`,
  );

  // Operations page at four viewports (owner, rows visible).
  await ownerPage.goto(new URL("/athena/operations", parsedBaseUrl).toString(), {
    waitUntil: "networkidle", timeout: 60_000,
  });
  for (const [index, viewport] of evidenceViewports.entries()) {
    await captureSurface({
      page: ownerPage,
      viewport,
      sequence: "09n",
      checkpointName: "s077-operations",
      expectedTexts: ["Operations", "Email outbox", "Athena dead letters", "Scheduled job runs"],
      outDir,
      report,
    });
    checks[`operationsPage${viewport.name}`] = true;
    void index;
  }

  const gapProblems = assessGapRecords(gaps, legs);
  check(
    "observabilityGapsRecorded",
    gapProblems.length === 0 &&
      (legs.emailDispatchNow || legs.emailMarkReviewed) &&
      !JSON.stringify(report).includes(inviteRecipient) &&
      !JSON.stringify(report).includes(portalRecipient),
    `gap record problems: ${gapProblems.join("; ") || "no email mutation leg exercised or seeded recipient reached the report"}`,
  );

  const missing = Object.entries(checks).filter(([, passed]) => passed !== true).map(([name]) => name);
  if (missing.length > 0) {
    throw new Error(`S077 checks did not all pass: ${missing.join(", ")}`);
  }
  report.result = "PASS";
} catch (error) {
  failure = new Error(safeEvidenceError(error));
  report.error = safeEvidenceError(error);
} finally {
  for (const context of contexts) await context.close().catch(() => {});
  await browser.close().catch(() => {});
  await fs.writeFile(path.join(outDir, "s077-operator-report.json"), `${JSON.stringify(report, null, 2)}\n`);
}

if (failure) {
  console.error(`::error::[s077-operator-evidence] ${failure.message}`);
  process.exit(1);
}
console.log("S077 operator evidence PASS — redacted inspect, seeded email legs, denial probes, and operations page verified; unseedable/unobservable legs recorded as exact gaps");
