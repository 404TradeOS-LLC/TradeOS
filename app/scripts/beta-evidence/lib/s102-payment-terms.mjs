// S102 — pure contract for the deposit + payment-schedule evidence
// scenario (s102-payment-terms-evidence.mjs). Shapes mirror the S102
// backend DTOs exactly (app/modules/payment-terms/types.ts):
//   GET/PUT /proposals/:id/payment-terms      -> PaymentTermsDTO | null
//   GET     /projects/:id/billing-plan(s)     -> BillingPlanDTO | null / []
//   GET     /billing-milestones/due           -> DueBillingMilestoneDTO[]
//   POST    /billing-milestones/:id/bill      -> {milestone, invoiceId, replayed}
//   POST    /billing-milestones/:id/mark-due  -> BillingMilestoneDTO
//   Portal proposal paymentScheduleDisplay    -> rounded whole dollars
//   Portal project billingPlans               -> BillingPlanDTO[]
//
// Honesty boundary (S081 precedent): legs main cannot support over HTTP
// are recorded verbatim as gap records, never asserted around —
// splitting one payment across milestones (no split endpoint on main),
// a fixed-date cron sweep (fixed-date due is read-time derivation by
// design, D4; no cron stamps it), the contract-PDF schedule section
// (contract snapshotJson carries the schedule exact, but the PDF
// renderer on main does not draw it), and a direct database RLS probe
// (the evidence runner holds no DB credential; forced-RLS behavior is
// proven at the same SHA by app/tests/rls.integration.ts). The
// contract-PDF leg is probed live: if the rendered PDF ever carries
// the schedule labels, the leg is exercised and no gap is recorded.

export const TERMS_KEYS = Object.freeze([
  "depositWarning", "legacy", "paymentTermsNote", "proposalId", "rows", "totalCents",
]);
export const ROW_KEYS = Object.freeze([
  "amountCents", "basis", "dueDate", "dueTrigger", "fixedCents", "kind",
  "label", "notes", "percentBp", "sortOrder",
]);
export const PLAN_KEYS = Object.freeze([
  "acceptedAt", "billedCents", "depositDue", "displayTotalDollars", "id",
  "jobId", "milestones", "paidCents", "paymentTermsNote", "projectId",
  "proposalId", "totalCents",
]);
export const MILESTONE_KEYS = Object.freeze([
  "amountCents", "balanceCents", "changeOrderId", "displayAmountDollars",
  "dueAt", "dueDate", "dueTrigger", "id", "invoiceId", "kind", "label",
  "notes", "paidCents", "planId", "sortOrder", "status", "unappliedCents",
  "waiveReason",
]);
export const ROW_KINDS = Object.freeze(["deposit", "milestone", "final"]);
export const ROW_BASES = Object.freeze(["percent", "fixed", "remainder"]);
export const DUE_TRIGGERS = Object.freeze([
  "on_acceptance", "on_job_start", "on_completion", "fixed_date", "manual",
]);
export const MILESTONE_STATUSES = Object.freeze([
  "scheduled", "due", "invoiced", "partially_paid", "paid", "waived", "void",
]);

const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const isInt = (value) => Number.isInteger(value);
const isDateOrNull = (value) =>
  value === null || (typeof value === "string" && Number.isFinite(Date.parse(value)));

function exactKeys(row, expected) {
  if (!row || typeof row !== "object" || Array.isArray(row)) return false;
  const keys = Object.keys(row).sort();
  return keys.length === expected.length && keys.every((key, index) => key === expected[index]);
}

/** Portal/customer display: rounded whole dollars, half-up (2026-12-21). */
export function displayDollars(cents) {
  const sign = cents < 0 ? -1 : 1;
  return sign * Math.floor((Math.abs(cents) + 50) / 100);
}

/** round(totalCents * bp / 10000), half-up — mirrors payment-terms/math.ts. */
export function percentRowCents(totalCents, percentBp) {
  return Math.floor((totalCents * percentBp + 5000) / 10000);
}

/**
 * Expected derived amounts for the scenario schedule against a total:
 * deposit percent row, one fixed row, trailing remainder absorbs the
 * rest. Returns null when the remainder would not be positive (the
 * server must refuse such a schedule, never plug it).
 */
export function expectedScheduleCents(totalCents, { depositBp, fixedCents }) {
  const depositCents = percentRowCents(totalCents, depositBp);
  const remainderCents = totalCents - depositCents - fixedCents;
  if (remainderCents <= 0) return null;
  return { depositCents, fixedCents, remainderCents, totalCents };
}

