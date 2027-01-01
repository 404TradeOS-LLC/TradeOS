import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { evaluateGate, hasAdr009Record, headVerdictKey, normalizeSnapshot } from "../pr-commander-lib.mjs";

// Tests for the PR Commander coordinator gate (Workstream C).
//
// Contract under test (Workstream B builds `scripts/pr-commander-lib.mjs`):
//   evaluateGate(snapshot) -> { verdict, reasons[], nextActions[], founderItems[] }
//   headVerdictKey(snapshot) -> the exact head SHA the verdict stands on
// Verdicts: MERGE_READY | REPAIRABLE | BLOCKED | BLOCKED_ESCALATED | DRY_RUN_ONLY
//
// Merge bar (docs/REPOSITORY_GOVERNANCE.md + AGENTS.md): non-draft, the four
// required checks green, current branch, zero unresolved threads, no standing
// change request, ADR-009 record where required.
//
// Assumptions the brief leaves unspecified (flagged for the coordinator if the
// lib disagrees — these tests assert the contract as written, not a guess
// about B's internals):
//   - "Current branch" is mergeStateStatus "CLEAN" with mergeable "MERGEABLE";
//     "BEHIND" means the branch is stale, "DIRTY"/"CONFLICTING" means conflict.
//   - A standing change request is visible via reviewDecision ===
//     "CHANGES_REQUESTED" and/or a CHANGES_REQUESTED entry in `reviews`.
//   - An ADR-009 record is required when the snapshot's files include a
//     PR-only category (here: migration files); that requirement is derived
//     from `files`, since the snapshot carries no separate ADR/category field.
//   - Dry-run arming reaches evaluateGate as a second argument
//     `{ armed: false }` and yields DRY_RUN_ONLY instead of MERGE_READY.

const REQUIRED_CHECKS = [
  "Web lint and build",
  "App lint, unit tests, and build",
  "App integration tests",
  "Docs consistency",
];

const HEAD_A = "a".repeat(40);
const HEAD_B = "b".repeat(40);

function readySnapshot(overrides = {}) {
  return {
    number: 945,
    headSha: HEAD_A,
    isDraft: false,
    mergeStateStatus: "CLEAN",
    mergeable: "MERGEABLE",
    reviewDecision: null,
    checks: REQUIRED_CHECKS.map((name) => ({ name, conclusion: "SUCCESS" })),
    threads: { total: 0, unresolved: 0 },
    reviews: [],
    baseRefName: "main",
    files: ["web/src/app/page.tsx"],
    ...overrides,
  };
}

function assertGateShape(result) {
  assert.equal(typeof result, "object");
  assert.ok(
    ["MERGE_READY", "REPAIRABLE", "BLOCKED", "BLOCKED_ESCALATED", "DRY_RUN_ONLY"].includes(result.verdict),
    `unknown verdict: ${result.verdict}`,
  );
  assert.ok(Array.isArray(result.reasons), "reasons must be an array");
  assert.ok(Array.isArray(result.nextActions), "nextActions must be an array");
  assert.ok(Array.isArray(result.founderItems), "founderItems must be an array");
}

test("MERGE_READY only when every gate condition holds", () => {
  const result = evaluateGate(readySnapshot());
  assertGateShape(result);
  assert.equal(result.verdict, "MERGE_READY");
  assert.deepEqual(result.founderItems, []);
});

test("reviewDecision absent (field omitted) is as ready as null", () => {
  const snapshot = readySnapshot();
  delete snapshot.reviewDecision;
  assert.equal(evaluateGate(snapshot).verdict, "MERGE_READY");
});

test("extra green checks beyond the four required do not block MERGE_READY", () => {
  const snapshot = readySnapshot({
    checks: [
      ...REQUIRED_CHECKS.map((name) => ({ name, conclusion: "SUCCESS" })),
      { name: "Extra optional check", conclusion: "SUCCESS" },
    ],
  });
  assert.equal(evaluateGate(snapshot).verdict, "MERGE_READY");
});

