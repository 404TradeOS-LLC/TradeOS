// Phase 21/22/29 — prove the evidence bundle is real, then write the metadata
// artifact and the Actions summary.
//
// Uploading an artifact is not proof the artifact is valid: this step reads
// every screenshot off disk, checks it is a non-empty PNG, and verifies its
// intrinsic pixel width matches the viewport it claims to represent.

import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import {
  VIEWPORTS,
  readPngDimensions,
  screenshotFileName,
  selectViewports,
  validateEvidenceSet,
} from "./lib/evidence-artifacts.mjs";
import { isAcceptedS052AdminRole } from "./lib/s052-admin-role.mjs";
import { assessGapRecords } from "./lib/s081-pricing-policy.mjs";
import { assessGapRecords as assessS097GapRecords } from "./lib/s097-portal.mjs";
import { assessGapRecords as assessS102GapRecords } from "./lib/s102-payment-terms.mjs";
import { INSTANCE_COLD_GAP, assessVerdicts } from "./lib/s094-performance.mjs";
import { CHECKS as S098_CHECKS, ROLE_MATRIX as S098_ROLE_MATRIX, assessReport as assessS098Report } from "./lib/s098-multi-role.mjs";

const outDir = process.env.BETA_EVIDENCE_DIR || "../artifacts/beta-evidence";
const summaryPath = process.env.GITHUB_STEP_SUMMARY;
const scenario = process.env.BETA_SCENARIO || "canonical";

// A targeted single-viewport run validates only what it captured. It is a
// debugging aid, never a release gate, so its verdict is PARTIAL rather than
// PASS no matter how clean it is.
const requestedViewports = (process.env.BETA_VALIDATE_VIEWPORTS || "")
  .split(",")
  .map((name) => name.trim())
  .filter(Boolean);
const viewports = selectViewports(requestedViewports);
const isFullMatrix = viewports.length === VIEWPORTS.length;
const expectedRunId = process.env.BETA_RUN_ID || null;

async function readJsonIfPresent(filePath) {
  try {
    return JSON.parse(await fs.readFile(filePath, "utf8"));
  } catch {
    return null;
  }
}

async function collectScreenshots() {
  const captured = [];
  for (const viewport of viewports) {
    const dir = path.join(outDir, viewport.name, "screenshots");
    let entries;
    try {
      entries = await fs.readdir(dir);
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.endsWith(".png")) continue;
      const filePath = path.join(dir, entry);
      const [stat, buffer] = await Promise.all([fs.stat(filePath), fs.readFile(filePath)]);
      const dimensions = readPngDimensions(buffer);
      captured.push({
        file: entry,
        bytes: stat.size,
        width: dimensions?.width ?? -1,
        height: dimensions?.height ?? -1,
      });
    }
  }
  return captured;
}

const target = await readJsonIfPresent(path.join(outDir, "rc-target.json"));
const auth = await readJsonIfPresent(path.join(outDir, "auth-setup-report.json"));
const isolation = await readJsonIfPresent(path.join(outDir, "tenant-isolation-report.json"));
const s052RoleEvidence = await readJsonIfPresent(path.join(outDir, "s052-role-report.json"));
const s056DispatchEvidence = await readJsonIfPresent(path.join(outDir, "s056-dispatch-report.json"));
const s057FieldEvidence = await readJsonIfPresent(path.join(outDir, "s057-field-report.json"));
const s058InvoiceEvidence = await readJsonIfPresent(path.join(outDir, "s058-invoice-report.json"));
const s055ContractEvidence = await readJsonIfPresent(path.join(outDir, "s055-contract-report.json"));
const s054ProposalEvidence = await readJsonIfPresent(path.join(outDir, "s054-proposal-report.json"));
const s060TodayEvidence = await readJsonIfPresent(path.join(outDir, "s060-today-report.json"));
const s061TodayEvidence = await readJsonIfPresent(path.join(outDir, "s061-today-report.json"));
const s062UniversalCreateEvidence = await readJsonIfPresent(path.join(outDir, "s062-universal-create-report.json"));
const s063CrmEvidence = await readJsonIfPresent(path.join(outDir, "s063-crm-report.json"));
const s064AssemblyEvidence = await readJsonIfPresent(path.join(outDir, "s064-assembly-picker-report.json"));
const s065TakeoffEvidence = await readJsonIfPresent(path.join(outDir, "s065-takeoff-report.json"));
const s066FieldWorkspaceEvidence = await readJsonIfPresent(path.join(outDir, "s066-field-workspace-report.json"));
const s067ScheduleVisitEvidence = await readJsonIfPresent(path.join(outDir, "s067-schedule-visit-report.json"));
const s076SloEvidence = await readJsonIfPresent(path.join(outDir, "s076-slo-report.json"));
const s077OperatorEvidence = await readJsonIfPresent(path.join(outDir, "s077-operator-report.json"));
const s081PricingPolicyEvidence = await readJsonIfPresent(path.join(outDir, "s081-pricing-policy-report.json"));
const s094PerformanceEvidence = await readJsonIfPresent(path.join(outDir, "s094-performance-report.json"));
const s097PortalEvidence = await readJsonIfPresent(path.join(outDir, "s097-portal-report.json"));
const s102PaymentTermsEvidence = await readJsonIfPresent(path.join(outDir, "s102-payment-terms-report.json"));
const s098MultiRoleEvidence = await readJsonIfPresent(path.join(outDir, "s098-multi-role-report.json"));

const viewportReports = {};
for (const viewport of viewports) {
  viewportReports[viewport.name] = await readJsonIfPresent(
    path.join(outDir, viewport.name, "capture-report.json"),
  );
}

const captured = await collectScreenshots();
const validation = validateEvidenceSet(captured, { viewports });

// A report left over from an earlier run must not be counted as this run's
// evidence. A report carrying no run id at all is equally untrustworthy once a
// run id is expected, so absence is treated as stale rather than waved through.
const staleViewports = [];
for (const viewport of viewports) {
  const report = viewportReports[viewport.name];
  if (!report) continue;
  if (expectedRunId && report.runId !== expectedRunId) {
    staleViewports.push(viewport.name);
  }
}

const viewportResult = (name) => {
  const report = viewportReports[name];
  if (!report) return "FAIL";
  if (staleViewports.includes(name)) return "STALE";
  return report.result === "PASS" ? "PASS" : "FAIL";
};

const authResult = auth?.result === "PASS" ? "PASS" : "FAIL";
const isolationResult = isolation?.result === "PASS" ? "PASS" : "FAIL";
const artifactResult = validation.ok ? "PASS" : "FAIL";

