import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import yaml from "js-yaml";
import {
  COUNT_TABLES,
  classifyPsqlStderr,
  cleanPgEnv,
  classifyRestoreStderr,
  compareCounts,
  freshnessReport,
  retentionPlan,
  runSnapshotDump,
  selectRestorePrefix,
  validateDatabaseIdentity,
} from "../backup-nightly-verify.mjs";

// Regression coverage for the five CodeRabbit findings on PR #1667
// (backup-nightly workflow): DB identity, completion-marker restore
// selection, restore diagnostics out of logs, no incomplete-restore
// acceptance, and --row-paths to the storage planner.

const STAGING_REF = "qfbgdkbamfaasmtjfyru";
const PRODUCTION_REF = "kssaceuetdjwfqnbzhly";
const poolerUrl = (ref, port = 5432) =>
  `postgresql://postgres.${ref}:placeholder@aws-0-us-east-2.pooler.supabase.com:${port}/postgres`;
const directUrl = (ref) => `postgresql://postgres:placeholder@db.${ref}.supabase.co:5432/postgres`;

// --- Finding 1: database identity -----------------------------------

test("identity: matching session-pooler and direct URLs pass", () => {
  assert.equal(validateDatabaseIdentity(poolerUrl(STAGING_REF), STAGING_REF, {}).ok, true);
  assert.equal(validateDatabaseIdentity(directUrl(PRODUCTION_REF), PRODUCTION_REF, {}).ok, true);
});

test("identity: production DB URL under staging target is refused (the finding)", () => {
  const result = validateDatabaseIdentity(poolerUrl(PRODUCTION_REF), STAGING_REF, {});
  assert.equal(result.ok, false);
  assert.match(result.reason, new RegExp(STAGING_REF));
  assert.ok(!result.reason.includes("placeholder"), "reason must never echo the URL/password");
});

test("identity: unparseable, absent, transaction-pooler, and override URLs fail closed", () => {
  assert.equal(validateDatabaseIdentity("not a url", STAGING_REF, {}).ok, false);
  assert.equal(validateDatabaseIdentity("", STAGING_REF, {}).ok, false);
  assert.equal(validateDatabaseIdentity(undefined, STAGING_REF, {}).ok, false);
  // Transaction pooler breaks pg_dump/snapshot export: refused up front.
  assert.equal(validateDatabaseIdentity(poolerUrl(STAGING_REF, 6543), STAGING_REF, {}).ok, false);
  // Query parameters that could redirect the effective connection.
  assert.equal(
    validateDatabaseIdentity(`${poolerUrl(STAGING_REF)}?host=db.${PRODUCTION_REF}.supabase.co`, STAGING_REF, {}).ok,
    false,
  );
  assert.equal(validateDatabaseIdentity(`${poolerUrl(STAGING_REF)}?schema=public`, STAGING_REF, {}).ok, false);
  assert.equal(validateDatabaseIdentity(`${poolerUrl(STAGING_REF)}?sslmode=disable`, STAGING_REF, {}).ok, false);
  assert.equal(validateDatabaseIdentity(`${poolerUrl(STAGING_REF)}?sslmode=require`, STAGING_REF, {}).ok, true);
  // PG* environment overrides could redirect libpq away from the URL.
  assert.equal(validateDatabaseIdentity(poolerUrl(STAGING_REF), STAGING_REF, { PGHOST: "elsewhere" }).ok, false);
  assert.equal(validateDatabaseIdentity(poolerUrl(STAGING_REF), "not-a-ref", {}).ok, false);
});

// --- Finding 2: completion-marker selection --------------------------

const listing = (prefix, files) => files.map((f) => `${prefix}/${f}`);
const ALL_FILES = ["db.dump.age", "storage-export.tar.age", "counts.json.age", "MANIFEST.sha256"];

