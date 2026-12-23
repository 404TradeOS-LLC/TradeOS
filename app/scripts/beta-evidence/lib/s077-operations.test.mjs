import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  ALWAYS_GAP_CODES,
  DEAD_LETTER_ROW_KEYS,
  DELIVERY_ROW_KEYS,
  EMAIL_ROW_KEYS,
  JOB_RUN_ROW_KEYS,
  assessGapRecords,
  assessOperatorLists,
  classifyEmailLegs,
  gapRecord,
  summarizeDispatchAttempts,
} from "./s077-operations.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../../../..");

// Real-shaped fixtures mirroring app/modules/operations/types.ts rows.
const emailRow = {
  id: "11111111-1111-4111-8111-111111111111",
  kind: "team_invite",
  status: "dead_letter",
  attempts: 5,
  nextAttemptAt: "2026-12-23T08:00:00.000Z",
  firstAttemptAt: "2026-12-23T07:00:00.000Z",
  lastFailureCode: "provider_http_422",
  providerMessageId: null,
  sentAt: null,
  createdAt: "2026-12-23T07:00:00.000Z",
  updatedAt: "2026-12-23T08:00:00.000Z",
  reviewed: false,
  reissuance: {
    path: "/settings",
    warning:
      "Terminal email is never resent (the sealed payload was wiped). Re-issue from the original flow instead; re-issuance revokes the prior link. The outbox cannot prove whether the prior link was consumed or revoked.",
  },
};
const pendingRow = {
  ...emailRow,
  id: "22222222-2222-4222-8222-222222222222",
  kind: "customer_portal_access",
  status: "pending",
  attempts: 1,
  lastFailureCode: null,
  reissuance: null,
};
const deliveryRow = {
  id: "33333333-3333-4333-8333-333333333333",
  eventId: "44444444-4444-4444-8444-444444444444",
  eventType: "job.completed",
  subscriberId: "fixture-subscriber",
  status: "dead_letter",
  attemptCount: 5,
  nextAttemptAt: "2026-12-23T08:00:00.000Z",
  lastError: "subscriber_handler_failed",
  lastAttemptAt: "2026-12-23T07:30:00.000Z",
  succeededAt: null,
  isReplay: false,
  replayedFromId: null,
  createdAt: "2026-12-23T07:00:00.000Z",
  updatedAt: "2026-12-23T08:00:00.000Z",
};
const deadLetterRow = {
  id: "55555555-5555-4555-8555-555555555555",
  deliveryId: deliveryRow.id,
  eventId: deliveryRow.eventId,
  eventType: "job.completed",
  subscriberId: "fixture-subscriber",
  failureReason: "subscriber_handler_failed",
  attemptCount: 5,
  createdAt: "2026-12-23T08:00:00.000Z",
  resolvedAt: null,
  resolution: null,
  replayDeliveryId: null,
};
const jobRunRow = {
  id: "66666666-6666-4666-8666-666666666666",
  jobName: "supplier-price-sync",
  status: "skipped_unconfigured",
  attempt: 1,
  correlationId: "corr-1",
  failureCode: "feed_unconfigured",
  counts: { proposed: 0, skipped: 0 },
  triggeredByUserId: "77777777-7777-4777-8777-777777777777",
  triggerSource: "operator",
  startedAt: "2026-12-23T08:00:00.000Z",
  finishedAt: "2026-12-23T08:00:01.000Z",
};
const page = (rows) => ({ rows, limit: 50, offset: 0 });
const lists = () => ({
  email: page([emailRow, pendingRow]),
  deliveries: page([deliveryRow]),
  deadLetters: page([deadLetterRow]),
  jobRuns: page([jobRunRow]),
});

test("exact redacted operator lists pass, including skipped_unconfigured", () => {
  assert.deepEqual(assessOperatorLists(lists(), { forbiddenStrings: ["seed@example.invalid"] }), []);
});

test("recipient/token/payload keys and email-shaped values fail redaction", () => {
  const withRecipient = lists();
  withRecipient.email = page([{ ...emailRow, recipient: "seed@example.invalid" }]);
  assert.ok(assessOperatorLists(withRecipient).length > 0);
  const withSnapshot = lists();
  withSnapshot.deadLetters = page([{ ...deadLetterRow, payloadSnapshot: { token: "x" } }]);
  assert.ok(assessOperatorLists(withSnapshot).some((p) => p.includes("forbidden key")));
  const withSeeded = lists();
  withSeeded.email = page([{ ...pendingRow, lastFailureCode: "seed@example.invalid" }]);
  assert.ok(assessOperatorLists(withSeeded, { forbiddenStrings: ["seed@example.invalid"] }).length > 0);
});