test("a skipped or neutral required check cannot authorize merge", () => {
  for (const conclusion of ["SKIPPED", "NEUTRAL"]) {
    for (const name of REQUIRED_CHECKS) {
      const snapshot = readySnapshot({
        checks: REQUIRED_CHECKS.map((required) => ({
          name: required,
          conclusion: required === name ? conclusion : "SUCCESS",
          status: "COMPLETED",
        })),
      });
      const result = evaluateGate(snapshot, { armed: true });
      assert.notEqual(result.verdict, "MERGE_READY", `${name} was ${conclusion}`);
      assert.match(result.reasons.join(" "), /Required check|failing|non-success/i);
    }
  }
});

test("draft flips the verdict away from MERGE_READY", () => {
  const result = evaluateGate(readySnapshot({ isDraft: true }));
  assertGateShape(result);
  assert.notEqual(result.verdict, "MERGE_READY");
  assert.ok(result.reasons.length > 0);
  // Standing authorization (2026-11-26): the undraft decision routes to an
  // agent lane, not the founder — a draft alone raises no founder item.
  assert.deepEqual(result.founderItems, []);
  assert.match(result.nextActions.join(" "), /agent lane/i);
});

test("one required check failing flips the verdict to REPAIRABLE", () => {
  const snapshot = readySnapshot();
  snapshot.checks = snapshot.checks.map((check) =>
    check.name === "Docs consistency" ? { ...check, conclusion: "FAILURE" } : check,
  );
  const result = evaluateGate(snapshot);
  assertGateShape(result);
  assert.equal(result.verdict, "REPAIRABLE");
  assert.ok(result.reasons.length > 0);
  assert.ok(result.nextActions.length > 0, "a repairable failure must name a next action");
});

test("BLOCKED merge state with a failing required check and no change request is REPAIRABLE", () => {
  // Regression (Phase 4 validation, PR #970): GitHub reports merge state
  // BLOCKED whenever a required check fails, so the gate must distinguish
  // the cause — a block attributable to failing checks is repairable, not
  // a hard stop. The live shape is BLOCKED + failing required check + no
  // standing change request; the earlier unconditional demotion made the
  // "failing required check → REPAIRABLE" mapping unreachable.
  const snapshot = readySnapshot({ mergeStateStatus: "BLOCKED" });
  snapshot.checks = snapshot.checks.map((check) =>
    check.name === "App lint, unit tests, and build" ? { ...check, conclusion: "FAILURE" } : check,
  );
  const result = evaluateGate(snapshot);
  assertGateShape(result);
  assert.equal(result.verdict, "REPAIRABLE");
  assert.deepEqual(result.founderItems, []);
});

test("BLOCKED merge state with a standing CHANGES_REQUESTED stays BLOCKED even when a check fails", () => {
  const snapshot = readySnapshot({
    mergeStateStatus: "BLOCKED",
    reviewDecision: "CHANGES_REQUESTED",
  });
  snapshot.checks = snapshot.checks.map((check) =>
    check.name === "App lint, unit tests, and build" ? { ...check, conclusion: "FAILURE" } : check,
  );
  const result = evaluateGate(snapshot);
  assertGateShape(result);
  assert.equal(result.verdict, "BLOCKED");
  assert.match(result.founderItems.join(" "), /dismiss/i);
});

test("BLOCKED merge state with no failing check and no change request stays BLOCKED", () => {
  // Unknown cause for the block (e.g. a ruleset condition): fail closed.
  const result = evaluateGate(readySnapshot({ mergeStateStatus: "BLOCKED" }));
  assertGateShape(result);
  assert.equal(result.verdict, "BLOCKED");
  assert.match(result.reasons.join(" "), /merge state BLOCKED/);
});

test("BLOCKED merge-state cause check reads the deduplicated check view", () => {
  // Regression: real snapshots carry duplicate check names (one entry per
  // workflow run). The cause check must agree with the downstream sections,
  // which read checkByName (last entry per name wins) — a stale FAILURE
  // duplicate followed by a SUCCESS for the same check is green, not failed.
  const staleFailure = readySnapshot({ mergeStateStatus: "BLOCKED" });
  staleFailure.checks = [
    { name: "Docs consistency", conclusion: "FAILURE" },
    ...REQUIRED_CHECKS.map((name) => ({ name, conclusion: "SUCCESS" })),
  ];
  assert.equal(evaluateGate(staleFailure).verdict, "BLOCKED");
  const latestFailure = readySnapshot({ mergeStateStatus: "BLOCKED" });
  latestFailure.checks = [
    ...REQUIRED_CHECKS.map((name) => ({ name, conclusion: "SUCCESS" })),
    { name: "Docs consistency", conclusion: "FAILURE" },
  ];
  assert.equal(evaluateGate(latestFailure).verdict, "REPAIRABLE");
});