test("selection: newest complete prefix wins, incomplete newest is skipped", () => {
  const lines = [
    ...listing("staging/2026/12/26/030000", ALL_FILES),
    // Interrupted upload: newest prefix, marker never published.
    ...listing("staging/2026/12/27/030000", ["db.dump.age", "storage-export.tar.age"]),
    // Marker present but an object missing is still incomplete.
    ...listing("staging/2026/12/27/040000", ["db.dump.age", "counts.json.age", "MANIFEST.sha256"]),
    ...listing("production/2026/12/28/030000", ALL_FILES),
  ];
  assert.equal(selectRestorePrefix(lines, "staging"), "staging/2026/12/26/030000");
  assert.equal(selectRestorePrefix(lines, "production"), "production/2026/12/28/030000");
});

test("selection: no complete prefix (incl. pre-marker backups) selects nothing", () => {
  assert.equal(selectRestorePrefix([], "staging"), null);
  // Pre-protocol backup: manifest + both objects but no counts object.
  const legacy = listing("staging/2026/12/20/030000", [
    "db.dump.age", "storage-export.tar.age", "MANIFEST.sha256",
  ]);
  assert.equal(selectRestorePrefix(legacy, "staging"), null);
  assert.equal(selectRestorePrefix(listing("staging/2026/12/20/030000", ALL_FILES), "bogus"), null);
});

// --- Findings 3+4: restore classification ----------------------------

test("classify: clean restore and permitted extension/role errors pass", () => {
  assert.equal(classifyRestoreStderr("", 0).ok, true);
  const permitted = [
    'pg_restore: error: could not execute query: ERROR:  extension "pg_graphql" is not available',
    "Command was: CREATE EXTENSION IF NOT EXISTS pg_graphql WITH SCHEMA graphql;",
    'pg_restore: error: could not execute query: ERROR:  role "authenticated" does not exist',
    "Command was: CREATE POLICY p ON public.customers TO authenticated USING (true);",
    'pg_restore: error: could not execute query: ERROR:  schema "vault" does not exist',
    "pg_restore: warning: errors ignored on restore: 3",
  ].join("\n");
  const result = classifyRestoreStderr(permitted, 1);
  assert.equal(result.ok, true);
  assert.equal(result.permitted, 3);
  assert.equal(result.fatal, 0);
});

test("classify: data errors are fatal even with DETAIL row values present", () => {
  const copyFailure = [
    "pg_restore: error: could not execute query: ERROR:  duplicate key value violates unique constraint \"customers_pkey\"",
    "DETAIL:  Key (id)=(00000000-0000-0000-0000-000000000001) already exists.",
    "CONTEXT:  COPY customers, line 1",
    "Command was: COPY public.customers (id) FROM stdin;",
    "pg_restore: warning: errors ignored on restore: 1",
  ].join("\n");
  const result = classifyRestoreStderr(copyFailure, 1);
  assert.equal(result.ok, false);
  assert.equal(result.fatal, 1);
  // The classifier returns counts/categories only, never line text.
  assert.ok(!JSON.stringify(result).includes("00000000"));
});

test("classify: missing public table, unexplained exit, and garbage output fail", () => {
  assert.equal(
    classifyRestoreStderr('ERROR:  relation "public.customers" does not exist', 1).ok,
    false,
  );
  assert.equal(classifyRestoreStderr("", 1).ok, false, "non-zero exit with no recognized errors");
  assert.equal(classifyRestoreStderr("something unexpected", 0).ok, false);
  assert.equal(classifyRestoreStderr("", null).ok, false);
});

// --- Finding 4: exact count comparison -------------------------------

const counts = (overrides = {}) => ({
  "public.customers": 3,
  "public.projects": 5,
  "public.invoices": 2,
  "storage.objects": 7,
  ...overrides,
});

test("counts: exact match passes, including genuine zeros", () => {
  const zeros = Object.fromEntries(COUNT_TABLES.map((t) => [t, 0]));
  assert.equal(compareCounts({ counts: zeros }, zeros).ok, true);
  assert.equal(compareCounts({ counts: counts() }, counts()).ok, true);
});

test("counts: empty restore against recorded rows fails (the finding)", () => {
  const zeros = Object.fromEntries(COUNT_TABLES.map((t) => [t, 0]));
  const result = compareCounts({ counts: counts() }, zeros);
  assert.equal(result.ok, false);
  assert.equal(result.mismatches.length, 4);
});

