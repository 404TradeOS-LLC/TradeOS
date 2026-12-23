// S077 — pure contract for the retry/dead-letter operator-controls
// evidence scenario (s077-operator-evidence.mjs). Row shapes mirror
// app/modules/operations/types.ts exactly; the unit test carries a drift
// guard against that file so a shape change fails here first.
//
// Honesty boundary (S076 precedent): several S077 legs cannot be seeded
// or observed over HTTP on staging — there is no registered Athena
// subscriber (so no delivery/dead-letter can be created), no audit read
// endpoint (append-only operator_action_audit is not HTTP-observable),
// the mutation flag cannot be toggled mid-run, and supplier targets are
// env-configured. The scenario exercises every leg the real seeded
// state supports and records the rest verbatim as gap records below;
// it never asserts around them. Same-SHA unit/integration tests prove
// the unobservable semantics (app/tests/operations.service.test.ts,
// app/tests/operations.rls.integration.ts).

export const EMAIL_ROW_KEYS = Object.freeze([
  "attempts", "createdAt", "firstAttemptAt", "id", "kind", "lastFailureCode",
  "nextAttemptAt", "providerMessageId", "reissuance", "reviewed", "sentAt",
  "status", "updatedAt",
]);
export const DELIVERY_ROW_KEYS = Object.freeze([
  "attemptCount", "createdAt", "eventId", "eventType", "id", "isReplay",
  "lastAttemptAt", "lastError", "nextAttemptAt", "replayedFromId", "status",
  "subscriberId", "succeededAt", "updatedAt",
]);
export const DEAD_LETTER_ROW_KEYS = Object.freeze([
  "attemptCount", "createdAt", "deliveryId", "eventId", "eventType",
  "failureReason", "id", "replayDeliveryId", "resolution", "resolvedAt",
  "subscriberId",
]);
export const JOB_RUN_ROW_KEYS = Object.freeze([
  "attempt", "correlationId", "counts", "failureCode", "finishedAt", "id",
  "jobName", "startedAt", "status", "triggerSource", "triggeredByUserId",
]);

export const EMAIL_KINDS = Object.freeze(["team_invite", "customer_portal_access"]);
export const EMAIL_STATUSES = Object.freeze(["pending", "sending", "sent", "dead_letter"]);
export const DELIVERY_STATUSES = Object.freeze(["pending", "succeeded", "failed", "dead_letter"]);
export const JOB_RUN_STATUSES = Object.freeze([
  "running", "succeeded", "retryable_failure", "terminal_failure", "skipped_unconfigured",
]);
export const JOB_NAMES = Object.freeze(["supplier-price-sync", "davis-bacon-sync"]);

// Keys that must never appear in an operator list response. The
// dead-letter DETAIL read is the one audited exception (payloadSnapshot);
// list reads must not carry it.
const FORBIDDEN_KEY = /recipient|token|sealed|payload|dedupe|secret|password|digest/i;

function exactKeys(row, expected) {
  if (!row || typeof row !== "object" || Array.isArray(row)) return false;
  const keys = Object.keys(row).sort();
  return keys.length === expected.length && keys.every((key, index) => key === expected[index]);
}

function assessRows(label, rows, expectedKeys, problems) {
  if (!Array.isArray(rows)) {
    problems.push(`${label}: rows is not an array`);
    return;
  }
  for (const row of rows) {
    if (!exactKeys(row, expectedKeys)) {
      problems.push(`${label}: row keys ${JSON.stringify(Object.keys(row ?? {}).sort())} != exact contract`);
    }
    for (const key of Object.keys(row ?? {})) {
      if (FORBIDDEN_KEY.test(key)) problems.push(`${label}: forbidden key "${key}" present`);
    }
  }
}

/**
 * Assess the four operator list payloads ({rows, limit, offset}) for
 * exact redacted shape. forbiddenStrings (seeded recipient addresses,
 * fixture emails) must appear nowhere in the serialized payloads.
 */
