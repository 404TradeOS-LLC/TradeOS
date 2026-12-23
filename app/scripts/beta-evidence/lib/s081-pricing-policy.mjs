// S081 — pure contract for the persisted organization pricing-policy
// evidence scenario (s081-pricing-policy-evidence.mjs). Shapes mirror
// the S081 backend API contract exactly:
//   GET  /settings/pricing-policy
//        -> {source, policy, legacyDefaultMarkupPercent, suggestion}
//   GET  /settings/pricing-policy/versions -> {versions: PolicyDTO[]}
//   GET  /settings/pricing-policy/audit    -> {audit: AuditDTO[]}
//   POST /settings/pricing-policy          -> 201 PolicyDTO
//   POST /settings/pricing-policy/:id/activate
//   POST /settings/pricing-policy/:id/rollback -> 201 PolicyDTO (new version)
//   POST /estimates/:id/pricing-policy/apply {policyId} -> EstimateDTO
//
// Honesty boundary (S068/S069/S077 precedent): legs the real seeded
// state cannot support are recorded verbatim as gap records, never
// asserted around — the legacy->policy suggestion switch when a policy
// already governs the shared synthetic TEST Org (there is no
// deactivate/delete path to return to legacy), a finalized estimate
// the finalize checklist refuses to seed over HTTP, and restoring a
// pre-run legacy/none suggestion (no endpoint un-activates a policy).
// Same-SHA unit/integration tests prove those semantics.

export const POLICY_KEYS = Object.freeze([
  "activatedAt", "createdAt", "createdByUserId", "effectiveFrom", "id",
  "markupPct", "mode", "orgId", "overheadPct", "rollbackOfId", "status",
  "supersededAt", "supersedesId", "targetMarginPct", "updatedAt", "version",
]);
export const AUDIT_KEYS = Object.freeze([
  "action", "actorRole", "actorUserId", "createdAt", "fromPolicyId",
  "fromVersion", "id", "toPolicyId", "toVersion", "values",
]);
export const AUDIT_VALUE_KEYS = Object.freeze([
  "effectiveFrom", "markupPct", "mode", "overheadPct", "targetMarginPct",
]);
export const SUGGESTION_KEYS = Object.freeze([
  "markupPct", "mode", "overheadPct", "policyId", "policyVersion",
  "targetMarginPct",
]);
export const POLICY_STATUSES = Object.freeze(["draft", "active", "superseded"]);
export const POLICY_MODES = Object.freeze(["markup", "targetMargin"]);
export const SUGGESTION_SOURCES = Object.freeze(["policy", "legacy", "none"]);
export const AUDIT_ACTIONS = Object.freeze(["create", "activate", "supersede", "rollback"]);

const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const isNumOrNull = (value) => value === null || (typeof value === "number" && Number.isFinite(value));
const isDateOrNull = (value) =>
  value === null || (typeof value === "string" && Number.isFinite(Date.parse(value)));

function exactKeys(row, expected) {
  if (!row || typeof row !== "object" || Array.isArray(row)) return false;
  const keys = Object.keys(row).sort();
  return keys.length === expected.length && keys.every((key, index) => key === expected[index]);
}

/** Problems with one PolicyDTO (empty array = exact contract shape). */
export function assessPolicy(policy, { orgId = null } = {}) {
  const problems = [];
  if (!exactKeys(policy, POLICY_KEYS)) {
    return [`policy keys ${JSON.stringify(Object.keys(policy ?? {}).sort())} != exact contract`];
  }
  if (!UUID.test(policy.id ?? "")) problems.push("policy id is not a UUID");
  if (!UUID.test(policy.orgId ?? "")) problems.push("policy orgId is not a UUID");
  if (orgId && policy.orgId !== orgId) problems.push("policy orgId is not the pinned TEST Org");
  if (!Number.isInteger(policy.version) || policy.version < 1) {
    problems.push("policy version is not a positive integer");
  }
  if (!POLICY_STATUSES.includes(policy.status)) problems.push(`policy status "${policy.status}" unknown`);
  if (!POLICY_MODES.includes(policy.mode)) problems.push(`policy mode "${policy.mode}" unknown`);
  for (const field of ["markupPct", "targetMarginPct", "overheadPct"]) {
    if (!isNumOrNull(policy[field])) problems.push(`policy ${field} is not number|null`);
    else if (policy[field] !== null && policy[field] < 0) problems.push(`policy ${field} is negative`);
  }
  if (policy.mode === "markup" && typeof policy.markupPct !== "number") {
    problems.push("markup-mode policy carries no markupPct");
  }
  if (policy.mode === "targetMargin" &&
      (typeof policy.targetMarginPct !== "number" || policy.targetMarginPct >= 100)) {
    problems.push("targetMargin-mode policy carries no targetMarginPct below 100");
  }
  if (!isDateOrNull(policy.effectiveFrom)) problems.push("policy effectiveFrom is not date|null");
  for (const field of ["supersedesId", "rollbackOfId", "createdByUserId"]) {
    if (policy[field] !== null && !UUID.test(policy[field] ?? "")) {
      problems.push(`policy ${field} is not UUID|null`);
    }
  }
  for (const field of ["activatedAt", "supersededAt"]) {
    if (!isDateOrNull(policy[field])) problems.push(`policy ${field} is not date|null`);
  }
  for (const field of ["createdAt", "updatedAt"]) {
    if (!isDateOrNull(policy[field]) || policy[field] === null) {
      problems.push(`policy ${field} is not a date`);
    }
  }
  return problems;
}