test("counts: missing tables and non-integer counts fail closed", () => {
  assert.equal(compareCounts({ counts: counts() }, { "public.customers": 3 }).ok, false);
  assert.equal(compareCounts({ counts: counts() }, counts({ "public.projects": "5" })).ok, false);
  assert.equal(compareCounts(null, counts()).ok, false);
});

// --- Finding 4: snapshot dump protocol (fake psql/pg_dump) -----------

function fakeBinaries(t, { pgDumpFails = false, psqlDies = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "backup-nightly-verify-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const psql = path.join(dir, "psql");
  const pgDump = path.join(dir, "pg_dump");
  const snapshotRecord = path.join(dir, "pg-dump-args.txt");
  fs.writeFileSync(
    psql,
    psqlDies
      ? "#!/bin/sh\nexit 3\n"
      : [
          "#!/bin/sh",
          "while IFS= read -r line; do",
          '  case "$line" in',
          "    *pg_export_snapshot*) echo '00000003-0000001B-1' ;;",
          "    *json_build_object*) echo '{\"public.customers\":3,\"public.projects\":5,\"public.invoices\":2,\"storage.objects\":7}' ;;",
          "    *__BACKUP_SNAPSHOT_SENTINEL__*) echo '__BACKUP_SNAPSHOT_SENTINEL__' ;;",
          "    '\\\\q') exit 0 ;;",
          "  esac",
          "done",
          "",
        ].join("\n"),
    { mode: 0o755 },
  );
  fs.writeFileSync(
    pgDump,
    pgDumpFails
      ? "#!/bin/sh\necho 'DETAIL: secret row value' >&2\nexit 1\n"
      : [
          "#!/bin/sh",
          `printf '%s\\n' "$@" > '${snapshotRecord}'`,
          'for arg in "$@"; do case "$arg" in --file=*) printf "dump-bytes" > "${arg#--file=}" ;; esac; done',
          "",
        ].join("\n"),
    { mode: 0o755 },
  );
  return { dir, psql, pgDump, snapshotRecord };
}

test("snapshot-dump: counts and dump come from one exported snapshot", async (t) => {
  const { dir, psql, pgDump, snapshotRecord } = fakeBinaries(t);
  const dumpOut = path.join(dir, "db.dump");
  const countsOut = path.join(dir, "counts.json");
  const result = await runSnapshotDump({
    databaseUrl: poolerUrl(STAGING_REF),
    expectedRef: STAGING_REF,
    dumpOut,
    countsOut,
    env: {},
    psqlBin: psql,
    pgDumpBin: pgDump,
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.counts, counts());
  const record = JSON.parse(fs.readFileSync(countsOut, "utf8"));
  assert.equal(record.sourceRef, STAGING_REF);
  assert.deepEqual(record.counts, counts());
  assert.equal(fs.statSync(countsOut).mode & 0o777, 0o600);
  assert.match(fs.readFileSync(snapshotRecord, "utf8"), /--snapshot=00000003-0000001B-1/);
});

test("snapshot-dump: mismatched identity never spawns a connection", async (t) => {
  const { dir, psql, pgDump } = fakeBinaries(t);
  const result = await runSnapshotDump({
    databaseUrl: poolerUrl(PRODUCTION_REF),
    expectedRef: STAGING_REF,
    dumpOut: path.join(dir, "db.dump"),
    countsOut: path.join(dir, "counts.json"),
    env: {},
    psqlBin: psql,
    pgDumpBin: pgDump,
  });
  assert.equal(result.ok, false);
  assert.equal(result.blocked, true);
  assert.equal(fs.existsSync(path.join(dir, "db.dump")), false);
});

test("snapshot-dump: pg_dump failure removes partial dump, withholds diagnostics", async (t) => {
  const { dir, psql, pgDump } = fakeBinaries(t, { pgDumpFails: true });
  const result = await runSnapshotDump({
    databaseUrl: poolerUrl(STAGING_REF),
    expectedRef: STAGING_REF,
    dumpOut: path.join(dir, "db.dump"),
    countsOut: path.join(dir, "counts.json"),
    env: {},
    psqlBin: psql,
    pgDumpBin: pgDump,
  });
  assert.equal(result.ok, false);
  assert.ok(!result.reason.includes("secret row value"));
  assert.equal(fs.existsSync(path.join(dir, "counts.json")), false);
});

test("snapshot-dump: psql session death fails closed", async (t) => {
  const { dir, psql, pgDump } = fakeBinaries(t, { psqlDies: true });
  const result = await runSnapshotDump({
    databaseUrl: poolerUrl(STAGING_REF),
    expectedRef: STAGING_REF,
    dumpOut: path.join(dir, "db.dump"),
    countsOut: path.join(dir, "counts.json"),
    env: {},
    psqlBin: psql,
    pgDumpBin: pgDump,
    queryTimeoutMs: 5000,
  });
  assert.equal(result.ok, false);
});

// --- D4: freshness watchdog + retention planning ---------------------

const completeListing = (target, stamps) =>
  stamps.flatMap((stamp) =>
    ["db.dump.age", "storage-export.tar.age", "counts.json.age", "MANIFEST.sha256"].map(
      (file) => `${target}/${stamp}/${file}`,
    ),
  );
// 2026-12-29 is a Tuesday; the nightly cron stamps ~06:17 UTC.
const NOW = new Date("2026-12-29T08:47:00Z");

test("freshness: newest complete within 26h passes, older fails", () => {
  const fresh = freshnessReport(
    completeListing("production", ["2026/12/28/061700", "2026/12/29/061700"]),
    "production",
    { now: NOW },
  );
  assert.equal(fresh.ok, true);
  assert.equal(fresh.newestCompletePrefix, "production/2026/12/29/061700");

  const stale = freshnessReport(
    completeListing("production", ["2026/12/27/061700"]),
    "production",
    { now: NOW },
  );
  assert.equal(stale.ok, false);
  assert.match(stale.reason, /50\.5h old/);
});

test("freshness: incomplete newest prefix does not count as a backup", () => {
  const listing = [
    ...completeListing("staging", ["2026/12/26/061700"]),
    "staging/2026/12/29/061700/db.dump.age", // interrupted upload
  ];
  const report = freshnessReport(listing, "staging", { now: NOW });
  assert.equal(report.ok, false);
  assert.equal(report.newestCompletePrefix, "staging/2026/12/26/061700");
  assert.equal(freshnessReport([], "staging", { now: NOW }).ok, false);
  assert.equal(freshnessReport([], "bogus", { now: NOW }).ok, false);
});

test("freshness: future-dated newest complete backup is rejected, skew tolerated", () => {
  const future = freshnessReport(
    completeListing("production", ["2026/12/29/061700", "2027/01/01/061700"]),
    "production",
    { now: NOW },
  );
  assert.equal(future.ok, false);
  assert.match(future.reason, /future-dated/);
  // Within the 5 min clock-skew tolerance still counts as fresh.
  const skewed = freshnessReport(
    completeListing("production", ["2026/12/29/085000"]),
    "production",
    { now: NOW },
  );
  assert.equal(skewed.ok, true);
});

test("retention: keeps daily window + weekly tail + newest, deletes the rest", () => {
  // Daily backups Dec 1..29; keep-daily 7 (Dec 23..29), keep-weekly 4
  // (weeks of Dec 7, 14, 21, 28 -> newest per week Dec 13, 20, 27, 29).
  const stamps = Array.from({ length: 29 }, (_, i) =>
    `2026/12/${String(i + 1).padStart(2, "0")}/061700`);
  const plan = retentionPlan(completeListing("production", stamps), "production", {
    keepDaily: 7, keepWeekly: 4, now: NOW,
  });
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.keep, [
    "production/2026/12/13/061700",
    "production/2026/12/20/061700",
    "production/2026/12/23/061700",
    "production/2026/12/24/061700",
    "production/2026/12/25/061700",
    "production/2026/12/26/061700",
    "production/2026/12/27/061700",
    "production/2026/12/28/061700",
    "production/2026/12/29/061700",
  ]);
  assert.equal(plan.delete.length, 20);
  assert.ok(!plan.delete.includes("production/2026/12/29/061700"));
});

test("retention: never deletes newest complete, <26h, future, or recent incomplete", () => {
  const listing = [
    ...completeListing("staging", ["2026/11/10/061700"]), // newest complete: always kept
    "staging/2026/12/28/120000/db.dump.age", // incomplete, ~21h old
    "staging/2026/12/30/061700/db.dump.age", // future stamp
    "staging/2026/11/02/061700/db.dump.age", // incomplete, old, newer complete exists
    "staging/2026/11/20/061700/db.dump.age", // incomplete newer than newest complete: kept
  ];
  const plan = retentionPlan(listing, "staging", { keepDaily: 3, keepWeekly: 1, now: NOW });
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.delete, ["staging/2026/11/02/061700"]);
});