test("one required check missing/unreported flips the verdict away from MERGE_READY", () => {
  const snapshot = readySnapshot({
    checks: REQUIRED_CHECKS.slice(0, 3).map((name) => ({ name, conclusion: "SUCCESS" })),
  });
  const result = evaluateGate(snapshot);
  assertGateShape(result);
  assert.notEqual(result.verdict, "MERGE_READY");
  assert.ok(result.reasons.length > 0);
});

test("a required check still pending (no conclusion) flips the verdict away from MERGE_READY", () => {
  const snapshot = readySnapshot();
  snapshot.checks = snapshot.checks.map((check) =>
    check.name === "App integration tests" ? { ...check, conclusion: null } : check,
  );
  const result = evaluateGate(snapshot);
  assertGateShape(result);
  assert.notEqual(result.verdict, "MERGE_READY");
  assert.ok(result.reasons.length > 0);
});

test("branch BEHIND flips the verdict away from MERGE_READY", () => {
  const result = evaluateGate(readySnapshot({ mergeStateStatus: "BEHIND" }));
  assertGateShape(result);
  assert.notEqual(result.verdict, "MERGE_READY");
  assert.ok(result.reasons.length > 0);
});

test("one unresolved thread flips the verdict away from MERGE_READY", () => {
  const result = evaluateGate(readySnapshot({ threads: { total: 1, unresolved: 1 } }));
  assertGateShape(result);
  assert.notEqual(result.verdict, "MERGE_READY");
  assert.ok(result.reasons.length > 0);
});

test("standing CHANGES_REQUESTED via reviewDecision is BLOCKED with a dismissal founder item", () => {
  const result = evaluateGate(readySnapshot({ reviewDecision: "CHANGES_REQUESTED" }));
  assertGateShape(result);
  assert.equal(result.verdict, "BLOCKED");
  assert.match(result.founderItems.join(" "), /dismiss/i);
});

test("standing CHANGES_REQUESTED via the reviews array is BLOCKED with a dismissal founder item", () => {
  const result = evaluateGate(readySnapshot({
    reviews: [{ state: "CHANGES_REQUESTED", author: "reviewer", submittedAt: "2026-11-10T00:00:00Z" }],
  }));
  assertGateShape(result);
  assert.equal(result.verdict, "BLOCKED");
  assert.match(result.founderItems.join(" "), /dismiss/i);
});

test("DIRTY/CONFLICTING routes to human resolution even when all reported checks are green", () => {
  // A conflicting branch gets NO pull_request CI runs, so green reported
  // checks are stale evidence and the branch is not repairable by CI.
  const result = evaluateGate(readySnapshot({
    mergeStateStatus: "DIRTY",
    mergeable: "CONFLICTING",
  }));
  assertGateShape(result);
  assert.notEqual(result.verdict, "MERGE_READY");
  assert.notEqual(result.verdict, "REPAIRABLE");
  assert.ok(
    ["BLOCKED", "BLOCKED_ESCALATED"].includes(result.verdict),
    `conflict must route to a human-held verdict, got ${result.verdict}`,
  );
  assert.match(
    [...result.reasons, ...result.nextActions].join(" "),
    /conflict|human|rebase|escalat|founder/i,
  );
});

test("headVerdictKey returns the exact head SHA the verdict stands on", () => {
  assert.equal(headVerdictKey(readySnapshot()), HEAD_A);
  assert.equal(headVerdictKey(readySnapshot({ headSha: HEAD_B })), HEAD_B);
});

test("stale-evidence rule: a verdict key for head A differs from the key for head B", () => {
  const keyA = headVerdictKey(readySnapshot({ headSha: HEAD_A }));
  const keyB = headVerdictKey(readySnapshot({ headSha: HEAD_B }));
  assert.notEqual(keyA, keyB);
  assert.equal(keyA, HEAD_A);
  assert.equal(keyB, HEAD_B);
  assert.equal(
    headVerdictKey(readySnapshot({ headSha: HEAD_A })),
    keyA,
    "the same head must always yield the same key",
  );
});