/**
 * Problems with a versions list: every row exact, versions unique
 * (monotonic per org), and the one-active invariant — at most one
 * `active` version; exactly one when `requireActive` (after an
 * activation the org must have a governing version).
 */
export function assessVersions(versions, { orgId = null, requireActive = false } = {}) {
  const problems = [];
  if (!Array.isArray(versions)) return ["versions is not an array"];
  for (const policy of versions) problems.push(...assessPolicy(policy, { orgId }));
  const seen = versions.map((policy) => policy?.version);
  if (new Set(seen).size !== seen.length) problems.push("policy versions are not unique per org");
  const active = versions.filter((policy) => policy?.status === "active");
  if (active.length > 1) problems.push(`one-active invariant violated: ${active.length} active versions`);
  if (requireActive && active.length !== 1) {
    problems.push(`expected exactly one active version, found ${active.length}`);
  }
  return problems;
}

export function activePolicy(versions) {
  return (Array.isArray(versions) ? versions : []).find((policy) => policy?.status === "active") ?? null;
}

/** Problems with the GET /settings/pricing-policy payload. */
export function assessSuggestionResponse(body, { orgId = null } = {}) {
  const problems = [];
  if (!body || typeof body !== "object" || Array.isArray(body)) return ["suggestion payload is not an object"];
  if (!SUGGESTION_SOURCES.includes(body.source)) problems.push(`source "${body.source}" unknown`);
  if (!isNumOrNull(body.legacyDefaultMarkupPercent ?? null)) {
    problems.push("legacyDefaultMarkupPercent is not number|null");
  }
  if (body.policy !== null && body.policy !== undefined) {
    problems.push(...assessPolicy(body.policy, { orgId }));
  }
  if (body.source === "policy") {
    if (!body.policy) problems.push("source is policy but policy is null");
    if (!exactKeys(body.suggestion, SUGGESTION_KEYS)) {
      problems.push("policy suggestion keys != exact contract");
    } else {
      if (body.suggestion.policyId !== body.policy?.id) {
        problems.push("suggestion policyId does not name the resolved policy");
      }
      if (body.suggestion.policyVersion !== body.policy?.version) {
        problems.push("suggestion policyVersion does not name the resolved policy version");
      }
      if (body.suggestion.mode !== body.policy?.mode) {
        problems.push("suggestion mode differs from the resolved policy");
      }
      for (const field of ["markupPct", "targetMarginPct", "overheadPct"]) {
        if (!isNumOrNull(body.suggestion[field])) problems.push(`suggestion ${field} is not number|null`);
        else if (body.suggestion[field] !== (body.policy?.[field] ?? null)) {
          problems.push(`suggestion ${field} differs from the resolved policy`);
        }
      }
    }
  }
  if (body.source === "legacy" && typeof body.legacyDefaultMarkupPercent !== "number") {
    problems.push("source is legacy but legacyDefaultMarkupPercent is not a number");
  }
  if (body.source === "none" && body.suggestion !== null && body.suggestion !== undefined) {
    problems.push("source is none but a suggestion is present");
  }
  return problems;
}