test("retention: fail-closed on no complete backup, bad args, over-cap plan", () => {
  assert.equal(
    retentionPlan(["staging/2026/12/01/061700/db.dump.age"], "staging",
      { keepDaily: 7, keepWeekly: 4, now: NOW }).ok,
    false,
  );
  const stamps = Array.from({ length: 29 }, (_, i) =>
    `2026/12/${String(i + 1).padStart(2, "0")}/061700`);
  const overCap = retentionPlan(completeListing("production", stamps), "production", {
    keepDaily: 7, keepWeekly: 4, maxDelete: 5, now: NOW,
  });
  assert.equal(overCap.ok, false);
  assert.deepEqual(overCap.delete, []);
  assert.equal(
    retentionPlan(completeListing("production", stamps), "production",
      { keepDaily: Number(undefined), keepWeekly: 4, now: NOW }).ok,
    false,
  );
});

// --- Workflow structure (both job copies, no drift) ------------------

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const workflow = yaml.load(
  fs.readFileSync(path.join(root, ".github/workflows/backup-nightly.yml"), "utf8"),
);
const runText = (job) => workflow.jobs[job].steps.map((s) => s.run ?? "").join("\n");

test("workflow: nightly schedule + watchdog cron + dispatch", () => {
  assert.deepEqual(Object.keys(workflow.on).sort(), ["schedule", "workflow_dispatch"]);
  assert.deepEqual(
    workflow.on.schedule.map((entry) => entry.cron),
    ["17 6 * * *", "47 8 * * *", "47 14 * * *"],
  );
  // Scheduled runs execute both targets; dispatch keeps target/mode.
  for (const job of ["backup-staging", "backup-production"]) {
    assert.match(workflow.jobs[job].if, /github\.event\.schedule == '17 6 \* \* \*'/, job);
    assert.equal(workflow.jobs[job].env.MODE, "${{ inputs.mode || 'execute' }}", job);
  }
  assert.match(workflow.jobs["freshness-watchdog"].if, /'47 8 \* \* \*'/);
  // Second watchdog check closes the one-night-gap hole.
  assert.match(workflow.jobs["freshness-watchdog"].if, /'47 14 \* \* \*'/);
  // Concurrency is scoped per run class: an approval-waiting drill
  // must not block scheduled backups/watchdog, nor a watchdog a
  // queued backup.
  assert.match(workflow.concurrency.group, /'drill'/);
  assert.match(workflow.concurrency.group, /'watchdog'/);
  assert.match(workflow.concurrency.group, /'backup'/);
  assert.equal(workflow.concurrency["cancel-in-progress"], false);
  // Dark-merge gate: every scheduled job requires the repo variable,
  // so merging before Billy's R2/secret clicks + green drill runs
  // nothing on schedule; manual dispatch stays available for the drill.
  for (const job of [
    "backup-staging", "backup-production",
    "alert-on-scheduled-failure", "freshness-watchdog",
  ]) {
    assert.match(
      workflow.jobs[job].if,
      /vars\.BACKUP_NIGHTLY_ENABLED == 'true'/,
      `${job}: schedule gate missing`,
    );
  }
  for (const job of ["backup-staging", "backup-production"]) {
    assert.match(workflow.jobs[job].if, /workflow_dispatch/, job);
  }
  // Watchdog declares no environment, so the R2 values it reads must
  // be repo secrets (header + runbook say so); an environment here
  // would pend it on a reviewer click.
  assert.equal(workflow.jobs["freshness-watchdog"].environment, undefined);
  // Drill jobs stay dispatch-only (inputs are empty on schedule).
  for (const job of ["restore-verify-staging", "restore-verify-production"]) {
    assert.match(workflow.jobs[job].if, /inputs\.mode == 'restore-verify'/, job);
  }
});

