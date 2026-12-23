import { betaBrowserLaunchOptions, safeEvidenceError } from "./lib/browser-runtime.mjs";
// S081 — certify the persisted organization pricing policy over HTTP on
// the synthetic TEST Org (staging only): create/activate a versioned
// policy, one-active invariant, suggestion source switching to the
// policy (legacy->policy when no policy pre-exists), explicit apply to
// a draft estimate with the applied snapshot recorded, a later policy
// change leaving existing draft/finalized estimates' pricing fields
// and totals byte-identical, a future-dated activation not displacing
// the current suggestion, rollback restoring prior values as a new
// version, audit rows for create/activate/supersede/rollback, and
// technician/foreign/unauthenticated denial.
//
// Shared-org safety: values are unique per run, every record created
// is synthetic (example.invalid customer), and the pre-run governing
// policy is restored at the end by rolling it back as a new version
// (also attempted best-effort on failure). Legs the real seeded state
// cannot support — legacy switch when a policy already governs,
// finalized estimate the checklist refuses, restoring a legacy/none
// suggestion with no deactivate endpoint — are recorded verbatim as
// gap records (lib/s081-pricing-policy.mjs), never asserted around.
// No storage state is persisted; no credential is logged.

import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { assertApprovedRcUrl, deriveEnvironmentFromUrl } from "./lib/rc-target.mjs";
import {
  assessAudit,
  assessFinalizationOutcome,
  assessFreshEstimate,
  assessGapRecords,
  assessPolicy,
  assessSuggestionResponse,
  assessVersions,
  auditActionsFor,
  fingerprintsEqual,
  gapRecord,
  policyValuesEqual,
  pricingFingerprint,
  snapshotMatchesPolicy,
} from "./lib/s081-pricing-policy.mjs";
import {
  createApi,
  denied,
  masked,
  resolveTechnician,
  seedCustomerProject,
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
const outDir = process.env.BETA_EVIDENCE_DIR || "../artifacts/beta-evidence";

function fail(message) {
  console.error(`::error::[s081-pricing-policy-evidence] ${message}`);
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
  if (!value) fail(`${name} is required for S081 pricing-policy evidence.`);
}
if (!uuidPattern.test(expectedOrgId)) {
  fail("BETA_SMOKE_ORG_ID must pin the synthetic TEST Org UUID before S081 capture.");
}
if (!uuidPattern.test(foreignOwnerOrgId) || foreignOwnerOrgId.toLowerCase() === expectedOrgId.toLowerCase()) {
  fail("BETA_FOREIGN_OWNER_ORG_ID must identify a distinct foreign fixture tenant before S081 capture.");
}
if (!allowMutations) fail("BETA_ALLOW_MUTATIONS=true is required for S081 pricing-policy evidence.");

let parsedBaseUrl;
try {
  parsedBaseUrl = assertApprovedRcUrl(baseUrlInput);
} catch (error) {
  fail(error.message);
}
if (deriveEnvironmentFromUrl(parsedBaseUrl.origin) !== "staging") {
  fail("S081 pricing-policy evidence is staging-only: it activates organization pricing policies and must never run against a preview or production target.");
}

await fs.mkdir(outDir, { recursive: true });

const checks = {
  stagingTargetVerified: false,
  ownerIdentityVerified: false,
  technicianIdentityVerified: false,
  foreignOwnerIdentityVerified: false,
  initialSuggestionRecorded: false,
  policyCreatedAndActivated: false,
  suggestionSourceSwitchOrGapRecorded: false,
  oneActiveInvariant: false,
  explicitApplySnapshotRecorded: false,
  policyChangeLeavesDraftUnchanged: false,
  finalizedEstimateUnchangedOrGapRecorded: false,
  rollbackRestoresPriorValuesAsNewVersion: false,
  effectiveDateResolution: false,
  auditRowsPresent: false,
  technicianDenied403: false,
  foreignTenantDenied: false,
  unauthenticatedDenied401: false,
  priorSuggestionRestoredOrGapRecorded: false,
  observabilityGapsRecorded: false,
};

const legs = {
  legacySuggestionSwitch: false,
  finalizedEstimateUnchanged: false,
  priorSuggestionRestored: false,
};
const gaps = [];

const report = {
  generatedAt: new Date().toISOString(),
  runId,
  baseUrl: parsedBaseUrl.origin,
  expectedOrganization: expectedOrg,
  expectedOrganizationId: expectedOrgId,
  owner: null,
  initialSuggestion: null,
  policies: {},
  estimates: {},
  finalizeAttempt: null,
  auditActions: [],
  denialProbes: [],
  restore: null,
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
// Run-unique pricing values so this run's versions are distinguishable
// from every prior run's on the shared synthetic TEST Org.
const hash = [...String(runId)].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) % 100000, 7);
const markupA = Math.round((17 + (hash % 800) / 100) * 100) / 100;
const overheadA = Math.round((6 + (hash % 500) / 100) * 100) / 100;
const targetMarginB = Math.round((31 + (hash % 600) / 100) * 100) / 100;
const overheadB = Math.round((overheadA + 2.13) * 100) / 100;
const markupFuture = Math.round((markupA + 11.11) * 100) / 100;
const futureEffective = new Date(Date.now() + 3650 * 24 * 60 * 60 * 1000).toISOString();

