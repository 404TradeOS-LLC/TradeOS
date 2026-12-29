import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

// Contract coverage for the Athena staging test-alert proof lane
// (Dec 17, 2026 packet follow-up): the secret-rotation staging-env
// sync target and the dispatch-only caller workflow. Static assertions
// only — no secret values exist in these files by design.

const rotation = fs.readFileSync(".github/workflows/secret-rotation.yml", "utf8");
const caller = fs.readFileSync(".github/workflows/athena-staging-test-alert.yml", "utf8");
const runbook = fs.readFileSync("docs/SECRET_ROTATION_RUNBOOK.md", "utf8");

test("secret-rotation offers the staging-env sync target and keeps repo-sync refusal", () => {
  assert.match(rotation, /- vercel-preview-staging\+github-staging-env/);
  assert.match(rotation, /"vercel-preview-staging\+github-staging-env"/);
  // Staging value must never sync into the repo secret (production dispatch).
  assert.match(rotation, /CRON_SECRET staging value must never sync to the GitHub repo secret/);
  assert.match(rotation, /vercel-preview-staging\+github-repo/);
  // New target is CRON_SECRET-only.
  assert.match(
    rotation,
    /target == "vercel-preview-staging\+github-staging-env" and name != "CRON_SECRET"/,
  );
  // Sealing key stays Vercel-only across every GitHub target shape.
  assert.match(rotation, /\{"EMAIL_OUTBOX_SEALING_KEY", "TOTP_SECRET_ENCRYPTION_KEY", "TOTP_SECRET_ENCRYPTION_KEY_NEXT"\}/);
  assert.match(rotation, /is Vercel-only; staging and production values must stay distinct/);
});

test("secret-rotation preflights staging environment-secret write before rotating", () => {
  const preflight = rotation.indexOf('"gh", "secret", "set", preflight_name, "--env", "staging"');
  const generate = rotation.indexOf("raw = pysecrets.token_bytes(32)");
  assert.ok(preflight > -1, "staging preflight dummy write present");
  assert.ok(generate > -1, "generation present");
  assert.ok(preflight < generate, "preflight runs before any value is generated/rotated");
  assert.match(rotation, /"gh", "secret", "delete", preflight_name, "--env", "staging"/);
  assert.match(rotation, /nothing was rotated/);
});

test("secret-rotation stores staging CRON_SECRET as environment secret via stdin, names-only verify", () => {
  assert.match(rotation, /\["gh", "secret", "set", name, "--env", "staging", "--repo", repo\]/);
  assert.match(rotation, /input=value\.encode\(\)/);
  assert.match(rotation, /environments\/staging\/secrets\?per_page=100/);
  assert.match(rotation, /GitHub staging environment secret \{name\}/);
});

test("caller is dispatch-only, main-only, staging-environment, confirmation-gated", () => {
  assert.match(caller, /workflow_dispatch:/);
  assert.doesNotMatch(caller, /^\s+schedule:/m);
  assert.match(caller, /if: github\.ref == 'refs\/heads\/main'/);
  assert.match(caller, /environment: staging/);
  assert.match(caller, /SEND_ATHENA_TEST_ALERT/);
  assert.match(caller, /CRON_SECRET: \$\{\{ secrets\.CRON_SECRET \}\}/);
});

test("caller hardcodes the staging target and fails closed on any other host", () => {
  assert.match(
    caller,
    /TARGET_URL = "https:\/\/tradeos-costbook-git-staging-billykshowalters\.vercel\.app\/api\/cron\/athena-observability-alerts\?test=true"/,
  );
  assert.match(caller, /refusing non-staging target host/);
  assert.doesNotMatch(caller, /api\.404tradeos\.com/);
  // Exactly-one-sent assertion; counts/status only, never the raw body.
  assert.match(caller, /emailed != 1/);
  assert.doesNotMatch(caller, /print\(raw\)/);
});

test("runbook documents the staging-env sync and test-alert dispatch", () => {
  assert.match(runbook, /vercel-preview-staging\+github-staging-env/);
  assert.match(runbook, /athena-staging-test-alert\.yml/);
  assert.match(runbook, /SEND_ATHENA_TEST_ALERT/);
});