test("workflow: production backup uses reviewer-free backup-production env, drill stays gated", () => {
  // The `production` environment requires a reviewer click a nightly
  // schedule cannot get; the read-only backup job moves to
  // `backup-production` (main-only branch policy, no reviewers),
  // while the decrypting drill keeps the gated environment.
  assert.equal(workflow.jobs["backup-production"].environment, "backup-production");
  assert.equal(workflow.jobs["restore-verify-production"].environment, "production");
  assert.equal(workflow.jobs["backup-staging"].environment, "staging");
});

test("workflow: pg_dump client pinned to 17 in all four jobs (D3)", () => {
  for (const job of [
    "backup-staging", "backup-production",
    "restore-verify-staging", "restore-verify-production",
  ]) {
    const text = runText(job);
    assert.ok(text.includes("postgresql-client-17"), `${job}: PGDG pin missing`);
    assert.ok(
      !/apt-get install -y -qq age rclone postgresql-client\s*$/m.test(text),
      `${job}: unpinned distro postgresql-client is back`,
    );
    assert.ok(text.includes("pg_dump is not major 17"), `${job}: major assertion missing`);
    // Bare pg_dump is a pg_wrapper link to the default cluster's
    // client; the pin must call the 17 binary by explicit path and
    // prepend it to PATH for later steps.
    assert.ok(text.includes('pg17_bin=/usr/lib/postgresql/17/bin'), `${job}: explicit PG17 path missing`);
    assert.ok(text.includes('"$pg17_bin/pg_dump" --version'), `${job}: explicit pg_dump call missing`);
    assert.ok(text.includes('echo "$pg17_bin" >> "$GITHUB_PATH"'), `${job}: GITHUB_PATH prepend missing`);
    assert.ok(!/^\s*pg_dump --version/m.test(text), `${job}: bare pg_dump --version is back`);
  }
});