const summarizePolicy = (policy) => policy && ({
  id: policy.id, version: policy.version, status: policy.status, mode: policy.mode,
  markupPct: policy.markupPct, targetMarginPct: policy.targetMarginPct,
  overheadPct: policy.overheadPct, effectiveFrom: policy.effectiveFrom,
  supersedesId: policy.supersedesId, rollbackOfId: policy.rollbackOfId,
});
const policyFrom = (body) => (body?.id ? body : body?.policy ?? null);

let browser;
try {
  browser = await chromium.launch(betaBrowserLaunchOptions());
} catch (error) {
  fail(`Could not launch Chromium: ${error instanceof Error ? error.message.split("\n")[0] : error}`);
}

let failure = null;
const contexts = [];
let ownerContext = null;
let priorPolicy = null;
let priorRestored = false;
try {
  check(
    "stagingTargetVerified",
    deriveEnvironmentFromUrl(parsedBaseUrl.origin) === "staging",
    "resolved RC target is not the canonical staging web alias",
  );

  ownerContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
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

  const getSuggestion = () => api(ownerContext, "GET", "/api/proxy/settings/pricing-policy");
  const getVersions = () => api(ownerContext, "GET", "/api/proxy/settings/pricing-policy/versions");

  // Pre-run state: what governs the suggestion before this run touches
  // anything, so it can be restored (or its non-restorability recorded).
  const initial = await getSuggestion();
  const initialProblems = assessSuggestionResponse(initial.body, { orgId: expectedOrgId });
  check(
    "initialSuggestionRecorded",
    initial.status === 200 && initialProblems.length === 0,
    `initial pricing-policy suggestion failed: HTTP ${initial.status}, problems=${initialProblems.join("; ")}`,
  );
  priorPolicy = initial.body.source === "policy" ? initial.body.policy : null;
  report.initialSuggestion = {
    source: initial.body.source,
    legacyDefaultMarkupPercent: initial.body.legacyDefaultMarkupPercent ?? null,
    policy: summarizePolicy(priorPolicy),
  };

  // Create policy A as a draft, then activate it explicitly.
  // No effectiveFrom for A/B: the server stamps current time, so a
  // rerun shortly after a rollback/restoration version (effective at
  // server time) is not rejected 409 as pre-governing.
  const createdA = await api(ownerContext, "POST", "/api/proxy/settings/pricing-policy", {
    mode: "markup", markupPct: markupA, overheadPct: overheadA,
  });
  const policyA = policyFrom(createdA.body);
  if (createdA.status !== 201 || assessPolicy(policyA, { orgId: expectedOrgId }).length > 0 ||
      policyA.mode !== "markup" || policyA.markupPct !== markupA || policyA.overheadPct !== overheadA) {
    throw new Error(`policy A creation failed: HTTP ${createdA.status}, problems=${assessPolicy(policyA, { orgId: expectedOrgId }).join("; ")}`);
  }
  report.policies.createdA = summarizePolicy(policyA);
  const activatedA = await api(
    ownerContext, "POST", `/api/proxy/settings/pricing-policy/${policyA.id}/activate`, {},
  );
  const activeA = policyFrom(activatedA.body) ?? policyA;
  const afterA = await getSuggestion();
  check(
    "policyCreatedAndActivated",
    (activatedA.status === 200 || activatedA.status === 201) &&
      afterA.status === 200 &&
      afterA.body?.source === "policy" &&
      afterA.body?.suggestion?.policyId === policyA.id &&
      afterA.body?.suggestion?.policyVersion === policyA.version &&
      afterA.body?.suggestion?.markupPct === markupA &&
      afterA.body?.suggestion?.overheadPct === overheadA &&
      assessSuggestionResponse(afterA.body, { orgId: expectedOrgId }).length === 0,
    `policy A activation/suggestion failed: activate HTTP ${activatedA.status}, suggestion source=${afterA.body?.source ?? "missing"}, policyId match=${afterA.body?.suggestion?.policyId === policyA.id}`,
  );
  report.policies.activatedA = summarizePolicy(activeA.status === "active" ? activeA : afterA.body.policy);

  // Suggestion-source switch: legacy/none -> policy is only observable
  // when no policy governed before this run.
  if (initial.body.source !== "policy") {
    legs.legacySuggestionSwitch = true;
  } else {
    gaps.push(gapRecord("legacy-suggestion-switch-not-observable"));
  }
  check("suggestionSourceSwitchOrGapRecorded", true, "unreachable");

  const versionsAfterA = await getVersions();
  const versionsAProblems = assessVersions(versionsAfterA.body?.versions, {
    orgId: expectedOrgId, requireActive: true,
  });
  check(
    "oneActiveInvariant",
    versionsAfterA.status === 200 && versionsAProblems.length === 0 &&
      versionsAfterA.body.versions.find((policy) => policy.status === "active")?.id === policyA.id,
    `one-active invariant after A failed: HTTP ${versionsAfterA.status}, problems=${versionsAProblems.join("; ")}`,
  );

  // Synthetic customer/project + three estimates: applied draft,
  // untouched draft (never auto-applied), finalized candidate.
  const { customerId, projectId } = await seedCustomerProject(api, ownerContext, {
    suffix,
    label: "S081",
    addressLine: "810 Pricing Policy Way",
    scope: "S081 pricing-policy certification scope.",
  });
  report.estimates.customerId = customerId;
  report.estimates.projectId = projectId;

  async function seedEstimate(label) {
    const estimate = await api(ownerContext, "POST", "/api/proxy/estimates", { projectId });
    if (estimate.status !== 201 || !uuidPattern.test(estimate.body?.id ?? "")) {
      throw new Error(`S081 ${label} estimate creation failed: HTTP ${estimate.status}`);
    }
    const line = await api(ownerContext, "POST", `/api/proxy/estimates/${estimate.body.id}/line-items`, {
      description: `S081 ${label} line`,
      quantity: 10,
      unitCost: 100,
      unitOfMeasure: "EA",
      section: "Certification",
      costType: "labor",
    });
    if (line.status !== 201 || !uuidPattern.test(line.body?.id ?? "")) {
      throw new Error(`S081 ${label} estimate line failed: HTTP ${line.status}`);
    }
    return estimate.body.id;
  }
  const appliedDraftId = await seedEstimate("applied-draft");
  const untouchedDraftId = await seedEstimate("untouched-draft");
  const finalizedCandidateId = await seedEstimate("finalized-candidate");
  report.estimates.appliedDraftId = appliedDraftId;
  report.estimates.untouchedDraftId = untouchedDraftId;
  report.estimates.finalizedCandidateId = finalizedCandidateId;

  const getEstimate = (id) => api(ownerContext, "GET", `/api/proxy/estimates/${id}`);

  // Fresh estimates are never auto-priced from the policy (Dec 11 rule).
  const untouchedBefore = await getEstimate(untouchedDraftId);
  const freshProblems = assessFreshEstimate(untouchedBefore.body);
  if (untouchedBefore.status !== 200 || freshProblems.length > 0) {
    throw new Error(
      `fresh estimate did not start at zero pricing with no applied policy: HTTP ${untouchedBefore.status}, problems=${freshProblems.join("; ")}`,
    );
  }

  // Explicit apply to the draft (and the finalized candidate) records
  // the snapshot.
  const applied = await api(
    ownerContext, "POST", `/api/proxy/estimates/${appliedDraftId}/pricing-policy/apply`,
    { policyId: policyA.id },
  );
  const appliedReread = await getEstimate(appliedDraftId);
  check(
    "explicitApplySnapshotRecorded",
    applied.status === 200 &&
      snapshotMatchesPolicy(applied.body, policyA) &&
      appliedReread.status === 200 &&
      snapshotMatchesPolicy(appliedReread.body, policyA),
    `explicit apply snapshot failed: apply HTTP ${applied.status}, snapshot match=${snapshotMatchesPolicy(applied.body, policyA)}/${snapshotMatchesPolicy(appliedReread.body, policyA)}`,
  );
  const appliedCandidate = await api(
    ownerContext, "POST", `/api/proxy/estimates/${finalizedCandidateId}/pricing-policy/apply`,
    { policyId: policyA.id },
  );
  if (appliedCandidate.status !== 200 || !snapshotMatchesPolicy(appliedCandidate.body, policyA)) {
    throw new Error(`finalized-candidate apply failed: HTTP ${appliedCandidate.status}`);
  }

  // Finalize the candidate through the shipped checklist pattern; a
  // refusal is a recorded gap, never faked.
  const checklist = await api(ownerContext, "PATCH", `/api/proxy/estimates/${finalizedCandidateId}`, {
    exclusionsReviewed: true,
    priceSourcesReviewed: true,
  });
  const finalize = checklist.status === 200
    ? await api(ownerContext, "POST", `/api/proxy/estimates/${finalizedCandidateId}/finalize`, {})
    : { status: null, body: null };
  const candidateAfterFinalize = await getEstimate(finalizedCandidateId);
  report.finalizeAttempt = {
    checklistStatus: checklist.status,
    finalizeStatus: finalize.status,
    estimateStatus: candidateAfterFinalize.body?.status ?? null,
  };
  // Only a recognized readiness refusal records the gap; unexpected
  // failures (500, failed checklist/reread) fail the scenario.
  const finalization = assessFinalizationOutcome({
    checklistStatus: checklist.status,
    finalizeStatus: finalize.status,
    rereadStatus: candidateAfterFinalize.status,
    estimateStatus: candidateAfterFinalize.body?.status ?? null,
  });
  if (finalization.problem) throw new Error(finalization.problem);
  const finalizedSeeded = finalization.seeded;
  if (finalization.gap) gaps.push(gapRecord("finalized-estimate-not-seeded"));

  const fingerprintsBefore = {
    appliedDraft: pricingFingerprint(appliedReread.body),
    untouchedDraft: pricingFingerprint(untouchedBefore.body),
    finalizedCandidate: pricingFingerprint(candidateAfterFinalize.body),
  };
  report.estimates.fingerprintsBeforePolicyChange = fingerprintsBefore;

  // Policy B (target-margin mode) created+activated in one call.
  const createdB = await api(ownerContext, "POST", "/api/proxy/settings/pricing-policy", {
    mode: "targetMargin", targetMarginPct: targetMarginB, overheadPct: overheadB,
    activate: true,
  });
  const policyB = policyFrom(createdB.body);
  if (createdB.status !== 201 || assessPolicy(policyB, { orgId: expectedOrgId }).length > 0 ||
      policyB.mode !== "targetMargin" || policyB.targetMarginPct !== targetMarginB) {
    throw new Error(`policy B creation failed: HTTP ${createdB.status}`);
  }
  report.policies.activatedB = summarizePolicy(policyB);
  const afterB = await getSuggestion();
  const versionsAfterB = await getVersions();
  const versionsBProblems = assessVersions(versionsAfterB.body?.versions, {
    orgId: expectedOrgId, requireActive: true,
  });
  if (!(afterB.body?.suggestion?.policyId === policyB.id &&
      versionsAfterB.status === 200 && versionsBProblems.length === 0 &&
      versionsAfterB.body.versions.find((policy) => policy.status === "active")?.id === policyB.id &&
      versionsAfterB.body.versions.find((policy) => policy.id === policyA.id)?.status === "superseded")) {
    throw new Error(
      `policy B activation/one-active failed: suggestion policyId match=${afterB.body?.suggestion?.policyId === policyB.id}, problems=${versionsBProblems.join("; ")}`,
    );
  }

  // The policy change mutates no existing estimate.
  const [appliedAfterB, untouchedAfterB, candidateAfterB] = await Promise.all([
    getEstimate(appliedDraftId), getEstimate(untouchedDraftId), getEstimate(finalizedCandidateId),
  ]);
  const fingerprintsAfter = {
    appliedDraft: pricingFingerprint(appliedAfterB.body),
    untouchedDraft: pricingFingerprint(untouchedAfterB.body),
    finalizedCandidate: pricingFingerprint(candidateAfterB.body),
  };
  report.estimates.fingerprintsAfterPolicyChange = fingerprintsAfter;
  check(
    "policyChangeLeavesDraftUnchanged",
    fingerprintsEqual(fingerprintsBefore.appliedDraft, fingerprintsAfter.appliedDraft) &&
      fingerprintsEqual(fingerprintsBefore.untouchedDraft, fingerprintsAfter.untouchedDraft),
    "policy B activation changed an existing draft estimate's pricing fields or totals",
  );
  if (finalizedSeeded) {
    legs.finalizedEstimateUnchanged =
      fingerprintsEqual(fingerprintsBefore.finalizedCandidate, fingerprintsAfter.finalizedCandidate);
    if (!legs.finalizedEstimateUnchanged) {
      throw new Error("policy B activation changed the finalized estimate's pricing fields or totals");
    }
  }
  check("finalizedEstimateUnchangedOrGapRecorded", true, "unreachable");

  // Future-dated activation must not displace the current suggestion.
  const createdFuture = await api(ownerContext, "POST", "/api/proxy/settings/pricing-policy", {
    mode: "markup", markupPct: markupFuture, overheadPct: overheadA,
    effectiveFrom: futureEffective, activate: true,
  });
  const policyFuture = policyFrom(createdFuture.body);
  if (createdFuture.status !== 201 || assessPolicy(policyFuture, { orgId: expectedOrgId }).length > 0) {
    throw new Error(`future-dated policy creation failed: HTTP ${createdFuture.status}`);
  }
  report.policies.futureDated = summarizePolicy(policyFuture);
  const afterFuture = await getSuggestion();
  const versionsAfterFuture = await getVersions();
  const futureProblems = assessVersions(versionsAfterFuture.body?.versions, {
    orgId: expectedOrgId, requireActive: true,
  });
  check(
    "effectiveDateResolution",
    afterFuture.status === 200 &&
      afterFuture.body?.source === "policy" &&
      afterFuture.body?.suggestion?.policyId === policyB.id &&
      versionsAfterFuture.status === 200 && futureProblems.length === 0,
    `future-dated activation displaced the current suggestion: suggestion policyId=${afterFuture.body?.suggestion?.policyId ?? "missing"}, problems=${futureProblems.join("; ")}`,
  );
  report.policies.futureDatedStatusAfterActivation =
    versionsAfterFuture.body.versions.find((policy) => policy.id === policyFuture.id)?.status ?? null;
  const maxVersionBeforeRollback = Math.max(
    ...versionsAfterFuture.body.versions.map((policy) => policy.version),
  );

  // Rollback to A restores A's values as a NEW version (append-only).
  const rollback = await api(
    ownerContext, "POST", `/api/proxy/settings/pricing-policy/${policyA.id}/rollback`, {},
  );
  const rollbackPolicy = policyFrom(rollback.body);
  const afterRollback = await getSuggestion();
  const versionsAfterRollback = await getVersions();
  const rollbackProblems = assessVersions(versionsAfterRollback.body?.versions, {
    orgId: expectedOrgId, requireActive: true,
  });
  check(
    "rollbackRestoresPriorValuesAsNewVersion",
    rollback.status === 201 &&
      assessPolicy(rollbackPolicy, { orgId: expectedOrgId }).length === 0 &&
      rollbackPolicy.id !== policyA.id &&
      rollbackPolicy.version > maxVersionBeforeRollback &&
      rollbackPolicy.rollbackOfId === policyA.id &&
      policyValuesEqual(rollbackPolicy, policyA) &&
      afterRollback.body?.suggestion?.policyId === rollbackPolicy.id &&
      versionsAfterRollback.status === 200 && rollbackProblems.length === 0 &&
      versionsAfterRollback.body.versions.find((policy) => policy.status === "active")?.id === rollbackPolicy.id &&
      versionsAfterRollback.body.versions.find((policy) => policy.id === policyFuture.id)?.status !== "active",
    `rollback failed: HTTP ${rollback.status}, new version=${rollbackPolicy?.version ?? "missing"}, rollbackOfId match=${rollbackPolicy?.rollbackOfId === policyA.id}, values match=${policyValuesEqual(rollbackPolicy, policyA)}, problems=${rollbackProblems.join("; ")}`,
  );
  report.policies.rollbackToA = summarizePolicy(rollbackPolicy);

  const ourPolicyIds = [policyA.id, policyB.id, policyFuture.id, rollbackPolicy.id];

  // Technician denial on every policy surface (read and write).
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
  for (const [method, route, data] of [
    ["GET", "/api/proxy/settings/pricing-policy", undefined],
    ["GET", "/api/proxy/settings/pricing-policy/versions", undefined],
    ["GET", "/api/proxy/settings/pricing-policy/audit", undefined],
    ["POST", "/api/proxy/settings/pricing-policy", { mode: "markup", markupPct: markupA, overheadPct: overheadA }],
    ["POST", `/api/proxy/settings/pricing-policy/${policyA.id}/activate`, {}],
    ["POST", `/api/proxy/settings/pricing-policy/${policyA.id}/rollback`, {}],
  ]) {
    const probe = await api(technicianContext, method, route, data);
    technicianProbes.push({ actor: "technician", route: `${method} ${route}`, status: probe.status });
  }
  report.denialProbes.push(...technicianProbes);
  check(
    "technicianDenied403",
    technicianProbes.every((probe) => probe.status === 403),
    `technician pricing-policy probes returned ${technicianProbes.map((p) => p.status).join(",")}, expected 403 for all`,
  );

  // Foreign tenant: positive-control identity, our policies invisible,
  // mutations on our ids refused (org from session only).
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
  const foreignSuggestion = await api(foreignContext, "GET", "/api/proxy/settings/pricing-policy");
  const foreignVersions = await api(foreignContext, "GET", "/api/proxy/settings/pricing-policy/versions");
  const foreignAudit = await api(foreignContext, "GET", "/api/proxy/settings/pricing-policy/audit");
  const foreignActivate = await api(
    foreignContext, "POST", `/api/proxy/settings/pricing-policy/${policyA.id}/activate`, {},
  );
  const foreignRollback = await api(
    foreignContext, "POST", `/api/proxy/settings/pricing-policy/${policyA.id}/rollback`, {},
  );
  const foreignApply = await api(
    foreignContext, "POST", `/api/proxy/estimates/${appliedDraftId}/pricing-policy/apply`,
    { policyId: policyA.id },
  );
  report.denialProbes.push(
    { actor: "foreign-owner", route: "activate (run policy id)", status: foreignActivate.status },
    { actor: "foreign-owner", route: "rollback (run policy id)", status: foreignRollback.status },
    { actor: "foreign-owner", route: "apply (run estimate id)", status: foreignApply.status },
  );
  check(
    "foreignTenantDenied",
    foreignSuggestion.status === 200 &&
      (foreignSuggestion.body?.policy == null ||
        (foreignSuggestion.body.policy.orgId === foreignOwnerOrgId &&
          !ourPolicyIds.includes(foreignSuggestion.body.policy.id))) &&
      foreignVersions.status === 200 &&
      (foreignVersions.body?.versions ?? []).every(
        (policy) => policy.orgId === foreignOwnerOrgId && !ourPolicyIds.includes(policy.id),
      ) &&
      foreignAudit.status === 200 &&
      (foreignAudit.body?.audit ?? []).every(
        (row) => !ourPolicyIds.includes(row.toPolicyId) && !ourPolicyIds.includes(row.fromPolicyId),
      ) &&
      denied(foreignActivate.status) && denied(foreignRollback.status) && denied(foreignApply.status),
    `foreign tenant denial failed: activate HTTP ${foreignActivate.status}, rollback HTTP ${foreignRollback.status}, apply HTTP ${foreignApply.status}`,
  );

  // Unauthenticated probes through the shipped proxy.
  const anonContext = await browser.newContext();
  contexts.push(anonContext);
  const anonProbes = [];
  for (const [method, route, data] of [
    ["GET", "/api/proxy/settings/pricing-policy", undefined],
    ["GET", "/api/proxy/settings/pricing-policy/versions", undefined],
    ["POST", "/api/proxy/settings/pricing-policy", { mode: "markup", markupPct: markupA }],
  ]) {
    const probe = await api(anonContext, method, route, data);
    anonProbes.push({ actor: "unauthenticated", route: `${method} ${route}`, status: probe.status });
  }
  report.denialProbes.push(...anonProbes);
  check(
    "unauthenticatedDenied401",
    anonProbes.every((probe) => probe.status === 401),
    `unauthenticated pricing-policy probes returned ${anonProbes.map((p) => p.status).join(",")}, expected 401 for all`,
  );

  // Restore the pre-run governing policy (rollback as a new version);
  // a legacy/none pre-run suggestion cannot be restored — recorded gap.
  if (priorPolicy) {
    const restore = await api(
      ownerContext, "POST", `/api/proxy/settings/pricing-policy/${priorPolicy.id}/rollback`, {},
    );
    const restorePolicy = policyFrom(restore.body);
    const afterRestore = await getSuggestion();
    priorRestored = restore.status === 201 &&
      policyValuesEqual(restorePolicy, priorPolicy) &&
      afterRestore.body?.suggestion?.policyId === restorePolicy?.id;
    report.restore = { status: restore.status, policy: summarizePolicy(restorePolicy) };
    if (!priorRestored) {
      throw new Error(`restoring the pre-run policy failed: rollback HTTP ${restore.status}`);
    }
    legs.priorSuggestionRestored = true;
    ourPolicyIds.push(restorePolicy.id);
  } else {
    gaps.push(gapRecord("prior-suggestion-not-restorable"));
    report.restore = { status: null, policy: null, note: "no pre-run policy; rollback-to-A version remains governing" };
  }
  check("priorSuggestionRestoredOrGapRecorded", true, "unreachable");

  // Audit rows for this run's lifecycle, read after restore so the
  // restore rollback is included.
  const audit = await api(ownerContext, "GET", "/api/proxy/settings/pricing-policy/audit");
  const auditProblems = assessAudit(audit.body?.audit);
  report.auditActions = auditActionsFor(audit.body?.audit, ourPolicyIds);
  check(
    "auditRowsPresent",
    audit.status === 200 && auditProblems.length === 0 &&
      ["activate", "create", "rollback", "supersede"].every(
        (action) => report.auditActions.includes(action),
      ),
    `audit assertion failed: HTTP ${audit.status}, actions=${report.auditActions.join(",")}, problems=${auditProblems.join("; ")}`,
  );

  const gapProblems = assessGapRecords(gaps, legs);
  check(
    "observabilityGapsRecorded",
    gapProblems.length === 0,
    `gap record problems: ${gapProblems.join("; ")}`,
  );

  const missing = Object.entries(checks).filter(([, passed]) => passed !== true).map(([name]) => name);
  if (missing.length > 0) {
    throw new Error(`S081 checks did not all pass: ${missing.join(", ")}`);
  }
  report.result = "PASS";
} catch (error) {
  failure = new Error(safeEvidenceError(error));
  report.error = safeEvidenceError(error);
} finally {
  // Best-effort restore on failure: never leave this run's policy
  // governing the shared synthetic TEST Org when a prior policy existed.
  if (failure && priorPolicy && !priorRestored && ownerContext) {
    try {
      const restore = await api(
        ownerContext, "POST", `/api/proxy/settings/pricing-policy/${priorPolicy.id}/rollback`, {},
      );
      report.restore = { status: restore.status, policy: summarizePolicy(policyFrom(restore.body)), afterFailure: true };
    } catch {
      report.restore = { status: null, policy: null, afterFailure: true };
    }
  }
  for (const context of contexts) await context.close().catch(() => {});
  await browser.close().catch(() => {});
  await fs.writeFile(path.join(outDir, "s081-pricing-policy-report.json"), `${JSON.stringify(report, null, 2)}\n`);
}

if (failure) {
  console.error(`::error::[s081-pricing-policy-evidence] ${failure.message}`);
  process.exit(1);
}
console.log("S081 pricing-policy evidence PASS — create/activate, one-active, explicit apply snapshot, policy-change immutability, effective-date resolution, rollback, audit, and denial probes verified; unseedable legs recorded as exact gaps");