function assessRow(row, index, count) {
  const problems = [];
  if (!exactKeys(row, ROW_KEYS)) {
    return [`row ${index} keys ${JSON.stringify(Object.keys(row ?? {}).sort())} != exact contract`];
  }
  if (row.sortOrder !== index) problems.push(`row ${index} sortOrder ${row.sortOrder} != ${index}`);
  if (!ROW_KINDS.includes(row.kind)) problems.push(`row ${index} kind "${row.kind}" unknown`);
  if (row.kind === "deposit" && index !== 0) problems.push("deposit is not the first row");
  if (row.kind === "final" && index !== count - 1) problems.push("final row is not last");
  if (typeof row.label !== "string" || row.label.length === 0) problems.push(`row ${index} label missing`);
  if (!ROW_BASES.includes(row.basis)) problems.push(`row ${index} basis "${row.basis}" unknown`);
  if (row.basis === "percent" && !(isInt(row.percentBp) && row.percentBp >= 1 && row.percentBp <= 10000)) {
    problems.push(`row ${index} percentBp ${row.percentBp} outside 1..10000`);
  }
  if (row.basis === "fixed" && !(isInt(row.fixedCents) && row.fixedCents > 0)) {
    problems.push(`row ${index} fixedCents ${row.fixedCents} is not a positive integer`);
  }
  if (row.basis === "remainder" && index !== count - 1) problems.push("remainder row is not last");
  if (!isInt(row.amountCents) || row.amountCents <= 0) {
    problems.push(`row ${index} amountCents ${row.amountCents} is not a positive integer`);
  }
  if (!DUE_TRIGGERS.includes(row.dueTrigger)) problems.push(`row ${index} dueTrigger "${row.dueTrigger}" unknown`);
  if (row.dueTrigger === "fixed_date" && !/^\d{4}-\d{2}-\d{2}$/.test(row.dueDate ?? "")) {
    problems.push(`row ${index} fixed_date row carries no dueDate`);
  }
  if (row.dueTrigger !== "fixed_date" && row.dueDate !== null) {
    problems.push(`row ${index} carries a dueDate without a fixed_date trigger`);
  }
  return problems;
}

/**
 * Problems with a PaymentTermsDTO: exact shape, cent-exact sum to the
 * proposal total, percent/fixed derivation reproduced independently.
 */
export function assessTerms(terms, { proposalId = null, totalCents = null } = {}) {
  if (!exactKeys(terms, TERMS_KEYS)) {
    return [`terms keys ${JSON.stringify(Object.keys(terms ?? {}).sort())} != exact contract`];
  }
  const problems = [];
  if (!UUID.test(terms.proposalId ?? "")) problems.push("terms proposalId is not a UUID");
  if (proposalId && terms.proposalId !== proposalId) problems.push("terms proposalId is not the run proposal");
  if (!isInt(terms.totalCents) || terms.totalCents <= 0) problems.push("terms totalCents is not positive");
  if (totalCents !== null && terms.totalCents !== totalCents) {
    problems.push(`terms totalCents ${terms.totalCents} != proposal total ${totalCents}`);
  }
  if (terms.legacy !== false) problems.push("authored terms are presented as legacy");
  if (typeof terms.depositWarning !== "boolean") problems.push("depositWarning is not boolean");
  if (!Array.isArray(terms.rows) || terms.rows.length === 0 || terms.rows.length > 12) {
    problems.push("terms rows is not a 1..12 array");
    return problems;
  }
  terms.rows.forEach((row, index) => problems.push(...assessRow(row, index, terms.rows.length)));
  const sum = terms.rows.reduce((acc, row) => acc + (isInt(row.amountCents) ? row.amountCents : 0), 0);
  if (sum !== terms.totalCents) {
    problems.push(`schedule rows sum ${sum} != totalCents ${terms.totalCents} (cent-exact invariant)`);
  }
  for (const row of terms.rows) {
    if (row.basis === "percent" && isInt(row.percentBp) &&
        row.amountCents !== percentRowCents(terms.totalCents, row.percentBp)) {
      problems.push(`percent row "${row.label}" amountCents ${row.amountCents} != derived ${percentRowCents(terms.totalCents, row.percentBp)}`);
    }
    if (row.basis === "fixed" && row.amountCents !== row.fixedCents) {
      problems.push(`fixed row "${row.label}" amountCents != fixedCents`);
    }
  }
  return problems;
}

/** Schedule fingerprint: label/kind/amount/trigger per row, in order. */
export function scheduleFingerprint(rows) {
  return (Array.isArray(rows) ? rows : []).map((row) => ({
    label: row?.label ?? null,
    kind: row?.kind ?? null,
    amountCents: row?.amountCents ?? null,
    dueTrigger: row?.dueTrigger ?? null,
    dueDate: row?.dueDate ?? null,
  }));
}