test("workflow: retention prune + watchdog + failure alert wired (D4)", () => {
  for (const job of ["backup-staging", "backup-production"]) {
    const text = runText(job);
    assert.ok(text.includes("retention-plan"), `${job}: retention planner missing`);
    assert.ok(text.includes('rclone purge "r2:$BACKUP_R2_BUCKET/$prefix"'), job);
    // Prune is execute-only and after the marker upload.
    const pruneAt = text.indexOf("retention-plan");
    assert.ok(pruneAt > text.indexOf('copyto "$work/MANIFEST.sha256"'), job);
  }
  const watchdog = runText("freshness-watchdog");
  assert.ok(watchdog.includes("freshness-report"), "watchdog freshness check missing");
  assert.ok(watchdog.includes("--max-age-hours 26"), "watchdog 26h limit missing");
  // A bucket-listing failure must reach the alert issue, not die
  // on set -e before it.
  assert.ok(
    watchdog.includes('if ! rclone lsf "r2:$BACKUP_R2_BUCKET/"'),
    "watchdog listing failure is not captured for the alert",
  );
  assert.ok(watchdog.includes("freshness could not be checked"));
  // Bucket size is best-effort everywhere: a size failure must not
  // fail a completed backup or suppress the stale-backup alert.
  for (const job of ["backup-staging", "backup-production", "freshness-watchdog"]) {
    const text = runText(job);
    assert.ok(text.includes('bytes="unavailable"'), `${job}: best-effort bucket size missing`);
    assert.ok(
      !text.includes('bytes="$(rclone size'),
      `${job}: unguarded rclone size assignment is back`,
    );
  }
  assert.equal(workflow.jobs["freshness-watchdog"].permissions.issues, "write");
  const alert = workflow.jobs["alert-on-scheduled-failure"];
  assert.deepEqual(alert.needs, ["backup-staging", "backup-production"]);
  assert.equal(alert.permissions.issues, "write");
  assert.ok(runText("alert-on-scheduled-failure").includes("gh issue create"));
});

