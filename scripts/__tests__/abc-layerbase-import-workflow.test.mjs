import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import yaml from "js-yaml";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const loadWorkflow = (name) => yaml.load(fs.readFileSync(path.join(root, ".github/workflows", name), "utf8"));
const stepsOf = (workflow, job) => workflow.jobs[job].steps;
const stepNamed = (workflow, job, name) => stepsOf(workflow, job).find((step) => step.name === name);

const WORKFLOW = "abc-layerbase-staging-import.yml";
const PREFLIGHT_STEP = "TLS verify-full preflight and bootstrap guard state";

test("Layerbase import preflight captures psql stderr into last_error instead of discarding it", () => {
  const workflow = loadWorkflow(WORKFLOW);
  const step = stepNamed(workflow, "preflight", PREFLIGHT_STEP);
  assert.ok(step, "preflight must keep the TLS verify-full step");
  // The probe must capture stderr (2>&1 into the command substitution) and
  // discard only stdout; the old form sent both streams to /dev/null.
  assert.match(step.run, /last_error="\$\(psql /);
  assert.match(step.run, /2>&1 >\/dev\/null/);
  assert.ok(!step.run.includes(">/dev/null 2>&1"), "preflight must not discard stderr");
});

test("Layerbase import preflight keeps the psql probe as the if condition", () => {
  const workflow = loadWorkflow(WORKFLOW);
  const step = stepNamed(workflow, "preflight", PREFLIGHT_STEP);
  assert.ok(step, "preflight must keep the TLS verify-full step");
  assert.match(step.run, /if last_error="\$\(psql "\$\{psql_url\}"/);
});

test("Layerbase import preflight prints the error only on the failure branch, redacted", () => {
  const workflow = loadWorkflow(WORKFLOW);
  const step = stepNamed(workflow, "preflight", PREFLIGHT_STEP);
  assert.ok(step, "preflight must keep the TLS verify-full step");
  const failureBranch = step.run.indexOf('if [[ "${connected}" != "yes" ]]');
  assert.ok(failureBranch >= 0, "preflight must keep the connected==no failure branch");
  const printAt = step.run.indexOf('printf \'%s\\n\' "${sanitized_error}"', failureBranch);
  assert.ok(printAt > failureBranch, "the error must be printed inside the failure branch");
  // Never print the raw captured error: libpq can echo a credential-bearing
  // token (e.g. an unescaped password) in a URI-parser error, and GitHub
  // secret masking does not guarantee masking of a password substring.
  assert.ok(!step.run.includes('printf \'%s\\n\' "${last_error}"'), "the raw error must never be printed");
  assert.ok(step.run.includes("sanitized_error"), "the printed error must be the sanitized one");
  assert.match(step.run, /url_password=/, "the password must be extracted from the URL for redaction");
  assert.match(step.run, /\$\{sanitized_error\/\/"\$\{url_password\}"\/\*\*\*\}/, "the password value must be replaced before printing");
  assert.match(step.run, /s#:\/\/\.\*@#:\/\/\*\*\*@#/, "any remaining userinfo must be stripped before printing");
});

test("Layerbase import preflight points libpq at the system roots for verify-full", () => {
  const workflow = loadWorkflow(WORKFLOW);
  const step = stepNamed(workflow, "preflight", PREFLIGHT_STEP);
  assert.ok(step, "preflight must keep the TLS verify-full step");
  // sslmode=verify-full needs a root CA file; the runner has none at
  // ~/.postgresql/root.crt (dry run 47523669380), so libpq must use the
  // system trusted roots. Verification stays full — sslmode is not weakened.
  assert.match(step.run, /sslrootcert=system/);
  assert.ok(!step.run.includes("sslmode=disable"), "preflight must not disable verification");
  assert.ok(!step.run.includes("sslmode=prefer"), "preflight must not fall back to prefer");
  assert.ok(!step.run.includes("sslmode=verify-ca"), "preflight must keep verify-full, not verify-ca");
  // Only append when the owner-placed URL does not already set one, so an
  // explicit sslrootcert in the secret is respected, not duplicated.
  assert.match(step.run, /\*sslrootcert=\*\)/);
});

test("Layerbase import every psql_url construction points libpq at the system roots", () => {
  const workflow = loadWorkflow(WORKFLOW);
  // #1320 pointed only the TLS-guard step at the system roots. The
  // headroom step and the two stored-counts steps built psql_url from
  // the bare secret, so dry run 47540474816 (main b5beab84) failed at
  // headroom with 'root certificate file
  // "/home/runner/.postgresql/root.crt" does not exist' — under
  // sslmode=verify-full libpq needs an explicit root source when the
  // runner has none. Every construction must append sslrootcert=system
  // (only when the owner-placed URL does not already set one).
  const constructions = [];
  for (const job of Object.keys(workflow.jobs)) {
    for (const step of stepsOf(workflow, job)) {
      if (step.run?.includes('psql_url="$(printf')) {
        constructions.push(`${job}/${step.name}`);
        assert.ok(step.run.includes("sslrootcert=system"), `${job}/${step.name} must point libpq at the system roots for verify-full`);
        assert.match(step.run, /\*sslrootcert=\*\)/, `${job}/${step.name} must respect an explicit sslrootcert in the secret`);
      }
    }
  }
  assert.ok(constructions.length >= 4, `expected at least 4 psql_url constructions, found ${constructions.length}: ${constructions.join(", ")}`);
});

test("Layerbase import preflight proves TLS client-side with psql conninfo", () => {
  const workflow = loadWorkflow(WORKFLOW);
  const step = stepNamed(workflow, "preflight", PREFLIGHT_STEP);
  assert.ok(step, "preflight must keep the TLS verify-full step");
  // ssl_is_used() is not a PostgreSQL function: dry run 47525197455 on
  // main 13945b8d failed the guard with "function ssl_is_used() does not
  // exist". The pg_stat_ssl replacement is no better behind the pooled
  // writer host: the view observes the pooler-to-server leg (plaintext),
  // so dry run 47532309899 on main b8863605 connected under
  // sslmode=verify-full yet raised "connection to the catalog database
  // is not TLS". psql's \conninfo reports the SSL status of its own
  // libpq connection, so it proves the client leg directly and is
  // pooler-proof.
  assert.ok(!step.run.includes("ssl_is_used()"), "preflight must not call the non-existent ssl_is_used()");
  assert.ok(!step.run.includes("pg_stat_ssl"), "preflight must not read pg_stat_ssl: behind the pooled host it sees the pooler leg, not the client leg");
  assert.match(step.run, /\\conninfo/, "preflight must ask psql for its own connection info");
  // psql 18 rewrote \conninfo as a table: it prints the row
  // `SSL Connection|true` (under -At) instead of the psql <=17 sentence
  // `SSL connection (protocol: ...)`. Grepping for the sentence fails
  // closed on every run against the runner's psql 18: dry run
  // 47535641518 on main 62e425b3 connected under sslmode=verify-full
  // yet raised "psql connection to the catalog database is not TLS".
  // The sentence stays as an accepted alternative for older clients.
  assert.ok(!step.run.includes("grep -q 'SSL connection'"), "preflight must not grep for the psql <=17 sentence: psql 18 prints a table row instead");
  assert.ok(step.run.includes("SSL Connection[[:space:]]*[|][[:space:]]*true"), "preflight must match the psql 18 \\conninfo table row (SSL Connection|true)");
  assert.ok(step.run.includes("SSL connection \\(protocol:"), "preflight must still accept the psql <=17 sentence as an alternative");
  // A psql failure and a plaintext connection must fail differently, and
  // the not-TLS branch must print the conninfo output: it carries no
  // credentials, and swallowing it cost a full round to diagnose
  // 47535641518.
  assert.match(step.run, /if ! conninfo="\$\(psql /, "a psql failure must fail with its own message, not the not-TLS message");
  assert.ok(step.run.includes('printf \'%s\\n\' "${conninfo}"'), "the not-TLS branch must print the conninfo output for diagnosis");
});

test("Layerbase import workflow jobs stay main-only", () => {
  const workflow = loadWorkflow(WORKFLOW);
  for (const job of ["preflight", "import", "resume"]) {
    assert.match(
      workflow.jobs[job].if ?? "",
      /github\.ref == 'refs\/heads\/main'/,
      `${job} must stay gated to main`,
    );
  }
});