test("migration files without an ADR-009 record are BLOCKED with an ADR-009 founder item", () => {
  const result = evaluateGate(readySnapshot({
    files: ["app/prisma/migrations/20261110_add_permit_tasks/migration.sql"],
  }));
  assertGateShape(result);
  assert.equal(result.verdict, "BLOCKED");
  assert.match(result.founderItems.join(" "), /ADR-009/);
});

test("ordinary files with no protected category do not create ADR-009 founder items", () => {
  const result = evaluateGate(readySnapshot({
    files: ["web/src/app/page.tsx", "app/modules/estimates/service.ts"],
  }));
  assert.equal(result.verdict, "MERGE_READY");
  assert.deepEqual(result.founderItems, []);
});

const ADR009_BODY = [
  "ADR-009 record (schema change — protected category; merge under the blanket authorization when the full bar passes):",
  "",
  "- Authorization: the 2026-11-21 blanket authorization.",
  "- Unavailable-reviewer reason: solo-maintainer operating model — no qualified independent reviewer is available.",
  "- Risk boundaries: additive-only migration.",
  "- Rollback/recovery: revert the branch and drop the new tables.",
  "- Required-check evidence: CI green on the exact head.",
  "- Restoration trigger: independent review is restored when another qualified maintainer joins.",
].join("\n");

// Regression (2026-11-23, PR #1054 false BLOCKED): the workflow snapshot
// builder never set `adr009Record` — `gh pr view` has no such field — so
// every migration PR mis-evaluated as BLOCKED on "ADR-009 record required
// but absent" even when the record was in the PR body. The fix detects the
// record from the body in normalizeSnapshot (the workflow now carries `body`
// in the snapshot). These tests pin the body-detection path.

test("migration files with a complete ADR-009 record in the body are not BLOCKED on ADR-009", () => {
  const raw = readySnapshot({
    files: ["app/prisma/migrations/20261110_add_permit_tasks/migration.sql"],
    body: ADR009_BODY,
  });
  const snapshot = normalizeSnapshot(raw);
  assert.equal(snapshot.adr009Record, true);
  const result = evaluateGate(snapshot);
  assertGateShape(result);
  assert.equal(result.verdict, "MERGE_READY");
  assert.deepEqual(result.founderItems, []);
});

test("migration files with no PR body stay BLOCKED on ADR-009 (unknown is not present)", () => {
  const raw = readySnapshot({
    files: ["app/prisma/migrations/20261110_add_permit_tasks/migration.sql"],
  });
  const snapshot = normalizeSnapshot(raw);
  assert.equal(snapshot.adr009Record, false);
  const result = evaluateGate(snapshot);
  assert.equal(result.verdict, "BLOCKED");
  assert.match(result.founderItems.join(" "), /ADR-009/);
});

test("a bare ADR-009 mention without the record block does not satisfy the gate", () => {
  const raw = readySnapshot({
    files: ["app/prisma/migrations/20261110_add_permit_tasks/migration.sql"],
    body: "See ADR-009 for the merge exception; record to follow.",
  });
  assert.equal(normalizeSnapshot(raw).adr009Record, false);
  assert.equal(evaluateGate(normalizeSnapshot(raw)).verdict, "BLOCKED");
});

test("hasAdr009Record requires the marker plus all six elements with populated values", () => {
  assert.equal(hasAdr009Record(ADR009_BODY), true);
  assert.equal(hasAdr009Record("ADR-009 record\n\n- Authorization: x."), false);
  // Empty values are placeholders, not a record (review findings on #1058,
  // 2026-11-23): the exact reviewer example, and a full six-element record
  // with the last value left blank, both stay BLOCKED.
  assert.equal(
    hasAdr009Record("ADR-009 record\n- Authorization:\n- Restoration trigger:"),
    false
  );
  assert.equal(
    hasAdr009Record(
      [
        "ADR-009 record:",
        "- Authorization: x.",
        "- Unavailable-reviewer reason: x.",
        "- Risk boundaries: x.",
        "- Rollback/recovery: x.",
        "- Required-check evidence: x.",
        "- Restoration trigger:",
      ].join("\n")
    ),
    false
  );
  // An empty value must not borrow the next line's text: the value has to
  // sit on the element's own line.
  assert.equal(
    hasAdr009Record(
      [
        "ADR-009 record:",
        "- Authorization:",
        "- Unavailable-reviewer reason: x.",
        "- Risk boundaries: x.",
        "- Rollback/recovery: x.",
        "- Required-check evidence: x.",
        "- Restoration trigger: x.",
      ].join("\n")
    ),
    false
  );
  assert.equal(hasAdr009Record(""), false);
  assert.equal(hasAdr009Record(undefined), false);
  assert.equal(hasAdr009Record(null), false);
});