test("workflow: both backup jobs validate DB identity before pg_isready/dump", () => {
  for (const job of ["backup-staging", "backup-production"]) {
    const steps = workflow.jobs[job].steps;
    const identityAt = steps.findIndex((s) => (s.run ?? "").includes("validate-db-identity"));
    const dryRunAt = steps.findIndex((s) => (s.run ?? "").includes("pg_isready --dbname"));
    const executeAt = steps.findIndex((s) => (s.run ?? "").includes("snapshot-dump"));
    assert.ok(identityAt >= 0 && dryRunAt > identityAt && executeAt > identityAt, job);
    assert.ok(!runText(job).includes("pg_dump --format"), `${job}: raw pg_dump bypasses snapshot counts`);
  }
});

test("workflow: manifest marker uploads last in both execute jobs", () => {
  for (const job of ["backup-staging", "backup-production"]) {
    const text = runText(job);
    const dbAt = text.indexOf('copyto "$work/db.dump.age"');
    const storageAt = text.indexOf('copyto "$work/storage-export.tar.age"');
    const countsAt = text.indexOf('copyto "$work/counts.json.age"');
    const markerAt = text.indexOf('copyto "$work/MANIFEST.sha256"');
    assert.ok(dbAt >= 0 && storageAt > dbAt && countsAt > storageAt && markerAt > countsAt, job);
    assert.ok(!text.includes('rclone copy "$work" "$prefix"'), `${job}: batch upload defeats the marker`);
  }
});

test("workflow: both drill jobs select complete prefix, classify restore, compare counts, pass row-paths", () => {
  for (const job of ["restore-verify-staging", "restore-verify-production"]) {
    const text = runText(job);
    assert.ok(text.includes("select-restore-prefix"), job);
    // #1731 late-bot P2: lsf paths are relative to the listed root and
    // the selector requires the "<target>/..." prefix, so the listing
    // must start at the bucket root — listing inside $TARGET/ strips
    // the prefix and the selector rejects every entry.
    assert.ok(
      text.includes('rclone lsf "r2:$BACKUP_R2_BUCKET/" --recursive --files-only'),
      `${job}: restore listing must start at the bucket root`,
    );
    assert.ok(
      !text.includes('rclone lsf "r2:$BACKUP_R2_BUCKET/$TARGET/"'),
      `${job}: listing inside $TARGET/ strips the prefix the selector requires`,
    );
    assert.ok(text.includes('2>"$work/pg-restore.stderr"'), `${job}: pg_restore stderr must be captured`);
    assert.ok(text.includes("classify-restore"), job);
    assert.ok(text.includes("compare-counts"), job);
    assert.ok(text.includes('--row-paths "$work/row-paths.json"'), job);
    assert.ok(text.includes("row-paths-sql"), job);
    assert.ok(!/pg_restore[^\n]*\|\| true/.test(text), `${job}: blanket || true accepts incomplete restore`);
    assert.ok(!/^\s+--show-paths/m.test(text), `${job}: storage paths must not reach logs`);
  }
});

test("workflow: staging/production job bodies stay identical copies", () => {
  const stepRuns = (job) => workflow.jobs[job].steps.map((s) => s.run ?? s.uses ?? "");
  assert.deepEqual(stepRuns("backup-staging"), stepRuns("backup-production"));
  assert.deepEqual(stepRuns("restore-verify-staging"), stepRuns("restore-verify-production"));
});

test("classifyPsqlStderr: categories only, never raw text", () => {
  assert.equal(classifyPsqlStderr("psql: error: FATAL: password authentication failed for user \"x\""), "password-authentication-failed");
  assert.equal(classifyPsqlStderr("could not connect to server: Connection refused"), "could-not-connect");
  assert.equal(classifyPsqlStderr("something else entirely"), "unknown");
});

test("cleanPgEnv: discrete libpq variables, no URI in PGDATABASE", () => {
  const env = cleanPgEnv("  postgres://user%40ref:p%40ss@aws-0-us-east-2.pooler.supabase.com:5432/postgres?sslmode=require\n");
  assert.equal(env.PGHOST, "aws-0-us-east-2.pooler.supabase.com");
  assert.equal(env.PGPORT, "5432");
  assert.equal(env.PGUSER, "user@ref");
  assert.equal(env.PGPASSWORD, "p@ss");
  assert.equal(env.PGDATABASE, "postgres");
  assert.equal(env.PGSSLMODE, "require");
});