const scenarioFailures = [];
if (!["canonical", "s052", "s053", "s054", "s055", "s056", "s057", "s058", "s060", "s061", "s062", "s063", "s064", "s065", "s066", "s067", "s076", "s077", "s081", "s094", "s097", "s098", "s102", "beta_pdf"].includes(scenario)) scenarioFailures.push("unknown evidence scenario");
if (scenario === "beta_pdf") {
  for (const [name, report] of [["target", target], ["authentication", auth], ["tenant isolation", isolation]]) {
    if (!expectedRunId || report?.runId !== expectedRunId) scenarioFailures.push(`${name}: stale or missing run identity`);
  }
  for (const name of ["foreign customer", "foreign project", "foreign estimate", "foreign proposal PDF"]) {
    if (!(isolation?.probes ?? []).some((probe) => probe.name === name && probe.passed === true)) scenarioFailures.push(`missing tenant denial: ${name}`);
  }
  const pdfProbe = isolation?.probes?.find(probe => probe.name === "foreign proposal PDF");
  const proof = pdfProbe?.fixtureProof;
  const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
  if (pdfProbe?.passed !== true || proof?.fixtureVerified !== true || proof?.passed !== true ||
      (pdfProbe?.apiRoute !== undefined && pdfProbe.apiRoute !== `/api/documents/proposals/${proof?.proposalId}/pdf`) ||
      (pdfProbe?.apiStatus !== undefined && pdfProbe.apiStatus !== proof?.apiStatus) ||
      !uuid.test(proof?.proposalId ?? "") || !uuid.test(proof?.smokeOrgId ?? "") || !uuid.test(proof?.ownerOrgId ?? "") ||
      proof.ownerOrgId.toLowerCase() === proof.smokeOrgId.toLowerCase() || ![403, 404].includes(proof?.apiStatus)) {
    scenarioFailures.push("foreign Proposal fixture existence and distinct tenant ownership were not proven");
  }
  for (const viewport of viewports) {
    const report = viewportReports[viewport.name];
    if (report?.scenario !== scenario) scenarioFailures.push(`${viewport.name}: wrong scenario report`);
    if (report?.checkpoints?.some((entry) => entry.name === "downstream-state")) scenarioFailures.push(`${viewport.name}: unexpected downstream workflow evidence`);
    for (const name of [
      "saved direct line costs match the authoritative Estimate Engine snapshots",
      "Estimate Engine persists finalized status and customer total",
      "proposal snapshots selected finalized Estimate identity and exact fixed total",
      "proposal PDF downloads through authenticated document route",
      "proposal financial snapshot survives reload",
      "no browser console errors were recorded",
      "no application network requests failed",
    ]) {
      if (!report?.assertions?.some((entry) => entry.name === name && entry.passed === true)) scenarioFailures.push(`${viewport.name}: missing ${name}`);
    }
    const receipt = await readJsonIfPresent(path.join(outDir, viewport.name, "proposal-pdf.json"));
    const records = await readJsonIfPresent(path.join(outDir, viewport.name, "workflow-records.json"));
    try {
      const buffer = await fs.readFile(path.join(outDir, viewport.name, "proposal.pdf"));
      if (!expectedRunId || receipt?.runId !== expectedRunId || records?.runId !== expectedRunId ||
          !records?.proposalId || receipt?.proposalId !== records.proposalId ||
          records.contractId != null || records.invoiceId != null ||
          receipt?.bytes !== buffer.length || receipt?.sha256 !== createHash("sha256").update(buffer).digest("hex") ||
          buffer.subarray(0, 5).toString("ascii") !== "%PDF-" || !buffer.subarray(-1024).includes("%%EOF")) {
        scenarioFailures.push(`${viewport.name}: invalid or stale proposal PDF evidence`);
      }
    } catch { scenarioFailures.push(`${viewport.name}: missing proposal PDF evidence`); }
  }
}
if (scenario === "s053" || scenario === "beta_pdf") {
  if (target?.shaCorrelated !== true) {
    scenarioFailures.push("deployment identity: S053 certification requires exact SHA correlation");
  }
  for (const probeName of ["foreign S053 Athena draft", "foreign S053 Athena apply"]) {
    const probe = (isolation?.probes ?? []).find((entry) => entry.name === probeName);
    if (!probe?.passed) {
      scenarioFailures.push(`tenant isolation: ${probeName} denial was not proven`);
    }
  }

  const capturedByName = new Map(captured.map((entry) => [entry.file, entry]));
  const scenarioScreenshots = [
    ["03a", "s053-setup-required"],
    ["03b", "s053-athena-review"],
    ["03c", "s053-athena-applied"],
  ];

  for (const viewport of viewports) {
    const report = viewportReports[viewport.name];
    for (const [sequence, checkpointName] of scenarioScreenshots) {
      const file = screenshotFileName(viewport.name, sequence, checkpointName);
      const actual = capturedByName.get(file);
      if (!actual) {
        scenarioFailures.push(`${viewport.name}: missing scenario screenshot ${file}`);
      } else if (!Number.isFinite(actual.bytes) || actual.bytes <= 0) {
        scenarioFailures.push(`${viewport.name}: empty scenario screenshot ${file}`);
      } else if (actual.width !== viewport.width) {
        scenarioFailures.push(`${viewport.name}: scenario screenshot ${file} has width ${actual.width}, expected ${viewport.width}`);
      }
    }
    const checkpointNames = new Set((report?.checkpoints ?? []).map((checkpoint) => checkpoint.name));
    for (const requiredName of ["s053-setup-required", "s053-athena-review", "s053-athena-applied"]) {
      if (!checkpointNames.has(requiredName)) {
        scenarioFailures.push(`${viewport.name}: missing ${requiredName}`);
      }
    }
    const assertionNames = new Set((report?.assertions ?? []).filter((entry) => entry.passed).map((entry) => entry.name));
    for (const requiredAssertion of [
      "unmapped Athena scope fails safe as setup required",
      "setup-required Athena draft does not write estimate lines",
      "setup-required Athena draft cannot be applied",
      "Athena generation and local acceptance do not silently write estimate lines",
      "explicit Athena apply persists at least one reviewed estimate line",
      "pricing refreshes after the reviewed Athena apply",
      "reviewed Athena saved-line IDs survive an authenticated hard reload",
    ]) {
      if (!assertionNames.has(requiredAssertion)) {
        scenarioFailures.push(`${viewport.name}: missing passing assertion "${requiredAssertion}"`);
      }
    }
  }
}
if (scenario === "s052") {
  if (target?.shaCorrelated !== true) {
    scenarioFailures.push("deployment identity: S052 certification requires exact SHA correlation");
  }

  for (const probeName of ["foreign customer", "foreign project"]) {
    const probe = (isolation?.probes ?? []).find((entry) => entry.name === probeName);
    if (!probe?.passed) {
      scenarioFailures.push(`tenant isolation: ${probeName} denial was not proven`);
    }
  }

  if (s052RoleEvidence?.result !== "PASS") {
    scenarioFailures.push("role evidence: S052 admin/inactive-membership report did not pass");
  }
  if (expectedRunId && s052RoleEvidence?.runId !== expectedRunId) {
    scenarioFailures.push("role evidence: S052 role report is stale or belongs to another run");
  }
  if (
    s052RoleEvidence?.inactiveMembership?.passed !== true ||
    s052RoleEvidence?.inactiveMembership?.bootstrapDenied !== true
  ) {
    scenarioFailures.push("role evidence: inactive-membership bootstrap denial was not proven");
  }
  for (const requiredAdminViewport of ["1440", "1024", "768", "390"]) {
    if (!(s052RoleEvidence?.admin ?? []).some((entry) => entry.viewport === requiredAdminViewport && entry.passed === true && isAcceptedS052AdminRole(entry.role))) {
      scenarioFailures.push(`role evidence: admin happy path missing for ${requiredAdminViewport}px`);
    }
  }

  const capturedByName = new Map(captured.map((entry) => [entry.file, entry]));
  const ownerRequiredViewports = viewports.filter((viewport) => ["1440", "1024", "768", "390"].includes(viewport.name));
  const ownerScreenshots = [
    ["02a", "s052-customer-created"],
    ["02b", "s052-customer-service-address"],
    ["02c", "s052-project-reloaded"],
  ];
  const ownerAssertions = [
    "S052 smoke identity is the owner role",
    "customer creation opens the server-created customer workspace",
    "customer update persists through reload",
    "service address persists through customer reload",
    "duplicate advice points to the existing customer without silently merging",
    "required customer validation blocks blank name before mutation",
    "project persists the selected customer",
    "project persists the jobsite address",
    "project persists plain-language scope",
    "customer project fields survive workspace reload",
  ];

  for (const viewport of ownerRequiredViewports) {
    const report = viewportReports[viewport.name];
    for (const [sequence, checkpointName] of ownerScreenshots) {
      const file = screenshotFileName(viewport.name, sequence, checkpointName);
      const actual = capturedByName.get(file);
      if (!actual) {
        scenarioFailures.push(`${viewport.name}: missing S052 scenario screenshot ${file}`);
      } else if (!Number.isFinite(actual.bytes) || actual.bytes <= 0) {
        scenarioFailures.push(`${viewport.name}: empty S052 scenario screenshot ${file}`);
      } else if (actual.width !== viewport.width) {
        scenarioFailures.push(`${viewport.name}: S052 scenario screenshot ${file} has width ${actual.width}, expected ${viewport.width}`);
      }
    }

    const checkpointNames = new Set((report?.checkpoints ?? []).map((checkpoint) => checkpoint.name));
    for (const requiredName of ownerScreenshots.map(([, name]) => name)) {
      if (!checkpointNames.has(requiredName)) {
        scenarioFailures.push(`${viewport.name}: missing ${requiredName}`);
      }
    }

    const assertionNames = new Set((report?.assertions ?? []).filter((entry) => entry.passed).map((entry) => entry.name));
    for (const requiredAssertion of ownerAssertions) {
      if (!assertionNames.has(requiredAssertion)) {
        scenarioFailures.push(`${viewport.name}: missing passing assertion "${requiredAssertion}"`);
      }
    }
  }

  if (isFullMatrix) {
    for (const requiredAdminViewport of ["1440", "1024", "768", "390"]) {
      const viewport = VIEWPORTS.find((entry) => entry.name === requiredAdminViewport);
      const file = screenshotFileName(requiredAdminViewport, "02d", "s052-admin");
      const actual = capturedByName.get(file);
      if (!actual) {
        scenarioFailures.push(`${requiredAdminViewport}: missing S052 admin screenshot ${file}`);
      } else if (!Number.isFinite(actual.bytes) || actual.bytes <= 0) {
        scenarioFailures.push(`${requiredAdminViewport}: empty S052 admin screenshot ${file}`);
      } else if (actual.width !== viewport?.width) {
        scenarioFailures.push(`${requiredAdminViewport}: S052 admin screenshot ${file} has width ${actual.width}, expected ${viewport?.width}`);
      }
    }
  }
}

if (scenario === "s056") {
  if (target?.shaCorrelated !== true) {
    scenarioFailures.push("deployment identity: S056 certification requires exact SHA correlation");
  }

  for (const probeName of ["foreign customer", "foreign job", "foreign job schedule", "foreign job assignment"]) {
    const probe = (isolation?.probes ?? []).find((entry) => entry.name === probeName);
    // The generic foreign-resource gate accepts a foreign customer OR
    // project fixture; either denial satisfies the non-job probe.
    if (probeName === "foreign customer") {
      const projectProbe = (isolation?.probes ?? []).find((entry) => entry.name === "foreign project");
      if (!probe?.passed && !projectProbe?.passed) {
        scenarioFailures.push("tenant isolation: foreign customer/project denial was not proven");
      }
      continue;
    }
    if (!probe?.passed) {
      scenarioFailures.push(`tenant isolation: ${probeName} denial was not proven`);
    }
  }

  const jobControl = (isolation?.probes ?? []).find((entry) => entry.name === "foreign job positive control");
  const jobProof = jobControl?.fixtureProof;
  const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
  if (jobControl?.passed !== true || jobProof?.fixtureVerified !== true || jobProof?.passed !== true ||
      !uuid.test(jobProof?.jobId ?? "") || !uuid.test(jobProof?.smokeOrgId ?? "") || !uuid.test(jobProof?.ownerOrgId ?? "") ||
      jobProof.ownerOrgId.toLowerCase() === jobProof.smokeOrgId.toLowerCase() || ![403, 404].includes(jobProof?.apiStatus)) {
    scenarioFailures.push("tenant isolation: foreign job fixture existence and distinct tenant ownership were not proven");
  }

  if (s056DispatchEvidence?.result !== "PASS") {
    scenarioFailures.push("dispatch evidence: S056 scheduling/dispatch report did not pass");
  }
  if (expectedRunId && s056DispatchEvidence?.runId !== expectedRunId) {
    scenarioFailures.push("dispatch evidence: S056 dispatch report is stale or belongs to another run");
  }
  for (const checkName of [
    "ownerIdentityVerified",
    "technicianIdentityVerified",
    "customerProjectAddressCreated",
    "jobCreatedWithServiceAddress",
    "jobScheduled",
    "technicianAssigned",
    "conflictPreviewOverlap",
    "conflictPreviewAdjacentClear",
    "conflictingScheduleRefused409",
    "assignmentAccepted",
    "assignmentDeclined",
    "technicianScheduleMutationForbidden403",
    "technicianUnassignedJobHidden",
    "reschedulePersisted",
    "jobDispatched",
    "dispatchPageContainsJob",
    "fieldViewContainsJob",
    "foreignJobReadDenied",
    "foreignJobScheduleDenied",
    "foreignJobAssignDenied",
  ]) {
    if (s056DispatchEvidence?.checks?.[checkName] !== true) {
      scenarioFailures.push(`dispatch evidence: S056 check "${checkName}" did not pass`);
    }
  }

  const capturedByName = new Map(captured.map((entry) => [entry.file, entry]));
  // The dispatch script always captures 1440/768/390; a targeted run only
  // collects its selected viewports, so require the intersection (the full
  // matrix run requires all three).
  for (const requiredViewport of ["1440", "768", "390"].filter((name) =>
    viewports.some((viewport) => viewport.name === name),
  )) {
    const viewport = VIEWPORTS.find((entry) => entry.name === requiredViewport);
    for (const [sequence, checkpointName] of [["09a", "s056-dispatch"], ["09b", "s056-field"]]) {
      const file = screenshotFileName(requiredViewport, sequence, checkpointName);
      const actual = capturedByName.get(file);
      if (!actual) {
        scenarioFailures.push(`${requiredViewport}: missing S056 scenario screenshot ${file}`);
      } else if (!Number.isFinite(actual.bytes) || actual.bytes <= 0) {
        scenarioFailures.push(`${requiredViewport}: empty S056 scenario screenshot ${file}`);
      } else if (actual.width !== viewport?.width) {
        scenarioFailures.push(`${requiredViewport}: S056 scenario screenshot ${file} has width ${actual.width}, expected ${viewport?.width}`);
      }
    }
  }
}