export function fingerprintsEqual(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function assessMilestone(milestone, index, planId) {
  const problems = [];
  if (!exactKeys(milestone, MILESTONE_KEYS)) {
    return [`milestone ${index} keys ${JSON.stringify(Object.keys(milestone ?? {}).sort())} != exact contract`];
  }
  if (!UUID.test(milestone.id ?? "")) problems.push(`milestone ${index} id is not a UUID`);
  if (planId && milestone.planId !== planId) problems.push(`milestone ${index} planId is not the plan`);
  if (milestone.sortOrder !== index) problems.push(`milestone ${index} sortOrder != ${index}`);
  if (!ROW_KINDS.includes(milestone.kind)) problems.push(`milestone ${index} kind unknown`);
  if (!MILESTONE_STATUSES.includes(milestone.status)) {
    problems.push(`milestone ${index} status "${milestone.status}" unknown`);
  }
  if (!DUE_TRIGGERS.includes(milestone.dueTrigger)) problems.push(`milestone ${index} dueTrigger unknown`);
  for (const field of ["amountCents", "paidCents", "balanceCents", "unappliedCents"]) {
    if (!isInt(milestone[field]) || milestone[field] < 0) {
      problems.push(`milestone ${index} ${field} is not a non-negative integer`);
    }
  }
  if (isInt(milestone.amountCents) && milestone.amountCents <= 0) {
    problems.push(`milestone ${index} amountCents is not positive`);
  }
  if (milestone.displayAmountDollars !== displayDollars(milestone.amountCents)) {
    problems.push(`milestone ${index} displayAmountDollars is not the rounded whole-dollar display`);
  }
  if (isInt(milestone.amountCents) && isInt(milestone.paidCents) && isInt(milestone.balanceCents) &&
      milestone.balanceCents !== Math.max(milestone.amountCents - milestone.paidCents, 0)) {
    problems.push(`milestone ${index} balanceCents != max(amount - paid, 0)`);
  }
  if (!isDateOrNull(milestone.dueAt)) problems.push(`milestone ${index} dueAt is not date|null`);
  if (milestone.invoiceId !== null && !UUID.test(milestone.invoiceId ?? "")) {
    problems.push(`milestone ${index} invoiceId is not UUID|null`);
  }
  return problems;
}

/**
 * Problems with a BillingPlanDTO: exact shape, milestones sum to the
 * plan total cent-exact, display total rounded, depositDue consistent
 * with the deposit milestone state.
 */
export function assessPlan(plan, { projectId = null, proposalId = null, totalCents = null } = {}) {
  if (!exactKeys(plan, PLAN_KEYS)) {
    return [`plan keys ${JSON.stringify(Object.keys(plan ?? {}).sort())} != exact contract`];
  }
  const problems = [];
  if (!UUID.test(plan.id ?? "")) problems.push("plan id is not a UUID");
  if (projectId && plan.projectId !== projectId) problems.push("plan projectId is not the run project");
  if (proposalId && plan.proposalId !== proposalId) problems.push("plan proposalId is not the run proposal");
  if (!isInt(plan.totalCents) || plan.totalCents <= 0) problems.push("plan totalCents is not positive");
  if (totalCents !== null && plan.totalCents !== totalCents) {
    problems.push(`plan totalCents ${plan.totalCents} != accepted total ${totalCents}`);
  }
  if (plan.displayTotalDollars !== displayDollars(plan.totalCents)) {
    problems.push("plan displayTotalDollars is not the rounded whole-dollar display");
  }
  if (!isDateOrNull(plan.acceptedAt) || plan.acceptedAt === null) problems.push("plan acceptedAt is not a date");
  if (!Array.isArray(plan.milestones) || plan.milestones.length === 0) {
    problems.push("plan milestones is not a non-empty array");
    return problems;
  }
  plan.milestones.forEach((milestone, index) => problems.push(...assessMilestone(milestone, index, plan.id)));
  const sum = plan.milestones.reduce((acc, m) => acc + (isInt(m.amountCents) ? m.amountCents : 0), 0);
  if (sum !== plan.totalCents) problems.push(`milestones sum ${sum} != plan totalCents ${plan.totalCents}`);
  const paid = plan.milestones.reduce((acc, m) => acc + (isInt(m.paidCents) ? m.paidCents : 0), 0);
  if (plan.paidCents !== paid) problems.push(`plan paidCents ${plan.paidCents} != milestone paid sum ${paid}`);
  const billed = plan.milestones
    .filter((m) => m.invoiceId && m.status !== "void")
    .reduce((acc, m) => acc + (isInt(m.amountCents) ? m.amountCents : 0), 0);
  if (plan.billedCents !== billed) {
    problems.push(`plan billedCents ${plan.billedCents} != invoice-linked milestone sum ${billed}`);
  }
  const deposit = plan.milestones.find((m) => m.kind === "deposit");
  const expectDepositDue = Boolean(deposit) && deposit.status === "due" && deposit.invoiceId === null;
  if (plan.depositDue !== expectDepositDue) {
    problems.push(`plan depositDue ${plan.depositDue} inconsistent with deposit milestone state`);
  }
  return problems;
}

/**
 * Problems with the portal proposal paymentScheduleDisplay payload:
 * rounded whole dollars per row, derived from the frozen cent-exact
 * rows — never the live post-send edit.
 */
export function assessPortalDisplay(display, frozenRows) {
  if (!display || typeof display !== "object" || Array.isArray(display)) {
    return ["portal paymentScheduleDisplay is not an object"];
  }
  const problems = [];
  const rows = Array.isArray(frozenRows) ? frozenRows : [];
  const totalCents = rows.reduce((acc, row) => acc + (isInt(row.amountCents) ? row.amountCents : 0), 0);
  if (display.totalDisplayDollars !== displayDollars(totalCents)) {
    problems.push("portal totalDisplayDollars is not the rounded frozen total");
  }
  if (!Array.isArray(display.rows) || display.rows.length !== rows.length) {
    problems.push("portal display row count != frozen row count");
    return problems;
  }
  display.rows.forEach((row, index) => {
    if (row.label !== rows[index].label) problems.push(`portal row ${index} label != frozen label`);
    if (row.displayAmountDollars !== displayDollars(rows[index].amountCents)) {
      problems.push(`portal row ${index} displayAmountDollars is not the rounded frozen amount`);
    }
    if (!Number.isInteger(row.displayAmountDollars)) {
      problems.push(`portal row ${index} displayAmountDollars is not whole dollars`);
    }
  });
  return problems;
}

export const GAP_DETAILS = Object.freeze({
  "payment-splitting-not-built":
    "Splitting one recorded payment across multiple billing milestones has no endpoint on main (2e0b3f224): payments attach to a single milestone-linked invoice, so a partial payment moving one milestone to partially_paid was asserted instead and cross-milestone allocation was not exercised. If a split endpoint lands before dispatch, this scenario must be extended and the gap retired, not asserted around.",
  "fixed-date-cron-sweep-not-built":
    "The fixed-date cron sweep exists in code but is dark (flag-gated, not enabled for this run): due state is also derived at read time by date comparison (D4, visibility only, never auto-invoice). The past-due fixed-date milestone reading as due in the plan was asserted, and due-queue presence was asserted only when the bounded queue was provably untruncated; no cron sweep was exercised. If the sweep is enabled before dispatch, this scenario must be extended and the gap retired.",
  "contract-pdf-schedule-section-not-rendered":
    "The contract snapshotJson carries the accepted schedule exact (paymentMilestones + billingPlanId, asserted over HTTP), but the contract PDF renderer on main (2e0b3f224) does not draw a payment-schedule section, so schedule-in-PDF was not exercised; the downloaded PDF was asserted for project/scope/amount truth only. If the PDF schedule section lands before dispatch, this leg is probed live and the gap retires itself.",
  "direct-rls-probe-not-available":
    "The beta-evidence runner holds no database credential, so no direct SQL probe of forced RLS on proposal_payment_terms / billing_plans / billing_milestones was exercised; tenant isolation was asserted over HTTP (foreign owner read/write denial, portal own-org only). Forced-RLS behavior on these tables is covered by the S102 tenant-isolation case in app/tests/rls.integration.ts, but this scenario neither runs it nor correlates its result to the staging SHA, so no same-SHA RLS proof is claimed.",
});

export function gapRecord(code) {
  const detail = GAP_DETAILS[code];
  if (!detail) throw new Error(`unknown S102 gap code: ${code}`);
  return { code, status: "not-exercised", detail };
}

// Legs whose gap must be present exactly when the leg was not exercised.
export const LEG_GAP_CODES = Object.freeze({
  paymentSplittingAcrossMilestones: "payment-splitting-not-built",
  fixedDateCronSweep: "fixed-date-cron-sweep-not-built",
  contractPdfScheduleSection: "contract-pdf-schedule-section-not-rendered",
  directRlsProbe: "direct-rls-probe-not-available",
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
