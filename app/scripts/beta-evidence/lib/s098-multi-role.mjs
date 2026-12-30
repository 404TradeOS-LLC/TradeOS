// S098 — pure contract for the multi-role multi-viewport contractor
// evidence scenario (s098-multi-role-evidence.mjs).
//
// One correlated release-candidate run certifies the owner/admin,
// office/dispatcher, technician, and customer handoffs at their
// supported viewports, retaining business assertions, responsive
// checks, tenant denials, console/network failures, and artifact
// credential scanning (docs/SPRINT_BACKLOG.md S098 acceptance).
//
// Honesty boundary (S077/S081/S102 precedent): the dispatcher fixture
// is not provisioned in the synthetic TEST Org today — existing
// fixtures are the smoke owner, the S052 admin, the S056 technician,
// and the foreign owner. Until Billy provisions a dispatcher fixture
// (BETA_RC_S098_DISPATCHER_EMAIL/_PASSWORD), the dispatcher cells are
// recorded verbatim as the exact gap below, never asserted around and
// never substituted with another role. When the fixture exists, the
// scenario exercises the cells and records no gap; assessReport
// refuses a gap for an exercised leg and refuses any other gap.

export const DISPATCHER_GAP = Object.freeze({
  code: "dispatcher-fixture-not-provisioned",
  status: "not-exercised",
  detail:
    "No dispatcher (office) fixture is provisioned in the synthetic TEST Org, so the dispatcher handoff cells were not exercised in this run; owner/admin/technician/customer cells at the same SHA carry the correlated evidence, and the dispatcher leg retires itself when BETA_RC_S098_DISPATCHER_EMAIL/_PASSWORD are provisioned.",
});

// Supported viewport per handoff role. Desktop/tablet for office
// roles, tablet/mobile for field, mobile/desktop for the customer
// portal. Widths mirror VIEWPORTS in evidence-artifacts.mjs.
export const ROLE_MATRIX = Object.freeze([
  Object.freeze({ role: "owner", viewports: Object.freeze(["1440", "768"]), surface: "dashboard" }),
  Object.freeze({ role: "admin", viewports: Object.freeze(["1440", "1024"]), surface: "dashboard" }),
  Object.freeze({ role: "dispatcher", viewports: Object.freeze(["1440", "768"]), surface: "dashboard" }),
  Object.freeze({ role: "technician", viewports: Object.freeze(["768", "390"]), surface: "dashboard" }),
  Object.freeze({ role: "customer", viewports: Object.freeze(["1440", "390"]), surface: "customer-portal" }),
]);

export const ROLES = Object.freeze(ROLE_MATRIX.map((entry) => entry.role));

/** Every (role, viewport) cell the correlated run must account for. */
export function expectedCells() {
  return ROLE_MATRIX.flatMap((entry) =>
    entry.viewports.map((viewport) => ({
      role: entry.role,
      viewport,
      surface: entry.surface,
      key: `${entry.role}@${viewport}`,
    })),
  );
}

export const CHECKS = Object.freeze([
  "stagingTargetVerified",
  "ownerIdentityVerified",
  "adminIdentityVerified",
  "technicianIdentityVerified",
  "foreignOwnerIdentityVerified",
  "syntheticHandoffSeeded",
  "ownerCellsPassed",
  "adminCellsPassed",
  "dispatcherCellsPassedOrGapRecorded",
  "technicianCellsPassed",
  "customerCellsPassed",
  "responsiveChecksPassed",
  "consoleNetworkClean",
  "tenantDenialProven",
  "unauthenticatedDenied401",
  "credentialScanClean",
  "observabilityGapsRecorded",
]);

const CREDENTIAL_SHAPES = [
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/,
  /\bsk-[A-Za-z0-9_-]{16,}\b/,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}\b/,
  /\b(password|passwd|secret|token|api[_-]?key)\b\s*[:=]\s*\S+/i,
  /[a-z][a-z0-9+.-]*:\/\/[^/@\s:]+:[^/@\s]+@/i,
];

/** True when serialized report text carries no credential shape. */
export function credentialScanClean(text) {
  return !CREDENTIAL_SHAPES.some((pattern) => pattern.test(String(text ?? "")));
}

/**
 * Problems with an S098 report: every matrix cell accounted for
 * exactly once, pass cells carry business + responsive assertions and
 * empty console/network failure lists, gap cells are exactly the
 * dispatcher cells with the exact gap record, checks all true, and
 * the serialized report is credential-clean.
 */
export function assessReport(report) {
  const problems = [];
  if (!report || typeof report !== "object" || Array.isArray(report)) {
    return ["report is not an object"];
  }
  if (report.scenario !== "s098") problems.push(`scenario "${report.scenario}" != s098`);
  if (!report.runId) problems.push("runId missing — run must be correlated");
  for (const check of CHECKS) {
    if (report.checks?.[check] !== true) problems.push(`check "${check}" did not pass`);
  }
  const cells = Array.isArray(report.cells) ? report.cells : [];
  const byKey = new Map();
  for (const cell of cells) {
    const key = `${cell?.role}@${cell?.viewport}`;
    if (byKey.has(key)) problems.push(`duplicate cell ${key}`);
    byKey.set(key, cell);
  }
  for (const expected of expectedCells()) {
    const cell = byKey.get(expected.key);
    if (!cell) {
      problems.push(`missing cell ${expected.key}`);
      continue;
    }
    if (cell.surface !== expected.surface) {
      problems.push(`cell ${expected.key} surface "${cell.surface}" != ${expected.surface}`);
    }
    if (cell.status === "pass") {
      if (cell.businessAssertion !== true) problems.push(`cell ${expected.key} has no business assertion`);
      if (cell.responsive !== true) problems.push(`cell ${expected.key} has no responsive check`);
      if (!Array.isArray(cell.consoleFailures) || cell.consoleFailures.length !== 0) {
        problems.push(`cell ${expected.key} console failures not empty`);
      }
      if (!Array.isArray(cell.networkFailures) || cell.networkFailures.length !== 0) {
        problems.push(`cell ${expected.key} network failures not empty`);
      }
      if (!cell.screenshot) problems.push(`cell ${expected.key} has no screenshot`);
    } else if (cell.status === "not-exercised") {
      if (expected.role !== "dispatcher") {
        problems.push(`cell ${expected.key} is not-exercised; only dispatcher cells may gap`);
      }
    } else {
      problems.push(`cell ${expected.key} status "${cell.status}" unknown`);
    }
  }
  for (const key of byKey.keys()) {
    if (!expectedCells().some((expected) => expected.key === key)) {
      problems.push(`unexpected cell ${key}`);
    }
  }
  const gaps = Array.isArray(report.gaps) ? report.gaps : [];
  const dispatcherGapCells = cells.filter(
    (cell) => cell?.role === "dispatcher" && cell?.status === "not-exercised",
  ).length;
  if (dispatcherGapCells > 0) {
    if (
      gaps.length !== 1 ||
      gaps[0]?.code !== DISPATCHER_GAP.code ||
      gaps[0]?.status !== DISPATCHER_GAP.status ||
      gaps[0]?.detail !== DISPATCHER_GAP.detail
    ) {
      problems.push("dispatcher gap was not recorded exact");
    }
  } else if (gaps.length !== 0) {
    problems.push("gap recorded for an exercised dispatcher leg");
  }
  if (!credentialScanClean(JSON.stringify(report))) {
    problems.push("report carries a credential-shaped value");
  }
  if (report.result !== "PASS") problems.push(`result "${report.result}" != PASS`);
  return problems;
}