if (scenario === "s057") {
  if (target?.shaCorrelated !== true) {
    scenarioFailures.push("deployment identity: S057 certification requires exact SHA correlation");
  }

  for (const probeName of ["foreign customer", "foreign job", "foreign job schedule", "foreign job assignment", "foreign job field action", "foreign job note"]) {
    const probe = (isolation?.probes ?? []).find((entry) => entry.name === probeName);
    // The generic foreign-resource gate accepts a foreign customer OR
    // project fixture; either denial satisfies the non-job probe.
    if (probeName === "foreign customer") {
      const projectProbe = (isolation?.probes ?? []).find((entry) => entry.name === "foreign project");
      if (!probe?.passed && !projectProbe?.passed) {
        scenarioFailures.push("tenant isolation: foreign customer/project denial was not proven");
      }
      continue;
    }
    if (!probe?.passed) {
      scenarioFailures.push(`tenant isolation: ${probeName} denial was not proven`);
    }
  }

  const jobControl = (isolation?.probes ?? []).find((entry) => entry.name === "foreign job positive control");
  const jobProof = jobControl?.fixtureProof;
  const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
  if (jobControl?.passed !== true || jobProof?.fixtureVerified !== true || jobProof?.passed !== true ||
      !uuid.test(jobProof?.jobId ?? "") || !uuid.test(jobProof?.smokeOrgId ?? "") || !uuid.test(jobProof?.ownerOrgId ?? "") ||
      jobProof.ownerOrgId.toLowerCase() === jobProof.smokeOrgId.toLowerCase() || ![403, 404].includes(jobProof?.apiStatus)) {
    scenarioFailures.push("tenant isolation: foreign job fixture existence and distinct tenant ownership were not proven");
  }

  if (s057FieldEvidence?.result !== "PASS") {
    scenarioFailures.push("field evidence: S057 mobile field execution report did not pass");
  }
  if (expectedRunId && s057FieldEvidence?.runId !== expectedRunId) {
    scenarioFailures.push("field evidence: S057 field report is stale or belongs to another run");
  }
  for (const checkName of [
    "ownerIdentityVerified",
    "technicianIdentityVerified",
    "assignedJobDispatched",
    "technicianSeesOnlyAssignedWork",
    "unassignedFieldWorkspaceHidden",
    "fieldContextReadable390",
    "fieldContextReadable768",
    "fieldContextReadable1440",
    "ineligibleActionsRefusedFromDispatched",
    "startTravelSucceeds",
    "repeatedStartTravelRefused409",
    "staleRevisionRefused409",
    "arriveSucceeds",
    "pauseWithoutReasonRefused400",
    "fieldNotePersistsAttributable",
    "pauseSucceeds",
    "completeFromPausedRefused409",
    "resumeSucceeds",
    "completeSucceeds",
    "repeatedCompleteRefused409",
    "auditEventsRecordedPerTransition",
    "unassignedJobNonActionable",
    "foreignJobInvisibleNonActionable",
    "technicianManagerActionsForbidden403",
    "ownerSeesAllWorkAndNote",
    "fieldCompletedContext390",
    "fieldCompletedContext768",
    "fieldUiLifecycle390",
    "fieldUiLifecycle768",
    "fieldUiRefusedActionVisible",
  ]) {
    if (s057FieldEvidence?.checks?.[checkName] !== true) {
      scenarioFailures.push(`field evidence: S057 check "${checkName}" did not pass`);
    }
  }

  const capturedByName = new Map(captured.map((entry) => [entry.file, entry]));
  // The field script always captures the assigned context at 1440/768/390
  // and the completed context at 768/390; a targeted run only collects its
  // selected viewports, so require the intersection (the full matrix run
  // requires all of them).
  const requiredScreenshots = [
    ...["1440", "768", "390"].map((name) => [name, "09c", "s057-field-assigned"]),
    ...["768", "390"].map((name) => [name, "09d", "s057-field-completed"]),
  ].filter(([name]) => viewports.some((viewport) => viewport.name === name));
  for (const [requiredViewport, sequence, checkpointName] of requiredScreenshots) {
    const viewport = VIEWPORTS.find((entry) => entry.name === requiredViewport);
    const file = screenshotFileName(requiredViewport, sequence, checkpointName);
    const actual = capturedByName.get(file);
    if (!actual) {
      scenarioFailures.push(`${requiredViewport}: missing S057 scenario screenshot ${file}`);
    } else if (!Number.isFinite(actual.bytes) || actual.bytes <= 0) {
      scenarioFailures.push(`${requiredViewport}: empty S057 scenario screenshot ${file}`);
    } else if (actual.width !== viewport?.width) {
      scenarioFailures.push(`${requiredViewport}: S057 scenario screenshot ${file} has width ${actual.width}, expected ${viewport?.width}`);
    }
  }
}

if (scenario === "s054") {
  if (target?.shaCorrelated !== true) {
    scenarioFailures.push("deployment identity: S054 certification requires exact SHA correlation");
  }

  // S054's documented required fixtures are the foreign proposal, the
  // foreign estimate, and the foreign owner identity (preflight and
  // docs/testing/BETA_EVIDENCE.md); no foreign customer/project fixture
  // is required for this scenario, so none is demanded here. Scenarios
  // that do require one (canonical, s052, s056, s057, beta_pdf) keep
  // their own customer/project gates above.
  for (const probeName of ["foreign estimate", "foreign proposal PDF", "foreign proposal", "foreign proposal send", "foreign proposal reject", "foreign proposal create"]) {
    const probe = (isolation?.probes ?? []).find((entry) => entry.name === probeName);
    if (!probe?.passed) {
      scenarioFailures.push(`tenant isolation: ${probeName} denial was not proven`);
    }
  }

  const pdfProbe = isolation?.probes?.find((probe) => probe.name === "foreign proposal PDF");
  const proof = pdfProbe?.fixtureProof;
  const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
  if (pdfProbe?.passed !== true || proof?.fixtureVerified !== true || proof?.passed !== true ||
      !uuid.test(proof?.proposalId ?? "") || !uuid.test(proof?.smokeOrgId ?? "") || !uuid.test(proof?.ownerOrgId ?? "") ||
      proof.ownerOrgId.toLowerCase() === proof.smokeOrgId.toLowerCase() || ![403, 404].includes(proof?.apiStatus)) {
    scenarioFailures.push("tenant isolation: foreign proposal fixture existence and distinct tenant ownership were not proven");
  }

  const estimateProof = s054ProposalEvidence?.foreignEstimateFixture;
  if (estimateProof?.fixtureVerified !== true || estimateProof?.passed !== true ||
      !uuid.test(estimateProof?.estimateId ?? "") || !uuid.test(estimateProof?.smokeOrgId ?? "") || !uuid.test(estimateProof?.ownerOrgId ?? "") ||
      estimateProof.ownerOrgId.toLowerCase() === estimateProof.smokeOrgId.toLowerCase() || ![403, 404].includes(estimateProof?.apiStatus)) {
    scenarioFailures.push("proposal evidence: foreign estimate fixture existence and distinct tenant ownership were not proven");
  }

  // Bounded capture: the canonical pass stops at the proposal draft, so
  // no downstream contract/invoice evidence may appear in an s054 run.
  for (const viewport of viewports) {
    const report = viewportReports[viewport.name];
    if (report?.scenario !== scenario) scenarioFailures.push(`${viewport.name}: wrong scenario report`);
    if (report?.checkpoints?.some((entry) => entry.name === "downstream-state")) {
      scenarioFailures.push(`${viewport.name}: unexpected downstream workflow evidence`);
    }
    if (!report?.assertions?.some((entry) => entry.name === "S054 proposal remains a draft for the bounded scenario" && entry.passed === true)) {
      scenarioFailures.push(`${viewport.name}: missing S054 bounded-capture assertion`);
    }
    const records = await readJsonIfPresent(path.join(outDir, viewport.name, "workflow-records.json"));
    if (!records || records.contractId != null || records.invoiceId != null) {
      scenarioFailures.push(`${viewport.name}: S054 capture created downstream contract/invoice records`);
    }
  }

  if (s054ProposalEvidence?.result !== "PASS") {
    scenarioFailures.push("proposal evidence: S054 proposal and customer acceptance report did not pass");
  }
  if (expectedRunId && s054ProposalEvidence?.runId !== expectedRunId) {
    scenarioFailures.push("proposal evidence: S054 proposal report is stale or belongs to another run");
  }
  for (const checkName of [
    "ownerIdentityVerified",
    "proposalFromDraftEstimateRefused409",
    "finalizeWithoutChecklistRefused409",
    "estimateFinalizedCentExact",
    "proposalValueScopeTransferCentExact",
    "proposalSendDeliveryState",
    "repeatedSendRefused409",
    "portalAccessIssuedAndRedeemed",
    "portalReviewSameAmountsScope1440",
    "portalReviewSameAmountsScope1024",
    "portalReviewSameAmountsScope768",
    "portalReviewSameAmountsScope390",
    "portalProposalApiSameAmountsScope",
    "customerAcceptSucceeds",
    "acceptedStatePersisted",
    "concurrentDeclineAfterAcceptRefused",
    "secondTerminalAfterAcceptRefused409",
    "customerDeclineSucceeds",
    "declinedStatePersisted",
    "secondTerminalAfterDeclineRefused409",
    "auditAttributionCustomerAndStaff",
    "contractorViewRefreshesToAcceptance",
    "contractorViewRefreshesToDecline",
    "foreignEstimateFixtureVerified",
    "foreignProposalInvisibleNonActionable",
    "portalForeignProposalDenied",
    "noDownstreamInvoiceContractCreated",
  ]) {
    if (s054ProposalEvidence?.checks?.[checkName] !== true) {
      scenarioFailures.push(`proposal evidence: S054 check "${checkName}" did not pass`);
    }
  }

  const capturedByName = new Map(captured.map((entry) => [entry.file, entry]));
  // The proposal script always captures the portal review at
  // 1440/1024/768/390, the accepted/declined portal states at 390/768,
  // and the contractor decision views at 1440/390; a targeted run only
  // collects its selected viewports, so require the intersection (the
  // full matrix run requires all of them).
  const requiredScreenshots = [
    ...["1440", "1024", "768", "390"].map((name) => [name, "09e", "s054-portal-review"]),
    ...["390", "768"].map((name) => [name, "09f", "s054-portal-accepted"]),
    ...["1440", "390"].map((name) => [name, "09g", "s054-contractor-accepted"]),
    ...["768", "390"].map((name) => [name, "09h", "s054-portal-declined"]),
    ...["1440", "390"].map((name) => [name, "09i", "s054-contractor-declined"]),
  ].filter(([name]) => viewports.some((viewport) => viewport.name === name));
  for (const [requiredViewport, sequence, checkpointName] of requiredScreenshots) {
    const viewport = VIEWPORTS.find((entry) => entry.name === requiredViewport);
    const file = screenshotFileName(requiredViewport, sequence, checkpointName);
    const actual = capturedByName.get(file);
    if (!actual) {
      scenarioFailures.push(`${requiredViewport}: missing S054 scenario screenshot ${file}`);
    } else if (!Number.isFinite(actual.bytes) || actual.bytes <= 0) {
      scenarioFailures.push(`${requiredViewport}: empty S054 scenario screenshot ${file}`);
    } else if (actual.width !== viewport?.width) {
      scenarioFailures.push(`${requiredViewport}: S054 scenario screenshot ${file} has width ${actual.width}, expected ${viewport?.width}`);
    }
  }
}