export function assessOperatorLists(lists, { forbiddenStrings = [] } = {}) {
  const problems = [];
  const specs = [
    ["email-outbox", lists?.email, EMAIL_ROW_KEYS],
    ["athena-deliveries", lists?.deliveries, DELIVERY_ROW_KEYS],
    ["athena-dead-letters", lists?.deadLetters, DEAD_LETTER_ROW_KEYS],
    ["job-runs", lists?.jobRuns, JOB_RUN_ROW_KEYS],
  ];
  for (const [label, page, keys] of specs) {
    if (!page || typeof page !== "object" || !Number.isInteger(page.limit) || !Number.isInteger(page.offset)) {
      problems.push(`${label}: page envelope {rows, limit, offset} missing`);
      continue;
    }
    assessRows(label, page.rows, keys, problems);
  }
  for (const row of lists?.email?.rows ?? []) {
    if (!EMAIL_KINDS.includes(row.kind)) problems.push(`email-outbox: kind "${row.kind}" is not invite/portal`);
    if (!EMAIL_STATUSES.includes(row.status)) problems.push(`email-outbox: status "${row.status}" unknown`);
    if (typeof row.reviewed !== "boolean") problems.push("email-outbox: reviewed is not boolean");
    const terminal = row.status === "sent" || row.status === "dead_letter";
    if (terminal && (!row.reissuance || typeof row.reissuance.warning !== "string" ||
        !row.reissuance.warning.includes("revokes the prior link"))) {
      problems.push("email-outbox: terminal row lacks re-issuance revocation warning");
    }
    if (!terminal && row.reissuance !== null) problems.push("email-outbox: non-terminal row carries reissuance");
  }
  for (const row of lists?.deliveries?.rows ?? []) {
    if (!DELIVERY_STATUSES.includes(row.status)) problems.push(`athena-deliveries: status "${row.status}" unknown`);
  }
  for (const row of lists?.jobRuns?.rows ?? []) {
    if (!JOB_NAMES.includes(row.jobName)) problems.push(`job-runs: jobName "${row.jobName}" unknown`);
    if (!JOB_RUN_STATUSES.includes(row.status)) problems.push(`job-runs: status "${row.status}" unknown`);
    if (!["cron", "operator"].includes(row.triggerSource)) {
      problems.push(`job-runs: triggerSource "${row.triggerSource}" unknown`);
    }
  }
  const serialized = JSON.stringify(lists ?? {});
  for (const value of forbiddenStrings) {
    if (value && serialized.includes(value)) problems.push("operator lists contain a forbidden seeded value");
  }
  if (/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(serialized)) {
    problems.push("operator lists contain an email-shaped value");
  }
  return problems;
}

/** Split email rows into the legs their real state can exercise. */
export function classifyEmailLegs(rows) {
  const list = Array.isArray(rows) ? rows : [];
  return {
    pending: list.filter((row) => row.status === "pending"),
    terminal: list.filter((row) => row.status === "sent" || row.status === "dead_letter"),
  };
}

/** Totals across concurrent dispatch-now attempts (single-send proof). */
export function summarizeDispatchAttempts(attempts) {
  const list = Array.isArray(attempts) ? attempts : [];
  return {
    attempts: list.length,
    accepted: list.filter((attempt) => attempt.status === 200).length,
    refused409: list.filter((attempt) => attempt.status === 409).length,
    claimed: list.reduce((sum, attempt) => sum + (attempt.body?.summary?.claimed ?? 0), 0),
    sent: list.reduce((sum, attempt) => sum + (attempt.body?.summary?.sent ?? 0), 0),
    skippedConfiguration: list.some((attempt) => attempt.body?.summary?.skippedConfiguration === true),
  };
}