/** Problems with an audit list (exact AuditDTO shape, known actions). */
export function assessAudit(audit) {
  const problems = [];
  if (!Array.isArray(audit)) return ["audit is not an array"];
  for (const row of audit) {
    if (!exactKeys(row, AUDIT_KEYS)) {
      problems.push(`audit keys ${JSON.stringify(Object.keys(row ?? {}).sort())} != exact contract`);
      continue;
    }
    if (!AUDIT_ACTIONS.includes(row.action)) problems.push(`audit action "${row.action}" unknown`);
    if (!UUID.test(row.id ?? "")) problems.push("audit id is not a UUID");
    if (row.actorUserId !== null && !UUID.test(row.actorUserId ?? "")) {
      problems.push("audit actorUserId is not UUID|null");
    }
    if (typeof row.actorRole !== "string" || row.actorRole.length === 0) {
      problems.push("audit actorRole is missing");
    }
    for (const field of ["fromPolicyId", "toPolicyId"]) {
      if (row[field] !== null && !UUID.test(row[field] ?? "")) {
        problems.push(`audit ${field} is not UUID|null`);
      }
    }
    for (const field of ["fromVersion", "toVersion"]) {
      if (row[field] !== null && !Number.isInteger(row[field])) {
        problems.push(`audit ${field} is not integer|null`);
      }
    }
    if (!exactKeys(row.values, AUDIT_VALUE_KEYS)) {
      problems.push("audit values keys != exact contract");
    } else {
      if (!POLICY_MODES.includes(row.values.mode)) problems.push("audit values mode unknown");
      for (const field of ["markupPct", "targetMarginPct", "overheadPct"]) {
        if (!isNumOrNull(row.values[field])) problems.push(`audit values ${field} is not number|null`);
      }
      if (!isDateOrNull(row.values.effectiveFrom)) {
        problems.push("audit values effectiveFrom is not date|null");
      }
    }
    if (!isDateOrNull(row.createdAt) || row.createdAt === null) {
      problems.push("audit createdAt is not a date");
    }
  }
  return problems;
}

/**
 * Audit rows proving this run's lifecycle: at least one row per action
 * whose toPolicyId names a policy this run created/activated/rolled
 * back (supersede rows name the superseded or superseding policy in
 * from/to, so either side counts for that action).
 */
export function auditActionsFor(audit, policyIds) {
  const ids = new Set(policyIds ?? []);
  const found = new Set();
  for (const row of Array.isArray(audit) ? audit : []) {
    if (ids.has(row?.toPolicyId) || (row?.action === "supersede" && ids.has(row?.fromPolicyId))) {
      found.add(row.action);
    }
  }
  return [...found].sort();
}

/**
 * Pricing fingerprint of an estimate: every field a policy change must
 * never rewrite — live pricing inputs, totals, status, and the applied
 * policy snapshot. Compared verbatim before/after a policy change.
 */
export const ESTIMATE_PRICING_FIELDS = Object.freeze([
  "status", "overheadPct", "profitPct", "targetMarginPct", "taxPct",
  "subtotalCost", "preTaxTotalPrice", "taxAmount", "totalPrice",
  "appliedPricingPolicyId", "appliedPricingPolicyVersion",
  "appliedPricingMode", "appliedMarkupPct", "appliedTargetMarginPct",
  "appliedOverheadPct", "appliedPricingPolicyAt",
]);

export function pricingFingerprint(estimate) {
  const fingerprint = {};
  for (const field of ESTIMATE_PRICING_FIELDS) {
    fingerprint[field] = estimate?.[field] ?? null;
  }
  return fingerprint;
}

export function fingerprintsEqual(left, right) {
  return ESTIMATE_PRICING_FIELDS.every((field) => Object.is(left?.[field] ?? null, right?.[field] ?? null));
}

/** True when an estimate carries the exact applied snapshot of `policy`. */
export function snapshotMatchesPolicy(estimate, policy) {
  if (!estimate || !policy) return false;
  return estimate.appliedPricingPolicyId === policy.id &&
    estimate.appliedPricingPolicyVersion === policy.version &&
    estimate.appliedPricingMode === policy.mode &&
    (estimate.appliedMarkupPct ?? null) === (policy.markupPct ?? null) &&
    (estimate.appliedTargetMarginPct ?? null) === (policy.targetMarginPct ?? null) &&
    (estimate.appliedOverheadPct ?? null) === (policy.overheadPct ?? null) &&
    typeof estimate.appliedPricingPolicyAt === "string" &&
    Number.isFinite(Date.parse(estimate.appliedPricingPolicyAt));
}

/** Value equality between two policies (rollback restores prior values). */
export function policyValuesEqual(left, right) {
  if (!left || !right) return false;
  return left.mode === right.mode &&
    (left.markupPct ?? null) === (right.markupPct ?? null) &&
    (left.targetMarginPct ?? null) === (right.targetMarginPct ?? null) &&
    (left.overheadPct ?? null) === (right.overheadPct ?? null);
}

export const GAP_DETAILS = Object.freeze({
  "legacy-suggestion-switch-not-observable":
    "A pricing policy already governed the synthetic TEST Org before this run, and no deactivate/delete endpoint returns the org to the legacy default, so the legacy->policy suggestion-source switch was not observable over HTTP in this run; the switch from the pre-existing policy to this run's policy was asserted instead. Legacy fallback and the legacy->policy switch are proven at the same SHA by the pricing-policy service/route tests.",
  "finalized-estimate-not-seeded":
    "The run-created estimate could not be finalized over HTTP (readiness checklist/finalize refused the synthetic draft), so policy-change immutability was asserted on draft estimates only; finalized-estimate immutability under a policy change is proven at the same SHA by the pricing-policy service tests.",
  "prior-suggestion-not-restorable":
    "No pricing policy governed the synthetic TEST Org before this run (legacy/none suggestion) and no deactivate/delete endpoint un-activates a policy, so the pre-run suggestion could not be restored; the run's rollback version remains the governing suggestion with its values recorded in this report. Rollback-as-new-version restoration of a prior policy is proven at the same SHA by the pricing-policy service tests and is exercised over HTTP whenever a prior policy exists.",
});