test("migration files with an ADR-009 record of empty values stay BLOCKED on ADR-009", () => {
  const raw = readySnapshot({
    files: ["app/prisma/migrations/20261110_add_permit_tasks/migration.sql"],
    body: [
      "ADR-009 record",
      "- Authorization:",
      "- Unavailable-reviewer reason:",
      "- Risk boundaries:",
      "- Rollback/recovery:",
      "- Required-check evidence:",
      "- Restoration trigger:",
    ].join("\n"),
  });
  assert.equal(normalizeSnapshot(raw).adr009Record, false);
  const result = evaluateGate(normalizeSnapshot(raw));
  assert.equal(result.verdict, "BLOCKED");
  assert.match(result.founderItems.join(" "), /ADR-009/);
});

test("dry-run guard: an unarmed evaluation never reports MERGE_READY", () => {
  const result = evaluateGate(readySnapshot(), { armed: false });
  assertGateShape(result);
  assert.equal(result.verdict, "DRY_RUN_ONLY");
});

test("armed evaluation of a ready snapshot still reports MERGE_READY", () => {
  const result = evaluateGate(readySnapshot(), { armed: true });
  assert.equal(result.verdict, "MERGE_READY");
});

// Regression (2026-11-10 repair of PR #964): the workflow's inline node
// evaluators called evaluateGate on the RAW `gh pr view` payload, which
// carries `statusCheckRollup` (not `checks`), so every PR mis-evaluated as
// BLOCKED on missing required-check evidence — and the armed re-evaluation
// could never reach MERGE_READY. The fix moves normalizeSnapshot into the
// lib and normalizes before every evaluateGate call (CLI + both workflow
// inline blocks). These tests pin the raw-payload path.

function rawGhSnapshot(overrides = {}) {
  return {
    number: 945,
    headRefOid: HEAD_A,
    isDraft: false,
    mergeStateStatus: "CLEAN",
    mergeable: "MERGEABLE",
    reviewDecision: null,
    statusCheckRollup: REQUIRED_CHECKS.map((name) => ({
      name,
      conclusion: "SUCCESS",
      status: "COMPLETED",
    })),
    reviewThreads: { nodes: [], pageInfo: { hasNextPage: false } },
    reviews: [],
    baseRefName: "main",
    headRefName: "dependabot/npm_and_yarn/app/api-development-abc",
    files: [{ path: "app/package.json" }, { path: "app/package-lock.json" }],
    ...overrides,
  };
}

const PROOF_RUN = "https://github.com/404TradeOS-LLC/TradeOS/actions/runs/12";
const gatedLabels = [{ name: "needs-staging-proof" }];

test("outstanding staging proof blocks both modes and names the founder decision", () => {
  const snapshot = normalizeSnapshot(rawGhSnapshot({ labels: gatedLabels }));
  for (const armed of [false, true]) {
    const verdict = evaluateGate(snapshot, { armed });
    assert.equal(verdict.verdict, "BLOCKED");
    assert.match(verdict.founderItems.join(" "), /two-tenant staging proof/);
  }
  assert.equal(evaluateGate({ ...snapshot, attempts: 3 }).verdict, "BLOCKED_ESCALATED");
  assert.equal(evaluateGate({ ...snapshot, threads: { total: 1, unresolved: 1 } }).verdict, "BLOCKED");
});

test("exact-head proof clears the staging gate and exposes the evidence in reasons", () => {
  const snapshot = normalizeSnapshot(rawGhSnapshot({
    labels: gatedLabels,
    stagingProof: { headSha: HEAD_A, runUrl: PROOF_RUN },
  }));
  for (const [armed, expected] of [[false, "DRY_RUN_ONLY"], [true, "MERGE_READY"]]) {
    const verdict = evaluateGate(snapshot, { armed });
    assert.equal(verdict.verdict, expected);
    assert.ok(verdict.reasons.some((reason) => reason === `Staging proof recorded for head ${HEAD_A}: ${PROOF_RUN}`));
    assert.deepEqual(verdict.founderItems, []);
  }
  assert.equal(evaluateGate({ ...snapshot, headSha: HEAD_B }).verdict, "BLOCKED");
  assert.equal(evaluateGate({ ...snapshot, stagingProof: { headSha: HEAD_A } }).verdict, "BLOCKED");
});