test("password-reset kind and terminal row without revocation warning fail", () => {
  const reset = lists();
  reset.email = page([{ ...pendingRow, kind: "password_reset" }]);
  assert.ok(assessOperatorLists(reset).some((p) => p.includes("not invite/portal")));
  const noWarning = lists();
  noWarning.email = page([{ ...emailRow, reissuance: null }]);
  assert.ok(assessOperatorLists(noWarning).some((p) => p.includes("revocation warning")));
});

test("classifyEmailLegs splits pending and terminal rows", () => {
  const legs = classifyEmailLegs([emailRow, pendingRow, { ...pendingRow, status: "sending" }]);
  assert.equal(legs.pending.length, 1);
  assert.equal(legs.terminal.length, 1);
});

test("summarizeDispatchAttempts totals concurrent single-send evidence", () => {
  const summary = summarizeDispatchAttempts([
    { status: 200, body: { summary: { claimed: 1, sent: 1, skippedConfiguration: false } } },
    { status: 409, body: { error: "Terminal email is never resent" } },
  ]);
  assert.deepEqual(summary, {
    attempts: 2, accepted: 1, refused409: 1, claimed: 1, sent: 1, skippedConfiguration: false,
  });
});

test("gap records are exact and leg-consistent", () => {
  const legs = {
    emailDispatchNow: false,
    emailMarkReviewed: true,
    emailSingleSendProven: false,
    athenaReplay: false,
    supplierRerunProducedRun: false,
  };
  const gaps = [
    ...ALWAYS_GAP_CODES.map(gapRecord),
    gapRecord("email-pending-dispatch-now-not-exercised"),
    gapRecord("athena-dead-letter-replay-not-exercised"),
    gapRecord("supplier-rerun-no-configured-target"),
  ];
  assert.deepEqual(assessGapRecords(gaps, legs), []);
  // Dropping an always gap, softening detail, or hiding an unexercised
  // leg all fail.
  assert.ok(assessGapRecords(gaps.slice(1), legs).length > 0);
  assert.ok(assessGapRecords([{ ...gaps[0], detail: "n/a" }, ...gaps.slice(1)], legs).length > 0);
  assert.ok(assessGapRecords(gaps, { ...legs, emailMarkReviewed: false }).length > 0);
  assert.ok(assessGapRecords(gaps, { ...legs, athenaReplay: true }).length > 0);
  // Dispatch exercised without proven send needs the provider gap.
  const dispatchLegs = { ...legs, emailDispatchNow: true };
  const dispatchGaps = gaps.filter((g) => g.code !== "email-pending-dispatch-now-not-exercised");
  assert.ok(assessGapRecords(dispatchGaps, dispatchLegs).length > 0);
  assert.deepEqual(
    assessGapRecords([...dispatchGaps, gapRecord("email-single-send-provider-not-proven")], dispatchLegs),
    [],
  );
});

test("row key contracts drift-guard against operations/types.ts", () => {
  const types = fs.readFileSync(path.join(repoRoot, "app/modules/operations/types.ts"), "utf8");
  const interfaceKeys = (name) => {
    const match = types.match(new RegExp(`export interface ${name} \\{([\\s\\S]*?)\\n\\}`));
    assert.ok(match, `${name} interface not found`);
    return [...match[1].matchAll(/^\s{2}(\w+)[?:]/gm)].map((m) => m[1]).sort();
  };
  assert.deepEqual(interfaceKeys("OperatorEmailOutboxRow"), [...EMAIL_ROW_KEYS]);
  assert.deepEqual(interfaceKeys("OperatorAthenaDeliveryRow"), [...DELIVERY_ROW_KEYS]);
  // Detail rows add payloadSnapshot; list contract excludes it.
  assert.deepEqual(
    interfaceKeys("OperatorAthenaDeadLetterRow").filter((key) => key !== "payloadSnapshot"),
    [...DEAD_LETTER_ROW_KEYS],
  );
  assert.deepEqual(interfaceKeys("OperatorJobRunRow"), [...JOB_RUN_ROW_KEYS]);
});