export function gapRecord(code) {
  const detail = GAP_DETAILS[code];
  if (!detail) throw new Error(`unknown S081 gap code: ${code}`);
  return { code, status: "not-exercised", detail };
}

// Legs whose gap must be present exactly when the leg was not exercised.
export const LEG_GAP_CODES = Object.freeze({
  legacySuggestionSwitch: "legacy-suggestion-switch-not-observable",
  finalizedEstimateUnchanged: "finalized-estimate-not-seeded",
  priorSuggestionRestored: "prior-suggestion-not-restorable",
});

export function assessGapRecords(gaps, legs) {
  const problems = [];
  const codes = (Array.isArray(gaps) ? gaps : []).map((gap) => gap?.code);
  for (const gap of gaps ?? []) {
    if (!GAP_DETAILS[gap?.code] || gap.status !== "not-exercised" || gap.detail !== GAP_DETAILS[gap.code]) {
      problems.push(`gap record "${gap?.code}" is not the exact recorded gap`);
    }
  }
  if (new Set(codes).size !== codes.length) problems.push("duplicate gap records");
  for (const [leg, code] of Object.entries(LEG_GAP_CODES)) {
    if (legs?.[leg] === true && codes.includes(code)) {
      problems.push(`gap "${code}" recorded although leg ${leg} was exercised`);
    }
    if (legs?.[leg] !== true && !codes.includes(code)) {
      problems.push(`leg ${leg} was not exercised and gap "${code}" was not recorded`);
    }
  }
  return problems;
}

/**
 * Problems with a fresh (never explicitly priced) estimate: the Dec 11
 * rule is a 0% start with no applied policy, so nonzero profitPct /
 * overhead, a target margin, a non-draft status, or any applied-policy
 * snapshot field all fail — a fingerprint comparison later only proves
 * the starting price did not change, not that it started at zero.
 */
export function assessFreshEstimate(estimate) {
  const problems = [];
  if (!estimate || typeof estimate !== "object") return ["fresh estimate is not an object"];
  if (estimate.status !== "draft") problems.push(`fresh estimate status "${estimate.status}" is not draft`);
  if (estimate.profitPct !== 0) problems.push(`fresh estimate profitPct ${estimate.profitPct} is not the 0% start`);
  if ((estimate.targetMarginPct ?? null) !== null) {
    problems.push(`fresh estimate targetMarginPct ${estimate.targetMarginPct} is set before any explicit pricing`);
  }
  if (estimate.overheadPct !== 0) problems.push(`fresh estimate overheadPct ${estimate.overheadPct} is not the 0% start`);
  for (const field of [
    "appliedPricingPolicyId", "appliedPricingPolicyVersion", "appliedPricingMode",
    "appliedMarkupPct", "appliedTargetMarginPct", "appliedOverheadPct", "appliedPricingPolicyAt",
  ]) {
    if ((estimate[field] ?? null) !== null) {
      problems.push(`fresh estimate ${field} is set before any explicit apply`);
    }
  }
  return problems;
}

/**
 * Finalization outcome for the finalized-candidate leg. Only a
 * recognized readiness refusal (checklist saved, finalize 409, reread
 * still draft) may record the not-seeded gap; a failed checklist save
 * or reread, an unexpected status (e.g. 500), or a success response
 * whose reread is not ready is a scenario failure, never a gap that
 * skips the immutability comparison and still passes.
 */
export function assessFinalizationOutcome({ checklistStatus, finalizeStatus, rereadStatus, estimateStatus }) {
  if (checklistStatus !== 200) {
    return { seeded: false, gap: false, problem: `readiness checklist save returned HTTP ${checklistStatus}, expected 200` };
  }
  if (rereadStatus !== 200) {
    return { seeded: false, gap: false, problem: `finalized-candidate reread returned HTTP ${rereadStatus}, expected 200` };
  }
  if (finalizeStatus === 200 && estimateStatus === "ready") {
    return { seeded: true, gap: false, problem: null };
  }
  if (finalizeStatus === 409 && estimateStatus === "draft") {
    return { seeded: false, gap: true, problem: null };
  }
  return {
    seeded: false,
    gap: false,
    problem: `finalize returned HTTP ${finalizeStatus} with estimate status "${estimateStatus}", expected 200/ready or a 409 readiness refusal leaving draft`,
  };
}