test("staging proof requires a canonical TradeOS Actions run URL", () => {
  for (const runUrl of [
    "https://example.test/404TradeOS-LLC/TradeOS/actions/runs/12",
    "https://github.com/404TradeOS-LLC/TradeOS/actions/runs/12?download=1",
    "https://github.com/404TradeOS-LLC/AnotherRepo/actions/runs/12",
  ]) {
    const snapshot = normalizeSnapshot(rawGhSnapshot({
      labels: gatedLabels,
      stagingProof: { headSha: HEAD_A, runUrl },
    }));
    assert.equal(evaluateGate(snapshot).verdict, "BLOCKED");
  }
});

test("do-not-merge blocks even with valid staging proof", () => {
  for (const holdLabel of ["status:do-not-merge", "do-not-merge"]) {
    const snapshot = normalizeSnapshot(rawGhSnapshot({
      labels: [...gatedLabels, { name: holdLabel }],
      stagingProof: { headSha: HEAD_A, runUrl: PROOF_RUN },
    }));
    const verdict = evaluateGate(snapshot);
    assert.equal(verdict.verdict, "BLOCKED", holdLabel);
    assert.match(verdict.founderItems.join(" "), /do-not-merge/);
  }
});

test("unrelated labels leave armed and dry-run verdicts unchanged", () => {
  const raw = rawGhSnapshot();
  const snapshot = normalizeSnapshot({ ...raw, labels: [{ name: "documentation" }] });
  for (const armed of [false, true]) {
    assert.deepEqual(evaluateGate(snapshot, { armed }), evaluateGate(normalizeSnapshot(raw), { armed }));
  }
});

test("workflow snapshot evidence retains removed gates and accepts only an admin's exact-head proof", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "tradeos-pr-gate-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const snapshotPath = join(dir, "snapshot.json");
  const raw = rawGhSnapshot({ labels: [], body: `Staging proof: ${HEAD_A} ${PROOF_RUN}` });
  writeFileSync(snapshotPath, JSON.stringify(raw));
  writeFileSync(join(dir, "gh"), `#!/usr/bin/env node
const args = process.argv.slice(2);
if (args[0] === "api" && args[1].includes("/timeline?per_page=100&page=")) {
  if (!args[3].includes("length <= 200")) process.exit(1);
  const page = Number(args[1].split("&page=")[1]);
  const pages = JSON.parse(process.env.MOCK_TIMELINE);
  if (!pages[page - 1]) process.exit(1);
  console.log(JSON.stringify(pages[page - 1]));
} else if (args[0] === "api" && args[1] === "graphql" && args.includes("id=fixture-comment")
    && args.some((arg) => arg.includes("lastEditedAt editor { login }"))) {
  console.log(process.env.MOCK_COMMENT);
} else if (args[0] === "api" && args[1].endsWith("/collaborators/operator/permission")) {
  console.log(process.env.MOCK_PERMISSION);
} else {
  process.exitCode = 1;
}
`, { mode: 0o755 });
  const cli = fileURLToPath(new URL("../pr-commander.mjs", import.meta.url));
  const unrelatedPage = { count: 100, gateSeen: false, comments: [] };
  const removed = { count: 1, gateSeen: true, comments: [] };
  const withProof = { ...removed, count: 2, comments: [{ nodeId: "fixture-comment", body: raw.body }] };
  const comment = { author: { login: "operator", __typename: "User" }, body: raw.body, lastEditedAt: null, editor: null };
  for (const [pages, currentComment, permission, expected] of [
    [[unrelatedPage, removed], null, "admin", "BLOCKED"],
    [[unrelatedPage, withProof], comment, "read", "BLOCKED"],
    [[withProof], { ...comment, lastEditedAt: "2026-12-01T06:00:00Z" }, "admin", "BLOCKED"],
    [[withProof], { ...comment, editor: { login: "operator" } }, "admin", "BLOCKED"],
    [[withProof], { ...comment, body: `Staging proof: ${HEAD_B} ${PROOF_RUN}` }, "admin", "BLOCKED"],
    [[unrelatedPage, withProof], comment, "admin", "MERGE_READY"],
  ]) {
    const result = spawnSync(process.execPath, [cli, "--gate-evidence", snapshotPath], {
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: [dir, process.env.PATH].join(delimiter),
        MOCK_TIMELINE: JSON.stringify(pages),
        MOCK_COMMENT: JSON.stringify(currentComment),
        MOCK_PERMISSION: permission,
      },
    });
    assert.equal(result.status, 0, result.stderr);
    const snapshot = normalizeSnapshot({ ...raw, ...JSON.parse(result.stdout) });
    assert.equal(snapshot.stagingProofRequired, true);
    assert.equal(evaluateGate(snapshot).verdict, expected);
  }
});

