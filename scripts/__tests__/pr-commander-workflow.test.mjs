import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";

const workflow = fs.readFileSync(
  new URL("../../.github/workflows/pr-commander.yml", import.meta.url),
  "utf8"
);

// Regression tests for the CodeRabbit thread fixes on PR #964 (2026-11-10).
// The Commander workflow is YAML + inline shell, so these tests pin the
// exact contract lines the fixes establish; the behavior they protect is
// also simulated in docs (see the repair log for the live evidence).

test("evaluate uploads a per-PR verdict artifact (upload-artifact v4 forbids two jobs sharing one name)", () => {
  assert.match(workflow, /name: pr-commander-verdict-\$\{\{ matrix\.pr \}\}/);
  assert.doesNotMatch(workflow, /name: pr-commander-verdicts\b/);
  assert.doesNotMatch(workflow, /--name pr-commander-verdicts\b/);
});

test("report and act download verdicts by pattern, not by single shared name", () => {
  const downloads = workflow.match(/gh run download[^;\n]*--pattern 'pr-commander-verdict-\*'[^;\n]*/g);
  assert.ok(downloads, "expected pattern downloads");
  assert.equal(downloads.length, 2, "report job + act job");
});

test("attempt-count reads match both GraphQL and REST bot logins", () => {
  // `gh pr view --json comments` (GraphQL) reports the bot as
  // `github-actions`; the REST API reports `github-actions[bot]`.
  // Filtering on either alone misses the stored count and the per-head
  // cap can never trigger (verified live: coderabbitai vs
  // coderabbitai[bot] on the same comment).
  const reads = workflow.match(
    /gh pr view "\$PR_NUMBER" --repo "\$GITHUB_REPOSITORY" --json comments[\s\S]{0,200}?author\.login == "github-actions" or \.author\.login == "github-actions\[bot\]"/g
  );
  assert.ok(reads, "expected GraphQL reads matching both logins");
  assert.equal(reads.length, 1, "evaluate snapshot step");
  assert.match(
    workflow,
    /recorded_attempts\(\) \{[\s\S]*?select\(\.author\.login == "github-actions" or \.author\.login == "github-actions\[bot\]"\)/
  );
  // The REST lookup inside upsert_verdict_comment still uses the REST
  // login — that one is correct as-is.
  assert.match(
    workflow,
    /select\(\.user\.login == "github-actions\[bot\]" and \(\.body \| contains\("<!-- tradeos-pr-commander -->"\)\)\)/
  );
});

test("auto-merge is pinned to the validated head SHA (TOCTOU)", () => {
  assert.match(
    workflow,
    /gh pr merge --auto --squash --match-head-commit "\$head_sha" "\$pr" --repo "\$GITHUB_REPOSITORY"/
  );
});

test("repair attempt counter advances exactly once per attempt, on attempt start", () => {
  const increments = workflow.match(/attempts=\$\(\(attempts \+ 1\)\)/g);
  assert.ok(increments, "expected increments");
  // One increment site per repair path: the CodeQL on-demand dispatch,
  // the lint repair, the rebase dispatch, and the AI (Codex) invocation.
  // Each path advances the counter exactly once, at its attempt start,
  // and never again — so a single attempt is never double-counted.
  // File order is CodeQL, lint, rebase, AI (the security block precedes
  // the deterministic repair tier in the act loop).
  assert.equal(increments.length, 4, "exactly one increment site per repair path");
  // CodeQL path: increment only after a successful codeql-autofix dispatch.
  const codeqlDispatchAt = workflow.indexOf("gh workflow run codeql-autofix.yml");
  assert.ok(codeqlDispatchAt > -1, "expected a codeql-autofix dispatch");
  const codeqlIncrementAt = workflow.indexOf("attempts=$((attempts + 1))", codeqlDispatchAt);
  assert.ok(
    codeqlIncrementAt > codeqlDispatchAt,
    "CodeQL increment happens after a successful dispatch"
  );
  // Lint path: increment after checkout succeeds, before the fix runs.
  const lintIncrementAt = workflow.indexOf("attempts=$((attempts + 1))", codeqlIncrementAt + 1);
  const checkoutAt = workflow.indexOf('if gh pr checkout "$pr"');
  const lintFixAt = workflow.indexOf("npm run lint -- --fix");
  const pushAt = workflow.indexOf('git push origin "HEAD:');
  assert.ok(checkoutAt > -1 && lintFixAt > -1 && pushAt > -1);
  assert.ok(
    lintIncrementAt > checkoutAt && lintIncrementAt < lintFixAt,
    "lint increment happens after checkout succeeds, before the fix runs"
  );
  // Rebase path: increment only after a successful pr-maintenance dispatch.
  const dispatchAt = workflow.indexOf("gh workflow run pr-maintenance.yml");
  assert.ok(dispatchAt > -1, "expected a pr-maintenance dispatch");
  const rebaseIncrementAt = workflow.indexOf("attempts=$((attempts + 1))", dispatchAt);
  assert.ok(
    rebaseIncrementAt > dispatchAt,
    "rebase increment happens after a successful dispatch"
  );
  // AI path: the attempt is RESERVED before the Codex invocation
  // comment posts (fail-closed, same as the lint tier counting at
  // attempt start). It is the third and last increment site: it runs
  // after the rebase dispatch (a dispatched rebase skips the AI tier,
  // since the head is about to move), and nothing increments after it.
  const aiCommentPostAt = workflow.indexOf('$(cat ai-comment.md)');
  assert.ok(aiCommentPostAt > -1, "expected the AI invocation comment post");
  const aiIncrementAt = workflow.indexOf("attempts=$((attempts + 1))", rebaseIncrementAt + 1);
  assert.ok(aiIncrementAt > -1, "expected an AI invocation increment");
  assert.ok(
    aiIncrementAt < aiCommentPostAt,
    "AI increment (reservation) happens before the Codex invocation comment posts"
  );
  // The reservation upsert sits between the increment and the post: the
  // invocation posts only if the reservation write succeeds.
  const reservationUpsertAt = workflow.indexOf("upsert_verdict_comment", aiIncrementAt);
  assert.ok(
    reservationUpsertAt > aiIncrementAt && reservationUpsertAt < aiCommentPostAt,
    "reservation upsert happens after the increment, before the post"
  );
  // The live head is re-checked before the reservation, so a moved head
  // skips the invocation without consuming an attempt.
  const liveHeadAt = workflow.indexOf("live_head=$(gh pr view");
  assert.ok(liveHeadAt > -1, "expected a live head re-check");
  assert.ok(
    liveHeadAt < aiIncrementAt,
    "live head re-check happens before the reservation"
  );
  assert.equal(
    workflow.indexOf("attempts=$((attempts + 1))", aiIncrementAt + 1),
    -1,
    "no increment after the AI invocation"
  );
  // The AI invocation also advances its own once-per-head counter, via
  // the reservation variables (committed only when the reservation
  // write succeeds).
  assert.match(workflow, /reserved_ai=\$\(\(ai_invocations \+ 1\)\)/);
  assert.match(workflow, /ai_invocations=\$reserved_ai/);
});

test("CodeQL on-demand dispatch is bounded (wider exception, decision #18-A)", () => {
  // The armed `act` job dispatches codeql-autofix.yml on demand when a
  // REPAIRABLE PR carries a security reason. The dispatch is bounded three
  // ways: REPAIRABLE verdict only (same gate as the other repair tiers),
  // the shared per-head attempt cap, and at most one dispatch per
  // Commander run (codeql-autofix sweeps all open alerts repo-wide, so a
  // second dispatch in the same sweep would only re-queue the same sweep).
  // The scheduled run (every 2h) remains the fallback; nothing here
  // restructures codeql-autofix.yml as workflow_call.
  assert.match(
    workflow,
    /gh workflow run codeql-autofix\.yml --ref main --repo "\$GITHUB_REPOSITORY"/
  );
  assert.doesNotMatch(workflow, /codeql-autofix.*workflow_call|workflow_call.*codeql-autofix/);
  assert.match(
    workflow,
    /if \[ "\$fresh_verdict" = "REPAIRABLE" \] && \[ "\$attempts" -lt 3 \] && \[ "\$codeql_dispatched_this_run" != "true" \]; then/
  );
  // The once-per-run flag is initialized before the repair loop and set
  // only on a successful dispatch.
  const flagInitAt = workflow.indexOf('codeql_dispatched_this_run="false"');
  const repairLoopAt = workflow.indexOf("for file in verdicts/pr-*.json; do");
  assert.ok(flagInitAt > -1 && flagInitAt < repairLoopAt, "flag initialized before the repair loop");
  assert.match(workflow, /codeql_dispatched_this_run="true"/);
  const flagSetAt = workflow.indexOf('codeql_dispatched_this_run="true"');
  const dispatchAt = workflow.indexOf("gh workflow run codeql-autofix.yml");
  assert.ok(flagSetAt > dispatchAt, "flag is set after the dispatch succeeds");
  // A failed dispatch warns and falls back to the scheduled run; it must
  // not consume an attempt or set the flag.
  assert.match(workflow, /::warning::codeql-autofix dispatch failed for PR #\$pr; scheduled run still covers it\./);
  // The dispatch is scoped to the security-reason match, and the
  // exception comment records the widened scope.
  assert.match(workflow, /test\("CodeQL\|code scanning\|security"; "i"\)/);
  assert.match(workflow, /widened 2026-11-23 \(decision #18-A/);
  // The reason match must aggregate across all reasons: `jq -e
  // '.reasons[]? | test(...)'` exits on the LAST emitted boolean, so a
  // trailing non-security reason (e.g. an unresolved review thread
  // appended after the CodeQL reason) would silently skip the dispatch
  // despite the security finding. `any(...)` makes eligibility
  // order-independent. (Codex P2, PR #1041.) The same shape applies to
  // the Web-lint repair predicate in the same repair tier.
  assert.match(workflow, /any\(\.reasons\[\]\?; test\("CodeQL\|code scanning\|security"; "i"\)\)/);
  assert.doesNotMatch(workflow, /\.reasons\[\]\? \| test\("CodeQL\|code scanning\|security"/);
  assert.match(workflow, /any\(\.reasons\[\]\?; test\("Web lint and build"\)\)/);
  assert.doesNotMatch(workflow, /\.reasons\[\]\? \| test\("Web lint and build"\)/);
});

test("rebase dispatch guard reads merge state from the snapshot, not the verdict", () => {
  // evaluateGate returns { verdict, reasons, nextActions, founderItems,
  // headSha } — no `snapshot` field — so fresh-verdict.json has no
  // `.snapshot`. The rebase guard must read mergeStateStatus/baseRefName
  // from fresh.json (the build_snapshot payload), or the dispatch would
  // never fire. (CodeRabbit, PR #966.)
  assert.doesNotMatch(workflow, /\.snapshot\.mergeStateStatus/);
  assert.doesNotMatch(workflow, /\.snapshot\.baseRefName/);
  assert.match(
    workflow,
    /jq -r '\.mergeStateStatus' fresh\.json.*" = "BEHIND"/
  );
  assert.match(
    workflow,
    /jq -r '\.baseRefName' fresh\.json.*" = "main"/
  );
});

test("repair block failures skip only the current PR (set -e guards)", () => {
  assert.match(workflow, /if git diff --check && \(cd web && npm test/);
  assert.match(workflow, /if git push origin "HEAD:\$\(git branch --show-current\)"; then/);
  // No bare, unguarded fallible repair commands remain.
  const bareDiffCheck = workflow.match(/^ *git diff --check$/gm);
  assert.equal(bareDiffCheck, null, "git diff --check must be guarded");
  const barePush = workflow.match(/^ *git push origin "HEAD:/gm);
  assert.equal(barePush, null, "git push must be guarded");
  assert.match(workflow, /git switch main 2>\/dev\/null \|\| true/);
});

test("repair push uses an explicit CI-triggering credential and fails closed if none is installed", () => {
  // A real git push authenticated by GITHUB_TOKEN does not generate PR CI
  // workflow runs; the deterministic repair lane must not use that fallback.
  assert.match(
    workflow,
    /token: \$\{\{ secrets\.TRADEOS_PR_COMMANDER_PUSH_TOKEN \|\| github\.token \}\}/,
  );
  assert.match(
    workflow,
    /persist-credentials: \$\{\{ secrets\.TRADEOS_PR_COMMANDER_PUSH_TOKEN != '' \}\}/,
  );
  assert.match(
    workflow,
    /REPAIR_PUSH_TOKEN_AVAILABLE: \$\{\{ secrets\.TRADEOS_PR_COMMANDER_PUSH_TOKEN != '' \}\}/,
  );
  const guard = 'if [ "$fresh_verdict" = "REPAIRABLE" ] && [ "$attempts" -lt 3 ] && [ "$REPAIR_PUSH_TOKEN_AVAILABLE" = "true" ]; then';
  const guardIndex = workflow.indexOf(guard);
  const checkoutIndex = workflow.indexOf('if gh pr checkout "$pr"');
  const pushIndex = workflow.indexOf('git push origin "HEAD:');
  assert.ok(guardIndex !== -1 && checkoutIndex > guardIndex && pushIndex > checkoutIndex);
  assert.match(
    workflow,
    /Skipping deterministic repair push: no founder-provisioned CI-triggering credential/,
  );
});

test("stacked-base guard proceeds only when the base is actually MERGED", () => {
  // `gh pr merge --auto` returns as soon as auto-merge is enabled, not
  // when the merge completes, so membership in `merged` (auto-merge enabled
  // this run) is not proof the base merged. The guard must re-read
  // base_state from GitHub and proceed only on MERGED; a dependent whose
  // base is still open waits for the next run. (CodeRabbit, PR #967.)
  assert.doesNotMatch(workflow, /\*\\" \$base_pr \\"\*/);
  assert.doesNotMatch(workflow, /Base PR #\$base_pr merged in this run/);
  assert.match(
    workflow,
    /base_state=\$\(gh pr view "\$base_pr" --repo "\$GITHUB_REPOSITORY" --json state --jq \.state\)/
  );
  assert.match(workflow, /if \[ "\$base_state" = "MERGED" \]; then/);
  // The `merged` list is still kept for the repair-loop skip and the run
  // summary — only the base guard must not consult it.
  assert.match(workflow, /case " \$merged " in \*" \$pr "\*\) continue ;; esac/);
});

test("AI repair invocation is gated on the repair outcome flags and the lib eligibility", () => {
  // The AI tier runs only when the deterministic tier did not push and no
  // rebase was dispatched (either moves, or is about to move, the head).
  // Eligibility itself is enforced by the lib (isAiRepairEligible); the
  // workflow only invokes Codex when the lib writes ai-comment.md.
  assert.match(
    workflow,
    /if \[ "\$fresh_verdict" = "REPAIRABLE" \] && \[ "\$attempts" -lt 3 \] && \[ "\$repair_pushed" != "true" \] && \[ "\$rebase_dispatched" != "true" \]; then/
  );
  assert.match(workflow, /repair_pushed="true"/);
  assert.match(workflow, /rebase_dispatched="true"/);
  assert.match(
    workflow,
    /import \{ buildAiRepairComment, failedCheckNames, isAiRepairEligible, normalizeSnapshot \}/
  );
  assert.match(workflow, /fs\.writeFileSync\('ai-comment\.md', body\)/);
  assert.match(workflow, /if \[ -s ai-comment\.md \]; then/);
  // Fork PRs never get an AI invocation (same-repo only).
  assert.match(workflow, /PR #\$pr is from fork \$head_repo; no AI repair invocation\./);
});

test("verdict comment records the AI invocation count per head", () => {
  // The ai-repair marker rides in the verdict comment next to the
  // repair-attempts counter, so the once-per-head guard survives across
  // runs. Every upsert call site must pass the recorded count, or a
  // re-write would reset the marker to 0 and the guard would never hold.
  assert.match(workflow, /'ai-repair:' \+ verdict\.headSha \+ ':' \+ \(process\.env\.AI_INVOCATIONS_RECORDED \?\? '0'\)/);
  const upserts = workflow.match(/AI_INVOCATIONS_RECORDED="\$ai_invocations" upsert_verdict_comment/g);
  assert.ok(upserts, "expected AI_INVOCATIONS_RECORDED at upsert call sites");
  assert.equal(upserts.length, 5, "ready loop (3) + repair loop (2)");
  const reads = workflow.match(/ai_invocations=\$\(recorded_ai_invocations "\$pr" "\$head_sha"\)/g);
  assert.ok(reads, "expected recorded_ai_invocations reads");
  assert.equal(reads.length, 2, "ready loop + repair loop");
  assert.match(
    workflow,
    /recorded_ai_invocations\(\) \{[\s\S]*?grep -o "ai-repair:\$\{head_sha\}:\[0-9\]\*"/
  );
});

test("act step enforces exact \"true\" in the shell before any write", () => {
  // GitHub expression `==` compares strings case-insensitively, so the job
  // `if` cannot enforce the exact value — a variable set to `TRUE` would
  // pass it. The case-sensitive enforcement is a bash check at the top of
  // the "Apply verdicts" step, before any write, for both variables.
  // (CodeRabbit, PR #968. Corrects the PR #967 rebuttal that claimed the
  // job `if` was case-sensitive; it is not.)
  const applyStep = workflow.slice(workflow.indexOf("Apply verdicts in dependency order"));
  assert.match(
    applyStep,
    /TRADEOS_PR_COMMANDER_UNATTENDED_ENABLED: \$\{\{ vars\.TRADEOS_PR_COMMANDER_UNATTENDED_ENABLED \}\}/
  );
  assert.match(
    applyStep,
    /if \[ "\$TRADEOS_PR_COMMANDER_WRITE_ENABLED" != "true" \]; then/
  );
  assert.match(
    applyStep,
    /if \[ "\$GITHUB_EVENT_NAME" = "schedule" \] && \[ "\$TRADEOS_PR_COMMANDER_UNATTENDED_ENABLED" != "true" \]; then/
  );
  // The exact check must precede the first write (git config is the first
  // command after it; every gh/git-push write comes later in the step).
  const checkAt = applyStep.indexOf('if [ "$TRADEOS_PR_COMMANDER_WRITE_ENABLED" != "true" ]');
  const gitConfigAt = applyStep.indexOf('git config user.name');
  const firstMergeAt = applyStep.indexOf("gh pr merge");
  assert.ok(checkAt > -1 && gitConfigAt > checkAt && firstMergeAt > checkAt);
});

test("both exact-head snapshot builders carry the PR body (ADR-009 detection at armed re-evaluation)", () => {
  // Regression (2026-11-23, PR #1058 review): the evaluate job carried
  // `body` but the armed act job's build_snapshot() did not, so a migration
  // PR with a complete record passed dry-run as MERGE_READY and returned to
  // BLOCKED on the armed re-read, skipping auto-merge. Both snapshot
  // builders must request `body`.
  const snapshots = workflow.match(
    /number,isDraft,mergeStateStatus,mergeable,reviewDecision,headRefOid,baseRefName,headRefName,files,reviews,statusCheckRollup[^\n]*/g
  );
  assert.ok(snapshots, "expected exact-head snapshot field lists");
  assert.equal(snapshots.length, 2, "evaluate + act snapshot builders");
  for (const fields of snapshots) {
    assert.match(fields, /statusCheckRollup,body\b/);
  }
});

test("the CLI --pr snapshot requests the PR body too", () => {
  // Same defect class as the act job: scripts/pr-commander.mjs --pr built
  // its snapshot without `body`, so normalizeSnapshot could never detect
  // an ADR-009 record from a live --pr evaluation.
  const cli = fs.readFileSync(
    new URL("../../scripts/pr-commander.mjs", import.meta.url),
    "utf8"
  );
  assert.match(cli, /"statusCheckRollup", "body",/);
});

test("aggregate step copies every sibling module pr-commander-lib imports", () => {
  // aggregate.mjs runs from $RUNNER_TEMP and imports the copied library;
  // a sibling import missing from the copy (review-verdict.mjs, added by
  // #1835) fails every PR with ERR_MODULE_NOT_FOUND.
  const lib = fs.readFileSync(
    new URL("../../scripts/pr-commander-lib.mjs", import.meta.url),
    "utf8"
  );
  const siblings = [...lib.matchAll(/from\s+"\.\/([\w.-]+\.mjs)"/g)].map(
    (m) => m[1]
  );
  assert.ok(siblings.length > 0, "expected sibling imports in the library");
  const copy = workflow.match(/cp scripts\/pr-commander-lib\.mjs[^\n]*/);
  assert.ok(copy, "expected the aggregate library copy line");
  for (const sibling of siblings) {
    assert.ok(
      copy[0].includes(`scripts/${sibling}`),
      `aggregate copy must include scripts/${sibling}`
    );
  }
});