export const GAP_DETAILS = Object.freeze({
  "email-pending-dispatch-now-not-exercised":
    "No pending email row existed after seeding (issuance dispatch settled both seeded rows terminal), so pending dispatch-now was not exercised over HTTP; dispatch-now single-send under duplicate click is proven at the same SHA by app/tests/operations.service.test.ts.",
  "email-terminal-mark-reviewed-not-exercised":
    "No terminal (sent/dead_letter) email row existed after seeding, so mark-reviewed was not exercised over HTTP; mark-reviewed idempotence and terminal never-resend are proven at the same SHA by app/tests/operations.service.test.ts.",
  "email-single-send-provider-not-proven":
    "Dispatch-now was exercised but no provider send completed exactly once over HTTP (provider configuration skipped or the send retry-scheduled), so single-send was not proven at the provider; the claim/idempotency single-send seam is proven at the same SHA by app/tests/operations.service.test.ts and the S074 outbox tests.",
  "athena-dead-letter-replay-not-exercised":
    "No unresolved Athena dead letter existed in the synthetic TEST Org and none can be seeded over HTTP (no subscriber is registered; S077 registers none), so guarded replay single-flight was not exercised over HTTP; it is proven at the same SHA by app/tests/operations.service.test.ts and app/tests/athena-events.replay.test.ts.",
  "supplier-rerun-no-configured-target":
    "Supplier re-run returned zero env-configured targets for the synthetic TEST Org, so no background_job_runs row (including skipped_unconfigured) was produced by the rerun; run-ledger recording including skipped_unconfigured is proven at the same SHA by app/tests/supplier-integration.scheduler.test.ts.",
  "operator-audit-not-http-observable":
    "operator_action_audit has no read endpoint, so append-only mutation/refusal audit rows are not HTTP-observable; only audit-backed proxies (reviewed flag, dead-letter resolution fields, refusal statuses) are asserted here. Append-only/RLS semantics are proven at the same SHA by app/tests/operations.rls.integration.ts.",
  "flag-off-mutation-404-not-exercised":
    "OPERATOR_CONTROLS_MUTATIONS_ENABLED was enabled for this evidence run and cannot be toggled mid-run without an environment change, so the flag-off mutation 404 leg was not exercised over HTTP; it is proven at the same SHA by app/tests/operations.service.test.ts.",
});

export function gapRecord(code) {
  const detail = GAP_DETAILS[code];
  if (!detail) throw new Error(`unknown S077 gap code: ${code}`);
  return { code, status: "not-exercised", detail };
}

// Legs whose gap must be present exactly when the leg was not exercised.
// Audit and flag-off gaps are always present (structurally unobservable
// in a flag-enabled evidence run).
export const LEG_GAP_CODES = Object.freeze({
  emailDispatchNow: "email-pending-dispatch-now-not-exercised",
  emailMarkReviewed: "email-terminal-mark-reviewed-not-exercised",
  athenaReplay: "athena-dead-letter-replay-not-exercised",
  supplierRerunProducedRun: "supplier-rerun-no-configured-target",
});
export const ALWAYS_GAP_CODES = Object.freeze([
  "operator-audit-not-http-observable",
  "flag-off-mutation-404-not-exercised",
]);

export function assessGapRecords(gaps, legs) {
  const problems = [];
  const codes = (Array.isArray(gaps) ? gaps : []).map((gap) => gap?.code);
  for (const gap of gaps ?? []) {
    if (!GAP_DETAILS[gap?.code] || gap.status !== "not-exercised" || gap.detail !== GAP_DETAILS[gap.code]) {
      problems.push(`gap record "${gap?.code}" is not the exact recorded gap`);
    }
  }
  if (new Set(codes).size !== codes.length) problems.push("duplicate gap records");
  for (const code of ALWAYS_GAP_CODES) {
    if (!codes.includes(code)) problems.push(`always-recorded gap "${code}" missing`);
  }
  for (const [leg, code] of Object.entries(LEG_GAP_CODES)) {
    if (legs?.[leg] === true && codes.includes(code)) {
      problems.push(`gap "${code}" recorded although leg ${leg} was exercised`);
    }
    if (legs?.[leg] !== true && !codes.includes(code)) {
      problems.push(`leg ${leg} was not exercised and gap "${code}" was not recorded`);
    }
  }
  if (legs?.emailDispatchNow === true && legs?.emailSingleSendProven !== true &&
      !codes.includes("email-single-send-provider-not-proven")) {
    problems.push("dispatch-now exercised without proven single-send and no provider gap recorded");
  }
  return problems;
}