test("missing review-thread evidence blocks merge readiness", () => {
  const raw = rawGhSnapshot({ reviewThreads: undefined });
  const normalized = normalizeSnapshot(raw);
  const verdict = evaluateGate(normalized, { armed: true });
  assert.equal(normalized.threads, null);
  assert.equal(verdict.verdict, "BLOCKED");
  assert.match(verdict.reasons.join(" "), /review.thread.*(missing|incomplete|unavailable)/i);
});

test("paginated or malformed review-thread evidence blocks merge readiness", () => {
  const partial = rawGhSnapshot({
    reviewThreads: { nodes: [], pageInfo: { hasNextPage: true } },
  });
  const invalid = rawGhSnapshot({
    reviewThreads: undefined,
    threads: { total: 0, unresolved: -1 },
  });
  for (const raw of [partial, invalid]) {
    const normalized = normalizeSnapshot(raw);
    const verdict = evaluateGate(normalized, { armed: true });
    assert.equal(verdict.verdict, "BLOCKED");
    assert.match(verdict.reasons.join(" "), /review.thread.*(missing|incomplete|unavailable)/i);
  }
});

test("normalizeSnapshot maps a raw gh pr view payload to the lib shape", () => {
  const normalized = normalizeSnapshot(rawGhSnapshot());
  assert.equal(normalized.headSha, HEAD_A);
  assert.deepEqual(
    normalized.checks.map((c) => c.name),
    REQUIRED_CHECKS,
  );
  assert.deepEqual(normalized.threads, { total: 0, unresolved: 0 });
  assert.deepEqual(normalized.files, ["app/package.json", "app/package-lock.json"]);
});

test("evaluateGate on a raw gh payload must be normalized first: unnormalized reads zero checks", () => {
  // The trap, pinned: without normalizeSnapshot, the four green required
  // checks are invisible and the verdict is BLOCKED on missing evidence.
  const raw = rawGhSnapshot();
  const unnormalized = evaluateGate(raw, { armed: true });
  assert.equal(unnormalized.verdict, "BLOCKED");
  assert.match(unnormalized.reasons.join(" "), /Required check evidence missing/);
  // The workflow's inline evaluators normalize first — same payload, ready.
  const normalized = evaluateGate(normalizeSnapshot(raw), { armed: true });
  assert.equal(normalized.verdict, "MERGE_READY");
});

test("repair attempts survive normalization: 3 attempts on a BEHIND raw payload escalates", () => {
  const raw = rawGhSnapshot({ mergeStateStatus: "BEHIND", attempts: 3 });
  const result = evaluateGate(normalizeSnapshot(raw), { armed: true });
  assert.equal(result.verdict, "BLOCKED_ESCALATED");
  assert.match(result.founderItems.join(" "), /repair attempts exhausted/);
});

test("missing review evidence survives normalization and fails closed (review-verdict)", () => {
  for (const reviews of [undefined, null, "bogus"]) {
    const raw = rawGhSnapshot();
    if (reviews === undefined) delete raw.reviews; else raw.reviews = reviews;
    const snapshot = normalizeSnapshot(raw);
    assert.equal(snapshot.reviews, null);
    assert.equal(evaluateGate(snapshot).verdict, "BLOCKED");
  }
  // Present-but-empty evidence still passes (zero mandatory approvals).
  assert.equal(evaluateGate(normalizeSnapshot(rawGhSnapshot())).verdict, "MERGE_READY");
});