// S055/S058/S060/S061/S062/S063/S064/S065/S066/S067/S076/S077/S081 share the bounded-scenario validator shape: exact SHA
// correlation, tenant-isolation probes with positive controls, a fresh
// PASS report carrying every named check, and retained screenshots at
// the required widths. A missing check, stale report, or missing
// screenshot fails the scenario; nothing is waived by a canonical pass.
const boundedScenarioGates = {
  s055: {
    label: "S055",
    shaMessage: "deployment identity: S055 certification requires exact SHA correlation",
    evidence: s055ContractEvidence,
    reportFile: "s055-contract-report.json",
    staleMessage: "contract evidence: S055 contract signature report is stale or belongs to another run",
    passMessage: "contract evidence: S055 contract signature report did not pass",
    checkPrefix: "contract evidence: S055 check",
    probes: ["foreign customer"],
    checks: [
      "ownerIdentityVerified",
      "technicianIdentityVerified",
      "estimateFinalizedCentExact",
      "proposalsAcceptedCentExact",
      "contractFromUnacceptedProposalRefused409",
      "contractCreatedFromAcceptedProposalCentExact",
      "secondContractForProposalRefused409",
      "technicianContractWriteForbidden403",
      "malformedContractIdRefused400",
      "portalAccessIssuedAndRedeemed",
      "portalSessionScopedToCustomer",
      "portalContractReview1440",
      "portalContractReview1024",
      "portalContractReview768",
      "portalContractReview390",
      "portalContractApiSameAmountsScope",
      "customerSignSucceeds",
      "portalSignedSameTruth",
      "signedStatePersisted",
      "signatureAttributionRecorded",
      "signReplayRefused409",
      "voidAfterSignRefused409",
      "voidPendingContractSucceeds",
      "signAfterVoidRefused409",
      "repeatedVoidRefused409",
      "voidAttributionRecorded",
      "concurrentSignVoidExactlyOneWins",
      "auditHistoryCompleteOrdered",
      "contractorViewRefreshesToSigned",
      "contractorViewRefreshesToVoided",
      "portalVoidedTruthfulCopy",
      "signedContractPdfRenders",
      "voidedContractPdfRenders",
      "foreignContractFixtureVerified",
      "foreignContractInvisibleNonActionable",
      "portalForeignContractDenied",
      "noDownstreamInvoiceCreated",
      "noLegalOverclaimCopy",
    ],
    screenshots: [
      ...["1440", "1024", "768", "390"].map((name) => [name, "09v", "s055-portal-review"]),
      ...["390", "768"].map((name) => [name, "09w", "s055-portal-signed"]),
      ...["1440", "390"].map((name) => [name, "09x", "s055-staff-signed"]),
      ...["1440", "390"].map((name) => [name, "09y", "s055-staff-voided"]),
      ...["768", "390"].map((name) => [name, "09z", "s055-portal-voided"]),
    ],
  },
  s058: {
    label: "S058",
    shaMessage: "deployment identity: S058 certification requires exact SHA correlation",
    evidence: s058InvoiceEvidence,
    reportFile: "s058-invoice-report.json",
    staleMessage: "invoice evidence: S058 invoice and payment report is stale or belongs to another run",
    passMessage: "invoice evidence: S058 invoice and payment report did not pass",
    checkPrefix: "invoice evidence: S058 check",
    probes: ["foreign customer"],
    checks: [
      "ownerIdentityVerified",
      "technicianIdentityVerified",
      "invoiceFromDraftEstimateRefused409",
      "invoiceFromUnacceptedProposalRefused409",
      "invoiceWithoutPricingSourceRefused400",
      "estimateFinalizedCentExact",
      "proposalAcceptedCentExact",
      "invoiceCreatedFromAcceptedProposalCentExact",
      "paymentOnDraftInvoiceRefused409",
      "invoiceSendIssueState",
      "repeatedSendRefused409",
      "portalInvoiceApiSameAmounts",
      "portalViewMarksViewed",
      "portalInvoiceReview1440",
      "portalInvoiceReview1024",
      "portalInvoiceReview768",
      "portalInvoiceReview390",
      "partialPaymentCentSafeRemaining",
      "partiallyPaidVoidRefused409",
      "staffPartiallyPaidView1440",
      "staffPartiallyPaidView390",
      "technicianBillingWriteForbidden403",
      "overdueDerivedPastDueBalance",
      "staffOverdueView1440",
      "staffOverdueView390",
      "voidUnpaidInvoiceSucceeds",
      "repeatedVoidRefused409",
      "fullPaymentZeroBalanceReconciliation",
      "paidInvoiceVoidRefused409",
      "staffPaidView1440",
      "staffPaidView390",
      "portalPaidSameTruth768",
      "portalPaidSameTruth390",
      "invoiceAuditDeliveriesAttributed",
      "foreignInvoiceFixtureVerified",
      "foreignInvoiceInvisibleNonActionable",
      "portalForeignInvoiceDenied",
      "concurrentFinalPaymentFailsClosed",
      "overpaymentRefused409",
      "paymentAfterPaidRefused409",
      "paymentOnVoidedRefused409",
    ],
    screenshots: [
      ...["1440", "1024", "768", "390"].map((name) => [name, "09q", "s058-portal-invoice"]),
      ...["1440", "390"].map((name) => [name, "09r", "s058-staff-partially-paid"]),
      ...["1440", "390"].map((name) => [name, "09s", "s058-staff-overdue"]),
      ...["1440", "390"].map((name) => [name, "09t", "s058-staff-paid"]),
      ...["768", "390"].map((name) => [name, "09u", "s058-portal-paid"]),
    ],
  },
  s060: {
    label: "S060",
    shaMessage: "deployment identity: S060 certification requires exact SHA correlation",
    evidence: s060TodayEvidence,
    reportFile: "s060-today-report.json",
    staleMessage: "today evidence: S060 Today report is stale or belongs to another run",
    passMessage: "today evidence: S060 Today command board report did not pass",
    checkPrefix: "today evidence: S060 check",
    probes: ["foreign customer", "foreign job", "foreign job schedule", "foreign job assignment"],
    foreignJobControl: true,
    checks: [
      "ownerIdentityVerified",
      "technicianIdentityVerified",
      "baselineStatsCaptured",
      "todayJobScheduledAssigned",
      "upcomingJobScheduled",
      "tasksSeededDueTodayOverdueBlocked",
      "estimateAndProposalSeeded",
      "overdueInvoiceSeededSent",
      "dashboardTodayBoard1440",
      "dashboardTodayBoard1024",
      "dashboardTodayBoard768",
      "dashboardTodayBoard390",
      "dashboardStatsAgreeWithSources",
      "dashboardProgressEstimatePresent",
      "dashboardRecentProposalNotStale",
      "upcomingContainsSeededJob",
      "needsYouSeededAttentionLabelled",
      "needsYouQueueSummaryTruthful",
      "emptyFilterStateTruthful",
      "jobDestinationCanonical",
      "taskDestinationCanonical",
      "invoiceDestinationCanonical",
      "estimateDestinationCanonical",
      "proposalDestinationCanonical",
      "mutationRefreshTaskCompleted",
      "mutationRefreshInvoiceVoided",
      "technicianFieldPresentation",
      "foreignJobAbsentAndDenied",
      "sourceDegradationGapRecorded",
    ],
    screenshots: [
      ...["1440", "1024", "768", "390"].map((name) => [name, "09v", "s060-today-board"]),
      ...["1440", "390"].map((name) => [name, "09w", "s060-needs-you"]),
      ["390", "09x", "s060-technician-today"],
    ],
  },
  s061: {
    label: "S061",
    shaMessage: "deployment identity: S061 certification requires exact SHA correlation",
    evidence: s061TodayEvidence,
    reportFile: "s061-today-report.json",
    staleMessage: "today evidence: S061 Today report is stale or belongs to another run",
    passMessage: "today evidence: S061 Today report did not pass",
    checkPrefix: "today evidence: S061 check",
    probes: ["foreign customer"],
    foreignProjectControl: true,
    checks: [
      "ownerIdentityVerified",
      "todayJobScheduledInOrgDay",
      "overdueTaskSeeded",
      "sentProposalSeeded",
      "overdueInvoiceSeededCentExact",
      "upcomingJobSeededTomorrow",
      "overviewStructure1440",
      "overviewStructure1024",
      "overviewStructure768",
      "overviewStructure390",
      "noDuplicateRegions",
      "comingUpSeededJob",
      "needsYouSeededRecords",
      "needsYouInvoiceBalanceCentExact",
      "todayWorkSeededJob",
      "refreshPreservesToday",
      "truthfulRestrictedDiagnostics",
      "foreignProjectFixtureVerified",
      "foreignProjectInvisibleNonActionable",
    ],
    screenshots: [
      ...["1440", "1024", "768", "390"].map((name) => [name, "09v", "s061-today-overview"]),
      ...["1440", "390"].map((name) => [name, "09w", "s061-today-work"]),
    ],
  },
  s062: {
    label: "S062",
    shaMessage: "deployment identity: S062 certification requires exact SHA correlation",
    evidence: s062UniversalCreateEvidence,
    reportFile: "s062-universal-create-report.json",
    staleMessage: "universal create evidence: S062 Universal Create report is stale or belongs to another run",
    passMessage: "universal create evidence: S062 Universal Create report did not pass",
    checkPrefix: "universal create evidence: S062 check",
    probes: ["foreign customer"],
    foreignProjectControl: true,
    checks: [
      "ownerIdentityVerified",
      "contextProjectSeeded",
      "createMenuEstimateFirst",
      "createMenuContextFreeHrefs",
      "createMenu1440",
      "createMenu1024",
      "createMenu768",
      "createMenu390",
      "athenaEntryGateConsistent",
      "estimateFromScopeContinuity",
      "customerCreateLandsOnRecord",
      "customerRecordRefreshPersists",
      "jobIntentSurvivesProjectCreate",
      "invoiceIntentQueueContext",
      "changeOrderIntentQueueContext",
      "taskIntentQueueContext",
      "scheduleEntryLandsOnDispatch",
      "projectContextHrefsPreserved",
      "projectContextJobLandsOnJobForm",
      "technicianIdentityVerified",
      "technicianCreateMenuRefused",
      "technicianCreateApiForbidden",
      "foreignProjectFixtureVerified",
      "foreignProjectInvisibleNonActionable",
    ],
    screenshots: [
      ...["1440", "1024", "768", "390"].map((name) => [name, "09x", "s062-create-menu"]),
      ...["1440", "390"].map((name) => [name, "09y", "s062-customer-record"]),
      ["390", "09z", "s062-job-continuity"],
    ],
  },
  s063: {
    label: "S063",
    shaMessage: "deployment identity: S063 certification requires exact SHA correlation",
    evidence: s063CrmEvidence,
    reportFile: "s063-crm-report.json",
    staleMessage: "crm evidence: S063 CRM report is stale or belongs to another run",
    passMessage: "crm evidence: S063 CRM report did not pass",
    checkPrefix: "crm evidence: S063 check",
    probes: ["foreign customer"],
    foreignProjectControl: true,
    checks: [
      "ownerIdentityVerified",
      "leadLaneSeededBeyondFive",
      "followUpsSeededAssignedUnassigned",
      "sentProposalSeeded",
      "acceptedProposalAwardsProject",
      "crmOverview1440",
      "crmOverview1024",
      "crmOverview768",
      "crmOverview390",
      "followUpOwnershipDisclosed",
      "recentCustomerReachable",
      "pipelineLanesVisible",
      "sentProposalWholeDollarAmount",
      "leadRecordsReachableDesktop",
      "leadRecordsReachableMobile",
      "awardedLinkLandsOnProject",
      "refreshPreservesCrm",
      "foreignProjectFixtureVerified",
      "foreignProjectInvisibleNonActionable",
    ],
    screenshots: [
      ...["1440", "1024", "768", "390"].map((name) => [name, "10a", "s063-crm-overview"]),
      ["1440", "10b", "s063-crm-pipeline-expanded"],
      ["390", "10c", "s063-crm-mobile-pipeline"],
    ],
  },
  s064: {
    label: "S064",
    shaMessage: "deployment identity: S064 certification requires exact SHA correlation",
    evidence: s064AssemblyEvidence,
    reportFile: "s064-assembly-picker-report.json",
    staleMessage: "assembly picker evidence: S064 assembly picker report is stale or belongs to another run",
    passMessage: "assembly picker evidence: S064 embedded assembly picker report did not pass",
    checkPrefix: "assembly picker evidence: S064 check",
    probes: ["foreign estimate"],
    checks: [
      "ownerIdentityVerified",
      "installedAssemblyFixtureReady",
      "starterFixtureReady",
      "draftEstimateSeeded",
      "pickerSearchFindsInstalled",
      "previewResolvesCostAndComponents",
      "reviewFirstNoWriteBeforeAdd",
      "explicitAddPersistsLineProvenance",
      "totalsRefreshAfterAdd",
      "lineSurvivesReload1440",
      "lineSurvivesReload1024",
      "lineSurvivesReload768",
      "lineSurvivesReload390",
      "provenanceVisiblePriceStage",
      "starterSetupGuidedNotPriced",
      "starterAddRefusedNoWrite",
      "foreignEstimateFixtureVerified",
      "foreignEstimateNonActionable",
    ],
    screenshots: [
      ["1440", "09n", "s064-assembly-preview"],
      ...["1440", "1024", "768", "390"].map((name) => [name, "09o", "s064-line-reloaded"]),
      ["390", "09p", "s064-starter-setup"],
    ],
  },
  s065: {
    label: "S065",
    shaMessage: "deployment identity: S065 certification requires exact SHA correlation",
    evidence: s065TakeoffEvidence,
    reportFile: "s065-takeoff-report.json",
    staleMessage: "takeoff evidence: S065 takeoff report is stale or belongs to another run",
    passMessage: "takeoff evidence: S065 project takeoff report did not pass",
    checkPrefix: "takeoff evidence: S065 check",
    probes: ["foreign project"],
    checks: [
      "ownerIdentityVerified",
      "technicianIdentityVerified",
      "assemblyFixtureReady",
      "projectEstimateSeeded",
      "takeoffCreatedViaUi",
      "serverRecomputedQuantities",
      "clientSuppliedQuantityIgnored",
      "invalidDimensionsRefused",
      "draftApplyRefused409",
      "revisionEditCreatesNewRevision",
      "priorRevisionRetainedImmutable",
      "reviewedApplyViaUi",
      "estimateLineProvenance",
      "unmappedLineNotApplied",
      "applyIdempotentNoDuplicate",
      "takeoffSurvivesReload1440",
      "takeoffSurvivesReload1024",
      "takeoffSurvivesReload768",
      "takeoffSurvivesReload390",
      "technicianWriteForbidden403",
      "technicianPanelReadOnly",
      "foreignProjectFixtureVerified",
      "foreignTakeoffNonActionable",
      "portalTakeoffDenied"
    ],
    screenshots: [
      ["1440", "09za", "s065-takeoff-created"],
      ...["1440", "1024", "768", "390"].map((name) => [name, "09zb", "s065-takeoff-reloaded"]),
      ["390", "09zc", "s065-technician-readonly"],
    ],
  },
  s066: {
    label: "S066",
    shaMessage: "deployment identity: S066 certification requires exact SHA correlation",
    evidence: s066FieldWorkspaceEvidence,
    reportFile: "s066-field-workspace-report.json",
    staleMessage: "field workspace evidence: S066 field workspace report is stale or belongs to another run",
    passMessage: "field workspace evidence: S066 mobile job action workspace report did not pass",
    checkPrefix: "field workspace evidence: S066 check",
    probes: ["foreign customer", "foreign job", "foreign job schedule", "foreign job assignment", "foreign job field action", "foreign job note"],
    foreignJobControl: true,
    checks: [
      "ownerIdentityVerified",
      "technicianIdentityVerified",
      "assignedJobDispatched",
      "projectJobRowLinksToField390",
      "projectJobRowLinksToField768",
      "fieldContextReadable390",
      "fieldContextReadable768",
      "fieldContextReadable1024",
      "fieldContextReadable1440",
      "singleNextActionStateAware",
      "refreshPreservesSelection",
      "repeatedJobParamNormalized",
      "unassignedJobHiddenNonActionable",
      "foreignJobHiddenNonActionable",
      "archivedJobNonActionable",
      "archivedJobHasNoProjectFieldLink",
    ],
    screenshots: [
      ...["390", "768"].map((name) => [name, "09j", "s066-project-job-row"]),
      ...["1440", "1024", "768", "390"].map((name) => [name, "09k", "s066-field-workspace"]),
    ],
  },
  s067: {
    label: "S067",
    shaMessage: "deployment identity: S067 certification requires exact SHA correlation",
    evidence: s067ScheduleVisitEvidence,
    reportFile: "s067-schedule-visit-report.json",
    staleMessage: "schedule visit evidence: S067 schedule visit report is stale or belongs to another run",
    passMessage: "schedule visit evidence: S067 scheduling and visit continuity report did not pass",
    checkPrefix: "schedule visit evidence: S067 check",
    probes: ["foreign customer", "foreign job", "foreign job schedule", "foreign job assignment"],
    foreignJobControl: true,
    checks: [
      "ownerIdentityVerified",
      "technicianIdentityVerified",
      "jobScheduledAndAssigned",
      "conflictPreviewOverlap",
      "conflictingScheduleRefused409",
      "conflictingRescheduleRefused409",
      "reschedulePersisted",
      "dispatchDayContainsJob",
      "dispatchWeekContainsJob1440",
      "dispatchWeekContainsJob1024",
      "dispatchWeekContainsJob768",
      "dispatchWeekContainsJob390",
      "projectJobCaptureLinkForwardsContext",
      "linkedVisitJobIdPersisted",
      "linkedVisitHistoryLabelled390",
      "linkedVisitHistoryLabelled768",
      "projectOnlyVisitPreserved",
      "invalidJobContextWarnedProjectOnly",
      "foreignJobVisitCreateDenied",
      "technicianVisitCreateForbidden",
      "surfacesRefreshAfterCapture",
    ],
    screenshots: [
      ...["1440", "1024", "768", "390"].map((name) => [name, "09l", "s067-dispatch-week"]),
      ...["390", "768"].map((name) => [name, "09m", "s067-visit-history"]),
    ],
  },
  s076: {
    label: "S076",
    shaMessage: "deployment identity: S076 certification requires exact SHA correlation",
    evidence: s076SloEvidence,
    reportFile: "s076-slo-report.json",
    staleMessage: "SLO evidence: S076 SLO report is stale or belongs to another run",
    passMessage: "SLO evidence: S076 SLO instrumentation report did not pass",
    checkPrefix: "SLO evidence: S076 check",
    // No scenario-specific isolation probe or screenshot: SLO
    // instrumentation has no tenant record or UI surface. Canonical
    // capture + tenant isolation still run and must pass overall.
    probes: [],
    checks: [
      "stagingTargetVerified",
      "ownerIdentityVerified",
      "readySloRegistryExact",
      "readySloDependenciesExact",
      "thresholdConfigurationConsistent",
      "readySloLeakageNegative",
      "authenticatedJourneyProbesAccepted",
      "authenticatedClientErrorProbeDenied",
      "unauthenticatedJourneyProbesRefused401",
      "observabilityGapRecorded",
    ],
    screenshots: [],
  },
  s077: {
    label: "S077",
    shaMessage: "deployment identity: S077 certification requires exact SHA correlation",
    evidence: s077OperatorEvidence,
    reportFile: "s077-operator-report.json",
    staleMessage: "operator evidence: S077 operator report is stale or belongs to another run",
    passMessage: "operator evidence: S077 retry and dead-letter operator controls report did not pass",
    checkPrefix: "operator evidence: S077 check",
    // Cross-tenant/wrong-role denial is proven inside the scenario
    // (foreign owner + technician fixtures); canonical capture + tenant
    // isolation still run and must pass overall.
    probes: [],
    checks: [
      "stagingTargetVerified",
      "ownerIdentityVerified",
      "technicianIdentityVerified",
      "foreignOwnerIdentityVerified",
      "mutationsFlagEnabled",
      "operatorInspectRedacted",
      "resetRowsInvisible",
      "emailSeededRowsVisible",
      "emailDispatchNowOrGapRecorded",
      "emailMarkReviewedOrGapRecorded",
      "emailTerminalNeverResentOrGapRecorded",
      "athenaInspectRedacted",
      "athenaReplayOrGapRecorded",
      "jobRunsLedgerShape",
      "supplierRerunOrGapRecorded",
      "auditProxyAndGapRecorded",
      "flagOffGapRecorded",
      "technicianDenied403",
      "foreignTenantDenied",
      "unauthenticatedDenied401",
      "operationsPage1440",
      "operationsPage1024",
      "operationsPage768",
      "operationsPage390",
      "observabilityGapsRecorded",
    ],
    screenshots: [
      ...["1440", "1024", "768", "390"].map((name) => [name, "09n", "s077-operations"]),
    ],
  },
  s081: {
    label: "S081",
    shaMessage: "deployment identity: S081 certification requires exact SHA correlation",
    evidence: s081PricingPolicyEvidence,
    reportFile: "s081-pricing-policy-report.json",
    staleMessage: "pricing policy evidence: S081 pricing policy report is stale or belongs to another run",
    passMessage: "pricing policy evidence: S081 persisted organization pricing policy report did not pass",
    checkPrefix: "pricing policy evidence: S081 check",
    // Cross-tenant/wrong-role denial is proven inside the scenario
    // (foreign owner + technician fixtures); canonical capture + tenant
    // isolation still run and must pass overall. No screenshot: the
    // policy surface is certified over its HTTP contract.
    probes: [],
    checks: [
      "stagingTargetVerified",
      "ownerIdentityVerified",
      "technicianIdentityVerified",
      "foreignOwnerIdentityVerified",
      "initialSuggestionRecorded",
      "policyCreatedAndActivated",
      "suggestionSourceSwitchOrGapRecorded",
      "oneActiveInvariant",
      "explicitApplySnapshotRecorded",
      "policyChangeLeavesDraftUnchanged",
      "finalizedEstimateUnchangedOrGapRecorded",
      "rollbackRestoresPriorValuesAsNewVersion",
      "effectiveDateResolution",
      "auditRowsPresent",
      "technicianDenied403",
      "foreignTenantDenied",
      "unauthenticatedDenied401",
      "priorSuggestionRestoredOrGapRecorded",
      "observabilityGapsRecorded",
    ],
    screenshots: [],
  },
  s094: {
    label: "S094",
    shaMessage: "deployment identity: S094 certification requires exact SHA correlation",
    evidence: s094PerformanceEvidence,
    reportFile: "s094-performance-report.json",
    staleMessage: "performance evidence: S094 performance report is stale or belongs to another run",
    passMessage: "performance evidence: S094 critical workflow performance budgets report did not pass",
    checkPrefix: "performance evidence: S094 check",
    // Budgets are measured on the synthetic TEST Org owner only; no
    // tenant record or screenshot surface. Canonical capture + tenant
    // isolation still run and must pass overall.
    probes: [],
    checks: [
      "stagingTargetVerified",
      "ownerIdentityVerified",
      "readyPerformanceBudgetsExact",
      "readyPerformanceBudgetsLeakageNegative",
      "journeyBudgetsPassed",
      "costbookColdBudgetPassed",
      "costbookWarmBudgetPassed",
      "costbookConcurrentBudgetPassed",
      "renderedLoadingBudgetsPassed",
      "forcedBreachFailsClosed",
      "belowFloorIsNoData",
      "instanceColdGapRecorded",
      "reportLeakageNegative",
    ],
    screenshots: [],
  },
  s098: {
    label: "S098",
    shaMessage: "deployment identity: S098 certification requires exact SHA correlation",
    evidence: s098MultiRoleEvidence,
    reportFile: "s098-multi-role-report.json",
    staleMessage: "multi-role evidence: S098 multi-role report is stale or belongs to another run",
    passMessage: "multi-role evidence: S098 multi-role multi-viewport report did not pass",
    checkPrefix: "multi-role evidence: S098 check",
    probes: [],
    checks: S098_CHECKS,
    screenshots: S098_ROLE_MATRIX.filter(
      (entry) =>
        entry.role !== "dispatcher" ||
        (s098MultiRoleEvidence?.cells ?? []).some(
          (cell) => cell?.role === "dispatcher" && cell?.status === "pass",
        ),
    ).flatMap((entry) => entry.viewports.map((name) => [name, "09x", `s098-${entry.role}`])),
  },
  s097: {
    label: "S097",
    shaMessage: "deployment identity: S097 certification requires exact SHA correlation",
    evidence: s097PortalEvidence,
    reportFile: "s097-portal-report.json",
    staleMessage: "portal evidence: S097 customer portal report is stale or belongs to another run",
    passMessage: "portal evidence: S097 customer portal beta evidence report did not pass",
    checkPrefix: "portal evidence: S097 check",
    // Cross-tenant/wrong-role denial is proven inside the scenario
    // (foreign owner + technician fixtures); canonical capture + tenant
    // isolation still run and must pass overall.
    probes: [],
    checks: [
      "stagingTargetVerified",
      "ownerIdentityVerified",
      "technicianIdentityVerified",
      "foreignOwnerIdentityVerified",
      "estimateFinalizedCentExact",
      "proposalsSentCentExact",
      "portalIssuanceContract",
      "portalRedemptionAndSessionScope",
      "portalProposalReviewSameAmounts",
      "portalProposalAcceptDecision",
      "portalProposalDeclineDecision",
      "contractCreatedCentExact",
      "portalContractSignature",
      "signReplayRefused409",
      "invoiceIssuedCentExact",
      "portalInvoiceViewPaymentHandoff",
      "portalInvoicePage1440",
      "portalInvoicePage390",
      "replayRedemptionDenied",
      "revokeBeforeRedemptionDenied",
      "technicianPortalWriteForbidden403",
      "unauthenticatedDenied401",
      "foreignPortalRecordsDenied",
      "revokeAfterRedemptionKillsSession",
      "observabilityGapsRecorded",
    ],
    screenshots: [
      ...["1440", "390"].map((name) => [name, "09zd", "s097-portal-invoice"]),
    ],
  },
  s102: {
    label: "S102",
    shaMessage: "deployment identity: S102 certification requires exact SHA correlation",
    evidence: s102PaymentTermsEvidence,
    reportFile: "s102-payment-terms-report.json",
    staleMessage: "payment terms evidence: S102 payment terms report is stale or belongs to another run",
    passMessage: "payment terms evidence: S102 deposit and payment-schedule report did not pass",
    checkPrefix: "payment terms evidence: S102 check",
    // Cross-tenant/wrong-role/portal denial is proven inside the
    // scenario (foreign owner + technician + other-customer portal
    // fixtures); canonical capture + tenant isolation still run and
    // must pass overall.
    probes: [],
    checks: [
      "stagingTargetVerified",
      "ownerIdentityVerified",
      "technicianIdentityVerified",
      "foreignOwnerIdentityVerified",
      "estimateFinalizedCentExact",
      "negativeSchedulesRefusedNoPartialWrite",
      "termsAuthoredCentExact",
      "proposalSentFrozenTerms",
      "postSendEditPersistedLive",
      "editAfterSendPortalStillFrozen",
      "acceptanceFreezesBillingPlan",
      "depositDueVisibility",
      "fixedDateDueReadTime",
      "portalScheduleRoundedWholeDollars",
      "milestoneBillPartialPayTransitions",
      "acceptedTermsImmutable409",
      "contractSnapshotScheduleExact",
      "contractPdfScheduleOrGapRecorded",
      "technicianWriteDenied403",
      "foreignTenantDenied",
      "unauthenticatedDenied401",
      "portalOwnOrgOnly",
      "browserSurfaces1440",
      "browserSurfaces390",
      "observabilityGapsRecorded",
    ],
    screenshots: [
      ...["1440", "390"].map((name) => [name, "09s", "s102-proposal-schedule"]),
      ...["1440", "390"].map((name) => [name, "09t", "s102-billing-plan"]),
      ...["1440", "390"].map((name) => [name, "09u", "s102-portal-schedule"]),
    ],
  },
};

