import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import yaml from "js-yaml";
import {
  COUNT_TABLES,
  classifyRestoreStderr,
  compareCounts,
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

// --- Workflow structure (both job copies, no drift) ------------------

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const workflow = yaml.load(
  fs.readFileSync(path.join(root, ".github/workflows/backup-nightly.yml"), "utf8"),
);
const runText = (job) => workflow.jobs[job].steps.map((s) => s.run ?? "").join("\n");

test("workflow: dispatch-only, no schedule", () => {
  assert.deepEqual(Object.keys(workflow.on), ["workflow_dispatch"]);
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