if (boundedScenarioGates[scenario]) {
  const gate = boundedScenarioGates[scenario];
  if (target?.shaCorrelated !== true) {
    scenarioFailures.push(gate.shaMessage);
  }
  for (const probeName of gate.probes) {
    const probe = (isolation?.probes ?? []).find((entry) => entry.name === probeName);
    if (probeName === "foreign customer") {
      const projectProbe = (isolation?.probes ?? []).find((entry) => entry.name === "foreign project");
      if (!probe?.passed && !projectProbe?.passed) {
        scenarioFailures.push("tenant isolation: foreign customer/project denial was not proven");
      }
      continue;
    }
    if (!probe?.passed) {
      scenarioFailures.push(`tenant isolation: ${probeName} denial was not proven`);
    }
  }
  if (gate.foreignJobControl) {
    const jobControl = (isolation?.probes ?? []).find((entry) => entry.name === "foreign job positive control");
    const jobProof = jobControl?.fixtureProof;
    const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
    if (jobControl?.passed !== true || jobProof?.fixtureVerified !== true || jobProof?.passed !== true ||
        !uuid.test(jobProof?.jobId ?? "") || !uuid.test(jobProof?.smokeOrgId ?? "") || !uuid.test(jobProof?.ownerOrgId ?? "") ||
        jobProof.ownerOrgId.toLowerCase() === jobProof.smokeOrgId.toLowerCase() || ![403, 404].includes(jobProof?.apiStatus)) {
      scenarioFailures.push("tenant isolation: foreign job fixture existence and distinct tenant ownership were not proven");
    }
  }
  if (scenario === "s058") {
    const invoiceProof = s058InvoiceEvidence?.foreignInvoiceFixture;
    const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
    if (invoiceProof?.fixtureVerified !== true || invoiceProof?.passed !== true ||
        !uuid.test(invoiceProof?.invoiceId ?? "") || !uuid.test(invoiceProof?.smokeOrgId ?? "") || !uuid.test(invoiceProof?.ownerOrgId ?? "") ||
        invoiceProof.ownerOrgId.toLowerCase() === invoiceProof.smokeOrgId.toLowerCase() || ![403, 404].includes(invoiceProof?.apiStatus)) {
      scenarioFailures.push("invoice evidence: foreign invoice fixture existence and distinct tenant ownership were not proven");
    }
  }
  if (scenario === "s055") {
    const contractProof = s055ContractEvidence?.foreignContractFixture;
    const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
    if (contractProof?.fixtureVerified !== true || contractProof?.passed !== true ||
        !uuid.test(contractProof?.contractId ?? "") || !uuid.test(contractProof?.smokeOrgId ?? "") || !uuid.test(contractProof?.ownerOrgId ?? "") ||
        contractProof.ownerOrgId.toLowerCase() === contractProof.smokeOrgId.toLowerCase() || ![403, 404].includes(contractProof?.apiStatus)) {
      scenarioFailures.push("contract evidence: foreign contract fixture existence and distinct tenant ownership were not proven");
    }
    // Bounded capture: the canonical pass must not create downstream
    // contract/invoice state in an s055 run (s054 precedent).
    if (viewports.some((viewport) =>
      (viewportReports[viewport.name]?.checkpoints ?? []).some((entry) => entry.name === "downstream-state"))) {
      scenarioFailures.push("contract evidence: unexpected downstream workflow evidence in bounded s055 capture");
    }
  }
  if (gate.foreignProjectControl) {
    const projectProof = gate.evidence?.foreignProjectFixture;
    const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
    if (projectProof?.fixtureVerified !== true || projectProof?.passed !== true ||
        !uuid.test(projectProof?.projectId ?? "") || !uuid.test(projectProof?.smokeOrgId ?? "") || !uuid.test(projectProof?.ownerOrgId ?? "") ||
        projectProof.ownerOrgId.toLowerCase() === projectProof.smokeOrgId.toLowerCase() || ![403, 404].includes(projectProof?.apiStatus)) {
      scenarioFailures.push(`${gate.label.toLowerCase()} evidence: foreign project fixture existence and distinct tenant ownership were not proven`);
    }
  }
  if (scenario === "s064") {
    const estimateProof = s064AssemblyEvidence?.foreignEstimateFixture;
    const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
    if (estimateProof?.fixtureVerified !== true || estimateProof?.passed !== true ||
        !uuid.test(estimateProof?.estimateId ?? "") || !uuid.test(estimateProof?.smokeOrgId ?? "") || !uuid.test(estimateProof?.ownerOrgId ?? "") ||
        estimateProof.ownerOrgId.toLowerCase() === estimateProof.smokeOrgId.toLowerCase() || ![403, 404].includes(estimateProof?.apiStatus)) {
      scenarioFailures.push("assembly picker evidence: foreign estimate fixture existence and distinct tenant ownership were not proven");
    }
  }
  if (scenario === "s065") {
    const projectProof = s065TakeoffEvidence?.foreignProjectFixture;
    const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
    if (projectProof?.fixtureVerified !== true || projectProof?.passed !== true ||
        !uuid.test(projectProof?.projectId ?? "") || !uuid.test(projectProof?.smokeOrgId ?? "") || !uuid.test(projectProof?.ownerOrgId ?? "") ||
        projectProof.ownerOrgId.toLowerCase() === projectProof.smokeOrgId.toLowerCase() || ![403, 404].includes(projectProof?.apiStatus)) {
      scenarioFailures.push("takeoff evidence: foreign project fixture existence and distinct tenant ownership were not proven");
    }
  }
  if (scenario === "s076") {
    // The retained run must carry the exact observability gap: signal
    // emission and threshold evaluation are not HTTP-observable, and a
    // report that drops or softens that record cannot pass.
    const gap = s076SloEvidence?.observabilityGap;
    if (gap?.signalEmission !== "not-http-observable" ||
        gap?.thresholdEvaluation !== "not-http-observable" ||
        !String(gap?.detail ?? "").includes("slo.journey_completed") ||
        !String(gap?.detail ?? "").includes("evaluateJourney")) {
      scenarioFailures.push("SLO evidence: S076 observability gap for signal emission / threshold evaluation was not recorded exact");
    }
  }
  if (scenario === "s077") {
    // The retained run must carry exact gap records for every leg that
    // cannot be seeded/observed over HTTP, and no gap for an exercised
    // leg; a report that drops or softens a gap cannot pass.
    const legs = s077OperatorEvidence?.legs ?? {};
    const gapCodes = (s077OperatorEvidence?.gaps ?? []).map((gap) => gap?.code);
    const legGaps = {
      emailDispatchNow: "email-pending-dispatch-now-not-exercised",
      emailMarkReviewed: "email-terminal-mark-reviewed-not-exercised",
      athenaReplay: "athena-dead-letter-replay-not-exercised",
      supplierRerunProducedRun: "supplier-rerun-no-configured-target",
    };
    for (const code of ["operator-audit-not-http-observable", "flag-off-mutation-404-not-exercised"]) {
      if (!gapCodes.includes(code)) {
        scenarioFailures.push(`operator evidence: S077 always-recorded gap "${code}" missing`);
      }
    }
    for (const [leg, code] of Object.entries(legGaps)) {
      if (legs[leg] === true && gapCodes.includes(code)) {
        scenarioFailures.push(`operator evidence: S077 gap "${code}" recorded although ${leg} was exercised`);
      }
      if (legs[leg] !== true && !gapCodes.includes(code)) {
        scenarioFailures.push(`operator evidence: S077 leg ${leg} was not exercised and gap "${code}" was not recorded`);
      }
    }
    if (legs.emailDispatchNow !== true && legs.emailMarkReviewed !== true) {
      scenarioFailures.push("operator evidence: S077 exercised no email mutation leg");
    }
    if (legs.emailDispatchNow === true && legs.emailSingleSendProven !== true &&
        !gapCodes.includes("email-single-send-provider-not-proven")) {
      scenarioFailures.push("operator evidence: S077 dispatch-now without proven single-send and no provider gap recorded");
    }
    for (const gap of s077OperatorEvidence?.gaps ?? []) {
      if (gap?.status !== "not-exercised" || !String(gap?.detail ?? "").includes("same SHA")) {
        scenarioFailures.push(`operator evidence: S077 gap "${gap?.code}" is not the exact recorded gap`);
      }
    }
  }
  if (scenario === "s081") {
    // Exact gap records for legs the seeded state cannot support; no
    // gap for an exercised leg. Reuse the scenario's own assessment
    // (exact detail, known codes, duplicates, leg consistency) — a
    // substring check would wave through softened/unknown records.
    for (const problem of assessGapRecords(
      s081PricingPolicyEvidence?.gaps ?? [],
      s081PricingPolicyEvidence?.legs ?? {},
    )) {
      scenarioFailures.push(`pricing policy evidence: S081 ${problem}`);
    }
  }
  if (scenario === "s098") {
    // Full matrix assessment: every role/viewport cell accounted for,
    // dispatcher gap exact or exercised, console/network retained,
    // credential scan clean. Dispatcher screenshots are required
    // only when the leg was exercised (see gate screenshot list).
    for (const problem of assessS098Report(s098MultiRoleEvidence ?? {})) {
      scenarioFailures.push(`multi-role evidence: S098 ${problem}`);
    }
  }
  if (scenario === "s097") {
    // Exact gap records for legs no HTTP caller can observe in one run
    // (delivery dispatch, expiry passage); reuse the scenario's own
    // assessment so softened/unknown records cannot pass.
    for (const problem of assessS097GapRecords(
      s097PortalEvidence?.gaps ?? [],
      s097PortalEvidence?.legs ?? {},
    )) {
      scenarioFailures.push(`portal evidence: S097 ${problem}`);
    }
  }
  if (scenario === "s102") {
    // Exact gap records for legs main cannot support; no gap for an
    // exercised leg (the contract-PDF leg is probed live). Reuse the
    // scenario's own assessment — a substring check would wave through
    // softened/unknown records.
    for (const problem of assessS102GapRecords(
      s102PaymentTermsEvidence?.gaps ?? [],
      s102PaymentTermsEvidence?.legs ?? {},
    )) {
      scenarioFailures.push(`payment terms evidence: S102 ${problem}`);
    }
  }
  if (scenario === "s094") {
    // Every budget verdict must reproduce from its retained raw samples
    // at/above its sample floor (no_data never passes), and the
    // instance-cold gap must be retained exact.
    for (const problem of assessVerdicts(s094PerformanceEvidence?.verdicts ?? [])) {
      scenarioFailures.push(`performance evidence: S094 ${problem}`);
    }
    const gaps = s094PerformanceEvidence?.gaps ?? [];
    if (gaps.length !== 1 || gaps[0]?.code !== INSTANCE_COLD_GAP.code || gaps[0]?.detail !== INSTANCE_COLD_GAP.detail) {
      scenarioFailures.push("performance evidence: S094 instance-cold gap was not recorded exact");
    }
    if (s094PerformanceEvidence?.thresholdFixtures?.forcedBreach?.status !== "breach" ||
        s094PerformanceEvidence?.thresholdFixtures?.belowFloor?.status !== "no_data") {
      scenarioFailures.push("performance evidence: S094 threshold fixtures did not fail closed");
    }
  }
  if (gate.evidence?.result !== "PASS") {
    scenarioFailures.push(gate.passMessage);
  }
  if (expectedRunId && gate.evidence?.runId !== expectedRunId) {
    scenarioFailures.push(gate.staleMessage);
  }
  for (const checkName of gate.checks) {
    if (gate.evidence?.checks?.[checkName] !== true) {
      scenarioFailures.push(`${gate.checkPrefix} "${checkName}" did not pass`);
    }
  }
  const capturedByName = new Map(captured.map((entry) => [entry.file, entry]));
  const requiredScreenshots = gate.screenshots.filter(([name]) =>
    viewports.some((viewport) => viewport.name === name),
  );
  for (const [requiredViewport, sequence, checkpointName] of requiredScreenshots) {
    const viewport = VIEWPORTS.find((entry) => entry.name === requiredViewport);
    const file = screenshotFileName(requiredViewport, sequence, checkpointName);
    const actual = capturedByName.get(file);
    if (!actual) {
      scenarioFailures.push(`${requiredViewport}: missing ${gate.label} scenario screenshot ${file}`);
    } else if (!Number.isFinite(actual.bytes) || actual.bytes <= 0) {
      scenarioFailures.push(`${requiredViewport}: empty ${gate.label} scenario screenshot ${file}`);
    } else if (actual.width !== viewport?.width) {
      scenarioFailures.push(`${requiredViewport}: ${gate.label} scenario screenshot ${file} has width ${actual.width}, expected ${viewport?.width}`);
    }
  }
}

const scenarioResult = scenarioFailures.length === 0 ? "PASS" : "FAIL";

const downstreamReported = viewports.some((viewport) =>
  (viewportReports[viewport.name]?.checkpoints ?? []).some((checkpoint) => checkpoint.name === "downstream-state"),
);

const allViewportsPass = viewports.every((viewport) => viewportResult(viewport.name) === "PASS");
const everythingClean =
  authResult === "PASS" && isolationResult === "PASS" && artifactResult === "PASS" && scenarioResult === "PASS" && allViewportsPass;
const overall = everythingClean ? (isFullMatrix ? "PASS" : "PARTIAL") : "FAIL";

// Phase 21 — machine-readable metadata. Carries no passwords, tokens, cookies,
// or storage state.
const metadata = {
  repository: process.env.GITHUB_REPOSITORY ?? "404TradeOS-LLC/TradeOS",
  commitSha: process.env.GITHUB_SHA ?? null,
  branch: process.env.GITHUB_REF_NAME ?? null,
  previewUrl: target?.baseUrl ?? null,
  environment: target?.environment ?? null,
  deploymentCommitSha: target?.deploymentCommitSha ?? null,
  shaCorrelated: target?.shaCorrelated ?? false,
  workflow: process.env.GITHUB_WORKFLOW ?? "Beta Evidence",
  runId: process.env.GITHUB_RUN_ID ?? null,
  smokeTenant: process.env.BETA_SMOKE_TENANT_LABEL ?? null,
  scenario,
  evidenceRunId: expectedRunId,
  evidenceScope: scenario === "beta_pdf" ? "customer-project-ai-estimate-proposal-pdf" : "full-contractor-workflow",
  releaseApproval: "NOT_GRANTED",
  viewports: viewports.map((viewport) => viewport.width),
  fullViewportMatrix: isFullMatrix,
  staleViewports,
  startedAt: process.env.BETA_STARTED_AT ?? null,
  completedAt: new Date().toISOString(),
  results: {
    authentication: authResult,
    tenantIsolation: isolationResult,
    artifacts: artifactResult,
    scenario: scenarioResult,
    s052RoleEvidence: scenario === "s052" ? (s052RoleEvidence?.result ?? "FAIL") : null,
    s056DispatchEvidence: scenario === "s056" ? (s056DispatchEvidence?.result ?? "FAIL") : null,
    s057FieldEvidence: scenario === "s057" ? (s057FieldEvidence?.result ?? "FAIL") : null,
    s054ProposalEvidence: scenario === "s054" ? (s054ProposalEvidence?.result ?? "FAIL") : null,
    s058InvoiceEvidence: scenario === "s058" ? (s058InvoiceEvidence?.result ?? "FAIL") : null,
    s055ContractEvidence: scenario === "s055" ? (s055ContractEvidence?.result ?? "FAIL") : null,
    s060TodayEvidence: scenario === "s060" ? (s060TodayEvidence?.result ?? "FAIL") : null,
    s061TodayEvidence: scenario === "s061" ? (s061TodayEvidence?.result ?? "FAIL") : null,
    s062UniversalCreateEvidence: scenario === "s062" ? (s062UniversalCreateEvidence?.result ?? "FAIL") : null,
    s063CrmEvidence: scenario === "s063" ? (s063CrmEvidence?.result ?? "FAIL") : null,
    s065TakeoffEvidence: scenario === "s065" ? (s065TakeoffEvidence?.result ?? "FAIL") : null,
    s076SloEvidence: scenario === "s076" ? (s076SloEvidence?.result ?? "FAIL") : null,
    s077OperatorEvidence: scenario === "s077" ? (s077OperatorEvidence?.result ?? "FAIL") : null,
    s081PricingPolicyEvidence: scenario === "s081" ? (s081PricingPolicyEvidence?.result ?? "FAIL") : null,
    s094PerformanceEvidence: scenario === "s094" ? (s094PerformanceEvidence?.result ?? "FAIL") : null,
    s097PortalEvidence: scenario === "s097" ? (s097PortalEvidence?.result ?? "FAIL") : null,
    s102PaymentTermsEvidence: scenario === "s102" ? (s102PaymentTermsEvidence?.result ?? "FAIL") : null,
    s098MultiRoleEvidence: scenario === "s098" ? (s098MultiRoleEvidence?.result ?? "FAIL") : null,
    viewports: Object.fromEntries(viewports.map((viewport) => [viewport.width, viewportResult(viewport.name)])),
  },
  screenshotCount: captured.length,
  artifactFailures: validation.failures,
  result: overall,
};

await fs.writeFile(path.join(outDir, "metadata.json"), `${JSON.stringify(metadata, null, 2)}\n`);

// Phase 29 — Actions summary. No secrets.
const rows = [
  ["Repository", metadata.repository],
  ["Commit", metadata.commitSha ?? "unknown"],
  ["Branch", metadata.branch ?? "unknown"],
  ["RC URL", metadata.previewUrl ?? "UNRESOLVED"],
  ["Environment", metadata.environment ?? "UNRESOLVED"],
  ["Deployment SHA correlated", metadata.shaCorrelated ? "YES" : "NO"],
  ["Smoke tenant", metadata.smokeTenant ?? "unset"],
  ["Scenario", scenario],
  ["Scenario evidence", scenarioResult],
  ["Authentication", authResult],
  ["Tenant isolation", isolationResult],
  ...VIEWPORTS.map((viewport) => [
    viewport.name,
    viewports.some((selected) => selected.name === viewport.name) ? viewportResult(viewport.name) : "NOT RUN",
  ]),
  ["Downstream workflow", downstreamReported ? "PASS" : "N/A"],
  ["Artifact validation", artifactResult],
  ["Overall", overall],
];

const summary = [
  "# TradeOS Beta Evidence",
  "",
  "| Check | Result |",
  "| --- | --- |",
  ...rows.map(([label, value]) => `| ${label} | ${value} |`),
  "",
];

if (scenarioFailures.length > 0) {
  summary.push("## Scenario validation failures", "");
  for (const item of scenarioFailures) summary.push(`- ${item}`);
  summary.push("");
}

if (!validation.ok) {
  summary.push("## Artifact validation failures", "");
  for (const item of validation.failures) {
    summary.push(`- \`${item.file}\` — ${item.code}: ${item.detail}`);
  }
  summary.push("");
}

const summaryText = `${summary.join("\n")}\n`;
if (summaryPath) await fs.appendFile(summaryPath, summaryText);
console.log(summaryText);

if (overall === "FAIL") {
  console.error("::error::[validate-artifacts] Beta evidence is NOT complete. See the summary table above.");
  process.exit(1);
}
if (overall === "PARTIAL") {
  console.log(
    "::notice::Partial run: only " +
      viewports.map((viewport) => `${viewport.width}px`).join(", ") +
      " were validated. This is not beta evidence.",
  );
}
